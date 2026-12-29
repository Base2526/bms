"use client";

import { useUiText } from "@/lib/useUiText";
import Link from "next/link";
import { useState } from "react";
import { gql, useQuery, useMutation } from "@apollo/client";
import { Card, Row, Col, Button, Tag, Progress, message, Alert, Typography, Space, Divider, List, Input, InputNumber, Modal } from "antd";
import { CheckOutlined, ReloadOutlined, RobotOutlined, ThunderboltOutlined, KeyOutlined, BarChartOutlined, WarningOutlined } from "@ant-design/icons";
import { useI18n } from "@/lib/i18nContext";
import { aiCreditCapacity } from "@/lib/aiUsageClient";
import PlanAiChangeNotice from "@/components/billing/PlanAiChangeNotice";
import CapacityNotice from "@/components/billing/CapacityNotice";
import FeatureAccessNotice, { PlanFeatureList } from "@/components/billing/FeatureAccessNotice";

const { Text, Paragraph } = Typography;

const Q = gql`
  query {
    bmsIsPlatformAdmin
    bmsFeatureAccess { feature minimumPlan allowed source available }
    bmsBilling {
      plan { code name price_monthly price_yearly max_products max_channels max_orders_month max_users ai_credits_monthly ai_credits_next_monthly ai_credits_change_at }
      usage { products channels orders_month users }
      plans { code name price_monthly price_yearly max_products max_channels max_branches max_devices max_orders_month max_users ai_credits_monthly ai_credits_next_monthly ai_credits_change_at feature_keys unavailable_feature_keys }
    }
    bmsAiUsage {
      billingMode count limit remaining unlimited planCode planName
      requestCount sharedRequests byokRequests blockedRequests
      grantedCredits bonusCredits adjustedCredits billableCredits providerCalls actualCostUsd unpricedProviderCalls
      inputTokens outputTokens
    }
    bmsAiConfig { has_key model }
    bmsAiCreditLedger(limit: 12) {
      id yearMonth entryType amount balanceAfter referenceType referenceId note createdAt
    }
    bmsAiUsageBreakdown(limit: 12) {
      feature requests billableCredits providerCalls unpricedProviderCalls actualCostUsd
      inputTokens outputTokens
    }
  }
`;
const M = gql`mutation ($planCode: String!) { bmsChangePlan(planCode: $planCode) }`;
const M_ADJUST = gql`mutation ($amount: Int!, $note: String) { bmsAdjustAiCredits(amount: $amount, note: $note) }`;

type TFn = (key: string, vars?: Record<string, string | number>) => string;
const lim = (v: number, t: TFn) => (v < 0 ? t("admin_billing.unlimited") : v);
const pct = (used: number, max: number) => (max < 0 ? 0 : Math.min(100, Math.round((used / Math.max(max, 1)) * 100)));

function formatNumber(n: number) {
  return n.toLocaleString("en-US");
}

function aiQuotaStatus(aiUsage: any) {
  if (!aiUsage) return "normal";
  if (aiUsage.unlimited || aiUsage.limit < 0) return "normal";
  if (aiUsage.remaining === 0) return "exhausted";
  const usedPct = pct(aiUsage.count, aiCreditCapacity(aiUsage));
  if (usedPct >= 100) return "exhausted";
  if (usedPct >= 80) return "warning";
  return "normal";
}

function labelForFeature(feature: string) {
  switch (feature) {
    case "staff_assistant":
      return "Staff assistant";
    case "customer_tool_loop":
      return "Inbox AI replies";
    case "stock_reply":
      return "Product / stock";
    case "coupon_wallet":
      return "Coupon / promo";
    default:
      return feature.replace(/_/g, " ");
  }
}

function usageTone(status: string) {
  if (status === "exhausted") return { accent: "#ff4d4f", soft: "#fff1f0", border: "#ffccc7" };
  if (status === "warning") return { accent: "#faad14", soft: "#fffbe6", border: "#ffe58f" };
  return { accent: "#1677ff", soft: "#f0f5ff", border: "#adc6ff" };
}

type BillingLedgerRow = {
  id?: string;
  date?: string;
  entryType?: string;
  type?: string;
  amount: number;
  balanceAfter?: number;
  balance?: number;
  note?: string | null;
  referenceType?: string | null;
  createdAt?: string;
};

function buildBreakdownRows(rows: Array<{ feature: string; requests: number; billableCredits: number; providerCalls: number; unpricedProviderCalls: number; actualCostUsd: number; inputTokens: number; outputTokens: number }> | undefined) {
  const colors = ["#1677ff", "#13c2c2", "#722ed1", "#52c41a", "#fa8c16", "#eb2f96"];
  return (rows ?? []).map((row, idx) => ({
    label: labelForFeature(row.feature),
    value: row.billableCredits,
    requests: row.requests,
    providerCalls: row.providerCalls,
    unpricedProviderCalls: row.unpricedProviderCalls,
    actualCostUsd: row.actualCostUsd,
    tokens: Number(row.inputTokens) + Number(row.outputTokens),
    color: colors[idx % colors.length],
  }));
}

