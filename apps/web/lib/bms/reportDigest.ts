// =============================================================
// BMS Report Subscriptions — สรุปยอดขายรายวัน/สัปดาห์/เดือน ส่งอีเมล/Slack/LINE
// -------------------------------------------------------------
// 1 การตั้งค่าต่อร้าน (bms_report_subscriptions) + log การส่งแบบ append-only
// (bms_report_deliveries) ให้ platform admin เห็นประวัติจริงว่าร้านไหนส่งไปเมื่อไหร่
// สำเร็จ/ล้มเหลว — คู่กับ § Channel Health/AI Provider Health pattern เดิม
//
// เวลา/period ยึด timezone ของร้านและคำนวณผ่าน Intl.DateTimeFormat เพื่อรองรับ DST
// โดยไม่เพิ่ม dependency; ข้อมูลเก่าหรือการอ่าน profile ที่ล้มเหลวจะ fallback เป็น Asia/Bangkok
// เพื่อรักษาพฤติกรรมเดิมระหว่าง rollout
// =============================================================

import { getClient, query } from "@/lib/db";
import { beginTenantTx } from "./tenant";
import { KEPT_JOIN, KEPT_QTY, keptAmount } from "./keptSaleLines";
import { getSalesSummary } from "./reports";
import { requirePackageFeature } from "./featureAccess";
import { encryptSecret, decryptSecret } from "./crypto";
import { sendEmail } from "@/lib/mailer";
import { getChannel } from "./channels";
import { getTenantName } from "./platform";
import { getStoreProfile, DEFAULT_EMAIL_THEME_COLOR } from "./storeProfile";
import { parseRecipientList, invalidEmails, invalidSlackWebhookUrls, invalidLineUserIds } from "./reportRecipients";
import { DEFAULT_STORE_TIMEZONE, isValidTimeZone, resolveStoreTimezone } from "./storeLocale";
import { isBusinessModuleAccessAllowed } from "./businessModules";
import { classifyMailFailure } from "./orderEmailPolicy";

export type Frequency = "DAILY" | "WEEKLY" | "MONTHLY";

const PAID_STATUSES = ["PAID", "PACKING", "SHIPPED", "COMPLETED"];

// ---------------- store-local time helpers ----------------

export function storeLocalNow(timeZone = DEFAULT_STORE_TIMEZONE, now: Date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hour12: false, weekday: "short",
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const year = Number(get("year"));
  const month = Number(get("month"));
  const day = Number(get("day"));
  let hour = Number(get("hour"));
  if (hour === 24) hour = 0; // Node ICU บาง locale คืน "24" แทน "00"
  const weekdayMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const weekday = weekdayMap[get("weekday")] ?? 0;
  return { year, month, day, hour, weekday };
}

