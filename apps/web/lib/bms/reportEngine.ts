import { meteredUsage } from "./aiMetering";
// =============================================================
// BMS AI Report & Document Generation — MVP core
// -------------------------------------------------------------
// generateReport() is the one place that: validates input, calls the
// existing read-only business services (reports.ts/products.ts), optionally
// selects facts for a server-composed summary,
// builds the file via documentGenerator.ts, persists it through the same
// files/STORAGE_DIR mechanism as uploads, and logs an audit row. Both the
// AI tool (tools/catalog.ts's generate_report) and the GraphQL mutation
// (bmsGenerateReport) call this one function — REST/tool-calling/GraphQL
// can never drift apart on what a "generated report" means.
// =============================================================

import { query } from "@/lib/db";
import { audit } from "./audit";
import { persistBuffer } from "@/lib/storage";
import {
  getInventorySummary,
  getManagementReport,
  getProfitSummary,
  getSalesSummary,
  getTopSellingProducts,
} from "./reports";
import { listLowStock } from "./products";
import { getSalesTaxReport } from "./taxReports";
import { getInputVatReport } from "./expenseDocuments";
import { getStockLedger } from "./stockLedger";
import { assertTaxPeriod, formatTaxDate } from "./taxReportMath";
import { taxClockOf } from "./taxDocumentNumber";
import { getLocation, listLocationsForUser, userHasLocationScope } from "./locations";
import { loadPermissions, requireAllBusinessModules, requireBusinessModules, requirePermission } from "./permissions";
import { BUSINESS_MODULE_REPORT_ALL_REQUIREMENTS, BUSINESS_MODULE_REPORT_REQUIREMENTS, businessModuleReportAllowed } from "./businessModuleCatalog";
import { getBusinessModuleAccess } from "./businessModules";
import { resolveAiCredentials } from "./ai";
import { finalizeAiUsageEvent, recordAiProviderAttempt } from "./aiUsage";
import { callAnthropicCompatibleMessages } from "./aiProvider";
import { composeSelectedReportFacts, reportSummaryCandidates } from "./reportSummaryFacts";
import {
  buildSalesReportDoc,
  buildInventoryReportDoc,
  buildProfitReportDoc,
  buildProductsReportDoc,
  buildPaymentsReportDoc,
  buildPurchasesReportDoc,
  buildCustomersReportDoc,
  buildOperationsReportDoc,
  buildSpecializedReportDoc,
  buildSalesTaxReportDoc,
  buildInputVatReportDoc,
  buildStockLedgerReportDoc,
  buildBoardGameAnalyticsReportDoc,
  buildXlsx,
  buildCsv,
  buildPdf,
  type ReportDoc,
} from "./documentGenerator";

export const REPORT_TYPES = [
  "SALES",
  "INVENTORY",
  "PROFIT",
  "PRODUCTS",
  "PAYMENTS",
  "PURCHASES",
  "CUSTOMERS",
  "OPERATIONS",
  "SPECIALIZED",
  // รายงานภาษีขายรายสถานประกอบการ ประกอบ ภ.พ.30 (ดู taxReports.ts)
  "VAT_SALES",
  // รายงานภาษีซื้อจากหลักฐานรายจ่าย ตามเดือนที่เลือกใช้สิทธิ์
  "VAT_PURCHASE",
  // รายงานสินค้าและวัตถุดิบรายสถานประกอบการ (ดู stockLedger.ts)
  "STOCK_LEDGER",
  "BOARD_GAME_ANALYTICS",
] as const;

/** Statutory sheets need a dedicated PDF layout for preamble, grouped headings and totals. */
const STATUTORY_XLSX_CSV_REPORT_TYPES: ReadonlySet<string> = new Set(["VAT_SALES", "VAT_PURCHASE", "STOCK_LEDGER"]);

/** เดือนปัจจุบันตามเวลาไทย — ค่าปริยายของรายงานภาษีที่ต้องมีช่วงวันที่เสมอ */
function currentTaxMonth(): { from: string; to: string } {
  const now = taxClockOf(new Date());
  const last = new Date(Date.UTC(now.year, now.month, 0)).getUTCDate();
  const mm = String(now.month).padStart(2, "0");
  return { from: `${now.year}-${mm}-01`, to: `${now.year}-${mm}-${String(last).padStart(2, "0")}` };
}
export type ReportType = (typeof REPORT_TYPES)[number];

