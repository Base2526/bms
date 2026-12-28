// =============================================================
// GraphQL resolvers — BMS Reports (admin)
// -------------------------------------------------------------
// report tools แยกส่วน (sales summary ตามช่วงวันที่ / inventory / top sellers)
// ใช้ service เดียวกับที่อื่น (lib/bms/reports) — permission report.view
// =============================================================

import {
  getInventorySummary,
  getManagementReport,
  getSalesSummary,
  getTopSellingProducts,
} from "@/lib/bms/reports";
import { GraphQLError } from "graphql/error";
import { requireAllBusinessModules, requireBusinessModules, requirePermission } from "@/lib/bms/permissions";
import { getTenantId } from "@/lib/bms/tenant";
import { REPORT_SCOPE_MESSAGES, resolveReportLocationScope } from "@/lib/bms/locations";

/** Branch-restricted users read only their own branches (recheck 2026-12-07, K9a). */
export async function scopedLocation(ctx: any, requested: string | null | undefined): Promise<string | null> {
  const userId = ctx?.admin?.id == null ? null : String(ctx.admin.id);
  const scope = await resolveReportLocationScope(getTenantId(ctx), userId, requested);
  if (scope.ok) return scope.locationId;
  throw new GraphQLError(REPORT_SCOPE_MESSAGES[scope.reason], {
    extensions: { code: scope.reason === "OUT_OF_SCOPE" ? "FORBIDDEN" : "BAD_USER_INPUT", reason: scope.reason },
  });
}

export const bmsReportsResolvers = {
  Query: {
    async bmsSalesSummary(_p: unknown, args: { from?: string; to?: string; locationId?: string }, ctx: any) {
      await requirePermission(ctx, "report.view");
      await requireBusinessModules(ctx, ["POS", "ORDERS"], "report.view");
      const locationId = await scopedLocation(ctx, args.locationId);
      return getSalesSummary(getTenantId(ctx), args.from ?? null, args.to ?? null, locationId);
    },

    async bmsInventorySummary(_p: unknown, args: { locationId?: string }, ctx: any) {
      await requirePermission(ctx, "report.view");
      return getInventorySummary(getTenantId(ctx), await scopedLocation(ctx, args.locationId));
    },

    async bmsTopSellingProducts(
      _p: unknown,
      args: { from?: string; to?: string; limit?: number; locationId?: string },
      ctx: any
    ) {
      await requirePermission(ctx, "report.view");
      await requireBusinessModules(ctx, ["POS", "ORDERS"], "report.view");
      const locationId = await scopedLocation(ctx, args.locationId);
      return getTopSellingProducts(
        getTenantId(ctx),
        args.from ?? null,
        args.to ?? null,
        args.limit ?? 10,
        locationId
      );
    },

    async bmsManagementReport(
      _p: unknown,
      args: { from?: string; to?: string; locationId?: string },
      ctx: any
    ) {
      await requirePermission(ctx, "report.view");
      await requireAllBusinessModules(ctx, ["PROCUREMENT", "INSIGHTS", "POS", "ORDERS", "CRM", "PRODUCTION"], "report.view");
      const locationId = await scopedLocation(ctx, args.locationId);
      return getManagementReport(
        getTenantId(ctx),
        args.from ?? null,
        args.to ?? null,
        locationId
      );
    },
  },
};
