// =============================================================
// BMS Omnichannel Inbox — conversations, messages, notes, timeline
// -------------------------------------------------------------
// logConversation : hook จาก pipeline — บันทึกข้อความเข้า (ลูกค้า) + ออก (AI)
// list/get         : อ่านกล่องข้อความ + ประวัติแชท
// assign/tags/status/markRead : จัดการงานในทีม
// addNote/listNotes : โน้ตภายใน (ลูกค้าไม่เห็น)
// sendStaffMessage : แอดมินตอบเอง → persist + ยิงกลับช่องทาง (LINE push)
// getTimeline      : รวม message + note + order + system event เรียงตามเวลาที่เกิดจริง
//                    (ORDER = เวลาสร้างออร์เดอร์ · สถานะปัจจุบันอยู่ใน status/statusAt แยกกัน)
//
// tenant-scoped ทุก query; logConversation เป็น best-effort (ไม่ทำให้ webhook ล้ม)
// =============================================================

import { getClient, query } from "@/lib/db";
import type { PoolClient } from "pg";
import { pubsub } from "@/lib/pubsub";
import {
  topicBmsInboxChanged,
  type BmsInboxChangedPayload,
} from "../../../../packages/graphql-core/src/bmsInboxSync";
import { getChannel } from "./channels";
import { recordOutboundSuccess, recordOutboundError, formatOutboundErrorDetail } from "./channelHealth";
import { createNotification } from "@/lib/notifications/service";
import { assignCouponToCustomerInTx, couponCodeFromShareText, createCouponWalletToken } from "./coupons";
import { beginTenantTx } from "./tenant";
import { enqueueAiQualityReview, type AiTurnQuality } from "./aiQuality";
import { ensureCustomerForIdentity } from "./customers";
import { reportBmsFailure } from "./failureAlert";
import { evidenceForQuality } from "./customerAnswerEvidence";
import { persistAnswerEvidence } from "./answerEvidenceStore";
import { outboundInboxMediaUrl, safeInboxAttachmentUrl } from "./inboxMedia";

export type ConvStatus = "OPEN" | "PENDING" | "CLOSED";

let lastInboxRealtimeErrorAt = 0;

function publishInboxChanged(
  tenantId: string,
  conversationId: string,
  kind: BmsInboxChangedPayload["kind"],
  messageSource?: BmsInboxChangedPayload["messageSource"],
  messageId?: string
): void {
  const event: BmsInboxChangedPayload = {
    tenantId,
    conversationId,
    kind,
    messageSource,
    messageId,
    occurredAt: new Date().toISOString(),
  };
  // Do not make a channel webhook wait on Redis. Realtime is a delivery
  // optimization, never the source of truth; polling recovers a missed event.
  void pubsub.publish(topicBmsInboxChanged(tenantId), { bmsInboxChanged: event }).catch((error) => {
    const now = Date.now();
    if (now - lastInboxRealtimeErrorAt >= 60_000) {
      lastInboxRealtimeErrorAt = now;
      console.error("[BMS] inbox realtime publish failed:", error);
    }
  });
}

export function notifyInboxConversationChanged(
  tenantId: string,
  conversationId: string,
  kind: BmsInboxChangedPayload["kind"] = "CONVERSATION_CHANGED"
): void {
  publishInboxChanged(tenantId, conversationId, kind);
}

export type Attachment = { url: string; name?: string | null; mimeType?: string | null };
export type InboundMessageMeta = {
  type?: string | null;
  providerMessageId?: string | null;
  unsupportedForAi?: boolean;
  raw?: Record<string, unknown> | null;
};

export function isImageMime(mime?: string | null): boolean {
  return !!mime && /^image\//i.test(mime);
}

/** ข้อความสำหรับ preview/timeline — body ว่างได้ถ้าเป็น attachment ล้วน จึงต้องมี placeholder */
export function messagePreview(body: string | null | undefined, att?: Attachment | null): string {
  const text = (body ?? "").trim();
  if (text) return text;
  if (!att?.url) return "";
  return isImageMime(att.mimeType) ? "[รูปภาพ]" : `[ไฟล์] ${att.name ?? ""}`.trim();
}

// ช่องที่ push ออกได้จริง (มี API ส่ง) → FAILED มีความหมาย
// web/tiktok/shopee/lazada/test = บันทึกใน Inbox เท่านั้น; ไม่มีช่องทางส่งคำตอบของ staff กลับลูกค้า
export const OUTBOUND_PUSH_CHANNELS = ["line", "facebook", "instagram"] as const;
export function channelSupportsPush(channel: string): boolean {
  return (OUTBOUND_PUSH_CHANNELS as readonly string[]).includes(channel);
}

/** สถานะ outbound (Phase 1): push channel → delivered?SENT:FAILED · อื่น → SENT (บันทึกแล้ว) */
export function outboundStatus(channel: string, delivered: boolean): "SENT" | "FAILED" {
  if (!channelSupportsPush(channel)) return "SENT";
  return delivered ? "SENT" : "FAILED";
}

/** แปลง url ให้เป็น absolute https (สำหรับ push ออกช่องทางภายนอก เช่น LINE/Meta) */
function absoluteUrl(url: string): string {
  if (/^https?:\/\//i.test(url)) return url;
  const base = (process.env.NEXT_PUBLIC_BASE_URL || "").replace(/\/$/, "");
  if (!base) return url;
  return `${base}${url.startsWith("/") ? "" : "/"}${url}`.replace(":443/", "/");
}

// ---- hook: บันทึกบทสนทนา (เรียกจาก pipeline หลังได้ reply) ---------
/**
 * บันทึกข้อความเข้า (ลูกค้า) + ออก (AI) ลง inbox
 * ข้ามถ้าไม่มี customerRef หรือเป็น channel ทดสอบทั่วไป (playground)
 * แต่เก็บ Pharmacy Lab ที่มี prefix เฉพาะ เพื่อให้ตรวจ conversation/order E2E ได้
 * ห้าม throw — ครอบ try/catch ใน caller อยู่แล้ว แต่กันไว้อีกชั้น
 */
export async function logConversation(
  tenantId: string,
  channel: string,
  customerRef: string | null,
  incoming: string,
  reply: string,
  quality?: AiTurnQuality,
  incomingAttachment?: Attachment | null,
  incomingMeta?: InboundMessageMeta | null,
  /** Row that recordInboundTurn() stored before AI ran; only the reply is added to it. */
  recordedInboundMessageId?: string | null
): Promise<{ conversationId: string; inboundMessageId: string; outboundMessageId: string } | null> {
  if (!customerRef || (channel === "test" && !isPersistedPharmacyLabConversation(channel, customerRef))) return null;
  let messagesPersisted = false;
  let persistedResult: { conversationId: string; inboundMessageId: string; outboundMessageId: string } | null = null;
  let client: PoolClient | null = null;
  let evidenceFailed = false;
  const evidence = evidenceForQuality(quality);
  try {
    // best-effort link ลูกค้า (ถ้าเคยสั่งซื้อ/มี identity แล้ว)
    const cust = await query<{ customer_id: string }>(
      `SELECT customer_id FROM bms_customer_identities
        WHERE tenant_id = $1 AND channel = $2 AND external_ref = $3 LIMIT 1`,
      [tenantId, channel, customerRef]
    );
    let customerId = cust.rows[0]?.customer_id ?? null;
    if (!customerId) {
      try {
        const ensuredCustomerId = await ensureCustomerForIdentity(tenantId, channel, customerRef);
        if (ensuredCustomerId) customerId = ensuredCustomerId;
      } catch (error) {
        // Inbox persistence remains fail-open if CRM identity creation is unavailable.
        console.error("[BMS] logConversation customer identity failed:", error);
      }
    }

    // upsert conversation — (xmax = 0) บอกว่าเป็น INSERT จริง (ไม่ใช่ไปเข้า DO UPDATE)
    // ใช้แยกว่าควร auto-assign staff หลักไหม (ครั้งแรกที่ลูกค้าทักเท่านั้น ไม่ใช่ทุกข้อความ)
    // last_sender_type = 'ai' เสมอ เพราะ logConversation() ถูกเรียกหลัง pipeline ได้ reply
    // มาแล้ว (insert คู่ IN(customer)+OUT(ai) ด้านล่างพร้อมกัน — 'ai' คือข้อความล่าสุดจริง)
    client = await getClient();
    await beginTenantTx(client, tenantId);
    await client.query("SET LOCAL statement_timeout = '5000ms'");
    await client.query("SET LOCAL lock_timeout = '1500ms'");
    if (evidence) {
      if (evidence.tenantId !== tenantId || evidence.channel !== channel) throw new Error("EVIDENCE_SCOPE_MISMATCH");
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [evidence.id]);
      const existing = await client.query(`SELECT id FROM bms_messages WHERE tenant_id=$1
        AND direction='OUT' AND meta->'aiEvidence'->>'turnId'=$2 LIMIT 1`, [tenantId,evidence.id]);
      if (existing.rows.length) { await client.query("COMMIT"); return null; }
    }
    // The early save already counted this message as unread, so its turn must not count it again.
    let recordedId: string | null = null;
    if (recordedInboundMessageId) {
      const recorded = await client.query<{ id: string }>(
        `UPDATE bms_messages m
            SET meta = jsonb_set(m.meta, '{aiTurn,status}', '"DONE"'::jsonb)
           FROM (SELECT id FROM bms_conversations
                  WHERE tenant_id = $1 AND channel = $2 AND customer_ref = $3 FOR UPDATE) c
          WHERE m.tenant_id = $1 AND m.id = $4 AND m.conversation_id = c.id
            AND m.direction = 'IN' AND m.meta->'aiTurn' IS NOT NULL
          RETURNING m.id`,
        [tenantId, channel, customerRef, recordedInboundMessageId]
      );
      recordedId = recorded.rows[0]?.id ?? null;
    }
    const conv = await client.query<{ id: string; inserted: boolean }>(
      `INSERT INTO bms_conversations
         (tenant_id, channel, customer_ref, customer_id, status, unread, last_message, last_message_at, last_sender_type)
       VALUES ($1, $2, $3, $4, 'OPEN', 1, $5, now(), 'ai')
       ON CONFLICT (tenant_id, channel, customer_ref) DO UPDATE
         SET unread = bms_conversations.unread + ${recordedId ? 0 : 1},
             last_message = EXCLUDED.last_message,
             last_message_at = now(),
             last_sender_type = 'ai',
             customer_id = COALESCE(bms_conversations.customer_id, EXCLUDED.customer_id),
             status = CASE WHEN bms_conversations.status = 'CLOSED' THEN 'OPEN' ELSE bms_conversations.status END,
             updated_at = now()
       RETURNING id, (xmax = 0) AS inserted`,
      [tenantId, channel, customerRef, customerId, messagePreview(incoming, incomingAttachment).slice(0, 500)]
    );
    const convId = conv.rows[0].id;

    const inboundMeta = JSON.stringify({
      ...(incomingMeta ? { inbound: incomingMeta } : {}),
      ...(incomingAttachment && safeInboxAttachmentUrl(incomingAttachment.url)
        ? { attachment: incomingAttachment } : {}),
    });
    const outboundMeta = JSON.stringify({ ...(quality ? { aiQuality: quality } : {}),
      delivered: !channelSupportsPush(channel),
      status: channelSupportsPush(channel) ? "PENDING" : "SENT" });
    const messages = recordedId ? await client.query<{ id: string; direction: "IN" | "OUT" }>(
      `INSERT INTO bms_messages (tenant_id, conversation_id, direction, body, sender, meta)
       VALUES ($1, $2, 'OUT', $3, 'ai', $4::jsonb)
       RETURNING id, direction`,
      [tenantId, convId, reply, outboundMeta]
    ) : await client.query<{ id: string; direction: "IN" | "OUT" }>(
      `INSERT INTO bms_messages (tenant_id, conversation_id, direction, body, sender, meta)
       VALUES
         ($1, $2, 'IN', $3, 'customer', $6::jsonb),
         ($1, $2, 'OUT', $4, 'ai', $5::jsonb)
       RETURNING id, direction`,
      [
        tenantId,
        convId,
        incoming,
        reply,
        outboundMeta,
        inboundMeta,
      ]
    );
    const aiMessage = messages.rows.find((message) => message.direction === "OUT");
    const incomingMessage = recordedId ? { id: recordedId, direction: "IN" as const }
      : messages.rows.find((message) => message.direction === "IN");
    if (aiMessage && incomingMessage) {
      let status = evidence?.status ?? "NOT_CAPTURED";
      let reasons = evidence?.reasons ?? ["PIPELINE_EVIDENCE_UNAVAILABLE"];
      if (evidence) {
        await client.query("SAVEPOINT answer_evidence");
        try {
          const persisted = await persistAnswerEvidence(client, tenantId, convId, String(incomingMessage.id), String(aiMessage.id), reply, evidence);
          status = persisted.status; reasons = persisted.reasons;
          await client.query("RELEASE SAVEPOINT answer_evidence");
        } catch {
          await client.query("ROLLBACK TO SAVEPOINT answer_evidence");
          status = "FAILED"; reasons = ["EVIDENCE_WRITE_FAILED"];
          evidenceFailed = true;
          console.error("[BMS] answer evidence write failed", { turnId: evidence.id });
        }
      }
      await client.query(`UPDATE bms_messages SET meta = meta || jsonb_build_object('aiEvidence', $3::jsonb)
        WHERE tenant_id=$1 AND id=$2`, [tenantId,aiMessage.id,JSON.stringify({
          turnId: evidence?.id ?? null, inputMessageId: String(incomingMessage.id), status, reasons,
        })]);
    }
    await client.query("COMMIT");
    messagesPersisted = true;
    if (incomingMessage && aiMessage) {
      persistedResult = {
        conversationId: convId,
        inboundMessageId: String(incomingMessage.id),
        outboundMessageId: String(aiMessage.id),
      };
    }
    client.release();
    client = null;
    if (evidenceFailed) {
      let alertTimer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          reportBmsFailure({ tenantId, code: "ai.evidence_persist_failed", error: "EVIDENCE_WRITE_FAILED",
            surface: "customer", channel, meta: { turnId: evidence?.id } }),
          new Promise<void>(resolve => { alertTimer = setTimeout(resolve, 1500); }),
        ]);
      } finally { if (alertTimer) clearTimeout(alertTimer); }
    }
    if (quality && aiMessage) {
      try {
        await enqueueAiQualityReview(tenantId, convId, String(aiMessage.id), quality);
      } catch (error) {
        // Quality analytics must never block Inbox assignment/realtime delivery.
        console.error("[BMS] AI quality enqueue failed:", error);
      }
    }

    if (conv.rows[0].inserted) {
      await autoAssignConversation(tenantId, convId);
    }
    // The early save already announced the customer's message; announcing it twice would ring twice.
    if (recordedId) publishInboxChanged(tenantId, convId, "MESSAGES_CHANGED", "ai", aiMessage?.id);
    else publishInboxChanged(tenantId, convId, "MESSAGES_CHANGED", "customer", incomingMessage?.id);
  } catch (e) {
    if (client && !messagesPersisted) await client.query("ROLLBACK").catch(() => undefined);
    console.error("[BMS] logConversation failed:", e);
    // Callers cannot observe this best-effort failure. Report it before swallowing it,
    // but do not call saved messages lost when only assignment/realtime failed.
    if (!messagesPersisted) {
      await reportBmsFailure({
        tenantId,
        code: "inbox.message_lost",
        error: e,
        surface: "customer",
        channel,
        customerRef,
        meta: { stage: "log_conversation" },
      });
    }
  } finally { client?.release(); }
  return persistedResult;
}

