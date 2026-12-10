import * as anchor from "@anchor-lang/core";
import {
  TOKEN_PROGRAM_ID,
  createMint,
  getAccount,
  getOrCreateAssociatedTokenAccount,
} from "@solana/spl-token";
import { expect } from "chai";
import {
  admin,
  BN,
  configPda,
  connection,
  eventsOf,
  expectAnchorError,
  expectedSubsidy,
  Keypair,
  marketPda,
  newUser,
  program,
  setupProtocol,
  USDC,
  vaultPda,
} from "./helpers";

type Source =
  | { resolver: { resolver: anchor.web3.PublicKey } }
  | { pyth: { feedId: number[]; strike: anchor.BN } };

describe("create_market", () => {
  let usdcMint: anchor.web3.PublicKey;
  let creator: { kp: anchor.web3.Keypair; ata: anchor.web3.PublicKey };

  const now = () => Math.floor(Date.now() / 1000);
  const resolverSource = (): Source => ({
    resolver: { resolver: Keypair.generate().publicKey },
  });

  async function nextMarketId(): Promise<number> {
    return (
      await program.account.config.fetch(configPda)
    ).marketCount.toNumber();
  }

  async function createMarket(
    overrides: Partial<{
      question: string;
      endTs: number;
      liquidityB: bigint;
      source: Source;
      mint: anchor.web3.PublicKey;
      creatorAta: anchor.web3.PublicKey;
      signer: { kp: anchor.web3.Keypair; ata: anchor.web3.PublicKey };
    }> = {}
  ) {
    const who = overrides.signer ?? creator;
    const id = await nextMarketId();
    const market = marketPda(id);
    const sig = await program.methods
      .createMarket({
        question:
          overrides.question ?? "Le BTC dépassera-t-il 150k$ le 31/03 ?",
        endTs: new BN(overrides.endTs ?? now() + 3600),
        liquidityB: new BN((overrides.liquidityB ?? 100n * USDC).toString()),
        resolutionSource: overrides.source ?? resolverSource(),
      })
      .accountsPartial({
        creator: who.kp.publicKey,
        config: configPda,
        market,
        vault: vaultPda(market),
        creatorTokenAccount: overrides.creatorAta ?? who.ata,
        collateralMint: overrides.mint ?? usdcMint,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([who.kp])
      .rpc();
    return { id, market, sig };
  }

  before(async () => {
    usdcMint = await setupProtocol();
    creator = await newUser(usdcMint, 1_000n);
  });

  it("creates a market and funds the LMSR subsidy", async () => {
    const b = 100n * USDC;
    const endTs = now() + 3600;
    const source = resolverSource();
    const before = await getAccount(connection, creator.ata);

    const { id, market, sig } = await createMarket({
      liquidityB: b,
      endTs,
      source,
    });

    const m = await program.account.market.fetch(market);
    expect(m.id.toNumber()).to.equal(id);
    expect(m.creator.toBase58()).to.equal(creator.kp.publicKey.toBase58());
    expect(m.question).to.equal("Le BTC dépassera-t-il 150k$ le 31/03 ?");
    expect(m.endTs.toNumber()).to.equal(endTs);
    expect(m.liquidityB.toString()).to.equal(b.toString());
    expect(m.subsidy.toString()).to.equal(expectedSubsidy(b).toString());
    expect(m.qYes.toNumber()).to.equal(0);
    expect(m.qNo.toNumber()).to.equal(0);
    expect(m.status).to.deep.equal({ open: {} });
    expect(m.outcome).to.equal(null);
    expect(m.vault.toBase58()).to.equal(vaultPda(market).toBase58());
    expect((m.resolutionSource as any).resolver.resolver.toBase58()).to.equal(
      (source as any).resolver.resolver.toBase58()
    );

    // Subsidy moved from the creator to the market vault.
    const vault = await getAccount(connection, vaultPda(market));
    const after = await getAccount(connection, creator.ata);
    expect(vault.amount).to.equal(expectedSubsidy(b));
    expect(vault.owner.toBase58()).to.equal(market.toBase58());
    expect(before.amount - after.amount).to.equal(expectedSubsidy(b));

    // Config counter incremented.
    expect(await nextMarketId()).to.equal(id + 1);

    // MarketCreated event emitted.
    const events = await eventsOf(sig);
    const created = events.find((e) => e.name === "marketCreated");
    expect(created, "MarketCreated event").to.not.equal(undefined);
    expect(created!.data.market.toBase58()).to.equal(market.toBase58());
    expect(created!.data.subsidy.toString()).to.equal(
      expectedSubsidy(b).toString()
    );
  });

  it("accepts a Pyth resolution source and gives each market its own PDA", async () => {
    const feedId = Array.from({ length: 32 }, (_, i) => i + 1);
    const a = await createMarket({
      source: { pyth: { feedId, strike: new BN(150_000) } },
    });
    const b = await createMarket();
    expect(b.id).to.equal(a.id + 1);
    expect(a.market.toBase58()).to.not.equal(b.market.toBase58());

    const m = await program.account.market.fetch(a.market);
    expect((m.resolutionSource as any).pyth.feedId).to.deep.equal(feedId);
  });

  it("trims the question", async () => {
    const { market } = await createMarket({
      question: "   Pluie à Nice demain ?  ",
    });
    expect((await program.account.market.fetch(market)).question).to.equal(
      "Pluie à Nice demain ?"
    );
  });

  it("rejects an empty question", async () => {
    await expectAnchorError(
      () => createMarket({ question: "   " }),
      "EmptyQuestion"
    );
  });

  it("rejects a question longer than 200 bytes", async () => {
    await expectAnchorError(
      () => createMarket({ question: "x".repeat(201) }),
      "QuestionTooLong"
    );
  });

  it("rejects an end time in the past", async () => {
    await expectAnchorError(
      () => createMarket({ endTs: now() - 60 }),
      "EndTimeInPast"
    );
  });

  it("rejects a liquidity parameter out of range", async () => {
    await expectAnchorError(
      () => createMarket({ liquidityB: USDC - 1n }),
      "InvalidLiquidity"
    );
    await expectAnchorError(
      () => createMarket({ liquidityB: 1_000_000n * USDC + 1n }),
      "InvalidLiquidity"
    );
  });

  it("rejects an invalid resolution source", async () => {
    await expectAnchorError(
      () =>
        createMarket({
          source: { resolver: { resolver: anchor.web3.PublicKey.default } },
        }),
      "InvalidResolutionSource"
    );
    await expectAnchorError(
      () =>
        createMarket({
          source: {
            pyth: { feedId: new Array(32).fill(0), strike: new BN(1) },
          },
        }),
      "InvalidResolutionSource"
    );
  });

  it("rejects a collateral mint other than the configured one", async () => {
    const fakeMint = await createMint(
      connection,
      admin.payer,
      admin.publicKey,
      null,
      6
    );
    const fakeAta = await getOrCreateAssociatedTokenAccount(
      connection,
      admin.payer,
      fakeMint,
      creator.kp.publicKey
    );
    await expectAnchorError(
      () => createMarket({ mint: fakeMint, creatorAta: fakeAta.address }),
      "InvalidCollateralMint"
    );
  });

  it("fails when the creator cannot fund the subsidy", async () => {
    const poor = await newUser(usdcMint, 1n); // 1 USDC < 69.3 USDC subsidy
    const id = await nextMarketId();
    await expectAnchorError(
      () => createMarket({ signer: poor }),
      "insufficient funds"
    );
    expect(await nextMarketId()).to.equal(id); // nothing created
  });
});
