import { createHash, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { getClient } from "@/lib/db";
import { beginTenantTx } from "./tenant";
import { requirePackageFeature } from "./featureAccess";
import { signCustomerToken, readCustomerToken } from "./customerSecurityToken";
import { deliverToChannelTracked, type ChannelDeliveryResult } from "./inbox";
import { RETENTION_MARKETING_CONSENT_POLICY } from "./retentionConsentPolicy";
import { getCompletedMerchandiseRefundsForOrdersInTx } from "./reportRefunds";
import { parseBigserialId } from "./bigserialId";
import { normalizeRetentionCampaignPlan, resolveRetentionCampaignSegments, resolveRetentionCampaignTiers } from "./retentionCampaignPlanning";
import { audienceFilterParams, audienceFilterSql, isEmptyAudienceFilter, normalizeRetentionAudienceFilter, type RetentionAudienceFilter } from "./retentionAudienceFilter";
import { assignCouponToCustomerInTx } from "./coupons";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const periodKey = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit" }).format(new Date());
/**
 * Real LINE sends need BOTH the global switch and this tenant on the pilot allowlist
 * (BMS_RETENTION_SEND_PILOT_TENANTS, comma-separated tenant UUIDs). An empty list sends
 * nothing: enable one shop at a time after its provider test and pilot sign-off.
 */
export function retentionSendEnabled(tenantId: string, env: Record<string, string | undefined> = process.env) {
  if (env.BMS_RETENTION_SEND_ENABLED !== "true") return false;
  const pilots = String(env.BMS_RETENTION_SEND_PILOT_TENANTS ?? "").split(",").map(v => v.trim().toLowerCase()).filter(Boolean);
  return pilots.includes(tenantId.toLowerCase());
}
const sendEnabled = (tenantId: string) => retentionSendEnabled(tenantId);

type Eligibility = { ok: true; customerRef: string } | { ok: false; reason: string };

async function eligibilityInTx(client: PoolClient, tenantId: string, customerId: string): Promise<Eligibility> {
  return (await eligibilityForCustomersInTx(client, tenantId, [customerId])).get(customerId)
    ?? { ok: false, reason: "CUSTOMER_UNAVAILABLE" };
}

/** Send only to the LINE account whose own chat holds the consent, never to another linked account. */
async function eligibilityForCustomersInTx(client: PoolClient, tenantId: string, customerIds: string[]): Promise<Map<string, Eligibility>> {
  const found = await client.query<any>(`SELECT c.id customer_id,c.followup_opt_out,c.deleted_at,consent.status consent_status,
      consent.consent_version,consent.evidence_ref,
      ci.external_ref,channel.active channel_active,channel.status channel_status,channel.access_token
    FROM bms_customers c
    LEFT JOIN bms_retention_marketing_consents consent ON consent.tenant_id=c.tenant_id
      AND consent.customer_id=c.id AND consent.channel='line' AND consent.purpose='MARKETING'
    LEFT JOIN LATERAL (SELECT identity.external_ref FROM bms_conversations conversation
      JOIN bms_customer_identities identity ON identity.tenant_id=conversation.tenant_id
        AND identity.customer_id=c.id AND identity.channel='line' AND identity.external_ref=conversation.customer_ref
      WHERE conversation.tenant_id=c.tenant_id AND conversation.channel='line'
        AND conversation.id::text=lower(split_part(consent.evidence_ref,':',2)) LIMIT 1) ci ON true
    LEFT JOIN bms_tenant_channels channel ON channel.tenant_id=c.tenant_id AND channel.channel='line'
    WHERE c.tenant_id=$1 AND c.id=ANY($2::uuid[])`, [tenantId, customerIds]);
  return new Map(found.rows.map(row => [row.customer_id, eligibilityOf(row)]));
}

/**
 * Reasons that belong to the shop, not to one customer. They clear once staff fix something or the time
 * comes, so they stop the send and never cost a customer their one place in the month.
 */
const SHOP_REASONS = new Set(["CHANNEL_UNAVAILABLE", "PLANNING_REFERENCE_UNAVAILABLE", "OUTSIDE_SCHEDULE",
  "PUBLIC_URL_UNAVAILABLE", "CAMPAIGN_PAUSED", "LINE_NOT_PLANNED"]);

function eligibilityOf(row: any): Eligibility {
  if (row.deleted_at) return { ok: false, reason: "CUSTOMER_UNAVAILABLE" };
  if (row.followup_opt_out) return { ok: false, reason: "OPTED_OUT" };
  if (row.consent_status !== "GRANTED" || row.consent_version !== RETENTION_MARKETING_CONSENT_POLICY.version ||
      !/^v2:[0-9a-f-]{36}:[1-9]\d*$/i.test(String(row.evidence_ref ?? "")))
    return { ok: false, reason: "NO_VERIFIED_MARKETING_CONSENT" };
  if (!row.external_ref || String(row.external_ref).startsWith("FAKE-")) return { ok: false, reason: "NO_VERIFIED_LINE_IDENTITY" };
  // Quiet days, one bad webhook signature or one failed send leave a channel that can still send.
  if (!row.channel_active || row.channel_status === "token_expired" || !row.access_token) return { ok: false, reason: "CHANNEL_UNAVAILABLE" };
  return { ok: true, customerRef: String(row.external_ref) };
}

export async function recordRetentionMarketingConsent(input: {
  tenantId: string; actorId: string; customerId: string; conversationId: string;
  evidenceMessageId: string | number; consentVersion: string; confirmed: boolean;
}) {
  const messageId = parseBigserialId(input.evidenceMessageId);
  if (!input.confirmed || !UUID.test(input.customerId) || !UUID.test(input.conversationId) ||
      !messageId ||
      input.consentVersion !== RETENTION_MARKETING_CONSENT_POLICY.version) return { status: "INVALID_INPUT" };
  const client = await getClient();
  try {
    await beginTenantTx(client, input.tenantId, { editorId: input.actorId });
    const evidence = await client.query(`SELECT 1 FROM bms_conversations c
      JOIN bms_customer_identities ci ON ci.tenant_id=c.tenant_id AND ci.customer_id=c.customer_id
        AND ci.channel='line' AND c.customer_ref=ci.external_ref
      JOIN bms_messages m ON m.tenant_id=c.tenant_id AND m.conversation_id=c.id
        AND m.direction='IN' AND m.sender='customer' AND m.id=$4 AND m.body=ANY($6::text[])
      JOIN bms_messages prompt ON prompt.tenant_id=c.tenant_id AND prompt.conversation_id=c.id
        AND prompt.direction='OUT' AND prompt.sender LIKE 'staff:%'
        AND prompt.meta->>'status' IN ('SENT','DELIVERED','READ')
        AND prompt.meta->>'simulated' IS DISTINCT FROM 'true'
        AND prompt.body=ANY($5::text[])
        AND prompt.id<m.id AND prompt.created_at<=m.created_at
      WHERE c.tenant_id=$1 AND c.id=$2 AND c.customer_id=$3 AND c.channel='line'
        AND c.customer_ref NOT LIKE 'FAKE-%' AND m.created_at>=now()-interval '30 days'
        AND prompt.created_at>=now()-interval '30 days'
      LIMIT 1`,
      [input.tenantId, input.conversationId, input.customerId, messageId,
        [...RETENTION_MARKETING_CONSENT_POLICY.prompts], [...RETENTION_MARKETING_CONSENT_POLICY.replies]]);
    if (!evidence.rowCount) { await client.query("ROLLBACK"); return { status: "EVIDENCE_NOT_FOUND" }; }
    const customer = await client.query<any>(`SELECT followup_opt_out FROM bms_customers
      WHERE tenant_id=$1 AND id=$2 AND deleted_at IS NULL FOR UPDATE`, [input.tenantId, input.customerId]);
    if (!customer.rows[0] || customer.rows[0].followup_opt_out) {
      await client.query("ROLLBACK"); return { status: "OPTED_OUT" };
    }
    await client.query(`INSERT INTO bms_retention_marketing_consents
      (tenant_id,customer_id,channel,status,evidence_ref,consent_version,recorded_by)
      VALUES($1,$2,'line','GRANTED',$3,$4,$5)
      ON CONFLICT (tenant_id,customer_id,channel) DO UPDATE SET
        status='GRANTED',evidence_ref=EXCLUDED.evidence_ref,consent_version=EXCLUDED.consent_version,
        recorded_by=EXCLUDED.recorded_by,recorded_at=now(),revoked_at=NULL`,
      [input.tenantId, input.customerId, `v2:${input.conversationId}:${messageId}`, input.consentVersion, input.actorId]);
    await client.query(`INSERT INTO bms_audit_log(tenant_id,actor,action,target,meta)
      VALUES($1,$2,'retention.marketing_consent_record',$3,$4::jsonb)`,
      [input.tenantId, input.actorId, input.customerId, JSON.stringify({ channel: "line", evidenceConversationId: input.conversationId, evidenceMessageId: messageId, version: input.consentVersion })]);
    await client.query("COMMIT");
    return { status: "GRANTED" };
  } catch (error) { try { await client.query("ROLLBACK"); } catch {} throw error; }
  finally { client.release(); }
}

export async function revokeRetentionMarketingConsent(input: { tenantId: string; customerId: string; actor: string; reason: string }) {
  if (!UUID.test(input.customerId) || !String(input.reason ?? "").trim()) return { status: "INVALID_INPUT" };
  const client = await getClient();
  try {
    await beginTenantTx(client, input.tenantId);
    await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 932))`, [JSON.stringify([input.tenantId, input.customerId])]);
    const customer = await client.query(`UPDATE bms_customers SET followup_opt_out=true,updated_at=now()
      WHERE tenant_id=$1 AND id=$2 RETURNING id`, [input.tenantId, input.customerId]);
    if (!customer.rowCount) { await client.query("ROLLBACK"); return { status: "NOT_FOUND" }; }
    await client.query(`UPDATE bms_retention_marketing_consents SET status='REVOKED',revoked_at=now()
      WHERE tenant_id=$1 AND customer_id=$2 AND channel='line'`, [input.tenantId, input.customerId]);
    await client.query(`UPDATE bms_retention_campaign_recipients SET status='SUPPRESSED',suppression_reason='OPTED_OUT',updated_at=now()
      WHERE tenant_id=$1 AND customer_id=$2 AND status IN ('ELIGIBLE','QUEUED')`, [input.tenantId, input.customerId]);
    await client.query(`INSERT INTO bms_audit_log(tenant_id,actor,action,target,meta)
      VALUES($1,$2,'retention.marketing_opt_out',$3,$4::jsonb)`,
      [input.tenantId, input.actor, input.customerId, JSON.stringify({ channel: "line", reason: input.reason })]);
    await client.query("COMMIT");
    return { status: "REVOKED" };
  } catch (error) { try { await client.query("ROLLBACK"); } catch {} throw error; }
  finally { client.release(); }
}

/** Links stay valid for a year. If staff merged the customer since, the choice belongs to the kept record. */
async function currentCustomerId(tenantId: string, customerId: string): Promise<string> {
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId);
    const found = await client.query<{ id: string }>(`WITH RECURSIVE chain AS (
        SELECT $2::text AS id,0 AS depth
        UNION ALL
        SELECT merge.target,chain.depth+1 FROM chain JOIN bms_audit_log merge
          ON merge.tenant_id=$1 AND merge.action='customer.merge' AND merge.meta->>'mergedId'=chain.id
        WHERE chain.depth<20)
      SELECT id FROM chain ORDER BY depth DESC LIMIT 1`, [tenantId, customerId]);
    await client.query("COMMIT");
    return UUID.test(found.rows[0]?.id ?? "") ? found.rows[0].id : customerId;
  } catch (error) { try { await client.query("ROLLBACK"); } catch {} throw error; }
  finally { client.release(); }
}

export async function optOutRetentionByToken(token: unknown) {
  const payload = readCustomerToken("retention-optout-v1", token);
  if (!payload || !UUID.test(String(payload.tenantId ?? "")) || !UUID.test(String(payload.customerId ?? "")) || payload.channel !== "line") return { status: "INVALID_TOKEN" };
  const tenantId = String(payload.tenantId);
  return revokeRetentionMarketingConsent({ tenantId, customerId: await currentCustomerId(tenantId, String(payload.customerId)), actor: "customer:opt-out", reason: "signed_link" });
}

async function memberMatchesTargetTier(client: PoolClient, tenantId: string, customerId: string, targetTierIds: string[] | null) {
  if (!targetTierIds?.length) return true;
  const result = await client.query(`SELECT 1 FROM bms_customers c
    JOIN bms_membership_tiers t ON t.tenant_id=c.tenant_id AND t.id=c.tier_id AND t.active
    WHERE c.tenant_id=$1 AND c.id=$2 AND c.member_no IS NOT NULL AND c.tier_id=ANY($3::uuid[])`,
  [tenantId, customerId, targetTierIds]);
  return Boolean(result.rowCount);
}

async function campaignReferencesActive(client: PoolClient, tenantId: string, couponId: string | null, promotionIds: string[], effectiveNow = false) {
  if (couponId) {
    const coupon = await client.query(`SELECT 1 FROM bms_coupons WHERE tenant_id=$1 AND id=$2 AND active
      AND (NOT $3::boolean OR ((starts_at IS NULL OR starts_at<=now()) AND (expires_at IS NULL OR expires_at>now())))`,
      [tenantId, couponId, effectiveNow]);
    if (!coupon.rowCount) return false;
  }
  if (promotionIds.length) {
    const promos = await client.query(`SELECT count(*)::int AS count FROM bms_product_promotions
      WHERE tenant_id=$1 AND id=ANY($2::bigint[]) AND active
        AND (NOT $3::boolean OR ((starts_at IS NULL OR starts_at<=now()) AND (ends_at IS NULL OR ends_at>now())))`,
      [tenantId, promotionIds, effectiveNow]);
    if (Number(promos.rows[0]?.count ?? 0) !== promotionIds.length) return false;
  }
  return true;
}

export async function previewRetentionCampaignAudience(tenantId: string, maxRecipients = 100, targetSegments?: string[] | null,
  targetMembershipTierIds?: string[] | null, audienceFilter?: RetentionAudienceFilter | null) {
  const filter = normalizeRetentionAudienceFilter(audienceFilter ?? null);
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId);
    await requirePackageFeature(tenantId, "RETENTION_ENGINE", client);
    const period = periodKey();
    const segmentRows = await client.query<{ rfm_segment: string }>(`SELECT DISTINCT rfm_segment FROM bms_retention_cases
      WHERE tenant_id=$1 AND period_key=$2 ORDER BY rfm_segment`, [tenantId, period]);
    const availableSegments = segmentRows.rows.map(row => row.rfm_segment);
    const { selected: selectedSegments, invalid: invalidTargetSegments } = resolveRetentionCampaignSegments(targetSegments ?? null, availableSegments);
    const selected = targetSegments == null ? null : selectedSegments;
    const tierRows = await client.query<{ id: string; code: string; name: string }>(`SELECT id,code,name FROM bms_membership_tiers
      WHERE tenant_id=$1 AND active ORDER BY sort_order,code`, [tenantId]);
    const availableTiers = tierRows.rows.map(row => row.id);
    const { selected: selectedTiers, invalid: invalidTargetMembershipTierIds } =
      resolveRetentionCampaignTiers(targetMembershipTierIds ?? null, availableTiers);
    const selectedTierIds = targetMembershipTierIds == null ? null : selectedTiers;
    const cases = await client.query<any>(`SELECT rc.id,rc.customer_id,rc.cohort,rc.status,rc.rfm_segment,rc.risk_score
      FROM bms_retention_cases rc WHERE rc.tenant_id=$1 AND rc.period_key=$2 AND rc.status IN ('NEW','ACCEPTED')
        AND ($3::text[] IS NULL OR rc.rfm_segment=ANY($3::text[]))
        AND ($4::uuid[] IS NULL OR EXISTS (SELECT 1 FROM bms_customers c WHERE c.tenant_id=rc.tenant_id
          AND c.id=rc.customer_id AND c.member_no IS NOT NULL AND c.tier_id=ANY($4::uuid[])))
        AND ${audienceFilterSql(5)}
      ORDER BY rc.risk_score DESC,rc.id LIMIT 500`, [tenantId, period, selected, selectedTierIds, ...audienceFilterParams(filter)]);
    const picked = cases.rows.filter(row => row.cohort === "TREATMENT");
    const limit = Math.min(Math.max(maxRecipients, 1), 100);
    const already = picked.length ? await client.query<{ customer_id: string }>(`SELECT customer_id
      FROM bms_retention_campaign_recipients WHERE tenant_id=$1 AND period_key=$2 AND customer_id=ANY($3::uuid[]) AND status<>'CANCELLED'`,
      [tenantId, period, picked.map(row => row.customer_id)]) : { rows: [] };
    const alreadyClaimed = new Set(already.rows.map(row => row.customer_id));
    const eligibility = await eligibilityForCustomersInTx(client, tenantId, picked.map(row => row.customer_id));
    // The recipient limit counts people who can be contacted: a customer without consent takes no place.
    let eligibleCount = 0, suppressedCount = 0;
    const decisions = [];
    for (const row of picked) {
      const found = eligibility.get(row.customer_id);
      const reason = alreadyClaimed.has(row.customer_id) ? "ALREADY_CAMPAIGNED"
        : !found ? "CUSTOMER_UNAVAILABLE" : found.ok ? null : found.reason;
      if (reason ? ++suppressedCount > 100 : ++eligibleCount > limit) continue;
      decisions.push({ caseId: row.id, customerId: row.customer_id, segment: row.rfm_segment,
        riskScore: row.risk_score, eligible: !reason, reason });
    }
    await client.query("COMMIT");
    return { periodKey: period, segments: availableSegments, selectedSegments: selected ?? availableSegments, invalidTargetSegments,
      selectedMembershipTierIds: selectedTierIds ?? [], invalidTargetMembershipTierIds, audienceFilter: filter,
      treatmentCount: picked.length, holdoutCount: cases.rows.filter(row => row.cohort === "HOLDOUT").length,
      holdoutCaseIds: cases.rows.filter(row => row.cohort === "HOLDOUT").map(row => row.id as string),
      eligibleCount: Math.min(eligibleCount, limit), suppressedCount,
      truncated: cases.rows.length >= 500, decisions };
  } catch (error) { try { await client.query("ROLLBACK"); } catch {} throw error; }
  finally { client.release(); }
}

export async function createRetentionCampaignDraft(input: {
  tenantId: string; actorId: string; title: string; messageBody: string; maxRecipients: number; requestKey: string;
  plannedBudget?: string | null; scheduledStartAt?: string | null; scheduledEndAt?: string | null;
  targetSegments?: string[] | null; targetMembershipTierIds?: string[] | null; linkedCouponId?: string | null;
  linkedPromotionIds?: string[] | null; plannedChannels?: string[] | null;
  audienceFilter?: unknown; issueLinkedCoupon?: boolean | null;
}) {
  const title = String(input.title ?? "").trim();
  const body = String(input.messageBody ?? "").trim();
  if (title.length < 3 || title.length > 120 || body.length < 10 || body.length > 900 ||
      !Number.isSafeInteger(input.maxRecipients) || input.maxRecipients < 1 || input.maxRecipients > 100 ||
      !UUID.test(input.requestKey) || /\bhttps?:\/\//i.test(body)) return { status: "INVALID_INPUT" };
  let planning: ReturnType<typeof normalizeRetentionCampaignPlan>;
  try { planning = normalizeRetentionCampaignPlan(input); }
  catch { return { status: "INVALID_INPUT" }; }
  let audienceFilter: RetentionAudienceFilter;
  try { audienceFilter = normalizeRetentionAudienceFilter(input.audienceFilter ?? null); }
  catch { return { status: "INVALID_AUDIENCE_FILTER" }; }
  const issueLinkedCoupon = input.issueLinkedCoupon === true;
  if (issueLinkedCoupon && !planning.linkedCouponId) return { status: "INVALID_INPUT" };
  // Links stay excluded from the body; a linked coupon reaches the customer through the wallet.
  const audience = await previewRetentionCampaignAudience(input.tenantId, input.maxRecipients, planning.targetSegments,
    planning.targetMembershipTierIds, audienceFilter);
  // Older drafts hashed without the two new fields; keep their replay identity unchanged.
  const requestHash = digest({ title, body, maxRecipients: input.maxRecipients, ...planning,
    ...(issueLinkedCoupon || JSON.stringify(audienceFilter) !== JSON.stringify(normalizeRetentionAudienceFilter(null))
      ? { audienceFilter, issueLinkedCoupon } : {}) });
  const client = await getClient();
  try {
    await beginTenantTx(client, input.tenantId, { editorId: input.actorId });
    await requirePackageFeature(input.tenantId, "RETENTION_ENGINE", client);
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 961))", [
      JSON.stringify(["retention-campaign-draft", input.tenantId, input.requestKey]),
    ]);
    const existing = await client.query<any>(`SELECT id,payload_hash,status FROM bms_retention_campaigns
      WHERE tenant_id=$1 AND request_key=$2 FOR UPDATE`, [input.tenantId, input.requestKey]);
    if (existing.rows[0]) {
      await client.query("COMMIT");
      return existing.rows[0].payload_hash === requestHash
        ? { status: existing.rows[0].status === "CANCELLED" ? "CANCELLED" : "DRAFT", campaignId: existing.rows[0].id, replayed: true }
        : { status: "IDEMPOTENCY_CONFLICT" };
    }
    if (audience.invalidTargetSegments.length) {
      await client.query("ROLLBACK"); return { status: "INVALID_SEGMENTS" };
    }
    if (audience.invalidTargetMembershipTierIds.length) {
      await client.query("ROLLBACK"); return { status: "INVALID_MEMBERSHIP_TIERS" };
    }
    if (!(await campaignReferencesActive(client, input.tenantId, planning.linkedCouponId, planning.linkedPromotionIds))) {
      await client.query("ROLLBACK"); return { status: "PLANNING_REFERENCE_UNAVAILABLE" };
    }
    const campaign = await client.query<{ id: string }>(`INSERT INTO bms_retention_campaigns
      (tenant_id,title,message_body,period_key,max_recipients,created_by,request_key,payload_hash,
        planned_budget_minor,scheduled_start_at,scheduled_end_at,target_segments,target_membership_tier_ids,
        linked_coupon_id,linked_promotion_ids,planned_channels,audience_filter,issue_linked_coupon)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::text[],$13::uuid[],$14::uuid,$15::bigint[],$16::text[],$17::jsonb,$18) RETURNING id`,
      [input.tenantId, title, body, audience.periodKey, input.maxRecipients, input.actorId, input.requestKey, requestHash,
        planning.plannedBudgetMinor, planning.scheduledStartAt, planning.scheduledEndAt, audience.selectedSegments,
        // No tier filter is stored as '{}' (column is NOT NULL); null here used to fail every untiered draft.
        planning.targetMembershipTierIds ?? [], planning.linkedCouponId, planning.linkedPromotionIds, planning.plannedChannels,
        JSON.stringify(audienceFilter), issueLinkedCoupon]);
    const campaignId = campaign.rows[0].id;
    // Only people who can be contacted take this month's one place. Someone without consent today
    // may give it next week and must still be reachable.
    for (const decision of audience.decisions.filter(row => row.eligible)) await client.query(`INSERT INTO bms_retention_campaign_recipients
      (tenant_id,campaign_id,case_id,customer_id,period_key,status,suppression_reason)
      VALUES($1,$2,$3,$4,$5,$6,$7)`, [input.tenantId, campaignId, decision.caseId, decision.customerId,
      audience.periodKey, "ELIGIBLE", null]);
    await client.query(`INSERT INTO bms_retention_campaign_events(tenant_id,campaign_id,event_type,actor,detail)
      VALUES($1,$2,'DRAFT_CREATED',$3,$4::jsonb)`, [input.tenantId, campaignId, input.actorId,
      JSON.stringify({ eligible: audience.eligibleCount, suppressed: audience.suppressedCount, holdout: audience.holdoutCount,
        targetSegments: audience.selectedSegments, plannedChannels: planning.plannedChannels, plannedBudgetMinor: planning.plannedBudgetMinor,
        targetMembershipTierIds: planning.targetMembershipTierIds, linkedCouponId: planning.linkedCouponId,
        linkedPromotionIds: planning.linkedPromotionIds, scheduledStartAt: planning.scheduledStartAt, scheduledEndAt: planning.scheduledEndAt,
        audienceFilter, issueLinkedCoupon,
        // The control group as it was when the audience was chosen. Purchase filters cannot be re-run
        // later: the purchases being measured would change who matches.
        holdoutCaseIds: audience.holdoutCaseIds })]);
    await client.query(`INSERT INTO bms_audit_log(tenant_id,actor,action,target,meta)
      VALUES($1,$2,'retention.campaign_draft',$3,$4::jsonb)`, [input.tenantId, input.actorId, campaignId,
      JSON.stringify({ period: audience.periodKey, eligible: audience.eligibleCount, holdout: audience.holdoutCount })]);
    await client.query("COMMIT");
    return { status: "DRAFT", campaignId, replayed: false };
  } catch (error: any) {
    try { await client.query("ROLLBACK"); } catch {}
    if (error?.code === "23505") return { status: "PERIOD_CONFLICT" };
    throw error;
  } finally { client.release(); }
}

export async function approveRetentionCampaign(input: { tenantId: string; actorId: string; campaignId: string; expectedVersion: number; confirmed: boolean }) {
  if (!input.confirmed || !UUID.test(input.campaignId) || !Number.isSafeInteger(input.expectedVersion)) return { status: "INVALID_INPUT" };
  const client = await getClient();
  try {
    await beginTenantTx(client, input.tenantId, { editorId: input.actorId });
    await requirePackageFeature(input.tenantId, "RETENTION_ENGINE", client);
    const found = await client.query<any>(`SELECT status,version,period_key,scheduled_start_at,scheduled_end_at,planned_channels,
        target_membership_tier_ids,linked_coupon_id,linked_promotion_ids FROM bms_retention_campaigns
      WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [input.tenantId, input.campaignId]);
    const row = found.rows[0];
    if (!row) { await client.query("ROLLBACK"); return { status: "NOT_FOUND" }; }
    if (row.status !== "DRAFT" || Number(row.version) !== input.expectedVersion || row.period_key !== periodKey()
        || (row.scheduled_end_at && new Date(row.scheduled_end_at).getTime() <= Date.now())) {
      await client.query("ROLLBACK"); return { status: "STALE" };
    }
    if (!row.planned_channels?.includes("LINE")) {
      await client.query("ROLLBACK"); return { status: "LINE_NOT_PLANNED" };
    }
    if (!(await campaignReferencesActive(client, input.tenantId, row.linked_coupon_id, row.linked_promotion_ids ?? []))) {
      await client.query("ROLLBACK"); return { status: "PLANNING_REFERENCE_UNAVAILABLE" };
    }
    const recipients = await client.query<any>(`SELECT r.id,r.customer_id,rc.cohort,rc.status case_status,rc.period_key
      FROM bms_retention_campaign_recipients r JOIN bms_retention_cases rc
        ON rc.tenant_id=r.tenant_id AND rc.id=r.case_id
      WHERE r.tenant_id=$1 AND r.campaign_id=$2 AND r.status='ELIGIBLE' FOR UPDATE OF r`, [input.tenantId, input.campaignId]);
    let queued = 0;
    for (const recipient of recipients.rows) {
      const decision = recipient.cohort === "TREATMENT" && recipient.period_key === row.period_key &&
        ["NEW", "ACCEPTED"].includes(recipient.case_status)
        ? await eligibilityInTx(client, input.tenantId, recipient.customer_id)
        : { ok: false as const, reason: "CASE_CHANGED" };
      if (!decision.ok && SHOP_REASONS.has(decision.reason)) {
        await client.query("ROLLBACK"); return { status: decision.reason };
      }
      const tierMatches = decision.ok && await memberMatchesTargetTier(client, input.tenantId, recipient.customer_id,
        row.target_membership_tier_ids?.length ? row.target_membership_tier_ids : null);
      await client.query(`UPDATE bms_retention_campaign_recipients SET status=$3,suppression_reason=$4,updated_at=now()
        WHERE tenant_id=$1 AND id=$2`, [input.tenantId, recipient.id, decision.ok && tierMatches ? "QUEUED" : "SUPPRESSED",
        !decision.ok ? decision.reason : tierMatches ? null : "MEMBERSHIP_TIER_CHANGED"]);
      if (decision.ok && tierMatches) queued++;
    }
    await client.query(`UPDATE bms_retention_campaigns SET status='APPROVED',version=version+1,
      approved_by=$3,approved_at=now(),updated_at=now() WHERE tenant_id=$1 AND id=$2`,
      [input.tenantId, input.campaignId, input.actorId]);
    await client.query(`INSERT INTO bms_retention_campaign_events(tenant_id,campaign_id,event_type,actor,detail)
      VALUES($1,$2,'APPROVED',$3,$4::jsonb)`, [input.tenantId, input.campaignId, input.actorId, JSON.stringify({ queued })]);
    await client.query(`INSERT INTO bms_audit_log(tenant_id,actor,action,target,meta)
      VALUES($1,$2,'retention.campaign_approve',$3,$4::jsonb)`, [input.tenantId, input.actorId, input.campaignId, JSON.stringify({ queued })]);
    await client.query("COMMIT");
    return { status: "APPROVED", queued };
  } catch (error) { try { await client.query("ROLLBACK"); } catch {} throw error; }
  finally { client.release(); }
}

