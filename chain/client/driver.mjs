// Drives one table from open to payout, as its host. Bots fill the seats nobody else takes.
// Used by client/round.mjs (all bots) and keeper.mjs (people and bots).
import { base, key, fs, path, KEYS, PublicKey, addresses, make, send, rollup, sleep, readTable, readSeat, readPot, price, crypto, order, rules, replay, DIVE, SEATS, TPS, CLOSE, CALL_WINDOW, MAX_TICKS, ONE, REFUND_AFTER, ledger, moved, setup } from './lib.mjs';
import { getAccount, getOrCreateAssociatedTokenAccount, mintTo } from '@solana/spl-token';
import { loadEngine } from '../../scripts/engine.js';
const { RULES, Bot } = loadEngine();

export const host = key(process.env.DIVE_HOST || 'deployer');      // a hosted keeper uses its own key, not the deployer
const S = setup();
export const mint = new PublicKey(S.mint);
export const ENTRY = 10_000_000;              // 10 test tokens
export const LEAD = 2500;                    // ms between the seed landing and the clock starting, for the countdown people see
const botKeys = Array.from({ length: SEATS }, (_, i) => key('player' + i)), botAtas = S.payees.map(x => new PublicKey(x));
const botEr = Promise.all(botKeys.map(rollup));
let hostEr = null;
const er = async () => hostEr ??= await rollup(host);

/** A token account for `owner` holding at least `amount` test tokens. The host pays and mints. */
export async function fund(owner, amount = ENTRY) {
  // A new token account can take a moment to show up on the RPC node that answers next, and spl-token's
  // "not found" error has no message. Trying again is safe: getOrCreate ignores "already exists", and a
  // balance that has arrived is not topped up twice.
  for (let k = 0; ; k++) {
    try {
      const ata = (await getOrCreateAssociatedTokenAccount(base, host, mint, owner)).address;
      const have = (await getAccount(base, ata)).amount;
      if (have < BigInt(amount)) await mintTo(base, host, mint, ata, host, BigInt(amount) * 10n - have);
      return ata;
    } catch (e) { if (k >= 4) throw new Error('could not set up a token account: ' + (e.message || e.name)); await sleep(1500); }
  }
}

/** The face src/engine.js's Bot expects, over what one player can see: the public Table and its own Seat. */
export class View {
  constructor(me) { this.me = me; this.in = Array.from({ length: SEATS }, () => ({ push: false, let: false, orders: [] })); this.wanted = 0; }
  update(b, hand) {
    this.b = b; this.hand = hand; this.tick = b.tick; this.h = b.height.map(x => x / ONE); this.fellAt = b.fellAt;
    this.fellPush = b.fellAt.map((_, j) => !!(b.fellPush >> j & 1));
    this.cash = this.h.map((_, i) => i === this.me ? hand.cash / ONE : 0);
    this.spent = this.h.map((_, i) => i === this.me ? hand.spent.map(x => x / ONE) : Array(SEATS).fill(0));
  }
  get sec() { return this.tick / TPS; }
  get open() { return this.tick < CLOSE; }
  price(j) { return price(this.b, j); }
  live(j) { return this.fellAt[j] < 0 && !(this.b.summit >> j & 1); }
  shorted(i) { return this.hand.pos[i] <= -RULES.diveMin * ONE; }
  canCall(i, j) { return i !== j && this.fellAt[j] >= 0 && !(this.hand.calls >> j & 1) && !(this.wanted >> j & 1) && !this.b.over && this.tick < this.fellAt[j] + CALL_WINDOW; }
  call(i, j) { if (this.canCall(i, j)) { this.wanted |= 1 << j; return true; } return false; }
}

/** Waits until a table that never finished can be refunded, then gives every entry back. Anyone may do this. */
export async function refund(a, say = console.log) {
  const t = readTable((await base.getAccountInfo(a.table)).data), wait = (t.opened + REFUND_AFTER + 5) * 1000 - Date.now();
  if (wait > 0) { say(`  refund opens in ${Math.ceil(wait / 1000)} s`); await sleep(wait); }
  const pot = readPot((await base.getAccountInfo(a.pot)).data);
  if (pot.paid) { say('  already settled'); return null; }
  const x = await send(base, 'solana', 'refund', make.payout(a, t.payees.map((p, i) => t.joined >> i & 1 ? p : a.vault), 'refund'), [host]);
  return x.sig;
}

