// Calls the permissionless payout on Solana by hand, from any wallet.
// node client/pay.mjs id=<round id> who=observer|deployer|player0 ...
import { base, key, addresses, make, send, fs, path, KEYS, PublicKey } from './lib.mjs';

const opt = Object.fromEntries(process.argv.slice(2).map(a => a.split('=')));
const host = key('deployer');
const caller = key(opt.who || 'observer');
const a = addresses(host.publicKey, +opt.id);
const S = JSON.parse(fs.readFileSync(path.join(KEYS, 'setup.json')));
const payees = S.payees.map(x => new PublicKey(x));

const paidFlag = async () => { const p = await base.getAccountInfo(a.pot); return p ? p.data[48] : null; };
const bals = () => Promise.all(payees.map(p => base.getTokenAccountBalance(p).then(x => +x.value.amount).catch(() => null)));

console.log('caller', opt.who || 'observer', caller.publicKey.toBase58());
const before = await bals(), paidBefore = await paidFlag();
const row = await send(base, 'solana', 'payout by hand', make.payout(a, payees), [caller], { mayFail: true });
const after = await bals(), paidAfter = await paidFlag();
console.log(JSON.stringify({
  ok: row.ok, sig: row.sig, err: row.err,
  paidFlag: { before: paidBefore, after: paidAfter },
  payeesGot: after.map((x, i) => (x == null || before[i] == null) ? null : x - before[i]),
}, null, 1));
