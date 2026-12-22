import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("a POS sale stores its request digest with the order and checks it on every replay path", () => {
  const sale = read("apps/web/lib/bms/pos.ts");
  const orders = read("apps/web/lib/bms/orders.ts");
  const migration = read("db/migrations/10.157__bms_pos_sale_request_hash.sql");
  assert.match(migration, /ADD COLUMN IF NOT EXISTS pos_sale_request_hash/);
  assert.match(orders, /posSaleRequestHash/);
  assert.match(orders, /pos_sale_request_hash/);
  assert.match(sale, /hashPosSaleRequest\(input\)/);
  assert.match(sale, /storedPosSaleHashMatches/);
  assert.match(sale, /posSaleRequestHash: reservationHash/);
  assert.match(sale, /existing\.requestHash/);
  assert.match(sale, /pending\.requestHash/);
});

test("sale request hash is stable across object key order but changes for money, stock and actor changes", async () => {
  const { hashPosSaleRequest, storedPosSaleHashMatches } = await import("../apps/web/lib/bms/posSaleRequest.ts");
  const original: any = {
    tenantId: "FAKE-tenant", deviceId: "FAKE-device", shiftId: "FAKE-shift", cashierUserId: "FAKE-cashier",
    idempotencyKey: "FAKE-key", lines: [{ sku: "FAKE-SKU", size: "M", packQty: 1 }],
    payments: [{ method: "CASH", amount: 10, cashTendered: 10 }],
  };
  const hash = hashPosSaleRequest(original);
  assert.match(hash, /^[0-9a-f]{64}$/);
  assert.equal(hashPosSaleRequest({ ...original, payments: [{ cashTendered: 10, amount: 10, method: "CASH" }] }), hash);
  assert.equal(hashPosSaleRequest({ ...original, restaurantSettlementAttemptId: "FAKE-attempt" }), hash,
    "a new server claim for the identical restaurant settlement is not a changed sale");
  for (const changed of [
    { ...original, lines: [{ sku: "FAKE-SKU", size: "M", packQty: 2 }] },
    { ...original, payments: [{ method: "CASH", amount: 11, cashTendered: 11 }] },
    { ...original, cashierUserId: "FAKE-other" },
    { ...original, shiftId: "FAKE-other-shift" },
    { ...original, couponCode: "FAKE-discount" },
  ]) assert.notEqual(hashPosSaleRequest(changed), hash);
  assert.equal(storedPosSaleHashMatches(hash, hash), true);
  assert.equal(storedPosSaleHashMatches(null, hash), false, "legacy rows require read-only recovery, not an unverified write replay");
  assert.equal(storedPosSaleHashMatches("0".repeat(64), hash), false);
});

test("unpaid kiosk digest allows cash correction only and cannot replay as a sale", async () => {
  const { hashKioskReservation, hashPosSaleRequest } = await import("../apps/web/lib/bms/posSaleRequest.ts");
  const sale: any = { retailKioskSubmissionId: "FAKE-proposal", cashierUserId: "FAKE-cashier",
    lines: [{ sku: "FAKE-item", packQty: 2 }], payments: [{ method: "CASH", amount: 100, cashTendered: 100 }] };
  const digest = hashKioskReservation(sale);
  assert.equal(hashKioskReservation({ ...sale, payments: [{ method: "CASH", amount: 120, cashTendered: 150 }] }), digest);
  assert.notEqual(hashPosSaleRequest(sale), digest);
  for (const change of [{ cashierUserId: "FAKE-other" }, { lines: [] }, { retailKioskSubmissionId: "FAKE-other" },
    { payments: [{ method: "CASH", amount: 100, ref: "changed" }] }]) {
    assert.notEqual(hashKioskReservation({ ...sale, ...change }), digest);
  }
});
