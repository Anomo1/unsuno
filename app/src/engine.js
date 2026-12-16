// unSuno sound engine. Pure JavaScript, no dependencies: the same file runs in the app's worker and in node.
// Everything works on 48 kHz stereo. Inside, audio is kept as mid (m) and side (s).
export const SR = 48000;
export const VERSION = '1.3.0';
const TAU = 2 * Math.PI;
const db = (x) => 20 * Math.log10(x + 1e-12);
const lin = (d) => Math.pow(10, d / 20);
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

// ------------------------------------------------------------------ FFT (any length made of 2, 3 and 5)
export class FFT {
  constructor(n) {
    this.n = n;
    this.f = [];
    for (let r = n; r > 1;) { const p = r % 4 === 0 ? 4 : [2, 3, 5].find((q) => r % q === 0); if (!p) throw new Error('bad FFT size'); this.f.push(p); r /= p; }
    this.c = new Float64Array(n); this.s = new Float64Array(n);
    for (let i = 0; i < n; i++) { this.c[i] = Math.cos(TAU * i / n); this.s[i] = -Math.sin(TAU * i / n); }
    this.or = new Float64Array(n); this.oi = new Float64Array(n);
    this.tr = new Float64Array(5); this.ti = new Float64Array(5);
  }
  _go(ir, ii, at, step, o, n, d) {
    const { or, oi, c, s, tr, ti } = this, N = this.n;
    if (n === 1) { or[o] = ir[at]; oi[o] = ii[at]; return; }
    const p = this.f[d], m = n / p;
    for (let q = 0; q < p; q++) this._go(ir, ii, at + q * step, step * p, o + q * m, m, d + 1);
    if (p === 4) {
      for (let k = 0; k < m; k++) {
        const a = o + k, b = a + m, e = b + m, g = e + m, w = k * step;
        const c1 = c[w], s1 = s[w], c2 = c[2 * w], s2 = s[2 * w], c3 = c[3 * w], s3 = s[3 * w];
        const br = or[b] * c1 - oi[b] * s1, bi = or[b] * s1 + oi[b] * c1;
        const er = or[e] * c2 - oi[e] * s2, ei = or[e] * s2 + oi[e] * c2;
        const gr = or[g] * c3 - oi[g] * s3, gi = or[g] * s3 + oi[g] * c3;
        const pr = or[a] + er, pi = oi[a] + ei, qr = or[a] - er, qi = oi[a] - ei, ur = br + gr, ui = bi + gi, vr = bi - gi, vi = gr - br;
        or[a] = pr + ur; oi[a] = pi + ui; or[b] = qr + vr; oi[b] = qi + vi; or[e] = pr - ur; oi[e] = pi - ui; or[g] = qr - vr; oi[g] = qi - vi;
      }
      return;
    }
    const root = N / p;
    for (let k = 0; k < m; k++) {
      for (let q = 0; q < p; q++) { const j = o + k + q * m, w = q * k * step; tr[q] = or[j] * c[w] - oi[j] * s[w]; ti[q] = or[j] * s[w] + oi[j] * c[w]; }
      for (let r = 0; r < p; r++) {
        let x = tr[0], y = ti[0];
        for (let q = 1; q < p; q++) { const w = (q * r % p) * root; x += tr[q] * c[w] - ti[q] * s[w]; y += tr[q] * s[w] + ti[q] * c[w]; }
        const j = o + k + r * m; or[j] = x; oi[j] = y;
      }
    }
  }
  fwd(re, im) { this._go(re, im, 0, 1, 0, this.n, 0); re.set(this.or); im.set(this.oi); }
  inv(re, im) { this._go(im, re, 0, 1, 0, this.n, 0); const k = 1 / this.n; for (let i = 0; i < this.n; i++) { re[i] = this.oi[i] * k; im[i] = this.or[i] * k; } }
}

/** Walk overlapping windows. Mid and side travel as one complex signal, so one FFT does both.
 *  look(t, re, im): read only. edit(t, re, im): change the spectrum, the result is added back up.
 *  with: a second mid and side pair, handed to edit as extra spectra. */
