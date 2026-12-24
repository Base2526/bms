import { randomUUID } from "crypto";
import { GraphQLError } from "graphql/error";
import type { PoolClient } from "pg";
import { getClient, query } from "@/lib/db";
import { requireAuth } from "@/lib/auth";
import { beginTenantTx } from "./tenant";
import { isPlatformAdmin } from "./platform";

export type AiRequestStatus = "STARTED" | "SUCCESS" | "CLARIFICATION" | "DENIED" |
  "TOOL_FAILED" | "PROVIDER_FAILED" | "FALLBACK" | "UNVERIFIED";
export type AiRequestTool = { tool: string; outcome: "OK" | "ERROR" | "PROPOSAL" };
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const STATUS = new Set<AiRequestStatus>(["STARTED", "SUCCESS", "CLARIFICATION", "DENIED",
  "TOOL_FAILED", "PROVIDER_FAILED", "FALLBACK", "UNVERIFIED"]);
const HIDDEN = "[ปกปิดข้อมูลอ่อนไหว]";

/** Only a bounded, visibly redacted copy enters this owner-only store. Never use for audit/logs. */
export function redactAiHistoryText(value: string, surface: "staff" | "customer") {
  if (surface === "customer") return { text: "[ข้อความลูกค้าปกปิด; ดูต้นฉบับตามสิทธิ์ใน Inbox]", capture: "OMITTED" as const };
  const original = String(value ?? "");
  // Addresses, payment details and credentials are too variable to mask safely in place.
  if (/(?:ที่อยู่|บ้านเลขที่|เลขที่\s*\d|ถนน|ซอย|แขวง|ตำบล|อำเภอ|จังหวัด|address|เลขบัตร|card\s*(?:number|no)|cvv|เลขบัญชี|bank\s*account|promptpay|พร้อมเพย์|iban|password|รหัสผ่าน|(?:\b|_|cashier)pin(?:\b|(?=[0-9_]))|รหัสพิน|otp|secret|api[_ -]?key|access[_ -]?token|refresh[_ -]?token|authorization|private[_ -]?key|bearer\s+|\bsk-[a-z0-9_-]{8,})/i.test(original)) {
    return { text: HIDDEN, capture: "OMITTED" as const };
  }
  let text = original
    .replace(/https?:\/\/\S+/gi, HIDDEN)
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, HIDDEN)
    // Mask the entire identifier before the phone matcher can consume only part of it.
    .replace(/[0-9๐-๙](?:[ \u00a0-]?[0-9๐-๙]){12,}/g, HIDDEN)
    // 0x / 66x / +country numbers with spaces, dots, dashes or brackets. A date such as 01-12-2026 is shorter.
    .replace(/(?<![0-9๐-๙])\(?(?:\+[0-9๐-๙]|66|๖๖|[0๐])(?:[ \u00a0().–-]{0,3}[0-9๐-๙]){8,14}/g, HIDDEN);
  const redacted = text !== original;
  const truncated = text.length > 2000;
  if (truncated) text = `${text.slice(0, 2000)} [ตัดข้อความส่วนที่เหลือ]`;
  return { text, capture: truncated ? "TRUNCATED" as const : redacted ? "REDACTED" as const : "COMPLETE" as const };
}

function safeTools(trace: readonly { tool: string; ok: boolean; proposal?: boolean }[] = []): AiRequestTool[] {
  return trace.slice(0, 30).map((entry) => ({
    tool: String(entry.tool).replace(/[^a-zA-Z0-9_.:-]/g, "_").slice(0, 120),
    outcome: entry.proposal ? "PROPOSAL" : entry.ok ? "OK" : "ERROR",
  }));
}

