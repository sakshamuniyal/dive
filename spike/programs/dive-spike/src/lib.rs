//! Throwaway program. It answers four questions about Dive's on-chain design and is not the game.
//! Never log game state here: logs are one of the things being tested.

use anchor_lang::prelude::*;
use anchor_lang::solana_program::{instruction::AccountMeta as Meta, sysvar::SysvarId};
use anchor_lang::Discriminator;
use anchor_spl::token::{self, Mint, Token, TokenAccount, Transfer};
use ephemeral_rollups_sdk::{
    access_control::{
        instructions::{CreateEphemeralPermissionCpi, UpdateEphemeralPermissionCpi},
        structs::{EphemeralMembersArgs, Member, TX_BALANCES_FLAG, TX_LOGS_FLAG, TX_MESSAGE_FLAG},
    },
    anchor::{commit, delegate, ephemeral, vrf, vrf_callback},
    consts::{EPHEMERAL_VAULT_ID, MAGIC_PROGRAM_ID, PERMISSION_PROGRAM_ID},
    cpi::DelegateConfig,
    crank::hydra::{ephemeral as hydra, find_ephemeral_crank_pda, require_hydra_crank, CreateArgs},
    ephem::{CallHandler, FoldableIntentBuilder, MagicIntentBundleBuilder},
    ephemeral_accounts::EphemeralAccount,
    vrf::{
        consts::{program_identity_pubkey, DEFAULT_EPHEMERAL_QUEUE},
        instructions::{create_request_randomness_ix_const, RequestRandomnessParams},
        types::SerializableAccountMeta,
    },
    ActionArgs, ShortAccountMeta,
};
use hydra_api::instruction::{SchedMeta, ScheduledIx};
use solana_sha256_hasher::hashv;

mod rules;
use rules::*;

declare_id!("4ELVJBXwSS7wbEXLCXJzUoPo7AAUxsnUaxcmieM2vdrR");

const PROGRAM_IDENTITY: Pubkey = program_identity_pubkey(&crate::ID);
/// Lamports the Table carries into the rollup to pay rent for the private accounts and the crank.
const ROLLUP_RENT: u64 = 3_000_000;

#[ephemeral]
#[program]
pub mod dive_spike {
    use super::*;

    // ---------- On Solana ----------

    /// Creates the Table, the Pot and the vault, and moves six entries in.
    pub fn open(
        ctx: Context<Open>,
        id: u64,
        entry: u64,
        stress: u8,
        wallets: [Pubkey; SEATS],
        payees: [Pubkey; SEATS],
    ) -> Result<()> {
        let a = &ctx.accounts;
        {
            let t = &mut a.table.load_init()?;
            t.id = id;
            t.host = a.host.key();
            t.mint = a.mint.key();
            t.wallets = wallets;
            t.payees = payees;
            t.yes = [YES; SEATS];
            t.no = [NO; SEATS];
            t.price = [400_000; SEATS];
            t.stress = stress;
            t.bump = ctx.bumps.table;
        }
        let pot = &mut ctx.accounts.pot;
        pot.table = a_key(&ctx.accounts.table);
        pot.amount = entry * SEATS as u64;
        pot.bump = ctx.bumps.pot;
        let a = &ctx.accounts;
        token::transfer(
            CpiContext::new(
                a.token_program.key(),
                Transfer {
                    from: a.source.to_account_info(),
                    to: a.vault.to_account_info(),
                    authority: a.host.to_account_info(),
                },
            ),
            a.pot.amount,
        )?;
        anchor_lang::system_program::transfer(
            CpiContext::new(
                a.system_program.key(),
                anchor_lang::system_program::Transfer {
                    from: a.host.to_account_info(),
                    to: a.table.to_account_info(),
                },
            ),
            ROLLUP_RENT,
        )
    }

    pub fn delegate(ctx: Context<DelegateTable>, id: u64) -> Result<()> {
        let host = ctx.accounts.host.key();
        ctx.accounts.delegate_table(
            &ctx.accounts.host,
            &[b"table", host.as_ref(), &id.to_le_bytes()],
            DelegateConfig { validator: Some(ctx.accounts.validator.key()), ..Default::default() },
        )?;
        Ok(())
    }

