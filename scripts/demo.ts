/**
 * Scénario de démo OddsChain (validateur local).
 * Lancé par scripts/demo.sh : `pnpm demo`.
 */
import * as anchor from "@anchor-lang/core";
import { Program } from "@anchor-lang/core";
import {
  TOKEN_PROGRAM_ID,
  createMint,
  getAccount,
  getOrCreateAssociatedTokenAccount,
  mintTo,
} from "@solana/spl-token";
import { Oddschain } from "../target/types/oddschain";

const { BN } = anchor;
const { PublicKey, Keypair } = anchor.web3;
type PK = anchor.web3.PublicKey;
type Side = { yes: {} } | { no: {} };

const env = anchor.AnchorProvider.env();
const provider = new anchor.AnchorProvider(
  new anchor.web3.Connection(env.connection.rpcEndpoint, "confirmed"),
  env.wallet,
  { commitment: "confirmed", preflightCommitment: "confirmed" }
);
anchor.setProvider(provider);
const program = anchor.workspace.oddschain as Program<Oddschain>;
const connection = provider.connection;
const admin = provider.wallet as anchor.Wallet;

const USDC = 1_000_000;
const rpcUrl = connection.rpcEndpoint;

// ---------- affichage ----------
const C = {
  bold: (s: string) => `\x1b[1m${s}\x1b[0m`,
  dim: (s: string) => `\x1b[2m${s}\x1b[0m`,
  green: (s: string) => `\x1b[32m${s}\x1b[0m`,
  red: (s: string) => `\x1b[31m${s}\x1b[0m`,
  cyan: (s: string) => `\x1b[36m${s}\x1b[0m`,
  yellow: (s: string) => `\x1b[33m${s}\x1b[0m`,
};
const usd = (units: number | bigint) =>
  `${(Number(units) / USDC).toFixed(2)} USDC`;
const pct = (p: number) => `${(p * 100).toFixed(1)} %`;
const explorer = (sig: string) =>
  C.dim(
    `https://explorer.solana.com/tx/${sig}?cluster=custom&customUrl=${encodeURIComponent(
      rpcUrl
    )}`
  );
const pause = (ms = 600) => new Promise((r) => setTimeout(r, ms));
let step = 0;
const title = (s: string) =>
  console.log(`\n${C.bold(C.cyan(`${++step}. ${s}`))}`);

function bar(pYes: number): string {
  const width = 40;
  const n = Math.round(pYes * width);
  return `${C.green("█".repeat(n))}${C.red("█".repeat(width - n))}  Oui ${pct(
    pYes
  )} | Non ${pct(1 - pYes)}`;
}

// ---------- PDA ----------
const pda = (...seeds: Buffer[]) =>
  PublicKey.findProgramAddressSync(seeds, program.programId)[0];
const configPda = pda(Buffer.from("config"));
const u64le = (n: bigint) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(n);
  return b;
};
const marketPda = (id: bigint) => pda(Buffer.from("market"), u64le(id));
const vaultPda = (m: PK) => pda(Buffer.from("vault"), m.toBuffer());
const positionPda = (m: PK, o: PK) =>
  pda(Buffer.from("position"), m.toBuffer(), o.toBuffer());

// ---------- helpers ----------
type User = { name: string; kp: anchor.web3.Keypair; ata: PK };

async function newUser(name: string, mint: PK, usdc: number): Promise<User> {
  const kp = Keypair.generate();
  await connection.confirmTransaction(
    await connection.requestAirdrop(kp.publicKey, 2e9),
    "confirmed"
  );
  const ata = (
    await getOrCreateAssociatedTokenAccount(
      connection,
      admin.payer,
      mint,
      kp.publicKey
    )
  ).address;
  await mintTo(connection, admin.payer, mint, ata, admin.payer, usdc * USDC);
  return { name, kp, ata };
}

const balance = async (ata: PK) => (await getAccount(connection, ata)).amount;

async function priceYes(market: PK): Promise<number> {
  const m = await program.account.market.fetch(market);
  const b = Number(m.liquidityB.toString());
  const d = (Number(m.qNo.toString()) - Number(m.qYes.toString())) / b;
  return 1 / (1 + Math.exp(d));
}

async function trade(
  kind: "buy" | "sell",
  user: User,
  market: PK,
  side: Side,
  shares: number,
  limit: number
): Promise<{ sig: string; amount: bigint }> {
  const before = await balance(user.ata);
  const sig = await program.methods[kind](
    side,
    new BN(shares * USDC),
    new BN(limit)
  )
    .accountsPartial({
      trader: user.kp.publicKey,
      market,
      position: positionPda(market, user.kp.publicKey),
      vault: vaultPda(market),
      traderTokenAccount: user.ata,
      collateralMint: (
        await program.account.market.fetch(market)
      ).collateralMint,
      tokenProgram: TOKEN_PROGRAM_ID,
    })
    .signers([user.kp])
    .rpc({ commitment: "confirmed" });
  const after = await balance(user.ata);
  return { sig, amount: before > after ? before - after : after - before };
}

