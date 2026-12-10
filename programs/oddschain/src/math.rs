//! Fixed-point LMSR (Logarithmic Market Scoring Rule) for two outcomes.
//!
//! Units:
//! - Shares and collateral amounts are `u64` base units (1 share pays out
//!   1 base unit of collateral, so 1_000_000 shares = 1 USDC).
//! - Intermediate values are `u128` scaled by [`WAD`] = 1e18.
//!
//! Cost function, written in its numerically stable log-sum-exp form:
//!
//! ```text
//! C(qy, qn) = b * ln(e^(qy/b) + e^(qn/b))
//!           = max(qy, qn) + b * ln(1 + e^(-|qy - qn| / b))
//! ```
//!
//! Buying `n` shares costs `C(q + n) - C(q)`, selling returns
//! `C(q) - C(q - n)`. Every rounding goes in favour of the protocol: costs
//! are rounded up and returns rounded down, with an extra safety margin that
//! covers the error of the series approximations.

use anchor_lang::prelude::*;

use crate::error::OddsError;

/// Fixed-point scale (1e18).
pub const WAD: u128 = 1_000_000_000_000_000_000;
/// ln(2) scaled by 1e18.
pub const LN2_WAD: u128 = 693_147_180_559_945_309;
/// ln(2) scaled by 1e9, rounded **up** (ln 2 = 0.693147180559...).
pub const LN2_E9: u128 = 693_147_181;
pub const E9: u128 = 1_000_000_000;

/// Above this exponent, e^-x is below 1e-21 and is treated as 0.
const EXP_NEG_CUTOFF: u128 = 48 * WAD;
const EXP_TERMS: u32 = 24;
const LN1P_TERMS: u32 = 30;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Side {
    Yes,
    No,
}

/// Maximum loss of an LMSR market maker with liquidity `b` and two outcomes
/// is `b * ln(2)`. The market creator deposits this amount (rounded up) so
/// the vault can always pay every winning share.
pub fn lmsr_subsidy(liquidity_b: u64) -> Result<u64> {
    let num = (liquidity_b as u128)
        .checked_mul(LN2_E9)
        .ok_or(OddsError::MathOverflow)?;
    to_u64(num.div_ceil(E9))
}

/// e^-x for x >= 0, both scaled by WAD. Result is in [0, WAD].
pub fn exp_neg_wad(x: u128) -> Result<u128> {
    if x == 0 {
        return Ok(WAD);
    }
    if x >= EXP_NEG_CUTOFF {
        return Ok(0);
    }
    // Range reduction: x = k * ln2 + r with 0 <= r < ln2,
    // so e^-x = 2^-k / e^r.
    let k = x / LN2_WAD;
    let r = x - k * LN2_WAD;

    // e^r by its Taylor series (all terms positive, r < 0.7).
    let mut term = WAD;
    let mut sum = WAD;
    for n in 1..=EXP_TERMS {
        term = mul_wad(term, r)? / n as u128;
        if term == 0 {
            break;
        }
        sum = sum.checked_add(term).ok_or(OddsError::MathOverflow)?;
    }
    let inv = WAD
        .checked_mul(WAD)
        .ok_or(OddsError::MathOverflow)?
        .checked_div(sum)
        .ok_or(OddsError::MathOverflow)?;
    Ok(inv >> k)
}

/// ln(1 + y) for y in [0, 1], both scaled by WAD.
///
/// Uses ln(1 + y) = 2 * atanh(z) with z = y / (2 + y) <= 1/3, so the series
/// 2 * (z + z^3/3 + z^5/5 + ...) converges quickly.
pub fn ln1p_wad(y: u128) -> Result<u128> {
    require!(y <= WAD, OddsError::MathOverflow);
    if y == 0 {
        return Ok(0);
    }
    let z = y
        .checked_mul(WAD)
        .ok_or(OddsError::MathOverflow)?
        .checked_div(2 * WAD + y)
        .ok_or(OddsError::MathOverflow)?;
    let z2 = mul_wad(z, z)?;
    let mut power = z;
    let mut sum = z;
    for n in 1..=LN1P_TERMS {
        power = mul_wad(power, z2)?;
        if power == 0 {
            break;
        }
        sum += power / (2 * n as u128 + 1);
    }
    Ok(2 * sum)
}

