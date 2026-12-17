// One-off: gives the observer a little SOL and a public account on the rollup to steal into.
import { base, key, ix, w, r, pda, THIEF, VALIDATOR, DELEGATION_PROGRAM_ID, SystemProgram, send, rollup, sleep } from './lib.mjs';
import { delegationRecordPdaFromDelegatedAccount as rec, delegationMetadataPdaFromDelegatedAccount as met, delegateBufferPdaFromDelegatedAccountAndOwnerProgram as buf } from '@magicblock-labs/ephemeral-rollups-sdk';
const me = key('observer'), k = me.publicKey, bag = pda(['bag', k], THIEF);
if (await base.getBalance(k) < 2e7) await send(base, 'solana', 'fund observer', SystemProgram.transfer({ fromPubkey: key('deployer').publicKey, toPubkey: k, lamports: 3e7 }), [key('deployer')]);
if (!await base.getAccountInfo(bag)) await send(base, 'solana', 'make bag', ix(THIEF, 'bag', [w(k, true), w(bag), r(SystemProgram.programId)]), [me]);
if ((await base.getAccountInfo(bag)).owner.equals(THIEF)) await send(base, 'solana', 'delegate bag', ix(THIEF, 'delegate_bag', [w(k, true), w(buf(bag, THIEF)), w(rec(bag)), w(met(bag)), w(bag), r(VALIDATOR), r(THIEF), r(DELEGATION_PROGRAM_ID), r(SystemProgram.programId)]), [me]);
const er = await rollup(me); for (let i = 0; i < 40; i++) { const x = await er.getAccountInfo(bag); if (x) { console.log('bag on rollup', bag.toBase58(), x.data.length, x.owner.toBase58()); break; } await sleep(500); } process.exit(0);
