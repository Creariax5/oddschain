pub mod constants;
pub mod error;
pub mod instructions;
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
}
