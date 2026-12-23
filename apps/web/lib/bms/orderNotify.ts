// =============================================================
// Order status emails — committed outbox (10.181)
// -------------------------------------------------------------
// ทุกจุดที่เปลี่ยนสถานะออร์เดอร์เรียก enqueueOrderStatusEmailInTx() **ก่อน COMMIT** ใน
// ทรานแซกชันเดียวกับการเปลี่ยนสถานะ แล้วเรียก deliverOrderStatusEmails() หลัง COMMIT เพื่อส่งทันที ·
// งานที่ยังส่งไม่ได้ cron (`order-status-email`) เก็บต่อ
//
// - อีเมลล้มต้องไม่ทำให้การเปลี่ยนสถานะย้อนกลับ: การเข้าคิวอยู่ใน savepoint และการส่งอยู่นอกทรานแซกชัน
// - ผลที่ไม่แน่ชัด (หมดเวลาหลังส่งคำขอไปแล้ว / worker ดับกลางทาง) = UNKNOWN และไม่ส่งซ้ำเอง
// - ลูกค้าจำนวนมากมาจาก LINE/chat ไม่มีอีเมลเลย — ไม่มีอีเมล = ไม่เข้าคิว ไม่ใช่ error
// =============================================================

import type { PoolClient } from "pg";
import { getClient, query } from "@/lib/db";
import { sendEmail } from "@/lib/mailer";
import { getLatestEmailTemplate, renderEmailTemplate } from "@/lib/emailTemplates";
import { getStoreProfile, DEFAULT_EMAIL_THEME_COLOR } from "./storeProfile";
import { getTenantName } from "./platform";
import { beginTenantTx } from "./tenant";
import { insertAuditInTx, type AuditActorInput } from "./audit";
import {
  classifyMailFailure, ORDER_EMAIL_MAX_AGE_HOURS, ORDER_EMAIL_MAX_ATTEMPTS, orderEmailRetryDelaySeconds,
  orderEmailTemplateKey, type OrderEmailKey,
} from "./orderEmailPolicy";

export type { OrderEmailKey } from "./orderEmailPolicy";

const APP_NAME = process.env.NEXT_PUBLIC_WEB_NAME ?? "BMS POS+";
const SUPPORT_URL = process.env.NEXT_PUBLIC_SUPPORT_URL ?? "";
/** Longer than any mail provider timeout in lib/mailer.ts, so a live send is never declared dead. */
const CLAIM_LEASE = "5 minutes";
/** Two missed cron rounds. Past this nobody is working the queue, so staff must see the message. */
const OVERDUE_AFTER = "30 minutes";
/** Left on a row whose next copy is already with the provider when an earlier copy reports success. */
const EARLIER_COPY_SENT = "EARLIER_COPY_SENT";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Call inside the status-change transaction, after the guarded UPDATE succeeded. A failure here is
 * logged and undone alone (savepoint): losing one email is better than refusing a paid order.
 */
export async function enqueueOrderStatusEmailInTx(
  client: Pick<PoolClient, "query">, tenantId: string, orderId: string, statusKey: OrderEmailKey,
): Promise<void> {
  await client.query("SAVEPOINT order_status_email");
  try {
    await client.query(
      `INSERT INTO bms_order_status_emails (tenant_id, order_id, status_key)
       SELECT o.tenant_id, o.id, $3
         FROM bms_orders o
         JOIN bms_customers cu ON cu.tenant_id = o.tenant_id AND cu.id = o.customer_id
        WHERE o.tenant_id = $1 AND o.id = $2 AND btrim(COALESCE(cu.email, '')) <> ''
       ON CONFLICT (tenant_id, order_id, status_key, transitioned_at) DO NOTHING`,
      [tenantId, orderId, statusKey],
    );
    await client.query("RELEASE SAVEPOINT order_status_email");
  } catch (error) {
    await client.query("ROLLBACK TO SAVEPOINT order_status_email");
    console.error(`[BMS POS+] order.${statusKey} email was not queued`, { orderId, code: (error as any)?.code ?? "UNKNOWN" });
  }
}

type RenderedOrderEmail = Parameters<typeof sendEmail>[0];

