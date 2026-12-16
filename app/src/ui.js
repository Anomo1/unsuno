const $ = (id) => document.getElementById(id);
const app = $('app'), song = document.querySelector('.song'), SR = 48000, MAX_MIN = 15;
const SYNTHS = false; let WORKER_URL, SPLIT_URL; // one worker at a time, so a long queue never takes over the computer
const songs = []; let cur = null, ctx = null, live = null, version = 1, working = false, next = 1;

const worker = () => new Worker(WORKER_URL ??= URL.createObjectURL(new Blob([WORKER_SRC], { type: 'text/javascript' })));
/** Run one job in its own worker; memory is freed the moment it ends. */
function job(msg, onProgress, w = worker()) {
  return new Promise((ok, no) => {
    const end = (f, v) => { w.terminate(); f(v); };
    w.onmessage = ({ data: d }) => (d.type === 'progress' ? onProgress?.(d.v) : d.type === 'error' ? end(no, new Error(d.message)) : end(ok, d));
    w.onerror = (e) => end(no, new Error(e.message || 'The engine stopped'));
    w.postMessage(msg);
  });
}
const PHONE = navigator.userAgentData?.mobile ?? /Android|iPhone|iPad|Mobile/.test(navigator.userAgent);
/** Voice step: the song with a more natural voice. Anything that goes wrong here only skips this step. */
async function voiced(s) {
  if (s.base) return s.base; if (s.voice === 'cannot' || s.voice === 'skipped') return s.orig;
  let w, alarm, quit; const gone = new Promise((_, no) => { quit = no; }), alive = () => { clearTimeout(alarm); alarm = setTimeout(() => quit(new Error('stopped answering')), 120000); };
  try {
    if (PHONE || !navigator.gpu || navigator.connection?.saveData) throw new Error('needs a computer with a graphics card');
    w = new Worker(SPLIT_URL ??= URL.createObjectURL(new Blob([SPLIT_SRC], { type: 'text/javascript' }))); alive(); s.v = { s: 'voice', p: 0 }; s.skip = () => quit(new Error('skip')); if (s === cur) { status(); draw(); }
    const d = await Promise.race([gone, job({ l: s.orig.l, r: s.orig.r, synths: SYNTHS }, (v) => { alive(); s.v = v; if (s === cur) { status(); draw(); } }, w)]);
    s.voice = d.voice ? 'done' : 'none'; return (s.base = { l: d.l, r: d.r, voice: d.voice });
  } catch (e) { s.voice = e.message === 'skip' ? 'skipped' : e.message.startsWith('offline:') ? 'offline' : 'cannot'; console.info('voice step skipped:', e.message); return s.orig; } finally { clearTimeout(alarm); w?.terminate(); s.v = s.skip = null; }
}
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

