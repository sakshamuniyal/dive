//! Dive on Solana and MagicBlock's private rollup.
//!
//! The rules live in `dive-rules`. This program only moves them between accounts, keeps the secrets
//! private until the bell, and pays out. Entry tokens sit in a vault on Solana that is never
//! delegated; the rollup only ever sends back a result.
//!
//! Never log game state here: anything in a log can be read by everyone.

use anchor_lang::prelude::*;
use anchor_lang::solana_program::sysvar::SysvarId;
use anchor_lang::Discriminator;
use anchor_spl::token::{self, Mint, Token, TokenAccount, Transfer};
use dive_rules::{self as rules, Board, Hand, Record, MAX_TICKS, SEATS};
use ephemeral_rollups_sdk::{
    access_control::{
        instructions::{CreateEphemeralPermissionCpi, UpdateEphemeralPermissionCpi},
        structs::{EphemeralMembersArgs, Member, TX_BALANCES_FLAG, TX_LOGS_FLAG, TX_MESSAGE_FLAG},
    },
    anchor::{commit, delegate, ephemeral, vrf, vrf_callback},
    consts::{EPHEMERAL_VAULT_ID, MAGIC_PROGRAM_ID, PERMISSION_PROGRAM_ID},
    cpi::DelegateConfig,
    crank::hydra::{ephemeral as hydra, find_ephemeral_crank_pda, require_hydra_crank, CreateArgs},
    ephem::{CallHandler, MagicIntentBundleBuilder},
    ephemeral_accounts::EphemeralAccount,
    vrf::{
        consts::{program_identity_pubkey, DEFAULT_EPHEMERAL_QUEUE},
        instructions::{create_request_randomness_ix_const, RequestRandomnessParams},
        types::SerializableAccountMeta,
    },
    ActionArgs, ShortAccountMeta,
};
use hydra_api::instruction::{SchedMeta, ScheduledIx};

declare_id!("7zZyyVkyvWXLHQfah1sbQK6tTKETEoKPzUekEUNu79C");

const PROGRAM_IDENTITY: Pubkey = program_identity_pubkey(&crate::ID);
/// MagicBlock's private (TEE) rollup on devnet. Tables may only be delegated here, so the secrets stay secret.
pub const TEE_VALIDATOR: Pubkey = Pubkey::from_str_const("MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo");
/// Lamports the Table carries into the rollup, to pay rent for the private accounts and the crank.
const ROLLUP_RENT: u64 = 10_000_000;
/// A round that has not finished this long after its table opened can be refunded.
pub const REFUND_AFTER: i64 = 20 * 60;
const CRANK_SEED: [u8; 32] = [7; 32];
/// The host may take over the clock if the crank has not ticked for this many rollup slots (10 ms each).
const STALL_SLOTS: u64 = 100;
/// Host ticks come at least this many slots apart, so a host cannot speed a round up. */
const HOST_GAP: u64 = 20;
const EVERYONE: u8 = (1 << SEATS) - 1;

/// Seats are filling, on Solana.
pub const OPEN: u8 = 0;
/// All six seats are taken; ready to go to the rollup.
pub const FULL: u8 = 1;
/// On the rollup, and the seed has landed.
pub const SEEDED: u8 = 2;
/// The crank is running.
pub const PLAYING: u8 = 3;
/// The round is over and waiting to be revealed.
pub const BELL: u8 = 4;
/// Scored and opened up. Ready to settle on Solana.
pub const FINAL: u8 = 5;

/// The chain's own SHA-256, which costs far less than hashing in the program.
struct Chain;
impl rules::Hasher for Chain {
    fn hashv(parts: &[&[u8]]) -> [u8; 32] {
        solana_sha256_hasher::hashv(parts).to_bytes()
    }
}

#[ephemeral]
#[program]
pub mod dive {
    use super::*;

    // ---------- On Solana ----------

    /// Creates the Table, the Pot and its token vault. The host prepays the rollup rent.
    pub fn open_table(ctx: Context<OpenTable>, id: u64, entry: u64) -> Result<()> {
        require!(entry > 0, DiveError::BadEntry);
        {
            let a = &ctx.accounts;
            let t = &mut a.table.load_init()?;
            t.id = id;
            t.entry = entry;
            t.opened = Clock::get()?.unix_timestamp;
            t.host = a.host.key();
            t.mint = a.mint.key();
            t.board = Board::new();
            t.bump = ctx.bumps.table;
        }
        let table = ctx.accounts.table.key();
        let pot = &mut ctx.accounts.pot;
        pot.table = table;
        pot.bump = ctx.bumps.pot;
        let a = &ctx.accounts;
        anchor_lang::system_program::transfer(
            CpiContext::new(
                a.system_program.key(),
                anchor_lang::system_program::Transfer { from: a.host.to_account_info(), to: a.table.to_account_info() },
            ),
            ROLLUP_RENT,
        )
    }

