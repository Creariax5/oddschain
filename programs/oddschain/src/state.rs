use anchor_lang::prelude::*;

/// Global protocol configuration (singleton PDA, seeds = [CONFIG_SEED]).
#[account]
#[derive(InitSpace)]
pub struct Config {
    /// Authority allowed to update the protocol configuration.
    pub admin: Pubkey,
    /// SPL mint used as collateral for every market (USDC).
    pub collateral_mint: Pubkey,
    /// Number of markets created so far, used to derive market PDAs.
    pub market_count: u64,
    pub bump: u8,
}
