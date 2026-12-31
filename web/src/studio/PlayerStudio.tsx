import { useEffect, useRef, useState, type CSSProperties } from "react";
import { DropdownMenu } from "radix-ui";
import { coverUrl } from "@/lib/api";
import { toggleMiniPlayer, isDesktop } from "@/lib/desktop";
import { useLite } from "@/lib/lite";
import { usePlayer } from "@/player/store";
import { useViewEntry, useViewPlaying, useViewTime } from "@/player/view";
import { useLyrics } from "@/lib/queries";
import { hasKana, usePlayerPrefs, useSetPrefs } from "@/lyrics/words";
import { openKaraoke } from "@/karaoke/store";
import { t } from "@/i18n";
import { ArtistLinks } from "@/components/ArtistLinks";
import { SoundButton } from "@/components/SoundButton";
import { TrackContextMenu, TrackMenuButton } from "@/components/TrackMenu";
import { LikeCurrent, SeekBar, Transport, VolumeControl } from "@/components/layout/controls";
import { LyricsView } from "@/components/layout/LyricsView";
import { NowPlayingSurface } from "@/components/layout/NowPlaying";
import { IconButton } from "@/components/ui/Button";
import { Cover } from "@/components/ui/Cover";
import { Icon, type IconName } from "@/components/ui/Icon";
import { openStudioPanel, useStudio } from "./state";
import { SongVideo, useNextVideo, useTrackVideo, useVideoFull } from "./Video";
import { Wave } from "./Wave";
import "./studio.css";

/** Attributes and variables themes rely on; for the element with class "rp". */
export function useThemeRoot(): { style: CSSProperties; attrs: Record<string, string | undefined> } {
  const entry = useViewEntry();
  const playing = useViewPlaying();
  const p = usePlayerPrefs();
  const { position, duration } = useViewTime();
  const progress = duration > 0 ? Math.min(1, position / duration) : 0;
  return {
    style: {
      "--progress": progress.toFixed(3),
      "--cover": entry?.track.hasCover ? `url("${coverUrl(entry.track.id)}")` : "none",
    } as CSSProperties,
    attrs: { "data-lyrics": p.lyrics, "data-theme-id": p.theme, "data-playing": playing ? "" : undefined },
  };
}

/** The cover in the parts themes dress up: record, sleeve, tape… */
export function Artwork() {
  const track = useViewEntry()?.track;
  return (
    <div className="rp-art" data-beat>
      <Wave place="art" />
      <div className="rp-disc">
        {track?.hasCover ? (
          <img key={track.id} src={coverUrl(track.id)} alt="" className="rp-cover" draggable={false} />
        ) : (
          <span className="rp-cover flex items-center justify-center bg-surface-3 text-fg-muted">
            <Icon name="music-note" size={72} />
          </span>
        )}
      </div>
      <span className="rp-arm" aria-hidden />
      <span className="rp-deco" aria-hidden />
    </div>
  );
}

/** The artwork, or the song's video once it can play (BETA). */
export function Visual({ full = false }: { full?: boolean }) {
  const v = useTrackVideo();
  const next = useNextVideo();
  const [ready, setReady] = useState(false);
  return (
    <div className="rp-visual" data-video={v && ready ? "" : undefined}>
      <Artwork />
      {[v, next?.id !== v?.id ? next : undefined].map((x, i) => x && <SongVideo key={x.id} id={x.id} video={x.video} full={full} standby={i > 0} onReady={setReady} />)}
    </div>
  );
}

/** Full player (L): artwork, song and lyrics, in the user's theme. */
export function PlayerStudio() {
  const open = usePlayer((s) => s.lyricsFull);
  return open ? <Studio /> : null;
}

