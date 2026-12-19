//! Dive's rules in whole numbers. There is no Solana code here: the on-chain program, the keeper's
//! bots, the tests and the browser replay all run this one file, so they cannot disagree.
//!
//! The reference is `src/engine.js`; `test/parity.js` checks that rounds played here come out like
//! rounds played there. Money and shares are in thousandths of a chip, heights in thousandths of a
//! point, and chances out of 2^32.
#![no_std]

use bytemuck::{Pod, Zeroable};

pub const SEATS: usize = 6;
pub const TPS: u16 = 4;
/// The climb lasts 60 seconds.
pub const TICKS: u16 = 60 * TPS;
/// Trading shuts at 45 seconds.
pub const CLOSE: u16 = 45 * TPS;
/// How long after a fall it can be called.
pub const CALL_WINDOW: u16 = 5 * TPS;
/// No round runs longer than this, counting the last call window.
pub const MAX_TICKS: u16 = TICKS + CALL_WINDOW;
/// `fell_at` for a climber who has not fallen.
pub const UP: u16 = u16::MAX;

pub const ONE: u64 = 1_000;
pub const CHIPS: u64 = 1_000 * ONE;
/// The part of the starting chips that is a loan, paid back at the end.
pub const LOAN: u64 = 500 * ONE;
/// One order.
pub const LOT: u64 = 100 * ONE;
/// Most chips in any one stock.
pub const CAP: u64 = 300 * ONE;
/// The two sides of each pool, 2,000 chips deep (sqrt(YES * NO)) at an opening price of exactly 0.40.
/// Exactly 3 : 2, because bots read prices by their first digit and 0.39999 is not 0.40.
pub const YES: u64 = 3 * 816_497;
pub const NO: u64 = 2 * 816_497;
/// The summit, 100 points.
pub const TOP: u32 = 100_000;
/// Points a tick: one a second climbing, two and a half pushing.
pub const CLIMB: u32 = 250;
pub const PUSH: u32 = 625;
/// A fall is a dive if you are short at least this many of your own shares.
pub const DIVE_MIN: i64 = 100 * ONE as i64;
/// A called diver pays the fine. One right caller wins at most the prize; the rest leaves the game.
pub const FINE: u64 = 200 * ONE;
pub const PRIZE: u64 = 100 * ONE;
/// A wrong caller pays this.
pub const WRONG: u64 = 100 * ONE;
/// Chance of a slip in one tick, by height band of 20 points: 1 - (1 - chance a second)^(1/4).
pub const SLIP_CLIMB: [u32; 5] = [2_149_096, 3_224_856, 5_378_805, 6_456_997, 8_615_825];
pub const SLIP_PUSH: [u32; 5] = [5_378_805, 9_696_464, 18_371_145, 31_482_989, 49_155_844];
/// Orders a player can have waiting.
pub const QUEUE: usize = 8;

/// SHA-256 over several pieces. The program passes the chain's own; everything else uses `Soft`.
pub trait Hasher {
    fn hashv(parts: &[&[u8]]) -> [u8; 32];
}

#[cfg(feature = "soft")]
pub struct Soft;

#[cfg(feature = "soft")]
impl Hasher for Soft {
    fn hashv(parts: &[&[u8]]) -> [u8; 32] {
        use sha2::{Digest, Sha256};
        let mut h = Sha256::new();
        for p in parts {
            h.update(p);
        }
        h.finalize().into()
    }
}

/// What everyone can see: the wall and the market.
#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable, Debug, PartialEq, Eq)]
pub struct Board {
    pub yes: [u64; SEATS],
    pub no: [u64; SEATS],
    pub height: [u32; SEATS],
    pub fell_at: [u16; SEATS],
    pub tick: u16,
    /// A bit per climber in each of these.
    pub fallen: u8,
    pub summit: u8,
    pub pushing: u8,
    /// Was pushing when they fell. Everyone saw it.
    pub fell_push: u8,
    pub over: u8,
    pub _pad: [u8; 5],
}

/// One player's secrets: chips, shares, and the inputs waiting for the next tick.
#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable, Debug, PartialEq, Eq)]
pub struct Hand {
    pub cash: u64,
    /// Shares in each stock: above zero is long, below zero is short.
    pub pos: [i64; SEATS],
    /// Chips put into each stock, towards the cap.
    pub spent: [u64; SEATS],
    /// Chips put in less chips handed back, for the score sheet.
    pub paid: [i64; SEATS],
    /// Orders waiting, oldest first. 0 is none, else `order(stock, buy)`.
    pub orders: [u8; QUEUE],
    pub push: u8,
    /// Let go at the next tick.
    pub drop: u8,
    /// Calls to make at the next tick, a bit per climber.
    pub want: u8,
    /// Calls made, a bit per climber.
    pub calls: u8,
    /// Fell while short enough on yourself.
    pub dived: u8,
    pub _pad: [u8; 3],
}

