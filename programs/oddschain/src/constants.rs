use anchor_lang::prelude::*;

/// Seed of the global protocol configuration PDA.
#[constant]
pub const CONFIG_SEED: &[u8] = b"config";

/// Seed of a market PDA: [MARKET_SEED, market_id (u64 LE)].
#[constant]
pub const MARKET_SEED: &[u8] = b"market";

/// Seed of a market's collateral vault: [VAULT_SEED, market].
#[constant]
pub const VAULT_SEED: &[u8] = b"vault";

/// Seed of a trader position PDA: [POSITION_SEED, market, owner].
#[constant]
pub const POSITION_SEED: &[u8] = b"position";

/// Maximum length of a market question, in bytes.
pub const MAX_QUESTION_LEN: usize = 200;

/// Bounds of the LMSR liquidity parameter `b`, in collateral base units
/// (1 USDC = 1_000_000). They keep the AMM math inside safe ranges.
#[constant]
pub const MIN_LIQUIDITY_B: u64 = 1_000_000_u64; // 1 USDC
#[constant]
pub const MAX_LIQUIDITY_B: u64 = 1_000_000_000_000_u64; // 1,000,000 USDC
