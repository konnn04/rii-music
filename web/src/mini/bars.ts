// The little wave on the Windows taskbar. The taskbar card is another window
// with the same origin, so the player sends it the spectrum over a channel,
// only while the card asks for it.

const NAME = "rii-bars";
export const BARS = 5;

/** In the player's window. */
export function sendBars(read: (out: Float32Array) => boolean) {
  const ch = new BroadcastChannel(NAME);
  const raw = new Float32Array(BARS + 2);
  let timer = 0;
  let asked = 0;
  ch.onmessage = () => {
    asked = performance.now();
    if (timer) return;
    timer = window.setInterval(() => {
      if (performance.now() - asked > 5000) {
        clearInterval(timer);
        timer = 0;
        return;
      }
      if (read(raw)) ch.postMessage(Array.from(raw.subarray(0, BARS)));
    }, 66);
  };
}

/** In the card: calls back with BARS values (0–1). */
export function receiveBars(on: (v: number[]) => void): () => void {
  const ch = new BroadcastChannel(NAME);
  ch.onmessage = (e) => Array.isArray(e.data) && on(e.data as number[]);
  const ask = () => ch.postMessage("bars");
  ask();
  const iv = window.setInterval(ask, 2000);
  return () => {
    clearInterval(iv);
    ch.close();
  };
}
