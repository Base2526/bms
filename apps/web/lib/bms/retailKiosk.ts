import { createHash, randomBytes } from "node:crypto";
import type { PoolClient } from "pg";
import { getClient } from "@/lib/db";
import { beginTenantTx } from "./tenant";
import { kioskTenantRead } from "./restaurantKioskTenantRead";
import { resolvePosScan, type PosSaleLine } from "./pos";
import { usableStockSql } from "./lotQuality";
import { resolveStockConsumptionInTx } from "./stockConsumption";
import { parseRetailKioskLines, retailKioskAcceptDecision, retailKioskReplayMatches,
  type RetailKioskLine, validRetailKioskKey } from "./retailKioskPolicy";

export const RETAIL_KIOSK_PENDING_CAP = 100;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
export class RetailKioskError extends Error {
  constructor(readonly code: "UNAVAILABLE" | "INVALID" | "CONFLICT" | "PAUSED", message: string) {
    super(message);
  }
}
type Scope = { kioskId: string; tenantId: string; locationId: string; storeName: string; locationName: string };
type QuotedLine = RetailKioskLine & { name: string; unitPrice: number; lineAmount: number };
type Quote = { lines: QuotedLine[]; estimateAmount: number; fingerprint: string };

/** Public locator has access to only the active row matching the digest GUC. */
export async function retailKioskScope(token: string): Promise<Scope> {
  if (!TOKEN.test(token)) throw new RetailKioskError("UNAVAILABLE", "จอนี้ไม่พร้อมใช้งาน");
  const client = await getClient();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL ROLE bms_app");
    await client.query("SELECT set_config('bms.retail_kiosk_token_hash', $1, true)", [digest(token)]);
    const rows = await client.query<{ id: string; tenant_id: string; location_id: string;
      store_name: string; location_name: string }>(
      `SELECT k.id, k.tenant_id, k.location_id, t.name AS store_name, l.name AS location_name
         FROM bms_retail_kiosks k
         JOIN bms_locations l ON l.tenant_id=k.tenant_id AND l.id=k.location_id AND l.active
         JOIN bms_tenants t ON t.id=k.tenant_id AND t.active
         JOIN bms_store_profile p ON p.tenant_id=k.tenant_id AND p.business_archetype='food_beverage'
        WHERE k.token_hash=$1 AND k.active`, [digest(token)]);
    await client.query("COMMIT");
    const row = rows.rows[0];
    if (!row) throw new RetailKioskError("UNAVAILABLE", "จอนี้ไม่พร้อมใช้งาน");
    return { kioskId: row.id, tenantId: row.tenant_id, locationId: row.location_id,
      storeName: row.store_name, locationName: row.location_name };
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    throw error;
  } finally { client.release(); }
}

async function requireBranch(client: PoolClient, tenantId: string, locationId: string, lock = false) {
  const found = await client.query(
    `SELECT 1 FROM bms_locations l JOIN bms_tenants t ON t.id=l.tenant_id AND t.active
       JOIN bms_store_profile p ON p.tenant_id=l.tenant_id AND p.business_archetype='food_beverage'
      WHERE l.tenant_id=$1 AND l.id=$2 AND l.active ${lock ? "FOR UPDATE OF l" : ""}`,
    [tenantId, locationId]);
  if (!found.rowCount) throw new RetailKioskError("UNAVAILABLE", "สาขาหรือประเภทร้านไม่พร้อมใช้งาน");
}

