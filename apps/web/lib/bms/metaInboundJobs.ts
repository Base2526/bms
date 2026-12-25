import { getClient, query } from "@/lib/db";
import { beginTenantTx } from "./tenant";
import { getChannel } from "./channels";
import { facebookAssistantMode } from "./facebookAssistantMode";
import { syncFacebookPageProfile, syncFacebookUserProfile } from "./facebookProfile";
import { runPipeline } from "./pipeline";
import {
  deliverToChannelTracked,
  flagStuckInboundTurns,
  logConversation,
  logInboundMessage,
  notifyInboxConversationChanged,
  recordAiReplyDelivery,
  type Attachment,
} from "./inbox";
import { fallbackEvidenceQuality } from "./customerAnswerEvidence";
import { recordInboundEvent } from "./channelHealth";
import { reportBmsFailure } from "./failureAlert";
import type { MetaEvent, MetaInboundContext } from "./meta";

const META_CHANNELS = new Set(["facebook", "instagram"]);
const LEASE_MS = 5 * 60_000;
const MAX_ATTEMPTS = 5;

type StoredAttachment = MetaEvent["attachments"][number];

export type MetaInboundJob = {
  id: string;
  tenantId: string;
  channel: "facebook" | "instagram";
  eventId: string;
  externalAccountId: string;
  customerRef: string;
  messageText: string;
  attachments: StoredAttachment[];
  eventMeta: MetaInboundContext;
  attempts: number;
};

function assertChannel(channel: string): asserts channel is MetaInboundJob["channel"] {
  if (!META_CHANNELS.has(channel)) throw new Error("unsupported Meta inbound channel");
}

function boundedEvent(event: MetaEvent): MetaEvent {
  if (!event.eventId || event.eventId.length > 256) throw new Error("invalid Meta event id");
  if (!/^\d{5,32}$/.test(event.externalAccountId)) throw new Error("invalid Meta Page id");
  if (!/^\d{5,64}$/.test(event.senderId)) throw new Error("invalid Meta sender id");
  if (event.text.length > 20_000) throw new Error("Meta message is too long");
  if (event.attachments.length > 10) throw new Error("too many Meta attachments");
  const clean = (value: unknown, max: number) => typeof value === "string" && value.trim()
    ? value.trim().slice(0, max) : undefined;
  const referral = event.meta?.referral ? {
    source: clean(event.meta.referral.source, 80),
    type: clean(event.meta.referral.type, 80),
    ref: clean(event.meta.referral.ref, 500),
    adId: clean(event.meta.referral.adId, 100),
  } : undefined;
  return {
    ...event,
    attachments: event.attachments.map((attachment) => ({
      type: attachment.type?.slice(0, 64) ?? null,
      url: attachment.url?.slice(0, 4096) ?? null,
      title: attachment.title?.slice(0, 500) ?? null,
      mimeType: attachment.mimeType?.slice(0, 255) ?? null,
    })),
    meta: {
      ...(clean(event.meta?.replyToMessageId, 500) ? { replyToMessageId: clean(event.meta?.replyToMessageId, 500) } : {}),
      ...(clean(event.meta?.quickReplyPayload, 500) ? { quickReplyPayload: clean(event.meta?.quickReplyPayload, 500) } : {}),
      ...(clean(event.meta?.postbackPayload, 500) ? { postbackPayload: clean(event.meta?.postbackPayload, 500) } : {}),
      ...(referral && Object.values(referral).some(Boolean) ? { referral } : {}),
    },
  };
}

