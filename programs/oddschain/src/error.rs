use anchor_lang::prelude::*;

#[error_code]
pub enum OddsError {
    #[msg("Signer is not the protocol admin")]
    Unauthorized,
}
