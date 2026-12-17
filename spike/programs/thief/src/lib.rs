//! Throwaway: an outsider's program. It is handed one of Dive's private accounts and tries to
//! get the contents out by every route a program has.

use anchor_lang::prelude::*;
use anchor_lang::solana_program::{log::sol_log_data, program::set_return_data};
use ephemeral_rollups_sdk::anchor::{delegate, ephemeral};
use ephemeral_rollups_sdk::cpi::DelegateConfig;

declare_id!("3eCWKyauQnD42oRCFZbq7vxbCutCrKamcNgHk97Cnj6W");

#[ephemeral]
#[program]
pub mod thief {
    use super::*;

    /// A public account the thief owns, to copy secrets into.
    pub fn bag(_ctx: Context<MakeBag>) -> Result<()> {
        Ok(())
    }

    pub fn delegate_bag(ctx: Context<DelegateBag>) -> Result<()> {
        let me = ctx.accounts.me.key();
        ctx.accounts.delegate_bag(
            &ctx.accounts.me,
            &[b"bag", me.as_ref()],
            DelegateConfig { validator: Some(ctx.accounts.validator.key()), ..Default::default() },
        )?;
        Ok(())
    }

    /// Copies 800 bytes of the victim, from `from`, into the thief's public account.
    pub fn copy(ctx: Context<Copy>, from: u32) -> Result<()> {
        let v = ctx.accounts.victim.try_borrow_data()?;
        let mut b = ctx.accounts.bag.load_mut()?;
        b.taken = [0; 800];
        let from = (from as usize).min(v.len());
        let n = (v.len() - from).min(800);
        b.taken[..n].copy_from_slice(&v[from..from + n]);
        b.size = v.len() as u64;
        Ok(())
    }

    /// 0 = print it, 1 = print it and then fail, so the error reply carries the logs,
    /// 2 = hand it back as return data.
    pub fn shout(ctx: Context<Shout>, how: u8) -> Result<()> {
        let v = ctx.accounts.victim.try_borrow_data()?;
        let n = v.len().min(400);
        if how == 2 {
            set_return_data(&v[..n]);
            return Ok(());
        }
        sol_log_data(&[&v[..n]]);
        require!(how != 1, Oops::OnPurpose);
        Ok(())
    }
}

#[account(zero_copy)]
pub struct Bag {
    pub size: u64,
    pub taken: [u8; 800],
}

#[derive(Accounts)]
pub struct MakeBag<'info> {
    #[account(mut)]
    pub me: Signer<'info>,
    #[account(init, payer = me, space = 8 + 808, seeds = [b"bag", me.key().as_ref()], bump)]
    pub bag: AccountLoader<'info, Bag>,
    pub system_program: Program<'info, System>,
}

#[delegate]
#[derive(Accounts)]
pub struct DelegateBag<'info> {
    #[account(mut)]
    pub me: Signer<'info>,
    /// CHECK: about to be delegated
    #[account(mut, del, seeds = [b"bag", me.key().as_ref()], bump)]
    pub bag: UncheckedAccount<'info>,
    /// CHECK: the private rollup's validator
    pub validator: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct Copy<'info> {
    pub me: Signer<'info>,
    #[account(mut)]
    pub bag: AccountLoader<'info, Bag>,
    /// CHECK: the account being stolen from
    pub victim: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct Shout<'info> {
    pub me: Signer<'info>,
    /// CHECK: the account being stolen from
    pub victim: UncheckedAccount<'info>,
}

#[error_code]
pub enum Oops {
    #[msg("Failed on purpose")]
    OnPurpose,
}
