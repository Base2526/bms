// GraphQL resolver — BMS settings / channel connections (admin, per-tenant)
import { GraphQLError } from "graphql/error";
import { requireTenantSettingsAdministrator } from "./tenantSettingsAuth";
import { requireEveryBranch } from "./branchGuard";
import { requireAuth } from "@/lib/auth";
import { query } from "@/lib/db";
import { publishRealtimeHint } from "@/lib/pubsub";
import { getTenantId } from "@/lib/bms/tenant";
import { listChannelsMasked, upsertChannel } from "@/lib/bms/channels";
import { listChannelHealth, countUnhealthyChannels, testChannelConnection } from "@/lib/bms/channelHealth";
import { audit } from "@/lib/bms/audit";
import { isPlatformAdmin } from "@/lib/bms/platform";
import { topicBmsInboxChanged, type BmsInboxChangedPayload } from "../../../packages/graphql-core/src/bmsInboxSync";
import { getMessengerProfile, publishMessengerProfile } from "@/lib/bms/messengerProfile";
import { requireBusinessModules } from "@/lib/bms/permissions";

/** pg คืน timestamp เป็น Date object — ต้อง toISOString() ก่อนคืนใน field ที่เป็น String (ดู CLAUDE.local.md) */
function toISO(v: unknown): string | null {
  if (!v) return null;
  return v instanceof Date ? v.toISOString() : String(v);
}

function requireTenantAdmin(ctx: any) {
  const auth = requireAuth(ctx);
  if (auth.scope !== "admin") {
    throw new GraphQLError("Admin only", { extensions: { code: "FORBIDDEN", http: { status: 403 } } });
  }
}

async function requireRealtimeDiagnosticsAdmin(ctx: any) {
  const auth = requireAuth(ctx);
  if (auth.scope !== "admin") {
    throw new GraphQLError("Admin only", { extensions: { code: "FORBIDDEN", http: { status: 403 } } });
  }
  if (ctx?.admin?.role === "Administrator" || await isPlatformAdmin(ctx)) return;
  throw new GraphQLError("เฉพาะ Administrator เท่านั้น", {
    extensions: { code: "FORBIDDEN", http: { status: 403 } },
  });
}

const ALLOWED = ["line", "tiktok", "facebook", "instagram", "web", "shopee", "lazada"];

