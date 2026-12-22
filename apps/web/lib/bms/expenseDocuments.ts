import crypto from "crypto";
import type { PoolClient } from "pg";
import { query } from "@/lib/db";
import { runInTenantTransaction } from "./tenantTx";
import { assertTaxPeriod, isIsoCalendarDate, round2 } from "./taxReportMath";
import { isValidThaiTaxId } from "./thaiTaxId";
import { expenseDocumentSign, isExpenseAdjustment, normalizeExpenseAdjustment } from "./expenseAdjustments";

export { isValidThaiTaxId } from "./thaiTaxId";

export const EXPENSE_CATEGORIES = [
  "INVENTORY", "RENT", "UTILITIES", "INTERNET", "ADVERTISING", "TRANSPORT",
  "REPAIRS", "PROFESSIONAL_FEE", "WAGES", "OTHER",
] as const;
export const EXPENSE_DOCUMENT_KINDS = ["TAX_INVOICE", "RECEIPT", "CASH_BILL", "PAYMENT_VOUCHER", "SUPPLIER_CREDIT_NOTE", "SUPPLIER_DEBIT_NOTE"] as const;
export const EXPENSE_PAYEE_TYPES = ["INDIVIDUAL", "JURISTIC"] as const;
export const EXPENSE_WHT_TYPES = ["RENT", "SERVICE", "PROFESSIONAL", "TRANSPORT", "ADVERTISING", "OTHER"] as const;

type Category = (typeof EXPENSE_CATEGORIES)[number];
type DocumentKind = (typeof EXPENSE_DOCUMENT_KINDS)[number];
type PayeeType = (typeof EXPENSE_PAYEE_TYPES)[number];
type WhtType = (typeof EXPENSE_WHT_TYPES)[number];

export type ExpenseDocumentInput = {
  locationId: string;
  category: Category;
  documentKind: DocumentKind;
  supplierId?: string | null;
  payeeName?: string | null;
  payeeTaxId?: string | null;
  payeeBranchCode?: string | null;
  payeeAddress?: string | null;
  payeeType?: PayeeType | null;
  documentNo?: string | null;
  documentDate: string;
  receivedDate?: string | null;
  referenceDocumentNo?: string | null;
  adjustmentReason?: string | null;
  paidAt?: string | null;
  amountBeforeVat: number;
  vatAmount?: number | null;
  vatClaimMonth?: string | null;
  whtIncomeType?: WhtType | null;
  whtRate?: number | null;
  whtAmount?: number | null;
  purchaseOrderId?: string | null;
  evidenceFileId?: number | null;
  note?: string | null;
  idempotencyKey: string;
};

