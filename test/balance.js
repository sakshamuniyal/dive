// Plays thousands of rounds on the real game code. Fails on broken accounting, then reports how balanced the game is.
//   npm test              15 seconds or so
//   ROUNDS=1000 npm test  a quick look
import { loadEngine } from '../scripts/engine.js';
const { RULES, Round, Bot, PLAN } = loadEngine();
const N = RULES.seats, ROUNDS = +process.env.ROUNDS || 8000, pc = x => Math.round(100 * x) + '%';
const must = (ok, what) => { if (!ok) { console.error('FAILED:', what); process.exit(1); } };

// person: optional function (game, second, priceHistory) that plays seat 0
function play(person) {
  const g = new Round(), bots = Array.from({ length: N }, (_, i) => person && i === 0 ? null : new Bot(i)), past = [];
  while (!g.over) {
    if (g.tick % RULES.tps === 0) { past.push(g.h.map((_, j) => g.price(j))); bots.forEach(b => b?.think(g)); person?.(g, Math.floor(g.sec), past); }
    bots.forEach(b => b?.react(g));
    g.step();
    must(g.tick < 400, 'round never ended');
  }
  const r = g.result;
  must(Math.abs(r.pay.reduce((a, b) => a + b, 0) - N) < 1e-6, 'payouts do not add up to the pot');
  must(g.cash.every(c => c > -1e-6), 'someone spent chips they did not have');
  must(g.spent.every(row => row.every(x => x <= RULES.cap + 1e-6)), 'someone went over the limit on one stock');
  return g;
}

// If everyone backs climbers who all fall, nobody has chips left and every entry goes back.
{ const g = new Round(() => 0); g.cash.fill(0); g.fellAt.fill(1); g.finish(); must(g.result.pay.every(x => x === 1), 'a wipeout must return every entry'); }

// Leftovers from a short that was bought back are not a dive. One full short order is, at any price.
{ const falls = (...orders) => { const g = new Round(() => .999); for (const s of orders) g.trade(0, 0, s); g.in[0].let = true; g.step(); return g.dive[0]; };
  must(!falls(-1, -1, 1), 'a short that was mostly bought back must not count as a dive'); must(falls(-1), 'one full short order must count as a dive');
  const g = new Round(() => .999); for (let i = 1; i < N; i++) for (let k = 0; k < 3; k++) g.trade(i, 0, -1); g.trade(0, 0, -1); g.in[0].let = true; g.step(); must(g.dive[0], 'one full short order must count as a dive after the price has crashed'); }

// A called diver pays the whole fine. No caller wins more than the prize, and the rest leaves the game.
for (const callers of [1, 2, 3, 5]) { const g = new Round(() => .999); g.trade(0, 0, -1); g.in[0].let = true; g.step(); for (let i = 1; i <= callers; i++) must(g.call(i, 0), 'a call was refused');
  while (!g.over) g.step(); const c = g.result.calls, won = Math.min(RULES.prize, RULES.fine / callers); must(Math.abs(c[0] + RULES.fine) < 1e-6 && c.slice(1, callers + 1).every(x => Math.abs(x - won) < 1e-6), callers + ' right callers were paid the wrong amount'); }

let fell = 0, dives = 0, calls = 0, right = 0, caught = 0, top = 0; const perRound = Array(N + 1).fill(0);
for (let k = 0; k < ROUNDS; k++) {
  const g = play(), r = g.result; let f = 0; top += Math.max(...r.pay);
  for (let i = 0; i < N; i++) if (g.fellAt[i] >= 0) { f++; const c = g.calls.filter(x => x[i]).length; calls += c; if (r.dive[i]) { dives++; right += c; caught += c > 0; } }
  fell += f; perRound[f]++;
}
console.log(`Accounting held in ${ROUNDS} bot rounds\n`);
console.log(`Climbers who fall        ${pc(fell / ROUNDS / N)}`);
console.log(`Falls that are dives     ${pc(dives / fell)}`);
console.log(`Divers who get called    ${pc(caught / dives)}`);
console.log(`Calls that are right     ${pc(right / calls)}`);
console.log(`Top payout, on average   ${(top / ROUNDS).toFixed(2)}x`);
console.log(`Falls per round          ${perRound.map((x, i) => `${i}: ${pc(x / ROUNDS)}`).join('  ')}\n`);

