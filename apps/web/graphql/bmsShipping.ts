// =============================================================
// GraphQL resolvers — BMS Shipping (admin panel)
// -------------------------------------------------------------
// สร้าง shipment (ship จริง) / แก้ tracking / เปลี่ยนสถานะ / label
// ใช้ service เดียวกับ REST (lib/bms/shipping) — ตรรกะไม่ซ้ำ
// permission enforce ทุก field + audit ทุก mutation ที่สำเร็จ
//   • createShipment: order PACKING → SHIPPED + ตัดสต็อก (atomic ใน service)
//   • setShipmentStatus DELIVERED → order → COMPLETED
// =============================================================

import {
  createShipment,
  updateTracking,
  setShipmentStatus,
  cancelShipment,
  getShipment,
  listShipments,
  listShipmentTrackingEvents,
  normalizeCarrierLabelUrl,
  getShipmentLabel,
  bookShipmentLive,
  syncShipmentLive,
  type Carrier,
  type ShipmentStatus,
} from "@/lib/bms/shipping";
import { requirePermission } from "@/lib/bms/permissions";
import { getTenantId } from "@/lib/bms/tenant";
import { allowedBranches, assertBranchAccess, canAccessBranch } from "./branchGuard";
import { audit } from "@/lib/bms/audit";
import { listShippingZoneOverrides, setShippingZoneOverride } from "@/lib/bms/shippingMaster";
import type { ShippingZone } from "@/lib/bms/shippingZones";

const toISO = (d: any) => (d instanceof Date ? d.toISOString() : d == null ? null : String(d));
const actorOf = (ctx: any) => ctx?.admin?.email || ctx?.admin?.id || "admin";

