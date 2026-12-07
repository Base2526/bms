import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { kioskQuoteChanged, kioskReviewFingerprint, kioskSubmissionFingerprint,
  kioskSubmissionReplayMatches, normalizeKioskRequestCode } from "../apps/web/lib/bms/restaurantKioskReview.ts";
import { KIOSK_BODY_MAX_BYTES, readRestaurantKioskJson } from "../apps/web/lib/bms/restaurantKioskRequestBody.ts";
import { restaurantMenuStartingPrice } from "../apps/web/lib/bms/restaurantMenuStartingPrice.ts";
import { checkRestaurantKioskRateLimit } from "../apps/web/lib/bms/restaurantKioskEdge.ts";

const root = new URL("../", import.meta.url);
const read = (path: string) => readFile(new URL(path, root), "utf8");
const code = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/^[ \t]*\/\/.*$/gm, "").replace(/^[ \t]*--.*$/gm, "");
/** Source slice between two anchors; a missing anchor fails instead of yielding a vacuous slice. */
const between = (source: string, start: string, end: string) => {
  const from = source.indexOf(start);
  assert.ok(from >= 0, `anchor not found: ${start}`);
  const to = source.indexOf(end, from + start.length);
  assert.ok(to > from, `anchor not found after ${start}: ${end}`);
  return source.slice(from, to);
};

test("review quote fingerprints change with priced lines, branch and service mode", () => {
  const base = kioskReviewFingerprint("branch-1", "TAKEAWAY", "priced-lines-1");
  assert.match(base, /^[0-9a-f]{64}$/);
  assert.equal(base, kioskReviewFingerprint("branch-1", "TAKEAWAY", "priced-lines-1"));
  assert.notEqual(base, kioskReviewFingerprint("branch-2", "TAKEAWAY", "priced-lines-1"));
  assert.notEqual(base, kioskReviewFingerprint("branch-1", "DINE_IN", "priced-lines-1"));
  assert.notEqual(base, kioskReviewFingerprint("branch-1", "TAKEAWAY", "priced-lines-2"));
});