// ---------------------------------------------------------------- songs in
async function add(files) {
  const list = [...files]; if (!list.length) return;
  for (const f of list) songs.push({ id: next++, file: f, name: f.name.replace(/\.[^.]+$/, ''), state: 'wait', p: 0, loud: false });
  app.dataset.view = 'song'; stop(); show(songs[songs.length - list.length]); run();
}
async function decode(s) {
  const bytes = await s.file.arrayBuffer(); let buf;
  try { buf = await new OfflineAudioContext(2, 1, SR).decodeAudioData(bytes); } catch { throw new Error(`"${s.file.name}" is not a song this app can read. Try the MP3 or WAV that Suno gives you.`); }
  if (buf.duration > MAX_MIN * 60) throw new Error(`This file is ${Math.round(buf.duration / 60)} minutes long. unSuno takes songs up to ${MAX_MIN} minutes.`);
  if (buf.duration < 1) throw new Error('This file is shorter than a second, so there is nothing to fix.');
  const l = buf.getChannelData(0).slice(), r = (buf.numberOfChannels > 1 ? buf.getChannelData(1) : buf.getChannelData(0)).slice();
  let top = 0; for (let i = 0; i < l.length; i += 7) top = Math.max(top, Math.abs(l[i]), Math.abs(r[i]));
  if (top < 1e-4) throw new Error('This file is silent. Download the song from Suno again and retry.');
  s.orig = { l, r }; s.shape = shape(l, r); s.sec = buf.duration;
}
/** Only the song on screen keeps its audio in memory. The others rest as a compressed original and a finished WAV. */
async function wakeResult(s) {
  if (!s.out && s.wav) {
    const u = new Uint8Array(await (await s.wav.job).arrayBuffer()), n = (u.length - 44) / 6, l = new Float32Array(n), r = new Float32Array(n);
    const at = (o) => ((u[o] << 8 | u[o + 1] << 16 | u[o + 2] << 24) >> 8) / 8388608; for (let i = 0, o = 44; i < n; i++, o += 6) { l[i] = at(o); r[i] = at(o + 3); } s.out = { l, r };
  }
}
async function wake(s) { await wakeResult(s); if (!s.orig) await (s.opening ??= decode(s).finally(() => { s.opening = null; })); }
function rest(s) { if (s !== cur && s.state !== 'busy') s.orig = s.out = s.bufs = s.base = null; }
async function run() {
  if (working) return; working = true;
  for (let s; (s = songs.find((x) => x.state === 'wait'));) {
    s.state = 'busy'; s.p = 0; s.error = null; paint(s);
    try {
      await wake(s);
      paint(s);
      s.out = s.bufs = null; const fix = (b) => job({ type: 'fix', l: b.l, r: b.r, voice: b.voice, from: b === s.orig ? null : s.orig, loud: s.loud }, (v) => { s.p = v; if (s === cur) { status(); draw(); } });
      const base = await voiced(s), d = await fix(base).catch((e) => { if (base === s.orig) throw e; s.base = null; s.voice = 'cannot'; return fix(s.orig); }); // not enough memory for the voice: the song still gets fixed
      s.out = { l: d.l, r: d.r }; s.shape2 = shape(d.l, d.r); s.info = d.info; s.bufs = s.mp3 = s.wav = null; await encode(s, 'wav'); s.state = 'ready';
    } catch (e) { s.state = 'failed'; s.error = /memory|allocation/i.test(e.message) ? 'This device ran out of memory. Close other tabs or try a shorter song.' : e.message; }
    rest(s); paint(s);
  }
  working = false;
  if (cur?.state === 'ready') encode(cur, 'mp3').catch(() => {}); // ready before the button is pressed
}
/** Loudness outline, 240 bars. */
function shape(l, r) {
  const n = 240, o = new Float32Array(n), w = Math.max(1, Math.floor(l.length / n)); let top = 0;
  for (let i = 0; i < n; i++) { let v = 0, c = 0; for (let j = i * w; j < (i + 1) * w; j += 5) { v += l[j] * l[j] + r[j] * r[j]; c++; } o[i] = Math.sqrt(v / c); top = Math.max(top, o[i]); }
  return o.map((v) => v / (top || 1));
}