function AiMetricCard({
  title,
  value,
  subtitle,
  accent,
}: {
  title: string;
  value: string;
  subtitle: string;
  accent: string;
}) {
  return (
    <Card
      size="small"
      bodyStyle={{ padding: 18 }}
      style={{
        borderRadius: 16,
        background: `linear-gradient(180deg, ${accent}12 0%, #ffffff 100%)`,
        borderColor: `${accent}33`,
        boxShadow: "0 8px 24px rgba(15, 23, 42, 0.06)",
      }}
    >
      <Text type="secondary">{title}</Text>
      <div style={{ fontSize: 30, fontWeight: 800, marginTop: 10, lineHeight: 1.1 }}>{value}</div>
      <Text type="secondary">{subtitle}</Text>
    </Card>
  );
}

const Q_BILLING_MODE = gql`query AiBillingMode {
  bmsAiUsage { billingMode }
}`;

export default function Page() {
  const { t } = useI18n();
  const { data, error } = useQuery(Q_BILLING_MODE, { fetchPolicy: "cache-and-network" });
  if (error) return <Alert closable type="error" showIcon message={t("admin_billing.load_error")} />;
  if (!data?.bmsAiUsage) return <Card loading />;
  return data.bmsAiUsage.billingMode === "PLAN_POINTS" ? <CloudBilling /> : <LocalAiUsage />;
}

const Q_LOCAL_AI = gql`query LocalAiUsage {
  bmsAiUsage {
    billingMode connectionProvider connectionModel yearMonth resetsAt requestCount
    providerCalls inputTokens outputTokens actualCostUsd unpricedProviderCalls
  }
  bmsAiUsageBreakdown(limit: 12) {
    feature requests providerCalls inputTokens outputTokens actualCostUsd unpricedProviderCalls
  }
}`;

function LocalAiUsage() {
  const { t } = useI18n();
  const { data, loading, error, refetch } = useQuery(Q_LOCAL_AI, { fetchPolicy: "cache-and-network", pollInterval: 30000 });
  if (error) return <Alert closable type="error" showIcon message={t("admin_billing.load_error")} />;
  const usage = data?.bmsAiUsage;
  if (!usage) return <Card loading />;
  const configured = usage.billingMode === "LOCAL_OWN_KEY";
  return <div>
    <Space wrap style={{ width: "100%", justifyContent: "space-between", marginBottom: 16 }}>
      <h2>{t("retail_local_ai.title")}</h2>
      <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void refetch()}>{t("ai_limit.refresh")}</Button>
    </Space>
    <Card style={{ marginBottom: 16 }} title="Retail Local">
      <Alert closable showIcon type="info" message={t(configured ? "retail_local_ai.own_key" : "retail_local_ai.unconfigured")}
        description={t(configured ? "retail_local_ai.own_key_help" : "retail_local_ai.setup_help")} />
      {configured && <p>{usage.connectionProvider} · {usage.connectionModel}</p>}
      <p><Link href="/admin/settings?focus=ai">{t("retail_local_ai.settings")}</Link></p>
      <Text type="secondary">{t("retail_local_ai.period", { month: usage.yearMonth })}</Text>
    </Card>
    <Row gutter={[16, 16]}>
      <Col xs={24} md={8}><AiMetricCard title={t("retail_local_ai.requests")} value={formatNumber(usage.requestCount)}
        subtitle={t("retail_local_ai.attempts", { count: usage.providerCalls })} accent="#1677ff" /></Col>
      <Col xs={24} md={8}><AiMetricCard title={t("admin_billing.card_tokens")} value={formatNumber(usage.inputTokens + usage.outputTokens)}
        subtitle={t("retail_local_ai.tokens", { input: usage.inputTokens, output: usage.outputTokens })} accent="#13c2c2" /></Col>
      <Col xs={24} md={8}><AiMetricCard title={t("admin_billing.card_estimated_cost")} value={`$${Number(usage.actualCostUsd).toLocaleString("en-US", { minimumFractionDigits: 4, maximumFractionDigits: 8 })}`}
        subtitle={t("admin_billing.cost_subtitle")} accent="#722ed1" /></Col>
    </Row>
    {usage.unpricedProviderCalls > 0 && <Alert closable showIcon type="info" style={{ marginTop: 16 }}
      message={t("admin_billing.unpriced_calls", { count: usage.unpricedProviderCalls })} />}
    <Card title={t("retail_local_ai.breakdown")} style={{ marginTop: 16 }}>
      <List dataSource={data?.bmsAiUsageBreakdown ?? []} locale={{ emptyText: t("admin_billing.no_usage_data") }}
        renderItem={(row: any) => <List.Item><Space direction="vertical">
          <Text strong>{labelForFeature(row.feature)}</Text>
          <Text>{t("retail_local_ai.feature_usage", { requests: row.requests, tokens: row.inputTokens + row.outputTokens })}</Text>
        </Space></List.Item>} />
    </Card>
  </div>;
}

