# Dive: devnet spike

Dec 17, 2026 · Saksham Uniyal

A throwaway program on MagicBlock's devnet private rollup, built to answer whether the on-chain
design works before we write the real thing. The code is in `spike/` and is not part of the game.
Every "yes" below is backed by a real devnet transaction. Full ledgers, with every signature, are
in `spike/results/round-<id>.json`.

## Setup

- **Rollup:** `devnet-tee.magicblock.app`, validator `MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo`,
  running validator **2.1.3** (the public docs page still says 1.1.1). Slots are 10 ms, so four
  ticks a second is one tick every 25 slots.
- **Versions that compile and run:** Anchor **1.1.2**, `ephemeral-rollups-sdk` **0.18.2** (features
  `anchor`, `access-control`, `vrf`, `crank`), `hydra-api` **0.2.2**. This replaces the CLAUDE.md pin
  of SDK 0.18.2 with Anchor 1.0.2 — that Anchor is too old for this SDK. SDK 0.20.1 is the newest but
  needs Anchor ≥ 1.2.2; it is untested here.
- **Deploys must be SBPF v3.** Devnet has turned on `disable_sbpf_v0_v1_v2_deployment`, so a program
  has to be built with `cargo-build-sbf --tools-version v1.54 --arch v3`. The installed Solana CLI
  (3.1.10) cannot read or deploy a v3 object, so `spike/deploy.mjs` talks to the loader directly.
- **Programs:** `dive-spike` `4ELVJBXwSS7wbEXLCXJzUoPo7AAUxsnUaxcmieM2vdrR`, and an attacker program
  `thief` `3eCWKyauQnD42oRCFZbq7vxbCutCrKamcNgHk97Cnj6W` used only to test the secrecy.
- **Funding:** the main devnet faucet refused every request. MagicBlock's RPC faucet
  (`rpc.magicblock.app/devnet`) gave 1 SOL at a time, 3 SOL in all. The deployer keypair lives
  outside the repo in `~/.dive-devnet/`; existing wallets were never touched.

Each round opens a fresh table on Solana, delegates it, runs 240 ticks (60 s) on the rollup with six
seats trading, rings the bell, reveals, scores, commits the result back to Solana, and pays out in
test tokens. Player inputs run gasless on the rollup.

---

## a. Can a Hydra crank run `tick` ~4×/s and write to an account nobody can read?

**Yes.** Across five full rounds the Hydra crank held exactly four ticks a second for the whole
60 seconds, worst gap 250 ms, while each tick wrote the VRF seed and the hidden input log into the
private `Sealed` account. Players sent 360 `act` transactions a round, all confirmed, median 247–280 ms.

- Hydra, worst-case load: round `1797485155`, table `GWJ3JX6SxpMfyMCaewV3mRD3cWuT1mUqja5rANcPHj18` —
  240 ticks, 4.00/s, worst gap 250 ms, 360/360 acts.
- The VRF was delivered into `Sealed` only (`how=0`), and the round still revealed, scored and paid.

Three findings on the crank:

- **The older ScheduleTask crank behaves identically** — round `1797485658`, 240 ticks at 4.01/s,
  start `3foBRhtAEoLp3Fj9sXzERZf7TJokbTSefRcnGLpPPQjFxntPuCZvWhsMPtpxEVGceDVoiio6VWsZrR4KLeGk4e7t`.
  On validator 2.x it is forwarded to a Hydra crank, so it is **not an independent fallback**: if the
  Hydra service is down, ScheduleTask is down with it. The design note calling it "the fallback"
  should change.
- **The real fallback is a host-driven tick.** Round `1797485491` (`crank=host`), table
  `DF6i6QJTyPqPQVGJkg9cGgNhKDco4xKmoE9QftPfoiTF` — a plain loop sending `tick_by_host` held 3.96/s,
  but with a worse worst gap of 600 ms. Good enough as a safety net, jerkier than the crank.
- **A stranger cannot forge a tick.** `tick` is gated by the SDK's `require_hydra_crank`, which reads
  the instructions sysvar and checks, by introspection, that a genuine Hydra crank trigger sits
  directly before it. A wallet-built `tick` against a live table was rejected — "Incorrect authority
  provided" from the observer and from the deployer (table `EBkYZoR2tpGYjzKqhMMcuHFmPRLZ177B5ctAZQg4EUZo`).
  So only this table's own crank can drive its clock.

## b. When the VRF number arrives, can a second wallet find it?

**No**, not through any route tried, and the seed is salted on top of that. Tested on rounds
`1797438127` and `1797438270` with three observers reading everything they could while the round was
still secret: a stranger with no login (1,079 RPC replies), a different logged-in wallet (1,213), and
a seated player (2,451).

What each tried: account reads (`getAccountInfo`, `getMultipleAccounts`, `getProgramAccounts`),
transaction reads in every encoding, signature histories, log subscriptions, and the `thief` program
copying a target account into its own public account — by simulation and by real transaction.

- **The real VRF number, the seed, and all six player salts appeared in no observer's data, by any
  route.** Private accounts return `null`; their histories come back empty; `getBlock` is "Access
  denied"; a private transaction read by its signature is blanked to slot, time and success only.
- **Player orders leaked only to their own owner.** Player 0 could read seat 0's orders (its own) and
  nothing else; no stranger read any order.
- **The controls worked, so the probes are real.** A number written to the public `Table` on
  purpose, and a VRF deliberately steered to the public `Table`, were found by everyone — the latter
  even recovered as a SHA-256 pre-image inside the raw transaction. If the private VRF had leaked the
  same way, the same search would have caught it.
- **The cross-program read is refused.** `thief` copying the public `Table` succeeded by every route;
  `thief` copying `Sealed` or another player's seat was refused "Access denied" on both simulate and
  send. The permission filter keys on the account's owning program, not on who sends the transaction.
