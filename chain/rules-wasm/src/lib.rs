//! The rules for JavaScript: one round at a time, through plain functions on numbers.
//! Build: `cargo build --release --target wasm32-unknown-unknown -p dive-rules-wasm` in `chain/`.
#![cfg_attr(target_arch = "wasm32", no_std)]
#![allow(static_mut_refs)]

use dive_rules::*;

#[cfg(target_arch = "wasm32")]
#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}

struct Game {
    board: Board,
    hands: [Hand; SEATS],
    seed: [u8; 32],
    score: Score,
    pay: [u64; SEATS],
    log: [Record; MAX_TICKS as usize],
}

// The module runs on one thread, and JavaScript calls one function at a time.
static mut G: Game = Game {
    board: Board { yes: [YES; SEATS], no: [NO; SEATS], height: [0; SEATS], fell_at: [UP; SEATS], tick: 0, fallen: 0, summit: 0, pushing: 0, fell_push: 0, over: 0, _pad: [0; 5] },
    hands: [Hand { cash: CHIPS, pos: [0; SEATS], spent: [0; SEATS], paid: [0; SEATS], orders: [0; QUEUE], push: 0, drop: 0, want: 0, calls: 0, dived: 0, _pad: [0; 3] }; SEATS],
    seed: [0; 32],
    score: Score { chips: [0; SEATS], calls: [0; SEATS], left: [0; SEATS] },
    pay: [0; SEATS],
    log: [[0; SEATS]; MAX_TICKS as usize],
};

fn g() -> &'static mut Game {
    unsafe { &mut G }
}

/// Where JavaScript writes the 32-byte seed before `reset`.
#[no_mangle]
pub extern "C" fn seed_ptr() -> *mut u8 {
    g().seed.as_mut_ptr()
}

/// Where JavaScript writes a round's input log before `replay`: six u16 per tick.
#[no_mangle]
pub extern "C" fn log_ptr() -> *mut u16 {
    g().log.as_mut_ptr() as *mut u16
}

#[no_mangle]
pub extern "C" fn reset() {
    let g = g();
    g.board = Board::new();
    g.hands = [Hand::new(); SEATS];
    g.score = Score::default();
    g.pay = [0; SEATS];
}

#[no_mangle]
pub extern "C" fn set_push(i: u32, on: u32) {
    g().hands[i as usize].push = (on != 0) as u8;
}

#[no_mangle]
pub extern "C" fn let_go(i: u32) {
    g().hands[i as usize].drop = 1;
}

/// Queues an order. 1 if it was taken.
#[no_mangle]
pub extern "C" fn queue(i: u32, j: u32, buy: u32) -> u32 {
    if j as usize >= SEATS {
        return 0;
    }
    g().hands[i as usize].queue(order(j as usize, buy != 0)) as u32
}

/// Asks to call climber j at the next tick.
#[no_mangle]
pub extern "C" fn want(i: u32, j: u32) {
    g().hands[i as usize].want |= 1 << (j % SEATS as u32);
}

#[no_mangle]
pub extern "C" fn can_call(i: u32, j: u32) -> u32 {
    let g = g();
    let (i, j) = (i as usize, j as usize);
    (j < SEATS && g.hands[i].want >> j & 1 == 0 && dive_rules::can_call(&g.board, &g.hands[i], i, j)) as u32
}

/// One tick. Its record goes into the log at the tick it was played.
#[no_mangle]
pub extern "C" fn step() {
    let g = g();
    let t = g.board.tick as usize;
    let [h0, h1, h2, h3, h4, h5] = &mut g.hands;
    let rec = dive_rules::step::<Soft>(&mut g.board, &mut [h0, h1, h2, h3, h4, h5], &g.seed);
    if t < MAX_TICKS as usize {
        g.log[t] = rec;
    }
}

/// Scores the round and splits a pot of `pot` units. Read the results with `left`, `chips`, `calls`, `pay`.
#[no_mangle]
pub extern "C" fn finish(pot: u64) {
    let g = g();
    let [h0, h1, h2, h3, h4, h5] = &g.hands;
    g.score = score(&g.board, &[h0, h1, h2, h3, h4, h5]);
    g.pay = split(pot, &g.score.left);
}

/// Plays `ticks` ticks of the log at `log_ptr` from the seed at `seed_ptr`, then scores it.
#[no_mangle]
pub extern "C" fn replay(ticks: u32, pot: u64) {
    let g = g();
    let n = (ticks as usize).min(MAX_TICKS as usize);
    let (b, h) = dive_rules::replay::<Soft>(&g.seed, &g.log[..n]);
    g.board = b;
    g.hands = h;
    finish(pot);
}

// Reading the round. Money and shares are in thousandths of a chip, heights in thousandths of a point.
#[no_mangle]
pub extern "C" fn tick() -> u32 { g().board.tick as u32 }
#[no_mangle]
pub extern "C" fn over() -> u32 { g().board.over as u32 }
#[no_mangle]
pub extern "C" fn height(j: u32) -> u32 { g().board.height[j as usize] }
#[no_mangle]
pub extern "C" fn fell_at(j: u32) -> i32 { let f = g().board.fell_at[j as usize]; if f == UP { -1 } else { f as i32 } }
#[no_mangle]
pub extern "C" fn summit(j: u32) -> u32 { (g().board.summit >> j & 1) as u32 }
#[no_mangle]
pub extern "C" fn pushing(j: u32) -> u32 { (g().board.pushing >> j & 1) as u32 }
#[no_mangle]
pub extern "C" fn fell_push(j: u32) -> u32 { (g().board.fell_push >> j & 1) as u32 }
#[no_mangle]
pub extern "C" fn pool_yes(j: u32) -> u64 { g().board.yes[j as usize] }
#[no_mangle]
pub extern "C" fn pool_no(j: u32) -> u64 { g().board.no[j as usize] }
#[no_mangle]
pub extern "C" fn cash(i: u32) -> u64 { g().hands[i as usize].cash }
#[no_mangle]
pub extern "C" fn pos(i: u32, j: u32) -> i64 { g().hands[i as usize].pos[j as usize] }
#[no_mangle]
pub extern "C" fn spent(i: u32, j: u32) -> u64 { g().hands[i as usize].spent[j as usize] }
#[no_mangle]
pub extern "C" fn paid(i: u32, j: u32) -> i64 { g().hands[i as usize].paid[j as usize] }
#[no_mangle]
pub extern "C" fn called(i: u32, j: u32) -> u32 { (g().hands[i as usize].calls >> j & 1) as u32 }
#[no_mangle]
pub extern "C" fn dived(i: u32) -> u32 { g().hands[i as usize].dived as u32 }
#[no_mangle]
pub extern "C" fn waiting(i: u32) -> u32 { g().hands[i as usize].orders.iter().filter(|&&o| o != 0).count() as u32 }
#[no_mangle]
pub extern "C" fn chips(i: u32) -> u64 { g().score.chips[i as usize] }
#[no_mangle]
pub extern "C" fn calls(i: u32) -> i64 { g().score.calls[i as usize] }
#[no_mangle]
pub extern "C" fn left(i: u32) -> u64 { g().score.left[i as usize] }
#[no_mangle]
pub extern "C" fn pay(i: u32) -> u64 { g().pay[i as usize] }
