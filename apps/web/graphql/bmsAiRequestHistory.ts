import { getAiRequestHistory, listAiRequestHistory, listLegacyAiUsageEvents, requireAiRequestHistoryAdmin,
  type AiRequestFilter } from "@/lib/bms/aiRequestHistory";

export const bmsAiRequestHistoryResolvers = {
  Query: {
    async bmsAiRequestHistory(_parent: unknown, args: AiRequestFilter, ctx: any) {
      const tenantId = await requireAiRequestHistoryAdmin(ctx);
      return listAiRequestHistory(tenantId, args);
    },
    async bmsAiRequestHistoryItem(_parent: unknown, args: { id: string }, ctx: any) {
      const tenantId = await requireAiRequestHistoryAdmin(ctx);
      return getAiRequestHistory(tenantId, String(args.id));
    },
    async bmsAiLegacyUsageEvents(_parent: unknown, args: { limit?: number }, ctx: any) {
      const tenantId = await requireAiRequestHistoryAdmin(ctx);
      return listLegacyAiUsageEvents(tenantId,args.limit);
    },
  },
};
