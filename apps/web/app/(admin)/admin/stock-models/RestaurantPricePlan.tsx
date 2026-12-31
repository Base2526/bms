"use client";
import { gql, useApolloClient } from "@apollo/client";
import { Alert, Button, Card, Form, Input, InputNumber, Select, Space, Typography } from "antd";
import { DownloadOutlined } from "@ant-design/icons";
import RestaurantPricePublish from "./RestaurantPricePublish";
import type { PricePlanInput } from "@/lib/bms/restaurantPricePlanning";
import { useState, useRef, useEffect } from "react";
import RecipeCostBasis, {costSelection} from "./RecipeCostBasis";
import { useI18n } from "@/lib/i18nContext";
import { operatorMessage, planningExportFailureCode } from "@/lib/operatorMessage";
import { bangkokDateKey, shopDateTime } from "@/lib/date";
const QUERY = gql`query RestaurantPricePlan($input: BmsRestaurantPricePlanInput!) {
  bmsRestaurantPricePlan(input: $input) { status errorCode
    estimate { recipeId recipeVersion calculatedAt status totalUnitCost foodUnitCost qFactor { percent } }
    scenarios { label status customerTotal netRevenue outputVat gpAmount variableUnitCost contribution
      contributionMarginPercent breakEvenUnits breakEvenCustomerSales targetDailyUnits projectedDailyProfit targetPrice targetPriceStatus
      foodCostPercent targetFoodCostPrice targetFoodCostStatus }
  }
}`;
export default function RestaurantPricePlan({ recipeId }: { recipeId: string }) {
  const { t, lang } = useI18n();
  const client = useApolloClient();
  const revision=useRef(0);
  useEffect(()=>()=>{revision.current++;},[]);
  const [result, setResult] = useState<any>(null), [error, setError] = useState<string | null>(null), [loading, setLoading] = useState(false);
  const [plan,setPlan] = useState<PricePlanInput|null>(null);
  const [exporting, setExporting] = useState(false);
  const blank = () => ({ vatMode: "NONE", vatPercent: 0, gpPercent: 0, gpBasis: "NET_REVENUE", extraUnitCost: 0 });
  const states: Record<string, string> = { COMPLETE: t("restaurant_price_plan.complete"), INCOMPLETE_COST: t("restaurant_price_plan.missing_cost"),
    INCOMPLETE_FIXED_COST: t("restaurant_price_plan.missing_fixed"), NON_POSITIVE_CONTRIBUTION: t("restaurant_price_plan.non_positive"),
    UNREACHABLE: t("restaurant_price_plan.unreachable"), NOT_REQUESTED: t("restaurant_price_plan.not_requested") };
  const show = (value: number | null, suffix = "") => value == null ? t("restaurant_price_plan.unknown") : `${value.toLocaleString(undefined, { maximumFractionDigits: 2 })}${suffix}`;
  const numericFields = [
    { name: "price", label: t("restaurant_price_plan.price"), max: 1_000_000_000, required: true },
    { name: "vatPercent", label: t("restaurant_price_plan.vat_rate"), max: 100, required: true },
    { name: "gpPercent", label: t("restaurant_price_plan.gp_rate"), max: 100, required: true },
    { name: "extraUnitCost", label: t("restaurant_price_plan.extra"), max: 1_000_000_000, required: true },
    { name: "expectedDailyUnits", label: t("restaurant_price_plan.units"), max: 1_000_000, required: false },
    { name: "targetMarginPercent", label: t("restaurant_price_plan.target_margin"), max: 99.99, required: false },
    { name: "targetFoodCostPercent", label: t("restaurant_price_plan.target_food_cost"), max: 100, required: false },
  ];
  async function calculate(values: any) {
    const request=++revision.current;
    setResult(null); setPlan(null); setError(null); setLoading(true);
    try {
      const response = await client.query({ query: QUERY, fetchPolicy: "no-cache", variables: { input: {
        recipeId, ...costSelection(values.costSelection), assumptionSource: values.assumptionSource, dailyFixedCost: values.dailyFixedCost ?? null, dailyTargetProfit: values.dailyTargetProfit,
        scenarios: values.scenarios.map((s: any) => ({ label: s.label, price: s.price, vatMode: s.vatMode, vatPercent: s.vatPercent,
          gpPercent: s.gpPercent, gpBasis: s.gpBasis, extraUnitCost: s.extraUnitCost,
          expectedDailyUnits: s.expectedDailyUnits ?? null, targetMarginPercent: s.targetMarginPercent ?? null,
          targetFoodCostPercent: s.targetFoodCostPercent ?? null })),
      } } });
      if (request!==revision.current) return;
      const data = response.data.bmsRestaurantPricePlan;
      if (data.status !== "OK") setError(operatorMessage(data.errorCode,t)); else { setResult(data); setPlan({ recipeId,...costSelection(values.costSelection),assumptionSource:values.assumptionSource,scenarios:values.scenarios,dailyTargetProfit:values.dailyTargetProfit, dailyFixedCost:values.dailyFixedCost??null }); }
    } catch (e) { if(request===revision.current) setError(operatorMessage(e,t)); }
    finally { if(request===revision.current) setLoading(false); }
  }
  async function exportWorkbook() {
    if (!plan) return;
    setExporting(true);
    try {
      const response = await fetch("/api/bms/restaurant-planning/workbook", {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          input: { startMonth: bangkokDateKey().slice(0, 7), horizonMonths: 12, initialInvestment: null,
            workingCapitalTarget: null, averageTicket: null, transactionsPerDay: null, openDaysPerMonth: null,
            monthlyGrowthPercent: null, variableCostPercent: null, oneTimeCostsReviewed: false, monthlyCostsReviewed: false,
            costs: [], otherFlows: [], assumptionSource: "No opening-plan assumptions supplied" },
          locationId: plan.locationId ?? null, menuPlan: plan, language: lang,
        }),
      });
      if (!response.ok) throw new Error(planningExportFailureCode(response.status));
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a"); link.href = url; link.download = "restaurant-menu-cost-and-price.xlsx"; link.click();
      URL.revokeObjectURL(url);
    } catch (e) { setError(operatorMessage(e, t, "read")); }
    finally { setExporting(false); }
  }
  return <>
    <Alert closable showIcon type="info" message={t("restaurant_price_plan.scope")} description={t("restaurant_price_plan.basis")} style={{ marginBottom: 16 }} />
    <Form layout="vertical" disabled={loading} initialValues={{ dailyTargetProfit: 0, scenarios: [blank()] }}
      onFinish={values => void calculate(values)} onValuesChange={() => { revision.current++;setLoading(false);setResult(null); setPlan(null); setError(null); }}>
      <RecipeCostBasis/>
      <Form.Item name="assumptionSource" label={t("restaurant_price_plan.source")} rules={[{ required: true, whitespace: true, max: 500 }]}><Input.TextArea rows={2} maxLength={500} /></Form.Item>
      <Space wrap align="start">
        <Form.Item name="dailyFixedCost" label={t("restaurant_price_plan.fixed")}><InputNumber min={0} max={1_000_000_000} precision={2} /></Form.Item>
        <Form.Item name="dailyTargetProfit" label={t("restaurant_price_plan.target_profit")} rules={[{ required: true }]}><InputNumber min={0} max={1_000_000_000} precision={2} /></Form.Item>
      </Space>
      <Form.List name="scenarios">{(fields, { add, remove }) => <>
        {fields.map(field => <Card key={field.key} size="small" style={{ marginBottom: 12 }} title={`${t("restaurant_price_plan.scenario")} ${field.name + 1}`}
          extra={fields.length > 1 && <Button onClick={() => remove(field.name)}>{t("restaurant_price_plan.remove")}</Button>}>
          <Form.Item name={[field.name, "label"]} label={t("restaurant_price_plan.label")} rules={[{ required: true, whitespace: true, max: 60 }]}><Input maxLength={60} /></Form.Item>
          <Space wrap align="start">
            <Form.Item name={[field.name, "vatMode"]} label={t("restaurant_price_plan.vat_mode")} rules={[{ required: true }]}><Select style={{ width: 180 }} options={[
              { value: "NONE", label: t("restaurant_price_plan.vat_none") }, { value: "INCLUSIVE", label: t("restaurant_price_plan.vat_inclusive") }, { value: "EXCLUSIVE", label: t("restaurant_price_plan.vat_exclusive") },
            ]} /></Form.Item>
            <Form.Item name={[field.name, "gpBasis"]} label={t("restaurant_price_plan.gp_basis")} rules={[{ required: true }]}><Select style={{ width: 180 }} options={[
              { value: "NET_REVENUE", label: t("restaurant_price_plan.net") }, { value: "CUSTOMER_TOTAL", label: t("restaurant_price_plan.gross") },
            ]} /></Form.Item>
            {numericFields.map(item => <Form.Item key={item.name} name={[field.name, item.name]} label={item.label} rules={[{ required: item.required }]}>
              <InputNumber min={item.name === "targetFoodCostPercent" ? 0.01 : 0} max={item.max} precision={item.name === "expectedDailyUnits" ? 0 : 2} />
            </Form.Item>)}
          </Space>
        </Card>)}
        <Button disabled={loading || fields.length >= 12} onClick={() => add(blank())}>{t("restaurant_price_plan.add")}</Button>
      </>}</Form.List>
      <Button type="primary" htmlType="submit" loading={loading} style={{ margin: 12 }}>{t("restaurant_price_plan.calculate")}</Button>
    </Form>
    {error && <Alert closable type="error" showIcon message={t("restaurant_price_plan.error")} description={error} />}
    {result && <section aria-label={t("restaurant_price_plan.results")}>
      {plan && <Button icon={<DownloadOutlined />} loading={exporting} onClick={() => void exportWorkbook()} style={{ marginBottom: 12 }}>
        {t("restaurant_price_plan.export_workbook")}
      </Button>}
      <Typography.Paragraph type="secondary">{t("restaurant_price_plan.rounding")}</Typography.Paragraph>
      <Typography.Paragraph>{t("restaurant_price_plan.observation")}: v{result.estimate.recipeVersion} · {shopDateTime(result.estimate.calculatedAt, lang)}<br />
        {t("restaurant_price_plan.cost")}: {show(result.estimate.totalUnitCost, " THB")}<br />
        {t("restaurant_price_plan.food_cost")}: {show(result.estimate.foodUnitCost, " THB")} · {t("admin_stock.q_factor_name")}: {result.estimate.qFactor ? `${result.estimate.qFactor.percent}%` : t("admin_stock.q_factor_none")}</Typography.Paragraph>
      {result.scenarios.map((row: any, scenarioIndex: number) => <Card key={row.label} title={row.label} style={{ marginBottom: 12 }}>
        <Alert closable type={row.status === "COMPLETE" ? "info" : "warning"} message={states[row.status] ?? row.status} />
        <dl style={{ overflowWrap: "anywhere" }}>{[
          [t("restaurant_price_plan.gross"), show(row.customerTotal, " THB")], [t("restaurant_price_plan.net"), show(row.netRevenue, " THB")],
          [t("restaurant_price_plan.vat_amount"), show(row.outputVat, " THB")], [t("restaurant_price_plan.gp_amount"), show(row.gpAmount, " THB")],
          [t("restaurant_price_plan.food_cost_percent"), show(row.foodCostPercent, "%")],
          [t("restaurant_price_plan.target_food_cost_price"), `${show(row.targetFoodCostPrice, " THB")} · ${row.targetFoodCostStatus === "INCOMPLETE_COST" ? t("admin_stock.food_cost_no_cost") : row.targetFoodCostStatus === "NOT_REQUESTED" ? t("restaurant_price_plan.food_cost_not_requested") : states.COMPLETE}`],
          [t("restaurant_price_plan.variable"), show(row.variableUnitCost, " THB")], [t("restaurant_price_plan.contribution"), show(row.contribution, " THB")],
          [t("restaurant_price_plan.margin"), show(row.contributionMarginPercent, "%")], [t("restaurant_price_plan.break_even"), show(row.breakEvenUnits)],
          [t("restaurant_price_plan.break_sales"), show(row.breakEvenCustomerSales, " THB")], [t("restaurant_price_plan.target_units"), show(row.targetDailyUnits)],
          [t("restaurant_price_plan.projected"), show(row.projectedDailyProfit, " THB")],
          [t("restaurant_price_plan.target_price"), `${show(row.targetPrice, " THB")} · ${states[row.targetPriceStatus] ?? row.targetPriceStatus}`],
        ].map(([label, value]) => <div key={label} style={{ marginBlock: 8 }}><dt>{label}</dt><dd style={{ marginInlineStart: 0, fontWeight: 600 }}>{value}</dd></div>)}</dl>
        {plan && <Typography.Paragraph type="secondary" style={{ borderTop: "1px solid rgba(128,128,128,.25)", paddingTop: 12 }}>{t("restaurant_price_plan.not_in_use")}</Typography.Paragraph>}
        {plan && <RestaurantPricePublish plan={plan} scenarioIndex={scenarioIndex}/> }
      </Card>)}
    </section>}
  </>;
}
