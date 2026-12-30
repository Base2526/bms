import { branchPrice } from "./branchPrices";
// =============================================================
// BMS Product Packs — หน่วยขาย (7.86 + 7.93)
// -------------------------------------------------------------
// "หน่วยขาย" = สิ่งที่ลูกค้าซื้อจริงและมีบาร์โค้ดของตัวเอง
// ยาตัวเดียวกันอาจมี 2 หน่วยขาย: แผง 10 เม็ด กับ กล่อง 100 เม็ด
// คนละบาร์โค้ด คนละราคา — ตามที่ร้านค้าปลีกทำกันจริง
//
// สต็อกยังนับเป็น "หน่วยฐาน" หน่วยเดียวเสมอ (base_qty = 1)
// ขายเป็นกล่อง = ตัดสต็อก base_qty หน่วย ไม่ใช่แยกกองสต็อก
// =============================================================

import { beginTenantTx } from "./tenant";
import { insertAuditInTx, type AuditActorInput } from "./audit";
import { getClient, query } from "@/lib/db";
import type { PoolClient, QueryResult, QueryResultRow } from "pg";

type VariantPriceClient = {
  query<T extends QueryResultRow = QueryResultRow>(text: string, params?: any[]): Promise<QueryResult<T>>;
};

export type ProductPack = {
  id: string;
  productSku: string;
  size: string | null;
  packCode: string;
  unitName: string;
  unitCode: string | null;
  baseQty: number;
  barcode: string | null;
  /** null = คิดจากราคาสินค้า × baseQty (ไม่มีส่วนลดยกกล่อง) */
  price: number | null;
  isBase: boolean;
  active: boolean;
};

function mapPack(r: any): ProductPack {
  return {
    id: r.id,
    productSku: r.product_sku,
    size: r.size ?? null,
    packCode: r.pack_code,
    unitName: r.unit_name,
    unitCode: r.unit_code ?? null,
    baseQty: Number(r.base_qty),
    barcode: r.barcode ?? null,
    price: r.price == null ? null : Number(r.price),
    isBase: Boolean(r.is_base),
    active: Boolean(r.active),
  };
}

/**
 * A size the shop switched off keeps its stock rows, so readers that start from bms_inventory must
 * leave it out. A size with no catalog row at all (older products) still counts as on.
 */
export const variantSwitchedOffSql = (tenant: string, sku: string, size: string) => `EXISTS (
  SELECT 1 FROM bms_product_variants switched_off
   WHERE switched_off.tenant_id = ${tenant} AND switched_off.product_sku = ${sku}
     AND switched_off.code = ${size} AND NOT switched_off.active)`;

export async function isVariantSwitchedOffInTx(client: VariantPriceClient, tenantId: string, sku: string, size: string): Promise<boolean> {
  const res = await client.query<{ off: boolean }>(`SELECT ${variantSwitchedOffSql("$1", "$2", "$3")} AS off`, [tenantId, sku, size]);
  return res.rows[0]?.off === true;
}

/**
 * True when 0 baht means "nobody set a price". A price of 0 the shop chose, including a branch
 * price of 0, is a real price.
 */
export async function isSellingPriceMissingInTx(
  client: VariantPriceClient, tenantId: string, sku: string, size: string, locationId?: string | null
): Promise<boolean> {
  if (await branchPrice(client, tenantId, locationId, sku, size) != null) return false;
  const res = await client.query<{ missing: boolean }>(
    `SELECT (p.selling_price_unset AND p.price = 0 AND NOT EXISTS (
              SELECT 1 FROM bms_product_packs k WHERE k.tenant_id = p.tenant_id AND k.product_sku = p.sku
                 AND (k.size = $3 OR k.size IS NULL) AND k.is_base AND k.active AND k.price IS NOT NULL))
            OR ${variantSwitchedOffSql("p.tenant_id", "p.sku", "$3")} AS missing
       FROM bms_products p WHERE p.tenant_id = $1 AND p.sku = $2`,
    [tenantId, sku, size]
  );
  return res.rows[0]?.missing === true;
}

