// Shared helpers for Dive on devnet and the private rollup. Devnet and test tokens only.
// Keys live in ~/.dive-devnet, outside the repo (or DIVE_KEYS, or all in DIVE_KEYS_JSON on a server).
// Nothing here touches ~/.config/solana.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import crypto from 'node:crypto';
import { Connection, Keypair, PublicKey, Transaction, TransactionInstruction, SystemProgram, ComputeBudgetProgram } from '@solana/web3.js';
import { getAuthToken, delegationRecordPdaFromDelegatedAccount, delegationMetadataPdaFromDelegatedAccount, delegateBufferPdaFromDelegatedAccountAndOwnerProgram, permissionPdaFromAccount, DELEGATION_PROGRAM_ID, PERMISSION_PROGRAM_ID, EPHEMERAL_VAULT_ID } from '@magicblock-labs/ephemeral-rollups-sdk';
import { TOKEN_PROGRAM_ID } from '@solana/spl-token';
import nacl from 'tweetnacl'; import bs58 from 'bs58';

export { bs58, fs, path, crypto, PublicKey, Transaction, TransactionInstruction, Keypair, Connection, SystemProgram, ComputeBudgetProgram, TOKEN_PROGRAM_ID };
export const KEYS = process.env.DIVE_KEYS || path.join(os.homedir(), '.dive-devnet');
// On a hosted keeper every key can come in one secret setting instead of files:
// {"keeper": [64 numbers], "player0": [...], ..., "player5": [...], "setup": {"mint": ..., "payees": [...]}}
const BLOB = process.env.DIVE_KEYS_JSON ? JSON.parse(process.env.DIVE_KEYS_JSON) : null;
export const HERE = new URL('..', import.meta.url).pathname.replace(/%20/g, ' ');
export const OUT = path.join(HERE, 'results');
fs.mkdirSync(OUT, { recursive: true });
export const BASE = process.env.BASE_RPC || 'https://rpc.magicblock.app/devnet';
export const TEE = 'https://devnet-tee.magicblock.app';
export const DIVE = new PublicKey('7zZyyVkyvWXLHQfah1sbQK6tTKETEoKPzUekEUNu79C');
export const MAGIC = new PublicKey('Magic11111111111111111111111111111111111111');
export const MAGIC_CONTEXT = new PublicKey('MagicContext1111111111111111111111111111111');
export const HYDRA = new PublicKey('eHyd5BU8QffvHi4GnXwxrK4WpS7pM2x9UGKHBWii7mf');
export const VRF = new PublicKey('Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz');
export const QUEUE = new PublicKey('5hBR571xnXppuCPveTrctfTU7tJLSN94nq7kv7FRK5Tc');
export const IXS = new PublicKey('Sysvar1nstructions1111111111111111111111111');
export const SLOT_HASHES = new PublicKey('SysvarS1otHashes111111111111111111111111111');
export const RENT_VAULT = EPHEMERAL_VAULT_ID;
export const SEATS = 6, TPS = 4, TICKS = 240, CLOSE = 180, CALL_WINDOW = 20, MAX_TICKS = 260, ONE = 1000;
/** Seconds after a table opens before an unfinished round can be refunded (REFUND_AFTER in the program). */
export const REFUND_AFTER = 20 * 60;
export const PHASE = ['open', 'full', 'seeded', 'playing', 'bell', 'final'];

export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const key = name => {
  if (BLOB) { if (!BLOB[name]) throw new Error(`DIVE_KEYS_JSON has no "${name}"`); return Keypair.fromSecretKey(Uint8Array.from(BLOB[name])); }
  const f = path.join(KEYS, name + '.json');
  if (!fs.existsSync(f)) fs.writeFileSync(f, JSON.stringify([...Keypair.generate().secretKey]), { mode: 0o600 });
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(f))));
};
/** The test-token mint and the bots' token accounts. */
export const setup = () => BLOB ? BLOB.setup : JSON.parse(fs.readFileSync(path.join(KEYS, 'setup.json')));
const buf = s => typeof s === 'string' ? Buffer.from(s) : s.toBuffer ? s.toBuffer() : Buffer.from(s);
export const pda = (seeds, program = DIVE) => PublicKey.findProgramAddressSync(seeds.map(buf), program)[0];
export const u64 = n => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
export const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
export const sha = (...x) => { const h = crypto.createHash('sha256'); x.forEach(b => h.update(b)); return h.digest(); };
const disc = name => sha('global:' + name).subarray(0, 8);
export const w = (k, s = false) => ({ pubkey: k, isSigner: s, isWritable: true });
export const r = (k, s = false) => ({ pubkey: k, isSigner: s, isWritable: false });
const ix = (name, keys, ...data) => new TransactionInstruction({ programId: DIVE, keys, data: Buffer.concat([disc(name), ...data.map(d => Buffer.from(d))]) });