export class Table {
  /** people: seat index -> { key: PublicKey } for seats a person will take; every other seat gets a bot. */
  constructor({ people = {}, ticks = 'crank', hz = 2, say = console.log } = {}) {
    this.id = Math.floor(Date.now() / 1000) * 1000 + Math.floor(Math.random() * 1000);
    this.a = addresses(host.publicKey, this.id); this.people = people; this.ticks = ticks; this.hz = hz; this.say = say;
    this.step = 'new'; this.latest = null; this.acts = []; this.kinds = []; this.t0 = Date.now(); this.salted = new Set();
    this.report = { at: new Date().toISOString(), program: DIVE.toBase58(), id: this.id, table: this.a.table.toBase58(), pot: this.a.pot.toBase58(), entry: ENTRY, people: Object.keys(people).map(Number) };
  }
  at() { return ((Date.now() - this.t0) / 1000).toFixed(1) + ' s'; }
  bots() { return Array.from({ length: SEATS }, (_, i) => i).filter(i => !(i in this.people)); }
  async read() { const x = await (await er()).getAccountInfo(this.a.table); return x && x.owner.equals(DIVE) ? readTable(x.data) : null; }

  /** Solana: open the table. With `fill`, bots take every seat no person holds straight away;
   *  without it, people join first (a table for friends) and `fill` runs when the round starts. */
  async open({ fill = true } = {}) {
    this.step = 'opening';
    await send(base, 'solana', 'open_table', make.openTable(this.a, mint, ENTRY), [host]);
    if (fill) await this.fill();
    this.step = 'joining';
  }
  /** Solana: a bot joins every seat no person holds. */
  async fill() {
    const bots = this.bots();
    this.report.people = Object.keys(this.people).map(Number);
    for (const i of bots) await fund(botKeys[i].publicKey, 4 * ENTRY);      // bots sit at several tables at once
    await Promise.all(bots.map(i => send(base, 'solana', 'join ' + i, make.join(this.a, botKeys[i].publicKey, i, botKeys[i].publicKey, botAtas[i], botAtas[i], true), [host, botKeys[i]])));
  }
  /** A join for a person's seat, signed by the host as fee payer. The person adds their signature.
   *  With their own wallet (`people[i].wallet`), the wallet signs and pays the entry and gets the payout,
   *  while the browser key (`people[i].key`) still plays the moves and reads the private seat.
   *  Without one, the browser key does all three.
   *  It can land until block height `people[i].lastValid`; after that the seat is free again. */
  async joinFor(i) {
    const { key: who, wallet } = this.people[i], payer = wallet || who, ata = await fund(payer);
    this.people[i].ata = ata;
    if (wallet) (this.report.wallets ??= {})[i] = wallet.toBase58(); else delete this.report.wallets?.[i];
    const { Transaction } = await import('@solana/web3.js');
    const tx = new Transaction().add(make.join(this.a, payer, i, who, ata, ata, false)), { blockhash, lastValidBlockHeight } = await base.getLatestBlockhash();
    tx.feePayer = host.publicKey; tx.recentBlockhash = blockhash; tx.partialSign(host);
    this.people[i].lastValid = lastValidBlockHeight;
    return tx.serialize({ requireAllSignatures: false }).toString('base64');
  }
  async submit(raw) {
    const sig = await base.sendRawTransaction(Buffer.from(raw, 'base64'));
    for (let k = 0; k < 60; k++) { const s = (await base.getSignatureStatuses([sig])).value[0]; if (s?.err) throw new Error('join failed: ' + JSON.stringify(s.err)); if (s && s.confirmationStatus !== 'processed') return sig; await sleep(700); }
    throw new Error('join never confirmed');
  }