// ---------------------------------------------------------------- screen
/** The original was moved or deleted after fixing: the finished song is still here and can be saved. */
function lost(s) { s.error = `"${s.file.name}" was moved or deleted, so there is no original to compare with. You can still save the fixed song.`; if (s === cur) { $('error').textContent = s.error; $('error').hidden = false; } }
function show(s) {
  const before = cur; cur = s; if (before && before !== s) rest(before); paint(s);
  if (s.state === 'ready') wake(s).then(() => rest(s), () => lost(s));
}
function paint(s) {
  tabs(); if (s !== cur) return;
  song.classList.toggle('busy', s.state === 'wait' || s.state === 'busy'); song.classList.toggle('failed', s.state === 'failed'); for (const k of ['mp3', 'wav']) button(s, k);
  $('name').textContent = s.name; $('len').textContent = clock(s.sec || 0); $('loud').checked = s.loud; $('error').hidden = !s.error; $('error').textContent = s.error || '';
  $('did').replaceChildren(...(s.info ? changes(s.info, s.voice) : []).map((t) => { const li = document.createElement('li'); li.textContent = t; return li; }));
  $('controls').inert = $('volbox').inert = $('save').inert = s.state !== 'ready'; $('wave').tabIndex = s.state === 'ready' ? 0 : -1;
  status(); seekTo(0); draw();
}
function tabs() {
  $('tabs').replaceChildren(...(songs.length < 2 ? [] : songs.map((s) => {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = `${{ wait: 'Waiting: ', busy: 'Fixing: ', failed: 'Failed: ' }[s.state] || ''}${s.name}`; b.setAttribute('aria-pressed', s === cur); b.onclick = () => { stop(); show(s); }; return b;
  })));
}
function status() {
  const s = cur, say = s.state === 'wait' ? 'Waiting for the song before it' : s.state === 'failed' ? 'Not fixed' : s.state === 'ready' ? 'Fixed. Press play and flip the switch.'
    : !s.orig ? 'Opening the song' : s.v?.s === 'get' ? `Getting the voice tool, only this first time (155 MB), ${Math.floor(s.v.p * 100)}%` : s.v ? `Making the voice more natural, ${Math.floor(s.v.p * 100)}%` : `${s.p < 0.35 ? 'Taking out the metallic ring' : s.p < 0.65 ? s.voice === 'done' ? 'Clearing the air off the instruments' : 'Clearing the air off the voice and synths' : s.p < 0.68 ? 'Opening the stereo' : s.p < 0.9 ? 'Filling in the thin spots' : 'Mastering'}, ${Math.floor(s.p * 100)}%`;
  if ($('status').textContent !== say) $('status').textContent = say; $('skip').hidden = !s.skip;
}
function changes(i, voice) {
  const c = []; if (voice === 'done') c.push('Voice made more natural: less hiss, more life between syllables, pitch untouched');
  if (voice === 'offline') c.push('Voice step skipped: the voice tool could not be downloaded. Go online and drop the song again'); if (voice === 'cannot') c.push('Voice step left out: this device cannot run it. Everything else is done'); if (voice === 'skipped') c.push('Voice step skipped. Drop the song again to include it');
  c.push(i.ringFound ? `Metallic AI ring found and removed (${i.ring.toFixed(1)} dB above its surroundings)` : 'No metallic ring in this one, so that part was left alone');
  if (i.airCut) { const a = Math.max(...i.airCut.slice(0, 3)); c.push(a > 1 ? `Airy hiss on the ${voice === 'done' ? 'instruments' : 'voice and synths'} turned down by up to ${a.toFixed(0)} dB` : `No extra air on the ${voice === 'done' ? 'instruments' : 'voice or synths'}, so that was left alone`); }
  if (i.space > -20 || i.widen > 0.4) c.push(i.widthIn < -40 ? 'Mono song given a stereo room, bass kept in the centre' : `Stereo opened from ${i.widthIn.toFixed(0)} to ${i.widthOut.toFixed(0)} dB${i.widthOut > -8.6 ? ', where commercial records sit' : ''}, with the bass kept in the centre`); else c.push('Stereo was already wide enough, bass locked to the centre');
  if (i.dense > 0.2) c.push(`Thin gaps between hits filled by ${i.dense.toFixed(1)} dB on average`);
  if (i.eq?.length) { const at = i.eq.reduce((b, v, k) => (Math.abs(v) > Math.abs(i.eq[b]) ? k : b), 0), v = i.eq[at]; if (Math.abs(v) > 0.5) c.push(`${at < 8 ? 'Bass' : at < 14 ? 'Low mids' : at < 21 ? 'Mids' : 'Highs'} ${v > 0 ? 'lifted' : 'lowered'} ${Math.abs(v).toFixed(1)} dB to sit where real records do`); }
  c.push(`Mastered to ${i.lufsOut.toFixed(1)} LUFS, peaks safe for Spotify and YouTube`); return c;
}
const cv = $('wave'), g = cv.getContext('2d'), C = {};
/** Light or dark: follows the computer until the button is used, then the choice is remembered. */
const root = document.documentElement, systemDark = matchMedia('(prefers-color-scheme: dark)');
function theme(t, keep) {
  root.classList.add('still'); root.dataset.theme = t; const css = getComputedStyle(root); for (const k of ['go', 'ink', 'line', 'rest', 'rest2']) C[k] = css.getPropertyValue(`--${k}`);
  const say = t === 'dark' ? 'Light mode' : 'Dark mode'; $('theme').setAttribute('aria-label', say); $('theme').title = say; draw(); requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('still')));
  if (keep) try { localStorage.setItem('theme', t); } catch {}
  window.__TAURI__?.window.getCurrentWindow().setTheme(keep || saved() ? t : null).catch((e) => console.info('title bar colour:', e)); // the Windows title bar goes along
}
const saved = () => { try { return localStorage.getItem('theme'); } catch { return null; } };
systemDark.onchange = (e) => { if (!saved()) theme(e.matches ? 'dark' : 'light'); };
$('theme').onclick = (e) => { if (e.detail) e.currentTarget.blur(); theme(root.dataset.theme === 'dark' ? 'light' : 'dark', true); }; // after a mouse click Space plays the song again
 theme(root.dataset.theme);
