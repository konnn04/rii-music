// Playback position between the audio element's few updates per second, for
// drawing every frame (also for a remote-controlled device).

import { usePlayback } from "@/player/store";
import { viewNow } from "@/player/view";

let anchor = { pos: 0, at: 0, playing: false };

function sync() {
  const s = usePlayback.getState();
  anchor = { pos: s.position, at: performance.now(), playing: s.isPlaying };
}
sync();
usePlayback.subscribe((s, prev) => {
  if (s.position !== prev.position || s.isPlaying !== prev.isPlaying) sync();
});

/** Seconds into the song on the bar. */
export function clockNow(): number {
  const v = viewNow();
  // Another device leads: its position is already computed for this instant.
  if (!usePlayback.getState().isPlaying && v.playing) return v.position;
  if (!anchor.playing) return v.position;
  // At most a second ahead: the audio may be buffering.
  const ahead = Math.min(1, (performance.now() - anchor.at) / 1000);
  return v.duration ? Math.min(v.duration, anchor.pos + ahead) : anchor.pos + ahead;
}
