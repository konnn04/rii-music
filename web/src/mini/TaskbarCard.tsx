import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { t } from "@/i18n";
import { BARS, receiveBars } from "./bars";
import { SungLine } from "@/lyrics/SungLine";
import { cardClock, receiveLine, type CardLine } from "./line";
import type { MiniCmd, MiniState } from "./MiniApp";
import "./taskbar.css";

/** The song on the Windows taskbar: no box of its own, it sits on the taskbar like Windows' own buttons. */
export function TaskbarCard({ state, send }: { state: MiniState; send: (cmd: MiniCmd) => void }) {
  const [line, setLine] = useState<CardLine | null>(null);
  const [wave, setWave] = useState(true);
  useEffect(() => receiveLine(setLine, setWave), []);
  return (
    <div className="tb" data-playing={state.playing ? "" : undefined} data-line={line ? "" : undefined}>
      <button type="button" className="tb-song" onClick={() => send("show")} title={t("player.miniOpenApp")}>
        {state.cover ? <img key={state.cover} src={state.cover} alt="" draggable={false} className="tb-cover" onError={(e) => (e.currentTarget.style.visibility = "hidden")} /> : <Icon name="music-note" size={18} />}
        <span className="tb-text" key={state.title}>
          <span className="tb-title">{state.title || t("ui.player.nothingPlaying")}</span>
          <span className="tb-artist">{state.artist}</span>
        </span>
        {line && (
          <span className="tb-lyric">
            <span className="tb-line" key={line.id}>
              <SungLine words={line.words} text={line.text} fx={line.fx} offsetSec={0} clock={cardClock} />
            </span>
            <span className="tb-artist">{state.title} · {state.artist}</span>
          </span>
        )}
      </button>
      <span className="tb-end">
        {wave && <Bars playing={state.playing} />}
        <span className="tb-buttons">
          <button type="button" onClick={() => send("prev")} aria-label={t("ui.player.prevTrack")} title={t("ui.player.prevTrack")}>
            <Icon name="skip-back" size={15} />
          </button>
          <button type="button" onClick={() => send("toggle")} aria-label={state.playing ? t("common.pause") : t("common.play")}>
            <Icon name={state.playing ? "pause" : "play"} size={16} />
          </button>
          <button type="button" onClick={() => send("next")} aria-label={t("ui.player.nextTrack")} title={t("ui.player.nextTrack")}>
            <Icon name="skip-forward" size={15} />
          </button>
        </span>
      </span>
    </div>
  );
}

/** Follows the music; sways on its own when the player sends nothing (simple mode, another device playing). */
function Bars({ playing }: { playing: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !playing) return;
    const bars = Array.from(el.children) as HTMLElement[];
    const low = new Array<number>(BARS).fill(0.3);
    const high = new Array<number>(BARS).fill(0.7);
    let quiet = 0;
    const stop = receiveBars((v) => {
      el.dataset.live = "";
      clearTimeout(quiet);
      quiet = window.setTimeout(() => delete el.dataset.live, 1000);
      v.forEach((x, i) => {
        // Each band against its own recent range, so every bar moves in every song.
        low[i] = Math.min(x, low[i] + 0.004);
        high[i] = Math.max(x, high[i] - 0.004);
        const y = (x - low[i]) / Math.max(0.12, high[i] - low[i]);
        bars[i].style.transform = `scaleY(${(0.18 + 0.82 * Math.min(1, y)).toFixed(3)})`;
      });
    });
    return () => {
      clearTimeout(quiet);
      stop();
      delete el.dataset.live;
      for (const b of bars) b.style.transform = "";
    };
  }, [playing]);
  return (
    <span ref={ref} className="tb-bars" aria-hidden>
      {Array.from({ length: BARS }, (_, i) => (
        <i key={i} />
      ))}
    </span>
  );
}
