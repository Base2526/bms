// =============================================================
// POST /api/bms/line/webhook/[tenantId] — LINE webhook ต่อร้าน
// -------------------------------------------------------------
// แต่ละร้านเอา URL นี้ไปใส่ใน LINE Developers Console ของตัวเอง
//   • verify X-Line-Signature ด้วย channel_secret ของร้าน
//   • ตอบกลับด้วย access_token ของร้าน (LINE reply API)
// =============================================================

import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { runPipeline } from "@/lib/bms/pipeline";
import { getChannel } from "@/lib/bms/channels";
import { verifyLineSignature } from "@/lib/bms/crypto";
import { rateLimit } from "@/lib/bms/rateLimit";
import { limitUnverifiedWebhook } from "@/lib/bms/webhookRateLimit";
import { logConversation, notifyInboxConversationChanged, logInboundMessage, recordAiReplyDelivery, recordInboundTurn, flagStuckInboundTurns, type Attachment, type ChannelDeliveryResult } from "@/lib/bms/inbox";
import { fallbackEvidenceQuality } from "@/lib/bms/customerAnswerEvidence";
import { persistBuffer, buildFileUrlById } from "@/lib/storage";
import { syncLineBotInfo, syncLineUserProfile } from "@/lib/bms/lineProfile";
import { isBmsLineOfficialAccount } from "@/lib/bms/lineOfficialAccount";
import { hasVerifiedLineBotIdentity } from "@/lib/bms/lineBotIdentity";
import type { CustomerAssistantMode } from "@/lib/bms/tools/types";
import {
  recordInboundEvent,
  recordWebhookVerifyFailed,
  recordOutboundSuccess,
  recordOutboundError,
  formatOutboundErrorDetail,
} from "@/lib/bms/channelHealth";
import { claimInboundEvent, releaseUnprocessedInboundEvent } from "@/lib/bms/inboundEvents";
import { reportBmsFailure } from "@/lib/bms/failureAlert";
import { reportRouteFailure, withRouteErrorLog } from "@/lib/log/routeError";
import { readBoundedBodyBytes, readBoundedWebhookText } from "@/lib/bms/webhookBody";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type LineEvent = {
  type: string;
  replyToken?: string;
  source?: { type?: string; userId?: string };
  message?: {
    id?: string;
    type: string;
    text?: string;
    fileName?: string;
    fileSize?: number;
    packageId?: string;
    stickerId?: string;
    title?: string;
    address?: string;
    latitude?: number;
    longitude?: number;
  };
};

const LINE_MEDIA_TYPES = new Set(["image", "video", "audio", "file"]);
const LINE_MEDIA_DEFAULTS: Record<string, { mimeType: string; extension: string; label: string }> = {
  image: { mimeType: "image/jpeg", extension: "jpg", label: "รูปภาพจาก LINE" },
  video: { mimeType: "video/mp4", extension: "mp4", label: "วิดีโอจาก LINE" },
  audio: { mimeType: "audio/m4a", extension: "m4a", label: "เสียงจาก LINE" },
  file: { mimeType: "application/octet-stream", extension: "bin", label: "ไฟล์จาก LINE" },
};
const LINE_INBOUND_MAX_BYTES = 10 * 1024 * 1024;
const LINE_WEBHOOK_MAX_BYTES = 1024 * 1024;

type LineChannelConfig = NonNullable<Awaited<ReturnType<typeof getChannel>>>;

function lineInboundBody(message: NonNullable<LineEvent["message"]>, hasAttachment: boolean): string {
  if (message.type === "location") {
    return [
      message.title,
      message.address,
      typeof message.latitude === "number" && typeof message.longitude === "number"
        ? `${message.latitude}, ${message.longitude}`
        : null,
    ].filter(Boolean).join("\n") || "[ตำแหน่งจาก LINE]";
  }
  if (message.type === "sticker") {
    return `[สติกเกอร์ LINE package:${message.packageId ?? "-"} sticker:${message.stickerId ?? "-"}]`;
  }
  if (hasAttachment) return "";
  const defaults = LINE_MEDIA_DEFAULTS[message.type];
  return defaults ? `[${defaults.label}: ดาวน์โหลดไฟล์ไม่สำเร็จ กรุณาขอให้ลูกค้าส่งใหม่]`
    : `[ข้อความ LINE ชนิด ${message.type}]`;
}