/** Writes are best effort: a missing observability migration must not repeat or block a business action. */
export async function startAiRequest(input: { tenantId: string; actorUserId?: string | null;
  surface: "staff" | "customer"; feature: string; channel?: string | null;
  message: string; id?: string }): Promise<string> {
  const id = input.id ?? randomUUID();
  const captured = redactAiHistoryText(input.message, input.surface);
  let client: PoolClient | null = null;
  try {
    client = await getClient();
    await beginTenantTx(client, input.tenantId);
    await client.query(`INSERT INTO bms_ai_request_history
      (id,tenant_id,actor_user_id,surface,feature,channel,request_text,request_capture)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (id) DO NOTHING`,
    [id,input.tenantId,input.actorUserId ?? null,input.surface,input.feature,input.channel ?? null,
      captured.text,captured.capture]);
    await client.query("COMMIT");
  } catch (error) {
    await client?.query("ROLLBACK").catch(() => {});
    console.error("[BMS] AI request history start unavailable", { code: "AI_HISTORY_START" });
  } finally { client?.release(); }
  return id;
}

export async function finishAiRequest(input: { tenantId: string; id: string; surface: "staff" | "customer";
  reply: string; status: AiRequestStatus; trace?: readonly { tool: string; ok: boolean; proposal?: boolean }[];
  proposalPending?: boolean; proposalFileId?: number | null;
  sourceConversationId?: string | null; sourceMessageId?: string | null }): Promise<void> {
  const captured = redactAiHistoryText(input.reply, input.surface);
  let client: PoolClient | null = null;
  try {
    client = await getClient();
    await beginTenantTx(client, input.tenantId);
    await client.query(`UPDATE bms_ai_request_history SET reply_text=$3,reply_capture=$4,
      status=CASE WHEN $5='TOOL_FAILED' AND EXISTS
        (SELECT 1 FROM bms_audit_log a WHERE a.tenant_id=$1 AND a.request_id=$2::uuid
          AND a.action='ai.tool_call' AND a.meta->>'outcome'='denied')
        THEN 'DENIED'
        WHEN $5='SUCCESS' AND EXISTS
        (SELECT 1 FROM bms_ai_usage_events e WHERE e.tenant_id=$1
          AND e.meta->>'request_id'=$2::text AND e.status='failed')
        THEN 'PROVIDER_FAILED'
        WHEN $5='SUCCESS' AND EXISTS
        (SELECT 1 FROM bms_ai_usage_events e WHERE e.tenant_id=$1
          AND e.meta->>'request_id'=$2::text AND
          (e.status='fallback' OR e.meta->>'runtime_fallback_used'='true'))
        THEN 'FALLBACK' ELSE $5 END,
      tool_trace=$6::jsonb,proposal_state=CASE WHEN $7::boolean THEN 'PENDING' ELSE proposal_state END,
      source_conversation_id=$8,source_message_id=$9,proposal_file_id=$10,completed_at=now()
      WHERE tenant_id=$1 AND id=$2 AND expires_at>now()`,
    [input.tenantId,input.id,captured.text,captured.capture,input.status,JSON.stringify(safeTools(input.trace)),
      Boolean(input.proposalPending),input.sourceConversationId ?? null,input.sourceMessageId ?? null,
      input.proposalFileId ?? null]);
    await client.query("COMMIT");
  } catch {
    await client?.query("ROLLBACK").catch(() => {});
    console.error("[BMS] AI request history completion unavailable", { code: "AI_HISTORY_FINISH" });
  } finally { client?.release(); }
}

export async function recordCustomerAiRequest(input: { tenantId: string; id: string; channel: string;
  message: string; reply: string; status: AiRequestStatus;
  trace?: readonly { tool: string; ok: boolean }[]; sourceConversationId?: string | null;
  sourceMessageId?: string | null }): Promise<void> {
  await startAiRequest({ tenantId: input.tenantId, id: input.id, surface: "customer",
    feature: "customer_tool_loop", channel: input.channel, message: input.message });
  await finishAiRequest({ ...input, surface: "customer" });
}

