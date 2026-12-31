import { useEffect, useImperativeHandle, useRef, type Ref } from "react";
import { coverUrl } from "@/lib/api";

const N = 64;
const BG = [14, 15, 18]; // #0E0F12

export type BackdropHandle = { draw: (beat: number, energy: number) => void };

/** Gaussian blur of N×N RGBA pixels, one direction. */
function blurPass(src: Float32Array, kernel: number[], step: number, across: number): Float32Array {
  const out = new Float32Array(src.length);
  const r = kernel.length - 1;
  for (let line = 0; line < N; line++)
    for (let i = 0; i < N; i++)
      for (let c = 0; c < 3; c++) {
        let v = 0;
        for (let k = -r; k <= r; k++) v += src[(line * across + Math.max(0, Math.min(N - 1, i + k)) * step) * 4 + c] * kernel[Math.abs(k)];
        out[(line * across + i * step) * 4 + c] = v;
      }
  return out;
}

function small(): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement("canvas");
  c.width = c.height = N;
  return [c, c.getContext("2d", { willReadFrequently: true })!];
}

/** The blurred cover at 90 % over the dark ground, more or less vivid. */
function toned(px: Float32Array, saturate: number, brightness: number): HTMLCanvasElement {
  const [c, g] = small();
  const im = g.createImageData(N, N);
  for (let i = 0; i < px.length; i += 4) {
    const lum = 0.213 * px[i] + 0.715 * px[i + 1] + 0.072 * px[i + 2];
    for (let k = 0; k < 3; k++) im.data[i + k] = Math.min(255, Math.max(0, (lum + (px[i + k] - lum) * saturate) * brightness)) * 0.9 + BG[k] * 0.1;
    im.data[i + 3] = 255;
  }
  g.putImageData(im, 0, 0);
  return c;
}

function blurred(img: HTMLImageElement, sigma: number): Float32Array {
  const [, g] = small();
  g.imageSmoothingQuality = "high";
  const side = Math.min(img.naturalWidth, img.naturalHeight);
  g.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, N, N);
  const kernel = Array.from({ length: Math.ceil(sigma * 3) + 1 }, (_, i) => Math.exp((-i * i) / (2 * sigma * sigma)));
  const sum = kernel.reduce((a, k, i) => a + (i ? 2 * k : k), 0);
  const k = kernel.map((x) => x / sum);
  return blurPass(blurPass(Float32Array.from(g.getImageData(0, 0, N, N).data), k, 1, N), k, N, 1);
}

/**
 * What is behind Now Playing: the cover blurred, darkened, with colour that
 * spreads with the music. All of it is drawn on one tiny canvas and stretched.
 * As CSS (a blur() and four see-through layers over the whole window, redone
 * every frame) it filled a laptop's graphics chip and made videos stutter.
 */
export function Backdrop({ trackId, fx, ref }: { trackId: string | undefined; fx: boolean; ref: Ref<BackdropHandle> }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const art = useRef<{ calm: HTMLCanvasElement; loud: HTMLCanvasElement } | null>(null);
  const last = useRef({ beat: 0, energy: 0, accent: "#fff", checked: -1e9 });
  const fxOn = useRef(fx);
  fxOn.current = fx;

  const draw = (beat: number, energy: number) => {
    const el = canvas.current;
    const g = el?.getContext("2d", { alpha: false });
    if (!el || !g || !el.width) return;
    const m = last.current;
    [m.beat, m.energy] = [beat, energy];
    const { width: w, height: h } = el;
    g.globalCompositeOperation = "source-over";
    g.globalAlpha = 1;
    g.fillStyle = `rgb(${BG})`;
    g.fillRect(0, 0, w, h);
    if (art.current) {
      const s = Math.max(w, h) * (1.25 + beat * 0.12);
      g.drawImage(art.current.calm, (w - s) / 2, (h - s) / 2, s, s);
      if (energy > 0) {
        g.globalAlpha = Math.min(1, energy);
        g.drawImage(art.current.loud, (w - s) / 2, (h - s) / 2, s, s);
      }
    }
    const shade = g.createLinearGradient(0, 0, 0, h);
    shade.addColorStop(0, `rgb(${BG} / 0.64)`.replace(/,/g, " "));
    shade.addColorStop(0.55, `rgb(${BG} / 0.78)`.replace(/,/g, " "));
    shade.addColorStop(1, `rgb(${BG} / 0.92)`.replace(/,/g, " "));
    g.globalAlpha = 1 - energy * 0.28 - beat * 0.12;
    g.fillStyle = shade;
    g.fillRect(0, 0, w, h);

    const glow = beat * 0.5 + energy * 0.22;
    if (!fxOn.current || glow < 0.004) return;
    const now = performance.now();
    if (now - m.checked > 500) {
      m.checked = now;
      m.accent = getComputedStyle(el).color; // --np-accent, as a plain colour
    }
    const spread = 0.9 + energy * 0.25 + beat * 0.08;
    g.globalCompositeOperation = "screen";
    for (const [y, rx, ry, a] of [
      [0.38, 0.6, 0.45, 0.7],
      [1.05, 0.8, 0.4, 0.45],
    ]) {
      g.save();
      g.translate(w / 2, h / 2 + (y - 0.5) * h * spread);
      g.scale(rx * w * spread, ry * h * spread);
      const r = g.createRadialGradient(0, 0, 0, 0, 0, 0.7);
      r.addColorStop(0, m.accent);
      r.addColorStop(1, "transparent");
      g.globalAlpha = Math.min(1, glow * a);
      g.fillStyle = r;
      g.fillRect(-0.7, -0.7, 1.4, 1.4);
      g.restore();
    }
  };
  const latest = useRef(draw);
  latest.current = draw;
  useImperativeHandle(ref, () => ({ draw: (b, e) => latest.current(b, e) }), []);

  // The canvas has the window's shape.
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const fit = () => {
      const { offsetWidth: w, offsetHeight: h } = el;
      if (!w || !h) return;
      const k = N / Math.max(w, h);
      const [cw, ch] = [Math.max(2, Math.round(w * k)), Math.max(2, Math.round(h * k))];
      if (el.width !== cw || el.height !== ch) [el.width, el.height] = [cw, ch];
      latest.current(last.current.beat, last.current.energy);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    let live = true;
    const show = () => latest.current(last.current.beat, last.current.energy);
    if (!trackId) {
      art.current = null;
      show();
      return;
    }
    const img = new Image();
    img.onload = () => {
      const el = canvas.current;
      if (!live || !el) return;
      // 64 px on the screen, on the small copy.
      const px = blurred(img, Math.min(10, Math.max(1.5, (64 / Math.max(320, el.offsetWidth, el.offsetHeight)) * N)));
      art.current = fx ? { calm: toned(px, 1.15, 0.92), loud: toned(px, 1.9, 1.32) } : { calm: toned(px, 1.2, 1), loud: toned(px, 1.2, 1) };
      show();
    };
    img.onerror = () => {
      if (!live) return;
      art.current = null;
      show();
    };
    img.src = coverUrl(trackId);
    return () => {
      live = false;
    };
  }, [trackId, fx]);

  return <canvas ref={canvas} aria-hidden className="np-backdrop pointer-events-none absolute inset-0 -z-10 size-full" style={{ color: "var(--np-accent)" }} />;
}
