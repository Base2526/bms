"use client";

import { useUiText } from "@/lib/useUiText";
// ใบกำกับภาษี + รายงานภาษีขาย (ประกอบ ภ.พ.30)
// -------------------------------------------------------------
// อ่านรายงานด้วย tax.document.view · ออกใบเต็มด้วย tax.document.issue · ส่งออกด้วย report.view
//
// ส่วน "ต้องตรวจสอบ" อยู่เหนือตารางเอกสารโดยตั้งใจ — มันคือสิ่งที่ทำให้ยอดในรายงานไม่ครบ
// ถ้าซ่อนไว้ใต้ตาราง คนจะส่งยอดให้นักบัญชีโดยไม่เห็นว่ามีบิลที่ไม่มีใบกำกับค้างอยู่

import { gql, useLazyQuery, useMutation, useQuery } from "@apollo/client";
import {
  Alert, Button, Card, Col, DatePicker, Empty, Form, Input, Modal, Radio, Row, Segmented, Select, Space, Switch, Table, Tag, Typography, message,
} from "antd";
import Statistic from "@/components/admin/RoundedStatistic";
import { EyeOutlined, FileExcelOutlined, PrinterOutlined, ReloadOutlined } from "@ant-design/icons";
import dayjs, { type Dayjs } from "dayjs";
import { useMemo, useState } from "react";
import { useBmsPermissions } from "@/app/hooks/useBmsPermissions";
import { useIsMobile } from "@/app/hooks/useMediaQuery";
import AdminPageHeader from "@/components/admin/AdminPageHeader";
import { useI18n } from "@/lib/i18nContext";
import { operatorMessage } from "@/lib/operatorMessage";
import { isValidThaiTaxId } from "@/lib/bms/thaiTaxId";
import ThaiAddressFields from "@/components/ThaiAddressFields";
import { formatTaxDate, taxIdentityLine, taxPrintCopyLabel, type TaxPrintCopy } from "@/lib/bms/taxDocumentText";
import TaxDocumentControlsPanel from "@/components/admin/TaxDocumentControlsPanel";
import TaxInvoiceRequestsPanel from "@/components/admin/TaxInvoiceRequestsPanel";

const Q_ESTABLISHMENTS = gql`
  query TaxEstablishments {
    bmsTaxEstablishments { locationId code name branchCode isHeadOffice }
  }
`;

const Q_SUMMARY = gql`
  query SalesTaxSummary($input: BmsSalesTaxReportInput!) {
    bmsSalesTaxReport(input: $input) {
      vatRegistered sellerTaxId from to cancelledCount
      grandTotal { documentCount base exempt vat total rounding }
      totals { locationId branchCode documentCount base exempt vat total rounding }
      exceptions { kind locationId orderId at amount reference detail }
      exceptionCounts { paidWithoutTaxDocument returnWithoutCreditNote fullReplacesOtherMonth }
    }
  }
`;

const Q_DOCUMENTS = gql`
  query TaxDocumentList($input: BmsTaxDocumentListInput!) {
    bmsTaxDocumentList(input: $input) {
      total
      rows {
        id orderId locationId locationCode branchCode deviceCode docType docNo issueDate issuedAt
        cancelledAt cancelledReason buyerName buyerTaxId referenceDocNo channel base exempt vat total rounding
      }
    }
  }
`;

const M_GENERATE = gql`
  mutation GenerateSalesTaxReport($input: BmsGenerateReportInput!) {
    bmsGenerateReport(input: $input) { fileId fileUrl }
  }
`;

const M_ISSUE_FULL = gql`
  mutation IssueFullTaxInvoice($orderId: ID!, $buyer: BmsTaxInvoiceBuyerInput!) {
    bmsIssueFullTaxInvoice(orderId: $orderId, buyer: $buyer) {
      status reason skus
      document { id docNo }
      cancelledAbbreviated { id docNo }
      reissuedCreditNotes { id docNo }
    }
  }
`;

const Q_FULL_INVOICE = gql`
  query FullTaxInvoiceView($documentId: ID!) {
    bmsFullTaxInvoiceView(documentId: $documentId) {
      id orderId docNo issueDate replacesDocNo amountText calendarEra
      seller { name taxId branchCode address phone locationName }
      buyer { name taxId branchCode address phone }
      lines { sku name size qty unit unitPrice amount }
      subtotal discount shipping netBeforeVat exemptAmount vatAmount vatRate roundingAmount grandTotal
    }
  }
`;

const Q_CREDIT_NOTE = gql`
  query CreditNoteView($documentId: ID!) {
    bmsCreditNoteView(documentId: $documentId) {
      id orderId docNo issueDate cancelledAt cancelledReason reason amountText replacesDocNo calendarEra lineAdjustment
      seller { name taxId branchCode address phone locationName }
      buyer { name taxId branchCode address phone }
      original { docNo docType issueDate }
      lines { name size qty unit amount }
      originalValue previouslyCredited correctValue difference differenceBeforeVat
      exemptAmount vatAmount roundingAmount vatRate
    }
  }
`;

type Establishment = { locationId: string; code: string; name: string; branchCode: string; isHeadOffice: boolean };

const baht = (n: number) =>
  Number(n ?? 0).toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const PAGE_SIZE = 50;

