import { useState } from "react";
import { api, type LyricFx, type PlayerPrefs, type Settings } from "@/lib/api";
import { queryClient, useLyrics } from "@/lib/queries";
import { useViewTrack } from "@/player/view";
import { useLite } from "@/lib/lite";
import { t } from "@/i18n";
import { Button } from "@/components/ui/Button";
import { Row, Segmented, Select, Toggle } from "@/components/ui/form";
import { toast } from "@/components/ui/Toast";
import { LYRIC_FX, usePlayerPrefs, useSetPrefs, useWordTiming } from "./words";
import "./fx.css";

/** How lyrics light up, and the extra lines under them. Used in Settings and in the player's drawer. */
export function LyricsSettings({ compact = false }: { compact?: boolean }) {
  const p = usePlayerPrefs();
  const set = useSetPrefs();
  const lite = useLite((l) => l.active);
  const track = useViewTrack();
  const lyrics = useLyrics(track?.id).data;
  const timing = useWordTiming(track?.id, lyrics);
  // Whether the song on the bar really follows the singer.
  const state = p.words !== "voice" || !lyrics?.synced ? "" : timing.data ? timing.data.method : timing.isError ? "failed" : "listening";
  return (
    <>
      <div className="py-4">
        <div className="mb-2 text-body">{t("studio.fx.title")}</div>
        {lite && <p className="mb-2 text-body-sm text-warning">{t("studio.fx.lite")}</p>}
        <div role="radiogroup" aria-label={t("studio.fx.title")} className={`grid gap-2 ${compact ? "grid-cols-2" : "grid-cols-2 md:grid-cols-4"}`}>
          {LYRIC_FX.map((fx) => (
            <FxCard key={fx} fx={fx} on={p.fx === fx} onClick={() => set({ fx })} />
          ))}
        </div>
      </div>
      <Row label={t("studio.words.title")} tip={t("studio.words.tip")} hint={state ? t(`studio.words.state.${state}`) : undefined}>
        <Segmented
          label={t("studio.words.title")}
          value={p.words}
          options={[
            ["voice", t("studio.words.voice")],
            ["linear", t("studio.words.linear")],
            ["line", t("studio.words.line")],
          ]}
          onChange={(v) => set({ words: v as PlayerPrefs["words"] })}
        />
      </Row>
      <Toggle label={t("studio.romaji.title")} hint={t("studio.romaji.hint")} on={p.romaji} set={(romaji) => set({ romaji })} />
      {p.romaji && (
        <Row label={t("studio.romaji.main")} hint={t("studio.romaji.mainHint")}>
          <Segmented
            label={t("studio.romaji.main")}
            value={p.romajiMain ? "romaji" : "original"}
            options={[
              ["original", t("studio.romaji.original")],
              ["romaji", "Romaji"],
            ]}
            onChange={(v) => set({ romajiMain: v === "romaji" })}
          />
        </Row>
      )}
      <Toggle label={t("studio.translate.title")} hint={t("studio.translate.hint")} on={p.translate} set={(translate) => set({ translate })} />
      <TranslateSettings p={p} set={set} />
    </>
  );
}

/** A sample of the effect, playing on hover and while chosen. */
function FxCard({ fx, on, onClick }: { fx: LyricFx; on: boolean; onClick: () => void }) {
  const words = t("studio.fx.sample").split(" ");
  const letters = fx === "wave" || fx === "bounce" || fx === "3d";
  return (
    <button
      role="radio"
      aria-checked={on}
      onClick={onClick}
      className={`fx-card focus-ring flex h-20 flex-col items-center justify-center gap-1 overflow-hidden rounded-control bg-[#15171c] px-2 text-[#f2f3f5] ring-inset transition-shadow ${on ? "ring-2 ring-accent" : "ring-1 ring-white/10 hover:ring-white/30"}`}
    >
      <span className="ll whitespace-nowrap text-title-3 font-bold" data-fx={fx} style={{ "--lyric-on": "#f2f3f5" } as React.CSSProperties} aria-hidden>
        {words.map((w, i) => (
          <span key={i}>
            <span className="lw fx-demo" data-s={on ? "past" : "now"} style={{ "--i": i, "--n": w.length, animationDelay: `${i * 450}ms` } as React.CSSProperties}>
              {letters
                ? Array.from(w).map((c, k) => (
                    <span key={k} className="lc" style={{ "--k": k } as React.CSSProperties}>
                      {c}
                    </span>
                  ))
                : w}
            </span>{" "}
          </span>
        ))}
      </span>
      <span className="text-caption text-[#a3a8b3]">{t(`studio.fx.${fx}`)}</span>
    </button>
  );
}

const LANGS = ["vi", "en", "ja", "ko", "zh-CN", "fr", "es", "de", "pt", "id", "th", "ru"];

