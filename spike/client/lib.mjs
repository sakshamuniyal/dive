// Shared helpers for the throwaway spike. Devnet only.
// Keys live in ~/.dive-devnet, outside the repo. Nothing here touches ~/.config/solana.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import crypto from 'node:crypto';
import { Connection, Keypair, PublicKey, Transaction, TransactionInstruction, SystemProgram, ComputeBudgetProgram } from '@solana/web3.js';
import { getAuthToken, delegationRecordPdaFromDelegatedAccount, delegationMetadataPdaFromDelegatedAccount, delegateBufferPdaFromDelegatedAccountAndOwnerProgram, permissionPdaFromAccount, DELEGATION_PROGRAM_ID, PERMISSION_PROGRAM_ID, EPHEMERAL_VAULT_ID } from '@magicblock-labs/ephemeral-rollups-sdk';
import { TOKEN_PROGRAM_ID } from '@solana/spl-token';
import nacl from 'tweetnacl'; import bs58 from 'bs58';

export { bs58, fs, path, crypto, PublicKey, Transaction, TransactionInstruction, Keypair, Connection, SystemProgram, ComputeBudgetProgram, TOKEN_PROGRAM_ID, DELEGATION_PROGRAM_ID, PERMISSION_PROGRAM_ID };
export const KEYS = path.join(os.homedir(), '.dive-devnet');
export const OUT = new URL('../results/', import.meta.url).pathname.replace(/%20/g, ' ');
fs.mkdirSync(OUT, { recursive: true });
export const BASE = process.env.BASE_RPC || 'https://api.devnet.solana.com';
export const TEE = 'https://devnet-tee.magicblock.app';
export const VALIDATOR = new PublicKey('MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo');
export const DIVE = new PublicKey('4ELVJBXwSS7wbEXLCXJzUoPo7AAUxsnUaxcmieM2vdrR');
export const THIEF = new PublicKey('3eCWKyauQnD42oRCFZbq7vxbCutCrKamcNgHk97Cnj6W');
export const MAGIC = new PublicKey('Magic11111111111111111111111111111111111111');
export const MAGIC_CONTEXT = new PublicKey('MagicContext1111111111111111111111111111111');
export const HYDRA = new PublicKey('eHyd5BU8QffvHi4GnXwxrK4WpS7pM2x9UGKHBWii7mf');
export const VRF = new PublicKey('Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz');
export const QUEUE = new PublicKey('5hBR571xnXppuCPveTrctfTU7tJLSN94nq7kv7FRK5Tc');
export const IXS = new PublicKey('Sysvar1nstructions1111111111111111111111111');
export const SLOT_HASHES = new PublicKey('SysvarS1otHashes111111111111111111111111111');
export const RENT_VAULT = EPHEMERAL_VAULT_ID;

export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const key = name => {
  const f = path.join(KEYS, name + '.json');
  if (!fs.existsSync(f)) fs.writeFileSync(f, JSON.stringify([...Keypair.generate().secretKey]), { mode: 0o600 });
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(f))));
};
export const pda = (seeds, program = DIVE) => PublicKey.findProgramAddressSync(seeds.map(s => typeof s === 'string' ? Buffer.from(s) : s.toBuffer ? s.toBuffer() : Buffer.from(s)), program)[0];
export const u64 = n => { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(n)); return b; };
export const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
export const sha = (...x) => { const h = crypto.createHash('sha256'); x.forEach(b => h.update(b)); return h.digest(); };
export const disc = name => sha('global:' + name).subarray(0, 8);
export const w = (k, s = false) => ({ pubkey: k, isSigner: s, isWritable: true });
export const r = (k, s = false) => ({ pubkey: k, isSigner: s, isWritable: false });
export const ix = (program, name, keys, ...data) => new TransactionInstruction({ programId: program, keys, data: Buffer.concat([disc(name), ...data.map(d => Buffer.from(d))]) });