function frames(m, s, N, H, { look, edit, tick, with: pair }) {
  const n = m.length, fft = (frames.cache[N] ??= new FFT(N)), w = new Float64Array(N), re = new Float64Array(N), im = new Float64Array(N), re2 = pair && new Float64Array(N), im2 = pair && new Float64Array(N);
  for (let i = 0; i < N; i++) w[i] = 0.5 - 0.5 * Math.cos(TAU * i / N);
  let k = 0; for (let i = 0; i < N; i++) k += w[i] * w[i]; k = H / k;
  const T = Math.ceil((n + N) / H), om = edit && new Float32Array(n), os = edit && new Float32Array(n);
  for (let t = 0; t < T; t++) {
    const a = t * H - N + H;
    for (let i = 0; i < N; i++) { const j = a + i; if (j >= 0 && j < n) { re[i] = m[j] * w[i]; im[i] = s[j] * w[i]; } else { re[i] = 0; im[i] = 0; } }
    fft.fwd(re, im);
    if (pair) { for (let i = 0; i < N; i++) { const j = a + i, on = j >= 0 && j < n; re2[i] = on ? pair[0][j] * w[i] : 0; im2[i] = on ? pair[1][j] * w[i] : 0; } fft.fwd(re2, im2); }
    if (look) look(t, re, im);
    if (edit) {
      edit(t, re, im, re2, im2); fft.inv(re, im);
      for (let i = Math.max(0, -a), e = Math.min(N, n - a); i < e; i++) { om[a + i] += re[i] * w[i] * k; os[a + i] += im[i] * w[i] * k; }
    }
    if (tick && t % 64 === 0) tick(t / T);
  }
  return edit ? [om, os] : T;
}
frames.cache = {};
const frameCount = (n, N, H) => Math.ceil((n + N) / H);

/** Split bin k of FFT(mid + i*side) into power of mid and side. */
function pw(re, im, N, k) {
  const a = re[k], b = im[k], c = re[N - k], d = im[N - k];
  return [((a + c) ** 2 + (b - d) ** 2) / 4, ((b + d) ** 2 + (c - a) ** 2) / 4];
}
/** Scale bin k by gm (mid) and gs (side). */
function scale(re, im, N, k, gm, gs) {
  const j = N - k, a = re[k], b = im[k], c = re[j], d = im[j];
  const mr = (a + c) / 2 * gm, mi = (b - d) / 2 * gm, sr = (b + d) / 2 * gs, si = (c - a) / 2 * gs;
  re[k] = mr - si; im[k] = mi + sr; re[j] = mr + si; im[j] = sr - mi;
}

function boxMean(x, size, out = new Float32Array(x.length)) {
  const h = size >> 1, n = x.length; let a = 0, b = 0, sum = 0;
  for (let i = 0; i < n; i++) { while (b < Math.min(n, i + h + 1)) sum += x[b++]; while (a < i - h) sum -= x[a++]; out[i] = sum / (b - a); }
  return out;
}

// ------------------------------------------------------------------ 1. the metallic ring
/** AI decoders leave steady tones every 200 Hz. Real recordings have none, so they pass through untouched.
 *  voice: the voice alone, if known. It gets exactly the same cuts and comes back as items 3 and 4. */
