// =============================================================
// POST /api/bms/lazada/webhook/[tenantId] — Lazada webhook ต่อร้าน
// -------------------------------------------------------------
// ⚠️ SCAFFOLD — โครงนี้ทำตาม pattern เดียวกับ tiktok/shopee webhook
// (verify HMAC ด้วย channel_secret ของร้าน + parse body → log inbox)
// แต่ "ชื่อ field ใน body" และ "scheme การ verify signature" ด้านล่าง
// เป็นการเดา ยังไม่เคยตรวจกับเอกสาร Lazada Open Platform จริง —
// ต้องแก้ parseLazadaMessages() + header signature ให้ตรง spec จริงก่อนใช้ production
// (Lazada Open Platform ใช้ OAuth + HMAC-SHA256 บน app_secret เรียงพารามิเตอร์เฉพาะ
//  ไม่ใช่ channel_secret ต่อร้านแบบนี้ตรง ๆ — ต้องตรวจสอบก่อน)
// send API (ตอบกลับลูกค้าใน Lazada Chat) ยังไม่ implement (roadmap)
// =============================================================

import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getChannel } from "@/lib/bms/channels";
import { rateLimit } from "@/lib/bms/rateLimit";
import { limitUnverifiedWebhook } from "@/lib/bms/webhookRateLimit";
import { logInboundMessage, type Attachment } from "@/lib/bms/inbox";
import { recordInboundEvent, recordWebhookVerifyFailed } from "@/lib/bms/channelHealth";
import { verifyHexHmacSignature } from "@/lib/bms/crypto";
import { claimInboundEvent, releaseUnprocessedInboundEvent } from "@/lib/bms/inboundEvents";
import { withRouteErrorLog } from "@/lib/log/routeError";
import { readBoundedWebhookText } from "@/lib/bms/webhookBody";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type LazadaMessage = {
  id?: string;
  message_id?: string;
  buyer_id?: string;
  sender_id?: string;
  type?: string;
  message_type?: string;
  content?: {
    text?: string;
    type?: string;
    url?: string;
    media_url?: string;
    image_url?: string;
    file_url?: string;
    file_name?: string;
    mime_type?: string;
  };
  message?: string;
};

function parseLazadaMessages(body: any): LazadaMessage[] {
  // TODO(prod): แทนที่ด้วย mapping จริงตาม payload ของ Lazada Open Platform
  if (Array.isArray(body?.messages)) return body.messages;
  if (body?.data) return [body.data];
  return [];
}

function lazadaMessageType(message: LazadaMessage): string {
  return message.message_type ?? message.type ?? message.content?.type ?? "attachment";
}

function lazadaAttachment(message: LazadaMessage): Attachment | null {
  const url = message.content?.url ?? message.content?.media_url ?? message.content?.image_url ?? message.content?.file_url ?? null;
  if (!url) return null;
  return {
    url,
    name: message.content?.file_name ?? `${lazadaMessageType(message)} from Lazada`,
    mimeType: message.content?.mime_type ?? null,
  };
}

