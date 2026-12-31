// When each word of a line lights up: measured from the singer's voice by the
// server (GET …/lyrics/words), else spread evenly over the line.

import { useMemo, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type Lyrics, type LyricFx, type PlayerPrefs, type Settings, type SungWord, type WordTiming } from "@/lib/api";
import { queryClient, useSaveSettings, useSettings } from "@/lib/queries";
import { useLite } from "@/lib/lite";
import { lang } from "@/i18n";
import { romajiWords } from "./romaji";

/** `orig`: the original text, when `text` is its romaji. */
export type Line = { t: number; text: string; orig?: string };

/** Mirrors parseLRCLines on the server: same lines, same order. */
export function parseLRC(lrc: string): Line[] {
  const out: Line[] = [];
  let offset = 0;
  for (const raw of lrc.split(/\r?\n/)) {
    const off = raw.match(/^\[offset:\s*([+-]?\d+)\]/i);
    if (off) offset = parseInt(off[1], 10) / 1000;
    const stamps = [...raw.matchAll(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g)];
    if (!stamps.length) continue;
    // <mm:ss.xx> are word times (enhanced LRC), read by the server.
    const text = raw
      .replace(/\[[^\]]*\]/g, "")
      .replace(/<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g, "")
      .trim();
    for (const m of stamps) {
      const frac = m[3] ? parseInt(m[3], 10) / Math.pow(10, m[3].length) : 0;
      out.push({ t: parseInt(m[1], 10) * 60 + parseInt(m[2], 10) + frac - offset, text });
    }
  }
  return out.sort((a, b) => a.t - b.t);
}

export function activeIndex(lines: Line[], at: number) {
  let active = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].t <= at + 0.15) active = i;
    else break;
  }
  return active;
}

export const LYRIC_FX: LyricFx[] = ["sweep", "glow", "sparkle", "wave", "bounce", "3d", "focus", "none"];

export const DEFAULT_PREFS: PlayerPrefs = {
  theme: "default",
  lyrics: "side",
  fx: "sweep",
  words: "voice",
  video: false,
  videoHeight: 720,
  romaji: false,
  romajiMain: false,
  translate: false,
  translateTo: "",
  translateVia: "mymemory",
  libreUrl: "",
  aiBaseUrl: "",
  aiModel: "",
  aiKeySet: false,
  libreKeySet: false,
};

export function usePlayerPrefs(): PlayerPrefs {
  const p = useSettings().data?.player;
  return p ?? DEFAULT_PREFS;
}

/** Change some of the player settings (saved to the account). */
export function useSetPrefs() {
  const save = useSaveSettings();
  return (p: Partial<PlayerPrefs>) => {
    const old = queryClient.getQueryData<Settings>(["settings"])?.player ?? DEFAULT_PREFS;
    save.mutate({ player: { ...old, ...p } });
  };
}

/** The effect to draw, outside React. */
export const fxNow = (): LyricFx => (useLite.getState().active ? "none" : (queryClient.getQueryData<Settings>(["settings"])?.player ?? DEFAULT_PREFS).fx);

/** The effect to draw: the chosen one, or plain highlighting on weak devices. */
export function useFxName(): LyricFx {
  const fx = usePlayerPrefs().fx;
  return useLite((l) => l.active) ? "none" : fx;
}

export const hasKana = (s: string) => /[\u3040-\u30ff]/.test(s);

const CJK = /[\u3040-\u30ff\u3400-\u9fff]/;

/** Even spread, used until (or instead of) the measured times. */
export function linearWords(line: Line, end: number): SungWord[] {
  const parts = line.text.match(/[\u3040-\u30ff\u3400-\u9fff][^\S\r\n]*|[^\s\u3040-\u30ff\u3400-\u9fff]+\s*/g) ?? [];
  const size = (w: string) => (CJK.test(w) ? 2.5 : w.trim().length + 1);
  const total = parts.reduce((n, w) => n + size(w), 0);
  // A long gap after the line is music, not a slow singer.
  const span = Math.min(end - line.t, Math.max(2, total * 0.16)) * 1000;
  let at = line.t * 1000;
  return parts.map((w) => {
    const s = at;
    at += (size(w) / total) * span;
    return { w, s, e: at, even: true };
  });
}

/** The measured times of a song, while "follow the singer" is chosen. */
export function useWordTiming(trackId: string | undefined, lyrics: Lyrics | undefined) {
  const mode = usePlayerPrefs().words;
  const synced = lyrics?.synced ?? "";
  return useQuery({
    queryKey: wordsKey(trackId, synced),
    queryFn: () => api<WordTiming>(`/api/tracks/${trackId}/lyrics/words`),
    enabled: mode === "voice" && !!trackId && !!synced,
    staleTime: Infinity,
    retry: 0,
  });
}

const wordsKey = (trackId: string | undefined, synced: string) => ["words", trackId, synced.length, synced.slice(0, 200)];

