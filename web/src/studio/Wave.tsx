import { useEffect, useRef } from "react";
import { onTick } from "@/lib/tick";
import { engine } from "@/player/engine";
import { useViewPlaying } from "@/player/view";

/**
 * The spectrum, for themes: hidden unless the theme shows .rp-wave. Its look
 * comes from CSS: --wave-style: bars | line | ring, --wave-color.
 */
export function Wave({ place }: { place: "floor" | "art" }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const playing = useViewPlaying();
  const live = useRef(playing);
  live.current = playing;

  useEffect(() => {
    const c = ref.current;
    const g = c?.getContext("2d");
    if (!c || !g) return;
    const N = 72;
    const raw = new Float32Array(N);
    const v = new Float32Array(N);
    let style = "bars", color = "#fff", shown = false, checked = -1e9, raf = 0;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (now - checked > 700) {
        checked = now;
        const cs = getComputedStyle(c);
        style = cs.getPropertyValue("--wave-style").trim() || "bars";
        color = cs.getPropertyValue("--wave-color").trim() || cs.getPropertyValue("--np-accent").trim() || "#fff";
        // The ring belongs around the artwork, the others on the floor.
        shown = cs.display !== "none" && (style === "ring") === (place === "art");
        const k = Math.min(2, devicePixelRatio || 1);
        const w = Math.round(c.clientWidth * k), h = Math.round(c.clientHeight * k);
        if (c.width !== w || c.height !== h) [c.width, c.height] = [w, h];
        if (!shown) g.clearRect(0, 0, c.width, c.height);
      }
      if (!onTick(now) || !shown) return;
      const real = live.current && engine.spectrum(raw);
      for (let i = 0; i < N; i++) {
        // Remote playback and simple mode have no spectrum: a calm swell instead.
        const target = real ? Math.max(0, raw[i] - 0.12) / 0.88 : live.current ? 0.22 + 0.14 * Math.sin(now / 700 + i / 5) + 0.08 * Math.sin(now / 310 + i / 2.3) : 0.03;
        v[i] += (target - v[i]) * (target > v[i] ? 0.7 : 0.26);
      }
      const { width: w, height: h } = c;
      g.clearRect(0, 0, w, h);
      g.fillStyle = g.strokeStyle = color;
      if (style === "ring") {
        const r = Math.min(w, h) / 2;
        const inner = r * 0.79;
        g.lineCap = "round";
        g.lineWidth = Math.max(2, r * 0.018);
        g.beginPath();
        for (let i = 0; i < N * 2; i++) {
          const a = (i / (N * 2)) * Math.PI * 2 - Math.PI / 2;
          const x = v[i < N ? i : N * 2 - 1 - i]; // mirrored, so the ends meet
          const o = inner + r * (0.015 + x * 0.18);
          g.moveTo(w / 2 + Math.cos(a) * inner, h / 2 + Math.sin(a) * inner);
          g.lineTo(w / 2 + Math.cos(a) * o, h / 2 + Math.sin(a) * o);
        }
        g.stroke();
      } else if (style === "line") {
        const y = (i: number) => h * (0.92 - v[i] * 0.8);
        g.beginPath();
        g.moveTo(0, y(0));
        for (let i = 1; i < N; i++) {
          const x0 = ((i - 1) / (N - 1)) * w, x1 = (i / (N - 1)) * w;
          g.quadraticCurveTo(x0, y(i - 1), (x0 + x1) / 2, (y(i - 1) + y(i)) / 2);
        }
        g.lineTo(w, y(N - 1));
        g.lineWidth = Math.max(2, h * 0.012);
        g.stroke();
        g.lineTo(w, h);
        g.lineTo(0, h);
        g.globalAlpha = 0.16;
        g.fill();
        g.globalAlpha = 1;
      } else {
        const step = w / N;
        for (let i = 0; i < N; i++) {
          const bh = Math.max(2, v[i] * h);
          g.fillRect(i * step + step * 0.18, h - bh, step * 0.64, bh);
        }
      }
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [place]);
  return <canvas ref={ref} aria-hidden className={`rp-wave ${place === "art" ? "!inset-0 !h-full" : ""}`} />;
}
