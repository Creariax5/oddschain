// Floating-point LMSR, only used for previews in the UI.
// The program computes the real amounts in fixed point and rounds in its favour.

export type SideName = "yes" | "no";

export function cost(qYes: number, qNo: number, b: number): number {
  const m = Math.max(qYes, qNo);
  return m + b * Math.log1p(Math.exp(-Math.abs(qYes - qNo) / b));
}

export function priceYes(qYes: number, qNo: number, b: number): number {
  return 1 / (1 + Math.exp((qNo - qYes) / b));
}

export function quote(
  qYes: number,
  qNo: number,
  b: number,
  side: SideName,
  shares: number,
  kind: "buy" | "sell"
): { amount: number; priceAfter: number } {
  const sign = kind === "buy" ? 1 : -1;
  const [ny, nn] =
    side === "yes" ? [qYes + sign * shares, qNo] : [qYes, qNo + sign * shares];
  const amount = Math.abs(cost(ny, nn, b) - cost(qYes, qNo, b));
  return { amount, priceAfter: priceYes(ny, nn, b) };
}
