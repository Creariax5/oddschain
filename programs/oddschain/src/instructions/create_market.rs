use anchor_lang::prelude::*;
use anchor_spl::token_interface::{
    transfer_checked, Mint, TokenAccount, TokenInterface, TransferChecked,
};

use crate::{
    constants::*,
    error::OddsError,
    math::lmsr_subsidy,
    state::{Config, Market, MarketCreated, MarketStatus, ResolutionSource},
};

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct CreateMarketArgs {
    pub question: String,
    pub end_ts: i64,
    pub liquidity_b: u64,
    pub resolution_source: ResolutionSource,
}

#[derive(Accounts)]
pub struct CreateMarket<'info> {
    #[account(mut)]
    pub creator: Signer<'info>,

    #[account(
        mut,
        seeds = [CONFIG_SEED],
        bump = config.bump,
        has_one = collateral_mint @ OddsError::InvalidCollateralMint,
    )]
    pub config: Account<'info, Config>,

    #[account(
        init,
        payer = creator,
        space = 8 + Market::INIT_SPACE,
        seeds = [MARKET_SEED, config.market_count.to_le_bytes().as_ref()],
        bump
    )]
    pub market: Account<'info, Market>,

    #[account(
        init,
        payer = creator,
        seeds = [VAULT_SEED, market.key().as_ref()],
        bump,
        token::mint = collateral_mint,
        token::authority = market,
        token::token_program = token_program,
    )]
    pub vault: InterfaceAccount<'info, TokenAccount>,

    #[account(
        mut,
        token::mint = collateral_mint,
        token::authority = creator,
        token::token_program = token_program,
    )]
    pub creator_token_account: InterfaceAccount<'info, TokenAccount>,

    #[account(mint::token_program = token_program)]
    pub collateral_mint: InterfaceAccount<'info, Mint>,

    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

pub fn handle_create_market(ctx: Context<CreateMarket>, args: CreateMarketArgs) -> Result<()> {
    let question = args.question.trim().to_string();
    require!(!question.is_empty(), OddsError::EmptyQuestion);
    require!(
        question.len() <= MAX_QUESTION_LEN,
        OddsError::QuestionTooLong
    );

    let now = Clock::get()?.unix_timestamp;
    require!(args.end_ts > now, OddsError::EndTimeInPast);

    require!(
        (MIN_LIQUIDITY_B..=MAX_LIQUIDITY_B).contains(&args.liquidity_b),
        OddsError::InvalidLiquidity
    );

    match &args.resolution_source {
        ResolutionSource::Pyth { feed_id, .. } => {
            require!(*feed_id != [0u8; 32], OddsError::InvalidResolutionSource)
        }
        ResolutionSource::Resolver { resolver } => {
            require!(
                *resolver != Pubkey::default(),
                OddsError::InvalidResolutionSource
            )
        }
    }

    // The creator funds the AMM's worst-case loss so every winning share
    // can always be paid out.
    let subsidy = lmsr_subsidy(args.liquidity_b)?;
    transfer_checked(
        CpiContext::new(
            ctx.accounts.token_program.key(),
            TransferChecked {
                from: ctx.accounts.creator_token_account.to_account_info(),
                mint: ctx.accounts.collateral_mint.to_account_info(),
                to: ctx.accounts.vault.to_account_info(),
                authority: ctx.accounts.creator.to_account_info(),
            },
        ),
        subsidy,
        ctx.accounts.collateral_mint.decimals,
    )?;

    let config = &mut ctx.accounts.config;
    let id = config.market_count;
    config.market_count = id.checked_add(1).ok_or(OddsError::MathOverflow)?;

    let market = &mut ctx.accounts.market;
    market.id = id;
    market.creator = ctx.accounts.creator.key();
    market.question = question;
    market.end_ts = args.end_ts;
    market.resolution_source = args.resolution_source;
    market.collateral_mint = ctx.accounts.collateral_mint.key();
    market.vault = ctx.accounts.vault.key();
    market.liquidity_b = args.liquidity_b;
    market.subsidy = subsidy;
    market.q_yes = 0;
    market.q_no = 0;
    market.status = MarketStatus::Open;
    market.outcome = None;
    market.created_at = now;
    market.bump = ctx.bumps.market;
    market.vault_bump = ctx.bumps.vault;

    emit!(MarketCreated {
        market: market.key(),
        id,
        creator: market.creator,
        question: market.question.clone(),
        end_ts: market.end_ts,
        liquidity_b: market.liquidity_b,
        subsidy,
    });

    Ok(())
}
