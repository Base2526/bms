"use client";

import { gql, useMutation } from "@apollo/client";
import { Alert, Button, Card, Checkbox, Modal, Space, Tag, Typography, message } from "antd";
import Link from "next/link";
import { useState } from "react";
import { useBusinessModules } from "@/app/hooks/useBusinessModules";
import { BUSINESS_MODULES, type BusinessModule } from "@/lib/bms/businessModuleCatalog";
import { useI18n } from "@/lib/i18nContext";

const M_SET_MODULES = gql`
  mutation SetBusinessModules($modules: [String!]) {
    bmsSetBusinessModules(modules: $modules) { configured selected inUse effective accessAvailable accessEnforced accessModules deploymentMode branchPolicy branchPolicyEnforced }
  }
`;
const M_SET_MODULE_ACCESS = gql`
  mutation SetBusinessModuleAccess($modules: [String!]!, $confirmed: Boolean!) {
    bmsSetBusinessModuleAccess(modules: $modules, confirmed: $confirmed) {
      configured selected inUse effective accessAvailable accessEnforced accessModules
      deploymentMode branchPolicy branchPolicyEnforced
    }
  }
`;

/**
 * The first card controls display only. A separate, confirmed, additive opt-in controls the
 * server-side module gate; RBAC remains a second independent check.
 */
