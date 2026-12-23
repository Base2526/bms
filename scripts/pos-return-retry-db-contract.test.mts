// =============================================================
// A refund retried after the register changed shift
// -------------------------------------------------------------
// The cashier pays a refund, the response is lost, and the next shift opens before the retry. The
// server used to hash its own current shift into the request, so the identical retry looked like a
// different request. The register then dropped the key and the goods could be refunded twice.
// Found 2026-12-23 (full-system recheck, F1-1).
//
// Run: cd apps/web && npm run test:db:suite -- pos-return-retry
// =============================================================
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { query } from "../apps/web/lib/db.ts";
import { blindReturnPosSale, closePosShift, openPosShift, partiallyReturnPosSale, returnPosSale } from "../apps/web/lib/bms/pos.ts";
import { withCostingFixture } from "./testing/restaurantCostingFixture.mts";

type Fixture = Parameters<Parameters<typeof withCostingFixture>[0]>[0];
const NOTE = "[CUSTOMER_CHANGE] FAKE retry";

async function nextShift(f: Fixture, reg: { device: string; shift: string }) {
  const closed = await closePosShift({ tenantId: f.tenant, shiftId: reg.shift, closedBy: f.actor, countedCash: 10000, note: "FAKE" });
  assert.equal(closed.status, "CLOSED", JSON.stringify(closed));
  const opened = await openPosShift({ tenantId: f.tenant, deviceId: reg.device, openedBy: f.actor, openingFloat: 10000 });
  assert.equal(opened.status, "OPENED");
  return (opened as any).shift.id as string;
}
const refunds = async (f: Fixture) => Number((await query(
  "SELECT count(*)::int n FROM bms_pos_returns WHERE tenant_id=$1", [f.tenant])).rows[0].n);

test("the same return retried in the next shift, or with no shift open, answers with the first refund", () => withCostingFixture(async f => {
  await f.product("FAKE-RETRY");
  const sold = await f.sale("FAKE-RETRY", 2);
  const line = (await query("SELECT id FROM bms_order_items WHERE tenant_id=$1 AND order_id=$2", [f.tenant, sold.orderId])).rows[0].id;
  const request = { tenantId: f.tenant, deviceId: sold.device, orderId: sold.orderId, actorUserId: f.actor,
    approvedByUserId: f.approver, note: NOTE, preferredRefundMethod: null, idempotencyKey: randomUUID(),
    lines: [{ orderItemId: line, packQty: 1 }] };
  const first = await partiallyReturnPosSale({ ...request, shiftId: sold.shift });
  assert.equal(first.status, "PARTIAL_RETURNED", JSON.stringify(first));
  const shift = await nextShift(f, sold);
  for (const shiftId of [shift, null]) {
    const retry = await partiallyReturnPosSale({ ...request, shiftId });
    assert.equal(retry.status, "PARTIAL_RETURNED", JSON.stringify(retry));
    assert.equal((retry as any).posReturnId, (first as any).posReturnId);
  }
  // The shift is not part of the customer's request; everything the cashier entered still is.
  for (const changed of [{ note: `${NOTE} changed` }, { lines: [{ orderItemId: line, packQty: 2 }] }, { approvedByUserId: null }]) {
    assert.equal((await partiallyReturnPosSale({ ...request, shiftId: shift, ...changed })).status, "IDEMPOTENCY_CONFLICT");
  }
  assert.equal(await refunds(f), 1);

  const full = { tenantId: f.tenant, deviceId: sold.device, orderId: sold.orderId, actorUserId: f.actor,
    approvedByUserId: f.approver, note: NOTE, preferredRefundMethod: null, idempotencyKey: randomUUID() };
  assert.equal((await returnPosSale({ ...full, shiftId: shift })).status, "RETURNED");
  const third = await nextShift(f, { device: sold.device, shift });
  assert.equal((await returnPosSale({ ...full, shiftId: third })).status, "RETURNED");
  assert.equal(await refunds(f), 2);
}));

test("a no-receipt return retried in the next shift pays out once", () => withCostingFixture(async f => {
  try {
    await f.product("FAKE-BLIND");
    const reg = await f.register();
    const request = { tenantId: f.tenant, deviceId: reg.device, actorUserId: f.actor, approvedByUserId: f.approver,
      reason: "FAKE receipt lost", lines: [{ sku: "FAKE-BLIND", size: "BASE", qty: 1, unitRefund: 50 }], idempotencyKey: randomUUID() };
    const first = await blindReturnPosSale({ ...request, shiftId: reg.shift });
    assert.equal(first.status, "RETURNED", JSON.stringify(first));
    const shift = await nextShift(f, reg);
    for (const shiftId of [shift, null]) {
      const retry = await blindReturnPosSale({ ...request, shiftId });
      assert.equal(retry.status, "RETURNED", JSON.stringify(retry));
      assert.equal((retry as any).blindReturnId, (first as any).blindReturnId);
    }
    assert.equal((await blindReturnPosSale({ ...request, shiftId: shift, reason: "FAKE other" })).status, "INVALID");
    assert.equal((await blindReturnPosSale({ ...request, shiftId: null, idempotencyKey: randomUUID() })).status, "SHIFT_NOT_OPEN");
    // A row written before 10.171 has no digest and is compared field by field.
    await query("UPDATE bms_pos_blind_returns SET request_hash=NULL WHERE tenant_id=$1", [f.tenant]);
    assert.equal((await blindReturnPosSale({ ...request, shiftId: shift })).status, "RETURNED");
    assert.equal(Number((await query("SELECT count(*)::int n FROM bms_pos_blind_returns WHERE tenant_id=$1", [f.tenant])).rows[0].n), 1);
  } finally {
    await query("DELETE FROM bms_pos_blind_return_items WHERE tenant_id=$1", [f.tenant]);
    await query("DELETE FROM bms_pos_cash_movements WHERE tenant_id=$1", [f.tenant]);
    await query("DELETE FROM bms_pos_blind_returns WHERE tenant_id=$1", [f.tenant]);
  }
}));
