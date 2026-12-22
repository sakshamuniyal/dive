// The keeper: serves the game, funds each visitor's browser key (or their own wallet) with test tokens, fills empty
// seats with labelled bots, and drives every table from open to payout. Devnet and test tokens only.
//   node keeper.mjs        then open http://localhost:5174
// Build the page first (npm run build at the top) and the rules (npm run wasm here).
// On a public server (see docs/hosting.md): DIVE_HOST=keeper with its own keys (client/server-keys.mjs), and
// TRUST_PROXY=1 behind the host's https proxy so the per-visitor limits see real addresses.
//
// Two kinds of table:
//   solo     one person and five bots; the round starts as soon as the person has joined.
//   friends  the person who makes it gets a link (/?t=<id>). Friends who open it take free seats,
//            each paying the entry into the vault as they sit down. The maker presses Start (or all six
//            seats fill, or LOBBY_MAX passes), bots take the empty seats, and the round runs as usual.
import http from 'node:http';
import { Table, host, ENTRY, refund, mint } from './client/driver.mjs';
import { fs, path, HERE, PublicKey, DIVE, TEE, BASE, save, SEATS, base, readTable, readPot, addresses, sleep, crypto } from './client/lib.mjs';

const PORT = +process.env.PORT || 5174, MAX_TABLES = +process.env.TABLES || 4, LOBBY_MAX = 10 * 60_000, SOLO_WAIT = 120_000;
// Every table and every new seat costs the host a little test SOL, so each address gets PER_IP of those an
// hour and at most 2 live tables, and new tables wait while the host is below LOW_SOL.
const PER_IP = +process.env.PER_IP || 30, LOW_SOL = 0.2e9;
// Render's free plan stops a service after 15 minutes with no visits from outside, and the next visitor waits about a
// minute. So a keeper with a public address visits itself through it every 9 minutes, which counts as a visit: Render
// sets RENDER_EXTERNAL_URL, or set KEEP_AWAKE to the address on another host (KEEP_AWAKE=0 turns it off).
// It stops at KEEP_AWAKE_UNTIL (by default 29 Dec 2026, 15:00 IST, a week after it was turned on), and after that
// the free plan sleeps as usual. A fixed time, so a redeploy doesn't start the week again. A whole week takes 168 of
// the 750 free hours a Render workspace gets in a month.
const AWAKE = process.env.KEEP_AWAKE === '0' ? null : process.env.KEEP_AWAKE || process.env.RENDER_EXTERNAL_URL || null;
const AWAKE_UNTIL = Date.parse(process.env.KEEP_AWAKE_UNTIL || '2026-12-29T15:00:00+05:30');
const awake = () => !!AWAKE && Date.now() < AWAKE_UNTIL;
const files = { '/': [path.join(HERE, '../web/index.html'), 'text/html; charset=utf-8'], '/rules.wasm': [path.join(HERE, 'target/wasm32-unknown-unknown/release/dive_rules_wasm.wasm'), 'application/wasm'],
  '/demo.mp4': [path.join(HERE, '../docs/media/dive-demo.mp4'), 'video/mp4'],
  '/icon.png': [path.join(HERE, '../docs/media/dive-token.png'), 'image/png'], '/favicon.ico': [path.join(HERE, '../docs/media/dive-token.png'), 'image/png'] };
// id -> { t: Table, kind, owner, boss, names: {seat: name}, pass: {seat: token}, joined (bitmask on Solana), started, next, error, at }
const tables = new Map();
const done = x => x.error || ['paid', 'unpaid'].includes(x.t.step);
const busy = () => [...tables.values()].filter(x => !done(x)).length;
const log = (id, s) => console.log(`[${String(id).slice(-6)}] ${s}`);
const token = () => crypto.randomBytes(12).toString('hex');
const clean = s => String(s ?? '').replace(/[\u0000-\u001f\u007f-\u009f<>]/g, '').trim().slice(0, 10);
const seatOf = (x, key) => Object.keys(x.t.people).map(Number).find(i => x.t.people[i].key.toBase58() === key);
const find = key => [...tables.values()].find(x => !done(x) && seatOf(x, key) !== undefined);
const getTable = id => tables.get(String(id));
/** A person's own wallet, if they connected one: it pays the entry and receives the payout. */
const walletOf = w => {
  if (!w) return null;
  const pk = new PublicKey(String(w));
  if (!PublicKey.isOnCurve(pk.toBytes())) throw new Error('That wallet address cannot hold tokens');
  return pk;
};
const walletIn = (x, seat) => x.t.people[seat]?.wallet?.toBase58() ?? null;

