"use client";

import { useUiText } from "@/lib/useUiText";

import Link from "next/link";
import { gql, useMutation, useQuery } from "@apollo/client";
import { Alert, Button, Card, Col, Divider, Modal, Progress, Row, Space, Tag, Typography, message } from "antd";
import {
  CheckCircleOutlined,
  ClockCircleOutlined,
  ArrowRightOutlined,
  ShopOutlined,
  CreditCardOutlined,
  AppstoreOutlined,
  RobotOutlined,
  BellOutlined,
} from "@ant-design/icons";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  archetypeNeedsRestockEmphasis,
  localizedShopArchetypeLabel,
  onboardingChecklistKeysForArchetype,
  shopArchetypeHasStarterCatalog,
} from "@/lib/bms/shopArchetypes";
import { useI18n } from "@/lib/i18nContext";
import GuideLinks from "@/components/learning/GuideLinks";
import BusinessModulesCard from "@/components/admin/BusinessModulesCard";
import { useBusinessModules } from "@/app/hooks/useBusinessModules";
import { useBmsPermissions } from "@/app/hooks/useBmsPermissions";
import { readinessCheckInModules, setupStepInModules } from "@/lib/bms/businessModuleCatalog";

const { Title, Paragraph, Text } = Typography;

const Q = gql`
  query {
    bmsMyTenant { id name slug }
    bmsStoreProfile {
      businessArchetype
      businessType
      phone
      contactEmail
      country
      currency
      businessHours
      shippingFlatRate
      shippingFreeThreshold
      paymentAccounts { type bankName accountName accountNo promptpayId note }
    }
    bmsProducts(limit: 1, offset: 0) { total }
    bmsOnboardingProgress { completed skipped dismissedAt lastSeenAt }
    bmsGoLiveReadiness { code status source checkedAt detail href }
  }
`;

// Customer module only. Kept apart: a shop without it is refused these fields, and in one query that
// refusal would take the whole page down, including the card that turns modules on.
const Q_CUSTOMER_SETUP = gql`
  query GettingStartedCustomerSetup($restock: Boolean!) {
    bmsChannels { channel active has_token }
    bmsRestockStatusCounts @include(if: $restock) { total }
  }
`;

const M_PROGRESS = gql`
  mutation UpdateOnboardingProgress($completed: [String!], $skipped: [String!], $dismissed: Boolean) {
    bmsUpdateOnboardingProgress(completed: $completed, skipped: $skipped, dismissed: $dismissed) {
      completed skipped dismissedAt lastSeenAt
    }
  }
`;
const M_APPLY_STARTER_CATEGORIES = gql`
  mutation ApplyStarterCategories {
    bmsApplyStarterCategories { appliedCount createdCount }
  }
`;

type StepItem = {
  key: string;
  title: string;
  description: string;
  href: string;
  buttonLabel: string;
  done: boolean;
  recommended?: boolean;
  icon: React.ReactNode;
};

type SampleStatus = {
  id: string;
  mode: "STARTER_CATALOG" | "FULL_DEMO";
  archetype: string;
  status: "RUNNING" | "ACTIVE" | "FAILED" | "DELETING" | "DELETED";
  counts: Record<string, number>;
  products: Array<{ sku: string; name: string; modified: boolean; referenced: boolean; converted: boolean }>;
  blocked: boolean;
};