export const REPORT_FORMATS = ["XLSX", "CSV", "PDF"] as const;
export type ReportFormat = (typeof REPORT_FORMATS)[number];

export type GenerateReportInput = {
  reportType: string;
  dateFrom?: string | null;
  dateTo?: string | null;
  locationId?: string | null;
  areaId?: string | null;
  format: string;
  includeSummary?: boolean;
};

export type GenerateReportResult = {
  fileId: number;
  fileUrl: string;
  reportType: ReportType;
  format: ReportFormat;
  summary: string | null;
};

function assertReportType(v: string): ReportType {
  if (!(REPORT_TYPES as readonly string[]).includes(v)) {
    throw new Error(`reportType ต้องเป็นหนึ่งใน: ${REPORT_TYPES.join(", ")}`);
  }
  return v as ReportType;
}

function assertFormat(v: string): ReportFormat {
  if (!(REPORT_FORMATS as readonly string[]).includes(v)) {
    throw new Error(`format ต้องเป็นหนึ่งใน: ${REPORT_FORMATS.join(", ")}`);
  }
  return v as ReportFormat;
}

async function collectReportDoc(
  tenantId: string,
  reportType: ReportType,
  dateFrom: string | null,
  dateTo: string | null,
  locationId: string | null,
  allowedLocationIds: string[] | null,
  actorId: string | null,
  includeCosts: boolean,
  areaId: string | null = null,
): Promise<ReportDoc> {
  switch (reportType) {
    case "SALES": {
      const [summary, topProducts] = await Promise.all([
        getSalesSummary(tenantId, dateFrom, dateTo, locationId),
        getTopSellingProducts(tenantId, dateFrom, dateTo, 20, locationId),
      ]);
      return buildSalesReportDoc({ summary, topProducts });
    }
    case "INVENTORY": {
      const [summary, lowStock] = await Promise.all([getInventorySummary(tenantId, locationId), listLowStock(tenantId, locationId)]);
      return buildInventoryReportDoc({ summary, lowStock });
    }
    case "PROFIT": {
      const summary = await getProfitSummary(tenantId, dateFrom, dateTo, locationId);
      return buildProfitReportDoc({ summary });
    }
    case "PRODUCTS":
      return buildProductsReportDoc(await getManagementReport(tenantId, dateFrom, dateTo, locationId));
    case "PAYMENTS":
      return buildPaymentsReportDoc(await getManagementReport(tenantId, dateFrom, dateTo, locationId));
    case "PURCHASES":
      return buildPurchasesReportDoc(await getManagementReport(tenantId, dateFrom, dateTo, locationId));
    case "CUSTOMERS":
      return buildCustomersReportDoc(await getManagementReport(tenantId, dateFrom, dateTo, locationId));
    case "OPERATIONS":
      return buildOperationsReportDoc(await getManagementReport(tenantId, dateFrom, dateTo, locationId));
    case "SPECIALIZED":
      return buildSpecializedReportDoc(await getManagementReport(tenantId, dateFrom, dateTo, locationId));
    case "VAT_SALES": {
      const month = currentTaxMonth();
      const report = await getSalesTaxReport(tenantId, {
        from: dateFrom ?? month.from,
        to: dateTo ?? month.to,
        locationId,
        allowedLocationIds,
      });
      return buildSalesTaxReportDoc(report, (iso) => formatTaxDate(iso, report.seller.calendarEra), { includeSellerEstablishment: !locationId });
    }
    case "VAT_PURCHASE": {
      const month = currentTaxMonth();
      const report = await getInputVatReport(tenantId, {
        from: dateFrom ?? month.from,
        to: dateTo ?? month.to,
        locationId,
        allowedLocationIds,
      });
      return buildInputVatReportDoc(report, (iso) => formatTaxDate(iso, "BE"), { includeBuyerEstablishment: !locationId });
    }
    case "STOCK_LEDGER": {
      const month = currentTaxMonth();
      const report = await getStockLedger(tenantId, {
        from: dateFrom ?? month.from,
        to: dateTo ?? month.to,
        locationId,
        allowedLocationIds,
      });
      return buildStockLedgerReportDoc(report, (iso) => formatTaxDate(iso, "BE"));
    }
    case "BOARD_GAME_ANALYTICS": {
      if (!actorId || !dateFrom || !dateTo) throw new Error("รายงานบอร์ดเกมต้องระบุผู้ใช้และช่วงวันที่");
      const { getBoardGameAnalytics } = await import("./boardGameAnalytics");
      return buildBoardGameAnalyticsReportDoc(await getBoardGameAnalytics(
        tenantId, actorId, { from: dateFrom, to: dateTo, locationId, areaId, granularity: "TABLE" }, undefined, { includeCosts },
      ));
    }
  }
}