    /// Takes a seat: moves the entry into the vault and records who plays it. `key` signs the
    /// moves during the round: a throwaway browser key, or the wallet itself. `bot` labels the seat.
    pub fn join(ctx: Context<Join>, index: u8, key: Pubkey, bot: bool) -> Result<()> {
        let i = index as usize;
        require!(i < SEATS, DiveError::NoSuchSeat);
        let entry = {
            let t = &mut ctx.accounts.table.load_mut()?;
            require!(t.phase == OPEN, DiveError::Closed);
            require!(t.joined >> i & 1 == 0, DiveError::Taken);
            t.wallets[i] = ctx.accounts.player.key();
            t.keys[i] = key;
            t.payees[i] = ctx.accounts.payee.key();
            t.joined |= 1 << i;
            t.bots |= (bot as u8) << i;
            if t.joined == EVERYONE {
                t.phase = FULL;
            }
            t.entry
        };
        ctx.accounts.pot.amount += entry;
        let a = &ctx.accounts;
        token::transfer(
            CpiContext::new(
                a.token_program.key(),
                Transfer { from: a.source.to_account_info(), to: a.vault.to_account_info(), authority: a.player.to_account_info() },
            ),
            entry,
        )
    }

    /// Hands the full Table to the private rollup. Nothing else ever leaves Solana.
    pub fn start(ctx: Context<StartRound>, id: u64) -> Result<()> {
        require!(peek(&ctx.accounts.table.to_account_info())?.phase == FULL, DiveError::NotFull);
        let host = ctx.accounts.host.key();
        ctx.accounts.delegate_table(
            &ctx.accounts.host,
            &[b"table", host.as_ref(), &id.to_le_bytes()],
            DelegateConfig { validator: Some(TEE_VALIDATOR), ..Default::default() },
        )?;
        Ok(())
    }

