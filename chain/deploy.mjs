// Builds and deploys the Dive program to devnet, or upgrades it: node deploy.mjs
// Devnet only accepts bytecode v3 now. That needs Solana platform-tools v1.54 or newer to build, and
// Solana CLI 3.1 can't read the result, so this talks to the program loader directly.
import { execSync } from 'node:child_process';
import { base, key, fs, Connection, PublicKey, SystemProgram, Transaction, TransactionInstruction, u32, u64, w, r, sleep, bs58 } from './client/lib.mjs';
import { DIVE } from './client/lib.mjs';
if (!key('program-game').publicKey.equals(DIVE)) throw new Error('the program key does not match declare_id');
const here = new URL('.', import.meta.url).pathname.replace(/%20/g, ' ');
execSync('cargo-build-sbf --tools-version v1.54 --arch v3 --manifest-path program/Cargo.toml', { cwd: here, stdio: ['ignore', 'ignore', 'pipe'] });
const elf = fs.readFileSync(`${here}target/deploy/dive.so`), conn = new Connection(process.env.RPC || 'https://rpc.magicblock.app/devnet', 'confirmed');
const LOADER = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111'), RENT = new PublicKey('SysvarRent111111111111111111111111111111111'), CLOCK = new PublicKey('SysvarC1ock11111111111111111111111111111111');
const payer = key('deployer'), program = key('program-game'), buffer = key('buffer-game');
const data = PublicKey.findProgramAddressSync([program.publicKey.toBuffer()], LOADER)[0];
const ins = (keys, ...d) => new TransactionInstruction({ programId: LOADER, keys, data: Buffer.concat(d) });
async function go(ixs, signers, wait = true) {
  const tx = new Transaction().add(...ixs); tx.feePayer = payer.publicKey; tx.recentBlockhash = (await latest()); tx.sign(payer, ...signers);
  const sig = await conn.sendRawTransaction(tx.serialize(), { skipPreflight: !wait });
  for (let i = 0; wait && i < 60; i++) { const s = (await conn.getSignatureStatuses([sig])).value[0]; if (s?.err) throw new Error(JSON.stringify(s.err)); if (s && s.confirmationStatus !== 'processed') break; await sleep(800); }
  return sig;
}
let bh, at = 0; const latest = async () => { if (Date.now() - at > 15000) { bh = (await conn.getLatestBlockhash()).blockhash; at = Date.now(); } return bh; };
const size = 37 + elf.length;
if (!await conn.getAccountInfo(buffer.publicKey)) console.log('buffer', await go([
  SystemProgram.createAccount({ fromPubkey: payer.publicKey, newAccountPubkey: buffer.publicKey, lamports: await conn.getMinimumBalanceForRentExemption(size), space: size, programId: LOADER }),
  ins([w(buffer.publicKey), r(payer.publicKey)], u32(0))], [buffer]));
const N = 950;
for (let round = 0; round < 30; round++) {
  const have = (await conn.getAccountInfo(buffer.publicKey)).data.subarray(37), todo = [];
  for (let o = 0; o < elf.length; o += N) if (!have.subarray(o, o + N).equals(elf.subarray(o, o + N))) todo.push(o);
  console.log(`pieces left: ${todo.length}`); if (!todo.length) break;
  for (let i = 0; i < todo.length; i += 20) { await Promise.allSettled(todo.slice(i, i + 20).map(o => { const b = elf.subarray(o, o + N); return go([ins([w(buffer.publicKey), r(payer.publicKey, true)], u32(1), u32(o), u64(b.length), b)], [], false); })); await sleep(250); }
  await sleep(3500);
}
const old = await conn.getAccountInfo(program.publicKey);
let sig;
if (!old) sig = await go([
  SystemProgram.createAccount({ fromPubkey: payer.publicKey, newAccountPubkey: program.publicKey, lamports: await conn.getMinimumBalanceForRentExemption(36), space: 36, programId: LOADER }),
  ins([w(payer.publicKey, true), w(data), w(program.publicKey), w(buffer.publicKey), r(RENT), r(CLOCK), r(SystemProgram.programId), r(payer.publicKey, true)], u32(2), u64(elf.length))], [program]);
else {
  const room = (await conn.getAccountInfo(data)).data.length - 45;
  if (room < elf.length) console.log('extended', await go([ins([w(data), w(program.publicKey), r(SystemProgram.programId), w(payer.publicKey, true)], u32(6), u32(Math.max(10240, elf.length - room)))], []));
  sig = await go([ins([w(data), w(program.publicKey), w(buffer.publicKey), w(payer.publicKey), r(RENT), r(CLOCK), r(payer.publicKey, true)], u32(3))], []);
}
console.log(`${old ? 'upgraded' : 'deployed'} ${program.publicKey} (${elf.length} bytes) ${sig}`);
console.log('balance', await base.getBalance(payer.publicKey) / 1e9);