/** null = the order or its email address is gone, so there is nobody to write to. */
export async function renderOrderStatusEmail(
  tenantId: string, orderId: string, statusKey: OrderEmailKey,
): Promise<RenderedOrderEmail | null> {
  const orderRes = await query(
    `SELECT o.id, o.total_amount, o.shipping_fee,
            COALESCE(o.retail_fulfillment_type, o.fulfillment_type) AS fulfillment_type,
            loc.name AS pickup_location_name,
            cu.name AS customer_name, cu.email AS customer_email, cu.preferred_language
       FROM bms_orders o
       LEFT JOIN bms_customers cu ON cu.tenant_id = o.tenant_id AND cu.id = o.customer_id
       LEFT JOIN bms_locations loc ON loc.tenant_id = o.tenant_id AND loc.id = o.location_id
      WHERE o.tenant_id = $1 AND o.id = $2`,
    [tenantId, orderId]
  );
  const order = orderRes.rows[0];
  const customerEmail = order?.customer_email?.trim();
  if (!order || !customerEmail) return null;

  const itemsRes = await query(
    `SELECT oi.size, oi.qty, oi.line_amount, COALESCE(oi.product_name, p.name) AS product_name
       FROM bms_order_items oi
       JOIN bms_products p ON p.tenant_id = oi.tenant_id AND p.sku = oi.product_sku
      WHERE oi.tenant_id = $1 AND oi.order_id = $2`,
    [tenantId, orderId]
  );

  let trackingNo: string | null = null;
  let carrier: string | null = null;
  if (statusKey === "shipped" && order.fulfillment_type !== "PICKUP") {
    const shipRes = await query(
      `SELECT carrier, tracking_no FROM bms_shipments
        WHERE tenant_id = $1 AND order_id = $2
        ORDER BY created_at DESC LIMIT 1`,
      [tenantId, orderId]
    );
    trackingNo = shipRes.rows[0]?.tracking_no ?? null;
    carrier = shipRes.rows[0]?.carrier ?? null;
  }

  const [profile, tenantName] = await Promise.all([
    getStoreProfile(tenantId),
    getTenantName(tenantId),
  ]);

  const locale = order.preferred_language === "en" ? "en" : "th";
  const currency = profile.currency || "THB";
  const fmt = (n: number) => Number(n).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 });

  const shippingFee = Number(order.shipping_fee ?? 0);
  const amountDue = Number(order.total_amount) + shippingFee;

  const data = {
    app_name: APP_NAME,
    year: new Date().getFullYear(),
    support_url: SUPPORT_URL,
    store_name: tenantName || APP_NAME,
    store_logo_url: profile.logoUrl || null,
    order_ref: String(order.id).slice(0, 8).toUpperCase(),
    customer_name: order.customer_name || "",
    currency,
    subtotal: fmt(order.total_amount),
    shipping_fee: fmt(shippingFee),
    total: fmt(amountDue),
    items: itemsRes.rows.map((r: any) => ({
      name: r.product_name, size: r.size, qty: r.qty,
      line_total: fmt(Number(r.line_amount)),
    })),
    tracking_no: trackingNo,
    carrier,
    pickup_location_name: order.pickup_location_name || null,
    theme_color: profile.emailThemeColor || DEFAULT_EMAIL_THEME_COLOR,
    email_footer_text: profile.emailFooterText || null,
  };

  const tpl = await getLatestEmailTemplate(orderEmailTemplateKey(statusKey, order.fulfillment_type), locale);
  const rendered = renderEmailTemplate(tpl, data);
  // ลูกค้ากดตอบแล้วต้องถึงร้าน ไม่ใช่ถึงอีเมลส่งของแพลตฟอร์ม
  return { to: customerEmail, subject: rendered.subject, html: rendered.html, text: rendered.text, replyTo: profile.contactEmail };
}

export type OrderEmailOutcome = "SENT" | "RETRY" | "FAILED" | "UNKNOWN" | "SKIPPED";
type Job = { id: string; order_id: string; status_key: OrderEmailKey; attempts: number };

