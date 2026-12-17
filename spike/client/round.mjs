// Plays one throwaway round on devnet and the private rollup.
// node client/round.mjs crank=hydra|old|host how=0|1 settle=settle|settle_alone act=0|1|2 stress=0|1 spy=0|1 every=25 acts=1
import { base, key, players, fs, path, KEYS, PublicKey, addresses, make, send, rollup, raw, TEE, DIVE, THIEF, VRF, QUEUE, HYDRA, sleep, save, ledger, readTable, readSealed, sha, crypto, u64, pda, ComputeBudgetProgram, tokenFor } from './lib.mjs';
import { Spy } from './spy.mjs';
const opt = Object.fromEntries(process.argv.slice(2).map(a => a.split('=')));
const o = { crank: 'hydra', how: 1, settle: 'settle', act: 0, stress: 0, spy: 0, every: 25, acts: 1, cu: 200000, ...opt };
for (const k of ['how', 'act', 'stress', 'spy', 'every', 'acts', 'cu']) o[k] = +o[k];
const host = key('deployer'), P = players(), S = JSON.parse(fs.readFileSync(path.join(KEYS, 'setup.json')));
const mint = new PublicKey(S.mint), source = new PublicKey(S.source), payees = S.payees.map(x => new PublicKey(x));
const id = Math.floor(Date.now() / 1000), a = addresses(host.publicKey, id), entry = 10_000_000;
const report = { at: new Date().toISOString(), options: o, id, table: a.table.toBase58(), sealed: a.sealed.toBase58(), pot: a.pot.toBase58(), vault: a.vault.toBase58(), crank: a.crank.toBase58() };
console.log('table', report.table, JSON.stringify(o));
const er = await rollup(host), pc = await Promise.all(P.map(rollup));
const table = async (c = er) => { const i = await c.getAccountInfo(a.table); return i && readTable(i.data); };

// Solana: create, fund, delegate
await send(base, 'solana', 'open', make.open(a, host.publicKey, mint, source, entry, o.stress, P.map(p => p.publicKey), payees), [host]);
await send(base, 'solana', 'delegate', make.delegate(a, host.publicKey), [host]);
for (let i = 0; i < 60; i++) { const x = await er.getAccountInfo(a.table); if (x?.owner.equals(DIVE)) break; await sleep(500); }

// Private rollup: private accounts, salts, randomness
await send(er, 'rollup', 'seal', make.hide(a, host.publicKey, 'seal', a.sealed), [host]);
for (let i = 0; i < 6; i++) await send(er, 'rollup', 'seat ' + i, make.hide(a, host.publicKey, 'seat', a.seats[i], [i]), [host]);
const salts = P.map(() => crypto.randomBytes(32));
const saltTx = []; for (let i = 0; i < 6; i++) saltTx.push(await send(pc[i], 'rollup', 'salt ' + i, make.salt(a, P[i].publicKey, i, salts[i]), [P[i]]));
const spies = [];
if (o.spy) for (const [n, k] of [['stranger, no login', null], ['stranger, logged in', key('observer')], ['player 0', P[0]]]) { const s = await new Spy(n, k).login(); await s.listen(a); spies.push(s); }
const slot0 = await er.getSlot(), t0 = Date.now();
const rollTx = await send(er, 'rollup', 'roll how=' + o.how, make.roll(a, host.publicKey, o.how, crypto.randomBytes(32)), [host]);
if (o.spy) await send(er, 'rollup', 'roll control', make.roll(a, host.publicKey, 2, crypto.randomBytes(32)), [host]);

// Start. It only succeeds once the seed has landed, so retry.
const starter = () => o.crank === 'hydra' ? make.start(a, host.publicKey, o.every, 400, o.cu) : o.crank === 'old' ? make.startOld(a, host.publicKey, o.every * 10, 400, id) : make.tickByHost(a, host.publicKey);
let began; for (let i = 0; i < 40; i++) { await sleep(300); began = await send(er, 'rollup', 'start ' + o.crank, starter(), [host], { mayFail: true, quiet: true }); if (began.ok) break; if (!/NoSeed|177d|6005/.test(began.err + (began.logs || ''))) console.log('  start:', began.err, (began.logs || []).slice(-4)); }
if (!began?.ok) { console.log('could not start', began); save(`round-${id}.json`, { ...report, began, ledger }); process.exit(1); }
console.log(`  ok  rollup start ${began.sig} after ${Date.now() - t0} ms`); report.startMs = Date.now() - t0;
const slot1 = await er.getSlot();