// A request that fails on the network (a reset, a DNS or TLS blip) is tried again, up to four times.
// Only the connection failing is retried, never an answer from the RPC, so nothing runs twice by mistake;
// sending the same signed transaction again is harmless, as it has the same signature.
const steady = async (input, init) => {
  for (let k = 0; ; k++) {
    try { return await fetch(input, init); }
    catch (e) { if (k >= 3) throw e; await new Promise(r => setTimeout(r, 300 * (k + 1))); }
  }
};
export const base = new Connection(BASE, { commitment: 'confirmed', fetch: steady });
const tokens = new Map();
export async function tokenFor(kp) {
  const k = kp.publicKey.toBase58();
  if (!tokens.has(k)) tokens.set(k, (await getAuthToken(TEE, kp.publicKey, async m => nacl.sign.detached(m, kp.secretKey))).token);
  return tokens.get(k);
}
/** A rollup connection logged in as this key: it can read what this key is allowed to read. */
export async function rollup(kp) {
  const t = await tokenFor(kp);
  return new Connection(`${TEE}?token=${t}`, { commitment: 'confirmed', wsEndpoint: `${TEE.replace('https', 'wss')}?token=${t}`, fetch: steady });
}

export const ledger = [];
const hashes = new Map();
/** A recent blockhash, reused briefly: a second on the rollup, where slots are 10 ms, longer on Solana. */
async function blockhash(conn, fresh) {
  const k = conn.rpcEndpoint, h = hashes.get(k), ttl = k.startsWith(TEE) ? 1000 : 15000;
  if (h && !fresh && Date.now() - h.at < ttl) return h;
  for (let k2 = 0; ; k2++) {                     // a dropped request is common; a few tries cover it
    try { const b = await conn.getLatestBlockhash(), h2 = { hash: b.blockhash, last: b.lastValidBlockHeight, at: Date.now() }; hashes.set(k, h2); return h2; }
    catch (e) { if (k2 >= 3) throw e; await sleep(300 * (k2 + 1)); }
  }
}
/** Sends one transaction and waits for it. The first signer pays. With `mayFail`, any failure,
 *  network ones included, comes back as a row with ok: false instead of throwing. */
export async function send(conn, where, name, ixs, signers, opts = {}) {
  try { return await sendOnce(conn, where, name, ixs, signers, opts); }
  catch (e) { if (!opts.mayFail) throw e; return { where, name, ok: false, err: e.message }; }
}
async function sendOnce(conn, where, name, ixs, signers, opts) {
  const tx = new Transaction().add(...[ixs].flat());
  tx.feePayer = signers[0].publicKey;
  // A transaction with nothing random in it (a host tick) needs its own blockhash, or a repeat is refused as a duplicate.
  const bh = await blockhash(conn, opts.fresh); tx.recentBlockhash = bh.hash; tx.sign(...signers);
  const expected = bs58.encode(tx.signature), raw = tx.serialize();
  let sig;
  try { sig = await conn.sendRawTransaction(raw, { skipPreflight: !!opts.skipPreflight, preflightCommitment: 'confirmed' }); }
  catch (e) {
    const row = { where, name, sig: expected, ok: false, err: e.transactionMessage || e.message, logs: e.transactionLogs || e.logs };
    if (!opts.quiet) ledger.push(row);
    if (opts.mayFail) return row;
    console.error(JSON.stringify(row, null, 1)); throw e;
  }
  if (opts.noWait) return { where, name, sig, ok: true };
  for (let i = 0; i < 120; i++) {
    const s = (await conn.getSignatureStatuses([sig])).value[0];
    if (s && (s.confirmationStatus !== 'processed' || where === 'rollup')) {
      const row = { where, name, sig, ok: !s.err, err: s.err ? JSON.stringify(s.err) : undefined, slot: s.slot };
      if (!opts.quiet) ledger.push(row);
      if (s.err && !opts.mayFail) { console.error(row); throw new Error(name + ' failed: ' + row.err); }
      if (!opts.quiet) console.log(`  ${row.ok ? 'ok ' : 'ERR'} ${where.padEnd(6)} ${name.padEnd(16)} ${sig}`);
      return row;
    }
    await sleep(where === 'rollup' ? 100 : 700);
    // a transaction can be dropped on the way to the leader: send the same one again now and then until it lands.
    // It has the same signature, so it can only ever land once
    if (i % (where === 'rollup' ? 10 : 3) === 2) conn.sendRawTransaction(raw, { skipPreflight: true }).catch(() => {});
  }
  // On Solana, once its blockhash has expired it can never land, so signing it afresh is safe
  if (where === 'solana' && !opts.again && !(await conn.getSignatureStatuses([sig], { searchTransactionHistory: true })).value[0] && await conn.getBlockHeight() > bh.last) {
    console.log(`  ${name} was dropped; sending it again`); return sendOnce(conn, where, name, ixs, signers, { ...opts, fresh: true, again: true });
  }
  const row = { where, name, sig, ok: false, err: 'never confirmed' }; ledger.push(row);
  if (opts.mayFail) return row; throw new Error(name + ' never confirmed ' + sig);
}
/** What each token account gained (or lost) in one Solana transaction, read from the transaction itself, so
 *  other transactions touching the same wallets at the same time don't blur it. Settlement transactions are
 *  version 1, which this web3.js can't parse, so this asks the RPC directly. */
