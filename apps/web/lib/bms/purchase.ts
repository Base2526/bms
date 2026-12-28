// =============================================================
// BMS Purchase Management — supplier PO + รับของเข้าสต็อก
// -------------------------------------------------------------
// createPurchaseOrder   : สร้าง PO (status OPEN, ยังไม่ขยับสต็อก)
// receivePurchaseOrder  : รับของ (บางส่วน/ครบ) → current_stock += qty + STOCK_IN
// cancelPurchaseOrder   : ยกเลิก (ก่อนรับครบ) — ไม่คืนของที่รับไปแล้ว
//
// ทุก write อยู่ในทรานแซกชันเดียว + tenant-scoped (beginTenantTx → RLS enforce)
// สต็อกเข้าเฉพาะตอน receive เท่านั้น และต้องมี movement (BUSINESS_RULES/CLAUDE §6)
// =============================================================

import crypto from "node:crypto";
import type { PoolClient } from "pg";
import { getClient, query } from "@/lib/db";
import { recordMovement } from "./movements";
import { resolveStoredVariantCodeInTx } from "./productConfiguration";
import { resolveDefaultLocationIdInTx } from "./locations";
import { receiveLotInTx, validateTransferLotReceiptInTx } from "./lots";
import { beginTenantTx } from "./tenant";
import { markRestockSubscriptionsReady } from "./restockSubscriptions";
import { enqueueRealtimeEventInTx, realtimeEvent } from "./realtimeOutbox";
import { IDEMPOTENCY_CONFLICT_MESSAGE, IdempotencyConflictError } from "./idempotencyErrors";
import { inventoryIdempotency, replayInventoryResult, storeInventoryResult } from "./inventoryIdempotency";
import { normalizeSupplierFields, type SupplierFields, type SupplierInput } from "./supplierFields";

// ---- types ---------------------------------------------------
export type PoItemInput = {
  sku: string;
  size: string;
  qty: number;
  unitCost?: number;
  additionalUnitCost?: number;
  additionalCostNote?: string | null;
  supplierSku?: string | null;
  supplierProductName?: string | null;
  supplierBarcode?: string | null;
  packQty?: number | null;
  minOrderQty?: number | null;
  leadTimeDays?: number | null;
  supplierUnitName?: string | null;
  supplierUnitQty?: number | null;
  baseQtyPerSupplierUnit?: number | null;
  conversionEvidence?: string | null;
};

export type CreatePOInput = {
  tenantId: string;
  supplierId?: string | null;
  supplierName?: string | null; // ถ้าไม่มี supplierId จะ resolve/สร้างจากชื่อ
  items: PoItemInput[];
  note?: string | null;
  actor?: string | null;
  requestId?: string | null;
  audit?: { actor: string; meta?: Record<string, unknown> } | null;
};

export type PoLine = {
  sku: string;
  size: string;
  supplierSku: string | null;
  supplierProductName: string | null;
  qtyOrdered: number;
  qtyReceived: number;
  unitCost: number;
  additionalUnitCost: number;
  landedUnitCost: number;
  additionalCostNote: string | null;
  supplierUnitName: string | null;
  supplierUnitQty: number | null;
  baseQtyPerSupplierUnit: number | null;
  conversionEvidence: string | null;
};

export type CreatePOResult =
  | { status: "CREATED"; poId: string; total: number; supplierId: string | null; items: PoLine[]; replayed?: boolean }
  | { status: "NOT_FOUND"; sku: string }
  | { status: "SUPPLIER_NOT_FOUND" }
  | { status: "SUPPLIER_REQUIRED"; supplierSku: string }
  | { status: "SUPPLIER_SKU_CONFLICT"; supplierSku: string; sku: string; size: string }
  | { status: "IDEMPOTENCY_CONFLICT" }
  | { status: "INVALID_INPUT" }
  | { status: "EMPTY" };

export type SupplierProductMapping = {
  id: string;
  supplierId: string;
  supplierName: string;
  sku: string;
  size: string;
  productName: string;
  supplierSku: string;
  supplierProductName: string | null;
  supplierBarcode: string | null;
  lastUnitCost: number | null;
  packQty: number;
  minOrderQty: number;
  leadTimeDays: number | null;
  active: boolean;
};

export type ReceiveInput = {
  sku: string;
  size: string;
  qty: number;
  /** Number of intact supplier packages received. Required for a converted PO line. */
  supplierQty?: number | null;
  /** เลข lot จากผู้ผลิต — ร้านยาต้องมี ร้านอื่นเว้นได้ (7.85) */
  lotNo?: string | null;
  /** YYYY-MM-DD */
  expiryDate?: string | null;
  unitCost?: number | null;
};

export type ReceivePOResult =
  | { status: "RECEIVED" | "PARTIAL"; poId: string; items: PoLine[]; replayed?: boolean }
  | { status: "PO_NOT_FOUND" }
  | { status: "LOCATION_NOT_FOUND" }
  | { status: "BRANCH_FORBIDDEN" }
  | { status: "INVALID_INPUT"; reason?: string; reasonCode?: "LOT_REQUIRED" | "EXPIRY_REQUIRED" | "LOT_REVIEW_REQUIRED" | "SUPPLIER_UNIT_MISMATCH" | "IDEMPOTENCY_REQUIRED"; sku?: string; size?: string }
  | { status: "INVALID_STATE"; current: string }
  | { status: "LINE_NOT_FOUND"; sku: string; size: string }
  | { status: "OVER_RECEIVE"; sku: string; size: string; remaining: number; requested: number }
  | { status: "IDEMPOTENCY_CONFLICT" }
  | { status: "EMPTY" };

export type ReceivePurchaseOptions = {
  /** Optional immutable receipt provenance for a composing workflow; caller owns its transaction. */
  evidenceId?: string;
  /** POS receives into its own branch; omitted admin callers retain the default branch. */
  locationId?: string | null;
  /** Stable POS retry key. The ledger row is written in this same transaction. */
  idempotency?: { deviceId: string; actorUserId: string; key: string } | null;
  /** Staff receipt retries use the existing tenant inventory ledger, bound to the actor. */
  staffIdempotency?: { actorUserId: string; key: string } | null;
  /** Sensitive stock mutations must audit in the same transaction as the inventory write. */
  audit?: { actor: string; action?: string; meta?: Record<string, unknown> } | null;
};

// ---- helpers -------------------------------------------------
/**
 * รวมรายการซ้ำ (sku+size+lot) แล้วบวก qty — เรียง deterministic กัน deadlock
 * lot ต่างกันห้ามรวมกัน ไม่งั้นวันหมดอายุของกองที่รวมแล้วไม่มีความหมาย
 */
function mergeItems<T extends { sku: string; size: string; qty: number; lotNo?: string | null }>(items: T[]): T[] {
  const map = new Map<string, T>();
  for (const it of items) {
    const key = JSON.stringify([it.sku, it.size, it.lotNo ?? ""]);
    const cur = map.get(key);
    if (cur) cur.qty += it.qty;
    else map.set(key, { ...it });
  }
  return [...map.values()].sort((a, b) => {
    const skuOrder = a.sku.localeCompare(b.sku);
    if (skuOrder !== 0) return skuOrder;
    const sizeOrder = a.size.localeCompare(b.size);
    if (sizeOrder !== 0) return sizeOrder;
    return String(a.lotNo ?? "").localeCompare(String(b.lotNo ?? ""));
  });
}