/** `ownOrderId`: the proposal's own PENDING bill, whose reservation is stock this quote may use. */
async function quote(client: PoolClient, scope: Pick<Scope, "tenantId" | "locationId">,
  lines: RetailKioskLine[], ownOrderId: string | null = null): Promise<Quote> {
  const skus = [...new Set(lines.map((line) => line.sku))];
  const allowed = await client.query<{ product_sku: string }>(
    `SELECT kp.product_sku FROM bms_retail_kiosk_products kp
       JOIN bms_products p ON p.tenant_id=kp.tenant_id AND p.sku=kp.product_sku AND p.active
       JOIN bms_product_sales_surfaces s ON s.tenant_id=p.tenant_id AND s.product_sku=p.sku
         AND s.surface='RETAIL_POS' AND s.enabled
      WHERE kp.tenant_id=$1 AND kp.location_id=$2 AND kp.product_sku=ANY($3::text[])`,
    [scope.tenantId, scope.locationId, skus]);
  if (allowed.rowCount !== skus.length) throw new RetailKioskError("CONFLICT", "สินค้าบางรายการไม่เปิดให้สั่งที่จอนี้");
  const quoted: QuotedLine[] = [];
  const pricingRules: Array<{ promotion: unknown; priceTiers: unknown }> = [];
  const stockNeeds = new Map<string, { sku: string; size: string; qty: number }>();
  for (const line of lines) {
    const hit = await resolvePosScan(scope.tenantId, line.sku,
      { locationId: scope.locationId, size: line.size, packCode: "BASE", surface: "RETAIL_POS", client });
    if (!hit || hit.size !== line.size || hit.packCode !== "BASE" ||
      hit.serialTracked || hit.scaleBarcode || hit.modifiers.length) {
      throw new RetailKioskError("CONFLICT", "สินค้านี้ต้องให้พนักงานเลือกหรือตรวจเพิ่มเติมที่ POS");
    }
    if (hit.promotion?.kind === "BUY_A_GET_B")
      throw new RetailKioskError("CONFLICT", "โปรโมชันของสินค้านี้ต้องให้พนักงานขายผ่าน POS โดยตรง");
    if ((hit.promotion?.kind === "N_FOR_PRICE" && hit.promotion.bundlePrice <= 0) ||
      hit.priceTiers.some((tier) => tier.unitPrice === 0 || (tier.discountPct ?? 0) >= 100))
      throw new RetailKioskError("CONFLICT", "รายการฟรีต้องให้พนักงานขายผ่าน POS โดยตรง");
    let effects: Awaited<ReturnType<typeof resolveStockConsumptionInTx>>;
    try {
      effects = await resolveStockConsumptionInTx(client, scope.tenantId,
        { sku: line.sku, size: line.size, qty: line.qty, packCode: "BASE" });
    } catch {
      throw new RetailKioskError("CONFLICT", "รายการนี้ต้องให้พนักงานตรวจสูตรหรือสต็อกที่ POS");
    }
    if (effects.lines.some((item) => item.source === "WEIGHTED"))
      throw new RetailKioskError("CONFLICT", "สินค้าชั่งน้ำหนักต้องขายผ่าน POS");
    for (const item of effects.lines) {
      const identity = `${item.sku}\u0000${item.size}`;
      const previous = stockNeeds.get(identity);
      stockNeeds.set(identity, { sku: item.sku, size: item.size,
        qty: (previous?.qty ?? 0) + item.qty });
    }
    const unitPrice = hit.packPrice;
    if (!Number.isFinite(unitPrice) || unitPrice <= 0) throw new RetailKioskError("CONFLICT", "ราคาไม่พร้อมใช้งาน");
    // Fixed key order: lines read back from JSONB arrive as {qty,sku,size}; spreading them
    // would change the fingerprint and report a price change that never happened.
    quoted.push({ sku: line.sku, size: line.size, qty: line.qty, name: hit.productName, unitPrice,
      lineAmount: Math.round(unitPrice * line.qty * 100) / 100 });
    pricingRules.push({ promotion: hit.promotion, priceTiers: hit.priceTiers });
  }
  for (const need of stockNeeds.values()) {
    const stock = await client.query<{ available: string | null }>(
      `SELECT ${usableStockSql("i")}::text AS available
         FROM (SELECT inv.tenant_id, inv.location_id, inv.product_sku, inv.size, inv.current_stock,
                      inv.reserved_stock - COALESCE((
                        SELECT SUM(own.qty) FROM bms_order_stock_lines own
                          JOIN bms_orders o ON o.tenant_id=own.tenant_id AND o.id=own.order_id
                           AND o.status='PENDING'
                         WHERE own.tenant_id=inv.tenant_id AND own.order_id=$5::uuid
                           AND own.location_id=inv.location_id AND own.product_sku=inv.product_sku
                           AND own.size=inv.size), 0) AS reserved_stock
                 FROM bms_inventory inv
                WHERE inv.tenant_id=$1 AND inv.location_id=$2 AND inv.product_sku=$3 AND inv.size=$4) i`,
      [scope.tenantId, scope.locationId, need.sku, need.size, ownOrderId]);
    if (Number(stock.rows[0]?.available ?? 0) < need.qty)
      throw new RetailKioskError("CONFLICT", "สต็อกสาขานี้ไม่พอ กรุณาให้พนักงานตรวจที่ POS");
  }
  const estimateAmount = Math.round(quoted.reduce((sum, line) => sum + line.lineAmount, 0) * 100) / 100;
  return { lines: quoted, estimateAmount,
    fingerprint: digest(JSON.stringify({ quoted, pricingRules })) };
}