const spent = new Map();                 // address -> times of its costly calls in the last hour
function allow(ip) {
  const now = Date.now(), list = (spent.get(ip) || []).filter(t => now - t < 3600_000);
  if (list.length >= PER_IP) return false;
  list.push(now); spent.set(ip, list); return true;
}
const live = ip => [...tables.values()].filter(x => !done(x) && x.ip === ip).length;
let sol = { at: 0, have: Infinity, asked: 0 };
/** False while the host is low on test SOL; then it asks the devnet faucet, at most every 15 minutes. */
async function funded() {
  if (Date.now() - sol.at > 30_000) sol = { ...sol, at: Date.now(), have: await base.getBalance(host.publicKey) };
  if (sol.have >= LOW_SOL) return true;
  if (Date.now() - sol.asked > 15 * 60_000) {
    sol.asked = Date.now(); console.log(`host has ${sol.have / 1e9} SOL; asking the faucet`);
    base.requestAirdrop(host.publicKey, 1e9).then(() => { sol.at = 0; }, e => console.log('faucet refused: ' + e.message.slice(0, 80)));
  }
  return false;
}
/** Why a new table can't open now, or nothing. */
async function refuse(ip) {
  if (stopping) return 'The game is restarting. Try again in a minute';
  if (busy() >= MAX_TABLES) return 'All tables are busy. Try again in a minute';
  if (live(ip) >= 2) return 'You already have two tables running';
  if (!await funded()) return 'The game is out of test SOL for a moment. Try again in a few minutes';
  if (!allow(ip)) return 'That is a lot of tables for one hour. Try again later';
}

/** Reads which seats have joined on Solana: the one record that counts, whoever sent the join. */
async function sync(x) { const i = await base.getAccountInfo(x.t.a.table); if (i) x.joined = readTable(i.data).joined; return x.joined; }

async function run(x) {                  // everything after the people have joined
  const t = x.t; x.running = true;
  try {
    await t.toRollup(); await t.seed(); await t.play(); await t.finish();
  } catch (e) { x.error = e.message; log(t.id, 'stopped: ' + e.message); giveBack(x); }
  save(`round-${t.id}.json`, { ...t.report, kind: x.kind, step: t.step, error: x.error });
}
// A table that never finishes gives every entry back once the program allows it.
function giveBack(x) {
  if (!x.joined) return;                 // nobody paid in, so there is nothing to return
  refund(x.t.a, s => log(x.t.id, s)).then(sig => { log(x.t.id, 'refunded ' + sig); save(`round-${x.t.id}.json`, { ...x.t.report, kind: x.kind, step: x.t.step, error: x.error, refund: sig }); }, e => log(x.t.id, 'refund failed: ' + e.message));
}

// Tables this host opened that an earlier run of the keeper left unfinished: a restart or a redeploy drops the
// timers that would have refunded them. Each one found gets its refund once the program allows it. A table that
// was on the rollup when the keeper stopped is not found here: the delegation program owns it until it commits.
const TABLE_BYTES = 5160, swept = new Set();
async function sweep() {
  const list = await base.getProgramAccounts(DIVE, { filters: [{ dataSize: TABLE_BYTES }, { memcmp: { offset: 32, bytes: host.publicKey.toBase58() } }] });
  const found = list.map(x => readTable(x.account.data)).filter(t => t.joined && !tables.has(String(t.id)) && !swept.has(t.id));
  if (!found.length) return;
  const pots = await base.getMultipleAccountsInfo(found.map(t => addresses(host.publicKey, t.id).pot));
  found.forEach((t, k) => {
    if (!pots[k] || readPot(pots[k].data).paid) return;
    const a = addresses(host.publicKey, t.id), people = [...Array(SEATS).keys()].filter(i => t.joined >> i & 1 && !(t.bots >> i & 1));
    swept.add(t.id); log(t.id, 'left unfinished by an earlier run of the keeper; refunding it');
    refund(a, s => log(t.id, s)).then(sig => {
      log(t.id, 'refunded ' + sig);
      save(`round-${t.id}.json`, { at: new Date(t.opened * 1000).toISOString(), program: DIVE.toBase58(), id: t.id, table: a.table.toBase58(), pot: a.pot.toBase58(), entry: t.entry, people, kind: 'unfinished', error: 'the keeper restarted', refund: sig });
    }, e => { swept.delete(t.id); log(t.id, 'refund failed: ' + e.message); });
  });
}