test("assisted proposal replay binds the key to branch, mode, items and quote version", async () => {
  const items = [{ sku: "RICE", size: null, packCode: null, packQty: 1,
    modifierCodes: ["EGG"], kitchenNote: null }];
  const request = { locationId: "branch-1", serviceMode: "TAKEAWAY" as const,
    items, quoteVersion: 1, quoteFingerprint: "catalog-quote-v1" };
  const fingerprint = kioskSubmissionFingerprint(request);
  assert.match(fingerprint, /^[0-9a-f]{64}$/);
  assert.equal(kioskSubmissionFingerprint(request), fingerprint);
  for (const changed of [
    { ...request, locationId: "branch-2" },
    { ...request, serviceMode: "DINE_IN" as const },
    { ...request, quoteFingerprint: "catalog-quote-v2" },
    { ...request, quoteVersion: 2 },
    { ...request, items: [{ ...items[0], packQty: 2 }] },
    { ...request, items: [{ ...items[0], modifierCodes: ["CHEESE"] }] },
  ]) assert.notEqual(kioskSubmissionFingerprint(changed), fingerprint);
  const oldClientRequest = { locationId: request.locationId, serviceMode: request.serviceMode,
    items: request.items, quoteFingerprint: request.quoteFingerprint };
  assert.notEqual(kioskSubmissionFingerprint(oldClientRequest), fingerprint);
  assert.equal(kioskSubmissionFingerprint(oldClientRequest), kioskSubmissionFingerprint({ ...oldClientRequest }));
  assert.equal(kioskSubmissionReplayMatches({ requestFingerprint: fingerprint,
    serviceMode: "TAKEAWAY", items }, { requestFingerprint: fingerprint,
    serviceMode: "TAKEAWAY", items: [] }), true);
  assert.equal(kioskSubmissionReplayMatches({ requestFingerprint: fingerprint,
    serviceMode: "TAKEAWAY", items }, { requestFingerprint: "0".repeat(64),
    serviceMode: "TAKEAWAY", items }), false);
  assert.equal(kioskSubmissionReplayMatches({ requestFingerprint: fingerprint,
    serviceMode: "TAKEAWAY", items }, { requestFingerprint: null,
    serviceMode: "TAKEAWAY", items: items.map((item) => ({ ...item, submittedQuote: {} })) }), true);
  assert.equal(kioskSubmissionReplayMatches({ requestFingerprint: fingerprint,
    serviceMode: "TAKEAWAY", items }, { requestFingerprint: null,
    serviceMode: "DINE_IN", items }), false);
  assert.equal(kioskSubmissionReplayMatches({ requestFingerprint: fingerprint,
    serviceMode: "TAKEAWAY", items }, { requestFingerprint: null,
    serviceMode: "TAKEAWAY", items: [{ ...items[0], packQty: 2 }] }), false);
  const migration = code(await read("db/migrations/10.156__bms_restaurant_kiosk_request_fingerprint_and_qr_gate.sql"));
  const service = code(await read("apps/web/lib/bms/restaurantKiosk.ts"));
  assert.match(migration, /ADD COLUMN IF NOT EXISTS request_fingerprint TEXT/);
  assert.match(migration, /restaurant_kiosk_qr_enabled BOOLEAN NOT NULL DEFAULT FALSE/);
  assert.match(service, /ON CONFLICT \(tenant_id, kiosk_id, idempotency_key\) DO NOTHING/);
  assert.equal((service.match(/kioskSubmissionReplayMatches\(/g) ?? []).length, 2);
  assert.match(service, /input\.expectedQuoteVersion !== 1/);
  const route = code(await read("apps/web/app/api/bms/restaurant-kiosk/[token]/route.ts"));
  const android = code(await read("apps/kiosk-android/app/src/main/java/com/jachoei/bms/kiosk/RestaurantKioskGuest.kt"));
  assert.match(route, /expectedQuoteVersion: body\.quoteVersion/);
  assert.match(android, /\.put\("quoteVersion", quote\.version\)/);
});

test("kiosk schema is branch-bound, tenant-isolated and idempotent", async () => {
  const migration = code(await read("db/migrations/10.144__bms_restaurant_kiosk_ordering.sql"));
  const hardened = code(await read("db/migrations/10.145__bms_restaurant_kiosk_rls_scope.sql"));
  assert.match(migration, /UNIQUE \(token_hash\)/);
  assert.match(migration, /uq_bms_restaurant_kiosks_active_branch/);
  assert.match(migration, /UNIQUE \(tenant_id, kiosk_id, idempotency_key\)/);
  assert.match(migration, /FOREIGN KEY \(tenant_id, location_id\)/);
  assert.match(migration, /UNIQUE \(tenant_id, location_id, id\)/);
  assert.match(migration, /FOREIGN KEY \(tenant_id, location_id, kiosk_id\)/);
  assert.match(migration, /FOREIGN KEY \(tenant_id, location_id, check_id\)/);
  assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
  assert.match(migration, /GRANT SELECT, INSERT, UPDATE ON bms_restaurant_kiosks, bms_restaurant_kiosk_submissions TO bms_app/);
  assert.match(hardened, /bms\.kiosk_token_hash/);
  assert.match(hardened, /bms_restaurant_kiosk_submissions_tenant_isolation/);
  assert.doesNotMatch(hardened, /COALESCE\(NULLIF\(current_setting\('bms\.tenant_id'/);
});

test("desktop kiosk multi-device migration and manager API keep per-device authority", async () => {
  const original = code(await read("db/migrations/10.146__bms_restaurant_kiosk_desktop_devices.sql"));
  const multiple = code(await read("db/migrations/10.150__bms_restaurant_kiosk_multiple_devices.sql"));
  const service = code(await read("apps/web/lib/bms/restaurantKioskDevices.ts"));
  const route = code(await read("apps/web/app/api/bms/restaurant-kiosk-devices/route.ts"));
  assert.match(original, /UNIQUE \(credential_hash\)/);
  assert.match(original, /FOREIGN KEY \(tenant_id, location_id\)/);
  assert.match(original, /FORCE ROW LEVEL SECURITY/);
  assert.match(original, /to_jsonb\(OLD\) - 'credential_hash' - 'pin_hash'/);
  assert.match(multiple, /DROP INDEX IF EXISTS uq_bms_restaurant_kiosk_devices_active_branch/);
  assert.doesNotMatch(multiple, /DROP (TABLE|POLICY|TRIGGER)|ALTER TABLE/);
  assert.match(service, /ORDER BY active DESC, created_at DESC, id DESC LIMIT \$3 OFFSET \$4/);
  assert.match(service, /SELECT id FROM bms_locations WHERE tenant_id = \$1 AND id = \$2 AND active FOR UPDATE/);
  assert.match(service, /newCredential\(\) \{ return `bmsk_\$\{randomBytes\(32\)/);
  assert.doesNotMatch(between(service, "export async function issueKioskDesktopDevice", "export async function manageKioskDesktopDevice"), /existing\.rowCount|rotateRestaurantKiosk/);
  assert.match(route, /authorizeAdminRoute\("restaurant\.floor\.manage"\)/);
  assert.match(route, /userCanAccessLocation\(auth\.tenantId/);
  assert.match(route, /body\.confirmed !== true/);
  assert.match(route, /listKioskDesktopDevices\(access\.auth\.tenantId, locationId, Number\(pageText\)\)/);
  assert.doesNotMatch(route, /tenantId:\s*body|credential_hash|pin_hash/);
});

test("public kiosk can only read the restaurant menu and create bounded proposals", async () => {
  const service = code(await read("apps/web/lib/bms/restaurantKiosk.ts"));
  const restaurantMenu = code(await read("apps/web/lib/bms/restaurantPos.ts"));
  const route = code(await read("apps/web/app/api/bms/restaurant-kiosk/[token]/route.ts"));
  assert.match(service, /kiosk\.token_hash = \$1 AND kiosk\.active/);
  assert.match(service, /business_archetype !== "restaurant"/);
  assert.match(service, /surface: "RESTAURANT_POS"/);
  assert.match(restaurantMenu, /SELECT p\.sku, p\.name, p\.category, p\.price/);
  assert.match(service, /category: item\.category/);
  assert.match(service, /normalizeSubmissionItems\(input\.items\)/);
  assert.match(service, /quoteRestaurantKioskItems\(kiosk\.tenantId, kiosk\.locationId, items\)/);
  assert.match(service, /status = 'PENDING' AND submitted_at <= now\(\) - interval '30 minutes'/);
  assert.match(service, /submitted_at > now\(\) - interval '24 hours'/);
  assert.match(service, /status = 'PENDING'\s+AND submitted_at > now\(\) - interval '30 minutes'/);
  assert.match(service, /ON CONFLICT \(tenant_id, kiosk_id, idempotency_key\) DO NOTHING/);
  assert.match(service, /beginTenantTx\(client, kiosk\.tenantId\)/);
  assert.match(route, /checkRestaurantKioskRateLimit\(token, action, ceiling\)/);
  assert.match(route, /readRestaurantKioskJson\(req\)/);
  assert.match(route, /publicErrorMessage\(/);
  assert.match(route, /restaurantKioskSubmissionStatus\(token, submissionId\),\s*\{ headers: \{ "cache-control": "no-store" \} \}/);
  assert.doesNotMatch(route, /tenantId:\s*body|locationId:\s*body|checkId:\s*body/);
  assert.doesNotMatch(route, /recordPosSale|sendRestaurantKitchenRound|openRestaurantCheck/);
});

test("native pairing reads bounded branch identity without loading a full catalog", async () => {
  const restaurant = code(await read("apps/web/app/api/bms/restaurant-kiosk/[token]/route.ts"));
  const retail = code(await read("apps/web/app/api/bms/retail-kiosk/[token]/route.ts"));
  assert.match(restaurant, /req\.nextUrl\.searchParams\.get\("identity"\) === "1"/);
  assert.match(restaurant, /restaurantKioskScope\(token\)/);
  assert.match(retail, /req\.nextUrl\.searchParams\.get\("identity"\) === "1"/);
  assert.match(retail, /retailKioskScope\(token\)/);
  for (const route of [restaurant, retail]) {
    assert.match(route, /storeName: scope\.storeName, locationName: scope\.locationName/);
    assert.match(route, /"cache-control": "no-store"/);
  }
});

test("public kiosk treats unexpected server failures as uncertain rather than definite rejection", async () => {
  const route = code(await read("apps/web/app/api/bms/restaurant-kiosk/[token]/route.ts"));
  const catches = [...route.matchAll(/catch \(error\) \{([\s\S]*?)\n  \}/g)].map((match) => match[1]);
  assert.equal(catches.length, 3, "menu/status, body parser, and submission should handle errors separately");
  for (const failure of [catches[0], catches[2]]) {
    assert.match(failure, /if \(!\(error instanceof RestaurantCheckError\)\) throw error;/,
      "an unexpected failure must reach the 500 handler so the browser preserves its request key");
  }
});

test("proposal outcome log correlates a request without copying its secret or item payload", async () => {
  const service = code(await read("apps/web/lib/bms/restaurantKiosk.ts"));
  const logger = between(service, "function logProposalOutcome", "function digest");
  assert.match(logger, /correlationId: result\.submissionId\.slice\(0, 8\)\.toUpperCase\(\)/);
  assert.match(logger, /status: result\.status/);
  assert.match(logger, /replayed: result\.replayed/);
  assert.doesNotMatch(logger, /tenantId:|locationId:|kioskId:/);
  assert.doesNotMatch(logger, /input\.token|idempotencyKey|items:|kitchenNote|credential|pin/i);
  assert.match(service, /await client\.query\("COMMIT"\);\s*const result = \{ submissionId: row\.id/);
});

test("shift handoff pauses only new branch proposals and keeps the URL/device intact", async () => {
  const kiosk = code(await read("apps/web/lib/bms/restaurantKiosk.ts"));
  const shifts = code(await read("apps/web/lib/bms/pos.ts"));
  const readiness = code(await read("apps/web/lib/bms/restaurantKioskReadiness.ts"));
  const page = code(await read("apps/web/app/(kiosk)/kiosk/[token]/page.tsx"));
  const posPage = code(await read("apps/web/app/(pos)/pos/restaurant/page.tsx"));
  const route = code(await read("apps/web/app/api/bms/restaurant-kiosk/[token]/route.ts"));
  assert.match(readiness, /tenant_id = \$1 AND location_id = \$2 AND status = 'OPEN'/);
  assert.match(readiness, /pg_advisory_xact_lock/);
  assert.match(kiosk, /lockKioskShiftReadinessInTx\(client, kiosk\.tenantId, kiosk\.locationId\)/);
  assert.match(kiosk, /kioskOpenShiftCountInTx\(client, kiosk\.tenantId, kiosk\.locationId\) === 0/);
  assert.match(kiosk, /status = 'PENDING'[\s\S]*submitted_at > now\(\) - interval '30 minutes'\) AS pending_count/);
  assert.match(kiosk, /"KIOSK_PAUSED"/);
  assert.match(shifts, /lockKioskShiftReadinessInTx\(client, tenantId, device\.rows\[0\]\.location_id\)/);
  assert.match(shifts, /lockKioskShiftReadinessInTx\(client, input\.tenantId, open\.rows\[0\]\.location_id\)/);
  assert.match(page, /window\.setInterval\(refreshMenu, 10_000\)/);
  assert.match(page, /readiness !== "READY"/);
  assert.match(posPage, /if \(actionName === "CLOSE"\) lockOperator\(\)/);
  assert.match(route, /\["KIOSK_PAUSED", "QUOTE_CHANGED", "IDEMPOTENCY_MISMATCH", "KIOSK_UNAVAILABLE"\]\.includes\(error\.code\)/);
  const close = between(shifts, "export async function closePosShift", "export type PosSaleLine");
  assert.doesNotMatch(close, /bms_restaurant_kiosks|bms_restaurant_kiosk_devices|bms_restaurant_kiosk_submissions/);
});

test("public kiosk body parser rejects oversized, malformed and invalid UTF-8 bodies", async () => {
  for (const file of ["apps/web/Caddyfile.server", "apps/web/Caddyfile.local"]) {
    const ingress = await read(file);
    assert.match(ingress, /@restaurantKiosk path \/api\/bms\/restaurant-kiosk\/\*/);
    assert.match(ingress, /\/api\/bms\/restaurant-kiosk-device(?:s)?/);
    assert.match(ingress, /request_body @restaurantKiosk \{\s*max_size 32KB\s*\}/);
  }
  const encode = (text: string) => new TextEncoder().encode(text);
  const request = (chunks: Uint8Array[], headers: Record<string, string> = {}) => new Request("http://localhost/kiosk", {
    method: "POST", headers, duplex: "half",
    body: new ReadableStream<Uint8Array>({ start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    } }),
  } as RequestInit);
  assert.deepEqual(await readRestaurantKioskJson(request([encode('{"action":"submit"}')])), { action: "submit" });
  await assert.rejects(() => readRestaurantKioskJson(request([encode("x".repeat(KIOSK_BODY_MAX_BYTES + 1))])), /BODY_TOO_LARGE/);
  await assert.rejects(() => readRestaurantKioskJson(request([encode("x".repeat(KIOSK_BODY_MAX_BYTES + 1))], { "content-length": "2" })), /BODY_TOO_LARGE/);
  await assert.rejects(() => readRestaurantKioskJson(request([encode("{}")], { "content-length": String(KIOSK_BODY_MAX_BYTES + 1) })), /BODY_TOO_LARGE/);
  await assert.rejects(() => readRestaurantKioskJson(request([encode("[]")])), /INVALID_JSON/);
  await assert.rejects(() => readRestaurantKioskJson(request([new Uint8Array([0xff])])), /INVALID_JSON/);
});

test("staff review enforces PIN, permission and one check/kitchen transaction", async () => {
  const route = code(await read("apps/web/app/api/pos/restaurant/kiosk/route.ts"));
  const service = code(await read("apps/web/lib/bms/restaurantPos.ts"));
  const accept = between(service, "export async function acceptRestaurantKioskSubmission", "export async function moveRestaurantCheck");
  assert.match(route, /authenticateRestaurantMutation\(req, body,/);
  assert.match(route, /"restaurant\.floor\.manage" : "pos\.sell"/);
  assert.match(route, /deviceId: auth\.device\.id, shiftId: auth\.shift\.id/);
  assert.match(accept, /beginTenantTx\(client, input\.tenantId/);
  assert.match(accept, /service_mode = 'DINE_IN' AND status = 'OPEN'/);
  assert.match(accept, /openRestaurantCheckInTx\(client/);
  assert.match(accept, /sendRestaurantKitchenRoundInTx\(client/);
  assert.match(accept, /quote\.fingerprint !== input\.quoteFingerprint/);
  assert.match(accept, /selected\.table_id !== input\.expectedTableId/);
  assert.match(accept, /restaurant\.kiosk\.accept/);
  assert.match(accept, /client\.query\("ROLLBACK"\)/);
  assert.doesNotMatch(accept, /recordPosSale\(/);
});

test("price evidence survives JSONB key reordering and catches changes", () => {
  const current = { lines: [{ sku: "FOOD", productName: "Rice", size: "L", packCode: "BASE", packQty: 2,
    basePrice: 80, unitPrice: 90, lineAmount: 180, modifierCatalogFingerprint: "catalog-v1",
    modifiers: [{ code: "EGG", name: "Egg", priceDelta: 10 }] }] };
  const jsonbOrder = JSON.parse('{"modifiers":[{"priceDelta":10,"name":"Egg","code":"EGG"}],"lineAmount":180,"unitPrice":90,"basePrice":80,"modifierCatalogFingerprint":"catalog-v1","sku":"FOOD","productName":"Rice","size":"L","packCode":"BASE","packQty":2}');
  assert.equal(kioskQuoteChanged([jsonbOrder], current), false);
  assert.equal(kioskQuoteChanged([{ ...jsonbOrder, lineAmount: 200 }], current), true);
  assert.equal(kioskQuoteChanged([{ ...jsonbOrder, modifiers: [{ code: "EGG", name: "Egg", priceDelta: 15 }] }], current), true);
  assert.equal(kioskQuoteChanged([{ ...jsonbOrder, modifierCatalogFingerprint: "catalog-v2" }], current), true);
  assert.equal(kioskQuoteChanged([{ ...jsonbOrder, modifiers: [{ code: "EGG", name: "New egg", priceDelta: 10 }] }], current), true);
  assert.equal(kioskQuoteChanged([{ ...jsonbOrder, productName: "New rice" }], current), true);
  assert.equal(kioskQuoteChanged([null], current), true);
});

test("starting menu price excludes an unavailable cheap size without hiding recipe sizes", () => {
  const variants = [{ size: "S", available: 0, price: 50 }, { size: "L", available: 4, price: 80 }];
  const direct = restaurantMenuStartingPrice({ variants, stockPolicy: "DIRECT", temporarilyUnavailable: false, fallbackPrice: 40 });
  assert.equal(direct.price, 80);
  assert.deepEqual(direct.choices.map((size) => size.sellable), [false, true]);
  const recipe = restaurantMenuStartingPrice({ variants, stockPolicy: "RECIPE", temporarilyUnavailable: false, fallbackPrice: 40 });
  assert.equal(recipe.price, 50);
  assert.deepEqual(recipe.choices.map((size) => size.sellable), [true, true]);
  const soldOut = restaurantMenuStartingPrice({ variants, stockPolicy: "RECIPE", temporarilyUnavailable: true, fallbackPrice: 40 });
  assert.deepEqual(soldOut.choices.map((size) => size.sellable), [false, false]);
  assert.equal(restaurantMenuStartingPrice({ variants: [variants[1]], stockPolicy: "DIRECT", temporarilyUnavailable: false, fallbackPrice: 40 }).price, 80);
});

test("kiosk admission is fleet-wide, ignores spoofable forwarded IP and fails closed", async () => {
  const keys: string[] = [];
  const allow = async (key: string, limit: number) => {
    keys.push(`${key}:${limit}`);
    return { ok: true, remaining: limit - 1, retryAfter: 0 };
  };
  const token = "A".repeat(43);
  assert.deepEqual(await checkRestaurantKioskRateLimit(token, "submit", 10, allow), { status: 200, retryAfter: 0 });
  assert.equal(keys.length, 2);
  assert.match(keys[0], /:fleet:1200$/);
  assert.match(keys[1], /:token:[0-9a-f]{64}:10$/);
  assert.ok(keys.every((key) => !key.includes("x-forwarded-for") && !key.includes("198.51.100.1")));
  assert.deepEqual(await checkRestaurantKioskRateLimit(token, "submit", 10, async () => null), { status: 503, retryAfter: 1 });
  assert.deepEqual(await checkRestaurantKioskRateLimit(token, "submit", 10, async () => { throw new Error("Redis down"); }), { status: 503, retryAfter: 1 });
  assert.deepEqual(await checkRestaurantKioskRateLimit(token, "submit", 10, async () => ({ ok: false, remaining: 0, retryAfter: 12 })), { status: 429, retryAfter: 12 });
});

test("malformed public tokens and device credentials never charge the shared fleet bucket", async () => {
  const keys: string[] = [];
  const allow = async (key: string, limit: number) => {
    keys.push(key);
    return { ok: true, remaining: limit - 1, retryAfter: 0 };
  };
  for (const junk of ["", "token", "A".repeat(42), "A".repeat(44), `${"A".repeat(42)}=`, "bmsk_short", "../x"])
    assert.deepEqual(await checkRestaurantKioskRateLimit(junk, "menu", 20, allow), { status: 410, retryAfter: 0 });
  assert.equal(keys.length, 0, "a junk token must be refused before any shared counter is touched");
  assert.equal((await checkRestaurantKioskRateLimit(`bmsk_${"b".repeat(43)}`, "device:bind", 20, allow)).status, 200);
  for (const route of ["apps/web/app/api/bms/restaurant-kiosk/[token]/route.ts",
    "apps/web/app/api/bms/retail-kiosk/[token]/route.ts",
    "apps/web/app/api/bms/restaurant-kiosk/[token]/attract/[id]/route.ts"]) {
    assert.match(code(await read(route)), /\.status === 410/, `${route} must map a malformed token to 410`);
  }
  for (const route of ["apps/web/app/api/bms/restaurant-kiosk-device/route.ts",
    "apps/web/app/api/bms/retail-kiosk-device/route.ts"]) {
    assert.match(code(await read(route)), /result\.status === 410\) return NextResponse\.json\([\s\S]{0,120}status: 401/,
      `${route} must map a malformed credential to 401`);
  }
});

test("submit failures carry codes that separate 'nothing created' from 'proposal exists'", async () => {
  const service = code(await read("apps/web/lib/bms/restaurantKiosk.ts"));
  const route = code(await read("apps/web/app/api/bms/restaurant-kiosk/[token]/route.ts"));
  assert.equal((service.match(/"IDEMPOTENCY_MISMATCH"\)/g) ?? []).length, 4,
    "both replay paths label payload and device mismatches");
  assert.equal((service.match(/"ตรวจเครื่อง Kiosk ไม่ผ่าน", "KIOSK_DEVICE_UNAVAILABLE"\)/g) ?? []).length, 3);
  assert.doesNotMatch(service, /"ตรวจเครื่อง Kiosk ไม่ผ่าน", "KIOSK_UNAVAILABLE"/);
  assert.match(route, /error\.code === "KIOSK_DEVICE_UNAVAILABLE" \? "DEVICE_UNAVAILABLE"/);
  assert.match(route, /"IDEMPOTENCY_MISMATCH"/);
  assert.match(route, /x-kiosk-device-token"\) \|\| undefined/);
  const android = await read("apps/kiosk-android/app/src/main/java/com/jachoei/bms/kiosk/RestaurantKioskApi.kt");
  assert.match(android, /"IDEMPOTENCY_MISMATCH"\)\s*\n\s*throw KioskApiError\("IDEMPOTENCY_MISMATCH"\)/);
});

test("a rate-limited retry keeps the exact saved request body and key", async () => {
  const page = code(await read("apps/web/app/(kiosk)/kiosk/[token]/page.tsx"));
  const api = page.slice(page.indexOf("async function api<T>"), page.indexOf("export default function"));
  assert.ok(api.length > 100, "api() helper must be found");
  assert.match(api, /restaurantKioskSubmitFailure\(response\.status, parsed\)/);
  assert.match(api, /failure === "REJECTED"[\s\S]*throw new KioskRejectedError/);
  assert.match(api, /response\.status === 429 \? "กรุณารอสักครู่แล้วลองใหม่"/);
});

test("request-code lookup accepts only a bounded UUID prefix or full id", () => {
  assert.equal(normalizeKioskRequestCode(" ABCDEF12 "), "abcdef12");
  assert.equal(normalizeKioskRequestCode(""), "");
  assert.throws(() => normalizeKioskRequestCode("123"));
  assert.throws(() => normalizeKioskRequestCode("abcdef12%"));
  assert.throws(() => normalizeKioskRequestCode("abcdef12' OR 1=1"));
});

test("rotation and disable expire unreviewed proposals without exposing the old token", async () => {
  const service = code(await read("apps/web/lib/bms/restaurantKiosk.ts"));
  const issue = between(service, "export async function issueRestaurantKiosk", "export async function restaurantKioskState");
  assert.match(issue, /randomBytes\(32\)\.toString\("base64url"\)/);
  assert.match(issue, /SET status = 'EXPIRED'/);
  assert.match(issue, /restaurant\.kiosk\.disable/);
  assert.match(issue, /restaurant\.kiosk\.rotate/);
  assert.doesNotMatch(issue, /SELECT[^`]*token_hash[^`]*RETURNING token_hash/);
});

test("customer and operator surfaces expose both modes and clear shared-screen state", async () => {
  const page = code(await read("apps/web/app/(kiosk)/kiosk/[token]/page.tsx"));
  const pos = code(await read("apps/web/app/(pos)/pos/restaurant/page.tsx"));
  const providers = code(await read("apps/web/app/ClientProviders.tsx"));
  assert.match(page, /setMode\("TAKEAWAY"\)/);
  assert.match(page, /setMode\("DINE_IN"\)/);
  assert.match(page, /idleTimer\.current = setTimeout\(\(\) => \{/);
  assert.match(page, /idleExpiredWhileSubmitting\.current = true/);
  assert.doesNotMatch(page, /if \(idleExpiredWhileSubmitting\.current\) \{ reset\(\); return; \}/);
  assert.match(page, /if \(idleExpiredWhileSubmitting\.current\) return;/);
  assert.match(page, /submitAttempt\.current \|\|= \{ body: JSON\.stringify\(\{/);
  assert.match(page, /body: submitAttempt\.current\.body/);
  assert.match(page, /cause instanceof KioskRejectedError/);
  assert.match(pos, /screen === "KIOSK"/);
  assert.match(pos, /badge: pendingKioskSubmissions\.length/);
  assert.match(providers, /pathname\.startsWith\("\/kiosk\/"\)/);
});

test("a failed Mobile kiosk poll shows an unknown count, not zero waiting", async () => {
  const screen = code(await read("apps/mobile/src/screens/operations/OperationsScreen.tsx"));
  assert.match(screen, /const kioskCountLabel = kioskError \? '\?' : String\(pendingKioskCount\);/);
  assert.doesNotMatch(screen, /\$\{pendingKioskCount\}/);
  assert.equal((screen.match(/kioskCountLabel/g) ?? []).length, 4);
});

test("the POS kiosk REST route rejects malformed request, check and table ids before any service call", async () => {
  const route = code(await read("apps/web/app/api/pos/restaurant/kiosk/route.ts"));
  const post = between(route, "async function handlePOST", "if (action === \"preview\")");
  assert.match(post, /if \(!UUID\.test\(submissionId\)\) return NextResponse\.json\([^)]*\{ status: 400 \}\)/);
  assert.match(post, /for \(const field of \["checkId", "expectedTableId"\] as const\)/);
  assert.match(route, /const UUID = \/\^\[0-9a-f\]\{8\}-/);
});

test("an idle reset returns both customer screens to Thai for the next guest", async () => {
  const restaurant = code(await read("apps/web/app/(kiosk)/kiosk/[token]/page.tsx"));
  const reset = between(restaurant, "const reset = useCallback(() => {", "}, []);");
  assert.match(reset, /setLang\("th"\); setKeyboardLanguage\("th"\);/);
  const retail = code(await read("apps/web/app/(kiosk)/retail-kiosk/[token]/page.tsx"));
  assert.match(between(retail, "function reset() {", "const resetRef = useRef(reset)"), /setLang\?\.\("th"\)/);
});

test("restaurant guest validates every successful network reply and masks an uncertain idle session", async () => {
  const page = code(await read("apps/web/app/(kiosk)/kiosk/[token]/page.tsx"));
  assert.match(page, /parseRestaurantKioskMenu\(data\)/);
  assert.match(page, /parseRestaurantKioskDetail\(rawDetail\)/);
  assert.match(page, /parseRestaurantKioskSubmission\(rawResult\)/);
  assert.match(page, /parseRestaurantKioskSubmission\(state, submission\.submissionId\)/);
  assert.match(page, /readKioskGuestJson\(response\)/);
  assert.match(page, /AbortSignal\.timeout\(8000\)/);
  const idle = between(page, "idleTimer.current = setTimeout(() => {", "}, 120_000);");
  assert.match(idle, /submitAttempt\.current[\s\S]*setPrivacyHold\(true\)/);
  assert.doesNotMatch(idle, /submitAttempt\.current = null/);
  assert.match(page, /if \(privacyHold\) return <main/);
});

test("Android WebView does not infer URL rotation from an unverified document HTTP status", async () => {
  const activity = code(await read("apps/kiosk-android/app/src/main/java/com/jachoei/bms/kiosk/KioskActivity.kt"));
  const callback = between(activity, "override fun onReceivedHttpError", "override fun onReceivedError");
  assert.doesNotMatch(callback, /showRecovery\("URL_UNAVAILABLE"\)/);
  assert.match(callback, /guestPageState = guestPageState\.onMainFrameFailure\(\)/);
  assert.match(callback, /coverGuest\(/);
});