    /// Splits the vault by chips left. Anyone may call it, and it can succeed once.
    /// The rollup's automatic trigger calls this same instruction.
    pub fn payout<'info>(ctx: Context<'info, Payout<'info>>) -> Result<()> {
        let a = &ctx.accounts;
        require!(!a.pot.paid, DiveError::AlreadyPaid);
        let t = peek(&a.table.to_account_info())?;
        require!(t.phase == FINAL, DiveError::NotFinished);
        let shares = rules::split(a.pot.amount, &t.left);
        hand_out(a, ctx.remaining_accounts, &t.payees, shares)?;
        ctx.accounts.pot.paid = true;
        Ok(())
    }

    /// Gives every entry back if the round never finished. Anyone may call it once the table is old enough.
    pub fn refund<'info>(ctx: Context<'info, Payout<'info>>) -> Result<()> {
        let a = &ctx.accounts;
        require!(!a.pot.paid, DiveError::AlreadyPaid);
        let t = peek(&a.table.to_account_info())?;
        require!(t.phase != FINAL, DiveError::Finished);
        require!(Clock::get()?.unix_timestamp >= t.opened + REFUND_AFTER, DiveError::TooSoon);
        let mut back = [0u64; SEATS];
        for (i, b) in back.iter_mut().enumerate() {
            if t.joined >> i & 1 == 1 {
                *b = t.entry;
            }
        }
        hand_out(a, ctx.remaining_accounts, &t.payees, back)?;
        ctx.accounts.pot.paid = true;
        ctx.accounts.pot.refunded = true;
        Ok(())
    }

    // ---------- On the private rollup ----------

    /// Creates the Sealed account and hides it from everyone in the same instruction,
    /// so there is never a moment when it exists and can be read.
    pub fn seal(ctx: Context<CreatePrivate>) -> Result<()> {
        let table = ctx.accounts.table.key();
        let bump = check_pda(&ctx.accounts.target.key(), &[b"sealed", table.as_ref()])?;
        let seeds: &[&[u8]] = &[b"sealed", table.as_ref(), &[bump]];
        create_private(&ctx.accounts, 8 + core::mem::size_of::<Sealed>(), seeds, vec![])?;
        let mut data = ctx.accounts.target.try_borrow_mut_data()?;
        data[..8].copy_from_slice(Sealed::DISCRIMINATOR);
        let s: &mut Sealed = bytemuck::from_bytes_mut(&mut data[8..]);
        s.table = table;
        s.bump = bump;
        Ok(())
    }

    /// Creates one player's private Seat, readable only by their wallet and their browser key.
    pub fn seat(ctx: Context<CreatePrivate>, index: u8) -> Result<()> {
        let i = index as usize;
        require!(i < SEATS, DiveError::NoSuchSeat);
        let table = ctx.accounts.table.key();
        let (wallet, key) = {
            let t = ctx.accounts.table.load()?;
            require!(t.phase == FULL, DiveError::NotFull);
            (t.wallets[i], t.keys[i])
        };
        let bump = check_pda(&ctx.accounts.target.key(), &[b"seat", table.as_ref(), &[index]])?;
        let seeds: &[&[u8]] = &[b"seat", table.as_ref(), &[index], &[bump]];
        let flags = TX_LOGS_FLAG | TX_MESSAGE_FLAG | TX_BALANCES_FLAG;
        let mut members = vec![Member { flags, pubkey: wallet }];
        if key != wallet {
            members.push(Member { flags, pubkey: key });
        }
        create_private(&ctx.accounts, 8 + core::mem::size_of::<Seat>(), seeds, members)?;
        let mut data = ctx.accounts.target.try_borrow_mut_data()?;
        data[..8].copy_from_slice(Seat::DISCRIMINATOR);
        let s: &mut Seat = bytemuck::from_bytes_mut(&mut data[8..]);
        s.hand = Hand::new();
        s.table = table;
        s.wallet = wallet;
        s.key = key;
        s.index = index;
        s.bump = bump;
        Ok(())
    }

    /// A player's secret share of the seed, so the randomness service alone cannot know it.
    pub fn salt(ctx: Context<Salt>, index: u8, salt: [u8; 32]) -> Result<()> {
        let i = index as usize;
        require!(i < SEATS, DiveError::NoSuchSeat);
        require_keys_eq!(ctx.accounts.table.load()?.keys[i], ctx.accounts.player.key(), DiveError::NotYours);
        let s = &mut ctx.accounts.sealed.load_mut()?;
        require!(s.has_vrf == 0, DiveError::TooLate);
        s.salts[i] = salt;
        s.salted |= 1 << i;
        Ok(())
    }

    /// Asks for randomness. The answer goes into the Sealed account, and only "it has landed" into the Table.
    pub fn roll(ctx: Context<Roll>, nonce: [u8; 32]) -> Result<()> {
        {
            let t = ctx.accounts.table.load()?;
            require_keys_eq!(t.host, ctx.accounts.payer.key(), DiveError::NotYours);
            require!(t.phase == FULL, DiveError::NotFull);
        }
        let table = ctx.accounts.table.key();
        check_pda(&ctx.accounts.sealed.key(), &[b"sealed", table.as_ref()])?;
        let meta = |k: Pubkey| SerializableAccountMeta { pubkey: k, is_signer: false, is_writable: true };
        let ix = create_request_randomness_ix_const(
            RequestRandomnessParams {
                payer: ctx.accounts.payer.key(),
                oracle_queue: ctx.accounts.oracle_queue.key(),
                callback_program_id: ID,
                callback_discriminator: instruction::Seeded::DISCRIMINATOR.to_vec(),
                caller_seed: nonce,
                accounts_metas: Some(vec![meta(ctx.accounts.sealed.key()), meta(table)]),
                ..Default::default()
            },
            PROGRAM_IDENTITY,
        );
        ctx.accounts.invoke_signed_vrf(&ctx.accounts.payer.to_account_info(), &ix)?;
        Ok(())
    }

    /// The randomness lands: seed = sha256(vrf ‖ six salts), kept in the Sealed account.
    pub fn seeded(ctx: Context<Seeded>, randomness: [u8; 32]) -> Result<()> {
        let s = &mut ctx.accounts.sealed.load_mut()?;
        let t = &mut ctx.accounts.table.load_mut()?;
        require_keys_eq!(s.table, ctx.accounts.table.key(), DiveError::WrongTable);
        require!(s.has_vrf == 0 && t.phase == FULL, DiveError::TooLate);
        s.vrf = randomness;
        let mut parts: Vec<&[u8]> = vec![&randomness];
        for x in s.salts.iter() {
            parts.push(x);
        }
        s.seed = solana_sha256_hasher::hashv(&parts).to_bytes();
        s.has_vrf = 1;
        t.phase = SEEDED;
        Ok(())
    }

    /// Starts the Hydra crank that runs `tick`. The Table pays its rent, so the crank belongs to the Table.
    /// Size `runs` to the round (`MAX_TICKS` and a little), so it stops by itself.
    pub fn begin<'info>(ctx: Context<'info, Begin<'info>>, every_slots: u64, runs: u64, cu_limit: u32) -> Result<()> {
        let a = &ctx.accounts;
        let table = a.table.key();
        let (host, id, bump) = {
            let t = &mut a.table.load_mut()?;
            require!(t.phase == SEEDED, DiveError::NoSeed);
            t.crank = a.crank.key();
            t.phase = PLAYING;
            (t.host, t.id.to_le_bytes(), t.bump)
        };
        let (want, _) = find_ephemeral_crank_pda(&table.to_bytes(), &CRANK_SEED);
        require!(a.crank.key().to_bytes() == want.to_bytes(), DiveError::WrongCrank);
        require!(ctx.remaining_accounts.len() == SEATS, DiveError::WrongTable);
        let mut metas = vec![SchedMeta::writable(table.to_bytes()), SchedMeta::writable(a.sealed.key().to_bytes())];
        for (i, s) in ctx.remaining_accounts.iter().enumerate() {
            let seat = AccountLoader::<Seat>::try_from(s)?;
            let seat = seat.load()?;
            require!(seat.table == table && seat.index as usize == i, DiveError::WrongTable);
            metas.push(SchedMeta::writable(s.key().to_bytes()));
        }
        metas.push(SchedMeta::readonly(Instructions::id().to_bytes()));
        let data = anchor_lang::InstructionData::data(&instruction::Tick {});
        hydra::create(
            &a.table.to_account_info(),
            &a.crank.to_account_info(),
            &a.vault.to_account_info(),
            &a.magic_program.to_account_info(),
            &CreateArgs {
                seed: CRANK_SEED,
                authority: host.to_bytes(),
                start_slot: Clock::get()?.slot + every_slots,
                interval_slots: every_slots,
                remaining: runs,
                priority_tip: 0,
                cu_limit,
                scheduled: &[ScheduledIx { program_id: ID.to_bytes(), metas: &metas, data: &data }],
            },
            &[&[b"table", host.as_ref(), &id, &[bump]]],
        )?;
        Ok(())
    }

    /// One quarter of a second, run only by this table's own crank. Ignored once the host has taken over.
    pub fn tick(ctx: Context<Tick>) -> Result<()> {
        let crank = ctx.accounts.table.load()?.crank;
        require_hydra_crank(&ctx.accounts.caller.to_account_info(), &crank, 0)?;
        if ctx.accounts.sealed.load()?.by_host == 1 {
            return Ok(());
        }
        advance(&ctx.accounts)
    }

    /// One tick sent by the host: the fallback when no crank was started or it has stalled for a second.
    /// From the first host tick on, the host owns the clock, so the crank and the host never both run it,
    /// and host ticks must be at least HOST_GAP slots apart, so the host cannot rush a round.
    pub fn tick_by_host(ctx: Context<Tick>) -> Result<()> {
        {
            let t = &mut ctx.accounts.table.load_mut()?;
            require!(ctx.accounts.caller.is_signer && ctx.accounts.caller.key() == t.host, DiveError::NotYours);
            let s = &mut ctx.accounts.sealed.load_mut()?;
            let (slot, last) = (Clock::get()?.slot, u64::from_le_bytes(s.last_slot));
            if s.by_host == 0 {
                require!(t.crank == Pubkey::default() || slot >= last + STALL_SLOTS, DiveError::CrankRunning);
                s.by_host = 1;
            }
            require!(last == 0 || slot >= last + HOST_GAP, DiveError::TooFast);
            if t.phase == SEEDED {
                t.phase = PLAYING;
            }
        }
        advance(&ctx.accounts)
    }

    /// Every player input is this one instruction, always the same size: hold or stop pushing,
    /// let go, place one order, call falls. It only touches the player's own private Seat.
    pub fn act(ctx: Context<Act>, push: u8, drop: u8, order: u8, want: u8, _noise: u32) -> Result<()> {
        let s = &mut ctx.accounts.seat.load_mut()?;
        require_keys_eq!(s.key, ctx.accounts.player.key(), DiveError::NotYours);
        s.hand.push = push & 1;
        s.hand.drop |= drop & 1;
        if order != 0 {
            // A full queue or an order that is not real is dropped quietly.
            s.hand.queue(order);
        }
        s.hand.want |= want & 63;
        Ok(())
    }

    /// At the bell: scores the round, copies everything a replay needs into the Table,
    /// and opens the Seats and the Sealed account to everyone. Anyone may call it.
    pub fn reveal<'info>(ctx: Context<'info, Reveal<'info>>) -> Result<()> {
        let a = &ctx.accounts;
        let table = a.table.key();
        require!(ctx.remaining_accounts.len() == 2 * SEATS + 1, DiveError::WrongTable);
        let (host, id, tbump, sbump) = {
            let t = &mut a.table.load_mut()?;
            require!(t.phase == BELL, DiveError::NotFinished);
            let sealed = a.sealed.load()?;
            require_keys_eq!(sealed.table, table, DiveError::WrongTable);
            let load = |i: usize| AccountLoader::<Seat>::try_from(&ctx.remaining_accounts[i]);
            let l = [load(0)?, load(1)?, load(2)?, load(3)?, load(4)?, load(5)?];
            let s = [l[0].load()?, l[1].load()?, l[2].load()?, l[3].load()?, l[4].load()?, l[5].load()?];
            for (i, seat) in s.iter().enumerate() {
                require!(seat.table == table && seat.index as usize == i, DiveError::WrongTable);
                t.hands[i] = seat.hand;
                t.dived |= seat.hand.dived << i;
            }
            let score = rules::score(&t.board, &[&s[0].hand, &s[1].hand, &s[2].hand, &s[3].hand, &s[4].hand, &s[5].hand]);
            t.left = score.left;
            t.chips = score.chips;
            t.calls = score.calls;
            t.seed = sealed.seed;
            t.log = sealed.log;
            t.phase = FINAL;
            (t.host, t.id.to_le_bytes(), t.bump, sealed.bump)
        };
        let tseeds: &[&[u8]] = &[b"table", host.as_ref(), &id, &[tbump]];
        let open = |target: &AccountInfo<'info>, permission: &AccountInfo<'info>, seeds: &[&[u8]]| -> Result<()> {
            UpdateEphemeralPermissionCpi {
                payer: a.table.to_account_info(),
                permissioned_account: target.clone(),
                permission: permission.clone(),
                vault: a.vault.to_account_info(),
                magic_program: a.magic_program.to_account_info(),
                permission_program: a.permission_program.to_account_info(),
                authority: target.clone(),
                authority_is_signer: false,
                args: EphemeralMembersArgs { is_private: false, members: vec![] },
            }
            .invoke_signed(&[tseeds, seeds])?;
            Ok(())
        };
        open(&a.sealed.to_account_info(), &ctx.remaining_accounts[SEATS], &[b"sealed", table.as_ref(), &[sbump]])?;
        for i in 0..SEATS {
            let seat = &ctx.remaining_accounts[i];
            let bump = AccountLoader::<Seat>::try_from(seat)?.load()?.bump;
            open(seat, &ctx.remaining_accounts[SEATS + 1 + i], &[b"seat", table.as_ref(), &[i as u8], &[bump]])?;
        }
        Ok(())
    }

    /// Sends the result to Solana, hands the Table back, and triggers `payout` there.
    /// The Table pays and signs, so anyone can run it. If the automatic payout fails,
    /// `payout` can still be called by anyone.
    pub fn close_round(ctx: Context<CloseRound>) -> Result<()> {
        let (phase, payees, host, id, bump) = {
            let t = ctx.accounts.table.load()?;
            (t.phase, t.payees, t.host, t.id.to_le_bytes(), t.bump)
        };
        require!(phase == FINAL, DiveError::NotFinished);
        let table = ctx.accounts.table.key();
        let payer = ctx.accounts.table.to_account_info();
        let pot = Pubkey::find_program_address(&[b"pot", table.as_ref()], &ID).0;
        let vault = Pubkey::find_program_address(&[b"vault", table.as_ref()], &ID).0;
        let meta = |k: Pubkey, w: bool| ShortAccountMeta { pubkey: k.to_bytes().into(), is_writable: w };
        let mut accounts = vec![meta(pot, true), meta(vault, true), meta(table, false), meta(token::ID, false)];
        for p in payees.iter() {
            accounts.push(meta(*p, true));
        }
        MagicIntentBundleBuilder::new(
            payer.clone(),
            ctx.accounts.magic_context.to_account_info(),
            ctx.accounts.magic_program.to_account_info(),
        )
        .commit_and_undelegate(&[ctx.accounts.table.to_account_info()])
        .add_post_commit_actions([CallHandler {
            destination_program: ID,
            accounts,
            args: ActionArgs::new(anchor_lang::InstructionData::data(&instruction::Payout {})),
            escrow_authority: payer,
            compute_units: 200_000,
        }])
        .build_and_invoke_signed(&[&[b"table", host.as_ref(), &id, &[bump]]])?;
        Ok(())
    }
}

