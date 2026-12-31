// =============================================================
// BMS — นับสต็อก / stock take (7.98)
// -------------------------------------------------------------
// กับดักหลักของการนับสต็อก: ระหว่างที่คนเดินนับ ร้านยังขายอยู่
//
// ถ้าตอนปิดใบนับเอา "จำนวนที่นับได้" ไปทับ current_stock ตรง ๆ ของที่ขายไป
// ระหว่างนับจะถูกเสกกลับมา (นับได้ 10 ตอน 9 โมง ขายไป 3 ตอน 10 โมง ปิดใบนับ
// ตอนเที่ยงแล้วสต็อกกลายเป็น 10 ทั้งที่ควรเป็น 7)
//
// จึงเก็บ snapshot_qty ตอนที่ "เพิ่มรายการเข้าใบนับ" แล้วตอนปิดใบคิดเป็น
// ส่วนต่าง (counted − snapshot) บวกเข้ากับยอดปัจจุบัน ไม่ใช่ทับค่า
// ยอดขายระหว่างนับจึงรอด และส่วนต่างที่บันทึกคือ "ของที่หายจริง" เท่านั้น
// =============================================================

import type { PoolClient } from "pg";
import { getClient } from "@/lib/db";
import { beginTenantTx } from "./tenant";
import { queryInTenantTx } from "./tenantQuery";
import { assertNoQualityHold, LotQualityHoldError, type QualityHoldRejection } from "./lotQuality";
import { recordMovement } from "./movements";
import { resolveStockVariantCodeInTx } from "./productConfiguration";
import { insertWithDailyDocNo } from "./dailyDocNo";
import {
  inventoryIdempotency,
  replayInventoryResult,
  storeInventoryResult,
} from "./inventoryIdempotency";

/**
 * บันทึก audit ในทรานแซกชันเดียวกับส่วนต่างที่เพิ่งลงสต็อก
 *
 * ตั้งใจไม่ log ทีละรายการที่นับ (recordCountItem) — ใบนับชั้นเดียวมีหลายร้อย
 * บรรทัด ถ้า log หมดจะกลบทุกอย่างใน audit log จนไม่มีใครอ่าน · สิ่งที่ต้องตรวจ
 * ได้คือ "ใครเป็นคนยอมรับว่าของหายไปเท่านี้" = ตอนปิดใบนับ ไม่ใช่ตอนเดินนับ
 */
async function auditInTx(
  client: PoolClient,
  tenantId: string,
  actor: string,
  action: string,
  target: string,
  meta: Record<string, unknown>,
): Promise<void> {
  await client.query(
    `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
     VALUES ($1, $2, $3, $4, $5)`,
    [tenantId, String(actor), action, target, JSON.stringify(meta)],
  );
}

export type StockCountStatus = "DRAFT" | "APPLIED" | "CANCELLED";

export type StockCountItem = {
  id: number;
  sku: string;
  productName: string | null;
  size: string;
  snapshotQty: number;
  countedQty: number;
  /** counted − snapshot · ลบ = ของหาย บวก = ของเกิน */
  variance: number;
  note: string | null;
};

export type StockCount = {
  id: string;
  countNo: string;
  locationId: string;
  locationName: string | null;
  status: StockCountStatus;
  note: string | null;
  createdByName: string | null;
  appliedAt: string | null;
  createdAt: string;
  items: StockCountItem[];
  /** ผลรวมของที่หาย (ค่าลบ) และของเกิน (ค่าบวก) — ตัวเลขที่บัญชีต้องเห็น */
  varianceUnits: number;
};

const toISO = (v: unknown): string =>
  v instanceof Date ? v.toISOString() : String(v ?? "");

function locationAllowed(allowed: string[] | null | undefined, locationId: string): boolean {
  return !allowed || allowed.includes(locationId);
}

