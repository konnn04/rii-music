// Run: node web/src/player/enhance.test.ts  (Node 22.18+, no browser needed)
// Drives public/sound-enhance.js the way the browser would, with made-up songs.

import { readFileSync } from "node:fs";

const SR = 48000;
type Proc = { process(i: Float32Array[][], o: Float32Array[][]): boolean; port: { onmessage: (e: { data: unknown }) => void; postMessage: (m: unknown) => void }; N: number };

function make(amount: number) {
  let Cls: (new () => Proc) | null = null;
  const posted: { cutoff: number; ready: boolean }[] = [];
  class Base {
    port = { onmessage: () => {}, postMessage: (m: never) => posted.push(m) };
  }
  const code = readFileSync(new URL("../../public/sound-enhance.js", import.meta.url), "utf8");
  new Function("AudioWorkletProcessor", "registerProcessor", "sampleRate", code)(Base, (_: string, c: new () => Proc) => (Cls = c), SR);
  const p = new Cls!();
  p.port.onmessage({ data: { amount } });
  return { p, posted };
}

function run(amount: number, L: Float32Array, R = L) {
  const { p, posted } = make(amount);
  const oL = new Float32Array(L.length), oR = new Float32Array(L.length);
  const t0 = performance.now();
  for (let i = 0; i + 128 <= L.length; i += 128) p.process([[L.subarray(i, i + 128), R.subarray(i, i + 128)]], [[oL.subarray(i, i + 128), oR.subarray(i, i + 128)]]);
  return { oL, oR, last: posted.at(-1)!, N: p.N, load: (performance.now() - t0) / 1000 / (L.length / SR) };
}

/** Level in dB between two frequencies over the last second. */
function band(x: Float32Array, from: number, to: number) {
  let sum = 0, n = 0;
  const M = 4800, start = x.length - 48000;
  for (let f = from; f < to; f += 100, n++)
    for (let b = 0; b < 4; b++) {
      let re = 0, im = 0;
      for (let i = 0; i < M; i++) {
        const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / M), a = (2 * Math.PI * f * i) / SR;
        re += x[start + b * M + i] * w * Math.cos(a);
        im += x[start + b * M + i] * w * Math.sin(a);
      }
      sum += re * re + im * im;
    }
  return 10 * Math.log10(sum / n / 4 + 1e-20);
}

/** Noise falling about 3 dB per kHz at the top, cut at `fc` (0 = not cut). */
function song(fc: number, secs = 5, seed = 1) {
  const n = SR * secs, x = new Float32Array(n);
  let s = seed, a = 0, b = 0;
  for (let i = 0; i < n; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) | 0;
    a += (s / 2 ** 31 - a) * 0.35;
    b += (a - b) * 0.35;
    x[i] = b * 0.5;
  }
  if (!fc) return x;
  const T = 255, h = new Float32Array(T), y = new Float32Array(n);
  for (let i = 0; i < T; i++) {
    const t = i - (T - 1) / 2, c = (2 * fc) / SR;
    h[i] = (t ? Math.sin(Math.PI * c * t) / (Math.PI * t) : c) * (0.42 - 0.5 * Math.cos((2 * Math.PI * i) / (T - 1)) + 0.08 * Math.cos((4 * Math.PI * i) / (T - 1)));
  }
  for (let i = T; i < n; i++) {
    let v = 0;
    for (let k = 0; k < T; k++) v += h[k] * x[i - k];
    y[i] = v;
  }
  return y;
}

let failed = 0;
function check(name: string, ok: boolean, info: string) {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}: ${info}`);
}

for (const fc of [11000, 16000]) {
  const x = song(fc), full = song(0), { oL, oR, last, load } = run(0.7, x);
  const a = band(x, fc + 1000, 19000), b = band(oL, fc + 1000, 19000), want = band(full, fc + 1000, 19000);
  check(`cut at ${fc}`, Math.abs(last.cutoff - fc) < 500, `found ${last.cutoff}`);
  check(`cut at ${fc}, highs`, b > a + 20 && Math.abs(b - want) < 6, `${a.toFixed(1)} → ${b.toFixed(1)} dB, uncut song ${want.toFixed(1)}`);
  check(`cut at ${fc}, rest untouched`, Math.abs(band(x, 1000, 8000) - band(oL, 1000, 8000)) < 0.5, `${(band(oL, 1000, 8000) - band(x, 1000, 8000)).toFixed(2)} dB`);
  check(`cut at ${fc}, both sides equal`, oL.every((v, i) => Math.abs(v - oR[i]) < 1e-5), "left = right");
  console.log(`     CPU ${(load * 100).toFixed(1)}% of one core`);
}
{
  const x = song(0), { oL, last } = run(1, x);
  check("full-range song", last.cutoff === 0 && Math.abs(band(oL, 17000, 20000) - band(x, 17000, 20000)) < 0.5, `cutoff ${last.cutoff}`);
}
{
  // left and right kept apart
  const { oL, oR } = run(0.7, song(16000), new Float32Array(SR * 5));
  check("silent right side", band(oR, 17000, 19000) < band(oL, 17000, 19000) - 60, `${band(oL, 17000, 19000).toFixed(0)} / ${band(oR, 17000, 19000).toFixed(0)} dB`);
}
for (const f of [50, 100, 1000]) {
  const x = Float32Array.from({ length: SR * 2 }, (_, i) => 0.3 * Math.sin((2 * Math.PI * f * i) / SR));
  const { oL, N } = run(1, x);
  let d = 0;
  for (let i = SR; i < SR * 2; i++) d = Math.max(d, Math.abs(oL[i] - x[i - N]));
  check(`steady ${f} Hz`, d < 0.3 * 0.03, `off by ${((d / 0.3) * 100).toFixed(2)}%`);
}
for (const [name, f, tau] of [["kick", 60, 0.12], ["click", 3000, 0.02]] as const) {
  const x = Float32Array.from({ length: SR * 3 }, (_, i) => {
    const t = (i % (SR / 2)) / SR;
    return 0.05 * Math.sin((2 * Math.PI * f * i) / SR) + 0.4 * Math.exp(-t / tau) * Math.sin(2 * Math.PI * f * t);
  });
  const peak = (y: Float32Array) => y.subarray(SR).reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  const db = 20 * Math.log10(peak(run(1, x).oL) / peak(x));
  check(`${name} gets punch`, db > 0.8 && db <= 5.1, `+${db.toFixed(1)} dB`);
}
{
  const { oL } = run(1, new Float32Array(SR));
  check("silence", oL.every((v) => Math.abs(v) < 1e-9), "stays silent");
}
if (failed) process.exit(1);
