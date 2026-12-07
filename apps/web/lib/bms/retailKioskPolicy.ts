export type RetailKioskLine = { sku: string; size: string; qty: number };
const keyPattern = /^[A-Za-z0-9_-]{8,120}$/;
const codePattern = /^[A-Za-z0-9._-]{1,100}$/;

/** Guest inputs identify catalog choices only; prices and scope always come from the server. */
export function parseRetailKioskLines(value: unknown): RetailKioskLine[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > 20) return null;
  const seen = new Set<string>();
  const result: RetailKioskLine[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const line = raw as Record<string, unknown>;
    if (typeof line.sku !== "string" || typeof line.size !== "string" ||
      !codePattern.test(line.sku) || !line.size.trim() || line.size.length > 100 ||
      !Number.isSafeInteger(line.qty) || Number(line.qty) < 1 || Number(line.qty) > 99) return null;
    const sku = line.sku.trim();
    const size = line.size.trim();
    const identity = `${sku}\u0000${size}`;
    if (seen.has(identity)) return null;
    seen.add(identity);
    result.push({ sku, size, qty: Number(line.qty) });
  }
  return result;
}

/**
 * A same-key retry must replay, not conflict. JSONB returns object keys in its own order
 * (`qty, sku, size`), so compare the normalized line identity in submitted line order.
 */
export function retailKioskReplayMatches(stored: unknown, items: RetailKioskLine[]): boolean {
  const normalized = parseRetailKioskLines(stored);
  return normalized !== null && normalized.length === items.length &&
    normalized.every((line, index) => line.sku === items[index].sku &&
      line.size === items[index].size && line.qty === items[index].qty);
}

/**
 * At the sale step a changed quote needs the cashier to confirm that exact fingerprint. The
 * confirmation is recorded on the proposal before POS creates its PENDING bill, so a corrected
 * cash tender on the same key is compared against the price the bill was actually built from.
 */
export function retailKioskSaleQuoteStep(args: {
  quoteChanged: boolean; currentFingerprint: string; confirmedFingerprint?: string;
}): "SELL" | "CONFIRM_REQUIRED" | "RECORD_CONFIRMATION" {
  if (!args.quoteChanged) return "SELL";
  return args.confirmedFingerprint === args.currentFingerprint ? "RECORD_CONFIRMATION" : "CONFIRM_REQUIRED";
}

/** Device POST actions are allowlisted before they name a rate-limit bucket. */
export function retailKioskDeviceAction(value: unknown): "bind" | "verifyPin" | null {
  return value === "bind" || value === "verifyPin" ? value : null;
}

export function validRetailKioskKey(value: unknown): value is string {
  return typeof value === "string" && keyPattern.test(value);
}

export function retailKioskSaleKey(submissionId: string): string {
  return `retail-kiosk:${submissionId}`;
}

/** Attribution must prove every sold line, independent of SQL collation order. */
export function retailKioskOrderLinesMatch(
  expectedLines: RetailKioskLine[],
  actualLines: Array<{ product_sku: string; size: string; pack_qty: string | number;
    pack_code: string | null }>,
): boolean {
  const expected = new Map(expectedLines.map((line) => [`${line.sku}\u0000${line.size}`, line.qty]));
  return expected.size === expectedLines.length && actualLines.length === expected.size &&
    actualLines.every((line) =>
      Number(line.pack_qty) === expected.get(`${line.product_sku}\u0000${line.size}`) &&
      (line.pack_code == null || line.pack_code === "BASE"));
}

export function retailKioskAcceptDecision(args: {
  status: string; expired: boolean; quoteChanged: boolean;
  currentFingerprint: string; confirmedFingerprint?: string;
}): "ACCEPT" | "EXPIRED" | "ALREADY_REVIEWED" | "PRICE_CONFIRMATION_REQUIRED" {
  if (args.status !== "PENDING") return "ALREADY_REVIEWED";
  if (args.expired) return "EXPIRED";
  if (args.quoteChanged && args.confirmedFingerprint !== args.currentFingerprint)
    return "PRICE_CONFIRMATION_REQUIRED";
  return "ACCEPT";
}

/** ACCEPTED is still awaiting a POS sale; only terminal outcomes stop guest polling. */
export function retailKioskShouldPoll(status: string): boolean {
  return status === "PENDING" || status === "ACCEPTED";
}