export async function retailKioskMenu(token: string) {
  const scope = await retailKioskScope(token);
  return kioskTenantRead(scope.tenantId, async (client) => {
    await requireBranch(client, scope.tenantId, scope.locationId);
    const products = await client.query<{ sku: string; name: string; size: string }>(
      `SELECT DISTINCT p.sku, p.name, v.code AS size
         FROM bms_retail_kiosk_products kp
         JOIN bms_products p ON p.tenant_id=kp.tenant_id AND p.sku=kp.product_sku AND p.active
         JOIN bms_product_sales_surfaces s ON s.tenant_id=p.tenant_id AND s.product_sku=p.sku
           AND s.surface='RETAIL_POS' AND s.enabled
         JOIN bms_product_variants v ON v.tenant_id=p.tenant_id AND v.product_sku=p.sku AND v.active
        WHERE kp.tenant_id=$1 AND kp.location_id=$2 ORDER BY p.name, p.sku, v.code LIMIT 101`,
      [scope.tenantId, scope.locationId]);
    if (products.rows.length > 100)
      throw new RetailKioskError("PAUSED", "เมนูจอเกิน 100 ตัวเลือกใน pilot กรุณาให้ผู้ดูแลลดรายการ");
    const items: Array<{ sku: string; name: string; size: string; price: number }> = [];
    for (const product of products.rows) {
      try {
        const q = await quote(client, scope, [{ sku: product.sku, size: product.size, qty: 1 }]);
        items.push({ sku: product.sku, name: product.name, size: product.size, price: q.estimateAmount });
      } catch (error) { if (!(error instanceof RetailKioskError)) throw error; }
    }
    const shifts = await client.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM bms_pos_shifts
        WHERE tenant_id=$1 AND location_id=$2 AND status='OPEN'`, [scope.tenantId, scope.locationId]);
    return { storeName: scope.storeName, locationName: scope.locationName,
      mode: "TAKEAWAY" as const, readiness: Number(shifts.rows[0]?.n ?? 0) > 0 ? "READY" : "PAUSED", items };
  });
}

export async function submitRetailKiosk(input: { token: string; idempotencyKey: unknown; items: unknown }) {
  const scope = await retailKioskScope(input.token);
  const items = parseRetailKioskLines(input.items);
  if (!items || !validRetailKioskKey(input.idempotencyKey)) throw new RetailKioskError("INVALID", "รายการหรือรหัสส่งคำขอไม่ถูกต้อง");
  const client = await getClient();
  try {
    await beginTenantTx(client, scope.tenantId);
    await requireBranch(client, scope.tenantId, scope.locationId, true);
    const kiosk = await client.query(
      `SELECT 1 FROM bms_retail_kiosks WHERE tenant_id=$1 AND location_id=$2 AND id=$3 AND active FOR UPDATE`,
      [scope.tenantId, scope.locationId, scope.kioskId]);
    if (!kiosk.rowCount) throw new RetailKioskError("UNAVAILABLE", "จอนี้ถูกปิดแล้ว");
    const prior = await client.query<{ id: string; status: string; items: RetailKioskLine[] }>(
      `SELECT id, status, items FROM bms_retail_kiosk_submissions
        WHERE tenant_id=$1 AND kiosk_id=$2 AND idempotency_key=$3 FOR UPDATE`,
      [scope.tenantId, scope.kioskId, input.idempotencyKey]);
    if (prior.rows[0]) {
      if (!retailKioskReplayMatches(prior.rows[0].items, items))
        throw new RetailKioskError("CONFLICT", "รหัสส่งคำขอนี้ใช้กับรายการอื่นแล้ว");
      await client.query("COMMIT");
      return { submissionId: prior.rows[0].id, requestCode: prior.rows[0].id.slice(0, 8).toUpperCase(),
        status: prior.rows[0].status, replayed: true };
    }
    const shifts = await client.query(`SELECT 1 FROM bms_pos_shifts
      WHERE tenant_id=$1 AND location_id=$2 AND status='OPEN' LIMIT 1`, [scope.tenantId, scope.locationId]);
    if (!shifts.rowCount) throw new RetailKioskError("PAUSED", "สาขานี้ยังไม่เปิดรับคำขอ กรุณาติดต่อพนักงาน");
    // Bounded like the restaurant kiosk: the kiosk row lock above serializes this count.
    const pending = await client.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM bms_retail_kiosk_submissions
        WHERE tenant_id=$1 AND kiosk_id=$2 AND status='PENDING'
          AND submitted_at > now() - interval '30 minutes'`, [scope.tenantId, scope.kioskId]);
    if (Number(pending.rows[0]?.n ?? 0) >= RETAIL_KIOSK_PENDING_CAP)
      throw new RetailKioskError("PAUSED", "มีคำขอรอตรวจมากเกินไป กรุณาติดต่อพนักงาน");
    const current = await quote(client, scope, items);
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO bms_retail_kiosk_submissions
         (tenant_id, location_id, kiosk_id, idempotency_key, items, estimate_amount, quote_fingerprint)
       VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7) RETURNING id`,
      [scope.tenantId, scope.locationId, scope.kioskId, input.idempotencyKey,
        JSON.stringify(items), current.estimateAmount, current.fingerprint]);
    await client.query("COMMIT");
    return { submissionId: inserted.rows[0].id,
      requestCode: inserted.rows[0].id.slice(0, 8).toUpperCase(), status: "PENDING" as const,
      estimateAmount: current.estimateAmount, replayed: false };
  } catch (error) { try { await client.query("ROLLBACK"); } catch {} throw error; }
  finally { client.release(); }
}

export async function retailKioskStatus(token: string, submissionId: string, key: string) {
  const scope = await retailKioskScope(token);
  if (!UUID.test(submissionId) || !validRetailKioskKey(key)) throw new RetailKioskError("INVALID", "คำขอไม่ถูกต้อง");
  return kioskTenantRead(scope.tenantId, async (client) => {
    // Same bounded guest read as the restaurant kiosk: 24 hours, and expiry on the DB clock.
    const rows = await client.query<{ status: string; rejection_reason: string | null; expired: boolean }>(
      `SELECT status, rejection_reason, submitted_at <= now() - interval '30 minutes' AS expired
         FROM bms_retail_kiosk_submissions
        WHERE tenant_id=$1 AND location_id=$2 AND kiosk_id=$3 AND id=$4 AND idempotency_key=$5
          AND submitted_at > now() - interval '24 hours'`,
      [scope.tenantId, scope.locationId, scope.kioskId, submissionId, key]);
    const row = rows.rows[0];
    if (!row) throw new RetailKioskError("UNAVAILABLE", "ไม่พบคำขอนี้");
    const status = row.status === "PENDING" && row.expired ? "EXPIRED" : row.status;
    return { submissionId, requestCode: submissionId.slice(0, 8).toUpperCase(), status,
      rejectionReason: status === "REJECTED" ? row.rejection_reason : null };
  });
}

export async function issueRetailKiosk(input: { tenantId: string; locationId: string; actorUserId: string;
  action: "issue" | "rotate" | "disable" }) {
  const client = await getClient();
  const token = randomBytes(32).toString("base64url");
  try {
    await beginTenantTx(client, input.tenantId, { editorId: input.actorUserId });
    await requireBranch(client, input.tenantId, input.locationId, true);
    const existing = await client.query<{ id: string }>(
      `SELECT id FROM bms_retail_kiosks WHERE tenant_id=$1 AND location_id=$2 AND active FOR UPDATE`,
      [input.tenantId, input.locationId]);
    if (input.action === "issue" && existing.rowCount) throw new RetailKioskError("CONFLICT", "สาขานี้มี URL ที่เปิดอยู่แล้ว");
    if (input.action !== "issue" && !existing.rowCount) throw new RetailKioskError("CONFLICT", "สาขานี้ยังไม่มี URL");
    if (existing.rowCount) {
      await client.query(`UPDATE bms_retail_kiosks SET active=FALSE, revoked_at=now()
        WHERE tenant_id=$1 AND id=$2`, [input.tenantId, existing.rows[0].id]);
      await client.query(`UPDATE bms_retail_kiosk_submissions SET status='EXPIRED', updated_at=now()
        WHERE tenant_id=$1 AND location_id=$2 AND kiosk_id=$3 AND status='PENDING'`,
        [input.tenantId, input.locationId, existing.rows[0].id]);
    }
    let urlToken: string | null = null;
    if (input.action !== "disable") {
      await client.query(`INSERT INTO bms_retail_kiosks(tenant_id, location_id, token_hash, created_by)
        VALUES ($1,$2,$3,$4)`, [input.tenantId, input.locationId, digest(token), input.actorUserId]);
      urlToken = token;
    }
    await client.query(`INSERT INTO bms_audit_log(tenant_id,actor,action,target,meta)
      VALUES ($1,$2,$3,$4,$5::jsonb)`, [input.tenantId, input.actorUserId,
        `retail.kiosk.${input.action}`, input.locationId, JSON.stringify({ locationId: input.locationId })]);
    await client.query("COMMIT");
    return { token: urlToken };
  } catch (error) { try { await client.query("ROLLBACK"); } catch {} throw error; }
  finally { client.release(); }
}

export async function setRetailKioskProduct(input: { tenantId: string; locationId: string;
  actorUserId: string; sku: string; enabled: boolean }) {
  if (!/^[A-Za-z0-9._-]{1,100}$/.test(input.sku)) throw new RetailKioskError("INVALID", "SKU ไม่ถูกต้อง");
  const client = await getClient();
  try {
    await beginTenantTx(client, input.tenantId, { editorId: input.actorUserId });
    await requireBranch(client, input.tenantId, input.locationId, true);
    if (input.enabled) {
      const count = await client.query<{ n: string }>(`SELECT count(*)::text AS n
        FROM bms_retail_kiosk_products WHERE tenant_id=$1 AND location_id=$2`,
      [input.tenantId, input.locationId]);
      if (Number(count.rows[0]?.n ?? 0) >= 100)
        throw new RetailKioskError("CONFLICT", "pilot เปิดสินค้าได้สูงสุด 100 SKU ต่อสาขา");
      const product = await client.query(`SELECT 1 FROM bms_products p
        JOIN bms_product_sales_surfaces s ON s.tenant_id=p.tenant_id AND s.product_sku=p.sku
          AND s.surface='RETAIL_POS' AND s.enabled
        WHERE p.tenant_id=$1 AND p.sku=$2 AND p.active`, [input.tenantId, input.sku]);
      if (!product.rowCount) throw new RetailKioskError("CONFLICT", "สินค้านี้ไม่ได้เปิดขายใน POS ค้าปลีก");
      await client.query(`INSERT INTO bms_retail_kiosk_products(tenant_id,location_id,product_sku)
        VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [input.tenantId, input.locationId, input.sku]);
    } else {
      await client.query(`DELETE FROM bms_retail_kiosk_products
        WHERE tenant_id=$1 AND location_id=$2 AND product_sku=$3`, [input.tenantId, input.locationId, input.sku]);
    }
    await client.query(`INSERT INTO bms_audit_log(tenant_id,actor,action,target,meta)
      VALUES ($1,$2,'retail.kiosk.product.set',$3,$4::jsonb)`, [input.tenantId, input.actorUserId,
        input.sku, JSON.stringify({ locationId: input.locationId, enabled: input.enabled })]);
    await client.query("COMMIT");
  } catch (error) { try { await client.query("ROLLBACK"); } catch {} throw error; }
  finally { client.release(); }
}

