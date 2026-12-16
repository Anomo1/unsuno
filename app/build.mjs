// node build.mjs  ->  dist/unSuno.html: the whole app in one file, no network needed
import { build } from 'esbuild';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
process.chdir(import.meta.dirname);
const worker = (await build({ entryPoints: ['src/worker.js'], bundle: true, absWorkingDir: import.meta.dirname, minify: true, write: false, format: 'iife', legalComments: 'none' })).outputFiles[0].text;
const splitter = (await build({ entryPoints: ['src/split-worker.js'], bundle: true, absWorkingDir: import.meta.dirname, minify: true, write: false, format: 'iife', legalComments: 'none', define: { 'import.meta.url': '"https://unsuno.invalid/w.js"' } })).outputFiles[0].text;
const ui = (await build({ stdin: { contents: readFileSync('src/ui.js', 'utf8'), resolveDir: import.meta.dirname + '/src' }, bundle: true, absWorkingDir: import.meta.dirname, minify: true, write: false, format: 'iife', define: { WORKER_SRC: '__W__', SPLIT_SRC: '__S__' } })).outputFiles[0].text;
const font = readFileSync('node_modules/@fontsource-variable/gabarito/files/gabarito-latin-wght-normal.woff2').toString('base64');
const css = readFileSync('src/style.css', 'utf8').replace('/*FONT*/', `@font-face{font-family:Gabarito;font-weight:400 900;font-display:block;src:url(data:font/woff2;base64,${font}) format("woff2")}`);
const js = `/* Voice finder: htdemucs (Meta, MIT), web version by monteslu (MIT), ONNX Runtime (MIT). MP3 export: lamejs (LGPL-3.0), github.com/shijinyu/lamejs. Font: Gabarito (OFL). */const __W__=${JSON.stringify(worker)},__S__=${JSON.stringify(splitter)};${ui}`.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
const html = readFileSync('src/index.html', 'utf8').replace('/*CSS*/', () => css).replace('/*JS*/', () => js);
for (const d of ['../dist', 'web']) { mkdirSync(d, { recursive: true }); writeFileSync(d === 'web' ? 'web/index.html' : '../dist/unSuno.html', html); }
// the public page: the same app, plus text that people and search engines can read
const site = (f) => readFileSync(`site/${f}`, 'utf8');
mkdirSync('../docs', { recursive: true });
writeFileSync('../docs/index.html', html.replace(/<title>.*?<\/title>\s*<meta name="description"[^>]*>/s, () => site('head.html')).replace('</style>', () => `${site('about.css')}</style>`).replace('<div id="over"', () => `${site('about.html')}\n<div id="over"`));
console.log('dist/unSuno.html', (html.length / 1024).toFixed(0), 'KB');
