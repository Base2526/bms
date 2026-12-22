// =============================================================
// BMS — โอนย้ายสต็อกระหว่างสาขา (7.98)
// -------------------------------------------------------------
// สองขั้น: ส่ง → รับ · ของที่ยัง IN_TRANSIT ไม่ได้อยู่ในสต็อกของสาขาไหนเลย
// ซึ่งถูกต้อง เพราะมันอยู่บนรถจริง ๆ · ขั้นเดียวจบแปลว่าของโผล่ที่ปลายทาง
// ทันทีที่กดส่ง แล้วถ้าหายระหว่างทางจะไม่มีใครรู้ว่าหายตอนไหน
//
// ทุก write ใช้ getClient() + beginTenantTx ตามกฎของโมดูล BMS
// =============================================================

import type { PoolClient } from "pg";
import { getClient } from "@/lib/db";
import { beginTenantTx } from "./tenant";
import { queryInTenantTx } from "./tenantQuery";
import { assertNoQualityHold, LotQualityHoldError, type QualityHoldRejection } from "./lotQuality";
import { recordMovement } from "./movements";
import { resolveStockVariantCodeInTx } from "./productConfiguration";
import { allocateLotsForTransferInTx, receiveLotInTx, splitTransferReceiptAcrossLots, validateTransferLotReceiptInTx } from "./lots";
import { insertWithDailyDocNo } from "./dailyDocNo";
import { notifyBranchRequisitionCommitted } from "./branchRequisitionNotify";
import {
  inventoryIdempotency,
  replayInventoryResult,
  storeInventoryResult,
} from "./inventoryIdempotency";

export type StockTransferStatus =
  "DRAFT" | "IN_TRANSIT" | "RECEIVED" | "CANCELLED";

export type StockTransferItem = {
  id: number;
  sku: string;
  productName: string | null;
  size: string;
  qty: number;
  receivedQty: number | null;
  damagedQty: number;
  missingQty: number | null;
  discrepancyReason: string | null;
  discrepancyNote: string | null;
  /** 10.107: lots that left the source for this line (empty for untracked products). */
  lots: StockTransferItemLot[];
};

export type StockTransferItemLot = {
  lotNo: string;
  expiryDate: string | null;
  qty: number;
  receivedQty: number | null;
  damagedQty: number | null;
};

export type StockTransfer = {
  id: string;
  transferNo: string;
  fromLocationId: string;
  fromLocationName: string | null;
  toLocationId: string;
  toLocationName: string | null;
  status: StockTransferStatus;
  note: string | null;
  receivingNote: string | null;
  createdByName: string | null;
  sentAt: string | null;
  receivedAt: string | null;
  createdAt: string;
  items: StockTransferItem[];
};

const toISO = (v: unknown): string =>
  v instanceof Date ? v.toISOString() : String(v ?? "");

// Staff scope is supplied by authenticated adapters only. Native POS has its
// own device-location + cashier guards and must retain that separate policy.
async function staffCanAccess(client: PoolClient, tenantId: string, actor: string, locations: string[]) {
  const result = await client.query<{ allowed: boolean }>(
    `SELECT NOT EXISTS (
       SELECT 1 FROM unnest($3::uuid[]) AS wanted(id)
       WHERE NOT EXISTS (SELECT 1 FROM bms_locations l WHERE l.tenant_id=$1 AND l.id=wanted.id)
          OR (EXISTS (SELECT 1 FROM bms_user_allowed_locations WHERE tenant_id=$1 AND user_id=$2)
              AND NOT EXISTS (SELECT 1 FROM bms_user_allowed_locations
                              WHERE tenant_id=$1 AND user_id=$2 AND location_id=wanted.id))
     ) AS allowed`, [tenantId, actor, locations],
  );
  return result.rows[0].allowed;
}

async function staffActionAccess(client: PoolClient, input: {
  tenantId: string; actorUserId: string; transferId: string;
}, side: "from_location" | "to_location"): Promise<TransferActionResult | null> {
  const result = await client.query<{ from_location: string; to_location: string }>(
    `SELECT from_location, to_location FROM bms_stock_transfers WHERE tenant_id=$1 AND id=$2`,
    [input.tenantId, input.transferId],
  );
  if (!result.rowCount) return { status: "NOT_FOUND" };
  return await staffCanAccess(client, input.tenantId, input.actorUserId, [result.rows[0][side]])
    ? null : { status: "FORBIDDEN" };
}