async function fetchLineInboundAttachment(
  tenantId: string,
  accessToken: string | null | undefined,
  message: NonNullable<LineEvent["message"]>
): Promise<Attachment | null> {
  if (!accessToken || !message.id || !LINE_MEDIA_TYPES.has(message.type)) return null;
  const defaults = LINE_MEDIA_DEFAULTS[message.type] ?? LINE_MEDIA_DEFAULTS.file;
  try {
    const resp = await fetch(`https://api-data.line.me/v2/bot/message/${encodeURIComponent(message.id)}/content`, {
      headers: { authorization: `Bearer ${accessToken}` },
    });
    if (!resp.ok) return null;
    const media = await readBoundedBodyBytes(resp, LINE_INBOUND_MAX_BYTES);
    if (!media.ok) return null;
    const buf = Buffer.from(media.bytes);
    const mimeType = resp.headers.get("content-type")?.split(";", 1)[0]?.trim() || defaults.mimeType;
    const filename = message.fileName || `line-${message.type}-${message.id}.${defaults.extension}`;
    // Stored as Inbox media so /api/files applies inbox.view + Sales assignment (storedFileKinds.ts);
    // the customer's own file name is kept as original_name.
    const row = await persistBuffer(buf, filename, mimeType, "private", tenantId, `bms-inbox-line-${message.id}-${filename}`);
    return { url: buildFileUrlById(row.id), name: row.original_name ?? filename, mimeType: row.mimetype ?? mimeType };
  } catch (error) {
    console.error("[BMS] LINE inbound media fetch failed:", error);
    return null;
  }
}

async function pushLineReply(
  tenantId: string,
  token: string,
  replyToken: string,
  text: string,
  customerRef?: string | null
): Promise<ChannelDeliveryResult> {
  try {
    const resp = await fetch("https://api.line.me/v2/bot/message/reply", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ replyToken, messages: [{ type: "text", text }] }),
    });
    if (resp.ok) {
      await recordLineHealthBestEffort(tenantId, () => recordOutboundSuccess(tenantId, "line"));
      return { delivered: true, providerMessageIds: [] };
    } else {
      const detail = formatOutboundErrorDetail(resp, await resp.text().catch(() => ""));
      await recordLineHealthBestEffort(tenantId, () => recordOutboundError(tenantId, "line", resp.status, detail));
      // channel health บอกได้แค่ว่า "ช่องทางส่งไม่ออก" — ต้องแจ้งร้านด้วยเพราะ
      // ลูกค้ารายนี้ไม่ได้รับคำตอบเลย และต้องมีคนตามส่งซ้ำให้
      await reportBmsFailure({
        tenantId,
        code: "channel.push_failed",
        error: detail,
        surface: "customer",
        channel: "line",
        customerRef: customerRef ?? null,
        meta: { httpStatus: resp.status },
      });
      return { delivered: false, providerMessageIds: [] };
    }
  } catch (e) {
    const detail = e instanceof Error ? e.message : "LINE reply request failed";
    await recordOutboundError(tenantId, "line", 500, detail).catch(() => {});
    console.error("[BMS] LINE push failed:", e);
    await reportBmsFailure({
      tenantId,
      code: "channel.push_failed",
      error: e,
      surface: "customer",
      channel: "line",
      customerRef: customerRef ?? null,
    });
    return { delivered: false, providerMessageIds: [], uncertain: true };
  }
}

async function recordLineHealthBestEffort(tenantId: string, write: () => Promise<void>): Promise<void> {
  try {
    await write();
  } catch (error) {
    // Provider acceptance is authoritative; a failed health write must not offer a duplicate resend.
    console.error("[BMS] LINE outbound health write failed:", { tenantId,
      error: error instanceof Error ? error.message : "unknown error" });
  }
}

async function recordLineReplyDelivery(tenantId: string, messageId: string | undefined, delivery: ChannelDeliveryResult): Promise<void> {
  if (!messageId) return;
  try {
    await recordAiReplyDelivery(tenantId, messageId, delivery);
  } catch (error) {
    // A status write must never cause a second fallback reply after LINE accepted the first one.
    console.error("[BMS] LINE reply delivery status write failed:", { tenantId, messageId, error });
  }
}