export function dering(m, s, info, tick, voice = []) {
  const N = 19200, H = 4800, STEP = 80, T = frameCount(m.length, N, H), K = [];
  for (let k = 5 * STEP; k <= 100 * STEP; k += STEP) K.push(k);
  const ex = [0, 1].map(() => K.map(() => new Float32Array(T))), level = new Float32Array(T);
  frames(m, s, N, H, { tick: (p) => tick?.(p / 2), look(t, re, im) {
    let top = -200;
    for (let i = 0; i < K.length; i++) {
      const on = pw(re, im, N, K[i]); let rm = 0, rs = 0;
      for (let d = 4; d <= 14; d++) for (const g of [-d, d]) { const q = pw(re, im, N, K[i] + g); rm += Math.log10(q[0] + 1e-18); rs += Math.log10(q[1] + 1e-18); }
      ex[0][i][t] = 10 * (Math.log10(on[0] + 1e-18) - rm / 22); ex[1][i][t] = 10 * (Math.log10(on[1] + 1e-18) - rs / 22); top = Math.max(top, 10 * rm / 22);
    }
    level[t] = top;
  } });
  const loudest = level.reduce((a, b) => Math.max(a, b), -200), act = level.map((v) => (v > loudest - 60 ? 1 : 0)), actMean = boxMean(act, 81);
  const total = act.reduce((a, b) => a + b, 0) || 1; let ring = 0, c = 0;
  K.forEach((k, i) => { if (k >= 10 * STEP && k <= 80 * STEP) { let v = 0; for (let t = 0; t < T; t++) v += ex[0][i][t] * act[t]; ring += v / total; c++; } });
  ring /= c; info.ring = ring;
  if (ring < 0.6) { info.ringFound = false; return [m, s, ...voice]; }
  info.ringFound = true;
  const cut = ex.map((ch) => ch.map((e) => { const r = boxMean(e.map((v, t) => v * act[t]), 81); return r.map((v, t) => lin(-clamp(v / Math.max(actMean[t], 0.05) * 1.6 - 0.6, 0, 14))); }));
  const clean = (x, y, from, to) => frames(x, y, N, H, { tick: (p) => tick?.(from + p * (to - from)), edit(t, re, im) {
    for (let i = 0; i < K.length; i++) { const a = cut[0][i][t], b = cut[1][i][t]; scale(re, im, N, K[i] - 1, a, b); scale(re, im, N, K[i], a ** 1.3, b ** 1.3); scale(re, im, N, K[i] + 1, a, b); }
  } });
  return voice.length ? [...clean(m, s, 0.5, 0.75), ...clean(...voice, 0.75, 1)] : clean(m, s, 0.5, 1);
}

// ------------------------------------------------------------------ 2. the air
/** Sliding median of x[at + i*step], i in 0..n-1, odd width w, into out. Insertion into a small sorted window. */
function slideMedian(x, at, step, n, w, out) {
  const h = w >> 1, win = new Float32Array(w); let c = 0;
  const add = (v) => { let i = c++; while (i > 0 && win[i - 1] > v) { win[i] = win[i - 1]; i--; } win[i] = v; };
  const del = (v) => { let i = 0; while (win[i] !== v) i++; for (c--; i < c; i++) win[i] = win[i + 1]; };
  for (let i = 0; i < Math.min(h, n); i++) add(x[at + i * step]);
  for (let i = 0; i < n; i++) { if (i - h - 1 >= 0) del(x[at + (i - h - 1) * step]); if (i + h < n) add(x[at + (i + h) * step]); out[i] = win[c >> 1]; }
}
/** Air against notes in dB, 4 bands. GOAL sits 1 to 2 dB under the middle of 14 commercial records (-4.4, -1.3, 4.6, 6.6; lab/airgoal.mjs). */
const AIR = [[700, 2000], [2000, 4000], [4000, 8000], [8000, 14000]];
export let AIR_GOAL = [-6, -2.5, 3, 5];
export const setAirGoal = (g) => { AIR_GOAL = g; };
/** Suno's breathy voices and foggy synths: noise glued to the notes. A note is steady in time, a hit is wide in pitch;
 *  what is neither is air. Only the air comes down, and only as far as it sticks out above a real record. */
