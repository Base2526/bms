"use client";

import { useUiText } from "@/lib/useUiText";
import { useState } from "react";
import { gql, useMutation, useQuery } from "@apollo/client";
import { Alert, Button, Card, Col, Row, Select, Space, Table, Tag, Typography } from "antd";
import {
  ApiOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  CreditCardOutlined,
  DollarOutlined,
  FileTextOutlined,
  InboxOutlined,
  MessageOutlined,
  ReloadOutlined,
  SettingOutlined,
  ShoppingCartOutlined,
  TeamOutlined,
  TruckOutlined,
  WarningOutlined,
} from "@ant-design/icons";
import Link from "next/link";
import GuideLinks from "@/components/learning/GuideLinks";
import { useI18n } from "@/lib/i18nContext";
import { useBmsPermissions } from "@/app/hooks/useBmsPermissions";
import { useBusinessModules } from "@/app/hooks/useBusinessModules";
import { showsStockInsights, type BusinessModule } from "@/lib/bms/businessModuleCatalog";
import styles from "./dashboard.module.css";
import DashboardActions from "@/components/dashboard/DashboardActions";
import SourceActionQueue from "@/components/dashboard/SourceActionQueue";

const { Text, Title } = Typography;

const Q_DASH = gql`
  query {
    bmsDashboard {
      restrictedToBranches
      revenueTotal revenueToday orderCount lowStockCount customerCount
      ordersByStatus { status count }
      topProducts { sku name qty revenue }
      topCustomers { id name tags spent orders }
      salesDaily { day revenue orders }
      couponSummary {
        discountThisMonth
        redemptionsThisMonth
        topCoupons {
          code
          redemptions
          discount
          usages { orderId customerId customerName channel status discountAmount totalAmount createdAt }
        }
      }
    }
  }
`;

// เพิ่ม bmsChannels (has_token/active) คู่กับ bmsChannelHealth เพราะ status บน DB เป็นค่า
// default 'connected' เสมอแม้ยังไม่เคยตั้งค่าเลย — ต้องเช็ค has_token ก่อนถึงจะรู้ว่า "ยังไม่ตั้งค่า"
// หรือ "ตั้งค่าแล้วแต่เชื่อมต่อมีปัญหาจริง" (ลำดับความสำคัญเดียวกับหน้า /admin/settings)
const Q_CHANNELS = gql`
  query {
    bmsChannels { channel active has_token }
    bmsChannelHealth { channel active status status_detail }
  }
`;
const Q_AI = gql`query { bmsAiConfig { has_key } bmsAiUsage { count limit remaining unlimited planName } }`;
const Q_ALERTS = gql`
  query { bmsOperationalAlerts { packingOverdueCount slipPendingCount reservationExpiringCount chatWaitingCount } }
`;
const Q_INVENTORY_ACTION = gql`
  query($locationId: ID) {
    bmsInventoryActionCenter(locationId: $locationId) {
      method methodVersion generatedAt verifiedAt dataQuality totalCount truncated nextOffset
      summary {
        lowStockCount
        outOfStockCount
        stockoutWithin7DaysCount
        purchaseSuggestionCount
        totalSuggestedQty
        slowMovingCount deadStockCount expiringLotCount expiringUnits unallocatedDemandUnits unallocatedIncomingUnits
        windowDays
        coverageDays
        disclaimer
      }
      lowStock { locationId locationName sku name size available reorderPoint }
      stockoutRisk { locationId locationName sku name size available avgPerDay daysToStockout projectedStockoutDate }
      purchaseSuggestions { locationId locationName sku name size available avgPerDay suggestedQty soldInWindow demandFeedback incomingQty trendPct safetyStock leadTimeDays classification recommendedAction }
      slowMoving { locationId locationName sku name size available soldInWindow trendPct classification recommendedAction }
      expiringLots { locationId locationName sku name size lotNo expiryDate qty daysToExpiry recommendedAction }
      unallocatedDemand { sku size qty }
      unallocatedIncoming { sku size qty }
    }
  }
`;
const Q_INVENTORY_LOCATIONS = gql`query { bmsInventoryIntelligenceLocations { id name active } }`;
const Q_INVENTORY_ANOMALIES = gql`
  query($locationId: ID) {
    bmsInventoryAnomalies(locationId: $locationId, limit: 20) {
      totalCount truncated verifiedAt
      items { code severity locationId locationName sku size observedValue expectedValue threshold recommendedReview deepLink }
    }
    bmsInventoryForecastAccuracy(locationId: $locationId, days: 90) {
      sampleCount mae wape bias lastEvaluatedAt disclaimer
    }
  }
`;
const M_RECORD_DEMAND = gql`mutation($input: BmsInventoryDemandInput!) { bmsRecordInventoryDemand(input:$input) }`;
const M_POLICY = gql`mutation($input: BmsInventoryPolicyInput!) { bmsUpsertInventoryPolicy(input:$input) }`;
const Q_AI_FAILURES = gql`
  query {
    bmsAiFailureSummary(days: 7) {
      days
      totalToolCalls
      errorCalls
      handoffCount
      topFailingTools { tool outcome count }
    }
  }
`;

const STATUS_COLOR: Record<string, string> = {
  PENDING: "orange",
  PAID: "blue",
  PACKING: "cyan",
  SHIPPED: "geekblue",
  COMPLETED: "green",
  CANCELLED: "default",
  RETURNED: "red",
};
const TAG_COLOR: Record<string, string> = { VIP: "gold", "ลูกค้าใหม่": "blue", "ลูกค้าประจำ": "green" };

// เรียง "แชท-ตอบสด" ก่อน ตามด้วยช่องทางที่ต้อง token จริง — ตั้งใจไม่รวม "web" (Live Chat หน้าเว็บ)
// เพราะ has_token ของ web เป็น false เสมอโดยดีไซน์ (ไม่ใช้ token เลย) ถ้าเอามาขึ้น chip ด้วย
// ตรรกะเดียวกับ /admin/settings จะโชว์ "ยังไม่ตั้งค่า" ผิดๆ แม้ร้านเปิดใช้งานอยู่จริง
const CHANNEL_ORDER = ["line", "facebook", "instagram", "tiktok", "shopee", "lazada"];
const CHANNEL_LABEL: Record<string, string> = {
  line: "LINE",
  facebook: "Facebook",
  instagram: "Instagram",
  tiktok: "TikTok Chat",
  web: "Web Live Chat",
  shopee: "Shopee",
  lazada: "Lazada",
};
const baht = (value: number | null | undefined) => `${Number(value ?? 0).toLocaleString()} ฿`;
const countOf = (rows: any[] = [], status: string) => Number(rows.find((r) => r.status === status)?.count ?? 0);

// ลำดับความสำคัญเดียวกับ /admin/settings: ยังไม่ตั้งค่า > ปิดใช้งานเอง > สุขภาพจริง
function channelState(cfg: any, health: any, t: (key: string) => string): { tone: "ok" | "bad" | "unset"; text: string } {
  if (!cfg?.has_token) return { tone: "unset", text: t("admin_dashboard.channel_unset") };
  if (cfg?.active === false) return { tone: "unset", text: t("admin_dashboard.channel_disabled") };
  const status = health?.status || "connected";
  if (status === "connected") return { tone: "ok", text: t("admin_dashboard.channel_ok") };
  const healthKey: Record<string, string> = {
    token_expired: "admin_dashboard.health_token_expired",
    webhook_failed: "admin_dashboard.health_webhook_failed",
    rate_limited: "admin_dashboard.health_rate_limited",
    no_events: "admin_dashboard.health_no_events",
    send_failed: "admin_dashboard.health_send_failed",
  };
  return { tone: "bad", text: healthKey[status] ? t(healthKey[status]) : status };
}

