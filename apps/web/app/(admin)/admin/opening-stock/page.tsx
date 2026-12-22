"use client";

// ยอดตั้งต้นก่อนเริ่มใช้ระบบ (10.177)
//
// หน้านี้ไม่คำนวณสต็อกเอง: ส่งแถวไปให้ server ตรวจ แล้วลงบัญชีทั้งใบหรือไม่ลงเลย
// ถ้าผลการส่งไม่ชัดเจน (เน็ต/เซิร์ฟเวอร์หลุดกลางทาง) จะไม่ขึ้นว่าสำเร็จ — กดซ้ำด้วยข้อมูลเดิม
// จะใช้คีย์เดิมและได้ผลของครั้งแรกกลับมา
import { DeleteOutlined, DownloadOutlined, PlusOutlined, ReloadOutlined, UploadOutlined } from "@ant-design/icons";
import { Alert, Button, Card, Empty, Form, Input, InputNumber, Modal, Select, Space, Table, Tag, Typography, Upload, message } from "antd";
import { useCallback, useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { useBmsPermissions } from "@/app/hooks/useBmsPermissions";
import AdminPageHeader from "@/components/admin/AdminPageHeader";
import type { OpeningCandidate, OpeningDocument, OpeningDocumentLine, OpeningLineCheck } from "@/lib/bms/openingStock";
import { OPENING_STOCK_MAX_LINES, OpeningStockFileError, type OpeningStockLineInput } from "@/lib/bms/openingStockTemplate";
import { buildOpeningStockWorkbook, parseOpeningStockWorkbook } from "@/lib/bms/openingStockWorkbook";
import { useI18n } from "@/lib/i18nContext";

const ENDPOINT = "/api/bms/inventory/opening-stock";
const PENDING_KEY = "bms:opening-stock:pending";
const MAX_FILE_BYTES = 5 * 1024 * 1024;

type Location = { id: string; name: string; code: string; active: boolean };
type Row = {
  key: number; sku: string; size: string; qty: number | null; lotNo: string; expiryDate: string;
  productName?: string | null; baseUnit?: string | null; issue?: string | null;
};

let nextKey = 1;
const emptyRow = (): Row => ({ key: nextKey++, sku: "", size: "", qty: null, lotNo: "", expiryDate: "" });
const isBlank = (row: Row) => !row.sku.trim() && row.qty === null;

async function digest(value: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export default function OpeningStockPage() {
  const { t, lang } = useI18n();
  const { can, loading: permsLoading } = useBmsPermissions();
  const allowed = can("inventory.count.apply");
  const [form] = Form.useForm<{ locationId: string; cutoffDate: string; evidence: string }>();
  const locationId = Form.useWatch("locationId", form);
  const [documents, setDocuments] = useState<OpeningDocument[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [rows, setRows] = useState<Row[]>(() => [emptyRow()]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState(false);
  const [notice, setNotice] = useState<{ type: "success" | "warning" | "error"; text: string } | null>(null);
  const [detail, setDetail] = useState<{ document: OpeningDocument; lines: OpeningDocumentLine[] | null } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch(ENDPOINT, { cache: "no-store" });
      if (!response.ok) throw new Error();
      const body = await response.json();
      setDocuments(body.documents ?? []);
      const active = ((body.locations ?? []) as Location[]).filter((location) => location.active);
      setLocations(active);
      if (active.length === 1 && !form.getFieldValue("locationId")) form.setFieldsValue({ locationId: active[0].id });
    } catch {
      setNotice({ type: "error", text: t("admin_opening_stock.load_failed") });
    } finally {
      setLoading(false);
    }
  }, [form, t]);

  useEffect(() => { if (allowed) void load(); }, [allowed, load]);

  const edit = (key: number, patch: Partial<Row>) => {
    setChecked(false);
    setRows((current) => current.map((row) => row.key === key
      ? { ...row, issue: null, ...("sku" in patch ? { productName: null, baseUnit: null } : {}), ...patch } : row));
  };
  const filled = useMemo(() => rows.filter((row) => !isBlank(row)), [rows]);
  const problems = filled.filter((row) => row.issue).length;
  const issueText = (issue: string) => t(`admin_opening_stock.issue_${issue.toLowerCase()}`);

  async function candidates(): Promise<OpeningCandidate[] | null> {
    if (!locationId) {
      message.info(t("admin_opening_stock.pick_branch_first"));
      return null;
    }
    const response = await fetch(`${ENDPOINT}?candidatesFor=${encodeURIComponent(locationId)}`, { cache: "no-store" }).catch(() => null);
    const body = response?.ok ? await response.json().catch(() => null) : null;
    if (!body) {
      message.error(t("admin_opening_stock.load_failed"));
      return null;
    }
    if (body.truncated) message.warning(t("admin_opening_stock.candidates_truncated", { max: OPENING_STOCK_MAX_LINES }));
    return body.items;
  }

  async function fillFromCatalog() {
    const items = await candidates();
    if (!items) return;
    if (!items.length) {
      message.info(t("admin_opening_stock.no_candidates"));
      return;
    }
    const have = new Set(filled.map((row) => `${row.sku.trim()}\u0000${row.size.trim().toUpperCase()}`));
    setChecked(false);
    setRows([...filled, ...items.filter((item) => !have.has(`${item.sku}\u0000${item.size.toUpperCase()}`))
      .map((item) => ({ ...emptyRow(), sku: item.sku, size: item.size, productName: item.productName, baseUnit: item.baseUnit }))]);
  }

  async function downloadTemplate() {
    const items = await candidates();
    if (items) XLSX.writeFile(buildOpeningStockWorkbook(items), "bms_opening_stock.xlsx");
  }

  async function readFile(file: File) {
    try {
      if (file.size > MAX_FILE_BYTES) throw new Error(t("admin_opening_stock.file_too_large"));
      const lines = parseOpeningStockWorkbook(XLSX.read(await file.arrayBuffer(), { type: "array", raw: true }));
      setChecked(false);
      setNotice(null);
      setRows(lines.map((line) => ({
        key: nextKey++, sku: line.sku, size: line.size ?? "", qty: Number.isFinite(line.qty) ? line.qty : null,
        lotNo: line.lotNo ?? "", expiryDate: line.expiryDate ?? "",
        issue: Number.isFinite(line.qty) ? null : "QTY_INVALID",
      })));
    } catch (error: any) {
      setNotice({
        type: "error",
        text: error instanceof OpeningStockFileError
          ? t(`admin_opening_stock.file_${error.code.toLowerCase()}`, { detail: error.detail, max: OPENING_STOCK_MAX_LINES })
          : error?.message || t("admin_opening_stock.file_empty_file"),
      });
    }
    return false;
  }

  /** Rows left without a quantity were not counted; they are never sent as zero. */
  function requestLines(): OpeningStockLineInput[] | null {
    const counted = filled.filter((row) => row.qty !== null || !row.productName);
    if (!counted.length || counted.length > OPENING_STOCK_MAX_LINES) {
      setNotice({ type: "warning", text: t(counted.length ? "admin_opening_stock.reason_too_many_lines" : "admin_opening_stock.reason_no_lines", { max: OPENING_STOCK_MAX_LINES }) });
      return null;
    }
    setRows(counted);
    return counted.map((row) => ({
      sku: row.sku, size: row.size || null, qty: row.qty ?? 0, lotNo: row.lotNo || null, expiryDate: row.expiryDate || null,
    }));
  }

  function showChecks(lines: OpeningLineCheck[]) {
    setRows(lines.map((line) => ({
      key: nextKey++, sku: line.sku, size: line.size, qty: Number.isFinite(line.qty) ? line.qty : null,
      lotNo: line.lotNo ?? "", expiryDate: line.expiryDate ?? "",
      productName: line.productName, baseUnit: line.baseUnit, issue: line.issue,
    })));
  }

  async function send(action: "preview" | "post") {
    const header = await form.validateFields().catch(() => null);
    const lines = header && requestLines();
    if (!header || !lines) return;
    setBusy(true);
    setNotice(null);
    const payload = { action, ...header, evidence: header.evidence.trim(), lines };
    let idempotencyKey: string | undefined;
    if (action === "post") {
      const hash = await digest(JSON.stringify(payload));
      const saved = JSON.parse(sessionStorage.getItem(PENDING_KEY) ?? "null") as { hash: string; key: string } | null;
      idempotencyKey = saved?.hash === hash ? saved.key : crypto.randomUUID();
      sessionStorage.setItem(PENDING_KEY, JSON.stringify({ hash, key: idempotencyKey }));
    }
    try {
      const response = await fetch(ENDPOINT, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...payload, idempotencyKey }),
      });
      const body = await response.json().catch(() => null);
      // Only a clear refusal proves nothing was written. Anything else keeps the key for a retry.
      if (response.status >= 400 && response.status < 500 && ![408, 429].includes(response.status)) sessionStorage.removeItem(PENDING_KEY);
      if (body?.status === "INVALID") {
        setNotice({ type: "error", text: t(`admin_opening_stock.reason_${String(body.reason).toLowerCase()}`, { max: OPENING_STOCK_MAX_LINES }) });
      } else if (body?.status === "CHECKED" || body?.status === "LINES_REJECTED") {
        showChecks(body.lines);
        const ready = body.status === "CHECKED" && body.ready;
        setChecked(ready);
        setNotice(ready
          ? { type: "success", text: t("admin_opening_stock.check_ready", { lines: body.lines.length, units: Number(body.units).toLocaleString() }) }
          : { type: "warning", text: t("admin_opening_stock.check_problems", { n: body.lines.filter((line: OpeningLineCheck) => line.issue).length }) });
      } else if (body?.status === "POSTED") {
        sessionStorage.removeItem(PENDING_KEY);
        setRows([emptyRow()]);
        setChecked(false);
        form.setFieldsValue({ evidence: "" });
        setNotice({ type: "success", text: t("admin_opening_stock.posted", { no: body.openingNo, lines: body.lineCount, units: Number(body.units).toLocaleString() }) });
        await load();
      } else if (body?.status === "IDEMPOTENCY_CONFLICT") {
        setNotice({ type: "warning", text: t("admin_opening_stock.conflict") });
        await load();
      } else if (response.status === 401 || response.status === 403) {
        setNotice({ type: "error", text: t("admin_opening_stock.no_permission") });
      } else {
        throw new Error();
      }
    } catch {
      setNotice({ type: "error", text: t(action === "post" ? "admin_opening_stock.result_unknown" : "admin_opening_stock.server_unreachable") });
    } finally {
      setBusy(false);
    }
  }

  function confirmPost() {
    const branch = locations.find((location) => location.id === locationId)?.name ?? "";
    Modal.confirm({
      title: t("admin_opening_stock.confirm_title"),
      content: t("admin_opening_stock.confirm_text", {
        branch, lines: filled.length, units: filled.reduce((sum, row) => sum + (row.qty ?? 0), 0).toLocaleString(),
      }),
      okText: t("admin_opening_stock.btn_post"),
      cancelText: t("common.cancel"),
      onOk: () => send("post"),
    });
  }

  async function openDetail(document: OpeningDocument) {
    setDetail({ document, lines: null });
    const response = await fetch(`${ENDPOINT}?id=${encodeURIComponent(document.id)}`, { cache: "no-store" }).catch(() => null);
    const body = response?.ok ? await response.json().catch(() => null) : null;
    if (!body) {
      setDetail(null);
      message.error(t("admin_opening_stock.load_failed"));
      return;
    }
    setDetail((current) => current?.document.id === document.id ? { document, lines: body.lines } : current);
  }

  if (!permsLoading && !allowed) {
    return <Alert closable type="error" showIcon message={t("admin_opening_stock.no_permission")} />;
  }

  return (
    <Space direction="vertical" size="large" style={{ width: "100%" }}>
      <AdminPageHeader title={t("admin_nav.opening_stock")}>
        <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>{t("admin_opening_stock.btn_refresh")}</Button>
      </AdminPageHeader>
      <Alert closable type="info" showIcon message={t("admin_opening_stock.intro")} description={t("admin_opening_stock.intro_desc")} />

      <Card title={t("admin_opening_stock.new_title")}>
        <Form form={form} layout="vertical" onValuesChange={() => setChecked(false)}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "0 16px" }}>
            <Form.Item name="locationId" label={t("admin_opening_stock.field_branch")} rules={[{ required: true, message: t("admin_opening_stock.pick_branch_first") }]}>
              <Select options={locations.map((location) => ({ value: location.id, label: `${location.name} (${location.code})` }))} />
            </Form.Item>
            <Form.Item name="cutoffDate" label={t("admin_opening_stock.field_cutoff")} extra={t("admin_opening_stock.field_cutoff_hint")} rules={[{ required: true, message: t("admin_opening_stock.reason_cutoff_invalid") }]}>
              <Input type="date" />
            </Form.Item>
            <Form.Item name="evidence" label={t("admin_opening_stock.field_evidence")} extra={t("admin_opening_stock.field_evidence_hint")} rules={[{ required: true, whitespace: true, min: 3, message: t("admin_opening_stock.reason_evidence_required") }]}>
              <Input maxLength={500} />
            </Form.Item>
          </div>
        </Form>
        <Space wrap style={{ marginBottom: 12 }}>
          <Button onClick={() => void fillFromCatalog()}>{t("admin_opening_stock.btn_fill")}</Button>
          <Button icon={<DownloadOutlined />} onClick={() => void downloadTemplate()}>{t("admin_opening_stock.btn_template")}</Button>
          <Upload accept=".xlsx,.xls,.csv" showUploadList={false} beforeUpload={readFile}>
            <Button icon={<UploadOutlined />}>{t("admin_opening_stock.btn_upload")}</Button>
          </Upload>
          <Button icon={<PlusOutlined />} onClick={() => { setChecked(false); setRows((current) => [...current, emptyRow()]); }}>{t("admin_opening_stock.btn_add_row")}</Button>
        </Space>
        {notice && <Alert closable onClose={() => setNotice(null)} key={notice.text} type={notice.type} showIcon message={notice.text} style={{ marginBottom: 12 }} data-testid="opening-notice" />}
        <Table<Row>
          rowKey="key"
          size="small"
          dataSource={rows}
          pagination={{ pageSize: 50, showSizeChanger: false, hideOnSinglePage: true }}
          scroll={{ x: 900 }}
          columns={[
            {
              title: "SKU", width: 220,
              render: (_: unknown, row) => (
                <>
                  <Input aria-label="SKU" value={row.sku} status={row.issue ? "error" : undefined} onChange={(event) => edit(row.key, { sku: event.target.value })} />
                  {row.productName && <Typography.Text type="secondary" style={{ fontSize: 12 }}>{row.productName}</Typography.Text>}
                </>
              ),
            },
            {
              title: t("admin_opening_stock.col_variant"), width: 120,
              render: (_: unknown, row) => <Input aria-label={t("admin_opening_stock.col_variant")} value={row.size} onChange={(event) => edit(row.key, { size: event.target.value })} />,
            },
            {
              title: t("admin_opening_stock.col_qty"), width: 170,
              render: (_: unknown, row) => (
                <InputNumber<number>
                  aria-label={t("admin_opening_stock.col_qty")} min={0} precision={0} style={{ width: "100%" }}
                  value={row.qty} addonAfter={row.baseUnit ?? undefined}
                  onChange={(value) => edit(row.key, { qty: value })}
                />
              ),
            },
            {
              title: t("admin_opening_stock.col_lot"), width: 140,
              render: (_: unknown, row) => <Input aria-label={t("admin_opening_stock.col_lot")} maxLength={120} value={row.lotNo} onChange={(event) => edit(row.key, { lotNo: event.target.value })} />,
            },
            {
              title: t("admin_opening_stock.col_expiry"), width: 160,
              render: (_: unknown, row) => <Input aria-label={t("admin_opening_stock.col_expiry")} type="date" value={row.expiryDate} onChange={(event) => edit(row.key, { expiryDate: event.target.value })} />,
            },
            {
              title: t("admin_opening_stock.col_check"),
              render: (_: unknown, row) => row.issue
                ? <Typography.Text type="danger">{issueText(row.issue)}</Typography.Text>
                : checked ? <Tag color="green">{t("admin_opening_stock.row_ready")}</Tag> : null,
            },
            {
              title: "", width: 48,
              render: (_: unknown, row) => (
                <Button
                  type="text" danger icon={<DeleteOutlined />} aria-label={t("admin_opening_stock.btn_remove_row")}
                  onClick={() => { setChecked(false); setRows((current) => current.length > 1 ? current.filter((item) => item.key !== row.key) : [emptyRow()]); }}
                />
              ),
            },
          ]}
        />
        <Space wrap style={{ marginTop: 12 }}>
          <Button loading={busy} onClick={() => void send("preview")}>{t("admin_opening_stock.btn_check")}</Button>
          <Button type="primary" loading={busy} disabled={!checked || problems > 0} onClick={confirmPost}>{t("admin_opening_stock.btn_post")}</Button>
        </Space>
      </Card>

      <Card title={t("admin_opening_stock.history_title")}>
        <Table<OpeningDocument>
          rowKey="id" size="small" loading={loading} dataSource={documents} scroll={{ x: 720 }}
          pagination={{ pageSize: 20, showSizeChanger: false, hideOnSinglePage: true }}
          locale={{ emptyText: <Empty description={t("admin_opening_stock.history_empty")} /> }}
          columns={[
            { title: t("admin_opening_stock.col_doc"), dataIndex: "openingNo", width: 160, render: (no: string, row) => <Button type="link" size="small" style={{ padding: 0 }} onClick={() => void openDetail(row)}>{no}</Button> },
            { title: t("admin_opening_stock.field_branch"), dataIndex: "locationName" },
            { title: t("admin_opening_stock.field_cutoff"), dataIndex: "cutoffDate", width: 120 },
            { title: t("admin_opening_stock.col_lines"), dataIndex: "lineCount", width: 90 },
            { title: t("admin_opening_stock.col_units"), dataIndex: "units", width: 110, render: (value: number) => value.toLocaleString() },
            { title: t("admin_opening_stock.field_evidence"), dataIndex: "evidence" },
            { title: t("admin_opening_stock.col_posted"), width: 190, render: (_: unknown, row) => `${row.createdByName ?? "—"} · ${new Date(row.createdAt).toLocaleString(lang === "en" ? "en-GB" : "th-TH", { dateStyle: "short", timeStyle: "short" })}` },
          ]}
        />
      </Card>

      <Modal open={detail !== null} title={detail?.document.openingNo} footer={null} width={760} onCancel={() => setDetail(null)}>
        <Table<OpeningDocumentLine>
          rowKey="movementId" size="small" loading={detail?.lines === null} dataSource={detail?.lines ?? []} scroll={{ x: 640 }}
          columns={[
            { title: "SKU", render: (_: unknown, line) => <>{line.sku}<div><Typography.Text type="secondary">{line.productName}</Typography.Text></div></> },
            { title: t("admin_opening_stock.col_variant"), dataIndex: "size", width: 100 },
            { title: t("admin_opening_stock.col_qty"), width: 140, render: (_: unknown, line) => `${line.qty.toLocaleString()} ${line.baseUnit}` },
            { title: t("admin_opening_stock.col_lot"), dataIndex: "lotNo", width: 120, render: (value: string | null) => value ?? "—" },
            { title: t("admin_opening_stock.col_expiry"), dataIndex: "expiryDate", width: 120, render: (value: string | null) => value ?? "—" },
          ]}
        />
      </Modal>
    </Space>
  );
}