/**
 * Gives a draft's customers their place in the month back. A draft has never sent anything; once approved,
 * a campaign may have, so it can only be paused.
 */
export async function cancelRetentionCampaignDraft(input: { tenantId: string; actorId: string; campaignId: string; confirmed: boolean }) {
  if (!input.confirmed || !UUID.test(input.campaignId)) return { status: "INVALID_INPUT" };
  const client = await getClient();
  try {
    await beginTenantTx(client, input.tenantId, { editorId: input.actorId });
    const changed = await client.query(`UPDATE bms_retention_campaigns SET status='CANCELLED',version=version+1,updated_at=now()
      WHERE tenant_id=$1 AND id=$2 AND status='DRAFT' RETURNING id`, [input.tenantId, input.campaignId]);
    if (!changed.rowCount) { await client.query("ROLLBACK"); return { status: "INVALID_STATE" }; }
    const released = (await client.query(`UPDATE bms_retention_campaign_recipients SET status='CANCELLED',updated_at=now()
      WHERE tenant_id=$1 AND campaign_id=$2`, [input.tenantId, input.campaignId])).rowCount ?? 0;
    await client.query(`INSERT INTO bms_retention_campaign_events(tenant_id,campaign_id,event_type,actor,detail)
      VALUES($1,$2,'CANCELLED',$3,$4::jsonb)`, [input.tenantId, input.campaignId, input.actorId, JSON.stringify({ released })]);
    await client.query(`INSERT INTO bms_audit_log(tenant_id,actor,action,target,meta)
      VALUES($1,$2,'retention.campaign_cancel',$3,$4::jsonb)`, [input.tenantId, input.actorId, input.campaignId, JSON.stringify({ released })]);
    await client.query("COMMIT");
    return { status: "CANCELLED" };
  } catch (error) { try { await client.query("ROLLBACK"); } catch {} throw error; }
  finally { client.release(); }
}

