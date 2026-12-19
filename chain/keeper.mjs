// The keeper: serves the game, funds each visitor's throwaway browser key with test tokens, fills the
// other seats with labelled bots, and drives every table from open to payout. Devnet and test tokens only.
//   node keeper.mjs        then open http://localhost:5174
// Build the page first (npm run build at the top) and the rules (npm run wasm here).
import http from 'node:http';
import { Table, host, ENTRY, refund } from './client/driver.mjs';
import { fs, path, HERE, PublicKey, DIVE, TEE, BASE, save, SEATS } from './client/lib.mjs';

const PORT = +process.env.PORT || 5174, MAX_TABLES = 3;
const files = { '/': [path.join(HERE, '../web/index.html'), 'text/html; charset=utf-8'], '/rules.wasm': [path.join(HERE, 'target/wasm32-unknown-unknown/release/dive_rules_wasm.wasm'), 'application/wasm'] };
const tables = new Map();                // id -> { t, seat, key, error }
const busy = () => [...tables.values()].filter(x => !x.error && !['paid', 'unpaid'].includes(x.t.step)).length;
const log = (id, s) => console.log(`[${String(id).slice(-6)}] ${s}`);

async function run(x) {                  // everything after the person has joined
  const t = x.t;
  try {
    await t.toRollup(); await t.seed(); await t.play(); await t.finish();
  } catch (e) { x.error = e.message; log(t.id, 'stopped: ' + e.message); giveBack(x); }
  save(`round-${t.id}.json`, { ...t.report, step: t.step, error: x.error });
}
// A table that never finishes gives every entry back once the program allows it.
function giveBack(x) { refund(x.t.a, s => log(x.t.id, s)).then(sig => log(x.t.id, 'refunded ' + sig), e => log(x.t.id, 'refund failed: ' + e.message)); }

const api = {
  hello: () => ({ program: DIVE.toBase58(), tee: TEE, base: BASE, host: host.publicKey.toBase58(), entry: ENTRY, seats: SEATS }),
  async play({ key }) {
    const who = new PublicKey(key);
    for (const x of tables.values()) if (x.key === key && !x.error && !['paid', 'unpaid'].includes(x.t.step)) return { busy: 'You already have a table running' };
    if (busy() >= MAX_TABLES) return { busy: 'All tables are busy. Try again in a minute' };
    const seat = Math.floor(Math.random() * SEATS), t = new Table({ people: { [seat]: { key: who } }, say: s => log(t.id, s) });
    const x = { t, seat, key }; tables.set(String(t.id), x);
    log(t.id, `new table ${t.a.table.toBase58()} for ${key.slice(0, 6)} in seat ${seat}`);
    await t.open();
    const tx = await t.joinFor(seat);
    setTimeout(() => { if (t.step === 'joining') { x.error = 'nobody joined'; log(t.id, 'abandoned'); giveBack(x); } }, 120_000);
    return { id: String(t.id), seat, tx, table: t.a.table.toBase58(), pot: t.a.pot.toBase58(), sealed: t.a.sealed.toBase58(), seats: t.a.seats.map(String), bots: t.bots() };
  },
  async join({ id, tx }) {
    const x = tables.get(String(id)); if (!x || x.t.step !== 'joining') return { error: 'No such table waiting' };
    const sig = await x.t.submit(tx);
    log(id, 'person joined ' + sig);
    run(x);
    return { ok: true, sig };
  },
  salted({ id }) { const x = tables.get(String(id)); if (x) x.t.salted.add(x.seat); return { ok: !!x }; },
  table({ id }) { const x = tables.get(String(id)); return x ? { step: x.t.step, error: x.error, payout: x.t.payoutSig, report: x.t.step === 'paid' ? x.t.report : undefined } : { error: 'No such table' }; }
};

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x'), reply = (code, body, type = 'application/json') => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' }); res.end(type === 'application/json' ? JSON.stringify(body) : body); };
  try {
    if (files[url.pathname]) { const [f, type] = files[url.pathname]; return fs.existsSync(f) ? reply(200, fs.readFileSync(f), type) : reply(404, 'Build it first', 'text/plain'); }
    const name = url.pathname.startsWith('/api/') && url.pathname.slice(5);
    if (!name || !api[name]) return reply(404, { error: 'Not found' });
    let body = Object.fromEntries(url.searchParams);
    if (req.method === 'POST') { let raw = ''; for await (const c of req) { raw += c; if (raw.length > 10_000) return reply(413, { error: 'Too big' }); } body = { ...body, ...JSON.parse(raw || '{}') }; }
    reply(200, await api[name](body));
  } catch (e) { console.error(e); reply(500, { error: e.message }); }
}).listen(PORT, () => console.log(`Keeper on http://localhost:${PORT}  (program ${DIVE.toBase58()}, host ${host.publicKey.toBase58()})`));