export const base = new Connection(BASE, 'confirmed');
const tokens = new Map();
export async function tokenFor(kp) {
  const k = kp.publicKey.toBase58();
  if (!tokens.has(k)) tokens.set(k, (await getAuthToken(TEE, kp.publicKey, async m => nacl.sign.detached(m, kp.secretKey))).token);
  return tokens.get(k);
}
export async function rollup(kp) {                       // a connection logged in as this wallet
  const t = await tokenFor(kp);
  return new Connection(`${TEE}?token=${t}`, { commitment: 'confirmed', wsEndpoint: `${TEE.replace('https', 'wss')}?token=${t}` });
}
export async function raw(url, method, params = []) {    // one JSON-RPC call, reply exactly as received
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const text = await res.text();
  try { return JSON.parse(text); } catch { return { http: res.status, text }; }
}

export const ledger = [];                                // every transaction this run sent
export async function send(conn, where, name, ixs, signers, opts = {}) {
  const tx = new Transaction().add(...[ixs].flat());
  tx.feePayer = signers[0].publicKey;
  const { blockhash } = await conn.getLatestBlockhash();
  tx.recentBlockhash = blockhash; tx.sign(...signers);
  const expected = bs58.encode(tx.signature);
  let sig;
  try { sig = await conn.sendRawTransaction(tx.serialize(), { skipPreflight: !!opts.skipPreflight, preflightCommitment: 'confirmed' }); }
  catch (e) {
    const row = { where, name, sig: expected, ok: false, err: e.transactionMessage || e.message, logs: e.transactionLogs || e.logs };
    ledger.push(row); if (opts.mayFail) return row;
    console.error(JSON.stringify(row, null, 1)); throw e;
  }
  for (let i = 0; i < 120; i++) {
    const s = (await conn.getSignatureStatuses([sig])).value[0];
    if (s && (s.confirmationStatus !== 'processed' || where === 'rollup')) {
      const row = { where, name, sig, ok: !s.err, err: s.err ? JSON.stringify(s.err) : undefined, slot: s.slot };
      ledger.push(row); if (s.err && !opts.mayFail) { console.error(row); throw new Error(name + ' failed: ' + row.err); }
      if (!opts.quiet) console.log(`  ${row.ok ? 'ok ' : 'ERR'} ${where.padEnd(6)} ${name.padEnd(22)} ${sig}`);
      return row;
    }
    await sleep(where === 'rollup' ? 100 : 700);
  }
  const row = { where, name, sig, ok: false, err: 'never confirmed' }; ledger.push(row);
  if (opts.mayFail) return row; throw new Error(name + ' never confirmed ' + sig);
}
export const save = (name, data) => { fs.writeFileSync(path.join(OUT, name), JSON.stringify(data, (k, v) => typeof v === 'bigint' ? v.toString() : v, 1)); console.log('saved results/' + name); };

// ---- Reading accounts ----
export function readTable(d) {
  let o = 8; const q = () => { const v = Number(d.readBigUInt64LE(o)); o += 8; return v; }, p = () => { const v = new PublicKey(d.subarray(o, o + 32)); o += 32; return v; };
  const i = () => { const v = d.readUInt32LE(o); o += 4; return v; }, six = f => Array.from({ length: 6 }, f);
  const t = { id: q(), yes: six(q), no: six(q), chips: six(q), firstSlot: q(), lastSlot: q() };
  t.host = p(); t.mint = p(); t.crank = p(); t.probe = Buffer.from(d.subarray(o, o + 32)); o += 32;
  t.wallets = six(p); t.payees = six(p); t.height = six(i); t.price = six(i);
  t.tick = i(); t.maxGap = i(); t.trades = i();
  t.fellAt = six(() => { const v = d.readUInt16LE(o); o += 2; return v; });
  for (const k of ['fallen', 'pushing', 'phase', 'bump', 'stress', 'kind']) t[k] = d[o++];
  return t;
}
export function readSealed(d) {
  let o = 8; const b = n => { const v = Buffer.from(d.subarray(o, o + n)); o += n; return v; };
  return { table: new PublicKey(b(32)), vrf: b(32), seed: b(32), salts: Array.from({ length: 6 }, () => b(32)), hasVrf: b(1)[0], salted: b(1)[0], bump: b(1)[0], pad: b(1)[0], log: b(1440) };
}

