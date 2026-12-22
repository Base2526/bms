import { requireAuth } from "@/lib/auth";
import { requirePermission } from "@/lib/bms/permissions";
import { getTenantId } from "@/lib/bms/tenant";
import { listLocationsForUser } from "@/lib/bms/locations";
import { restaurantPlanningBaseline } from "@/lib/bms/restaurantPlanningBaseline";
import { GraphQLError } from "graphql/error";
import { listRestaurantLaunchPlans, listRestaurantLaunchScenarioHistory, previewRestaurantLaunchScenario, saveRestaurantLaunchScenario } from "@/lib/bms/restaurantLaunchPlans";

const actor = (ctx: any) => String(requireAuth(ctx).author_id);

export const bmsRestaurantLaunchPlanResolvers = {
  Query: {
    async bmsRestaurantLaunchPlans(_parent: unknown, args: { locationId?: string | null }, ctx: any) {
      await requirePermission(ctx, "product.view");
      await requirePermission(ctx, "report.view");
      return listRestaurantLaunchPlans(getTenantId(ctx), actor(ctx), args.locationId ?? null);
    },
    async bmsRestaurantLaunchLocations(_parent: unknown, _args: unknown, ctx: any) {
      await requirePermission(ctx, "product.view");
      await requirePermission(ctx, "report.view");
      return listLocationsForUser(getTenantId(ctx), actor(ctx));
    },
    async bmsRestaurantLaunchScenarioHistory(_parent: unknown, args: { scenarioId: string }, ctx: any) {
      await requirePermission(ctx, "product.view");
      await requirePermission(ctx, "report.view");
      return listRestaurantLaunchScenarioHistory(getTenantId(ctx), actor(ctx), args.scenarioId);
    },
    async bmsRestaurantPlanningBaseline(_parent: unknown, args: { fromDate: string; toDate: string }, ctx: any) {
      await requirePermission(ctx, "product.view");
      await requirePermission(ctx, "report.view");
      try { return await restaurantPlanningBaseline(getTenantId(ctx), actor(ctx), args); }
      catch (error) {
        if (error instanceof Error && error.message === "RESTAURANT_BASELINE_INVALID_RANGE")
          throw new GraphQLError("Pick a period of 7 to 366 days", { extensions: { code: "BAD_USER_INPUT" } });
        throw error;
      }
    },
    async bmsPreviewRestaurantLaunchScenario(_parent: unknown, args: { input: unknown }, ctx: any) {
      await requirePermission(ctx, "product.view");
      await requirePermission(ctx, "report.view");
      return previewRestaurantLaunchScenario(args.input);
    },
  },
  Mutation: {
    async bmsSaveRestaurantLaunchScenario(_parent: unknown, args: { input: any }, ctx: any) {
      await requirePermission(ctx, "product.edit");
      await requirePermission(ctx, "report.view");
      try {
        return await saveRestaurantLaunchScenario({ tenantId: getTenantId(ctx), actorId: actor(ctx), ...args.input });
      } catch (error) {
        if (error instanceof Error && error.message.startsWith("RESTAURANT_LAUNCH_"))
          return { status: "REJECTED", errorCode: error.message, planId: null, scenarioId: null, version: null, replayed: false };
        throw error;
      }
    },
  },
};
