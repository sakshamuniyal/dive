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

Not started, by your instruction. Reuse `spike/` code where it helps. Plan from `spike.md`:

- [ ] **Shared rules crate first.** Promote `spike/.../rules.rs` to the one Rust library the program, bots and browser share; make `test/balance.js` numbers match exactly, whole-number maths. The part that must be right.
- [ ] `open_table`: real entry-token transfer into the never-delegated Vault, seat registration, 300-chip cap and loan constants, delegate only the Table.
- [ ] Round instructions: seal → seat → salt → roll (VRF into Sealed) → start (crank sized to the round, cancelled at reveal) → tick → `act`.
- [ ] `reveal` + `payout`: score with the shared crate, make Sealed/Seats public, commit, trigger the undelegated-vault payout; keep payout permissionless and once-only.
- [ ] Bots + keeper: keeper funds throwaway wallets, fills empty seats, labelled as bots.
- [ ] Real client: join by link, live trading, reveal screen, sound.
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
- Devnet keys live in `~/.dive-devnet/` (outside the repo). ~1.2 SOL left on the deployer. Faucet: `rpc.magicblock.app/devnet`.
- 🔒 `web/` is built output — never edit by hand. Change one rule at a time and re-run `npm test`.
