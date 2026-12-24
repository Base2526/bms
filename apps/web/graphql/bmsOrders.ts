// =============================================================
// GraphQL resolvers — BMS orders (admin panel)
// -------------------------------------------------------------
// อ่าน orders + สั่งเปลี่ยนสถานะ (confirm/fulfill/cancel) จากฝั่ง admin
// ใช้ service เดียวกับ REST/chat (lib/bms/orders) เพื่อไม่ให้ตรรกะซ้ำ
// =============================================================

import { query } from "@/lib/db";
import type { GraphQLResolveInfo } from "graphql/type/definition";
import type { SelectionSetNode } from "graphql/language/ast";
import {
  payOrder,
  packOrder,
  shipOrder,
  markRetailPickupReady,
  handoverRetailPickup,
  completeOrder,
  cancelOrder,
  returnOrder,
  getOrderJourney,
  reorderFromOrder,
  createOrder,
  canAccessOrderBranch,
} from "@/lib/bms/orders";
import { restaurantCancellationLossReport } from "@/lib/bms/restaurantOrdering";
import { MARKETPLACE_CHANNELS } from "@/lib/bms/shipping";
import { listOrderDiscounts, listOrderDiscountsBatch } from "@/lib/bms/membership";
import { loadOrderListItems, loadOrderListShippingAddresses, loadOrderKioskRequestCodes } from "@/lib/bms/orderListRead";
import { kioskTenantRead } from "@/lib/bms/restaurantKioskTenantRead";
import type { OrderOriginKind } from "@/lib/bms/orderOrigin";
import { generateInvoice } from "@/lib/bms/documents";
import { requireBusinessModules, requirePermission } from "@/lib/bms/permissions";
import { getTenantId } from "@/lib/bms/tenant";
import { audit, auditActorFromCtx } from "@/lib/bms/audit";
import { deliverOrderStatusEmails, listHeldOrderEmails, resendOrderStatusEmail } from "@/lib/bms/orderNotify";
import { listLocationsForUser, userCanAccessLocation } from "@/lib/bms/locations";
import { requireAuth } from "@/lib/auth";
import { allowedBranches, canAccessBranch } from "./branchGuard";
import { GraphQLError } from "graphql/error";
import { issueCustomerReturnToken, revokeCustomerReturnTokens, listCustomerReturnRequests, reviewCustomerReturnRequest, reconcileCustomerReturnRequest } from "@/lib/bms/customerReturnRequests";

const ORDER_STATUSES = [
  "PENDING", "PAID", "PACKING", "SHIPPED", "COMPLETED", "CANCELLED", "RETURNED",
] as const;
type OrderStatus = (typeof ORDER_STATUSES)[number];

const VALID_ORDER_CHANNELS = ["line", "tiktok", "facebook", "instagram", "web", "shopee", "lazada"] as const;

function requestedOrderListFields(info: GraphQLResolveInfo): Set<string> {
  const names = new Set<string>();
  const seenFragments = new Set<string>();
  const walk = (set: SelectionSetNode | undefined) => {
    for (const selection of set?.selections ?? []) {
      if (selection.kind === "Field") names.add(selection.name.value);
      else if (selection.kind === "InlineFragment") walk(selection.selectionSet);
      else if (!seenFragments.has(selection.name.value)) {
        seenFragments.add(selection.name.value);
        walk(info.fragments[selection.name.value]?.selectionSet);
      }
    }
  };
  for (const field of info.fieldNodes) walk(field.selectionSet);
  return names;
}

async function assertOrderBranchAccess(ctx: any, tenantId: string, orderId: string): Promise<void> {
  const userId = String(requireAuth(ctx).author_id || "");
  if (!userId || !(await canAccessOrderBranch(tenantId, orderId, userId))) {
    throw new GraphQLError("ไม่มีสิทธิ์จัดการออเดอร์ของสาขานี้", {
      extensions: { code: "FORBIDDEN", http: { status: 403 } },
    });
  }
}

async function resolveWritableLocationId(tenantId: string, userId: string, requestedLocationId: string | null): Promise<string | null> {
  const allowed = await userCanAccessLocation(tenantId, userId, requestedLocationId);
  if (allowed) return requestedLocationId;
  if (!requestedLocationId) {
    const allowedLocations = await listLocationsForUser(tenantId, userId);
    if (allowedLocations.length === 1) return allowedLocations[0].id;
    throw new GraphQLError("ต้องเลือกสาขาก่อนสร้างออเดอร์", {
      extensions: { code: "BAD_USER_INPUT", http: { status: 400 } },
    });
  }
  throw new GraphQLError("ไม่มีสิทธิ์สร้างออเดอร์ให้สาขานี้", {
    extensions: { code: "FORBIDDEN", http: { status: 403 } },
  });
}

