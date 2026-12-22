// Purchase-history audience filter for marketing campaigns (10.175). Pure: validation and
// the SQL parameter shape only. Every bound is optional; an empty filter keeps the
// existing RFM audience unchanged. A filter can only narrow an audience.

export type RetentionAudienceFilter = {
  minFrequency: number | null;
  maxFrequency: number | null;
  minSpend: string | null;
  maxSpend: string | null;
  minRecencyDays: number | null;
  maxRecencyDays: number | null;
  purchasedSkus: string[];
  purchasedWithinDays: number | null;
};

export const EMPTY_AUDIENCE_FILTER: RetentionAudienceFilter = { minFrequency: null, maxFrequency: null, minSpend: null, maxSpend: null,
  minRecencyDays: null, maxRecencyDays: null, purchasedSkus: [], purchasedWithinDays: null };

const INVALID = (): never => { throw new Error("RETENTION_AUDIENCE_FILTER_INVALID"); };
const int = (value: unknown, min: number, max: number) => {
  if (value == null || value === "") return null;
  if (!Number.isSafeInteger(value) || Number(value) < min || Number(value) > max) return INVALID();
  return Number(value);
};
const money = (value: unknown) => {
  if (value == null || value === "") return null;
  const text = typeof value === "number" && Number.isFinite(value) ? String(value) : value;
  if (typeof text !== "string" || !/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(text)) return INVALID();
  return text;
};
const cents = (value: string) => { const [w, f = ""] = value.split("."); return BigInt(w) * 100n + BigInt(f.padEnd(2, "0")); };

export function normalizeRetentionAudienceFilter(value: unknown): RetentionAudienceFilter {
  if (value == null) return { ...EMPTY_AUDIENCE_FILTER };
  if (typeof value !== "object" || Array.isArray(value)) return INVALID();
  const row = value as Record<string, unknown>;
  const allowed = new Set(Object.keys(EMPTY_AUDIENCE_FILTER));
  if (Object.keys(row).some(key => !allowed.has(key))) return INVALID();
  const filter: RetentionAudienceFilter = {
    minFrequency: int(row.minFrequency, 1, 100_000), maxFrequency: int(row.maxFrequency, 1, 100_000),
    minSpend: money(row.minSpend), maxSpend: money(row.maxSpend),
    minRecencyDays: int(row.minRecencyDays, 0, 3650), maxRecencyDays: int(row.maxRecencyDays, 0, 3650),
    purchasedSkus: [], purchasedWithinDays: int(row.purchasedWithinDays, 1, 730),
  };
  if (row.purchasedSkus != null) {
    if (!Array.isArray(row.purchasedSkus) || row.purchasedSkus.length > 20) return INVALID();
    const skus = row.purchasedSkus.map(sku => typeof sku === "string" ? sku.trim() : INVALID());
    if (skus.some(sku => !sku || sku.length > 64)) return INVALID();
    filter.purchasedSkus = [...new Set(skus)].sort();
  }
  if (filter.minFrequency != null && filter.maxFrequency != null && filter.minFrequency > filter.maxFrequency) return INVALID();
  if (filter.minSpend != null && filter.maxSpend != null && cents(filter.minSpend) > cents(filter.maxSpend)) return INVALID();
  if (filter.minRecencyDays != null && filter.maxRecencyDays != null && filter.minRecencyDays > filter.maxRecencyDays) return INVALID();
  if (filter.purchasedWithinDays != null && !filter.purchasedSkus.length) return INVALID();
  return filter;
}

export const isEmptyAudienceFilter = (filter: RetentionAudienceFilter) =>
  JSON.stringify(filter) === JSON.stringify(EMPTY_AUDIENCE_FILTER);

/**
 * Parameters for the audience SQL, in this order:
 * minFrequency, maxFrequency, minSpend, maxSpend, minRecencyDays, maxRecencyDays, purchasedSkus|null, purchasedWithinDays.
 * Case fields come from the latest retention refresh (frequency, monetary, recency_days).
 */
export function audienceFilterParams(filter: RetentionAudienceFilter) {
  return [filter.minFrequency, filter.maxFrequency, filter.minSpend, filter.maxSpend, filter.minRecencyDays, filter.maxRecencyDays,
    filter.purchasedSkus.length ? filter.purchasedSkus : null, filter.purchasedWithinDays ?? 365];
}

/** SQL predicate for `bms_retention_cases rc`; `$n` is the index of the first filter parameter. */
export function audienceFilterSql(n: number) {
  const p = (offset: number) => `$${n + offset}`;
  return `(${p(0)}::int IS NULL OR rc.frequency >= ${p(0)}::int)
    AND (${p(1)}::int IS NULL OR rc.frequency <= ${p(1)}::int)
    AND (${p(2)}::numeric IS NULL OR rc.monetary >= ${p(2)}::numeric)
    AND (${p(3)}::numeric IS NULL OR rc.monetary <= ${p(3)}::numeric)
    AND (${p(4)}::int IS NULL OR rc.recency_days >= ${p(4)}::int)
    AND (${p(5)}::int IS NULL OR rc.recency_days <= ${p(5)}::int)
    AND (${p(6)}::text[] IS NULL OR EXISTS (SELECT 1 FROM bms_orders o JOIN bms_order_items oi
      ON oi.tenant_id=o.tenant_id AND oi.order_id=o.id
      WHERE o.tenant_id=rc.tenant_id AND o.customer_id=rc.customer_id
        AND o.status IN ('PAID','PACKING','SHIPPED','COMPLETED')
        AND o.created_at >= now() - (${p(7)}::int * interval '1 day')
        AND oi.product_sku = ANY(${p(6)}::text[])))`;
}