// OpenAI-compatible addresses; the model stays free text, names change often.
const AI_PRESETS: [string, string][] = [
  ["Gemini", "https://generativelanguage.googleapis.com/v1beta/openai"],
  ["OpenAI", "https://api.openai.com/v1"],
  ["Claude", "https://api.anthropic.com/v1"],
  ["Groq", "https://api.groq.com/openai/v1"],
  ["OpenRouter", "https://openrouter.ai/api/v1"],
  ["Ollama", "http://localhost:11434/v1"],
];

function TranslateSettings({ p, set }: { p: PlayerPrefs; set: (v: Partial<PlayerPrefs>) => void }) {
  return (
    <>
      <Row label={t("studio.translate.to")}>
        <Select
          label={t("studio.translate.to")}
          className="w-full md:w-56"
          value={p.translateTo}
          options={[["", t("studio.translate.auto")], ...LANGS.map((l): [string, string] => [l, langName(l)])]}
          onChange={(translateTo) => set({ translateTo })}
        />
      </Row>
      <Row label={t("studio.translate.via")} tip={t("studio.translate.viaTip")}>
        <Segmented
          label={t("studio.translate.via")}
          value={p.translateVia}
          options={[
            ["mymemory", t("studio.translate.free")],
            ["ai", "AI"],
            ["libre", "LibreTranslate"],
          ]}
          onChange={(v) => set({ translateVia: v as PlayerPrefs["translateVia"] })}
        />
      </Row>
      {p.translateVia === "ai" && (
        <div className="flex flex-col gap-3 py-4">
          <div className="flex flex-wrap gap-1.5">
            {AI_PRESETS.map(([name, url]) => (
              <button
                key={name}
                onClick={() => set({ aiBaseUrl: url })}
                className={`focus-ring h-8 rounded-full px-3 text-label ${p.aiBaseUrl === url ? "bg-accent text-fg-on-accent" : "bg-surface-2 text-fg-muted hover:text-fg"}`}
              >
                {name}
              </button>
            ))}
          </div>
          <TextField label={t("studio.translate.aiUrl")} value={p.aiBaseUrl} placeholder="https://…/v1" onSave={(aiBaseUrl) => set({ aiBaseUrl })} />
          <TextField label={t("studio.translate.aiModel")} value={p.aiModel} placeholder={t("studio.translate.aiModelHint")} onSave={(aiModel) => set({ aiModel })} />
          <KeyField service="ai" isSet={p.aiKeySet} />
        </div>
      )}
      {p.translateVia === "libre" && (
        <div className="flex flex-col gap-3 py-4">
          <TextField label={t("studio.translate.libreUrl")} value={p.libreUrl} placeholder="https://…" onSave={(libreUrl) => set({ libreUrl })} />
          <KeyField service="libre" isSet={p.libreKeySet} />
        </div>
      )}
    </>
  );
}

function langName(code: string): string {
  try {
    const n = new Intl.DisplayNames([document.documentElement.lang || "vi"], { type: "language" }).of(code) ?? code;
    return n.charAt(0).toUpperCase() + n.slice(1);
  } catch {
    return code;
  }
}

function TextField({ label, value, placeholder, onSave }: { label: string; value: string; placeholder?: string; onSave: (v: string) => void }) {
  const [v, setV] = useState<string | null>(null);
  const commit = () => {
    if (v !== null && v.trim() !== value) onSave(v.trim());
    setV(null);
  };
  return (
    <label className="flex flex-col gap-1">
      <span className="text-body-sm text-fg-muted">{label}</span>
      <input
        className="input h-10 text-body-sm"
        value={v ?? value}
        placeholder={placeholder}
        spellCheck={false}
        onChange={(e) => setV(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && commit()}
      />
    </label>
  );
}

function KeyField({ service, isSet }: { service: "ai" | "libre"; isSet: boolean }) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async (value: string) => {
    setBusy(true);
    try {
      queryClient.setQueryData(["settings"], await api<Settings>("/api/settings/translate-key", { method: "PUT", json: { service, key: value } }));
      setKey("");
      toast(t(value ? "studio.translate.keySaved" : "studio.translate.keyRemoved"), "success");
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="flex flex-col gap-1"
      onSubmit={(e) => {
        e.preventDefault();
        if (key.trim()) void save(key.trim());
      }}
    >
      <span className="text-body-sm text-fg-muted">{t("studio.translate.key")}</span>
      <div className="flex gap-2">
        <input
          className="input h-10 min-w-0 flex-1 text-body-sm"
          type="password"
          autoComplete="off"
          value={key}
          placeholder={t(isSet ? "studio.translate.keyKept" : "studio.translate.keyEmpty")}
          aria-label={t("studio.translate.key")}
          onChange={(e) => setKey(e.target.value)}
        />
        <Button type="submit" size="sm" className="!h-10" loading={busy} disabled={!key.trim()}>
          {t("common.save")}
        </Button>
        {isSet && (
          <Button size="sm" variant="ghost" className="!h-10" onClick={() => void save("")}>
            {t("common.delete")}
          </Button>
        )}
      </div>
      <span className="text-caption text-fg-subtle">{t("studio.translate.keyNote")}</span>
    </form>
  );
}
