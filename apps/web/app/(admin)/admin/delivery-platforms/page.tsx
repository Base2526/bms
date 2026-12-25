"use client";

import { useUiText } from "@/lib/useUiText";

import { CheckCircleOutlined, ClockCircleOutlined, ReloadOutlined, PlusOutlined } from "@ant-design/icons";
import {
  Alert, Button, Card, Col, DatePicker, Form, Input, InputNumber, Modal, Popconfirm, Row, Select,
  Space, Statistic, Switch, Table, Tabs, Tag, Typography, Upload, message,
} from "antd";
import dayjs from "dayjs";
import { useEffect, useMemo, useState } from "react";

import { useBmsPermissions } from "@/app/hooks/useBmsPermissions";
import AdminPageHeader from "@/components/admin/AdminPageHeader";
import { useI18n } from "@/lib/i18nContext";
import { DELIVERY_PROVIDER_ONBOARDING } from "@/lib/bms/deliveryPlatforms/onboarding";

type Integration = Record<string, any> & { id: string; provider: string; environment: string; capabilities: Record<string, string> };
type Boot = {
  integrations: Integration[];
  mappings: { locations: any[]; menus: any[]; availableLocations: any[]; catalog: any[] };
  operations: { orders: any[]; events: any[]; commands: any[]; controls: any[] };
  finance: { settlements: any[]; lines: any[]; adjustments: any[]; disputes: any[];
    integrations: any[]; availableLocations: any[]; orders: any[]; evidence: any[];
    /** False for staff limited to branches: one statement covers every branch. */
    canImportStatement?: boolean };
};
type Analytics = {
  from: string; to: string; locationId: string | null; granularity: "DAY" | "WEEK" | "MONTH"; settlementScope: string;
  providers: Array<Record<string, any> & { provider: string; settlement: Record<string, any> | null }>;
  trend: Array<Record<string, any> & { provider: string; bucket: string }>;
};