/// What `start`, `payout` and `refund` need from a Table.
struct Summary {
    phase: u8,
    joined: u8,
    opened: i64,
    entry: u64,
    left: [u64; SEATS],
    payees: [Pubkey; SEATS],
}

/// Reads a Table whoever owns it: this program, or the delegation program while it is away or
/// just after a commit. Reads only a few fields: the whole Table is bigger than the stack.
fn peek(info: &AccountInfo) -> Result<Summary> {
    let owner = info.owner;
    require!(owner == &crate::ID || owner == &ephemeral_rollups_sdk::id(), DiveError::WrongTable);
    let data = info.try_borrow_data()?;
    require!(data.len() >= 8 + core::mem::size_of::<Table>() && data[..8] == *Table::DISCRIMINATOR, DiveError::WrongTable);
    let d = &data[8..];
    macro_rules! get {
        ($field:ident: $t:ty) => {{
            let at = core::mem::offset_of!(Table, $field);
            bytemuck::pod_read_unaligned::<$t>(&d[at..at + core::mem::size_of::<$t>()])
        }};
    }
    Ok(Summary {
        phase: get!(phase: u8),
        joined: get!(joined: u8),
        opened: get!(opened: i64),
        entry: get!(entry: u64),
        left: get!(left: [u64; SEATS]),
        payees: get!(payees: [Pubkey; SEATS]),
    })
}

