// Checks `refund` on devnet: opens a table that never fills, checks an early refund is refused, waits until
// refunds open, and checks every entry came back. Takes a little over 20 minutes.  node client/refund-test.mjs
import { Table, refund, host } from './driver.mjs';
import { base, send, make, save, ledger, readPot, fs, path, KEYS, PublicKey } from './lib.mjs';
import { getAccount } from '@solana/spl-token';

const S = JSON.parse(fs.readFileSync(path.join(KEYS, 'setup.json'))), atas = S.payees.map(x => new PublicKey(x));
const t = new Table({ people: { 0: {}, 1: {}, 2: {} } });     // three seats left empty, so it never fills
console.log('table', t.report.table);
await t.open();
const early = await send(base, 'solana', 'refund (too soon)', make.payout(t.a, Array(6).fill(t.a.vault), 'refund'), [host], { mayFail: true });
console.log('  an early refund is refused:', !early.ok);
const sig = await refund(t.a);
const pot = readPot((await base.getAccountInfo(t.a.pot)).data);
const back = await Promise.all(t.bots().map(i => getAccount(base, atas[i]).then(x => Number(x.amount) - t.before[i])));
const ok = !early.ok && pot.paid && pot.refunded && back.every(x => x === 0);
console.log('  refund', sig, '| pot paid', pot.paid, 'refunded', pot.refunded, '| change per bot after refund', back, ok ? 'OK' : 'FAILED');
save(`refund-${t.id}.json`, { table: t.report.table, earlyRefused: !early.ok, refund: sig, back, ok, ledger });
process.exit(ok ? 0 : 1);
