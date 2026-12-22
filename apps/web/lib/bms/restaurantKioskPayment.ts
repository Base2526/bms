import { constantTimeTextEqual } from "./crypto";
import { getClient } from "@/lib/db";
import { beginTenantTx } from "./tenant";
import { restaurantKioskScope } from "./restaurantKiosk";
import { kioskTenantRead } from "./restaurantKioskTenantRead";
import { RestaurantCheckError } from "./restaurantPosErrors";
import { formatPickupQueueNo } from "./pickupQueue";
import { hasKioskPaidEvidence, isCurrentKioskPaymentConfirmation, isSingleSourceKioskCheck } from "./restaurantKioskPaymentPolicy";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A cashier confirms a display amount, never a payment. Only a complete single-source check qualifies. */
export async function confirmRestaurantKioskPaymentTotal(input: {
  tenantId: string; locationId: string; checkId: string; submissionId: string; actorUserId: string;
}) {
  if (!UUID.test(input.checkId) || !UUID.test(input.submissionId)) throw new RestaurantCheckError("ไม่พบคำขอหรือบิล");
  const client = await getClient();
  try {
    await beginTenantTx(client, input.tenantId, { editorId: input.actorUserId });
    const result = await client.query<{
      submission_status: string; item_count: number; version: number; reserved_version: number | null;
      current_order_id: string | null; check_status: string; amount_due: string;
      order_status: string | null; total_amount: string | null; discount_amount: string | null;
      customer_id: string | null; shipping_fee: string | null; rounding_amount: string | null;
      voided_at: Date | null; cash_rounding: string | null;
    }>(
      `SELECT s.status AS submission_status, jsonb_array_length(s.items) AS item_count,
              c.version, c.reserved_version, c.current_order_id, c.status AS check_status,
              c.amount_due, o.status AS order_status, o.total_amount, o.discount_amount,
              o.customer_id, o.shipping_fee, o.rounding_amount, o.voided_at,
              profile.cash_rounding
         FROM bms_restaurant_kiosk_submissions s
         JOIN bms_restaurant_checks c
           ON c.tenant_id = s.tenant_id AND c.location_id = s.location_id AND c.id = s.check_id
         JOIN bms_orders o
           ON o.tenant_id = c.tenant_id AND o.location_id = c.location_id
          AND o.id = c.current_order_id AND o.restaurant_check_id = c.id
         LEFT JOIN bms_store_profile profile ON profile.tenant_id = s.tenant_id
        WHERE s.tenant_id = $1 AND s.location_id = $2 AND s.id = $3
          AND s.check_id = $4
        FOR UPDATE OF s, c, o`,
      [input.tenantId, input.locationId, input.submissionId, input.checkId]
    );
    const row = result.rows[0];
    if (!row || row.submission_status !== "ACCEPTED" || row.check_status !== "OPEN"
      || row.order_status !== "PENDING" || !row.current_order_id
      || row.reserved_version === null || Number(row.reserved_version) !== Number(row.version)
      || Number(row.amount_due) <= 0 || Number(row.amount_due) !== Number(row.total_amount)
      || Number(row.discount_amount ?? 0) !== 0 || row.customer_id
      || Number(row.shipping_fee ?? 0) !== 0 || Number(row.rounding_amount ?? 0) !== 0
      || row.voided_at || row.cash_rounding !== "NONE") {
      throw new RestaurantCheckError("บิลยังไม่พร้อมยืนยันยอดบนจอ กรุณารับชำระที่ POS");
    }
    const lines = await client.query<{ id: string; line_no: number | null; order_item_id: string | null }>(
      `SELECT i.id, m.line_no, oi.id AS order_item_id
         FROM bms_restaurant_check_items i
         LEFT JOIN bms_restaurant_kiosk_submission_items m
           ON m.tenant_id = i.tenant_id AND m.location_id = $2
          AND m.check_item_id = i.id AND m.submission_id = $3
         LEFT JOIN bms_order_items oi
           ON oi.tenant_id = i.tenant_id AND oi.order_id = $4
          AND oi.restaurant_check_item_id = i.id
        WHERE i.tenant_id = $1 AND i.check_id = $5 AND i.status = 'SENT'
        ORDER BY m.line_no NULLS LAST, i.id`,
      [input.tenantId, input.locationId, input.submissionId, row.current_order_id, input.checkId]
    );
    if (!isSingleSourceKioskCheck(lines.rows.map((line) => ({ lineNo: line.line_no,
      orderItemId: line.order_item_id })), Number(row.item_count))) {
      throw new RestaurantCheckError("บิลมีรายการผสมหรือรายการเปลี่ยน กรุณารับชำระที่ POS");
    }
    const discounts = await client.query(
      `SELECT 1 FROM bms_order_discounts WHERE tenant_id = $1 AND order_id = $2 LIMIT 1`,
      [input.tenantId, row.current_order_id]
    );
    if (discounts.rowCount) throw new RestaurantCheckError("บิลมีส่วนลดที่ต้องยืนยันใน POS");
    await client.query(
      `UPDATE bms_restaurant_kiosk_submissions
          SET payment_confirmed_check_id = $3, payment_confirmed_order_id = $4,
              payment_confirmed_check_version = $5, payment_confirmed_total = $6,
              payment_confirmed_at = now(), payment_confirmed_by = $7, updated_at = now()
        WHERE tenant_id = $1 AND location_id = $2 AND id = $8 AND status = 'ACCEPTED'`,
      [input.tenantId, input.locationId, input.checkId, row.current_order_id,
        row.version, row.amount_due, input.actorUserId, input.submissionId]
    );
    await client.query(
      `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
       VALUES ($1,$2,'restaurant.kiosk.payment_total.confirm',$3,$4::jsonb)`,
      [input.tenantId, `user:${input.actorUserId}`, input.submissionId,
        JSON.stringify({ locationId: input.locationId, checkId: input.checkId, orderId: row.current_order_id,
          checkVersion: row.version })]
    );
    await client.query("COMMIT");
    return { status: "CONFIRMED" as const, amountDue: Number(row.amount_due) };
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    throw error;
  } finally { client.release(); }
}

