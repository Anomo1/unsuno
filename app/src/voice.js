// Make a Suno voice breathe like a recorded one. Needs the voice alone. Pitch and timing are never touched.
// Measured on 9 real and 11 Suno voices (lab/voicegap.py): Suno is too even, never stops, too glassy, too airy.
import { SR, FFT, deair, setAirGoal, AIR_GOAL } from './engine.js';
const lin = (d) => 10 ** (d / 20), clamp = (x, a, b) => Math.min(b, Math.max(a, x));
function box(x, h) { const n = x.length, o = new Float32Array(n); let a = 0, b = 0, s = 0; for (let i = 0; i < n; i++) { while (b < Math.min(n, i + h + 1)) s += x[b++]; while (a < i - h) s -= x[a++]; o[i] = s / (b - a); } return o; }
function shelf(x, hz, db, high) { // gentle one-pole shelf
  const k = 1 - Math.exp(-2 * Math.PI * hz / SR), g = lin(db) - 1, o = new Float32Array(x.length); let z = 0; for (let i = 0; i < x.length; i++) { z += (x[i] - z) * k; o[i] = x[i] + g * (high ? x[i] - z : z); } return o;
}
// where recorded ones sit (level against 300 to 2000 Hz), how much to move with the notes, and whether to fall silent between lines
export const VOICE = { real: [[100, 300, -12], [4000, 7000, -9.3], [7000, 11000, -11.5], [11000, 16000, -19]], move: 0.35, rest: 0.9, air: 2.8, lift: 4 };
// Suno synths are the other way round: they jump about twice as much as recorded ones, so they get steadied (lab/instgap.py)
export const SYNTH = { real: [[100, 300, 1.5], [4000, 7000, -14.4], [7000, 11000, -22.5], [11000, 16000, -28]], move: -0.3, rest: 0, air: 2.5, lift: 0 };
function bands(x, REAL) {
  const N = 4096, f = new FFT(N), P = new Float64Array(N / 2), re = new Float64Array(N), im = new Float64Array(N); for (let a = 0; a + N <= x.length; a += N) { for (let i = 0; i < N; i++) { re[i] = x[a + i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / N)); im[i] = 0; } f.fwd(re, im); for (let j = 0; j < N / 2; j++) P[j] += re[j] ** 2 + im[j] ** 2; }
  const e = (lo, hi) => { let v = 1e-12; for (let j = Math.round(lo * N / SR); j < hi * N / SR; j++) v += P[j]; return 10 * Math.log10(v); }, ref = (e(300, 800) + e(800, 2000)) / 2; return REAL.map(([lo, hi]) => e(lo, hi) - ref);
}
export function natural(l, r, k, info = {}, kind = VOICE) {
  const { real: REAL } = kind;
  const n = l.length, keep = AIR_GOAL; let m = new Float32Array(n), s = new Float32Array(n); for (let i = 0; i < n; i++) { m[i] = (l[i] + r[i]) / 2; s[i] = (l[i] - r[i]) / 2; }
  setAirGoal(keep.map((v) => v - kind.air * k)); try { [m, s] = deair(m, s, 1, info); } finally { setAirGoal(keep); }
  // tone: measure this voice and bring only what is off back to where recorded voices sit (level against 300 to 2000 Hz)
  const have = bands(m, REAL); info.tone = REAL.map(([lo, hi, want], j) => clamp((want - have[j]) * 0.8, -7, kind.lift) * Math.min(1, k)); const [mud, pres, glass, top0] = info.tone;
  for (const [hz, db, hi] of [[200, Math.min(0, mud) * 0.7, false], [3200, pres, true], [6500, glass - pres, true], [10500, top0 - glass, true]]) { m = shelf(m, hz, db, hi); s = shelf(s, hz, db, hi); }
  // a singer leans into some syllables and lets others go, and is quiet between lines
  const H = 240, T = Math.ceil(n / H), e = new Float32Array(T); for (let t = 0; t < T; t++) { let v = 0; for (let i = t * H; i < Math.min(n, (t + 1) * H); i++) v += m[i] * m[i] + s[i] * s[i]; e[t] = v / H; }
  const db = (x) => x.map((v) => 10 * Math.log10(Math.max(v, 0) + 1e-12)), p = db(box(e, 5)), line = db(box(e, 100)), top = Float32Array.from(p).sort()[Math.floor(T * 0.95)], g = new Float32Array(T);
  for (let t = 0; t < T; t++) { const d = p[t] - line[t], under = top - 24 - p[t]; g[t] = clamp(d * kind.move * k, -5, kind.move < 0 ? 3 : 2.5) - (under > 0 ? Math.min(14, under * kind.rest * k) : 0); }
  const G = box(g, 3), o = [new Float32Array(n), new Float32Array(n)]; let a = 0, b = 0;
  for (let i = 0; i < n; i++) { const x = i / H - 0.5, t = clamp(Math.floor(x), 0, T - 1), u = clamp(x - t, 0, 1), v = lin(G[t] * (1 - u) + G[Math.min(T - 1, t + 1)] * u); o[0][i] = (m[i] + s[i]) * v; o[1][i] = (m[i] - s[i]) * v; a += l[i] * l[i] + r[i] * r[i]; b += o[0][i] ** 2 + o[1][i] ** 2; }
  const q = Math.sqrt(a / (b + 1e-20)); for (const c of o) for (let i = 0; i < n; i++) c[i] *= q; return o; // same loudness as it came in
}
