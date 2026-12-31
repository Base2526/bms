import { query } from "@/lib/db";
import type { PoolClient } from "pg";
import { pgDateText } from "./pgDate";

/** Completed merchandise refunds, allocated once per order before date/branch filtering. */
export async function getCompletedMerchandiseRefunds(
  tenantId: string,
  timeZone: string,
  allowedLocationIds: readonly string[] | null,
  from: string | null = null,
  to: string | null = null
): Promise<{ total: number; byDay: Map<string, number>; byLocation: Map<string, number> }> {
  const result = await query(
    `WITH raw_refund_events AS (
       SELECT pr.order_id, 'pos:' || a.id::text AS event_id, a.amount,
              o.total_amount, pr.return_location_id AS location_id,
              COALESCE(a.completed_at, a.updated_at) AS occurred_at
         FROM bms_pos_refund_allocations a
         JOIN bms_pos_returns pr ON pr.tenant_id=a.tenant_id AND pr.id=a.pos_return_id
         JOIN bms_orders o ON o.tenant_id=pr.tenant_id AND o.id=pr.order_id
        WHERE a.tenant_id=$1 AND a.status='COMPLETED' AND o.status<>'CANCELLED'
       UNION ALL
       SELECT p.order_id, 'payment:' || p.id::text AS event_id, p.amount,
              o.total_amount, o.location_id,
              COALESCE(p.refunded_at,p.updated_at) AS occurred_at
         FROM bms_payments p
         JOIN bms_orders o ON o.tenant_id=p.tenant_id AND o.id=p.order_id
        WHERE p.tenant_id=$1 AND p.status='REFUNDED' AND o.status<>'CANCELLED'
          AND NOT EXISTS (
            SELECT 1 FROM bms_pos_refund_allocations a
             WHERE a.tenant_id=p.tenant_id AND a.payment_id=p.id
          )
     ), refund_events AS (
       -- Allocate shipping/rounding after merchandise, and avoid counting a
       -- completed POS allocation again through its parent payment.
       SELECT GREATEST(LEAST(amount, total_amount - COALESCE(SUM(amount) OVER (
                PARTITION BY order_id ORDER BY occurred_at, event_id
                ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
              ),0)),0) AS amount,
              location_id, occurred_at
         FROM raw_refund_events
     )
     SELECT (occurred_at AT TIME ZONE $2)::date AS day,
            location_id, COALESCE(SUM(amount),0) AS refund_amount
       FROM refund_events
      WHERE ($3::uuid[] IS NULL OR location_id = ANY($3::uuid[]))
        AND ($4::date IS NULL OR occurred_at >= ($4::date::timestamp AT TIME ZONE $2))
        AND ($5::date IS NULL OR occurred_at < (($5::date + 1)::timestamp AT TIME ZONE $2))
      GROUP BY 1, 2 ORDER BY 1`,
    [tenantId, timeZone, allowedLocationIds === null ? null : [...allowedLocationIds], from, to]
  );
  const byDay = new Map<string, number>(), byLocation = new Map<string, number>();
  let total = 0;
  for (const row of result.rows) {
    const day = pgDateText(row.day);
    const amount = Number(row.refund_amount);
    byDay.set(day, (byDay.get(day) ?? 0) + amount);
    if (row.location_id) byLocation.set(row.location_id, (byLocation.get(row.location_id) ?? 0) + amount);
    total += amount;
  }
  return { total, byDay, byLocation };
}

/** Exact-order view of the same completed, merchandise-capped events for cohort accounting. */
export async function getCompletedMerchandiseRefundsForOrdersInTx(
  client: PoolClient, tenantId: string, orderIds: readonly string[],
): Promise<Map<string, { total: number; pos: number }>> {
  const byOrder = new Map<string, { total: number; pos: number }>();
  if (!orderIds.length) return byOrder;
  const result = await client.query<{ order_id: string; completed_refunds: string; pos_refunds: string }>(
    `WITH raw_refund_events AS (
       SELECT pr.order_id, 'pos:' || a.id::text AS event_id,a.amount,o.total_amount,
         COALESCE(a.completed_at,a.updated_at) AS occurred_at
       FROM bms_pos_refund_allocations a
       JOIN bms_pos_returns pr ON pr.tenant_id=a.tenant_id AND pr.id=a.pos_return_id
       JOIN bms_orders o ON o.tenant_id=pr.tenant_id AND o.id=pr.order_id
       WHERE a.tenant_id=$1 AND a.status='COMPLETED' AND o.status<>'CANCELLED'
       UNION ALL
       SELECT p.order_id,'payment:' || p.id::text AS event_id,p.amount,o.total_amount,
         COALESCE(p.refunded_at,p.updated_at) AS occurred_at
       FROM bms_payments p JOIN bms_orders o ON o.tenant_id=p.tenant_id AND o.id=p.order_id
       WHERE p.tenant_id=$1 AND p.status='REFUNDED' AND o.status<>'CANCELLED'
         AND NOT EXISTS(SELECT 1 FROM bms_pos_refund_allocations a
           WHERE a.tenant_id=p.tenant_id AND a.payment_id=p.id)
     ), refund_events AS (
       SELECT order_id,event_id,GREATEST(LEAST(amount,total_amount-COALESCE(SUM(amount) OVER (
         PARTITION BY order_id ORDER BY occurred_at,event_id
         ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING),0)),0) AS amount
       FROM raw_refund_events
     )
     SELECT order_id,COALESCE(SUM(amount),0) AS completed_refunds,
       COALESCE(SUM(amount) FILTER (WHERE event_id LIKE 'pos:%'),0) AS pos_refunds
       FROM refund_events WHERE order_id=ANY($2::uuid[]) GROUP BY order_id`,
    [tenantId, [...orderIds]],
  );
  for (const row of result.rows) byOrder.set(row.order_id, {
    total: Number(row.completed_refunds), pos: Number(row.pos_refunds),
  });
  return byOrder;
}
