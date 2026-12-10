import * as anchor from "@anchor-lang/core";
import { TOKEN_PROGRAM_ID, getAccount } from "@solana/spl-token";
import { expect } from "chai";
import {
  BN,
  connection,
  createTestMarket,
  eventsOf,
  expectAnchorError,
  newUser,
  positionPda,
  program,
  setupProtocol,
  USDC,
  User,
  vaultPda,
} from "./helpers";

type Side = { yes: {} } | { no: {} };
const YES: Side = { yes: {} };
const NO: Side = { no: {} };
const WAD = 1e18;

/** Reference LMSR cost (floating point) used to sanity-check on-chain prices. */
function lmsrCost(qy: number, qn: number, b: number): number {
  const m = Math.max(qy, qn);
  return m + b * Math.log(1 + Math.exp(-Math.abs(qy - qn) / b));
}

describe("buy / sell", () => {
  let usdcMint: anchor.web3.PublicKey;
  let creator: User;
  let alice: User;
  let bob: User;
  let market: anchor.web3.PublicKey;
  const B = 100n * USDC;

  function accounts(m: anchor.web3.PublicKey, user: User, vault = vaultPda(m)) {
    return {
      trader: user.kp.publicKey,
      market: m,
      position: positionPda(m, user.kp.publicKey),
      vault,
      traderTokenAccount: user.ata,
      collateralMint: usdcMint,
      tokenProgram: TOKEN_PROGRAM_ID,
    };
  }

  function buy(
    user: User,
    side: Side,
    shares: bigint,
    maxCost: bigint,
    m = market,
    overrides: Record<string, anchor.web3.PublicKey> = {}
  ) {
    return program.methods
      .buy(side, new BN(shares.toString()), new BN(maxCost.toString()))
      .accountsPartial({ ...accounts(m, user), ...overrides })
      .signers([user.kp])
      .rpc();
  }

  function sell(
    user: User,
    side: Side,
    shares: bigint,
    minReturn: bigint,
    m = market,
    overrides: Record<string, anchor.web3.PublicKey> = {}
  ) {
    return program.methods
      .sell(side, new BN(shares.toString()), new BN(minReturn.toString()))
      .accountsPartial({ ...accounts(m, user), ...overrides })
      .signers([user.kp])
      .rpc();
  }

  const balance = async (ata: anchor.web3.PublicKey) =>
    (await getAccount(connection, ata)).amount;

  before(async () => {
    usdcMint = await setupProtocol();
    creator = await newUser(usdcMint, 10_000n);
    alice = await newUser(usdcMint, 1_000n);
    bob = await newUser(usdcMint, 1_000n);
    market = await createTestMarket(creator, usdcMint, { liquidityB: B });
  });

  it("buys Yes shares at the LMSR price", async () => {
    const shares = 50n * USDC;
    const vaultBefore = await balance(vaultPda(market));
    const aliceBefore = await balance(alice.ata);

    const sig = await buy(alice, YES, shares, 1_000n * USDC);

    const paid = aliceBefore - (await balance(alice.ata));
    expect((await balance(vaultPda(market))) - vaultBefore).to.equal(paid);

    // On-chain cost matches the floating-point LMSR within one base unit.
    const expected =
      lmsrCost(Number(shares), 0, Number(B)) - lmsrCost(0, 0, Number(B));
    expect(Math.abs(Number(paid) - expected)).to.be.lessThan(2);
    // A purchase costs less than the payout (shares) and more than price 0.5.
    expect(paid < shares).to.equal(true);
    expect(paid > shares / 2n).to.equal(true);

    const m = await program.account.market.fetch(market);
    expect(m.qYes.toString()).to.equal(shares.toString());
    const pos = await program.account.position.fetch(
      positionPda(market, alice.kp.publicKey)
    );
    expect(pos.yesShares.toString()).to.equal(shares.toString());
    expect(pos.noShares.toNumber()).to.equal(0);
    expect(pos.owner.toBase58()).to.equal(alice.kp.publicKey.toBase58());

    const trade = (await eventsOf(sig)).find((e) => e.name === "trade");
    expect(trade, "Trade event").to.not.equal(undefined);
    expect(trade!.data.isBuy).to.equal(true);
    expect(trade!.data.amount.toString()).to.equal(paid.toString());
    const before = Number(trade!.data.priceYesBefore.toString()) / WAD;
    const after = Number(trade!.data.priceYesAfter.toString()) / WAD;
    expect(before).to.equal(0.5);
    expect(after).to.be.greaterThan(0.5).and.lessThan(1);
  });

  it("buying No pushes the Yes price down", async () => {
    const sig = await buy(bob, NO, 80n * USDC, 1_000n * USDC);
    const trade = (await eventsOf(sig)).find((e) => e.name === "trade")!;
    const before = BigInt(trade.data.priceYesBefore.toString());
    const after = BigInt(trade.data.priceYesAfter.toString());
    expect(after < before).to.equal(true);
  });

  it("enforces the max cost (slippage protection)", async () => {
    const m = await program.account.market.fetch(market);
    const shares = 10n * USDC;
    // Exact cost from the same formula, minus one unit: must be refused.
    const qy = Number(m.qYes.toString());
    const qn = Number(m.qNo.toString());
    const approx = BigInt(
      Math.floor(
        lmsrCost(qy + Number(shares), qn, Number(B)) -
          lmsrCost(qy, qn, Number(B))
      )
    );
    await expectAnchorError(
      () => buy(alice, YES, shares, approx - 10n),
      "SlippageExceeded"
    );
  });

  it("sells shares back for less than (or equal to) their purchase price", async () => {
    const shares = 20n * USDC;
    const t0 = await balance(alice.ata);
    await buy(alice, NO, shares, 1_000n * USDC);
    const t1 = await balance(alice.ata);
    await sell(alice, NO, shares, 0n);
    const t2 = await balance(alice.ata);

    const paid = t0 - t1;
    const received = t2 - t1;
    expect(received > 0n).to.equal(true);
    expect(received <= paid, `paid ${paid}, received ${received}`).to.equal(
      true
    );

    const pos = await program.account.position.fetch(
      positionPda(market, alice.kp.publicKey)
    );
    expect(pos.noShares.toNumber()).to.equal(0);
  });

  it("enforces the min return on sells", async () => {
    await expectAnchorError(
      () => sell(alice, YES, 1n * USDC, 1n * USDC + 1n),
      "SlippageExceeded"
    );
  });

  it("cannot sell more shares than held", async () => {
    const pos = await program.account.position.fetch(
      positionPda(market, alice.kp.publicKey)
    );
    await expectAnchorError(
      () => sell(alice, YES, BigInt(pos.yesShares.toString()) + 1n, 0n),
      "InsufficientShares"
    );
    await expectAnchorError(() => sell(bob, YES, 1n, 0n), "InsufficientShares");
  });

  it("rejects zero-share trades", async () => {
    await expectAnchorError(() => buy(alice, YES, 0n, 1n), "ZeroShares");
    await expectAnchorError(() => sell(alice, YES, 0n, 0n), "ZeroShares");
  });

  it("cannot sell from someone else's position", async () => {
    // Bob signs but points at Alice's position: the PDA seeds do not match.
    await expectAnchorError(
      () =>
        sell(bob, YES, 1n * USDC, 0n, market, {
          position: positionPda(market, alice.kp.publicKey),
        }),
      "ConstraintSeeds"
    );
  });

  it("cannot drain another market's vault", async () => {
    const other = await createTestMarket(creator, usdcMint);
    await expectAnchorError(
      () =>
        sell(alice, YES, 1n * USDC, 0n, market, {
          vault: vaultPda(other),
        }),
      "ConstraintHasOne"
    );
  });

  it("refuses trades after the market end time", async () => {
    const shortMarket = await createTestMarket(creator, usdcMint, {
      endTs: Math.floor(Date.now() / 1000) + 3,
    });
    await buy(alice, YES, 1n * USDC, 1_000n * USDC, shortMarket);
    await new Promise((r) => setTimeout(r, 6_000));
    await expectAnchorError(
      () => buy(alice, YES, 1n * USDC, 1_000n * USDC, shortMarket),
      "TradingClosed"
    );
    await expectAnchorError(
      () => sell(alice, YES, 1n * USDC, 0n, shortMarket),
      "TradingClosed"
    );
  });

  it("keeps the vault solvent after many trades", async () => {
    const m0 = await createTestMarket(creator, usdcMint, {
      liquidityB: 10n * USDC,
    });
    const users = [alice, bob];
    const sides = [YES, NO];
    for (let i = 0; i < 12; i++) {
      const u = users[i % 2];
      const side = sides[(i * 7) % 3 === 0 ? 1 : 0];
      await buy(u, side, BigInt(1 + ((i * 37) % 25)) * USDC, 1_000n * USDC, m0);
      if (i % 4 === 3) {
        const pos = await program.account.position.fetch(
          positionPda(m0, u.kp.publicKey)
        );
        const held = BigInt(pos.yesShares.toString());
        if (held > 0n) await sell(u, YES, held / 2n || 1n, 0n, m0);
      }
    }
    const m = await program.account.market.fetch(m0);
    const vault = await balance(vaultPda(m0));
    const maxPayout = BigInt(
      Math.max(Number(m.qYes.toString()), Number(m.qNo.toString()))
    );
    expect(vault >= maxPayout, `vault ${vault} < payout ${maxPayout}`).to.equal(
      true
    );
  });

  it("stays well within the compute budget", async () => {
    const sig = await buy(alice, YES, 5n * USDC, 1_000n * USDC);
    let tx: anchor.web3.VersionedTransactionResponse | null = null;
    for (let i = 0; i < 30 && !tx; i++) {
      tx = await connection.getTransaction(sig, {
        commitment: "confirmed",
        maxSupportedTransactionVersion: 0,
      });
      if (!tx) await new Promise((r) => setTimeout(r, 200));
    }
    const cu = tx!.meta!.computeUnitsConsumed!;
    console.log(`      buy consumed ${cu} compute units`);
    expect(cu).to.be.lessThan(150_000);
  });
});
