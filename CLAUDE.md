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
- `chain/rules`: the same rules in whole-number Rust, shared by the program and (as WebAssembly, `chain/rules-wasm`) by tests, bots and the browser replay.
- `chain/program`: the on-chain program. `chain/client`: deploy, round runner and shared JS helpers. `chain/results`: logged devnet rounds.
- `test/parity.js`: plays bot rounds on the Rust rules and on `src/engine.js` and checks they agree.
- `web/`: built output. Never edit it by hand.
- `Dockerfile`, `docs/hosting.md`: the keeper as a container, and how to host it. `docs/proof.md`: every devnet round with explorer links. `docs/media/`: the demo video. `scripts/video/`: re-records it (`record.mjs` films a round, `render.mjs` builds the video from `stage.html`).

## Commands

- `npm run dev`: build and serve at http://localhost:5173
- `npm test`: accounting checks and the balance report. Run it after any change to `src/engine.js`.
- `npm run build`: write `web/index.html`
- `npm run parity`: build the rules to WebAssembly and check them against `src/engine.js` (about 3 minutes). Run it after any change to `chain/rules`.
- In `chain/`: `npm install` once, `npm run deploy` (build and deploy or upgrade), `npm run round` (one full devnet round with six bots)
- In `chain/`: `npm run keeper` serves the game with on-chain play at http://localhost:5174 (build the page and `npm run wasm` first)
- In `chain/`: `node client/token-name.mjs` names the local test token Dive (DIVE) for wallets; with `DIVE_KEYS=~/.dive-server DIVE_HOST=keeper` it names the hosted one. Both are done.
- In `chain/`: `node client/server-keys.mjs sol=1.5` makes or tops up the separate key set for a public keeper (`~/.dive-server/`). `node client/proof.mjs` rewrites `docs/proof.md` from `chain/results/`.
- `podman build -t dive .` then `podman run -p 8080:8080 -e DIVE_KEYS_JSON="$(cat ~/.dive-server/DIVE_KEYS_JSON.txt)" dive`: the keeper as it runs on a server
- Simulator: `gcc -O3 sim/crowd.c -o sim/crowd -lm`, then `DO=12 MIX=1 sim/crowd L=2000 P0=0.4 SELF=300 CAPALL=1 FIX=200 ACC=100 PRIZE=100 DIVE=100 BURN=1 OWE=500 SEED=31`

There are no npm dependencies. Needs Node 18 or newer.

## Where it stands

Working: solo rounds against bots, half-speed mode, calling dives, the reveal and the results screen, all in the browser. On-chain: the full program is on devnet. Served by the keeper (`chain/keeper.mjs`), the page offers "Play on Solana devnet": one person and five labelled bots at a real table, with entries in a vault on Solana, play on MagicBlock's private rollup, a browser replay check and an automatic payout. It also offers "Play with friends": a table shared by link (`/?t=<id>`), where up to six people join and labelled bots take the empty seats when its maker presses Start. Either can use your own wallet ("Use my own wallet", found through the Wallet Standard): it signs the join, paying the entry, and receives the payout, while the browser key still signs moves. `join` already takes payer, play key and payee separately, so this needed no program change.

The page talks like a trading floor (tickers, Long/Short, PnL, tiers from Liquidated to God candle, a PnL card to share), plays a beat that speeds up toward the bell, and has sound on by default behind a speaker button (the first tap anywhere unlocks audio on phones). Pressing Play again after a reload picks up the same table (the keeper resumes it, or re-offers the join if the entry never landed). Errors and events show as toasts; the setup screen has a progress bar, a timer, tips and Try again; a background tab gets a notification when the round starts or pays. On a phone with no wallet, the wallet list offers "Open in Phantom" and "Open in Solflare".

Without the keeper, "Play with friends" falls back to a live-connection feature of Claude artifacts (`window.claude`), so on a plain local page the button stays hidden.

New players get one lesson a round for their first three rounds (climb, bet on others, dive and call), whispers when prices move fast, and awards to collect. The repo is public at https://github.com/sakshamuniyal/dive (local `dev` tracks `origin/main`), and the keeper deploys to Render from `render.yaml`. `docs/submission.md` holds the form answers, `docs/project-guide.md` the technology guide, and `docs/` the proof page and demo video.