  /** Solana -> rollup: hand the table over, create the private accounts, bots add their salts. */
  async toRollup() {
    this.step = 'to-rollup';
    await send(base, 'solana', 'start', make.start(this.a), [host]);
    for (let k = 0; k < 80 && !(this.latest = await this.read()); k++) await sleep(500);
    if (!this.latest) throw new Error('the table never reached the rollup');
    const e = await er();
    await send(e, 'rollup', 'seal', make.hide(this.a, host.publicKey, 'seal', this.a.sealed), [host]);
    await Promise.all(Array.from({ length: SEATS }, (_, i) => send(e, 'rollup', 'seat ' + i, make.hide(this.a, host.publicKey, 'seat', this.a.seats[i], [i]), [host])));
    const pc = await botEr;
    await Promise.all(this.bots().map(i => send(pc[i], 'rollup', 'salt ' + i, make.salt(this.a, botKeys[i].publicKey, i, crypto.randomBytes(32)), [botKeys[i]])));
    this.step = 'seated';
    this.say(`  on the rollup and seated after ${this.at()}`);
  }

  /** Waits a little for people's salts, asks for randomness, and starts the clock. */
  async seed(wait = 12000) {
    const until = Date.now() + wait;
    while (Object.keys(this.people).some(i => !this.salted.has(+i)) && Date.now() < until) await sleep(200);
    this.step = 'seeding';
    const e = await er();
    await send(e, 'rollup', 'roll', make.roll(this.a, host.publicKey, crypto.randomBytes(32)), [host]);
    for (let k = 0; k < 80; k++) { this.latest = await this.read(); if (this.latest.phase >= 2) break; await sleep(250); }
    if (this.latest.phase < 2) throw new Error('the seed never landed');
    this.say(`  seed landed after ${this.at()}`);
    if (Object.keys(this.people).length) await sleep(LEAD);      // people's pages count down 3, 2, 1 meanwhile; bots need no countdown
    const began = this.ticks === 'host' ? null : await send(e, 'rollup', 'begin', make.begin(this.a, 25, MAX_TICKS + 20, 100_000), [host], { mayFail: true });
    if (!began?.ok) {
      if (began) this.say('  the crank would not start, so the host ticks instead: ' + began.err);
      this.hostTicks = (async () => {
        const stop = Date.now() + 3 * 60_000; let next = Date.now(), failed = 0;
        while (this.latest.phase < 4 && Date.now() < stop) {
          next += 1000 / TPS;
          const x = await send(e, 'rollup', 'tick', make.tickByHost(this.a), [host], { mayFail: true, quiet: true, fresh: true });
          if (!x.ok && ++failed % 20 === 1) this.say('  host tick failed: ' + x.err);
          await sleep(Math.max(0, next - Date.now()));
        }
      })();
    }
    this.step = 'playing';
  }

  /** The minute itself: watch the Table, and play every bot seat until the bell. */
  async play() {
    let done = false;
    const watch = (async () => {
      let shown = -1;
      while (!done) {
        const x = await this.read().catch(() => null);
        if (x) {
          this.latest = x; const b = x.board, s = Math.floor(b.tick / 40);
          if (s !== shown) { shown = s; this.say(`  ${this.at().padStart(7)}  tick ${String(b.tick).padStart(3)}  heights ${b.height.map(h => String(Math.round(h / ONE)).padStart(3)).join(' ')}  prices ${b.height.map((_, j) => price(b, j).toFixed(2)).join(' ')}  fell ${b.fallen.toString(2).padStart(6, 0)}`); }
          if (x.phase >= 4) done = true;
        }
        await sleep(150);
      }
    })();
    const pc = await botEr;
    const bots = this.bots().map(me => (async () => {
      const bot = new Bot(me), view = new View(me), p = botKeys[me]; let lastSec = -1, sent = 0, next = Date.now();
      this.kinds[me] = bot.kind;
      while (!done) {
        next += 1000 / this.hz;
        const s = await pc[me].getAccountInfo(this.a.seats[me]).catch(() => null);
        if (s && this.latest.phase === 3) {
          view.update(this.latest.board, readSeat(s.data).hand);
          const sec = Math.floor(view.tick / TPS);
          if (sec !== lastSec) { lastSec = sec; bot.think(view); }
          bot.react(view);
          const inp = view.in[me], q = inp.orders.shift();
          const m = { push: inp.push ? 1 : 0, drop: inp.let ? 1 : 0, order: q ? order(q[0], q[1] > 0) : 0, want: view.wanted & ~sent };
          sent |= m.want;
          send(pc[me], 'rollup', 'act ' + me, make.act(this.a, p.publicKey, me, m), [p], { mayFail: true, quiet: true, noWait: true })
            .then(x => this.acts.push({ seat: me, tick: view.tick, ok: x.ok, err: x.err, sig: x.sig }), e => this.acts.push({ seat: me, tick: view.tick, ok: false, err: e.message }));
        }
        await sleep(Math.max(0, next - Date.now()));
      }
    })());
    await watch; await Promise.all(bots); if (this.hostTicks) await this.hostTicks;
    const errs = [...new Set(this.acts.filter(x => !x.ok).map(x => x.err))];
    this.report.acts = { sent: this.acts.length, ok: this.acts.filter(x => x.ok).length, errs, sample: this.acts.slice(0, 6) };
    this.step = 'bell';
    this.say(`  bell after ${this.at()}: ${this.acts.length} bot moves sent, ${this.report.acts.ok} accepted ${errs.join(' ')}`);
  }