/** A turn still unanswered after this long was interrupted: no reply path runs for ten minutes. */
const STUCK_TURN_MINUTES = 10;

/**
 * Store a customer's text before AI runs, exactly once per provider message, so a process that dies
 * mid-turn cannot lose it. The row stays `aiTurn.status = PROCESSING` until logConversation() adds
 * the reply to it; flagStuckInboundTurns() hands an interrupted turn to a person. Returns null when
 * the save failed: the caller then keeps the old flow. Never releases the webhook claim.
 */
export async function recordInboundTurn(
  tenantId: string, channel: string, customerRef: string, text: string, providerMessageId: string,
): Promise<{ conversationId: string; messageId: string } | null> {
  let client: PoolClient | null = null;
  try {
    const conversationId = await ensureConversationForPipeline(tenantId, channel, customerRef, text);
    if (!conversationId) return null;
    client = await getClient();
    await beginTenantTx(client, tenantId);
    await client.query("SET LOCAL statement_timeout = '5000ms'");
    await client.query("SET LOCAL lock_timeout = '1500ms'");
    // The conversation lock serializes this save with a redelivery of the same event.
    await client.query(`SELECT id FROM bms_conversations WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
      [tenantId, conversationId]);
    const existing = await client.query<{ id: string }>(
      `SELECT id FROM bms_messages
        WHERE tenant_id = $1 AND conversation_id = $2 AND direction = 'IN'
          AND meta->'inbound'->>'providerMessageId' = $3 LIMIT 1`,
      [tenantId, conversationId, providerMessageId]
    );
    if (existing.rows[0]) {
      await client.query("COMMIT");
      return { conversationId, messageId: String(existing.rows[0].id) };
    }
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO bms_messages (tenant_id, conversation_id, direction, body, sender, meta)
       VALUES ($1, $2, 'IN', $3, 'customer', $4::jsonb) RETURNING id`,
      [tenantId, conversationId, text, JSON.stringify({
        inbound: { type: "text", providerMessageId },
        aiTurn: { status: "PROCESSING" },
      })]
    );
    await client.query(
      `UPDATE bms_conversations SET unread = unread + 1, last_message = $3, last_message_at = now(),
         last_sender_type = 'customer', updated_at = now()
       WHERE tenant_id = $1 AND id = $2`,
      [tenantId, conversationId, text.slice(0, 500)]
    );
    await client.query("COMMIT");
    const messageId = String(inserted.rows[0].id);
    publishInboxChanged(tenantId, conversationId, "MESSAGES_CHANGED", "customer", messageId);
    return { conversationId, messageId };
  } catch (error) {
    await client?.query("ROLLBACK").catch(() => undefined);
    console.error("[BMS] recordInboundTurn failed:", error);
    return null;
  } finally {
    client?.release();
  }
}

/**
 * Mark turns that stopped between the early save and the reply, put them back in the unread queue
 * and alert the shop. Each turn is reported once. AI is never run again for them: the interrupted
 * attempt may already have created an order. Without a scope it covers every shop's last 24 hours.
 */