const info = (x, seat) => ({ id: String(x.t.id), kind: x.kind, seat, pass: x.pass[seat], table: x.t.a.table.toBase58(), pot: x.t.a.pot.toBase58(), sealed: x.t.a.sealed.toBase58(), seats: x.t.a.seats.map(String), wallet: walletIn(x, seat) });

/** Holds a free seat for `who` and hands back the join for them to sign. */
async function reserve(x, who, name, wallet) {
  const t = x.t, free = [...Array(SEATS).keys()].filter(i => !(i in t.people));
  if (!free.length) return { error: 'This table is full' };
  const seat = free[Math.floor(Math.random() * free.length)];
  t.people[seat] = { key: who, wallet }; x.names[seat] = clean(name) || 'Player'; x.pass[seat] = token();
  try { return { ...info(x, seat), tx: await t.joinFor(seat) }; }
  catch (e) { delete t.people[seat]; delete x.names[seat]; delete x.pass[seat]; throw e; }
}

/** Frees seats whose join can no longer land (its blockhash expired before anyone sent it).
 *  Returns how many seats are still waiting for a join that might land. */
async function prune(x) {
  const t = x.t, waiting = () => Object.keys(t.people).map(Number).filter(i => !(x.joined >> i & 1));
  await sync(x);
  if (!waiting().length) return 0;
  const h = await base.getBlockHeight();
  for (const i of waiting()) if (h > t.people[i].lastValid) { log(t.id, `seat ${i} never joined; free again`); delete t.people[i]; delete x.names[i]; delete x.pass[i]; }
  return waiting().length;
}

/** A friends table starts: settle the seats still joining, let bots take the rest, play. */
async function begin(x, why) {
  if (x.started || x.error) return; x.started = true; clearInterval(x.timer);
  const t = x.t; t.step = 'filling'; log(t.id, 'starting: ' + why);
  try {
    for (let k = 0; await prune(x); k++) { if (k > 150) throw new Error('a join never settled'); await sleep(1000); }
    if (!x.joined) { x.error = 'nobody joined'; log(t.id, 'nobody joined; dropped'); return; }
    await t.fill();
  } catch (e) { x.error = e.message; log(t.id, 'stopped: ' + e.message); giveBack(x); return; }
  run(x);
}