export const bmsChannelsResolvers = {
  Query: {
    async bmsMyTenant(_p: unknown, _a: unknown, ctx: any) {
      requireTenantAdmin(ctx);
      const res = await query(`SELECT id, name, slug FROM bms_tenants WHERE id = $1`, [getTenantId(ctx)]);
      return res.rows[0] ?? { id: getTenantId(ctx), name: "Default Shop", slug: "default" };
    },
    async bmsChannels(_p: unknown, _a: unknown, ctx: any) {
      requireTenantAdmin(ctx);
      await requireBusinessModules(ctx, ["CRM"]);
      return listChannelsMasked(getTenantId(ctx));
    },
    async bmsChannelHealth(_p: unknown, _a: unknown, ctx: any) {
      requireTenantAdmin(ctx);
      await requireBusinessModules(ctx, ["CRM"]);
      const rows = await listChannelHealth(getTenantId(ctx));
      return rows.map((r) => ({
        ...r,
        last_error_at: toISO(r.last_error_at),
        last_inbound_event_at: toISO(r.last_inbound_event_at),
        last_outbound_success_at: toISO(r.last_outbound_success_at),
        last_checked_at: toISO(r.last_checked_at),
      }));
    },
    async bmsChannelHealthCount(_p: unknown, _a: unknown, ctx: any) {
      requireTenantAdmin(ctx);
      await requireBusinessModules(ctx, ["CRM"]);
      return countUnhealthyChannels(getTenantId(ctx));
    },
    async bmsMessengerProfile(_p: unknown, _a: unknown, ctx: any) {
      requireTenantAdmin(ctx);
      await requireBusinessModules(ctx, ["CRM"]);
      return getMessengerProfile(getTenantId(ctx));
    },
  },
  Mutation: {
    async bmsUpsertChannel(
      _p: unknown,
      args: { channel: string; accessToken?: string; channelSecret?: string; webhookVerifyToken?: string; externalAccountId?: string; active?: boolean },
      ctx: any
    ) {
      await requireTenantSettingsAdministrator(ctx);
      await requireEveryBranch(ctx);
      await requireBusinessModules(ctx, ["CRM"]);
      if (!ALLOWED.includes(args.channel)) {
        throw new GraphQLError("channel ไม่ถูกต้อง", { extensions: { code: "BAD_USER_INPUT" } });
      }
      let ok: boolean;
      try {
        ok = await upsertChannel(getTenantId(ctx), args.channel, {
          accessToken: args.accessToken,
          channelSecret: args.channelSecret,
          webhookVerifyToken: args.webhookVerifyToken,
          externalAccountId: args.externalAccountId,
          active: args.active,
        }, String(requireAuth(ctx).author_id));
      } catch (err: any) {
        throw new GraphQLError(err?.message || "บันทึกไม่สำเร็จ", { extensions: { code: "BAD_USER_INPUT" } });
      }
      return ok;
    },
    async bmsTestChannel(_p: unknown, args: { channel: string }, ctx: any) {
      await requireTenantSettingsAdministrator(ctx);
      await requireEveryBranch(ctx);
      await requireBusinessModules(ctx, ["CRM"]);
      if (!ALLOWED.includes(args.channel)) {
        throw new GraphQLError("channel ไม่ถูกต้อง", { extensions: { code: "BAD_USER_INPUT" } });
      }
      const result = await testChannelConnection(getTenantId(ctx), args.channel);
      await audit(ctx, "channel.test", args.channel, { ok: result.ok });
      return result;
    },
    async bmsPublishMessengerProfile(
      _p: unknown,
      args: { input: { greeting?: unknown; starterPayloads?: unknown } },
      ctx: any,
    ) {
      await requireTenantSettingsAdministrator(ctx);
      await requireEveryBranch(ctx);
      await requireBusinessModules(ctx, ["CRM"]);
      try {
        return await publishMessengerProfile(
          getTenantId(ctx),
          String(requireAuth(ctx).author_id),
          args.input,
        );
      } catch (error: any) {
        throw new GraphQLError(error?.message || "เผยแพร่ Messenger profile ไม่สำเร็จ", {
          extensions: { code: "BAD_USER_INPUT" },
        });
      }
    },
    async bmsEmitInboxDiagnosticEvent(_p: unknown, args: { channel: string; probeId: string }, ctx: any) {
      await requireRealtimeDiagnosticsAdmin(ctx);
      await requireBusinessModules(ctx, ["CRM"]);
      if (!ALLOWED.includes(args.channel)) {
        throw new GraphQLError("channel ไม่ถูกต้อง", { extensions: { code: "BAD_USER_INPUT" } });
      }
      const probeId = String(args.probeId || "").trim();
      if (!/^[A-Za-z0-9:_-]{8,160}$/.test(probeId)) {
        throw new GraphQLError("probeId ไม่ถูกต้อง", { extensions: { code: "BAD_USER_INPUT" } });
      }

      const tenantId = getTenantId(ctx);
      const occurredAt = new Date().toISOString();
      const event: BmsInboxChangedPayload = {
        tenantId,
        conversationId: `diag:${args.channel}:${probeId}`,
        kind: "CONVERSATION_CHANGED",
        occurredAt,
      };

      await publishRealtimeHint(topicBmsInboxChanged(tenantId), { bmsInboxChanged: event });
      await audit(ctx, "inbox.diagnostic_event", args.channel, {
        conversationId: event.conversationId,
        occurredAt,
      });

      return {
        ok: true,
        message: "ส่ง diagnostic realtime event แล้ว",
        channel: args.channel,
        conversationId: event.conversationId,
        kind: event.kind,
        occurredAt,
      };
    },
  },
};