/** A unit edit must not leave a product that is on sale without a price. Other gaps are not this edit's. */
async function assertStillPricedInTx(client: PoolClient, tenantId: string, sku: string) {
  const product = await client.query<{ active: boolean }>(
    `SELECT active FROM bms_products WHERE tenant_id = $1 AND sku = $2`, [tenantId, sku]);
  if (!product.rows[0]?.active) return;
  const { getProductReadinessInTx } = await import("./productConfiguration");
  const blockers = (await getProductReadinessInTx(client, tenantId, sku)).blockers
    .filter((issue) => issue.code === "SELLING_PRICE_REQUIRED" || issue.code === "VARIANT_PRICE_REQUIRED");
  if (blockers.length) throw new Error(blockers.map((issue) => issue.message).join("; "));
}

/** Source of truth: sized BASE price -> shared BASE price -> product price. */
export async function getVariantBasePriceInTx(
  client: VariantPriceClient,
  tenantId: string,
  productSku: string,
  size: string,
  locationId?: string | null,
  /** Planning only: also answer for a draft. Selling paths must leave this off. */
  includeDraft = false
): Promise<number | null> {
  const override = await branchPrice(client, tenantId, locationId, productSku, size);
  if (override != null) return override;
  const res = await client.query<{ price: string }>(
    `SELECT COALESCE(sized.price, shared.price, p.price)::text AS price
       FROM bms_products p
       LEFT JOIN bms_product_packs sized
         ON sized.tenant_id = p.tenant_id
        AND sized.product_sku = p.sku
        AND sized.size = $3
        AND sized.is_base AND sized.active
       LEFT JOIN bms_product_packs shared
         ON shared.tenant_id = p.tenant_id
        AND shared.product_sku = p.sku
        AND shared.size IS NULL
        AND shared.is_base AND shared.active
      WHERE p.tenant_id = $1 AND p.sku = $2 AND (p.active OR $4::boolean)
      LIMIT 1`,
    [tenantId, productSku, size, includeDraft]
  );
  return res.rows[0] ? Number(res.rows[0].price) : null;
}

export async function getVariantBasePrice(
  tenantId: string,
  productSku: string,
  size: string,
  locationId?: string | null,
  includeDraft = false
): Promise<number | null> {
  return getVariantBasePriceInTx({ query }, tenantId, productSku, size, locationId, includeDraft);
}

/**
 * The same price rule for many variants in one read. A menu of 500 dishes otherwise needs
 * thousands of queries. Must answer exactly like getVariantBasePrice().
 */
export async function listVariantBasePrices(
  tenantId: string, items: Array<{ sku: string; size: string }>, locationId: string
): Promise<Map<string, number>> {
  if (!items.length) return new Map();
  // 10.116 can be missing on a database the web was deployed to first, as in branchPrice().
  const windows = (await query<{ present: boolean }>(
    "SELECT to_regclass('bms_branch_price_windows') IS NOT NULL AS present")).rows[0]?.present === true;
  const res = await query<{ sku: string; size: string; price: string }>(
    `SELECT w.sku, w.size, COALESCE(branch.price, sized.price, shared.price, p.price)::text AS price
       FROM (SELECT DISTINCT sku, size FROM unnest($3::text[], $4::text[]) AS x(sku, size)) w
       JOIN bms_products p ON p.tenant_id = $1 AND p.sku = w.sku AND p.active
       LEFT JOIN bms_product_packs sized ON sized.tenant_id = p.tenant_id AND sized.product_sku = p.sku
        AND sized.size = w.size AND sized.is_base AND sized.active
       LEFT JOIN bms_product_packs shared ON shared.tenant_id = p.tenant_id AND shared.product_sku = p.sku
        AND shared.size IS NULL AND shared.is_base AND shared.active
       LEFT JOIN LATERAL (
         SELECT bp.price FROM (
           SELECT price, 1 AS priority FROM bms_branch_prices
            WHERE tenant_id = $1 AND location_id = $2 AND product_sku = w.sku AND size = w.size AND pack_code = 'BASE'
           ${windows ? `UNION ALL
           SELECT price, 0 FROM bms_branch_price_windows
            WHERE tenant_id = $1 AND location_id = $2 AND product_sku = w.sku AND size = w.size AND pack_code = 'BASE'
              AND cancelled_at IS NULL AND starts_at <= transaction_timestamp()
              AND (ends_at IS NULL OR ends_at > transaction_timestamp())` : ""}
         ) bp
          WHERE EXISTS (SELECT 1 FROM bms_product_variants v WHERE v.tenant_id = $1 AND v.product_sku = w.sku AND v.code = w.size AND v.active)
             OR EXISTS (SELECT 1 FROM bms_product_packs k WHERE k.tenant_id = $1 AND k.product_sku = w.sku
                  AND (k.size = w.size OR k.size IS NULL) AND upper(k.pack_code) = 'BASE' AND k.active)
          ORDER BY bp.priority LIMIT 1
       ) branch ON TRUE`,
    [tenantId, locationId, items.map((item) => item.sku), items.map((item) => item.size)]
  );
  return new Map(res.rows.map((row) => [JSON.stringify([row.sku, row.size]), Number(row.price)]));
}