export async function pauseRetentionCampaign(input: { tenantId: string; actorId: string; campaignId: string; confirmed: boolean }) {
  if (!input.confirmed || !UUID.test(input.campaignId)) return { status: "INVALID_INPUT" };
  const client = await getClient();
  try {
    await beginTenantTx(client, input.tenantId, { editorId: input.actorId });
    const changed = await client.query(`UPDATE bms_retention_campaigns SET status='PAUSED',version=version+1,updated_at=now()
      WHERE tenant_id=$1 AND id=$2 AND status='APPROVED' RETURNING id`, [input.tenantId, input.campaignId]);
    if (!changed.rowCount) { await client.query("ROLLBACK"); return { status: "INVALID_STATE" }; }
    await client.query(`INSERT INTO bms_retention_campaign_events(tenant_id,campaign_id,event_type,actor)
      VALUES($1,$2,'PAUSED',$3)`, [input.tenantId, input.campaignId, input.actorId]);
    await client.query(`INSERT INTO bms_audit_log(tenant_id,actor,action,target) VALUES($1,$2,'retention.campaign_pause',$3)`,
      [input.tenantId, input.actorId, input.campaignId]);
    await client.query("COMMIT");
    return { status: "PAUSED" };
  } catch (error) { try { await client.query("ROLLBACK"); } catch {} throw error; }
  finally { client.release(); }
}

