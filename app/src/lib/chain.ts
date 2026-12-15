import * as anchor from "@anchor-lang/core";
import {
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createMintToInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import {
  Connection,
  Keypair,
  PublicKey,
  Transaction,
  VersionedTransaction,
} from "@solana/web3.js";
import idl from "../idl/oddschain.json";
import type { Oddschain } from "../idl/oddschain";
import { USDC } from "./format";

export type Localnet = {
  rpc: string;
  programId: string;
  usdcMint: string;
  faucetSecret: number[];
  personas: { name: string; secret: number[] }[];
};

export type Persona = { name: string; kp: Keypair; ata: PublicKey };

export type MarketView = {
  address: PublicKey;
  id: number;
  creator: PublicKey;
  question: string;
  endTs: number;
  createdAt: number;
  liquidityB: number;
  subsidy: number;
  qYes: number;
  qNo: number;
  open: boolean;
  vault: PublicKey;
};

export type TradeEvent = {
  signature: string;
  trader: string;
  side: "yes" | "no";
  isBuy: boolean;
  shares: number;
  amount: number;
  priceYesAfter: number;
  timestamp: number;
};

/** Minimal Anchor wallet backed by a local demo keypair. */
class KeypairWallet {
  constructor(readonly payer: Keypair) {}
  get publicKey() {
    return this.payer.publicKey;
  }
  async signTransaction<T extends Transaction | VersionedTransaction>(
    tx: T
  ): Promise<T> {
    if (tx instanceof VersionedTransaction) tx.sign([this.payer]);
    else tx.partialSign(this.payer);
    return tx;
  }
  async signAllTransactions<T extends Transaction | VersionedTransaction>(
    txs: T[]
  ) {
    return Promise.all(txs.map((t) => this.signTransaction(t)));
  }
}

export class Chain {
  readonly connection: Connection;
  readonly usdcMint: PublicKey;
  readonly personas: Persona[];
  private readonly faucet: Keypair;
  private readonly readProgram: anchor.Program<Oddschain>;

  constructor(cfg: Localnet) {
    this.connection = new Connection(cfg.rpc, "confirmed");
    this.usdcMint = new PublicKey(cfg.usdcMint);
    this.faucet = Keypair.fromSecretKey(Uint8Array.from(cfg.faucetSecret));
    this.personas = cfg.personas.map((p) => {
      const kp = Keypair.fromSecretKey(Uint8Array.from(p.secret));
      return {
        name: p.name,
        kp,
        ata: getAssociatedTokenAddressSync(this.usdcMint, kp.publicKey),
      };
    });
    this.readProgram = this.program(this.personas[0]);
  }

  get programId() {
    return this.readProgram.programId;
  }

  program(p: Persona): anchor.Program<Oddschain> {
    const provider = new anchor.AnchorProvider(
      this.connection,
      new KeypairWallet(p.kp),
      {
        commitment: "confirmed",
        preflightCommitment: "confirmed",
      }
    );
    return new anchor.Program<Oddschain>(idl as Oddschain, provider);
  }

  private pda(...seeds: Buffer[]) {
    return PublicKey.findProgramAddressSync(seeds, this.programId)[0];
  }
  configPda() {
    return this.pda(Buffer.from("config"));
  }
  marketPda(id: number) {
    const le = Buffer.alloc(8);
    le.writeBigUInt64LE(BigInt(id));
    return this.pda(Buffer.from("market"), le);
  }
  vaultPda(market: PublicKey) {
    return this.pda(Buffer.from("vault"), market.toBuffer());
  }
  positionPda(market: PublicKey, owner: PublicKey) {
    return this.pda(
      Buffer.from("position"),
      market.toBuffer(),
      owner.toBuffer()
    );
  }

  async markets(): Promise<MarketView[]> {
    const all = await this.readProgram.account.market.all();
    return all
      .map(({ publicKey, account: m }) => ({
        address: publicKey,
        id: m.id.toNumber(),
        creator: m.creator,
        question: m.question,
        endTs: m.endTs.toNumber(),
        createdAt: m.createdAt.toNumber(),
        liquidityB: Number(m.liquidityB.toString()),
        subsidy: Number(m.subsidy.toString()),
        qYes: Number(m.qYes.toString()),
        qNo: Number(m.qNo.toString()),
        open: "open" in m.status,
        vault: m.vault,
      }))
      .sort((a, b) => b.id - a.id);
  }

  async position(market: PublicKey, owner: PublicKey) {
    const p = await this.readProgram.account.position.fetchNullable(
      this.positionPda(market, owner)
    );
    return {
      yes: p ? Number(p.yesShares.toString()) : 0,
      no: p ? Number(p.noShares.toString()) : 0,
    };
  }

  async tokenBalance(account: PublicKey): Promise<number> {
    try {
      const b = await this.connection.getTokenAccountBalance(
        account,
        "confirmed"
      );
      return Number(b.value.amount);
    } catch {
      return 0;
    }
  }

  async solBalance(owner: PublicKey): Promise<number> {
    return (await this.connection.getBalance(owner, "confirmed")) / 1e9;
  }

  /** Trade history of a market, oldest first, decoded from the program logs. */
  async trades(market: PublicKey): Promise<TradeEvent[]> {
    const sigs = await this.connection.getSignaturesForAddress(
      market,
      { limit: 200 },
      "confirmed"
    );
    const ok = sigs.filter((s) => !s.err).map((s) => s.signature);
    if (ok.length === 0) return [];
    const txs = await this.connection.getTransactions(ok, {
      commitment: "confirmed",
      maxSupportedTransactionVersion: 0,
    });
    const parser = new anchor.EventParser(
      this.programId,
      this.readProgram.coder
    );
    const out: TradeEvent[] = [];
    txs.forEach((tx, i) => {
      for (const ev of parser.parseLogs(tx?.meta?.logMessages ?? [])) {
        if (ev.name !== "trade") continue;
        const d = ev.data as Record<string, any>;
        out.push({
          signature: ok[i],
          trader: d.trader.toBase58(),
          side: "yes" in d.side ? "yes" : "no",
          isBuy: d.isBuy,
          shares: Number(d.shares.toString()),
          amount: Number(d.amount.toString()),
          priceYesAfter: Number(d.priceYesAfter.toString()) / 1e18,
          timestamp: Number(d.timestamp.toString()),
        });
      }
    });
    return out.sort((a, b) => a.timestamp - b.timestamp);
  }

  async trade(
    p: Persona,
    market: MarketView,
    kind: "buy" | "sell",
    side: "yes" | "no",
    shareUnits: number,
    limitUnits: number
  ): Promise<string> {
    const program = this.program(p);
    const sideArg = side === "yes" ? { yes: {} } : { no: {} };
    return program.methods[kind](
      sideArg,
      new anchor.BN(shareUnits),
      new anchor.BN(Math.max(0, Math.floor(limitUnits)))
    )
      .accountsPartial({
        trader: p.kp.publicKey,
        market: market.address,
        position: this.positionPda(market.address, p.kp.publicKey),
        vault: market.vault,
        traderTokenAccount: p.ata,
        collateralMint: this.usdcMint,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .rpc();
  }

  async createMarket(
    p: Persona,
    question: string,
    endTs: number,
    liquidityUsdc: number
  ): Promise<string> {
    const program = this.program(p);
    const config = await program.account.config.fetch(this.configPda());
    const market = this.marketPda(config.marketCount.toNumber());
    return program.methods
      .createMarket({
        question,
        endTs: new anchor.BN(endTs),
        liquidityB: new anchor.BN(Math.round(liquidityUsdc * USDC)),
        resolutionSource: { resolver: { resolver: p.kp.publicKey } },
      })
      .accountsPartial({
        creator: p.kp.publicKey,
        config: this.configPda(),
        market,
        vault: this.vaultPda(market),
        creatorTokenAccount: p.ata,
        collateralMint: this.usdcMint,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .rpc();
  }

  /** Local faucet: mints test USDC to a persona (localnet only). */
  async faucetUsdc(p: Persona, amount: number): Promise<string> {
    const tx = new Transaction().add(
      createAssociatedTokenAccountIdempotentInstruction(
        p.kp.publicKey,
        p.ata,
        p.kp.publicKey,
        this.usdcMint
      ),
      createMintToInstruction(
        this.usdcMint,
        p.ata,
        this.faucet.publicKey,
        amount * USDC
      )
    );
    return this.connection
      .sendTransaction(tx, [p.kp, this.faucet], {
        preflightCommitment: "confirmed",
      })
      .then(async (sig) => {
        await this.connection.confirmTransaction(sig, "confirmed");
        return sig;
      });
  }

  explorerTx(sig: string) {
    return `https://explorer.solana.com/tx/${sig}?cluster=custom&customUrl=${encodeURIComponent(
      this.connection.rpcEndpoint
    )}`;
  }
}