fn hand_out<'info>(a: &Payout<'info>, to: &[AccountInfo<'info>], payees: &[Pubkey; SEATS], amounts: [u64; SEATS]) -> Result<()> {
    require!(to.len() >= SEATS, DiveError::WrongPayee);
    let seeds: &[&[u8]] = &[b"pot", a.pot.table.as_ref(), &[a.pot.bump]];
    for i in 0..SEATS {
        if amounts[i] == 0 {
            continue;
        }
        require_keys_eq!(to[i].key(), payees[i], DiveError::WrongPayee);
        token::transfer(
            CpiContext::new_with_signer(
                a.token_program.key(),
                Transfer { from: a.vault.to_account_info(), to: to[i].clone(), authority: a.pot.to_account_info() },
                &[seeds],
            ),
            amounts[i],
        )?;
    }
    Ok(())
}

fn check_pda(got: &Pubkey, seeds: &[&[u8]]) -> Result<u8> {
    let (want, bump) = Pubkey::find_program_address(seeds, &ID);
    require_keys_eq!(*got, want, DiveError::WrongTable);
    Ok(bump)
}

fn create_private(a: &CreatePrivate, size: usize, seeds: &[&[u8]], members: Vec<Member>) -> Result<()> {
    let (host, id, bump) = {
        let t = a.table.load()?;
        (t.host, t.id.to_le_bytes(), t.bump)
    };
    let tseeds: &[&[u8]] = &[b"table", host.as_ref(), &id, &[bump]];
    let (sponsor, target, vault) = (a.table.to_account_info(), a.target.to_account_info(), a.vault.to_account_info());
    EphemeralAccount::new(&sponsor, &target, &vault).with_signer_seeds(&[tseeds, seeds]).create(size as u32)?;
    CreateEphemeralPermissionCpi {
        payer: sponsor.clone(),
        permissioned_account: target.clone(),
        permission: a.permission.to_account_info(),
        vault: vault.clone(),
        magic_program: a.magic_program.to_account_info(),
        permission_program: a.permission_program.to_account_info(),
        args: EphemeralMembersArgs { is_private: true, members },
    }
    .invoke_signed(&[tseeds, seeds])?;
    Ok(())
}

