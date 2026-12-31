import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { create } from "zustand";
import { api } from "@/lib/api";
import { Icon } from "@/components/ui/Icon";
import { t } from "@/i18n";
import { useLyricLine } from "@/components/layout/LyricsView";
import { clockNow } from "@/lyrics/clock";
import { usePlayerPrefs } from "@/lyrics/words";
import { useViewPlaying, useViewTrack } from "@/player/view";

type TrackVideo = { videoId: string; title: string; sync: { at: number; offset: number }[] };

/** The video over the whole player instead of in the artwork's place. */
export const useVideoFull = create<{ on: boolean }>(() => ({ on: false }));

/** The song's music video (BETA, off by default), or undefined. */
export function useTrackVideo(): { id: string; video: TrackVideo } | undefined {
  const track = useViewTrack();
  const on = usePlayerPrefs().video;
  const { data } = useQuery({
    queryKey: ["video", track?.id],
    queryFn: () => api<TrackVideo>(`/api/tracks/${track!.id}/video`),
    enabled: !!track && on,
    staleTime: 60 * 60_000,
    retry: 0,
  });
  return track && on && data ? { id: track.id, video: data } : undefined;
}

/** Where the video should be (s) when the song is at `at` (s). */
export function videoTime(sync: TrackVideo["sync"], at: number): number {
  let offset = 0;
  for (const s of sync) if (s.at <= at * 1000) offset = s.offset;
  return at + offset / 1000;
}

/** Muted video that follows the song: the sound is always the library's file. */
export function SongVideo({ id, video, full, onReady }: { id: string; video: TrackVideo; full: boolean; onReady: (ok: boolean) => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  const playing = useViewPlaying();
  const [ready, setReady] = useState(false);
  const line = useLyricLine();

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let seekedAt = 0;
    const follow = () => {
      const want = videoTime(video.sync, clockNow());
      const end = el.duration || Infinity;
      if (!playing || document.hidden || want < 0 || want >= end) {
        if (!el.paused) el.pause();
        if (!playing && want >= 0 && want < end && Math.abs(el.currentTime - want) > 0.3 && !el.seeking) el.currentTime = want;
        return;
      }
      if (el.paused) void el.play().catch(() => {});
      const off = want - el.currentTime;
      if (Math.abs(off) > 0.6) {
        // Aim a little ahead: a seek takes time. Give it a moment before the next one.
        if (!el.seeking && performance.now() - seekedAt > 1500) {
          seekedAt = performance.now();
          el.currentTime = Math.min(end, want + 0.25);
        }
        el.playbackRate = 1;
      } else {
        el.playbackRate = Math.abs(off) < 0.04 ? 1 : 1 + Math.max(-0.1, Math.min(0.1, off * 0.4));
      }
    };
    follow();
    const iv = window.setInterval(follow, 250);
    return () => clearInterval(iv);
  }, [playing, video]);

  useEffect(() => {
    onReady(ready);
    return () => onReady(false);
  }, [ready, onReady]);

  return (
    <div className="rp-video" data-full={full ? "" : undefined} data-ready={ready ? "" : undefined}>
      <video
        ref={ref}
        src={`/api/tracks/${id}/video/stream`}
        muted
        playsInline
        disablePictureInPicture
        disableRemotePlayback
        preload="auto"
        aria-hidden
        onCanPlay={() => setReady(true)}
        onError={() => setReady(false)}
      />
      {!full && ready && (
        <button type="button" className="rp-video-size" aria-label={t("studio.video.full")} title={t("studio.video.full")} onClick={() => useVideoFull.setState({ on: true })}>
          <span>
            <Icon name="expand" size={24} />
          </span>
        </button>
      )}
      {full && ready && line && <p className="rp-caption">{line}</p>}
    </div>
  );
}
