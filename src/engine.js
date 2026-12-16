/* ===== Dive rules. Pure: no page, no clock, no network. Change the numbers in RULES to tune the game. ===== */
const RULES = {
  seats: 6, tps: 4, length: 60, close: 45,        // seats, ticks a second, round length, when trading shuts
  chips: 1000, loan: 500, lot: 100, cap: 300,     // starting chips, the part that is a loan, one order, most in one stock
  open: 0.40, pool: 2000,                         // opening price, depth of each market
  climb: 1, push: 2.5,                            // points a second
  slipClimb: [.002, .003, .005, .006, .008],      // chance a second, by height band of 20
  slipPush: [.005, .009, .017, .029, .045],
  diveMin: 100,                                   // a fall is a dive if you are short at least this many of your own shares. One full order is always more
  fine: 200, prize: 100, wrong: 100, callWindow: 5 // a called diver pays, most one right caller wins, a wrong caller pays, seconds to call
};
const band = h => Math.min(4, Math.floor(h / 20));

class Round {
  constructor(rng = Math.random) {
    const n = RULES.seats, z = v => Array(n).fill(v), P = RULES.open;
    this.rng = rng; this.tick = 0; this.over = false; this.result = null;
    this.h = z(0); this.pushing = z(false); this.fellAt = z(-1); this.summit = z(false); this.fellPush = z(false);
    this.yes = z(RULES.pool * Math.sqrt((1 - P) / P)); this.no = z(RULES.pool * Math.sqrt(P / (1 - P)));
    this.cash = z(RULES.chips);
    this.pos = z(0).map(() => z(0));      // shares: above zero is long, below zero is short
    this.spent = z(0).map(() => z(0));    // chips put into each stock, towards the cap
    this.paid = z(0).map(() => z(0));     // chips into each stock less chips handed back, for the score sheet
    this.calls = z(0).map(() => z(false));// calls[caller][faller]
    this.dive = z(false);
    this.in = z(0).map(() => ({ push: false, let: false, orders: [] }));
  }
  get sec() { return this.tick / RULES.tps; }
  get open() { return this.sec < RULES.close; }
  price(j) { return this.no[j] / (this.yes[j] + this.no[j]); }
  live(j) { return this.fellAt[j] < 0 && !this.summit[j]; }
  shorted(i) { return this.pos[i][i] <= -RULES.diveMin; }   // short enough on yourself for a fall to be a dive
  canCall(i, j) { return i !== j && this.fellAt[j] >= 0 && !this.calls[i][j] && !this.over && this.tick < this.fellAt[j] + RULES.callWindow * RULES.tps; }
  call(i, j) { if (this.canCall(i, j)) { this.calls[i][j] = true; return true; } return false; }
  trade(i, j, side) {                     // side 1 buys, -1 shorts. Constant-product market
    if (!this.live(j) || !this.open) return false;
    const a = Math.min(RULES.lot, this.cash[i], RULES.cap - this.spent[i][j]);
    if (a < 1) return false;
    const k = this.yes[j] * this.no[j], was = this.pos[i][j]; let got;
    if (side > 0) { got = a + this.yes[j] - k / (this.no[j] + a); this.no[j] += a; this.yes[j] = k / this.no[j]; }
    else { got = a + this.no[j] - k / (this.yes[j] + a); this.yes[j] += a; this.no[j] = k / this.yes[j]; }
    const back = was * side < 0 ? Math.min(Math.abs(was), got) : 0;   // a long and a short of one stock cancel into a chip
    this.cash[i] += back - a; this.spent[i][j] += a; this.paid[i][j] += a - back; this.pos[i][j] += side * got;
    return true;
  }
  step() {
    if (this.over) return;
    const n = RULES.seats, t = this.tick;
    if (t < RULES.length * RULES.tps) {
      if (t % RULES.tps === 0 && this.open) {
        const order = [...Array(n).keys()];
        for (let i = n - 1; i > 0; i--) { const k = Math.floor(this.rng() * (i + 1)); [order[i], order[k]] = [order[k], order[i]]; }
        for (const i of order) { const o = this.in[i].orders.shift(); if (o) this.trade(i, o[0], o[1]); }
      }
      for (let i = 0; i < n; i++) if (this.live(i)) {
        const p = this.pushing[i] = !!this.in[i].push, r = (p ? RULES.slipPush : RULES.slipClimb)[band(this.h[i])];
        if (this.in[i].let || this.rng() < 1 - (1 - r) ** (1 / RULES.tps)) { this.fellAt[i] = t; this.fellPush[i] = p; this.pushing[i] = false; this.dive[i] = this.shorted(i); }
        else { this.h[i] += (p ? RULES.push : RULES.climb) / RULES.tps; if (this.h[i] >= 100) { this.h[i] = 100; this.summit[i] = true; this.pushing[i] = false; } }
      }
    }
    this.tick++;
    const racing = this.tick < RULES.length * RULES.tps && this.h.some((_, i) => this.live(i));
    const calling = this.fellAt.some(f => f >= 0 && this.tick < f + RULES.callWindow * RULES.tps);
    if (!racing && !calling) this.finish();
  }
  finish() {
    const n = RULES.seats, v = this.h.map((h, i) => this.fellAt[i] >= 0 ? 0 : h / 100);
    const bets = this.pos.map(row => row.map((q, j) => q > 0 ? q * v[j] : -q * (1 - v[j])));
    const chips = this.cash.map((c, i) => c + bets[i].reduce((a, b) => a + b, 0)), d = Array(n).fill(0);
    for (let j = 0; j < n; j++) if (this.fellAt[j] >= 0) {
      const who = this.calls.map((c, i) => c[j] ? i : -1).filter(i => i >= 0);
      if (!who.length) continue;
      if (this.dive[j]) { const f = Math.min(RULES.fine, chips[j]); d[j] -= f; for (const i of who) d[i] += Math.min(RULES.prize, f / who.length); }   // what nobody wins leaves the game
      else for (const i of who) d[i] -= Math.min(RULES.wrong, chips[i]);
    }
    const left = chips.map((c, i) => Math.max(0, c + d[i] - RULES.loan)), sum = left.reduce((a, b) => a + b, 0);
    this.over = true;
    this.result = { v, bets, calls: d, chips: chips.map((c, i) => Math.max(0, c + d[i])), left, pay: sum < 1 ? Array(n).fill(1) : left.map(x => n * x / sum), dive: this.dive.slice() };
  }
}

