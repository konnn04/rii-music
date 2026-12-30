import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Icon } from "@/components/ui/Icon";
import { t } from "@/i18n";
import "../styles/app.css";

type MiniState = {
  title: string;
  artist: string;
  playing: boolean;
  cover: string;
};

const empty: MiniState = { title: "", artist: "", playing: false, cover: "" };

const invoke = <T = unknown,>(cmd: string, args?: Record<string, unknown>) => window.__TAURI__?.core?.invoke<T>(cmd, args);

// The same page is the card on the Windows taskbar (desktop/src-tauri/src/taskbar.rs).
const taskbar = new URLSearchParams(location.search).has("bar");

function MiniApp() {
  const [state, setState] = useState<MiniState>(empty);
  const [imgErr, setImgErr] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    setImgErr(false);
  }, [state.cover]);

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;

    // Ask the shell for the current song now and every few seconds (in case an
    // event was missed, e.g. while the page was still loading).
    const poll = () =>
      void invoke<MiniState>("mini_state")
        ?.then((s) => {
          if (cancelled) return;
          setErr("");
          if (s) setState(s);
        })
        .catch((e: unknown) => !cancelled && setErr(String(e)));
    poll();
    const iv = window.setInterval(poll, 2000);
    if (!window.__TAURI__?.core) setErr("no IPC");

    void window.__TAURI__?.event
      ?.listen<MiniState>("rii:np", (e) => {
        if (!cancelled && e.payload) setState(e.payload);
      })
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      window.clearInterval(iv);
      unlisten?.();
    };
  }, []);

  const send = (cmd: "toggle" | "next" | "prev" | "show") => {
    void invoke("mini_cmd", { cmd })?.catch(() => {});
  };

  if (taskbar) {
    const btn = "size-7 shrink-0 items-center justify-center rounded-full text-white/80 hover:bg-white/15 hover:text-white";
    return (
      <div className="group flex h-dvh w-full select-none items-center gap-2 overflow-hidden rounded-lg bg-[#1b1d24]/95 px-1.5 text-white ring-1 ring-inset ring-white/10">
        <button type="button" onClick={() => send("show")} title={t("player.miniOpenApp")} className="flex min-w-0 flex-1 items-center gap-2 text-left">
          {state.cover && !imgErr ? (
            <img src={state.cover} alt="" draggable={false} onError={() => setImgErr(true)} className="aspect-square h-[calc(100dvh-10px)] max-h-9 shrink-0 rounded-sm object-cover" />
          ) : (
            <Icon name="music-note" size={18} className="mx-1 shrink-0 text-white/60" />
          )}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[12px] font-medium leading-[15px]">{state.title || t("ui.player.nothingPlaying")}</span>
            <span className="block truncate text-[11px] leading-[14px] text-white/65">{state.artist}</span>
          </span>
        </button>
        <button type="button" onClick={() => send("prev")} aria-label={t("ui.player.prevTrack")} title={t("ui.player.prevTrack")} className={`${btn} hidden group-hover:flex`}>
          <Icon name="skip-back" size={15} />
        </button>
        <button type="button" onClick={() => send("toggle")} aria-label={state.playing ? t("common.pause") : t("common.play")} className={`${btn} flex`}>
          <Icon name={state.playing ? "pause" : "play"} size={15} />
        </button>
        <button type="button" onClick={() => send("next")} aria-label={t("ui.player.nextTrack")} title={t("ui.player.nextTrack")} className={`${btn} hidden group-hover:flex`}>
          <Icon name="skip-forward" size={15} />
        </button>
      </div>
    );
  }

  const close = () => {
    void invoke("toggle_mini_player")?.catch(() => {});
  };

  return (
    <div
      data-now-playing
      data-tauri-drag-region
      className="flex h-[96px] w-[320px] select-none items-center gap-3 overflow-hidden bg-[#0E0F12] p-3 text-fg"
    >
      {state.cover && !imgErr ? (
        <img
          src={state.cover}
          alt=""
          draggable={false}
          data-tauri-drag-region
          onError={() => setImgErr(true)}
          className="size-16 shrink-0 rounded-control bg-surface-3 object-cover"
        />
      ) : (
        <div data-tauri-drag-region className="flex size-16 shrink-0 items-center justify-center rounded-control bg-surface-3 text-fg-subtle">
          <Icon name="music-note" size={24} />
        </div>
      )}

      <div className="flex h-16 min-w-0 flex-1 flex-col justify-between">
        <div className="flex items-start gap-1">
          <div data-tauri-drag-region className="min-w-0 flex-1">
            <div data-tauri-drag-region className="truncate text-label leading-tight text-fg">
              {state.title || t("ui.player.nothingPlaying")}
            </div>
            <div data-tauri-drag-region className="truncate text-caption leading-tight text-fg-muted" title={err || undefined}>
              {err ? `⚠ ${err}` : state.artist}
            </div>
          </div>

          <div className="-mr-1 -mt-1 flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              onClick={() => send("show")}
              aria-label={t("player.miniOpenApp")}
              title={t("player.miniOpenApp")}
              className="focus-ring state-layer flex size-6 items-center justify-center rounded-full text-fg-muted hover:text-fg"
            >
              <Icon name="sidebar" size={14} />
            </button>
            <button
              type="button"
              onClick={close}
              aria-label={t("common.close")}
              title={t("common.close")}
              className="focus-ring state-layer flex size-6 items-center justify-center rounded-full text-fg-muted hover:text-fg"
            >
              <Icon name="close" size={14} />
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => send("prev")}
            aria-label={t("ui.player.prevTrack")}
            title={t("ui.player.prevTrack")}
            className="focus-ring state-layer flex size-7 items-center justify-center rounded-full text-fg-muted hover:text-fg"
          >
            <Icon name="skip-back" size={16} />
          </button>
          <button
            type="button"
            onClick={() => send("toggle")}
            aria-label={state.playing ? t("common.pause") : t("common.play")}
            title={state.playing ? t("common.pause") : t("common.play")}
            className="focus-ring flex size-7 items-center justify-center rounded-full bg-fg text-[#0E0F12] transition-transform hover:scale-105 active:scale-95"
          >
            <Icon name={state.playing ? "pause" : "play"} size={14} />
          </button>
          <button
            type="button"
            onClick={() => send("next")}
            aria-label={t("ui.player.nextTrack")}
            title={t("ui.player.nextTrack")}
            className="focus-ring state-layer flex size-7 items-center justify-center rounded-full text-fg-muted hover:text-fg"
          >
            <Icon name="skip-forward" size={16} />
          </button>
        </div>
      </div>
    </div>
  );
}

export function mount(): void {
  document.documentElement.dataset.theme = "dark";
  for (const el of [document.documentElement, document.body]) {
    el.style.background = taskbar ? "transparent" : "#0E0F12";
    el.style.overflow = "hidden";
    el.style.userSelect = "none";
  }
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <MiniApp />
    </StrictMode>,
  );
}