export async function retailKioskAdminState(tenantId: string, locationId: string) {
  return kioskTenantRead(tenantId, async (client) => {
    await requireBranch(client, tenantId, locationId);
    const [kiosk, products] = await Promise.all([
      client.query<{ active: boolean; pending: string }>(`SELECT EXISTS(SELECT 1 FROM bms_retail_kiosks
        WHERE tenant_id=$1 AND location_id=$2 AND active) AS active,
        (SELECT count(*)::text FROM bms_retail_kiosk_submissions WHERE tenant_id=$1 AND location_id=$2
          AND status='PENDING' AND submitted_at>now()-interval '30 minutes') AS pending`, [tenantId, locationId]),
      client.query<{ product_sku: string }>(`SELECT product_sku FROM bms_retail_kiosk_products
        WHERE tenant_id=$1 AND location_id=$2 ORDER BY product_sku LIMIT 200`, [tenantId, locationId]),
    ]);
    return { active: kiosk.rows[0]?.active ?? false, pendingCount: Number(kiosk.rows[0]?.pending ?? 0),
      productSkus: products.rows.map((row) => row.product_sku) };
  });
}

export async function listRetailKioskSubmissions(tenantId: string, locationId: string, code?: string) {
  const search = code?.trim().toLowerCase() || null;
  if (search && !/^[0-9a-f]{1,8}$/.test(search)) throw new RetailKioskError("INVALID", "รหัสคำขอไม่ถูกต้อง");
  return kioskTenantRead(tenantId, async (client) => {
    await requireBranch(client, tenantId, locationId);
    // Open work (PENDING/ACCEPTED) is listed first so newer sold rows never push it out of view.
    const rows = await client.query<{ id: string; status: string; items: RetailKioskLine[];
      estimate_amount: string; accepted_amount: string | null; submitted_at: string;
      rejection_reason: string | null; order_id: string | null; expired: boolean }>(
      `SELECT id,status,items,estimate_amount,accepted_amount,submitted_at,rejection_reason,order_id,
              submitted_at <= now() - interval '30 minutes' AS expired
         FROM bms_retail_kiosk_submissions WHERE tenant_id=$1 AND location_id=$2
          AND ($3::text IS NULL OR left(id::text, length($3))=$3)
        ORDER BY (status IN ('PENDING','ACCEPTED')) DESC, submitted_at DESC LIMIT 50`,
      [tenantId, locationId, search]);
    return rows.rows.map((row) => ({ id: row.id, requestCode: row.id.slice(0, 8).toUpperCase(),
      status: row.status === "PENDING" && row.expired ? "EXPIRED" : row.status,
      items: row.items, estimateAmount: Number(row.estimate_amount),
      acceptedAmount: row.accepted_amount == null ? null : Number(row.accepted_amount),
      submittedAt: row.submitted_at, rejectionReason: row.rejection_reason, orderId: row.order_id }));
  });
}

