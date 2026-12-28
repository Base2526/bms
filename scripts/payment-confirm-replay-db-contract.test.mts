import assert from "node:assert/strict";
import test from "node:test";
import { query } from "../apps/web/lib/db.ts";
import { confirmPayment } from "../apps/web/lib/bms/payments.ts";
import { withCostingFixture } from "./testing/restaurantCostingFixture.mts";

test("concurrent payment confirmation and lost response commit one audit and return the same outcome", async () =>
  withCostingFixture(async (f) => {
    const order = await query<{ id: string }>(
      `INSERT INTO bms_orders (tenant_id,location_id,channel,customer_ref,status,total_amount)
       VALUES ($1,$2,'web','FAKE-confirm-replay','PENDING',100) RETURNING id`,
      [f.tenant, f.location]
    );
    const payment = await query<{ id: string }>(
      `INSERT INTO bms_payments (tenant_id,order_id,method,amount,status)
       VALUES ($1,$2,'CASH',100,'PENDING') RETURNING id`, [f.tenant, order.rows[0].id]
    );
    const id = payment.rows[0].id;
    const [first, concurrent] = await Promise.all([
      confirmPayment(f.tenant, id, f.actor), confirmPayment(f.tenant, id, f.actor),
    ]);
    assert.deepEqual(first, { status: "CONFIRMED", paymentId: id, orderPaid: true });
    assert.deepEqual(concurrent, first);
    assert.deepEqual(await confirmPayment(f.tenant, id, f.actor), first);
    const state = await query<{ payment_status: string; order_status: string; audits: number }>(
      `SELECT p.status AS payment_status, o.status AS order_status,
              (SELECT COUNT(*)::int FROM bms_audit_log a
                WHERE a.tenant_id=p.tenant_id AND a.target=p.id::text AND a.action='payment.confirm') AS audits
         FROM bms_payments p JOIN bms_orders o ON o.tenant_id=p.tenant_id AND o.id=p.order_id
        WHERE p.tenant_id=$1 AND p.id=$2`, [f.tenant, id]
    );
    assert.deepEqual(state.rows[0], { payment_status: "CONFIRMED", order_status: "PAID", audits: 1 });
  }));