export function deair(m, s, amount, info, tick) {
  const N = 4096, H = 1024, hz = SR / N, T = frameCount(m.length, N, H), lo = Math.ceil(600 / hz), hi = Math.floor(15500 / hz), K = hi - lo + 1, P = new Float32Array(K * T);
  frames(m, s, N, H, { tick: (p) => tick?.(p * 0.3), look(t, re, im) { for (let k = 0; k < K; k++) { const a = re[lo + k], b = im[lo + k], c = re[N - lo - k], d = im[N - lo - k]; P[k * T + t] = Math.sqrt(a * a + b * b + c * c + d * d); } } });
  const A = new Uint8Array(K * T), row = new Float32Array(T), col = new Float32Array(K), note = new Float32Array(K * T); // A: share of air, 0..255
  for (let k = 0; k < K; k++) { slideMedian(P, k * T, 1, T, 17, row); note.set(row, k * T); if (tick && k % 64 === 0) tick(0.3 + 0.2 * k / K); }
  const bands = AIR.map(([a, b]) => [Math.ceil(a / hz) - lo, Math.floor(b / hz) - lo]), tone = bands.map(() => new Float32Array(T)), air = bands.map(() => new Float32Array(T));
  for (let t = 0; t < T; t++) {
    slideMedian(P, t, T, K, 31, col); if (tick && t % 512 === 0) tick(0.5 + 0.2 * t / T);
    for (let b = 0, k = 0; k < K; k++) {
      const i = k * T + t, h = note[i] * note[i], w = col[k] * col[k], isNote = h * h / (h * h + 9 * w * w + 1e-20), isHit = w * w / (w * w + 9 * h * h + 1e-20), r = Math.max(0, 1 - isNote - isHit); A[i] = r * 255;
      while (b < 3 && k > bands[b][1]) b++; if (k >= bands[b][0]) { const e = P[i] * P[i]; air[b][t] += e * r; tone[b][t] += e * isNote; }
    }
  }
  const cut = bands.map((_, b) => { const on = Float32Array.from(tone[b]).sort()[Math.floor(T * 0.4)]; let x = 0, y = 0; for (let t = 0; t < T; t++) if (tone[b][t] > on) { x += air[b][t]; y += tone[b][t]; } return 10 * Math.log10((x + 1e-12) / (y + 1e-12)); });
  info.air = cut; const depth = cut.map((v, b) => clamp((v - AIR_GOAL[b]) * 1.6 + 2, 0, 12) * amount); info.airCut = depth;
  if (Math.max(...depth) < 0.5) return [m, s];
  const D = new Float32Array(K), C = bands.map(([a, b]) => Math.sqrt((a + lo) * (b + lo))); // depth per bin, smooth between bands
  for (let k = 0, b = 0; k < K; k++) { const f = k + lo; while (b < 2 && f > C[b + 1]) b++; const u = clamp(Math.log(f / C[b]) / Math.log(C[b + 1] / C[b]), 0, 1); D[k] = (depth[b] * (1 - u) + depth[b + 1] * u) * clamp(k / 12, 0, 1) * clamp((K - k) / 60, 0, 1); }
  return frames(m, s, N, H, { tick: (p) => tick?.(0.7 + p * 0.3), edit(t, re, im) {
    const t0 = Math.max(0, t - 1), t2 = Math.min(T - 1, t + 1);
    for (let k = 1; k < K - 1; k++) { const i = k * T, r = (A[i + t0] + 2 * A[i + t] + A[i + t2] + A[i - T + t] + A[i + T + t]) / (6 * 255), g = lin(-D[k] * Math.min(1, r * 1.35)); const f = lo + k; re[f] *= g; im[f] *= g; re[N - f] *= g; im[N - f] *= g; }
  } });
}

// ------------------------------------------------------------------ 3. tone, density, fizz (one spectral pass)
// Average balance of 14 commercial records, dB per third octave relative to 1 kHz (lab/target.py)
export const CENTERS = [31.5, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000, 12500, 16000];
const EDGES = [20, 100, 250, 700, 2000, 5000, 10000, 20000], HOLD = [0.9, 1, 1, 0.9, 0.6, 0.25, 0.1]; // little lift up high, where the gaps hold hiss
export let TARGET = null;
export const setTarget = (t) => { TARGET = t; };

