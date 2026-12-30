import { useEffect, useRef, useState, type CSSProperties } from "react";
import { coverUrl } from "@/lib/api";
import { toggleMiniPlayer, isDesktop } from "@/lib/desktop";
import { useLite } from "@/lib/lite";
import { usePlayer } from "@/player/store";
import { useViewEntry, useViewPlaying, useViewTime } from "@/player/view";
import { usePlayerPrefs, useSetPrefs } from "@/lyrics/words";
import { openKaraoke } from "@/karaoke/store";
import { t } from "@/i18n";
import { ArtistLinks } from "@/components/ArtistLinks";
import { SoundButton } from "@/components/SoundButton";
import { TrackMenuButton } from "@/components/TrackMenu";
import { LikeCurrent, SeekBar, Transport, VolumeControl } from "@/components/layout/controls";
import { LyricsView } from "@/components/layout/LyricsView";
import { NowPlayingSurface } from "@/components/layout/NowPlaying";
import { IconButton } from "@/components/ui/Button";
import { Cover } from "@/components/ui/Cover";
import { Icon } from "@/components/ui/Icon";
import { openStudioPanel, useStudio } from "./state";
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

/** Full player (L): artwork, song and lyrics, in the user's theme. */
export function PlayerStudio() {
  const open = usePlayer((s) => s.lyricsFull);
  return open ? <Studio /> : null;
}

function Studio() {
  const close = () => usePlayer.getState().setLyricsFull(false);
  const track = useViewEntry()?.track;
  const p = usePlayerPrefs();
  const set = useSetPrefs();
  const panel = useStudio((s) => s.panel);
  const lite = useLite((l) => l.active);
  const { style, attrs } = useThemeRoot();
  const idle = useIdle(3500);

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || document.querySelector('[role="dialog"], [role="menu"]')) return;
      if (useStudio.getState().panel) return; // the drawer closes first
      close();
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);

  const full = p.lyrics === "full";
  return (
    <NowPlayingSurface
      className={`rp fixed inset-0 z-[50] flex flex-col pt-safe transition-[padding] duration-slow animate-[fade-in_200ms_ease-out] ${panel ? "lg:pr-[400px]" : ""}`}
      style={style}
      attrs={attrs}
    >
      <div className="rp-backdrop" data-beat aria-hidden />
      {!lite && <Wave place="floor" />}
      <header className={`rp-top flex shrink-0 items-center gap-3 px-5 pt-4 transition-opacity duration-slow ${idle && !panel ? "opacity-60" : ""}`}>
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
        <div className="flex shrink-0 items-center gap-1.5">
          <TopButton icon={full ? "album" : "expand"} label={t(full ? "studio.lyricsSide" : "studio.lyricsFull")} onClick={() => set({ lyrics: full ? "side" : "full" })} />
          <TopButton icon="palette" label={t("studio.open")} active={panel} onClick={() => (panel ? useStudio.setState({ panel: false, draft: null }) : openStudioPanel())} />
          <TopButton icon="mic" label={t("karaoke.open")} shortcut="K" onClick={() => openKaraoke(true)} />
          {isDesktop() && <TopButton icon="devices" label={t("studio.mini")} onClick={() => void toggleMiniPlayer()} />}
          <TopButton icon="close" label={t("studio.close")} shortcut="Esc" onClick={close} />
        </div>
      </header>

      <main className="rp-body">
        <section className="rp-stage">
          <Artwork />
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

      <footer className="rp-controls shrink-0">
        <SeekBar np />
        <div className="flex items-center justify-between gap-3">
          <div className="flex w-44 items-center">
            <LikeCurrent np />
            {track && <TrackMenuButton track={track} />}
            <SoundButton />
          </div>
          <Transport np />
          <VolumeControl />
        </div>
      </footer>
    </NowPlayingSurface>
  );
}

function TopButton({ className = "", ...p }: React.ComponentProps<typeof IconButton>) {
  return <IconButton size={20} {...p} className={`size-10 bg-white/10 hover:bg-white/20 ${p.active ? "!text-np-accent" : "!text-fg"} ${className}`} />;
}

/** True after `ms` without the pointer or keyboard being used. */
export function useIdle(ms: number): boolean {
  const [idle, setIdle] = useState(false);
  const timer = useRef(0);
  useEffect(() => {
    const wake = () => {
      setIdle(false);
      clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setIdle(true), ms);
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
