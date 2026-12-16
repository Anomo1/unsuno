import { unsuno, loudness, setTarget, SR } from './engine.js';
import { TARGET } from './target.js';
import { Mp3Encoder } from '@breezystack/lamejs';

setTarget(TARGET);
const SPAN = { ring: [0, 0.35], air: [0.35, 0.65], space: [0.65, 0.68], tone: [0.68, 0.9], master: [0.9, 1] };

function wav24(l, r) {
  const n = l.length, b = new ArrayBuffer(44 + n * 6), v = new DataView(b), u = new Uint8Array(b);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) u[o + i] = s.charCodeAt(i); };
  str(0, 'RIFF'); v.setUint32(4, 36 + n * 6, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
  v.setUint32(24, SR, true); v.setUint32(28, SR * 6, true); v.setUint16(32, 6, true); v.setUint16(34, 24, true); str(36, 'data'); v.setUint32(40, n * 6, true);
  for (let i = 0, o = 44; i < n; i++) for (const c of [l, r]) { const x = Math.max(-8388608, Math.min(8388607, Math.round(c[i] * 8388607))); u[o++] = x; u[o++] = x >> 8; u[o++] = x >> 16; }
  return b;
}
function mp3(l, r, tick) {
  const e = new Mp3Encoder(2, SR, 320), B = 1152, a = new Int16Array(B), b = new Int16Array(B), out = [];
  const q = (x) => Math.max(-32768, Math.min(32767, Math.round(x * 30935))); // 0.5 dB down: MP3 encoding adds overshoot
  for (let i = 0; i < l.length; i += B) {
    const n = Math.min(B, l.length - i); for (let j = 0; j < n; j++) { a[j] = q(l[i + j]); b[j] = q(r[i + j]); }
    const d = e.encodeBuffer(n === B ? a : a.slice(0, n), n === B ? b : b.slice(0, n)); if (d.length) out.push(new Uint8Array(d));
    if (i % (B * 400) === 0) tick(i / l.length);
  }
  const d = e.flush(); if (d.length) out.push(new Uint8Array(d)); return out;
}

onmessage = ({ data }) => {
  const { id, type, l, r } = data;
  try {
    if (type === 'fix') {
      let last = -1;
      const o = unsuno(l, r, { voice: data.voice, ...(data.loud && { loud: -9.5, budget: 0.15, maxCut: 5 }) }, (s, p) => { const [a, b] = SPAN[s], v = a + (b - a) * p; if (v - last > 0.004 || v === 1) { last = v; postMessage({ id, type: 'progress', v }); } });
      o.info.original = loudness(data.from?.l || l, data.from?.r || r).lufs;
      postMessage({ id, type: 'done', l: o.l, r: o.r, info: o.info }, [o.l.buffer, o.r.buffer]);
    } else if (type === 'wav') { const b = wav24(l, r); postMessage({ id, type: 'file', parts: [b] }, [b]); }
    else if (type === 'mp3') postMessage({ id, type: 'file', parts: mp3(l, r, (v) => postMessage({ id, type: 'progress', v })) });
  } catch (e) { postMessage({ id, type: 'error', message: String(e?.message || e) }); }
};
