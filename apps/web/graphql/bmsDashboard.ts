// GraphQL resolver — BMS dashboard + RBAC management (admin)
import { GraphQLError } from "graphql/error";
import { requireAuth } from "@/lib/auth";
import { getDashboard, getInventoryActionCenter, getOperationalAlerts } from "@/lib/bms/dashboard";
import { getInventoryAnomalies } from "@/lib/bms/inventoryAnomalies";
import { getInventoryForecastAccuracy } from "@/lib/bms/inventoryIntelligence";
import { allowedLocationIdsForUser, listLocationsForUser, userCanAccessLocation, userHasLocationScope } from "@/lib/bms/locations";
import { getAiFailureSummary } from "@/lib/bms/aiUsage";
import { getTenantId } from "@/lib/bms/tenant";
import {
  requirePermission,
  loadPermissions,
  myPermissions,
  requireBusinessModules,
  hasBusinessModules,
  BMS_PERMISSIONS,
  listRolesWithPermissions,
  setRolePermissions,
} from "@/lib/bms/permissions";
import { audit, listAudit } from "@/lib/bms/audit";
import { listAuditTimeline, type AuditTimelineFilter } from "@/lib/bms/auditTimeline";
import { requirePlatformAdmin } from "@/lib/bms/platform";
import { getActionMetrics, getActionSourceType, listActions, listActionSourceWorkQueue, recordDemandEvent, refreshActions, transitionAction, upsertInventoryPolicy } from "@/lib/bms/actionCenter";

// จัดการ RBAC ได้เฉพาะ Administrator (super)
function requireSuper(ctx: any) {
  const auth = requireAuth(ctx);
  if (auth.scope !== "admin" || ctx?.admin?.role !== "Administrator") {
    throw new GraphQLError("เฉพาะ Administrator เท่านั้นที่จัดการสิทธิ์ได้", {
      extensions: { code: "FORBIDDEN", http: { status: 403 } },
    });
  }
}

/** Aggregate Action Center and operational/AI health summaries lack safe branch attribution. */
async function requireWholeShopDashboard(ctx: any): Promise<string> {
  const tenantId = getTenantId(ctx);
  const actor = String(requireAuth(ctx).author_id);
  if ((await allowedLocationIdsForUser(tenantId, actor)) !== null) {
    throw new GraphQLError("ข้อมูลส่วนนี้เป็นยอดรวมทั้งร้านและยังแยกตามสิทธิ์สาขาไม่ได้", {
      extensions: { code: "FORBIDDEN", http: { status: 403 } },
    });
  }
  return tenantId;
}

