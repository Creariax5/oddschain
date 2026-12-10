//! Fixed-point helpers for the LMSR AMM.

use anchor_lang::prelude::*;

use crate::error::OddsError;

/// ln(2) scaled by 1e9, rounded **up** (ln 2 = 0.693147180559...).
pub const LN2_E9: u128 = 693_147_181;
pub const E9: u128 = 1_000_000_000;

/// Maximum loss of an LMSR market maker with liquidity `b` and two outcomes
/// is `b * ln(2)`. The market creator deposits this amount (rounded up) so
/// the vault can always pay every winning share.
pub fn lmsr_subsidy(liquidity_b: u64) -> Result<u64> {
    let num = (liquidity_b as u128)
        .checked_mul(LN2_E9)
        .ok_or(OddsError::MathOverflow)?;
    let subsidy = num.div_ceil(E9);
    u64::try_from(subsidy).map_err(|_| OddsError::MathOverflow.into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn subsidy_is_b_ln2_rounded_up() {
        // 100 USDC of liquidity -> 69.314719 USDC (rounded up).
        assert_eq!(lmsr_subsidy(100_000_000).unwrap(), 69_314_719);
        assert_eq!(lmsr_subsidy(1).unwrap(), 1);
        assert_eq!(lmsr_subsidy(0).unwrap(), 0);
    }

    #[test]
    fn subsidy_covers_true_max_loss() {
        for b in [1_000_000u64, 7_777_777, 123_456_789_012, 1_000_000_000_000] {
            let exact = b as f64 * std::f64::consts::LN_2;
            assert!(lmsr_subsidy(b).unwrap() as f64 >= exact);
        }
    }

    #[test]
    fn subsidy_does_not_overflow_at_max_b() {
        assert!(lmsr_subsidy(u64::MAX).is_ok());
    }
}