export const bmsOrdersResolvers = {
  Query: {
    async bmsCustomerReturnRequests(_p: unknown, args: { status?: string | null; limit?: number; offset?: number }, ctx: any) {
      await requirePermission(ctx, "order.return");
      const auth = requireAuth(ctx);
      return listCustomerReturnRequests({ tenantId: getTenantId(ctx), actorId: String(auth.author_id),
        status: args.status, limit: args.limit, offset: args.offset });
    },
    async bmsRestaurantCancellationLossReport(_p: unknown, _args: unknown, ctx: any) {
      await requirePermission(ctx, "report.view");
      await requireBusinessModules(ctx, ["POS", "ORDERS"], "report.view");
      return restaurantCancellationLossReport(getTenantId(ctx), await allowedBranches(ctx));
    },
    async bmsOrders(
      _p: unknown,
      args: { search?: string; status?: OrderStatus; originKind?: OrderOriginKind | null; limit?: number; offset?: number; locationId?: string | null },
      ctx: any,
      info: GraphQLResolveInfo
    ) {
      await requirePermission(ctx, "order.view");
      const tid = getTenantId(ctx);
      const limit = Math.min(Math.max(Number(args.limit ?? 50), 1), 200);
      const offset = Math.max(Number(args.offset ?? 0), 0);
      const search = args.search?.trim() || null;
      const status =
        args.status && ORDER_STATUSES.includes(args.status) ? args.status : null;
      const locationId = args.locationId?.trim() || null;
      const userId = String(requireAuth(ctx).author_id || "");

      // Provenance is read in the same tenant transaction as the list; its
      // append-only evidence tables use forced RLS and fail closed without GUC.
      const res = await kioskTenantRead(tid, async (client) => {
        const available = await client.query<{ present: boolean }>(
          "SELECT to_regprocedure('public.bms_order_origin_kind(uuid,uuid)') IS NOT NULL AS present"
        );
        const originSql = available.rows[0]?.present
          ? "bms_order_origin_kind(o.tenant_id, o.id)" : "'UNKNOWN'::text";
        const kioskLinksAvailable = search && (await client.query<{ present: boolean }>(
          "SELECT to_regclass('public.bms_restaurant_kiosk_submission_items') IS NOT NULL AS present"
        )).rows[0]?.present;
        const kioskCodeSearch = kioskLinksAvailable ? `
              OR EXISTS (
                SELECT 1 FROM bms_order_items origin_item
                JOIN bms_restaurant_kiosk_submission_items origin_link
                  ON origin_link.tenant_id = origin_item.tenant_id
                 AND origin_link.location_id = o.location_id
                 AND origin_link.check_item_id = origin_item.restaurant_check_item_id
                JOIN bms_restaurant_kiosk_submissions origin_request
                  ON origin_request.tenant_id = origin_link.tenant_id
                 AND origin_request.location_id = origin_link.location_id
                 AND origin_request.id = origin_link.submission_id
                 AND origin_request.status = 'ACCEPTED'
               WHERE origin_item.tenant_id = o.tenant_id
                 AND origin_item.order_id = o.id
                 AND origin_link.submission_id::text ILIKE '%' || $5 || '%'
              )` : "";
        return client.query(
        `SELECT o.id, o.channel, o.customer_ref, o.customer_id, o.status, o.total_amount, o.discount_amount, o.shipping_fee,
                ${originSql} AS origin_kind,
                (o.total_amount + o.shipping_fee) AS amount_due,
                COALESCE(d.deposit_paid, 0) AS deposit_paid,
                CASE WHEN d.id IS NULL THEN 0 ELSE GREATEST(d.total_amount - d.deposit_paid, 0) END AS deposit_balance_due,
                d.status AS deposit_status,
                o.coupon_code, o.preferred_carrier, o.fulfillment_type, o.retail_fulfillment_type,
                o.quote_site_address, o.promised_at, o.location_id, o.retail_pickup_ready_at, o.retail_pickup_handover_at,
                loc.name AS location_name, loc.branch_code,
                pd.name AS pos_device_name, pd.registered_pos_no,
                o.pos_shift_id, o.created_at, o.updated_at,
                COALESCE((SELECT COUNT(*) FROM bms_pos_refund_allocations a
                  JOIN bms_pos_returns pr ON pr.id = a.pos_return_id AND pr.tenant_id = a.tenant_id
                  WHERE pr.order_id = o.id AND a.tenant_id = o.tenant_id AND a.status = 'PENDING'), 0) AS pending_refund_count,
                COALESCE((SELECT SUM(a.amount) FROM bms_pos_refund_allocations a
                  JOIN bms_pos_returns pr ON pr.id = a.pos_return_id AND pr.tenant_id = a.tenant_id
                  WHERE pr.order_id = o.id AND a.tenant_id = o.tenant_id AND a.status = 'PENDING'), 0) AS pending_refund_amount,
                (SELECT MIN(a.created_at) FROM bms_pos_refund_allocations a
                  JOIN bms_pos_returns pr ON pr.id = a.pos_return_id AND pr.tenant_id = a.tenant_id
                  WHERE pr.order_id = o.id AND a.tenant_id = o.tenant_id AND a.status = 'PENDING') AS pending_refund_since
           FROM bms_orders o
           LEFT JOIN bms_pos_deposits d
             ON d.tenant_id = o.tenant_id AND d.order_id = o.id
           LEFT JOIN bms_locations loc ON loc.tenant_id = o.tenant_id AND loc.id = o.location_id
           LEFT JOIN bms_pos_devices pd ON pd.tenant_id = o.tenant_id AND pd.id = o.pos_device_id
          WHERE o.tenant_id = $4
            AND ($1::text IS NULL OR o.status = $1)
            AND ($6::uuid IS NULL OR o.location_id = $6)
            AND ($8::text IS NULL OR ${originSql} = $8)
            AND (
              NOT EXISTS (
                SELECT 1 FROM bms_user_allowed_locations al
                 WHERE al.tenant_id = o.tenant_id AND al.user_id = $7
              )
              OR EXISTS (
                SELECT 1 FROM bms_user_allowed_locations al
                 WHERE al.tenant_id = o.tenant_id
                   AND al.user_id = $7
                   AND al.location_id = o.location_id
              )
            )
            AND (
              $5::text IS NULL
              OR o.id::text ILIKE '%' || $5 || '%'
              OR o.channel ILIKE '%' || $5 || '%'
              OR COALESCE(o.customer_ref, '') ILIKE '%' || $5 || '%'
              OR COALESCE(loc.name, '') ILIKE '%' || $5 || '%'
              OR COALESCE(loc.branch_code, '') ILIKE '%' || $5 || '%'
              OR ${originSql} ILIKE '%' || $5 || '%'
              ${kioskCodeSearch}
            )
          ORDER BY o.created_at DESC
          LIMIT $2 OFFSET $3`,
        [status, limit, offset, tid, search, locationId, userId, args.originKind ?? null]
      );
      });
      const rows = res.rows;
      if (!rows.length) return rows;
      const selected = requestedOrderListFields(info);
      const orderIds = rows.map(row => String(row.id));
      const [items, shippingCustomers, discounts, kioskRequestCodes] = await Promise.all([
        selected.has("items") ? loadOrderListItems(tid, rows as { id: string; customer_id: string | null }[]) : Promise.resolve(null),
        selected.has("hasShippingAddress") ? loadOrderListShippingAddresses(tid, rows as { id: string; customer_id: string | null }[]) : Promise.resolve(null),
        selected.has("discountLines") ? listOrderDiscountsBatch(tid, orderIds) : Promise.resolve(null),
        selected.has("kioskRequestCodes") ? loadOrderKioskRequestCodes(tid, orderIds) : Promise.resolve(null),
      ]);
      return rows.map(row => ({ ...row,
        __listItems: items?.get(String(row.id)),
        __listHasShippingAddress: shippingCustomers
          ? (row.fulfillment_type === "PICKUP" || row.retail_fulfillment_type === "PICKUP"
            || Boolean(row.quote_site_address) || MARKETPLACE_CHANNELS.has(row.channel) ||
            (Boolean(row.customer_id) && shippingCustomers.has(String(row.customer_id)))) : undefined,
        __listDiscountLines: discounts?.get(String(row.id)),
        __listKioskRequestCodes: kioskRequestCodes?.get(String(row.id)),
        originKind: row.origin_kind,
      }));
    },

    async bmsOrderLocations(_p: unknown, _a: unknown, ctx: any) {
      await requirePermission(ctx, "order.view");
      const tenantId = getTenantId(ctx);
      const userId = String(requireAuth(ctx).author_id || "");
      return listLocationsForUser(tenantId, userId);
    },

    async bmsOrder(_p: unknown, args: { id: string }, ctx: any) {
      await requirePermission(ctx, "order.view");
      const tenantId = getTenantId(ctx);
      const userId = String(requireAuth(ctx).author_id || "");
      const res = await query(
        `SELECT o.id, o.channel, o.customer_ref, o.customer_id, o.status, o.total_amount, o.discount_amount, o.shipping_fee,
                (o.total_amount + o.shipping_fee) AS amount_due,
                COALESCE(d.deposit_paid, 0) AS deposit_paid,
                CASE WHEN d.id IS NULL THEN 0 ELSE GREATEST(d.total_amount - d.deposit_paid, 0) END AS deposit_balance_due,
                d.status AS deposit_status,
                o.coupon_code, o.preferred_carrier, o.fulfillment_type, o.retail_fulfillment_type,
                o.quote_site_address, o.promised_at, o.location_id, o.retail_pickup_ready_at, o.retail_pickup_handover_at,
                loc.name AS location_name, loc.branch_code,
                pd.name AS pos_device_name, pd.registered_pos_no,
                o.pos_shift_id, o.created_at, o.updated_at,
                COALESCE((SELECT COUNT(*) FROM bms_pos_refund_allocations a
                  JOIN bms_pos_returns pr ON pr.id = a.pos_return_id AND pr.tenant_id = a.tenant_id
                  WHERE pr.order_id = o.id AND a.tenant_id = o.tenant_id AND a.status = 'PENDING'), 0) AS pending_refund_count,
                COALESCE((SELECT SUM(a.amount) FROM bms_pos_refund_allocations a
                  JOIN bms_pos_returns pr ON pr.id = a.pos_return_id AND pr.tenant_id = a.tenant_id
                  WHERE pr.order_id = o.id AND a.tenant_id = o.tenant_id AND a.status = 'PENDING'), 0) AS pending_refund_amount,
                (SELECT MIN(a.created_at) FROM bms_pos_refund_allocations a
                  JOIN bms_pos_returns pr ON pr.id = a.pos_return_id AND pr.tenant_id = a.tenant_id
                  WHERE pr.order_id = o.id AND a.tenant_id = o.tenant_id AND a.status = 'PENDING') AS pending_refund_since
           FROM bms_orders o
           LEFT JOIN bms_pos_deposits d
             ON d.tenant_id = o.tenant_id AND d.order_id = o.id
           LEFT JOIN bms_locations loc ON loc.tenant_id = o.tenant_id AND loc.id = o.location_id
           LEFT JOIN bms_pos_devices pd ON pd.tenant_id = o.tenant_id AND pd.id = o.pos_device_id
          WHERE o.tenant_id = $2 AND o.id = $1
            AND (
              NOT EXISTS (
                SELECT 1 FROM bms_user_allowed_locations al
                 WHERE al.tenant_id = o.tenant_id AND al.user_id = $3
              )
              OR EXISTS (
                SELECT 1 FROM bms_user_allowed_locations al
                 WHERE al.tenant_id = o.tenant_id
                   AND al.user_id = $3
                   AND al.location_id = o.location_id
              )
            )`,
        [args.id, tenantId, userId]
      );
      return res.rows[0] ?? null;
    },

    async bmsOrderJourney(_p: unknown, args: { orderId: string }, ctx: any) {
      await requirePermission(ctx, "order.view");
      return (await canAccessBranch(ctx, { orderId: args.orderId })) ? getOrderJourney(getTenantId(ctx), args.orderId) : null;
    },

    async bmsHeldOrderEmails(_p: unknown, args: { limit?: number }, ctx: any) {
      await requirePermission(ctx, "order.view");
      return listHeldOrderEmails(getTenantId(ctx), String(requireAuth(ctx).author_id || ""), args.limit ?? 20);
    },

    async bmsGenerateInvoice(_p: unknown, args: { orderId: string }, ctx: any) {
      await requirePermission(ctx, "order.view");
      return (await canAccessBranch(ctx, { orderId: args.orderId })) ? generateInvoice(getTenantId(ctx), args.orderId) : null;
    },
  },

  Mutation: {
    async bmsIssueCustomerReturnToken(_p: unknown, args: { orderId: string; conversationId: string; evidenceMessageId: string }, ctx: any) {
      await requirePermission(ctx, "order.return");
      const tenantId = getTenantId(ctx);
      await assertOrderBranchAccess(ctx, tenantId, args.orderId);
      return issueCustomerReturnToken({ tenantId, actorId: String(requireAuth(ctx).author_id),
        orderId: args.orderId, conversationId: args.conversationId, evidenceMessageId: args.evidenceMessageId });
    },
    async bmsRevokeCustomerReturnTokens(_p: unknown, args: { orderId: string; confirmed: boolean }, ctx: any) {
      await requirePermission(ctx, "order.return");
      if (!args.confirmed) return { status: "CONFIRMATION_REQUIRED" };
      return revokeCustomerReturnTokens({ tenantId: getTenantId(ctx), actorId: String(requireAuth(ctx).author_id), orderId: args.orderId });
    },
    async bmsReviewCustomerReturnRequest(_p: unknown, args: {
      id: string; status: "NEEDS_INFO" | "REJECTED" | "APPROVED_FOR_PROCESSING";
      note: string; expectedVersion: number; confirmed: boolean;
    }, ctx: any) {
      await requirePermission(ctx, "order.return");
      return reviewCustomerReturnRequest({ tenantId: getTenantId(ctx), actorId: String(requireAuth(ctx).author_id), ...args });
    },
    async bmsReconcileCustomerReturnRequest(_p: unknown, args: { id: string; confirmed: boolean }, ctx: any) {
      await requirePermission(ctx, "order.return");
      if (!args.confirmed) return { status: "CONFIRMATION_REQUIRED" };
      return reconcileCustomerReturnRequest({ tenantId: getTenantId(ctx), actorId: String(requireAuth(ctx).author_id), id: args.id });
    },
    async bmsPayOrder(_p: unknown, args: { id: string }, ctx: any) {
      await requirePermission(ctx, "order.pay");
      const tenantId = getTenantId(ctx);
      await assertOrderBranchAccess(ctx, tenantId, args.id);
      const ok = await payOrder(tenantId, args.id);
      if (ok) await audit(ctx, "order.pay", args.id);
      return ok;
    },
    async bmsPackOrder(_p: unknown, args: { id: string }, ctx: any) {
      await requirePermission(ctx, "order.ship");
      const tenantId = getTenantId(ctx);
      await assertOrderBranchAccess(ctx, tenantId, args.id);
      const ok = await packOrder(tenantId, args.id, String(requireAuth(ctx).author_id));
      return ok;
    },
    async bmsShipOrder(_p: unknown, args: { id: string }, ctx: any) {
      await requirePermission(ctx, "order.ship");
      const tenantId = getTenantId(ctx);
      await assertOrderBranchAccess(ctx, tenantId, args.id);
      const ok = await shipOrder(tenantId, args.id, String(requireAuth(ctx).author_id));
      return ok;
    },
    async bmsMarkRetailPickupReady(_p: unknown, args: { id: string; confirmed: boolean }, ctx: any) {
      await requirePermission(ctx, "order.ship");
      if (args.confirmed !== true) return false;
      const tenantId = getTenantId(ctx);
      await assertOrderBranchAccess(ctx, tenantId, args.id);
      return markRetailPickupReady(tenantId, args.id, String(requireAuth(ctx).author_id));
    },
    async bmsHandoverRetailPickup(_p: unknown, args: { id: string; confirmed: boolean; proofMethod: string }, ctx: any) {
      await requirePermission(ctx, "order.ship");
      if (args.confirmed !== true || args.proofMethod !== "ORDER_CODE") return false;
      const tenantId = getTenantId(ctx);
      await assertOrderBranchAccess(ctx, tenantId, args.id);
      return handoverRetailPickup(tenantId, args.id, String(requireAuth(ctx).author_id), args.proofMethod);
    },
    async bmsCompleteOrder(_p: unknown, args: { id: string }, ctx: any) {
      await requirePermission(ctx, "order.pay");
      const tenantId = getTenantId(ctx);
      await assertOrderBranchAccess(ctx, tenantId, args.id);
      const ok = await completeOrder(tenantId, args.id, String(requireAuth(ctx).author_id));
      return ok;
    },
    async bmsCancelOrder(_p: unknown, args: { id: string; confirmed: boolean }, ctx: any) {
      await requirePermission(ctx, "order.cancel");
      if (args.confirmed !== true) throw new GraphQLError("ต้องยืนยันการยกเลิกออร์เดอร์ก่อน", {
        extensions: { code: "BAD_USER_INPUT", http: { status: 400 } },
      });
      const tenantId = getTenantId(ctx);
      await assertOrderBranchAccess(ctx, tenantId, args.id);
      const ok = await cancelOrder(tenantId, args.id, String(requireAuth(ctx).author_id));
      return ok;
    },
    // May reach the customer twice, so it takes the same permission as cancelling an order.
    async bmsResendOrderStatusEmail(
      _p: unknown, args: { orderId: string; emailId: string; expectedAttempts: number; confirmed: boolean }, ctx: any,
    ) {
      await requirePermission(ctx, "order.cancel");
      if (args.confirmed !== true) throw new GraphQLError("ต้องยืนยันการส่งอีเมลซ้ำก่อน", {
        extensions: { code: "BAD_USER_INPUT", http: { status: 400 } },
      });
      const tenantId = getTenantId(ctx);
      await assertOrderBranchAccess(ctx, tenantId, args.orderId);
      const result = await resendOrderStatusEmail({ tenantId, orderId: args.orderId, emailId: args.emailId,
        expectedAttempts: args.expectedAttempts, actor: auditActorFromCtx(ctx) });
      if (result === "QUEUED") void deliverOrderStatusEmails(tenantId, args.orderId);
      return result;
    },
    async bmsReturnOrder(_p: unknown, args: { id: string; confirmed: boolean }, ctx: any) {
      await requirePermission(ctx, "order.return");
      if (args.confirmed !== true) throw new GraphQLError("ต้องยืนยันการคืนสินค้าออร์เดอร์ก่อน", {
        extensions: { code: "BAD_USER_INPUT", http: { status: 400 } },
      });
      const tenantId = getTenantId(ctx);
      await assertOrderBranchAccess(ctx, tenantId, args.id);
      const ok = await returnOrder(tenantId, args.id, String(requireAuth(ctx).author_id));
      return ok;
    },
    async bmsReorderFromOrder(_p: unknown, args: { id: string }, ctx: any) {
      await requirePermission(ctx, "order.create");
      const tenantId = getTenantId(ctx);
      await assertOrderBranchAccess(ctx, tenantId, args.id);
      const r = await reorderFromOrder(tenantId, args.id, ctx?.admin?.id ?? null);
      if (r.status === "CREATED") {
        return { status: r.status, orderId: r.orderId, total: r.total, message: `สร้างออร์เดอร์ใหม่แล้ว ยอดรวม ${r.total.toLocaleString()} ฿` };
      }
      const messages: Record<string, string> = {
        SOURCE_NOT_FOUND: "ไม่พบออร์เดอร์ต้นทาง",
        MODULE_NOT_ENABLED: "ร้านยังไม่ได้เปิดโมดูลที่ใช้สร้างออร์เดอร์นี้",
        EMPTY: "ออร์เดอร์ต้นทางไม่มีรายการสินค้า",
        INVALID_ITEM: r.status === "INVALID_ITEM" ? r.reason : "รายการสินค้าไม่ถูกต้อง",
        NOT_FOUND: `ไม่พบสินค้า ${("sku" in r) ? r.sku : ""} ในระบบ (อาจถูกลบไปแล้ว)`,
        INSUFFICIENT: (r.status === "INSUFFICIENT") ? `${r.sku} (${r.size}) เหลือ ${r.available} ไม่พอสั่ง ${r.requested}` : "สต็อกไม่พอ",
        PHARMACY_POLICY_UNKNOWN: "สินค้านี้ยังไม่มี Product Policy ที่เภสัชกรอนุมัติ",
        PHARMACY_SAFETY_CHECK_REQUIRED: "สินค้านี้ต้องผ่านการตรวจข้อมูลความปลอดภัยก่อน",
        PHARMACY_REVIEW_REQUIRED: "สินค้านี้ต้องผ่านการตรวจโดยเภสัชกรก่อน",
        PHARMACY_PRESCRIPTION_REQUIRED: "สินค้านี้ต้องมีใบสั่งและผ่านการตรวจโดยเภสัชกร",
        PHARMACY_ONLINE_SALE_PROHIBITED: "สินค้านี้ไม่อนุญาตให้สร้างออร์เดอร์ออนไลน์",
        PHARMACY_QUANTITY_LIMIT_EXCEEDED: "จำนวนเกินข้อกำหนดของ Product Policy",
      };
      return { status: r.status, orderId: null, total: null, message: messages[r.status] ?? "สร้างออร์เดอร์ซ้ำไม่สำเร็จ" };
    },
    async bmsCreateOrder(
      _p: unknown,
      args: { channel?: string | null; customerRef?: string | null; items: { sku: string; size: string; qty: number }[]; couponCode?: string | null; preferredCarrier?: string | null; locationId?: string | null },
      ctx: any
    ) {
      await requirePermission(ctx, "order.create");
      const tenantId = getTenantId(ctx);
      const userId = String(requireAuth(ctx).author_id || "");
      const locationId = await resolveWritableLocationId(tenantId, userId, args.locationId?.trim() || null);
      const channel = (VALID_ORDER_CHANNELS as readonly string[]).includes(args.channel ?? "")
        ? (args.channel as (typeof VALID_ORDER_CHANNELS)[number])
        : "web";
      const r = await createOrder({
        tenantId,
        channel,
        entryOrigin: "STAFF_BACKOFFICE",
        customerRef: args.customerRef ?? null,
        items: args.items ?? [],
        editorId: ctx?.admin?.id ?? null,
        couponCode: args.couponCode ?? null,
        preferredCarrier: args.preferredCarrier ?? null,
        locationId,
      });
      if (r.status === "CREATED") {
        const discountNote = r.discount > 0 ? ` (ใช้โค้ดส่วนลด ${r.couponCode} -${r.discount.toLocaleString()} ฿)` : "";
        return { status: r.status, orderId: r.orderId, total: r.total, message: `สร้างออร์เดอร์แล้ว ยอดรวม ${r.total.toLocaleString()} ฿${discountNote}` };
      }
      const messages: Record<string, string> = {
        EMPTY: "ไม่มีรายการสินค้า",
        MODULE_NOT_ENABLED: "ร้านยังไม่ได้เปิดโมดูลที่ใช้สร้างออร์เดอร์นี้",
        INVALID_ITEM: r.status === "INVALID_ITEM" ? `รายการที่ ${r.index + 1}: ${r.reason}` : "รายการสินค้าไม่ถูกต้อง",
        NOT_FOUND: `ไม่พบสินค้า ${("sku" in r) ? r.sku : ""} ในระบบ (อาจถูกลบไปแล้ว)`,
        INSUFFICIENT: (r.status === "INSUFFICIENT") ? `${r.sku} (${r.size}) เหลือ ${r.available} ไม่พอสั่ง ${r.requested}` : "สต็อกไม่พอ",
        COUPON_INVALID: r.status === "COUPON_INVALID" ? r.reason : "โค้ดส่วนลดใช้ไม่ได้",
        PHARMACY_POLICY_UNKNOWN: "สินค้านี้ยังไม่มี Product Policy ที่เภสัชกรอนุมัติ",
        PHARMACY_SAFETY_CHECK_REQUIRED: "สินค้านี้ต้องผ่านการตรวจข้อมูลความปลอดภัยก่อน",
        PHARMACY_REVIEW_REQUIRED: "สินค้านี้ต้องผ่านการตรวจโดยเภสัชกรก่อน",
        PHARMACY_PRESCRIPTION_REQUIRED: "สินค้านี้ต้องมีใบสั่งและผ่านการตรวจโดยเภสัชกร",
        PHARMACY_ONLINE_SALE_PROHIBITED: "สินค้านี้ไม่อนุญาตให้สร้างออร์เดอร์ออนไลน์",
        PHARMACY_QUANTITY_LIMIT_EXCEEDED: r.status === "PHARMACY_QUANTITY_LIMIT_EXCEEDED"
          ? `สินค้านี้สั่งได้ไม่เกิน ${r.maxQuantity} ชิ้นต่อครั้ง`
          : "จำนวนเกินข้อกำหนด",
      };
      return { status: r.status, orderId: null, total: null, message: messages[r.status] ?? "สร้างออร์เดอร์ไม่สำเร็จ" };
    },
  },

  // field resolver: ดึงรายการสินค้าในออร์เดอร์
  BmsOrder: {
    async originKind(parent: { id: string; originKind?: OrderOriginKind }, _args: unknown, ctx: any) {
      if (parent.originKind) return parent.originKind;
      await requirePermission(ctx, "order.view");
      const tenantId = getTenantId(ctx);
      await assertOrderBranchAccess(ctx, tenantId, parent.id);
      return kioskTenantRead(tenantId, async (client) => {
        const available = await client.query<{ present: boolean }>(
          "SELECT to_regprocedure('public.bms_order_origin_kind(uuid,uuid)') IS NOT NULL AS present"
        );
        if (!available.rows[0]?.present) return "UNKNOWN";
        const result = await client.query<{ kind: OrderOriginKind }>(
          "SELECT bms_order_origin_kind($1::uuid, $2::uuid) AS kind", [tenantId, parent.id]
        );
        return result.rows[0]?.kind ?? "UNKNOWN";
      });
    },
    async kioskRequestCodes(parent: { id: string; __listKioskRequestCodes?: string[] }, _args: unknown, ctx: any) {
      if (parent.__listKioskRequestCodes) return parent.__listKioskRequestCodes;
      await requirePermission(ctx, "order.view");
      const tenantId = getTenantId(ctx);
      await assertOrderBranchAccess(ctx, tenantId, parent.id);
      return (await loadOrderKioskRequestCodes(tenantId, [parent.id])).get(parent.id) ?? [];
    },
    async items(parent: { id: string; __listItems?: unknown[] }, _args: unknown, ctx: any) {
      if (parent.__listItems) return parent.__listItems;
      const res = await query(
        `SELECT product_sku, product_name, size, qty, unit_price, line_amount
           FROM bms_order_items WHERE tenant_id = $2 AND order_id = $1
          ORDER BY id`,
        [parent.id, getTenantId(ctx)]
      );
      return res.rows;
    },
    // External fulfillment platforms keep delivery/rider authority on their side.
    async hasShippingAddress(parent: { channel: string; customer_id: string | null; fulfillment_type?: string | null;
      retail_fulfillment_type?: string | null; quote_site_address?: string | null;
      __listHasShippingAddress?: boolean }, _args: unknown, ctx: any) {
      if (typeof parent.__listHasShippingAddress === "boolean") return parent.__listHasShippingAddress;
      if (parent.fulfillment_type === "PICKUP" || parent.retail_fulfillment_type === "PICKUP"
        || Boolean(parent.quote_site_address)) return true;
      if (MARKETPLACE_CHANNELS.has(parent.channel)) return true;
      if (!parent.customer_id) return false;
      const res = await query(
        `SELECT 1 FROM bms_customer_addresses
          WHERE tenant_id = $1 AND customer_id = $2 AND address_type = 'shipping' LIMIT 1`,
        [getTenantId(ctx), parent.customer_id]
      );
      return (res.rowCount ?? 0) > 0;
    },
    // ส่วนลดแยกที่มา (7.96) — บิลก่อน 7.96 และบิลที่ไม่มีส่วนลดจะได้ [] ปกติ
    async discountLines(parent: { id: string; __listDiscountLines?: unknown[] }, _args: unknown, ctx: any) {
      if (parent.__listDiscountLines) return parent.__listDiscountLines;
      return listOrderDiscounts(getTenantId(ctx), parent.id);
    },
    // normalize ให้ตรง schema (String! สำหรับ timestamps, Float สำหรับ numeric)
    total_amount: (p: any) => Number(p.total_amount),
    discount_amount: (p: any) => Number(p.discount_amount ?? 0),
    shipping_fee: (p: any) => Number(p.shipping_fee ?? 0),
    amount_due: (p: any) => Number(p.amount_due ?? (Number(p.total_amount ?? 0) + Number(p.shipping_fee ?? 0))),
    deposit_paid: (p: any) => Number(p.deposit_paid ?? 0),
    deposit_balance_due: (p: any) => Number(p.deposit_balance_due ?? 0),
    deposit_status: (p: any) => p.deposit_status ?? null,
    coupon_code: (p: any) => p.coupon_code ?? null,
    preferred_carrier: (p: any) => p.preferred_carrier ?? null,
    fulfillmentType: (p: any) => p.retail_fulfillment_type ?? p.fulfillment_type ?? null,
    retailFulfillmentType: (p: any) => p.retail_fulfillment_type ?? null,
    quoteSiteAddress: (p: any) => p.quote_site_address ?? null,
    promisedAt: (p: any) => p.promised_at instanceof Date ? p.promised_at.toISOString() : p.promised_at ?? null,
    retailPickupReadyAt: (p: any) => p.retail_pickup_ready_at instanceof Date ? p.retail_pickup_ready_at.toISOString() : p.retail_pickup_ready_at ?? null,
    retailPickupHandoverAt: (p: any) => p.retail_pickup_handover_at instanceof Date ? p.retail_pickup_handover_at.toISOString() : p.retail_pickup_handover_at ?? null,
    pendingRefundCount: (p: any) => Number(p.pending_refund_count ?? 0),
    pendingRefundAmount: (p: any) => Number(p.pending_refund_amount ?? 0),
    pendingRefundSince: (p: any) => p.pending_refund_since instanceof Date ? p.pending_refund_since.toISOString() : p.pending_refund_since ?? null,
    locationId: (p: any) => p.location_id ?? null,
    locationName: (p: any) => p.location_name ?? null,
    branchCode: (p: any) => p.branch_code ?? null,
    posDeviceName: (p: any) => p.pos_device_name ?? null,
    registeredPosNo: (p: any) => p.registered_pos_no == null ? null : String(p.registered_pos_no),
    posShiftId: (p: any) => p.pos_shift_id ?? null,
    created_at: (p: any) =>
      p.created_at instanceof Date ? p.created_at.toISOString() : String(p.created_at),
    updated_at: (p: any) =>
      p.updated_at instanceof Date ? p.updated_at.toISOString() : String(p.updated_at),
  },

  BmsOrderItem: {
    unit_price: (p: any) => Number(p.unit_price),
    line_amount: (p: any) => Number(p.line_amount),
  },
};
