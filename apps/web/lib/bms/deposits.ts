// =============================================================
// BMS — มัดจำ / ค้างชำระ (9.0)
// -------------------------------------------------------------
// POS บังคับว่ายอดชำระต้องเท่ายอดบิลพอดี ไม่งั้นตีตก PAYMENT_MISMATCH · กฎนั้นถูก
// สำหรับการขายที่จบที่เคาน์เตอร์ และ **ไม่ถูกคลาย** ในไฟล์นี้ เพราะมันคือสิ่งที่กัน
// การเก็บเงินไม่ตรงกับที่ระบบคิด
//
// มัดจำจึงเป็นบิลอีกชนิด ไม่ใช่การผ่อนปรนกฎเดิม:
//   รับมัดจำ → ของถูกจอง (reserved) บิลค้างที่ PENDING
//   ลูกค้ากลับมาจ่ายส่วนที่เหลือ → บิลเดินเส้นทางปิดการขายตามปกติทั้งเส้น
//     (ตัดสต็อก ออกใบกำกับ ให้แต้ม) ซึ่งเป็นเส้นทางเดิมที่ผ่านการทดสอบมาแล้ว
//
// ผลที่ตามมาโดยตั้งใจ: ใบกำกับภาษีออกตอน "รับของ" ไม่ใช่ตอนวางมัดจำ ซึ่งตรงกับ
// จุดที่กรรมสิทธิ์ในสินค้าโอนจริง
// =============================================================

import { getClient, query } from "@/lib/db";
import { beginTenantTx } from "./tenant";
import { enqueueOrderStatusEmailInTx } from "./orderNotify";
import { afterOrderCancellationCommitted, cancelOrderInTx } from "./orders";
import { maskPhoneForDevice } from "./phoneMask";
import { drawerExpectedInTx } from "./pos";

export type Deposit = {
  id: string;
  orderId: string;
  locationId: string;
  customerId: string | null;
  customerNote: string | null;
  totalAmount: number;
  depositPaid: number;
  balanceDue: number;
  status: "OPEN" | "COMPLETED" | "CANCELLED" | "FORFEITED";
  dueAt: string | null;
  createdAt: string;
  /** true = เลยกำหนดรับแล้ว — ของถูกจองค้างอยู่และขายให้คนอื่นไม่ได้ */
  overdue: boolean;
  /**
   * ข้อมูลที่ใช้ "ชี้ตัว" มัดจำใบหนึ่งในวันที่มีหลายใบ
   *
   * แถวที่บอกแค่ UUID 8 ตัวกับยอดเงิน แยกออกจากกันไม่ได้เมื่อมีสิบใบ — คำถามจริง
   * ที่เคาน์เตอร์คือ "ใบไหนของลูกค้าคนนี้" และ "ใบไหนคือของสองกล่องนั้น"
   */
  customerName: string | null;
  customerPhone: string | null;
  memberNo: string | null;
  locationName: string | null;
  /** true = ของถูกจองไว้สาขาอื่น ทำรายการที่เครื่องนี้ไม่ได้ */
  isOtherLocation: boolean;
  itemQty: number;
  items: Array<{ name: string; size: string | null; qty: number }>;
};

export type DepositCandidateOrder = {
  orderId: string;
  channel: string;
  totalAmount: number;
  itemCount: number;
  createdAt: string;
};

const toISO = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v ?? ""));
const round2 = (n: number) => Math.round(n * 100) / 100;

function mapDeposit(r: any, viewerLocationId: string | null = null): Deposit {
  const total = Number(r.total_amount);
  const paid = Number(r.deposit_paid);
  const dueAt = r.due_at ? toISO(r.due_at) : null;
  return {
    id: r.id,
    orderId: r.order_id,
    locationId: r.location_id,
    customerId: r.customer_id ?? null,
    customerNote: r.customer_note ?? null,
    totalAmount: total,
    depositPaid: paid,
    balanceDue: round2(total - paid),
    status: r.status,
    dueAt,
    createdAt: toISO(r.created_at),
    overdue: r.status === "OPEN" && Boolean(dueAt) && new Date(dueAt!).getTime() < Date.now(),
    locationName: r.location_name ?? null,
    // ของถูกจองไว้ที่สาขานั้น settleDepositSale ตรวจสาขาอยู่แล้ว — ธงนี้มีไว้ให้จอ
    // บอกล่วงหน้าว่า "เจอแล้ว แต่ต้องไปทำที่สาขานั้น" แทนที่จะปล่อยให้กดแล้วโดนปฏิเสธ
    isOtherLocation: Boolean(viewerLocationId) && r.location_id !== viewerLocationId,
    customerName: r.customer_name ?? null,
    // Deposits are read only by POS devices; a lookup needs the last four digits, not the number.
    customerPhone: maskPhoneForDevice(r.customer_phone),
    memberNo: r.member_no ?? null,
    itemQty: Number(r.item_qty ?? 0),
    items: (() => {
      const raw = typeof r.items === "string" ? JSON.parse(r.items) : r.items;
      return Array.isArray(raw)
        ? raw.map((line: any) => ({
            name: String(line.name ?? ""),
            size: line.size == null || line.size === "-" ? null : String(line.size),
            qty: Number(line.qty ?? 0),
          }))
        : [];
    })(),
  };
}