/// LMSR cost C(q_yes, q_no) in collateral base units scaled by WAD.
pub fn cost_wad(q_yes: u64, q_no: u64, b: u64) -> Result<u128> {
    require!(b > 0, OddsError::InvalidLiquidity);
    let (max, diff) = if q_yes >= q_no {
        (q_yes, q_yes - q_no)
    } else {
        (q_no, q_no - q_yes)
    };
    let x = (diff as u128)
        .checked_mul(WAD)
        .ok_or(OddsError::MathOverflow)?
        / b as u128;
    let log_term = ln1p_wad(exp_neg_wad(x)?)?;
    (max as u128)
        .checked_mul(WAD)
        .and_then(|m| m.checked_add((b as u128).checked_mul(log_term)?))
        .ok_or_else(|| OddsError::MathOverflow.into())
}

/// Instantaneous price (= implied probability) of "Yes", scaled by WAD.
/// The price of "No" is exactly `WAD - price_yes`.
pub fn price_yes_wad(q_yes: u64, q_no: u64, b: u64) -> Result<u128> {
    require!(b > 0, OddsError::InvalidLiquidity);
    // p_yes = 1 / (1 + e^-(qy - qn)/b)  (logistic function)
    let (diff, yes_ahead) = if q_yes >= q_no {
        (q_yes - q_no, true)
    } else {
        (q_no - q_yes, false)
    };
    let x = (diff as u128)
        .checked_mul(WAD)
        .ok_or(OddsError::MathOverflow)?
        / b as u128;
    let e = exp_neg_wad(x)?;
    let p_leader = WAD * WAD / (WAD + e);
    Ok(if yes_ahead { p_leader } else { WAD - p_leader })
}

/// Safety margin added against the protocol's rounding error, in WAD units.
/// It is far below one collateral base unit (at most ~1e-3 of a base unit).
fn safety_margin(b: u64) -> u128 {
    (b as u128 + 1) * 1_000
}

/// Collateral the trader must pay to buy `shares` of `side` (rounded up).
pub fn buy_cost(q_yes: u64, q_no: u64, b: u64, side: Side, shares: u64) -> Result<u64> {
    let (ny, nn) = shift(q_yes, q_no, side, shares, true)?;
    let before = cost_wad(q_yes, q_no, b)?;
    let after = cost_wad(ny, nn, b)?;
    let delta = after
        .saturating_sub(before)
        .checked_add(safety_margin(b))
        .ok_or(OddsError::MathOverflow)?;
    to_u64(delta.div_ceil(WAD))
}

/// Collateral returned to a trader selling `shares` of `side` (rounded down).
pub fn sell_return(q_yes: u64, q_no: u64, b: u64, side: Side, shares: u64) -> Result<u64> {
    let (ny, nn) = shift(q_yes, q_no, side, shares, false)?;
    let before = cost_wad(q_yes, q_no, b)?;
    let after = cost_wad(ny, nn, b)?;
    let delta = before
        .saturating_sub(after)
        .saturating_sub(safety_margin(b));
    to_u64(delta / WAD)
}

fn shift(q_yes: u64, q_no: u64, side: Side, shares: u64, add: bool) -> Result<(u64, u64)> {
    let apply = |q: u64| -> Result<u64> {
        if add {
            q.checked_add(shares)
        } else {
            q.checked_sub(shares)
        }
        .ok_or_else(|| OddsError::MathOverflow.into())
    };
    Ok(match side {
        Side::Yes => (apply(q_yes)?, q_no),
        Side::No => (q_yes, apply(q_no)?),
    })
}

fn mul_wad(a: u128, b: u128) -> Result<u128> {
    a.checked_mul(b)
        .map(|p| p / WAD)
        .ok_or_else(|| OddsError::MathOverflow.into())
}

fn to_u64(v: u128) -> Result<u64> {
    u64::try_from(v).map_err(|_| OddsError::MathOverflow.into())
}

#[cfg(test)]
mod tests {
    use super::*;

    const USDC: u64 = 1_000_000;
    const B: u64 = 100 * USDC;

    fn wad_to_f64(v: u128) -> f64 {
        v as f64 / WAD as f64
    }

    /// Reference LMSR cost in f64.
    fn cost_f64(qy: u64, qn: u64, b: u64) -> f64 {
        let (qy, qn, b) = (qy as f64, qn as f64, b as f64);
        let m = qy.max(qn);
        m + b * (1.0 + (-(qy - qn).abs() / b).exp()).ln()
    }