async function refreshLineUserProfile(
  tenantId: string,
  userId: string | null,
  accessToken: string | null,
): Promise<void> {
  if (!userId || !accessToken) return;
  try {
    const profileSync = await syncLineUserProfile(tenantId, userId, accessToken);
    if (profileSync.ok) {
      for (const conversationId of profileSync.conversationIds) {
        notifyInboxConversationChanged(tenantId, conversationId, "CONVERSATION_CHANGED");
      }
    } else if (!profileSync.skipped) {
      console.warn("[BMS] LINE profile sync failed:", {
        tenantId,
        status: profileSync.status,
        error: profileSync.error,
      });
    }
  } catch (error) {
    // Profile metadata is display-only. A cache/database/provider failure must
    // never rerun the pipeline or send a second fallback after a valid reply.
    console.warn("[BMS] LINE profile sync failed:", {
      tenantId,
      error: error instanceof Error ? error.message : "profile sync failed",
    });
  }
}

async function processLineEvent(
  tenantId: string,
  cfg: LineChannelConfig,
  ev: LineEvent,
  assistantMode: CustomerAssistantMode
): Promise<{ replyToken?: string | null; handled?: boolean; duplicate?: boolean; logged?: string; reply?: string; error?: string }> {
  if (ev.type !== "message" || !ev.message) return { replyToken: ev.replyToken, handled: false };
  const userId = ev.source?.userId ?? null;
  if (!userId) {
    await reportBmsFailure({ tenantId, code: "channel.reply_failed", error: "LINE_SOURCE_USER_ID_MISSING",
      surface: "customer", channel: "line", meta: { messageId: ev.message.id ?? null } });
    return { replyToken: ev.replyToken, handled: false, error: "LINE_SOURCE_USER_ID_MISSING" };
  }
  const eventId = ev.message.id ?? ev.replyToken;
  const text = ev.message.type === "text" ? ev.message.text?.trim() ?? "" : "";
  if (!(await claimInboundEvent(tenantId, "line", eventId))) {
    // The first attempt may have died after its claim. Store the text if it never reached the Inbox
    // and hand a stuck turn to a person; never run AI again, it may already have written an order.
    if (text) {
      const turn = await recordInboundTurn(tenantId, "line", userId, text, String(eventId));
      if (turn) await flagStuckInboundTurns({ tenantId, messageId: turn.messageId });
    }
    return { replyToken: ev.replyToken, duplicate: true, handled: true };
  }

  if (ev.message.type !== "text") {
    const attachment = await fetchLineInboundAttachment(tenantId, cfg.access_token, ev.message);
    const savedConversationId = await logInboundMessage(tenantId, "line", userId, {
      body: lineInboundBody(ev.message, Boolean(attachment)),
      attachment,
      meta: {
        type: ev.message.type,
        providerMessageId: ev.message.id ?? null,
        unsupportedForAi: true,
        raw: {
          fileName: ev.message.fileName,
          fileSize: ev.message.fileSize,
          packageId: ev.message.packageId,
          stickerId: ev.message.stickerId,
          hasAttachment: Boolean(attachment),
        },
      },
    });
    if (!savedConversationId) {
      // No AI or provider action has run, so a LINE retry may safely try to
      // persist this media event again. Do not acknowledge a lost Inbox turn.
      await releaseUnprocessedInboundEvent(tenantId, "line", eventId);
      throw new Error("LINE_INBOUND_PERSIST_FAILED");
    }
    await refreshLineUserProfile(tenantId, userId, cfg.access_token);
    return { replyToken: ev.replyToken, logged: ev.message.type, handled: true };
  }

  if (!text) return { replyToken: ev.replyToken, handled: false };
  // Save the customer's words before AI runs, so a process that dies mid-turn cannot lose them.
  // If this early save fails, logConversation() below still writes both messages as before.
  const turn = await recordInboundTurn(tenantId, "line", userId, text, String(eventId));
  const inboundMeta = { type: "text", providerMessageId: String(eventId) };
  try {
    const result = await runPipeline(text, "line", tenantId, userId, { assistantMode });

    // บันทึกลง inbox (เข้า+ออก) — best-effort
    const persisted = await logConversation(tenantId, "line", userId, text, result.reply, result.quality,
      null, inboundMeta, turn?.messageId ?? null);

    // ตอบกลับด้วย token ของร้าน (ถ้ามี)
    const delivery = cfg.access_token && ev.replyToken
      ? await pushLineReply(tenantId, cfg.access_token, ev.replyToken, result.reply, userId)
      : { delivered: false, providerMessageIds: [] };
    await recordLineReplyDelivery(tenantId, persisted?.outboundMessageId, delivery);
    if (!cfg.access_token || !ev.replyToken) {
      await reportBmsFailure({ tenantId, code: "channel.push_failed", error: "LINE_REPLY_CREDENTIAL_OR_TOKEN_UNAVAILABLE",
        surface: "customer", channel: "line", customerRef: userId,
        meta: { messageId: ev.message.id ?? null } });
    }

    // Best-effort LINE profile cache. This is intentionally after the
    // Inbox write/reply path: profile sync must never block the sale-critical
    // message from appearing in Inbox.
    await refreshLineUserProfile(tenantId, userId, cfg.access_token);
    return { replyToken: ev.replyToken, reply: result.reply, handled: true };
  } catch (error) {
    const fallbackReply = "ขออภัยค่ะ ระบบขัดข้องชั่วคราว รบกวนลองใหม่อีกครั้งในสักครู่นะคะ 🙏";
    console.error("[BMS] LINE webhook event handling failed:", {
      tenantId,
      userId,
      messageId: ev.message?.id ?? null,
      error,
    });
    await reportBmsFailure({
      tenantId,
      code: "channel.reply_failed",
      error,
      surface: "customer",
      channel: "line",
      customerRef: userId,
      meta: { messageId: ev.message?.id ?? null },
    });
    const persisted = await logConversation(tenantId, "line", userId, text, fallbackReply, fallbackEvidenceQuality(error, fallbackReply),
      null, inboundMeta, turn?.messageId ?? null);
    const delivery = cfg.access_token && ev.replyToken
      ? await pushLineReply(tenantId, cfg.access_token, ev.replyToken, fallbackReply, userId)
      : { delivered: false, providerMessageIds: [] };
    await recordLineReplyDelivery(tenantId, persisted?.outboundMessageId, delivery);
    return {
      replyToken: ev.replyToken,
      reply: fallbackReply,
      error: error instanceof Error ? error.message : "event handling failed",
      handled: true,
    };
  }
}