/**
 * คอลัมน์+join ที่ทุกมุมมองของมัดจำใช้ร่วมกัน — เขียนครั้งเดียวเพื่อให้รายการที่ค้าง
 * กับผลการค้นหาแสดงข้อมูลชุดเดียวกันเสมอ
 *
 * อ่าน bms_order_items ไม่ใช่ view bms_order_stock_lines โดยตั้งใจ — ตรงนี้เป็นการ
 * แสดง "ลูกค้าซื้ออะไร" เซ็ต (8.8) จึงต้องอ่านว่าเป็นเซ็ต ไม่ใช่กางเป็นส่วนประกอบ
 * (view นั้นมีไว้สำหรับการขยับสต็อกเท่านั้น)
 */
const DEPOSIT_SELECT = `
  SELECT d.*,
         cust.name AS customer_name,
         cust.phone AS customer_phone,
         cust.member_no,
         loc.name AS location_name,
         items.item_qty,
         items.items
    FROM bms_pos_deposits d
    LEFT JOIN bms_customers cust
      ON cust.tenant_id = d.tenant_id AND cust.id = d.customer_id
    LEFT JOIN bms_locations loc
      ON loc.tenant_id = d.tenant_id AND loc.id = d.location_id
    LEFT JOIN LATERAL (
      SELECT COALESCE(SUM(oi.qty), 0)::int AS item_qty,
             COALESCE(
               jsonb_agg(
                 jsonb_build_object('name', COALESCE(p.name, oi.product_sku), 'size', oi.size, 'qty', oi.qty)
                 ORDER BY oi.product_sku, oi.size
               ),
               '[]'::jsonb
             ) AS items
        FROM bms_order_items oi
        LEFT JOIN bms_products p
          ON p.tenant_id = oi.tenant_id AND p.sku = oi.product_sku
       WHERE oi.tenant_id = d.tenant_id AND oi.order_id = d.order_id
    ) items ON TRUE`;

export async function listDeposits(
  tenantId: string,
  status: Deposit["status"] | null = "OPEN",
  options: { locationId?: string | null } = {}
): Promise<Deposit[]> {
  const res = await query<any>(
    `${DEPOSIT_SELECT}
      WHERE d.tenant_id = $1
        AND ($2::text IS NULL OR d.status = $2)
        AND ($3::uuid IS NULL OR d.location_id = $3)
      ORDER BY d.due_at NULLS LAST, d.created_at DESC
      LIMIT 200`,
    [tenantId, status, options.locationId ?? null]
  );
  return res.rows.map((row) => mapDeposit(row, options.locationId ?? null));
}

/**
 * ค้นมัดจำจากสิ่งที่ลูกค้าถือมาได้จริง — เลขบิล ชื่อ/โน้ตที่พนักงานเขียนไว้ เบอร์โทร
 * รหัสสมาชิก
 *
 * **ค้นทั้งร้าน ไม่ใช่เฉพาะสาขาของเครื่อง** ต่างจาก listDeposits โดยตั้งใจ: มัดจำที่
 * วางไว้อีกสาขาเป็นเหตุผลอันดับต้น ๆ ที่หาไม่เจอ และคำตอบที่ถูกต้องคือ "ใบนี้อยู่สาขา X"
 * ไม่ใช่ "ไม่พบ" · แถวจากสาขาอื่นถูกทำเครื่องหมาย isOtherLocation ไว้ให้จอบอกว่า
 * ทำรายการที่นี่ไม่ได้ — ของถูกจองไว้ที่สาขานั้นและ settleDepositSale ตรวจสาขาอยู่แล้ว
 */
export async function searchDeposits(
  tenantId: string,
  q: string,
  options: { locationId?: string | null; status?: Deposit["status"] | null; limit?: number } = {}
): Promise<Deposit[]> {
  const term = q.trim();
  if (term.length < 2) return [];
  const status = options.status === undefined ? "OPEN" : options.status;
  const limit = Math.max(1, Math.min(50, options.limit ?? 20));
  // ตัวเลขล้วนมักเป็นเบอร์โทรที่พิมพ์มาแบบมีขีด — เทียบเฉพาะหลักกันพลาด
  const digits = term.replace(/\D/g, "");
  const res = await query<any>(
    `${DEPOSIT_SELECT}
      WHERE d.tenant_id = $1
        AND ($2::text IS NULL OR d.status = $2)
        AND (
          d.order_id::text ILIKE '%' || $3 || '%'
          OR d.customer_note ILIKE '%' || $3 || '%'
          OR cust.name ILIKE '%' || $3 || '%'
          OR cust.member_no ILIKE '%' || $3 || '%'
          OR ($4::text <> '' AND regexp_replace(COALESCE(cust.phone, ''), '\\D', '', 'g') ILIKE '%' || $4 || '%')
          OR ($4::text <> '' AND regexp_replace(COALESCE(d.customer_note, ''), '\\D', '', 'g') ILIKE '%' || $4 || '%')
        )
      ORDER BY d.due_at NULLS LAST, d.created_at DESC
      LIMIT $5`,
    [tenantId, status, term, digits, limit]
  );
  return res.rows.map((row) => mapDeposit(row, options.locationId ?? null));
}

