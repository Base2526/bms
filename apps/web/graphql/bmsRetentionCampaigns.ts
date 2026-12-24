import { GraphQLError } from "graphql/error";
import { requireAuth } from "@/lib/auth";
import { requirePermission } from "@/lib/bms/permissions";
import { getTenantId } from "@/lib/bms/tenant";
import {
  approveRetentionCampaign, createRetentionCampaignDraft, dispatchRetentionCampaignBatch, dispatchRetentionCampaignRecipient,
  listRetentionCampaignRecipients, listRetentionCampaigns,
  cancelRetentionCampaignDraft, pauseRetentionCampaign, previewRetentionCampaignAudience, recordRetentionMarketingConsent,
  reconcileUncertainRetentionSends, retentionCampaignAttribution, retentionCampaignOutcome, revokeRetentionMarketingConsent,
} from "@/lib/bms/retentionCampaigns";
import { normalizeRetentionAudienceFilter } from "@/lib/bms/retentionAudienceFilter";

const audienceFilter = (value: unknown) => {
  try { return normalizeRetentionAudienceFilter(value ?? null); }
  catch { throw new GraphQLError("Invalid audience filter", { extensions: { code: "BAD_USER_INPUT" } }); }
};

const actor = (ctx: any) => String(requireAuth(ctx).author_id);
const camel = (row: any) => Object.fromEntries(Object.entries(row).map(([key, value]) =>
  [key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase()), value instanceof Date ? value.toISOString() : value]));

export const bmsRetentionCampaignResolvers = {
  Query: {
    async bmsRetentionCampaignAudience(_p: unknown, args: { maxRecipients?: number; targetSegments?: string[] | null; targetMembershipTierIds?: string[] | null; audienceFilter?: unknown }, ctx: any) {
      await requirePermission(ctx, "retention.view");
      if (args.targetMembershipTierIds?.length) await requirePermission(ctx, "member.view");
      return previewRetentionCampaignAudience(getTenantId(ctx), args.maxRecipients ?? 100, args.targetSegments, args.targetMembershipTierIds,
        audienceFilter(args.audienceFilter));
    },
    async bmsRetentionCampaignAttribution(_p: unknown, args: { campaignId: string }, ctx: any) {
      await requirePermission(ctx, "retention.view");
      return retentionCampaignAttribution(getTenantId(ctx), args.campaignId);
    },
    async bmsRetentionCampaigns(_p: unknown, _args: unknown, ctx: any) {
      await requirePermission(ctx, "retention.view");
      return (await listRetentionCampaigns(getTenantId(ctx))).map(camel);
    },
    async bmsRetentionCampaignRecipients(_p: unknown, args: { campaignId: string }, ctx: any) {
      await requirePermission(ctx, "retention.view");
      return (await listRetentionCampaignRecipients(getTenantId(ctx), args.campaignId)).map(camel);
    },
    async bmsRetentionCampaignOutcome(_p: unknown, args: { campaignId: string }, ctx: any) {
      await requirePermission(ctx, "retention.view");
      const outcome = await retentionCampaignOutcome(getTenantId(ctx), args.campaignId);
      return outcome ? { ...outcome, cohorts: outcome.cohorts.map(camel) } : null;
    },
  },
  Mutation: {
    async bmsRecordRetentionMarketingConsent(_p: unknown, args: any, ctx: any) {
      await requirePermission(ctx, "retention.manage");
      return recordRetentionMarketingConsent({ tenantId: getTenantId(ctx), actorId: actor(ctx), ...args });
    },
    async bmsRevokeRetentionMarketingConsent(_p: unknown, args: { customerId: string; reason: string; confirmed: boolean }, ctx: any) {
      await requirePermission(ctx, "retention.manage");
      if (!args.confirmed) return { status: "CONFIRMATION_REQUIRED" };
      return revokeRetentionMarketingConsent({ tenantId: getTenantId(ctx), customerId: args.customerId, actor: actor(ctx), reason: args.reason });
    },
    async bmsCreateRetentionCampaignDraft(_p: unknown, args: any, ctx: any) {
      await requirePermission(ctx, "retention.manage");
      if (args.targetMembershipTierIds?.length) await requirePermission(ctx, "member.view");
      if (args.linkedCouponId) await requirePermission(ctx, "coupon.view");
      // Issuing puts a coupon in customers' wallets, the same act as assigning one by hand.
      if (args.issueLinkedCoupon) await requirePermission(ctx, "coupon.manage");
      if (args.linkedPromotionIds?.length) await requirePermission(ctx, "product.view");
      return createRetentionCampaignDraft({ tenantId: getTenantId(ctx), actorId: actor(ctx), ...args });
    },
    async bmsApproveRetentionCampaign(_p: unknown, args: any, ctx: any) {
      await requirePermission(ctx, "retention.manage");
      return approveRetentionCampaign({ tenantId: getTenantId(ctx), actorId: actor(ctx), ...args });
    },
    async bmsCancelRetentionCampaignDraft(_p: unknown, args: any, ctx: any) {
      await requirePermission(ctx, "retention.manage");
      return cancelRetentionCampaignDraft({ tenantId: getTenantId(ctx), actorId: actor(ctx), ...args });
    },
    async bmsPauseRetentionCampaign(_p: unknown, args: any, ctx: any) {
      await requirePermission(ctx, "retention.manage");
      return pauseRetentionCampaign({ tenantId: getTenantId(ctx), actorId: actor(ctx), ...args });
    },
    async bmsDispatchRetentionCampaignRecipient(_p: unknown, args: any, ctx: any) {
      await requirePermission(ctx, "retention.manage");
      return dispatchRetentionCampaignRecipient({ tenantId: getTenantId(ctx), actorId: actor(ctx), ...args });
    },
    async bmsDispatchRetentionCampaignBatch(_p: unknown, args: any, ctx: any) {
      await requirePermission(ctx, "retention.manage");
      return dispatchRetentionCampaignBatch({ tenantId: getTenantId(ctx), actorId: actor(ctx), ...args });
    },
    async bmsReconcileUncertainRetentionSends(_p: unknown, args: { confirmed: boolean }, ctx: any) {
      await requirePermission(ctx, "retention.manage");
      return reconcileUncertainRetentionSends({ tenantId: getTenantId(ctx), actorId: actor(ctx), confirmed: args.confirmed });
    },
  },
};