export async function requireAiRequestHistoryAdmin(ctx: any): Promise<string> {
  const auth = requireAuth(ctx);
  const admin = ctx?.admin;
  const tenantId = admin?.tenant_id;
  const platform = auth.scope === "admin" && await isPlatformAdmin(ctx);
  const ownAdministrator = !platform && auth.scope === "admin" && admin?.role === "Administrator"
    && UUID.test(String(admin?.id ?? ""))
    && UUID.test(String(tenantId ?? "")) && (await query<{ role: string }>(
      `SELECT role FROM users WHERE id=$1 AND tenant_id=$2 LIMIT 1`,
      [admin.id,tenantId])).rows[0]?.role === "Administrator";
  const actingPlatform = platform && admin?.__actingTenantId === tenantId;
  if (!admin || !UUID.test(String(tenantId ?? "")) || (!ownAdministrator && !actingPlatform)) {
    throw new GraphQLError("Administrator only", { extensions: { code: "FORBIDDEN", http: { status: 403 } } });
  }
  return tenantId;
}

export type AiRequestFilter = { from?: string | null; to?: string | null; actorUserId?: string | null;
  actorSearch?: string | null; feature?: string | null; status?: AiRequestStatus | null; limit?: number | null };

function checkedFilter(filter: AiRequestFilter) {
  const from = filter.from ? new Date(filter.from) : null;
  const to = filter.to ? new Date(filter.to) : null;
  if (from && !Number.isFinite(from.getTime()) || to && !Number.isFinite(to.getTime()) ||
      from && to && from > to) throw new Error("INVALID_AI_HISTORY_DATES");
  if (filter.actorUserId && !UUID.test(filter.actorUserId)) throw new Error("INVALID_AI_HISTORY_ACTOR");
  if (filter.actorSearch && filter.actorSearch.length > 100) throw new Error("INVALID_AI_HISTORY_ACTOR_SEARCH");
  if (filter.feature && !/^[a-z][a-z0-9_]{0,63}$/.test(filter.feature)) throw new Error("INVALID_AI_HISTORY_FEATURE");
  if (filter.status && !STATUS.has(filter.status)) throw new Error("INVALID_AI_HISTORY_STATUS");
  return { from: from?.toISOString() ?? null, to: to?.toISOString() ?? null,
    actor: filter.actorUserId ?? null, actorSearch: filter.actorSearch?.trim() || null,
    feature: filter.feature ?? null, status: filter.status ?? null,
    limit: Math.max(1, Math.min(filter.limit ?? 50, 100)) };
}

const ACCOUNTING = `LEFT JOIN LATERAL (
  SELECT COALESCE(SUM(e.billable_credits),0)::int AS points,
    COALESCE(SUM(e.provider_calls),0)::int AS provider_calls,
    COALESCE(SUM(e.unpriced_provider_calls),0)::int AS unpriced_calls,
    CASE WHEN BOOL_OR(e.provider_calls>0 AND e.input_tokens IS NULL) THEN NULL
      ELSE COALESCE(SUM(e.input_tokens),0)::bigint END AS input_tokens,
    CASE WHEN BOOL_OR(e.provider_calls>0 AND e.output_tokens IS NULL) THEN NULL
      ELSE COALESCE(SUM(e.output_tokens),0)::bigint END AS output_tokens,
    CASE WHEN COUNT(e.id)=0 THEN 0::numeric
      WHEN SUM(e.unpriced_provider_calls)>0 OR BOOL_OR(e.provider_calls>0 AND e.actual_cost_usd IS NULL)
        THEN NULL ELSE COALESCE(SUM(e.actual_cost_usd),0) END AS cost_usd,
    COALESCE(jsonb_agg(jsonb_build_object('id',e.id,'source',e.source,'provider',e.provider,
      'model',e.model,'status',e.status,'calls',e.provider_calls)) FILTER (WHERE e.id IS NOT NULL),'[]'::jsonb) AS events
  FROM bms_ai_usage_events e WHERE e.tenant_id=h.tenant_id AND e.meta->>'request_id'=h.id::text
) usage ON true`;