/** voice: the voice alone, if known. It gets the tone but not the density and fizz steps, which would iron its syllables flat again. */
export function spectral(m, s, o, info, tick, voice) {
  const N = 2048, H = 512, B = 1024, hz = SR / N, T = frameCount(m.length, N, H);
  const pm = new Float64Array(B), ps = new Float64Array(B), flux = new Float32Array(T), prev = new Float32Array(B), env = EDGES.slice(1).map(() => new Float32Array(T));
  frames(m, s, N, H, { tick: (p) => tick?.(p * 0.35), look(t, re, im) {
    let f = 0;
    for (let k = 1; k < B; k++) { const q = pw(re, im, N, k); pm[k] += q[0]; ps[k] += q[1]; const l = Math.log(q[0] + q[1] + 1e-12); if (l > prev[k]) f += l - prev[k]; prev[k] = l; }
    flux[t] = f / B; for (let b = 0, k = 1; b < EDGES.length - 1; b++) { let v = 0; for (; k < B && k * hz < EDGES[b + 1]; k++) { const a = re[k], c = im[k], d = re[N - k], e = im[N - k]; v += a * a + c * c + d * d + e * e; } env[b][t] = v; }
  } });
  // hits: frames where the whole spectrum jumps. Cleaning backs off there so drums keep their attack.
  const sorted = Float32Array.from(flux).sort(), med = sorted[T >> 1], mad = Float32Array.from(flux, (v) => Math.abs(v - med)).sort()[T >> 1], hit = new Float32Array(T);
  for (let t = 0; t < T; t++) if (flux[t] > med + 3 * mad) for (let d = -1; d <= 2; d++) if (t + d >= 0 && t + d < T) hit[t + d] = 1;
  // tone: nudge only the part that falls outside the range where real records live
  const gain = new Float64Array(B).fill(1); info.eq = [];
  if (o.tone > 0 && TARGET) {
    const lev = CENTERS.map((c) => { let v = 0; for (let k = Math.max(1, Math.ceil(c / 1.1225 / hz)), e = Math.max(k + 1, c * 1.1225 / hz); k < e && k < B; k++) v += pm[k] + ps[k]; return 10 * Math.log10(v + 1e-20); });
    let off = 0, c = 0; CENTERS.forEach((f, i) => { if (f >= 250 && f <= 4000) { off += lev[i] - TARGET.mean[i]; c++; } }); off /= c;
    let d = CENTERS.map((f, i) => { const e = TARGET.mean[i] + off - lev[i], slack = TARGET.sd[i] * 0.5; return clamp((Math.abs(e) > slack ? e - Math.sign(e) * slack : 0) * o.tone, -3, 4); });
    d = d.map((v, i) => (d[Math.max(0, i - 1)] + 2 * v + d[Math.min(d.length - 1, i + 1)]) / 4); info.eq = d;
    for (let k = 1, i = 0; k < B; k++) { const f = k * hz; while (i < CENTERS.length - 2 && f > CENTERS[i + 1]) i++; const u = clamp(Math.log(f / CENTERS[i]) / Math.log(CENTERS[i + 1] / CENTERS[i]), 0, 1); gain[k] = lin(d[i] * (1 - u) + d[i + 1] * u); }
  }
  // bass to the centre
  const side = new Float64Array(B); for (let k = 1; k < B; k++) side[k] = clamp((k * hz - 70) / 80, 0, 1);
  // density: between hits a band sinks far below its own level; records do not. Lift the gaps, hold the hits, band by band.
  const nb = EDGES.length - 1, dens = EDGES.slice(1).map((_, b) => {
    const e = env[b], p = e.map((v) => 10 * Math.log10(v + 1e-14)), slow = boxMean(e, 43).map((v) => 10 * Math.log10(Math.max(v, 0) + 1e-14)), top = Float32Array.from(slow).sort()[Math.floor(T * 0.9)], gd = new Float32Array(T);
    for (let t = 0; t < T; t++) { const d = p[t] - slow[t], on = clamp((slow[t] - top + 32) / 10, 0, 1); gd[t] = o.dense * HOLD[b] * on * (d < 0 ? Math.min(-d * 0.42, 5) : -Math.min(d * 0.3, 2) * (hit[t] ? 0.5 : 1)); }
    return boxMean(gd, 3);
  });
  let lift = 0, ln = 0; for (const d of dens) for (const v of d) if (v > 0) { lift += v; ln++; } info.dense = lift / Math.max(1, ln);
  const at = new Float32Array(B), bi = new Int16Array(B); // smooth hand-over between bands
  for (let k = 1; k < B; k++) { const f = k * hz; let b = 0; while (b < nb - 1 && f > Math.sqrt(EDGES[b + 1] * EDGES[b + 2])) b++; const c0 = Math.sqrt(EDGES[b] * EDGES[b + 1]), c1 = b < nb - 1 ? Math.sqrt(EDGES[b + 1] * EDGES[b + 2]) : c0 * 2; bi[k] = b; at[k] = clamp(Math.log(f / c0) / Math.log(c1 / c0), 0, 1); }
  // fizz between the notes
  const lo = Math.ceil(5000 / hz), hi = Math.floor(14000 / hz), S = new Float32Array(B), g = new Float32Array(B), floor = new Float32Array(B).fill(-200), fast = new Float32Array(B).fill(-200);
  return frames(m, s, N, H, { with: voice, tick: (p) => tick?.(0.35 + p * 0.65), edit(t, re, im, vr, vi) {
    if (o.haze > 0) for (let k = lo; k <= hi; k++) {
      const q = pw(re, im, N, k), L = 10 * Math.log10(q[0] + q[1] + 1e-16); fast[k] += (L - fast[k]) * 0.35;
      floor[k] = L < floor[k] ? floor[k] + (L - floor[k]) * 0.2 : floor[k] + 0.02 + (fast[k] - floor[k]) * 0.004;
      const cut = Math.min(6, o.haze * clamp((k * hz - 5000) / 2000, 0, 1) * clamp(9 - (fast[k] - floor[k]), 0, 9) * 0.35) * (1 - 0.85 * hit[t]); g[k] += (cut - g[k]) * (cut > g[k] ? 0.6 : 0.3); S[k] = g[k];
    }
    for (let k = 1; k < B; k++) {
      const b = bi[k], d = dens[b][t] + (dens[Math.min(nb - 1, b + 1)][t] - dens[b][t]) * at[k], c = k > lo && k < hi ? (S[k - 1] + 2 * S[k] + S[k + 1]) / 4 : 0;
      const a = gain[k] * lin(d - c), j = N - k; if (!voice) { scale(re, im, N, k, a, a * side[k]); continue; }
      re[k] -= vr[k]; im[k] -= vi[k]; re[j] -= vr[j]; im[j] -= vi[j]; scale(re, im, N, k, a, a * side[k]); scale(vr, vi, N, k, gain[k], gain[k] * side[k]); re[k] += vr[k]; im[k] += vi[k]; re[j] += vr[j]; im[j] += vi[j];
    }
    im[0] = 0; im[B] = 0; re[B] = 0;
  } });
}