const api = {
  hello: () => ({ program: DIVE.toBase58(), tee: TEE, base: BASE, host: host.publicKey.toBase58(), mint: mint.toBase58(), entry: ENTRY, seats: SEATS, awake: awake() }),

  // one person and five bots
  async play({ key, wallet }, ip) {
    const who = new PublicKey(key), own = walletOf(wallet);
    let old = find(key);
    // the first ask is still opening its table (a double press, or a reload while it opened): wait for it
    for (let k = 0; old && ['new', 'opening'].includes(old.t.step) && !done(old) && k < 60; k++) await sleep(1000);
    if (old && done(old)) old = null;
    if (old) {
      const mine = seatOf(old, key);
      // already paid in (the page reloaded, or the tab was closed): back into that round, wherever it is
      if (await sync(old) >> mine & 1) return { ...info(old, mine), bots: old.t.bots(), resume: true };
      if (old.kind === 'friends' && !old.started) return { busy: 'You are already at a table', id: String(old.t.id) };
      if (old.kind !== 'solo' || old.t.step !== 'joining') return { busy: 'You already have a table running. It refunds every entry if it can’t finish' };
      // a solo table whose join never landed (the wallet was slow, or the page reloaded): a fresh join for it
      if (!allow(ip)) return { busy: 'That is a lot of tries for one hour. Try again later' };
      old.t.people[mine].wallet = own;
      return { ...info(old, mine), tx: await old.t.joinFor(mine), bots: old.t.bots() };
    }
    const no = await refuse(ip); if (no) return { busy: no };
    const seat = Math.floor(Math.random() * SEATS), t = new Table({ people: { [seat]: { key: who, wallet: own } }, say: s => log(t.id, s) });
    const x = { t, kind: 'solo', ip, owner: key, names: { [seat]: 'Player' }, pass: { [seat]: token() }, joined: 0, at: Date.now() }; tables.set(String(t.id), x);
    log(t.id, `new table ${t.a.table.toBase58()} for ${key.slice(0, 6)} in seat ${seat}${own ? ', own wallet' : ''}`);
    await t.open();
    const tx = await t.joinFor(seat);
    setTimeout(() => { if (t.step === 'joining') { x.error = 'nobody joined'; log(t.id, 'abandoned'); sync(x).then(() => giveBack(x), () => {}); } }, SOLO_WAIT);   // the bots paid in
    return { ...info(x, seat), tx, bots: t.bots() };
  },

  // a table for friends; `after` links it to the group's last table so its players can follow
  async create({ key, name, after, wallet }, ip) {
    const who = new PublicKey(key), own = walletOf(wallet), old = find(key);
    if (old) {
      const mine = seatOf(old, key);
      if (old.kind === 'friends' && !old.started) return { busy: 'You are already at a table', id: String(old.t.id) };
      if (await sync(old) >> mine & 1) return { ...info(old, mine), resume: true };
      return { busy: 'You already have a table running. It refunds every entry if it can’t finish' };
    }
    const no = await refuse(ip); if (no) return { busy: no };
    const t = new Table({ say: s => log(t.id, s) }), x = { t, kind: 'friends', ip, owner: key, boss: token(), names: {}, pass: {}, joined: 0, at: Date.now() };
    tables.set(String(t.id), x);
    log(t.id, `new friends table ${t.a.table.toBase58()} by ${key.slice(0, 6)}`);
    await t.open({ fill: false }); t.step = 'lobby';
    const prev = after && getTable(after); if (prev && prev.owner === key && !prev.next) prev.next = String(t.id);
    x.timer = setInterval(() => prune(x).catch(() => {}), 10_000);
    setTimeout(() => begin(x, 'the lobby timed out'), LOBBY_MAX);
    return { ...await reserve(x, who, name, own), boss: x.boss };
  },

  // a seat at a friends table; asking again with a key that already sits there gives the same seat back
  async seat({ id, key, name, wallet }, ip) {
    const x = getTable(id), who = new PublicKey(key), own = walletOf(wallet);
    if (!x || x.kind !== 'friends' || x.error) return { error: 'This table is gone' };
    if (stopping) return { error: 'The game is restarting. Try again in a minute' };
    const mine = seatOf(x, key);
    if (mine !== undefined) {
      if (x.joined >> mine & 1 || x.started) return info(x, mine);
      if (!allow(ip)) return { error: 'That is a lot of tries for one hour. Try again later' };
      x.t.people[mine].wallet = own; return { ...info(x, mine), tx: await x.t.joinFor(mine) };
    }
    if (x.started || x.t.step !== 'lobby') return { error: 'This round has already started' };
    if (find(key)) return { error: 'You are already at another table' };
    if (!allow(ip)) return { error: 'That is a lot of seats for one hour. Try again later' };
    return reserve(x, who, name, own);
  },

  async join({ id, tx }) {
    const x = getTable(id); if (!x || !['joining', 'lobby'].includes(x.t.step) || x.started) return { error: 'No such table waiting' };
    let sig;
    try { sig = await x.t.submit(tx); }
    catch (e) { if (!/already been processed/i.test(e.message)) throw e; sig = 'sent before'; }   // the page asked twice
    await sync(x);
    log(id, 'person joined ' + sig);
    const people = Object.keys(x.t.people).map(Number), all = people.every(i => x.joined >> i & 1);
    if (x.kind === 'solo') { if (!all) return { error: 'That join was for another table' }; if (!x.running) { x.running = true; run(x); } }
    else if (people.length === SEATS && all) begin(x, 'every seat is taken');
    return { ok: true, sig };
  },

  lobby({ id, key }) {
    const x = getTable(id); if (!x) return { error: 'This table is gone' };
    const t = x.t, owner = seatOf(x, x.owner);
    return {
      kind: x.kind, step: t.step, error: x.error, started: !!x.started, next: x.next, you: key ? seatOf(x, key) ?? null : null, owner: owner ?? null,
      closes: x.kind === 'friends' && !x.started ? Math.max(0, x.at + LOBBY_MAX - Date.now()) : null,
      seats: Array.from({ length: SEATS }, (_, i) => i in t.people ? { name: x.names[i], joined: !!(x.joined >> i & 1) } : null)
    };
  },
  go({ id, boss }) {
    const x = getTable(id);
    if (!x || x.kind !== 'friends' || !boss || x.boss !== boss) return { error: 'Only the person who made the table can start it' };
    if (!x.joined) return { error: 'Join the table first' };
    begin(x, 'its maker pressed Start'); return { ok: true };
  },
  rename({ id, seat, pass, name }) {
    const x = getTable(id); if (!x || !pass || x.pass[seat] !== pass) return { error: 'Not your seat' };
    x.names[seat] = clean(name) || 'Player'; return { ok: true };
  },
  salted({ id, seat, pass }) { const x = getTable(id); if (!x || !pass || x.pass[seat] !== pass) return { ok: false }; x.t.salted.add(+seat); return { ok: true }; },
  async table({ id }) {
    const x = getTable(id); if (x) return { step: x.t.step, error: x.error, payout: x.t.payoutSig, next: x.next };
    // a table from before a restart: ask Solana. Its pot is paid once payout (or refund) has run.
    if (!/^\d{1,16}$/.test(String(id))) return { error: 'No such table' };
    const a = addresses(host.publicKey, Number(id)), p = await base.getAccountInfo(a.pot);
    if (!p) return { error: 'No such table' };
    if (!readPot(p.data).paid) return { step: 'elsewhere' };
    const [last] = await base.getSignaturesForAddress(a.pot, { limit: 1 });
    return { step: 'paid', payout: last?.signature };
  }
};

