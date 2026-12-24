// Thin GraphQL adapter for Buffet Costing (10.178). Business rejections come back in `status`;
// permission failures are GraphQL FORBIDDEN errors.
import { requireAuth } from "@/lib/auth";
import { loadPermissions, requirePermission, type BmsPermission } from "@/lib/bms/permissions";
import { getTenantId } from "@/lib/bms/tenant";
import {
  buffetPackageHistory, buffetWorkspace, createBuffetHeadProduct, previewBuffetPlan, previewBuffetPrice, publishBuffetPrice,
  saveBuffetPackage, saveBuffetPlan, setBuffetPackageStatus,
} from "@/lib/bms/buffetPackages";
import {
  buffetReport, buffetStockOptions, getBuffetRun, issueBuffetStock, linkBuffetMovement, listBuffetRuns, moveBuffetRun, openBuffetRun,
  recordBuffetEntry, returnBuffetStock, voidBuffetEntry, wasteBuffetStock,
} from "@/lib/bms/buffetRuns";

const actor = (ctx: any) => String(requireAuth(ctx).author_id);
const shaped = async (promise: Promise<{ status: string; field?: string } & Record<string, unknown>>) => {
  const { status, field, ...data } = await promise;
  return { status, field: status === "OK" ? null : field ?? null, data: status === "OK" ? data : null };
};
/** Kitchen staff hold buffet.record only; they may open rounds and see quantities, never money. */
const requireViewOrRecord = async (ctx: any) => {
  await requirePermission(ctx, (await loadPermissions(ctx)).has("buffet.view") ? "buffet.view" : "buffet.record");
};
const command = (perms: BmsPermission[], run: (tenantId: string, actorId: string, input: any) => Promise<any>) =>
  async (_parent: unknown, args: { input: any }, ctx: any) => {
    for (const perm of perms) await requirePermission(ctx, perm);
    return shaped(run(getTenantId(ctx), actor(ctx), args.input ?? {}));
  };

export const bmsBuffetResolvers = {
  Query: {
    async bmsBuffetWorkspace(_p: unknown, args: { locationId?: string | null }, ctx: any) {
      await requireViewOrRecord(ctx);
      return shaped(buffetWorkspace(getTenantId(ctx), actor(ctx), { locationId: args.locationId, canSeeCost: (await loadPermissions(ctx)).has("buffet.view") }));
    },
    async bmsBuffetPackageHistory(_p: unknown, args: { packageId: string }, ctx: any) {
      await requirePermission(ctx, "buffet.view");
      return shaped(buffetPackageHistory(getTenantId(ctx), args.packageId));
    },
    async bmsBuffetPlanPreview(_p: unknown, args: { input: any; locationId?: string | null }, ctx: any) {
      await requirePermission(ctx, "buffet.view");
      return shaped(previewBuffetPlan(getTenantId(ctx), actor(ctx), args));
    },
    async bmsBuffetPricePreview(_p: unknown, args: { input: any }, ctx: any) {
      await requirePermission(ctx, "buffet.manage");
      await requirePermission(ctx, "product.edit");
      return shaped(previewBuffetPrice(getTenantId(ctx), actor(ctx), args.input ?? {}));
    },
    async bmsBuffetRuns(_p: unknown, args: { filter: any }, ctx: any) {
      await requireViewOrRecord(ctx);
      return shaped(listBuffetRuns(getTenantId(ctx), actor(ctx), args.filter ?? {}));
    },
    async bmsBuffetRun(_p: unknown, args: { runId: string }, ctx: any) {
      await requireViewOrRecord(ctx);
      const perms = await loadPermissions(ctx);
      return shaped(getBuffetRun(getTenantId(ctx), actor(ctx), args.runId, { seeCost: perms.has("buffet.view"), seeSales: perms.has("report.view") }));
    },
    async bmsBuffetStockOptions(_p: unknown, args: { runId: string; search?: string | null }, ctx: any) {
      await requirePermission(ctx, "buffet.record");
      return shaped(buffetStockOptions(getTenantId(ctx), actor(ctx), args));
    },
    async bmsBuffetReport(_p: unknown, args: { filter: any }, ctx: any) {
      await requirePermission(ctx, "buffet.view");
      await requirePermission(ctx, "report.view");
      return shaped(buffetReport(getTenantId(ctx), actor(ctx), args.filter ?? {}));
    },
  },
  Mutation: {
    bmsSaveBuffetPackage: command(["buffet.manage"], saveBuffetPackage),
    bmsSetBuffetPackageStatus: command(["buffet.manage"], setBuffetPackageStatus),
    // Creating the head SKU publishes a product, so it needs the product permissions as well.
    bmsCreateBuffetHeadProduct: command(["buffet.manage", "product.edit", "product.delete"], createBuffetHeadProduct),
    bmsSaveBuffetPlan: command(["buffet.view", "buffet.manage"], saveBuffetPlan),
    bmsPublishBuffetPrice: command(["buffet.manage", "product.edit"], publishBuffetPrice),
    bmsOpenBuffetRun: command(["buffet.manage"], openBuffetRun),
    bmsMoveBuffetRun: command(["buffet.manage"], moveBuffetRun),
    bmsIssueBuffetStock: command(["buffet.record", "stock.adjust"], issueBuffetStock),
    bmsReturnBuffetStock: command(["buffet.record", "stock.adjust"], returnBuffetStock),
    bmsWasteBuffetStock: command(["buffet.record", "stock.adjust"], wasteBuffetStock),
    bmsLinkBuffetMovement: command(["buffet.record", "stock.adjust"], linkBuffetMovement),
    bmsRecordBuffetEntry: command(["buffet.record"], recordBuffetEntry),
    bmsVoidBuffetEntry: command(["buffet.record"], voidBuffetEntry),
  },
};
