// Find the voice in a full song: htdemucs (Meta, MIT) on the graphics card through ONNX Runtime Web.
// The model is fetched once, checked against known fingerprints and kept on this device. Songs are never sent anywhere.
import { FFT } from './engine.js';
import { FILES } from './split-files.js';
const N = 4096, H = 1024, SEG = 343980, LE = 336, F = 2048, PAD = 1536;

// ------------------------------------------------------------------ files: download once, then from this device
const idb = () => new Promise((ok, no) => { const q = indexedDB.open('unsuno-voice', 1); q.onupgradeneeded = () => q.result.createObjectStore('f'); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); });
const req = (q) => new Promise((ok, no) => { q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); });
async function sha(buf) { return [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map((v) => v.toString(16).padStart(2, '0')).join(''); }
export async function files(onProgress) {
  let db = null; try { db = await idb(); } catch {} // private windows: works, but downloads again next time
  const out = {}, total = FILES.reduce((a, f) => a + f.size, 0); let got = 0, fetched = false;
  for (const f of FILES) {
    let b = db && await req(db.transaction('f').objectStore('f').get(f.sha)).catch(() => null);
    if (!b) {
      fetched = true; const ctl = new AbortController(); let alarm; const alive = () => { clearTimeout(alarm); alarm = setTimeout(() => ctl.abort(), 30000); }; alive();
      try {
        const r = await fetch(f.url, { signal: ctl.signal }); if (!r.ok) throw new Error(`download ${r.status}`);
        const parts = [], rd = r.body.getReader(); let n = 0; for (;;) { const { done, value } = await rd.read(); if (done) break; alive(); parts.push(value); n += value.length; onProgress?.((got + Math.min(n, f.size)) / total); }
        b = await new Blob(parts).arrayBuffer();
      } finally { clearTimeout(alarm); }
      if (await sha(b) !== f.sha) throw new Error('the download was damaged');
      if (db) await req(db.transaction('f', 'readwrite').objectStore('f').put(b, f.sha)).catch(() => {});
    }
    out[f.name] = b; got += f.size; if (fetched) onProgress?.(got / total);
  }
  db?.close(); return out;
}

// ------------------------------------------------------------------ 48 kHz <-> 44.1 kHz, windowed sinc, no delay
export function resample(x, up, down, len) {
  const W = 24, c = Math.min(1, up / down) * 0.97, half = Math.ceil(W / c), tab = new Float32Array(up * 2 * half), o = new Float32Array(len);
  for (let p = 0; p < up; p++) { let s = 0; for (let j = 0; j < 2 * half; j++) { const t = j - half + 1 - p / up, a = Math.PI * t * c, w = Math.abs(t) < half ? 0.5 + 0.5 * Math.cos(Math.PI * t / half) : 0; s += tab[p * 2 * half + j] = (Math.abs(a) < 1e-9 ? 1 : Math.sin(a) / a) * w; } for (let j = 0; j < 2 * half; j++) tab[p * 2 * half + j] /= s; }
  for (let i = 0; i < len; i++) { const k = i * down, b = Math.floor(k / up), q = (k % up) * 2 * half; let v = 0; for (let j = 0; j < 2 * half; j++) { const a = b + j - half + 1; if (a >= 0 && a < x.length) v += x[a] * tab[q + j]; } o[i] = v; }
  return o;
}

// ------------------------------------------------------------------ spectrogram exactly as htdemucs was trained
const fft = new FFT(N), win = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N)), mirror = (i, n) => { while (i < 0 || i >= n) i = i < 0 ? -i : 2 * n - 2 - i; return i; };
function spec(l, r) { // (4, 2048, 336): left re, left im, right re, right im
  const o = new Float32Array(4 * F * LE), re = new Float64Array(N), im = new Float64Array(N), g = 0.5 / Math.sqrt(N);
  for (let t = 0; t < LE; t++) {
    for (let i = 0; i < N; i++) { const j = mirror(t * H - PAD + i, SEG); re[i] = l[j] * win[i]; im[i] = r[j] * win[i]; } fft.fwd(re, im);
    for (let k = 0; k < F; k++) { const q = (N - k) % N, a = re[k], b = im[k], c = re[q], d = im[q], p = k * LE + t; o[p] = (a + c) * g; o[F * LE + p] = (b - d) * g; o[2 * F * LE + p] = (b + d) * g; o[3 * F * LE + p] = (c - a) * g; }
  } return o;
}
function unspec(x, at, l, r) { // adds the inverse of one source into l and r
  const L = SEG + 2 * PAD + N, a = new Float64Array(L), b = new Float64Array(L), w = new Float64Array(L), re = new Float64Array(N), im = new Float64Array(N), g = Math.sqrt(N), S = F * LE;
  for (let t = 0; t < LE; t++) {
    re.fill(0); im.fill(0); for (let k = 0; k < F; k++) { const p = at + k * LE + t, lr = x[p], li = x[S + p], rr = x[2 * S + p], ri = x[3 * S + p]; if (k === 0) { re[0] = lr; im[0] = rr; } else { re[k] = lr - ri; im[k] = li + rr; re[N - k] = lr + ri; im[N - k] = rr - li; } }
    fft.inv(re, im); for (let i = 0; i < N; i++) { const j = t * H + i; a[j] += re[i] * win[i] * g; b[j] += im[i] * win[i] * g; w[j] += win[i] * win[i]; }
  } for (let i = 0; i < SEG; i++) { const j = i + PAD, v = w[j] > 1e-6 ? 1 / w[j] : 0; l[i] += a[j] * v; r[i] += b[j] * v; }
}