export async function listProductPacks(tenantId: string, productSku: string): Promise<ProductPack[]> {
  const res = await query(
    `SELECT * FROM bms_product_packs
      WHERE tenant_id = $1 AND product_sku = $2
      ORDER BY size NULLS FIRST, base_qty, pack_code`,
    [tenantId, productSku]
  );
  return res.rows.map(mapPack);
}

/**
 * หา pack ที่ขายได้จริงจาก packCode ที่ผู้เรียกอ้างมา (ใช้โดย create_order tool)
 *
 * ทำไมต้องมีตัวนี้แยกจาก listProductPacks: AI ส่งได้แค่ "ชื่อหน่วย" (packCode)
 * เท่านั้น **ห้ามส่ง baseQty หรือราคา** — ทั้งสองอย่างเป็นข้อเท็จจริงของร้านที่ต้อง
 * อ่านจากฐาน ไม่ใช่สิ่งที่โมเดลอนุมานได้ ถ้าปล่อยให้ส่งราคามา เท่ากับ AI ตั้งราคาขาย
 *
 * pack ที่ size เป็น null ใช้ได้กับทุกไซซ์ของสินค้านั้น (ตามที่ 7.86 ออกแบบไว้)
 */
export async function resolveSellablePack(
  tenantId: string,
  productSku: string,
  size: string | null,
  packCode: string
): Promise<ProductPack | null> {
  const code = String(packCode || "").trim();
  if (!code) return null;
  const res = await query(
    `SELECT * FROM bms_product_packs
      WHERE tenant_id = $1
        AND product_sku = $2
        AND upper(pack_code) = upper($3)
        AND active
        AND (size IS NULL OR size = $4)
      ORDER BY size NULLS LAST
      LIMIT 1`,
    [tenantId, productSku, code, size]
  );
  return res.rows[0] ? mapPack(res.rows[0]) : null;
}

/**
 * หน่วยขายที่ "ไม่ใช่หน่วยฐาน" ของสินค้า+ไซซ์นี้ — ใช้บอกโมเดลว่าสินค้านี้ขายยกแผง
 * ยกกล่องได้ด้วย ไม่ใช่แค่ทีละเม็ด
 *
 * ตัดหน่วยฐานออกเพราะการไม่ส่ง packCode หมายถึงหน่วยฐานอยู่แล้ว ส่งมาด้วยจะเปลือง
 * โทเคนใน tool result ทุกครั้งที่เช็กสต็อก โดยไม่เพิ่มข้อมูลให้ตัดสินใจ
 */
export async function listSellablePacksForSize(
  tenantId: string,
  productSku: string,
  size: string | null,
  locationId?: string | null
): Promise<ProductPack[]> {
  const res = await query(
    `SELECT * FROM bms_product_packs
      WHERE tenant_id = $1
        AND product_sku = $2
        AND active
        AND NOT is_base
        AND (size IS NULL OR size = $3)
      ORDER BY base_qty, pack_code`,
    [tenantId, productSku, size]
  );
  const packs=res.rows.map(mapPack);
  if(locationId&&size) for(const pack of packs) pack.price=await branchPrice({query},tenantId,locationId,productSku,size,pack.packCode)??pack.price;
  return packs;
}