/** POST-only guest read. The private submission key stays in memory and never appears in a URL. */
export async function restaurantKioskPrivateStatus(token: string, submissionId: string, key: string) {
  const kiosk = await restaurantKioskScope(token);
  if (!UUID.test(submissionId) || key.length < 8 || key.length > 120) throw new RestaurantCheckError("ไม่พบคำขอ");
  return kioskTenantRead(kiosk.tenantId, async (client) => {
    const result = await client.query<{
      status: string; service_mode: string; rejection_reason: string | null; idempotency_key: string;
      item_count: number; check_id: string | null; payment_confirmed_check_id: string | null;
      payment_confirmed_order_id: string | null; payment_confirmed_check_version: number | null;
      payment_confirmed_total: string | null; payment_confirmed_at: Date | null;
    }>(
      `SELECT CASE WHEN status = 'PENDING' AND submitted_at <= now() - interval '30 minutes'
                   THEN 'EXPIRED' ELSE status END AS status,
              service_mode, rejection_reason, idempotency_key, jsonb_array_length(items) AS item_count,
              check_id, payment_confirmed_check_id, payment_confirmed_order_id,
              payment_confirmed_check_version, payment_confirmed_total, payment_confirmed_at
         FROM bms_restaurant_kiosk_submissions
        WHERE tenant_id = $1 AND location_id = $2 AND kiosk_id = $3 AND id = $4
          AND submitted_at > now() - interval '24 hours'`,
      [kiosk.tenantId, kiosk.locationId, kiosk.id, submissionId]
    );
    const row = result.rows[0];
    if (!row || !constantTimeTextEqual(row.idempotency_key, key)) throw new RestaurantCheckError("ไม่พบคำขอ");
    const base = { status: row.status, serviceMode: row.service_mode, rejectionReason: row.rejection_reason };
    if (row.status !== "ACCEPTED") return { ...base, payment: { state: "NOT_AVAILABLE" as const } };
    const lines = await client.query<{
      line_no: number; current_check_id: string; check_status: string; version: number;
      current_order_id: string | null; amount_due: string; order_status: string | null;
      total_amount: string | null; paid_at: Date | null; voided_at: Date | null;
      order_item_id: string | null; returned_qty: string;
      product_name: string; pack_qty: number; line_amount: string | null; item_status: string;
    }>(
      `SELECT m.line_no, i.check_id AS current_check_id, c.status AS check_status,
              c.version, c.current_order_id, c.amount_due, o.status AS order_status,
              o.total_amount, o.paid_at, o.voided_at, oi.id AS order_item_id,
              i.product_name, i.pack_qty, oi.line_amount, i.status AS item_status,
              COALESCE((SELECT SUM(COALESCE(ri.pack_qty, ri.qty))
                          FROM bms_pos_return_items ri
                         WHERE ri.tenant_id = m.tenant_id AND ri.order_item_id = oi.id), 0)::text AS returned_qty
         FROM bms_restaurant_kiosk_submission_items m
         JOIN bms_restaurant_check_items i ON i.tenant_id = m.tenant_id AND i.id = m.check_item_id
         JOIN bms_restaurant_checks c ON c.tenant_id = i.tenant_id AND c.location_id = m.location_id AND c.id = i.check_id
         LEFT JOIN bms_orders o ON o.tenant_id = c.tenant_id AND o.location_id = c.location_id
          AND o.id = c.current_order_id AND o.restaurant_check_id = c.id
         LEFT JOIN bms_order_items oi ON oi.tenant_id = o.tenant_id AND oi.order_id = o.id
          AND oi.restaurant_check_item_id = i.id
        WHERE m.tenant_id = $1 AND m.location_id = $2 AND m.submission_id = $3
        ORDER BY m.line_no`,
      [kiosk.tenantId, kiosk.locationId, submissionId]
    );
    const complete = lines.rows.length === Number(row.item_count) && lines.rows.length > 0
      && lines.rows.every((line, index) => Number(line.line_no) === index + 1 && !!line.order_item_id
        && line.item_status === "SENT" && line.line_amount !== null
        && Number(line.returned_qty) === 0);
    const oneCheck = complete && lines.rows.every((line) => line.current_check_id === lines.rows[0].current_check_id
      && line.current_order_id === lines.rows[0].current_order_id);
    if (!oneCheck) return { ...base, payment: { state: "COUNTER_ONLY" as const } };
    const current = lines.rows[0];
    if (current.check_status === "PAID" && current.order_status === "COMPLETED"
      && current.paid_at && !current.voided_at) {
      const paid = await client.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM bms_payments
          WHERE tenant_id = $1 AND order_id = $2 AND status = 'CONFIRMED'`,
        [kiosk.tenantId, current.current_order_id]
      );
      if (hasKioskPaidEvidence({ checkStatus: current.check_status, orderStatus: current.order_status,
        paidAt: current.paid_at, voidedAt: current.voided_at,
        confirmedPaymentCount: Number(paid.rows[0]?.count ?? 0) })) {
        const queue = row.service_mode === "TAKEAWAY" ? await client.query<{
          queue_prefix: string; queue_no: number; status: string;
        }>(
          `SELECT queue_prefix, queue_no, status FROM bms_pickup_queue
            WHERE tenant_id = $1 AND location_id = $2 AND order_id = $3`,
          [kiosk.tenantId, kiosk.locationId, current.current_order_id]
        ) : null;
        return { ...base, payment: { state: "PAID" as const,
          pickupNumber: queue?.rows[0] ? formatPickupQueueNo(queue.rows[0].queue_no, queue.rows[0].queue_prefix) : null,
          pickupStatus: queue?.rows[0]?.status ?? null } };
      }
    }
    const confirmed = isCurrentKioskPaymentConfirmation({
      checkStatus: current.check_status, orderStatus: current.order_status,
      currentCheckId: current.current_check_id, currentOrderId: current.current_order_id,
      checkVersion: Number(current.version), amountDue: Number(current.amount_due),
      orderTotal: current.total_amount === null ? null : Number(current.total_amount),
      confirmedCheckId: row.payment_confirmed_check_id, confirmedOrderId: row.payment_confirmed_order_id,
      confirmedVersion: row.payment_confirmed_check_version === null ? null : Number(row.payment_confirmed_check_version),
      confirmedTotal: row.payment_confirmed_total === null ? null : Number(row.payment_confirmed_total),
      confirmedAt: row.payment_confirmed_at, now: Date.now(),
    });
    return { ...base, payment: confirmed
      ? { state: "READY" as const, amountDue: Number(row.payment_confirmed_total), methods: ["CASH" as const],
          lines: lines.rows.map((line) => ({ name: line.product_name, quantity: Number(line.pack_qty),
            amount: Number(line.line_amount) })) }
      : { state: "COUNTER_ONLY" as const } };
  });
}
