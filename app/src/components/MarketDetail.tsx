import { useEffect, useMemo, useState } from "react";
import { Chain, MarketView, Persona, TradeEvent } from "../lib/chain";
import {
  pct,
  shares as fmtShares,
  short,
  timeLeft,
  USDC,
  usdc,
} from "../lib/format";
import { priceYes, quote, SideName } from "../lib/lmsr";
import { PriceChart } from "./PriceChart";

type Props = {
  chain: Chain;
  market: MarketView;
  persona: Persona;
  names: Map<string, string>;
  tick: number;
  onTraded: (sig: string, text: string) => void;
  onError: (e: unknown) => void;
};

export function MarketDetail({
  chain,
  market,
  persona,
  names,
  tick,
  onTraded,
  onError,
}: Props) {
  const [trades, setTrades] = useState<TradeEvent[]>([]);
  const [vault, setVault] = useState(0);
  const [position, setPosition] = useState({ yes: 0, no: 0 });

  useEffect(() => {
    chain
      .trades(market.address)
      .then(setTrades)
      .catch((e) => console.error("[oddschain] historique", e));
    chain.tokenBalance(market.vault).then(setVault);
  }, [chain, market.address, market.vault, tick]);

  useEffect(() => {
    chain.position(market.address, persona.kp.publicKey).then(setPosition);
  }, [chain, market.address, persona, tick]);

  const p = priceYes(market.qYes, market.qNo, market.liquidityB);
  const worstPayout = Math.max(market.qYes, market.qNo);
  const solvent = vault >= worstPayout;
  const closed = !market.open || market.endTs <= Date.now() / 1000;
  const nameOf = (k: string) => names.get(k) ?? short(k);

  return (
    <div className="detail">
      <div className="card hero">
        <div className="hero-top">
          <div>
            <h1>{market.question}</h1>
            <p className="muted small">
              Marché #{market.id} · créé par {nameOf(market.creator.toBase58())}{" "}
              ·{" "}
              {closed ? "trading fermé" : `fin dans ${timeLeft(market.endTs)}`}
            </p>
          </div>
          <div className="odds">
            <div className="odds-yes">
              <span>Oui</span>
              <b>{pct(p)}</b>
            </div>
            <div className="odds-no">
              <span>Non</span>
              <b>{pct(1 - p)}</b>
            </div>
          </div>
        </div>
        <div className="bigbar" aria-hidden>
          <span style={{ width: `${p * 100}%` }} />
        </div>
        <PriceChart createdAt={market.createdAt} trades={trades} current={p} />
      </div>

      <div className="grid2">
        <TradePanel
          chain={chain}
          market={market}
          persona={persona}
          position={position}
          closed={closed}
          onTraded={onTraded}
          onError={onError}
        />

        <div className="card">
          <h3>Le marché en chiffres</h3>
          <dl className="stats">
            <dt>Vault (collatéral)</dt>
            <dd>{usdc(vault)} USDC</dd>
            <dt>À payer au pire</dt>
            <dd>{usdc(worstPayout)} USDC</dd>
            <dt>Solvabilité</dt>
            <dd className={solvent ? "yes-text" : "no-text"}>
              {solvent ? "✓ couverte" : "✕ insuffisante"}
            </dd>
            <dt>Parts Oui / Non</dt>
            <dd>
              {fmtShares(market.qYes)} / {fmtShares(market.qNo)}
            </dd>
            <dt>Liquidité b</dt>
            <dd>{usdc(market.liquidityB)} USDC</dd>
            <dt>Subvention (b·ln 2)</dt>
            <dd>{usdc(market.subsidy)} USDC</dd>
          </dl>
          <p className="hint">
            Chaque part gagnante paie 1 USDC. Le vault contient toujours de quoi
            payer l'issue la plus coûteuse : la subvention couvre la perte
            maximale du LMSR.
          </p>
        </div>
      </div>

      <div className="card">
        <h3>Activité</h3>
        {trades.length === 0 ? (
          <p className="muted small">Aucun trade pour l'instant.</p>
        ) : (
          <table className="activity">
            <thead>
              <tr>
                <th>Heure</th>
                <th>Qui</th>
                <th>Action</th>
                <th className="num">Montant</th>
                <th className="num">Oui après</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {[...trades].reverse().map((t) => (
                <tr key={t.signature}>
                  <td className="muted">
                    {new Date(t.timestamp * 1000).toLocaleTimeString("fr-FR")}
                  </td>
                  <td>{nameOf(t.trader)}</td>
                  <td>
                    {t.isBuy ? "achète" : "revend"} {fmtShares(t.shares)}{" "}
                    <span className={t.side === "yes" ? "pill yes" : "pill no"}>
                      {t.side === "yes" ? "Oui" : "Non"}
                    </span>
                  </td>
                  <td className="num">
                    {t.isBuy ? "−" : "+"}
                    {usdc(t.amount)} $
                  </td>
                  <td className="num">{pct(t.priceYesAfter)}</td>
                  <td>
                    <a
                      href={chain.explorerTx(t.signature)}
                      target="_blank"
                      rel="noreferrer"
                      title="Voir dans Solana Explorer"
                    >
                      ↗
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

type TradeProps = {
  chain: Chain;
  market: MarketView;
  persona: Persona;
  position: { yes: number; no: number };
  closed: boolean;
  onTraded: (sig: string, text: string) => void;
  onError: (e: unknown) => void;
};

const SLIPPAGE = 0.01;

function TradePanel({
  chain,
  market,
  persona,
  position,
  closed,
  onTraded,
  onError,
}: TradeProps) {
  const [kind, setKind] = useState<"buy" | "sell">("buy");
  const [side, setSide] = useState<SideName>("yes");
  const [amount, setAmount] = useState(10);
  const [busy, setBusy] = useState(false);

  const shareUnits = Math.round(amount * USDC);
  const held = side === "yes" ? position.yes : position.no;
  const q = useMemo(
    () =>
      shareUnits > 0 &&
      (kind === "buy" || shareUnits <= Math.max(market.qYes, market.qNo))
        ? quote(
            market.qYes,
            market.qNo,
            market.liquidityB,
            side,
            shareUnits,
            kind
          )
        : null,
    [market, side, shareUnits, kind]
  );
  const tooMany = kind === "sell" && shareUnits > held;
  const avg = q && shareUnits ? q.amount / shareUnits : 0;
  const payout = shareUnits; // 1 USDC per winning share

  async function submit() {
    if (!q) return;
    setBusy(true);
    try {
      const limit =
        kind === "buy"
          ? q.amount * (1 + SLIPPAGE) + 1
          : q.amount * (1 - SLIPPAGE);
      const sig = await chain.trade(
        persona,
        market,
        kind,
        side,
        shareUnits,
        limit
      );
      onTraded(
        sig,
        `${persona.name} ${kind === "buy" ? "achète" : "revend"} ${amount} ${
          side === "yes" ? "Oui" : "Non"
        }`
      );
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card trade">
      <div className="tabs">
        <button
          className={kind === "buy" ? "active" : ""}
          onClick={() => setKind("buy")}
        >
          Acheter
        </button>
        <button
          className={kind === "sell" ? "active" : ""}
          onClick={() => setKind("sell")}
        >
          Revendre
        </button>
      </div>

      <div className="sides">
        <button
          className={`side yes ${side === "yes" ? "active" : ""}`}
          onClick={() => setSide("yes")}
        >
          Oui
        </button>
        <button
          className={`side no ${side === "no" ? "active" : ""}`}
          onClick={() => setSide("no")}
        >
          Non
        </button>
      </div>

      <label>
        Nombre de parts
        <div className="amount">
          <input
            type="number"
            min={0}
            step="any"
            value={amount}
            onChange={(e) => setAmount(Number(e.target.value))}
          />
          {kind === "sell" && (
            <button
              type="button"
              className="ghost small"
              onClick={() => setAmount(held / USDC)}
            >
              max ({fmtShares(held)})
            </button>
          )}
        </div>
      </label>

      <dl className="quote">
        <dt>{kind === "buy" ? "Coût estimé" : "Reçu estimé"}</dt>
        <dd>{q ? `${usdc(q.amount)} USDC` : "—"}</dd>
        <dt>Prix moyen / part</dt>
        <dd>{q ? `${avg.toFixed(3)} $` : "—"}</dd>
        {kind === "buy" && (
          <>
            <dt>Gain si {side === "yes" ? "Oui" : "Non"} gagne</dt>
            <dd className="yes-text">
              {q ? `+${usdc(payout - q.amount)} USDC` : "—"}
            </dd>
          </>
        )}
        <dt>Probabilité Oui après</dt>
        <dd>{q ? pct(q.priceAfter) : "—"}</dd>
      </dl>

      <button
        className={`primary wide ${side}`}
        disabled={busy || closed || !q || tooMany || amount <= 0}
        onClick={submit}
      >
        {closed
          ? "Trading fermé"
          : tooMany
          ? "Pas assez de parts"
          : busy
          ? "Transaction…"
          : `${kind === "buy" ? "Acheter" : "Revendre"} ${amount || 0} ${
              side === "yes" ? "Oui" : "Non"
            } (${persona.name})`}
      </button>
      <p className="hint">
        Estimation calculée dans le navigateur. Le programme calcule le montant
        exact en virgule fixe ; la transaction est refusée s'il s'écarte de plus
        de {SLIPPAGE * 100} %.
      </p>

      <div className="position">
        <span className="muted small">Position de {persona.name}</span>
        <span>
          <span className="pill yes">{fmtShares(position.yes)} Oui</span>{" "}
          <span className="pill no">{fmtShares(position.no)} Non</span>
        </span>
      </div>
    </div>
  );
}
