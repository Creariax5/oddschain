use anchor_lang::prelude::*;
use anchor_spl::token_interface::Mint;

use crate::{constants::CONFIG_SEED, state::Config};

#[derive(Accounts)]
pub struct InitializeConfig<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(
        init,
        payer = admin,
        space = 8 + Config::INIT_SPACE,
        seeds = [CONFIG_SEED],
        bump
    )]
    pub config: Account<'info, Config>,
    /// Collateral accepted by every market (USDC on devnet/mainnet).
    pub collateral_mint: InterfaceAccount<'info, Mint>,
    pub system_program: Program<'info, System>,
}

pub fn handle_initialize_config(ctx: Context<InitializeConfig>) -> Result<()> {
    let config = &mut ctx.accounts.config;
    config.admin = ctx.accounts.admin.key();
    config.collateral_mint = ctx.accounts.collateral_mint.key();
    config.market_count = 0;
    config.bump = ctx.bumps.config;

    msg!(
        "OddsChain config initialized, collateral = {}",
        config.collateral_mint
    );
    Ok(())
}
