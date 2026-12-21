# Dive: rules and architecture

Dec 17, 2026 · Saksham Uniyal

Dive is a 60-second game where six players race up a cliff while trading each other's stock, including their own. It is an entry for Solana Blitz v11, due Dec 22, 2026 at 15:30 IST.

## Rules

Your stock pays how high you finish, and nothing if you fall. Anyone can bet on or against any climber, including themselves.

Trading is open from 0 to 45 seconds. Bets are locked from 45 to 60. The bell rings at 60, then the reveal and payout.

1. **Start.** Everyone pays the same entry and gets 1,000 chips. 500 of them are a loan, repaid at the bell.
2. **Climb.** Everyone climbs 1 point a second. Hold to push at 2.5 points a second, with a higher chance of slipping. At 100 you are safe on the summit.
3. **Trade.** Every stock opens at 0.40 chips. Buy or short one stock a second, up to 100 chips an order and 300 chips in any one stock. Your bets stay secret.
4. **Fall.** You slip, or you let go on purpose. Both look the same to the table. Your stock drops to zero and stops trading, but you can keep trading the others.
5. **Call it.** When someone falls, anyone has five seconds to secretly call a dive. The reveal waits for the last call to close.
6. **Bell.** A share pays the climber's height: 0.60 chips at 60, 1 chip at the summit, zero after a fall. A short pays the rest of that chip.
7. **Reveal.** A dive means falling while short at least 100 of your own shares. One full short order is always more than that, and the leftovers of a short you bought back are not. A diver who was called pays 200 chips. The callers split them, but no caller wins more than 100, and the rest leaves the game. A wrong call costs 100 chips, which also leave the game.
8. **Payout.** Everyone repays the 500-chip loan. The pot is split in proportion to the chips left. If nobody has any left, every entry is returned.

Pushing is cheap near the ground and dangerous near the top:

| Height | Slip chance per second, climbing | Slip chance per second, pushing |
| --- | --- | --- |
| 0 to 20 | 0.2% | 0.5% |
| 20 to 40 | 0.3% | 0.9% |
| 40 to 60 | 0.5% | 1.7% |
| 60 to 80 | 0.6% | 2.9% |
| 80 to 100 | 0.8% | 4.5% |

## Do the rules hold up?

In simulation, yes, after the first version failed. Simulated players can only show that the incentives work. They cannot show that the bluffing is fun, so a test with real people comes before any on-chain code.

The test started with ten strategies, from honest climbers to last-second divers. A search then looked for the plan that beat the table, added it to the crowd, let everyone adapt, and repeated 12 times.

### What broke, and the rule that fixed it

| First tried | What went wrong | Rule now |
| --- | --- | --- |
| Only the winner's shares pay | At the opening price, shorting yourself earned 20% and backing yourself 500%. Almost nobody would dive | Shares pay finishing height |
| No limit on bets, no penalty | 92% of climbers fell, and 95% of falls were dives | 300 chips at most in any one stock |
| Winner takes the whole pot | Two colluding friends made about 2.2x their entry each | Pot is split by chips |
| A wrong call pays the climber who fell | One friend jumps, the other shorts him, and the fooled table pays them: 1.30x each | Wrong-call chips leave the game |
| All chips count at the bell | Even the top player made only 1.4x | Half the starting chips are a loan |
| Any short at all counts as a dive | A climber who had bought back almost all of a short slipped and was fined 200 | A dive needs at least 100 shares short |
| A lone right call wins the whole 200 | Calling every fall paid about 13 chips a call with no thought. A dearer wrong call fixed that but helped colluding friends (1.24x each) | One caller wins at most 100 |
| No rule for a wipeout | If everyone backs climbers who all fall, the payout divides by zero | Every entry is returned |

### How a round plays under the final rules