/** Persist only the bounded message fields the worker needs, never the raw signed payload. */
export async function enqueueMetaInboundEvents(
  tenantId: string,
  channel: string,
  events: MetaEvent[],
): Promise<{ accepted: number; duplicates: number }> {
  assertChannel(channel);
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId);
    let accepted = 0;
    for (const rawEvent of events) {
      const event = boundedEvent(rawEvent);
      const inserted = await client.query(
        `INSERT INTO bms_channel_inbound_jobs
          (tenant_id,channel,external_event_id,external_account_id,customer_ref,message_text,attachments,event_meta)
         VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb)
         ON CONFLICT (tenant_id,channel,external_event_id) DO NOTHING`,
        [tenantId, channel, event.eventId, event.externalAccountId, event.senderId,
          event.text, JSON.stringify(event.attachments), JSON.stringify(event.meta ?? {})],
      );
      accepted += inserted.rowCount ?? 0;
    }
    await client.query("COMMIT");
    return { accepted, duplicates: events.length - accepted };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function claimForTenant(tenantId: string): Promise<MetaInboundJob | null> {
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId);
    // Once the AI/business pipeline starts, an unknown outcome must not be replayed: the first
    // attempt may already have created an order or reserved stock. Surface it for manual review.
    const expired = await client.query(
      `UPDATE bms_channel_inbound_jobs
          SET status='DEAD',lease_until=NULL,completed_at=now(),
              last_error_code=CASE WHEN effects_started_at IS NULL THEN 'ATTEMPTS_EXHAUSTED' ELSE 'UNKNOWN_OUTCOME_AFTER_EFFECTS' END
        WHERE tenant_id=$1 AND status='PROCESSING' AND lease_until<now()
          AND (effects_started_at IS NOT NULL OR attempts>=$2)
        RETURNING id`,
      [tenantId, MAX_ATTEMPTS],
    );
    const selected = await client.query<any>(
      `SELECT id,tenant_id,channel,external_event_id,external_account_id,customer_ref,
              message_text,attachments,event_meta,attempts
         FROM bms_channel_inbound_jobs j
        WHERE tenant_id=$1 AND available_at<=now()
          AND effects_started_at IS NULL
          AND (status IN ('PENDING','FAILED') OR (status='PROCESSING' AND lease_until<now()))
          AND NOT EXISTS (
            SELECT 1 FROM bms_channel_inbound_jobs previous
             WHERE previous.tenant_id=$1 AND previous.channel=j.channel
               AND previous.customer_ref=j.customer_ref
               AND previous.status IN ('PENDING','FAILED','PROCESSING')
               AND (previous.created_at,previous.id)<(j.created_at,j.id)
          )
        ORDER BY created_at,id
        LIMIT 1 FOR UPDATE SKIP LOCKED`,
      [tenantId],
    );
    const row = selected.rows[0];
    if (!row) {
      await client.query("COMMIT");
      if (expired.rowCount) await reportExpiredJobs(tenantId);
      return null;
    }
    await client.query(
      `UPDATE bms_channel_inbound_jobs
          SET status='PROCESSING',attempts=attempts+1,lease_until=now()+($3::int*interval '1 millisecond'),
              last_error_code=NULL
        WHERE tenant_id=$1 AND id=$2`,
      [tenantId, row.id, LEASE_MS],
    );
    await client.query("COMMIT");
    if (expired.rowCount) await reportExpiredJobs(tenantId);
    return {
      id: row.id,
      tenantId: row.tenant_id,
      channel: row.channel,
      eventId: row.external_event_id,
      externalAccountId: row.external_account_id,
      customerRef: row.customer_ref,
      messageText: row.message_text,
      attachments: Array.isArray(row.attachments) ? row.attachments : [],
      eventMeta: row.event_meta && typeof row.event_meta === "object" ? row.event_meta : {},
      attempts: Number(row.attempts) + 1,
    };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function reportExpiredJobs(tenantId: string) {
  await reportBmsFailure({ tenantId, code: "channel.reply_failed", surface: "customer",
    error: "META_INBOUND_UNKNOWN_OUTCOME_REQUIRES_REVIEW" });
}

async function completeJob(job: MetaInboundJob): Promise<void> {
  await updateJob(job, "SUCCEEDED", null, null);
}

