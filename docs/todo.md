# Dive: to-do

The running list for the project. Check things off here as they land. Deadline: **22 Dec 2026, 15:30 IST**.
Three living docs sit behind this one: `design.md` (rules + architecture), `spike.md` (what devnet proved), this file (what's left).

Legend: `[ ]` to do · `[~]` in progress · `[x]` done · 🔒 frozen, don't touch without reason.

---

## Done

- [x] Browser prototype: solo rounds vs bots, half-speed mode, dives, calls, reveal, results screen.
- [x] Balance frozen — self-dive ~1.20x, hand readers 1.05x / 1.13x (`npm test`). 🔒 No more tuning unless broken.
- [x] Results breakdown + "finishes at N if they don't fall" on each card (known problem #1, partial).
- [x] Devnet spike: all four design questions answered yes on real transactions (`spike.md`).
- [x] Git repo, `.gitignore`, two commits.

## Now — beautify and make it more fun (no rule changes)

Visual and game-feel only. Must stay plain-worded and work at 360px. Rebuild with `npm run build`; `npm test` must stay green (engine untouched).

- [~] Atmosphere on the cliff: sun glow, parallax mountains, drifting clouds, haze, summit snowfall.
- [~] Game feel / juice: screen shake on a fall, push dust, summit sparkle, fall impact, mobile haptics.
- [x] **Clarity + fun pass (review items 1, 2, 3, 5):**
  - Your money on the wall: ropes go green (backed) or red (shorted); "+82" / "−100" floats up when a fall, a summit or the finish changes your money, with a cash or loss sound.
  - Buttons say what 100 chips would win ("Back +73", "Short +64"); cards show each position as "Backed +4" / "Shorted −29"; purse is one line ("You're up 40 · Cash to bet 500"), the loan only on results.
  - "Plan dive" on your own card; the let-go button becomes "Hold to dive · +84 if nobody calls it" once you're short enough.
  - Results: "2nd of 6 · 1.12x", the three things that mattered most, best / average / profit streak, Play again focused; the full sheet is folded away.
- [ ] Review item 4: make each fall a moment — "Slip or dive?" with a public clue (price drop before the fall). Measure reader returns with `npm test` before shipping.
- [ ] Review item 6: teach one action per round (climb and back yourself → bet on others → the dive). Replaces the "guided first round".
- [ ] Danger read near the top: telegraph the higher slip chance so the risk is visible (also helps new players).
- [ ] Summit goal marker at height 100.
- [ ] Price-flag feedback: a flash when a climber's price jumps, so market moves read on the wall.
- [ ] Winner celebration on the results card (good for the demo video).
- [ ] Character pass: climbers more expressive / readable at small size (taste call — confirm direction).
- [ ] Decide how far to take the art vs. keep the clean flat look.

## Next — the on-chain game (`open_table` → `payout`)

Program `7zZyyVkyvWXLHQfah1sbQK6tTKETEoKPzUekEUNu79C` on devnet. Code in `chain/`.

- [x] **Shared rules crate** (`chain/rules`): whole-number rules with no Solana code, also built to WebAssembly (`chain/rules-wasm`). `npm run parity` plays 6,000 bot rounds on it and on `src/engine.js` and checks every number agrees within chance, and that every round replays exactly from its seed and log. Found and fixed one real difference: the opening price must be exactly 0.40 (bots read prices by first digit).
- [x] `open_table` / `join` / `start`: entry tokens into the never-delegated vault, roster with a signing key per seat and a bot label, Table delegated only to the TEE validator (hard-coded).
- [x] Round instructions: `seal` → `seat` → `salt` → `roll` (VRF into Sealed; only "seeded" reaches the Table) → `begin` (Hydra crank sized to the round) → `tick` / `tick_by_host` → `act`.
- [x] `reveal` + `close_round` + `payout` + `refund`: scores with the shared crate, copies the final hands, seed and input log into the Table (so the proof lives on Solana), opens Sealed and Seats, commits and pays from the vault. `payout` and `refund` are permissionless, share the one `paid` flag, and refund opens 20 minutes after the table opened, only if the round never finished.
- [x] First full devnet round with six bots (`chain/results/round-1797507836.json`): 244 ticks at 4/s, 726 moves accepted, the replay matched the on-chain score, and the automatic payout matched the replay to the unit. About 0.03 devnet SOL a round.
- [x] `refund` on devnet (`npm run refund-test` in `chain/`, about 21 minutes): refused before the timeout, then returned all three entries exactly, and set `paid` so `payout` can't follow it.
- [x] Host clock as the fallback (`npm run round -- ticks=host`): the program takes `tick_by_host` only when the table has no crank or the crank has been silent for 100 rollup slots (about a second), and never faster than one tick per 20 slots, so the host can't rush a round. Played a full round on it at 4/s with the replay and payout matching. Each host tick needs a fresh blockhash: the instruction has nothing random in it, so a repeat inside one blockhash is refused as a duplicate.
- [x] Keeper server (`chain/keeper.mjs`): serves the game, funds each visitor's throwaway browser key with test tokens, seats them at a random seat, fills the rest with labelled bots (the same `Bot` as solo play), drives the table to payout, and refunds tables that never finish. At most 3 tables at once.
- [x] On-chain mode in the page: "Play on Solana devnet" appears when the keeper serves the page. A step card walks through tokens → entry into the vault → private rollup → secret salt → VRF; then the normal game, reading the public Table and your private Seat, with one `act` every 250 ms. Results add a browser replay check (the rules as WebAssembly) and links to the payout and the table. Played headless end to end: a bet filled, push worked, the replay matched, the payout landed.
- [ ] Host the keeper somewhere public (needs https for the browser's crypto), so judges can play by link.
- [x] Tables shared by link: "Play with friends" opens a table and a lobby with an invite link (`/?t=<id>`). Friends who open it see who's in, type a name and take a random free seat, each paying the entry into the vault as they sit. The maker presses Start (or six people fill it, or 10 minutes pass); bots take the empty seats and the round runs as usual. After the results, the maker's "New table for everyone" makes the group's next table, and everyone else's button turns into "Join the next round". No program change: `join` already took seats one at a time. Played on devnet in two separate browsers: invite, join, start, both players' names on the cards, replay check, payout, next table.
- [x] Payout check reads the payout transaction itself (every seat, people included). The old check compared bot wallet balances, which other tables using the same bots blurred.
- [ ] Proof + polish: logged devnet rounds with tx links, browser replay, a short muted-friendly video.

**Cut order if time runs short:** shareable image → browser replay → calling dives → human tables beyond a shared link → guided first round. Never cut one-click play, bots, or the reveal.

## Open questions and risks

- [ ] Confirm with MagicBlock that crank- and VRF-sent instructions have **no** elevated access to private accounts (residual risk from spike question b). If it's a real hole, fall back to keeping only the slip RNG private.
- [ ] Guided first round for new players (known problem #1) — still planned; counts as onboarding, cut before the spine.
- Known problem #2 (self-dive ~1.2x) and #3 (trained reader ~1.2x) are within tolerance; leave unless they worsen.
- 🔒 Devnet and test tokens only. India's real-money online-games ban is in force (since 1 May 2026). No mainnet money without legal advice.

## Reference

- Commands: `npm run dev` (build + serve :5173) · `npm test` (accounting + balance) · `npm run build` (writes `web/`).
- Preview a change headlessly: `chromium --headless=new --screenshot=out.png --window-size=390,780 --virtual-time-budget=12000 file://.../web/index.html`. Virtual time renders very few animation frames, so short effects (falls, floats, the "?" badge) won't show; for those, capture in real time over the DevTools protocol. `--window-size` is in CSS pixels: 390 wide is a phone.
- Versions (17 Dec 2026): Anchor 1.1.2, `ephemeral-rollups-sdk` 0.18.2, `hydra-api` 0.2.2; deploys need platform-tools v1.54 `--arch v3`; devnet rollup validator 2.1.3.
- After `npm run deploy` upgrades the program, wait a minute or two before starting a round: the rollup keeps running its cached copy of the old program for a while, and a round that starts on the old copy stalls.
- Devnet keys live in `~/.dive-devnet/` (outside the repo). About 2.6 SOL left on the deployer (17 Dec). Faucet: `requestAirdrop` on `rpc.magicblock.app/devnet`, at most 1 SOL a request.
- On-chain: `cd chain && npm install`, then `npm run deploy` (build + deploy/upgrade), `npm run round` (one full bot round, saved to `chain/results/`), and `npm run keeper` (serves the game with on-chain play at http://localhost:5174; run `npm run build` at the top and `npm run wasm` here first). `cargo test -p dive-rules --features soft` and `cargo test -p dive --lib layout` check the rules and the account layout the JS reads.
- 🔒 `web/` is built output — never edit by hand. Change one rule at a time and re-run `npm test`.