async function inTenant<T>(tenantId: string, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId);
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/** One claim per message. The claim is committed before any provider call, and no lock is held over the network. */
async function claimNext(tenantId: string, orderId: string | null): Promise<Job | "SKIPPED" | null> {
  return inTenant(tenantId, async (client) => {
    await client.query(
      `UPDATE bms_order_status_emails
          SET status = CASE WHEN error_code = $3 THEN 'SENT' ELSE 'UNKNOWN' END,
              error_code = CASE WHEN error_code = $3 THEN NULL ELSE 'INTERRUPTED' END, finished_at = now()
        WHERE tenant_id = $1 AND status = 'SENDING' AND started_at < now() - $2::interval`,
      [tenantId, CLAIM_LEASE, EARLIER_COPY_SENT]);
    // Oldest first per order: a message waits while an earlier one is being sent or has not been tried.
    const next = await client.query<Job & { expired: boolean; superseded: boolean }>(
      `SELECT e.id, e.order_id, e.status_key, e.attempts,
              e.created_at < now() - make_interval(hours => $3::int) AS expired,
              e.attempts > 0 AND EXISTS (
                SELECT 1 FROM bms_order_status_emails newer
                 WHERE newer.tenant_id = e.tenant_id AND newer.order_id = e.order_id
                   AND newer.created_at > e.created_at) AS superseded
         FROM bms_order_status_emails e
        WHERE e.tenant_id = $1 AND e.status = 'PENDING' AND e.next_attempt_at <= clock_timestamp()
          AND ($2::uuid IS NULL OR e.order_id = $2::uuid)
          AND NOT EXISTS (
            SELECT 1 FROM bms_order_status_emails older
             WHERE older.tenant_id = e.tenant_id AND older.order_id = e.order_id
               AND older.created_at < e.created_at
               AND (older.status = 'SENDING' OR (older.status = 'PENDING' AND older.attempts = 0)))
        ORDER BY e.created_at, e.id LIMIT 1 FOR UPDATE OF e SKIP LOCKED`,
      [tenantId, orderId, ORDER_EMAIL_MAX_AGE_HOURS]);
    const job = next.rows[0];
    if (!job) return null;
    if (job.expired || job.superseded) {
      await client.query(
        `UPDATE bms_order_status_emails SET status = 'SKIPPED', error_code = $3, finished_at = now()
          WHERE tenant_id = $1 AND id = $2`, [tenantId, job.id, job.expired ? "EXPIRED" : "SUPERSEDED"]);
      return "SKIPPED";
    }
    await client.query(
      `UPDATE bms_order_status_emails SET status = 'SENDING', attempts = attempts + 1, started_at = now(), error_code = NULL
        WHERE tenant_id = $1 AND id = $2`, [tenantId, job.id]);
    return { ...job, attempts: job.attempts + 1 };
  });
}

/** Sends at most one message. null = nothing is due. */
export async function processOrderStatusEmail(
  tenantId: string, orderId: string | null = null,
  delivery: { render: typeof renderOrderStatusEmail; send: typeof sendEmail } = { render: renderOrderStatusEmail, send: sendEmail },
): Promise<OrderEmailOutcome | null> {
  const job = await claimNext(tenantId, orderId);
  if (job === null || job === "SKIPPED") return job;

  let outcome: OrderEmailOutcome;
  let errorCode: string | null = null;
  let messageId: string | null = null;
  let message: RenderedOrderEmail | null = null;
  try {
    message = await delivery.render(tenantId, job.order_id, job.status_key);
    outcome = message ? "UNKNOWN" : "SKIPPED";
    if (!message) errorCode = "NO_RECIPIENT";
  } catch (error) {
    // Nothing has left this server yet, so trying again cannot duplicate anything.
    outcome = "RETRY";
    errorCode = "PREPARE_FAILED";
    console.error(`[BMS POS+] order.${job.status_key} email could not be prepared:`, error);
  }
  if (message) {
    try {
      const sent = await delivery.send(message, { tenantId, category: "order", triggeredBy: `orderNotify:${job.status_key}` });
      outcome = "SENT";
      messageId = sent?.messageId ? String(sent.messageId).slice(0, 300) : null;
    } catch (error) {
      ({ outcome, code: errorCode } = classifyMailFailure(error));
      console.error(`[BMS POS+] order.${job.status_key} email ${outcome}`, { emailId: job.id, attempt: job.attempts, code: errorCode });
    }
  }
  if (outcome === "RETRY" && job.attempts >= ORDER_EMAIL_MAX_ATTEMPTS) outcome = "FAILED";

  await inTenant(tenantId, async (client) => {
    const own = await client.query(
      `UPDATE bms_order_status_emails
          SET status = CASE WHEN error_code = $8 THEN 'SENT' ELSE $4 END,
              error_code = CASE WHEN error_code = $8 THEN NULL ELSE $5 END,
              provider_message_id = COALESCE($6, provider_message_id),
              finished_at = CASE WHEN $4 = 'PENDING' AND error_code IS DISTINCT FROM $8 THEN NULL ELSE now() END,
              next_attempt_at = CASE WHEN $4 = 'PENDING' THEN now() + make_interval(secs => $7::int) ELSE next_attempt_at END
        WHERE tenant_id = $1 AND id = $2 AND attempts = $3 AND status = 'SENDING'`,
      [tenantId, job.id, job.attempts, outcome === "RETRY" ? "PENDING" : outcome, errorCode, messageId,
        orderEmailRetryDelaySeconds(job.attempts), EARLIER_COPY_SENT]);
    if (own.rowCount || outcome !== "SENT") return;
    // Declared lost, yet it arrived. That success outlives the claim: a copy that has not left is
    // cancelled, and one already with the provider is noted so that it is never tried again.
    await client.query(
      `UPDATE bms_order_status_emails
          SET status = CASE WHEN status = 'SENDING' THEN status ELSE 'SENT' END,
              error_code = CASE WHEN status = 'SENDING' THEN $5 ELSE NULL END,
              provider_message_id = COALESCE($4, provider_message_id),
              finished_at = CASE WHEN status = 'SENDING' THEN finished_at ELSE now() END
        WHERE tenant_id = $1 AND id = $2 AND attempts >= $3 AND status <> 'SENT'`,
      [tenantId, job.id, job.attempts, messageId, EARLIER_COPY_SENT]);
  });
  return outcome;
}

