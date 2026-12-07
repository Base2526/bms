import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("../", import.meta.url);
const source = (path: string) => readFile(new URL(path, root), "utf8");

test("food/beverage proposal schema has explicit branch scope, unique retries, and no restaurant FK", async () => {
  const sql = await source("db/migrations/10.154__bms_retail_kiosk_pilot.sql");
  assert.match(sql, /CREATE TABLE IF NOT EXISTS bms_retail_kiosk_products/);
  assert.match(sql, /PRIMARY KEY \(tenant_id, location_id, product_sku\)/);
  assert.match(sql, /UNIQUE \(tenant_id, kiosk_id, idempotency_key\)/);
  assert.match(sql, /UNIQUE \(tenant_id, order_id\)/);
  assert.match(sql, /FOREIGN KEY \(tenant_id, location_id, kiosk_id\)/);
  assert.match(sql, /FORCE ROW LEVEL SECURITY/);
  assert.match(sql, /bms\.retail_kiosk_token_hash/);
  assert.match(sql, /bms\.retail_kiosk_device_hash/);
  assert.match(sql, /bms_retail_kiosk_submissions_revisions/);
  assert.match(sql, /DROP POLICY IF EXISTS %I ON %I/);
  assert.match(sql, /to_jsonb\(OLD\) - 'credential_hash' - 'pin_hash'/);
  assert.doesNotMatch(sql, /REFERENCES bms_restaurant_(checks|kiosks)|RESTAURANT_POS|kitchen/i);
});

test("public request route is bounded and cannot sell, set scope, or reuse a device credential", async () => {
  const route = await source("apps/web/app/api/bms/retail-kiosk/[token]/route.ts");
  const service = await source("apps/web/lib/bms/retailKiosk.ts");
  assert.match(route, /readRestaurantKioskJson\(req\)/);
  assert.match(route, /checkRestaurantKioskRateLimit/);
  assert.match(route, /publicErrorMessage\(/);
  assert.doesNotMatch(route, /recordPosSale|tenantId:\s*body|locationId:\s*body|x-kiosk-device-token/);
  assert.match(service, /business_archetype='food_beverage'/);
  assert.match(service, /bms_retail_kiosk_products/);
  assert.match(service, /s\.surface='RETAIL_POS' AND s\.enabled/);
  assert.match(service, /resolveStockConsumptionInTx\(client, scope\.tenantId/);
  assert.match(service, /stockNeeds\.set\(identity/);
  assert.match(service, /products\.rows\.length > 100/);
  assert.match(service, /SELECT 1 FROM bms_retail_kiosks[^`]*FOR UPDATE/);
  assert.match(service, /beginTenantTx\(client, scope\.tenantId\)/);
  const devices = await source("apps/web/lib/bms/retailKioskDevices.ts");
  assert.match(devices, /bms_retail_kiosk_devices[^\x60]*active FOR UPDATE/);
  assert.doesNotMatch(service, /bms_restaurant_checks|sendRestaurantKitchenRound/);
});

test("POS review uses cashier PIN and sale links the exact order in settlement", async () => {
  const route = await source("apps/web/app/api/pos/retail-kiosk/route.ts");
  const link = await source("apps/web/lib/bms/retailKioskSaleLink.ts");
  const service = await source("apps/web/lib/bms/retailKiosk.ts");
  const pos = await source("apps/web/lib/bms/pos.ts");
  assert.match(route, /authenticateRestaurantMutation\(req, body, "pos\.sell"\)/);
  assert.match(route, /withRetailKioskSaleLock/);
  assert.match(service, /pg_try_advisory_lock/);
  assert.match(route, /recordPosSale\(/);
  assert.match(route, /retailKioskSaleKey\(submissionId\)/);
  assert.match(route, /retailKioskSaleQuoteStep\(\{ quoteChanged: proposal\.quoteChanged/);
  // A sale-step confirmation is persisted before POS builds the PENDING bill from that quote.
  assert.match(route, /step === "RECORD_CONFIRMATION"[\s\S]*?confirmRetailKioskSaleQuote\([\s\S]*?recordPosSale\(/);
  assert.match(route, /action === "cancel"[\s\S]*?withRetailKioskSaleLock[\s\S]*?cancelAcceptedRetailKiosk\(/);
  assert.match(service, /confirmedFingerprint: input\.confirmedFingerprint/);
  assert.match(link, /FROM bms_order_items/);
  assert.match(link, /retailKioskOrderLinesMatch\(row\.items, actual\.rows\)/);
  assert.match(link, /status='SOLD',order_id=\$4/);
  assert.match(link, /INSERT INTO bms_audit_log/);
  assert.match(pos, /await linkRetailKioskSaleInTx\(client/);
  assert.match(pos, /startsWith\("retail-kiosk:"\) && !input\.retailKioskSubmissionId/);
  assert.match(pos, /await linkRetailKioskSaleInTx\(client[\s\S]*?await client\.query\("COMMIT"\)/);
  assert.match(pos, /if \(!input\.retailKioskSubmissionId\) await cancelOrder\(tenantId, orderId\)/);
});

test("guest observes accepted-to-sold transitions and staff confirms the viewed quote", async () => {
  const guest = await source("apps/web/app/(kiosk)/retail-kiosk/[token]/page.tsx");
  const panel = await source("apps/web/components/pos/RetailKioskPanel.tsx");
  assert.match(guest, /retailKioskShouldPoll\(status\.status\)/);
  const activeCode = guest.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");
  assert.match(activeCode, /parseRetailKioskMenu\(await readKioskGuestJson\(response\)\)/);
  assert.match(activeCode, /parseRetailKioskRequestStatus\(await readKioskGuestJson\(response\), submissionId\)/);
  assert.match(activeCode, /retailKioskMayApplyStatus\(current\.status, next\.status\)/);
  assert.match(activeCode, /session !== sessionVersion\.current/);
  assert.match(activeCode, /setPrivacyHold\(true\)/);
  assert.match(activeCode, /if \(privacyHold\) return <main/);
  assert.doesNotMatch(activeCode, /if \(idleExpiredDuringAttempt\.current\) \{ reset\(\); return; \}/);
  assert.match(activeCode, /if \(idleExpiredDuringAttempt\.current\) return;/);
  assert.match(activeCode, /AbortSignal\.timeout\(8000\)/);
  assert.match(activeCode, /retailKioskSubmitFailure\(response\.status, body\)/);
  assert.match(panel, /confirmedFingerprint/);
  assert.match(panel, /body\.quoteFingerprint/);
});
