import { useEffect, useState } from "react";
import { Chain, Persona } from "../lib/chain";
import { usdc } from "../lib/format";

type Props = {
  chain: Chain;
  persona: Persona;
  tick: number;
  onSelect: (p: Persona) => void;
  onFaucet: (p: Persona) => void;
};

export function PersonaBar({
  chain,
  persona,
  tick,
  onSelect,
  onFaucet,
}: Props) {
  const [balances, setBalances] = useState<Record<string, number>>({});

  useEffect(() => {
    Promise.all(chain.personas.map((p) => chain.tokenBalance(p.ata))).then(
      (b) =>
        setBalances(
          Object.fromEntries(chain.personas.map((p, i) => [p.name, b[i]]))
        )
    );
  }, [chain, tick]);

  return (
    <div className="personas">
      <span className="muted small">Jouer en tant que</span>
      {chain.personas.map((p) => (
        <button
          key={p.name}
          className={`persona ${p.name === persona.name ? "active" : ""}`}
          onClick={() => onSelect(p)}
          title={p.kp.publicKey.toBase58()}
        >
          <span className="avatar" data-name={p.name}>
            {p.name[0]}
          </span>
          <span className="pname">{p.name}</span>
          <span className="pbal">{usdc(balances[p.name] ?? 0)} $</span>
        </button>
      ))}
      <button className="ghost small" onClick={() => onFaucet(persona)}>
        + 100 USDC
      </button>
    </div>
  );
}
