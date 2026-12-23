// One ex-VAT allocation per sold or returned line, shared by menu engineering and buffet results.
import { allocateEvidenceAmount, evidenceCents as cents, evidenceDecimal as money, inspectSalesEvidence, type SalesEvidenceEvent } from "./salesEvidenceMath";
import { readReturnFinancialSnapshot } from "./returnFinancialSnapshot";

/** Inventory-cost notes; they say nothing about whether the sales amount reconciles. */
const COST_ONLY_ISSUES = ["MISSING_COST", "INVALID_COST_SOURCE", "LEGACY_RECONSTRUCTED_COST",
  "RETURN_COST_IS_QUANTITY_BASIS", "RETURN_VAT_IS_SALE_ALLOCATION", "RESERVATION_RELEASE_NOT_RESTOCK"];

/** SALE or RETURN only. `amounts` follows payload.lines order and is null when the bill does not reconcile. */
export function saleLinesExVat(event: SalesEvidenceEvent): { issues: string[]; lineLimit: boolean; amounts: string[] | null } {
  const checked = inspectSalesEvidence(event), p = event.payload;
  const issues = checked.issues.filter(code => !COST_ONLY_ISSUES.includes(code));
  if (!Array.isArray(p.lines) || p.lines.length > 1000) return { issues, lineLimit: true, amounts: null };
  const sale = event.kind === "SALE";
  const snapshot = sale ? null : readReturnFinancialSnapshot(p.financialSnapshot, p.amount);
  const taxable = sale ? cents(p.taxable) : snapshot?.tax ? cents(snapshot.tax.taxableGross) : null;
  const vat = sale ? cents(p.vat) : snapshot?.tax ? cents(snapshot.tax.vat) : null;
  const gross: Array<string | null> = p.lines.map((line: { id: string; amount: string }) => sale
    ? checked.attribution.find(a => a.itemId === line.id)?.netAmount ?? null : line.amount);
  const weights: bigint[] = p.lines.map((line: { vatCategory?: string }, i: number) =>
    taxable !== 0n && line.vatCategory === "V" && gross[i] != null ? cents(gross[i]) : 0n);
  const merchandiseTaxable = weights.reduce((a, b) => a + b, 0n);
  const valid = issues.length === 0 && taxable != null && vat != null && taxable >= merchandiseTaxable
    && vat <= taxable && gross.every(v => v != null)
    && p.lines.every((line: { vatCategory?: string }) => taxable === 0n || line.vatCategory === "V" || line.vatCategory === "N");
  if (!valid) return { issues, lineLimit: false, amounts: null };
  const taxes = allocateEvidenceAmount(vat!, [...weights, taxable! - merchandiseTaxable]);
  return { issues, lineLimit: false, amounts: gross.map((v, i) => money(cents(v) - taxes[i])) };
}