function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000-")) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function optionalText(value: unknown, maxLength: number): string | null {
  if (value == null) return null;
  const normalized = String(value).trim();
  if (!normalized) return null;
  return normalized.slice(0, maxLength);
}

type SupplierMappingSnapshot = { supplierSku: string | null; supplierProductName: string | null };

async function resolveSupplierMappingInTx(
  client: PoolClient,
  tenantId: string,
  supplierId: string,
  item: PoItemInput & { unitCost: number }
): Promise<SupplierMappingSnapshot | { conflict: true; sku: string; size: string }> {
  const supplierSku = optionalText(item.supplierSku, 200);
  const supplierProductName = optionalText(item.supplierProductName, 500);
  const supplierBarcode = optionalText(item.supplierBarcode, 200);
  const packQty = item.packQty == null ? 1 : Number(item.packQty);
  const minOrderQty = item.minOrderQty == null ? 1 : Number(item.minOrderQty);
  const leadTimeDays = item.leadTimeDays == null ? null : Number(item.leadTimeDays);

  if (!supplierSku) {
    const existing = await client.query<{ supplier_sku: string; supplier_product_name: string | null }>(
      `UPDATE bms_supplier_products
          SET last_unit_cost = $5, updated_at = now()
        WHERE tenant_id = $1 AND supplier_id = $2 AND product_sku = $3 AND size = $4 AND active
        RETURNING supplier_sku, supplier_product_name`,
      [tenantId, supplierId, item.sku, item.size, item.unitCost]
    );
    return existing.rowCount
      ? { supplierSku: existing.rows[0].supplier_sku, supplierProductName: existing.rows[0].supplier_product_name }
      : { supplierSku: null, supplierProductName: null };
  }

  // A mapping saved under another spelling of this same variant follows it, or the supplier's own
  // code would be refused as belonging to a different product.
  await client.query(
    `UPDATE bms_supplier_products mapping SET size = $4, updated_at = now()
      WHERE mapping.tenant_id = $1 AND mapping.supplier_id = $2 AND mapping.product_sku = $3
        AND mapping.size <> $4 AND lower(mapping.size) = lower($4) AND lower(mapping.supplier_sku) = lower($5)
        AND NOT EXISTS (SELECT 1 FROM bms_product_variants v WHERE v.tenant_id = $1
                          AND v.product_sku = $3 AND v.code = mapping.size)
        AND NOT EXISTS (SELECT 1 FROM bms_supplier_products same WHERE same.tenant_id = $1
                          AND same.supplier_id = $2 AND same.product_sku = $3 AND same.size = $4)`,
    [tenantId, supplierId, item.sku, item.size, supplierSku]
  );

  const conflict = await client.query<{ product_sku: string; size: string }>(
    `SELECT product_sku, size
       FROM bms_supplier_products
      WHERE tenant_id = $1 AND supplier_id = $2 AND lower(supplier_sku) = lower($3)
        AND (product_sku <> $4 OR size <> $5)
      LIMIT 1`,
    [tenantId, supplierId, supplierSku, item.sku, item.size]
  );
  if (conflict.rowCount) {
    return { conflict: true, sku: conflict.rows[0].product_sku, size: conflict.rows[0].size };
  }

  const mapped = await client.query<{ supplier_sku: string; supplier_product_name: string | null }>(
    `INSERT INTO bms_supplier_products
       (tenant_id, supplier_id, product_sku, size, supplier_sku, supplier_product_name,
        supplier_barcode, last_unit_cost, pack_qty, min_order_qty, lead_time_days, active)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, true)
     ON CONFLICT (tenant_id, supplier_id, product_sku, size) DO UPDATE SET
       supplier_sku = EXCLUDED.supplier_sku,
       supplier_product_name = COALESCE(EXCLUDED.supplier_product_name, bms_supplier_products.supplier_product_name),
       supplier_barcode = COALESCE(EXCLUDED.supplier_barcode, bms_supplier_products.supplier_barcode),
       last_unit_cost = EXCLUDED.last_unit_cost,
       pack_qty = EXCLUDED.pack_qty,
       min_order_qty = EXCLUDED.min_order_qty,
       lead_time_days = COALESCE(EXCLUDED.lead_time_days, bms_supplier_products.lead_time_days),
       active = true,
       updated_at = now()
     RETURNING supplier_sku, supplier_product_name`,
    [tenantId, supplierId, item.sku, item.size, supplierSku, supplierProductName,
      supplierBarcode, item.unitCost, packQty, minOrderQty, leadTimeDays]
  );
  return {
    supplierSku: mapped.rows[0].supplier_sku,
    supplierProductName: mapped.rows[0].supplier_product_name,
  };
}

/** หา/สร้าง supplier จากชื่อ (ในทรานแซกชันเดียวกัน) — คืน id */
async function resolveSupplier(
  client: PoolClient,
  tenantId: string,
  supplierId: string | null | undefined,
  supplierName: string | null | undefined
): Promise<string | null> {
  if (supplierId) {
    const r = await client.query(`SELECT id FROM bms_suppliers WHERE tenant_id = $1 AND id = $2`, [tenantId, supplierId]);
    return r.rowCount ? supplierId : null;
  }
  const name = supplierName?.trim();
  if (!name) return null;
  const ins = await client.query<{ id: string }>(
    `INSERT INTO bms_suppliers (tenant_id, name) VALUES ($1, $2)
     ON CONFLICT (tenant_id, name) DO UPDATE SET updated_at = now()
     RETURNING id`,
    [tenantId, name]
  );
  return ins.rows[0].id;
}

// ---- create --------------------------------------------------
export async function createPurchaseOrder(
  input: CreatePOInput,
): Promise<CreatePOResult> {
  const client = await getClient();
  try {
    await beginTenantTx(client, input.tenantId);
    const result = await createPurchaseOrderInTx(client, input);
    if (result.status === "CREATED" && !result.replayed && input.audit) {
      await client.query(
        `INSERT INTO bms_audit_log(tenant_id,actor,action,target,meta)
         VALUES($1,$2,'purchase.create',$3,$4::jsonb)`,
        [input.tenantId,input.audit.actor,result.poId,JSON.stringify({
          total:result.total,itemCount:result.items.length,...(input.audit.meta ?? {}),
        })]
      );
    }
    await client.query(result.status === "CREATED" ? "COMMIT" : "ROLLBACK");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    if (error instanceof IdempotencyConflictError) return { status:"IDEMPOTENCY_CONFLICT" };
    throw error;
  } finally {
    client.release();
  }
}

