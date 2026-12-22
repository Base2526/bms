// The guest page must validate network data before rendering it as menu or payment evidence.
export type RestaurantKioskMenuItem = { sku: string; name: string; category: string | null;
  price: number; imageUrl: string | null; sellable: boolean;
  availability: "AVAILABLE" | "SOLD_OUT_TODAY" | "OUT_OF_STOCK";
  availableSizes: Array<{ size: string; available: boolean }> };
export type RestaurantKioskModifier = { code: string; name: string; priceDelta: number;
  groupCode: string; groupName: string; selectionType: "SINGLE" | "MULTIPLE";
  minSelect: number; maxSelect: number | null; defaultSelected: boolean };
export type RestaurantKioskDetail = { sku: string; productName: string; size: string | null;
  packCode: string | null; unitName: string; packPrice: number;
  modifiers: RestaurantKioskModifier[] };
export type RestaurantKioskSubmission = { submissionId: string;
  status: "PENDING" | "ACCEPTED" | "REJECTED" | "EXPIRED";
  rejectionReason?: string | null;
  payment?: { state: "NOT_AVAILABLE" | "COUNTER_ONLY" | "READY" | "PAID" | "UNAVAILABLE";
    amountDue?: number; methods?: string[]; pickupNumber?: string | null;
    pickupStatus?: "PREPARING" | "READY" | "COLLECTED" | "CANCELLED" | null;
    lines?: Array<{ name: string; quantity: number; amount: number }> } };
export type RestaurantKioskMenu = { storeName: string; locationName: string;
  readiness: "READY" | "PAUSED"; items: RestaurantKioskMenuItem[];
  attractImages?: Array<{ id: string; url: string }> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown, max = 200): value is string =>
  typeof value === "string" && value.trim().length > 0 && value.length <= max;
const nullableText = (value: unknown, max = 300): value is string | null =>
  value === null || text(value, max);
const amount = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;
const count = (value: unknown, max: number): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) <= max;

export function restaurantKioskSubmitFailure(status: number, body: unknown):
  "UNAVAILABLE" | "PAUSED" | "REJECTED" | "UNCERTAIN" {
  const code = record(body) ? body.code : undefined;
  if (status === 410 && code === "KIOSK_UNAVAILABLE") return "UNAVAILABLE";
  if (status === 409 && code === "KIOSK_PAUSED") return "PAUSED";
  if (status === 409 && code === "QUOTE_CHANGED") return "REJECTED";
  return "UNCERTAIN";
}

export async function readKioskGuestJson(response: Response): Promise<unknown> {
  if (!/^application\/(?:[\w.-]+\+)?json(?:\s*;|\s*$)/i.test(response.headers.get("content-type") ?? ""))
    throw new Error("INVALID_RESPONSE");
  const reader = response.body?.getReader();
  if (!reader) throw new Error("INVALID_RESPONSE");
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 1_048_576) throw new Error("INVALID_RESPONSE");
      chunks.push(value);
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } finally { void reader.cancel().catch(() => {}); }
}

export function parseRestaurantKioskMenu(value: unknown): RestaurantKioskMenu | null {
  if (!record(value) || !text(value.storeName) || !text(value.locationName)
    || !["READY", "PAUSED"].includes(value.readiness as string)
    || !Array.isArray(value.items) || value.items.length > 500) return null;
  if (!value.items.every((item) => record(item) && text(item.sku, 120) && text(item.name)
    && nullableText(item.category) && amount(item.price)
    && nullableText(item.imageUrl, 2_000) && typeof item.sellable === "boolean"
    && ["AVAILABLE", "SOLD_OUT_TODAY", "OUT_OF_STOCK"].includes(item.availability as string)
    && Array.isArray(item.availableSizes) && item.availableSizes.length <= 50
    && item.availableSizes.every((size: unknown) => record(size) && text(size.size, 120)
      && typeof size.available === "boolean"))) return null;
  if (value.attractImages !== undefined && (!Array.isArray(value.attractImages)
    || value.attractImages.length > 20 || !value.attractImages.every((image: unknown) =>
      record(image) && text(image.id, 36) && UUID.test(image.id)
      && text(image.url, 2_000) && image.url.startsWith("/api/bms/restaurant-kiosk/")))) return null;
  return value as RestaurantKioskMenu;
}

export function parseRestaurantKioskDetail(value: unknown): RestaurantKioskDetail | null {
  if (!record(value) || !text(value.sku, 120) || !text(value.productName)
    || !nullableText(value.size, 120) || !nullableText(value.packCode, 120)
    || typeof value.unitName !== "string" || value.unitName.length > 120
    || !amount(value.packPrice) || !Array.isArray(value.modifiers)
    || value.modifiers.length > 100) return null;
  if (!value.modifiers.every((modifier) => record(modifier) && text(modifier.code, 120)
    && text(modifier.name) && typeof modifier.priceDelta === "number"
    && Number.isFinite(modifier.priceDelta) && text(modifier.groupCode, 120)
    && text(modifier.groupName) && ["SINGLE", "MULTIPLE"].includes(modifier.selectionType as string)
    && count(modifier.minSelect, 100) && (modifier.maxSelect === null || count(modifier.maxSelect, 100))
    && typeof modifier.defaultSelected === "boolean")) return null;
  return value as RestaurantKioskDetail;
}

export function parseRestaurantKioskSubmission(value: unknown,
  expectedId?: string): RestaurantKioskSubmission | null {
  if (!record(value) || !["PENDING", "ACCEPTED", "REJECTED", "EXPIRED"].includes(value.status as string)
    || (value.rejectionReason !== undefined && !nullableText(value.rejectionReason, 500))) return null;
  const id = expectedId ?? value.submissionId;
  if (!text(id, 36) || !UUID.test(id) || (value.submissionId !== undefined && value.submissionId !== id)) return null;
  const payment = value.payment;
  if (payment !== undefined) {
    if (!record(payment) || !["NOT_AVAILABLE", "COUNTER_ONLY", "READY", "PAID", "UNAVAILABLE"]
      .includes(payment.state as string)) return null;
    if (payment.state === "READY") {
      if (value.status !== "ACCEPTED" || !amount(payment.amountDue)
        || !Array.isArray(payment.methods) || payment.methods.length !== 1
        || payment.methods[0] !== "CASH" || !Array.isArray(payment.lines)
        || payment.lines.length > 20 || !payment.lines.every((line: unknown) =>
          record(line) && text(line.name) && count(line.quantity, 99) && line.quantity > 0
          && amount(line.amount))) return null;
    }
    if (payment.state === "PAID" && (value.status !== "ACCEPTED"
      || (payment.pickupNumber !== undefined && !nullableText(payment.pickupNumber, 120))
      || (payment.pickupStatus !== undefined && payment.pickupStatus !== null
        && !["PREPARING", "READY", "COLLECTED", "CANCELLED"].includes(payment.pickupStatus as string))))
      return null;
  }
  return { ...value, submissionId: id } as RestaurantKioskSubmission;
}

export function restaurantKioskMayApplyStatus(current: RestaurantKioskSubmission["status"],
  next: RestaurantKioskSubmission["status"]): boolean {
  if (current === next) return true;
  if (current === "PENDING") return next !== "PENDING";
  return false;
}