export async function listRetentionCampaigns(tenantId: string, limit = 50) {
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId);
    const rows = await client.query<any>(`SELECT c.id,c.title,c.message_body,c.period_key,c.channel,c.status,c.version,
      c.max_recipients,c.planned_budget_minor,c.scheduled_start_at,c.scheduled_end_at,c.target_segments,
      c.target_membership_tier_ids,c.linked_coupon_id,c.linked_promotion_ids,c.planned_channels,
      c.audience_filter,c.issue_linked_coupon,c.created_by,
      c.created_at,c.approved_at,
      COUNT(r.id)::int recipient_count,
      COUNT(r.id) FILTER(WHERE r.status='QUEUED')::int queued_count,
      COUNT(r.id) FILTER(WHERE r.status='SENT_TO_PROVIDER')::int sent_count,
      COUNT(r.id) FILTER(WHERE r.status='SUPPRESSED')::int suppressed_count,
      COUNT(r.id) FILTER(WHERE r.status='UNCERTAIN')::int uncertain_count
      FROM bms_retention_campaigns c LEFT JOIN bms_retention_campaign_recipients r
        ON r.tenant_id=c.tenant_id AND r.campaign_id=c.id
      WHERE c.tenant_id=$1 GROUP BY c.id ORDER BY c.created_at DESC LIMIT $2`, [tenantId, Math.min(Math.max(limit, 1), 100)]);
    await client.query("COMMIT");
    return rows.rows;
  } catch (error) { try { await client.query("ROLLBACK"); } catch {} throw error; }
  finally { client.release(); }
}

