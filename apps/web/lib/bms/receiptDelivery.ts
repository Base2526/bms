// =============================================================
// BMS — ส่งใบเสร็จให้ลูกค้าทางอีเมล / LINE (8.6)
// -------------------------------------------------------------
// ก่อนหน้านี้ใบเสร็จออกได้ทางเดียวคือพิมพ์กระดาษ · ลูกค้าที่ไม่รับกระดาษ (หรือร้าน
// ที่กระดาษหมด) ไม่มีทางได้หลักฐานการซื้อเลย ทั้งที่ระบบมีทั้ง mailer และ LINE
// เชื่อมอยู่แล้ว
//
// สองเรื่องที่ตั้งใจทำแบบนี้:
//
// 1. **อ่านตัวเลขจากเอกสารที่ออกไปแล้ว ไม่คำนวณใหม่**
//    ใบกำกับภาษีอย่างย่อเก็บฐาน/VAT/ยอดยกเว้นของตัวเองไว้บนแถวมันเอง (7.88)
//    ถ้าประกอบใบเสร็จด้วยการคิด total × 7/107 ใหม่ บิลที่มีสินค้ายกเว้น VAT ปน
//    จะได้ตัวเลขไม่ตรงกับที่ยื่นสรรพากร — ลูกค้าถือหลักฐานที่ขัดกับเอกสารจริง
//
// 2. **ส่งไม่สำเร็จต้องไม่ทำให้การขายเสีย**
//    การขายจบไปแล้วตอนกดรับเงิน · อีเมลเด้งหรือ LINE ล่มเป็นเรื่องของการส่งสำเนา
//    ผู้เรียกจึงได้ผลลัพธ์กลับไปแสดง ไม่ใช่ throw ให้จอขายพัง
// =============================================================

import { query } from "@/lib/db";
import QRCode from "qrcode";
import { taxRequestUrl } from "./taxRequestToken";
import { sendEmail } from "@/lib/mailer";
import { deliverToChannel } from "./inbox";
import {
  isReceiptLanguageMode,
  receiptDocumentTitle,
  receiptLabel,
  receiptLocale,
  type ReceiptLanguageMode,
} from "@/lib/pos/receiptI18n";

export type ReceiptDeliveryChannel = "email" | "line";

export type ReceiptDeliveryResult =
  | { status: "SENT"; channel: ReceiptDeliveryChannel; to: string }
  | { status: "NO_RECIPIENT"; reason: string }
  | { status: "NOT_FOUND" }
  /** The bill is not a finished sale, so a receipt would be evidence of something that did not happen. */
  | { status: "NOT_SENDABLE"; reason: string }
  | { status: "FAILED"; reason: string };

type ReceiptData = {
  orderId: string;
  /** Same rule as the Mobile receipt screen: only a completed sale that was not voided or fully returned. */
  refusal: string | null;
  taxRequestUrl: string | null;
  docNo: string | null;
  soldAt: string;
  total: number;
  storeName: string | null;
  storeContactEmail: string | null;
  taxId: string | null;
  vat: { rate: number; taxable: number; exempt: number; vat: number; rounding: number } | null;
  lines: Array<{ name: string; size: string | null; qty: number; amount: number }>;
  discountTotal: number;
  customerEmail: string | null;
  customerLineId: string | null;
  customerName: string | null;
  languageMode: ReceiptLanguageMode;
};

function receiptRefusal(status: string, voided: boolean): string | null {
  if (voided) return "บิลนี้ถูกยกเลิกแล้ว ส่งสำเนาใบเสร็จไม่ได้";
  if (status === "RETURNED") return "บิลนี้คืนสินค้าทั้งบิลแล้ว ส่งสำเนาใบเสร็จขายไม่ได้";
  if (status !== "COMPLETED") return "บิลนี้ยังขายไม่เสร็จ รับชำระเงินให้ครบก่อนส่งใบเสร็จ";
  return null;
}

