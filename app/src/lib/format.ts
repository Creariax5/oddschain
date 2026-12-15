export const USDC = 1_000_000;

export const usdc = (units: number | bigint) =>
  (Number(units) / USDC).toLocaleString("fr-FR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

export const pct = (p: number) =>
  `${(p * 100).toLocaleString("fr-FR", {
    maximumFractionDigits: 1,
    minimumFractionDigits: 1,
  })} %`;

export const shares = (units: number | bigint) =>
  (Number(units) / USDC).toLocaleString("fr-FR", { maximumFractionDigits: 2 });

export const short = (key: string) => `${key.slice(0, 4)}…${key.slice(-4)}`;

export function timeLeft(endTs: number): string {
  const s = endTs - Math.floor(Date.now() / 1000);
  if (s <= 0) return "terminé";
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return d > 0 ? `${d} j ${h} h` : h > 0 ? `${h} h ${m} min` : `${m} min`;
}

/** Turns an Anchor / RPC error into a short readable message. */
export function errorMessage(err: unknown): string {
  const e = err as {
    error?: { errorCode?: { code?: string }; errorMessage?: string };
    message?: string;
  };
  if (e?.error?.errorCode?.code) {
    return `${e.error.errorCode.code} : ${e.error.errorMessage ?? ""}`;
  }
  const msg = e?.message ?? String(err);
  if (msg.includes("insufficient funds")) return "Solde USDC insuffisant";
  return msg.split("\n")[0].slice(0, 160);
}
