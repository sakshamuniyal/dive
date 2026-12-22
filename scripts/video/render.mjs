// Renders the pitch video from stage.html: every frame in headless Chromium, the soundtrack offline, then ffmpeg.
//   node scripts/video/render.mjs                         the whole video, written to docs/media/dive-demo.mp4
//   node scripts/video/render.mjs preview 3.2 20 41.5     single frames, written to video-work/preview/
// Footage comes from record.mjs: DESK and PHONE name the takes, ME is your card's place on the desk take (0 to 5)
// and CALLED the card you called. Stills: video-work/dive-pnl.png, explorer.png, friends/.
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, existsSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import os from 'node:os';
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const env = (k, d) => process.env[k] ?? d;
const DESK = env('DESK', 'video-work/desk'), PHONE = env('PHONE', 'video-work/phone'), JOBS = +env('JOBS', 3), FPS = 30;
const cfg = { me: +env('ME', 0), called: process.env.CALLED != null ? +process.env.CALLED : null };
const [mode, ...times] = process.argv.slice(2), preview = mode === 'preview';
const OUT = path.join(ROOT, preview ? 'video-work/preview' : 'video-work/out');
if (!preview && existsSync(OUT)) rmSync(OUT, { recursive: true });
mkdirSync(OUT, { recursive: true });

// the repo over http, so fonts and images load like on any page
const types = { '.html': 'text/html', '.jpg': 'image/jpeg', '.png': 'image/png', '.ttf': 'font/ttf', '.json': 'application/json' };
const server = createServer((q, r) => {
  const f = path.join(ROOT, decodeURIComponent(new URL(q.url, 'http://x').pathname));
  if (!f.startsWith(ROOT) || !existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); r.end(readFileSync(f));
}).listen(0, '127.0.0.1');
await new Promise(r => server.on('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;
const take = dir => ({ ...JSON.parse(readFileSync(path.join(ROOT, dir, 'frames.json'))), dir: '/' + dir.replace(/\/?$/, '/') });
const DATA = { desk: take(DESK), phone: take(PHONE), cfg };

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function browser() {
  const port = 9400 + Math.floor(Math.random() * 3000);
  const proc = spawn('chromium', ['--headless=new', '--no-sandbox', '--hide-scrollbars', '--force-device-scale-factor=1', '--autoplay-policy=no-user-gesture-required',
    '--user-data-dir=' + mkdtempSync(os.tmpdir() + '/dive-render-'), `--remote-debugging-port=${port}`, '--window-size=1920,1280', 'about:blank'], { stdio: 'ignore' });
  let ws; for (let i = 0; i < 60 && !ws; i++) { await sleep(200); try { const l = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); const p = l.find(t => t.type === 'page'); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); } catch {} }
  await new Promise(r => ws.onopen = r);
  let id = 0; const wait = new Map();
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && wait.has(m.id)) { wait.get(m.id)(m); wait.delete(m.id); } };
  const send = (method, params = {}) => new Promise(r => { const i = ++id; wait.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const js = async expr => { const m = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); if (m.result?.exceptionDetails) throw new Error(m.result.exceptionDetails.exception?.description || m.result.exceptionDetails.text); return m.result?.result?.value; };
  await send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  await send('Page.enable'); await send('Page.navigate', { url: base + '/scripts/video/stage.html' });
  for (let i = 0; i < 50 && !(await js('typeof window.init === "function"').catch(() => false)); i++) await sleep(100);
  await js(`window.DATA = ${JSON.stringify(DATA)}`);
  const info = await js('init()');
  const shot = async (t, file) => { await js(`render(${t})`); const m = await send('Page.captureScreenshot', { format: 'jpeg', quality: 94, clip: { x: 0, y: 0, width: 1920, height: 1080, scale: 1 } }); writeFileSync(file, Buffer.from(m.result.data, 'base64')); };
  return { proc, js, shot, info };
}

const first = await browser();
const DUR = first.info.dur, N = Math.ceil(DUR * FPS);
console.log(`video ${DUR.toFixed(2)} s, ${N} frames; scenes`, Object.entries(first.info.scenes).map(([k, v]) => `${k} ${v.a.toFixed(1)}–${v.b.toFixed(1)}`).join(', '));
if (preview) {
  for (const t of times) { const f = path.join(OUT, `t${(+t).toFixed(2).padStart(6, '0')}.jpg`); await first.shot(+t, f); console.log('wrote', path.relative(ROOT, f)); }
  first.proc.kill(); server.close(); process.exit(0);
}
// the soundtrack
const wav = await first.js('renderAudio()'); const parts = [];
for (let i = 0; i < wav.bytes; i += 4 << 20) parts.push(Buffer.from(await first.js(`wavChunk(${i}, ${4 << 20})`), 'base64'));
writeFileSync(path.join(OUT, 'audio.wav'), Buffer.concat(parts)); console.log('audio', (wav.bytes / 1e6).toFixed(1), 'MB, peak', wav.peak.toFixed(2));
// the frames, split between workers
const workers = [first, ...await Promise.all(Array.from({ length: JOBS - 1 }, browser))];
let next = 0, done = 0; const t0 = Date.now();
await Promise.all(workers.map(async w => {
  for (let i; (i = next++) < N;) { await w.shot(i / FPS, path.join(OUT, String(i).padStart(5, '0') + '.jpg')); if (++done % 150 === 0) console.log(`${done}/${N} frames, ${((Date.now() - t0) / 1000).toFixed(0)} s`); }
}));
workers.forEach(w => w.proc.kill()); server.close();
const dst = path.join(ROOT, env('DST', 'docs/media/dive-demo.mp4'));
const ff = spawnSync('ffmpeg', ['-y', '-v', 'error', '-framerate', String(FPS), '-i', path.join(OUT, '%05d.jpg'), '-i', path.join(OUT, 'audio.wav'),
  '-c:v', 'libx264', '-preset', 'slow', '-crf', '20', '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-af', 'acompressor=threshold=-26dB:ratio=3:attack=4:release=150:makeup=6dB,alimiter=limit=0.7:attack=3:release=60,loudnorm=I=-17:TP=-1.5:LRA=9,aresample=44100', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', '-shortest', dst], { stdio: 'inherit' });
console.log(ff.status === 0 ? `wrote ${path.relative(ROOT, dst)}` : 'ffmpeg failed'); process.exit(ff.status);
