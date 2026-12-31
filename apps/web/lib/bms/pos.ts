import { readBranchPrice, branchPrice } from "./branchPrices";
import { usableLotSql, usableStockSql, inheritQualityHold } from "./lotQuality";
import { validateTransferLotReceiptInTx } from "./lots";
// =============================================================
// BMS POS+ — ขายหน้าร้าน (channel = "pos")
// -------------------------------------------------------------
// POS ไม่ใช่ระบบใหม่ — เป็นช่องทางที่ 8 ที่เรียก business logic ตัวเดิม
// ห้ามไฟล์นี้ INSERT/UPDATE bms_orders / bms_inventory เองนอกจากขั้นตอน
// "จ่ายของออกจากร้าน" ที่ไม่มีที่อื่นทำ (ดู fulfilPosOrderInTx)
//
// สิ่งที่ต่างจากขายออนไลน์:
//   • ของออกจากร้านทันที → PENDING → PAID → COMPLETED ไม่ผ่าน PACKING/SHIPPED
//     และไม่แตะ bms_shipments เลย
//   • ตัดสต็อกทันทีที่จ่ายเงินเสร็จ ไม่ใช่ตอนแพ็ค
//   • เลือก lot แบบ FEFO และห้ามจ่าย lot ที่หมดอายุ (7.85)
//   • ยิงบาร์โค้ดได้ทั้งแผงและกล่อง — คนละบาร์โค้ด คนละราคา (7.86)
//
// สิ่งที่ **ไม่** ต่าง: กฎการขายยาทั้งหมด evaluatePharmacySale() ยังเป็น
// ประตูเดียวและตัดสินเหมือนทุกช่องทาง หน้าเคาน์เตอร์ไม่มีทางลัด
// =============================================================

import crypto from "crypto";
import { requireCapacityForUpsert } from "./entitlements";
import bcrypt from "bcryptjs";
import type { PoolClient, QueryResult, QueryResultRow } from "pg";
import { isPosPinValid } from "@pos-core/posPin";
import { getClient, query } from "@/lib/db";
import { divisibleReturnStep } from "./returnStep";
import { DEADLOCK_ATTEMPTS, deadlockPause, isDeadlock } from "./stockDeadlock";
import { beginTenantTx } from "./tenant";
import { insertAuditInTx } from "./audit";
import { assertManageablePosAccountInTx } from "./userAdmin";
import { buildReturnFinancialSnapshot } from "./returnFinancialSnapshot";
import { resetMenuAvailabilityForLocationInTx } from "./menuAvailability";
import { lockKioskShiftReadinessInTx } from "./restaurantKioskReadiness";
import { linkRetailKioskSaleInTx } from "./retailKioskSaleLink";
import { refreshSessionFromGroupsInTx } from "./boardGameSessionStatus";
import { createOrder, createOrderInTx, cancelOrder, type OrderItemInput } from "./orders";
import { parsePosOpenItems, type PosOpenItem } from "./posOpenItems";
import { resolveStockConsumptionInTx } from "./stockConsumption";
import { stockRuleRefusal } from "./stockRuleError";
import type { StockRuleCode, StockRuleParams } from "@/lib/pos/stockRuleText";
import { cancelKitchenTicketsForOrderInTx, cancelKitchenTicketsForOrderItemsInTx, enqueueKitchenTicketsInTx } from "./kitchen";
import { cancelPickupQueueForOrderInTx, formatPickupQueueNo } from "./pickupQueue";
import { parseScaleBarcode } from "./barcode";
import { currentWeightedKgRate, weightedKgLineCents, weightedKgMoney } from "./weightedKgPricing";
import { POS_APPROVAL_PERMISSIONS } from "./posApprovals";
import { isCapabilityEnabledInTx } from "./storeCapabilities";
import { BUSINESS_MODULE_PERMISSION_REQUIREMENTS } from "./businessModuleCatalog";
import { isBusinessModuleAccessAllowed, isBusinessModuleAccessAllowedInTx } from "./businessModules";
import { normalizePosReceiptName } from "./posReceiptDisplay";
import { matchesPosReturnReplayLines, parsePosReturnOrderItemId } from "./posReturnReplay";
import { hashKioskReservation, hashPosSaleRequest, storedPosSaleHashMatches } from "./posSaleRequest";
import { boardGameReceiptNotes } from "./boardGameReceiptNotes";
import { type PaymentMethod } from "./payments";
import { orderRefundPaymentsForAllocation } from "@/lib/pos/refundAllocation";
import { recordMovement, recordOrderMovements } from "./movements";
import {
  isFixedPricePack,
  isSaleTimePricingSnapshot,
  pickPriceTiersForLocation,
  pickPromotionForLocation,
  priceRemainingLines,
  type PriceTier,
  type Promotion,
} from "./pricing";
import { getVariantBasePrice, getVariantBasePriceInTx } from "./productPacks";
import { isInternalErrorText } from "../publicErrorMessage";
import { deliverOrderStatusEmails, enqueueOrderStatusEmailInTx } from "./orderNotify";
import { isRetailLocalDeployment } from "./deploymentMode";
import { isActiveTenantId } from "./publicTenant";
import { getDepositByOrder, markDepositCompletedInTx, takeDeposit, type Deposit } from "./deposits";
import { chargeArInTx, precheckArCharge, reduceArForReturnInTx } from "./ar";
import {
  findStoreCredit,
  lockUsableCreditInTx,
  redeemCreditInTx,
  reverseCreditForReturnInTx,
} from "./storeCredit";
import { assertPharmacyPolicyReadyToOpenShift } from "./pharmacy/policyReadiness";
import { checkPharmacySaleInTx } from "./pharmacy/productPolicy";
import { isPharmacistReviewableBlock } from "./pharmacy/productPolicyDecision";
import { createProductReviewAssessmentOnce } from "./pharmacy/assessments";
import {
  cashRoundingDelta,
  applyOrderVatInTx,
  getVatSettings,
  issueAbbreviatedInvoiceInTx,
  issueCreditNote,
  type TenantVatSettings,
} from "./taxDocuments";
import {
  applyCouponInTx,
  previewCouponForCustomer,
  redeemCustomerCouponForOrderInTx,
  releaseCouponForOrdersInTx,
  releaseCustomerCouponReservationsInTx,
  reserveCustomerCouponInTx,
} from "./coupons";
import { couponEligibilitySubtotal, isMerchantResponsibleCancellation, merchantAbsorbApproval, RESTAURANT_CANCELLATION_CAUSES, type RestaurantCancellationCause } from "./restaurantCancellationPolicy";
import { RestaurantCheckError } from "./restaurantPosErrors";
import { markRestockSubscriptionsPurchasedForOrder } from "./restockSubscriptions";
import { sendStaffMessage } from "./inbox";
import { reportBmsFailure } from "./failureAlert";
import { normalizeReceiptPrefix } from "./taxDocumentNumber";
import { taxRequestUrl, taxRequestUnavailableReason } from "./taxRequestToken";
import { cancelQueuedTaxDocumentInTx } from "./etax/queue";
import {
  composeDiscounts,
  evaluatePointsEarn,
  earnPointsForOrderInTx,
  getLoyaltySettings,
  getLoyaltySettingsInTx,
  getMember,
  getMemberForOrderInTx,
  previewMemberDiscount,
  recordOrderDiscountsInTx,
  redeemPointsInTx,
  reversePointsForReturnInTx,
  reviewMemberTier,
  shouldPrintMemberPoints,
  type OrderDiscountLine,
} from "./membership";

import { receiptPromotionNotes } from "./receiptPromotionNotes";
import { promotionFromRow } from "./crossSkuPromotions";
import { missingGiftReturns } from "@pos-core/crossSkuPromotion";
import { normalizePricingSnapshot } from "./pricing";
import { getEffectiveVatReference } from "./taxMaster";
import { maskPhoneForDevice } from "./phoneMask";

export const POS_CHANNEL = "pos" as const;
const COUNTER_RETURN_UNSUPPORTED_CHANNELS = new Set([
  "lazada", "shopee", "grabfood", "lineman", "foodpanda",
]);

// ---------------------------------------------------------------
// เครื่องขาย + token ประจำเครื่อง
// ---------------------------------------------------------------

export type PosDevice = {
  id: string;
  tenantId: string;
  locationId: string;
  code: string;
  name: string | null;
  registeredPosNo: string | null;
  receiptPrefix: string | null;
  scannerMode: "FOCUS" | "PREFIX";
  scannerPrefixKey: string;
  scannerSuffixKey: string;
  scannerMaxGapMs: number;
  active: boolean;
  lastSeenAt: string | null;
  /** Last authoritative device edit; older client timestamps cannot prove branch assignment. */
  updatedAt?: string | null;
};

function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token, "utf8").digest("hex");
}

/**
 * Replace a device's bearer token inside the caller's tenant transaction. The previous token
 * stops working when the transaction commits. Returns the new token once (only its hash is
 * stored), or null when the device does not exist in this tenant. The caller audits.
 */
export async function rotatePosDeviceTokenInTx(
  client: PoolClient,
  tenantId: string,
  deviceId: string
): Promise<string | null> {
  const token = `pos_${crypto.randomBytes(32).toString("base64url")}`;
  const res = await client.query(
    `UPDATE bms_pos_devices
        SET token_hash = $3, token_issued_at = now(), updated_at = now()
      WHERE tenant_id = $1 AND id = $2`,
    [tenantId, deviceId, hashToken(token)]
  );
  return res.rowCount ? token : null;
}

/**
 * ออก token ให้เครื่อง — เก็บเฉพาะ hash ค่าจริงคืนครั้งเดียวตอนนี้เท่านั้น
 * ออกใหม่ = ตัวเก่าใช้ไม่ได้ทันที (ใช้ตอนเครื่องหาย)
 */
export async function issuePosDeviceToken(
  tenantId: string,
  deviceId: string,
  writeContext?: { editorId?: string | number | null; auditActor?: string | null }
): Promise<{ token: string } | null> {
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId, { editorId: writeContext?.editorId });
    const token = await rotatePosDeviceTokenInTx(client, tenantId, deviceId);
    if (!token) {
      await client.query("ROLLBACK");
      return null;
    }
    // An unused pairing code would hand out yet another token and undo this one. Before 10.170 there are none.
    if ((await client.query<{ present: boolean }>("SELECT to_regclass('bms_pos_pairing_codes') IS NOT NULL AS present")).rows[0]?.present) {
      await client.query(
        `UPDATE bms_pos_pairing_codes SET revoked_at = now()
          WHERE tenant_id = $1 AND device_id = $2 AND consumed_at IS NULL AND revoked_at IS NULL`,
        [tenantId, deviceId]
      );
    }
    // Rotating a device credential and recording who did it are one sensitive mutation.
    // An audit failure must leave the old token usable; never include either token in metadata.
    await client.query(
      `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
       VALUES ($1, $2, 'pos.device.token.issue', $3, '{}'::jsonb)`,
      [tenantId, writeContext?.auditActor ?? String(writeContext?.editorId ?? "system"), deviceId]
    );
    await client.query("COMMIT");
    return { token };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

/**
 * ตรวจ token ที่เครื่องส่งมา — เทียบด้วย hash เท่านั้น ไม่มีที่ไหนเก็บค่าจริง
 * ไม่ผูกกับ session ของคน เพราะเครื่องหน้าร้านเปิดค้างทั้งวัน
 * สิทธิ์ของ "คน" ยังต้องเช็คแยกจาก cashierUserId/PIN อีกชั้น
 */
export async function authenticatePosDevice(token: string): Promise<PosDevice | null> {
  const raw = token.trim();
  if (!raw) return null;
  const res = await query<any>(
    `SELECT id, tenant_id, location_id, code, name, registered_pos_no, receipt_prefix,
            scanner_mode, scanner_prefix_key, scanner_suffix_key, scanner_max_gap_ms, active, updated_at
       FROM bms_pos_devices
      WHERE token_hash = $1 AND active`,
    [hashToken(raw)]
  );
  const r = res.rows[0];
  if (!r) return null;
  void query(
    `UPDATE bms_pos_devices SET last_seen_at = now()
      WHERE tenant_id = $1 AND id = $2
        AND (last_seen_at IS NULL OR last_seen_at < now() - interval '1 minute')`,
    [r.tenant_id, r.id]
  ).catch(() => {});
  return {
    id: r.id,
    tenantId: r.tenant_id,
    locationId: r.location_id,
    code: r.code,
    name: r.name ?? null,
    registeredPosNo: r.registered_pos_no ?? null,
    receiptPrefix: r.receipt_prefix ?? null,
    scannerMode: r.scanner_mode === "PREFIX" ? "PREFIX" : "FOCUS",
    scannerPrefixKey: r.scanner_prefix_key ?? "F9",
    scannerSuffixKey: r.scanner_suffix_key ?? "Enter",
    scannerMaxGapMs: Number(r.scanner_max_gap_ms ?? 80),
    active: r.active,
    lastSeenAt: null,
    ...(r.updated_at ? { updatedAt: new Date(r.updated_at).toISOString() } : {}),
  };
}

export async function listPosDevices(tenantId: string): Promise<PosDevice[]> {
  const res = await query<any>(
    `SELECT id, tenant_id, location_id, code, name, registered_pos_no, receipt_prefix,
            scanner_mode, scanner_prefix_key, scanner_suffix_key, scanner_max_gap_ms, active,
            last_seen_at
       FROM bms_pos_devices WHERE tenant_id = $1 ORDER BY code`,
    [tenantId]
  );
  return res.rows.map((r: any) => ({
    id: r.id,
    tenantId: r.tenant_id,
    locationId: r.location_id,
    code: r.code,
    name: r.name ?? null,
    registeredPosNo: r.registered_pos_no ?? null,
    receiptPrefix: r.receipt_prefix ?? null,
    scannerMode: r.scanner_mode === "PREFIX" ? "PREFIX" : "FOCUS",
    scannerPrefixKey: r.scanner_prefix_key ?? "F9",
    scannerSuffixKey: r.scanner_suffix_key ?? "Enter",
    scannerMaxGapMs: Number(r.scanner_max_gap_ms ?? 80),
    active: r.active,
    lastSeenAt: r.last_seen_at?.toISOString?.() ?? r.last_seen_at ?? null,
  }));
}

export type PosOperationalReadiness = {
  ready: boolean;
  blockers: string[];
  warnings: string[];
  activeLocations: number;
  activeDevices: number;
  pairedDevices: number;
  cashiersWithPin: number;
  cashiersReady: number;
  sellableProducts: number;
  /** สินค้าที่เปิดขายแต่ยังเป็น vat_category='UNKNOWN' — บล็อกเฉพาะร้านที่จด VAT */
  unknownVatProducts: number;
  stockedVariants: number;
  openShifts: number;
  pendingRefundCount: number;
  pendingRefundAmount: number;
};

/** ข้อเท็จจริงที่ตรวจจากฐานข้อมูลได้ก่อนเปิดเคาน์เตอร์ — ไม่แทน rehearsal/hardware checklist */
export async function getPosOperationalReadiness(tenantId: string): Promise<PosOperationalReadiness> {
  const [core, products, cashiers, refunds, vat, vatReference] = await Promise.all([
    query<any>(
      `SELECT
         (SELECT COUNT(*) FROM bms_locations WHERE tenant_id = $1 AND active) AS active_locations,
         (SELECT COUNT(*) FROM bms_pos_devices WHERE tenant_id = $1 AND active) AS active_devices,
         (SELECT COUNT(*) FROM bms_pos_devices WHERE tenant_id = $1 AND active AND token_hash IS NOT NULL) AS paired_devices,
         (SELECT COUNT(*) FROM bms_pos_shifts WHERE tenant_id = $1 AND status = 'OPEN') AS open_shifts`
      , [tenantId]
    ),
    query<any>(
      `SELECT
         (SELECT COUNT(*) FROM bms_products WHERE tenant_id = $1 AND active) AS sellable_products,
         (SELECT COUNT(*)
            FROM bms_inventory i
           WHERE i.tenant_id = $1
             AND ${usableStockSql('i')} > 0
             AND EXISTS (
               SELECT 1 FROM bms_pos_devices d
                WHERE d.tenant_id = i.tenant_id AND d.location_id = i.location_id AND d.active
             )) AS stocked_variants,
         (SELECT COUNT(*) FROM bms_products
           WHERE tenant_id = $1 AND active AND vat_category = 'UNKNOWN') AS unknown_vat_products,
         (SELECT COUNT(*) FROM bms_product_packs pack
           WHERE pack.tenant_id = $1 AND pack.active AND pack.unit_code IS NULL) AS unmapped_unit_packs`
      , [tenantId]
    ),
    query<any>(
      `SELECT
         COUNT(*) FILTER (WHERE u.pos_pin_hash IS NOT NULL) AS cashiers_with_pin,
         COUNT(*) FILTER (
           WHERE u.pos_pin_hash IS NOT NULL
             AND (r.name = 'Administrator' OR EXISTS (
               SELECT 1 FROM bms_role_permissions rp
                WHERE rp.tenant_id = $1 AND rp.role_id = u.role_id AND rp.permission = 'pos.sell'
             ))
         ) AS cashiers_ready
       FROM users u
       LEFT JOIN roles r ON r.id = u.role_id
      WHERE u.tenant_id = $1`,
      [tenantId]
    ),
    query<any>(
      `SELECT COUNT(*) AS pending_count, COALESCE(SUM(amount), 0) AS pending_amount
         FROM bms_pos_refund_allocations
        WHERE tenant_id = $1 AND status = 'PENDING'`,
      [tenantId]
    ),
    getVatSettings(tenantId),
    getEffectiveVatReference("TH"),
  ]);
  const row = core.rows[0] ?? {};
  const productRow = products.rows[0] ?? {};
  const cashierRow = cashiers.rows[0] ?? {};
  const refundRow = refunds.rows[0] ?? {};
  const result: PosOperationalReadiness = {
    ready: false,
    blockers: [],
    warnings: [],
    activeLocations: Number(row.active_locations ?? 0),
    activeDevices: Number(row.active_devices ?? 0),
    pairedDevices: Number(row.paired_devices ?? 0),
    cashiersWithPin: Number(cashierRow.cashiers_with_pin ?? 0),
    cashiersReady: Number(cashierRow.cashiers_ready ?? 0),
    sellableProducts: Number(productRow.sellable_products ?? 0),
    unknownVatProducts: Number(productRow.unknown_vat_products ?? 0),
    stockedVariants: Number(productRow.stocked_variants ?? 0),
    openShifts: Number(row.open_shifts ?? 0),
    pendingRefundCount: Number(refundRow.pending_count ?? 0),
    pendingRefundAmount: Number(refundRow.pending_amount ?? 0),
  };
  if (result.activeLocations === 0) result.blockers.push("ยังไม่มีสาขาที่เปิดใช้งาน");
  if (result.activeDevices === 0) result.blockers.push("ยังไม่มีเครื่อง POS ที่เปิดใช้งาน");
  if (result.pairedDevices === 0) result.blockers.push("ยังไม่มีเครื่อง POS ที่ออก token และจับคู่แล้ว");
  if (result.cashiersReady === 0) result.blockers.push("ยังไม่มีพนักงานที่มี PIN และสิทธิ์ pos.sell");
  if (result.sellableProducts === 0) result.blockers.push("ยังไม่มีสินค้าที่เปิดขาย");
  if (result.stockedVariants === 0) result.blockers.push("ยังไม่มีสต็อกพร้อมขายในสาขาที่ผูกเครื่อง POS");
  if (result.pendingRefundCount > 0) {
    result.blockers.push(`มีรายการคืนเงินจริงค้าง ${result.pendingRefundCount} รายการ รวม ${result.pendingRefundAmount.toFixed(2)} บาท`);
  }
  if (vat.vatRegistered && result.unknownVatProducts > 0) {
    result.blockers.push(`สินค้าที่เปิดขายยังไม่ระบุประเภท VAT ${result.unknownVatProducts} รายการ`);
  }
  if (!vat.priceIncludesVat) {
    result.blockers.push("ร้านยังตั้งราคาเป็นไม่รวม VAT — เลือก ‘รวม VAT แล้ว’ ในค่าตั้งภาษีและบันทึกก่อนเปิดขาย");
  }
  if (result.pairedDevices < result.activeDevices) {
    result.warnings.push(`มีเครื่องที่เปิดใช้งานแต่ยังไม่จับคู่ ${result.activeDevices - result.pairedDevices} เครื่อง`);
  }
  if (result.openShifts > 0) result.warnings.push(`มีกะเปิดค้างอยู่ ${result.openShifts} กะ`);
  if (vat.vatRegistered && !vat.abbreviatedApproved) {
    result.warnings.push("ร้านจด VAT แต่ยังไม่ได้บันทึกการอนุมัติใช้ใบกำกับภาษีอย่างย่อ");
  }
  if (vat.vatRegistered && vatReference && Math.abs(vat.vatRate - vatReference.rate) > 0.0001) {
    result.warnings.push(`อัตรา VAT ของร้าน ${vat.vatRate}% ไม่ตรงกับอัตราอ้างอิงที่มีผล ${vatReference.rate}% — ตรวจสอบการตั้งค่า (ไม่บล็อกการขาย)`);
  }
  const unmappedUnitPacks = Number(productRow.unmapped_unit_packs ?? 0);
  if (unmappedUnitPacks > 0) {
    result.warnings.push(`หน่วยขายที่ยังไม่ map รหัส UN/ECE สำหรับ e-Tax ${unmappedUnitPacks} รายการ (ไม่บล็อกการขาย)`);
  }
  result.ready = result.blockers.length === 0;
  return result;
}

export async function upsertPosDevice(
  tenantId: string,
  input: {
    id?: string | null;
    locationId: string;
    code: string;
    name?: string | null;
    registeredPosNo?: string | null;
    receiptPrefix?: string | null;
    scannerMode?: "FOCUS" | "PREFIX" | null;
    scannerPrefixKey?: string | null;
    scannerSuffixKey?: string | null;
    scannerMaxGapMs?: number | null;
    active?: boolean;
  },
  writeContext?: { editorId?: string | number | null; auditActor?: string | null }
): Promise<PosDevice> {
  if (input.scannerMode != null && input.scannerMode !== "FOCUS" && input.scannerMode !== "PREFIX") {
    throw new Error("โหมด Scanner ต้องเป็น FOCUS หรือ PREFIX");
  }
  // Keep these nullable through the upsert. Older callers know nothing about
  // scanner settings and must not silently reset an existing PREFIX device.
  const scannerMode = input.scannerMode ?? null;
  const scannerPrefixKey = input.scannerPrefixKey == null
    ? null
    : String(input.scannerPrefixKey).trim().toUpperCase();
  const rawScannerSuffixKey = input.scannerSuffixKey == null
    ? null
    : String(input.scannerSuffixKey).trim().toLowerCase();
  const scannerSuffixKey = rawScannerSuffixKey == null
    ? null
    : rawScannerSuffixKey === "enter"
      ? "Enter"
      : rawScannerSuffixKey === "tab"
        ? "Tab"
        : rawScannerSuffixKey;
  const scannerMaxGapMs = input.scannerMaxGapMs == null ? null : Number(input.scannerMaxGapMs);
  if (scannerPrefixKey != null && !/^F(?:[1-9]|1[0-9]|2[0-4])$/.test(scannerPrefixKey)) {
    throw new Error("prefix ของ Scanner ต้องเป็นปุ่ม F1–F24");
  }
  if (scannerSuffixKey != null && scannerSuffixKey !== "Enter" && scannerSuffixKey !== "Tab") {
    throw new Error("suffix ของ Scanner ต้องเป็น Enter หรือ Tab");
  }
  if (scannerMaxGapMs != null && (!Number.isInteger(scannerMaxGapMs) || scannerMaxGapMs < 20 || scannerMaxGapMs > 1000)) {
    throw new Error("ช่วงห่างปุ่มของ Scanner ต้องอยู่ระหว่าง 20–1000 ms");
  }
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId, { editorId: writeContext?.editorId });
    await requireCapacityForUpsert(tenantId, "devices", input.code.trim(), client);
    // prefix คือส่วนเดียวของเลขใบกำกับอย่างย่อที่บอกว่ามาจากเครื่องไหน — สองเครื่องใช้
    // prefix เดียวกัน เลขจะชนกันได้ (taxDocumentNumber.ts ต่อรหัสเครื่องให้เองเพื่อไม่ให้
    // การขายล้ม แต่รูปแบบเลขจะเปลี่ยน) · ตรวจเฉพาะตอน "เปลี่ยน" prefix เท่านั้น
    // เครื่องที่ซ้ำกันอยู่ก่อนแล้วต้องยังแก้ค่าอื่นได้
    const nextPrefix = normalizeReceiptPrefix(input.receiptPrefix);
    if (nextPrefix) {
      const current = await client.query<{ receipt_prefix: string | null }>(
        `SELECT receipt_prefix FROM bms_pos_devices WHERE tenant_id = $1 AND code = $2`,
        [tenantId, input.code.trim()]
      );
      const changing = !current.rowCount || normalizeReceiptPrefix(current.rows[0].receipt_prefix) !== nextPrefix;
      if (changing) {
        const clash = await client.query<{ code: string }>(
          `SELECT code FROM bms_pos_devices
            WHERE tenant_id = $1 AND code <> $2 AND btrim(COALESCE(receipt_prefix, '')) = $3
            LIMIT 1`,
          [tenantId, input.code.trim(), nextPrefix]
        );
        if (clash.rowCount) {
          throw new Error(
            `prefix เลขใบเสร็จ "${nextPrefix}" ถูกใช้กับเครื่อง ${clash.rows[0].code} แล้ว — แต่ละเครื่องต้องใช้ prefix ไม่ซ้ำกัน`
          );
        }
      }
    }
    const res = await client.query<any>(
      `INSERT INTO bms_pos_devices
         (id, tenant_id, location_id, code, name, registered_pos_no, receipt_prefix,
          scanner_mode, scanner_prefix_key, scanner_suffix_key, scanner_max_gap_ms, active)
       VALUES (COALESCE($1::uuid, gen_random_uuid()), $2, $3, $4, $5, $6, $7,
               COALESCE($8, 'FOCUS'), COALESCE($9, 'F9'), COALESCE($10, 'Enter'),
               COALESCE($11::int, 80), COALESCE($12, TRUE))
       ON CONFLICT (tenant_id, code)
       DO UPDATE SET location_id = EXCLUDED.location_id,
                     name = EXCLUDED.name,
                     registered_pos_no = EXCLUDED.registered_pos_no,
                     receipt_prefix = EXCLUDED.receipt_prefix,
                     scanner_mode = COALESCE($8, bms_pos_devices.scanner_mode),
                     scanner_prefix_key = COALESCE($9, bms_pos_devices.scanner_prefix_key),
                     scanner_suffix_key = COALESCE($10, bms_pos_devices.scanner_suffix_key),
                     scanner_max_gap_ms = COALESCE($11, bms_pos_devices.scanner_max_gap_ms),
                     active = EXCLUDED.active,
                     updated_at = now()
       RETURNING id, tenant_id, location_id, code, name, registered_pos_no, receipt_prefix,
                 scanner_mode, scanner_prefix_key, scanner_suffix_key, scanner_max_gap_ms, active`,
      [input.id ?? null, tenantId, input.locationId, input.code.trim(), input.name ?? null,
        input.registeredPosNo ?? null, input.receiptPrefix ?? null, scannerMode, scannerPrefixKey,
        scannerSuffixKey, scannerMaxGapMs, input.active ?? null]
    );
    const r = res.rows[0];
    if (writeContext?.auditActor) {
      await client.query(
        `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
         VALUES ($1, $2, 'pos.device.upsert', $3, $4)`,
        [tenantId, writeContext.auditActor, r.id, JSON.stringify({
          code: r.code,
          scannerMode: r.scanner_mode,
          scannerPrefixKey: r.scanner_prefix_key,
          scannerSuffixKey: r.scanner_suffix_key,
          scannerMaxGapMs: Number(r.scanner_max_gap_ms),
        })]
      );
    }
    await client.query("COMMIT");
    return {
      id: r.id, tenantId: r.tenant_id, locationId: r.location_id, code: r.code,
      name: r.name ?? null, registeredPosNo: r.registered_pos_no ?? null,
      receiptPrefix: r.receipt_prefix ?? null,
      scannerMode: r.scanner_mode === "PREFIX" ? "PREFIX" : "FOCUS",
      scannerPrefixKey: r.scanner_prefix_key,
      scannerSuffixKey: r.scanner_suffix_key,
      scannerMaxGapMs: Number(r.scanner_max_gap_ms),
      active: r.active,
      lastSeenAt: null,
    };
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    throw error;
  } finally {
    client.release();
  }
}

// ---------------------------------------------------------------
// ยิงบาร์โค้ด → สินค้า + หน่วยขาย
// ---------------------------------------------------------------

export type PosScanHit = {
  barcode?: string | null;
  sku: string;
  productName: string;
  /** ชื่อสั้นสำหรับพิมพ์ใบเสร็จ (ยังไม่มีคอลัมน์แยก — ใช้ชื่อเต็มไปก่อน) */
  receiptName: string;
  size: string;
  packCode: string;
  unitName: string;
  /** 1 pack = กี่หน่วยฐาน */
  baseQty: number;
  /** ราคาต่อ 1 pack */
  packPrice: number;
  /** ราคาต่อหน่วยฐานตาม bms_products (ไว้เทียบให้เห็นส่วนลดยกกล่อง) */
  basePrice: number;
  /**
   * ขั้นราคาส่งของสินค้านี้ (8.1) — ส่งให้จอเพื่อ "พรีวิว" ยอดเท่านั้น
   *
   * จอต้องคิดด้วยกฎเดียวกับ createOrder เป๊ะ ๆ รวมถึง scope แยก/รวมไซซ์
   * ไม่งั้นยอดที่จอโชว์กับยอดที่ server คิดต่างกัน → PAYMENT_MISMATCH · server ยัง
   * ตัดสินราคาเองตอน commit เสมอ ค่านี้ไม่ใช่ราคาที่เชื่อจาก client
   */
  priceTiers: PriceTier[];
  /** true = ต้องระบุเลขเครื่องครบทุกชิ้นก่อนขาย (8.3) — จอต้องกางช่องกรอกให้ */
  serialTracked: boolean;
  /** Server-derived eligibility for native cash-only emergency offline sales. */
  offlineRetailEligible: boolean;
  /**
   * โปรที่ใช้งานอยู่ของสินค้านี้ (8.7) — ส่งให้จอพรีวิวยอดด้วยกฎเดียวกับ createOrder
   * null = ไม่มีโปร หรือหมดช่วงเวลาไปแล้ว
   */
  promotion: Promotion | null;
  /** Active stock modifiers for this exact menu variant. Names are display-only. */
  modifiers: Array<{
    code: string;
    name: string;
    priceDelta: number;
    groupCode: string;
    groupName: string;
    selectionType: "SINGLE" | "MULTIPLE";
    minSelect: number;
    maxSelect: number | null;
    defaultSelected: boolean;
  }>;
  /** Active selling units for this exact variant; display only, commit resolves the code again. */
  packs: Array<{
    code: string;
    unitName: string;
    baseQty: number;
    price: number;
  }>;
  /** Raw prefix-22 label; the server re-parses this at commit. */
  scaleBarcode?: string | null;
};

/**
 * A product-level barcode/SKU identifies the product, but not one of several active variants.
 *
 * This is intentionally different from "not found": adapters must ask the cashier to choose the
 * real catalog variant instead of silently picking an alphabetical minimum. Exact pack barcodes
 * still resolve immediately because `bms_product_packs.size` already identifies the variant.
 */
export class PosVariantSelectionRequiredError extends Error {
  readonly code = "POS_VARIANT_SELECTION_REQUIRED";

  constructor(
    readonly sku: string,
    readonly productName: string,
  ) {
    super(`${productName} (${sku}) มีหลายไซซ์ กรุณาเลือกไซซ์ก่อนเพิ่มสินค้า`);
    this.name = "PosVariantSelectionRequiredError";
  }
}

export function isPosVariantSelectionRequiredError(
  error: unknown,
): error is PosVariantSelectionRequiredError {
  return error instanceof PosVariantSelectionRequiredError
    || (error instanceof Error
      && (error as Error & { code?: unknown }).code === "POS_VARIANT_SELECTION_REQUIRED");
}

export type PosVariantChoice = {
  size: string;
  available: number;
  price: number;
  stockTracked: boolean;
};

/**
 * Catalog-authoritative choices shown only after a generic code matches a multi-variant product.
 * A variant does not need an inventory row: RECIPE/NON_STOCK products deliberately keep their own
 * inventory at zero, while DIRECT products remain visibly disabled when the branch has no stock.
 */
export async function listPosVariantChoices(
  tenantId: string,
  productSku: string,
  locationId: string,
): Promise<PosVariantChoice[]> {
  const result = await query<{
    size: string;
    available: string;
    price: string;
    stock_tracked: boolean;
  }>(
    `WITH product AS (
       SELECT p.tenant_id, p.sku, p.price, p.is_bundle,
              COALESCE(policy.stock_policy, 'DIRECT') AS stock_policy
         FROM bms_products p
         LEFT JOIN bms_product_stock_policies policy
           ON policy.tenant_id = p.tenant_id AND policy.product_sku = p.sku
        WHERE p.tenant_id = $1 AND p.sku = $2 AND p.active
     ), choices AS (
       SELECT variant.code AS size, variant.sort_order
         FROM bms_product_variants variant
        WHERE variant.tenant_id = $1 AND variant.product_sku = $2 AND variant.active
       UNION ALL
       SELECT DISTINCT inventory.size, 2147483647 AS sort_order
         FROM bms_inventory inventory
        WHERE inventory.tenant_id = $1 AND inventory.product_sku = $2
          AND NOT EXISTS (
            SELECT 1 FROM bms_product_variants variant
             WHERE variant.tenant_id = $1 AND variant.product_sku = $2 AND variant.active
          )
     )
     SELECT choices.size,
            COALESCE(SUM(${usableStockSql('inventory')}), 0)::text
              AS available,
            COALESCE(sized.price, shared.price, product.price)::text AS price,
            NOT (
              COALESCE(product.is_bundle, FALSE)
              OR product.stock_policy IN ('RECIPE', 'NON_STOCK')
            ) AS stock_tracked
       FROM product
       JOIN choices ON TRUE
       LEFT JOIN bms_inventory inventory
         ON inventory.tenant_id = product.tenant_id
        AND inventory.product_sku = product.sku
        AND upper(inventory.size) = upper(choices.size)
        AND inventory.location_id = $3
       LEFT JOIN bms_product_packs sized
         ON sized.tenant_id = product.tenant_id AND sized.product_sku = product.sku
        AND upper(sized.size) = upper(choices.size) AND sized.is_base AND sized.active
       LEFT JOIN bms_product_packs shared
         ON shared.tenant_id = product.tenant_id AND shared.product_sku = product.sku
        AND shared.size IS NULL AND shared.is_base AND shared.active
      GROUP BY choices.size, choices.sort_order, sized.price, shared.price, product.price,
               product.is_bundle, product.stock_policy
      ORDER BY choices.sort_order, choices.size`,
    [tenantId, productSku, locationId],
  );
  return Promise.all(result.rows.map(async (row) => ({
    size: row.size,
    available: Math.max(0, Number(row.available) || 0),
    price: await readBranchPrice(tenantId,locationId,productSku,row.size) ?? Number(row.price),
    stockTracked: row.stock_tracked,
  })));
}

/**
 * Whether a variant's own `bms_inventory` row is the real selling ceiling.
 *
 * A bundle (8.8) keeps its own row at 0 and consumes components; a RECIPE/NON_STOCK menu
 * (9.40/9.52) keeps its own row at 0 by design and consumes ingredients or nothing. For those,
 * `getPosVariantAvailable()` answers 0 even when the item is perfectly sellable, and a client that
 * treats that 0 as "out of stock" refuses a sale the server would accept. Stock for them is still
 * enforced where it always was: `createOrderInTx()` reserves components/ingredients at commit.
 * An unknown SKU answers `true` so a caller never loosens a check because of a missing row.
 */
export async function isPosVariantStockTracked(
  tenantId: string,
  productSku: string,
): Promise<boolean> {
  const res = await query<{ tracked: boolean }>(
    `SELECT NOT (
              COALESCE(p.is_bundle, FALSE)
              OR COALESCE(sp.stock_policy, 'DIRECT') IN ('RECIPE', 'NON_STOCK')
            ) AS tracked
       FROM bms_products p
       LEFT JOIN bms_product_stock_policies sp
         ON sp.tenant_id = p.tenant_id AND sp.product_sku = p.sku
      WHERE p.tenant_id = $1 AND p.sku = $2`,
    [tenantId, productSku],
  );
  return res.rows[0]?.tracked ?? true;
}

/** Branch-scoped available stock used by POS transport adapters after a scan resolves the variant. */
export async function getPosVariantAvailable(
  tenantId: string,
  locationId: string,
  productSku: string,
  size: string,
): Promise<number> {
  const stock = await query<{ available: string }>(
    `SELECT ${usableStockSql('i')} AS available
       FROM bms_inventory i
      WHERE i.tenant_id = $1 AND i.location_id = $2 AND i.product_sku = $3 AND i.size = $4`,
    [tenantId, locationId, productSku, size],
  );
  return stock.rowCount ? Number(stock.rows[0].available) : 0;
}

/**
 * หาสินค้าจากบาร์โค้ด/QR ที่ยิงมา — ดูที่ bms_product_packs ก่อน (7.86)
 * แล้วค่อย fallback ไป bms_products.barcode ของเดิม
 *
 * ยังไม่ได้ลบ bms_products.barcode ทิ้งเพราะ products.ts ใช้ค้นหาอยู่ —
 * ตราบใดที่ยังมี 2 ที่ ต้องอ่านทั้งคู่ ไม่งั้นสินค้าที่เพิ่มก่อน 7.86 จะยิงไม่เจอ
 *
 * รับ SKU ตรง ๆ ด้วย: บาร์โค้ดขาด/ลอก/สินค้ายังไม่ติดบาร์โค้ด เป็นเรื่องปกติหน้าร้าน
 * ถ้าพิมพ์รหัสสินค้าแล้วหาไม่เจอ พนักงานจะไม่มีทางขายของชิ้นนั้นเลย
 */
export async function resolvePosScan(
  tenantId: string,
  code: string,
  opts: {
    size?: string | null;
    locationId?: string | null;
    packCode?: string | null;
    surface?: "RETAIL_POS" | "RESTAURANT_POS";
    /** Keep a kiosk accept quote on the same tenant transaction as the order. */
    client?: PoolClient;
  } = {}
): Promise<PosScanHit | null> {
  const reader: { query: typeof query } = opts.client
    ? { query: opts.client.query.bind(opts.client) as typeof query } : { query };
  const rawBarcode = code.trim();
  if (!rawBarcode) return null;
  // ห้าม toUpperCase() — ไซซ์จริงมีตัวพิมพ์เล็ก ("150 ml", "60 ml") การแปลงเป็น
  // "150 ML" ทำให้เทียบกับ bms_inventory ไม่ตรงแล้วขายสินค้านั้นไม่ได้เลย
  // (เทียบแบบไม่สนตัวพิมพ์แทน แล้วคืนค่าไซซ์ตามที่เก็บไว้จริง)
  let barcode = rawBarcode;
  let size = opts.size?.trim() || null;
  let packCode = opts.packCode?.trim() || null;
  let embeddedBaseQty: number | null = null;
  let scaleBarcode: string | null = null;
  let scaleUnitName: string | null = null;
  const salesSurface = opts.surface ?? "RETAIL_POS";

  // Prefix 21/22 only *look* like scale labels. A shop can also have entered such a number as an
  // ordinary product barcode — `checkBarcode()` warns but never blocks — and the in-store generator
  // covers the whole 20–29 range. Returning null for every unresolved scale-shaped code would make
  // those products unscannable at the register, so anything that does not resolve to a configured
  // weighed variant falls through to the normal barcode lookup below. What never happens is
  // deriving a quantity from a label: only the branch below sets `embeddedBaseQty`, and a
  // price-embedded (prefix 21) label never reaches it, because reversing a rounded total back into
  // grams moves the wrong amount of stock while everything on screen still looks right.
  const scale = parseScaleBarcode(rawBarcode);
  if (scale && scale.kind === "WEIGHT" && scale.grams > 0
      && await isCapabilityEnabledInTx(reader, tenantId, "WEIGHTED_PRODUCT")) {
    const mapped = await reader.query<{ sku: string; scale_size: string; display_unit: string | null }>(
      `SELECT p.sku, sp.scale_size, sp.display_unit
         FROM bms_product_stock_policies sp
         JOIN bms_products p
           ON p.tenant_id = sp.tenant_id AND p.sku = sp.product_sku AND p.active
        WHERE sp.tenant_id = $1 AND sp.stock_policy = 'WEIGHTED'
          AND EXISTS (
            SELECT 1 FROM bms_product_sales_surfaces surface
             WHERE surface.tenant_id = p.tenant_id AND surface.product_sku = p.sku
               AND surface.surface = $4 AND surface.enabled
          )
          AND sp.base_unit = 'GRAM' AND sp.scale_item_code = $2
          AND EXISTS (
            SELECT 1 FROM bms_inventory i
             WHERE i.tenant_id = sp.tenant_id AND i.product_sku = sp.product_sku
               AND i.size = sp.scale_size
               AND ($3::uuid IS NULL OR i.location_id = $3)
          )`,
      [tenantId, scale.itemCode, opts.locationId ?? null, salesSurface]
    );
    if (mapped.rowCount === 1) {
      barcode = mapped.rows[0].sku;
      size = mapped.rows[0].scale_size;
      packCode = "BASE";
      embeddedBaseQty = scale.grams;
      scaleBarcode = rawBarcode;
      scaleUnitName = mapped.rows[0].display_unit || "กรัม";
    }
  }

  const res = await reader.query<{
    sku: string;
    name: string;
    base_price: string;
    pack_code: string | null;
    unit_name: string | null;
    base_qty: number | null;
    pack_price: string | null;
    barcode: string | null;
    size: string | null;
    stock_policy: string;
    is_bundle: boolean;
    serial_tracked: boolean;
  }>(
    `SELECT p.sku,
            p.name,
            p.price                                  AS base_price,
            CASE WHEN k.pack_code IS NOT NULL AND k.pack_code <> 'BASE'
              THEN k.barcode ELSE COALESCE(k.barcode, p.barcode) END AS barcode,
            p.serial_tracked,
            p.is_bundle,
            COALESCE(policy.stock_policy, 'DIRECT') AS stock_policy,
            k.pack_code,
            k.unit_name,
            k.base_qty,
            k.price                                  AS pack_price,
            COALESCE(
              -- 1. ผู้เรียกระบุไซซ์มาเอง (กดเลือกจากผลค้นหา)
              (SELECT i.size FROM bms_inventory i
                WHERE i.tenant_id = p.tenant_id AND i.product_sku = p.sku
                  AND upper(i.size) = upper($3::text)
                LIMIT 1),
              -- 1b. ไซซ์ที่ผู้เรียกระบุมีอยู่ในแคตตาล็อกแต่ยังไม่มีแถวสต็อก (9.51)
              --     upsertProduct เขียน bms_product_variants แต่ **ไม่เคยสร้างแถว
              --     bms_inventory** เมนูที่ร้านเพิ่งพิมพ์เข้าไปเองจึงมีไซซ์ในแคตตาล็อก
              --     โดยไม่มีแถวสต็อกสักไซซ์ · ถ้าไม่มีกิ่งนี้ กิ่ง 3/4 จะไปคืน "ไซซ์อื่น"
              --     ให้แทนไซซ์ที่ขอมาแบบเงียบ ๆ (พิสูจน์แล้วกับ dev DB: ขอ 'L' ได้ 'S')
              --     = ร้านขายไซซ์ที่ไม่ใช่ min(code) จากเครื่องขายไม่ได้เลย
              (SELECT variant.code FROM bms_product_variants variant
                WHERE variant.tenant_id = p.tenant_id AND variant.product_sku = p.sku
                  AND variant.active AND upper(variant.code) = upper($3::text)
                LIMIT 1),
              -- 2. บาร์โค้ดที่ยิงมาเป็นของหน่วยขายที่ผูกไซซ์ไว้แล้ว (7.93)
              --    ใช้ได้ทันทีเมื่อเป็นบาร์โค้ด pack ที่แยกจากรหัสระดับสินค้า หรือเมื่อ
              --    ผู้เรียกระบุ packCode ตอน revalidate ตะกร้าแล้ว · ข้อมูล legacy เคย copy
              --    p.barcode ไปไว้ที่ base pack ของไซซ์แรกตามตัวอักษร ถ้ายอมให้แถวนั้นชนะ
              --    สินค้า S/L จะยังถูกตีความเป็น L โดยไม่มีหลักฐานว่าคนยิงต้องการ L
              CASE
                WHEN $5::text IS NOT NULL OR p.barcode IS DISTINCT FROM $2 THEN k.size
                ELSE NULL
              END,
              -- 3. รหัสระดับสินค้าเลือกเองได้เฉพาะเมื่อ catalog มีไซซ์เดียวจริง ๆ
              --    min(code) แบบเดิมทำให้สินค้า S/L ถูกเลือกเป็น L ตามตัวอักษร ทั้งที่
              --    โปรโมชั่นหรือชิ้นที่ลูกค้าถืออาจเป็น S — หลายไซซ์ต้องให้คนเลือก
              (SELECT min(variant.code) FROM bms_product_variants variant
                WHERE variant.tenant_id = p.tenant_id AND variant.product_sku = p.sku
                  AND variant.active
                HAVING count(DISTINCT upper(variant.code)) = 1),
              -- 4. รองรับฐาน legacy ที่ยังไม่มี catalog variant: เลือกได้เมื่อสาขานี้มี
              --    แถวไซซ์เดียวเท่านั้น และห้าม fallback กิ่งนี้ถ้ามี catalog หลายไซซ์
              (SELECT min(i.size) FROM bms_inventory i
                WHERE i.tenant_id = p.tenant_id AND i.product_sku = p.sku
                  AND ($4::uuid IS NULL OR i.location_id = $4)
                  AND NOT EXISTS (
                    SELECT 1 FROM bms_product_variants variant
                     WHERE variant.tenant_id = p.tenant_id
                       AND variant.product_sku = p.sku AND variant.active
                  )
                HAVING count(DISTINCT upper(i.size)) = 1)
            )                                        AS size
       FROM bms_products p
       LEFT JOIN bms_product_stock_policies policy
         ON policy.tenant_id = p.tenant_id AND policy.product_sku = p.sku
       LEFT JOIN bms_product_packs k
        ON k.tenant_id = p.tenant_id AND k.product_sku = p.sku
        AND (k.barcode = $2 OR (
          $5::text IS NOT NULL AND upper(p.sku) = upper($2) AND k.pack_code = $5
        ))
        AND ($3::text IS NULL OR k.size IS NULL OR upper(k.size) = upper($3))
        AND k.active
      WHERE p.tenant_id = $1
        AND p.active
        AND EXISTS (
          SELECT 1 FROM bms_product_sales_surfaces surface
           WHERE surface.tenant_id = p.tenant_id AND surface.product_sku = p.sku
             AND surface.surface = $6 AND surface.enabled
        )
        AND (
          ($5::text IS NULL AND (k.barcode = $2 OR p.barcode = $2 OR upper(p.sku) = upper($2)))
          OR ($5 = 'BASE' AND upper(p.sku) = upper($2)
              AND (k.pack_code = 'BASE' OR k.pack_code IS NULL))
          OR ($5 IS NOT NULL AND $5 <> 'BASE' AND upper(p.sku) = upper($2) AND k.pack_code = $5)
        )
      ORDER BY (k.pack_code = $5) DESC NULLS LAST,
               (k.barcode = $2) DESC NULLS LAST,
               (p.barcode = $2) DESC
      LIMIT 1`,
    [tenantId, barcode, size, opts.locationId ?? null, packCode, salesSurface]
  );

  const row = res.rows[0];
  if (!row) return null;
  if (!row.size) {
    throw new PosVariantSelectionRequiredError(row.sku, row.name);
  }

  // 9.61: โปรของสาขาทับโปรทั้งร้าน · `LIMIT 1` เดิมใช้ไม่ได้แล้ว เพราะตอนนี้ SKU เดียว
  // มีได้สองแถว (ทั้งร้าน + สาขานี้) แล้วแถวที่ได้จะขึ้นกับลำดับที่ Postgres บังเอิญคืนมา
  const promoRes = await reader.query<any>(
    `SELECT promo.* FROM bms_product_promotions promo
      WHERE tenant_id = $1 AND (product_sku = $2 OR to_jsonb(promo)->>'gift_sku' = $2) AND active
        AND (location_id IS NULL OR location_id = $3)
        AND (starts_at IS NULL OR starts_at <= now())
        AND (ends_at   IS NULL OR ends_at   >  now())`,
    [tenantId, row.sku, opts.locationId ?? null]
  );
  const promotion: Promotion | null = pickPromotionForLocation(
    promoRes.rows.flatMap((promoRow: any) => {
      if (promoRow.sales_surface && promoRow.sales_surface!==salesSurface) return [];
      const promotion = promotionFromRow(promoRow);
      return !promotion || (promotion.kind === "BUY_A_GET_B" && salesSurface !== "RETAIL_POS") ? [] : [{
      locationId: promoRow.location_id ?? null,
      promotion,
    }]; }),
    opts.locationId ?? null
  );

  // 9.65: บันไดของสาขาแทนที่บันไดของทั้งร้าน — ตัดสินด้วย pickPriceTiersForLocation()
  // ตัวเดียวกับ createOrder ตอน commit (สองสูตรจะ drift แล้วเป็น PAYMENT_MISMATCH)
  const tierRes = await reader.query<{
    location_id: string | null; min_qty: number; unit_price: string | null;
    scope: PriceTier["scope"]; discount_pct: string | null; size: string | null;
  }>(
    `SELECT location_id, min_qty, unit_price, scope, discount_pct, size
       FROM bms_product_price_tiers
      WHERE tenant_id = $1 AND product_sku = $2
        AND (location_id IS NULL OR location_id = $3)
      ORDER BY min_qty`,
    [tenantId, row.sku, opts.locationId ?? null]
  );
  const priceTiers: PriceTier[] = pickPriceTiersForLocation(
    tierRes.rows.map((t) => ({
      locationId: t.location_id ?? null,
      minQty: Number(t.min_qty),
      scope: t.scope,
      size: t.size,
      unitPrice: t.unit_price == null ? null : Number(t.unit_price),
      discountPct: t.discount_pct == null ? null : Number(t.discount_pct),
    })),
    opts.locationId ?? null
  );

  const modifierEnabled = await isCapabilityEnabledInTx(reader, tenantId, "MODIFIER");
  const modifierRes = modifierEnabled
    ? await reader.query<{
        code: string; name: string; price_delta: string; group_code: string; group_name: string;
        selection_type: "SINGLE" | "MULTIPLE"; min_select: number; max_select: number | null;
        default_selected: boolean;
      }>(
      `SELECT modifier.code, modifier.name, modifier.price_delta,
              modifier.default_selected, group_row.code AS group_code,
              group_row.name AS group_name, group_row.selection_type,
              group_row.min_select, group_row.max_select
         FROM bms_product_modifiers modifier
         JOIN bms_product_modifier_groups group_row
           ON group_row.tenant_id = modifier.tenant_id AND group_row.id = modifier.group_id
        WHERE modifier.tenant_id = $1 AND modifier.product_sku = $2
          AND modifier.size = $3 AND modifier.active AND group_row.active
        ORDER BY group_row.sort_order, modifier.sort_order, modifier.name, modifier.code`,
      [tenantId, row.sku, row.size]
    )
    : { rows: [] as Array<{
        code: string; name: string; price_delta: string; group_code: string; group_name: string;
        selection_type: "SINGLE" | "MULTIPLE"; min_select: number; max_select: number | null;
        default_selected: boolean;
      }> };

  const basePrice = await getVariantBasePriceInTx(reader, tenantId, row.sku, row.size, opts.locationId);
  if (basePrice == null) return null;
  const packOptions = await reader.query<{
    pack_code: string;
    unit_name: string | null;
    base_qty: number;
    price: string | null;
  }>(
    `SELECT pack_code, unit_name, base_qty, price
       FROM bms_product_packs
      WHERE tenant_id = $1 AND product_sku = $2 AND active
        AND (size IS NULL OR upper(size) = upper($3))
      ORDER BY (pack_code = 'BASE') DESC, base_qty, pack_code`,
    [tenantId, row.sku, row.size],
  );
  const baseQty = embeddedBaseQty ?? row.base_qty ?? 1;
  // pack ไม่ตั้งราคาไว้ → ราคาต่อ pack = ราคาต่อหน่วยฐาน × base_qty (ไม่มีส่วนลดยกกล่อง)
  const resolvedPackCode = row.pack_code ?? "BASE";
  const branchPackPrice = await branchPrice(reader,tenantId,opts.locationId,row.sku,row.size,resolvedPackCode);
  for (const pack of packOptions.rows) {
    const override=await branchPrice(reader,tenantId,opts.locationId,row.sku,row.size,pack.pack_code);
    if(override!=null) pack.price=String(override);
  }
  const weightedRate = scaleBarcode ? await currentWeightedKgRate(reader,tenantId,row.sku,row.size) : null;
  const packPrice = scaleBarcode
    ? weightedRate ? weightedKgMoney(weightedKgLineCents(weightedRate.rateCents,baseQty)) : basePrice * baseQty
    : resolvedPackCode === "BASE"
    ? basePrice
    : branchPackPrice ?? (row.pack_price != null ? Number(row.pack_price) : basePrice * baseQty);

  return {
    sku: row.sku,
    productName: row.name,
    receiptName: row.name,
    barcode: row.barcode ?? null,
    size: row.size,
    packCode: resolvedPackCode,
    unitName: weightedRate ? "กรัม" : scaleUnitName ?? row.unit_name ?? "ชิ้น",
    baseQty,
    packPrice,
    basePrice,
    priceTiers: weightedRate ? [] : priceTiers,
    serialTracked: row.serial_tracked === true,
    offlineRetailEligible: !row.is_bundle && !row.serial_tracked
      && (row.stock_policy === "DIRECT" || row.stock_policy === "PACK")
      && !scaleBarcode,
    promotion: weightedRate ? null : promotion,
    modifiers: modifierRes.rows.map((modifier) => ({
      code: modifier.code,
      name: modifier.name,
      priceDelta: Number(modifier.price_delta ?? 0),
      groupCode: modifier.group_code,
      groupName: modifier.group_name,
      selectionType: modifier.selection_type,
      minSelect: Number(modifier.min_select),
      maxSelect: modifier.max_select == null ? null : Number(modifier.max_select),
      defaultSelected: Boolean(modifier.default_selected),
    })),
    packs: [
      {
        code: 'BASE',
        unitName: 'ชิ้น',
        baseQty: 1,
        price: basePrice,
      },
      ...packOptions.rows
        .filter((pack) => pack.pack_code !== 'BASE')
        .map((pack) => ({
          code: pack.pack_code,
          unitName: pack.unit_name ?? 'แพ็ก',
          baseQty: Number(pack.base_qty),
          price:
            pack.price == null
              ? basePrice * Number(pack.base_qty)
              : Number(pack.price),
        })),
    ],
    scaleBarcode,
  };
}

export type PosCashier = {
  id: string;
  name: string | null;
  email: string | null;
  role: string | null;
  isPharmacist: boolean;
  /** false = ยังตั้ง PIN ไม่ได้ → ขายไม่ได้ (ตั้งจากหลังบ้าน) */
  hasPin: boolean;
  /** true = บัญชีนี้เข้าหลังบ้านไม่ได้ ใช้ได้เฉพาะเครื่องขาย (7.92) */
  posOnly: boolean;
};

/**
 * รายชื่อพนักงานให้เครื่องเลือกตอนขาย — auth ด้วย device token ของร้านตัวเอง
 * แสดงเฉพาะคนที่มีสิทธิ์ `pos.sell` จริง (7.92) — เดิมแสดงผู้ใช้ทุกคนในร้าน
 * ทำให้คนทำบัญชี/แอดมินโผล่ใน dropdown ที่เคาน์เตอร์ทั้งที่ไม่เกี่ยวกับการขาย
 *
 * คนที่ยังไม่ตั้ง PIN ยังขึ้นในรายการแต่เลือกไม่ได้ — จอแสดงให้เห็นว่าต้องไป
 * ตั้ง PIN จากหลังบ้านก่อน ดีกว่าหายไปเฉย ๆ แล้วไม่รู้ว่าทำไม
 */
export async function listPosCashiers(tenantId: string): Promise<PosCashier[]> {
  const res = await query<any>(
    `SELECT u.id, u.name, u.email, u.is_licensed_pharmacist, u.pos_only,
            r.name AS role_name,
            (u.pos_pin_hash IS NOT NULL) AS has_pin
       FROM users u
       LEFT JOIN roles r ON r.id = u.role_id
      WHERE u.tenant_id = $1 AND u.is_platform_admin = FALSE
        AND (
          r.name = 'Administrator'
          OR EXISTS (
            SELECT 1 FROM bms_role_permissions rp
             WHERE rp.tenant_id = $1 AND rp.role_id = u.role_id AND rp.permission = 'pos.sell'
          )
        )
      ORDER BY (u.pos_pin_hash IS NULL), u.name NULLS LAST, u.email`,
    [tenantId]
  );
  return res.rows.map((r: any) => ({
    id: r.id,
    name: r.name ?? null,
    email: r.email ?? null,
    role: r.role_name ?? null,
    isPharmacist: Boolean(r.is_licensed_pharmacist),
    hasPin: Boolean(r.has_pin),
    posOnly: Boolean(r.pos_only),
  }));
}

/**
 * ผู้อนุมัติที่หน้าเคาน์เตอร์ — "ใครกด PIN อนุมัติงานนี้ได้"
 *
 * ⚠️ **ไม่ใช่ชุดเดียวกับคนขาย** · `listPosCashiers()` คัดเฉพาะคนที่มี `pos.sell` ซึ่งถูกสำหรับ
 * dropdown "ใครกำลังขาย" แต่ผิดสำหรับผู้อนุมัติ: ผู้จัดการที่ไม่เคยยืนขายเองจะไม่มี `pos.sell`
 * แล้วหายไปจากรายการทั้งที่เป็นคนเดียวในร้านที่อนุมัติได้
 *
 * คืน `approvals` เป็นชุดสิทธิ์ที่คนนั้นถือจริง เพื่อให้จอกรอง dropdown ต่องานได้เอง
 * โดยไม่ต้องยิงถามทีละงาน · Administrator ได้ทุกสิทธิ์โดยปริยายเหมือน `cashierHasPermission`
 *
 * ⚠️ รายการนี้เป็น UX ไม่ใช่ด่าน — ทุก route ยังตรวจสิทธิ์ผู้อนุมัติซ้ำฝั่ง server เสมอ
 */
export async function listPosApprovers(
  tenantId: string
): Promise<Array<PosCashier & { approvals: string[] }>> {
  const permissions = [...POS_APPROVAL_PERMISSIONS];
  const res = await query<any>(
    `SELECT u.id, u.name, u.email, u.is_licensed_pharmacist, u.pos_only,
            r.name AS role_name,
            (u.pos_pin_hash IS NOT NULL) AS has_pin,
            CASE WHEN r.name = 'Administrator' THEN $2::text[]
                 ELSE COALESCE(ARRAY(
                   SELECT rp.permission FROM bms_role_permissions rp
                    WHERE rp.tenant_id = $1 AND rp.role_id = u.role_id
                      AND rp.permission = ANY($2::text[])
                 ), ARRAY[]::text[])
            END AS approvals
       FROM users u
       LEFT JOIN roles r ON r.id = u.role_id
      WHERE u.tenant_id = $1 AND u.is_platform_admin = FALSE
        AND (
          r.name = 'Administrator'
          OR EXISTS (
            SELECT 1 FROM bms_role_permissions rp
             WHERE rp.tenant_id = $1 AND rp.role_id = u.role_id
               AND rp.permission = ANY($2::text[])
          )
        )
      ORDER BY (u.pos_pin_hash IS NULL), u.name NULLS LAST, u.email`,
    [tenantId, permissions]
  );
  return res.rows.map((r: any) => ({
    id: r.id,
    name: r.name ?? null,
    email: r.email ?? null,
    role: r.role_name ?? null,
    isPharmacist: Boolean(r.is_licensed_pharmacist),
    hasPin: Boolean(r.has_pin),
    posOnly: Boolean(r.pos_only),
    approvals: Array.isArray(r.approvals) ? r.approvals : [],
  }));
}

/**
 * รายชื่อพนักงานที่เดินสถานะคิวครัวได้จริง — แยกจากคนขาย retail
 *
 * ร้านอาหารไม่ควรเอา dropdown คนขายมาใช้กับงานครัว เพราะคนที่มี `pos.sell`
 * ไม่ได้แปลว่ามี `order.ship` เสมอ และคนที่มี `order.ship` มักไม่ใช่คนยืนคิดเงิน
 */
export async function listPosKitchenOperators(tenantId: string): Promise<PosCashier[]> {
  const res = await query<any>(
    `SELECT u.id, u.name, u.email, u.is_licensed_pharmacist, u.pos_only,
            r.name AS role_name,
            (u.pos_pin_hash IS NOT NULL) AS has_pin
       FROM users u
       LEFT JOIN roles r ON r.id = u.role_id
      WHERE u.tenant_id = $1 AND u.is_platform_admin = FALSE
        AND (
          r.name = 'Administrator'
          OR EXISTS (
            SELECT 1 FROM bms_role_permissions rp
             WHERE rp.tenant_id = $1 AND rp.role_id = u.role_id AND rp.permission = 'order.ship'
          )
        )
      ORDER BY (u.pos_pin_hash IS NULL), u.name NULLS LAST, u.email`,
    [tenantId]
  );
  return res.rows.map((r: any) => ({
    id: r.id,
    name: r.name ?? null,
    email: r.email ?? null,
    role: r.role_name ?? null,
    isPharmacist: Boolean(r.is_licensed_pharmacist),
    hasPin: Boolean(r.has_pin),
    posOnly: Boolean(r.pos_only),
  }));
}

/** Staff selectable in the POS Receive tab; deliberately separate from sellers. */
export async function listPosPurchaseReceivers(tenantId: string): Promise<PosCashier[]> {
  const res = await query<any>(
    `SELECT u.id, u.name, u.email, u.is_licensed_pharmacist, u.pos_only,
            r.name AS role_name,
            (u.pos_pin_hash IS NOT NULL) AS has_pin
       FROM users u
       LEFT JOIN roles r ON r.id = u.role_id
      WHERE u.tenant_id = $1 AND u.is_platform_admin = FALSE
        AND (
          r.name = 'Administrator'
          OR EXISTS (
            SELECT 1 FROM bms_role_permissions rp
             WHERE rp.tenant_id = $1 AND rp.role_id = u.role_id AND rp.permission = 'purchase.receive'
          )
        )
      ORDER BY (u.pos_pin_hash IS NULL), u.name NULLS LAST, u.email`,
    [tenantId]
  );
  return res.rows.map((r: any) => ({
    id: r.id,
    name: r.name ?? null,
    email: r.email ?? null,
    role: r.role_name ?? null,
    isPharmacist: Boolean(r.is_licensed_pharmacist),
    hasPin: Boolean(r.has_pin),
    posOnly: Boolean(r.pos_only),
  }));
}

/**
 * ตั้งค่าบัญชีพนักงานหน้าร้าน (7.92)
 *
 * posOnly = TRUE ปิดทางเข้า /admin ให้บัญชีนั้นทันที (loginAdmin ปฏิเสธ
 * ตั้งแต่ก่อนตรวจสิทธิ์) — ใช้กับคนที่มีหน้าที่คิดเงินอย่างเดียว
 *
 * ห้ามตั้งกับตัวเอง และห้ามตั้งกับ Administrator — ทั้งสองกรณีคือการล็อก
 * คนออกจากหลังบ้านโดยที่อาจไม่มีใครเข้าไปแก้คืนได้
 */
export async function setCashierAccountMode(
  tenantId: string,
  userId: string,
  posOnly: boolean,
  actingUserId: string
): Promise<void> {
  if (posOnly && userId === actingUserId) {
    throw new Error("ตั้งบัญชีตัวเองเป็นเฉพาะหน้าร้านไม่ได้ — จะเข้าหลังบ้านไม่ได้อีก");
  }
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId, { editorId: actingUserId });
    await assertManageablePosAccountInTx(client, tenantId, userId, actingUserId);
    const target = await client.query<{ role_name: string | null; is_platform_admin: boolean }>(
      `SELECT r.name AS role_name, u.is_platform_admin FROM users u LEFT JOIN roles r ON r.id = u.role_id
        WHERE u.tenant_id = $1 AND u.id = $2 FOR UPDATE OF u`,
      [tenantId, userId]
    );
    if (!target.rowCount) throw new Error("ไม่พบพนักงานคนนี้ในร้าน");
    if (posOnly && (target.rows[0].role_name === "Administrator" || target.rows[0].is_platform_admin)) {
      throw new Error("ตั้งผู้ดูแลระบบเป็นบัญชีเฉพาะหน้าร้านไม่ได้");
    }
    await client.query(
      `UPDATE users SET pos_only = $3,
          admin_session_version = CASE WHEN pos_only IS DISTINCT FROM $3
            THEN admin_session_version + 1 ELSE admin_session_version END
        WHERE tenant_id = $1 AND id = $2`,
      [tenantId, userId, posOnly]
    );
    await client.query(
      `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
       VALUES ($1,$2,$3,$4,$5)`,
      [tenantId, actingUserId, posOnly ? "pos.staff.pos_only_on" : "pos.staff.pos_only_off", userId,
        JSON.stringify({ posOnly })]
    );
    await client.query("COMMIT");
  } catch (err) {
    try { await client.query("ROLLBACK"); } catch {}
    throw err;
  } finally {
    client.release();
  }
}

/** พนักงานทุกคนในร้าน (ไม่กรองสิทธิ์) — สำหรับหน้าจัดการฝั่งแอดมิน */
export async function listTenantStaff(tenantId: string): Promise<PosCashier[]> {
  const res = await query<any>(
    `SELECT u.id, u.name, u.email, u.is_licensed_pharmacist, u.pos_only,
            r.name AS role_name,
            (u.pos_pin_hash IS NOT NULL) AS has_pin
       FROM users u
       LEFT JOIN roles r ON r.id = u.role_id
      WHERE u.tenant_id = $1 AND u.is_platform_admin = FALSE
      ORDER BY r.name NULLS LAST, u.name NULLS LAST, u.email`,
    [tenantId]
  );
  return res.rows.map((r: any) => ({
    id: r.id,
    name: r.name ?? null,
    email: r.email ?? null,
    role: r.role_name ?? null,
    isPharmacist: Boolean(r.is_licensed_pharmacist),
    hasPin: Boolean(r.has_pin),
    posOnly: Boolean(r.pos_only),
  }));
}

// ---------------------------------------------------------------
// PIN พนักงานหน้าร้าน (7.90)
// ---------------------------------------------------------------

const PIN_MAX_FAILURES = 5;
const PIN_LOCK_MINUTES = 15;

export type PinVerifyResult =
  | { ok: true; userId: string; name: string | null; isPharmacist: boolean }
  | { ok: false; reason: "NO_PIN" | "WRONG_PIN" | "LOCKED"; lockedUntil?: string };

/**
 * ตั้ง/เปลี่ยน PIN — เรียกจากหลังบ้านเท่านั้น (permission pos.pin.manage)
 * PIN สั้นโดยธรรมชาติ จึงจำกัดจำนวนครั้งที่กดผิดแทนการบังคับความยาว
 */
export async function setCashierPin(
  tenantId: string, userId: string, pin: string, actingUserId?: string | null
): Promise<void> {
  const clean = String(pin ?? "").trim();
  if (!isPosPinValid(clean)) throw new Error("PIN ต้องเป็นตัวเลข 4–8 หลัก");
  const hash = await bcrypt.hash(clean, 10);
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId, { editorId: actingUserId ?? userId });
    if (actingUserId) await assertManageablePosAccountInTx(client, tenantId, userId, actingUserId);
    const res = await client.query(
      `UPDATE users
          SET pos_pin_hash = $3, pos_pin_set_at = now(),
              pos_pin_failures = 0, pos_pin_locked_until = NULL
        WHERE tenant_id = $1 AND id = $2`,
      [tenantId, userId, hash]
    );
    if (!res.rowCount) throw new Error("ไม่พบพนักงานคนนี้ในร้าน");
    if (actingUserId) {
      await client.query(
        `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
         VALUES ($1,$2,'pos.pin.set',$3,'{}'::jsonb)`,
        [tenantId, actingUserId, userId]
      );
    }
    await client.query("COMMIT");
  } catch (err) {
    try { await client.query("ROLLBACK"); } catch {}
    throw err;
  } finally {
    client.release();
  }
}

export async function clearCashierPin(
  tenantId: string, userId: string, actingUserId?: string | null
): Promise<void> {
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId, { editorId: actingUserId ?? userId });
    if (actingUserId) await assertManageablePosAccountInTx(client, tenantId, userId, actingUserId);
    const res = await client.query(
      `UPDATE users SET pos_pin_hash = NULL, pos_pin_set_at = NULL,
                        pos_pin_failures = 0, pos_pin_locked_until = NULL
        WHERE tenant_id = $1 AND id = $2`,
      [tenantId, userId]
    );
    if (!res.rowCount) throw new Error("ไม่พบพนักงานคนนี้ในร้าน");
    if (actingUserId) {
      await client.query(
        `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
         VALUES ($1,$2,'pos.pin.clear',$3,'{}'::jsonb)`,
        [tenantId, actingUserId, userId]
      );
    }
    await client.query("COMMIT");
  } catch (err) {
    try { await client.query("ROLLBACK"); } catch {}
    throw err;
  } finally {
    client.release();
  }
}

/**
 * ตรวจ PIN ที่จอขายส่งมา
 * นับครั้งที่ผิดแล้วล็อกชั่วคราว — PIN 4 หลักเดาได้ใน 10,000 ครั้ง
 * ถ้าไม่จำกัดจำนวนครั้ง การมี PIN แทบไม่ต่างจากไม่มี
 */
export async function verifyCashierPin(
  tenantId: string,
  userId: string,
  pin: string
): Promise<PinVerifyResult> {
  const res = await query<any>(
    `SELECT id, name, pos_pin_hash, pos_pin_failures, pos_pin_locked_until, is_licensed_pharmacist
       FROM users WHERE tenant_id = $1 AND id = $2`,
    [tenantId, userId]
  );
  const u = res.rows[0];
  if (!u || !u.pos_pin_hash) return { ok: false, reason: "NO_PIN" };

  if (u.pos_pin_locked_until && new Date(u.pos_pin_locked_until) > new Date()) {
    return { ok: false, reason: "LOCKED", lockedUntil: new Date(u.pos_pin_locked_until).toISOString() };
  }

  // ใช้ policy เดียวกับหน้าตั้งค่าและ client ทุกตัว แต่ยังนับ input ที่ผิดรูปแบบเป็น
  // ความพยายามที่ล้มเหลว เพื่อไม่ให้ข้ามกลไก lockout ด้วยการส่งค่าที่ไม่ใช่ PIN
  const suppliedPin = String(pin ?? "");
  const match = isPosPinValid(suppliedPin)
    ? await bcrypt.compare(suppliedPin, u.pos_pin_hash)
    : false;
  if (!match) {
    // เพิ่มจากค่าปัจจุบันในฐานข้อมูลโดยตรง ไม่คำนวณจาก snapshot ที่อ่านก่อน bcrypt
    // เพราะ bcrypt เปิดหน้าต่างให้คำขอพร้อมกันหลายตัวอ่าน failures=0 เหมือนกัน แล้ว
    // เขียน 1 ทับกันทั้งหมดจนเดา PIN แบบ parallel ได้โดยไม่เคยถูกล็อก
    const failed = await query<{ pos_pin_locked_until: Date | null }>(
      `UPDATE users
          SET pos_pin_failures = CASE
                WHEN pos_pin_locked_until > now() THEN pos_pin_failures
                WHEN pos_pin_failures + 1 >= $3 THEN 0
                ELSE pos_pin_failures + 1
              END,
              pos_pin_locked_until = CASE
                WHEN pos_pin_locked_until > now() THEN pos_pin_locked_until
                WHEN pos_pin_failures + 1 >= $3 THEN now() + ($4 || ' minutes')::interval
                ELSE pos_pin_locked_until
              END
        WHERE tenant_id = $1 AND id = $2
        RETURNING pos_pin_locked_until`,
      [tenantId, userId, PIN_MAX_FAILURES, String(PIN_LOCK_MINUTES)]
    );
    const lockedUntil = failed.rows[0]?.pos_pin_locked_until ?? null;
    return lockedUntil && lockedUntil > new Date()
      ? { ok: false, reason: "LOCKED", lockedUntil: lockedUntil.toISOString() }
      : { ok: false, reason: "WRONG_PIN" };
  }

  // ระหว่าง bcrypt อาจมีคำขอผิดอีกตัวล็อกบัญชีไปแล้ว ต้องไม่ให้ผลสำเร็จจาก snapshot
  // เก่าล้าง failure แล้วผ่าน lock ใหม่เงียบ ๆ
  const cleared = await query(
    `UPDATE users SET pos_pin_failures = 0
      WHERE tenant_id = $1 AND id = $2
        AND (pos_pin_locked_until IS NULL OR pos_pin_locked_until <= now())`,
    [tenantId, userId]
  );
  if (!cleared.rowCount) {
    const locked = await query<{ pos_pin_locked_until: Date | null }>(
      `SELECT pos_pin_locked_until FROM users WHERE tenant_id = $1 AND id = $2`,
      [tenantId, userId]
    );
    const lockedUntil = locked.rows[0]?.pos_pin_locked_until;
    return { ok: false, reason: "LOCKED", lockedUntil: lockedUntil?.toISOString() };
  }
  return { ok: true, userId: u.id, name: u.name ?? null, isPharmacist: Boolean(u.is_licensed_pharmacist) };
}

export async function cashierHasPermission(
  tenantId: string,
  userId: string,
  permission: string
): Promise<boolean> {
  const res = await query<{ name: string | null; has_permission: boolean }>(
    `SELECT r.name,
            CASE
              WHEN r.name = 'Administrator' THEN TRUE
              ELSE EXISTS (
                SELECT 1
                  FROM bms_role_permissions rp
                 WHERE rp.tenant_id = $1
                   AND rp.role_id = u.role_id
                   AND rp.permission = $3
              )
            END AS has_permission
       FROM users u
       LEFT JOIN roles r ON r.id = u.role_id
      WHERE u.tenant_id = $1 AND u.id = $2
      LIMIT 1`,
    [tenantId, userId, permission]
  );
  if (!res.rows[0]?.has_permission) return false;
  const modules = BUSINESS_MODULE_PERMISSION_REQUIREMENTS[permission];
  return !modules?.length || isBusinessModuleAccessAllowed(tenantId, modules);
}

/** Optional staff branch restriction, in addition to device and role authorization. */
export async function cashierCanAccessLocation(tenantId: string, userId: string, locationId: string) {
  const result = await query<{ allowed: boolean }>(
    `SELECT NOT EXISTS (
       SELECT 1 FROM bms_user_allowed_locations WHERE tenant_id = $1 AND user_id = $2
     ) OR EXISTS (
       SELECT 1 FROM bms_user_allowed_locations
        WHERE tenant_id = $1 AND user_id = $2 AND location_id = $3
     ) AS allowed`,
    [tenantId, userId, locationId]
  );
  return result.rows[0]?.allowed === true;
}

async function cashierHasPermissionInTx(
  client: PoolClient,
  tenantId: string,
  userId: string,
  permission: string
): Promise<boolean> {
  const res = await client.query<{ has_permission: boolean }>(
    `SELECT CASE
              WHEN r.name = 'Administrator' THEN TRUE
              ELSE EXISTS (
                SELECT 1
                  FROM bms_role_permissions rp
                 WHERE rp.tenant_id = $1
                   AND rp.role_id = u.role_id
                   AND rp.permission = $3
              )
            END AS has_permission
       FROM users u
       LEFT JOIN roles r ON r.id = u.role_id
      WHERE u.tenant_id = $1 AND u.id = $2
      LIMIT 1`,
    [tenantId, userId, permission]
  );
  if (!res.rows[0]?.has_permission) return false;
  const modules = BUSINESS_MODULE_PERMISSION_REQUIREMENTS[permission];
  return !modules?.length || isBusinessModuleAccessAllowedInTx(client, tenantId, modules);
}

// ---------------------------------------------------------------
// กะ / ลิ้นชักเงินสด
// ---------------------------------------------------------------

export type PosShift = {
  id: string;
  locationId: string;
  deviceId: string;
  status: "OPEN" | "CLOSED";
  openedBy: string;
  openedAt: string;
  openingFloat: number;
  pharmacistUserId: string | null;
  closedAt: string | null;
  expectedCash: number | null;
  countedCash: number | null;
  cashVariance: number | null;
};

function toISO(v: unknown): string {
  return v instanceof Date ? v.toISOString() : String(v);
}

function mapShift(r: any): PosShift {
  return {
    id: r.id,
    locationId: r.location_id,
    deviceId: r.device_id,
    status: r.status,
    openedBy: r.opened_by,
    openedAt: toISO(r.opened_at),
    openingFloat: Number(r.opening_float),
    pharmacistUserId: r.pharmacist_user_id ?? null,
    closedAt: r.closed_at ? toISO(r.closed_at) : null,
    expectedCash: r.expected_cash == null ? null : Number(r.expected_cash),
    countedCash: r.counted_cash == null ? null : Number(r.counted_cash),
    cashVariance: r.cash_variance == null ? null : Number(r.cash_variance),
  };
}

export type OpenShiftResult =
  | { status: "OPENED"; shift: PosShift }
  | { status: "ALREADY_OPEN"; shift: PosShift }
  | { status: "DEVICE_NOT_FOUND" }
  | { status: "PHARMACIST_NOT_LICENSED" }
  | { status: "INVALID_FLOAT"; reason: string }
  | { status: "SHOP_SUSPENDED"; reason: string }
  | { status: "POLICY_NOT_READY"; reason: string };

/**
 * เปิดกะ = เปิดลิ้นชัก ไม่ใช่ "เข้าเวรของคนนี้" — พนักงานหลายคนขายในกะเดียวได้
 * ร้านยา: บล็อกไว้จนกว่าเภสัชกรจะรีวิว policy สินค้าครบทุกตัว (ตัวเลือก ก)
 * ไม่งั้นจะไปเจอ PHARMACY_POLICY_UNKNOWN ตอนมีลูกค้ายืนรออยู่หน้าเคาน์เตอร์
 */
export async function openPosShift(input: {
  tenantId: string;
  deviceId: string;
  openedBy: string;
  openingFloat?: number;
  pharmacistUserId?: string | null;
}): Promise<OpenShiftResult> {
  const { tenantId, deviceId } = input;
  const openingFloat = Number(input.openingFloat ?? 0);
  if (!Number.isFinite(openingFloat) || openingFloat < 0) {
    return { status: "INVALID_FLOAT", reason: "เงินตั้งต้นต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป" };
  }

  const device = await query<{ location_id: string }>(
    `SELECT location_id FROM bms_pos_devices WHERE tenant_id = $1 AND id = $2 AND active`,
    [tenantId, deviceId]
  );
  if (!device.rowCount) return { status: "DEVICE_NOT_FOUND" };

  const existing = await query(
    `SELECT * FROM bms_pos_shifts WHERE tenant_id = $1 AND device_id = $2 AND status = 'OPEN'`,
    [tenantId, deviceId]
  );
  if (existing.rowCount) return { status: "ALREADY_OPEN", shift: mapShift(existing.rows[0]) };

  // A suspended shop finishes the shift it has (bills, refunds, counting the drawer) and opens no other.
  // Retail Local runs on the shop's own server, where nothing may stop the register.
  if (!isRetailLocalDeployment() && !(await isActiveTenantId(tenantId))) {
    return { status: "SHOP_SUSPENDED", reason: "ร้านนี้ถูกระงับการใช้งาน จึงเปิดกะใหม่ไม่ได้ กรุณาติดต่อผู้ดูแลระบบ" };
  }

  // ใบอนุญาตเป็นข้อเท็จจริงของคน ไม่ใช่ permission — เช็คแบบเดียวกับ approveAssessment()
  if (input.pharmacistUserId) {
    const licensed = await query<{ ok: boolean }>(
      `SELECT public.bms_is_licensed_pharmacist($1, $2) AS ok`,
      [tenantId, input.pharmacistUserId]
    );
    if (licensed.rows[0]?.ok !== true) return { status: "PHARMACIST_NOT_LICENSED" };
  }

  try {
    await assertPharmacyPolicyReadyToOpenShift(tenantId);
  } catch (e: any) {
    return { status: "POLICY_NOT_READY", reason: String(e?.message ?? e) };
  }

  // การรับเงินทอนตั้งต้นเข้าลิ้นชักเป็นเหตุการณ์เงิน เท่ากับตอนปิดกะ — ต้องมี audit
  // คู่กับ pos.shift.close ไม่งั้นตอนไล่ยอดจะเห็นแค่ปลายทางว่าปิดกะด้วยเงินเท่าไร
  // แต่ไม่เห็นว่าใครเป็นคนบอกว่าเริ่มด้วยเท่าไร
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId, { editorId: input.openedBy });
    await lockKioskShiftReadinessInTx(client, tenantId, device.rows[0].location_id);
    // Opening service is one of the two reset signals for "sold out today". Keep it in
    // the shift transaction so a failed shift-open never silently reopens the menu.
    const reopenedMenuCount = await resetMenuAvailabilityForLocationInTx(
      client, tenantId, device.rows[0].location_id
    );
    const res = await client.query(
      `INSERT INTO bms_pos_shifts (tenant_id, location_id, device_id, opened_by, opening_float, pharmacist_user_id)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [tenantId, device.rows[0].location_id, deviceId, input.openedBy,
        openingFloat, input.pharmacistUserId ?? null]
    );
    await insertAuditInTx(client, {
      tenantId, actor: input.openedBy, actorKind: "STAFF", actorUserId: input.openedBy,
      action: "pos.shift.open", target: res.rows[0].id, targetKind: "POS_SHIFT",
      source: "POS_SERVICE", eventKey: `pos.shift.open:${res.rows[0].id}`,
      meta: {
        deviceId,
        locationId: device.rows[0].location_id,
        openingFloat,
        pharmacistUserId: input.pharmacistUserId ?? null,
        reopenedMenuCount,
      },
    });
    await client.query("COMMIT");
    return { status: "OPENED", shift: mapShift(res.rows[0]) };
  } catch (err: any) {
    try { await client.query("ROLLBACK"); } catch {}
    // Two presses at once: the other request opened this register first.
    if (err?.code === "23505" && err?.constraint === "uq_bms_pos_shifts_open_per_device") {
      const shift = await getOpenPosShift(tenantId, deviceId);
      if (shift) return { status: "ALREADY_OPEN", shift };
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function getOpenPosShift(tenantId: string, deviceId: string): Promise<PosShift | null> {
  const res = await query(
    `SELECT * FROM bms_pos_shifts WHERE tenant_id = $1 AND device_id = $2 AND status = 'OPEN'`,
    [tenantId, deviceId]
  );
  return res.rowCount ? mapShift(res.rows[0]) : null;
}

export type PosShiftHistoryItem = {
  id: string;
  status: "OPEN" | "CLOSED";
  openedAt: string;
  closedAt: string | null;
  openedByName: string | null;
  closedByName: string | null;
  expectedCash: number | null;
  countedCash: number | null;
  cashVariance: number | null;
};

/** รายการกะย้อนหลังของเครื่องเดียวกัน — ใช้เลือกพิมพ์/ดาวน์โหลด Z report */
export async function listPosShiftHistory(
  tenantId: string,
  deviceId: string,
  limit = 12
): Promise<PosShiftHistoryItem[]> {
  const res = await query<any>(
    `SELECT s.id, s.status, s.opened_at, s.closed_at,
            s.expected_cash, s.counted_cash, s.cash_variance,
            COALESCE(uo.name, uo.email) AS opened_by_name,
            COALESCE(uc.name, uc.email) AS closed_by_name
       FROM bms_pos_shifts s
       LEFT JOIN users uo ON uo.id = s.opened_by AND uo.tenant_id = s.tenant_id
       LEFT JOIN users uc ON uc.id = s.closed_by AND uc.tenant_id = s.tenant_id
      WHERE s.tenant_id = $1 AND s.device_id = $2
      ORDER BY s.opened_at DESC, s.id DESC
      LIMIT $3`,
    [tenantId, deviceId, Math.min(Math.max(limit, 1), 30)]
  );
  return res.rows.map((row: any) => ({
    id: row.id,
    status: row.status,
    openedAt: toISO(row.opened_at),
    closedAt: row.closed_at ? toISO(row.closed_at) : null,
    openedByName: row.opened_by_name ?? null,
    closedByName: row.closed_by_name ?? null,
    expectedCash: row.expected_cash == null ? null : Number(row.expected_cash),
    countedCash: row.counted_cash == null ? null : Number(row.counted_cash),
    cashVariance: row.cash_variance == null ? null : Number(row.cash_variance),
  }));
}

export type PosShiftOverviewFilters = {
  openedFrom?: string | null;
  openedTo?: string | null;
  locationId?: string | null;
  deviceId?: string | null;
  status?: "OPEN" | "CLOSED" | "ALL" | null;
  personId?: string | null;
  signal?: "VARIANCE" | "STALE_OPEN" | "PENDING_REFUND" | "OPEN_EXPENSE" | "RETURN" | "VOID" | "NO_SALE" | "ALL" | null;
  limit?: number | null;
  offset?: number | null;
  /**
   * Server-resolved branch scope of the caller (`allowedLocationIdsForUser`). `null`/omitted =
   * every branch; an array limits rows, totals and filter options to those branches.
   */
  allowedLocationIds?: string[] | null;
};

export type PosShiftOverviewRow = {
  id: string;
  status: "OPEN" | "CLOSED";
  openedAt: string;
  closedAt: string | null;
  durationMinutes: number;
  locationId: string;
  locationName: string | null;
  deviceId: string;
  deviceCode: string;
  deviceName: string | null;
  openedByName: string | null;
  closedByName: string | null;
  pharmacistName: string | null;
  cashierNames: string[];
  cashierCount: number;
  billCount: number;
  salesTotal: number;
  discountTotal: number;
  voidCount: number;
  voidTotal: number;
  returnCount: number;
  returnTotal: number;
  cashIn: number;
  cashOut: number;
  cashRefunds: number;
  openExpenseCount: number;
  openExpenseAmount: number;
  noSaleCount: number;
  pendingRefundCount: number;
  pendingRefundAmount: number;
  expectedCash: number | null;
  expectedCashHidden: boolean;
  countedCash: number | null;
  cashVariance: number | null;
  isStaleOpen: boolean;
};

export type PosShiftOverviewSummary = {
  totalShifts: number;
  openShifts: number;
  closedShifts: number;
  staleOpenShifts: number;
  salesTotal: number;
  returnTotal: number;
  voidTotal: number;
  cashVarianceTotal: number;
  shortageTotal: number;
  overageTotal: number;
  pendingRefundCount: number;
  pendingRefundAmount: number;
  openExpenseCount: number;
  openExpenseAmount: number;
  noSaleCount: number;
};

export type PosShiftOverview = {
  rows: PosShiftOverviewRow[];
  summary: PosShiftOverviewSummary;
  total: number;
  limit: number;
  offset: number;
  filters: {
    locations: Array<{ id: string; name: string; branchCode: string | null }>;
    devices: Array<{ id: string; locationId: string; code: string; name: string | null }>;
    people: Array<{ id: string; label: string }>;
  };
};

function clampPosShiftLimit(value: number | null | undefined) {
  if (!Number.isFinite(Number(value))) return 30;
  return Math.min(Math.max(Math.trunc(Number(value)), 1), 100);
}

function clampPosShiftOffset(value: number | null | undefined) {
  if (!Number.isFinite(Number(value))) return 0;
  return Math.max(Math.trunc(Number(value)), 0);
}

export function isPosShiftOverviewDate(value: string | null | undefined): value is string {
  if (typeof value !== "string") return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year
    && parsed.getUTCMonth() === month - 1
    && parsed.getUTCDate() === day;
}

function buildPosShiftOverviewWhere(filters: PosShiftOverviewFilters) {
  const params: unknown[] = [];
  const where = ["s.tenant_id = $1"];
  params.push("");
  if (isPosShiftOverviewDate(filters.openedFrom)) {
    params.push(filters.openedFrom);
    where.push(`s.opened_at >= ($${params.length}::date::timestamp AT TIME ZONE 'Asia/Bangkok')`);
  }
  if (isPosShiftOverviewDate(filters.openedTo)) {
    params.push(filters.openedTo);
    where.push(`s.opened_at < (($${params.length}::date + 1)::timestamp AT TIME ZONE 'Asia/Bangkok')`);
  }
  if (typeof filters.locationId === "string" && filters.locationId) {
    params.push(filters.locationId);
    where.push(`s.location_id = $${params.length}::uuid`);
  }
  if (Array.isArray(filters.allowedLocationIds)) {
    params.push(filters.allowedLocationIds);
    where.push(`s.location_id = ANY($${params.length}::uuid[])`);
  }
  if (typeof filters.deviceId === "string" && filters.deviceId) {
    params.push(filters.deviceId);
    where.push(`s.device_id = $${params.length}::uuid`);
  }
  if (filters.status === "OPEN" || filters.status === "CLOSED") {
    params.push(filters.status);
    where.push(`s.status = $${params.length}`);
  }
  if (typeof filters.personId === "string" && filters.personId) {
    params.push(filters.personId);
    const personParam = `$${params.length}::uuid`;
    where.push(`(
      s.opened_by = ${personParam}
      OR s.closed_by = ${personParam}
      OR s.pharmacist_user_id = ${personParam}
      OR EXISTS (
        SELECT 1 FROM bms_orders po
         WHERE po.tenant_id = s.tenant_id
           AND po.pos_shift_id = s.id
           AND po.cashier_user_id = ${personParam}
      )
      OR EXISTS (
        SELECT 1
          FROM bms_pos_returns prp
          JOIN bms_orders pro ON pro.id = prp.order_id AND pro.tenant_id = prp.tenant_id
         WHERE prp.tenant_id = s.tenant_id
           AND COALESCE(prp.shift_id, pro.pos_shift_id) = s.id
           AND (prp.returned_by = ${personParam} OR prp.approved_by = ${personParam})
      )
      OR EXISTS (
        SELECT 1 FROM bms_pos_cash_movements m
         WHERE m.tenant_id = s.tenant_id
           AND m.shift_id = s.id
           AND (m.actor_user_id = ${personParam} OR m.approved_by = ${personParam})
      )
      OR EXISTS (
        SELECT 1 FROM bms_pos_refund_allocations a
         WHERE a.tenant_id = s.tenant_id
           AND a.completed_shift_id = s.id
           AND a.completed_by = ${personParam}
      )
      OR EXISTS (
        SELECT 1 FROM bms_pos_expenses e
         WHERE e.tenant_id = s.tenant_id
           AND e.shift_id = s.id
           AND ${personParam} IN (e.actor_user_id, e.approved_by, e.settled_by, e.settlement_approved_by)
      )
      OR EXISTS (
        SELECT 1 FROM bms_pos_no_sales n
         WHERE n.tenant_id = s.tenant_id
           AND n.shift_id = s.id
           AND n.actor_user_id = ${personParam}
      )
    )`);
  }
  switch (filters.signal) {
    case "VARIANCE":
      where.push(`s.status = 'CLOSED' AND COALESCE(s.cash_variance, 0) <> 0`);
      break;
    case "STALE_OPEN":
      where.push(`s.status = 'OPEN' AND s.opened_at < now() - interval '18 hours'`);
      break;
    case "PENDING_REFUND":
      where.push(`EXISTS (
        SELECT 1
          FROM bms_pos_refund_allocations a
          JOIN bms_pos_returns pr ON pr.id = a.pos_return_id AND pr.tenant_id = a.tenant_id
          JOIN bms_orders o ON o.id = pr.order_id AND o.tenant_id = pr.tenant_id
         WHERE a.tenant_id = s.tenant_id
           AND COALESCE(pr.shift_id, o.pos_shift_id) = s.id
           AND a.status = 'PENDING'
      )`);
      break;
    case "OPEN_EXPENSE":
      where.push(`EXISTS (
        SELECT 1 FROM bms_pos_expenses e
         WHERE e.tenant_id = s.tenant_id AND e.shift_id = s.id AND e.status = 'OPEN'
      )`);
      break;
    case "RETURN":
      where.push(`EXISTS (
        SELECT 1
          FROM bms_pos_returns pr
          JOIN bms_orders o ON o.id = pr.order_id AND o.tenant_id = pr.tenant_id
         WHERE pr.tenant_id = s.tenant_id
           AND COALESCE(pr.shift_id, o.pos_shift_id) = s.id
           AND pr.is_void = FALSE
      )`);
      break;
    case "VOID":
      where.push(`EXISTS (
        SELECT 1 FROM bms_orders o
         WHERE o.tenant_id = s.tenant_id AND o.pos_shift_id = s.id AND o.voided_at IS NOT NULL
      )`);
      break;
    case "NO_SALE":
      where.push(`EXISTS (
        SELECT 1 FROM bms_pos_no_sales n
         WHERE n.tenant_id = s.tenant_id AND n.shift_id = s.id
      )`);
      break;
  }
  return { whereSql: where.join("\n        AND "), params };
}

function posShiftOverviewBaseSql(whereSql: string) {
  return `
    WITH filtered AS (
      SELECT s.*
        FROM bms_pos_shifts s
       WHERE ${whereSql}
    ),
    rows_with_metrics AS (
      SELECT f.id, f.status, f.opened_at, f.closed_at, f.opening_float,
             f.expected_cash, f.counted_cash, f.cash_variance,
             f.location_id, f.device_id,
             l.name AS location_name, l.branch_code,
             d.code AS device_code, d.name AS device_name,
             COALESCE(uo.name, uo.email) AS opened_by_name,
             COALESCE(uc.name, uc.email) AS closed_by_name,
             COALESCE(up.name, up.email) AS pharmacist_name,
             COALESCE(o.bill_count, 0) AS bill_count,
             COALESCE(o.sales_total, 0) AS sales_total,
             COALESCE(o.discount_total, 0) AS discount_total,
             COALESCE(o.void_count, 0) AS void_count,
             COALESCE(o.void_total, 0) AS void_total,
             COALESCE(o.cash_sales, 0) AS cash_sales,
             COALESCE(r.return_count, 0) AS return_count,
             COALESCE(r.return_total, 0) AS return_total,
             COALESCE(r.cash_refunds, 0) AS cash_refunds,
             COALESCE(r.pending_refund_count, 0) AS pending_refund_count,
             COALESCE(r.pending_refund_amount, 0) AS pending_refund_amount,
             COALESCE(m.cash_in, 0) AS cash_in,
             COALESCE(m.cash_out, 0) AS cash_out,
             COALESCE(e.open_expense_count, 0) AS open_expense_count,
             COALESCE(e.open_expense_amount, 0) AS open_expense_amount,
             COALESCE(n.no_sale_count, 0) AS no_sale_count,
             COALESCE(c.cashier_names, ARRAY[]::text[]) AS cashier_names,
             COALESCE(c.cashier_count, 0) AS cashier_count
        FROM filtered f
        JOIN bms_pos_devices d ON d.id = f.device_id AND d.tenant_id = f.tenant_id
        LEFT JOIN bms_locations l ON l.id = f.location_id AND l.tenant_id = f.tenant_id
        LEFT JOIN users uo ON uo.id = f.opened_by AND uo.tenant_id = f.tenant_id
        LEFT JOIN users uc ON uc.id = f.closed_by AND uc.tenant_id = f.tenant_id
        LEFT JOIN users up ON up.id = f.pharmacist_user_id AND up.tenant_id = f.tenant_id
        LEFT JOIN LATERAL (
          SELECT COUNT(*) FILTER (WHERE o.voided_at IS NULL)::int AS bill_count,
                 COALESCE(SUM(o.total_amount) FILTER (WHERE o.voided_at IS NULL), 0) AS sales_total,
                 COALESCE(SUM(o.discount_amount) FILTER (WHERE o.voided_at IS NULL), 0) AS discount_total,
                 COUNT(*) FILTER (WHERE o.voided_at IS NOT NULL)::int AS void_count,
                 COALESCE(SUM(o.total_amount) FILTER (WHERE o.voided_at IS NOT NULL), 0) AS void_total,
                 COALESCE((
                   SELECT SUM(pay.amount)
                     FROM bms_payments pay
                     JOIN bms_orders po ON po.id = pay.order_id AND po.tenant_id = pay.tenant_id
                    WHERE pay.tenant_id = f.tenant_id
                      AND COALESCE(pay.received_shift_id, po.pos_shift_id) = f.id
                      AND po.voided_at IS NULL
                      AND pay.method = 'CASH'
                      AND pay.status IN ('CONFIRMED','REFUNDED')
                 ), 0) AS cash_sales
            FROM bms_orders o
           WHERE o.tenant_id = f.tenant_id
             AND o.pos_shift_id = f.id
             AND o.status IN ('COMPLETED','RETURNED')
        ) o ON TRUE
        LEFT JOIN LATERAL (
          SELECT
            (
              SELECT COUNT(*)::int
                FROM bms_pos_returns pr
                JOIN bms_orders ro ON ro.id = pr.order_id AND ro.tenant_id = pr.tenant_id
               WHERE pr.tenant_id = f.tenant_id
                 AND COALESCE(pr.shift_id, ro.pos_shift_id) = f.id
                 AND pr.is_void = FALSE
            ) AS return_count,
            (
              SELECT COALESCE(SUM(pr.refund_amount), 0)
                FROM bms_pos_returns pr
                JOIN bms_orders ro ON ro.id = pr.order_id AND ro.tenant_id = pr.tenant_id
               WHERE pr.tenant_id = f.tenant_id
                 AND COALESCE(pr.shift_id, ro.pos_shift_id) = f.id
                 AND pr.is_void = FALSE
            ) AS return_total,
            (
              SELECT COALESCE(SUM(a.amount), 0)
                FROM bms_pos_refund_allocations a
                JOIN bms_pos_returns pr ON pr.id = a.pos_return_id AND pr.tenant_id = a.tenant_id
                JOIN bms_orders ro ON ro.id = pr.order_id AND ro.tenant_id = pr.tenant_id
               WHERE a.tenant_id = f.tenant_id
                 AND COALESCE(a.completed_shift_id, pr.shift_id, ro.pos_shift_id) = f.id
                 AND a.method = 'CASH'
                 AND a.status = 'COMPLETED'
                 AND pr.is_void = FALSE
            ) AS cash_refunds,
            (
              SELECT COUNT(*)::int
                FROM bms_pos_refund_allocations a
                JOIN bms_pos_returns pr ON pr.id = a.pos_return_id AND pr.tenant_id = a.tenant_id
                JOIN bms_orders ro ON ro.id = pr.order_id AND ro.tenant_id = pr.tenant_id
               WHERE a.tenant_id = f.tenant_id
                 AND COALESCE(pr.shift_id, ro.pos_shift_id) = f.id
                 AND a.status = 'PENDING'
            ) AS pending_refund_count,
            (
              SELECT COALESCE(SUM(a.amount), 0)
                FROM bms_pos_refund_allocations a
                JOIN bms_pos_returns pr ON pr.id = a.pos_return_id AND pr.tenant_id = a.tenant_id
                JOIN bms_orders ro ON ro.id = pr.order_id AND ro.tenant_id = pr.tenant_id
               WHERE a.tenant_id = f.tenant_id
                 AND COALESCE(pr.shift_id, ro.pos_shift_id) = f.id
                 AND a.status = 'PENDING'
            ) AS pending_refund_amount
        ) r ON TRUE
        LEFT JOIN LATERAL (
          SELECT COALESCE(SUM(amount) FILTER (WHERE direction = 'IN'), 0) AS cash_in,
                 COALESCE(SUM(amount) FILTER (WHERE direction = 'OUT'), 0) AS cash_out
            FROM bms_pos_cash_movements
           WHERE tenant_id = f.tenant_id AND shift_id = f.id
        ) m ON TRUE
        LEFT JOIN LATERAL (
          SELECT COUNT(*) FILTER (WHERE status = 'OPEN')::int AS open_expense_count,
                 COALESCE(SUM(advanced_amount) FILTER (WHERE status = 'OPEN'), 0) AS open_expense_amount
            FROM bms_pos_expenses
           WHERE tenant_id = f.tenant_id AND shift_id = f.id
        ) e ON TRUE
        LEFT JOIN LATERAL (
          SELECT COUNT(*)::int AS no_sale_count
            FROM bms_pos_no_sales
           WHERE tenant_id = f.tenant_id AND shift_id = f.id
        ) n ON TRUE
        LEFT JOIN LATERAL (
          SELECT ARRAY_AGG(label ORDER BY amount DESC, label) AS cashier_names,
                 COUNT(*)::int AS cashier_count
            FROM (
              SELECT COALESCE(u.name, u.email, 'ไม่ทราบ') AS label,
                     COALESCE(SUM(co.total_amount), 0) AS amount
                FROM bms_orders co
                LEFT JOIN users u ON u.id = co.cashier_user_id AND u.tenant_id = co.tenant_id
               WHERE co.tenant_id = f.tenant_id
                 AND co.pos_shift_id = f.id
                 AND co.voided_at IS NULL
                 AND co.status IN ('COMPLETED','RETURNED')
               GROUP BY 1
            ) cashiers
        ) c ON TRUE
    )`;
}

export async function listPosShiftOverview(
  tenantId: string,
  filters: PosShiftOverviewFilters = {}
): Promise<PosShiftOverview> {
  const limit = clampPosShiftLimit(filters.limit);
  const offset = clampPosShiftOffset(filters.offset);
  const where = buildPosShiftOverviewWhere(filters);
  where.params[0] = tenantId;
  const baseSql = posShiftOverviewBaseSql(where.whereSql);
  const vat = await getVatSettings(tenantId);
  // Filter options follow the same branch scope as the rows (null = every branch).
  const scope = Array.isArray(filters.allowedLocationIds) ? filters.allowedLocationIds : null;

  const [rows, summary, options] = await Promise.all([
    query<any>(
      `${baseSql}
       SELECT *, COUNT(*) OVER()::int AS total_count
         FROM rows_with_metrics
        ORDER BY opened_at DESC, id DESC
        LIMIT $${where.params.length + 1} OFFSET $${where.params.length + 2}`,
      [...where.params, limit, offset]
    ),
    query<any>(
      `${baseSql}
       SELECT COUNT(*)::int AS total_shifts,
              COUNT(*) FILTER (WHERE status = 'OPEN')::int AS open_shifts,
              COUNT(*) FILTER (WHERE status = 'CLOSED')::int AS closed_shifts,
              COUNT(*) FILTER (WHERE status = 'OPEN' AND opened_at < now() - interval '18 hours')::int AS stale_open_shifts,
              COALESCE(SUM(sales_total), 0) AS sales_total,
              COALESCE(SUM(return_total), 0) AS return_total,
              COALESCE(SUM(void_total), 0) AS void_total,
              COALESCE(SUM(cash_variance) FILTER (WHERE status = 'CLOSED'), 0) AS cash_variance_total,
              COALESCE(SUM(ABS(cash_variance)) FILTER (WHERE status = 'CLOSED' AND cash_variance < 0), 0) AS shortage_total,
              COALESCE(SUM(cash_variance) FILTER (WHERE status = 'CLOSED' AND cash_variance > 0), 0) AS overage_total,
              COALESCE(SUM(pending_refund_count), 0)::int AS pending_refund_count,
              COALESCE(SUM(pending_refund_amount), 0) AS pending_refund_amount,
              COALESCE(SUM(open_expense_count), 0)::int AS open_expense_count,
              COALESCE(SUM(open_expense_amount), 0) AS open_expense_amount,
              COALESCE(SUM(no_sale_count), 0)::int AS no_sale_count
         FROM rows_with_metrics`,
      where.params
    ),
    Promise.all([
      query<any>(
        `SELECT id, name, branch_code FROM bms_locations
          WHERE tenant_id = $1 AND ($2::uuid[] IS NULL OR id = ANY($2::uuid[]))
          ORDER BY is_head_office DESC, name`,
        [tenantId, scope]
      ),
      query<any>(
        `SELECT id, location_id, code, name FROM bms_pos_devices
          WHERE tenant_id = $1 AND ($2::uuid[] IS NULL OR location_id = ANY($2::uuid[]))
          ORDER BY code`,
        [tenantId, scope]
      ),
      query<any>(
        `SELECT DISTINCT u.id, COALESCE(u.name, u.email) AS label
           FROM users u
          WHERE u.tenant_id = $1
            AND ($2::uuid[] IS NULL OR EXISTS (
              SELECT 1 FROM bms_pos_shifts ss
               WHERE ss.tenant_id = u.tenant_id
                 AND ss.location_id = ANY($2::uuid[])
                 AND (ss.opened_by = u.id OR ss.closed_by = u.id OR ss.pharmacist_user_id = u.id
                      OR EXISTS (SELECT 1 FROM bms_orders so
                                  WHERE so.tenant_id = ss.tenant_id AND so.pos_shift_id = ss.id
                                    AND so.cashier_user_id = u.id))
            ))
            AND EXISTS (
              SELECT 1 FROM bms_pos_shifts s
               WHERE s.tenant_id = u.tenant_id
                 AND (s.opened_by = u.id OR s.closed_by = u.id OR s.pharmacist_user_id = u.id)
              UNION ALL
              SELECT 1 FROM bms_orders o
               WHERE o.tenant_id = u.tenant_id AND o.cashier_user_id = u.id
              UNION ALL
              SELECT 1 FROM bms_pos_returns pr
               WHERE pr.tenant_id = u.tenant_id
                 AND (pr.returned_by = u.id OR pr.approved_by = u.id)
              UNION ALL
              SELECT 1 FROM bms_pos_cash_movements m
               WHERE m.tenant_id = u.tenant_id
                 AND (m.actor_user_id = u.id OR m.approved_by = u.id)
              UNION ALL
              SELECT 1 FROM bms_pos_refund_allocations a
               WHERE a.tenant_id = u.tenant_id AND a.completed_by = u.id
              UNION ALL
              SELECT 1 FROM bms_pos_expenses e
               WHERE e.tenant_id = u.tenant_id
                 AND u.id IN (e.actor_user_id, e.approved_by, e.settled_by, e.settlement_approved_by)
              UNION ALL
              SELECT 1 FROM bms_pos_no_sales n
               WHERE n.tenant_id = u.tenant_id AND n.actor_user_id = u.id
            )
          ORDER BY label`,
        [tenantId, scope]
      ),
    ]),
  ]);

  const hidden = (row: any) => row.status === "OPEN" && vat.blindClose;
  const expected = (row: any) => {
    if (hidden(row)) return null;
    if (row.expected_cash != null) return Number(row.expected_cash);
    // ห้ามคิดเลขเอง — ใช้ตัวเดียวกับที่จอเตือนตอนถอนเงินและตอนปิดกะใช้ (drawerExpectedFrom)
    return drawerExpectedFrom(Number(row.opening_float), {
      cashSales: Number(row.cash_sales),
      cashRefunds: Number(row.cash_refunds),
      cashIn: Number(row.cash_in),
      cashOut: Number(row.cash_out),
    });
  };
  const total = Number(rows.rows[0]?.total_count ?? summary.rows[0]?.total_shifts ?? 0);
  const s = summary.rows[0] ?? {};
  return {
    rows: rows.rows.map((row: any) => ({
      id: row.id,
      status: row.status,
      openedAt: toISO(row.opened_at),
      closedAt: row.closed_at ? toISO(row.closed_at) : null,
      durationMinutes: Math.max(0, Math.round((new Date(row.closed_at ?? Date.now()).getTime() - new Date(row.opened_at).getTime()) / 60000)),
      locationId: row.location_id,
      locationName: row.location_name ?? null,
      deviceId: row.device_id,
      deviceCode: row.device_code,
      deviceName: row.device_name ?? null,
      openedByName: row.opened_by_name ?? null,
      closedByName: row.closed_by_name ?? null,
      pharmacistName: row.pharmacist_name ?? null,
      cashierNames: Array.isArray(row.cashier_names) ? row.cashier_names.filter(Boolean) : [],
      cashierCount: Number(row.cashier_count ?? 0),
      billCount: Number(row.bill_count ?? 0),
      salesTotal: Number(row.sales_total ?? 0),
      discountTotal: Number(row.discount_total ?? 0),
      voidCount: Number(row.void_count ?? 0),
      voidTotal: Number(row.void_total ?? 0),
      returnCount: Number(row.return_count ?? 0),
      returnTotal: Number(row.return_total ?? 0),
      cashIn: Number(row.cash_in ?? 0),
      cashOut: Number(row.cash_out ?? 0),
      cashRefunds: Number(row.cash_refunds ?? 0),
      openExpenseCount: Number(row.open_expense_count ?? 0),
      openExpenseAmount: Number(row.open_expense_amount ?? 0),
      noSaleCount: Number(row.no_sale_count ?? 0),
      pendingRefundCount: Number(row.pending_refund_count ?? 0),
      pendingRefundAmount: Number(row.pending_refund_amount ?? 0),
      expectedCash: expected(row),
      expectedCashHidden: hidden(row),
      countedCash: row.counted_cash == null ? null : Number(row.counted_cash),
      cashVariance: row.cash_variance == null ? null : Number(row.cash_variance),
      isStaleOpen: row.status === "OPEN" && new Date(row.opened_at).getTime() < Date.now() - 18 * 60 * 60 * 1000,
    })),
    summary: {
      totalShifts: Number(s.total_shifts ?? 0),
      openShifts: Number(s.open_shifts ?? 0),
      closedShifts: Number(s.closed_shifts ?? 0),
      staleOpenShifts: Number(s.stale_open_shifts ?? 0),
      salesTotal: Number(s.sales_total ?? 0),
      returnTotal: Number(s.return_total ?? 0),
      voidTotal: Number(s.void_total ?? 0),
      cashVarianceTotal: Number(s.cash_variance_total ?? 0),
      shortageTotal: Number(s.shortage_total ?? 0),
      overageTotal: Number(s.overage_total ?? 0),
      pendingRefundCount: Number(s.pending_refund_count ?? 0),
      pendingRefundAmount: Number(s.pending_refund_amount ?? 0),
      openExpenseCount: Number(s.open_expense_count ?? 0),
      openExpenseAmount: Number(s.open_expense_amount ?? 0),
      noSaleCount: Number(s.no_sale_count ?? 0),
    },
    total,
    limit,
    offset,
    filters: {
      locations: options[0].rows.map((r: any) => ({ id: r.id, name: r.name, branchCode: r.branch_code ?? null })),
      devices: options[1].rows.map((r: any) => ({ id: r.id, locationId: r.location_id, code: r.code, name: r.name ?? null })),
      people: options[2].rows.map((r: any) => ({ id: r.id, label: r.label })),
    },
  };
}

export async function getPosShiftReturnSummary(tenantId: string, deviceId: string, shiftId: string) {
  const res = await query<any>(
    `SELECT COUNT(DISTINCT pr.id)::int AS return_count,
            COALESCE(SUM(a.amount), 0) AS return_total,
            COALESCE(SUM(a.amount) FILTER (WHERE a.status = 'COMPLETED'), 0) AS settled_total,
            COALESCE(SUM(a.amount) FILTER (WHERE a.status = 'PENDING'), 0) AS pending_total,
            COUNT(a.id) FILTER (WHERE a.status = 'PENDING')::int AS pending_count
       FROM bms_orders o
       JOIN bms_pos_returns pr
         ON pr.tenant_id = o.tenant_id AND pr.order_id = o.id AND pr.pos_device_id = $2
       LEFT JOIN bms_pos_refund_allocations a
         ON a.tenant_id = pr.tenant_id AND a.pos_return_id = pr.id
      WHERE o.tenant_id = $1
        AND COALESCE(pr.shift_id, o.pos_shift_id) = $3
        AND pr.pos_device_id = $2`,
    [tenantId, deviceId, shiftId]
  );
  const row = res.rows[0] ?? {};
  return {
    returnCount: Number(row.return_count ?? 0),
    returnTotal: Number(row.return_total ?? 0),
    settledTotal: Number(row.settled_total ?? 0),
    pendingTotal: Number(row.pending_total ?? 0),
    pendingCount: Number(row.pending_count ?? 0),
  };
}

/**
 * ปิดกะ: เงินที่ควรมี = เงินตั้งต้น + เงินสดที่รับในกะนี้ − เงินคืนสด
 *                        + เงินที่นำเข้าลิ้นชัก − เงินที่นำออก (7.97)
 * (amount ของ payment คือยอดบิล ไม่ใช่เงินที่ยื่นมา → เงินทอนหักไปแล้วในตัว)
 * ส่วนต่างคำนวณโดยฐานข้อมูล (generated column) ไม่ให้แอปคิดเอง
 */
/** Branch of a POS device, for admin-side branch-scope checks (null = no such device). */
export async function posDeviceLocationId(tenantId: string, deviceId: string): Promise<string | null> {
  const res = await query<{ location_id: string }>(
    `SELECT location_id FROM bms_pos_devices WHERE tenant_id = $1 AND id = $2`,
    [tenantId, deviceId]
  );
  return res.rows[0]?.location_id ?? null;
}

/** Branch of a POS shift, for admin-side branch-scope checks (null = no such shift). */
export async function posShiftLocationId(tenantId: string, shiftId: string): Promise<string | null> {
  const res = await query<{ location_id: string }>(
    `SELECT location_id FROM bms_pos_shifts WHERE tenant_id = $1 AND id = $2`,
    [tenantId, shiftId]
  );
  return res.rows[0]?.location_id ?? null;
}

export async function closePosShift(input: {
  tenantId: string;
  shiftId: string;
  closedBy: string;
  countedCash: number;
  note?: string | null;
}): Promise<
  | { status: "CLOSED"; shift: PosShift; partialReturnCashOut: number; cashIn: number; cashOut: number }
  | { status: "NOT_OPEN" }
  | { status: "PENDING_REFUNDS"; count: number; amount: number }
  | { status: "PENDING_EXPENSES"; count: number; amount: number }
> {
  const client = await getClient();
  try {
    await beginTenantTx(client, input.tenantId);

    const open = await client.query<{ id: string; opening_float: string; location_id: string }>(
      `SELECT id, opening_float, location_id FROM bms_pos_shifts
        WHERE tenant_id = $1 AND id = $2 AND status = 'OPEN' FOR UPDATE`,
      [input.tenantId, input.shiftId]
    );
    if (!open.rowCount) {
      await client.query("ROLLBACK");
      return { status: "NOT_OPEN" };
    }
    await lockKioskShiftReadinessInTx(client, input.tenantId, open.rows[0].location_id);

    const pendingRefunds = await client.query<{ count: string; amount: string }>(
      `SELECT COUNT(*)::text AS count, COALESCE(SUM(a.amount), 0)::text AS amount
         FROM bms_pos_refund_allocations a
         JOIN bms_pos_returns pr ON pr.id = a.pos_return_id AND pr.tenant_id = a.tenant_id
         JOIN bms_orders o ON o.id = pr.order_id AND o.tenant_id = pr.tenant_id
        WHERE a.tenant_id = $1
          AND COALESCE(pr.shift_id, o.pos_shift_id) = $2
          AND a.status = 'PENDING'`,
      [input.tenantId, input.shiftId]
    );
    if (Number(pendingRefunds.rows[0]?.count ?? 0) > 0) {
      await client.query("ROLLBACK");
      return {
        status: "PENDING_REFUNDS",
        count: Number(pendingRefunds.rows[0].count),
        amount: Number(pendingRefunds.rows[0].amount),
      };
    }

    // เบิกเงินไปซื้อของแล้วต้องกลับมาลงยอดจริง/เงินทอนก่อนปิดกะ ไม่เช่นนั้น
    // cash drawer จะปิดได้ แต่รายงานค่าใช้จ่ายของวันนั้นยังไม่มีคำตอบว่าใช้จริงเท่าไร
    const pendingExpenses = await client.query<{ count: string; amount: string }>(
      `SELECT COUNT(*)::text AS count, COALESCE(SUM(advanced_amount), 0)::text AS amount
         FROM bms_pos_expenses
        WHERE tenant_id = $1 AND shift_id = $2 AND status = 'OPEN'`,
      [input.tenantId, input.shiftId]
    );
    if (Number(pendingExpenses.rows[0]?.count ?? 0) > 0) {
      await client.query("ROLLBACK");
      return {
        status: "PENDING_EXPENSES",
        count: Number(pendingExpenses.rows[0].count),
        amount: Number(pendingExpenses.rows[0].amount),
      };
    }

    // ⚠️ ห้ามคิดสูตรเงินสดซ้ำที่นี่ — เงินที่ควรมีตอนปิดกะกับเงินที่จอบอกระหว่างกะ
    // ต้องเป็นเลขเดียวกันเสมอ ไม่งั้นแคชเชียร์นับตรงตามที่จอบอกแล้วยังขึ้นว่าเงินขาด
    // (เงินเข้า-ออกลิ้นชักที่ไม่ใช่การขาย 7.97 รวมอยู่ในสูตรนั้นแล้ว)
    const cash = await drawerCashComponentsInTx(client, input.tenantId, input.shiftId);
    const partialReturnCashOut = cash.cashRefunds;
    const cashIn = cash.cashIn;
    const cashOut = cash.cashOut;
    const expected = drawerExpectedFrom(Number(open.rows[0].opening_float), cash);

    const res = await client.query(
      `UPDATE bms_pos_shifts
          SET status = 'CLOSED', closed_by = $3, closed_at = now(),
              expected_cash = $4, counted_cash = $5, note = $6, updated_at = now()
        WHERE tenant_id = $1 AND id = $2 AND status = 'OPEN'
        RETURNING *`,
      [input.tenantId, input.shiftId, input.closedBy, expected,
        Math.max(0, Number(input.countedCash)), input.note ?? null]
    );

    // ปิดกะคือจังหวะที่ผู้จัดการเซ็นรับเงินจากแคชเชียร์ — เงินขาด/เกินต้องมีบรรทัด
    // ของตัวเองใน audit log ไม่ใช่อยู่แค่ในคอลัมน์ของกะที่ต้องรู้ก่อนว่าจะไปหาที่ไหน
    const counted = Math.max(0, Number(input.countedCash));
    await insertAuditInTx(client, {
      tenantId: input.tenantId, actor: input.closedBy, actorKind: "STAFF", actorUserId: input.closedBy,
      action: "pos.shift.close", target: input.shiftId, targetKind: "POS_SHIFT",
      source: "POS_SERVICE", eventKey: `pos.shift.close:${input.shiftId}`,
      meta: {
        expectedCash: expected,
        countedCash: counted,
        variance: Math.round((counted - expected) * 100) / 100,
        cashIn,
        cashOut,
        partialReturnCashOut,
      },
    });

    await client.query("COMMIT");
    return { status: "CLOSED", shift: mapShift(res.rows[0]), partialReturnCashOut, cashIn, cashOut };
  } catch (err) {
    try { await client.query("ROLLBACK"); } catch {}
    throw err;
  } finally {
    client.release();
  }
}

// ---------------------------------------------------------------
// ขาย 1 บิล
// ---------------------------------------------------------------

export type PosSaleLine = {
  /**
   * เลขเครื่องของแต่ละชิ้นในบรรทัดนี้ (8.3) — บังคับเมื่อสินค้าเปิด serial_tracked
   * จำนวนต้องเท่ากับจำนวนหน่วยฐานที่ขายพอดี ไม่ใช่จำนวน pack
   */
  serials?: string[] | null;
  sku: string;
  size: string;
  /** จำนวน "หน่วยขาย" ที่ลูกค้าซื้อ เช่น 1 กล่อง (ไม่ใช่หน่วยฐาน) */
  packQty: number;
  packCode?: string | null;
  unitName?: string | null;
  baseQty?: number | null;
  packPrice?: number | null;
  /** Menu modifier codes; createOrder resolves their stock effects server-side. */
  modifierCodes?: string[] | null;
  /** Raw scale label; baseQty from the browser is ignored and re-derived. */
  scaleBarcode?: string | null;
};

export type PosPaymentInput = {
  method: PaymentMethod;
  amount: number;
  /** เงินที่ลูกค้ายื่นมา — เงินสดเท่านั้น ใช้คำนวณเงินทอน */
  cashTendered?: number | null;
  /** เลขอนุมัติจากเครื่องรูดบัตร / txn id ของ e-wallet */
  ref?: string | null;
};

export type PosSaleInput = {
  tenantId: string;
  deviceId: string;
  shiftId: string;
  cashierUserId: string;
  /** สร้างที่เครื่อง: {device}-{shift}-{seq} — ยิงซ้ำต้องได้บิลเดิม ไม่ใช่บิลใหม่ */
  idempotencyKey: string;
  /** Server-derived, accepted food_beverage proposal. The sale key is fixed to this ID. */
  retailKioskSubmissionId?: string | null;
  /** เวลาที่รับเงินจริงขณะเครื่องติดต่อ BMS ไม่ได้; ใช้เฉพาะ retail cash offline tender */
  offlineTenderedAt?: string | null;
  /** SALE = รับเต็มยอดและส่งของทันที; DEPOSIT = จองของและรับมัดจำงวดแรก */
  mode?: "SALE" | "DEPOSIT";
  lines: PosSaleLine[];
  openItems?: PosOpenItem[] | null;
  /**
   * Which catalog surface the POS cart came from.
   * Restaurant counter sales use restaurant menu rows without a table check.
   */
  salesSurface?: "RETAIL_POS" | "RESTAURANT_POS";
  /** Set only by the restaurant service after checking device, shift and open-check ownership. */
  restaurantCheckId?: string | null;
  /** Board-game billing group id (`9.89`); createOrder validates branch, state and frozen charges server-side. */
  boardGameBillingGroupId?: string | null;
  /** Cross-instance claim created by the restaurant service for this settlement only. */
  restaurantSettlementAttemptId?: string | null;
  /** SALE จ่ายผสมได้และต้องครบยอด; DEPOSIT รับงวดแรกด้วย 1 วิธีและต้องต่ำกว่ายอดบิล */
  payments: PosPaymentInput[];
  /**
   * ชื่อลูกค้า/โน้ต และวันรับของ ของบิลมัดจำ (DEPOSIT เท่านั้น)
   *
   * `takeDeposit` รองรับสองค่านี้มาตั้งแต่ 9.0 และ /api/pos/deposit ก็ส่งให้ แต่เส้นทาง
   * "สร้างบิลจากตะกร้า" ไม่เคยส่งเลย มัดจำที่เปิดจากเครื่องขายทุกใบจึงมี customer_note
   * และ due_at เป็น NULL — รายการที่ค้างอยู่เลยแสดงได้แค่ UUID 8 ตัวกับคำว่า
   * "ไม่กำหนดวันรับ" ซึ่งชี้ตัวไม่ได้เมื่อวันหนึ่งมีหลายใบ
   */
  depositCustomerNote?: string | null;
  depositDueAt?: string | null;
  couponCode?: string | null;
  /** สมาชิกที่พนักงานค้นเจอที่เคาน์เตอร์ — ได้ส่วนลดตามชั้นและสะสมแต้ม (7.96) */
  customerId?: string | null;
  /** แต้มที่ลูกค้าขอแลกเป็นส่วนลดบิลนี้ */
  pointsToRedeem?: number | null;
  /** ค่าบริการ/ค่าถุง ที่ไม่ใช่สินค้าในคลัง (8.6) */
  extraLines?: Array<{ label: string; qty?: number; unitAmount: number }> | null;
  /** ส่วนลดมือเป็นบาท — ต้องมาคู่กับ discountApprovedBy/discountReason เสมอ */
  manualDiscount?: number | null;
  discountApprovedBy?: string | null;
  discountReason?: string | null;
  /**
   * คนที่อนุมัติให้ปล่อยเชื่อ (9.30) — route ตรวจ PIN + สิทธิ์ `ar.sell` มาแล้ว
   *
   * ต่างจาก discountApprovedBy ข้อเดียว: **เป็นคนขายเองได้** ถ้าคนขายมีสิทธิ์
   * ร้านค้าส่งที่ขายเชื่อทุกบิลถ้าต้องตามคนที่สองมากดทุกครั้งจะเลิกใช้ระบบ —
   * กฎเดียวกับที่เภสัชกรอนุมัติตัวเองได้ที่ 9.29
   */
  creditApprovedBy?: string | null;
  pharmacyApprovedAssessmentId?: string | null;
  /**
   * เภสัชกรที่กด PIN อนุมัติจ่ายยาที่เครื่อง (9.29) — route ตรวจ PIN + ใบอนุญาตมาแล้ว
   * createOrder ตรวจใบอนุญาตซ้ำในทรานแซกชันและเขียนหลักฐานเอง
   */
  pharmacistCounterAuthorization?: { pharmacistUserId: string; note?: string | null } | null;
  /**
   * เคสในคิวเภสัชกรที่ผูกกับบิลใบนี้และ **ยังไม่ได้อนุมัติ** (9.29)
   *
   * ถ้าเภสัชกรเดินมาอนุมัติที่เครื่องแทนที่จะอนุมัติในคิว เคสนั้นต้องถูกปิด ไม่ใช่ค้างไว้ —
   * เคสที่ค้างแล้วมีคนไปกดอนุมัติทีหลังจะกลายเป็นใบอนุมัติที่ใช้ขายได้อีกใบ ทั้งที่ของ
   * ออกจากร้านไปแล้ว
   *
   * รับ id จากหน้าจอได้ แต่ **ไม่ใช่เชื่อ**: การปิดเกิดในทรานแซกชันของบิล และ
   * `closeAssessmentSupersededByCounterInTx()` ตรวจก่อนว่าเป็นเคสของเครื่องขาย
   * (`channel_id`), ของกะที่กำลังขายอยู่ และเป็นเรื่องของตะกร้าใบนี้จริง — ไม่งั้นเครื่อง
   * หนึ่งเครื่องจะปิดเคสของลูกค้าคนอื่นในร้านเดียวกันได้ด้วย id ที่เดามา
   */
  pharmacyReviewAssessmentId?: string | null;
};

/** จำนวนและไซซ์ที่ resolve จาก catalog แล้ว; client มีหน้าที่ส่งเฉพาะเลข serial */
type CanonicalPosSerialLine = {
  sku: string;
  size: string;
  quantity: number;
  serials: string[];
};

/**
 * ตัวเลขภาษีที่ "ออกไปกับใบกำกับจริง" ไม่ใช่ค่าที่คำนวณใหม่ทีหลัง
 * จอขายเอาไปพิมพ์บนใบเสร็จได้ตรง ๆ — ห้ามให้ client คิด total × 7/107 เอง
 * เพราะบิลที่มีสินค้ายกเว้น VAT ปนจะได้ตัวเลขไม่ตรงกับเอกสารที่ยื่นสรรพากร
 */
export type PosReceiptVat = {
  rate: number;
  taxableAmount: number;
  exemptAmount: number;
  vatAmount: number;
  /** ฐานก่อน VAT ของทั้งบิล = taxable − vat + exempt */
  netBeforeVat: number;
  roundingAmount: number;
};

export type PosReceiptDiscountLine = {
  source: OrderDiscountLine["source"] | "PRICING";
  label: string;
  amount: number;
  pointsUsed: number;
};

export type PosReceiptExtraLine = {
  label: string;
  qty: number;
  unitAmount: number;
  amount: number;
};

/**
 * ส่วนลดที่ต้องพิมพ์ให้ผลรวมรายการบนกระดาษตรงกับยอดสุทธิจริง
 *
 * bms_order_discounts เก็บเฉพาะส่วนลดระดับบิล ส่วนราคาส่ง/โปรโมชันถูกฝังใน
 * unit_price/ยอดออร์เดอร์อยู่แล้ว จึงต้องเทียบกับ receipt_unit_price snapshot
 * แยกต่างหาก ห้ามอ่านราคาสินค้าปัจจุบันตอนพิมพ์ซ้ำ
 */
async function loadPosReceiptDiscountLines(
  db: {
    query<T extends QueryResultRow = QueryResultRow>(text: string, params?: any[]): Promise<QueryResult<T>>;
  },
  tenantId: string,
  orderId: string
): Promise<PosReceiptDiscountLine[]> {
  const [head, stored] = await Promise.all([
    db.query<{
      total_amount: string;
      discount_amount: string;
      coupon_id: string | null;
      receipt_gross: string;
      extra_total: string;
      open_total: string;
    }>(
      `SELECT o.total_amount,
              o.discount_amount,
              COALESCE((
                SELECT SUM(CASE WHEN oi.pricing_snapshot ? 'weightedKg' THEN oi.line_amount
                  ELSE COALESCE(oi.pack_qty, oi.qty) * oi.receipt_unit_price END)
                  FROM bms_order_items oi
                 WHERE oi.tenant_id = o.tenant_id AND oi.order_id = o.id
              ), 0) AS receipt_gross,
              COALESCE((
                SELECT SUM(extra.qty * extra.unit_amount)
                  FROM bms_order_extra_lines extra
                 WHERE extra.tenant_id = o.tenant_id AND extra.order_id = o.id
              ), 0) AS extra_total,
              COALESCE((SELECT SUM(line.line_amount) FROM bms_order_open_items line
                         WHERE line.tenant_id=o.tenant_id AND line.order_id=o.id),0) AS open_total
         FROM bms_orders o
        WHERE o.tenant_id = $1 AND o.id = $2`,
      [tenantId, orderId]
    ),
    db.query<{ source: OrderDiscountLine["source"]; label: string; amount: string; points_used: number }>(
      `SELECT source, label, amount, points_used
         FROM bms_order_discounts
        WHERE tenant_id = $1 AND order_id = $2
        ORDER BY id`,
      [tenantId, orderId]
    ),
  ]);
  const row = head.rows[0];
  const result: PosReceiptDiscountLine[] = [];
  if (row) {
    const productTotalBeforeOrderDiscount = Number(row.total_amount)
      + Number(row.discount_amount)
      - Number(row.extra_total) - Number(row.open_total);
    const pricingDiscount = Math.round(
      Math.max(0, Number(row.receipt_gross) - productTotalBeforeOrderDiscount) * 100
    ) / 100;
    if (pricingDiscount > 0) {
      result.push({
        source: "PRICING",
        label: "ส่วนลดราคาส่ง/โปรโมชั่น",
        amount: pricingDiscount,
        pointsUsed: 0,
      });
    }
  }
  result.push(...stored.rows.map((row) => ({
    source: row.source,
    label: row.label,
    amount: Number(row.amount),
    pointsUsed: Number(row.points_used ?? 0),
  })));
  return result;
}

async function loadPosReceiptExtraLines(
  db: {
    query<T extends QueryResultRow = QueryResultRow>(text: string, params?: any[]): Promise<QueryResult<T>>;
  },
  tenantId: string,
  orderId: string
): Promise<PosReceiptExtraLine[]> {
  const result = await db.query<{ label: string; qty: string; unit_amount: string }>(
    `SELECT label, qty, unit_amount FROM (
       SELECT label, qty, unit_amount, 0 AS source_order, id
         FROM bms_order_extra_lines WHERE tenant_id = $1 AND order_id = $2
       UNION ALL
       SELECT label, qty, unit_amount, 1 AS source_order, id
         FROM bms_order_open_items WHERE tenant_id = $1 AND order_id = $2
     ) lines ORDER BY source_order, id`,
    [tenantId, orderId]
  );
  return result.rows.map((row) => {
    const qty = Number(row.qty);
    const unitAmount = Number(row.unit_amount);
    return { label: row.label, qty, unitAmount, amount: Math.round(qty * unitAmount * 100) / 100 };
  });
}

async function loadBoardGameReceiptNotes(
  db: { query<T extends QueryResultRow = QueryResultRow>(text: string, params?: any[]): Promise<QueryResult<T>> },
  tenantId: string,
  orderId: string,
): Promise<string[]> {
  const result = await db.query<{ charge_snapshot: unknown }>(
    `SELECT g.charge_snapshot FROM bms_orders o
       JOIN bms_board_game_billing_groups g
         ON g.tenant_id = o.tenant_id AND g.id = o.board_game_billing_group_id
      WHERE o.tenant_id = $1 AND o.id = $2`,
    [tenantId, orderId],
  );
  return boardGameReceiptNotes(result.rows[0]?.charge_snapshot);
}

async function loadPosReceiptPromotionNotes(
  db: { query<T extends QueryResultRow = QueryResultRow>(text: string, params?: any[]): Promise<QueryResult<T>> },
  tenantId: string,
  orderId: string,
): Promise<string[]> {
  const result = await db.query<Parameters<typeof receiptPromotionNotes>[0][number]>(
    `SELECT product_sku, product_name, size, qty, pack_unit_price, receipt_unit_price, pricing_snapshot
       FROM bms_order_items WHERE tenant_id = $1 AND order_id = $2 ORDER BY id`,
    [tenantId, orderId],
  );
  return receiptPromotionNotes(result.rows);
}

/** แถวจาก bms_tax_documents → ตัวเลขที่ใบเสร็จใช้ · null = บิลนี้ไม่มีใบกำกับ */
function mapReceiptVat(row: {
  vat_rate?: string | number | null;
  taxable_amount?: string | number | null;
  exempt_amount?: string | number | null;
  vat_amount?: string | number | null;
  rounding_amount?: string | number | null;
}): PosReceiptVat | null {
  if (row.vat_amount == null && row.taxable_amount == null) return null;
  const taxable = Number(row.taxable_amount ?? 0);
  const exempt = Number(row.exempt_amount ?? 0);
  const vat = Number(row.vat_amount ?? 0);
  return {
    rate: Number(row.vat_rate ?? 0),
    taxableAmount: taxable,
    exemptAmount: exempt,
    vatAmount: vat,
    netBeforeVat: Math.round((taxable - vat + exempt) * 100) / 100,
    roundingAmount: Number(row.rounding_amount ?? 0),
  };
}

export type PosSaleResult =
  | {
      status: "SOLD";
      taxRequestUrl?: string | null;
      orderId: string;
      saleLocationId: string;
      posDeviceId: string;
      shiftId: string;
      total: number;
      cashTendered: number | null;
      cashChange: number | null;
      /** เลขใบกำกับภาษีอย่างย่อ — null เมื่อร้านยังไม่จด VAT */
      docNo: string | null;
      /** null เมื่อร้านยังไม่จด VAT (ไม่มีใบกำกับให้อ้าง) */
      vat: PosReceiptVat | null;
      /** ยอดปัดเศษเงินสดที่บวกเข้าไปแล้วใน total (0 = ไม่ได้ปัด) */
      roundingAmount: number;
      /** ส่วนลดแยกตามที่มา สำหรับพิมพ์บนใบเสร็จ (7.96) */
      discountLines: PosReceiptDiscountLine[];
      /** ค่าบริการ/ค่าถุง/ค่าเวลา ตาม snapshot ที่ถูกบันทึกในออร์เดอร์ */
      extraLines: PosReceiptExtraLine[];
      promotionNotes?: string[];
      boardGameTimeNotes?: string[];
      /**
       * จำนวนรายการที่เข้าคิวครัวจากบิลนี้ (9.40) · 0 = ไม่มี
       * หน้าขายต้องบอกแคชเชียร์ว่าครัวรับไปแล้วกี่รายการ ไม่งั้นไม่มีทางรู้ว่าตั๋วออกหรือยัง
       */
      kitchenTickets: number;
      /** แต้มที่ได้จากบิลนี้ · null = บิลนี้ไม่ผูกสมาชิก/ร้านปิดโปรแกรม */
      pointsEarned: number | null;
      /** แต้มคงเหลือของสมาชิกหลังบิลนี้ (พิมพ์บนใบเสร็จ) */
      pointsBalance: number | null;
      receiptNo: string | null;
      billNo: string | null;
      /** true = คีย์นี้เคยขายไปแล้ว คืนบิลเดิม ไม่ได้ขายซ้ำ */
      replayed: boolean;
    }
  | {
      status: "DEPOSIT_TAKEN";
      orderId: string;
      saleLocationId: string;
      posDeviceId: string;
      shiftId: string;
      total: number;
      deposit: Deposit;
      /** true = คีย์นี้เคยรับมัดจำแล้ว คืนรายการเดิมโดยไม่รับเงินซ้ำ */
      replayed: boolean;
    }
  | { status: "DEPOSIT_INVALID"; reason: string }
  | { status: "SHIFT_NOT_OPEN" }
  | { status: "EMPTY" }
  | { status: "LOT_EXPIRED_OR_SHORT"; sku: string; size: string; sellable: number; requested: number }
  | { status: "INVALID_PACK"; sku: string; packCode: string }
  | { status: "PAYMENT_FAILED"; reason: string; code?: StockRuleCode; params?: StockRuleParams }
  | { status: "OFFLINE_NOT_ALLOWED"; reason: string }
  | {
      status: "PAYMENT_MISMATCH";
      expected: number;
      received: number;
      subtotal?: number;
      discount?: number;
      pointsUsed?: number;
    }
  /** สินค้าที่ติดตามเลขเครื่องแต่ยังไม่ได้ระบุเลขให้ครบทุกชิ้น (8.3) */
  | { status: "SERIAL_REQUIRED"; sku: string; expected: number; received: number }
  /** เลขเครื่องนี้เคยขายไปแล้ว — เกือบแน่นอนว่ายิงกล่องผิดใบ */
  | { status: "SERIAL_ALREADY_SOLD"; sku: string; serial: string }
  /** บัตรของขวัญ/เครดิตร้านใช้ไม่ได้ (8.9) */
  | { status: "CREDIT_INVALID"; reason: string; code: string }
  | { status: "CREDIT_INSUFFICIENT"; code: string; balance: number; requested: number }
  /** ขายเชื่อไม่ได้ — ไม่มีบัญชี / ถูกระงับ / เกินวงเงิน (9.30) */
  | {
      status: "AR_NOT_ALLOWED";
      reason: string;
      code: "NO_CUSTOMER" | "NO_ACCOUNT" | "ON_HOLD" | "CLOSED" | "LIMIT_EXCEEDED";
    }
  /** ทุกสถานะปฏิเสธจาก createOrder ส่งต่อตามเดิม รวมกฎการขายยา */
  | { status: string; [k: string]: unknown };

export type PosRecentReceipt = {
  /** เลขคิวรับของ (10.111) · null = บิลนี้ไม่ได้ออกเลข */
  pickupQueueLabel?: string | null;
  pointsEarned?: number | null;
  pointsBalance?: number | null;
  pointsExpiring?: number | null;
  pointsExpireAt?: string | null;
  promotionNotes?: string[];
  taxRequestUrl?: string | null;
  taxRequestUnavailableReason?: string | null;
  orderId: string;
  docNo: string | null;
  /** เลขใบเสร็จที่มนุษย์ใช้ค้นหา/สแกนคืนของ — ตอนนี้ map จาก docNo เพื่อแยกจาก orderId ชัดเจน */
  receiptNo: string | null;
  billNo: string | null;
  /** ช่องทางบิลต้นทาง; marketplace แสดงผลได้แต่ต้องคืนผ่านแพลตฟอร์ม */
  sourceChannel: string;
  fulfillmentType: "DELIVERY" | "PICKUP" | null;
  restaurantServiceMode: "DINE_IN" | "TAKEAWAY" | null;
  returnEligible: boolean;
  returnBlockedReason: "MARKETPLACE_MANAGED" | null;
  saleLocationId: string;
  /** เครื่อง/สาขาต้นทางของบิลนี้ — ใช้แยก "ค้นเจอเพื่อดู/พิมพ์" ออกจาก "คืนได้ที่เครื่องนี้" */
  posDeviceId: string | null;
  locationName: string | null;
  branchCode: string | null;
  posLabel: string | null;
  /** สมาชิกที่ผูกกับบิลนี้ (7.96) — null = บิลไม่ผูกสมาชิก · ใช้ตอนกด "เปลี่ยนสินค้า"
      เพื่อยกสมาชิกเดิมมาที่บิลใหม่ ไม่ให้พนักงานต้องค้นซ้ำแล้วลืม */
  memberNo: string | null;
  memberName: string | null;
  memberPhone: string | null;
  vat: PosReceiptVat | null;
  roundingAmount: number;
  orderStatus: string;
  /** ยกเลิกแล้วเมื่อไร (7.97) — null = ยังไม่ถูกยกเลิก */
  voidedAt: string | null;
  /** กะที่บิลนี้เกิด — จอใช้ตัดสินว่ายังกด "ยกเลิกบิล" ได้ไหม (void ได้เฉพาะกะที่ยังเปิด) */
  shiftId: string | null;
  total: number;
  cashTendered: number | null;
  cashChange: number | null;
  paymentMethod: PaymentMethod | null;
  paymentRef: string | null;
  soldAt: string;
  /** Cash acceptance time captured by the native register; null for an ordinary online sale. */
  offlineTenderedAt: string | null;
  /** Server commit time for an offline tender; present only after normal settlement succeeded. */
  offlineSyncedAt: string | null;
  cashierName: string | null;
  /** ราคาส่ง/โปรโมชัน + ส่วนลดระดับบิล ตาม snapshot ตอนขาย */
  discountLines: PosReceiptDiscountLine[];
  /** ค่าบริการที่ไม่ใช่สินค้า รวมค่าเวลาเล่นบอร์ดเกม */
  extraLines: PosReceiptExtraLine[];
  boardGameTimeNotes?: string[];
  payments: Array<{
    id: string;
    method: PaymentMethod;
    amount: number;
    ref: string | null;
    cashTendered: number | null;
    cashChange: number | null;
  }>;
  refunds: Array<PosRefundAllocation & {
    posReturnId: string;
    returnMode: "FULL" | "PARTIAL";
    returnNote: string | null;
    returnedAt: string;
  }>;
  /** ลำดับเหตุการณ์คืนของบิลนี้ ใช้หน้า POS อธิบายบิลขายเดิม -> รับคืน -> คืนเงินจริง */
  returnEvents: Array<{
    id: string;
    returnMode: "FULL" | "PARTIAL";
    isVoid: boolean;
    refundAmount: number;
    pricingAdjustmentAmount: number;
    remainingAmount: number | null;
    settlementStatus: "PENDING" | "COMPLETED";
    note: string | null;
    returnedAt: string;
    returnedByName: string | null;
    approvedByName: string | null;
    creditNoteNo: string | null;
    items: Array<{
      orderItemId: string;
      sku: string;
      receiptName: string;
      size: string;
      packQty: number;
      refundAmount: number;
    }>;
    refunds: Array<PosRefundAllocation & {
      completedAt: string | null;
      completedByName: string | null;
    }>;
  }>;
  lines: Array<{
    orderItemId: string;
    sku: string;
    receiptName: string;
    size: string;
    packCode: string;
    baseQty: number;
    packPrice: number;
    basePrice: number;
    packQty: number;
    returnedPackQty: number;
    refundablePackQty: number;
    unitName: string;
    lineTotal: number;
  }>;
};

/**
 * แปลง cart เป็น OrderItem จากข้อมูลปัจจุบันในฐานเท่านั้น ราคา/baseQty/unitName
 * ที่ browser ส่งมาเป็นข้อมูลแสดงผลและห้ามเป็น authority ของยอดหรือสต็อก
 */
async function canonicalizePosSaleLines(
  tenantId: string,
  locationId: string,
  lines: PosSaleLine[],
  // ผิวการขายของบิลใบนี้ ไม่ใช่ค่าคงที่ของหน้าจอ: บิลโต๊ะเก็บเงินผ่าน recordPosSale
  // ตัวเดียวกับบิลค้าปลีก ถ้าตรึงเป็น RETAIL_POS เมนูที่ร้านเปิดขายแค่ที่โต๊ะ
  // (เทมเพลต PREPARED_MENU ตั้ง RESTAURANT_POS ตัวเดียว) จะสั่งได้ ครัวทำเสร็จ
  // แต่ **คิดเงินไม่ได้** โดยขึ้นเป็น INVALID_PACK ที่อ่านไม่รู้เรื่องหน้าลูกค้า
  salesSurface: "RETAIL_POS" | "RESTAURANT_POS",
  /** A table's bill: createOrder already checked what was on sale, and the food has been served. */
  settlingTable = false
): Promise<
  | { ok: true; items: OrderItemInput[]; serialLines: CanonicalPosSerialLine[]; offlineRestrictedSku: string | null }
  | { ok: false; sku: string; packCode: string }
> {
  const items: OrderItemInput[] = [];
  const serialLines: CanonicalPosSerialLine[] = [];
  let offlineRestrictedSku: string | null = null;
  for (const line of lines) {
    const sku = String(line.sku ?? "").trim();
    // ดูเหตุผลที่ห้าม toUpperCase() ที่ resolvePosScan — ไซซ์ที่มีหน่วยตัวพิมพ์เล็ก
    // จะหาสต๊อกไม่เจอ แล้วขายไม่ได้ทั้งที่ของอยู่บนชั้น
    const size = String(line.size ?? "").trim();
    const packQty = Number(line.packQty);
    if (!sku || !size || !Number.isInteger(packQty) || packQty <= 0) continue;
    const rawScaleBarcode = String(line.scaleBarcode ?? "").trim();
    if (rawScaleBarcode) {
      offlineRestrictedSku ??= sku;
      const scaleHit = await resolvePosScan(tenantId, rawScaleBarcode, { locationId });
      if (!scaleHit || !scaleHit.scaleBarcode || scaleHit.sku !== sku || scaleHit.size !== size) {
        return { ok: false, sku, packCode: "SCALE" };
      }
      const baseQuantity = scaleHit.baseQty * packQty;
      if (!Number.isSafeInteger(baseQuantity) || baseQuantity <= 0) {
        return { ok: false, sku, packCode: "SCALE" };
      }
      items.push({
        sku,
        size,
        qty: baseQuantity,
        packCode: "BASE",
        packUnitName: scaleHit.unitName,
        packQty: baseQuantity,
        packUnitPrice: null,
        verifiedScaleLabels: [{barcode:rawScaleBarcode,copies:packQty}],
        modifierCodes: line.modifierCodes ?? [],
      });
      continue;
    }
    const packCode = String(line.packCode ?? "BASE").trim().toUpperCase() || "BASE";
    const res = await query<{
      base_price: string;
      pack_code: string | null;
      unit_name: string | null;
      base_qty: number | null;
      pack_price: string | null;
      stored_size: string | null;
      serial_tracked: boolean;
      is_bundle: boolean;
      stock_policy: string;
    }>(
      `SELECT COALESCE(sized_base.price, shared_base.price, p.price) AS base_price,
              p.serial_tracked,
              p.is_bundle,
              COALESCE(sp.stock_policy, 'DIRECT') AS stock_policy,
              k.pack_code,
              k.unit_name,
              k.base_qty,
              k.price AS pack_price,
              (SELECT i.size FROM bms_inventory i
                WHERE i.tenant_id = p.tenant_id AND i.location_id = $3
                  AND i.product_sku = p.sku AND upper(i.size) = upper($5)
                LIMIT 1) AS stored_size
         FROM bms_products p
         LEFT JOIN bms_product_stock_policies sp
           ON sp.tenant_id = p.tenant_id AND sp.product_sku = p.sku
         LEFT JOIN LATERAL (
           SELECT pack_code, unit_name, base_qty, price
             FROM bms_product_packs
            WHERE tenant_id = p.tenant_id
              AND product_sku = p.sku
              AND upper(pack_code) = $4
              AND (active OR $7::boolean)
              AND (size IS NULL OR upper(size) = upper($5))
            ORDER BY active DESC, (size IS NOT NULL) DESC
            LIMIT 1
         ) k ON TRUE
         LEFT JOIN bms_product_packs sized_base
           ON sized_base.tenant_id = p.tenant_id
          AND sized_base.product_sku = p.sku
          AND upper(sized_base.size) = upper($5)
          AND sized_base.is_base AND sized_base.active
         LEFT JOIN bms_product_packs shared_base
           ON shared_base.tenant_id = p.tenant_id
          AND shared_base.product_sku = p.sku
          AND shared_base.size IS NULL
          AND shared_base.is_base AND shared_base.active
        WHERE p.tenant_id = $1
          AND p.sku = $2
          AND ($7::boolean OR (p.active
            AND EXISTS (
              SELECT 1 FROM bms_product_sales_surfaces surface
               WHERE surface.tenant_id = p.tenant_id AND surface.product_sku = p.sku
                 AND surface.surface = $6 AND surface.enabled
            )))
          AND (EXISTS (
            SELECT 1 FROM bms_inventory i
             WHERE i.tenant_id = p.tenant_id
               AND i.location_id = $3
               AND i.product_sku = p.sku
               AND upper(i.size) = upper($5)
          ) OR p.is_bundle OR sp.stock_policy IN ('RECIPE', 'NON_STOCK'))
        LIMIT 1`,
      [tenantId, sku, locationId, packCode, size, salesSurface, settlingTable]
    );
    const row = res.rows[0];
    if (!row || (packCode !== "BASE" && !row.pack_code && !settlingTable)) {
      return { ok: false, sku, packCode };
    }
    if (row.is_bundle || row.serial_tracked
      || (row.stock_policy !== "DIRECT" && row.stock_policy !== "PACK")) {
      offlineRestrictedSku ??= sku;
    }
    const baseQty = row.base_qty ?? 1;
    const basePrice = await readBranchPrice(tenantId,locationId,sku,row.stored_size ?? size) ?? Number(row.base_price);
    const packPrice = await readBranchPrice(tenantId,locationId,sku,row.stored_size ?? size,packCode) ?? (row.pack_price == null ? basePrice * baseQty : Number(row.pack_price));
    items.push({
      sku,
      // ใช้ไซซ์ตามที่เก็บใน bms_inventory ไม่ใช่ที่ client ส่งมา —
      // order item ต้องตรงกับแถวสต็อกเป๊ะ ไม่งั้น FK/การตัดสต็อกพลาด
      size: row.stored_size ?? size,
      qty: packQty * baseQty,
      packCode,
      packUnitName: row.unit_name ?? "ชิ้น",
      packQty,
      // BASE คือหน่วยฐานและต้องให้ createOrder ใช้ราคาส่ง/โปรโมชันได้
      // มีเพียง packCode ที่ตั้งชื่อแยกเท่านั้นที่ยึดราคาแพ็กคงที่
      packUnitPrice: isFixedPricePack(packCode) ? packPrice : null,
      modifierCodes: line.modifierCodes ?? [],
    });
    if (row.serial_tracked) {
      serialLines.push({
        sku,
        size: row.stored_size ?? size,
        quantity: packQty * baseQty,
        serials: (line.serials ?? []).map((value) => String(value ?? "").trim()).filter(Boolean),
      });
    }
  }
  return { ok: true, items, serialLines, offlineRestrictedSku };
}

export type BoardGamePosPricingPreview = {
  status: string;
  reason: string | null;
  subtotal: number | null;
  amountDue: number | null;
  netTotal: number | null;
  tierDiscount: number;
  tierLabel: string | null;
  couponDiscount: number;
  couponError: string | null;
  pointsDiscount: number;
  pointsUsed: number;
  manualDiscount: number;
  totalDiscount: number;
  capped: boolean;
  cappedAt: number;
  loyaltyEnabled: boolean;
  pointsWillEarn: number | null;
  pointsEarnBlock: string | null;
  redeemPointsPerUnit: number;
  redeemBahtPerUnit: number;
  redeemMinPoints: number;
  member: Awaited<ReturnType<typeof getMember>>;
  /** Confirmed reservation money available as an internal tender for this visit. */
  reservationDepositApplied?: number;
  /** Sale total before applying that tender. Tax and loyalty continue to use this amount. */
  grossAmountDue?: number | null;
};

export type RestaurantPosPricingPreview = BoardGamePosPricingPreview;

async function boardGameReservationDepositAvailable(
  client: {
    query<T extends QueryResultRow = QueryResultRow>(
      text: string,
      params?: any[],
    ): Promise<QueryResult<T>>;
  },
  tenantId: string,
  billingGroupId: string,
) {
  const result = await client.query<{
    reservation_id: string; source_payment_id: string; remaining: string;
  }>(
    `SELECT reservation.id AS reservation_id,
            reservation.deposit_payment_id AS source_payment_id,
            GREATEST(0, reservation.deposit_amount - COALESCE((
              SELECT SUM(application.amount)
                FROM bms_board_game_reservation_deposit_applications application
               WHERE application.tenant_id = reservation.tenant_id
                 AND application.reservation_id = reservation.id
            ), 0)) AS remaining
       FROM bms_board_game_billing_groups billing_group
       JOIN bms_board_game_waitlist reservation
         ON reservation.tenant_id = billing_group.tenant_id
        AND reservation.seated_session_id = billing_group.session_id
        AND reservation.kind = 'RESERVATION' AND reservation.deposit_status = 'PAID'
       JOIN bms_payments payment
         ON payment.tenant_id = reservation.tenant_id
        AND payment.id = reservation.deposit_payment_id
        AND payment.payable_type = 'BOARD_GAME_RESERVATION' AND payment.status = 'CONFIRMED'
      WHERE billing_group.tenant_id = $1 AND billing_group.id = $2
      ORDER BY reservation.created_at LIMIT 1`,
    [tenantId, billingGroupId],
  );
  const row = result.rows[0];
  return row ? {
    reservationId: row.reservation_id,
    sourcePaymentId: row.source_payment_id,
    remaining: Math.max(0, Math.round(Number(row.remaining) * 100) / 100),
  } : null;
}

/**
 * Quote the currently reserved restaurant order.  The kitchen order already owns immutable
 * sale-time prices and stock, so previewing catalog lines again would both drift after a menu
 * price edit and double-count the reservation.  Gross product subtotal is reconstructed from
 * the pending order snapshot (`total + discount - non-discountable extras`).
 */
export async function previewRestaurantPosPricing(input: {
  tenantId: string;
  locationId: string;
  checkId: string;
  customerId?: string | null;
  couponCode?: string | null;
  pointsToRedeem?: number | null;
  manualDiscount?: number | null;
}): Promise<RestaurantPosPricingPreview> {
  const order = await query<{
    total_amount: string;
    discount_amount: string;
    extra_total: string;
  }>(
    `SELECT o.total_amount, o.discount_amount,
            COALESCE((SELECT SUM(x.qty * x.unit_amount)
                        FROM bms_order_extra_lines x
                       WHERE x.tenant_id = o.tenant_id AND x.order_id = o.id), 0) AS extra_total
       FROM bms_restaurant_checks c
       JOIN bms_orders o ON o.tenant_id = c.tenant_id AND o.id = c.current_order_id
      WHERE c.tenant_id = $1 AND c.id = $2 AND c.location_id = $3
        AND c.status IN ('OPEN','CLOSING') AND o.status = 'PENDING'`,
    [input.tenantId, input.checkId, input.locationId]
  );
  if (!order.rowCount) {
    const settings = await getLoyaltySettings(input.tenantId);
    return {
      status: "NOT_FOUND", reason: "บิลโต๊ะไม่พร้อมคิดเงิน", subtotal: null, amountDue: null, netTotal: null,
      tierDiscount: 0, tierLabel: null, couponDiscount: 0, couponError: null,
      pointsDiscount: 0, pointsUsed: 0, manualDiscount: 0, totalDiscount: 0,
      capped: false, cappedAt: 0, loyaltyEnabled: settings.enabled, pointsWillEarn: null,
      pointsEarnBlock: null, redeemPointsPerUnit: settings.redeemPointsPerUnit,
      redeemBahtPerUnit: settings.redeemBahtPerUnit, redeemMinPoints: settings.redeemMinPoints,
      member: null,
    };
  }
  const row = order.rows[0];
  const extraTotal = Number(row.extra_total ?? 0);
  const subtotal = Math.max(0, Math.round(
    (Number(row.total_amount) + Number(row.discount_amount ?? 0) - extraTotal) * 100
  ) / 100);
  const customerId = input.customerId?.trim() || null;
  const couponCode = input.couponCode?.trim() || "";
  let couponDiscount = 0;
  let couponError: string | null = null;
  if (couponCode) {
    const coupon = await previewCouponForCustomer(
      input.tenantId,
      couponCode,
      customerId,
      subtotal,
      input.locationId
    );
    if (coupon.ok) couponDiscount = coupon.discount;
    else couponError = coupon.reason;
  }
  const preview = await previewMemberDiscount({
    tenantId: input.tenantId,
    customerId,
    subtotal,
    pointsRequested: input.pointsToRedeem ?? 0,
    couponDiscount,
    manualDiscount: input.manualDiscount ?? 0,
    earnExtraAmount: extraTotal,
  });
  const requestedManual = Math.max(
    0,
    Math.round(Number(input.manualDiscount ?? 0) * 100) / 100
  );
  const memberError = customerId && !preview.member?.memberNo
    ? "ไม่พบสมาชิกนี้ในร้าน"
    : null;
  const manualError = requestedManual > 0 && preview.manualDiscount !== requestedManual
    ? `ส่วนลดรวมเกินเพดานของบิล — ส่วนลดมือลดได้สูงสุด ฿${preview.manualDiscount.toFixed(2)}`
    : null;
  return {
    status: couponError
      ? "COUPON_INVALID"
      : memberError
        ? "MEMBER_NOT_FOUND"
        : manualError
          ? "DISCOUNT_UNAPPROVED"
          : "READY",
    reason: couponError ?? memberError ?? manualError,
    subtotal,
    amountDue: Math.round((preview.netTotal + extraTotal) * 100) / 100,
    netTotal: Math.round((preview.netTotal + extraTotal) * 100) / 100,
    tierDiscount: preview.tierDiscount,
    tierLabel: preview.tierLabel,
    couponDiscount: preview.couponDiscount,
    couponError,
    pointsDiscount: preview.pointsDiscount,
    pointsUsed: preview.pointsUsed,
    manualDiscount: preview.manualDiscount,
    totalDiscount: preview.totalDiscount,
    capped: preview.capped,
    cappedAt: preview.cappedAt,
    loyaltyEnabled: preview.loyaltyEnabled,
    pointsWillEarn: preview.pointsWillEarn,
    pointsEarnBlock: preview.pointsEarnBlock,
    redeemPointsPerUnit: preview.redeemPointsPerUnit,
    redeemBahtPerUnit: preview.redeemBahtPerUnit,
    redeemMinPoints: preview.redeemMinPoints,
    member: preview.member,
  };
}

/**
 * Attach the member and freeze restaurant discounts on its existing PENDING order.
 * This runs in the check-claim transaction: a coupon/points balance is reserved together with
 * the transition to CLOSING, and the normal POS settlement then charges exactly this frozen total.
 */
export async function applyRestaurantPosPricingInTx(
  client: PoolClient,
  input: {
    tenantId: string;
    locationId: string;
    checkId: string;
    orderId: string;
    actorUserId: string;
    customerId?: string | null;
    couponCode?: string | null;
    pointsToRedeem?: number | null;
    manualDiscount?: number | null;
    discountApprovedBy?: string | null;
    discountReason?: string | null;
  }
): Promise<{ amountDue: number; pointsUsed: number }> {
  const locked = await client.query<{
    total_amount: string;
    discount_amount: string;
    coupon_code: string | null;
    customer_id: string | null;
    extra_total: string;
    discount_count: string;
    redeemed_points: string;
    manual_amount: string;
    discount_approved_by: string | null;
    discount_reason: string | null;
  }>(
    `SELECT o.total_amount, o.discount_amount, o.coupon_code, o.customer_id,
            COALESCE((SELECT SUM(x.qty * x.unit_amount)
                        FROM bms_order_extra_lines x
                       WHERE x.tenant_id = o.tenant_id AND x.order_id = o.id), 0) AS extra_total,
            (SELECT COUNT(*) FROM bms_order_discounts d
              WHERE d.tenant_id = o.tenant_id AND d.order_id = o.id)::text AS discount_count,
            COALESCE((SELECT SUM(d.points_used) FROM bms_order_discounts d
                       WHERE d.tenant_id = o.tenant_id AND d.order_id = o.id
                         AND d.source = 'POINTS'), 0)::text AS redeemed_points,
            COALESCE((SELECT SUM(d.amount) FROM bms_order_discounts d
                        WHERE d.tenant_id = o.tenant_id AND d.order_id = o.id
                          AND d.source = 'MANUAL'), 0)::text AS manual_amount,
            o.discount_approved_by, o.discount_reason
       FROM bms_orders o
      WHERE o.tenant_id = $1 AND o.id = $2 AND o.location_id = $3
        AND o.restaurant_check_id = $4 AND o.status = 'PENDING'
      FOR UPDATE`,
    [input.tenantId, input.orderId, input.locationId, input.checkId]
  );
  if (!locked.rowCount) throw new RestaurantCheckError("บิลจองของโต๊ะไม่พร้อมคิดเงิน");
  const row = locked.rows[0];
  const customerId = input.customerId?.trim() || null;
  const couponCode = input.couponCode?.trim().toUpperCase() || null;
  const requestedPoints = Math.max(0, Math.floor(Number(input.pointsToRedeem ?? 0)));
  const manualDiscount = Math.max(0, Math.round(Number(input.manualDiscount ?? 0) * 100) / 100);

  // A failed payment leaves the frozen restaurant pricing on the same reserved order.  An exact
  // retry is safe; changing the member/benefits requires reopening a fresh pricing attempt rather
  // than consuming a second coupon or a second points ledger row.
  if (Number(row.discount_count) > 0 || Number(row.discount_amount) > 0 || row.coupon_code) {
    if ((row.customer_id ?? null) !== customerId
        || (row.coupon_code ?? null) !== couponCode
        || Number(row.redeemed_points) !== requestedPoints
        || Number(row.manual_amount) !== manualDiscount
        || (manualDiscount > 0 && (
          row.discount_approved_by !== (input.discountApprovedBy ?? null)
          || row.discount_reason !== (input.discountReason?.trim() || null)
        ))) {
      throw new RestaurantCheckError("บิลนี้ล็อกสิทธิ์สมาชิก/คูปอง/แต้มจากรอบรับชำระก่อนแล้ว กรุณาใช้ค่าเดิม");
    }
    return { amountDue: Number(row.total_amount), pointsUsed: Number(row.redeemed_points) };
  }

  let member: Awaited<ReturnType<typeof getMemberForOrderInTx>> = null;
  if (customerId) {
    member = await getMemberForOrderInTx(client, input.tenantId, customerId);
    if (!member?.memberNo) throw new RestaurantCheckError("ไม่พบสมาชิกนี้ในร้าน");
  }
  if (requestedPoints > 0 && !member?.memberNo) {
    throw new RestaurantCheckError("แลกแต้มได้เฉพาะลูกค้าที่เป็นสมาชิก");
  }
  if (manualDiscount > 0 && !(input.discountApprovedBy && input.discountReason?.trim())) {
    throw new RestaurantCheckError("ส่วนลดมือต้องมีผู้อนุมัติและเหตุผล");
  }

  const extraTotal = Number(row.extra_total ?? 0);
  const productSubtotal = Math.max(0, Math.round(
    (Number(row.total_amount) + Number(row.discount_amount ?? 0) - extraTotal) * 100
  ) / 100);
  let couponDiscount = 0;
  let appliedCouponId: string | null = null;
  let appliedCouponCode: string | null = null;
  if (couponCode) {
    const coupon = await applyCouponInTx(
      client, input.tenantId, couponCode, customerId, productSubtotal, input.locationId
    );
    if (!coupon.ok) throw new RestaurantCheckError(coupon.reason);
    couponDiscount = coupon.discount;
    appliedCouponId = coupon.couponId;
    appliedCouponCode = coupon.code;
  }
  const settings = await getLoyaltySettingsInTx(client, input.tenantId);
  const breakdown = composeDiscounts({
    settings,
    subtotal: productSubtotal,
    tier: member?.tier ?? null,
    couponDiscount,
    pointsRequested: requestedPoints,
    pointsAvailable: member?.pointsUsable ?? 0,
    manualDiscount,
  });
  if (manualDiscount > 0 && breakdown.manualDiscount !== manualDiscount) {
    throw new RestaurantCheckError(
      `ส่วนลดรวมเกินเพดาน ${settings.maxDiscountPct}% ของบิล — ส่วนลดมือลดได้สูงสุด ฿${breakdown.manualDiscount.toFixed(2)}`
    );
  }
  if (requestedPoints > 0 && breakdown.pointsUsed !== requestedPoints) {
    throw new RestaurantCheckError(
      (member?.pointsUsable ?? 0) < requestedPoints
        ? `แต้มไม่พอ (ขอแลก ${requestedPoints} แต้ม แต่ใช้ได้ ${member?.pointsUsable ?? 0} แต้ม)`
        : `แลกแต้มจำนวนนี้กับบิลนี้ไม่ได้ (ขั้นต่ำ ${settings.redeemMinPoints} แต้ม และต้องไม่เกินเพดานส่วนลด)`
    );
  }
  const totalAmount = Math.round((productSubtotal - breakdown.totalDiscount + extraTotal) * 100) / 100;
  await client.query(
    `UPDATE bms_orders
        SET customer_id = $3, total_amount = $4, discount_amount = $5,
            coupon_code = $6, coupon_id = $7, discount_approved_by = $8,
            discount_reason = $9, updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND status = 'PENDING'`,
    [input.tenantId, input.orderId, customerId, totalAmount, breakdown.totalDiscount,
      appliedCouponCode, appliedCouponId, input.discountApprovedBy ?? null,
      input.discountReason?.trim() || null]
  );
  await client.query(
    `UPDATE bms_restaurant_checks
        SET amount_due = $3, updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND current_order_id = $4
        AND status IN ('OPEN','CLOSING')`,
    [input.tenantId, input.checkId, totalAmount, input.orderId]
  );
  await reserveCustomerCouponInTx(client, input.tenantId, customerId, appliedCouponId, input.orderId);
  if (breakdown.pointsUsed > 0 && customerId) {
    const redeemed = await redeemPointsInTx(client, {
      tenantId: input.tenantId,
      customerId,
      orderId: input.orderId,
      points: breakdown.pointsUsed,
      discount: breakdown.pointsDiscount,
      actorUserId: input.actorUserId,
    });
    if (!redeemed.ok) throw new RestaurantCheckError(redeemed.reason);
  }
  const manualLabel = `ส่วนลดหน้าร้าน — ${input.discountReason?.trim() ?? ""}`.trim();
  await recordOrderDiscountsInTx(client, input.tenantId, input.orderId, [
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
  return { amountDue: totalAmount, pointsUsed: breakdown.pointsUsed };
}

/**
 * Quote a board-game POS bill through the same order path used at settlement.
 *
 * A board-game group can already own product lines on its tab.  Previewing only
 * the register cart makes percentage discounts, coupon minimums, wholesale
 * tiers and promotions disagree with settlement.  Running createOrderInTx in a
 * transaction that is always rolled back gives the counter the authoritative
 * combined product subtotal without leaving an order, reservation, coupon use,
 * points redemption or audit row behind.
 */
export async function previewBoardGamePosPricing(input: {
  tenantId: string;
  locationId: string;
  deviceId: string;
  shiftId: string;
  actorUserId: string;
  billingGroupId: string;
  lines: PosSaleLine[];
  customerId?: string | null;
  couponCode?: string | null;
  pointsToRedeem?: number | null;
  manualDiscount?: number | null;
  extraLines?: Array<{ label: string; qty?: number; unitAmount: number }> | null;
}): Promise<BoardGamePosPricingPreview> {
  const canonical = await canonicalizePosSaleLines(
    input.tenantId,
    input.locationId,
    input.lines,
    "RETAIL_POS"
  );
  if (!canonical.ok) {
    return {
      status: "INVALID_PACK", reason: `หน่วยขายของ ${canonical.sku} ไม่ถูกต้อง`,
      subtotal: null, amountDue: null, netTotal: null,
      tierDiscount: 0, tierLabel: null, couponDiscount: 0, couponError: null,
      pointsDiscount: 0, pointsUsed: 0, manualDiscount: 0, totalDiscount: 0,
      capped: false, cappedAt: 0, loyaltyEnabled: false, pointsWillEarn: null,
      pointsEarnBlock: null, redeemPointsPerUnit: 100, redeemBahtPerUnit: 10,
      redeemMinPoints: 100, member: null,
    };
  }

  const client = await getClient();
  let created: Awaited<ReturnType<typeof createOrderInTx>>;
  let boardGameTimeAmount = 0;
  let depositAvailable = 0;
  try {
    await beginTenantTx(client, input.tenantId, { editorId: input.actorUserId });
    const group = await client.query<{ amount_due: string }>(
      `SELECT amount_due FROM bms_board_game_billing_groups
        WHERE tenant_id = $1 AND id = $2 AND location_id = $3
          AND status = 'CLOSING'
        FOR UPDATE`,
      [input.tenantId, input.billingGroupId, input.locationId]
    );
    if (!group.rowCount) {
      await client.query("ROLLBACK");
      return {
        status: "NOT_FOUND", reason: "ไม่พบบิลบอร์ดเกมที่รอชำระในสาขานี้",
        subtotal: null, amountDue: null, netTotal: null,
        tierDiscount: 0, tierLabel: null, couponDiscount: 0, couponError: null,
        pointsDiscount: 0, pointsUsed: 0, manualDiscount: 0, totalDiscount: 0,
        capped: false, cappedAt: 0, loyaltyEnabled: false, pointsWillEarn: null,
        pointsEarnBlock: null, redeemPointsPerUnit: 100, redeemBahtPerUnit: 10,
        redeemMinPoints: 100, member: null,
      };
    }
    boardGameTimeAmount = Number(group.rows[0].amount_due);
    created = await createOrderInTx(client, {
      tenantId: input.tenantId,
      channel: POS_CHANNEL,
      items: canonical.items,
      locationId: input.locationId,
      posDeviceId: input.deviceId,
      posShiftId: input.shiftId,
      cashierUserId: input.actorUserId,
      editorId: input.actorUserId,
      idempotencyKey: `boardgame-preview:${crypto.randomUUID()}`,
      posSalesSurface: "RETAIL_POS",
      boardGameBillingGroupId: input.billingGroupId,
      customerId: input.customerId ?? null,
      couponCode: input.couponCode ?? null,
      pointsToRedeem: input.pointsToRedeem ?? null,
      extraLines: input.extraLines ?? null,
      manualDiscount: input.manualDiscount ?? null,
      // Preview proves arithmetic, not approval.  The sale adapter still checks
      // the distinct approver's PIN and permission immediately before commit.
      discountApprovedBy: Number(input.manualDiscount ?? 0) > 0
        ? input.actorUserId
        : null,
      discountReason: Number(input.manualDiscount ?? 0) > 0 ? "POS pricing preview" : null,
    });
    if (created.status === "CREATED") {
      const deposit = await boardGameReservationDepositAvailable(
        client, input.tenantId, input.billingGroupId,
      );
      depositAvailable = Math.min(Number(created.amountDue), deposit?.remaining ?? 0);
    }
    await client.query("ROLLBACK");
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    throw error;
  } finally {
    client.release();
  }

  const settings = await getLoyaltySettings(input.tenantId);
  const member = input.customerId ? await getMember(input.tenantId, input.customerId) : null;
  if (created.status !== "CREATED") {
    const reason = "reason" in created ? created.reason : `พรีวิวยอดไม่สำเร็จ (${created.status})`;
    return {
      status: created.status, reason,
      subtotal: null, amountDue: null, netTotal: null,
      tierDiscount: 0, tierLabel: null, couponDiscount: 0,
      couponError: created.status === "COUPON_INVALID" ? reason : null,
      pointsDiscount: 0, pointsUsed: 0, manualDiscount: 0, totalDiscount: 0,
      capped: false, cappedAt: 0, loyaltyEnabled: settings.enabled, pointsWillEarn: null,
      pointsEarnBlock: null, redeemPointsPerUnit: settings.redeemPointsPerUnit,
      redeemBahtPerUnit: settings.redeemBahtPerUnit, redeemMinPoints: settings.redeemMinPoints,
      member,
    };
  }

  const extraTotal = Math.round((input.extraLines ?? []).reduce(
    (sum, line) => sum + Number(line.unitAmount) * Number(line.qty ?? 1), 0
  ) * 100) / 100;
  const productSubtotal = Math.max(
    0,
    Math.round((created.subtotal - boardGameTimeAmount - extraTotal) * 100) / 100
  );
  const amountFor = (source: OrderDiscountLine["source"]) =>
    created.discountLines.find((line) => line.source === source)?.amount ?? 0;
  const tierLine = created.discountLines.find((line) => line.source === "TIER") ?? null;
  const earn = evaluatePointsEarn(settings, {
    netTotal: created.total,
    discountAmount: created.discount,
  });
  const isMember = Boolean(member?.memberNo);
  const cappedAt = Math.round(productSubtotal * (settings.maxDiscountPct / 100) * 100) / 100;
  return {
    status: "READY",
    reason: null,
    subtotal: productSubtotal,
    amountDue: Math.max(0, Math.round((created.amountDue - depositAvailable) * 100) / 100),
    netTotal: created.amountDue,
    grossAmountDue: created.amountDue,
    reservationDepositApplied: depositAvailable,
    tierDiscount: amountFor("TIER"),
    tierLabel: tierLine?.label ?? null,
    couponDiscount: amountFor("COUPON"),
    couponError: null,
    pointsDiscount: amountFor("POINTS"),
    pointsUsed: created.pointsUsed,
    manualDiscount: amountFor("MANUAL"),
    totalDiscount: created.discount,
    capped: created.discount >= cappedAt - 0.001 && cappedAt < productSubtotal,
    cappedAt,
    loyaltyEnabled: settings.enabled,
    pointsWillEarn: isMember ? earn.points : null,
    pointsEarnBlock: isMember ? earn.block : null,
    redeemPointsPerUnit: settings.redeemPointsPerUnit,
    redeemBahtPerUnit: settings.redeemBahtPerUnit,
    redeemMinPoints: settings.redeemMinPoints,
    member,
  };
}

/**
 * lot ที่ยังขายได้ = ยังไม่หมดอายุ ณ วันนี้
 * SKU ที่ยังไม่เคยบันทึก lot เลย (ยังไม่ backfill) → ปล่อยผ่าน ไม่บล็อกการขาย
 * แต่ถ้ามี lot แล้วและของที่ไม่หมดอายุไม่พอ → ปฏิเสธ ไม่ใช่ขายของหมดอายุออกไป
 */
async function checkSellableLots(
  tenantId: string,
  locationId: string,
  lines: Array<{ sku: string; size: string; qty: number }>
): Promise<{ ok: true } | { ok: false; sku: string; size: string; sellable: number; requested: number }> {
  for (const ln of lines) {
    const res = await query<{ lots: string; sellable: string }>(
      `SELECT count(*) AS lots,
              COALESCE(SUM(qty) FILTER (WHERE (expiry_date IS NULL OR expiry_date >= (now() AT TIME ZONE 'Asia/Bangkok')::date) AND ${usableLotSql('bms_inventory_lots')}), 0) AS sellable
         FROM bms_inventory_lots
        WHERE tenant_id = $1 AND location_id = $2 AND product_sku = $3 AND size = $4`,
      [tenantId, locationId, ln.sku, ln.size]
    );
    if (Number(res.rows[0]?.lots ?? 0) === 0) continue;
    const sellable = Number(res.rows[0]?.sellable ?? 0);
    if (sellable < ln.qty) {
      return { ok: false, sku: ln.sku, size: ln.size, sellable, requested: ln.qty };
    }
  }
  return { ok: true };
}

/**
 * ของออกจากร้านแล้ว: PAID → COMPLETED + ตัด current/reserved + จอง lot แบบ FEFO
 * ไม่ผ่าน PACKING/SHIPPED และไม่สร้าง shipment — หน้าร้านไม่มีอะไรให้ส่ง
 */
async function fulfilPosOrderInTx(
  client: PoolClient,
  tenantId: string,
  orderId: string,
  taxArgs: { locationId: string; deviceId: string | null; issuedBy: string; settings: TenantVatSettings }
): Promise<{ docNo: string | null; vat: PosReceiptVat | null; vatIssue: string | null; kitchenTickets: number }> {
  const ord = await client.query(
    `UPDATE bms_orders SET status = 'COMPLETED', updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND status = 'PAID'`,
    [tenantId, orderId]
  );
  if (ord.rowCount === 0) throw new Error("บิลไม่ได้อยู่สถานะ PAID — ตัดสต็อกไม่ได้");

  await client.query(
    `UPDATE bms_inventory inv
        SET current_stock  = current_stock  - oi.qty,
            reserved_stock = reserved_stock - oi.qty,
            updated_at = now()
       FROM (
         -- อ่านจาก view ไม่ใช่ bms_order_items ตรง ๆ (8.8) — บรรทัดที่เป็นสินค้าชุด
         -- ถูกแทนด้วยส่วนประกอบแล้ว · ถ้าอ่านตารางตรง ๆ จะไปลดสต็อกของเซ็ตซึ่งเป็น 0
         -- ตลอด แล้วชน CHECK (current_stock >= 0) กลางการปิดบิล
         SELECT tenant_id, location_id, product_sku, size, SUM(qty)::integer AS qty
           FROM bms_order_stock_lines WHERE tenant_id = $2 AND order_id = $1
          GROUP BY tenant_id, location_id, product_sku, size
       ) oi
      WHERE TRUE
        AND inv.tenant_id = oi.tenant_id
        AND inv.location_id = oi.location_id
        AND inv.product_sku = oi.product_sku
        AND inv.size = oi.size`,
    [orderId, tenantId]
  );

  // FEFO: หมดอายุใกล้สุดก่อน ข้าม lot ที่หมดอายุแล้ว
  // ตัดได้เท่าที่มี lot บันทึกไว้ — SKU ที่ยังไม่ backfill lot จะไม่มีแถวผูก
  // (ตรวจส่วนที่ยังไม่ผูกได้จาก query invariant ท้าย 7.85)
  // view ไม่ใช่ตารางตรง ๆ (8.8) — ส่วนประกอบของสินค้าชุดที่เป็นสินค้ามีล็อตต้องถูก
  // ตัดล็อตด้วย · ถ้าอ่านตารางตรง ๆ สต็อกจะลด (view ถูกใช้ข้างบนแล้ว) แต่ล็อตไม่ลด
  // แล้วยอดล็อตกับยอดสต็อกแยกกันเงียบ ๆ จนกว่าจะมีคนไปกระทบยอด
  // บิลโต๊ะตัดสินวันหมดอายุจากวันที่ส่งครัว ไม่ใช่วันที่จ่ายเงิน — โต๊ะที่นั่งข้ามเที่ยงคืน
  // ใช้วัตถุดิบไปแล้วตั้งแต่เมื่อวาน ถ้าใช้วันนี้ ล็อตที่เพิ่งหมดอายุจะทำให้คิดเงินไม่ได้
  const items = await client.query<{ id: string; location_id: string; product_sku: string; size: string; qty: number; used_on: string }>(
    `SELECT stock.order_item_id AS id, stock.location_id, stock.product_sku, stock.size, stock.qty,
            (COALESCE(sent.sent_at, now()) AT TIME ZONE 'Asia/Bangkok')::date::text AS used_on
       FROM bms_order_stock_lines stock
       LEFT JOIN bms_order_items sold ON sold.tenant_id = stock.tenant_id AND sold.id = stock.order_item_id
       LEFT JOIN bms_restaurant_check_items sent
         ON sent.tenant_id = sold.tenant_id AND sent.id = sold.restaurant_check_item_id AND sent.status = 'SENT'
      WHERE stock.tenant_id = $1 AND stock.order_id = $2
      ORDER BY used_on, stock.order_item_id, stock.product_sku, stock.size`,
    [tenantId, orderId]
  );
  for (const it of items.rows) {
    let remaining = it.qty;
    const tracked = await client.query(
      `SELECT 1 FROM bms_inventory_lots
        WHERE tenant_id = $1 AND location_id = $2 AND product_sku = $3 AND size = $4
        LIMIT 1`,
      [tenantId, it.location_id, it.product_sku, it.size]
    );
    const lots = await client.query<{ id: string; qty: number }>(
      `SELECT id, qty FROM bms_inventory_lots
        WHERE tenant_id = $1 AND location_id = $2 AND product_sku = $3 AND size = $4
          AND qty > 0 AND (expiry_date IS NULL OR expiry_date >= $5::date)
          AND ${usableLotSql('bms_inventory_lots')}
        ORDER BY expiry_date NULLS LAST, received_at
        FOR UPDATE`,
      [tenantId, it.location_id, it.product_sku, it.size, it.used_on]
    );
    for (const lot of lots.rows) {
      if (remaining <= 0) break;
      const take = Math.min(remaining, lot.qty);
      await client.query(
        `UPDATE bms_inventory_lots SET qty = qty - $3, updated_at = now()
          WHERE tenant_id = $1 AND id = $2`,
        [tenantId, lot.id, take]
      );
      await client.query(
        `INSERT INTO bms_order_item_lots (tenant_id, order_item_id, lot_id, qty)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (order_item_id, lot_id) DO UPDATE SET qty = bms_order_item_lots.qty + EXCLUDED.qty`,
        [tenantId, it.id, lot.id, take]
      );
      remaining -= take;
    }
    if (tracked.rowCount && remaining > 0) {
      throw new Error(`lot ที่ขายได้ไม่พอสำหรับ ${it.product_sku}/${it.size} (ขาด ${remaining})`);
    }
  }

  // ledger ใช้ SHIP เหมือนขายออนไลน์ = "ของออกจากร้านตามบิลนี้"
  // ไม่เพิ่มชนิดใหม่เพราะทุกรายงานที่นับยอดจ่ายออกต้องแก้ตาม — แยกหน้าร้าน/ออนไลน์
  // ด้วย bms_orders.channel = 'pos' แทน
  await recordOrderMovements(client, [orderId], "SHIP", "pos");
  const restaurantOrder = await client.query(
    `SELECT 1 FROM bms_orders
      WHERE tenant_id = $1 AND id = $2 AND restaurant_check_id IS NOT NULL`,
    [tenantId, orderId]
  );
  const kitchenTickets = restaurantOrder.rowCount
    ? 0
    : await enqueueKitchenTicketsInTx(client, tenantId, orderId);

  // ใบกำกับอย่างย่อออกในทรานแซกชันเดียวกับการปิดการขาย — บิลที่ตัดสต็อกแล้ว
  // แต่ไม่มีเลขเอกสารคือบิลที่อธิบายกับสรรพากรไม่ได้
  const issued = await issueAbbreviatedInvoiceInTx(client, {
    tenantId,
    orderId,
    locationId: taxArgs.locationId,
    deviceId: taxArgs.deviceId,
    issuedBy: taxArgs.issuedBy,
    settings: taxArgs.settings,
  });
  if (issued.status === "ISSUED" || issued.status === "ALREADY_ISSUED") {
    const doc = issued.document;
    return {
      docNo: doc.docNo,
      vat: {
        rate: doc.vatRate,
        taxableAmount: doc.taxableAmount,
        exemptAmount: doc.exemptAmount,
        vatAmount: doc.vatAmount,
        netBeforeVat: Math.round((doc.taxableAmount - doc.vatAmount + doc.exemptAmount) * 100) / 100,
        roundingAmount: doc.roundingAmount,
      },
      vatIssue: null,
      kitchenTickets,
    };
  }
  // ร้านที่ยังไม่จด VAT ขายได้ตามปกติ แค่ไม่มีใบกำกับ — ไม่ใช่ error
  if (issued.status === "NOT_VAT_REGISTERED") {
    // Freeze the exempt revenue bucket even without a tax document; later registration changes
    // must not make historical non-VAT sales indistinguishable from missing legacy snapshots.
    await applyOrderVatInTx(client, tenantId, orderId, taxArgs.settings);
    return { docNo: null, vat: null, vatIssue: null, kitchenTickets };
  }
  // ร้านจด VAT แล้วแต่สินค้ายังไม่ระบุประเภทภาษี = ออกใบไม่ได้ ต้องหยุดทั้งบิล
  throw new Error(
    issued.status === "VAT_CATEGORY_MISSING"
      ? `ออกใบกำกับไม่ได้: ยังไม่ได้ระบุประเภท VAT ของ ${issued.skus.join(", ")}`
      : `ออกใบกำกับไม่ได้: ${issued.status}`
  );
}

/**
 * Fill only unresolved VAT snapshots on a POS order that has not completed settlement yet.
 *
 * createOrder() commits the reserved PENDING order before finalizePosSale() takes payment and
 * issues its abbreviated invoice. If invoice issuance then rejects an UNKNOWN category, the
 * retry must keep the same order/idempotency key. A later product correction therefore has to
 * reach that still-unresolved order row or the safe replay path can never recover.
 *
 * Never overwrite V/N: those are authoritative sale-time snapshots. Never touch an issued
 * document either; this runs inside settlement before fulfilPosOrderInTx() issues one.
 */
async function refreshUnknownPosOrderVatInTx(
  client: PoolClient,
  tenantId: string,
  orderId: string,
): Promise<void> {
  await client.query(
    `UPDATE bms_order_items oi
        SET vat_category = product.vat_category
       FROM bms_products product
      WHERE oi.tenant_id = $1
        AND oi.order_id = $2
        AND oi.vat_category = 'UNKNOWN'
        AND product.tenant_id = oi.tenant_id
        AND product.sku = oi.product_sku
        AND product.vat_category IN ('V', 'N')`,
    [tenantId, orderId]
  );
}

export function validateOfflinePosTender(
  input: PosSaleInput,
  requestedPayments: PosPaymentInput[],
  nowMs = Date.now(),
  shiftOpenedAtMs?: number,
): string | null {
  if (!input.offlineTenderedAt) return null;
  const tenderedAt = new Date(input.offlineTenderedAt);
  const ageMs = nowMs - tenderedAt.getTime();
  if (!Number.isFinite(tenderedAt.getTime())) return "เวลาเก็บเงินออฟไลน์ไม่ถูกต้อง";
  if (ageMs < -5 * 60_000) return "เวลาเก็บเงินออฟไลน์อยู่ในอนาคต";
  if (
    Number.isFinite(shiftOpenedAtMs) &&
    tenderedAt.getTime() < Number(shiftOpenedAtMs) - 5 * 60_000
  ) return "เวลาเก็บเงินออฟไลน์อยู่ก่อนกะปัจจุบัน ห้ามลงยอดเข้ากะใหม่";
  if (
    input.mode === "DEPOSIT" || input.salesSurface !== "RETAIL_POS" ||
    Boolean(input.boardGameBillingGroupId)
  ) return "รองรับออฟไลน์เฉพาะการขายปลีกปกติ";
  if (requestedPayments.length !== 1 || requestedPayments[0]?.method !== "CASH") {
    return "รายการออฟไลน์ต้องรับเงินสดช่องทางเดียว";
  }
  if (
    input.customerId || input.couponCode || input.pointsToRedeem ||
    input.extraLines?.length || input.manualDiscount || input.discountApprovedBy ||
    input.creditApprovedBy || input.pharmacyApprovedAssessmentId ||
    input.pharmacistCounterAuthorization || input.pharmacyReviewAssessmentId
  ) return "รายการออฟไลน์ห้ามใช้สมาชิก แต้ม คูปอง ส่วนลด เครดิต หรือการอนุมัติพิเศษ";
  if (input.lines.some((line) =>
    Boolean(line.serials?.length || line.modifierCodes?.length || line.scaleBarcode)
  )) return "รายการออฟไลน์ไม่รองรับ serial, modifier หรือสินค้าชั่งน้ำหนัก";
  return null;
}

export function validateOfflinePosArchetype(
  businessArchetype: string | null | undefined,
): string | null {
  return businessArchetype === "pharmacy" ||
    businessArchetype === "restaurant" ||
    businessArchetype === "board_game_cafe"
    ? "โหมดออฟไลน์ยังไม่รองรับประเภทร้านนี้"
    : null;
}

export async function recordPosSale(input: PosSaleInput): Promise<PosSaleResult> {
  const { tenantId } = input;
  const requestHash = hashPosSaleRequest(input);
  const replayConflict = (): PosSaleResult => ({
    status: "PAYMENT_FAILED",
    reason: "คีย์คำขอนี้ถูกใช้กับรายละเอียดการขายอื่นแล้ว ให้ตรวจผลบิลเดิมก่อนส่งคำขอใหม่",
  });
  const isDeposit = input.mode === "DEPOSIT";
  if (input.idempotencyKey?.startsWith("retail-kiosk:") && !input.retailKioskSubmissionId)
    return { status: "PAYMENT_FAILED", reason: "คีย์คำขอ Kiosk ใช้ได้เฉพาะเส้นทางตรวจคำขอ" };
  if (input.retailKioskSubmissionId && (isDeposit || input.restaurantCheckId ||
    input.boardGameBillingGroupId || input.offlineTenderedAt || input.openItems?.length ||
    input.extraLines?.length || input.couponCode || Number(input.pointsToRedeem ?? 0) > 0 ||
    Number(input.manualDiscount ?? 0) > 0 || input.pharmacyApprovedAssessmentId ||
    input.pharmacistCounterAuthorization || input.payments.length !== 1 ||
    input.payments[0]?.method !== "CASH" ||
    (input.salesSurface ?? "RETAIL_POS") !== "RETAIL_POS" ||
    input.idempotencyKey !== `retail-kiosk:${input.retailKioskSubmissionId}`)) {
    return { status: "PAYMENT_FAILED", reason: "คำขอ Kiosk ค้าปลีกต้องขายผ่านบิล POS ปกติเท่านั้น" };
  }
  const boardGameBillingGroupId = input.boardGameBillingGroupId?.trim() || null;
  const parsedOpenItems = parsePosOpenItems(input.openItems);
  if (!parsedOpenItems.ok) return { status: "PAYMENT_FAILED", reason: parsedOpenItems.reason };
  const openItems = parsedOpenItems.items;
  if (openItems.length) {
    if (isDeposit || boardGameBillingGroupId || input.restaurantCheckId
      || (input.salesSurface ?? "RETAIL_POS") !== "RETAIL_POS" || input.offlineTenderedAt
      || input.payments.length !== 1 || input.payments[0].method !== "CASH"
      || input.couponCode || Number(input.pointsToRedeem ?? 0) > 0
      || Number(input.manualDiscount ?? 0) > 0 || input.pharmacyApprovedAssessmentId
      || input.pharmacistCounterAuthorization) {
      return { status: "PAYMENT_FAILED", reason: "ขายสินค้าชั่วคราวได้เฉพาะขายปลีกเงินสดเต็มจำนวน โดยไม่ใช้มัดจำหรือส่วนลด" };
    }
    if (!(await cashierHasPermission(tenantId, input.cashierUserId, "pos.open_item.sell"))) {
      return { status: "PAYMENT_FAILED", reason: "ไม่มีสิทธิ์ขายสินค้าชั่วคราว" };
    }
    const archetype = await query<{ business_archetype: string | null }>(
      `SELECT business_archetype FROM bms_store_profile WHERE tenant_id=$1`, [tenantId]
    );
    if (["restaurant", "board_game_cafe", "pharmacy"].includes(archetype.rows[0]?.business_archetype ?? "")) {
      return { status: "PAYMENT_FAILED", reason: "ร้านประเภทนี้ต้องขายผ่านรายการที่ตั้งค่าและตรวจสอบแล้ว" };
    }
  }
  if (isDeposit && boardGameBillingGroupId) {
    return { status: "DEPOSIT_INVALID", reason: "ค่าเล่นบอร์ดเกมต้องชำระเต็มจำนวน" };
  }

  const shiftRes = await query<{
    id: string;
    location_id: string;
    device_id: string;
    opened_at: string;
  }>(
    `SELECT id, location_id, device_id, opened_at FROM bms_pos_shifts
      WHERE tenant_id = $1 AND id = $2 AND status = 'OPEN'`,
    [tenantId, input.shiftId]
  );
  if (!shiftRes.rowCount) return { status: "SHIFT_NOT_OPEN" };
  const shift = shiftRes.rows[0];
  if (shift.device_id !== input.deviceId) return { status: "SHIFT_NOT_OPEN" };

  const key = input.idempotencyKey.trim();
  if (!key || key.length > 240) return { status: "PAYMENT_FAILED", reason: "idempotencyKey ไม่ถูกต้อง" };

  // ยิงซ้ำเพราะ response หายกลางทาง: COMPLETED คืนบิลเดิม ส่วน PENDING
  // เดิน settlement เดิมต่อได้โดยไม่สร้าง order/payment ซ้ำ
  if (!isDeposit) {
    const replay = await findSaleByIdempotencyKey(tenantId, input.deviceId, input.shiftId, key);
    if (replay) return storedPosSaleHashMatches(replay.requestHash, requestHash)
      ? replay.result : replayConflict();
  }

  const requestedPayments = input.payments
    .map((payment) => ({
      ...payment,
      amount: Math.round(Number(payment.amount) * 100) / 100,
      cashTendered: payment.cashTendered == null ? null : Math.round(Number(payment.cashTendered) * 100) / 100,
      ref: payment.ref?.trim() || null,
    }))
    .filter((payment) => Number.isFinite(payment.amount) && payment.amount > 0);
  if (input.offlineTenderedAt) {
    const profile = await query<{ business_archetype: string | null }>(
      `SELECT business_archetype FROM bms_store_profile WHERE tenant_id = $1`,
      [tenantId],
    );
    const archetypeProblem = validateOfflinePosArchetype(
      profile.rows[0]?.business_archetype,
    );
    if (archetypeProblem) {
      return { status: "OFFLINE_NOT_ALLOWED", reason: archetypeProblem };
    }
  }
  const offlineProblem = validateOfflinePosTender(
    input,
    requestedPayments,
    Date.now(),
    Date.parse(shift.opened_at),
  );
  if (offlineProblem) return { status: "OFFLINE_NOT_ALLOWED", reason: offlineProblem };
  // บิลที่ไม่มีวิธีชำระเลยคือบิลที่ไม่มีใครจ่าย — ยกเว้นทางเดียว: บิลค่าเล่นบอร์ดเกมที่
  // แพ็กเกจสมาชิกจ่ายให้ครบ (`9.92`) ยอดเป็น ฿0 จริง ๆ จึงไม่มีอะไรให้รับ · ปล่อยผ่านด่านนี้
  // แล้วให้ด่าน "ยอดชำระต้องเท่ายอดที่ต้องจ่าย" ตัดสินแทน — ส่งศูนย์มากับบิลที่ยังมียอดค้าง
  // จะตกเป็น PAYMENT_MISMATCH ตามความจริง ไม่ใช่ผ่านไปเงียบ ๆ
  if (requestedPayments.length === 0 && !input.boardGameBillingGroupId) {
    return { status: "PAYMENT_FAILED", reason: "ต้องระบุการชำระเงิน" };
  }
  if (isDeposit && requestedPayments.length !== 1) {
    return { status: "DEPOSIT_INVALID", reason: "มัดจำครั้งแรกรับได้ครั้งละ 1 วิธีชำระเงิน" };
  }
  if (isDeposit && requestedPayments[0]?.method === "STORE_CREDIT") {
    return { status: "DEPOSIT_INVALID", reason: "ยังไม่รองรับเครดิตร้านเป็นเงินมัดจำ" };
  }
  const invalidCash = requestedPayments.find(
    (payment) => payment.method === "CASH" && payment.cashTendered != null
      && (!Number.isFinite(payment.cashTendered) || payment.cashTendered < payment.amount)
  );
  if (invalidCash) return { status: "PAYMENT_FAILED", reason: "เงินสดที่รับมาต้องไม่น้อยกว่ายอดเงินสด" };
  const roundingSettings = await getVatSettings(tenantId);
  // An empty payment list can be legitimate when a member pass or reservation deposit covers the
  // whole bill, but it is not a cash tender and must not gain cash-rounding treatment.
  const cashOnly = requestedPayments.length > 0
    && requestedPayments.every((payment) => payment.method === "CASH");
  const applyCashRounding = (baseDue: number) => {
    const roundingAmount = cashOnly && roundingSettings.cashRounding !== "NONE"
      ? cashRoundingDelta(baseDue, roundingSettings.cashRounding)
      : 0;
    return {
      roundingAmount,
      amountDue: Math.round((baseDue + roundingAmount) * 100) / 100,
    };
  };

  // ราคา จำนวนชิ้นต่อ pack และไซซ์จริงมาจากฐานข้อมูลก่อนตรวจ serial เสมอ
  // ห้ามใช้ baseQty ที่ browser ส่งมาเป็น authority เพราะปลอมเป็น 1 เพื่อข้ามกฎได้
  const canonical = await canonicalizePosSaleLines(
    tenantId,
    shift.location_id,
    input.lines,
    input.restaurantCheckId ? "RESTAURANT_POS" : input.salesSurface ?? "RETAIL_POS",
    !!input.restaurantCheckId
  );
  if (!canonical.ok) return { status: "INVALID_PACK", sku: canonical.sku, packCode: canonical.packCode };
  if (input.offlineTenderedAt && canonical.offlineRestrictedSku) {
    return {
      status: "OFFLINE_NOT_ALLOWED",
      reason: `สินค้า ${canonical.offlineRestrictedSku} ต้องขายขณะเชื่อมต่อระบบ เนื่องจากมีวิธีตัดสต็อกหรือขั้นตอนเฉพาะ`,
    };
  }
  const items = canonical.items;
  if (items.length === 0 && !boardGameBillingGroupId && !openItems.length) return { status: "EMPTY" };

  // ---- เลขเครื่อง (8.3) ----
  // ตรวจก่อนเรียก createOrder โดยตั้งใจ: ล้มตรงนี้ยังไม่มีสต็อกถูกตัด ไม่มีแต้มถูกหัก
  // ไม่มีคูปองถูกนับ · จำนวนที่ต้องมีใช้ canonical pack conversion ด้านบน
  if (!isDeposit) {
    const serialCheck = await validatePosSaleSerials(tenantId, canonical.serialLines);
    if (serialCheck) return serialCheck;
  }

  // ---- บัตรของขวัญ / เครดิตร้าน (8.9) ----
  // ตรวจก่อนสร้างบิลเช่นเดียวกับเลขเครื่อง: บัตรผิด/ยอดไม่พอ ต้องล้มก่อนตัดสต็อก
  // การหักจริงเกิดในทรานแซกชันที่ปิดการขาย (finalizePosSale) พร้อม FOR UPDATE
  for (const payment of input.payments) {
    if (payment.method !== "STORE_CREDIT") continue;
    const code = (payment.ref ?? "").trim();
    if (!code) return { status: "PAYMENT_FAILED", reason: "จ่ายด้วยบัตรต้องระบุโค้ดบัตร" };
    const credit = await findStoreCredit(tenantId, code);
    if (!credit) return { status: "CREDIT_INVALID", reason: "ไม่พบบัตรนี้", code };
    if (credit.status !== "ACTIVE") return { status: "CREDIT_INVALID", reason: "บัตรนี้ใช้ไม่ได้แล้ว", code };
    if (credit.expiresAt && new Date(credit.expiresAt).getTime() <= Date.now()) {
      return { status: "CREDIT_INVALID", reason: "บัตรนี้หมดอายุแล้ว", code };
    }
    if (credit.balance + 0.001 < payment.amount) {
      return { status: "CREDIT_INSUFFICIENT", code, balance: credit.balance, requested: payment.amount };
    }
  }

  // ---- ขายเชื่อ (9.30) ----
  // ด่านแรกก่อนสร้างบิลด้วยเหตุผลเดียวกับบัตรของขวัญ: เกินวงเงินต้องล้มก่อนตัดสต็อก
  // ไม่ใช่หลังจากที่ของถูกจองไปแล้ว · การตัดสินใจจริงเกิดซ้ำใน chargeArInTx พร้อม
  // FOR UPDATE เพราะสองเครื่องขายเชื่อให้ลูกค้าคนเดียวกันพร้อมกันได้
  const arAmount = Math.round(
    requestedPayments
      .filter((payment) => payment.method === "CREDIT")
      .reduce((sum, payment) => sum + payment.amount, 0) * 100
  ) / 100;
  if (arAmount > 0) {
    if (isDeposit) {
      return { status: "DEPOSIT_INVALID", reason: "มัดจำเป็นการรับเงิน ไม่ใช่การขายเชื่อ" };
    }
    // หนี้ที่ไม่รู้ว่าใครเป็นหนี้ไม่ใช่ลูกหนี้ — walk-in ขายเชื่อไม่ได้
    if (!input.customerId) {
      return {
        status: "AR_NOT_ALLOWED",
        code: "NO_CUSTOMER",
        reason: "ขายเชื่อต้องระบุลูกค้าก่อน",
      };
    }
    const verdict = await precheckArCharge(tenantId, input.customerId, arAmount);
    if (!verdict.ok) {
      return { status: "AR_NOT_ALLOWED", code: verdict.code, reason: verdict.reason };
    }
  }

  // A kiosk proposal reserves the basket before the cashier can correct a rejected cash
  // amount. Bind every other field now and the full tender in the payment transaction.
  const reservationHash = input.retailKioskSubmissionId
    ? hashKioskReservation(input) : requestHash;
  const existing = await findPosOrderByIdempotencyKey(tenantId, input.deviceId, input.shiftId, key);
  if (existing) {
    // Kitchen rounds reserve stock before there is a sale request. The locked CLOSING
    // claim below must still own this exact order before we can stamp its first digest.
    const kitchenReservation = !isDeposit && !boardGameBillingGroupId && input.restaurantCheckId &&
      input.restaurantSettlementAttemptId && existing.restaurantCheckId === input.restaurantCheckId &&
      existing.status === "PENDING" && existing.requestHash === null;
    if (!kitchenReservation && !storedPosSaleHashMatches(existing.requestHash, requestHash) &&
        !(existing.status === "PENDING" && storedPosSaleHashMatches(existing.requestHash, reservationHash)))
      return replayConflict();
    if (isDeposit) {
      if (existing.status !== "PENDING") {
        return { status: "DEPOSIT_INVALID", reason: `คีย์บิลนี้ถูกใช้กับสถานะ ${existing.status} แล้ว` };
      }
      return takeInitialPosDeposit({ input, shift, orderId: existing.orderId, payments: requestedPayments });
    }
    if (existing.status !== "PENDING" && existing.status !== "PAID") {
      return { status: "PAYMENT_FAILED", reason: `คีย์บิลนี้ถูกใช้กับสถานะ ${existing.status} แล้ว` };
    }
    const deposit = boardGameBillingGroupId
      ? await boardGameReservationDepositAvailable({ query }, tenantId, boardGameBillingGroupId)
      : null;
    const depositCredit = Math.min(existing.amountDue, deposit?.remaining ?? 0);
    const rounded = applyCashRounding(Math.max(0, existing.amountDue - depositCredit));
    const paid = Math.round(requestedPayments.reduce((sum, payment) => sum + payment.amount, 0) * 100) / 100;
    if (Math.abs(paid - rounded.amountDue) > 0.01) {
      return { status: "PAYMENT_MISMATCH", expected: rounded.amountDue, received: paid };
    }
    return finalizePosSale({
      input, shift, orderId: existing.orderId,
      amountDue: Math.round((existing.amountDue + rounded.roundingAmount) * 100) / 100,
      payments: requestedPayments, replayed: true, serialLines: canonical.serialLines,
      roundingAmount: rounded.roundingAmount,
      reservationDepositCredit: deposit && depositCredit > 0
        ? { ...deposit, amount: Math.min(
          Math.round((existing.amountDue + rounded.roundingAmount) * 100) / 100,
          deposit.remaining,
        ) }
        : null,
    });
  }

  let lotLines: Array<{ sku: string; size: string; qty: number }>;
  try {
    const effects = await Promise.all(items.map((item) =>
      resolveStockConsumptionInTx({ query }, tenantId, {
        sku: item.sku,
        size: item.size,
        qty: item.qty,
        packCode: item.packCode,
        modifierCodes: item.modifierCodes,
      })
    ));
    const grouped = new Map<string, { sku: string; size: string; qty: number }>();
    for (const effect of effects) {
      for (const line of effect.lines) {
        const lineKey = `${line.sku}\u0000${line.size}`;
        const current = grouped.get(lineKey);
        if (current) current.qty += line.qty;
        else grouped.set(lineKey, { sku: line.sku, size: line.size, qty: line.qty });
      }
    }
    lotLines = [...grouped.values()];
  } catch (error) {
    return { status: "PAYMENT_FAILED", ...stockRuleRefusal(error) };
  }
  const lotCheck = await checkSellableLots(tenantId, shift.location_id, lotLines);
  if (!lotCheck.ok) {
    return {
      status: "LOT_EXPIRED_OR_SHORT",
      sku: lotCheck.sku,
      size: lotCheck.size,
      sellable: lotCheck.sellable,
      requested: lotCheck.requested,
    };
  }

  // ประตูกฎการขายยา + จองสต็อก อยู่ใน createOrder ทั้งคู่ — POS ไม่ทำเอง
  const created = await createOrder({
    tenantId,
    channel: POS_CHANNEL,
    entryOrigin: !input.restaurantCheckId && !boardGameBillingGroupId ? "POS_STAFF" : undefined,
    items,
    locationId: shift.location_id,
    posDeviceId: shift.device_id,
    posShiftId: shift.id,
    cashierUserId: input.cashierUserId,
    idempotencyKey: key,
    posSaleRequestHash: reservationHash,
    posSalesSurface: input.restaurantCheckId ? "RESTAURANT_POS" : input.salesSurface ?? "RETAIL_POS",
    restaurantCheckId: input.restaurantCheckId ?? null,
    boardGameBillingGroupId,
    editorId: input.cashierUserId,
    couponCode: input.couponCode ?? null,
    customerId: input.customerId ?? null,
    pointsToRedeem: input.pointsToRedeem ?? null,
    extraLines: input.extraLines ?? null,
    openItems,
    manualDiscount: input.manualDiscount ?? null,
    discountApprovedBy: input.discountApprovedBy ?? null,
    discountReason: input.discountReason ?? null,
    pharmacyApprovedAssessmentId: input.pharmacyApprovedAssessmentId ?? null,
    pharmacistCounterAuthorization: input.pharmacistCounterAuthorization ?? null,
    // ปิดเฉพาะเมื่อการอนุมัติที่เคาน์เตอร์ถูกใช้จริง (createOrder เช็คซ้ำเอง)
    pharmacySupersededAssessmentId: input.pharmacyReviewAssessmentId ?? null,
  }).catch(async (err: any) => {
    // ชนคีย์กันบิลซ้ำ = อีกคำขอสร้างบิลเดียวกันไปแล้ว (23505 = unique_violation)
    if (err?.code === "23505") return null;
    throw err;
  });

  if (created === null) {
    if (!isDeposit) {
      const again = await findSaleByIdempotencyKey(tenantId, input.deviceId, input.shiftId, key);
      if (again) return storedPosSaleHashMatches(again.requestHash, requestHash)
        ? again.result : replayConflict();
    }
    const pending = await findPosOrderByIdempotencyKey(tenantId, input.deviceId, input.shiftId, key);
    if (pending && !storedPosSaleHashMatches(pending.requestHash, requestHash) &&
        !(pending.status === "PENDING" && storedPosSaleHashMatches(pending.requestHash, reservationHash)))
      return replayConflict();
    if (pending && ["PENDING", "PAID"].includes(pending.status)) {
      if (isDeposit) {
        if (pending.status !== "PENDING") {
          return { status: "DEPOSIT_INVALID", reason: `คีย์บิลนี้ถูกใช้กับสถานะ ${pending.status} แล้ว` };
        }
        return takeInitialPosDeposit({ input, shift, orderId: pending.orderId, payments: requestedPayments });
      }
      const deposit = boardGameBillingGroupId
        ? await boardGameReservationDepositAvailable({ query }, tenantId, boardGameBillingGroupId)
        : null;
      const depositCredit = Math.min(pending.amountDue, deposit?.remaining ?? 0);
      const rounded = applyCashRounding(Math.max(0, pending.amountDue - depositCredit));
      const paid = Math.round(requestedPayments.reduce((sum, payment) => sum + payment.amount, 0) * 100) / 100;
      if (Math.abs(paid - rounded.amountDue) > 0.01) {
        return { status: "PAYMENT_MISMATCH", expected: rounded.amountDue, received: paid };
      }
      return finalizePosSale({
        input, shift, orderId: pending.orderId,
        amountDue: Math.round((pending.amountDue + rounded.roundingAmount) * 100) / 100,
        payments: requestedPayments, replayed: true, serialLines: canonical.serialLines,
        roundingAmount: rounded.roundingAmount,
        reservationDepositCredit: deposit && depositCredit > 0
          ? { ...deposit, amount: Math.min(
            Math.round((pending.amountDue + rounded.roundingAmount) * 100) / 100,
            deposit.remaining,
          ) }
          : null,
      });
    }
    return { status: "PAYMENT_FAILED", reason: "คีย์บิลซ้ำแต่สถานะเดิมไม่สามารถทำต่อได้" };
  }
  if (created.status !== "CREATED") return created as PosSaleResult;

  const orderId = created.orderId;
  if (isDeposit) {
    const taken = await takeInitialPosDeposit({
      input,
      shift,
      orderId,
      payments: requestedPayments,
    });
    if (taken.status !== "DEPOSIT_TAKEN") {
      // createOrder จองสต็อกและอาจใช้คูปอง/แต้มไว้แล้ว ต้องคืนทุกอย่างถ้ารับมัดจำไม่ได้
      await cancelOrder(tenantId, orderId);
    }
    // ไม่ต้องประทับใบอนุมัติที่นี่ — createOrder ทำในทรานแซกชันของตัวเองแล้ว
    // หมายเหตุที่ตั้งใจ: มัดจำที่รับไม่สำเร็จถูก cancelOrder แต่ใบอนุมัติยังนับว่าใช้แล้ว
    // ลูกค้าต้องให้เภสัชกรตรวจใหม่ — เลือกทางที่เข้มกว่าไว้ก่อน เพราะทางกลับกัน
    // (คืนใบอนุมัติเมื่อยกเลิกบิล) เปิดช่องให้ยกเลิกเพื่อเอาใบอนุมัติกลับมาใช้ซ้ำ
    return taken;
  }
  const deposit = boardGameBillingGroupId
    ? await boardGameReservationDepositAvailable({ query }, tenantId, boardGameBillingGroupId)
    : null;
  const depositCredit = Math.min(created.amountDue, deposit?.remaining ?? 0);
  const rounded = applyCashRounding(Math.max(0, created.amountDue - depositCredit));
  const amountToCollect = rounded.amountDue;
  const amountDue = Math.round((created.amountDue + rounded.roundingAmount) * 100) / 100;

  // ปัดเศษเงินสด (7.95) — เฉพาะบิลที่จ่ายสดล้วน เพราะบัตร/QR รับเต็มจำนวนได้อยู่แล้ว
  // ยอดปัดเก็บแยกบนบิล ไม่ใช่ส่วนลด จึงไม่แตะฐาน VAT (ตรงกับบรรทัด
  // "ยอดเงินปัดเศษ" บนใบกำกับจริงที่ใช้อ้างอิง)
  const paid = Math.round(requestedPayments.reduce((sum, payment) => sum + payment.amount, 0) * 100) / 100;
  if (Math.abs(paid - amountToCollect) > 0.01) {
    // The kiosk proposal owns a stable sale key. Keep its PENDING reservation so
    // the cashier can correct the tender and replay that same order exactly once.
    // Cancelling here would consume the key and strand an ACCEPTED proposal.
    if (!input.retailKioskSubmissionId) await cancelOrder(tenantId, orderId);
    return {
      status: "PAYMENT_MISMATCH",
      expected: amountToCollect,
      received: paid,
      subtotal: created.subtotal,
      discount: created.discount,
      pointsUsed: created.pointsUsed,
    };
  }
  const sold = await finalizePosSale({
    input, shift, orderId, amountDue, payments: requestedPayments, replayed: false,
    serialLines: canonical.serialLines,
    roundingAmount: rounded.roundingAmount,
    reservationDepositCredit: deposit && depositCredit > 0
      ? { ...deposit, amount: Math.min(amountDue, deposit.remaining) }
      : null,
  });
  if (sold.status === "SERIAL_ALREADY_SOLD") {
    // createOrder จองสต็อกใน transaction ก่อนหน้าไว้แล้ว คู่แข่งอาจขาย serial
    // เดียวกันระหว่าง precheck กับ commit; ยกเลิกบิลใหม่เพื่อไม่ทิ้ง reserved_stock ค้าง
    await cancelOrder(tenantId, orderId);
  }

  // ทบทวนชั้นสมาชิกหลังบิลปิด (7.96) — นอกทรานแซกชันโดยตั้งใจ ล้มได้ไม่กระทบ
  // การขายที่เกิดขึ้นแล้ว · ถ้ารอ cron รายเดือน ลูกค้าที่ซื้อครบเกณฑ์วันนี้จะยัง
  // ไม่ได้ส่วนลดชั้นใหม่ในบิลถัดไป ซึ่งเป็นเรื่องที่พนักงานหน้าร้านต้องมาอธิบาย
  if (sold.status === "SOLD" && input.customerId) {
    void reviewMemberTier(input.tenantId, input.customerId).catch((e) =>
      console.error("[POS] ทบทวนชั้นสมาชิกหลังขายไม่สำเร็จ", input.customerId, e)
    );
  }
  // ปิดเคสในคิวที่ถูกแทนที่ด้วยการอนุมัติที่เคาน์เตอร์ (9.29) เกิดในทรานแซกชันของ
  // createOrder แล้ว (closeAssessmentSupersededByCounterInTx) — ที่นี่เคยยิงแบบ
  // best-effort หลัง commit ซึ่งปิดเคสที่คิวเพิ่งอนุมัติไม่ได้ (ไม่รับสถานะ APPROVED)
  // แล้วทิ้งใบอนุมัติที่ยังใช้ขายตะกร้าเดิมได้อีกใบไว้เงียบ ๆ

  // การประทับว่าใบอนุมัติถูกใช้แล้ว ย้ายไปอยู่ในทรานแซกชันของ createOrder แล้ว
  // (markAssessmentOrderCreatedInTx) — ที่นี่เคยยิงแบบ fire-and-forget หลัง commit
  // ซึ่งถ้าล้ม ใบอนุมัติจะยังใช้ซ้ำได้ทั้งที่ของออกจากคลังไปแล้ว

  return sold;
}

async function takeInitialPosDeposit(args: {
  input: PosSaleInput;
  shift: { id: string; location_id: string; device_id: string };
  orderId: string;
  payments: PosPaymentInput[];
}): Promise<PosSaleResult> {
  const payment = args.payments[0];
  if (!payment) return { status: "DEPOSIT_INVALID", reason: "ต้องระบุยอดมัดจำ" };

  const result = await takeDeposit({
    tenantId: args.input.tenantId,
    orderId: args.orderId,
    amount: payment.amount,
    method: payment.method,
    deviceId: args.input.deviceId,
    shiftId: args.shift.id,
    expectedLocationId: args.shift.location_id,
    customerNote: args.input.depositCustomerNote ?? null,
    dueAt: args.input.depositDueAt ?? null,
    createdBy: args.input.cashierUserId,
    idempotencyKey: args.input.idempotencyKey,
  });
  if (result.status !== "TAKEN") {
    return { status: "DEPOSIT_INVALID", reason: result.reason };
  }
  return {
    status: "DEPOSIT_TAKEN",
    orderId: args.orderId,
    saleLocationId: args.shift.location_id,
    posDeviceId: args.input.deviceId,
    shiftId: args.shift.id,
    total: result.deposit.totalAmount,
    deposit: result.deposit,
    replayed: Boolean(result.replayed),
  };
}

async function finalizePosSale(args: {
  input: PosSaleInput;
  shift: { id: string; location_id: string; device_id: string };
  orderId: string;
  amountDue: number;
  payments: PosPaymentInput[];
  replayed: boolean;
  /** SKU/size/จำนวนที่ resolve จากฐานข้อมูลแล้ว ใช้บังคับ serial ใน transaction */
  serialLines?: CanonicalPosSerialLine[];
  /** เก็บพร้อม payment/stock/tax ใน transaction เดียวกัน */
  roundingAmount?: number;
  /**
   * ยอดที่บิลนี้ "เคยรับไว้แล้ว" อย่างถูกต้อง — ใช้กับบิลมัดจำเท่านั้น (9.0)
   *
   * ปกติบิลค้างที่มีรายการชำระเงินอยู่แล้วถือว่าน่าสงสัยและถูกปฏิเสธ (กันการรับเงิน
   * ซ้ำจากบิลเดิม) · บิลมัดจำมีเงินมัดจำอยู่จริงตามการออกแบบ จึงต้องบอกยอดที่คาดไว้
   * มาด้วย แล้วด่านนี้เปลี่ยนจาก "ห้ามมีเลย" เป็น "ต้องมีเท่าที่บอกมาพอดี"
   * — ยังจับกรณีมีรายการเกินมาได้เหมือนเดิม
   */
  alreadyPaid?: number;
  /**
   * ปิดมัดจำใน transaction เดียวกับเงิน/สต็อก/ภาษี พร้อม re-stamp ผู้ส่งมอบจริง
   * ค่า expected ใช้จับ add/settle ที่ชนกัน ไม่ให้คำขอเก่าปิดยอดใหม่เงียบ ๆ
   */
  depositSettlement?: { expectedDepositPaid: number; expectedTotal: number };
  reservationDepositCredit?: {
    reservationId: string; sourcePaymentId: string; remaining: number; amount: number;
  } | null;
}): Promise<PosSaleResult> {
  const { input, shift, orderId, amountDue, payments, replayed } = args;
  const vatSettings = await getVatSettings(input.tenantId);
  const client = await getClient();
  try {
    await beginTenantTx(client, input.tenantId, { editorId: input.cashierUserId });
    const shiftLock = await client.query(
      `SELECT 1 FROM bms_pos_shifts
        WHERE tenant_id = $1 AND id = $2 AND device_id = $3 AND status = 'OPEN'
        FOR UPDATE`,
      [input.tenantId, shift.id, input.deviceId]
    );
    if (!shiftLock.rowCount) throw new Error("กะถูกปิดแล้วก่อนบันทึกการขาย");

    // Board-game lock order is session -> billing group -> order everywhere.  Close/cancel already
    // use that order; locking the order first here let one transaction hold the order while waiting
    // for a group whose closer held it while waiting for that order (deadlock).  The session lock
    // also serializes two registers settling different groups of the same visit.
    let lockedBoardGameSessionId: string | null = null;
    if (input.boardGameBillingGroupId) {
      const owner = await client.query<{
        session_id: string;
        status: string;
        current_order_id: string | null;
      }>(
        `SELECT session_id, status, current_order_id
           FROM bms_board_game_billing_groups
          WHERE tenant_id = $1 AND id = $2 AND location_id = $3`,
        [input.tenantId, input.boardGameBillingGroupId, shift.location_id]
      );
      if (!owner.rowCount) throw new Error("ไม่พบกลุ่มบิลบอร์ดเกมในสาขาของเครื่องนี้");
      lockedBoardGameSessionId = owner.rows[0].session_id;
      const sessionLock = await client.query(
        `SELECT 1 FROM bms_board_game_sessions
          WHERE tenant_id = $1 AND id = $2 AND location_id = $3
          FOR UPDATE`,
        [input.tenantId, lockedBoardGameSessionId, shift.location_id]
      );
      if (!sessionLock.rowCount) throw new Error("ไม่พบ session ของกลุ่มบิลบอร์ดเกม");

      const boardGameGroup = await client.query<{ status: string }>(
        `SELECT status
           FROM bms_board_game_billing_groups
          WHERE tenant_id = $1 AND id = $2 AND location_id = $3
            AND session_id = $4
            AND (
              (status = 'CLOSING' AND current_order_id IS NULL)
              OR (status = 'PAID' AND current_order_id = $5)
            )
          FOR UPDATE`,
        [input.tenantId, input.boardGameBillingGroupId, shift.location_id,
          lockedBoardGameSessionId, orderId]
      );
      if (!boardGameGroup.rowCount) {
        throw new Error("บิลบอร์ดเกมไม่พร้อมรับชำระหรือถูกบิลอื่นชำระแล้ว");
      }

      // Defensive exit guard for data created before 9.94. New holds cannot be added once a
      // session is CLOSING, but an old HELD row must still block the payment that would end the
      // final group and release the table.
      if (boardGameGroup.rows[0].status === "CLOSING") {
        const otherUnfinished = await client.query(
          `SELECT 1 FROM bms_board_game_billing_groups
            WHERE tenant_id = $1 AND session_id = $2 AND id <> $3
              AND status IN ('OPEN','CLOSING')
            LIMIT 1`,
          [input.tenantId, lockedBoardGameSessionId, input.boardGameBillingGroupId]
        );
        if (!otherUnfinished.rowCount) {
          const heldDocument = await client.query(
            `SELECT 1 FROM bms_board_game_identity_holds
              WHERE tenant_id = $1 AND session_id = $2 AND status = 'HELD'
              LIMIT 1`,
            [input.tenantId, lockedBoardGameSessionId]
          );
          if (heldDocument.rowCount) {
            throw new Error("กรุณาคืนบัตรที่รับไว้ให้ลูกค้าก่อนชำระบิลสุดท้าย");
          }
        }
      }
    }

    if (args.depositSettlement) {
      const deposit = await client.query<{ deposit_paid: string; total_amount: string }>(
        `SELECT deposit_paid, total_amount
           FROM bms_pos_deposits
          WHERE tenant_id = $1 AND order_id = $2 AND status = 'OPEN'
            AND location_id = $3
          FOR UPDATE`,
        [input.tenantId, orderId, shift.location_id]
      );
      const row = deposit.rows[0];
      if (!row) throw new Error("ไม่พบมัดจำที่เปิดอยู่ในสาขาของเครื่องนี้");
      if (
        Math.abs(Number(row.deposit_paid) - args.depositSettlement.expectedDepositPaid) > 0.01
        || Math.abs(Number(row.total_amount) - args.depositSettlement.expectedTotal) > 0.01
      ) {
        throw new Error("ยอดมัดจำเปลี่ยนระหว่างรับชำระ กรุณาโหลดรายการใหม่");
      }

      const stamped = await client.query(
        `UPDATE bms_orders
            SET pos_device_id = $3, pos_shift_id = $4, cashier_user_id = $5, updated_at = now()
          WHERE tenant_id = $1 AND id = $2 AND status = 'PENDING'`,
        [input.tenantId, orderId, input.deviceId, shift.id, input.cashierUserId]
      );
      if (!stamped.rowCount) throw new Error("บิลมัดจำไม่ได้อยู่สถานะรอชำระ");
    }

    const orderLock = await client.query<{
      status: string;
      total_amount: string;
      shipping_fee: string | null;
      rounding_amount: string | null;
      board_game_billing_group_id: string | null;
      idempotency_key: string | null;
    }>(
      `SELECT status, total_amount, shipping_fee, rounding_amount, board_game_billing_group_id,
              idempotency_key
         FROM bms_orders
        WHERE tenant_id = $1 AND id = $2 AND pos_shift_id = $3
          AND pos_device_id = $4 AND cashier_user_id = $5
        FOR UPDATE`,
      [input.tenantId, orderId, shift.id, input.deviceId, input.cashierUserId]
    );
    if (!orderLock.rowCount) throw new Error("บิลไม่ตรงกับเครื่อง กะ หรือพนักงานผู้ขาย");
    const current = orderLock.rows[0];
    // A register on shop Wi-Fi can resend a sale while the first copy is still settling. The copy
    // that waited on this row lock then finds its own bill COMPLETED. It answers with that bill
    // (the catch below checks the request digest), exactly as the replay check at the top of
    // recordPosSale() would a moment later. A bill owned by another key keeps the refusal below.
    if (current.status === "COMPLETED" && current.idempotency_key === input.idempotencyKey.trim()) {
      throw new PosSaleSettledByOverlapError();
    }
    if (input.offlineTenderedAt) {
      const offlineStamp = await client.query(
        `UPDATE bms_orders
            SET pos_offline_tendered_at = COALESCE(pos_offline_tendered_at, $3::timestamptz),
                pos_offline_synced_at = COALESCE(pos_offline_synced_at, now()),
                updated_at = now()
          WHERE tenant_id = $1 AND id = $2
            AND (pos_offline_tendered_at IS NULL
              OR pos_offline_tendered_at = $3::timestamptz)`,
        [input.tenantId, orderId, input.offlineTenderedAt],
      );
      if (!offlineStamp.rowCount) {
        throw new Error("เวลาเก็บเงินออฟไลน์ไม่ตรงกับคำขอเดิม");
      }
    }
    if (input.restaurantCheckId) {
      if (!input.restaurantSettlementAttemptId) {
        throw new Error("บิลโต๊ะไม่มี settlement claim");
      }
      const restaurantCheck = await client.query(
        `SELECT 1 FROM bms_restaurant_checks
          WHERE tenant_id = $1 AND id = $2 AND location_id = $3
            AND current_order_id = $4 AND status = 'CLOSING'
            AND settlement_attempt_id = $5
          FOR UPDATE`,
        [input.tenantId, input.restaurantCheckId, shift.location_id, orderId,
          input.restaurantSettlementAttemptId]
      );
      if (!restaurantCheck.rowCount) {
        throw new Error("บิลโต๊ะไม่ได้ถือ settlement claim นี้แล้ว");
      }
      if (input.customerId) {
        // The reservation was created when the kitchen round was sent, before the cashier knew
        // which member was paying. Stamp the tenant-owned customer under the same order/check locks
        // and transaction that takes payment, awards points, and closes the table.
        const stampedCustomer = await client.query(
          `UPDATE bms_orders o
              SET customer_id = $3, updated_at = now()
            WHERE o.tenant_id = $1 AND o.id = $2
              AND (o.customer_id IS NULL OR o.customer_id = $3)
              AND EXISTS (
                SELECT 1 FROM bms_customers c
                 WHERE c.tenant_id = o.tenant_id AND c.id = $3
                   AND c.deleted_at IS NULL AND c.member_no IS NOT NULL
              )`,
          [input.tenantId, orderId, input.customerId]
        );
        if (!stampedCustomer.rowCount) {
          throw new RestaurantCheckError("ไม่สามารถผูกสมาชิกกับบิลโต๊ะนี้ได้ กรุณาค้นหาและเลือกใหม่");
        }
      }
    }
    if (input.boardGameBillingGroupId) {
      if (current.board_game_billing_group_id !== input.boardGameBillingGroupId.toLowerCase()) {
        throw new Error("บิลไม่ตรงกับกลุ่มบิลบอร์ดเกมที่เลือก");
      }
    } else if (current.board_game_billing_group_id) {
      throw new Error("บิลนี้ต้องระบุกลุ่มบิลบอร์ดเกมก่อนรับชำระ");
    }
    if (input.restaurantCheckId || input.retailKioskSubmissionId) {
      const digest = hashPosSaleRequest(input);
      const bound = await client.query(
        `UPDATE bms_orders SET pos_sale_request_hash = $3
          WHERE tenant_id = $1 AND id = $2 AND status = 'PENDING'
            AND restaurant_check_id IS NOT DISTINCT FROM $4
            AND (pos_sale_request_hash = $3 OR pos_sale_request_hash IS NOT DISTINCT FROM $5)`,
        [input.tenantId, orderId, digest, input.restaurantCheckId ?? null,
          input.retailKioskSubmissionId ? hashKioskReservation(input) : null],
      );
      if (!bound.rowCount) throw new Error("บิลไม่ตรงกับคำขอรับชำระ");
    }
    const roundingAmount = args.roundingAmount ?? Number(current.rounding_amount ?? 0);
    if (Math.abs(Number(current.rounding_amount ?? 0) - roundingAmount) > 0.001) {
      await client.query(
        `UPDATE bms_orders SET rounding_amount = $3, updated_at = now()
          WHERE tenant_id = $1 AND id = $2`,
        [input.tenantId, orderId, roundingAmount]
      );
    }
    const lockedDue = Number(current.total_amount) + Number(current.shipping_fee ?? 0) + roundingAmount;
    if (Math.abs(lockedDue - amountDue) > 0.01) throw new Error("ยอดบิลเปลี่ยนระหว่างรับชำระ");

    // บิล retry ต้องใช้ order เดิมเพื่อกันรับเงิน/จองสต็อกซ้ำ แต่ UNKNOWN ที่ snapshot
    // ไว้ก่อนผู้ดูแลแก้สินค้าไม่ควรทำให้ retry ติดตลอดกาล · เติมเฉพาะค่าที่ยังไม่รู้
    // ภายใน transaction นี้ก่อนรับเงินและออกเอกสาร ส่วน V/N เดิมห้ามเปลี่ยนย้อนหลัง
    if (vatSettings.vatRegistered) {
      await refreshUnknownPosOrderVatInTx(client, input.tenantId, orderId);
    }

    let cashTendered: number | null = null;
    let cashChange: number | null = null;
    if (current.status === "PENDING") {
      // Stock before the member row, like creating, cancelling and expiring an order. Taking the
      // member first deadlocked with an order of the same member and product being cancelled.
      await client.query(
        `SELECT 1 FROM bms_inventory inv
          WHERE inv.tenant_id = $1 AND EXISTS (
            SELECT 1 FROM bms_order_stock_lines line
             WHERE line.tenant_id = $1 AND line.order_id = $2 AND line.location_id = inv.location_id
               AND line.product_sku = inv.product_sku AND line.size = inv.size)
          ORDER BY inv.product_sku, inv.size
          FOR UPDATE`,
        [input.tenantId, orderId]
      );
      // ล็อกแถวก่อน แล้วรวมยอดจากแถวที่ล็อกได้ — Postgres ไม่ยอมให้ FOR UPDATE
      // อยู่กับ aggregate ในคำสั่งเดียว
      const active = await client.query<{ amount: string }>(
        `SELECT amount FROM bms_payments
          WHERE tenant_id = $1 AND order_id = $2 AND status IN ('PENDING','CONFIRMED')
          FOR UPDATE`,
        [input.tenantId, orderId]
      );
      const expectedPaid = Math.round((args.alreadyPaid ?? 0) * 100) / 100;
      const foundPaid = Math.round(
        active.rows.reduce((sum, r) => sum + Number(r.amount), 0) * 100
      ) / 100;
      if (Math.abs(foundPaid - expectedPaid) > 0.01) {
        // ยอดที่มีอยู่ไม่ตรงกับที่คาด = มีการรับเงินที่ไม่ได้อยู่ในแผน ต้องมีคนดู
        throw new Error(
          expectedPaid > 0
            ? `ยอดที่รับไว้แล้วไม่ตรง (คาด ${expectedPaid} พบ ${foundPaid})`
            : "บิลค้างมีรายการชำระเงินเดิม ต้องตรวจสอบก่อนทำต่อ"
        );
      }

      let reservationDepositApplied = 0;
      if (args.reservationDepositCredit) {
        if (!input.boardGameBillingGroupId) throw new Error("มัดจำการจองใช้ได้เฉพาะบิลบอร์ดเกม");
        const reservation = await client.query<{
          id: string; deposit_payment_id: string; deposit_amount: string; deposit_status: string;
        }>(
          `SELECT w.id, w.deposit_payment_id, w.deposit_amount, w.deposit_status
             FROM bms_board_game_waitlist w
             JOIN bms_board_game_billing_groups billing_group
               ON billing_group.tenant_id = w.tenant_id
              AND billing_group.session_id = w.seated_session_id
            WHERE w.tenant_id = $1 AND w.id = $2 AND billing_group.id = $3
              AND w.deposit_status = 'PAID'
            FOR UPDATE OF w`,
          [input.tenantId, args.reservationDepositCredit.reservationId,
            input.boardGameBillingGroupId],
        );
        const reservationRow = reservation.rows[0];
        if (!reservationRow
          || reservationRow.deposit_payment_id !== args.reservationDepositCredit.sourcePaymentId) {
          throw new Error("มัดจำการจองเปลี่ยนระหว่างรับชำระ กรุณาโหลดบิลใหม่");
        }
        const source = await client.query<{ status: string }>(
          `SELECT status FROM bms_payments
            WHERE tenant_id = $1 AND id = $2 AND payable_type = 'BOARD_GAME_RESERVATION'
            FOR UPDATE`,
          [input.tenantId, reservationRow.deposit_payment_id],
        );
        if (source.rows[0]?.status !== "CONFIRMED") {
          throw new Error("มัดจำการจองไม่ได้อยู่สถานะยืนยันแล้ว");
        }
        const applications = await client.query<{ total: string }>(
          `SELECT COALESCE(SUM(amount), 0) AS total
             FROM bms_board_game_reservation_deposit_applications
            WHERE tenant_id = $1 AND reservation_id = $2`,
          [input.tenantId, reservationRow.id],
        );
        const remaining = Math.max(0, Math.round((Number(reservationRow.deposit_amount)
          - Number(applications.rows[0]?.total ?? 0)) * 100) / 100);
        reservationDepositApplied = Math.min(amountDue, remaining);
        if (Math.abs(reservationDepositApplied - args.reservationDepositCredit.amount) > 0.01) {
          throw new Error("ยอดมัดจำคงเหลือเปลี่ยนระหว่างรับชำระ กรุณาโหลดบิลใหม่");
        }
        const appliedPayment = await client.query<{ id: string }>(
          `INSERT INTO bms_payments
             (tenant_id, order_id, payable_type, source_payment_id, method, amount, status,
              note, verified_by, confirmed_at, updated_at)
           VALUES ($1,$2,'ORDER',$3,'RESERVATION_DEPOSIT',$4,'CONFIRMED',
                   'ใช้มัดจำการจองโต๊ะกับบิลจริง',$5,now(),now())
           RETURNING id`,
          [input.tenantId, orderId, reservationRow.deposit_payment_id,
            reservationDepositApplied, input.cashierUserId],
        );
        await client.query(
          `INSERT INTO bms_board_game_reservation_deposit_applications
             (tenant_id, reservation_id, source_payment_id, billing_group_id, order_id,
              applied_payment_id, amount)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [input.tenantId, reservationRow.id, reservationRow.deposit_payment_id,
            input.boardGameBillingGroupId, orderId, appliedPayment.rows[0].id,
            reservationDepositApplied],
        );
      }

      const externalTotal = Math.round(payments.reduce((sum, payment) => sum + payment.amount, 0) * 100) / 100;
      // The locked payments include earlier deposit instalments. Collect only the balance.
      if (Math.abs(foundPaid + externalTotal + reservationDepositApplied - amountDue) > 0.01) {
        throw new Error(`ยอดชำระไม่ตรง (ต้องเก็บ ${Math.round((amountDue - foundPaid - reservationDepositApplied) * 100) / 100})`);
      }

      for (const payment of payments) {
        const tendered = payment.method === "CASH"
          ? (payment.cashTendered == null ? payment.amount : Number(payment.cashTendered))
          : null;
        const change = tendered == null ? null : Math.round((tendered - payment.amount) * 100) / 100;
        await client.query(
          `INSERT INTO bms_payments
             (tenant_id, order_id, method, amount, status, slip_ref, verified_by,
              cash_tendered, cash_change, confirmed_at, updated_at)
           VALUES ($1, $2, $3, $4, 'CONFIRMED', $5, $6, $7, $8, now(), now())`,
          [input.tenantId, orderId, payment.method, payment.amount, payment.ref ?? null,
            input.cashierUserId, tendered, change]
        );
        if (tendered != null) {
          cashTendered = (cashTendered ?? 0) + tendered;
          cashChange = (cashChange ?? 0) + Number(change ?? 0);
        }
      }

      const paidOrder = await client.query(
        `UPDATE bms_orders SET status = 'PAID', paid_at = COALESCE(paid_at, now()), updated_at = now()
          WHERE tenant_id = $1 AND id = $2 AND status = 'PENDING'`,
        [input.tenantId, orderId]
      );
      if (!paidOrder.rowCount) throw new Error("บิลไม่ได้อยู่สถานะรอชำระ");
      await redeemCustomerCouponForOrderInTx(client, input.tenantId, orderId);
      // แต้มสะสม (7.96) — ให้หลังบิลเป็น PAID เท่านั้น และอยู่ใน tx เดียวกับเงิน
      // UNIQUE (tenant_id, order_id, 'EARN') กันแต้มซ้ำเมื่อเครื่องยิงคีย์เดิมซ้ำ
      await earnPointsForOrderInTx(client, {
        tenantId: input.tenantId,
        orderId,
        actorUserId: input.cashierUserId,
      });
      await markRestockSubscriptionsPurchasedForOrder({ tenantId: input.tenantId, orderId, client });
    } else if (current.status === "PAID") {
      const cash = await client.query<{ tendered: string; change: string }>(
        `SELECT COALESCE(SUM(cash_tendered), 0) AS tendered,
                COALESCE(SUM(cash_change), 0) AS change
           FROM bms_payments
          WHERE tenant_id = $1 AND order_id = $2 AND status = 'CONFIRMED'`,
        [input.tenantId, orderId]
      );
      cashTendered = Number(cash.rows[0]?.tendered ?? 0) || null;
      cashChange = Number(cash.rows[0]?.change ?? 0) || null;
    } else {
      throw new Error(`บิลอยู่สถานะ ${current.status} ไม่สามารถปิดการขายได้`);
    }

    const fulfilled = await fulfilPosOrderInTx(client, input.tenantId, orderId, {
      locationId: shift.location_id,
      deviceId: shift.device_id,
      issuedBy: input.cashierUserId,
      settings: vatSettings,
    });
    // บัตรของขวัญ / เครดิตร้าน (8.9) — หักในทรานแซกชันเดียวกับการขาย
    //
    // ล็อกแถวบัตรด้วย FOR UPDATE เพราะบัตรใบเดียวถูกยิงสองเครื่องพร้อมกันได้
    // (คนซื้อบัตรให้กันแล้วใช้พร้อมกัน) ถ้าไม่ล็อก ทั้งสองเห็นยอดเดิมแล้วหักเกินยอด
    for (const payment of payments) {
      if (payment.method !== "STORE_CREDIT") continue;
      const code = (payment.ref ?? "").trim();
      const usable = await lockUsableCreditInTx(client, input.tenantId, code);
      if (!usable.ok) throw new Error(`บัตร ${code}: ${usable.reason}`);
      if (usable.balance + 0.001 < payment.amount) {
        throw new Error(`บัตร ${code} ยอดไม่พอ (เหลือ ${usable.balance})`);
      }
      await redeemCreditInTx(client, input.tenantId, {
        creditId: usable.creditId,
        orderId,
        amount: payment.amount,
        actorUserId: input.cashierUserId,
      });
    }

    // ขายเชื่อ (9.30) — ตั้งหนี้ในทรานแซกชันเดียวกับสต็อกและใบกำกับ
    //
    // ต้องอยู่ **หลัง** fulfilPosOrderInTx เพื่อให้ลำดับล็อกเป็น สต็อก → บัญชีลูกหนี้
    // ตรงกับเส้นทางคืนของ (ซึ่งล็อกสต็อกก่อนแล้วค่อยลดหนี้) · สลับที่ = deadlock 40P01
    // เมื่อบิลหนึ่งกำลังขายเชื่อพร้อมกับอีกบิลกำลังคืนของของลูกค้าคนเดียวกัน
    //
    // ล้มที่นี่ = ทั้งบิลถูก ROLLBACK ซึ่งเป็นสิ่งที่ต้องการ: ของออกจากร้านโดยไม่มี
    // ใครเป็นหนี้ กู้คืนด้วยมือไม่ได้เพราะไม่เหลือร่องรอยว่าตั้งใจให้ใครเป็นหนี้
    const arTotal = Math.round(
      payments.filter((p) => p.method === "CREDIT").reduce((sum, p) => sum + p.amount, 0) * 100
    ) / 100;
    if (arTotal > 0) {
      if (!input.customerId) throw new Error("ขายเชื่อต้องระบุลูกค้าก่อน");
      await chargeArInTx(client, input.tenantId, {
        customerId: input.customerId,
        orderId,
        amount: arTotal,
        locationId: shift.location_id,
        shiftId: shift.id,
        actorUserId: input.cashierUserId,
        approvedBy: input.creditApprovedBy ?? input.cashierUserId,
      });
    }

    // เลขเครื่อง (8.3) — ในทรานแซกชันเดียวกับการขาย
    // บิลที่ commit แล้วต้องไม่มีทางขาดเลขเครื่องของสินค้าที่บังคับเลขเครื่อง
    // ไม่งั้นประวัติประกันมีรูโดยไม่มีใครรู้จนวันที่มีคนมาเคลม
    await recordSerialsInTx(client, input.tenantId, shift.location_id, orderId, args.serialLines ?? []);

    if (args.depositSettlement) {
      await markDepositCompletedInTx(client, input.tenantId, orderId);
    }

    if (input.restaurantCheckId) {
      const paidCheck = await client.query(
        `UPDATE bms_restaurant_checks
            SET status = 'PAID', closed_by = $3, closed_at = now(),
                settlement_attempt_id = NULL, settlement_started_at = NULL,
                updated_at = now()
          WHERE tenant_id = $1 AND id = $2 AND status = 'CLOSING'
            AND current_order_id = $4 AND settlement_attempt_id = $5`,
        [input.tenantId, input.restaurantCheckId, input.cashierUserId, orderId,
          input.restaurantSettlementAttemptId]
      );
      if (!paidCheck.rowCount) throw new Error("ปิดบิลโต๊ะใน settlement transaction ไม่สำเร็จ");
      await client.query(
        `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
         VALUES ($1,$2,'restaurant.check_paid',$3,$4::jsonb)`,
        [input.tenantId, `user:${input.cashierUserId}`, input.restaurantCheckId,
          JSON.stringify({ orderId, amount: amountDue })]
      );
    }

    if (input.boardGameBillingGroupId) {
      const paidGroup = await client.query<{ session_id: string }>(
        `UPDATE bms_board_game_billing_groups
            SET status = 'PAID', current_order_id = $3, closed_by = $4,
                version = version + 1, updated_at = now()
          WHERE tenant_id = $1 AND id = $2
            AND (
              (status = 'CLOSING' AND current_order_id IS NULL)
              OR (status = 'PAID' AND current_order_id = $3)
            )
          RETURNING session_id`,
        [input.tenantId, input.boardGameBillingGroupId, orderId, input.cashierUserId]
      );
      if (!paidGroup.rowCount) throw new Error("ปิดบิลบอร์ดเกมใน transaction ชำระเงินไม่สำเร็จ");
      // โต๊ะว่างก็ต่อเมื่อ **ทุก** กลุ่มจบแล้ว — กลุ่มที่เหลือยังเล่น/ยังไม่จ่าย โต๊ะต้องยังไม่ถูกปล่อย
      // สูตรตัดสินสถานะโต๊ะมีชุดเดียวที่ `boardGameCafe.ts` · เขียนซ้ำที่นี่เมื่อไร วันหนึ่ง
      // สองที่จะตอบไม่ตรงกันว่าโต๊ะนี้เปิดใหม่ได้หรือยัง
      const sessionId = paidGroup.rows[0].session_id;
      if (sessionId !== lockedBoardGameSessionId) {
        throw new Error("session ของกลุ่มบิลบอร์ดเกมเปลี่ยนระหว่างรับชำระ");
      }
      await refreshSessionFromGroupsInTx(client, input.tenantId, sessionId);
      const unfinishedGroups = await client.query(
        `SELECT 1 FROM bms_board_game_billing_groups
          WHERE tenant_id = $1 AND session_id = $2 AND status IN ('OPEN','CLOSING') LIMIT 1`,
        [input.tenantId, sessionId],
      );
      if (!unfinishedGroups.rowCount) {
        await client.query(
          `UPDATE bms_board_game_waitlist reservation
              SET deposit_status = CASE
                    WHEN COALESCE((SELECT SUM(application.amount)
                                     FROM bms_board_game_reservation_deposit_applications application
                                    WHERE application.tenant_id = reservation.tenant_id
                                      AND application.reservation_id = reservation.id), 0)
                         >= reservation.deposit_amount THEN 'APPLIED'
                    ELSE 'REFUND_PENDING'
                  END,
                  updated_at = now()
            WHERE reservation.tenant_id = $1 AND reservation.seated_session_id = $2
              AND reservation.deposit_status = 'PAID'`,
          [input.tenantId, sessionId],
        );
      }
      await client.query(
        `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
         VALUES ($1,$2,'board_game.billing_group_paid',$3,$4::jsonb)`,
        [input.tenantId, `user:${input.cashierUserId}`, input.boardGameBillingGroupId,
          JSON.stringify({ orderId, sessionId, amount: amountDue })]
      );
    }

    await client.query(
      `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
       VALUES ($1, $2, 'pos.sale', $3, $4)`,
      [input.tenantId, input.cashierUserId, orderId, JSON.stringify({
        shiftId: shift.id,
        deviceId: input.deviceId,
        ...(input.offlineTenderedAt
          ? { offlineTenderedAt: input.offlineTenderedAt, offlineSynced: true }
          : {}),
        ...(input.openItems?.length ? { openItemCount: input.openItems.length } : {}),
      })]
    );

    // ตัวเลขสมาชิกที่ต้องพิมพ์บนใบเสร็จ — อ่านในทรานแซกชันเดียวกับที่เพิ่งเขียน
    // (ทาง replay บิลที่ PAID อยู่แล้วจะได้แต้มที่เคยให้ไป ไม่ใช่ 0)
    const loyalty = await client.query<{
      earned: string;
      balance: number | null;
      member_no: string | null;
      loyalty_enabled: boolean;
    }>(
      `SELECT COALESCE((
                SELECT SUM(l.points) FROM bms_loyalty_ledger l
                 WHERE l.tenant_id = o.tenant_id AND l.order_id = o.id AND l.kind = 'EARN'
              ), 0) AS earned,
              c.points_balance AS balance,
              c.member_no,
              COALESCE(ls.enabled, FALSE) AS loyalty_enabled
         FROM bms_orders o
         LEFT JOIN bms_customers c ON c.tenant_id = o.tenant_id AND c.id = o.customer_id
         LEFT JOIN bms_loyalty_settings ls ON ls.tenant_id = o.tenant_id
        WHERE o.tenant_id = $1 AND o.id = $2`,
      [input.tenantId, orderId]
    );
    const [receiptDiscountLines, receiptExtraLines, promotionNotes, boardGameTimeNotes] = await Promise.all([
      loadPosReceiptDiscountLines(client, input.tenantId, orderId),
      loadPosReceiptExtraLines(client, input.tenantId, orderId),
      loadPosReceiptPromotionNotes(client, input.tenantId, orderId),
      loadBoardGameReceiptNotes(client, input.tenantId, orderId),
    ]);

    if (input.retailKioskSubmissionId) {
      await linkRetailKioskSaleInTx(client, { tenantId: input.tenantId,
        locationId: shift.location_id, submissionId: input.retailKioskSubmissionId,
        orderId, cashierUserId: input.cashierUserId });
    }
    await client.query("COMMIT");
    const loyaltyRow = loyalty.rows[0];
    // ร้านที่ปิดโปรแกรมสะสมแต้มต้องไม่พิมพ์ "แต้มที่ได้บิลนี้ +0" — ลูกค้าอ่านว่า
    // "ร้านมีโปรแกรม แต่ฉันไม่ได้แต้ม" · กฎอยู่ใน shouldPrintMemberPoints ที่เดียว
    const hasMember = shouldPrintMemberPoints({
      loyaltyEnabled: Boolean(loyaltyRow?.loyalty_enabled),
      isMember: Boolean(loyaltyRow?.member_no),
      pointsEarned: Number(loyaltyRow?.earned ?? 0),
    });
    return {
      status: "SOLD",
      orderId,
      saleLocationId: shift.location_id,
      posDeviceId: input.deviceId,
      shiftId: shift.id,
      total: amountDue,
      cashTendered,
      cashChange,
      docNo: fulfilled.docNo,
      taxRequestUrl: fulfilled.docNo ? taxRequestUrl(input.tenantId, orderId) : null,
      receiptNo: fulfilled.docNo,
      billNo: fulfilled.docNo,
      vat: fulfilled.vat,
      // จำนวนตั๋วที่เข้าครัวจริงในบิลนี้ — หน้าขายไม่มีทางรู้เองว่าเมนูไหนมีสูตร
      // และร้านเปิดคิวครัวไว้ไหม · 0 = ไม่มีอะไรเข้าครัว (ไม่ต้องแสดงอะไร)
      kitchenTickets: fulfilled.kitchenTickets,
      discountLines: receiptDiscountLines,
      extraLines: receiptExtraLines,
      promotionNotes,
      boardGameTimeNotes,
      pointsEarned: hasMember ? Number(loyaltyRow?.earned ?? 0) : null,
      pointsBalance: hasMember ? Number(loyaltyRow?.balance ?? 0) : null,
      // ผู้เรียกที่รู้ค่าปัดเศษจริงจะเขียนทับให้ (recordPosSale) — ทางที่มาถึงตรงนี้
      // โดยไม่ผ่านการปัด (เช่น replay บิลที่ค้างสถานะ) ไม่มีการปัดเพิ่มอยู่แล้ว
      roundingAmount,
      replayed,
    };
  } catch (err: any) {
    try { await client.query("ROLLBACK"); } catch {}
    if (err instanceof PosSerialAlreadySoldError) {
      return { status: "SERIAL_ALREADY_SOLD", sku: err.sku, serial: err.serial };
    }
    if (err instanceof PosSaleSettledByOverlapError) {
      const settled = await findSaleByIdempotencyKey(
        input.tenantId, input.deviceId, shift.id, input.idempotencyKey.trim()
      );
      if (settled?.result.orderId === orderId
        && storedPosSaleHashMatches(settled.requestHash, hashPosSaleRequest(input))) {
        return settled.result;
      }
    }
    const reason = String(err?.message ?? err);
    if (!isInternalErrorText(reason, err)) return { status: "PAYMENT_FAILED", reason };
    console.error("[POS] sale settlement failed", { orderId, error: err });
    return { status: "PAYMENT_FAILED", reason: "ระบบบันทึกการขายไม่สำเร็จ บิลยังไม่ถูกปิด ลองอีกครั้ง หรือแจ้งผู้ดูแลระบบ" };
  } finally {
    client.release();
  }
}

/** The order was settled by an overlapping request with the same key; see finalizePosSale(). */
class PosSaleSettledByOverlapError extends Error {
  constructor() {
    super("บิลอยู่สถานะ COMPLETED ไม่สามารถปิดการขายได้");
  }
}

async function findPosOrderByIdempotencyKey(
  tenantId: string,
  deviceId: string,
  shiftId: string,
  key: string
): Promise<{ orderId: string; status: string; amountDue: number; restaurantCheckId: string | null; requestHash: string | null } | null> {
  const res = await query<{ id: string; status: string; total_amount: string; shipping_fee: string | null; restaurant_check_id: string | null; pos_sale_request_hash: string | null }>(
    `SELECT id, status, total_amount, shipping_fee, restaurant_check_id, pos_sale_request_hash
       FROM bms_orders
      WHERE tenant_id = $1 AND idempotency_key = $2 AND channel = 'pos'
        AND pos_device_id = $3 AND pos_shift_id = $4
      LIMIT 1`,
    [tenantId, key, deviceId, shiftId]
  );
  const row = res.rows[0];
  return row ? {
    orderId: row.id,
    status: row.status,
    amountDue: Number(row.total_amount) + Number(row.shipping_fee ?? 0),
    restaurantCheckId: row.restaurant_check_id,
    requestHash: row.pos_sale_request_hash,
  } : null;
}

async function findSaleByIdempotencyKey(
  tenantId: string,
  deviceId: string,
  shiftId: string | null,
  sale: string | { orderId: string }
): Promise<{ result: PosSaleResult & { status: "SOLD" }; requestHash: string | null } | null> {
  const res = await query<{
    id: string;
    total_amount: string;
    shipping_fee: string | null;
    cash_tendered: string | null;
    cash_change: string | null;
    doc_no: string | null;
    order_rounding: string | null;
    vat_rate: string | null;
    taxable_amount: string | null;
    exempt_amount: string | null;
    vat_amount: string | null;
    rounding_amount: string | null;
    points_earned: string | null;
    points_balance: number | null;
    member_no: string | null;
    loyalty_enabled: boolean;
    location_id: string;
    pos_device_id: string;
    pos_shift_id: string;
    pos_sale_request_hash: string | null;
  }>(
    `SELECT o.id, o.location_id, o.pos_device_id, o.pos_shift_id, o.pos_sale_request_hash,
            o.total_amount, o.shipping_fee, o.rounding_amount AS order_rounding,
            pay.cash_tendered, pay.cash_change,
            doc.doc_no, doc.vat_rate, doc.taxable_amount, doc.exempt_amount,
            doc.vat_amount, doc.rounding_amount,
            cust.points_balance, cust.member_no,
            COALESCE(ls.enabled, FALSE) AS loyalty_enabled,
            COALESCE((
              SELECT SUM(l.points) FROM bms_loyalty_ledger l
               WHERE l.tenant_id = o.tenant_id AND l.order_id = o.id AND l.kind = 'EARN'
            ), 0) AS points_earned
       FROM bms_orders o
       LEFT JOIN bms_customers cust ON cust.tenant_id = o.tenant_id AND cust.id = o.customer_id
       LEFT JOIN bms_loyalty_settings ls ON ls.tenant_id = o.tenant_id
       LEFT JOIN LATERAL (
         SELECT SUM(cash_tendered) AS cash_tendered, SUM(cash_change) AS cash_change
           FROM bms_payments
          WHERE tenant_id = o.tenant_id AND order_id = o.id
            AND status IN ('CONFIRMED','REFUNDED')
       ) pay ON TRUE
       LEFT JOIN bms_tax_documents doc
         ON doc.tenant_id = o.tenant_id AND doc.order_id = o.id
        AND doc.doc_type = 'ABBREVIATED' AND doc.cancelled_at IS NULL
      WHERE o.tenant_id = $1 AND ${typeof sale === "string" ? "o.idempotency_key = $2 AND o.channel = 'pos'" : "o.id = $2"}
        AND o.status IN ('COMPLETED','RETURNED')
        AND o.pos_device_id = $3 AND ($4::uuid IS NULL OR o.pos_shift_id = $4)
      LIMIT 1`,
    [tenantId, typeof sale === "string" ? sale : sale.orderId, deviceId, shiftId]
  );
  const row = res.rows[0];
  if (!row) return null;
  // ยอดปัดเศษเก็บแยกใน rounding_amount และไม่ถูกบวกกลับเข้า total_amount
  // ต้องบวกตอนอ่านเสมอ ไม่งั้นบิลที่พิมพ์ซ้ำจะแสดงยอดคนละตัวกับเงินที่รับจริง
  const rounding = Number(row.order_rounding ?? 0);
  return { requestHash: row.pos_sale_request_hash, result: {
    status: "SOLD",
    orderId: row.id,
    saleLocationId: row.location_id,
    posDeviceId: row.pos_device_id,
    shiftId: row.pos_shift_id,
    total: Math.round((Number(row.total_amount) + Number(row.shipping_fee ?? 0) + rounding) * 100) / 100,
    cashTendered: row.cash_tendered == null ? null : Number(row.cash_tendered),
    cashChange: row.cash_change == null ? null : Number(row.cash_change),
    docNo: row.doc_no ?? null,
    taxRequestUrl: row.doc_no ? taxRequestUrl(tenantId, row.id) : null,
    vat: mapReceiptVat(row),
    roundingAmount: rounding,
    discountLines: await loadPosReceiptDiscountLines({ query }, tenantId, row.id),
    extraLines: await loadPosReceiptExtraLines({ query }, tenantId, row.id),
    promotionNotes: await loadPosReceiptPromotionNotes({ query }, tenantId, row.id),
    boardGameTimeNotes: await loadBoardGameReceiptNotes({ query }, tenantId, row.id),
    kitchenTickets: 0,
    // พิมพ์ซ้ำต้องบอกความจริงของ "ตอนขาย" ไม่ใช่ของการตั้งค่าวันนี้ — บิลที่ได้แต้ม
    // ไปแล้วยังโชว์แต้มแม้ร้านปิดโปรแกรมทีหลัง (กฎเดียวกับตอนขาย)
    ...(shouldPrintMemberPoints({
      loyaltyEnabled: Boolean(row.loyalty_enabled),
      isMember: Boolean(row.member_no),
      pointsEarned: Number(row.points_earned ?? 0),
    })
      ? {
        pointsEarned: Number(row.points_earned ?? 0),
        pointsBalance: row.points_balance == null ? null : Number(row.points_balance),
      }
      : { pointsEarned: null, pointsBalance: null }),
    replayed: true,
  } };
}

/** ตรวจผลคำขอเดิมได้โดยไม่ต้องอาศัยว่ากะนั้นยังเปิดอยู่ */
export async function recoverPosSaleByIdempotencyKey(
  tenantId: string,
  deviceId: string,
  key: string,
): Promise<PosSaleResult> {
  const normalized = key.trim();
  if (!normalized || normalized.length > 240) {
    return { status: "PAYMENT_FAILED", reason: "idempotencyKey ไม่ถูกต้อง" };
  }
  // A deposit is money taken too. Reporting it as EMPTY would tell the cashier to charge again.
  const found = await findPosSaleAttempt(tenantId, deviceId, normalized);
  return found.status === "SOLD" || found.status === "DEPOSIT_TAKEN" ? found : { status: "EMPTY" };
}

/**
 * What this register's key became, whatever shift is open now.
 * NONE = no order, or one that was cancelled, so nothing can still be collected under this key.
 */
export async function findPosSaleAttempt(tenantId: string, deviceId: string, key: string): Promise<
  | (PosSaleResult & { status: "SOLD" | "DEPOSIT_TAKEN" })
  | { status: "PENDING"; orderId: string; orderStatus: string }
  | { status: "NONE" }
> {
  const found = await query<{ id: string; status: string; location_id: string; pos_shift_id: string }>(
    `SELECT id, status, location_id, pos_shift_id FROM bms_orders
      WHERE tenant_id = $1 AND idempotency_key = $2 AND channel = 'pos' AND pos_device_id = $3
      LIMIT 1`,
    [tenantId, key, deviceId]
  );
  const order = found.rows[0];
  if (!order) return { status: "NONE" };
  const deposit = await getDepositByOrder(tenantId, order.id);
  if (deposit) {
    return {
      status: "DEPOSIT_TAKEN", orderId: order.id, saleLocationId: order.location_id, posDeviceId: deviceId,
      shiftId: order.pos_shift_id, total: deposit.totalAmount, deposit, replayed: true,
    };
  }
  const sale = await findSaleByIdempotencyKey(tenantId, deviceId, null, key);
  if (sale) return sale.result;
  return order.status === "CANCELLED" ? { status: "NONE" }
    : { status: "PENDING", orderId: order.id, orderStatus: order.status };
}

export async function getLatestPosSale(
  tenantId: string,
  deviceId: string
): Promise<PosRecentReceipt | null> {
  const rows = await listRecentPosSales(tenantId, deviceId, 1);
  return rows[0] ?? null;
}

/** Prevent a POS transport from sending or exposing a receipt owned by another register. */
export async function isPosOrderOwnedByDevice(
  tenantId: string,
  orderId: string,
  deviceId: string,
): Promise<boolean> {
  const owned = await query(
    `SELECT 1 FROM bms_orders WHERE tenant_id = $1 AND id = $2 AND pos_device_id = $3`,
    [tenantId, orderId, deviceId],
  );
  return Boolean(owned.rowCount);
}

export async function listRecentPosSales(
  tenantId: string,
  deviceId: string,
  limit = 5,
  opts: { query?: string | null; locationId?: string | null; deviceOnly?: boolean } = {}
): Promise<PosRecentReceipt[]> {
  const q = String(opts.query ?? "").trim();
  const matchedProduct = q
    ? await resolvePosScan(tenantId, q, { locationId: opts.locationId ?? null })
    : null;
  const matchedSku = matchedProduct?.sku ?? null;
  const matchedSize = matchedProduct?.size ?? null;
  const orderRes = await query<{
    id: string;
    channel: string;
    location_id: string;
    pos_device_id: string | null;
    pos_device_code: string | null;
    pos_registered_pos_no: string | null;
    location_name: string | null;
    branch_code: string | null;
    total_amount: string;
    discount_amount: string;
    extra_total: string;
    shipping_fee: string | null;
    status: string;
    fulfillment_type: "DELIVERY" | "PICKUP" | null;
    restaurant_service_mode: "DINE_IN" | "TAKEAWAY" | null;
    sold_at: string | Date;
    cashier_name: string | null;
    payment_method: PaymentMethod | null;
    payment_ref: string | null;
    cash_tendered: string | null;
    cash_change: string | null;
    doc_no: string | null;
    order_rounding: string | null;
    vat_rate: string | null;
    taxable_amount: string | null;
    exempt_amount: string | null;
    vat_amount: string | null;
    rounding_amount: string | null;
    member_no: string | null;
    member_name: string | null;
    member_phone: string | null;
    points_earned: string | null;
    points_balance: number | null;
    loyalty_enabled: boolean;
    points_expiring: string | null;
    points_expire_at: Date | string | null;
    board_game_charge_snapshot: unknown;
    voided_at: Date | null;
    pos_shift_id: string | null;
    pos_offline_tendered_at: Date | string | null;
    pos_offline_synced_at: Date | string | null;
    pickup_queue_no: number | null;
    pickup_queue_prefix: string | null;
  }>(
    `SELECT o.id,
            o.channel,
            o.location_id,
            o.pos_device_id,
            o.voided_at,
            o.pos_shift_id,
            o.pos_offline_tendered_at,
            o.pos_offline_synced_at,
            o.total_amount,
            o.discount_amount,
            o.shipping_fee,
            o.rounding_amount AS order_rounding,
            o.fulfillment_type,
            o.restaurant_service_mode,
            o.status,
            COALESCE(o.paid_at, o.created_at) AS sold_at,
            dev.code AS pos_device_code,
            dev.registered_pos_no AS pos_registered_pos_no,
            loc.name AS location_name,
            loc.branch_code,
            u.name AS cashier_name,
            pay.method AS payment_method,
            pay.slip_ref AS payment_ref,
            pay.cash_tendered,
            pay.cash_change,
            doc.doc_no,
            doc.vat_rate,
            doc.taxable_amount,
            doc.exempt_amount,
            doc.vat_amount,
            doc.rounding_amount,
            extras.extra_total,
            cust.member_no,
            cust.name AS member_name,
            cust.phone AS member_phone,
            cust.points_balance,
            COALESCE(ls.enabled, FALSE) AS loyalty_enabled,
            (SELECT COALESCE(SUM(l.points), 0) FROM bms_loyalty_ledger l
              WHERE l.tenant_id = o.tenant_id AND l.order_id = o.id AND l.kind = 'EARN') AS points_earned,
            expiry.points_expiring,
            expiry.points_expire_at,
            bg.charge_snapshot AS board_game_charge_snapshot,
            pq.queue_no AS pickup_queue_no, pq.queue_prefix AS pickup_queue_prefix
       FROM bms_orders o
       LEFT JOIN bms_pickup_queue pq ON pq.tenant_id = o.tenant_id AND pq.order_id = o.id
       LEFT JOIN bms_pos_devices dev ON dev.tenant_id = o.tenant_id AND dev.id = o.pos_device_id
       LEFT JOIN bms_locations loc ON loc.tenant_id = o.tenant_id AND loc.id = o.location_id
       LEFT JOIN users u ON u.id = o.cashier_user_id AND u.tenant_id = o.tenant_id
       LEFT JOIN bms_customers cust ON cust.tenant_id = o.tenant_id AND cust.id = o.customer_id
       LEFT JOIN bms_loyalty_settings ls ON ls.tenant_id = o.tenant_id
       LEFT JOIN bms_board_game_billing_groups bg
         ON bg.tenant_id = o.tenant_id AND bg.id = o.board_game_billing_group_id
       LEFT JOIN LATERAL (
         SELECT SUM(l.points - l.consumed_points) AS points_expiring, l.expires_at AS points_expire_at
           FROM bms_loyalty_ledger l
          WHERE l.tenant_id = o.tenant_id AND l.customer_id = o.customer_id
            AND l.points > 0 AND l.points > l.consumed_points AND l.expires_at > now()
          GROUP BY l.expires_at ORDER BY l.expires_at LIMIT 1
       ) expiry ON TRUE
       LEFT JOIN LATERAL (
         SELECT COALESCE(SUM(extra.qty * extra.unit_amount), 0) AS extra_total
           FROM bms_order_extra_lines extra
          WHERE extra.tenant_id = o.tenant_id AND extra.order_id = o.id
       ) extras ON TRUE
       LEFT JOIN LATERAL (
         SELECT method, slip_ref, cash_tendered, cash_change
           FROM bms_payments
          WHERE tenant_id = o.tenant_id
            AND order_id = o.id
            AND status IN ('CONFIRMED','REFUNDED')
          ORDER BY created_at DESC, id DESC
          LIMIT 1
       ) pay ON TRUE
       LEFT JOIN bms_tax_documents doc
         ON doc.tenant_id = o.tenant_id AND doc.order_id = o.id
        AND doc.doc_type = 'ABBREVIATED'
        AND doc.cancelled_at IS NULL
      WHERE o.tenant_id = $1
        AND ($5::boolean OR o.pos_device_id = $2)
        AND o.status IN ('COMPLETED', 'RETURNED')
        AND (
          $4::text IS NULL
          OR o.id::text ILIKE '%' || $4 || '%'
          OR COALESCE(doc.doc_no, '') ILIKE '%' || $4 || '%'
          OR COALESCE(cust.member_no, '') ILIKE '%' || $4 || '%'
          OR COALESCE(cust.name, '') ILIKE '%' || $4 || '%'
          OR regexp_replace(COALESCE(cust.phone, ''), '[^0-9+]', '', 'g')
             ILIKE '%' || regexp_replace($4, '[^0-9+]', '', 'g') || '%'
          OR EXISTS (
            SELECT 1
              FROM bms_order_items oi
             WHERE oi.tenant_id = o.tenant_id
               AND oi.order_id = o.id
               AND (
                 upper(oi.product_sku) = upper($4)
                 OR COALESCE(oi.product_name, '') ILIKE '%' || $4 || '%'
                 OR (
                   $6::text IS NOT NULL
                   AND upper(oi.product_sku) = upper($6)
                   AND ($7::text IS NULL OR upper(oi.size) = upper($7))
                 )
               )
          )
          OR EXISTS (SELECT 1 FROM bms_order_open_items open_item
                      WHERE open_item.tenant_id=o.tenant_id AND open_item.order_id=o.id
                        AND open_item.label ILIKE '%' || $4 || '%')
        )
      ORDER BY (o.pos_device_id = $2) DESC, COALESCE(o.paid_at, o.created_at) DESC, o.id DESC
      LIMIT $3`,
    [
      tenantId,
      deviceId,
      Math.min(Math.max(limit, 1), 20),
      q || null,
      Boolean(q) && !opts.deviceOnly,
      matchedSku,
      matchedSize,
    ]
  );
  if (!orderRes.rows.length) return [];
  const orderIds = orderRes.rows.map((row) => row.id);

  const linesRes = await query<{
    id: string;
    order_id: string;
    product_sku: string;
    product_name: string | null;
    size: string;
    pack_code: string | null;
    pack_qty: number | null;
    qty: number;
    pack_unit_name: string | null;
    pack_unit_price: string | null;
    unit_price: string;
    receipt_unit_price: string;
    line_amount: string;
    returned_pack_qty: string | null;
    pricing_snapshot: unknown;
  }>(
    `SELECT oi.id,
            oi.order_id,
            oi.product_sku,
            oi.product_name,
            oi.size,
            oi.pack_code,
            oi.pack_qty,
            oi.qty,
            oi.pack_unit_name,
            oi.pack_unit_price,
            oi.unit_price,
            oi.receipt_unit_price,
            oi.line_amount,
            oi.pricing_snapshot,
            COALESCE((
              SELECT SUM(pri.pack_qty)
                FROM bms_pos_return_items pri
                JOIN bms_pos_returns pr ON pr.id = pri.pos_return_id
               WHERE pri.tenant_id = oi.tenant_id
                 AND pri.order_item_id = oi.id
                 AND pr.order_id = oi.order_id
            ), 0) AS returned_pack_qty
       FROM bms_order_items oi
      WHERE tenant_id = $1 AND order_id = ANY($2::uuid[])
      ORDER BY order_id, id`,
    [tenantId, orderIds]
  );

  const linesByOrder = new Map<string, PosRecentReceipt["lines"]>();
  for (const line of linesRes.rows) {
    const packQty = line.pack_qty ?? line.qty;
    const receiptUnitPrice = Number(line.receipt_unit_price);
    const snapshot = typeof line.pricing_snapshot === "string"
      ? JSON.parse(line.pricing_snapshot) as {weightedKg?:unknown}
      : line.pricing_snapshot as {weightedKg?:unknown}|null;
    const mapped = {
      orderItemId: String(line.id),
      sku: line.product_sku,
      receiptName: normalizePosReceiptName(line.product_name, line.product_sku),
      size: line.size,
      packCode: line.pack_code ?? "BASE",
      baseQty: Math.max(1, Math.round(line.qty / Math.max(1, packQty))),
      packPrice: receiptUnitPrice,
      basePrice: Number(line.unit_price),
      packQty,
      returnedPackQty: Number(line.returned_pack_qty ?? 0),
      refundablePackQty: Math.max(0, packQty - Number(line.returned_pack_qty ?? 0)),
      unitName: line.pack_unit_name ?? "ชิ้น",
      lineTotal: snapshot?.weightedKg ? Number(line.line_amount) : packQty * receiptUnitPrice,
    };
    const existing = linesByOrder.get(line.order_id) ?? [];
    existing.push(mapped);
    linesByOrder.set(line.order_id, existing);
  }

  const openLineRes = await query<{
    id: string; order_id: string; label: string; qty: number;
    unit_amount: string; line_amount: string; returned_qty: string;
  }>(
    `SELECT oi.id,oi.order_id,oi.label,oi.qty,oi.unit_amount,oi.line_amount,
            COALESCE((SELECT SUM(ri.qty) FROM bms_pos_return_open_items ri
                       JOIN bms_pos_returns pr ON pr.tenant_id=ri.tenant_id AND pr.id=ri.pos_return_id
                      WHERE ri.tenant_id=oi.tenant_id AND ri.order_open_item_id=oi.id
                        AND pr.order_id=oi.order_id),0) AS returned_qty
       FROM bms_order_open_items oi
      WHERE oi.tenant_id=$1 AND oi.order_id=ANY($2::uuid[])
      ORDER BY oi.order_id,oi.id`,
    [tenantId, orderIds]
  );
  for (const line of openLineRes.rows) {
    const qty = Number(line.qty);
    const returned = Number(line.returned_qty);
    const mapped = {
      orderItemId: `-${line.id}`, sku: "", receiptName: line.label, size: "",
      packCode: "BASE", baseQty: 1, packPrice: Number(line.unit_amount),
      basePrice: Number(line.unit_amount), packQty: qty, returnedPackQty: returned,
      refundablePackQty: Math.max(0, qty - returned), unitName: "ชิ้น",
      lineTotal: Number(line.line_amount),
    };
    const existing = linesByOrder.get(line.order_id) ?? [];
    existing.push(mapped);
    linesByOrder.set(line.order_id, existing);
  }

  const extraLinesRes = await query<{
    order_id: string;
    label: string;
    qty: string;
    unit_amount: string;
  }>(
    `SELECT order_id, label, qty, unit_amount
       FROM bms_order_extra_lines
      WHERE tenant_id = $1 AND order_id = ANY($2::uuid[])
       ORDER BY order_id, id`,
    [tenantId, orderIds]
  );
  const extraLinesByOrder = new Map<string, PosReceiptExtraLine[]>();
  for (const row of extraLinesRes.rows) {
    const qty = Number(row.qty);
    const unitAmount = Number(row.unit_amount);
    const existing = extraLinesByOrder.get(row.order_id) ?? [];
    existing.push({
      label: row.label,
      qty,
      unitAmount,
      amount: Math.round(qty * unitAmount * 100) / 100,
    });
    extraLinesByOrder.set(row.order_id, existing);
  }

  const storedDiscounts = await query<{
    order_id: string;
    source: OrderDiscountLine["source"];
    label: string;
    amount: string;
    points_used: number;
  }>(
    `SELECT order_id, source, label, amount, points_used
       FROM bms_order_discounts
      WHERE tenant_id = $1 AND order_id = ANY($2::uuid[])
      ORDER BY order_id, id`,
    [tenantId, orderIds]
  );
  const discountLinesByOrder = new Map<string, PosReceiptDiscountLine[]>();
  for (const row of orderRes.rows) {
    const receiptGross = (linesByOrder.get(row.id) ?? [])
      .reduce((sum, line) => sum + line.lineTotal, 0);
    const productTotalBeforeOrderDiscount = Number(row.total_amount)
      + Number(row.discount_amount)
      - Number(row.extra_total);
    const pricingDiscount = Math.round(
      Math.max(0, receiptGross - productTotalBeforeOrderDiscount) * 100
    ) / 100;
    if (pricingDiscount > 0) {
      discountLinesByOrder.set(row.id, [{
        source: "PRICING",
        label: "ส่วนลดราคาส่ง/โปรโมชั่น",
        amount: pricingDiscount,
        pointsUsed: 0,
      }]);
    }
  }
  for (const row of storedDiscounts.rows) {
    const existing = discountLinesByOrder.get(row.order_id) ?? [];
    existing.push({
      source: row.source,
      label: row.label,
      amount: Number(row.amount),
      pointsUsed: Number(row.points_used ?? 0),
    });
    discountLinesByOrder.set(row.order_id, existing);
  }

  const paymentsRes = await query<{
    id: string;
    order_id: string;
    method: PaymentMethod;
    amount: string;
    slip_ref: string | null;
    cash_tendered: string | null;
    cash_change: string | null;
  }>(
    `SELECT id, order_id, method, amount, slip_ref, cash_tendered, cash_change
       FROM bms_payments
      WHERE tenant_id = $1
        AND order_id = ANY($2::uuid[])
        AND status IN ('CONFIRMED','REFUNDED')
      ORDER BY created_at, id`,
    [tenantId, orderIds]
  );

  const paymentsByOrder = new Map<string, PosRecentReceipt["payments"]>();
  for (const payment of paymentsRes.rows) {
    const existing = paymentsByOrder.get(payment.order_id) ?? [];
    existing.push({
      id: payment.id,
      method: payment.method,
      amount: Number(payment.amount),
      ref: payment.slip_ref ?? null,
      cashTendered: payment.cash_tendered == null ? null : Number(payment.cash_tendered),
      cashChange: payment.cash_change == null ? null : Number(payment.cash_change),
    });
    paymentsByOrder.set(payment.order_id, existing);
  }

  const refundsRes = await query<any>(
    `SELECT pr.order_id, pr.id AS pos_return_id, pr.return_mode, pr.note, pr.created_at,
            a.id, a.payment_id, a.method, a.amount, a.status, a.external_ref,
            a.completed_at, COALESCE(completed_user.name, completed_user.email) AS completed_by_name
       FROM bms_pos_returns pr
       JOIN bms_pos_refund_allocations a
         ON a.tenant_id = pr.tenant_id AND a.pos_return_id = pr.id
       LEFT JOIN users completed_user
         ON completed_user.tenant_id = a.tenant_id AND completed_user.id = a.completed_by
      WHERE pr.tenant_id = $1 AND pr.order_id = ANY($2::uuid[])
      ORDER BY pr.created_at, a.created_at, a.id`,
    [tenantId, orderIds]
  );
  const refundsByOrder = new Map<string, PosRecentReceipt["refunds"]>();
  for (const row of refundsRes.rows) {
    const existing = refundsByOrder.get(row.order_id) ?? [];
    existing.push({
      ...mapRefundAllocation(row),
      posReturnId: row.pos_return_id,
      returnMode: row.return_mode,
      returnNote: row.note ?? null,
      returnedAt: toISO(row.created_at),
    });
    refundsByOrder.set(row.order_id, existing);
  }

  const returnRows = await query<any>(
    `SELECT pr.order_id, pr.id, pr.return_mode, pr.is_void, pr.refund_amount,
            pr.pricing_adjustment_amount, pr.remaining_amount_after_return,
            pr.settlement_status, pr.note, pr.created_at,
            COALESCE(returned_user.name, returned_user.email) AS returned_by_name,
            COALESCE(approved_user.name, approved_user.email) AS approved_by_name,
            credit.doc_no AS credit_note_no
       FROM bms_pos_returns pr
       LEFT JOIN users returned_user
         ON returned_user.tenant_id = pr.tenant_id AND returned_user.id = pr.returned_by
       LEFT JOIN users approved_user
         ON approved_user.tenant_id = pr.tenant_id AND approved_user.id = pr.approved_by
       LEFT JOIN LATERAL (
         SELECT doc_no
           FROM bms_tax_documents
          WHERE tenant_id = pr.tenant_id
            AND order_id = pr.order_id
            AND doc_type = 'CREDIT_NOTE'
            AND cancelled_at IS NULL
            AND credit_reason LIKE '%[' || pr.id::text || ']%'
          ORDER BY issued_at DESC, id DESC
          LIMIT 1
       ) credit ON TRUE
      WHERE pr.tenant_id = $1 AND pr.order_id = ANY($2::uuid[])
      ORDER BY pr.created_at, pr.id`,
    [tenantId, orderIds]
  );
  const returnItemRows = await query<any>(
    `SELECT pr.order_id, pri.pos_return_id, pri.order_item_id, pri.pack_qty,
            pri.refund_amount, oi.product_sku, oi.product_name, oi.size
       FROM bms_pos_return_items pri
       JOIN bms_pos_returns pr
         ON pr.tenant_id = pri.tenant_id AND pr.id = pri.pos_return_id
       JOIN bms_order_items oi
         ON oi.tenant_id = pri.tenant_id AND oi.id = pri.order_item_id
      WHERE pri.tenant_id = $1 AND pr.order_id = ANY($2::uuid[])
      UNION ALL
      SELECT pr.order_id,ri.pos_return_id,-ri.order_open_item_id AS order_item_id,
             ri.qty AS pack_qty,ri.refund_amount,'' AS product_sku,oi.label AS product_name,'' AS size
        FROM bms_pos_return_open_items ri
        JOIN bms_pos_returns pr ON pr.tenant_id=ri.tenant_id AND pr.id=ri.pos_return_id
        JOIN bms_order_open_items oi ON oi.tenant_id=ri.tenant_id AND oi.id=ri.order_open_item_id
       WHERE ri.tenant_id=$1 AND pr.order_id=ANY($2::uuid[])
      ORDER BY order_id, pos_return_id, order_item_id`,
    [tenantId, orderIds]
  );
  const returnItemsByReturn = new Map<string, PosRecentReceipt["returnEvents"][number]["items"]>();
  for (const row of returnItemRows.rows) {
    const existing = returnItemsByReturn.get(row.pos_return_id) ?? [];
    existing.push({
      orderItemId: String(row.order_item_id),
      sku: String(row.product_sku),
      receiptName: normalizePosReceiptName(row.product_name, row.product_sku),
      size: String(row.size),
      packQty: Number(row.pack_qty),
      refundAmount: Number(row.refund_amount),
    });
    returnItemsByReturn.set(row.pos_return_id, existing);
  }
  const returnRefundsByReturn = new Map<string, PosRecentReceipt["returnEvents"][number]["refunds"]>();
  for (const row of refundsRes.rows) {
    const existing = returnRefundsByReturn.get(row.pos_return_id) ?? [];
    existing.push({
      ...mapRefundAllocation(row),
      completedAt: row.completed_at ? toISO(row.completed_at) : null,
      completedByName: row.completed_by_name ?? null,
    });
    returnRefundsByReturn.set(row.pos_return_id, existing);
  }
  const returnEventsByOrder = new Map<string, PosRecentReceipt["returnEvents"]>();
  for (const row of returnRows.rows) {
    const existing = returnEventsByOrder.get(row.order_id) ?? [];
    existing.push({
      id: row.id,
      returnMode: row.return_mode,
      isVoid: Boolean(row.is_void),
      refundAmount: Number(row.refund_amount),
      pricingAdjustmentAmount: Number(row.pricing_adjustment_amount ?? 0),
      remainingAmount: row.remaining_amount_after_return == null
        ? null
        : Number(row.remaining_amount_after_return),
      settlementStatus: row.settlement_status,
      note: row.note ?? null,
      returnedAt: toISO(row.created_at),
      returnedByName: row.returned_by_name ?? null,
      approvedByName: row.approved_by_name ?? null,
      creditNoteNo: row.credit_note_no ?? null,
      items: returnItemsByReturn.get(row.id) ?? [],
      refunds: returnRefundsByReturn.get(row.id) ?? [],
    });
    returnEventsByOrder.set(row.order_id, existing);
  }

  return orderRes.rows.map((row) => ({
    taxRequestUnavailableReason: taxRequestUnavailableReason(Boolean(row.doc_no), row.status === "COMPLETED" && !row.voided_at && !returnEventsByOrder.get(row.id)?.length),
    taxRequestUrl: row.doc_no && row.status === "COMPLETED" && !row.voided_at && !returnEventsByOrder.get(row.id)?.length ? taxRequestUrl(tenantId, row.id) : null,
    orderId: row.id,
    docNo: row.doc_no ?? null,
    receiptNo: row.doc_no ?? null,
    billNo: row.doc_no ?? null,
    sourceChannel: row.channel,
    fulfillmentType: row.fulfillment_type ?? null,
    restaurantServiceMode: row.restaurant_service_mode ?? null,
    returnEligible: !COUNTER_RETURN_UNSUPPORTED_CHANNELS.has(row.channel),
    returnBlockedReason: COUNTER_RETURN_UNSUPPORTED_CHANNELS.has(row.channel)
      ? "MARKETPLACE_MANAGED"
      : null,
    saleLocationId: row.location_id,
    posDeviceId: row.pos_device_id ?? null,
    locationName: row.location_name ?? null,
    branchCode: row.branch_code ?? null,
    posLabel: row.pos_registered_pos_no ?? row.pos_device_code ?? null,
    vat: mapReceiptVat(row),
    roundingAmount: Number(row.order_rounding ?? 0),
    orderStatus: row.status,
    voidedAt: row.voided_at ? toISO(row.voided_at) : null,
    shiftId: row.pos_shift_id ?? null,
    total:
      Math.round(
        (Number(row.total_amount) + Number(row.shipping_fee ?? 0) + Number(row.order_rounding ?? 0)) * 100
      ) / 100,
    cashTendered: row.cash_tendered == null ? null : Number(row.cash_tendered),
    cashChange: row.cash_change == null ? null : Number(row.cash_change),
    paymentMethod: row.payment_method ?? null,
    paymentRef: row.payment_ref ?? null,
    // A restaurant reservation may be created hours before the customer pays. Receipt history
    // must show the settlement time, not the first kitchen round's reservation timestamp.
    soldAt: toISO(row.sold_at),
    offlineTenderedAt: row.pos_offline_tendered_at
      ? toISO(row.pos_offline_tendered_at)
      : null,
    offlineSyncedAt: row.pos_offline_synced_at
      ? toISO(row.pos_offline_synced_at)
      : null,
    cashierName: row.cashier_name ?? null,
    memberNo: row.member_no ?? null,
    memberName: row.member_no ? (row.member_name ?? null) : null,
    // Device reads (recent/last sale) answer without a PIN: show only the last four digits.
    memberPhone: maskPhoneForDevice(row.member_phone),
    // เลขคิวรับของ (10.111) — พิมพ์ซ้ำจากเซิร์ฟเวอร์ต้องได้เลขเดียวกับใบแรก
    pickupQueueLabel: row.pickup_queue_no == null ? null
      : formatPickupQueueNo(Number(row.pickup_queue_no), String(row.pickup_queue_prefix ?? "")),
    ...(shouldPrintMemberPoints({
      loyaltyEnabled: Boolean(row.loyalty_enabled),
      isMember: Boolean(row.member_no),
      pointsEarned: Number(row.points_earned ?? 0),
    }) ? {
      pointsEarned: Number(row.points_earned ?? 0),
      pointsBalance: row.points_balance == null ? null : Number(row.points_balance),
      pointsExpiring: row.points_expiring == null ? null : Number(row.points_expiring),
      pointsExpireAt: row.points_expire_at ? toISO(row.points_expire_at) : null,
    } : { pointsEarned: null, pointsBalance: null, pointsExpiring: null, pointsExpireAt: null }),
    promotionNotes: receiptPromotionNotes(linesRes.rows.filter((line) => line.order_id === row.id)),
    boardGameTimeNotes: boardGameReceiptNotes(row.board_game_charge_snapshot),
    discountLines: discountLinesByOrder.get(row.id) ?? [],
    extraLines: extraLinesByOrder.get(row.id) ?? [],
    payments: paymentsByOrder.get(row.id) ?? [],
    refunds: refundsByOrder.get(row.id) ?? [],
    returnEvents: returnEventsByOrder.get(row.id) ?? [],
    lines: linesByOrder.get(row.id) ?? [],
  }));
}

export type PosReturnResult =
  | { status: "GIFT_RETURN_REQUIRED"; reason: string }
  | { status: "STOCK_REVIEW_REQUIRED"; reason: string }
  | {
      status: "RETURNED";
      /** เลขใบลดหนี้ที่ออกให้การคืนครั้งนี้ — null เมื่อร้านไม่ได้จด VAT */
      creditNoteNo?: string | null;
      posReturnId: string;
      orderId: string;
      refundAmount: number;
      /** เวลาที่สร้างรายการคืนจริงจากฐานข้อมูล (คงเดิมเมื่อ replay idempotency key) */
      returnedAt: string;
      returnedItems: Array<{ orderItemId: string; packQty: number; refundAmount: number }>;
      settlementStatus: "PENDING" | "COMPLETED";
      refunds: PosRefundAllocation[];
      pricingAdjustmentAmount: number;
      remainingAmount: number;
      saleLocationId: string;
      returnLocationId: string;
      crossBranch: boolean;
      replayed: boolean;
    }
  | { status: "ORDER_NOT_FOUND" }
  | { status: "ORDER_NOT_POS" }
  | { status: "CHANNEL_RETURN_MANAGED_EXTERNALLY"; channel: string }
  | { status: "CROSS_BRANCH_APPROVAL_REQUIRED" }
  | { status: "CROSS_BRANCH_SERIAL_PARTIAL_UNSUPPORTED" }
  | { status: "INVALID_ORDER_STATUS"; current: string }
  | { status: "NO_CONFIRMED_PAYMENTS" }
  | { status: "REFUND_METHOD_UNAVAILABLE"; method: PaymentMethod }
  | { status: "IDEMPOTENCY_CONFLICT" }
  | { status: "EMPTY" }
  | { status: "ITEM_NOT_FOUND"; orderItemId: string }
  | { status: "RETURN_QTY_EXCEEDED"; orderItemId: string; remaining: number; requested: number }
  | { status: "TAX_ADJUSTMENT_REVIEW_REQUIRED"; reason: string }
  | { status: "REPRICE_PAYMENT_REQUIRED"; additionalAmount: number; remainingAmount: number }
  | { status: "SHIFT_NOT_OPEN" }
  | { status: "WOULD_OVERDRAW"; available: number | null }
  | { status: "APPROVAL_REQUIRED"; reason: string };

export type PosRefundMethod = PaymentMethod | "PLATFORM_SETTLEMENT";

export type PosRefundAllocation = {
  id: string;
  paymentId: string;
  method: PosRefundMethod;
  amount: number;
  status: "PENDING" | "COMPLETED";
  externalRef: string | null;
};

export type PosPartialReturnResult =
  | { status: "GIFT_RETURN_REQUIRED"; reason: string }
  | { status: "STOCK_REVIEW_REQUIRED"; reason: string }
  | {
      status: "PARTIAL_RETURNED";
      /** เลขใบลดหนี้ที่ออกให้การคืนครั้งนี้ — null เมื่อร้านไม่ได้จด VAT */
      creditNoteNo?: string | null;
      posReturnId: string;
      orderId: string;
      refundAmount: number;
      /** เวลาที่สร้างรายการคืนจริงจากฐานข้อมูล (คงเดิมเมื่อ replay idempotency key) */
      returnedAt: string;
      returnedItems: Array<{ orderItemId: string; packQty: number; refundAmount: number }>;
      settlementStatus: "PENDING" | "COMPLETED";
      refunds: PosRefundAllocation[];
      /** ยอดคืนที่ลดลงเพราะจำนวนคงเหลือไม่ผ่านราคาตามจำนวนเดิม */
      pricingAdjustmentAmount: number;
      /** มูลค่าสุทธิที่ยังคงอยู่บนการขายเดิมหลังการคืนครั้งนี้ */
      remainingAmount: number;
      /** แต้มที่ดึงคืนเพราะการคืนครั้งนี้ (7.96) */
      pointsReversed?: number;
      /** แต้มที่คืนให้ลูกค้าเพราะบิลเดิมใช้แต้มไป */
      pointsReturned?: number;
      saleLocationId: string;
      returnLocationId: string;
      crossBranch: boolean;
      replayed: boolean;
    }
  | { status: "ORDER_NOT_FOUND" }
  | { status: "ORDER_NOT_POS" }
  | { status: "CHANNEL_RETURN_MANAGED_EXTERNALLY"; channel: string }
  | { status: "CROSS_BRANCH_APPROVAL_REQUIRED" }
  | { status: "CROSS_BRANCH_SERIAL_PARTIAL_UNSUPPORTED" }
  | { status: "INVALID_ORDER_STATUS"; current: string }
  | { status: "NO_CONFIRMED_PAYMENTS" }
  | { status: "REFUND_METHOD_UNAVAILABLE"; method: PaymentMethod }
  | { status: "IDEMPOTENCY_CONFLICT" }
  | { status: "EMPTY" }
  | { status: "ITEM_NOT_FOUND"; orderItemId: string }
  | { status: "RETURN_QTY_EXCEEDED"; orderItemId: string; remaining: number; requested: number }
  | { status: "TAX_ADJUSTMENT_REVIEW_REQUIRED"; reason: string }
  | { status: "REPRICE_PAYMENT_REQUIRED"; additionalAmount: number; remainingAmount: number }
  | { status: "SHIFT_NOT_OPEN" }
  | { status: "WOULD_OVERDRAW"; available: number | null }
  | { status: "APPROVAL_REQUIRED"; reason: string; refundAmount: number };

function approvalRuleForRefundAmount(refundAmount: number): {
  requiredPermission: string | null;
  reason: string | null;
} {
  if (refundAmount >= 2000) {
    return {
      requiredPermission: "payment.refund",
      reason: "คืนสินค้าตั้งแต่ 2,000 บาทขึ้นไป ต้องให้ผู้มีสิทธิ์ refund อนุมัติ",
    };
  }
  if (refundAmount >= 500) {
    return {
      requiredPermission: "payment.refund",
      reason: "คืนสินค้าตั้งแต่ 500 บาทขึ้นไป ต้องให้ผู้มีสิทธิ์ refund อนุมัติ",
    };
  }
  return { requiredPermission: null, reason: null };
}

export async function returnPosSale(input: {
  tenantId: string;
  deviceId: string;
  /** กะที่รับคืนจริง; null ยอมได้เฉพาะ replay ของคำขอที่ commit ไปแล้ว */
  shiftId: string | null;
  orderId: string;
  actorUserId: string;
  note?: string | null;
  approvedByUserId?: string | null;
  preferredRefundMethod?: PaymentMethod | null;
  idempotencyKey: string;
}): Promise<PosReturnResult> {
  const result = await processPosReturn({ ...input, mode: "FULL", lines: [] });
  if (result.status !== "PARTIAL_RETURNED") return result;
  return {
    status: "RETURNED",
    creditNoteNo: result.creditNoteNo,
    posReturnId: result.posReturnId,
    orderId: result.orderId,
    refundAmount: result.refundAmount,
    returnedAt: result.returnedAt,
    returnedItems: result.returnedItems,
    settlementStatus: result.settlementStatus,
    refunds: result.refunds,
    pricingAdjustmentAmount: result.pricingAdjustmentAmount,
    remainingAmount: result.remainingAmount,
    saleLocationId: result.saleLocationId,
    returnLocationId: result.returnLocationId,
    crossBranch: result.crossBranch,
    replayed: result.replayed,
  };
}

export async function partiallyReturnPosSale(input: {
  tenantId: string;
  deviceId: string;
  /** กะที่รับคืนจริง; null ยอมได้เฉพาะ replay ของคำขอที่ commit ไปแล้ว */
  shiftId: string | null;
  orderId: string;
  actorUserId: string;
  lines: Array<{ orderItemId: string | number; packQty: number }>;
  note?: string | null;
  approvedByUserId?: string | null;
  preferredRefundMethod?: PaymentMethod | null;
  idempotencyKey: string;
}): Promise<PosPartialReturnResult> {
  return processPosReturn({ ...input, mode: "PARTIAL" });
}

export async function cancelRestaurantOrderLines(input: {
  tenantId: string;
  locationId: string;
  orderId: string;
  actorUserId: string;
  lines: Array<{ orderItemId: string | number; packQty: number; cause: RestaurantCancellationCause }>;
  idempotencyKey: string;
  managerApprovedByUserId?: string | null;
  note?: string | null;
}): Promise<PosPartialReturnResult> {
  const result = await processPosReturn({
    tenantId: input.tenantId,
    deviceId: null,
    shiftId: null,
    orderId: input.orderId,
    actorUserId: input.actorUserId,
    mode: "PARTIAL",
    lines: input.lines.map(({ orderItemId, packQty }) => ({ orderItemId, packQty })),
    note: input.note,
    preferredRefundMethod: null,
    approvedByUserId: null,
    idempotencyKey: input.idempotencyKey,
    restaurantCancellation: {
      expectedLocationId: input.locationId,
      causes: input.lines.map(({ orderItemId, cause }) => ({ orderItemId, cause })),
      merchantAbsorbApprovedByUserId: input.managerApprovedByUserId,
    },
  });
  if (result.status === "PARTIAL_RETURNED" && !result.replayed) {
    const conversation = await query<{ id: string }>(
      `SELECT c.id FROM bms_orders o
        JOIN bms_conversations c ON c.tenant_id = o.tenant_id
          AND c.channel = o.channel AND c.customer_ref = o.customer_ref
       WHERE o.tenant_id = $1 AND o.id = $2
       ORDER BY c.updated_at DESC LIMIT 1`,
      [input.tenantId, input.orderId]
    );
    if (conversation.rows[0]) {
      const reasons = new Set(input.lines.map((line) => line.cause));
      const why = [...reasons].some(isMerchantResponsibleCancellation)
        ? "ร้านไม่สามารถจัดส่งบางรายการได้" : "รายการถูกยกเลิกจากคำขอของลูกค้าหรือแพลตฟอร์ม";
      const adjustment = result.pricingAdjustmentAmount > 0
        ? ` ยอดคืนต่างจากราคาหน้าเมนูเพราะระบบประเมินราคาตามจำนวน/โปรโมชันของรายการที่เหลือใหม่ (ส่วนต่าง ฿${result.pricingAdjustmentAmount.toFixed(2)})`
        : "";
      await sendStaffMessage(input.tenantId, conversation.rows[0].id,
        `${why} ร้านตัดรายการออกแล้ว และคืนเงิน ฿${result.refundAmount.toFixed(2)}${adjustment}`,
        input.actorUserId).catch((error) => console.error("[restaurant] cancellation notification failed", error));
    }
  }
  return result;
}

/**
 * ใบลดหนี้อยู่นอก tx การคืนโดยตั้งใจ แต่ retry ของ POS ต้องกลับมาทำส่วนนี้ซ้ำได้ด้วย:
 * ถ้าคำตอบหายหลัง COMMIT แต่ก่อน/หลังออกเอกสาร การยิง idempotency key เดิมต้อง
 * ได้เลขเดิมหรือเติมเอกสารที่ยังขาด ไม่ใช่ replay เฉพาะ stock/refund แล้วข้ามภาษี
 */
async function ensurePosReturnCreditNote(input: {
  tenantId: string;
  orderId: string;
  posReturnId: string;
  mode: "FULL" | "PARTIAL";
  refundAmount: number;
  actorUserId: string;
  returnedItems: Array<{ orderItemId: string; refundAmount: number }>;
}): Promise<string | null> {
  // คืนของได้ 0 บาทเมื่อของที่เก็บไว้เสียสิทธิ์โปรพอดีกับมูลค่าของที่คืน
  // ไม่มีมูลค่าให้ลดหนี้ จึงไม่ควรสร้างเอกสาร 0 บาทหรือรายงาน error หลอก
  if (input.refundAmount <= 0) return null;
  try {
    const note = await issueCreditNote({
      tenantId: input.tenantId,
      orderId: input.orderId,
      amount: input.refundAmount,
      reason: input.mode === "FULL" ? "รับคืนสินค้าทั้งบิล" : "รับคืนสินค้าบางรายการ",
      issuedBy: input.actorUserId,
      returnRef: input.posReturnId,
      returnedItems: input.returnedItems,
    });
    if (note.status === "ISSUED" || note.status === "ALREADY_ISSUED") return note.document.docNo;
    // NOT_VAT_REGISTERED / NO_ORIGINAL_DOCUMENT เป็นเรื่องปกติ (ร้านไม่จด VAT หรือบิลขาย
    // ก่อนจด VAT) · BAD_AMOUNT แปลว่ายอดคืนเกินใบกำกับเดิม ซึ่งไม่ควรเกิด ต้องมีคนดู
    if (note.status === "BAD_AMOUNT") {
      await reportBmsFailure({
        tenantId: input.tenantId,
        code: "tax.credit_note_failed",
        error: note.reason,
        surface: "staff",
        meta: { orderId: input.orderId, posReturnId: input.posReturnId, status: note.status },
      });
    }
    return null;
  } catch (e) {
    console.error("[POS] ออกใบลดหนี้ไม่สำเร็จ", input.orderId, e);
    await reportBmsFailure({
      tenantId: input.tenantId,
      code: "tax.credit_note_failed",
      error: e,
      surface: "staff",
      meta: { orderId: input.orderId, posReturnId: input.posReturnId },
    });
    return null;
  }
}

export async function processPosReturn(input: {
  tenantId: string;
  deviceId: string | null;
  shiftId: string | null;
  orderId: string;
  actorUserId: string;
  mode: "FULL" | "PARTIAL";
  lines: Array<{ orderItemId: string | number; packQty: number }>;
  note?: string | null;
  approvedByUserId?: string | null;
  preferredRefundMethod?: PaymentMethod | null;
  idempotencyKey: string;
  /**
   * true = การยกเลิกบิลที่กดผิด ไม่ใช่ลูกค้าเอาของมาคืน (7.97)
   * เครื่องจักรคืนของเหมือนกันทุกอย่าง ต่างแค่ธงที่ทำให้รายงานการคืนกรองออกได้
   * — ไม่งั้นการกดผิดจะไปปลุกสัญญาณจับทุจริตใน pos-return-audit
   */
  isVoid?: boolean;
  /** เหตุผลและกะของการยกเลิก — ใช้ประทับบิล/ยกเลิกใบกำกับใน tx เดียวกัน (ดู § void) */
  voidReason?: string | null;
  voidShiftId?: string | null;
  restaurantCancellation?: {
    expectedLocationId: string;
    causes: Array<{ orderItemId: string | number; cause: RestaurantCancellationCause }>;
    merchantAbsorbApprovedByUserId?: string | null;
  };
}, attempt = 1): Promise<PosPartialReturnResult> {
  // The shift is this server's state, not part of the request: a retry after the next shift opened is
  // still the same refund, so a replay is hashed with the shift the first attempt was saved in.
  const requestHashIn = (shiftId: string | null) => crypto.createHash("sha256").update(JSON.stringify({
    orderId: input.orderId, deviceId: input.deviceId, shiftId,
    actorUserId: input.actorUserId, approvedByUserId: input.approvedByUserId?.trim() || null,
    mode: input.mode, note: input.note ?? null, preferredRefundMethod: input.preferredRefundMethod ?? null,
    isVoid: input.isVoid === true, voidReason: input.voidReason ?? null, voidShiftId: input.voidShiftId ? shiftId : null,
    restaurantCancellation: input.restaurantCancellation ?? null,
    lines: input.lines.map((line) => ({ orderItemId: String(line.orderItemId), packQty: line.packQty }))
      .sort((a, b) => a.orderItemId.localeCompare(b.orderItemId)),
  })).digest("hex");
  const requestedMap = new Map<string, number>();
  for (const line of input.lines) {
    const id = parsePosReturnOrderItemId(line.orderItemId);
    if (!id || !Number.isSafeInteger(line.packQty) || line.packQty <= 0) return { status: "EMPTY" };
    const quantity = (requestedMap.get(id) ?? 0) + line.packQty;
    if (!Number.isSafeInteger(quantity)) return { status: "EMPTY" };
    requestedMap.set(id, quantity);
  }
  if (input.mode === "PARTIAL" && requestedMap.size === 0) return { status: "EMPTY" };

  const client = await getClient();
  let clientReleased = false;
  try {
    await beginTenantTx(client, input.tenantId, { editorId: input.actorUserId });

    // Lock before the replay lookup: two concurrent retries must observe one committed return.
    await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 1042))`,
      [JSON.stringify(["pos-return", input.tenantId, input.idempotencyKey])]);

    const replay = await client.query<{
      id: string;
      order_id: string;
      pos_device_id: string | null;
      return_mode: "FULL" | "PARTIAL";
      is_void: boolean;
      refund_amount: string;
      settlement_status: "PENDING" | "COMPLETED";
      created_at: unknown;
      pricing_adjustment_amount: string;
      remaining_amount_after_return: string | null;
      preferred_refund_method: PaymentMethod | null;
      shift_id: string | null;
      sale_location_id: string | null;
      return_location_id: string | null;
      cross_branch: boolean;
      request_hash: string | null;
      note: string | null;
      returned_by: string;
      approved_by: string | null;
    }>(
      `SELECT id, order_id, pos_device_id, return_mode, is_void, refund_amount, settlement_status,
              created_at, pricing_adjustment_amount, remaining_amount_after_return,
              preferred_refund_method, shift_id, sale_location_id, return_location_id, cross_branch,
              request_hash, note, returned_by, approved_by
         FROM bms_pos_returns
        WHERE tenant_id = $1 AND idempotency_key = $2
        LIMIT 1`,
      [input.tenantId, input.idempotencyKey]
    );
    if (replay.rows[0]) {
      const existing = replay.rows[0];
      if (existing.order_id !== input.orderId
          || (existing.request_hash !== null && existing.request_hash !== requestHashIn(existing.shift_id))
          || (existing.request_hash === null && (existing.note !== (input.note ?? null)
            || existing.returned_by !== input.actorUserId
            || (existing.approved_by !== (input.approvedByUserId?.trim() || null)
              && ((input.approvedByUserId?.trim() || null) !== null
                || existing.approved_by !== input.actorUserId))))
          || existing.pos_device_id !== input.deviceId
          || existing.return_mode !== input.mode
          || existing.is_void !== (input.isVoid === true)
          || existing.preferred_refund_method !== (input.preferredRefundMethod ?? null)
          || (input.restaurantCancellation
            && existing.sale_location_id !== input.restaurantCancellation.expectedLocationId)) {
        await client.query("ROLLBACK");
        return { status: "IDEMPOTENCY_CONFLICT" };
      }
      const [items, openItems, refunds] = await Promise.all([
        client.query<{ order_item_id: string; pack_qty: number; refund_amount: string }>(
          `SELECT order_item_id, pack_qty, refund_amount FROM bms_pos_return_items
            WHERE tenant_id = $1 AND pos_return_id = $2 ORDER BY id`,
          [input.tenantId, existing.id]
        ),
        client.query<{ order_item_id: string; pack_qty: number; refund_amount: string }>(
          `SELECT -order_open_item_id AS order_item_id, qty AS pack_qty, refund_amount
             FROM bms_pos_return_open_items
            WHERE tenant_id = $1 AND pos_return_id = $2 ORDER BY id`,
          [input.tenantId, existing.id]
        ),
        client.query<any>(
          `SELECT id, payment_id, method, amount, status, external_ref
             FROM bms_pos_refund_allocations
            WHERE tenant_id = $1 AND pos_return_id = $2 ORDER BY created_at, id`,
          [input.tenantId, existing.id]
        ),
      ]);
      const returnedItems = [...items.rows, ...openItems.rows].map((row) => ({
        orderItemId: String(row.order_item_id),
        packQty: Number(row.pack_qty),
        refundAmount: Number(row.refund_amount),
      }));
      if (!matchesPosReturnReplayLines(input.mode, input.lines, returnedItems)) {
        await client.query("ROLLBACK");
        return { status: "IDEMPOTENCY_CONFLICT" };
      }
      await client.query("ROLLBACK");
      // issueCreditNote เปิด tenant transaction ของตัวเอง จึงคืน connection นี้ก่อน
      // ป้องกัน deadlock เมื่อ instance ตั้ง POSTGRES_POOL_MAX=1
      client.release();
      clientReleased = true;
      const creditNoteNo = input.isVoid
        ? null
        : await ensurePosReturnCreditNote({
            tenantId: input.tenantId,
            orderId: input.orderId,
            posReturnId: existing.id,
            mode: existing.return_mode,
            refundAmount: Number(existing.refund_amount),
            actorUserId: input.actorUserId,
            returnedItems: returnedItems.map((item) => ({
              orderItemId: item.orderItemId,
              refundAmount: item.refundAmount,
            })),
          });
      return {
        status: "PARTIAL_RETURNED",
        posReturnId: existing.id,
        orderId: input.orderId,
        refundAmount: Number(existing.refund_amount),
        returnedAt: toISO(existing.created_at),
        returnedItems,
        settlementStatus: existing.settlement_status,
        refunds: refunds.rows.map(mapRefundAllocation),
        pricingAdjustmentAmount: Number(existing.pricing_adjustment_amount ?? 0),
        remainingAmount: Number(existing.remaining_amount_after_return ?? 0),
        saleLocationId: existing.sale_location_id ?? "",
        returnLocationId: existing.return_location_id ?? "",
        crossBranch: existing.cross_branch,
        creditNoteNo,
        replayed: true,
      };
    }

    // เช็กหลัง replay เสมอ: คำตอบที่หายไปต้อง replay ได้แม้กะเดิมปิดแล้ว แต่คำขอ
    // ใหม่ห้ามรับคืนโดยไม่มีกะที่ถือเงินจริง และห้ามใช้กะของเครื่องอื่นเป็น authority
    if (input.deviceId !== null && !input.shiftId) {
      await client.query("ROLLBACK");
      return { status: "SHIFT_NOT_OPEN" };
    }
    const returnShift = input.deviceId === null ? null : await client.query<{
      id: string;
      opening_float: string;
      location_id: string;
    }>(
      `SELECT s.id, s.opening_float, d.location_id
         FROM bms_pos_shifts s
         JOIN bms_pos_devices d
           ON d.tenant_id = s.tenant_id AND d.id = s.device_id
        WHERE s.tenant_id = $1 AND s.id = $2 AND s.device_id = $3 AND s.status = 'OPEN'
        FOR UPDATE`,
      [input.tenantId, input.shiftId, input.deviceId]
    );
    if (input.deviceId !== null && !returnShift?.rowCount) {
      await client.query("ROLLBACK");
      return { status: "SHIFT_NOT_OPEN" };
    }

    const orderRes = await client.query<{
      id: string;
      status: string;
      channel: string;
      pos_device_id: string | null;
      location_id: string;
      total_amount: string;
      shipping_fee: string | null;
      rounding_amount: string | null;
      discount_amount: string;
      coupon_id: string | null;
      fulfillment_type: "DELIVERY" | "PICKUP" | null;
      extra_total: string;
      extra_taxable: string;
      taxable_amount: string;
      exempt_amount: string;
      vat_amount: string;
    }>(
      `SELECT id, status, channel, pos_device_id, location_id, total_amount, shipping_fee,
              rounding_amount,
              discount_amount, coupon_id, fulfillment_type, taxable_amount, exempt_amount, vat_amount,
              COALESCE((
                SELECT SUM(extra.qty * extra.unit_amount)
                  FROM bms_order_extra_lines extra
                 WHERE extra.tenant_id = bms_orders.tenant_id
                   AND extra.order_id = bms_orders.id
              ), 0) AS extra_total,
              COALESCE((
                SELECT SUM(extra.qty * extra.unit_amount)
                  FROM bms_order_extra_lines extra
                 WHERE extra.tenant_id = bms_orders.tenant_id AND extra.order_id = bms_orders.id
                   AND extra.vat_category <> 'N'
              ), 0) AS extra_taxable
         FROM bms_orders
        WHERE tenant_id = $1 AND id = $2
        FOR UPDATE`,
      [input.tenantId, input.orderId]
    );
    const order = orderRes.rows[0];
    if (!order) {
      await client.query("ROLLBACK");
      return { status: "ORDER_NOT_FOUND" };
    }
    if (input.deviceId !== null && COUNTER_RETURN_UNSUPPORTED_CHANNELS.has(order.channel)) {
      await client.query("ROLLBACK");
      return { status: "CHANNEL_RETURN_MANAGED_EXTERNALLY", channel: order.channel };
    }
    if (input.isVoid && order.pos_device_id !== input.deviceId) {
      await client.query("ROLLBACK");
      return { status: "ORDER_NOT_FOUND" };
    }
    const onlineCancellation = input.deviceId === null && Boolean(input.restaurantCancellation);
    if (input.deviceId === null && !onlineCancellation) {
      await client.query("ROLLBACK");
      return { status: "ORDER_NOT_FOUND" };
    }
    if (onlineCancellation && (
      order.fulfillment_type === null
      || order.location_id !== input.restaurantCancellation!.expectedLocationId
    )) {
      await client.query("ROLLBACK");
      return { status: "ORDER_NOT_FOUND" };
    }
    if (onlineCancellation ? !["PAID", "PACKING"].includes(order.status) : order.status !== "COMPLETED") {
      await client.query("ROLLBACK");
      return { status: "INVALID_ORDER_STATUS", current: order.status };
    }

    // Price-only tax notes do not alter the paid basket. Refunding its old price would
    // overpay/over-credit; a staff accountant must reconcile this case explicitly.
    const taxAdjustments = await client.query(`SELECT 1 FROM bms_tax_documents
      WHERE tenant_id=$1 AND order_id=$2 AND adjustment_kind='PRICE' AND cancelled_at IS NULL LIMIT 1`,
      [input.tenantId, input.orderId]);
    if (taxAdjustments.rowCount) {
      await client.query("ROLLBACK");
      return { status: "TAX_ADJUSTMENT_REVIEW_REQUIRED", reason: "บิลมีใบลด/เพิ่มหนี้ปรับราคา กรุณาให้บัญชีกระทบยอดก่อนคืนสินค้า" };
    }

    const saleLocationId = order.location_id;
    let resolvedReturnLocationId = saleLocationId;
    if (returnShift) {
      const returnLocationId = returnShift.rows[0].location_id;
      // Keep the counter-return authority visibly derived from the device's open shift.
      // The outer value remains the sale branch only for the device-less online path.
      resolvedReturnLocationId = returnLocationId;
    }
    const returnLocationId = resolvedReturnLocationId;
    const crossBranch = saleLocationId !== returnLocationId;
    if (crossBranch) {
      const approvedBy = input.approvedByUserId?.trim() || null;
      const approved = approvedBy
        && approvedBy !== input.actorUserId
        && await cashierHasPermissionInTx(
          client, input.tenantId, approvedBy, "pos.return.cross_branch"
        );
      if (!approved) {
        await client.query("ROLLBACK");
        return { status: "CROSS_BRANCH_APPROVAL_REQUIRED" };
      }
    }

    const itemsRes = await client.query<{
      id: string;
      order_id: string;
      tenant_id: string;
      location_id: string;
      product_sku: string;
      size: string;
      qty: number;
      pack_qty: number | null;
      pack_unit_price: string | null;
      unit_price: string;
      line_amount: string;
      receipt_unit_price: string;
      pricing_snapshot: unknown;
      returned_pack_qty: string | null;
      stock_consumption_version: number;
      restaurant_check_item_id: string | null;
      returned_refund_amount: string | null;
      vat_category: string;
    }>(
      `SELECT oi.id,
              oi.order_id,
              oi.tenant_id,
              oi.location_id,
              oi.product_sku,
              oi.size,
              oi.qty,
              oi.pack_qty,
              oi.pack_unit_price,
              oi.unit_price,
              oi.line_amount,
              oi.receipt_unit_price,
              oi.pricing_snapshot,
              oi.vat_category,
              oi.stock_consumption_version,
              oi.restaurant_check_item_id,
              COALESCE((
                SELECT SUM(pri.pack_qty)
                  FROM bms_pos_return_items pri
                  JOIN bms_pos_returns pr ON pr.id = pri.pos_return_id
                 WHERE pri.tenant_id = oi.tenant_id
                   AND pri.order_item_id = oi.id
                   AND pr.order_id = oi.order_id
              ), 0) AS returned_pack_qty,
              COALESCE((
                SELECT SUM(pri.refund_amount)
                  FROM bms_pos_return_items pri
                  JOIN bms_pos_returns pr ON pr.id = pri.pos_return_id
                 WHERE pri.tenant_id = oi.tenant_id
                   AND pri.order_item_id = oi.id
                   AND pr.order_id = oi.order_id
              ), 0) AS returned_refund_amount
         FROM bms_order_items oi
        WHERE oi.tenant_id = $1
          AND oi.order_id = $2
        ORDER BY oi.id
        FOR UPDATE`,
      [input.tenantId, input.orderId]
    );

    // Preserve BIGSERIAL ids as decimal strings through receipt, selection and refund.
    // The order row is already locked for this return. Open sale lines are append-only
    // under bms_app, so no second row lock is needed (SELECT FOR SHARE requires UPDATE
    // privilege and would defeat the immutable-table grant).
    const openRes = await client.query<{
      id: string; label: string; qty: number; unit_amount: string; line_amount: string;
      vat_category: string; returned_pack_qty: string; returned_refund_amount: string;
    }>(
      `SELECT oi.id, oi.label, oi.qty, oi.unit_amount, oi.line_amount, oi.vat_category,
              COALESCE((SELECT SUM(ri.qty) FROM bms_pos_return_open_items ri
                         JOIN bms_pos_returns pr ON pr.tenant_id=ri.tenant_id AND pr.id=ri.pos_return_id
                        WHERE ri.tenant_id=oi.tenant_id AND ri.order_open_item_id=oi.id
                          AND pr.order_id=oi.order_id),0) AS returned_pack_qty,
              COALESCE((SELECT SUM(ri.refund_amount) FROM bms_pos_return_open_items ri
                         JOIN bms_pos_returns pr ON pr.tenant_id=ri.tenant_id AND pr.id=ri.pos_return_id
                        WHERE ri.tenant_id=oi.tenant_id AND ri.order_open_item_id=oi.id
                          AND pr.order_id=oi.order_id),0) AS returned_refund_amount
         FROM bms_order_open_items oi
        WHERE oi.tenant_id=$1 AND oi.order_id=$2 ORDER BY oi.id`,
      [input.tenantId, input.orderId]
    );
    const orderItems = [
      ...itemsRes.rows.map((row) => ({ ...row, id: String(row.id), isOpen: false })),
      ...openRes.rows.map((row) => ({
        id: `-${row.id}`, order_id: input.orderId, tenant_id: input.tenantId,
        location_id: saleLocationId, product_sku: `OPEN:${row.id}`, size: "",
        qty: Number(row.qty), pack_qty: Number(row.qty), pack_unit_price: null,
        unit_price: row.unit_amount, line_amount: row.line_amount,
        receipt_unit_price: row.unit_amount,
        pricing_snapshot: { source: "SALE", priceTiers: [], promotion: null, modifierUnitPrice: 0 },
        returned_pack_qty: row.returned_pack_qty, returned_refund_amount: row.returned_refund_amount,
        stock_consumption_version: 0, restaurant_check_item_id: null,
        vat_category: row.vat_category, isOpen: true,
      })),
    ];
    const byId = new Map(orderItems.map((row) => [row.id, row]));
    const cancellationCauses = new Map<string, RestaurantCancellationCause>();
    if (input.mode === "PARTIAL") for (const [orderItemId, packQty] of requestedMap) {
      const line = { orderItemId, packQty };
      const item = byId.get(line.orderItemId);
      if (!item) {
        await client.query("ROLLBACK");
        return { status: "ITEM_NOT_FOUND", orderItemId: line.orderItemId };
      }
      const originalPackQty = item.pack_qty ?? item.qty;
      const remaining = Math.max(0, originalPackQty - Number(item.returned_pack_qty ?? 0));
      if (line.packQty > remaining) {
        await client.query("ROLLBACK");
        return { status: "RETURN_QTY_EXCEEDED", orderItemId: line.orderItemId, remaining, requested: line.packQty };
      }
      // A recipe that makes 2 bowls from 3 eggs cannot give back one bowl's eggs. Say which quantity works.
      const consumed = await client.query<{ qty: number }>(
        `SELECT qty FROM bms_order_stock_lines WHERE tenant_id = $1 AND order_id = $2 AND order_item_id = $3`,
        [input.tenantId, input.orderId, item.id]
      );
      const step = divisibleReturnStep(originalPackQty, consumed.rows.map((row) => Number(row.qty)));
      if (line.packQty % step !== 0) {
        await client.query("ROLLBACK");
        return { status: "STOCK_REVIEW_REQUIRED",
          reason: `${item.product_sku} ต้องคืนครั้งละ ${step} หน่วย เพราะวัตถุดิบต่อหน่วยแบ่งไม่ลงตัว / Return ${item.product_sku} in multiples of ${step}; its ingredients do not divide evenly.` };
      }
    }

    if (input.mode === "FULL") {
      for (const item of orderItems) {
        const originalPackQty = item.pack_qty ?? item.qty;
        const remaining = Math.max(0, originalPackQty - Number(item.returned_pack_qty ?? 0));
        if (remaining > 0) requestedMap.set(item.id, remaining);
      }
      if (requestedMap.size === 0) {
        await client.query("ROLLBACK");
        return { status: "EMPTY" };
      }
    }

    if (onlineCancellation) {
      const selected = new Map((input.restaurantCancellation?.causes ?? []).map((row) => [parsePosReturnOrderItemId(row.orderItemId), row.cause]));
      const unavailable = await client.query<{ product_sku: string }>(
        `SELECT product_sku FROM bms_product_menu_unavailability
          WHERE tenant_id = $1 AND location_id = $2
            AND product_sku = ANY($3::text[]) AND resets_at > now()`,
        [input.tenantId, saleLocationId, [...requestedMap.keys()].map((id) => byId.get(id)!.product_sku)]
      );
      const forcedMerchant = new Set(unavailable.rows.map((row) => row.product_sku));
      for (const orderItemId of requestedMap.keys()) {
        const cause = forcedMerchant.has(byId.get(orderItemId)!.product_sku)
          ? "MERCHANT_OUT_OF_STOCK"
          : selected.get(orderItemId);
        if (!cause || !(RESTAURANT_CANCELLATION_CAUSES as readonly string[]).includes(cause)) {
          await client.query("ROLLBACK");
          return { status: "EMPTY" };
        }
        cancellationCauses.set(orderItemId, cause);
      }
    }

    const roundingAmount = Number(order.rounding_amount ?? 0);
    const orderAmount = Math.round((
      Number(order.total_amount) + Number(order.shipping_fee ?? 0) + roundingAmount
    ) * 100) / 100;
    const grossTotal = orderItems.reduce((sum, item) => sum + Number(item.line_amount), 0);
    if (!(grossTotal > 0) || !(orderAmount >= 0)) throw new Error("ยอดบิลสำหรับคำนวณคืนเงินไม่ถูกต้อง");

    const hasGiftEvidence = orderItems.some((item) =>
      normalizePricingSnapshot(item.pricing_snapshot).crossSkuGifts?.length);
    const lineNetTotals = new Map<string, number>();
    let allocatedNet = 0;
    let cumulativeGross = 0;
    orderItems.forEach((item, index) => {
      cumulativeGross += Number(item.line_amount);
      const lineNet = hasGiftEvidence
        ? Math.round((Math.round(orderAmount * cumulativeGross / grossTotal * 100) / 100 - allocatedNet) * 100) / 100
        : index === orderItems.length - 1
        ? Math.round((orderAmount - allocatedNet) * 100) / 100
        : Math.round((orderAmount * (Number(item.line_amount) / grossTotal)) * 100) / 100;
      lineNetTotals.set(item.id, lineNet);
      allocatedNet += lineNet;
    });

    const rawCalculated = [...requestedMap.entries()].map(([orderItemId, packQty]) => {
      const item = byId.get(orderItemId)!;
      const originalPackQty = item.pack_qty ?? item.qty;
      const remainingPackQty = originalPackQty - Number(item.returned_pack_qty ?? 0);
      const remainingLineRefund = Math.max(0,
        Number(lineNetTotals.get(item.id) ?? 0) - Number(item.returned_refund_amount ?? 0));
      const refundAmount = packQty === remainingPackQty
        ? Math.round(remainingLineRefund * 100) / 100
        : Math.min(remainingLineRefund, Math.round(((lineNetTotals.get(item.id) ?? 0) * packQty / originalPackQty) * 100) / 100);
      return { item, packQty, refundAmount };
    });
    const rawRefundAmount = Math.round(rawCalculated.reduce(
      (sum, line) => sum + line.refundAmount, 0
    ) * 100) / 100;

    // ประเมิน "สินค้าที่ลูกค้าเก็บไว้" ใหม่ด้วยกติกาที่ snapshot ตอนขาย
    // ตัวอย่าง: 5 × 100 ได้ราคาส่ง 90 = 450; คืน 1 แล้วเหลือ 4 ไม่ถึงขั้นต่ำ
    // มูลค่าคงเหลือจึงเป็น 400 และคืนได้ 50 ไม่ใช่รักษาราคาส่งแล้วคืน 90
    const returnPricingLines = orderItems.map((item) => ({
        id: item.id,
        sku: item.product_sku,
        size: item.size,
        qty: Number(item.qty),
        packQty: Number(item.pack_qty ?? item.qty),
        returnedPackQty: Number(item.returned_pack_qty ?? 0),
        receiptUnitPrice: Number(item.receipt_unit_price),
        packUnitPrice: item.pack_unit_price == null ? null : Number(item.pack_unit_price),
        pricingSnapshot: item.pricing_snapshot,
        lineAmount: Number(item.line_amount),
        promotionGroup: item.restaurant_check_item_id ? JSON.stringify([item.product_sku, item.size]) : undefined,
      }));
    const remainingPricing = priceRemainingLines(returnPricingLines, requestedMap);
    const giftOriginal = orderItems.map((l) => ({ sku: l.product_sku, size: l.size, qty: Number(l.qty),
      unitPrice: Number(l.receipt_unit_price), eligible: l.pack_unit_price == null }));
    const giftRemaining = giftOriginal.map((l, i) => ({ ...l,
      qty: remainingPricing.lines[i].remainingPackQty * Number(orderItems[i].qty) / Number(orderItems[i].pack_qty ?? orderItems[i].qty) }));
    const missingGifts = missingGiftReturns(giftOriginal, giftRemaining,
      orderItems.flatMap((l) => normalizePricingSnapshot(l.pricing_snapshot).crossSkuGifts ?? []));
    // A previously refunded paid B cannot subsequently be counted as a returned free gift.
    // Require the retained gift back instead of shifting tax value between A and B.
    if (hasGiftEvidence) {
      const beforePricing = priceRemainingLines(returnPricingLines);
      orderItems.forEach((item, index) => {
        const evidence = normalizePricingSnapshot(item.pricing_snapshot).crossSkuGifts ?? [];
        if (item.pack_unit_price != null || !evidence.some(({ rule }) =>
          rule.giftSku === item.product_sku && rule.giftSize === item.size)) return;
        const increaseCents = Math.round((remainingPricing.lines[index].amount - beforePricing.lines[index].amount) * 100);
        if (increaseCents > 0) {
          const qty = Math.ceil(increaseCents / Math.max(1, Math.round(Number(item.receipt_unit_price) * 100)));
          const missing = missingGifts.find((g) => g.sku === item.product_sku && g.size === item.size);
          if (missing) missing.qty = Math.max(missing.qty, qty);
          else missingGifts.push({ sku: item.product_sku, size: item.size, qty });
        }
      });
    }
    if (missingGifts.length) {
      await client.query("ROLLBACK");
      return { status: "GIFT_RETURN_REQUIRED", reason: `ต้องคืนของแถมที่เสียสิทธิ์พร้อมสินค้า: ${missingGifts.map((g) => `${g.sku} (${g.size}) ${g.qty} ชิ้น`).join(", ")}` };
    }
    const allReturned = remainingPricing.lines.every((line) => line.remainingPackQty === 0);
    if (crossBranch && !allReturned) {
      const serialSelection = await client.query(
        `SELECT 1
           FROM bms_product_serials serial
           JOIN bms_order_items oi
             ON oi.tenant_id = serial.tenant_id
            AND oi.order_id = serial.order_id
            AND oi.product_sku = serial.product_sku
            AND oi.size = serial.size
          WHERE serial.tenant_id = $1
            AND serial.order_id = $2
            AND serial.status = 'SOLD'
            AND oi.id = ANY($3::bigint[])
          LIMIT 1`,
        [input.tenantId, input.orderId, [...requestedMap.keys()]]
      );
      if (serialSelection.rowCount) {
        await client.query("ROLLBACK");
        return { status: "CROSS_BRANCH_SERIAL_PARTIAL_UNSUPPORTED" };
      }
    }
    const hasExactSaleTimeRules = orderItems.every((item) =>
      isSaleTimePricingSnapshot(item.pricing_snapshot)
    );
    const extraTotal = Number(order.extra_total ?? 0);
    const originalPricingSubtotal = Math.max(0,
      Number(order.total_amount) + Number(order.discount_amount ?? 0) - extraTotal);
    let effectiveOrderDiscount = Number(order.discount_amount ?? 0);
    if (onlineCancellation && order.coupon_id) {
      const coupon = await client.query<{ min_order_amount: string | null; amount: string | null }>(
        `SELECT c.min_order_amount, d.amount
           FROM bms_coupons c
           LEFT JOIN bms_order_discounts d ON d.tenant_id = c.tenant_id
             AND d.order_id = $2 AND d.source = 'COUPON'
          WHERE c.tenant_id = $1 AND c.id = $3 FOR UPDATE`,
        [input.tenantId, input.orderId, order.coupon_id]
      );
      const merchantCancelledSubtotal = rawCalculated.reduce((sum, line) => (
        isMerchantResponsibleCancellation(cancellationCauses.get(line.item.id)!)
          ? sum + Number(line.item.line_amount) * (line.packQty / Number(line.item.pack_qty ?? line.item.qty))
          : sum
      ), 0);
      const eligibleSubtotal = couponEligibilitySubtotal({
        remainingSubtotal: remainingPricing.pricingSubtotal,
        merchantCancelledSubtotal,
      });
      const minimum = Number(coupon.rows[0]?.min_order_amount ?? 0);
      if (minimum > 0 && eligibleSubtotal + 0.001 < minimum) {
        const removed = Number(coupon.rows[0]?.amount ?? 0);
        await releaseCouponForOrdersInTx(client, [input.orderId]);
        await releaseCustomerCouponReservationsInTx(client, [input.orderId]);
        await client.query(`DELETE FROM bms_order_discounts WHERE tenant_id = $1 AND order_id = $2 AND source = 'COUPON'`, [input.tenantId, input.orderId]);
        await client.query(
          `UPDATE bms_orders SET coupon_id = NULL, coupon_code = NULL,
             discount_amount = GREATEST(0, discount_amount - $3), updated_at = now()
           WHERE tenant_id = $1 AND id = $2`,
          [input.tenantId, input.orderId, removed]
        );
        effectiveOrderDiscount = Math.max(0, effectiveOrderDiscount - removed);
      }
    }
    const originalProductNet = Math.max(0, Number(order.total_amount) - extraTotal);
    // ส่วนลดระดับบิลเดิม (สมาชิก/คูปอง/แต้ม/มือ) ยังคงตามสัดส่วนเดิม
    // เปลี่ยนเฉพาะกลไกราคาตามจำนวนและโปร ซึ่งต้องตรวจจำนวนใหม่
    const orderDiscountRatio = originalPricingSubtotal > 0
      ? Math.min(1, (originalProductNet + Number(order.discount_amount ?? 0) - effectiveOrderDiscount) / originalPricingSubtotal)
      : 1;
    const previousRefundAmount = Math.round(orderItems.reduce(
      (sum, item) => sum + Number(item.returned_refund_amount ?? 0), 0
    ) * 100) / 100;
    const desiredRemainingAmount = allReturned
      ? 0
      : hasExactSaleTimeRules
        ? Math.round((
            Number(order.shipping_fee ?? 0)
            + extraTotal
            + remainingPricing.pricingSubtotal * orderDiscountRatio
            + roundingAmount
          ) * 100) / 100
        : Math.max(0, Math.round((
            orderAmount - previousRefundAmount - rawRefundAmount
          ) * 100) / 100);
    const targetCumulativeRefund = Math.max(0,
      Math.round((orderAmount - desiredRemainingAmount) * 100) / 100);
    let roundedRefundAmount = Math.round(
      (targetCumulativeRefund - previousRefundAmount) * 100
    ) / 100;
    let merchantAbsorbedAmount = 0;
    if (roundedRefundAmount < 0 && onlineCancellation) {
      merchantAbsorbedAmount = Math.round(Math.abs(roundedRefundAmount) * 100) / 100;
      roundedRefundAmount = 0;
      const limitResult = await client.query<{ restaurant_merchant_absorb_limit: string }>(
        `SELECT restaurant_merchant_absorb_limit FROM bms_store_profile WHERE tenant_id = $1`,
        [input.tenantId]
      );
      const approverId = input.restaurantCancellation?.merchantAbsorbApprovedByUserId?.trim() || null;
      const approved = Boolean(approverId && approverId !== input.actorUserId
        && await cashierHasPermissionInTx(client, input.tenantId, approverId, "restaurant.floor.manage"));
      const decision = merchantAbsorbApproval({
        amount: merchantAbsorbedAmount,
        limit: Number(limitResult.rows[0]?.restaurant_merchant_absorb_limit ?? 2000),
        hasDistinctManagerApproval: approved,
      });
      if (!decision.allowed) {
        await client.query("ROLLBACK");
        return { status: "APPROVAL_REQUIRED", reason: "ส่วนต่างที่ร้านรับเกินเพดาน ต้องให้ผู้จัดการยืนยัน", refundAmount: 0 };
      }
    } else if (roundedRefundAmount < 0) {
      await client.query("ROLLBACK");
      return {
        status: "REPRICE_PAYMENT_REQUIRED",
        additionalAmount: Math.max(0, Math.round(Math.abs(roundedRefundAmount) * 100) / 100),
        remainingAmount: desiredRemainingAmount,
      };
    }
    const pricingAdjustmentAmount = hasExactSaleTimeRules
      ? Math.max(0, Math.round((rawRefundAmount - roundedRefundAmount) * 100) / 100)
      : 0;
    const remainingAmount = Math.max(0,
      Math.round((orderAmount - previousRefundAmount - roundedRefundAmount) * 100) / 100);

    // ใบลดหนี้ต้องแจกยอดคืนลงแต่ละบรรทัด และผลรวมต้องตรงยอดเงินจริง
    // Allocate only the value no longer retained, not the average price of paid + free B.
    const retainedById = new Map(remainingPricing.lines.map((line) => [line.id, line.amount]));
    const refundWeight = (line: typeof rawCalculated[number]) => hasGiftEvidence
      ? Math.max(0, Math.round(((lineNetTotals.get(line.item.id) ?? 0)
          - Number(line.item.returned_refund_amount ?? 0)
          - (retainedById.get(line.item.id) ?? 0) * orderDiscountRatio) * 100) / 100)
      : line.refundAmount > 0 ? line.refundAmount : line.packQty * Number(line.item.receipt_unit_price);
    const weightTotal = rawCalculated.reduce((sum, line) => sum + refundWeight(line), 0);
    if (hasGiftEvidence && roundedRefundAmount > 0 && weightTotal <= 0) {
      throw new Error("ไม่สามารถจัดสรรยอดคืนตามหลักฐานราคาตอนขายได้");
    }
    let allocatedRefund = 0;
    let cumulativeWeight = 0;
    const calculated = rawCalculated.map((line, index) => {
      const weight = refundWeight(line);
      cumulativeWeight += weight;
      const refundAmount = hasGiftEvidence
        ? Math.round((Math.round(roundedRefundAmount * (weightTotal > 0 ? cumulativeWeight / weightTotal : 0) * 100) / 100 - allocatedRefund) * 100) / 100
        : index === rawCalculated.length - 1
        ? Math.round((roundedRefundAmount - allocatedRefund) * 100) / 100
        : Math.round((roundedRefundAmount * (weightTotal > 0 ? weight / weightTotal : 0)) * 100) / 100;
      allocatedRefund += refundAmount;
      return { ...line, refundAmount };
    });

    const approvalRule = onlineCancellation
      ? { requiredPermission: null, reason: null }
      : approvalRuleForRefundAmount(roundedRefundAmount);
    let approvedBy = input.approvedByUserId?.trim() || null;
    if (approvalRule.requiredPermission) {
      const actorCanApprove = await cashierHasPermissionInTx(
        client, input.tenantId, input.actorUserId, approvalRule.requiredPermission
      );
      const approverCanApprove = approvedBy
        ? await cashierHasPermissionInTx(client, input.tenantId, approvedBy, approvalRule.requiredPermission)
        : false;
      if (!actorCanApprove && !approverCanApprove) {
        await client.query("ROLLBACK");
        return {
          status: "APPROVAL_REQUIRED",
          reason: approvalRule.reason || "ต้องมีผู้อนุมัติ",
          refundAmount: roundedRefundAmount,
        };
      }
      // ถ้าแคชเชียร์มีสิทธิ์อนุมัติเอง ให้เก็บตัวตนไว้ใน audit column ด้วย
      // ไม่ปล่อย approved_by เป็น NULL จนรายงานแยกไม่ออกว่าอนุมัติแล้วหรือข้อมูลขาด
      if (!approverCanApprove && actorCanApprove) approvedBy = input.actorUserId;
    }

    // The order row is locked above: prior evidence and this new return share one serialised
    // transaction. Replay exits before here; never reconstruct a legacy/retried snapshot.
    const financialHistory = await client.query<{ amount: string; snapshot: unknown }>(
      `SELECT refund_amount::text AS amount, financial_snapshot AS snapshot
         FROM bms_pos_returns WHERE tenant_id=$1 AND order_id=$2 ORDER BY created_at, id LIMIT 1001`,
      [input.tenantId, input.orderId]
    );
    const financialSnapshot = buildReturnFinancialSnapshot({
      amount: roundedRefundAmount.toFixed(2), previousRefund: previousRefundAmount.toFixed(2),
      exactPricing: hasExactSaleTimeRules, allReturned,
      source: { payable: orderAmount.toFixed(2), shipping: order.shipping_fee ?? "0.00",
        rounding: order.rounding_amount ?? "0.00", extras: order.extra_total,
        extraTaxable: order.extra_taxable, taxable: order.taxable_amount, exempt: order.exempt_amount, vat: order.vat_amount },
      lines: calculated.map(line => ({ orderItemId: String(line.item.id), amount: line.refundAmount.toFixed(2),
        vatCategory: line.item.vat_category ?? "UNKNOWN" })),
      previous: financialHistory.rows,
    });
    const ret = await client.query<{ id: string; created_at: unknown }>(
      `INSERT INTO bms_pos_returns
         (tenant_id, order_id, pos_device_id, shift_id, returned_by, approved_by, return_mode,
          refund_amount, settlement_status, idempotency_key, note, is_void, merchant_absorbed_amount,
          pricing_adjustment_amount, remaining_amount_after_return, preferred_refund_method,
          source_channel, sale_location_id, return_location_id, cross_branch, financial_snapshot, request_hash)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'PENDING', $9, $10, $11, $12, $13, $14, $15,
               $16, $17, $18, $19, $20::jsonb, $21)
       RETURNING id, created_at`,
      [input.tenantId, input.orderId, input.deviceId, input.shiftId, input.actorUserId, approvedBy,
        input.mode, roundedRefundAmount, input.idempotencyKey, input.note ?? null,
        input.isVoid === true, merchantAbsorbedAmount, pricingAdjustmentAmount, remainingAmount,
        input.preferredRefundMethod ?? null, order.channel, saleLocationId, returnLocationId,
        crossBranch, JSON.stringify(financialSnapshot), requestHashIn(input.shiftId)]
    );
    const posReturnId = ret.rows[0].id;

    const returnedItems: Array<{ orderItemId: string; packQty: number; refundAmount: number }> = [];

    for (const line of calculated) {
      const item = line.item;
      if (item.isOpen) {
        await client.query(
          `INSERT INTO bms_pos_return_open_items
             (tenant_id,pos_return_id,order_open_item_id,qty,refund_amount)
           VALUES ($1,$2,$3,$4,$5)`,
          [input.tenantId, posReturnId, item.id.slice(1), line.packQty, line.refundAmount]
        );
        returnedItems.push({ orderItemId: item.id, packQty: line.packQty, refundAmount: line.refundAmount });
        continue;
      }
      const originalPackQty = item.pack_qty ?? item.qty;
      const baseQtyPerPack = Math.max(1, Math.round(item.qty / Math.max(1, originalPackQty)));
      const baseQtyToReturn = line.packQty * baseQtyPerPack;

      const returnItem = await client.query<{ id: string }>(
        `INSERT INTO bms_pos_return_items
           (tenant_id, pos_return_id, order_item_id, qty, pack_qty, refund_amount, cancellation_cause, cause_selected_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id`,
        [input.tenantId, posReturnId, item.id, baseQtyToReturn, line.packQty, line.refundAmount,
          cancellationCauses.get(item.id) ?? null, onlineCancellation ? input.actorUserId : null]
      );

      // คืนของที่ขยับจริงจาก expansion view: บิล bundle ต้องคืนส่วนประกอบ ไม่ใช่
      // สร้าง stock ของ SKU แม่ที่ไม่เคยถูกตัดออกไป
      const stockLines = await client.query<{
        product_sku: string;
        size: string;
        qty: number;
      }>(
        `SELECT product_sku, size, qty
           FROM bms_order_stock_lines
          WHERE tenant_id = $1 AND order_id = $2 AND order_item_id = $3
          ORDER BY product_sku, size`,
        [input.tenantId, input.orderId, item.id]
      );
      if (!stockLines.rowCount && !onlineCancellation && Number(item.stock_consumption_version) !== 2) {
        throw new Error(`ไม่พบบรรทัด stock ของรายการ ${item.id}`);
      }

      if (onlineCancellation) {
        for (const stockLine of stockLines.rows) {
          const exactQty = Number(stockLine.qty) * line.packQty / originalPackQty;
          // reserved_stock is INTEGER (3.2), so a fractional release would be rounded by Postgres
          // and leave drift nobody can trace back. Every policy makes this divisible by
          // construction, so a fraction means a malformed consumption snapshot: refuse the
          // cancellation, exactly as the counter-return branch below already does.
          if (!Number.isInteger(exactQty) || exactQty <= 0) {
            throw new Error(`จำนวนส่วนประกอบ ${stockLine.product_sku}/${stockLine.size} สำหรับตัดรายการไม่ลงตัว`);
          }
          const released = await client.query(
            `UPDATE bms_inventory SET reserved_stock = reserved_stock - $5, updated_at = now()
              WHERE tenant_id = $1 AND location_id = $2 AND product_sku = $3 AND size = $4
                AND reserved_stock >= $5`,
            [input.tenantId, saleLocationId, stockLine.product_sku, stockLine.size, exactQty]
          );
          if (!released.rowCount) throw new Error(`reserved stock ของ ${stockLine.product_sku}/${stockLine.size} ไม่พอ`);
          await recordMovement(client, {
            tenantId: input.tenantId, locationId: saleLocationId, sku: stockLine.product_sku,
            size: stockLine.size, type: "RELEASE", qty: exactQty, refOrderId: input.orderId,
            note: `Restaurant line cancellation ${posReturnId}`, actor: input.actorUserId,
          });
        }
        returnedItems.push({ orderItemId: item.id, packQty: line.packQty, refundAmount: line.refundAmount });
        continue;
      }

      for (const stockLine of stockLines.rows) {
        const exactQty = Number(stockLine.qty) * line.packQty / originalPackQty;
        if (!Number.isInteger(exactQty) || exactQty <= 0) {
          throw new Error(`จำนวนส่วนประกอบ ${stockLine.product_sku}/${stockLine.size} สำหรับรับคืนไม่ลงตัว`);
        }

        // สาขารับคืนอาจยังไม่เคยถือ SKU นี้มาก่อน สร้างยอดสาขาที่ศูนย์แล้วบวกของ
        // ที่รับจริงได้ แต่ไม่แตะ reserved_stock ซึ่งเป็นของบิลค้าง ไม่ใช่ของคืน
        await client.query(
          `INSERT INTO bms_inventory
             (tenant_id, location_id, product_sku, size, current_stock, reserved_stock)
           VALUES ($1, $2, $3, $4, $5, 0)
           ON CONFLICT (tenant_id, location_id, product_sku, size) DO UPDATE
             SET current_stock = bms_inventory.current_stock + EXCLUDED.current_stock,
                 updated_at = now()`,
          [input.tenantId, returnLocationId, stockLine.product_sku, stockLine.size, exactQty]
        );

        let remainingBase = exactQty;
        const lotsRes = await client.query<{
          lot_id: string;
          lot_no: string;
          expiry_date: string | null;
          received_at: string | Date;
          supplier_id: string | null;
          unit_cost: string | null;
          note: string | null;
          available_to_return: number;
        }>(
          `SELECT oil.lot_id, lot.lot_no, lot.expiry_date::text AS expiry_date, lot.received_at,
                  lot.supplier_id, lot.unit_cost, lot.note,
                  (oil.qty - COALESCE((
                    SELECT SUM(pril.qty)
                      FROM bms_pos_return_item_lots pril
                      JOIN bms_pos_return_items pri ON pri.id = pril.pos_return_item_id
                     WHERE pril.tenant_id = oil.tenant_id
                       AND pri.order_item_id = oil.order_item_id
                       AND pril.lot_id = oil.lot_id
                  ), 0))::integer AS available_to_return
             FROM bms_order_item_lots oil
             JOIN bms_inventory_lots lot
               ON lot.tenant_id = oil.tenant_id AND lot.id = oil.lot_id
            WHERE oil.tenant_id = $1
              AND oil.order_item_id = $2
              AND lot.product_sku = $3
              AND lot.size = $4
            ORDER BY oil.id FOR UPDATE OF lot`,
          [input.tenantId, item.id, stockLine.product_sku, stockLine.size]
        );
        const returnableLots = lotsRes.rows
          .filter(lot => Number(lot.available_to_return) > 0)
          .map(lot => ({ ...lot, qty: Number(lot.available_to_return) }));
        if (lotsRes.rowCount && returnableLots.reduce((sum, lot) => sum + lot.qty, 0) < exactQty) {
          await client.query("ROLLBACK");
          return { status: "STOCK_REVIEW_REQUIRED", reason: `จำนวน lot ต้นทางของ ${stockLine.product_sku}/${stockLine.size} ไม่พอสำหรับรับคืน` };
        }
        const lotReceiptError = await validateTransferLotReceiptInTx(client, {
          tenantId: input.tenantId, locationId: returnLocationId,
          productSku: stockLine.product_sku, size: stockLine.size,
          receivedQty: exactQty, lots: returnableLots,
        });
        if (lotReceiptError) {
          await client.query("ROLLBACK");
          return { status: "STOCK_REVIEW_REQUIRED", reason: lotReceiptError };
        }
        for (const lot of lotsRes.rows) {
          if (remainingBase <= 0) break;
          const giveBack = Math.min(remainingBase, Math.max(0, lot.available_to_return));
          if (giveBack <= 0) continue;

          let restockLotId = lot.lot_id;
          if (crossBranch) {
            const restocked = await client.query<{ id: string }>(
              `INSERT INTO bms_inventory_lots
                 (tenant_id, location_id, product_sku, size, lot_no, expiry_date,
                  received_at, supplier_id, unit_cost, qty, note)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
               ON CONFLICT (tenant_id, location_id, product_sku, size, lot_no) DO UPDATE
                 SET qty = bms_inventory_lots.qty + EXCLUDED.qty,
                     updated_at = now()
               WHERE bms_inventory_lots.expiry_date IS NOT DISTINCT FROM EXCLUDED.expiry_date
               RETURNING id`,
              [input.tenantId, returnLocationId, stockLine.product_sku, stockLine.size,
                lot.lot_no, lot.expiry_date, lot.received_at, lot.supplier_id,
                lot.unit_cost, giveBack, lot.note]
            );
            if (!restocked.rowCount) {
              throw new Error(`lot ${lot.lot_no} ที่สาขารับคืนมีวันหมดอายุไม่ตรงกับต้นทาง`);
            }
            restockLotId = restocked.rows[0].id;
          } else {
            await client.query(
              `UPDATE bms_inventory_lots
                  SET qty = qty + $3, updated_at = now()
                WHERE tenant_id = $1 AND id = $2`,
              [input.tenantId, lot.lot_id, giveBack]
            );
          }
          await inheritQualityHold(client,input.tenantId,lot.lot_id,restockLotId,input.actorUserId);
          await client.query(
            `INSERT INTO bms_pos_return_item_lots
               (tenant_id, pos_return_item_id, lot_id, restock_lot_id, qty)
             VALUES ($1, $2, $3, $4, $5)`,
            [input.tenantId, returnItem.rows[0].id, lot.lot_id, restockLotId, giveBack]
          );
          remainingBase -= giveBack;
        }
        if (lotsRes.rowCount && remainingBase > 0) {
          throw new Error(`จำนวน lot ต้นทางของ ${stockLine.product_sku}/${stockLine.size} ไม่พอสำหรับรับคืน`);
        }

        await recordMovement(client, {
          tenantId: input.tenantId,
          locationId: returnLocationId,
          sku: stockLine.product_sku,
          size: stockLine.size,
          type: "RETURN",
          qty: exactQty,
          refOrderId: input.orderId,
          note: `POS return ${posReturnId}${crossBranch ? ` from ${saleLocationId}` : ""}`,
          orderItemId: item.id,
          returnId: posReturnId,
          actor: input.actorUserId,
        });
      }
      returnedItems.push({ orderItemId: item.id, packQty: line.packQty, refundAmount: line.refundAmount });
    }

    const payments = await client.query<{
      id: string; method: PosRefundMethod; amount: string; allocated: string;
    }>(
      `SELECT p.id, p.method, p.amount,
              COALESCE((SELECT SUM(a.amount) FROM bms_pos_refund_allocations a
                         WHERE a.tenant_id = p.tenant_id AND a.payment_id = p.id), 0) AS allocated
         FROM bms_payments p
        WHERE p.tenant_id = $1 AND p.order_id = $2
          AND p.status IN ('CONFIRMED','REFUNDED')
        ORDER BY p.id
        FOR UPDATE`,
      [input.tenantId, input.orderId]
    );
    if (!payments.rowCount) {
      await client.query("ROLLBACK");
      return { status: "NO_CONFIRMED_PAYMENTS" };
    }

    const preferredRefundMethod = input.preferredRefundMethod ?? null;
    if (preferredRefundMethod && !payments.rows.some((payment) =>
      payment.method === preferredRefundMethod
      && Number(payment.amount) - Number(payment.allocated) > 0.001
    )) {
      await client.query("ROLLBACK");
      return { status: "REFUND_METHOD_UNAVAILABLE", method: preferredRefundMethod };
    }
    const orderedPayments = orderRefundPaymentsForAllocation(payments.rows, preferredRefundMethod);

    // เงินสดคืนออกจากกะที่รับคืน ไม่ใช่กะขายเดิม และต้องมีเงินจริงตาม ledger พอ
    // ก่อน commit; โหมดนับปิดตายังปฏิเสธได้แต่ห้ามเผยยอดที่ควรมีใน response
    let previewRemaining = roundedRefundAmount;
    let plannedCashRefund = 0;
    for (const payment of orderedPayments) {
      if (previewRemaining <= 0.001) break;
      const available = Math.max(0, Number(payment.amount) - Number(payment.allocated));
      const amount = Math.round(Math.min(available, previewRemaining) * 100) / 100;
      if (payment.method === "CASH") plannedCashRefund = Math.round((plannedCashRefund + amount) * 100) / 100;
      previewRemaining = Math.round((previewRemaining - amount) * 100) / 100;
    }
    if (plannedCashRefund > 0 && input.deviceId !== null) {
      const drawer = await drawerExpectedInTx(
        client, input.tenantId, input.shiftId!, Number(returnShift!.rows[0].opening_float)
      );
      if (plannedCashRefund > drawer + 0.001) {
        const blind = (await getVatSettings(input.tenantId)).blindClose;
        await client.query("ROLLBACK");
        return { status: "WOULD_OVERDRAW", available: blind ? null : drawer };
      }
    }

    let remainingRefund = roundedRefundAmount;
    /** ส่วนที่หักออกจากหนี้แทนการจ่ายเงินคืน (9.30) */
    let arRefundAmount = 0;
    let storeCreditRefundAmount = 0;
    const refunds: PosRefundAllocation[] = [];
    for (const payment of orderedPayments) {
      if (remainingRefund <= 0.001) break;
      const available = Math.max(0, Number(payment.amount) - Number(payment.allocated));
      const amount = Math.round(Math.min(available, remainingRefund) * 100) / 100;
      if (amount <= 0) continue;
      // ขายเชื่อ (9.30) จบทันทีเหมือนเงินสด: การลดหนี้ไม่มีขาที่ต้องไปทำกับธนาคาร
      // หรือเครื่องรูดบัตร · ถ้าปล่อยเป็น PENDING กะจะปิดไม่ได้จนกว่าจะมีคนไปกด
      // ยืนยันการคืนเงินที่ไม่มีเงินให้คืน
      const completed = payment.method === "CASH" || payment.method === "CREDIT";
      const allocationCompleted = onlineCancellation ? false : completed;
      if (payment.method === "STORE_CREDIT") storeCreditRefundAmount = Math.round((storeCreditRefundAmount + amount) * 100) / 100;
      if (payment.method === "CREDIT") arRefundAmount = Math.round((arRefundAmount + amount) * 100) / 100;
      const allocation = await client.query<any>(
        `INSERT INTO bms_pos_refund_allocations
           (tenant_id, pos_return_id, payment_id, method, amount, status,
            completed_by, completed_at, completed_shift_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7,
                 CASE WHEN $6 = 'COMPLETED' THEN now() ELSE NULL END,
                 CASE WHEN $6 = 'COMPLETED' THEN $8::uuid ELSE NULL END)
         RETURNING id, payment_id, method, amount, status, external_ref`,
        [input.tenantId, posReturnId, payment.id, payment.method, amount,
          allocationCompleted ? "COMPLETED" : "PENDING", allocationCompleted ? input.actorUserId : null,
          input.shiftId]
      );
      refunds.push(mapRefundAllocation(allocation.rows[0]));
      remainingRefund = Math.round((remainingRefund - amount) * 100) / 100;

      if (allocationCompleted && Number(payment.allocated) + amount >= Number(payment.amount) - 0.01) {
        await client.query(
          `UPDATE bms_payments SET status = 'REFUNDED', verified_by = $3,
              refunded_at = COALESCE(refunded_at, now()), updated_at = now()
            WHERE tenant_id = $1 AND id = $2 AND status = 'CONFIRMED'`,
          [input.tenantId, payment.id, input.actorUserId]
        );
      }
    }
    if (remainingRefund > 0.01) throw new Error(`ยอด payment ที่ยังคืนได้ไม่พอ (ขาด ${remainingRefund.toFixed(2)})`);

    const settlementStatus: "PENDING" | "COMPLETED" = refunds.every((refund) => refund.status === "COMPLETED")
      ? "COMPLETED"
      : "PENDING";
    await client.query(
      `UPDATE bms_pos_returns SET settlement_status = $3, updated_at = now()
        WHERE tenant_id = $1 AND id = $2`,
      [input.tenantId, posReturnId, settlementStatus]
    );

    if (onlineCancellation && merchantAbsorbedAmount > 0) {
      await client.query(
        `INSERT INTO bms_order_discounts (tenant_id, order_id, source, label, amount)
         VALUES ($1,$2,'MERCHANT_ABSORBED','ร้านรับส่วนต่างจากการตัดรายการ',$3)
         ON CONFLICT (order_id, source) DO UPDATE
           SET amount = bms_order_discounts.amount + EXCLUDED.amount`,
        [input.tenantId, input.orderId, merchantAbsorbedAmount]
      );
      await client.query(
        `UPDATE bms_orders SET discount_amount = discount_amount + $3, updated_at = now()
          WHERE tenant_id = $1 AND id = $2`,
        [input.tenantId, input.orderId, merchantAbsorbedAmount]
      );
    }

    if (onlineCancellation) {
      await cancelKitchenTicketsForOrderItemsInTx(client, input.tenantId, input.orderId, [...requestedMap.keys()]);
      await client.query(
        `UPDATE bms_delivery_order_lines dl
            SET status='CANCELLED',updated_at=now()
           FROM bms_delivery_orders d
          WHERE dl.tenant_id=$1 AND dl.delivery_order_id=d.id
            AND d.tenant_id=$1 AND d.bms_order_id=$2
            AND dl.bms_order_item_id=ANY($3::bigint[])`,
        [input.tenantId, input.orderId, [...requestedMap.keys()]],
      );
      const causes = [...new Set(cancellationCauses.values())];
      const delivery = await client.query<{ id: string }>(
        `UPDATE bms_delivery_orders
            SET local_status=CASE WHEN $3 THEN 'CANCELLED' ELSE local_status END,
                cancelled_at=CASE WHEN $3 THEN COALESCE(cancelled_at,now()) ELSE cancelled_at END,
                cancellation_source=CASE
                  WHEN 'PLATFORM_CANCELLED'=ANY($4::text[]) THEN 'PLATFORM'
                  WHEN 'CUSTOMER_CHANGED'=ANY($4::text[]) THEN 'CUSTOMER'
                  ELSE 'MERCHANT' END,
                cancellation_reason=array_to_string($4::text[],','),
                payment_status=CASE WHEN $5 > 0 THEN 'REFUND_PENDING' ELSE payment_status END,
                updated_at=now()
          WHERE tenant_id=$1 AND bms_order_id=$2
          RETURNING id`,
        [input.tenantId, input.orderId, allReturned, causes, roundedRefundAmount],
      );
      if (delivery.rows[0]) {
        await client.query(
          `INSERT INTO bms_delivery_order_events
            (tenant_id,delivery_order_id,event_kind,actor_type,actor_id,source,safe_detail)
           VALUES ($1,$2,'ORDER_LINES_CANCELLED','USER',$3,'POS',$4::jsonb)`,
          [input.tenantId, delivery.rows[0].id, input.actorUserId,
            JSON.stringify({ orderItemIds: [...requestedMap.keys()], causes, refundAmount: roundedRefundAmount,
              refundStatus: settlementStatus, allReturned })],
        );
      }
    }

    if (allReturned) {
      await client.query(
        `UPDATE bms_orders SET status = 'RETURNED', returned_at = COALESCE(returned_at, now()), updated_at = now()
          WHERE tenant_id = $1 AND id = $2
            AND status = ANY($3::text[])`,
        [input.tenantId, input.orderId, onlineCancellation ? ["PAID", "PACKING"] : ["COMPLETED"]]
      );
      // The customer of an online order is not at the counter to hear it. A counter return is.
      if (onlineCancellation) await enqueueOrderStatusEmailInTx(client, input.tenantId, input.orderId, "cancelled");
      // เลขเครื่อง (8.3) — ปลดเฉพาะตอนคืนครบทั้งบิล
      //
      // คืนบางส่วนปลดไม่ได้ เพราะระบบไม่รู้ว่าลูกค้าเอา "เครื่องไหน" มาคืน — เก็บเลข
      // ตอนขายเป็นชุดต่อบรรทัด ไม่ได้ผูกเลขกับชิ้นที่คืน · เดาว่าเป็นเครื่องแรกในชุด
      // แล้วบันทึกจะทำให้ประวัติประกันชี้ผิดเครื่อง ซึ่งแย่กว่าไม่ปลดเลย
      // (ที่ปลดได้คือกรณีคืนทั้งบิล ซึ่งของทุกชิ้นกลับมาแน่นอน)
      await client.query(
        `UPDATE bms_product_serials
            SET status = 'RETURNED', location_id = $3, returned_at = now(), updated_at = now()
          WHERE tenant_id = $1 AND order_id = $2 AND status = 'SOLD'`,
        [input.tenantId, input.orderId, returnLocationId]
      );
    }
    // แต้มสะสม (7.96) — ต้องอยู่ใน tx เดียวกับสต็อกและเงินที่คืน
    // ไม่ทำข้อนี้: ซื้อ → ได้แต้ม → คืนของ → เก็บแต้มไว้ = ปั๊มแต้มฟรี
    // ratio คิดจากยอดคืนครั้งนี้ ÷ ยอดสุทธิบิลเดิม (ผลรวมทุกครั้งไม่เกิน 1
    // เพราะ remainingRefund ด้านบนบังคับว่าคืนเกินยอดที่จ่ายมาไม่ได้)
    const refundRatio = orderAmount > 0 ? roundedRefundAmount / orderAmount : 0;
    const loyaltyReversal = await reversePointsForReturnInTx(client, {
      tenantId: input.tenantId,
      orderId: input.orderId,
      posReturnId,
      ratio: refundRatio,
      actorUserId: input.actorUserId,
    });

    // เครดิตร้าน (8.9) — ส่วนที่จ่ายด้วยบัตรต้องกลับเข้าบัตรเดิม เท่าที่ allocation ข้างบนหักจากบัตร
    // ไม่ทำ = ลูกค้าที่จ่ายด้วยบัตรแล้วคืนของ เสียเงินบนบัตรไปเปล่า ๆ
    // (ทาง cancelOrder มีของตัวเองแล้ว แต่การคืนของ POS ไม่ผ่านทางนั้น)
    await reverseCreditForReturnInTx(client, input.tenantId, {
      orderId: input.orderId,
      posReturnId,
      amount: storeCreditRefundAmount,
      actorUserId: input.actorUserId,
    });

    // ลูกหนี้การค้า (9.30) — ส่วนที่ยังไม่ได้จ่ายต้องหายไปจากหนี้ ไม่ใช่จ่ายเงินคืน
    //
    // ยอดมาจากตัว allocation ที่เพิ่งสร้าง ไม่ใช่จาก ratio: allocation ถูกจำกัดด้วย
    // "ยอดที่จ่ายมาด้วยวิธีนี้ลบที่คืนไปแล้ว" อยู่แล้ว จึงตรงเป๊ะและไม่มีเศษสะสม
    // ต่างจากการคูณสัดส่วนซึ่งคืนบางส่วนหลายครั้งแล้วปัดเศษเพี้ยนได้
    if (arRefundAmount > 0) {
      await reduceArForReturnInTx(client, input.tenantId, {
        orderId: input.orderId,
        posReturnId,
        amount: arRefundAmount,
        actorUserId: input.actorUserId,
        isVoid: input.isVoid === true,
      });
    }

    await client.query(
      `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
       VALUES ($1, $2, $3, $4, $5)`,
      [input.tenantId, input.actorUserId, onlineCancellation ? "order.line.cancel" : "pos.return", input.orderId, JSON.stringify({
        posReturnId,
        shiftId: input.shiftId,
        sourceChannel: order.channel,
        saleLocationId,
        returnLocationId,
        crossBranch,
        mode: input.mode,
        refundAmount: roundedRefundAmount,
        approvedBy,
        settlementStatus,
        pricingAdjustmentAmount,
        remainingAmount,
        merchantAbsorbedAmount,
        financialSnapshotVersion: financialSnapshot.version,
        financialSnapshotPolicy: financialSnapshot.policy,
        financialSnapshotIssues: financialSnapshot.issues,
        cancellationCauses: [...cancellationCauses.entries()],
        pointsReversed: loyaltyReversal.earnedReversed,
        pointsReturned: loyaltyReversal.redeemedReturned,
        // การยกเลิกบิลเดินผ่านเครื่องจักรตัวเดียวกับการคืน — ติดธงไว้ ไม่งั้นรายงาน
        // ที่นับ "การคืน" จาก audit log จะนับบิลที่กดผิดรวมไปด้วย
        isVoid: input.isVoid === true,
      })]
    );

    // ---- ยกเลิกบิล: ประทับตราในทรานแซกชันเดียวกับเงินที่คืน (7.97) ----------
    //
    // เดิมสองอย่างนี้อยู่คนละทรานแซกชัน (คืนเงินจบ → เปิด tx ใหม่มาประทับ) ซึ่ง
    // เปิดช่องที่เครื่องดับกลางทางแล้วบิลถูกคืนเงินไปแล้วแต่ voided_at ยังว่าง
    // ใบกำกับยังไม่ถูกยกเลิก และกดซ้ำจะได้ ALREADY_RETURNED เพราะด่านตรวจของ
    // voidPosSale เห็นว่ามีการคืนแล้ว → บิลค้างสถานะที่แก้ได้ด้วยมือเท่านั้น
    //
    // ใบกำกับถูก "ยกเลิก" ไม่ใช่ "ลบ" — เลขที่ออกไปแล้วต้องคงอยู่ในลำดับเสมอ
    // ใบที่หายไปจากลำดับเลขคือสิ่งแรกที่ผู้ตรวจสอบจะถาม และตอบไม่ได้
    if (input.isVoid) {
      const voidReason = (input.voidReason ?? "").trim();
      await client.query(
        `UPDATE bms_orders SET voided_at = now(), voided_by = $3, void_reason = $4, updated_at = now()
          WHERE tenant_id = $1 AND id = $2 AND voided_at IS NULL`,
        [input.tenantId, input.orderId, input.actorUserId, voidReason]
      );
      const cancelledTaxDocuments = await client.query<{ id: string }>(
        `UPDATE bms_tax_documents
            SET cancelled_at = now(), cancelled_reason = $3
          WHERE tenant_id = $1 AND order_id = $2 AND cancelled_at IS NULL
          RETURNING id`,
        [input.tenantId, input.orderId, `ยกเลิกบิล: ${voidReason}`]
      );
      for (const document of cancelledTaxDocuments.rows) {
        await cancelQueuedTaxDocumentInTx(
          client,
          input.tenantId,
          document.id,
          "ยกเลิกก่อนนำส่ง: void บิลหน้าร้าน"
        );
      }
      // ครัวต้องหยุดทำอาหารของบิลที่ยกเลิกไปแล้ว — ตั๋วที่ค้างบนกระดานหลัง void
      // แปลว่าเงินคืนไปแล้วแต่ของยังถูกทำและถูกทิ้ง โดยไม่มีใครรู้ว่าทำไม
      await cancelKitchenTicketsForOrderInTx(client, input.tenantId, input.orderId);
      // เลขคิวรับของ (10.111) ของบิลที่ยกเลิกต้องหายจากจอเรียกคิวในทรานแซกชันเดียวกัน
      await cancelPickupQueueForOrderInTx(client, input.tenantId, input.orderId);
      // การลบยอดขายออกจากกะคือช่องทุจริตตรงที่สุดที่ POS มี — ต้องมีบรรทัดของตัวเอง
      // ใน audit log กลาง พร้อมชื่อผู้อนุมัติ ไม่ใช่แค่ voided_by บนบิล
      await client.query(
        `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
         VALUES ($1, $2, 'pos.void', $3, $4)`,
        [input.tenantId, input.actorUserId, input.orderId, JSON.stringify({
          shiftId: input.voidShiftId ?? null,
          deviceId: input.deviceId,
          approvedBy: input.approvedByUserId ?? null,
          reason: voidReason,
          refundAmount: roundedRefundAmount,
        })]
      );
    }

    await client.query("COMMIT");
    // ใบลดหนี้ใช้ transaction แยกตาม invariant ของ tax document อย่าถือ connection
    // การคืนค้างไว้ระหว่างเปิด transaction ใบลดหนี้ (pool ขนาด 1 จะรอกันตลอดไป)
    client.release();
    clientReleased = true;
    if (onlineCancellation && allReturned) void deliverOrderStatusEmails(input.tenantId, input.orderId);

    // ใบลดหนี้ (7.95) — รับคืนสินค้าแล้วต้องออกเอกสารลดยอด ไม่ใช่ลบบิลทิ้ง
    // ออกนอกทรานแซกชันการคืนโดยตั้งใจ: ของคืนเข้าคลังและเงินคืนไปแล้ว
    // การออกเอกสารล้มต้องไม่ย้อนสิ่งที่เกิดขึ้นจริงหน้าเคาน์เตอร์
    // ร้านที่ไม่ได้จด VAT จะได้ NOT_VAT_REGISTERED แล้วข้ามไปเอง
    const creditNoteNo = input.isVoid
      ? null
      : await ensurePosReturnCreditNote({
          tenantId: input.tenantId,
          orderId: input.orderId,
          posReturnId,
          mode: input.mode,
          refundAmount: roundedRefundAmount,
          actorUserId: input.actorUserId,
          // ส่งรายการที่คืนจริงไปด้วย — คืนเฉพาะของยกเว้น VAT ต้องไม่ลด VAT
          returnedItems: returnedItems.map((item) => ({
            orderItemId: item.orderItemId,
            refundAmount: item.refundAmount,
          })),
        });

    return {
      status: "PARTIAL_RETURNED",
      posReturnId,
      orderId: input.orderId,
      refundAmount: roundedRefundAmount,
      returnedAt: toISO(ret.rows[0].created_at),
      returnedItems,
      settlementStatus,
      refunds,
      pricingAdjustmentAmount,
      remainingAmount,
      creditNoteNo,
      pointsReversed: loyaltyReversal.earnedReversed,
      pointsReturned: loyaltyReversal.redeemedReturned,
      saleLocationId,
      returnLocationId,
      crossBranch,
      replayed: false,
    };
  } catch (err) {
    if (!clientReleased) {
      try { await client.query("ROLLBACK"); } catch {}
      if (isDeadlock(err) && attempt < DEADLOCK_ATTEMPTS) {
        // Nothing was saved. The same key makes the repeat the same return.
        client.release();
        clientReleased = true;
        await deadlockPause(attempt);
        return processPosReturn(input, attempt + 1);
      }
    }
    throw err;
  } finally {
    if (!clientReleased) client.release();
  }
}

function mapRefundAllocation(row: any): PosRefundAllocation {
  return {
    id: String(row.id),
    paymentId: String(row.payment_id),
    method: row.method as PosRefundMethod,
    amount: Number(row.amount),
    status: row.status as "PENDING" | "COMPLETED",
    externalRef: row.external_ref ?? null,
  };
}

export type CompletePosRefundResult =
  | { status: "COMPLETED"; allocation: PosRefundAllocation; returnSettlementStatus: "PENDING" | "COMPLETED"; replayed: boolean }
  | { status: "NOT_FOUND" }
  | { status: "SHIFT_NOT_OPEN" }
  | { status: "APPROVAL_REQUIRED" }
  | { status: "PROVIDER_CONFIRMATION_REQUIRED" }
  | { status: "REFERENCE_REQUIRED" };

/** ยืนยันหลังคืนเงินจริงผ่านเครื่องบัตร/QR/wallet แล้วเท่านั้น */
export async function completePosRefundAllocation(input: {
  tenantId: string;
  deviceId: string;
  /** Authenticated device branch; online refunds may be settled only from this branch. */
  locationId: string;
  /** กะที่ยืนยันเงินจริง; null ยอมได้เฉพาะ replay ที่ allocation เสร็จแล้ว */
  shiftId: string | null;
  allocationId: string;
  actorUserId: string;
  externalRef?: string | null;
}): Promise<CompletePosRefundResult> {
  const client = await getClient();
  try {
    await beginTenantTx(client, input.tenantId, { editorId: input.actorUserId });
    if (!(await cashierHasPermissionInTx(client, input.tenantId, input.actorUserId, "payment.refund"))) {
      await client.query("ROLLBACK");
      return { status: "APPROVAL_REQUIRED" };
    }
    const res = await client.query<any>(
      `SELECT a.*, pr.order_id, pr.shift_id AS return_shift_id, o.pos_shift_id AS sale_shift_id,
              (pr.pos_device_id IS NULL) AS online_refund
         FROM bms_pos_refund_allocations a
         JOIN bms_pos_returns pr ON pr.id = a.pos_return_id AND pr.tenant_id = a.tenant_id
         JOIN bms_orders o ON o.id = pr.order_id AND o.tenant_id = pr.tenant_id
        WHERE a.tenant_id = $1 AND a.id = $2
          AND (pr.pos_device_id = $3 OR (
            pr.pos_device_id IS NULL
            AND o.location_id = $4
            AND o.fulfillment_type IS NOT NULL
          ))
        FOR UPDATE`,
      [input.tenantId, input.allocationId, input.deviceId, input.locationId]
    );
    const row = res.rows[0];
    if (!row) {
      await client.query("ROLLBACK");
      return { status: "NOT_FOUND" };
    }
    if (row.status === "COMPLETED") {
      const statusRes = await client.query<{ settlement_status: "PENDING" | "COMPLETED" }>(
        `SELECT settlement_status FROM bms_pos_returns WHERE tenant_id = $1 AND id = $2`,
        [input.tenantId, row.pos_return_id]
      );
      await client.query("ROLLBACK");
      return {
        status: "COMPLETED",
        allocation: mapRefundAllocation(row),
        returnSettlementStatus: statusRes.rows[0]?.settlement_status ?? "PENDING",
        replayed: true,
      };
    }
    if (row.method === "PLATFORM_SETTLEMENT") {
      await client.query("ROLLBACK");
      return { status: "PROVIDER_CONFIRMATION_REQUIRED" };
    }
    if (!input.shiftId) {
      await client.query("ROLLBACK");
      return { status: "SHIFT_NOT_OPEN" };
    }
    const effectiveReturnShiftId = row.return_shift_id ?? row.sale_shift_id ?? null;
    if (!row.online_refund && effectiveReturnShiftId !== input.shiftId) {
      await client.query("ROLLBACK");
      return { status: "NOT_FOUND" };
    }
    const openShift = await client.query(
      `SELECT 1 FROM bms_pos_shifts
        WHERE tenant_id = $1 AND id = $2 AND device_id = $3 AND status = 'OPEN'
        FOR UPDATE`,
      [input.tenantId, input.shiftId, input.deviceId]
    );
    if (!openShift.rowCount) {
      await client.query("ROLLBACK");
      return { status: "SHIFT_NOT_OPEN" };
    }
    const externalRef = input.externalRef?.trim() || null;
    if ((row.online_refund || row.method !== "CASH") && !externalRef) {
      await client.query("ROLLBACK");
      return { status: "REFERENCE_REQUIRED" };
    }
    const updated = await client.query<any>(
      `UPDATE bms_pos_refund_allocations
          SET status = 'COMPLETED', external_ref = $3, completed_by = $4,
              completed_at = now(), completed_shift_id = $5, updated_at = now()
        WHERE tenant_id = $1 AND id = $2
        RETURNING id, payment_id, method, amount, status, external_ref`,
      [input.tenantId, input.allocationId, externalRef, input.actorUserId, input.shiftId]
    );
    const paid = await client.query<{ amount: string; completed: string }>(
      `SELECT p.amount,
              COALESCE(SUM(a.amount) FILTER (WHERE a.status = 'COMPLETED'), 0) AS completed
         FROM bms_payments p
         LEFT JOIN bms_pos_refund_allocations a
           ON a.tenant_id = p.tenant_id AND a.payment_id = p.id
        WHERE p.tenant_id = $1 AND p.id = $2
        GROUP BY p.id, p.amount`,
      [input.tenantId, row.payment_id]
    );
    if (Number(paid.rows[0]?.completed ?? 0) >= Number(paid.rows[0]?.amount ?? 0) - 0.01) {
      await client.query(
        `UPDATE bms_payments SET status = 'REFUNDED', verified_by = $3,
            refunded_at = COALESCE(refunded_at, now()), updated_at = now()
          WHERE tenant_id = $1 AND id = $2 AND status = 'CONFIRMED'`,
        [input.tenantId, row.payment_id, input.actorUserId]
      );
    }
    const pending = await client.query(
      `SELECT 1 FROM bms_pos_refund_allocations
        WHERE tenant_id = $1 AND pos_return_id = $2 AND status = 'PENDING' LIMIT 1`,
      [input.tenantId, row.pos_return_id]
    );
    const returnSettlementStatus: "PENDING" | "COMPLETED" = pending.rowCount ? "PENDING" : "COMPLETED";
    await client.query(
      `UPDATE bms_pos_returns SET settlement_status = $3, updated_at = now()
        WHERE tenant_id = $1 AND id = $2`,
      [input.tenantId, row.pos_return_id, returnSettlementStatus]
    );
    await client.query(
      `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
       VALUES ($1, $2, 'pos.refund.complete', $3, $4)`,
      [input.tenantId, input.actorUserId, row.order_id,
        JSON.stringify({
          allocationId: input.allocationId,
          onlineRefund: Boolean(row.online_refund),
          method: row.method,
          amount: Number(row.amount),
          shiftId: input.shiftId,
        })]
    );
    await client.query("COMMIT");
    return {
      status: "COMPLETED",
      allocation: mapRefundAllocation(updated.rows[0]),
      returnSettlementStatus,
      replayed: false,
    };
  } catch (err) {
    try { await client.query("ROLLBACK"); } catch {}
    throw err;
  } finally {
    client.release();
  }
}

// ---------------------------------------------------------------
// พักบิล (7.97)
// ---------------------------------------------------------------
//
// ตะกร้าที่พักไว้ไม่จองสต็อกโดยตั้งใจ (ดูเหตุผลในไฟล์ migration) จึงไม่มีอะไร
// ต้องคืนตอนลบ — ลบทิ้งได้ตรง ๆ · ราคาไม่ถูกล็อกด้วย: cart ที่เก็บไว้มีแค่
// sku/size/แพ็ก/จำนวน ตอนเรียกกลับมา createOrder คิดราคาจาก catalog ใหม่เสมอ
// ถ้าล็อกราคาไว้ ร้านที่ขึ้นราคาตอนบ่ายจะขายราคาเช้าให้บิลที่พักค้างไว้

export type PosParkedSale = {
  id: string;
  label: string;
  itemCount: number;
  subtotalHint: number;
  cart: unknown;
  parkedByName: string | null;
  createdAt: string;
  pharmacyReview: {
    assessmentId: string;
    caseCode: string;
    status: string | null;
    canResume: boolean;
    requiresSafetyCheck: boolean;
  } | null;
};

type PosParkedCartPayload = {
  version: 2;
  lines: unknown[];
  member?: unknown;
  pointsToRedeem?: string;
  couponCode?: string;
  extraLines?: unknown;
  openItems?: unknown;
  pharmacyReview?: {
    assessmentId?: string | null;
    caseCode?: string | null;
    requiresSafetyCheck?: boolean;
  } | null;
};

function parkedCartLines(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === "object" && Array.isArray((raw as any).lines)) {
    return (raw as any).lines;
  }
  return [];
}

function parkedPharmacyReview(raw: unknown): {
  assessmentId: string;
  caseCode: string;
  requiresSafetyCheck: boolean;
} | null {
  const review = raw && typeof raw === "object"
    ? ((raw as any).pharmacyReview ?? (raw as any).meta?.pharmacyReview ?? null)
    : null;
  const assessmentId = typeof review?.assessmentId === "string" ? review.assessmentId.trim() : "";
  if (!assessmentId) return null;
  const caseCode = typeof review?.caseCode === "string" && review.caseCode.trim()
    ? review.caseCode.trim()
    : assessmentId.slice(0, 8);
  return {
    assessmentId,
    caseCode,
    requiresSafetyCheck: review?.requiresSafetyCheck === true,
  };
}

function parkedReviewCanResume(status: string | null | undefined): boolean {
  return status === "APPROVED";
}

/** เพดานต่อกะ — พักได้ไม่จำกัดแล้วรายการจะยาวจนเรียกกลับผิดใบ ซึ่งแย่กว่าพักไม่ได้ */
const MAX_PARKED_PER_SHIFT = 20;

export async function listParkedSales(
  tenantId: string, shiftId: string
): Promise<PosParkedSale[]> {
  const res = await query(
    `SELECT p.id, p.label, p.item_count, p.subtotal_hint, p.cart, p.created_at,
            COALESCE(u.name, u.email) AS parked_by_name
       FROM bms_pos_parked_sales p
       LEFT JOIN users u ON u.id = p.parked_by
      WHERE p.tenant_id = $1 AND p.shift_id = $2
      ORDER BY p.created_at DESC`,
    [tenantId, shiftId]
  );
  const reviewIds = Array.from(new Set(
    res.rows
      .map((row: any) => parkedPharmacyReview(row.cart)?.assessmentId ?? null)
      .filter((value): value is string => Boolean(value))
  ));
  const reviewStatusById = new Map<string, string>();
  if (reviewIds.length > 0) {
    const reviews = await query<{ id: string; status: string }>(
      `SELECT id, status
         FROM bms_pharmacy_assessments
        WHERE tenant_id = $1 AND id = ANY($2::uuid[]) AND deleted_at IS NULL`,
      [tenantId, reviewIds]
    );
    for (const row of reviews.rows) reviewStatusById.set(row.id, row.status);
  }
  return res.rows.map((r: any) => ({
    id: r.id,
    label: r.label,
    itemCount: Number(r.item_count ?? 0),
    subtotalHint: Number(r.subtotal_hint ?? 0),
    cart: r.cart,
    parkedByName: r.parked_by_name ?? null,
    createdAt: toISO(r.created_at),
    pharmacyReview: (() => {
      const review = parkedPharmacyReview(r.cart);
      if (!review) return null;
      const status = reviewStatusById.get(review.assessmentId) ?? null;
      return {
        assessmentId: review.assessmentId,
        caseCode: review.caseCode,
        status,
        canResume: parkedReviewCanResume(status),
        requiresSafetyCheck: review.requiresSafetyCheck,
      };
    })(),
  }));
}

export type ParkSaleResult =
  | { status: "PARKED"; parked: PosParkedSale }
  | { status: "SHIFT_NOT_OPEN" }
  | { status: "TOO_MANY"; limit: number }
  | { status: "EMPTY" };

export async function parkSale(input: {
  tenantId: string;
  deviceId: string;
  shiftId: string;
  parkedBy: string;
  label: string;
  cart: unknown;
  itemCount: number;
  subtotalHint: number;
}): Promise<ParkSaleResult> {
  const label = input.label.trim();
  if (!label) return { status: "EMPTY" };
  const parkedOpen = parsePosOpenItems((input.cart as PosParkedCartPayload | null)?.openItems);
  if (!parkedOpen.ok) return { status: "EMPTY" };
  if (parkedCartLines(input.cart).length === 0 && parkedOpen.items.length === 0) return { status: "EMPTY" };

  const shift = await query<{ id: string; location_id: string }>(
    `SELECT id, location_id FROM bms_pos_shifts
      WHERE tenant_id = $1 AND id = $2 AND device_id = $3 AND status = 'OPEN'`,
    [input.tenantId, input.shiftId, input.deviceId]
  );
  if (!shift.rowCount) return { status: "SHIFT_NOT_OPEN" };

  const count = await query<{ n: string }>(
    `SELECT COUNT(*)::text AS n FROM bms_pos_parked_sales WHERE tenant_id = $1 AND shift_id = $2`,
    [input.tenantId, input.shiftId]
  );
  if (Number(count.rows[0]?.n ?? 0) >= MAX_PARKED_PER_SHIFT) {
    return { status: "TOO_MANY", limit: MAX_PARKED_PER_SHIFT };
  }

  const res = await query(
    `INSERT INTO bms_pos_parked_sales
       (tenant_id, location_id, device_id, shift_id, parked_by, label, cart, item_count, subtotal_hint)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     RETURNING id, label, item_count, subtotal_hint, cart, created_at`,
    [input.tenantId, shift.rows[0].location_id, input.deviceId, input.shiftId, input.parkedBy,
      label, JSON.stringify(input.cart), Math.max(0, Math.trunc(input.itemCount)),
      Math.max(0, Math.round(Number(input.subtotalHint) * 100) / 100)]
  );
  const r: any = res.rows[0];
  return {
    status: "PARKED",
    parked: {
      id: r.id, label: r.label, itemCount: Number(r.item_count), subtotalHint: Number(r.subtotal_hint),
      cart: r.cart, parkedByName: null, createdAt: toISO(r.created_at),
      pharmacyReview: (() => {
        const review = parkedPharmacyReview(r.cart);
        if (!review) return null;
        return {
          assessmentId: review.assessmentId,
          caseCode: review.caseCode,
          status: null,
          canResume: false,
          requiresSafetyCheck: review.requiresSafetyCheck,
        };
      })(),
    },
  };
}

/**
 * เรียกบิลพักกลับมา = อ่านตะกร้าแล้วลบแถวทิ้งในคำสั่งเดียว
 * ทำเป็นสองขั้น (อ่านแล้วค่อยลบ) ไม่ได้ เพราะสองเครื่องที่แชร์กะเดียวกันจะเรียก
 * ใบเดียวกันกลับมาพร้อมกันแล้วได้ตะกร้าซ้ำสองจอ
 */
export async function resumeParkedSale(
  tenantId: string, shiftId: string, parkedId: string
): Promise<
  | { status: "RESUMED"; cart: unknown; label: string }
  | { status: "NOT_FOUND" }
  | { status: "PHARMACY_REVIEW_PENDING"; assessmentId: string; caseCode: string; reviewStatus: string | null }
> {
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId);
    const parked = await client.query<{ cart: unknown; label: string }>(
      `SELECT cart, label
         FROM bms_pos_parked_sales
        WHERE tenant_id = $1 AND shift_id = $2 AND id = $3
        FOR UPDATE`,
      [tenantId, shiftId, parkedId]
    );
    if (!parked.rowCount) {
      await client.query("ROLLBACK");
      return { status: "NOT_FOUND" };
    }
    const review = parkedPharmacyReview(parked.rows[0].cart);
    if (review) {
      const assessment = await client.query<{ status: string }>(
        `SELECT status
           FROM bms_pharmacy_assessments
          WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
        [tenantId, review.assessmentId]
      );
      const reviewStatus = assessment.rows[0]?.status ?? null;
      if (!parkedReviewCanResume(reviewStatus)) {
        await client.query("ROLLBACK");
        return {
          status: "PHARMACY_REVIEW_PENDING",
          assessmentId: review.assessmentId,
          caseCode: review.caseCode,
          reviewStatus,
        };
      }
    }
    await client.query(
      `DELETE FROM bms_pos_parked_sales
        WHERE tenant_id = $1 AND shift_id = $2 AND id = $3`,
      [tenantId, shiftId, parkedId]
    );
    await client.query("COMMIT");
    return { status: "RESUMED", cart: parked.rows[0].cart, label: parked.rows[0].label };
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    throw error;
  } finally {
    client.release();
  }
}

export async function deleteParkedSale(
  tenantId: string, shiftId: string, parkedId: string
): Promise<boolean> {
  const res = await query(
    `DELETE FROM bms_pos_parked_sales WHERE tenant_id = $1 AND shift_id = $2 AND id = $3`,
    [tenantId, shiftId, parkedId]
  );
  return (res.rowCount ?? 0) > 0;
}

export type PosPharmacyReviewRequestResult =
  | { status: "REVIEW_REQUESTED"; assessmentId: string; caseCode: string; parked: PosParkedSale }
  | {
      status: "REVIEW_REQUESTED_UNPARKED";
      assessmentId: string;
      caseCode: string;
      reason: string;
      limit?: number;
      requiresSafetyCheck?: boolean;
    }
  | { status: "SHIFT_NOT_OPEN" }
  | { status: "EMPTY" }
  | { status: "TOO_MANY"; limit: number }
  | { status: "INVALID_PACK"; sku: string; packCode: string }
  | { status: "NOT_REQUIRED" }
  | {
      status:
        | "PHARMACY_POLICY_UNKNOWN"
        | "PHARMACY_PRESCRIPTION_REQUIRED"
        | "PHARMACY_ONLINE_SALE_PROHIBITED"
        | "PHARMACY_QUANTITY_LIMIT_EXCEEDED";
      sku: string;
      salePolicy: string;
      maxQuantity?: number;
      requested?: number;
      blockers?: Array<{ status: string; sku: string; salePolicy: string; maxQuantity?: number; requested?: number }>;
    };

async function findParkedSaleByAssessmentId(
  tenantId: string,
  shiftId: string,
  assessmentId: string,
): Promise<PosParkedSale | null> {
  const parked = await query<any>(
    `SELECT p.id, p.label, p.item_count, p.subtotal_hint, p.cart, p.created_at,
            COALESCE(u.name, u.email) AS parked_by_name
       FROM bms_pos_parked_sales p
       LEFT JOIN users u ON u.id = p.parked_by
      WHERE p.tenant_id = $1
        AND p.shift_id = $2
        AND p.cart->'pharmacyReview'->>'assessmentId' = $3
      ORDER BY p.created_at DESC
      LIMIT 1`,
    [tenantId, shiftId, assessmentId]
  );
  if (!parked.rowCount) return null;
  const reviewStatus = await query<{ status: string }>(
    `SELECT status
       FROM bms_pharmacy_assessments
      WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
    [tenantId, assessmentId]
  );
  const row = parked.rows[0];
  const review = parkedPharmacyReview(row.cart);
  const status = reviewStatus.rows[0]?.status ?? null;
  return {
    id: row.id,
    label: row.label,
    itemCount: Number(row.item_count ?? 0),
    subtotalHint: Number(row.subtotal_hint ?? 0),
    cart: row.cart,
    parkedByName: row.parked_by_name ?? null,
    createdAt: toISO(row.created_at),
    pharmacyReview: review
      ? {
          assessmentId: review.assessmentId,
          caseCode: review.caseCode,
          status,
          canResume: parkedReviewCanResume(status),
          requiresSafetyCheck: review.requiresSafetyCheck,
        }
      : null,
  };
}

export async function requestPosPharmacyReview(input: {
  tenantId: string;
  deviceId: string;
  shiftId: string;
  cashierUserId: string;
  idempotencyKey: string;
  customerId?: string | null;
  label: string;
  lines: PosSaleLine[];
  parkedCart: PosParkedCartPayload | unknown;
  itemCount: number;
  subtotalHint: number;
}): Promise<PosPharmacyReviewRequestResult> {
  const idempotencyKey = input.idempotencyKey.trim();
  if (!idempotencyKey || idempotencyKey.length > 240) {
    throw new Error("idempotencyKey ไม่ถูกต้อง");
  }
  const shiftRes = await query<{ id: string; location_id: string; device_id: string }>(
    `SELECT id, location_id, device_id
       FROM bms_pos_shifts
      WHERE tenant_id = $1 AND id = $2 AND status = 'OPEN'`,
    [input.tenantId, input.shiftId]
  );
  if (!shiftRes.rowCount) return { status: "SHIFT_NOT_OPEN" };
  const shift = shiftRes.rows[0];
  if (shift.device_id !== input.deviceId) return { status: "SHIFT_NOT_OPEN" };
  const parkedCount = await query<{ n: string }>(
    `SELECT COUNT(*)::text AS n FROM bms_pos_parked_sales WHERE tenant_id = $1 AND shift_id = $2`,
    [input.tenantId, input.shiftId]
  );
  if (Number(parkedCount.rows[0]?.n ?? 0) >= MAX_PARKED_PER_SHIFT) {
    return { status: "TOO_MANY", limit: MAX_PARKED_PER_SHIFT };
  }

  const canonical = await canonicalizePosSaleLines(
    input.tenantId, shift.location_id, input.lines, "RETAIL_POS"
  );
  if (!canonical.ok) return { status: "INVALID_PACK", sku: canonical.sku, packCode: canonical.packCode };
  const items = canonical.items;
  if (items.length === 0) return { status: "EMPTY" };

  const client = await getClient();
  let reviewableSkus = new Set<string>();
  let requiresSafetyCheck = false;
  try {
    await beginTenantTx(client, input.tenantId, { editorId: input.cashierUserId });
    const pharmacySale = await checkPharmacySaleInTx(client, input.tenantId, items, null, "counter");
    await client.query("ROLLBACK");
    if (pharmacySale.allowed) return { status: "NOT_REQUIRED" };
    const blockers = pharmacySale.blockers ?? [];
    // เกณฑ์อยู่ที่ productPolicyDecision.ts ที่เดียว และใช้ชุดของ **เคาน์เตอร์** ซึ่งกว้าง
    // กว่าออนไลน์หนึ่งตัว: ยาที่ต้องมีใบสั่งแพทย์ · เคสจากเครื่องขายส่งเข้าคิวได้เพราะของ
    // ถูกส่งมือต่อมือที่ร้าน ไม่ได้ส่งออกไปทางอินเทอร์เน็ต · หน้าร้านจึงมีสองทางเลือกพร้อมกัน:
    // กด PIN ที่เครื่อง (9.29) หรือส่งเข้าคิวถ้าต้องซักประวัติยาว/เภสัชกรไม่อยู่
    const reviewable = blockers.filter((blocker) => isPharmacistReviewableBlock(blocker.status, "counter"));
    if (reviewable.length === 0 || reviewable.length !== blockers.length) {
      const blocker = blockers.find((candidate): candidate is typeof candidate & {
        status:
          | "PHARMACY_POLICY_UNKNOWN"
          | "PHARMACY_PRESCRIPTION_REQUIRED"
          | "PHARMACY_ONLINE_SALE_PROHIBITED"
          | "PHARMACY_QUANTITY_LIMIT_EXCEEDED";
      } => !isPharmacistReviewableBlock(candidate.status, "counter"));
      if (!blocker) return { status: "NOT_REQUIRED" };
      return {
        status: blocker.status,
        sku: blocker.sku,
        salePolicy: blocker.salePolicy,
        ...(blocker.maxQuantity == null ? {} : { maxQuantity: blocker.maxQuantity }),
        ...(blocker.requested == null ? {} : { requested: blocker.requested }),
        ...(blockers.length === 0 ? {} : { blockers }),
      };
    }
    reviewableSkus = new Set(reviewable.map((blocker) => blocker.sku));
    requiresSafetyCheck = reviewable.some((blocker) => blocker.status === "PHARMACY_SAFETY_CHECK_REQUIRED");
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    throw error;
  } finally {
    client.release();
  }

  const reviewItems = items
    .filter((item) => reviewableSkus.has(item.sku))
    .map((item) => ({ sku: item.sku, size: item.size, qty: item.qty }));
  if (reviewItems.length === 0) return { status: "NOT_REQUIRED" };

  const created = await createProductReviewAssessmentOnce({
    tenantId: input.tenantId,
    channelId: POS_CHANNEL,
    customerId: input.customerId ?? null,
    locationId: shift.location_id,
    items: reviewItems,
    requiresSafetyCheck,
    sourceMeta: {
      source: "pos",
      shiftId: input.shiftId,
      deviceId: input.deviceId,
      cashierUserId: input.cashierUserId,
      idempotencyKey,
      label: input.label.trim(),
    },
  });
  const assessmentId = created.assessmentId;
  const caseCode = assessmentId.slice(0, 8);
  const existingParked = await findParkedSaleByAssessmentId(input.tenantId, input.shiftId, assessmentId);
  if (existingParked) {
    return { status: "REVIEW_REQUESTED", assessmentId, caseCode, parked: existingParked };
  }
  const parkedPayload = Array.isArray(input.parkedCart)
    ? {
        version: 2 as const,
        lines: input.parkedCart,
        pharmacyReview: { assessmentId, caseCode, requiresSafetyCheck },
      }
    : {
        ...(input.parkedCart as Record<string, unknown>),
        version: 2 as const,
        lines: parkedCartLines(input.parkedCart),
        pharmacyReview: { assessmentId, caseCode, requiresSafetyCheck },
      };
  const parked = await parkSale({
    tenantId: input.tenantId,
    deviceId: input.deviceId,
    shiftId: input.shiftId,
    parkedBy: input.cashierUserId,
    label: input.label,
    cart: parkedPayload,
    itemCount: input.itemCount,
    subtotalHint: input.subtotalHint,
  });
  if (parked.status !== "PARKED") {
    return {
      status: "REVIEW_REQUESTED_UNPARKED",
      assessmentId,
      caseCode,
      ...(parked.status === "TOO_MANY" ? { limit: parked.limit } : {}),
      requiresSafetyCheck,
      reason:
        parked.status === "TOO_MANY"
          ? `พักบิลได้สูงสุด ${parked.limit} บิลต่อกะ`
          : parked.status === "SHIFT_NOT_OPEN"
            ? "กะปิดไปแล้ว"
            : "พักบิลไม่สำเร็จ",
    };
  }
  return { status: "REVIEW_REQUESTED", assessmentId, caseCode, parked: parked.parked };
}

// ---------------------------------------------------------------
// เงินเข้า-ออกลิ้นชัก (7.97)
// ---------------------------------------------------------------

export type PosCashMovement = {
  id: string;
  direction: "IN" | "OUT";
  amount: number;
  reason: string;
  actorName: string | null;
  approvedByName: string | null;
  createdAt: string;
};

export async function listCashMovements(
  tenantId: string, shiftId: string
): Promise<PosCashMovement[]> {
  const res = await query(
    `SELECT m.id, m.direction, m.amount, m.reason, m.created_at,
            COALESCE(a.name, a.email) AS actor_name,
            COALESCE(p.name, p.email) AS approved_by_name
       FROM bms_pos_cash_movements m
       LEFT JOIN users a ON a.id = m.actor_user_id
       LEFT JOIN users p ON p.id = m.approved_by
      WHERE m.tenant_id = $1 AND m.shift_id = $2
      ORDER BY m.created_at`,
    [tenantId, shiftId]
  );
  return res.rows.map((r: any) => ({
    id: r.id,
    direction: r.direction,
    amount: Number(r.amount),
    reason: r.reason,
    actorName: r.actor_name ?? null,
    approvedByName: r.approved_by_name ?? null,
    createdAt: toISO(r.created_at),
  }));
}

export type CashMovementResult =
  /**
   * drawerAfter = null เมื่อร้านเปิดโหมดนับปิดตา (8.0)
   *
   * ตัวเลขนี้คือ "ยอดที่ควรมีในลิ้นชัก" ตรง ๆ — ถ้าคืนให้ตอนกะยังเปิด แคชเชียร์
   * นำเงินเข้า ฿1 ครั้งเดียวก็อ่านคำตอบของการนับปิดตาได้ทั้งหมด
   */
  | { status: "RECORDED"; movement: PosCashMovement; drawerAfter: number | null; replayed: boolean }
  | { status: "SHIFT_NOT_OPEN" }
  | { status: "INVALID"; reason: string }
  /** available = null ด้วยเหตุผลเดียวกัน — ยังปฏิเสธรายการ แต่ไม่บอกว่าเหลือเท่าไร */
  | { status: "WOULD_OVERDRAW"; available: number | null };

/**
 * บันทึกเงินเข้า/ออกลิ้นชัก
 *
 * เงินออกห้ามเกินเงินที่ควรอยู่ในลิ้นชักตอนนั้น — ไม่ใช่เพราะระบบรู้ว่ามีเงินจริง
 * เท่าไร แต่เพราะรายการที่ทำให้ยอด "ที่ควรมี" ติดลบคือรายการที่กรอกผิดแน่นอน
 * (เช่น พิมพ์ 5000 แทน 500) ปล่อยผ่านแล้วตัวเลขปิดกะจะอธิบายไม่ได้ทั้งกะ
 */
export async function recordCashMovement(input: {
  tenantId: string;
  deviceId: string;
  shiftId: string;
  direction: "IN" | "OUT";
  amount: number;
  reason: string;
  actorUserId: string;
  approvedByUserId?: string | null;
  idempotencyKey: string;
}): Promise<CashMovementResult> {
  const amount = Math.round(Number(input.amount) * 100) / 100;
  if (!Number.isFinite(amount) || amount <= 0) return { status: "INVALID", reason: "จำนวนเงินไม่ถูกต้อง" };
  const reason = input.reason.trim();
  if (!reason) return { status: "INVALID", reason: "ต้องระบุเหตุผล" };
  if (reason.length > 200) return { status: "INVALID", reason: "เหตุผลยาวเกินไป" };
  const idempotencyKey = input.idempotencyKey.trim();
  if (!idempotencyKey || idempotencyKey.length > 240) {
    return { status: "INVALID", reason: "idempotencyKey ไม่ถูกต้อง" };
  }
  if (input.direction === "OUT") {
    const approver = input.approvedByUserId?.trim();
    if (!approver || approver.toLowerCase() === input.actorUserId.trim().toLowerCase()) {
      return { status: "INVALID", reason: "เงินออกจากลิ้นชักต้องมีผู้อนุมัติคนละคน" };
    }
  }

  const client = await getClient();
  try {
    await beginTenantTx(client, input.tenantId, { editorId: input.actorUserId });

    // ล็อกแถวกะไว้ระหว่างคิดยอด — สองเครื่องที่แชร์กะเดียวกันถอนพร้อมกันได้ไม่งั้น
    const shift = await client.query<{ id: string; opening_float: string }>(
      `SELECT id, opening_float FROM bms_pos_shifts
        WHERE tenant_id = $1 AND id = $2 AND device_id = $3 AND status = 'OPEN'
        FOR UPDATE`,
      [input.tenantId, input.shiftId, input.deviceId]
    );
    if (!shift.rowCount) {
      await client.query("ROLLBACK");
      return { status: "SHIFT_NOT_OPEN" };
    }

    const drawer = await drawerExpectedInTx(client, input.tenantId, input.shiftId, Number(shift.rows[0].opening_float));
    // โหมดนับปิดตายังต้องกันการถอนเกิน (รายการที่ทำให้ยอดติดลบคือรายการที่กรอกผิด)
    // แต่ห้ามบอกว่าเหลือเท่าไร ไม่งั้นข้อความ error กลายเป็นช่องอ่านคำตอบ
    const blind = (await getVatSettings(input.tenantId)).blindClose;
    const replay = await client.query<any>(
      `SELECT id, shift_id, device_id, direction, amount, reason,
              actor_user_id, approved_by, created_at
         FROM bms_pos_cash_movements
        WHERE tenant_id = $1 AND idempotency_key = $2`,
      [input.tenantId, idempotencyKey]
    );
    if (replay.rows[0]) {
      const r = replay.rows[0];
      await client.query("ROLLBACK");
      if (r.shift_id !== input.shiftId || r.device_id !== input.deviceId
        || r.direction !== input.direction || Number(r.amount) !== amount
        || r.reason !== reason || r.actor_user_id !== input.actorUserId
        || (r.approved_by ?? null) !== (input.approvedByUserId?.trim() || null)) {
        return { status: "INVALID", reason: "idempotencyKey นี้ใช้กับรายการเงินอื่นแล้ว" };
      }
      return {
        status: "RECORDED",
        replayed: true,
        drawerAfter: blind ? null : drawer,
        movement: {
          id: r.id, direction: r.direction, amount: Number(r.amount), reason: r.reason,
          actorName: null, approvedByName: null, createdAt: toISO(r.created_at),
        },
      };
    }
    if (input.direction === "OUT" && amount > drawer + 0.001) {
      await client.query("ROLLBACK");
      return { status: "WOULD_OVERDRAW", available: blind ? null : drawer };
    }

    const res = await client.query(
      `INSERT INTO bms_pos_cash_movements
         (tenant_id, shift_id, device_id, direction, amount, reason, actor_user_id, approved_by, idempotency_key)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       RETURNING id, direction, amount, reason, created_at`,
      [input.tenantId, input.shiftId, input.deviceId, input.direction, amount, reason,
        input.actorUserId, input.approvedByUserId ?? null, idempotencyKey]
    );

    // เงินที่เข้า-ออกลิ้นชักโดยไม่ผ่านการขายต้องอยู่ใน audit log กลางด้วย ไม่ใช่
    // เฉพาะในตารางของตัวเอง — คนที่ตรวจว่า "ใครหยิบเงินออกบ้างเดือนนี้" ไล่จาก
    // audit log ที่เดียว ไม่ได้รู้ว่ามีตาราง bms_pos_cash_movements อยู่
    await client.query(
      `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
       VALUES ($1, $2, 'pos.cash.movement', $3, $4)`,
      [input.tenantId, input.actorUserId, res.rows[0].id, JSON.stringify({
        shiftId: input.shiftId,
        deviceId: input.deviceId,
        direction: input.direction,
        amount,
        reason,
        approvedBy: input.approvedByUserId ?? null,
      })]
    );
    await client.query("COMMIT");

    const r: any = res.rows[0];
    return {
      status: "RECORDED",
      replayed: false,
      drawerAfter: blind
        ? null
        : Math.round((drawer + (input.direction === "IN" ? amount : -amount)) * 100) / 100,
      movement: {
        id: r.id, direction: r.direction, amount: Number(r.amount), reason: r.reason,
        actorName: null, approvedByName: null, createdAt: toISO(r.created_at),
      },
    };
  } catch (err) {
    try { await client.query("ROLLBACK"); } catch {}
    throw err;
  } finally {
    client.release();
  }
}

/**
 * เงินสดที่ "ควรอยู่" ในลิ้นชักตอนนี้ — สูตรเดียวกับตอนปิดกะเป๊ะ ๆ
 * ถ้าสองที่คิดต่างกัน ตัวเลขที่จอเตือนตอนถอนเงินจะไม่ตรงกับที่ปิดกะฟ้อง
 */
/**
 * เงินสดของกะหนึ่ง ๆ — **สูตรเดียวของทั้งระบบ** ($1 = tenant, $2 = shift)
 *
 * ⚠️ กฎที่ต้องรู้ก่อนแก้: การคืนเงินสดเป็นของ **กะที่จ่ายเงินออกจริง** ไม่ใช่กะที่รับของคืน
 * `bms_pos_refund_allocations.completed_shift_id` คือกะนั้น · การคืนของหน้าเคาน์เตอร์จบทันที
 * ในกะเดียวกันจึงไม่ต่างกัน แต่การตัดรายการของออร์เดอร์ออนไลน์ (9.57) สร้าง allocation เป็น
 * PENDING เสมอ **แม้วิธีจ่ายจะเป็นเงินสด** แล้วมีคนมากดยืนยันจ่ายที่เครื่องทีหลัง — ถ้าคีย์ด้วย
 * `pr.shift_id` (ซึ่งเป็น NULL สำหรับเส้นทางที่ไม่มีเครื่อง) เงินที่ออกจากลิ้นชักจริงจะไม่ถูกหัก
 * ออกจาก "เงินที่ควรมี" เลย → ปิดกะแล้วเงินขาดเท่ายอดคืนโดยไม่มีอะไรอธิบาย
 *
 * เงินมัดจำเป็นของ **กะที่รับเงิน** (`bms_payments.received_shift_id`, 10.183) ไม่ใช่กะที่ลูกค้ามารับของ —
 * การปิดบิลมัดจำย้าย `pos_shift_id` มากะปัจจุบัน ถ้าคีย์ด้วยบิล เงินเมื่อวานจะย้ายเข้าลิ้นชักวันนี้
 *
 * บิลที่ถูก void ตัดออกทั้งขาขายและขาคืน (แทนที่จะนับทั้งคู่แล้วหักล้างกัน) — รายงานสรุปกะ
 * และหน้าภาพรวมกะทำแบบนี้อยู่ก่อนแล้ว การเขียนต่างกันคือจุดที่สองสูตรเริ่ม drift
 */
const POS_SHIFT_CASH_SQL = `
  (SELECT COALESCE(SUM(pay.amount), 0)
     FROM bms_payments pay
     JOIN bms_orders o ON o.id = pay.order_id AND o.tenant_id = pay.tenant_id
    WHERE o.tenant_id = $1 AND COALESCE(pay.received_shift_id, o.pos_shift_id) = $2 AND o.voided_at IS NULL
      AND pay.method = 'CASH' AND pay.status IN ('CONFIRMED','REFUNDED')) AS cash_sales,
  (SELECT COALESCE(SUM(a.amount), 0)
     FROM bms_pos_refund_allocations a
     JOIN bms_pos_returns pr ON pr.id = a.pos_return_id AND pr.tenant_id = a.tenant_id
     JOIN bms_orders o ON o.id = pr.order_id AND o.tenant_id = pr.tenant_id
    WHERE a.tenant_id = $1
      AND COALESCE(a.completed_shift_id, pr.shift_id, o.pos_shift_id) = $2
      AND pr.is_void = FALSE
      AND a.method = 'CASH' AND a.status = 'COMPLETED') AS cash_refunds,
  (SELECT COALESCE(SUM(amount), 0) FROM bms_pos_cash_movements
    WHERE tenant_id = $1 AND shift_id = $2 AND direction = 'IN') AS cash_in,
  (SELECT COALESCE(SUM(amount), 0) FROM bms_pos_cash_movements
    WHERE tenant_id = $1 AND shift_id = $2 AND direction = 'OUT') AS cash_out`;

export type PosShiftCashComponents = {
  cashSales: number;
  cashRefunds: number;
  cashIn: number;
  cashOut: number;
};

/** ส่วนประกอบของเงินสดในกะ — ปิดกะต้องใช้แยกชิ้นเพื่อลง audit ไม่ใช่แค่ยอดรวม */
export async function drawerCashComponentsInTx(
  client: Pick<PoolClient, "query">, tenantId: string, shiftId: string
): Promise<PosShiftCashComponents> {
  const res = await client.query<{ cash_sales: string; cash_refunds: string; cash_in: string; cash_out: string }>(
    `SELECT ${POS_SHIFT_CASH_SQL}`,
    [tenantId, shiftId]
  );
  const r = res.rows[0];
  return {
    cashSales: Number(r.cash_sales),
    cashRefunds: Number(r.cash_refunds),
    cashIn: Number(r.cash_in),
    cashOut: Number(r.cash_out),
  };
}

/** เงินสดที่ควรอยู่ในลิ้นชักตอนนี้ — ผู้เรียกทุกตัวต้องผ่านทางนี้ ห้ามคิดเอง */
export function drawerExpectedFrom(openingFloat: number, cash: PosShiftCashComponents): number {
  return Math.round((openingFloat + cash.cashSales - cash.cashRefunds
    + cash.cashIn - cash.cashOut) * 100) / 100;
}

export async function drawerExpectedInTx(
  client: PoolClient, tenantId: string, shiftId: string, openingFloat: number
): Promise<number> {
  return drawerExpectedFrom(openingFloat, await drawerCashComponentsInTx(client, tenantId, shiftId));
}

// ---------------------------------------------------------------
// ยกเลิกบิล — void (7.97)
// ---------------------------------------------------------------
//
// ทำไมไม่ใช้ "คืนสินค้า" แทนไปเลย: ปลายทางเหมือนกันจริง (ของกลับเข้าสต็อก
// เงินกลับหาลูกค้า แต้มถูกดึงคืน) แต่ความหมายทางบัญชีและทางการจัดการต่างกัน
//   - การคืน = ขายสำเร็จแล้วลูกค้าเปลี่ยนใจ → ต้องอยู่ในรายงานการคืน
//   - void   = บิลนี้ไม่ควรเกิดตั้งแต่แรก (สแกนซ้ำ กดผิดคน ลูกค้าเปลี่ยนใจก่อนออกจากเคาน์เตอร์)
// ถ้าบังคับให้ void เดินทางเดียวกับการคืน แคชเชียร์ที่กดผิดวันละสองครั้งจะไป
// ปลุกสัญญาณ "คืนถี่ผิดปกติ" ใน pos-return-audit ทุกสัปดาห์จนไม่มีใครเชื่อสัญญาณนั้นอีก
//
// ข้อจำกัดที่ตั้งใจให้แคบ:
//   - เฉพาะบิลในกะที่ยังเปิดอยู่ ปิดกะแล้ว void ไม่ได้ (เงินถูกนับส่งไปแล้ว)
//   - บิลที่เคยคืนบางส่วนมาก่อน void ไม่ได้ ต้องเดินทางการคืนให้จบ
// สองข้อนี้ทำให้ void เป็น "ยางลบของนาทีนี้" ไม่ใช่ประตูหลังสำหรับลบยอดขายย้อนหลัง

export type VoidPosSaleResult =
  | {
      status: "VOIDED"; orderId: string; refundAmount: number;
      /** PENDING = the goods are back but QR/card/transfer money has not been returned to the customer yet. */
      settlementStatus: "PENDING" | "COMPLETED"; pendingRefundAmount: number;
    }
  | { status: "NOT_FOUND" }
  | { status: "SHIFT_CLOSED" }
  | { status: "ALREADY_RETURNED" }
  | { status: "NOT_VOIDABLE"; reason: string };

export async function voidPosSale(input: {
  tenantId: string;
  deviceId: string;
  shiftId: string;
  orderId: string;
  actorUserId: string;
  approvedByUserId: string;
  reason: string;
  idempotencyKey: string;
}): Promise<VoidPosSaleResult> {
  const reason = input.reason.trim();
  if (!reason) return { status: "NOT_VOIDABLE", reason: "ต้องระบุเหตุผล" };
  if (reason.length > 200) return { status: "NOT_VOIDABLE", reason: "เหตุผลยาวเกินไป" };
  if (!input.approvedByUserId?.trim()
    || input.approvedByUserId.trim().toLowerCase() === input.actorUserId.trim().toLowerCase()) {
    return { status: "NOT_VOIDABLE", reason: "การยกเลิกบิลต้องมีผู้อนุมัติคนละคน" };
  }

  const check = await query<{ status: string; pos_shift_id: string | null; shift_status: string | null; voided_at: Date | null; returns: string; other_shift_money: boolean; void_refund: string; void_pending: string }>(
    `SELECT o.status, o.pos_shift_id, o.voided_at, s.status AS shift_status,
            (SELECT COUNT(*)::text FROM bms_pos_returns r
              WHERE r.tenant_id = o.tenant_id AND r.order_id = o.id) AS returns,
            EXISTS (SELECT 1 FROM bms_payments p WHERE p.tenant_id = o.tenant_id AND p.order_id = o.id
                       AND p.received_shift_id <> o.pos_shift_id) AS other_shift_money,
            refund.total AS void_refund, refund.pending AS void_pending
       FROM bms_orders o
       CROSS JOIN LATERAL (
         SELECT COALESCE(SUM(a.amount), 0)::text AS total,
                COALESCE(SUM(a.amount) FILTER (WHERE a.status = 'PENDING'), 0)::text AS pending
           FROM bms_pos_returns r
           JOIN bms_pos_refund_allocations a ON a.tenant_id = r.tenant_id AND a.pos_return_id = r.id
          WHERE r.tenant_id = o.tenant_id AND r.order_id = o.id AND r.is_void
       ) refund
       LEFT JOIN bms_pos_shifts s ON s.id = o.pos_shift_id AND s.tenant_id = o.tenant_id
      WHERE o.tenant_id = $1 AND o.id = $2 AND o.pos_device_id = $3`,
    [input.tenantId, input.orderId, input.deviceId]
  );
  const row = check.rows[0];
  if (!row) return { status: "NOT_FOUND" };
  // ยิงซ้ำเพราะเน็ตหลุด: บิลที่ void ไปแล้วตอบว่าสำเร็จ ไม่ใช่ error
  if (row.voided_at) {
    const pendingRefundAmount = Number(row.void_pending);
    return { status: "VOIDED", orderId: input.orderId, refundAmount: Number(row.void_refund),
      settlementStatus: pendingRefundAmount > 0 ? "PENDING" : "COMPLETED", pendingRefundAmount };
  }
  if (row.pos_shift_id !== input.shiftId || row.shift_status !== "OPEN") return { status: "SHIFT_CLOSED" };
  if (Number(row.returns ?? 0) > 0) return { status: "ALREADY_RETURNED" };
  // A void removes the bill's money from its shift, but this deposit was counted in another one.
  if (row.other_shift_money) {
    return { status: "NOT_VOIDABLE", reason: "บิลนี้มีเงินมัดจำที่รับไว้ในกะก่อน ยกเลิกบิลไม่ได้ ให้ใช้ \"รับคืนสินค้า\" แทน" };
  }
  if (!["COMPLETED", "PAID"].includes(row.status)) {
    return { status: "NOT_VOIDABLE", reason: `บิลสถานะ ${row.status} ยกเลิกไม่ได้` };
  }

  // เครื่องจักรคืนของทั้งชุด: สต็อก ล็อต แต้ม เงินคืน — ใช้ตัวเดียวกับการคืนสินค้า
  // ที่ผ่านการทดสอบมาแล้ว การเขียนทางคืนของขึ้นมาใหม่สำหรับ void คือการสร้าง
  // ทางที่สองที่ต้องถูกต้องเท่ากันแต่ไม่มีใครทดสอบเท่ากัน
  const result = await processPosReturn({
    tenantId: input.tenantId,
    deviceId: input.deviceId,
    shiftId: input.shiftId,
    orderId: input.orderId,
    actorUserId: input.actorUserId,
    approvedByUserId: input.approvedByUserId,
    mode: "FULL",
    lines: [],
    note: `ยกเลิกบิล: ${reason}`,
    idempotencyKey: input.idempotencyKey,
    // การประทับตรา void (voided_at + ยกเลิกใบกำกับ + audit) เกิดข้างในทรานแซกชัน
    // เดียวกับการคืนเงิน ไม่ใช่ทรานแซกชันที่สองข้างนอกนี้ — ดูเหตุผลที่ § void ใน
    // processPosReturn · ผลคือ "คืนเงินแล้วแต่บิลไม่ถูกประทับ" เกิดขึ้นไม่ได้อีก
    isVoid: true,
    voidReason: reason,
    voidShiftId: input.shiftId,
  });
  if (result.status !== "PARTIAL_RETURNED") {
    return { status: "NOT_VOIDABLE", reason: "reason" in result ? result.reason : `ยกเลิกไม่สำเร็จ (${result.status})` };
  }

  const pendingRefundAmount = Math.round(result.refunds
    .filter((refund) => refund.status === "PENDING")
    .reduce((sum, refund) => sum + Number(refund.amount), 0) * 100) / 100;
  return { status: "VOIDED", orderId: input.orderId, refundAmount: result.refundAmount,
    settlementStatus: result.settlementStatus, pendingRefundAmount };
}

// ---------------------------------------------------------------
// รายงานสรุปกะ — X/Z report (7.97)
// ---------------------------------------------------------------
//
// X = ดูระหว่างกะยังเปิด (ไม่ปิดอะไร) · Z = ดูหลังปิดกะ
// โค้ดเดียวกัน ต่างแค่กะที่ขอดูปิดไปหรือยัง จึงไม่แยกฟังก์ชัน
//
// นี่คือกระดาษที่ผู้จัดการเซ็นรับเงินจากแคชเชียร์ทุกกะ ตัวเลขทุกตัวต้องมาจาก
// ฐานข้อมูลตรง ๆ ห้ามให้จอรวมเอง

export type PosShiftReport = {
  shiftId: string;
  deviceCode: string;
  locationName: string | null;
  status: "OPEN" | "CLOSED";
  openedAt: string;
  openedByName: string | null;
  closedAt: string | null;
  closedByName: string | null;
  openingFloat: number;
  /** ยอดขายสุทธิ (ไม่รวมบิลที่ถูก void) */
  salesTotal: number;
  billCount: number;
  voidCount: number;
  voidTotal: number;
  returnCount: number;
  returnTotal: number;
  discountTotal: number;
  /**
   * ผลรวมยอดปัดเศษเงินสด (9.x) — บวก/ลบได้
   *
   * `bms_orders.total_amount` **ไม่รวม** ยอดปัดเศษโดยตั้งใจ แต่เงินที่รับจริง (และ `byMethod`)
   * รวม · ไม่มีบรรทัดนี้ ร้านที่เปิดปัดเศษจะได้กระดาษที่ "ยอดขาย" กับผลรวมวิธีชำระไม่เท่ากัน
   * โดยไม่มีอะไรบนใบเดียวกันอธิบายส่วนต่าง
   */
  roundingTotal: number;
  byMethod: Array<{ method: string; count: number; amount: number }>;
  byCashier: Array<{ cashier: string; billCount: number; amount: number }>;
  cashIn: number;
  cashOut: number;
  cashRefunds: number;
  /** ค่าใช้จ่ายที่ปิดยอดแล้วเท่านั้น; ไม่เอาการนำฝากธนาคาร/ย้ายเงินมาปน */
  expenseCount: number;
  expenseTotal: number;
  /** ค่าใช้จ่ายที่เจ้าของสำรองจ่ายเอง ไม่ได้ออกจากลิ้นชัก */
  personalExpenseCount: number;
  personalExpenseTotal: number;
  /** ค่าใช้จ่ายที่หักจากกระเป๋าเงินสดย่อยของสาขา ไม่ได้ออกจากลิ้นชัก */
  pettyCashExpenseCount: number;
  pettyCashExpenseTotal: number;
  openExpenseCount: number;
  openExpenseAmount: number;
  /** จำนวนครั้งที่เปิดลิ้นชักโดยไม่ขาย (8.0) — เปิดถี่ผิดปกติคือสัญญาณที่ต้องดู */
  noSaleCount: number;
  /**
   * เงินสดที่ควรอยู่ในลิ้นชัก
   *
   * **null เมื่อกะยังเปิดและร้านเปิดโหมดนับปิดตา (8.0)** — คนนับต้องไม่เห็นเลขนี้
   * ก่อนกรอกยอดที่นับได้ ไม่งั้นกรอกให้ตรงได้เลยแล้ว variance เป็น 0 ตลอด
   * ระบบจึงจับเงินขาดไม่ได้จริง · หลังปิดกะแล้วแสดงตามปกติ
   */
  expectedCash: number | null;
  /** true = เลขถูกซ่อนเพราะโหมดนับปิดตา ไม่ใช่เพราะคำนวณไม่ได้ */
  expectedCashHidden: boolean;
  countedCash: number | null;
  cashVariance: number | null;
};

export async function getPosShiftReport(
  tenantId: string, shiftId: string, deviceId?: string | null
): Promise<PosShiftReport | null> {
  const head = await query<any>(
    `SELECT s.id, s.status, s.opened_at, s.closed_at, s.opening_float,
            s.expected_cash, s.counted_cash, s.cash_variance,
            d.code AS device_code, l.name AS location_name,
            COALESCE(uo.name, uo.email) AS opened_by_name,
            COALESCE(uc.name, uc.email) AS closed_by_name
       FROM bms_pos_shifts s
       JOIN bms_pos_devices d ON d.id = s.device_id AND d.tenant_id = s.tenant_id
       LEFT JOIN bms_locations l ON l.id = s.location_id AND l.tenant_id = s.tenant_id
       LEFT JOIN users uo ON uo.id = s.opened_by
       LEFT JOIN users uc ON uc.id = s.closed_by
      WHERE s.tenant_id = $1 AND s.id = $2
        AND ($3::uuid IS NULL OR s.device_id = $3)`,
    [tenantId, shiftId, deviceId ?? null]
  );
  if (!head.rowCount) return null;
  const h = head.rows[0];

  // บิลที่ถูก void ต้องออกจากยอดขายทุกตัวเลข ไม่ใช่แค่ไม่นับใบ — ไม่งั้นยอดขาย
  // ของกะจะไม่ตรงกับเงินที่นับได้ แล้วผู้จัดการจะเซ็นรับด้วยตัวเลขที่ผิด
  const [sales, methods, cashiers, movements, returns, expenses, noSales, vat] = await Promise.all([
    query<any>(
      `SELECT COUNT(*) FILTER (WHERE voided_at IS NULL)::text AS bills,
              COALESCE(SUM(total_amount) FILTER (WHERE voided_at IS NULL), 0) AS sales,
              COALESCE(SUM(discount_amount) FILTER (WHERE voided_at IS NULL), 0) AS discounts,
              COALESCE(SUM(rounding_amount) FILTER (WHERE voided_at IS NULL), 0) AS rounding,
              COUNT(*) FILTER (WHERE voided_at IS NOT NULL)::text AS voids,
              COALESCE(SUM(total_amount) FILTER (WHERE voided_at IS NOT NULL), 0) AS void_total
         FROM bms_orders
        WHERE tenant_id = $1 AND pos_shift_id = $2
          AND status IN ('COMPLETED','RETURNED')`,
      [tenantId, shiftId]
    ),
    query<any>(
      `SELECT pay.method, COUNT(*)::text AS n, COALESCE(SUM(pay.amount), 0) AS amount
         FROM bms_payments pay
         JOIN bms_orders o ON o.id = pay.order_id AND o.tenant_id = pay.tenant_id
        WHERE o.tenant_id = $1 AND COALESCE(pay.received_shift_id, o.pos_shift_id) = $2
          AND o.voided_at IS NULL AND pay.status IN ('CONFIRMED','REFUNDED')
        GROUP BY pay.method ORDER BY pay.method`,
      [tenantId, shiftId]
    ),
    query<any>(
      `SELECT COALESCE(u.name, u.email, 'ไม่ทราบ') AS cashier,
              COUNT(*)::text AS bills, COALESCE(SUM(o.total_amount), 0) AS amount
         FROM bms_orders o
         LEFT JOIN users u ON u.id = o.cashier_user_id
        WHERE o.tenant_id = $1 AND o.pos_shift_id = $2 AND o.voided_at IS NULL
          AND o.status IN ('COMPLETED','RETURNED')
        GROUP BY 1 ORDER BY 3 DESC`,
      [tenantId, shiftId]
    ),
    query<any>(
      `SELECT COALESCE(SUM(amount) FILTER (WHERE direction = 'IN'), 0)  AS cash_in,
              COALESCE(SUM(amount) FILTER (WHERE direction = 'OUT'), 0) AS cash_out
         FROM bms_pos_cash_movements WHERE tenant_id = $1 AND shift_id = $2`,
      [tenantId, shiftId]
    ),
    // นับเฉพาะการคืนของจริง — void ถูกกรองออกด้วย is_void
    query<any>(
      `SELECT COUNT(*)::text AS n, COALESCE(SUM(pr.refund_amount), 0) AS amount,
              COALESCE((
                SELECT SUM(a.amount)
                  FROM bms_pos_refund_allocations a
                  JOIN bms_pos_returns pr2 ON pr2.id = a.pos_return_id AND pr2.tenant_id = a.tenant_id
                  JOIN bms_orders o2 ON o2.id = pr2.order_id AND o2.tenant_id = pr2.tenant_id
                 WHERE a.tenant_id = $1
                   AND COALESCE(a.completed_shift_id, pr2.shift_id, o2.pos_shift_id) = $2
                   AND pr2.is_void = FALSE
                   AND a.method = 'CASH' AND a.status = 'COMPLETED'
              ), 0) AS cash_refunds
         FROM bms_pos_returns pr
         JOIN bms_orders o ON o.id = pr.order_id AND o.tenant_id = pr.tenant_id
        WHERE pr.tenant_id = $1
          AND COALESCE(pr.shift_id, o.pos_shift_id) = $2
          AND pr.is_void = FALSE`,
      [tenantId, shiftId]
    ),
    query<any>(
      `SELECT COUNT(*) FILTER (WHERE status = 'SETTLED')::text AS settled_count,
              COALESCE(SUM(actual_amount) FILTER (WHERE status = 'SETTLED'), 0) AS settled_total,
              COUNT(*) FILTER (WHERE status = 'SETTLED' AND funding_source = 'PERSONAL')::text AS personal_count,
              COALESCE(SUM(actual_amount) FILTER (
                WHERE status = 'SETTLED' AND funding_source = 'PERSONAL'
              ), 0) AS personal_total,
              COUNT(*) FILTER (WHERE status = 'SETTLED' AND funding_source = 'PETTY_CASH')::text AS petty_cash_count,
              COALESCE(SUM(actual_amount) FILTER (
                WHERE status = 'SETTLED' AND funding_source = 'PETTY_CASH'
              ), 0) AS petty_cash_total,
              COUNT(*) FILTER (WHERE status = 'OPEN')::text AS open_count,
              COALESCE(SUM(advanced_amount) FILTER (WHERE status = 'OPEN'), 0) AS open_amount
         FROM bms_pos_expenses
        WHERE tenant_id = $1 AND shift_id = $2`,
      [tenantId, shiftId]
    ),
    query<any>(
      `SELECT COUNT(*)::text AS n FROM bms_pos_no_sales WHERE tenant_id = $1 AND shift_id = $2`,
      [tenantId, shiftId]
    ),
    getVatSettings(tenantId),
  ]);

  const s = sales.rows[0], m = movements.rows[0], r = returns.rows[0], e = expenses.rows[0];
  const cashSales = Number(methods.rows.find((x: any) => x.method === "CASH")?.amount ?? 0);
  const cashIn = Number(m.cash_in), cashOut = Number(m.cash_out);
  const cashRefunds = Number(r.cash_refunds ?? 0);
  const openingFloat = Number(h.opening_float);
  const expectedCashHidden = h.status === "OPEN" && vat.blindClose;

  return {
    shiftId: h.id,
    deviceCode: h.device_code,
    locationName: h.location_name ?? null,
    status: h.status,
    openedAt: toISO(h.opened_at),
    openedByName: h.opened_by_name ?? null,
    closedAt: h.closed_at ? toISO(h.closed_at) : null,
    closedByName: h.closed_by_name ?? null,
    openingFloat,
    salesTotal: Number(s.sales),
    billCount: Number(s.bills),
    voidCount: Number(s.voids),
    voidTotal: Number(s.void_total),
    returnCount: Number(r.n ?? 0),
    returnTotal: Number(r.amount ?? 0),
    discountTotal: Number(s.discounts),
    roundingTotal: Number(s.rounding ?? 0),
    byMethod: methods.rows.map((x: any) => ({ method: x.method, count: Number(x.n), amount: Number(x.amount) })),
    byCashier: cashiers.rows.map((x: any) => ({ cashier: x.cashier, billCount: Number(x.bills), amount: Number(x.amount) })),
    cashIn,
    cashOut,
    cashRefunds,
    expenseCount: Number(e.settled_count ?? 0),
    expenseTotal: Number(e.settled_total ?? 0),
    personalExpenseCount: Number(e.personal_count ?? 0),
    personalExpenseTotal: Number(e.personal_total ?? 0),
    pettyCashExpenseCount: Number(e.petty_cash_count ?? 0),
    pettyCashExpenseTotal: Number(e.petty_cash_total ?? 0),
    openExpenseCount: Number(e.open_count ?? 0),
    openExpenseAmount: Number(e.open_amount ?? 0),
    noSaleCount: Number(noSales.rows[0]?.n ?? 0),
    // กะที่ปิดแล้วใช้ตัวเลขที่บันทึกไว้ตอนปิด ไม่คิดใหม่ — คิดใหม่แล้วรายงานที่พิมพ์
    // วันนี้จะไม่ตรงกับกระดาษที่เซ็นไปเมื่อวาน ถ้ามีใครแก้ข้อมูลย้อนหลัง
    //
    // กะที่ยังเปิด + โหมดนับปิดตา = ไม่บอกเลขนี้กับใครทั้งนั้น รวมถึงผู้จัดการ
    // เพราะเลขที่หลุดออกจากจอไปแล้วห้ามคนบอกต่อไม่ได้ (blind close ที่ยกเว้น
    // บางคนไม่ใช่ blind close)
    expectedCash: expectedCashHidden
      ? null
      : h.expected_cash != null
        ? Number(h.expected_cash)
        : Math.round((openingFloat + cashSales - cashRefunds + cashIn - cashOut) * 100) / 100,
    expectedCashHidden,
    countedCash: h.counted_cash == null ? null : Number(h.counted_cash),
    cashVariance: h.cash_variance == null ? null : Number(h.cash_variance),
  };
}

export type PosShiftExportData = {
  report: PosShiftReport;
  bills: Array<{
    orderId: string; receiptNo: string | null; soldAt: string; cashier: string | null;
    status: string; itemCount: number; grossTotal: number; discountTotal: number;
    roundingAmount: number; netTotal: number; voidedAt: string | null;
  }>;
  payments: Array<{
    paymentId: string; orderId: string; receiptNo: string | null; paidAt: string;
    method: string; status: string; amount: number; reference: string | null;
    cashTendered: number | null; cashChange: number | null;
  }>;
  cashMovements: Array<{
    movementId: string; createdAt: string; direction: "IN" | "OUT"; amount: number;
    reason: string; actor: string | null; approvedBy: string | null;
  }>;
  refunds: Array<{
    returnId: string; orderId: string; receiptNo: string | null; returnedAt: string;
    kind: "RETURN" | "VOID"; returnMode: string; returnAmount: number; note: string | null;
    returnedBy: string | null; approvedBy: string | null; settlementStatus: string;
    allocationId: string | null; method: string | null; allocationAmount: number | null;
    allocationStatus: string | null; externalRef: string | null;
    completedAt: string | null; completedBy: string | null;
  }>;
  expenses: Array<{
    expenseId: string; createdAt: string; settledAt: string | null; kind: string;
    fundingSource: string; category: string; description: string; payee: string | null;
    status: string; advancedAmount: number; actualAmount: number | null;
    returnedAmount: number; extraCashOut: number; receiptRef: string | null;
    actor: string | null; approvedBy: string | null;
  }>;
  noSales: Array<{ eventId: string; createdAt: string; reason: string; actor: string | null }>;
  creditActivity: Array<{
    activityType: "CREDIT_SALE" | "COLLECTION"; activityId: string; orderId: string | null;
    createdAt: string; method: string | null; amount: number; reference: string | null;
    actor: string | null;
  }>;
};

export type PosShiftOrderReference = {
  orderId: string;
  receiptNo: string | null;
  shiftId: string | null;
  deviceCode: string | null;
  status: string;
  voidedAt: string | null;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{12}$/i;

/**
 * Resolve a POS order/bill reference to its shift. The AI tool uses this read before loading the
 * existing shift export data, so ledger math still comes from one POS reporting source.
 */
export async function findPosShiftOrderReference(
  tenantId: string,
  reference: { orderId?: string | null; receiptNo?: string | null }
): Promise<PosShiftOrderReference | null> {
  const orderId = typeof reference.orderId === "string" ? reference.orderId.trim() : "";
  const receiptNo = typeof reference.receiptNo === "string" ? reference.receiptNo.trim() : "";
  if (!orderId && !receiptNo) return null;
  if (orderId && !UUID_RE.test(orderId)) return null;

  const res = await query<any>(
    `SELECT o.id AS order_id, o.pos_shift_id, o.status, o.voided_at,
            d.code AS device_code,
            doc.doc_no
       FROM bms_orders o
       LEFT JOIN bms_pos_devices d
         ON d.id = o.pos_device_id AND d.tenant_id = o.tenant_id
       LEFT JOIN LATERAL (
         SELECT td.doc_no
           FROM bms_tax_documents td
          WHERE td.tenant_id = o.tenant_id
            AND td.order_id = o.id
            AND td.doc_type = 'ABBREVIATED'
          ORDER BY td.issued_at, td.id
          LIMIT 1
       ) doc ON TRUE
      WHERE o.tenant_id = $1
        AND o.channel = 'pos'
        AND (
          ($2::uuid IS NOT NULL AND o.id = $2::uuid)
          OR ($3::text <> '' AND doc.doc_no = $3)
        )
      ORDER BY o.created_at DESC, o.id DESC
      LIMIT 1`,
    [tenantId, orderId || null, receiptNo]
  );
  if (!res.rowCount) return null;
  const row = res.rows[0];
  return {
    orderId: row.order_id,
    receiptNo: row.doc_no ?? null,
    shiftId: row.pos_shift_id ?? null,
    deviceCode: row.device_code ?? null,
    status: row.status,
    voidedAt: row.voided_at ? toISO(row.voided_at) : null,
  };
}

/**
 * รายการต้นทางของ X/Z report สำหรับไล่ยอดขาด/เกิน ไม่รวม PII ลูกค้าและไม่ให้
 * browser ประกอบยอดเอง ทุก query ยืนยัน device เจ้าของกะผ่าน report ก่อนเสมอ
 */
export async function getPosShiftExportData(
  tenantId: string,
  shiftId: string,
  deviceId: string | null
): Promise<PosShiftExportData | null> {
  const report = await getPosShiftReport(tenantId, shiftId, deviceId);
  if (!report) return null;

  const [bills, payments, movements, refunds, expenses, noSales, creditActivity] = await Promise.all([
    query<any>(
      `SELECT o.id AS order_id, doc.doc_no, o.created_at AS sold_at,
              COALESCE(u.name, u.email) AS cashier, o.status, o.voided_at,
              ((SELECT COUNT(*) FROM bms_order_items oi
                WHERE oi.tenant_id = o.tenant_id AND oi.order_id = o.id)
                + (SELECT COUNT(*) FROM bms_order_open_items open_item
                   WHERE open_item.tenant_id=o.tenant_id AND open_item.order_id=o.id))::int AS item_count,
              (o.total_amount + COALESCE(o.discount_amount, 0)) AS gross_total,
              COALESCE(o.discount_amount, 0) AS discount_total,
              COALESCE(o.rounding_amount, 0) AS rounding_amount,
              (o.total_amount + COALESCE(o.shipping_fee, 0) + COALESCE(o.rounding_amount, 0)) AS net_total
         FROM bms_orders o
         LEFT JOIN users u ON u.id = o.cashier_user_id AND u.tenant_id = o.tenant_id
         LEFT JOIN LATERAL (
           SELECT d.doc_no FROM bms_tax_documents d
            WHERE d.tenant_id = o.tenant_id AND d.order_id = o.id
              AND d.doc_type = 'ABBREVIATED'
            ORDER BY d.issued_at, d.id LIMIT 1
         ) doc ON TRUE
        WHERE o.tenant_id = $1 AND o.pos_shift_id = $2 AND o.channel = 'pos'
        ORDER BY o.created_at, o.id`,
      [tenantId, shiftId]
    ),
    query<any>(
      `SELECT p.id AS payment_id, p.order_id, doc.doc_no,
              COALESCE(p.confirmed_at, p.created_at) AS paid_at,
              p.method, p.status, p.amount, p.slip_ref,
              p.cash_tendered, p.cash_change
         FROM bms_payments p
         JOIN bms_orders o ON o.id = p.order_id AND o.tenant_id = p.tenant_id
         LEFT JOIN LATERAL (
           SELECT d.doc_no FROM bms_tax_documents d
            WHERE d.tenant_id = o.tenant_id AND d.order_id = o.id
              AND d.doc_type = 'ABBREVIATED'
            ORDER BY d.issued_at, d.id LIMIT 1
         ) doc ON TRUE
        WHERE p.tenant_id = $1 AND COALESCE(p.received_shift_id, o.pos_shift_id) = $2
        ORDER BY COALESCE(p.confirmed_at, p.created_at), p.id`,
      [tenantId, shiftId]
    ),
    query<any>(
      `SELECT m.id, m.created_at, m.direction, m.amount, m.reason,
              COALESCE(actor.name, actor.email) AS actor,
              COALESCE(approver.name, approver.email) AS approved_by
         FROM bms_pos_cash_movements m
         LEFT JOIN users actor ON actor.id = m.actor_user_id AND actor.tenant_id = m.tenant_id
         LEFT JOIN users approver ON approver.id = m.approved_by AND approver.tenant_id = m.tenant_id
        WHERE m.tenant_id = $1 AND m.shift_id = $2
        ORDER BY m.created_at, m.id`,
      [tenantId, shiftId]
    ),
    query<any>(
      `SELECT pr.id AS return_id, pr.order_id, doc.doc_no, pr.created_at AS returned_at,
              pr.is_void, pr.return_mode, pr.refund_amount, pr.note,
              COALESCE(returner.name, returner.email) AS returned_by,
              COALESCE(approver.name, approver.email) AS approved_by,
              pr.settlement_status,
              a.id AS allocation_id, a.method, a.amount AS allocation_amount,
              a.status AS allocation_status, a.external_ref, a.completed_at,
              COALESCE(completer.name, completer.email) AS completed_by
         FROM bms_pos_returns pr
         JOIN bms_orders o ON o.id = pr.order_id AND o.tenant_id = pr.tenant_id
         LEFT JOIN bms_pos_refund_allocations a
           ON a.tenant_id = pr.tenant_id AND a.pos_return_id = pr.id
         LEFT JOIN users returner ON returner.id = pr.returned_by AND returner.tenant_id = pr.tenant_id
         LEFT JOIN users approver ON approver.id = pr.approved_by AND approver.tenant_id = pr.tenant_id
         LEFT JOIN users completer ON completer.id = a.completed_by AND completer.tenant_id = a.tenant_id
         LEFT JOIN LATERAL (
           SELECT d.doc_no FROM bms_tax_documents d
            WHERE d.tenant_id = o.tenant_id AND d.order_id = o.id
              AND d.doc_type = 'ABBREVIATED'
            ORDER BY d.issued_at, d.id LIMIT 1
         ) doc ON TRUE
        WHERE pr.tenant_id = $1
          AND (COALESCE(pr.shift_id, o.pos_shift_id) = $2 OR a.completed_shift_id = $2)
        ORDER BY pr.created_at, pr.id, a.created_at, a.id`,
      [tenantId, shiftId]
    ),
    query<any>(
      `SELECT e.id, e.created_at, e.settled_at, e.kind,
              COALESCE(e.funding_source, 'DRAWER') AS funding_source,
              e.category, e.description, e.payee, e.status,
              e.advanced_amount, e.actual_amount, e.returned_amount,
              e.extra_cash_out, e.receipt_ref,
              COALESCE(actor.name, actor.email) AS actor,
              COALESCE(approver.name, approver.email) AS approved_by
         FROM bms_pos_expenses e
         LEFT JOIN users actor ON actor.id = e.actor_user_id AND actor.tenant_id = e.tenant_id
         LEFT JOIN users approver ON approver.id = e.approved_by AND approver.tenant_id = e.tenant_id
        WHERE e.tenant_id = $1 AND e.shift_id = $2
        ORDER BY e.created_at, e.id`,
      [tenantId, shiftId]
    ),
    query<any>(
      `SELECT n.id, n.created_at, n.reason,
              COALESCE(actor.name, actor.email) AS actor
         FROM bms_pos_no_sales n
         LEFT JOIN users actor ON actor.id = n.actor_user_id AND actor.tenant_id = n.tenant_id
        WHERE n.tenant_id = $1 AND n.shift_id = $2
        ORDER BY n.created_at, n.id`,
      [tenantId, shiftId]
    ),
    query<any>(
      `SELECT 'CREDIT_SALE'::text AS activity_type, i.id AS activity_id,
              i.order_id, i.issued_at AS created_at, 'CREDIT'::text AS method,
              i.amount, NULL::text AS reference, NULL::text AS actor
         FROM bms_ar_invoices i
        WHERE i.tenant_id = $1 AND i.shift_id = $2
       UNION ALL
       SELECT 'COLLECTION'::text, r.id, NULL::uuid, r.created_at, r.method,
              r.amount, r.reference, COALESCE(u.name, u.email)
         FROM bms_ar_receipts r
         LEFT JOIN users u ON u.id = r.received_by AND u.tenant_id = r.tenant_id
        WHERE r.tenant_id = $1 AND r.shift_id = $2
        ORDER BY created_at, activity_id`,
      [tenantId, shiftId]
    ),
  ]);

  return {
    report,
    bills: bills.rows.map((r: any) => ({
      orderId: r.order_id, receiptNo: r.doc_no ?? null, soldAt: toISO(r.sold_at),
      cashier: r.cashier ?? null, status: r.status, itemCount: Number(r.item_count ?? 0),
      grossTotal: Number(r.gross_total), discountTotal: Number(r.discount_total),
      roundingAmount: Number(r.rounding_amount), netTotal: Number(r.net_total),
      voidedAt: r.voided_at ? toISO(r.voided_at) : null,
    })),
    payments: payments.rows.map((r: any) => ({
      paymentId: r.payment_id, orderId: r.order_id, receiptNo: r.doc_no ?? null,
      paidAt: toISO(r.paid_at), method: r.method, status: r.status, amount: Number(r.amount),
      reference: r.slip_ref ?? null,
      cashTendered: r.cash_tendered == null ? null : Number(r.cash_tendered),
      cashChange: r.cash_change == null ? null : Number(r.cash_change),
    })),
    cashMovements: movements.rows.map((r: any) => ({
      movementId: r.id, createdAt: toISO(r.created_at), direction: r.direction,
      amount: Number(r.amount), reason: r.reason, actor: r.actor ?? null,
      approvedBy: r.approved_by ?? null,
    })),
    refunds: refunds.rows.map((r: any) => ({
      returnId: r.return_id, orderId: r.order_id, receiptNo: r.doc_no ?? null,
      returnedAt: toISO(r.returned_at), kind: r.is_void ? "VOID" : "RETURN",
      returnMode: r.return_mode, returnAmount: Number(r.refund_amount), note: r.note ?? null,
      returnedBy: r.returned_by ?? null, approvedBy: r.approved_by ?? null,
      settlementStatus: r.settlement_status, allocationId: r.allocation_id ?? null,
      method: r.method ?? null,
      allocationAmount: r.allocation_amount == null ? null : Number(r.allocation_amount),
      allocationStatus: r.allocation_status ?? null, externalRef: r.external_ref ?? null,
      completedAt: r.completed_at ? toISO(r.completed_at) : null,
      completedBy: r.completed_by ?? null,
    })),
    expenses: expenses.rows.map((r: any) => ({
      expenseId: r.id, createdAt: toISO(r.created_at),
      settledAt: r.settled_at ? toISO(r.settled_at) : null, kind: r.kind,
      fundingSource: r.funding_source, category: r.category, description: r.description,
      payee: r.payee ?? null, status: r.status, advancedAmount: Number(r.advanced_amount),
      actualAmount: r.actual_amount == null ? null : Number(r.actual_amount),
      returnedAmount: Number(r.returned_amount), extraCashOut: Number(r.extra_cash_out),
      receiptRef: r.receipt_ref ?? null, actor: r.actor ?? null, approvedBy: r.approved_by ?? null,
    })),
    noSales: noSales.rows.map((r: any) => ({
      eventId: r.id, createdAt: toISO(r.created_at), reason: r.reason, actor: r.actor ?? null,
    })),
    creditActivity: creditActivity.rows.map((r: any) => ({
      activityType: r.activity_type, activityId: r.activity_id, orderId: r.order_id ?? null,
      createdAt: toISO(r.created_at), method: r.method ?? null, amount: Number(r.amount),
      reference: r.reference ?? null, actor: r.actor ?? null,
    })),
  };
}

// ---------------------------------------------------------------
// เปิดลิ้นชักโดยไม่ขาย — no-sale (8.0)
// ---------------------------------------------------------------
//
// ห้ามไม่ได้: แลกแบงก์ย่อยให้ลูกค้าเป็นงานประจำ และถ้าระบบไม่ให้ทำ พนักงานจะ
// เปิดลิ้นชักด้วยมือ (ทุกลิ้นชักมีคันโยกฉุกเฉินใต้เครื่อง) แล้วไม่เหลือร่องรอยเลย
// การควบคุมจึงอยู่ที่ "ทุกครั้งต้องมีบันทึกว่าใครเปิดและทำไม" ไม่ใช่การกั้น
//
// จำนวนครั้งที่เปิดโดยไม่ขายเป็นสัญญาณทุจริตคลาสสิก — จึงโผล่บนสรุปกะ

export type PosNoSale = {
  id: string;
  reason: string;
  actorName: string | null;
  createdAt: string;
};

export async function listNoSales(tenantId: string, shiftId: string): Promise<PosNoSale[]> {
  const res = await query(
    `SELECT n.id, n.reason, n.created_at, COALESCE(u.name, u.email) AS actor_name
       FROM bms_pos_no_sales n
       LEFT JOIN users u ON u.id = n.actor_user_id
      WHERE n.tenant_id = $1 AND n.shift_id = $2
      ORDER BY n.created_at`,
    [tenantId, shiftId]
  );
  return res.rows.map((r: any) => ({
    id: r.id, reason: r.reason, actorName: r.actor_name ?? null, createdAt: toISO(r.created_at),
  }));
}

export async function recordNoSale(input: {
  tenantId: string; deviceId: string; shiftId: string; actorUserId: string; reason: string;
}): Promise<{ status: "RECORDED" } | { status: "SHIFT_NOT_OPEN" } | { status: "INVALID"; reason: string }> {
  const reason = input.reason.trim();
  if (!reason) return { status: "INVALID", reason: "ต้องระบุเหตุผลที่เปิดลิ้นชัก" };
  if (reason.length > 200) return { status: "INVALID", reason: "เหตุผลยาวเกินไป" };

  const client = await getClient();
  try {
    await beginTenantTx(client, input.tenantId, { editorId: input.actorUserId });
    const shift = await client.query(
      `SELECT id FROM bms_pos_shifts
        WHERE tenant_id = $1 AND id = $2 AND device_id = $3 AND status = 'OPEN'
        FOR UPDATE`,
      [input.tenantId, input.shiftId, input.deviceId]
    );
    if (!shift.rowCount) {
      await client.query("ROLLBACK");
      return { status: "SHIFT_NOT_OPEN" };
    }

    const inserted = await client.query<{ id: string }>(
      `INSERT INTO bms_pos_no_sales (tenant_id, shift_id, device_id, actor_user_id, reason)
       VALUES ($1,$2,$3,$4,$5)
       RETURNING id`,
      [input.tenantId, input.shiftId, input.deviceId, input.actorUserId, reason]
    );
    await client.query(
      `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
       VALUES ($1,$2,'pos.no_sale',$3,$4)`,
      [input.tenantId, input.actorUserId, inserted.rows[0].id,
        JSON.stringify({ shiftId: input.shiftId, deviceId: input.deviceId, reason })]
    );
    await client.query("COMMIT");
    return { status: "RECORDED" };
  } catch (err) {
    try { await client.query("ROLLBACK"); } catch {}
    throw err;
  } finally {
    client.release();
  }
}

// ---------------------------------------------------------------
// คืนสินค้าโดยไม่มีใบเสร็จ — blind return (8.2)
// ---------------------------------------------------------------
//
// ช่องทุจริตที่ตรงที่สุดของร้านค้าปลีก: เอาของที่ไม่ได้ซื้อ (หรือขโมยมา) มาคืนเอาเงิน
// จึงบังคับสามชั้นพร้อมกัน — หัวหน้ากด PIN, ต้องมีเหตุผล, และราคาที่คืนห้ามเกิน
// ราคาขายปัจจุบัน (ไม่งั้นจ่ายออกได้ไม่จำกัดด้วยการพิมพ์ตัวเลขเอง)
//
// เงินสดที่จ่ายออกถูกบันทึกเป็น "เงินออกจากลิ้นชัก" ในตารางเดียวกับ 7.97 โดยตั้งใจ
// เพราะยอดเงินที่ควรมีตอนปิดกะมีสูตรเดียวเท่านั้น การเพิ่มแหล่งเงินออกใหม่โดยไม่
// เข้าสูตรนั้น = ปิดกะแล้วเงินขาดโดยไม่มีใครอธิบายได้
//
// ⚠️ ไม่ออกใบลดหนี้: ไม่มีใบกำกับต้นทางให้อ้างอิง แถวนี้เป็นหลักฐานภายในให้บัญชี
// จัดการต่อ ไม่ใช่เอกสารภาษี

export type BlindReturnResult =
  | { status: "RETURNED"; blindReturnId: string; refundAmount: number; replayed: boolean }
  | { status: "SHIFT_NOT_OPEN" }
  | { status: "EMPTY" }
  | { status: "INVALID"; reason: string }
  | { status: "PRICE_TOO_HIGH"; sku: string; maxUnitRefund: number; requested: number }
  | { status: "NOT_ENOUGH_CASH"; available: number | null };

export async function blindReturnPosSale(input: {
  tenantId: string;
  deviceId: string;
  /** null = no shift is open now. Only a replay of a saved return can succeed then. */
  shiftId: string | null;
  actorUserId: string;
  approvedByUserId: string;
  reason: string;
  customerId?: string | null;
  customerNote?: string | null;
  lines: Array<{ sku: string; size: string; qty: number; unitRefund: number }>;
  idempotencyKey: string;
}): Promise<BlindReturnResult> {
  if (input.actorUserId.trim().toLowerCase() === input.approvedByUserId.trim().toLowerCase()) {
    return { status: "INVALID", reason: "ผู้อนุมัติต้องเป็นคนละคนกับพนักงานที่รับคืน" };
  }
  const reason = input.reason.trim();
  if (!reason) return { status: "INVALID", reason: "ต้องระบุเหตุผล" };
  if (reason.length > 300) return { status: "INVALID", reason: "เหตุผลยาวเกินไป" };
  const idempotencyKey = input.idempotencyKey.trim();
  if (!idempotencyKey || idempotencyKey.length > 240) {
    return { status: "INVALID", reason: "idempotencyKey ไม่ถูกต้อง" };
  }

  if (!Array.isArray(input.lines) || input.lines.length === 0) return { status: "EMPTY" };
  if (input.lines.some((line) => !line || typeof line !== "object"
    || typeof line.sku !== "string" || !line.sku.trim()
    || typeof line.size !== "string" || !line.size.trim()
    || typeof line.qty !== "number" || !Number.isSafeInteger(line.qty) || line.qty <= 0
    || typeof line.unitRefund !== "number" || !Number.isFinite(line.unitRefund)
    || line.unitRefund < 0 || !Number.isSafeInteger(Math.round(line.unitRefund * 100))
    || Math.abs(Math.round(line.unitRefund * 100) - line.unitRefund * 100) > 1e-7)) {
    return { status: "INVALID", reason: "รายการคืนสินค้าไม่ถูกต้อง" };
  }
  const lines = input.lines.map((line) => ({
    sku: line.sku.trim(), size: line.size.trim(), qty: line.qty, unitRefund: line.unitRefund,
  }));
  // Same rule as processPosReturn: a retry in the next shift is still the same request.
  const requestHashIn = (shiftId: string | null) => crypto.createHash("sha256").update(JSON.stringify({
    deviceId: input.deviceId, shiftId, actorUserId: input.actorUserId,
    approvedByUserId: input.approvedByUserId, reason, customerId: input.customerId ?? null,
    customerNote: input.customerNote ?? null,
    lines: [...lines].sort((a, b) => `${a.sku}:${a.size}:${a.qty}:${a.unitRefund}`.localeCompare(`${b.sku}:${b.size}:${b.qty}:${b.unitRefund}`)),
  })).digest("hex");

  const client = await getClient();
  try {
    await beginTenantTx(client, input.tenantId, { editorId: input.actorUserId });

    // ล็อกกะก่อนเช็ก replay: สองคำขอที่ใช้ key เดียวกันพร้อมกันจะเข้าแถวกัน
    // คำขอหลังจึงเห็น head ที่คำขอแรก commit แล้ว แทนที่จะชน unique index เป็น 500
    // เลือกกะปิดแล้วด้วยเพื่อให้ response ที่หายก่อนปิดกะยัง replay ได้
    const shift = await client.query<{ id: string; location_id: string; opening_float: string; status: string }>(
      `SELECT id, location_id, opening_float, status FROM bms_pos_shifts
        WHERE tenant_id = $1 AND id = $2 AND device_id = $3 FOR UPDATE`,
      [input.tenantId, input.shiftId, input.deviceId]
    );
    const replay = await client.query<{ id: string; refund_amount: string; request_hash: string | null;
      device_id: string; shift_id: string; returned_by: string; approved_by: string;
      reason: string; customer_id: string | null; customer_note: string | null }>(
      `SELECT id, refund_amount, request_hash, device_id, shift_id, returned_by, approved_by,
              reason, customer_id, customer_note FROM bms_pos_blind_returns
        WHERE tenant_id = $1 AND idempotency_key = $2`,
      [input.tenantId, idempotencyKey]
    );
    if (replay.rows[0]) {
      const existing = replay.rows[0];
      let legacyMatches = false;
      if (existing.request_hash === null) {
        const oldLines = await client.query<{ product_sku: string; size: string; qty: number; unit_refund: string }>(
          `SELECT product_sku, size, qty, unit_refund FROM bms_pos_blind_return_items
            WHERE tenant_id = $1 AND blind_return_id = $2`, [input.tenantId, existing.id]);
        const normalize = (rows: Array<{ sku: string; size: string; qty: number; unitRefund: number }>) =>
          rows.map((line) => `${line.sku}:${line.size}:${line.qty}:${line.unitRefund.toFixed(2)}`).sort();
        legacyMatches = existing.device_id === input.deviceId
          && existing.returned_by === input.actorUserId && existing.approved_by === input.approvedByUserId
          && existing.reason === reason && existing.customer_id === (input.customerId ?? null)
          && existing.customer_note === (input.customerNote ?? null)
          && JSON.stringify(normalize(oldLines.rows.map((line) => ({
            sku: line.product_sku, size: line.size, qty: Number(line.qty), unitRefund: Number(line.unit_refund),
          })))) === JSON.stringify(normalize(lines));
      }
      if (existing.request_hash === null ? !legacyMatches : existing.request_hash !== requestHashIn(existing.shift_id)) {
        await client.query("ROLLBACK");
        return { status: "INVALID", reason: "idempotencyKey นี้ใช้กับรายการคืนอื่นแล้ว" };
      }
      await client.query("ROLLBACK");
      return {
        status: "RETURNED",
        blindReturnId: replay.rows[0].id,
        refundAmount: Number(replay.rows[0].refund_amount),
        replayed: true,
      };
    }
    if (!input.shiftId || !shift.rowCount || shift.rows[0].status !== "OPEN") {
      await client.query("ROLLBACK");
      return { status: "SHIFT_NOT_OPEN" };
    }
    const locationId = shift.rows[0].location_id;

    if (input.customerId) {
      const customer = await client.query(
        `SELECT 1 FROM bms_customers WHERE tenant_id = $1 AND id = $2`,
        [input.tenantId, input.customerId]
      );
      if (!customer.rowCount) {
        await client.query("ROLLBACK");
        return { status: "INVALID", reason: "ลูกค้าที่ระบุไม่ได้อยู่ในร้านนี้" };
      }
    }

    // ราคาที่คืนห้ามเกินราคาขายปัจจุบัน — ไม่มีบิลต้นทางให้ยึด ราคาป้ายวันนี้จึงเป็น
    // เพดานเดียวที่ตรวจได้ · ถ้าไม่มีเพดาน พนักงานพิมพ์เลขอะไรก็ได้แล้วเงินออกตามนั้น
    let refundAmount = 0;
    for (const line of lines) {
      const variant = await client.query(
        `SELECT 1 FROM bms_inventory
          WHERE tenant_id = $1 AND location_id = $2 AND product_sku = $3 AND size = $4`,
        [input.tenantId, locationId, line.sku, line.size]
      );
      const maxUnitRefund = await getVariantBasePriceInTx(client, input.tenantId, line.sku, line.size, locationId);
      if (!variant.rowCount || maxUnitRefund == null) {
        await client.query("ROLLBACK");
        return { status: "INVALID", reason: `ไม่พบสินค้า ${line.sku} ขนาด ${line.size} ที่เปิดขายอยู่ในสาขานี้` };
      }
      const policy = await client.query<{
        lot_tracking: boolean; expiry_tracking: boolean; stock_policy: string | null; is_bundle: boolean; serial_tracked: boolean;
      }>(
        `SELECT s.lot_tracking, s.expiry_tracking, s.stock_policy, p.is_bundle, p.serial_tracked
           FROM bms_products p
           LEFT JOIN bms_product_stock_policies s ON s.tenant_id = p.tenant_id AND s.product_sku = p.sku
          WHERE p.tenant_id=$1 AND p.sku=$2`,
        [input.tenantId, line.sku],
      );
      // Sets and recipe dishes hold no stock of their own, and a serial number needs its sale: adding
      // to this SKU's own count would invent goods nobody can sell or trace.
      if (policy.rows[0]?.is_bundle || policy.rows[0]?.serial_tracked || policy.rows[0]?.stock_policy === "RECIPE") {
        await client.query("ROLLBACK");
        return { status: "INVALID", reason: `${line.sku} เป็นสินค้าชุด เมนูตามสูตร หรือสินค้ามีเลขเครื่อง ต้องรับคืนผ่านบิลต้นทาง` };
      }
      if (policy.rows[0]?.lot_tracking || policy.rows[0]?.expiry_tracking) {
        await client.query("ROLLBACK");
        return { status: "INVALID", reason: "สินค้าติดตามล็อต/วันหมดอายุต้องรับคืนผ่านบิลต้นทางเพื่อระบุล็อต" };
      }
      if (line.unitRefund > maxUnitRefund + 0.001) {
        await client.query("ROLLBACK");
        return { status: "PRICE_TOO_HIGH", sku: line.sku, maxUnitRefund, requested: line.unitRefund };
      }
      refundAmount += line.unitRefund * line.qty;
    }
    refundAmount = Math.round(refundAmount * 100) / 100;

    // เงินสดต้องมีพอจริง — จ่ายเงินที่ลิ้นชักไม่มีให้จ่ายไม่ได้ในโลกจริง
    const drawer = await drawerExpectedInTx(client, input.tenantId, input.shiftId, Number(shift.rows[0].opening_float));
    if (refundAmount > drawer + 0.001) {
      await client.query("ROLLBACK");
      const blind = (await getVatSettings(input.tenantId)).blindClose;
      return { status: "NOT_ENOUGH_CASH", available: blind ? null : drawer };
    }

    const head = await client.query<{ id: string }>(
      `INSERT INTO bms_pos_blind_returns
         (tenant_id, location_id, device_id, shift_id, returned_by, approved_by,
          reason, customer_id, customer_note, refund_amount, idempotency_key, request_hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       RETURNING id`,
      [input.tenantId, locationId, input.deviceId, input.shiftId, input.actorUserId,
        input.approvedByUserId, reason, input.customerId ?? null, input.customerNote ?? null,
        refundAmount, idempotencyKey, requestHashIn(input.shiftId)]
    );
    const blindReturnId = head.rows[0].id;

    for (const line of lines) {
      await client.query(
        `INSERT INTO bms_pos_blind_return_items
           (tenant_id, blind_return_id, product_sku, size, qty, unit_refund)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [input.tenantId, blindReturnId, line.sku, line.size, line.qty, line.unitRefund]
      );
      // No receipt means no authoritative lot identity. Only an untracked destination
      // can accept these units, including when tracking flags were switched off later.
      await client.query(
        `INSERT INTO bms_inventory (tenant_id, location_id, product_sku, size, current_stock, reserved_stock)
         VALUES ($1,$2,$3,$4,$5,0)
         ON CONFLICT (tenant_id, location_id, product_sku, size)
           DO UPDATE SET current_stock = bms_inventory.current_stock + EXCLUDED.current_stock, updated_at = now()`,
        [input.tenantId, locationId, line.sku, line.size, line.qty]
      );
      const lotReceiptError = await validateTransferLotReceiptInTx(client, {
        tenantId: input.tenantId, locationId, productSku: line.sku, size: line.size,
        receivedQty: line.qty, lots: [],
      });
      if (lotReceiptError) {
        await client.query("ROLLBACK");
        return { status: "INVALID", reason: lotReceiptError };
      }
      await recordMovement(client, {
        tenantId: input.tenantId, locationId, sku: line.sku, size: line.size,
        type: "RETURN", qty: line.qty,
        note: `คืนไม่มีใบเสร็จ: ${reason}`, actor: input.actorUserId,
      });
    }

    // เงินออกลงตารางเดียวกับเงินลิ้นชักปกติ เพื่อให้สูตรเงินที่ควรมีตอนปิดกะมีที่เดียว
    if (refundAmount > 0) {
      await client.query(
        `INSERT INTO bms_pos_cash_movements
           (tenant_id, shift_id, device_id, direction, amount, reason, actor_user_id, approved_by)
         VALUES ($1,$2,$3,'OUT',$4,$5,$6,$7)`,
        [input.tenantId, input.shiftId, input.deviceId, refundAmount,
          `คืนสินค้าไม่มีใบเสร็จ: ${reason}`, input.actorUserId, input.approvedByUserId]
      );
    }

    // นี่คือเส้นทางรับของและจ่ายเงินออกโดยไม่มีใบเสร็จต้นทาง จึงต้องมีหลักฐาน
    // กลางใน transaction เดียวกับ stock/cash ไม่ใช่อาศัยเฉพาะตารางเฉพาะทาง
    await client.query(
      `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
       VALUES ($1,$2,'pos.blind_return',$3,$4)`,
      [input.tenantId, input.actorUserId, blindReturnId, JSON.stringify({
        shiftId: input.shiftId,
        deviceId: input.deviceId,
        approvedBy: input.approvedByUserId,
        customerId: input.customerId ?? null,
        refundAmount,
        lineCount: lines.length,
        reason,
      })]
    );

    await client.query("COMMIT");
    return { status: "RETURNED", blindReturnId, refundAmount, replayed: false };
  } catch (err) {
    try { await client.query("ROLLBACK"); } catch {}
    throw err;
  } finally {
    client.release();
  }
}

// ---------------------------------------------------------------
// เลขเครื่อง / IMEI (8.3)
// ---------------------------------------------------------------
//
// ล็อต (7.85) ตอบว่า "ของมาจากชุดไหน" · serial ตอบว่า "เครื่องเลขนี้ขายให้ใครวันไหน"
// ซึ่งเป็นคำถามที่เกิดขึ้นตอนลูกค้าเอาของมาเคลมประกัน
//
// เก็บตอนขาย ไม่ใช่ตอนรับเข้า — ร้านเล็กไม่มีใครนั่งยิง 50 เครื่องเข้าระบบตอนของมาถึง
// แต่ตอนขายต้องหยิบกล่องมาสแกนอยู่แล้ว

/**
 * ตรวจเลขเครื่องก่อนเปิดบิล — คืน null เมื่อผ่าน
 *
 * ตรวจสองอย่าง: ครบจำนวนไหม และเลขนั้นเคยขายไปแล้วหรือยัง
 * อย่างที่สองสำคัญกว่าที่คิด — พนักงานหยิบกล่องผิดใบเป็นเรื่องปกติ และถ้าปล่อยผ่าน
 * ประวัติประกันจะชี้ไปที่ลูกค้าคนก่อน ซึ่งเป็นความผิดพลาดที่รู้ตอนมีคนมาเคลมแล้ว
 */
async function validatePosSaleSerials(
  tenantId: string,
  lines: CanonicalPosSerialLine[]
): Promise<PosSaleResult | null> {
  const skus = Array.from(new Set(lines.map((l) => l.sku)));
  if (skus.length === 0) return null;

  const tracked = await query<{ sku: string }>(
    `SELECT sku FROM bms_products
      WHERE tenant_id = $1 AND sku = ANY($2::text[]) AND serial_tracked`,
    [tenantId, skus]
  );
  if (tracked.rowCount === 0) return null;
  const trackedSkus = new Set(tracked.rows.map((r) => r.sku));

  const allGiven: string[] = [];
  for (const line of lines) {
    if (!trackedSkus.has(line.sku)) continue;
    const need = line.quantity;
    const given = line.serials
      .map((x) => String(x ?? "").trim())
      .filter(Boolean);
    if (given.length !== need) {
      return { status: "SERIAL_REQUIRED", sku: line.sku, expected: need, received: given.length };
    }
    allGiven.push(...given);
  }
  // ต้องตรวจทั้งบิล ไม่ใช่ทีละบรรทัด: serial เดียวกันอาจถูกยิงในสองบรรทัด
  if (new Set(allGiven).size !== allGiven.length) {
    const seen = new Set<string>();
    let duplicate = "";
    for (const serial of allGiven) {
      if (seen.has(serial)) {
        duplicate = serial;
        break;
      }
      seen.add(serial);
    }
    const owner = lines.find((line) => line.serials.includes(duplicate));
    return { status: "SERIAL_REQUIRED", sku: owner?.sku ?? "", expected: allGiven.length, received: new Set(allGiven).size };
  }
  if (allGiven.length > 0) {
    const clash = await query<{ product_sku: string; serial: string }>(
      `SELECT product_sku, serial FROM bms_product_serials
        WHERE tenant_id = $1 AND serial = ANY($2::text[]) AND status = 'SOLD'
        LIMIT 1`,
      [tenantId, allGiven]
    );
    if (clash.rowCount) {
      return { status: "SERIAL_ALREADY_SOLD", sku: clash.rows[0].product_sku, serial: clash.rows[0].serial };
    }
  }
  return null;
}

class PosSerialAlreadySoldError extends Error {
  constructor(readonly sku: string, readonly serial: string) {
    super(`serial ${serial} ถูกขายไปแล้ว`);
  }
}

/**
 * บันทึกเลขเครื่องผูกกับบิล — เรียกในทรานแซกชันที่ปิดการขายเท่านั้น
 *
 * ต้องอยู่ในทรานแซกชันเดียวกับการขาย: บิลที่ commit แล้วต้องไม่มีทางขาดเลขเครื่อง
 * ของสินค้าที่บังคับเลขเครื่อง ไม่งั้นประวัติประกันมีรูโดยไม่มีใครรู้
 *
 * ON CONFLICT DO UPDATE เพื่อรองรับเครื่องที่ถูกคืนมาแล้วขายใหม่ (status RETURNED
 * → SOLD) ซึ่งเป็นเรื่องปกติของสินค้ามือสอง/เครื่องเปลี่ยนคืน
 */
async function recordSerialsInTx(
  client: PoolClient,
  tenantId: string,
  locationId: string,
  orderId: string,
  lines: CanonicalPosSerialLine[]
): Promise<void> {
  for (const line of lines) {
    const serials = line.serials.map((x) => String(x ?? "").trim()).filter(Boolean);
    if (serials.length === 0) continue;
    for (const serial of serials) {
      const written = await client.query(
        `INSERT INTO bms_product_serials
           (tenant_id, product_sku, size, serial, status, location_id, order_id, sold_at)
         VALUES ($1,$2,$3,$4,'SOLD',$5,$6,now())
         ON CONFLICT (tenant_id, serial) DO UPDATE
           SET status = 'SOLD', order_id = EXCLUDED.order_id, sold_at = now(),
               product_sku = EXCLUDED.product_sku, size = EXCLUDED.size,
               location_id = EXCLUDED.location_id, returned_at = NULL, updated_at = now()
          WHERE bms_product_serials.status = 'RETURNED'
          RETURNING id`,
        [tenantId, line.sku, line.size, serial, locationId, orderId]
      );
      // ON CONFLICT รอ transaction คู่แข่งก่อนประเมิน WHERE จึงปิด race ที่ precheck
      // ทั้งสองคำขอเห็นว่า serial ยังว่างพร้อมกัน แล้วคำขอหลังขโมยแถว SOLD ไปไม่ได้
      if (!written.rowCount) throw new PosSerialAlreadySoldError(line.sku, serial);
    }
  }
}

export type ProductSerial = {
  serial: string;
  sku: string;
  size: string;
  status: "IN_STOCK" | "SOLD" | "RETURNED";
  orderId: string | null;
  soldAt: string | null;
  returnedAt: string | null;
  customerName: string | null;
  customerPhone: string | null;
};

/**
 * ค้นว่าเครื่องเลขนี้ขายให้ใครวันไหน — คำถามเดียวที่ทำให้ฟีเจอร์นี้คุ้มค่า
 * ใช้ตอนลูกค้าเอาของมาเคลมประกันโดยไม่มีใบเสร็จ
 */
export async function findSerial(tenantId: string, serial: string): Promise<ProductSerial | null> {
  const code = serial.trim();
  if (!code) return null;
  const res = await query<any>(
    `SELECT s.serial, s.product_sku, s.size, s.status, s.order_id, s.sold_at, s.returned_at,
            c.name AS customer_name, c.phone AS customer_phone
       FROM bms_product_serials s
       LEFT JOIN bms_orders o ON o.id = s.order_id AND o.tenant_id = s.tenant_id
       LEFT JOIN bms_customers c ON c.id = o.customer_id AND c.tenant_id = o.tenant_id
      WHERE s.tenant_id = $1 AND s.serial = $2`,
    [tenantId, code]
  );
  const r = res.rows[0];
  if (!r) return null;
  return {
    serial: r.serial,
    sku: r.product_sku,
    size: r.size,
    status: r.status,
    orderId: r.order_id ?? null,
    soldAt: r.sold_at ? toISO(r.sold_at) : null,
    returnedAt: r.returned_at ? toISO(r.returned_at) : null,
    customerName: r.customer_name ?? null,
    customerPhone: r.customer_phone ?? null,
  };
}

/** เลขเครื่องทั้งหมดของบิล — พิมพ์บนใบเสร็จ/ใบรับประกันได้ */
export async function listSerialsForOrder(tenantId: string, orderId: string): Promise<ProductSerial[]> {
  const res = await query<any>(
    `SELECT serial, product_sku, size, status, order_id, sold_at, returned_at
       FROM bms_product_serials
      WHERE tenant_id = $1 AND order_id = $2 ORDER BY product_sku, serial`,
    [tenantId, orderId]
  );
  return res.rows.map((r: any) => ({
    serial: r.serial, sku: r.product_sku, size: r.size, status: r.status,
    orderId: r.order_id ?? null,
    soldAt: r.sold_at ? toISO(r.sold_at) : null,
    returnedAt: r.returned_at ? toISO(r.returned_at) : null,
    customerName: null, customerPhone: null,
  }));
}

// ---------------------------------------------------------------
// ปิดบิลมัดจำ — ลูกค้ามารับของและจ่ายส่วนที่เหลือ (9.0)
// ---------------------------------------------------------------
//
// ใช้ finalizePosSale ตัวเดียวกับการขายปกติโดยตั้งใจ: การรับของคือจุดที่การขาย
// เกิดขึ้นจริง จึงต้องได้ทุกอย่างที่การขายได้ — ตัดสต็อก ตัดล็อต FEFO ออกใบกำกับ
// ให้แต้ม บันทึก audit · เขียนเส้นทางที่สองขึ้นมาคือมีสองที่ที่ต้องถูกต้องเท่ากัน
//
// ⚠️ ใบกำกับภาษีออกที่นี่ ไม่ใช่ตอนวางมัดจำ — ตรงกับจุดที่กรรมสิทธิ์โอนจริง

export type SettleDepositResult =
  | PosSaleResult
  | { status: "DEPOSIT_NOT_FOUND" }
  | { status: "BALANCE_MISMATCH"; expected: number; received: number };

export async function settleDepositSale(input: {
  tenantId: string;
  deviceId: string;
  shiftId: string;
  cashierUserId: string;
  orderId: string;
  payments: PosPaymentInput[];
  serialLines?: Array<{ sku: string; size: string; serials: string[] }>;
}): Promise<SettleDepositResult> {
  const shiftRes = await query<{ id: string; location_id: string; device_id: string }>(
    `SELECT id, location_id, device_id FROM bms_pos_shifts
      WHERE tenant_id = $1 AND id = $2 AND status = 'OPEN'`,
    [input.tenantId, input.shiftId]
  );
  if (!shiftRes.rowCount) return { status: "SHIFT_NOT_OPEN" };
  const shift = shiftRes.rows[0];
  if (shift.device_id !== input.deviceId) return { status: "SHIFT_NOT_OPEN" };

  const dep = await query<{ total_amount: string; deposit_paid: string; status: string }>(
    `SELECT total_amount, deposit_paid, status FROM bms_pos_deposits
      WHERE tenant_id = $1 AND order_id = $2 AND location_id = $3`,
    [input.tenantId, input.orderId, shift.location_id]
  );
  const row = dep.rows[0];
  if (row?.status === "COMPLETED") {
    // The answer to this settlement may have been lost: the same tender in the same shift gets the
    // finished sale. Deposit instalments carry a request key; money taken at settlement does not.
    const taken = await query<{ method: string; amount: string }>(
      `SELECT method, amount FROM bms_payments
        WHERE tenant_id = $1 AND order_id = $2 AND idempotency_key IS NULL AND status IN ('CONFIRMED','REFUNDED')`,
      [input.tenantId, input.orderId]
    );
    const tender = (list: Array<{ method: string; amount: number | string }>) =>
      list.map((p) => `${p.method}:${Number(p.amount).toFixed(2)}`).sort().join("|");
    const sold = tender(taken.rows) === tender(input.payments)
      ? await findSaleByIdempotencyKey(input.tenantId, input.deviceId, input.shiftId, { orderId: input.orderId })
      : null;
    if (sold) return sold.result;
  }
  if (!row || row.status !== "OPEN") return { status: "DEPOSIT_NOT_FOUND" };

  const balance = Math.round((Number(row.total_amount) - Number(row.deposit_paid)) * 100) / 100;
  const requested = input.payments
    .map((p) => ({ ...p, amount: Math.round(Number(p.amount) * 100) / 100 }))
    .filter((p) => Number.isFinite(p.amount) && p.amount > 0);
  const paid = Math.round(requested.reduce((sum, p) => sum + p.amount, 0) * 100) / 100;

  // ยอดต้องตรงกับส่วนที่ค้างพอดี — เหตุผลเดียวกับกฎ PAYMENT_MISMATCH ของการขายปกติ
  // จ่ายเกิน/ขาดแล้วปล่อยผ่านคือเก็บเงินไม่ตรงกับที่ระบบคิด
  if (Math.abs(paid - balance) > 0.01) {
    return { status: "BALANCE_MISMATCH", expected: balance, received: paid };
  }

  // บิลมัดจำไม่ได้ผ่าน recordPosSale ตอนสร้าง จึงต้องอ่านจำนวน serial จาก order
  // ที่จองไว้จริงก่อนส่งมอบ ห้ามปิดด้วย lines=[] แล้วทำให้บิลขายสำเร็จแต่ประกันมีรู
  const requiredSerials = await query<{ product_sku: string; size: string; quantity: string }>(
    `SELECT oi.product_sku, oi.size, SUM(oi.qty)::text AS quantity
       FROM bms_order_items oi
       JOIN bms_products p ON p.tenant_id = oi.tenant_id AND p.sku = oi.product_sku
      WHERE oi.tenant_id = $1 AND oi.order_id = $2 AND p.serial_tracked
      GROUP BY oi.product_sku, oi.size
      ORDER BY oi.product_sku, oi.size`,
    [input.tenantId, input.orderId]
  );
  const supplied = input.serialLines ?? [];
  const serialLines: CanonicalPosSerialLine[] = requiredSerials.rows.map((required) => ({
    sku: required.product_sku,
    size: required.size,
    quantity: Number(required.quantity),
    serials: supplied
      .filter((line) => line.sku === required.product_sku && line.size.toUpperCase() === required.size.toUpperCase())
      .flatMap((line) => line.serials.map((serial) => serial.trim()).filter(Boolean)),
  }));
  const serialCheck = await validatePosSaleSerials(input.tenantId, serialLines);
  if (serialCheck) return serialCheck;

  const settled = await finalizePosSale({
    input: {
      tenantId: input.tenantId,
      deviceId: input.deviceId,
      shiftId: input.shiftId,
      cashierUserId: input.cashierUserId,
      idempotencyKey: `deposit-settle-${input.orderId}`,
      lines: [],
      payments: requested,
    },
    shift,
    orderId: input.orderId,
    // ยอดบิลเต็ม ไม่ใช่ยอดคงเหลือ
    //
    // finalizePosSale ตรวจว่ายอดบิลไม่เปลี่ยนระหว่างรับชำระโดยเทียบกับ total_amount
    // ของบิล · ส่งยอดคงเหลือมาจะถูกตีว่า "ยอดบิลเปลี่ยน" ทันที · และใบกำกับต้องแสดง
    // ยอดเต็มของบิลอยู่แล้ว เพราะนั่นคือมูลค่าที่ขายจริง ส่วนเงินมัดจำเป็นแถว payment
    // ที่ลงไว้ก่อนหน้าแล้ว การส่งยอดเต็มจึงถูกทั้งการตรวจและตัวเลขบนเอกสาร
    amountDue: Number(row.total_amount),
    payments: requested,
    replayed: false,
    serialLines,
    // เงินมัดจำที่ลงไว้แล้วเป็นของถูกต้อง — บอกยอดที่คาดไว้เพื่อให้ด่านตรวจ
    // เปลี่ยนจาก "ห้ามมีรายการเดิม" เป็น "ต้องมีเท่านี้พอดี"
    alreadyPaid: Number(row.deposit_paid),
    depositSettlement: {
      expectedDepositPaid: Number(row.deposit_paid),
      expectedTotal: Number(row.total_amount),
    },
  });
  return settled;
}