/** A saved retry result must never bypass today's branch restriction. */
async function countVisibleInTx(
  client: PoolClient, tenantId: string, countId: string, allowedLocationIds?: string[] | null,
): Promise<boolean> {
  if (allowedLocationIds == null) return true;
  const found = await client.query(
    `SELECT 1 FROM bms_stock_counts
      WHERE tenant_id = $1 AND id = $2 AND location_id = ANY($3::uuid[])`,
    [tenantId, countId, allowedLocationIds],
  );
  return Boolean(found.rowCount);
}

export async function listStockCounts(
  tenantId: string,
  status?: StockCountStatus | null,
  limit = 50,
  id?: string | null,
  locationId?: string | null,
  /** `null`/omitted = every branch (unrestricted actor or a device already pinned to its branch). */
  allowedLocationIds?: string[] | null,
): Promise<StockCount[]> {
  const res = await queryInTenantTx<any>(tenantId,
    `SELECT c.*, l.name AS location_name, COALESCE(u.name, u.email) AS created_by_name
       FROM bms_stock_counts c
       LEFT JOIN bms_locations l ON l.id = c.location_id AND l.tenant_id = c.tenant_id
       LEFT JOIN users u ON u.id = c.created_by
      WHERE c.tenant_id = $1
        AND ($2::text IS NULL OR c.status = $2)
        AND ($4::uuid IS NULL OR c.id = $4)
        AND ($5::uuid IS NULL OR c.location_id = $5)
        AND ($6::uuid[] IS NULL OR c.location_id = ANY($6::uuid[]))
      ORDER BY c.created_at DESC
      LIMIT $3`,
    [
      tenantId,
      status ?? null,
      Math.min(Math.max(limit, 1), 200),
      id ?? null,
      locationId ?? null,
      allowedLocationIds ?? null,
    ],
  );
  if (!res.rows.length) return [];

  const items = await queryInTenantTx<any>(tenantId,
    `SELECT i.*, p.name AS product_name
       FROM bms_stock_count_items i
       LEFT JOIN bms_products p ON p.sku = i.product_sku AND p.tenant_id = i.tenant_id
      WHERE i.tenant_id = $1 AND i.count_id = ANY($2::uuid[])
      ORDER BY i.id`,
    [tenantId, res.rows.map((r: any) => r.id)],
  );
  const byCount = new Map<string, StockCountItem[]>();
  for (const row of items.rows as any[]) {
    const list = byCount.get(row.count_id) ?? [];
    list.push({
      id: Number(row.id),
      sku: row.product_sku,
      productName: row.product_name ?? null,
      size: row.size,
      snapshotQty: Number(row.snapshot_qty),
      countedQty: Number(row.counted_qty),
      variance: Number(row.counted_qty) - Number(row.snapshot_qty),
      note: row.note ?? null,
    });
    byCount.set(row.count_id, list);
  }

  return res.rows.map((r: any) => {
    const list = byCount.get(r.id) ?? [];
    return {
      id: r.id,
      countNo: r.count_no,
      locationId: r.location_id,
      locationName: r.location_name ?? null,
      status: r.status,
      note: r.note ?? null,
      createdByName: r.created_by_name ?? null,
      appliedAt: r.applied_at ? toISO(r.applied_at) : null,
      createdAt: toISO(r.created_at),
      items: list,
      varianceUnits: list.reduce((sum, i) => sum + i.variance, 0),
    };
  });
}

export async function getStockCount(
  tenantId: string,
  id: string,
  allowedLocationIds?: string[] | null,
): Promise<StockCount | null> {
  const counts = await listStockCounts(tenantId, null, 1, id, null, allowedLocationIds);
  return counts[0] ?? null;
}

export type CreateCountResult =
  | { status: "CREATED"; countId: string; countNo: string }
  | { status: "INVALID"; reason: string };

