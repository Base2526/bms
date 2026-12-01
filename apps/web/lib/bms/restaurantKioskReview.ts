import { createHash } from "node:crypto";

/** Bind the review fingerprint to this branch and service mode as well as its priced lines. */
export function kioskReviewFingerprint(
  locationId: string, serviceMode: "DINE_IN" | "TAKEAWAY", pricedLinesFingerprint: string
) {
  return createHash("sha256")
    .update(JSON.stringify([1, locationId, serviceMode, pricedLinesFingerprint])).digest("hex");
}

export type NormalizedKioskRequestItem = {
  sku: string; size: string | null; packCode: string | null; packQty: number;
  modifierCodes: string[]; kitchenNote: string | null;
};

/** Idempotency identity for an assisted proposal; it is never money evidence. */
export function kioskSubmissionFingerprint(input: {
  locationId: string; serviceMode: "DINE_IN" | "TAKEAWAY";
  items: NormalizedKioskRequestItem[]; quoteFingerprint?: string; quoteVersion?: number;
}) {
  // Preserve the v2 digest for requests saved by older Android builds. New
  // clients explicitly bind the review protocol version as well as its hash.
  const identity = input.quoteVersion === undefined
    ? [2, input.locationId, input.serviceMode, input.items, input.quoteFingerprint ?? null]
    : [3, input.locationId, input.serviceMode, input.items, input.quoteVersion,
      input.quoteFingerprint ?? null];
  return createHash("sha256").update(JSON.stringify(identity)).digest("hex");
}

/** Legacy submissions have no request hash, so compare their frozen request items. */
export function kioskSubmissionReplayMatches(input: {
  requestFingerprint: string; serviceMode: "DINE_IN" | "TAKEAWAY";
  items: NormalizedKioskRequestItem[];
}, existing: {
  requestFingerprint: string | null; serviceMode: string; items: unknown;
}) {
  if (existing.requestFingerprint) return existing.requestFingerprint === input.requestFingerprint;
  if (existing.serviceMode !== input.serviceMode || !Array.isArray(existing.items)) return false;
  const old = existing.items.map((item) => {
    if (!item || typeof item !== "object") return null;
    const row = item as Record<string, unknown>;
    return { sku: row.sku, size: row.size ?? null, packCode: row.packCode ?? null,
      packQty: row.packQty, modifierCodes: row.modifierCodes ?? [], kitchenNote: row.kitchenNote ?? null };
  });
  return JSON.stringify(old) === JSON.stringify(input.items);
}

export type KioskPriceEvidenceLine = {
  sku: string; productName: string; size: string; packCode: string | null; packQty: number;
  basePrice: number; unitPrice: number; lineAmount: number;
  modifierCatalogFingerprint: string;
  modifiers: Array<{ code: string; name: string; priceDelta: number }>;
};

/** JSONB changes object key order, so compare typed price evidence rather than serialized objects. */
export function kioskQuoteChanged(submitted: unknown[], current: { lines: KioskPriceEvidenceLine[] }) {
  return current.lines.some((line, index) => {
    const old = submitted[index] as Partial<KioskPriceEvidenceLine> | null;
    return !old || old.sku !== line.sku || old.productName !== line.productName
      || old.size !== line.size || old.packCode !== line.packCode
      || Number(old.packQty) !== line.packQty
      || old.modifierCatalogFingerprint !== line.modifierCatalogFingerprint
      || Number(old.basePrice) !== line.basePrice
      || Number(old.unitPrice) !== line.unitPrice
      || Number(old.lineAmount) !== line.lineAmount
      || JSON.stringify((old.modifiers ?? []).map((option) => `${option.code}:${option.name}:${option.priceDelta}`))
        !== JSON.stringify(line.modifiers.map((option) => `${option.code}:${option.name}:${option.priceDelta}`));
  });
}

export function normalizeKioskRequestCode(input: string) {
  const code = input.trim().toLowerCase();
  if (code && !/^[0-9a-f]{8}[0-9a-f-]{0,28}$/.test(code)) {
    throw new Error("รหัสคำขอไม่ถูกต้อง");
  }
  return code;
}
