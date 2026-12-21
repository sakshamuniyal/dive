// Checks `refund` on devnet: opens a table that never fills, checks an early refund is refused, waits until
// refunds open, and checks every entry came back. Takes a little over 20 minutes.  node client/refund-test.mjs
import { Table, refund, host, ENTRY } from './driver.mjs';
import { base, send, make, save, ledger, readPot, moved, fs, path, KEYS } from './lib.mjs';

const S = JSON.parse(fs.readFileSync(path.join(KEYS, 'setup.json')));
const t = new Table({ people: { 0: {}, 1: {}, 2: {} } });     // three seats left empty, so it never fills
console.log('table', t.report.table);
await t.open();
const early = await send(base, 'solana', 'refund (too soon)', make.payout(t.a, Array(6).fill(t.a.vault), 'refund'), [host], { mayFail: true });
console.log('  an early refund is refused:', !early.ok);
const sig = await refund(t.a);
const pot = readPot((await base.getAccountInfo(t.a.pot)).data);
const d = await moved(sig), back = t.bots().map(i => d?.[S.payees[i]] ?? null);   // each bot's entry, as the refund moved it
const ok = !early.ok && pot.paid && pot.refunded && back.every(x => x === ENTRY);
console.log('  refund', sig, '| pot paid', pot.paid, 'refunded', pot.refunded, '| returned to each bot', back, ok ? 'OK' : 'FAILED');
save(`refund-${t.id}.json`, { table: t.report.table, earlyRefused: !early.ok, refund: sig, back, ok, ledger });
process.exit(ok ? 0 : 1);
