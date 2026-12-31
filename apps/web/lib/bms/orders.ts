import { branchPrice } from "./branchPrices";
import { cookedFromExpiredLots, cookedOnOpenTables, qualityStock } from "./lotQuality";
import { restoreOrderLotsInTx } from "./orderLots";
import { consumeReservedOrderStockInTx } from "./orderShippingStock";
import { promotionForVariant } from "./pricing";
// =============================================================
// BMS Orders — สร้าง order + reserve สต็อกแบบ atomic
// -------------------------------------------------------------
// ทุกอย่างอยู่ในทรานแซกชันเดียว (`createOrder` เปิดเอง; workflow ใหญ่เรียก `createOrderInTx`):
//   1) reserve สต็อกทุกรายการ (guard กัน oversell)
//   2) insert order + order_items (snapshot ราคา)
// ถ้ารายการใดของไม่พอ / ไม่พบ → ROLLBACK ทั้งออร์เดอร์
//
// จองแบบเรียงลำดับ (sku,size) เพื่อกัน deadlock ตอนสั่งพร้อมกัน
// =============================================================

import { getClient, query } from "@/lib/db";
import type { Channel } from "./pipeline";
import { recordOrderMovements } from "./movements";
import { resolveOrCreateCustomer } from "./customers";
import { cancelKitchenTicketsForOrderInTx, enqueueKitchenTicketsInTx } from "./kitchen";
import { beginTenantTx } from "./tenant";
import { isBusinessModuleAccessAllowedInTx } from "./businessModules";
import type { BusinessModule } from "./businessModuleCatalog";
import { insertAuditInTx } from "./audit";
import { DEFAULT_LOCATION_CODE, resolveDefaultLocationIdInTx } from "./locations";
import { listConversationHelpers, listSystemEvents } from "./inbox";
import { listShipments, MARKETPLACE_CHANNELS } from "./shipping";
import { isCarrier, type Carrier } from "./carriers/constants";
import { quoteShipping, type ShippingFeeSource } from "./shippingRates";
import type { PoolClient } from "pg";
import { restaurantOrderItemsInTx, readRestaurantItemSnapshot, type RestaurantItemSnapshot } from "./restaurantItemSnapshots";
import { deliverOrderStatusEmails, enqueueOrderStatusEmailInTx } from "./orderNotify";
import { notifyOrderActionCommitted } from "./orderActionNotify";
import { applyCouponInTx, releaseCouponForOrdersInTx, releaseCustomerCouponReservationsInTx, reserveCustomerCouponInTx } from "./coupons";
import {
  composeDiscounts,
  getLoyaltySettings,
  getMemberForOrderInTx,
  recordOrderDiscountsInTx,
  redeemPointsInTx,
  releasePointsForOrdersInTx,
  type OrderDiscountLine,
} from "./membership";
import {
  applyPromotion,
  canonicalPriceTiers,
  pickPriceTiersForLocation,
  pickPromotionForLocation,
  isFixedPricePack,
  normalizePackCode,
  unitPriceForQty,
  type PriceTier,
  type Promotion,
  type ScopedPriceTier,
  type ScopedPromotion,
} from "./pricing";
import { getVariantBasePriceInTx, isSellingPriceMissingInTx, isVariantSwitchedOffInTx } from "./productPacks";
import { currentWeightedKgRate, weightedKgLineCents, weightedKgMoney } from "./weightedKgPricing";
import { parseScaleBarcode } from "./barcode";
import type { VatCategory } from "./vat";
import { parsePosOpenItems, type PosOpenItem } from "./posOpenItems";
import { reverseCreditForOrderInTx } from "./storeCredit";
import {
  markRestockSubscriptionsOrdered,
  reopenRestockSubscriptionsForOrders,
  markRestockSubscriptionsReadyForOrders,
} from "./restockSubscriptions";
import {
  closeAssessmentSupersededByCounterInTx,
  markAssessmentOrderCreatedInTx,
} from "./pharmacy/assessments";
import {
  checkPharmacySaleInTx,
  type PharmacySaleBlockStatus,
  type PharmacySalePolicy,
} from "./pharmacy/productPolicy";
import type { PharmacySaleBlocker } from "./pharmacy/productPolicyDecision";
import {
  normalizeCustomerIdentity,
  reorderTargetIdentity,
  type CustomerChannelIdentity,
} from "./customerIdentity";
import { validateOrderItems } from "./orderValidation";
import { restaurantOrderingStateInTx } from "./restaurantOrdering";
import { getVatSettings } from "./taxDocuments";
import { RestaurantCheckError } from "./restaurantPosErrors";
import { assertNoActiveSalesTaxDocumentInTx } from "./taxDocumentGuards";
import {
  resolveStockConsumptionInTx,
  snapshotOrderItemConsumptionInTx,
  type ResolvedStockConsumption,
} from "./stockConsumption";
import { StockRuleError, stockRuleRefusal } from "./stockRuleError";
import type { StockRuleCode, StockRuleParams } from "@/lib/pos/stockRuleText";
export { validateOrderItems } from "./orderValidation";
import { crossSkuGiftPricing, type CrossSkuPromotion, type GiftSaleEvidence } from "@pos-core/crossSkuPromotion";
import { promotionFromRow, validateCrossSkuProducts } from "./crossSkuPromotions";
import { LIVE_ORDER_STOCK } from "./keptSaleLines";

/**
 * qty คือ "หน่วยฐาน" เสมอ (สต็อกนับเป็นหน่วยฐาน) — ถ้าลูกค้าซื้อเป็นกล่อง
 * ผู้เรียกต้องคูณ base_qty มาแล้ว แล้วส่ง pack* มาเพื่อให้ใบเสร็จพิมพ์ว่า
 * "1 กล่อง @230" แทน "10 แผง @23" (7.86)
 */
export type OrderItemInput = {
  sku: string;
  size: string;
  qty: number;
  packCode?: string | null;
  packUnitName?: string | null;
  packUnitCode?: string | null;
  packQty?: number | null;
  packUnitPrice?: number | null;
  /** Internal POS evidence, re-parsed in the order transaction. Public adapters never set this. */
  verifiedScaleLabels?: Array<{ barcode: string; copies: number }>;
  /** Server-validated menu modifier codes. They affect stock, never price authority. */
  modifierCodes?: string[] | null;
  /** Internal only: discarded by mergeItems; populated from locked check rows, never adapters. */
  restaurantCheckItemId?: string;
  restaurantStockSnapshot?: RestaurantItemSnapshot;
};

/** Channels where the customer chooses the item. Platform imports and staff work are not here. */
const CUSTOMER_ORDER_CHANNELS = new Set(["line", "tiktok", "facebook", "instagram", "web", "test"]);

export type CreateOrderInput = {
  tenantId: string;
  /** Internal workflows can declare their owning module; public/staff sales derive from channel. */
  businessModule?: BusinessModule;
  channel: Channel;
  /** Trusted server entry path for a non-restaurant order; never derived from channel or request data. */
  entryOrigin?: "POS_STAFF" | "ONLINE_CUSTOMER" | "ONLINE_PROVIDER" | "ONLINE_REQUEST" | "STAFF_BACKOFFICE";
  customerRef?: string | null;
  /**
   * ผูกบิลกับลูกค้าที่รู้ตัวตนแล้วโดยตรง (POS ค้นสมาชิกที่เคาน์เตอร์ — 7.96)
   * ถ้าส่งมา จะข้าม resolveOrCreateCustomer ที่หาจาก channel+customerRef
   * id ถูกตรวจว่าเป็นลูกค้าของร้านนี้ในทรานแซกชันก่อนใช้เสมอ
   */
  customerId?: string | null;
  /** แลกแต้มเป็นส่วนลดบิลนี้ — ต้องมี customerId ที่เป็นสมาชิกด้วย (7.96) */
  pointsToRedeem?: number | null;
  items: OrderItemInput[];
  editorId?: string | number | null;
  /** Server-derived provenance for a reorder, never accepted from a public request. */
  auditSourceOrderId?: string | null;
  /** Internal inbox conversation provenance supplied by the server-side AI runtime. */
  auditConversationId?: string | null;
  couponCode?: string | null;
  /**
   * Carrier the customer asked for. A *preference* only — the carrier actually used is
   * bms_shipments.carrier, confirmed by staff at packing time. Unknown codes are stored
   * as null rather than failing the order (7.46).
   */
  preferredCarrier?: string | null;
  /** Server-derived only. A customer/model must never supply this id. */
  pharmacyApprovedAssessmentId?: string | null;
  /**
   * เภสัชกรที่กด PIN อนุมัติจ่ายยาที่เครื่องขาย (9.29) — POS เท่านั้น
   *
   * PIN ถูกตรวจที่ route แล้ว (รูปแบบเดียวกับผู้อนุมัติส่วนลด) ที่นี่ยังตรวจใบอนุญาต
   * ซ้ำในทรานแซกชันเดียวกับที่ขยับสต็อก และเขียนหลักฐานลง
   * `bms_pos_pharmacist_authorizations` ในทรานแซกชันเดียวกันนั้น
   * · ห้ามรับ id นี้จาก client โดยไม่ตรวจ PIN
   */
  pharmacistCounterAuthorization?: { pharmacistUserId: string; note?: string | null } | null;
  /**
   * เคสในคิวเภสัชกรที่ถูก **แทนที่** ด้วยการอนุมัติที่เคาน์เตอร์ของบิลใบนี้ (9.29)
   *
   * ปิดในทรานแซกชันเดียวกับบิล ไม่ใช่ยิงทีหลัง — เคสที่ค้างแล้วมีคนไปกดอนุมัติภายหลัง
   * จะกลายเป็นใบอนุมัติที่ยังใช้ขายตะกร้าเดิมได้อีกใบ ทั้งที่ของออกจากร้านไปแล้ว
   * · id มาจากหน้าจอได้ แต่ `closeAssessmentSupersededByCounterInTx()` ตรวจว่าเป็นเคส
   *   ของเครื่อง/กะนี้และเป็นเรื่องของตะกร้าใบนี้จริงก่อนแตะแถว
   */
  pharmacySupersededAssessmentId?: string | null;
  /** สาขาที่ตัดสต็อก — ไม่ระบุ = สาขาเริ่มต้นของร้าน (7.84) */
  locationId?: string | null;
  /** Reviewed public retail cart pickup, distinct from restaurant fulfillment. */
  retailPickup?: boolean;
  /** Online restaurant handoff; NULL preserves ordinary commerce orders. */
  fulfillmentType?: "DELIVERY" | "PICKUP" | null;
  /** ISO timestamp promised to the customer; never hide this scheduling fact in notes. */
  promisedAt?: string | Date | null;
  /** POS เท่านั้น — เครื่อง/กะ/คนขาย และคีย์กันบิลซ้ำ (7.87) */
  posDeviceId?: string | null;
  posShiftId?: string | null;
  cashierUserId?: string | null;
  idempotencyKey?: string | null;
  /** Server-computed digest for exact POS sale retries; never supplied by a customer. */
  posSaleRequestHash?: string | null;
  /** Server workflow only. Accepted, locked quote rows are the sole price authority. */
  approvedQuoteId?: string | null;
  /** POS catalog surface chosen by the server-side POS caller. */
  posSalesSurface?: "RETAIL_POS" | "RESTAURANT_POS" | null;
  /** Server-validated restaurant check settled by this order. */
  restaurantCheckId?: string | null;
  /** Server workflow only: persist NEW line stock/cost evidence on successful kitchen send. */
  freezeRestaurantItems?: boolean;
  /**
   * Server-validated board-game billing group settled by this POS order (`9.89`).
   * The session it belongs to is derived here, never supplied by the caller: one
   * table visit can hand the register several bills, so naming the table cannot
   * say which one is being paid.
   */
  boardGameBillingGroupId?: string | null;
  /** Snapshot for restaurant receipts/history; separate from online fulfillmentType. */
  restaurantServiceMode?: "DINE_IN" | "TAKEAWAY" | null;
  /**
   * Server-derived only: the reviewed chat request (9.66) this order was created from.
   *
   * A request is demand the shop already accepted; turning it into an order is in-house
   * work a permissioned human just approved, so the **online ordering window must not
   * gate it**. Without this, "หยุดรับชั่วคราว" — the button whose whole purpose is to
   * stop new demand while the kitchen catches up — also blocks clearing the backlog it
   * created, and requests taken minutes before closing can never be confirmed at all.
   * Same reasoning as `restaurantCheckId`, which skips the window because a seated table
   * is not a new online order.
   *
   * It skips the window and nothing else: branch validity, fulfillment, sold-out-today,
   * stock, coupons and pricing all still decide the order.
   */
  acceptedRestaurantRequestId?: string | null;
  /**
   * ส่วนลดมือเป็นบาท (ชั้นที่ 4 ต่อจาก tier → คูปอง → แต้ม)
   * > 0 ต้องมี discountApprovedBy + discountReason เสมอ — ผู้เรียกเป็นคนตรวจ
   * ว่าคนอนุมัติมีสิทธิ์จริง ที่นี่แค่ปฏิเสธบิลที่ไม่มีหลักฐานอนุมัติติดมา
   */
  /**
   * รายการเก็บเงินที่ไม่ใช่สินค้าในคลัง (8.6) — ค่าถุง ค่าบริการ ค่าห่อของขวัญ
   * อยู่ในฐาน VAT เหมือนบรรทัดสินค้า ไม่ใช่ยอดบวกท้ายบิล
   */
  extraLines?: Array<{ label: string; qty?: number; unitAmount: number; vatCategory?: VatCategory | null }> | null;
  /** Retail POS only; an open item is not a catalog product or stock movement. */
  openItems?: PosOpenItem[] | null;
  manualDiscount?: number | null;
  /** ส่วนลดหน้าร้านต้องมีหัวหน้าอนุมัติ */
  discountApprovedBy?: string | null;
  discountReason?: string | null;
};

export type CreatedLine = {
  sku: string;
  name: string;
  size: string;
  qty: number;
  unitPrice: number;
  /** ยอดที่เก็บจริงของบรรทัดก่อนส่วนลดระดับบิล — exact แม้โปรหารต่อหน่วยไม่ลงตัว */
  lineAmount: number;
  /** ราคาที่พิมพ์บนใบเสร็จก่อนราคาส่ง/โปรโมชัน (snapshot ไม่อ่านราคาสินค้าปัจจุบัน) */
  receiptUnitPrice: number;
  /** กติกาคิดราคาตามจำนวน/โปร ณ ตอนขาย สำหรับประเมินยอดคงเหลือหลังคืน */
  pricingSnapshot: {
    source: "SALE";
    priceTiers: PriceTier[];
    promotion: Promotion | null;
    modifierUnitPrice: number;
    crossSkuGifts?: GiftSaleEvidence[];
    quotation?: { quoteId: string; agreedUnitPrice: number; packQty: number };
    weightedKg?: { rateCents: string; basisGrams: 1000; revisionNo: number;
      labels: Array<{ barcode: string; copies: number; grams: number }>; rounding: string };
  };
  /** null means this menu intentionally does not expose a counted stock number. */
  availableAfter: number | null;
  packCode?: string | null;
  packUnitName?: string | null;
  packUnitCode?: string | null;
  packQty?: number | null;
  packUnitPrice?: number | null;
  modifierCodes?: string[] | null;
  /** snapshot ประเภท VAT ตอนขาย — สินค้าเปลี่ยนประเภททีหลังไม่กระทบใบที่ออกไปแล้ว */
  vatCategory?: string | null;
  /** ต้นทุนรวมของบรรทัด ณ ตอนขาย; null = มีส่วนประกอบอย่างน้อยหนึ่งตัวไม่มีต้นทุน */
  costAmountSnapshot: number | null;
  costSnapshotSource: "CATALOG_AT_SALE" | "LEGACY_CURRENT" | "MISSING";
};

export type CreateOrderResult =
  | {
      status: "CREATED";
      orderId: string;
      /** ค่าสินค้า − ส่วนลด (ตรงกับ bms_orders.total_amount — ความหมายไม่เปลี่ยนตั้งแต่ก่อน 7.47) */
      total: number;
      subtotal: number;
      discount: number;
      shippingFee: number;
      /** ยอดที่ลูกค้าต้องจ่ายจริง = total + shippingFee */
      amountDue: number;
      couponCode: string | null;
      preferredCarrier: Carrier | null;
      items: CreatedLine[];
      /** ส่วนลดแยกตามที่มา (7.96) — ผลรวม = discount ด้านบนเสมอ */
      discountLines: OrderDiscountLine[];
      /** แต้มที่ถูกหักไปกับบิลนี้ (0 = ไม่ได้แลก) */
      pointsUsed: number;
      locationId: string;
      fulfillmentType: "DELIVERY" | "PICKUP" | null;
      promisedAt: string | null;
    }
  | { status: "INSUFFICIENT"; sku: string; size: string; available: number; requested: number }
  | { status: "NOT_FOUND"; sku: string; size: string }
    | { status: "SOLD_OUT_TODAY"; sku: string; size: string }
    | { status: "LOCATION_REQUIRED"; locations: Array<{ id: string; name: string; branchCode: string | null }> }
    | { status: "FULFILLMENT_REQUIRED" }
    | { status: "ORDERING_PAUSED" | "ORDERING_CLOSED" }
  | { status: "PACK_NOT_FOUND"; sku: string; size: string; packCode: string }
  | { status: "COUPON_INVALID"; reason: string }
  | { status: "POINTS_INVALID"; reason: string }
  | { status: "DISCOUNT_UNAPPROVED"; reason: string }
  /** code/params ให้หน้าจอแปลเป็นภาษาของตัวเองได้ ส่วน reason อ่านรู้เรื่องได้เลย */
  | { status: "INVALID_ITEM"; index: number; reason: string; code?: StockRuleCode; params?: StockRuleParams }
  /** สินค้าชุดที่ยังไม่ได้ใส่ส่วนประกอบ — ขายไปคือของไม่ออกจากคลัง (8.8) */
  | { status: "BUNDLE_INCOMPLETE"; sku: string }
  | {
      status: PharmacySaleBlockStatus;
      sku: string;
      salePolicy: PharmacySalePolicy | "UNKNOWN";
      maxQuantity?: number;
      requested?: number;
      /** Every blocked SKU in basket order; top-level fields remain the first blocker. */
      blockers?: PharmacySaleBlocker[];
    }
  | { status: "MODULE_NOT_ENABLED"; module: BusinessModule }
  | { status: "EMPTY" };

/**
 * รวมรายการซ้ำเฉพาะ sku+size+หน่วยขายเดียวกัน แล้วบวก qty
 * กล่องกับชิ้นของ SKU/size เดียวกันต้องอยู่คนละบรรทัด มิฉะนั้นราคาต่อ pack
 * จะหายและยอดบิลถูกคำนวณใหม่เป็นราคาหน่วยฐานทั้งหมด
 */
function mergeItems(items: OrderItemInput[]): OrderItemInput[] {
  const map = new Map<string, OrderItemInput>();
  for (const it of items) {
    // DB ใช้ selling unit ที่ normalize แล้วเป็นส่วนหนึ่งของ unique key ด้วย
    // จึงต้องรวม BASE/null และ pack code ต่าง case ตั้งแต่ก่อน reserve/insert
    const modifierCodes = Array.from(new Set(
      (it.modifierCodes ?? []).map((code) => String(code).trim().toUpperCase()).filter(Boolean)
    )).sort();
    const key = `${it.sku}__${it.size}__${normalizePackCode(it.packCode)}__${modifierCodes.join(",")}`;
    const cur = map.get(key);
    if (cur) {
      cur.qty += it.qty;
      if (cur.packQty != null && it.packQty != null) {
        cur.packQty += it.packQty;
      }
      cur.verifiedScaleLabels = [...(cur.verifiedScaleLabels ?? []), ...(it.verifiedScaleLabels ?? [])];
    } else {
      map.set(key, {
        sku: it.sku,
        size: it.size,
        qty: it.qty,
        packCode: it.packCode ?? null,
        packUnitName: it.packUnitName ?? null,
        packQty: it.packQty ?? null,
        packUnitPrice: it.packUnitPrice ?? null,
        verifiedScaleLabels: it.verifiedScaleLabels ?? [],
        modifierCodes,
      });
    }
  }
  // เรียง deterministic เพื่อกัน deadlock
  return [...map.values()].sort((a, b) =>
    a.sku === b.sku ? a.size.localeCompare(b.size) : a.sku.localeCompare(b.sku)
  );
}

async function revalidateOrderPacksInTx(
  client: PoolClient,
  tenantId: string,
  items: OrderItemInput[],
  salesSurface: "RETAIL_POS" | "RESTAURANT_POS" | "ONLINE_ORDER",
  locationId: string
): Promise<{ ok: true; items: OrderItemInput[] } | { ok: false; sku: string; size: string; packCode: string }> {
  const canonical: OrderItemInput[] = [];
  for (const item of items) {
    const packCode = String(item.packCode ?? "").trim();
    if (!isFixedPricePack(packCode)) {
      // BASE คือหน่วยฐาน ไม่ใช่ pack ราคาคงที่ แม้ caller รุ่นเก่าหรือ adapter
      // ที่ผิดพลาดจะแนบ packUnitPrice มา ห้ามปล่อยให้ค่านั้นข้ามราคาส่ง/โปรโมชัน
      // ของ service กลางได้ ส่วน packQty ยังเก็บไว้เพื่อรูปแบบใบเสร็จ POS เดิม
      canonical.push({ ...item, packUnitPrice: null });
      continue;
    }
    const result = await client.query<{
      pack_code: string;
      unit_name: string;
      base_qty: number;
      price: string | null;
      base_price: string;
    }>(
      `SELECT k.pack_code, k.unit_name, k.base_qty, k.price, p.price AS base_price
         FROM bms_product_packs k
         JOIN bms_products p ON p.tenant_id = k.tenant_id AND p.sku = k.product_sku
        WHERE k.tenant_id = $1
          AND k.product_sku = $2
          AND upper(k.pack_code) = upper($3)
          AND ($6::boolean OR (p.active AND k.active
            AND EXISTS (
              SELECT 1 FROM bms_product_sales_surfaces surface
               WHERE surface.tenant_id = p.tenant_id AND surface.product_sku = p.sku
                 AND surface.surface = $5 AND surface.enabled
            )))
          AND (k.size IS NULL OR k.size = $4)
        ORDER BY k.active DESC, k.size NULLS LAST
        LIMIT 1`,
      // Food the kitchen already has was accepted while it was on sale; it must stay payable.
      [tenantId, item.sku, packCode, item.size, salesSurface, !!item.restaurantStockSnapshot]
    );
    const pack = result.rows[0];
    if (item.restaurantStockSnapshot && item.packUnitPrice != null
      && (!pack || Number(pack.base_qty) * Number(item.packQty) !== item.qty)) {
      // The pack was deleted or resized after the dish was sent: keep what the table ordered.
      canonical.push({ ...item, modifierCodes: item.modifierCodes ?? [] });
      continue;
    }
    if (!pack) return { ok: false, sku: item.sku, size: item.size, packCode };
    const baseQty = Number(pack.base_qty);
    const packQty = item.packQty ?? (item.qty % baseQty === 0 ? item.qty / baseQty : null);
    if (!Number.isInteger(packQty) || Number(packQty) < 1) {
      return { ok: false, sku: item.sku, size: item.size, packCode };
    }
    canonical.push({
      ...item,
      qty: Number(packQty) * baseQty,
      packCode: pack.pack_code,
      packUnitName: pack.unit_name,
      packQty: Number(packQty),
      packUnitPrice: (await branchPrice(client,tenantId,locationId,item.sku,item.size,pack.pack_code)) ?? (pack.price == null
        ? (await getVariantBasePriceInTx(client, tenantId, item.sku, item.size, locationId, !!item.restaurantStockSnapshot) ?? Number(pack.base_price)) * baseQty
        : Number(pack.price)),
      modifierCodes: item.modifierCodes ?? [],
    });
  }
  return { ok: true, items: canonical };
}

