// Records footage for the pitch video in headless Chromium, with an event log for the edit.
//   node scripts/video/record.mjs desk  <url> video-work/desk     a whole on-chain round, 1920 x 1080, with a dive
//   node scripts/video/record.mjs phone <url> video-work/phone    a phone joining with a wallet, until a few seconds after GO
// A keeper must be serving the page. The wallet is a stand-in for any Wallet Standard wallet, shown as "Your wallet";
// it signs the entry with a devnet key of its own (video-work/wallet.json, made on first use).
// The screencast sends device pixels only when the scale factor is forced at launch; emulating it alone gives CSS-size frames.
import { spawn } from 'node:child_process';
import { writeFileSync, readFileSync, existsSync, mkdirSync, mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const here = p => fileURLToPath(new URL(p, import.meta.url));
const [kind, url, out] = process.argv.slice(2), desk = kind === 'desk';
mkdirSync(out + '/f', { recursive: true });
const { Keypair } = createRequire(new URL('../../chain/package.json', import.meta.url))('@solana/web3.js');
const wf = here('../../video-work/wallet.json');
if (!existsSync(wf)) writeFileSync(wf, JSON.stringify([...Keypair.generate().secretKey]));
const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(wf))));
const [VW, VH, DPR] = desk ? [1440, 810, 4 / 3] : [390, 844, 2];
const port = 9333 + Math.floor(Math.random() * 3000);
const chrome = spawn('chromium', ['--headless=new', '--no-sandbox', '--hide-scrollbars', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows',
  '--user-data-dir=' + mkdtempSync(out + '/prof-'), `--remote-debugging-port=${port}`, `--force-device-scale-factor=${DPR}`, `--window-size=${VW},${VH + 200}`, 'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let ws; for (let i = 0; i < 50 && !ws; i++) { await sleep(200); try { const l = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); const p = l.find(t => t.type === 'page'); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); } catch {} }
await new Promise(r => ws.onopen = r);
let id = 0, n = 0; const wait = new Map(), frames = [], events = [], logs = [];
ws.onmessage = e => {
  const m = JSON.parse(e.data);
  if (m.id && wait.has(m.id)) { wait.get(m.id)(m.result ?? m.error); wait.delete(m.id); }
  if (m.method === 'Page.screencastFrame') {
    const f = `f/${String(n++).padStart(5, '0')}.jpg`; writeFileSync(`${out}/${f}`, Buffer.from(m.params.data, 'base64')); frames.push({ f, t: m.params.metadata.timestamp });
    ws.send(JSON.stringify({ id: ++id, method: 'Page.screencastFrameAck', params: { sessionId: m.params.sessionId } }));
  }
  if (m.method === 'Runtime.exceptionThrown') logs.push('EXCEPTION ' + (m.params.exceptionDetails.exception?.description ?? ''));
};
const send = (method, params = {}) => new Promise(r => { const i = ++id; wait.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const js = async expr => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result?.value;
const mark = (name, extra) => { events.push({ name, t: Date.now() / 1000, ...extra }); console.log(((Date.now() - T0) / 1000).toFixed(1), name, extra ? JSON.stringify(extra).slice(0, 160) : ''); };
const click = sel => js(`(() => { const b = ${sel}; if (!b || b.disabled || b.hidden) return null; b.click(); return b.innerText.replace(/\\n/g, ' '); })()`);
const T0 = Date.now();
await send('Page.enable'); await send('Runtime.enable'); await send('Emulation.setFocusEmulationEnabled', { enabled: true });
await send('Emulation.setDeviceMetricsOverride', { width: VW, height: VH, deviceScaleFactor: DPR, mobile: !desk });
await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: here('../../video-work') });
const icon = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="6" fill="#ffd23f"/><path d="M5 8.5A2.5 2.5 0 0 1 7.5 6H17v3H7.5M5 8.5V16a2 2 0 0 0 2 2h12V9H7.5A2.5 2.5 0 0 1 5 8.5Z" fill="none" stroke="#062b30" stroke-width="1.8" stroke-linejoin="round"/><circle cx="15.5" cy="13.5" r="1.3" fill="#062b30"/></svg>').toString('base64');
await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
  const SECRET = ${JSON.stringify([...kp.secretKey])}, account = { address: '${kp.publicKey.toBase58()}', publicKey: new Uint8Array(${JSON.stringify([...kp.publicKey.toBytes()])}), chains: ['solana:devnet'], features: ['solana:signTransaction'] };
  let web3; const lib = () => web3 ??= import('https://esm.sh/@solana/web3.js@1.99.0');
  const wallet = { version: '1.0.0', name: 'Your wallet', icon: '${icon}', chains: ['solana:devnet'], accounts: [],
    features: { 'standard:connect': { version: '1.0.0', connect: async () => { wallet.accounts = [account]; return { accounts: [account] }; } }, 'standard:disconnect': { version: '1.0.0', disconnect: async () => {} }, 'standard:events': { version: '1.0.0', on: () => () => {} },
      'solana:signTransaction': { version: '1.0.0', supportedTransactionVersions: ['legacy', 0], signTransaction: async (...inputs) => { const L = await lib(), k = L.Keypair.fromSecretKey(Uint8Array.from(SECRET));
        return inputs.map(({ transaction }) => { const tx = L.Transaction.from(transaction); tx.partialSign(k); return { signedTransaction: new Uint8Array(tx.serialize({ requireAllSignatures: false })) }; }); } } } };
  const register = api => api.register(wallet);
  addEventListener('wallet-standard:app-ready', ({ detail }) => register(detail));
  dispatchEvent(new CustomEvent('wallet-standard:register-wallet', { detail: register }));
})();` });
await send('Page.navigate', { url }); await sleep(1200);
// a returning player: no lessons, the rope tip already seen
await js(`localStorage.setItem('dive.tally', JSON.stringify({ n: 6, s: 6.4 })); localStorage.setItem('dive.best', JSON.stringify({ x: 1.42, run: 1 })); localStorage.setItem('dive.ropes', 'true'); localStorage.setItem('dive.awards', JSON.stringify(['winner', 'shark']))`);
await send('Page.reload');
for (let i = 0; i < 40 && !(await js(`!document.getElementById('onchain').hidden && document.getElementById('boot').classList.contains('gone')`)); i++) await sleep(250);
await sleep(600);
await send('Page.startScreencast', { format: 'jpeg', quality: 90, maxWidth: Math.round(VW * DPR), maxHeight: Math.round(VH * DPR), everyNthFrame: 1 });
mark('start'); await sleep(desk ? 1500 : 2600);
// connect the wallet
await click(`[...document.querySelectorAll('#wallet button')].find(b => /own wallet/.test(b.textContent))`); mark('walletlist'); await sleep(desk ? 500 : 1600);
await click(`[...document.querySelectorAll('#walletlist button')].find(b => /Your wallet/.test(b.textContent))`); mark('connected'); await sleep(desk ? 900 : 2600);
await click(`document.getElementById('onchain')`); mark('apein');
const did = new Set(); let lastSay = '', lastWait = '', pushOn = false, end = 0, playAt = 0, payout = null;
while (Date.now() - T0 < 300_000) {
  const s = await js(`({ waitsay: document.getElementById('waitsay').textContent, wait: !document.getElementById('wait').hidden, end: !document.getElementById('end').hidden, play: document.getElementById('app').classList.contains('on'),
    clock: +document.getElementById('clock').textContent, say: document.getElementById('say').hidden ? '' : document.getElementById('say').textContent, proof: !document.getElementById('proof').hidden && document.getElementById('proof').innerText,
    pay: document.querySelector('#proof a')?.href, me: [...document.querySelectorAll('.t')].findIndex(t => t.classList.contains('me')), call: !![...document.querySelectorAll('.t .c')].find(b => !b.hidden && !b.disabled), let: document.getElementById('let').innerText.replace(/\\n/g, ' ') })`);
  if (s.wait && s.waitsay !== lastWait) { lastWait = s.waitsay; mark('wait', { say: s.waitsay }); }
  if (s.play && !s.end) {
    const c = s.clock, me = s.me;
    if (!did.has('play') && c && c <= 60) { did.add('play'); mark('play'); playAt = Date.now(); }
    if (!did.has('go') && c && c <= 59) { did.add('go'); mark('go'); }
    if (s.say && s.say !== lastSay) { lastSay = s.say; mark('say', { say: s.say, clock: c }); }
    if (!desk && playAt && Date.now() - playAt > 9000) break;
    const want = c > 54 && c < 58 || (!desk && c > 50);   // short pushes: a long push slips
    if (want !== pushOn) { pushOn = want; await send('Input.dispatchKeyEvent', { type: want ? 'keyDown' : 'keyUp', code: 'Space', key: ' ' }); mark(want ? 'push' : 'release'); }
    if (!did.has('long') && c && c <= 56) { did.add('long'); mark('long', { b: await click(`[...document.querySelectorAll('.t')].map((t, j) => j !== ${me} && t.querySelector('.b')).find(b => b && !b.disabled)`) }); }
    if (!did.has('short') && c && c <= 53) { did.add('short'); mark('short', { b: await click(`[...document.querySelectorAll('.t')].map((t, j) => j !== ${me} && t.querySelector('.s')).filter(b => b && !b.disabled).at(-1)`) }); }
    if (desk && !did.has('plan') && c && c <= 52) { did.add('plan'); mark('plan', { b: await click(`document.querySelectorAll('.t')[${me}].querySelector('.s')`) }); }
    if (desk && !did.has('plan2') && c && c <= 50) { did.add('plan2'); await click(`document.querySelectorAll('.t')[${me}].querySelector('.s')`); }
    if (desk && !did.has('armed') && /Hold to dive/.test(s.let)) { did.add('armed'); mark('armed', { let: s.let }); }
    if (desk && !did.has('dive') && c && c <= 41 && (did.has('armed') || c <= 34)) { did.add('dive'); mark('dive', { let: s.let }); await send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'KeyG', key: 'g' }); await sleep(800); await send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'KeyG', key: 'g' }); }
    if (desk && s.call && !did.has('call') && did.has('dive')) { did.add('call'); mark('call', { b: await click(`[...document.querySelectorAll('.t .c')].find(b => !b.hidden && !b.disabled)`) }); }
    if (!did.has('closed') && c && c <= 15) { did.add('closed'); mark('closed'); }
    if (!did.has('bell') && did.has('play') && s.clock === 0) { did.add('bell'); mark('bell'); }
  }
  if (s.end && !did.has('end')) { did.add('end'); mark('end', await js(`({ head: document.getElementById('endhead').textContent, sub: document.getElementById('endsub').textContent, why: [...document.querySelectorAll('#why li')].map(li => li.innerText.replace(/\\n/g, ' ')) })`)); }
  if (s.proof && /see the transaction/.test(s.proof) && !did.has('proof')) { did.add('proof'); payout = s.pay; mark('proof', { proof: s.proof, pay: s.pay }); end = Date.now(); }
  if (end && Date.now() - end > 2500 && !did.has('share')) { did.add('share'); await click(`document.getElementById('share')`); mark('share'); }
  if (end && Date.now() - end > 5000 && !did.has('scroll')) { did.add('scroll'); mark('scroll'); for (let k = 0; k < 40; k++) { await js(`scrollBy(0, 12)`); await sleep(33); } }
  if (end && Date.now() - end > 9000) break;
  await sleep(150);
}
mark('stop'); await send('Page.stopScreencast'); await sleep(300);
writeFileSync(`${out}/frames.json`, JSON.stringify({ size: [Math.round(VW * DPR), Math.round(VH * DPR)], frames, events, payout }));
console.log(frames.length, 'frames over', ((frames.at(-1).t - frames[0].t)).toFixed(1), 's;', logs.join('\n') || 'no exceptions');
chrome.kill(); process.exit(0);