export async function listDepositCandidateOrders(
  tenantId: string,
  locationId: string,
  limit = 100
): Promise<DepositCandidateOrder[]> {
  const safeLimit = Math.max(1, Math.min(200, Math.trunc(limit)));
  const res = await query<any>(
    `SELECT o.id, o.channel,
            (o.total_amount + COALESCE(o.shipping_fee, 0)) AS total_amount,
            COALESCE(SUM(oi.qty), 0)::int AS item_count,
            o.created_at
       FROM bms_orders o
       LEFT JOIN bms_order_items oi
         ON oi.tenant_id = o.tenant_id AND oi.order_id = o.id
      WHERE o.tenant_id = $1
        AND o.location_id = $2
        AND o.status = 'PENDING'
        -- A table's or a game session's bill is replaced on every round, so nothing may be tied to it.
        AND o.restaurant_check_id IS NULL
        AND o.board_game_session_id IS NULL
        AND o.board_game_billing_group_id IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM bms_pos_deposits d
           WHERE d.tenant_id = o.tenant_id AND d.order_id = o.id
        )
        AND NOT EXISTS (
          SELECT 1 FROM bms_payments p
           WHERE p.tenant_id = o.tenant_id AND p.order_id = o.id
             AND p.status IN ('PENDING', 'CONFIRMED')
        )
      GROUP BY o.id, o.channel, o.total_amount, o.shipping_fee, o.created_at
      ORDER BY o.created_at DESC
      LIMIT $3`,
    [tenantId, locationId, safeLimit]
  );
  return res.rows.map((row) => ({
    orderId: row.id,
    channel: row.channel,
    totalAmount: Number(row.total_amount),
    itemCount: Number(row.item_count),
    createdAt: toISO(row.created_at),
  }));
}

export async function getDepositByOrder(tenantId: string, orderId: string): Promise<Deposit | null> {
  const res = await query<any>(
    `SELECT * FROM bms_pos_deposits WHERE tenant_id = $1 AND order_id = $2`,
    [tenantId, orderId]
  );
  return res.rows[0] ? mapDeposit(res.rows[0]) : null;
}

/** Money the shop is really holding. A deposit cannot be a debt (CREDIT) or an unlocked card balance. */
const DEPOSIT_METHODS = new Set(["CASH", "BANK_TRANSFER", "QR", "CARD", "WALLET"]);
const DEPOSIT_METHOD_REASON = "รับมัดจำได้เฉพาะเงินสด โอน QR บัตร หรือวอลเล็ท";

export type TakeDepositResult =
  | { status: "TAKEN"; deposit: Deposit; replayed?: boolean }
  | { status: "INVALID"; reason: string }
  | { status: "ORDER_NOT_ELIGIBLE"; reason: string };

/**
 * รับมัดจำสำหรับบิลที่สร้างไว้แล้ว (สถานะ PENDING — ของถูกจองแล้วแต่ยังไม่ตัด)
 *
 * มัดจำต้องมากกว่า 0 และน้อยกว่ายอดบิล: เท่ายอดบิลพอดีไม่ใช่มัดจำ นั่นคือการขายจบ
 * ซึ่งต้องเดินเส้นทางปกติเพื่อให้ได้ใบกำกับ/แต้ม/การตัดสต็อกครบ · ปล่อยผ่านคือบิลที่
 * จ่ายครบแล้วแต่ค้างอยู่ในรายการมัดจำโดยไม่มีใครไปปิด
 */
