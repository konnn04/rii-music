// AudioWorkletProcessor "rii-enhance": restores what lossy files lost, live.
//
// 1. Highs. Lossy encoders throw away everything above a cutoff (often 16 kHz).
//    The long-term spectrum is watched for that cliff; when there is one, the
//    band just below it is copied above it and follows the song's own slope
//    (spectral band replication). Files without a cliff get nothing added.
// 2. Punch. Attacks that are louder than the sound around them get a few dB
//    back, lows and highs separately. Steady sound is left alone.
//
// The song itself is only delayed (N samples, ~21 ms); parts are added to it.

class RiiEnhanceProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    const N = (this.N = sampleRate > 100000 ? 4096 : sampleRate > 50000 ? 2048 : 1024);
    this.H = N / 4;
    this.binHz = sampleRate / N;
    this.amount = 0.6;
    this.port.onmessage = (e) => {
      const a = e.data && e.data.amount;
      if (typeof a === "number" && Number.isFinite(a)) this.amount = Math.min(1, Math.max(0, a));
    };

    // FFT tables
    this.win = new Float32Array(N);
    for (let i = 0; i < N; i++) this.win[i] = Math.sin((Math.PI * i) / N); // sqrt-Hann; squared and overlapped 4× it sums to 2
    this.cos = new Float32Array(N / 2);
    this.sin = new Float32Array(N / 2);
    for (let i = 0; i < N / 2; i++) {
      this.cos[i] = Math.cos((2 * Math.PI * i) / N);
      this.sin[i] = -Math.sin((2 * Math.PI * i) / N);
    }
    const bits = Math.log2(N);
    this.rev = new Uint16Array(N);
    for (let i = 0; i < N; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
      this.rev[i] = r;
    }
    this.re = new Float32Array(N);
    this.im = new Float32Array(N);
    this.ore = new Float32Array(N);
    this.oim = new Float32Array(N);

    // ring buffers: input (also the delay) and the overlap-added highs
    this.inL = new Float32Array(N);
    this.inR = new Float32Array(N);
    this.addL = new Float32Array(N);
    this.addR = new Float32Array(N);
    this.pos = 0;
    this.hop = 0;

    // cutoff detector
    this.avg = new Float32Array(N / 2); // long-term power per bin
    this.frames = 0;
    this.heard = 0; // frames with sound since the start
    this.found = 0; // cutoff bin, 0 = none
    this.misses = 0;
    this.fc = 0; // cutoff bin in use
    this.slope = -3; // dB per kHz
    this.mix = 0; // fades the highs in and out

    // punch: [low, high] band state
    this.lp = [0, 0, 0, 0];
    this.fast = [0, 0];
    this.slow = [0, 0];
    this.gain = [0, 0];
    this.gainTo = [0, 0];
    const k = (ms) => 1 - Math.exp(-1 / (sampleRate * ms * 0.001));
    this.lpK = 1 - Math.exp((-2 * Math.PI * 160) / sampleRate);
    this.kFast = [k(3), k(0.7)];
    this.kSlow = [k(45), k(20)];
    this.kRel = [k(180), k(90)];
    this.kGain = k(1.5);
    this.ctl = 0;
  }

  fft(re, im) {
    const { N, cos, sin, rev } = this;
    for (let i = 0; i < N; i++) {
      const j = rev[i];
      if (j > i) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    for (let size = 2; size <= N; size <<= 1) {
      const half = size >> 1, step = N / size;
      for (let s = 0; s < N; s += size) {
        for (let j = 0, k = 0; j < half; j++, k += step) {
          const a = s + j, b = a + half;
          const xr = re[b] * cos[k] - im[b] * sin[k];
          const xi = re[b] * sin[k] + im[b] * cos[k];
          re[b] = re[a] - xr; im[b] = im[a] - xi;
          re[a] += xr; im[a] += xi;
        }
      }
    }
  }

  /** Mean level (dB) of the long-term spectrum between two frequencies. */
  level(from, to) {
    const a = Math.max(1, Math.round(from / this.binHz)), b = Math.min(this.N / 2, Math.round(to / this.binHz));
    let s = 0;
    for (let i = a; i < b; i++) s += this.avg[i];
    return 10 * Math.log10(s / Math.max(1, b - a) + 1e-20);
  }

  /** Look for the encoder's cliff: a drop of 20 dB within 1 kHz with nothing above. */
  detect() {
    let best = 0, at = 0;
    const end = Math.min(18500, sampleRate / 2 - 2500);
    for (let f = 9000; f <= end; f += 250) {
      const below = this.level(f - 1000, f);
      const above = Math.max(this.level(f + 1000, f + 1750), this.level(f + 1750, sampleRate / 2));
      if (below - above > 20 && below - above > best + 0.5) { best = below - above; at = f; }
    }
    let bin = 0;
    if (at) {
      // the exact edge: the last bin still close to the level below it
      const ref = this.level(at - 1000, at) - 10;
      bin = Math.round((at - 500) / this.binHz);
      const stop = Math.round((at + 1000) / this.binHz);
      for (let i = bin; i < stop; i++) if (10 * Math.log10((this.avg[i] + this.avg[i + 1]) / 2 + 1e-20) > ref) bin = i;
    }
    if (bin) {
      this.misses = 0;
      if (Math.abs(bin - this.found) > 2) this.found = bin;
      else if (this.fc !== this.found) {
        // same answer twice in a row: use it
        this.fc = this.found;
      }
      const f = this.fc * this.binHz;
      if (f) this.slope = Math.min(-1.5, Math.max(-6, (this.level(f - 1500, f - 300) - this.level(f - 5500, f - 4300)) / 4));
    } else if (++this.misses >= 3) this.found = 0;
  }

  frame() {
    const { N, H, re, im, ore, oim, win, inL, inR, pos } = this;
    const half = N / 2;
    for (let i = 0; i < N; i++) {
      const j = (pos + i) & (N - 1); // pos = oldest sample
      re[i] = inL[j] * win[i];
      im[i] = inR[j] * win[i];
    }
    this.fft(re, im); // left + i·right in one transform

    let p = 0;
    const perSec = sampleRate / H;
    for (let i = 1; i < half; i++) p += re[i] * re[i] + im[i] * im[i] + re[N - i] * re[N - i] + im[N - i] * im[N - i];
    if (p > 1e-7 * N) {
      // Running mean at first, then ~2 s of memory.
      this.heard++;
      const k = Math.max(1 / this.heard, 1 / (2 * perSec));
      for (let i = 1; i < half; i++) {
        const q = re[i] * re[i] + im[i] * im[i] + re[N - i] * re[N - i] + im[N - i] * im[N - i];
        this.avg[i] += (q - this.avg[i]) * k;
      }
    }
    if (++this.frames % Math.round(perSec / 4) === 0) {
      if (this.heard > perSec / 2) this.detect();
      const f = Math.round(this.fc * this.binHz);
      this.port.postMessage({ cutoff: this.found && this.fc ? f : 0, ready: this.heard > perSec });
    }

    const want = this.found && this.fc === this.found && this.amount > 0 ? 1 : 0;
    this.mix += (want - this.mix) * Math.min(1, 6 / perSec);
    const fc = this.fc;
    if (fc && this.mix > 0.001) {
      const top = Math.min(half - 2, Math.round(20000 / this.binHz));
      // A shift by a multiple of 4 bins stays in phase from frame to frame (hop = N/4).
      const shift = Math.max(4, Math.ceil(Math.min(top - fc, fc / 2) / 4) * 4);
      const perPatch = Math.pow(10, (this.slope * shift * this.binHz) / 1000 / 20);
      const user = Math.pow(10, (-10 + 14 * this.amount) / 20) * this.mix;
      ore.fill(0);
      oim.fill(0);
      for (let i = fc; i <= top; i++) {
        const n = Math.floor((i - fc) / shift) + 1;
        const s = i - n * shift;
        const edge = Math.min(1, (top - i) / 24); // soft end
        // ÷2 for the window overlap, ÷N for the inverse transform
        const g = (user * Math.pow(perPatch, n) * edge) / (2 * N);
        // swapped re/im: a forward transform then works as the inverse
        oim[i] = re[s] * g;
        ore[i] = im[s] * g;
        oim[N - i] = re[N - s] * g;
        ore[N - i] = im[N - s] * g;
      }
      this.fft(ore, oim);
      for (let i = 0; i < N; i++) {
        const j = (pos + i) & (N - 1);
        this.addL[j] += oim[i] * win[i];
        this.addR[j] += ore[i] * win[i];
      }
    }
  }

  process(inputs, outputs) {
    const input = inputs[0], out = outputs[0];
    const n = out[0].length;
    const iL = input && input[0], iR = input && (input[1] || input[0]);
    const oL = out[0], oR = out[1] || out[0];
    const { N, H, lp, lpK, fast, slow, gain, gainTo } = this;
    const maxDb = 5 * this.amount;
    for (let i = 0; i < n; i++) {
      const p = this.pos;
      let l = this.inL[p], r = this.inR[p]; // N samples ago
      const aL = this.addL[p], aR = this.addR[p];
      this.addL[p] = 0;
      this.addR[p] = 0;
      this.inL[p] = iL ? iL[i] : 0;
      this.inR[p] = iR ? iR[i] : 0;
      this.pos = (p + 1) & (N - 1);
      if (++this.hop === H) {
        this.hop = 0;
        this.frame();
      }

      // punch
      lp[0] += (l - lp[0]) * lpK + 1e-20;
      lp[1] += (r - lp[1]) * lpK + 1e-20;
      lp[2] += (lp[0] - lp[2]) * lpK;
      lp[3] += (lp[1] - lp[3]) * lpK;
      const bl = lp[2], br = lp[3], hl = l - bl, hr = r - br;
      for (let b = 0; b < 2; b++) {
        const x = b ? Math.max(Math.abs(hl), Math.abs(hr)) : Math.max(Math.abs(bl), Math.abs(br));
        fast[b] += (x - fast[b]) * (x > fast[b] ? this.kFast[b] : this.kRel[b]);
        slow[b] += (x - slow[b]) * (x > slow[b] ? this.kSlow[b] : this.kRel[b]);
      }
      if (--this.ctl <= 0) {
        this.ctl = 16;
        for (let b = 0; b < 2; b++) {
          // Steady sound sits ~3 dB apart on these two meters; only more than that is an attack.
          const db = fast[b] > 1e-5 ? 20 * Math.log10(fast[b] / (slow[b] + 1e-9)) - 5 : 0;
          gainTo[b] = db > 0 ? Math.pow(10, Math.min(maxDb, db * 0.7) / 20) - 1 : 0;
        }
      }
      gain[0] += (gainTo[0] - gain[0]) * this.kGain;
      gain[1] += (gainTo[1] - gain[1]) * this.kGain;
      oL[i] = l + bl * gain[0] + hl * gain[1] + aL;
      if (oR !== oL) oR[i] = r + br * gain[0] + hr * gain[1] + aR;
    }
    return true;
  }
}

registerProcessor("rii-enhance", RiiEnhanceProcessor);
