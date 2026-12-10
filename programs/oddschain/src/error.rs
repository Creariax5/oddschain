use anchor_lang::prelude::*;

#[error_code]
pub enum OddsError {
    #[msg("Signer is not the protocol admin")]
    Unauthorized,
    #[msg("The question must not be empty")]
    EmptyQuestion,
    #[msg("The question is too long")]
    QuestionTooLong,
    #[msg("The market end time must be in the future")]
    EndTimeInPast,
    #[msg("The liquidity parameter b is out of the allowed range")]
    InvalidLiquidity,
    #[msg("The resolution source is invalid")]
    InvalidResolutionSource,
    #[msg("The collateral mint does not match the protocol configuration")]
    InvalidCollateralMint,
    #[msg("Arithmetic overflow")]
    MathOverflow,
    #[msg("The amount of shares must be greater than zero")]
    ZeroShares,
    #[msg("The market is not open for trading")]
    MarketNotOpen,
    #[msg("Trading is closed: the market end time has passed")]
    TradingClosed,
    #[msg("The trade price exceeds the slippage limit")]
    SlippageExceeded,
    #[msg("Not enough shares in this position")]
    InsufficientShares,
}
