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
}