export default function TaxDocumentsPage() {
  const uiText = useUiText();
  const { t } = useI18n();
  const isMobile = useIsMobile();
  const { can, loading: permLoading } = useBmsPermissions();
  const allowed = can("tax.document.view");

  const [month, setMonth] = useState<Dayjs>(dayjs().startOf("month"));
  const [locationId, setLocationId] = useState<string | undefined>();
  const [docType, setDocType] = useState<string | undefined>();
  const [search, setSearch] = useState("");
  const [includeCancelled, setIncludeCancelled] = useState(false);
  const [page, setPage] = useState(1);
  // docNo = ใบย่อที่จะถูกแทน · null = บิลที่ชำระแล้วแต่ยังไม่มีเอกสารภาษี (เช่นออร์เดอร์ออนไลน์)
  const [fullInvoiceSource, setFullInvoiceSource] = useState<{ orderId: string; docNo: string | null } | null>(null);
  const [invoicePreviewOpen, setInvoicePreviewOpen] = useState(false);
  const [creditPreviewOpen, setCreditPreviewOpen] = useState(false);
  // ป้ายต้นฉบับ/สำเนาบนกระดาษ — ระบบไม่นับจำนวนครั้งที่พิมพ์ ร้านเลือกเองตอนพิมพ์
  const [printCopy, setPrintCopy] = useState<TaxPrintCopy>("ORIGINAL");
  const [fullInvoiceForm] = Form.useForm();
  const buyerType = Form.useWatch("buyerType", fullInvoiceForm) ?? "COMPANY";
  const buyerVat = Form.useWatch("vatRegistered", fullInvoiceForm) ?? (buyerType === "COMPANY");

  const from = month.startOf("month").format("YYYY-MM-DD");
  const to = month.endOf("month").format("YYYY-MM-DD");

  const est = useQuery(Q_ESTABLISHMENTS, { skip: !allowed });
  const summary = useQuery(Q_SUMMARY, {
    skip: !allowed,
    variables: { input: { from, to, locationId: locationId ?? null } },
    fetchPolicy: "cache-and-network",
  });
  const docs = useQuery(Q_DOCUMENTS, {
    skip: !allowed,
    variables: {
      input: {
        from, to, locationId: locationId ?? null, docType: docType ?? null,
        search: search.trim() || null, includeCancelled,
        limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE,
      },
    },
    fetchPolicy: "cache-and-network",
  });
  const [generate, { loading: generating }] = useMutation(M_GENERATE);
  const [issueFull, { loading: issuingFull }] = useMutation(M_ISSUE_FULL);
  const [loadFullInvoice, fullInvoice] = useLazyQuery(Q_FULL_INVOICE, { fetchPolicy: "network-only" });
  const [loadCreditNote, creditNote] = useLazyQuery(Q_CREDIT_NOTE, { fetchPolicy: "network-only" });

  const establishments: Establishment[] = est.data?.bmsTaxEstablishments ?? [];
  const placeLabel = useMemo(() => {
    const byId = new Map(establishments.map((e) => [e.locationId, e]));
    return (id: string | null | undefined) => {
      const e = id ? byId.get(id) : undefined;
      if (!e) return "—";
      return e.isHeadOffice
        ? t("admin_tax_documents.head_office", { code: e.branchCode })
        : t("admin_tax_documents.branch_no", { code: e.branchCode });
    };
  }, [establishments, t]);

  if (!permLoading && !allowed) {
    return <Alert closable type="error" showIcon message={t("admin_tax_documents.no_permission")} />;
  }

  const s = summary.data?.bmsSalesTaxReport;
  const counts = s?.exceptionCounts;
  const exceptionTotal = counts
    ? counts.paidWithoutTaxDocument + counts.returnWithoutCreditNote
    : 0;

  const kindLabel: Record<string, string> = {
    ABBREVIATED: t("admin_tax_documents.type_abbreviated"),
    FULL: t("admin_tax_documents.type_full"),
    DEBIT_NOTE: t("admin_tax_documents.kind_debit_note"),
    CREDIT_NOTE: t("admin_tax_documents.type_credit_note"),
  };
  const exceptionLabel: Record<string, string> = {
    PAID_WITHOUT_TAX_DOCUMENT: t("admin_tax_documents.exception_paid_without_doc"),
    RETURN_WITHOUT_CREDIT_NOTE: t("admin_tax_documents.exception_return_without_note"),
    FULL_REPLACES_OTHER_MONTH: t("admin_tax_documents.exception_full_other_month"),
  };

  const exportXlsx = async (reportType: "VAT_SALES" | "STOCK_LEDGER") => {
    try {
      const res = await generate({
        variables: { input: { reportType, format: "XLSX", dateFrom: from, dateTo: to, locationId: locationId ?? null, includeSummary: false } },
      });
      const url = res.data?.bmsGenerateReport?.fileUrl;
      if (url) window.open(url, "_blank");
      message.success(t("admin_tax_documents.export_done"));
    } catch (err: any) {
      message.error(err?.message || t("admin_tax_documents.export_failed"));
    }
  };

  const issueFullInvoice = async (buyer: any) => {
    if (!fullInvoiceSource) return;
    try {
      const result = await issueFull({ variables: { orderId: fullInvoiceSource.orderId, buyer } });
      const issued = result.data?.bmsIssueFullTaxInvoice;
      if (issued?.status !== "ISSUED" && issued?.status !== "ALREADY_ISSUED") {
        const missing = issued?.skus?.length ? `: ${issued.skus.join(", ")}` : "";
        throw new Error(issued?.reason || `${issued?.status || uiText("admin_ui.could_not_issue_the_document_103b3")}${missing}`);
      }
      message.success(t("admin_tax_documents.issue_full_done", { docNo: issued.document?.docNo ?? "" }));
      if (issued.reissuedCreditNotes?.length) {
        message.info(t("admin_tax_documents.credit_reissued", {
          docNos: issued.reissuedCreditNotes.map((note: { docNo: string }) => note.docNo).join(", "),
        }));
      }
      setFullInvoiceSource(null);
      fullInvoiceForm.resetFields();
      if (issued.document?.id) {
        setPrintCopy("ORIGINAL");
        setInvoicePreviewOpen(true);
        await loadFullInvoice({ variables: { documentId: issued.document.id } });
      }
      await Promise.all([summary.refetch(), docs.refetch()]);
    } catch (err: any) {
      message.error(err?.message || t("admin_tax_documents.issue_full_failed"));
    }
  };

  const shownExceptions = s?.exceptions?.length ?? 0;

  return (
    <div>
      <style jsx global>{`
        @media screen and (max-width: 600px) {
          .bms-tax-document-modal [data-print-root] { padding: 8px !important; }
          .bms-tax-document-modal .tax-document-heading { flex-direction: column; gap: 12px !important; }
          .bms-tax-document-modal .tax-document-heading > div { text-align: left !important; }
        }
        @media print {
          @page { size: A4; margin: 12mm; }
          html, body { background: #fff !important; height: auto !important; overflow: visible !important; }
          body > *:not(:has([data-print-root])) { display: none !important; }
          body * { visibility: hidden !important; }
          .ant-modal-root:not(:has([data-print-root])) { display: none !important; }
          [data-print-root], [data-print-root] * { visibility: visible !important; }
          .ant-modal-mask, .bms-tax-document-modal .ant-modal-close,
          .bms-tax-document-modal .ant-modal-header,
          .bms-tax-document-modal .ant-modal-footer { display: none !important; }
          .ant-modal-wrap:has([data-print-root]) { position: static !important; overflow: visible !important; }
          .bms-tax-document-modal { width: 100% !important; max-width: none !important; margin: 0 !important; padding: 0 !important; top: 0 !important; }
          .bms-tax-document-modal .ant-modal-content { padding: 0 !important; box-shadow: none !important; }
          .bms-tax-document-modal .ant-table-content { overflow: visible !important; }
          .bms-tax-document-modal table { width: 100% !important; min-width: 0 !important; }
          [data-print-root] {
            position: static !important;
            width: 100% !important;
            padding: 0 !important;
          }
        }
      `}</style>
      <AdminPageHeader title={t("admin_tax_documents.page_title")}>
        <Button href="/learn/tax-accounting" target="_blank" rel="noopener noreferrer">{t("admin_tax_documents.tax_accounting_guide")}</Button>
        <Select
          allowClear
          value={locationId}
          placeholder={t("admin_tax_documents.all_establishments")}
          style={{ width: isMobile ? "100%" : 240 }}
          onChange={(v) => { setLocationId(v || undefined); setPage(1); }}
          options={establishments.map((e) => ({ value: e.locationId, label: `${placeLabel(e.locationId)} · ${e.name}` }))}
        />
        <DatePicker
          picker="month"
          allowClear={false}
          value={month}
          style={{ width: isMobile ? "100%" : undefined }}
          onChange={(v) => { if (v) { setMonth(v.startOf("month")); setPage(1); } }}
        />
        <Button icon={<ReloadOutlined />} onClick={() => { void summary.refetch(); void docs.refetch(); }}>
          {t("admin_tax_documents.refresh")}
        </Button>
        {can("report.view") && (
          <>
            <Button type="primary" icon={<FileExcelOutlined />} loading={generating} onClick={() => exportXlsx("VAT_SALES")}>
              {t("admin_tax_documents.export_xlsx")}
            </Button>
            <Button target="_blank" rel="noopener noreferrer" href={`/api/bms/reports/tax-print?${new URLSearchParams({reportType:"VAT_SALES",from,to,...(locationId?{locationId}:{})})}`}>
              {t("admin_expenses.print_report")}
            </Button>
            <Button icon={<FileExcelOutlined />} loading={generating} onClick={() => exportXlsx("STOCK_LEDGER")}>
              {t("admin_tax_documents.export_stock_ledger")}
            </Button>
          </>
        )}
      </AdminPageHeader>
      <TaxDocumentControlsPanel month={month.format("YYYY-MM")} locationId={locationId} establishments={establishments} documents={docs.data?.bmsTaxDocumentList?.rows ?? []} onChanged={() => { void docs.refetch(); void summary.refetch(); }} />
      <TaxInvoiceRequestsPanel canIssue={can("tax.document.issue")} onIssued={() => { void docs.refetch(); void summary.refetch(); }}/>

      <Alert
        closable
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message={t("admin_tax_documents.intro_title")}
        description={t("admin_tax_documents.intro_desc")}
      />

      {summary.error && (
        <Alert closable type="error" showIcon style={{ marginBottom: 16 }} message={t("admin_tax_documents.load_error")} description={operatorMessage(summary.error,t)} />
      )}

      {s && !s.vatRegistered && (
        <Alert closable type="warning" showIcon style={{ marginBottom: 16 }} message={t("admin_tax_documents.not_vat_registered")} />
      )}
      {s && s.vatRegistered && !s.sellerTaxId && (
        <Alert closable type="warning" showIcon style={{ marginBottom: 16 }} message={t("admin_tax_documents.missing_tax_id")} />
      )}

      <Row gutter={[16, 16]} style={{ marginBottom: 16 }}>
        <Col xs={12} md={6}><Card><Statistic title={t("admin_tax_documents.kpi_base")} value={s?.grandTotal.base ?? 0} precision={2} suffix="฿" /></Card></Col>
        <Col xs={12} md={6}><Card><Statistic title={t("admin_tax_documents.kpi_vat")} value={s?.grandTotal.vat ?? 0} precision={2} suffix="฿" /></Card></Col>
        <Col xs={12} md={6}><Card><Statistic title={t("admin_tax_documents.kpi_exempt")} value={s?.grandTotal.exempt ?? 0} precision={2} suffix="฿" /></Card></Col>
        <Col xs={12} md={6}><Card><Statistic title={t("admin_tax_documents.kpi_documents")} value={s?.grandTotal.documentCount ?? 0} /></Card></Col>
      </Row>

      <Card
        title={t("admin_tax_documents.exceptions_title")}
        style={{ marginBottom: 16 }}
        extra={exceptionTotal === 0
          ? <Tag color="green">{t("admin_tax_documents.exceptions_none")}</Tag>
          : <Tag color="red">{t("admin_tax_documents.exceptions_count", { count: exceptionTotal })}</Tag>}
      >
        {counts && (
          <Space wrap style={{ marginBottom: 12 }}>
            <Tag color={counts.paidWithoutTaxDocument ? "red" : "default"}>
              {exceptionLabel.PAID_WITHOUT_TAX_DOCUMENT}: {counts.paidWithoutTaxDocument}
            </Tag>
            <Tag color={counts.returnWithoutCreditNote ? "red" : "default"}>
              {exceptionLabel.RETURN_WITHOUT_CREDIT_NOTE}: {counts.returnWithoutCreditNote}
            </Tag>
          </Space>
        )}
        {exceptionTotal > shownExceptions && (
          <Alert closable type="warning" showIcon style={{ marginBottom: 12 }}
            message={t("admin_tax_documents.exceptions_truncated", { shown: shownExceptions, total: exceptionTotal })} />
        )}
        {shownExceptions === 0 ? (
          <Empty description={t("admin_tax_documents.exceptions_empty")} />
        ) : (
          <Table
            size="small"
            rowKey={(r: any) => `${r.kind}:${r.orderId}:${r.reference ?? ""}`}
            dataSource={s?.exceptions ?? []}
            pagination={{ pageSize: 10 }}
            scroll={{ x: true }}
            columns={[
              { title: t("admin_tax_documents.col_issue"), dataIndex: "kind", render: (k: string) => exceptionLabel[k] ?? k },
              { title: t("admin_tax_documents.col_date"), dataIndex: "at", render: (v: string) => dayjs(v).format("DD/MM/YYYY") },
              { title: t("admin_tax_documents.col_establishment"), dataIndex: "locationId", render: (v: string) => placeLabel(v) },
              { title: t("admin_tax_documents.col_order"), dataIndex: "orderId", render: (v: string) => <Typography.Text code copyable>{v.slice(0, 8)}</Typography.Text> },
              { title: t("admin_tax_documents.col_reference"), dataIndex: "reference", render: (v: string | null) => v ?? "—" },
              { title: t("admin_tax_documents.col_amount"), dataIndex: "amount", align: "right" as const, render: baht },
              { title: t("admin_tax_documents.col_detail"), dataIndex: "detail", render: (v: string | null) => v ?? "" },
              {
                title: t("admin_tax_documents.col_action"),
                key: "action",
                render: (_: unknown, row: any) => can("tax.document.issue") && row.kind === "PAID_WITHOUT_TAX_DOCUMENT"
                  ? <Button size="small" onClick={() => {
                    setFullInvoiceSource({ orderId: row.orderId, docNo: null });
                    fullInvoiceForm.setFieldsValue({ buyerType: "COMPANY", branchCode: "00000" });
                  }}>{t("admin_tax_documents.issue_full")}</Button>
                  : null,
              },
            ]}
          />
        )}
      </Card>

      {(s?.totals?.length ?? 0) > 1 && (
        <Card title={t("admin_tax_documents.by_establishment")} style={{ marginBottom: 16 }}>
          <Table
            size="small"
            rowKey="locationId"
            pagination={false}
            dataSource={s?.totals ?? []}
            scroll={{ x: true }}
            columns={[
              { title: t("admin_tax_documents.col_establishment"), dataIndex: "locationId", render: (v: string) => placeLabel(v) },
              { title: t("admin_tax_documents.col_documents"), dataIndex: "documentCount", align: "right" as const },
              { title: t("admin_tax_documents.col_base"), dataIndex: "base", align: "right" as const, render: baht },
              { title: t("admin_tax_documents.col_exempt"), dataIndex: "exempt", align: "right" as const, render: baht },
              { title: t("admin_tax_documents.col_vat"), dataIndex: "vat", align: "right" as const, render: baht },
            ]}
          />
        </Card>
      )}

      <Card
        title={t("admin_tax_documents.documents_title")}
        extra={
          <Space wrap>
            <Select
              allowClear
              value={docType}
              placeholder={t("admin_tax_documents.all_types")}
              style={{ width: 200 }}
              onChange={(v) => { setDocType(v || undefined); setPage(1); }}
              options={Object.entries(kindLabel).map(([value, label]) => ({ value, label }))}
            />
            <Input.Search
              allowClear
              placeholder={t("admin_tax_documents.search_placeholder")}
              style={{ width: isMobile ? "100%" : 240 }}
              onSearch={(v) => { setSearch(v); setPage(1); }}
            />
            <Space>
              <Switch checked={includeCancelled} onChange={(v) => { setIncludeCancelled(v); setPage(1); }} />
              <span>{t("admin_tax_documents.include_cancelled")}</span>
            </Space>
          </Space>
        }
      >
        {docs.error && <Alert closable type="error" showIcon message={operatorMessage(docs.error,t)} style={{ marginBottom: 12 }} />}
        <Table
          size="small"
          rowKey="id"
          loading={docs.loading}
          dataSource={docs.data?.bmsTaxDocumentList?.rows ?? []}
          scroll={{ x: true }}
          pagination={{
            current: page,
            pageSize: PAGE_SIZE,
            total: docs.data?.bmsTaxDocumentList?.total ?? 0,
            showSizeChanger: false,
            onChange: setPage,
          }}
          columns={[
            { title: t("admin_tax_documents.col_date"), dataIndex: "issueDate", render: (v: string) => dayjs(v).format("DD/MM/YYYY") },
            { title: t("admin_tax_documents.col_doc_no"), dataIndex: "docNo", render: (v: string) => <Typography.Text code>{v}</Typography.Text> },
            {
              title: t("admin_tax_documents.col_type"), dataIndex: "docType",
              render: (v: string, r: any) => (
                <Space size={4} wrap>
                  <Tag color={v === "CREDIT_NOTE" ? "orange" : v === "FULL" ? "blue" : "default"}>{kindLabel[v] ?? v}</Tag>
                  {r.cancelledAt && <Tag color="red" title={r.cancelledReason ?? undefined}>{t("admin_tax_documents.cancelled")}</Tag>}
                </Space>
              ),
            },
            { title: t("admin_tax_documents.col_establishment"), dataIndex: "locationId", render: (v: string) => placeLabel(v) },
            { title: t("admin_tax_documents.col_device"), dataIndex: "deviceCode", render: (v: string | null) => v ?? "—" },
            {
              title: t("admin_tax_documents.col_buyer"), dataIndex: "buyerName",
              render: (v: string | null, r: any) => v ? <span>{v}{r.buyerTaxId ? <><br /><Typography.Text type="secondary">{r.buyerTaxId}</Typography.Text></> : null}</span> : "—",
            },
            { title: t("admin_tax_documents.col_reference"), dataIndex: "referenceDocNo", render: (v: string | null) => v ?? "—" },
            { title: t("admin_tax_documents.col_base"), dataIndex: "base", align: "right" as const, render: baht },
            { title: t("admin_tax_documents.col_vat"), dataIndex: "vat", align: "right" as const, render: baht },
            { title: t("admin_tax_documents.col_total"), dataIndex: "total", align: "right" as const, render: baht },
            ...[{
              title: t("admin_tax_documents.col_action"),
              key: "action",
              fixed: "right" as const,
              render: (_: unknown, row: any) => <Space size="small">
                {row.docType === "FULL" && <Button size="small" icon={<EyeOutlined />} onClick={() => {
                  setPrintCopy("ORIGINAL");
                  setInvoicePreviewOpen(true);
                  void loadFullInvoice({ variables: { documentId: row.id } });
                }}>{t("admin_tax_documents.view_full")}</Button>}
                {row.docType === "CREDIT_NOTE" && <Button size="small" icon={<EyeOutlined />} onClick={() => {
                  setPrintCopy("ORIGINAL");
                  setCreditPreviewOpen(true);
                  void loadCreditNote({ variables: { documentId: row.id } });
                }}>{t("admin_tax_documents.view_credit_note")}</Button>}
                {can("tax.document.issue") && row.docType === "ABBREVIATED" && !row.cancelledAt
                  ? <Button size="small" onClick={() => {
                    setFullInvoiceSource({ orderId: row.orderId, docNo: row.docNo });
                    fullInvoiceForm.setFieldsValue({ buyerType: "COMPANY", branchCode: "00000" });
                  }}>{t("admin_tax_documents.issue_full")}</Button>
                  : null}
              </Space>,
            }],
          ]}
        />
      </Card>

      <Modal
        open={Boolean(fullInvoiceSource)}
        title={t("admin_tax_documents.issue_full_title")}
        okText={t("admin_tax_documents.issue_full_confirm")}
        cancelText={t("admin_tax_documents.issue_full_cancel")}
        confirmLoading={issuingFull}
        onCancel={() => { setFullInvoiceSource(null); fullInvoiceForm.resetFields(); }}
        onOk={() => fullInvoiceForm.submit()}
        destroyOnClose
      >
        <Alert
          closable
          type="warning"
          showIcon
          style={{ marginBottom: 16 }}
          message={t("admin_tax_documents.issue_full_warning")}
          description={fullInvoiceSource?.docNo
            ? t("admin_tax_documents.issue_full_warning_desc", { docNo: fullInvoiceSource.docNo })
            : t("admin_tax_documents.issue_full_warning_no_abbreviated")}
        />
        <Form form={fullInvoiceForm} layout="vertical" onFinish={(values) => void issueFullInvoice({
          ...values,
          taxId: values.taxId?.trim() || null,
          // บุคคลธรรมดาไม่มีสาขา — ไม่ส่งค่าที่ฟอร์มตั้งไว้ตอนเลือกนิติบุคคล
          branchCode: (values.vatRegistered ?? values.buyerType === "COMPANY") ? values.branchCode : null,
        })}>
          <Form.Item name="vatRegistered" label={t("admin_tax_documents.buyer_vat_registered")}><Radio.Group options={[{ label: t("admin_tax_documents.vat_yes"), value: true }, { label: t("admin_tax_documents.vat_no"), value: false }]} /></Form.Item>
          <Form.Item name="buyerType" label={t("admin_tax_documents.buyer_type")} rules={[{ required: true }]}>
            <Radio.Group>
              <Radio.Button value="COMPANY">{t("admin_tax_documents.buyer_type_company")}</Radio.Button>
              <Radio.Button value="INDIVIDUAL">{t("admin_tax_documents.buyer_type_individual")}</Radio.Button>
            </Radio.Group>
          </Form.Item>
          <Form.Item name="name" label={t("admin_tax_documents.buyer_name")} rules={[{ required: true }]}>
            <Input maxLength={200} />
          </Form.Item>
          <Row gutter={12}>
            <Col span={buyerVat ? 16 : 24}>
              <Form.Item
                name="taxId"
                label={buyerVat ? t("admin_tax_documents.buyer_tax_id") : t("admin_tax_documents.buyer_tax_id_optional")}
                extra={buyerVat ? undefined : t("admin_tax_documents.buyer_tax_id_optional_hint")}
                rules={[
                  { required: buyerVat },
                  { validator: (_, value) => !value || isValidThaiTaxId(String(value))
                      ? Promise.resolve()
                      : Promise.reject(new Error(t("admin_tax_documents.buyer_tax_id_invalid"))) },
                ]}
              >
                <Input maxLength={13} inputMode="numeric" />
              </Form.Item>
            </Col>
            {buyerVat && <Col span={8}>
              <Form.Item name="branchCode" label={t("admin_tax_documents.buyer_branch_code")} rules={[
                { required: true },
                { pattern: /^\d{5}$/, message: t("admin_tax_documents.buyer_branch_invalid") },
              ]}>
                <Input maxLength={5} inputMode="numeric" />
              </Form.Item>
            </Col>}
          </Row>
          <Form.Item name="address" label={t("admin_tax_documents.buyer_address")} rules={[{ required: true }]}>
            <Input.TextArea rows={3} maxLength={500} />
          </Form.Item>
          <ThaiAddressFields form={fullInvoiceForm} />
          <Form.Item name="phone" label={t("admin_tax_documents.buyer_phone")}>
            <Input maxLength={30} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        open={invoicePreviewOpen}
        className="bms-tax-document-modal"
        width={900}
        title={t("admin_tax_documents.full_preview_title")}
        onCancel={() => setInvoicePreviewOpen(false)}
        destroyOnClose
        footer={[
          <Segmented key="copy" value={printCopy} onChange={(value) => setPrintCopy(value as TaxPrintCopy)}
            options={[
              { label: taxPrintCopyLabel("ORIGINAL"), value: "ORIGINAL" },
              { label: taxPrintCopyLabel("COPY"), value: "COPY" },
            ]} style={{ float: "left" }} />,
          <Button key="close" onClick={() => setInvoicePreviewOpen(false)}>{t("admin_tax_documents.issue_full_cancel")}</Button>,
          <Button key="print" type="primary" icon={<PrinterOutlined />} disabled={fullInvoice.loading || Boolean(fullInvoice.error) || !fullInvoice.data?.bmsFullTaxInvoiceView}
            onClick={() => window.print()}>{t("admin_tax_documents.print_full")}</Button>,
        ]}
      >
        {fullInvoice.loading ? <Typography.Text>{t("admin_tax_documents.loading_full")}</Typography.Text> : (() => {
          if (fullInvoice.error) return <Alert closable type="error" showIcon message={operatorMessage(fullInvoice.error,t)} />;
          const invoice = fullInvoice.data?.bmsFullTaxInvoiceView;
          if (!invoice) return <Empty description={t("admin_tax_documents.full_not_found")} />;
          const sellerIdentity = taxIdentityLine(invoice.seller.taxId, invoice.seller.branchCode);
          const buyerIdentity = taxIdentityLine(invoice.buyer.taxId, invoice.buyer.branchCode);
          return <div data-print-root style={{ color: "#111", background: "#fff", padding: 24 }}>
            <div className="tax-document-heading" style={{ display: "flex", justifyContent: "space-between", gap: 24, marginBottom: 20 }}>
              <div>
                <Typography.Title level={3} style={{ margin: 0 }}>{t("admin_tax_documents.full_document_title")}</Typography.Title>
                <div>{invoice.seller.name}</div><div>{invoice.seller.address}</div>
                {sellerIdentity && <div>{sellerIdentity}</div>}
                {invoice.seller.phone && <div>{t("admin_tax_documents.buyer_phone")}: {invoice.seller.phone}</div>}
              </div>
              <div style={{ textAlign: "right" }}>
                <div style={{ fontSize: 18, fontWeight: 700, border: "1px solid #111", padding: "2px 12px", display: "inline-block", marginBottom: 6 }}>
                  {taxPrintCopyLabel(printCopy)}
                </div>
                <div><b>{t("admin_tax_documents.document_no")}</b> {invoice.docNo}</div>
                <div><b>{t("admin_tax_documents.col_date")}</b> {formatTaxDate(invoice.issueDate, invoice.calendarEra)}</div>
                {invoice.replacesDocNo && <div>{t("admin_tax_documents.replaces_abbreviated")} {invoice.replacesDocNo}</div>}
              </div>
            </div>
            <Card size="small" style={{ marginBottom: 16 }}>
              <b>{t("admin_tax_documents.buyer_section")}</b>
              <div>{invoice.buyer.name}</div><div>{invoice.buyer.address}</div>
              {buyerIdentity && <div>{buyerIdentity}</div>}
              {invoice.buyer.phone && <div>{t("admin_tax_documents.buyer_phone")}: {invoice.buyer.phone}</div>}
            </Card>
            <Table size="small" rowKey="key" pagination={false} dataSource={invoice.lines.map((line: any, index: number) => ({ ...line, key: index }))} scroll={{ x: 560 }}
              columns={[
                { title: t("admin_tax_documents.line_no"), render: (_: unknown, __: unknown, index: number) => index + 1, width: 60 },
                { title: t("admin_tax_documents.line_item"), render: (_: unknown, line: any) => `${line.name}${line.size && line.size !== "-" ? ` (${line.size})` : ""}` },
                { title: t("admin_tax_documents.line_qty"), dataIndex: "qty", align: "right" as const },
                { title: t("admin_tax_documents.line_unit"), dataIndex: "unit" },
                { title: t("admin_tax_documents.line_unit_price"), dataIndex: "unitPrice", align: "right" as const, render: baht },
                { title: t("admin_tax_documents.col_amount"), dataIndex: "amount", align: "right" as const, render: baht },
              ]} />
            <div style={{ marginLeft: "auto", width: 360, maxWidth: "100%", marginTop: 16 }}>
              <div style={{ display: "flex", justifyContent: "space-between" }}><span>{t("admin_tax_documents.subtotal")}</span><span>{baht(invoice.subtotal)}</span></div>
              {invoice.discount > 0 && <div style={{ display: "flex", justifyContent: "space-between" }}><span>{t("admin_tax_documents.discount")}</span><span>-{baht(invoice.discount)}</span></div>}
              {invoice.shipping > 0 && <div style={{ display: "flex", justifyContent: "space-between" }}><span>{t("admin_tax_documents.shipping")}</span><span>{baht(invoice.shipping)}</span></div>}
              <div style={{ display: "flex", justifyContent: "space-between" }}><span>{t("admin_tax_documents.net_before_vat")}</span><span>{baht(invoice.netBeforeVat)}</span></div>
              {invoice.exemptAmount > 0 && <div style={{ display: "flex", justifyContent: "space-between" }}><span>{t("admin_tax_documents.exempt_amount")}</span><span>{baht(invoice.exemptAmount)}</span></div>}
              <div style={{ display: "flex", justifyContent: "space-between" }}><span>VAT {invoice.vatRate}%</span><span>{baht(invoice.vatAmount)}</span></div>
              {invoice.roundingAmount !== 0 && <div style={{ display: "flex", justifyContent: "space-between" }}><span>{t("admin_tax_documents.rounding")}</span><span>{baht(invoice.roundingAmount)}</span></div>}
              <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700, borderTop: "1px solid #111", paddingTop: 8 }}><span>{t("admin_tax_documents.grand_total")}</span><span>{baht(invoice.grandTotal)}</span></div>
            </div>
            <div style={{ marginTop: 16, textAlign: "center" }}>({invoice.amountText})</div>
          </div>;
        })()}
      </Modal>
      <Modal
        open={creditPreviewOpen}
        className="bms-tax-document-modal"
        width={900}
        title={t("admin_tax_documents.credit_preview_title")}
        onCancel={() => setCreditPreviewOpen(false)}
        destroyOnClose
        footer={[
          <Segmented key="copy" value={printCopy} onChange={(value) => setPrintCopy(value as TaxPrintCopy)}
            options={[
              { label: taxPrintCopyLabel("ORIGINAL"), value: "ORIGINAL" },
              { label: taxPrintCopyLabel("COPY"), value: "COPY" },
            ]} style={{ float: "left" }} />,
          <Button key="close" onClick={() => setCreditPreviewOpen(false)}>{t("admin_tax_documents.issue_full_cancel")}</Button>,
          <Button key="print" type="primary" icon={<PrinterOutlined />}
            disabled={creditNote.loading || Boolean(creditNote.error) || !creditNote.data?.bmsCreditNoteView || Boolean(creditNote.data?.bmsCreditNoteView?.cancelledAt)}
            onClick={() => window.print()}>{t("admin_tax_documents.print_credit")}</Button>,
        ]}
      >
        {creditNote.loading ? <Typography.Text>{t("admin_tax_documents.loading_credit")}</Typography.Text> : (() => {
          if (creditNote.error) return <Alert closable type="error" showIcon message={operatorMessage(creditNote.error,t)} />;
          const note = creditNote.data?.bmsCreditNoteView;
          if (!note) return <Empty description={t("admin_tax_documents.credit_not_found")} />;
          // ใบที่ถูกยกเลิกไม่มีผลทางภาษี — ไม่เรนเดอร์เป็นเอกสารที่พิมพ์ได้
          if (note.cancelledAt) {
            return <Alert closable type="error" showIcon message={t("admin_tax_documents.credit_cancelled")} description={note.cancelledReason ?? undefined} />;
          }
          const sellerIdentity = taxIdentityLine(note.seller.taxId, note.seller.branchCode);
          const buyerIdentity = note.buyer ? taxIdentityLine(note.buyer.taxId, note.buyer.branchCode) : null;
          const total = (label: string, value: string, strong = false) => (
            <div style={{ display: "flex", justifyContent: "space-between", fontWeight: strong ? 700 : undefined }}>
              <span>{label}</span><span>{value}</span>
            </div>
          );
          return <div data-print-root style={{ color: "#111", background: "#fff", padding: 24 }}>
            <div className="tax-document-heading" style={{ display: "flex", justifyContent: "space-between", gap: 24, marginBottom: 20 }}>
              <div>
                <Typography.Title level={3} style={{ margin: 0 }}>{t("admin_tax_documents.credit_document_title")}</Typography.Title>
                <div>{note.seller.name}</div><div>{note.seller.address}</div>
                {sellerIdentity && <div>{sellerIdentity}</div>}
                {note.seller.phone && <div>{t("admin_tax_documents.buyer_phone")}: {note.seller.phone}</div>}
              </div>
              <div style={{ textAlign: "right" }}>
                <div style={{ fontSize: 18, fontWeight: 700, border: "1px solid #111", padding: "2px 12px", display: "inline-block", marginBottom: 6 }}>
                  {taxPrintCopyLabel(printCopy)}
                </div>
                <div><b>{t("admin_tax_documents.document_no")}</b> {note.docNo}</div>
                <div><b>{t("admin_tax_documents.col_date")}</b> {formatTaxDate(note.issueDate, note.calendarEra)}</div>
                <div>
                  {t("admin_tax_documents.credit_original_doc")} {note.original.docNo}
                  {note.original.docType === "ABBREVIATED" ? ` ${t("admin_tax_documents.credit_original_abbreviated")}` : ""}
                </div>
                <div>{t("admin_tax_documents.credit_original_date")} {formatTaxDate(note.original.issueDate, note.calendarEra)}</div>
                {note.replacesDocNo && <div>{t("admin_tax_documents.credit_replaces")} {note.replacesDocNo}</div>}
              </div>
            </div>
            <Card size="small" style={{ marginBottom: 16 }}>
              <b>{t("admin_tax_documents.buyer_section")}</b>
              {note.buyer ? <>
                <div>{note.buyer.name}</div>
                {note.buyer.address && <div>{note.buyer.address}</div>}
                {buyerIdentity && <div>{buyerIdentity}</div>}
                {note.buyer.phone && <div>{t("admin_tax_documents.buyer_phone")}: {note.buyer.phone}</div>}
              </> : <div>{t("admin_tax_documents.credit_buyer_unknown")}</div>}
            </Card>
            <div style={{ marginBottom: 12 }}><b>{t("admin_tax_documents.credit_reason")}:</b> {note.reason}</div>
            {note.lines.length > 0 ? (
              <Table size="small" rowKey="key" pagination={false} dataSource={note.lines.map((line: any, index: number) => ({ ...line, key: index }))} scroll={{ x: 480 }}
                title={() => <b>{t("admin_tax_documents.credit_lines")}</b>}
                columns={[
                  { title: t("admin_tax_documents.line_no"), render: (_: unknown, __: unknown, index: number) => index + 1, width: 60 },
                  { title: t("admin_tax_documents.line_item"), render: (_: unknown, line: any) => `${line.name}${line.size && line.size !== "-" ? ` (${line.size})` : ""}` },
                  { title: t("admin_tax_documents.line_qty"), dataIndex: "qty", align: "right" as const },
                  { title: t("admin_tax_documents.line_unit"), dataIndex: "unit" },
                  { title: t("admin_tax_documents.col_amount"), dataIndex: "amount", align: "right" as const, render: baht },
                ]}
                summary={() => note.lineAdjustment !== 0 ? (
                  <Table.Summary.Row>
                    <Table.Summary.Cell index={0} colSpan={4}>{t("admin_tax_documents.credit_line_adjustment")}</Table.Summary.Cell>
                    <Table.Summary.Cell index={1} align="right">{baht(note.lineAdjustment)}</Table.Summary.Cell>
                  </Table.Summary.Row>
                ) : null} />
            ) : <Typography.Text type="secondary">{t("admin_tax_documents.credit_lines_unavailable")}</Typography.Text>}
            <div style={{ marginLeft: "auto", width: 420, maxWidth: "100%", marginTop: 16 }}>
              {total(t("admin_tax_documents.credit_original_value"), baht(note.originalValue))}
              {note.previouslyCredited !== 0 && total(t("admin_tax_documents.credit_previously"), baht(-note.previouslyCredited))}
              {total(t("admin_tax_documents.credit_correct_value"), baht(note.correctValue))}
              {total(t("admin_tax_documents.credit_difference_before_vat"), baht(note.differenceBeforeVat))}
              {note.exemptAmount > 0 && total(t("admin_tax_documents.credit_exempt"), baht(note.exemptAmount))}
              {total(`${t("admin_tax_documents.credit_vat")} ${note.vatRate}%`, baht(note.vatAmount))}
              {note.roundingAmount !== 0 && total(t("admin_tax_documents.credit_rounding"), baht(note.roundingAmount))}
              <div style={{ borderTop: "1px solid #111", paddingTop: 8 }}>
                {total(t("admin_tax_documents.credit_difference"), baht(note.difference), true)}
              </div>
            </div>
            <div style={{ marginTop: 16, textAlign: "center" }}>({note.amountText})</div>
          </div>;
        })()}
      </Modal>
    </div>
  );
}