export async function listRetentionCampaignRecipients(tenantId: string, campaignId: string, limit = 100) {
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId);
    const rows = await client.query<any>(`SELECT id,case_id,customer_id,status,suppression_reason,
      provider_message_id,attempted_at,sent_at,coupon_issue_status FROM bms_retention_campaign_recipients
      WHERE tenant_id=$1 AND campaign_id=$2 ORDER BY id LIMIT $3`, [tenantId, campaignId, Math.min(Math.max(limit,1),100)]);
    await client.query("COMMIT"); return rows.rows;
  } catch (error) { try { await client.query("ROLLBACK"); } catch {} throw error; }
  finally { client.release(); }
}

/**
 * After a customer merge one person can have two cases for the month: the second stays with the merged
 * record as evidence. If either is a holdout or already handled, this person gets no message.
 */
const OTHER_CASE_BLOCKS = `EXISTS(SELECT 1 FROM bms_retention_cases other WHERE other.tenant_id=r.tenant_id
        AND other.period_key=rc.period_key AND other.id<>rc.id AND (other.cohort<>'TREATMENT' OR other.status NOT IN ('NEW','ACCEPTED'))
        AND other.customer_id::text IN (WITH RECURSIVE same_person(id) AS (
          SELECT r.customer_id::text UNION SELECT merge.meta->>'mergedId' FROM same_person JOIN bms_audit_log merge
            ON merge.tenant_id=r.tenant_id AND merge.action='customer.merge' AND merge.target=same_person.id)
          SELECT id FROM same_person)) other_case_blocks`;