/** Returns true when the job waits for another attempt, false when a person must take over. */
async function failJob(job: MetaInboundJob, error: unknown): Promise<boolean> {
  const code = error instanceof Error && /^[A-Z0-9_.:-]{1,120}$/.test(error.message)
    ? error.message
    : "META_INBOUND_PROCESSING_FAILED";
  // Retry only while effects_started_at is empty: nothing reached the Inbox, AI or the provider.
  // After that point an unknown outcome could have committed a business write, so never replay it.
  const retrySeconds = job.attempts < MAX_ATTEMPTS ? 30 * 2 ** (job.attempts - 1) : null;
  return await updateJob(job, retrySeconds === null ? "DEAD" : "FAILED", code, retrySeconds) === "FAILED";
}

async function updateJob(
  job: MetaInboundJob,
  status: "SUCCEEDED" | "FAILED" | "DEAD",
  errorCode: string | null,
  retrySeconds: number | null,
): Promise<string | null> {
  const client = await getClient();
  try {
    await beginTenantTx(client, job.tenantId);
    const updated = await client.query<{ status: string }>(
      `UPDATE bms_channel_inbound_jobs j
          SET status=next.status,lease_until=NULL,last_error_code=$4,
              available_at=CASE WHEN next.status='FAILED' THEN now()+($5::int*interval '1 second') ELSE available_at END,
              completed_at=CASE WHEN next.status='FAILED' THEN NULL ELSE now() END
         FROM (SELECT id,CASE WHEN $3::text='FAILED' AND effects_started_at IS NOT NULL THEN 'DEAD' ELSE $3::text END AS status
                 FROM bms_channel_inbound_jobs WHERE tenant_id=$1 AND id=$2 FOR UPDATE) next
        WHERE j.tenant_id=$1 AND j.id=next.id AND j.status='PROCESSING' AND j.attempts=$6
        RETURNING j.status`,
      [job.tenantId, job.id, status, errorCode, retrySeconds, job.attempts],
    );
    await client.query("COMMIT");
    return updated.rows[0]?.status ?? null;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

function jobAttachments(job: MetaInboundJob): Attachment[] {
  return job.attachments.flatMap((attachment) => {
    if (!attachment?.url) return [];
    const type = (attachment.type ?? "file").toLowerCase();
    return [{
      url: attachment.url,
      name: attachment.title ?? `${type || "attachment"} from Meta`,
      mimeType: attachment.mimeType ?? (type === "image" ? "image/jpeg" : null),
    }];
  });
}

async function syncFacebookProfileBestEffort(job: MetaInboundJob, accessToken: string | null): Promise<void> {
  if (job.channel !== "facebook") return;
  try {
    const [result] = await Promise.all([
      syncFacebookUserProfile(job.tenantId, job.customerRef, accessToken),
      syncFacebookPageProfile(job.tenantId, job.externalAccountId, accessToken).catch((error) => {
        console.warn("[BMS] Facebook Page profile sync failed:", {
          tenantId: job.tenantId,
          error: error instanceof Error ? error.message : "unknown error",
        });
        return { ok: false };
      }),
    ]);
    for (const conversationId of result.conversationIds) {
      notifyInboxConversationChanged(job.tenantId, conversationId, "CONVERSATION_CHANGED");
    }
    if (!result.ok && !result.skipped) {
      console.warn("[BMS] Facebook profile sync failed:", {
        tenantId: job.tenantId,
        status: result.status,
        error: result.error,
      });
    }
  } catch (error) {
    // Profile enrichment is never allowed to turn a verified inbound message into a DEAD job.
    console.warn("[BMS] Facebook profile cache write failed:", {
      tenantId: job.tenantId,
      error: error instanceof Error ? error.message : "unknown error",
    });
  }
}

export async function processMetaInboundJob(job: MetaInboundJob): Promise<void> {
  const cfg = await getChannel(job.tenantId, job.channel);
  if (!cfg?.active || cfg.external_account_id !== job.externalAccountId) {
    throw new Error("META_CHANNEL_DISABLED_OR_REBOUND");
  }
  const effectsClient = await getClient();
  try {
    await beginTenantTx(effectsClient, job.tenantId);
    const claimed = await effectsClient.query(
      `UPDATE bms_channel_inbound_jobs SET effects_started_at=now()
        WHERE tenant_id=$1 AND id=$2 AND status='PROCESSING' AND attempts=$3
          AND lease_until>now() AND effects_started_at IS NULL`,
      [job.tenantId, job.id, job.attempts],
    );
    if (claimed.rowCount !== 1) throw new Error("META_INBOUND_LEASE_LOST");
    await effectsClient.query("COMMIT");
  } catch (error) {
    await effectsClient.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    effectsClient.release();
  }
  const attachments = jobAttachments(job);
  const attachment = attachments[0] ?? null;
  if (!job.messageText || job.attachments.length > 0) {
    const savedConversationId = await logInboundMessage(job.tenantId, job.channel, job.customerRef, {
      body: job.messageText ?? "",
      attachment,
      attachments,
      meta: {
        type: job.attachments[0]?.type ?? "attachment",
        providerMessageId: job.eventId,
        unsupportedForAi: true,
        raw: { attachmentCount: job.attachments.length, ...job.eventMeta },
      },
    });
    if (!savedConversationId) throw new Error("META_INBOUND_PERSIST_FAILED");
    await syncFacebookProfileBestEffort(job, cfg.access_token);
    await recordInboundEvent(job.tenantId, job.channel);
    return;
  }

  let result: Pick<Awaited<ReturnType<typeof runPipeline>>, "reply" | "quality">;
  try {
    const mode = job.channel === "facebook"
      ? facebookAssistantMode(job.tenantId, job.externalAccountId)
      : "shop_commerce";
    result = mode === "bms_presales"
      ? await runPipeline(job.messageText, job.channel, job.tenantId, job.customerRef, { assistantMode: mode })
      : await runPipeline(job.messageText, job.channel, job.tenantId, job.customerRef);
  } catch (error) {
    const fallbackReply = "ขออภัยค่ะ ระบบขัดข้องชั่วคราว รบกวนลองใหม่อีกครั้งในสักครู่นะคะ 🙏";
    await reportBmsFailure({
      tenantId: job.tenantId,
      code: "channel.reply_failed",
      error,
      surface: "customer",
      channel: job.channel,
      customerRef: job.customerRef,
      meta: { eventId: job.eventId },
    });
    result = { reply: fallbackReply, quality: fallbackEvidenceQuality(error, fallbackReply) };
  }

  const persisted = await logConversation(
    job.tenantId,
    job.channel,
    job.customerRef,
    job.messageText,
    result.reply,
    result.quality,
    attachment,
    {
      type: job.attachments[0]?.type ?? "attachment",
      providerMessageId: job.eventId,
      raw: { attachmentCount: job.attachments.length, ...job.eventMeta },
    },
  );
  // Start optional enrichment alongside delivery so a slow profile read does not add to reply latency.
  const profileSync = syncFacebookProfileBestEffort(job, cfg.access_token);
  const delivery = await deliverToChannelTracked(job.tenantId, job.channel, job.customerRef, result.reply);
  if (persisted?.outboundMessageId) {
    try {
      await recordAiReplyDelivery(job.tenantId, persisted.outboundMessageId, delivery);
    } catch (error) {
      // The provider has already answered. A status write failure cannot replay it.
      console.error("[BMS] Meta reply delivery status write failed:", error);
      await reportBmsFailure({ tenantId: job.tenantId, code: "channel.push_failed", error,
        surface: "customer", channel: job.channel, customerRef: job.customerRef,
        meta: { eventId: job.eventId } }).catch(() => undefined);
    }
  }
  await profileSync;
  // The AI may already have committed a business action and the provider may
  // already have accepted the reply. Keep this job for human review rather
  // than marking an absent Inbox turn as successfully processed.
  if (!persisted) throw new Error("META_INBOUND_PERSIST_FAILED");
  if (!delivery.delivered) {
    await reportBmsFailure({
      tenantId: job.tenantId,
      code: "channel.push_failed",
      error: "Meta reply delivery failed",
      surface: "customer",
      channel: job.channel,
      customerRef: job.customerRef,
      meta: { eventId: job.eventId },
    });
    // A timeout or partially accepted send must not replay the entire reply.
    if (delivery.uncertain || delivery.partial) {
      await recordInboundEvent(job.tenantId, job.channel);
      return;
    }
    throw new Error("META_REPLY_DELIVERY_FAILED");
  }
  await recordInboundEvent(job.tenantId, job.channel);
}

/**
 * Process bounded work. A tenant hint gives a just-arrived webhook low latency; the cron worker
 * omits it and recovers every tenant's expired leases/failed jobs.
 *
 * Each round takes one job per shop, the longest waiting shop first, so a shop with a long backlog
 * only uses what the others leave. A shop whose claim or bookkeeping fails is left for the next run:
 * its job keeps its lease and is recovered from there. That is why more shops are read than the quota allows.
 */
export async function runMetaInboundBatch(
  limit = 25,
  tenantHint?: string,
): Promise<{ processed: number; failed: number; deadLettered: number }> {
  // This cron already covers every shop each minute, so it also hands interrupted LINE turns to a person.
  if (!tenantHint) await flagStuckInboundTurns().catch((error) => logBatchError(null, error));
  limit = Number.isFinite(limit) ? Math.max(1, Math.min(Math.trunc(limit), 100)) : 25;
  const tenantRows = tenantHint
    ? [{ tenant_id: tenantHint }]
    : (await query<{ tenant_id: string }>(
      `SELECT tenant_id FROM bms_channel_inbound_jobs
        WHERE available_at<=now()
          AND (status IN ('PENDING','FAILED') OR (status='PROCESSING' AND lease_until<now()))
        GROUP BY tenant_id ORDER BY MIN(available_at),tenant_id LIMIT 500`,
    )).rows;

  let processed = 0;
  let failed = 0;
  let deadLettered = 0;
  let shopError: unknown;
  const handled = () => processed + failed + deadLettered;

  /** Runs one job of the shop. False when nothing is waiting there. */
  const runOne = async (tenantId: string): Promise<boolean> => {
    const job = await claimForTenant(tenantId);
    if (!job) return false;
    try {
      await processMetaInboundJob(job);
      await completeJob(job);
      processed += 1;
    } catch (error) {
      if ((error instanceof Error && error.message === "META_INBOUND_LEASE_LOST") || await failJob(job, error)) {
        failed += 1;
        return true;
      }
      deadLettered += 1;
      await reportBmsFailure({ tenantId: job.tenantId, code: "channel.reply_failed",
        surface: "customer", channel: job.channel, error: "META_INBOUND_REQUIRES_REVIEW" });
    }
    return true;
  };

  let shops = tenantRows.map((row) => row.tenant_id);
  while (shops.length && handled() < limit) {
    const waiting: string[] = [];
    for (const tenantId of shops) {
      if (handled() >= limit) break;
      try {
        if (await runOne(tenantId)) waiting.push(tenantId);
      } catch (error) {
        shopError ??= error;
        logBatchError(tenantId, error);
      }
    }
    shops = waiting;
  }
  // Nothing worked at all, for example without a database: the scheduled job must show as failed.
  if (shopError && !handled()) throw shopError;
  return { processed, failed, deadLettered };
}

function logBatchError(tenantId: string | null, error: unknown): void {
  console.error("[BMS] Meta inbound batch failed:", { tenantId, error: error instanceof Error ? error.message : "unknown error" });
}
