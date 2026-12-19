// Plays one full round of Dive on devnet and MagicBlock's private rollup, with six labelled bots.
//   node client/round.mjs            the Hydra crank runs the ticks
//   node client/round.mjs ticks=host the host sends the ticks (the fallback)
// The bots are src/engine.js's Bot. Each sees only what a player sees: the public Table and its own Seat.
import { Table, ledger } from './driver.mjs';
import { save } from './lib.mjs';
const opt = Object.fromEntries(process.argv.slice(2).map(x => x.split('=')));
const t = new Table({ ticks: opt.ticks || 'crank' });
console.log('table', t.report.table);
await t.open();
await t.toRollup();
await t.seed();
await t.play();
const ok = await t.finish();
save(`round-${t.id}.json`, { ...t.report, ledger });
process.exit(ok ? 0 : 1);
