import { taxClockOf } from "./taxDocumentNumber";

export type StaffTaxReportRequest =
  | { kind: "unrelated" }
  | { kind: "clarify"; reply: string }
  | { kind: "generate"; reportType: "VAT_SALES" | "VAT_PURCHASE"; format: "XLSX" | "CSV";
      dateFrom: string; dateTo: string; to?: string };

const THAI_MONTHS = [
  ["มกราคม", "ม.ค."], ["กุมภาพันธ์", "ก.พ."], ["มีนาคม", "มี.ค."],
  ["เมษายน", "เม.ย."], ["พฤษภาคม", "พ.ค."], ["มิถุนายน", "มิ.ย."],
  ["กรกฎาคม", "ก.ค."], ["สิงหาคม", "ส.ค."], ["กันยายน", "ก.ย."],
  ["ตุลาคม", "ต.ค."], ["พฤศจิกายน", "พ.ย."], ["ธันวาคม", "ธ.ค."],
] as const;
const ENGLISH_MONTHS = ["january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december"];

function requestedMonth(text: string, now: Date): { year: number; month: number } | null {
  const today = taxClockOf(now);
  if (/เดือนที่แล้ว|last month/i.test(text)) {
    return today.month === 1 ? { year: today.year - 1, month: 12 } : { year: today.year, month: today.month - 1 };
  }
  if (/เดือนนี้|this month/i.test(text)) return { year: today.year, month: today.month };
  let month = THAI_MONTHS.findIndex((names) => names.some((name) => text.includes(name))) + 1;
  if (!month) month = ENGLISH_MONTHS.findIndex((name) => new RegExp(`\\b${name}(?:\\b|\\.)`, "i").test(text)) + 1;
  if (!month) {
    const numeric = /(?:^|\D)(0?[1-9]|1[0-2])\s*[/-]\s*((?:25|20)\d{2})(?=\D|$)/.exec(text);
    if (numeric) month = Number(numeric[1]);
  }
  const yearMatch = /(?:25|20)\d{2}/.exec(text);
  if (!month || !yearMatch) return null;
  let year = Number(yearMatch[0]);
  if (year >= 2400) year -= 543;
  return { year, month };
}

/** Narrow deterministic path for statutory VAT exports. No month or format is inferred by the model. */
export function parseStaffTaxReportRequest(message: string, now = new Date(), locale: "th" | "en" = "th"): StaffTaxReportRequest {
  const text = String(message ?? "").trim();
  const taxReport = /รายงาน.{0,18}ภาษี|ภาษี(?:ขาย|ซื้อ).{0,18}รายงาน|\b(?:VAT|sales tax|purchase tax|input VAT|output VAT|tax).{0,18}report\b/i.test(text)
    || /ภาษี(?:ขาย|ซื้อ)/.test(text) && /ไฟล์|ดาวน์โหลด|ส่งออก|\b(?:Excel|XLSX|CSV|PDF)\b/i.test(text);
  if (!taxReport) return { kind: "unrelated" };
  const say = (th: string, en: string) => locale === "en" ? en : th;

  const period = requestedMonth(text, now);
  const annual = /ประจำปี|ทั้งปี|รายปี|annual|yearly|ตลอดปี|\ball (?:of )?(?:20|25)\d{2}\b/i.test(text)
    || /ปี\s*(?:25|20)\d{2}/.test(text) && !period;
  if (annual) return { kind: "clarify", reply: say("รายงานภาษีออกได้ครั้งละหนึ่งเดือนภาษี หากต้องการทั้งปีต้องสร้างแยก 12 เดือน กรุณาระบุภาษีขายหรือภาษีซื้อ เดือนที่จะเริ่ม และรูปแบบ Excel หรือ CSV",
    "VAT reports cover one tax month per file. A full year requires 12 monthly files. Please choose sales or purchase VAT, a month to start with, and Excel or CSV.") };

  const sales = /ภาษีขาย|VAT[_ -]?SALES|sales tax|output VAT/i.test(text);
  const purchase = /ภาษีซื้อ|VAT[_ -]?PURCHASE|purchase tax|input VAT/i.test(text);
  if (sales === purchase) return { kind: "clarify", reply: say("ต้องการรายงานภาษีขายหรือภาษีซื้อครับ? ระบบแยกรายงานตามประเภทและเดือนภาษี",
    "Do you need the sales VAT or purchase VAT report? Each report covers one tax month.") };

  if (/\bPDF\b|พีดีเอฟ/i.test(text)) return { kind: "clarify", reply: say("รายงานภาษีขายและภาษีซื้อยังส่งออกเป็น PDF ไม่ได้ กรุณาเลือก Excel หรือ CSV",
    "Sales and purchase VAT reports cannot be exported as PDF yet. Please choose Excel or CSV.") };
  const excel = /\b(?:Excel|XLSX)\b|เอ็กเซล|เอกเซล/i.test(text);
  const csv = /\bCSV\b/i.test(text);
  if (excel === csv) return { kind: "clarify", reply: say("ต้องการไฟล์รายงานภาษีเป็น Excel หรือ CSV ครับ?",
    "Would you like the VAT report in Excel or CSV?") };

  if (!period) return { kind: "clarify", reply: say("กรุณาระบุเดือนและปีภาษีที่ต้องการ เช่น พฤศจิกายน 2569 เพื่อไม่ให้ระบบเลือกเดือนปัจจุบันแทน",
    "Please specify the tax month and year, for example November 2026, so the current month is not selected by default.") };

  // A branch name in free text is not a verified locationId. Do not broaden a
  // branch-specific request into an all-branch export while resolving the name.
  if (/สาขา|สถานประกอบการ|\bbranch\b/i.test(text) && !/ทุกสาขา|ทุกสถานประกอบการ|all branches/i.test(text)) {
    return { kind: "clarify", reply: say("ยังระบุสาขาจากข้อความนี้ให้ตรงกับสิทธิ์ของคุณไม่ได้ กรุณาเลือกสาขาในหน้ารายงานภาษีเพื่อสร้างไฟล์เฉพาะสาขา",
      "I cannot verify the branch from this message. Select it on the tax reports page to export that branch only.") };
  }

  const to = text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0];
  const emailRequested = /อีเมล|email|e-mail/i.test(text) || Boolean(to && /ส่ง|send/i.test(text));
  if (emailRequested && !to) return { kind: "clarify", reply: say("กรุณาระบุอีเมลผู้รับก่อน ระบบจะให้ตรวจและกดยืนยันอีกครั้งก่อนส่ง",
    "Please provide the recipient email address. You will review and confirm it before sending.") };
  const mm = String(period.month).padStart(2, "0");
  const last = new Date(Date.UTC(period.year, period.month, 0)).getUTCDate();
  return { kind: "generate", reportType: sales ? "VAT_SALES" : "VAT_PURCHASE", format: excel ? "XLSX" : "CSV",
    dateFrom: `${period.year}-${mm}-01`, dateTo: `${period.year}-${mm}-${String(last).padStart(2, "0")}`,
    ...(emailRequested && to ? { to } : {}) };
}