    /// Tiny deterministic PRNG (xorshift) for property tests.
    struct Rng(u64);
    impl Rng {
        fn next(&mut self) -> u64 {
            self.0 ^= self.0 << 13;
            self.0 ^= self.0 >> 7;
            self.0 ^= self.0 << 17;
            self.0
        }
        fn below(&mut self, n: u64) -> u64 {
            self.next() % n
        }
    }

    #[test]
    fn subsidy_is_b_ln2_rounded_up() {
        // 100 USDC of liquidity -> 69.314719 USDC (rounded up).
        assert_eq!(lmsr_subsidy(100_000_000).unwrap(), 69_314_719);
        assert_eq!(lmsr_subsidy(1).unwrap(), 1);
        assert_eq!(lmsr_subsidy(0).unwrap(), 0);
        assert!(lmsr_subsidy(u64::MAX).is_ok());
    }

    #[test]
    fn subsidy_covers_true_max_loss() {
        for b in [1_000_000u64, 7_777_777, 123_456_789_012, 1_000_000_000_000] {
            assert!(lmsr_subsidy(b).unwrap() as f64 >= b as f64 * std::f64::consts::LN_2);
        }
    }

    #[test]
    fn exp_neg_matches_f64() {
        for x in [0.0, 1e-9, 0.1, 0.5, 0.693, 1.0, 2.5, 10.0, 30.0, 47.9] {
            let got = wad_to_f64(exp_neg_wad((x * WAD as f64) as u128).unwrap());
            let want = (-x).exp();
            assert!(
                (got - want).abs() <= 1e-15 + want * 1e-12,
                "x={x}: {got} vs {want}"
            );
        }
        assert_eq!(exp_neg_wad(0).unwrap(), WAD);
        assert_eq!(exp_neg_wad(100 * WAD).unwrap(), 0);
    }

    #[test]
    fn ln1p_matches_f64() {
        for y in [0.0, 1e-12, 1e-6, 0.01, 0.25, 0.5, 0.75, 1.0] {
            let got = wad_to_f64(ln1p_wad((y * WAD as f64) as u128).unwrap());
            let want = (1.0f64 + y).ln();
            assert!((got - want).abs() < 1e-15, "y={y}: {got} vs {want}");
        }
        assert!(ln1p_wad(WAD + 1).is_err());
    }

    #[test]
    fn initial_cost_is_b_ln2() {
        let c = cost_wad(0, 0, B).unwrap();
        let want = B as u128 * LN2_WAD;
        assert!(c.abs_diff(want) < WAD / 1_000_000, "{c} vs {want}");
    }

    #[test]
    fn cost_matches_f64_reference() {
        let mut rng = Rng(42);
        for _ in 0..500 {
            let b = USDC + rng.below(10_000 * USDC);
            let qy = rng.below(50 * b);
            let qn = rng.below(50 * b);
            let got = wad_to_f64(cost_wad(qy, qn, b).unwrap());
            let want = cost_f64(qy, qn, b);
            assert!((got - want).abs() <= want * 1e-12 + 1e-6, "{got} vs {want}");
        }
    }

    #[test]
    fn prices_are_probabilities() {
        // Equal quantities -> 50/50.
        assert_eq!(price_yes_wad(0, 0, B).unwrap(), WAD / 2);
        assert_eq!(price_yes_wad(42 * USDC, 42 * USDC, B).unwrap(), WAD / 2);

        let mut rng = Rng(7);
        for _ in 0..500 {
            let qy = rng.below(20 * B);
            let qn = rng.below(20 * B);
            let p_yes = price_yes_wad(qy, qn, B).unwrap();
            let p_no = price_yes_wad(qn, qy, B).unwrap();
            assert!(p_yes > 0 && p_yes < WAD, "p_yes = {p_yes} out of ]0, 1[");
            assert_eq!(p_yes + p_no, WAD, "p_yes + p_no must be exactly 1");
            if qy > qn {
                assert!(p_yes > WAD / 2);
            }
        }
    }

    #[test]
    fn price_moves_with_purchases() {
        let mut qy = 0;
        let mut last = price_yes_wad(0, 0, B).unwrap();
        for _ in 0..20 {
            qy += 10 * USDC;
            let p = price_yes_wad(qy, 0, B).unwrap();
            assert!(p > last);
            last = p;
        }
    }