export async function takeDeposit(input: {
  tenantId: string;
  orderId: string;
  amount: number;
  method: string;
  deviceId?: string | null;
  shiftId?: string | null;
  expectedLocationId?: string | null;
  customerNote?: string | null;
  dueAt?: string | null;
  createdBy: string;
  idempotencyKey: string;
}): Promise<TakeDepositResult> {
  const amount = round2(Number(input.amount));
  if (!Number.isFinite(amount) || amount <= 0) return { status: "INVALID", reason: "ยอดมัดจำต้องมากกว่า 0" };
  if (!DEPOSIT_METHODS.has(input.method)) return { status: "INVALID", reason: DEPOSIT_METHOD_REASON };
  if (input.dueAt && Number.isNaN(Date.parse(input.dueAt))) return { status: "INVALID", reason: "วันนัดรับของไม่ถูกต้อง" };
  const idempotencyKey = input.idempotencyKey.trim();
  if (!idempotencyKey || idempotencyKey.length > 240) return { status: "INVALID", reason: "idempotencyKey ไม่ถูกต้อง" };

  const client = await getClient();
  try {
    await beginTenantTx(client, input.tenantId, { editorId: input.createdBy });

    // Shift first, as in finalizePosSale(): the drawer cannot be counted and closed while this money
    // is being written into it. A repeated request is still answered after its shift closed.
    const shiftOpen = !input.shiftId || await lockOpenShiftInTx(client, input.tenantId, input.shiftId);
    const expectedPayment = { orderId: input.orderId, amount, method: input.method };
    const earlyKeyState = await depositKeyState(client, input.tenantId, idempotencyKey, expectedPayment);
    if (earlyKeyState === "CONFLICT") {
      await client.query("ROLLBACK");
      return { status: "INVALID", reason: DEPOSIT_KEY_CONFLICT_REASON };
    }
    if (earlyKeyState === "REPLAY") {
      const replay = await client.query<any>(
        `SELECT * FROM bms_pos_deposits WHERE tenant_id = $1 AND order_id = $2`,
        [input.tenantId, input.orderId]
      );
      if (replay.rows[0]) {
        await client.query("ROLLBACK");
        return { status: "TAKEN", deposit: mapDeposit(replay.rows[0]), replayed: true };
      }
    }

    if (!shiftOpen) {
      await client.query("ROLLBACK");
      return { status: "INVALID", reason: SHIFT_CLOSED_REASON };
    }

    const ord = await client.query<any>(
      `SELECT id, status, total_amount, shipping_fee, location_id, customer_id,
              (restaurant_check_id IS NOT NULL OR board_game_session_id IS NOT NULL
                OR board_game_billing_group_id IS NOT NULL) AS running_bill
         FROM bms_orders WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
      [input.tenantId, input.orderId]
    );
    const order = ord.rows[0];
    if (!order) {
      await client.query("ROLLBACK");
      return { status: "ORDER_NOT_ELIGIBLE", reason: "ไม่พบบิลนี้" };
    }
    if (order.status !== "PENDING") {
      await client.query("ROLLBACK");
      return { status: "ORDER_NOT_ELIGIBLE", reason: `บิลสถานะ ${order.status} รับมัดจำไม่ได้` };
    }
    if (order.running_bill) {
      await client.query("ROLLBACK");
      return { status: "ORDER_NOT_ELIGIBLE", reason: "บิลโต๊ะและบิลบอร์ดเกมรับมัดจำที่นี่ไม่ได้ ให้คิดเงินที่หน้าบิลนั้น" };
    }
    if (input.expectedLocationId && order.location_id !== input.expectedLocationId) {
      await client.query("ROLLBACK");
      return { status: "ORDER_NOT_ELIGIBLE", reason: "บิลนี้จองสินค้าที่สาขาอื่น" };
    }
    const activePayment = await client.query(
      `SELECT 1 FROM bms_payments
        WHERE tenant_id = $1 AND order_id = $2
          AND status IN ('PENDING', 'CONFIRMED')
        LIMIT 1`,
      [input.tenantId, input.orderId]
    );
    if (activePayment.rowCount) {
      await client.query("ROLLBACK");
      return { status: "ORDER_NOT_ELIGIBLE", reason: "บิลนี้มีรายการชำระเงินอยู่แล้ว จึงรับมัดจำซ้ำไม่ได้" };
    }

    const total = round2(Number(order.total_amount) + Number(order.shipping_fee ?? 0));
    if (amount >= total) {
      await client.query("ROLLBACK");
      return {
        status: "INVALID",
        reason: `ยอดมัดจำต้องน้อยกว่ายอดบิล (฿${total.toFixed(2)}) — จ่ายครบคือปิดการขายตามปกติ`,
      };
    }

    const existing = await client.query<any>(
      `SELECT d.*,
              EXISTS (
                SELECT 1 FROM bms_payments p
                 WHERE p.tenant_id = d.tenant_id AND p.order_id = d.order_id
                   AND p.idempotency_key = $3
              ) AS replay
         FROM bms_pos_deposits d
        WHERE d.tenant_id = $1 AND d.order_id = $2`,
      [input.tenantId, input.orderId, idempotencyKey]
    );
    if (existing.rowCount) {
      await client.query("ROLLBACK");
      if (existing.rows[0].replay) {
        // A concurrent first attempt committed while we waited on the order lock: re-check that it
        // was this exact payment before reporting it as ours.
        const lateKeyState = await depositKeyState(client, input.tenantId, idempotencyKey, expectedPayment);
        return lateKeyState === "REPLAY"
          ? { status: "TAKEN", deposit: mapDeposit(existing.rows[0]), replayed: true }
          : { status: "INVALID", reason: DEPOSIT_KEY_CONFLICT_REASON };
      }
      return { status: "INVALID", reason: "บิลนี้มีมัดจำอยู่แล้ว" };
    }

    // เงินมัดจำเป็นการชำระเงินจริง — ลงตาราง payments ให้เห็นในกะและรายงาน
    // สถานะ CONFIRMED เพราะเงินอยู่ในมือร้านแล้ว ต่างจาก PENDING ที่รอตรวจสลิป
    await client.query(
      `INSERT INTO bms_payments
         (tenant_id, order_id, method, amount, status, verified_by, idempotency_key, received_shift_id, confirmed_at, updated_at)
       VALUES ($1,$2,$3,$4,'CONFIRMED',$5,$6,$7,now(),now())`,
      [input.tenantId, input.orderId, input.method, amount, input.createdBy, idempotencyKey, input.shiftId ?? null]
    );

    const ins = await client.query<any>(
      `INSERT INTO bms_pos_deposits
         (tenant_id, order_id, location_id, device_id, shift_id, customer_id, customer_note,
          total_amount, deposit_paid, due_at, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::timestamptz,$11)
       RETURNING *`,
      [input.tenantId, input.orderId, order.location_id, input.deviceId ?? null, input.shiftId ?? null,
        order.customer_id ?? null, input.customerNote ?? null, total, amount,
        input.dueAt ?? null, input.createdBy]
    );
    await client.query(
      `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
       VALUES ($1,$2,'pos.deposit.take',$3,$4)`,
      [input.tenantId, input.createdBy, input.orderId,
        JSON.stringify({ amount, total, method: input.method })]
    );
    await client.query("COMMIT");
    return { status: "TAKEN", deposit: mapDeposit(ins.rows[0]), replayed: false };
  } catch (err) {
    try { await client.query("ROLLBACK"); } catch {}
    throw err;
  } finally {
    client.release();
  }
}

const DEPOSIT_KEY_CONFLICT_REASON =
  "idempotencyKey นี้ใช้กับรายการเงินอื่นแล้ว — รายการก่อนหน้าอาจบันทึกไปแล้ว ตรวจยอดมัดจำก่อนทำใหม่";

/**
 * A deposit payment key replays only the exact payment it was first used for. The same key with a
 * different bill, amount or method is a conflict: reporting the earlier payment as this request's
 * success would tell the cashier money was recorded that never was.
 */
async function depositKeyState(
  client: import("pg").PoolClient,
  tenantId: string,
  key: string,
  expected: { orderId: string; amount: number; method: string },
): Promise<"NONE" | "REPLAY" | "CONFLICT"> {
  const res = await client.query<{ order_id: string; amount: string; method: string }>(
    `SELECT order_id, amount, method FROM bms_payments WHERE tenant_id = $1 AND idempotency_key = $2 LIMIT 1`,
    [tenantId, key]
  );
  const row = res.rows[0];
  if (!row) return "NONE";
  return row.order_id === expected.orderId
    && round2(Number(row.amount)) === expected.amount
    && row.method === expected.method
    ? "REPLAY"
    : "CONFLICT";
}

const SHIFT_CLOSED_REASON = "กะนี้ปิดแล้ว เปิดกะใหม่ก่อนรับเงิน";

/**
 * Holds the shift open until this transaction ends. `false` = already closed: its cash was counted
 * without this money.
 */
async function lockOpenShiftInTx(
  client: import("pg").PoolClient, tenantId: string, shiftId: string
): Promise<boolean> {
  const res = await client.query(
    `SELECT 1 FROM bms_pos_shifts WHERE tenant_id = $1 AND id = $2 AND status = 'OPEN' FOR UPDATE`,
    [tenantId, shiftId]
  );
  return Boolean(res.rowCount);
}

/** เพิ่มเงินมัดจำงวดถัดไป (ลูกค้ามาจ่ายเพิ่มแต่ยังไม่ครบ) */
export async function addToDeposit(input: {
  tenantId: string; orderId: string; amount: number; method: string; actorUserId: string;
  locationId?: string | null;
  /** The open shift whose drawer receives this money. */
  shiftId: string;
  idempotencyKey: string;
}): Promise<TakeDepositResult> {
  const amount = round2(Number(input.amount));
  if (!Number.isFinite(amount) || amount <= 0) return { status: "INVALID", reason: "ยอดต้องมากกว่า 0" };
  if (!DEPOSIT_METHODS.has(input.method)) return { status: "INVALID", reason: DEPOSIT_METHOD_REASON };
  const idempotencyKey = input.idempotencyKey.trim();
  if (!idempotencyKey || idempotencyKey.length > 240) return { status: "INVALID", reason: "idempotencyKey ไม่ถูกต้อง" };

  const client = await getClient();
  try {
    await beginTenantTx(client, input.tenantId, { editorId: input.actorUserId });
    // Shift → deposit → order, the order settleDepositSale() uses. A repeated request is still
    // answered from what it wrote, even after its shift closed.
    const shiftOpen = await lockOpenShiftInTx(client, input.tenantId, input.shiftId);
    const cur = await client.query<any>(
      `SELECT * FROM bms_pos_deposits
        WHERE tenant_id = $1 AND order_id = $2
          AND ($3::uuid IS NULL OR location_id = $3)
        FOR UPDATE`,
      [input.tenantId, input.orderId, input.locationId ?? null]
    );
    const dep = cur.rows[0];
    if (!dep) {
      await client.query("ROLLBACK");
      return { status: "INVALID", reason: "ไม่พบมัดจำที่ยังเปิดอยู่ของบิลนี้" };
    }
    const keyState = await depositKeyState(client, input.tenantId, idempotencyKey, {
      orderId: input.orderId, amount, method: input.method,
    });
    if (keyState !== "NONE") {
      await client.query("ROLLBACK");
      return keyState === "REPLAY"
        ? { status: "TAKEN", deposit: mapDeposit(dep), replayed: true }
        : { status: "INVALID", reason: DEPOSIT_KEY_CONFLICT_REASON };
    }
    if (dep.status !== "OPEN") {
      await client.query("ROLLBACK");
      return { status: "INVALID", reason: "ไม่พบมัดจำที่ยังเปิดอยู่ของบิลนี้" };
    }
    if (!shiftOpen) {
      await client.query("ROLLBACK");
      return { status: "INVALID", reason: SHIFT_CLOSED_REASON };
    }
    const order = await client.query<{ status: string }>(
      `SELECT status FROM bms_orders WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
      [input.tenantId, input.orderId]
    );
    if (order.rows[0]?.status !== "PENDING") {
      await client.query("ROLLBACK");
      return { status: "INVALID", reason: `บิลสถานะ ${order.rows[0]?.status ?? "ไม่พบ"} รับมัดจำเพิ่มไม่ได้` };
    }
    const remaining = round2(Number(dep.total_amount) - Number(dep.deposit_paid));
    if (amount >= remaining) {
      await client.query("ROLLBACK");
      return {
        status: "INVALID",
        reason: `เหลือค้างอยู่ ฿${remaining.toFixed(2)} — จ่ายเท่านี้พอดีคือรับของ ต้องปิดบิลไม่ใช่เพิ่มมัดจำ`,
      };
    }

    await client.query(
      `INSERT INTO bms_payments
         (tenant_id, order_id, method, amount, status, verified_by, idempotency_key, received_shift_id, confirmed_at, updated_at)
       VALUES ($1,$2,$3,$4,'CONFIRMED',$5,$6,$7,now(),now())`,
      [input.tenantId, input.orderId, input.method, amount, input.actorUserId, idempotencyKey, input.shiftId]
    );
    const upd = await client.query<any>(
      `UPDATE bms_pos_deposits SET deposit_paid = deposit_paid + $3, updated_at = now()
        WHERE tenant_id = $1 AND id = $2 RETURNING *`,
      [input.tenantId, dep.id, amount]
    );
    await client.query(
      `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
       VALUES ($1,$2,'pos.deposit.add',$3,$4)`,
      [input.tenantId, input.actorUserId, input.orderId,
        JSON.stringify({ amount, method: input.method, depositPaid: Number(upd.rows[0].deposit_paid) })]
    );
    await client.query("COMMIT");
    return { status: "TAKEN", deposit: mapDeposit(upd.rows[0]) };
  } catch (err) {
    try { await client.query("ROLLBACK"); } catch {}
    throw err;
  } finally {
    client.release();
  }
}