fn advance(a: &Tick) -> Result<()> {
    let key = a.table.key();
    let t = &mut *a.table.load_mut()?;
    // A late or bunched-up run after the bell is ignored, not an error.
    if t.phase != PLAYING {
        return Ok(());
    }
    let sealed = &mut *a.sealed.load_mut()?;
    require_keys_eq!(sealed.table, key, DiveError::WrongTable);
    let mut s = [a.seat0.load_mut()?, a.seat1.load_mut()?, a.seat2.load_mut()?, a.seat3.load_mut()?, a.seat4.load_mut()?, a.seat5.load_mut()?];
    for (i, s) in s.iter().enumerate() {
        require!(s.table == key && s.index as usize == i, DiveError::WrongTable);
    }
    let at = t.board.tick as usize;
    let [s0, s1, s2, s3, s4, s5] = &mut s;
    let rec: Record = rules::step::<Chain>(
        &mut t.board,
        &mut [&mut s0.hand, &mut s1.hand, &mut s2.hand, &mut s3.hand, &mut s4.hand, &mut s5.hand],
        &sealed.seed,
    );
    if at < MAX_TICKS as usize {
        sealed.log[at] = rec;
    }
    sealed.last_slot = Clock::get()?.slot.to_le_bytes();
    if t.board.over != 0 {
        t.phase = BELL;
    }
    Ok(())
}

/// Public. Lives on Solana, and visits the rollup for the round.
#[account(zero_copy)]
pub struct Table {
    pub id: u64,
    /// Tokens per seat.
    pub entry: u64,
    /// Unix time, for the refund timeout.
    pub opened: i64,
    pub host: Pubkey,
    pub mint: Pubkey,
    pub crank: Pubkey,
    pub wallets: [Pubkey; SEATS],
    /// Who signs each seat's moves.
    pub keys: [Pubkey; SEATS],
    /// Token accounts the pot pays into.
    pub payees: [Pubkey; SEATS],
    /// The wall and the market, as everyone sees them.
    pub board: Board,
    /// Empty until the bell; then every player's final hand.
    pub hands: [Hand; SEATS],
    /// Chips left after calls and the loan: the pot is split by these.
    pub left: [u64; SEATS],
    pub chips: [u64; SEATS],
    pub calls: [i64; SEATS],
    /// Empty until the bell; then the seed and the input log, so anyone can replay the round.
    pub seed: [u8; 32],
    pub log: [Record; MAX_TICKS as usize],
    /// A bit per seat in each of these.
    pub joined: u8,
    pub bots: u8,
    pub dived: u8,
    pub phase: u8,
    pub bump: u8,
    pub _pad: [u8; 3],
}

/// Lives on Solana and never enters the rollup. Owns the vault.
#[account]
#[derive(InitSpace)]
pub struct Pot {
    pub table: Pubkey,
    pub amount: u64,
    pub paid: bool,
    pub refunded: bool,
    pub bump: u8,
}

/// Private, with nobody on the list, until the bell. Rollup only.
#[account(zero_copy)]
pub struct Sealed {
    pub table: Pubkey,
    pub vrf: [u8; 32],
    pub seed: [u8; 32],
    pub salts: [[u8; 32]; SEATS],
    pub has_vrf: u8,
    pub salted: u8,
    pub bump: u8,
    pub _pad: u8,
    /// What every seat did on every tick.
    pub log: [Record; MAX_TICKS as usize],
    /// The rollup slot of the last tick, and whether the host has taken over the clock.
    pub last_slot: [u8; 8],
    pub by_host: u8,
    pub _pad2: u8,
}

/// Private to one player until the bell. Rollup only.
#[account(zero_copy)]
pub struct Seat {
    pub hand: Hand,
    pub table: Pubkey,
    pub wallet: Pubkey,
    pub key: Pubkey,
    pub index: u8,
    pub bump: u8,
    pub _pad: [u8; 6],
}

