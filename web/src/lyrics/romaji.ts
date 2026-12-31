// Romaji as the main line: the measured times belong to the original words, so
// they are carried over by syllable (mora).

import type { SungWord } from "@/lib/api";

const SMALL = /[ぁぃぅぇぉゃゅょゎァィゥェォャュョヮ]/;
const KANA = /[\u3040-\u30ff]/;
const HAN = /[\u3400-\u9fff々]/;

/** Syllables of Latin text; "n" on its own and doubled consonants count, as in Japanese. */
export function latinMora(s: string): number {
  const x = s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  return (x.match(/[aeiou]|n(?![aeiouy])|([bcdfghjklmpqrstvwz])(?=\1)|tch/g) ?? []).length;
}

/** Give the words of the original line to its romaji. */
export function romajiWords(words: SungWord[], romaji: string): SungWord[] {
  const parts = romaji.match(/\S+\s*/g) ?? [];
  if (!words.length || !parts.length) return [];
  const size = parts.map((p) => Math.max(0.5, latinMora(p)));
  const total = size.reduce((a, b) => a + b, 0);

  // Kana are one syllable each; kanji share what the romaji has left.
  let known = 0;
  let han = 0;
  for (const w of words)
    for (const c of w.w) {
      if (HAN.test(c)) han++;
      else if (KANA.test(c)) known += SMALL.test(c) ? 0 : 1;
    }
  for (const w of words) known += latinMora(w.w);
  const perHan = han ? Math.max(0.5, (total - known) / han) : 0;
  const weight = words.map((w) => {
    let n = latinMora(w.w);
    for (const c of w.w) n += HAN.test(c) ? perHan : KANA.test(c) && !SMALL.test(c) ? 1 : 0;
    return n;
  });
  const sum = weight.reduce((a, b) => a + b, 0);
  if (!sum) return [];

  // The time at a share of the line. On the border of two words: where the next
  // one starts, or where the last one ends.
  const at = (share: number, start: boolean) => {
    let left = share * sum;
    for (let i = 0; i < words.length; i++) {
      const last = i === words.length - 1;
      if (!weight[i]) continue;
      if (last || left < weight[i] - 1e-6 || (!start && left <= weight[i] + 1e-6)) return words[i].s + (words[i].e - words[i].s) * Math.min(1, Math.max(0, left / weight[i]));
      left -= weight[i];
    }
    return words[words.length - 1].e;
  };
  let done = 0;
  return parts.map((w, i) => {
    const s = at(done / total, true);
    done += size[i];
    return { w, s, e: Math.max(s, at(done / total, false)), ...(words[0].even ? { even: true } : {}) };
  });
}
