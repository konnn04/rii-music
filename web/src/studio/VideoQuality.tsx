import { usePlayerPrefs, useSetPrefs } from "@/lyrics/words";
import { t } from "@/i18n";
import { Row, Segmented } from "@/components/ui/form";

const HEIGHTS = [360, 480, 720, 1080];

/** How sharp the music video may be. */
export function VideoQuality() {
  const p = usePlayerPrefs();
  const set = useSetPrefs();
  return (
    <Row label={t("studio.video.quality")} hint={t("studio.video.qualityHint")}>
      <Segmented
        label={t("studio.video.quality")}
        value={String(p.videoHeight || 720)}
        options={HEIGHTS.map((h) => [String(h), `${h}p`])}
        onChange={(v) => set({ videoHeight: Number(v) })}
      />
    </Row>
  );
}