export async function createStockCount(input: {
  tenantId: string;
  locationId: string;
  note?: string | null;
  createdBy: string;
  idempotencyKey?: string | null;
  allowedLocationIds?: string[] | null;
}): Promise<CreateCountResult> {
  if (!input.idempotencyKey?.trim() || input.idempotencyKey.trim().length < 8 || input.idempotencyKey.trim().length > 200) {
    return { status: "INVALID", reason: "idempotencyKey ไม่ถูกต้อง" };
  }
  if (input.allowedLocationIds && !input.allowedLocationIds.includes(input.locationId)) {
    return { status: "INVALID", reason: "ไม่มีสิทธิ์นับสต็อกของสาขานี้" };
  }
  const idempotency = inventoryIdempotency(
    "count.create",
    input.idempotencyKey,
    {
      locationId: input.locationId,
      note: input.note?.trim() || null,
    },
  );
  const client = await getClient();
  try {
    await beginTenantTx(client, input.tenantId, { editorId: input.createdBy });
    const replay = await replayInventoryResult<CreateCountResult>(
      client,
      input.tenantId,
      idempotency,
    );
    if (replay) {
      await client.query("COMMIT");
      return replay;
    }

    const loc = await client.query(
      `SELECT id FROM bms_locations WHERE tenant_id = $1 AND id = $2 AND active`,
      [input.tenantId, input.locationId],
    );
    if (!loc.rowCount) {
      await client.query("ROLLBACK");
      return { status: "INVALID", reason: "ไม่พบสาขานี้ หรือสาขาถูกปิดใช้งาน" };
    }

    const { countId, countNo } = await insertWithDailyDocNo(
      client,
      { tenantId: input.tenantId, table: "bms_stock_counts", prefix: "CNT" },
      async (docNo) => {
        const ins = await client.query<{ id: string }>(
          `INSERT INTO bms_stock_counts (tenant_id, count_no, location_id, note, created_by)
           VALUES ($1,$2,$3,$4,$5) RETURNING id`,
          [
            input.tenantId,
            docNo,
            input.locationId,
            input.note ?? null,
            input.createdBy,
          ],
        );
        return { countId: ins.rows[0].id, countNo: docNo };
      },
    );
    await auditInTx(
      client,
      input.tenantId,
      input.createdBy,
      "inventory.count.create",
      countId,
      {
        countNo,
        locationId: input.locationId,
      },
    );
    const response = { status: "CREATED" as const, countId, countNo };
    await storeInventoryResult(client, input.tenantId, idempotency, response);
    await client.query("COMMIT");
    return response;
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {}
    throw err;
  } finally {
    client.release();
  }
}

export type CountItemResult =
  /** `openTableQty`: still in the system figure although the kitchen already used it for unpaid tables. */
  | { status: "OK"; snapshotQty: number; variance: number; openTableQty: number;
      /** Number of the other count that moved this item, after which the comparison began again. */
      restartedAfterCount: string | null }
  | { status: "NOT_FOUND" }
  | { status: "WRONG_STATE"; current: StockCountStatus }
  | { status: "INVALID"; reason: string };

/** Another count that already adjusted this item after this sheet wrote its line. */
const NEWER_COUNT_SQL = `SELECT other.count_no
   FROM bms_stock_count_items mine
   JOIN bms_stock_count_items counted ON counted.tenant_id = mine.tenant_id AND counted.count_id <> mine.count_id
    AND counted.product_sku = mine.product_sku AND counted.size = mine.size
    AND counted.counted_qty <> counted.snapshot_qty
   JOIN bms_stock_counts other ON other.tenant_id = counted.tenant_id AND other.id = counted.count_id
    AND other.location_id = $3 AND other.status = 'APPLIED' AND other.applied_at > mine.created_at
  WHERE mine.tenant_id = $1 AND mine.count_id = $2 AND mine.product_sku = $4 AND mine.size = $5
  LIMIT 1`;

/**
 * บันทึกจำนวนที่นับได้ของ 1 รายการ
 *
 * snapshot ถูกจับ "ตอนกรอกครั้งแรก" และไม่อัปเดตเมื่อกรอกซ้ำ — คนนับแก้ตัวเลข
 * ที่กรอกผิดได้โดยฐานเปรียบเทียบไม่ขยับ ถ้า snapshot ขยับตามทุกครั้งที่แก้
 * ยอดขายที่เกิดระหว่างนั้นจะถูกกลืนเข้าไปในส่วนต่างของการนับ
 */