export async function flagStuckInboundTurns(
  scope: { tenantId?: string; messageId?: string } = {}
): Promise<number> {
  let flagged = 0;
  try {
    const stuck = await query<{ id: string; tenant_id: string; conversation_id: string; channel: string; customer_ref: string }>(
      `SELECT m.id, m.tenant_id, m.conversation_id, c.channel, c.customer_ref
         FROM bms_conversations c
         JOIN bms_messages m ON m.tenant_id = c.tenant_id AND m.conversation_id = c.id
        WHERE c.last_message_at > now() - interval '24 hours'
          AND ($1::uuid IS NULL OR c.tenant_id = $1::uuid) AND ($2::bigint IS NULL OR m.id = $2::bigint)
          AND m.direction = 'IN' AND m.meta->'aiTurn'->>'status' = 'PROCESSING'
          AND m.created_at > now() - interval '24 hours'
          AND m.created_at < now() - ($3::int * interval '1 minute')
        ORDER BY m.id LIMIT 100`,
      [scope.tenantId ?? null, scope.messageId ?? null, STUCK_TURN_MINUTES]
    );
    for (const turn of stuck.rows) {
      const client = await getClient();
      let marked = false;
      try {
        await beginTenantTx(client, turn.tenant_id);
        await client.query(`SELECT id FROM bms_conversations WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
          [turn.tenant_id, turn.conversation_id]);
        const updated = await client.query(
          `UPDATE bms_messages SET meta = jsonb_set(meta, '{aiTurn,status}', '"STUCK"'::jsonb)
            WHERE tenant_id = $1 AND id = $2 AND meta->'aiTurn'->>'status' = 'PROCESSING'`,
          [turn.tenant_id, turn.id]
        );
        marked = Boolean(updated.rowCount);
        if (marked) await client.query(
          `UPDATE bms_conversations SET unread = GREATEST(unread, 1), updated_at = now()
            WHERE tenant_id = $1 AND id = $2`,
          [turn.tenant_id, turn.conversation_id]
        );
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
      if (!marked) continue;
      flagged += 1;
      publishInboxChanged(turn.tenant_id, turn.conversation_id, "MESSAGES_CHANGED");
      await reportBmsFailure({ tenantId: turn.tenant_id, code: "channel.reply_failed",
        error: "INBOUND_TURN_INTERRUPTED_REQUIRES_REVIEW", surface: "customer", channel: turn.channel,
        conversationId: turn.conversation_id, customerRef: turn.customer_ref, meta: { messageId: String(turn.id) } });
    }
  } catch (error) {
    console.error("[BMS] stuck inbound turn check failed:", error);
  }
  return flagged;
}

/**
 * บันทึก inbound message ที่ไม่ควรเข้า AI tool-loop โดยตรง เช่น รูป ไฟล์ สติกเกอร์
 * หรือ location จากแพลตฟอร์มแชท. ข้อความยังเข้าคิว Inbox/assignment/realtime ปกติ
 * เพื่อให้มนุษย์ตรวจต่อได้ โดยไม่ให้โมเดลเดาเนื้อหา media เอง.
 */
export async function logInboundMessage(
  tenantId: string,
  channel: string,
  customerRef: string | null,
  input: {
    body?: string | null;
    attachment?: Attachment | null;
    /** Every file of one message, when the channel can send several at once. */
    attachments?: Attachment[];
    meta?: InboundMessageMeta | null;
  }
): Promise<string | null> {
  if (!customerRef || (channel === "test" && !isPersistedPharmacyLabConversation(channel, customerRef))) return null;
  const body = (input.body ?? "").trim();
  const attachments = (input.attachments ?? (input.attachment ? [input.attachment] : []))
    .filter((item) => safeInboxAttachmentUrl(item.url));
  const attachment = attachments[0] ?? null;
  const preview = messagePreview(body, attachment) || "[ข้อความที่ระบบยังไม่รองรับ]";
  let client: PoolClient | null = null;
  let persistedConversationId: string | null = null;
  try {
    const cust = await query<{ customer_id: string }>(
      `SELECT customer_id FROM bms_customer_identities
        WHERE tenant_id = $1 AND channel = $2 AND external_ref = $3 LIMIT 1`,
      [tenantId, channel, customerRef]
    );
    let customerId = cust.rows[0]?.customer_id ?? null;
    if (!customerId) {
      try {
        const ensuredCustomerId = await ensureCustomerForIdentity(tenantId, channel, customerRef);
        if (ensuredCustomerId) customerId = ensuredCustomerId;
      } catch (error) {
        console.error("[BMS] logInboundMessage customer identity failed:", error);
      }
    }

    client = await getClient();
    await beginTenantTx(client, tenantId);
    const conv = await client.query<{ id: string; inserted: boolean }>(
      `INSERT INTO bms_conversations
         (tenant_id, channel, customer_ref, customer_id, status, unread, last_message, last_message_at, last_sender_type)
       VALUES ($1, $2, $3, $4, 'OPEN', 1, $5, now(), 'customer')
       ON CONFLICT (tenant_id, channel, customer_ref) DO UPDATE
         SET unread = bms_conversations.unread + 1,
             last_message = EXCLUDED.last_message,
             last_message_at = now(),
             last_sender_type = 'customer',
             customer_id = COALESCE(bms_conversations.customer_id, EXCLUDED.customer_id),
             status = CASE WHEN bms_conversations.status = 'CLOSED' THEN 'OPEN' ELSE bms_conversations.status END,
             updated_at = now()
       RETURNING id, (xmax = 0) AS inserted`,
      [tenantId, channel, customerRef, customerId, preview.slice(0, 500)]
    );
    const conversationId = conv.rows[0].id;
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO bms_messages (tenant_id, conversation_id, direction, body, sender, meta)
       VALUES ($1, $2, 'IN', $3, 'customer', $4::jsonb)
       RETURNING id`,
      [
        tenantId,
        conversationId,
        body,
        JSON.stringify({
          inbound: input.meta ?? { unsupportedForAi: true },
          ...(attachment ? { attachment } : {}),
          ...(attachments.length > 1 ? { attachments } : {}),
        }),
      ]
    );
    await client.query("COMMIT");
    persistedConversationId = conversationId;
    client.release();
    client = null;

    if (conv.rows[0].inserted) {
      try {
        await autoAssignConversation(tenantId, conversationId);
      } catch (error) {
        // The inbound message already committed. Assignment can be retried by staff.
        console.error("[BMS] logInboundMessage auto-assignment failed:", error);
      }
    }
    publishInboxChanged(tenantId, conversationId, "MESSAGES_CHANGED", "customer", inserted.rows[0]?.id);
    return conversationId;
  } catch (error) {
    if (client) await client.query("ROLLBACK").catch(() => undefined);
    console.error("[BMS] logInboundMessage failed:", error);
    return persistedConversationId;
  } finally {
    client?.release();
  }
}

export type DiagnosticInboxMessageResult = {
  conversationId: string;
  messageId: string;
  channel: string;
  customerRef: string;
  occurredAt: string;
};

export type DiagnosticInboxLatest = {
  channel: string;
  conversationId: string;
  customerRef: string;
  lastInboundAt: string;
};

/**
 * สร้างข้อความทดสอบใน Inbox จริง โดยไม่เรียก pipeline และไม่ push ออกแพลตฟอร์ม.
 * ใช้กับหน้า Realtime Diagnostics เพื่อทดสอบ DB write → realtime → Inbox UI end-to-end.
 */
export async function createDiagnosticInboxMessage(
  tenantId: string,
  channel: string,
  actorId: string,
  body?: string | null
): Promise<DiagnosticInboxMessageResult> {
  const customerRef = `diagnostic:${channel}:${actorId}`;
  const messageBody = (body || "").trim() || `[DIAGNOSTIC] ข้อความทดสอบจาก ${channel} ${new Date().toLocaleString("th-TH")}`;

  const client = await getClient();
  let conversationId: string;
  let messageId: string;
  let occurredAt: string;
  let newlyInserted: boolean;
  try {
    await beginTenantTx(client, tenantId);
    const conv = await client.query<{ id: string; inserted: boolean }>(
      `INSERT INTO bms_conversations
         (tenant_id, channel, customer_ref, customer_id, status, unread, last_message, last_message_at)
       VALUES ($1, $2, $3, NULL, 'OPEN', 1, $4, now())
       ON CONFLICT (tenant_id, channel, customer_ref) DO UPDATE
         SET unread = bms_conversations.unread + 1,
             last_message = EXCLUDED.last_message,
             last_message_at = now(),
             status = CASE WHEN bms_conversations.status = 'CLOSED' THEN 'OPEN' ELSE bms_conversations.status END,
             updated_at = now()
       RETURNING id, (xmax = 0) AS inserted`,
      [tenantId, channel, customerRef, messageBody.slice(0, 500)]
    );

    conversationId = conv.rows[0].id;
    newlyInserted = conv.rows[0].inserted;
    const msg = await client.query<{ id: string; created_at: Date | string }>(
      `INSERT INTO bms_messages (tenant_id, conversation_id, direction, body, sender, meta)
       VALUES ($1, $2, 'IN', $3, 'diagnostic', $4)
       RETURNING id, created_at`,
      [tenantId, conversationId, messageBody, JSON.stringify({ diagnostic: true, channel, actorId })]
    );

    messageId = String(msg.rows[0].id);
    occurredAt = msg.rows[0].created_at instanceof Date
      ? msg.rows[0].created_at.toISOString()
      : String(msg.rows[0].created_at);
    await client.query(
      `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
       VALUES ($1, $2, 'inbox.diagnostic_message', $3, $4::jsonb)`,
      [tenantId, actorId, conversationId,
        JSON.stringify({ channel, messageId, customerRef })]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }

  if (newlyInserted) {
    try {
      await autoAssignConversation(tenantId, conversationId);
    } catch (error) {
      console.error("[BMS] diagnostic Inbox auto-assignment failed:", error);
    }
  }

  publishInboxChanged(tenantId, conversationId, "MESSAGES_CHANGED", "diagnostic", messageId);

  return {
    conversationId,
    messageId,
    channel,
    customerRef,
    occurredAt,
  };
}

export async function listDiagnosticInboxLatest(tenantId: string): Promise<DiagnosticInboxLatest[]> {
  const res = await query<{ channel: string; conversation_id: string; customer_ref: string; created_at: Date | string }>(
    `SELECT DISTINCT ON (c.channel)
            c.channel,
            c.id AS conversation_id,
            c.customer_ref,
            m.created_at
       FROM bms_conversations c
       JOIN bms_messages m ON m.tenant_id = c.tenant_id AND m.conversation_id = c.id
      WHERE c.tenant_id = $1
        AND c.customer_ref LIKE 'diagnostic:%'
        AND m.direction = 'IN'
        AND m.sender = 'diagnostic'
        AND COALESCE((m.meta->>'diagnostic')::boolean, false) = true
      ORDER BY c.channel, m.created_at DESC, m.id DESC`,
    [tenantId]
  );
  return res.rows.map((r) => ({
    channel: r.channel,
    conversationId: r.conversation_id,
    customerRef: r.customer_ref,
    lastInboundAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
  }));
}

/** เลือก staff หลักให้แชทใหม่: Sales ที่ว่าง ถือแชท OPEN/PENDING น้อยสุดก่อน
 *  ไม่มี Sales ว่างเลย → ตกไป Manager → Administrator (กันไม่ให้แชทไม่มี staff)
 *  excludeUserId ใช้ตอนกำลังจะลบ/ปิดใช้งาน user คนหนึ่ง — กันเลือกกลับไปหาคนเดิม */
export async function pickAutoAssignee(
  tenantId: string,
  excludeUserIds: string[] = [],
  client?: PoolClient,
  requiredPermissions: string[] = ["inbox.view", "inbox.reply"]
): Promise<string | null> {
  const run = client ? client.query.bind(client) : query;
  for (const roleName of ["Sales", "Manager", "Administrator"]) {
    const res = await run(
      `SELECT u.id
         FROM users u
         JOIN roles r ON r.id = u.role_id
        WHERE u.tenant_id = $1 AND r.name = $2 AND u.is_available = true
          AND u.pos_only = FALSE AND u.is_platform_admin = FALSE
          AND (cardinality($3::uuid[]) = 0 OR u.id <> ALL($3::uuid[]))
          AND (r.name = 'Administrator' OR NOT EXISTS (
            SELECT 1 FROM unnest($4::text[]) AS needed(permission)
             WHERE NOT EXISTS (SELECT 1 FROM bms_role_permissions rp
               WHERE rp.tenant_id = $1 AND rp.role_id = u.role_id AND rp.permission = needed.permission)
          ))
        ORDER BY ${WORKLOAD_COUNT_SQL} ASC, u.created_at ASC
        LIMIT 1`,
      [tenantId, roleName, excludeUserIds, requiredPermissions]
    );
    if (res.rowCount) return res.rows[0].id;
  }
  return null;
}

/** รายชื่อ staff ที่ auto-assign เลือกได้ (tier เดียวกับ pickAutoAssignee: Sales ว่าง → Manager → Administrator)
 *  ไม่มี ORDER BY ตามภาระงาน — ใช้กรณี bulk seed/round-robin ที่ query ทีละแถวไม่คุ้ม (เช่น fake data) */
export async function listAutoAssignPool(tenantId: string): Promise<string[]> {
  for (const roleName of ["Sales", "Manager", "Administrator"]) {
    const res = await query<{ id: string }>(
      `SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id
        WHERE u.tenant_id = $1 AND r.name = $2 AND u.is_available = true
          AND u.pos_only = FALSE AND u.is_platform_admin = FALSE
          AND (r.name = 'Administrator' OR NOT EXISTS (
            SELECT 1 FROM unnest(ARRAY['inbox.view','inbox.reply']::text[]) AS needed(permission)
             WHERE NOT EXISTS (SELECT 1 FROM bms_role_permissions rp
               WHERE rp.tenant_id = $1 AND rp.role_id = u.role_id AND rp.permission = needed.permission)
          ))
        ORDER BY u.created_at`,
      [tenantId, roleName]
    );
    if (res.rowCount) return res.rows.map((r) => r.id);
  }
  return [];
}

/** Licensed pharmacists who may receive a direct customer handoff notification. */
export async function listLicensedPharmacistIds(tenantId: string): Promise<string[]> {
  const res = await query<{ id: string }>(
    `SELECT id FROM users
      WHERE tenant_id = $1 AND is_licensed_pharmacist = TRUE AND is_available = TRUE
      ORDER BY created_at`,
    [tenantId]
  );
  return res.rows.map((row) => row.id);
}

/** โอนแชท OPEN/PENDING ทั้งหมดออกจาก user คนหนึ่ง — เรียกก่อนลบ user เสมอ กันแชทค้างไม่มี staff
 *  คืนจำนวนแชทที่โอนสำเร็จ (แชทที่โอนไม่ได้เพราะร้านเหลือ staff คนเดียว จะไม่ถูกแตะ) */
export async function reassignStaffConversations(
  tenantId: string,
  fromUserId: string,
  client?: PoolClient,
  excludeUserIds: string[] = [fromUserId]
): Promise<number> {
  const run = client ? client.query.bind(client) : query;
  const convs = await run(
    `SELECT id FROM bms_conversations
      WHERE tenant_id = $1 AND assigned_to_user_id = $2 AND status IN ('OPEN','PENDING')
      ${client ? "FOR UPDATE" : ""}`,
    [tenantId, fromUserId]
  );
  let moved = 0;
  for (const { id } of convs.rows) {
    const excluded = [...new Set([fromUserId, ...excludeUserIds])];
    const staffId = await pickAutoAssignee(tenantId, excluded, client);
    if (!staffId) {
      throw new Error("ลบผู้ใช้นี้ไม่ได้ เพราะยังมีแชทค้างและไม่มีพนักงานคนอื่นรับช่วงต่อ");
    }
    const updated = await run(
      `UPDATE bms_conversations
          SET assigned_to_user_id = $3, updated_at = now()
        WHERE tenant_id = $1 AND id = $2 AND assigned_to_user_id = $4`,
      [tenantId, id, staffId, fromUserId]
    );
    if (updated.rowCount !== 1) continue;
    // ถ้าคนใหม่เคยเป็นผู้ช่วยตอบของแชทนี้อยู่ → ถอดออก (กันซ้ำสองบทบาท)
    await run(
      `DELETE FROM bms_conversation_helpers WHERE tenant_id = $1 AND conversation_id = $2 AND user_id = $3`,
      [tenantId, id, staffId]
    );
    await run(
      `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
       VALUES ($1, 'system:reassign-on-delete', 'inbox.assign', $2, $3)`,
      [tenantId, id, JSON.stringify({ toUserId: staffId, fromUserId, auto: true, reason: "staff_removed" })]
    );
    moved++;
  }
  return moved;
}

async function autoAssignConversation(tenantId: string, conversationId: string): Promise<void> {
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId);
    const conversation = await client.query<{ assigned_to_user_id: string | null }>(
      `SELECT assigned_to_user_id FROM bms_conversations
        WHERE tenant_id = $1 AND id = $2 FOR UPDATE`, [tenantId, conversationId]);
    // A staff member may have claimed the new conversation after its insert.
    if (!conversation.rows[0] || conversation.rows[0].assigned_to_user_id) {
      await client.query("COMMIT");
      return;
    }
    const staffId = await pickAutoAssignee(tenantId, [], client);
    if (!staffId) {
      await client.query("COMMIT");
      return; // No available staff yet; the Inbox can keep the conversation unassigned.
    }
    const updated = await client.query(
      `UPDATE bms_conversations SET assigned_to_user_id = $3, updated_at = now()
        WHERE tenant_id = $1 AND id = $2 AND assigned_to_user_id IS NULL`,
      [tenantId, conversationId, staffId]);
    if (updated.rowCount !== 1) throw new Error("Inbox auto-assignment lost its conversation lock");
    await client.query(
      `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
       VALUES ($1, 'system:auto-assign', 'inbox.assign', $2, $3::jsonb)`,
      [tenantId, conversationId, JSON.stringify({ toUserId: staffId, auto: true })]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

// ---- read ----------------------------------------------------
export async function listConversations(
  tenantId: string,
  // assignedTo = user id ของ staff (แทน staff หลัก หรือช่วยตอบก็ติด filter นี้ได้ — ใช้ทำ filter "ของฉัน")
  opts: { status?: string | null; assignedTo?: string | null; tag?: string | null; search?: string | null; limit?: number; offset?: number } = {}
) {
  const limit = Math.min(Math.max(Number(opts.limit ?? 50), 1), 200);
  const offset = Math.max(Number(opts.offset ?? 0), 0);
  const search = opts.search?.trim() || null;
  const res = await query(
    `SELECT c.id, c.channel, c.customer_ref, c.customer_id, c.status,
            c.assigned_to_user_id, au.name AS assigned_name, au.avatar AS assigned_avatar,
            c.tags, c.unread, c.last_message, c.last_message_at, c.created_at, c.updated_at,
            COALESCE(NULLIF(cu.name, c.customer_ref), ci.display_name) AS customer_name,
            ci.picture_url AS customer_avatar,
            tc.extra->>'botDisplayName' AS source_display_name,
            tc.extra->>'botBasicId' AS source_handle,
            tc.extra->>'botPictureUrl' AS source_avatar
       FROM bms_conversations c
       LEFT JOIN bms_customers cu ON cu.tenant_id = c.tenant_id AND cu.id = c.customer_id
       LEFT JOIN bms_customer_identities ci
         ON ci.tenant_id = c.tenant_id AND ci.channel = c.channel AND ci.external_ref = c.customer_ref
       LEFT JOIN bms_tenant_channels tc
         ON tc.tenant_id = c.tenant_id AND tc.channel = c.channel
       LEFT JOIN users au ON au.tenant_id = c.tenant_id AND au.id = c.assigned_to_user_id
      WHERE c.tenant_id = $1
        AND ($2::text IS NULL OR c.status = $2)
        AND ($3::uuid IS NULL OR c.assigned_to_user_id = $3
             OR EXISTS (SELECT 1 FROM bms_conversation_helpers h
                         WHERE h.tenant_id = c.tenant_id AND h.conversation_id = c.id AND h.user_id = $3))
        AND ($4::text IS NULL OR $4 = ANY(c.tags))
        AND (
          $5::text IS NULL
          OR c.last_message ILIKE '%'||$5||'%'
          OR cu.name ILIKE '%'||$5||'%'
          OR ci.display_name ILIKE '%'||$5||'%'
          OR c.customer_ref ILIKE '%'||$5||'%'
          OR EXISTS (
            SELECT 1
              FROM bms_messages m
             WHERE m.tenant_id = c.tenant_id
               AND m.conversation_id = c.id
               AND m.body ILIKE '%'||$5||'%'
          )
        )
      ORDER BY (c.status IN ('OPEN','PENDING') AND 'sales-callback' = ANY(c.tags)) DESC,
               c.last_message_at DESC NULLS LAST, c.created_at DESC
      LIMIT $6 OFFSET $7`,
    [tenantId, opts.status ?? null, opts.assignedTo ?? null, opts.tag ?? null, search, limit, offset]
  );
  return res.rows;
}

/** จำนวนแชทที่ยังไม่อ่านรวม (เฉพาะ OPEN/PENDING) — ใช้ทำ badge บนเมนู Inbox
 *  assignedTo (ถ้ามี) = scope เดียวกับ listConversations (Sales เห็นแค่ของตัวเอง) */
export async function countUnreadConversations(tenantId: string, assignedTo?: string | null): Promise<number> {
  const res = await query<{ total: string }>(
    `SELECT COUNT(*) AS total
       FROM bms_conversations c
      WHERE c.tenant_id = $1
        AND c.status IN ('OPEN','PENDING')
        AND c.unread > 0
        AND ($2::uuid IS NULL OR c.assigned_to_user_id = $2
             OR EXISTS (SELECT 1 FROM bms_conversation_helpers h
                         WHERE h.tenant_id = c.tenant_id AND h.conversation_id = c.id AND h.user_id = $2))`,
    [tenantId, assignedTo ?? null]
  );
  return Number(res.rows[0]?.total ?? 0);
}

// A read must enforce Sales ownership in the same SQL statement that returns data.
// Adapter-only checks can become stale when a conversation is reassigned between
// the check and a nested GraphQL field or timeline read.
export function inboxReadScopeSql(parameter: number): string {
  return `($${parameter}::uuid IS NULL OR c.assigned_to_user_id = $${parameter}::uuid
    OR EXISTS (SELECT 1 FROM bms_conversation_helpers h
      WHERE h.tenant_id = c.tenant_id AND h.conversation_id = c.id
        AND h.user_id = $${parameter}::uuid))`;
}

export async function getConversation(tenantId: string, id: string, restrictedUserId?: string) {
  const res = await query(
    `SELECT c.id, c.channel, c.customer_ref, c.customer_id, c.status,
            c.assigned_to_user_id, au.name AS assigned_name, au.avatar AS assigned_avatar, au.email AS assigned_email,
            c.tags, c.unread, c.last_message, c.last_message_at, c.created_at, c.updated_at,
            COALESCE(NULLIF(cu.name, c.customer_ref), ci.display_name) AS customer_name,
            ci.picture_url AS customer_avatar,
            tc.extra->>'botDisplayName' AS source_display_name,
            tc.extra->>'botBasicId' AS source_handle,
            tc.extra->>'botPictureUrl' AS source_avatar
       FROM bms_conversations c
       LEFT JOIN bms_customers cu ON cu.tenant_id = c.tenant_id AND cu.id = c.customer_id
       LEFT JOIN bms_customer_identities ci
         ON ci.tenant_id = c.tenant_id AND ci.channel = c.channel AND ci.external_ref = c.customer_ref
       LEFT JOIN bms_tenant_channels tc
         ON tc.tenant_id = c.tenant_id AND tc.channel = c.channel
       LEFT JOIN users au ON au.tenant_id = c.tenant_id AND au.id = c.assigned_to_user_id
      WHERE c.tenant_id = $1 AND c.id = $2 AND ${inboxReadScopeSql(3)}`,
    [tenantId, id, restrictedUserId ?? null]
  );
  return res.rows[0] ?? null;
}

/** Sales may open or act on conversations assigned to them as owner or helper. */
export async function canAccessInboxConversation(tenantId: string, conversationId: string, userId: string): Promise<boolean> {
  const res = await query<{ allowed: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM bms_conversations c
        WHERE c.tenant_id = $1 AND c.id = $2
          AND (c.assigned_to_user_id = $3::uuid OR EXISTS (
            SELECT 1 FROM bms_conversation_helpers h
             WHERE h.tenant_id = c.tenant_id AND h.conversation_id = c.id AND h.user_id = $3::uuid
          ))
     ) AS allowed`,
    [tenantId, conversationId, userId]
  );
  return res.rows[0]?.allowed === true;
}

export async function canAccessInboxMessage(tenantId: string, messageId: string, userId: string): Promise<boolean> {
  const res = await query<{ allowed: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM bms_messages m
       JOIN bms_conversations c ON c.tenant_id = m.tenant_id AND c.id = m.conversation_id
        WHERE m.tenant_id = $1 AND m.id = $2
          AND (c.assigned_to_user_id = $3::uuid OR EXISTS (
            SELECT 1 FROM bms_conversation_helpers h
             WHERE h.tenant_id = c.tenant_id AND h.conversation_id = c.id AND h.user_id = $3::uuid
          ))
     ) AS allowed`,
    [tenantId, messageId, userId]
  );
  return res.rows[0]?.allowed === true;
}

export async function listMessages(
  tenantId: string, conversationId: string, limit = 200, restrictedUserId?: string,
) {
  const lim = Math.min(Math.max(limit, 1), 500);
  const res = await query(
    `SELECT id, direction, body, sender, meta, created_at
       FROM (
         SELECT m.id, m.direction, m.body, m.sender, m.meta, m.created_at
           FROM bms_messages m
           JOIN bms_conversations c ON c.tenant_id = m.tenant_id AND c.id = m.conversation_id
          WHERE m.tenant_id = $1 AND m.conversation_id = $2 AND ${inboxReadScopeSql(4)}
          ORDER BY m.created_at DESC, m.id DESC
          LIMIT $3
       ) recent
      ORDER BY created_at, id`,
    [tenantId, conversationId, lim, restrictedUserId ?? null]
  );
  return res.rows;
}

export type AiHistoryTurn = { role: "user" | "assistant"; content: string; latestContent?: string };

function isPersistedPharmacyLabConversation(channel: string, customerRef: string | null | undefined) {
  return channel === "test" && Boolean(customerRef?.startsWith("pharmacy-lab:"));
}

/**
 * หา conversation id ของลูกค้าคนนี้ (ถ้ามีแล้ว) — ใช้ร่วมกันระหว่าง getRecentAiHistory และ
 * bumpAiTurnCounter กันเสียเวลา query ซ้ำ คืน null ถ้ายังไม่เคยมีบทสนทนา (ข้อความแรกของลูกค้า)
 * หรือเป็น channel "test" ทั่วไป (playground ไม่ persist อยู่แล้วเหมือน logConversation)
 * ยกเว้น Pharmacy Lab ซึ่งสร้าง conversation จริงเพื่อทดสอบ approve -> customer
 * confirmation -> order ให้จบในเส้นทางเดียวกัน
 */
export async function resolveConversationId(
  tenantId: string,
  channel: string,
  customerRef: string | null | undefined
): Promise<string | null> {
  if (!customerRef || (channel === "test" && !isPersistedPharmacyLabConversation(channel, customerRef))) return null;
  const conv = await query<{ id: string }>(
    `SELECT id FROM bms_conversations WHERE tenant_id = $1 AND channel = $2 AND customer_ref = $3 LIMIT 1`,
    [tenantId, channel, customerRef]
  );
  return conv.rows[0]?.id ?? null;
}

export async function ensureConversationForPipeline(
  tenantId: string,
  channel: string,
  customerRef: string | null | undefined,
  incoming: string
): Promise<string | null> {
  if (!customerRef || (channel === "test" && !isPersistedPharmacyLabConversation(channel, customerRef))) return null;
  const cust = await query<{ customer_id: string }>(
    `SELECT customer_id FROM bms_customer_identities
      WHERE tenant_id = $1 AND channel = $2 AND external_ref = $3 LIMIT 1`,
    [tenantId, channel, customerRef]
  );
  const customerId = cust.rows[0]?.customer_id ?? null;
  const client = await getClient();
  let conv: { rows: { id: string; inserted: boolean }[] };
  try {
    await beginTenantTx(client, tenantId);
    conv = await client.query<{ id: string; inserted: boolean }>(
      `INSERT INTO bms_conversations
         (tenant_id, channel, customer_ref, customer_id, status, unread, last_message, last_message_at, last_sender_type)
       VALUES ($1, $2, $3, $4, 'OPEN', 0, $5, now(), 'customer')
       ON CONFLICT (tenant_id, channel, customer_ref) DO UPDATE
         SET customer_id = COALESCE(bms_conversations.customer_id, EXCLUDED.customer_id),
             status = CASE WHEN bms_conversations.status = 'CLOSED' THEN 'OPEN' ELSE bms_conversations.status END,
             updated_at = now()
       RETURNING id, (xmax = 0) AS inserted`,
      [tenantId, channel, customerRef, customerId, incoming.slice(0, 500)]
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  const convId = conv.rows[0]?.id ?? null;
  if (conv.rows[0]?.inserted && convId) {
    try {
      await autoAssignConversation(tenantId, convId);
    } catch (error) {
      // The conversation was committed; assignment failure is a separate concern.
      console.error("[BMS] pipeline conversation auto-assignment failed:", error);
    }
  }
  return convId;
}

/**
 * P0 — ดึงบทสนทนาล่าสุดของลูกค้าคนนี้ (ไม่รวมข้อความปัจจุบันที่บันทึกไว้ก่อนเรียก AI) แปลงเป็น alternating user/assistant
 * เพื่อป้อนกลับเข้า AI tool loop (เดิม pipeline.ts ส่งแค่ข้อความปัจจุบันข้อความเดียว ทำให้ AI ไม่เห็น
 * เลยว่าตัวเองเพิ่งถามอะไรไปเมื่อ turn ก่อนหน้า) รับ convId ที่ resolve ไว้แล้ว (null = ยังไม่มีบทสนทนา)
 */
export async function getRecentAiHistory(
  tenantId: string,
  convId: string | null,
  maxMessages = 20
): Promise<AiHistoryTurn[]> {
  if (!convId) return [];

  const res = await query<{ direction: "IN" | "OUT"; body: string }>(
    `SELECT direction, body FROM bms_messages
      WHERE tenant_id = $1 AND conversation_id = $2 AND sender <> 'diagnostic'
        AND COALESCE(meta->'aiTurn'->>'status', '') <> 'PROCESSING'
      ORDER BY created_at DESC, id DESC
      LIMIT $3`,
    [tenantId, convId, Math.min(Math.max(maxMessages, 1), 100)]
  );

  const turns: AiHistoryTurn[] = [];
  for (const row of res.rows.reverse()) {
    const text = (row.body || "").trim();
    if (!text) continue;
    const role: "user" | "assistant" = row.direction === "IN" ? "user" : "assistant";
    const last = turns[turns.length - 1];
    // Claude API ต้องการ role สลับ user/assistant เสมอ — merge ข้อความติดกัน role เดียวกัน
    // (เช่น staff ตอบเองหลายข้อความติดกัน) กัน error strict alternation
    if (last && last.role === role) {
      last.content += `\n${text}`;
      last.latestContent = text;
    } else {
      turns.push({ role, content: text, latestContent: text });
    }
  }
  return turns;
}

export type AiConversationState = {
  product?: string | null;
  size?: string | null;
  qty?: number | null;
  confirmed?: boolean;
  /**
   * รายการทั้งหมดที่ลูกค้าขอ เมื่อขอมาหลายอย่างในข้อความเดียว
   *
   * `product/size/qty` ยังเป็นรายการแรกเสมอ (backward compatible) — คอลัมน์
   * `ai_state` เป็น JSONB จึงไม่ต้องมี migration และแถวเก่าที่ไม่มี field นี้
   * ทำงานเหมือนเดิมทุกอย่าง
   */
  items?: Array<{
    product: string;
    size: string | null;
    qty: number | null;
    unit: string | null;
    /** Server-resolved selling-unit code; never supplied or invented by the model. */
    packCode?: string | null;
  }>;
  /** Bounded server-owned mapping from reply codes (A1/B2) to verified catalog SKUs. */
  pendingCatalogChoices?: import("./catalogChoices").PendingCatalogChoices | null;
  lastIntent?: string | null;
  lastAskedField?: string | null;
  /**
   * ลายนิ้วมือของตะกร้าที่ระบบสรุปให้ลูกค้าดูในเทิร์นก่อน และกำลังรอคำว่า "ยืนยัน"
   *
   * เก็บแค่ลายนิ้วมือ ไม่เก็บตัวรายการ เพราะรายการจริงต้องถูก resolve ใหม่จาก catalog
   * ตอนสร้างบิลอยู่แล้ว (ราคา/สต็อก/หน่วยขายเปลี่ยนได้ระหว่างสองเทิร์น) ค่านี้ทำหน้าที่
   * เดียวคือผูกคำว่า "ยืนยัน" ไว้กับตะกร้าชุดที่ลูกค้าเห็นจริง · JSONB ไม่ต้อง migration
   */
  pendingQuoteFingerprint?: string | null;
  pendingOrderDraft?: import('./orderQuote').OrderQuoteDraft | null;
  /** Server-resolved restaurant request; confirmation revalidates the catalog, never infers lost notes. */
  pendingRestaurantRequest?: import('./restaurantRequestPolicy').RestaurantRequestDraft | null;
  pendingRestaurantReservation?: import('./restaurantReservationPolicy').RestaurantReservationQuote | null;
  pendingBoardGameReservation?: import('./boardGameReservationPolicy').BoardGameReservationQuote | null;
  pendingBoardGameChatAction?: import('./boardGameChatActionPolicy').BoardGameChatActionQuote | null;
  /** Latest server-rendered numbered menu. Codes have meaning only while its exact prompt is latest. */
  pendingConversationChoice?: import('./conversationChoices').PendingConversationChoice | null;
  /** Free quantity input after an exact variant read, never a numbered menu. */
  pendingStockQuantity?: { sku: string; size: string; prompt: string; expiresAt: number } | null;
  /** Verified booking selected for rescheduling while the customer supplies the new date/time. */
  pendingBoardGameReschedule?: (import('./conversationChoices').ConversationChoiceBooking & { expiresAt: number }) | null;
  updatedAt?: string;
};

export async function getAiConversationState(
  tenantId: string,
  convId: string | null
): Promise<AiConversationState> {
  if (!convId) return {};
  const result = await query<{ ai_state: AiConversationState }>(
    `SELECT ai_state FROM bms_conversations WHERE tenant_id = $1 AND id = $2`,
    [tenantId, convId]
  );
  const state = result.rows[0]?.ai_state;
  return state && typeof state === "object" && !Array.isArray(state) ? state : {};
}

export async function setAiConversationState(
  tenantId: string,
  convId: string,
  state: AiConversationState
): Promise<void> {
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId);
    await client.query(
      `UPDATE bms_conversations
          SET ai_state = $3::jsonb, updated_at = now()
        WHERE tenant_id = $1 AND id = $2`,
      [tenantId, convId, JSON.stringify({ ...state, updatedAt: new Date().toISOString() })]
    );
    await client.query("COMMIT");
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    throw error;
  } finally {
    client.release();
  }
}

/** Claim the exact menu snapshot before interpreting a choice as an action. */
export async function consumeAiConversationChoice(
  tenantId: string,
  convId: string,
  pending: NonNullable<AiConversationState["pendingConversationChoice"]>
): Promise<boolean> {
  if (pending.consumed || pending.expiresAt <= Date.now()) return false;
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId);
    const result = await client.query(
      `UPDATE bms_conversations
          SET ai_state = jsonb_set(ai_state, '{pendingConversationChoice,consumed}', 'true'::jsonb), updated_at = now()
        WHERE tenant_id = $1 AND id = $2 AND ai_state->'pendingConversationChoice' = $3::jsonb
        RETURNING id`,
      [tenantId, convId, JSON.stringify(pending)]
    );
    await client.query("COMMIT");
    return result.rowCount === 1;
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    throw error;
  } finally {
    client.release();
  }
}

/**
 * P1 — Turn/Handoff counter (migration 7.28, bms_conversations.ai_consecutive_askbacks)
 * reset=true → กลับเป็น 0 (มีความคืบหน้าจริง เช่น create_order/submit_payment สำเร็จ)
 * reset=false → +1 (AI ตอบไปแต่ไม่คืบหน้า) คืนค่าใหม่หลังอัปเดตให้ caller เทียบ threshold เอง
 */
export async function bumpAiTurnCounter(tenantId: string, convId: string, reset: boolean): Promise<number> {
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId);
    const res = await client.query<{ ai_consecutive_askbacks: number }>(
      `UPDATE bms_conversations
          SET ai_consecutive_askbacks = CASE WHEN $3 THEN 0 ELSE ai_consecutive_askbacks + 1 END,
              updated_at = now()
        WHERE tenant_id = $1 AND id = $2
        RETURNING ai_consecutive_askbacks`,
      [tenantId, convId, reset]
    );
    await client.query("COMMIT");
    return res.rows[0]?.ai_consecutive_askbacks ?? 0;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

// ---- manage --------------------------------------------------
async function lockConversationForScopedWrite(
  client: PoolClient, tenantId: string, id: string, restrictedUserId?: string,
): Promise<{ assigned_to_user_id: string | null; unread: number } | null> {
  const current = await client.query<{ assigned_to_user_id: string | null; unread: number }>(
    `SELECT assigned_to_user_id, unread FROM bms_conversations
      WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [tenantId, id]);
  const row = current.rows[0];
  if (!row) return null;
  if (restrictedUserId && row.assigned_to_user_id !== restrictedUserId) {
    const helper = await client.query(
      `SELECT 1 FROM bms_conversation_helpers
        WHERE tenant_id=$1 AND conversation_id=$2 AND user_id=$3 FOR SHARE`,
      [tenantId, id, restrictedUserId]);
    if (!helper.rowCount) return null;
  }
  return row;
}

// เปลี่ยน staff หลัก — ต้องมี user จริงเสมอ (ทุก conversation ห้ามไม่มี staff)
// ถ้า user คนนี้เคยเป็นผู้ช่วยตอบอยู่ → ถอดออก (เลื่อนขึ้นเป็นเจ้าของแล้ว ห้ามซ้ำสองบทบาท)
export async function assignConversation(
  tenantId: string, id: string, userId: string,
  options: { actor: string; restrictedUserId?: string },
): Promise<boolean> {
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId);
    const current = await lockConversationForScopedWrite(client, tenantId, id, options.restrictedUserId);
    if (!current) {
      await client.query("COMMIT");
      return false;
    }
    const target = await client.query(
      `SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id
        WHERE u.tenant_id=$1 AND u.id=$2 AND r.name IN ('Sales','Manager','Administrator')
        FOR SHARE OF u`, [tenantId, userId]);
    if (!target.rowCount) {
      await client.query("COMMIT");
      return false;
    }
    await client.query(
      `UPDATE bms_conversations SET assigned_to_user_id=$3, updated_at=now()
        WHERE tenant_id=$1 AND id=$2`, [tenantId, id, userId]);
    await client.query(
      `DELETE FROM bms_conversation_helpers
        WHERE tenant_id=$1 AND conversation_id=$2 AND user_id=$3`, [tenantId, id, userId]);
    await client.query(
      `INSERT INTO bms_audit_log (tenant_id,actor,action,target,meta)
       VALUES ($1,$2,'inbox.assign',$3,$4::jsonb)`,
      [tenantId, options.actor, id,
        JSON.stringify({ fromUserId: current.assigned_to_user_id, toUserId: userId })]);
    await client.query("COMMIT");
    publishInboxChanged(tenantId, id, "CONVERSATION_CHANGED");
    return true;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

// ---- staff picker + คนช่วยตอบ (helpers) -----------------------
// จำนวนแชท OPEN/PENDING ที่ user ถืออยู่ = เจ้าของหลัก + ผู้ช่วยตอบ (นับ conversation ไม่ให้ซ้ำ)
// ใช้ถ่วงน้ำหนัก auto-assign + โชว์ใน dropdown — ต้องอยู่ในบริบทที่มี alias u (users) และ $1 = tenant_id
const WORKLOAD_COUNT_SQL = `(
  SELECT COUNT(*) FROM bms_conversations c
   WHERE c.tenant_id = $1 AND c.status IN ('OPEN','PENDING')
     AND (c.assigned_to_user_id = u.id
          OR EXISTS (SELECT 1 FROM bms_conversation_helpers h
                      WHERE h.tenant_id = c.tenant_id AND h.conversation_id = c.id AND h.user_id = u.id))
)`;

/** รายชื่อ staff ที่มอบหมาย/เพิ่มเป็นคนช่วยตอบได้ (Sales/Manager/Administrator — ไม่รวม Warehouse)
 *  พร้อมจำนวนแชท OPEN/PENDING ที่ถืออยู่ (หลัก+ช่วยตอบ) ใช้เรียงลำดับใน dropdown (คนว่างขึ้นก่อน) */
export async function listAssignableStaff(tenantId: string) {
  const res = await query(
    `SELECT u.id, u.name, u.avatar, u.email, r.name AS role, u.is_available,
            ${WORKLOAD_COUNT_SQL}::int AS open_count
       FROM users u
       JOIN roles r ON r.id = u.role_id
      WHERE u.tenant_id = $1 AND r.name IN ('Sales','Manager','Administrator')
      ORDER BY open_count ASC, u.name ASC NULLS LAST`,
    [tenantId]
  );
  return res.rows;
}

export async function addConversationHelper(
  tenantId: string, id: string, userId: string, addedBy: string,
  options: { restrictedUserId?: string } = {},
): Promise<boolean> {
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId);
    const current = await lockConversationForScopedWrite(client, tenantId, id, options.restrictedUserId);
    if (!current || current.assigned_to_user_id === userId) {
      await client.query("COMMIT");
      return false;
    }
    const target = await client.query(
      `SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id
        WHERE u.tenant_id=$1 AND u.id=$2 AND r.name IN ('Sales','Manager','Administrator')
        FOR SHARE OF u`, [tenantId, userId]);
    if (!target.rowCount) {
      await client.query("COMMIT");
      return false;
    }
    const inserted = await client.query(
      `INSERT INTO bms_conversation_helpers (tenant_id,conversation_id,user_id,added_by)
       VALUES ($1,$2,$3,$4) ON CONFLICT (conversation_id,user_id) DO NOTHING`,
      [tenantId, id, userId, addedBy]);
    if (!inserted.rowCount) {
      await client.query("COMMIT");
      return false;
    }
    await client.query(
      `INSERT INTO bms_audit_log (tenant_id,actor,action,target,meta)
       VALUES ($1,$2,'inbox.helper_add',$3,$4::jsonb)`,
      [tenantId, addedBy, id, JSON.stringify({ userId })]);
    await client.query("COMMIT");
    publishInboxChanged(tenantId, id, "CONVERSATION_CHANGED");
    return true;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function removeConversationHelper(
  tenantId: string, id: string, userId: string, actor: string,
  options: { restrictedUserId?: string } = {},
): Promise<boolean> {
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId);
    const current = await lockConversationForScopedWrite(client, tenantId, id, options.restrictedUserId);
    if (!current) {
      await client.query("COMMIT");
      return false;
    }
    const removed = await client.query(
      `DELETE FROM bms_conversation_helpers
        WHERE tenant_id=$1 AND conversation_id=$2 AND user_id=$3`,
      [tenantId, id, userId]);
    if (!removed.rowCount) {
      await client.query("COMMIT");
      return false;
    }
    await client.query(
      `INSERT INTO bms_audit_log (tenant_id,actor,action,target,meta)
       VALUES ($1,$2,'inbox.helper_remove',$3,$4::jsonb)`,
      [tenantId, actor, id, JSON.stringify({ userId })]);
    await client.query("COMMIT");
    publishInboxChanged(tenantId, id, "CONVERSATION_CHANGED");
    return true;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function listConversationHelpers(tenantId: string, id: string, restrictedUserId?: string) {
  const res = await query(
    `SELECT u.id, u.name, u.avatar, u.email
       FROM bms_conversation_helpers h
       JOIN bms_conversations c ON c.tenant_id = h.tenant_id AND c.id = h.conversation_id
       JOIN users u ON u.id = h.user_id AND u.tenant_id = h.tenant_id
      WHERE h.tenant_id = $1 AND h.conversation_id = $2 AND ${inboxReadScopeSql(3)}
      ORDER BY h.added_at`,
    [tenantId, id, restrictedUserId ?? null]
  );
  return res.rows;
}

export async function setUserAvailability(tenantId: string, userId: string, available: boolean): Promise<boolean> {
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId, { editorId: userId });
    const res = await client.query<{ changed: boolean }>(
      `SELECT bms_set_own_inbox_availability($1::uuid, $2::uuid, $3::boolean) AS changed`,
      [tenantId, userId, available]
    );
    await client.query("COMMIT");
    return res.rows[0]?.changed === true;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

// ---- system events (แทรกในสายแชท) ----------------------------
// รวม event มอบหมาย/ช่วยตอบ/เปลี่ยนสถานะ จาก bms_audit_log (target = conversation id)
// resolve ชื่อคนจาก UUID/email → ชื่อจริง เพื่อให้ frontend ประกอบข้อความเองได้
export type SystemEvent = {
  id: string;
  kind: "assign" | "helper_add" | "helper_remove" | "status";
  at: string;
  actorName: string;          // ใครเป็นคนทำ ("ระบบ" ถ้า auto)
  targetName: string | null;  // ผู้ถูกมอบหมาย/ช่วยตอบ (assign/helper)
  statusValue: string | null; // สถานะใหม่ (kind=status)
  auto: boolean;
};

export async function listSystemEvents(
  tenantId: string, conversationId: string, limit = 50, restrictedUserId?: string,
): Promise<SystemEvent[]> {
  const lim = Math.min(Math.max(Number(limit || 50), 1), 200);
  const res = await query<{ id: string; actor: string | null; action: string; meta: any; created_at: any }>(
    `SELECT id, actor, action, meta, created_at
       FROM (
         SELECT a.id, a.actor, a.action, a.meta, a.created_at
           FROM bms_audit_log a
           JOIN bms_conversations c ON c.tenant_id = a.tenant_id AND c.id = $2::uuid
          WHERE a.tenant_id = $1 AND a.target = c.id::text
            AND a.action IN ('inbox.assign','inbox.helper_add','inbox.helper_remove','inbox.status')
            AND ${inboxReadScopeSql(4)}
          ORDER BY a.created_at DESC, a.id DESC
          LIMIT $3
       ) recent
      ORDER BY created_at, id`,
    [tenantId, conversationId, lim, restrictedUserId ?? null]
  );
  if (res.rowCount === 0) return [];

  // เก็บ id/email ที่ต้อง resolve เป็นชื่อ
  const userIds = new Set<string>();
  const emails = new Set<string>();
  for (const r of res.rows) {
    const m = r.meta || {};
    [m.toUserId, m.fromUserId, m.userId].forEach((x: string) => x && userIds.add(x));
    if (r.actor && !r.actor.startsWith("system:") && r.actor.includes("@")) emails.add(r.actor);
  }
  const nameById = new Map<string, string>();
  const nameByEmail = new Map<string, string>();
  if (userIds.size) {
    const u = await query<{ id: string; name: string | null; email: string | null }>(
      `SELECT id, name, email FROM users WHERE tenant_id = $1 AND id = ANY($2::uuid[])`,
      [tenantId, [...userIds]]
    );
    u.rows.forEach((x) => nameById.set(x.id, x.name || x.email || x.id));
  }
  if (emails.size) {
    const u = await query<{ email: string; name: string | null }>(
      `SELECT email, name FROM users WHERE tenant_id = $1 AND email = ANY($2::text[])`,
      [tenantId, [...emails]]
    );
    u.rows.forEach((x) => nameByEmail.set(x.email, x.name || x.email));
  }

  const toISO = (d: any) => (d instanceof Date ? d.toISOString() : String(d));
  const nameOf = (id?: string) => (id ? (nameById.get(id) ?? "ผู้ใช้ที่ถูกลบ") : "ไม่ทราบ");

  return res.rows.map((r) => {
    const m = r.meta || {};
    const auto = m.auto === true || (r.actor?.startsWith("system:") ?? false);
    const actorName = r.actor?.startsWith("system:") ? "ระบบ" : (nameByEmail.get(r.actor ?? "") ?? r.actor ?? "ไม่ทราบ");
    let kind: SystemEvent["kind"] = "assign";
    let targetName: string | null = null;
    let statusValue: string | null = null;
    if (r.action === "inbox.assign") { kind = "assign"; targetName = nameOf(m.toUserId); }
    else if (r.action === "inbox.helper_add") { kind = "helper_add"; targetName = nameOf(m.userId); }
    else if (r.action === "inbox.helper_remove") { kind = "helper_remove"; targetName = nameOf(m.userId); }
    else if (r.action === "inbox.status") { kind = "status"; statusValue = m.status ?? null; }
    return { id: String(r.id), kind, at: toISO(r.created_at), actorName, targetName, statusValue, auto };
  });
}

export async function setConversationStatus(
  tenantId: string, id: string, status: ConvStatus,
  options: { actor: string; restrictedUserId?: string },
): Promise<boolean> {
  if (!["OPEN", "PENDING", "CLOSED"].includes(status)) return false;
  const client = await getClient();
  let ok = false;
  try {
    await beginTenantTx(client, tenantId);
    const current = await lockConversationForScopedWrite(client, tenantId, id, options.restrictedUserId);
    if (current) {
      const res = await client.query(
        `UPDATE bms_conversations SET status = $3,
           tags = CASE WHEN $3 = 'CLOSED' THEN array_remove(tags, 'sales-callback') ELSE tags END,
           updated_at = now() WHERE tenant_id = $1 AND id = $2`,
        [tenantId, id, status]
      );
      ok = (res.rowCount ?? 0) > 0;
      if (ok) await client.query(
        `INSERT INTO bms_audit_log (tenant_id,actor,action,target,meta)
         VALUES ($1,$2,'inbox.status',$3,$4::jsonb)`,
        [tenantId, options.actor, id, JSON.stringify({ status })]);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  if (ok) publishInboxChanged(tenantId, id, "CONVERSATION_CHANGED");
  return ok;
}

export async function setConversationTags(
  tenantId: string, id: string, tags: string[],
  options: { actor: string; restrictedUserId?: string },
): Promise<boolean> {
  const clean = Array.from(new Set(tags.map((t) => t.trim()).filter(Boolean))).slice(0, 30);
  const client = await getClient();
  let ok = false;
  try {
    await beginTenantTx(client, tenantId);
    const current = await lockConversationForScopedWrite(client, tenantId, id, options.restrictedUserId);
    if (current) {
      const res = await client.query(
        `UPDATE bms_conversations SET tags=$3, updated_at=now()
          WHERE tenant_id=$1 AND id=$2`, [tenantId, id, clean]);
      ok = (res.rowCount ?? 0) > 0;
      if (ok) await client.query(
        `INSERT INTO bms_audit_log (tenant_id,actor,action,target,meta)
         VALUES ($1,$2,'inbox.tags',$3,'{}'::jsonb)`,
        [tenantId, options.actor, id]);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  if (ok) publishInboxChanged(tenantId, id, "CONVERSATION_CHANGED");
  return ok;
}

export async function markRead(
  tenantId: string, id: string, options: { restrictedUserId?: string; observedLatestMessageId?: string | null } = {},
): Promise<boolean> {
  const observedId = options.observedLatestMessageId ?? null;
  if (observedId && (!/^[1-9]\d{0,18}$/.test(observedId) || BigInt(observedId) > 9223372036854775807n))
    return false;
  const client = await getClient();
  let changed = false;
  let currentUnread = 0;
  try {
    await beginTenantTx(client, tenantId);
    const current = await lockConversationForScopedWrite(client, tenantId, id, options.restrictedUserId);
    if (!current) {
      await client.query("COMMIT");
      return false;
    }
    currentUnread = current.unread;
    const updated = await client.query(
      `UPDATE bms_conversations SET unread=0, updated_at=now()
        WHERE tenant_id=$1 AND id=$2 AND unread>0
          AND ($3::bigint IS NULL OR (
            EXISTS (SELECT 1 FROM bms_messages seen
                     WHERE seen.tenant_id=bms_conversations.tenant_id
                       AND seen.conversation_id=bms_conversations.id AND seen.id=$3::bigint)
            AND NOT EXISTS (SELECT 1 FROM bms_messages newer
                            WHERE newer.tenant_id=bms_conversations.tenant_id
                              AND newer.conversation_id=bms_conversations.id
                              AND newer.direction='IN' AND newer.id>$3::bigint)
          ))`, [tenantId, id, observedId]);
    changed = Boolean(updated.rowCount);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  if (changed) publishInboxChanged(tenantId, id, "READ_CHANGED");
  return !observedId || changed || currentUnread === 0;
}

// ---- notes (internal) ----------------------------------------
// mentionedUserIds มาจาก @picker ฝั่ง client ตรงๆ (ไม่ regex-parse body) — กัน
// ปัญหาชื่อซ้ำ/สะกดผิด; "@ชื่อ" ใน body เป็นแค่ข้อความ display เฉยๆ
export async function addNote(
  tenantId: string,
  id: string,
  author: string | null,
  body: string,
  mentionedUserIds?: string[] | null,
  options: { restrictedUserId?: string } = {},
) {
  const text = body.trim();
  if (!text) return null;
  const client = await getClient();
  let note: { id: string | number; author: string | null; body: string; created_at: Date | string;
    mentionedUserIds: string[] } | null = null;
  try {
    await beginTenantTx(client, tenantId);
    const current = await lockConversationForScopedWrite(client, tenantId, id, options.restrictedUserId);
    if (!current) {
      await client.query("COMMIT");
      return null;
    }
    const res = await client.query<{
      id: string | number; author: string | null; body: string; created_at: Date | string;
    }>(
      `INSERT INTO bms_conversation_notes (tenant_id,conversation_id,author,body)
       VALUES ($1,$2,$3,$4) RETURNING id,author,body,created_at`,
      [tenantId, id, author, text]);
    if (!res.rows[0]) throw new Error("Inbox note was not saved");
    note = { ...res.rows[0], mentionedUserIds: [] };
    const requestedIds = [...new Set(mentionedUserIds ?? [])];
    if (requestedIds.length) {
      const valid = await client.query<{ id: string }>(
        `SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id
          WHERE u.tenant_id=$1 AND u.id=ANY($2::uuid[])
            AND (r.name IN ('Sales','Manager','Administrator') OR u.is_licensed_pharmacist=TRUE)`,
        [tenantId, requestedIds]);
      note.mentionedUserIds = valid.rows.map(row => row.id);
      for (const userId of note.mentionedUserIds) {
        await client.query(
          `INSERT INTO bms_conversation_note_mentions
            (tenant_id,note_id,conversation_id,mentioned_user_id) VALUES ($1,$2,$3,$4)`,
          [tenantId, note.id, id, userId]);
      }
    }
    await client.query(
      `INSERT INTO bms_audit_log (tenant_id,actor,action,target,meta)
       VALUES ($1,$2,'inbox.note',$3,$4::jsonb)`,
      [tenantId, author ?? "system:inbox", id,
        JSON.stringify({ mentionedCount: note.mentionedUserIds.length })]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  if (!note) return null;
  publishInboxChanged(tenantId, id, "CONVERSATION_CHANGED");
  for (const userId of note.mentionedUserIds) {
    // Notifications are best-effort after the note and mention evidence commit.
    try {
      await createNotification({
        user_id: userId,
        type: "bms_mention",
        title: `${author || "เพื่อนร่วมทีม"} กล่าวถึงคุณในแชท`,
        message: note.body.slice(0, 200),
        entity_type: "bms_conversation_note_mention",
        entity_id: id, // conversation_id เป็น UUID ตรงกับคอลัมน์ entity_id — note.id เป็น bigint ใส่ตรงไม่ได้
        data: { tenantId, conversationId: id, noteId: note.id },
      });
    } catch (error) {
      console.error("[BMS] mention notification failed:", error);
    }
  }
  return note;
}

export async function listNotes(tenantId: string, id: string, limit = 50, restrictedUserId?: string) {
  const lim = Math.min(Math.max(Number(limit || 50), 1), 200);
  const res = await query(
    `SELECT n.id, n.author, n.body, n.created_at,
            COALESCE(
              (SELECT array_agg(m.mentioned_user_id) FROM bms_conversation_note_mentions m
                WHERE m.tenant_id = n.tenant_id AND m.note_id = n.id),
              '{}'
            ) AS mentioned_user_ids
       FROM bms_conversation_notes n
       JOIN bms_conversations c ON c.tenant_id = n.tenant_id AND c.id = n.conversation_id
      WHERE n.tenant_id = $1 AND n.conversation_id = $2 AND ${inboxReadScopeSql(4)}
      ORDER BY n.created_at DESC, n.id DESC
      LIMIT $3`,
    [tenantId, id, lim, restrictedUserId ?? null]
  );
  return res.rows;
}

// ---- @mention ของฉัน (badge + หน้า "เมนชันของฉัน") ------------
export async function countUnreadMentions(tenantId: string, userId: string): Promise<number> {
  const res = await query<{ total: string }>(
    `SELECT COUNT(*) AS total FROM bms_conversation_note_mentions
      WHERE tenant_id = $1 AND mentioned_user_id = $2 AND read_at IS NULL`,
    [tenantId, userId]
  );
  return Number(res.rows[0]?.total ?? 0);
}

export async function listMyMentions(
  tenantId: string,
  userId: string,
  opts: { unreadOnly?: boolean; limit?: number } = {}
) {
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
  const res = await query(
    `SELECT m.id, m.conversation_id, m.read_at, m.created_at,
            n.author, n.body,
            c.channel,
            COALESCE(NULLIF(cu.name, c.customer_ref), ci.display_name) AS customer_name
       FROM bms_conversation_note_mentions m
       JOIN bms_conversation_notes n ON n.tenant_id = m.tenant_id AND n.id = m.note_id
       JOIN bms_conversations c ON c.tenant_id = m.tenant_id AND c.id = m.conversation_id
       LEFT JOIN bms_customers cu ON cu.tenant_id = c.tenant_id AND cu.id = c.customer_id
       LEFT JOIN bms_customer_identities ci
         ON ci.tenant_id = c.tenant_id AND ci.channel = c.channel AND ci.external_ref = c.customer_ref
      WHERE m.tenant_id = $1 AND m.mentioned_user_id = $2
        AND ($3::boolean IS FALSE OR m.read_at IS NULL)
      ORDER BY m.created_at DESC, m.id DESC
      LIMIT $4`,
    [tenantId, userId, opts.unreadOnly ?? false, limit]
  );
  return res.rows;
}

export async function markMentionRead(tenantId: string, userId: string, mentionId: string): Promise<boolean> {
  return (await markMentionsReadInTenant(tenantId, userId, mentionId)) > 0;
}

export async function markAllMentionsRead(tenantId: string, userId: string): Promise<number> {
  return markMentionsReadInTenant(tenantId, userId);
}

async function markMentionsReadInTenant(
  tenantId: string, userId: string, mentionId?: string,
): Promise<number> {
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId);
    const res = await client.query(
      `UPDATE bms_conversation_note_mentions SET read_at = now()
        WHERE tenant_id = $1 AND mentioned_user_id = $2 AND read_at IS NULL
          AND ($3::bigint IS NULL OR id = $3::bigint)`,
      [tenantId, userId, mentionId ?? null]
    );
    await client.query("COMMIT");
    return res.rowCount ?? 0;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

// ---- staff reply (persist + ยิงกลับช่องทาง) ------------------
export type SendResult = { status: "SENT"; delivered: boolean; partial?: boolean; uncertain?: boolean;
  deliveryFailed?: boolean; statusUnconfirmed?: boolean;
  messageId?: string; messageBody?: string } | { status: "NOT_FOUND" } | { status: "EMPTY" } | { status: "NOT_RETRYABLE" }
  | { status: "REQUEST_MISMATCH" };

const META_GRAPH_VERSION = process.env.META_GRAPH_VERSION || "v26.0";

export function isFakeCustomerRef(customerRef: string | null | undefined): boolean {
  return /^FAKE-/i.test(customerRef?.trim() ?? "");
}

/**
 * ยิงข้อความออกช่องทางจริง (คืน true ถ้าส่งสำเร็จ)
 *   • line              → LINE push API
 *   • facebook/instagram → Meta Graph Send API (/me/messages)
 *   • web               → ไม่ต้อง push (ตอบผ่าน HTTP response ของ widget)
 *   • tiktok            → ยังไม่ผูก send API — persist อย่างเดียว
 */
export type ChannelDeliveryResult = { delivered: boolean; providerMessageIds: string[]; partial?: boolean; uncertain?: boolean };

async function recordOutboundHealthBestEffort(tenantId: string, channel: string, write: () => Promise<void>): Promise<void> {
  try {
    await write();
  } catch (error) {
    // Channel telemetry cannot turn a provider-accepted message into a retryable failure.
    console.error("[BMS] outbound channel health write failed:", { tenantId, channel,
      error: error instanceof Error ? error.message : "unknown error" });
  }
}

/** Either the final result (nothing to send), or the provider call that is ready to run. */
type PreparedDelivery = ChannelDeliveryResult | (() => Promise<ChannelDeliveryResult>);

export async function deliverToChannelTracked(
  tenantId: string, channel: string, to: string | null, text: string, attachment?: Attachment | null
): Promise<ChannelDeliveryResult> {
  const prepared = await prepareChannelDelivery(tenantId, channel, to, text, attachment);
  return typeof prepared === "function" ? prepared() : prepared;
}

/**
 * Send a message whose PENDING row is already committed. An error while preparing (media, channel
 * settings, messaging window) happens before any provider request, so it is a plain failure that
 * staff may send again. Only an error from the provider call itself is unknown, returned as null.
 */
async function deliverCommittedMessage(
  tenantId: string, channel: string, to: string | null, text: string, attachment?: Attachment | null
): Promise<ChannelDeliveryResult | null> {
  let prepared: PreparedDelivery;
  try {
    prepared = await prepareChannelDelivery(tenantId, channel, to, text, attachment);
  } catch (error) {
    console.error("[BMS] Inbox outbound preparation failed before contacting the provider:", error);
    return { delivered: false, providerMessageIds: [] };
  }
  if (typeof prepared !== "function") return prepared;
  try {
    return await prepared();
  } catch (error) {
    // We cannot prove whether an external request was accepted. Keep PENDING so
    // a second click cannot automatically send the same message again.
    console.error("[BMS] Inbox outbound delivery outcome is unknown:", error);
    return null;
  }
}

/** Everything that must be known before a provider is contacted. This function never contacts one. */
async function prepareChannelDelivery(
  tenantId: string, channel: string, to: string | null, text: string, attachment?: Attachment | null
): Promise<PreparedDelivery> {
  if (!to) return { delivered: false, providerMessageIds: [] };
  // Fake-data conversations must exercise the Inbox flow without contacting real channel APIs.
  if (isFakeCustomerRef(to)) return { delivered: true, providerMessageIds: [] };
  const mediaUrl = attachment ? absoluteUrl(await outboundInboxMediaUrl(tenantId, attachment.url)) : null;
  if (attachment?.url.startsWith("/api/bms/inbox/media/") && !/^https:\/\//i.test(mediaUrl || "")) {
    await recordOutboundHealthBestEffort(tenantId, channel,
      () => recordOutboundError(tenantId, channel, 400, "Public HTTPS base URL is not configured for Inbox media"));
    return { delivered: false, providerMessageIds: [] };
  }
  const img = attachment && isImageMime(attachment.mimeType) ? mediaUrl : null;
  // ไฟล์ที่ไม่ใช่รูป → แนบเป็นลิงก์ท้ายข้อความ (channel ส่วนใหญ่ไม่มี generic file message)
  const fileLink = attachment && !img ? mediaUrl : null;
  const outText = [text, fileLink].filter(Boolean).join(fileLink ? "\n" : "");

  if (channel === "line") {
    const cfg = await getChannel(tenantId, "line");
    if (!cfg?.active || !cfg.access_token) return { delivered: false, providerMessageIds: [] };
    const messages: any[] = [];
    if (outText) messages.push({ type: "text", text: outText });
    if (img) messages.push({ type: "image", originalContentUrl: img, previewImageUrl: img });
    if (messages.length === 0) return { delivered: false, providerMessageIds: [] };
    return async () => { try {
      const resp = await fetch("https://api.line.me/v2/bot/message/push", {
        method: "POST",
        signal: AbortSignal.timeout(15_000),
        headers: { "content-type": "application/json", authorization: `Bearer ${cfg.access_token}` },
        body: JSON.stringify({ to, messages }),
      });
      if (resp.ok) {
        await recordOutboundHealthBestEffort(tenantId, "line", () => recordOutboundSuccess(tenantId, "line"));
      } else {
        const detail = formatOutboundErrorDetail(resp, await resp.text().catch(() => ""));
        await recordOutboundHealthBestEffort(tenantId, "line", () => recordOutboundError(tenantId, "line", resp.status, detail));
      }
      return { delivered: resp.ok, providerMessageIds: [] };
    } catch (e) {
      console.error("[BMS] LINE push failed:", e);
      // A transport failure does not prove that LINE rejected the request.
      return { delivered: false, providerMessageIds: [], uncertain: true };
    } };
  }

  if (channel === "facebook" || channel === "instagram") {
    const cfg = await getChannel(tenantId, channel);
    if (!cfg?.active || !cfg.access_token || !cfg.external_account_id) {
      return { delivered: false, providerMessageIds: [] };
    }
    // RESPONSE is valid only in Meta's standard customer-service window. The latest inbound row
    // is server evidence; order intent, a stored PSID or a previous outbound message is not consent.
    const window = await query<{ allowed: boolean }>(
      `SELECT EXISTS(
         SELECT 1 FROM bms_channel_inbound_jobs j
        WHERE j.tenant_id=$1 AND j.channel=$2 AND j.customer_ref=$3
          AND j.external_account_id=$4 AND j.created_at>=now()-interval '24 hours'
       ) AS allowed`,
      [tenantId, channel, to, cfg.external_account_id],
    );
    if (!window.rows[0]?.allowed) {
      await recordOutboundHealthBestEffort(tenantId, channel,
        () => recordOutboundError(tenantId, channel, 400, "Meta 24-hour messaging window is closed"));
      return { delivered: false, providerMessageIds: [] };
    }
    const url = `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(cfg.external_account_id)}/messages`;
    const send = async (msg: any) => {
      const response = await fetch(url, {
        method: "POST", signal: AbortSignal.timeout(15_000),
        headers: { "content-type": "application/json", authorization: `Bearer ${cfg.access_token}` },
        body: JSON.stringify({ recipient: { id: to }, messaging_type: "RESPONSE", message: msg }),
      });
      const bodyText = typeof response.text === "function" ? await response.text().catch(() => "") : "";
      let providerMessageId: string | null = null;
      if (response.ok) {
        try {
          const parsed = JSON.parse(bodyText || "{}");
          providerMessageId = typeof parsed?.message_id === "string" ? parsed.message_id.slice(0, 500) : null;
        } catch {}
      }
      return { response, bodyText, providerMessageId };
    };
    return async () => {
    let ok = true;
    let acceptedParts = 0;
    let lastFailed: { response: Response; bodyText: string } | null = null;
    const providerMessageIds: string[] = [];
    try {
      if (outText) {
        const sent = await send({ text: outText });
        if (!sent.response.ok) lastFailed = sent;
        if (sent.response.ok) acceptedParts++;
        if (sent.providerMessageId) providerMessageIds.push(sent.providerMessageId);
        ok = sent.response.ok && ok;
      }
      if (img) {
        const sent = await send({ attachment: { type: "image", payload: { url: img, is_reusable: true } } });
        if (!sent.response.ok) lastFailed = sent;
        if (sent.response.ok) acceptedParts++;
        if (sent.providerMessageId) providerMessageIds.push(sent.providerMessageId);
        ok = sent.response.ok && ok;
      }
      if (lastFailed) {
        const failure = lastFailed;
        const detail = formatOutboundErrorDetail(failure.response, failure.bodyText);
        await recordOutboundHealthBestEffort(tenantId, channel,
          () => recordOutboundError(tenantId, channel, failure.response.status, detail));
      } else {
        await recordOutboundHealthBestEffort(tenantId, channel, () => recordOutboundSuccess(tenantId, channel));
      }
      return { delivered: ok, providerMessageIds, partial: !ok && acceptedParts > 0 };
    } catch (e) {
      console.error(`[BMS] ${channel} send failed:`, e);
      return { delivered: false, providerMessageIds,
        ...(acceptedParts > 0 ? { partial: true } : { uncertain: true }) };
    }
    };
  }

  // web (ตอบผ่าน HTTP response) / tiktok (ยังไม่ผูก API) → persist อย่างเดียว
  return { delivered: false, providerMessageIds: [] };
}

export async function deliverToChannel(
  tenantId: string, channel: string, to: string | null, text: string, attachment?: Attachment | null
): Promise<boolean> {
  return (await deliverToChannelTracked(tenantId, channel, to, text, attachment)).delivered;
}

/**
 * Lock the conversation before its messages, the same order as sends, retries and Meta echoes.
 * With the lock held, an echo has either already written its own row (merged below) or will find
 * the provider id we are about to save.
 */
async function lockConversationOfMessage(client: PoolClient, tenantId: string, messageId: string): Promise<void> {
  await client.query(
    `SELECT id FROM bms_conversations
      WHERE tenant_id=$1 AND id=(SELECT conversation_id FROM bms_messages WHERE tenant_id=$1 AND id=$2)
      FOR UPDATE`,
    [tenantId, messageId]
  );
}

/** Fold a Meta echo that arrived before we knew the provider id into the message it repeats. */
async function mergeEarlyEchoes(
  client: PoolClient, tenantId: string, messageId: string, providerMessageIds: string[], source: "staff" | "ai"
): Promise<void> {
  const merged = await client.query(
    `WITH ours AS (
       SELECT id, conversation_id FROM bms_messages WHERE tenant_id=$1 AND id=$2
     ), echo AS (
       DELETE FROM bms_messages e USING ours
        WHERE e.tenant_id=$1 AND e.conversation_id=ours.conversation_id AND e.id<>ours.id
          AND e.direction='OUT' AND e.sender LIKE 'provider:%' AND (e.meta->'providerMessageIds') ?| $3::text[]
        RETURNING e.meta
     ), seen AS (
       SELECT MAX(meta->>'echoedAt') AS echoed, MAX(meta->>'deliveredAt') AS delivered, MAX(meta->>'readAt') AS read
         FROM echo HAVING COUNT(*)>0
     )
     UPDATE bms_messages m
        SET meta=m.meta || jsonb_strip_nulls(jsonb_build_object(
              'echoedAt', seen.echoed, 'deliveredAt', seen.delivered, 'readAt', seen.read,
              'status', CASE WHEN m.meta->>'status'<>'SENT' THEN NULL
                             WHEN seen.read IS NOT NULL THEN 'READ'
                             WHEN seen.delivered IS NOT NULL THEN 'DELIVERED' END))
       FROM seen WHERE m.tenant_id=$1 AND m.id=$2
      RETURNING m.conversation_id`,
    [tenantId, messageId, providerMessageIds]
  );
  if (!merged.rowCount) return;
  // The echo had marked the chat as answered from outside BMS; restore who really spoke last.
  await client.query(
    `UPDATE bms_conversations SET last_sender_type=$3, updated_at=now()
      WHERE tenant_id=$1 AND id=$2
        AND NOT EXISTS (SELECT 1 FROM bms_messages newer
                         WHERE newer.tenant_id=$1 AND newer.conversation_id=$2 AND newer.id>$4::bigint)`,
    [tenantId, merged.rows[0].conversation_id, source, messageId]
  );
}

export async function recordAiReplyDelivery(
  tenantId: string,
  messageId: string,
  delivery: ChannelDeliveryResult,
): Promise<void> {
  const bounded = [...new Set(delivery.providerMessageIds.filter(Boolean).map((id) => id.slice(0, 500)))].slice(0, 10);
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId);
    if (bounded.length) await lockConversationOfMessage(client, tenantId, messageId);
    const updated = await client.query<{ conversation_id: string }>(
      `UPDATE bms_messages
          SET meta=meta || jsonb_build_object('delivered',
            CASE WHEN meta->>'status' IN ('DELIVERED','READ') THEN true ELSE $3::boolean END,'status',
            CASE WHEN meta->>'status' IN ('DELIVERED','READ') THEN meta->>'status'
                 WHEN $5::boolean THEN 'PARTIAL'
                 WHEN $6::boolean THEN 'PENDING'
                 WHEN $3::boolean THEN 'SENT' ELSE 'FAILED' END,
            'providerMessageIds',CASE WHEN jsonb_array_length($4::jsonb)>0 THEN $4::jsonb
              ELSE COALESCE(meta->'providerMessageIds','[]'::jsonb) END)
        WHERE tenant_id=$1 AND id=$2 AND direction='OUT' AND sender='ai'
        RETURNING conversation_id`,
      [tenantId, messageId, delivery.delivered, JSON.stringify(bounded), Boolean(delivery.partial), Boolean(delivery.uncertain)],
    );
    if (bounded.length) await mergeEarlyEchoes(client, tenantId, messageId, bounded, "ai");
    await client.query("COMMIT");
    if (updated.rows[0]) publishInboxChanged(tenantId, updated.rows[0].conversation_id, "MESSAGES_CHANGED", "ai", messageId);
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function finalizeInboxOutbound(
  tenantId: string, conversationId: string, messageId: string,
  delivery: ChannelDeliveryResult, channel: string, source: "staff" | "ai"
): Promise<boolean> {
  let client: PoolClient | null = null;
  try {
    client = await getClient();
    await beginTenantTx(client, tenantId);
    const providerIds = delivery.providerMessageIds.filter(Boolean);
    if (providerIds.length) await lockConversationOfMessage(client, tenantId, messageId);
    await client.query(
      `UPDATE bms_messages SET meta = meta || $3::jsonb || jsonb_build_object(
          'delivered', CASE WHEN meta->>'status' IN ('DELIVERED','READ') THEN true
                            WHEN meta->>'status'='PARTIAL' THEN false
                            ELSE ($3::jsonb->>'delivered')::boolean END,
          'status', CASE WHEN meta->>'status' IN ('DELIVERED','READ','PARTIAL') THEN meta->>'status'
                         ELSE $3::jsonb->>'status' END)
        WHERE tenant_id = $1 AND id = $2 AND direction = 'OUT'`,
      [tenantId, messageId, JSON.stringify({ delivered: delivery.delivered,
        status: delivery.partial ? "PARTIAL" : delivery.uncertain ? "PENDING" : outboundStatus(channel, delivery.delivered),
        providerMessageIds: delivery.providerMessageIds })]
    );
    if (providerIds.length) await mergeEarlyEchoes(client, tenantId, messageId, providerIds, source);
    await client.query("COMMIT");
    publishInboxChanged(tenantId, conversationId, "MESSAGES_CHANGED", source, messageId);
    return true;
  } catch (error) {
    await client?.query("ROLLBACK").catch(() => undefined);
    // The provider may already have accepted the message. Leave the durable
    // PENDING row for reconciliation instead of making it retryable.
    console.error("[BMS] Inbox outbound delivery state update failed:", error);
    return false;
  } finally {
    client?.release();
  }
}

const withCouponWalletLink = (text: string, link: string) => `${text}\n\nดูคูปองของคุณ / View your coupons:\n${link}`;

/**
 * `idempotencyKey` identifies one draft. Sending the same draft again returns the stored outcome
 * without a second message; the same key with other content is refused. A caller without a key
 * (older Mobile builds) keeps the previous behaviour.
 */
export async function sendStaffMessage(
  tenantId: string,
  conversationId: string,
  body: string,
  staff: string | null,
  attachment?: Attachment | null,
  options: { restrictedUserId?: string; idempotencyKey?: string | null } = {}
): Promise<SendResult> {
  const requestKey = options.idempotencyKey?.trim() || null;
  const text = (body || "").trim();
  const att = attachment?.url ? attachment : null;
  if (!text && !att) return { status: "EMPTY" };
  let channel = "";
  let customerRef: string | null = null;
  let messageId = "";
  let outgoingText = text;
  let couponWalletLink: string | null = null;
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId, { editorId: staff });
    // The row lock serializes an assignment change with the Sales access check.
    const conv = await client.query<{ channel: string; customer_ref: string | null; customer_id: string | null }>(
      `SELECT c.channel, c.customer_ref, c.customer_id
         FROM bms_conversations c
        WHERE c.tenant_id = $1 AND c.id = $2
          AND ($3::uuid IS NULL OR c.assigned_to_user_id = $3::uuid OR EXISTS (
            SELECT 1 FROM bms_conversation_helpers h
             WHERE h.tenant_id = c.tenant_id AND h.conversation_id = c.id AND h.user_id = $3::uuid
          ))
        FOR UPDATE OF c`,
      [tenantId, conversationId, options.restrictedUserId ?? null]
    );
    if (!conv.rows[0]) {
      await client.query("COMMIT");
      return { status: "NOT_FOUND" };
    }
    if (requestKey) {
      // The conversation lock above serializes two copies of the same request.
      const earlier = await client.query<{ id: string; body: string; meta: any }>(
        `SELECT id, body, meta FROM bms_messages
          WHERE tenant_id = $1 AND conversation_id = $2 AND direction = 'OUT'
            AND meta->>'idempotencyKey' = $3 LIMIT 1`,
        [tenantId, conversationId, requestKey]
      );
      if (earlier.rows[0]) {
        await client.query("COMMIT");
        const { id, body: sentBody, meta } = earlier.rows[0];
        const sameText = sentBody === (meta?.couponWalletLink ? withCouponWalletLink(text, meta.couponWalletLink) : text);
        if (!sameText || (meta?.attachment?.url ?? null) !== (att?.url ?? null)) return { status: "REQUEST_MISMATCH" };
        const state = meta?.status;
        return { status: "SENT", delivered: meta?.delivered === true,
          ...(state === "PARTIAL" ? { partial: true } : {}), ...(state === "PENDING" ? { uncertain: true } : {}),
          ...(state === "FAILED" ? { deliveryFailed: true } : {}), messageId: String(id) };
      }
    }
    // Check conversation access before revealing whether an attachment exists.
    if (att) await outboundInboxMediaUrl(tenantId, att.url);
    channel = conv.rows[0].channel;
    customerRef = conv.rows[0].customer_ref;
    const customerId = conv.rows[0].customer_id ?? null;
    const couponCode = couponCodeFromShareText(text);
    // A locally saved reply on web/TikTok/marketplaces never reaches the customer.
    // Do not assign a coupon wallet based on a message that was not delivered.
    if (channelSupportsPush(channel) && couponCode && customerId && !/\/coupon\/wallet\?t=/i.test(text)) {
      await client.query("SAVEPOINT inbox_coupon_assign");
      try {
        const assigned = await assignCouponToCustomerInTx(client, tenantId, customerId, couponCode, {
          actor: staff, source: "MANUAL_CHAT", note: "Assigned from Inbox coupon share",
        });
        if (assigned) {
          const token = createCouponWalletToken({ tenantId, customerId });
          couponWalletLink = absoluteUrl(`/coupon/wallet?t=${encodeURIComponent(token)}`);
          outgoingText = withCouponWalletLink(text, couponWalletLink);
        }
        await client.query("RELEASE SAVEPOINT inbox_coupon_assign");
      } catch (error) {
        await client.query("ROLLBACK TO SAVEPOINT inbox_coupon_assign");
        await client.query("RELEASE SAVEPOINT inbox_coupon_assign");
        console.error("[BMS] assign customer coupon wallet failed:", error);
      }
    }
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO bms_messages (tenant_id, conversation_id, direction, body, sender, meta)
       VALUES ($1, $2, 'OUT', $3, $4, $5) RETURNING id`,
      [tenantId, conversationId, outgoingText, `staff:${staff ?? "admin"}`, JSON.stringify({
        delivered: false, status: channelSupportsPush(channel) ? "PENDING" : "SENT",
        simulated: isFakeCustomerRef(customerRef), attachment: att, couponWalletLink,
        providerMessageIds: [], ...(requestKey ? { idempotencyKey: requestKey } : {}),
      })]
    );
    messageId = String(inserted.rows[0].id);
    await client.query(
      `UPDATE bms_conversations SET last_message = $3, last_message_at = now(),
         last_sender_type = 'staff', updated_at = now()
       WHERE tenant_id = $1 AND id = $2`,
      [tenantId, conversationId, messagePreview(outgoingText, att).slice(0, 500)]
    );
    await client.query(
      `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
       VALUES ($1, $2, 'inbox.reply', $3, $4::jsonb)`,
      [tenantId, staff ?? "system", conversationId, JSON.stringify({ messageId })]
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  publishInboxChanged(tenantId, conversationId, "MESSAGES_CHANGED", "staff", messageId);
  const delivery = await deliverCommittedMessage(tenantId, channel, customerRef, outgoingText, att);
  if (!delivery) return { status: "SENT", delivered: false, uncertain: true, messageId };
  const delivered = delivery.delivered;
  const statusSaved = await finalizeInboxOutbound(tenantId, conversationId, messageId, delivery, channel, "staff");
  return { status: "SENT", delivered, ...(delivery.partial ? { partial: true } : {}),
    ...(delivery.uncertain ? { uncertain: true } : {}),
    ...(!statusSaved ? { statusUnconfirmed: true } : {}),
    ...(!delivered && !delivery.partial && !delivery.uncertain && channelSupportsPush(channel)
      ? { deliveryFailed: true } : {}), messageId };
}

async function sendAutomatedInboxMessage(
  tenantId: string, conversationId: string, text: string, meta: Record<string, unknown>
): Promise<SendResult> {
  if (!text) return { status: "EMPTY" };
  let channel = "";
  let customerRef: string | null = null;
  let messageId = "";
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId);
    const conv = await client.query<{ channel: string; customer_ref: string | null }>(
      `SELECT channel, customer_ref FROM bms_conversations
        WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
      [tenantId, conversationId]
    );
    if (!conv.rows[0]) {
      await client.query("COMMIT");
      return { status: "NOT_FOUND" };
    }
    channel = conv.rows[0].channel;
    customerRef = conv.rows[0].customer_ref;
    if (meta.followup === true && typeof meta.jobId === "string" &&
        Number.isSafeInteger(meta.retryIndex) && Number(meta.retryIndex) >= 0) {
      // A leased follow-up can run again after a crash. The conversation lock
      // serializes same-round attempts, and a committed draft is the send claim.
      const existing = await client.query<{ id: string; body: string; meta: { status?: string; delivered?: boolean } }>(
        `SELECT id, body, meta FROM bms_messages
          WHERE tenant_id=$1 AND conversation_id=$2 AND direction='OUT' AND sender='ai'
            AND meta->>'jobId'=$3 AND meta->>'retryIndex'=$4
          LIMIT 1`,
        [tenantId, conversationId, meta.jobId, String(meta.retryIndex)]
      );
      if (existing.rows[0]) {
        await client.query("COMMIT");
        return { status: "SENT", delivered: existing.rows[0].meta?.delivered === true,
          ...(existing.rows[0].meta?.status === "PENDING" ? { uncertain: true } : {}),
          ...(existing.rows[0].meta?.status === "PARTIAL" ? { partial: true } : {}),
          messageId: String(existing.rows[0].id), messageBody: existing.rows[0].body };
      }
    }
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO bms_messages (tenant_id, conversation_id, direction, body, sender, meta)
       VALUES ($1, $2, 'OUT', $3, 'ai', $4) RETURNING id`,
      [tenantId, conversationId, text, JSON.stringify({ delivered: false,
        status: channelSupportsPush(channel) ? "PENDING" : "SENT",
        simulated: isFakeCustomerRef(customerRef), providerMessageIds: [], ...meta })]
    );
    messageId = String(inserted.rows[0].id);
    await client.query(
      `UPDATE bms_conversations SET last_message = $3, last_message_at = now(),
         last_sender_type = 'ai', updated_at = now()
       WHERE tenant_id = $1 AND id = $2`,
      [tenantId, conversationId, messagePreview(text).slice(0, 500)]
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  publishInboxChanged(tenantId, conversationId, "MESSAGES_CHANGED", "ai", messageId);
  const delivery = await deliverCommittedMessage(tenantId, channel, customerRef, text);
  if (!delivery) return { status: "SENT", delivered: false, uncertain: true, messageId };
  const statusSaved = await finalizeInboxOutbound(tenantId, conversationId, messageId, delivery, channel, "ai");
  return { status: "SENT", delivered: delivery.delivered,
    ...(delivery.partial ? { partial: true } : {}), ...(delivery.uncertain ? { uncertain: true } : {}),
    ...(!statusSaved ? { statusUnconfirmed: true } : {}),
    messageId, messageBody: text };
}

/**
 * ส่ง follow-up ที่ AI generate มา — เหมือน sendStaffMessage() แต่ sender='ai' +
 * แนบ meta.followup (ruleId/jobId/goal) ให้แชทเห็นว่าเป็น follow-up ไม่ใช่ตอบสด
 * เรียกจาก lib/bms/followups.ts's runDueFollowups() เท่านั้น — ไม่มี attachment
 * (ข้อความ AI ล้วน ตามสเปก follow-up)
 */
export async function sendFollowupMessage(
  tenantId: string,
  conversationId: string,
  body: string,
  followupMeta: { ruleId: string; jobId: string; retryIndex: number; goal: string }
): Promise<SendResult> {
  const text = (body || "").trim();
  return sendAutomatedInboxMessage(tenantId, conversationId, text, { followup: true, ...followupMeta });
}

export type PharmacyIntakeMessageMeta = { kind: string; caseId: string | null };

/**
 * ส่งข้อความของ AI Pharmacy Intake — เหมือน sendFollowupMessage() แต่ sender='ai' +
 * แนบ meta.pharmacyIntake ให้แชทเห็นว่าเป็นข้อความจากขั้นตอนซักประวัติ
 * เรียกจาก lib/bms/pharmacy/intake.ts เท่านั้น — ไม่มี attachment
 */
export async function sendPharmacyIntakeMessage(
  tenantId: string,
  conversationId: string,
  body: string,
  meta: PharmacyIntakeMessageMeta
): Promise<SendResult> {
  const text = (body || "").trim();
  return sendAutomatedInboxMessage(tenantId, conversationId, text, { pharmacyIntake: meta });
}

/** Claim FAILED as PENDING before calling a provider; an uncertain outcome is never automatically retried. */
export async function retryMessage(
  tenantId: string, messageId: string, actor: string | null = null,
  options: { restrictedUserId?: string } = {}
): Promise<SendResult> {
  const client = await getClient();
  let conversationId = "";
  let channel = "";
  let customerRef: string | null = null;
  let body = "";
  let att: Attachment | null = null;
  try {
    await beginTenantTx(client, tenantId);
    // Conversation first, then message: the same order as saving a delivery result, so a retry
    // cannot deadlock with it. The PENDING state survives a provider or DB outage.
    const conv = await client.query<{ channel: string; customer_ref: string | null }>(
      `SELECT channel, customer_ref FROM bms_conversations
        WHERE tenant_id = $1
          AND id = (SELECT conversation_id FROM bms_messages WHERE tenant_id = $1 AND id = $2 AND direction = 'OUT')
          AND ($3::uuid IS NULL OR assigned_to_user_id = $3::uuid OR EXISTS (
            SELECT 1 FROM bms_conversation_helpers h
             WHERE h.tenant_id = bms_conversations.tenant_id
               AND h.conversation_id = bms_conversations.id AND h.user_id = $3::uuid
          ))
        FOR UPDATE`,
      [tenantId, messageId, options.restrictedUserId ?? null]
    );
    if (conv.rowCount === 0) { await client.query("COMMIT"); return { status: "NOT_FOUND" }; }
    const m = await client.query<{ conversation_id: string; body: string; meta: any }>(
      `SELECT conversation_id, body, meta FROM bms_messages
        WHERE tenant_id = $1 AND id = $2 AND direction = 'OUT' FOR UPDATE`,
      [tenantId, messageId]
    );
    if (m.rowCount === 0) { await client.query("COMMIT"); return { status: "NOT_FOUND" }; }
    const row = m.rows[0];
    channel = conv.rows[0].channel;
    const currentStatus = row.meta?.status ?? (typeof row.meta?.delivered === "boolean"
      ? outboundStatus(channel, row.meta.delivered) : null);
    if (!channelSupportsPush(channel) || currentStatus !== "FAILED") {
      await client.query("COMMIT");
      return { status: "NOT_RETRYABLE" };
    }

    conversationId = row.conversation_id;
    customerRef = conv.rows[0].customer_ref;
    body = row.body || "";
    att = row.meta?.attachment ?? null;
    await client.query(
      `UPDATE bms_messages SET meta = meta || '{"status":"PENDING"}'::jsonb
        WHERE tenant_id = $1 AND id = $2`,
      [tenantId, messageId]
    );
    await client.query(
      `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
       VALUES ($1, $2, 'inbox.retry', $3, '{}'::jsonb)`,
      [tenantId, actor ?? "system", messageId]
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  publishInboxChanged(tenantId, conversationId, "MESSAGES_CHANGED", "staff", messageId);
  const delivery = await deliverCommittedMessage(tenantId, channel, customerRef, body, att);
  if (!delivery) return { status: "SENT", delivered: false, uncertain: true };
  const statusSaved = await finalizeInboxOutbound(tenantId, conversationId, messageId, delivery, channel, "staff");
  return { status: "SENT", delivered: delivery.delivered,
    ...(delivery.partial ? { partial: true } : {}), ...(delivery.uncertain ? { uncertain: true } : {}),
    ...(!statusSaved ? { statusUnconfirmed: true } : {}) };
}

// ---- timeline (message + note + order) -----------------------
// `at` = เวลาที่เหตุการณ์นั้นเกิดจริงเสมอ · ORDER = เวลา "สร้างออร์เดอร์" (created_at) ไม่ใช่เวลาที่ได้สถานะปัจจุบัน
// สถานะปัจจุบันแยกไปที่ field `status`/`statusAt` เพื่อไม่ให้อ่านเหมือนว่า "SHIPPED ตอน created_at"
export type TimelineEntry = {
  type: string;
  at: string;
  text: string;
  ref: string | null;
  channel: string | null;   // ORDER: ช่องทางที่สั่ง (ออร์เดอร์ scope ตามลูกค้า จึงข้ามช่องทางได้)
  entityId: string | null;  // ORDER: order id เต็ม (ใช้ลิงก์/preview)
  status: string | null;    // ORDER: สถานะปัจจุบัน
  statusAt: string | null;  // ORDER: updated_at ของแถว = ครั้งล่าสุดที่สถานะถูกแก้
};

// timeline เป็น query ที่หนักสุดของ panel (รวมทุกข้อความ + ทุกออร์เดอร์ของลูกค้า) → ต้องมีเพดานเสมอ
export const TIMELINE_MAX_PER_SOURCE = 200;

export async function getTimeline(
  tenantId: string,
  conversationId: string,
  limitPerSource = TIMELINE_MAX_PER_SOURCE,
  restrictedUserId?: string,
  /** Branches of a branch-limited staff member: orders of other branches are left out. */
  allowedLocationIds: string[] | null = null,
): Promise<TimelineEntry[]> {
  const conv = await query<{ customer_id: string | null }>(
    `SELECT c.customer_id FROM bms_conversations c
      WHERE c.tenant_id = $1 AND c.id = $2 AND ${inboxReadScopeSql(3)}`,
    [tenantId, conversationId, restrictedUserId ?? null]
  );
  if (conv.rowCount === 0) return [];
  const customerId = conv.rows[0].customer_id;
  const cap = Math.max(1, Math.min(limitPerSource, TIMELINE_MAX_PER_SOURCE));

  const [msgs, notes, orders, systemEvents] = await Promise.all([
    query(`SELECT m.direction, m.body, m.sender, m.meta, m.created_at FROM bms_messages m
             JOIN bms_conversations c ON c.tenant_id = m.tenant_id AND c.id = m.conversation_id
             WHERE m.tenant_id = $1 AND m.conversation_id = $2 AND ${inboxReadScopeSql(4)}
             ORDER BY m.created_at DESC, m.id DESC LIMIT $3`,
      [tenantId, conversationId, cap, restrictedUserId ?? null]),
    query(`SELECT n.author, n.body, n.created_at FROM bms_conversation_notes n
             JOIN bms_conversations c ON c.tenant_id = n.tenant_id AND c.id = n.conversation_id
             WHERE n.tenant_id = $1 AND n.conversation_id = $2 AND ${inboxReadScopeSql(4)}
             ORDER BY n.created_at DESC, n.id DESC LIMIT $3`,
      [tenantId, conversationId, cap, restrictedUserId ?? null]),
    customerId
      ? query(`SELECT o.id, o.channel, o.status, o.total_amount, o.created_at, o.updated_at
                 FROM bms_orders o
                 JOIN bms_conversations c ON c.tenant_id = o.tenant_id AND c.customer_id = o.customer_id
                 WHERE o.tenant_id = $1 AND o.customer_id = $2 AND c.id = $3
                   AND ${inboxReadScopeSql(6)}
                   AND ($5::uuid[] IS NULL OR o.location_id = ANY($5::uuid[]))
                 ORDER BY o.created_at DESC LIMIT $4`,
        [tenantId, customerId, conversationId, cap, allowedLocationIds, restrictedUserId ?? null])
      : Promise.resolve({ rows: [] as any[] }),
    // มอบหมาย/ช่วยตอบ/เปลี่ยนสถานะ — reuse listSystemEvents เพื่อได้ "ชื่อคน" ไม่ใช่ UUID/email ดิบ
    listSystemEvents(tenantId, conversationId, 50, restrictedUserId),
  ]);

  const toISO = (d: any) => (d instanceof Date ? d.toISOString() : String(d));
  const base = { channel: null, entityId: null, status: null, statusAt: null };
  const systemLabel = (e: SystemEvent) => {
    if (e.kind === "assign") return `มอบหมาย/โอน staff หลัก → ${e.targetName ?? "ไม่ทราบ"}`;
    if (e.kind === "helper_add") return `เพิ่มคนช่วยตอบ → ${e.targetName ?? "ไม่ทราบ"}`;
    if (e.kind === "helper_remove") return `ถอดคนช่วยตอบ → ${e.targetName ?? "ไม่ทราบ"}`;
    return `เปลี่ยนสถานะแชท → ${e.statusValue ?? "ไม่ทราบ"}`;
  };
  const entries: TimelineEntry[] = [
    ...msgs.rows.map((m: any) => ({
      ...base,
      type: m.direction === "IN" ? "MESSAGE_IN" : "MESSAGE_OUT",
      at: toISO(m.created_at),
      // body ว่างได้ถ้าเป็นรูป/ไฟล์ล้วน — ใช้ placeholder เดียวกับ preview ในคิวแชท
      text: messagePreview(m.body, m.meta?.attachment ?? null),
      ref: m.sender ?? null,
    })),
    ...notes.rows.map((n: any) => ({
      ...base,
      type: "NOTE", at: toISO(n.created_at), text: n.body, ref: n.author ?? null,
    })),
    ...orders.rows.map((o: any) => ({
      ...base,
      type: "ORDER",
      at: toISO(o.created_at),
      // ป้าย "สร้างออร์เดอร์" อยู่ที่ type แล้ว — text เก็บแค่ยอดเงิน (สุทธิหลังหักส่วนลด) ไม่ต้องซ้ำ
      text: `${Number(o.total_amount).toLocaleString("th-TH")} ฿`,
      ref: String(o.id).slice(0, 8),
      channel: o.channel ?? null,
      entityId: String(o.id),
      status: o.status ?? null,
      statusAt: o.updated_at ? toISO(o.updated_at) : null,
    })),
    ...systemEvents.map((e) => ({
      ...base,
      type: e.kind === "status" ? "STATUS" : "ASSIGN",
      at: e.at,
      text: `${systemLabel(e)}${e.auto ? " (auto)" : ""}`,
      ref: e.actorName,
    })),
  ];
  // tie-break ด้วย type+ref กัน event วินาทีเดียวกันสลับลำดับไปมาทุกครั้งที่โหลด
  entries.sort((a, b) =>
    a.at < b.at ? -1 : a.at > b.at ? 1
      : a.type < b.type ? -1 : a.type > b.type ? 1
        : String(a.ref).localeCompare(String(b.ref))
  );
  return entries;
}
