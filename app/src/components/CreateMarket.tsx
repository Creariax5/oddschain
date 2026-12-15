import { useState } from "react";
import { Chain, Persona } from "../lib/chain";
import { usdc } from "../lib/format";

type Props = {
  chain: Chain;
  persona: Persona;
  onCreated: (sig: string) => void;
  onError: (e: unknown) => void;
};

const inAWeek = () => {
  const d = new Date(Date.now() + 7 * 24 * 3600 * 1000);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};

export function CreateMarket({ chain, persona, onCreated, onError }: Props) {
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState("");
  const [end, setEnd] = useState(inAWeek());
  const [liquidity, setLiquidity] = useState(100);
  const [busy, setBusy] = useState(false);

  const subsidy = Math.ceil(liquidity * 1e6 * Math.LN2);

  if (!open) {
    return (
      <button className="primary wide" onClick={() => setOpen(true)}>
        + Créer un marché
      </button>
    );
  }

  return (
    <form
      className="card form"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          const endTs = Math.floor(new Date(end).getTime() / 1000);
          const sig = await chain.createMarket(
            persona,
            question,
            endTs,
            liquidity
          );
          setQuestion("");
          setOpen(false);
          onCreated(sig);
        } catch (err) {
          onError(err);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h3>Nouveau marché</h3>
      <label>
        Question
        <input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="L'OM gagnera-t-il la Ligue 1 ?"
          maxLength={200}
          required
        />
      </label>
      <label>
        Fin du trading
        <input
          type="datetime-local"
          value={end}
          onChange={(e) => setEnd(e.target.value)}
        />
      </label>
      <label>
        Liquidité b (USDC)
        <input
          type="number"
          min={1}
          max={1_000_000}
          step="any"
          value={liquidity}
          onChange={(e) => setLiquidity(Number(e.target.value))}
        />
      </label>
      <p className="hint">
        {persona.name} dépose la subvention <b>b·ln 2 = {usdc(subsidy)} USDC</b>{" "}
        : la perte maximale du market maker. Un b plus grand rend le marché plus
        profond (les prix bougent moins).
      </p>
      <div className="row">
        <button type="button" className="ghost" onClick={() => setOpen(false)}>
          Annuler
        </button>
        <button className="primary" disabled={busy}>
          {busy ? "Création…" : `Créer (${persona.name})`}
        </button>
      </div>
    </form>
  );
}
