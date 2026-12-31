import { useQuery } from "@tanstack/react-query";
import { api, coverUrl, type Lyrics, type Settings, type SungWord } from "@/lib/api";
import { queryClient } from "@/lib/queries";
import { ctl, viewNow } from "@/player/view";
import { useRemote } from "@/player/sync";
import { usePlayback, usePlayer } from "@/player/store";
import { engine } from "@/player/engine";
import { clockNow } from "@/lyrics/clock";
import { activeIndex, fxNow, lineWordsNow, mainLines, mainRomajiNow, parseLRC, type Line } from "@/lyrics/words";
import { sendBars } from "@/mini/bars";
import { sendLine, type Sung } from "@/mini/line";
import { notify, toast } from "@/components/ui/Toast";
import { t, lang } from "@/i18n";

export type AppMode = "server" | "local" | "client";

type DesktopSetupState = {
  config: {
    mode: string | null;
    serverUrl: string;
    musicDir: string;
    autostart: boolean;
    closeToTray: boolean;
    startMinimized: boolean;
  };
  defaultMusicDir: string;
  lastError: string | null;
  starting: boolean;
};

type TauriGlobal = {
  core?: {
    invoke: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  };
  event?: {
    listen: <T = unknown>(event: string, handler: (event: { payload: T }) => void) => Promise<() => void>;
  };
  autostart?: {
    isEnabled: () => Promise<boolean>;
    enable: () => Promise<void>;
    disable: () => Promise<void>;
  };
  dialog?: {
    open: (options?: {
      directory?: boolean;
      multiple?: boolean;
      title?: string;
      defaultPath?: string;
    }) => Promise<string | string[] | null>;
  };
  notification?: {
    isPermissionGranted: () => Promise<boolean>;
    requestPermission: () => Promise<"granted" | "denied" | "default">;
    sendNotification: (options: string | { title: string; body?: string }) => void;
  };
  opener?: {
    openPath: (path: string, openWith?: string) => Promise<void>;
    revealItemInDir: (path: string | string[]) => Promise<void>;
  };
};

declare global {
  interface Window {
    __TAURI__?: TauriGlobal;
  }
}

type HealthResponse = {
  ok?: boolean;
  version?: string;
  mode?: string;
};

export function isDesktop(): boolean {
  return typeof window !== "undefined" && !!window.__TAURI__;
}

export function useAppMode(): AppMode {
  const { data } = useQuery({
    queryKey: ["health"],
    queryFn: () => api<HealthResponse>("/api/health"),
    staleTime: 5 * 60_000,
  });
  const m = data?.mode;
  return m === "local" || m === "client" ? m : "server";
}

export type TaskbarPlace = "off" | "left" | "right";

/** Where the taskbar shows the current song; null when this app can't. */
export async function getTaskbarPlayer(): Promise<TaskbarPlace | null> {
  try {
    return (await window.__TAURI__?.core?.invoke<TaskbarPlace | null>("get_taskbar_player")) ?? null;
  } catch {
    return null;
  }
}

export async function setTaskbarPlayer(place: TaskbarPlace): Promise<void> {
  await window.__TAURI__?.core?.invoke("set_taskbar_player", { place });
  resendNowPlaying();
  window.setTimeout(resendNowPlaying, 1500); // after its page has loaded
}

let taskbarLyrics = false;

/** Whether that card shows the line being sung; null when this app can't. */
export async function getTaskbarLyrics(): Promise<boolean | null> {
  try {
    return (await window.__TAURI__?.core?.invoke<boolean>("get_taskbar_lyrics")) ?? null;
  } catch {
    return null;
  }
}

export async function setTaskbarLyrics(on: boolean): Promise<void> {
  await window.__TAURI__?.core?.invoke("set_taskbar_lyrics", { on });
  taskbarLyrics = on;
}

let taskbarWave = true;

