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

/** Built-in themes, written with the same hooks as user themes (docs/themes.md). */
export const BUILTIN: { id: string; css: string; preview: string }[] = [
  { id: "default", css: "", preview: "radial-gradient(circle at 30% 30%, #7c8cff, #2b2f55 55%, #0e0f12)" },
  { id: "vinyl", css: vinyl, preview: "radial-gradient(circle at 50% 50%, #e0a458 0 14%, #17120f 15% 17%, #2a211c 18% 24%, #17120f 25% 31%, #2a211c 32% 38%, #17120f 39% 60%, #5a3520 61%)" },
  { id: "wave", css: wave, preview: "linear-gradient(180deg, #06283d 0 45%, #1363df 46% 62%, #47b5ff 63% 78%, #dff6ff 79%)" },
  { id: "neon", css: neon, preview: "linear-gradient(180deg, #1b0638 0 48%, #ff2e97 49% 52%, #12002b 53%), #12002b" },
  { id: "poster", css: poster, preview: "linear-gradient(115deg, #f4efe6 0 55%, #e4432d 55.5%)" },
  { id: "cassette", css: cassette, preview: "radial-gradient(circle at 32% 55%, #f7ead0 0 9%, #3b2d23 10% 17%, transparent 18%), radial-gradient(circle at 68% 55%, #f7ead0 0 9%, #3b2d23 10% 17%, transparent 18%), linear-gradient(#f2b134 0 30%, #ed553b 31% 42%, #20639b 43%)" },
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