/** ไซซ์ที่มีแถวสต็อกจริง — หน่วยขายควรผูกกับไซซ์ที่ขายได้เท่านั้น */
export async function listSizesForProduct(tenantId: string, productSku: string): Promise<string[]> {
  const res = await query<{ size: string }>(
    `SELECT DISTINCT size FROM bms_inventory
      WHERE tenant_id = $1 AND product_sku = $2 ORDER BY size`,
    [tenantId, productSku]
  );
  return res.rows.map((r) => r.size);
}

export type UpsertPackInput = {
  id?: string | null;
  productSku: string;
  size?: string | null;
  packCode: string;
  /**
   * ไม่ส่งมา (หรือส่งค่าว่าง) = คงชื่อหน่วยเดิมของแพ็กนั้น
   *
   * ⚠️ ห้ามกลับไปบังคับให้ส่งเสมอ: ผู้เรียกที่แก้แค่ "ราคาต่อไซซ์" ไม่มีทางรู้ชื่อหน่วยจริง
   * แล้วจะเดาเป็น "ชิ้น" ทับของเดิม (โมดัลสินค้าเคยทำแบบนั้น ใบเสร็จร้านอาหารจึงกลายเป็น
   * "ข้าวกะเพรา 1 ชิ้น" และของชั่งกิโลกลายเป็น "ชิ้น" หลังแก้ราคาครั้งแรก)
   */
  unitName?: string | null;
  /** Optional UN/ECE Recommendation 20 code used by e-Tax; display name remains a snapshot. */
  unitCode?: string | null;
  baseQty: number;
  barcode?: string | null;
  price?: number | null;
  isBase?: boolean;
  active?: boolean;
};