/** Whether it shows the little wave; null when this app can't switch it. */
export async function getTaskbarWave(): Promise<boolean | null> {
  try {
    return (await window.__TAURI__?.core?.invoke<boolean>("get_taskbar_wave")) ?? null;
  } catch {
    return null;
  }
}

export async function setTaskbarWave(on: boolean): Promise<void> {
  await window.__TAURI__?.core?.invoke("set_taskbar_wave", { on });
  taskbarWave = on;
}

let parsed: { synced: string; main?: string[]; lines: Line[] } = { synced: "", lines: [] };

function sungNow(): Sung {
  const { track, playing } = viewNow();
  if (!taskbarLyrics || !track) return null;
  const key = ["lyrics", track.id];
  const data = queryClient.getQueryData<Lyrics>(key);
  if (!data) {
    // Once a song: a failed lookup is tried again when its lyrics are opened.
    if (!queryClient.getQueryState(key)) void queryClient.prefetchQuery({ queryKey: key, queryFn: () => api<Lyrics>(`/api/tracks/${track.id}/lyrics`), staleTime: Infinity, retry: 1 });
    return null;
  }
  if (!data.synced) return null;
  const main = mainRomajiNow(track.id, data);
  if (parsed.synced !== data.synced || parsed.main !== main) parsed = { synced: data.synced, main, lines: mainLines(parseLRC(data.synced), main) };
  const pos = clockNow() + (data.offsetMs ?? 0) / 1000;
  const words: Record<number, SungWord[]> = {};
  const i = Math.max(0, activeIndex(parsed.lines, pos));
  for (let k = i; k < Math.min(i + 3, parsed.lines.length); k++) words[k] = lineWordsNow(track.id, data, parsed.lines, k);
  return { lines: parsed.lines, words, fx: fxNow(), pos, playing };
}

let initialized = false;

// ── Discord: straight to the Discord client on this computer ────────────
// The sidecar (127.0.0.1) answers /__rii/discord in both modes; no agent, no token.

/** YouTube thumbnail of a song (works without a public server address). */
function coverFor(sourceUrl: string): string {
  const m = /[?&]v=([\w-]{11})/.exec(sourceUrl) ?? /youtu\.be\/([\w-]{11})/.exec(sourceUrl) ?? /\/shorts\/([\w-]{11})/.exec(sourceUrl);
  return m ? `https://i.ytimg.com/vi/${m[1]}/hqdefault.jpg` : "";
}

function startDiscord() {
  let appId = "";
  let lastKey = "";
  let lastLoad = 0;
  let timer: number | null = null;
  const loadAppId = (force = false) => {
    const now = Date.now();
    if (!force && now - lastLoad < 10_000) return;
    lastLoad = now;
    void api<{ appId?: string }>("/api/discord")
      .then((d) => {
        appId = d.appId ?? "";
        lastKey = "";
        send();
      })
      .catch(() => {});
  };
  const enabled = () => !!queryClient.getQueryData<Settings>(["settings"])?.discordPresence;
  const post = (body: unknown, method = "POST") =>
    fetch("/__rii/discord", { method, headers: { "Content-Type": "application/json", "X-RiiMusic": "1" }, body: body ? JSON.stringify(body) : undefined }).catch(() => {});
  const send = () => {
    if (timer !== null) window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      timer = null;
      // What the bar shows: this device, or the one being remote-controlled.
      const v = viewNow();
      const cur = v.track;
      const pb = { isPlaying: v.playing, position: v.position, duration: v.duration };
      if (!enabled() || !appId || !cur) {
        if (lastKey !== "off") void post(null, "DELETE");
        lastKey = "off";
        return;
      }
      // Re-send on song / play state changes and after seeks (5 s buckets).
      const key = `${cur.id}|${pb.isPlaying}|${Math.round((Date.now() / 1000 - pb.position) / 5)}`;
      if (key === lastKey) return;
      lastKey = key;
      void post({
        clientId: appId,
        playing: pb.isPlaying,
        trackId: cur.id,
        title: cur.title,
        artist: cur.artist,
        album: cur.album,
        durationMs: Math.round((pb.duration || cur.durationMs / 1000) * 1000),
        positionMs: Math.round(pb.position * 1000),
        coverUrl: coverFor(cur.sourceUrl),
      });
    }, 400);
  };
  loadAppId(true);
  usePlayer.subscribe((s, prev) => s.current?.uid !== prev.current?.uid && send());
  usePlayback.subscribe((s, prev) => (s.isPlaying !== prev.isPlaying || Math.abs(s.position - prev.position) > 3) && send());
  useRemote.subscribe(() => send()); // another device plays / pauses / seeks
  // The toggle in Settings, login in client mode, and the admin setting the Application ID.
  queryClient.getQueryCache().subscribe((e) => {
    const k = e.query.queryKey[0];
    if (k === "discordInfo" && e.type === "updated") {
      const next = (e.query.state.data as { appId?: string } | undefined)?.appId;
      if (typeof next === "string") {
        if (next !== appId) {
          appId = next;
          lastKey = "";
          send();
        }
      } else {
        loadAppId(true);
      }
    } else if (k === "settings") {
      if (!appId && e.query.state.data) loadAppId();
      send();
    } else if (k === "me" && e.type === "updated" && e.query.state.data && !appId) {
      loadAppId(true);
    }
  });
}