/** After COMMIT: try now, never throw, never block the caller. Whatever is left is the cron's. */
export async function deliverOrderStatusEmails(tenantId: string, orderId: string): Promise<void> {
  try {
    for (let sent = 0; sent < 10; sent += 1) {
      if (await processOrderStatusEmail(tenantId, orderId) === null) return;
    }
  } catch (error) {
    console.error("[BMS POS+] order status email delivery failed:", { orderId, code: (error as any)?.code ?? "UNKNOWN" });
  }
}

/** Older ones leave the staff list: nothing useful can be sent about them any more. */
const HELD_EMAIL_DAYS = 7;

export type HeldOrderEmail = {
  id: string; orderId: string; statusKey: OrderEmailKey; status: "FAILED" | "UNKNOWN" | "OVERDUE";
  errorCode: string | null; attempts: number; createdAt: string; canResend: boolean;
};

/**
 * What staff are told about a row, whether or not a worker has been by to record it: without a cron
 * nobody marks a dead worker's message as unknown or picks up a retry that is due.
 */
const HELD_STATUS = (lease: string, overdue: string) =>
  `CASE WHEN e.status = 'SENDING' AND e.started_at < now() - ${lease}::interval AND e.error_code IS NULL THEN 'UNKNOWN'
        WHEN e.status = 'PENDING' AND e.next_attempt_at < now() - ${overdue}::interval THEN 'OVERDUE'
        WHEN e.status IN ('FAILED','UNKNOWN') THEN e.status END`;

/**
 * Messages that will not be sent again by themselves. Only the newest message of an order counts:
 * once a later one exists, the earlier status is no longer news. No address is returned.
 */
export async function listHeldOrderEmails(tenantId: string, userId: string, limit = 20): Promise<HeldOrderEmail[]> {
  const result = await query<any>(
    `SELECT e.id, e.order_id, e.status_key, ${HELD_STATUS("$6", "$7")} AS status, e.error_code, e.attempts, e.created_at,
            e.created_at >= now() - make_interval(hours => $4::int) AND e.attempts < 20 AS can_resend
       FROM bms_order_status_emails e
       JOIN bms_orders o ON o.tenant_id = e.tenant_id AND o.id = e.order_id
      WHERE e.tenant_id = $1 AND e.status IN ('FAILED','UNKNOWN','SENDING','PENDING')
        AND ${HELD_STATUS("$6", "$7")} IS NOT NULL
        AND e.created_at >= now() - make_interval(days => $5::int)
        AND NOT EXISTS (SELECT 1 FROM bms_order_status_emails newer
                         WHERE newer.tenant_id = e.tenant_id AND newer.order_id = e.order_id
                           AND newer.created_at > e.created_at)
        AND (NOT EXISTS (SELECT 1 FROM bms_user_allowed_locations al
                          WHERE al.tenant_id = e.tenant_id AND al.user_id = $2)
             OR EXISTS (SELECT 1 FROM bms_user_allowed_locations al
                         WHERE al.tenant_id = e.tenant_id AND al.user_id = $2 AND al.location_id = o.location_id))
      ORDER BY e.created_at DESC, e.id LIMIT $3`,
    [tenantId, userId, Math.min(Math.max(Math.trunc(limit) || 20, 1), 100), ORDER_EMAIL_MAX_AGE_HOURS, HELD_EMAIL_DAYS,
      CLAIM_LEASE, OVERDUE_AFTER]);
  return result.rows.map((row) => ({
    id: row.id, orderId: row.order_id, statusKey: row.status_key, status: row.status, errorCode: row.error_code,
    attempts: Number(row.attempts), createdAt: new Date(row.created_at).toISOString(), canResend: row.can_resend === true,
  }));
}

