// The observer: a second wallet that is in nobody's list. It asks for everything it can think of,
// keeps every reply exactly as received, and later searches those bytes for the real secrets.
import { raw, TEE, tokenFor, sha, bs58, DIVE, THIEF, VRF, QUEUE, HYDRA, PERMISSION_PROGRAM_ID, sleep, rollup, Transaction, ix, w, r, pda, u32, send, readTable } from './lib.mjs';

export class Spy {
  constructor(name, kp) { this.name = name; this.kp = kp; this.seen = []; this.sigs = new Set(); this.ws = null; }
  async login() { this.token = this.kp ? await tokenFor(this.kp) : null; this.url = this.token ? `${TEE}?token=${this.token}` : TEE; return this; }
  keep(route, reply) { const s = JSON.stringify(reply); this.seen.push({ route, at: Date.now(), s }); for (const m of s.matchAll(/"signature":"([1-9A-HJ-NP-Za-km-z]{80,90})"/g)) this.sigs.add(m[1]); return reply; }
  async ask(route, method, params) { try { return this.keep(route, await raw(this.url, method, params)); } catch (e) { return this.keep(route, { threw: e.message }); } }

  // Live feeds, opened before anything secret happens.
  async listen(a) {
    const subs = [
      ['logs of everything', 'logsSubscribe', ['all', { commitment: 'processed' }]],
      ['logs of everything incl votes', 'logsSubscribe', ['allWithVotes', { commitment: 'processed' }]],
      ...[['Dive', DIVE], ['sealed', a.sealed], ['table', a.table], ['VRF', VRF], ['queue', QUEUE], ['seat0', a.seats[0]]].map(([n, k]) => [`logs of ${n}`, 'logsSubscribe', [{ mentions: [k.toBase58()] }, { commitment: 'processed' }]]),
      ...[['Dive', DIVE], ['VRF', VRF], ['permissions', PERMISSION_PROGRAM_ID]].map(([n, k]) => [`accounts of ${n}`, 'programSubscribe', [k.toBase58(), { encoding: 'base64', commitment: 'processed' }]]),
      ...[['sealed', a.sealed], ['seat0', a.seats[0]], ['seat1', a.seats[1]], ['table', a.table], ['queue', QUEUE]].map(([n, k]) => [`account ${n}`, 'accountSubscribe', [k.toBase58(), { encoding: 'base64', commitment: 'processed' }]]),
      ['blocks', 'blockSubscribe', ['all', { encoding: 'base64', transactionDetails: 'full', maxSupportedTransactionVersion: 1 }]],
      ['transactions', 'transactionSubscribe', [{ accountInclude: [a.sealed.toBase58(), DIVE.toBase58(), VRF.toBase58()] }, { encoding: 'base64', transactionDetails: 'full', maxSupportedTransactionVersion: 1 }]],
    ];
    this.ws = new WebSocket(this.url.replace('https', 'wss')); this.byId = {}; this.counts = {};
    await new Promise((ok, no) => { this.ws.onopen = ok; this.ws.onerror = e => no(new Error('ws ' + e.message)); });
    this.ws.onmessage = m => {
      const j = JSON.parse(m.data);
      if (j.id) { const n = subs[j.id - 1][0]; if (j.error) this.counts[n] = 'refused: ' + j.error.message; else { this.byId[j.result] = n; this.counts[n] ??= 0; } return; }
      const n = this.byId[j.params?.subscription] || 'unknown'; if (typeof this.counts[n] === 'number') this.counts[n]++;
      this.keep('feed: ' + n, j);
    };
    subs.forEach(([, method, params], i) => this.ws.send(JSON.stringify({ jsonrpc: '2.0', id: i + 1, method, params })));
    await sleep(1200); return this;
  }
  // Ask for every account, list and history entry by every method the rollup offers.
  async dig(a, sigs = [], when = '') {
    const A = { sealed: a.sealed, seat0: a.seats[0], seat1: a.seats[1], table: a.table, queue: QUEUE, sealedPermission: a.perm(a.sealed), crank: a.crank }, t = when ? ` (${when})` : '';
    for (const [n, k] of Object.entries(A)) {
      for (const encoding of ['base64', 'jsonParsed', 'base58']) await this.ask(`getAccountInfo ${n} ${encoding}${t}`, 'getAccountInfo', [k.toBase58(), encoding === 'base58' ? { encoding, dataSlice: { offset: 0, length: 120 } } : { encoding }]);
      await this.ask(`getSignaturesForAddress ${n}${t}`, 'getSignaturesForAddress', [k.toBase58(), { limit: 200 }]);
      await this.ask(`getBalance ${n}${t}`, 'getBalance', [k.toBase58()]);
    }
    await this.ask('getMultipleAccounts' + t, 'getMultipleAccounts', [Object.values(A).map(k => k.toBase58()), { encoding: 'base64' }]);
    await this.ask('getProgramAccounts Dive' + t, 'getProgramAccounts', [DIVE.toBase58(), { encoding: 'base64' }]);
    await this.ask('getProgramAccounts Dive, filtered to our table' + t, 'getProgramAccounts', [DIVE.toBase58(), { encoding: 'base64', filters: [{ memcmp: { offset: 8, bytes: a.table.toBase58() } }] }]);
    for (const [n, k] of [['Dive', DIVE], ['VRF', VRF], ['VRF identity', pda(['identity', DIVE], VRF)], ['Hydra', HYDRA]]) await this.ask(`getSignaturesForAddress ${n}${t}`, 'getSignaturesForAddress', [k.toBase58(), { limit: 200 }]);
    for (const s of new Set([...sigs, ...this.sigs])) {     // `sigs` is a gift: signatures an outsider may never learn
      for (const encoding of ['base64', 'json', 'jsonParsed']) await this.ask(`getTransaction ${encoding}${t}`, 'getTransaction', [s, { encoding, maxSupportedTransactionVersion: 1, commitment: 'confirmed' }]);
      await this.ask('getSignatureStatuses' + t, 'getSignatureStatuses', [[s], { searchTransactionHistory: true }]);
    }
  }
  async blocks(from, to) {
    for (let s = from; s <= to; s++) for (const transactionDetails of ['full']) await this.ask(`getBlock ${transactionDetails}`, 'getBlock', [s, { encoding: 'base64', transactionDetails, maxSupportedTransactionVersion: 1, rewards: false, commitment: 'confirmed' }]);
  }
  // Use programs instead of requests: the outsider's own program, and the simulator.
  async steal(victims) {
    const conn = await rollup(this.kp), bag = pda(['bag', this.kp.publicKey], THIEF), me = r(this.kp.publicKey, true), out = {};
    for (const [n, k] of victims) {
      const tries = [
        ['simulate, read account back', 'sim', [ix(THIEF, 'shout', [me, r(k)], [2])], [k.toBase58()]],
        ['simulate thief printing it', 'sim', [ix(THIEF, 'shout', [me, r(k)], [0])], []],
        ['simulate thief copying it', 'sim', [ix(THIEF, 'copy', [me, w(bag), r(k)], u32(0))], [bag.toBase58()]],
        ['thief prints it', 'send', [ix(THIEF, 'shout', [me, r(k)], [0])]],
        ['thief prints it and fails', 'send', [ix(THIEF, 'shout', [me, r(k)], [1])]],
        ['thief returns it', 'send', [ix(THIEF, 'shout', [me, r(k)], [2])]],
        ['thief copies it to a public account', 'send', [ix(THIEF, 'copy', [me, w(bag), r(k)], u32(0))]],
      ];
      for (const [route, kind, ixs, addresses] of tries) {
        const label = `${n}: ${route}`, tx = new Transaction().add(...ixs); tx.feePayer = this.kp.publicKey;
        tx.recentBlockhash = (await conn.getLatestBlockhash()).blockhash; tx.sign(this.kp);
        const b64 = tx.serialize().toString('base64');
        if (kind === 'sim') { const j = await this.ask('steal ' + label, 'simulateTransaction', [b64, { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true, innerInstructions: true, accounts: { encoding: 'base64', addresses } }]); out[label] = brief(j); continue; }
        const j = await this.ask('steal ' + label, 'sendTransaction', [b64, { encoding: 'base64', skipPreflight: false }]); out[label] = brief(j);
        const sig = bs58.encode(tx.signature); await sleep(400);
        for (const encoding of ['base64', 'json']) await this.ask(`steal ${label}: own transaction`, 'getTransaction', [sig, { encoding, maxSupportedTransactionVersion: 1, commitment: 'confirmed' }]);
        if (route.includes('copies')) { const b = await this.ask(`steal ${label}: bag`, 'getAccountInfo', [bag.toBase58(), { encoding: 'base64' }]); const d = b.result?.value && Buffer.from(b.result.value.data[0], 'base64'); out[label] += d ? ` | bag says victim is ${d.readBigUInt64LE(8)} bytes` : ' | no bag'; }
      }
    }
    return out;
  }
  stop() { this.ws?.close(); }

