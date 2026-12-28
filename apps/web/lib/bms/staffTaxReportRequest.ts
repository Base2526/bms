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

// "May" and "March" are also everyday words, so they count only beside a year or a date word.
const ENGLISH_MONTH_PATTERNS = ENGLISH_MONTHS.map((name) => {
  const names = name === "may" ? "may" : name === "september" ? "september|sept?" : `${name}|${name.slice(0, 3)}`;
  return name === "may" || name === "march"
    ? new RegExp(`\\b(?:${names})\\b\\.?,?\\s*(?:of\\s+)?(?:25|20)\\d{2}|\\b(?:in|for|of|month|from|to|until|through|and)\\s+(?:${names})\\b|[-–]\\s*(?:${names})\\b|\\b(?:${names})\\s*(?:[-–]|to\\b|and\\b)`, "i")
    : new RegExp(`\\b(?:${names})\\b`, "i");
});
const PERIOD_RANGE = /(?:\d+|สอง|สาม|สี่|ห้า|หก|หลาย)\s*เดือน\s*(?:ที่แล้ว|ที่ผ่านมา|ย้อนหลัง|ล่าสุด|ก่อน)|ถึงปัจจุบัน|จนถึงวันนี้|ไตรมาส|\b(?:since|to date|until (?:now|today)|(?:last|past) (?:\d+|two|three|six) months|quarter)\b/i;

/** Every month and year the request names. Anything other than exactly one month needs a question. */
function requestedMonth(text: string, now: Date): { year: number; month: number } | "many" | null {
  if (PERIOD_RANGE.test(text)) return "many";
  const today = taxClockOf(now);
  const relative: { year: number; month: number }[] = [];
  if (/เดือนที่แล้ว|last month/i.test(text)) {
    relative.push(today.month === 1 ? { year: today.year - 1, month: 12 } : { year: today.year, month: today.month - 1 });
  }
  if (/เดือนนี้|this month/i.test(text)) relative.push({ year: today.year, month: today.month });
  const months = new Set<number>();
  THAI_MONTHS.forEach(([name, short], index) => {
    if (text.includes(name) || text.includes(short.slice(0, -1))) months.add(index + 1);
  });
  ENGLISH_MONTH_PATTERNS.forEach((pattern, index) => { if (pattern.test(text)) months.add(index + 1); });
  for (const numeric of text.matchAll(/(?<!\d)(0?[1-9]|1[0-2])\s*[/-]\s*(?:25|20)\d{2}(?!\d)/g)) months.add(Number(numeric[1]));
  const years = new Set([...text.matchAll(/(?<!\d)(?:25|20)\d{2}(?!\d)/g)]
    .map(([year]) => Number(year) >= 2400 ? Number(year) - 543 : Number(year)));
  if (relative.length + months.size > 1 || years.size > 1) return "many";
  if (relative.length) return relative[0];
  return months.size && years.size ? { year: [...years][0], month: [...months][0] } : null;
}

/** Narrow deterministic path for statutory VAT exports. No month or format is inferred by the model. */
export function parseStaffTaxReportRequest(message: string, now = new Date(), locale: "th" | "en" = "th"): StaffTaxReportRequest {
  const text = String(message ?? "").trim();
  const taxReport = /รายงาน.{0,18}ภาษี|ภาษี(?:ขาย|ซื้อ).{0,18}รายงาน|\b(?:VAT|sales tax|purchase tax|input VAT|output VAT|tax).{0,18}report\b/i.test(text)
    || /ภาษี(?:ขาย|ซื้อ)/.test(text) && /ไฟล์|ดาวน์โหลด|ส่งออก|\b(?:Excel|XLSX|CSV|PDF)\b/i.test(text);
  if (!taxReport) return { kind: "unrelated" };
  const say = (th: string, en: string) => locale === "en" ? en : th;

  // Digits and words inside an address are never a tax period.
  const period = requestedMonth(text.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, " "), now);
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

  if (period === "many") return { kind: "clarify", reply: say("รายงานภาษีออกได้ครั้งละหนึ่งเดือนภาษี กรุณาเลือกทีละเดือน เช่น พฤศจิกายน 2569",
    "VAT reports cover one tax month per file. Please ask for one month at a time, for example November 2026.") };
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
