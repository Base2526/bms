import type { PoolClient } from "pg";
// =============================================================
// BMS Products & Inventory — admin management service (tenant-scoped)
// =============================================================

import { getClient, query } from "@/lib/db";
import { recordMovement } from "./movements";
import { markRestockSubscriptionsReady } from "./restockSubscriptions";
import { beginTenantTx } from "./tenant";
import { queryInTenantTx } from "./tenantQuery";
import { assertWeightedKgSalesSurfacesSupportedInTx } from "./weightedKgPricing";
import { insertAuditInTx } from "./audit";
import { inventoryIdempotency, replayInventoryResult, storeInventoryResult } from "./inventoryIdempotency";
import { assertNoQualityHold, usableStockSql } from "./lotQuality";
import { resolveDefaultLocationIdInTx } from "./locations";
import { findDefaultLocationId, resolveDefaultLocationId } from "./locations";
import { getVariantBasePrice, variantSwitchedOffSql } from "./productPacks";
import { isMenuSellable, type MenuStockPolicy } from "./menuAvailability";
import { resolveKitchenStationForProductInTx } from "./kitchenStations";
import { enforceProductQuota } from "./plans";
import { buildFileUrlById } from "@/lib/storage";
import type { VatCategory } from "./vat";
import { IN_STORE_PREFIX, inStoreBarcode, isInStoreBarcode } from "./barcode";
import { productBarcodeAliases } from "./productBarcodeLookupContract";
import { submitMasterBarcodeCandidateInTx } from "./barcodeMaster";
import type { PriceTier } from "./pricing";
import { normalizeMedicineLabel, type MedicineLabel } from "./productMedicineLabel";
import {
  normalizeDietaryTags,
  normalizeFoodAllergenCodes,
  type DietaryTag,
  type FoodAllergenCode,
} from "./productFoodSafety";
import {
  normalizeProductSalesSurfaces,
  normalizeProductVariantCode,
  productTemplateDefaults,
  assertReadinessAllowsSaveOfActiveProduct,
  getProductReadinessInTx,
  resolveStockVariantCodeInTx,
  resolveStoredVariantCodeInTx,
  type ProductSalesSurface,
} from "./productConfiguration";

function auditUserId(value: string | number | null | undefined): string | null {
  const id = value == null ? "" : String(value);
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ? id : null;
}

export type ProductRowFull = {
  tenant_id?: string;
  sku: string;
  name: string;
  active: boolean;
  price: string;
  keywords: string[];
  barcode: string | null;
  image_url: string | null;
  description: string | null;
  cost_price: string | null;
  weight_grams: number | null;
  category: string | null;
  brand: string | null;
  allergen_codes: FoodAllergenCode[];
  allergen_information_provided: boolean;
  dietary_tags: DietaryTag[];
  food_safety_note: string | null;
  medicine_label: MedicineLabel | Record<string, never>;
  /** 7.88 · เขียนได้ตั้งแต่มีช่องในฟอร์มสินค้า */
  vat_category?: VatCategory;
  /** 10.177 · TRUE only while the stored price is still 0: "not priced yet", not "free". */
  selling_price_unset?: boolean;
  created_at: Date | string;
  updated_at: Date | string;
};

export type ProductImage = {
  id: number | string;
  url: string;
};

export type PublicProduct = {
  shop: {
    name: string;
    slug: string;
    logoUrl: string | null;
    storefrontThemeColor: string | null;
    website: string | null;
    phone: string | null;
    currency: string;
  };
  product: {
    sku: string;
    name: string;
    price: number;
    maxPrice: number;
    description: string | null;
    category: string | null;
    brand: string | null;
    allergen_codes: FoodAllergenCode[];
    allergen_information_provided: boolean;
    dietary_tags: DietaryTag[];
    food_safety_note: string | null;
    images: string[];
    variants: Array<{ size: string; available: number; price: number }>;
    orderable: boolean;
    packs: Array<{ size: string | null; packCode: string; unitName: string; baseQty: number }>;
    updatedAt: string | null;
  };
};

export type PublicProductCard = {
  sku: string;
  name: string;
  price: number;
  maxPrice: number;
  imageUrl: string | null;
  images: string[];
  category: string | null;
  brand: string | null;
  available: number;
};

export type PublicShopCard = {
  slug: string;
  name: string;
  logoUrl: string | null;
  storefrontThemeColor: string | null;
  website: string | null;
  phone: string | null;
  currency: string;
  productCount: number;
  updatedAt: string | null;
};

export type PublicShop = {
  slug: string;
  name: string;
  logoUrl: string | null;
  storefrontThemeColor: string | null;
  website: string | null;
  phone: string | null;
  currency: string;
  productCount: number;
  updatedAt: string | null;
  retailCartEnabled: boolean;
};

export type VariantRow = {
  location_id: string;
  location_name: string;
  branch_code: string;
  size: string;
  current_stock: number;
  reserved_stock: number;
  usable_stock?: number;
  quarantine_stock: number;
  in_transit_qty: number;
  transfer_lost_qty: number;
  reorder_point: number;
  /** ราคาที่ขายจริงของไซซ์นี้: override ของ BASE pack แล้ว fallback เป็นราคาสินค้า */
  price: number;
  /** ร้านปิดไซซ์นี้แล้ว — หน้าสต็อกยังต้องเห็น แต่ห้ามบอกราคาหรือขายให้ลูกค้า */
  switched_off?: boolean;
  /** null = ใช้ราคาหลักของสินค้า */
  price_override: number | null;
  base_pack_id: string | null;
};

export type ListProductsOpts = {
  search?: string;
  category?: string | null;
  limit?: number;
  offset?: number;
  activeOnly?: boolean;
  sort?: "relevance" | "newest" | "name";
};

export async function listProducts(
  tenantId: string, opts: ListProductsOpts = {}
): Promise<{ items: ProductRowFull[]; total: number }> {
  const s = (opts.search ?? "").trim();
  const normalizedSearch = s.toLowerCase();
  const category = opts.category?.trim() || null;
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
  const offset = Math.max(opts.offset ?? 0, 0);

  const conds = ["tenant_id = $1"];
  const params: any[] = [tenantId];

  if (s) {
    params.push(`%${s}%`);
    const p = `$${params.length}`;
    // P-0.5: match keywords[] ด้วย (เดิม match แค่ name/sku/barcode ทำให้ alias ที่ร้านตั้งไว้
    // ใน bms_products.keywords ใช้ไม่ได้กับ AI tool-calling path เลย — มี GIN index อยู่แล้ว
    // ดู db/migrations/3.2__bms_products_inventory.sql)
    conds.push(
      `(name ILIKE ${p} OR sku ILIKE ${p} OR barcode ILIKE ${p} OR category ILIKE ${p} OR brand ILIKE ${p} OR EXISTS (
         SELECT 1 FROM unnest(keywords) AS k WHERE k ILIKE ${p}
       ))`
    );
  }
  if (category) {
    params.push(category);
    conds.push(`category = $${params.length}`);
  }
  if (opts.activeOnly) {
    conds.push("active = TRUE");
  }
  const where = conds.join(" AND ");

  const totalRes = await query<{ total: string }>(
    `SELECT COUNT(*)::text AS total FROM bms_products WHERE ${where}`,
    params
  );
  const total = Number(totalRes.rows[0]?.total || 0);

  const limitPos = params.length + 1;
  const offsetPos = params.length + 2;
  const rankSql = s
    ? `
        CASE
          WHEN lower(sku) = lower($${limitPos}) THEN 900
          WHEN lower(name) = lower($${limitPos}) THEN 850
          WHEN lower(COALESCE(barcode, '')) = lower($${limitPos}) THEN 800
          WHEN EXISTS (
            SELECT 1 FROM unnest(keywords) AS k WHERE lower(k) = lower($${limitPos})
          ) THEN 780
          WHEN lower(name) LIKE lower($${limitPos + 1}) THEN 620
          WHEN lower(sku) LIKE lower($${limitPos + 1}) THEN 600
          WHEN EXISTS (
            SELECT 1 FROM unnest(keywords) AS k WHERE lower(k) LIKE lower($${limitPos + 1})
          ) THEN 560
          WHEN category ILIKE $${limitPos + 2} THEN 420
          WHEN brand ILIKE $${limitPos + 2} THEN 400
          ELSE 100
        END AS search_rank
      `
    : `0 AS search_rank`;
  const itemsRes = await query<ProductRowFull>(
    `SELECT tenant_id, sku, name, active, price, keywords, barcode,
            image_url, description, cost_price, weight_grams, category, brand, vat_category,
            (selling_price_unset AND price = 0) AS selling_price_unset,
            allergen_codes, allergen_information_provided, dietary_tags, food_safety_note, medicine_label,
            created_at, updated_at,
            ${rankSql}
       FROM bms_products WHERE ${where}
      ORDER BY ${
        opts.sort === "newest"
          ? "created_at DESC, name"
          : opts.sort === "name"
            ? "name"
            : "search_rank DESC, name"
      }
      LIMIT $${s ? limitPos + 3 : limitPos} OFFSET $${s ? limitPos + 4 : offsetPos}`,
    s
      ? [...params, normalizedSearch, `${normalizedSearch}%`, `%${s}%`, limit, offset]
      : [...params, limit, offset]
  );

  return { items: itemsRes.rows, total };
}

export async function getProductBySku(
  tenantId: string,
  sku: string
): Promise<ProductRowFull | null> {
  const normalizedSku = String(sku || "").trim();
  if (!normalizedSku) return null;
  const result = await query<ProductRowFull>(
    `SELECT tenant_id, sku, name, active, price, keywords, barcode,
            image_url, description, cost_price, weight_grams, category, brand,
            vat_category, (selling_price_unset AND price = 0) AS selling_price_unset,
            allergen_codes, allergen_information_provided, dietary_tags,
            food_safety_note, medicine_label, created_at, updated_at
       FROM bms_products
      WHERE tenant_id = $1 AND sku = $2
      LIMIT 1`,
    [tenantId, normalizedSku]
  );
  return result.rows[0] ?? null;
}

export type SellableProduct = {
  sku: string;
  name: string;
  price: number;
  maxPrice?: number;
  description: string | null;
  category: string | null;
  brand: string | null;
  allergenCodes: FoodAllergenCode[];
  allergenInformationProvided: boolean;
  dietaryTags: DietaryTag[];
  foodSafetyNote: string | null;
  createdAt: string;
  updatedAt: string;
  availableTotal: number;
  availability: "AVAILABLE" | "SOLD_OUT_TODAY" | "OUT_OF_STOCK";
  stockPolicy: MenuStockPolicy;
  availableSizes: Array<{ size: string; available: number; price?: number }>;
};

export type ListSellableProductsOpts = {
  search?: string;
  category?: string | null;
  brand?: string | null;
  excludeSku?: string | null;
  size?: string | null;
  minPrice?: number | null;
  maxPrice?: number | null;
  inStockOnly?: boolean;
  /** จำกัดยอดคงเหลือ/ไซซ์ให้สาขานี้ — ใช้โดย POS ซึ่งขายจากเครื่องสาขาเดียว */
  locationId?: string | null;
  /** ผิวการขายที่เรียกรายการนี้; ไม่ส่งมาถือเป็น customer AI และต้องสั่งออนไลน์ได้ด้วย */
  salesSurface?: ProductSalesSurface;
  sort?: "relevance" | "newest" | "availability";
  limit?: number;
};

