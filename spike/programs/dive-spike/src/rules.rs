//! Dive's rules in whole numbers, enough of them to make a tick cost what a real one would.
//! Money and shares are in thousandths. Heights are in thousandths of a point.
//! The reference is src/engine.js.

use anchor_lang::prelude::*;
use solana_sha256_hasher::hashv;

pub const SEATS: usize = 6;
pub const TPS: u32 = 4;
pub const TICKS: u32 = 60 * TPS;
pub const CLOSE: u32 = 45 * TPS;
pub const CHIPS: u64 = 1_000_000;
pub const LOAN: u64 = 500_000;
pub const LOT: u64 = 100_000;
pub const CAP: u64 = 300_000;
pub const YES: u64 = 2_449_490;
pub const NO: u64 = 1_632_993;
pub const TOP: u32 = 100_000;
pub const DIVE_MIN: i64 = 100_000;
pub const FINE: u64 = 200_000;
pub const PRIZE: u64 = 100_000;
pub const WRONG: u64 = 100_000;
/// Chance of a slip in one tick, out of 2^32, by height band.
const CLIMB: [u32; 5] = [2_149_096, 3_224_856, 5_378_805, 6_456_997, 8_615_825];
const PUSH: [u32; 5] = [5_378_805, 9_696_464, 18_371_145, 31_482_989, 49_155_844];

/// Public. The only game account that exists on Solana.
#[account(zero_copy)]
#[derive(InitSpace)]
pub struct Table {
    pub id: u64,
    pub yes: [u64; SEATS],
    pub no: [u64; SEATS],
    pub chips: [u64; SEATS], // final chips, zero until the bell
    pub first_slot: u64,
    pub last_slot: u64,
    pub host: Pubkey,
    pub mint: Pubkey,
    pub crank: Pubkey,
    pub probe: [u8; 32], // only used to prove the observer's tools work
    pub wallets: [Pubkey; SEATS],
    pub payees: [Pubkey; SEATS],
    pub height: [u32; SEATS],
    pub price: [u32; SEATS],
    pub tick: u32,
    pub max_gap: u32,
    pub trades: u32,
    pub fell_at: [u16; SEATS],
    pub fallen: u8,
    pub pushing: u8,
    pub phase: u8,
    pub bump: u8,
    pub stress: u8, // 1 = all six seats trade on every tick, for the compute test
    pub kind: u8,   // 1 = started by Hydra, 2 = by the older ScheduleTask, 3 = by the host
    pub pad: [u8; 10],
}

pub const OPEN: u8 = 0;
pub const SEEDED: u8 = 1;
pub const PLAYING: u8 = 2;
pub const BELL: u8 = 3;
pub const FINAL: u8 = 4;

/// Private, and nobody is on the list.
#[account(zero_copy)]
#[derive(InitSpace)]
pub struct Sealed {
    pub table: Pubkey,
    pub vrf: [u8; 32],
    pub seed: [u8; 32],
    pub salts: [[u8; 32]; SEATS],
    pub has_vrf: u8,
    pub salted: u8, // bit per seat
    pub bump: u8,
    pub pad: u8,
    pub log: [u8; 6 * 240], // what every seat did on every tick
}

/// Private to one player.
#[account(zero_copy)]
#[derive(InitSpace)]
pub struct Seat {
    pub cash: u64,
    pub pos: [i64; SEATS],
    pub spent: [u64; SEATS],
    pub table: Pubkey,
    pub wallet: Pubkey,
    pub index: u8,
    pub order: u8, // 0 none, else 1 + stock * 2 + (1 if buying)
    pub push: u8,
    pub drop: u8,
    pub calls: u8,
    pub dived: u8,
    pub bump: u8,
    pub pad: u8,
}

fn draw(seed: &[u8; 32], tick: u32, lane: u8) -> [u8; 32] {
    hashv(&[seed, &tick.to_le_bytes(), &[lane]]).to_bytes()
}