/**
 * คิดค่าส่งของออร์เดอร์จากที่อยู่ default ของลูกค้า (ใช้ client เดิมในทรานแซกชัน)
 * ไม่มีที่อยู่ / ร้านยังไม่ตั้งค่าส่ง → 0 พร้อม source บอกเหตุผล (ไม่ throw —
 * ค่าส่งต้องไม่ทำให้การสร้างออร์เดอร์ล้ม)
 */
async function computeOrderShippingFeeInTx(
  client: PoolClient,
  args: {
    tenantId: string;
    customerId: string | null;
    subtotal: number;
    items: OrderItemInput[];
    carrier: Carrier | null;
  }
): Promise<{ fee: number; source: ShippingFeeSource }> {
  try {
    let province: string | null = null;
    let provinceCode: string | null = null;
    let addressText: string | null = null;
    if (args.customerId) {
      const addr = await client.query<{ province: string | null; province_code: string | null; address: string }>(
        `SELECT province, province_code, address
           FROM bms_customer_addresses
          WHERE tenant_id = $1 AND customer_id = $2 AND address_type = 'shipping'
          ORDER BY is_default DESC, id
          LIMIT 1`,
        [args.tenantId, args.customerId]
      );
      province = addr.rows[0]?.province ?? null;
      provinceCode = addr.rows[0]?.province_code ?? null;
      addressText = addr.rows[0]?.address ?? null;
    }

    const quote = await quoteShipping({
      tenantId: args.tenantId,
      subtotal: args.subtotal,
      province,
      provinceCode,
      addressText,
      items: args.items.map((it) => ({ sku: it.sku, qty: it.qty })),
      carrier: args.carrier,
    });
    return { fee: quote.fee ?? 0, source: quote.source };
  } catch {
    // ค่าส่งคิดไม่ได้ต้องไม่ทำให้ออร์เดอร์/สต็อกที่จองไว้ล้มทั้งก้อน
    return { fee: 0, source: "none" };
  }
}

/**
 * คิดค่าส่งใหม่หลังที่อยู่จัดส่งมาถึง (เรียกจาก saveCustomerCheckoutDetails)
 * แตะเฉพาะออร์เดอร์ PENDING ที่ยังไม่มี payment PENDING/CONFIRMED — ห้ามขยับยอด
 * ของออร์เดอร์ที่ลูกค้าโอนเงินตามยอดเดิมไปแล้ว
 */
export async function recalculateOrderShipping(
  tenantId: string,
  customerId: string
): Promise<{ updated: number }> {
  const open = await query<{ id: string; total_amount: string; preferred_carrier: string | null }>(
    `SELECT o.id, o.total_amount, o.preferred_carrier
       FROM bms_orders o
      WHERE o.tenant_id = $1 AND o.customer_id = $2 AND o.status = 'PENDING'
        AND COALESCE(o.retail_fulfillment_type, o.fulfillment_type) IS DISTINCT FROM 'PICKUP' AND o.channel <> 'pos'
        AND o.shipping_fee_source IS DISTINCT FROM 'quote' -- ค่าส่งที่ตกลงในใบเสนอราคาแล้ว
        AND NOT EXISTS (
          SELECT 1 FROM bms_payments p
           WHERE p.tenant_id = o.tenant_id AND p.order_id = o.id
             AND p.status IN ('PENDING','CONFIRMED')
        )`,
    [tenantId, customerId]
  );
  if (open.rowCount === 0) return { updated: 0 };

  let updated = 0;
  for (const row of open.rows) {
    const itemSql = `SELECT product_sku, qty FROM bms_order_items
      WHERE tenant_id = $1 AND order_id = $2 ORDER BY id`;
    const addressSql = `SELECT province, province_code, address FROM bms_customer_addresses
      WHERE tenant_id = $1 AND customer_id = $2 AND address_type = 'shipping'
      ORDER BY is_default DESC, id LIMIT 1`;
    const itemsRes = await query<{ product_sku: string; qty: number }>(itemSql, [tenantId, row.id]);
    const addr = await query<{ province: string | null; province_code: string | null; address: string }>(
      addressSql, [tenantId, customerId]
    );
    // A carrier quote may do network I/O. Never hold an order lock while waiting for it.
    const quote = await quoteShipping({
      tenantId,
      subtotal: Number(row.total_amount),
      province: addr.rows[0]?.province ?? null,
      provinceCode: addr.rows[0]?.province_code ?? null,
      addressText: addr.rows[0]?.address ?? null,
      items: itemsRes.rows.map((r) => ({ sku: r.product_sku, qty: Number(r.qty) })),
      carrier: row.preferred_carrier,
    });
    const client = await getClient();
    try {
      await beginTenantTx(client, tenantId);
      // Payment submission locks this same row. Recheck payment in a fresh statement AFTER
      // acquiring it, so a slip submitted while the initial candidate list was read wins.
      const locked = await client.query<{ total_amount: string; preferred_carrier: string | null }>(
        `SELECT total_amount, preferred_carrier FROM bms_orders
          WHERE tenant_id = $1 AND id = $2 AND customer_id = $3 AND status = 'PENDING'
            AND COALESCE(retail_fulfillment_type, fulfillment_type) IS DISTINCT FROM 'PICKUP' AND channel <> 'pos'
            AND shipping_fee_source IS DISTINCT FROM 'quote'
          FOR UPDATE`,
        [tenantId, row.id, customerId]
      );
      if (!locked.rowCount) { await client.query("ROLLBACK"); continue; }
      const payment = await client.query(
        `SELECT 1 FROM bms_payments WHERE tenant_id = $1 AND order_id = $2
          AND status IN ('PENDING','CONFIRMED') LIMIT 1`,
        [tenantId, row.id]
      );
      if (payment.rowCount) { await client.query("ROLLBACK"); continue; }
      const currentItems = await client.query(itemSql, [tenantId, row.id]);
      const currentAddress = await client.query(addressSql, [tenantId, customerId]);
      if (Number(locked.rows[0].total_amount) !== Number(row.total_amount)
          || locked.rows[0].preferred_carrier !== row.preferred_carrier
          || JSON.stringify(currentItems.rows) !== JSON.stringify(itemsRes.rows)
          || JSON.stringify(currentAddress.rows) !== JSON.stringify(addr.rows)) {
        await client.query("ROLLBACK");
        continue;
      }
      const res = await client.query(
        `UPDATE bms_orders SET shipping_fee = $3, shipping_fee_source = $4, updated_at = now()
          WHERE tenant_id = $1 AND id = $2
            AND (shipping_fee IS DISTINCT FROM $3::numeric OR shipping_fee_source IS DISTINCT FROM $4)`,
        [tenantId, row.id, quote.fee ?? 0, quote.source]
      );
      if (res.rowCount) {
        await client.query(
          `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
           VALUES ($1, 'system:shipping-recalculation', 'order.shipping_recalculated', $2, $3::jsonb)`,
          [tenantId, row.id, JSON.stringify({ shippingFee: quote.fee ?? 0, source: quote.source })]
        );
      }
      await client.query("COMMIT");
      updated += res.rowCount ?? 0;
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch {}
      throw error;
    } finally {
      client.release();
    }
  }
  return { updated };
}

/**
 * สร้างและจอง order ภายใน tenant transaction ที่ผู้เรียกเปิดไว้แล้ว
 *
 * ฟังก์ชันนี้ไม่ COMMIT/ROLLBACK เอง: ผลลัพธ์ใดที่ไม่ใช่ CREATED หมายความว่า
 * transaction มีงานบางส่วนที่ต้อง rollback โดยผู้เรียก ห้าม commit ต่อเด็ดขาด
 * ใช้สำหรับ workflow ที่ต้องประกอบการเปลี่ยน order เดิมกับ order ใหม่แบบ atomic
 * เช่น restaurant check ที่ส่งครัวรอบถัดไป
 */