export async function reviewRetailKiosk(input: { tenantId: string; locationId: string;
  submissionId: string; actorUserId: string; action: "accept" | "reject";
  reason?: string; confirmedFingerprint?: string }) {
  if (!UUID.test(input.submissionId)) throw new RetailKioskError("INVALID", "คำขอไม่ถูกต้อง");
  if (input.action === "reject" && (!input.reason?.trim() || input.reason.trim().length > 300))
    throw new RetailKioskError("INVALID", "ต้องระบุเหตุผล 1–300 ตัวอักษร");
  const client = await getClient();
  try {
    await beginTenantTx(client, input.tenantId, { editorId: input.actorUserId });
    await requireBranch(client, input.tenantId, input.locationId, true);
    const rows = await client.query<{ status: string; items: RetailKioskLine[]; estimate_amount: string;
      quote_fingerprint: string; expired: boolean }>(
      `SELECT status,items,estimate_amount,quote_fingerprint,
              submitted_at <= now() - interval '30 minutes' AS expired
        FROM bms_retail_kiosk_submissions WHERE tenant_id=$1 AND location_id=$2 AND id=$3 FOR UPDATE`,
      [input.tenantId, input.locationId, input.submissionId]);
    const row = rows.rows[0];
    if (!row) throw new RetailKioskError("UNAVAILABLE", "ไม่พบคำขอนี้ในสาขา");
    const expired = row.expired;
    if (expired && row.status === "PENDING") {
      await client.query(`UPDATE bms_retail_kiosk_submissions SET status='EXPIRED',updated_at=now()
        WHERE tenant_id=$1 AND id=$2`, [input.tenantId, input.submissionId]);
      await client.query(`INSERT INTO bms_audit_log(tenant_id,actor,action,target,meta)
        VALUES ($1,$2,'retail.kiosk.expire',$3,$4::jsonb)`, [input.tenantId, input.actorUserId,
          input.submissionId, JSON.stringify({ locationId: input.locationId, attempted: input.action })]);
      await client.query("COMMIT");
      return { status: "EXPIRED" as const };
    }
    if (row.status !== "PENDING") throw new RetailKioskError("CONFLICT", "คำขอนี้ถูกตรวจแล้ว");
    if (input.action === "reject") {
      await client.query(`UPDATE bms_retail_kiosk_submissions SET status='REJECTED',
        rejection_reason=$3,reviewed_by=$4,reviewed_at=now(),updated_at=now()
        WHERE tenant_id=$1 AND id=$2`, [input.tenantId, input.submissionId, input.reason!.trim(), input.actorUserId]);
      await client.query(`INSERT INTO bms_audit_log(tenant_id,actor,action,target,meta)
        VALUES ($1,$2,'retail.kiosk.reject',$3,$4::jsonb)`, [input.tenantId, input.actorUserId,
          input.submissionId, JSON.stringify({ locationId: input.locationId })]);
      await client.query("COMMIT");
      return { status: "REJECTED" as const };
    }
    const current = await quote(client, input, row.items);
    const decision = retailKioskAcceptDecision({ status: row.status, expired,
      quoteChanged: current.fingerprint !== row.quote_fingerprint,
      currentFingerprint: current.fingerprint, confirmedFingerprint: input.confirmedFingerprint });
    if (decision === "PRICE_CONFIRMATION_REQUIRED") {
      await client.query("ROLLBACK");
      return { status: decision, previousAmount: Number(row.estimate_amount),
        currentAmount: current.estimateAmount, lines: current.lines,
        quoteFingerprint: current.fingerprint };
    }
    await client.query(`UPDATE bms_retail_kiosk_submissions SET status='ACCEPTED',
      accepted_amount=$3,accepted_fingerprint=$4,reviewed_by=$5,reviewed_at=now(),updated_at=now()
      WHERE tenant_id=$1 AND id=$2`, [input.tenantId, input.submissionId,
        current.estimateAmount, current.fingerprint, input.actorUserId]);
    await client.query(`INSERT INTO bms_audit_log(tenant_id,actor,action,target,meta)
      VALUES ($1,$2,'retail.kiosk.accept',$3,$4::jsonb)`, [input.tenantId, input.actorUserId,
        input.submissionId, JSON.stringify({ locationId: input.locationId,
          quoteChanged: current.fingerprint !== row.quote_fingerprint })]);
    await client.query("COMMIT");
    return { status: "ACCEPTED" as const, amount: current.estimateAmount, lines: current.lines };
  } catch (error) { try { await client.query("ROLLBACK"); } catch {} throw error; }
  finally { client.release(); }
}

