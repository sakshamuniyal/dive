// Do the Rust rules (chain/rules, the ones the program runs) play like src/engine.js?
// The same bots and the same test players play rounds on both, and the numbers must agree within chance.
// Every Rust round is also replayed from its seed and input log and must come out the same.
//   npm run parity               about a minute
//   ROUNDS=1000 npm run parity   a quick look
import { readFileSync } from 'node:fs';
import { loadEngine } from '../scripts/engine.js';
const { RULES, Round, Bot, PLAN } = loadEngine();
const N = RULES.seats, ROUNDS = +process.env.ROUNDS || 6000, ONE = 1000, POT = 6_000_000n;
const must = (ok, what) => { if (!ok) { console.error('FAILED:', what); process.exit(1); } };

const wasmFile = new URL('../chain/target/wasm32-unknown-unknown/release/dive_rules_wasm.wasm', import.meta.url);
const W = (await WebAssembly.instantiate(readFileSync(wasmFile))).instance.exports;
const n = x => Number(x);

// The Rust round behind the same face as Round, so Bot and the test players can drive it unchanged.
class RustRound {
  constructor() {
    crypto.getRandomValues(new Uint8Array(W.memory.buffer, W.seed_ptr(), 32));
    W.reset(); this.over = false; this.result = null;
    this.in = Array.from({ length: N }, () => ({ push: false, let: false, orders: [] }));
    this.sync();
  }
  sync() {
    const z = f => Array.from({ length: N }, (_, j) => f(j));
    this.tick = W.tick(); this.h = z(j => W.height(j) / ONE); this.fellAt = z(j => W.fell_at(j)); this.fellPush = z(j => !!W.fell_push(j));
    this.summit = z(j => !!W.summit(j)); this.cash = z(i => n(W.cash(i)) / ONE);
    this.spent = z(i => z(j => n(W.spent(i, j)) / ONE)); this.calls = z(i => z(j => !!W.called(i, j)));
    this.prices = z(j => { const y = n(W.pool_yes(j)), o = n(W.pool_no(j)); return o / (y + o); });
  }
  get sec() { return this.tick / RULES.tps; }
  get open() { return this.sec < RULES.close; }
  price(j) { return this.prices[j]; }
  live(j) { return this.fellAt[j] < 0 && !this.summit[j]; }
  shorted(i) { return n(W.pos(i, i)) <= -RULES.diveMin * ONE; }
  canCall(i, j) { return !!W.can_call(i, j); }
  call(i, j) { if (this.canCall(i, j)) { W.want(i, j); return true; } return false; }
  step() {
    if (this.over) return;
    const t = this.tick, fills = t % RULES.tps === 0 && this.open && t < RULES.length * RULES.tps;
    this.in.forEach((x, i) => {
      W.set_push(i, x.push ? 1 : 0); if (x.let) W.let_go(i);
      if (fills) { const o = x.orders.shift(); if (o) must(W.queue(i, o[0], o[1] > 0 ? 1 : 0) || o[0] < 0 || o[0] >= N, 'an order was not queued'); }
    });
    W.step(); this.sync();
    if (W.over()) this.finish();
  }
  finish() {
    W.finish(POT);
    const z = f => Array.from({ length: N }, (_, i) => f(i));
    const pay = z(i => W.pay(i)), left = z(i => W.left(i)), dive = z(i => !!W.dived(i)), ticks = this.tick;
    must(pay.reduce((a, b) => a + b, 0n) === POT, 'Rust payouts do not add up to the pot');
    must(this.spent.every(row => row.every(x => x <= RULES.cap)), 'someone went over the limit on one stock in Rust');
    // the round again, from nothing but its seed and its log
    W.replay(ticks, POT);
    must(z(i => W.pay(i)).every((p, i) => p === pay[i]) && z(i => W.left(i)).every((l, i) => l === left[i]), 'a replay came out different');
    this.over = true;
    this.result = { pay: pay.map(p => n(p) / 1e6), dive };
  }
}

function play(make, person) {
  const g = make(), bots = Array.from({ length: N }, (_, i) => person && i === 0 ? null : new Bot(i)), past = [];
  while (!g.over) {
    if (g.tick % RULES.tps === 0) { past.push(g.h.map((_, j) => g.price(j))); bots.forEach(b => b?.think(g)); person?.(g, Math.floor(g.sec), past); }
    bots.forEach(b => b?.react(g));
    g.step();
    must(g.tick < 400, 'round never ended');
  }
  return g;
}