export async function upsertProductPack(
  tenantId: string,
  input: UpsertPackInput,
  actor?: AuditActorInput,
): Promise<ProductPack> {
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId, { editorId: actor?.actorUserId ?? null });
    // A pack carries a selling price: its audit (with the price before and after) must commit with it.
    const before = input.id
      ? (await client.query<{ price: string | null; active: boolean }>(
          `SELECT price, active FROM bms_product_packs WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
          [tenantId, input.id],
        )).rows[0] ?? null
      : null;
    const result = await upsertProductPackInTx(client, tenantId, input);
    await assertStillPricedInTx(client, tenantId, result.productSku);
    if (actor) {
      await insertAuditInTx(client, {
        tenantId, actor: actor.actor, actorUserId: actor.actorUserId ?? null, actorKind: "STAFF",
        action: "product.pack.upsert", target: result.id, targetKind: "product_pack",
        meta: {
          sku: result.productSku, size: result.size, packCode: result.packCode,
          priceBefore: before?.price == null ? null : Number(before.price),
          priceAfter: result.price ?? null,
          activeBefore: before?.active ?? null, activeAfter: result.active,
        },
      });
    }
    await client.query("COMMIT"); return result;
  } catch(error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
}

export async function upsertProductPackInTx(client: PoolClient, tenantId: string, input: UpsertPackInput): Promise<ProductPack> {
  const packCode = String(input.packCode ?? "").trim().toUpperCase();
  const requestedUnitName = String(input.unitName ?? "").trim();
  const baseQty = Math.floor(Number(input.baseQty));
  const size = input.size?.trim() || null;
  const barcode = input.barcode?.trim() || null;
  const unitCode = input.unitCode?.trim().toUpperCase() || null;

  if (!packCode) throw new Error("ต้องระบุรหัสหน่วยขาย (เช่น BASE, BOX)");
  if (!Number.isInteger(baseQty) || baseQty < 1) throw new Error("จำนวนต่อหน่วยต้องเป็นจำนวนเต็มตั้งแต่ 1");
  if (input.isBase && baseQty !== 1) throw new Error("หน่วยฐานต้องมีจำนวนต่อหน่วย = 1");
  if (input.price != null && Number(input.price) < 0) throw new Error("ราคาติดลบไม่ได้");
  if (unitCode && !/^[A-Z0-9]{1,3}$/.test(unitCode)) throw new Error("รหัสหน่วยมาตรฐานไม่ถูกต้อง");

  if (input.id) {
    const owned = await client.query("SELECT 1 FROM bms_product_packs WHERE tenant_id=$1 AND id=$2 AND product_sku=$3 FOR UPDATE",[tenantId,input.id,input.productSku]);
    if (!owned.rowCount) throw new Error("PACK_NOT_FOUND");
  }
  const prod = await client.query(
    `SELECT 1 FROM bms_products WHERE tenant_id = $1 AND sku = $2`,
    [tenantId, input.productSku]
  );
  if (!prod.rowCount) throw new Error("ไม่พบสินค้านี้ในร้าน");

  // ลำดับการเดาชื่อหน่วยเมื่อผู้เรียกไม่ส่งมา: ของแพ็กเดิม → หน่วยแสดงผลของสินค้า
  // (display_unit ของ stock policy — ร้านอาหารตั้งเป็น "จาน"/"แก้ว") → "ชิ้น"
  let unitName = requestedUnitName;
  if (!unitName) {
    const fallback = await client.query<{ unit_name: string | null; display_unit: string | null }>(
      `SELECT pack.unit_name, policy.display_unit
         FROM bms_products p
         LEFT JOIN bms_product_packs pack
           ON pack.tenant_id = p.tenant_id
          AND (($3::uuid IS NOT NULL AND pack.id = $3::uuid)
               OR ($3::uuid IS NULL AND pack.product_sku = p.sku
                   AND pack.size IS NOT DISTINCT FROM $4::text
                   AND upper(pack.pack_code) = $5))
         LEFT JOIN bms_product_stock_policies policy
           ON policy.tenant_id = p.tenant_id AND policy.product_sku = p.sku
        WHERE p.tenant_id = $1 AND p.sku = $2
        LIMIT 1`,
      [tenantId, input.productSku, input.id ?? null, size, packCode]
    );
    const row = fallback.rows[0];
    unitName = String(row?.unit_name ?? row?.display_unit ?? "").trim() || "ชิ้น";
  }

  // บาร์โค้ดซ้ำในร้าน = ยิงแล้วไม่รู้ว่าหมายถึงอันไหน — กันไว้ก่อนถึง DB
  // เพื่อให้ข้อความอ่านรู้เรื่องกว่า unique violation
  if (barcode) {
    const dup = await client.query<{ product_sku: string; size: string | null }>(
      `SELECT product_sku, size FROM bms_product_packs
        WHERE tenant_id = $1 AND barcode = $2 AND ($3::uuid IS NULL OR id <> $3)`,
      [tenantId, barcode, input.id ?? null]
    );
    if (dup.rowCount) {
      const d = dup.rows[0];
      throw new Error(`บาร์โค้ดนี้ใช้กับ ${d.product_sku}${d.size ? ` (${d.size})` : ""} อยู่แล้ว`);
    }
  }

  // หน่วยฐานมีได้ตัวเดียวต่อไซซ์ — ปิดตัวเดิมก่อน ไม่งั้นชน unique index
  if (input.isBase) {
    await client.query(
      `UPDATE bms_product_packs SET is_base = FALSE, updated_at = now()
        WHERE tenant_id = $1 AND product_sku = $2 AND is_base
          AND size IS NOT DISTINCT FROM $3::text
          AND ($4::uuid IS NULL OR id <> $4)`,
      [tenantId, input.productSku, size, input.id ?? null]
    );
  }

  const res = await client.query(
    `INSERT INTO bms_product_packs
       (id, tenant_id, product_sku, size, pack_code, unit_name, unit_code, base_qty, barcode, price, is_base, active)
     VALUES (COALESCE($1::uuid, gen_random_uuid()), $2, $3, $4, $5, $6, $7, $8, $9, $10, COALESCE($11, FALSE), COALESCE($12, TRUE))
     ON CONFLICT (id) DO UPDATE
       SET size = EXCLUDED.size, pack_code = EXCLUDED.pack_code, unit_name = EXCLUDED.unit_name,
           unit_code = EXCLUDED.unit_code,
           base_qty = EXCLUDED.base_qty, barcode = EXCLUDED.barcode, price = EXCLUDED.price,
           is_base = EXCLUDED.is_base, active = EXCLUDED.active, updated_at = now()
     RETURNING *`,
    [input.id ?? null, tenantId, input.productSku, size, packCode, unitName, unitCode, baseQty,
      barcode, input.price ?? null, input.isBase ?? null, input.active ?? null]
  );
  return mapPack(res.rows[0]);
}

export async function deleteProductPack(tenantId: string, id: string, actor?: AuditActorInput): Promise<boolean> {
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId, { editorId: actor?.actorUserId ?? null });
    const res = await client.query<{ product_sku: string; size: string; pack_code: string; price: string | null }>(
      `DELETE FROM bms_product_packs WHERE tenant_id = $1 AND id = $2
       RETURNING product_sku, size, pack_code, price`,
      [tenantId, id],
    );
    const removed = res.rows[0];
    if (removed) await assertStillPricedInTx(client, tenantId, removed.product_sku);
    if (removed && actor) {
      await insertAuditInTx(client, {
        tenantId, actor: actor.actor, actorUserId: actor.actorUserId ?? null, actorKind: "STAFF",
        action: "product.pack.delete", target: id, targetKind: "product_pack",
        meta: {
          sku: removed.product_sku, size: removed.size, packCode: removed.pack_code,
          priceBefore: removed.price == null ? null : Number(removed.price),
        },
      });
    }
    await client.query("COMMIT");
    return Boolean(removed);
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    throw error;
  } finally {
    client.release();
  }
}

export type PackAudit = {
  sku: string;
  name: string;
  sizes: number;
  packs: number;
  sizesWithoutBarcode: string[];
};

/**
 * สินค้าหลายไซซ์ที่ยังมีบาร์โค้ดไม่ครบทุกไซซ์
 *
 * ไซซ์ที่ไม่มีบาร์โค้ดของตัวเองจะยิงไม่เจอ ต้องค้นชื่อแล้วกดเลือกไซซ์เอง
 * ซึ่งช้าและพลาดง่ายตอนมีคิว — หน้าจัดการใช้รายการนี้เป็นงานที่ต้องตามเก็บ
 */
export async function listProductsNeedingBarcodes(tenantId: string, limit = 200): Promise<PackAudit[]> {
  const res = await query<any>(
    `SELECT p.sku, p.name,
            count(DISTINCT i.size) AS sizes,
            count(DISTINCT k.id)   AS packs,
            COALESCE(array_agg(DISTINCT i.size) FILTER (
              WHERE NOT EXISTS (
                SELECT 1 FROM bms_product_packs k2
                 WHERE k2.tenant_id = p.tenant_id AND k2.product_sku = p.sku
                   AND k2.size IS NOT DISTINCT FROM i.size AND k2.barcode IS NOT NULL
              )
            ), '{}') AS sizes_without_barcode
       FROM bms_products p
       JOIN bms_inventory i ON i.tenant_id = p.tenant_id AND i.product_sku = p.sku
       LEFT JOIN bms_product_packs k ON k.tenant_id = p.tenant_id AND k.product_sku = p.sku
      WHERE p.tenant_id = $1 AND p.active
      GROUP BY p.tenant_id, p.sku, p.name
     HAVING count(DISTINCT i.size) > 1
        AND cardinality(COALESCE(array_agg(DISTINCT i.size) FILTER (
              WHERE NOT EXISTS (
                SELECT 1 FROM bms_product_packs k2
                 WHERE k2.tenant_id = p.tenant_id AND k2.product_sku = p.sku
                   AND k2.size IS NOT DISTINCT FROM i.size AND k2.barcode IS NOT NULL
              )
            ), '{}')) > 0
      ORDER BY p.name
      LIMIT $2`,
    [tenantId, Math.min(Math.max(limit, 1), 500)]
  );
  return res.rows.map((r: any) => ({
    sku: r.sku,
    name: r.name,
    sizes: Number(r.sizes),
    packs: Number(r.packs),
    sizesWithoutBarcode: r.sizes_without_barcode ?? [],
  }));
}
