// =============================================================
// GraphQL — รายการใบกำกับภาษี + รายงานภาษีขาย (อ่านอย่างเดียว)
// -------------------------------------------------------------
// สิทธิ์ tax.document.view (มีอยู่แล้วตั้งแต่ 7.88) · การ "ส่งออกไฟล์" ใช้ bmsGenerateReport
// เดิมด้วย reportType VAT_SALES ซึ่งตรวจ report.view ของมันเอง
// =============================================================

import { GraphQLError } from "graphql/error";
import { requirePermission } from "@/lib/bms/permissions";
import { getTenantId } from "@/lib/bms/tenant";
import { listLocationsForUser } from "@/lib/bms/locations";
import {
  getSalesTaxReport,
  listTaxDocuments,
  type TaxDocumentListFilter,
} from "@/lib/bms/taxReports";
import { getCreditNoteView, getFullTaxInvoiceView } from "@/lib/bms/taxDocuments";

function badInput(err: unknown, fallback: string): never {
  throw new GraphQLError(err instanceof Error && err.message ? err.message : fallback, {
    extensions: { code: "BAD_USER_INPUT" },
  });
}

async function taxLocationScope(ctx: any) {
  return listLocationsForUser(getTenantId(ctx), String(ctx.admin.id));
}

export const bmsTaxReportsTypeDefs = /* GraphQL */ `
  input BmsTaxDocumentListInput {
    from: String!
    to: String!
    locationId: ID
    docType: String
    search: String
    includeCancelled: Boolean
    limit: Int
    offset: Int
  }

  type BmsTaxDocumentListRow {
    id: ID!
    orderId: ID!
    locationId: ID!
    locationCode: String!
    branchCode: String!
    deviceCode: String
    docType: String!
    docNo: String!
    issueDate: String!
    issuedAt: String!
    cancelledAt: String
    cancelledReason: String
    buyerName: String
    buyerTaxId: String
    referenceDocNo: String
    channel: String
    base: Float!
    exempt: Float!
    vat: Float!
    total: Float!
    rounding: Float!
  }

  type BmsTaxDocumentList {
    total: Int!
    rows: [BmsTaxDocumentListRow!]!
  }

  type BmsFullTaxInvoiceParty {
    name: String!
    taxId: String!
    branchCode: String!
    address: String!
    phone: String
    locationName: String
  }

  "ผู้ซื้อบนใบกำกับ — taxId/branchCode เป็น null เมื่อผู้ซื้อไม่ได้เป็นผู้ประกอบการจด VAT"
  type BmsFullTaxInvoiceBuyer {
    name: String!
    taxId: String
    branchCode: String
    address: String!
    phone: String
  }

  type BmsFullTaxInvoiceLine {
    sku: String!
    name: String!
    size: String!
    qty: Float!
    unit: String!
    unitPrice: Float!
    amount: Float!
  }

  type BmsFullTaxInvoiceView {
    id: ID!
    orderId: ID!
    docNo: String!
    issueDate: String!
    seller: BmsFullTaxInvoiceParty!
    buyer: BmsFullTaxInvoiceBuyer!
    replacesDocNo: String
    "BE | CE — ปีบนเอกสารตามที่ร้านตั้ง"
    calendarEra: String!
    lines: [BmsFullTaxInvoiceLine!]!
    subtotal: Float!
    discount: Float!
    shipping: Float!
    netBeforeVat: Float!
    exemptAmount: Float!
    vatAmount: Float!
    vatRate: Float!
    roundingAmount: Float!
    grandTotal: Float!
    amountText: String!
  }

  type BmsCreditNoteBuyer {
    name: String!
    taxId: String
    branchCode: String
    address: String
    phone: String
  }

  type BmsCreditNoteOriginal {
    docNo: String!
    docType: String!
    issueDate: String!
  }

  type BmsCreditNoteLine {
    name: String!
    size: String!
    qty: Float!
    unit: String!
    amount: Float!
  }

  """
  ใบลดหนี้เต็มรูป (มาตรา 86/10) — ยอดทั้งหมดมาจาก snapshot ของเอกสารที่ออกไปแล้ว
  buyer เป็น null เมื่อใบกำกับเดิมเป็นใบอย่างย่อที่ไม่มีข้อมูลผู้ซื้อ
  """
  type BmsCreditNoteView {
    id: ID!
    orderId: ID!
    docNo: String!
    issueDate: String!
    cancelledAt: String
    cancelledReason: String
    seller: BmsFullTaxInvoiceParty!
    buyer: BmsCreditNoteBuyer
    original: BmsCreditNoteOriginal!
    replacesDocNo: String
    calendarEra: String!
    reason: String!
    lines: [BmsCreditNoteLine!]!
    "ยอดคืนลบผลรวมรายการ (ราคาส่ง/โปรของที่เหลือถูกประเมินใหม่) — 0 เมื่อไม่มีรายการ"
    lineAdjustment: Float!
    originalValue: Float!
    previouslyCredited: Float!
    correctValue: Float!
    difference: Float!
    differenceBeforeVat: Float!
    exemptAmount: Float!
    vatAmount: Float!
    "Cash rounding returned with this note; outside the VAT base"
    roundingAmount: Float!
    vatRate: Float!
    amountText: String!
  }

  input BmsSalesTaxReportInput {
    from: String!
    to: String!
    locationId: ID
  }

  type BmsSalesTaxEstablishmentTotal {
    locationId: ID!
    branchCode: String!
    documentCount: Int!
    base: Float!
    exempt: Float!
    vat: Float!
    total: Float!
    rounding: Float!
  }

  type BmsSalesTaxGrandTotal {
    documentCount: Int!
    base: Float!
    exempt: Float!
    vat: Float!
    total: Float!
    rounding: Float!
  }

  type BmsSalesTaxException {
    kind: String!
    locationId: ID
    orderId: ID!
    at: String!
    amount: Float!
    reference: String
    detail: String
  }

  type BmsSalesTaxExceptionCounts {
    paidWithoutTaxDocument: Int!
    returnWithoutCreditNote: Int!
    fullReplacesOtherMonth: Int!
  }

  type BmsSalesTaxReportSummary {
    vatRegistered: Boolean!
    sellerTaxId: String
    from: String!
    to: String!
    totals: [BmsSalesTaxEstablishmentTotal!]!
    grandTotal: BmsSalesTaxGrandTotal!
    exceptions: [BmsSalesTaxException!]!
    exceptionCounts: BmsSalesTaxExceptionCounts!
    cancelledCount: Int!
  }

  type BmsTaxEstablishment {
    locationId: ID!
    code: String!
    name: String!
    branchCode: String!
    isHeadOffice: Boolean!
  }

  extend type Query {
    # รายชื่อสถานประกอบการสำหรับตัวกรอง — bmsLocations ต้องมี product.view ซึ่งผู้ดูภาษีอาจไม่มี
    bmsTaxEstablishments: [BmsTaxEstablishment!]!
    bmsTaxDocumentList(input: BmsTaxDocumentListInput!): BmsTaxDocumentList!
    bmsFullTaxInvoiceView(documentId: ID!): BmsFullTaxInvoiceView
    bmsCreditNoteView(documentId: ID!): BmsCreditNoteView
    bmsSalesTaxReport(input: BmsSalesTaxReportInput!): BmsSalesTaxReportSummary!
  }
`;

