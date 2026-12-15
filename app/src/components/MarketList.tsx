import { MarketView } from "../lib/chain";
import { pct, timeLeft, usdc } from "../lib/format";
import { priceYes } from "../lib/lmsr";

type Props = {
  markets: MarketView[];
  selected: string | null;
  onSelect: (address: string) => void;
};

export function MarketList({ markets, selected, onSelect }: Props) {
  return (
    <div className="card">
      <h3>Marchés</h3>
      <ul className="markets">
        {markets.map((m) => {
          const p = priceYes(m.qYes, m.qNo, m.liquidityB);
          const key = m.address.toBase58();
          return (
            <li key={key}>
              <button
                className={`market-item ${key === selected ? "active" : ""}`}
                onClick={() => onSelect(key)}
              >
                <span className="q">{m.question}</span>
                <span className="minibar">
                  <span style={{ width: `${p * 100}%` }} />
                </span>
                <span className="meta">
                  <b className="yes-text">Oui {pct(p)}</b>
                  <span>
                    b {usdc(m.liquidityB)} · {timeLeft(m.endTs)}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
        {markets.length === 0 && <li className="muted small">Aucun marché.</li>}
      </ul>
    </div>
  );
}