export default function Page() {
  const uiText = useUiText();
  const { t } = useI18n();
  const { data, loading, error, refetch } = useQuery(Q, { fetchPolicy: "cache-and-network" });
  const { effective: businessModules, loading: modulesLoading, allows } = useBusinessModules();
  const { can, loading: permsLoading } = useBmsPermissions();
  const skipCustomerSetup = modulesLoading || permsLoading || !allows("CRM");
  const { data: customerSetup, loading: customerSetupLoading } = useQuery(Q_CUSTOMER_SETUP, {
    fetchPolicy: "cache-and-network", skip: skipCustomerSetup, variables: { restock: can("inbox.view") },
  });
  const [saveProgress] = useMutation(M_PROGRESS);
  const progressFailed = () => { message.error(t("admin_getting_started.progress_failed")); };
  const [applyStarterCategories, { loading: applyingCategories }] = useMutation(M_APPLY_STARTER_CATEGORIES);
  const [creatingSample, setCreatingSample] = useState(false);
  const [deletingSample, setDeletingSample] = useState(false);
  const [sampleStatus, setSampleStatus] = useState<SampleStatus | null>(null);
  const [sampleStatusLoaded, setSampleStatusLoaded] = useState(false);
  const syncedProgress = useRef(false);

  const tenant = data?.bmsMyTenant;
  const profile = data?.bmsStoreProfile;
  const channels: Array<{ channel: string; active?: boolean; has_token?: boolean }> = customerSetup?.bmsChannels || [];
  const productTotal = Number(data?.bmsProducts?.total || 0);
  const archetype = profile?.businessArchetype || null;
  const checklistKeys = onboardingChecklistKeysForArchetype(archetype);
  const restockFirstClass = archetypeNeedsRestockEmphasis(archetype);
  const canOfferSampleData = sampleStatusLoaded && !sampleStatus && productTotal === 0 &&
    shopArchetypeHasStarterCatalog(archetype);
  const activeSample = sampleStatus?.status === "ACTIVE" ? sampleStatus : null;
  const readiness: Array<{ code: string; status: string; source: string; checkedAt: string; detail: string; href: string }> =
    (data?.bmsGoLiveReadiness || []).filter((check: { code: string }) => readinessCheckInModules(check.code, businessModules));

  const loadSampleStatus = useCallback(async () => {
    setSampleStatusLoaded(false);
    try {
      const res = await fetch("/api/bms/onboarding/sample-data", { credentials: "include" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error || t("admin_getting_started.sample_status_failed"));
      setSampleStatus(body?.sample?.status === "DELETED" ? null : (body?.sample ?? null));
      setSampleStatusLoaded(true);
    } catch (e: any) {
      message.error(e?.message || t("admin_getting_started.sample_status_failed"));
    }
  }, [t]);

  useEffect(() => {
    void loadSampleStatus();
  }, [loadSampleStatus]);

  const shopInfoDone = Boolean(
    tenant?.name &&
    (profile?.businessHours || profile?.phone || profile?.contactEmail) &&
    profile?.country &&
    profile?.currency
  );
  const paymentDone = Array.isArray(profile?.paymentAccounts) && profile.paymentAccounts.length > 0;
  const productsDone = productTotal > 0;
  // Not readable is not "not done": keep what was saved.
  const savedAsDone = (key: string) => (data?.bmsOnboardingProgress?.completed || []).includes(key);
  const channelsDone = customerSetup
    ? channels.some((c) => c.active && (c.has_token || c.channel === "web"))
    : savedAsDone("channels");
  const restockDone = customerSetup?.bmsRestockStatusCounts
    ? Number(customerSetup.bmsRestockStatusCounts.total || 0) > 0
    : savedAsDone("restock");

  const steps: StepItem[] = [
    {
      key: "shop",
      title: t("admin_getting_started.step_shop_title"),
      description: t("admin_getting_started.step_shop_desc"),
      href: "/admin/settings",
      buttonLabel: t("admin_getting_started.step_shop_btn"),
      done: shopInfoDone,
      icon: <ShopOutlined />,
    },
    {
      key: "payment",
      title: t("admin_getting_started.step_payment_title"),
      description: t("admin_getting_started.step_payment_desc"),
      href: "/admin/settings",
      buttonLabel: t("admin_getting_started.step_payment_btn"),
      done: paymentDone,
      icon: <CreditCardOutlined />,
    },
    {
      key: "products",
      title: t("admin_getting_started.step_products_title"),
      description: t("admin_getting_started.step_products_desc"),
      href: "/admin/products",
      buttonLabel: t("admin_getting_started.step_products_btn"),
      done: productsDone,
      icon: <AppstoreOutlined />,
    },
    {
      key: "channels",
      title: t("admin_getting_started.step_channels_title"),
      description: t("admin_getting_started.step_channels_desc"),
      href: "/admin/settings",
      buttonLabel: t("admin_getting_started.step_channels_btn"),
      done: channelsDone,
      icon: <RobotOutlined />,
    },
    {
      key: "restock",
      title: t("admin_getting_started.step_restock_title"),
      description: restockFirstClass
        ? t("admin_getting_started.step_restock_desc_emphasis")
        : t("admin_getting_started.step_restock_desc_default"),
      href: "/admin/restock-subscriptions",
      buttonLabel: t("admin_getting_started.step_restock_btn"),
      done: restockDone,
      recommended: restockFirstClass,
      icon: <BellOutlined />,
    },
  ];

  const storedProgress = data?.bmsOnboardingProgress;
  const skippedKeys: string[] = storedProgress?.skipped || [];
  const completedKeys = steps.filter((step) => step.done).map((step) => step.key);

  useEffect(() => {
    if (loading || !data || modulesLoading || permsLoading || customerSetupLoading || syncedProgress.current) return;
    syncedProgress.current = true;
    void saveProgress({
      variables: {
        completed: completedKeys,
        skipped: skippedKeys.filter((key) => !completedKeys.includes(key)),
        dismissed: Boolean(storedProgress?.dismissedAt),
      },
    }).catch(progressFailed);
  }, [completedKeys.join("|"), data, loading, modulesLoading, permsLoading, customerSetupLoading, saveProgress, skippedKeys.join("|"), storedProgress?.dismissedAt]);

  if (error) {
    return <Alert closable type="error" showIcon message={t("admin_getting_started.load_error")} description={error.message} />;
  }

  // Saved progress above still covers every step, so turning a module on later loses nothing.
  const visibleSteps = steps.filter((step) => setupStepInModules(step.key, businessModules));
  const completed = visibleSteps.filter((s) => s.done).length;
  const percent = Math.round((completed / visibleSteps.length) * 100);

  async function createSampleData() {
    setCreatingSample(true);
    try {
      const res = await fetch("/api/bms/onboarding/sample-data", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "STARTER_CATALOG" }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error || t("admin_getting_started.sample_failed"));
      message.success(t("admin_getting_started.sample_success"));
      syncedProgress.current = false;
      await Promise.all([refetch(), loadSampleStatus()]);
    } catch (e: any) {
      message.error(e?.message || t("admin_getting_started.sample_failed"));
    } finally {
      setCreatingSample(false);
    }
  }

  function confirmDeleteSampleData() {
    Modal.confirm({
      title: t("admin_getting_started.sample_delete_confirm_title"),
      content: t("admin_getting_started.sample_delete_confirm_desc"),
      okText: t("admin_getting_started.btn_delete_sample"),
      okButtonProps: { danger: true },
      cancelText: t("common.cancel"),
      onOk: async () => {
        setDeletingSample(true);
        try {
          const res = await fetch("/api/bms/onboarding/sample-data", {
            method: "DELETE",
            credentials: "include",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ confirmation: "DELETE SAMPLE" }),
          });
          const body = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(body?.error || t("admin_getting_started.sample_delete_failed"));
          message.success(t("admin_getting_started.sample_delete_success"));
          setSampleStatus(null);
          syncedProgress.current = false;
          await Promise.all([refetch(), loadSampleStatus()]);
        } catch (e: any) {
          message.error(e?.message || t("admin_getting_started.sample_delete_failed"));
          throw e;
        } finally {
          setDeletingSample(false);
        }
      },
    });
  }

  async function skipStep(key: string) {
    const skipped = Array.from(new Set([...skippedKeys, key])).filter((item) => !completedKeys.includes(item));
    try {
      await saveProgress({ variables: { completed: completedKeys, skipped, dismissed: false } });
    } catch {
      progressFailed();
      return;
    }
    message.info(t("admin_getting_started.skip_saved"));
    await refetch().catch(() => message.error(t("admin_getting_started.load_error")));
  }

  async function dismissOnboarding() {
    try {
      await saveProgress({ variables: { completed: completedKeys, skipped: skippedKeys, dismissed: true } });
    } catch {
      progressFailed();
      return;
    }
    window.location.assign("/admin/dashboard");
  }

  return (
    <div style={{ maxWidth: 1120 }}>
      <GuideLinks start slugs={["shop-team-users", "pos-pin-readiness", "opening-checklist"]} />
      <Card loading={loading} style={{ marginBottom: 16 }}>
        <Space direction="vertical" size={4} style={{ width: "100%" }}>
          <Title level={2} style={{ margin: 0 }}>{t("admin_getting_started.page_title")}</Title>
          <Paragraph type="secondary" style={{ marginBottom: 0 }}>
            {t("admin_getting_started.page_subtitle")}
          </Paragraph>
          <Space wrap>
            <Tag color="blue">{tenant?.name || t("admin_getting_started.your_shop")}</Tag>
            <Tag>{tenant?.slug ? `/${tenant.slug}` : uiText("admin_ui.en_slug_pending_c8da4")}</Tag>
            <Tag color="purple">{localizedShopArchetypeLabel(archetype, t)}</Tag>
            {profile?.businessType ? <Tag color="geekblue">{uiText("admin_ui.en_businesstype_d1ff0")} {profile.businessType}</Tag> : null}
          </Space>
        </Space>
        <Divider />
        <Row gutter={[24, 24]}>
          <Col xs={24} md={10}>
            <Progress type="circle" percent={percent} format={() => `${completed}/${visibleSteps.length}`} />
          </Col>
          <Col xs={24} md={14}>
            <Paragraph style={{ marginBottom: 8 }}>
              {t("admin_getting_started.progress_text")} <b>{completed}</b> {t("admin_getting_started.progress_of")} <b>{visibleSteps.length}</b> {t("admin_getting_started.progress_steps")}
            </Paragraph>
            <Paragraph type="secondary" style={{ marginBottom: 12 }}>
              {t("admin_getting_started.progress_hint")}
            </Paragraph>
            <Space wrap>
              <Button onClick={dismissOnboarding}>{t("admin_getting_started.btn_skip_to_dashboard")}</Button>
              <Link href={visibleSteps.find((s) => !s.done)?.href || "/admin/dashboard"}>
                <Button type="primary" icon={<ArrowRightOutlined />}>
                  {visibleSteps.find((s) => !s.done)?.buttonLabel || t("admin_getting_started.btn_go_dashboard")}
                </Button>
              </Link>
            </Space>
          </Col>
        </Row>
      </Card>

      <BusinessModulesCard />

      <Card title={t("admin_getting_started.readiness_title")} style={{ marginBottom: 16 }}>
        <Paragraph type="secondary">{t("admin_getting_started.readiness_hint")}</Paragraph>
        <Space direction="vertical" style={{ width: "100%" }} size={12}>
          {readiness.map(check => (
            <div key={check.code} style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", justifyContent: "space-between", borderBottom: "1px solid #eee", paddingBottom: 8 }}>
              <div>
                <Text strong>{t(`admin_getting_started.readiness_${check.code.toLowerCase()}`)}</Text>{" "}
                <Tag color={check.status === "PASS" ? "green" : check.status === "UNKNOWN" ? "default" : "orange"}>
                  {t(`admin_getting_started.readiness_status_${check.status.toLowerCase()}`)}
                </Tag>
                <div><Text type="secondary">{check.detail === "PERMISSION_REQUIRED"
                  ? t("admin_getting_started.readiness_permission")
                  : check.detail === "READ_FAILED" || check.detail === "NO_RESULT"
                    ? t("admin_getting_started.readiness_read_failed")
                    : `${check.detail} · ${check.source} · ${new Date(check.checkedAt).toLocaleString()}`}</Text></div>
              </div>
              <Link href={check.href}><Button size="small">{t("admin_getting_started.readiness_open")}</Button></Link>
            </div>
          ))}
        </Space>
      </Card>

      <Alert closable
        style={{ marginBottom: 16 }}
        type={restockFirstClass ? "success" : "info"}
        showIcon
        message={restockFirstClass ? t("admin_getting_started.alert_emphasis") : t("admin_getting_started.alert_default")}
        description={
          <div>
            {checklistKeys.map((key) => (
              <div key={key}>- {t(`admin_getting_started.${key}`)}</div>
            ))}
            {restockFirstClass && (
              <div style={{ marginTop: 8 }}>
                - {t("admin_getting_started.restock_extra_note")}
              </div>
            )}
          </div>
        }
      />

      {archetype && (
        <Card style={{ marginBottom: 16 }}>
          <Space direction="vertical" size={8} style={{ width: "100%" }}>
            <Title level={4} style={{ margin: 0 }}>{t("admin_getting_started.category_templates_title")}</Title>
            <Paragraph style={{ marginBottom: 0 }}>{t("admin_getting_started.category_templates_desc")}</Paragraph>
            <Button loading={applyingCategories} onClick={async () => {
              try {
                const result = await applyStarterCategories();
                const count = Number(result.data?.bmsApplyStarterCategories?.createdCount ?? 0);
                message.success(count > 0
                  ? `${t("admin_getting_started.category_templates_success")} ${count}`
                  : t("admin_getting_started.category_templates_unchanged"));
              } catch (e: any) {
                message.error(e?.message || t("admin_getting_started.category_templates_failed"));
              }
            }}>
              {t("admin_getting_started.btn_apply_categories")}
            </Button>
          </Space>
        </Card>
      )}

      {canOfferSampleData && (
        <Card style={{ marginBottom: 16 }}>
          <Space direction="vertical" size={8} style={{ width: "100%" }}>
            <Title level={4} style={{ margin: 0 }}>{t("admin_getting_started.sample_card_title")}</Title>
            <Paragraph style={{ marginBottom: 0 }}>
              {t("admin_getting_started.sample_card_desc")}
            </Paragraph>
            <Space wrap>
              <Tag color="blue">{t("admin_getting_started.tag_products")}</Tag>
              <Tag>{t("admin_getting_started.tag_draft")}</Tag>
              <Tag>{t("admin_getting_started.tag_zero_stock")}</Tag>
              <Tag>{t("admin_getting_started.tag_offline_only")}</Tag>
            </Space>
            <Space wrap>
              <Button type="primary" loading={creatingSample} onClick={createSampleData}>
                {t("admin_getting_started.btn_create_sample")}
              </Button>
              <Link href="/admin/products">
                <Button>{t("admin_getting_started.btn_start_empty")}</Button>
              </Link>
            </Space>
          </Space>
        </Card>
      )}

      {activeSample && (
        <Card style={{ marginBottom: 16 }}>
          <Space direction="vertical" size={8} style={{ width: "100%" }}>
            <Title level={4} style={{ margin: 0 }}>{t("admin_getting_started.sample_active_title")}</Title>
            <Paragraph style={{ marginBottom: 0 }}>
              {t("admin_getting_started.sample_active_desc")}
            </Paragraph>
            <Space wrap>
              <Tag color="purple">{localizedShopArchetypeLabel(activeSample.archetype, t)}</Tag>
              <Tag color="blue">{activeSample.products.length} {t("admin_getting_started.sample_products_unit")}</Tag>
              <Tag color={activeSample.blocked ? "orange" : "green"}>
                {activeSample.blocked
                  ? t("admin_getting_started.sample_delete_blocked_tag")
                  : t("admin_getting_started.sample_delete_ready_tag")}
              </Tag>
            </Space>
            {activeSample.blocked ? (
              <Alert
                closable
                type="warning"
                showIcon
                message={t("admin_getting_started.sample_delete_blocked_title")}
                description={t("admin_getting_started.sample_delete_blocked_desc")}
              />
            ) : null}
            <Space wrap>
              <Link href="/admin/products"><Button>{t("admin_getting_started.btn_review_sample")}</Button></Link>
              <Button
                danger
                loading={deletingSample}
                disabled={activeSample.blocked}
                onClick={confirmDeleteSampleData}
              >
                {t("admin_getting_started.btn_delete_sample")}
              </Button>
            </Space>
          </Space>
        </Card>
      )}

      <Row gutter={[16, 16]}>
        {visibleSteps.map((step) => (
          <Col xs={24} md={12} key={step.key}>
            <Card
              title={
                <Space>
                  {step.icon}
                  <span>{step.title}</span>
                  {step.recommended ? <Tag color="gold">{uiText("admin_ui.en_recommended_9ef93")}</Tag> : null}
                </Space>
              }
              extra={
                step.done
                  ? <Tag color="green" icon={<CheckCircleOutlined />}>{t("admin_getting_started.tag_ready")}</Tag>
                  : <Tag icon={<ClockCircleOutlined />}>{t("admin_getting_started.tag_incomplete")}</Tag>
              }
              style={{ height: "100%" }}
            >
              <Paragraph>{step.description}</Paragraph>
              <GuideLinks slugs={step.key === "shop" ? ["shop-profile-setup"] : step.key === "payment" || step.key === "products" ? ["opening-payments-products"] : step.key === "channels" ? ["channel-setup-overview", "verify-inbox-channels"] : ["opening-checklist"]} />
              <Space wrap>
                <Link href={step.href}>
                  <Button type={step.done ? "default" : "primary"}>{step.buttonLabel}</Button>
                </Link>
                {!step.done && !skippedKeys.includes(step.key) ? (
                  <Button type="text" onClick={() => skipStep(step.key)}>{t("admin_getting_started.btn_later")}</Button>
                ) : null}
                {skippedKeys.includes(step.key) ? <Tag>{t("admin_getting_started.tag_skipped")}</Tag> : null}
              </Space>
            </Card>
          </Col>
        ))}
      </Row>
    </div>
  );
}
