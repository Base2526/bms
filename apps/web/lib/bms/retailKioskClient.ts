// Untrusted guest HTTP responses are checked here before they can drive a shared screen.
export type RetailKioskMenu = {
  storeName: string; locationName: string; mode: "TAKEAWAY";
  readiness: "READY" | "PAUSED";
  items: Array<{ sku: string; name: string; size: string; price: number }>;
};
export type RetailKioskRequestStatus = {
  submissionId: string; requestCode: string;
  status: "PENDING" | "ACCEPTED" | "REJECTED" | "EXPIRED" | "SOLD";
  rejectionReason?: string | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const states = new Set(["PENDING", "ACCEPTED", "REJECTED", "EXPIRED", "SOLD"]);
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown, max = 160): value is string =>
  typeof value === "string" && value.trim().length > 0 && value.length <= max;

export function retailKioskSubmitFailure(status: number, body: unknown):
  "UNAVAILABLE" | "PAUSED" | "REJECTED" | "UNCERTAIN" {
  const code = record(body) ? body.code : undefined;
  if (status === 410 && code === "UNAVAILABLE") return "UNAVAILABLE";
  if (status === 409 && code === "PAUSED") return "PAUSED";
  if (status === 400 && code === "INVALID") return "REJECTED";
  return "UNCERTAIN";
}

export function parseRetailKioskMenu(value: unknown): RetailKioskMenu | null {
  if (!record(value) || !text(value.storeName) || !text(value.locationName) || value.mode !== "TAKEAWAY"
    || (value.readiness !== "READY" && value.readiness !== "PAUSED")
    || !Array.isArray(value.items) || value.items.length > 100) return null;
  if (!value.items.every((item) => record(item) && text(item.sku, 120)
    && text(item.name) && text(item.size, 120) && typeof item.price === "number"
    && Number.isFinite(item.price) && item.price >= 0)) return null;
  return value as RetailKioskMenu;
}

export function parseRetailKioskRequestStatus(value: unknown,
  expectedId?: string): RetailKioskRequestStatus | null {
  if (!record(value) || !text(value.submissionId, 36) || !UUID.test(value.submissionId)
    || (expectedId && value.submissionId !== expectedId)
    || value.requestCode !== value.submissionId.slice(0, 8).toUpperCase()
    || !states.has(value.status as string)
    || (value.rejectionReason != null && (typeof value.rejectionReason !== "string"
      || value.rejectionReason.length > 500))) return null;
  return value as RetailKioskRequestStatus;
}

export function retailKioskMayApplyStatus(current: RetailKioskRequestStatus["status"],
  next: RetailKioskRequestStatus["status"]): boolean {
  if (current === next) return true;
  if (current === "PENDING") return next !== "PENDING";
  if (current === "ACCEPTED") return next === "SOLD" || next === "REJECTED";
  return false;
}