// Play
const seen = []; let last = -1, beat = 0, actSigs = []; const play0 = Date.now(); let hostTicks = 0, hostErr = null;
const hostLoop = o.crank === 'host' ? (async () => { let next = Date.now(); while (hostTicks < 239 && !hostErr) { next += 250; const t = await send(er, 'rollup', 'tick', make.tickByHost(a, host.publicKey), [host], { mayFail: true, quiet: true }); if (!t.ok) hostErr = t; hostTicks++; await sleep(Math.max(0, next - Date.now())); } })() : null;
let finished = false;
const acting = (async () => { while (!finished && o.acts) { const beatAt = Date.now(); await Promise.all(P.map(async (p, i) => { const m = { push: +(i % 2 === 0 && beat < 22), order: beat < 44 ? 1 + sha(Buffer.from([i, beat, id & 255]))[0] % 12 : 0, drop: +(i === 3 && beat === 40), calls: beat === 42 ? 8 : 0 }; const tx = make.act(a, p.publicKey, i, m); const x = await send(pc[i], 'rollup', 'act ' + i, tx, [p], { mayFail: true, quiet: true }).catch(e => ({ ok: false, err: e.message })); actSigs.push({ seat: i, data: tx.data.toString('hex'), sig: x.sig, ok: x.ok, err: x.err, ms: Date.now() - beatAt }); })); beat++; await sleep(Math.max(0, 1000 - (Date.now() - beatAt))); } })();
for (let idle = 0; idle < 60;) {
  const t = await table().catch(() => null);
  if (t && t.tick !== last) { seen.push([Date.now() - play0, t.tick]); if (t.tick % 40 < (last % 40)) console.log(`  ${((Date.now() - play0) / 1000).toFixed(1)} s  tick ${t.tick}  heights ${t.height.map(h => Math.round(h / 1000)).join(' ')}  fallen ${t.fallen.toString(2).padStart(6, 0)}  trades ${t.trades}`); last = t.tick; idle = 0; } else idle++;
  if (t?.phase >= 3) break; await sleep(100);
}
finished = true; await acting; if (hostLoop) await hostLoop;
const end = await table(); Object.assign(report, { played: end, wallSeconds: (Date.now() - play0) / 1000, seen, hostErr });
const span = end.lastSlot - end.firstSlot; report.rate = { ticks: end.tick, slots: span, seconds: span / 100, perSecond: (end.tick - 1) / (span / 100), worstGapMs: end.maxGap * 10 };
console.log('  crank rate', JSON.stringify(report.rate));
report.acts = { sent: actSigs.length, ok: actSigs.filter(x => x.ok).length, errs: [...new Set(actSigs.filter(x => !x.ok).map(x => x.err))], medianMs: actSigs.map(x => x.ms).sort((x, y) => x - y)[actSigs.length >> 1], sample: actSigs.slice(0, 12) };
console.log('  acts', report.acts.sent, 'ok', report.acts.ok, report.acts.errs, 'median ms', report.acts.medianMs);
report.slots = { roll: slot0, start: slot1 };