// ------------------------------------------------------------------ 4. space
/** Suno mixes sit close to mono in the mids where records are wide. First open the stereo that is there, then add the
 *  first 45 ms of a room to the sides. The middle is never touched, so a phone speaker plays exactly the same song. */
export function room(m, s, amount, info) {
  const n = m.length, hp = 1 - Math.exp(-TAU * 260 / SR), lp = 1 - Math.exp(-TAU * 7000 / SR), bp = (x) => { const y = new Float32Array(n); let a = 0, b = 0, c = 0, d = 0; for (let i = 0; i < n; i++) { a += (x[i] - a) * hp; const h = x[i] - a; b += (h - b) * hp; c += (h - b - c) * lp; d += (c - d) * lp; y[i] = d; } return y; };
  const pow = (x) => { let v = 0; for (let i = 0; i < n; i++) v += x[i] * x[i]; return v / n + 1e-20; };
  const M = bp(m), S = bp(s), em = pow(M), es = pow(S); info.widthIn = 10 * Math.log10(es / em); info.widen = info.space = 0;
  if (amount <= 0) return s;
  const goal = -6.5, open = info.widthIn > -30 ? clamp((goal - info.widthIn) * 0.5, 0, 3) * amount : 0, k = lin(open) - 1;
  // sparse random taps: a room without the ringing of a short echo. Fixed seed, so a song always comes out the same.
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, taps = [];
  for (let j = 0; j < 36; j++) { const t = 0.005 + 0.04 * (j + rnd()) / 36; taps.push([Math.round(t * SR), (rnd() < 0.5 ? -1 : 1) * Math.exp(-(t - 0.005) / 0.016)]); }
  const D = new Float32Array(n); for (const [d, g] of taps) for (let i = d; i < n; i++) D[i] += M[i - d] * g;
  const need = em * 10 ** (goal / 10) - es * (1 + k) ** 2, g = Math.min(Math.sqrt(Math.max(0, need) / pow(D)), Math.sqrt(em * 10 ** (-9.5 / 10) / pow(D))) * amount;
  const o = new Float32Array(n); for (let i = 0; i < n; i++) o[i] = s[i] + S[i] * k + D[i] * g;
  info.widen = open; info.space = g > 0 ? 10 * Math.log10(pow(D) * g * g / em) : -99; info.widthOut = 10 * Math.log10(pow(bp(o)) / em); return o;
}