impl Board {
    pub fn new() -> Self {
        Board { yes: [YES; SEATS], no: [NO; SEATS], fell_at: [UP; SEATS], ..Zeroable::zeroed() }
    }
    pub fn fell(&self, j: usize) -> bool {
        self.fallen >> j & 1 == 1
    }
    /// Still on the wall and not at the top.
    pub fn live(&self, j: usize) -> bool {
        !self.fell(j) && self.summit >> j & 1 == 0
    }
    pub fn open(&self) -> bool {
        self.tick < CLOSE
    }
    /// Price in millionths, to the nearest: no / (yes + no).
    pub fn price(&self, j: usize) -> u32 {
        let (y, n) = (self.yes[j] as u128, self.no[j] as u128);
        ((n * 1_000_000 + (y + n) / 2) / (y + n)) as u32
    }
    /// What one share is worth at the end, in thousandths of a point out of `TOP`.
    pub fn value(&self, j: usize) -> u32 {
        if self.fell(j) { 0 } else { self.height[j] }
    }
}

impl Default for Board {
    fn default() -> Self {
        Self::new()
    }
}

impl Hand {
    pub fn new() -> Self {
        Hand { cash: CHIPS, ..Zeroable::zeroed() }
    }
    /// Short enough on yourself for a fall to be a dive.
    pub fn shorted(&self, me: usize) -> bool {
        self.pos[me] <= -DIVE_MIN
    }
    /// Adds an order to the back of the queue. False if it is full or the order is not real.
    pub fn queue(&mut self, code: u8) -> bool {
        if code == 0 || code as usize > SEATS * 2 {
            return false;
        }
        match self.orders.iter_mut().find(|o| **o == 0) {
            Some(slot) => {
                *slot = code;
                true
            }
            None => false,
        }
    }
    fn pop(&mut self) -> u8 {
        let o = self.orders[0];
        self.orders.copy_within(1.., 0);
        self.orders[QUEUE - 1] = 0;
        o
    }
}

impl Default for Hand {
    fn default() -> Self {
        Self::new()
    }
}

/// An order as one byte: 1 + stock * 2, plus 1 to buy.
pub const fn order(stock: usize, buy: bool) -> u8 {
    1 + stock as u8 * 2 + buy as u8
}

/// Who `me` may call right now.
pub fn can_call(b: &Board, h: &Hand, me: usize, j: usize) -> bool {
    me != j && b.fell(j) && h.calls >> j & 1 == 0 && b.over == 0 && b.tick < b.fell_at[j] + CALL_WINDOW
}

/// Fills one order against stock `j`'s pool: back the climber if `buy`, else short them.
/// False if it could not be filled. A long and a short of one stock cancel into chips at once.
pub fn trade(b: &mut Board, h: &mut Hand, j: usize, buy: bool) -> bool {
    if j >= SEATS || !b.live(j) || !b.open() {
        return false;
    }
    let a = LOT.min(h.cash).min(CAP.saturating_sub(h.spent[j]));
    if a < ONE {
        return false;
    }
    let (y, n, a128) = (b.yes[j] as u128, b.no[j] as u128, a as u128);
    let k = y * n;
    // The other side is rounded up, so the pool never shrinks and the trader never gets a share too many.
    let got = if buy {
        let (n2, y2) = (n + a128, (y * n).div_ceil(n + a128));
        debug_assert!(y2 * n2 >= k);
        b.no[j] = n2 as u64;
        b.yes[j] = y2 as u64;
        (a128 + y - y2) as u64
    } else {
        let (y2, n2) = (y + a128, (y * n).div_ceil(y + a128));
        debug_assert!(y2 * n2 >= k);
        b.yes[j] = y2 as u64;
        b.no[j] = n2 as u64;
        (a128 + n - n2) as u64
    };
    let was = h.pos[j];
    let back = if (buy && was < 0) || (!buy && was > 0) { was.unsigned_abs().min(got) } else { 0 };
    h.cash = h.cash + back - a;
    h.spent[j] += a;
    h.paid[j] += a as i64 - back as i64;
    h.pos[j] += if buy { got as i64 } else { -(got as i64) };
    true
}

/// What each seat did on one tick, as the program logs it for the replay:
/// bit 0 push, bit 1 let go, bits 2-5 the order filled or refused, bits 6-11 the calls made.
pub type Record = [u16; SEATS];

