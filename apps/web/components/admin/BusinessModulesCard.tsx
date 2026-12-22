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
    bmsSetBusinessModules(modules: $modules) { configured selected inUse effective }
  }
`;

/**
 * Opt-in chooser for a shop that starts with stock and adds the rest later. It changes which
 * menus and setup steps are shown, nothing else, and the wording says so.
 */
export default function BusinessModulesCard() {
  const { t } = useI18n();
  const modules = useBusinessModules();
  const [draft, setDraft] = useState<BusinessModule[] | null>(null);
  const [save, { loading: saving }] = useMutation(M_SET_MODULES, {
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
    </Card>
  );
}