// ------------------------------------------------------------------ 5. loudness and limiter
const biq = (x, b, a) => { const y = new Float32Array(x.length); let x1 = 0, x2 = 0, y1 = 0, y2 = 0; for (let i = 0; i < x.length; i++) { const v = x[i], o = b[0] * v + b[1] * x1 + b[2] * x2 - a[0] * y1 - a[1] * y2; x2 = x1; x1 = v; y2 = y1; y1 = o; y[i] = o; } return y; };
const kw = (x) => biq(biq(x, [1.53512485958697, -2.69169618940638, 1.19839281085285], [-1.69065929318241, 0.73248077421585]), [1, -2, 1], [-1.99004745483398, 0.99007225036621]);
/** Integrated loudness (ITU-R BS.1770) plus the 3 s contour. */
export function loudness(l, r) {
  const a = kw(l), b = kw(r), h = 4800, n = Math.floor(l.length / h), e = new Float64Array(n);
  for (let i = 0; i < n; i++) { let v = 0; for (let j = i * h; j < (i + 1) * h; j++) v += a[j] * a[j] + b[j] * b[j]; e[i] = v / h; }
  const bl = []; for (let i = 0; i + 4 <= n; i++) bl.push((e[i] + e[i + 1] + e[i + 2] + e[i + 3]) / 4);
  const L = (v) => -0.691 + 10 * Math.log10(v + 1e-20), mean = (x) => x.reduce((p, q) => p + q, 0) / (x.length || 1);
  const g1 = bl.filter((v) => L(v) > -70); if (!g1.length) return { lufs: -70, blocks: bl.map(L) };
  const gate = L(mean(g1)) - 10; return { lufs: L(mean(g1.filter((v) => L(v) > gate))), blocks: bl.map(L) };
}
const TP = (() => { const t = []; for (let p = 1; p < 4; p++) { const h = new Float64Array(16); let z = 0; for (let i = 0; i < 16; i++) { const x = i - 7 - p / 4, w = 0.5 + 0.5 * Math.cos(Math.PI * x / 8.5); h[i] = (Math.abs(x) < 1e-9 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x)) * w; z += h[i]; } t.push(h.map((v) => v / z)); } return t; })();
/** True peak per sample (4x), louder channel of the two. */
export function peaks(l, r) {
  const n = l.length, p = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let v = Math.max(Math.abs(l[i]), Math.abs(r[i]));
    if (v > 0.2 && i > 7 && i < n - 9) for (const h of TP) { let a = 0, b = 0; for (let j = 0; j < 16; j++) { a += l[i - 7 + j] * h[j]; b += r[i - 7 + j] * h[j]; } v = Math.max(v, Math.abs(a), Math.abs(b)); }
    p[i] = v;
  }
  return p;
}
export function master(l, r, o, info, tick) {
  const n = l.length, ceil = lin(-1.2), pk = peaks(l, r), L0 = loudness(l, r).lufs; tick?.(0.4);
  // block peaks tell how hard the limiter would work; the aim gives way before the limiter becomes audible
  const B = 960, bp = new Float32Array(Math.ceil(n / B)); for (let i = 0; i < n; i++) { const j = (i / B) | 0; if (pk[i] > bp[j]) bp[j] = pk[i]; }
  const act = bp.filter((v) => v > lin(-40)).sort(); let g = o.loud - L0; const aim = g;
  while (g > aim - 15) { let over = 0; for (const v of act) if (db(v) + g - db(ceil) > 1) over++; const top = db(act[Math.floor(act.length * 0.995)] ?? 1e-6) + g - db(ceil); if (over <= act.length * o.budget && top <= o.maxCut) break; g -= 0.25; }
  // look-ahead limiter: hold the minimum over 2 ms, smooth it, recover gently
  const k = lin(g), A = 144, want = new Float32Array(n + A); for (let i = 0; i < n; i++) want[i] = Math.min(1, ceil / (pk[i] * k + 1e-9)); want.fill(1, n);
  const q = new Int32Array(n + A); let a = 0, b = 0; const hold = new Float32Array(n);
  for (let i = 0; i < n + A; i++) { while (b > a && want[q[b - 1]] >= want[i]) b--; q[b++] = i; if (i >= A) { while (q[a] < i - A) a++; hold[i - A] = want[q[a]]; } }
  const rel = 1 - Math.exp(-1 / (0.09 * SR)), y = [new Float32Array(n), new Float32Array(n)], env = new Float32Array(n); let e = 1, work = 0;
  for (let i = 0; i < n; i++) { e = hold[i] < e ? hold[i] : e + (hold[i] - e) * rel; env[i] = e; }
  // box smoothing over the look-ahead keeps the gain curve free of corners while still arriving in time
  let sum = 0; const ring = new Float32Array(A).fill(1); sum = A;
  for (let i = 0; i < n; i++) { sum += env[i] - ring[i % A]; ring[i % A] = env[i]; const v = Math.min(1, sum / A) * k; y[0][i] = l[i] * v; y[1][i] = r[i] * v; if (env[i] < 0.891) work++; }
  tick?.(0.8); const top = peaks(y[0], y[1]).reduce((p, v) => Math.max(p, v), 0), trim = top > lin(-1) ? lin(-1) / top : 1;
  if (trim < 1) for (let i = 0; i < n; i++) { y[0][i] *= trim; y[1][i] *= trim; }
  info.lufsIn = L0; info.lufsOut = loudness(y[0], y[1]).lufs; info.limiter = work / n; info.peak = db(Math.min(top, lin(-1))); return y;
}