function zonedMidnightUtc(year: number, month: number, day: number, timeZone: string): Date {
  const desiredWall = Date.UTC(year,month-1,day,0,0,0);
  let candidate = desiredWall;
  for (let attempt=0; attempt<2; attempt += 1) {
    const parts = new Intl.DateTimeFormat("en-US",{timeZone,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"}).formatToParts(new Date(candidate));
    const get=(type:string)=>Number(parts.find(part=>part.type===type)?.value??0);
    const representedWall=Date.UTC(get("year"),get("month")-1,get("day"),get("hour"),get("minute"),get("second"));
    candidate = desiredWall - (representedWall-candidate);
  }
  return new Date(candidate);
}

function addDaysToYmd(year: number, month: number, day: number, delta: number) {
  const d = new Date(Date.UTC(year, month - 1, day));
  d.setUTCDate(d.getUTCDate() + delta);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

const ymd = (p: { year: number; month: number; day: number }) =>
  `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;

export function computePeriod(frequency: Frequency, now = storeLocalNow(), timeZone = DEFAULT_STORE_TIMEZONE) {
  const todayMidnight = zonedMidnightUtc(now.year, now.month, now.day, timeZone);
  if (frequency === "DAILY") {
    const start = addDaysToYmd(now.year, now.month, now.day, -1);
    return { periodStart: zonedMidnightUtc(start.year, start.month, start.day,timeZone), periodEnd: todayMidnight, periodKey: `DAILY:${ymd(start)}` };
  }
  if (frequency === "WEEKLY") {
    const start = addDaysToYmd(now.year, now.month, now.day, -7);
    return { periodStart: zonedMidnightUtc(start.year, start.month, start.day,timeZone), periodEnd: todayMidnight, periodKey: `WEEKLY:${ymd(start)}` };
  }
  // MONTHLY — เดือนปฏิทินก่อนหน้าเต็มเดือน
  const prevMonth = new Date(Date.UTC(now.year, now.month - 1, 1));
  prevMonth.setUTCMonth(prevMonth.getUTCMonth() - 1);
  const py = prevMonth.getUTCFullYear();
  const pm = prevMonth.getUTCMonth() + 1;
  return {
    periodStart: zonedMidnightUtc(py, pm, 1,timeZone),
    periodEnd: zonedMidnightUtc(now.year, now.month, 1,timeZone),
    periodKey: `MONTHLY:${py}-${String(pm).padStart(2, "0")}`,
  };
}

function periodLabel(frequency: Frequency, periodStart: Date, periodEnd: Date, timeZone=DEFAULT_STORE_TIMEZONE): string {
  const fmt = (d: Date) => new Intl.DateTimeFormat("th-TH", { timeZone, day: "numeric", month: "short", year: "numeric" }).format(d);
  if (frequency === "MONTHLY") {
    return new Intl.DateTimeFormat("th-TH", { timeZone, month: "long", year: "numeric" }).format(periodStart);
  }
  const inclusiveEnd = new Date(periodEnd.getTime() - 1000);
  return `${fmt(periodStart)} – ${fmt(inclusiveEnd)}`;
}

const FREQ_LABEL_TH: Record<Frequency, string> = { DAILY: "รายวัน", WEEKLY: "รายสัปดาห์", MONTHLY: "รายเดือน" };

/** Due from the send hour until the end of the due day in the shop's timezone, so a failed round can be
 *  tried again. last_period_key stops a second send; upsertReportSubscription() closes the round when a
 *  schedule is switched on or changed after its hour. */
export function shouldSendNow(
  sub: { frequency: Frequency; sendHour: number; sendWeekday: number | null; sendDayOfMonth: number | null },
  now = storeLocalNow()
): boolean {
  if (now.hour < sub.sendHour) return false;
  if (sub.frequency === "WEEKLY") return sub.sendWeekday == null || now.weekday === sub.sendWeekday;
  if (sub.frequency === "MONTHLY") return sub.sendDayOfMonth == null || now.day === sub.sendDayOfMonth;
  return true;
}

// ---------------- sales summary ----------------

export type SalesSummary = {
  /** After completed refunds: the same figure as net sales on /admin/reports for these days. */
  revenue: number;
  refundTotal: number;
  orderCount: number;
  discountTotal: number;
  topProducts: { sku: string; name: string; qty: number; revenue: number }[];
  /** Before refunds, like the channel table on /admin/reports. */
  byChannel: { channel: string; orderCount: number; revenue: number }[];
};

export async function computeSalesSummary(tenantId: string, periodStart: Date, periodEnd: Date): Promise<SalesSummary> {
  const timeZone = await resolveStoreTimezone(tenantId);
  const storeDay = (value: Date) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(value);
  const from = storeDay(periodStart), to = storeDay(new Date(periodEnd.getTime() - 1));
  const [sales, topProducts, discounts] = await Promise.all([
    getSalesSummary(tenantId, from, to),
    query<any>(
      `SELECT oi.product_sku AS sku, p.name, SUM(${KEPT_QTY})::int AS qty,
              ROUND(SUM(${keptAmount("oi.line_amount")}), 2) AS revenue
         FROM bms_order_items oi
         ${KEPT_JOIN}
         JOIN bms_orders o ON o.tenant_id = oi.tenant_id AND o.id = oi.order_id
         JOIN bms_products p ON p.tenant_id = oi.tenant_id AND p.sku = oi.product_sku
        WHERE oi.tenant_id = $1 AND o.status = ANY($2)
          AND COALESCE(o.paid_at, o.created_at) >= ($3::date::timestamp AT TIME ZONE $5)
          AND COALESCE(o.paid_at, o.created_at) < (($4::date + 1)::timestamp AT TIME ZONE $5)
        GROUP BY oi.product_sku, p.name
       HAVING SUM(${KEPT_QTY}) > 0
        ORDER BY revenue DESC LIMIT 5`,
      [tenantId, PAID_STATUSES, from, to, timeZone]
    ),
    query<any>(
      `SELECT COALESCE(SUM(discount_amount), 0) AS discount_total
         FROM bms_orders
        WHERE tenant_id = $1 AND status = ANY($2)
          AND COALESCE(paid_at, created_at) >= ($3::date::timestamp AT TIME ZONE $5)
          AND COALESCE(paid_at, created_at) < (($4::date + 1)::timestamp AT TIME ZONE $5)`,
      [tenantId, [...PAID_STATUSES, "RETURNED"], from, to, timeZone]
    ),
  ]);
  return {
    revenue: Math.round(sales.netRevenue * 100) / 100,
    refundTotal: sales.refundTotal,
    orderCount: sales.orderCount,
    discountTotal: Number(discounts.rows[0]?.discount_total ?? 0),
    topProducts: topProducts.rows.map((r) => ({ sku: r.sku, name: r.name, qty: Number(r.qty), revenue: Number(r.revenue) })),
    byChannel: sales.byChannel.map((r) => ({ channel: r.channel, orderCount: Number(r.orders), revenue: r.revenue })),
  };
}

// ---------------- content builders ----------------

const baht = (n: number) => `${Number(n).toLocaleString("th-TH")} บาท`;
const refundNote = (summary: SalesSummary) => (summary.refundTotal > 0 ? ` (หักเงินคืน ${baht(summary.refundTotal)} แล้ว)` : "");
const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function buildEmailHtml(opts: { tenantName: string; themeColor: string; frequency: Frequency; periodLbl: string; summary: SalesSummary }) {
  const { tenantName, themeColor, frequency, periodLbl, summary } = opts;
  const productRows = summary.topProducts
    .map(
      (p) => `<tr>
        <td style="padding:7px 10px;border-bottom:1px solid #eee;font-size:13px;">${escapeHtml(p.name)}</td>
        <td style="padding:7px 10px;border-bottom:1px solid #eee;font-size:13px;text-align:right;">${p.qty}</td>
        <td style="padding:7px 10px;border-bottom:1px solid #eee;font-size:13px;text-align:right;">${baht(p.revenue)}</td>
      </tr>`
    )
    .join("");
  const channelRows = summary.byChannel
    .map(
      (c) => `<tr>
        <td style="padding:6px 10px;border-bottom:1px solid #eee;font-size:13px;">${escapeHtml(c.channel)}</td>
        <td style="padding:6px 10px;border-bottom:1px solid #eee;font-size:13px;text-align:right;">${c.orderCount}</td>
        <td style="padding:6px 10px;border-bottom:1px solid #eee;font-size:13px;text-align:right;">${baht(c.revenue)}</td>
      </tr>`
    )
    .join("");

  return `<div style="font-family:'Segoe UI',Tahoma,Arial,sans-serif;max-width:560px;margin:0 auto;color:#1a1c2b;">
    <div style="background:${themeColor};padding:22px 24px;border-radius:10px 10px 0 0;">
      <h1 style="color:#fff;margin:0;font-size:18px;">สรุปยอดขาย${FREQ_LABEL_TH[frequency]} — ${escapeHtml(tenantName)}</h1>
      <p style="color:rgba(255,255,255,0.85);margin:6px 0 0;font-size:13px;">${periodLbl}</p>
    </div>
    <div style="border:1px solid #e6e8f0;border-top:none;padding:22px 24px;border-radius:0 0 10px 10px;">
      <table style="width:100%;border-collapse:collapse;margin-bottom:18px;">
        <tr>
          <td style="width:50%;">
            <div style="font-size:26px;font-weight:700;">${baht(summary.revenue)}</div>
            <div style="font-size:12px;color:#666;">ยอดขายรวม${refundNote(summary)}</div>
          </td>
          <td style="width:50%;">
            <div style="font-size:26px;font-weight:700;">${summary.orderCount.toLocaleString("th-TH")}</div>
            <div style="font-size:12px;color:#666;">ออเดอร์</div>
          </td>
        </tr>
      </table>
      ${
        summary.topProducts.length
          ? `<h2 style="font-size:14px;margin:0 0 8px;">สินค้าขายดี</h2>
             <table style="width:100%;border-collapse:collapse;margin-bottom:18px;">${productRows}</table>`
          : `<p style="font-size:13px;color:#888;">${summary.orderCount ? "ลูกค้าคืนสินค้าทั้งหมดของช่วงนี้แล้ว" : "ไม่มีออเดอร์ในช่วงนี้"}</p>`
      }
      ${
        summary.byChannel.length
          ? `<h2 style="font-size:14px;margin:0 0 8px;">แยกตามช่องทาง${summary.refundTotal > 0 ? " (ก่อนหักคืน)" : ""}</h2>
             <table style="width:100%;border-collapse:collapse;">${channelRows}</table>`
          : ""
      }
      ${summary.discountTotal > 0 ? `<p style="font-size:12px;color:#888;margin-top:14px;">ส่วนลดที่มอบให้ลูกค้าในช่วงนี้: ${baht(summary.discountTotal)}</p>` : ""}
    </div>
  </div>`;
}

function buildSlackPayload(opts: { tenantName: string; frequency: Frequency; periodLbl: string; summary: SalesSummary }) {
  const { tenantName, frequency, periodLbl, summary } = opts;
  const lines = [
    `*ยอดขายรวม:* ${baht(summary.revenue)}${refundNote(summary)}`,
    `*ออเดอร์:* ${summary.orderCount.toLocaleString("th-TH")} รายการ`,
  ];
  if (summary.discountTotal > 0) lines.push(`*ส่วนลดที่มอบให้:* ${baht(summary.discountTotal)}`);
  const topLines = summary.topProducts.slice(0, 5).map((p, i) => `${i + 1}. ${p.name} — ${p.qty} ชิ้น (${baht(p.revenue)})`);

  const blocks: any[] = [
    { type: "header", text: { type: "plain_text", text: `📊 สรุปยอดขาย${FREQ_LABEL_TH[frequency]} — ${tenantName}` } },
    { type: "context", elements: [{ type: "mrkdwn", text: periodLbl }] },
    { type: "section", text: { type: "mrkdwn", text: lines.join("\n") } },
  ];
  if (topLines.length) {
    blocks.push({ type: "divider" }, { type: "section", text: { type: "mrkdwn", text: `*สินค้าขายดี:*\n${topLines.join("\n")}` } });
  }
  return { text: `สรุปยอดขาย${FREQ_LABEL_TH[frequency]} — ${tenantName}`, blocks };
}

function buildLineText(opts: { tenantName: string; frequency: Frequency; periodLbl: string; summary: SalesSummary }) {
  const { tenantName, frequency, periodLbl, summary } = opts;
  const top = summary.topProducts.slice(0, 3).map((p, i) => `${i + 1}. ${p.name} (${p.qty} ชิ้น)`).join("\n");
  return [
    `📊 สรุปยอดขาย${FREQ_LABEL_TH[frequency]} — ${tenantName}`,
    periodLbl,
    "",
    `ยอดขาย: ${baht(summary.revenue)}${refundNote(summary)}`,
    `ออเดอร์: ${summary.orderCount.toLocaleString("th-TH")} รายการ`,
    top ? `\nสินค้าขายดี:\n${top}` : "",
  ]
    .filter((line) => line !== "")
    .join("\n");
}

// ---------------- subscription CRUD ----------------

export type ReportSubscription = {
  tenantId: string;
  frequency: Frequency;
  sendHour: number;
  sendWeekday: number | null;
  sendDayOfMonth: number | null;
  emailEnabled: boolean;
  recipientEmail: string | null;
  slackEnabled: boolean;
  hasSlackWebhook: boolean;
  lineEnabled: boolean;
  lineUserId: string | null;
  enabled: boolean;
  lastSentAt: string | null;
  lastStatus: string | null;
  lastPeriodKey: string | null;
};

function mapRow(r: any): ReportSubscription {
  return {
    tenantId: r.tenant_id,
    frequency: (r.frequency ?? "DAILY") as Frequency,
    sendHour: r.send_hour ?? 8,
    sendWeekday: r.send_weekday ?? null,
    sendDayOfMonth: r.send_day_of_month ?? null,
    emailEnabled: r.email_enabled ?? false,
    recipientEmail: r.recipient_email ?? null,
    slackEnabled: r.slack_enabled ?? false,
    hasSlackWebhook: !!r.slack_webhook_url,
    lineEnabled: r.line_enabled ?? false,
    lineUserId: r.line_user_id ?? null,
    enabled: r.enabled ?? false,
    lastSentAt: r.last_sent_at instanceof Date ? r.last_sent_at.toISOString() : (r.last_sent_at ?? null),
    lastStatus: r.last_status ?? null,
    lastPeriodKey: r.last_period_key ?? null,
  };
}

export async function getReportSubscription(tenantId: string): Promise<ReportSubscription> {
  const { rows } = await query<any>(`SELECT * FROM bms_report_subscriptions WHERE tenant_id = $1`, [tenantId]);
  return mapRow(rows[0] ?? { tenant_id: tenantId });
}

export type ReportSubscriptionOverview = ReportSubscription & { tenantName: string; tenantSlug: string };

/** cross-tenant — platform admin เท่านั้น (เหมือน listTenants()) */
export async function listReportSubscriptions(): Promise<ReportSubscriptionOverview[]> {
  const { rows } = await query<any>(
    `SELECT t.id AS tenant_id, t.name AS tenant_name, t.slug AS tenant_slug,
            s.frequency, s.send_hour, s.send_weekday, s.send_day_of_month,
            s.email_enabled, s.recipient_email, s.slack_enabled, s.slack_webhook_url,
            s.line_enabled, s.line_user_id, s.enabled, s.last_sent_at, s.last_status, s.last_period_key
       FROM bms_tenants t
       LEFT JOIN bms_report_subscriptions s ON s.tenant_id = t.id
      ORDER BY t.name`
  );
  return rows.map((r) => ({ ...mapRow(r), tenantName: r.tenant_name, tenantSlug: r.tenant_slug }));
}

export type ReportDelivery = {
  id: string;
  frequency: Frequency;
  periodKey: string;
  periodStart: string;
  periodEnd: string;
  channel: "EMAIL" | "SLACK" | "LINE";
  status: "SUCCESS" | "FAILED";
  error: string | null;
  payloadSnapshot: any;
  createdAt: string;
};

export async function listReportDeliveries(tenantId: string, limit = 50): Promise<ReportDelivery[]> {
  const { rows } = await query<any>(
    `SELECT id, frequency, period_key, period_start, period_end, channel, status, error, payload_snapshot, created_at
       FROM bms_report_deliveries WHERE tenant_id = $1
      ORDER BY created_at DESC, id DESC LIMIT $2`,
    [tenantId, Math.min(Math.max(limit, 1), 200)]
  );
  return rows.map((r) => ({
    id: String(r.id),
    frequency: r.frequency,
    periodKey: r.period_key,
    periodStart: r.period_start instanceof Date ? r.period_start.toISOString() : r.period_start,
    periodEnd: r.period_end instanceof Date ? r.period_end.toISOString() : r.period_end,
    channel: r.channel,
    status: r.status,
    error: r.error,
    payloadSnapshot: r.payload_snapshot ?? null,
    createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : r.created_at,
  }));
}

export type UpsertReportSubscriptionInput = {
  frequency?: Frequency;
  sendHour?: number;
  sendWeekday?: number | null;
  sendDayOfMonth?: number | null;
  emailEnabled?: boolean;
  recipientEmail?: string | null;
  slackEnabled?: boolean;
  slackWebhookUrl?: string | null; // undefined = คงเดิม, null/"" = ล้าง, string = ตั้งใหม่
  lineEnabled?: boolean;
  lineUserId?: string | null;
  enabled?: boolean;
};

export async function upsertReportSubscription(tenantId: string, input: UpsertReportSubscriptionInput, actorId?: string): Promise<ReportSubscription> {
  const timeZone = await resolveStoreTimezone(tenantId);
  const client = await getClient();
  try {
  await beginTenantTx(client, tenantId, actorId ? { editorId: actorId } : undefined);
  // Existing schedules retain their entitlement even when the shop later downgrades.
  await requirePackageFeature(tenantId, "REPORT_SCHEDULE", client);
  const cur = await client.query<any>(`SELECT * FROM bms_report_subscriptions WHERE tenant_id = $1 FOR UPDATE`, [tenantId]);
  const prev = cur.rows[0];

  const frequency = (input.frequency ?? prev?.frequency ?? "DAILY") as Frequency;
  if (!["DAILY", "WEEKLY", "MONTHLY"].includes(frequency)) throw new Error("ความถี่ไม่ถูกต้อง");

  const sendHour = input.sendHour ?? prev?.send_hour ?? 8;
  if (!Number.isInteger(sendHour) || sendHour < 0 || sendHour > 23) throw new Error("เวลาส่งต้องเป็นชั่วโมง 0-23 น.");

  let sendWeekday = input.sendWeekday !== undefined ? input.sendWeekday : (prev?.send_weekday ?? 1);
  let sendDayOfMonth = input.sendDayOfMonth !== undefined ? input.sendDayOfMonth : (prev?.send_day_of_month ?? 1);
  if (frequency === "WEEKLY") {
    if (sendWeekday == null || sendWeekday < 0 || sendWeekday > 6) throw new Error("กรุณาเลือกวันในสัปดาห์ที่จะส่ง");
  } else {
    sendWeekday = null;
  }
  if (frequency === "MONTHLY") {
    if (sendDayOfMonth == null || sendDayOfMonth < 1 || sendDayOfMonth > 28) throw new Error("กรุณาเลือกวันที่ 1-28 ของเดือนที่จะส่ง");
  } else {
    sendDayOfMonth = null;
  }

  // ผู้รับหลายคนต่อช่องทาง: client ส่งมาเป็น "a@x.com, b@x.com" — เก็บกลับเป็น string เดียว
  // คั่นด้วย ", " ในคอลัมน์ TEXT เดิม (ไม่มี migration) validate ทุกตัวก่อนบันทึกเสมอ

  const emailEnabled = input.emailEnabled ?? prev?.email_enabled ?? true;
  const emailList = input.recipientEmail !== undefined ? parseRecipientList(input.recipientEmail) : parseRecipientList(prev?.recipient_email);
  const badEmails = invalidEmails(emailList);
  if (badEmails.length) throw new Error(`อีเมลไม่ถูกต้อง: ${badEmails.join(", ")}`);
  const recipientEmail = emailList.length ? emailList.join(", ") : null;
  if (emailEnabled && !recipientEmail) throw new Error("กรุณาระบุอีเมลผู้รับก่อนเปิดใช้งานช่องทางอีเมล");

  const slackEnabled = input.slackEnabled ?? prev?.slack_enabled ?? false;
  let slackWebhookUrl: string | null;
  if (input.slackWebhookUrl !== undefined) {
    const slackList = parseRecipientList(input.slackWebhookUrl);
    const badSlack = invalidSlackWebhookUrls(slackList);
    if (badSlack.length) throw new Error("Slack webhook URL ไม่ถูกต้อง (ต้องใช้ https://hooks.slack.com/services/...)");
    slackWebhookUrl = slackList.length ? encryptSecret(slackList.join(", ")) : null;
  } else {
    slackWebhookUrl = prev?.slack_webhook_url ?? null;
  }
  if (slackEnabled && !slackWebhookUrl) throw new Error("กรุณาระบุ Slack webhook URL ก่อนเปิดใช้งานช่องทาง Slack");

  const lineEnabled = input.lineEnabled ?? prev?.line_enabled ?? false;
  const lineList = input.lineUserId !== undefined ? parseRecipientList(input.lineUserId) : parseRecipientList(prev?.line_user_id);
  const badLine = invalidLineUserIds(lineList);
  if (badLine.length) throw new Error(`LINE user id ไม่ถูกต้อง (ต้องขึ้นต้นด้วย U ตามด้วยรหัส 32 ตัวอักษร): ${badLine.join(", ")}`);
  const lineUserId = lineList.length ? lineList.join(", ") : null;
  if (lineEnabled && !lineUserId) throw new Error("กรุณาระบุ LINE user id ก่อนเปิดใช้งานช่องทาง LINE");

  const enabled = input.enabled ?? prev?.enabled ?? false;
  if (enabled && !emailEnabled && !slackEnabled && !lineEnabled) {
    throw new Error("ต้องเปิดอย่างน้อย 1 ช่องทาง (อีเมล/Slack/LINE) ก่อนเปิดใช้งานระบบส่งรายงาน");
  }

  // A schedule switched on or changed after its hour starts with the next round, never with a surprise
  // message minutes after saving.
  const scheduleChanged = !prev?.enabled || prev.frequency !== frequency || prev.send_hour !== sendHour
    || (prev.send_weekday ?? null) !== sendWeekday || (prev.send_day_of_month ?? null) !== sendDayOfMonth;
  const now = storeLocalNow(timeZone);
  const skippedPeriod = enabled && scheduleChanged && shouldSendNow({ frequency, sendHour, sendWeekday, sendDayOfMonth }, now)
    ? computePeriod(frequency, now, timeZone).periodKey : null;

  const saved = await client.query(
    `INSERT INTO bms_report_subscriptions
       (tenant_id, frequency, send_hour, send_weekday, send_day_of_month,
        email_enabled, recipient_email, slack_enabled, slack_webhook_url,
        line_enabled, line_user_id, enabled, last_period_key, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13, now())
     ON CONFLICT (tenant_id) DO UPDATE SET
       frequency = EXCLUDED.frequency,
       send_hour = EXCLUDED.send_hour,
       send_weekday = EXCLUDED.send_weekday,
       send_day_of_month = EXCLUDED.send_day_of_month,
       email_enabled = EXCLUDED.email_enabled,
       recipient_email = EXCLUDED.recipient_email,
       slack_enabled = EXCLUDED.slack_enabled,
       slack_webhook_url = EXCLUDED.slack_webhook_url,
       line_enabled = EXCLUDED.line_enabled,
       line_user_id = EXCLUDED.line_user_id,
       enabled = EXCLUDED.enabled,
       last_period_key = COALESCE(EXCLUDED.last_period_key, bms_report_subscriptions.last_period_key),
       updated_at = now() RETURNING *`,
    [tenantId, frequency, sendHour, sendWeekday, sendDayOfMonth, emailEnabled, recipientEmail, slackEnabled, slackWebhookUrl, lineEnabled, lineUserId, enabled, skippedPeriod]
  );

  await client.query(`INSERT INTO bms_audit_log(tenant_id,actor,action,target,meta)
    VALUES($1,$2,'report.subscription.upsert',NULL,$3)`,
    [tenantId, actorId ?? "system", JSON.stringify({ frequency, enabled, emailEnabled, slackEnabled, lineEnabled })]);
  await client.query("COMMIT");
  return mapRow(saved.rows[0]);
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally { client.release(); }
}

// ---------------- sending ----------------

type SendResult = { ok: boolean; error?: string; /** Nobody received it and that is certain, so sending again cannot repeat it. */ retryable?: boolean };
type ChannelResult = SendResult & { channel: "EMAIL" | "SLACK" | "LINE"; payload?: any };
/** Tries per channel and round, the first one included. */
const DIGEST_MAX_ATTEMPTS = 3;
const certainlyNotDelivered = (error: any) =>
  classifyMailFailure(error).outcome !== "UNKNOWN" || classifyMailFailure(error?.cause).outcome !== "UNKNOWN";

// ทุกช่องทางอาจมีผู้รับหลายคน (คั่นด้วย "," ในคอลัมน์เดิม) — ยิงให้ทุกคน, ok=true เฉพาะตอนสำเร็จครบทุกคน
// "error" ที่คืนกลับ (ลง column `error` ของ bms_report_deliveries เดิม ไม่มี migration ใหม่) เก็บ
// รายละเอียด "ต่อผู้รับ" เสมอ ทั้งตอนสำเร็จ (เช่น message id ที่ผู้ให้บริการตอบมา) และตอนล้มเหลว
// (เหตุผลจริงจาก provider ไม่ใช่แค่ "Forbidden" เฉยๆ) เพื่อให้แอดมิน debug ได้จากหน้า UI ตรงๆ
// โดยไม่ต้องเปิด /admin/logs

/** แกะ error message ที่มีรายละเอียดจริงจาก mail provider (mailer.ts เลือก SendGrid/Gmail SMTP/SMTP relay
 *  ตาม MAIL_PROVIDER แต่ error shape ของสองตัวต่างกัน):
 *  - SendGrid: e.response.body.errors = [{message, field, help}] — e.message เดี่ยวๆ สั้นเกินไป
 *    (เช่น "Forbidden") ไม่บอกสาเหตุจริง ต้องแกะ body นี้
 *  - Gmail SMTP / SMTP relay (nodemailer): e.responseCode + e.response เป็น raw SMTP response string */
function formatProviderError(e: any): string {
  const errors = e?.response?.body?.errors;
  if (Array.isArray(errors) && errors.length) {
    return errors.map((x: any) => x?.message || JSON.stringify(x)).join("; ");
  }
  if (e?.responseCode && typeof e?.response === "string") {
    return `SMTP ${e.responseCode}: ${e.response}`;
  }
  return e?.message || "ไม่ทราบสาเหตุ";
}

async function sendEmailChannel(tenantId: string, recipientEmailCsv: string | null, subject: string, html: string): Promise<SendResult> {
  const list = parseRecipientList(recipientEmailCsv);
  if (!list.length) return { ok: false, error: "ไม่ได้ตั้งอีเมลผู้รับ", retryable: true };
  const details: string[] = [];
  let allOk = true;
  let retryable = true;
  for (const to of list) {
    try {
      const { messageId } = await sendEmail(
        { to, subject, html },
        { tenantId, category: "digest", triggeredBy: "cron:report-schedule" }
      );
      retryable = false;
      details.push(`${to}: ส่งสำเร็จ${messageId ? ` (id: ${messageId})` : ""}`);
    } catch (e: any) {
      allOk = false;
      retryable &&= certainlyNotDelivered(e);
      details.push(`${to}: ${formatProviderError(e)}`);
    }
  }
  return { ok: allOk, error: details.join(" | "), retryable: !allOk && retryable };
}

export async function sendSlackChannel(encryptedWebhookUrlCsv: string | null, payload: any): Promise<SendResult> {
  const list = parseRecipientList(decryptSecret(encryptedWebhookUrlCsv));
  if (!list.length) return { ok: false, error: "ไม่ได้ตั้ง Slack webhook", retryable: true };
  // Revalidate legacy encrypted rows at send time; a previously saved URL is not authority.
  if (invalidSlackWebhookUrls(list).length) return { ok: false, error: "Slack webhook URL ไม่ถูกต้อง", retryable: true };
  const details: string[] = [];
  let allOk = true;
  let retryable = true;
  for (const [index, url] of list.entries()) {
    const label = `Slack webhook ${index + 1}`;
    try {
      const resp = await fetch(url, { method: "POST", redirect: "error", signal: AbortSignal.timeout(15_000),
        headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      if (resp.ok) {
        retryable = false;
        details.push(`${label}: ส่งสำเร็จ`);
      } else {
        allOk = false;
        retryable &&= certainlyNotDelivered({ code: resp.status });
        details.push(`${label}: HTTP ${resp.status}`);
      }
    } catch (e) {
      allOk = false;
      retryable &&= certainlyNotDelivered(e);
      details.push(`${label}: ส่ง Slack ไม่สำเร็จ`);
    }
  }
  return { ok: allOk, error: details.join(" | "), retryable: !allOk && retryable };
}

async function sendLineChannel(tenantId: string, lineUserIdCsv: string | null, text: string): Promise<SendResult> {
  const list = parseRecipientList(lineUserIdCsv);
  if (!list.length) return { ok: false, error: "ไม่ได้ตั้ง LINE user id", retryable: true };
  const cfg = await getChannel(tenantId, "line");
  if (!cfg?.access_token) return { ok: false, error: "ร้านยังไม่ได้เชื่อม LINE OA (ไม่มี access token)", retryable: true };
  const details: string[] = [];
  let allOk = true;
  let retryable = true;
  for (const to of list) {
    try {
      const resp = await fetch("https://api.line.me/v2/bot/message/push", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${cfg.access_token}` },
        body: JSON.stringify({ to, messages: [{ type: "text", text }] }),
      });
      if (resp.ok) {
        retryable = false;
        details.push(`${to}: ส่งสำเร็จ`);
      } else {
        allOk = false;
        retryable &&= certainlyNotDelivered({ code: resp.status });
        const bodyText = await resp.text().catch(() => "");
        details.push(`${to}: HTTP ${resp.status}${bodyText ? ` - ${bodyText}` : ""}`);
      }
    } catch (e: any) {
      allOk = false;
      retryable &&= certainlyNotDelivered(e);
      details.push(`${to}: ${e?.message || "ส่ง LINE ไม่สำเร็จ"}`);
    }
  }
  return { ok: allOk, error: details.join(" | "), retryable: !allOk && retryable };
}

