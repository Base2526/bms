// GraphQL resolver — BMS Follow-up Automation (rule management + queue/history)
// permission แบบเดียวกับ bmsCoupons.ts: followup.view (อ่าน) / followup.manage (แก้)
import { GraphQLError } from "graphql/error";
import { requirePermission } from "@/lib/bms/permissions";
import { getTenantId } from "@/lib/bms/tenant";
import { audit } from "@/lib/bms/audit";
import { runDueFollowups } from "@/lib/bms/followups";
import {
  getFollowupAnalytics,
  listFollowupQueue,
  listFollowupRules,
  upsertFollowupRule,
  deleteFollowupRule,
  type FollowupRuleInput,
} from "@/lib/bms/followups";
import { query } from "@/lib/db";
import { inboxReadScopeSql } from "@/lib/bms/inbox";
import { requireAuth } from "@/lib/auth";
import { allowedBranches } from "./branchGuard";
import { getRetentionAnalytics, listRetentionCases, refreshRetentionCases, transitionRetentionCase } from "@/lib/bms/retention";
import { FeatureAccessError } from "@/lib/bms/featurePolicy";

/** Sales read a chat only as its owner or helper. */
const chatReader = (ctx: any) => ctx?.admin?.role === "Sales" ? String(ctx.admin.id) : null;

export const bmsFollowupsResolvers = {
  Query: {
    async bmsFollowupRules(_p: unknown, _a: unknown, ctx: any) {
      await requirePermission(ctx, "followup.view");
      return listFollowupRules(getTenantId(ctx));
    },
    async bmsRetentionCases(_p:unknown,args:{limit?:number},ctx:any){await requirePermission(ctx,"retention.view");return listRetentionCases(getTenantId(ctx),args.limit??100);},
    async bmsRetentionAnalytics(_p:unknown,_a:unknown,ctx:any){await requirePermission(ctx,"retention.view");return getRetentionAnalytics(getTenantId(ctx));},
    async bmsFollowupQueue(_p: unknown, args: { limit?: number }, ctx: any) {
      await requirePermission(ctx, "followup.view");
      return listFollowupQueue(getTenantId(ctx), args.limit ?? 50,
        { restrictedUserId: chatReader(ctx), allowedLocationIds: await allowedBranches(ctx) });
    },
    async bmsFollowupHistory(_p: unknown, args: { conversationId?: string; limit?: number }, ctx: any) {
      await requirePermission(ctx, "followup.view");
      const limit = Math.min(Math.max(args.limit ?? 50, 1), 200);
      const tenantId = getTenantId(ctx);
      // Message text of a chat, so the same limit applies with or without a conversation id.
      const restrictedUserId = chatReader(ctx);
      const rows = await query(
        `SELECT h.* FROM bms_followup_history h
          WHERE h.tenant_id = $1 AND ($2::uuid IS NULL OR h.conversation_id = $2::uuid)
            AND EXISTS (SELECT 1 FROM bms_conversations c
                         WHERE c.tenant_id = h.tenant_id AND c.id = h.conversation_id AND ${inboxReadScopeSql(4)})
          ORDER BY h.created_at DESC LIMIT $3`,
        [tenantId, args.conversationId ?? null, limit, restrictedUserId]
      );
      return rows.rows.map((r: any) => ({
        id: r.id,
        jobId: r.job_id,
        conversationId: r.conversation_id,
        ruleId: r.rule_id,
        outcome: r.outcome,
        reason: r.reason,
        messageBody: r.message_body,
        goal: r.goal,
        createdAt: new Date(r.created_at).toISOString(),
      }));
    },
    async bmsFollowupAnalytics(_p: unknown, args: { windowDays?: number }, ctx: any) {
      await requirePermission(ctx, "followup.view");
      return getFollowupAnalytics(getTenantId(ctx), args.windowDays ?? 30);
    },
  },
  Mutation: {
    async bmsRefreshRetention(_p:unknown,args:{existingOnly?:boolean},ctx:any){
      await requirePermission(ctx,"retention.manage");
      try { return await refreshRetentionCases(getTenantId(ctx),args.existingOnly??false,String(requireAuth(ctx).author_id)); }
      catch(e:any){throw new GraphQLError(e?.message||"failed",{extensions:{code:e instanceof FeatureAccessError?e.code:"BAD_USER_INPUT"}});}
    },
    async bmsTransitionRetentionCase(_p:unknown,args:any,ctx:any){await requirePermission(ctx,"retention.manage");try{return await transitionRetentionCase(getTenantId(ctx),args.id,String(requireAuth(ctx).author_id),args.status,args.reason);}catch(e:any){throw new GraphQLError(e?.message||"failed",{extensions:{code:"BAD_USER_INPUT"}});}},
    async bmsUpsertFollowupRule(_p: unknown, args: { input: FollowupRuleInput }, ctx: any) {
      await requirePermission(ctx, "followup.manage");
      try {
        const rule = await upsertFollowupRule(getTenantId(ctx), args.input, String(requireAuth(ctx).author_id));
        return rule;
      } catch (err: any) {
        throw new GraphQLError(err?.message || "บันทึกไม่สำเร็จ", { extensions: { code: "BAD_USER_INPUT" } });
      }
    },
    async bmsDeleteFollowupRule(_p: unknown, args: { id: string }, ctx: any) {
      await requirePermission(ctx, "followup.manage");
      const ok = await deleteFollowupRule(getTenantId(ctx), args.id, String(requireAuth(ctx).author_id));
      return ok;
    },
    // manual trigger for testing — same idea as bmsSendTestReportNow
    async bmsRunFollowupsNow(_p: unknown, _a: unknown, ctx: any) {
      await requirePermission(ctx, "followup.manage");
      const result = await runDueFollowups(getTenantId(ctx));
      await audit(ctx, "followup.run_now", null, result);
      return result;
    },
  },
};
