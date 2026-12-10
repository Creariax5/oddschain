use anchor_lang::prelude::*;

use crate::constants::MAX_QUESTION_LEN;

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

/// How a market will be resolved once it ends.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, PartialEq, Eq, Debug, InitSpace)]
pub enum ResolutionSource {
    /// Resolved from a Pyth price feed: "Yes" if the price at the end time is
    /// greater than or equal to `strike` (same exponent as the feed).
    Pyth { feed_id: [u8; 32], strike: i64 },
    /// Resolved by a designated account (for non-price events).
    Resolver { resolver: Pubkey },
}

/// The two outcomes a trader can take a position on.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub enum Side {
    Yes,
    No,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub enum MarketStatus {
    Open,
    Resolved,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub enum Outcome {
    Yes,
    No,
    Invalid,
}

/// A binary Yes/No prediction market priced by an LMSR AMM.
/// PDA seeds = [MARKET_SEED, id (u64 LE)].
#[account]
#[derive(InitSpace)]
pub struct Market {
    pub id: u64,
    pub creator: Pubkey,
    #[max_len(MAX_QUESTION_LEN)]
    pub question: String,
    /// Unix timestamp after which trading stops.
    pub end_ts: i64,
    pub resolution_source: ResolutionSource,
    pub collateral_mint: Pubkey,
    /// Token account holding the market's collateral, owned by this PDA.
    pub vault: Pubkey,
    /// LMSR liquidity parameter, in collateral base units.
    pub liquidity_b: u64,
    /// Collateral deposited by the creator to cover the AMM's maximum loss.
    pub subsidy: u64,
    /// Outstanding "Yes" / "No" shares (1 share pays 1 collateral base unit).
    pub q_yes: u64,
    pub q_no: u64,
    pub status: MarketStatus,
    pub outcome: Option<Outcome>,
    pub created_at: i64,
    pub bump: u8,
    pub vault_bump: u8,
}

#[event]
pub struct MarketCreated {
    pub market: Pubkey,
    pub id: u64,
    pub creator: Pubkey,
    pub question: String,
    pub end_ts: i64,
    pub liquidity_b: u64,
    pub subsidy: u64,
}

/// Shares held by one trader in one market.
/// PDA seeds = [POSITION_SEED, market, owner].
#[account]
#[derive(InitSpace)]
pub struct Position {
    pub market: Pubkey,
    pub owner: Pubkey,
    pub yes_shares: u64,
    pub no_shares: u64,
    pub bump: u8,
}

impl Position {
    pub fn shares(&self, side: Side) -> u64 {
        match side {
            Side::Yes => self.yes_shares,
            Side::No => self.no_shares,
        }
    }

    pub fn shares_mut(&mut self, side: Side) -> &mut u64 {
        match side {
            Side::Yes => &mut self.yes_shares,
            Side::No => &mut self.no_shares,
        }
    }
}

impl Market {
    pub fn shares_mut(&mut self, side: Side) -> &mut u64 {
        match side {
            Side::Yes => &mut self.q_yes,
            Side::No => &mut self.q_no,
        }
    }
}

#[event]
pub struct Trade {
    pub market: Pubkey,
    pub trader: Pubkey,
    pub side: Side,
    pub is_buy: bool,
    pub shares: u64,
    /// Collateral paid (buy) or received (sell), in base units.
    pub amount: u64,
    /// "Yes" price before and after the trade, scaled by 1e18.
    pub price_yes_before: u128,
    pub price_yes_after: u128,
    pub q_yes: u64,
    pub q_no: u64,
    pub timestamp: i64,
}
