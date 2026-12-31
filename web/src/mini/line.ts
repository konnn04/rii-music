// The lyric line on the Windows taskbar. The card (another window, same origin)
// asks, the player's window answers with the lines, where the song is and the
// words around it, and the card keeps the time itself: a minimized player's
// timers are too slow.

import type { LyricFx, SungWord } from "@/lib/api";

const NAME = "rii-line";

/** `words`: of the current line and the next few, by line number. */
export type Sung = { lines: { t: number; text: string }[]; words: Record<number, SungWord[]>; fx: LyricFx; pos: number; playing: boolean } | null;
export type CardState = { sung: Sung; wave: boolean };
export type CardLine = { text: string; words: SungWord[]; fx: LyricFx; id: string };

/** In the player's window. */
export function sendLine(read: () => CardState) {
  const ch = new BroadcastChannel(NAME);
  ch.onmessage = () => ch.postMessage(read());
}

let clock = { pos: 0, at: 0 };
/** In the card: seconds on the lyrics' clock. */
export const cardClock = () => clock.pos + (performance.now() - clock.at) / 1000;

/** In the card: calls back when another line is sung (null: nothing to show) and when the wave is switched. */
export function receiveLine(onLine: (line: CardLine | null) => void, onWave: (on: boolean) => void): () => void {
  const ch = new BroadcastChannel(NAME);
  let sung: Sung = null;
  let at = 0;
  let last = "";
  const show = () => {
    let i = -1;
    // No answer for a while: the player's page is gone or reloading.
    if (sung?.playing && performance.now() - at < 3000) {
      const now = cardClock() + 0.15;
      while (i + 1 < sung.lines.length && sung.lines[i + 1].t <= now) i++;
    }
    const text = i >= 0 ? sung!.lines[i].text : "";
    const words = (text && sung!.words[i]) || [];
    // Measured words may come after the line has started.
    const id = text && `${i}:${text}:${words[0]?.s}:${words.at(-1)?.e}:${sung!.fx}`;
    if (id === last) return;
    last = id;
    onLine(text ? { text, words, fx: sung!.fx, id: `${i}:${text}` } : null);
  };
  ch.onmessage = (e: MessageEvent<CardState>) => {
    if (!e.data || !("sung" in e.data)) return;
    sung = e.data.sung ?? null;
    at = performance.now();
    if (sung) {
      // Small differences are the messages' own delay: following them would make the light jump.
      const off = sung.pos - cardClock();
      clock = Math.abs(off) > 0.12 ? { pos: sung.pos, at } : { pos: cardClock() + off * 0.2, at };
    }
    onWave(e.data.wave !== false);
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
