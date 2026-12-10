use anchor_lang::prelude::*;
use anchor_spl::token_interface::{
    transfer_checked, Mint, TokenAccount, TokenInterface, TransferChecked,
};

use crate::{
    constants::*,
    error::OddsError,
    math::{buy_cost, price_yes_wad, sell_return},
    state::{Market, MarketStatus, Position, Side, Trade},
};

/// Accounts shared by `buy` and `sell`.
#[derive(Accounts)]
pub struct TradeShares<'info> {
    #[account(mut)]
    pub trader: Signer<'info>,

    #[account(
        mut,
        seeds = [MARKET_SEED, market.id.to_le_bytes().as_ref()],
        bump = market.bump,
        has_one = vault,
        has_one = collateral_mint @ OddsError::InvalidCollateralMint,
    )]
    pub market: Account<'info, Market>,

    #[account(
        init_if_needed,
        payer = trader,
        space = 8 + Position::INIT_SPACE,
        seeds = [POSITION_SEED, market.key().as_ref(), trader.key().as_ref()],
        bump
    )]
    pub position: Account<'info, Position>,

    #[account(mut)]
    pub vault: InterfaceAccount<'info, TokenAccount>,

    #[account(
        mut,
        token::mint = collateral_mint,
        token::authority = trader,
        token::token_program = token_program,
    )]
    pub trader_token_account: InterfaceAccount<'info, TokenAccount>,

    #[account(mint::token_program = token_program)]
    pub collateral_mint: InterfaceAccount<'info, Mint>,

    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

impl<'info> TradeShares<'info> {
    fn check_open(&self, shares: u64) -> Result<i64> {
        require!(shares > 0, OddsError::ZeroShares);
        require!(
            self.market.status == MarketStatus::Open,
            OddsError::MarketNotOpen
        );
        let now = Clock::get()?.unix_timestamp;
        require!(now < self.market.end_ts, OddsError::TradingClosed);
        Ok(now)
    }

    fn init_position(&mut self, bump: u8) {
        if self.position.owner == Pubkey::default() {
            self.position.market = self.market.key();
            self.position.owner = self.trader.key();
            self.position.bump = bump;
        }
    }

    fn emit_trade(
        &self,
        side: Side,
        is_buy: bool,
        shares: u64,
        amount: u64,
        price_yes_before: u128,
        now: i64,
    ) -> Result<()> {
        let m = &self.market;
        emit!(Trade {
            market: m.key(),
            trader: self.trader.key(),
            side,
            is_buy,
            shares,
            amount,
            price_yes_before,
            price_yes_after: price_yes_wad(m.q_yes, m.q_no, m.liquidity_b)?,
            q_yes: m.q_yes,
            q_no: m.q_no,
            timestamp: now,
        });
        Ok(())
    }
}

/// Buys `shares` of `side`, paying at most `max_cost` collateral.
pub fn handle_buy(ctx: Context<TradeShares>, side: Side, shares: u64, max_cost: u64) -> Result<()> {
    let now = ctx.accounts.check_open(shares)?;
    ctx.accounts.init_position(ctx.bumps.position);

    let m = &ctx.accounts.market;
    let price_before = price_yes_wad(m.q_yes, m.q_no, m.liquidity_b)?;
    let cost = buy_cost(m.q_yes, m.q_no, m.liquidity_b, side, shares)?;
    require!(cost <= max_cost, OddsError::SlippageExceeded);

    transfer_checked(
        CpiContext::new(
            ctx.accounts.token_program.key(),
            TransferChecked {
                from: ctx.accounts.trader_token_account.to_account_info(),
                mint: ctx.accounts.collateral_mint.to_account_info(),
                to: ctx.accounts.vault.to_account_info(),
                authority: ctx.accounts.trader.to_account_info(),
            },
        ),
        cost,
        ctx.accounts.collateral_mint.decimals,
    )?;

    let q = ctx.accounts.market.shares_mut(side);
    *q = q.checked_add(shares).ok_or(OddsError::MathOverflow)?;
    let held = ctx.accounts.position.shares_mut(side);
    *held = held.checked_add(shares).ok_or(OddsError::MathOverflow)?;

    ctx.accounts
        .emit_trade(side, true, shares, cost, price_before, now)
}

/// Sells `shares` of `side` back to the AMM, receiving at least `min_return`.
pub fn handle_sell(
    ctx: Context<TradeShares>,
    side: Side,
    shares: u64,
    min_return: u64,
) -> Result<()> {
    let now = ctx.accounts.check_open(shares)?;
    ctx.accounts.init_position(ctx.bumps.position);
    require!(
        ctx.accounts.position.shares(side) >= shares,
        OddsError::InsufficientShares
    );

    let m = &ctx.accounts.market;
    let price_before = price_yes_wad(m.q_yes, m.q_no, m.liquidity_b)?;
    let proceeds = sell_return(m.q_yes, m.q_no, m.liquidity_b, side, shares)?;
    require!(proceeds >= min_return, OddsError::SlippageExceeded);

    // Update state before moving funds (checks-effects-interactions).
    let q = ctx.accounts.market.shares_mut(side);
    *q = q.checked_sub(shares).ok_or(OddsError::MathOverflow)?;
    let held = ctx.accounts.position.shares_mut(side);
    *held = held.checked_sub(shares).ok_or(OddsError::MathOverflow)?;

    if proceeds > 0 {
        let id = ctx.accounts.market.id.to_le_bytes();
        let bump = [ctx.accounts.market.bump];
        let signer_seeds: &[&[&[u8]]] = &[&[MARKET_SEED, id.as_ref(), &bump]];
        transfer_checked(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                TransferChecked {
                    from: ctx.accounts.vault.to_account_info(),
                    mint: ctx.accounts.collateral_mint.to_account_info(),
                    to: ctx.accounts.trader_token_account.to_account_info(),
                    authority: ctx.accounts.market.to_account_info(),
                },
                signer_seeds,
            ),
            proceeds,
            ctx.accounts.collateral_mint.decimals,
        )?;
    }

    ctx.accounts
        .emit_trade(side, false, shares, proceeds, price_before, now)
}