- **The salt mix holds.** After the bell the seed was revealed as `sha256(vrf ‖ salt0 ‖ … ‖ salt5)`,
  so even the randomness service, which knows the number it produced, cannot predict the seed without
  all six secret salts.

**One residual risk, not fully closed.** The hardest attack is to abuse MagicBlock's *own* trusted
services — get their Hydra crank or VRF callback to run an instruction that reads `Sealed` for the
attacker. The reason it almost certainly fails: a scheduled or callback instruction still runs some
program, and that program is still not `Sealed`'s owner, so the same owner-program filter that
refused `thief` directly should refuse it when a trusted service sends it — exactly as a crank-sent
`thief` tick would be refused. I did not build that exploit to confirm it end to end. Before the real
build, confirm with MagicBlock that a crank/VRF-sent instruction carries no elevated account access.
Lower-severity, also worth a line in the threat model: an attacker could hide the target behind an
address lookup table (a v0 transaction) so it never shows in the account list — this changes what an
observer *sees*, not what they can *read*, but confirm the filter still applies to looked-up accounts.

## c. Does a realistic tick fit under 200,000 compute units?

**Yes, with enormous headroom.** Measured from transaction meta, because the
`sol_remaining_compute_units` syscall is not available on devnet.

Round `1797485155` ran the worst case — six seats trading on **every** tick plus six slip rolls, the
shuffle, the public `Table` and the private `Sealed` account, 240 times over, 1,062 trades filled:

| | compute units |
| --- | --- |
| Worst steady-state tick | **≈ 9,195** |
| Mean tick | ≈ 8,400 |
| Ticks over 100,000 | 0 |
| Ticks over 200,000 | 0 |

That is about 5% of the budget. The only transaction above ~9,200 units was the one-time crank
creation (16,603). The real game trades at most every fourth tick, so this is a conservative ceiling.
The earlier design estimate (84,000 for a 16-player tick, from PNL Royale) was far too pessimistic for
our six seats.

## d. Can the rollup commit a result and pay out from a vault that was never delegated? And if the automatic payout fails, can anyone pay out by hand, exactly once?

**Yes to both.** The `Vault` and `Pot` are never delegated; only the `Table` goes to the rollup and
comes home carrying the scored chips.

- **Automatic commit and payout** fired on four rounds: the committed `Table` triggered a payout from
  the undelegated vault in test tokens, split by chips. Round `1797485155` (`how=0`) landed it
  automatically; `1797485573` did it with `settle_alone`, where the `Table` PDA signs its own payout
  with no host transaction at all.
- **When the automatic payout does not run** (round `1797485362`, settled commit-only), the `Table`
  came home with `paid = 0` and nobody had been paid. Then:
  - the **observer wallet** — which never joined the game — called `payout` by hand and it succeeded:
    `paid` 0 → 1, every payee received its chip-proportional share
    (`59X1Y5V6npg8UEZZ27VgsfvMPts99wEGPsLVndZUuecxdJsyCcdzyA779Gp2c8ZiiVgiz4LkXJshs8XHYCAv9nQM`);
  - a **second** call, from a different wallet, was refused — custom error `0x1770`, `paid` stayed 1,
    no double spend (`R3QRuDZQRxwHfqGgy5hxUvPaj6CE7AreHxrMU1SJWbP3LakviFqBYgi8jKkJPv7dqrmpfjwuAQGZix9ei8uZ1ak`).
  - A by-hand call **after** a successful automatic payout is refused the same way
    (`5FeFE8F37e8veLpUMWmR3tXxA6Z1j2Dvb255TsBzb25LkpBvYK5wQi4JFtuFtFkk4LiN24h63PEHqihmUUUBYUah`).

So `payout` is permissionless, guarded by one `paid` flag on the `Pot`: anyone can finish a stuck
round, and it can only ever pay once.

---

## Verdicts

| | Question | Verdict |
| --- | --- | --- |
| a | Hydra crank at ~4/s into a hidden account | **Yes** |
| b | Second wallet can find the VRF / seed / salts | **No** (one trusted-service vector left to confirm) |
| c | A heavy tick under 200,000 CU | **Yes** — ≈ 9,200, worst case |
| d | Commit + undelegated-vault payout, with a once-only manual fallback | **Yes** |

The architecture stands. Build it.

## What this changes in the plan

- Pin **Anchor 1.1.2 with SDK 0.18.2**, not Anchor 1.0.2.
- Build and deploy with **platform-tools v1.54, `--arch v3`**; the stock Solana CLI 3.1.10 cannot
  deploy to devnet, so keep the direct-loader deploy script.
- **ScheduleTask is not an independent fallback.** The host-driven tick is the real safety net if
  MagicBlock's crank service is unavailable.
- Schedule the crank for just the ticks a round needs, or cancel it at reveal. In the spike it kept
  running harmless no-ops past the bell.
- Before the real build, get MagicBlock to confirm that crank- and VRF-sent instructions have no
  elevated access to private accounts (residual risk in b).

## Signatures and data

Every round's full ledger — opens, delegations, ticks, acts, reveal, settle, payout, and spy replies
— is saved under `spike/results/`. The deploys are `dive-spike`
`Jvb26QF5WiWgN9e6i4UWaF2gcW5FBHmUcbeVXutfoJyWbBdpFCYjXeCB63HTfs5g3zEnEnj11jRw2gafq57fsvo` and `thief`
`5Mn4R9PcJ1Z7sVA3mexueDTj4V47ijBLZJj912g2v8WrjKixfC3VcxcaYkmyJ5ySYsekeTdEgArkjMS2qSoL5dmw`.