export async function acceptedRetailKioskSale(tenantId: string, locationId: string, submissionId: string,
  deviceId: string, shiftId: string) {
  if (!UUID.test(submissionId)) throw new RetailKioskError("INVALID", "คำขอไม่ถูกต้อง");
  return kioskTenantRead(tenantId, async (client) => {
    await requireBranch(client, tenantId, locationId);
    const rows = await client.query<{ status: string; items: RetailKioskLine[];
      accepted_amount: string | null; accepted_fingerprint: string | null;
      order_id: string | null }>(`SELECT status,items,accepted_amount,accepted_fingerprint,order_id
      FROM bms_retail_kiosk_submissions WHERE tenant_id=$1 AND location_id=$2 AND id=$3`,
      [tenantId, locationId, submissionId]);
    const row = rows.rows[0];
    if (!row || !["ACCEPTED", "SOLD"].includes(row.status))
      throw new RetailKioskError("CONFLICT", "คำขอนี้ยังไม่พร้อมขาย");
    if (row.status === "SOLD") return { status: "SOLD" as const, orderId: row.order_id };
    const pendingOrder = await client.query<{ id: string; pos_device_id: string; pos_shift_id: string; status: string }>(
      `SELECT id,pos_device_id,pos_shift_id,status FROM bms_orders
        WHERE tenant_id=$1 AND idempotency_key=$2 AND channel='pos' LIMIT 1`,
      [tenantId, `retail-kiosk:${submissionId}`]);
    if (pendingOrder.rows[0] && (pendingOrder.rows[0].pos_device_id !== deviceId ||
      pendingOrder.rows[0].pos_shift_id !== shiftId))
      throw new RetailKioskError("CONFLICT", "คำขอนี้มีบิลค้างบนเครื่องหรือกะอื่น ให้พนักงานตรวจบิลก่อนขายต่อ");
    if (pendingOrder.rows[0] && pendingOrder.rows[0].status !== "PENDING")
      throw new RetailKioskError("CONFLICT", "คีย์คำขอนี้ถูกใช้กับบิลสถานะอื่น ให้พนักงานตรวจบิลก่อนขายต่อ");
    const current = await quote(client, { tenantId, locationId }, row.items, pendingOrder.rows[0]?.id ?? null);
    if (pendingOrder.rows[0]?.status === "PENDING" &&
      current.fingerprint !== row.accepted_fingerprint) {
      throw new RetailKioskError("CONFLICT",
        "ราคาหรือสินค้าเปลี่ยนหลังสร้างบิล PENDING ให้พนักงานตรวจและยกเลิกบิลค้างใน POS ก่อนดำเนินการต่อ");
    }
    const lines: PosSaleLine[] = current.lines.map((line) => ({
      sku: line.sku, size: line.size, packQty: line.qty, packCode: "BASE" }));
    return { status: "ACCEPTED" as const, lines, acceptedAmount: Number(row.accepted_amount),
      quoteChanged: current.fingerprint !== row.accepted_fingerprint, currentAmount: current.estimateAmount,
      currentLines: current.lines, quoteFingerprint: current.fingerprint, orderId: row.order_id };
  });
}