function Studio() {
  const close = () => usePlayer.getState().setLyricsFull(false);
  const track = useViewEntry()?.track;
  const p = usePlayerPrefs();
  const playing = useViewPlaying();
  const panel = useStudio((s) => s.panel);
  const lite = useLite((l) => l.active);
  const { style, attrs } = useThemeRoot();
  const hasVideo = !!useTrackVideo();
  const videoFull = useVideoFull((s) => s.on) && hasVideo;
  // While a song plays and nobody touches anything, only the song stays on screen.
  const hidden = useIdle(3000) && playing && !panel;
  // Two buttons until pointed at; a tap opens the rest on touch screens.
  const [tools, setTools] = useState(false);
  useEffect(() => {
    if (hidden) setTools(false);
  }, [hidden]);
  const fade = `transition-opacity duration-500 ${hidden ? "pointer-events-none opacity-0" : ""}`;

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector('[role="dialog"], [role="menu"]')) return;
      if (useStudio.getState().panel) return; // the drawer closes first
      if (document.querySelector(".rp[data-video-full]")) return useVideoFull.setState({ on: false });
      close();
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);

  return (
    <NowPlayingSurface
      className={`rp fixed inset-0 z-[50] flex flex-col pt-safe transition-[padding] duration-slow animate-[fade-in_200ms_ease-out] ${panel ? "lg:pr-[400px]" : ""} ${hidden ? "cursor-none" : ""}`}
      style={style}
      attrs={videoFull ? { ...attrs, "data-video-full": "", "data-lyrics": "side" } : attrs}
    >
      <div className="rp-backdrop" data-beat data-title={track?.title} data-artist={track?.artist} aria-hidden>
        <i className="rp-floor" data-title={track?.title} data-artist={track?.artist} />
      </div>
      {!lite && <Wave place="floor" />}
      <header className={`rp-top flex shrink-0 items-center gap-3 px-5 pt-4 ${p.lyrics === "full" && !videoFull ? "" : fade}`}>
        <div className="rp-mini flex min-w-0 flex-1 items-center gap-3">
          {track && (
            <>
              <Cover trackId={track.id} hasCover={track.hasCover} size={48} rounded="rounded-control" />
              <div className="min-w-0">
                <div className="truncate text-title-3">{track.title}</div>
                <ArtistLinks artist={track.artist} className="block truncate text-body-sm text-np-fg-muted" linkClassName="hover:text-fg hover:underline" />
              </div>
            </>
          )}
        </div>
        <div className={`rp-tools flex shrink-0 items-center rounded-full bg-white/10 p-1 ${fade}`} data-open={tools ? "" : undefined}>
          <span className="rp-tools-thumb">
            <TopButton icon="more" label={t("studio.tools")} tooltip={false} aria-expanded={tools} onClick={() => setTools(!tools)} />
          </span>
          <div className="rp-tools-more">
            <div className="flex min-w-0 items-center overflow-hidden">
              <LyricsMenu />
              {hasVideo && <TopButton icon="video" label={t(videoFull ? "studio.video.small" : "studio.video.full")} active={videoFull} onClick={() => useVideoFull.setState({ on: !videoFull })} />}
              <TopButton icon="palette" label={t("studio.open")} active={panel} onClick={() => (panel ? useStudio.setState({ panel: false, draft: null }) : openStudioPanel())} />
              <TopButton icon="mic" label={t("karaoke.open")} shortcut="K" onClick={() => openKaraoke(true)} />
              {isDesktop() && <TopButton icon="devices" label={t("studio.mini")} onClick={() => void toggleMiniPlayer()} />}
            </div>
          </div>
          <TopButton icon="close" label={t("studio.close")} shortcut="Esc" onClick={close} />
        </div>
      </header>

      <main className="rp-body" onClick={videoFull ? () => useVideoFull.setState({ on: false }) : undefined}>
        <section className="rp-stage">
          {track ? (
            <TrackContextMenu track={track}>
              <div className="flex w-full justify-center">
                <Visual full={videoFull} />
              </div>
            </TrackContextMenu>
          ) : (
            <Visual full={videoFull} />
          )}
          <div className="rp-info">
            <h2 className="rp-title" title={track?.title}>
              {track?.title ?? t("player.lyrics.nothingPlaying")}
            </h2>
            {track && <ArtistLinks artist={track.artist} className="rp-artist block text-title-3" linkClassName="hover:underline" />}
          </div>
        </section>
        <section className="rp-lyrics">
          <LyricsView size="lg" />
        </section>
      </main>

      <footer className={`rp-controls shrink-0 ${fade}`}>
        <SeekBar np />
        <div className="flex items-center justify-between gap-3">
          <div className="flex w-44 items-center">
            <LikeCurrent np />
            {track && <TrackMenuButton track={track} />}
            <SoundButton />
          </div>
          <Transport np />
          <div className="flex w-44 justify-end">
            <VolumeControl />
          </div>
        </div>
      </footer>
    </NowPlayingSurface>
  );
}