// Forget finished tables after an hour; their records are in chain/results.
setInterval(() => {
  for (const [id, x] of tables) if (done(x) && Date.now() - x.at > 3600_000) tables.delete(id);
  for (const [ip, list] of spent) if (list.every(t => Date.now() - t > 3600_000)) spent.delete(ip);
  for (const [id, c] of cards) if (Date.now() - c.at > 7 * 86400_000) cards.delete(id);
  for (const [ip, list] of cardsBy) if (list.every(t => Date.now() - t > 3600_000)) cardsBy.delete(ip);
}, 600_000);

// Behind a host's proxy the visitor's address is in a header the proxy sets; otherwise it is the socket's.
// The first X-Forwarded-For entry is the visitor on hosts with more than one proxy (Render sits behind Cloudflare).
// A visitor can fake it, which only lets them dodge their own limit: MAX_TABLES and the low-SOL pause still hold.
const addressOf = req => {
  const h = req.headers, via = process.env.TRUST_PROXY && (h['fly-client-ip'] || h['cf-connecting-ip'] || h['true-client-ip'] || h['x-real-ip'] || String(h['x-forwarded-for'] || '').split(',')[0]);
  return String(via || req.socket.remoteAddress).trim();
};

// PnL cards to share. X attaches no picture from a link, but it shows the picture of the page a link points to,
// so each shared card gets a page of its own, /c/<id>, whose preview is the card. People who open it go on to the game.
// Cards live in memory for a week or until the keeper restarts; X keeps its own copy once it has shown one.
const cards = new Map(), cardsBy = new Map(), CARDS_MAX = 300, CARDS_PER_IP = 20, POSTER = 'https://raw.githubusercontent.com/sakshamuniyal/dive/main/docs/media/dive-poster.jpg';
const cardLink = (req, id) => { const h = req.headers, proto = String(h['x-forwarded-proto'] || '').split(',')[0].trim();
  return `${/^https?$/.test(proto) ? proto : 'http'}://${String(h.host || 'localhost').replace(/[^\w.:-]/g, '')}/c/${id}`; };