export function initDesktop(): void {
  if (initialized || !isDesktop()) return;
  initialized = true;

  // The web view's own menu ("Save image as") has no place in an app; it stays
  // where there is text to copy or paste.
  window.addEventListener("contextmenu", (e) => {
    const el = e.target as Element | null;
    if (e.defaultPrevented || el?.closest?.("input, textarea, [contenteditable]") || getSelection()?.toString()) return;
    e.preventDefault();
  });

  // Once per launch, a little after start: tell about a new version.
  window.setTimeout(() => {
    checkDesktopUpdate()
      .then((u) => {
        if (u?.version)
          notify({
            icon: "download",
            text: t("settings.desktop.updateAvailable", { version: u.version }),
            duration: 0,
            action: { label: t("settings.desktop.updateNow"), onClick: () => void installDesktopUpdate().catch((e: Error) => toast(e.message, "error")) },
          });
      })
      .catch(() => {});
  }, 15_000);

  startDiscord();
  sendBars((out) => taskbarWave && usePlayback.getState().isPlaying && engine.spectrum(out)); // the wave on the taskbar
  void getTaskbarLyrics().then((on) => (taskbarLyrics = !!on));
  void getTaskbarWave().then((on) => (taskbarWave = on ?? true));
  sendLine(() => ({ sung: sungNow(), wave: taskbarWave }));
  // Tray menu and taskbar buttons in the app's language (the page reloads on a change).
  window.__TAURI__?.core?.invoke("set_language", { lang }).catch(() => {});

  window.addEventListener("rii:cmd", (ev: Event) => {
    const cmd = (ev as CustomEvent<string>).detail;
    // Tray, taskbar buttons, media keys, mini player: a remote control while
    // another device plays (ctl), not a takeover.
    if (cmd === "toggle") ctl.toggle();
    else if (cmd === "next") ctl.next();
    else if (cmd === "prev") ctl.prev();
  });

  let timer: number | null = null;
  let lastKey = "";

  const scheduleNowPlaying = () => {
    const { track, playing } = viewNow();
    const title = track?.title ?? "";
    const artist = track?.artist ?? "";
    const cover = track ? coverUrl(track.id) : "";
    const key = `${title}\0${artist}\0${cover}\0${playing ? 1 : 0}`;
    if (key === lastKey) return;
    lastKey = key;
    if (timer !== null) window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      timer = null;
      window.__TAURI__?.core?.invoke("now_playing", { title, artist, playing, cover }).catch((e: unknown) => {
        console.warn("now_playing failed", e);
        lastKey = ""; // try again on the next change
      });
    }, 300);
  };
  // The mini player just opened: send the current song again.
  resendNowPlaying = () => {
    lastKey = "";
    scheduleNowPlaying();
  };

  useRemote.subscribe(() => scheduleNowPlaying());
  usePlayer.subscribe((s, prev) => {
    if (
      s.current?.uid !== prev.current?.uid ||
      s.current?.track.id !== prev.current?.track.id ||
      s.current?.track.title !== prev.current?.track.title ||
      s.current?.track.artist !== prev.current?.track.artist
    ) {
      scheduleNowPlaying();
    }
  });

  usePlayback.subscribe((s, prev) => {
    if (s.isPlaying !== prev.isPlaying) scheduleNowPlaying();
  });

  scheduleNowPlaying();
}

