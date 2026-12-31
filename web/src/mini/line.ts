// The lyric line on the Windows taskbar. The card (another window, same origin)
// asks, the player's window answers with the lines and where the song is, and
// the card keeps the time itself: a minimized player's timers are too slow.

const NAME = "rii-line";

export type Sung = { lines: { t: number; text: string }[]; pos: number; playing: boolean } | null;

/** In the player's window. `read` returns null when there is nothing to show. */
export function sendLine(read: () => Sung) {
  const ch = new BroadcastChannel(NAME);
  ch.onmessage = () => ch.postMessage({ sung: read() });
}

/** In the card: calls back with the line being sung, "" when there is none. */
export function receiveLine(on: (line: string) => void): () => void {
  const ch = new BroadcastChannel(NAME);
  let sung: Sung = null;
  let at = 0;
  let last = "";
  const show = () => {
    let line = "";
    // No answer for a while: the player's page is gone or reloading.
    if (sung?.playing && performance.now() - at < 3000) {
      const now = sung.pos + (performance.now() - at) / 1000 + 0.15;
      for (const l of sung.lines) {
        if (l.t > now) break;
        line = l.text;
      }
    }
    if (line !== last) on((last = line));
  };
  ch.onmessage = (e: MessageEvent<{ sung?: Sung }>) => {
    if (!e.data || !("sung" in e.data)) return;
    sung = e.data.sung ?? null;
    at = performance.now();
    show();
  };
  const ask = () => ch.postMessage("line");
  ask();
  const asking = window.setInterval(ask, 700);
  const showing = window.setInterval(show, 100);
  return () => {
    clearInterval(asking);
    clearInterval(showing);
    ch.close();
  };
}