async function lockedAcceptedProposal(client: PoolClient, tenantId: string, locationId: string,
  submissionId: string) {
  const rows = await client.query<{ status: string; items: RetailKioskLine[];
    accepted_amount: string | null; accepted_fingerprint: string | null }>(
    `SELECT status,items,accepted_amount,accepted_fingerprint FROM bms_retail_kiosk_submissions
      WHERE tenant_id=$1 AND location_id=$2 AND id=$3 FOR UPDATE`, [tenantId, locationId, submissionId]);
  const row = rows.rows[0];
  if (!row) throw new RetailKioskError("UNAVAILABLE", "ไม่พบคำขอนี้ในสาขา");
  if (row.status !== "ACCEPTED") throw new RetailKioskError("CONFLICT", "คำขอนี้ไม่อยู่สถานะรอขายแล้ว");
  const order = await client.query<{ status: string }>(
    `SELECT status FROM bms_orders WHERE tenant_id=$1 AND idempotency_key=$2 AND channel='pos'
      AND status <> 'CANCELLED' LIMIT 1`, [tenantId, `retail-kiosk:${submissionId}`]);
  return { row, openOrderStatus: order.rows[0]?.status ?? null };
}

/**
 * Records the cashier's confirmation of a changed quote at the sale step, before POS builds its
 * PENDING bill from that quote. Without this, a corrected cash tender on the same key would be
 * compared with the older accepted fingerprint and the proposal could never be sold.
 * Call only inside withRetailKioskSaleLock().
 */
