import { TradeEvent } from "../lib/chain";
import { pct } from "../lib/format";

type Props = { createdAt: number; trades: TradeEvent[]; current: number };

/** Probability of "Yes" over time, as a step chart. */
export function PriceChart({ createdAt, trades, current }: Props) {
  const W = 640;
  const H = 180;
  const pad = { l: 36, r: 12, t: 10, b: 22 };

  // One point per trade; the x axis is the trade index so a burst of trades
  // in the same second stays readable.
  const points = [
    { p: 0.5, t: createdAt },
    ...trades.map((t) => ({ p: t.priceYesAfter, t: t.timestamp })),
  ];
  if (trades.length === 0) points.push({ p: current, t: createdAt });
  const n = points.length - 1 || 1;
  const x = (i: number) => pad.l + (i / n) * (W - pad.l - pad.r);
  const y = (p: number) => pad.t + (1 - p) * (H - pad.t - pad.b);

  let line = `M ${x(0)} ${y(points[0].p)}`;
  points.slice(1).forEach((pt, i) => {
    line += ` H ${x(i + 1)} V ${y(pt.p)}`;
  });
  const area = `${line} V ${y(0)} H ${x(0)} Z`;

  return (
    <svg
      className="chart"
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label="Historique de la probabilité du Oui"
    >
      {[0, 0.25, 0.5, 0.75, 1].map((g) => (
        <g key={g}>
          <line
            x1={pad.l}
            x2={W - pad.r}
            y1={y(g)}
            y2={y(g)}
            className="grid"
          />
          <text x={pad.l - 6} y={y(g) + 4} className="axis" textAnchor="end">
            {g * 100}%
          </text>
        </g>
      ))}
      <path d={area} className="area" />
      <path d={line} className="line" />
      {points.map((pt, i) => (
        <circle
          key={i}
          cx={x(i)}
          cy={y(pt.p)}
          r={i === points.length - 1 ? 4 : 2.5}
          className="dot"
        >
          <title>{`${new Date(pt.t * 1000).toLocaleTimeString(
            "fr-FR"
          )} · Oui ${pct(pt.p)}`}</title>
        </circle>
      ))}
      <text x={pad.l} y={H - 4} className="axis">
        création
      </text>
      <text x={W - pad.r} y={H - 4} className="axis" textAnchor="end">
        {trades.length} trade{trades.length > 1 ? "s" : ""}
      </text>
    </svg>
  );
}