#[derive(Accounts)]
#[instruction(id: u64)]
pub struct OpenTable<'info> {
    #[account(mut)]
    pub host: Signer<'info>,
    #[account(init, payer = host, space = 8 + core::mem::size_of::<Table>(), seeds = [b"table", host.key().as_ref(), &id.to_le_bytes()], bump)]
    pub table: AccountLoader<'info, Table>,
    #[account(init, payer = host, space = 8 + Pot::INIT_SPACE, seeds = [b"pot", table.key().as_ref()], bump)]
    pub pot: Account<'info, Pot>,
    #[account(init, payer = host, seeds = [b"vault", table.key().as_ref()], bump, token::mint = mint, token::authority = pot)]
    pub vault: Account<'info, TokenAccount>,
    pub mint: Account<'info, Mint>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Join<'info> {
    pub player: Signer<'info>,
    #[account(mut)]
    pub table: AccountLoader<'info, Table>,
    #[account(mut, seeds = [b"pot", table.key().as_ref()], bump = pot.bump)]
    pub pot: Account<'info, Pot>,
    #[account(mut, seeds = [b"vault", table.key().as_ref()], bump)]
    pub vault: Account<'info, TokenAccount>,
    #[account(mut, constraint = source.mint == vault.mint @ DiveError::WrongMint)]
    pub source: Account<'info, TokenAccount>,
    #[account(constraint = payee.mint == vault.mint @ DiveError::WrongMint)]
    pub payee: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[delegate]
#[derive(Accounts)]
#[instruction(id: u64)]
pub struct StartRound<'info> {
    #[account(mut)]
    pub host: Signer<'info>,
    /// CHECK: the Table, about to be delegated. Its phase is checked in the handler.
    #[account(mut, del, seeds = [b"table", host.key().as_ref(), &id.to_le_bytes()], bump)]
    pub table: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct Payout<'info> {
    #[account(mut, seeds = [b"pot", pot.table.as_ref()], bump = pot.bump)]
    pub pot: Account<'info, Pot>,
    #[account(mut, seeds = [b"vault", pot.table.as_ref()], bump)]
    pub vault: Account<'info, TokenAccount>,
    /// CHECK: owner and contents are checked in the handler, because right after a commit the
    /// delegation program may still own it
    #[account(address = pot.table)]
    pub table: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct CreatePrivate<'info> {
    pub payer: Signer<'info>,
    #[account(mut)]
    pub table: AccountLoader<'info, Table>,
    /// CHECK: address checked in the handler
    #[account(mut)]
    pub target: UncheckedAccount<'info>,
    /// CHECK: checked by the permission program
    #[account(mut)]
    pub permission: UncheckedAccount<'info>,
    /// CHECK: the rollup's rent vault
    #[account(mut, address = EPHEMERAL_VAULT_ID)]
    pub vault: UncheckedAccount<'info>,
    /// CHECK: fixed address
    #[account(address = MAGIC_PROGRAM_ID)]
    pub magic_program: UncheckedAccount<'info>,
    /// CHECK: fixed address
    #[account(address = PERMISSION_PROGRAM_ID)]
    pub permission_program: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct Salt<'info> {
    pub player: Signer<'info>,
    pub table: AccountLoader<'info, Table>,
    #[account(mut, constraint = sealed.load()?.table == table.key() @ DiveError::WrongTable)]
    pub sealed: AccountLoader<'info, Sealed>,
}

#[vrf]
#[derive(Accounts)]
pub struct Roll<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    pub table: AccountLoader<'info, Table>,
    /// CHECK: only its address is used, and it is checked in the handler
    pub sealed: UncheckedAccount<'info>,
    /// CHECK: fixed address
    #[account(mut, address = DEFAULT_EPHEMERAL_QUEUE)]
    pub oracle_queue: UncheckedAccount<'info>,
}

#[vrf_callback]
#[derive(Accounts)]
pub struct Seeded<'info> {
    #[account(mut)]
    pub sealed: AccountLoader<'info, Sealed>,
    #[account(mut)]
    pub table: AccountLoader<'info, Table>,
}

#[derive(Accounts)]
pub struct Begin<'info> {
    pub host: Signer<'info>,
    #[account(mut, has_one = host)]
    pub table: AccountLoader<'info, Table>,
    #[account(constraint = sealed.load()?.table == table.key() @ DiveError::WrongTable)]
    pub sealed: AccountLoader<'info, Sealed>,
    /// CHECK: address checked in the handler
    #[account(mut)]
    pub crank: UncheckedAccount<'info>,
    /// CHECK: the rollup's rent vault
    #[account(mut, address = EPHEMERAL_VAULT_ID)]
    pub vault: UncheckedAccount<'info>,
    /// CHECK: fixed address
    #[account(address = MAGIC_PROGRAM_ID)]
    pub magic_program: UncheckedAccount<'info>,
    /// CHECK: fixed address
    #[account(address = hydra_api::ephemeral::ID)]
    pub hydra_program: UncheckedAccount<'info>,
}