export async function dispatchRetentionCampaignRecipient(input: {
  tenantId: string; actorId: string; recipientId: string; confirmed: boolean;
}, transport: typeof deliverToChannelTracked = deliverToChannelTracked) {
  if (!input.confirmed || !UUID.test(input.recipientId)) return { status: "INVALID_INPUT" };
  if (!sendEnabled(input.tenantId)) return { status: "SEND_DISABLED" };
  const client = await getClient();
  let recipient: any;
  try {
    await beginTenantTx(client, input.tenantId, { editorId: input.actorId });
    const found = await client.query<any>(`SELECT r.id,r.campaign_id,r.case_id,r.customer_id,r.status,c.message_body,c.status campaign_status,c.planned_channels,
      c.issue_linked_coupon,
      c.period_key campaign_period,c.scheduled_start_at,c.scheduled_end_at,c.target_membership_tier_ids,
      c.linked_coupon_id,c.linked_promotion_ids,rc.period_key case_period,rc.cohort,rc.status case_status,${OTHER_CASE_BLOCKS}
      FROM bms_retention_campaign_recipients r JOIN bms_retention_campaigns c
        ON c.tenant_id=r.tenant_id AND c.id=r.campaign_id
      JOIN bms_retention_cases rc ON rc.tenant_id=r.tenant_id AND rc.id=r.case_id
      WHERE r.tenant_id=$1 AND r.id=$2 FOR UPDATE OF r`, [input.tenantId, input.recipientId]);
    recipient = found.rows[0];
    if (!recipient || recipient.status !== "QUEUED" || recipient.campaign_status !== "APPROVED") {
      await client.query("ROLLBACK"); return { status: "NOT_QUEUED" };
    }
    if (!recipient.planned_channels?.includes("LINE")) {
      await client.query("ROLLBACK"); return { status: "LINE_NOT_PLANNED" };
    }
    const now = Date.now();
    if ((recipient.scheduled_start_at && new Date(recipient.scheduled_start_at).getTime() > now)
        || (recipient.scheduled_end_at && new Date(recipient.scheduled_end_at).getTime() <= now)) {
      await client.query("ROLLBACK"); return { status: "OUTSIDE_SCHEDULE" };
    }
    const eligibility = !recipient.other_case_blocks && recipient.cohort === "TREATMENT" && recipient.case_period === recipient.campaign_period &&
      ["NEW", "ACCEPTED"].includes(recipient.case_status)
      ? await eligibilityInTx(client, input.tenantId, recipient.customer_id)
      : { ok: false as const, reason: "CASE_CHANGED" };
    const tierMatches = eligibility.ok && await memberMatchesTargetTier(client, input.tenantId, recipient.customer_id,
      recipient.target_membership_tier_ids?.length ? recipient.target_membership_tier_ids : null);
    const referencesReady = await campaignReferencesActive(client, input.tenantId, recipient.linked_coupon_id,
      recipient.linked_promotion_ids ?? [], true);
    if (!eligibility.ok || !tierMatches || !referencesReady) {
      const reason = !eligibility.ok ? eligibility.reason : !tierMatches ? "MEMBERSHIP_TIER_CHANGED" : "PLANNING_REFERENCE_UNAVAILABLE";
      if (SHOP_REASONS.has(reason)) { await client.query("ROLLBACK"); return { status: reason }; }
      await client.query(`UPDATE bms_retention_campaign_recipients SET status='SUPPRESSED',suppression_reason=$3,updated_at=now()
        WHERE tenant_id=$1 AND id=$2`, [input.tenantId, recipient.id, reason]);
      await client.query(`INSERT INTO bms_audit_log(tenant_id,actor,action,target,meta)
        VALUES($1,$2,'retention.campaign_send_suppressed',$3,$4::jsonb)`,
        [input.tenantId, input.actorId, recipient.id, JSON.stringify({ reason })]);
      await client.query("COMMIT"); return { status: "SUPPRESSED", reason };
    }
    await client.query(`UPDATE bms_retention_campaign_recipients SET status='SENDING',attempted_at=now(),updated_at=now()
      WHERE tenant_id=$1 AND id=$2`, [input.tenantId, recipient.id]);
    await client.query(`INSERT INTO bms_audit_log(tenant_id,actor,action,target,meta)
      VALUES($1,$2,'retention.campaign_send_attempt',$3,$4::jsonb)`,
      [input.tenantId, input.actorId, recipient.id, JSON.stringify({ campaignId: recipient.campaign_id, channel: "line" })]);
    await client.query("COMMIT");
  } catch (error) { try { await client.query("ROLLBACK"); } catch {} throw error; }
  finally { client.release(); }

  // A session advisory lock coordinates opt-out with the final eligibility read and provider call.
  const lock = await getClient();
  let outcome: ChannelDeliveryResult | null = null;
  let suppression: string | null = null;
  try {
    await lock.query(`SELECT pg_advisory_lock(hashtextextended($1, 932))`, [JSON.stringify([input.tenantId, recipient.customer_id])]);
    await beginTenantTx(lock, input.tenantId);
    const eligibility = await eligibilityInTx(lock, input.tenantId, recipient.customer_id);
    const current = await lock.query<any>(`SELECT c.status,c.planned_channels,c.scheduled_start_at,c.scheduled_end_at,c.target_membership_tier_ids,
        c.linked_coupon_id,c.linked_promotion_ids,rc.cohort,rc.status case_status,rc.period_key case_period,${OTHER_CASE_BLOCKS}
      FROM bms_retention_campaigns c JOIN bms_retention_campaign_recipients r
        ON r.tenant_id=c.tenant_id AND r.campaign_id=c.id
      JOIN bms_retention_cases rc ON rc.tenant_id=r.tenant_id AND rc.id=r.case_id
      WHERE c.tenant_id=$1 AND c.id=$2 AND r.id=$3 AND rc.period_key=c.period_key`,
      [input.tenantId, recipient.campaign_id, recipient.id]);
    const currentRow = current.rows[0];
    const tierMatches = currentRow ? await memberMatchesTargetTier(lock, input.tenantId, recipient.customer_id,
      currentRow.target_membership_tier_ids?.length ? currentRow.target_membership_tier_ids : null) : false;
    const referencesReady = currentRow ? await campaignReferencesActive(lock, input.tenantId, currentRow.linked_coupon_id ?? null,
      currentRow.linked_promotion_ids ?? [], true) : false;
    await lock.query("COMMIT");
    // The customer's own reasons first: they end this send for good, a shop problem only postpones it.
    if (!eligibility.ok) suppression = eligibility.reason;
    else if (!currentRow || currentRow.other_case_blocks || currentRow.cohort !== "TREATMENT" || !["NEW", "ACCEPTED"].includes(currentRow.case_status)) suppression = "CASE_CHANGED";
    else if (!tierMatches) suppression = "MEMBERSHIP_TIER_CHANGED";
    else if (!currentRow.planned_channels?.includes("LINE")) suppression = "LINE_NOT_PLANNED";
    else if (!referencesReady) suppression = "PLANNING_REFERENCE_UNAVAILABLE";
    else if (currentRow.status !== "APPROVED") suppression = "CAMPAIGN_PAUSED";
    else if ((currentRow.scheduled_start_at && new Date(currentRow.scheduled_start_at).getTime() > Date.now())
        || (currentRow.scheduled_end_at && new Date(currentRow.scheduled_end_at).getTime() <= Date.now())) suppression = "OUTSIDE_SCHEDULE";
    else {
      const base = String(process.env.NEXT_PUBLIC_BASE_URL ?? "").replace(/\/$/, "");
      if (!/^https:\/\//.test(base)) suppression = "PUBLIC_URL_UNAVAILABLE";
      else {
        const token = signCustomerToken("retention-optout-v1", { tenantId: input.tenantId,
          customerId: recipient.customer_id, channel: "line", exp: Math.floor(Date.now()/1000)+365*86400 });
        const text = `${recipient.message_body}\n\n${base}/retention/opt-out?t=${encodeURIComponent(token)}`;
        try { outcome = await transport(input.tenantId, "line", eligibility.customerRef, text); }
        catch { outcome = { delivered: false, providerMessageIds: [], uncertain: true }; }
      }
    }
  } catch (error) {
    try { await lock.query("ROLLBACK"); } catch {}
    outcome = { delivered: false, providerMessageIds: [], uncertain: true };
  } finally {
    try { await lock.query(`SELECT pg_advisory_unlock(hashtextextended($1, 932))`, [JSON.stringify([input.tenantId, recipient.customer_id])]); } catch {}
    lock.release();
  }
  if (suppression && SHOP_REASONS.has(suppression)) return releaseUnsentClaim(input, recipient, suppression);
  const finalStatus = suppression ? "SUPPRESSED" : outcome?.uncertain ? "UNCERTAIN"
    : outcome?.delivered ? "SENT_TO_PROVIDER" : "FAILED";
  const finalize = await getClient();
  try {
    await beginTenantTx(finalize, input.tenantId, { editorId: input.actorId });
    const saved = await finalize.query(`UPDATE bms_retention_campaign_recipients
      SET status=$3,suppression_reason=$4,provider_message_id=$5,sent_at=CASE WHEN $3='SENT_TO_PROVIDER' THEN now() ELSE sent_at END,updated_at=now()
      WHERE tenant_id=$1 AND id=$2 AND status='SENDING'`, [input.tenantId, recipient.id, finalStatus, suppression,
      outcome?.providerMessageIds?.[0] ?? null]);
    if (!saved.rowCount) {
      const current = await finalize.query<{ status: string }>(
        `SELECT status FROM bms_retention_campaign_recipients WHERE tenant_id=$1 AND id=$2 FOR UPDATE`,
        [input.tenantId, recipient.id]);
      if (current.rows[0]?.status !== "UNCERTAIN") throw new Error("SEND_STATE_CHANGED");
      // A watchdog already made the result uncertain. Keep that durable state, but retain
      // the late provider evidence for a human to reconcile without a second send.
      await finalize.query(`INSERT INTO bms_retention_campaign_events(tenant_id,campaign_id,recipient_id,event_type,actor,detail)
        VALUES($1,$2,$3,'LATE_PROVIDER_OUTCOME',$4,$5::jsonb)`, [input.tenantId, recipient.campaign_id,
        recipient.id, input.actorId, JSON.stringify({ providerAccepted: outcome?.delivered === true,
          providerMessageId: outcome?.providerMessageIds?.[0] ?? null, attemptedStatus: finalStatus })]);
      await finalize.query(`INSERT INTO bms_audit_log(tenant_id,actor,action,target,meta)
        VALUES($1,$2,'retention.campaign_late_outcome',$3,$4::jsonb)`, [input.tenantId, input.actorId,
        recipient.id, JSON.stringify({ status: "UNCERTAIN", providerAccepted: outcome?.delivered === true })]);
      await finalize.query("COMMIT");
      return { status: "UNCERTAIN", providerAccepted: outcome?.delivered === true, delivered: false };
    }
    let couponIssue: string | null = null;
    if (finalStatus === "SENT_TO_PROVIDER") {
      // The provider accepted the message: this is the contact that the 30-day conversion
      // window counts from. Without it treatment conversions were never attributed.
      await finalize.query(`UPDATE bms_retention_cases SET status='CONTACTED',contacted_at=COALESCE(contacted_at,now()),updated_at=now()
        WHERE tenant_id=$1 AND id=$2 AND status IN ('NEW','ACCEPTED')`, [input.tenantId, recipient.case_id]);
      if (recipient.issue_linked_coupon && recipient.linked_coupon_id) {
        couponIssue = await issueCampaignCouponInTx(finalize, input.tenantId, recipient.customer_id, recipient.linked_coupon_id, input.actorId, recipient.campaign_id);
        await finalize.query(`UPDATE bms_retention_campaign_recipients SET coupon_issue_status=$3 WHERE tenant_id=$1 AND id=$2`,
          [input.tenantId, recipient.id, couponIssue]);
      }
    }
    await finalize.query(`INSERT INTO bms_retention_campaign_events(tenant_id,campaign_id,recipient_id,event_type,actor,detail)
      VALUES($1,$2,$3,$4,$5,$6::jsonb)`, [input.tenantId, recipient.campaign_id, recipient.id,
      finalStatus, input.actorId, JSON.stringify({ providerAccepted: outcome?.delivered === true, providerMessageId: outcome?.providerMessageIds?.[0] ?? null,
        deliveryReceipt: false, suppression, couponIssue })]);
    await finalize.query(`INSERT INTO bms_audit_log(tenant_id,actor,action,target,meta)
      VALUES($1,$2,'retention.campaign_send_outcome',$3,$4::jsonb)`,
      [input.tenantId, input.actorId, recipient.id, JSON.stringify({ status: finalStatus, providerAccepted: outcome?.delivered === true })]);
    await finalize.query("COMMIT");
    return { status: finalStatus, providerAccepted: outcome?.delivered === true, delivered: false };
  } catch (error) { try { await finalize.query("ROLLBACK"); } catch {} throw error; }
  finally { finalize.release(); }
}

/** The provider was never called, so the customer goes back to the queue for the next confirmed send. */
async function releaseUnsentClaim(input: { tenantId: string; actorId: string }, recipient: { id: string; campaign_id: string }, reason: string) {
  const client = await getClient();
  try {
    await beginTenantTx(client, input.tenantId, { editorId: input.actorId });
    // Only this attempt's own claim: one the watchdog already marked uncertain stays for staff to review.
    const released = await client.query(`UPDATE bms_retention_campaign_recipients
      SET status='QUEUED',attempted_at=NULL,updated_at=now()
      WHERE tenant_id=$1 AND id=$2 AND status='SENDING'`, [input.tenantId, recipient.id]);
    if (released.rowCount) {
      await client.query(`INSERT INTO bms_retention_campaign_events(tenant_id,campaign_id,recipient_id,event_type,actor,detail)
        VALUES($1,$2,$3,'SEND_POSTPONED',$4,$5::jsonb)`, [input.tenantId, recipient.campaign_id, recipient.id, input.actorId, JSON.stringify({ reason })]);
      await client.query(`INSERT INTO bms_audit_log(tenant_id,actor,action,target,meta)
        VALUES($1,$2,'retention.campaign_send_postponed',$3,$4::jsonb)`, [input.tenantId, input.actorId, recipient.id, JSON.stringify({ reason })]);
    }
    await client.query("COMMIT");
    return { status: released.rowCount ? reason : "UNCERTAIN", providerAccepted: false, delivered: false };
  } catch (error) { try { await client.query("ROLLBACK"); } catch {} throw error; }
  finally { client.release(); }
}

/** Staff-confirmed batch. Each recipient still makes an independent durable send claim. */
export async function dispatchRetentionCampaignBatch(input: {
  tenantId: string; actorId: string; campaignId: string; confirmed: boolean; limit: number;
}, transport: typeof deliverToChannelTracked = deliverToChannelTracked) {
  if (!input.confirmed || !UUID.test(input.campaignId) || !Number.isSafeInteger(input.limit) ||
      input.limit < 1 || input.limit > 10) return { status: "INVALID_INPUT", results: [] };
  if (!sendEnabled(input.tenantId)) return { status: "SEND_DISABLED", results: [] };
  const client = await getClient();
  let ids: string[];
  try {
    await beginTenantTx(client, input.tenantId);
    const rows = await client.query<{ id: string }>(`SELECT r.id FROM bms_retention_campaign_recipients r
      JOIN bms_retention_campaigns c ON c.tenant_id=r.tenant_id AND c.id=r.campaign_id
      WHERE r.tenant_id=$1 AND r.campaign_id=$2 AND r.status='QUEUED' AND c.status='APPROVED'
        AND c.planned_channels @> ARRAY['LINE']::text[]
        AND (c.scheduled_start_at IS NULL OR c.scheduled_start_at<=now())
        AND (c.scheduled_end_at IS NULL OR c.scheduled_end_at>now())
      ORDER BY r.id LIMIT $3 FOR UPDATE OF r SKIP LOCKED`,
      [input.tenantId, input.campaignId, input.limit]);
    ids = rows.rows.map(row => row.id);
    await client.query("COMMIT");
  } catch (error) { try { await client.query("ROLLBACK"); } catch {} throw error; }
  finally { client.release(); }
  const results = [];
  for (const id of ids) {
    const result = await dispatchRetentionCampaignRecipient({ tenantId: input.tenantId, actorId: input.actorId,
      recipientId: id, confirmed: true }, transport);
    results.push({ recipientId: id, ...result });
    // The same problem would stop everyone after this one, so say what it is instead of "processed".
    if (SHOP_REASONS.has(result.status)) return { status: result.status, results };
  }
  return { status: "PROCESSED", results };
}

export async function reconcileUncertainRetentionSends(input: { tenantId: string; actorId: string; confirmed: boolean }): Promise<{ status: string; count: number }> {
  if (!input.confirmed) return { status: "CONFIRMATION_REQUIRED", count: 0 };
  const client = await getClient();
  try {
    await beginTenantTx(client, input.tenantId, { editorId: input.actorId });
    const changed = await client.query<{ id: string; campaign_id: string }>(`UPDATE bms_retention_campaign_recipients
      SET status='UNCERTAIN',updated_at=now()
      WHERE tenant_id=$1 AND status='SENDING' AND attempted_at<now()-interval '5 minutes'
      RETURNING id,campaign_id`, [input.tenantId]);
    for (const row of changed.rows) await client.query(`INSERT INTO bms_retention_campaign_events
      (tenant_id,campaign_id,recipient_id,event_type,actor,detail)
      VALUES($1,$2,$3,'UNCERTAIN',$4,'{"reason":"stalled_send"}'::jsonb)`,
      [input.tenantId, row.campaign_id, row.id, input.actorId]);
    await client.query(`INSERT INTO bms_audit_log(tenant_id,actor,action,target,meta)
      VALUES($1,$2,'retention.campaign_reconcile_uncertain',NULL,$3::jsonb)`,
      [input.tenantId, input.actorId, JSON.stringify({ count: changed.rowCount ?? 0 })]);
    await client.query("COMMIT"); return { status: "RECONCILED", count: changed.rowCount ?? 0 };
  } catch (error) { try { await client.query("ROLLBACK"); } catch {} throw error; }
  finally { client.release(); }
}

export async function retentionCampaignOutcome(tenantId: string, campaignId: string) {
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId);
    const campaign = await client.query<any>(`SELECT period_key,target_segments FROM bms_retention_campaigns WHERE tenant_id=$1 AND id=$2`, [tenantId, campaignId]);
    if (!campaign.rows[0]) { await client.query("COMMIT"); return null; }
    const result = await client.query<any>(`SELECT rc.cohort,COUNT(*)::int cases,
      COUNT(*) FILTER(WHERE rc.converted_order_id IS NOT NULL AND o.status IN ('PAID','PACKING','SHIPPED','COMPLETED'))::int conversions,
      COALESCE(SUM(o.total_amount) FILTER(WHERE o.status IN ('PAID','PACKING','SHIPPED','COMPLETED','RETURNED')),0) gross,
      COUNT(*) FILTER(WHERE rc.converted_order_id IS NOT NULL AND o.status='RETURNED')::int returned_orders,
      ARRAY_AGG(DISTINCT o.id) FILTER(WHERE o.id IS NOT NULL) AS order_ids
      FROM bms_retention_cases rc LEFT JOIN bms_orders o ON o.tenant_id=rc.tenant_id AND o.id=rc.converted_order_id
      WHERE rc.tenant_id=$1 AND rc.period_key=$2
        AND (cardinality($3::text[])=0 OR rc.rfm_segment=ANY($3::text[]))
      GROUP BY rc.cohort`, [tenantId, campaign.rows[0].period_key, campaign.rows[0].target_segments ?? []]);
    const orderIds = [...new Set(result.rows.flatMap(row => row.order_ids ?? []))] as string[];
    const refunds = await getCompletedMerchandiseRefundsForOrdersInTx(client, tenantId, orderIds);
    await client.query("COMMIT");
    return { cohorts: result.rows.map(row => {
      const amounts = (row.order_ids ?? []).reduce((sum: { total: number; pos: number }, id: string) => {
        const refund = refunds.get(id);
        return { total: sum.total + (refund?.total ?? 0), pos: sum.pos + (refund?.pos ?? 0) };
      }, { total: 0, pos: 0 });
      const { order_ids: _orderIds, ...publicRow } = row;
      const gross = Number(row.gross);
      return { ...publicRow, gross, returnedOrders: Number(row.returned_orders),
        knownPosRefunds: amounts.pos, knownCompletedRefunds: amounts.total,
        netAfterKnownPosRefunds: gross - amounts.pos,
        netAfterKnownCompletedRefunds: gross - amounts.total };
    }), caveat: "Observed cohorts only, limited to the selected RFM segments. Refunds include completed POS allocations and refunded payments; pending or external refunds are excluded. No causal claim." };
  } catch (error) { try { await client.query("ROLLBACK"); } catch {} throw error; }
  finally { client.release(); }
}