async function loadReceipt(tenantId: string, orderId: string): Promise<ReceiptData | null> {
  const head = await query<any>(
    `SELECT o.id, o.total_amount, o.shipping_fee, o.discount_amount, o.created_at,
            o.status, o.voided_at,
            EXISTS(SELECT 1 FROM bms_pos_returns pr WHERE pr.tenant_id=o.tenant_id AND pr.order_id=o.id AND pr.is_void=FALSE) AS has_return,
            COALESCE((SELECT SUM(extra.qty * extra.unit_amount)
                        FROM bms_order_extra_lines extra
                       WHERE extra.tenant_id = o.tenant_id AND extra.order_id = o.id), 0) AS extra_total,
            d.doc_no, d.vat_rate, d.taxable_amount, d.exempt_amount, d.vat_amount, d.rounding_amount,
            COALESCE(t.name, sp.store_name) AS store_name, sp.tax_id, sp.receipt_language_mode,
            sp.contact_email AS store_contact_email,
            c.email AS customer_email, c.name AS customer_name,
            -- LINE id อยู่ที่ bms_customer_identities ไม่ใช่คอลัมน์บน bms_customers
            -- (7.74 แยก identity ต่อช่องทางออกมา — ลูกค้าคนเดียวมีได้หลายช่องทาง)
            -- เลือกอันล่าสุดเพราะลูกค้าอาจเคยผูก LINE หลายบัญชี
            (SELECT ci.external_ref FROM bms_customer_identities ci
              WHERE ci.tenant_id = o.tenant_id AND ci.customer_id = o.customer_id
                AND ci.channel = 'line'
              ORDER BY ci.updated_at DESC NULLS LAST, ci.created_at DESC
              LIMIT 1) AS customer_line_id
       FROM bms_orders o
       LEFT JOIN bms_tax_documents d
         ON d.tenant_id = o.tenant_id AND d.order_id = o.id
        AND d.doc_type = 'ABBREVIATED' AND d.cancelled_at IS NULL
       LEFT JOIN bms_store_profile sp ON sp.tenant_id = o.tenant_id
       LEFT JOIN bms_tenants t ON t.id = o.tenant_id
       LEFT JOIN bms_customers c ON c.tenant_id = o.tenant_id AND c.id = o.customer_id
      WHERE o.tenant_id = $1 AND o.id = $2`,
    [tenantId, orderId]
  );
  const r = head.rows[0];
  if (!r) return null;

  const items = await query<any>(
    `SELECT product_name, size,
            -- A weighed line has one rounded price per gram; only line_amount is what was charged.
            CASE WHEN pricing_snapshot ? 'weightedKg' THEN line_amount
                 ELSE receipt_unit_price * COALESCE(pack_qty, qty) END AS receipt_amount,
            qty, pack_qty
       FROM bms_order_items WHERE tenant_id = $1 AND order_id = $2 ORDER BY id`,
    [tenantId, orderId]
  );
  const extraLines = await query<any>(
    `SELECT label,qty,qty * unit_amount AS line_amount FROM bms_order_extra_lines
      WHERE tenant_id=$1 AND order_id=$2 ORDER BY id`, [tenantId, orderId]
  );
  const openItems = await query<any>(
    `SELECT label,qty,line_amount FROM bms_order_open_items
      WHERE tenant_id=$1 AND order_id=$2 ORDER BY id`, [tenantId, orderId]
  );

  const receiptGross = items.rows.reduce((sum: number, item: any) =>
    sum + Number(item.receipt_amount), 0);
  const productTotalBeforeOrderDiscount = Number(r.total_amount)
    + Number(r.discount_amount ?? 0)
    - Number(r.extra_total ?? 0)
    - openItems.rows.reduce((sum: number, item: any) => sum + Number(item.line_amount), 0);
  const pricingDiscount = Math.round(
    Math.max(0, receiptGross - productTotalBeforeOrderDiscount) * 100
  ) / 100;

  return {
    orderId: r.id,
    refusal: receiptRefusal(r.status, Boolean(r.voided_at)),
    taxRequestUrl: r.doc_no && r.status === "COMPLETED" && !r.voided_at && !r.has_return ? taxRequestUrl(tenantId, orderId) : null,
    docNo: r.doc_no ?? null,
    soldAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
    total: Number(r.total_amount) + Number(r.shipping_fee ?? 0),
    storeName: r.store_name ?? null,
    storeContactEmail: r.store_contact_email ?? null,
    taxId: r.tax_id ?? null,
    // ตัวเลขภาษีมาจากเอกสารที่ออกไปแล้วเท่านั้น — ไม่มีเอกสาร = ไม่พิมพ์บล็อก VAT
    vat: r.doc_no
      ? {
          rate: Number(r.vat_rate ?? 0),
          taxable: Number(r.taxable_amount ?? 0),
          exempt: Number(r.exempt_amount ?? 0),
          vat: Number(r.vat_amount ?? 0),
          rounding: Number(r.rounding_amount ?? 0),
        }
      : null,
    discountTotal: Math.round((Number(r.discount_amount ?? 0) + pricingDiscount) * 100) / 100,
    lines: [...items.rows.map((i: any) => ({
      name: i.product_name,
      size: i.size && i.size !== "-" ? i.size : null,
      qty: Number(i.pack_qty ?? i.qty),
      amount: Number(i.receipt_amount),
    })), ...[...extraLines.rows, ...openItems.rows].map((i: any) => ({
      name: i.label, size: null, qty: Number(i.qty), amount: Number(i.line_amount),
    }))],
    customerEmail: r.customer_email ?? null,
    customerLineId: r.customer_line_id ?? null,
    customerName: r.customer_name ?? null,
    languageMode: isReceiptLanguageMode(r.receipt_language_mode) ? r.receipt_language_mode : "th",
  };
}