// ------------------------------------------------------------------ the whole thing
export const DEFAULTS = { ring: 1, air: 1, space: 1, tone: 0.8, dense: 1, haze: 0.5, loud: -11, budget: 0.04, maxCut: 3, master: 1 };
/** l, r: Float32Array at 48 kHz. step(name, 0..1) reports progress. Returns {l, r, info}.
 *  opts.voice: [left, right], the finished voice as it already sits in l and r. Air and density then work on the music around it. */
export function unsuno(l, r, opts = {}, step) {
  const o = { ...DEFAULTS, ...opts }, n = l.length, info = {}; let m = new Float32Array(n), s = new Float32Array(n);
  for (let i = 0; i < n; i++) { const a = Number.isFinite(l[i]) ? l[i] : 0, b = Number.isFinite(r[i]) ? r[i] : 0; m[i] = (a + b) / 2; s[i] = (a - b) / 2; } // broken exports can hold invalid samples
  let v = o.voice && [new Float32Array(n), new Float32Array(n)]; if (v) for (let i = 0; i < n; i++) { v[0][i] = (o.voice[0][i] + o.voice[1][i]) / 2; v[1][i] = (o.voice[0][i] - o.voice[1][i]) / 2; }
  const blend = (k) => { if (v) for (let i = 0; i < n; i++) { m[i] += v[0][i] * k; s[i] += v[1][i] * k; } };
  if (o.ring) { let a, b; [m, s, a, b] = dering(m, s, info, (p) => step?.('ring', p), v); if (v) v = [a, b]; }
  if (o.air > 0) { if (v) { m = m.slice(); s = s.slice(); } blend(-1); const pow = (x) => x.reduce((p, q) => p + q * q, 0); if (!v || pow(m) + pow(s) > 1e-3 * (pow(v[0]) + pow(v[1]))) [m, s] = deair(m, s, o.air, info, (p) => step?.('air', p)); blend(1); } // a song that is only a voice has no music to clean
  step?.('space', 0); s = room(m, s, o.space, info); step?.('space', 1);
  [m, s] = spectral(m, s, o, info, (p) => step?.('tone', p), v);
  let a = new Float32Array(n), b = new Float32Array(n); for (let i = 0; i < n; i++) { a[i] = m[i] + s[i]; b[i] = m[i] - s[i]; }
  if (o.master) [a, b] = master(a, b, o, info, (p) => step?.('master', p));
  const fade = Math.min(n, 240); for (let i = 0; i < fade; i++) { const f = i / fade; a[i] *= f; b[i] *= f; a[n - 1 - i] *= f; b[n - 1 - i] *= f; }
  for (let i = 0; i < n; i++) if (!Number.isFinite(a[i] + b[i])) throw new Error('The engine broke on this song, so nothing was saved. Your original is untouched. Please report this song.');
  step?.('master', 1); return { l: a, r: b, info };
}