function KpiCard({ title, value, hint, icon, href, detailLabel }: {
  title: string; value: string | number; hint: string; icon: React.ReactNode;
  href?: string; detailLabel?: string;
}) {
  const card = (
    <Card style={{ height: "100%", borderRadius: 8 }} styles={{ body: { padding: "10px 12px" } }}>
      <Space direction="vertical" size={2} style={{ width: "100%" }}>
        <div className={styles.kpiHead}>
          <Text type="secondary" className={styles.kpiLabel}>{title}</Text>
          <span style={{ color: "#1677ff", fontSize: 13, flexShrink: 0 }}>{icon}</span>
        </div>
        <div className={styles.kpiValue}>{value}</div>
        <Text type="secondary" className={styles.kpiHint}>{hint}</Text>
        {href && detailLabel && <span className={styles.kpiMore}>{detailLabel} →</span>}
      </Space>
    </Card>
  );
  return href ? <Link href={href} className={styles.kpiLink} aria-label={`${title}: ${value}. ${detailLabel ?? ""}`}>{card}</Link> : card;
}

type Tier = "crit" | "warn" | "info";
const TIER_STYLE: Record<Tier, { color: string; bg: string; border: string }> = {
  crit: { color: "#b3261e", bg: "#fdecea", border: "rgba(179,38,30,0.28)" },
  warn: { color: "#92620a", bg: "#fff4e0", border: "rgba(146,98,10,0.28)" },
  info: { color: "#0958d9", bg: "#e8f2ff", border: "rgba(9,88,217,0.24)" },
};

function TriageRow({
  tier, icon, title, sub, count, href, cta,
}: { tier: Tier; icon: React.ReactNode; title: string; sub: string; count: number; href: string; cta: string }) {
  const s = TIER_STYLE[tier];
  return (
    <Link
      href={href}
      style={{
        display: "flex", alignItems: "center", gap: 14, padding: "13px 16px",
        borderBottom: "1px solid var(--app-border)", color: "inherit",
        background: tier === "crit" ? s.bg : undefined,
      }}
    >
      <span style={{ width: 4, alignSelf: "stretch", borderRadius: 3, background: s.color, flex: "none" }} />
      <span style={{ fontSize: 18, width: 22, textAlign: "center", flex: "none", color: s.color }}>{icon}</span>
      <span style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 13.5, fontWeight: 500 }}>{title}</div>
        <div style={{ fontSize: 12, color: "var(--app-muted)", marginTop: 2 }}>{sub}</div>
      </span>
      <span style={{ fontSize: 22, fontWeight: 600, color: s.color, minWidth: 46, textAlign: "right", flex: "none" }}>{count}</span>
      <span
        style={{
          flex: "none", fontSize: 12, fontWeight: 500, padding: "6px 12px", borderRadius: 7, whiteSpace: "nowrap",
          border: `1px solid ${s.border}`,
          background: tier === "crit" ? s.color : "var(--app-surface-2)",
          color: tier === "crit" ? "#fff" : "var(--app-text)",
        }}
      >
        {cta}
      </span>
    </Link>
  );
}