const money = (n: number, mode: ReceiptLanguageMode) => n.toLocaleString(receiptLocale(mode), {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** ข้อความล้วน — ใช้กับ LINE และเป็น text ทางเลือกของอีเมล */
function receiptText(data: ReceiptData): string {
  const lines: string[] = [];
  const label = (thai: string, english: string) => receiptLabel(data.languageMode, thai, english);
  if (data.storeName) lines.push(data.storeName);
  if (data.taxId) lines.push(`${label("เลขประจำตัวผู้เสียภาษี", "Tax ID")} ${data.taxId}`);
  lines.push(data.docNo
    ? `${receiptDocumentTitle(data.languageMode, "sale", true)} ${data.docNo}`
    : `${receiptDocumentTitle(data.languageMode, "sale")} ${data.orderId.slice(0, 8)}`);
  lines.push(new Date(data.soldAt).toLocaleString(receiptLocale(data.languageMode)));
  lines.push("");
  for (const line of data.lines) {
    lines.push(`${line.qty}x ${line.name}${line.size ? ` (${line.size})` : ""}  ฿${money(line.amount, data.languageMode)}`);
  }
  if (data.discountTotal > 0) lines.push(`${label("ส่วนลด", "Discount")} -฿${money(data.discountTotal, data.languageMode)}`);
  lines.push("");
  lines.push(`${label("รวม", "Total")} ฿${money(data.total, data.languageMode)}`);
  if (data.vat) {
    lines.push(`  ${label("มูลค่าสินค้าที่เสีย VAT", "Net before VAT")} ฿${money(data.vat.taxable - data.vat.vat, data.languageMode)}`);
    if (data.vat.exempt > 0) lines.push(`  ${label("สินค้ายกเว้น VAT", "VAT-exempt goods")} ฿${money(data.vat.exempt, data.languageMode)}`);
    lines.push(`  VAT ${data.vat.rate}% ฿${money(data.vat.vat, data.languageMode)}`);
    if (data.vat.rounding !== 0) lines.push(`  ${label("ปัดเศษเงินสด", "Cash rounding")} ฿${money(data.vat.rounding, data.languageMode)}`);
  }
  if (data.taxRequestUrl) lines.push("", label("ขอใบกำกับภาษีเต็มรูป", "Request full tax invoice"), data.taxRequestUrl);
  return lines.join("\n");
}

function receiptHtml(data: ReceiptData): string {
  const label = (thai: string, english: string) => receiptLabel(data.languageMode, thai, english);
  const rows = data.lines
    .map((l) => `<tr><td>${l.qty}x ${escapeHtml(l.name)}${l.size ? ` <small>(${escapeHtml(l.size)})</small>` : ""}</td>`
      + `<td align="right">฿${money(l.amount, data.languageMode)}</td></tr>`)
    .join("");
  const vatBlock = data.vat
    ? `<tr><td colspan="2"><hr></td></tr>`
      + `<tr><td>${label("มูลค่าสินค้าที่เสีย VAT", "Net before VAT")}</td><td align="right">฿${money(data.vat.taxable - data.vat.vat, data.languageMode)}</td></tr>`
      + (data.vat.exempt > 0 ? `<tr><td>${label("สินค้ายกเว้น VAT", "VAT-exempt goods")}</td><td align="right">฿${money(data.vat.exempt, data.languageMode)}</td></tr>` : "")
      + `<tr><td>VAT ${data.vat.rate}%</td><td align="right">฿${money(data.vat.vat, data.languageMode)}</td></tr>`
      + (data.vat.rounding !== 0 ? `<tr><td>${label("ปัดเศษเงินสด", "Cash rounding")}</td><td align="right">฿${money(data.vat.rounding, data.languageMode)}</td></tr>` : "")
    : "";

  return `<div style="font-family:system-ui,-apple-system,'Segoe UI',sans-serif;max-width:420px">
    ${data.storeName ? `<h2 style="margin:0 0 4px">${escapeHtml(data.storeName)}</h2>` : ""}
    ${data.taxId ? `<div style="font-size:12px;color:#666">${label("เลขประจำตัวผู้เสียภาษี", "Tax ID")} ${escapeHtml(data.taxId)}</div>` : ""}
    <div style="font-size:13px;margin:8px 0">
      ${data.docNo ? `${receiptDocumentTitle(data.languageMode, "sale", true)} <strong>${escapeHtml(data.docNo)}</strong>` : `${receiptDocumentTitle(data.languageMode, "sale")} ${data.orderId.slice(0, 8)}`}<br>
      ${new Date(data.soldAt).toLocaleString(receiptLocale(data.languageMode))}
    </div>
    <table style="width:100%;font-size:13px;border-collapse:collapse">
      ${rows}
      ${data.discountTotal > 0 ? `<tr><td>${label("ส่วนลด", "Discount")}</td><td align="right">-฿${money(data.discountTotal, data.languageMode)}</td></tr>` : ""}
      <tr><td colspan="2"><hr></td></tr>
      <tr><td><strong>${label("รวม", "Total")}</strong></td><td align="right"><strong>฿${money(data.total, data.languageMode)}</strong></td></tr>
      ${vatBlock}
    </table>
    ${data.taxRequestUrl ? `<p><a href="${escapeHtml(data.taxRequestUrl)}">${label("ขอใบกำกับภาษีเต็มรูป (หรือสแกน QR ในไฟล์แนบ)", "Request full tax invoice (or scan the attached QR)")}</a></p>` : ""}
  </div>`;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch] as string
  ));
}