// ---- One table and everything derived from it ----
export function addresses(host, id) {
  const table = pda(['table', host, u64(id)]), sealed = pda(['sealed', table]);
  const seats = [0, 1, 2, 3, 4, 5].map(i => pda(['seat', table, [i]]));
  return { id, table, sealed, seats, pot: pda(['pot', table]), vault: pda(['vault', table]), crank: pda(['crank', table, Buffer.alloc(32, 7)], HYDRA),
    perm: k => permissionPdaFromAccount(k) };
}
export const players = () => [0, 1, 2, 3, 4, 5].map(i => key('player' + i));
export const make = {
  open: (a, host, mint, source, entry, stress, wallets, payees) => ix(DIVE, 'open', [w(host, true), w(a.table), w(a.pot), w(a.vault), r(mint), w(source), r(TOKEN_PROGRAM_ID), r(SystemProgram.programId)], u64(a.id), u64(entry), [stress], ...wallets.map(k => k.toBuffer()), ...payees.map(k => k.toBuffer())),
  delegate: (a, host) => ix(DIVE, 'delegate', [w(host, true), w(delegateBufferPdaFromDelegatedAccountAndOwnerProgram(a.table, DIVE)), w(delegationRecordPdaFromDelegatedAccount(a.table)), w(delegationMetadataPdaFromDelegatedAccount(a.table)), w(a.table), r(VALIDATOR), r(DIVE), r(DELEGATION_PROGRAM_ID), r(SystemProgram.programId)], u64(a.id)),
  hide: (a, payer, name, target, ...data) => ix(DIVE, name, [r(payer, true), w(a.table), w(target), w(a.perm(target)), w(RENT_VAULT), r(MAGIC), r(PERMISSION_PROGRAM_ID)], ...data),
  salt: (a, player, i, salt) => ix(DIVE, 'salt', [r(player, true), r(a.table), w(a.sealed)], [i], salt),
  roll: (a, payer, how, nonce) => ix(DIVE, 'roll', [w(payer, true), r(a.table), r(a.sealed), w(QUEUE), r(pda(['identity'])), r(VRF), r(SLOT_HASHES), r(SystemProgram.programId)], [how], nonce),
  start: (a, host, every, runs, cu) => ix(DIVE, 'start', [r(host, true), w(a.table), r(a.sealed), w(a.crank), w(RENT_VAULT), r(MAGIC), r(HYDRA), ...a.seats.map(s => r(s))], u64(every), u64(runs), u32(cu)),
  startOld: (a, host, ms, runs, task) => ix(DIVE, 'start_old', [w(host, true), w(a.table), w(a.sealed), r(MAGIC), r(IXS), ...a.seats.map(s => w(s))], u64(ms), u64(runs), u64(task)),
  tickByHost: (a, host) => ix(DIVE, 'tick_by_host', [w(a.table), w(a.sealed), ...a.seats.map(s => w(s)), r(host, true)]),
  act: (a, player, i, m) => ix(DIVE, 'act', [r(player, true), w(a.seats[i])], [m.push | 0, m.drop | 0, m.order | 0, m.calls | 0], crypto.randomBytes(4)),
  reveal: (a, payer) => ix(DIVE, 'reveal', [r(payer, true), w(a.table), r(a.sealed), w(RENT_VAULT), r(MAGIC), r(PERMISSION_PROGRAM_ID), ...a.seats.map(s => r(s)), w(a.perm(a.sealed)), ...a.seats.map(s => w(a.perm(s)))]),
  settle: (a, payer, name, how) => ix(DIVE, name, [w(payer, true), w(a.table), r(DIVE), r(MAGIC), w(MAGIC_CONTEXT)], [how]),
  payout: (a, payees) => ix(DIVE, 'payout', [w(a.pot), w(a.vault), r(a.table), r(TOKEN_PROGRAM_ID), ...payees.map(k => w(k))]),
};
