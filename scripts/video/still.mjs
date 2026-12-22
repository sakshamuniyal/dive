// A still of any page for the pitch video, once it has settled.
//   node scripts/video/still.mjs <url> <out.png> [width] [height] [waitMs] [scrollY]
import { spawn } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import os from 'node:os';
const [url, out, w = 1600, h = 900, ms = 9000, y = 0] = process.argv.slice(2);
const port = 9333 + Math.floor(Math.random() * 3000);
const chrome = spawn('chromium', ['--headless=new', '--no-sandbox', '--hide-scrollbars', '--user-data-dir=' + mkdtempSync(os.tmpdir() + '/still-'), `--remote-debugging-port=${port}`, `--window-size=${w},${h}`, 'about:blank'], { stdio: 'ignore' });
const sleep = t => new Promise(r => setTimeout(r, t));
let ws; for (let i = 0; i < 50 && !ws; i++) { await sleep(200); try { const l = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); const p = l.find(t => t.type === 'page'); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); } catch {} }
await new Promise(r => ws.onopen = r);
let id = 0; const wait = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && wait.has(m.id)) { wait.get(m.id)(m.result ?? m.error); wait.delete(m.id); } };
const send = (method, params = {}) => new Promise(r => { const i = ++id; wait.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await send('Emulation.setDeviceMetricsOverride', { width: +w, height: +h, deviceScaleFactor: 1.2, mobile: false });
await send('Page.enable'); await send('Page.navigate', { url }); await sleep(+ms);
if (+y) { await send('Runtime.evaluate', { expression: `scrollTo(0, ${+y})` }); await sleep(800); }
const r = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(out, Buffer.from(r.data, 'base64'));
console.log('wrote', out); chrome.kill(); process.exit(0);