const taxIdRe = /^\d{13}$/;
const branchRe = /^\d{5}$/;
export const INPUT_VAT_RATE = 7;
// Suppliers may round VAT per line before summing the invoice; allow at most five satang drift.
export const INPUT_VAT_ROUNDING_TOLERANCE = 0.05;
const clean = (v: string | null | undefined) => v?.trim() || null;
const money = (v: number | null | undefined, name: string) => {
  const n = Number(v ?? 0);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${name} ต้องเป็นจำนวนตั้งแต่ 0 ขึ้นไป`);
  return Math.round((n + Number.EPSILON) * 100) / 100;
};
const isOneOf = <T extends string>(v: string, values: readonly T[]): v is T => values.includes(v as T);

export function normalizeExpenseDocumentNo(value: string): string {
  return value.toUpperCase().replace(/[\s-]+/g, "");
}

const bangkokIsoDate = (now: Date): string => new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit", day: "2-digit",
}).format(now);
const monthIndex = (iso: string): number => Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7)) - 1;

export function validateExpenseTaxDates(
  documentDate: string,
  vatClaimMonth: string | null | undefined,
  now = new Date()
): void {
  const today = bangkokIsoDate(now);
  if (documentDate > today) throw new Error("วันที่เอกสารต้องไม่เป็นวันในอนาคต (เวลาไทย)");
  if (!vatClaimMonth) return;
  const documentMonth = monthIndex(documentDate);
  const claimMonth = monthIndex(vatClaimMonth);
  const currentMonth = monthIndex(today);
  if (claimMonth < documentMonth || claimMonth > documentMonth + 6 || claimMonth > currentMonth) {
    throw new Error("เดือนที่ใช้สิทธิ์ภาษีซื้อต้องอยู่ตั้งแต่เดือนเอกสารถึงไม่เกิน 6 เดือนถัดไป และไม่เป็นเดือนอนาคต");
  }
}

export function validateInputVatAmount(
  amountBeforeVat: number,
  vatAmount: number,
  vatRate = INPUT_VAT_RATE
): void {
  if (vatAmount <= 0) return;
  const expected = Math.round((amountBeforeVat * vatRate / 100 + Number.EPSILON) * 100) / 100;
  if (Math.abs(vatAmount - expected) > INPUT_VAT_ROUNDING_TOLERANCE + Number.EPSILON) {
    throw new Error(`ยอด VAT ไม่สอดคล้องกับฐานภาษี ${vatRate}% (คลาดเคลื่อนได้ไม่เกิน ${INPUT_VAT_ROUNDING_TOLERANCE.toFixed(2)} บาท)`);
  }
}

function normalizedInput(input: ExpenseDocumentInput) {
  const adjustment = normalizeExpenseAdjustment(input);
  if (adjustment) input = { ...input, ...adjustment };
  if (!input.locationId) throw new Error("ต้องระบุสถานประกอบการ");
  if (!isOneOf(input.category, EXPENSE_CATEGORIES)) throw new Error("หมวดค่าใช้จ่ายไม่ถูกต้อง");
  if (!isOneOf(input.documentKind, EXPENSE_DOCUMENT_KINDS)) throw new Error("ชนิดเอกสารไม่ถูกต้อง");
  if (!isIsoCalendarDate(input.documentDate)) throw new Error("documentDate ต้องเป็นวันที่จริงในรูปแบบ YYYY-MM-DD");
  if (input.paidAt && !isIsoCalendarDate(input.paidAt)) throw new Error("paidAt ต้องเป็นวันที่จริงในรูปแบบ YYYY-MM-DD");
  if (input.vatClaimMonth && !isIsoCalendarDate(input.vatClaimMonth)) throw new Error("vatClaimMonth ต้องเป็นวันที่จริงในรูปแบบ YYYY-MM-DD");
  const payeeTaxId = clean(input.payeeTaxId);
  const payeeBranchCode = clean(input.payeeBranchCode);
  const payeeType = clean(input.payeeType as string | null | undefined);
  const whtIncomeType = clean(input.whtIncomeType as string | null | undefined);
  if (payeeTaxId && !taxIdRe.test(payeeTaxId)) throw new Error("เลขผู้เสียภาษีผู้รับเงินต้องมี 13 หลัก");
  if (payeeBranchCode && !branchRe.test(payeeBranchCode)) throw new Error("รหัสสาขาผู้รับเงินต้องมี 5 หลัก");
  if (payeeType && !isOneOf(payeeType, EXPENSE_PAYEE_TYPES)) throw new Error("ประเภทผู้รับเงินไม่ถูกต้อง");
  if (whtIncomeType && !isOneOf(whtIncomeType, EXPENSE_WHT_TYPES)) throw new Error("ประเภทเงินได้หัก ณ ที่จ่ายไม่ถูกต้อง");
  const amountBeforeVat = money(input.amountBeforeVat, "ยอดก่อน VAT");
  const vatAmount = money(input.vatAmount, "VAT");
  const whtAmount = money(input.whtAmount, "ยอดหัก ณ ที่จ่าย");
  const whtRate = input.whtRate == null ? null : Number(input.whtRate);
  if (whtRate != null && (!Number.isFinite(whtRate) || whtRate <= 0 || whtRate > 100)) {
    throw new Error("อัตราหัก ณ ที่จ่ายต้องมากกว่า 0 และไม่เกิน 100");
  }
  const key = clean(input.idempotencyKey);
  if (!key || key.length > 200) throw new Error("idempotencyKey ไม่ถูกต้อง");
  if (vatAmount > 0 && input.documentKind !== "TAX_INVOICE" && !adjustment) throw new Error("ขอภาษีซื้อได้เฉพาะใบกำกับภาษี หรือใบลดหนี้/ใบเพิ่มหนี้");
  validateInputVatAmount(amountBeforeVat, vatAmount);
  if ((vatAmount > 0) !== Boolean(input.vatClaimMonth)) throw new Error("VAT และเดือนที่ใช้สิทธิ์ภาษีซื้อต้องระบุคู่กัน");
  if (input.vatClaimMonth && (input.vatClaimMonth.slice(8) !== "01" || input.vatClaimMonth.slice(0, 7) < input.documentDate.slice(0, 7))) {
    throw new Error("เดือนที่ใช้สิทธิ์ภาษีซื้อต้องเป็นวันแรกของเดือนและไม่ก่อนเดือนเอกสาร");
  }
  validateExpenseTaxDates(input.documentDate, adjustment ? null : input.vatClaimMonth);
  if ((whtAmount > 0) !== Boolean(whtIncomeType)) throw new Error("ข้อมูลหัก ณ ที่จ่ายไม่ครบ");
  if (whtAmount > 0 && (whtRate == null || !input.paidAt)) throw new Error("หัก ณ ที่จ่ายต้องมีวันที่จ่ายและอัตรา");
  if (whtAmount === 0 && whtRate != null) throw new Error("ระบุอัตราหัก ณ ที่จ่ายได้เมื่อมียอดหักเท่านั้น");
  if (whtAmount > amountBeforeVat) throw new Error("ยอดหัก ณ ที่จ่ายต้องไม่เกินยอดก่อน VAT");
  return {
    ...input, payeeName: clean(input.payeeName), payeeTaxId, payeeBranchCode,
    payeeAddress: clean(input.payeeAddress), payeeType, documentNo: clean(input.documentNo), note: clean(input.note),
    amountBeforeVat, vatAmount, whtIncomeType, whtRate, whtAmount, idempotencyKey: key,
  };
}

function hashRequest(input: ReturnType<typeof normalizedInput>) {
  const ordered = Object.keys(input).sort().reduce<Record<string, unknown>>((out, k) => {
    out[k] = (input as any)[k] ?? null;
    return out;
  }, {});
  return crypto.createHash("sha256").update(JSON.stringify(ordered)).digest("hex");
}

function mapRow(r: any) {
  return {
    id: r.id, locationId: r.location_id, locationCode: r.location_code, locationName: r.location_name,
    branchCode: r.branch_code, category: r.category, documentKind: r.document_kind,
    supplierId: r.supplier_id, payeeName: r.payee_name, payeeTaxId: r.payee_tax_id,
    payeeBranchCode: r.payee_branch_code, payeeAddress: r.payee_address, payeeType: r.payee_type,
    documentNo: r.document_no, documentDate: r.document_date, paidAt: r.paid_at,
    receivedDate: r.received_date, referenceDocumentNo: r.reference_document_no, adjustmentReason: r.adjustment_reason,
    amountBeforeVat: Number(r.amount_before_vat), vatAmount: Number(r.vat_amount),
    vatClaimMonth: r.vat_claim_month, whtIncomeType: r.wht_income_type,
    whtRate: r.wht_rate == null ? null : Number(r.wht_rate), whtAmount: Number(r.wht_amount),
    purchaseOrderId: r.purchase_order_id, evidenceFileId: r.evidence_file_id, note: r.note,
    status: r.status, voidReason: r.void_reason, voidedAt: r.voided_at?.toISOString?.() ?? r.voided_at,
    createdAt: r.created_at?.toISOString?.() ?? r.created_at,
  };
}

// PostgreSQL DATE must reach GraphQL as an ISO calendar date, not a JS Date shifted by timezone.
const selectColumns = `d.*, d.document_date::text AS document_date, d.paid_at::text AS paid_at,
  d.vat_claim_month::text AS vat_claim_month, d.received_date::text AS received_date,
  l.code AS location_code, l.name AS location_name, l.branch_code`;

export async function listExpenseDocuments(tenantId: string, filter: {
  from: string; to: string; locationId?: string | null; category?: string | null;
  search?: string | null; includeVoid?: boolean; limit?: number; offset?: number;
  allowedLocationIds?: string[] | null;
}) {
  if (!isIsoCalendarDate(filter.from) || !isIsoCalendarDate(filter.to) || filter.from > filter.to) throw new Error("ช่วงวันที่ไม่ถูกต้อง");
  const limit = Math.min(Math.max(Number(filter.limit) || 50, 1), 200);
  const offset = Math.max(Number(filter.offset) || 0, 0);
  const search = clean(filter.search) ?? "";
  const params = [tenantId, filter.from, filter.to, filter.locationId ?? null, filter.category ?? null, search, filter.includeVoid === true, filter.allowedLocationIds ?? null, limit, offset];
  const where = `d.tenant_id = $1 AND d.document_date BETWEEN $2::date AND $3::date
    AND ($4::uuid IS NULL OR d.location_id = $4) AND ($5::text IS NULL OR d.category = $5)
    AND ($6 = '' OR d.payee_name ILIKE '%' || $6 || '%' OR COALESCE(d.document_no,'') ILIKE '%' || $6 || '%' OR COALESCE(d.payee_tax_id,'') ILIKE '%' || $6 || '%')
    AND ($7 OR d.status = 'ACTIVE') AND ($8::uuid[] IS NULL OR d.location_id = ANY($8))`;
  const [rows, count] = await Promise.all([
    query(`SELECT ${selectColumns} FROM bms_expense_documents d JOIN bms_locations l ON l.tenant_id=d.tenant_id AND l.id=d.location_id WHERE ${where} ORDER BY d.document_date DESC, d.created_at DESC LIMIT $9 OFFSET $10`, params),
    query<{ count: string }>(`SELECT count(*)::text AS count FROM bms_expense_documents d WHERE ${where}`, params.slice(0, 8)),
  ]);
  return { total: Number(count.rows[0]?.count ?? 0), rows: rows.rows.map(mapRow) };
}

export async function listExpenseSuppliers(tenantId: string) {
  const res = await query(`SELECT id,name,tax_id AS "taxId",branch_code AS "branchCode",address,entity_type AS "entityType" FROM bms_suppliers WHERE tenant_id=$1 ORDER BY name`, [tenantId]);
  return res.rows;
}

async function insertAudit(client: PoolClient, tenantId: string, actor: string, action: string, target: string, meta: object) {
  await client.query(`INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta) VALUES ($1,$2,$3,$4,$5)`, [tenantId, actor, action, target, JSON.stringify(meta)]);
}

export async function createExpenseDocument(tenantId: string, actorUserId: string, input: ExpenseDocumentInput) {
  const n = normalizedInput(input);
  const requestHash = hashRequest(n);
  return (await runInTenantTransaction(tenantId, actorUserId, async (client) => {
    // Serialise same-key retries before the read. Without this, two requests that arrive together
    // both see no prior row and the loser gets a unique violation instead of the promised replay.
    await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1 || ':' || $2, 0))`, [tenantId, n.idempotencyKey]);
    const prior = await client.query(`SELECT id, request_hash FROM bms_expense_documents WHERE tenant_id=$1 AND idempotency_key=$2 FOR UPDATE`, [tenantId, n.idempotencyKey]);
    if (prior.rows[0]) {
      if (prior.rows[0].request_hash !== requestHash) throw new Error("idempotencyKey นี้เคยใช้กับข้อมูลคนละชุด");
      const replay = await client.query(`SELECT ${selectColumns} FROM bms_expense_documents d JOIN bms_locations l ON l.tenant_id=d.tenant_id AND l.id=d.location_id WHERE d.tenant_id=$1 AND d.id=$2`, [tenantId, prior.rows[0].id]);
      return mapRow(replay.rows[0]);
    }
    const loc = await client.query(`SELECT 1 FROM bms_locations WHERE tenant_id=$1 AND id=$2 AND active`, [tenantId, n.locationId]);
    if (!loc.rowCount) throw new Error("ไม่พบสถานประกอบการของร้านนี้");
    let supplier: any = null;
    if (n.supplierId) {
      const s = await client.query(`SELECT id,name,tax_id,branch_code,address,entity_type FROM bms_suppliers WHERE tenant_id=$1 AND id=$2`, [tenantId, n.supplierId]);
      supplier = s.rows[0];
      if (!supplier) throw new Error("ไม่พบผู้ขายของร้านนี้");
    }
    if (n.purchaseOrderId) {
      const po = await client.query(`SELECT 1 FROM bms_purchase_orders WHERE tenant_id=$1 AND id=$2`, [tenantId, n.purchaseOrderId]);
      if (!po.rowCount) throw new Error("ไม่พบใบสั่งซื้อของร้านนี้");
    }
    if (n.evidenceFileId != null) {
      const file = await client.query(`SELECT 1 FROM files WHERE id=$1 AND tenant_id=$2 AND deleted_at IS NULL AND COALESCE(visibility,'private')='private'`, [n.evidenceFileId, tenantId]);
      if (!file.rowCount) throw new Error("ไม่พบไฟล์หลักฐานส่วนตัวของร้านนี้");
    }
    const payeeName = n.payeeName ?? supplier?.name;
    const payeeTaxId = n.payeeTaxId ?? supplier?.tax_id ?? null;
    const payeeBranchCode = n.payeeBranchCode ?? supplier?.branch_code ?? null;
    const payeeType = n.payeeType ?? supplier?.entity_type ?? null;
    if (!payeeName) throw new Error("ต้องระบุชื่อผู้ขายหรือผู้รับเงิน");
    if ((n.documentKind === "TAX_INVOICE" || isExpenseAdjustment(n.documentKind)) && (!n.documentNo || !payeeTaxId)) throw new Error("ใบกำกับภาษี/ใบปรับปรุงต้องมีเลขที่เอกสารและเลขผู้เสียภาษีผู้ขาย");
    if (n.vatAmount > 0) {
      if (!payeeTaxId || !isValidThaiTaxId(payeeTaxId)) {
        throw new Error("ใบกำกับภาษีที่ขอภาษีซื้อต้องมีเลขผู้เสียภาษี 13 หลักที่ checksum ถูกต้อง");
      }
      if (!payeeBranchCode || !branchRe.test(payeeBranchCode)) {
        throw new Error("ใบกำกับภาษีที่ขอภาษีซื้อต้องมีรหัสสาขา 5 หลัก (สำนักงานใหญ่ใช้ 00000)");
      }
      const vatProfile = await client.query<{ vat_registered: boolean }>(
        `SELECT vat_registered FROM bms_store_profile WHERE tenant_id = $1`, [tenantId]
      );
      if (vatProfile.rows[0]?.vat_registered !== true) {
        throw new Error("ร้านที่ไม่ได้จด VAT ไม่สามารถบันทึกยอดภาษีซื้อได้");
      }
    }
    if (n.whtAmount > 0 && (!payeeType || !payeeTaxId)) throw new Error("หัก ณ ที่จ่ายต้องมีประเภทและเลขผู้เสียภาษีผู้รับเงิน");
    const values = [tenantId,n.locationId,n.category,n.documentKind,n.supplierId ?? null,payeeName,payeeTaxId,payeeBranchCode,n.payeeAddress ?? supplier?.address ?? null,payeeType,n.documentNo,n.documentDate,n.paidAt ?? null,n.amountBeforeVat,n.vatAmount,n.vatClaimMonth ?? null,n.whtIncomeType ?? null,n.whtRate ?? null,n.whtAmount,n.purchaseOrderId ?? null,n.evidenceFileId ?? null,n.note,actorUserId,n.idempotencyKey,requestHash];
    const insertValues = [...values, n.receivedDate ?? null, n.referenceDocumentNo ?? null, n.adjustmentReason ?? null];
    const created = await client.query(
      `INSERT INTO bms_expense_documents (tenant_id,location_id,category,document_kind,supplier_id,payee_name,payee_tax_id,payee_branch_code,payee_address,payee_type,document_no,document_date,paid_at,amount_before_vat,vat_amount,vat_claim_month,wht_income_type,wht_rate,wht_amount,purchase_order_id,evidence_file_id,note,created_by,idempotency_key,request_hash,received_date,reference_document_no,adjustment_reason) VALUES (${insertValues.map((_,i)=>`$${i+1}`).join(",")}) RETURNING id`,
      insertValues
    ).catch((error: any) => {
      if (error?.code === "23505" && ["uq_bms_expense_documents_tax_invoice_normalized", "uq_bms_expense_documents_adjustment_normalized"].includes(error?.constraint)) {
        throw new Error("ใบนี้ถูกบันทึกแล้ว");
      }
      throw error;
    });
    const id = created.rows[0].id;
    await insertAudit(client, tenantId, actorUserId, "expense.document.create", id, { category: n.category, documentKind: n.documentKind, locationId: n.locationId });
    const row = await client.query(`SELECT ${selectColumns} FROM bms_expense_documents d JOIN bms_locations l ON l.tenant_id=d.tenant_id AND l.id=d.location_id WHERE d.tenant_id=$1 AND d.id=$2`, [tenantId,id]);
    return mapRow(row.rows[0]);
  })).result;
}