/**
 * บันทึก audit ในทรานแซกชันเดียวกับของที่เพิ่งย้าย
 *
 * อยู่ใน tx ไม่ใช่หลัง COMMIT: การย้ายของที่สำเร็จแต่ไม่มีบรรทัดใน audit log
 * คือของที่หายไปจากสาขาโดยไม่มีใครสั่ง ซึ่งอ่านจากรายงานแล้วอธิบายไม่ได้เลย
 * (ตาราง bms_stock_transfers เก็บ created_by/sent_by อยู่แล้ว แต่คนที่ตรวจ
 * ไล่จาก audit log ที่เดียว — ดูรูปแบบเดียวกันที่ pos.ts § pos.sale)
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

export async function listStockTransfers(
  tenantId: string,
  status?: StockTransferStatus | null,
  limit = 50,
  id?: string | null,
  locationId?: string | null,
  staffUserId?: string | null,
): Promise<StockTransfer[]> {
  const res = await queryInTenantTx<any>(tenantId,
    `SELECT t.*, lf.name AS from_name, lt.name AS to_name,
            COALESCE(u.name, u.email) AS created_by_name
       FROM bms_stock_transfers t
       LEFT JOIN bms_locations lf ON lf.id = t.from_location AND lf.tenant_id = t.tenant_id
       LEFT JOIN bms_locations lt ON lt.id = t.to_location AND lt.tenant_id = t.tenant_id
       LEFT JOIN users u ON u.id = t.created_by
      WHERE t.tenant_id = $1
        AND ($2::text IS NULL OR t.status = $2)
        AND ($4::uuid IS NULL OR t.id = $4)
        AND ($5::uuid IS NULL OR t.from_location = $5 OR t.to_location = $5)
        AND ($6::uuid IS NULL
          OR NOT EXISTS (SELECT 1 FROM bms_user_allowed_locations WHERE tenant_id=$1 AND user_id=$6)
          OR EXISTS (SELECT 1 FROM bms_user_allowed_locations
                     WHERE tenant_id=$1 AND user_id=$6 AND location_id IN (t.from_location,t.to_location)))
      ORDER BY t.created_at DESC
      LIMIT $3`,
    [
      tenantId,
      status ?? null,
      Math.min(Math.max(limit, 1), 200),
      id ?? null,
      locationId ?? null,
      staffUserId ?? null,
    ],
  );
  if (!res.rows.length) return [];

  const ids = res.rows.map((r: any) => r.id);
  const items = await queryInTenantTx<any>(tenantId,
    `SELECT i.*, p.name AS product_name
       FROM bms_stock_transfer_items i
       LEFT JOIN bms_products p ON p.sku = i.product_sku AND p.tenant_id = i.tenant_id
      WHERE i.tenant_id = $1 AND i.transfer_id = ANY($2::uuid[])
      ORDER BY i.id`,
    [tenantId, ids],
  );
  const lotRows = await queryInTenantTx<any>(tenantId,
    `SELECT l.transfer_item_id, l.lot_no, l.expiry_date::text AS expiry_date, l.qty, l.received_qty, l.damaged_qty
       FROM bms_stock_transfer_item_lots l
       JOIN bms_stock_transfer_items i ON i.tenant_id = l.tenant_id AND i.id = l.transfer_item_id
      WHERE l.tenant_id = $1 AND i.transfer_id = ANY($2::uuid[])
      ORDER BY l.id`,
    [tenantId, ids],
  );
  const lotsByItem = new Map<number, StockTransferItemLot[]>();
  for (const row of lotRows.rows as any[]) {
    const key = Number(row.transfer_item_id);
    const list = lotsByItem.get(key) ?? [];
    list.push({
      lotNo: row.lot_no,
      expiryDate: row.expiry_date ? String(row.expiry_date).slice(0, 10) : null,
      qty: Number(row.qty),
      receivedQty: row.received_qty == null ? null : Number(row.received_qty),
      damagedQty: row.damaged_qty == null ? null : Number(row.damaged_qty),
    });
    lotsByItem.set(key, list);
  }
  const byTransfer = new Map<string, StockTransferItem[]>();
  for (const row of items.rows as any[]) {
    const list = byTransfer.get(row.transfer_id) ?? [];
    list.push({
      id: Number(row.id),
      sku: row.product_sku,
      productName: row.product_name ?? null,
      size: row.size,
      qty: Number(row.qty),
      receivedQty: row.received_qty == null ? null : Number(row.received_qty),
      damagedQty: Number(row.damaged_qty ?? 0),
      missingQty:
        row.received_qty == null
          ? null
          : Math.max(
              0,
              Number(row.qty) -
                Number(row.received_qty) -
                Number(row.damaged_qty ?? 0),
            ),
      discrepancyReason: row.discrepancy_reason ?? null,
      discrepancyNote: row.discrepancy_note ?? null,
      lots: lotsByItem.get(Number(row.id)) ?? [],
    });
    byTransfer.set(row.transfer_id, list);
  }

  return res.rows.map((r: any) => ({
    id: r.id,
    transferNo: r.transfer_no,
    fromLocationId: r.from_location,
    fromLocationName: r.from_name ?? null,
    toLocationId: r.to_location,
    toLocationName: r.to_name ?? null,
    status: r.status,
    note: r.note ?? null,
    receivingNote: r.receiving_note ?? null,
    createdByName: r.created_by_name ?? null,
    sentAt: r.sent_at ? toISO(r.sent_at) : null,
    receivedAt: r.received_at ? toISO(r.received_at) : null,
    createdAt: toISO(r.created_at),
    items: byTransfer.get(r.id) ?? [],
  }));
}

export async function getStockTransfer(
  tenantId: string,
  id: string,
): Promise<StockTransfer | null> {
  const list = await listStockTransfers(tenantId, null, 1, id);
  return list[0] ?? null;
}

export type CreateTransferResult =
  | { status: "CREATED"; transferId: string; transferNo: string }
  | { status: "FORBIDDEN" }
  | { status: "INVALID"; reason: string };

export type CreateStockTransferInput = {
  tenantId: string;
  fromLocationId: string;
  toLocationId: string;
  items: Array<{ sku: string; size: string; qty: number }>;
  note?: string | null;
  createdBy: string;
  staffScope?: true;
  idempotencyKey?: string | null;
};

export async function createStockTransfer(
  input: CreateStockTransferInput,
): Promise<CreateTransferResult> {
  const client = await getClient();
  try {
    await beginTenantTx(client, input.tenantId, { editorId: input.createdBy });
    const result = await createStockTransferInTx(client, input);
    await client.query(result.status === "CREATED" ? "COMMIT" : "ROLLBACK");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

/** Caller owns the tenant transaction; used to commit request allocation and draft together. */
export async function createStockTransferInTx(
  client: PoolClient,
  input: CreateStockTransferInput,
): Promise<CreateTransferResult> {
  if (input.staffScope && !(await staffCanAccess(client, input.tenantId, input.createdBy,
    [input.fromLocationId, input.toLocationId]))) return { status: "FORBIDDEN" };
  if (input.fromLocationId === input.toLocationId) {
    return { status: "INVALID", reason: "สาขาต้นทางกับปลายทางต้องต่างกัน" };
  }
  const items = input.items
    .map((i) => ({
      sku: i.sku.trim(),
      size: i.size.trim(),
      qty: Math.trunc(Number(i.qty)),
    }))
    .filter((i) => i.sku && i.size && Number.isInteger(i.qty) && i.qty > 0);
  if (items.length === 0)
    return { status: "INVALID", reason: "ต้องมีรายการอย่างน้อย 1 รายการ" };
  // Duplicate SKU/size rows are merged by the INSERT below. Validate that sum,
  // not just each input row, before an INTEGER overflow can become an unknown 500.
  const totals = new Map<string, number>();
  for (const item of items) {
    const key = JSON.stringify([item.sku, item.size.toUpperCase()]);
    const total = (totals.get(key) ?? 0) + item.qty;
    if (total > 2147483647) return { status: "INVALID", reason: "จำนวนรวมของสินค้าและไซซ์เดียวกันมากเกินไป" };
    totals.set(key, total);
  }
  const idempotency = inventoryIdempotency(
    "transfer.create",
    input.idempotencyKey,
    {
      fromLocationId: input.fromLocationId,
      toLocationId: input.toLocationId,
      // Upper-case on purpose: a retry started before an upgrade must still replay.
      items: items.map((item) => ({ ...item, size: item.size.toUpperCase() })),
      note: input.note?.trim() || null,
      ...(input.staffScope ? { staffActor: input.createdBy } : {}),
    },
  );

  const replay = await replayInventoryResult<CreateTransferResult>(
    client,
    input.tenantId,
    idempotency,
  );
  if (replay) {
    return replay;
  }

  // สาขาทั้งสองต้องเป็นของร้านนี้ — ห้ามเชื่อ id จาก body
  const locs = await client.query(
    `SELECT id FROM bms_locations WHERE tenant_id = $1 AND id = ANY($2::uuid[]) AND active`,
    [input.tenantId, [input.fromLocationId, input.toLocationId]],
  );
  if (locs.rowCount !== 2) {
    return {
      status: "INVALID",
      reason: "ไม่พบสาขาต้นทางหรือปลายทาง (หรือถูกปิดใช้งาน)",
    };
  }

  // SKU ต้องมีจริงก่อน — bms_stock_transfer_items มี FK ไป bms_products ถ้าปล่อยให้
  // FK เป็นคนจับ คนกรอกจะได้ 500 เปล่า ๆ แทนที่จะได้ประโยคว่าพิมพ์ SKU ไหนผิด
  // (ฝั่งใบนับตรวจข้อนี้อยู่แล้ว — ดู recordCountItem)
  const skus = Array.from(new Set(items.map((i) => i.sku)));
  const known = await client.query<{
    sku: string;
    serial_tracked: boolean;
    is_bundle: boolean;
    stock_policy: string;
    lot_tracking: boolean;
    expiry_tracking: boolean;
  }>(
    `SELECT p.sku, p.serial_tracked, p.is_bundle,
            COALESCE(policy.stock_policy, CASE WHEN p.is_bundle THEN 'BUNDLE' ELSE 'DIRECT' END) AS stock_policy,
            COALESCE(policy.lot_tracking, false) AS lot_tracking,
            COALESCE(policy.expiry_tracking, false) AS expiry_tracking
       FROM bms_products p
       LEFT JOIN bms_product_stock_policies policy
         ON policy.tenant_id = p.tenant_id AND policy.product_sku = p.sku
      WHERE p.tenant_id = $1 AND p.sku = ANY($2::text[])`,
    [input.tenantId, skus],
  );
  if (known.rowCount !== skus.length) {
    const found = new Set(known.rows.map((r) => r.sku));
    const missing = skus.filter((s) => !found.has(s));
    return {
      status: "INVALID",
      reason: `ไม่พบสินค้า: ${missing.join(", ")}`,
    };
  }
  // 10.107: lot/expiry-tracked products are supported — SEND allocates source lots (FEFO)
  // and RECEIVE recreates them at the destination. Serial, bundle and virtual stock still
  // need their own workflows.
  const unsupported = known.rows.find(
    (row) =>
      row.serial_tracked ||
      row.is_bundle ||
      ["SERIALIZED", "BUNDLE", "RECIPE", "NON_STOCK"].includes(
        row.stock_policy,
      ),
  );
  if (unsupported) {
    const reason =
      unsupported.serial_tracked || unsupported.stock_policy === "SERIALIZED"
        ? "ติดตาม Serial"
        : unsupported.is_bundle || unsupported.stock_policy === "BUNDLE"
          ? "เป็นสินค้าชุดที่ตัดจากส่วนประกอบ"
          : "ไม่ได้ถือสต็อกโดยตรง";
    return {
      status: "INVALID",
      reason: `${unsupported.sku} ${reason} จึงยังไม่รองรับการโอนแบบยอดรวม`,
    };
  }

  // เลขที่ใบโอน — TRF-YYMMDD-NNN ต่อร้าน ไม่ใช่ global sequence
  const { transferId, transferNo } = await insertWithDailyDocNo(
    client,
    { tenantId: input.tenantId, table: "bms_stock_transfers", prefix: "TRF" },
    async (docNo) => {
      const ins = await client.query<{ id: string }>(
        `INSERT INTO bms_stock_transfers (tenant_id, transfer_no, from_location, to_location, note, created_by)
           VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
        [
          input.tenantId,
          docNo,
          input.fromLocationId,
          input.toLocationId,
          input.note ?? null,
          input.createdBy,
        ],
      );
      return { transferId: ins.rows[0].id, transferNo: docNo };
    },
  );

  for (const item of items) {
    const size = await resolveStockVariantCodeInTx(
      { query: client.query.bind(client) }, input.tenantId, item.sku, item.size);
    await client.query(
      `INSERT INTO bms_stock_transfer_items (tenant_id, transfer_id, product_sku, size, qty)
         VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (transfer_id, product_sku, size) DO UPDATE SET qty = bms_stock_transfer_items.qty + EXCLUDED.qty`,
      [input.tenantId, transferId, item.sku, size, item.qty],
    );
  }

  await auditInTx(
    client,
    input.tenantId,
    input.createdBy,
    "inventory.transfer.create",
    transferId,
    {
      transferNo,
      fromLocationId: input.fromLocationId,
      toLocationId: input.toLocationId,
      lines: items.length,
      units: items.reduce((sum, i) => sum + i.qty, 0),
    },
  );

  const response = { status: "CREATED" as const, transferId, transferNo };
  await storeInventoryResult(client, input.tenantId, idempotency, response);
  return response;
}

export type TransferActionResult =
  | QualityHoldRejection
  | { status: "OK" }
  | { status: "FORBIDDEN" }
  | { status: "INVALID"; reason: string }
  | { status: "NOT_FOUND" }
  | { status: "WRONG_STATE"; current: StockTransferStatus }
  | {
      status: "INSUFFICIENT";
      sku: string;
      size: string;
      available: number;
      requested: number;
    };

/**
 * ส่งของออกจากต้นทาง — ตัดสต็อกต้นทางทันที ของเข้าสถานะ "อยู่บนรถ"
 *
 * ตัดจาก current_stock และห้ามให้ต่ำกว่า reserved_stock: ของที่ลูกค้าจองไว้ที่
 * สาขานี้แล้วต้องไม่ถูกส่งไปสาขาอื่น ไม่งั้นออร์เดอร์ที่รับปากลูกค้าไปแล้วจะไม่มีของ
 */
export async function sendStockTransfer(input: {
  tenantId: string;
  transferId: string;
  actorUserId: string;
  staffScope?: true;
  idempotencyKey?: string | null;
}): Promise<TransferActionResult> {
  const idempotency = inventoryIdempotency(
    "transfer.send",
    input.idempotencyKey,
    {
      transferId: input.transferId,
      ...(input.staffScope ? { staffActor: input.actorUserId } : {}),
    },
  );
  const client = await getClient();
  try {
    await beginTenantTx(client, input.tenantId, {
      editorId: input.actorUserId,
    });
    if (input.staffScope) {
      const denied = await staffActionAccess(client, input, "from_location");
      if (denied) { await client.query("ROLLBACK"); return denied; }
    }
    const replay = await replayInventoryResult<TransferActionResult>(
      client,
      input.tenantId,
      idempotency,
    );
    if (replay) {
      await client.query("COMMIT");
      return replay;
    }

    const head = await client.query<{
      id: string;
      status: StockTransferStatus;
      from_location: string;
      transfer_no: string;
      to_location: string;
    }>(
      `SELECT id, status, from_location, to_location, transfer_no FROM bms_stock_transfers
        WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
      [input.tenantId, input.transferId],
    );
    if (!head.rowCount) {
      await client.query("ROLLBACK");
      return { status: "NOT_FOUND" };
    }
    const t = head.rows[0];
    if (t.status !== "DRAFT") {
      await client.query("ROLLBACK");
      return { status: "WRONG_STATE", current: t.status };
    }

    const items = await client.query<{
      id: string;
      product_sku: string;
      size: string;
      qty: number;
    }>(
      `SELECT id, product_sku, size, qty FROM bms_stock_transfer_items
        WHERE tenant_id = $1 AND transfer_id = $2 ORDER BY product_sku, size, id`,
      [input.tenantId, input.transferId],
    );

    // Drafts can predate these guards, or the product policy can change after creation.
    // Revalidate before the first stock write, not only when creating a document.
    const unsupported = await client.query<{ sku: string }>(
      `SELECT p.sku FROM bms_products p
         LEFT JOIN bms_product_stock_policies policy
           ON policy.tenant_id = p.tenant_id AND policy.product_sku = p.sku
        WHERE p.tenant_id = $1 AND p.sku = ANY($2::text[])
          AND (p.serial_tracked OR p.is_bundle
            OR policy.stock_policy IN ('SERIALIZED', 'BUNDLE', 'RECIPE', 'NON_STOCK'))
        LIMIT 1`,
      [input.tenantId, items.rows.map((item) => item.product_sku)],
    );
    if (unsupported.rows.length) {
      await client.query("ROLLBACK");
      return {
        status: "INVALID",
        reason: `${unsupported.rows[0].sku} ต้องใช้ workflow เฉพาะ จึงยังไม่รองรับการโอนแบบยอดรวม`,
      };
    }

    for (const item of items.rows) {
      const inv = await client.query<{
        current_stock: number;
        reserved_stock: number;
      }>(
        `SELECT current_stock, reserved_stock FROM bms_inventory
          WHERE tenant_id = $1 AND location_id = $2 AND product_sku = $3 AND size = $4 FOR UPDATE`,
        [input.tenantId, t.from_location, item.product_sku, item.size],
      );
      await assertNoQualityHold(client,input.tenantId,t.from_location,item.product_sku,item.size);
      let available = inv.rowCount
        ? inv.rows[0].current_stock - inv.rows[0].reserved_stock
        : 0;
      let lotAllocations: Awaited<ReturnType<typeof allocateLotsForTransferInTx>> = { status: "UNTRACKED" };
      if (inv.rowCount && available >= item.qty) {
        // Lots must leave with the units or SUM(lots) = current_stock breaks at both ends.
        lotAllocations = await allocateLotsForTransferInTx(client, {
          tenantId: input.tenantId,
          locationId: t.from_location,
          productSku: item.product_sku,
          size: item.size,
          qty: item.qty,
          currentStock: inv.rows[0].current_stock,
          reservedStock: inv.rows[0].reserved_stock,
        });
        if (lotAllocations.status === "UNRECONCILED") {
          await client.query("ROLLBACK");
          return {
            status: "INVALID",
            reason: `${item.product_sku}/${item.size}: ยอดล็อต (${lotAllocations.lotTotal}) ไม่ตรงกับสต็อก (${lotAllocations.stock}) ต้องนับสต็อกก่อนโอน`,
          };
        }
        // Expired or held lots are not sellable stock at the destination.
        if (lotAllocations.status === "INSUFFICIENT") available = lotAllocations.available;
      }
      if (available < item.qty) {
        await client.query("ROLLBACK");
        return {
          status: "INSUFFICIENT",
          sku: item.product_sku,
          size: item.size,
          available,
          requested: item.qty,
        };
      }
      await client.query(
        `UPDATE bms_inventory SET current_stock = current_stock - $5, updated_at = now()
          WHERE tenant_id = $1 AND location_id = $2 AND product_sku = $3 AND size = $4`,
        [
          input.tenantId,
          t.from_location,
          item.product_sku,
          item.size,
          item.qty,
        ],
      );
      await recordMovement(client, {
        tenantId: input.tenantId,
        locationId: t.from_location,
        sku: item.product_sku,
        size: item.size,
        type: "TRANSFER_OUT",
        transferItemId: item.id,
        qty: item.qty,
        note: `โอนออก ${t.transfer_no}`,
        actor: input.actorUserId,
      });
      if (lotAllocations.status === "ALLOCATED") {
        for (const lot of lotAllocations.allocations) {
          await client.query(
            `INSERT INTO bms_stock_transfer_item_lots
               (tenant_id, transfer_item_id, source_lot_id, lot_no, expiry_date, unit_cost, supplier_id, qty)
             VALUES ($1,$2,$3,$4,$5::date,$6,$7,$8)`,
            [input.tenantId, item.id, lot.lotId, lot.lotNo, lot.expiryDate, lot.unitCost, lot.supplierId, lot.qty],
          );
        }
      }
    }

    await client.query(
      `UPDATE bms_stock_transfers SET status = 'IN_TRANSIT', sent_by = $3, sent_at = now(), updated_at = now()
        WHERE tenant_id = $1 AND id = $2`,
      [input.tenantId, input.transferId, input.actorUserId],
    );
    await auditInTx(
      client,
      input.tenantId,
      input.actorUserId,
      "inventory.transfer.send",
      input.transferId,
      {
        transferNo: t.transfer_no,
        fromLocationId: t.from_location,
        toLocationId: t.to_location,
        lines: items.rows.length,
        units: items.rows.reduce((sum, i) => sum + Number(i.qty), 0),
      },
    );
    const response = { status: "OK" as const };
    await storeInventoryResult(client, input.tenantId, idempotency, response);
    await client.query("COMMIT");
    void notifyBranchRequisitionCommitted({tenantId:input.tenantId,actorId:input.actorUserId,transferId:input.transferId,kind:"TRANSFER_SENT"});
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

/**
 * รับของที่ปลายทาง — รับน้อยกว่าที่ส่งได้ (แตก/หาย/นับผิดตอนแพ็ก)
 *
 * ส่วนต่างไม่ถูกกลบหายไปเฉย ๆ: ของที่ส่งออกไปแล้วแต่ไม่ถึงปลายทางถูกบันทึกเป็น
 * STOCK_OUT ที่ต้นทางพร้อมโน้ตว่าหายระหว่างทาง ไม่งั้นมูลค่าสต็อกรวมของบริษัท
 * จะไม่ตรงกับของจริงโดยไม่มีร่องรอยว่าหายตรงไหน
 */
export async function receiveStockTransfer(input: {
  tenantId: string;
  transferId: string;
  actorUserId: string;
  staffScope?: true;
  received?: Array<{
    itemId: number;
    qty: number;
    damagedQty?: number;
    reason?: string | null;
    note?: string | null;
  }>;
  receivingNote?: string | null;
  idempotencyKey?: string | null;
}): Promise<TransferActionResult> {
  const idempotency = inventoryIdempotency(
    "transfer.receive",
    input.idempotencyKey,
    {
      transferId: input.transferId,
      ...(input.staffScope ? { staffActor: input.actorUserId } : {}),
      received: input.received ?? null,
      receivingNote: input.receivingNote?.trim() || null,
    },
  );
  const client = await getClient();
  try {
    await beginTenantTx(client, input.tenantId, {
      editorId: input.actorUserId,
    });
    if (input.staffScope) {
      const denied = await staffActionAccess(client, input, "to_location");
      if (denied) { await client.query("ROLLBACK"); return denied; }
    }
    const replay = await replayInventoryResult<TransferActionResult>(
      client,
      input.tenantId,
      idempotency,
    );
    if (replay) {
      await client.query("COMMIT");
      return replay;
    }

    const head = await client.query<{
      id: string;
      status: StockTransferStatus;
      to_location: string;
      from_location: string;
      transfer_no: string;
    }>(
      `SELECT id, status, to_location, from_location, transfer_no FROM bms_stock_transfers
        WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
      [input.tenantId, input.transferId],
    );
    if (!head.rowCount) {
      await client.query("ROLLBACK");
      return { status: "NOT_FOUND" };
    }
    const t = head.rows[0];
    if (t.status !== "IN_TRANSIT") {
      await client.query("ROLLBACK");
      return { status: "WRONG_STATE", current: t.status };
    }

    // Number("abc") = NaN แล้ว NaN ลอดทั้ง `> 0` และ `< qty` ไปถึง UPDATE ที่คอลัมน์
    // เป็น INTEGER CHECK (>= 0) → 500 · route รับ body.received มาดิบ ๆ จึงกันตรงนี้
    const overrides = new Map(
      (input.received ?? []).map((r) => [Number(r.itemId), r] as const),
    );
    const items = await client.query<{
      id: number;
      product_sku: string;
      size: string;
      qty: number;
    }>(
      `SELECT id, product_sku, size, qty FROM bms_stock_transfer_items
        WHERE tenant_id = $1 AND transfer_id = $2 ORDER BY product_sku, size, id`,
      [input.tenantId, input.transferId],
    );

    const itemIds = new Set(items.rows.map(item => Number(item.id)));
    if (overrides.size !== (input.received?.length ?? 0) ||
        [...overrides.keys()].some(id => !Number.isSafeInteger(id) || !itemIds.has(id))) {
      await client.query("ROLLBACK");
      return { status: "INVALID", reason: "รายการรับของซ้ำหรือไม่ได้อยู่ในใบโอนนี้" };
    }

    let totalSent = 0;
    let totalReceived = 0;
    let totalDamaged = 0;
    const discrepancyLines: Array<Record<string, unknown>> = [];
    const allowedReasons = new Set([
      "LOST_IN_TRANSIT",
      "SOURCE_SHORT_SHIP",
      "COUNT_ERROR",
      "DAMAGED",
      "OTHER",
    ]);

    for (const item of items.rows) {
      const override = overrides.get(Number(item.id));
      const receivedQty = Number(override?.qty ?? item.qty);
      const damagedQty = Number(override?.damagedQty ?? 0);
      if (
        !Number.isSafeInteger(receivedQty) || receivedQty < 0 ||
        !Number.isSafeInteger(damagedQty) || damagedQty < 0 ||
        receivedQty + damagedQty > item.qty
      ) {
        await client.query("ROLLBACK");
        return {
          status: "INVALID",
          reason: `จำนวนรับของรายการ ${item.product_sku}/${item.size} ไม่ถูกต้อง`,
        };
      }
      const missing = item.qty - receivedQty - damagedQty;
      const reason =
        String(override?.reason ?? "")
          .trim()
          .toUpperCase() || null;
      const note = String(override?.note ?? "").trim() || null;
      if (
        (missing > 0 || damagedQty > 0) &&
        (!reason || !allowedReasons.has(reason) || !note)
      ) {
        await client.query("ROLLBACK");
        return {
          status: "INVALID",
          reason: `รายการ ${item.product_sku}/${item.size} มีส่วนต่าง ต้องเลือกสาเหตุและกรอกหมายเหตุ`,
        };
      }
      totalSent += Number(item.qty);
      totalReceived += receivedQty;
      totalDamaged += damagedQty;

      if (receivedQty > 0 || damagedQty > 0) {
        // Receive checks both branches (source quality and destination stock).
        // Lock their summaries in one consistent order before locking any lots,
        // including reciprocal A -> B / B -> A transfers received concurrently.
        await client.query(
          `SELECT location_id FROM bms_inventory
            WHERE tenant_id=$1 AND location_id=ANY($2::uuid[])
              AND product_sku=$3 AND size=$4
            ORDER BY location_id FOR UPDATE`,
          [input.tenantId, [t.from_location, t.to_location], item.product_sku, item.size],
        );
        await assertNoQualityHold(client,input.tenantId,t.to_location,item.product_sku,item.size);
        await client.query(
          `INSERT INTO bms_inventory
             (tenant_id, location_id, product_sku, size, current_stock, reserved_stock, quarantine_stock)
           VALUES ($1,$2,$3,$4,$5,0,$6)
           ON CONFLICT (tenant_id, location_id, product_sku, size)
             DO UPDATE SET current_stock = bms_inventory.current_stock + EXCLUDED.current_stock,
                           quarantine_stock = bms_inventory.quarantine_stock + EXCLUDED.quarantine_stock,
                           updated_at = now()`,
          [
            input.tenantId,
            t.to_location,
            item.product_sku,
            item.size,
            receivedQty,
            damagedQty,
          ],
        );
      }
      const sentLots = await client.query<{
        id: string; source_lot_id: string; lot_no: string; expiry_date: string | null;
        unit_cost: string | null; supplier_id: string | null; qty: number;
      }>(
        // Supplier comes from the live source lot: its FK is SET NULL when a supplier is
        // deleted, whereas the snapshot could point at a row that no longer exists.
        `SELECT l.id, l.source_lot_id, l.lot_no, l.expiry_date::text AS expiry_date, l.unit_cost,
                src.supplier_id, l.qty
           FROM bms_stock_transfer_item_lots l
           LEFT JOIN bms_inventory_lots src ON src.tenant_id = l.tenant_id AND src.id = l.source_lot_id
          WHERE l.tenant_id = $1 AND l.transfer_item_id = $2
          ORDER BY l.id FOR UPDATE OF l`,
        [input.tenantId, item.id],
      );
      if (sentLots.rows.length && sentLots.rows.reduce((sum, lot) => sum + Number(lot.qty), 0) !== item.qty) {
        await client.query("ROLLBACK");
        return { status: "INVALID", reason: "จำนวนล็อตที่ส่งไม่ตรงกับใบโอน กรุณาตรวจสอบหลักฐานการส่ง" };
      }
      // A hold can be placed after SEND, including on an emptied source lot.
      // Lock and recheck source quality before recreating any sellable destination lot.
      // The shared guard serializes against quality decisions through the inventory row;
      // its rejection rolls back the destination summary increment above as well.
      if (receivedQty > 0 && sentLots.rows.length) {
        await assertNoQualityHold(client, input.tenantId, t.from_location, item.product_sku, item.size);
      }
      const lotReceiptError = await validateTransferLotReceiptInTx(client, {
        tenantId: input.tenantId, locationId: t.to_location,
        productSku: item.product_sku, size: item.size, receivedQty, lots: sentLots.rows,
      });
      if (lotReceiptError) {
        await client.query("ROLLBACK");
        return { status: "INVALID", reason: lotReceiptError };
      }
      if (sentLots.rowCount) {
        const split = splitTransferReceiptAcrossLots(sentLots.rows, receivedQty, damagedQty);
        for (const [index, lot] of sentLots.rows.entries()) {
          const share = split[index];
          // Good units become a destination lot in the same transaction that adds them to
          // current_stock. Damaged units go to quarantine_stock, which lots do not cover.
          const destinationLotId = share.received > 0
            ? await receiveLotInTx(client, {
                tenantId: input.tenantId,
                locationId: t.to_location,
                productSku: item.product_sku,
                size: item.size,
                lotNo: lot.lot_no,
                qty: share.received,
                expiryDate: lot.expiry_date ? String(lot.expiry_date).slice(0, 10) : null,
                supplierId: lot.supplier_id ?? null,
                unitCost: lot.unit_cost == null ? null : Number(lot.unit_cost),
                note: `รับโอน ${t.transfer_no}`,
              })
            : null;
          await client.query(
            `UPDATE bms_stock_transfer_item_lots
                SET received_qty = $3, damaged_qty = $4, destination_lot_id = $5
              WHERE tenant_id = $1 AND id = $2`,
            [input.tenantId, lot.id, share.received, share.damaged, destinationLotId],
          );
        }
      }
      if (receivedQty > 0) {
        await recordMovement(client, {
          tenantId: input.tenantId,
          locationId: t.to_location,
          sku: item.product_sku,
          size: item.size,
          type: "TRANSFER_IN",
          transferItemId: item.id,
          qty: receivedQty,
          note: `รับโอน ${t.transfer_no}`,
          actor: input.actorUserId,
        });
      }
      if (damagedQty > 0) {
        await recordMovement(client, {
          tenantId: input.tenantId,
          locationId: t.to_location,
          sku: item.product_sku,
          size: item.size,
          type: "QUARANTINE_IN",
          transferItemId: item.id,
          qty: damagedQty,
          note: `ของเสียหายจากใบโอน ${t.transfer_no}: ${note}`,
          actor: input.actorUserId,
        });
      }

      if (missing > 0) {
        // ของหายระหว่างทาง — ต้องมีบรรทัดของตัวเอง ไม่ใช่หายเงียบจากผลต่างสองสาขา
        await recordMovement(client, {
          tenantId: input.tenantId,
          locationId: t.from_location,
          sku: item.product_sku,
          size: item.size,
          type: "TRANSFER_LOST",
          transferItemId: item.id,
          qty: missing,
          note: `ของขาดระหว่างโอน ${t.transfer_no} (ส่ง ${item.qty} รับดี ${receivedQty} เสียหาย ${damagedQty} ไม่พบ ${missing}; ${reason}: ${note})`,
          actor: input.actorUserId,
        });
      }

      await client.query(
        `UPDATE bms_stock_transfer_items
            SET received_qty = $3, damaged_qty = $4,
                discrepancy_reason = $5, discrepancy_note = $6
          WHERE tenant_id = $1 AND id = $2`,
        [
          input.tenantId,
          item.id,
          receivedQty,
          damagedQty,
          missing > 0 || damagedQty > 0 ? reason : null,
          missing > 0 || damagedQty > 0 ? note : null,
        ],
      );
      if (missing > 0 || damagedQty > 0) {
        discrepancyLines.push({
          itemId: item.id,
          sku: item.product_sku,
          size: item.size,
          sent: item.qty,
          received: receivedQty,
          damaged: damagedQty,
          missing,
          reason,
          note,
        });
      }
    }

    await client.query(
      `UPDATE bms_stock_transfers
          SET status = 'RECEIVED', received_by = $3, received_at = now(),
              receiving_note = $4, updated_at = now()
        WHERE tenant_id = $1 AND id = $2`,
      [
        input.tenantId,
        input.transferId,
        input.actorUserId,
        input.receivingNote?.trim() || null,
      ],
    );
    // ของขาดระหว่างทางเป็นตัวเลขที่ต้องมีคนตอบ — ใส่ไว้ใน audit ตรง ๆ ไม่ให้ต้อง
    // ไปหักลบเอาเองจากสองสาขา
    await auditInTx(
      client,
      input.tenantId,
      input.actorUserId,
      "inventory.transfer.receive",
      input.transferId,
      {
        transferNo: t.transfer_no,
        fromLocationId: t.from_location,
        toLocationId: t.to_location,
        unitsSent: totalSent,
        unitsReceived: totalReceived,
        unitsDamaged: totalDamaged,
        unitsMissing: totalSent - totalReceived - totalDamaged,
        receivingNote: input.receivingNote?.trim() || null,
        discrepancies: discrepancyLines,
      },
    );
    const response = { status: "OK" as const };
    await storeInventoryResult(client, input.tenantId, idempotency, response);
    await client.query("COMMIT");
    void notifyBranchRequisitionCommitted({tenantId:input.tenantId,actorId:input.actorUserId,transferId:input.transferId,
      kind:totalReceived<totalSent?"TRANSFER_DISCREPANCY":"TRANSFER_RECEIVED"});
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

/** ยกเลิกได้เฉพาะตอนยังไม่ส่ง — ของออกจากชั้นไปแล้วต้องเดินให้จบด้วยการรับ */
export async function cancelStockTransfer(input: {
  tenantId: string;
  transferId: string;
  actorUserId: string;
  staffScope?: true;
  idempotencyKey?: string | null;
}): Promise<TransferActionResult> {
  const idempotency = inventoryIdempotency(
    "transfer.cancel",
    input.idempotencyKey,
    {
      transferId: input.transferId,
      ...(input.staffScope ? { staffActor: input.actorUserId } : {}),
    },
  );
  const client = await getClient();
  try {
    await beginTenantTx(client, input.tenantId, {
      editorId: input.actorUserId,
    });
    if (input.staffScope) {
      const denied = await staffActionAccess(client, input, "from_location");
      if (denied) { await client.query("ROLLBACK"); return denied; }
    }
    const replay = await replayInventoryResult<TransferActionResult>(
      client,
      input.tenantId,
      idempotency,
    );
    if (replay) {
      await client.query("COMMIT");
      return replay;
    }

    const res = await client.query<{ transfer_no: string }>(
      `UPDATE bms_stock_transfers
          SET status = 'CANCELLED', cancelled_by = $3, cancelled_at = now(), updated_at = now()
        WHERE tenant_id = $1 AND id = $2 AND status = 'DRAFT'
        RETURNING transfer_no`,
      [input.tenantId, input.transferId, input.actorUserId],
    );

    if (!res.rowCount) {
      const cur = await client.query<{ status: StockTransferStatus }>(
        `SELECT status FROM bms_stock_transfers WHERE tenant_id = $1 AND id = $2`,
        [input.tenantId, input.transferId],
      );
      await client.query("ROLLBACK");
      if (!cur.rowCount) return { status: "NOT_FOUND" };
      return { status: "WRONG_STATE", current: cur.rows[0].status };
    }

    await auditInTx(
      client,
      input.tenantId,
      input.actorUserId,
      "inventory.transfer.cancel",
      input.transferId,
      {
        transferNo: res.rows[0].transfer_no,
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