    /// Splits the vault by final chips. Anyone may call it. It can succeed once.
    /// The rollup's automatic trigger calls this same instruction.
    pub fn payout<'info>(ctx: Context<'info, Payout<'info>>) -> Result<()> {
        let a = &ctx.accounts;
        require!(!a.pot.paid, SpikeError::AlreadyPaid);
        let owner = a.table.owner;
        require!(owner == &crate::ID || owner == &ephemeral_rollups_sdk::id(), SpikeError::WrongTable);
        let data = a.table.try_borrow_data()?;
        require!(data.len() >= 8 + Table::INIT_SPACE && data[..8] == *Table::DISCRIMINATOR, SpikeError::WrongTable);
        let t: &Table = bytemuck::from_bytes(&data[8..8 + core::mem::size_of::<Table>()]);
        require!(t.phase == FINAL, SpikeError::NotFinished);
        require!(ctx.remaining_accounts.len() >= SEATS, SpikeError::WrongPayee);

        let total: u64 = t.chips.iter().sum();
        let mut left = a.pot.amount;
        let seeds: &[&[u8]] = &[b"pot", a.pot.table.as_ref(), &[a.pot.bump]];
        for i in 0..SEATS {
            let to = &ctx.remaining_accounts[i];
            require_keys_eq!(to.key(), t.payees[i], SpikeError::WrongPayee);
            // Nobody has chips left: every entry goes back.
            let share = if i == SEATS - 1 {
                left
            } else if total == 0 {
                a.pot.amount / SEATS as u64
            } else {
                (a.pot.amount as u128 * t.chips[i] as u128 / total as u128) as u64
            };
            left -= share;
            if share > 0 {
                token::transfer(
                    CpiContext::new_with_signer(
                        a.token_program.key(),
                        Transfer {
                            from: a.vault.to_account_info(),
                            to: to.clone(),
                            authority: a.pot.to_account_info(),
                        },
                        &[seeds],
                    ),
                    share,
                )?;
            }
        }
        drop(data);
        ctx.accounts.pot.paid = true;
        Ok(())
    }

    // ---------- On the private rollup ----------

    /// Creates the Sealed account and hides it from everyone, in one instruction,
    /// so there is never a moment when it exists and can be read.
    pub fn seal(ctx: Context<CreatePrivate>) -> Result<()> {
        let table = ctx.accounts.table.key();
        let bump = check_pda(&ctx.accounts.target.key(), &[b"sealed", table.as_ref()])?;
        let seeds: &[&[u8]] = &[b"sealed", table.as_ref(), &[bump]];
        create_private(&ctx.accounts, 8 + Sealed::INIT_SPACE, seeds, vec![])?;
        let mut data = ctx.accounts.target.try_borrow_mut_data()?;
        data[..8].copy_from_slice(Sealed::DISCRIMINATOR);
        let s: &mut Sealed = bytemuck::from_bytes_mut(&mut data[8..]);
        s.table = table;
        s.bump = bump;
        Ok(())
    }

    /// Creates one private Seat that only its player can read.
    pub fn seat(ctx: Context<CreatePrivate>, index: u8) -> Result<()> {
        let table = ctx.accounts.table.key();
        let wallet = ctx.accounts.table.load()?.wallets[index as usize];
        let bump = check_pda(&ctx.accounts.target.key(), &[b"seat", table.as_ref(), &[index]])?;
        let seeds: &[&[u8]] = &[b"seat", table.as_ref(), &[index], &[bump]];
        let flags = TX_LOGS_FLAG | TX_MESSAGE_FLAG | TX_BALANCES_FLAG;
        create_private(&ctx.accounts, 8 + Seat::INIT_SPACE, seeds, vec![Member { flags, pubkey: wallet }])?;
        let mut data = ctx.accounts.target.try_borrow_mut_data()?;
        data[..8].copy_from_slice(Seat::DISCRIMINATOR);
        let s: &mut Seat = bytemuck::from_bytes_mut(&mut data[8..]);
        s.table = table;
        s.wallet = wallet;
        s.index = index;
        s.bump = bump;
        s.cash = CHIPS;
        Ok(())
    }

    /// A player's secret contribution to the seed.
    pub fn salt(ctx: Context<Salt>, index: u8, salt: [u8; 32]) -> Result<()> {
        require_keys_eq!(ctx.accounts.table.load()?.wallets[index as usize], ctx.accounts.player.key(), SpikeError::NotYours);
        let s = &mut ctx.accounts.sealed.load_mut()?;
        require!(s.has_vrf == 0, SpikeError::TooLate);
        s.salts[index as usize] = salt;
        s.salted |= 1 << index;
        Ok(())
    }

    /// Asks for randomness. `how` picks which accounts the answer touches:
    /// 0 = only the Sealed account, 1 = Sealed and the public Table,
    /// 2 = only the public Table, a deliberate leak that proves the observer can find one.
    pub fn roll(ctx: Context<Roll>, how: u8, nonce: [u8; 32]) -> Result<()> {
        let meta = |k: Pubkey| SerializableAccountMeta { pubkey: k, is_signer: false, is_writable: true };
        let (table, sealed) = (ctx.accounts.table.key(), ctx.accounts.sealed.key());
        let (disc, metas) = match how {
            0 => (instruction::SeedHidden::DISCRIMINATOR, vec![meta(sealed)]),
            1 => (instruction::SeedMixed::DISCRIMINATOR, vec![meta(sealed), meta(table)]),
            _ => (instruction::SeedOpen::DISCRIMINATOR, vec![meta(table)]),
        };
        let ix = create_request_randomness_ix_const(
            RequestRandomnessParams {
                payer: ctx.accounts.payer.key(),
                oracle_queue: ctx.accounts.oracle_queue.key(),
                callback_program_id: ID,
                callback_discriminator: disc.to_vec(),
                caller_seed: nonce,
                accounts_metas: Some(metas),
                ..Default::default()
            },
            PROGRAM_IDENTITY,
        );
        ctx.accounts.invoke_signed_vrf(&ctx.accounts.payer.to_account_info(), &ix)?;
        Ok(())
    }

    pub fn seed_hidden(ctx: Context<SeedHidden>, randomness: [u8; 32]) -> Result<()> {
        keep_seed(&mut *ctx.accounts.sealed.load_mut()?, randomness)
    }

    pub fn seed_mixed(ctx: Context<SeedMixed>, randomness: [u8; 32]) -> Result<()> {
        keep_seed(&mut *ctx.accounts.sealed.load_mut()?, randomness)?;
        ctx.accounts.table.load_mut()?.phase = SEEDED;
        Ok(())
    }

    pub fn seed_open(ctx: Context<SeedOpen>, randomness: [u8; 32]) -> Result<()> {
        ctx.accounts.table.load_mut()?.probe = randomness;
        Ok(())
    }

    /// Starts the Hydra crank. The Table pays its rent, so the crank address belongs to the Table.
    pub fn start(ctx: Context<Start>, every_slots: u64, runs: u64, cu_limit: u32) -> Result<()> {
        let a = &ctx.accounts;
        let (host, id, bump) = {
            let t = &mut a.table.load_mut()?;
            require!(a.sealed.load()?.has_vrf == 1, SpikeError::NoSeed);
            t.crank = a.crank.key();
            t.kind = 1;
            t.phase = PLAYING;
            (t.host, t.id.to_le_bytes(), t.bump)
        };
        let seed = [7u8; 32];
        let (want, _) = find_ephemeral_crank_pda(&a.table.key().to_bytes(), &seed);
        require!(a.crank.key().to_bytes() == want.to_bytes(), SpikeError::WrongCrank);
        let mut metas = vec![
            SchedMeta::writable(a.table.key().to_bytes()),
            SchedMeta::writable(a.sealed.key().to_bytes()),
        ];
        for s in ctx.remaining_accounts.iter().take(SEATS) {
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
                seed,
                authority: a.host.key().to_bytes(),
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

    /// Starts the older ScheduleTask crank instead.
    #[allow(deprecated)]
    pub fn start_old<'info>(ctx: Context<'info, StartOld<'info>>, every_ms: i64, runs: i64, task_id: i64) -> Result<()> {
        use ephemeral_rollups_sdk::crank::{ScheduleCrankCpi, ScheduleTaskArgs};
        let a = &ctx.accounts;
        {
            let t = &mut a.table.load_mut()?;
            require!(a.sealed.load()?.has_vrf == 1, SpikeError::NoSeed);
            // Validator 2.x forwards these to a Hydra crank at [b"crank", sha256(authority, task id)].
            let seed = hashv(&[a.host.key.as_ref(), &task_id.to_le_bytes()]).to_bytes();
            let hydra_id = Pubkey::new_from_array(hydra_api::ephemeral::ID.to_bytes());
            t.crank = Pubkey::find_program_address(&[b"crank", &seed], &hydra_id).0;
            t.kind = 2;
            t.phase = PLAYING;
        }
        let mut metas = vec![Meta::new(a.table.key(), false), Meta::new(a.sealed.key(), false)];
        let mut infos = vec![a.table.to_account_info(), a.sealed.to_account_info()];
        for s in ctx.remaining_accounts.iter().take(SEATS) {
            metas.push(Meta::new(s.key(), false));
            infos.push(s.clone());
        }
        metas.push(Meta::new_readonly(Instructions::id(), false));
        infos.push(a.instructions_sysvar.to_account_info());
        // The SDK wants references that live as long as the accounts themselves.
        ScheduleCrankCpi {
            payer: Box::leak(Box::new(a.host.to_account_info())),
            magic_program: Box::leak(Box::new(a.magic_program.to_account_info())),
            instruction_accounts: &infos,
            args: ScheduleTaskArgs {
                task_id,
                execution_interval_millis: every_ms,
                iterations: runs,
                instructions: vec![anchor_lang::solana_program::instruction::Instruction {
                    program_id: ID,
                    accounts: metas,
                    data: anchor_lang::InstructionData::data(&instruction::Tick {}),
                }],
            },
        }
        .invoke()?;
        Ok(())
    }

    /// One tick, run only by this table's own crank.
    pub fn tick(ctx: Context<Tick>) -> Result<()> {
        let crank = ctx.accounts.table.load()?.crank;
        require_hydra_crank(&ctx.accounts.caller.to_account_info(), &crank, 0)?;
        advance(&ctx.accounts)
    }

    /// One tick sent by the host, the fallback if no crank works.
    pub fn tick_by_host(ctx: Context<Tick>) -> Result<()> {
        {
            let t = &mut ctx.accounts.table.load_mut()?;
            require!(ctx.accounts.caller.is_signer && ctx.accounts.caller.key() == t.host, SpikeError::NotYours);
            if t.phase < PLAYING {
                require!(ctx.accounts.sealed.load()?.has_vrf == 1, SpikeError::NoSeed);
                t.phase = PLAYING;
                t.kind = 3;
            }
        }
        advance(&ctx.accounts)
    }

    /// Every player input is this one instruction, always the same size.
    pub fn act(ctx: Context<Act>, push: u8, drop: u8, order: u8, calls: u8, _noise: u32) -> Result<()> {
        let s = &mut ctx.accounts.seat.load_mut()?;
        require_keys_eq!(s.wallet, ctx.accounts.player.key(), SpikeError::NotYours);
        s.push = push & 1;
        s.drop = drop & 1;
        s.order = order.min(12);
        s.calls |= calls & 63;
        Ok(())
    }

    /// At the bell: scores the round, then opens the Seats and the Sealed account to everyone.
    pub fn reveal<'info>(ctx: Context<'info, Reveal<'info>>) -> Result<()> {
        let a = &ctx.accounts;
        let table = a.table.key();
        let (host, id, tbump) = {
            let t = &mut a.table.load_mut()?;
            require!(t.phase == BELL, SpikeError::NotFinished);
            let load = |i: usize| AccountLoader::<Seat>::try_from(&ctx.remaining_accounts[i]);
            let l = [load(0)?, load(1)?, load(2)?, load(3)?, load(4)?, load(5)?];
            let r = [l[0].load()?, l[1].load()?, l[2].load()?, l[3].load()?, l[4].load()?, l[5].load()?];
            for (i, s) in r.iter().enumerate() {
                require!(s.table == table && s.index as usize == i, SpikeError::WrongTable);
            }
            score(&mut *t, &[&*r[0], &*r[1], &*r[2], &*r[3], &*r[4], &*r[5]]);
            t.phase = FINAL;
            (t.host, t.id.to_le_bytes(), t.bump)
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
        let sbump = a.sealed.load()?.bump;
        open(&a.sealed.to_account_info(), &ctx.remaining_accounts[SEATS], &[b"sealed", table.as_ref(), &[sbump]])?;
        for i in 0..SEATS {
            let seat = &ctx.remaining_accounts[i];
            let bump = AccountLoader::<Seat>::try_from(seat)?.load()?.bump;
            open(seat, &ctx.remaining_accounts[SEATS + 1 + i], &[b"seat", table.as_ref(), &[i as u8], &[bump]])?;
        }
        Ok(())
    }

    /// Sends the result to Solana and hands the Table back. `how`: 0 = and pay out,
    /// 1 = with a payout that is bound to fail, 2 = no payout attached.
    pub fn settle(ctx: Context<Settle>, how: u8) -> Result<()> {
        let payer = ctx.accounts.payer.to_account_info();
        send_result(&ctx.accounts, payer, how, &[])
    }

    /// The same, but the Table itself pays and signs, so a crank could run it with nobody online.
    pub fn settle_alone(ctx: Context<Settle>, how: u8) -> Result<()> {
        let (host, id, bump) = {
            let t = ctx.accounts.table.load()?;
            (t.host, t.id.to_le_bytes(), t.bump)
        };
        let payer = ctx.accounts.table.to_account_info();
        send_result(&ctx.accounts, payer, how, &[&[b"table", host.as_ref(), &id, &[bump]]])
    }
}

