// Gives the test-token mint a name, symbol and logo (Metaplex token metadata), so wallets such as Phantom show
// "Dive (DIVE)" instead of "Unknown token". The mint authority signs, so run it with the key set that made the mint:
//   node client/token-name.mjs                                        the local mint (~/.dive-devnet, deployer)
//   DIVE_KEYS=~/.dive-server DIVE_HOST=keeper node client/token-name.mjs   the hosted keeper's mint
// Running it again updates the name, symbol and link. Devnet only.
import { base, key, setup, PublicKey, send } from './lib.mjs';
import { TransactionInstruction, SystemProgram, SYSVAR_RENT_PUBKEY } from '@solana/web3.js';

const NAME = 'Dive', SYMBOL = 'DIVE', URI = 'https://raw.githubusercontent.com/sakshamuniyal/dive/main/docs/media/dive-token.json';
const META = new PublicKey('metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s');
const host = key(process.env.DIVE_HOST || 'deployer'), mint = new PublicKey(setup().mint);
const [metadata] = PublicKey.findProgramAddressSync([Buffer.from('metadata'), META.toBuffer(), mint.toBuffer()], META);

// Borsh, by hand: a string is a u32 length and its bytes; an Option is one byte, 0 for None
const str = s => { const b = Buffer.from(s, 'utf8'), n = Buffer.alloc(4); n.writeUInt32LE(b.length); return Buffer.concat([n, b]); };
const dataV2 = Buffer.concat([str(NAME), str(SYMBOL), str(URI), Buffer.from([0, 0]), Buffer.from([0, 0, 0])]);   // no fee; no creators, collection or uses

const have = await base.getAccountInfo(metadata);
const ix = have
  ? new TransactionInstruction({ programId: META, data: Buffer.concat([Buffer.from([15, 1]), dataV2, Buffer.from([0, 0, 1, 1])]),   // UpdateMetadataAccountV2: Some(data), no new authority, no primary-sale change, Some(mutable)
      keys: [{ pubkey: metadata, isSigner: false, isWritable: true }, { pubkey: host.publicKey, isSigner: true, isWritable: false }] })
  : new TransactionInstruction({ programId: META, data: Buffer.concat([Buffer.from([33]), dataV2, Buffer.from([1, 0])]),            // CreateMetadataAccountV3: mutable, no collection details
      keys: [{ pubkey: metadata, isSigner: false, isWritable: true }, { pubkey: mint, isSigner: false, isWritable: false },
        { pubkey: host.publicKey, isSigner: true, isWritable: false }, { pubkey: host.publicKey, isSigner: true, isWritable: true },
        { pubkey: host.publicKey, isSigner: true, isWritable: false }, { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        { pubkey: SYSVAR_RENT_PUBKEY, isSigner: false, isWritable: false }] });
const x = await send(base, 'solana', have ? 'update token name' : 'name the token', ix, [host]);
console.log(`${mint.toBase58()} is now ${NAME} (${SYMBOL}). Metadata ${metadata.toBase58()}, tx ${x.sig}`);