/** Caller must commit/roll back the whole operation, including a non-CREATED result. */
export async function createPurchaseOrderInTx(
  client: PoolClient,
  input: CreatePOInput,
): Promise<CreatePOResult> {
  const tenantId = input.tenantId;
  // Match NUMERIC(12,2) before writing; silently rounding an allocation loses evidence.
  const validCost = (value: number) => Number.isFinite(value) && value >= 0 &&
    value <= 9999999999.99 && Number(value.toFixed(2)) === value;
  if (input.items.some(it => it.additionalCostNote != null &&
    (typeof it.additionalCostNote !== "string" || it.additionalCostNote.trim().length > 500))) {
    return { status: "INVALID_INPUT" };
  }
  if (input.items.some(it => (it.supplierUnitName != null && typeof it.supplierUnitName !== "string")
    || (it.conversionEvidence != null && typeof it.conversionEvidence !== "string")
    || (it.supplierUnitQty != null && typeof it.supplierUnitQty !== "number")
    || (it.baseQtyPerSupplierUnit != null && typeof it.baseQtyPerSupplierUnit !== "number"))) {
    return { status: "INVALID_INPUT" };
  }
  // A converted PO must not turn an unknown supplier cost into an apparent zero-cost receipt.
  if (input.items.some(it => it.supplierUnitName != null && it.unitCost == null)) {
    return { status: "INVALID_INPUT" };
  }
  const normalized = input.items.map((it) => ({
    ...it,
    sku: String(it.sku ?? "").trim(),
    size: String(it.size ?? "").trim(),
    qty: Number(it.qty),
    unitCost: Number(it.unitCost ?? 0),
    additionalUnitCost: Number(it.additionalUnitCost ?? 0),
    additionalCostNote: optionalText(it.additionalCostNote, 500),
    supplierSku: optionalText(it.supplierSku, 200),
    supplierProductName: optionalText(it.supplierProductName, 500),
    supplierBarcode: optionalText(it.supplierBarcode, 200),
    supplierUnitName: it.supplierUnitName == null ? undefined : it.supplierUnitName.trim(),
    supplierUnitQty: it.supplierUnitQty == null ? undefined : it.supplierUnitQty,
    baseQtyPerSupplierUnit: it.baseQtyPerSupplierUnit == null ? undefined : it.baseQtyPerSupplierUnit,
    conversionEvidence: it.conversionEvidence == null ? undefined : it.conversionEvidence.trim(),
  }));
  if (
    normalized.some(
      (it) =>
        !it.sku ||
        it.sku.length > 200 ||
        !it.size ||
        it.size.length > 100 ||
        !Number.isInteger(it.qty) ||
        it.qty <= 0 ||
        it.qty > 2147483647 ||
        !validCost(it.unitCost) ||
        !validCost(it.additionalUnitCost) ||
        it.unitCost + it.additionalUnitCost > 9999999999.99 ||
        (it.additionalUnitCost > 0 && !it.additionalCostNote) ||
        (it.additionalUnitCost === 0 && it.additionalCostNote != null) ||
        (it.packQty != null &&
          (!Number.isInteger(Number(it.packQty)) || Number(it.packQty) <= 0)) ||
        (it.minOrderQty != null &&
          (!Number.isInteger(Number(it.minOrderQty)) ||
            Number(it.minOrderQty) <= 0)) ||
        (it.leadTimeDays != null &&
          (!Number.isInteger(Number(it.leadTimeDays)) ||
            Number(it.leadTimeDays) < 0)) ||
        ([it.supplierUnitName, it.supplierUnitQty, it.baseQtyPerSupplierUnit, it.conversionEvidence]
          .some(value => value !== undefined) && (
            !it.supplierUnitName || it.supplierUnitName.length > 100
            || !it.conversionEvidence || it.conversionEvidence.length > 500
            || !Number.isInteger(it.supplierUnitQty) || Number(it.supplierUnitQty) <= 0
            || !Number.isInteger(it.baseQtyPerSupplierUnit) || Number(it.baseQtyPerSupplierUnit) <= 1
            || BigInt(Number(it.supplierUnitQty) || 0) * BigInt(Number(it.baseQtyPerSupplierUnit) || 0) !== BigInt(it.qty)
          )),
    )
  )
    return { status: "INVALID_INPUT" };
  if (normalized.some(it => it.supplierUnitName) &&
    !input.supplierId && !input.supplierName?.trim()) return { status: "INVALID_INPUT" };

  const identity = new Map<string, string>();
  for (const item of normalized) {
    const key = `${item.sku}\u0000${item.size}`;
    const lineIdentity = JSON.stringify([item.supplierSku?.toLocaleLowerCase() ?? "",
      item.unitCost, item.additionalUnitCost, item.additionalCostNote,
      item.supplierUnitName, item.baseQtyPerSupplierUnit, item.conversionEvidence]);
    const prior = identity.get(key);
    // A converted line has one immutable supplier-unit quantity. Do not merge it while
    // leaving the supplier package count unchanged.
    if (prior != null && item.supplierUnitName) return { status: "INVALID_INPUT" };
    if (prior != null && prior !== lineIdentity)
      return { status: "INVALID_INPUT" };
    identity.set(key, lineIdentity);
  }
  const items = mergeItems(normalized);
  if (items.length === 0) return { status: "EMPTY" };

  let requestHash: string | null = null;
  const requestId = input.requestId?.trim() || null;
  if (items.some(it => it.supplierUnitName) && !requestId) return { status: "INVALID_INPUT" };
  if (requestId) {
    if (requestId.length < 8 || requestId.length > 200) return { status:"INVALID_INPUT" };
    requestHash = crypto.createHash("sha256").update(JSON.stringify({supplierId:input.supplierId??null,
      supplierName:input.supplierName?.trim()||null,note:input.note??null,
      // Preserve pre-landed-cost fingerprints for unchanged requests retried after rollout.
      items:items.map(({additionalUnitCost,additionalCostNote,...item}) => additionalUnitCost === 0
        ? item : {...item,additionalUnitCost,additionalCostNote})})).digest("hex");
    const claimed = await client.query(
      `INSERT INTO bms_purchase_order_idempotency(tenant_id,request_id,request_hash)
       VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING request_id`,
      [tenantId,requestId,requestHash]
    );
    if (!claimed.rowCount) {
      const prior=await client.query<{request_hash:string;po_id:string|null}>(
        `SELECT request_hash,po_id FROM bms_purchase_order_idempotency
          WHERE tenant_id=$1 AND request_id=$2 FOR UPDATE`,[tenantId,requestId]);
      if (prior.rows[0]?.request_hash!==requestHash) throw new IdempotencyConflictError(IDEMPOTENCY_CONFLICT_MESSAGE,"purchase.create");
      if (prior.rows[0]?.po_id) {
        const replay=await client.query<any>(`SELECT supplier_id,total_amount FROM bms_purchase_orders WHERE tenant_id=$1 AND id=$2`,[tenantId,prior.rows[0].po_id]);
        const replayItems=await client.query<any>(`SELECT product_sku,size,supplier_sku,supplier_product_name,qty_ordered,qty_received,unit_cost,additional_unit_cost,additional_cost_note,
          supplier_unit_name,supplier_unit_qty_ordered,base_qty_per_supplier_unit,supplier_unit_evidence
          FROM bms_purchase_order_items WHERE tenant_id=$1 AND po_id=$2 ORDER BY id`,[tenantId,prior.rows[0].po_id]);
        return {status:"CREATED",poId:prior.rows[0].po_id,total:Number(replay.rows[0].total_amount),supplierId:replay.rows[0].supplier_id??null,replayed:true,
          items:replayItems.rows.map((row:any)=>({sku:row.product_sku,size:row.size,supplierSku:row.supplier_sku??null,
            supplierProductName:row.supplier_product_name??null,qtyOrdered:Number(row.qty_ordered),qtyReceived:Number(row.qty_received),unitCost:Number(row.unit_cost),
            additionalUnitCost:Number(row.additional_unit_cost),landedUnitCost:Number(row.unit_cost)+Number(row.additional_unit_cost),additionalCostNote:row.additional_cost_note??null,
            supplierUnitName:row.supplier_unit_name??null,supplierUnitQty:row.supplier_unit_qty_ordered??null,
            baseQtyPerSupplierUnit:row.base_qty_per_supplier_unit??null,conversionEvidence:row.supplier_unit_evidence??null}))};
      }
    }
  }

  // สินค้าทุก sku ต้องมีในร้าน
  for (const it of items) {
    const prod = await client.query(
      `SELECT 1 FROM bms_products WHERE tenant_id = $1 AND sku = $2`,
      [tenantId, it.sku],
    );
    if (prod.rowCount === 0) {
      return { status: "NOT_FOUND", sku: it.sku };
    }
    // Receiving adds stock under the size written here, so "60 ML" typed for a catalog "60 ml" would
    // become a second balance. A code the catalog has never seen is kept as typed, as before.
    it.size = await resolveStoredVariantCodeInTx({ query: client.query.bind(client) }, tenantId, it.sku, it.size);
  }
  // Two spellings of one variant are two lines nobody could tell apart when receiving.
  if (new Set(items.map((it) => `${it.sku}\u0000${it.size}`)).size !== items.length) {
    return { status: "INVALID_INPUT" };
  }

  const supplierId = await resolveSupplier(
    client,
    tenantId,
    input.supplierId,
    input.supplierName,
  );
  if (input.supplierId && !supplierId) {
    return { status: "SUPPLIER_NOT_FOUND" };
  }
  const firstSupplierSku = items.find((item) => item.supplierSku)?.supplierSku;
  if (firstSupplierSku && !supplierId) {
    return { status: "SUPPLIER_REQUIRED", supplierSku: firstSupplierSku };
  }

  const total = items.reduce((sum, it) => sum + it.unitCost * it.qty, 0);

  const po = await client.query<{ id: string }>(
    `INSERT INTO bms_purchase_orders (tenant_id, supplier_id, status, total_amount, note)
       VALUES ($1, $2, 'OPEN', $3, $4)
       RETURNING id`,
    [tenantId, supplierId, total, input.note ?? null],
  );
  const poId = po.rows[0].id;
  if (requestId && requestHash) await client.query(
    `UPDATE bms_purchase_order_idempotency SET po_id=$3 WHERE tenant_id=$1 AND request_id=$2 AND request_hash=$4`,
    [tenantId,requestId,poId,requestHash]
  );

  const lines: PoLine[] = [];
  for (const it of items) {
    let mapping: SupplierMappingSnapshot = {
      supplierSku: null,
      supplierProductName: null,
    };
    if (supplierId) {
      const resolved = await resolveSupplierMappingInTx(
        client,
        tenantId,
        supplierId,
        it,
      );
      if ("conflict" in resolved) {
        return {
          status: "SUPPLIER_SKU_CONFLICT",
          supplierSku: String(it.supplierSku),
          sku: resolved.sku,
          size: resolved.size,
        };
      }
      mapping = resolved;
    }
    await client.query(
      `INSERT INTO bms_purchase_order_items
           (tenant_id, po_id, product_sku, size, supplier_sku, supplier_product_name,
            qty_ordered, unit_cost, additional_unit_cost, additional_cost_note,
            supplier_unit_name, supplier_unit_qty_ordered, base_qty_per_supplier_unit, supplier_unit_evidence)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
      [
        tenantId,
        poId,
        it.sku,
        it.size,
        mapping.supplierSku,
        mapping.supplierProductName,
        it.qty,
        it.unitCost,
        it.additionalUnitCost,
        it.additionalCostNote,
        it.supplierUnitName ?? null,
        it.supplierUnitQty ?? null,
        it.baseQtyPerSupplierUnit ?? null,
        it.conversionEvidence ?? null,
      ],
    );
    lines.push({
      sku: it.sku,
      size: it.size,
      supplierSku: mapping.supplierSku,
      supplierProductName: mapping.supplierProductName,
      qtyOrdered: it.qty,
      qtyReceived: 0,
      unitCost: it.unitCost,
      additionalUnitCost: it.additionalUnitCost,
      landedUnitCost: it.unitCost + it.additionalUnitCost,
      additionalCostNote: it.additionalCostNote,
      supplierUnitName: it.supplierUnitName ?? null,
      supplierUnitQty: it.supplierUnitQty ?? null,
      baseQtyPerSupplierUnit: it.baseQtyPerSupplierUnit ?? null,
      conversionEvidence: it.conversionEvidence ?? null,
    });
  }

  return { status: "CREATED", poId, total, supplierId, items: lines };
}

// ---- receive (partial/full) ----------------------------------
export async function receivePurchaseOrder(
  tenantId: string,
  poId: string,
  received: ReceiveInput[],
  actor: string | null = "admin",
  editorId?: string | number | null,
  options: ReceivePurchaseOptions = {}
): Promise<ReceivePOResult> {
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId, { editorId });
    const result = await receivePurchaseOrderInTx(client, tenantId, poId, received, actor, options);
    const success = result.status === "RECEIVED" || result.status === "PARTIAL";
    await client.query(success ? "COMMIT" : "ROLLBACK");
    if (success && !result.replayed) await notifyPurchaseRestock(tenantId, received);
    return result;
  } catch (err) {
    try { await client.query("ROLLBACK"); } catch {}
    throw err;
  } finally { client.release(); }
}

export async function notifyPurchaseRestock(tenantId: string, lines: ReceiveInput[]) {
  const notified = new Set<string>();
  for (const line of lines) {
    const sku=String(line.sku).trim(),size=String(line.size).trim(),key=JSON.stringify([sku,size]);
    if(notified.has(key))continue;
    notified.add(key);
    try { await markRestockSubscriptionsReady(tenantId, sku, size); }
    catch (error) { console.error("[BMS] restock ready hook failed after PO receipt:", error); }
  }
}

/** Never commits: caller MUST roll back on any non-success result, including partial loop writes. */
export async function receivePurchaseOrderInTx(
  client: PoolClient, tenantId: string, poId: string, received: ReceiveInput[],
  actor: string | null = "admin", options: ReceivePurchaseOptions = {},
): Promise<ReceivePOResult> {
  if (!Array.isArray(received) || received.length === 0) return { status: "EMPTY" };
  if (received.length > 200) return { status: "INVALID_INPUT" };
  // JSON coercion must never turn true/[1] into one received unit or discard bad lot evidence.
  if (received.some(it => typeof it?.sku !== "string" || typeof it?.size !== "string"
    || typeof it?.qty !== "number" || it.qty > 2147483647
    || (it.supplierQty != null && typeof it.supplierQty !== "number")
    || (it.lotNo != null && typeof it.lotNo !== "string")
    || (it.expiryDate != null && typeof it.expiryDate !== "string"))) return { status: "INVALID_INPUT" };
  const normalized = received.map((it) => ({
    sku: String(it?.sku ?? "").trim(),
    size: String(it?.size ?? "").trim(),
    qty: Number(it?.qty),
    supplierQty: it?.supplierQty == null ? undefined : Number(it.supplierQty),
    lotNo: it?.lotNo == null ? null : String(it.lotNo).trim() || null,
    expiryDate: it?.expiryDate == null ? null : String(it.expiryDate).trim() || null,
  }));
  if (normalized.some((it) =>
    !it.sku || it.sku.length > 200
    || !it.size || it.size.length > 100
    || !Number.isInteger(it.qty) || it.qty <= 0
    || (it.supplierQty !== undefined && (!Number.isInteger(it.supplierQty) || it.supplierQty <= 0))
    || (it.lotNo != null && it.lotNo.length > 100)
    || (it.expiryDate != null && (!it.lotNo || !isIsoDate(it.expiryDate)))
  )) {
    return { status: "INVALID_INPUT" };
  }
  const lotExpiry = new Map<string, string | null>();
  const supplierReceiptKeys = new Map<string, boolean>();
  for (const item of normalized) {
    const receiptKey = JSON.stringify([item.sku, item.size, item.lotNo ?? ""]);
    // A package receipt must not merge duplicate lines and lose the second package count.
    if (supplierReceiptKeys.has(receiptKey) &&
      (item.supplierQty !== undefined || supplierReceiptKeys.get(receiptKey))) return { status: "INVALID_INPUT" };
    supplierReceiptKeys.set(receiptKey, item.supplierQty !== undefined);
    if (!item.lotNo) continue;
    const key = `${item.sku}\u0000${item.size}\u0000${item.lotNo}`;
    const expiry = item.expiryDate ?? null;
    if (lotExpiry.has(key) && lotExpiry.get(key) !== expiry) return { status: "INVALID_INPUT" };
    lotExpiry.set(key, expiry);
  }
  const lines = mergeItems(normalized);
  const staffRequest = options.staffIdempotency ? inventoryIdempotency("purchase.receive", options.staffIdempotency.key, {
    poId, locationId: options.locationId ?? null, actorUserId: options.staffIdempotency.actorUserId, lines,
  }) : null;

    // Lock before checking the retry ledger: a completed replay sees the stored result
    // even though the PO is now RECEIVED and no longer accepts a new receipt.
    const po = await client.query<{ status: string; supplier_id: string | null }>(
      `SELECT status, supplier_id FROM bms_purchase_orders
        WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
      [tenantId, poId]
    );
    if (po.rowCount === 0) {
      return { status: "PO_NOT_FOUND" };
    }
    try {
      const prior = staffRequest ? await replayInventoryResult<ReceivePOResult>(client, tenantId, staffRequest) : null;
      if (prior) return { ...prior, replayed: true } as ReceivePOResult;
    } catch (error) {
      if (error instanceof IdempotencyConflictError) return { status: "IDEMPOTENCY_CONFLICT" };
      throw error;
    }

    // A committed retry is historical evidence. Resolving today's default branch or
    // requiring it to remain active must not turn a saved receipt into a failure.
    // POS adapters supply the authenticated device branch, still included in the hash.
    const locationId = options.locationId || await resolveDefaultLocationIdInTx(client, tenantId);
    if (staffRequest) {
      const allowed = await client.query<{ location_id: string }>(
        `SELECT location_id FROM bms_user_allowed_locations
          WHERE tenant_id = $1 AND user_id = $2 FOR SHARE`,
        [tenantId, options.staffIdempotency!.actorUserId],
      );
      if (allowed.rows.length && !allowed.rows.some(row => row.location_id === locationId)) {
        return { status: "BRANCH_FORBIDDEN" };
      }
    }
    let receiptId: string | null = null;
    if (options.idempotency) {
      const stableKey = options.idempotency.key.trim();
      if (!stableKey || stableKey.length > 200) {
        return { status: "IDEMPOTENCY_CONFLICT" };
      }
      const requestHash = crypto.createHash("sha256").update(JSON.stringify({
        poId: poId.toLowerCase(),
        locationId: locationId.toLowerCase(),
        actorUserId: options.idempotency.actorUserId.toLowerCase(),
        lines: lines.map((line) => ({
          sku: line.sku,
          size: line.size,
          qty: line.qty,
          ...(line.supplierQty === undefined ? {} : { supplierQty: line.supplierQty }),
          lotNo: line.lotNo ?? null,
          expiryDate: line.expiryDate ?? null,
        })),
      })).digest("hex");
      const claimed = await client.query<{ id: string }>(
        `INSERT INTO bms_pos_purchase_receipts
           (tenant_id, device_id, location_id, po_id, actor_user_id, idempotency_key, request_hash)
         SELECT $1, d.id, $3, $4, u.id, $6, $7
           FROM bms_pos_devices d
           JOIN users u ON u.tenant_id = d.tenant_id AND u.id = $5
          WHERE d.tenant_id = $1 AND d.id = $2 AND d.location_id = $3 AND d.active
         ON CONFLICT (tenant_id, device_id, idempotency_key) DO NOTHING
         RETURNING id`,
        [tenantId, options.idempotency.deviceId, locationId, poId,
          options.idempotency.actorUserId, stableKey, requestHash]
      );
      if (!claimed.rowCount) {
        const prior = await client.query<{ request_hash: string; result: ReceivePOResult | null }>(
          `SELECT request_hash, result
             FROM bms_pos_purchase_receipts
            WHERE tenant_id = $1 AND device_id = $2 AND idempotency_key = $3`,
          [tenantId, options.idempotency.deviceId, stableKey]
        );
        const row = prior.rows[0];
        if (!row || row.request_hash !== requestHash || !row.result) return { status: "IDEMPOTENCY_CONFLICT" };
        if (row.result.status === "RECEIVED" || row.result.status === "PARTIAL") {
          return { ...row.result, replayed: true };
        }
        return row.result;
      }
      receiptId = claimed.rows[0].id;
    }

    const location = await client.query<{ id: string }>(
      `SELECT id FROM bms_locations WHERE tenant_id = $1 AND id = $2 AND active`,
      [tenantId, locationId],
    );
    if (!location.rowCount) return { status: "LOCATION_NOT_FOUND" };

    const cur = po.rows[0].status;
    const supplierId = po.rows[0].supplier_id ?? null;
    if (cur !== "OPEN" && cur !== "PARTIAL") {
      return { status: "INVALID_STATE", current: cur };
    }

    for (const ln of lines) {
      // ล็อกรายการ PO ที่ตรง sku+size
      const item = await client.query<{ id: string; qty_ordered: number; qty_received: number; unit_cost: string; additional_unit_cost: string;
        base_qty_per_supplier_unit: number | null; supplier_unit_name: string | null }>(
        `SELECT id, qty_ordered, qty_received, unit_cost, additional_unit_cost,
                base_qty_per_supplier_unit, supplier_unit_name FROM bms_purchase_order_items
          WHERE tenant_id = $1 AND po_id = $2 AND product_sku = $3 AND size = $4 FOR UPDATE`,
        [tenantId, poId, ln.sku, ln.size]
      );
      if (item.rowCount === 0) {
        return { status: "LINE_NOT_FOUND", sku: ln.sku, size: ln.size };
      }
      const { id: itemId, qty_ordered, qty_received, unit_cost, additional_unit_cost,
        base_qty_per_supplier_unit, supplier_unit_name } = item.rows[0];
      if (base_qty_per_supplier_unit != null) {
        if (!staffRequest && !options.idempotency) {
          return { status: "INVALID_INPUT", reasonCode: "IDEMPOTENCY_REQUIRED", sku: ln.sku, size: ln.size,
            reason: `${ln.sku}/${ln.size}: stable receipt idempotency key required` };
        }
        if (ln.supplierQty === undefined ||
          BigInt(ln.supplierQty) * BigInt(base_qty_per_supplier_unit) !== BigInt(ln.qty)) {
          return { status: "INVALID_INPUT", reasonCode: "SUPPLIER_UNIT_MISMATCH", sku: ln.sku, size: ln.size,
            reason: `${ln.sku}/${ln.size}: received ${supplier_unit_name} count does not match the PO base-unit factor` };
        }
      } else if (ln.supplierQty !== undefined) {
        return { status: "INVALID_INPUT", reasonCode: "SUPPLIER_UNIT_MISMATCH", sku: ln.sku, size: ln.size,
          reason: `${ln.sku}/${ln.size}: this PO line is recorded in base units` };
      }
      const remaining = qty_ordered - qty_received;
      if (ln.qty > remaining) {
        return { status: "OVER_RECEIVE", sku: ln.sku, size: ln.size, remaining, requested: ln.qty };
      }

      // Existing lot rows cannot enforce the first receipt's tracking requirements.
      // Read the product policy before adding physical stock, including expiry-only policies.
      const policy = await client.query<{ lot_tracking: boolean; expiry_tracking: boolean }>(
        `SELECT lot_tracking, expiry_tracking FROM bms_product_stock_policies
          WHERE tenant_id = $1 AND product_sku = $2`,
        [tenantId, ln.sku],
      );
      const tracking = policy.rows[0];
      if ((tracking?.lot_tracking || tracking?.expiry_tracking) && !ln.lotNo) {
        return { status: "INVALID_INPUT", reasonCode: "LOT_REQUIRED", sku: ln.sku, size: ln.size, reason: `${ln.sku}/${ln.size}: ต้องระบุเลขล็อตก่อนรับสินค้า` };
      }
      if (tracking?.expiry_tracking && !ln.expiryDate) {
        return { status: "INVALID_INPUT", reasonCode: "EXPIRY_REQUIRED", sku: ln.sku, size: ln.size, reason: `${ln.sku}/${ln.size}: ต้องระบุวันหมดอายุก่อนรับสินค้า` };
      }

      // สต็อกเข้า: upsert inventory row (สร้างไซซ์ใหม่ได้)
      await client.query(
        `INSERT INTO bms_inventory (tenant_id, location_id, product_sku, size, current_stock, reserved_stock)
         VALUES ($1, $5, $2, $3, $4, 0)
         ON CONFLICT (tenant_id, location_id, product_sku, size)
         DO UPDATE SET current_stock = bms_inventory.current_stock + EXCLUDED.current_stock, updated_at = now()`,
        [tenantId, ln.sku, ln.size, ln.qty, locationId]
      );

      // lot: บันทึกในทรานแซกชันเดียวกับที่บวก current_stock — invariant ต้องไม่หลุด
      // The same locked receipt invariant applies to PO and transfer stock receipts.
      const lotError = await validateTransferLotReceiptInTx(client, {
        tenantId, locationId, productSku: ln.sku, size: ln.size, receivedQty: ln.qty,
        lots: ln.lotNo ? [{ lot_no: ln.lotNo, expiry_date: ln.expiryDate ?? null, qty: ln.qty }] : [],
      });
      if (lotError) return { status: "INVALID_INPUT", reasonCode: "LOT_REVIEW_REQUIRED", sku: ln.sku, size: ln.size, reason: `${ln.sku}/${ln.size}: ${lotError}` };
      let lotId: string | null = null;
      if (ln.lotNo) {
        lotId = await receiveLotInTx(client, {
          tenantId,
          locationId,
          productSku: ln.sku,
          size: ln.size,
          lotNo: ln.lotNo,
          qty: ln.qty,
          expiryDate: ln.expiryDate,
          supplierId,
          // Cost is authoritative PO data; POS/admin input cannot rewrite lot cost.
          unitCost: Number(unit_cost) + Number(additional_unit_cost),
        });
      }

      await client.query(
        `UPDATE bms_purchase_order_items SET qty_received = qty_received + $2 WHERE id = $1 AND tenant_id=$3`,
        [itemId, ln.qty, tenantId]
      );

      const movementId = await recordMovement(client, {
        tenantId,
        locationId,
        sku: ln.sku,
        size: ln.size,
        type: "STOCK_IN",
        qty: ln.qty,
        note: `PO:${poId.slice(0, 8)}`,
        purchaseItemId: itemId,
        actor: actor ?? "admin",
      });
      if (options.evidenceId) await client.query(
        `INSERT INTO bms_purchase_receipt_evidence(tenant_id,receipt_id,po_id,po_item_id,location_id,product_sku,size,qty,lot_id,lot_no,expiry_date,movement_id,actor)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [tenantId,options.evidenceId,poId,itemId,locationId,ln.sku,ln.size,ln.qty,lotId,ln.lotNo,ln.expiryDate,movementId,actor ?? "admin"],
      );
    }

    // recompute สถานะ PO: ครบทุกรายการ = RECEIVED, ไม่งั้น PARTIAL
    const pending = await client.query<{ c: string }>(
      `SELECT COUNT(*)::int AS c FROM bms_purchase_order_items
        WHERE po_id = $1 AND tenant_id=$2 AND qty_received < qty_ordered`,
      [poId,tenantId]
    );
    const nextStatus = Number(pending.rows[0].c) === 0 ? "RECEIVED" : "PARTIAL";
    await client.query(
      `UPDATE bms_purchase_orders SET status = $2, updated_at = now() WHERE id = $1 AND tenant_id=$3`,
      [poId, nextStatus,tenantId]
    );

    // อ่านรายการล่าสุดกลับไป
    const items = await client.query<{
      product_sku: string; size: string; supplier_sku: string | null;
      supplier_product_name: string | null; qty_ordered: number; qty_received: number; unit_cost: string; additional_unit_cost: string; additional_cost_note: string | null;
      supplier_unit_name: string | null; supplier_unit_qty_ordered: number | null;
      base_qty_per_supplier_unit: number | null; supplier_unit_evidence: string | null;
    }>(
      `SELECT product_sku, size, supplier_sku, supplier_product_name,
              qty_ordered, qty_received, unit_cost, additional_unit_cost, additional_cost_note,
              supplier_unit_name, supplier_unit_qty_ordered, base_qty_per_supplier_unit, supplier_unit_evidence
         FROM bms_purchase_order_items WHERE po_id = $1 ORDER BY product_sku, size`,
      [poId]
    );

    const result: ReceivePOResult = {
      status: nextStatus,
      poId,
      items: items.rows.map((r) => ({
        sku: r.product_sku, size: r.size,
        supplierSku: r.supplier_sku,
        supplierProductName: r.supplier_product_name,
        qtyOrdered: r.qty_ordered, qtyReceived: r.qty_received,
        unitCost: Number(r.unit_cost),
        additionalUnitCost: Number(r.additional_unit_cost),
        landedUnitCost: Number(r.unit_cost) + Number(r.additional_unit_cost),
        additionalCostNote: r.additional_cost_note,
        supplierUnitName: r.supplier_unit_name ?? null,
        supplierUnitQty: r.supplier_unit_qty_ordered ?? null,
        baseQtyPerSupplierUnit: r.base_qty_per_supplier_unit ?? null,
        conversionEvidence: r.supplier_unit_evidence ?? null,
      })),
    };

    const auditActor = String(options.audit?.actor ?? actor ?? "admin").trim() || "admin";
    await client.query(
      `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
       VALUES ($1, $2, $3, $4, $5)`,
      [tenantId, auditActor, options.audit?.action?.trim() || "purchase.receive", poId,
        JSON.stringify({
          ...(options.audit?.meta ?? {}),
          status: nextStatus,
          locationId,
          itemCount: lines.length,
          units: lines.reduce((sum, line) => sum + line.qty, 0),
        })]
    );
    if (receiptId) {
      await client.query(
        `UPDATE bms_pos_purchase_receipts SET result = $2::jsonb WHERE id = $1`,
        [receiptId, JSON.stringify(result)]
      );
    }
    if (staffRequest) await storeInventoryResult(client, tenantId, staffRequest, result);

    await enqueueRealtimeEventInTx(client, realtimeEvent({
      eventId: crypto.randomUUID(),
      eventType: "purchase.received",
      tenantId,
      locationId,
      actorType: options.idempotency ? "POS_DEVICE" : "ADMIN",
      actorId: options.idempotency?.actorUserId,
      deviceId: options.idempotency?.deviceId,
      entityType: "purchase_order",
      entityId: poId,
      updatedAt: new Date().toISOString(),
      occurredAt: new Date().toISOString(),
      payload: { status: nextStatus },
    }));

    return result;
}

// ---- cancel --------------------------------------------------
/**
 * ยกเลิก PO (เฉพาะ OPEN/PARTIAL) → CANCELLED
 * ของที่ "รับเข้าสต็อกไปแล้ว" จะไม่ถูกดึงออก (ตามหลักบัญชีสินค้า)
 */
export async function cancelPurchaseOrder(
  tenantId: string,
  poId: string,
  editorId?: string | number | null
): Promise<boolean> {
  // ใช้ tenant tx เพื่อให้ revision trigger เห็น app.editor_id (ไม่งั้น editor จะเป็น system)
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId, { editorId });
    const res = await client.query(
      `UPDATE bms_purchase_orders SET status = 'CANCELLED', updated_at = now()
        WHERE tenant_id = $1 AND id = $2 AND status IN ('OPEN','PARTIAL')`,
      [tenantId, poId]
    );
    if (res.rowCount) await client.query(
      `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
       VALUES ($1,$2,'purchase.cancel',$3,'{}'::jsonb)`,
      [tenantId, String(editorId ?? "admin"), poId],
    );
    await client.query("COMMIT");
    return (res.rowCount ?? 0) > 0;
  } catch (err) {
    try { await client.query("ROLLBACK"); } catch {}
    throw err;
  } finally {
    client.release();
  }
}

// ---- read ----------------------------------------------------
export async function listPurchaseOrders(tenantId: string, search = "", limit = 50, offset = 0) {
  const lim = Math.min(Math.max(limit, 1), 200);
  const q = search.trim();
  const res = await query(
    `SELECT po.id, po.status, po.total_amount, po.note, po.created_at, po.updated_at,
            s.id AS supplier_id, s.name AS supplier_name,
            COALESCE(SUM(i.qty_ordered), 0)::int  AS qty_ordered,
            COALESCE(SUM(i.qty_received), 0)::int AS qty_received,
            COALESCE(SUM(i.qty_ordered * (i.unit_cost + i.additional_unit_cost)), 0) AS landed_total
       FROM bms_purchase_orders po
       LEFT JOIN bms_suppliers s ON s.id = po.supplier_id
       LEFT JOIN bms_purchase_order_items i ON i.po_id = po.id
      WHERE po.tenant_id = $1
        AND (
          $4 = ''
          OR po.id::text ILIKE '%' || $4 || '%'
          OR COALESCE(s.name, '') ILIKE '%' || $4 || '%'
          OR COALESCE(po.note, '') ILIKE '%' || $4 || '%'
          OR EXISTS (
            SELECT 1
              FROM bms_purchase_order_items ii
             WHERE ii.tenant_id = po.tenant_id
               AND ii.po_id = po.id
               AND (
                 ii.product_sku ILIKE '%' || $4 || '%'
                 OR COALESCE(ii.supplier_sku, '') ILIKE '%' || $4 || '%'
                 OR ii.size ILIKE '%' || $4 || '%'
               )
          )
        )
      GROUP BY po.id, s.id, s.name
      ORDER BY po.created_at DESC
      LIMIT $2 OFFSET $3`,
    [tenantId, lim, offset, q]
  );
  return res.rows.map((r: any) => ({
    id: r.id,
    status: r.status,
    total: Number(r.total_amount),
    landedTotal: Number(r.landed_total),
    note: r.note,
    supplier: r.supplier_id ? { id: r.supplier_id, name: r.supplier_name } : null,
    qtyOrdered: r.qty_ordered,
    qtyReceived: r.qty_received,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

/** Bounded queue for the POS receive screen — completed/cancelled POs never appear. */
export async function listReceivablePurchaseOrders(tenantId: string, limit = 50) {
  const lim = Math.min(Math.max(limit, 1), 100);
  const res = await query(
    `SELECT po.id, po.status, po.total_amount, po.note, po.created_at, po.updated_at,
            s.id AS supplier_id, s.name AS supplier_name,
            COALESCE(SUM(i.qty_ordered), 0)::int AS qty_ordered,
            COALESCE(SUM(i.qty_received), 0)::int AS qty_received,
            COALESCE(SUM(i.qty_ordered * (i.unit_cost + i.additional_unit_cost)), 0) AS landed_total
       FROM bms_purchase_orders po
       LEFT JOIN bms_suppliers s ON s.id = po.supplier_id
       LEFT JOIN bms_purchase_order_items i ON i.po_id = po.id AND i.tenant_id = po.tenant_id
      WHERE po.tenant_id = $1 AND po.status IN ('OPEN','PARTIAL')
      GROUP BY po.id, s.id, s.name
      ORDER BY po.created_at DESC
      LIMIT $2`,
    [tenantId, lim]
  );
  return res.rows.map((r: any) => ({
    id: r.id,
    status: r.status,
    total: Number(r.total_amount),
    landedTotal: Number(r.landed_total),
    note: r.note,
    supplier: r.supplier_id ? { id: r.supplier_id, name: r.supplier_name } : null,
    qtyOrdered: Number(r.qty_ordered),
    qtyReceived: Number(r.qty_received),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export async function getPurchaseOrder(tenantId: string, poId: string) {
  // Read header and progress in one snapshot: a concurrent receipt must not produce
  // an OPEN header alongside fully received lines from a later statement.
  const head = await query(
    `SELECT po.id, po.status, po.total_amount, po.note, po.created_at, po.updated_at,
            s.id AS supplier_id, s.name AS supplier_name,
            (SELECT COALESCE(SUM(i.qty_ordered * (i.unit_cost + i.additional_unit_cost)), 0)
               FROM bms_purchase_order_items i
              WHERE i.tenant_id = po.tenant_id AND i.po_id = po.id) AS landed_total,
            (SELECT COALESCE(jsonb_agg(to_jsonb(i) ORDER BY i.product_sku, i.size), '[]'::jsonb)
               FROM bms_purchase_order_items i
              WHERE i.tenant_id = po.tenant_id AND i.po_id = po.id) AS items
       FROM bms_purchase_orders po
       LEFT JOIN bms_suppliers s ON s.tenant_id = po.tenant_id AND s.id = po.supplier_id
      WHERE po.tenant_id = $1 AND po.id = $2`,
    [tenantId, poId]
  );
  if (head.rowCount === 0) return null;
  const h: any = head.rows[0];
  return {
    id: h.id,
    status: h.status,
    total: Number(h.total_amount),
    landedTotal: Number(h.landed_total),
    note: h.note,
    supplier: h.supplier_id ? { id: h.supplier_id, name: h.supplier_name } : null,
    createdAt: h.created_at,
    updatedAt: h.updated_at,
    items: (h.items as any[]).map((r: any) => ({
      sku: r.product_sku, size: r.size,
      supplierSku: r.supplier_sku,
      supplierProductName: r.supplier_product_name,
      qtyOrdered: r.qty_ordered, qtyReceived: r.qty_received,
      unitCost: Number(r.unit_cost),
      additionalUnitCost: Number(r.additional_unit_cost),
      landedUnitCost: Number(r.unit_cost) + Number(r.additional_unit_cost),
      additionalCostNote: r.additional_cost_note,
      supplierUnitName: r.supplier_unit_name ?? null,
      supplierUnitQty: r.supplier_unit_qty_ordered ?? null,
      baseQtyPerSupplierUnit: r.base_qty_per_supplier_unit ?? null,
      conversionEvidence: r.supplier_unit_evidence ?? null,
    })),
  };
}

// ---- suppliers ----------------------------------------------
/** Supplier master data used by purchase orders and expense-document suggestions. */
export async function upsertSupplier(
  tenantId: string,
  input: SupplierInput & { id?: string | null },
  actorId: string,
): Promise<SupplierFields & { id: string }> {
  if (input.id != null && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.id)) {
    throw new Error("รหัสผู้ขายไม่ถูกต้อง");
  }
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId, { editorId: actorId });
    let current: SupplierFields | undefined;
    if (input.id) {
      const existing = await client.query<SupplierFields>(
        `SELECT name, phone, email, note, tax_id AS "taxId", branch_code AS "branchCode",
                address, entity_type AS "entityType"
           FROM bms_suppliers WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
        [tenantId, input.id],
      );
      if (!existing.rowCount) throw new Error("ไม่พบผู้ขายในร้านนี้");
      current = existing.rows[0];
    }
    const fields = normalizeSupplierFields(input, current);
    const params = [tenantId, fields.name, fields.phone, fields.email, fields.note,
      fields.taxId, fields.branchCode, fields.address, fields.entityType];
    const saved = input.id
      ? await client.query<{ id: string }>(
        `UPDATE bms_suppliers SET name=$2, phone=$3, email=$4, note=$5, tax_id=$6,
                branch_code=$7, address=$8, entity_type=$9, updated_at=now()
          WHERE tenant_id=$1 AND id=$10 RETURNING id`, [...params, input.id])
      : await client.query<{ id: string }>(
        `INSERT INTO bms_suppliers
           (tenant_id,name,phone,email,note,tax_id,branch_code,address,entity_type)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`, params);
    const id = saved.rows[0]?.id;
    if (!id) throw new Error("บันทึกผู้ขายไม่สำเร็จ");
    await client.query(
      `INSERT INTO bms_audit_log(tenant_id,actor,action,target,meta)
       VALUES($1,$2,$3,$4,$5::jsonb)`,
      [tenantId, actorId, input.id ? "supplier.update" : "supplier.create", id,
        JSON.stringify({ fields: Object.keys(input).filter((key) => key !== "id") })],
    );
    await client.query("COMMIT");
    return { id, ...fields };
  } catch (error: any) {
    try { await client.query("ROLLBACK"); } catch {}
    if (error?.code === "23505") throw new Error("ชื่อผู้ขายซ้ำในร้านนี้");
    throw error;
  } finally {
    client.release();
  }
}

