import { useCallback, useEffect, useMemo, useState } from "react";
import { Chain, Localnet, MarketView, Persona } from "./lib/chain";
import { errorMessage } from "./lib/format";
import { PersonaBar } from "./components/PersonaBar";
import { MarketList } from "./components/MarketList";
import { MarketDetail } from "./components/MarketDetail";
import { CreateMarket } from "./components/CreateMarket";
import { Toasts, Toast } from "./components/Toasts";

export function App() {
  const [chain, setChain] = useState<Chain | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/localnet.json", { cache: "no-store" })
      .then((r) => {
        if (!r.ok)
          throw new Error(
            "localnet.json introuvable : lance le front avec `pnpm web`."
          );
        return r.json() as Promise<Localnet>;
      })
      .then((cfg) => setChain(new Chain(cfg)))
      .catch((e) => setLoadError(errorMessage(e)));
  }, []);

  if (loadError)
    return <Splash title="Front non initialisé" body={loadError} />;
  if (!chain) return <Splash title="Connexion au validateur local…" />;
  return <Dashboard chain={chain} />;
}

function Splash({ title, body }: { title: string; body?: string }) {
  return (
    <div className="splash">
      <Logo />
      <h2>{title}</h2>
      {body && <p className="muted">{body}</p>}
    </div>
  );
}

export function Logo() {
  return (
    <div className="logo">
      <svg viewBox="0 0 32 32" width="26" height="26" aria-hidden>
        <circle cx="16" cy="16" r="14" fill="var(--yes)" />
        <path d="M16 2a14 14 0 0 1 0 28z" fill="var(--no)" />
      </svg>
      <span>OddsChain</span>
    </div>
  );
}

function Dashboard({ chain }: { chain: Chain }) {
  const [persona, setPersona] = useState<Persona>(chain.personas[0]);
  const [markets, setMarkets] = useState<MarketView[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [online, setOnline] = useState(true);

  const refresh = useCallback(() => setTick((t) => t + 1), []);

  const notify = useCallback((t: Omit<Toast, "id">) => {
    const id = Date.now() + Math.random();
    setToasts((all) => [...all, { ...t, id }]);
    setTimeout(() => setToasts((all) => all.filter((x) => x.id !== id)), 6000);
  }, []);

  useEffect(() => {
    let alive = true;
    chain
      .markets()
      .then((m) => {
        if (!alive) return;
        setMarkets(m);
        setOnline(true);
        setSelected((s) => s ?? m[0]?.address.toBase58() ?? null);
      })
      .catch(() => alive && setOnline(false));
    return () => {
      alive = false;
    };
  }, [chain, tick]);

  // Light polling so trades made from another tab or the terminal show up.
  useEffect(() => {
    const id = setInterval(refresh, 3000);
    return () => clearInterval(id);
  }, [refresh]);

  const market = useMemo(
    () => markets.find((m) => m.address.toBase58() === selected) ?? null,
    [markets, selected]
  );

  const names = useMemo(
    () =>
      new Map(chain.personas.map((p) => [p.kp.publicKey.toBase58(), p.name])),
    [chain]
  );

  return (
    <>
      <header className="topbar">
        <Logo />
        <span className={`net ${online ? "" : "off"}`}>
          {online ? "localnet" : "validateur injoignable"}
        </span>
        <PersonaBar
          chain={chain}
          persona={persona}
          onSelect={setPersona}
          tick={tick}
          onFaucet={async (p) => {
            try {
              await chain.faucetUsdc(p, 100);
              notify({ kind: "ok", text: `+100 USDC pour ${p.name}` });
              refresh();
            } catch (e) {
              notify({ kind: "err", text: errorMessage(e) });
            }
          }}
        />
      </header>

      <main className="layout">
        <aside className="sidebar">
          <MarketList
            markets={markets}
            selected={selected}
            onSelect={setSelected}
          />
          <CreateMarket
            chain={chain}
            persona={persona}
            onCreated={(sig) => {
              notify({
                kind: "ok",
                text: "Marché créé",
                link: chain.explorerTx(sig),
              });
              setSelected(null);
              refresh();
            }}
            onError={(e) => notify({ kind: "err", text: errorMessage(e) })}
          />
        </aside>

        <section className="content">
          {market ? (
            <MarketDetail
              key={market.address.toBase58()}
              chain={chain}
              market={market}
              persona={persona}
              names={names}
              tick={tick}
              onTraded={(sig, text) => {
                notify({ kind: "ok", text, link: chain.explorerTx(sig) });
                refresh();
              }}
              onError={(e) => notify({ kind: "err", text: errorMessage(e) })}
            />
          ) : (
            <div className="card empty">
              Aucun marché pour l'instant. Crée le premier !
            </div>
          )}
        </section>
      </main>

      <Toasts toasts={toasts} />
    </>
  );
}
