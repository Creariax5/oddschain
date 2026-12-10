pub mod constants;
pub mod error;
pub mod instructions;
pub mod math;
pub mod state;

use anchor_lang::prelude::*;

pub use constants::*;
pub use instructions::*;
pub use state::*;

declare_id!("83avEGD4AX4JKLweKvFmE2HagTiqVGWXJQkp52ZwfF2N");

#[program]
pub mod oddschain {
    use super::*;

    /// Creates the global protocol configuration. Can only be called once.
    pub fn initialize_config(ctx: Context<InitializeConfig>) -> Result<()> {
        crate::instructions::initialize_config::handle_initialize_config(ctx)
    }

    /// Creates a binary Yes/No market and funds its LMSR subsidy (b * ln 2).
    pub fn create_market(ctx: Context<CreateMarket>, args: CreateMarketArgs) -> Result<()> {
        crate::instructions::create_market::handle_create_market(ctx, args)
    }

    /// Buys `shares` of `side` from the LMSR AMM, paying at most `max_cost`.
    pub fn buy(ctx: Context<TradeShares>, side: Side, shares: u64, max_cost: u64) -> Result<()> {
        crate::instructions::trade::handle_buy(ctx, side, shares, max_cost)
    }

    /// Sells `shares` of `side` back to the AMM, receiving at least `min_return`.
    pub fn sell(ctx: Context<TradeShares>, side: Side, shares: u64, min_return: u64) -> Result<()> {
        crate::instructions::trade::handle_sell(ctx, side, shares, min_return)
    }
}