export const bmsTaxReportsResolvers = {
  Query: {
    async bmsTaxEstablishments(_p: unknown, _a: unknown, ctx: any) {
      await requirePermission(ctx, "tax.document.view");
      const rows = await taxLocationScope(ctx);
      return rows.map((l) => ({
        locationId: l.id,
        code: l.code,
        name: l.name,
        branchCode: l.branchCode,
        isHeadOffice: l.isHeadOffice,
      }));
    },
    async bmsTaxDocumentList(_p: unknown, args: { input: TaxDocumentListFilter }, ctx: any) {
      await requirePermission(ctx, "tax.document.view");
      try {
        const locations = await taxLocationScope(ctx);
        if (args.input.locationId && !locations.some((l) => l.id === args.input.locationId)) {
          throw new Error("ไม่มีสิทธิ์ดูสถานประกอบการนี้");
        }
        return await listTaxDocuments(getTenantId(ctx), {
          ...args.input,
          allowedLocationIds: locations.map((l) => l.id),
        });
      } catch (err) {
        badInput(err, "อ่านรายการใบกำกับไม่สำเร็จ");
      }
    },
    async bmsFullTaxInvoiceView(_p: unknown, args: { documentId: string }, ctx: any) {
      await requirePermission(ctx, "tax.document.view");
      const locations = await taxLocationScope(ctx);
      return getFullTaxInvoiceView(
        getTenantId(ctx),
        args.documentId,
        locations.map((location) => location.id)
      );
    },
    async bmsCreditNoteView(_p: unknown, args: { documentId: string }, ctx: any) {
      await requirePermission(ctx, "tax.document.view");
      const locations = await taxLocationScope(ctx);
      return getCreditNoteView(
        getTenantId(ctx),
        args.documentId,
        locations.map((location) => location.id)
      );
    },
    async bmsSalesTaxReport(
      _p: unknown,
      args: { input: { from: string; to: string; locationId?: string | null } },
      ctx: any
    ) {
      await requirePermission(ctx, "tax.document.view");
      let report;
      try {
        const locations = await taxLocationScope(ctx);
        if (args.input.locationId && !locations.some((l) => l.id === args.input.locationId)) {
          throw new Error("ไม่มีสิทธิ์ดูสถานประกอบการนี้");
        }
        report = await getSalesTaxReport(getTenantId(ctx), {
          ...args.input,
          allowedLocationIds: locations.map((l) => l.id),
        });
      } catch (err) {
        badInput(err, "สร้างรายงานภาษีขายไม่สำเร็จ");
      }
      return {
        vatRegistered: report.seller.vatRegistered,
        sellerTaxId: report.seller.taxId,
        from: report.period.from,
        to: report.period.to,
        totals: report.totals,
        grandTotal: report.grandTotal,
        exceptions: report.exceptions,
        exceptionCounts: {
          paidWithoutTaxDocument: report.exceptionCounts.PAID_WITHOUT_TAX_DOCUMENT,
          returnWithoutCreditNote: report.exceptionCounts.RETURN_WITHOUT_CREDIT_NOTE,
          fullReplacesOtherMonth: report.exceptionCounts.FULL_REPLACES_OTHER_MONTH,
        },
        cancelledCount: report.cancelled.length,
      };
    },
  },
};
