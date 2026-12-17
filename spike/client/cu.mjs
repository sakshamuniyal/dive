// Reads the compute units of every crank-run tick for one round, from the rollup.
// node client/cu.mjs id=<round id>        (derives table+crank from the host + id)
// node client/cu.mjs crank=<pubkey>       (reads that crank account's history directly)
import { key, rollup, addresses, PublicKey, HYDRA, pda, sleep } from './lib.mjs';

const opt = Object.fromEntries(process.argv.slice(2).map(a => a.split('=')));
const host = key('deployer');
const crank = opt.crank ? new PublicKey(opt.crank)
  : addresses(host.publicKey, +opt.id).crank;
console.log('crank', crank.toBase58());

const er = await rollup(host);                       // logged in as the host, who owns the program

// Every scheduled tick writes the crank account, so its history is exactly the runs.
let sigs = [], before;
for (let page = 0; page < 10; page++) {
  const batch = await er.getSignaturesForAddress(crank, { limit: 1000, before });
  if (!batch.length) break;
  sigs.push(...batch);
  before = batch[batch.length - 1].signature;
  if (batch.length < 1000) break;
}
console.log('crank transactions found:', sigs.length);

const cus = [];
for (let i = 0; i < sigs.length; i++) {
  const s = sigs[i];
  const tx = await er.getTransaction(s.signature, { maxSupportedTransactionVersion: 1, commitment: 'confirmed' }).catch(() => null);
  const cu = tx?.meta?.computeUnitsConsumed;
  if (typeof cu === 'number' && cu > 0) cus.push({ sig: s.signature, cu, err: s.err });
  if (i % 25 === 0) await sleep(20);
}

const vals = cus.map(x => x.cu).sort((a, b) => a - b);
const n = vals.length;
const sum = vals.reduce((a, b) => a + b, 0);
const q = p => vals[Math.min(n - 1, Math.floor(p * n))];
const stats = n ? {
  ticksMeasured: n,
  min: vals[0], max: vals[n - 1],
  mean: Math.round(sum / n), median: q(0.5), p95: q(0.95), p99: q(0.99),
  over100k: vals.filter(v => v > 100_000).length,
  over200k: vals.filter(v => v > 200_000).length,
  errors: cus.filter(x => x.err).length,
  worst: cus.slice().sort((a, b) => b.cu - a.cu).slice(0, 5),
} : { note: 'no readable compute units — transactions may be blanked for this caller' };
console.log(JSON.stringify(stats, null, 2));