function draw() {
  const s = cur; if (!s) return; const d = Math.min(2, devicePixelRatio || 1), W = cv.clientWidth, H = cv.clientHeight; if (!W) return;
  if (cv.width !== Math.round(W * d) || cv.height !== Math.round(H * d)) { cv.width = Math.round(W * d); cv.height = Math.round(H * d); }
  g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, W, H);
  const n = Math.floor(W / 6), ready = s.state === 'ready', at = ready ? pos() / s.sec : 0, A = s.shape, B = s.shape2;
  for (let i = 0; i < n; i++) {
    const u = i / n, k = Math.floor(u * 240), src = ready && version ? B : A, h = Math.max(4, (src ? src[k] ** 0.8 : 0.04) * (H - 8)), fixed = ready ? version === 1 : (s.v ? s.v.p : s.p) > u;
    g.fillStyle = ready ? (u <= at ? (version ? C.go : C.ink) : (version ? C.rest2 : C.rest)) : fixed ? C.go : C.line;
    g.beginPath(); g.roundRect(i * 6, (H - h) / 2, 4, h, 2); g.fill();
  }
}
/** The bars on the first screen: jagged on the left, calm on the right. */
$('mark').innerHTML = Array.from({ length: 20 }, (_, i) => { const a = 18 + 84 * Math.abs(Math.sin(i * 0.62 + 0.5)) * (0.55 + 0.45 * Math.sin(i * 0.31)), h = i < 9 ? a * (i % 2 ? 0.45 : 1.05) : a; return `<rect x="${i * 12}" y="${(60 - h / 2).toFixed(1)}" width="7" height="${h.toFixed(1)}" rx="3.5" class="${i < 9 ? 'j' : ''}" style="transition-delay:${i * 8}ms"/>`; }).join('');