async function handlePOST(req: NextRequest, { params }: { params: Promise<{ tenantId: string }> }) {
  const tenantId = (await params).tenantId?.trim();
  if (!tenantId) return NextResponse.json({ error: "tenant required" }, { status: 400 });

  // stage 1: bound unverified work per shop + caller (stage 2 = per-shop bucket after the signature)
  const rl = await limitUnverifiedWebhook(req, `line:${tenantId}`);
  if (!rl.ok) {
    return NextResponse.json({ error: "rate limit exceeded" }, { status: 429, headers: { "retry-after": String(rl.retryAfter) } });
  }

  const cfg = await getChannel(tenantId, "line");
  if (!cfg || !cfg.active) {
    // ยังไม่เชื่อม LINE — ตอบ 200 กัน LINE retry รัว ๆ
    return NextResponse.json({ ok: true, skipped: "channel not configured" });
  }

  // ต้องอ่าน raw body เพื่อ verify signature
  const payload = await readBoundedWebhookText(req, LINE_WEBHOOK_MAX_BYTES);
  if (!payload.ok) return NextResponse.json({ error: payload.error }, { status: payload.status });
  const raw = payload.text;
  // fail-closed: channel active ต้องมี channel_secret เสมอ ไม่งั้นใครก็ปลอม request เข้ามาได้
  // (เดิมข้ามการ verify ไปเลยถ้าไม่มี secret — เป็นช่องโหว่ ไม่ใช่ fallback ที่ตั้งใจ)
  if (!cfg.channel_secret) {
    await recordWebhookVerifyFailed(tenantId, "line");
    return NextResponse.json({ error: "channel secret not configured" }, { status: 401 });
  }
  const ok = verifyLineSignature(cfg.channel_secret, raw, req.headers.get("x-line-signature"));
  if (!ok) {
    await recordWebhookVerifyFailed(tenantId, "line");
    return NextResponse.json({ error: "invalid signature" }, { status: 401 });
  }

  // Only a delivery that proved it came from the platform spends the shop's own budget.
  const verifiedLimit = await rateLimit(`line:${tenantId}`, 120, 60_000);
  if (!verifiedLimit.ok) {
    return NextResponse.json({ error: "rate limit exceeded" }, { status: 429, headers: { "retry-after": String(verifiedLimit.retryAfter) } });
  }

  let body: { events?: LineEvent[] };
  try { body = JSON.parse(raw); }
  catch { return NextResponse.json({ error: "invalid JSON payload" }, { status: 400 }); }
  if (!body || typeof body !== "object" || !Array.isArray(body.events)) {
    return NextResponse.json({ error: "events array required" }, { status: 400 });
  }
  let events = body.events;
  if (events.length > 200) return NextResponse.json({ error: "too many events" }, { status: 413 });
  if (events.some((ev) => {
    if (!ev || typeof ev !== "object") return true;
    if (ev.type !== "message") return false;
    if (!ev.message || typeof ev.message !== "object" ||
      (ev.message.type === "text" && typeof ev.message.text !== "string")) return true;
    const eventId = ev.message.id ?? ev.replyToken;
    return (typeof eventId !== "string" && typeof eventId !== "number") || !String(eventId).trim() ||
      (ev.source?.userId != null && typeof ev.source.userId !== "string");
  })) {
    return NextResponse.json({ error: "invalid message event" }, { status: 400 });
  }
  // Everyone in a LINE group or room reads the reply, so order, address or point details must not be
  // answered there. Only a one-to-one chat continues; an event without a type keeps the old behaviour.
  events = events.filter((ev) => !ev.source?.type || ev.source.type === "user");

  // The BMS prospect assistant is selected only from LINE's bot identity, never from
  // message content or a caller-provided tenant/body field. Refresh before processing so
  // the first real message does not accidentally enter a shop's catalog/order workflow.
  let processingCfg = cfg;
  const needsAssistant = events.some(ev => ev.type === "message" && ev.message?.type === "text" && ev.message.text?.trim());
  if (needsAssistant && !hasVerifiedLineBotIdentity(cfg.extra, cfg.access_token)) {
    // Known token-bound OAs take no extra DB/network hop. An unknown identity must not
    // fall through to commerce (it could be the BMS OA). Retry before claiming the event.
    try {
      const botInfoSync = await syncLineBotInfo(tenantId, cfg.access_token);
      if (botInfoSync.ok && hasVerifiedLineBotIdentity(botInfoSync.extra, cfg.access_token)) {
        processingCfg = { ...cfg, extra: botInfoSync.extra };
      } else {
        // A revoked token ends here on every message: the shop goes silent, so leave a trace.
        reportRouteFailure("POST /api/bms/line/webhook/[tenantId]",
          Object.assign(new Error("LINE bot identity unavailable"), { code: "LINE_BOT_IDENTITY_UNAVAILABLE" }), req);
        return NextResponse.json({ error: "LINE bot identity unavailable" }, { status: 503 });
      }
    } catch (error) {
      reportRouteFailure("POST /api/bms/line/webhook/[tenantId]", error, req);
      return NextResponse.json({ error: "LINE bot identity unavailable" }, { status: 503 });
    }
  }
  const assistantMode: CustomerAssistantMode = isBmsLineOfficialAccount(processingCfg.extra)
    ? "bms_presales"
    : "shop_commerce";

  // Until events have a durable work queue, keep processing within the request.
  // A later message in this batch must see the preceding turn's saved history.
  const replies = [];
  for (const ev of events) {
    replies.push(await processLineEvent(tenantId, processingCfg, ev, assistantMode));
  }
  if (replies.some((reply) => reply.handled)) await recordInboundEvent(tenantId, "line");

  // Keep display metadata refresh best-effort and after replies for already verified OAs.
  // Failure here must not turn a completed shop conversation into an identity-routing failure.
  if (needsAssistant && processingCfg === cfg && cfg.access_token) {
    await syncLineBotInfo(tenantId, cfg.access_token).catch(() => undefined);
  }

  return NextResponse.json({ ok: true, tenantId, replies });
}

export const POST = withRouteErrorLog("POST /api/bms/line/webhook/[tenantId]", handlePOST);
