import { useEffect } from "react";
import type { PlayerTheme } from "@/lib/api";
import { useSettings } from "@/lib/queries";
import { usePlayerPrefs } from "@/lyrics/words";
import { applyThemeCSS } from "./css";
import { useStudio } from "./state";
import vinyl from "./themes/vinyl.css?raw";
import wave from "./themes/wave.css?raw";
import neon from "./themes/neon.css?raw";
import poster from "./themes/poster.css?raw";
import cassette from "./themes/cassette.css?raw";
import terminal from "./themes/terminal.css?raw";
import planet from "./themes/planet.css?raw";
import kinetic from "./themes/kinetic.css?raw";

/** Built-in themes, written with the same hooks as user themes (docs/themes.md). */
export const BUILTIN: { id: string; css: string; preview: string }[] = [
  { id: "default", css: "", preview: "radial-gradient(circle at 30% 30%, #7c8cff, #2b2f55 55%, #0e0f12)" },
  { id: "vinyl", css: vinyl, preview: "radial-gradient(circle at 50% 50%, #e0a458 0 14%, #17120f 15% 17%, #2a211c 18% 24%, #17120f 25% 31%, #2a211c 32% 38%, #17120f 39% 60%, #5a3520 61%)" },
  { id: "wave", css: wave, preview: "linear-gradient(180deg, #06283d 0 45%, #1363df 46% 62%, #47b5ff 63% 78%, #dff6ff 79%)" },
  { id: "neon", css: neon, preview: "linear-gradient(180deg, #1b0638 0 48%, #ff2e97 49% 52%, #12002b 53%), #12002b" },
  { id: "poster", css: poster, preview: "linear-gradient(115deg, #f4efe6 0 55%, #e4432d 55.5%)" },
  { id: "cassette", css: cassette, preview: "radial-gradient(circle at 32% 55%, #f7ead0 0 9%, #3b2d23 10% 17%, transparent 18%), radial-gradient(circle at 68% 55%, #f7ead0 0 9%, #3b2d23 10% 17%, transparent 18%), linear-gradient(#f2b134 0 30%, #ed553b 31% 42%, #20639b 43%)" },
  { id: "terminal", css: terminal, preview: "repeating-linear-gradient(0deg, rgb(0 0 0 / 0.5) 0 2px, transparent 2px 4px), linear-gradient(#46ff8a, #46ff8a) 18% 38% / 46% 8% no-repeat, linear-gradient(#2aa85b, #2aa85b) 18% 60% / 30% 8% no-repeat, #03140a" },
  { id: "planet", css: planet, preview: "radial-gradient(60% 9% at 50% 54%, transparent 62%, #ffd9b0 64% 84%, transparent 88%), radial-gradient(circle at 44% 42%, #ffb27a, #8a3ffc 24%, #1a0b3d 34%, transparent 35%), #05061a" },
  { id: "kinetic", css: kinetic, preview: "linear-gradient(#0b0b0f, #0b0b0f) 14% 30% / 66% 20% no-repeat, linear-gradient(#0b0b0f, #0b0b0f) 14% 68% / 42% 20% no-repeat, radial-gradient(circle at 92% 12%, #ffe9a8 0 30%, transparent 31%), #ffc83d" },
];

export function themeCSS(id: string, own: PlayerTheme[]): string {
  if (id.startsWith("custom:")) return own.find((x) => "custom:" + x.id === id)?.css ?? "";
  return BUILTIN.find((b) => b.id === id)?.css ?? "";
}

/** Keep the chosen theme (or the draft in the editor) applied. */
export function useApplyTheme() {
  const id = usePlayerPrefs().theme;
  const own = useSettings().data?.playerThemes;
  const draft = useStudio((s) => s.draft);
  const css = draft ?? themeCSS(id, own ?? []);
  useEffect(() => applyThemeCSS(css), [css]);
}