  /** The bell: score and open everything, check the result by replaying it, then settle on Solana. */
  async finish() {
    const e = await er();
    await send(e, 'rollup', 'reveal', make.reveal(this.a, host.publicKey), [host]);
    const end = this.latest = await this.read(), W = await rules(), again = replay(W, end, SEATS * ENTRY);
    this.step = 'revealed';
    const same = again.left.every((x, i) => x === end.left[i]);
    this.report.result = {
      ticks: end.board.tick, heights: end.board.height.map(h => h / ONE), fellAt: end.board.fellAt, dived: end.dived, bots: end.bots, kinds: this.kinds,
      chips: end.chips.map(x => x / ONE), calls: end.calls.map(x => x / ONE), left: end.left.map(x => x / ONE), calledBy: end.hands.map(h => h.calls), replayMatches: same
    };
    this.say('  result ' + JSON.stringify(this.report.result));
    if (!same) this.say('  REPLAY DIFFERS ' + JSON.stringify(again));
    this.step = 'settling';
    await send(e, 'rollup', 'close_round', make.closeRound(this.a, host.publicKey), [host]);
    let pot, home = false;
    for (let k = 0; k < 90; k++) { const [x, y] = await base.getMultipleAccountsInfo([this.a.table, this.a.pot]); home = x?.owner.equals(DIVE); pot = readPot(y.data); if (home && pot.paid) break; await sleep(1000); }
    if (!pot.paid) {
      this.say('  the automatic payout did not land; paying by hand');
      await send(base, 'solana', 'payout', make.payout(this.a, readTable((await base.getAccountInfo(this.a.table)).data).payees), [host], { mayFail: true });
      pot = readPot((await base.getAccountInfo(this.a.pot)).data);
    }
    const sigs = await base.getSignaturesForAddress(this.a.pot, { limit: 2 });
    this.payoutSig = sigs[0]?.signature;
    // every seat's payout, people's included, as the payout transaction itself moved it
    const payees = readTable((await base.getAccountInfo(this.a.table)).data).payees;
    let delta = null; for (let k = 0; k < 10 && this.payoutSig && !(delta = await moved(this.payoutSig).catch(() => null)); k++) await sleep(1000);
    const got = payees.map(p => delta?.[String(p)] ?? null);
    this.report.settlement = { tableHome: home, paid: pot.paid, payoutTx: this.payoutSig, got, expected: again.pay, matches: got.every((x, i) => x === again.pay[i]) };
    this.say('  settlement ' + JSON.stringify(this.report.settlement));
    this.report.seconds = (Date.now() - this.t0) / 1000;
    this.step = pot.paid ? 'paid' : 'unpaid';
    return same && this.report.settlement.matches;
  }
}
export { ledger };
