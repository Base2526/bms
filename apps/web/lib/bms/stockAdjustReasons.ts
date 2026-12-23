// Why stock left (or entered) without a BMS sale. Pure: shared by the admin UI and tests.
//
// `adjustStock()` already keeps a note on the movement, so the reason is written there as a
// stable code ("REASON:SOLD_ELSEWHERE · detail") the same way a receipt writes "PO:...".
// No new movement type: STOCK_IN/STOCK_OUT without a PO is already its own row in the stock
// ledger, and a sale made outside BMS must never be dressed up as a BMS order.

export const STOCK_OUT_REASONS = ["INTERNAL_USE", "SOLD_ELSEWHERE", "SAMPLE", "CORRECTION", "OTHER"] as const;
export const STOCK_IN_REASONS = ["FOUND", "RETURNED_UNUSED", "CORRECTION", "OTHER"] as const;
export type StockAdjustReason = (typeof STOCK_OUT_REASONS)[number] | (typeof STOCK_IN_REASONS)[number];

const PREFIX = "REASON:";
const ALL = new Set<string>([...STOCK_OUT_REASONS, ...STOCK_IN_REASONS]);
export const STOCK_REASON_DETAIL_MAX = 300;

export function reasonsForDelta(delta: number): readonly StockAdjustReason[] {
  return delta < 0 ? STOCK_OUT_REASONS : STOCK_IN_REASONS;
}

export function encodeStockReason(reason: StockAdjustReason, detail?: string | null): string {
  const text = String(detail ?? "").trim().slice(0, STOCK_REASON_DETAIL_MAX);
  return text ? `${PREFIX}${reason} · ${text}` : `${PREFIX}${reason}`;
}

/** Notes written before this existed (or by other services) come back untouched as `detail`. */
export function decodeStockReason(note: string | null | undefined): { reason: StockAdjustReason | null; detail: string | null } {
  const raw = String(note ?? "").trim();
  const match = /^REASON:([A-Z_]+)(?: · ([\s\S]*))?$/.exec(raw);
  if (!match || !ALL.has(match[1])) return { reason: null, detail: raw || null };
  return { reason: match[1] as StockAdjustReason, detail: match[2]?.trim() || null };
}