/* ===== Bots. They see what a person sees, and carry what the simulated crowd learned. ===== */
const LEARNED = /*TABLES*/null/*END*/;
const two = (s, i) => +s.substr(i * 2, 2) / 99, clamp = (x, a, b) => x < a ? a : x > b ? b : x;
// best honest plan: expected finish from each second and height, if you never mean to fall
const PLAN = (() => {
  const T = RULES.length, V = Array.from({ length: T + 1 }, () => new Float64Array(102)), A = Array.from({ length: T }, () => new Uint8Array(102));
  const at = (t, h) => { if (h >= 100) return 1; const i = Math.floor(h), f = h - i; return V[t][i] * (1 - f) + V[t][i + 1] * f; };
  for (let h = 0; h < 102; h++) V[T][h] = Math.min(1, h / 100);
  for (let t = T - 1; t >= 0; t--) for (let h = 0; h < 102; h++) {
    if (h >= 100) { V[t][h] = 1; continue; }
    const a = (1 - RULES.slipClimb[band(h)]) * at(t + 1, h + RULES.climb), b = (1 - RULES.slipPush[band(h)]) * at(t + 1, h + RULES.push);
    V[t][h] = Math.max(a, b); A[t][h] = b > a;
  }
  return { worth: (t, h) => at(Math.min(T, t), h), push: (t, h) => !!A[Math.min(T - 1, t)][Math.floor(h)] };
})();