/// side: true buys, false shorts. Returns false if the order could not be filled.
fn trade(t: &mut Table, s: &mut Seat, j: usize, buy: bool) -> bool {
    let a = LOT.min(s.cash).min(CAP.saturating_sub(s.spent[j]));
    if a < 1_000 || t.fallen >> j & 1 == 1 || t.height[j] >= TOP {
        return false;
    }
    let k = t.yes[j] * t.no[j];
    let got = if buy {
        t.no[j] += a;
        let yes = k / t.no[j];
        let got = a + t.yes[j] - yes;
        t.yes[j] = yes;
        got
    } else {
        t.yes[j] += a;
        let no = k / t.yes[j];
        let got = a + t.no[j] - no;
        t.no[j] = no;
        got
    };
    let was = s.pos[j];
    let back = if (was < 0) == buy { was.unsigned_abs().min(got) } else { 0 };
    s.cash = s.cash + back - a;
    s.spent[j] += a;
    s.pos[j] += if buy { got as i64 } else { -(got as i64) };
    t.price[j] = (t.no[j] * 1_000_000 / (t.yes[j] + t.no[j])) as u32;
    true
}

/// One quarter of a second.
pub fn step(t: &mut Table, sealed: &mut Sealed, seats: &mut [&mut Seat; SEATS]) {
    let tick = t.tick;
    if (tick % TPS == 0 || t.stress == 1) && tick < CLOSE {
        let r = draw(&sealed.seed, tick, 255);
        let mut order = [0usize, 1, 2, 3, 4, 5];
        for i in (1..SEATS).rev() {
            order.swap(i, r[i] as usize % (i + 1));
        }
        for i in order {
            let s = &mut *seats[i];
            if t.stress == 1 {
                // Keep every seat solvent so all six orders really fill, on alternating sides.
                let buy = (tick + i as u32) % 2 == 0;
                s.cash = s.cash.max(LOT);
                s.spent[(i + 1) % SEATS] = 0;
                s.order = 1 + ((i + 1) % SEATS) as u8 * 2 + buy as u8;
            }
            if s.order > 0 {
                let o = (s.order - 1) as usize;
                if trade(t, s, (o / 2) % SEATS, o % 2 == 1) {
                    t.trades += 1;
                }
                s.order = 0;
            }
        }
    }
    let mut pushing = 0u8;
    for i in 0..SEATS {
        let s = &mut *seats[i];
        sealed.log[tick as usize * SEATS + i] = s.push | s.drop << 1 | s.calls << 2;
        let r = draw(&sealed.seed, tick, i as u8); // always rolled, so a tick costs the same
        if t.fallen >> i & 1 == 1 || t.height[i] >= TOP {
            continue;
        }
        let band = (t.height[i] / 20_000).min(4) as usize;
        let odds = if s.push == 1 { PUSH[band] } else { CLIMB[band] };
        let slip = u32::from_le_bytes([r[0], r[1], r[2], r[3]]) < odds && t.stress == 0;
        if s.drop == 1 || slip {
            t.fallen |= 1 << i;
            t.fell_at[i] = tick as u16;
            s.dived = (s.pos[i] <= -DIVE_MIN) as u8;
        } else {
            pushing |= s.push << i;
            t.height[i] = (t.height[i] + if s.push == 1 { 625 } else { 250 }).min(TOP);
        }
    }
    t.pushing = pushing;
    t.tick += 1;
    if t.tick >= TICKS {
        t.phase = BELL;
    }
}

/// Final chips for every seat, after fines and the loan.
pub fn score(t: &mut Table, seats: &[&Seat; SEATS]) {
    let value = |j: usize| if t.fallen >> j & 1 == 1 { 0 } else { t.height[j] as u64 };
    let mut chips = [0u64; SEATS];
    for i in 0..SEATS {
        chips[i] = seats[i].cash;
        for j in 0..SEATS {
            let (q, v) = (seats[i].pos[j], value(j));
            let per = if q > 0 { v } else { TOP as u64 - v };
            chips[i] += q.unsigned_abs() * per / TOP as u64;
        }
    }
    let mut won = [0u64; SEATS];
    let mut lost = [0u64; SEATS];
    for j in 0..SEATS {
        let callers = (0..SEATS).filter(|&i| i != j && seats[i].calls >> j & 1 == 1).count() as u64;
        if t.fallen >> j & 1 == 0 || callers == 0 {
            continue;
        }
        let fine = FINE.min(chips[j]);
        if seats[j].dived == 1 {
            lost[j] += fine;
        }
        for i in 0..SEATS {
            if i != j && seats[i].calls >> j & 1 == 1 {
                if seats[j].dived == 1 {
                    won[i] += PRIZE.min(fine / callers);
                } else {
                    lost[i] += WRONG.min(chips[i]);
                }
            }
        }
    }
    for i in 0..SEATS {
        t.chips[i] = (chips[i] + won[i]).saturating_sub(lost[i] + LOAN);
    }
}
