// One-off: a test token, and token accounts for six throwaway players.
import { base, key, players, save, fs, path, KEYS } from './lib.mjs';
import { createMint, getOrCreateAssociatedTokenAccount, mintTo } from '@solana/spl-token';
const host = key('deployer'), f = path.join(KEYS, 'setup.json');
if (fs.existsSync(f)) { console.log(fs.readFileSync(f, 'utf8')); process.exit(); }
const mint = await createMint(base, host, host.publicKey, null, 6);
const source = (await getOrCreateAssociatedTokenAccount(base, host, mint, host.publicKey)).address;
const sig = await mintTo(base, host, mint, source, host, 1_000_000_000_000n);
const payees = [];
for (const p of players()) payees.push((await getOrCreateAssociatedTokenAccount(base, host, mint, p.publicKey)).address);
const out = { mint: mint.toBase58(), source: source.toBase58(), payees: payees.map(String), mintSignature: sig };
fs.writeFileSync(f, JSON.stringify(out, null, 1)); console.log(out);