class Bot {
  constructor(me, rng = Math.random) {
    this.me = me; this.rng = rng;
    const u = rng(), r = (a, b) => a + rng() * (b - a);
    // most climb honestly, about a quarter dive late, a few dive early or bluff
    this.kind = u < .6 ? 'honest' : u < .83 ? 'late' : u < .93 ? 'early' : 'bluff';
    this.diver = this.kind === 'late' || this.kind === 'early';
    this.from = this.kind === 'honest' ? r(0, 25) : this.kind === 'late' ? r(6, 30) : this.kind === 'early' ? r(4, 14) : 0;   // when it starts betting on itself
    this.jump = this.kind === 'late' ? r(45.5, 57) : this.kind === 'early' ? this.from + r(8, 22) : 999;
    this.edge = r(.02, .06); this.lazy = r(.1, .35); this.bold = r(-7, 7); this.burst = r(0, 6);
    this.save = r(400, 800); this.past = [];       // chips held back for late in the market, and the prices it has seen
    this.seen = {}; this.duty = r(.6, 1); this.nose = r(.35, .75);   // how steadily it pushes, how often it bothers to call
  }
  think(g) {                             // once a second
    const me = this.me, rnd = this.rng, t = Math.floor(g.sec), inp = g.in[me];
    this.past.push(g.price(me)); if (this.past.length > 7) this.past.shift();
    if (g.live(me)) {
      const breather = (t + this.burst) % 7 < 1.6;
      inp.push = !breather && rnd() < this.duty && PLAN.push(Math.max(0, t), clamp(g.h[me] - this.bold, 0, 100));
      if (t < 30 && t > 22 && rnd() < .2) inp.push = true;
    }
    if (!g.open || rnd() < this.lazy * (t < 3 ? 1.4 : 1)) return;
    const own = g.price(me), room = j => RULES.cap - g.spent[me][j] >= 1 && g.live(j);
    let pick = null;
    if (room(me)) {
      const w = PLAN.worth(t, g.h[me]);
      if (this.kind === 'honest' && t >= this.from && w - own > this.edge) pick = [me, 1];
      if (this.diver && t >= this.from && t < this.jump - 1) {
        // a diver hides its tracks: it shorts itself while others are buying, so the price hardly moves, and rushes only when time runs short
        const before = this.past.slice(0, -1), usual = before.reduce((a, b) => a + b, 0) / (before.length || 1);
        const orders = Math.ceil((RULES.cap - g.spent[me][me]) / RULES.lot), left = Math.min(this.jump - 1, RULES.close) - t;
        if (own - usual > .008 || left < orders * 2.5) pick = [me, -1];
      }
      if (this.kind === 'bluff') pick = t < 2 + this.burst / 3 ? [me, -1] : w - own > .04 ? [me, 1] : null;
    }
    // if everyone spends early, any later price move gives its maker away
    const later = this.save * Math.max(0, 1 - t / (RULES.close - 3)), forSelf = this.diver && g.live(me) ? RULES.cap - g.spent[me][me] : 0;
    if (!pick && g.cash[me] > forSelf + later + 50) {
      let best = this.edge;
      for (let j = 0; j < RULES.seats; j++) if (j !== me && room(j)) {
        const p = g.price(j), v = two(LEARNED.V, (clamp(Math.floor(t / 5), 0, 11) * 11 + clamp(Math.floor(g.h[j] / 10), 0, 10)) * 10 + clamp(Math.floor(p * 10), 0, 9));
        const e = v * (1 - .05 * t / RULES.close) - p + (rnd() - .5) * .08;   // a little warier late on: by then more of those still up are waiting to dive
        if (Math.abs(e) > best) { best = Math.abs(e); pick = [j, Math.sign(e)]; }
      }
    }
    if (pick && inp.orders.length < 1) inp.orders.push(pick);
  }
  react(g) {                       // every tick: letting go, and calling dives
    const me = this.me;
    if (g.live(me) && g.sec >= this.jump && g.shorted(me)) g.in[me].let = true;
    for (let j = 0; j < RULES.seats; j++) if (g.canCall(me, j)) {
      if (!(j in this.seen)) {
        // how likely was a real slip just then, against a dive? Few dive early and many wait for bets to lock. A price the table had shorted down makes a dive likelier
        const s = g.fellAt[j] / RULES.tps, p = g.price(j), slip = (g.fellPush[j] ? RULES.slipPush : RULES.slipClimb)[band(g.h[j])];
        const odds = (s < 20 ? .003 : s < RULES.close ? .014 : .035) / slip * Math.exp((.42 - p) * 7);
        const q = odds / (1 + odds) + (this.rng() - .5) * .3;
        this.seen[j] = q * Math.min(RULES.prize, RULES.fine / 2.5) - (1 - q) * RULES.wrong > 12 && this.rng() < this.nose ? g.tick + 3 + Math.floor(this.rng() * 12) : 1e9;
      }
      if (g.tick >= this.seen[j]) g.call(me, j);
    }
  }
}
/* ===== end of rules ===== */
