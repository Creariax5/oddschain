import * as anchor from "@anchor-lang/core";
import { Program } from "@anchor-lang/core";
import {
  TOKEN_PROGRAM_ID,
  createMint,
  getOrCreateAssociatedTokenAccount,
  mintTo,
} from "@solana/spl-token";
import { expect } from "chai";
import { Oddschain } from "../target/types/oddschain";

export const provider = anchor.AnchorProvider.env();
anchor.setProvider(provider);

export const program = anchor.workspace.oddschain as Program<Oddschain>;
export const admin = provider.wallet as anchor.Wallet;
export const connection = provider.connection;
export const { BN } = anchor;
export const { PublicKey, Keypair } = anchor.web3;

export const USDC = 1_000_000n; // 6 decimals
export const LN2_E9 = 693_147_181n;

export const configPda = PublicKey.findProgramAddressSync(
  [Buffer.from("config")],
  program.programId
)[0];

export function marketPda(id: number | bigint): anchor.web3.PublicKey {
  const idLe = Buffer.alloc(8);
  idLe.writeBigUInt64LE(BigInt(id));
  return PublicKey.findProgramAddressSync(
    [Buffer.from("market"), idLe],
    program.programId
  )[0];
}

export function vaultPda(market: anchor.web3.PublicKey): anchor.web3.PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("vault"), market.toBuffer()],
    program.programId
  )[0];
}

export function positionPda(
  market: anchor.web3.PublicKey,
  owner: anchor.web3.PublicKey
): anchor.web3.PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("position"), market.toBuffer(), owner.toBuffer()],
    program.programId
  )[0];
}

export type User = { kp: anchor.web3.Keypair; ata: anchor.web3.PublicKey };

/** Creates a market (resolved by a random resolver) and returns its PDA. */
export async function createTestMarket(
  creator: User,
  usdcMint: anchor.web3.PublicKey,
  opts: { liquidityB?: bigint; endTs?: number } = {}
): Promise<anchor.web3.PublicKey> {
  const id = (await program.account.config.fetch(configPda)).marketCount;
  const market = marketPda(BigInt(id.toString()));
  await program.methods
    .createMarket({
      question: "Test market",
      endTs: new BN(opts.endTs ?? Math.floor(Date.now() / 1000) + 3600),
      liquidityB: new BN((opts.liquidityB ?? 100n * USDC).toString()),
      resolutionSource: {
        resolver: { resolver: Keypair.generate().publicKey },
      },
    })
    .accountsPartial({
      creator: creator.kp.publicKey,
      config: configPda,
      market,
      vault: vaultPda(market),
      creatorTokenAccount: creator.ata,
      collateralMint: usdcMint,
      tokenProgram: TOKEN_PROGRAM_ID,
    })
    .signers([creator.kp])
    .rpc();
  return market;
}

/** ceil(b * ln 2), mirrors `math::lmsr_subsidy`. */
export function expectedSubsidy(b: bigint): bigint {
  return (b * LN2_E9 + 999_999_999n) / 1_000_000_000n;
}

let usdcMint: anchor.web3.PublicKey | undefined;

/** Creates the local USDC mint and the global config once per test run. */
export async function setupProtocol(): Promise<anchor.web3.PublicKey> {
  if (usdcMint) return usdcMint;
  usdcMint = await createMint(
    connection,
    admin.payer,
    admin.publicKey,
    null,
    6
  );
  await program.methods
    .initializeConfig()
    .accounts({ collateralMint: usdcMint })
    .rpc();
  return usdcMint;
}

/** Creates a funded user with a USDC token account. */
export async function newUser(
  mint: anchor.web3.PublicKey,
  usdcAmount = 1_000n
): Promise<{ kp: anchor.web3.Keypair; ata: anchor.web3.PublicKey }> {
  const kp = Keypair.generate();
  const sig = await connection.requestAirdrop(kp.publicKey, 2e9);
  await connection.confirmTransaction(sig, "confirmed");
  const ata = await getOrCreateAssociatedTokenAccount(
    connection,
    admin.payer,
    mint,
    kp.publicKey
  );
  if (usdcAmount > 0n) {
    await mintTo(
      connection,
      admin.payer,
      mint,
      ata.address,
      admin.payer,
      usdcAmount * USDC
    );
  }
  return { kp, ata: ata.address };
}

/** Asserts that `fn` fails with the given Anchor error code. */
export async function expectAnchorError(
  fn: () => Promise<unknown>,
  code: string
): Promise<void> {
  try {
    await fn();
  } catch (err: any) {
    const actual =
      err?.error?.errorCode?.code ??
      (err?.logs as string[] | undefined)?.find((l) => l.includes(code));
    expect(String(actual), `expected ${code}, got: ${err}`).to.include(code);
    return;
  }
  expect.fail(`expected error ${code}, but the transaction succeeded`);
}

/** Decodes the Anchor events emitted by a confirmed transaction. */
export async function eventsOf(signature: string) {
  let tx: anchor.web3.VersionedTransactionResponse | null = null;
  for (let i = 0; i < 30 && !tx; i++) {
    tx = await connection.getTransaction(signature, {
      commitment: "confirmed",
      maxSupportedTransactionVersion: 0,
    });
    if (!tx) await new Promise((r) => setTimeout(r, 200));
  }
  const parser = new anchor.EventParser(
    program.programId,
    new anchor.BorshCoder(program.idl)
  );
  return [...parser.parseLogs(tx?.meta?.logMessages ?? [])];
}