/**
 * Assigns the campaign's linked coupon to a recipient after the provider accepted the send.
 * Runs in a savepoint so a coupon problem never undoes the recorded send outcome. A customer
 * who ever held the coupon (any wallet state, including REDEEMED) is not re-issued it.
 */
async function issueCampaignCouponInTx(client: PoolClient, tenantId: string, customerId: string, couponId: string, actorId: string, campaignId: string) {
  await client.query("SAVEPOINT campaign_coupon");
  try {
    const coupon = await client.query<{ code: string }>(`SELECT code FROM bms_coupons WHERE tenant_id=$1 AND id=$2 AND active
      AND (starts_at IS NULL OR starts_at<=now()) AND (expires_at IS NULL OR expires_at>now())`, [tenantId, couponId]);
    if (!coupon.rows[0]) { await client.query("RELEASE SAVEPOINT campaign_coupon"); return "COUPON_UNAVAILABLE"; }
    const held = await client.query(`SELECT 1 FROM bms_customer_coupon_wallet WHERE tenant_id=$1 AND customer_id=$2 AND coupon_id=$3`,
      [tenantId, customerId, couponId]);
    if (held.rowCount) { await client.query("RELEASE SAVEPOINT campaign_coupon"); return "ALREADY_IN_WALLET"; }
    const assigned = await assignCouponToCustomerInTx(client, tenantId, customerId, coupon.rows[0].code,
      { actor: actorId, source: "RETENTION_CAMPAIGN", note: `campaign:${campaignId}` });
    await client.query("RELEASE SAVEPOINT campaign_coupon");
    return assigned ? "ISSUED" : "COUPON_UNAVAILABLE";
  } catch {
    await client.query("ROLLBACK TO SAVEPOINT campaign_coupon");
    await client.query("RELEASE SAVEPOINT campaign_coupon");
    return "FAILED";
  }
}