// The spies dig while everything is still secret
if (o.spy) {
  const gift = [...saltTx.map(x => x.sig), rollTx.sig, began.sig, ...actSigs.slice(0, 6).map(x => x.sig), ...ledger.filter(x => /^seal|^seat/.test(x.name)).map(x => x.sig)].filter(Boolean);
  for (const s of spies) { await s.dig(a, gift, 'before the bell'); await s.blocks(slot0, slot0 + 60); s.stop(); console.log('  spy', s.name, 'kept', s.seen.length, 'replies; feeds', JSON.stringify(s.counts)); }
  if (o.spy === 2) { const s = spies[1]; report.theft = await s.steal([['table (control)', a.table], ['sealed', a.sealed], ['seat 1', a.seats[1]]]); console.log(report.theft); }
}
if (end.phase === 3) {
  await send(er, 'rollup', 'reveal', make.reveal(a, host.publicKey), [host]);
  const s = await raw(TEE, 'getAccountInfo', [a.sealed.toBase58(), { encoding: 'base64' }]);
  if (s.result?.value) {
    const z = readSealed(Buffer.from(s.result.value.data[0], 'base64'));
    report.sealedAfter = { vrf: z.vrf.toString('hex'), seed: z.seed.toString('hex'), saltsMatch: z.salts.every((x, i) => x.equals(salts[i])), seedIsHashOfAll: sha(z.vrf, ...z.salts).equals(z.seed) };
    console.log('  after the bell', JSON.stringify(report.sealedAfter));
    const secrets = { 'vrf number': z.vrf, seed: z.seed, 'control (public on purpose)': (await table()).probe, ...Object.fromEntries(salts.map((x, i) => ['salt ' + i, x])), ...Object.fromEntries(actSigs.filter(x => x.ok).slice(0, 12).map((x, i) => [`order ${i} by seat ${x.seat}`, Buffer.from(x.data, 'hex')])) };
    // Score the opened seats again in plain JavaScript and compare with the program.
    const seats = await Promise.all(a.seats.map(async k => { const d = Buffer.from((await raw(TEE, 'getAccountInfo', [k.toBase58(), { encoding: 'base64' }])).result.value.data[0], 'base64'); return { cash: Number(d.readBigInt64LE(8)), pos: [0, 1, 2, 3, 4, 5].map(j => Number(d.readBigInt64LE(16 + j * 8))), calls: d[8 + 104 + 64 + 4], dived: d[8 + 104 + 64 + 5] }; }));
    const T = await table(), down = j => T.fallen >> j & 1, val = j => down(j) ? 0 : T.height[j];
    const chips = seats.map(x => x.cash + x.pos.reduce((m, q, j) => m + Math.floor(Math.abs(q) * (q > 0 ? val(j) : 100000 - val(j)) / 100000), 0)), won = Array(6).fill(0), lost = Array(6).fill(0);
    for (let j = 0; j < 6; j++) { const who = seats.map((x, i) => i !== j && x.calls >> j & 1 ? i : -1).filter(i => i >= 0); if (!down(j) || !who.length) continue; const fine = Math.min(200000, chips[j]); if (seats[j].dived) { lost[j] += fine; for (const i of who) won[i] += Math.min(100000, Math.floor(fine / who.length)); } else for (const i of who) lost[i] += Math.min(100000, chips[i]); }
    const mine = chips.map((c, i) => Math.max(0, c + won[i] - lost[i] - 500000)); report.scoreCheck = { program: T.chips, javascript: mine, same: mine.every((x, i) => x === T.chips[i]), dived: seats.map(x => x.dived), fallen: T.fallen };
    console.log('  score check', JSON.stringify(report.scoreCheck));
    if (o.spy) { secrets['vrf control'] = secrets['control (public on purpose)']; report.spies = spies.map(s => ({ who: s.name, replies: s.seen.length, feeds: s.counts, found: s.search(secrets), routes: s.summary() })); for (const s of report.spies) console.log('  FOUND by', s.who, JSON.stringify(s.found, null, 1)); }
  } else console.log('  sealed still hidden?', JSON.stringify(s).slice(0, 300));

  // Solana: commit, hand back, pay
  const before = await Promise.all(payees.map(p => base.getTokenAccountBalance(p).then(x => +x.value.amount)));
  const settled = await send(er, 'rollup', `${o.settle} act=${o.act}`, make.settle(a, host.publicKey, o.settle, o.act), [host], { mayFail: true });
  if (!settled.ok) console.log(settled);
  let paid = false, home = false;
  for (let i = 0; i < 60; i++) { const [t, p] = await base.getMultipleAccountsInfo([a.table, a.pot]); home = t.owner.equals(DIVE); paid = p.data[48] === 1; if (home && (paid || o.act > 0) || (home && i > 25)) break; await sleep(1000); }
  const t = readTable((await base.getAccountInfo(a.table)).data), after = await Promise.all(payees.map(p => base.getTokenAccountBalance(p).then(x => +x.value.amount)));
  report.settlement = { tableHome: home, paidAutomatically: paid, phaseOnSolana: t.phase, chipsOnSolana: t.chips, got: after.map((x, i) => x - before[i]), solanaHistory: (await base.getSignaturesForAddress(a.pot, { limit: 10 })).map(x => ({ sig: x.signature, err: x.err })), tableHistory: (await base.getSignaturesForAddress(a.table, { limit: 10 })).map(x => ({ sig: x.signature, err: x.err })) };
  console.log('  settlement', JSON.stringify(report.settlement, null, 1));
}
report.ledger = ledger.filter(x => !/^act |^tick$/.test(x.name));
save(`round-${id}.json`, report);
if (spies.length) for (const [i, s] of spies.entries()) fs.writeFileSync(path.join(KEYS, `spy-${id}-${i}.json`), JSON.stringify(s.seen));
process.exit(0);
