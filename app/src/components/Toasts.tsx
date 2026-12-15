export type Toast = {
  id: number;
  kind: "ok" | "err";
  text: string;
  link?: string;
};

export function Toasts({ toasts }: { toasts: Toast[] }) {
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`}>
          <span>{t.kind === "ok" ? "✓" : "✕"}</span>
          <span>{t.text}</span>
          {t.link && (
            <a href={t.link} target="_blank" rel="noreferrer">
              explorer ↗
            </a>
          )}
        </div>
      ))}
    </div>
  );
}