| Measure | Range across four runs |
| --- | --- |
| Climbers who fall | 3 or 4 of 6 in 58% to 59% of rounds |
| Falls that are dives | 52% to 53% |
| Falls where a sharp observer is still unsure | 43% to 50% |
| Divers who get called | 81% to 88% |
| Average payout, divers | 1.02x to 1.05x |
| Average payout, everyone else | 0.98x to 0.99x |
| Average payout, top player in a round | 1.85x to 1.86x |
| Best solo plan the search found | 1.02x to 1.17x |
| Two friends colluding | 1.18x to 1.21x each |
| Someone playing at random | 0.90x to 0.94x |
| Someone doing nothing | 1.01x to 1.04x |

A payout of 1.00x means getting your entry back. The sharp observer sees the time, the climber's height, the price and its recent drop, and whether they were pushing. "Unsure" means they put the odds of a dive between 20% and 80%.

The climb is a real choice too. The best honest plan pushes for about 21 seconds, then coasts to 92 and falls 36% of the time. It is worth 59 points on average, against 49 for never pushing and 43 for always pushing.

## System at a glance

```
Players and bots      Browser game (signs moves with a throwaway key), Keeper server (bots, faucet, payout retry)
      | moves, sent as one message type            ^ live updates
      v                                            |
Private rollup        Six Seats (private) <-> tick, run by crank -> Table (public)
                      Sealed (seed, input log) <-> tick;  VRF -> Sealed
                                                   | final result
                                                   v
Solana                payout / refund -> draws from -> Vault (entry tokens, never enters the rollup)
```

Entry tokens go straight into the Vault when a player joins. The rollup only ever sends back a result, never tokens.

## Accounts

Only the Table and the Vault ever exist on Solana. Everything secret lives in rollup-only accounts, so there is one account to delegate and nothing private to clean up.

| Account | Lives on | Holds | Who can read it |
| --- | --- | --- | --- |
| Vault | Solana, never delegated | The entry tokens | Everyone |
| Table | Solana, delegated to the private rollup for the round | Roster, session keys, heights, trading pools and prices, who fell, final results | Everyone |
| Seat (one per player) | Private rollup only | Chips, shares, own salt, next move, accusations | That player only, until the bell |
| Sealed | Private rollup only | Random seed, log of every input | Nobody, until the bell |
| Crank | Private rollup only | The schedule that runs `tick` | Everyone |

Money and secrets never share an account. A bug in the game can misreport a result, but it cannot move tokens out of the Vault except through `payout` or `refund`.

## Round lifecycle

A player signs once, to join. After that a throwaway browser key signs every move, and the round runs itself until the payout lands on Solana.

| Step | Instruction | Runs on | What it does |
| --- | --- | --- | --- |
| 1 | `open_table` | Solana | Creates the Table and Vault, sets entry price and token, prepays rollup rent |
| 2 | `join` | Solana | Moves the entry into the Vault, records the wallet and its browser key. The only wallet popup |
| 3 | `start` | Solana | Locks the roster, fills empty seats with labelled bots, delegates the Table to the private rollup |
| 4 | `seat` | Rollup | Creates each private Seat and the Sealed account, then stores the player's secret salt |
| 5 | `begin` | Rollup | Requests randomness and schedules the crank. Play starts when the seed arrives |
| 6 | `act` | Rollup | One instruction for every player input: climb, push, let go, buy, short, accuse |
| 7 | `tick` | Rollup, by crank | Four times a second: moves climbers, rolls for slips. Once a second: fills orders in a shuffled seat order and updates prices |
| 8 | `reveal` | Rollup | At the bell: scores the round, applies fines, opens the Seats and the seed to everyone |
| 9 | `close_round` | Rollup | Commits the Table to Solana, hands it back, and triggers `payout` |
| 10 | `payout` | Solana | Splits the Vault by final chips. Anyone can call it if the automatic trigger fails |
| 11 | `refund` | Solana | Returns every entry if a round never finishes. Opens on a timeout |

Three rules keep this safe:

- **The tick counter is the clock.** Crank runs can arrive late or bunch up, so `tick` advances exactly one step and ignores anything out of order.
- **Payout never depends on the automatic trigger.** MagicBlock's notes say a failed post-commit action is dropped and the commit carries on without it. `payout` is therefore callable by anyone and can only succeed once.
- **All chips at zero is a refund.** If every player backs climbers who all fall, total chips reach zero and a split would divide by zero. Simulation hit this case.

## Keeping the secrets

Two things must stay hidden until the bell: who bet on what, and who is about to slip. MagicBlock's private rollup hides accounts, but five leaks need closing by design.

| Leak | Fix |
| --- | --- |
| The randomness service knows the number it generated | Seed = hash of its output and all six players' secret salts, computed inside the private rollup |
| A player could work out future slips | Nobody can read the Sealed account. Each slip roll is a hash of seed, tick and seat |
| A jump looks different from a slip | Both go through `tick` and write the same "fell" flag to the Table |
| The type or timing of a message gives a move away | Every input uses one `act` instruction, sent at a steady rate, including empty ones |
| Program logs | The program never logs game state |

Prices are public, so a heavy seller still leaves a footprint. That is intended: it is the clue the table plays on.

After the bell the seed and the input log become public. The browser replays the round with the same rules code and checks that the result matches.

Players still have to trust MagicBlock's secure hardware to keep secrets during the round. The replay proves the result, not the secrecy.

The devnet spike checked this live: three observers reading everything they could reach never recovered the VRF number, the seed or any salt, and a cross-program read of the Sealed account was refused (`spike.md`). The one gap left to close is whether MagicBlock's own crank and randomness services could be made to read a private account on an attacker's behalf.

## Client, bots and shared rules

The rules live in one small Rust library with no Solana code in it (`chain/rules`). The on-chain program, the bots, the tests and the browser replay all use that same library, so they cannot disagree.

- **Rules library.** Whole-number maths only. Each stock trades against a constant-product pool 2,000 chips deep that opens at exactly 0.40, so pricing needs only multiply and divide. It also builds to WebAssembly (`chain/rules-wasm`). `npm run parity` plays thousands of bot rounds on it and on `src/engine.js` and checks the numbers agree within chance.
- **Browser.** The same page as solo play (`src/page.html`, a canvas cliff). Served by the keeper, it offers "Play on Solana devnet": it reads the public Table and the player's private Seat from the rollup several times a second, and sends one `act` every 250 ms. Push is a held button, let go is a long press, bets are taps on the cards.
- **First play.** One click, with no wallet. The browser makes a throwaway key, and the keeper funds it with test tokens and pays the Solana fees for the join.
- **Friends.** "Play with friends" opens a table and gives its maker a link. Friends who open it take free seats, each joining on Solana as they sit down. The maker starts the round and bots take the empty seats. A seat whose join never lands is freed once its blockhash expires. Friend tables play for test tokens only: friends can collude (see risks).
- **Lessons.** For a player's first three rounds the page teaches one move each: climb and back yourself, then bet on others, then dive and call. The countdown names it, the buttons for it pulse until used, and the results say what comes next. The rules and the bots are the same as in any other round.
- **Hosting.** The keeper ships as a container that takes its keys as one secret (`docs/hosting.md`). A hosted keeper has its own host key, test-token mint and bots, so the deployer key, which can upgrade the program, never leaves the developer's machine. Each address gets a limited number of new tables and seats an hour, and new tables wait while the host is low on test SOL.
- **Bots.** The keeper plays empty seats with the same bots as solo play: mostly honest climbers, with divers mixed in. They are labelled as bots, see only what a player sees, send the same `act` as people, and the keeper pays their entries in test tokens.
- **Reveal and proof.** Every position flips open and each fall is stamped as a slip or a dive. At the bell the program copies the seed and the input log into the Table, so the browser replays the round with the WebAssembly rules and shows whether it matches, with a link to the payout on Solana.
- **Clock.** The Hydra crank ticks four times a second. If no crank was started, or it stalls for a second, the host may tick instead; from then on only the host ticks, at most five times a second, so a host can never run a round fast.

## Build order

Each step ends in something that can be tested, and the first two can stop the project cheaply.