function mapRow(row: any) {
  const request = redactAiHistoryText(row.request_text, row.surface);
  const reply = row.reply_text == null ? null : redactAiHistoryText(row.reply_text, row.surface);
  return { id: row.id, tenantId: row.tenant_id, actorUserId: row.actor_user_id,
    actor: row.actor_name ?? null, surface: row.surface, feature: row.feature, channel: row.channel,
    requestText: request.text, replyText: reply?.text ?? null,
    requestCapture: request.capture === "COMPLETE" ? row.request_capture : request.capture,
    replyCapture: reply?.capture === "COMPLETE" ? row.reply_capture : reply?.capture ?? row.reply_capture,
    status: row.status, tools: row.tool_trace ?? [],
    proposalState: row.proposal_state, generatedFileId: row.proposal_file_id == null ? null : Number(row.proposal_file_id),
    sourceConversationId: row.source_conversation_id,
    sourceMessageId: row.source_message_id, createdAt: new Date(row.created_at).toISOString(),
    completedAt: row.completed_at ? new Date(row.completed_at).toISOString() : null,
    points: Number(row.points), providerCalls: Number(row.provider_calls),
    unpricedCalls: Number(row.unpriced_calls), inputTokens: row.input_tokens == null ? null : Number(row.input_tokens),
    outputTokens: row.output_tokens == null ? null : Number(row.output_tokens),
    costUsd: row.cost_usd == null ? null : Number(row.cost_usd),
    usageEvents: row.events ?? [],
    completeness: row.reply_text == null ? "PARTIAL" : "CAPTURED_REDACTED",
  };
}

export async function listAiRequestHistory(tenantId: string, filter: AiRequestFilter = {}) {
  const f = checkedFilter(filter);
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId);
    const result = await client.query(`SELECT h.*,u.email AS actor_name,usage.*
      FROM bms_ai_request_history h LEFT JOIN users u ON u.id=h.actor_user_id AND u.tenant_id=h.tenant_id
      ${ACCOUNTING}
      WHERE h.tenant_id=$1 AND h.expires_at>now()
        AND ($2::timestamptz IS NULL OR h.created_at >= $2)
        AND ($3::timestamptz IS NULL OR h.created_at < $3)
        AND ($4::uuid IS NULL OR h.actor_user_id=$4)
        AND ($8::text IS NULL OR u.email ILIKE '%' || $8 || '%' OR h.channel ILIKE '%' || $8 || '%')
        AND ($5::text IS NULL OR h.feature=$5)
        AND ($6::text IS NULL OR h.status=$6)
      ORDER BY h.created_at DESC,h.id DESC LIMIT $7`,
      [tenantId,f.from,f.to,f.actor,f.feature,f.status,f.limit,f.actorSearch]);
    await client.query("COMMIT");
    return result.rows.map(mapRow);
  } catch (error) { await client.query("ROLLBACK").catch(() => {}); throw error; }
  finally { client.release(); }
}

export async function getAiRequestHistory(tenantId: string, id: string) {
  if (!UUID.test(id)) return null;
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId);
    const result = await client.query(`SELECT h.*,u.email AS actor_name,usage.*
      FROM bms_ai_request_history h LEFT JOIN users u ON u.id=h.actor_user_id AND u.tenant_id=h.tenant_id
      ${ACCOUNTING} WHERE h.tenant_id=$1 AND h.id=$2 AND h.expires_at>now()`, [tenantId,id]);
    if (!result.rows[0]) { await client.query("COMMIT"); return null; }
    const audits = await client.query(`SELECT id,action,target,created_at,
      CASE WHEN action='ai.tool_call' THEN meta->>'outcome' ELSE NULL END AS outcome
      FROM bms_audit_log
        WHERE tenant_id=$1 AND request_id=$2 ORDER BY created_at,id LIMIT 100`, [tenantId,id]);
    const ledger = await client.query(`SELECT l.id,l.entry_type,l.amount,l.reference_type,l.reference_id,l.created_at
        FROM bms_ai_credit_ledger l WHERE l.tenant_id=$1 AND l.reference_id IN
        (SELECT e.id::text FROM bms_ai_usage_events e WHERE e.tenant_id=$1 AND e.meta->>'request_id'=$2)
        ORDER BY l.created_at,l.id LIMIT 100`, [tenantId,id]);
    await client.query("COMMIT");
    return { ...mapRow(result.rows[0]), toolAndBusinessAudits: audits.rows.map(row => ({
      id: row.id, action: row.action, target: row.target, outcome: row.outcome,
      createdAt: row.created_at })),
      creditLedger: ledger.rows.map(row => ({ id: row.id, entryType: row.entry_type,
        amount: row.amount, referenceType: row.reference_type, referenceId: row.reference_id,
        createdAt: row.created_at })) };
  } catch (error) { await client.query("ROLLBACK").catch(() => {}); throw error; }
  finally { client.release(); }
}