export type ResendOrderEmailResult = "QUEUED" | "NOT_HELD" | "EXPIRED" | "SUPERSEDED";

/**
 * A person decided to risk a second copy. The message goes back to the queue with its attempts
 * kept, so a worker still holding the old attempt cannot write over the new one, and
 * `expectedAttempts` makes a repeated click or an old tab a no-op instead of another email.
 */
export async function resendOrderStatusEmail(input: {
  tenantId: string; orderId: string; emailId: string; expectedAttempts: number; actor: AuditActorInput;
}): Promise<ResendOrderEmailResult> {
  const { tenantId, orderId, emailId } = input;
  if (!UUID_RE.test(orderId) || !UUID_RE.test(emailId)) return "NOT_HELD";
  return inTenant(tenantId, async (client) => {
    // Status changes lock the order first and queue their email under that lock.
    await client.query(`SELECT 1 FROM bms_orders WHERE tenant_id = $1 AND id = $2 FOR UPDATE`, [tenantId, orderId]);
    const found = await client.query<any>(
      `SELECT e.status, ${HELD_STATUS("$5", "$6")} AS held, e.status_key, e.attempts, e.error_code,
              e.created_at < now() - make_interval(hours => $4::int) AS expired,
              EXISTS (SELECT 1 FROM bms_order_status_emails newer
                       WHERE newer.tenant_id = e.tenant_id AND newer.order_id = e.order_id
                         AND newer.created_at > e.created_at) AS superseded
         FROM bms_order_status_emails e
        WHERE e.tenant_id = $1 AND e.order_id = $2 AND e.id = $3 FOR UPDATE OF e`,
      [tenantId, orderId, emailId, ORDER_EMAIL_MAX_AGE_HOURS, CLAIM_LEASE, OVERDUE_AFTER]);
    const email = found.rows[0];
    if (!email || !email.held || Number(email.attempts) !== input.expectedAttempts
      || Number(email.attempts) >= 20) return "NOT_HELD";
    if (email.superseded) return "SUPERSEDED";
    if (email.expired) return "EXPIRED";
    await client.query(
      `UPDATE bms_order_status_emails
          SET status = 'PENDING', next_attempt_at = now(), started_at = NULL, finished_at = NULL, error_code = NULL
        WHERE tenant_id = $1 AND id = $2`, [tenantId, emailId]);
    await insertAuditInTx(client, {
      tenantId, ...input.actor, action: "order.email.resend", target: orderId, targetKind: "order", actorKind: "STAFF",
      meta: { emailId, statusKey: email.status_key, previousStatus: email.status, previousError: email.error_code,
        attempts: Number(email.attempts) },
    });
    return "QUEUED";
  });
}

/** Cron. Shops are visited in a random order so a long queue in one shop cannot starve the same others every run. */
export async function runOrderStatusEmailQueue(
  process: (tenantId: string) => Promise<OrderEmailOutcome | null> = processOrderStatusEmail,
): Promise<{ processed: number; tenantErrors: number; complete: boolean } & Record<Lowercase<OrderEmailOutcome>, number>> {
  const tenants = await query<{ id: string }>(`SELECT id FROM bms_tenants ORDER BY random()`);
  const result = { processed: 0, tenantErrors: 0, complete: true, sent: 0, retry: 0, failed: 0, unknown: 0, skipped: 0 };
  const deadline = Date.now() + 20_000;
  for (const tenant of tenants.rows) {
    if (Date.now() > deadline) { result.complete = false; break; }
    try {
      for (let count = 0; count < 50 && Date.now() <= deadline; count += 1) {
        const outcome = await process(tenant.id);
        if (outcome === null) break;
        result.processed += 1;
        result[outcome.toLowerCase() as Lowercase<OrderEmailOutcome>] += 1;
      }
    } catch (error) {
      result.tenantErrors += 1;
      console.error("[BMS POS+] order status email queue failed for one shop:", { tenantId: tenant.id, code: (error as any)?.code ?? "UNKNOWN" });
    }
  }
  return result;
}
