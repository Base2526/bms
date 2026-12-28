// =============================================================
// GraphQL resolvers — BMS Purchase Management (admin panel)
// -------------------------------------------------------------
// PO ต่อ supplier: สร้าง / รับของ (บางส่วน-ครบ) / ยกเลิก
// ใช้ service เดียวกับ REST (lib/bms/purchase) — ตรรกะไม่ซ้ำ
// permission enforce ทุก field + audit ทุก mutation ที่สำเร็จ
// =============================================================

import {
  createPurchaseOrder,
  receivePurchaseOrder,
  cancelPurchaseOrder,
  listPurchaseOrders,
  getPurchaseOrder,
  listSuppliers,
  upsertSupplier,
  listSupplierProducts,
  type PoItemInput,
  type ReceiveInput,
} from "@/lib/bms/purchase";
import { requirePermission } from "@/lib/bms/permissions";
import { getTenantId } from "@/lib/bms/tenant";
import { audit } from "@/lib/bms/audit";
import { requireAuth } from "@/lib/auth";
import { listLocationsForUser } from "@/lib/bms/locations";
import { listPoSuggestionCandidates, createPoSuggestionPreview, confirmPoSuggestionPreview } from "@/lib/bms/purchaseSuggestions";
import { GraphQLError } from "graphql/error";

const uuid = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

const toISO = (d: any) => (d instanceof Date ? d.toISOString() : String(d));