export default function Page() {
  const uiText = useUiText();
  const { t, lang } = useI18n();
  const { can, loading: permsLoading } = useBmsPermissions();
  const moduleState = useBusinessModules();
  const moduleShown = (module: BusinessModule) => moduleState.effective == null || moduleState.effective.includes(module);
  const showCommerce = moduleShown("POS") || moduleShown("ORDERS");
  const showCrm = moduleShown("CRM");
  // A shop that has not chosen its modules keeps every card.
  const showInsights = showsStockInsights(moduleState.effective);
  // Hiding a menu is not losing access: only a shop enrolled in module access (10.179) is refused stock evidence
  // by the server. Everyone else keeps the low-stock, out-of-stock and expiring-lot cards.
  const showStockEvidence = showInsights || !moduleState.accessEnforced;
  const canViewReports = can("report.view");
  const canManageActions = can("action.manage");
  // Until the shop's modules are known, a refused query would be sent on every load.
  const shouldSkipReportQueries = permsLoading || moduleState.loading || !canViewReports;
  const [inventoryLocationId, setInventoryLocationId] = useState<string | null>(null);
  const { data, loading, error, refetch } = useQuery(Q_DASH, {
    fetchPolicy: "cache-first",
    skip: shouldSkipReportQueries,
  });
  const d = data?.bmsDashboard;
  const isBranchRestricted = d?.restrictedToBranches === true;
  const showWholeShop = Boolean(d) && !isBranchRestricted;
  const { data: channelsData } = useQuery(Q_CHANNELS, {
    fetchPolicy: "cache-first",
    pollInterval: 60000,
    skip: shouldSkipReportQueries || !showWholeShop || !showCrm,
  });
  const cfgByChannel: Record<string, any> = Object.fromEntries((channelsData?.bmsChannels || []).map((c: any) => [c.channel, c]));
  const healthByChannel: Record<string, any> = Object.fromEntries((channelsData?.bmsChannelHealth || []).map((h: any) => [h.channel, h]));
  const channelStates = CHANNEL_ORDER.map((key) => ({ key, ...channelState(cfgByChannel[key], healthByChannel[key], t) }));
  const brokenChannels = channelStates.filter((c) => c.tone === "bad");

  const { data: aiData } = useQuery(Q_AI, { fetchPolicy: "cache-first", skip: shouldSkipReportQueries || !showWholeShop });
  const aiUsage = aiData?.bmsAiUsage;
  const aiHasKey = aiData?.bmsAiConfig?.has_key;
  const aiOverLimit = !aiHasKey && aiUsage && !aiUsage.unlimited && aiUsage.remaining === 0;
  const aiNearLimit = !aiHasKey && aiUsage && !aiUsage.unlimited && aiUsage.limit > 0 && aiUsage.remaining > 0 && aiUsage.remaining <= aiUsage.limit * 0.2;
  const { data: alertsData } = useQuery(Q_ALERTS, {
    fetchPolicy: "cache-first",
    pollInterval: 120000,
    skip: shouldSkipReportQueries || !showWholeShop || (!showCommerce && !showCrm),
  });
  const alerts = alertsData?.bmsOperationalAlerts;
  const { data: inventoryLocationsData, error: inventoryLocationsError, loading: inventoryLocationsLoading, refetch: refetchInventoryLocations } = useQuery(Q_INVENTORY_LOCATIONS, { skip:shouldSkipReportQueries || !showStockEvidence, notifyOnNetworkStatusChange:true });
  const { data: inventoryActionData, error: inventoryActionError, loading: inventoryActionLoading, refetch: refetchInventoryAction } = useQuery(Q_INVENTORY_ACTION, {
    variables:{locationId:inventoryLocationId},
    fetchPolicy: "cache-first",
    pollInterval: 120000,
    skip: shouldSkipReportQueries || !showStockEvidence,
    notifyOnNetworkStatusChange: true,
  });
  const inventoryAction = inventoryActionData?.bmsInventoryActionCenter;
  const { data: inventoryAnomalyData, error: inventoryAnomalyError, loading: inventoryAnomalyLoading, refetch: refetchInventoryAnomalies } = useQuery(Q_INVENTORY_ANOMALIES, {
    variables:{locationId:inventoryLocationId},
    fetchPolicy:"cache-first",
    pollInterval:120000,
    skip:shouldSkipReportQueries || !showStockEvidence,
    notifyOnNetworkStatusChange:true,
  });
  const inventoryAnomalies = inventoryAnomalyData?.bmsInventoryAnomalies;
  const inventoryForecastAccuracy = inventoryAnomalyData?.bmsInventoryForecastAccuracy;
  const inventoryEvidenceLoading = inventoryActionLoading || inventoryAnomalyLoading || inventoryLocationsLoading;
  const inventoryEvidenceUnavailable = inventoryActionError || inventoryAnomalyError || inventoryLocationsError
    || !inventoryAction || !inventoryAnomalies || !inventoryForecastAccuracy || !inventoryLocationsData?.bmsInventoryIntelligenceLocations;
  const [recordDemand, { loading: recordingDemand }] = useMutation(M_RECORD_DEMAND, { onCompleted: () => refetchInventoryAction() });
  const [savePolicy, { loading: savingPolicy }] = useMutation(M_POLICY, { onCompleted: () => refetchInventoryAction() });
  const recommendationText = (code: string) => t(`admin_dashboard.recommendation_${String(code || "monitor").toLowerCase()}`);
  const { data: aiFailureData } = useQuery(Q_AI_FAILURES, {
    fetchPolicy: "cache-first",
    pollInterval: 120000,
    skip: shouldSkipReportQueries || !showWholeShop,
  });
  const aiFailure = aiFailureData?.bmsAiFailureSummary;
  const aiFailureRate = aiFailure?.totalToolCalls
    ? Math.round((aiFailure.errorCalls / aiFailure.totalToolCalls) * 1000) / 10
    : 0;

  if (!permsLoading && !canViewReports) {
    return (
      <Alert closable
        type="warning"
        showIcon
        message={t("admin_dashboard.no_permission_title")}
        description={t("admin_dashboard.no_permission_desc")}
      />
    );
  }

  if (error) return <Alert closable type="error" message={t("admin_dashboard.load_error")} description={error.message} showIcon />;

  const ordersByStatus = d?.ordersByStatus || [];
  const pending = countOf(ordersByStatus, "PENDING");
  const paid = countOf(ordersByStatus, "PAID");
  const packing = countOf(ordersByStatus, "PACKING");
  const shipped = countOf(ordersByStatus, "SHIPPED");
  const completed = countOf(ordersByStatus, "COMPLETED");
  const today = d?.salesDaily?.at(-1)?.day;
  const maxRev = Math.max(1, ...(d?.salesDaily || []).map((x: any) => x.revenue));

  // ===== "ต้องทำตอนนี้" — รวม alert/action ที่เคยกระจายกัน 8 กล่องเป็นลิสต์เดียว เรียงตามความรุนแรงจริง
  // (ช่องทางพัง/แชทค้าง = วิกฤต เพราะกระทบลูกค้าตรงๆ, ของค้างในกระบวนการ = ต้องตาม, พร้อมส่ง/สต็อก = แจ้งเฉยๆ)
  const triage: Array<{ id: string; tier: Tier; icon: React.ReactNode; title: string; sub: string; count: number; href: string; cta: string }> = [];

  for (const ch of brokenChannels) {
    triage.push({
      id: `ch-${ch.key}`, tier: "crit", icon: <ApiOutlined />,
      title: t("admin_dashboard.triage_channel_title", { channel: CHANNEL_LABEL[ch.key] }),
      sub: t("admin_dashboard.triage_channel_sub", { text: ch.text }),
      count: 1, href: "/admin/settings", cta: t("admin_dashboard.triage_cta_settings"),
    });
  }
  if (alerts?.chatWaitingCount > 0) {
    triage.push({
      id: "chat", tier: "crit", icon: <MessageOutlined />,
      title: t("admin_dashboard.triage_chat_title"), sub: t("admin_dashboard.triage_chat_sub"),
      count: alerts.chatWaitingCount, href: "/admin/inbox", cta: t("admin_dashboard.triage_cta_open_inbox"),
    });
  }
  if (alerts?.slipPendingCount > 0) {
    triage.push({
      id: "slip", tier: "warn", icon: <FileTextOutlined />,
      title: t("admin_dashboard.triage_slip_title"), sub: t("admin_dashboard.triage_slip_sub"),
      count: alerts.slipPendingCount, href: "/admin/payment?status=PENDING", cta: t("admin_dashboard.triage_cta_check_slip"),
    });
  }
  if (pending > 0) {
    triage.push({
      id: "pending", tier: "warn", icon: <CreditCardOutlined />,
      title: t("admin_dashboard.triage_pending_title"), sub: t("admin_dashboard.triage_pending_sub"),
      count: pending, href: "/admin/orders", cta: t("admin_dashboard.triage_cta_view_orders"),
    });
  }
  if (alerts?.packingOverdueCount > 0) {
    triage.push({
      id: "packover", tier: "warn", icon: <InboxOutlined />,
      title: t("admin_dashboard.triage_packover_title"), sub: t("admin_dashboard.triage_packover_sub"),
      count: alerts.packingOverdueCount, href: "/admin/orders?status=PACKING", cta: t("admin_dashboard.triage_cta_view_orders"),
    });
  }
  if (paid > 0) {
    triage.push({
      id: "paid", tier: "warn", icon: <CheckCircleOutlined />,
      title: t("admin_dashboard.triage_paid_title"), sub: t("admin_dashboard.triage_paid_sub"),
      count: paid, href: "/admin/orders", cta: t("admin_dashboard.triage_cta_view_orders"),
    });
  }
  if (alerts?.reservationExpiringCount > 0) {
    triage.push({
      id: "resv", tier: "warn", icon: <ClockCircleOutlined />,
      title: t("admin_dashboard.triage_resv_title"), sub: t("admin_dashboard.triage_resv_sub"),
      count: alerts.reservationExpiringCount, href: "/admin/orders?status=PENDING", cta: t("admin_dashboard.triage_cta_follow_up"),
    });
  }
  if (packing > 0) {
    triage.push({
      id: "ready", tier: "info", icon: <TruckOutlined />,
      title: t("admin_dashboard.triage_ready_title"), sub: t("admin_dashboard.triage_ready_sub"),
      count: packing, href: "/admin/shipment", cta: t("admin_dashboard.triage_cta_create_shipment"),
    });
  }
  if ((d?.lowStockCount ?? 0) > 0) {
    triage.push({
      id: "stock", tier: "info", icon: <ShoppingCartOutlined />,
      title: t("admin_dashboard.triage_stock_title"), sub: t("admin_dashboard.triage_stock_sub"),
      count: d.lowStockCount, href: "/admin/products", cta: t("admin_dashboard.triage_cta_view_products"),
    });
  }
  if ((inventoryAction?.summary?.stockoutWithin7DaysCount ?? 0) > 0) {
    triage.push({
      id: "stockout-risk", tier: "warn", icon: <WarningOutlined />,
      title: t("admin_dashboard.triage_stockout_title"),
      sub: t("admin_dashboard.triage_stockout_sub"),
      count: inventoryAction.summary.stockoutWithin7DaysCount,
      href: "/admin/products",
      cta: t("admin_dashboard.triage_cta_view_products"),
    });
  }
  if ((inventoryAction?.summary?.purchaseSuggestionCount ?? 0) > 0) {
    triage.push({
      id: "purchase-suggestion", tier: "info", icon: <ShoppingCartOutlined />,
      title: t("admin_dashboard.triage_purchase_title"),
      sub: t("admin_dashboard.triage_purchase_sub", { qty: inventoryAction.summary.totalSuggestedQty }),
      count: inventoryAction.summary.purchaseSuggestionCount,
      href: "/admin/purchase",
      cta: t("admin_dashboard.triage_cta_open_purchase"),
    });
  }

  const systemOk = brokenChannels.length === 0;

  return (
    <div>
      <GuideLinks slugs={["dashboard-first-read"]} />
      <div className={styles.pageHead}>
        <div className={styles.pageHeadMain}>
          <Title level={2} className={styles.pageTitle}>{t("admin_dashboard.page_heading")}</Title>
          <Text type="secondary">{t("admin_dashboard.subtitle")}</Text>
        </div>
        <div className={styles.pageHeadActions}>
          {showWholeShop && <span
            title={systemOk ? "" : t("admin_dashboard.broken_channels_tooltip", { list: brokenChannels.map((c) => CHANNEL_LABEL[c.key]).join(", ") })}
            style={{
              display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 500,
              padding: "5px 11px", borderRadius: 999, border: "1px solid",
              color: systemOk ? "#0f7a4d" : "#b3261e",
              background: systemOk ? "#e7f7ef" : "#fdecea",
              borderColor: systemOk ? "rgba(15,122,77,0.28)" : "rgba(179,38,30,0.28)",
            }}
          >
            {systemOk ? <CheckCircleOutlined /> : <WarningOutlined />}
            {systemOk ? t("admin_dashboard.system_ok") : t("admin_dashboard.system_bad")}
          </span>}
          <Button icon={<ReloadOutlined />} onClick={() => refetch()} loading={loading}>{t("admin_dashboard.refresh")}</Button>
        </div>
      </div>

      {isBranchRestricted && <Alert type="info" showIcon closable style={{ marginBottom: 8 }}
        message={lang === "en" ? "Figures cover your assigned branches" : "ตัวเลขแสดงเฉพาะสาขาที่คุณมีสิทธิ์"}
        description={lang === "en"
          ? "Shop-wide channel, operational, action and AI health summaries are hidden because they cannot be attributed to branches."
          : "ซ่อนสรุปช่องทาง งานค้าง Action Center และสุขภาพ AI ที่ยังแยกตามสาขาไม่ได้"} />}

      <Row gutter={[8, 8]} style={{ marginBottom: 8 }}>
        {showCommerce && <Col xs={12} xl={6}>
          <KpiCard title={t("admin_dashboard.kpi_revenue_today")} value={baht(d?.revenueToday)} hint={t("admin_dashboard.kpi_revenue_total_hint", { value: baht(d?.revenueTotal) })} icon={<DollarOutlined />}
            href={today ? `/admin/reports?from=${today}&to=${today}&source=dashboard-kpi#sales-summary` : undefined} detailLabel={t("admin_dashboard.view_details")} />
        </Col>}
        {showCommerce && <Col xs={12} xl={6}>
          <KpiCard title={t("admin_dashboard.kpi_order_count")} value={d?.orderCount ?? 0} hint={t("admin_dashboard.kpi_order_hint", { completed, shipped })} icon={<ShoppingCartOutlined />}
            href={can("order.view") ? "/admin/orders" : undefined} detailLabel={t("admin_dashboard.view_details")} />
        </Col>}
        {showCrm && <Col xs={12} xl={6}>
          <KpiCard title={t("admin_dashboard.kpi_customer_count")} value={d?.customerCount ?? 0} hint={t("admin_dashboard.kpi_people_unit")} icon={<TeamOutlined />}
            href={can("customer.view") ? "/admin/customers" : undefined} detailLabel={t("admin_dashboard.view_details")} />
        </Col>}
        <Col xs={12} xl={6}>
          <KpiCard title={t("admin_dashboard.kpi_low_stock")} value={t("admin_dashboard.kpi_items_unit", { n: d?.lowStockCount ?? 0 })} hint={t("admin_dashboard.kpi_low_stock_hint")} icon={<InboxOutlined />}
            href={can("product.view") ? "/admin/products#low-stock" : undefined} detailLabel={t("admin_dashboard.view_details")} />
        </Col>
      </Row>

      {showWholeShop && showCrm && <><Text strong style={{ display: "block", marginBottom: 8 }}>{t("admin_dashboard.channel_status_heading")}</Text>
      <div className={styles.channelGrid}>
        {channelStates.map((c) => {
          const clickable = c.tone !== "ok";
          const dotColor = c.tone === "ok" ? "#0f7a4d" : c.tone === "bad" ? "#b3261e" : "var(--app-muted)";
          const textColor = c.tone === "ok" ? "#0f7a4d" : c.tone === "bad" ? "#b3261e" : "var(--app-muted)";
          const content = (
            <>
              <span style={{ width: 8, height: 8, borderRadius: "50%", background: dotColor, flex: "none" }} />
              <span className={styles.channelBody}>
                <div className={styles.channelName}>{CHANNEL_LABEL[c.key]}</div>
                <div className={styles.channelText} style={{ color: textColor }}>{c.text}</div>
              </span>
            </>
          );
          const style: React.CSSProperties = { borderStyle: clickable ? "dashed" : "solid" };
          return clickable
            ? <Link key={c.key} href={`/admin/settings?focus=channel&channel=${c.key}`} title={t("admin_dashboard.go_to_settings")} className={styles.channelCard} style={style}>{content}</Link>
            : <div key={c.key} className={styles.channelCard} style={style}>{content}</div>;
        })}
      </div></>}

      <DashboardActions enabled={!shouldSkipReportQueries && showWholeShop && !d.restrictedToBranches && (showCommerce || showCrm || showInsights)} canManage={canManageActions} />
      <SourceActionQueue enabled={!shouldSkipReportQueries && showCommerce && (can("payment.view") || can("order.view"))}
        canManage={canManageActions} />

      {showStockEvidence ? <>
      <div className={styles.inventorySection} role="region" aria-label={lang === "en" ? "Inventory intelligence" : "วิเคราะห์สต็อก"}>
        <h2>{t("admin_dashboard.phase1_heading")}</h2>
        <Space wrap style={{ marginBottom: 8 }}>
          <Text>{lang === "en" ? "Inventory branch" : "สาขาสำหรับวิเคราะห์สต็อก"}</Text>
          <Select
            style={{ minWidth: 220 }}
            value={inventoryLocationId ?? "ALL"}
            onChange={(value)=>setInventoryLocationId(value === "ALL" ? null : value)}
            options={[{value:"ALL",label:lang === "en" ? "All permitted branches" : "ทุกสาขาที่มีสิทธิ์"},
              ...(inventoryLocationsData?.bmsInventoryIntelligenceLocations || []).filter((row:any)=>row.active).map((row:any)=>({value:row.id,label:row.name}))]}
          />
          {!inventoryEvidenceLoading && !inventoryEvidenceUnavailable && <Text type="secondary">
            {inventoryForecastAccuracy?.sampleCount > 0
              ? (lang === "en"
                ? `90-day forecast evidence: ${inventoryForecastAccuracy.sampleCount} samples · MAE ${inventoryForecastAccuracy.mae} units · WAPE ${inventoryForecastAccuracy.wape == null ? "—" : `${Math.round(inventoryForecastAccuracy.wape * 100)}%`}`
                : `หลักฐาน forecast 90 วัน: ${inventoryForecastAccuracy.sampleCount} ตัวอย่าง · คลาดเคลื่อนเฉลี่ย ${inventoryForecastAccuracy.mae} หน่วย · WAPE ${inventoryForecastAccuracy.wape == null ? "—" : `${Math.round(inventoryForecastAccuracy.wape * 100)}%`}`)
              : (lang === "en" ? "Forecast accuracy will appear after the first forecast matures." : "ความแม่นยำจะแสดงเมื่อ forecast รอบแรกครบกำหนด")}
          </Text>}
        </Space>
        {inventoryEvidenceLoading || inventoryEvidenceUnavailable ? (
          <Alert showIcon closable type={inventoryEvidenceLoading ? "info" : "error"}
            message={inventoryEvidenceLoading
              ? (lang === "en" ? "Loading inventory evidence" : "กำลังอ่านข้อมูลวิเคราะห์สต็อก")
              : (lang === "en" ? "Inventory evidence could not be loaded" : "อ่านข้อมูลวิเคราะห์สต็อกไม่สำเร็จ")}
            description={lang === "en" ? "Stock figures and recommendations will appear after the reads succeed." : "ยอดสต็อกและคำแนะนำจะแสดงเมื่ออ่านข้อมูลสำเร็จ"}
            action={!inventoryEvidenceLoading && <Button onClick={() => { void Promise.allSettled([
              refetchInventoryAction(), refetchInventoryAnomalies(), refetchInventoryLocations(),
            ]); }}>{lang === "en" ? "Retry inventory reads" : "ลองอ่านข้อมูลสต็อกใหม่"}</Button>}
          />
        ) : <>
        {((inventoryAction?.summary?.unallocatedDemandUnits ?? 0) > 0 || (inventoryAction?.summary?.unallocatedIncomingUnits ?? 0) > 0) && (
          <Alert type="warning" showIcon style={{ marginBottom: 8 }}
            closable
            message={lang === "en" ? "Some demand or incoming supply has no branch allocation" : "มีความต้องการหรือของกำลังเข้าที่ยังไม่ระบุสาขา"}
            description={lang === "en"
              ? `${inventoryAction.summary.unallocatedDemandUnits} demand units and ${inventoryAction.summary.unallocatedIncomingUnits} incoming units are shown separately and are not duplicated into branch recommendations.`
              : `ความต้องการ ${inventoryAction.summary.unallocatedDemandUnits} หน่วย และของกำลังเข้า ${inventoryAction.summary.unallocatedIncomingUnits} หน่วย ถูกแยกไว้และไม่กระจายซ้ำเข้าแต่ละสาขา`} />
        )}
        {(inventoryAnomalies?.totalCount ?? 0) > 0 && (
          <Card
            id="inventory-anomalies"
            title={lang === "en" ? "Inventory integrity and anomaly review" : "ตรวจความถูกต้องและความผิดปกติของสต็อก"}
            style={{ borderRadius:10, marginBottom:8 }}
            className={styles.compactCard}
            extra={<Text type="secondary">{inventoryAnomalies.totalCount} {lang === "en" ? "signals" : "รายการ"}</Text>}
          >
            <Alert
              type="warning"
              showIcon
              closable
              style={{ marginBottom:8 }}
              message={lang === "en" ? "Review evidence before changing stock" : "ตรวจหลักฐานก่อนแก้ยอดสต็อก"}
              description={lang === "en" ? "These are deterministic signals, not proof of fraud. Stock changes still require the normal count, transfer, or receiving workflow." : "รายการเหล่านี้เป็นสัญญาณจากกฎที่ตรวจสอบได้ ไม่ใช่ข้อสรุปเรื่องทุจริต การแก้ยอดยังต้องผ่านขั้นตอนตรวจนับ โอน หรือรับสินค้าตามปกติ"}
            />
            <Table
              rowKey="key"
              size="small"
              pagination={false}
              scroll={{ x:760 }}
              dataSource={(inventoryAnomalies.items || []).map((row: any, index: number) => ({ ...row, key: `${row.code}-${row.locationId || "all"}-${row.sku || "none"}-${row.size || "none"}-${index}` }))}
              columns={[
                { title:lang === "en" ? "Severity" : "ระดับ",dataIndex:"severity",width:90,render:(value:string)=><Tag color={value === "CRITICAL" ? "red" : value === "HIGH" ? "orange" : "gold"}>{value}</Tag> },
                { title:lang === "en" ? "Signal" : "สัญญาณ",dataIndex:"code",width:190 },
                { title:lang === "en" ? "Branch / item" : "สาขา / สินค้า",width:190,render:(_:unknown,row:any)=><Space direction="vertical" size={0}><Text>{row.locationName || (lang === "en" ? "Not branch-specific" : "ไม่ระบุสาขา")}</Text><Text type="secondary">{row.sku ? `${row.sku} · ${row.size}` : "—"}</Text></Space> },
                { title:lang === "en" ? "Evidence" : "หลักฐาน",width:130,render:(_:unknown,row:any)=>`${row.observedValue ?? "—"} / ${row.expectedValue ?? "—"}` },
                { title:lang === "en" ? "Recommended review" : "สิ่งที่ควรตรวจ",dataIndex:"recommendedReview",width:300,render:(value:string,row:any)=><Link href={row.deepLink}>{value}</Link> },
              ]}
            />
            {inventoryAnomalies.truncated && <Text type="secondary">{lang === "en" ? "Showing the first 20 signals." : "แสดง 20 รายการแรก"}</Text>}
          </Card>
        )}

        <Row gutter={[8, 8]} style={{ marginBottom: 8 }}>
          {showInsights && <><Col xs={12} xl={6}>
            <KpiCard
              title={t("admin_dashboard.q2_kpi_stockout")}
              value={t("admin_dashboard.kpi_items_unit", { n: inventoryAction?.summary?.stockoutWithin7DaysCount ?? 0 })}
              hint={t("admin_dashboard.q2_kpi_stockout_hint")}
              icon={<WarningOutlined />}
            />
          </Col>
          <Col xs={12} xl={6}>
            <KpiCard
              title={t("admin_dashboard.q2_kpi_purchase")}
              value={t("admin_dashboard.kpi_items_unit", { n: inventoryAction?.summary?.purchaseSuggestionCount ?? 0 })}
              hint={t("admin_dashboard.q2_kpi_purchase_hint", { qty: inventoryAction?.summary?.totalSuggestedQty ?? 0 })}
              icon={<ShoppingCartOutlined />}
            />
          </Col></>}
          <Col xs={12} xl={6}>
            <KpiCard
              title={t("admin_dashboard.q2_kpi_out_of_stock")}
              value={t("admin_dashboard.kpi_items_unit", { n: inventoryAction?.summary?.outOfStockCount ?? 0 })}
              hint={t("admin_dashboard.q2_kpi_out_of_stock_hint")}
              icon={<InboxOutlined />}
            />
          </Col>
          {showInsights && <Col xs={12} xl={6}>
            <KpiCard
              title={t("admin_dashboard.q2_kpi_window")}
              value={t("admin_dashboard.q2_kpi_window_value", {
                days: inventoryAction?.summary?.windowDays ?? 30,
                coverage: inventoryAction?.summary?.coverageDays ?? 30,
              })}
              hint={t("admin_dashboard.q2_kpi_window_hint")}
              icon={<ClockCircleOutlined />}
            />
          </Col>}
        </Row>

        <div className={styles.inventoryGrid}>
            {showInsights && <><Card
              title={t("admin_dashboard.stockout_risk_title")}
              loading={loading}
              style={{ borderRadius: 10, height: "100%" }}
              className={styles.compactCard}
              extra={<Link href="/admin/products">{t("admin_dashboard.triage_cta_view_products")}</Link>}
            >
              <Table
                rowKey={(row: any) => `${row.locationId}-${row.sku}-${row.size}`}
                size="small"
                pagination={false}
                scroll={{ x: 560 }}
                dataSource={inventoryAction?.stockoutRisk || []}
                locale={{ emptyText: t("admin_dashboard.empty_no_stockout_risk") }}
                columns={[
                  {
                    title: t("admin_dashboard.col_product"),
                    key: "product",
                    width: 190,
                    render: (_: any, row: any) => (
                      <Space direction="vertical" size={0}>
                        <Text>{row.name}</Text>
                        <Text type="secondary" style={{ fontSize: 12 }}>{row.locationName} · {row.size}</Text>
                      </Space>
                    ),
                  },
                  { title: t("admin_dashboard.col_available"), dataIndex: "available", key: "available", width: 90, align: "right" },
                  {
                    title: t("admin_dashboard.col_days_to_stockout"),
                    dataIndex: "daysToStockout",
                    key: "daysToStockout",
                    width: 110,
                    align: "right",
                    render: (v: number | null) => (v == null ? "—" : t("admin_dashboard.days_unit", { n: v })),
                  },
                  { title: t("admin_dashboard.col_stockout_date"), dataIndex: "projectedStockoutDate", key: "projectedStockoutDate", width: 110, render:(v:string|null)=>v || "—" },
                ]}
              />
            </Card>
            <Card
              title={t("admin_dashboard.purchase_suggestions_title")}
              loading={loading}
              style={{ borderRadius: 10, height: "100%" }}
              className={styles.compactCard}
              extra={<Link href="/admin/purchase">{t("admin_dashboard.triage_cta_open_purchase")}</Link>}
            >
              <Table
                rowKey={(row: any) => `${row.locationId}-${row.sku}-${row.size}`}
                size="small"
                pagination={false}
                scroll={{ x: 740 }}
                dataSource={inventoryAction?.purchaseSuggestions || []}
                locale={{ emptyText: t("admin_dashboard.empty_no_purchase_suggestions") }}
                columns={[
                  {
                    title: t("admin_dashboard.col_product"),
                    key: "product",
                    width: 190,
                    render: (_: any, row: any) => (
                      <Space direction="vertical" size={0}>
                        <Text>{row.name}</Text>
                        <Text type="secondary" style={{ fontSize: 12 }}>{row.locationName} · {row.size}</Text>
                      </Space>
                    ),
                  },
                  { title: t("admin_dashboard.col_available"), dataIndex: "available", key: "available", width: 90, align: "right" },
                  { title: t("admin_dashboard.col_suggested_qty"), dataIndex: "suggestedQty", key: "suggestedQty", width: 110, align: "right" },
                  { title: t("admin_dashboard.col_trend"), dataIndex: "trendPct", width: 80, align: "right", render:(v:number)=>`${v > 0 ? "+" : ""}${v}%` },
                  { title: t("admin_dashboard.col_safety_lead"), key:"safetyLead", width:110, align:"right", render:(_:any,row:any)=>`${row.safetyStock} / ${row.leadTimeDays}d` },
                  { title: t("admin_dashboard.col_policy"), key:"policy", width:150, render:(_:any,row:any)=><Button size="small" loading={savingPolicy} onClick={async()=>{
                    const safety=Number(window.prompt(t("admin_dashboard.safety_days_prompt"),String(Math.round(row.safetyStock/(row.avgPerDay || 1))))); if(!Number.isInteger(safety)||safety<0||safety>90)return;
                    const lead=Number(window.prompt(t("admin_dashboard.lead_days_prompt"),String(row.leadTimeDays))); if(!Number.isInteger(lead)||lead<0||lead>180)return;
                     await savePolicy({variables:{input:{locationId:row.locationId,sku:row.sku,size:row.size,safetyStockDays:safety,leadTimeDays:lead}}});
                  }}>{t("admin_dashboard.set_policy")}</Button> },
                ]}
              />
            </Card></>}
            <Card
              title={t("admin_dashboard.low_stock_focus_title")}
              loading={loading}
              style={{ borderRadius: 10, height: "100%" }}
              className={`${styles.compactCard} ${styles.inventoryWide}`}
            >
              <Space direction="vertical" size={8} style={{ width: "100%" }}>
                <Alert closable
                  type="info"
                  showIcon
                  message={t("admin_dashboard.phase1_note")}
                  description={inventoryAction?.summary?.disclaimer || t("admin_dashboard.phase1_note_fallback")}
                />
                <Table
                  rowKey={(row: any) => `${row.locationId}-${row.sku}-${row.size}`}
                  size="small"
                  pagination={false}
                  scroll={{ x: 600 }}
                  dataSource={inventoryAction?.lowStock || []}
                  locale={{ emptyText: t("admin_dashboard.empty_no_low_stock_focus") }}
                  columns={[
                    {
                      title: t("admin_dashboard.col_product"),
                      key: "product",
                      width: 220,
                      render: (_: any, row: any) => (
                        <Space direction="vertical" size={0}>
                          <Text>{row.name}</Text>
                          <Text type="secondary" style={{ fontSize: 12 }}>{row.locationName} · {row.size}</Text>
                        </Space>
                      ),
                    },
                    { title: t("admin_dashboard.col_available"), dataIndex: "available", key: "available", width: 90, align: "right" },
                    { title: t("admin_dashboard.col_reorder_point"), dataIndex: "reorderPoint", key: "reorderPoint", width: 100, align: "right" },
                    { title: t("admin_dashboard.col_feedback"), key: "feedback", width: 130, render: (_:any,row:any) => <Button size="small" loading={recordingDemand} onClick={async()=>{
                      const raw=window.prompt(t("admin_dashboard.demand_qty_prompt"),"1"); const qty=Number(raw); if(!Number.isInteger(qty)||qty<1)return;
                      await recordDemand({variables:{input:{locationId:row.locationId,sku:row.sku,size:row.size,kind:"LOST_SALE",qty}}});
                    }}>{t("admin_dashboard.record_lost_sale")}</Button> },
                  ]}
                />
              </Space>
            </Card>
        </div>
        <Row gutter={[8,8]} style={{ marginTop: 8 }}>
          {showInsights && <Col xs={24} lg={12}><Card title={t("admin_dashboard.slow_stock_title")} className={styles.compactCard}><Table rowKey={(r:any)=>`${r.locationId}-${r.sku}-${r.size}`} size="small" pagination={false} scroll={{ x: 560 }} dataSource={inventoryAction?.slowMoving || []} columns={[
            { title:t("admin_dashboard.col_product"), render:(_:any,r:any)=>`${r.name} · ${r.locationName} · ${r.size}` },
            { title:t("admin_dashboard.col_available"), dataIndex:"available", align:"right" },
            { title:t("admin_dashboard.col_classification"), dataIndex:"classification", render:(v:string)=><Tag color={v === "DEAD" ? "red" : "orange"}>{v}</Tag> },
            { title:t("admin_dashboard.col_recommended_action"), dataIndex:"recommendedAction", render:(v:string)=>recommendationText(v) },
          ]} /></Card></Col>}
          <Col xs={24} lg={12}><Card title={t("admin_dashboard.expiring_lots_title")} className={styles.compactCard}><Table rowKey={(r:any)=>`${r.locationId}-${r.sku}-${r.size}-${r.lotNo}`} size="small" pagination={false} scroll={{ x: 640 }} dataSource={inventoryAction?.expiringLots || []} columns={[
            { title:t("admin_dashboard.col_product"), render:(_:any,r:any)=>`${r.name} · ${r.locationName} · ${r.size}` },
            { title:t("admin_dashboard.col_lot"), dataIndex:"lotNo" },
            { title:t("admin_dashboard.col_expiry"), dataIndex:"expiryDate" },
            { title:t("admin_dashboard.col_qty"), dataIndex:"qty", align:"right" },
            { title:t("admin_dashboard.col_recommended_action"), dataIndex:"recommendedAction", render:(v:string)=>recommendationText(v) },
          ]} /></Card></Col>
        </Row>
        </>}
      </div>
      </> : <Alert closable showIcon type="info" style={{ marginBottom: 8 }}
        message={lang === "en" ? "Stock-only view" : "มุมมอง Stock-only"}
        description={lang === "en"
          ? "Basic stock levels and inventory reports are available. Turn on Inventory Insights to see forecasts, anomaly review, and reorder recommendations."
          : "ดูยอดสต็อกพื้นฐานและรายงานสินค้าคงคลังได้ หากต้องการ forecast การตรวจสัญญาณผิดปกติ และคำแนะนำสั่งซื้อ ให้เปิด Inventory Insights"} />}

      {/* ===== ภาพรวมธุรกิจ — ดูเมื่อมีเวลา ไม่ใช่งานเร่งด่วน จึงลดน้ำหนักภาพลงด้วยพื้นหลังทึบกว่า ===== */}
      <div style={{ background: "var(--app-surface-2)", border: "1px solid var(--app-border)", borderRadius: 12, padding: 12, marginTop: 12 }}>
        <Text strong style={{ display: "block", marginBottom: 8, fontSize: 12.5 }}>{t("admin_dashboard.business_overview")}</Text>

        <Row gutter={[8, 8]}>
          {showCommerce && <Col xs={24} lg={16}>
            <Card title={t("admin_dashboard.sales_7d")} loading={loading} style={{ borderRadius: 10 }} className={styles.compactCard}>
              <div className={styles.salesChart} style={{ display: "flex", alignItems: "flex-end", gap: 6, height: 90, paddingTop: 4 }}>
                {(d?.salesDaily || []).map((x: any) => (
                  <div key={x.day} style={{ flex: 1, textAlign: "center", minWidth: 0 }}>
                    <div style={{ fontSize: 9.5, color: "var(--app-muted)", marginBottom: 3, minHeight: 12 }}>
                      {x.revenue > 0 ? `${(x.revenue / 1000).toFixed(1)}k` : ""}
                    </div>
                    <div
                      title={`${x.revenue.toLocaleString()} ฿ · ${x.orders} ${t("admin_dashboard.orders_unit")}`}
                      style={{
                        height: `${Math.round((x.revenue / maxRev) * 66)}px`,
                        minHeight: x.revenue > 0 ? 4 : 2,
                        background: x.revenue > 0 ? "linear-gradient(180deg,#69b1ff,#1677ff)" : "var(--app-surface-2)",
                        borderRadius: "4px 4px 0 0",
                      }}
                    />
                    <div style={{ fontSize: 9.5, color: "var(--app-muted)", marginTop: 4 }}>{x.day.slice(5)}</div>
                  </div>
                ))}
              </div>
            </Card>
          </Col>}

          <Col xs={24} lg={8}>
            <Card title={t("admin_dashboard.business_summary")} loading={loading} style={{ borderRadius: 10, height: "100%" }} className={styles.compactCard}>
              <Space direction="vertical" size={4} style={{ width: "100%", fontSize: 12 }}>
                {showCommerce && <div className={styles.statRow}>
                  <Text type="secondary">{t("admin_dashboard.total_revenue")}</Text>
                  <Text strong>{baht(d?.revenueTotal)}</Text>
                </div>}
                {showCrm && <div className={styles.statRow}>
                  <Text type="secondary">{t("admin_dashboard.customers_label")}</Text>
                  <Text strong><TeamOutlined /> {Number(d?.customerCount ?? 0).toLocaleString()}</Text>
                </div>}
                <div className={styles.statRow}>
                  <Text type="secondary">{t("admin_dashboard.kpi_low_stock")}</Text>
                  <Text strong>{Number(d?.lowStockCount ?? 0).toLocaleString()}</Text>
                </div>
                <Space wrap size={6} style={{ marginTop: 2 }}>
                  <Link href="/admin/reports"><Button size="small">{uiText("admin_ui.en_reports_88bc3")}</Button></Link>
                  <Link href="/admin/products"><Button size="small">{uiText("admin_ui.en_products_fe0a0")}</Button></Link>
                  {showCrm && <Link href="/admin/customers"><Button size="small">{uiText("admin_ui.en_customers_035ea")}</Button></Link>}
                </Space>
              </Space>
            </Card>
          </Col>
        </Row>

        <Row gutter={[8, 8]} style={{ marginTop: 8 }}>
          {showCommerce && <Col xs={24} lg={14}>
            <Card title={t("admin_dashboard.top_products")} loading={loading} style={{ borderRadius: 10 }} className={styles.compactCard}>
              <Table
                rowKey="sku"
                size="small"
                pagination={false}
                scroll={{ x: 440 }}
                dataSource={d?.topProducts || []}
                locale={{ emptyText: t("admin_dashboard.empty_no_sales") }}
                columns={[
                  { title: t("admin_dashboard.col_product"), dataIndex: "name", key: "name" },
                  { title: t("admin_dashboard.col_sold"), dataIndex: "qty", key: "qty", width: 90, align: "right", render: (v: number) => t("admin_dashboard.pieces_unit", { n: v }) },
                  { title: t("admin_dashboard.col_revenue"), dataIndex: "revenue", key: "rev", width: 120, align: "right", render: (v: number) => baht(v) },
                ]}
              />
            </Card>
          </Col>}
          {showCrm && <Col xs={24} lg={10}>
            <Card title={t("admin_dashboard.top_customers")} loading={loading} style={{ borderRadius: 10 }} className={styles.compactCard}>
              <Table
                rowKey="id"
                size="small"
                pagination={false}
                scroll={{ x: 460 }}
                dataSource={d?.topCustomers || []}
                locale={{ emptyText: t("admin_dashboard.empty_no_customers") }}
                columns={[
                  {
                    title: t("admin_dashboard.col_customer"),
                    dataIndex: "name",
                    key: "name",
                    render: (n: string, r: any) => (
                      <Space wrap>{n}{(r.tags || []).map((tag: string) => <Tag key={tag} color={TAG_COLOR[tag] || "default"}>{tag}</Tag>)}</Space>
                    ),
                  },
                  { title: t("admin_dashboard.col_orders"), dataIndex: "orders", key: "o", width: 90, align: "right" },
                  { title: t("admin_dashboard.col_spent"), dataIndex: "spent", key: "s", width: 120, align: "right", render: (v: number) => baht(v) },
                ]}
              />
            </Card>
          </Col>}
        </Row>

        {showWholeShop && <Row gutter={[8, 8]} style={{ marginTop: 8 }}>
          <Col xs={24} lg={10}>
            <Card
              title={t("admin_dashboard.ai_health_7d")}
              style={{ borderRadius: 10 }}
              className={styles.compactCard}
              extra={<Link href="/admin/ai-quality">{t("admin_dashboard.open_ai_quality")}</Link>}
            >
              <Space direction="vertical" size={4} style={{ width: "100%" }}>
                {(aiOverLimit || aiNearLimit) && (
                  <Alert closable
                    type={aiOverLimit ? "error" : "warning"}
                    showIcon
                    style={{ padding: "6px 10px", borderRadius: 8, fontSize: 11.5, marginBottom: 4 }}
                    message={
                      aiOverLimit
                        ? <>{t("admin_dashboard.ai_over_limit")} <Tag>{t("admin_dashboard.ai_plan_tag", { plan: aiUsage.planName })}</Tag> — {t("admin_dashboard.ai_over_limit_note")}</>
                        : <>{t("admin_dashboard.ai_near_limit")} <Tag>{t("admin_dashboard.ai_plan_tag", { plan: aiUsage.planName })}</Tag> {t("admin_dashboard.ai_near_limit_remaining", { remaining: aiUsage.remaining, limit: aiUsage.limit })}</>
                    }
                    description={<Link href="/admin/settings" style={{ fontSize: 11 }}>{t("admin_dashboard.ai_add_key_hint")}</Link>}
                  />
                )}
                <div className={styles.statRow}>
                  <Text type="secondary">{t("admin_dashboard.total_tool_calls")}</Text>
                  <Text strong>{Number(aiFailure?.totalToolCalls ?? 0).toLocaleString()}</Text>
                </div>
                <div className={styles.statRow}>
                  <Text type="secondary">{t("admin_dashboard.error_denied")}</Text>
                  <Text strong>{Number(aiFailure?.errorCalls ?? 0).toLocaleString()} ({aiFailureRate}%)</Text>
                </div>
                <div className={styles.statRow}>
                  <Text type="secondary">{t("admin_dashboard.force_handoff")}</Text>
                  <Text strong>{Number(aiFailure?.handoffCount ?? 0).toLocaleString()}</Text>
                </div>
              </Space>
            </Card>
          </Col>
          <Col xs={24} lg={14}>
            <Card title={t("admin_dashboard.ai_top_failing_tools")} style={{ borderRadius: 10 }} className={styles.compactCard}>
              <Table
                rowKey="tool"
                size="small"
                pagination={false}
                scroll={{ x: 440 }}
                dataSource={aiFailure?.topFailingTools || []}
                locale={{ emptyText: t("admin_dashboard.empty_no_ai_failures") }}
                columns={[
                  { title: uiText("admin_ui.en_tool_9a830"), dataIndex: "tool", key: "tool" },
                  { title: uiText("admin_ui.en_outcome_d3f06"), dataIndex: "outcome", key: "outcome", width: 120, render: (v: string) => <Tag color={v === "denied" ? "gold" : "red"}>{v}</Tag> },
                  { title: t("admin_dashboard.col_times"), dataIndex: "count", key: "count", width: 100, align: "right" },
                ]}
              />
            </Card>
          </Col>
        </Row>}

        {d?.couponSummary && (
          <Row gutter={[8, 8]} style={{ marginTop: 8 }}>
            <Col xs={24}>
              <Card
                title={t("admin_dashboard.coupon_summary_month")}
                loading={loading}
                style={{ borderRadius: 10 }}
                className={styles.compactCard}
                extra={<Link href="/admin/coupons"><Button size="small">{t("admin_dashboard.manage_coupons")}</Button></Link>}
              >
                <Space size="large" wrap style={{ marginBottom: 8 }}>
                  <Space direction="vertical" size={0}>
                    <Text type="secondary" style={{ fontSize: 11 }}>{t("admin_dashboard.discount_given")}</Text>
                    <Text strong style={{ fontSize: 15 }}>{baht(d.couponSummary.discountThisMonth)}</Text>
                  </Space>
                  <Space direction="vertical" size={0}>
                    <Text type="secondary" style={{ fontSize: 11 }}>{t("admin_dashboard.redemption_count")}</Text>
                    <Text strong style={{ fontSize: 15 }}>{Number(d.couponSummary.redemptionsThisMonth).toLocaleString()}</Text>
                  </Space>
                </Space>
                <Table
                  rowKey="code"
                  size="small"
                  pagination={false}
                  scroll={{ x: 600 }}
                  dataSource={d.couponSummary.topCoupons || []}
                  locale={{ emptyText: t("admin_dashboard.empty_no_coupon_usage") }}
                  expandable={{
                    rowExpandable: (r: any) => (r.usages || []).length > 0,
                    expandedRowRender: (r: any) => (
                      <Table
                        rowKey="orderId"
                        size="small"
                        pagination={false}
                        scroll={{ x: 1010 }}
                        dataSource={r.usages || []}
                        locale={{ emptyText: t("admin_dashboard.empty_no_code_usage") }}
                        columns={[
                          {
                            title: t("admin_dashboard.col_used_at"),
                            dataIndex: "createdAt",
                            key: "createdAt",
                            width: 150,
                            render: (v: string) => new Date(v).toLocaleString(uiText.locale, {
                              timeZone: "Asia/Bangkok",
                              day: "numeric",
                              month: "short",
                              hour: "2-digit",
                              minute: "2-digit",
                            }),
                          },
                          {
                            title: t("admin_dashboard.col_customer"),
                            key: "customer",
                            render: (_: any, u: any) => (
                              <Space direction="vertical" size={0}>
                                <Text>{u.customerName || "—"}</Text>
                                {u.customerId && <Text type="secondary" style={{ fontSize: 12 }}>{u.customerId}</Text>}
                              </Space>
                            ),
                          },
                          { title: t("admin_dashboard.col_channel"), dataIndex: "channel", key: "channel", width: 100, render: (c: string) => <Tag>{c}</Tag> },
                          {
                            title: t("admin_dashboard.col_order"),
                            dataIndex: "orderId",
                            key: "orderId",
                            width: 120,
                            render: (id: string) => <Link href={`/admin/orders?highlight=${id}`}>#{String(id).slice(0, 8)}</Link>,
                          },
                          {
                            title: t("admin_dashboard.col_subtotal"),
                            key: "subtotal",
                            width: 120,
                            align: "right" as const,
                            render: (_: any, u: any) => baht(Number(u.totalAmount || 0) + Number(u.discountAmount || 0)),
                          },
                          { title: t("admin_dashboard.col_discount"), dataIndex: "discountAmount", key: "discountAmount", width: 120, align: "right" as const, render: (v: number) => <Text type="danger">-{baht(v)}</Text> },
                          { title: t("admin_dashboard.col_net_total"), dataIndex: "totalAmount", key: "totalAmount", width: 120, align: "right" as const, render: (v: number) => baht(v) },
                          { title: t("admin_dashboard.col_status"), dataIndex: "status", key: "status", width: 120, render: (s: string) => <Tag color={STATUS_COLOR[s] || "default"}>{s}</Tag> },
                        ]}
                      />
                    ),
                  }}
                  columns={[
                    { title: t("admin_dashboard.col_code"), dataIndex: "code", key: "code" },
                    { title: t("admin_dashboard.col_redemptions"), dataIndex: "redemptions", key: "redemptions", width: 100, align: "right" },
                    { title: t("admin_dashboard.col_total_discount"), dataIndex: "discount", key: "discount", width: 130, align: "right", render: (v: number) => baht(v) },
                    {
                      title: t("admin_dashboard.col_latest"),
                      key: "latest",
                      render: (_: any, r: any) => {
                        const latest = r.usages?.[0];
                        return latest ? (
                          <Space wrap>
                            <Text>{latest.customerName || "—"}</Text>
                            <Link href={`/admin/orders?highlight=${latest.orderId}`}>#{String(latest.orderId).slice(0, 8)}</Link>
                          </Space>
                        ) : <Text type="secondary">—</Text>;
                      },
                    },
                  ]}
                />
              </Card>
            </Col>
          </Row>
        )}
      </div>
    </div>
  );
}