export async function listSuppliers(tenantId: string) {
  const res = await query(
    `SELECT id, name, phone, email, note, tax_id AS "taxId", branch_code AS "branchCode",
            address, entity_type AS "entityType", created_at
       FROM bms_suppliers WHERE tenant_id = $1 ORDER BY name`,
    [tenantId]
  );
  return res.rows;
}

export async function listSupplierProducts(
  tenantId: string,
  supplierId: string,
  search = "",
  limit = 200
): Promise<SupplierProductMapping[]> {
  const q = search.trim();
  const lim = Math.min(Math.max(Number(limit) || 200, 1), 500);
  const res = await query(
    `SELECT sp.id, sp.supplier_id, s.name AS supplier_name,
            sp.product_sku, sp.size, p.name AS product_name,
            sp.supplier_sku, sp.supplier_product_name, sp.supplier_barcode,
            sp.last_unit_cost, sp.pack_qty, sp.min_order_qty, sp.lead_time_days, sp.active
       FROM bms_supplier_products sp
       JOIN bms_suppliers s
         ON s.tenant_id = sp.tenant_id AND s.id = sp.supplier_id
       JOIN bms_products p
         ON p.tenant_id = sp.tenant_id AND p.sku = sp.product_sku
      WHERE sp.tenant_id = $1 AND sp.supplier_id = $2
        AND (
          $3 = ''
          OR sp.supplier_sku ILIKE '%' || $3 || '%'
          OR COALESCE(sp.supplier_product_name, '') ILIKE '%' || $3 || '%'
          OR COALESCE(sp.supplier_barcode, '') ILIKE '%' || $3 || '%'
          OR sp.product_sku ILIKE '%' || $3 || '%'
          OR p.name ILIKE '%' || $3 || '%'
        )
      ORDER BY sp.active DESC, p.name, sp.size
      LIMIT $4`,
    [tenantId, supplierId, q, lim]
  );
  return res.rows.map((r: any) => ({
    id: r.id,
    supplierId: r.supplier_id,
    supplierName: r.supplier_name,
    sku: r.product_sku,
    size: r.size,
    productName: r.product_name,
    supplierSku: r.supplier_sku,
    supplierProductName: r.supplier_product_name,
    supplierBarcode: r.supplier_barcode,
    lastUnitCost: r.last_unit_cost == null ? null : Number(r.last_unit_cost),
    packQty: Number(r.pack_qty),
    minOrderQty: Number(r.min_order_qty),
    leadTimeDays: r.lead_time_days == null ? null : Number(r.lead_time_days),
    active: Boolean(r.active),
  }));
}