/**
 * AI เลือกเฉพาะ fact ที่ backend ประกอบแล้ว; service เป็นผู้เขียน summary ที่บันทึกจริง
 * ไม่มี AI credentials/quota → คืน null (ไม่ fabricate ประโยคสรุปทั่วไปแทน ต่างจาก Follow-up module
 * ที่มี fallback template ได้ เพราะ "สรุปตัวเลข" ไม่มี template ที่ปลอดภัยจะเดาแทน)
 */
async function draftSummary(tenantId: string, doc: ReportDoc): Promise<string | null> {
  const candidates = reportSummaryCandidates(doc);
  if (candidates.length === 0) return null;
  const creds = await resolveAiCredentials(tenantId, { surface: "system", feature: "report_summary" });
  if (!creds) return null;
  try {
    if (creds.usageEventId) await recordAiProviderAttempt(creds.usageEventId, { provider: creds.provider, model: creds.model, maxOutputTokens: 180 });
    const factsText = [doc.title, doc.subtitle,
      ...doc.meta.filter((m) => m.label === "Branch scope").map((m) => `${m.label}: ${m.value}`),
      ...candidates.map((m, index) => `${index}: ${m.label}: ${m.value}`),
    ].join("\n");
    const resp = await callAnthropicCompatibleMessages(creds, {
      model: creds.model,
      max_tokens: 180,
      system:
        "Select one to three numbered facts most useful to review from this report. " +
        "Reply with only JSON of the form {\"indices\":[0]}. Do not write a summary or calculate anything.",
      messages: [{ role: "user", content: factsText }],
    });
    if (!resp.ok) throw new Error(`${creds.provider} API ${resp.status}`);
    const json = (await resp.json()) as { content?: Array<{ text?: string }>; usage?: { input_tokens?: number; output_tokens?: number } };
    const raw = json.content?.[0]?.text;
    const summary = composeSelectedReportFacts(doc, raw);
    if (creds.usageEventId) {
      await finalizeAiUsageEvent(creds.usageEventId, {
        status: summary ? "completed" : "failed",
        ...meteredUsage(json.usage),
      });
    }
    return summary;
  } catch (err) {
    if (creds.usageEventId) {
      await finalizeAiUsageEvent(creds.usageEventId, {
        status: "failed",
        errorMessage: err instanceof Error ? err.message : "report summary generation failed",
      });
    }
    console.error("[BMS] report summary generation failed:", err);
    return null;
  }
}

const FORMAT_MIME: Record<ReportFormat, string> = {
  XLSX: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  CSV: "text/csv; charset=utf-8",
  PDF: "application/pdf",
};
const FORMAT_EXT: Record<ReportFormat, string> = { XLSX: "xlsx", CSV: "csv", PDF: "pdf" };
const LOCATION_SENSITIVE_REPORT_TYPES: ReadonlySet<string> = new Set(["VAT_SALES", "VAT_PURCHASE", "STOCK_LEDGER", "BOARD_GAME_ANALYTICS"]);

function actorUserId(ctx: any): string | null {
  return ctx?.admin?.id == null ? null : String(ctx.admin.id);
}

/** null = ผู้ใช้นี้ไม่ได้ถูกจำกัดสาขา (หรือเป็นงานระบบที่ไม่มีตัวตนผู้ใช้) */
async function allowedReportLocationIds(tenantId: string, ctx: any): Promise<string[] | null> {
  const userId = actorUserId(ctx);
  if (!userId || !(await userHasLocationScope(tenantId, userId))) return null;
  return (await listLocationsForUser(tenantId, userId)).map((location) => location.id);
}

