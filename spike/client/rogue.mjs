// Negative control: a wallet that is not this table's Hydra crank tries to send `tick`.
// Opens a throwaway playing table, then fires a rogue tick from the observer and the deployer.
import { base, key, players, fs, path, KEYS, PublicKey, addresses, make, send, rollup, sleep, DIVE, ix, w, r, crypto } from './lib.mjs';

const host = key('deployer'), P = players();
const S = JSON.parse(fs.readFileSync(path.join(KEYS, 'setup.json')));
const mint = new PublicKey(S.mint), source = new PublicKey(S.source), payees = S.payees.map(x => new PublicKey(x));
const id = Math.floor(Date.now() / 1000), a = addresses(host.publicKey, id), entry = 10_000_000;
const er = await rollup(host), pc = await Promise.all(P.map(rollup));
const table = async () => { const i = await er.getAccountInfo(a.table); return i && i.owner.equals(DIVE); };

console.log('table', a.table.toBase58());
await send(base, 'solana', 'open', make.open(a, host.publicKey, mint, source, entry, 0, P.map(p => p.publicKey), payees), [host]);
await send(base, 'solana', 'delegate', make.delegate(a, host.publicKey), [host]);
for (let i = 0; i < 60; i++) { if (await table()) break; await sleep(500); }
await send(er, 'rollup', 'seal', make.hide(a, host.publicKey, 'seal', a.sealed), [host]);
for (let i = 0; i < 6; i++) await send(er, 'rollup', 'seat ' + i, make.hide(a, host.publicKey, 'seat', a.seats[i], [i]), [host]);
for (let i = 0; i < 6; i++) await send(pc[i], 'rollup', 'salt ' + i, make.salt(a, P[i].publicKey, i, crypto.randomBytes(32)), [P[i]]);
await send(er, 'rollup', 'roll', make.roll(a, host.publicKey, 0, crypto.randomBytes(32)), [host]);
let began; for (let i = 0; i < 40; i++) { await sleep(300); began = await send(er, 'rollup', 'start', make.start(a, host.publicKey, 25, 400, 200000), [host], { mayFail: true, quiet: true }); if (began.ok) break; }
console.log('crank started:', began.ok, began.sig);

// The real crank is now ticking. Fire a rogue tick from two wallets that are not the crank.
const rogueTick = caller => ix(DIVE, 'tick', [w(a.table), w(a.sealed), ...a.seats.map(s => w(s)), r(caller.publicKey, true)]);
for (const who of ['observer', 'deployer']) {
  const k = key(who);
  const row = await send(er, 'rollup', `rogue tick by ${who}`, rogueTick(k), [k], { mayFail: true });
  console.log(`rogue tick by ${who}:`, row.ok ? 'ACCEPTED (!!)' : 'rejected', '-', row.err || '', (row.logs || []).slice(-2).join(' | '));
}
process.exit(0);
