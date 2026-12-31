import { create } from "zustand";
import { roomRole } from "@/player/roomFlag";
import { toast } from "@/components/ui/Toast";
import { t } from "@/i18n";
import { DEFAULT_MODEL, isModelId, type ModelId } from "./models";

/** Karaoke and Nghe chung exclude each other: everyone in a room hears the same audio. */
function blockedByRoom(): boolean {
  if (!roomRole()) return false;
  toast(t("karaoke.inRoom"), "error");
  return true;
}

export type KaraokeMode = "off" | "quick" | "ai";

export type SepStatus = {
  trackId: string;
  phase: "model" | "decode" | "separate" | "save" | "done" | "error";
  progress: number;
  error?: string;
  /** Where the model runs: a GPU name, or "cpu" (WASM). */
  backend?: string;
  /** Streaming separation: completed segments and total segment count. */
  doneSegs?: number;
  totalSegs?: number;
  /** True while the playhead is over a segment not separated yet. */
  inGap?: boolean;
};

export type KaraokeState = {
  /** Karaoke is on only while its screen is open… */
  mode: KaraokeMode;
  /** …and opens in the mode used last on this device. */
  lastMode: KaraokeMode;
  /** The note about AI separation (download, heat) was accepted once. */
  aiOk: boolean;
  /** AI separation model (Settings → Sound, or the AI confirmation). */
  model: ModelId;
  vocal: number;
  key: number;
  open: boolean;
  /** The mode menu is open: the controls stay. */
  menu: boolean;
  sep: SepStatus | null;
  ready: Record<string, true>;
  /** Song (uid) that ended before its AI instrumental was ready: held, not skipped. */
  holding: string | null;
};

const STORAGE_KEY = "rii-karaoke";

function parseMode(v: unknown): KaraokeMode {
  return v === "off" || v === "quick" || v === "ai" ? v : "off";
}

function clampVocal(v: unknown): number {
  if (typeof v !== "number" || !Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

function clampKey(v: unknown): number {
  if (typeof v !== "number" || !Number.isFinite(v)) return 0;
  return Math.max(-6, Math.min(6, Math.round(v))) || 0;
}

type Persisted = Pick<KaraokeState, "model" | "vocal" | "key" | "lastMode" | "aiOk">;

function loadPersisted(): Persisted {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const data = raw ? (JSON.parse(raw) as Record<string, unknown> | null) : null;
    return {
      model: isModelId(data?.model) ? data.model : DEFAULT_MODEL,
      vocal: clampVocal(data?.vocal),
      key: clampKey(data?.key),
      lastMode: parseMode(data?.mode),
      aiOk: data?.aiOk === true,
    };
  } catch {
    return { model: DEFAULT_MODEL, vocal: 0, key: 0, lastMode: "off", aiOk: false };
  }
}

function savePersisted(s: Persisted) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ model: s.model, vocal: s.vocal, key: s.key, mode: s.lastMode, aiOk: s.aiOk }));
  } catch {
    /* ignore */
  }
}

export const useKaraoke = create<KaraokeState>()(() => ({
  ...loadPersisted(),
  mode: "off",
  open: false,
  menu: false,
  sep: null,
  holding: null,
  ready: {},
}));

useKaraoke.subscribe((s, prev) => {
  if (s.model !== prev.model || s.vocal !== prev.vocal || s.key !== prev.key || s.lastMode !== prev.lastMode || s.aiOk !== prev.aiOk) {
    savePersisted(s);
  }
});

export function setKaraokeMode(m: KaraokeMode): void {
  if (m !== "off" && blockedByRoom()) return;
  useKaraoke.setState({ mode: parseMode(m), lastMode: parseMode(m) });
}

export function setVocal(v: number): void {
  useKaraoke.setState({ vocal: clampVocal(v) });
}

export function setKey(k: number): void {
  useKaraoke.setState({ key: clampKey(k) });
}

/** Opens in the mode used last; closing the karaoke screen also turns karaoke off. */
export function openKaraoke(open: boolean): void {
  if (open && blockedByRoom()) return;
  const { lastMode, aiOk } = useKaraoke.getState();
  useKaraoke.setState(open ? { open: true, mode: lastMode === "ai" && !aiOk ? "off" : lastMode } : { open: false, mode: "off" });
}

export function setKaraokeModel(m: ModelId): void {
  if (isModelId(m)) useKaraoke.setState({ model: m });
}