const CPU = ['/ReduceMean', '/Sub', '/Pow', '/ReduceMean_1', '/Clip', '/Sqrt', '/Add', '/Div', '/ReduceMean_2', '/Sub_1', '/Pow_1', '/ReduceMean_3', '/Clip_1', '/Sqrt_1', '/Add_1', '/Div_1'];
/** Returns { voice, synth }, each [left, right] at 48 kHz or null when the song has none of it. synth only when asked for. */
export async function split(ort, l48, r48, step, synths) {
  const have = await files((p) => step?.('get', p)).catch((e) => { throw new Error(`offline: ${e.message}`); }); step?.('voice', 0);
  const man = JSON.parse(new TextDecoder().decode(have.manifest)); ort.env.wasm.wasmBinary = have.wasm; ort.env.wasm.numThreads = 1; ort.env.logLevel = 'error';
  const S = []; let l, r, m = 0, d = 0; const n = Math.ceil(l48.length * 147 / 160), OUT = (synths ? [3, 2] : [3]).map((src) => ({ src, l: new Float32Array(n), r: new Float32Array(n) })), wt = new Float32Array(n);
  try {
    for (let i = 0; i < man.pieces.length; i++) S.push(await ort.InferenceSession.create(new Uint8Array(have[man.pieces[i].file]), { executionProviders: [i ? 'webgpu' : { name: 'webgpu', forceCpuNodeNames: CPU }], graphOptimizationLevel: 'all', logSeverityLevel: 3, preferredOutputLocation: i === man.pieces.length - 1 ? 'cpu' : 'gpu-buffer' }));
    l = resample(l48, 147, 160, n); r = resample(r48, 147, 160, n); for (let i = 0; i < n; i++) m += (l[i] + r[i]) / 2; m /= n; for (let i = 0; i < n; i++) d += ((l[i] + r[i]) / 2 - m) ** 2; d = Math.sqrt(d / n) + 1e-8;
    const hop = Math.floor(SEG * 0.75), keep = man.outputs;
    for (let o = 0; o < n; o += hop) {
      const len = Math.min(SEG, n - o), off = Math.floor((SEG - len) / 2), a = new Float32Array(SEG), b = new Float32Array(SEG); for (let i = 0; i < SEG; i++) { const j = o - off + i; if (j >= 0 && j < n) { a[i] = (l[j] - m) / d; b[i] = (r[j] - m) / d; } }
      const mix = new Float32Array(2 * SEG); mix.set(a); mix.set(b, SEG); const T = { mix: new ort.Tensor('float32', mix, [1, 2, SEG]), mag: new ort.Tensor('float32', spec(a, b), [1, 4, F, LE]) };
      for (let i = 0; i < S.length; i++) Object.assign(T, await S[i].run(Object.fromEntries(man.pieces[i].inputs.map((k) => [k, T[k]]))));
      const x = await T[keep.freq].getData(), xt = await T[keep.time].getData(), w = Float32Array.from({ length: len }, (_, i) => Math.min(i + 1, len - i) / len + 1e-3); for (const k in T) T[k].dispose();
      for (const s of OUT) { const p = s.src * 2 * SEG, A = xt.slice(p, p + SEG), B = xt.slice(p + SEG, p + 2 * SEG); unspec(x, s.src * 4 * F * LE, A, B); for (let i = 0; i < len; i++) { s.l[o + i] += A[i + off] * w[i]; s.r[o + i] += B[i + off] * w[i]; } }
      for (let i = 0; i < len; i++) wt[o + i] += w[i];
      step?.('voice', 0.9 * Math.min(1, (o + len) / n)); if (o + SEG >= n) break;
    }
  } finally { for (const s of S) await s.release().catch(() => {}); }
  let q = 0; for (let i = 0; i < n; i++) q += l[i] ** 2 + r[i] ** 2;
  const [voice, synth] = OUT.map((s) => { step?.('voice', 0.92); let e = 0; for (let i = 0; i < n; i++) { s.l[i] *= d / wt[i]; s.r[i] *= d / wt[i]; e += s.l[i] ** 2 + s.r[i] ** 2; } if (!Number.isFinite(e)) throw new Error('this graphics card gave a broken result'); return 10 * Math.log10((e + 1e-12) / (q + 1e-12)) < -18 ? null : [s.l, s.r].map((x, i) => { const y = resample(x, 160, 147, l48.length); step?.('voice', 0.94 + i * 0.02); return y; }); });
  return { voice, synth };
}