const esc = t => String(t).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const ABOUT = 'Six climbers, one cliff, 60 seconds. Every climber is a stock and you can short yourself. Free on Solana devnet with MagicBlock.';
const cardPage = (link, img, title) => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><meta name="description" content="${ABOUT}">
<meta property="og:type" content="website"><meta property="og:site_name" content="Dive"><meta property="og:url" content="${link}">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${ABOUT}">
<meta property="og:image" content="${img}"><meta property="og:image:type" content="image/png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="${esc(title)}">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${esc(title)}"><meta name="twitter:description" content="${ABOUT}"><meta name="twitter:image" content="${img}"><meta name="twitter:image:alt" content="${esc(title)}">
<link rel="icon" href="/icon.png">
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#062b30;color:#f0fbf7;font:17px/1.45 system-ui,sans-serif;text-align:center}
main{padding:20px;max-width:760px}img{width:100%;height:auto;border-radius:14px;box-shadow:0 12px 40px #0009}
a{display:inline-block;margin:20px 0 10px;padding:14px 34px;border-radius:12px;background:#ffd23f;color:#062b30;font-weight:800;font-size:20px;text-decoration:none}p{color:#a9d0cc;margin:4px 0}</style></head>
<body><main><img src="${img}" alt="${esc(title)}" width="1200" height="630"><br><a href="/">Play Dive</a><p>${ABOUT}</p></main></body></html>`;
/** Keeps an uploaded card if it is a 1200 × 630 PNG, and answers its link. */
async function takeCard(req, url, reply) {
  const ip = addressOf(req), mine = (cardsBy.get(ip) || []).filter(t => Date.now() - t < 3600_000);
  if (mine.length >= CARDS_PER_IP) return reply(429, { error: 'Too many cards this hour' });
  const parts = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > 1_000_000) return reply(413, { error: 'Too big' }); parts.push(c); }
  const png = Buffer.concat(parts);
  if (png.length < 24 || png.readUInt32BE(0) !== 0x89504e47 || png.toString('latin1', 12, 16) !== 'IHDR' || png.readUInt32BE(16) !== 1200 || png.readUInt32BE(20) !== 630) return reply(400, { error: 'That is not a PnL card' });
  const id = crypto.randomBytes(8).toString('hex');
  cards.set(id, { png, at: Date.now(), title: String(url.searchParams.get('title') || '').replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim().slice(0, 80), seen: [] }); mine.push(Date.now()); cardsBy.set(ip, mine);
  while (cards.size > CARDS_MAX) cards.delete(cards.keys().next().value);
  reply(200, { url: cardLink(req, id) });
}

// A host stopping the keeper (a redeploy) sends SIGTERM. The keeper opens no more tables, finishes the requests
// it is answering and, for up to 25 seconds, the rounds it is running. Whatever is left is not lost: payout and
// refund are permissionless, and the next run's sweep refunds tables that never got going.
let stopping = false, inflight = 0;
process.on('SIGTERM', async () => {
  if (stopping) return; stopping = true; console.log('stopping: no new tables; finishing what is in flight');
  server.close(); server.closeIdleConnections?.();
  for (const end = Date.now() + 25_000; Date.now() < end && (inflight || [...tables.values()].some(x => x.running && !done(x))); ) await sleep(500);
  process.exit(0);
});

const server = http.createServer(async (req, res) => {
  inflight++; res.on('close', () => inflight--);
  const url = new URL(req.url, 'http://x'), reply = (code, body, type = 'application/json') => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' }); res.end(type === 'application/json' ? JSON.stringify(body) : body); };
  try {
    if (files[url.pathname]) {
      const [f, type] = files[url.pathname]; if (!fs.existsSync(f)) return reply(404, 'Build it first', 'text/plain');
      const body = fs.readFileSync(f), m = type === 'video/mp4' && /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
      if (type !== 'video/mp4') return reply(200, body, type);
      // the video plays in any browser and can be scrubbed: answer byte ranges
      const a = m ? (m[1] ? +m[1] : body.length - +m[2]) : 0, b = m && m[1] && m[2] ? Math.min(+m[2], body.length - 1) : body.length - 1;
      if (a < 0 || a > b) { res.writeHead(416, { 'content-range': `bytes */${body.length}` }); return res.end(); }
      res.writeHead(m ? 206 : 200, { 'content-type': type, 'accept-ranges': 'bytes', 'cache-control': 'public, max-age=3600', 'content-length': b - a + 1, ...(m && { 'content-range': `bytes ${a}-${b}/${body.length}` }) });
      return res.end(body.subarray(a, b + 1));
    }
    if (url.pathname === '/robots.txt') return reply(200, 'User-agent: *\nAllow: /\n', 'text/plain');
    if (url.pathname === '/card' && req.method === 'POST') return await takeCard(req, url, reply);
    // a card's page, its picture, and who has fetched them (browser or crawler names only, to see whether X came)
    const cm = /^\/c\/([0-9a-f]{16})(\.png|\.seen)?$/.exec(url.pathname);
    if (cm) {
      const card = cards.get(cm[1]), link = cardLink(req, cm[1]);
      if (cm[2] === '.seen') return card ? reply(200, card.seen) : reply(404, { error: 'That card has gone' });
      if (card && card.seen.length < 40) card.seen.push([new Date().toISOString().slice(11, 19), cm[2] ? 'picture' : 'page', req.method, String(req.headers['user-agent'] || '').slice(0, 90)]);
      if (!cm[2]) { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=300' }); return res.end(cardPage(link, card ? link + '.png' : POSTER, card?.title || 'Dive · long, short, or rug yourself')); }
      if (!card) return reply(404, 'That card has gone', 'text/plain');
      res.writeHead(200, { 'content-type': 'image/png', 'content-length': card.png.length, 'cache-control': 'public, max-age=604800' }); return res.end(card.png);
    }
    const name = url.pathname.startsWith('/api/') && url.pathname.slice(5);
    if (!name || !Object.hasOwn(api, name)) return reply(404, { error: 'Not found' });
    let body = Object.fromEntries(url.searchParams);
    if (req.method === 'POST') { let raw = ''; for await (const c of req) { raw += c; if (raw.length > 10_000) return reply(413, { error: 'Too big' }); } body = { ...body, ...JSON.parse(raw || '{}') }; }
    reply(200, await api[name](body, addressOf(req)));
  } catch (e) { const why = e.message || e.name || 'Something went wrong'; console.error(why); reply(500, { error: why }); }
}).listen(PORT, () => console.log(`Keeper on http://localhost:${PORT}  (program ${DIVE.toBase58()}, host ${host.publicKey.toBase58()})`));
const sweeping = () => sweep().catch(e => console.log('sweep: ' + (e.message || e.name)));
setTimeout(sweeping, 5000); setInterval(sweeping, 10 * 60_000);
if (awake()) {
  console.log(`keeping awake until ${new Date(AWAKE_UNTIL).toISOString()}: a visit to ${AWAKE} every 9 minutes`);
  const visits = setInterval(() => {
    if (!awake()) { clearInterval(visits); return console.log('keeping awake: the week is over, so the free plan may sleep again'); }
    if (!stopping) fetch(new URL('/api/hello', AWAKE), { headers: { 'user-agent': 'dive-keep-awake' }, signal: AbortSignal.timeout(30_000) })
      .then(r => r.ok || console.log('keep awake: ' + r.status), e => console.log('keep awake: ' + (e.message || e.name)));
  }, 9 * 60_000);
}