export type CancelDepositResult =
  /** refundableCash = the cash part no drawer has paid out yet; cashOutRecorded = what this register paid out. */
  | { status: "CANCELLED"; refundable: number; refundableCash: number; cashOutRecorded?: number }
  | { status: "FORFEITED"; forfeited: number }
  | { status: "INVALID"; reason: string };

/**
 * Payments that go back with the deposit. An order that ends with its deposit returns all its cash, including
 * deposits from before 9.2 stored a key. On an order the customer keeps, only the deposit's own payments count:
 * takeDeposit() and addToDeposit() are the only ones that store a key.
 */
const DEPOSIT_PAYMENT = `(p.idempotency_key IS NOT NULL OR EXISTS (
  SELECT 1 FROM bms_orders o WHERE o.tenant_id = p.tenant_id AND o.id = p.order_id AND o.status IN ('PENDING','CANCELLED')))`;

/** What is left of payment `p` after refunds and returns already recorded against it. */
const UNREFUNDED_AMOUNT = `GREATEST(0, p.amount - p.refunded_amount - COALESCE((
  SELECT SUM(a.amount) FROM bms_pos_refund_allocations a
   WHERE a.tenant_id = p.tenant_id AND a.payment_id = p.id), 0))`;

/**
 * ยกเลิกมัดจำ — ของกลับไปขายได้ และร้านตัดสินใจว่าคืนเงินหรือยึด
 *
 * การคืนหรือยึดเป็นข้อตกลงระหว่างร้านกับลูกค้า ระบบจึงไม่เลือกแทน · เมื่อเลือกคืนที่เครื่องขาย
 * ส่วนที่รับมาเป็นเงินสดจะลงเป็นเงินออกของกะนั้นในทรานแซกชันเดียวกัน ไม่งั้นยอดลิ้นชักเกินจริง ·
 * ถ้าไม่ได้หยิบจากลิ้นชัก (`cashRefundFrom: "OTHER"`) จะไม่ลงให้ · ผู้ทำต้องมีสิทธิ์
 * `pos.deposit.cancel` ซึ่งผู้เรียกตรวจแล้ว จึงบันทึกคนเดียวกันเป็นผู้อนุมัติ แบบเดียวกับการคืนสินค้า
 *
 * บิลที่ยังรอชำระถูกยกเลิกไปด้วยผ่าน cancelOrderInTx เพื่อให้เส้นทางคืนของมีที่เดียว ·
 * บิลที่เลยขั้นนั้นแล้ว (ข้อมูลเก่าที่สลิปเต็มยอดถูกยืนยันทับมัดจำ) ลูกค้าจ่ายครบแล้ว จึงปิดเฉพาะมัดจำ
 * และคืนเฉพาะเงินของมัดจำเอง
 */