fn a_key<'info>(t: &AccountLoader<'info, Table>) -> Pubkey {
    t.key()
}

fn check_pda(got: &Pubkey, seeds: &[&[u8]]) -> Result<u8> {
    let (want, bump) = Pubkey::find_program_address(seeds, &ID);
    require_keys_eq!(*got, want, SpikeError::WrongTable);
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

fn keep_seed(s: &mut Sealed, randomness: [u8; 32]) -> Result<()> {
    require!(s.has_vrf == 0, SpikeError::TooLate);
    s.vrf = randomness;
    let mut h: Vec<&[u8]> = vec![&randomness];
    for x in s.salts.iter() {
        h.push(x);
    }
    s.seed = hashv(&h).to_bytes();
    s.has_vrf = 1;
    Ok(())
}

fn advance(a: &Tick) -> Result<()> {
    let key = a.table.key();
    let t = &mut *a.table.load_mut()?;
    let sealed = &mut *a.sealed.load_mut()?;
    require_keys_eq!(sealed.table, key, SpikeError::WrongTable);
    // A late or bunched-up run after the bell is ignored, not an error.
    if t.phase != PLAYING {
        return Ok(());
    }
    {
        let mut s = [
            a.seat0.load_mut()?, a.seat1.load_mut()?, a.seat2.load_mut()?,
            a.seat3.load_mut()?, a.seat4.load_mut()?, a.seat5.load_mut()?,
        ];
        for (i, s) in s.iter().enumerate() {
            require!(s.table == key && s.index as usize == i, SpikeError::WrongTable);
        }
        let [s0, s1, s2, s3, s4, s5] = &mut s;
        step(t, sealed, &mut [&mut **s0, &mut **s1, &mut **s2, &mut **s3, &mut **s4, &mut **s5]);
    }
    let slot = Clock::get()?.slot;
    if t.first_slot == 0 {
        t.first_slot = slot;
    } else {
        t.max_gap = t.max_gap.max((slot - t.last_slot) as u32);
    }
    t.last_slot = slot;
    Ok(())
}

fn send_result<'info>(a: &Settle<'info>, payer: AccountInfo<'info>, how: u8, signer: &[&[&[u8]]]) -> Result<()> {
    let (phase, payees) = {
        let t = a.table.load()?;
        (t.phase, t.payees)
    };
    require!(phase == FINAL, SpikeError::NotFinished);
    let table = a.table.key();
    let pot = Pubkey::find_program_address(&[b"pot", table.as_ref()], &ID).0;
    let vault = Pubkey::find_program_address(&[b"vault", table.as_ref()], &ID).0;
    let meta = |k: Pubkey, w: bool| ShortAccountMeta { pubkey: k.to_bytes().into(), is_writable: w };
    let mut accounts = vec![meta(pot, true), meta(vault, true), meta(table, false), meta(token::ID, false)];
    for (i, p) in payees.iter().enumerate() {
        // The broken version pays seat 0 twice, which `payout` refuses.
        accounts.push(meta(if how == 1 && i == 1 { payees[0] } else { *p }, true));
    }
    let build = MagicIntentBundleBuilder::new(
        payer.clone(),
        a.magic_context.to_account_info(),
        a.magic_program.to_account_info(),
    )
    .commit_and_undelegate(&[a.table.to_account_info()]);
    if how == 2 {
        build.build_and_invoke_signed(signer)?;
    } else {
        build
            .add_post_commit_actions([CallHandler {
                destination_program: ID,
                accounts,
                args: ActionArgs::new(anchor_lang::InstructionData::data(&instruction::Payout {})),
                escrow_authority: payer,
                compute_units: 200_000,
            }])
            .build_and_invoke_signed(signer)?;
    }
    Ok(())
}