function wordsAt(mode: PlayerPrefs["words"], data: WordTiming | undefined, lyrics: Lyrics | undefined, lines: Line[], i: number): SungWord[] {
  if (mode === "line" || !lines[i]?.text) return [];
  const m = mode === "voice" ? data?.lines[i] : undefined;
  const { text, orig } = lines[i];
  if (m?.words.length && m.text === (orig ?? text)) {
    // The words belong to the audio: a new offset moves the lyrics' clock under them.
    const d = data!.method === "voice" ? (lyrics?.offsetMs ?? 0) - data!.offsetMs : 0;
    const words = d ? m.words.map((w) => ({ w: w.w, s: w.s + d, e: w.e + d })) : m.words;
    return orig ? romajiWords(words, text) : words;
  }
  return linearWords(lines[i], lines[i + 1]?.t ?? lines[i].t + 6);
}

/** Words of every line on the lyrics' clock, following the user's setting. Empty lists in "line" mode. */
export function useLineWords(trackId: string | undefined, lyrics: Lyrics | undefined, lines: Line[]): (i: number) => SungWord[] {
  const mode = usePlayerPrefs().words;
  const { data } = useWordTiming(trackId, lyrics);
  return (i) => wordsAt(mode, data, lyrics, lines, i);
}

/** The words of the active line; the same array while the line lasts, so SungLine keeps its elements. */
export function useActiveWords(trackId: string | undefined, lyrics: Lyrics | undefined, lines: Line[], active: number): SungWord[] {
  const wordsOf = useLineWords(trackId, lyrics, lines);
  const all = useRef(wordsOf);
  all.current = wordsOf;
  const probe = active >= 0 ? wordsOf(active) : [];
  const stamp = probe.length ? `${probe.length}:${probe[0].s}:${probe[probe.length - 1].e}` : "";
  return useMemo(() => (active >= 0 ? all.current(active) : []), [active, stamp, lines]);
}

/** The same outside React (for the taskbar's window): measured times once they are there. */
export function lineWordsNow(trackId: string, lyrics: Lyrics, lines: Line[], i: number): SungWord[] {
  const mode = (queryClient.getQueryData<Settings>(["settings"])?.player ?? DEFAULT_PREFS).words;
  const key = wordsKey(trackId, lyrics.synced);
  if (mode === "voice" && !queryClient.getQueryState(key))
    void queryClient.prefetchQuery({ queryKey: key, queryFn: () => api<WordTiming>(`/api/tracks/${trackId}/lyrics/words`), staleTime: Infinity, retry: 0 });
  return wordsAt(mode, queryClient.getQueryData<WordTiming>(key), lyrics, lines, i);
}

/** Romaji in place of the lines that have it, when it is the main line. */
export function mainLines(lines: Line[], romaji: string[] | undefined): Line[] {
  return romaji ? lines.map((l, i) => (romaji[i] ? { t: l.t, text: romaji[i], orig: l.text } : l)) : lines;
}

const textKey = (trackId: string | undefined, text: string) => [trackId, text.length, text.slice(0, 200)];

/** The romaji to put on the main line, outside React. */
export function mainRomajiNow(trackId: string, lyrics: Lyrics): string[] | undefined {
  const p = queryClient.getQueryData<Settings>(["settings"])?.player ?? DEFAULT_PREFS;
  if (!p.romaji || !p.romajiMain || !hasKana(lyrics.synced)) return undefined;
  const key = ["romaji", ...textKey(trackId, lyrics.synced)];
  if (!queryClient.getQueryState(key))
    void queryClient.prefetchQuery({ queryKey: key, queryFn: () => api<{ lines: string[] }>(`/api/tracks/${trackId}/lyrics/romaji`), staleTime: Infinity, retry: 0 });
  return queryClient.getQueryData<{ lines: string[] }>(key)?.lines;
}

/** `main`: romaji for the main line; `romaji`: for the line under it. */
export type SubLines = { main?: string[]; romaji?: string[]; translation?: string[]; loading: boolean; error: string; retry: () => void; japanese: boolean };

/** Romanised and translated lines, when switched on. */
export function useSubLines(trackId: string | undefined, lyrics: Lyrics | undefined): SubLines {
  const p = usePlayerPrefs();
  const text = lyrics?.synced || lyrics?.plain || "";
  const japanese = hasKana(text);
  const key = textKey(trackId, text);
  const to = p.translateTo || lang;
  const romaji = useQuery({
    queryKey: ["romaji", ...key],
    queryFn: () => api<{ lines: string[] }>(`/api/tracks/${trackId}/lyrics/romaji`),
    enabled: p.romaji && japanese && !!trackId,
    staleTime: Infinity,
    retry: 0,
  });
  const tr = useQuery({
    queryKey: ["translation", ...key, to, p.translateVia, p.aiModel, p.aiBaseUrl, p.libreUrl, p.aiKeySet, p.libreKeySet],
    queryFn: () => api<{ lines: string[]; same?: boolean }>(`/api/tracks/${trackId}/lyrics/translate`, { method: "POST", json: { to } }),
    enabled: p.translate && !!text && !!trackId,
    staleTime: Infinity,
    retry: 0,
  });
  return {
    japanese,
    main: p.romaji && p.romajiMain ? romaji.data?.lines : undefined,
    romaji: p.romaji && !p.romajiMain ? romaji.data?.lines : undefined,
    translation: p.translate ? tr.data?.lines : undefined,
    loading: (p.translate && tr.isFetching) || (p.romaji && romaji.isFetching),
    error: p.translate && tr.error && !tr.isFetching ? (tr.error as Error).message : "",
    retry: () => void tr.refetch(),
  };
}