export default function BusinessModulesCard() {
  const { t } = useI18n();
  const modules = useBusinessModules();
  const [draft, setDraft] = useState<BusinessModule[] | null>(null);
  const [accessDraft, setAccessDraft] = useState<BusinessModule[] | null>(null);
  const [save, { loading: saving }] = useMutation(M_SET_MODULES, {
    refetchQueries: ["BmsBusinessModules"], awaitRefetchQueries: true,
  });
  const [saveAccess, { loading: accessSaving }] = useMutation(M_SET_MODULE_ACCESS, {
    refetchQueries: ["BmsBusinessModules"], awaitRefetchQueries: true,
  });

  // Unknown state: offering a choice we cannot read back would be guesswork.
  if (!modules.available) return null;

  const label = (module: BusinessModule) => t(`admin_business_modules.${module.toLowerCase()}`);
  async function submit(next: BusinessModule[] | null) {
    try {
      await save({ variables: { modules: next } });
      message.success(t("admin_business_modules.saved"));
      setDraft(null);
    } catch (error: any) {
      message.error(error?.message || t("admin_business_modules.save_failed"));
    }
  }
  async function submitAccess(next: BusinessModule[]) {
    try {
      await saveAccess({ variables: { modules: next, confirmed: true } });
      message.success(t("admin_business_modules.access_saved"));
      setAccessDraft(null);
    } catch (error: any) {
      message.error(error?.message || t("admin_business_modules.save_failed"));
    }
  }

  return (
    <Card size="small" style={{ marginBottom: 16 }} title={t("admin_business_modules.title")}>
      <Space direction="vertical" size={8} style={{ width: "100%" }}>
        <Typography.Text type="secondary">
          {t(modules.configured ? "admin_business_modules.desc_configured" : "admin_business_modules.desc_default")}
        </Typography.Text>
        {modules.configured && (
          <Space wrap size={4}>
            <Tag color="green">{t("admin_business_modules.stock_core")}</Tag>
            {(modules.effective ?? []).map((module) => <Tag color="blue" key={module}>{label(module)}</Tag>)}
          </Space>
        )}
        <Space wrap>
          <Button onClick={() => setDraft(modules.configured ? modules.selected : modules.inUse)}>
            {t(modules.configured ? "admin_business_modules.btn_change" : "admin_business_modules.btn_choose")}
          </Button>
          {modules.configured && <Link href="/admin/opening-stock"><Button>{t("admin_business_modules.btn_opening_stock")}</Button></Link>}
        </Space>
      </Space>

      <Modal
        open={draft !== null}
        title={t("admin_business_modules.title")}
        onCancel={() => setDraft(null)}
        footer={[
          modules.configured
            ? <Button key="all" disabled={saving} onClick={() => void submit(null)}>{t("admin_business_modules.btn_show_all")}</Button>
            : null,
          <Button key="cancel" disabled={saving} onClick={() => setDraft(null)}>{t("common.cancel")}</Button>,
          <Button key="save" type="primary" loading={saving} onClick={() => void submit(draft ?? [])}>{t("admin_business_modules.btn_save")}</Button>,
        ]}
      >
        <Space direction="vertical" size={12} style={{ width: "100%" }}>
          <Alert closable type="info" showIcon message={t("admin_business_modules.effect_note")} />
          <Checkbox checked disabled>
            <b>{t("admin_business_modules.stock_core")}</b>
            <div><Typography.Text type="secondary">{t("admin_business_modules.stock_core_desc")}</Typography.Text></div>
          </Checkbox>
          {BUSINESS_MODULES.map((module) => {
            const used = modules.inUse.includes(module);
            return (
              <Checkbox
                key={module}
                checked={used || (draft ?? []).includes(module)}
                disabled={used}
                onChange={(event) => setDraft((current) => event.target.checked
                  ? [...(current ?? []), module]
                  : (current ?? []).filter((item) => item !== module))}
              >
                <b>{label(module)}</b> {used && <Tag>{t("admin_business_modules.in_use")}</Tag>}
                <div><Typography.Text type="secondary">{t(`admin_business_modules.${module.toLowerCase()}_desc`)}</Typography.Text></div>
              </Checkbox>
            );
          })}
        </Space>
      </Modal>

      <Card size="small" style={{ marginTop: 16 }} title={t("admin_business_modules.access_title")}>
        <Space direction="vertical" size={8} style={{ width: "100%" }}>
          <Typography.Text type="secondary">
            {t(modules.accessEnforced
              ? "admin_business_modules.access_enforced_desc"
              : "admin_business_modules.access_legacy_desc")}
          </Typography.Text>
          <Typography.Text type="secondary">
            {t("admin_business_modules.deployment_status", {
              mode: t(`admin_business_modules.mode_${modules.deploymentMode.toLowerCase()}`),
              branch: t(`admin_business_modules.branch_${modules.branchPolicy.toLowerCase()}`),
              enforced: modules.branchPolicyEnforced ? t("admin_business_modules.enforced") : t("admin_business_modules.not_enforced"),
            })}
          </Typography.Text>
          {!modules.accessAvailable ? (
            <Alert closable showIcon type="warning" message={t("admin_business_modules.access_migration_required")} />
          ) : (
            <>
              {modules.accessEnforced && (
                <Space wrap size={4}>
                  <Tag color="green">{t("admin_business_modules.stock_core")}</Tag>
                  {modules.accessModules.map((module) => <Tag color="blue" key={module}>{label(module)}</Tag>)}
                </Space>
              )}
              <Button onClick={() => setAccessDraft(modules.accessEnforced ? modules.accessModules : modules.inUse)}>
                {t(modules.accessEnforced
                  ? "admin_business_modules.access_add"
                  : "admin_business_modules.access_enable")}
              </Button>
            </>
          )}
        </Space>
      </Card>

      <Modal
        open={accessDraft !== null}
        title={t(modules.accessEnforced
          ? "admin_business_modules.access_add_title"
          : "admin_business_modules.access_enable_title")}
        onCancel={() => setAccessDraft(null)}
        footer={[
          <Button key="cancel" disabled={accessSaving} onClick={() => setAccessDraft(null)}>{t("common.cancel")}</Button>,
          <Button key="save" type="primary" loading={accessSaving}
            onClick={() => void submitAccess(accessDraft ?? [])}>
            {t(modules.accessEnforced
              ? "admin_business_modules.access_add_confirm"
              : "admin_business_modules.access_enable_confirm")}
          </Button>,
        ]}
      >
        <Space direction="vertical" size={12} style={{ width: "100%" }}>
          <Alert closable showIcon type="warning" message={t("admin_business_modules.access_confirm_note")} />
          <Checkbox checked disabled>
            <b>{t("admin_business_modules.stock_core")}</b>
            <div><Typography.Text type="secondary">{t("admin_business_modules.stock_core_desc")}</Typography.Text></div>
          </Checkbox>
          {BUSINESS_MODULES.map((module) => {
            const used = modules.inUse.includes(module);
            const alreadyEnabled = modules.accessEnforced && modules.accessModules.includes(module);
            return (
              <Checkbox
                key={`access-${module}`}
                checked={used || alreadyEnabled || (accessDraft ?? []).includes(module)}
                disabled={used || alreadyEnabled}
                onChange={(event) => setAccessDraft((current) => event.target.checked
                  ? [...(current ?? []), module]
                  : (current ?? []).filter((item) => item !== module))}
              >
                <b>{label(module)}</b> {used && <Tag>{t("admin_business_modules.in_use")}</Tag>}
                <div><Typography.Text type="secondary">{t(`admin_business_modules.${module.toLowerCase()}_desc`)}</Typography.Text></div>
              </Checkbox>
            );
          })}
        </Space>
      </Modal>
    </Card>
  );
}