1. **Off-chain prototype.** The rules library, a rough cliff and bots, all in the browser. Play it with friends. If the bluffing isn't fun, change the rules here.
2. **Private rollup test.** A tiny program on MagicBlock's devnet private rollup that answers the three questions under Risks.
3. **On-chain round.** `open_table` through `payout`, with bots in every seat and test tokens in the Vault.
4. **Real client.** Join by link, live trading, the reveal screen, sound.
5. **Proof and polish.** Logged devnet rounds with transaction links, the browser replay, a short video that works on mute.

If time runs short, cut in this order: shareable image, browser replay, calling dives, human tables beyond a shared link. Never cut one-click play, bots or the reveal.

Pin `ephemeral-rollups-sdk` 0.18.2 with Anchor **1.1.2** (not 1.0.2, which is too old for this SDK). SDK 0.20.1 is newer but needs Anchor ≥ 1.2.2 and is untested. Build and deploy with platform-tools v1.54 and `--arch v3`: devnet now refuses older bytecode, and the Solana CLI shipped here (3.1.10) cannot deploy a v3 object, so a direct-loader script does the deploy. The spike confirmed these versions compile and run; see `spike.md`.

## Risks and open questions

Four technical questions decided whether the architecture stands. All four were answered on devnet in the spike — see `spike.md` for signatures and numbers.

- [x] Does the Hydra crank run inside the private rollup and write to accounts nobody can read? **Yes** — 4/s for the full minute, writing the seed and input log into the hidden Sealed account. The older ScheduleTask crank is **not** an independent fallback: on the current validator it is forwarded to a Hydra crank. The real fallback is a host-driven tick (3.96/s, jerkier).
- [x] Does the random number stay unreadable to players when delivered? **Yes** — three observers reading everything found the public controls but never the real VRF number, the seed, or any salt; a cross-program read of Sealed is refused. One vector is left to confirm with MagicBlock: that their own crank- and VRF-sent instructions carry no elevated access to private accounts.
- [x] Does one `tick` over six Seats, the Table and the Sealed account fit the compute limit? **Yes** — about 9,200 of 200,000 units in the worst case (six trades plus six slip rolls every tick). The 84,000 estimate was far too high for six seats.
- [x] Can the rollup commit a result and pay out from a vault that was never delegated, with a once-only manual fallback if the automatic payout fails? **Yes** — `payout` is permissionless and guarded by one `paid` flag, so anyone can finish a stuck round and it pays at most once.

Four weaknesses remain in the design:

- **Friends can still collude.** They gain up to 21% each in simulation. Staked tables should seat strangers at random, and friend tables should play for fun.
- **Doing nothing breaks even.** An idle player neither wins nor loses on average, which is dull but not exploitable.
- **The loan trades fairness for excitement.** Without it, the best solo plan drops to about 1.08x and collusion to about 1.09x, but the top payout falls to 1.4x.
- **Ownership is the thinnest fit with the theme.** The pot should hold a token players want to keep, not just test dollars.

Keep every table on devnet with test tokens. India's ban on real-money online games has been in force since 1 May 2026, with a court challenge pending. Get legal advice before any real stakes.

## Sources

- [Solana Blitz v11 event page](https://luma.com/9psgd8hp): theme, prizes, deadline
- [MagicBlock developer notes](https://github.com/magicblock-labs/magicblock-dev-skill): private accounts, randomness, cranks, payout actions, versions
- [MagicBlock example programs](https://github.com/magicblock-labs/magicblock-engine-examples): sealed auction, private counter, crank counter
- [PNL Royale](https://github.com/ArgyPorgy/pnl-royale), a v10 winner: compute figures and SDK problems
- [Inside Job](https://github.com/avishrakshe/Inside-Job), a v10 entry: mixing player salts with randomness, sending all inputs as one instruction
- [Supreme Court Observer](https://www.scobserver.in/?p=21015): status of India's online gaming law
- Simulation results come from a custom simulator written for this design on 16 December 2026