export async function recordCountItem(input: {
  tenantId: string;
  countId: string;
  sku: string;
  size: string;
  countedQty: number;
  note?: string | null;
  actorUserId: string;
  idempotencyKey?: string | null;
  allowedLocationIds?: string[] | null;
}): Promise<CountItemResult> {
  const counted = input.countedQty;
  if (!Number.isInteger(counted) || counted < 0 || counted > 2_147_483_647)
    return { status: "INVALID", reason: "จำนวนที่นับได้ไม่ถูกต้อง" };
  const idempotency = inventoryIdempotency("count.item", input.idempotencyKey, {
    countId: input.countId,
    sku: input.sku.trim(),
    size: input.size.trim().toUpperCase(),
    countedQty: counted,
    note: input.note?.trim() || null,
  });

  const client = await getClient();
  try {
    await beginTenantTx(client, input.tenantId, {
      editorId: input.actorUserId,
    });
    if (!(await countVisibleInTx(client, input.tenantId, input.countId, input.allowedLocationIds))) {
      await client.query("ROLLBACK");
      return { status: "NOT_FOUND" };
    }
    const replay = await replayInventoryResult<CountItemResult>(
      client,
      input.tenantId,
      idempotency,
    );
    if (replay) {
      await client.query("COMMIT");
      return replay;
    }

    const head = await client.query<{
      status: StockCountStatus;
      location_id: string;
    }>(
      `SELECT status, location_id FROM bms_stock_counts WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
      [input.tenantId, input.countId],
    );
    // A count in a branch the actor cannot see does not exist for them.
    if (!head.rowCount || !locationAllowed(input.allowedLocationIds, head.rows[0].location_id)) {
      await client.query("ROLLBACK");
      return { status: "NOT_FOUND" };
    }
    if (head.rows[0].status !== "DRAFT") {
      await client.query("ROLLBACK");
      return { status: "WRONG_STATE", current: head.rows[0].status };
    }

    const prod = await client.query<{
      serial_tracked: boolean;
      is_bundle: boolean;
      stock_policy: string;
      lot_tracking: boolean;
      expiry_tracking: boolean;
    }>(
      `SELECT p.serial_tracked, p.is_bundle,
              COALESCE(policy.stock_policy, CASE WHEN p.is_bundle THEN 'BUNDLE' ELSE 'DIRECT' END) AS stock_policy,
              COALESCE(policy.lot_tracking, false) AS lot_tracking,
              COALESCE(policy.expiry_tracking, false) AS expiry_tracking
         FROM bms_products p
         LEFT JOIN bms_product_stock_policies policy
           ON policy.tenant_id = p.tenant_id AND policy.product_sku = p.sku
        WHERE p.tenant_id = $1 AND p.sku = $2`,
      [input.tenantId, input.sku],
    );
    if (!prod.rowCount) {
      await client.query("ROLLBACK");
      return { status: "INVALID", reason: `ไม่พบสินค้า ${input.sku}` };
    }
    const product = prod.rows[0];
    if (
      product.serial_tracked ||
      product.is_bundle ||
      product.lot_tracking ||
      product.expiry_tracking ||
      ["SERIALIZED", "BUNDLE", "RECIPE", "NON_STOCK"].includes(
        product.stock_policy,
      )
    ) {
      await client.query("ROLLBACK");
      return {
        status: "INVALID",
        reason: `${input.sku} ต้องนับด้วย workflow เฉพาะ ไม่รองรับการนับแบบยอดรวม`,
      };
    }

    const size = await resolveStockVariantCodeInTx(
      { query: client.query.bind(client) }, input.tenantId, input.sku, input.size);
    const inv = await client.query<{ current_stock: number }>(
      `SELECT current_stock FROM bms_inventory
        WHERE tenant_id = $1 AND location_id = $2 AND product_sku = $3 AND size = $4 FOR SHARE`,
      [input.tenantId, head.rows[0].location_id, input.sku, size],
    );
    const snapshot = inv.rowCount ? inv.rows[0].current_stock : 0;

    const line = [input.tenantId, input.countId, head.rows[0].location_id, input.sku, size];
    // Correcting a typo keeps the figure the shelf was compared with. Once another count has moved the stock
    // that figure is useless, so typing the item again starts a new comparison for this line only,
    // and the person is told, because a figure copied from the old sheet no longer fits.
    const newer = await client.query<{ count_no: string }>(NEWER_COUNT_SQL, line);
    const earlier = newer.rowCount ? null : await client.query<{ counted_qty: number }>(
      `SELECT counted_qty FROM bms_stock_count_items WHERE tenant_id=$1 AND count_id=$2 AND product_sku=$3 AND size=$4`,
      [input.tenantId, input.countId, input.sku, size]);
    const res = await client.query<{ snapshot_qty: number; created_at: string }>(
      `INSERT INTO bms_stock_count_items (tenant_id, count_id, product_sku, size, snapshot_qty, counted_qty, note, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,clock_timestamp())
       ON CONFLICT (count_id, product_sku, size)
         DO UPDATE SET counted_qty = EXCLUDED.counted_qty, note = EXCLUDED.note,
           snapshot_qty = CASE WHEN $8 THEN EXCLUDED.snapshot_qty ELSE bms_stock_count_items.snapshot_qty END,
           created_at = CASE WHEN $8 THEN EXCLUDED.created_at ELSE bms_stock_count_items.created_at END
       RETURNING snapshot_qty, created_at::text AS created_at`,
      [
        input.tenantId,
        input.countId,
        input.sku,
        size,
        snapshot,
        counted,
        input.note ?? null,
        !!newer.rowCount,
      ],
    );
    const kept = Number(res.rows[0].snapshot_qty);
    // Food sent to the kitchen has left the shelf but stays in the system figure until the table pays. What
    // matters is what was cooking when the system figure was read, not which tables are open during a correction.
    // Only a shortage needs explaining: at or above the system figure the cooked food is already in the count.
    const cooking = counted < kept ? await client.query<{ qty: string }>(
      `SELECT COALESCE(SUM(stock.qty), 0)::text AS qty
         FROM bms_restaurant_checks bill
         JOIN bms_orders reserved ON reserved.tenant_id = bill.tenant_id AND reserved.id = bill.current_order_id
          AND (reserved.status = 'PENDING' OR reserved.paid_at > $5::timestamptz)
         JOIN bms_order_items sold ON sold.tenant_id = reserved.tenant_id AND sold.order_id = reserved.id
         JOIN bms_restaurant_check_items dish ON dish.tenant_id = sold.tenant_id
          AND dish.id = sold.restaurant_check_item_id AND dish.status = 'SENT' AND dish.sent_at <= $5::timestamptz
         JOIN bms_order_stock_lines stock ON stock.tenant_id = sold.tenant_id AND stock.order_id = reserved.id
          AND stock.order_item_id = sold.id AND stock.product_sku = $3 AND stock.size = $4
        WHERE bill.tenant_id = $1 AND bill.location_id = $2
          AND (bill.status IN ('OPEN','CLOSING') OR bill.updated_at > $5::timestamptz)`,
      [input.tenantId, head.rows[0].location_id, input.sku, size, res.rows[0].created_at],
    ) : null;
    // Say nothing once the advice was followed (7 on the shelf + 2 cooked, saved as 9), or when adding the
    // food would pass the system figure: a second round of advice would hide what is really missing.
    const cooked = Number(cooking?.rows[0].qty ?? 0), before = earlier?.rows[0]?.counted_qty;
    const advise = counted + cooked <= kept && (before == null || counted !== Number(before) + cooked);
    const response = {
      status: "OK" as const,
      snapshotQty: kept,
      variance: counted - kept,
      openTableQty: advise ? cooked : 0,
      restartedAfterCount: newer.rows[0]?.count_no ?? null,
    };
    await storeInventoryResult(client, input.tenantId, idempotency, response);
    await client.query("COMMIT");
    return response;
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {}
    throw err;
  } finally {
    client.release();
  }
}

export type ApplyCountResult =
  | QualityHoldRejection
  | { status: "APPLIED"; adjustedItems: number; varianceUnits: number }
  | { status: "NOT_FOUND" }
  | { status: "INVALID"; reason: string }
  | { status: "WRONG_STATE"; current: StockCountStatus }
  | {
      status: "WOULD_BREAK_RESERVED";
      sku: string;
      size: string;
      reserved: number;
      wouldBe: number;
    };

/**
 * ปิดใบนับ = ยอมรับส่วนต่างเข้าสต็อกจริง
 *
 * แยกสิทธิ์จากการนับ (inventory.count.apply) เพราะนี่คือการตัดสินใจทางบัญชีว่า
 * ของหายไปเท่านั้นจริง ไม่ใช่งานเดินนับของ
 */
export async function applyStockCount(input: {
  tenantId: string;
  countId: string;
  actorUserId: string;
  idempotencyKey?: string | null;
  allowedLocationIds?: string[] | null;
}): Promise<ApplyCountResult> {
  const idempotency = inventoryIdempotency(
    "count.apply",
    input.idempotencyKey,
    {
      countId: input.countId,
    },
  );
  const client = await getClient();
  try {
    await beginTenantTx(client, input.tenantId, {
      editorId: input.actorUserId,
    });
    if (!(await countVisibleInTx(client, input.tenantId, input.countId, input.allowedLocationIds))) {
      await client.query("ROLLBACK");
      return { status: "NOT_FOUND" };
    }
    const replay = await replayInventoryResult<ApplyCountResult>(
      client,
      input.tenantId,
      idempotency,
    );
    if (replay) {
      await client.query("COMMIT");
      return replay;
    }

    const head = await client.query<{
      status: StockCountStatus;
      location_id: string;
      count_no: string;
    }>(
      `SELECT status, location_id, count_no FROM bms_stock_counts
        WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
      [input.tenantId, input.countId],
    );
    if (!head.rowCount || !locationAllowed(input.allowedLocationIds, head.rows[0].location_id)) {
      await client.query("ROLLBACK");
      return { status: "NOT_FOUND" };
    }
    const c = head.rows[0];
    if (c.status !== "DRAFT") {
      await client.query("ROLLBACK");
      return { status: "WRONG_STATE", current: c.status };
    }

    const items = await client.query<{
      product_sku: string;
      size: string;
      snapshot_qty: number;
      counted_qty: number;
      serial_tracked: boolean;
      is_bundle: boolean;
      stock_policy: string;
      lot_tracking: boolean;
      expiry_tracking: boolean;
    }>(
      `SELECT item.product_sku, item.size, item.snapshot_qty, item.counted_qty,
              product.serial_tracked, product.is_bundle,
              COALESCE(policy.stock_policy,
                CASE WHEN product.is_bundle THEN 'BUNDLE' ELSE 'DIRECT' END) AS stock_policy,
              COALESCE(policy.lot_tracking, false) AS lot_tracking,
              COALESCE(policy.expiry_tracking, false) AS expiry_tracking
         FROM bms_stock_count_items item
         JOIN bms_products product
           ON product.tenant_id = item.tenant_id AND product.sku = item.product_sku
         LEFT JOIN bms_product_stock_policies policy
           ON policy.tenant_id = product.tenant_id AND policy.product_sku = product.sku
        WHERE item.tenant_id = $1 AND item.count_id = $2
        ORDER BY item.id`,
      [input.tenantId, input.countId],
    );

    const unsupported = items.rows.find(
      (item) =>
        item.serial_tracked ||
        item.is_bundle ||
        item.lot_tracking ||
        item.expiry_tracking ||
        ["SERIALIZED", "BUNDLE", "RECIPE", "NON_STOCK"].includes(
          item.stock_policy,
        ),
    );
    if (unsupported) {
      await client.query("ROLLBACK");
      return {
        status: "INVALID" as const,
        reason: `${unsupported.product_sku} ต้องนับด้วย workflow เฉพาะ ไม่รองรับการนับแบบยอดรวม`,
      };
    }

    let adjusted = 0;
    let varianceUnits = 0;

    for (const item of items.rows) {
      const delta = item.counted_qty - item.snapshot_qty;
      if (delta === 0) continue;
      await assertNoQualityHold(client,input.tenantId,c.location_id,item.product_sku,item.size);
      // Actual lot rows are authoritative even when policy flags were never enabled.
      // assertNoQualityHold has already locked the summary row against lot writers.
      const trackedLots = await client.query(
        `SELECT 1 FROM bms_inventory_lots
          WHERE tenant_id=$1 AND location_id=$2 AND product_sku=$3 AND size=$4 LIMIT 1`,
        [input.tenantId, c.location_id, item.product_sku, item.size],
      );
      if (trackedLots.rowCount) {
        await client.query("ROLLBACK");
        return { status: "INVALID", reason: `${item.product_sku} มีล็อตอยู่แล้ว ไม่รองรับการนับแบบยอดรวม` };
      }

      const inv = await client.query<{
        current_stock: number;
        reserved_stock: number;
      }>(
        `SELECT current_stock, reserved_stock FROM bms_inventory
          WHERE tenant_id = $1 AND location_id = $2 AND product_sku = $3 AND size = $4 FOR UPDATE`,
        [input.tenantId, c.location_id, item.product_sku, item.size],
      );

      // The row is locked, so a count that finished first is visible here. Its adjustment is already in
      // the stock; applying this older difference on top would take the same loss away twice.
      const newer = await client.query<{ count_no: string }>(
        NEWER_COUNT_SQL,
        [input.tenantId, input.countId, c.location_id, item.product_sku, item.size],
      );
      if (newer.rowCount) {
        await client.query("ROLLBACK");
        return { status: "INVALID", reason: `${item.product_sku} ถูกปรับยอดแล้วด้วยใบนับ ${newer.rows[0].count_no} หลังจากที่จดใบนี้ กรุณานับสินค้านี้ใหม่แล้วกรอกในใบนี้อีกครั้ง / ${item.product_sku} was already adjusted by count ${newer.rows[0].count_no}. Count this item again and enter it on this sheet.` };
      }

      const current = Number(inv.rows[0]?.current_stock ?? 0);
      const reserved = Number(inv.rows[0]?.reserved_stock ?? 0);
      const wouldBe = current + delta;
      // A missing summary is zero, not permission to silently skip a negative variance.
      if (wouldBe < reserved) {
        await client.query("ROLLBACK");
        return {
          status: "WOULD_BREAK_RESERVED",
          sku: item.product_sku,
          size: item.size,
          reserved,
          wouldBe,
        };
      }
      if (!inv.rowCount) {
        await client.query(
          `INSERT INTO bms_inventory (tenant_id, location_id, product_sku, size, current_stock, reserved_stock)
           VALUES ($1,$2,$3,$4,$5,0)`,
          [input.tenantId, c.location_id, item.product_sku, item.size, delta],
        );
      } else {
        await client.query(
          `UPDATE bms_inventory SET current_stock = current_stock + $5, updated_at = now()
            WHERE tenant_id = $1 AND location_id = $2 AND product_sku = $3 AND size = $4`,
          [input.tenantId, c.location_id, item.product_sku, item.size, delta],
        );
      }

      await recordMovement(client, {
        tenantId: input.tenantId,
        locationId: c.location_id,
        sku: item.product_sku,
        size: item.size,
        type: "COUNT_ADJUST",
        qty: Math.abs(delta),
        direction: delta > 0 ? "IN" : "OUT",
        note: `นับสต็อก ${c.count_no}: ระบบ ${item.snapshot_qty} นับได้ ${item.counted_qty}`,
        actor: input.actorUserId,
      });
      adjusted += 1;
      varianceUnits += delta;
    }

    await client.query(
      `UPDATE bms_stock_counts SET status = 'APPLIED', applied_by = $3, applied_at = clock_timestamp(), updated_at = now()
        WHERE tenant_id = $1 AND id = $2`,
      [input.tenantId, input.countId, input.actorUserId],
    );
    // นี่คือการตัดสินใจทางบัญชีว่าของหายไปเท่านี้จริง — บรรทัดนี้คือหลักฐานว่าใคร
    // เป็นคนตัดสิน ถ้าไม่มี สต็อกที่หายจะดูเหมือนหายเองจาก movement เฉย ๆ
    await auditInTx(
      client,
      input.tenantId,
      input.actorUserId,
      "inventory.count.apply",
      input.countId,
      {
        countNo: c.count_no,
        locationId: c.location_id,
        adjustedItems: adjusted,
        varianceUnits,
      },
    );
    const response = {
      status: "APPLIED" as const,
      adjustedItems: adjusted,
      varianceUnits,
    };
    await storeInventoryResult(client, input.tenantId, idempotency, response);
    await client.query("COMMIT");
    return response;
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {}
    if (err instanceof LotQualityHoldError) return err.result;
    throw err;
  } finally {
    client.release();
  }
}