async function main() {
  console.log(
    C.bold("\n════════ OddsChain : démo sur validateur local ════════")
  );
  console.log(
    C.dim(`RPC ${rpcUrl} · programme ${program.programId.toBase58()}`)
  );

  // Laisse le validateur fraîchement démarré produire quelques slots.
  while ((await connection.getSlot("confirmed")) < 5) await pause(300);

  // 1. Protocole
  title("Mise en place du protocole");
  const usdc = await createMint(
    connection,
    admin.payer,
    admin.publicKey,
    null,
    6
  );
  await program.methods
    .initializeConfig()
    .accounts({ collateralMint: usdc })
    .rpc({ commitment: "confirmed" });
  console.log(`  USDC de test : ${usdc.toBase58()}`);
  console.log(
    `  Config globale créée (admin = ${admin.publicKey
      .toBase58()
      .slice(0, 8)}…)`
  );

  const creator = await newUser("Charlie (créateur)", usdc, 1_000);
  const alice = await newUser("Alice", usdc, 500);
  const bob = await newUser("Bob", usdc, 500);
  console.log(
    `  Utilisateurs : Charlie 1000 USDC, Alice 500 USDC, Bob 500 USDC`
  );
  await pause();

  // 2. Création de marché
  title("Charlie crée un marché");
  const question = "Le BTC dépassera-t-il 150k$ le 31/03 ?";
  const b = 100 * USDC;
  const market = marketPda(0n);
  const creatorBefore = await balance(creator.ata);
  const sigCreate = await program.methods
    .createMarket({
      question,
      endTs: new BN(Math.floor(Date.now() / 1000) + 7 * 24 * 3600),
      liquidityB: new BN(b),
      resolutionSource: { resolver: { resolver: creator.kp.publicKey } },
    })
    .accountsPartial({
      creator: creator.kp.publicKey,
      config: configPda,
      market,
      vault: vaultPda(market),
      creatorTokenAccount: creator.ata,
      collateralMint: usdc,
      tokenProgram: TOKEN_PROGRAM_ID,
    })
    .signers([creator.kp])
    .rpc({ commitment: "confirmed" });
  const subsidy = creatorBefore - (await balance(creator.ata));
  console.log(`  « ${C.bold(question)} »`);
  console.log(
    `  Liquidité b = ${usd(b)} → subvention déposée b·ln 2 = ${C.yellow(
      usd(subsidy)
    )}`
  );
  console.log(
    `  (perte maximale possible du market maker : le vault pourra toujours payer)`
  );
  console.log(`  ${explorer(sigCreate)}`);
  console.log(`  ${bar(await priceYes(market))}`);
  await pause();

  // 3. Trades
  title("Alice croit au Oui et achète 60 parts « Oui »");
  let t = await trade("buy", alice, market, { yes: {} }, 60, 1_000 * USDC);
  console.log(
    `  Coût : ${C.yellow(usd(t.amount))} (chaque part paiera 1 USDC si « Oui »)`
  );
  console.log(`  ${bar(await priceYes(market))}`);
  console.log(`  ${explorer(t.sig)}`);
  await pause();

  title("Bob n'y croit pas et achète 100 parts « Non »");
  t = await trade("buy", bob, market, { no: {} }, 100, 1_000 * USDC);
  console.log(`  Coût : ${C.yellow(usd(t.amount))}`);
  console.log(`  ${bar(await priceYes(market))}`);
  await pause();

  title("Alice renforce : 40 parts « Oui » de plus");
  t = await trade("buy", alice, market, { yes: {} }, 40, 1_000 * USDC);
  console.log(`  Coût : ${C.yellow(usd(t.amount))}`);
  console.log(`  ${bar(await priceYes(market))}`);
  await pause();

  title("Bob prend ses pertes : il revend 50 parts « Non »");
  t = await trade("sell", bob, market, { no: {} }, 50, 0);
  console.log(`  Reçu : ${C.yellow(usd(t.amount))}`);
  console.log(`  ${bar(await priceYes(market))}`);
  await pause();

  // 4. Protections
  title("Protections du protocole");
  const attempts: [string, () => Promise<unknown>][] = [
    [
      "Achat avec un plafond de prix trop bas (slippage)",
      () => trade("buy", alice, market, { yes: {} }, 10, 1 * USDC),
    ],
    [
      "Revendre plus de parts que détenues",
      () => trade("sell", bob, market, { no: {} }, 1_000, 0),
    ],
  ];
  for (const [label, fn] of attempts) {
    try {
      await fn();
      console.log(`  ${C.red("✗")} ${label} : accepté (inattendu)`);
    } catch (e: any) {
      const code = e?.error?.errorCode?.code ?? "refusé";
      console.log(`  ${C.green("✓")} ${label} → refusé (${code})`);
    }
  }
  await pause();

  // 5. Bilan
  title("Bilan du marché");
  const m = await program.account.market.fetch(market);
  const vault = await balance(vaultPda(market));
  const qYes = Number(m.qYes.toString());
  const qNo = Number(m.qNo.toString());
  for (const u of [alice, bob]) {
    const p = await program.account.position.fetch(
      positionPda(market, u.kp.publicKey)
    );
    console.log(
      `  ${u.name.padEnd(6)} : ${(Number(p.yesShares) / USDC).toFixed(
        0
      )} Oui, ` +
        `${(Number(p.noShares) / USDC).toFixed(0)} Non · solde ${usd(
          await balance(u.ata)
        )}`
    );
  }
  console.log(
    `  Parts en circulation : ${qYes / USDC} Oui / ${qNo / USDC} Non`
  );
  console.log(`  Vault : ${C.bold(usd(vault))}`);
  console.log(
    `  Si « Oui » gagne : ${usd(qYes)} à payer · si « Non » gagne : ${usd(
      qNo
    )} à payer`
  );
  const solvent = vault >= BigInt(Math.max(qYes, qNo));
  console.log(
    `  Solvabilité : ${
      solvent
        ? C.green("✓ le vault couvre les deux issues")
        : C.red("✗ insolvable")
    }`
  );
  console.log(`  ${bar(await priceYes(market))}`);
  console.log(
    C.dim(
      "\nÉtapes suivantes (hors projet) : résolution par oracle Pyth, claim des gains, interface web."
    )
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
