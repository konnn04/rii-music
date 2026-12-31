import { useState } from "react";
import { DropdownMenu } from "radix-ui";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Icon } from "@/components/ui/Icon";
import { Slider } from "@/components/ui/Slider";
import { Tip } from "@/components/ui/Tips";
import { t } from "@/i18n";
import { engine } from "@/player/engine";
import { usePlayer } from "@/player/store";
import { ensureInstrumental, cancelSeparation } from "./separate";
import { setKaraokeMode, setKaraokeModel, setKey, setVocal, useKaraoke } from "./store";
import { MODEL_IDS, MODELS, type ModelId } from "./models";

function fmtKey(k: number): string {
  if (k === 0) return "0";
  return k > 0 ? `+${k}` : `−${Math.abs(k)}`;
}

/** One slim row: how the voice is removed, its level, the key. Details are behind the (i). */
export function KaraokeControls() {
  const mode = useKaraoke((s) => s.mode);
  const vocal = useKaraoke((s) => s.vocal);
  const key = useKaraoke((s) => s.key);
  const sep = useKaraoke((s) => s.sep);
  const ready = useKaraoke((s) => s.ready);
  const model = useKaraoke((s) => s.model);
  const aiOk = useKaraoke((s) => s.aiOk);
  const trackId = usePlayer((s) => s.current?.track.id ?? null);
  const curUid = usePlayer((s) => s.current?.uid ?? null);
  const holding = useKaraoke((s) => !!s.holding && s.holding === curUid);
  // The first AI separation downloads a model and warms up the machine: say so once.
  const [ask, setAsk] = useState<ModelId | null>(null);

  const startAi = (m: ModelId) => {
    setKaraokeModel(m);
    setKaraokeMode("ai");
  };
  const simple = engine.simpleMode;
  const vocalPct = Math.round(vocal * 100);
  const job = trackId && sep?.trackId === trackId ? sep : null;
  const working = !!job && job.phase !== "error" && job.phase !== "done";
  const pct = job ? Math.round(Math.max(0, Math.min(1, job.progress)) * 100) : 0;
  const aiReady = mode === "ai" && !!trackId && !!ready[trackId] && !working;
  const step = working
    ? job.phase === "separate" && job.totalSegs
      ? t("karaokeStream.separating", { done: job.doneSegs ?? 0, total: job.totalSegs })
      : t(`karaoke.phase.${job.phase}`)
    : "";

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1.5">
        <DropdownMenu.Root modal={false} onOpenChange={(menu) => useKaraoke.setState({ menu })}>
          <DropdownMenu.Trigger asChild>
            <button className={`focus-ring flex h-9 items-center gap-2 rounded-full px-3 text-label transition-colors duration-fast ${mode === "off" ? "bg-white/10 hover:bg-white/20" : "bg-np-accent text-np-on-accent"}`}>
              <Icon name={working ? "loader" : "mic"} size={16} />
              <span className="max-w-44 truncate">{mode === "ai" ? `AI · ${t(`karaoke.model.${model}.short`)}` : t(mode === "off" ? "karaoke.voiceKept" : "karaoke.modes.quick")}</span>
              {aiReady && <Icon name="check" size={14} />}
              <Icon name="chevron-down" size={14} />
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content side="top" align="start" sideOffset={8} collisionPadding={12} className="menu-content w-72">
              <ModeItem on={mode === "off"} name={t("karaoke.voiceKept")} onPick={() => setKaraokeMode("off")} />
              <ModeItem on={mode === "quick"} name={t("karaoke.modes.quick")} note={t(simple ? "karaoke.simpleModeHint" : "karaoke.quickNote")} disabled={simple} onPick={() => setKaraokeMode("quick")} />
              <DropdownMenu.Separator className="my-1 h-px bg-line" />
              {MODEL_IDS.map((id) => (
                <ModeItem
                  key={id}
                  on={mode === "ai" && model === id}
                  name={`AI · ${t(`karaoke.model.${id}.short`)}`}
                  note={`~${MODELS[id].sizeMb} MB`}
                  onPick={() => (aiOk ? startAi(id) : setAsk(id))}
                />
              ))}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
        <Tip label={t("karaoke.mode")} className="!text-np-fg-muted hover:!text-fg">
          <span className="whitespace-pre-line">{t("karaoke.modeTip")}</span>
        </Tip>

        {mode === "quick" && !simple && (
          <div className="flex h-9 items-center gap-2 rounded-full bg-white/10 px-3" title={t("karaoke.vocal")}>
            <Icon name="volume" size={16} className="text-np-fg-muted" />
            <div className="w-24">
              <Slider label={t("karaoke.vocal")} value={vocalPct} max={100} step={1} np valueText={`${vocalPct}%`} onChange={(v) => setVocal(v / 100)} />
            </div>
            <span className="w-8 text-right text-caption text-np-fg-muted tabular">{vocalPct}%</span>
          </div>
        )}

        {!simple && (
          <div className="flex h-9 items-center rounded-full bg-white/10 px-1" role="group" aria-label={t("karaoke.key")}>
            <KeyButton label={t("karaoke.keyDown")} disabled={key <= -6} onClick={() => setKey(key - 1)}>
              −
            </KeyButton>
            <button
              type="button"
              aria-label={t("karaoke.keyReset")}
              title={t("karaoke.keyReset")}
              onClick={() => setKey(0)}
              className="focus-ring h-7 rounded-full px-1.5 text-label tabular hover:bg-white/10"
            >
              <span className="text-np-fg-muted">{t("karaoke.keyShort")}</span> {fmtKey(key)}
            </button>
            <KeyButton label={t("karaoke.keyUp")} disabled={key >= 6} onClick={() => setKey(key + 1)}>
              +
            </KeyButton>
          </div>
        )}

        {job?.phase === "error" && trackId && (
          <button role="alert" onClick={() => void ensureInstrumental(trackId)} className="focus-ring flex h-9 max-w-full items-center gap-2 rounded-full bg-danger/20 px-3 text-caption" title={job.error}>
            <Icon name="alert" size={16} className="text-danger" />
            <span className="truncate">{job.error || t("karaoke.phase.error")}</span>
            <span className="font-semibold">{t("common.retry")}</span>
          </button>
        )}
      </div>

      {working && (
        <div className="flex items-center gap-3 text-caption text-np-fg-muted">
          <span className="min-w-0 truncate" title={job.backend === "cpu" ? t("karaoke.cpu") : job.backend}>
            {holding ? t("karaoke.holding") : job.inGap ? t("karaokeStream.gap") : step}
          </span>
          <div className="h-1 min-w-16 flex-1 overflow-hidden rounded-full bg-white/15" role="progressbar" aria-label={step} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full rounded-full bg-np-accent transition-[width] duration-fast" style={{ width: `${pct}%` }} />
          </div>
          <span className="tabular">{pct}%</span>
          <button type="button" onClick={cancelSeparation} className="focus-ring rounded-full px-2 py-0.5 hover:bg-white/10 hover:text-fg">
            {t("common.cancel")}
          </button>
        </div>
      )}

      {ask && (
        <Dialog
          top
          open
          onOpenChange={(o) => !o && setAsk(null)}
          title={t("karaoke.confirm.title")}
          description={t("karaoke.confirm.desc")}
          footer={
            <>
              <Button variant="ghost" onClick={() => setAsk(null)}>
                {t("common.cancel")}
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  useKaraoke.setState({ aiOk: true });
                  startAi(ask);
                  setAsk(null);
                }}
              >
                {t("karaoke.confirm.start", { size: MODELS[ask].sizeMb })}
              </Button>
            </>
          }
        >
          <p className="text-body-sm">{t(`karaoke.model.${ask}.desc`)}</p>
          <p className="mt-3 text-caption text-fg-muted">{t("karaoke.confirm.note")}</p>
        </Dialog>
      )}
    </div>
  );
}

function KeyButton({ label, disabled, onClick, children }: { label: string; disabled: boolean; onClick: () => void; children: string }) {
  return (
    <button type="button" aria-label={label} title={label} disabled={disabled} onClick={onClick} className="focus-ring flex size-7 items-center justify-center rounded-full text-label hover:bg-white/15 disabled:pointer-events-none disabled:opacity-35">
      {children}
    </button>
  );
}

function ModeItem({ on, name, note, disabled, onPick }: { on: boolean; name: string; note?: string; disabled?: boolean; onPick: () => void }) {
  return (
    <DropdownMenu.CheckboxItem checked={on} disabled={disabled} className="menu-item !h-auto min-h-10 py-1.5 data-[disabled]:opacity-50" onSelect={onPick}>
      <span className="min-w-0 flex-1">
        <span className="block truncate">{name}</span>
        {note && <span className="block text-caption text-fg-muted">{note}</span>}
      </span>
      {on && <Icon name="check" size={18} className="text-accent" />}
    </DropdownMenu.CheckboxItem>
  );
}
