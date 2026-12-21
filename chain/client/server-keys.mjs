// Makes a separate set of keys for a keeper on a public server, so the deployer key (which can upgrade the
// program) never leaves this machine. Devnet and test tokens only.
//   node client/server-keys.mjs [sol=1.5] [dir=~/.dive-server]
// Creates: a "keeper" host key with test SOL (from the faucet, topped up from the deployer), its own test-token
// mint, and six bot keys with token accounts for that mint. Writes them to `dir`, plus DIVE_KEYS_JSON.txt: the
// same keys in one line, to paste into the server's secret settings. Run it again to top up the SOL.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { Connection, Keypair, LAMPORTS_PER_SOL, SystemProgram, Transaction, sendAndConfirmTransaction, PublicKey } from '@solana/web3.js';
import { createMint, getMint, getOrCreateAssociatedTokenAccount } from '@solana/spl-token';

const args = Object.fromEntries(process.argv.slice(2).map(a => a.split('=')));
const want = Number(args.sol ?? 1.5) * LAMPORTS_PER_SOL, dir = args.dir || path.join(os.homedir(), '.dive-server');
const repo = path.resolve(new URL('../..', import.meta.url).pathname.replace(/%20/g, ' '));
if (path.resolve(dir).startsWith(repo)) throw new Error('Keep the server keys outside the repo');
const base = new Connection(process.env.BASE_RPC || 'https://rpc.magicblock.app/devnet', 'confirmed');
fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

const load = f => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(f))));
const key = name => {
  const f = path.join(dir, name + '.json');
  if (!fs.existsSync(f)) fs.writeFileSync(f, JSON.stringify([...Keypair.generate().secretKey]), { mode: 0o600 });
  return load(f);
};
const keeper = key('keeper'), bots = Array.from({ length: 6 }, (_, i) => key('player' + i));
const sol = async () => base.getBalance(keeper.publicKey);
console.log('keeper', keeper.publicKey.toBase58(), (await sol()) / LAMPORTS_PER_SOL, 'SOL');

// SOL: the faucet first (1 SOL a request), then the deployer for whatever is still missing.
for (let k = 0; k < 2 && await sol() < want; k++) {
  try { const s = await base.requestAirdrop(keeper.publicKey, LAMPORTS_PER_SOL); await base.confirmTransaction(s, 'confirmed'); console.log('  faucet gave 1 SOL'); }
  catch (e) { console.log('  faucet refused:', e.message.slice(0, 80)); break; }
}
const short = want - await sol();
if (short > 0) {
  const deployer = load(path.join(os.homedir(), '.dive-devnet', 'deployer.json'));
  await sendAndConfirmTransaction(base, new Transaction().add(SystemProgram.transfer({ fromPubkey: deployer.publicKey, toPubkey: keeper.publicKey, lamports: short })), [deployer]);
  console.log(`  deployer sent ${short / LAMPORTS_PER_SOL} SOL`);
}

// The keeper's own mint, with the same decimals as the local one, and a token account for each bot.
const setupFile = path.join(dir, 'setup.json');
let setup = fs.existsSync(setupFile) ? JSON.parse(fs.readFileSync(setupFile)) : null;
if (!setup) {
  const local = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.dive-devnet', 'setup.json')));
  const { decimals } = await getMint(base, new PublicKey(local.mint));
  const mint = await createMint(base, keeper, keeper.publicKey, null, decimals);
  const payees = [];
  for (const b of bots) payees.push((await getOrCreateAssociatedTokenAccount(base, keeper, mint, b.publicKey)).address.toBase58());
  setup = { mint: mint.toBase58(), payees };
  fs.writeFileSync(setupFile, JSON.stringify(setup, null, 1));
  console.log('  new test-token mint', setup.mint);
}

const blob = { keeper: [...keeper.secretKey], ...Object.fromEntries(bots.map((b, i) => ['player' + i, [...b.secretKey]])), setup };
fs.writeFileSync(path.join(dir, 'DIVE_KEYS_JSON.txt'), JSON.stringify(blob), { mode: 0o600 });
console.log(`keeper has ${(await sol()) / LAMPORTS_PER_SOL} SOL. Keys in ${dir}`);
console.log(`Run the keeper with them:  DIVE_KEYS=${dir} DIVE_HOST=keeper node keeper.mjs`);
console.log(`Or on a host: set DIVE_HOST=keeper and DIVE_KEYS_JSON to the contents of ${path.join(dir, 'DIVE_KEYS_JSON.txt')} (a secret)`);