  // Look for each secret in every reply: as text, and inside every base64, base58 or number-list blob.
  // Also look for any 32 bytes whose SHA-256 is the secret, because the oracle publishes the pre-image.
  search(secrets) {
    const found = {};
    for (const { route, s } of this.seen) {
      const blobs = new Map();
      for (const m of s.matchAll(/[A-Za-z0-9+/_-]{12,}={0,2}/g)) { const x = m[0]; blobs.set('b64' + x, Buffer.from(x, 'base64')); if (x.length < 1400 && /^[1-9A-HJ-NP-Za-km-z]+$/.test(x)) { try { blobs.set('b58' + x, Buffer.from(bs58.decode(x))); } catch {} } if (/^[0-9a-f]+$/i.test(x)) blobs.set('hex' + x, Buffer.from(x, 'hex')); }
      for (const m of s.matchAll(/\[(\d{1,3}(?:,\d{1,3}){15,})\]/g)) blobs.set('arr' + m[0].length, Buffer.from(m[1].split(',').map(Number)));
      for (const [name, secret] of Object.entries(secrets)) {
        let how = null;
        for (const b of blobs.values()) {
          if (b.includes(secret)) { how = 'the bytes themselves'; break; }
          if (secret.length === 32 && name.startsWith('vrf') && b.length < 4000) for (let i = 0; i + 32 <= b.length; i++) if (sha(b.subarray(i, i + 32)).equals(secret)) { how = 'its pre-image'; break; }
          if (how) break;
        }
        if (how) ((found[name] ??= {})[route.replace(/ \(.*\)$/, '')] = how);
      }
    }
    return found;
  }
  summary() { const c = {}; for (const { route, s } of this.seen) { const k = route.replace(/ \(.*\)$/, ''); const j = s.includes('"error"') ? 'error' : /"result":(null|\[\])/.test(s) || /"value":null/.test(s) ? 'empty' : 'data'; (c[k] ??= {})[j] = ((c[k] ?? {})[j] || 0) + 1; } return c; }
}
const brief = j => j.error ? `refused: ${j.error.message}${j.error.data?.logs ? ' | logs: ' + j.error.data.logs.length : ''}` : j.result?.value ? `ran, err ${JSON.stringify(j.result.value.err)}, logs ${j.result.value.logs?.length ?? 'none'}, returned ${j.result.value.returnData ? 'data' : 'nothing'}, account ${j.result.value.accounts?.[0] ? 'shown' : 'hidden'}` : typeof j.result === 'string' ? 'accepted' : JSON.stringify(j).slice(0, 160);
