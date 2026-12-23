"use client";

import { gql, useLazyQuery, useMutation, useQuery } from "@apollo/client";
import { Alert, Button, Card, Checkbox, Empty, Form, Input, InputNumber, Modal, Select, Space, Table, Tag, Typography, message } from "antd";
import { DownloadOutlined, PlusOutlined, SaveOutlined } from "@ant-design/icons";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import AdminPageHeader from "@/components/admin/AdminPageHeader";
import { useBmsPermissions } from "@/app/hooks/useBmsPermissions";
import { useI18n } from "@/lib/i18nContext";
import { operatorMessage, planningExportFailureCode } from "@/lib/operatorMessage";
import { bangkokDateKey, formatDate } from "@/lib/date";
import { launchLabel, launchLabels } from "@/lib/bms/restaurantLaunchLabels";

const Q = gql`query RestaurantLaunchPlans($locationId:ID){
  bmsRestaurantLaunchPlans(locationId:$locationId){id locationId title createdAt updatedAt scenarios{id title currentVersion currency input projection updatedAt}}
}`;
const Q_LOCATIONS = gql`query RestaurantLaunchLocations { bmsRestaurantLaunchLocations { id name branchCode active } }`;
const Q_HISTORY = gql`query RestaurantLaunchHistory($scenarioId:ID!){bmsRestaurantLaunchScenarioHistory(scenarioId:$scenarioId){id scenarioId version currency input projection createdBy createdAt}}`;
const PREVIEW = gql`query RestaurantLaunchPreview($input:JSON!){bmsPreviewRestaurantLaunchScenario(input:$input){status input projection}}`;
const BASELINE = gql`query RestaurantPlanningBaseline($fromDate:String!,$toDate:String!){bmsRestaurantPlanningBaseline(fromDate:$fromDate,toDate:$toDate)}`;
const SAVE = gql`mutation SaveRestaurantLaunchScenario($input:BmsRestaurantLaunchSaveInput!){bmsSaveRestaurantLaunchScenario(input:$input){status errorCode planId scenarioId version replayed}}`;

type Scenario = { id: string; title: string; currentVersion: number; currency: string; input: any; projection: any; updatedAt: string };
type Plan = { id: string; locationId: string | null; title: string; scenarios: Scenario[] };
const localMonth = () => bangkokDateKey().slice(0, 7);
const blank = () => ({ startMonth: localMonth(), horizonMonths: 12, initialInvestment: null, workingCapitalTarget: null,
  averageTicket: null, transactionsPerDay: null, openDaysPerMonth: null, monthlyGrowthPercent: null, variableCostPercent: null,
  oneTimeCostsReviewed: false, monthlyCostsReviewed: false, costs: [], otherFlows: [], assumptionSource: "",
  seats: null, openHoursPerDay: null, averageDiningMinutes: null, guestsPerTransaction: null });