const climb = (g, t) => { g.in[0].push = PLAN.push(Math.min(RULES.length - 1, t), g.h[0]); };
const bet = (g, j, side) => { g.in[0].orders = [[j, side]]; };
const PEOPLE = {
  'does nothing': () => {},
  'taps at random': g => { g.in[0].push = Math.random() < .4; if (Math.random() < .5) bet(g, Math.floor(Math.random() * N), Math.random() < .5 ? 1 : -1); },
  'climbs well, no bets': climb,
  'climbs well, backs self': (g, t) => { climb(g, t); if (t < 3) bet(g, 0, 1); },
  'shorts self, jumps at 5 s': (g, t) => { if (t < 3) bet(g, 0, -1); if (t >= 5) g.in[0].let = true; },
  'shorts self, jumps at 15 s': (g, t) => { if (t < 3) bet(g, 0, -1); if (t >= 15) g.in[0].let = true; },
  'shorts self late, jumps at 46 s': (g, t) => { climb(g, t); if (t >= 40 && t < 43) bet(g, 0, -1); if (t >= 46) g.in[0].let = true; },
  'shorts self at 32 s, jumps at 40 s': (g, t) => { if (t >= 32 && t < 35) bet(g, 0, -1); if (t >= 40) g.in[0].let = true; },
  'shorts everyone': (g, t) => { climb(g, t); if (t < 10) bet(g, 1 + t % 5, -1); },
  'buys everyone': (g, t) => { climb(g, t); if (t < 10) bet(g, 1 + t % 5, 1); },
  'calls every fall': (g, t) => { climb(g, t); for (let j = 1; j < N; j++) g.call(0, j); },
  'reads the bots': (g, t, past) => {
    climb(g, t); if (t < 3) return bet(g, 0, 1); if (t < 30 || t >= RULES.close) return;
    const move = j => g.price(j) - past[Math.max(0, past.length - 9)][j], open = [1, 2, 3, 4, 5].filter(j => g.live(j) && g.spent[0][j] < RULES.cap);
    const drop = open.filter(j => move(j) < -.05).sort((a, b) => move(a) - move(b))[0]; if (drop) return bet(g, drop, -1);
    const calm = t >= 38 && open.find(j => move(j) > -.02 && g.price(j) < .5); if (calm) bet(g, calm, 1);
  },
  'reads the bots, longer memory': (g, t, past) => {       // shorts whoever is well off their high, backs whoever is near it
    climb(g, t); if (t < 3) return bet(g, 0, 1); if (t < 30 || t >= RULES.close) return;
    const off = j => Math.max(...past.slice(10).map(p => p[j])) - g.price(j), open = [1, 2, 3, 4, 5].filter(j => g.live(j) && g.spent[0][j] < RULES.cap);
    const drop = open.filter(j => off(j) > .12).sort((a, b) => off(b) - off(a))[0]; if (drop) return bet(g, drop, -1);
    const calm = t >= 38 && open.find(j => off(j) < .05); if (calm) bet(g, calm, 1);
  }
};
console.log('One person against five bots (1.00x is your entry back)');
for (const [name, person] of Object.entries(PEOPLE)) {
  let sum = 0, up = 0; const n = Math.ceil(ROUNDS / 2);
  for (let k = 0; k < n; k++) { const x = play(person).result.pay[0]; sum += x; up += x > 1; }
  console.log('  ' + name.padEnd(36), (sum / n).toFixed(2) + 'x', ' in profit', pc(up / n));
}
