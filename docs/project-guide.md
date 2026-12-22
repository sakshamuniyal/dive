# Dive: the project in detail

What Dive is made of, which technology does which job, and why each one was chosen.

## The idea in one paragraph

Dive is a 60-second party game for six. Everyone climbs a cliff, and every climber is also a stock that anyone can back (bet they make it) or short (bet they fall), including their own. Short yourself and let go on purpose and you have *dived*: to everyone else it looks exactly like a slip, and they have five seconds to call it. That only works if two things stay secret until the bell: who bet on what, and when the cliff will make someone slip. Keeping those secrets without trusting the game's own server is the job MagicBlock does here.

## How the pieces fit

```
 Browser (one HTML page)                     Keeper (Node.js, one process)
 ─ draws the cliff, takes your taps          ─ serves the page, hands out test tokens, pays fees
 ─ a browser key signs your moves            ─ opens tables, seats labelled bots, drives the round
 ─ your own wallet (optional) pays the entry
   and gets the payout
 ─ replays the round at the end (WASM)       ─ never sees your bets
        │                                              │
        ▼                                              ▼
 ┌──────────────────────── Solana devnet ─────────────────────────┐
 │  Vault (entry tokens, never delegated)   Table (public state)  │
 └────────────────────────────┬───────────────────────────────────┘
                              │ delegated for the round, committed back at the bell
                              ▼
 ┌────────────── MagicBlock private rollup (TEE, devnet-tee) ─────┐
 │  Table: heights, prices, who fell (public)                     │
 │  Seat × 6: chips, bets, salt (only that player can read)       │
 │  Sealed: the seed and every input (nobody can read)            │
 │  Hydra crank: 4 ticks a second    VRF: randomness              │
 └────────────────────────────────────────────────────────────────┘
```

A round, start to finish:

1. **Solana.** `open_table` makes the Table and a token Vault. Each player `join`s, and their entry moves into the Vault. A join names three things: the wallet that pays the entry, the key that will play the moves, and the token account the payout goes to. With your own wallet connected, the wallet signs the join (its one approval of the round) and gets the payout, and the browser key plays. Without one, the browser key is all three. Bots, labelled as bots, take the empty seats.
2. **To the rollup.** `start` delegates the Table to the private rollup. `seal` and `seat` create the private accounts, and each player adds a secret `salt`.
3. **Randomness.** `roll` asks MagicBlock's VRF for a random number. Its callback, `seeded`, mixes it with every player's salt into the seed, inside the private rollup.
4. **Play.** About 2.5 seconds after the seed lands (the players' screens count down 3, 2, 1 meanwhile), `begin` schedules a Hydra crank for exactly the round's 240 ticks. `tick` moves climbers, rolls slips from the seed, and fills bets once a second. Each player sends one `act` every 250 ms, empty or not, so timing gives nothing away.
5. **Reveal.** At the bell `reveal` scores the round with the shared rules, opens every hand, and copies the seed and the input log into the Table. `close_round` commits the Table back to Solana.
6. **Payout.** `payout` splits the Vault by chips left. Anyone can call it, and it pays at most once. If a round never finishes, `refund` returns every entry after 20 minutes.

## The technologies, and why

### On-chain

| Technology | What it does in Dive | Why this one |
|---|---|---|
| **Solana (devnet)** | Holds the entry tokens and the public Table, and settles the payout. | Fast, cheap, and where MagicBlock's rollups settle. A payout is one ordinary transaction anyone can inspect. |
| **Anchor 1.1.2** | The framework the program is written in (`chain/program`). | Checks accounts and signers so the program doesn't hand-roll them. Pinned at 1.1.2 because MagicBlock's SDK 0.18.2 needs at least that. |
| **SPL Token** | The entry is a test token, held in a Vault owned by the table's pot account. | Standard tokens, so a payout shows up in any explorer or wallet. The Vault is never delegated, so money never touches the rollup. |
| **Metaplex token metadata** (`chain/client/token-name.mjs`) | Names the test token Dive (DIVE) and gives it a logo (`docs/media/dive-token.png`). | Wallets such as Phantom show "Dive" and its logo instead of "Unknown token". The game shows every amount in DIVE: the 10 DIVE entry, the 60 DIVE pot, and what each player got back. |
| **MagicBlock Ephemeral Rollup** | Runs the round: the Table is delegated for 60 seconds, then committed back. | Six players moving four times a second is about 1,700 transactions a round. On the rollup they're fast, and players pay no fees. |
| **MagicBlock Private Ephemeral Rollup (TEE)** | Keeps each Seat readable only by its player's key, and the Sealed seed by nobody, until the bell (`access-control` feature, ER-local permissions). | Secret bets are the whole game. The private rollup hides accounts without slow cryptography, so the game still runs in real time. |
| **MagicBlock VRF** | Supplies the randomness behind every slip (`#[vrf]`, `#[vrf_callback]`). | Verifiable randomness the host can't choose. Mixed with every player's salt, so not even the VRF service knows the final seed. |
| **Hydra crank** | Sends `tick` four times a second, for exactly the round's ticks (`crank` feature, `require_hydra_crank`). | The game clock runs without trusting the host. The host may tick only if the crank stalls, and never faster. |
| **Commit and undelegate** (`MagicIntentBundleBuilder`) | Brings the final Table back to Solana at the bell. | The results and the proof land on Solana, where `payout` reads them. |

### The rules, shared everywhere

| Technology | What it does | Why |
|---|---|---|
| **Rust rules library** (`chain/rules`) | The whole game, whole numbers only, with no Solana code. Used by the program, the bots and the browser. | One source of truth: the program, the bots and the replay can't disagree. Whole numbers give the same answer on every machine. |
| **WebAssembly** (`chain/rules-wasm`) | The same Rust rules, run in the browser and in tests. | After the bell, your browser replays the round from the published seed and moves and checks the program's result. |
| **JavaScript engine** (`src/engine.js`) | The reference rules and the bots, used by the browser game and the balance tests. | Quick to change while designing. `npm run parity` checks the Rust version against it over thousands of rounds. |
| **C simulator** (`sim/crowd.c`) | Lets a crowd of strategies attack the rules and adapt, round after round. | It found the exploits that shaped the rules, like the 300-chip cap and the 100-chip prize for a right call (`docs/design.md`). |

### The game in the browser

| Technology | What it does | Why |
|---|---|---|
| **One HTML file, Canvas 2D, Web Audio** | The cliff, the cards, the sounds. No framework, no build step beyond inlining the rules. | Loads instantly and works on a 360-pixel phone. |
| **@solana/web3.js, tweetnacl, bs58** | Make a browser key, sign moves, log in to the private rollup, read accounts. | A move goes out every 250 ms, too often for a wallet pop-up, so a key the page holds signs them, like a session key. It stays on your device. With no wallet connected it also pays the entry, so playing takes one click and nothing to install. |
| **Wallet Standard** (Phantom, Solflare, Backpack and others) | Optional. Lists the wallets in your browser; the one you pick signs the join, paying the 10-token entry from its own balance, and receives the payout. | A real wallet in and out, with one approval a round. The keeper pays the fees and gives a new wallet 100 test tokens, so it needs no devnet SOL. The program already kept payer, player key and payout account apart, so this needed no program change. |
| **Web Share API, canvas PNG, card links** | After a round, "Share on X" draws a 1200 × 630 card (multiplier, tier, your chips through the round). X attaches no picture from a link but shows the picture of the page a link points to, so the keeper keeps the card at a link of its own (`/c/<id>`: a page with the card and a Play button, whose preview is the card, for a week or until it restarts; `/c/<id>.seen` lists who fetched it, to check that X did) and X opens with that link. A phone hands X the card itself through its share sheet. With no keeper, the card is copied and X opens ready to paste. | Degens post their PnL. The card carries the game's link, so every share is an invite. |
| **Wallet deep links** (Phantom `ul/browse`, Solflare `ul/v1/browse`) | On a phone browser with no wallet in it, reopen the same page inside the wallet app's own browser. | A friend who gets the invite link on their phone can still pay in and be paid with their own devnet wallet. |
| **Notifications API and the tab title** | When the tab is in the background, say that the round is starting or has paid out. Toasts say the same while you're looking. | Setting up a table takes up to a minute, and people switch tabs while they wait. The title mark works even when notifications are off. |
| **Private rollup login** (`/auth/challenge`, `/auth/login`) | Proves to the rollup that you own your key, so it shows you your own Seat and nobody else's. | This is how the private rollup decides who may read what. |

### Running it

| Technology | What it does | Why |
|---|---|---|
| **Node.js keeper** (`chain/keeper.mjs`) | Serves the page, hands out test tokens, opens tables, plays the bots, drives each table to payout. Plain `node:http`. | One small process with no framework. It never sees a player's bets: those go from the browser to the private rollup. |
| **Container + Render** (`Dockerfile`, `render.yaml`) | Builds the page, the WebAssembly rules and the keeper into one image, and runs it on a public https address. | https is required for the browser's key handling. The keys come in as one secret and never live in the image or the repo. |
| **Separate server keys** (`chain/client/server-keys.mjs`) | The hosted keeper has its own host key, test-token mint and bots. | The deployer key can upgrade the program, so it never goes on a server. |

### Building and testing

| Tool | Used for |
|---|---|
| `cargo-build-sbf` (platform tools v1.54, SBPF v3) | Builds the program. A small loader script deploys it, because the installed Solana CLI can't deploy v3 programs yet. |
| `npm test` | Accounting checks and the balance report: thousands of rounds of each strategy against the bots. |
| `npm run parity` | The Rust rules (as WebAssembly) against the JavaScript engine, over thousands of rounds. |
| `cargo test` | The rules library, and a test that pins the account byte layout the JavaScript clients read. |
| Headless Chromium over the DevTools protocol | End-to-end rounds through the real page: solo, two browsers at one friends table, at phone sizes. |
| Headless Chromium and ffmpeg | The pitch video (`scripts/video/`): `record.mjs` films real devnet rounds, `stage.html` lays out each frame from the footage and its event log, `render.mjs` draws every frame, renders the game's own synth offline for the soundtrack, and encodes it. |

## What you can check, and what you have to trust

- **Checkable by anyone:** the entry went into the Vault (from your own wallet, if you connected one, which signs nothing else); the payout matches the published seed and moves (your browser checks this, and `docs/proof.md` lists every devnet round); `payout` and `refund` can be called by anyone and pay at most once.
- **Trusted:** that MagicBlock's secure hardware kept the bets and the seed hidden during the round. The replay proves the result, not the secrecy. One question is still open with MagicBlock: whether their crank or VRF services see anything about the private accounts that an ordinary player can't.

## Not for real money

Devnet and test tokens only. India has banned real-money online games since 1 May 2026, so Dive won't take real stakes without legal advice.

## Where to read more

- `README.md`: the short version, and how to run it.
- `docs/design.md`: every rule, why it exists, the accounts and the risks.
- `docs/spike.md`: what the devnet spike proved before the build.
- `docs/proof.md`: every devnet round, with explorer links.
- `docs/hosting.md`: how the keeper is hosted.

Made by Saksham Uniyal.