export async function cancelStockCount(input: {
  tenantId: string;
  countId: string;
  actorUserId: string;
  idempotencyKey?: string | null;
  allowedLocationIds?: string[] | null;
}): Promise<
  | { status: "OK" }
  | { status: "NOT_FOUND" }
  | { status: "WRONG_STATE"; current: StockCountStatus }
> {
  const idempotency = inventoryIdempotency(
    "count.cancel",
    input.idempotencyKey,
    {
      countId: input.countId,
    },
  );
  const client = await getClient();
  try {
    await beginTenantTx(client, input.tenantId, {
      editorId: input.actorUserId,
    });
    if (!(await countVisibleInTx(client, input.tenantId, input.countId, input.allowedLocationIds))) {
      await client.query("ROLLBACK");
      return { status: "NOT_FOUND" };
    }
    const replay = await replayInventoryResult<{ status: "OK" }>(
      client,
      input.tenantId,
      idempotency,
    );
    if (replay) {
      await client.query("COMMIT");
      return replay;
    }

    const res = await client.query<{ count_no: string }>(
      `UPDATE bms_stock_counts
          SET status = 'CANCELLED', cancelled_by = $3, cancelled_at = now(), updated_at = now()
        WHERE tenant_id = $1 AND id = $2 AND status = 'DRAFT'
          AND ($4::uuid[] IS NULL OR location_id = ANY($4::uuid[]))
        RETURNING count_no`,
      [input.tenantId, input.countId, input.actorUserId, input.allowedLocationIds ?? null],
    );

    if (!res.rowCount) {
      const cur = await client.query<{ status: StockCountStatus }>(
        `SELECT status FROM bms_stock_counts
          WHERE tenant_id = $1 AND id = $2
            AND ($3::uuid[] IS NULL OR location_id = ANY($3::uuid[]))`,
        [input.tenantId, input.countId, input.allowedLocationIds ?? null],
      );
      await client.query("ROLLBACK");
      if (!cur.rowCount) return { status: "NOT_FOUND" };
      return { status: "WRONG_STATE", current: cur.rows[0].status };
    }

    await auditInTx(
      client,
      input.tenantId,
      input.actorUserId,
      "inventory.count.cancel",
      input.countId,
      {
        countNo: res.rows[0].count_no,
      },
    );
    const response = { status: "OK" as const };
    await storeInventoryResult(client, input.tenantId, idempotency, response);
    await client.query("COMMIT");
    return response;
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {}
    throw err;
  } finally {
    client.release();
  }
}