export async function confirmRetailKioskSaleQuote(input: { tenantId: string; locationId: string;
  submissionId: string; actorUserId: string; confirmedFingerprint: string }) {
  if (!UUID.test(input.submissionId)) throw new RetailKioskError("INVALID", "คำขอไม่ถูกต้อง");
  const client = await getClient();
  try {
    await beginTenantTx(client, input.tenantId, { editorId: input.actorUserId });
    await requireBranch(client, input.tenantId, input.locationId);
    const { row, openOrderStatus } = await lockedAcceptedProposal(client, input.tenantId,
      input.locationId, input.submissionId);
    if (openOrderStatus) throw new RetailKioskError("CONFLICT",
      "คำขอนี้มีบิลค้างอยู่แล้ว ให้พนักงานตรวจบิลก่อนยืนยันราคาใหม่");
    const current = await quote(client, input, row.items);
    if (current.fingerprint !== input.confirmedFingerprint) {
      await client.query("ROLLBACK");
      return { status: "PRICE_CONFIRMATION_REQUIRED" as const,
        previousAmount: Number(row.accepted_amount), currentAmount: current.estimateAmount,
        lines: current.lines, quoteFingerprint: current.fingerprint };
    }
    await client.query(`UPDATE bms_retail_kiosk_submissions SET accepted_amount=$3,accepted_fingerprint=$4,
      updated_at=now() WHERE tenant_id=$1 AND id=$2`,
      [input.tenantId, input.submissionId, current.estimateAmount, current.fingerprint]);
    await client.query(`INSERT INTO bms_audit_log(tenant_id,actor,action,target,meta)
      VALUES ($1,$2,'retail.kiosk.sale_quote_confirmed',$3,$4::jsonb)`, [input.tenantId,
        input.actorUserId, input.submissionId, JSON.stringify({ locationId: input.locationId,
          previousAmount: Number(row.accepted_amount), currentAmount: current.estimateAmount })]);
    await client.query("COMMIT");
    return { status: "CONFIRMED" as const, amount: current.estimateAmount };
  } catch (error) { try { await client.query("ROLLBACK"); } catch {} throw error; }
  finally { client.release(); }
}

/**
 * Gives an ACCEPTED proposal a terminal, non-sale outcome (guest walked away, item unavailable,
 * pending bill cancelled). A live POS bill on the proposal key must be cancelled in POS first.
 * The acceptance amount and fingerprint stay in the audit row. Call inside withRetailKioskSaleLock().
 */
export async function cancelAcceptedRetailKiosk(input: { tenantId: string; locationId: string;
  submissionId: string; actorUserId: string; reason: string }) {
  if (!UUID.test(input.submissionId)) throw new RetailKioskError("INVALID", "คำขอไม่ถูกต้อง");
  const reason = input.reason.trim();
  if (!reason || reason.length > 300) throw new RetailKioskError("INVALID", "ต้องระบุเหตุผล 1–300 ตัวอักษร");
  const client = await getClient();
  try {
    await beginTenantTx(client, input.tenantId, { editorId: input.actorUserId });
    await requireBranch(client, input.tenantId, input.locationId);
    const { row, openOrderStatus } = await lockedAcceptedProposal(client, input.tenantId,
      input.locationId, input.submissionId);
    if (openOrderStatus) throw new RetailKioskError("CONFLICT",
      "คำขอนี้มีบิลในระบบ POS อยู่ ให้ยกเลิกบิลค้างใน POS ก่อนยกเลิกคำขอ");
    await client.query(`UPDATE bms_retail_kiosk_submissions SET status='REJECTED',rejection_reason=$3,
      accepted_amount=NULL,accepted_fingerprint=NULL,reviewed_by=$4,reviewed_at=now(),updated_at=now()
      WHERE tenant_id=$1 AND id=$2`, [input.tenantId, input.submissionId, reason, input.actorUserId]);
    await client.query(`INSERT INTO bms_audit_log(tenant_id,actor,action,target,meta)
      VALUES ($1,$2,'retail.kiosk.cancel_accepted',$3,$4::jsonb)`, [input.tenantId, input.actorUserId,
        input.submissionId, JSON.stringify({ locationId: input.locationId,
          acceptedAmount: Number(row.accepted_amount), acceptedFingerprint: row.accepted_fingerprint })]);
    await client.query("COMMIT");
    return { status: "REJECTED" as const };
  } catch (error) { try { await client.query("ROLLBACK"); } catch {} throw error; }
  finally { client.release(); }
}

/** A session lock spans POS's order creation and settlement transactions. A retry on another
 * device or shift must wait until the first result is visible before creating another order. */
export async function withRetailKioskSaleLock<T>(tenantId: string, submissionId: string,
  work: () => Promise<T>): Promise<T> {
  if (!UUID.test(submissionId)) throw new RetailKioskError("INVALID", "คำขอไม่ถูกต้อง");
  const client = await getClient();
  let locked = false;
  try {
    const lock = await client.query<{ acquired: boolean }>(
      "SELECT pg_try_advisory_lock(hashtext($1), hashtext($2)) AS acquired",
      [tenantId, submissionId]);
    locked = lock.rows[0]?.acquired === true;
    if (!locked) throw new RetailKioskError("CONFLICT", "กำลังขายคำขอนี้อยู่ กรุณารอตรวจสถานะแล้วลองอีกครั้ง");
    return await work();
  } finally {
    if (locked) await client.query("SELECT pg_advisory_unlock(hashtext($1), hashtext($2))",
      [tenantId, submissionId]).finally(() => client.release());
    else client.release();
  }
}