fn word(r: &[u8; 32], i: usize) -> u32 {
    u32::from_le_bytes([r[i * 4], r[i * 4 + 1], r[i * 4 + 2], r[i * 4 + 3]])
}

/// One quarter of a second. Takes the inputs waiting in each Hand and returns what was used.
/// Every tick rolls the same seven hashes, so a fall costs the same as a climb.
pub fn step<H: Hasher>(b: &mut Board, hands: &mut [&mut Hand; SEATS], seed: &[u8; 32]) -> Record {
    let mut rec = [0u16; SEATS];
    if b.over != 0 {
        return rec;
    }
    let t = b.tick;
    for i in 0..SEATS {
        let h = &mut *hands[i];
        let want = h.want;
        h.want = 0;
        for j in 0..SEATS {
            if want >> j & 1 == 1 && can_call(b, h, i, j) {
                h.calls |= 1 << j;
                rec[i] |= 1 << (6 + j);
            }
        }
    }
    if t < TICKS {
        let r = H::hashv(&[seed, &t.to_le_bytes(), &[255]]);
        if t % TPS == 0 && b.open() {
            // Orders fill once a second, in a shuffled seat order, so nobody is always first.
            let mut order = [0usize, 1, 2, 3, 4, 5];
            for i in (1..SEATS).rev() {
                order.swap(i, word(&r, i) as usize % (i + 1));
            }
            for i in order {
                let h = &mut *hands[i];
                let o = h.pop();
                if o != 0 {
                    rec[i] |= (o as u16) << 2;
                    let o = (o - 1) as usize;
                    trade(b, h, o / 2, o % 2 == 1);
                }
            }
        }
        let mut pushing = 0u8;
        for i in 0..SEATS {
            let h = &mut *hands[i];
            let r = H::hashv(&[seed, &t.to_le_bytes(), &[i as u8]]);
            let push = h.push & 1 == 1;
            rec[i] |= push as u16 | ((h.drop & 1) as u16) << 1;
            if !b.live(i) {
                continue;
            }
            let band = (b.height[i] / 20_000).min(4) as usize;
            let odds = if push { SLIP_PUSH[band] } else { SLIP_CLIMB[band] };
            // A jump and a slip land here the same way, and write the same flag to the wall.
            if h.drop & 1 == 1 || word(&r, 0) < odds {
                b.fallen |= 1 << i;
                b.fell_at[i] = t;
                b.fell_push |= (push as u8) << i;
                h.dived = h.shorted(i) as u8;
            } else {
                b.height[i] = (b.height[i] + if push { PUSH } else { CLIMB }).min(TOP);
                if b.height[i] >= TOP {
                    b.summit |= 1 << i;
                } else {
                    pushing |= (push as u8) << i;
                }
            }
        }
        b.pushing = pushing;
    }
    b.tick += 1;
    let racing = b.tick < TICKS && (0..SEATS).any(|i| b.live(i));
    let calling = (0..SEATS).any(|j| b.fell(j) && b.tick < b.fell_at[j] + CALL_WINDOW);
    if !racing && !calling {
        b.over = 1;
    }
    rec
}

/// The end of a round, for every seat.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Score {
    /// Cash plus what the shares are worth.
    pub chips: [u64; SEATS],
    /// Fines paid and prizes won by calling, plus or minus.
    pub calls: [i64; SEATS],
    /// Chips left after the calls and the loan. The pot is split by these.
    pub left: [u64; SEATS],
}

/// Scores a finished round. The reference is `Round.finish` in `src/engine.js`.
pub fn score(b: &Board, hands: &[&Hand; SEATS]) -> Score {
    let mut s = Score::default();
    for (i, h) in hands.iter().enumerate() {
        let mut c = h.cash;
        for j in 0..SEATS {
            let (q, v) = (h.pos[j], b.value(j) as u64);
            let per = if q > 0 { v } else { TOP as u64 - v };
            c += (q.unsigned_abs() as u128 * per as u128 / TOP as u128) as u64;
        }
        s.chips[i] = c;
    }
    for j in 0..SEATS {
        if !b.fell(j) {
            continue;
        }
        let callers = (0..SEATS).filter(|&i| i != j && hands[i].calls >> j & 1 == 1);
        let n = callers.clone().count() as u64;
        if n == 0 {
            continue;
        }
        if hands[j].dived == 1 {
            let fine = FINE.min(s.chips[j]);
            s.calls[j] -= fine as i64;
            // What nobody wins leaves the game.
            for i in callers {
                s.calls[i] += PRIZE.min(fine / n) as i64;
            }
        } else {
            for i in callers {
                s.calls[i] -= WRONG.min(s.chips[i]) as i64;
            }
        }
    }
    for i in 0..SEATS {
        s.left[i] = (s.chips[i] as i128 + s.calls[i] as i128 - LOAN as i128).max(0) as u64;
    }
    s
}