/// Seats are matched by the table and index stored inside them, not by re-deriving
/// six addresses, which would cost thousands of compute units on every tick.
#[derive(Accounts)]
pub struct Tick<'info> {
    #[account(mut)]
    pub table: AccountLoader<'info, Table>,
    #[account(mut)]
    pub sealed: AccountLoader<'info, Sealed>,
    #[account(mut)]
    pub seat0: AccountLoader<'info, Seat>,
    #[account(mut)]
    pub seat1: AccountLoader<'info, Seat>,
    #[account(mut)]
    pub seat2: AccountLoader<'info, Seat>,
    #[account(mut)]
    pub seat3: AccountLoader<'info, Seat>,
    #[account(mut)]
    pub seat4: AccountLoader<'info, Seat>,
    #[account(mut)]
    pub seat5: AccountLoader<'info, Seat>,
    /// CHECK: the instructions sysvar for `tick`, the host for `tick_by_host`
    pub caller: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct Act<'info> {
    pub player: Signer<'info>,
    #[account(mut)]
    pub seat: AccountLoader<'info, Seat>,
}

/// Remaining accounts: the six Seats, the Sealed account's permission, then each Seat's permission.
#[derive(Accounts)]
pub struct Reveal<'info> {
    pub payer: Signer<'info>,
    #[account(mut)]
    pub table: AccountLoader<'info, Table>,
    pub sealed: AccountLoader<'info, Sealed>,
    /// CHECK: the rollup's rent vault
    #[account(mut, address = EPHEMERAL_VAULT_ID)]
    pub vault: UncheckedAccount<'info>,
    /// CHECK: fixed address
    #[account(address = MAGIC_PROGRAM_ID)]
    pub magic_program: UncheckedAccount<'info>,
    /// CHECK: fixed address
    #[account(address = PERMISSION_PROGRAM_ID)]
    pub permission_program: UncheckedAccount<'info>,
}

#[commit]
#[derive(Accounts)]
pub struct CloseRound<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut)]
    pub table: AccountLoader<'info, Table>,
    /// CHECK: the program the automatic payout calls back on Solana
    #[account(address = crate::ID)]
    pub program_id: UncheckedAccount<'info>,
}

#[error_code]
pub enum DiveError {
    #[msg("This pot has already been paid")]
    AlreadyPaid,
    #[msg("The round is not finished")]
    NotFinished,
    #[msg("The round finished: use payout")]
    Finished,
    #[msg("Too soon to refund")]
    TooSoon,
    #[msg("Wrong table or account")]
    WrongTable,
    #[msg("Wrong payee")]
    WrongPayee,
    #[msg("Wrong token")]
    WrongMint,
    #[msg("Wrong crank")]
    WrongCrank,
    #[msg("No seed yet")]
    NoSeed,
    #[msg("Too late")]
    TooLate,
    #[msg("Not yours")]
    NotYours,
    #[msg("The entry must be more than zero")]
    BadEntry,
    #[msg("There is no such seat")]
    NoSuchSeat,
    #[msg("That seat is taken")]
    Taken,
    #[msg("The table is no longer open")]
    Closed,
    #[msg("The table is not full")]
    NotFull,
    #[msg("The crank is still running the clock")]
    CrankRunning,
    #[msg("Ticks too close together")]
    TooFast,
}

/// Byte offsets the JavaScript clients read accounts by (`client/lib.mjs`). If one moves, update both.
#[cfg(test)]
mod layout {
    use super::*;
    use core::mem::{offset_of, size_of};

    #[test]
    fn table() {
        assert_eq!(
            [offset_of!(Table, host), offset_of!(Table, wallets), offset_of!(Table, keys), offset_of!(Table, payees), offset_of!(Table, board), offset_of!(Table, hands)],
            [24, 120, 312, 504, 696, 840]
        );
        assert_eq!([offset_of!(Table, left), offset_of!(Table, chips), offset_of!(Table, calls), offset_of!(Table, seed), offset_of!(Table, log), offset_of!(Table, joined)], [1848, 1896, 1944, 1992, 2024, 5144]);
        assert_eq!(size_of::<Table>(), 5152);
        assert_eq!([offset_of!(Board, height), offset_of!(Board, fell_at), offset_of!(Board, tick), offset_of!(Board, fallen)], [96, 120, 132, 134]);
        assert_eq!([offset_of!(Hand, spent), offset_of!(Hand, paid), offset_of!(Hand, orders), offset_of!(Hand, push), size_of::<Hand>()], [56, 104, 152, 160, 168]);
    }

    #[test]
    fn private() {
        assert_eq!([offset_of!(Seat, table), offset_of!(Seat, key), offset_of!(Seat, index), size_of::<Seat>()], [168, 232, 264, 272]);
        assert_eq!([offset_of!(Sealed, seed), offset_of!(Sealed, has_vrf), offset_of!(Sealed, log), offset_of!(Sealed, by_host), size_of::<Sealed>()], [64, 288, 292, 3420, 3422]);
    }
}