// ---------------------------------------------------------------- listening
let offset = 0, t0 = 0;
const pos = () => (live ? Math.min(cur.sec, offset + (ctx.currentTime - t0)) : offset);
async function play() {
  const s = cur; if (s?.state !== 'ready') return; ctx ??= new AudioContext({ sampleRate: SR }); await ctx.resume(); try { await wake(s); } catch { return lost(s); } if (live || cur !== s || s.state !== 'ready') return;
  const fill = (x) => { const b = ctx.createBuffer(2, x.l.length, SR); b.copyToChannel(x.l, 0); b.copyToChannel(x.r, 1); return b; }; s.bufs ??= [fill(s.orig), fill(s.out)];
  if (offset >= s.sec - 0.05) offset = 0;
  // same loudness for both: the louder one is turned down, never the other up
  const a = s.info.original, b = s.info.lufsOut, low = Math.min(a, b), mk = (buf, v, lufs) => { const n = ctx.createBufferSource(), k = ctx.createGain(), lv = 10 ** ((low - lufs) / 20); n.buffer = buf; k.gain.value = version === v ? lv : 0; n.connect(k).connect(out()); return { n, k, lv }; };
  live = [mk(s.bufs[0], 0, a), mk(s.bufs[1], 1, b)]; t0 = ctx.currentTime + 0.03; const me = live;
  for (const v of live) v.n.start(t0, offset); live[1].n.onended = () => { if (live === me) { stop(); offset = 0; tickOnce(); } }; icon(); cancelAnimationFrame(frame); frame = requestAnimationFrame(tick);
}
// volume: remembered between visits, follows how ears hear loudness, never changes the saved file
let volume = 80, muted = false, knob = null; try { volume = Math.min(100, Math.max(0, +(localStorage.getItem('volume') ?? 80) || 0)); } catch {}
const level = () => (muted ? 0 : (volume / 100) ** 2);
function out() { if (!knob) { knob = ctx.createGain(); knob.gain.value = level(); knob.connect(ctx.destination); } return knob; }
function setVolume(v, m = false) {
  volume = v; muted = m; const shown = m ? 0 : v; $('vol').value = shown; $('vol').style.setProperty('--v', `${shown}%`); $('volnum').textContent = Math.round(shown); $('volbox').classList.toggle('muted', !shown);
  $('mute').setAttribute('aria-label', m ? 'Unmute' : 'Mute'); $('mute').title = m ? 'Unmute (M)' : 'Mute (M)'; if (knob) knob.gain.setTargetAtTime(level(), ctx.currentTime, 0.015); try { localStorage.setItem('volume', volume); } catch {}
}
function stop() { if (!live) return; offset = Math.max(0, pos()); const l = live; live = null; for (const v of l) { v.n.onended = null; v.n.stop(); v.n.disconnect(); v.k.disconnect(); } icon(); }
const icon = () => { $('playicon').setAttribute('d', live ? 'M8 6h6v20H8zM18 6h6v20h-6z' : 'M10 5.5v21l17-10.5z'); $('play').setAttribute('aria-label', live ? 'Pause' : 'Play'); $('play').title = live ? 'Pause (space)' : 'Play (space)'; };
function tickOnce() { if (!cur) return; const p = Math.max(0, pos()); $('now').textContent = clock(p); const v = Math.round((p / (cur.sec || 1)) * 100); cv.setAttribute('aria-valuenow', v); cv.setAttribute('aria-valuetext', clock(p)); draw(); }
let frame = 0;
function tick() { if (!live) return; tickOnce(); frame = requestAnimationFrame(tick); }
function seekTo(sec) { const on = !!live; if (on) stop(); offset = Math.max(0, Math.min(sec, (cur?.sec || 0) - 0.01)); tickOnce(); if (on) play(); }
function flip(v) {
  version = v; $('ab').dataset.v = v; for (const b of $('ab').querySelectorAll('button')) { const on = +b.dataset.v === v; b.setAttribute('aria-checked', on); b.tabIndex = on ? 0 : -1; }
  if (live) live.forEach((x, i) => { x.k.gain.cancelScheduledValues(ctx.currentTime); x.k.gain.setTargetAtTime(i === v ? x.lv : 0, ctx.currentTime, 0.008); }); draw();
}

// ---------------------------------------------------------------- saving
/** Make the file once per result; a second click or the head start above shares the same job. */
function encode(s, kind) {
  if (s[kind]) return s[kind].job; const e = (s[kind] = { p: 0 }), gone = () => s[kind] === e && (s[kind] = null);
  e.job = (kind === 'mp3' ? wakeResult(s) : Promise.resolve()).then(() => { const o = s.out; rest(s); return job({ type: kind, l: o.l, r: o.r }, (v) => { e.p = v; e.tick?.(v); }); }).then((d) => new Blob(d.parts, { type: kind === 'mp3' ? 'audio/mpeg' : 'audio/wav' }));
  e.job.catch(gone); return e.job;
}
const WORDS = { mp3: 'Save MP3', wav: 'Save WAV' };
/** The button shows the state of the song on screen; a save keeps running when you look at another one. */
function button(s, kind) { if (s !== cur) return; const b = $(kind), v = s.saving?.[kind]; b.firstElementChild.textContent = v?.text || WORDS[kind]; b.title = v?.to || ''; b.style.setProperty('--p', v?.p || 0); }
async function toDownloads(blob, name, onProgress) {
  const { invoke } = window.__TAURI__.core, id = await invoke('save_start', { name }), step = 4 << 20;
  try { for (let o = 0; o < blob.size; o += step) { await invoke('save_piece', new Uint8Array(await blob.slice(o, o + step).arrayBuffer()), { headers: { id: String(id) } }); onProgress(o / blob.size); } }
  catch (e) { await invoke('save_end', { id, ok: false }).catch(() => {}); throw e; }
  return invoke('save_end', { id, ok: true });
}
async function save(kind) {
  const s = cur; s.saving ??= {}; if (s.state !== 'ready' || s.saving[kind]) return; const v = (s.saving[kind] = { text: 'Saving', p: 0 }); s.error = null; $('error').hidden = true; button(s, kind);
  const name = `${s.name} (unSuno${s.loud ? ' loud' : ''}).${kind}`; let hold = 2600;
  try {
    const wait = encode(s, kind), e = s[kind]; v.p = e.p; e.tick = (p) => { v.p = p; button(s, kind); }; const blob = await wait;
    if (window.__TAURI__) { v.to = await toDownloads(blob, name, (p) => { v.p = p; button(s, kind); }); v.text = 'Saved in Downloads'; }
    else { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); v.text = 'Saved'; }
    v.p = 0;
  } catch (e) { hold = 0; s.error = `Could not save the file: ${e?.message || e}. Check that there is free space and try again.`; if (s === cur) { $('error').textContent = s.error; $('error').hidden = false; } }
  button(s, kind); setTimeout(() => { delete s.saving[kind]; button(s, kind); }, hold);
}

