import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { create } from "zustand";
import { api } from "@/lib/api";
import { Icon } from "@/components/ui/Icon";
import { t } from "@/i18n";
import { VideoCaption } from "@/components/layout/LyricsView";
import { clockNow } from "@/lyrics/clock";
import { usePlayerPrefs } from "@/lyrics/words";
import { queryClient } from "@/lib/queries";
import { usePlayback, usePlayer } from "@/player/store";
import { useRemoteView, useViewPlaying, useViewTrack } from "@/player/view";

type TrackVideo = { videoId: string; title: string; sync: { at: number; offset: number }[] };

/** The video over the whole player instead of in the artwork's place. */
export const useVideoFull = create<{ on: boolean }>(() => ({ on: false }));

type Found = { id: string; video: TrackVideo };

const videoQuery = (id: string | undefined) => ({
  queryKey: ["video", id],
  queryFn: () => api<TrackVideo>(`/api/tracks/${id}/video`),
  staleTime: 60 * 60_000,
  retry: 0,
});

function useVideoOf(id: string | undefined): Found | undefined {
  const on = usePlayerPrefs().video;
  const { data } = useQuery({ ...videoQuery(id), enabled: !!id && on });
  return id && on && data ? { id, video: data } : undefined;
}

/** The song's music video (BETA, off by default), or undefined. */
export const useTrackVideo = () => useVideoOf(useViewTrack()?.id);

/** The song that comes after this one on this device, if any. */
function useNextId(): string | undefined {
  const remote = useRemoteView();
  const next = usePlayer((s) => (s.repeat === "one" ? undefined : s.peekNext()?.track.id));
  return remote ? undefined : next;
}

/**
 * Finds the videos of the playing song and the next one ahead of time: a first
 * search takes seconds, and the server then gets the link ready too. Waits a
 * little, so skipping through songs doesn't search for each.
 */
export function useVideoLookahead() {
  const on = usePlayerPrefs().video;
  const id = useViewTrack()?.id;
  const next = useNextId();
  const playing = useViewPlaying();
  useEffect(() => {
    if (!on || !playing || !id) return;
    const timer = window.setTimeout(async () => {
      await queryClient.prefetchQuery(videoQuery(id));
      if (next && next !== id) void queryClient.prefetchQuery(videoQuery(next));
    }, 4000);
    return () => clearTimeout(timer);
  }, [on, id, next, playing]);
}

const LOAD_AHEAD = 40; // seconds before the end of the song

/**
 * The next song's video near the end of this one: its player is made early,
 * hidden, and becomes the visible one with what it has loaded.
 */
export function useNextVideo(): Found | undefined {
  const next = useNextId();
  const near = usePlayback((s) => s.isPlaying && s.duration > 0 && s.duration - s.position < LOAD_AHEAD);
  return useVideoOf(near ? next : undefined);
}

/** Where the video should be (s) when the song is at `at` (s). */
export function videoTime(sync: TrackVideo["sync"], at: number): number {
  let offset = 0;
  for (const s of sync) if (s.at <= at * 1000) offset = s.offset;
  return at + offset / 1000;
}

/** Muted video that follows the song: the sound is always the library's file. */
export function SongVideo({ id, video, full, standby, onReady }: { id: string; video: TrackVideo; full: boolean; standby: boolean; onReady: (ok: boolean) => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  const playing = useViewPlaying();
  const [ready, setReady] = useState(false);
  const height = usePlayerPrefs().videoHeight || 720;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (standby) {
      const start = videoTime(video.sync, 0);
      if (start > 0) el.currentTime = start;
      return;
    }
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
  }, [playing, video, standby]);

  useEffect(() => {
    if (standby) return;
    onReady(ready);
    return () => onReady(false);
  }, [ready, standby, onReady]);

  return (
    <div className="rp-video" data-full={full && !standby ? "" : undefined} data-ready={ready && !standby ? "" : undefined}>
      <video
        ref={ref}
        src={`/api/tracks/${id}/video/stream?h=${height}`}
        muted
        playsInline
        disablePictureInPicture
        disableRemotePlayback
        preload="auto"
        aria-hidden
        onCanPlay={() => setReady(true)}
        onError={() => setReady(false)}
      />
      {!full && ready && !standby && (
        <button type="button" className="rp-video-size" aria-label={t("studio.video.full")} title={t("studio.video.full")} onClick={() => useVideoFull.setState({ on: true })}>
          <span>
            <Icon name="expand" size={24} />
          </span>
        </button>
      )}
      {full && ready && !standby && <VideoCaption />}
    </div>
  );
}