/** ส่งจริง 1 รอบให้ 1 ร้าน — ใช้ทั้ง cron (runScheduledDigests) และปุ่ม "ส่งทดสอบตอนนี้"
 *  isTest=true จะไม่อัปเดต last_sent_at/last_period_key ของ subscription (กันรบกวน schedule จริง)
 *  แต่ยัง log ลง bms_report_deliveries ด้วย period_key คำนำหน้า "TEST:" ให้เห็นในประวัติเหมือนกัน */
export async function sendDigestForTenant(
  tenantId: string,
  frequency: Frequency,
  periodStart: Date,
  periodEnd: Date,
  periodKey: string,
  opts: { isTest?: boolean; /** Called before the first provider request of this run. */ onContact?: () => void } = {}
): Promise<{ results: ChannelResult[]; overallStatus: "SUCCESS" | "PARTIAL" | "FAILED"; retry: boolean }> {
  if (!(await isBusinessModuleAccessAllowed(tenantId, ["POS", "ORDERS"]))) {
    throw new Error("เปิด POS หรือ Orders ก่อนส่งรายงานยอดขาย");
  }
  const rawSub = await query<any>(`SELECT * FROM bms_report_subscriptions WHERE tenant_id = $1`, [tenantId]);
  const sub = rawSub.rows[0];
  if (!sub) throw new Error("ร้านนี้ยังไม่ได้ตั้งค่าระบบส่งรายงาน");

  const [tenantName, profile, summary, resolvedTimeZone] = await Promise.all([
    getTenantName(tenantId),
    getStoreProfile(tenantId),
    computeSalesSummary(tenantId, periodStart, periodEnd),
    resolveStoreTimezone(tenantId),
  ]);
  const name = tenantName || "ร้านค้า";
  const themeColor = profile.emailThemeColor || DEFAULT_EMAIL_THEME_COLOR;
  const profileTimeZone = profile.timezone?.trim();
  const timeZone = profileTimeZone && isValidTimeZone(profileTimeZone)
    ? profileTimeZone
    : resolvedTimeZone;
  const periodLbl = periodLabel(frequency, periodStart, periodEnd, timeZone);
  const suffix = opts.isTest ? " (ทดสอบ)" : "";

  // A later try of the same round repeats only the channels that certainly reached nobody.
  const earlier = opts.isTest ? [] : (await query<{ channel: string; attempts: number; closed: boolean }>(
    `SELECT channel, COUNT(*)::int AS attempts,
            BOOL_OR(COALESCE(payload_snapshot->>'retryable', 'false') <> 'true') AS closed
       FROM bms_report_deliveries WHERE tenant_id = $1 AND period_key = $2 GROUP BY channel`,
    [tenantId, periodKey]
  )).rows;
  const attemptsOf = (channel: string) => earlier.find((row) => row.channel === channel)?.attempts ?? 0;
  const open = (channel: string) => attemptsOf(channel) < DIGEST_MAX_ATTEMPTS
    && !earlier.find((row) => row.channel === channel)?.closed;

  const results: ChannelResult[] = [];
  opts.onContact?.();
  if (sub.email_enabled && open("EMAIL")) {
    const subject = `สรุปยอดขาย${FREQ_LABEL_TH[frequency]}${suffix} — ${name}`;
    const html = buildEmailHtml({ tenantName: name, themeColor, frequency, periodLbl, summary });
    const r = await sendEmailChannel(tenantId, sub.recipient_email, subject, html);
    results.push({ channel: "EMAIL", ...r, payload: { subject, html } });
  }
  if (sub.slack_enabled && open("SLACK")) {
    const slackPayload = buildSlackPayload({ tenantName: name, frequency, periodLbl, summary });
    const r = await sendSlackChannel(sub.slack_webhook_url, slackPayload);
    results.push({ channel: "SLACK", ...r, payload: { payload: slackPayload } });
  }
  if (sub.line_enabled && open("LINE")) {
    const text = buildLineText({ tenantName: name, frequency, periodLbl, summary }) + (opts.isTest ? "\n\n(นี่คือข้อความทดสอบ)" : "");
    const r = await sendLineChannel(tenantId, sub.line_user_id, text);
    results.push({ channel: "LINE", ...r, payload: { text } });
  }

  const loggedPeriodKey = opts.isTest ? `TEST:${periodKey}` : periodKey;
  for (const r of results) {
    await query(
      `INSERT INTO bms_report_deliveries (tenant_id, frequency, period_key, period_start, period_end, channel, status, error, payload_snapshot)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        tenantId, frequency, loggedPeriodKey, periodStart.toISOString(), periodEnd.toISOString(),
        r.channel, r.ok ? "SUCCESS" : "FAILED", r.error ?? null,
        JSON.stringify(r.retryable ? { ...r.payload, retryable: true } : r.payload ?? null),
      ]
    );
  }

  const overallStatus: "SUCCESS" | "PARTIAL" | "FAILED" =
    results.length === 0 ? "FAILED" : results.every((r) => r.ok) ? "SUCCESS" : results.some((r) => r.ok) ? "PARTIAL" : "FAILED";

  if (!opts.isTest && (results.length > 0 || earlier.length === 0)) {
    await query(
      `UPDATE bms_report_subscriptions SET last_sent_at = now(), last_period_key = $2, last_status = $3, updated_at = now() WHERE tenant_id = $1`,
      [tenantId, periodKey, overallStatus]
    );
  }

  return { results, overallStatus,
    retry: results.some((r) => r.retryable && attemptsOf(r.channel) + 1 < DIGEST_MAX_ATTEMPTS) };
}

/** ทดสอบส่งทันที — ใช้ "เมื่อวานและวันนี้" (วันที่ 24 ชั่วโมงล่าสุดแตะ) เป็น period เสมอ (ไม่ผูกกับ frequency/schedule ที่ตั้งไว้
 *  เพื่อให้เห็นข้อมูลจริงของร้านตอนนี้ทันที ไม่ต้องรอรอบจริง) */
export async function sendTestDigest(tenantId: string): Promise<{ results: ChannelResult[]; overallStatus: "SUCCESS" | "PARTIAL" | "FAILED" }> {
  const periodEnd = new Date();
  const periodStart = new Date(periodEnd.getTime() - 24 * 3600 * 1000);
  return sendDigestForTenant(tenantId, "DAILY", periodStart, periodEnd, "TEST-NOW", { isTest: true });
}

/** cron entrypoint — สแกนทุกร้านที่เปิดใช้งาน ส่งเฉพาะร้านที่ตรงตารางเวลาและยังไม่เคยส่งรอบนี้
 *  ออกแบบให้เรียกถี่แค่ไหนก็ได้ (เช่นทุกชั่วโมง) โดย idempotency มาจาก last_period_key ไม่ใช่ความถี่ cron */
export async function runScheduledDigests(): Promise<{ processed: number; sent: number; results: any[] }> {
  const instant = new Date();
  const { rows: subs } = await query<any>(
    `SELECT tenant_id, frequency, send_hour, send_weekday, send_day_of_month, last_period_key
       FROM bms_report_subscriptions WHERE enabled = true`
  );
  const out: any[] = [];
  for (const s of subs) {
    const timeZone = await resolveStoreTimezone(s.tenant_id);
    const now = storeLocalNow(timeZone,instant);
    const cfg = { frequency: s.frequency as Frequency, sendHour: s.send_hour, sendWeekday: s.send_weekday, sendDayOfMonth: s.send_day_of_month };
    if (!shouldSendNow(cfg, now)) continue;
    const { periodStart, periodEnd, periodKey } = computePeriod(cfg.frequency, now,timeZone);
    if (s.last_period_key === periodKey) continue; // ส่งไปแล้วรอบนี้ (เช็คแบบถูกที่สุดจากค่าที่เพิ่งอ่าน)

    // จองรอบนี้แบบ compare-and-set ก่อนส่งจริง — เช็คจากค่าที่อ่านมาข้างบนอย่างเดียวไม่พอเมื่อมี
    // scheduler ยิงพร้อมกันสองทาง (cron ยิงเข้า LB ที่มี web หลาย instance): ทั้งคู่จะอ่าน
    // last_period_key ค่าเก่าเหมือนกันแล้วส่ง digest ซ้ำให้เจ้าของร้านสองรอบ
    const claim = await query(
      `UPDATE bms_report_subscriptions
          SET last_period_key = $2, updated_at = now()
        WHERE tenant_id = $1 AND enabled = true
          AND last_period_key IS DISTINCT FROM $2`,
      [s.tenant_id, periodKey]
    );
    if (claim.rowCount === 0) continue; // instance อื่นจองรอบนี้ไปแล้ว

    let contacted = false;
    try {
      const result = await sendDigestForTenant(s.tenant_id, cfg.frequency, periodStart, periodEnd, periodKey,
        { onContact: () => { contacted = true; } });
      // Hand the round back so the next hourly run tries again.
      if (result.retry) await query(
        `UPDATE bms_report_subscriptions SET last_period_key = $3, updated_at = now()
          WHERE tenant_id = $1 AND last_period_key = $2`,
        [s.tenant_id, periodKey, s.last_period_key ?? null]
      );
      out.push({ tenantId: s.tenant_id, periodKey, ...result });
    } catch (err: any) {
      // A failure after a provider was called may follow a delivered message: keep the round closed.
      await query(
        `UPDATE bms_report_subscriptions
            SET last_period_key = CASE WHEN $4 THEN last_period_key ELSE $3 END, last_status = 'FAILED', updated_at = now()
          WHERE tenant_id = $1 AND last_period_key = $2`,
        [s.tenant_id, periodKey, s.last_period_key ?? null, contacted]
      ).catch(() => {});
      out.push({ tenantId: s.tenant_id, periodKey, error: err?.message || "send failed" });
    }
  }
  return { processed: subs.length, sent: out.length, results: out };
}
