// Records one on-chain round of Dive in headless Chromium as phone-sized frames, with an event log for captions.
// Then scripts/video/compose.py turns them into the demo video. Needs chromium and ffmpeg 7+.
//   node scripts/video/record.mjs http://localhost:5174/ video-work/rec      (a keeper must be serving the page)
// Captions use the game's fonts, Barlow Condensed 800 and Barlow 500 from Google Fonts (open licence), saved as
// video-work/font/bc800.ttf and video-work/font/b500.ttf.
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync, mkdtempSync } from 'node:fs';
const [url, out] = process.argv.slice(2); mkdirSync(out + '/f', { recursive: true });
const port = 9333 + Math.floor(Math.random() * 500);
const chrome = spawn('chromium', ['--headless=new', '--no-sandbox', '--hide-scrollbars', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--user-data-dir=' + mkdtempSync(out + '/prof-'), `--remote-debugging-port=${port}`, '--window-size=390,844', '--force-device-scale-factor=2', 'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let ws;
for (let i = 0; i < 50 && !ws; i++) { await sleep(200); try { const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); const p = list.find(t => t.type === 'page'); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); } catch {} }
await new Promise(r => ws.onopen = r);
let id = 0, n = 0; const wait = new Map(), frames = [], events = [], logs = [];
ws.onmessage = e => {
  const m = JSON.parse(e.data);
  if (m.id && wait.has(m.id)) { wait.get(m.id)(m.result ?? m.error); wait.delete(m.id); }
  if (m.method === 'Page.screencastFrame') {
    const f = `f/${String(n++).padStart(5, '0')}.jpg`; writeFileSync(`${out}/${f}`, Buffer.from(m.params.data, 'base64')); frames.push({ f, t: m.params.metadata.timestamp });
    ws.send(JSON.stringify({ id: ++id, method: 'Page.screencastFrameAck', params: { sessionId: m.params.sessionId } }));
  }
  if (m.method === 'Runtime.exceptionThrown') logs.push('EXCEPTION ' + JSON.stringify(m.params.exceptionDetails.exception?.description));
};
const send = (method, params = {}) => new Promise(r => { const i = ++id; wait.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const js = async expr => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result?.value;
const mark = (name, extra) => { events.push({ name, t: Date.now() / 1000, ...extra }); console.log(name, extra ? JSON.stringify(extra) : ''); };
const click = sel => js(`(() => { const b = ${sel}; if (!b || b.disabled || b.hidden) return null; b.click(); return b.innerText.replace(/\\n/g, ' '); })()`);
await send('Page.enable'); await send('Runtime.enable'); await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }); await send('Page.bringToFront'); await send('Emulation.setFocusEmulationEnabled', { enabled: true });
await send('Page.navigate', { url }); await sleep(1500);
await js(`localStorage.setItem('dive.tally', JSON.stringify({ n: 5, s: 5.2 })); localStorage.setItem('dive.best', JSON.stringify({ x: 1.3, run: 0 })); localStorage.setItem('dive.mute', 'true'); localStorage.setItem('dive.ropes', 'true')`);
await send('Page.reload');
for (let i = 0; i < 40 && !(await js(`!document.getElementById('onchain').hidden`)); i++) await sleep(250);
await send('Page.startScreencast', { format: 'jpeg', quality: 88, maxWidth: 780, maxHeight: 1688, everyNthFrame: 1 });
mark('rules'); await sleep(3000);
await click(`document.getElementById('onchain')`); mark('click');
const did = new Set(); let lastSay = '', pushOn = false, end = 0;
const t0 = Date.now();
while (Date.now() - t0 < 260_000) {
  const s = await js(`({ waitsay: document.getElementById('waitsay').textContent, wait: !document.getElementById('wait').hidden, end: !document.getElementById('end').hidden, play: document.getElementById('app').classList.contains('on'), clock: +document.getElementById('clock').textContent, say: document.getElementById('say').hidden ? '' : document.getElementById('say').textContent, proof: !document.getElementById('proof').hidden && document.getElementById('proof').innerText, me: [...document.querySelectorAll('.t')].findIndex(t => t.classList.contains('me')), call: !![...document.querySelectorAll('.t .c')].find(b => !b.hidden && !b.disabled) })`);
  if (s.wait && s.waitsay !== lastSay) { lastSay = s.waitsay; mark('wait', { say: s.waitsay }); }
  if (s.play && !s.end) {
    const c = s.clock, me = s.me;
    if (!did.has('play') && c && c <= 60) { did.add('play'); mark('play'); }
    if (s.say && s.say !== lastSay) { lastSay = s.say; mark('say', { say: s.say, clock: c }); }
    const want = c > 44 && c < 58; if (want !== pushOn) { pushOn = want; await send('Input.dispatchKeyEvent', { type: want ? 'keyDown' : 'keyUp', code: 'Space', key: ' ' }); }
    if (!did.has('back') && c && c <= 56) { did.add('back'); mark('back', { b: await click(`[...document.querySelectorAll('.t')].map((t, j) => j !== ${me} && t.querySelector('.b')).find(b => b && !b.disabled)`) }); }
    if (!did.has('short') && c && c <= 53) { did.add('short'); mark('short', { b: await click(`[...document.querySelectorAll('.t')].map((t, j) => j !== ${me} && t.querySelector('.s')).filter(b => b && !b.disabled).at(-1)`) }); }
    if (!did.has('plan') && c && c <= 50) { did.add('plan'); mark('plan', { b: await click(`document.querySelectorAll('.t')[${me}].querySelector('.s')`) }); }
    if (!did.has('plan2') && c && c <= 47) { did.add('plan2'); await click(`document.querySelectorAll('.t')[${me}].querySelector('.s')`); }
    if (!did.has('dive') && c && c <= 35) { did.add('dive'); mark('dive', { let: await js(`document.getElementById('let').innerText.replace(/\\n/g, ' ')`) }); await send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'KeyG', key: 'g' }); await sleep(800); await send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'KeyG', key: 'g' }); }
    if (s.call && !did.has('call') && c < 34) { did.add('call'); mark('call', { b: await click(`[...document.querySelectorAll('.t .c')].find(b => !b.hidden && !b.disabled)`) }); }
    if (!did.has('locked') && c && c <= 15) { did.add('locked'); mark('locked'); }
    if (!did.has('bell') && did.has('play') && s.clock === 0) { did.add('bell'); mark('bell'); }
  }
  if (s.end && !did.has('end')) { did.add('end'); mark('end', await js(`({ head: document.getElementById('endhead').textContent, why: [...document.querySelectorAll('#why li')].map(li => li.innerText.replace(/\\n/g, ' ')), mine: [...document.querySelectorAll('#res > div')].map(d => d.innerText.replace(/\\n/g, ' ')).find(t => t.startsWith('You')) })`)); }
  if (s.proof && /see the transaction/.test(s.proof) && !did.has('proof')) { did.add('proof'); mark('proof', { proof: s.proof }); end = Date.now(); }
  if (end && Date.now() - end > 3000 && !did.has('scroll')) { did.add('scroll'); mark('scroll'); for (let k = 0; k < 30; k++) { await js(`scrollBy(0, 14)`); await sleep(33); } }
  if (end && Date.now() - end > 9000) break;
  await sleep(200);
}
await send('Page.stopScreencast'); await sleep(300);
writeFileSync(`${out}/frames.json`, JSON.stringify({ frames, events }));
console.log(frames.length, 'frames;', logs.join('\n') || 'no exceptions');
chrome.kill(); process.exit(0);
