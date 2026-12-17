# Dive

A 60-second party game. Six climbers race up a cliff while everyone secretly buys and shorts each other's stock, including their own. Short yourself, then let go: that is a dive, and it looks like a slip.

It is an entry for **Solana Blitz v11** (MagicBlock). Theme: "Play the Market: Entertainment Finance". Submissions close **22 Dec 2026, 15:30 IST**. The one requirement is to build with something in the MagicBlock stack.

Read `docs/design.md` before any on-chain work. It holds the full rules, why each rule exists, the accounts, the instructions and the risks.

## Where things are

- `src/engine.js`: the rules and the bots. No page, clock or network code. `RULES` at the top holds every number.
- `src/page.html`: the whole game page: drawing, controls, results, and live tables.
- `src/crowd.json`: what the simulated crowd learned about prices. The bots use it.
- `test/balance.js`: plays thousands of rounds on the real engine and reports balance.
- `sim/crowd.c`: the rule simulator that lets a crowd adapt to exploits. Research code, not part of the game.
- `web/`: built output. Never edit it by hand.

## Commands

- `npm run dev`: build and serve at http://localhost:5173
- `npm test`: accounting checks and the balance report. Run it after any change to `src/engine.js`.
- `npm run build`: write `web/index.html`
- Simulator: `gcc -O3 sim/crowd.c -o sim/crowd -lm`, then `DO=12 MIX=1 sim/crowd L=2000 P0=0.4 SELF=300 CAPALL=1 FIX=200 ACC=100 PRIZE=100 DIVE=100 BURN=1 OWE=500 SEED=31`

There are no npm dependencies. Needs Node 18 or newer.

## Where it stands

Working: solo rounds against bots, half-speed mode, calling dives, the reveal and the results screen. No blockchain in the game yet, but a devnet spike (`spike/`, results in `docs/spike.md`) has proven the on-chain design works end to end.

"Play with friends" uses a live-connection feature of Claude artifacts (`window.claude`), so the button stays hidden when the page runs locally. Real multiplayer comes with the on-chain version.

## Known problems, in order

1. **New players don't follow the numbers.** In play-testing, buy, short and price all needed explaining. The results breakdown and the "finishes at N if they don't fall" number on each card are in, and so are win amounts on every bet button, coloured ropes for your bets, a "Plan dive" button and a short results screen. Still planned: teaching one action per round.
2. **Shorting yourself at 32 seconds and jumping at 40 still pays about 1.2x** against the bots. It was 1.47x before they learned to suspect mid-round falls.
3. **A reader trained on thousands of bot rounds still makes about 1.2x.** The two hand-written readers in the balance report make 1.05x and 1.13x. Aim to keep those under 1.15x.

## Rules that were tested and should not be undone lightly

- The pot is split by chips. Winner-takes-all let two colluding friends make about 2.2x each.
- At most 300 chips in any one stock. Without a limit or a penalty, 92% of climbers fell.
- A dive needs at least 100 shares short (`diveMin`). Any lower and leftovers from a bought-back short get fined.
- One right caller wins at most 100 (`prize`), and the rest of the fine leaves the game. Without the cap, calling every fall paid. Raising the cost of a wrong call instead helped colluding friends.
- Bots spread their chips over the whole market, and divers short themselves while others are buying. When they bet in bursts, a price drop gave every diver away.
- Wrong-call chips leave the game. Paying them to the faller made collusion profitable.
- If nobody has chips left after the loan, every entry is returned. Otherwise the payout divides by zero.

## On-chain plan

The spike is done: a throwaway devnet program answered the design's open questions yes. Read `docs/spike.md` before the full build. Next: build `open_table` through `payout`, reusing the spike's `spike/` code where it helps.

- Versions that compile and run on devnet (17 Dec 2026): `ephemeral-rollups-sdk` 0.18.2 with Anchor **1.1.2** (not 1.0.2 — too old for this SDK), `hydra-api` 0.2.2. Devnet rollup runs validator 2.1.3. SDK 0.20.1 is newer but needs Anchor ≥ 1.2.2 and is untested. Check for newer releases before pinning.
- Deploys must be SBPF v3: `cargo-build-sbf --tools-version v1.54 --arch v3`. The Solana CLI here (3.1.10) cannot deploy a v3 object, so `spike/deploy.mjs` deploys through the loader directly. Upgrading the CLI would remove that workaround.
- The Hydra crank drives ticks at 4/s. ScheduleTask is forwarded to Hydra on this validator, so it is **not** an independent fallback; the fallback is a host-driven tick. Schedule the crank for only the ticks a round needs, or cancel it at reveal.
- `payout` is permissionless, guarded by one `paid` flag: anyone can finish a stuck round, and it pays at most once. Keep that.
- One vector is still unconfirmed: whether MagicBlock's own crank/VRF services could be made to read a private account. Ask MagicBlock before the full build.
- Secrets live in private accounts on MagicBlock's private rollup. Never log game state from the program.
- The entry tokens stay in a vault on Solana that is never delegated.
- The rules must end up in one Rust library shared by the program, the bots and the browser. `src/engine.js` is the reference, and `test/balance.js` gives the numbers to match. Use whole-number maths there.
- **Devnet and test tokens only.** India has banned real-money online games since 1 May 2026, and a court challenge was pending when last checked. Do not add real stakes or mainnet money without legal advice.

## Working style

- Change one rule at a time, then run `npm test` and compare.
- Label bots as bots in the interface.
- Plain words in the interface. It has to work on a 360px phone.