function CloudBilling() {
  const uiText = useUiText();
  const { t } = useI18n();
  const [modal, modalContext] = Modal.useModal();
  const { data, loading, error, refetch } = useQuery(Q, { fetchPolicy: "cache-and-network" });
  const canManageEntitlements = data?.bmsIsPlatformAdmin === true;
  const [adjustAmount, setAdjustAmount] = useState<number>(1000);
  const [adjustNote, setAdjustNote] = useState<string>("");
  const [changePlan, { loading: changing }] = useMutation(M, {
    onCompleted: () => { message.success(t("admin_billing.plan_changed")); refetch(); },
    onError: (e) => message.error(e?.message || t("admin_billing.plan_change_failed")),
  });
  const [adjustCredits, { loading: adjustingCredits }] = useMutation(M_ADJUST, {
    onCompleted: () => {
      message.success(t("admin_billing.credits_adjusted"));
      refetch();
    },
    onError: (e) => message.error(e?.message || t("admin_billing.credits_adjust_failed")),
  });

  if (error) return <Alert closable type="error" message={t("admin_billing.load_error")} description={error.message} showIcon />;

  const b = data?.bmsBilling;
  const cur = b?.plan;
  const usage = b?.usage;
  const plans = b?.plans || [];
  const aiUsage = data?.bmsAiUsage;
  const aiConfig = data?.bmsAiConfig;
  const hasByok = !!aiConfig?.has_key;
  const aiCreditsTotal = aiUsage?.unlimited
    ? -1
    : aiCreditCapacity(aiUsage);
  const aiCreditsUsed = Number(aiUsage?.count ?? 0);
  const aiCreditsRemaining = Number(aiUsage?.remaining ?? 0);
  // โทเคนไม่เข้าสูตรโควตาและไม่เข้า usagePercent โดยตั้งใจ — เป็นคนละหน่วยกับ `limit`
  const aiTokensTotal = Number(aiUsage?.inputTokens ?? 0) + Number(aiUsage?.outputTokens ?? 0);
  const aiStatus = aiQuotaStatus(aiUsage);
  const ledger: BillingLedgerRow[] = data?.bmsAiCreditLedger ?? [];
  const usagePercent = aiCreditsTotal < 0 ? 0 : pct(aiCreditsUsed, aiCreditsTotal);
  const tone = usageTone(aiStatus);
  const split = buildBreakdownRows(data?.bmsAiUsageBreakdown);

  return (
    <div>
      {modalContext}
      <div style={{ marginBottom: 16 }}>
        <Space style={{ width: "100%", justifyContent: "space-between" }} wrap>
          <h2 style={{ margin: 0 }}>{uiText("admin_ui.en_billing_plan_c8f15")}</h2>
          <Button icon={<ReloadOutlined />} onClick={() => refetch()} loading={loading}>{uiText("admin_ui.en_refresh_56e3b")}</Button>
        </Space>
      </div>

      {cur && usage && (
        <Card style={{ marginBottom: 16 }} title={<>{t("admin_billing.current_plan")}<Tag color="blue">{cur.name}</Tag>{cur.price_monthly > 0 ? `${cur.price_monthly.toLocaleString()}${t("admin_billing.per_month")}` : t("admin_billing.free")}</>}>
          <Row gutter={16}>
            <Col xs={24} md={6}>
              <Text type="secondary">{t("admin_billing.label_products")}</Text>
              <Progress percent={pct(usage.products, cur.max_products)} format={() => `${usage.products}/${lim(cur.max_products, t)}`} status={cur.max_products>=0 && usage.products>=cur.max_products ? "exception":"active"} />
            </Col>
            <Col xs={24} md={6}>
              <Text type="secondary">{t("admin_billing.label_channels")}</Text>
              <div>{usage.channels}</div>
            </Col>
            <Col xs={24} md={6}>
              <Text type="secondary">{t("admin_billing.label_orders_month")}</Text>
              <Progress percent={pct(usage.orders_month, cur.max_orders_month)} format={() => `${usage.orders_month}/${lim(cur.max_orders_month, t)}`} />
            </Col>
            <Col xs={24} md={6}>
              <Text type="secondary">{uiText("admin_ui.en_staff_a4730")}</Text>
              <Progress percent={pct(usage.users, cur.max_users)} format={() => `${usage.users}/${lim(cur.max_users, t)}`} status={cur.max_users>=0 && usage.users>=cur.max_users ? "exception":"active"} />
            </Col>
          </Row>
          <PlanAiChangeNotice plan={cur} />
          {(data?.bmsFeatureAccess ?? []).map((access:any) => <FeatureAccessNotice key={access.feature} access={access} />)}
          <CapacityNotice />
          <Paragraph type="secondary">{t(plans.some((p: any) => p.unavailable_feature_keys?.includes("REPORT_SCHEDULE")) ? "admin_billing.feature_policy_schedule_paused" : "admin_billing.feature_policy")}</Paragraph>
          <Paragraph type="secondary" style={{ marginTop: 12, marginBottom: 0 }}>{t("admin_billing.capacity_policy")}</Paragraph>
        </Card>
      )}

      <Card
        style={{ marginBottom: 16, borderRadius: 20, overflow: "hidden", boxShadow: "0 12px 28px rgba(15, 23, 42, 0.06)" }}
        bodyStyle={{ padding: 0 }}
      >
        <div style={{ padding: 24, background: `linear-gradient(135deg, ${tone.soft} 0%, #ffffff 60%)`, borderBottom: "1px solid #f0f0f0" }}>
          <Row gutter={[16, 16]} align="middle">
            <Col xs={24} lg={16}>
              <Space direction="vertical" size={8} style={{ width: "100%" }}>
                <Space wrap>
                  <Tag color="purple" style={{ borderRadius: 999, paddingInline: 10 }}>{uiText("admin_ui.en_ai_points_afd1d")}</Tag>
                  {hasByok && <Tag color="green" style={{ borderRadius: 999, paddingInline: 10 }}>BYOK</Tag>}
                  {!hasByok && <Tag color={aiStatus === "warning" ? "gold" : aiStatus === "exhausted" ? "red" : "blue"} style={{ borderRadius: 999, paddingInline: 10 }}>{aiUsage?.planName ?? "-"}</Tag>}
                </Space>
                <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                  <div style={{ width: 52, height: 52, borderRadius: 16, background: tone.accent, color: "#fff", display: "grid", placeItems: "center", boxShadow: "0 10px 24px rgba(0,0,0,0.12)" }}>
                    <RobotOutlined style={{ fontSize: 24 }} />
                  </div>
                  <div>
                    <div style={{ fontSize: 28, fontWeight: 800, lineHeight: 1.15 }}>{uiText("admin_ui.en_ai_point_c97bb")}</div>
                    <Text type="secondary" style={{ fontSize: 15 }}>
                  {hasByok ? t("admin_billing.byok_note") : t("admin_billing.credits_note")}
                    </Text>
                  </div>
                </div>
              </Space>
            </Col>
            <Col xs={24} lg={8}>
              <Card
                size="small"
                bodyStyle={{ padding: 16 }}
                style={{ borderRadius: 16, borderColor: tone.border, background: "#ffffffcc", backdropFilter: "blur(6px)" }}
              >
                <Text type="secondary">{t("admin_billing.ai_policy_today")}</Text>
                <div style={{ fontSize: 16, fontWeight: 700, marginTop: 6 }}>
                  {hasByok ? t("admin_billing.policy_byok") : aiStatus === "exhausted" ? t("admin_billing.policy_exhausted") : aiStatus === "warning" ? t("admin_billing.policy_warning") : t("admin_billing.policy_normal")}
                </div>
                <Text type="secondary">{t("admin_billing.policy_source_note")}</Text>
              </Card>
            </Col>
          </Row>
        </div>

        <div style={{ padding: 24 }}>
        <Alert closable
          type="info"
          showIcon
          style={{ marginBottom: 16, borderRadius: 14 }}
          message={t("admin_billing.credits_alert_title")}
          description={t("admin_billing.credits_alert_desc")}
        />

        <Card
          size="small"
          title={t("admin_billing.calculation_title")}
          style={{ marginBottom: 16, borderRadius: 16 }}
        >
          <Paragraph type="secondary" style={{ marginBottom: 16 }}>
            {t("admin_billing.calculation_intro")}
          </Paragraph>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(230px, 100%), 1fr))", gap: 12 }}>
            {[
              ["1", "calculation_credit_title", "calculation_credit_desc"],
              ["2", "calculation_calls_title", "calculation_calls_desc"],
              ["3", "calculation_token_title", "calculation_token_desc"],
              ["4", "calculation_audit_title", "calculation_audit_desc"],
            ].map(([step, titleKey, descKey]) => (
              <div key={step} style={{ padding: 14, border: "1px solid #f0f0f0", borderRadius: 14, background: "#fafcff" }}>
                <Space align="start">
                  <Tag color="blue" style={{ borderRadius: 999, marginTop: 1 }}>{step}</Tag>
                  <div>
                    <Text strong>{t(`admin_billing.${titleKey}`)}</Text>
                    <Paragraph type="secondary" style={{ margin: "4px 0 0", fontSize: 13 }}>
                      {t(`admin_billing.${descKey}`)}
                    </Paragraph>
                  </div>
                </Space>
              </div>
            ))}
          </div>
          <Alert closable
            type="success"
            showIcon
            style={{ marginTop: 14, borderRadius: 12 }}
            message={t("admin_billing.calculation_example_title")}
            description={t("admin_billing.calculation_example_desc")}
          />
        </Card>

        <Alert closable showIcon type="info" style={{ marginBottom: 16 }}
          message={t("admin_billing.points_policy")}
          description={t("admin_billing.next_month_start")} />
        <Row gutter={[16, 16]} style={{ marginBottom: 8 }}>
          <Col xs={24} md={12} lg={6}>
            <AiMetricCard title={t("admin_billing.card_remaining")} value={aiCreditsRemaining < 0 ? t("admin_billing.unlimited") : formatNumber(aiCreditsRemaining)} subtitle={hasByok ? t("admin_billing.byok_rate_limit") : t("admin_billing.from_total", { total: aiCreditsTotal < 0 ? t("admin_billing.unlimited") : formatNumber(aiCreditsTotal) })} accent={tone.accent} />
          </Col>
          <Col xs={24} md={12} lg={6}>
            <AiMetricCard title={t("admin_billing.card_used_this_month")} value={formatNumber(aiCreditsUsed)} subtitle={t("admin_billing.requests_total_month", { count: formatNumber(aiUsage?.requestCount ?? aiUsage?.count ?? 0), calls: formatNumber(aiUsage?.providerCalls ?? 0) })} accent="#13c2c2" />
          </Col>
          <Col xs={24} md={12} lg={6}>
            <AiMetricCard title={t("admin_billing.card_tokens")} value={formatNumber(aiTokensTotal)} subtitle={t("admin_billing.tokens_subtitle", { input: formatNumber(aiUsage?.inputTokens ?? 0), output: formatNumber(aiUsage?.outputTokens ?? 0) })} accent="#2f54eb" />
          </Col>
          <Col xs={24} md={12} lg={6}>
            <AiMetricCard title={t("admin_billing.card_estimated_cost")} value={`$${Number(aiUsage?.actualCostUsd ?? 0).toLocaleString("en-US", { minimumFractionDigits: 4, maximumFractionDigits: 8 })}`} subtitle={aiUsage?.unpricedProviderCalls > 0 ? `${t("admin_billing.cost_subtitle")} · ${t("admin_billing.unpriced_calls", { count: aiUsage.unpricedProviderCalls })}` : t("admin_billing.cost_subtitle")} accent="#722ed1" />
          </Col>
        </Row>

        <Row gutter={[16, 16]}>
          <Col xs={24} lg={15}>
            <Card size="small" title={uiText("admin_ui.en_ai_point_usage_b9388")} style={{ borderRadius: 16 }}>
              {hasByok ? (
                <Alert closable type="success" showIcon style={{ borderRadius: 14 }} message={t("admin_billing.byok_alert_title")} description={t("admin_billing.byok_alert_desc")} />
              ) : (
                <>
                  <Space style={{ width: "100%", justifyContent: "space-between", marginBottom: 12 }} wrap>
                    <div>
                      <div style={{ fontSize: 14, color: "#8c8c8c" }}>{t("admin_billing.used_this_month")}</div>
                      <div style={{ fontSize: 22, fontWeight: 800, color: tone.accent }}>{aiUsage?.unlimited ? t("admin_billing.unlimited") : `${usagePercent}%`}</div>
                    </div>
                    <Tag color={aiStatus === "warning" ? "gold" : aiStatus === "exhausted" ? "red" : "blue"} style={{ borderRadius: 999, paddingInline: 10, fontSize: 13 }}>
                      {aiStatus === "warning" ? t("admin_billing.status_warning") : aiStatus === "exhausted" ? t("admin_billing.status_exhausted") : t("admin_billing.status_normal")}
                    </Tag>
                  </Space>
                  <Progress
                    percent={usagePercent}
                    status={aiStatus === "exhausted" ? "exception" : aiStatus === "warning" ? "active" : "normal"}
                    format={() => aiCreditsTotal < 0 ? t("admin_billing.unlimited") : `${formatNumber(aiCreditsUsed)} / ${formatNumber(aiCreditsTotal)}`}
                    strokeColor={tone.accent}
                  />
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12, marginTop: 12 }}>
                    <Card size="small" style={{ borderRadius: 14 }}>
                      <Text type="secondary">{uiText("admin_ui.en_alert_threshold_f9620")}</Text>
                      <div style={{ fontWeight: 700, fontSize: 20, marginTop: 6 }}>80%</div>
                    </Card>
                    <Card size="small" style={{ borderRadius: 14 }}>
                      <Text type="secondary">{t("admin_billing.next_reset")}</Text>
                      <div style={{ fontWeight: 700, fontSize: 20, marginTop: 6 }}>{t("admin_billing.next_month_start")}</div>
                    </Card>
                    <Card size="small" style={{ borderRadius: 14 }}>
                      <Text type="secondary">{t("admin_billing.when_exhausted")}</Text>
                      <div style={{ fontWeight: 700, fontSize: 20, marginTop: 6 }}>{aiUsage?.unlimited ? t("admin_billing.unlimited") : uiText("admin_ui.en_fallback_upgrade_5b62f")}</div>
                    </Card>
                  </div>
                </>
              )}
            </Card>
          </Col>
          <Col xs={24} lg={9}>
            <Card size="small" title={uiText("admin_ui.en_usage_split_90a70")} style={{ borderRadius: 16 }}>
              <List
                size="small"
                dataSource={split}
                locale={{ emptyText: t("admin_billing.no_usage_data") }}
                renderItem={(item) => (
                  <List.Item>
                    <div style={{ width: "100%" }}>
                      <Space style={{ width: "100%", justifyContent: "space-between" }}>
                        <Space>
                          <span style={{ width: 8, height: 8, borderRadius: 999, background: item.color, display: "inline-block" }} />
                          <span>{item.label}</span>
                        </Space>
                        <Text strong>{formatNumber(item.value)}  {uiText("admin_ui.en_point_71a7c")}</Text>
                      </Space>
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        {formatNumber(item.requests)}  {uiText("admin_ui.en_requests_1df5a")} {formatNumber(item.providerCalls)}  {uiText("admin_ui.en_provider_calls_cf495")} {formatNumber(item.tokens)}  {uiText("admin_ui.en_tokens_08732")}{Number(item.actualCostUsd).toLocaleString("en-US", { minimumFractionDigits: 4, maximumFractionDigits: 8 })}
                      </Text>
                      {item.unpricedProviderCalls > 0 && <Text type="warning" style={{ display: "block", fontSize: 12 }}>{t("admin_billing.unpriced_calls", { count: item.unpricedProviderCalls })}</Text>}
                      <div style={{ height: 6, background: "#f5f5f5", borderRadius: 999, marginTop: 8, overflow: "hidden" }}>
                        <div style={{ width: `${aiCreditsUsed > 0 ? Math.max(8, Math.round((item.value / aiCreditsUsed) * 100)) : 0}%`, height: "100%", background: item.color }} />
                      </div>
                    </div>
                  </List.Item>
                )}
              />
            </Card>
          </Col>
        </Row>

        <Divider />

        <Row gutter={[16, 16]}>
          <Col xs={24} lg={14}>
            <Card size="small" title={<Space><ThunderboltOutlined />  {uiText("admin_ui.en_ai_point_plans_e8d0a")}</Space>} style={{ borderRadius: 16 }}>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(220px, 100%), 1fr))", gap: 12 }}>
                {[
                  ...plans.map((plan: any) => ({ code: plan.code, name: plan.name,
                    credits: plan.ai_credits_monthly < 0 ? t("admin_billing.unlimited") : `${formatNumber(plan.ai_credits_monthly)} AI points`,
                    note: t("admin_billing.next_month_start"), cta: '' })),
                  { code: "byok", name: "BYOK", credits: "Use your own key", note: t("admin_billing.tier_byok_note"), cta: t("admin_billing.tier_byok_cta") },
                ].map((item) => (
                  <Card
                    key={item.code}
                    size="small"
                    bodyStyle={{ padding: 18 }}
                    style={{
                      borderRadius: 16,
                      borderColor: item.code === cur?.code || (item.code === "byok" && hasByok) ? "#1677ff" : "#f0f0f0",
                      borderWidth: item.code === cur?.code || (item.code === "byok" && hasByok) ? 2 : 1,
                      boxShadow: item.code === cur?.code || (item.code === "byok" && hasByok) ? "0 10px 24px rgba(22,119,255,0.08)" : "none",
                    }}
                  >
                    <Space direction="vertical" size={4}>
                      <Space wrap>
                        <Text strong style={{ fontSize: 18 }}>{item.name}</Text>
                        {(item.code === cur?.code || (item.code === "byok" && hasByok)) && <Tag color="blue">{t("admin_billing.tag_in_use")}</Tag>}
                      </Space>
                      <div style={{ fontSize: 24, fontWeight: 700 }}>
                        {item.credits}
                      </div>
                      <Text type="secondary">{item.note}</Text>
                      <Paragraph style={{ marginBottom: 0 }}>{item.cta}</Paragraph>
                    </Space>
                  </Card>
                ))}
              </div>
            </Card>
          </Col>
          <Col xs={24} lg={10}>
            <Card size="small" title={<Space><BarChartOutlined />  {uiText("admin_ui.en_point_ledger_705c7")}</Space>} style={{ borderRadius: 16 }}>
              <List<BillingLedgerRow>
                size="small"
                dataSource={ledger}
                locale={{ emptyText: t("admin_billing.no_ledger_data") }}
                renderItem={(item: BillingLedgerRow) => (
                  <List.Item>
                    <div style={{ width: "100%", padding: 6, borderRadius: 12, background: "#fafafa" }}>
                      <Space style={{ width: "100%", justifyContent: "space-between" }} wrap>
                        <Text strong>{item.entryType ?? item.type}</Text>
                        <Text>{typeof item.amount === "number" && item.amount > 0 ? `+${formatNumber(item.amount)}` : formatNumber(item.amount)}</Text>
                      </Space>
                      <Space style={{ width: "100%", justifyContent: "space-between" }} wrap>
                        <Text type="secondary">{item.createdAt ? new Date(item.createdAt).toLocaleString(uiText.locale, { dateStyle: "medium", timeStyle: "short" }) : item.date}</Text>
                        <Text type="secondary">{t("admin_billing.balance_after", { value: formatNumber(item.balanceAfter ?? item.balance ?? 0) })}</Text>
                      </Space>
                      {(item.note || item.referenceType) && <Text type="secondary" style={{ fontSize: 12 }}>{item.note || item.referenceType}</Text>}
                    </div>
                  </List.Item>
                )}
              />
            </Card>
          </Col>
        </Row>

        <Divider />

        <Row gutter={[16, 16]}>
          {canManageEntitlements && <Col xs={24} lg={14}>
            <Card size="small" title={t("admin_billing.manage_credits_title")} style={{ borderRadius: 16 }}>
              <Space direction="vertical" size={12} style={{ width: "100%" }}>
                <Text type="secondary">{t("admin_billing.manage_credits_note")}</Text>
                <Space wrap>
                  {[500, 1000, 5000].map((value) => (
                    <Button key={value} onClick={() => setAdjustAmount(value)}>+{formatNumber(value)}</Button>
                  ))}
                  {[-500, -1000].map((value) => (
                    <Button key={value} danger onClick={() => setAdjustAmount(value)}>{value}</Button>
                  ))}
                </Space>
                <Space.Compact style={{ width: "100%" }} direction="vertical">
                  <InputNumber
                    style={{ width: "100%" }}
                    value={adjustAmount}
                    onChange={(value) => setAdjustAmount(Number(value ?? 0))}
                    step={100}
                    placeholder={t("admin_billing.amount_placeholder")}
                  />
                  <Input
                    value={adjustNote}
                    onChange={(e) => setAdjustNote(e.target.value)}
                    placeholder={t("admin_billing.note_placeholder")}
                  />
                </Space.Compact>
                <Space wrap>
                  <Button
                    type="primary"
                    loading={adjustingCredits}
                    disabled={!adjustAmount}
                    onClick={() => modal.confirm({
                      title: t("admin_billing.confirm_adjust"),
                      content: uiText("admin_ui.en_point_33674", { v0: adjustAmount > 0 ? '+' : '', v1: adjustAmount, v2: adjustNote || '—' }),
                      onOk: async () => { await adjustCredits({ variables: { amount: adjustAmount, note: adjustNote || null } }); },
                    })}
                  >
                    {t("admin_billing.btn_save_adjustment")}
                  </Button>
                  <Button
                    disabled={adjustingCredits}
                    onClick={() => {
                      setAdjustAmount(1000);
                      setAdjustNote("");
                    }}
                  >
                    {t("admin_billing.btn_reset_form")}
                  </Button>
                </Space>
              </Space>
            </Card>
          </Col>}
          <Col xs={24} lg={canManageEntitlements ? 10 : 24}>
            <Card size="small" title={t("admin_billing.credits_month_title")} style={{ borderRadius: 16 }}>
              <List
                size="small"
                dataSource={[
                  { label: t("admin_billing.row_granted"), value: aiUsage?.grantedCredits ?? 0 },
                  { label: t("admin_billing.row_adjusted"), value: aiUsage?.adjustedCredits ?? 0 },
                  { label: t("admin_billing.row_bonus"), value: aiUsage?.bonusCredits ?? 0 },
                  { label: t("admin_billing.row_shared"), value: aiUsage?.sharedRequests ?? 0 },
                  { label: t("admin_billing.row_byok"), value: aiUsage?.byokRequests ?? 0 },
                  { label: uiText("admin_ui.en_blocked_fallback_4bb7f"), value: aiUsage?.blockedRequests ?? 0 },
                ]}
                renderItem={(item) => (
                  <List.Item>
                    <Space style={{ width: "100%", justifyContent: "space-between" }}>
                      <Text>{item.label}</Text>
                      <Text strong>{formatNumber(Number(item.value ?? 0))}</Text>
                    </Space>
                  </List.Item>
                )}
              />
            </Card>
          </Col>
        </Row>

        <Divider />

        <Row gutter={[16, 16]}>
          <Col xs={24} md={8}>
            <Alert closable type="success" showIcon icon={<KeyOutlined />} style={{ borderRadius: 14 }} message={t("admin_billing.advice_credits_title")} description={t("admin_billing.advice_credits_desc")} />
          </Col>
          <Col xs={24} md={8}>
            <Alert closable type="warning" showIcon icon={<WarningOutlined />} style={{ borderRadius: 14 }} message={t("admin_billing.advice_ledger_title")} description={t("admin_billing.advice_ledger_desc")} />
          </Col>
          <Col xs={24} md={8}>
            <Alert closable type="info" showIcon icon={<RobotOutlined />} style={{ borderRadius: 14 }} message={t("admin_billing.advice_byok_title")} description={t("admin_billing.advice_byok_desc")} />
          </Col>
        </Row>
        </div>
      </Card>

      <Alert type="info" showIcon closable style={{ marginBottom: 16 }}
        message={t("admin_billing.plan_demo_notice")} />

      <Row gutter={[16, 16]}>
        {plans.map((p: any) => {
          const isCurrent = p.code === cur?.code;
          return (
            <Col xs={24} md={8} key={p.code}>
              <Card
                title={p.name}
                style={{ borderColor: isCurrent ? "#1677ff" : undefined, borderWidth: isCurrent ? 2 : 1 }}
                extra={isCurrent && <Tag color="blue">{t("admin_billing.tag_in_use")}</Tag>}
              >
                <div style={{ fontSize: 24, fontWeight: 600, marginBottom: 12 }}>
                  {p.price_monthly > 0 ? <>{p.price_monthly.toLocaleString()} <Text type="secondary" style={{ fontSize: 14 }}>{t("admin_billing.per_month")}</Text></> : t("admin_billing.free")}
                  {p.price_yearly > 0 && <div><Text type="secondary" style={{ fontSize: 12 }}>{t("admin_billing.annual_catalogue", { count: p.price_yearly.toLocaleString() })}</Text></div>}
                </div>
                <Space direction="vertical" size={4} style={{ marginBottom: 16 }}>
                  <div><CheckOutlined style={{ color: "#52c41a" }} /> {t("admin_billing.feat_products")} {lim(p.max_products, t)}</div>
                  <div><CheckOutlined style={{ color: "#52c41a" }} /> {t("admin_billing.feat_orders_month")} {lim(p.max_orders_month, t)}</div>
                  <div><CheckOutlined style={{ color: "#52c41a" }} />  {uiText("admin_ui.en_staff_a4730")} {lim(p.max_users, t)}</div>
                  <div>{t("package_metrics.branches")}: {lim(p.max_branches, t)} · {t("package_metrics.devices")}: {lim(p.max_devices, t)} · {t("package_metrics.channels")}: {lim(p.max_channels, t)}</div>
                  <div><CheckOutlined style={{ color: "#52c41a" }} /> {p.ai_credits_monthly < 0 ? t("admin.ai_unlimited") : t("admin_billing.points_per_month", { count: formatNumber(p.ai_credits_monthly) })}</div>
                  <PlanAiChangeNotice plan={p} />
                  <PlanFeatureList features={p.feature_keys} unavailable={p.unavailable_feature_keys} />
                </Space>
                <Button type={isCurrent ? "default" : "primary"} block disabled={!canManageEntitlements || isCurrent || changing}
                  onClick={() => modal.confirm({
                    title: t("admin_billing.confirm_plan"),
                    content: <>{uiText("admin_ui.en_thb_month_3dd66", { v0: p.name, v1: p.price_monthly, v2: p.ai_credits_monthly < 0 ? t("admin.ai_unlimited") : uiText("admin_ui.en_point_month_ccaa3", { v0: formatNumber(p.ai_credits_monthly) }) })}<PlanAiChangeNotice plan={p} /></>,
                    onOk: async () => { await changePlan({ variables: { planCode: p.code } }); },
                  })}>
                  {isCurrent ? t("admin_billing.btn_current_plan") : canManageEntitlements ? t("admin_billing.btn_select_plan") : t("admin_billing.contact_platform")}
                </Button>
              </Card>
            </Col>
          );
        })}
      </Row>
    </div>
  );
}