export async function moved(sig) {
  const body = { jsonrpc: '2.0', id: 1, method: 'getTransaction', params: [sig, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 1, commitment: 'confirmed' }] };
  const t = (await (await fetch(BASE, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json()).result;
  if (!t) return null;
  const k = t.transaction.message.accountKeys.map(a => a.pubkey), pre = Object.fromEntries(t.meta.preTokenBalances.map(b => [b.accountIndex, BigInt(b.uiTokenAmount.amount)]));
  return Object.fromEntries(t.meta.postTokenBalances.map(b => [k[b.accountIndex], Number(BigInt(b.uiTokenAmount.amount) - (pre[b.accountIndex] ?? 0n))]));
}
export const save = (name, data) => { fs.writeFileSync(path.join(OUT, name), JSON.stringify(data, (k, v) => typeof v === 'bigint' ? v.toString() : v, 1)); console.log('saved chain/results/' + name); };

// ---- Reading accounts. Offsets are pinned by the `layout` test in program/src/lib.rs. ----
const six = f => Array.from({ length: SEATS }, (_, i) => f(i));
export function readHand(d, o) {
  return {
    cash: Number(d.readBigUInt64LE(o)), pos: six(j => Number(d.readBigInt64LE(o + 8 + j * 8))), spent: six(j => Number(d.readBigUInt64LE(o + 56 + j * 8))),
    paid: six(j => Number(d.readBigInt64LE(o + 104 + j * 8))), orders: [...d.subarray(o + 152, o + 160)],
    push: d[o + 160], drop: d[o + 161], want: d[o + 162], calls: d[o + 163], dived: d[o + 164]
  };
}
export function readBoard(d, o) {
  return {
    yes: six(j => Number(d.readBigUInt64LE(o + j * 8))), no: six(j => Number(d.readBigUInt64LE(o + 48 + j * 8))),
    height: six(j => d.readUInt32LE(o + 96 + j * 4)), fellAt: six(j => { const f = d.readUInt16LE(o + 120 + j * 2); return f === 0xffff ? -1 : f; }),
    tick: d.readUInt16LE(o + 132), fallen: d[o + 134], summit: d[o + 135], pushing: d[o + 136], fellPush: d[o + 137], over: d[o + 138]
  };
}
export function readTable(d) {
  const o = 8, pk = at => new PublicKey(d.subarray(o + at, o + at + 32));
  return {
    id: Number(d.readBigUInt64LE(o)), entry: Number(d.readBigUInt64LE(o + 8)), opened: Number(d.readBigInt64LE(o + 16)),
    host: pk(24), mint: pk(56), crank: pk(88), wallets: six(i => pk(120 + i * 32)), keys: six(i => pk(312 + i * 32)), payees: six(i => pk(504 + i * 32)),
    board: readBoard(d, o + 696), hands: six(i => readHand(d, o + 840 + i * 168)),
    left: six(i => Number(d.readBigUInt64LE(o + 1848 + i * 8))), chips: six(i => Number(d.readBigUInt64LE(o + 1896 + i * 8))), calls: six(i => Number(d.readBigInt64LE(o + 1944 + i * 8))),
    seed: Buffer.from(d.subarray(o + 1992, o + 2024)), log: Buffer.from(d.subarray(o + 2024, o + 5144)),
    joined: d[o + 5144], bots: d[o + 5145], dived: d[o + 5146], phase: d[o + 5147], bump: d[o + 5148]
  };
}
export const readSeat = d => ({ hand: readHand(d, 8), table: new PublicKey(d.subarray(176, 208)), wallet: new PublicKey(d.subarray(208, 240)), key: new PublicKey(d.subarray(240, 272)), index: d[272] });
export const readSealed = d => ({ table: new PublicKey(d.subarray(8, 40)), vrf: Buffer.from(d.subarray(40, 72)), seed: Buffer.from(d.subarray(72, 104)), salts: six(i => Buffer.from(d.subarray(104 + i * 32, 136 + i * 32))), hasVrf: d[296], salted: d[297] });
export const readPot = d => ({ table: new PublicKey(d.subarray(8, 40)), amount: Number(d.readBigUInt64LE(40)), paid: !!d[48], refunded: !!d[49] });
export const price = (b, j) => b.no[j] / (b.yes[j] + b.no[j]);

// ---- One table and everything derived from it ----
export function addresses(host, id) {
  const table = pda(['table', host, u64(id)]), sealed = pda(['sealed', table]);
  return { id, host, table, sealed, seats: six(i => pda(['seat', table, [i]])), pot: pda(['pot', table]), vault: pda(['vault', table]),
    crank: pda(['crank', table, Buffer.alloc(32, 7)], HYDRA), perm: k => permissionPdaFromAccount(k) };
}
const bool = b => Buffer.from([b ? 1 : 0]);
export const make = {
  openTable: (a, mint, entry) => ix('open_table', [w(a.host, true), w(a.table), w(a.pot), w(a.vault), r(mint), r(TOKEN_PROGRAM_ID), r(SystemProgram.programId)], u64(a.id), u64(entry)),
  join: (a, player, i, key, source, payee, bot) => ix('join', [r(player, true), w(a.table), w(a.pot), w(a.vault), w(source), r(payee), r(TOKEN_PROGRAM_ID)], [i], key.toBuffer(), bool(bot)),
  start: a => ix('start', [w(a.host, true), w(delegateBufferPdaFromDelegatedAccountAndOwnerProgram(a.table, DIVE)), w(delegationRecordPdaFromDelegatedAccount(a.table)), w(delegationMetadataPdaFromDelegatedAccount(a.table)), w(a.table), r(DIVE), r(DELEGATION_PROGRAM_ID), r(SystemProgram.programId)], u64(a.id)),
  payout: (a, payees, name = 'payout') => ix(name, [w(a.pot), w(a.vault), r(a.table), r(TOKEN_PROGRAM_ID), ...payees.map(k => w(k))]),
  hide: (a, payer, name, target, ...data) => ix(name, [r(payer, true), w(a.table), w(target), w(a.perm(target)), w(RENT_VAULT), r(MAGIC), r(PERMISSION_PROGRAM_ID)], ...data),
  salt: (a, player, i, salt) => ix('salt', [r(player, true), r(a.table), w(a.sealed)], [i], salt),
  roll: (a, payer, nonce) => ix('roll', [w(payer, true), r(a.table), r(a.sealed), w(QUEUE), r(pda(['identity'])), r(VRF), r(SLOT_HASHES), r(SystemProgram.programId)], nonce),
  begin: (a, every, runs, cu) => ix('begin', [r(a.host, true), w(a.table), r(a.sealed), w(a.crank), w(RENT_VAULT), r(MAGIC), r(HYDRA), ...a.seats.map(s => r(s))], u64(every), u64(runs), u32(cu)),
  tickByHost: a => ix('tick_by_host', [w(a.table), w(a.sealed), ...a.seats.map(s => w(s)), r(a.host, true)]),
  act: (a, player, i, m) => ix('act', [r(player, true), w(a.seats[i])], [m.push | 0, m.drop | 0, m.order | 0, m.want | 0], crypto.randomBytes(4)),
  reveal: (a, payer) => ix('reveal', [r(payer, true), w(a.table), r(a.sealed), w(RENT_VAULT), r(MAGIC), r(PERMISSION_PROGRAM_ID), ...a.seats.map(s => r(s)), w(a.perm(a.sealed)), ...a.seats.map(s => w(a.perm(s)))]),
  closeRound: (a, payer) => ix('close_round', [w(payer, true), w(a.table), r(DIVE), r(MAGIC), w(MAGIC_CONTEXT)]),
};
/** An order as one byte, as the rules crate has it: 1 + stock * 2, plus 1 to buy. */
export const order = (stock, buy) => 1 + stock * 2 + (buy ? 1 : 0);

// ---- The rules, compiled from chain/rules, for replaying a finished round ----
export async function rules() {
  const file = path.join(HERE, 'target/wasm32-unknown-unknown/release/dive_rules_wasm.wasm');
  return (await WebAssembly.instantiate(fs.readFileSync(file))).instance.exports;
}
/** Plays a finished round again from its seed and log and returns what each seat should be paid. */
export function replay(W, t, pot) {
  new Uint8Array(W.memory.buffer, W.seed_ptr(), 32).set(t.seed);
  new Uint8Array(W.memory.buffer, W.log_ptr(), t.log.length).set(t.log);
  W.replay(t.board.tick, BigInt(pot));
  return { left: six(i => Number(W.left(i))), pay: six(i => Number(W.pay(i))), tick: W.tick(), heights: six(j => W.height(j)) };
}