/// Lives on Solana and never enters the rollup.
#[account]
#[derive(InitSpace)]
pub struct Pot {
    pub table: Pubkey,
    pub amount: u64,
    pub paid: bool,
    pub bump: u8,
}

#[derive(Accounts)]
#[instruction(id: u64)]
pub struct Open<'info> {
    #[account(mut)]
    pub host: Signer<'info>,
    #[account(init, payer = host, space = 8 + Table::INIT_SPACE, seeds = [b"table", host.key().as_ref(), &id.to_le_bytes()], bump)]
    pub table: AccountLoader<'info, Table>,
    #[account(init, payer = host, space = 8 + Pot::INIT_SPACE, seeds = [b"pot", table.key().as_ref()], bump)]
    pub pot: Account<'info, Pot>,
    #[account(init, payer = host, seeds = [b"vault", table.key().as_ref()], bump, token::mint = mint, token::authority = pot)]
    pub vault: Account<'info, TokenAccount>,
    pub mint: Account<'info, Mint>,
    #[account(mut)]
    pub source: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[delegate]
#[derive(Accounts)]
#[instruction(id: u64)]
pub struct DelegateTable<'info> {
    #[account(mut)]
    pub host: Signer<'info>,
    /// CHECK: the Table, about to be delegated
    #[account(mut, del, seeds = [b"table", host.key().as_ref(), &id.to_le_bytes()], bump)]
    pub table: UncheckedAccount<'info>,
    /// CHECK: the private rollup's validator
    pub validator: UncheckedAccount<'info>,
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
    #[account(mut, constraint = sealed.load()?.table == table.key() @ SpikeError::WrongTable)]
    pub sealed: AccountLoader<'info, Sealed>,
}

