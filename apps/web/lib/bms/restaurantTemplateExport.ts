import * as XLSX from "xlsx";
import type { ReportDoc } from "./documentGenerator";
import { TEMPLATE_CATEGORIES, type Bilingual, type RestaurantTemplate, type TemplateCell } from "./restaurantTemplates";

// Builds a downloadable FORM template: an Excel workbook (blank form with live formulas + a
// worked example) or a ReportDoc for the shared PDF generator. Static content only — no tenant data.

export type TemplateLanguage = "th" | "en";
type FormTemplate = Extract<RestaurantTemplate, { kind: "FORM" }>;
export const TEMPLATE_BLANK_ROWS = 20;
const PDF_BLANK_ROWS = 12;

const text = (value: Bilingual | string, lang: TemplateLanguage) => typeof value === "string" ? value : value[lang];
const cell = (value: TemplateCell, lang: TemplateLanguage): string | number => {
  if (value == null) return "";
  if (typeof value === "number") return value;
  const raw = text(value, lang).replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 500);
  return /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
};
const columnLetter = (index: number) => {
  let n = index + 1; let out = "";
  while (n > 0) { const m = (n - 1) % 26; out = String.fromCharCode(65 + m) + out; n = Math.floor((n - 1) / 26); }
  return out;
};
const categoryName = (template: RestaurantTemplate, lang: TemplateLanguage) =>
  text(TEMPLATE_CATEGORIES.find(c => c.id === template.category)!, lang);
const disclaimer = (lang: TemplateLanguage) => lang === "en"
  ? "Blank BMS form template. Not connected to shop records and not proof of what happened; check rules and limits with a responsible person."
  : "แบบฟอร์มเปล่าจาก BMS ไม่เชื่อมกับข้อมูลร้าน และไม่ใช่หลักฐานว่าเกิดขึ้นจริง ตรวจเกณฑ์และตัวเลขกับผู้รับผิดชอบก่อนใช้";

export function asFormTemplate(template: RestaurantTemplate | null): FormTemplate | null {
  return template && template.kind === "FORM" ? template : null;
}

function sheet(template: FormTemplate, lang: TemplateLanguage, rows: TemplateCell[][]) {
  const preamble: (string | number)[][] = [
    [text(template, lang)], [text(template.purpose, lang)],
    ...(template.note ? [[text(template.note, lang)]] : []),
    [disclaimer(lang)], [],
  ];
  const header = template.columns.map(column => text(column, lang));
  const firstDataRow = preamble.length + 2; // 1-based Excel row of the first data row
  const ws = XLSX.utils.aoa_to_sheet([...preamble, header, ...rows.map(row => template.columns.map((_, i) => cell(row[i] ?? null, lang)))]);
  template.columns.forEach((column, columnIndex) => {
    if (!column.formula) return;
    rows.forEach((row, rowIndex) => {
      const excelRow = firstDataRow + rowIndex;
      const cached = row[columnIndex];
      ws[`${columnLetter(columnIndex)}${excelRow}`] = typeof cached === "number"
        ? { t: "n", v: cached, f: column.formula!.replaceAll("{r}", String(excelRow)) }
        : { t: "s", v: cached == null ? "" : String(cell(cached, lang)), f: column.formula!.replaceAll("{r}", String(excelRow)) };
    });
  });
  ws["!cols"] = template.columns.map(column => ({ wch: column.width ?? Math.min(36, Math.max(12, text(column, lang).length + 4)) }));
  return ws;
}

export function buildTemplateWorkbook(template: FormTemplate, lang: TemplateLanguage): Buffer {
  const wb = XLSX.utils.book_new();
  const blank = Array.from({ length: TEMPLATE_BLANK_ROWS }, () => template.columns.map(() => null as TemplateCell));
  XLSX.utils.book_append_sheet(wb, sheet(template, lang, blank), lang === "en" ? "Form" : "แบบฟอร์ม");
  XLSX.utils.book_append_sheet(wb, sheet(template, lang, template.examples), lang === "en" ? "Example" : "ตัวอย่าง");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx", compression: true }) as Buffer;
}

export function buildTemplateReportDoc(template: FormTemplate, lang: TemplateLanguage): ReportDoc {
  const columns = template.columns.map(column => ({ key: column.key, label: text(column, lang) }));
  const toRow = (values: TemplateCell[]) => Object.fromEntries(template.columns.map((column, i) => [column.key, cell(values[i] ?? null, lang)]));
  return {
    title: text(template, lang),
    subtitle: `${categoryName(template, lang)} · ${text(template.purpose, lang)}`,
    meta: [
      ...(template.note ? [{ label: lang === "en" ? "Note" : "หมายเหตุ", value: text(template.note, lang) }] : []),
      { label: lang === "en" ? "Limits" : "ข้อจำกัด", value: disclaimer(lang) },
    ],
    sheets: [
      { name: lang === "en" ? "Example" : "ตัวอย่าง", columns, rows: template.examples.map(toRow) },
      // The shared PDF writer prints rows as text, so blank cells get write-in lines; Excel has the grid.
      { name: lang === "en" ? "Form (Excel has a printable grid)" : "แบบฟอร์ม (ไฟล์ Excel มีตารางสำหรับพิมพ์)", columns,
        rows: Array.from({ length: PDF_BLANK_ROWS }, () => Object.fromEntries(template.columns.map(column => [column.key, "________"]))), includeWhenEmpty: true },
    ],
  };
}