/**
 * ส่งสำเนาใบเสร็จ
 *
 * `to` ที่ส่งมาชนะข้อมูลของลูกค้าในระบบ (พนักงานถามอีเมลปากเปล่าหน้าเคาน์เตอร์เป็น
 * เรื่องปกติ และบิลอาจไม่ผูกลูกค้าเลย) · ไม่บันทึกอีเมลนั้นกลับเข้าโปรไฟล์ลูกค้า
 * โดยอัตโนมัติ — การพิมพ์อีเมลเพื่อรับใบเสร็จใบเดียวไม่ใช่การยินยอมให้เก็บข้อมูล
 */
export async function sendReceipt(input: {
  tenantId: string;
  orderId: string;
  channel: ReceiptDeliveryChannel;
  to?: string | null;
}, delivery = { email: sendEmail, line: deliverToChannel }): Promise<ReceiptDeliveryResult> {
  const data = await loadReceipt(input.tenantId, input.orderId);
  if (!data) return { status: "NOT_FOUND" };
  if (data.refusal) return { status: "NOT_SENDABLE", reason: data.refusal };

  const explicit = (input.to ?? "").trim();

  if (input.channel === "email") {
    const to = explicit || data.customerEmail || "";
    if (!to) return { status: "NO_RECIPIENT", reason: "บิลนี้ไม่มีอีเมลลูกค้า — พิมพ์อีเมลที่จะส่งไป" };
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
      return { status: "NO_RECIPIENT", reason: "รูปแบบอีเมลไม่ถูกต้อง" };
    }
    try {
      await delivery.email(
        {
          to,
          subject: data.docNo
            ? `${receiptLabel(data.languageMode, "ใบเสร็จ", "Receipt")} ${data.docNo}${data.storeName ? ` - ${data.storeName}` : ""}`
            : `${receiptLabel(data.languageMode, "ใบเสร็จการซื้อ", "Purchase receipt")}${data.storeName ? ` - ${data.storeName}` : ""}`,
          html: receiptHtml(data),
          text: receiptText(data),
          attachments: data.taxRequestUrl ? [{ filename: "tax-invoice-request-qr.png", mimeType: "image/png",
            content: await QRCode.toBuffer(data.taxRequestUrl, { errorCorrectionLevel: "M", margin: 4, width: 400 }) }] : undefined,
          // ลูกค้ากดตอบใบเสร็จแล้วต้องถึงร้าน ไม่ใช่ถึงอีเมลส่งของแพลตฟอร์ม
          replyTo: data.storeContactEmail,
        },
        { tenantId: input.tenantId, category: "order" }
      );
      return { status: "SENT", channel: "email", to };
    } catch (e: any) {
      // การขายจบไปแล้ว การส่งสำเนาล้มต้องไม่ทำให้จอขายพัง
      return { status: "FAILED", reason: String(e?.message ?? e) };
    }
  }

  const to = explicit || data.customerLineId || "";
  if (!to) return { status: "NO_RECIPIENT", reason: "ลูกค้ารายนี้ยังไม่ได้ผูก LINE กับร้าน" };
  const ok = await delivery.line(input.tenantId, "line", to, receiptText(data));
  return ok
    ? { status: "SENT", channel: "line", to }
    : { status: "FAILED", reason: "ส่ง LINE ไม่สำเร็จ — ตรวจการเชื่อมต่อ LINE ของร้าน" };
}
