// Money helpers: compute in integer paise/cents to avoid float drift.
export const toCents = (n: number) => Math.round(Number(n) * 100);
export const fromCents = (c: number) => Math.round(c) / 100;
export const round2 = (n: number) => fromCents(toCents(n));

export interface LineInput { quantity: number; unit_price: number; tax_rate: number }
export function computeLine(l: LineInput) {
  const sub = toCents(l.quantity * l.unit_price);
  const tax = Math.round((sub * l.tax_rate) / 100);
  return { line_subtotal: fromCents(sub), line_tax: fromCents(tax), line_total: fromCents(sub + tax) };
}
export function sumTotals(lines: { line_subtotal: number; line_tax: number }[]) {
  const s = lines.reduce((a, l) => a + toCents(l.line_subtotal), 0);
  const t = lines.reduce((a, l) => a + toCents(l.line_tax), 0);
  return { subtotal: fromCents(s), tax_total: fromCents(t), total: fromCents(s + t) };
}
