import { useEffect, useRef } from "react";
import type { PlayerPrefs } from "@/lib/api";
import { LyricsSettings } from "@/lyrics/LyricsSettings";
import { usePlayerPrefs, useSetPrefs } from "@/lyrics/words";
import { t } from "@/i18n";
import { IconButton } from "@/components/ui/Button";
import { Row, Segmented, Toggle } from "@/components/ui/form";
import { closeStudioPanel, useStudio } from "./state";
import { ThemePicker } from "./ThemePicker";
import { VideoQuality } from "./VideoQuality";

/**
 * Drawer to dress up the player and lyrics while they play. Outside the themed
 * element on purpose: no theme can hide the way back.
 */
export function StudioPanel() {
  return useStudio((s) => s.panel) ? <Panel /> : null;
}

function Panel() {
  const p = usePlayerPrefs();
  const set = useSetPrefs();
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const k = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || document.querySelector('[role="dialog"]:not([data-studio])')) return;
      e.stopImmediatePropagation();
      closeStudioPanel();
    };
    window.addEventListener("keydown", k, true);
    return () => {
      window.removeEventListener("keydown", k, true);
      before?.focus?.();
    };
  }, []);
  return (
    <aside
      ref={ref}
      tabIndex={-1}
      role="complementary"
      data-studio=""
      aria-label={t("studio.title")}
      className="fixed inset-x-0 bottom-0 z-[58] flex max-h-[72dvh] flex-col rounded-t-sheet bg-surface-1/95 pb-safe shadow-sheet backdrop-blur-xl outline-none animate-[sheet-up_250ms_var(--ease-out)]
        lg:inset-y-0 lg:left-auto lg:right-0 lg:max-h-none lg:w-[400px] lg:rounded-none lg:pt-safe lg:animate-[fade-in_180ms_ease-out]"
    >
      <header className="flex h-14 shrink-0 items-center gap-2 pl-5 pr-2">
        <h2 className="flex-1 text-title-3">{t("studio.title")}</h2>
        <IconButton icon="close" label={t("common.close")} size={20} onClick={closeStudioPanel} />
      </header>
      <div className="min-h-0 flex-1 divide-y divide-line overflow-y-auto px-5 pb-6">
        <ThemePicker editor />
        <div className="hidden lg:block">
          <Row label={t("studio.layout.title")}>
            <Segmented
              label={t("studio.layout.title")}
              value={p.lyrics}
              options={[
                ["side", t("studio.layout.side")],
                ["full", t("studio.layout.full")],
              ]}
              onChange={(v) => set({ lyrics: v as PlayerPrefs["lyrics"] })}
            />
          </Row>
        </div>
        <Toggle label={t("studio.video.title")} badge="BETA" hint={t("studio.video.hint")} on={p.video} set={(video) => set({ video })} />
        {p.video && <VideoQuality />}
        <LyricsSettings compact />
      </div>
    </aside>
  );
}
