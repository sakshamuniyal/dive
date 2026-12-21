// The keeper: serves the game, funds each visitor's throwaway browser key with test tokens, fills empty
// seats with labelled bots, and drives every table from open to payout. Devnet and test tokens only.
//   node keeper.mjs        then open http://localhost:5174
// Build the page first (npm run build at the top) and the rules (npm run wasm here).
//
// Two kinds of table:
//   solo     one person and five bots; the round starts as soon as the person has joined.
//   friends  the person who makes it gets a link (/?t=<id>). Friends who open it take free seats,
//            each paying the entry into the vault as they sit down. The maker presses Start (or all six
//            seats fill, or LOBBY_MAX passes), bots take the empty seats, and the round runs as usual.
import http from 'node:http';
import { Table, host, ENTRY, refund } from './client/driver.mjs';
import { fs, path, HERE, PublicKey, DIVE, TEE, BASE, save, SEATS, base, readTable, sleep, crypto } from './client/lib.mjs';

const PORT = +process.env.PORT || 5174, MAX_TABLES = +process.env.TABLES || 4, LOBBY_MAX = 10 * 60_000, SOLO_WAIT = 120_000;
const files = { '/': [path.join(HERE, '../web/index.html'), 'text/html; charset=utf-8'], '/rules.wasm': [path.join(HERE, 'target/wasm32-unknown-unknown/release/dive_rules_wasm.wasm'), 'application/wasm'] };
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

/** Reads which seats have joined on Solana: the one record that counts, whoever sent the join. */
async function sync(x) { const i = await base.getAccountInfo(x.t.a.table); if (i) x.joined = readTable(i.data).joined; return x.joined; }

async function run(x) {                  // everything after the people have joined
  const t = x.t;
  try {
    await t.toRollup(); await t.seed(); await t.play(); await t.finish();
  } catch (e) { x.error = e.message; log(t.id, 'stopped: ' + e.message); giveBack(x); }
  save(`round-${t.id}.json`, { ...t.report, kind: x.kind, step: t.step, error: x.error });
}
// A table that never finishes gives every entry back once the program allows it.
function giveBack(x) {
  if (!x.joined) return;                 // nobody paid in, so there is nothing to return
  refund(x.t.a, s => log(x.t.id, s)).then(sig => log(x.t.id, 'refunded ' + sig), e => log(x.t.id, 'refund failed: ' + e.message));
}

const info = (x, seat) => ({ id: String(x.t.id), kind: x.kind, seat, pass: x.pass[seat], table: x.t.a.table.toBase58(), pot: x.t.a.pot.toBase58(), sealed: x.t.a.sealed.toBase58(), seats: x.t.a.seats.map(String) });