export async function voidExpenseDocument(tenantId: string, actorUserId: string, id: string, reason: string, allowedLocationIds?: string[] | null) {
  const why = clean(reason);
  if (!why) throw new Error("ต้องระบุเหตุผลที่ยกเลิก");
  return (await runInTenantTransaction(tenantId, actorUserId, async (client) => {
    const locked = await client.query(`SELECT status FROM bms_expense_documents WHERE tenant_id=$1 AND id=$2 AND ($3::uuid[] IS NULL OR location_id=ANY($3)) FOR UPDATE`, [tenantId,id,allowedLocationIds ?? null]);
    if (!locked.rows[0]) throw new Error("ไม่พบเอกสารรายจ่าย");
    if (locked.rows[0].status === "VOID") throw new Error("เอกสารถูกยกเลิกแล้ว");
    await client.query(`UPDATE bms_expense_documents SET status='VOID',void_reason=$3,voided_at=now(),voided_by=$4,updated_at=now() WHERE tenant_id=$1 AND id=$2`, [tenantId,id,why,actorUserId]);
    await insertAudit(client, tenantId, actorUserId, "expense.document.void", id, { reason: why });
    return { id, status: "VOID" };
  })).result;
}

export async function getExpenseTaxSummary(tenantId: string, input: { from: string; to: string; locationId?: string | null; allowedLocationIds?: string[] | null }) {
  if (!isIsoCalendarDate(input.from) || !isIsoCalendarDate(input.to) || input.from > input.to) throw new Error("ช่วงวันที่ไม่ถูกต้อง");
  const res = await query(`
    SELECT location_id,
           count(*) FILTER (WHERE document_date BETWEEN $2::date AND $3::date)::int AS document_count,
           COALESCE(sum(amount_before_vat * CASE WHEN document_kind='SUPPLIER_CREDIT_NOTE' THEN -1 ELSE 1 END) FILTER (WHERE document_date BETWEEN $2::date AND $3::date),0)::text AS expense_base,
           COALESCE(sum(vat_amount * CASE WHEN document_kind='SUPPLIER_CREDIT_NOTE' THEN -1 ELSE 1 END) FILTER (WHERE vat_claim_month BETWEEN date_trunc('month',$2::date)::date AND date_trunc('month',$3::date)::date),0)::text AS vat_purchase,
           COALESCE(sum(wht_amount) FILTER (WHERE paid_at BETWEEN $2::date AND $3::date),0)::text AS wht
      FROM bms_expense_documents
     WHERE tenant_id=$1 AND status='ACTIVE'
       AND (document_date BETWEEN $2::date AND $3::date
            OR vat_claim_month BETWEEN date_trunc('month',$2::date)::date AND date_trunc('month',$3::date)::date
            OR paid_at BETWEEN $2::date AND $3::date)
       AND ($4::uuid IS NULL OR location_id=$4)
       AND ($5::uuid[] IS NULL OR location_id=ANY($5))
     GROUP BY location_id ORDER BY location_id`, [tenantId,input.from,input.to,input.locationId ?? null,input.allowedLocationIds ?? null]);
  const totals = res.rows.map((r:any)=>({ locationId:r.location_id, documentCount:Number(r.document_count), expenseBase:Number(r.expense_base), vatPurchase:Number(r.vat_purchase), wht:Number(r.wht) }));
  return { totals, grandTotal: totals.reduce((a,r)=>({ documentCount:a.documentCount+r.documentCount, expenseBase:a.expenseBase+r.expenseBase, vatPurchase:a.vatPurchase+r.vatPurchase, wht:a.wht+r.wht }), { documentCount:0,expenseBase:0,vatPurchase:0,wht:0 }) };
}

