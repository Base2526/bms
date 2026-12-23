// =============================================================
// What a sale or deposit became, asked by its key after the answer was lost
// -------------------------------------------------------------
// The register asks before it resends. The answer must survive a shift change and must never
// describe another register's bill. Found 2026-12-23 (full-system recheck, F1-3 to F1-5).
//
// Run: cd apps/web && npm run test:db:suite -- pos-sale-attempt-lookup
// =============================================================
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { query } from "../apps/web/lib/db.ts";
import { closePosShift, findPosSaleAttempt, openPosShift, recordPosSale, recoverPosSaleByIdempotencyKey } from "../apps/web/lib/bms/pos.ts";
import { withCostingFixture } from "./testing/restaurantCostingFixture.mts";

test("the lookup finds this register's sale or deposit in any shift, and nothing else", () => withCostingFixture(async f => {
  await f.product("FAKE-LOOKUP");
  const reg = await f.register();
  const base = { tenantId: f.tenant, deviceId: reg.device, shiftId: reg.shift, cashierUserId: f.actor,
    lines: [{ sku: "FAKE-LOOKUP", size: "BASE", packQty: 1 }] };
  const saleKey = randomUUID(), depositKey = randomUUID();
  const sale = await recordPosSale({ ...base, idempotencyKey: saleKey, payments: [{ method: "CASH", amount: 107, cashTendered: 200 }] } as any);
  assert.equal(sale.status, "SOLD", JSON.stringify(sale));
  const deposit = await recordPosSale({ ...base, idempotencyKey: depositKey, mode: "DEPOSIT",
    payments: [{ method: "CASH", amount: 40, cashTendered: 40 }] } as any);
  assert.equal(deposit.status, "DEPOSIT_TAKEN", JSON.stringify(deposit));

  const closed = await closePosShift({ tenantId: f.tenant, shiftId: reg.shift, closedBy: f.actor, countedCash: 10147, note: "FAKE" });
  assert.equal(closed.status, "CLOSED", JSON.stringify(closed));
  assert.equal((await openPosShift({ tenantId: f.tenant, deviceId: reg.device, openedBy: f.actor, openingFloat: 0 })).status, "OPENED");

  const found = await findPosSaleAttempt(f.tenant, reg.device, saleKey);
  assert.equal(found.status, "SOLD");
  assert.equal((found as any).orderId, (sale as any).orderId);
  assert.equal((found as any).replayed, true);
  const taken = await findPosSaleAttempt(f.tenant, reg.device, depositKey) as any;
  assert.equal(taken.status, "DEPOSIT_TAKEN");
  // Mobile and Desktop ask through GraphQL: EMPTY there reads as "not paid, charge again".
  assert.equal((await recoverPosSaleByIdempotencyKey(f.tenant, reg.device, depositKey)).status, "DEPOSIT_TAKEN");
  assert.equal((await recoverPosSaleByIdempotencyKey(f.tenant, reg.device, saleKey)).status, "SOLD");
  assert.deepEqual([taken.orderId, taken.total, taken.deposit.depositPaid, taken.replayed], [(deposit as any).orderId, 107, 40, true]);

  const other = await f.register(f.locations[1]);
  assert.equal((await recoverPosSaleByIdempotencyKey(f.tenant, other.device, depositKey)).status, "EMPTY");
  assert.deepEqual(await findPosSaleAttempt(f.tenant, other.device, saleKey), { status: "NONE" });
  assert.deepEqual(await findPosSaleAttempt(randomUUID(), reg.device, saleKey), { status: "NONE" });
  assert.deepEqual(await findPosSaleAttempt(f.tenant, reg.device, randomUUID()), { status: "NONE" });
  assert.equal(Number((await query("SELECT count(*)::int n FROM bms_payments WHERE tenant_id=$1", [f.tenant])).rows[0].n), 2);
}));

test("an unpaid order is reported as unpaid and a cancelled one as nothing", () => withCostingFixture(async f => {
  const reg = await f.register();
  for (const [status, expected] of [["PENDING", "PENDING"], ["CANCELLED", "NONE"]] as const) {
    const key = randomUUID();
    await query(`INSERT INTO bms_orders (tenant_id, status, channel, total_amount, idempotency_key, location_id, pos_device_id, pos_shift_id)
      VALUES ($1,$2,'pos',10,$3,$4,$5,$6)`, [f.tenant, status, key, f.location, reg.device, reg.shift]);
    const result = await findPosSaleAttempt(f.tenant, reg.device, key) as any;
    assert.equal(result.status, expected);
    if (expected === "PENDING") assert.equal(result.orderStatus, "PENDING");
  }
}));