/// Splits a pot by chips left. If nobody has a chip left, every entry goes back.
/// Rounding dust goes to the seat with the most chips, so the parts always add up to the pot.
pub fn split(pot: u64, left: &[u64; SEATS]) -> [u64; SEATS] {
    let total: u128 = left.iter().map(|&x| x as u128).sum();
    let mut out = [0u64; SEATS];
    if total < ONE as u128 {
        out = [pot / SEATS as u64; SEATS];
    } else {
        for i in 0..SEATS {
            out[i] = (pot as u128 * left[i] as u128 / total) as u64;
        }
    }
    let dust = pot - out.iter().sum::<u64>();
    let top = (0..SEATS).fold(0, |m, i| if left[i] > left[m] { i } else { m });
    out[top] += dust;
    out
}

/// Plays a round again from its seed and its input log, one `Record` per tick.
pub fn replay<H: Hasher>(seed: &[u8; 32], log: &[Record]) -> (Board, [Hand; SEATS]) {
    let mut b = Board::new();
    let mut hands = [Hand::new(); SEATS];
    for rec in log {
        if b.over != 0 {
            break;
        }
        for (h, &r) in hands.iter_mut().zip(rec) {
            h.push = (r & 1) as u8;
            h.drop = (r >> 1 & 1) as u8;
            h.orders = [0; QUEUE];
            h.orders[0] = (r >> 2 & 15) as u8;
            h.want = (r >> 6 & 63) as u8;
        }
        let [h0, h1, h2, h3, h4, h5] = &mut hands;
        step::<H>(&mut b, &mut [h0, h1, h2, h3, h4, h5], seed);
    }
    (b, hands)
}

#[cfg(all(test, feature = "soft"))]
mod tests {
    use super::*;

    fn run(b: &mut Board, hands: &mut [Hand; SEATS], seed: &[u8; 32]) -> Record {
        let [h0, h1, h2, h3, h4, h5] = hands;
        step::<Soft>(b, &mut [h0, h1, h2, h3, h4, h5], seed)
    }

    fn refs(hands: &[Hand; SEATS]) -> [&Hand; SEATS] {
        let [h0, h1, h2, h3, h4, h5] = hands;
        [h0, h1, h2, h3, h4, h5]
    }

    /// A seed whose first tick rolls no slip for anyone, found by search so tests are steady.
    fn calm() -> [u8; 32] {
        for s in 0u8..=255 {
            let seed = [s; 32];
            let safe = (0..SEATS as u8).all(|i| word(&Soft::hashv(&[&seed, &0u16.to_le_bytes(), &[i]]), 0) > SLIP_PUSH[4]);
            if safe {
                return seed;
            }
        }
        unreachable!()
    }

    #[test]
    fn opening_price_is_forty() {
        assert_eq!(Board::new().price(0), 400_000);
    }

    #[test]
    fn pools_never_shrink() {
        let mut b = Board::new();
        let mut hands = [Hand::new(); SEATS];
        let k0 = b.yes[0] as u128 * b.no[0] as u128;
        for (n, buy) in [true, false, false, true, false, true, true, false].iter().enumerate() {
            assert!(trade(&mut b, &mut hands[n % SEATS], 0, *buy));
            assert!(b.yes[0] as u128 * b.no[0] as u128 >= k0);
        }
    }

    #[test]
    fn the_cap_holds() {
        let mut b = Board::new();
        let mut h = Hand::new();
        for _ in 0..3 {
            assert!(trade(&mut b, &mut h, 1, true));
        }
        assert!(!trade(&mut b, &mut h, 1, true), "a fourth order in one stock must be refused");
        assert_eq!(h.spent[1], CAP);
        assert_eq!(h.cash, CHIPS - CAP);
    }

    #[test]
    fn long_and_short_cancel_into_chips() {
        let mut b = Board::new();
        let mut h = Hand::new();
        trade(&mut b, &mut h, 2, false);
        let short = h.pos[2];
        trade(&mut b, &mut h, 2, true);
        assert!(h.pos[2] > short, "buying back must shrink the short");
        assert!(h.cash > CHIPS - 2 * LOT, "the matched shares must come back as chips");
    }

    #[test]
    fn a_wipeout_returns_every_entry() {
        assert_eq!(split(6_000, &[0; SEATS]), [1_000; SEATS]);
        assert_eq!(split(6_000, &[999, 0, 0, 0, 0, 0]), [1_000; SEATS]);
    }