export const bmsDashboardResolvers = {
  Query: {
    async bmsDashboard(_p: unknown, _a: unknown, ctx: any) {
      await requirePermission(ctx, "report.view");
      const tenantId = getTenantId(ctx);
      const actor = String(requireAuth(ctx).author_id);
      const allowedLocationIds = await allowedLocationIdsForUser(tenantId, actor);
      return getDashboard(tenantId, allowedLocationIds);
    },
    async bmsOperationalAlerts(_p: unknown, _a: unknown, ctx: any) {
      await requirePermission(ctx, "report.view");
      const tenantId = await requireWholeShopDashboard(ctx);
      return getOperationalAlerts(tenantId);
    },
    async bmsInventoryActionCenter(
      _p: unknown,
      args: { windowDays?: number; coverageDays?: number; limit?: number; offset?: number; locationId?: string | null; sku?: string | null; size?: string | null },
      ctx: any
    ) {
      await requirePermission(ctx, "report.view");
      await requireBusinessModules(ctx, ["INSIGHTS"], "report.view");
      const tenantId = getTenantId(ctx);
      const actor = String(requireAuth(ctx).author_id);
      const locationScoped = await userHasLocationScope(tenantId, actor);
      const allowedLocationIds = (await listLocationsForUser(tenantId, actor)).map((location) => location.id);
      return getInventoryActionCenter(
        tenantId,
        args.windowDays ?? 30,
        args.coverageDays ?? 30,
        args.limit ?? 5,
        { locationId:args.locationId,sku:args.sku,size:args.size,offset:args.offset ?? 0,allowedLocationIds,
          includeUnallocated:!locationScoped }
      );
    },
    async bmsInventoryIntelligenceLocations(_p: unknown, _a: unknown, ctx: any) {
      await requirePermission(ctx, "report.view");
      return listLocationsForUser(getTenantId(ctx), String(requireAuth(ctx).author_id));
    },
    async bmsInventoryAnomalies(_p: unknown, args: { locationId?: string | null; limit?: number }, ctx: any) {
      await requirePermission(ctx, "report.view");
      await requireBusinessModules(ctx, ["INSIGHTS"], "report.view");
      const tenantId = getTenantId(ctx);
      const actor = String(requireAuth(ctx).author_id);
      const locationScoped = await userHasLocationScope(tenantId, actor);
      const allowedLocationIds = (await listLocationsForUser(tenantId, actor)).map((location) => location.id);
      return getInventoryAnomalies({ tenantId, locationId:args.locationId, limit:args.limit, allowedLocationIds,
        includeTenantWide:!locationScoped });
    },
    async bmsInventoryForecastAccuracy(_p: unknown, args: { locationId?: string | null; days?: number }, ctx: any) {
      await requirePermission(ctx, "report.view");
      await requireBusinessModules(ctx, ["INSIGHTS"], "report.view");
      const tenantId = getTenantId(ctx);
      const actor = String(requireAuth(ctx).author_id);
      const allowedLocationIds = (await listLocationsForUser(tenantId, actor)).map((location) => location.id);
      return getInventoryForecastAccuracy({tenantId,locationId:args.locationId,days:args.days,allowedLocationIds});
    },
    async bmsAiFailureSummary(_p: unknown, args: { days?: number }, ctx: any) {
      await requirePermission(ctx, "report.view");
      const tenantId = await requireWholeShopDashboard(ctx);
      return getAiFailureSummary(tenantId, args.days ?? 7);
    },
    async bmsActions(_p: unknown, args: { limit?: number; group?: string; offset?: number }, ctx: any) {
      await requirePermission(ctx, "report.view");
      await requireBusinessModules(ctx, ["INSIGHTS", "POS", "ORDERS", "PRODUCTION", "PROCUREMENT"], "report.view");
      const tenantId = await requireWholeShopDashboard(ctx);
      if (!["ALL", "NEW", "ACCEPTED", "HISTORY"].includes(args.group ?? "ALL") || (args.offset ?? 0) < 0) {
        throw new GraphQLError("invalid action filter", { extensions: { code: "BAD_USER_INPUT" } });
      }
      const perms = await loadPermissions(ctx);
      const hasCommerce = await hasBusinessModules(ctx, ["POS", "ORDERS"]);
      const allowedSources = [
        ...(hasCommerce && perms.has("payment.view") ? ["PAYMENT_SLIP"] : []),
        ...(hasCommerce && perms.has("order.view") ? ["PACKING_ORDER"] : []),
      ];
      return listActions(tenantId, args.limit ?? 50, args.group ?? "ALL", args.offset ?? 0, allowedSources);
    },
    async bmsActionSourceWorkQueue(_p: unknown, args: {
      group?: string; locationId?: string | null; ownerId?: string | null;
      dueBefore?: string | null; limit?: number; offset?: number;
    }, ctx: any) {
      await requirePermission(ctx, "report.view");
      await requireBusinessModules(ctx, ["INSIGHTS", "POS", "ORDERS", "PRODUCTION", "PROCUREMENT"], "report.view");
      const tenantId = getTenantId(ctx);
      const actor = String(requireAuth(ctx).author_id);
      const allowedLocationIds = await allowedLocationIdsForUser(tenantId, actor);
      const perms = await loadPermissions(ctx);
      const hasCommerce = await hasBusinessModules(ctx, ["POS", "ORDERS"]);
      const allowedSourceTypes = [
        ...(hasCommerce && perms.has("payment.view") ? ["PAYMENT_SLIP"] : []),
        ...(hasCommerce && perms.has("order.view") ? ["PACKING_ORDER"] : []),
      ];
      const [page, locations] = await Promise.all([
        listActionSourceWorkQueue({ tenantId, allowedLocationIds, allowedSourceTypes, ...args }),
        listLocationsForUser(tenantId, actor),
      ]);
      return { ...page, locations };
    },
    async bmsActionMetrics(_p: unknown, args: { days?: number }, ctx: any) {
      await requirePermission(ctx, "report.view");
      await requireBusinessModules(ctx, ["INSIGHTS", "POS", "ORDERS", "PRODUCTION", "PROCUREMENT"], "report.view");
      const tenantId = await requireWholeShopDashboard(ctx);
      return getActionMetrics(tenantId, args.days ?? 30);
    },
    // สิทธิ์ของ admin ปัจจุบัน (สำหรับ UI ซ่อน/แสดงปุ่ม)
    async myBmsPermissions(_p: unknown, _a: unknown, ctx: any) {
      return myPermissions(ctx);
    },
    bmsPermissionCatalog() {
      return [...BMS_PERMISSIONS];
    },
    async bmsRolePermissions(_p: unknown, _a: unknown, ctx: any) {
      requireSuper(ctx);
      return listRolesWithPermissions(getTenantId(ctx));
    },
    async bmsAuditLog(_p: unknown, args: { limit?: number }, ctx: any) {
      requireSuper(ctx);
      return listAudit(getTenantId(ctx), args.limit ?? 100);
    },
    async bmsAuditTimeline(_p: unknown, args: { filter?: AuditTimelineFilter; platformGlobal?: boolean }, ctx: any) {
      if (args.platformGlobal === true) await requirePlatformAdmin(ctx);
      else if (ctx?.admin?.role === "Administrator") requireSuper(ctx);
      else await requirePlatformAdmin(ctx);
      const tenantId = args.platformGlobal === true ? null : ctx?.admin?.tenant_id ?? null;
      if (!tenantId) await requirePlatformAdmin(ctx);
      const page = await listAuditTimeline(tenantId, args.filter ?? {});
      return {
        ...page,
        nodes: page.nodes.map((row) => ({ ...row, actorUserId: row.actor_user_id })),
      };
    },
  },
  Mutation: {
    async bmsRefreshActions(_p: unknown, _a: unknown, ctx: any) {
      await requirePermission(ctx, "action.manage");
      await requireBusinessModules(ctx, ["INSIGHTS", "POS", "ORDERS", "PRODUCTION", "PROCUREMENT"], "action.manage");
      const tenantId = await requireWholeShopDashboard(ctx);
      return refreshActions(tenantId);
    },
    async bmsTransitionAction(_p: unknown, args: any, ctx: any) {
      await requirePermission(ctx, "action.manage");
      const tenantId = await requireWholeShopDashboard(ctx);
      const actor = String(requireAuth(ctx).author_id);
      const sourceType = await getActionSourceType(tenantId, args.id);
      if (sourceType === "PAYMENT_SLIP") await requirePermission(ctx, "payment.view");
      if (sourceType === "PACKING_ORDER") await requirePermission(ctx, "order.view");
      try {
        return await transitionAction(tenantId, args.id, actor, args.status, args.reason, args.ownerId, args.measuredOutcome);
      } catch (err: any) {
        throw new GraphQLError(err?.message || "failed", { extensions: { code: "BAD_USER_INPUT" } });
      }
    },
    async bmsTransitionActionSource(_p: unknown, args: any, ctx: any) {
      await requirePermission(ctx, "action.manage");
      if (!["ACCEPTED", "COMPLETED"].includes(args.status))
        throw new GraphQLError("invalid source action transition", { extensions: { code: "BAD_USER_INPUT" } });
      const tenantId = getTenantId(ctx);
      const actor = String(requireAuth(ctx).author_id);
      const allowedLocationIds = await allowedLocationIdsForUser(tenantId, actor);
      const sourceType = await getActionSourceType(tenantId, args.id);
      if (sourceType === "PAYMENT_SLIP") await requirePermission(ctx, "payment.view");
      else if (sourceType === "PACKING_ORDER") await requirePermission(ctx, "order.view");
      else throw new GraphQLError("source action not found", { extensions: { code: "BAD_USER_INPUT" } });
      try {
        return await transitionAction(tenantId, args.id, actor, args.status, null,
          null, null, { allowedLocationIds });
      } catch (err: any) {
        throw new GraphQLError(err?.message || "failed", { extensions: { code: "BAD_USER_INPUT" } });
      }
    },
    async bmsRecordInventoryDemand(_p: unknown, args: any, ctx: any) {
      await requirePermission(ctx, "action.manage");
      await requireBusinessModules(ctx, ["INSIGHTS"], "action.manage");
      const actor = String(requireAuth(ctx).author_id);
      const tenantId = getTenantId(ctx);
      if (!(await userCanAccessLocation(tenantId, actor, args.input?.locationId))) {
        throw new GraphQLError("ไม่มีสิทธิ์สาขานี้", { extensions:{code:"FORBIDDEN"} });
      }
      try { return await recordDemandEvent(tenantId, actor, args.input); }
      catch (err: any) { throw new GraphQLError(err?.message || "failed", { extensions: { code: "BAD_USER_INPUT" } }); }
    },
    async bmsUpsertInventoryPolicy(_p: unknown, args: any, ctx: any) {
      await requirePermission(ctx, "action.manage");
      await requireBusinessModules(ctx, ["INSIGHTS"], "action.manage");
      const actor = String(requireAuth(ctx).author_id);
      const tenantId = getTenantId(ctx);
      if (!(await userCanAccessLocation(tenantId, actor, args.input?.locationId))) {
        throw new GraphQLError("ไม่มีสิทธิ์สาขานี้", { extensions:{code:"FORBIDDEN"} });
      }
      try { return await upsertInventoryPolicy(tenantId, actor, args.input); }
      catch (err: any) { throw new GraphQLError(err?.message || "failed", { extensions: { code: "BAD_USER_INPUT" } }); }
    },
    async bmsSetRolePermissions(
      _p: unknown,
      args: { roleId: string; permissions: string[]; confirmed: boolean },
      ctx: any
    ) {
      requireSuper(ctx);
      if (args.confirmed !== true) {
        throw new GraphQLError("ต้องยืนยันการเปลี่ยนสิทธิ์", { extensions: { code: "BAD_USER_INPUT" } });
      }
      try {
        return await setRolePermissions(getTenantId(ctx), args.roleId, args.permissions,
          String(requireAuth(ctx).author_id));
      } catch (err: any) {
        throw err instanceof GraphQLError
          ? err
          : new GraphQLError(err?.message || "failed", { extensions: { code: "BAD_USER_INPUT" } });
      }
    },
  },

  // couponSummary มาจาก getDashboard() เสมอ แต่โชว์ได้เฉพาะ role ที่มี coupon.view (เช่น Sales มี
  // report.view แต่ไม่มี coupon.view — margin-sensitive เหมือนหน้า /admin/coupons เอง) mask เป็น
  // null ที่นี่แทนที่จะ throw กัน bmsDashboard ทั้ง query พังสำหรับ role ที่ไม่ควรเห็นแค่ field เดียว
  BmsDashboard: {
    async revenueTotal(parent: any, _a: unknown, ctx: any) {
      return await hasBusinessModules(ctx, ["POS", "ORDERS"]) ? parent.revenueTotal : 0;
    },
    async revenueToday(parent: any, _a: unknown, ctx: any) {
      return await hasBusinessModules(ctx, ["POS", "ORDERS"]) ? parent.revenueToday : 0;
    },
    async orderCount(parent: any, _a: unknown, ctx: any) {
      return await hasBusinessModules(ctx, ["POS", "ORDERS"]) ? parent.orderCount : 0;
    },
    async ordersByStatus(parent: any, _a: unknown, ctx: any) {
      return await hasBusinessModules(ctx, ["POS", "ORDERS"]) ? parent.ordersByStatus : [];
    },
    async topProducts(parent: any, _a: unknown, ctx: any) {
      return await hasBusinessModules(ctx, ["POS", "ORDERS"]) ? parent.topProducts : [];
    },
    async salesDaily(parent: any, _a: unknown, ctx: any) {
      return await hasBusinessModules(ctx, ["POS", "ORDERS"]) ? parent.salesDaily : [];
    },
    async customerCount(parent: any, _a: unknown, ctx: any) {
      return await hasBusinessModules(ctx, ["CRM"]) ? parent.customerCount : 0;
    },
    async topCustomers(parent: any, _a: unknown, ctx: any) {
      return await hasBusinessModules(ctx, ["CRM"]) ? parent.topCustomers : [];
    },
    async couponSummary(parent: any, _a: unknown, ctx: any) {
      const perms = await loadPermissions(ctx);
      return perms.has("coupon.view") && await hasBusinessModules(ctx, ["CRM"])
        ? parent.couponSummary : null;
    },
  },
  BmsOperationalAlerts: {
    async packingOverdueCount(parent: any, _a: unknown, ctx: any) {
      return await hasBusinessModules(ctx, ["POS", "ORDERS"]) ? parent.packingOverdueCount : 0;
    },
    async slipPendingCount(parent: any, _a: unknown, ctx: any) {
      return await hasBusinessModules(ctx, ["POS", "ORDERS"]) ? parent.slipPendingCount : 0;
    },
    async reservationExpiringCount(parent: any, _a: unknown, ctx: any) {
      return await hasBusinessModules(ctx, ["POS", "ORDERS"]) ? parent.reservationExpiringCount : 0;
    },
    async chatWaitingCount(parent: any, _a: unknown, ctx: any) {
      return await hasBusinessModules(ctx, ["CRM"]) ? parent.chatWaitingCount : 0;
    },
  },

  // pg คืน created_at เป็น Date object — ต้องแปลงเป็น ISO string เอง (ไม่งั้น
  // GraphQLString.serialize เรียก .valueOf() ได้ epoch number ผิดรูปแบบ → frontend
  // new Date(...) ได้ Invalid Date, pattern เดียวกับ bmsInbox.ts/bmsOrders.ts)
  BmsAuditEntry: {
    created_at: (p: any) => (p.created_at instanceof Date ? p.created_at.toISOString() : String(p.created_at)),
  },
};