## Known problems, in order

1. **New players don't follow the numbers.** In play-testing, buy, short and price all needed explaining. The results breakdown and the "finishes at N if they don't fall" number on each card are in, and so are win amounts on every bet button, coloured ropes for your bets, a "Plan dive" button, a short results screen, and one lesson a round for the first three rounds. Not yet play-tested with new people.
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

The spike answered the design's open questions yes (`docs/spike.md`), and `open_table` through `payout` is built in `chain/` and deployed as `7zZyyVkyvWXLHQfah1sbQK6tTKETEoKPzUekEUNu79C`. The keeper, the page's on-chain mode and tables shared by link work locally, and the keeper runs as a container on its own keys. It deploys to Render from `render.yaml` (`docs/hosting.md`).

- Versions that compile and run on devnet (17 Dec 2026): `ephemeral-rollups-sdk` 0.18.2 with Anchor **1.1.2** (not 1.0.2 — too old for this SDK), `hydra-api` 0.2.2. Devnet rollup runs validator 2.1.3. SDK 0.20.1 is newer but needs Anchor ≥ 1.2.2 and is untested. Check for newer releases before pinning.
- Deploys must be SBPF v3: `cargo-build-sbf --tools-version v1.54 --arch v3`. The Solana CLI here (3.1.10) cannot deploy a v3 object, so `spike/deploy.mjs` deploys through the loader directly. Upgrading the CLI would remove that workaround.
- The Hydra crank drives ticks at 4/s. ScheduleTask is forwarded to Hydra on this validator, so it is **not** an independent fallback; the fallback is a host-driven tick. Schedule the crank for only the ticks a round needs, or cancel it at reveal. `tick_by_host` works only when there is no crank or it has been silent for 100 rollup slots, and never more often than every 20 slots. Send each host tick with a fresh blockhash, or repeats are refused as duplicates.
- After a program upgrade, wait a minute or two before starting rounds. The rollup keeps its cached copy of the old program for a while.
- `payout` is permissionless, guarded by one `paid` flag: anyone can finish a stuck round, and it pays at most once. Keep that.
- Every push to `main` redeploys Render and stops the running keeper. On SIGTERM it opens no new tables and finishes requests in flight (up to 25 s); at start and every 10 minutes it sweeps Solana for tables its host left unfinished and refunds them. A table that was on the rollup when the keeper stopped is not swept. Don't push while people are playing. On Render's free plan the keeper keeps itself awake by visiting its own public address every 9 minutes, until 29 Dec 2026, 15:00 IST (`KEEP_AWAKE_UNTIL`; `KEEP_AWAKE=0` turns it off). After that the free plan sleeps after 15 quiet minutes again.
- One vector is still unconfirmed: whether MagicBlock's own crank/VRF services could be made to read a private account. Ask MagicBlock before the full build.
- Secrets live in private accounts on MagicBlock's private rollup. Never log game state from the program.
- A public keeper uses its own host key, mint and bots (`DIVE_HOST=keeper`, keys from `server-keys.mjs`). Never put the deployer key on a server: it can upgrade the program.
- The entry tokens stay in a vault on Solana that is never delegated.
- The rules live in one Rust library, `chain/rules`, shared by the program, the bots and the browser. `src/engine.js` is the reference and `npm run parity` must pass. Whole-number maths only. Bots read prices by their first digit, so prices that should be round numbers must be exact.
- The JS clients read accounts by byte offset. The `layout` test in `chain/program` pins those offsets; change both together.
- **Devnet and test tokens only.** India has banned real-money online games since 1 May 2026, and a court challenge was pending when last checked. Do not add real stakes or mainnet money without legal advice.

## Working style

- Change one rule at a time, then run `npm test` and compare.
- Label bots as bots in the interface.
- Degen voice, plain meaning: tickers, long/short, PnL, rug and whale talk are fine where the meaning stays obvious; the lessons and the rules stay in plain words. The mechanic is always called a dive. It has to work on a 360px phone.
