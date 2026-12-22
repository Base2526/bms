import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { query } from "../apps/web/lib/db.ts";
import { getDashboard } from "../apps/web/lib/bms/dashboard.ts";
import { getSalesSummary } from "../apps/web/lib/bms/reports.ts";
import { withCostingFixture } from "./testing/restaurantCostingFixture.mts";

// Synthetic restored-DB contract: a sale on one local calendar month, a later
// completed refund, and another branch. Never run on a live or dev tenant.
test("dashboard branch net sales reconcile to dated sales and completed cross-month refund", async () =>
  withCostingFixture(async (f) => {
    await f.product("FAKE-DASH-REFUND", 40, 107);
    const a = await f.sale("FAKE-DASH-REFUND", 1, f.locations[0]);
    await f.sale("FAKE-DASH-REFUND", 1, f.locations[1]);
    await query(
      `UPDATE bms_orders SET status='RETURNED', paid_at='2026-11-30 23:30:00+07'::timestamptz,
              returned_at='2026-12-01 00:30:00+07'::timestamptz
        WHERE tenant_id=$1 AND id=$2`, [f.tenant, a.orderId]
    );
    const payment = await query<{ id: string }>(
      `SELECT id FROM bms_payments WHERE tenant_id=$1 AND order_id=$2 AND status='CONFIRMED' LIMIT 1`,
      [f.tenant, a.orderId]
    );
    assert.ok(payment.rows[0]?.id, "POS sale must have a confirmed payment");
    const returned = await query<{ id: string }>(
      `INSERT INTO bms_pos_returns
         (tenant_id, order_id, returned_by, return_mode, refund_amount, settlement_status,
          idempotency_key, source_channel, sale_location_id, return_location_id, cross_branch)
       VALUES ($1,$2,$3,'FULL',107,'COMPLETED',$4,'pos',$5,$5,FALSE) RETURNING id`,
      [f.tenant, a.orderId, f.actor, randomUUID(), f.locations[0]]
    );
    await query(
      `INSERT INTO bms_pos_refund_allocations
         (tenant_id,pos_return_id,payment_id,method,amount,status,completed_at)
       VALUES ($1,$2,$3,'CASH',107,'COMPLETED','2026-12-01 00:30:00+07'::timestamptz)`,
      [f.tenant, returned.rows[0].id, payment.rows[0].id]
    );

    const saleDay = await getSalesSummary(f.tenant, "2026-11-30", "2026-11-30", f.locations[0]);
    assert.equal(saleDay.revenue, 107);
    assert.equal(saleDay.refundTotal, 0);
    const refundDay = await getSalesSummary(f.tenant, "2026-12-01", "2026-12-01", f.locations[0]);
    assert.equal(refundDay.refundTotal, 107);
    assert.equal(refundDay.netRevenue, -107);
    const branchA = await getDashboard(f.tenant, [f.locations[0]]);
    const branchB = await getDashboard(f.tenant, [f.locations[1]]);
    const whole = await getDashboard(f.tenant, null);
    assert.equal(branchA.revenueTotal, 0);
    assert.equal(branchB.revenueTotal, 107);
    assert.equal(whole.revenueTotal, 107);
    assert.equal(branchA.revenueTotal + branchB.revenueTotal, whole.revenueTotal);
  }));