// ---------------------------------------------------------------- input
$('drop').onclick = $('another').onclick = (e) => { e.currentTarget.blur(); $('pick').click(); }; // no focus left behind, or Space would open the files again
$('pick').onchange = (e) => { add(e.target.files); e.target.value = ''; };
$('play').onclick = () => (live ? stop() : play());
$('ab').onclick = (e) => { const b = e.target.closest('button'); if (b) flip(+b.dataset.v); };
$('ab').onkeydown = (e) => { if (e.key.startsWith('Arrow')) { e.preventDefault(); flip(e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? 0 : 1); $('ab').querySelector('[aria-checked=true]').focus(); } };
$('vol').oninput = (e) => setVolume(+e.target.value); $('mute').onclick = () => setVolume(volume || 50, !muted && volume > 0); setVolume(volume);
$('skip').onclick = () => cur.skip?.(); $('mp3').onclick = () => save('mp3'); $('wav').onclick = () => save('wav');
$('loud').onchange = (e) => { if (cur.state !== 'ready') return; stop(); cur.loud = e.target.checked; cur.state = 'wait'; paint(cur); run(); };
const at = (e) => { const b = cv.getBoundingClientRect(); seekTo(Math.max(0, Math.min(1, (e.clientX - b.left) / b.width)) * cur.sec); };
cv.onpointerdown = (e) => { if (cur.state !== 'ready') return; cv.setPointerCapture(e.pointerId); at(e); cv.onpointermove = at; }; cv.onpointerup = cv.onpointercancel = () => { cv.onpointermove = null; };
cv.onkeydown = (e) => { const d = { ArrowLeft: -5, ArrowRight: 5 }[e.key]; if (d && cur.state === 'ready') { e.preventDefault(); seekTo(pos() + d); } };
addEventListener('keydown', (e) => { if (app.dataset.view !== 'song' || e.ctrlKey || e.metaKey || e.altKey) return; if (e.code === 'Space' && !e.target.closest('button,input:not([type=range])')) { e.preventDefault(); live ? stop() : play(); } if (e.key.toLowerCase() === 'x') flip(1 - version); if (e.key.toLowerCase() === 'm') $('mute').click(); });
let depth = 0; const files = (e) => e.dataTransfer?.types.includes('Files');
addEventListener('dragenter', (e) => { if (files(e)) { e.preventDefault(); depth++; document.body.classList.add('dragging'); } });
addEventListener('dragover', (e) => { if (files(e)) e.preventDefault(); });
addEventListener('dragleave', (e) => { if (files(e) && --depth <= 0) { depth = 0; document.body.classList.remove('dragging'); } });
addEventListener('drop', (e) => { e.preventDefault(); depth = 0; document.body.classList.remove('dragging'); if (e.dataTransfer) add(e.dataTransfer.files); });
addEventListener('resize', draw); flip(1);