#[vrf]
#[derive(Accounts)]
pub struct Roll<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    pub table: AccountLoader<'info, Table>,
    /// CHECK: only its address is used
    pub sealed: UncheckedAccount<'info>,
    /// CHECK: fixed address
    #[account(mut, address = DEFAULT_EPHEMERAL_QUEUE)]
    pub oracle_queue: UncheckedAccount<'info>,
}

#[vrf_callback]
#[derive(Accounts)]
pub struct SeedHidden<'info> {
    #[account(mut)]
    pub sealed: AccountLoader<'info, Sealed>,
}

#[vrf_callback]
#[derive(Accounts)]
pub struct SeedMixed<'info> {
    #[account(mut)]
    pub sealed: AccountLoader<'info, Sealed>,
    #[account(mut)]
    pub table: AccountLoader<'info, Table>,
}

#[vrf_callback]
#[derive(Accounts)]
pub struct SeedOpen<'info> {
    #[account(mut)]
    pub table: AccountLoader<'info, Table>,
}

#[derive(Accounts)]
pub struct Start<'info> {
    pub host: Signer<'info>,
    #[account(mut, has_one = host)]
    pub table: AccountLoader<'info, Table>,
    #[account(constraint = sealed.load()?.table == table.key() @ SpikeError::WrongTable)]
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

