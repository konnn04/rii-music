import { Fragment, memo, useLayoutEffect, useMemo, useRef, type CSSProperties } from "react";
import type { LyricFx, SungWord } from "@/lib/api";
import { clockNow } from "./clock";
import "./fx.css";

// Effects that move letters. Scripts whose letters join or stack (Arabic,
// Thai, Hindi…) keep whole words: splitting them would break the text.
const LETTER_FX = new Set<LyricFx>(["wave", "bounce", "3d"]);
const SAFE = /^[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{N}\p{P}\p{S}\p{M}\p{Zs}ー]+$/u;
const segmenter = typeof Intl !== "undefined" && "Segmenter" in Intl ? new Intl.Segmenter() : null;

/**
 * The line being sung. Every word carries --p (0 → 1 while it is sung) and
 * data-s (next | now | past), written each frame without React; fx.css turns
 * them into the chosen effect.
 */
export const SungLine = memo(function SungLine({ words, text, fx, offsetSec }: { words: SungWord[]; text: string; fx: LyricFx; offsetSec: number }) {
  const root = useRef<HTMLSpanElement>(null);
  const letters = LETTER_FX.has(fx) && SAFE.test(text);
  // Measured words flash on as the voice comes in and settle while it holds the
  // note. At a constant speed one word runs into the next and the rhythm is lost.
  const sung = words.length > 0 && !words[0].even;

  useLayoutEffect(() => {
    const els = Array.from(root.current?.querySelectorAll<HTMLElement>(":scope > .lw") ?? []);
    if (!els.length) return;
    const last = els.map(() => -1);
    let raf = 0;
    let drawn = -1e9;
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const now = performance.now();
      if (now - drawn < 13) return; // 60–75 a second is enough on faster screens
      drawn = now;
      const at = (clockNow() + offsetSec) * 1000;
      for (let i = 0; i < els.length; i++) {
        const w = words[i];
        const x = at <= w.s ? 0 : at >= w.e ? 1 : (at - w.s) / Math.max(1, w.e - w.s);
        const p = x === 0 || x === 1 ? x : Math.min(0.995, Math.max(0.005, Math.round((sung ? 1 - (1 - x) ** 3 : x) * 200) / 200));
        if (p === last[i]) continue;
        last[i] = p;
        els[i].style.setProperty("--p", String(p));
        const s = p === 0 ? "next" : p === 1 ? "past" : "now";
        if (els[i].dataset.s !== s) els[i].dataset.s = s;
      }
    };
    frame();
    return () => cancelAnimationFrame(raf);
  }, [words, offsetSec, letters, sung]);

  const body = useMemo(
    () =>
      words.map((w, i) => {
        const core = w.w.trimEnd();
        const parts = letters ? (segmenter ? Array.from(segmenter.segment(core), (s) => s.segment) : Array.from(core)) : null;
        return (
          <Fragment key={i}>
            <span className="lw" data-s="next" style={{ "--i": i, "--n": parts?.length ?? 1 } as CSSProperties}>
              {parts
                ? parts.map((c, k) => (
                    <span key={k} className="lc" style={{ "--k": k } as CSSProperties}>
                      {c}
                    </span>
                  ))
                : core}
            </span>
            {core.length < w.w.length && " "}
          </Fragment>
        );
      }),
    [words, letters],
  );

  if (!words.length) return <span className="ll" data-fx={fx} data-whole="">{text || "♪"}</span>;
  return (
    <span ref={root} className="ll" data-fx={fx} data-sung={sung ? "" : undefined} aria-label={text}>
      {body}
    </span>
  );
});
