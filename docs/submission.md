# Solana Blitz v11: submission answers

Copy each field into the Proof of Work form at https://build.magicblock.app/?stage=blitz#submit (log in with Telegram; the form also asks for your name, email, country, role, X account and a wallet for prizes). The game is live at https://dive-c2i5.onrender.com (Render's free tier: the first visit after 15 quiet minutes takes about a minute to wake it).

## Project name

Dive

## Description

Dive is a 60-second party game where every climber is a stock. Six players race up a cliff while secretly longing and shorting each other's tickers, including their own. Short yourself, then let go on purpose: that's a dive, and to the table it looks exactly like a slip. Everyone gets five seconds to call it. At the bell every bet flips open and the pot is split by chips left.

The game only works if bets and slips stay secret, so each round runs on MagicBlock's Private Ephemeral Rollup (TEE). The table is delegated for the round. Each player's seat (chips, bets, salt) is readable only by that player's key, and the seed by nobody until the bell, through ER-local permissions. MagicBlock VRF supplies the randomness, mixed with every player's secret salt, so neither the host nor the VRF service knows the seed. A Hydra crank ticks the round four times a second, and players send a move every 250 ms with no fees or wallet pop-ups. At the bell the program scores the round, publishes the seed and every move, commits back to Solana, and pays out from a vault that never leaves Solana. Your browser replays the round in WebAssembly and checks the result. Connect your own wallet (Phantom, Solflare, Backpack) and it approves one thing a round, the 10 DIVE entry, and receives the payout in DIVE (the game's devnet test token), while a session key in the browser signs the moves; or play with no wallet at all. Solo against labelled bots or with friends by link, with a PnL card to post after every round. Devnet test tokens only.

## Categories (pick three)

Games · Privacy · DeFi

## Project website

https://dive-c2i5.onrender.com

## GitHub Project Repo

https://github.com/sakshamuniyal/dive

## Pitch & Demo

https://dive-c2i5.onrender.com/demo.mp4

A 104-second pitch with sound and captions, served by the game's own site: a phone joining with a wallet, a real devnet round (a dive nobody called, a dive caught, the bell), the replay check and the payout on Solana Explorer, how MagicBlock's private rollup keeps the bets secret, and tables with friends. A YouTube link works too, if you upload `docs/media/dive-demo.mp4` there.

## Explorer link (integration proof)

https://explorer.solana.com/address/7zZyyVkyvWXLHQfah1sbQK6tTKETEoKPzUekEUNu79C?cluster=devnet

The program on devnet. Its transactions show tables opening, delegating to MagicBlock, committing back and paying out. `docs/proof.md` lists every round with links to its table and payout.

## On-chain addresses

- `7zZyyVkyvWXLHQfah1sbQK6tTKETEoKPzUekEUNu79C`: the Dive program (devnet)
- `GGGvegH1B3GSkJRuicgYeHsdhoh6hA46c15CVenrtWPo`: the hosted keeper's wallet, which opens tables and pays their fees

## Additional information

Play it first: one click at https://dive-c2i5.onrender.com, no wallet needed (the free server takes about a minute to wake after a quiet spell). Every round settles on devnet, and `docs/proof.md` lists each one with its table and payout on the explorer. The rules live in one Rust library shared by the program, the bots and the browser replay; `npm run parity` checks them against the JavaScript reference over thousands of rounds, and `npm test` plays thousands of bot rounds to keep the dive from paying too well. Devnet test tokens only: no real money, by design.