    #[test]
    fn the_split_adds_up() {
        let left = [123_456, 0, 7, 999_999, 31, 500_000];
        let pay = split(6_000_000_007, &left);
        assert_eq!(pay.iter().sum::<u64>(), 6_000_000_007);
        assert!(pay[3] > pay[5] && pay[5] > pay[0] && pay[1] == 0);
    }

    /// Leftovers from a short that was bought back are not a dive. One full short order is, at any price.
    #[test]
    fn what_counts_as_a_dive() {
        let falls = |orders: &[bool], crash: bool| {
            let mut b = Board::new();
            let mut hands = [Hand::new(); SEATS];
            if crash {
                for i in 1..SEATS {
                    for _ in 0..3 {
                        trade(&mut b, &mut hands[i], 0, false);
                    }
                }
            }
            for &buy in orders {
                trade(&mut b, &mut hands[0], 0, buy);
            }
            hands[0].drop = 1;
            run(&mut b, &mut hands, &calm());
            assert!(b.fell(0));
            hands[0].dived == 1
        };
        assert!(!falls(&[false, false, true], false), "a short that was mostly bought back must not count");
        assert!(falls(&[false], false), "one full short order must count");
        assert!(falls(&[false], true), "one full short order must count after the price has crashed");
    }

    /// A called diver pays the whole fine. No caller wins more than the prize, and the rest leaves the game.
    #[test]
    fn calls_pay_right() {
        for callers in [1usize, 2, 3, 5] {
            let mut b = Board::new();
            let mut hands = [Hand::new(); SEATS];
            trade(&mut b, &mut hands[0], 0, false);
            hands[0].drop = 1;
            let seed = calm();
            run(&mut b, &mut hands, &seed);
            for i in 1..=callers {
                hands[i].want = 1;
            }
            while b.over == 0 {
                for h in hands.iter_mut() {
                    h.drop = 1;
                }
                run(&mut b, &mut hands, &seed);
            }
            let s = score(&b, &refs(&hands));
            let won = PRIZE.min(FINE / callers as u64) as i64;
            assert_eq!(s.calls[0], -(FINE as i64), "{callers} callers");
            for i in 1..=callers {
                assert_eq!(s.calls[i], won, "{callers} callers");
            }
        }
    }

    #[test]
    fn wrong_calls_cost_and_late_calls_do_nothing() {
        let mut b = Board::new();
        let mut hands = [Hand::new(); SEATS];
        hands[0].drop = 1;
        let seed = calm();
        run(&mut b, &mut hands, &seed);
        hands[1].want = 1; // in time: a wrong call, since seat 0 held no short
        run(&mut b, &mut hands, &seed);
        while b.tick < CALL_WINDOW {
            run(&mut b, &mut hands, &seed);
        }
        hands[2].want = 1; // too late
        let rec = run(&mut b, &mut hands, &seed);
        assert_eq!(hands[1].calls, 1);
        assert_eq!(hands[2].calls, 0);
        assert_eq!(rec[2] >> 6, 0);
    }

    #[test]
    fn a_round_ends_and_replays_exactly() {
        for s in 0u8..40 {
            let seed = [s; 32];
            let mut b = Board::new();
            let mut hands = [Hand::new(); SEATS];
            let mut log = [[0u16; SEATS]; MAX_TICKS as usize];
            let mut n = 0;
            while b.over == 0 {
                let t = b.tick as usize;
                for (i, h) in hands.iter_mut().enumerate() {
                    h.push = ((t / 7 + i + s as usize) % 3 == 0) as u8;
                    if t % 4 == 0 {
                        h.queue(order((i + t / 4) % SEATS, (t + i) % 3 != 0));
                    }
                    if i == s as usize % SEATS && t == 150 {
                        h.drop = 1;
                    }
                    for j in 0..SEATS {
                        if (t + i + j) % 11 == 0 {
                            h.want |= 1 << j;
                        }
                    }
                }
                log[n] = run(&mut b, &mut hands, &seed);
                n += 1;
                assert!(n <= MAX_TICKS as usize, "a round ran too long");
            }
            for h in &hands {
                assert!(h.spent.iter().all(|&x| x <= CAP));
            }
            let (b2, h2) = replay::<Soft>(&seed, &log[..n]);
            assert_eq!(b2, b, "seed {s}: the wall replayed differently");
            assert_eq!(score(&b2, &refs(&h2)), score(&b, &refs(&hands)), "seed {s}: the score replayed differently");
        }
    }
}