#[derive(Accounts)]
pub struct StartOld<'info> {
    #[account(mut)]
    pub host: Signer<'info>,
    #[account(mut, has_one = host)]
    pub table: AccountLoader<'info, Table>,
    #[account(mut, constraint = sealed.load()?.table == table.key() @ SpikeError::WrongTable)]
    pub sealed: AccountLoader<'info, Sealed>,
    /// CHECK: fixed address
    #[account(address = MAGIC_PROGRAM_ID)]
    pub magic_program: UncheckedAccount<'info>,
    /// CHECK: fixed address
    #[account(address = Instructions::id())]
    pub instructions_sysvar: UncheckedAccount<'info>,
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

#[derive(Accounts)]
pub struct Reveal<'info> {
    pub payer: Signer<'info>,
    #[account(mut)]
    pub table: AccountLoader<'info, Table>,
    #[account(constraint = sealed.load()?.table == table.key() @ SpikeError::WrongTable)]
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
pub struct Settle<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut)]
    pub table: AccountLoader<'info, Table>,
    /// CHECK: the program the automatic payout calls back on Solana
    #[account(address = crate::ID)]
    pub program_id: UncheckedAccount<'info>,
}

#[error_code]
pub enum SpikeError {
    #[msg("This pot has already been paid")]
    AlreadyPaid,
    #[msg("The round is not finished")]
    NotFinished,
    #[msg("Wrong table or account")]
    WrongTable,
    #[msg("Wrong payee")]
    WrongPayee,
    #[msg("Wrong crank")]
    WrongCrank,
    #[msg("No seed yet")]
    NoSeed,
    #[msg("Too late")]
    TooLate,
    #[msg("Not yours")]
    NotYours,
}
