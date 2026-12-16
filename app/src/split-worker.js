// Finds the voice and synths in a song, makes them sound recorded, and puts them back. The rest of the song is not touched.
import * as ort from 'onnxruntime-web/webgpu';
import { split } from './split.js';
import { natural, VOICE, SYNTH } from './voice.js';
onmessage = async ({ data: { l, r, synths } }) => {
  try {
    for (let i = 0; i < l.length; i++) { if (!Number.isFinite(l[i])) l[i] = 0; if (!Number.isFinite(r[i])) r[i] = 0; }
    if (!(await navigator.gpu?.requestAdapter())?.features.has('shader-f16')) throw new Error('no graphics card this can run on');
    let last = -1; const step = (s, p) => { const v = s === 'get' ? p : 2 + p; if (Math.abs(v - last) > 0.004) { last = v; postMessage({ type: 'progress', v: { s, p } }); } }, { voice, synth } = await split(ort, l, r, step, synths);
    const put = (part, kind) => { if (!part) return; const [a, b] = natural(part[0], part[1], 1, {}, kind); for (let i = 0; i < l.length; i++) { l[i] += a[i] - part[0][i]; r[i] += b[i] - part[1][i]; } return [a, b]; };
    const sung = put(voice, VOICE); step('voice', 0.99); if (synths) put(synth, SYNTH); for (let i = 0; i < l.length; i++) if (!Number.isFinite(l[i] + r[i])) throw new Error('broken result');
    postMessage({ type: 'done', l, r, voice: sung, synth: !!(synths && synth) }, [l, r, ...(sung || [])].map((x) => x.buffer));
  } catch (e) { postMessage({ type: 'error', message: String(e?.message || e) }); }
};