function TopButton({ className = "", ...p }: React.ComponentProps<typeof IconButton>) {
  return <IconButton size={20} {...p} className={`size-9 hover:bg-white/15 ${p.active ? "!text-np-accent" : "!text-fg"} ${className}`} />;
}

/** Everything about the words in one button: size, translation, romaji, timing. */
function LyricsMenu() {
  const p = usePlayerPrefs();
  const set = useSetPrefs();
  const track = useViewEntry()?.track;
  const { data } = useLyrics(track?.id);
  const full = p.lyrics === "full";
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <button aria-label={t("studio.lyricsMenu")} title={t("studio.lyricsMenu")} className="focus-ring flex h-9 items-center gap-1 rounded-full px-2.5 hover:bg-white/15">
          <Icon name="lyrics" size={20} />
          <Icon name="chevron-down" size={14} />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={8} collisionPadding={12} className="menu-content w-64">
          <MenuItem icon={full ? "album" : "expand"} onSelect={() => set({ lyrics: full ? "side" : "full" })}>
            {t(full ? "studio.lyricsSide" : "studio.lyricsFull")}
          </MenuItem>
          <MenuItem icon="translate" on={p.translate} onSelect={() => set({ translate: !p.translate })}>
            {t("studio.translate.title")}
          </MenuItem>
          {hasKana(data?.synced || data?.plain || "") && (
            <MenuItem icon="globe" on={p.romaji} onSelect={() => set({ romaji: !p.romaji })}>
              {t("studio.romaji.title")}
            </MenuItem>
          )}
          {p.romaji && hasKana(data?.synced || data?.plain || "") && (
            <MenuItem icon="lyrics" on={p.romajiMain} onSelect={() => set({ romajiMain: !p.romajiMain })}>
              {t("studio.romaji.asMain")}
            </MenuItem>
          )}
          <DropdownMenu.Separator className="my-1 h-px bg-line" />
          <MenuItem icon="sliders" disabled={!track} onSelect={() => useStudio.setState({ lyricsTools: true })}>
            {t("studio.lyricsTools")}
          </MenuItem>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function MenuItem({ icon, on, disabled, onSelect, children }: { icon: IconName; on?: boolean; disabled?: boolean; onSelect: () => void; children: React.ReactNode }) {
  const inner = (
    <>
      <Icon name={icon} size={18} className="text-fg-muted" />
      <span className="flex-1">{children}</span>
      {on && <Icon name="check" size={16} className="text-accent" />}
    </>
  );
  if (on === undefined)
    return (
      <DropdownMenu.Item className="menu-item" disabled={disabled} onSelect={onSelect}>
        {inner}
      </DropdownMenu.Item>
    );
  return (
    <DropdownMenu.CheckboxItem className="menu-item" checked={on} onSelect={onSelect}>
      {inner}
    </DropdownMenu.CheckboxItem>
  );
}

/** True after `ms` without the pointer or keyboard being used; never while a menu or dialog is open. */
export function useIdle(ms: number): boolean {
  const [idle, setIdle] = useState(false);
  const timer = useRef(0);
  useEffect(() => {
    const arm = () => {
      clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        if (document.querySelector('[role="menu"], [role="dialog"][data-state="open"]')) arm();
        else setIdle(true);
      }, ms);
    };
    let x = -1;
    let y = -1;
    const wake = (e?: Event) => {
      // Browsers also report a "move" when the page scrolls under a still pointer.
      if (e?.type === "pointermove") {
        const m = e as PointerEvent;
        if (m.screenX === x && m.screenY === y) return;
        x = m.screenX;
        y = m.screenY;
      }
      setIdle(false);
      arm();
    };
    wake();
    const evs = ["pointermove", "pointerdown", "keydown", "wheel", "touchstart", "focusin"] as const;
    for (const e of evs) window.addEventListener(e, wake, { passive: true });
    return () => {
      clearTimeout(timer.current);
      for (const e of evs) window.removeEventListener(e, wake);
    };
  }, [ms]);
  return idle;
}
