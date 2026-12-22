# Dive

**A 60-second party game where every climber is a stock, and you can short yourself.**

Six climbers race up a cliff. Everyone secretly backs and shorts everyone else's stock, including their own. Short yourself, then let go: that's a dive, and to the table it looks exactly like a slip. When someone falls, everyone has five seconds to call it. At the bell every bet flips open, each fall is stamped *slipped* or *dived*, and the pot is split by chips left.

An entry for **Solana Blitz v11** (MagicBlock), theme *Play the Market: Entertainment Finance*. It runs on Solana devnet and MagicBlock's private rollup, with test tokens only.

[![The pitch: a real devnet round in 104 seconds, with sound and captions](docs/media/dive-poster.jpg)](docs/media/dive-demo.mp4)

- **Watch:** [the pitch](docs/media/dive-demo.mp4): a phone joining with a wallet, a real devnet round with a dive and a call, the payout on Solana, and how MagicBlock keeps the bets secret. 104 seconds, with sound and captions that work on mute.
- **Play:** https://dive-c2i5.onrender.com (kept awake until 29 Dec 2026; after that the free server takes about a minute to wake after a quiet spell), or run the keeper (below). One click, no wallet needed. Or connect your own (Phantom, Solflare, Backpack, set to devnet): it approves the 10 DIVE entry once a round and the payout lands in it. DIVE is the game's devnet test token, named and with a logo so wallets show it. Bots, labelled as bots, fill any empty seat.
- **Proof:** [docs/proof.md](docs/proof.md) lists every devnet round, with links to its table and payout on the explorer.
- **How it's built:** [docs/project-guide.md](docs/project-guide.md) covers every technology used and why.
- **Program:** [`7zZyyVkyvWXLHQfah1sbQK6tTKETEoKPzUekEUNu79C`](https://explorer.solana.com/address/7zZyyVkyvWXLHQfah1sbQK6tTKETEoKPzUekEUNu79C?cluster=devnet) on devnet.

## How a round goes

1. **Climb.** Hold to push: faster, but you slip more, above all near the top.
2. **Long or short.** Every climber trades under a ticker ($OTTO, $YOU). Long a climber and you win if they don't fall, more the higher they finish. Short them and you win if they fall. Prices move with the bets, and they're the only thing everyone can see.
3. **Dive.** Short yourself, then hold Let go: a rug pull on everyone long you. A right call costs the diver; a wrong call costs the caller.
4. **Reveal and payout.** Every bet flips open. The program scores the round and pays from the vault on Solana. Your browser replays the round from the published seed and moves, and shows whether it matches.

New players learn one move a round: climbing first, then trading the others, then the dive and the call. During a round the wall whispers when a price moves fast ("Someone's shorting $KIT hard. Rug incoming?", "Whale alert: big longs on $LUX"), a beat speeds up as the bell nears, and the results rate your multiplier (from "Liquidated" to "God candle"), hand out awards like Rug detector and Gigabrain, and make a PnL card to post.

## Where MagicBlock comes in

The game only works if bets stay secret until the bell, and nobody, including the game's host, can know who's about to slip.

| Piece | Where it runs | Why |
|---|---|---|
| Entry tokens | A vault on Solana that is never delegated | Money and game state never share an account. Only `payout` or `refund` can move tokens out. |
| The table (heights, prices, who fell) | Delegated to MagicBlock's **private rollup** (TEE) for the round | Public, and fast: four ticks a second, one move from each player every 250 ms. |
| Each player's seat (chips, bets, salt) | A private account on the rollup | Readable only by that player's key until the bell. |
| The seed and the input log | A private account on the rollup | Readable by nobody until the bell. Each slip is a hash of the seed, the tick and the seat. |
| Randomness | MagicBlock **VRF**, mixed with every player's secret salt | Neither the randomness service nor any one player knows the seed. |
| The clock | A **Hydra crank**, scheduled for exactly the round's ticks | The host can take over only if the crank stalls, and can never tick faster. |
| Settlement | Commit and hand back to Solana at the bell, then `payout` | `payout` is permissionless and pays at most once, so anyone can finish a stuck round. If a round never finishes, `refund` returns every entry after 20 minutes. |

The rules are one whole-number Rust library (`chain/rules`), shared by the program, the bots and the browser replay (as WebAssembly). `npm run parity` plays thousands of rounds on it and on the JavaScript engine and checks that they agree.

## Run it

Needs Node 18+. The plain browser game has no dependencies:

```sh
npm run dev        # http://localhost:5173: play against bots
npm test           # accounting checks and the balance report
```

On-chain play needs the keeper, which serves the same page with "Ape in on Solana" (a devnet table) and "Play with friends":

```sh
npm run build
cd chain && npm install && npm run wasm
npm run keeper     # http://localhost:5174
```

The keeper uses devnet keys in `~/.dive-devnet/`, outside the repo. To put it on a public server, see [docs/hosting.md](docs/hosting.md). It ships as a container that takes its keys as one secret, and `render.yaml` sets it up on Render.

## Repo map

| Path | What |
|---|---|
| `src/engine.js`, `src/page.html` | The rules and bots in JavaScript, and the whole game page |
| `test/` | Balance report and the parity check |
| `sim/crowd.c` | The simulator that let a crowd of strategies attack the rules |
| `chain/rules`, `chain/rules-wasm` | The rules in Rust, and as WebAssembly |
| `chain/program` | The Anchor program (ephemeral-rollups-sdk 0.18.2, Anchor 1.1.2) |
| `chain/keeper.mjs`, `chain/client/` | The keeper server, the table driver, and tools |
| `docs/design.md` | Rules, why each rule exists, accounts, instructions and risks |
| `docs/spike.md` | What the devnet spike proved before the build |

## Not for real money

Devnet and test tokens only. India has banned real-money online games since 1 May 2026, so Dive will not take real stakes without legal advice.

Made by Saksham Uniyal.
