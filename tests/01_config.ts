import { expect } from "chai";
import { admin, configPda, program, setupProtocol } from "./helpers";

describe("initialize_config", () => {
  it("creates the global config", async () => {
    const usdcMint = await setupProtocol();

    const config = await program.account.config.fetch(configPda);
    expect(config.admin.toBase58()).to.equal(admin.publicKey.toBase58());
    expect(config.collateralMint.toBase58()).to.equal(usdcMint.toBase58());
    expect(config.marketCount.toNumber()).to.equal(0);
  });

  it("cannot be initialized twice", async () => {
    const usdcMint = await setupProtocol();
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