    #[test]
    fn buying_costs_between_price_and_one() {
        // Each share pays at most 1 unit, so a purchase can never cost more
        // than the shares bought, nor less than the starting price.
        let mut rng = Rng(99);
        for _ in 0..300 {
            let qy = rng.below(5 * B);
            let qn = rng.below(5 * B);
            let n = 1 + rng.below(50 * USDC);
            let cost = buy_cost(qy, qn, B, Side::Yes, n).unwrap();
            let p0 = wad_to_f64(price_yes_wad(qy, qn, B).unwrap());
            assert!(cost <= n + 1, "cost {cost} > shares {n}");
            assert!(cost as f64 >= p0 * n as f64 - 1.0);
        }
    }

    #[test]
    fn round_trip_never_makes_money() {
        let mut rng = Rng(1234);
        for _ in 0..500 {
            let qy = rng.below(5 * B);
            let qn = rng.below(5 * B);
            let n = 1 + rng.below(100 * USDC);
            let side = if rng.below(2) == 0 {
                Side::Yes
            } else {
                Side::No
            };
            let paid = buy_cost(qy, qn, B, side, n).unwrap();
            let (ny, nn) = shift(qy, qn, side, n, true).unwrap();
            let got = sell_return(ny, nn, B, side, n).unwrap();
            assert!(got <= paid, "bought {n} for {paid}, sold for {got}");
        }
    }

    #[test]
    fn tiny_trades_are_never_free() {
        // Rounding up means even 1 share costs at least 1 base unit.
        assert!(buy_cost(0, 0, B, Side::Yes, 1).unwrap() >= 1);
        assert!(buy_cost(0, 0, 1_000_000_000_000, Side::No, 1).unwrap() >= 1);
    }

    #[test]
    fn cannot_sell_more_than_outstanding() {
        assert!(sell_return(10, 0, B, Side::Yes, 11).is_err());
        assert!(sell_return(0, 10, B, Side::No, 11).is_err());
    }

    /// Solvency: after any sequence of trades, the vault (subsidy + what
    /// traders paid - what they got back) covers the payout of every
    /// outcome, i.e. max(q_yes, q_no).
    #[test]
    fn vault_always_covers_payouts() {
        for seed in 1..=20 {
            let mut rng = Rng(seed * 7919);
            let b = USDC + rng.below(1_000 * USDC);
            let mut vault = lmsr_subsidy(b).unwrap() as u128;
            let (mut qy, mut qn) = (0u64, 0u64);
            for _ in 0..200 {
                let side = if rng.below(2) == 0 {
                    Side::Yes
                } else {
                    Side::No
                };
                let held = if side == Side::Yes { qy } else { qn };
                if rng.below(3) == 0 && held > 0 {
                    let n = 1 + rng.below(held);
                    vault -= sell_return(qy, qn, b, side, n).unwrap() as u128;
                    (qy, qn) = shift(qy, qn, side, n, false).unwrap();
                } else {
                    let n = 1 + rng.below(3 * b);
                    vault += buy_cost(qy, qn, b, side, n).unwrap() as u128;
                    (qy, qn) = shift(qy, qn, side, n, true).unwrap();
                }
                assert!(
                    vault >= qy.max(qn) as u128,
                    "insolvent: vault {vault} < payout"
                );
            }
        }
    }

    #[test]
    fn worst_case_loss_is_bounded_by_b_ln2() {
        // C(q) - max(q) = b * ln(1 + e^-|d|/b) <= b * ln 2.
        let mut rng = Rng(5);
        for _ in 0..300 {
            let qy = rng.below(100 * B);
            let qn = rng.below(100 * B);
            let c = cost_wad(qy, qn, B).unwrap();
            let max = qy.max(qn) as u128 * WAD;
            assert!(c >= max);
            assert!(c - max <= B as u128 * LN2_WAD + WAD / 1_000_000);
        }
    }

    #[test]
    fn extreme_inputs_do_not_panic() {
        let b_max = 1_000_000_000_000u64;
        for &(qy, qn) in &[
            (0, 0),
            (u64::MAX / 2, 0),
            (0, u64::MAX / 2),
            (u64::MAX, u64::MAX),
        ] {
            let _ = cost_wad(qy, qn, b_max);
            let _ = cost_wad(qy, qn, 1_000_000);
            let _ = price_yes_wad(qy, qn, 1);
            let _ = buy_cost(qy, qn, b_max, Side::Yes, u64::MAX);
        }
        // Price saturates towards 1 but stays a valid probability.
        let p = price_yes_wad(u64::MAX / 2, 0, 1_000_000).unwrap();
        assert!(p <= WAD);
    }
}