export async function closeDeposit(input: {
  tenantId: string;
  orderId: string;
  outcome: "CANCELLED" | "FORFEITED";
  reason: string;
  actorUserId: string;
  locationId?: string | null;
  /** The register returning the money. Without one no drawer is touched. */
  register?: { deviceId: string; shiftId: string } | null;
  cashRefundFrom?: "DRAWER" | "OTHER";
}): Promise<CancelDepositResult> {
  const reason = input.reason.trim();
  if (!reason) return { status: "INVALID", reason: "ต้องระบุเหตุผล" };
  if (reason.length > 300) return { status: "INVALID", reason: "เหตุผลยาวเกินไป" };

  const register = input.outcome === "CANCELLED" && input.cashRefundFrom !== "OTHER" ? input.register ?? null : null;

  const client = await getClient();
  try {
    await beginTenantTx(client, input.tenantId, { editorId: input.actorUserId });
    // Shift → deposit → order, the order addToDeposit() and settleDepositSale() use.
    const shift = register ? (await client.query<{ opening_float: string }>(
      `SELECT opening_float FROM bms_pos_shifts
        WHERE tenant_id = $1 AND id = $2 AND device_id = $3 AND status = 'OPEN' FOR UPDATE`,
      [input.tenantId, register.shiftId, register.deviceId]
    )).rows[0] : undefined;
    const cur = await client.query<any>(
      `SELECT * FROM bms_pos_deposits
        WHERE tenant_id = $1 AND order_id = $2
          AND ($3::uuid IS NULL OR location_id = $3)
        FOR UPDATE`,
      [input.tenantId, input.orderId, input.locationId ?? null]
    );
    const dep = cur.rows[0];
    if (!dep) {
      await client.query("ROLLBACK");
      return { status: "INVALID", reason: "ไม่พบมัดจำที่ยังเปิดอยู่ของบิลนี้" };
    }
    const cashOutKey = `deposit-refund:${dep.id}`;
    // Cash the back office or a return already paid back is not returned a second time.
    const cash = (await client.query<{ total: string; recorded: string }>(
      `SELECT COALESCE((SELECT SUM(${UNREFUNDED_AMOUNT})
                          FROM bms_payments p
                         WHERE p.tenant_id = $1 AND p.order_id = $2 AND p.method = 'CASH'
                           AND p.status = 'CONFIRMED' AND ${DEPOSIT_PAYMENT}), 0) AS total,
              COALESCE((SELECT amount FROM bms_pos_cash_movements
                         WHERE tenant_id = $1 AND idempotency_key = $3), 0) AS recorded`,
      [input.tenantId, input.orderId, cashOutKey]
    )).rows[0];
    const paid = Number(dep.deposit_paid);
    // A recorded cash-out always returned everything owed and marked those payments refunded. Closings
    // made before the payments were marked still show them as unpaid, so the record decides.
    const owedCash = Number(cash.recorded) > 0 ? 0 : round2(Number(cash.total));
    const cashOut = register && dep.status === "OPEN" ? owedCash : 0;
    const cashOutRecorded = round2(Number(cash.recorded) + cashOut);
    const closed: CancelDepositResult = input.outcome === "FORFEITED"
      ? { status: "FORFEITED", forfeited: paid }
      : { status: "CANCELLED", refundable: paid, refundableCash: round2(owedCash - cashOut),
          ...(cashOutRecorded > 0 ? { cashOutRecorded } : {}) };
    if (dep.status === input.outcome) {
      await client.query("ROLLBACK");
      return closed;
    }
    if (dep.status !== "OPEN") {
      await client.query("ROLLBACK");
      return { status: "INVALID", reason: `มัดจำอยู่สถานะ ${dep.status} ปิดซ้ำไม่ได้` };
    }
    if (register && cashOut > 0) {
      if (!shift) {
        await client.query("ROLLBACK");
        return { status: "INVALID", reason: SHIFT_CLOSED_REASON };
      }
      const drawer = await drawerExpectedInTx(client, input.tenantId, register.shiftId, Number(shift.opening_float));
      if (cashOut > drawer + 0.001) {
        await client.query("ROLLBACK");
        return { status: "INVALID", reason: `เงินสดที่ควรมีในลิ้นชักไม่พอคืนมัดจำ ฿${cashOut.toFixed(2)} — นำเงินเข้าลิ้นชักก่อน หรือเลือกคืนโดยไม่ใช้เงินในลิ้นชัก` };
      }
    }
    // ปิดมัดจำ = ลูกค้าไม่มารับของแล้ว ไม่ว่าเงินจะคืนหรือถูกยึด ของที่จองไว้ต้อง
    // กลับไปขายได้ใน transaction เดียวกัน ห้าม commit สถานะมัดจำก่อนแล้วค่อยคืนของ
    // เพราะถ้าขั้นหลังล้ม reserved_stock จะค้างโดยไม่มีรายการ OPEN ให้ตามแก้
    const order = await client.query<{ status: string }>(
      `SELECT status FROM bms_orders WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
      [input.tenantId, input.orderId]
    );
    // Only an unpaid order goes away with its deposit. One already cancelled gave its goods back then,
    // and one paid in full, packed or shipped still belongs to the customer.
    const cancelsOrder = order.rows[0]?.status === "PENDING";
    if (cancelsOrder && !(await cancelOrderInTx(client, input.tenantId, input.orderId))) {
      await client.query("ROLLBACK");
      return { status: "INVALID", reason: "บิลนี้ไม่ได้อยู่ในสถานะที่ยกเลิกและคืนของจองได้" };
    }
    await client.query(
      `UPDATE bms_pos_deposits
          SET status = $3, cancelled_at = now(), cancelled_by = $4, cancel_reason = $5, updated_at = now()
        WHERE tenant_id = $1 AND id = $2`,
      [input.tenantId, dep.id, input.outcome, input.actorUserId, reason]
    );
    let refundedPaymentIds: string[] = [];
    if (register && cashOut > 0) {
      // The money has left the drawer, so the back office must not offer to return it again. The payment
      // stays CONFIRMED: it was really received in its own shift, and the cash-out is what offsets it.
      refundedPaymentIds = (await client.query<{ id: string }>(
        `UPDATE bms_payments p
            SET refunded_amount = p.refunded_amount + ${UNREFUNDED_AMOUNT},
                refunded_at = COALESCE(p.refunded_at, now()), updated_at = now()
          WHERE p.tenant_id = $1 AND p.order_id = $2 AND p.method = 'CASH' AND p.status = 'CONFIRMED'
            AND ${DEPOSIT_PAYMENT} AND ${UNREFUNDED_AMOUNT} > 0
          RETURNING p.id`,
        [input.tenantId, input.orderId]
      )).rows.map((row) => row.id);
      const moved = await client.query<{ id: string }>(
        `INSERT INTO bms_pos_cash_movements
           (tenant_id, shift_id, device_id, direction, amount, reason, actor_user_id, approved_by, idempotency_key)
         VALUES ($1,$2,$3,'OUT',$4,$5,$6,$6,$7) RETURNING id`,
        [input.tenantId, register.shiftId, register.deviceId, cashOut,
          `คืนมัดจำ ${input.orderId.slice(0, 8)}: ${reason}`.slice(0, 200), input.actorUserId, cashOutKey]
      );
      await client.query(
        `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
         VALUES ($1, $2, 'pos.cash.movement', $3, $4)`,
        [input.tenantId, input.actorUserId, moved.rows[0].id, JSON.stringify({ shiftId: register.shiftId,
          deviceId: register.deviceId, direction: "OUT", amount: cashOut, reason, approvedBy: input.actorUserId, depositId: dep.id })]
      );
    }
    await client.query(
      `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
       VALUES ($1,$2,'pos.deposit.close',$3,$4)`,
      [input.tenantId, input.actorUserId, input.orderId,
        JSON.stringify({ outcome: input.outcome, reason, depositPaid: paid, ...(cancelsOrder ? {} : { orderKept: order.rows[0]?.status ?? null }), ...(cashOut > 0 ? { cashOut, refundedPaymentIds } : {}) })]
    );
    if (cancelsOrder) await enqueueOrderStatusEmailInTx(client, input.tenantId, input.orderId, "cancelled");
    await client.query("COMMIT");
    if (cancelsOrder) await afterOrderCancellationCommitted(input.tenantId, input.orderId);
    return closed;
  } catch (err) {
    try { await client.query("ROLLBACK"); } catch {}
    throw err;
  } finally {
    client.release();
  }
}

/** ปิดมัดจำเมื่อลูกค้ามารับของและจ่ายครบ — เรียกในทรานแซกชันที่ปิดการขาย */
export async function markDepositCompletedInTx(
  client: import("pg").PoolClient, tenantId: string, orderId: string
): Promise<void> {
  const updated = await client.query(
    `UPDATE bms_pos_deposits
        SET status = 'COMPLETED', deposit_paid = total_amount, completed_at = now(), updated_at = now()
      WHERE tenant_id = $1 AND order_id = $2 AND status = 'OPEN'`,
    [tenantId, orderId]
  );
  if (!updated.rowCount) throw new Error("มัดจำไม่ได้อยู่สถานะ OPEN ระหว่างปิดการขาย");
}