/** Interactive print has the same source and branch permissions as saved tax exports. */
export async function getTaxPrintReport(tenantId: string, ctx: any, input: {
  reportType: string; from: string; to: string; locationId?: string | null;
}): Promise<ReportDoc> {
  await requirePermission(ctx, "report.view");
  if (input.reportType !== "VAT_SALES" && input.reportType !== "VAT_PURCHASE") throw new Error("ชนิดรายงานภาษีไม่ถูกต้อง");
  await requirePermission(ctx, input.reportType === "VAT_SALES" ? "tax.document.view" : "expense.view");
  const allowedLocationIds = await allowedReportLocationIds(tenantId, ctx);
  if (allowedLocationIds?.length === 0) throw new Error("บัญชีนี้ไม่มีสาขาที่อนุญาตให้ดูรายงาน");
  if (input.locationId && allowedLocationIds && !allowedLocationIds.includes(input.locationId)) throw new Error("ไม่มีสิทธิ์ดูสถานประกอบการนี้");
  const filter = { from: input.from, to: input.to, locationId: input.locationId, allowedLocationIds };
  if (input.reportType === "VAT_SALES") {
    const report = await getSalesTaxReport(tenantId, filter);
    return buildSalesTaxReportDoc(report, iso => formatTaxDate(iso, report.seller.calendarEra), { includeSellerEstablishment: !input.locationId });
  }
  return buildInputVatReportDoc(await getInputVatReport(tenantId, filter), iso => formatTaxDate(iso, "BE"), { includeBuyerEstablishment: !input.locationId });
}

async function reportPermissionFlags(ctx: any): Promise<{ salesTax: boolean; purchaseTax: boolean; boardCosts: boolean }> {
  // งานระบบภายในที่ไม่มี admin context ใช้ service ได้ตามเดิม; ทุก HTTP/GraphQL/tool entry
  // point ส่ง ctx มาและต้องผ่านสิทธิ์จริง
  if (!ctx) return { salesTax: true, purchaseTax: true, boardCosts: true };
  const permissions = await loadPermissions(ctx);
  return {
    salesTax: permissions.has("tax.document.view"),
    purchaseTax: permissions.has("expense.view"),
    boardCosts: permissions.has("product.view") && permissions.has("tax.document.view"),
  };
}

// Every generated file may contain shop-wide facts. A restricted actor may read only a report
// whose persisted branch scope is explicit and wholly inside their current allowed locations.
// Historical all-branch reports with no scope fail closed, including direct file-id downloads.
const GENERATED_REPORT_SCOPE_SQL = `(
  $3::text[] IS NULL
  OR (
    (params->>'locationId' IS NOT NULL OR jsonb_typeof(params->'locationIds') = 'array')
    AND (params->>'locationId' IS NULL OR params->>'locationId' = ANY($3::text[]))
    AND (
      params->'locationIds' IS NULL OR jsonb_typeof(params->'locationIds') = 'null'
      OR (
        jsonb_typeof(params->'locationIds') = 'array'
        AND jsonb_array_length(CASE WHEN jsonb_typeof(params->'locationIds') = 'array'
          THEN params->'locationIds' ELSE '[]'::jsonb END) > 0
        AND NOT EXISTS (
          SELECT 1 FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(params->'locationIds') = 'array'
            THEN params->'locationIds' ELSE '[]'::jsonb END) AS scoped(location_id)
           WHERE NOT (scoped.location_id = ANY($3::text[]))
        )
      )
    )
  )
)`;
const GENERATED_REPORT_PERMISSION_SQL = `(
  (report_type <> 'VAT_SALES' OR $4::boolean)
  AND (report_type <> 'VAT_PURCHASE' OR $5::boolean)
  AND (
    report_type <> 'BOARD_GAME_ANALYTICS'
    OR NOT COALESCE((params->>'includeCosts')::boolean, false)
    OR $6::boolean
  )
)`;

