import { parseBigserialId } from "./bigserialId";

export type RetentionCampaignPlan = {
  plannedBudgetMinor: string | null;
  scheduledStartAt: string | null;
  scheduledEndAt: string | null;
  targetSegments: string[] | null;
  targetMembershipTierIds: string[] | null;
  linkedCouponId: string | null;
  linkedPromotionIds: string[];
  plannedChannels: string[];
};

const invalid = (): never => { throw new Error("RETENTION_CAMPAIGN_INVALID_INPUT"); };
function budget(value: unknown): string | null {
  if (value == null || value === "") return null;
  if (typeof value !== "string" || !/^(?:0|[1-9]\d{0,17})(?:\.\d{1,2})?$/.test(value)) return invalid();
  const [whole, fraction = ""] = value.split(".");
  const minor = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
  if (minor > 99_999_999_999_999_999_999n) return invalid();
  return minor.toString();
}
function instant(value: unknown): string | null {
  if (value == null || value === "") return null;
  if (typeof value !== "string" || !/(?:Z|[+-]\d{2}:\d{2})$/i.test(value)) return invalid();
  const millis = Date.parse(value);
  if (!Number.isFinite(millis)) return invalid();
  return new Date(millis).toISOString();
}
function segments(value: unknown): string[] | null {
  if (value == null) return null;
  if (!Array.isArray(value) || value.length > 20) return invalid();
  if (value.some(item => typeof item !== "string" || !item.trim() || item.trim().length > 80)) return invalid();
  if (value.length === 0) return null;
  const normalized = value.map(item => item.trim());
  if (new Set(normalized).size !== normalized.length) return invalid();
  return normalized;
}
function channels(value: unknown): string[] {
  const items = value == null ? ["LINE"] : value;
  if (!Array.isArray(items) || items.length < 1 || items.length > 3 || items.some(item => typeof item !== "string")) return invalid();
  if (new Set(items).size !== items.length || items.some(item => !["LINE", "IN_STORE", "PUBLIC_STOREFRONT"].includes(item))) return invalid();
  return items;
}
function uuidList(value: unknown, max: number, nullable = false): string[] | null {
  if (value == null) return nullable ? null : [];
  if (!Array.isArray(value) || value.length > max || value.some(item => typeof item !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(item))) return invalid();
  const normalized = value.map(item => (item as string).toLowerCase());
  if (new Set(normalized).size !== normalized.length) return invalid();
  return nullable && normalized.length === 0 ? null : normalized;
}
function bigserialList(value: unknown, max: number): string[] {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > max) return invalid();
  const normalized = value.map(item => parseBigserialId(item));
  if (normalized.some(item => item == null)) return invalid();
  const ids = normalized as string[];
  if (new Set(ids).size !== ids.length) return invalid();
  return ids;
}

export function normalizeRetentionCampaignPlan(value: unknown): RetentionCampaignPlan {
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid();
  const row = value as Record<string, unknown>;
  const start = instant(row.scheduledStartAt), end = instant(row.scheduledEndAt);
  if (start && end && Date.parse(end) <= Date.parse(start)) return invalid();
  const couponId = row.linkedCouponId == null || row.linkedCouponId === "" ? null
    : uuidList([row.linkedCouponId], 1)![0];
  return { plannedBudgetMinor: budget(row.plannedBudget), scheduledStartAt: start, scheduledEndAt: end,
    targetSegments: segments(row.targetSegments), targetMembershipTierIds: uuidList(row.targetMembershipTierIds, 20, true),
    linkedCouponId: couponId, linkedPromotionIds: bigserialList(row.linkedPromotionIds, 50), plannedChannels: channels(row.plannedChannels) };
}

export function resolveRetentionCampaignSegments(selection: string[] | null, available: string[]) {
  const selected = selection == null ? [...available] : selection;
  const invalidSegments = selected.filter(segment => !available.includes(segment));
  return { selected: selected.filter(segment => available.includes(segment)), invalid: invalidSegments };
}

export function resolveRetentionCampaignTiers(selection: string[] | null, available: string[]) {
  const selected = selection == null ? [...available] : selection;
  const invalidTiers = selected.filter(tier => !available.includes(tier));
  return { selected: selected.filter(tier => available.includes(tier)), invalid: invalidTiers };
}