export type DesktopUpdate = { current: string; version: string | null; notes: string | null };

/** Ask the desktop app whether a newer version is published. */
export async function checkDesktopUpdate(): Promise<DesktopUpdate | null> {
  if (!isDesktop()) return null;
  return (await window.__TAURI__?.core?.invoke("check_update")) as DesktopUpdate;
}

/** Download, install and restart into the new version. */
export async function installDesktopUpdate(): Promise<void> {
  await window.__TAURI__?.core?.invoke("install_update");
}

export async function notifyDesktop(title: string, body: string): Promise<void> {
  const notif = window.__TAURI__?.notification;
  if (!notif) return;
  try {
    let granted = await notif.isPermissionGranted();
    if (!granted) {
      const perm = await notif.requestPermission();
      granted = perm === "granted";
    }
    if (granted) {
      notif.sendNotification({ title, body });
    }
  } catch {
    /* ignore */
  }
}

export async function getDesktopAutostart(): Promise<boolean> {
  const tauri = window.__TAURI__;
  if (!tauri) return false;
  try {
    if (tauri.core) {
      const st = await tauri.core.invoke<DesktopSetupState>("get_setup_state");
      if (typeof st?.config?.autostart === "boolean") return st.config.autostart;
    }
  } catch {
    /* fall back to plugin */
  }
  try {
    if (tauri.autostart) return await tauri.autostart.isEnabled();
  } catch {
    /* ignore */
  }
  return false;
}

export async function setDesktopAutostart(enabled: boolean): Promise<void> {
  await window.__TAURI__?.core?.invoke("set_autostart", { enabled });
}

export async function pickDesktopFolder(title: string, defaultPath?: string): Promise<string | null> {
  const tauri = window.__TAURI__;
  if (!tauri) return null;
  if (tauri.dialog?.open) {
    const picked = await tauri.dialog.open({ directory: true, title, defaultPath });
    if (Array.isArray(picked)) return picked[0] ?? null;
    return picked ?? null;
  }
  if (tauri.core) {
    const picked = await tauri.core.invoke<string | null>("pick_music_dir", {
      defaultPath: defaultPath ?? null,
    });
    return picked ?? null;
  }
  return null;
}

/** Toggle the floating desktop mini player window. */
let resendNowPlaying = () => {};

export async function toggleMiniPlayer(): Promise<boolean> {
  if (!isDesktop() || !window.__TAURI__?.core) return false;
  const open = await window.__TAURI__.core.invoke<boolean>("toggle_mini_player");
  if (open) {
    resendNowPlaying();
    window.setTimeout(resendNowPlaying, 1500); // after the mini page has loaded
  }
  return open;
}

export async function openDesktopPath(path: string): Promise<void> {
  const opener = window.__TAURI__?.opener;
  if (!opener) return;
  if (opener.openPath) {
    await opener.openPath(path);
  } else if (opener.revealItemInDir) {
    await opener.revealItemInDir(path);
  }
}