export async function generateReport(
  tenantId: string,
  ctx: any,
  input: GenerateReportInput
): Promise<GenerateReportResult> {
  await requirePermission(ctx, "report.view");
  const reportType = assertReportType(input.reportType);
  const allRequiredModules = BUSINESS_MODULE_REPORT_ALL_REQUIREMENTS[reportType];
  if (allRequiredModules) await requireAllBusinessModules(ctx, allRequiredModules, "report.view");
  else {
    const requiredModules = BUSINESS_MODULE_REPORT_REQUIREMENTS[reportType] ?? [];
    if (requiredModules.length) await requireBusinessModules(ctx, requiredModules, "report.view");
  }
  const format = assertFormat(input.format);
  if (format === "PDF" && STATUTORY_XLSX_CSV_REPORT_TYPES.has(reportType)) {
    throw new Error("รายงานภาษีและบัญชีสต็อกนี้ออกได้เฉพาะ XLSX หรือ CSV (PDF ยังไม่มีรูปแบบตารางครบ)");
  }
  let dateFrom = input.dateFrom || null;
  let dateTo = input.dateTo || null;
  if (reportType === "VAT_SALES" || reportType === "VAT_PURCHASE") {
    if (Boolean(dateFrom) !== Boolean(dateTo)) throw new Error("รายงานภาษีต้องระบุวันเริ่มและวันสิ้นสุดให้ครบ");
    const requested = dateFrom && dateTo ? assertTaxPeriod(dateFrom, dateTo) : currentTaxMonth();
    const { from, to } = requested;
    if (from.slice(0, 7) !== to.slice(0, 7)) throw new Error("รายงานภาษีออกได้ครั้งละหนึ่งเดือนภาษี");
    const month = from.slice(0, 7);
    const [year, monthNumber] = month.split("-").map(Number);
    dateFrom = `${month}-01`;
    dateTo = `${month}-${String(new Date(Date.UTC(year, monthNumber, 0)).getUTCDate()).padStart(2, "0")}`;
  }
  let locationId = input.locationId || null;
  // สรุปด้วย AI ไม่มีประโยชน์กับรายงานภาษี และส่งตัวเลขภาษีของร้านออกไปหา provider เปล่า ๆ
  const includeSummary = reportType === "BOARD_GAME_ANALYTICS"
    ? false
    : STATUTORY_XLSX_CSV_REPORT_TYPES.has(reportType) ? false : input.includeSummary ?? true;
  if (reportType === "BOARD_GAME_ANALYTICS" && format !== "XLSX") {
    throw new Error("รายงานกำไรและการใช้โต๊ะบอร์ดเกมออกได้เฉพาะ XLSX");
  }
  if (reportType === "VAT_SALES") await requirePermission(ctx, "tax.document.view");
  if (reportType === "VAT_PURCHASE") await requirePermission(ctx, "expense.view");

  const allowedLocationIds = await allowedReportLocationIds(tenantId, ctx);
  if (allowedLocationIds?.length === 0) throw new Error("บัญชีนี้ไม่มีสาขาที่อนุญาตให้สร้างรายงาน");
  if (locationId && allowedLocationIds && !allowedLocationIds.includes(locationId)) {
    throw new Error("ไม่มีสิทธิ์สร้างรายงานของสาขานี้");
  }
  // Single-location report types filter by one branch only; a branch-restricted user without a
  // branch would otherwise read the whole shop (recheck 2026-12-07, K9a).
  if (!locationId && allowedLocationIds && !LOCATION_SENSITIVE_REPORT_TYPES.has(reportType)) {
    if (allowedLocationIds.length !== 1) throw new Error("บัญชีนี้ดูได้เฉพาะบางสาขา — เลือกสาขาก่อนสร้างรายงาน");
    locationId = allowedLocationIds[0];
  }
  const location = locationId ? await getLocation(tenantId, locationId) : null;
  if (locationId && !location) throw new Error("ไม่พบสาขานี้ หรือสาขาไม่ได้อยู่ในร้านปัจจุบัน");
  const permissions = ctx ? await loadPermissions(ctx) : new Set<string>();
  const includeCosts = permissions.has("product.view") && permissions.has("tax.document.view");
  const doc = await collectReportDoc(
    tenantId,
    reportType,
    dateFrom,
    dateTo,
    locationId,
    LOCATION_SENSITIVE_REPORT_TYPES.has(reportType) ? allowedLocationIds : null,
    actorUserId(ctx),
    includeCosts,
    reportType === "BOARD_GAME_ANALYTICS" ? input.areaId ?? null : null,
  );
  doc.meta.unshift({
    label: "Branch scope",
    value: location
      ? `${location.code} — ${location.name}`
      : allowedLocationIds && LOCATION_SENSITIVE_REPORT_TYPES.has(reportType)
        ? `Assigned branches (${allowedLocationIds.length})`
        : "All branches",
  });
  const summary = includeSummary ? await draftSummary(tenantId, doc) : null;

  let buf: Buffer;
  if (format === "XLSX") buf = buildXlsx(doc);
  else if (format === "CSV") buf = buildCsv(doc);
  else buf = await buildPdf(doc, summary);

  const filename = `${reportType.toLowerCase()}-report-${Date.now()}.${FORMAT_EXT[format]}`;
  // รายงานเป็นของร้านที่สั่งสร้าง — ผูก tenant ไว้เพื่อให้ /api/files ปฏิเสธร้านอื่น (9.27)
  const file = await persistBuffer(buf, filename, FORMAT_MIME[format], "private", tenantId);

  await query(
    `INSERT INTO bms_generated_reports (tenant_id, report_type, format, params, file_id, summary, generated_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      tenantId,
      reportType,
      format,
      JSON.stringify({
        dateFrom,
        dateTo,
        locationId,
        includeSummary,
        includeCosts: reportType === "BOARD_GAME_ANALYTICS" ? includeCosts : undefined,
        areaId: reportType === "BOARD_GAME_ANALYTICS" ? input.areaId ?? null : undefined,
        locationIds: LOCATION_SENSITIVE_REPORT_TYPES.has(reportType)
          ? locationId ? [locationId] : allowedLocationIds
          : undefined,
      }),
      file.id,
      summary,
      ctx?.admin?.email || ctx?.admin?.id || "system",
    ]
  );
  await audit(ctx, "report.generate", String(file.id), { reportType, format, dateFrom, dateTo, locationId });

  return {
    fileId: file.id,
    fileUrl: `/api/bms/reports/download/${file.id}`,
    reportType,
    format,
    summary,
  };
}

export async function listGeneratedReports(tenantId: string, limit = 50, ctx?: any) {
  const [allowedLocationIds, permissionFlags] = await Promise.all([
    allowedReportLocationIds(tenantId, ctx),
    reportPermissionFlags(ctx),
  ]);
  const res = await query(
    `SELECT id, report_type, format, params, file_id, summary, generated_by, created_at
       FROM bms_generated_reports WHERE tenant_id = $1
        AND ${GENERATED_REPORT_SCOPE_SQL}
        AND ${GENERATED_REPORT_PERMISSION_SQL}
      ORDER BY created_at DESC LIMIT $2`,
    [tenantId, 200, allowedLocationIds, permissionFlags.salesTax, permissionFlags.purchaseTax, permissionFlags.boardCosts]
  );
  const access = await getBusinessModuleAccess(tenantId);
  return res.rows.filter((r: any) => businessModuleReportAllowed(access.enforced, access.modules, r.report_type))
    .slice(0, Math.min(Math.max(limit, 1), 200)).map((r: any) => ({
    id: r.id,
    reportType: r.report_type,
    format: r.format,
    params: r.params,
    fileId: r.file_id,
    fileUrl: r.file_id != null ? `/api/bms/reports/download/${r.file_id}` : null,
    summary: r.summary,
    generatedBy: r.generated_by,
    createdAt: new Date(r.created_at).toISOString(),
  }));
}

/** ใช้โดย download route เพื่อยืนยันว่า fileId นี้เป็นของ tenant นี้จริง ก่อนจะเสิร์ฟไฟล์ */
export async function findGeneratedReportByFileId(tenantId: string, fileId: number, ctx?: any) {
  const [allowedLocationIds, permissionFlags] = await Promise.all([
    allowedReportLocationIds(tenantId, ctx),
    reportPermissionFlags(ctx),
  ]);
  const res = await query(
    `SELECT id, tenant_id, file_id, report_type FROM bms_generated_reports
      WHERE tenant_id = $1 AND file_id = $2
        AND ${GENERATED_REPORT_SCOPE_SQL}
        AND ${GENERATED_REPORT_PERMISSION_SQL}
      LIMIT 1`,
    [tenantId, fileId, allowedLocationIds, permissionFlags.salesTax, permissionFlags.purchaseTax, permissionFlags.boardCosts]
  );
  const row = res.rows[0] ?? null;
  if (!row) return null;
  const access = await getBusinessModuleAccess(tenantId);
  return businessModuleReportAllowed(access.enforced, access.modules, row.report_type)
    ? { id: row.id, tenant_id: row.tenant_id, file_id: row.file_id } : null;
}