export const bmsShippingResolvers = {
  Query: {
    async bmsShipments(
      _p: unknown,
      args: { search?: string; orderId?: string; status?: string; limit?: number; offset?: number },
      ctx: any
    ) {
      await requirePermission(ctx, "shipping.view");
      return listShipments(getTenantId(ctx), {
        search: args.search ?? null,
        orderId: args.orderId ?? null,
        status: args.status ?? null,
        limit: args.limit ?? 50,
        offset: args.offset ?? 0,
        allowedLocationIds: await allowedBranches(ctx),
      });
    },

    async bmsShipment(_p: unknown, args: { id: string }, ctx: any) {
      await requirePermission(ctx, "shipping.view");
      if (!(await canAccessBranch(ctx, { shipmentId: args.id }))) return null;
      return getShipment(getTenantId(ctx), args.id);
    },

    async bmsShipmentLabel(_p: unknown, args: { id: string }, ctx: any) {
      await requirePermission(ctx, "shipping.view");
      if (!(await canAccessBranch(ctx, { shipmentId: args.id }))) return null;
      return getShipmentLabel(getTenantId(ctx), args.id);
    },

    async bmsShipmentTrackingEvents(_p: unknown, args: { shipmentId: string; limit?: number }, ctx: any) {
      await requirePermission(ctx, "shipping.view");
      if (!(await canAccessBranch(ctx, { shipmentId: args.shipmentId }))) return [];
      return listShipmentTrackingEvents(getTenantId(ctx), args.shipmentId, args.limit ?? 100);
    },
    async bmsShippingZones(_p: unknown, _args: unknown, ctx: any) {
      await requirePermission(ctx, "shipping.view");
      return listShippingZoneOverrides(getTenantId(ctx));
    },
  },

  Mutation: {
    async bmsCreateShipment(
      _p: unknown,
      args: { orderId: string; carrier: Carrier; trackingNo?: string; note?: string },
      ctx: any
    ) {
      await requirePermission(ctx, "shipping.create");
      await assertBranchAccess(ctx, { orderId: args.orderId });
      const res = await createShipment({
        tenantId: getTenantId(ctx),
        orderId: args.orderId,
        carrier: args.carrier,
        trackingNo: args.trackingNo ?? null,
        note: args.note ?? null,
        actor: actorOf(ctx),
      });
      if (res.status === "CREATED") {
        if (res.replayed) {
          return {
            status: "CREATED", shipmentId: res.shipmentId,
            carrierIntegration: res.carrierIntegration,
            carrierBookingStatus: res.carrierBookingStatus,
            message: "มีการจัดส่งนี้อยู่แล้ว · ไม่สร้างพัสดุหรือตัดสต็อกซ้ำ",
          };
        }
        const bookingMessages: Record<string, string> = {
          UNCONFIGURED: "ยังไม่ได้ตั้งค่า carrier credentials; สร้าง shipment ใน BMS แล้วและกด Book carrier เพื่อลองใหม่ได้",
          NOT_IMPLEMENTED: "carrier live adapter ยังไม่พร้อม; สร้าง shipment ใน BMS แล้วโดยยังไม่ได้จองกับขนส่ง",
          CARRIER_ERROR: "carrier booking ล้มเหลว; สร้าง shipment ใน BMS แล้วและกด Book carrier เพื่อลองใหม่ได้",
          IN_PROGRESS: "carrier booking กำลังดำเนินการ",
        };
        const bookingWarning = bookingMessages[res.carrierBookingStatus]
          ?? (res.carrierWarning ? `carrier booking: ${res.carrierWarning}` : "");
        return {
          status: "CREATED",
          shipmentId: res.shipmentId,
          carrierIntegration: res.carrierIntegration,
          carrierBookingStatus: res.carrierBookingStatus,
          message:
            (res.orderShipped ? "สร้างการจัดส่ง · ออร์เดอร์เป็น SHIPPED (ตัดสต็อกแล้ว)" : "แนบการจัดส่งกับออร์เดอร์แล้ว") +
            (res.carrierIntegration === "manual" ? "" : ` · carrier ${res.carrierIntegration}`) +
            (bookingWarning ? ` · ${bookingWarning}` : ""),
        };
      }
      const msg: Record<string, string> = {
        ORDER_NOT_FOUND: "ไม่พบออร์เดอร์",
        BAD_CARRIER: "ขนส่งไม่ถูกต้อง",
        PICKUP_ORDER: "ออร์เดอร์รับเองต้องยืนยันส่งมอบจากหน้าออร์เดอร์ ไม่สร้างพัสดุ",
        QUOTE_SITE_DELIVERY_UNSUPPORTED: "ที่อยู่หน้างานจากใบเสนอราคาเป็นข้อความอิสระ ยังจอง carrier ไม่ได้ ให้ตรวจหน้างานและยืนยันการส่งจากหน้าออร์เดอร์",
        SHIPMENT_EXISTS: "ออร์เดอร์นี้มีพัสดุแล้ว ข้อมูลขนส่งไม่ตรงกัน; ตรวจพัสดุเดิมหรือใช้แก้เลขติดตาม",
        MISSING_SHIPPING_ADDRESS: "ลูกค้ายังไม่มีที่อยู่จัดส่งในระบบ",
        INVALID_STATE: "สถานะออร์เดอร์ไม่อนุญาตให้จัดส่ง (ต้องเป็น PACKING/SHIPPED)",
      };
      return { status: res.status, shipmentId: null, message: msg[res.status] ?? "ทำรายการไม่ได้" };
    },

    async bmsUpdateTracking(
      _p: unknown,
      args: { id: string; trackingNo?: string; carrier?: Carrier },
      ctx: any
    ) {
      await requirePermission(ctx, "shipping.update");
      await assertBranchAccess(ctx, { shipmentId: args.id });
      const ok = await updateTracking(
        getTenantId(ctx),
        args.id,
        { trackingNo: args.trackingNo ?? null, carrier: args.carrier ?? null },
        actorOf(ctx)
      );
      return ok;
    },
    async bmsSetShippingZoneOverride(
      _p: unknown,
      args: { provinceCode: string; zone?: ShippingZone | null },
      ctx: any
    ) {
      await requirePermission(ctx, "shipping.update");
      return setShippingZoneOverride({
        tenantId: getTenantId(ctx),
        provinceCode: args.provinceCode,
        zone: args.zone ?? null,
        actorId: String(ctx?.admin?.id || ""),
        actor: actorOf(ctx),
      });
    },

    async bmsSetShipmentStatus(_p: unknown, args: { id: string; status: ShipmentStatus }, ctx: any) {
      await requirePermission(ctx, "shipping.update");
      await assertBranchAccess(ctx, { shipmentId: args.id });
      const ok = await setShipmentStatus(getTenantId(ctx), args.id, args.status, actorOf(ctx));
      return ok;
    },

    async bmsCancelShipment(_p: unknown, args: { id: string }, ctx: any) {
      await requirePermission(ctx, "shipping.update");
      await assertBranchAccess(ctx, { shipmentId: args.id });
      const ok = await cancelShipment(getTenantId(ctx), args.id, actorOf(ctx));
      return ok;
    },

    async bmsSyncShipmentLive(_p: unknown, args: { id: string }, ctx: any) {
      await requirePermission(ctx, "shipping.update");
      await assertBranchAccess(ctx, { shipmentId: args.id });
      const result = await syncShipmentLive(getTenantId(ctx), args.id);
      if (result.status === "SYNCED") {
        await audit(ctx, "shipping.sync_live", args.id, {
          shipmentStatus: result.shipmentStatus,
          source: result.source,
          eventCount: result.eventCount,
        });
      }
      return result;
    },

    async bmsBookShipmentLive(_p: unknown, args: { id: string }, ctx: any) {
      await requirePermission(ctx, "shipping.update");
      await assertBranchAccess(ctx, { shipmentId: args.id });
      const result = await bookShipmentLive(getTenantId(ctx), args.id);
      await audit(ctx, "shipping.book_live", args.id, {
        status: result.status,
        source: "source" in result ? result.source : null,
      });
      return result;
    },
  },

  // field resolvers — normalize snake_case
  BmsShipment: {
    orderId: (p: any) => p.order_id,
    trackingNo: (p: any) => p.tracking_no ?? null,
    carrierName: (p: any) => p.carrier_name || p.carrier,
    trackingUrl: (p: any) => normalizeCarrierLabelUrl(p.tracking_url),
    trackingNoWarning: (p: any) => p.tracking_no_warning ?? null,
    labelUrl: (p: any) => normalizeCarrierLabelUrl(p.label_url),
    externalShipmentId: (p: any) => p.external_shipment_id ?? null,
    carrierLastSyncedAt: (p: any) => toISO(p.carrier_last_synced_at),
    carrierTrackingSource: (p: any) => p.carrier_tracking_source ?? null,
    carrierBookingStatus: (p: any) => p.carrier_booking_status ?? "manual",
    carrierBookingError: (p: any) => p.carrier_booking_error ?? null,
    carrierBookingAttemptedAt: (p: any) => toISO(p.carrier_booking_attempted_at),
    marketplaceManaged: (p: any) => Boolean(p.marketplace_managed),
    createdAt: (p: any) => toISO(p.created_at),
    updatedAt: (p: any) => toISO(p.updated_at),
  },
  BmsShipmentTrackingEvent: {
    carrierStatus: (p: any) => p.carrier_status,
    occurredAt: (p: any) => toISO(p.occurred_at),
  },
};
