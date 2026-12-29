"use client";
import Link from "next/link";
import { Alert } from "antd";
import { useI18n } from "@/lib/i18nContext";

export type FeatureAccess = { feature: string; minimumPlan: string; allowed: boolean; source: string; available?: boolean };
export default function FeatureAccessNotice({ access }: { access?: FeatureAccess }) {
  const { t } = useI18n();
  // Say the feature is not running before anything about the plan: paying more would not make it work.
  if (access?.feature === "REPORT_SCHEDULE" && access.available === false) {
    return <Alert closable data-testid="feature-paused-REPORT_SCHEDULE" showIcon type="warning" style={{ marginBottom: 12 }}
      message={t("admin_billing.report_schedule_paused")}
      description={t(access.allowed ? "admin_billing.report_schedule_paused_allowed" : "admin_billing.report_schedule_paused_locked")} />;
  }
  if (access?.source === "PLAN" || access?.source === "RETAIL_LOCAL") return null;
  const label = access?.feature === "REPORT_SCHEDULE" ? t("admin_billing.feature_report_schedule") : t("admin_billing.feature_retention_engine");
  const text = !access ? t("admin_billing.feature_unavailable") : access.source === "LEGACY"
    ? t("admin_billing.legacy_features", { feature: label }) : access.source === "EXISTING_WORK"
    ? t("admin_billing.existing_work", { feature: label }) : t("admin_billing.feature_locked", { feature: label, plan: access.minimumPlan });
  return <Alert closable data-testid={`feature-access-${access?.feature ?? "loading"}`} showIcon
    type={access?.allowed ? "info" : "warning"} message={text} style={{ marginBottom: 12 }}
    description={access && !access.allowed ? <Link href="/admin/billing">{t("admin_billing.view_packages")}</Link> : undefined} />;
}

export function PlanFeatureList({ features, unavailable }: { features?: string[]; unavailable?: string[] | null }) {
  const { t } = useI18n();
  if (!features) return null;
  return <div data-testid="plan-feature-list">
    <div>✓ {t("admin_billing.features_core")}</div>
    {unavailable?.includes("REPORT_SCHEDULE")
      ? <div>— {t("admin_billing.feature_not_open", { feature: t("admin_billing.feature_report_schedule") })}</div>
      : <div>{features.includes("REPORT_SCHEDULE") ? "✓" : "—"} {t("admin_billing.feature_report_schedule")}</div>}
    <div>{features.includes("RETENTION_ENGINE") ? "✓" : "—"} {t("admin_billing.feature_retention_engine")}</div>
  </div>;
}