/** Holds a free seat for `who` and hands back the join for them to sign. */
async function reserve(x, who, name) {
  const t = x.t, free = [...Array(SEATS).keys()].filter(i => !(i in t.people));
  if (!free.length) return { error: 'This table is full' };
  const seat = free[Math.floor(Math.random() * free.length)];
  t.people[seat] = { key: who }; x.names[seat] = clean(name) || 'Player'; x.pass[seat] = token();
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
  hello: () => ({ program: DIVE.toBase58(), tee: TEE, base: BASE, host: host.publicKey.toBase58(), entry: ENTRY, seats: SEATS }),

  // one person and five bots
  async play({ key }) {
    const who = new PublicKey(key);
    if (find(key)) return { busy: 'You already have a table running' };
    if (busy() >= MAX_TABLES) return { busy: 'All tables are busy. Try again in a minute' };
    const seat = Math.floor(Math.random() * SEATS), t = new Table({ people: { [seat]: { key: who } }, say: s => log(t.id, s) });
    const x = { t, kind: 'solo', owner: key, names: { [seat]: 'Player' }, pass: { [seat]: token() }, joined: 0, at: Date.now() }; tables.set(String(t.id), x);
    log(t.id, `new table ${t.a.table.toBase58()} for ${key.slice(0, 6)} in seat ${seat}`);
    await t.open();
    const tx = await t.joinFor(seat);
    setTimeout(() => { if (t.step === 'joining') { x.error = 'nobody joined'; log(t.id, 'abandoned'); giveBack(x); } }, SOLO_WAIT);
    return { ...info(x, seat), tx, bots: t.bots() };
  },

  // a table for friends; `after` links it to the group's last table so its players can follow
  async create({ key, name, after }) {
    const who = new PublicKey(key), old = find(key);
    if (old) return old.kind === 'friends' && !old.started ? { busy: 'You are already at a table', id: String(old.t.id) } : { busy: 'You already have a table running' };
    if (busy() >= MAX_TABLES) return { busy: 'All tables are busy. Try again in a minute' };
    const t = new Table({ say: s => log(t.id, s) }), x = { t, kind: 'friends', owner: key, boss: token(), names: {}, pass: {}, joined: 0, at: Date.now() };
    tables.set(String(t.id), x);
    log(t.id, `new friends table ${t.a.table.toBase58()} by ${key.slice(0, 6)}`);
    await t.open({ fill: false }); t.step = 'lobby';
    const prev = after && getTable(after); if (prev && prev.owner === key && !prev.next) prev.next = String(t.id);
    x.timer = setInterval(() => prune(x).catch(() => {}), 10_000);
    setTimeout(() => begin(x, 'the lobby timed out'), LOBBY_MAX);
    return { ...await reserve(x, who, name), boss: x.boss };
  },

  // a seat at a friends table; asking again with a key that already sits there gives the same seat back
  async seat({ id, key, name }) {
    const x = getTable(id), who = new PublicKey(key);
    if (!x || x.kind !== 'friends' || x.error) return { error: 'This table is gone' };
    const mine = seatOf(x, key);
    if (mine !== undefined) return x.joined >> mine & 1 || x.started ? info(x, mine) : { ...info(x, mine), tx: await x.t.joinFor(mine) };
    if (x.started || x.t.step !== 'lobby') return { error: 'This round has already started' };
    if (find(key)) return { error: 'You are already at another table' };
    return reserve(x, who, name);
  },

  async join({ id, tx }) {
    const x = getTable(id); if (!x || !['joining', 'lobby'].includes(x.t.step) || x.started) return { error: 'No such table waiting' };
    const sig = await x.t.submit(tx);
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
  table({ id }) { const x = getTable(id); return x ? { step: x.t.step, error: x.error, payout: x.t.payoutSig, next: x.next } : { error: 'No such table' }; }
};

// Forget finished tables after an hour; their records are in chain/results.
setInterval(() => { for (const [id, x] of tables) if (done(x) && Date.now() - x.at > 3600_000) tables.delete(id); }, 600_000);

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x'), reply = (code, body, type = 'application/json') => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' }); res.end(type === 'application/json' ? JSON.stringify(body) : body); };
  try {
    if (files[url.pathname]) { const [f, type] = files[url.pathname]; return fs.existsSync(f) ? reply(200, fs.readFileSync(f), type) : reply(404, 'Build it first', 'text/plain'); }
    const name = url.pathname.startsWith('/api/') && url.pathname.slice(5);
    if (!name || !Object.hasOwn(api, name)) return reply(404, { error: 'Not found' });
    let body = Object.fromEntries(url.searchParams);
    if (req.method === 'POST') { let raw = ''; for await (const c of req) { raw += c; if (raw.length > 10_000) return reply(413, { error: 'Too big' }); } body = { ...body, ...JSON.parse(raw || '{}') }; }
    reply(200, await api[name](body));
  } catch (e) { console.error(e.message); reply(500, { error: e.message }); }
}).listen(PORT, () => console.log(`Keeper on http://localhost:${PORT}  (program ${DIVE.toBase58()}, host ${host.publicKey.toBase58()})`));