async function jsonFetch(url: string, init?: RequestInit) {
  const response = await fetch(url, { cache: "no-store", ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(body.error ?? `HTTP_${response.status}`), { code: body.code });
  return body;
}

function statusColor(value: string) {
  if (["HEALTHY", "MATCHED", "SUCCEEDED", "PROCESSED", "VERIFIED", "ACCEPTING"].includes(value)) return "green";
  if (["FAILED", "DEAD_LETTER", "MISMATCH", "ACTION_REQUIRED", "AUTH_FAILED"].includes(value)) return "red";
  if (["RETRY", "PENDING", "PROCESSING", "STALE", "DEGRADED", "MANUAL_ACTION_REQUIRED"].includes(value)) return "orange";
  return "default";
}

export default function DeliveryPlatformsPage() {
  const uiText = useUiText();
  const { lang } = useI18n();
  const L = (th: string, en: string) => lang === "th" ? th : en;
  const { can, loading: permissionLoading } = useBmsPermissions();
  const canView = can("delivery.integration.view");
  const canManageIntegration = can("delivery.integration.manage");
  const canManageMapping = can("delivery.mapping.manage");
  const canViewFinance = can("delivery.settlement.view");
  const canManageFinance = can("delivery.settlement.manage");
  const canManageDispute = can("delivery.dispute.manage");
  const [boot, setBoot] = useState<Boot>({
    integrations: [], mappings: { locations: [], menus: [], availableLocations: [], catalog: [] },
    operations: { orders: [], events: [], commands: [], controls: [] },
    finance: { settlements: [], lines: [], adjustments: [], disputes: [], integrations: [], availableLocations: [], orders: [], evidence: [] },
  });
  const [loading, setLoading] = useState(false);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [analytics, setAnalytics] = useState<Analytics>({
    from: dayjs().subtract(29, "day").format("YYYY-MM-DD"), to: dayjs().format("YYYY-MM-DD"),
    locationId: null, granularity: "DAY", settlementScope: "SELECTED_PERIOD", providers: [], trend: [],
  });
  const [analyticsRange, setAnalyticsRange] = useState<[dayjs.Dayjs, dayjs.Dayjs]>([dayjs().subtract(29, "day"), dayjs()]);
  const [analyticsLocationId, setAnalyticsLocationId] = useState<string | undefined>();
  const [analyticsGranularity, setAnalyticsGranularity] = useState<"DAY" | "WEEK" | "MONTH">("DAY");
  const [activeTab, setActiveTab] = useState("integrations");
  const [integrationOpen, setIntegrationOpen] = useState(false);
  const [locationOpen, setLocationOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [settlementOpen, setSettlementOpen] = useState(false);
  const [adjustmentOpen, setAdjustmentOpen] = useState(false);
  const [disputeOpen, setDisputeOpen] = useState(false);
  const [uploadingEvidenceFor, setUploadingEvidenceFor] = useState<string | null>(null);
  const [integrationForm] = Form.useForm();
  const selectedIntegrationProvider = Form.useWatch("provider", integrationForm) as "FOODPANDA" | "GRABFOOD" | "LINEMAN" | undefined;
  const tenantCredentialFieldsAvailable = selectedIntegrationProvider
    ? DELIVERY_PROVIDER_ONBOARDING[selectedIntegrationProvider].tenantSetupMode === "CREDENTIAL_FORM"
    : true;
  const [locationForm] = Form.useForm();
  const [menuForm] = Form.useForm();
  const [settlementForm] = Form.useForm();
  const [adjustmentForm] = Form.useForm();
  const [disputeForm] = Form.useForm();

  const loadAnalytics = async () => {
    if (!canViewFinance) return;
    setAnalyticsLoading(true);
    try {
      const params = new URLSearchParams({
        from: analyticsRange[0].format("YYYY-MM-DD"), to: analyticsRange[1].format("YYYY-MM-DD"),
        granularity: analyticsGranularity,
      });
      if (analyticsLocationId) params.set("locationId", analyticsLocationId);
      setAnalytics(await jsonFetch(`/api/bms/delivery/analytics?${params.toString()}`));
    } catch (error: any) {
      setAnalytics((current) => ({ ...current, providers: [], trend: [] }));
      if (error?.code === "PICK_BRANCH") message.info(L("เลือกสาขาก่อนดูข้อมูลวิเคราะห์", "Choose a branch to see analytics"));
      else message.error(error?.message ?? L("โหลดข้อมูลวิเคราะห์ไม่สำเร็จ", "Unable to load delivery analytics"));
    } finally { setAnalyticsLoading(false); }
  };

  const load = async () => {
    if (!canView && !canViewFinance) return;
    setLoading(true);
    try {
      const [integrations, mappings, operations, finance] = await Promise.all([
        canView ? jsonFetch("/api/bms/delivery/integrations") : Promise.resolve({ integrations: [] }),
        canView ? jsonFetch("/api/bms/delivery/mappings") : Promise.resolve({ locations: [], menus: [], availableLocations: [], catalog: [] }),
        canView ? jsonFetch("/api/bms/delivery/operations") : Promise.resolve({ orders: [], events: [], commands: [], controls: [] }),
        canViewFinance ? jsonFetch("/api/bms/delivery/settlements") : Promise.resolve({ settlements: [], lines: [], adjustments: [], disputes: [], integrations: [], availableLocations: [], orders: [], evidence: [] }),
      ]);
      setBoot({
        integrations: canView ? integrations.integrations ?? [] : finance.integrations ?? [],
        mappings: { ...mappings, availableLocations: canView ? mappings.availableLocations ?? [] : finance.availableLocations ?? [] },
        operations: { ...operations, orders: canView ? operations.orders ?? [] : finance.orders ?? [] },
        finance,
      });
    } catch (error: any) { message.error(error?.message ?? L("โหลดข้อมูลไม่สำเร็จ", "Unable to load delivery data")); }
    finally { setLoading(false); }
  };

  useEffect(() => {
    const tab = new URLSearchParams(window.location.search).get("tab");
    if (tab && ["analytics", "integrations", "mappings", "operations", "finance"].includes(tab)) setActiveTab(tab);
  }, []);
  useEffect(() => {
    if (permissionLoading) return;
    if (!canView && canViewFinance && !["analytics", "finance"].includes(activeTab)) setActiveTab("analytics");
    if (canView && !canViewFinance && ["analytics", "finance"].includes(activeTab)) setActiveTab("integrations");
  }, [permissionLoading, canView, canViewFinance, activeTab]);
  useEffect(() => { void load(); }, [canView, canViewFinance]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void loadAnalytics(); }, [canViewFinance, analyticsRange, analyticsLocationId, analyticsGranularity]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (tenantCredentialFieldsAvailable) return;
    integrationForm.setFieldsValue({
      rolloutMode: "OFF", active: false, outboundCommandsEnabled: false,
      clientId: undefined, clientSecret: undefined, accessToken: undefined,
      refreshToken: undefined, webhookSecret: undefined, apiVersion: undefined,
      credentialExpiresAt: undefined, configJson: "{}",
    });
  }, [integrationForm, selectedIntegrationProvider, tenantCredentialFieldsAvailable]);

  const integrationOptions = boot.integrations.map((i) => ({ value: i.id, label: `${i.provider} · ${i.environment}` }));
  const catalogOptions = useMemo(() => boot.mappings.catalog.map((p) => ({
    value: JSON.stringify([p.sku, p.size]), label: `${p.name} · ${p.sku}/${p.size}`, row: p,
  })), [boot.mappings.catalog]);

  async function saveIntegration() {
    try {
      const values = await integrationForm.validateFields();
      let config: Record<string, unknown> = {};
      if (values.configJson?.trim()) {
        config = JSON.parse(values.configJson);
        if (!config || Array.isArray(config) || typeof config !== "object") throw new Error(uiText("admin_ui.en_config_must_be_a_json_object_82042"));
      }
      await jsonFetch("/api/bms/delivery/integrations", { method: "POST", body: JSON.stringify({ ...values, config }) });
      message.success(L("บันทึกการเชื่อมต่อแล้ว", "Integration saved"));
      setIntegrationOpen(false); integrationForm.resetFields(); await load();
    } catch (error: any) { if (!error?.errorFields) message.error(error?.message ?? L("บันทึกไม่สำเร็จ", "Save failed")); }
  }

  async function saveLocationMapping() {
    try {
      const values = await locationForm.validateFields();
      await jsonFetch("/api/bms/delivery/mappings", { method: "POST", body: JSON.stringify({ action: "save_location", ...values }) });
      message.success(L("บันทึก branch mapping แล้ว", "Branch mapping saved"));
      setLocationOpen(false); locationForm.resetFields(); await load();
    } catch (error: any) { if (!error?.errorFields) message.error(error?.message ?? L("บันทึกไม่สำเร็จ", "Save failed")); }
  }

  async function saveMenuMapping() {
    try {
      const values = await menuForm.validateFields();
      const [productSku, size] = values.catalogTarget ? JSON.parse(String(values.catalogTarget)) : [null, null];
      await jsonFetch("/api/bms/delivery/mappings", { method: "POST", body: JSON.stringify({
        action: "save_menu", ...values, productSku: productSku || null, size: size || null,
      }) });
      message.success(L("บันทึก menu mapping แล้ว", "Menu mapping saved"));
      setMenuOpen(false); menuForm.resetFields(); await load();
    } catch (error: any) { if (!error?.errorFields) message.error(error?.message ?? L("บันทึกไม่สำเร็จ", "Save failed")); }
  }

  async function importSettlement() {
    try {
      const values = await settlementForm.validateFields();
      const integration = boot.integrations.find((i) => i.id === values.integrationId);
      const lines = JSON.parse(values.linesJson);
      await jsonFetch("/api/bms/delivery/settlements", { method: "POST", body: JSON.stringify({
        action: "import_manual", ...values, provider: integration?.provider,
        periodStart: values.period[0].toISOString(), periodEnd: values.period[1].toISOString(), lines,
      }) });
      message.success(L("นำเข้าและกระทบยอดแล้ว", "Statement imported and reconciled"));
      setSettlementOpen(false); settlementForm.resetFields(); await load();
    } catch (error: any) { if (!error?.errorFields) message.error(error?.message ?? L("นำเข้าไม่สำเร็จ", "Import failed")); }
  }

  async function saveAdjustment() {
    try {
      const values = await adjustmentForm.validateFields();
      await jsonFetch("/api/bms/delivery/settlements", { method: "POST", body: JSON.stringify({
        action: "record_adjustment", ...values,
        effectiveAt: values.effectiveAt.toISOString(),
      }) });
      message.success(L("บันทึก adjustment แล้ว", "Adjustment recorded"));
      setAdjustmentOpen(false); adjustmentForm.resetFields(); await load();
    } catch (error: any) { if (!error?.errorFields) message.error(error?.message ?? L("บันทึกไม่สำเร็จ", "Save failed")); }
  }

  async function saveDispute() {
    try {
      const values = await disputeForm.validateFields();
      await jsonFetch("/api/bms/delivery/settlements", { method: "POST", body: JSON.stringify({ action: "create_dispute", ...values }) });
      message.success(L("สร้าง dispute แล้ว", "Dispute created"));
      setDisputeOpen(false); disputeForm.resetFields(); await load();
    } catch (error: any) { if (!error?.errorFields) message.error(error?.message ?? L("บันทึกไม่สำเร็จ", "Save failed")); }
  }

  async function uploadDisputeEvidence(disputeId: string, file: File) {
    if (file.size > 5 * 1024 * 1024) {
      message.error(L("ภาพหลักฐานต้องไม่เกิน 5 MB", "Evidence image must be 5 MB or less"));
      return;
    }
    setUploadingEvidenceFor(disputeId);
    try {
      const response = await fetch(`/api/bms/delivery/disputes/evidence?disputeId=${encodeURIComponent(disputeId)}`, {
        method: "POST", body: file,
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? `HTTP_${response.status}`);
      message.success(L("แนบภาพหลักฐานแล้ว", "Evidence image attached"));
      await load();
    } catch (error: any) {
      message.error(error?.message ?? L("แนบภาพหลักฐานไม่สำเร็จ", "Unable to attach evidence image"));
    } finally { setUploadingEvidenceFor(null); }
  }

  async function transitionDispute(dispute: any, status: string) {
    try {
      let providerCaseId: string | undefined;
      if (status === "SUBMITTED") {
        const entered = window.prompt(L("Provider case ID (เว้นว่างได้)", "Provider case ID (optional)"), dispute.provider_case_id ?? "");
        if (entered === null) return;
        providerCaseId = entered.trim();
      }
      await jsonFetch("/api/bms/delivery/settlements", { method: "POST", body: JSON.stringify({
        action: "transition_dispute", disputeId: dispute.id, status, providerCaseId: providerCaseId || undefined,
      }) });
      message.success(L("อัปเดตสถานะ dispute แล้ว", "Dispute status updated")); await load();
    } catch (error: any) { message.error(error?.message ?? L("อัปเดตไม่สำเร็จ", "Update failed")); }
  }

  async function retry(kind: "event" | "command", id: string) {
    try {
      await jsonFetch("/api/bms/delivery/operations", { method: "POST", body: JSON.stringify({ action: `retry_${kind}`, [`${kind}Id`]: id }) });
      message.success(L("ส่งเข้าคิวใหม่แล้ว", "Queued for retry")); await load();
    } catch (error: any) { message.error(error?.message ?? L("ลองใหม่ไม่สำเร็จ", "Retry failed")); }
  }

  function confirmDisputeTransition(dispute: any, status: string) {
    Modal.confirm({
      title: L("ยืนยันการเปลี่ยนสถานะ dispute", "Confirm dispute status change"),
      content: `${dispute.provider_order_id ?? dispute.id} → ${status}`,
      okText: L("ยืนยัน", "Confirm"), cancelText: L("ยกเลิก", "Cancel"),
      onOk: () => transitionDispute(dispute, status),
    });
  }

  if (!permissionLoading && !canView && !canViewFinance) return <Alert closable type="error" showIcon message={L("ไม่มีสิทธิ์ดูข้อมูลเดลิเวอรี", "Missing delivery access permission")} />;

  const money = (value: unknown, currency = "THB") => {
    try {
      return new Intl.NumberFormat(lang === "th" ? "th-TH" : "en-US", {
        style: "currency", currency: currency === "MIXED" ? "THB" : currency, maximumFractionDigits: 2,
      }).format(Number(value ?? 0));
    } catch { return `${Number(value ?? 0).toLocaleString()} ${currency}`; }
  };
  const percent = (value: unknown) => value == null ? "—" : `${Number(value).toFixed(1)}%`;
  const analyticsTotals = analytics.providers.reduce((total, row) => ({
    salesOrders: total.salesOrders + Number(row.salesOrders ?? 0),
    grossSales: total.grossSales + Number(row.grossSales ?? 0),
    refundAmount: total.refundAmount + Number(row.refundAmount ?? 0),
    netSales: total.netSales + Number(row.netSales ?? 0),
    actualNet: total.actualNet + Number(row.settlement?.actualNetAmount ?? 0),
    statementCount: total.statementCount + Number(row.settlement?.statementCount ?? 0),
    actualStatementCount: total.actualStatementCount + Number(row.settlement?.actualStatementCount ?? 0),
    mismatch: total.mismatch + Number(row.settlement?.mismatchStatements ?? 0),
  }), { salesOrders:0, grossSales:0, refundAmount:0, netSales:0, actualNet:0, statementCount:0, actualStatementCount:0, mismatch:0 });
  const analyticsCurrency = analytics.providers.find((row) => row.currency)?.currency ?? "THB";
  const analyticsMixedCurrency = analytics.providers.some((row) => row.mixedCurrency || row.currency !== analyticsCurrency);
  const actualPayoutComplete = analyticsTotals.statementCount > 0 && analyticsTotals.actualStatementCount === analyticsTotals.statementCount;

  const analyticsView = !canViewFinance ? <Alert closable type="warning" showIcon message={L("ไม่มีสิทธิ์ delivery.settlement.view", "Missing delivery.settlement.view permission")} /> : <Space direction="vertical" size="large" style={{ width:"100%" }}>
    <Card>
      <Space wrap align="end">
        <div><Typography.Text type="secondary">{L("ช่วงวันที่ขาย/ปฏิบัติการ", "Sales and operations period")}</Typography.Text><br />
          <DatePicker.RangePicker allowClear={false} value={analyticsRange} onChange={(value) => value && setAnalyticsRange([value[0]!, value[1]!])} /></div>
        <div><Typography.Text type="secondary">{L("สาขา", "Location")}</Typography.Text><br />
          <Select allowClear style={{width:260}} value={analyticsLocationId} placeholder={L("ทุกสาขา", "All locations")} onChange={setAnalyticsLocationId}
            options={boot.mappings.availableLocations.map((location) => ({ value:location.id, label:`${location.name} · ${location.code}` }))} /></div>
        <div><Typography.Text type="secondary">{L("แนวโน้ม", "Trend interval")}</Typography.Text><br />
          <Select style={{width:140}} value={analyticsGranularity} onChange={setAnalyticsGranularity} options={[
            {value:"DAY",label:L("รายวัน","Daily")},{value:"WEEK",label:L("รายสัปดาห์","Weekly")},{value:"MONTH",label:L("รายเดือน","Monthly")},
          ]} /></div>
        <Button icon={<ReloadOutlined />} loading={analyticsLoading} onClick={() => void loadAnalytics()}>{L("คำนวณใหม่", "Refresh analytics")}</Button>
      </Space>
    </Card>
    {analyticsMixedCurrency && <Alert closable showIcon type="warning" message={L("พบหลายสกุลเงิน จึงห้ามอ่านยอดรวมเป็นสกุลเดียว", "Multiple currencies found; combined totals must not be treated as one currency")} />}
    {!analyticsLocationId && analyticsTotals.statementCount > analyticsTotals.actualStatementCount && <Alert closable showIcon type="warning"
      message={L("บาง statement ยังไม่มียอดโอนจริง", "Some statements do not have an actual payout yet")}
      description={L(`มียอดโอนจริง ${analyticsTotals.actualStatementCount} จาก ${analyticsTotals.statementCount} statement จึงยังไม่สรุปยอดรับจริงรวม`, `Actual payout is present for ${analyticsTotals.actualStatementCount} of ${analyticsTotals.statementCount} statements, so the combined payout remains blank.`)} />}
    {analyticsLocationId && <Alert closable showIcon type="info"
      message={L("Settlement เป็น statement รวม จึงไม่ปันส่วนลงสาขา", "Settlement statements are not allocated to individual locations")}
      description={L("ยอดขายและ KPI ด้านปฏิบัติการด้านล่างกรองตามสาขาแล้ว แต่ยอดรับจริง/ค่าธรรมเนียมจะแสดงเมื่อเลือกทุกสาขาเท่านั้น เพื่อไม่เดาการปันส่วน commission", "Sales and operational KPIs are location-filtered. Actual payout and fee metrics appear only for all locations because statement-level commission cannot be allocated safely.")} />}
    <Row gutter={[16,16]}>
      <Col xs={12} xl={4}><Card><Statistic title={L("ออเดอร์ขาย", "Sales orders")} value={analyticsTotals.salesOrders} /></Card></Col>
      <Col xs={12} xl={5}><Card><Statistic title={L("ยอดขายก่อนคืน", "Gross sales")} value={analyticsMixedCurrency ? "—" : money(analyticsTotals.grossSales,analyticsCurrency)} /></Card></Col>
      <Col xs={12} xl={5}><Card><Statistic title={L("ยอดคืน", "Refunds")} value={analyticsMixedCurrency ? "—" : money(analyticsTotals.refundAmount,analyticsCurrency)} /></Card></Col>
      <Col xs={12} xl={5}><Card><Statistic title={L("ยอดขายสุทธิ", "Net sales")} value={analyticsMixedCurrency ? "—" : money(analyticsTotals.netSales,analyticsCurrency)} /></Card></Col>
      <Col xs={12} xl={5}><Card><Statistic title={L("รับจริงจาก statement", "Actual statement payout")} value={analyticsLocationId || analyticsMixedCurrency || !actualPayoutComplete ? "—" : money(analyticsTotals.actualNet,analyticsCurrency)} suffix={analyticsTotals.mismatch ? <Tag color="red">{analyticsTotals.mismatch}  {uiText("admin_ui.en_mismatch_170da")}</Tag> : undefined} /></Card></Col>
    </Row>
    <Card title={L("เปรียบเทียบ Provider", "Provider comparison")}>
      <Table rowKey="provider" loading={analyticsLoading} pagination={false} dataSource={analytics.providers} scroll={{x:2300}} columns={[
        { title:uiText("admin_ui.en_provider_7ceee"), dataIndex:"provider", fixed:"left", width:125 },
        { title:L("ออเดอร์ขาย", "Sales orders"), dataIndex:"salesOrders", align:"right", width:100 },
        { title:L("ยอดขาย", "Gross sales"), dataIndex:"grossSales", align:"right", width:135, render:(value,row)=>row.mixedCurrency?"—":money(value,row.currency) },
        { title:L("ยอดคืน", "Refunds"), dataIndex:"refundAmount", align:"right", width:125, render:(value,row)=>row.mixedCurrency?"—":money(value,row.currency) },
        { title:L("ยอดสุทธิ", "Net sales"), dataIndex:"netSales", align:"right", width:135, render:(value,row)=>row.mixedCurrency?"—":money(value,row.currency) },
        { title:"AOV", dataIndex:"averageOrderValue", align:"right", width:115, render:(value,row)=>row.mixedCurrency?"—":money(value,row.currency) },
        { title:L("รับเข้า", "Intake"), dataIndex:"intakeOrders", align:"right", width:80 },
        { title:uiText("admin_ui.en_shadow_aa0e7"), dataIndex:"shadowOrders", align:"right", width:80 },
        { title:L("รับออเดอร์", "Acceptance"), dataIndex:"acceptanceRate", align:"right", width:105, render:percent },
        { title:L("สำเร็จ", "Completion"), dataIndex:"completionRate", align:"right", width:100, render:percent },
        { title:L("ยกเลิก", "Cancellation"), dataIndex:"cancellationRate", align:"right", width:105, render:percent },
        { title:L("ต้องตรวจตอนนี้", "Current action required"), dataIndex:"actionRequiredOrders", align:"right", width:130, render:(value)=><Tag color={value?"red":"default"}>{value}</Tag> },
        { title:L("เวลารับเฉลี่ย", "Avg accept"), dataIndex:"averageAcceptanceMinutes", align:"right", width:115, render:(value)=>value==null?"—":`${Number(value).toFixed(1)} min` },
        { title:L("เวลาทำเฉลี่ย", "Avg prep"), dataIndex:"averagePreparationMinutes", align:"right", width:110, render:(value)=>value==null?"—":`${Number(value).toFixed(1)} min` },
        { title:L("Command สำเร็จ", "Command success"), dataIndex:"commandSuccessRate", align:"right", width:125, render:percent },
        { title:L("Command ค้าง/เสีย", "Command pending/problem"), align:"right", width:150, render:(_,row)=>`${row.commandPending} / ${row.commandProblem}` },
        { title:L("คาดรับ", "Expected payout"), align:"right", width:135, render:(_,row)=>row.settlement?money(row.settlement.expectedNetAmount,row.currency):"—" },
        { title:L("รับจริง", "Actual payout"), align:"right", width:160, render:(_,row)=>row.settlement?.actualNetAmount==null?"—":<Space size={4}>{money(row.settlement.actualNetAmount,row.currency)}{!row.settlement.actualPayoutComplete&&<Tag color="orange">{L("บางส่วน","partial")}</Tag>}</Space> },
        { title:L("ส่วนต่าง", "Variance"), align:"right", width:125, render:(_,row)=>row.settlement?.actualPayoutComplete?money(row.settlement.varianceAmount,row.currency):"—" },
        { title:L("ค่าธรรมเนียม", "Fees"), align:"right", width:125, render:(_,row)=>row.settlement?money(row.settlement.feeAmount,row.currency):"—" },
        { title:uiText("admin_ui.en_commission_4bfc4"), align:"right", width:125, render:(_,row)=>row.settlement?money(row.settlement.commissionAmount,row.currency):"—" },
        { title:L("คืนเงินใน Statement", "Statement refunds"), align:"right", width:145, render:(_,row)=>row.settlement?money(row.settlement.refundAmount,row.currency):"—" },
        { title:L("Fee + commission", "Fee + commission"), align:"right", width:145, render:(_,row)=>row.settlement?percent(row.settlement.feeCommissionRate):"—" },
        { title:L("Statement ไม่ตรง", "Mismatched statements"), align:"right", width:130, render:(_,row)=>row.settlement?<Tag color={row.settlement.mismatchStatements?"red":"green"}>{row.settlement.mismatchStatements}</Tag>:"—" },
      ]} />
    </Card>
    <Card title={L(`แนวโน้ม${analyticsGranularity === "DAY" ? "รายวัน" : analyticsGranularity === "WEEK" ? "รายสัปดาห์" : "รายเดือน"}`, `${analyticsGranularity === "DAY" ? "Daily" : analyticsGranularity === "WEEK" ? "Weekly" : "Monthly"} trend`)}>
      <Table rowKey={(row)=>`${row.bucket}:${row.provider}`} size="small" loading={analyticsLoading} dataSource={analytics.trend}
        pagination={analytics.trend.length > 60 ? {pageSize:60} : false} columns={[
          { title:L("เริ่มช่วง", "Period start"), dataIndex:"bucket", render:(value)=>dayjs(value).format("YYYY-MM-DD") },
          { title:uiText("admin_ui.en_provider_7ceee"), dataIndex:"provider", render:(value)=><Tag>{value}</Tag> },
          { title:L("ออเดอร์", "Orders"), dataIndex:"orders", align:"right" },
          { title:L("ยอดขาย", "Gross sales"), dataIndex:"grossSales", align:"right", render:(value,row)=>{ const provider=analytics.providers.find((p)=>p.provider===row.provider); return provider?.mixedCurrency?"—":money(value,provider?.currency ?? "THB"); } },
          { title:L("ยอดคืน", "Refunds"), dataIndex:"refundAmount", align:"right", render:(value,row)=>{ const provider=analytics.providers.find((p)=>p.provider===row.provider); return provider?.mixedCurrency?"—":money(value,provider?.currency ?? "THB"); } },
          { title:L("ยอดสุทธิ", "Net sales"), dataIndex:"netSales", align:"right", render:(value,row)=>{ const provider=analytics.providers.find((p)=>p.provider===row.provider); return provider?.mixedCurrency?"—":money(value,provider?.currency ?? "THB"); } },
        ]} />
    </Card>
    <Alert closable showIcon type="info"
      message={L("ยอดขายกับยอดรับจริงเป็นคนละฐาน", "Sales and actual payout use different accounting bases")}
      description={L("ยอดขาย/คืนเงินนับตามวันเกิดรายการใน BMS POS+ ส่วน settlement นับเฉพาะ statement ที่ช่วงเวลาอยู่ภายในวันที่เลือก และไม่แก้ยอดขายย้อนหลัง", "Sales and refunds follow BMS POS+ transaction dates. Settlement includes statements whose full period falls inside the selected range and never rewrites historical sales.")} />
  </Space>;

  const integrations = <Space direction="vertical" size="large" style={{ width: "100%" }}>
    <Alert closable showIcon type="warning" message={L("Live gate ยังล็อกตาม official contract", "Live gate remains locked to verified official contracts")}
      description={L("LINE MAN และ GrabFood webhook ยังไม่เปิด live adapter; foodpanda เปิดเฉพาะ capability ที่เอกสารสาธารณะยืนยัน และยังต้องมี partner credential/sandbox certification", "LINE MAN and GrabFood webhooks remain blocked; foodpanda exposes only publicly verified capabilities and still requires partner credentials and sandbox certification.")} />
    <Card title={L("ความพร้อม LINE MAN ระดับแพลตฟอร์ม", "LINE MAN platform readiness")}>
      <Space direction="vertical" size="middle" style={{ width: "100%" }}>
        <Alert closable showIcon type="info"
          message={L("BMS POS+ กำลังรอ Partner API contract จาก LINE MAN", "BMS POS+ is waiting for the LINE MAN Partner API contract")}
          description={L("เจ้าของร้านยังไม่ต้องกรอก Client ID, token หรือ webhook secret หน้านี้จะเปิดการเชื่อมต่อเมื่อทีมแพลตฟอร์มตรวจ authentication, webhook, lifecycle, settlement และสิทธิ์การใช้ credential แล้ว", "Shop owners should not enter a Client ID, token, or webhook secret yet. Connection will open after the platform team verifies authentication, webhooks, lifecycle, settlement, and credential authority.")} />
        <Row gutter={[12, 12]}>
          {[
            ["partner", uiText("admin_ui.partner_agreement_credential_owner_7c300"), "Partner agreement / credential ownership"],
            ["webhook", uiText("admin_ui.webhook_verification_and_retries_1a934"), "Webhook authentication and retry"],
            ["lifecycle", uiText("admin_ui.order_cancellation_refund_lifecycle_ab52d"), "Order lifecycle / cancel / refund"],
            ["catalog", uiText("admin_ui.store_and_menu_identifiers_e8f4e"), "Store and menu identifiers"],
            ["settlement", uiText("admin_ui.settlement_format_and_tax_responsibility_64c49"), "Settlement format and tax ownership"],
            ["sandbox", uiText("admin_ui.sandbox_and_certification_41643"), "Sandbox and certification"],
          ].map(([key, th, en]) => <Col xs={24} md={12} xl={8} key={key}>
            <Tag icon={<ClockCircleOutlined />} color="orange" style={{ width: "100%", padding: "6px 10px", whiteSpace: "normal" }}>
              {L(th, en)} · {L("รอ LINE MAN", "Waiting for LINE MAN")}
            </Tag>
          </Col>)}
        </Row>
        <Typography.Text type="secondary">
          <CheckCircleOutlined /> {L("โครงสร้าง tenant, mapping, durable inbox/outbox, order และ finance พร้อมสำหรับเสียบ adapter หลังตรวจ contract", "Tenant isolation, mappings, durable inbox/outbox, order, and finance foundations are ready for the adapter after contract review.")}
        </Typography.Text>
        <Button disabled>{L("เชื่อมต่อ LINE MAN (รอ Partner API)", "Connect LINE MAN (waiting for Partner API)")}</Button>
      </Space>
    </Card>
    <Card title={L("การเชื่อมต่อ", "Integrations")} extra={canManageIntegration && <Button type="primary" icon={<PlusOutlined />} onClick={() => {
      integrationForm.resetFields(); integrationForm.setFieldsValue({ provider: "FOODPANDA", environment: "SANDBOX", rolloutMode: "OFF", active: false, outboundCommandsEnabled: false, configJson: "{}" }); setIntegrationOpen(true);
    }}>{L("เพิ่ม", "Add")}</Button>}>
      <Table rowKey="id" loading={loading} dataSource={boot.integrations} pagination={false} columns={[
        { title: L("Provider", "Provider"), dataIndex: "provider" },
        { title: L("สภาพแวดล้อม", "Environment"), dataIndex: "environment" },
        { title: L("Rollout", "Rollout"), dataIndex: "rolloutMode", render: (v) => <Tag>{v}</Tag> },
        { title: L("สุขภาพ", "Health"), dataIndex: "healthStatus", render: (v) => <Tag color={statusColor(v)}>{v}</Tag> },
        { title: L("สาขา / mapping พร้อม", "Branches / verified"), render: (_, r) => `${r.locationCount} / ${r.verifiedMappingCount}` },
        { title: L("Credential", "Credential"), render: (_, r) => DELIVERY_PROVIDER_ONBOARDING[r.provider as "FOODPANDA" | "GRABFOOD" | "LINEMAN"]?.tenantSetupMode === "PLACEHOLDER_ONLY"
          ? <Tag color="orange">{L("จัดการโดย Partner flow หลังอนุมัติ", "Managed by partner flow after approval")}</Tag>
          : [r.accessTokenMasked, r.clientSecretMasked].filter(Boolean).join(" · ") || "—" },
        { title: "", render: (_, r) => canManageIntegration ? <Space><Button size="small" onClick={async () => {
          try { await jsonFetch("/api/bms/delivery/integrations", { method:"POST", body:JSON.stringify({ action:"test", integrationId:r.id }) }); message.success(L("เชื่อมต่อสำเร็จ", "Connection succeeded")); await load(); }
          catch (e:any) { message.error(e?.message ?? L("ตรวจไม่ผ่าน", "Connection check failed")); }
        }}>{L("ทดสอบ", "Test")}</Button><Button size="small" onClick={() => {
          integrationForm.setFieldsValue({ ...r, configJson: JSON.stringify(r.config ?? {}, null, 2), credentialExpiresAt: r.credentialExpiresAt ? dayjs(r.credentialExpiresAt).format("YYYY-MM-DDTHH:mm:ssZ") : undefined }); setIntegrationOpen(true);
        }}>{L("แก้ไข", "Edit")}</Button></Space> : null },
      ]} />
    </Card>
    <Card title={L("Capability matrix (จาก official contract)", "Capability matrix (official-contract based)")}>
      <Table rowKey={(r) => r.provider} pagination={false} dataSource={boot.integrations.map((i) => ({ provider: i.provider, ...i.capabilities }))}
        columns={["provider","webhookOrders","fetchOrder","acceptOrder","rejectOrder","markReady","pauseStore","setItemAvailability","fetchMenu","fetchSettlement"].map((key) => ({ title:key, dataIndex:key, render:(v) => key === "provider" ? v : <Tag color={v === "VERIFIED" ? "green" : v === "NOT_PUBLIC" ? "red" : "orange"}>{v}</Tag> }))} />
    </Card>
  </Space>;

  const mappings = <Space direction="vertical" size="large" style={{ width:"100%" }}>
    <Card title={L("จับคู่สาขา", "Branch mappings")} extra={canManageMapping && <Button icon={<PlusOutlined />} onClick={() => { locationForm.resetFields(); locationForm.setFieldsValue({ active:true, timezone:"Asia/Bangkok" }); setLocationOpen(true); }}>{L("เพิ่ม", "Add")}</Button>}>
      <Table rowKey="id" dataSource={boot.mappings.locations} pagination={false} columns={[
        { title:uiText("admin_ui.en_provider_7ceee"), dataIndex:"provider" }, { title:L("Provider store", "Provider store"), dataIndex:"provider_store_id" },
        { title:L("สาขา BMS POS+", "BMS POS+ location"), dataIndex:"location_name" }, { title:uiText("admin_ui.en_timezone_d1f7d"), dataIndex:"timezone" },
        { title:L("สถานะ", "Status"), dataIndex:"active", render:(v) => <Tag color={v ? "green" : "default"}>{v ? L("ใช้งาน", "Active") : L("ปิด", "Disabled")}</Tag> },
      ]} />
    </Card>
    <Card title={L("จับคู่เมนู / variant / modifier", "Menu / variant / modifier mappings")} extra={canManageMapping && <Button icon={<PlusOutlined />} onClick={() => { menuForm.resetFields(); menuForm.setFieldsValue({ mappingKind:"ITEM", mappingStatus:"UNMAPPED" }); setMenuOpen(true); }}>{L("เพิ่ม", "Add")}</Button>}>
      <Table rowKey="id" dataSource={boot.mappings.menus} scroll={{ x: 1000 }} columns={[
        { title:L("ชื่อบน provider", "Provider name"), dataIndex:"provider_name_snapshot" },
        { title:L("ชนิด", "Kind"), dataIndex:"mapping_kind" }, { title:L("Provider ID", "Provider ID"), dataIndex:"provider_item_id" },
        { title:L("เป้าหมาย BMS POS+", "BMS POS+ target"), render:(_,r) => [r.product_sku,r.size,r.modifier_code].filter(Boolean).join(" / ") || "—" },
        { title:L("สถานะ", "Status"), dataIndex:"mapping_status", render:(v) => <Tag color={statusColor(v)}>{v}</Tag> },
      ]} />
    </Card>
  </Space>;

  const operations = <Space direction="vertical" size="large" style={{ width:"100%" }}>
    <Card title={L("เหตุการณ์ที่ต้องตรวจ", "Events requiring review")}>
      <Table rowKey="id" dataSource={boot.operations.events} columns={[
        { title:uiText("admin_ui.en_provider_7ceee"), dataIndex:"provider" }, { title:L("ออเดอร์", "Order"), dataIndex:"provider_order_id" },
        { title:L("Event", "Event"), dataIndex:"event_type" }, { title:L("สถานะ", "Status"), dataIndex:"processing_status", render:(v)=><Tag color={statusColor(v)}>{v}</Tag> },
        { title:L("ข้อผิดพลาด", "Error"), dataIndex:"last_error" },
        { title:"", render:(_,r) => can("restaurant.delivery.review") && <Popconfirm
          title={L("ส่งเหตุการณ์นี้เข้าคิวตรวจอีกครั้ง?", "Queue this event for review again?")}
          onConfirm={() => retry("event",r.id)} okText={L("ยืนยัน", "Confirm")} cancelText={L("ยกเลิก", "Cancel")}
        ><Button size="small">{L("ลองใหม่", "Retry")}</Button></Popconfirm> },
      ]} />
    </Card>
    <Card title={L("คำสั่งที่ยังไม่ยืนยัน", "Unconfirmed provider commands")}>
      <Table rowKey="id" dataSource={boot.operations.commands} columns={[
        { title:uiText("admin_ui.en_provider_7ceee"), dataIndex:"provider" }, { title:L("คำสั่ง", "Command"), dataIndex:"command_type" },
        { title:L("สถานะ", "Status"), dataIndex:"status", render:(v)=><Tag color={statusColor(v)}>{v}</Tag> },
        { title:L("ครั้ง", "Attempts"), dataIndex:"attempts" }, { title:L("ข้อผิดพลาด", "Error"), dataIndex:"last_error" },
        { title:"", render:(_,r) => canManageIntegration && ["FAILED","MANUAL_ACTION_REQUIRED"].includes(r.status) && <Popconfirm
          title={L("ส่งคำสั่งนี้เข้าคิวอีกครั้ง? อาจเรียก API ผู้ให้บริการ", "Queue this command again? It may call the provider API.")}
          onConfirm={() => retry("command",r.id)} okText={L("ยืนยัน", "Confirm")} cancelText={L("ยกเลิก", "Cancel")}
        ><Button size="small">{L("ลองใหม่", "Retry")}</Button></Popconfirm> },
      ]} />
    </Card>
    <Card title={L("ออเดอร์และ timeline ล่าสุด", "Recent orders and timeline")}>
      <Table rowKey="id" dataSource={boot.operations.orders} expandable={{ expandedRowRender:(r) => <pre style={{ whiteSpace:"pre-wrap", margin:0 }}>{JSON.stringify(r.timeline ?? [], null, 2)}</pre> }} columns={[
        { title:uiText("admin_ui.en_provider_7ceee"), dataIndex:"provider" }, { title:L("เลขออเดอร์", "Order no."), render:(_,r)=>r.provider_display_number || r.provider_order_id },
        { title:L("สาขา", "Location"), dataIndex:"location_name" }, { title:L("Local", "Local"), dataIndex:"local_status", render:(v)=><Tag color={statusColor(v)}>{v}</Tag> },
        { title:L("Provider", "Provider"), dataIndex:"provider_status" }, { title:L("หมดเวลารับ", "Accept by"), dataIndex:"acceptance_deadline", render:(v)=>v ? dayjs(v).format("YYYY-MM-DD HH:mm") : "—" },
      ]} />
    </Card>
  </Space>;

  const finance = !canViewFinance ? <Alert closable type="warning" showIcon message={L("ไม่มีสิทธิ์ delivery.settlement.view", "Missing delivery.settlement.view permission")} /> : <Space direction="vertical" size="large" style={{ width:"100%" }}>
    <Alert closable type="info" showIcon message={L("Settlement ไม่แก้ payment หรือยอดขายย้อนหลัง", "Settlement never rewrites payment or historical sales")}
      description={L("การนำเข้า manual จะจับคู่ provider order, สร้างรายการ missing/mismatch และ adjustment แยกเป็น ledger ใหม่", "Manual import matches provider orders, records missing/mismatch lines, and keeps adjustments in an append-only ledger.")} />
    <Card title={L("Settlement", "Settlements")} extra={canManageFinance && boot.finance.canImportStatement && <Button type="primary" icon={<PlusOutlined />} onClick={() => { settlementForm.resetFields(); settlementForm.setFieldsValue({ currency:"THB", discountAmount:0, commissionAmount:0, linesJson:'[\n  {"providerOrderId":"","grossAmount":0,"feeAmount":0,"refundAmount":0,"adjustmentAmount":0,"actualNetAmount":0}\n]' }); setSettlementOpen(true); }}>{L("นำเข้า manual", "Manual import")}</Button>}>
      <Table rowKey="id" dataSource={boot.finance.settlements} expandable={{ expandedRowRender:(r) => <Table size="small" pagination={false} rowKey="id" dataSource={boot.finance.lines.filter((l)=>l.settlement_id===r.id)} columns={[
        { title:L("Provider order", "Provider order"), dataIndex:"provider_order_id" }, { title:L("ยอดจริง", "Actual net"), dataIndex:"actual_net_amount" },
        { title:L("ผลกระทบยอด", "Reconciliation"), dataIndex:"reconciliation_status", render:(v)=><Tag color={statusColor(v)}>{v}</Tag> },
      ]} /> }} columns={[
        { title:uiText("admin_ui.en_provider_7ceee"), dataIndex:"provider" }, { title:L("Statement", "Statement"), dataIndex:"statement_reference", render:(v,r)=><Space size={4} wrap>{v}{r.partial && <Tag color="blue">{L("เฉพาะสาขาของคุณ", "Your branches only")}</Tag>}</Space> },
        { title:L("ช่วง", "Period"), render:(_,r)=>`${dayjs(r.period_start).format("YYYY-MM-DD")} – ${dayjs(r.period_end).format("YYYY-MM-DD")}` },
        { title:L("คาดการณ์", "Expected"), dataIndex:"expected_net_amount" }, { title:L("รับจริง", "Actual"), dataIndex:"actual_net_amount" },
        { title:L("สถานะ", "Status"), dataIndex:"status", render:(v)=>v ? <Tag color={statusColor(v)}>{v}</Tag> : "-" },
      ]} />
    </Card>
    <Row gutter={16}><Col xs={24} xl={12}><Card title={L("Adjustment ledger", "Adjustment ledger")} extra={canManageFinance ? <Button size="small" icon={<PlusOutlined />} onClick={() => {
      adjustmentForm.resetFields(); adjustmentForm.setFieldsValue({ currency:"THB", effectiveAt:dayjs(), adjustmentType:"PROVIDER_CORRECTION" }); setAdjustmentOpen(true);
    }}>{L("บันทึก", "Record")}</Button> : null}><Table size="small" rowKey="id" dataSource={boot.finance.adjustments} columns={[
      { title:L("ชนิด", "Type"), dataIndex:"adjustment_type" }, { title:L("จำนวน", "Amount"), render:(_,r)=>`${r.currency} ${r.amount}` }, { title:L("ออเดอร์", "Order"), dataIndex:"provider_order_id" }, { title:L("เหตุผล", "Reason"), dataIndex:"reason" },
    ]} /></Card></Col><Col xs={24} xl={12}><Card title={L("Disputes", "Disputes")} extra={canManageDispute ? <Button size="small" icon={<PlusOutlined />} onClick={() => {
      disputeForm.resetFields(); disputeForm.setFieldsValue({ currency:"THB", claimedAmount:0 }); setDisputeOpen(true);
    }}>{L("สร้าง", "Create")}</Button> : null}><Table size="small" rowKey="id" dataSource={boot.finance.disputes}
    expandable={{ expandedRowRender: (dispute) => <Space direction="vertical" size="small">
      <Typography.Text strong>{L("ภาพหลักฐาน", "Evidence images")}</Typography.Text>
      {(boot.finance.evidence ?? []).filter((item) => item.dispute_id === dispute.id).map((item) =>
        <a key={item.file_id} href={`/api/bms/delivery/disputes/evidence/${item.file_id}`}>
          {L("ภาพหลักฐาน", "Evidence image")} · {dayjs(item.created_at).format("YYYY-MM-DD HH:mm")}
        </a>)}
      {!(boot.finance.evidence ?? []).some((item) => item.dispute_id === dispute.id) &&
        <Typography.Text type="secondary">{L("ยังไม่มีภาพหลักฐาน", "No evidence images yet")}</Typography.Text>}
      {canManageDispute && ["DRAFT", "SUBMITTED", "UNDER_REVIEW"].includes(dispute.status) &&
        <Upload accept="image/png,image/jpeg,image/webp" showUploadList={false}
          beforeUpload={(file) => { void uploadDisputeEvidence(dispute.id, file); return false; }}>
          <Button size="small" loading={uploadingEvidenceFor === dispute.id} disabled={uploadingEvidenceFor !== null}>
            {L("แนบภาพหลักฐาน", "Attach evidence image")}
          </Button>
        </Upload>}
    </Space> }} columns={[
      { title:L("ออเดอร์", "Order"), dataIndex:"provider_order_id" }, { title:L("จำนวน", "Claim"), render:(_,r)=>`${r.currency} ${r.claimed_amount}` }, { title:L("สถานะ", "Status"), dataIndex:"status", render:(v)=><Tag color={statusColor(v)}>{v}</Tag> },
      { title:"", render:(_,r) => canManageDispute && !["WON","LOST","CANCELLED"].includes(r.status) ? <Select size="small" style={{width:145}} placeholder={L("เปลี่ยนสถานะ", "Transition")} onChange={(status)=>confirmDisputeTransition(r,status)} options={(r.status === "DRAFT" ? ["SUBMITTED","CANCELLED"] : r.status === "SUBMITTED" ? ["UNDER_REVIEW","WON","LOST","CANCELLED"] : ["WON","LOST","CANCELLED"]).map(value=>({value,label:value}))} /> : null },
    ]} /></Card></Col></Row>
  </Space>;

  return <Space direction="vertical" size="large" style={{ width:"100%" }}>
    <AdminPageHeader title={L("แพลตฟอร์มเดลิเวอรี", "Delivery platforms")}><Button icon={<ReloadOutlined />} loading={loading || analyticsLoading} onClick={() => void Promise.all([load(),loadAnalytics()])}>{L("รีเฟรช", "Refresh")}</Button></AdminPageHeader>
    <Tabs activeKey={activeTab} onChange={(key) => { setActiveTab(key); history.replaceState(null,"",`?tab=${key}`); }} items={[
      ...(canViewFinance ? [{ key:"analytics", label:L("วิเคราะห์", "Analytics"), children:analyticsView }] : []),
      ...(canView ? [
        { key:"integrations", label:L("การเชื่อมต่อ", "Integrations"), children:integrations },
        { key:"mappings", label:L("Mapping", "Mappings"), children:mappings },
        { key:"operations", label:L("ปฏิบัติการ", "Operations"), children:operations },
      ] : []),
      ...(canViewFinance ? [{ key:"finance", label:L("การเงิน", "Finance"), children:finance }] : []),
    ]} />

    <Modal open={integrationOpen} title={L("ตั้งค่าการเชื่อมต่อ", "Configure integration")} onCancel={()=>setIntegrationOpen(false)} onOk={()=>void saveIntegration()} width={760} okText={L("บันทึก", "Save")} cancelText={L("ยกเลิก", "Cancel")}>
      <Form form={integrationForm} layout="vertical"><Form.Item name="id" hidden><Input /></Form.Item><Row gutter={12}>
        <Col span={8}><Form.Item name="provider" label={uiText("admin_ui.en_provider_7ceee")} rules={[{required:true}]}><Select options={["FOODPANDA","GRABFOOD","LINEMAN"].map(value=>({value}))} disabled={Boolean(integrationForm.getFieldValue("id"))} /></Form.Item></Col>
        <Col span={8}><Form.Item name="environment" label={L("สภาพแวดล้อม", "Environment")} rules={[{required:true}]}><Select options={["SANDBOX","LIVE"].map(value=>({value}))} disabled={Boolean(integrationForm.getFieldValue("id"))} /></Form.Item></Col>
        <Col span={8}><Form.Item name="rolloutMode" label={uiText("admin_ui.en_rollout_c0ea0")} rules={[{required:true}]}><Select disabled={!tenantCredentialFieldsAvailable} options={["OFF","SHADOW","LIVE"].map(value=>({value}))} /></Form.Item></Col>
      </Row>
      {!tenantCredentialFieldsAvailable && <Alert closable showIcon type="warning" style={{ marginBottom: 16 }}
        message={L("บันทึกได้เฉพาะรายการเตรียมเชื่อมต่อ", "Only a connection placeholder can be saved")}
        description={L("Contract ยังไม่บอกว่า credential เป็นของ BMS POS+ หรือของร้าน ระบบจึงบังคับ OFF และไม่รับ secret จนกว่าทีมแพลตฟอร์มจะเปิด Partner flow", "The contract has not established whether credentials belong to BMS POS+ or the shop, so the server enforces OFF and rejects secrets until the platform team enables the partner flow.")} />}
      <Row gutter={12}><Col span={12}><Form.Item name="active" label={L("เปิด integration", "Integration enabled")} valuePropName="checked"><Switch disabled={!tenantCredentialFieldsAvailable} /></Form.Item></Col><Col span={12}><Form.Item name="outboundCommandsEnabled" label={L("เปิด outbound command", "Outbound commands enabled")} valuePropName="checked"><Switch disabled={!tenantCredentialFieldsAvailable} /></Form.Item></Col></Row>
      <Form.Item name="clientId" label={uiText("admin_ui.en_client_id_a766c")}><Input disabled={!tenantCredentialFieldsAvailable} /></Form.Item><Row gutter={12}><Col span={12}><Form.Item name="clientSecret" label={L("Client secret (เว้นว่างเพื่อคงเดิม)", "Client secret (blank keeps current)")}><Input.Password disabled={!tenantCredentialFieldsAvailable} /></Form.Item></Col><Col span={12}><Form.Item name="accessToken" label={L("Access token (เว้นว่างเพื่อคงเดิม)", "Access token (blank keeps current)")}><Input.Password disabled={!tenantCredentialFieldsAvailable} /></Form.Item></Col></Row>
      <Row gutter={12}><Col span={12}><Form.Item name="refreshToken" label={L("Refresh token (เว้นว่างเพื่อคงเดิม)", "Refresh token (blank keeps current)")}><Input.Password disabled={!tenantCredentialFieldsAvailable} /></Form.Item></Col><Col span={12}><Form.Item name="webhookSecret" label={L("Webhook secret (เว้นว่างเพื่อคงเดิม)", "Webhook secret (blank keeps current)")}><Input.Password disabled={!tenantCredentialFieldsAvailable} /></Form.Item></Col></Row>
      <Row gutter={12}><Col span={12}><Form.Item name="apiVersion" label={uiText("admin_ui.en_api_version_0dd38")}><Input disabled={!tenantCredentialFieldsAvailable} /></Form.Item></Col><Col span={12}><Form.Item name="credentialExpiresAt" label={L("Credential หมดอายุ", "Credential expires at")}><Input disabled={!tenantCredentialFieldsAvailable} placeholder="2027-01-31T00:00:00+07:00" /></Form.Item></Col></Row>
      <Form.Item name="configJson" label={L("Config ที่ไม่ใช่ secret (JSON)", "Non-secret config (JSON)")}><Input.TextArea disabled={!tenantCredentialFieldsAvailable} rows={6} /></Form.Item></Form>
    </Modal>

    <Modal open={locationOpen} title={L("จับคู่สาขา", "Map provider store")} onCancel={()=>setLocationOpen(false)} onOk={()=>void saveLocationMapping()} okText={L("บันทึก", "Save")} cancelText={L("ยกเลิก", "Cancel")}>
      <Form form={locationForm} layout="vertical"><Form.Item name="integrationId" label={uiText("admin_ui.en_integration_899e5")} rules={[{required:true}]}><Select options={integrationOptions} /></Form.Item>
      <Form.Item name="providerStoreId" label={uiText("admin_ui.en_provider_store_id_31a1a")} rules={[{required:true}]}><Input /></Form.Item><Form.Item name="providerStoreName" label={uiText("admin_ui.en_provider_store_name_6322b")}><Input /></Form.Item>
      <Form.Item name="locationId" label={L("สาขา BMS POS+", "BMS POS+ location")} rules={[{required:true}]}><Select options={boot.mappings.availableLocations.map(l=>({value:l.id,label:`${l.name} · ${l.code}`}))} /></Form.Item>
      <Form.Item name="timezone" label={uiText("admin_ui.en_timezone_d1f7d")} rules={[{required:true}]}><Input /></Form.Item><Form.Item name="active" label={L("ใช้งาน", "Active")} valuePropName="checked"><Switch /></Form.Item></Form>
    </Modal>

    <Modal open={menuOpen} title={L("จับคู่เมนู", "Map menu item")} onCancel={()=>setMenuOpen(false)} onOk={()=>void saveMenuMapping()} okText={L("บันทึก", "Save")} cancelText={L("ยกเลิก", "Cancel")}>
      <Form form={menuForm} layout="vertical"><Form.Item name="integrationId" label={uiText("admin_ui.en_integration_899e5")} rules={[{required:true}]}><Select options={integrationOptions} /></Form.Item>
      <Form.Item name="locationMappingId" label={L("Provider store mapping", "Provider store mapping")} rules={[{required:true}]}><Select options={boot.mappings.locations.map(l=>({value:l.id,label:`${l.provider} · ${l.provider_store_name || l.provider_store_id} → ${l.location_name}`}))} /></Form.Item>
      <Row gutter={12}><Col span={12}><Form.Item name="mappingKind" label={L("ชนิด", "Kind")} rules={[{required:true}]}><Select options={["ITEM","VARIANT","MODIFIER"].map(value=>({value}))} /></Form.Item></Col><Col span={12}><Form.Item name="mappingStatus" label={L("สถานะ", "Status")} rules={[{required:true}]}><Select options={["UNMAPPED","SUGGESTED","VERIFIED","STALE","DISABLED"].map(value=>({value}))} /></Form.Item></Col></Row>
      <Form.Item name="providerName" label={L("ชื่อบน provider", "Provider name")} rules={[{required:true}]}><Input /></Form.Item><Form.Item name="providerItemId" label={uiText("admin_ui.en_provider_item_id_39664")} rules={[{required:true}]}><Input /></Form.Item>
      <Row gutter={12}><Col span={12}><Form.Item name="providerVariantId" label={uiText("admin_ui.en_provider_variant_id_7c52c")}><Input /></Form.Item></Col><Col span={12}><Form.Item name="providerModifierId" label={uiText("admin_ui.en_provider_modifier_id_c7ce6")}><Input /></Form.Item></Col></Row>
      <Form.Item name="catalogTarget" label={L("สินค้าและ variant ใน BMS POS+", "BMS POS+ product and variant")}><Select showSearch optionFilterProp="label" options={catalogOptions} /></Form.Item>
      <Form.Item name="modifierCode" label={L("Modifier code ใน BMS POS+", "BMS POS+ modifier code")}><Input /></Form.Item><Form.Item name="providerPrice" label={L("ราคา snapshot", "Price snapshot")}><InputNumber min={0} precision={2} style={{width:"100%"}} /></Form.Item>
      <Typography.Text type="secondary">{L("สถานะ VERIFIED จะผ่านได้ต่อเมื่อ product/variant เปิดขายบน ONLINE_ORDER และ modifier code มีจริง", "VERIFIED requires an active ONLINE_ORDER product/variant and an existing modifier code.")}</Typography.Text></Form>
    </Modal>

    <Modal open={settlementOpen} title={L("นำเข้า settlement แบบ manual", "Import manual settlement")} onCancel={()=>setSettlementOpen(false)} onOk={()=>void importSettlement()} width={760} okText={L("นำเข้า", "Import")} cancelText={L("ยกเลิก", "Cancel")}>
      <Form form={settlementForm} layout="vertical"><Form.Item name="integrationId" label={uiText("admin_ui.en_integration_899e5")} rules={[{required:true}]}><Select options={integrationOptions} /></Form.Item>
      <Form.Item name="statementReference" label={L("เลขอ้างอิง statement", "Statement reference")} rules={[{required:true}]}><Input /></Form.Item><Form.Item name="period" label={L("ช่วง settlement", "Settlement period")} rules={[{required:true}]}><DatePicker.RangePicker showTime style={{width:"100%"}} /></Form.Item>
      <Row gutter={12}><Col span={8}><Form.Item name="currency" label={L("สกุลเงิน", "Currency")} rules={[{required:true}]}><Input maxLength={3} /></Form.Item></Col><Col span={8}><Form.Item name="discountAmount" label={L("ส่วนลดรวม", "Discounts")}><InputNumber min={0} precision={2} style={{width:"100%"}} /></Form.Item></Col><Col span={8}><Form.Item name="commissionAmount" label={L("Commission", "Commission")}><InputNumber min={0} precision={2} style={{width:"100%"}} /></Form.Item></Col></Row>
      <Form.Item name="linesJson" label={L("รายการ (JSON สูงสุด 500 บรรทัด)", "Lines (JSON, max 500)")} rules={[{required:true}]}><Input.TextArea rows={10} /></Form.Item></Form>
    </Modal>

    <Modal open={adjustmentOpen} title={L("บันทึก adjustment", "Record adjustment")} onCancel={()=>setAdjustmentOpen(false)} onOk={()=>void saveAdjustment()} okText={L("บันทึก", "Record")} cancelText={L("ยกเลิก", "Cancel")}>
      <Form form={adjustmentForm} layout="vertical"><Form.Item name="integrationId" label={uiText("admin_ui.en_integration_899e5")} rules={[{required:true}]}><Select options={integrationOptions} /></Form.Item>
      <Form.Item name="deliveryOrderId" label={L("Delivery order (ไม่บังคับ)", "Delivery order (optional)")}><Select allowClear showSearch optionFilterProp="label" options={boot.operations.orders.map(o=>({value:o.id,label:`${o.provider} · ${o.provider_display_number || o.provider_order_id}`}))} /></Form.Item>
      <Form.Item name="settlementLineId" label={L("Settlement line (ไม่บังคับ)", "Settlement line (optional)")}><Select allowClear showSearch optionFilterProp="label" options={boot.finance.lines.map(l=>({value:l.id,label:`${l.statement_reference} · ${l.provider_order_id}`}))} /></Form.Item>
      <Row gutter={12}><Col span={12}><Form.Item name="adjustmentType" label={L("ชนิด", "Type")} rules={[{required:true}]}><Select options={["CHARGEBACK","PENALTY","REFUND","PROVIDER_CORRECTION","APPEAL_RESULT"].map(value=>({value}))} /></Form.Item></Col><Col span={12}><Form.Item name="effectiveAt" label={L("วันที่มีผล", "Effective at")} rules={[{required:true}]}><DatePicker showTime style={{width:"100%"}} /></Form.Item></Col></Row>
      <Row gutter={12}><Col span={16}><Form.Item name="amount" label={L("จำนวน (ติดลบได้)", "Amount (negative allowed)")} rules={[{required:true}]}><InputNumber precision={2} style={{width:"100%"}} /></Form.Item></Col><Col span={8}><Form.Item name="currency" label={L("สกุลเงิน", "Currency")} rules={[{required:true}]}><Input maxLength={3} /></Form.Item></Col></Row>
      <Form.Item name="providerReference" label={L("Provider reference", "Provider reference")}><Input /></Form.Item><Form.Item name="reason" label={L("เหตุผล", "Reason")} rules={[{required:true}]}><Input.TextArea rows={3} /></Form.Item></Form>
    </Modal>

    <Modal open={disputeOpen} title={L("สร้าง dispute", "Create dispute")} onCancel={()=>setDisputeOpen(false)} onOk={()=>void saveDispute()} okText={L("สร้าง", "Create")} cancelText={L("ยกเลิก", "Cancel")}>
      <Form form={disputeForm} layout="vertical"><Form.Item name="integrationId" label={uiText("admin_ui.en_integration_899e5")} rules={[{required:true}]}><Select options={integrationOptions} /></Form.Item>
      <Form.Item name="deliveryOrderId" label={L("Delivery order (ไม่บังคับ)", "Delivery order (optional)")}><Select allowClear showSearch optionFilterProp="label" options={boot.operations.orders.map(o=>({value:o.id,label:`${o.provider} · ${o.provider_display_number || o.provider_order_id}`}))} /></Form.Item>
      <Form.Item name="providerCaseId" label={L("Provider case ID (ไม่บังคับ)", "Provider case ID (optional)")}><Input /></Form.Item>
      <Row gutter={12}><Col span={16}><Form.Item name="claimedAmount" label={L("ยอดเรียกร้อง", "Claimed amount")} rules={[{required:true}]}><InputNumber min={0} precision={2} style={{width:"100%"}} /></Form.Item></Col><Col span={8}><Form.Item name="currency" label={L("สกุลเงิน", "Currency")} rules={[{required:true}]}><Input maxLength={3} /></Form.Item></Col></Row>
      <Form.Item name="reason" label={L("เหตุผลและหลักฐานอ้างอิง", "Reason and evidence references")} rules={[{required:true}]}><Input.TextArea rows={4} /></Form.Item></Form>
    </Modal>
  </Space>;
}