/** Existing accounting events with no request correlation are shown as events, never reconstructed requests. */
export async function listLegacyAiUsageEvents(tenantId: string, limit = 20) {
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId);
    const rows = await client.query(`SELECT id,created_at,surface,feature,channel,source,provider,model,
      billable_credits,provider_calls,unpriced_provider_calls,input_tokens,output_tokens,actual_cost_usd
      FROM bms_ai_usage_events e WHERE e.tenant_id=$1 AND NOT EXISTS
        (SELECT 1 FROM bms_ai_request_history h WHERE h.tenant_id=e.tenant_id
          AND h.id::text=e.meta->>'request_id' AND h.expires_at>now())
      ORDER BY e.created_at DESC,e.id DESC LIMIT $2`, [tenantId,Math.max(1,Math.min(limit,50))]);
    await client.query("COMMIT");
    return rows.rows.map(row => ({ id: row.id, createdAt: row.created_at, surface: row.surface,
      feature: row.feature, channel: row.channel, source: row.source, provider: row.provider,
      model: row.model, points: Number(row.billable_credits), providerCalls: Number(row.provider_calls),
      unpricedCalls: Number(row.unpriced_provider_calls), inputTokens: row.input_tokens,
      outputTokens: row.output_tokens, costUsd: Number(row.unpriced_provider_calls) > 0 ||
        (row.provider_calls > 0 && row.actual_cost_usd == null)
        ? null : Number(row.actual_cost_usd ?? 0), requestText: "ไม่มีข้อมูลย้อนหลัง",
      replyText: "ไม่มีข้อมูลย้อนหลัง" }));
  } catch (error) { await client.query("ROLLBACK").catch(() => {}); throw error; }
  finally { client.release(); }
}

/** Cron only: bounded tenant pagination, strict RLS on each tenant's delete. */
export async function purgeAiRequestHistory(afterTenant: string | null = null) {
  const tenants = await query<{ id: string }>(`SELECT id FROM bms_tenants
    WHERE ($1::uuid IS NULL OR id>$1::uuid) ORDER BY id LIMIT 50`, [afterTenant]);
  let deleted = 0, batches = 0, failed = 0;
  for (const tenant of tenants.rows) {
    // Schedulers refuse a repeated cursor, so a busy shop is drained here and the cursor only moves forward.
    // Whatever a very large backlog leaves after 20 batches goes on the next daily run.
    for (let batch = 0; batch < 20; batch++) {
      const client = await getClient();
      let removed = 0;
      try {
        await beginTenantTx(client, tenant.id);
        const result = await client.query(`DELETE FROM bms_ai_request_history WHERE tenant_id=$1 AND id IN
          (SELECT id FROM bms_ai_request_history WHERE tenant_id=$1 AND expires_at<=now()
            ORDER BY expires_at LIMIT 500 FOR UPDATE SKIP LOCKED)`, [tenant.id]);
        await client.query("COMMIT");
        removed = result.rowCount ?? 0;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        // One shop's failure must not keep the expired text of every shop after it.
        failed++; batches++;
        console.error("[ai-request-history] purge failed", tenant.id, error instanceof Error ? error.message : error);
        break;
      } finally { client.release(); }
      deleted += removed; batches++;
      if (removed < 500) break;
    }
    if (batches >= 70) return { deleted, failed, nextTenant: tenant.id };
  }
  return { deleted, failed, nextTenant: tenants.rows.length === 50 ? tenants.rows[49].id : null };
}