async function handlePOST(req: NextRequest, { params }: { params: Promise<{ tenantId: string }> }) {
  const tenantId = (await params).tenantId?.trim();
  if (!tenantId) return NextResponse.json({ error: "tenant required" }, { status: 400 });

  const rl = await limitUnverifiedWebhook(req, `lazada:${tenantId}`);
  if (!rl.ok) {
    return NextResponse.json({ error: "rate limit exceeded" }, { status: 429, headers: { "retry-after": String(rl.retryAfter) } });
  }

  const cfg = await getChannel(tenantId, "lazada");
  if (!cfg || !cfg.active) {
    return NextResponse.json({ ok: true, skipped: "channel not configured" });
  }

  const payload = await readBoundedWebhookText(req, 1024 * 1024);
  if (!payload.ok) return NextResponse.json({ error: payload.error }, { status: payload.status });
  const raw = payload.text;
  // TODO(prod): ยืนยัน scheme จริงจาก Lazada Open Platform ก่อนใช้ — โครงนี้เป็น placeholder
  // fail-closed: channel active ต้องมี channel_secret เสมอ ไม่งั้นใครก็ปลอม request เข้ามาได้
  // (เดิมข้ามการ verify ไปเลยถ้าไม่มี secret — เป็นช่องโหว่ ไม่ใช่ fallback ที่ตั้งใจ)
  if (!cfg.channel_secret) {
    await recordWebhookVerifyFailed(tenantId, "lazada");
    return NextResponse.json({ error: "channel secret not configured" }, { status: 401 });
  }
  const sig = req.headers.get("x-lazada-signature") || req.headers.get("authorization");
  if (!verifyHexHmacSignature(cfg.channel_secret, raw, sig)) {
    await recordWebhookVerifyFailed(tenantId, "lazada");
    return NextResponse.json({ error: "invalid signature" }, { status: 401 });
  }

  // Only a delivery that proved it came from the platform spends the shop's own budget.
  const verifiedLimit = await rateLimit(`lazada:${tenantId}`, 120, 60_000);
  if (!verifiedLimit.ok) {
    return NextResponse.json({ error: "rate limit exceeded" }, { status: 429, headers: { "retry-after": String(verifiedLimit.retryAfter) } });
  }

  let body: unknown;
  try { body = JSON.parse(raw); }
  catch { return NextResponse.json({ error: "invalid JSON payload" }, { status: 400 }); }
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      (!Array.isArray((body as any).messages) && !(body as any).data)) {
    return NextResponse.json({ error: "messages or data required" }, { status: 400 });
  }
  const messages = parseLazadaMessages(body);
  if (messages.length > 200) return NextResponse.json({ error: "too many messages" }, { status: 413 });

  // Reject an invalid batch before any claim/write so provider retries are atomic.
  for (const m of messages) {
    const sender = m?.buyer_id ?? m?.sender_id;
    if ((typeof sender !== "string" && typeof sender !== "number") || !String(sender).trim())
      return NextResponse.json({ error: "sender required" }, { status: 400 });
    const rawText = m.content?.text ?? m.message ?? "";
    if (typeof rawText !== "string") return NextResponse.json({ error: "invalid message text" }, { status: 400 });
    const eventId = m.message_id ?? m.id;
    if ((typeof eventId !== "string" && typeof eventId !== "number") || !String(eventId).trim())
      return NextResponse.json({ error: "message id required" }, { status: 400 });
  }

  const replies = [];
  for (const m of messages) {
    const sender = m.buyer_id ?? m.sender_id;
    const text = (m.content?.text ?? m.message ?? "").trim();
    const eventId = m.message_id ?? m.id;
    if (!(await claimInboundEvent(tenantId, "lazada", eventId))) {
      replies.push({ userId: String(sender), duplicate: true });
      continue;
    }
    const userId = String(sender);
    // A caption can accompany media; preserve both for staff review.
    const attachment = lazadaAttachment(m);
    const savedConversationId = await logInboundMessage(tenantId, "lazada", userId, {
      body: text || (attachment ? "" : `[ข้อความ Lazada ชนิด ${lazadaMessageType(m)}]`),
      attachment,
      meta: {
        type: text ? "text" : lazadaMessageType(m),
        providerMessageId: eventId,
        unsupportedForAi: true,
        raw: { hasAttachment: Boolean(attachment) },
      },
    });
    if (!savedConversationId) {
      await releaseUnprocessedInboundEvent(tenantId, "lazada", eventId);
      throw new Error("LAZADA_INBOUND_PERSIST_FAILED");
    }
    replies.push({ userId, logged: text ? "text" : lazadaMessageType(m) });
  }
  if (replies.length > 0) await recordInboundEvent(tenantId, "lazada");

  return NextResponse.json({ ok: true, tenantId, replies });
}

export const POST = withRouteErrorLog("POST /api/bms/lazada/webhook/[tenantId]", handlePOST);