export async function createOrderInTx(
  client: PoolClient,
  input: CreateOrderInput
): Promise<CreateOrderResult> {
  const tenantId = input.tenantId;
  const businessModule = input.businessModule
    ?? (input.channel === "pos" || input.channel === "clinic" ? "POS" : "ORDERS");
  if (!(await isBusinessModuleAccessAllowedInTx(client, tenantId, [businessModule]))) {
    return { status: "MODULE_NOT_ENABLED", module: businessModule };
  }
  const boardGameBillingGroupId = input.boardGameBillingGroupId?.trim() || null;
  const parsedOpenItems = parsePosOpenItems(input.openItems);
  if (!parsedOpenItems.ok) return { status: "INVALID_ITEM", index: -1, reason: parsedOpenItems.reason };
  const openItems = parsedOpenItems.items;
  if (openItems.length && (input.channel !== "pos" || (input.posSalesSurface ?? "RETAIL_POS") !== "RETAIL_POS"
    || input.restaurantCheckId || boardGameBillingGroupId || !input.posDeviceId || !input.posShiftId
    || !input.cashierUserId || input.pharmacyApprovedAssessmentId || input.pharmacistCounterAuthorization)) {
    return { status: "INVALID_ITEM", index: -1, reason: "ขายสินค้าชั่วคราวได้เฉพาะ POS ขายปลีก" };
  }
  let boardGameSessionId: string | null = null;
  const validation = validateOrderItems(input.items);
  if (!validation.ok) {
    if (validation.index === -1 && !boardGameBillingGroupId && !openItems.length) return { status: "EMPTY" };
    if (validation.index === -1) {
      // A frozen board-game session is a billable service and may be the only
      // line on a POS bill. Its amount is loaded below; the caller cannot use
      // this exception to create a generic empty order.
    } else {
      return { status: "INVALID_ITEM", index: validation.index, reason: validation.reason };
    }
  }
  let items = mergeItems(input.items);
  const salesSurface: "RETAIL_POS" | "RESTAURANT_POS" | "ONLINE_ORDER" = input.restaurantCheckId
    ? "RESTAURANT_POS"
    : input.channel === "pos" ? input.posSalesSurface ?? "RETAIL_POS" : "ONLINE_ORDER";
  const ordering = input.channel === "pos" || input.channel === "clinic"
    ? null
    : await restaurantOrderingStateInTx(client, tenantId);
  const restaurantOnlineOrder = ordering?.isRestaurant === true;
  const retailPickup = input.retailPickup === true;
  if (retailPickup && (restaurantOnlineOrder || input.channel !== "web"
    || input.entryOrigin !== "ONLINE_CUSTOMER" || !input.locationId || input.approvedQuoteId)) {
    return { status: "INVALID_ITEM", index: -1, reason: "RETAIL_PICKUP_CONTEXT_INVALID" };
  }

  // Branch choice, ordering hours and fulfillment are restaurant-online policy. Keeping this
  // branch explicit prevents a multi-branch retailer or cafe from inheriting restaurant rules.
  let locationId: string;
  if (restaurantOnlineOrder) {
    // Ordered exactly like resolveDefaultLocationIdInTx() so the single-branch fallback below
    // picks the same branch the rest of the stock path calls "default". bms_locations has no
    // is_default column — head office is expressed by code MAIN plus is_head_office.
    const activeLocations = await client.query<{ id: string; name: string; branch_code: string | null }>(
      `SELECT id, name, branch_code FROM bms_locations
        WHERE tenant_id = $1 AND active
        ORDER BY (code = $2) DESC, is_head_office DESC, created_at
        LIMIT 21`,
      [tenantId, DEFAULT_LOCATION_CODE]
    );
    if (!input.locationId && activeLocations.rows.length > 1) {
      return {
        status: "LOCATION_REQUIRED",
        locations: activeLocations.rows.slice(0, 20).map((row) => ({ id: row.id, name: row.name, branchCode: row.branch_code })),
      };
    }
    locationId = input.locationId
      ?? activeLocations.rows[0]?.id
      ?? (await resolveDefaultLocationIdInTx(client, tenantId));
    if (!activeLocations.rows.some((row) => row.id === locationId)) {
      return { status: "INVALID_ITEM", index: -1, reason: "สาขารับออร์เดอร์ไม่ถูกต้องหรือปิดใช้งาน" };
    }
    // A human-reviewed request (9.66) is already-accepted demand; see
    // acceptedRestaurantRequestId. Only *new* customer-initiated orders honour the window.
    if (!ordering.accepting && !input.acceptedRestaurantRequestId) {
      return { status: ordering.reason === "PAUSED" ? "ORDERING_PAUSED" : "ORDERING_CLOSED" };
    }
  } else {
    if (input.fulfillmentType != null || input.promisedAt != null) {
      return { status: "INVALID_ITEM", index: -1, reason: "ข้อมูลรับเอง/จัดส่งแบบครัวใช้ได้เฉพาะร้านอาหารออนไลน์" };
    }
    if (input.locationId) {
      const selectedLocation = await client.query<{ id: string }>(
        `SELECT id FROM bms_locations
          WHERE tenant_id = $1 AND id::text = $2 AND active
          LIMIT 1`,
        [tenantId, input.locationId]
      );
      if (!selectedLocation.rows[0]) {
        return { status: "INVALID_ITEM", index: -1, reason: "สาขารับออร์เดอร์ไม่ถูกต้องหรือปิดใช้งาน" };
      }
      locationId = selectedLocation.rows[0].id;
    } else {
      locationId = await resolveDefaultLocationIdInTx(client, tenantId);
    }
  }
  const fulfillmentType = restaurantOnlineOrder
    && (input.fulfillmentType === "DELIVERY" || input.fulfillmentType === "PICKUP")
      ? input.fulfillmentType
      : null;
  if (restaurantOnlineOrder && fulfillmentType === null) return { status: "FULFILLMENT_REQUIRED" };

  let boardGameExtraLines: Array<{
    label: string;
    qty: number;
    unitAmount: number;
    vatCategory: VatCategory;
  }> = [];
  if (boardGameBillingGroupId) {
    if (input.channel !== "pos" || input.restaurantCheckId || !input.posDeviceId || !input.posShiftId) {
      return { status: "INVALID_ITEM", index: -1, reason: "บิลบอร์ดเกมชำระได้ผ่าน POS เท่านั้น" };
    }
    // ล็อกกลุ่มบิล ไม่ใช่ทั้งโต๊ะ — อีกกลุ่มของโต๊ะเดียวกันต้องเก็บเงินพร้อมกันได้ (`9.89`)
    const group = await client.query<{
      id: string;
      status: string;
      amount_due: string;
      charge_snapshot: unknown;
      session_id: string;
      group_no: number;
      current_order_id: string | null;
      session_group_count: string;
    }>(
      `SELECT g.id, g.status, g.amount_due, g.charge_snapshot, g.session_id, g.group_no,
              g.current_order_id,
              (SELECT count(*) FROM bms_board_game_billing_groups og
                WHERE og.tenant_id = g.tenant_id AND og.session_id = g.session_id
                  AND og.status <> 'CANCELLED') AS session_group_count
         FROM bms_board_game_billing_groups g
        WHERE g.tenant_id = $1 AND g.id::text = $2 AND g.location_id = $3
          AND g.status IN ('OPEN', 'CLOSING')
        FOR UPDATE OF g`,
      [tenantId, boardGameBillingGroupId, locationId]
    );
    if (!group.rowCount) {
      return { status: "INVALID_ITEM", index: -1, reason: "บิลบอร์ดเกมไม่พร้อมชำระในสาขานี้" };
    }
    const groupRow = group.rows[0];
    boardGameSessionId = groupRow.session_id;

    // ⚠️ ปล่อยใบจองของ tab **ในทรานแซกชันนี้** ก่อนจองใหม่ (`9.90`)
    //
    // tab ที่เปิดอยู่ถือของไว้ให้โต๊ะนี้แล้ว · ถ้าปล่อยคืนก่อนเข้าทรานแซกชันนี้ จะมีช่วงที่
    // เครื่องอื่นขายกล่องสุดท้ายไปได้ทั้งที่ลูกค้าถือของอยู่ในมือแล้ว — ทำที่นี่จึงไม่มีช่องว่างเลย
    // อ่าน "ใบที่ถืออยู่จริง" จากตาราง order ไม่ใช่จาก `current_order_id` — การรับชำระที่ล้ม
    // กลางทางทิ้งใบ PENDING ไว้โดยที่กลุ่มเลิกชี้ไปหามันแล้ว · ใบนั้นยังถือสิทธิ์ตาม
    // `uq_bms_orders_active_board_game_group` อยู่ ถ้าไม่ปล่อย รอบถัดไปจะชนคีย์ซ้ำที่อ่านไม่ออก
    const live = await client.query<{ id: string }>(
      `SELECT id FROM bms_orders
        WHERE tenant_id = $1 AND board_game_billing_group_id = $2 AND status = 'PENDING'
        FOR UPDATE`,
      [tenantId, groupRow.id]
    );
    for (const row of live.rows) {
      const released = await cancelOrderInTx(client, tenantId, row.id);
      if (!released) {
        return {
          status: "INVALID_ITEM",
          index: -1,
          reason: "ใบจองของบิลบอร์ดเกมนี้อยู่สถานะที่ปล่อยคืนไม่ได้ — ให้ผู้ดูแลตรวจบิลนี้ก่อน",
        };
      }
    }
    if (groupRow.current_order_id) {
      await client.query(
        `UPDATE bms_board_game_billing_groups
            SET current_order_id = NULL, updated_at = now()
          WHERE tenant_id = $1 AND id = $2`,
        [tenantId, groupRow.id]
      );
    }

    // รายการบน tab เป็นของ **server** เสมอ — คนหน้าเครื่องส่งมาเองไม่ได้ ไม่งั้นบิลจะมี
    // ของที่ไม่เคยผ่านการเพิ่มเข้า tab และไม่เคยถูกจอง
    const tabItems = await client.query<{
      product_sku: string; size: string; pack_code: string | null; unit_name: string | null;
      pack_qty: number; base_qty: number; modifier_codes: string[] | null;
    }>(
      `SELECT product_sku, size, pack_code, unit_name, pack_qty, base_qty, modifier_codes
         FROM bms_board_game_group_items
        WHERE tenant_id = $1 AND billing_group_id = $2 AND status = 'ACTIVE'
        ORDER BY added_at, id`,
      [tenantId, groupRow.id]
    );
    if (tabItems.rowCount) {
      items = mergeItems([
        ...items,
        ...tabItems.rows.map((row) => ({
          sku: row.product_sku,
          size: row.size,
          qty: Number(row.pack_qty) * Math.max(1, Number(row.base_qty ?? 1)),
          packCode: row.pack_code,
          packUnitName: row.unit_name,
          packQty: Number(row.pack_qty),
          modifierCodes: row.modifier_codes ?? [],
        })),
      ]);
    }

    if (groupRow.status === "CLOSING") {
      const snapshot = groupRow.charge_snapshot;
      if (!Array.isArray(snapshot)) {
        return { status: "INVALID_ITEM", index: -1, reason: "ข้อมูลค่าเล่นบอร์ดเกมไม่สมบูรณ์" };
      }
      let snapshotTotal = 0;
      for (const raw of snapshot) {
        const line = raw as Record<string, unknown>;
        const amount = Math.round(Number(line.amount) * 100) / 100;
        if (!Number.isFinite(amount) || amount < 0) {
          return { status: "INVALID_ITEM", index: -1, reason: "ข้อมูลค่าเล่นบอร์ดเกมไม่สมบูรณ์" };
        }
        snapshotTotal = Math.round((snapshotTotal + amount) * 100) / 100;
      }
      const amountDue = Math.round(Number(groupRow.amount_due) * 100) / 100;
      if (!Number.isFinite(amountDue) || Math.abs(snapshotTotal - amountDue) > 0.01) {
        return { status: "INVALID_ITEM", index: -1, reason: "ยอดค่าเล่นบอร์ดเกมไม่ตรงกับ snapshot" };
      }
      boardGameExtraLines = [{
        // บอกหมายเลขกลุ่มเฉพาะตอนที่โต๊ะนั้นแยกบิลจริง ไม่งั้นใบเสร็จของโต๊ะปกติจะมีเลขที่ไม่มีความหมาย
        label: Number(groupRow.session_group_count) > 1
          ? `Board game time / ค่าเล่นบอร์ดเกม กลุ่ม ${Number(groupRow.group_no)}`
          : "Board game time / ค่าเล่นบอร์ดเกม",
        qty: 1,
        unitAmount: amountDue,
        vatCategory: "V",
      }];
    } else if (!items.length && !openItems.length) {
      // กลุ่มที่ยังเล่นอยู่และไม่มีอะไรบน tab ไม่มีอะไรให้จอง — ใบจองเปล่าคือบิล ฿0 ที่ไม่มีใครตั้งใจ
      return { status: "INVALID_ITEM", index: -1, reason: "บิลบอร์ดเกมนี้ยังไม่มีรายการให้จอง" };
    }
  }
  const promisedAtDate = input.promisedAt == null ? null : new Date(input.promisedAt);
  if (promisedAtDate && !Number.isFinite(promisedAtDate.getTime())) {
    return { status: "INVALID_ITEM", index: -1, reason: "เวลาที่สัญญาไว้ไม่ถูกต้อง" };
  }
  const requestedSkus = Array.from(new Set(items.map((item) => item.sku)));
  // ⚠️ "หมดวันนี้" (9.55) เป็นด่าน **ตอนรับออร์เดอร์** ไม่ใช่ตอนคิดยอด
  //
  // บิลโต๊ะ (restaurantCheckId) ไม่ได้ส่งตะกร้าใหม่เข้ามา — มันส่ง "ทุกบรรทัดที่ยังอยู่บนบิล"
  // ซ้ำทุกครั้งที่ต้องคิดยอดใหม่ (ส่งครัวรอบถัดไป / ครัวยกเลิกรายการ) ถ้ากรองที่นี่ด้วย
  // เมนูที่ถูกตั้งว่าหมดหลังจากมันถูกเสิร์ฟไปแล้วจะทำให้ **ทั้งโต๊ะเดินต่อไม่ได้**:
  // ส่งครัวรอบใหม่ไม่ได้ → version ค้างไม่เท่า reserved_version → คิดเงินไม่ได้ →
  // และลบบรรทัดที่ส่งครัวไปแล้วก็ไม่ได้ ทางออกเดียวคือ void ทั้งบิลที่ลูกค้ากินไปแล้ว
  //
  // ด่านของบิลโต๊ะอยู่ที่ resolveRestaurantCheckItemRequest() คือตอนที่บรรทัด *เข้า* บิล
  // (พนักงานกดเพิ่ม / รับออร์เดอร์ QR) ซึ่งเป็นจุดเดียวกับที่ช่องทางอื่นถูกกรองที่นี่
  const soldOutGate = input.restaurantCheckId ? [] : requestedSkus;
  const unavailable = soldOutGate.length ? await client.query<{ product_sku: string }>(
    `SELECT product_sku FROM bms_product_menu_unavailability
      WHERE tenant_id = $1 AND location_id = $2
        AND product_sku = ANY($3::text[]) AND resets_at > now()
      ORDER BY product_sku LIMIT 1`,
    [tenantId, locationId, soldOutGate]
  ) : { rowCount: 0, rows: [] as Array<{ product_sku: string }> };
  if (unavailable.rowCount) {
    const sku = unavailable.rows[0].product_sku;
    return { status: "SOLD_OUT_TODAY", sku, size: items.find((item) => item.sku === sku)?.size ?? "" };
  }
  const mergedValidation = validateOrderItems(items);
  if (!mergedValidation.ok) {
    if (mergedValidation.index === -1 && (boardGameBillingGroupId || openItems.length)) {
      // The server-validated session charge is the order's service line.
    } else {
    return {
      status: "INVALID_ITEM",
      index: mergedValidation.index,
      reason: "จำนวนรวมของรายการซ้ำมากเกินกว่าที่ระบบบันทึกได้",
    };
    }
  }

    // ---- ลำดับการล็อกของบิลหน้าร้าน: กะก่อน แล้วค่อยสต็อก ------------
    //
    // `finalizePosSale()` ล็อกแถวกะด้วย FOR UPDATE เป็นคำสั่งแรกของทรานแซกชัน แล้วค่อย
    // ไปตัดสต็อก · ส่วนที่นี่จองสต็อกก่อน แล้วเพิ่งไปแตะแถวกะตอน INSERT bms_orders
    // ซึ่ง FK `pos_shift_id` บังคับ FOR KEY SHARE ให้เอง = **ล็อกสองตัวคนละลำดับกัน**
    //
    // สองบิลที่เดินพร้อมกันบนกะเดียวกันจึงล็อกกันเอง: บิล B ถือสต็อกอยู่แล้วรอ KEY SHARE
    // ของกะ ซึ่งบิล A ถือ FOR UPDATE ไว้ ส่วน A รอสต็อกที่ B ถือ → `40P01` กลางการขาย
    // (เกิดจริงทุกครั้งที่เครื่องเดียวยิงสองคำขอพร้อมกัน เช่น retry ซ้อนกับคำขอเดิม —
    // ไม่ใช่แค่ในเทส เทสแค่ทำให้มันเกิดแน่นอน)
    //
    // ขอล็อกโหมดเดียวกับที่ FK จะขอ (FOR KEY SHARE) ตั้งแต่ต้นทรานแซกชัน ทั้งสองเส้นทาง
    // จึงเรียงเหมือนกันคือ กะ → สต็อก · ไม่ตรวจ `status` ที่นี่โดยตั้งใจ: การตัดสินว่ากะ
    // เปิดอยู่ไหมเป็นหน้าที่ของ finalizePosSale ตามเดิม ที่นี่ทำแค่จัดลำดับล็อก
    if (input.posShiftId) {
      await client.query(
        `SELECT 1 FROM bms_pos_shifts WHERE tenant_id = $1 AND id = $2 FOR KEY SHARE`,
        [tenantId, input.posShiftId]
      );
    }

    // Pack metadata may change after catalog lookup. Re-read it inside the
    // order transaction so active/baseQty/unit/price snapshots never come from
    // stale tool or POS payload data.
    if (input.restaurantCheckId) {
      if (input.channel !== "pos") return { status: "INVALID_ITEM", index: 0, reason: "Restaurant check requires POS" };
      items = await restaurantOrderItemsInTx(client, tenantId, input.restaurantCheckId, locationId);
      if (!items.length) return { status: "EMPTY" };
    }
    const canonicalPacks = await revalidateOrderPacksInTx(client, tenantId, items, salesSurface, locationId);
    if (!canonicalPacks.ok) {
      return {
        status: "PACK_NOT_FOUND",
        sku: canonicalPacks.sku,
        size: canonicalPacks.size,
        packCode: canonicalPacks.packCode,
      };
    }
    for (const [index, item] of canonicalPacks.items.entries()) {
      if (item.restaurantCheckItemId && item.qty !== items[index].qty) {
        return { status: "INVALID_ITEM", index, reason: "RESTAURANT_PACK_CHANGED: หน่วยขายเปลี่ยน กรุณาตรวจสอบรายการอาหารก่อนส่งครัว" };
      }
    }
    items = canonicalPacks.items;

    // Only a server-accepted, unexpired quote may replace catalog pricing. Read it
    // inside the order transaction; the converter holds its header FOR UPDATE.
    const quotePrices = new Map<string, { agreedUnitPrice: number; packQty: number }>();
    let quoteShippingFee: number | null = null;
    let quoteSiteAddress: string | null = null;
    let retailFulfillmentType: "PICKUP" | "DELIVERY" | null = retailPickup ? "PICKUP" : null;
    if (input.approvedQuoteId) {
      if (input.channel !== "web" || !input.customerId || input.couponCode || input.pointsToRedeem
        || input.manualDiscount || input.extraLines?.length || input.openItems?.length
        || input.restaurantCheckId || input.boardGameBillingGroupId) {
        return { status: "INVALID_ITEM", index: -1, reason: "QUOTE_COMBINATION_NOT_ALLOWED" };
      }
      const quote = await client.query<{
        customer_id: string; location_id: string; shipping_fee: string | null;
        delivery_terms: "PICKUP" | "DELIVERY"; site_address: string | null;
        vat_snapshot: { settings?: Record<string, unknown> } | null;
      }>(
        `SELECT customer_id,location_id,shipping_fee,delivery_terms,site_address,vat_snapshot
           FROM bms_sales_quotations
          WHERE tenant_id=$1 AND id=$2 AND status='ACCEPTED' AND expires_at>now()`,
        [tenantId, input.approvedQuoteId]
      );
      const header = quote.rows[0];
      if (!header || header.customer_id !== input.customerId || header.location_id !== locationId
        || header.shipping_fee == null || !header.vat_snapshot?.settings) {
        return { status: "INVALID_ITEM", index: -1, reason: "QUOTE_NOT_ACCEPTED_OR_EXPIRED" };
      }
      if (header.delivery_terms === "DELIVERY" && !header.site_address?.trim()) {
        return { status: "INVALID_ITEM", index: -1, reason: "QUOTE_SITE_ADDRESS_MISSING" };
      }
      retailFulfillmentType = header.delivery_terms;
      quoteSiteAddress = header.delivery_terms === "DELIVERY" ? header.site_address!.trim() : null;
      const currentVat = await getVatSettings(tenantId, client);
      const frozenVat = header.vat_snapshot.settings;
      if (frozenVat.vatRegistered !== currentVat.vatRegistered
        || frozenVat.priceIncludesVat !== currentVat.priceIncludesVat
        || frozenVat.vatRate !== currentVat.vatRate
        || frozenVat.vatRounding !== currentVat.vatRounding) {
        return { status: "INVALID_ITEM", index: -1, reason: "QUOTE_TAX_SETTINGS_CHANGED" };
      }
      const quoted = await client.query<{
        product_sku: string; size: string; pack_code: string; pack_qty: number;
        base_qty: number; agreed_unit_price: string;
      }>(
        `SELECT product_sku,size,pack_code,pack_qty,base_qty,agreed_unit_price
           FROM bms_sales_quotation_lines WHERE tenant_id=$1 AND quote_id=$2`,
        [tenantId, input.approvedQuoteId]
      );
      if (quoted.rows.length !== items.length) {
        return { status: "INVALID_ITEM", index: -1, reason: "QUOTE_LINES_CHANGED" };
      }
      for (const line of quoted.rows) {
        const key = JSON.stringify([line.product_sku, line.size, normalizePackCode(line.pack_code)]);
        quotePrices.set(key, { agreedUnitPrice: Number(line.agreed_unit_price), packQty: Number(line.pack_qty) });
      }
      for (const [index, item] of items.entries()) {
        const key = JSON.stringify([item.sku, item.size, normalizePackCode(item.packCode)]);
        const agreed = quotePrices.get(key);
        if (!agreed || item.qty !== Number(quoted.rows.find((line) =>
          line.product_sku === item.sku && line.size === item.size
          && normalizePackCode(line.pack_code) === normalizePackCode(item.packCode))?.base_qty)
          || (item.packQty ?? item.qty) !== agreed.packQty) {
          return { status: "INVALID_ITEM", index, reason: "QUOTE_UNIT_OR_QUANTITY_CHANGED" };
        }
      }
      quoteShippingFee = Number(header.shipping_fee);
    }

    // Enforce pharmacy sale policy before reserving any inventory. The model,
    // UI and channel adapters are not regulatory authority.
    // channel "pos" is the physical counter; everything else reaches the shop
    // over the internet. ONLINE_SALE_PROHIBITED is the only policy that reads
    // this, and at the counter it demands a pharmacist instead of refusing
    // outright — see evaluatePharmacySale().
    const pharmacySale = await checkPharmacySaleInTx(
      client,
      tenantId,
      items,
      input.pharmacyApprovedAssessmentId,
      input.channel === "pos" ? "counter" : "online",
      // The customer row is resolved further down, but the id the caller
      // supplied is the one the register/checkout is selling to, and it is all
      // the gate needs: it only refuses when the approval names a DIFFERENT
      // patient. Passing it here keeps the check inside the same locked read of
      // the assessment row.
      input.customerId ?? null,
      // การอนุมัติที่เคาน์เตอร์ใช้ได้กับช่องทาง POS เท่านั้น — ตัดที่นี่อีกชั้นหนึ่ง
      // ไม่ต้องพึ่ง route ใดเลย (checkPharmacySaleInTx ก็ตัดด้วย channel เองอีกที)
      input.channel === "pos" ? input.pharmacistCounterAuthorization ?? null : null
    );
    if (!pharmacySale.allowed) {
      return {
        status: pharmacySale.status,
        sku: pharmacySale.sku,
        salePolicy: pharmacySale.salePolicy,
        ...(pharmacySale.maxQuantity == null ? {} : { maxQuantity: pharmacySale.maxQuantity }),
        ...(pharmacySale.requested == null ? {} : { requested: pharmacySale.requested }),
        ...(pharmacySale.blockers.length === 0 ? {} : { blockers: pharmacySale.blockers }),
      };
    }

    // ---- เภสัชกรที่รับผิดชอบกะนี้ (9.29) -------------------------------
    // เขียนก่อนไปแตะ bms_inventory **โดยตั้งใจ**: finalizePosSale() ล็อกแถวกะก่อน
    // แล้วค่อยตัดสต็อก ถ้าที่นี่ทำสลับกัน (ล็อกสต็อกไว้แล้วค่อยล็อกกะ) สองคำขอที่วิ่ง
    // พร้อมกันบนกะเดียวกันจะไขว้กันเป็น deadlock (40P01) กลางบิล
    // · เขียนเฉพาะเมื่อยังว่าง — ไม่ทับคนที่ลงเวรไว้ตอนเปิดกะ (7.97 บันทึกเฉพาะกรณี
    //   คนเปิดกะเป็นเภสัชกรเอง จึงมีกะที่ไม่มีใครบันทึกไว้เลยเป็นปกติ)
    const counterAuthorizedSkus = pharmacySale.counterAuthorizedSkus ?? [];
    const counterAuthorizer =
      counterAuthorizedSkus.length > 0 ? input.pharmacistCounterAuthorization ?? null : null;
    if (counterAuthorizer && input.posShiftId) {
      await client.query(
        `UPDATE bms_pos_shifts SET pharmacist_user_id = $3
          WHERE tenant_id = $1 AND id = $2 AND pharmacist_user_id IS NULL`,
        [tenantId, input.posShiftId, counterAuthorizer.pharmacistUserId]
      );
    }

    // ---- เคสในคิวที่ถูกแทนที่ด้วยการอนุมัติที่เครื่อง (9.29) --------------
    // ปิดในทรานแซกชันนี้ ไม่ใช่ยิงหลัง commit: ถ้าคิวอนุมัติเคสคาบเกี่ยวกับการขาย เส้นทาง
    // เดิม (best-effort หลัง commit) ปิดไม่ได้เพราะไม่รับสถานะ APPROVED แล้วทิ้งใบอนุมัติ
    // ที่ยังใช้ขายตะกร้าเดิมได้อีกใบไว้เงียบ ๆ
    // · อยู่ตรงนี้ (ก่อนสต็อก) เพราะมันล็อกแถวเคส และ checkPharmacySaleInTx ก็ล็อกแถวเคส
    //   ก่อนสต็อกเหมือนกัน — ล็อกลำดับเดียวกันทุกเส้นทางคือสิ่งที่กัน deadlock
    if (counterAuthorizer && input.pharmacySupersededAssessmentId) {
      const outcome = await closeAssessmentSupersededByCounterInTx(
        client,
        tenantId,
        input.pharmacySupersededAssessmentId,
        {
          posShiftId: input.posShiftId ?? null,
          basket: items.map((it) => ({ sku: it.sku, size: it.size, qty: it.qty })),
          pharmacistUserId: counterAuthorizer.pharmacistUserId,
        }
      );
      // ไม่ล้มบิลเพราะเรื่องนี้ — ของถูกจ่ายไปแล้วตามการตัดสินของเภสัชกร · แต่ต้องเห็นใน
      // log เพราะทุกผลที่ไม่ใช่ CLOSED หมายความว่ามีเคสค้างในคิวที่ต้องมีคนไปดู
      if (outcome !== "CLOSED") {
        console.error(
          "[PHARMACY] ปิดเคสที่ถูกแทนด้วยการอนุมัติหน้าเคาน์เตอร์ไม่ได้",
          input.pharmacySupersededAssessmentId,
          outcome
        );
      }
    }

    const lines: CreatedLine[] = [];
    let total = 0;

    // Resolve every sold line to immutable base-unit stock effects once. Bundle,
    // recipe and modifier expansion must not be reimplemented in reserve, FEFO,
    // return and cancellation paths; all of them read bms_order_stock_lines.
    const resolvedConsumption: ResolvedStockConsumption[] = [];
    for (const item of items) {
      try {
        if (item.restaurantStockSnapshot) {
          const snapshot = readRestaurantItemSnapshot(item.restaurantStockSnapshot, item.sku, item.size, item.qty);
          resolvedConsumption.push(snapshot.consumption);
          continue;
        }
        resolvedConsumption.push(await resolveStockConsumptionInTx(client, tenantId, {
          sku: item.sku,
          size: item.size,
          qty: item.qty,
          packCode: item.packCode,
          modifierCodes: item.modifierCodes,
        }));
      } catch (error) {
        if (error instanceof Error && error.message.startsWith("BUNDLE_INCOMPLETE:")) {
          return { status: "BUNDLE_INCOMPLETE", sku: item.sku };
        }
        return { status: "INVALID_ITEM", index: resolvedConsumption.length, ...stockRuleRefusal(error) };
      }
    }

    // เก็บทั้งยอดต่อ SKU+ไซซ์และยอดรวม SKU: แต่ละ price tier เลือก scope ของตัวเอง
    const variantKey = (sku: string, size: string) => `${sku}\u0000${size}`;
    const qtyByVariant = new Map<string, number>();
    const qtyBySku = new Map<string, number>();
    const promoQtyByVariant = new Map<string, number>();
    for (const it of items) {
      const key = variantKey(it.sku, it.size);
      qtyByVariant.set(key, (qtyByVariant.get(key) ?? 0) + Math.max(0, it.qty));
      qtyBySku.set(it.sku, (qtyBySku.get(it.sku) ?? 0) + Math.max(0, it.qty));
      // Pack units count toward wholesale thresholds, but the pack row already
      // states its own price and is wholly outside promotions. Counting it here
      // would both unlock a loose-unit promo and charge those pack pieces again.
      if (it.packUnitPrice == null) {
        promoQtyByVariant.set(key, (promoQtyByVariant.get(key) ?? 0) + Math.max(0, it.qty));
      }
    }
    const productSkus = Array.from(new Set(items.map((item) => item.sku)));

    // Modifier codes come from the client, but their prices never do. Resolve
    // every active surcharge inside the same tenant transaction that creates
    // the order so the POS preview cannot become price authority.
    const selectedModifierCodes = Array.from(new Set(items.flatMap((item) => item.modifierCodes ?? [])));
    const modifierPriceByKey = new Map<string, number>();
    const modifierRules = await client.query<{
      product_sku: string; product_name: string; size: string; code: string; price_delta: string;
      group_code: string; group_name: string; selection_type: "SINGLE" | "MULTIPLE";
      min_select: number; max_select: number | null; on_sale: boolean;
    }>(
      `SELECT modifier.product_sku, product.name AS product_name, modifier.size, upper(modifier.code) AS code,
              (modifier.active AND group_row.active) AS on_sale, modifier.price_delta, group_row.code AS group_code, group_row.name AS group_name,
              group_row.selection_type, group_row.min_select, group_row.max_select
         FROM bms_product_modifiers modifier
         JOIN bms_product_modifier_groups group_row
           ON group_row.tenant_id = modifier.tenant_id AND group_row.id = modifier.group_id
         JOIN bms_products product
           ON product.tenant_id = modifier.tenant_id AND product.sku = modifier.product_sku
        WHERE modifier.tenant_id = $1 AND modifier.product_sku = ANY($2::text[])
          AND ((modifier.active AND group_row.active) OR ($3::boolean AND upper(modifier.code) = ANY($4::text[])))
        ORDER BY (modifier.active AND group_row.active)`,
      [tenantId, productSkus, items.some((item) => item.restaurantStockSnapshot), selectedModifierCodes]
    );
    const modifiersOnSale = new Set<string>();
    const rulesByVariant = new Map<string, typeof modifierRules.rows>();
    for (const modifier of modifierRules.rows) {
      if (selectedModifierCodes.includes(modifier.code)) {
        modifierPriceByKey.set(
          `${modifier.product_sku}\u0000${modifier.size}\u0000${modifier.code}`,
          Number(modifier.price_delta ?? 0)
        );
      }
      if (!modifier.on_sale) continue;
      modifiersOnSale.add(`${modifier.product_sku}\u0000${modifier.size}\u0000${modifier.code}`);
      const key = `${modifier.product_sku}\u0000${modifier.size}`;
      const list = rulesByVariant.get(key) ?? [];
      list.push(modifier);
      rulesByVariant.set(key, list);
    }
    for (const [index, item] of items.entries()) {
      const selected = item.modifierCodes ?? [];
      // A dish already sent keeps the options it was cooked with, whatever the menu offers now.
      const known = item.restaurantStockSnapshot ? modifierPriceByKey : modifiersOnSale;
      const missing = selected.find((code) => !known.has(
        `${item.sku}\u0000${item.size}\u0000${code}`
      ));
      const rules = rulesByVariant.get(`${item.sku}\u0000${item.size}`) ?? [];
      const refuse = (code: StockRuleCode, detail: string, limit?: number) => ({ status: "INVALID_ITEM" as const, index,
        ...stockRuleRefusal(new StockRuleError(code, `${code}:${detail}`, { menu: rules[0]?.product_name ?? item.sku, detail, limit })) });
      if (missing) return refuse("MODIFIER_NOT_FOUND", missing);
      if (item.restaurantStockSnapshot) continue;
      const groups = new Map<string, typeof rules>();
      for (const rule of rules) {
        const group = groups.get(rule.group_code) ?? [];
        group.push(rule);
        groups.set(rule.group_code, group);
      }
      for (const group of groups.values()) {
        const first = group[0];
        if (!first) continue;
        const selectedCount = group.filter((rule) => selected.includes(rule.code)).length;
        if (selectedCount < Number(first.min_select)) {
          return refuse("MODIFIER_GROUP_MIN", first.group_name, Number(first.min_select));
        }
        if (first.max_select != null && selectedCount > Number(first.max_select)) {
          return refuse("MODIFIER_GROUP_MAX", first.group_name, Number(first.max_select));
        }
        if (first.selection_type === "SINGLE" && selectedCount > 1) {
          return refuse("MODIFIER_GROUP_SINGLE", first.group_name, 1);
        }
      }
    }

    // 9.65: อ่านทั้งบันไดของทั้งร้าน (location_id IS NULL) และของสาขาที่กำลังขาย แล้วให้
    // pickPriceTiersForLocation() ตัดสิน — ฟังก์ชันตัวเดียวกับที่ resolvePosScan ใช้พรีวิว
    // ที่จอ ไม่งั้นจอกับ server คิดคนละยอดแล้วบิลถูกทิ้งทั้งใบหน้าลูกค้า
    const tierRows = await client.query<{
      product_sku: string; location_id: string | null; min_qty: number; unit_price: string | null;
      scope: PriceTier["scope"]; discount_pct: string | null; size: string | null;
    }>(
      `SELECT product_sku, location_id, min_qty, unit_price, scope, discount_pct, size
         FROM bms_product_price_tiers
        WHERE tenant_id = $1 AND product_sku = ANY($2::text[])
          AND (location_id IS NULL OR location_id = $3)
        ORDER BY product_sku, min_qty`,
      [tenantId, productSkus, locationId]
    );
    const scopedTiersBySku = new Map<string, ScopedPriceTier[]>();
    for (const row of tierRows.rows) {
      const list = scopedTiersBySku.get(row.product_sku) ?? [];
      list.push({
        locationId: row.location_id ?? null,
        minQty: Number(row.min_qty),
        scope: row.scope,
        size: row.size,
        unitPrice: row.unit_price == null ? null : Number(row.unit_price),
        discountPct: row.discount_pct == null ? null : Number(row.discount_pct),
      });
      scopedTiersBySku.set(row.product_sku, list);
    }
    const tiersBySku = new Map<string, PriceTier[]>();
    for (const [sku, scoped] of scopedTiersBySku) {
      tiersBySku.set(sku, pickPriceTiersForLocation(scoped, locationId));
    }

    // ---- โปรโมชัน ซื้อ X แถม Y / N ชิ้นราคาเดียว (8.7) -----------
    // เป็นกลไก "ราคาของกลุ่มชิ้น" ไม่ใช่ส่วนลดชั้นที่ 5 — โปรที่ร้านประกาศไว้จึงไม่ถูก
    // ตัดด้วยเพดาน max_discount_pct ของบิลนั้น (ดูเหตุผลเต็มใน migration 8.7)
    // 9.61: อ่านทั้งโปรทั้งร้าน (location_id IS NULL) และโปรของสาขาที่กำลังขาย แล้วให้
    // pickPromotionForLocation() ตัดสิน — ต้องเป็นฟังก์ชันตัวเดียวกับที่ resolvePosScan
    // ใช้พรีวิวที่จอ ไม่งั้นจอกับ server คิดคนละยอดแล้วบิลถูกทิ้งทั้งใบหน้าลูกค้า
    const promoRows = await client.query<any>(
      `SELECT promo.*
         FROM bms_product_promotions promo
        WHERE tenant_id = $1 AND (product_sku = ANY($2::text[]) OR to_jsonb(promo)->>'gift_sku' = ANY($2::text[])) AND active
          AND (location_id IS NULL OR location_id = $3)
          AND (starts_at IS NULL OR starts_at <= now())
          AND (ends_at   IS NULL OR ends_at   >  now())`,
      [tenantId, productSkus, locationId]
    );
    const scopedPromosBySku = new Map<string, ScopedPromotion[]>();
    for (const row of promoRows.rows) {
      if (row.sales_surface && row.sales_surface!==salesSurface) continue;
      const promotion = promotionFromRow(row);
      if (!promotion || (promotion.kind === "BUY_A_GET_B" && salesSurface !== "RETAIL_POS")) continue;
      const scoped = scopedPromosBySku.get(row.product_sku) ?? [];
      scoped.push({
        locationId: row.location_id ?? null,
        promotion,
      });
      scopedPromosBySku.set(row.product_sku, scoped);
    }
    const promoBySku = new Map<string, Promotion>();
    for (const [sku, scoped] of scopedPromosBySku) {
      const picked = pickPromotionForLocation(scoped, locationId);
      if (picked) promoBySku.set(sku, picked);
    }
    // กระจายยอดโปรที่คิดครั้งเดียวต่อ SKU+ไซซ์กลับลงทุกบรรทัดเป็น "ยอดเงินจริง"
    // แบบสตางค์ต่อสตางค์ โดยบรรทัดสุดท้ายรับเศษจากการปัด ไม่ยัดเป็นส่วนลดทั้งบิล
    // (ส่วนลดทั้งบิลถูกเกลี่ยข้ามหมวด VAT และอยู่ใต้เพดานส่วนลด จึงใช้แทนไม่ได้)
    const promoLineAmountByIndex = new Map<number, number>();
    const looseIndexesByVariant = new Map<string, number[]>();
    items.forEach((item, index) => {
      if (item.packUnitPrice != null) return;
      const key = variantKey(item.sku, item.size);
      const indexes = looseIndexesByVariant.get(key) ?? [];
      indexes.push(index);
      looseIndexesByVariant.set(key, indexes);
    });
    for (const [key, indexes] of looseIndexesByVariant) {
      const first = items[indexes[0]];
      const promo = promotionForVariant(promoBySku.get(first.sku) ?? null, first.size);
      if (!promo || promo.kind === "BUY_A_GET_B") continue;
      const qty = promoQtyByVariant.get(key) ?? 0;
      const promotedCents = Math.round(applyPromotion(
        await getVariantBasePriceInTx(client, tenantId, first.sku, first.size, locationId, !!first.restaurantStockSnapshot) ?? 0,
        qty,
        promo
      ).amount * 100);
      let allocatedCents = 0;
      let cumulativeQty = 0;
      indexes.forEach((index, position) => {
        cumulativeQty += items[index].qty;
        const cents = input.restaurantCheckId
          ? Math.round(promotedCents * cumulativeQty / qty) - allocatedCents
          : position === indexes.length - 1
          ? promotedCents - allocatedCents
          : Math.round(promotedCents * (items[index].qty / qty));
        allocatedCents += cents;
        promoLineAmountByIndex.set(index, cents / 100);
      });
    }

    // สาขาที่จะตัดสต็อก — ทุกรายการในบิลเดียวต้องมาจากสาขาเดียวกัน
    // Derived products (bundle/menu) are sold lines but hold no stock themselves.
    // Keep their zero row for the historical order-item FK, then reserve only the
    // globally sorted, aggregated component lines to keep lock order deterministic.
    for (const [index, consumption] of resolvedConsumption.entries()) {
      if (!consumption.derived) continue;
      await client.query(
        `INSERT INTO bms_inventory
           (tenant_id, location_id, product_sku, size, current_stock, reserved_stock)
         VALUES ($1,$2,$3,$4,0,0)
         ON CONFLICT (tenant_id, location_id, product_sku, size) DO NOTHING`,
        [tenantId, locationId, items[index].sku, items[index].size]
      );
    }

    const cookedIds = items.filter((item) => item.restaurantStockSnapshot).map((item) => item.restaurantCheckItemId);
    const cookedDay = new Map(cookedIds.length ? (await client.query<{ id: string; day: string }>(
      `SELECT id, (sent_at AT TIME ZONE 'Asia/Bangkok')::date::text AS day FROM bms_restaurant_check_items
        WHERE tenant_id = $1 AND id = ANY($2::uuid[]) AND sent_at IS NOT NULL`, [tenantId, cookedIds]
    )).rows.map((row) => [row.id, row.day] as const) : []);
    const stockNeeds = new Map<string, { sku: string; size: string; qty: number; cooked: Array<{ qty: number; day: string }> }>();
    for (const [index, consumption] of resolvedConsumption.entries()) {
      const day = items[index].restaurantStockSnapshot && cookedDay.get(items[index].restaurantCheckItemId ?? "");
      for (const stockLine of consumption.lines) {
        const key = `${stockLine.sku}\u0000${stockLine.size}`;
        const current = stockNeeds.get(key) ?? { sku: stockLine.sku, size: stockLine.size, qty: 0, cooked: [] };
        current.qty += stockLine.qty;
        if (day) current.cooked.push({ qty: stockLine.qty, day });
        stockNeeds.set(key, current);
      }
    }
    const availableAfterByStockKey = new Map<string, number>();
    const orderedStockNeeds = [...stockNeeds.values()].sort((a, b) =>
      a.sku === b.sku ? a.size.localeCompare(b.size) : a.sku.localeCompare(b.sku)
    );
    for (const need of orderedStockNeeds) {
      const quality = await qualityStock(client, tenantId, locationId, need.sku, need.size);
      // What the kitchen already used may come from a lot that expired since; everything else needs a sellable one.
      // Every open table's cooked food shares those old lots, so they are matched together.
      const expired = quality.lots.some((lot) => lot.usable && lot.qty > 0 && lot.expiry_date && lot.expiry_date < quality.day);
      const cooked = !expired ? [] : [...need.cooked, ...quality.reserved > 0
        ? await cookedOnOpenTables(client, tenantId, locationId, need.sku, need.size) : []];
      const free = quality.sellable - quality.reserved + cookedFromExpiredLots(quality.lots, cooked, quality.day);
      if (!quality.reconciled || free < need.qty) return { status: "INSUFFICIENT", sku: need.sku, size: need.size, available: quality.reconciled ? quality.available : 0, requested: need.qty };
      const reserved = await client.query<{ available_after: number }>(
        `UPDATE bms_inventory
            SET reserved_stock = reserved_stock + $3, updated_at = now()
          WHERE tenant_id = $4 AND location_id = $5 AND product_sku = $1 AND size = $2
            AND (current_stock - reserved_stock) >= $3
          RETURNING (current_stock - reserved_stock) AS available_after`,
        [need.sku, need.size, need.qty, tenantId, locationId]
      );
      if (!reserved.rowCount) {
        const current = await client.query<{ available: number }>(
          `SELECT (current_stock - reserved_stock) AS available
             FROM bms_inventory
            WHERE tenant_id = $3 AND location_id = $4 AND product_sku = $1 AND size = $2`,
          [need.sku, need.size, tenantId, locationId]
        );
        if (!current.rowCount) return { status: "NOT_FOUND", sku: need.sku, size: need.size };
        return {
          status: "INSUFFICIENT",
          sku: need.sku,
          size: need.size,
          available: Number(current.rows[0].available),
          requested: need.qty,
        };
      }
      availableAfterByStockKey.set(
        `${need.sku}\u0000${need.size}`,
        Number(reserved.rows[0].available_after)
      );
    }

    // Cost uses the exact immutable stock-consumption shape that reservation and
    // settlement use. A recipe/bundle/modifier therefore snapshots component cost,
    // while a direct sale snapshots its own product cost. Any missing component
    // keeps the whole sold line unknown — never silently substitute zero.
    const consumedSkus = Array.from(new Set(
      resolvedConsumption.flatMap((consumption) => consumption.lines.map((line) => line.sku))
    ));
    const consumedCosts = consumedSkus.length === 0
      ? { rows: [] as Array<{ sku: string; cost_price: string | null }> }
      : await client.query<{ sku: string; cost_price: string | null }>(
          `SELECT sku, cost_price FROM bms_products
            WHERE tenant_id=$1 AND sku=ANY($2::text[])`,
          [tenantId, consumedSkus]
        );
    const componentCostBySku = new Map(
      consumedCosts.rows.map((row) => [row.sku, row.cost_price == null ? null : Number(row.cost_price)])
    );

    for (const [itemIndex, it] of items.entries()) {
      // ดึงราคา (สินค้าต้อง active)
      const prod = await client.query<{ price: string; name: string; vat_category: string; cost_price: string | null }>(
        `SELECT p.price, p.name, p.vat_category, p.cost_price
           FROM bms_products p
          WHERE p.tenant_id = $2 AND p.sku = $1
            AND ($4::boolean OR (p.active AND EXISTS (
              SELECT 1 FROM bms_product_sales_surfaces surface
               WHERE surface.tenant_id = p.tenant_id AND surface.product_sku = p.sku
                 AND surface.surface = $3 AND surface.enabled
            )))`,
        [it.sku, tenantId, salesSurface, !!it.restaurantStockSnapshot]
      );
      if (prod.rowCount === 0) {
        return { status: "NOT_FOUND", sku: it.sku, size: it.size };
      }

      const listPrice = await getVariantBasePriceInTx(client, tenantId, it.sku, it.size, locationId, !!it.restaurantStockSnapshot);
      if (listPrice == null) {
        return { status: "NOT_FOUND", sku: it.sku, size: it.size };
      }
      // A customer cannot order a size the shop switched off. Staff, accepted quotes and orders a
      // delivery platform already took payment for still go through.
      if (CUSTOMER_ORDER_CHANNELS.has(input.channel) && !input.approvedQuoteId
        && await isVariantSwitchedOffInTx(client, tenantId, it.sku, it.size)) {
        return { status: "NOT_FOUND", sku: it.sku, size: it.size };
      }
      const key = variantKey(it.sku, it.size);
      // ราคาส่ง (8.1) — ไม่มีขั้นไหนเข้าเงื่อนไข = ได้ราคาป้ายตามเดิม
      // บรรทัดที่ขายเป็นหน่วยขาย (pack) ไม่ถูกแตะ: ราคา pack บอกตรง ๆ ว่ากล่องนี้
      // ราคาเท่านี้ ให้สองกลไกแย่งกันตัดสินราคาจะอธิบายบิลไม่ได้
      const baseUnitPrice = it.packUnitPrice != null
        ? listPrice
        : unitPriceForQty(
            listPrice,
            tiersBySku.get(it.sku) ?? [],
            qtyByVariant.get(key) ?? it.qty,
            qtyBySku.get(it.sku) ?? it.qty,
            it.size
          );
      // ราคาต่อหน่วยขาย (กล่อง) ถูกกว่าราคาต่อหน่วยฐาน × จำนวน เสมอ → ยอดบิลต้องคิดจาก
      // ราคาหน่วยขายเมื่อมี ส่วน line_amount เป็นยอดเงินจริงของบรรทัด และ unit_price
      // เป็นค่าเฉลี่ยต่อชิ้นที่ปัดทศนิยมสำหรับแสดงผลเท่านั้น
      const packQty = it.packQty ?? null;
      const basePackUnitPrice = it.packUnitPrice ?? null;
      const modifierUnitPrice = (it.modifierCodes ?? []).reduce((sum, code) => (
        sum + (modifierPriceByKey.get(`${it.sku}\u0000${it.size}\u0000${code}`) ?? 0)
      ), 0);
      const soldUnitQty = packQty ?? it.qty;
      const modifierTotal = Math.round(modifierUnitPrice * soldUnitQty * 100) / 100;
      const consumption = resolvedConsumption[itemIndex];
      const costParts = consumption.lines.length > 0
        ? consumption.lines.map((line) => ({ qty: line.qty, cost: componentCostBySku.get(line.sku) ?? null }))
        : [{ qty: it.qty, cost: prod.rows[0].cost_price == null ? null : Number(prod.rows[0].cost_price) }];
      const hasCompleteCost = costParts.every((part) => part.cost != null);
      const costAmountSnapshot = it.restaurantStockSnapshot ? it.restaurantStockSnapshot.costAmount : hasCompleteCost
        ? Math.round(costParts.reduce((sum, part) => sum + part.qty * Number(part.cost), 0) * 100) / 100
        : null;
      // line_amount is the exact monetary authority. unit_price remains a rounded
      // per-unit reference because a 3-for-100 line cannot fit exactly in NUMERIC(12,2).
      const agreedQuote = quotePrices.get(JSON.stringify([it.sku, it.size, normalizePackCode(it.packCode)]));
      const weightedRate = await currentWeightedKgRate(client, tenantId, it.sku, it.size, true);
      // An open restaurant check must stay payable; its lines were accepted when they were ordered.
      if (listPrice <= 0 && !(Number(it.packUnitPrice) > 0) && !agreedQuote && !weightedRate && !input.restaurantCheckId
        && await isSellingPriceMissingInTx(client, tenantId, it.sku, it.size, locationId)) {
        return { status: "INVALID_ITEM", index: itemIndex, reason: `${it.sku} ยังไม่ได้ตั้งราคาขาย` };
      }
      let weightedEvidence: { rateCents: string; basisGrams: 1000; revisionNo: number;
        labels: Array<{ barcode: string; copies: number; grams: number }>; rounding: string } | null = null;
      let weightedLineAmount: number | null = null;
      if (weightedRate) {
        if (input.channel !== "pos" || input.posSalesSurface === "RESTAURANT_POS"
          || normalizePackCode(it.packCode) !== "BASE"
          || agreedQuote != null || (it.modifierCodes ?? []).length || !it.verifiedScaleLabels?.length) {
          return { status: "INVALID_ITEM", index: itemIndex, reason: "WEIGHTED_SCALE_LABEL_REQUIRED" };
        }
        const mapping = await client.query<{scale_item_code:string;scale_size:string}>(
          `SELECT scale_item_code,scale_size FROM bms_product_stock_policies
            WHERE tenant_id=$1 AND product_sku=$2 AND stock_policy='WEIGHTED' AND base_unit='GRAM'`,
          [tenantId,it.sku]);
        const mapped = mapping.rows[0];
        let grams = 0;
        let amountCents = 0n;
        const labels: Array<{barcode:string;copies:number;grams:number}> = [];
        for (const label of it.verifiedScaleLabels) {
          const parsed = parseScaleBarcode(label.barcode);
          if (!parsed || parsed.kind !== "WEIGHT" || !mapped
            || parsed.itemCode !== mapped.scale_item_code || it.size !== mapped.scale_size
            || !Number.isSafeInteger(label.copies) || label.copies < 1) {
            return {status:"INVALID_ITEM",index:itemIndex,reason:"WEIGHTED_SCALE_LABEL_INVALID"};
          }
          grams += parsed.grams * label.copies;
          amountCents += weightedKgLineCents(weightedRate.rateCents,parsed.grams) * BigInt(label.copies);
          labels.push({barcode:label.barcode,copies:label.copies,grams:parsed.grams});
        }
        if (grams !== it.qty || amountCents < 1n) {
          return {status:"INVALID_ITEM",index:itemIndex,reason:"WEIGHTED_SCALE_QUANTITY_INVALID"};
        }
        weightedLineAmount = weightedKgMoney(amountCents);
        weightedEvidence = {rateCents:weightedRate.rateCents,basisGrams:1000,
          revisionNo:weightedRate.revisionNo,labels,rounding:"HALF_UP_PER_LABEL"};
      }
      const productLineAmount = weightedLineAmount != null ? weightedLineAmount : agreedQuote != null
        ? agreedQuote.agreedUnitPrice * agreedQuote.packQty
        : promoLineAmountByIndex.get(itemIndex)
        ?? (basePackUnitPrice != null && packQty != null
          ? basePackUnitPrice * packQty
          : baseUnitPrice * it.qty);
      const lineAmount = Math.round((productLineAmount + modifierTotal) * 100) / 100;
      const unitPrice = Math.round((
        (it.qty > 0 ? productLineAmount / it.qty : 0)
        + (it.qty > 0 ? modifierTotal / it.qty : 0)
      ) * 100) / 100;
      const packUnitPrice = agreedQuote != null && isFixedPricePack(it.packCode)
        ? agreedQuote.agreedUnitPrice
        : basePackUnitPrice == null
        ? null
        : basePackUnitPrice + modifierUnitPrice;
      const unitCodeRow = await client.query<{ unit_code: string | null }>(
        `SELECT unit_code FROM bms_product_packs
          WHERE tenant_id=$1 AND product_sku=$2
            AND upper(pack_code)=upper(COALESCE($3,'BASE'))
            AND (size IS NULL OR size=$4)
          ORDER BY size NULLS LAST LIMIT 1`,
        [tenantId,it.sku,it.packCode ?? null,it.size]
      );
      const packUnitCode = unitCodeRow.rows[0]?.unit_code ?? null;

      // โปรคิดครั้งเดียวต่อ SKU+ไซซ์ เพื่อไม่ให้ราคา/จำนวนของคนละไซซ์ปนกัน
      // บรรทัดที่ขายเป็น pack ไม่เข้าโปร ด้วยเหตุผลเดียวกับขั้นราคาส่ง
      const promo = packUnitPrice != null || weightedRate ? null : promotionForVariant(promoBySku.get(it.sku) ?? null,it.size);
      total += lineAmount;
      lines.push({
        sku: it.sku,
        name: prod.rows[0].name,
        size: it.size,
        qty: it.qty,
        unitPrice,
        lineAmount,
        receiptUnitPrice: weightedRate ? unitPrice
          : agreedQuote != null
          ? agreedQuote.agreedUnitPrice
          : (basePackUnitPrice ?? listPrice) + modifierUnitPrice,
        pricingSnapshot: {
          source: "SALE",
          priceTiers: agreedQuote == null && !weightedRate ? canonicalPriceTiers(tiersBySku.get(it.sku) ?? []) : [],
          promotion: agreedQuote == null && promo?.kind !== "BUY_A_GET_B" ? promo : null,
          modifierUnitPrice,
          ...(weightedEvidence ? { weightedKg: weightedEvidence } : {}),
          ...(agreedQuote == null ? {} : { quotation: { quoteId: input.approvedQuoteId!,
            agreedUnitPrice: agreedQuote.agreedUnitPrice, packQty: agreedQuote.packQty } }),
        },
        availableAfter: resolvedConsumption[itemIndex].derived
          ? resolvedConsumption[itemIndex].lines.length === 0 ? null : Math.min(...resolvedConsumption[itemIndex].lines.map((line) =>
              availableAfterByStockKey.get(`${line.sku}\u0000${line.size}`) ?? 0
            ))
          : availableAfterByStockKey.get(`${it.sku}\u0000${it.size}`) ?? 0,
        packCode: it.packCode ?? null,
        packUnitName: it.packUnitName ?? null,
        packUnitCode,
        packQty,
        packUnitPrice,
        modifierCodes: it.modifierCodes ?? [],
        vatCategory: prod.rows[0].vat_category ?? "UNKNOWN",
        costAmountSnapshot,
        costSnapshotSource: it.restaurantStockSnapshot?.costSource ?? (costAmountSnapshot == null ? "MISSING" : "CATALOG_AT_SALE"),
      });
    }

    const giftRules = (input.approvedQuoteId ? [] : [...promoBySku.values()]).filter((p): p is CrossSkuPromotion => p.kind === "BUY_A_GET_B")
      .filter((rule) => lines.some((line) => line.packUnitPrice == null && !line.modifierCodes?.length && !line.pricingSnapshot.weightedKg
        && ((line.sku === rule.buySku && line.size === rule.buySize)
          || (line.sku === rule.giftSku && line.size === rule.giftSize))));
    for (const rule of giftRules) {
      try { await validateCrossSkuProducts(client, tenantId, rule); }
      catch (error) { return { status: "INVALID_ITEM", index: 0, reason: error instanceof Error ? error.message : "สินค้าไม่ร่วมโปรของแถม" }; }
    }
    const gifts = crossSkuGiftPricing(lines.map((l) => ({ sku: l.sku, size: l.size, qty: l.qty,
      unitPrice: l.receiptUnitPrice, eligible: l.packUnitPrice == null && !l.modifierCodes?.length && !l.pricingSnapshot.weightedKg })), giftRules);
    const giftEvidence = giftRules.map((rule) => ({ rule, awardedQty: gifts.awarded.get(rule.id) ?? 0 }));
    lines.forEach((line, index) => {
      if (line.packUnitPrice != null || line.modifierCodes?.length || line.pricingSnapshot.weightedKg) return;
      const related = giftEvidence.filter(({ rule }) =>
        (line.sku === rule.buySku && line.size === rule.buySize) || (line.sku === rule.giftSku && line.size === rule.giftSize));
      if (!related.length) return;
      const amount = Math.round((line.receiptUnitPrice * line.qty - gifts.discounts[index]) * 100) / 100;
      total = Math.round((total - line.lineAmount + amount) * 100) / 100;
      line.lineAmount = amount;
      line.unitPrice = Math.round(amount / line.qty * 100) / 100;
      line.pricingSnapshot = { ...line.pricingSnapshot, priceTiers: [], promotion: null, crossSkuGifts: related };
    });

    // CRM: ลูกค้าที่รู้ตัวตนแล้ว (POS ค้นสมาชิกที่เคาน์เตอร์) มาก่อน
    // ถ้าไม่มีจึงหา/สร้างจาก (tenant, channel, customerRef) ตามเดิม
    let customerId: string | null = null;
    if (input.customerId) {
      const owned = await client.query<{ id: string }>(
        `SELECT id FROM bms_customers WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
        [tenantId, input.customerId]
      );
      if (!owned.rowCount) {
        return { status: "POINTS_INVALID", reason: "ไม่พบลูกค้าที่ระบุในร้านนี้" };
      }
      customerId = owned.rows[0].id;
    } else {
      customerId = await resolveOrCreateCustomer(
        client,
        tenantId,
        input.channel,
        input.customerRef ?? null
      );
    }

    // โค้ดส่วนลด (ถ้ามี) — ตรวจ + เพิ่ม redemptions_count แบบ atomic ในทรานแซกชันเดียวกัน
    // ก่อน insert order เสมอ เพื่อให้ ROLLBACK คืนสต็อกที่จองไว้ด้วยถ้าโค้ดใช้ไม่ได้
    let couponDiscount = 0;
    let appliedCouponCode: string | null = null;
    let appliedCouponId: string | null = null;
    if (input.couponCode) {
      const couponResult = await applyCouponInTx(client, tenantId, input.couponCode, customerId, total, locationId);
      if (!couponResult.ok) {
        return { status: "COUPON_INVALID", reason: couponResult.reason };
      }
      couponDiscount = couponResult.discount;
      appliedCouponCode = couponResult.code;
      appliedCouponId = couponResult.couponId; // ผูกด้วย id ที่นิ่ง — ประวัติการใช้ join ด้วย id ไม่ใช่ code
    }

    // สมาชิก (7.96): ส่วนลดตามชั้น + แลกแต้ม ซ้อนกับคูปองได้ ลำดับตายตัว
    // tier → คูปอง → แต้ม แล้วบังคับเพดานรวมต่อบิล
    // ยอดรวมทุกชั้นต้องลงที่ discount_amount ก้อนเดียว เพราะฐาน VAT/ใบกำกับ (7.88)
    // อ่านจากคอลัมน์นั้น ส่วน bms_order_discounts เก็บแค่รายละเอียดว่ามาจากไหน
    const loyaltySettings = await getLoyaltySettings(tenantId);
    const member = customerId ? await getMemberForOrderInTx(client, tenantId, customerId) : null;
    const requestedPoints = Math.max(0, Math.floor(Number(input.pointsToRedeem ?? 0)));
    if (requestedPoints > 0 && !member?.memberNo) {
      return { status: "POINTS_INVALID", reason: "แลกแต้มได้เฉพาะลูกค้าที่เป็นสมาชิก" };
    }

    // ค่าบริการ/ค่าถุง (8.6) เป็นยอดที่ต้องจ่ายและอยู่ในฐาน VAT แต่ไม่ใช่สินค้า
    // จึงไม่เข้า tier/coupon/แต้ม/ส่วนลดมือ: คิดส่วนลดจาก productSubtotal ก่อน
    // แล้วค่อยบวก extraTotal กลับเข้า finalTotal
    const productSubtotal = total;
    const extraLines = [...(input.extraLines ?? []), ...boardGameExtraLines]
      .map((x) => ({
        label: String(x?.label ?? "").trim(),
        qty: Number(x?.qty ?? 1),
        unitAmount: Math.round(Number(x?.unitAmount) * 100) / 100,
        vatCategory: (x?.vatCategory === "N" || x?.vatCategory === "UNKNOWN" ? x.vatCategory : "V") as VatCategory,
      }))
      .filter((x) => x.label
        && Number.isInteger(x.qty) && x.qty > 0
        && Number.isFinite(x.unitAmount) && x.unitAmount >= 0);
    const extraTotal = Math.round(extraLines.reduce(
      (sum, extra) => sum + extra.unitAmount * extra.qty,
      0
    ) * 100) / 100;
    const openTotal = Math.round(openItems.reduce(
      (sum, item) => sum + item.unitAmount * item.qty, 0
    ) * 100) / 100;
    const grossSubtotal = Math.round((productSubtotal + extraTotal + openTotal) * 100) / 100;

    // ส่วนลดมือ: ไม่มีหลักฐานว่าใครอนุมัติ = ไม่รับ ห้าม fallback เป็น 0 เงียบ ๆ
    // เพราะจอบอกลูกค้าไปแล้วว่าลดให้ ถ้าเงียบ ๆ ไม่ลด ยอดที่เตรียมจ่ายจะไม่ตรงกับบิล
    const manualDiscount = Math.max(0, Math.round(Number(input.manualDiscount ?? 0) * 100) / 100);
    if (manualDiscount > 0 && !(input.discountApprovedBy && input.discountReason?.trim())) {
      return { status: "DISCOUNT_UNAPPROVED", reason: "ส่วนลดมือต้องมีผู้อนุมัติและเหตุผล" };
    }

    const breakdown = composeDiscounts({
      settings: loyaltySettings,
      subtotal: productSubtotal,
      // ส่วนลดชั้นสมาชิกให้เฉพาะคนที่สมัครแล้ว ไม่ใช่ทุก record ในระบบ CRM
      tier: !input.approvedQuoteId && member?.memberNo ? member.tier : null,
      couponDiscount,
      pointsRequested: requestedPoints,
      pointsAvailable: member?.pointsUsable ?? 0,
      manualDiscount,
    });
    // ชนเพดาน max_discount_pct แล้วส่วนลดมือถูกตัด = ต้องบอก ไม่ใช่ลดให้น้อยกว่าที่ตกลง
    // (composeDiscounts ตัดชั้น manual ก่อนเพื่อน เพราะย้อนคืนง่ายที่สุด)
    if (manualDiscount > 0 && breakdown.manualDiscount !== manualDiscount) {
      return {
        status: "DISCOUNT_UNAPPROVED",
        reason: `ส่วนลดรวมเกินเพดาน ${loyaltySettings.maxDiscountPct}% ของบิล — ส่วนลดมือลดได้สูงสุด ฿${breakdown.manualDiscount.toFixed(2)}`,
      };
    }
    // แลกได้ไม่เท่าที่ขอ = ปฏิเสธทั้งบิล ห้ามหักให้บางส่วนเงียบ ๆ
    //
    // composeDiscounts จะ clamp จำนวนที่ขอลงมาตามแต้มที่มีและตามที่บิลรับได้อยู่แล้ว
    // ถ้าปล่อยผ่าน คนขอแลก 500 แต้ม (คาดว่าจะลด 50 บาท) แต่มี 100 จะได้บิลที่ลดแค่
    // 10 บาทโดยไม่มีสัญญาณอะไรบอก — ยอดเงินที่เตรียมจ่ายมาจากส่วนลดก้อนใหญ่
    // จอ POS ส่งค่าที่ผ่าน preview (clamp แล้ว) มาเสมอ จึงไม่ชนกฎนี้ ยกเว้นกรณี
    // แต้มเปลี่ยนไประหว่าง preview กับตอนกดรับเงิน ซึ่งต้องให้พนักงานคิดเงินใหม่
    // ไม่ใช่เงียบ ๆ ลดให้น้อยกว่าที่บอกลูกค้าไปแล้ว
    if (requestedPoints > 0 && breakdown.pointsUsed !== requestedPoints) {
      const usable = member?.pointsUsable ?? 0;
      return {
        status: "POINTS_INVALID",
        reason: usable < requestedPoints
          ? `แต้มไม่พอ (ขอแลก ${requestedPoints} แต้ม แต่ใช้ได้ ${usable} แต้ม)`
          : `แลกแต้มจำนวนนี้กับบิลนี้ไม่ได้ (ขั้นต่ำ ${loyaltySettings.redeemMinPoints} แต้ม, ต้องเป็นจำนวนเท่าของ ${loyaltySettings.redeemPointsPerUnit} แต้ม, และไม่เกินเพดานส่วนลด)`,
      };
    }

    const discount = breakdown.totalDiscount;
    const discountedProductTotal = Math.max(0, productSubtotal - discount);
    const finalTotal = Math.round((discountedProductTotal + extraTotal + openTotal) * 100) / 100;

    // ขนส่งที่ลูกค้าอยากได้ — เก็บเฉพาะโค้ดที่รู้จัก ที่เหลือทิ้งเป็น null (ไม่ทำให้ออร์เดอร์ล้ม)
    const preferredCarrier: Carrier | null = isCarrier(input.preferredCarrier) ? input.preferredCarrier : null;

    // ค่าส่ง (7.47) — คิดจากที่อยู่ default ของลูกค้าที่มีอยู่ "ตอนนี้"
    // แชทส่วนใหญ่ยังไม่มีที่อยู่ตอนสร้างออร์เดอร์ (identity-first checkout เก็บทีหลัง)
    // → จุดนี้อาจได้ค่าเหมา/ไม่มีค่าส่ง แล้วถูกคิดใหม่ตอนที่อยู่มาถึงผ่าน
    //   recalculateOrderShipping() ใน saveCustomerCheckoutDetails
    // ลูกค้ารับของที่เคาน์เตอร์เอง ช่องทาง POS ต้องไม่มีค่าส่ง แม้ร้านจะตั้ง
    // flat shipping สำหรับออร์เดอร์ออนไลน์ไว้ก็ตาม
    const shippingFee = quoteShippingFee != null
      ? { fee: quoteShippingFee, source: "quote" as ShippingFeeSource }
      : input.channel === "pos" || input.channel === "clinic" || fulfillmentType === "PICKUP" || retailPickup
      || MARKETPLACE_CHANNELS.has(input.channel)
      ? { fee: 0, source: "none" as ShippingFeeSource }
      : await computeOrderShippingFeeInTx(client, {
          tenantId,
          customerId,
          subtotal: finalTotal,
          items,
          carrier: preferredCarrier,
        });

    // สร้าง order (เริ่มที่ PENDING = รอชำระเงิน, จองสต็อกไว้แล้ว)
    // total_amount = ค่าสินค้า − ส่วนลด + ค่าบริการ (ไม่รวมค่าส่ง — 7.47)
    const restaurantServiceMode = input.restaurantCheckId
      ? input.restaurantServiceMode === "TAKEAWAY" ? "TAKEAWAY" : "DINE_IN"
      : null;
    const ord = await client.query<{ id: string }>(
      `INSERT INTO bms_orders (tenant_id, location_id, channel, customer_ref, customer_id, status, total_amount, discount_amount, coupon_code, coupon_id, preferred_carrier, shipping_fee, shipping_fee_source,
                               pos_device_id, pos_shift_id, cashier_user_id, idempotency_key, discount_approved_by, discount_reason, restaurant_check_id,
                               fulfillment_type, promised_at, restaurant_service_mode, board_game_session_id,
                               board_game_billing_group_id, retail_fulfillment_type, quote_site_address, pos_sale_request_hash)
       VALUES ($1, $12, $2, $3, $4, 'PENDING', $5, $6, $7, $8, $9, $10, $11, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27)
       RETURNING id`,
      [tenantId, input.channel, input.customerRef ?? null, customerId, finalTotal, discount, appliedCouponCode, appliedCouponId, preferredCarrier, shippingFee.fee, shippingFee.source,
        locationId, input.posDeviceId ?? null, input.posShiftId ?? null, input.cashierUserId ?? null,
        input.idempotencyKey ?? null, input.discountApprovedBy ?? null, input.discountReason ?? null,
        input.restaurantCheckId ?? null, fulfillmentType, promisedAtDate, restaurantServiceMode,
        boardGameSessionId, boardGameBillingGroupId, retailFulfillmentType, quoteSiteAddress,
        input.posSaleRequestHash ?? null]
    );
    const orderId = ord.rows[0].id;
    if (input.entryOrigin && !input.restaurantCheckId) {
      // Optional during rollout. Missing evidence means UNKNOWN, never an inferred source.
      const evidenceTable = await client.query<{ present: boolean }>(
        "SELECT to_regclass('public.bms_order_entry_origins') IS NOT NULL AS present"
      );
      if (evidenceTable.rows[0]?.present) {
        await client.query(
          `INSERT INTO bms_order_entry_origins (tenant_id, order_id, entry_origin)
           VALUES ($1, $2, $3)`,
          [tenantId, orderId, input.entryOrigin]
        );
      }
    }

    // Spend the pharmacist's approval in the same transaction that reserves the
    // stock it authorises. checkPharmacySaleInTx() above already took FOR UPDATE
    // on this row and refuses a case that is already ORDER_CREATED, so one
    // approval can only ever back one order — previously this was marked
    // fire-and-forget after commit, leaving the case spendable again.
    if (input.pharmacyApprovedAssessmentId) {
      await markAssessmentOrderCreatedInTx(
        client,
        tenantId,
        input.pharmacyApprovedAssessmentId,
        orderId,
        "system:pharmacy-order"
      );
    }

    // ---- หลักฐานการอนุมัติที่เคาน์เตอร์ (9.29) --------------------------
    // อยู่ในทรานแซกชันเดียวกับบิลที่มันอนุมัติ: บิลที่ commit แล้วจะไม่มีทางไม่มี
    // หลักฐานว่าเภสัชกรคนไหนปล่อยยาออกไป (กฎเดียวกับ audit ของการเขียนที่สำคัญ)
    if (counterAuthorizer) {
      const pharmacistUserId = counterAuthorizer.pharmacistUserId;
      const note = (counterAuthorizer.note ?? "").trim() || null;
      const authorizedSet = new Set(counterAuthorizedSkus);
      // นโยบายที่ถูกปลด ณ เวลานั้น — อ่านสด ไม่ใช่ค่าที่ client ส่งมา และเก็บเป็น
      // snapshot เพราะร้านแก้ policy ทีหลังต้องไม่เปลี่ยนความหมายของหลักฐานเดิม
      const policyNow = await client.query<{ product_sku: string; sale_policy: string; status: string }>(
        `SELECT product_sku, sale_policy, status
           FROM bms_pharmacy_product_policies
          WHERE tenant_id = $1 AND product_sku = ANY($2::text[])`,
        [tenantId, [...authorizedSet]]
      );
      const policyBySku = new Map(policyNow.rows.map((row) => [row.product_sku, row]));
      // รวมจำนวนต่อ (sku, size) — บิลใบเดียวถือ SKU+ไซซ์เดียวกันได้หลายหน่วยขาย (9.21)
      // และหลักฐานควรบอกว่า "จ่ายไปเท่าไร" ไม่ใช่บอกทีละบรรทัดของหน่วยขาย
      const authorizedQty = new Map<string, { sku: string; size: string; qty: number }>();
      for (const it of items) {
        if (!authorizedSet.has(it.sku)) continue;
        const key = `${it.sku}\u0000${it.size}`;
        const cur = authorizedQty.get(key);
        if (cur) cur.qty += it.qty;
        else authorizedQty.set(key, { sku: it.sku, size: it.size, qty: it.qty });
      }
      for (const line of authorizedQty.values()) {
        const policy = policyBySku.get(line.sku);
        await client.query(
          `INSERT INTO bms_pos_pharmacist_authorizations
             (tenant_id, order_id, product_sku, size, qty, sale_policy, policy_status, pharmacist_user_id, note)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
           ON CONFLICT (tenant_id, order_id, product_sku, size) DO NOTHING`,
          [tenantId, orderId, line.sku, line.size, line.qty,
            policy?.sale_policy ?? "UNKNOWN", policy?.status ?? "MISSING", pharmacistUserId, note]
        );
      }
      await client.query(
        `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
         VALUES ($1, $2, 'pharmacy.counter_authorization', $3, $4)`,
        [tenantId, `user:${pharmacistUserId}`, orderId, JSON.stringify({
          items: [...authorizedQty.values()].map((line) => ({
            sku: line.sku, size: line.size, qty: line.qty,
            salePolicy: policyBySku.get(line.sku)?.sale_policy ?? "UNKNOWN",
          })),
          cashierUserId: input.cashierUserId ?? null,
          hasNote: Boolean(note),
          // ทางไล่กลับไปหาเคสในคิวที่บิลนี้แทนที่ (แถว event ของเคสไม่มี orderId เพราะ
          // ตอนปิดเคส บิลยังไม่ถูกสร้าง)
          supersededAssessmentId: input.pharmacySupersededAssessmentId ?? null,
        })]
      );
    }

    await reserveCustomerCouponInTx(client, tenantId, customerId, appliedCouponId, orderId);

    // แลกแต้ม: หักออกจากยอดลูกค้าทันทีที่บิลถูกสร้าง (ไม่มี state "จองแต้ม" แยก)
    // บิลที่ถูกยกเลิกทีหลังคืนแต้มผ่าน releasePointsForOrdersInTx ใน cancelOrder
    if (breakdown.pointsUsed > 0 && customerId) {
      const redeemed = await redeemPointsInTx(client, {
        tenantId,
        customerId,
        orderId,
        points: breakdown.pointsUsed,
        discount: breakdown.pointsDiscount,
        actorUserId: input.cashierUserId ?? null,
      });
      if (!redeemed.ok) {
        return { status: "POINTS_INVALID", reason: redeemed.reason };
      }
    }

    const manualLabel = `ส่วนลดหน้าร้าน — ${input.discountReason?.trim() ?? ""}`.trim();
    const discountLines: OrderDiscountLine[] = [];
    if (breakdown.tierDiscount > 0 && member?.tier) {
      discountLines.push({ source: "TIER", label: breakdown.tierLabel ?? `สมาชิก ${member.tier.name}`, amount: breakdown.tierDiscount, pointsUsed: 0 });
    }
    if (breakdown.couponDiscount > 0) {
      discountLines.push({ source: "COUPON", label: `คูปอง ${appliedCouponCode ?? ""}`.trim(), amount: breakdown.couponDiscount, pointsUsed: 0 });
    }
    if (breakdown.pointsDiscount > 0) {
      discountLines.push({ source: "POINTS", label: `แลก ${breakdown.pointsUsed} แต้ม`, amount: breakdown.pointsDiscount, pointsUsed: breakdown.pointsUsed });
    }
    if (breakdown.manualDiscount > 0) {
      discountLines.push({ source: "MANUAL", label: manualLabel, amount: breakdown.manualDiscount, pointsUsed: 0 });
    }
    await recordOrderDiscountsInTx(client, tenantId, orderId, [
      ...(breakdown.tierDiscount > 0 && member?.tier
        ? [{ source: "TIER" as const, refId: member.tier.id, label: breakdown.tierLabel ?? `สมาชิก ${member.tier.name}`, amount: breakdown.tierDiscount }]
        : []),
      ...(breakdown.couponDiscount > 0
        ? [{ source: "COUPON" as const, refId: appliedCouponId, label: `คูปอง ${appliedCouponCode ?? ""}`.trim(), amount: breakdown.couponDiscount }]
        : []),
      ...(breakdown.pointsDiscount > 0
        ? [{ source: "POINTS" as const, label: `แลก ${breakdown.pointsUsed} แต้ม`, amount: breakdown.pointsDiscount, pointsUsed: breakdown.pointsUsed }]
        : []),
      ...(breakdown.manualDiscount > 0
        ? [{ source: "MANUAL" as const, label: manualLabel, amount: breakdown.manualDiscount }]
        : []),
    ]);

    for (const extra of extraLines) {
      await client.query(
        `INSERT INTO bms_order_extra_lines (tenant_id, order_id, label, qty, unit_amount, vat_category)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [tenantId, orderId, extra.label, extra.qty, extra.unitAmount, extra.vatCategory]
      );
    }

    for (const item of openItems) {
      await client.query(
        `INSERT INTO bms_order_open_items
           (tenant_id, order_id, label, qty, unit_amount, line_amount, vat_category)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [tenantId, orderId, item.label, item.qty, item.unitAmount,
          Math.round(item.qty * item.unitAmount * 100) / 100, item.vatCategory]
      );
    }

    for (const [lineIndex, ln] of lines.entries()) {
      const insertedItem = await client.query<{ id: string }>(
        `INSERT INTO bms_order_items (tenant_id, location_id, order_id, product_sku, product_name, size, qty, unit_price, line_amount,
                                      receipt_unit_price, pricing_snapshot, pack_code, pack_unit_name, pack_unit_code, pack_qty, pack_unit_price,
                                      vat_category, stock_modifier_codes, stock_consumption_version,
                                      cost_amount_snapshot, cost_snapshot_source, restaurant_check_item_id)
         VALUES ($1, $8, $2, $3, $4, $5, $6, $7, $19, $14, $15, $9, $10, $22, $11, $12, $13, $16, $21, $17, $18, $20)
         RETURNING id`,
        [tenantId, orderId, ln.sku, ln.name, ln.size, ln.qty, ln.unitPrice,
          locationId, ln.packCode ?? null, ln.packUnitName ?? null, ln.packQty ?? null, ln.packUnitPrice ?? null,
          ln.vatCategory ?? "UNKNOWN", ln.receiptUnitPrice, JSON.stringify(ln.pricingSnapshot),
          ln.modifierCodes ?? [], ln.costAmountSnapshot, ln.costSnapshotSource, ln.lineAmount,
          items[lineIndex]?.restaurantCheckItemId ?? null, input.restaurantCheckId ? 2 : 1,
          ln.packUnitCode ?? null]
      );
      await snapshotOrderItemConsumptionInTx(
        client,
        tenantId,
        insertedItem.rows[0].id,
        resolvedConsumption[lineIndex]
      );
      if (input.restaurantCheckId && input.freezeRestaurantItems && items[lineIndex]?.restaurantCheckItemId) {
        const snapshot: RestaurantItemSnapshot = {
          version: 1, provenance: "FIRST_SEND", sourceOrderId: orderId,
          sourceOrderItemId: String(insertedItem.rows[0].id), qty: ln.qty,
          consumption: resolvedConsumption[lineIndex], costAmount: ln.costAmountSnapshot, costSource: ln.costSnapshotSource,
        };
        readRestaurantItemSnapshot(snapshot, ln.sku, ln.size, ln.qty);
        await client.query(`UPDATE bms_restaurant_check_items SET stock_snapshot=$4::jsonb
          WHERE tenant_id=$1 AND check_id=$2 AND id=$3 AND status='NEW' AND stock_snapshot IS NULL`,
          [tenantId, input.restaurantCheckId, items[lineIndex].restaurantCheckItemId, JSON.stringify(snapshot)]);
      }
    }

    // ledger: RESERVE ทุกรายการ
    await recordOrderMovements(
      client,
      [orderId],
      "RESERVE",
      `customer:${input.customerRef ?? input.channel}`
    );

    await markRestockSubscriptionsOrdered({
      tenantId,
      orderId,
      channel: input.channel,
      customerRef: input.customerRef,
      customerId,
      items,
      client,
    });
    return {
      status: "CREATED",
      orderId,
      total: finalTotal,
      subtotal: grossSubtotal,
      discount,
      shippingFee: shippingFee.fee,
      amountDue: finalTotal + shippingFee.fee,
      couponCode: appliedCouponCode,
      preferredCarrier,
      items: lines,
      discountLines,
      pointsUsed: breakdown.pointsUsed,
      locationId,
      fulfillmentType,
      promisedAt: promisedAtDate?.toISOString() ?? null,
    };
}

export async function createOrder(
  input: CreateOrderInput
): Promise<CreateOrderResult> {
  const client = await getClient();
  const result = await (async (): Promise<CreateOrderResult> => {
    try {
      await beginTenantTx(client, input.tenantId, { editorId: input.editorId });
      const result = await createOrderInTx(client, input);
      if (result.status !== "CREATED") {
        await client.query("ROLLBACK");
      } else {
        const staffId = typeof input.editorId === "string" &&
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.editorId)
          ? input.editorId : null;
        await insertAuditInTx(client, {
          tenantId: input.tenantId,
          actor: staffId ?? (input.customerRef ? `customer:${input.channel}` : "system:order"),
          actorKind: staffId ? "STAFF" : input.customerRef ? "CUSTOMER" : "SYSTEM",
          actorUserId: staffId,
          action: input.auditSourceOrderId ? "order.reorder" : "order.create",
          target: result.orderId, targetKind: "ORDER", source: "ORDER_SERVICE",
          eventKey: `order.create:${result.orderId}`,
          meta: { channel: input.channel, itemCount: result.items.length,
            total: result.total, discount: result.discount,
            sourceOrderId: input.auditSourceOrderId ?? null,
            ...(input.auditConversationId ? { conversationId: input.auditConversationId } : {}) },
        });
        await client.query("COMMIT");
      }
      return result;
    } catch (err) {
      try {
        await client.query("ROLLBACK");
      } catch {}
      throw err;
    } finally {
      client.release();
    }
  })();
  if (result.status === "CREATED") {
    await notifyOrderActionCommitted({
      tenantId: input.tenantId,
      orderId: result.orderId,
      kind: "ORDER_CREATED",
      excludeUserId: input.editorId == null ? null : String(input.editorId),
    });
  }
  return result;
}

export type ReorderResult = CreateOrderResult | { status: "SOURCE_NOT_FOUND" };

export type CustomerOrderStatus = {
  orderId: string;
  displayOrderId: string;
  status: string;
  total: number;
  date: string;
};

/** Customer-safe order lookup scoped to the identity established by the channel adapter. */
export async function listCustomerOrderStatuses(
  tenantId: string,
  channel: Channel,
  customerRef: string,
  limit = 10
): Promise<CustomerOrderStatus[]> {
  const boundedLimit = Math.min(Math.max(limit, 1), 20);
  const identity = normalizeCustomerIdentity(channel, customerRef);
  if (!identity) return [];
  const res = await query<{ id: string; status: string; total_amount: string; created_at: Date | string }>(
    `WITH identity AS (
       SELECT customer_id
         FROM bms_customer_identities
        WHERE tenant_id = $1 AND channel = $2 AND external_ref = $3
        LIMIT 1
     )
     SELECT orders.id, orders.status, orders.total_amount, orders.created_at
       FROM bms_orders orders
      WHERE orders.tenant_id = $1
        AND (
          orders.customer_id = (SELECT customer_id FROM identity)
          OR (
            orders.channel = $2 AND orders.customer_ref = $3
            AND (orders.customer_id IS NULL OR NOT EXISTS (SELECT 1 FROM identity))
          )
        )
      ORDER BY orders.created_at DESC LIMIT $4`,
    [tenantId, identity.channel, identity.customerRef, boundedLimit]
  );
  return res.rows.map((row) => ({
    orderId: String(row.id),
    displayOrderId: String(row.id).slice(0, 8),
    status: row.status,
    total: Number(row.total_amount),
    date: new Date(row.created_at).toISOString(),
  }));
}

export async function customerOwnsOrder(
  tenantId: string,
  channel: Channel,
  customerRef: string,
  orderId: string
): Promise<boolean> {
  const identity = normalizeCustomerIdentity(channel, customerRef);
  if (!identity) return false;
  const res = await query(
    `WITH identity AS (
       SELECT customer_id
         FROM bms_customer_identities
        WHERE tenant_id = $1 AND channel = $3 AND external_ref = $4
        LIMIT 1
     )
     SELECT 1 FROM bms_orders orders
      WHERE orders.tenant_id = $1 AND orders.id::text = $2
        AND (
          orders.customer_id = (SELECT customer_id FROM identity)
          OR (
            orders.channel = $3 AND orders.customer_ref = $4
            AND (orders.customer_id IS NULL OR NOT EXISTS (SELECT 1 FROM identity))
          )
        )
      LIMIT 1`,
    [tenantId, orderId, identity.channel, identity.customerRef]
  );
  return (res.rowCount ?? 0) > 0;
}

/**
 * Payment auto-selection is intentionally narrower than order history: only a
 * PENDING order from the channel currently talking to us may be selected.
 */
export async function findCustomerPayableOrder(
  tenantId: string,
  channel: Channel,
  customerRef: string,
  orderId?: string | null
): Promise<CustomerOrderStatus | null> {
  const identity = normalizeCustomerIdentity(channel, customerRef);
  if (!identity) return null;
  const res = await query<{ id: string; status: string; total_amount: string; created_at: Date | string }>(
    `WITH identity AS (
       SELECT customer_id
         FROM bms_customer_identities
        WHERE tenant_id = $1 AND channel = $2 AND external_ref = $3
        LIMIT 1
     )
     SELECT orders.id, orders.status, orders.total_amount, orders.created_at
       FROM bms_orders orders
      WHERE orders.tenant_id = $1
        AND orders.channel = $2
        AND orders.customer_ref = $3
        AND orders.status = 'PENDING'
        AND ($4::text IS NULL OR orders.id::text = $4)
        AND (
          orders.customer_id = (SELECT customer_id FROM identity)
          OR orders.customer_id IS NULL
          OR NOT EXISTS (SELECT 1 FROM identity)
        )
      ORDER BY orders.created_at DESC
      LIMIT 1`,
    [tenantId, identity.channel, identity.customerRef, orderId ?? null]
  );
  const row = res.rows[0];
  if (!row) return null;
  return {
    orderId: String(row.id),
    displayOrderId: String(row.id).slice(0, 8),
    status: row.status,
    total: Number(row.total_amount),
    date: new Date(row.created_at).toISOString(),
  };
}

/** What was bought, as it was sold: the pack and options too. Prices are always today's. */
export async function listReorderLines(tenantId: string, orderId: string) {
  const res = await query<{
    product_sku: string; size: string; qty: number;
    pack_code: string | null; pack_qty: number | null; stock_modifier_codes: string[] | null;
  }>(
    `SELECT product_sku, size, qty, pack_code, pack_qty, stock_modifier_codes
       FROM bms_order_items WHERE tenant_id = $1 AND order_id = $2 ORDER BY id`,
    [tenantId, orderId]
  );
  return res.rows.map((r) => ({
    sku: r.product_sku, size: r.size, qty: Number(r.qty),
    packCode: r.pack_code, packQty: r.pack_qty == null ? null : Number(r.pack_qty),
    modifierCodes: r.stock_modifier_codes ?? [],
  }));
}

/**
 * "ซื้อซ้ำ" — สร้างออร์เดอร์ใหม่จากรายการสินค้าของออร์เดอร์เก่า (channel/customer เดิม)
 * ราคาตัดตามราคาปัจจุบันของสินค้า (snapshot ใหม่) ไม่ใช่ราคาย้อนหลัง · ใช้ createOrder() เดิมทั้งหมด
 * (ระบบนี้ไม่มีสถานะ DRAFT แยก — ออร์เดอร์เริ่มที่ PENDING พร้อมจองสต็อกทันทีเหมือน createOrder ปกติ)
 */
export async function reorderFromOrder(
  tenantId: string,
  orderId: string,
  editorId?: string | number | null,
  currentIdentity?: CustomerChannelIdentity | null,
  auditConversationId?: string | null
): Promise<ReorderResult> {
  const src = await query<{ channel: Channel; customer_ref: string | null; preferred_carrier: string | null; location_id: string | null }>(
    `SELECT channel, customer_ref, preferred_carrier, location_id FROM bms_orders WHERE tenant_id = $1 AND id = $2`,
    [tenantId, orderId]
  );
  if (src.rowCount === 0) return { status: "SOURCE_NOT_FOUND" };

  const items = await listReorderLines(tenantId, orderId);
  if (items.length === 0) return { status: "EMPTY" };

  const targetIdentity = reorderTargetIdentity(
    { channel: src.rows[0].channel, customerRef: src.rows[0].customer_ref },
    currentIdentity
  );

  return createOrder({
    tenantId,
    channel: targetIdentity.channel as Channel,
    customerRef: targetIdentity.customerRef,
    items,
    editorId,
    // Staff repeat it in the branch they opened it from, not in the shop's default branch.
    locationId: editorId ? src.rows[0].location_id : null,
    auditSourceOrderId: orderId,
    auditConversationId,
    // Same customer reordering — keep the carrier they asked for last time.
    preferredCarrier: src.rows[0].preferred_carrier,
  });
}

// Keep REST and GraphQL on the same branch boundary. A missing order is never authorized.
export async function canAccessOrderBranch(tenantId: string, orderId: string, userId: string): Promise<boolean> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orderId)) return false;
  const res = await query<{ allowed: boolean }>(
    `SELECT (NOT EXISTS (
       SELECT 1 FROM bms_user_allowed_locations al WHERE al.tenant_id = $1 AND al.user_id = $3
     ) OR EXISTS (
       SELECT 1 FROM bms_user_allowed_locations al
        WHERE al.tenant_id = o.tenant_id AND al.user_id = $3 AND al.location_id = o.location_id
     )) AS allowed
       FROM bms_orders o WHERE o.tenant_id = $1 AND o.id = $2`,
    [tenantId, orderId, userId],
  );
  return res.rows[0]?.allowed === true;
}

async function auditOrderTransitionInTx(client: PoolClient, tenantId: string, actor: string, action: string, orderId: string): Promise<void> {
  await client.query(
    `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta, event_key)
     VALUES ($1, $2, $3, $4, '{}'::jsonb, $5)`,
    [tenantId, actor, action, orderId,
      action === "order.retail_pickup_handover" ? `order.retail_pickup_handover:${orderId}` : null],
  );
}

/** Legacy order.pay adapter: a bare order ID is not payment evidence or human confirmation. */
export async function payOrder(_tenantId: string, _orderId: string): Promise<boolean> {
  // Payment submission + confirmPayment() own the audited PENDING -> PAID transaction.
  // Keep the old Boolean API fail-closed for older clients instead of silently marking paid.
  return false;
}
/** แพ็คของ: PAID → PACKING */
export async function packOrder(tenantId: string, orderId: string, actor = "system"): Promise<boolean> {
  const client = await getClient();
  let ok = false;
  let createdKitchenTickets = false;
  try {
    await beginTenantTx(client, tenantId);
    const updated = await client.query<{ fulfillment_type: "DELIVERY" | "PICKUP" | null }>(
      `UPDATE bms_orders SET status = 'PACKING', updated_at = now()
        WHERE tenant_id = $1 AND id = $2 AND status = 'PAID'
        RETURNING fulfillment_type`,
      [tenantId, orderId]
    );
    ok = Boolean(updated.rowCount);
    if (!ok) {
      await client.query("ROLLBACK");
      return false;
    }
    // Only restaurant fulfillment uses PACKING as the human-accept boundary. Ordinary retail
    // packing must never create kitchen tickets just because a product happens to have a station.
    if (updated.rows[0].fulfillment_type !== null) {
      await enqueueKitchenTicketsInTx(client, tenantId, orderId);
      createdKitchenTickets = true;
    }
    await auditOrderTransitionInTx(client, tenantId, actor, "order.pack", orderId);
    await enqueueOrderStatusEmailInTx(client, tenantId, orderId, "packing");
    await client.query("COMMIT");
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    throw error;
  } finally {
    client.release();
  }
  void deliverOrderStatusEmails(tenantId, orderId);
  if (createdKitchenTickets) {
    await notifyOrderActionCommitted({ tenantId, orderId, kind: "KITCHEN_TICKETS_CREATED" });
  }
  return true;
}
/** ปิดงาน: SHIPPED → COMPLETED */
export async function completeOrder(tenantId: string, orderId: string, actor = "system"): Promise<boolean> {
  const client = await getClient();
  let ok = false;
  try {
    await beginTenantTx(client, tenantId);
    const updated = await client.query(
      `UPDATE bms_orders SET status = 'COMPLETED', updated_at = now()
        WHERE tenant_id = $1 AND id = $2 AND status = 'SHIPPED'`,
      [tenantId, orderId],
    );
    ok = Boolean(updated.rowCount);
    if (!ok) { await client.query("ROLLBACK"); return false; }
    await auditOrderTransitionInTx(client, tenantId, actor, "order.complete", orderId);
    await enqueueOrderStatusEmailInTx(client, tenantId, orderId, "completed");
    await client.query("COMMIT");
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    throw error;
  } finally {
    client.release();
  }
  if (ok) void deliverOrderStatusEmails(tenantId, orderId);
  return ok;
}

/**
 * จัดส่งจริง: PACKING → SHIPPED → ตัด current+reserved (atomic, tenant-scoped)
 */
export async function shipOrderInTx(
  client: PoolClient,
  tenantId: string,
  orderId: string,
  actor = "system",
  retailPickupHandover = false,
): Promise<boolean> {
  const info = await client.query<{ channel: string; customer_id: string | null; fulfillment_type: string | null;
    retail_fulfillment_type: string | null; quote_site_address: string | null; retail_pickup_ready_at: Date | null }>(
      `SELECT channel, customer_id, fulfillment_type, retail_fulfillment_type, quote_site_address,
              retail_pickup_ready_at FROM bms_orders
        WHERE tenant_id = $1 AND id = $2 AND status = 'PACKING' FOR UPDATE`,
      [tenantId, orderId]
    );
  if (info.rowCount === 0) return false;

  // ช่องทางที่ร้านต้องเก็บที่อยู่เอง (ไม่ใช่มาร์เก็ตเพลส) ต้องมีที่อยู่จัดส่งของลูกค้าก่อนถึงจัดส่งได้จริง
  const { channel, customer_id, fulfillment_type, retail_fulfillment_type, quote_site_address } = info.rows[0];
  if ((retail_fulfillment_type === "PICKUP") !== retailPickupHandover) return false;
  if (retailPickupHandover && !info.rows[0].retail_pickup_ready_at) return false;
  // PICKUP uses the same stock handover transaction, without a delivery address.
  if (fulfillment_type !== "PICKUP" && retail_fulfillment_type !== "PICKUP" && !MARKETPLACE_CHANNELS.has(channel)) {
    const addr = quote_site_address?.trim()
      ? { rowCount: 1 }
      : retail_fulfillment_type === "DELIVERY" ? null : customer_id
      ? await client.query(
          `SELECT 1 FROM bms_customer_addresses
            WHERE tenant_id = $1 AND customer_id = $2 AND address_type = 'shipping' LIMIT 1`,
          [tenantId, customer_id]
        )
      : null;
    if (!addr || addr.rowCount === 0) return false;
  }

  const ord = await client.query(
    `UPDATE bms_orders SET status = 'SHIPPED', updated_at = now()
      WHERE tenant_id = $2 AND id = $1 AND status = 'PACKING'`,
    [orderId, tenantId]
  );
  if (ord.rowCount === 0) return false;

  await consumeReservedOrderStockInTx(client, tenantId, orderId, actor);
  if (!retailPickupHandover) await auditOrderTransitionInTx(client, tenantId, actor, "order.ship", orderId);
  return true;
}

export async function shipOrder(tenantId: string, orderId: string, actor = "system"): Promise<boolean> {
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId);
    const shipped = await shipOrderInTx(client, tenantId, orderId, actor);
    if (!shipped) {
      await client.query("ROLLBACK");
      return false;
    }
    await enqueueOrderStatusEmailInTx(client, tenantId, orderId, "shipped");
    await client.query("COMMIT");
    void deliverOrderStatusEmails(tenantId, orderId);
    return true;
  } catch (err) {
    try { await client.query("ROLLBACK"); } catch {}
    throw err;
  } finally {
    client.release();
  }
}

/** Staff readiness is separate from payment, physical handover and restaurant kitchen pickup. */
export async function markRetailPickupReady(tenantId: string, orderId: string, actor: string): Promise<boolean> {
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId, { editorId: actor });
    const order = await client.query<{ retail_pickup_ready_at: Date | null }>(
      `SELECT retail_pickup_ready_at FROM bms_orders
        WHERE tenant_id=$1 AND id=$2 AND retail_fulfillment_type='PICKUP'
          AND status='PACKING' FOR UPDATE`, [tenantId, orderId]
    );
    if (!order.rows[0]) { await client.query("ROLLBACK"); return false; }
    if (order.rows[0].retail_pickup_ready_at) { await client.query("COMMIT"); return true; }
    const expected = await client.query<{ location_id: string; product_sku: string; size: string; qty: number }>(
      `SELECT location_id,product_sku,size,SUM(qty)::integer AS qty
         FROM ${LIVE_ORDER_STOCK} live WHERE tenant_id=$1 AND order_id=$2
        GROUP BY location_id,product_sku,size
        ORDER BY location_id,product_sku,size`, [tenantId, orderId]
    );
    // Lock the physical rows through commit. A concurrent count/adjustment must finish before
    // readiness checks its committed balance; otherwise a stale MVCC read can email "ready".
    for (const line of expected.rows) {
      const stock = await client.query<{ current_stock: number; reserved_stock: number }>(
        `SELECT current_stock,reserved_stock FROM bms_inventory
          WHERE tenant_id=$1 AND location_id=$2 AND product_sku=$3 AND size=$4 FOR UPDATE`,
        [tenantId, line.location_id, line.product_sku, line.size]
      );
      if (!stock.rows[0] || Number(stock.rows[0].current_stock) < line.qty ||
          Number(stock.rows[0].reserved_stock) < line.qty) {
        await client.query("ROLLBACK");
        return false;
      }
    }
    await client.query(
      `UPDATE bms_orders SET retail_pickup_ready_at=now(), retail_pickup_ready_by=$3,
              updated_at=now() WHERE tenant_id=$1 AND id=$2`, [tenantId, orderId, actor]
    );
    await client.query(
      `INSERT INTO bms_audit_log(tenant_id,actor,action,target,meta,event_key)
       VALUES($1,$2,'order.retail_pickup_ready',$3,'{}'::jsonb,$4)`,
      [tenantId, actor, orderId, `order.retail_pickup_ready:${orderId}`]
    );
    await enqueueOrderStatusEmailInTx(client, tenantId, orderId, "ready");
    await client.query("COMMIT");
    void deliverOrderStatusEmails(tenantId, orderId);
    return true;
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    throw error;
  } finally { client.release(); }
}

/** Retail pickup consumes reserved goods only after staff readiness and handover proof. */
export async function handoverRetailPickup(tenantId: string, orderId: string, actor: string,
  proofMethod: "ORDER_CODE"): Promise<boolean> {
  if (proofMethod !== "ORDER_CODE") return false;
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId, { editorId: actor });
    const replay = await client.query<{ retail_pickup_handover_proof: string | null }>(
      `SELECT retail_pickup_handover_proof FROM bms_orders
        WHERE tenant_id=$1 AND id=$2 AND retail_fulfillment_type='PICKUP'
          AND retail_pickup_handover_at IS NOT NULL LIMIT 1`,
      [tenantId, orderId]
    );
    if (replay.rowCount) {
      await client.query("ROLLBACK");
      return replay.rows[0].retail_pickup_handover_proof === proofMethod;
    }
    const handedOver = await shipOrderInTx(client, tenantId, orderId, actor, true);
    if (!handedOver) {
      // A concurrent request may have committed while this transaction waited on the order lock.
      const committed = await client.query<{ retail_pickup_handover_proof: string | null }>(
        `SELECT retail_pickup_handover_proof FROM bms_orders
          WHERE tenant_id=$1 AND id=$2 AND retail_fulfillment_type='PICKUP'
            AND retail_pickup_handover_at IS NOT NULL LIMIT 1`, [tenantId, orderId]
      );
      await client.query("ROLLBACK");
      return committed.rows[0]?.retail_pickup_handover_proof === proofMethod;
    }
    await client.query(
      `UPDATE bms_orders SET retail_pickup_handover_proof = $3,
              retail_pickup_handover_at = now(), retail_pickup_handover_by = $4,
              updated_at=now() WHERE tenant_id=$1 AND id=$2`,
      [tenantId, orderId, proofMethod, actor]
    );
    await client.query(
      `INSERT INTO bms_audit_log(tenant_id,actor,action,target,meta,event_key)
       VALUES($1,$2,'order.retail_pickup_handover',$3,$4::jsonb,$5)`,
      [tenantId, actor, orderId, JSON.stringify({ proofMethod }), `order.retail_pickup_handover:${orderId}`]
    );
    await enqueueOrderStatusEmailInTx(client, tenantId, orderId, "shipped");
    await client.query("COMMIT");
    void deliverOrderStatusEmails(tenantId, orderId);
    return true;
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    throw error;
  } finally { client.release(); }
}

/** คืนสินค้า: (SHIPPED/COMPLETED) → RETURNED → คืนสต็อก (current += qty) */
export async function returnOrder(tenantId: string, orderId: string, actor = "system"): Promise<boolean> {
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId);

    await assertNoActiveSalesTaxDocumentInTx(client, tenantId, orderId);

    const ord = await client.query(
      `UPDATE bms_orders SET status = 'RETURNED', returned_at = COALESCE(returned_at, now()), updated_at = now()
        WHERE tenant_id = $2 AND id = $1 AND status IN ('SHIPPED','COMPLETED')
          AND NOT EXISTS (
            SELECT 1 FROM bms_pos_returns pr
             WHERE pr.tenant_id = $2 AND pr.order_id = $1
          )`,
      [orderId, tenantId]
    );
    if (ord.rowCount === 0) {
      await client.query("ROLLBACK");
      return false;
    }

    const returnedStock = await client.query<{ expected_count: string; updated_count: string }>(
      `WITH expected AS (
           -- view ไม่ใช่ตารางตรง ๆ (8.8) — สินค้าชุดถูกแทนด้วยส่วนประกอบแล้ว
           SELECT tenant_id, location_id, product_sku, size, SUM(qty)::integer AS qty
             FROM bms_order_stock_lines WHERE tenant_id = $2 AND order_id = $1
            GROUP BY tenant_id, location_id, product_sku, size
         ), updated AS (
           UPDATE bms_inventory inv
              SET current_stock = inv.current_stock + expected.qty, updated_at = now()
             FROM expected
            WHERE inv.tenant_id = $2 AND inv.tenant_id = expected.tenant_id
              AND inv.location_id = expected.location_id
              AND inv.product_sku = expected.product_sku AND inv.size = expected.size
           RETURNING inv.product_sku
         )
         SELECT (SELECT count(*)::text FROM expected) AS expected_count,
                (SELECT count(*)::text FROM updated) AS updated_count`,
      [orderId, tenantId]
    );
    if (!returnedStock.rows[0] || Number(returnedStock.rows[0].expected_count) !== Number(returnedStock.rows[0].updated_count)) {
      throw new Error("STOCK_REVIEW_REQUIRED: order return inventory is incomplete");
    }

    await restoreOrderLotsInTx(client, tenantId, orderId);
    await recordOrderMovements(client, [orderId], "RETURN", actor);
    // คืนทั้งบิล = แต้มต้องกลับไปเป็นเหมือนก่อนบิลนี้ (7.96) — ดึงแต้มที่ได้คืน
    // และคืนแต้มที่ลูกค้าแลกไป · ไม่ทำ = ซื้อ→ได้แต้ม→คืนของ ได้แต้มฟรี และ
    // แต้มที่แลกไปหายไปเลยทั้งที่ของถูกคืนแล้ว
    // (POS ใช้ทาง processPosReturn ซึ่งคิดตามสัดส่วนเพราะคืนบางรายการได้)
    await releasePointsForOrdersInTx(client, tenantId, [orderId], "คืนสินค้าทั้งบิล");
    // เครดิตร้านที่จ่ายมากับบิลนี้ต้องกลับไปอยู่บนบัตร (8.9) — ไม่คืนคือลูกค้าเสียเงิน
    // ที่จ่ายด้วยบัตรไปเปล่า ๆ ทั้งที่ของกลับมาแล้ว
    await reverseCreditForOrderInTx(client, tenantId, orderId);
    await reopenRestockSubscriptionsForOrders({ orderIds: [orderId], client });
    await auditOrderTransitionInTx(client, tenantId, actor, "order.return", orderId);
    await enqueueOrderStatusEmailInTx(client, tenantId, orderId, "returned");

    await client.query("COMMIT");
    await markRestockSubscriptionsReadyForOrders([orderId]);
    void deliverOrderStatusEmails(tenantId, orderId);
    return true;
  } catch (err) {
    try { await client.query("ROLLBACK"); } catch {}
    throw err;
  } finally {
    client.release();
  }
}

/**
 * ยกเลิก order → คืน reserved_stock (atomic, tenant-scoped)
 * ทำได้เฉพาะก่อนจัดส่ง (PENDING/PAID/PACKING)
 */
export async function cancelOrderInTx(
  client: PoolClient,
  tenantId: string,
  orderId: string,
  actor = "system",
): Promise<boolean> {
    await assertNoActiveSalesTaxDocumentInTx(client, tenantId, orderId);
    const ord = await client.query(
      `UPDATE bms_orders SET status = 'CANCELLED', cancelled_at = COALESCE(cancelled_at, now()), updated_at = now()
        WHERE tenant_id = $2 AND id = $1 AND status IN ('PENDING','PAID','PACKING')`,
      [orderId, tenantId]
    );
    if (ord.rowCount === 0) return false;

    // คืน reserved ตามรายการใน order
    const releasedStock = await client.query<{ expected_count: string; updated_count: string }>(
      `WITH expected AS (
           -- view ไม่ใช่ตารางตรง ๆ (8.8) — สินค้าชุดถูกแทนด้วยส่วนประกอบแล้ว
           SELECT tenant_id, location_id, product_sku, size, SUM(qty)::integer AS qty
             FROM ${LIVE_ORDER_STOCK} live WHERE tenant_id = $2 AND order_id = $1
            GROUP BY tenant_id, location_id, product_sku, size
         ), updated AS (
           UPDATE bms_inventory inv
              SET reserved_stock = inv.reserved_stock - expected.qty, updated_at = now()
             FROM expected
            WHERE inv.tenant_id = $2 AND inv.tenant_id = expected.tenant_id
              AND inv.location_id = expected.location_id
              AND inv.product_sku = expected.product_sku AND inv.size = expected.size
              AND inv.reserved_stock >= expected.qty
           RETURNING inv.product_sku
         )
         SELECT (SELECT count(*)::text FROM expected) AS expected_count,
                (SELECT count(*)::text FROM updated) AS updated_count`,
      [orderId, tenantId]
    );
    if (!releasedStock.rows[0] || Number(releasedStock.rows[0].expected_count) !== Number(releasedStock.rows[0].updated_count)) {
      throw new Error("STOCK_REVIEW_REQUIRED: order cancellation reservation is incomplete");
    }

    await recordOrderMovements(client, [orderId], "RELEASE", actor);
    // บิลที่ยกเลิกแล้วต้องไม่ค้างเป็นงานบนกระดานครัว (9.40) — ตั๋วที่เปิดอยู่หลังยกเลิก
    // คืออาหารที่ยังถูกทำและถูกทิ้ง โดยไม่มีบิลไหนอธิบายได้ว่าทำเพื่อใคร
    await cancelKitchenTicketsForOrderInTx(client, tenantId, orderId);
    await releaseCouponForOrdersInTx(client, [orderId]);
    await releaseCustomerCouponReservationsInTx(client, [orderId]);
    // แต้มต้องกลับสู่สถานะก่อนบิลนี้: คืนแต้มที่แลกไป + ดึงแต้มที่ได้กลับ (7.96)
    await releasePointsForOrdersInTx(client, tenantId, [orderId]);
    // เครดิตร้าน (8.9) — บิลที่ถูกยกเลิกต้องไม่กินยอดบัตรของลูกค้าไป
    await reverseCreditForOrderInTx(client, tenantId, orderId);
    await reopenRestockSubscriptionsForOrders({ orderIds: [orderId], client });
    await auditOrderTransitionInTx(client, tenantId, actor, "order.cancel", orderId);

    return true;
}

/**
 * งานหลัง commit แยกไว้ให้ workflow ที่ยกเลิก order ใน transaction ใหญ่กว่าเรียกซ้ำได้ ·
 * ผู้เรียกต้อง enqueueOrderStatusEmailInTx(..., "cancelled") ก่อน COMMIT เอง ถ้าต้องแจ้งลูกค้า
 */
export async function afterOrderCancellationCommitted(tenantId: string, orderId: string): Promise<void> {
  await markRestockSubscriptionsReadyForOrders([orderId]);
  void deliverOrderStatusEmails(tenantId, orderId);
}

/**
 * ยกเลิกบิลจากหลังบ้าน/REST — **ไม่ใช่** ทางสำหรับใบจองของบิลโต๊ะ
 *
 * ใบจองของโต๊ะที่ยังนั่งอยู่ถูกยกเลิกที่นี่ = ปล่อยของคืนขณะครัวกำลังทำ และเป็นการ void
 * บิลโต๊ะที่ข้ามด่าน "PIN ผู้อนุมัติคนที่สอง" ของ `pos.void` ที่หน้าร้านอาหารบังคับไว้ ·
 * ทางที่ถูกคือยกเลิกบิลที่เครื่องขาย (`cancelRestaurantCheck`) ซึ่งปิดตั๋วครัว คืนโต๊ะ
 * และเขียนเหตุผล + audit ให้ครบในทรานแซกชันเดียว
 */
export class OrderCancelRefusedError extends Error {}

export async function cancelOrder(tenantId: string, orderId: string, actor = "system"): Promise<boolean> {
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId);

    const dineIn = await client.query<{ table_code: string | null }>(
      `SELECT t.code AS table_code
         FROM bms_orders o
         JOIN bms_restaurant_checks c ON c.tenant_id = o.tenant_id AND c.id = o.restaurant_check_id
         LEFT JOIN bms_restaurant_tables t ON t.tenant_id = c.tenant_id AND t.id = c.table_id
        WHERE o.tenant_id = $1 AND o.id = $2 AND c.status IN ('OPEN','CLOSING')`,
      [tenantId, orderId]
    );
    if (dineIn.rowCount) {
      await client.query("ROLLBACK");
      const table = dineIn.rows[0].table_code;
      throw new RestaurantCheckError(
        `บิลนี้เป็นใบจองของโต๊ะ${table ? ` ${table}` : ""}ที่ยังเปิดอยู่ — ยกเลิกที่หน้าร้านอาหาร`
        + " (ต้องมีเหตุผลและ PIN ผู้อนุมัติ) ไม่ใช่ยกเลิกออร์เดอร์จากหลังบ้าน"
      );
    }

    const cancelled = await cancelOrderInTx(client, tenantId, orderId, actor);
    if (!cancelled) {
      await client.query("ROLLBACK");
      return false;
    }
    // Money is already in the drawer. Refunding or keeping it is the register's decision
    // (closeDeposit, with its own permission and reason), which cancels this order itself. Read after
    // the order row is locked, so a deposit taken at the same moment is seen.
    const deposit = await client.query(
      `SELECT 1 FROM bms_pos_deposits WHERE tenant_id = $1 AND order_id = $2 AND status = 'OPEN' LIMIT 1`,
      [tenantId, orderId]
    );
    if (deposit.rowCount) {
      await client.query("ROLLBACK");
      throw new OrderCancelRefusedError(
        "บิลนี้รับเงินมัดจำไว้แล้ว — ปิดมัดจำที่เครื่องขาย (คืนหรือยึดมัดจำ พร้อมเหตุผล) ระบบจะยกเลิกออร์เดอร์ให้เอง"
      );
    }

    // Some dishes were already cancelled and refunded. That payment can no longer be refunded in one piece,
    // so cancelling the order here would leave the rest of the customer's money with no way back.
    const partlyRefunded = await client.query(
      `SELECT 1 FROM bms_pos_returns WHERE tenant_id = $1 AND order_id = $2 LIMIT 1`, [tenantId, orderId]);
    if (partlyRefunded.rowCount) {
      await client.query("ROLLBACK");
      throw new OrderCancelRefusedError(
        "ออร์เดอร์นี้ยกเลิกบางรายการและคืนเงินไปแล้ว — ยกเลิกรายการที่เหลือที่หน้าออร์เดอร์เข้าของเครื่องขาย ระบบจะคืนเงินส่วนที่เหลือและปิดออร์เดอร์ให้"
      );
    }

    await enqueueOrderStatusEmailInTx(client, tenantId, orderId, "cancelled");
    await client.query("COMMIT");
    await afterOrderCancellationCommitted(tenantId, orderId);
    return true;
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {}
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Auto-release — ยกเลิก order สถานะ PENDING ที่ค้างเกิน N นาที แล้วคืน reserved_stock
 * ใช้เรียกจาก cron / worker เป็นระยะ (กันลูกค้าจองแล้วไม่จ่าย ค้างสต็อก)
 * ทำทั้งหมดในทรานแซกชันเดียว + FOR UPDATE SKIP LOCKED กันชนกับ cron ที่รันซ้อน
 * หมายเหตุ: ปล่อยเฉพาะ PENDING (ยังไม่จ่าย) — PAID ขึ้นไปไม่แตะ
 */
/**
 * ปล่อยของที่จองไว้ของบิลที่หมดอายุ — **ทีละใบ ไม่ใช่ทั้งชุดในทรานแซกชันเดียว**
 *
 * เดิมทั้ง batch อยู่ใน transaction เดียวและ query นี้ครอบทุก tenant (cron ตัวเดียวกิน
 * ทั้งแพลตฟอร์ม) ผลคือ **บิลใบเดียวที่ล้ม = ไม่มีร้านไหนถูกปล่อยเลย และเป็นแบบนั้นตลอดไป**
 * เพราะรอบถัดไปก็เจอบิลใบเดิมอีก · เหตุที่ล้มมีจริงสองแบบ: บิลที่ถือของมากกว่ายอดจอง
 * ที่บันทึกไว้ (data drift จะชน `CHECK (reserved_stock >= 0)`) และของที่เคยอ่าน
 * `bms_order_items` ตรง ๆ กับบิลที่ซื้อเซ็ต/เมนู (แก้ไปแล้ว แต่คนละสาเหตุกัน)
 *
 * ฐาน dev ตอนเขียนโน้ตนี้มีบิลค้าง 21 ใบและ job ตัวนี้ throw ทุกครั้ง — ซึ่งแปลว่ามันหยุด
 * ทำงานไปนานแล้วโดยไม่มีใครรู้ เพราะ endpoint ตอบ 500 เงียบ ๆ
 *
 * ตอนนี้แต่ละบิลมีทรานแซกชันของตัวเอง: ใบที่ล้มถูก rollback เฉพาะใบนั้นและถูกนับไว้ใน
 * `failed` ส่วนใบที่เหลือยังถูกปล่อยตามปกติ · ผู้เรียกได้ตัวเลขที่บอกได้ว่ามีของค้างที่
 * ต้องมีคนไปดู แทนที่จะได้ error ก้อนเดียวที่ไม่บอกว่าใบไหน
 */
export async function releaseExpiredOrders(
  minutes: number,
  /**
   * จำกัดให้ร้านเดียว · cron เรียกโดยไม่ส่งค่านี้ (กวาดทั้งแพลตฟอร์มตามเดิม) — มีไว้ให้
   * เทสและงานซ่อมรายร้านทำได้โดยไม่ไปแตะบิลของร้านอื่นในฐานเดียวกัน
   */
  tenantId?: string | null
): Promise<{ released: number; orderIds: string[]; failed: Array<{ orderId: string; reason: string }> }> {
  const mins = Number.isFinite(minutes) && minutes > 0 ? Math.floor(minutes) : 30;
  const candidates = await query<{ id: string; tenant_id: string }>(
    // ⚠️ `restaurant_check_id IS NULL` ไม่ใช่การปรับจูน — ใบจองของบิลโต๊ะ **ไม่หมดอายุตามเวลา**
    // มันจบเมื่อคิดเงินหรือยกเลิกบิลเท่านั้น · ใบจองถูกสร้างเป็น PENDING ตอนส่งครัวรอบแรก
    // แล้วค้างไว้จนลูกค้ากินเสร็จ ซึ่งเกินกี่นาทีก็ได้ · ก่อนมีเงื่อนไขนี้ cron ยกเลิกใบจอง
    // ของโต๊ะที่ยังนั่งอยู่ + คืน reserved stock ของอาหารที่ออกไปแล้ว แล้วโต๊ะนั้นทั้ง
    // ส่งครัวและคิดเงินไม่ได้อีกเลย (ทางตันที่ต้องแก้ที่ฐาน) · การไปเพิ่ม `minutes` แทน
    // คือการผิดช้าลง ไม่ใช่ถูกขึ้น
    `SELECT id, tenant_id FROM bms_orders
      WHERE status = 'PENDING'
        AND restaurant_check_id IS NULL
        AND board_game_session_id IS NULL
        AND board_game_billing_group_id IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM bms_pos_deposits d
           WHERE d.tenant_id = bms_orders.tenant_id AND d.order_id = bms_orders.id
        )
        -- เงินที่ลูกค้าแจ้งโอนแล้ว (รอตรวจสลิป) หรือยืนยันแล้ว: คนต้องตัดสิน ไม่ใช่ cron
        AND NOT EXISTS (
          SELECT 1 FROM bms_payments p
           WHERE p.tenant_id = bms_orders.tenant_id AND p.order_id = bms_orders.id
             AND p.status IN ('PENDING','CONFIRMED')
        )
        AND created_at < now() - make_interval(mins => $1)
        AND ($2::uuid IS NULL OR tenant_id = $2)`,
    [mins, tenantId ?? null]
  );
  const released: string[] = [];
  const failed: Array<{ orderId: string; reason: string }> = [];
  const toNotify: Array<{ tenantId: string; orderId: string }> = [];

  for (const row of candidates.rows) {
    const client = await getClient();
    try {
      await beginTenantTx(client, row.tenant_id);
      // ล็อกใบนี้ใบเดียว · SKIP LOCKED = อีก worker กำลังจัดการอยู่ ไม่ใช่ความผิดพลาด
      // และตรวจสถานะซ้ำในล็อก เพราะบิลอาจถูกจ่ายเงินไประหว่างที่รอคิว
      const locked = await client.query<{ id: string }>(
        `SELECT id FROM bms_orders
          WHERE id = $1 AND tenant_id = $2 AND status = 'PENDING'
            AND restaurant_check_id IS NULL
            AND board_game_session_id IS NULL
            AND board_game_billing_group_id IS NULL
            AND created_at < now() - make_interval(mins => $3)
          FOR UPDATE SKIP LOCKED`,
        [row.id, row.tenant_id, mins]
      );
      if (!locked.rowCount) {
        await client.query("ROLLBACK");
        continue;
      }
      // Deposit creation locks the same order. Re-read after acquiring that lock so a
      // deposit committed since candidate selection cannot lose its reservation.
      const deposit = await client.query(
        `SELECT 1 FROM bms_pos_deposits WHERE tenant_id = $1 AND order_id = $2 LIMIT 1`,
        [row.tenant_id, row.id],
      );
      // Submitting a slip locks the same order, so one sent while this row waited is seen here.
      const payment = deposit.rowCount ? deposit : await client.query(
        `SELECT 1 FROM bms_payments WHERE tenant_id = $1 AND order_id = $2
          AND status IN ('PENDING','CONFIRMED') LIMIT 1`,
        [row.tenant_id, row.id],
      );
      if (payment.rowCount) {
        await client.query("ROLLBACK");
        continue;
      }
      const ids = [row.id];

      const releasedStock = await client.query<{ expected_count: string; updated_count: string }>(
        `WITH expected AS (
             -- view ไม่ใช่ตารางตรง ๆ (8.8 / 9.40) — เซ็ตและเมนูจองที่ส่วนประกอบ
             SELECT tenant_id, location_id, product_sku, size, SUM(qty)::integer AS qty
               FROM bms_order_stock_lines WHERE tenant_id = $2 AND order_id = ANY($1::uuid[])
              GROUP BY tenant_id, location_id, product_sku, size
           ), updated AS (
             UPDATE bms_inventory inv
                SET reserved_stock = inv.reserved_stock - expected.qty, updated_at = now()
               FROM expected
              WHERE inv.tenant_id = $2 AND inv.tenant_id = expected.tenant_id
                AND inv.location_id = expected.location_id
                AND inv.product_sku = expected.product_sku AND inv.size = expected.size
                AND inv.reserved_stock >= expected.qty
             RETURNING inv.product_sku
           )
           SELECT (SELECT count(*)::text FROM expected) AS expected_count,
                  (SELECT count(*)::text FROM updated) AS updated_count`,
        [ids, row.tenant_id]
      );
      if (!releasedStock.rows[0] || Number(releasedStock.rows[0].expected_count) !== Number(releasedStock.rows[0].updated_count)) {
        throw new Error("STOCK_REVIEW_REQUIRED: expired order reservation is incomplete");
      }

      await recordOrderMovements(client, ids, "RELEASE", "system:auto-release");
      await releaseCouponForOrdersInTx(client, ids);
      await releaseCustomerCouponReservationsInTx(client, ids);
      // Same as cancelOrderInTx(): points and store credit spent on an unpaid order go back.
      await releasePointsForOrdersInTx(client, row.tenant_id, ids, "ออร์เดอร์หมดเวลาชำระ");
      await reverseCreditForOrderInTx(client, row.tenant_id, row.id);
      await reopenRestockSubscriptionsForOrders({ orderIds: ids, client });

      await client.query(
        `UPDATE bms_orders SET status = 'CANCELLED', cancelled_at = COALESCE(cancelled_at, now()), updated_at = now()
          WHERE tenant_id = $2 AND id = ANY($1::uuid[])`,
        [ids, row.tenant_id]
      );
      await auditOrderTransitionInTx(client, row.tenant_id, "system:auto-release", "order.cancel", row.id);
      await enqueueOrderStatusEmailInTx(client, row.tenant_id, row.id, "cancelled");

      await client.query("COMMIT");
      released.push(row.id);
      toNotify.push({ tenantId: row.tenant_id, orderId: row.id });
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch {}
      failed.push({ orderId: row.id, reason: error instanceof Error ? error.message : String(error) });
      console.error("[orders] ปล่อยของบิลหมดอายุไม่สำเร็จ", row.id, error);
    } finally {
      client.release();
    }
  }

  if (released.length > 0) await markRestockSubscriptionsReadyForOrders(released);
  // One at a time: a sweep across every shop must not open one mail connection per order.
  void toNotify.reduce(
    (previous, { tenantId: owner, orderId }) => previous.then(() => deliverOrderStatusEmails(owner, orderId)).then(() => undefined),
    Promise.resolve(),
  ).catch((error) => console.error("[orders] expired-order email delivery failed", error));
  return { released: released.length, orderIds: released, failed };
}

// =============================================================
// Order Journey — เส้นทางออเดอร์ (ต้นทางแชท + stepper + timeline ละเอียด)
// -------------------------------------------------------------
// ไม่มีตาราง log ใหม่: ใช้ bms_audit_log เดิม (order.pay/pack/ship/complete/
// cancel/return) + order.created_at + conversation ต้นทาง (join 1:1 ด้วย
// tenant+channel+customer_ref) + bms_shipments · resolve ชื่อ actor จาก email
// =============================================================

type OrderStep = { status: string; at: string | null; actorName: string | null; reached: boolean; branch: boolean };
type OrderEvent = { kind: string; at: string; text: string; actorName: string | null };
type StaffRefRow = { id: string; name: string | null; avatar: string | null; email: string | null } | null;

export type OrderJourney = {
  orderId: string; channel: string; status: string;
  conversationId: string | null;
  assignedStaff: StaffRefRow;
  helpers: NonNullable<StaffRefRow>[];
  steps: OrderStep[];
  events: OrderEvent[];
  // ยอดคืนสะสม/คงเหลือสุทธิ — คำนวณจาก bms_pos_returns เดียวกับ events ด้านบน
  // ไม่ใช่ค่าใหม่: บิลที่คืนบางส่วนแล้วสถานะยังเป็น COMPLETED (ไม่เปลี่ยนเป็น RETURNED)
  // ทำให้การ์ดสรุปเดิมโชว์ "ยอดชำระสุทธิ" เท่ายอดขายเต็ม เหมือนไม่มีอะไรถูกคืนเลย
  returnedTotal: number;
  remainingAfterReturn: number;
  pendingSettlementTotal: number;
  /**
   * เงินที่เก็บได้จริง เทียบกับยอดที่ต้องเก็บ — หน้านี้เคยแสดงแต่ยอดบิล ทำให้บิลที่
   * รับมัดจำไว้บางส่วนอ่านเหมือนเก็บครบแล้ว · isDeposit บอกว่าทำไมถึงยังไม่ครบ
   */
  amountDue: number;
  paidTotal: number;
  isDeposit: boolean;
  depositStatus: string | null;
  depositBalanceDue: number;
};

const MAIN_FLOW = ["PENDING", "PAID", "PACKING", "SHIPPED", "COMPLETED"] as const;
/**
 * ขายหน้าร้านไม่มีขั้นแพ็คและส่ง — ลูกค้าถือของออกจากร้านไปแล้วตอนจ่ายเงิน
 * ถ้าใช้ MAIN_FLOW ร่วมกัน PACKING/SHIPPED จะค้างเป็น "ยังไม่ถึง" ตลอดไป
 * อ่านเหมือนมีงานคงค้างทั้งที่บิลปิดแล้ว
 */
const POS_FLOW = ["PENDING", "PAID", "COMPLETED"] as const;
const ACTION_TO_STATUS: Record<string, string> = {
  "order.create": "PENDING", "order.reorder": "PENDING",
  "order.pay": "PAID", "order.pack": "PACKING", "order.ship": "SHIPPED", "order.complete": "COMPLETED",
  "order.cancel": "CANCELLED", "order.return": "RETURNED",
};
const STEP_LABEL: Record<string, string> = {
  PENDING: "สร้างออเดอร์ (รอชำระ)", PAID: "ชำระเงินแล้ว", PACKING: "แพ็คสินค้า",
  SHIPPED: "จัดส่งแล้ว", COMPLETED: "ปิดออเดอร์", CANCELLED: "ยกเลิก", RETURNED: "รับคืนสินค้า",
};
// ป้ายวิธีคืนเงิน — ชุดเดียวกับ posPaymentMethodLabel() ฝั่ง POS (app/(pos)/pos/page.tsx)
// คนละไฟล์เพราะฝั่งนั้นเป็น client component แต่ต้องอ่านออกเหมือนกันทุกที่ที่โชว์วิธีชำระ
const POS_REFUND_METHOD_LABEL: Record<string, string> = {
  CASH: "เงินสด", QR: "QR", CARD: "บัตร", WALLET: "วอลเล็ท",
  BANK_TRANSFER: "โอนเงิน", TIKTOK: "TikTok", CREDIT: "ขายเชื่อ", STORE_CREDIT: "เครดิตร้าน",
};

const jIso = (d: any) => (d instanceof Date ? d.toISOString() : d == null ? null : String(d));
const round2 = (n: number) => Math.round(n * 100) / 100;
const jBaht = (n: number) =>
  Number(n).toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export async function getOrderJourney(tenantId: string, orderId: string): Promise<OrderJourney | null> {
  const o = await query<{
    channel: string; customer_ref: string | null; status: string; created_at: any; updated_at: any;
    cashier_name: string | null; total_amount: string; shipping_fee: string;
  }>(
    `SELECT o.channel, o.customer_ref, o.status, o.created_at, o.updated_at,
            o.total_amount, o.shipping_fee,
            u.name AS cashier_name
       FROM bms_orders o
       LEFT JOIN users u ON u.id = o.cashier_user_id AND u.tenant_id = o.tenant_id
      WHERE o.tenant_id = $1 AND o.id = $2`,
    [tenantId, orderId]
  );
  if (o.rowCount === 0) return null;
  const ord = o.rows[0];
  const isPos = ord.channel === "pos";

  // เงินที่ POS รับไว้ผูกกับ order_id ไม่ใช่ channel ของออเดอร์: ออเดอร์จาก web/Inbox
  // สามารถถูกเลือกไปรับมัดจำที่หน้า POS ได้ แต่ channel ยังต้องเป็นต้นทางเดิมเพื่อ
  // เก็บประวัติลูกค้าให้ถูกต้อง จึงอ่าน payment จากตารางเงินจริงเสมอ
  // และ timeline ก็ไม่มีบรรทัดไหนบอกว่ารับเงินมาเท่าไหร่
  //
  // อ่าน **ทุก** แถว ไม่ใช่ LIMIT 1 — บิลมัดจำ (9.0) รับเงินได้หลายงวด (รับเพิ่ม)
  // และบิลจ่ายผสมมีหลายวิธีในครั้งเดียว การอ่านแถวแรกแถวเดียวทำให้งวดที่ 2 เป็นต้นไป
  // ไม่เคยโผล่ใน timeline และยอดที่เก็บได้จริงถูกนับต่ำกว่าความจริง
  const posPayments = (await query<{ method: string; amount: string; status: string; created_at: any }>(
    `SELECT method, amount, status, created_at
       FROM bms_payments
      WHERE tenant_id = $1 AND order_id = $2 AND status IN ('CONFIRMED', 'REFUNDED')
      ORDER BY created_at, id`,
    [tenantId, orderId]
  )).rows;

  // บิลนี้เป็นบิลมัดจำหรือเปล่า — หน้านี้ไม่เคยแตะตารางนี้เลย บิลที่รับมัดจำไว้จึงอ่าน
  // เหมือนบิลค้างจ่ายธรรมดา ทั้งที่มีเงินเข้ามาแล้วส่วนหนึ่งและของถูกจองไว้ให้ลูกค้า
  const depositRow = (await query<{
    deposit_paid: string; total_amount: string; status: string; due_at: any; created_at: any;
    cancelled_at: any; cancel_reason: string | null; cancelled_by_name: string | null;
  }>(
    `SELECT d.deposit_paid, d.total_amount, d.status, d.due_at, d.created_at,
            d.cancelled_at, d.cancel_reason,
            COALESCE(cancelled_user.name, cancelled_user.email) AS cancelled_by_name
       FROM bms_pos_deposits d
       LEFT JOIN users cancelled_user
         ON cancelled_user.tenant_id = d.tenant_id AND cancelled_user.id = d.cancelled_by
      WHERE d.tenant_id = $1 AND d.order_id = $2
      LIMIT 1`,
    [tenantId, orderId]
  )).rows[0] ?? null;

  // คืนสินค้า/ยกเลิกบิลที่เคาน์เตอร์ (7.91/7.97) เขียน audit เป็น pos.return/pos.void
  // ไม่ใช่ order.% เลย จึงไม่เคยผ่านตัวกรองข้างล่างนี้ — บิลที่คืนไปแล้วดูเหมือนไม่มี
  // อะไรเกิดขึ้นเลยในหน้านี้ ทั้งที่ POS มีประวัติเต็ม (BillHistoryPanel) อ่านจาก
  // bms_pos_returns ตรง ๆ แทนการ parse audit meta — ตารางเดียวกับที่ฝั่ง POS ใช้
  // จึงได้เหตุผล/ผู้อนุมัติ/ใบลดหนี้ครบเหมือนกัน ไม่ใช่แค่สรุปยอด
  const posReturnRows = isPos
    ? (await query<{
        id: string; return_mode: string; is_void: boolean; refund_amount: string;
        settlement_status: string;
        note: string | null; created_at: any;
        returned_by_name: string | null; approved_by_name: string | null;
        credit_note_no: string | null;
      }>(
        `SELECT pr.id, pr.return_mode, pr.is_void, pr.refund_amount, pr.settlement_status, pr.note, pr.created_at,
                COALESCE(returned_user.name, returned_user.email) AS returned_by_name,
                COALESCE(approved_user.name, approved_user.email) AS approved_by_name,
                credit.doc_no AS credit_note_no
           FROM bms_pos_returns pr
           LEFT JOIN users returned_user
             ON returned_user.tenant_id = pr.tenant_id AND returned_user.id = pr.returned_by
           LEFT JOIN users approved_user
             ON approved_user.tenant_id = pr.tenant_id AND approved_user.id = pr.approved_by
           LEFT JOIN LATERAL (
             SELECT doc_no FROM bms_tax_documents
              WHERE tenant_id = pr.tenant_id AND order_id = pr.order_id
                AND doc_type = 'CREDIT_NOTE' AND cancelled_at IS NULL
                AND credit_reason LIKE '%[' || pr.id::text || ']%'
              ORDER BY issued_at DESC, id DESC LIMIT 1
           ) credit ON TRUE
          WHERE pr.tenant_id = $1 AND pr.order_id = $2
          ORDER BY pr.created_at, pr.id`,
        [tenantId, orderId]
      )).rows
    : [];

  // ยืนยันคืนเงินจริงของช่องทางที่เดินเรื่องแยก (โอน/บัตร) เกิดทีหลัง pos.return ได้
  // เป็นคนละเวลา ไม่ใช่บรรทัดเดียวกัน — ไม่งั้นดูเหมือนเงินยังไม่คืนทั้งที่ยืนยันแล้ว
  const posRefundSettleRows = posReturnRows.length > 0
    ? (await query<{
        method: string; amount: string; external_ref: string | null; completed_at: any;
        completed_by_name: string | null;
      }>(
        `SELECT a.method, a.amount, a.external_ref, a.completed_at,
                COALESCE(u.name, u.email) AS completed_by_name
           FROM bms_pos_refund_allocations a
           JOIN bms_pos_returns pr ON pr.tenant_id = a.tenant_id AND pr.id = a.pos_return_id
           LEFT JOIN users u ON u.tenant_id = a.tenant_id AND u.id = a.completed_by
          WHERE a.tenant_id = $1 AND pr.order_id = $2 AND a.status = 'COMPLETED'
          ORDER BY a.completed_at, a.id`,
        [tenantId, orderId]
      )).rows
    : [];

  const posReturnItemsByReturn = new Map<string, string[]>();
  if (posReturnRows.length > 0) {
    const returnItemRows = (await query<{
      pos_return_id: string; product_sku: string; product_name: string | null;
      size: string | null; pack_qty: string; refund_amount: string;
    }>(
      `SELECT pri.pos_return_id,
              oi.product_sku,
              oi.product_name,
              oi.size,
              pri.pack_qty,
              pri.refund_amount
         FROM bms_pos_return_items pri
         JOIN bms_order_items oi
           ON oi.tenant_id = pri.tenant_id AND oi.id = pri.order_item_id
        WHERE pri.tenant_id = $1
          AND pri.pos_return_id = ANY($2::uuid[])
        ORDER BY pri.pos_return_id, pri.id`,
      [tenantId, posReturnRows.map((row) => row.id)]
    )).rows;
    for (const item of returnItemRows) {
      const existing = posReturnItemsByReturn.get(item.pos_return_id) ?? [];
      const qty = Number(item.pack_qty ?? 0).toLocaleString("th-TH", { maximumFractionDigits: 2 });
      const amount = Number(item.refund_amount ?? 0).toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      const name = item.product_name?.trim() || item.product_sku;
      const skuText = item.product_sku && item.product_sku !== name ? ` · SKU ${item.product_sku}` : "";
      const sizeText = item.size ? ` (${item.size})` : "";
      existing.push(`${qty}x ${name}${sizeText}${skuText} · ฿${amount}`);
      posReturnItemsByReturn.set(item.pos_return_id, existing);
    }
  }

  // audit เกี่ยวกับ order นี้ (target = orderId) — resolve ชื่อ actor จาก email
  const auditRows = (await query<{ actor: string | null; action: string; created_at: any }>(
    `SELECT actor, action, created_at FROM bms_audit_log
      WHERE tenant_id = $1 AND target = $2 AND action LIKE 'order.%'
      ORDER BY created_at, id`,
    [tenantId, orderId]
  )).rows;

  const emails = new Set<string>();
  auditRows.forEach((r) => { if (r.actor && !r.actor.startsWith("system:") && r.actor.includes("@")) emails.add(r.actor); });
  const nameByEmail = new Map<string, string>();
  if (emails.size) {
    const u = await query<{ email: string; name: string | null }>(
      `SELECT email, name FROM users WHERE email = ANY($1::text[])`, [[...emails]]
    );
    u.rows.forEach((x) => nameByEmail.set(x.email, x.name || x.email));
  }
  const actorName = (a: string | null) => (!a ? null : a.startsWith("system:") ? "ระบบ" : (nameByEmail.get(a) ?? a));

  // audit ล่าสุดต่อ status (กันกดซ้ำ)
  const lastByStatus = new Map<string, { at: string; actorName: string | null }>();
  for (const r of auditRows) {
    const st = ACTION_TO_STATUS[r.action];
    if (st) lastByStatus.set(st, { at: jIso(r.created_at)!, actorName: actorName(r.actor) });
  }

  const amountDue = round2(Number(ord.total_amount ?? 0) + Number(ord.shipping_fee ?? 0));
  // เงินที่เก็บมาจริงทั้งหมด · นับ REFUNDED ด้วยเพราะแถวนั้นแปลว่า "เคยรับเงินก้อนนี้"
  // การคืนเงินแสดงเป็นกิ่ง RETURNED กับบรรทัดคืนเงินของมันเอง ไม่ใช่การย้อนว่าไม่เคยจ่าย
  const paidTotal = round2(posPayments.reduce((sum, p) => sum + Number(p.amount ?? 0), 0));
  // จ่ายครบ = ถึงขั้น PAID · เทียบด้วยสตางค์ ไม่ใช่ === เพราะยอดเป็นทศนิยม
  const fullyPaid = posPayments.length > 0 && paidTotal >= amountDue - 0.005;

  // ---- steps (เส้นหลัก + กิ่ง cancel/return) ----
  const steps: OrderStep[] = (isPos ? POS_FLOW : MAIN_FLOW).map((st) => {
    const hit = lastByStatus.get(st);
    if (st === "PENDING") return { status: st, at: jIso(ord.created_at), actorName: hit?.actorName ?? "ระบบ", reached: true, branch: false };
    // ขายหน้าร้าน: การรับเงินยืนยันด้วยแถว payment ไม่ใช่ audit
    //
    // **ต้องครบยอด** ไม่ใช่แค่มีแถว payment — เดิมเงื่อนไขคือ `posPayment` เฉย ๆ
    // บิลมัดจำที่รับมา ฿900 จาก ฿1,648 จึงติ๊ก PAID ให้ ทั้งที่สถานะบิลยังเป็น PENDING
    // หน้าจอเดียวเลยขัดกันเอง และคนที่มาตรวจยอดอ่านว่าเก็บเงินครบแล้ว
    if (isPos && st === "PAID" && fullyPaid) {
      return {
        status: st,
        at: jIso(posPayments[posPayments.length - 1]!.created_at),
        actorName: ord.cashier_name ?? "ระบบ",
        reached: true,
        branch: false,
      };
    }
    // COMPLETED อาจมาจาก auto (จัดส่งถึง / ปิดบิลที่เครื่องขาย) ที่ไม่ได้ audit → fallback updated_at
    if (!hit && st === "COMPLETED" && ord.status === "COMPLETED") {
      return {
        status: st,
        at: jIso(ord.updated_at),
        actorName: isPos ? (ord.cashier_name ?? "ระบบ") : "ระบบ",
        reached: true,
        branch: false,
      };
    }
    return { status: st, at: hit?.at ?? null, actorName: hit?.actorName ?? null, reached: !!hit, branch: false };
  });
  for (const b of ["CANCELLED", "RETURNED"]) {
    // ปิดมัดจำเขียน pos.deposit.close ไม่ใช่ order.cancel จึงใช้หลักฐานจากแถวมัดจำ
    // โดยตรง ไม่เช่นนั้นบิลเป็น CANCELLED แล้วแต่ stepper ไม่มีกิ่งยกเลิกให้เห็น
    const depositCancellation = b === "CANCELLED" && depositRow?.cancelled_at
      ? { at: jIso(depositRow.cancelled_at)!, actorName: depositRow.cancelled_by_name }
      : null;
    const hit = lastByStatus.get(b) ?? depositCancellation;
    if (hit) steps.push({ status: b, at: hit.at, actorName: hit.actorName, reached: true, branch: true });
  }

  // ---- source conversation (join 1:1) + staff + helpers ----
  let conversationId: string | null = null;
  let assignedStaff: StaffRefRow = null;
  let helpers: NonNullable<StaffRefRow>[] = [];
  let convStart: string | null = null;
  const sysEvents: { kind: string; at: string; actorName: string; targetName: string | null }[] = [];
  if (ord.customer_ref) {
    const conv = (await query<{ id: string; created_at: any; assigned_to_user_id: string | null; an: string | null; av: string | null; ae: string | null }>(
      `SELECT c.id, c.created_at, c.assigned_to_user_id,
              u.name AS an, u.avatar AS av, u.email AS ae
         FROM bms_conversations c
         LEFT JOIN users u ON u.id = c.assigned_to_user_id
        WHERE c.tenant_id = $1 AND c.channel = $2 AND c.customer_ref = $3
        LIMIT 1`,
      [tenantId, ord.channel, ord.customer_ref]
    )).rows[0];
    if (conv) {
      conversationId = conv.id;
      convStart = jIso(conv.created_at);
      if (conv.assigned_to_user_id) assignedStaff = { id: conv.assigned_to_user_id, name: conv.an, avatar: conv.av, email: conv.ae };
      const hs = await listConversationHelpers(tenantId, conv.id);
      helpers = hs.map((h: any) => ({ id: h.id, name: h.name ?? null, avatar: h.avatar ?? null, email: h.email ?? null }));
      const se = await listSystemEvents(tenantId, conv.id);
      se.filter((e) => e.kind === "assign" || e.kind === "helper_add" || e.kind === "helper_remove")
        .forEach((e) => sysEvents.push({ kind: e.kind, at: e.at, actorName: e.actorName, targetName: e.targetName }));
    }
  }

  // ---- shipment (tracking) ----
  const shipRows = await listShipments(tenantId, { orderId });

  // ---- รวม timeline ละเอียด ----
  const events: OrderEvent[] = [];
  if (convStart) events.push({ kind: "chat_start", at: convStart, text: `ลูกค้าทักผ่าน ${ord.channel} · เริ่มบทสนทนา`, actorName: null });
  events.push({
    kind: "order_status",
    at: jIso(ord.created_at)!,
    text: isPos ? "เปิดบิลที่เครื่องขาย → PENDING" : "สร้างออเดอร์ → PENDING",
    actorName: lastByStatus.get("PENDING")?.actorName ?? (isPos ? (ord.cashier_name ?? "ระบบ") : "ระบบ"),
  });
  // เงินที่รับมาต้องอยู่ใน timeline — ก่อนหน้านี้บิล POS ที่เก็บเงินแล้วมีแค่บรรทัด
  // "สร้างออเดอร์" บรรทัดเดียว คนที่เปิดดูเพื่อตรวจยอดจะไม่เห็นว่ารับเงินไปเท่าไหร่
  //
  // เดิมเขียน `→ PAID` ต่อท้ายแบบตายตัวจากแถวแรกแถวเดียว — บิลมัดจำที่รับมางวดแรก
  // จึงมีบรรทัด "รับชำระ CASH ฿900.00 → PAID" ทั้งที่บิลยังไม่ถูกจ่าย และงวดถัดไป
  // ไม่เคยปรากฏเลย · ตอนนี้ไล่ทุกงวดและบอกยอดค้างตามจริง ณ เวลาของงวดนั้น
  let runningPaid = 0;
  for (const p of posPayments) {
    runningPaid = round2(runningPaid + Number(p.amount ?? 0));
    const outstanding = round2(amountDue - runningPaid);
    const tail = outstanding > 0.005
      ? ` · ยังค้าง ฿${jBaht(outstanding)}`
      : " → PAID";
    events.push({
      kind: "payment",
      at: jIso(p.created_at)!,
      text: `รับชำระ ${p.method} ฿${jBaht(Number(p.amount))}${tail}`,
      actorName: ord.cashier_name ?? "ระบบ",
    });
  }
  if (depositRow) {
    const dueText = depositRow.due_at
      ? ` · รับของภายใน ${new Date(jIso(depositRow.due_at)!).toLocaleDateString("th-TH")}`
      : "";
    events.push({
      kind: "deposit",
      at: jIso(depositRow.created_at)!,
      text: `เปิดเป็นบิลมัดจำ — ของถูกจองไว้ ยังไม่ส่งมอบ${dueText}`,
      actorName: ord.cashier_name ?? "ระบบ",
    });
    // การปิดมัดจำเป็นเหตุการณ์ pos.deposit.close และเหตุผลหลักอยู่ใน
    // bms_pos_deposits.cancel_reason จึงไม่ติด auditRows ที่อ่านเฉพาะ order.% ด้านล่าง
    // แสดงจาก source of truth โดยตรงเพื่อให้ข้อความที่พนักงานกรอกไม่หายจากประวัติบิล
    if (depositRow.cancelled_at && (depositRow.status === "CANCELLED" || depositRow.status === "FORFEITED")) {
      const paid = jBaht(Number(depositRow.deposit_paid));
      const decision = depositRow.status === "CANCELLED"
        ? `คืนมัดจำเต็มจำนวน ฿${paid}`
        : `ยึดมัดจำ ฿${paid}`;
      const reasonText = depositRow.cancel_reason ? ` · เหตุผล: ${depositRow.cancel_reason}` : "";
      events.push({
        kind: "deposit_close",
        at: jIso(depositRow.cancelled_at)!,
        text: `ปิดบิลมัดจำ — ${decision}${reasonText}`,
        actorName: depositRow.cancelled_by_name ?? "ไม่พบข้อมูล",
      });
    }
  }
  for (const e of sysEvents) {
    const text = e.kind === "assign" ? `มอบหมายแชทให้ ${e.targetName}`
      : e.kind === "helper_add" ? `เพิ่ม ${e.targetName} เป็นผู้ช่วยตอบ`
      : `ถอด ${e.targetName} ออกจากผู้ช่วยตอบ`;
    events.push({ kind: e.kind, at: e.at, text, actorName: e.actorName });
  }
  for (const r of auditRows) {
    if (r.action === "order.create" || r.action === "order.reorder") continue; // แทนด้วย event "สร้างออเดอร์ → PENDING" ด้านบนแล้ว (กันซ้ำ)
    const st = ACTION_TO_STATUS[r.action];
    if (st) events.push({ kind: "order_status", at: jIso(r.created_at)!, text: `${STEP_LABEL[st]} → ${st}`, actorName: actorName(r.actor) });
  }
  for (const s of shipRows as any[]) {
    const track = s.tracking_no ? ` · เลขพัสดุ ${s.tracking_no}` : "";
    events.push({ kind: "shipment", at: jIso(s.created_at)!, text: `สร้างพัสดุ ${s.carrier}${track}`, actorName: null });
  }
  // คืนสินค้า/ยกเลิกบิลที่เคาน์เตอร์ — เดิมไม่โผล่ในหน้านี้เลยเพราะ audit action เป็น
  // pos.return/pos.void ไม่ใช่ order.% (ดูคอมเมนต์ตอนดึง posReturnRows ด้านบน)
  for (const r of posReturnRows) {
    const amount = Number(r.refund_amount).toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const reasonText = r.note ? ` · เหตุผล: ${r.note}` : "";
    const creditText = r.credit_note_no ? ` · ใบลดหนี้ ${r.credit_note_no}` : "";
    const actor = r.approved_by_name && r.approved_by_name !== r.returned_by_name
      ? `${r.returned_by_name ?? "ไม่พบข้อมูล"} · อนุมัติโดย ${r.approved_by_name}`
      : (r.returned_by_name ?? "ไม่พบข้อมูล");
    const title = r.is_void
      ? "ยกเลิกบิล"
      : r.return_mode === "FULL" ? "คืนสินค้าทั้งบิล" : "คืนสินค้าบางรายการ";
    const returnedItems = posReturnItemsByReturn.get(r.id) ?? [];
    const itemText = returnedItems.length > 0
      ? ` · รายการ: ${returnedItems.slice(0, 3).join("; ")}${returnedItems.length > 3 ? `; +${returnedItems.length - 3} รายการ` : ""}`
      : "";
    events.push({
      kind: r.is_void ? "pos_void" : "pos_return",
      at: jIso(r.created_at)!,
      text: `${title} · คืนเงิน ฿${amount}${itemText}${reasonText}${creditText}`,
      actorName: actor,
    });
  }
  // ยืนยันคืนเงินจริงของช่องทางที่เดินเรื่องแยก (โอน/บัตร) — เกิดทีหลัง pos.return ได้
  // เป็นคนละเวลา ไม่รวมเป็นบรรทัดเดียวกัน ไม่งั้นดูเหมือนเงินยังไม่คืนทั้งที่ยืนยันแล้ว
  for (const s of posRefundSettleRows) {
    if (!s.completed_at) continue;
    const amount = Number(s.amount).toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const method = POS_REFUND_METHOD_LABEL[s.method] ?? s.method;
    const refText = s.external_ref ? ` (อ้างอิง ${s.external_ref})` : "";
    events.push({
      kind: "pos_refund_settle",
      at: jIso(s.completed_at)!,
      text: `ยืนยันคืนเงินจริง ${method} ฿${amount}${refText}`,
      actorName: s.completed_by_name ?? "ไม่พบข้อมูล",
    });
  }
  // ปิดบิลหน้าร้านก็ไม่มี audit order.complete — ถ้าไม่เติมที่นี่ stepper จะติ๊ก COMPLETED
  // แต่ timeline ไม่มีบรรทัดปิดบิล อ่านแล้วขัดกันเอง
  if (isPos && ord.status === "COMPLETED" && !lastByStatus.get("COMPLETED")) {
    events.push({
      kind: "order_status",
      at: jIso(ord.updated_at)!,
      text: "ปิดบิลที่เครื่องขาย → COMPLETED",
      actorName: ord.cashier_name ?? "ระบบ",
    });
  }
  events.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));

  // ยอดคืนสะสม/คงเหลือสุทธิ — ตัวเลขเดียวกับที่ getReceiptRefundSummary() ฝั่ง POS คิด
  // (sum ยอดคืนของทุก pos_return แล้ว clamp คงเหลือไม่ให้ติดลบ) แต่คำนวณที่นี่แทน
  // เพราะหน้า Order ไม่มี state ของ POS ให้เรียกใช้ร่วม
  const orderAmountDue = amountDue;
  const returnedTotal = Math.round(
    posReturnRows.reduce((sum, r) => sum + Number(r.refund_amount ?? 0), 0) * 100
  ) / 100;
  const pendingSettlementTotal = Math.round(
    posReturnRows
      .filter((r) => r.settlement_status === "PENDING")
      .reduce((sum, r) => sum + Number(r.refund_amount ?? 0), 0) * 100
  ) / 100;
  const remainingAfterReturn = Math.max(0, Math.round((orderAmountDue - returnedTotal) * 100) / 100);

  return {
    orderId, channel: ord.channel, status: ord.status, conversationId, assignedStaff, helpers, steps, events,
    returnedTotal, remainingAfterReturn, pendingSettlementTotal,
    amountDue,
    paidTotal,
    isDeposit: depositRow !== null,
    depositStatus: depositRow?.status ?? null,
    // ยอดค้างของมัดจำอ่านจากตารางมัดจำเอง ไม่ใช่คำนวณจาก payment — สองตัวเลขนี้ควร
    // ตรงกัน ถ้าไม่ตรงคือมีทางเขียนที่ลืมอัปเดต ซึ่งต้องเห็น ไม่ใช่กลบด้วยการคำนวณใหม่
    depositBalanceDue: depositRow
      ? round2(Number(depositRow.total_amount ?? 0) - Number(depositRow.deposit_paid ?? 0))
      : 0,
  };
}