// Same counting as test/balance.js. Each stat keeps its hits and tries, or its samples, so chance can be judged.
function measure(make) {
  const s = { fell: [0, 0], dives: [0, 0], caught: [0, 0], right: [0, 0], top: [] };
  for (let k = 0; k < ROUNDS; k++) {
    const g = play(make), r = g.result; s.top.push(Math.max(...r.pay));
    for (let i = 0; i < N; i++) {
      s.fell[1]++; if (g.fellAt[i] < 0) continue;
      s.fell[0]++; s.dives[1]++;
      const c = g.calls.filter(x => x[i]).length; s.right[1] += c;
      if (r.dive[i]) { s.dives[0]++; s.right[0] += c; s.caught[1]++; s.caught[0] += c > 0; }
    }
  }
  return s;
}

const climb = (g, t) => { g.in[0].push = PLAN.push(Math.min(RULES.length - 1, t), g.h[0]); };
const bet = (g, j, side) => { g.in[0].orders = [[j, side]]; };
const PEOPLE = {
  'does nothing': () => {},
  'climbs well, backs self': (g, t) => { climb(g, t); if (t < 3) bet(g, 0, 1); },
  'shorts self, jumps at 15 s': (g, t) => { if (t < 3) bet(g, 0, -1); if (t >= 15) g.in[0].let = true; },
  'shorts self late, jumps at 46 s': (g, t) => { climb(g, t); if (t >= 40 && t < 43) bet(g, 0, -1); if (t >= 46) g.in[0].let = true; },
  'shorts self at 32 s, jumps at 40 s': (g, t) => { if (t >= 32 && t < 35) bet(g, 0, -1); if (t >= 40) g.in[0].let = true; },
  'shorts everyone': (g, t) => { climb(g, t); if (t < 10) bet(g, 1 + t % 5, -1); },
  'buys everyone': (g, t) => { climb(g, t); if (t < 10) bet(g, 1 + t % 5, 1); },
  'calls every fall': (g, t) => { climb(g, t); for (let j = 1; j < N; j++) g.call(0, j); }
};

// z above 4 almost never happens by chance (about 6 in 100,000), so it means the rules differ.
const Z = 4, rows = [];
const rate = (name, a, b) => {
  const p1 = a[0] / a[1], p2 = b[0] / b[1], p = (a[0] + b[0]) / (a[1] + b[1]), se = Math.sqrt(p * (1 - p) * (1 / a[1] + 1 / b[1])) || 1e-9;
  rows.push([name, Math.round(100 * p1) + '%', Math.round(100 * p2) + '%', (p1 - p2) / se]);
};
const mean = (name, a, b) => {
  const m = x => x.reduce((s, v) => s + v, 0) / x.length, v = x => { const mu = m(x); return x.reduce((s, y) => s + (y - mu) ** 2, 0) / (x.length - 1); };
  const se = Math.sqrt(v(a) / a.length + v(b) / b.length) || 1e-9;
  rows.push([name, m(a).toFixed(2) + 'x', m(b).toFixed(2) + 'x', (m(a) - m(b)) / se]);
};

const t0 = Date.now();
const js = measure(() => new Round()), rs = measure(() => new RustRound());
rate('Climbers who fall', js.fell, rs.fell);
rate('Falls that are dives', js.dives, rs.dives);
rate('Divers who get called', js.caught, rs.caught);
rate('Calls that are right', js.right, rs.right);
mean('Top payout, on average', js.top, rs.top);
for (const [name, person] of Object.entries(PEOPLE)) {
  const k = Math.ceil(ROUNDS / 2), a = [], b = [];
  for (let i = 0; i < k; i++) { a.push(play(() => new Round(), person).result.pay[0]); b.push(play(() => new RustRound(), person).result.pay[0]); }
  mean('  ' + name, a, b);
}

console.log(`${ROUNDS} bot rounds on each, every Rust round replayed exactly (${((Date.now() - t0) / 1000).toFixed(0)} s)\n`);
console.log('                                        engine.js   Rust     z');
for (const [name, a, b, z] of rows) console.log(name.padEnd(40), a.padStart(7), b.padStart(8), (z >= 0 ? ' ' : '') + z.toFixed(1).padStart(5), Math.abs(z) > Z ? '  <- differs' : '');
const bad = rows.filter(r => Math.abs(r[3]) > Z);
must(!bad.length, bad.length + ' numbers differ by more than chance allows');
console.log('\nThe Rust rules play like the reference.');