export const CAMPAIGN_ATTRIBUTION_DAYS = 30;

/** Two campaigns' windows can overlap. A purchase counts once, for the last message before it. */
const NO_LATER_CAMPAIGN = (at: string) => `NOT EXISTS (SELECT 1 FROM bms_retention_campaign_recipients later
          WHERE later.tenant_id=r.tenant_id AND later.customer_id=r.customer_id AND later.status='SENT_TO_PROVIDER'
            AND later.sent_at>r.sent_at AND later.sent_at<${at})`;

/**
 * Per-campaign result, read-only. Counts only recipients whose message the provider accepted,
 * and their first 30 days after `sent_at`: paid orders, revenue (gross and after known refunds),
 * redemptions of the linked coupon and loyalty points earned/redeemed. The holdout row is the
 * same-period, same-segment control from the retention engine. Observational, not causal.
 */
export async function retentionCampaignAttribution(tenantId: string, campaignId: string) {
  if (!UUID.test(campaignId)) return null;
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId);
    const campaign = (await client.query<any>(`SELECT id,period_key,target_segments,target_membership_tier_ids,audience_filter,linked_coupon_id,planned_budget_minor
      FROM bms_retention_campaigns WHERE tenant_id=$1 AND id=$2`, [tenantId, campaignId])).rows[0];
    if (!campaign) { await client.query("COMMIT"); return null; }
    const funnel = (await client.query<any>(`SELECT status,COUNT(*)::int n FROM bms_retention_campaign_recipients
      WHERE tenant_id=$1 AND campaign_id=$2 GROUP BY status`, [tenantId, campaignId])).rows;
    const coupons = (await client.query<any>(`SELECT coupon_issue_status,COUNT(*)::int n FROM bms_retention_campaign_recipients
      WHERE tenant_id=$1 AND campaign_id=$2 AND coupon_issue_status IS NOT NULL GROUP BY coupon_issue_status`, [tenantId, campaignId])).rows;
    const orders = (await client.query<any>(`SELECT r.customer_id,o.id order_id,o.total_amount,o.status,o.coupon_id
      FROM bms_retention_campaign_recipients r
      JOIN bms_orders o ON o.tenant_id=r.tenant_id AND o.customer_id=r.customer_id
        AND o.created_at>r.sent_at AND o.created_at<=r.sent_at+($3::int*interval '1 day')
        AND o.status IN ('PAID','PACKING','SHIPPED','COMPLETED','RETURNED')
      WHERE r.tenant_id=$1 AND r.campaign_id=$2 AND r.status='SENT_TO_PROVIDER' AND r.sent_at IS NOT NULL
        AND ${NO_LATER_CAMPAIGN("o.created_at")}
      ORDER BY o.created_at LIMIT 5000`, [tenantId, campaignId, CAMPAIGN_ATTRIBUTION_DAYS])).rows;
    const points = (await client.query<any>(`SELECT
        COALESCE(SUM(l.points) FILTER(WHERE l.kind='EARN'),0)::bigint earned,
        COALESCE(-SUM(l.points) FILTER(WHERE l.kind='REDEEM'),0)::bigint redeemed
      FROM bms_retention_campaign_recipients r JOIN bms_loyalty_ledger l ON l.tenant_id=r.tenant_id AND l.customer_id=r.customer_id
        AND l.created_at>r.sent_at AND l.created_at<=r.sent_at+($3::int*interval '1 day')
      WHERE r.tenant_id=$1 AND r.campaign_id=$2 AND r.status='SENT_TO_PROVIDER' AND r.sent_at IS NOT NULL
        AND ${NO_LATER_CAMPAIGN("l.created_at")}`,
      [tenantId, campaignId, CAMPAIGN_ATTRIBUTION_DAYS])).rows[0];
    const recorded = (await client.query<{ ids: string[] | null }>(`SELECT detail->'holdoutCaseIds' ids FROM bms_retention_campaign_events
      WHERE tenant_id=$1 AND campaign_id=$2 AND event_type='DRAFT_CREATED' ORDER BY id LIMIT 1`, [tenantId, campaignId])).rows[0]?.ids ?? null;
    // Older campaigns recorded no control group. By segment alone it only matches an unfiltered audience.
    const narrowed = campaign.target_membership_tier_ids?.length || !isEmptyAudienceFilter(normalizeRetentionAudienceFilter(campaign.audience_filter));
    const holdout = !recorded && narrowed ? null : (await client.query<any>(`SELECT COUNT(*)::int cases,COUNT(*) FILTER(WHERE status='CONVERTED')::int converted
      FROM bms_retention_cases WHERE tenant_id=$1 AND period_key=$2 AND cohort='HOLDOUT'
        AND CASE WHEN $4::text[] IS NULL THEN cardinality($3::text[])=0 OR rfm_segment=ANY($3::text[]) ELSE id::text=ANY($4::text[]) END`,
      [tenantId, campaign.period_key, campaign.target_segments ?? [], recorded])).rows[0];
    const refunds = await getCompletedMerchandiseRefundsForOrdersInTx(client, tenantId, orders.map(o => o.order_id));
    await client.query("COMMIT");
    const sent = funnel.find(row => row.status === "SENT_TO_PROVIDER")?.n ?? 0;
    const paid = orders.filter(o => o.status !== "RETURNED");
    const buyers = new Set(paid.map(o => o.customer_id)).size;
    const gross = orders.reduce((total, o) => total + Number(o.total_amount), 0);
    const knownRefunds = orders.reduce((total, o) => total + (refunds.get(o.order_id)?.total ?? 0), 0);
    return {
      campaignId, windowDays: CAMPAIGN_ATTRIBUTION_DAYS,
      funnel: funnel.map(row => ({ status: row.status, count: row.n })),
      sent, buyers, conversionRate: sent ? buyers / sent : null, orders: paid.length, returnedOrders: orders.length - paid.length,
      gross, knownRefunds, netAfterKnownRefunds: gross - knownRefunds,
      plannedBudgetMinor: campaign.planned_budget_minor == null ? null : String(campaign.planned_budget_minor),
      linkedCouponRedemptions: campaign.linked_coupon_id ? orders.filter(o => o.coupon_id === campaign.linked_coupon_id && o.status !== "RETURNED").length : null,
      couponIssues: coupons.map(row => ({ status: row.coupon_issue_status, count: row.n })),
      pointsEarned: Number(points?.earned ?? 0), pointsRedeemed: Number(points?.redeemed ?? 0),
      holdout: { cases: holdout?.cases ?? 0, converted: holdout?.converted ?? 0,
        conversionRate: holdout?.cases ? holdout.converted / holdout.cases : null },
      truncated: orders.length >= 5000,
      caveat: "Recipients the provider accepted, first 30 days after send, each purchase counted for the last campaign before it. Provider acceptance is not proof of delivery or reading. Holdout is the same-period control; differences are observational, not causal.",
    };
  } catch (error) { try { await client.query("ROLLBACK"); } catch {} throw error; }
  finally { client.release(); }
}
