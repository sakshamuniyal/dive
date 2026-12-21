// Writes docs/proof.md from the rounds saved in chain/results: every devnet round with links to check it.
//   node client/proof.mjs
import fs from 'node:fs'; import path from 'node:path';
const HERE = new URL('..', import.meta.url).pathname.replace(/%20/g, ' '), dir = path.join(HERE, 'results');
const X = 'https://explorer.solana.com/', Q = '?cluster=devnet', PROGRAM = '7zZyyVkyvWXLHQfah1sbQK6tTKETEoKPzUekEUNu79C';
const addr = a => `[${a.slice(0, 6)}…](${X}address/${a}${Q})`, tx = s => `[${s.slice(0, 6)}…](${X}tx/${s}${Q})`;
const sigOf = p => typeof p === 'string' ? p : Array.isArray(p) ? p.find(x => !x.err)?.sig : null;
const yes = b => b ? 'yes' : 'no';

const rows = [], notes = [], stopped = [];
// why a table stopped, in plain words
const why = e => /^nobody joined/.test(e) ? 'Nobody joined: the person never sent their join (in testing, an entry turned down in the wallet, or one asked for and left unsigned), so the bots’ entries went back.'
  : /^the keeper restarted/.test(e) ? 'The keeper stopped (a redeploy, or a test of stopping it) before the round began, which dropped the timer that would have refunded it; a later run found the table on Solana and refunded it.'
  : /^start never confirmed/.test(e) ? `The \`start\` transaction was dropped (${e.replace('start never confirmed ', '')}) while testing the keeper on a container held to Render’s free limits; fixed since by resending dropped transactions.` : e + '.';
for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort()) {
  const r = JSON.parse(fs.readFileSync(path.join(dir, f)));
  if (f.startsWith('refund')) { notes.push(`- **Refund** (${f}): a table whose round never finished. The program refused \`refund\` before its 20-minute timeout${r.earlyRefused ? '' : ' (not checked)'}, then returned every entry exactly: ${yes(r.ok)}. Table ${addr(r.table)}, refund ${tx(sigOf(r.refund) || '')}.`); continue; }
  const s = r.settlement || {}, people = r.people || [], kind = (r.kind || (people.length ? 'solo' : 'bots')) + (Object.keys(r.wallets || {}).length ? ', own wallet' : '');
  const idle = /idle/.test(r.note || ''), payout = sigOf(s.payoutTx);
  if (r.error) {   // a table that stopped before its round could finish: its entries came back through refund
    stopped.push(r.error.replace(/[1-9A-HJ-NP-Za-km-z]{60,}/g, s => s.slice(0, 6) + "…"));
    rows.push(`| ${r.at.slice(0, 16).replace('T', ' ')} | ${kind}, stopped³ | ${people.length} | – | – | – | ${r.refund ? 'refunded' : 'not yet'} | ${addr(r.table)} | ${r.refund ? tx(sigOf(r.refund)) : '–'} |`);
    continue;
  }
  const paidRight = s.matches || s.recheck?.matches;
  rows.push(`| ${r.at.slice(0, 16).replace('T', ' ')} | ${kind}${idle ? ', idle²' : ''} | ${people.length} | ${r.result?.ticks ?? '?'} | ${r.acts ? `${r.acts.ok}/${r.acts.sent}` : '–'} | ${yes(r.result?.replayMatches)} | ${yes(paidRight)}${s.recheck && !s.matches ? '¹' : ''} | ${addr(r.table)} | ${payout ? tx(payout) : '–'} |`);
}

const md = `# Dive on devnet: the record

Every round below ran on Solana devnet and MagicBlock's private rollup with program
[${PROGRAM}](${X}address/${PROGRAM}${Q}). Test tokens only. The page and \`chain/results/\` hold the full record of each round.

How to read the table:

- **Kind**: *bots* is six bots (\`npm run round\`). *solo* is one person and five bots. *friends* is a table shared by link. *own wallet*: a person paid the entry from their own wallet (a Wallet Standard wallet such as Phantom) and the payout went straight to it; their browser key still played the moves.
- **People**: how many seats people held. Bots, labelled as bots, held the rest.
- **Ticks**: quarter-seconds the round ran on the rollup (240 is 60 seconds).
- **Moves**: bot moves accepted by the program, out of those sent. Moves made by people are not counted here.
- **Replay**: scoring the round again from the seed and moves published at the bell (the same Rust rules, as WebAssembly) gives exactly the result the program stored.
- **Paid right**: every seat's payout in the payout transaction equals what that replay says, to the last unit.

| When (UTC) | Kind | People | Ticks | Moves | Replay | Paid right | Table | Payout |
|---|---|---|---|---|---|---|---|---|
${rows.join('\n')}

¹ The first check compared bot wallet balances before and after, and another table using the same bot wallets settled at the same time. Checked again from the payout transaction itself: right to the unit. The first result is kept in the record.

² A test table whose bots made no moves, run while chasing a stalled round.
${stopped.length ? `\n³ Stopped before play. The payout column links the \`refund\` that returned every entry once the program allowed it. ${[...new Set(stopped)].map(why).join(' ')}\n` : ''}
${notes.join('\n')}

## Check one yourself

1. Open a payout transaction: the program moves the tokens from the table's vault to each seat's token account. Only the program can move them: the vault belongs to the table's pot, an account only the program can sign for.
2. Open the table account: after the bell it holds the seed, every input and the final hands, so anyone can replay the round.
3. Or play one: the results screen replays your round in the browser and links its payout.
`;
fs.writeFileSync(path.join(HERE, '../docs/proof.md'), md);
console.log(`docs/proof.md: ${rows.length} rounds`);
