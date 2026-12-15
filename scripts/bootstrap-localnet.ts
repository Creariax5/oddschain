/**
 * Prepares a fresh local validator for the web demo and writes the result
 * (mint, personas, faucet key) to the JSON file given as argument.
 *
 * LOCALNET ONLY: the persona and faucet secret keys are written in clear so
 * the browser can sign. Never use this against devnet or mainnet.
 */
import * as anchor from "@anchor-lang/core";
import { Program } from "@anchor-lang/core";
import {
  TOKEN_PROGRAM_ID,
  createMint,
  getOrCreateAssociatedTokenAccount,
  mintTo,
} from "@solana/spl-token";
import { writeFileSync } from "fs";
import { Oddschain } from "../target/types/oddschain";

const out = process.argv[2];
if (!out) throw new Error("usage: bootstrap-localnet.ts <output.json>");

const env = anchor.AnchorProvider.env();
if (!/127\.0\.0\.1|localhost/.test(env.connection.rpcEndpoint)) {
  throw new Error("bootstrap-localnet only runs against a local validator");
}
const connection = new anchor.web3.Connection(
  env.connection.rpcEndpoint,
  "confirmed"
);
const provider = new anchor.AnchorProvider(connection, env.wallet, {
  commitment: "confirmed",
});
anchor.setProvider(provider);
const program = anchor.workspace.oddschain as Program<Oddschain>;
const admin = provider.wallet as anchor.Wallet;
const USDC = 1_000_000;
const { PublicKey, Keypair, LAMPORTS_PER_SOL } = anchor.web3;

const pda = (...seeds: Buffer[]) =>
  PublicKey.findProgramAddressSync(seeds, program.programId)[0];

async function main() {
  while ((await connection.getSlot("confirmed")) < 5) {
    await new Promise((r) => setTimeout(r, 300));
  }

  const faucet = Keypair.generate();
  const usdc = await createMint(
    connection,
    admin.payer,
    faucet.publicKey,
    null,
    6
  );
  await program.methods
    .initializeConfig()
    .accounts({ collateralMint: usdc })
    .rpc();

  const names = ["Alice", "Bob", "Charlie"];
  const personas = [];
  for (const name of names) {
    const kp = Keypair.generate();
    await connection.confirmTransaction(
      await connection.requestAirdrop(kp.publicKey, 10 * LAMPORTS_PER_SOL),
      "confirmed"
    );
    const ata = await getOrCreateAssociatedTokenAccount(
      connection,
      admin.payer,
      usdc,
      kp.publicKey
    );
    await mintTo(
      connection,
      admin.payer,
      usdc,
      ata.address,
      faucet,
      1_000 * USDC
    );
    personas.push({ name, kp, ata: ata.address });
  }

  // A first market so the page is not empty, created by Charlie.
  const charlie = personas[2];
  const market = pda(Buffer.from("market"), Buffer.alloc(8));
  await program.methods
    .createMarket({
      question: "Le BTC dépassera-t-il 150k$ le 31/03 ?",
      endTs: new anchor.BN(Math.floor(Date.now() / 1000) + 7 * 24 * 3600),
      liquidityB: new anchor.BN(100 * USDC),
      resolutionSource: { resolver: { resolver: charlie.kp.publicKey } },
    })
    .accountsPartial({
      creator: charlie.kp.publicKey,
      config: pda(Buffer.from("config")),
      market,
      vault: pda(Buffer.from("vault"), market.toBuffer()),
      creatorTokenAccount: charlie.ata,
      collateralMint: usdc,
      tokenProgram: TOKEN_PROGRAM_ID,
    })
    .signers([charlie.kp])
    .rpc();

  writeFileSync(
    out,
    JSON.stringify(
      {
        warning: "LOCALNET ONLY - demo keys, never use elsewhere",
        rpc: connection.rpcEndpoint,
        programId: program.programId.toBase58(),
        usdcMint: usdc.toBase58(),
        faucetSecret: Array.from(faucet.secretKey),
        personas: personas.map((p) => ({
          name: p.name,
          secret: Array.from(p.kp.secretKey),
        })),
      },
      null,
      2
    )
  );
  console.log(
    `  ${names.join(", ")} : 10 SOL + 1000 USDC chacun · 1 marché créé`
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
