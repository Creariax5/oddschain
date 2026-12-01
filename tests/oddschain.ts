import * as anchor from "@anchor-lang/core";
import { Program } from "@anchor-lang/core";
import { createMint } from "@solana/spl-token";
import { expect } from "chai";
import { Oddschain } from "../target/types/oddschain";

describe("oddschain", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  const program = anchor.workspace.oddschain as Program<Oddschain>;
  const admin = provider.wallet as anchor.Wallet;

  const [configPda] = anchor.web3.PublicKey.findProgramAddressSync(
    [Buffer.from("config")],
    program.programId
  );

  let usdcMint: anchor.web3.PublicKey;

  before(async () => {
    // Local stand-in for USDC (6 decimals).
    usdcMint = await createMint(
      provider.connection,
      admin.payer,
      admin.publicKey,
      null,
      6
    );
  });

  describe("initialize_config", () => {
    it("creates the global config", async () => {
      await program.methods
        .initializeConfig()
        .accounts({ collateralMint: usdcMint })
        .rpc();

      const config = await program.account.config.fetch(configPda);
      expect(config.admin.toBase58()).to.equal(admin.publicKey.toBase58());
      expect(config.collateralMint.toBase58()).to.equal(usdcMint.toBase58());
      expect(config.marketCount.toNumber()).to.equal(0);
    });

    it("cannot be initialized twice", async () => {
      let failed = false;
      try {
        await program.methods
          .initializeConfig()
          .accounts({ collateralMint: usdcMint })
          .rpc();
      } catch {
        failed = true;
      }
      expect(failed).to.equal(true);
    });
  });
});