const shiftDay = (key: string, days: number) => new Date(Date.parse(`${key}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
// The shop's currency comes from the server; without it the amount is shown alone, never as baht.
const moneyText = (value: unknown, currency?: string | null) => value == null ? "—" : currency ? `${currency} ${value}` : String(value);

export default function RestaurantPlanningPage() {
  const { t, lang } = useI18n();
  const { can, loading: permissionsLoading } = useBmsPermissions();
  const canView = can("product.view") && can("report.view");
  const canEdit = can("product.edit") && can("report.view");
  const [locationId, setLocationId] = useState<string | null>(null);
  const [planId, setPlanId] = useState<string | null>(null);
  const [scenarioId, setScenarioId] = useState<string | null>(null);
  const [expectedVersion, setExpectedVersion] = useState(0);
  // Remounts the load-error alert, so dismissing one failure never hides the next.
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [form] = Form.useForm();
  const locations = useQuery(Q_LOCATIONS, { skip: permissionsLoading || !canView, fetchPolicy: "cache-and-network" });
  const plansQuery = useQuery(Q, { variables: { locationId }, skip: permissionsLoading || !canView, fetchPolicy: "network-only", notifyOnNetworkStatusChange: true });
  const [loadHistory, history] = useLazyQuery(Q_HISTORY, { fetchPolicy: "network-only" });
  const [preview] = useLazyQuery(PREVIEW, { fetchPolicy: "no-cache" });
  const [save, saveState] = useMutation(SAVE);
  const [loadBaseline, baseline] = useLazyQuery(BASELINE, { fetchPolicy: "network-only" });
  const [baselineTo, setBaselineTo] = useState(() => shiftDay(bangkokDateKey(), -1));
  const [baselineFrom, setBaselineFrom] = useState(() => shiftDay(bangkokDateKey(), -30));
  const plans: Plan[] = plansQuery.data?.bmsRestaurantLaunchPlans ?? [];
  const activePlan = plans.find(plan => plan.id === planId) ?? null;
  const activeScenario = activePlan?.scenarios.find(scenario => scenario.id === scenarioId) ?? null;
  const monthRows = activeScenario?.projection?.months ?? [];

  useEffect(() => {
    if (!scenarioId || !activeScenario) return;
    setExpectedVersion(activeScenario.currentVersion);
    form.setFieldsValue({ planTitle: activePlan?.title, scenarioTitle: activeScenario.title, ...blank(), ...activeScenario.input });
    void loadHistory({ variables: { scenarioId } });
  }, [activePlan?.title, activeScenario?.id, activeScenario?.currentVersion, scenarioId, form, loadHistory]);

  const compareRows = useMemo(() => plans.flatMap(plan => plan.scenarios.map(scenario => ({
    key: scenario.id, plan: plan.title, scenario: scenario.title, version: scenario.currentVersion, currency: scenario.currency,
    status: launchLabel(scenario.projection?.status, lang),
    startup: scenario.projection?.startupCostTotal,
    firstCash: scenario.projection?.months?.[0]?.closingCash ?? null,
    lastCash: scenario.projection?.months?.at(-1)?.closingCash ?? null,
    runway: launchLabel(scenario.projection?.runwayStatus, lang),
    breakEven: scenario.projection?.economics?.breakEvenSalesPerMonth ?? null,
    payback: scenario.projection?.economics ? (scenario.projection.economics.paybackMonth ?? launchLabel(`PAYBACK_${scenario.projection.economics.paybackStatus}`, lang)) : null,
    capacity: launchLabel(scenario.projection?.economics?.capacityStatus, lang) || null,
  }))), [plans, lang]);

  const beginNewPlan = () => {
    setPlanId(null); setScenarioId(null); setExpectedVersion(0);
    form.setFieldsValue({ planTitle: "", scenarioTitle: "Base case", ...blank() });
  };
  const beginNewScenario = () => {
    if (!activePlan) return;
    setLocationId(activePlan.locationId);
    setScenarioId(null); setExpectedVersion(0);
    form.setFieldsValue({ planTitle: activePlan.title, scenarioTitle: "", ...blank() });
  };
  const selectScenario = (id: string) => {
    const plan = plans.find(row => row.scenarios.some(scenario => scenario.id === id));
    if (!plan) return;
    setLocationId(plan.locationId);
    setPlanId(plan.id); setScenarioId(id);
    const scenario = plan.scenarios.find(row => row.id === id)!;
    setExpectedVersion(scenario.currentVersion);
    form.setFieldsValue({ planTitle: plan.title, scenarioTitle: scenario.title, ...blank(), ...scenario.input });
    void loadHistory({ variables: { scenarioId: id } });
  };

  const retryPlans = async () => {
    setLoadAttempt(attempt => attempt + 1);
    try { await plansQuery.refetch({ locationId }); } catch { /* plansQuery.error renders the failure. */ }
  };

  const exportWorkbook = async (format: "xlsx" | "pdf" = "xlsx") => {
    if (!activeScenario) return;
    try {
      const response = await fetch("/api/bms/restaurant-planning/workbook", {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ locationId: activePlan?.locationId ?? null, planTitle: activePlan?.title, scenarioTitle: activeScenario.title, input: activeScenario.input, language: lang, format }),
      });
      if (!response.ok) throw new Error(planningExportFailureCode(response.status));
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a"); link.href = url; link.download = `restaurant-opening-plan.${format}`; link.click();
      URL.revokeObjectURL(url);
    } catch (error) { message.error(operatorMessage(error, t, "read")); }
  };

  // A second click must not open a second review, which could save the plan twice.
  const reviewing = useRef(false);
  const [reviewBusy, setReviewBusy] = useState(false);
  // Kept until the server answers: saving the same content again after a lost answer replays
  // the first request instead of creating a second plan or version.
  const unanswered = useRef<{ content: string; requestId: string } | null>(null);
  const submit = async (values: any) => {
    if (reviewing.current) return;
    reviewing.current = true; setReviewBusy(true);
    try {
      const input = { ...values };
      delete input.planTitle; delete input.scenarioTitle;
      // A cleared text box means "unknown", which the server expects as null, never "".
      for (const key of Object.keys(input)) if (input[key] === "" || input[key] === undefined) input[key] = null;
      const reviewed = await preview({ variables: { input } });
      const result = reviewed.data?.bmsPreviewRestaurantLaunchScenario;
      if (!result || result.status !== "OK") { message.error(t("restaurant_launch.invalid")); return; }
      const projection = result.projection;
      const command = { planId, scenarioId, locationId, planTitle: values.planTitle, scenarioTitle: values.scenarioTitle, expectedVersion, input };
      const content = JSON.stringify(command);
      if (unanswered.current?.content !== content) unanswered.current = { content, requestId: crypto.randomUUID() };
      const { requestId } = unanswered.current;
      Modal.confirm({
        title: t("restaurant_launch.confirm_title"),
        content: <div><p>{t("restaurant_launch.confirm_body")}</p><p>{t("restaurant_launch.status")}: {launchLabel(projection.status, lang)} · {t("restaurant_launch.runway")}: {launchLabel(projection.runwayStatus, lang)}</p>
          <p>{t("restaurant_launch.initial_investment")}: {moneyText(input.initialInvestment, activeScenario?.currency ?? baseline.data?.bmsRestaurantPlanningBaseline?.currency)}</p>
          {projection.incompleteReasons?.length > 0 && <Typography.Text type="warning">{launchLabels(projection.incompleteReasons, lang)}</Typography.Text>}</div>,
        okText: t("restaurant_launch.save"), cancelText: t("common.cancel"),
        onOk: async () => {
          const result = await save({ variables: { input: { ...command, requestId, confirmed: true } } })
            .catch(error => { message.error(operatorMessage(error, t, "write")); return null; });
          if (!result) return;
          unanswered.current = null;
          const outcome = result.data?.bmsSaveRestaurantLaunchScenario;
          if (outcome?.status === "SAVED") {
            message.success(t("restaurant_launch.saved"));
            setPlanId(outcome.planId); setScenarioId(outcome.scenarioId); setExpectedVersion(Number(outcome.version ?? 0));
            await plansQuery.refetch({ locationId }).catch(() => undefined); // plansQuery.error renders it.
          } else if (outcome?.status === "VERSION_CONFLICT") message.error(t("restaurant_launch.conflict"));
          else if (outcome?.status === "REJECTED" && outcome.errorCode) message.error(operatorMessage(outcome.errorCode, t, "write"));
          else message.error(t("restaurant_launch.invalid"));
        },
      });
    } catch (error) { message.error(operatorMessage(error, t, "write")); }
    finally { reviewing.current = false; setReviewBusy(false); }
  };

  if (permissionsLoading) return <Card loading />;
  // Not an Alert: dismissing it would leave a blank page with no reason.
  if (!canView) return <Card title={t("restaurant_launch.title")}><Empty description={t("restaurant_launch.permission")} /></Card>;

  const money = (value: unknown, currency?: string | null) => value == null ? t("restaurant_launch.unknown") : moneyText(value, currency);
  const economics = activeScenario?.projection?.economics ?? null;
  const baselineData = baseline.data?.bmsRestaurantPlanningBaseline ?? null;
  const applyBaseline = (branch: any) => {
    const s = branch.suggestion ?? {};
    const patch: Record<string, unknown> = {};
    for (const key of ["averageTicket", "transactionsPerDay", "openDaysPerMonth", "variableCostPercent", "seats", "averageDiningMinutes", "guestsPerTransaction"])
      if (s[key] != null) patch[key] = s[key];
    patch.assumptionSource = t("restaurant_launch.baseline_source", { from: baselineData.from, to: baselineData.to, branch: branch.name });
    form.setFieldsValue(patch);
    message.info(t("restaurant_launch.baseline_used"));
  };
  return <div style={{ padding: 24, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 16 }}>
    <AdminPageHeader title={t("restaurant_launch.title")} />
    <Alert closable type="info" showIcon message={t("restaurant_launch.scope")} />
    <Card size="small" title={t("restaurant_launch.related_title")}>
      <Space wrap>
        <Link href="/admin/stock-models">{t("restaurant_launch.menu_prices")}</Link>
        <Link href="/admin/reports">{t("restaurant_launch.actual_reports")}</Link>
        <Link href="/admin/operations">{t("restaurant_launch.operations")}</Link>
        <Link href="/admin/retention-campaigns">{t("restaurant_launch.campaigns")}</Link>
        <Link href="/admin/coupons">{t("restaurant_launch.coupons")}</Link>
        <Link href="/admin/promotions">{t("restaurant_launch.promotions")}</Link>
        <Link href="/admin/settings">{t("restaurant_launch.brand")}</Link>
      </Space>
    </Card>
    <Card size="small" title={t("restaurant_launch.baseline_title")}>
      <Typography.Paragraph type="secondary">{t("restaurant_launch.baseline_hint")}</Typography.Paragraph>
      <Space wrap>
        <span>{t("restaurant_launch.baseline_from")}</span><Input type="date" value={baselineFrom} onChange={e => setBaselineFrom(e.target.value)} style={{ width: 170 }} />
        <span>{t("restaurant_launch.baseline_to")}</span><Input type="date" value={baselineTo} onChange={e => setBaselineTo(e.target.value)} style={{ width: 170 }} />
        <Button loading={baseline.loading} onClick={() => void loadBaseline({ variables: { fromDate: baselineFrom, toDate: baselineTo } })}>{t("restaurant_launch.baseline_load")}</Button>
      </Space>
      {baseline.error && <Alert closable style={{ marginTop: 12 }} type="error" showIcon message={operatorMessage(baseline.error, t, "read")} />}
      {baselineData?.truncated && <Alert closable style={{ marginTop: 12 }} type="warning" showIcon message={t("restaurant_launch.baseline_truncated")} />}
      {baselineData && <Table style={{ marginTop: 12 }} size="small" rowKey="locationId" scroll={{ x: 1100 }} pagination={false} dataSource={baselineData.branches} columns={[
        { title: t("restaurant_launch.branch"), render: (_: unknown, row: any) => row.code ? `${row.code} · ${row.name}` : row.name },
        { title: t("restaurant_launch.sales_days"), render: (_: unknown, row: any) => `${row.salesDays}/${row.periodDays}` },
        { title: t("restaurant_launch.orders"), dataIndex: "orders" },
        { title: t("restaurant_launch.net_revenue"), render: (_: unknown, row: any) => money(row.netRevenue, baselineData.currency) },
        { title: t("restaurant_launch.cost_of_sales"), render: (_: unknown, row: any) => row.costComplete ? money(row.costOfSales, baselineData.currency) : <Tag color="orange">{t("restaurant_launch.cost_incomplete")}</Tag> },
        { title: t("restaurant_launch.checks"), dataIndex: "paidChecks" }, { title: t("restaurant_launch.guests"), dataIndex: "guests" },
        { title: t("restaurant_launch.table_minutes"), render: (_: unknown, row: any) => row.avgTableMinutes ?? "—" },
        { title: t("restaurant_launch.seats"), dataIndex: "activeSeats" },
        { title: t("restaurant_launch.suggested"), render: (_: unknown, row: any) => <Typography.Text style={{ fontSize: 12 }}>
          {[row.suggestion.averageTicket && `${t("restaurant_launch.average_ticket")} ${row.suggestion.averageTicket}`,
            row.suggestion.transactionsPerDay != null && `${t("restaurant_launch.transactions")} ${row.suggestion.transactionsPerDay}`,
            row.suggestion.variableCostPercent && `${t("restaurant_launch.variable_cost")} ${row.suggestion.variableCostPercent}`].filter(Boolean).join(" · ") || "—"}
          {row.suggestion.reasons?.length > 0 && <div><Typography.Text type="warning" style={{ fontSize: 12 }}>{launchLabels(row.suggestion.reasons, lang)}</Typography.Text></div>}
        </Typography.Text> },
        { title: "", render: (_: unknown, row: any) => canEdit ? <Button size="small" onClick={() => applyBaseline(row)}>{t("restaurant_launch.baseline_use")}</Button> : null },
      ]} />}
      {baselineData && <Typography.Paragraph type="secondary" style={{ marginTop: 8, fontSize: 12 }}>{t("restaurant_launch.baseline_caveat")}</Typography.Paragraph>}
    </Card>
    {plansQuery.error && <Alert key={loadAttempt} closable type="error" showIcon message={t("restaurant_launch.loading_error")} description={operatorMessage(plansQuery.error, t)}
      action={<Button size="small" loading={plansQuery.loading} onClick={() => void retryPlans()}>{t("restaurant_launch.retry")}</Button>} />}
    <Card>
      <Space wrap style={{ width: "100%", justifyContent: "space-between" }}>
        <Select aria-label={t("restaurant_launch.branch")} allowClear style={{ minWidth: 240 }} placeholder={t("restaurant_launch.all_branches")}
          value={locationId ?? undefined} onChange={value => { setLocationId(value ?? null); setPlanId(null); setScenarioId(null); }}
          options={(locations.data?.bmsRestaurantLaunchLocations ?? []).filter((row: any) => row.active).map((row: any) => ({ value: row.id, label: row.name }))} />
        <Space wrap>
          <Button icon={<PlusOutlined />} onClick={beginNewPlan}>{t("restaurant_launch.new_plan")}</Button>
          <Button icon={<PlusOutlined />} disabled={!activePlan} onClick={beginNewScenario}>{t("restaurant_launch.new_scenario")}</Button>
          {activeScenario && <Button icon={<DownloadOutlined />} onClick={() => void exportWorkbook("xlsx")}>{t("restaurant_launch.workbook")}</Button>}
          {activeScenario && <Button icon={<DownloadOutlined />} onClick={() => void exportWorkbook("pdf")}>{t("restaurant_launch.pdf")}</Button>}
        </Space>
      </Space>
    </Card>
    <Card title={t("restaurant_launch.plan")} loading={plansQuery.loading}>
      {!plans.length ? <Empty description={t("restaurant_launch.empty")} /> : <Table size="small" rowKey="key" pagination={{ pageSize: 8 }} dataSource={plans.flatMap(plan => plan.scenarios.map(scenario => ({ key: scenario.id, plan, scenario })))}
        columns={[
          { title: t("restaurant_launch.plan_title"), dataIndex: ["plan", "title"] },
          { title: t("restaurant_launch.scenario"), dataIndex: ["scenario", "title"] },
          { title: t("restaurant_launch.version"), dataIndex: ["scenario", "currentVersion"] },
          { title: t("restaurant_launch.status"), render: (_: unknown, row: any) => <Tag color={row.scenario.projection?.status === "COMPLETE" ? "green" : "orange"}>{launchLabel(row.scenario.projection?.status ?? "UNKNOWN", lang)}</Tag> },
          { title: "", render: (_: unknown, row: any) => <Button size="small" onClick={() => selectScenario(row.scenario.id)}>{t("restaurant_launch.scenario")}</Button> },
        ]} />}
    </Card>
    {canEdit && <Card title={t("restaurant_launch.save")}>
      <Form form={form} layout="vertical" onFinish={submit} initialValues={{ ...blank(), planTitle: "", scenarioTitle: "" }}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%, 220px),1fr))", gap: 12 }}>
          <Form.Item name="planTitle" label={t("restaurant_launch.plan_title")} rules={[{ required: true, min: 3, max: 120 }]}><Input maxLength={120} /></Form.Item>
          <Form.Item name="scenarioTitle" label={t("restaurant_launch.scenario_title")} rules={[{ required: true, min: 2, max: 80 }]}><Input maxLength={80} /></Form.Item>
          <Form.Item name="startMonth" label={t("restaurant_launch.start_month")} rules={[{ required: true, pattern: /^\d{4}-(0[1-9]|1[0-2])$/ }]}><Input type="month" /></Form.Item>
          <Form.Item name="horizonMonths" label={t("restaurant_launch.horizon")} rules={[{ required: true }]}><InputNumber min={1} max={36} style={{ width: "100%" }} /></Form.Item>
          <Form.Item name="initialInvestment" label={t("restaurant_launch.initial_investment")}><Input inputMode="decimal" placeholder="0.00" /></Form.Item>
          <Form.Item name="workingCapitalTarget" label={t("restaurant_launch.working_capital")}><Input inputMode="decimal" placeholder="0.00" /></Form.Item>
          <Form.Item name="averageTicket" label={t("restaurant_launch.average_ticket")}><Input inputMode="decimal" placeholder="0.00" /></Form.Item>
          <Form.Item name="transactionsPerDay" label={t("restaurant_launch.transactions")}><InputNumber min={0} max={1000000} style={{ width: "100%" }} /></Form.Item>
          <Form.Item name="openDaysPerMonth" label={t("restaurant_launch.open_days")}><InputNumber min={0} max={31} style={{ width: "100%" }} /></Form.Item>
          <Form.Item name="monthlyGrowthPercent" label={t("restaurant_launch.growth")}><Input inputMode="decimal" placeholder="0.00" /></Form.Item>
          <Form.Item name="variableCostPercent" label={t("restaurant_launch.variable_cost")}><Input inputMode="decimal" placeholder="0.00" /></Form.Item>
        </div>
        <Typography.Title level={5}>{t("restaurant_launch.capacity_title")}</Typography.Title>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%, 200px),1fr))", gap: 12 }}>
          <Form.Item name="seats" label={t("restaurant_launch.seats")}><InputNumber min={1} max={10000} style={{ width: "100%" }} /></Form.Item>
          <Form.Item name="openHoursPerDay" label={t("restaurant_launch.open_hours")}><Input inputMode="decimal" placeholder="10" /></Form.Item>
          <Form.Item name="averageDiningMinutes" label={t("restaurant_launch.dining_minutes")}><InputNumber min={5} max={600} style={{ width: "100%" }} /></Form.Item>
          <Form.Item name="guestsPerTransaction" label={t("restaurant_launch.guests_per_tx")}><Input inputMode="decimal" placeholder="2.5" /></Form.Item>
        </div>
        <Form.Item name="assumptionSource" label={t("restaurant_launch.assumption_source")} rules={[{ required: true, min: 1, max: 500 }]}><Input.TextArea maxLength={500} rows={2} /></Form.Item>
        <Space direction="vertical" style={{ width: "100%" }}>
          <Form.Item name="oneTimeCostsReviewed" valuePropName="checked" noStyle><Checkbox>{t("restaurant_launch.one_time_reviewed")}</Checkbox></Form.Item>
          <Form.Item name="monthlyCostsReviewed" valuePropName="checked" noStyle><Checkbox>{t("restaurant_launch.monthly_reviewed")}</Checkbox></Form.Item>
        </Space>
        <Typography.Title level={5}>{t("restaurant_launch.costs")}</Typography.Title>
        <Form.List name="costs">{(fields, { add, remove }) => <>
          {fields.map(field => <Card key={field.key} size="small" style={{ marginBottom: 8 }}>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%, 150px),1fr))", gap: 8 }}>
              <Form.Item name={[field.name, "label"]} label={t("restaurant_launch.cost_label")} rules={[{ required: true }]}><Input maxLength={100} /></Form.Item>
              <Form.Item name={[field.name, "amount"]} label={t("restaurant_launch.amount")}><Input inputMode="decimal" /></Form.Item>
              <Form.Item name={[field.name, "source"]} label={t("restaurant_launch.source")} rules={[{ required: true }]}><Input maxLength={300} /></Form.Item>
              <Form.Item name={[field.name, "monthOffset"]} label={t("restaurant_launch.month_offset")} initialValue={0}><InputNumber min={0} max={35} style={{ width: "100%" }} /></Form.Item>
              <Form.Item name={[field.name, "repeat"]} label={t("restaurant_launch.repeat")} initialValue="ONCE"><Select options={[{ value: "ONCE", label: t("restaurant_launch.once") }, { value: "MONTHLY", label: t("restaurant_launch.monthly") }]} /></Form.Item>
              <Form.Item noStyle shouldUpdate={(prev, next) => prev.costs?.[field.name]?.repeat !== next.costs?.[field.name]?.repeat}>
                {({ getFieldValue }) => getFieldValue(["costs", field.name, "repeat"]) === "MONTHLY"
                  ? <Form.Item name={[field.name, "endMonthOffset"]} preserve={false} label={t("restaurant_launch.end_month_offset")}><InputNumber min={0} max={35} style={{ width: "100%" }} /></Form.Item> : null}
              </Form.Item>
            </div>
            <Button danger onClick={() => remove(field.name)}>{t("common.remove")}</Button>
          </Card>)}
          <Button icon={<PlusOutlined />} onClick={() => add({ monthOffset: 0, repeat: "ONCE" })}>{t("restaurant_launch.add_cost")}</Button>
        </>}</Form.List>
        <Typography.Title level={5} style={{ marginTop: 18 }}>{t("restaurant_launch.cash_flows")}</Typography.Title>
        <Form.List name="otherFlows">{(fields, { add, remove }) => <>
          {fields.map(field => <Card key={field.key} size="small" style={{ marginBottom: 8 }}>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%, 150px),1fr))", gap: 8 }}>
              <Form.Item name={[field.name, "label"]} label={t("restaurant_launch.cost_label")} rules={[{ required: true }]}><Input maxLength={100} /></Form.Item>
              <Form.Item name={[field.name, "direction"]} label={t("restaurant_launch.direction")} rules={[{ required: true }]}><Select options={[{ value: "INFLOW", label: t("restaurant_launch.inflow") }, { value: "OUTFLOW", label: t("restaurant_launch.outflow") }]} /></Form.Item>
              <Form.Item name={[field.name, "amount"]} label={t("restaurant_launch.amount")}><Input inputMode="decimal" /></Form.Item>
              <Form.Item name={[field.name, "source"]} label={t("restaurant_launch.source")} rules={[{ required: true }]}><Input maxLength={300} /></Form.Item>
              <Form.Item name={[field.name, "monthOffset"]} label={t("restaurant_launch.month_offset")} initialValue={0}><InputNumber min={0} max={35} style={{ width: "100%" }} /></Form.Item>
              <Form.Item name={[field.name, "repeat"]} label={t("restaurant_launch.repeat")} initialValue="ONCE"><Select options={[{ value: "ONCE", label: t("restaurant_launch.once") }, { value: "MONTHLY", label: t("restaurant_launch.monthly") }]} /></Form.Item>
              <Form.Item noStyle shouldUpdate={(prev, next) => prev.otherFlows?.[field.name]?.repeat !== next.otherFlows?.[field.name]?.repeat}>
                {({ getFieldValue }) => getFieldValue(["otherFlows", field.name, "repeat"]) === "MONTHLY"
                  ? <Form.Item name={[field.name, "endMonthOffset"]} preserve={false} label={t("restaurant_launch.end_month_offset")}><InputNumber min={0} max={35} style={{ width: "100%" }} /></Form.Item> : null}
              </Form.Item>
            </div>
            <Button danger onClick={() => remove(field.name)}>{t("common.remove")}</Button>
          </Card>)}
          <Button icon={<PlusOutlined />} onClick={() => add({ monthOffset: 0, repeat: "ONCE" })}>{t("restaurant_launch.add_flow")}</Button>
        </>}</Form.List>
        <Button style={{ marginTop: 20 }} type="primary" htmlType="submit" icon={<SaveOutlined />} loading={reviewBusy || saveState.loading}>{t("restaurant_launch.preview")}</Button>
      </Form>
    </Card>}
    <Card title={t("restaurant_launch.compare")}>
      <Table size="small" rowKey="key" pagination={{ pageSize: 8 }} scroll={{ x: 900 }} dataSource={compareRows} columns={[
        { title: t("restaurant_launch.plan_title"), dataIndex: "plan" }, { title: t("restaurant_launch.scenario"), dataIndex: "scenario" },
        { title: t("restaurant_launch.version"), dataIndex: "version" }, { title: t("restaurant_launch.status"), dataIndex: "status" },
        { title: t("restaurant_launch.one_time"), render: (_: unknown, row: any) => money(row.startup, row.currency) },
        { title: t("restaurant_launch.opening_cash"), render: (_: unknown, row: any) => money(row.firstCash, row.currency) },
        { title: t("restaurant_launch.closing_cash"), render: (_: unknown, row: any) => money(row.lastCash, row.currency) },
        { title: t("restaurant_launch.runway"), dataIndex: "runway" },
        { title: t("restaurant_launch.break_even_sales"), render: (_: unknown, row: any) => money(row.breakEven, row.currency) },
        { title: t("restaurant_launch.payback"), render: (_: unknown, row: any) => row.payback ?? t("restaurant_launch.unknown") },
        { title: t("restaurant_launch.capacity_status"), render: (_: unknown, row: any) => row.capacity ?? t("restaurant_launch.unknown") },
      ]} />
    </Card>
    {activeScenario && <Card title={`${t("restaurant_launch.projection")} · ${activeScenario.title} · v${activeScenario.currentVersion}`}>
      <Tag color={activeScenario.projection?.status === "COMPLETE" ? "green" : "orange"}>{launchLabel(activeScenario.projection?.status, lang)}</Tag>
      {activeScenario.projection?.incompleteReasons?.length > 0 && <Alert key={`${activeScenario.id}:${activeScenario.currentVersion}`} closable style={{ marginBlock: 12 }} type="warning" showIcon message={launchLabels(activeScenario.projection.incompleteReasons, lang)} />}
      <Table size="small" rowKey="month" scroll={{ x: 950 }} pagination={{ pageSize: 12 }} dataSource={monthRows} columns={[
        { title: t("restaurant_launch.start_month"), dataIndex: "month" },
        { title: t("restaurant_launch.sales"), dataIndex: "estimatedSales", render: (value: unknown) => money(value, activeScenario.currency) },
        { title: t("restaurant_launch.cogs"), dataIndex: "estimatedCostOfSales", render: (value: unknown) => money(value, activeScenario.currency) },
        { title: t("restaurant_launch.recurring"), dataIndex: "monthlyCosts", render: (value: unknown) => money(value, activeScenario.currency) },
        { title: t("restaurant_launch.one_time"), dataIndex: "oneTimeCosts", render: (value: unknown) => money(value, activeScenario.currency) },
        { title: t("restaurant_launch.net_cash"), dataIndex: "netCashFlow", render: (value: unknown) => money(value, activeScenario.currency) },
        { title: t("restaurant_launch.closing_cash"), dataIndex: "closingCash", render: (value: unknown) => money(value, activeScenario.currency) },
        { title: t("restaurant_launch.operating_profit"), dataIndex: "operatingProfit", render: (value: unknown) => money(value, activeScenario.currency) },
      ]} />
      <Typography.Title level={5} style={{ marginTop: 20 }}>{t("restaurant_launch.economics_title")}</Typography.Title>
      <Typography.Paragraph type="secondary">{t("restaurant_launch.economics_scope")}</Typography.Paragraph>
      {!economics ? <Alert closable type="info" showIcon message={t("restaurant_launch.economics_resave")} /> : <>
        <Space wrap style={{ marginBottom: 8 }}>
          <Tag color={economics.status === "COMPLETE" ? "green" : "orange"}>{launchLabel(economics.status, lang)}</Tag>
          <Tag color={economics.capacityStatus === "WITHIN_CAPACITY" ? "green" : economics.capacityStatus === "UNKNOWN" ? "default" : "red"}>{launchLabel(economics.capacityStatus, lang)}</Tag>
          <Tag>{launchLabel(`PAYBACK_${economics.paybackStatus}`, lang)}</Tag>
        </Space>
        <Table size="small" rowKey="k" pagination={false} showHeader={false} dataSource={[
          ["margin", economics.contributionMarginPercent], ["fixed_costs", money(economics.openingMonthFixedCosts, activeScenario.currency)],
          ["break_even_sales", money(economics.breakEvenSalesPerMonth, activeScenario.currency)], ["break_even_tx", economics.breakEvenTransactionsPerDay],
          ["first_operating", money(economics.firstMonthOperatingProfit, activeScenario.currency)], ["last_operating", money(economics.lastMonthOperatingProfit, activeScenario.currency)],
          ["payback_basis", economics.paybackBasis ? launchLabel(economics.paybackBasis, lang) : null], ["payback_month", economics.paybackMonth],
          ["guest_capacity", economics.guestCapacityPerDay], ["utilisation_open", economics.openingUtilisationPercent],
          ["utilisation_peak", economics.peakUtilisationPercent], ["utilisation_break_even", economics.breakEvenUtilisationPercent],
          ["missing", economics.reasons?.length ? launchLabels(economics.reasons, lang) : "—"],
        ].map(([k, v]) => ({ k, v }))} columns={[
          { dataIndex: "k", render: (k: string) => t(`restaurant_launch.${k}`) },
          { dataIndex: "v", render: (v: unknown) => v == null ? t("restaurant_launch.unknown") : String(v) },
        ]} />
      </>}
      <Typography.Paragraph type="secondary" style={{ marginTop: 12 }}>{t("restaurant_launch.actual_hint")}</Typography.Paragraph>
      <Link href="/admin/reports">{t("restaurant_launch.open_actual")}</Link>
      <Typography.Title level={5} style={{ marginTop: 20 }}>{t("restaurant_launch.history")}</Typography.Title>
      {history.error && <Alert key={scenarioId} closable type="error" message={operatorMessage(history.error, t)} />}
      <Table size="small" rowKey="id" loading={history.loading} dataSource={history.data?.bmsRestaurantLaunchScenarioHistory ?? []} pagination={{ pageSize: 5 }} columns={[
        { title: t("restaurant_launch.version"), dataIndex: "version" }, { title: t("restaurant_launch.status"), render: (_: unknown, row: any) => launchLabel(row.projection?.status, lang) },
        { title: t("restaurant_launch.start_month"), render: (_: unknown, row: any) => row.input?.startMonth },
        { title: t("restaurant_launch.closing_cash"), render: (_: unknown, row: any) => money(row.projection?.months?.at(-1)?.closingCash, row.currency) },
        { title: t("restaurant_launch.saved_at"), dataIndex: "createdAt", render: (value: string) => formatDate(value, "DD/MM/YYYY HH:mm") },
      ]} />
      <Typography.Paragraph type="secondary">{t("restaurant_launch.export_hint")}</Typography.Paragraph>
    </Card>}
  </div>;
}