function isoDate(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

/**
 * Customer-sale catalog view. It always excludes inactive products, derives availability from
 * inventory, and returns bounded fields that an AI/shopfront can safely use in a sales response.
 * There is no cache: a newly inserted active product is visible on the next call.
 */
export async function listSellableProducts(
  tenantId: string,
  opts: ListSellableProductsOpts = {}
): Promise<{ items: SellableProduct[]; total: number }> {
  const search = opts.search?.trim() || null;
  const category = opts.category?.trim() || null;
  const brand = opts.brand?.trim() || null;
  const excludeSku = opts.excludeSku?.trim() || null;
  const size = opts.size?.trim() || null;
  const minPrice =
    typeof opts.minPrice === "number" && Number.isFinite(opts.minPrice) ? opts.minPrice : null;
  const maxPrice =
    typeof opts.maxPrice === "number" && Number.isFinite(opts.maxPrice) ? opts.maxPrice : null;
  const limit = Math.min(Math.max(opts.limit ?? 8, 1), 20);
  const params: Array<string | number | null> = [
    tenantId,
    search,
    category,
    brand,
    excludeSku,
  ];
  const effectiveLocationId = opts.locationId?.trim() || await resolveDefaultLocationId(tenantId);
  params.push(effectiveLocationId);
  const locationParam = params.length;
  params.push(size);
  const sizeParam = params.length;
  const salesSurface = opts.salesSurface ?? "CUSTOMER_AI";
  params.push(salesSurface);
  const salesSurfaceParam = params.length;
  const onlineOrderClause = salesSurface === "CUSTOMER_AI"
    ? `AND EXISTS (
        SELECT 1 FROM bms_product_sales_surfaces order_surface
         WHERE order_surface.tenant_id = p.tenant_id AND order_surface.product_sku = p.sku
           AND order_surface.surface = 'ONLINE_ORDER' AND order_surface.enabled
      )`
    : "";
  let inStockClause = "";
  if (opts.inStockOnly) {
    inStockClause = `AND (
       COALESCE((SELECT policy.stock_policy FROM bms_product_stock_policies policy
                  WHERE policy.tenant_id = p.tenant_id AND policy.product_sku = p.sku), 'DIRECT')
         IN ('NON_STOCK', 'RECIPE')
       OR EXISTS (
         SELECT 1
           FROM bms_inventory sellable_i
          WHERE sellable_i.tenant_id = p.tenant_id
            AND sellable_i.product_sku = p.sku
            AND ($${locationParam}::uuid IS NULL OR sellable_i.location_id = $${locationParam})
            AND ${usableStockSql('sellable_i')} > 0
            AND NOT ${variantSwitchedOffSql("sellable_i.tenant_id", "sellable_i.product_sku", "sellable_i.size")}
            AND ($${sizeParam}::text IS NULL OR sellable_i.size = $${sizeParam})
       ))`;
  }
  params.push(minPrice);
  const minPriceParam = params.length;
  params.push(maxPrice);
  const maxPriceParam = params.length;
  params.push(limit);
  const limitParam = params.length;
  // Branch price windows may be installed after the web release. Use the same
  // active-window precedence as settlement without referencing an absent table.
  const windowsReady = (await query<{ present: boolean }>(
    "SELECT to_regclass('bms_branch_price_windows') IS NOT NULL AS present"
  )).rows[0]?.present === true;
  const branchBasePrice = (sizeExpr: string, locationExpr: string) => `(
    SELECT bp.price FROM (
      SELECT tenant_id,location_id,product_sku,size,pack_code,price,1 AS priority
        FROM bms_branch_prices
      ${windowsReady ? `UNION ALL
      SELECT tenant_id,location_id,product_sku,size,pack_code,price,0 AS priority
        FROM bms_branch_price_windows
       WHERE cancelled_at IS NULL AND starts_at <= transaction_timestamp()
         AND (ends_at IS NULL OR ends_at > transaction_timestamp())` : ""}
    ) bp WHERE bp.tenant_id=p.tenant_id AND bp.product_sku=p.sku
      AND bp.size=${sizeExpr} AND bp.pack_code='BASE' AND bp.location_id=${locationExpr}
    ORDER BY bp.priority LIMIT 1)`.trim();
  const variantPriceRangeSql = `
    SELECT MIN(COALESCE(${branchBasePrice("variants.size", `$${locationParam}`)},sized.price, shared.price, p.price)) AS min_price,
           MAX(COALESCE(${branchBasePrice("variants.size", `$${locationParam}`)},sized.price, shared.price, p.price)) AS max_price
      FROM (
        SELECT DISTINCT price_i.size
          FROM bms_inventory price_i
         WHERE price_i.tenant_id = p.tenant_id
           AND price_i.product_sku = p.sku
           AND ($${locationParam}::uuid IS NULL OR price_i.location_id = $${locationParam})
           AND ($${sizeParam}::text IS NULL OR price_i.size = $${sizeParam})
           AND NOT ${variantSwitchedOffSql("price_i.tenant_id", "price_i.product_sku", "price_i.size")}
        UNION
        SELECT v.code FROM bms_product_variants v
         JOIN bms_product_stock_policies policy ON policy.tenant_id=v.tenant_id AND policy.product_sku=v.product_sku
        WHERE v.tenant_id=p.tenant_id AND v.product_sku=p.sku AND v.active
          AND policy.stock_policy IN ('RECIPE','NON_STOCK')
          AND ($${sizeParam}::text IS NULL OR v.code=$${sizeParam})
      ) variants
      LEFT JOIN bms_product_packs sized
        ON sized.tenant_id = p.tenant_id AND sized.product_sku = p.sku
       AND sized.size = variants.size AND sized.is_base AND sized.active
      LEFT JOIN bms_product_packs shared
        ON shared.tenant_id = p.tenant_id AND shared.product_sku = p.sku
       AND shared.size IS NULL AND shared.is_base AND shared.active`;
  const orderBy =
    opts.sort === "newest"
      ? "created_at DESC, name"
      : opts.sort === "availability"
        ? "available_total DESC, updated_at DESC, name"
        : "search_rank DESC, available_total DESC, name";

  const res = await query<{
    sku: string;
    name: string;
    price: string;
    description: string | null;
    category: string | null;
    brand: string | null;
    allergen_codes: FoodAllergenCode[];
    allergen_information_provided: boolean;
    dietary_tags: DietaryTag[];
    food_safety_note: string | null;
    created_at: Date | string;
    updated_at: Date | string;
    available_total: string;
    available_sizes: Array<{ size: string; available: number }> | string | null;
    stock_policy: MenuStockPolicy | null;
    temporarily_unavailable: boolean;
    total: string;
  }>(
    `WITH matched AS (
       SELECT p.tenant_id,
              p.sku,
              p.name,
              p.price,
              p.description,
              p.category,
              p.brand,
              p.allergen_codes,
              p.allergen_information_provided,
              p.dietary_tags,
              p.food_safety_note,
              p.created_at,
              p.updated_at,
              CASE
                WHEN $2::text IS NULL THEN 0
                WHEN lower(p.sku) = lower($2) THEN 900
                WHEN lower(p.name) = lower($2) THEN 850
                WHEN lower(COALESCE(p.barcode, '')) = lower($2) THEN 800
                WHEN EXISTS (
                  SELECT 1 FROM unnest(p.keywords) AS k WHERE lower(k) = lower($2)
                ) THEN 780
                WHEN lower(p.name) LIKE lower($2) || '%' THEN 620
                WHEN lower(p.sku) LIKE lower($2) || '%' THEN 600
                WHEN EXISTS (
                  SELECT 1 FROM unnest(p.keywords) AS k
                   WHERE lower(k) LIKE lower($2) || '%'
                ) THEN 560
                WHEN p.category ILIKE '%' || $2 || '%' THEN 420
                WHEN p.brand ILIKE '%' || $2 || '%' THEN 400
                ELSE 100
              END AS search_rank
         FROM bms_products p
         LEFT JOIN LATERAL (${variantPriceRangeSql}) price_range ON TRUE
        WHERE p.tenant_id = $1
          AND p.active = TRUE
          AND EXISTS (
            SELECT 1 FROM bms_product_sales_surfaces surface
             WHERE surface.tenant_id = p.tenant_id AND surface.product_sku = p.sku
               AND surface.surface = $${salesSurfaceParam} AND surface.enabled
          )
          ${onlineOrderClause}
          AND ($2::text IS NULL OR
               lower(p.name) LIKE '%' || lower($2) || '%' OR
               lower(p.sku) LIKE '%' || lower($2) || '%' OR
               p.barcode ILIKE '%' || $2 || '%' OR
               lower(p.category) LIKE '%' || lower($2) || '%' OR
               lower(p.brand) LIKE '%' || lower($2) || '%' OR
               EXISTS (
                 SELECT 1 FROM unnest(p.keywords) AS k WHERE k ILIKE '%' || $2 || '%'
               ))
          AND ($3::text IS NULL OR p.category = $3)
          AND ($4::text IS NULL OR p.brand = $4)
          AND ($5::text IS NULL OR p.sku <> $5)
          AND ($${minPriceParam}::numeric IS NULL OR COALESCE(price_range.max_price, p.price) >= $${minPriceParam})
          AND ($${maxPriceParam}::numeric IS NULL OR COALESCE(price_range.min_price, p.price) <= $${maxPriceParam})
          ${inStockClause}
     )
     SELECT m.sku,
            m.name,
            m.price,
            m.description,
            m.category,
            m.brand,
            m.allergen_codes,
            m.allergen_information_provided,
            m.dietary_tags,
            m.food_safety_note,
            m.created_at,
            m.updated_at,
            COALESCE(sp.stock_policy, 'DIRECT') AS stock_policy,
            EXISTS (
              SELECT 1 FROM bms_product_menu_unavailability unavailable
               WHERE unavailable.tenant_id = m.tenant_id
                 AND unavailable.location_id = $${locationParam}
                 AND unavailable.product_sku = m.sku
                 AND unavailable.resets_at > now()
            ) AS temporarily_unavailable,
            COALESCE(SUM(${usableStockSql('i')}), 0)::text
              AS available_total,
            COALESCE(
              jsonb_agg(
                jsonb_build_object(
                  'size', i.size,
                  'available', ${usableStockSql('i')}
                )
                ORDER BY array_position(ARRAY['S','M','L','XL','XXL'], i.size), i.size
              ) FILTER (WHERE i.size IS NOT NULL),
              '[]'::jsonb
            ) AS available_sizes,
            COUNT(*) OVER()::text AS total
       FROM matched m
       LEFT JOIN bms_product_stock_policies sp
         ON sp.tenant_id = m.tenant_id AND sp.product_sku = m.sku
       LEFT JOIN bms_inventory i
         ON i.tenant_id = m.tenant_id
        AND i.product_sku = m.sku
        AND ($${locationParam}::uuid IS NULL OR i.location_id = $${locationParam})
        AND NOT ${variantSwitchedOffSql("i.tenant_id", "i.product_sku", "i.size")}
      GROUP BY m.tenant_id, m.sku, m.name, m.price, m.description, m.category, m.brand,
               m.allergen_codes, m.allergen_information_provided, m.dietary_tags, m.food_safety_note,
               m.created_at, m.updated_at, m.search_rank, sp.stock_policy
      ORDER BY ${orderBy}
      LIMIT $${limitParam}`,
    params
  );

  const variantPriceRes = res.rows.length === 0
    ? { rows: [] as Array<{ product_sku: string; size: string; price: string }> }
    : await query<{ product_sku: string; size: string; price: string }>(
        `SELECT i.product_sku, i.size,
                COALESCE(${branchBasePrice("i.size", "$3")},sized.price, shared.price, p.price)::text AS price
           FROM (
             SELECT tenant_id,product_sku,size FROM bms_inventory WHERE tenant_id=$1 AND product_sku=ANY($2::text[])
             UNION
             SELECT v.tenant_id,v.product_sku,v.code FROM bms_product_variants v
             JOIN bms_product_stock_policies policy ON policy.tenant_id=v.tenant_id AND policy.product_sku=v.product_sku
             WHERE v.tenant_id=$1 AND v.product_sku=ANY($2::text[]) AND v.active AND policy.stock_policy IN ('RECIPE','NON_STOCK')
           ) i
           JOIN bms_products p ON p.tenant_id = i.tenant_id AND p.sku = i.product_sku
           LEFT JOIN bms_product_packs sized
             ON sized.tenant_id = i.tenant_id AND sized.product_sku = i.product_sku
            AND sized.size = i.size AND sized.is_base AND sized.active
           LEFT JOIN bms_product_packs shared
             ON shared.tenant_id = i.tenant_id AND shared.product_sku = i.product_sku
            AND shared.size IS NULL AND shared.is_base AND shared.active
          WHERE i.tenant_id = $1 AND i.product_sku = ANY($2::text[])`,
        [tenantId, res.rows.map((row) => row.sku),effectiveLocationId]
      );
  const pricesByVariant = new Map(
    variantPriceRes.rows.map((row) => [`${row.product_sku}\u0000${row.size}`, Number(row.price)])
  );

  const items = res.rows.map((row) => {
    const parsedSizes =
      typeof row.available_sizes === "string"
        ? (JSON.parse(row.available_sizes) as Array<{ size: string; available: number }>)
        : (row.available_sizes ?? []);
    // Recipe serving variants exist in the catalog even when only ingredients own stock.
    if (row.stock_policy === 'RECIPE' || row.stock_policy === 'NON_STOCK') {
      for (const variant of variantPriceRes.rows.filter(v => v.product_sku === row.sku)) {
        if (!parsedSizes.some(v => v.size === variant.size)) parsedSizes.push({size:variant.size,available:0});
      }
    }
    const availableSizes = parsedSizes.map((variant) => ({
      size: String(variant.size),
      available: Math.max(0, Number(variant.available) || 0),
      price: pricesByVariant.get(`${row.sku}\u0000${variant.size}`) ?? Number(row.price),
    }));
    const variantPrices = availableSizes.map((variant) => variant.price);
    return {
      sku: row.sku,
      name: row.name,
      price: variantPrices.length ? Math.min(...variantPrices) : Number(row.price),
      maxPrice: variantPrices.length ? Math.max(...variantPrices) : Number(row.price),
      description: row.description,
      category: row.category,
      brand: row.brand,
      allergenCodes: row.allergen_codes ?? [],
      allergenInformationProvided: row.allergen_information_provided === true,
      dietaryTags: row.dietary_tags ?? [],
      foodSafetyNote: row.food_safety_note ?? null,
      createdAt: isoDate(row.created_at),
      updatedAt: isoDate(row.updated_at),
      availableTotal: Math.max(0, Number(row.available_total) || 0),
      stockPolicy: row.stock_policy ?? "DIRECT",
      availability: isMenuSellable({
        stockPolicy: row.stock_policy,
        temporarilyUnavailable: row.temporarily_unavailable,
        available: Number(row.available_total),
      }).availability,
      availableSizes,
    };
  });
  return { items, total: Number(res.rows[0]?.total ?? 0) };
}

/**
 * Resolve free-form customer text against the same active catalog fields used by AI search.
 * It supports both directions: a product field can contain the query, or a customer sentence can
 * contain the product name/SKU/alias.
 */
export async function resolveSellableProduct(
  tenantId: string,
  text: string
): Promise<Pick<SellableProduct, "sku" | "name" | "price" | "category" | "brand"> | null> {
  const input = text.trim();
  if (!input) return null;
  const res = await query<{
    sku: string;
    name: string;
    price: string;
    category: string | null;
    brand: string | null;
  }>(
    `SELECT p.sku, p.name,
            COALESCE((
              SELECT MIN(COALESCE(sized.price, shared.price, p.price))
                FROM (SELECT DISTINCT size FROM bms_inventory
                       WHERE tenant_id = p.tenant_id AND product_sku = p.sku
                         AND NOT ${variantSwitchedOffSql("p.tenant_id", "p.sku", "bms_inventory.size")}) variants
                LEFT JOIN bms_product_packs sized
                  ON sized.tenant_id = p.tenant_id AND sized.product_sku = p.sku
                 AND sized.size = variants.size AND sized.is_base AND sized.active
                LEFT JOIN bms_product_packs shared
                  ON shared.tenant_id = p.tenant_id AND shared.product_sku = p.sku
                 AND shared.size IS NULL AND shared.is_base AND shared.active
            ), p.price)::text AS price,
            p.category, p.brand
       FROM bms_products p
      WHERE p.tenant_id = $1
        AND p.active = TRUE
        AND EXISTS (
          SELECT 1 FROM bms_product_sales_surfaces surface
           WHERE surface.tenant_id = p.tenant_id AND surface.product_sku = p.sku
             AND surface.surface = 'CUSTOMER_AI' AND surface.enabled
        )
        AND EXISTS (
          SELECT 1 FROM bms_product_sales_surfaces order_surface
           WHERE order_surface.tenant_id = p.tenant_id AND order_surface.product_sku = p.sku
             AND order_surface.surface = 'ONLINE_ORDER' AND order_surface.enabled
        )
        AND (
          lower(p.sku) = lower($2) OR
          lower(p.name) = lower($2) OR
          lower(COALESCE(p.barcode, '')) = lower($2) OR
          $2 ILIKE '%' || p.sku || '%' OR
          $2 ILIKE '%' || p.name || '%' OR
          lower(p.name) LIKE '%' || lower($2) || '%' OR
          lower(p.sku) LIKE '%' || lower($2) || '%' OR
          lower(p.category) LIKE '%' || lower($2) || '%' OR
          lower(p.brand) LIKE '%' || lower($2) || '%' OR
          EXISTS (
            SELECT 1
              FROM unnest(p.keywords) AS k
             WHERE lower(k) = lower($2)
                OR $2 ILIKE '%' || k || '%'
                OR k ILIKE '%' || $2 || '%'
          )
        )
      ORDER BY
        CASE
          WHEN lower(p.sku) = lower($2) THEN 900
          WHEN lower(p.name) = lower($2) THEN 850
          WHEN lower(COALESCE(p.barcode, '')) = lower($2) THEN 800
          WHEN $2 ILIKE '%' || p.sku || '%' THEN 720
          WHEN $2 ILIKE '%' || p.name || '%' THEN 700
          WHEN EXISTS (
            SELECT 1 FROM unnest(p.keywords) AS k WHERE $2 ILIKE '%' || k || '%'
          ) THEN 680
          ELSE 100
        END DESC,
        char_length(p.name) DESC
      LIMIT 1`,
    [tenantId, input]
  );
  const row = res.rows[0];
  return row
    ? {
        sku: row.sku,
        name: row.name,
        price: Number(row.price),
        category: row.category,
        brand: row.brand,
      }
    : null;
}

export async function findAlternativeProducts(
  tenantId: string,
  input: {
    sku?: string | null;
    keyword?: string | null;
    category?: string | null;
    size?: string | null;
    locationId?: string | null;
    limit?: number;
  }
): Promise<{
  source: Pick<SellableProduct, "sku" | "name" | "price" | "category" | "brand"> | null;
  alternatives: SellableProduct[];
}> {
  const sourceText = input.sku?.trim() || input.keyword?.trim() || "";
  const source = sourceText ? await resolveSellableProduct(tenantId, sourceText) : null;
  const category = input.category?.trim() || source?.category || null;
  const limit = Math.min(Math.max(input.limit ?? 3, 1), 5);
  const seen = new Set<string>(source ? [source.sku] : []);
  const alternatives: SellableProduct[] = [];

  const add = (items: SellableProduct[]) => {
    for (const item of items) {
      if (seen.has(item.sku)) continue;
      seen.add(item.sku);
      alternatives.push(item);
      if (alternatives.length >= limit) break;
    }
  };
  const fetchCandidates = async (size: string | null, scopedCategory: string | null) =>
    listSellableProducts(tenantId, {
      category: scopedCategory,
      excludeSku: source?.sku,
      size,
      inStockOnly: true,
      locationId: input.locationId,
      sort: "availability",
      limit: 20,
    });

  if (input.size?.trim()) add((await fetchCandidates(input.size.trim(), category)).items);
  if (alternatives.length < limit && category) add((await fetchCandidates(null, category)).items);

  alternatives.sort((a, b) => {
    const categoryScore = Number(b.category === source?.category) - Number(a.category === source?.category);
    if (categoryScore !== 0) return categoryScore;
    const brandScore = Number(b.brand === source?.brand) - Number(a.brand === source?.brand);
    if (brandScore !== 0) return brandScore;
    if (source) {
      const priceDistance = Math.abs(a.price - source.price) - Math.abs(b.price - source.price);
      if (priceDistance !== 0) return priceDistance;
    }
    return b.availableTotal - a.availableTotal;
  });

  return { source, alternatives: alternatives.slice(0, limit) };
}

export async function listVariants(tenantId: string, sku: string): Promise<VariantRow[]> {
  const res = await queryInTenantTx<VariantRow>(tenantId,
    `WITH variant_keys AS (
       SELECT loc.id AS location_id, variant.code AS size
         FROM bms_product_variants variant
         JOIN bms_locations loc ON loc.tenant_id = variant.tenant_id AND loc.active
        WHERE variant.tenant_id = $1 AND variant.product_sku = $2 AND variant.active
       UNION
       SELECT location_id, size
         FROM bms_inventory
        WHERE tenant_id = $1 AND product_sku = $2
       UNION
       SELECT tr.to_location AS location_id, ti.size
         FROM bms_stock_transfer_items ti
         JOIN bms_stock_transfers tr
           ON tr.tenant_id = ti.tenant_id AND tr.id = ti.transfer_id
        WHERE ti.tenant_id = $1 AND ti.product_sku = $2 AND tr.status = 'IN_TRANSIT'
     )
     SELECT keys.location_id, loc.name AS location_name, loc.branch_code,
            ${usableStockSql('i')} AS usable_stock,
            keys.size, COALESCE(i.current_stock, 0)::integer AS current_stock,
            COALESCE(i.reserved_stock, 0)::integer AS reserved_stock,
            COALESCE(i.quarantine_stock, 0)::integer AS quarantine_stock,
            COALESCE(inbound.qty, 0)::integer AS in_transit_qty,
            COALESCE(loss.qty, 0)::integer AS transfer_lost_qty,
            COALESCE(i.reorder_point, 0)::integer AS reorder_point,
            COALESCE(sized.price, shared.price, p.price)::float8 AS price,
            ${variantSwitchedOffSql("p.tenant_id", "p.sku", "keys.size")} AS switched_off,
            sized.price::float8 AS price_override,
            sized.id::text AS base_pack_id
       FROM variant_keys keys
       JOIN bms_products p ON p.tenant_id = $1 AND p.sku = $2
       LEFT JOIN bms_inventory i
         ON i.tenant_id = $1 AND i.product_sku = $2
        AND i.location_id = keys.location_id AND i.size = keys.size
       JOIN bms_locations loc
         ON loc.tenant_id = $1 AND loc.id = keys.location_id
       LEFT JOIN LATERAL (
         SELECT SUM(ti.qty)::integer AS qty
           FROM bms_stock_transfer_items ti
           JOIN bms_stock_transfers tr
             ON tr.tenant_id = ti.tenant_id AND tr.id = ti.transfer_id
          WHERE ti.tenant_id = $1
            AND ti.product_sku = $2
            AND ti.size = keys.size
            AND tr.to_location = keys.location_id
            AND tr.status = 'IN_TRANSIT'
       ) inbound ON TRUE
       LEFT JOIN LATERAL (
         SELECT SUM(GREATEST(ti.qty - COALESCE(ti.received_qty, 0) - COALESCE(ti.damaged_qty, 0), 0))::integer AS qty
           FROM bms_stock_transfer_items ti
           JOIN bms_stock_transfers tr
             ON tr.tenant_id = ti.tenant_id AND tr.id = ti.transfer_id
          WHERE ti.tenant_id = $1
            AND ti.product_sku = $2
            AND ti.size = keys.size
            AND tr.from_location = keys.location_id
            AND tr.status = 'RECEIVED'
       ) loss ON TRUE
       LEFT JOIN bms_product_packs sized
         ON sized.tenant_id = $1
            AND sized.product_sku = $2
            AND sized.size = keys.size
        AND sized.is_base
        AND sized.active
       LEFT JOIN bms_product_packs shared
         ON shared.tenant_id = $1
        AND shared.product_sku = $2
        AND shared.size IS NULL
        AND shared.is_base
        AND shared.active
      ORDER BY loc.is_head_office DESC, loc.name,
               array_position(ARRAY['S','M','L','XL','XXL'], keys.size), keys.size`,
    [tenantId, sku]
  );
  return res.rows;
}

export type UpsertProductInput = {
  sku: string;
  name: string;
  price: number;
  /**
   * 10.177 — the shop explicitly says it has no selling price yet. `price` must then be 0.
   * A new SKU is stored unpriced with no sales surface unless one was asked for; an existing SKU
   * keeps the price it already has. Omitted or false = price is the real figure, as always.
   */
  selling_price_unset?: boolean | null;
  keywords?: string[];
  active?: boolean;
  barcode?: string | null;
  image_url?: string | null;
  description?: string | null;
  cost_price?: number | null;
  weight_grams?: number | null;
  category?: string | null;
  brand?: string | null;
  /** Positive declarations only; absence is not proof of allergen safety. */
  allergen_codes?: FoodAllergenCode[] | null;
  allergen_information_provided?: boolean | null;
  /** Shop-maintained menu labels, not third-party certifications. */
  dietary_tags?: DietaryTag[] | null;
  food_safety_note?: string | null;
  medicine_label?: MedicineLabel | null;
  image_urls?: string[] | null;
  /**
   * ประเภท VAT (7.88) — 'V' = คิด VAT · 'N' = ยกเว้น VAT · 'UNKNOWN' = ยังไม่ระบุ
   *
   * คอลัมน์นี้มีมาตั้งแต่ 7.88 และถูกอ่านตอนออกใบกำกับ/ยื่น e-Tax แต่ไม่มีที่ไหน
   * เขียนได้เลย ร้านที่จด VAT จึงติด blocker "ยังไม่ระบุประเภท VAT" ที่
   * /admin/pos-readiness ตลอดไปโดยไม่มีปุ่มให้กดแก้
   *
   * ไม่ส่งมา = ไม่แตะค่าเดิม (สำคัญ: bulk import ที่ไม่มีคอลัมน์นี้ต้องไม่รีเซ็ต
   * สินค้าที่ตั้งค่าไว้แล้วกลับเป็น UNKNOWN)
   */
  vat_category?: VatCategory | null;
  /**
   * ขั้นราคาส่ง (8.1) — ส่งมา = แทนที่ทั้งชุด · ไม่ส่ง = ไม่แตะของเดิม
   *
   * เหตุผลเดียวกับ vat_category: ตัวนำเข้าและฟอร์มเก่าที่ไม่รู้จักฟิลด์นี้ต้องไม่
   * ล้างขั้นราคาที่ร้านตั้งไว้ทิ้งตอนกดบันทึก
   */
  price_tiers?: PriceTier[] | null;
  /** UI creation preset only; authoritative behavior is stored in policy/surfaces. */
  creation_template?: "QUICK_MENU" | "PREPARED_MENU" | "READY_GOOD" | "INGREDIENT" | "GENERAL" | null;
  /** Explicit catalog surfaces. Sending an empty array creates an internal-only item. */
  sales_surfaces?: ProductSalesSurface[] | null;
  /** Catalog variants can exist without positive branch stock. */
  variant_codes?: string[] | null;
  /** Optional initial policy for a newly created draft. */
  stock_policy?: "DIRECT" | "PACK" | "BUNDLE" | "WEIGHTED" | "RECIPE" | "SERIALIZED" | "NON_STOCK" | null;
  /** Initial inventory unit for a new draft; later changes go through Stock Models. */
  base_unit?: string | null;
  /**
   * สถานีครัวของเมนู (9.40) — กระดานครัวจัดกลุ่มด้วยคีย์นี้ และ SLA (9.53) ตั้งค่าต่อสถานี
   *
   * ไม่ส่งมา = คงค่าเดิม (กฎเดียวกับ vat_category) · ส่งสตริงว่าง = ล้างสถานี
   * แก้ได้ทั้งตอนสร้างและตอนแก้ไข ต่างจาก stock_policy/base_unit ที่มีผลเฉพาะของใหม่
   * เพราะสถานีเป็นข้อมูลที่ร้านสลับไปมาได้ตลอด ไม่มี dependency ให้ตรวจ
   */
  kitchen_station?: string | null;
  /**
   * ทางใหม่ตั้งแต่ `9.54` — ฟอร์มเลือกจากรายการสถานีจริง ส่ง id มา ชื่อเป็นค่าที่ derive
   * ส่งมาคู่กับ `kitchen_station` ได้ แต่ **id ชนะเสมอ** (ชื่อคือสำเนา ไม่ใช่ความจริง)
   */
  kitchen_station_id?: string | null;
  /** Explicit per-save confirmation; the shop-level opt-in is checked again in PostgreSQL. */
  confirm_barcode_master?: boolean | null;
};

function normalizePriceTiers(input: PriceTier[]): PriceTier[] {
  const normalized: PriceTier[] = [];
  const seen = new Set<string>();

  for (const tier of input) {
    const rawMinQty = Number(tier?.minQty);
    if (!Number.isInteger(rawMinQty) || rawMinQty < 2) {
      throw new Error("ขั้นต่ำราคาส่งต้องเป็นจำนวนเต็มตั้งแต่ 2 ขึ้นไป");
    }
    const scope = tier?.scope ?? "PER_VARIANT_FIXED";
    if (scope !== "PER_VARIANT_FIXED" && scope !== "CROSS_VARIANT_PERCENT") {
      throw new Error("รูปแบบราคาส่งไม่ถูกต้อง");
    }

    if (scope === "PER_VARIANT_FIXED") {
      const size = typeof tier?.size === "string" && tier.size.trim() ? tier.size.trim() : null;
      const ruleKey = `${scope}\u0000${size ?? ""}\u0000${rawMinQty}`;
      if (seen.has(ruleKey)) {
        throw new Error(`ราคาส่งขั้นต่ำ ${rawMinQty} ของไซซ์ ${size ?? "ทุกไซซ์"} ซ้ำกัน`);
      }
      seen.add(ruleKey);
      if (tier?.unitPrice == null) {
        throw new Error(`ราคาส่งที่ขั้นต่ำ ${rawMinQty} ห้ามว่าง`);
      }
      const unitPrice = Math.round(Number(tier?.unitPrice) * 100) / 100;
      if (!Number.isFinite(unitPrice) || unitPrice < 0) {
        throw new Error(`ราคาส่งที่ขั้นต่ำ ${rawMinQty} ไม่ถูกต้อง`);
      }
      normalized.push({ minQty: rawMinQty, scope, size, unitPrice, discountPct: null });
      continue;
    }

    if (typeof tier?.size === "string" && tier.size.trim()) {
      throw new Error("ราคาส่งแบบรวมทุกไซซ์ห้ามระบุไซซ์เฉพาะ");
    }
    const ruleKey = `${scope}\u0000\u0000${rawMinQty}`;
    if (seen.has(ruleKey)) throw new Error(`ขั้นต่ำราคาส่งรวมทุกไซซ์ ${rawMinQty} ซ้ำกัน`);
    seen.add(ruleKey);
    const discountPct = Math.round(Number(tier?.discountPct) * 10_000) / 10_000;
    if (!Number.isFinite(discountPct) || discountPct <= 0 || discountPct > 100) {
      throw new Error(`เปอร์เซ็นต์ส่วนลดที่ขั้นต่ำ ${rawMinQty} ต้องมากกว่า 0 และไม่เกิน 100`);
    }
    normalized.push({ minQty: rawMinQty, scope, size: null, unitPrice: null, discountPct });
  }

  return normalized;
}

function normalizeImageUrls(input: UpsertProductInput): string[] {
  const raw = Array.isArray(input.image_urls)
    ? input.image_urls
    : input.image_url
      ? [input.image_url]
      : [];

  const seen = new Set<string>();
  const urls: string[] = [];

  for (const item of raw) {
    const url = typeof item === "string" ? item.trim() : "";
    if (!url || seen.has(url)) continue;
    seen.add(url);
    urls.push(url);
  }

  return urls;
}

function extractFileIdFromUrl(url: string): number | null {
  const match = url.match(/\/api\/files\/(\d+)(?:$|[/?#])/);
  if (!match) return null;
  const fileId = Number(match[1]);
  return Number.isInteger(fileId) && fileId > 0 ? fileId : null;
}

export async function listProductImages(tenantId: string, sku: string): Promise<ProductImage[]> {
  const res = await query<{ file_id: number }>(
    `SELECT file_id
       FROM bms_product_images
      WHERE tenant_id = $1 AND product_sku = $2
      ORDER BY sort_order, id`,
    [tenantId, sku]
  );

  return res.rows.map((row) => ({
    id: row.file_id,
    url: buildFileUrlById(row.file_id),
  }));
}

/**
 * รูปหลักของสินค้าหลาย SKU ในคำสั่งเดียว (ไว้ให้หน้าร้าน/POS แสดงรูปย่อ)
 *
 * ลำดับความสำคัญเหมือน mapPublicProductCards เป๊ะ ๆ: `bms_products.image_url`
 * (คอลัมน์ปกเดิม) มาก่อน แล้วค่อยแกลเลอรี `bms_product_images` เรียงตาม
 * sort_order, id — ถ้าสองที่เรียงไม่เหมือนกัน สินค้าตัวเดียวจะมีรูป "หลัก"
 * คนละใบระหว่างหน้าร้านกับหน้าเคาน์เตอร์ ซึ่งอ่านเป็นสินค้าคนละตัวได้
 *
 * รูปสินค้าถูกอัปโหลดเป็น visibility `public` เสมอ (products/upload/route.ts)
 * จึงเปิดผ่าน /api/files/:id ได้โดยไม่ต้องมี session — เครื่องขายที่ยืนยันตัวตน
 * ด้วย device token จึงโหลดรูปได้ ไม่ต้องมี route เสิร์ฟรูปแยก
 */
export async function listPrimaryProductImages(
  tenantId: string,
  skus: string[]
): Promise<Map<string, string>> {
  const unique = Array.from(new Set(skus.filter((sku) => sku.trim().length > 0)));
  if (unique.length === 0) return new Map();

  const res = await query<{ sku: string; image_url: string | null; file_id: number | null }>(
    `SELECT p.sku,
            p.image_url,
            gallery.file_id
       FROM bms_products p
       LEFT JOIN LATERAL (
         SELECT gi.file_id
           FROM bms_product_images gi
          WHERE gi.tenant_id = p.tenant_id AND gi.product_sku = p.sku
          ORDER BY gi.sort_order, gi.id
          LIMIT 1
       ) gallery ON TRUE
      WHERE p.tenant_id = $1 AND p.sku = ANY($2::text[])`,
    [tenantId, unique]
  );

  const bySku = new Map<string, string>();
  for (const row of res.rows) {
    const legacy = typeof row.image_url === "string" && row.image_url.trim().length > 0
      ? row.image_url.trim()
      : null;
    const gallery = row.file_id ? buildFileUrlById(row.file_id) : null;
    const primary = legacy ?? gallery;
    if (primary) bySku.set(row.sku, primary);
  }
  return bySku;
}

/**
 * Public, read-only product lookup by tenant slug.
 * Exposes sale-safe fields only and never returns inactive tenants/products,
 * cost price, reserved stock, or admin URLs.
 */
export async function getPublicProduct(tenantSlug: string, sku: string): Promise<PublicProduct | null> {
  const slug = tenantSlug.trim().toLowerCase();
  const productSku = sku.trim();
  if (!slug || !productSku || slug.length > 120 || productSku.length > 200) return null;

  const res = await query<any>(
    `SELECT p.tenant_id, p.sku, p.name, p.price, p.image_url, p.description,
            p.category, p.brand, p.allergen_codes, p.allergen_information_provided,
            p.dietary_tags, p.food_safety_note, p.updated_at,
            t.name AS tenant_name, t.slug AS tenant_slug,
            sp.logo_url, sp.storefront_theme_color, sp.website, sp.phone, sp.currency,
            COALESCE(sp.business_archetype, '') <> 'restaurant'
              AND EXISTS (SELECT 1 FROM bms_product_sales_surfaces order_surface
              WHERE order_surface.tenant_id = p.tenant_id AND order_surface.product_sku = p.sku
                AND order_surface.surface = 'ONLINE_ORDER' AND order_surface.enabled) AS orderable
       FROM bms_products p
       JOIN bms_tenants t ON t.id = p.tenant_id
       LEFT JOIN bms_store_profile sp ON sp.tenant_id = p.tenant_id
      WHERE t.slug = $1
        AND t.active = TRUE
        AND p.sku = $2
        AND p.active = TRUE
        AND EXISTS (
          SELECT 1 FROM bms_product_sales_surfaces surface
           WHERE surface.tenant_id = p.tenant_id AND surface.product_sku = p.sku
             AND surface.surface = 'PUBLIC_STOREFRONT' AND surface.enabled
        )
      LIMIT 1`,
    [slug, productSku]
  );
  const row = res.rows[0];
  if (!row) return null;

  const requestedOrderable = row.orderable === true;
  const [gallery, allVariants, packs, orderLocationId] = await Promise.all([
    listProductImages(row.tenant_id, row.sku),
    listVariants(row.tenant_id, row.sku),
    query<{ size: string | null; pack_code: string; unit_name: string; base_qty: number }>(
      `SELECT size, pack_code, unit_name, base_qty FROM bms_product_packs
        WHERE tenant_id=$1 AND product_sku=$2 AND active AND upper(pack_code) <> 'BASE'
        ORDER BY size NULLS FIRST, base_qty, pack_code LIMIT 40`, [row.tenant_id, row.sku]
    ),
    requestedOrderable ? findDefaultLocationId(row.tenant_id) : Promise.resolve(null),
  ]);
  const orderable = requestedOrderable && Boolean(orderLocationId);
  // Retail orders reserve the default branch. Show that branch's availability
  // and current base price for products that can enter this cart.
  const onSale = allVariants.filter((variant) => !variant.switched_off);
  const branchVariants = requestedOrderable
    ? onSale.filter((variant) => variant.location_id === orderLocationId)
    : onSale;
  const variants = await Promise.all(branchVariants.map(async (variant) => ({
    ...variant,
    price: orderLocationId
      ? (await getVariantBasePrice(row.tenant_id, row.sku, variant.size, orderLocationId)) ?? Number(variant.price)
      : Number(variant.price),
  })));
  const variantPrices = variants.map((variant) => Number(variant.price));
  const minPrice = variantPrices.length ? Math.min(...variantPrices) : Number(row.price);
  const maxPrice = variantPrices.length ? Math.max(...variantPrices) : Number(row.price);
  const images = Array.from(new Set([
    row.image_url,
    ...gallery.map((image) => image.url),
  ].filter((url): url is string => typeof url === "string" && url.trim().length > 0)));
  const currency = String(row.currency || "THB").trim().toUpperCase();

  return {
    shop: {
      name: row.tenant_name,
      slug: row.tenant_slug,
      logoUrl: row.logo_url ?? null,
      storefrontThemeColor: row.storefront_theme_color ?? null,
      website: row.website ?? null,
      phone: row.phone ?? null,
      currency: /^[A-Z]{3}$/.test(currency) ? currency : "THB",
    },
    product: {
      sku: row.sku,
      name: row.name,
      price: minPrice,
      maxPrice,
      description: row.description ?? null,
      category: row.category ?? null,
      brand: row.brand ?? null,
      allergen_codes: row.allergen_codes ?? [],
      allergen_information_provided: row.allergen_information_provided === true,
      dietary_tags: row.dietary_tags ?? [],
      food_safety_note: row.food_safety_note ?? null,
      images,
      variants: variants.map((variant) => ({
        size: variant.size,
        available: variant.usable_stock ?? 0,
        price: Number(variant.price),
      })),
      orderable,
      packs: packs.rows.map((pack) => ({ size: pack.size, packCode: pack.pack_code,
        unitName: pack.unit_name, baseQty: Number(pack.base_qty) })),
      updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : (row.updated_at ?? null),
    },
  };
}

export async function listPublicRelatedProducts(
  tenantSlug: string,
  currentSku: string,
  opts: { category?: string | null; brand?: string | null; limit?: number } = {}
): Promise<PublicProductCard[]> {
  const slug = tenantSlug.trim().toLowerCase();
  const sku = currentSku.trim();
  const limit = Math.min(Math.max(opts.limit ?? 3, 1), 8);
  if (!slug || !sku || slug.length > 120 || sku.length > 200) return [];

  const runQuery = async (filters: { category?: string | null; brand?: string | null }) => {
    const conds = [
      "t.slug = $1",
      "t.active = TRUE",
      "p.active = TRUE",
      `EXISTS (
        SELECT 1 FROM bms_product_sales_surfaces surface
         WHERE surface.tenant_id = p.tenant_id AND surface.product_sku = p.sku
           AND surface.surface = 'PUBLIC_STOREFRONT' AND surface.enabled
      )`,
      "p.sku <> $2",
    ];
    const params: any[] = [slug, sku];

    if (filters.category?.trim()) {
      params.push(filters.category.trim());
      conds.push(`p.category = $${params.length}`);
    }
    if (filters.brand?.trim()) {
      params.push(filters.brand.trim());
      conds.push(`p.brand = $${params.length}`);
    }

    const limitPos = params.length + 1;
    const where = conds.join(" AND ");
    return query<{
      tenant_id: string;
      sku: string;
      name: string;
      price: string;
      image_url: string | null;
      category: string | null;
      brand: string | null;
      available: string;
    }>(
      `SELECT p.tenant_id, p.sku, p.name, p.price, p.image_url, p.category, p.brand,
              COALESCE(SUM(${usableStockSql('i')}), 0)::text AS available
         FROM bms_products p
         JOIN bms_tenants t ON t.id = p.tenant_id
         LEFT JOIN bms_store_profile sp ON sp.tenant_id = p.tenant_id
         LEFT JOIN LATERAL (
           SELECT id FROM bms_locations
            WHERE tenant_id = p.tenant_id AND active
            ORDER BY (code = 'MAIN') DESC, is_head_office DESC, created_at
            LIMIT 1
         ) order_location ON TRUE
         LEFT JOIN bms_inventory i
           ON i.tenant_id = p.tenant_id
          AND i.product_sku = p.sku
          AND (sp.business_archetype = 'restaurant' OR i.location_id = order_location.id)
        WHERE ${where}
        GROUP BY p.tenant_id, p.sku, p.name, p.price, p.image_url, p.category, p.brand
        ORDER BY COALESCE(SUM(${usableStockSql('i')}), 0) DESC, p.name
        LIMIT $${limitPos}`,
      [...params, limit]
    );
  };

  const res = await runQuery({ category: opts.category, brand: opts.brand });
  const picked = res.rows.length > 0 || (!opts.category && !opts.brand)
    ? res.rows
    : (await runQuery({})).rows;

  return mapPublicProductCards(picked);
}

function normalizeCurrency(value: unknown) {
  const currency = String(value || "THB").trim().toUpperCase();
  return /^[A-Z]{3}$/.test(currency) ? currency : "THB";
}

export async function listPublicShops(limit = 24): Promise<PublicShopCard[]> {
  const safeLimit = Math.min(Math.max(limit, 1), 60);
  const res = await query<{
    slug: string;
    name: string;
    logo_url: string | null;
    storefront_theme_color: string | null;
    website: string | null;
    phone: string | null;
    currency: string | null;
    product_count: string;
    updated_at: Date | string | null;
  }>(
    `SELECT t.slug,
            t.name,
            sp.logo_url,
            sp.storefront_theme_color,
            sp.website,
            sp.phone,
            sp.currency,
            COUNT(p.sku)::text AS product_count,
            MAX(p.updated_at) AS updated_at
       FROM bms_tenants t
       JOIN bms_products p
         ON p.tenant_id = t.id
        AND p.active = TRUE
        AND EXISTS (
          SELECT 1 FROM bms_product_sales_surfaces surface
           WHERE surface.tenant_id = p.tenant_id AND surface.product_sku = p.sku
             AND surface.surface = 'PUBLIC_STOREFRONT' AND surface.enabled
        )
       LEFT JOIN bms_store_profile sp
         ON sp.tenant_id = t.id
      WHERE t.active = TRUE
      GROUP BY t.slug, t.name, sp.logo_url, sp.storefront_theme_color, sp.website, sp.phone, sp.currency
      ORDER BY MAX(p.updated_at) DESC NULLS LAST, t.name
      LIMIT $1`,
    [safeLimit]
  );

  return res.rows.map((row) => ({
    slug: row.slug,
    name: row.name,
    logoUrl: row.logo_url ?? null,
    storefrontThemeColor: row.storefront_theme_color ?? null,
    website: row.website ?? null,
    phone: row.phone ?? null,
    currency: normalizeCurrency(row.currency),
    productCount: Math.max(0, Number(row.product_count) || 0),
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : (row.updated_at ?? null),
  }));
}

export async function getPublicShop(tenantSlug: string): Promise<PublicShop | null> {
  const slug = tenantSlug.trim().toLowerCase();
  if (!slug || slug.length > 120) return null;

  const res = await query<{
    slug: string;
    name: string;
    logo_url: string | null;
    storefront_theme_color: string | null;
    website: string | null;
    phone: string | null;
    currency: string | null;
    product_count: string;
    updated_at: Date | string | null;
    business_archetype: string | null;
    has_active_location: boolean;
  }>(
    `SELECT t.slug,
            t.name,
            sp.logo_url,
            sp.storefront_theme_color,
            sp.website,
            sp.phone,
            sp.currency,
            sp.business_archetype,
            EXISTS (SELECT 1 FROM bms_locations loc WHERE loc.tenant_id=t.id AND loc.active) AS has_active_location,
            COUNT(p.sku)::text AS product_count,
            MAX(p.updated_at) AS updated_at
       FROM bms_tenants t
       LEFT JOIN bms_store_profile sp
         ON sp.tenant_id = t.id
       LEFT JOIN bms_products p
         ON p.tenant_id = t.id
        AND p.active = TRUE
        AND EXISTS (
          SELECT 1 FROM bms_product_sales_surfaces surface
           WHERE surface.tenant_id = p.tenant_id AND surface.product_sku = p.sku
             AND surface.surface = 'PUBLIC_STOREFRONT' AND surface.enabled
        )
      WHERE t.slug = $1
        AND t.active = TRUE
      GROUP BY t.id, t.slug, t.name, sp.logo_url, sp.storefront_theme_color, sp.website, sp.phone, sp.currency, sp.business_archetype
      LIMIT 1`,
    [slug]
  );
  const row = res.rows[0];
  if (!row) return null;

  return {
    slug: row.slug,
    name: row.name,
    logoUrl: row.logo_url ?? null,
    storefrontThemeColor: row.storefront_theme_color ?? null,
    website: row.website ?? null,
    phone: row.phone ?? null,
    currency: normalizeCurrency(row.currency),
    productCount: Math.max(0, Number(row.product_count) || 0),
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : (row.updated_at ?? null),
    retailCartEnabled: row.business_archetype !== "restaurant" && row.has_active_location,
  };
}

export async function listPublicProducts(
  tenantSlug: string,
  opts: { limit?: number } = {}
): Promise<PublicProductCard[]> {
  const slug = tenantSlug.trim().toLowerCase();
  const limit = Math.min(Math.max(opts.limit ?? 48, 1), 120);
  if (!slug || slug.length > 120) return [];

  const res = await query<{
    tenant_id: string;
    sku: string;
    name: string;
    price: string;
    image_url: string | null;
    category: string | null;
    brand: string | null;
    available: string;
  }>(
    `SELECT p.tenant_id,
            p.sku,
            p.name,
            p.price,
            p.image_url,
            p.category,
            p.brand,
            COALESCE(SUM(${usableStockSql('i')}), 0)::text AS available
       FROM bms_products p
       JOIN bms_tenants t
         ON t.id = p.tenant_id
       LEFT JOIN bms_store_profile sp ON sp.tenant_id = p.tenant_id
       LEFT JOIN LATERAL (
         SELECT id FROM bms_locations
          WHERE tenant_id = p.tenant_id AND active
          ORDER BY (code = 'MAIN') DESC, is_head_office DESC, created_at
          LIMIT 1
       ) order_location ON TRUE
       LEFT JOIN bms_inventory i
         ON i.tenant_id = p.tenant_id
        AND i.product_sku = p.sku
        AND (sp.business_archetype = 'restaurant' OR i.location_id = order_location.id)
      WHERE t.slug = $1
        AND t.active = TRUE
        AND p.active = TRUE
        AND EXISTS (
          SELECT 1 FROM bms_product_sales_surfaces surface
           WHERE surface.tenant_id = p.tenant_id AND surface.product_sku = p.sku
             AND surface.surface = 'PUBLIC_STOREFRONT' AND surface.enabled
        )
      GROUP BY p.tenant_id, p.sku, p.name, p.price, p.image_url, p.category, p.brand, p.updated_at
      ORDER BY p.updated_at DESC NULLS LAST, p.name
      LIMIT $2`,
    [slug, limit]
  );

  return mapPublicProductCards(res.rows);
}

async function mapPublicProductCards(rows: Array<{
  tenant_id: string;
  sku: string;
  name: string;
  price: string;
  image_url: string | null;
  category: string | null;
  brand: string | null;
  available: string;
}>): Promise<PublicProductCard[]> {
  if (rows.length === 0) return [];

  const tenantId = rows[0]!.tenant_id;
  const skus = rows.map((row) => row.sku);
  const galleryRes = await query<{ product_sku: string; file_id: number }>(
    `SELECT product_sku, file_id
       FROM bms_product_images
      WHERE tenant_id = $1
        AND product_sku = ANY($2::text[])
      ORDER BY product_sku, sort_order, id`,
    [tenantId, skus]
  );
  const priceRes = await query<{ product_sku: string; min_price: string; max_price: string }>(
    `SELECT i.product_sku,
            MIN(COALESCE(sized.price, shared.price, p.price))::text AS min_price,
            MAX(COALESCE(sized.price, shared.price, p.price))::text AS max_price
       FROM bms_inventory i
       JOIN bms_products p ON p.tenant_id = i.tenant_id AND p.sku = i.product_sku
       LEFT JOIN bms_product_packs sized
         ON sized.tenant_id = i.tenant_id AND sized.product_sku = i.product_sku
        AND sized.size = i.size AND sized.is_base AND sized.active
       LEFT JOIN bms_product_packs shared
         ON shared.tenant_id = i.tenant_id AND shared.product_sku = i.product_sku
        AND shared.size IS NULL AND shared.is_base AND shared.active
      WHERE i.tenant_id = $1 AND i.product_sku = ANY($2::text[])
      GROUP BY i.product_sku`,
    [tenantId, skus]
  );
  const pricesBySku = new Map(priceRes.rows.map((row) => [
    row.product_sku,
    { min: Number(row.min_price), max: Number(row.max_price) },
  ]));

  const galleryMap = new Map<string, string[]>();
  for (const row of galleryRes.rows) {
    const existing = galleryMap.get(row.product_sku) || [];
    existing.push(buildFileUrlById(row.file_id));
    galleryMap.set(row.product_sku, existing);
  }

  return rows.map((row) => {
    const images = Array.from(new Set([
      row.image_url,
      ...(galleryMap.get(row.sku) || []),
    ].filter((url): url is string => typeof url === "string" && url.trim().length > 0)));

    const range = pricesBySku.get(row.sku) ?? { min: Number(row.price), max: Number(row.price) };
    return {
      sku: row.sku,
      name: row.name,
      price: range.min,
      maxPrice: range.max,
      imageUrl: images[0] ?? null,
      images,
      category: row.category ?? null,
      brand: row.brand ?? null,
      available: Math.max(0, Number(row.available) || 0),
    };
  });
}

export type NormalizedProductFields = {
  sku: string;
  name: string;
  price: number;
  sellingPriceUnset: boolean;
  keywords: string[];
  active: boolean | null;
  barcode: string | null;
  description: string | null;
  category: string | null;
  brand: string | null;
  allergenCodes: FoodAllergenCode[] | null;
  allergenInformationProvided: boolean | null;
  dietaryTags: DietaryTag[] | null;
  /** null = omitted/preserve; empty string = clear. */
  foodSafetyNote: string | null;
  medicineLabel: MedicineLabel | null;
  costPrice: number | null;
  weightGrams: number | null;
  /** null = ผู้เรียกไม่ได้ส่งมา → คงค่าเดิมในฐาน (ไม่ใช่ตั้งเป็น UNKNOWN) */
  vatCategory: VatCategory | null;
};

/**
 * แยก validate/normalize field ล้วนๆ ออกจาก upsertProduct (ไม่แตะ DB) เพื่อให้ bulk import
 * ใช้ validate ตัวเดียวกันทั้ง preview (dry-run) และ commit ไม่ให้ 2 เส้นทาง drift กัน
 */
export function validateProductFields(input: UpsertProductInput): NormalizedProductFields {
  const sku = input.sku.trim();
  const name = input.name.trim();
  const price = Number(input.price);
  if (!sku) throw new Error("คอลัมน์ SKU ห้ามว่าง — กรอกรหัสสินค้าที่ไม่ซ้ำกันในไฟล์");
  if (!name) throw new Error("คอลัมน์ ชื่อสินค้า ห้ามว่าง");
  if (!Number.isFinite(price) || price < 0) throw new Error("คอลัมน์ ราคาขาย ต้องเป็นตัวเลข 0 ขึ้นไป และไม่ใส่สัญลักษณ์เงินตรา");
  // bms_products.price is NUMERIC(12,2). Reject sub-satang values before Postgres rounds them.
  if (Math.abs(price * 100 - Math.round(price * 100)) > 1e-8) {
    throw new Error("คอลัมน์ ราคาขาย รองรับทศนิยมไม่เกิน 2 ตำแหน่ง (สตางค์)");
  }
  const sellingPriceUnset = input.selling_price_unset === true;
  if (sellingPriceUnset && price !== 0) {
    throw new Error("ระบุว่ายังไม่มีราคาขาย แต่ส่งราคามาด้วย — เลือกอย่างใดอย่างหนึ่ง");
  }

  const keywords = (input.keywords ?? []).map((k) => k.trim().toLowerCase()).filter(Boolean);
  // Omitted active is resolved inside the upsert: new products are safe drafts,
  // while an older caller updating a product preserves its current lifecycle.
  const active = input.active == null ? null : Boolean(input.active);
  const barcode = input.barcode?.trim() || null;
  const description = input.description?.trim() || null;
  const category = input.category?.trim() || null;
  const brand = input.brand?.trim() || null;
  const allergenCodes = normalizeFoodAllergenCodes(input.allergen_codes);
  const dietaryTags = normalizeDietaryTags(input.dietary_tags);
  const allergenInformationProvided = input.allergen_information_provided == null
    ? null
    : Boolean(input.allergen_information_provided);
  const foodSafetyNote = input.food_safety_note === undefined
    ? null
    : String(input.food_safety_note ?? "").trim().slice(0, 500);
  const medicineLabel = normalizeMedicineLabel(input.medicine_label);
  let costPrice: number | null = null;
  if (input.cost_price != null && input.cost_price !== ("" as any)) {
    costPrice = Number(input.cost_price);
    if (!Number.isFinite(costPrice) || costPrice < 0) throw new Error("คอลัมน์ ต้นทุน ต้องเป็นตัวเลข 0 ขึ้นไป หรือเว้นว่าง");
    if (Math.abs(costPrice * 100 - Math.round(costPrice * 100)) > 1e-8) {
      throw new Error("คอลัมน์ ต้นทุน รองรับทศนิยมไม่เกิน 2 ตำแหน่ง (สตางค์)");
    }
  }

  // น้ำหนัก (กรัม) — ไม่บังคับ; null = ยังไม่ได้กรอก (ต่างจาก 0) → ค่าส่งตามน้ำหนัก
  // จะไม่ถูกคิดและ quoteShipping() จะเตือนแทนการเดาน้ำหนัก
  let weightGrams: number | null = null;
  if (input.weight_grams != null && input.weight_grams !== ("" as any)) {
    weightGrams = Number(input.weight_grams);
    if (!Number.isSafeInteger(weightGrams) || weightGrams < 0) throw new Error("น้ำหนักต้องเป็นจำนวนเต็มกรัมตั้งแต่ 0 ขึ้นไป");
    if (weightGrams > 2_000_000) throw new Error("น้ำหนักเกินความเป็นจริง (สูงสุด 2,000 กก.)");
  }

  // ค่าที่ไม่รู้จักถือว่า "ไม่ได้ส่งมา" ไม่ใช่ throw — bulk import ที่มีคอลัมน์ว่าง
  // หรือพิมพ์ผิดหนึ่งแถวต้องไม่ทำให้ทั้งไฟล์ล้ม แต่ก็ต้องไม่เขียนค่าเพี้ยนลงฐาน
  const rawVat = typeof input.vat_category === "string" ? input.vat_category.trim().toUpperCase() : "";
  const vatCategory: VatCategory | null =
    rawVat === "V" || rawVat === "N" || rawVat === "UNKNOWN" ? (rawVat as VatCategory) : null;

  return {
    sku, name, price, sellingPriceUnset, keywords, active, barcode, description, category, brand,
    costPrice, weightGrams, vatCategory, allergenCodes, allergenInformationProvided,
    dietaryTags, foodSafetyNote, medicineLabel,
  };
}

export type NormalizedProductConfigurationFields = {
  templateDefaults: ReturnType<typeof productTemplateDefaults>;
  requestedSurfaces: ProductSalesSurface[] | null;
  requestedVariants: string[] | null;
  requestedPolicy: "DIRECT" | "PACK" | "BUNDLE" | "WEIGHTED" | "RECIPE" | "SERIALIZED" | "NON_STOCK";
  requestedBaseUnit: string;
};

/** Pure validation shared by import preview and the transactional upsert. */
export function validateProductConfigurationFields(
  input: UpsertProductInput
): NormalizedProductConfigurationFields {
  const rawTemplate = String(input.creation_template ?? "").trim().toUpperCase();
  if (rawTemplate && !["QUICK_MENU", "PREPARED_MENU", "READY_GOOD", "INGREDIENT", "GENERAL"].includes(rawTemplate)) {
    throw new Error(`คอลัมน์ รูปแบบสินค้า ไม่รองรับค่า "${rawTemplate}" — ใช้ GENERAL, QUICK_MENU, PREPARED_MENU, READY_GOOD หรือ INGREDIENT`);
  }
  const templateDefaults = productTemplateDefaults(rawTemplate || null);
  const requestedSurfaces = Array.isArray(input.sales_surfaces)
    ? normalizeProductSalesSurfaces(input.sales_surfaces)
    : null;
  const requestedVariants = Array.isArray(input.variant_codes)
    ? Array.from(new Set(input.variant_codes.map(normalizeProductVariantCode)))
    : null;
  const requestedPolicy = String(input.stock_policy ?? templateDefaults.stockPolicy).trim().toUpperCase();
  if (!["DIRECT", "PACK", "BUNDLE", "WEIGHTED", "RECIPE", "SERIALIZED", "NON_STOCK"].includes(requestedPolicy)) {
    throw new Error(`คอลัมน์ Stock Policy ไม่รองรับค่า "${requestedPolicy}" — ดูค่าที่รองรับในชีต Guide`);
  }
  const requestedBaseUnit = String(input.base_unit ?? templateDefaults.baseUnit).trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9_]{0,31}$/.test(requestedBaseUnit)) {
    throw new Error(`คอลัมน์ หน่วยฐาน ค่า "${requestedBaseUnit}" ไม่ถูกต้อง — ใช้เฉพาะ A-Z, 0-9 หรือ underscore เช่น PIECE`);
  }
  return {
    templateDefaults,
    requestedSurfaces,
    requestedVariants,
    requestedPolicy: requestedPolicy as NormalizedProductConfigurationFields["requestedPolicy"],
    requestedBaseUnit,
  };
}

/** Import cannot silently ignore a requested change to an existing stock model. */
export function assertProductImportStockConfiguration(
  input: UpsertProductInput,
  current: { stock_policy: string | null; base_unit: string | null }
): void {
  const configuration = validateProductConfigurationFields(input);
  if ((input.stock_policy != null || input.creation_template != null)
    && configuration.requestedPolicy !== (current.stock_policy ?? "DIRECT")) {
    throw new Error("คอลัมน์ Stock Policy / รูปแบบสินค้า ไม่ตรงกับ SKU เดิม — เปลี่ยนที่หน้ารูปแบบสต็อกก่อน หรือเว้นสองช่องนี้ว่างเพื่อคงค่าเดิม");
  }
  if (input.base_unit != null && configuration.requestedBaseUnit !== (current.base_unit ?? "PIECE")) {
    throw new Error("คอลัมน์ หน่วยฐาน ไม่ตรงกับ SKU เดิม — เปลี่ยนที่หน้ารูปแบบสต็อกก่อน หรือเว้นช่องนี้ว่างเพื่อคงค่าเดิม");
  }
}

export async function upsertProduct(
  tenantId: string,
  input: UpsertProductInput,
  editorId?: string | number | null,
  revisionId?: string | null,
  transaction?: PoolClient,
  options: { importMode?: boolean } = {}
): Promise<ProductRowFull> {
  const {
    sku, name, price, sellingPriceUnset, keywords, barcode, description, category, brand, costPrice, weightGrams,
    vatCategory, allergenCodes, allergenInformationProvided, dietaryTags, foodSafetyNote, medicineLabel,
  } = validateProductFields(input);
  const normalizedPriceTiers = Array.isArray(input.price_tiers)
    ? normalizePriceTiers(input.price_tiers)
    : null;
  const imageUrls = normalizeImageUrls(input);
  const imageUrl = imageUrls[0] ?? (input.image_url?.trim() || null);
  const providedFields = Object.keys(input).filter((key) => input[key as keyof UpsertProductInput] !== undefined);
  const imagesProvided = input.image_url !== undefined || input.image_urls !== undefined;
  if (imagesProvided) providedFields.push("images");
  const { templateDefaults, requestedSurfaces, requestedVariants, requestedPolicy, requestedBaseUnit } =
    validateProductConfigurationFields(input);

  const client = transaction ?? await getClient();
  try {
    if (!transaction) await beginTenantTx(client, tenantId, { editorId, revisionId });

    // ล็อกแถว tenant ก่อนเช็ค quota กันสอง request สร้างสินค้าใหม่พร้อมกันแล้วเกินแพ็กเกจ
    // (เดิมเช็ค quota แยก connection นอก transaction — race ได้ถ้าสร้างพร้อมกันตอนใกล้เต็มโควตา)
    await client.query(`SELECT id FROM bms_tenants WHERE id = $1 FOR UPDATE`, [tenantId]);

    // Scan suggestions are not authority. Recheck other products AND their pack codes at save.
    if (barcode) {
      const duplicate = await client.query(
        `SELECT p.sku FROM bms_products p
          WHERE p.tenant_id = $1 AND p.sku <> $2
            AND (p.barcode = ANY($3::text[]) OR EXISTS (
              SELECT 1 FROM bms_product_packs k
               WHERE k.tenant_id = p.tenant_id AND k.product_sku = p.sku
                 AND k.barcode = ANY($3::text[])
            )) LIMIT 1`,
        [tenantId, sku, productBarcodeAliases(barcode)],
      );
      if (duplicate.rowCount) throw new Error("บาร์โค้ดซ้ำกับสินค้าอื่นในร้าน / Barcode already belongs to another product");
    }

    // quota: เฉพาะสินค้าใหม่ (sku ยังไม่มีในร้าน) ต้องไม่เกินแพ็กเกจ
    const existing = await client.query<{ active: boolean }>(
      `SELECT active FROM bms_products WHERE tenant_id = $1 AND sku = $2`,
      [tenantId, sku]
    );
    const isNew = existing.rowCount === 0;
    if (!isNew && options.importMode) {
      // Recheck after taking the tenant lock, not just against the earlier preview.
      const policy = await client.query<{ stock_policy: string; base_unit: string }>(
        `SELECT stock_policy, base_unit FROM bms_product_stock_policies
          WHERE tenant_id = $1 AND product_sku = $2 FOR SHARE`, [tenantId, sku]
      );
      assertProductImportStockConfiguration(input, policy.rows[0] ?? { stock_policy: null, base_unit: null });
    }
    if (isNew) await enforceProductQuota(tenantId, client);
    // Lifecycle เปลี่ยนได้เฉพาะ permission-gated bmsSetProductActive/publishProduct เท่านั้น
    // ผู้ที่มี product.edit จึงใช้ upsert/import แอบเปิดหรือปิดสินค้าไม่ได้
    const effectiveActive = isNew ? false : null;

    const res = await client.query<ProductRowFull>(
      `INSERT INTO bms_products
         (tenant_id, sku, name, price, keywords, active, barcode, image_url, description, cost_price,
          category, brand, weight_grams, vat_category, allergen_codes,
          allergen_information_provided, dietary_tags, food_safety_note, medicine_label, selling_price_unset)
       VALUES ($1, $2, $3, $4, $5, COALESCE($6,FALSE), $7, $8, $9, $10, $11, $12, $13,
               COALESCE($14, 'UNKNOWN'), COALESCE($15::text[], '{}'), COALESCE($16, FALSE),
               COALESCE($17::text[], '{}'), NULLIF($18, ''), COALESCE($19::jsonb, '{}'::jsonb), $21::boolean)
       ON CONFLICT (tenant_id, sku) DO UPDATE
         SET name = EXCLUDED.name,
             -- "No selling price" never erases a price the shop already set.
             price = CASE WHEN $21::boolean THEN bms_products.price ELSE EXCLUDED.price END,
             selling_price_unset = $21::boolean AND bms_products.price = 0,
             keywords = CASE WHEN 'keywords' = ANY($20::text[]) THEN EXCLUDED.keywords ELSE bms_products.keywords END,
             active = COALESCE($6, bms_products.active),
             barcode = CASE WHEN 'barcode' = ANY($20::text[]) THEN EXCLUDED.barcode ELSE bms_products.barcode END,
             image_url = CASE WHEN 'images' = ANY($20::text[]) THEN EXCLUDED.image_url ELSE bms_products.image_url END,
             description = CASE WHEN 'description' = ANY($20::text[]) THEN EXCLUDED.description ELSE bms_products.description END,
             cost_price = CASE WHEN 'cost_price' = ANY($20::text[]) THEN EXCLUDED.cost_price ELSE bms_products.cost_price END,
             category = CASE WHEN 'category' = ANY($20::text[]) THEN EXCLUDED.category ELSE bms_products.category END,
             brand = CASE WHEN 'brand' = ANY($20::text[]) THEN EXCLUDED.brand ELSE bms_products.brand END,
             weight_grams = CASE WHEN 'weight_grams' = ANY($20::text[]) THEN EXCLUDED.weight_grams ELSE bms_products.weight_grams END,
             -- $14 IS NULL = ผู้เรียกไม่ได้ส่งมา → คงค่าเดิม · ไม่ใช้ EXCLUDED เพราะ
             -- INSERT ข้างบน COALESCE เป็น 'UNKNOWN' ไปแล้ว การอ้าง EXCLUDED จะทับ
             -- ค่าที่ตั้งไว้ของสินค้าเดิมทุกครั้งที่มีใครกดบันทึกจากฟอร์มที่ไม่มีช่องนี้
             vat_category = COALESCE($14, bms_products.vat_category),
             allergen_codes = COALESCE($15::text[], bms_products.allergen_codes),
             allergen_information_provided = COALESCE($16, bms_products.allergen_information_provided),
             dietary_tags = COALESCE($17::text[], bms_products.dietary_tags),
             food_safety_note = CASE
               WHEN $18::text IS NULL THEN bms_products.food_safety_note
               ELSE NULLIF($18, '')
             END,
             medicine_label = COALESCE($19::jsonb, bms_products.medicine_label),
             updated_at = now()
       RETURNING tenant_id, sku, name, active, price, keywords, barcode, image_url, description,
                 cost_price, category, brand, weight_grams, vat_category,
                 (selling_price_unset AND price = 0) AS selling_price_unset, allergen_codes,
                 allergen_information_provided, dietary_tags, food_safety_note, medicine_label`,
      [tenantId, sku, name, price, keywords, effectiveActive, barcode, imageUrl, description,
        costPrice, category, brand, weightGrams, vatCategory, allergenCodes,
        allergenInformationProvided, dietaryTags, foodSafetyNote,
        medicineLabel === null ? null : JSON.stringify(medicineLabel), providedFields, sellingPriceUnset]
    );

    if (isNew) {
      await client.query(
        `INSERT INTO bms_product_stock_policies (tenant_id, product_sku, stock_policy, base_unit)
         VALUES ($1,$2,$3,$4)
         ON CONFLICT (tenant_id, product_sku) DO NOTHING`,
        [tenantId, sku, requestedPolicy, requestedBaseUnit]
      );
      // `serial_tracked` derive จากนโยบายเสมอ (ดูเหตุผลเต็มใน productStockPolicies.ts)
      // ไม่มีช่องอิสระให้ตั้ง เพราะสองค่านี้พูดเรื่องเดียวกันและ POS อ่านคอลัมน์นี้
      if (requestedPolicy === "SERIALIZED") {
        await client.query(
          `UPDATE bms_products SET serial_tracked = TRUE, updated_at = now()
            WHERE tenant_id = $1 AND sku = $2`,
          [tenantId, sku]
        );
      }
    }

    // สถานีครัวเป็นข้อมูลของเมนู ไม่ใช่ของ "นโยบายสต็อก" ในสายตาคนกรอก — ก่อนหน้านี้
    // อยู่แค่ที่ /admin/stock-models ทำให้เมนูใหม่ทุกจานได้คำเตือน KITCHEN_STATION_MISSING
    // โดยฟอร์มที่เพิ่งกรอกไม่มีปุ่มแก้ (กับดักเดียวกับ vat_category ก่อน 7.88)
    // กฎเดียวกับ vat_category/price_tiers: ไม่ส่งมา = คงค่าเดิม
    //
    // ตั้งแต่ `9.54` รับได้ทั้ง `kitchen_station_id` (เลือกจากทะเบียน) และชื่อล้วนแบบเดิม
    // ซึ่งฟอร์มสินค้ายังส่งอยู่ (ตัวเลือกในฟอร์มมาจากทะเบียน แต่พิมพ์ชื่อใหม่ได้)
    // ชื่อที่ยังไม่มีแถวหลักถูกยกขึ้นเป็นสถานีระดับร้านให้อัตโนมัติ ไม่ใช่ปล่อยเป็นสตริงกำพร้า
    if (input.kitchen_station_id !== undefined || input.kitchen_station !== undefined) {
      // ตัวตัดสินอยู่ที่เดียวกับหน้ารูปแบบสต็อก (id ชนะชื่อ · ชื่อที่ยังไม่มีแถวหลักถูกยกขึ้นให้)
      const station = await resolveKitchenStationForProductInTx(client, tenantId, {
        stationId: input.kitchen_station_id,
        stationName: input.kitchen_station,
      });
      await client.query(
        `INSERT INTO bms_product_stock_policies (tenant_id, product_sku, kitchen_station, kitchen_station_id)
         VALUES ($1,$2,$3,$4)
         ON CONFLICT (tenant_id, product_sku) DO UPDATE SET
           kitchen_station = EXCLUDED.kitchen_station,
           kitchen_station_id = EXCLUDED.kitchen_station_id, updated_at = now()`,
        [tenantId, sku, station.name, station.id]
      );
    }

    // An unpriced product has nothing to sell yet, so a template must not open a channel for it:
    // that would only leave a draft nobody can publish for stock work.
    const surfaces = requestedSurfaces
      ?? (isNew ? (sellingPriceUnset ? [] : templateDefaults.surfaces) : null);
    if (surfaces) {
      await assertWeightedKgSalesSurfacesSupportedInTx(client, tenantId, sku, surfaces);
      await client.query(
        `UPDATE bms_product_sales_surfaces
            SET enabled = FALSE, updated_at = now()
          WHERE tenant_id = $1 AND product_sku = $2`,
        [tenantId, sku]
      );
      for (const surface of surfaces) {
        await client.query(
          `INSERT INTO bms_product_sales_surfaces (tenant_id, product_sku, surface, enabled)
           VALUES ($1,$2,$3,TRUE)
           ON CONFLICT (tenant_id, product_sku, surface) DO UPDATE SET
             enabled = TRUE, updated_at = now()`,
          [tenantId, sku, surface]
        );
      }
    }

    const variants = requestedVariants ?? (isNew ? ["STD"] : null);
    if (variants) {
      for (const [sortOrder, code] of variants.entries()) {
        // ฟอร์มส่งค่าที่อ่านมาจากตัวเลือกเดิมกลับมา ต้องลงที่แถวเดิมแม้ตัวพิมพ์ต่างกัน
        const storedCode = await resolveStoredVariantCodeInTx({ query: client.query.bind(client) }, tenantId, sku, code);
        await client.query(
          `INSERT INTO bms_product_variants (tenant_id, product_sku, code, sort_order)
           VALUES ($1,$2,$3,$4)
           ON CONFLICT (tenant_id, product_sku, code) DO UPDATE SET
             active = TRUE, sort_order = EXCLUDED.sort_order, updated_at = now()`,
          [tenantId, sku, storedCode, sortOrder]
        );
      }
    }

    // ขั้นราคาส่ง (8.1) — แทนที่ทั้งชุดในทรานแซกชันเดียวกับสินค้า
    // ลบแล้วใส่ใหม่ ไม่ใช่ diff ทีละแถว: ชุดเล็ก (ไม่กี่ขั้น) และการ diff เปิดช่องให้
    // ขั้นที่ถูกลบบนจอยังค้างอยู่ในฐานโดยไม่มีใครเห็น
    if (normalizedPriceTiers) {
      const requestedSizes = Array.from(new Set(
        normalizedPriceTiers
          .filter((tier) => tier.scope === "PER_VARIANT_FIXED" && tier.size != null)
          .map((tier) => tier.size as string)
      ));
      if (requestedSizes.length > 0) {
        const knownSizes = await client.query<{ size: string }>(
          `SELECT code AS size FROM bms_product_variants
            WHERE tenant_id = $1 AND product_sku = $2 AND code = ANY($3::text[])
           UNION
           SELECT DISTINCT size FROM bms_inventory
            WHERE tenant_id = $1 AND product_sku = $2 AND size = ANY($3::text[])
           UNION
           SELECT DISTINCT size FROM bms_product_packs
            WHERE tenant_id = $1 AND product_sku = $2 AND size = ANY($3::text[])`,
          [tenantId, sku, requestedSizes]
        );
        const found = new Set(knownSizes.rows.map((row) => row.size));
        const unknown = requestedSizes.filter((size) => !found.has(size));
        if (unknown.length > 0) {
          throw new Error(`ไม่พบไซซ์ของสินค้า: ${unknown.join(", ")}`);
        }
      }
      // ⚠️ ฟอร์มสินค้าแก้ **บันไดของทั้งร้าน** เท่านั้น (9.65) — ลบทั้ง SKU โดยไม่กรอง
      // `location_id IS NULL` จะล้างบันไดที่แต่ละสาขาตั้งไว้ทิ้งทุกครั้งที่มีคนกดบันทึก
      // สินค้า โดยไม่มีอะไรบนหน้าจอบอกว่าเพิ่งทำอะไรไป · บันไดรายสาขาแก้ที่หน้าของมันเอง
      await client.query(
        `DELETE FROM bms_product_price_tiers
          WHERE tenant_id = $1 AND product_sku = $2 AND location_id IS NULL`,
        [tenantId, sku]
      );
      for (const tier of normalizedPriceTiers) {
        await client.query(
          `INSERT INTO bms_product_price_tiers
             (tenant_id, product_sku, min_qty, unit_price, scope, discount_pct, size)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [tenantId, sku, tier.minQty, tier.unitPrice, tier.scope, tier.discountPct, tier.size ?? null]
        );
      }
    }

    if (imagesProvided) await client.query(
      `DELETE FROM bms_product_images WHERE tenant_id = $1 AND product_sku = $2`,
      [tenantId, sku]
    );

    const imageRows = imageUrls
      .map((url, index) => ({ fileId: extractFileIdFromUrl(url), sortOrder: index }))
      .filter((row): row is { fileId: number; sortOrder: number } => row.fileId != null);

    if (imageRows.length > 0) {
      const values = imageRows.map((_, index) => {
        const base = index * 2;
        return `($1, $2, $${base + 3}, $${base + 4})`;
      }).join(", ");

      await client.query(
        `INSERT INTO bms_product_images (tenant_id, product_sku, file_id, sort_order)
         VALUES ${values}
         ON CONFLICT (tenant_id, product_sku, file_id)
         DO UPDATE SET sort_order = EXCLUDED.sort_order`,
        [tenantId, sku, ...imageRows.flatMap((row) => [row.fileId, row.sortOrder])]
      );
    }

    if (res.rows[0]?.active) {
      const readiness = await getProductReadinessInTx(client, tenantId, sku);
      assertReadinessAllowsSaveOfActiveProduct(readiness);
    }

    await submitMasterBarcodeCandidateInTx(client, {
      actorId: editorId,
      barcode,
      name,
      brand,
      sizeText: requestedVariants?.length === 1 && requestedVariants[0] !== "STD"
        ? requestedVariants[0]
        : null,
      unitCode: requestedBaseUnit,
      categoryHint: category,
      productSku: sku,
      confirmed: input.confirm_barcode_master === true,
    });

    if (!transaction && !options.importMode) {
      await insertAuditInTx(client, {
        tenantId, actor: editorId == null ? "system" : String(editorId),
        actorKind: editorId == null ? "SYSTEM" : "STAFF", actorUserId: auditUserId(editorId),
        action: "product.upsert", target: sku, targetKind: "PRODUCT", source: "PRODUCT_SERVICE",
        meta: { fields: providedFields },
      });
    }
    if (!transaction) await client.query("COMMIT");
    return res.rows[0];
  } catch (error) {
    try {
      if (!transaction) await client.query("ROLLBACK");
    } catch {}
    throw error;
  } finally {
    if (!transaction) client.release();
  }
}

export async function setProductActive(
  tenantId: string,
  sku: string,
  active: boolean,
  editorId?: string | number | null
): Promise<boolean> {
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId, { editorId });
    const res = await client.query(
      `UPDATE bms_products SET active = $3, updated_at = now() WHERE tenant_id = $1 AND sku = $2`,
      [tenantId, sku, active]
    );
    if (res.rowCount) {
      await insertAuditInTx(client, {
        tenantId, actor: editorId == null ? "system" : String(editorId),
        actorKind: editorId == null ? "SYSTEM" : "STAFF", actorUserId: auditUserId(editorId),
        action: "product.active", target: sku, targetKind: "PRODUCT", source: "PRODUCT_SERVICE",
        meta: { active },
      });
    }
    await client.query("COMMIT");
    return (res.rowCount ?? 0) > 0;
  } catch (err) {
    try { await client.query("ROLLBACK"); } catch {}
    throw err;
  } finally {
    client.release();
  }
}

export async function setReorderPoint(
  tenantId: string, sku: string, size: string, reorderPoint: number,
  editorId?: string | number | null,
  locationIdArg?: string | null
): Promise<VariantRow> {
  const rp = Math.max(0, Math.floor(Number(reorderPoint) || 0));
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId, { editorId });
    const locationId = locationIdArg?.trim();
    if (!locationId) throw new Error("ต้องระบุสาขาที่ตั้งจุดแจ้งเตือน");
    const location = await client.query(
      `SELECT 1 FROM bms_locations WHERE tenant_id = $1 AND id = $2 AND active`,
      [tenantId, locationId]
    );
    if (!location.rowCount) throw new Error("ไม่พบสาขานี้ในร้าน หรือสาขาถูกปิดใช้งาน");
    const variant = await resolveStockVariantCodeInTx({ query: client.query.bind(client) }, tenantId, sku, size);
    const res = await client.query<VariantRow>(
      `INSERT INTO bms_inventory
         (tenant_id, location_id, product_sku, size, current_stock, reserved_stock, reorder_point)
       VALUES ($1, $5, $2, $3, 0, 0, $4)
       ON CONFLICT (tenant_id, location_id, product_sku, size) DO UPDATE
         SET reorder_point = EXCLUDED.reorder_point, updated_at = now()
       RETURNING location_id, size, current_stock, reserved_stock, quarantine_stock,
                 0::integer AS in_transit_qty, 0::integer AS transfer_lost_qty, reorder_point`,
      [tenantId, sku, variant, rp, locationId]
    );
    await insertAuditInTx(client, {
      tenantId, actor: editorId == null ? "system" : String(editorId),
      actorKind: editorId == null ? "SYSTEM" : "STAFF", actorUserId: auditUserId(editorId),
      action: "inventory.reorder_point.set", target: sku, targetKind: "INVENTORY",
      source: "PRODUCT_SERVICE", meta: { locationId, size: variant, reorderPoint: rp },
    });
    await client.query("COMMIT");
    return res.rows[0];
  } catch (err) {
    try { await client.query("ROLLBACK"); } catch {}
    throw err;
  } finally {
    client.release();
  }
}

export async function listLowStock(tenantId: string, locationId?: string | null, allowedLocationIds?: string[] | null): Promise<
  Array<VariantRow & { sku: string; name: string; available: number }>
> {
  const res = await query<any>(
    `SELECT p.sku, p.name, i.location_id, loc.name AS location_name,
            loc.branch_code, i.size, i.current_stock, i.reserved_stock,
            i.quarantine_stock, 0::integer AS in_transit_qty, 0::integer AS transfer_lost_qty, i.reorder_point,
            (i.current_stock - i.reserved_stock) AS available
       FROM bms_inventory i
       JOIN bms_products p ON p.tenant_id = i.tenant_id AND p.sku = i.product_sku
       JOIN bms_locations loc ON loc.tenant_id = i.tenant_id AND loc.id = i.location_id
      WHERE i.tenant_id = $1
        AND ($2::uuid IS NULL OR i.location_id=$2::uuid)
        AND ($3::uuid[] IS NULL OR i.location_id = ANY($3::uuid[]))
        AND (i.current_stock - i.reserved_stock) <= i.reorder_point
        AND p.active
      ORDER BY available ASC, loc.name, p.name`,
    [tenantId, locationId || null, allowedLocationIds ?? null]
  );
  return res.rows;
}

/** At most three current low-stock variants for each SKU in a bounded report ranking. */
export async function listLowStockForSkus(tenantId: string, skus: readonly string[], locationId?: string | null): Promise<
  Array<{ sku: string; location_name: string; size: string; available: number; reorder_point: number }>
> {
  if (skus.length === 0) return [];
  if (skus.length > 10) throw new Error("Too many ranked SKUs");
  const res = await query<any>(
    `SELECT sku, location_name, size, available, reorder_point FROM (
       SELECT i.product_sku AS sku, loc.name AS location_name, i.size,
              (i.current_stock - i.reserved_stock) AS available, i.reorder_point,
              ROW_NUMBER() OVER (PARTITION BY i.product_sku
                ORDER BY (i.current_stock - i.reserved_stock), loc.name, i.size) AS rank
         FROM bms_inventory i
         JOIN bms_products p ON p.tenant_id=i.tenant_id AND p.sku=i.product_sku
         JOIN bms_locations loc ON loc.tenant_id=i.tenant_id AND loc.id=i.location_id
        WHERE i.tenant_id=$1 AND i.product_sku=ANY($2::text[])
          AND ($3::uuid IS NULL OR i.location_id=$3::uuid)
          AND (i.current_stock - i.reserved_stock) <= i.reorder_point AND p.active
     ) ranked WHERE rank <= 3`,
    [tenantId, skus, locationId || null]
  );
  return res.rows;
}

/**
 * ปรับสต็อก (เติม/ลด current_stock) แบบ atomic ในร้านนั้น — upsert ไซซ์ใหม่ได้
 * ป้องกัน: current ห้ามติดลบ และห้ามต่ำกว่า reserved
 */
export async function adjustStock(
  tenantId: string, sku: string, size: string, delta: number,
  note?: string | null, actor?: string | null, editorId?: string | number | null,
  /**
   * สาขาที่ปรับ — ไม่ระบุ = สาขาเริ่มต้นของร้าน (พฤติกรรมเดิมก่อน 7.98)
   *
   * ก่อนหน้านี้พารามิเตอร์นี้ไม่มี ทั้งฟังก์ชันจึงผูกกับสาขาเริ่มต้นตายตัว แปลว่า
   * ร้านที่มีหลายสาขาปรับสต็อกสาขาอื่นไม่ได้เลย ทั้งที่ 7.84 แยก location_id ไว้แล้ว
   * และ POS แต่ละเครื่องตัดสต็อกตามสาขาตัวเอง — ยอดจึงเพี้ยนโดยไม่มีทางแก้
   */
  locationIdArg?: string | null,
  /**
   * Optional retry key (recheck 2026-12-07, K1). The same key with the same request returns the
   * first result without moving stock again; with a different request it is refused.
   */
  idempotencyKey?: string | null
): Promise<VariantRow> {
  if (!Number.isInteger(delta) || delta === 0) throw new Error("delta ต้องเป็นจำนวนเต็มที่ไม่ใช่ 0");
  // The retry fingerprint keeps its original upper-case form, so a retry started before an upgrade still replays.
  const idempotency = inventoryIdempotency("stock.adjust", idempotencyKey, {
    sku, size: size.trim().toUpperCase(), delta, locationId: locationIdArg ?? null, note: note ?? null,
  });

  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId, { editorId });
    const replay = await replayInventoryResult<VariantRow>(client, tenantId, idempotency);
    if (replay) {
      await client.query("COMMIT");
      return replay;
    }

    const prod = await client.query<{ lot_tracking: boolean; expiry_tracking: boolean }>(
      `SELECT COALESCE(policy.lot_tracking, false) AS lot_tracking,
              COALESCE(policy.expiry_tracking, false) AS expiry_tracking
         FROM bms_products p
         LEFT JOIN bms_product_stock_policies policy
           ON policy.tenant_id = p.tenant_id AND policy.product_sku = p.sku
        WHERE p.tenant_id = $1 AND p.sku = $2`,
      [tenantId, sku],
    );
    if (prod.rowCount === 0) {
      await client.query("ROLLBACK");
      throw new Error(`ไม่พบสินค้า ${sku}`);
    }
    if (prod.rows[0].lot_tracking || prod.rows[0].expiry_tracking) {
      throw new Error("สินค้านี้ติดตามล็อต/วันหมดอายุ ปรับยอดรวมไม่ได้ กรุณารับสินค้าระบุล็อตหรือตัดของเสียตามล็อต");
    }

    // สาขาที่ส่งมาต้องเป็นของร้านนี้จริง — ห้ามเชื่อ id จากผู้เรียกโดยไม่ตรวจ
    // ไม่งั้นร้าน A ปรับสต็อกสาขาของร้าน B ได้ด้วยการเดา uuid
    let locationId: string;
    if (locationIdArg) {
      const loc = await client.query(
        `SELECT id FROM bms_locations WHERE tenant_id = $1 AND id = $2 AND active`,
        [tenantId, locationIdArg]
      );
      if (loc.rowCount === 0) {
        await client.query("ROLLBACK");
        throw new Error("ไม่พบสาขานี้ในร้าน หรือสาขาถูกปิดใช้งาน");
      }
      locationId = loc.rows[0].id;
    } else {
      locationId = await resolveDefaultLocationIdInTx(client, tenantId);
    }
    const variant = await resolveStockVariantCodeInTx({ query: client.query.bind(client) }, tenantId, sku, size);

    const cur = await client.query<VariantRow>(
      `SELECT location_id, size, current_stock, reserved_stock, quarantine_stock,
              0::integer AS in_transit_qty, 0::integer AS transfer_lost_qty, reorder_point
         FROM bms_inventory
        WHERE tenant_id = $1 AND location_id = $4 AND product_sku = $2 AND size = $3 FOR UPDATE`,
      [tenantId, sku, variant, locationId]
    );

    await assertNoQualityHold(client,tenantId,locationId,sku,variant);
    const trackedLots = await client.query(
      `SELECT 1 FROM bms_inventory_lots
        WHERE tenant_id=$1 AND location_id=$2 AND product_sku=$3 AND size=$4 LIMIT 1`,
      [tenantId, locationId, sku, variant],
    );
    if (trackedLots.rowCount) {
      throw new Error("สินค้านี้มีล็อตอยู่แล้ว ปรับยอดรวมไม่ได้ กรุณาใช้การรับสินค้าระบุล็อตหรือตัดของเสียตามล็อต");
    }
    let row: VariantRow;
    if (cur.rowCount === 0) {
      if (delta < 0) {
        await client.query("ROLLBACK");
        throw new Error("ยังไม่มีไซซ์นี้ ลดสต็อกไม่ได้");
      }
      const ins = await client.query<VariantRow>(
        `INSERT INTO bms_inventory (tenant_id, location_id, product_sku, size, current_stock, reserved_stock)
         VALUES ($1, $5, $2, $3, $4, 0)
         RETURNING location_id, size, current_stock, reserved_stock, quarantine_stock,
                   0::integer AS in_transit_qty, 0::integer AS transfer_lost_qty, reorder_point`,
        [tenantId, sku, variant, delta, locationId]
      );
      row = ins.rows[0];
    } else {
      const next = cur.rows[0].current_stock + delta;
      if (next < cur.rows[0].reserved_stock) {
        await client.query("ROLLBACK");
        throw new Error(`ลดไม่ได้: current (${next}) จะต่ำกว่าที่จองไว้ (reserved ${cur.rows[0].reserved_stock})`);
      }
      const upd = await client.query<VariantRow>(
        `UPDATE bms_inventory SET current_stock = current_stock + $4, updated_at = now()
          WHERE tenant_id = $1 AND location_id = $5 AND product_sku = $2 AND size = $3
          RETURNING location_id, size, current_stock, reserved_stock, quarantine_stock,
                    0::integer AS in_transit_qty, 0::integer AS transfer_lost_qty, reorder_point`,
        [tenantId, sku, variant, delta, locationId]
      );
      row = upd.rows[0];
    }

    await recordMovement(client, {
      tenantId, locationId, sku, size: variant,
      type: delta > 0 ? "STOCK_IN" : "STOCK_OUT",
      qty: Math.abs(delta), note: note ?? null, actor: actor ?? "admin",
    });

    await insertAuditInTx(client, {
      tenantId, actor: actor ?? (editorId == null ? "system" : String(editorId)),
      actorKind: editorId == null ? "SYSTEM" : "STAFF", actorUserId: auditUserId(editorId),
      action: "stock.adjust", target: sku, targetKind: "INVENTORY", source: "PRODUCT_SERVICE",
      meta: { locationId, size: variant, delta },
    });
    await storeInventoryResult(client, tenantId, idempotency, row);

    await client.query("COMMIT");
    if (delta > 0) {
      try {
        await markRestockSubscriptionsReady(tenantId, sku, variant);
      } catch (error) {
        console.error("[BMS] restock ready hook failed after stock adjustment:", error);
      }
    }
    return row;
  } catch (err) {
    try { await client.query("ROLLBACK"); } catch {}
    throw err;
  } finally {
    client.release();
  }
}


/**
 * ตั้งประเภท VAT ให้สินค้าที่ยังเป็น 'UNKNOWN' ทั้งหมดในคราวเดียว (7.88 + blocker ที่ pos-readiness)
 *
 * ร้านที่มีสินค้าหลายร้อยตัวไล่กดทีละตัวไม่ได้ในทางปฏิบัติ — และ blocker ที่แก้ไม่ได้
 * ก็เท่ากับเปิดร้านไม่ได้ · จงใจแตะเฉพาะแถวที่ยัง UNKNOWN: สินค้าที่มีคนตั้งค่าไว้แล้ว
 * ต้องไม่ถูกปุ่มนี้เขียนทับ ไม่งั้นร้านที่แยก V/N ไว้ถูกต้องแล้วจะพังทั้งร้านด้วยการกดครั้งเดียว
 *
 * ไม่แตะ bms_order_items — บิลที่ออกไปแล้วเก็บ snapshot ของตัวเองไว้ และใบกำกับที่ยื่นแล้ว
 * ต้องไม่เปลี่ยนย้อนหลัง
 */
export async function setVatCategoryForUnknown(
  tenantId: string,
  vatCategory: Exclude<VatCategory, "UNKNOWN">,
  opts?: { activeOnly?: boolean; editorId?: string | number | null }
): Promise<number> {
  if (vatCategory !== "V" && vatCategory !== "N") throw new Error("ประเภท VAT ต้องเป็น V หรือ N");

  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId, { editorId: opts?.editorId });
    const res = await client.query(
      `UPDATE bms_products
          SET vat_category = $2, updated_at = now()
        WHERE tenant_id = $1
          AND vat_category = 'UNKNOWN'
          AND ($3::boolean IS NOT TRUE OR active)`,
      [tenantId, vatCategory, opts?.activeOnly ?? true]
    );
    await client.query("COMMIT");
    return res.rowCount ?? 0;
  } catch (err) {
    try { await client.query("ROLLBACK"); } catch {}
    throw err;
  } finally {
    client.release();
  }
}


/**
 * ออกบาร์โค้ดสำหรับสินค้าที่ไม่มีบาร์โค้ดจากโรงงาน (ของแบ่งขาย/ของทำเอง)
 *
 * **ไม่ใช้กับสินค้าที่มีบาร์โค้ดติดมาแล้ว** — เลขบนขวดเป็นของ GS1 ต้องยิงเข้ามา
 * ถ้าออกเลขใหม่ทับ ระบบจะถือเลขที่ไม่ตรงกับของจริง แล้วพนักงานยิงขวดหาไม่เจอ
 *
 * เดินลำดับต่อจากเลขช่วง 20–29 ที่ร้านใช้ไปแล้วสูงสุด ไม่ใช่สุ่ม — สุ่มแล้วต้องวน
 * ตรวจการชน และยิ่งสินค้ามากยิ่งชนบ่อยขึ้นเงียบ ๆ · ยังตรวจการชนอีกชั้นอยู่ เพราะ
 * ร้านอาจเคยกรอกเลขช่วงนี้เองมาก่อนแบบไม่เรียงลำดับ
 *
 * unique ของ barcode เป็นระดับร้าน (7.99) — สองร้านถือเลขเดียวกันได้ การไล่ลำดับ
 * จึงดูแค่ในร้านตัวเอง
 */
export async function generateInStoreBarcode(tenantId: string): Promise<string> {
  const used = await query<{ barcode: string }>(
    `SELECT right(barcode, 13) AS barcode FROM bms_products
      WHERE tenant_id = $1 AND barcode ~ '^0?2[0-9]{12}$'
     UNION
     SELECT right(barcode, 13) AS barcode FROM bms_product_packs
      WHERE tenant_id = $1 AND barcode ~ '^0?2[0-9]{12}$'`,
    [tenantId]
  );
  const taken = new Set(used.rows.map((r) => r.barcode));

  // ลำดับถัดไป = สูงสุดที่ใช้แล้ว + 1 (อ่านจาก 10 หลักกลางของเลขที่เป็นรูปแบบเรา)
  let maxSeq = 0;
  for (const code of taken) {
    if (!isInStoreBarcode(code) || !code.startsWith(IN_STORE_PREFIX)) continue;
    const seq = Number(code.slice(2, 12));
    if (Number.isFinite(seq) && seq > maxSeq) maxSeq = seq;
  }

  // เผื่อกรณีที่ร้านเคยกรอกเลขช่วงนี้เองแบบไม่เรียง — ขยับต่อจนเจอเลขว่าง
  for (let seq = maxSeq + 1; seq <= maxSeq + 1000; seq += 1) {
    const candidate = inStoreBarcode(seq);
    if (!taken.has(candidate)) return candidate;
  }
  throw new Error("หาเลขบาร์โค้ดว่างไม่ได้ — ตรวจบาร์โค้ดช่วง 20xxxxxxxxxxx ในร้านนี้");
}


/** ขั้นราคาส่งของสินค้าหลายตัวพร้อมกัน — หน้าสินค้าโหลดทีเดียวทั้งหน้า */
export async function listPriceTiersForSkus(
  tenantId: string, skus: string[]
): Promise<Map<string, PriceTier[]>> {
  const out = new Map<string, PriceTier[]>();
  if (skus.length === 0) return out;
  const res = await query<{
    product_sku: string; min_qty: number; unit_price: string | null;
    scope: PriceTier["scope"]; discount_pct: string | null; size: string | null;
  }>(
    // ฟอร์มสินค้าแสดงและแก้บันไดของทั้งร้าน — บันไดรายสาขาไม่โผล่ที่นี่ ไม่งั้นการกดบันทึก
    // จะเขียนบันไดของสาขาหนึ่งกลับไปเป็นของส่วนกลาง (9.65)
    `SELECT product_sku, min_qty, unit_price, scope, discount_pct, size FROM bms_product_price_tiers
      WHERE tenant_id = $1 AND product_sku = ANY($2::text[]) AND location_id IS NULL
      ORDER BY product_sku, min_qty`,
    [tenantId, skus]
  );
  for (const row of res.rows) {
    const list = out.get(row.product_sku) ?? [];
    list.push({
      minQty: Number(row.min_qty),
      scope: row.scope,
      size: row.size,
      unitPrice: row.unit_price == null ? null : Number(row.unit_price),
      discountPct: row.discount_pct == null ? null : Number(row.discount_pct),
    });
    out.set(row.product_sku, list);
  }
  return out;
}