export type InputVatReportRow = {
  locationId: string;
  branchCode: string;
  documentDate: string;
  documentNo: string;
  payeeName: string;
  payeeTaxId: string;
  payeeBranchCode: string;
  amountBeforeVat: number;
  vatAmount: number;
  totalAmount: number;
  note: string | null;
};

export type InputVatReport = {
  buyer: { name: string; taxId: string | null };
  period: { from: string; to: string };
  establishments: Array<{ locationId: string; code: string; name: string; branchCode: string; isHeadOffice: boolean; address: string | null }>;
  rows: InputVatReportRow[];
  totals: { documentCount: number; amountBeforeVat: number; vatAmount: number; totalAmount: number };
};

/**
 * รายงานภาษีซื้อใช้งวดจาก vat_claim_month ไม่ใช่วันที่เอกสารหรือวันที่จ่าย เพราะใบกำกับ
 * หนึ่งใบอาจถูกนำมาใช้สิทธิ์ในเดือนถัดไปได้ตามหลักฐานที่ผู้ใช้บันทึกไว้
 */
export async function getInputVatReport(
  tenantId: string,
  input: { from: string; to: string; locationId?: string | null; allowedLocationIds?: string[] | null },
  reader: { query: typeof query } = { query }
): Promise<InputVatReport> {
  const requested = assertTaxPeriod(input.from, input.to);
  if (requested.from.slice(0, 7) !== requested.to.slice(0, 7)) {
    throw new Error("รายงานภาษีซื้อต้องออกครั้งละหนึ่งเดือนภาษี");
  }
  const month = requested.from.slice(0, 7);
  const [year, monthNumber] = month.split("-").map(Number);
  const from = `${month}-01`;
  const to = `${month}-${String(new Date(Date.UTC(year, monthNumber, 0)).getUTCDate()).padStart(2, "0")}`;
  const locationId = input.locationId ?? null;
  const allowedLocationIds = input.allowedLocationIds ?? null;
  const [buyerRes, locRes, rowRes] = await Promise.all([
    reader.query<{ name: string; tax_id: string | null }>(
      `SELECT t.name, s.tax_id FROM bms_tenants t
         LEFT JOIN bms_store_profile s ON s.tenant_id = t.id
        WHERE t.id = $1`,
      [tenantId]
    ),
    reader.query<any>(
      `SELECT id, code, name, branch_code, is_head_office, address FROM bms_locations
        WHERE tenant_id = $1 AND ($2::uuid IS NULL OR id = $2::uuid)
          AND ($3::uuid[] IS NULL OR id = ANY($3::uuid[]))
        ORDER BY is_head_office DESC, branch_code, code`,
      [tenantId, locationId, allowedLocationIds]
    ),
    reader.query<any>(
      `SELECT d.location_id, l.branch_code, d.document_date::text AS document_date,
              d.document_no, d.payee_name, d.payee_tax_id,
              COALESCE(NULLIF(btrim(d.payee_branch_code), ''), '00000') AS payee_branch_code,
              d.amount_before_vat, d.vat_amount, d.note, d.document_kind, d.reference_document_no, d.adjustment_reason
         FROM bms_expense_documents d
         JOIN bms_locations l ON l.tenant_id = d.tenant_id AND l.id = d.location_id
        WHERE d.tenant_id = $1 AND d.status = 'ACTIVE'
          AND d.document_kind IN ('TAX_INVOICE', 'SUPPLIER_CREDIT_NOTE', 'SUPPLIER_DEBIT_NOTE') AND d.vat_amount > 0
          AND d.vat_claim_month BETWEEN date_trunc('month', $2::date)::date
                                    AND date_trunc('month', $3::date)::date
          AND ($4::uuid IS NULL OR d.location_id = $4::uuid)
          AND ($5::uuid[] IS NULL OR d.location_id = ANY($5::uuid[]))
        ORDER BY d.document_date, d.document_no, d.id`,
      [tenantId, from, to, locationId, allowedLocationIds]
    ),
  ]);
  if (locationId && !locRes.rowCount) throw new Error("ไม่พบสาขานี้ หรือสาขาไม่ได้อยู่ในร้านปัจจุบัน");

  const rows: InputVatReportRow[] = rowRes.rows.map((row: any) => {
    const sign = expenseDocumentSign(row.document_kind);
    const amountBeforeVat = sign * Number(row.amount_before_vat);
    const vatAmount = sign * Number(row.vat_amount);
    return {
      locationId: row.location_id,
      branchCode: row.branch_code,
      documentDate: row.document_date,
      documentNo: row.document_no,
      payeeName: row.payee_name,
      payeeTaxId: row.payee_tax_id,
      payeeBranchCode: row.payee_branch_code,
      amountBeforeVat,
      vatAmount,
      totalAmount: round2(amountBeforeVat + vatAmount),
      note: isExpenseAdjustment(row.document_kind)
        ? [row.document_kind === "SUPPLIER_CREDIT_NOTE" ? "ใบลดหนี้" : "ใบเพิ่มหนี้", `อ้างอิง ${row.reference_document_no}`, row.adjustment_reason, row.note].filter(Boolean).join(" · ")
        : row.note ?? null,
    };
  });
  const totals = rows.reduce(
    (sum, row) => ({
      documentCount: sum.documentCount + 1,
      amountBeforeVat: round2(sum.amountBeforeVat + row.amountBeforeVat),
      vatAmount: round2(sum.vatAmount + row.vatAmount),
      totalAmount: round2(sum.totalAmount + row.totalAmount),
    }),
    { documentCount: 0, amountBeforeVat: 0, vatAmount: 0, totalAmount: 0 }
  );

  return {
    buyer: { name: buyerRes.rows[0]?.name ?? "", taxId: buyerRes.rows[0]?.tax_id ?? null },
    period: { from, to },
    establishments: locRes.rows.map((row: any) => ({
      locationId: row.id,
      code: row.code,
      name: row.name,
      branchCode: row.branch_code,
      isHeadOffice: Boolean(row.is_head_office),
      address: row.address ?? null,
    })),
    rows,
    totals,
  };
}