export const bmsPurchaseResolvers = {
  Query: {
    async bmsPoSuggestionLocations(_p: unknown, _a: unknown, ctx: any) {
      await requirePermission(ctx, "purchase.view");
      return (await listLocationsForUser(getTenantId(ctx), String(requireAuth(ctx).author_id))).filter(location => location.active);
    },
    async bmsPoSuggestionCandidates(_p: unknown, args: { locationId: string; supplierId: string }, ctx: any) {
      await requirePermission(ctx, "purchase.view");
      if (!uuid(args.locationId) || !uuid(args.supplierId)) throw new GraphQLError("Invalid id", { extensions: { code: "BAD_USER_INPUT" } });
      const auth = requireAuth(ctx);
      return listPoSuggestionCandidates({ tenantId: getTenantId(ctx), actorId: String(auth.author_id), locationId: args.locationId, supplierId: args.supplierId });
    },
    async bmsPurchaseReceivingLocations(_p: unknown, _a: unknown, ctx: any) {
      await requirePermission(ctx, "purchase.receive");
      const auth = requireAuth(ctx);
      return (await listLocationsForUser(getTenantId(ctx), String(auth.author_id)))
        .filter((location) => location.active);
    },
    async bmsPurchaseOrders(
      _p: unknown,
      args: { search?: string; limit?: number; offset?: number },
      ctx: any
    ) {
      await requirePermission(ctx, "purchase.view");
      const limit = Math.min(Math.max(Number(args.limit ?? 50), 1), 200);
      const offset = Math.max(Number(args.offset ?? 0), 0);
      return listPurchaseOrders(getTenantId(ctx), args.search ?? "", limit, offset);
    },

    async bmsPurchaseOrder(_p: unknown, args: { id: string }, ctx: any) {
      await requirePermission(ctx, "purchase.view");
      return getPurchaseOrder(getTenantId(ctx), args.id);
    },

    async bmsSuppliers(_p: unknown, _args: unknown, ctx: any) {
      await requirePermission(ctx, "purchase.view");
      return listSuppliers(getTenantId(ctx));
    },

    async bmsSupplierProducts(
      _p: unknown,
      args: { supplierId: string; search?: string | null; limit?: number | null },
      ctx: any
    ) {
      await requirePermission(ctx, "purchase.view");
      return listSupplierProducts(
        getTenantId(ctx), args.supplierId, args.search ?? "",
        Math.min(Math.max(Number(args.limit ?? 200), 1), 500)
      );
    },
  },

  Mutation: {
    async bmsPreviewPoSuggestion(_p: unknown, args: { locationId: string; supplierId: string; items: Array<{ sku: string; size: string; qty: number; reason?: string | null }> }, ctx: any) {
      await requirePermission(ctx, "purchase.edit");
      if (!uuid(args.locationId) || !uuid(args.supplierId)) throw new GraphQLError("Invalid id", { extensions: { code: "BAD_USER_INPUT" } });
      const auth = requireAuth(ctx);
      return createPoSuggestionPreview({ tenantId: getTenantId(ctx), actorId: String(auth.author_id), locationId: args.locationId, supplierId: args.supplierId, items: args.items });
    },
    async bmsConfirmPoSuggestion(_p: unknown, args: { previewId: string; confirmed: boolean }, ctx: any) {
      await requirePermission(ctx, "purchase.edit");
      if (!uuid(args.previewId)) throw new GraphQLError("Invalid id", { extensions: { code: "BAD_USER_INPUT" } });
      const auth = requireAuth(ctx);
      return confirmPoSuggestionPreview({ tenantId: getTenantId(ctx), actorId: String(auth.author_id), previewId: args.previewId, confirmed: args.confirmed });
    },
    async bmsUpsertSupplier(_p: unknown, args: { input: {
      id?: string | null; name?: string; phone?: string | null; email?: string | null;
      note?: string | null; taxId?: string | null; branchCode?: string | null;
      address?: string | null; entityType?: "INDIVIDUAL" | "JURISTIC" | null;
    } }, ctx: any) {
      await requirePermission(ctx, "purchase.edit");
      const auth = requireAuth(ctx);
      return upsertSupplier(getTenantId(ctx), args.input ?? {}, String(auth.author_id));
    },
    async bmsCreatePurchaseOrder(
      _p: unknown,
      args: {
        supplierId?: string | null;
        supplierName?: string | null;
        note?: string | null;
        requestId?: string | null;
        items: PoItemInput[];
      },
      ctx: any
    ) {
      await requirePermission(ctx, "purchase.edit");
      const auth = requireAuth(ctx);
      const result = await createPurchaseOrder({
        tenantId: getTenantId(ctx),
        supplierId: args.supplierId ?? null,
        supplierName: args.supplierName ?? null,
        note: args.note ?? null,
        requestId: args.requestId ?? null,
        items: Array.isArray(args.items) ? args.items : [],
        audit: { actor:String(ctx?.admin?.email ?? ctx?.admin?.id ?? auth.author_id), meta:{surface:"admin"} },
      });

      if (result.status === "CREATED") {
        return { status: "CREATED", poId: result.poId, message: "สร้างใบสั่งซื้อแล้ว" };
      }
      if (result.status === "NOT_FOUND") {
        return { status: "NOT_FOUND", poId: null, message: `ไม่พบสินค้า ${result.sku}` };
      }
      if (result.status === "SUPPLIER_NOT_FOUND") {
        return { status: result.status, poId: null, message: "ไม่พบผู้ขายที่เลือก" };
      }
      if (result.status === "SUPPLIER_REQUIRED") {
        return { status: result.status, poId: null, message: "ต้องระบุผู้ขายก่อนบันทึก SKU ผู้ขาย" };
      }
      if (result.status === "SUPPLIER_SKU_CONFLICT") {
        return {
          status: result.status,
          poId: null,
          message: `SKU ผู้ขาย ${result.supplierSku} ถูกผูกกับ ${result.sku} / ${result.size} แล้ว`,
        };
      }
      if (result.status === "INVALID_INPUT") {
        return { status: result.status, poId: null, message: "ข้อมูลสินค้าในใบสั่งซื้อไม่ถูกต้อง" };
      }
      if (result.status === "IDEMPOTENCY_CONFLICT") {
        return { status: result.status, poId: null, message: "คีย์รายการซ้ำถูกใช้กับข้อมูลอื่น" };
      }
      return { status: "EMPTY", poId: null, message: "ไม่มีรายการสินค้า" };
    },

    async bmsReceivePurchaseOrder(
      _p: unknown,
      args: { id: string; items: ReceiveInput[]; idempotencyKey?: string; locationId?: string | null },
      ctx: any
    ) {
      await requirePermission(ctx, "purchase.receive");
      const auth = requireAuth(ctx);
      const key = typeof args.idempotencyKey === "string" ? args.idempotencyKey.trim() : "";
      if (key.length < 8 || key.length > 200) {
        return { status: "INVALID_INPUT", poId: args.id, reasonCode: "IDEMPOTENCY_REQUIRED",
          message: "ต้องมีรหัสคำขอรับของที่ใช้ซ้ำได้" };
      }
      if (args.locationId != null && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(args.locationId)) {
        return { status: "INVALID_INPUT", poId: args.id, message: "รหัสสาขาที่รับสินค้าไม่ถูกต้อง" };
      }
      const result = await receivePurchaseOrder(
        getTenantId(ctx),
        args.id,
        Array.isArray(args.items) ? args.items : [],
        `admin:${ctx?.admin?.email ?? ctx?.admin?.id ?? "?"}`,
        auth.author_id,
        {
          locationId: args.locationId ?? null,
          staffIdempotency: { actorUserId: String(auth.author_id), key },
          audit: {
            actor: String(ctx?.admin?.email ?? ctx?.admin?.id ?? auth.author_id),
            action: "purchase.receive",
            meta: { surface: "admin" },
          },
        }
      );

      if (result.status === "RECEIVED" || result.status === "PARTIAL") {
        return {
          status: result.status,
          poId: result.poId,
          message: result.status === "RECEIVED" ? "รับของครบแล้ว" : "รับของบางส่วนแล้ว",
          replayed: result.replayed ?? false,
        };
      }
      const msg: Record<string, string> = {
        PO_NOT_FOUND: "ไม่พบใบสั่งซื้อ",
        LOCATION_NOT_FOUND: "ไม่พบสาขาที่รับสินค้า",
        BRANCH_FORBIDDEN: "ไม่มีสิทธิ์รับสินค้าเข้าสาขานี้",
        INVALID_INPUT: result.status === "INVALID_INPUT" ? result.reason ?? "รายการรับสินค้าไม่ถูกต้อง" : "รายการรับสินค้าไม่ถูกต้อง",
        INVALID_STATE: "สถานะไม่อนุญาตให้รับของ",
        LINE_NOT_FOUND: "ไม่พบรายการสินค้าในใบสั่งซื้อ",
        OVER_RECEIVE: "รับเกินจำนวนที่สั่ง",
        IDEMPOTENCY_CONFLICT: "คีย์รายการซ้ำถูกใช้กับข้อมูลอื่น",
        EMPTY: "ไม่มีรายการรับของ",
      };
      return { status: result.status, poId: args.id, message: msg[result.status] ?? "ทำรายการไม่ได้",
        reasonCode: result.status === "INVALID_INPUT" ? result.reasonCode ?? null : null,
        sku: "sku" in result ? result.sku : null,
        size: "size" in result ? result.size : null };
    },

    async bmsCancelPurchaseOrder(_p: unknown, args: { id: string }, ctx: any) {
      await requirePermission(ctx, "purchase.cancel");
      const auth = requireAuth(ctx);
      const ok = await cancelPurchaseOrder(getTenantId(ctx), args.id, auth.author_id);
      return ok;
    },
  },

  // field resolvers — normalize + lazy-load items
  BmsPurchaseOrder: {
    total: (p: any) => Number(p.total ?? p.total_amount ?? 0),
    qtyOrdered: (p: any) =>
      p.qtyOrdered ?? (p.items ? p.items.reduce((n: number, i: any) => n + i.qtyOrdered, 0) : 0),
    qtyReceived: (p: any) =>
      p.qtyReceived ?? (p.items ? p.items.reduce((n: number, i: any) => n + i.qtyReceived, 0) : 0),
    createdAt: (p: any) => toISO(p.createdAt ?? p.created_at),
    updatedAt: (p: any) => toISO(p.updatedAt ?? p.updated_at),
    async items(p: any, _a: unknown, ctx: any) {
      if (p.items) return p.items;
      return (await getPurchaseOrder(getTenantId(ctx), p.id))?.items ?? [];
    },
  },
};
