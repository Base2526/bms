"use client";

// Order status emails that need a person (10.181). Nothing renders while there are none.
import { useState } from "react";
import { gql, useMutation, useQuery } from "@apollo/client";
import { Alert, Button, Popconfirm, Space, Tag, Typography, message } from "antd";
import { useI18n } from "@/lib/i18nContext";

/** The page scrolls, not a box inside it: on a phone a second scroll area hides rows. */
const FIRST_ROWS = 5;
const MORE_ROWS = 20;
/** One below the server's limit, because one extra row is requested to know whether more exist. */
const MAX_ROWS = 99;
const Q_HELD = gql`
  query BmsHeldOrderEmails($limit: Int) {
    bmsHeldOrderEmails(limit: $limit) { id orderId statusKey status attempts createdAt canResend }
  }
`;
const M_RESEND = gql`
  mutation BmsResendOrderStatusEmail($orderId: ID!, $emailId: ID!, $expectedAttempts: Int!) {
    bmsResendOrderStatusEmail(orderId: $orderId, emailId: $emailId, expectedAttempts: $expectedAttempts, confirmed: true)
  }
`;
type HeldEmail = {
  id: string; orderId: string; statusKey: string; status: "FAILED" | "UNKNOWN" | "OVERDUE";
  attempts: number; createdAt: string; canResend: boolean;
};

/** A resend that fails again is news, so the attempt number is part of what was dismissed. */
const versionOf = (email: HeldEmail) => `${email.id}:${email.attempts}:${email.status}`;
const TEXT = {
  FAILED: { labelKey: "admin_orders.held_email_failed", confirmKey: "admin_orders.held_email_confirm_failed", color: "red" },
  UNKNOWN: { labelKey: "admin_orders.held_email_unknown", confirmKey: "admin_orders.held_email_confirm_unknown", color: "gold" },
  OVERDUE: { labelKey: "admin_orders.held_email_overdue", confirmKey: "admin_orders.held_email_confirm_failed", color: "red" },
} as const;

export default function HeldOrderEmails({ canResend }: { canResend: boolean }) {
  const { t, lang } = useI18n();
  const [rows, setRows] = useState(FIRST_ROWS);
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
  const { data, previousData, error, loading: reading, refetch } = useQuery<{ bmsHeldOrderEmails: HeldEmail[] | null }>(Q_HELD, {
    variables: { limit: rows + 1 }, fetchPolicy: "cache-and-network", pollInterval: 60_000,
  });
  const [resend, { loading }] = useMutation(M_RESEND);
  const found = (data ?? previousData)?.bmsHeldOrderEmails ?? [];
  const emails = found.slice(0, rows);
  const hasMore = found.length > rows;

  const send = async (email: HeldEmail) => {
    try {
      const result = await resend({ variables: { orderId: email.orderId, emailId: email.id, expectedAttempts: email.attempts } });
      if (result.data?.bmsResendOrderStatusEmail === "QUEUED") message.success(t("admin_orders.held_email_queued"));
      else message.warning(t("admin_orders.held_email_changed"));
    } catch {
      message.error(t("admin_orders.action_failed"));
    }
    await refetch().catch(() => undefined);
  };

  if (error && !data && !previousData) {
    return <Alert type="warning" showIcon closable style={{ marginBottom: 16 }} message={t("admin_orders.held_email_load_error")} />;
  }
  // Closing hides these messages, not the next one that fails.
  if (!emails.some((email) => !dismissed.has(versionOf(email)))) return null;
  return (
    <Alert
      type="warning" showIcon closable style={{ marginBottom: 16 }}
      onClose={() => setDismissed(new Set([...dismissed, ...emails.map(versionOf)]))}
      message={t(hasMore ? "admin_orders.held_email_title_more" : "admin_orders.held_email_title", { n: emails.length })}
      description={
        <Space direction="vertical" size={8} style={{ width: "100%" }}>
          {emails.map((email) => (
            <Space key={email.id} wrap size={8} data-held-email={email.id}>
              <Typography.Text strong>#{email.orderId.slice(0, 8).toUpperCase()}</Typography.Text>
              <span>{t(`admin_orders.held_email_key_${email.statusKey}`)}</span>
              <Tag color={TEXT[email.status].color}>
                {t(TEXT[email.status].labelKey)}
              </Tag>
              <Typography.Text type="secondary">
                {new Date(email.createdAt).toLocaleString(lang === "en" ? "en-GB" : "th-TH", { timeZone: "Asia/Bangkok" })}
              </Typography.Text>
              {!email.canResend && <Typography.Text type="secondary">{t("admin_orders.held_email_too_old")}</Typography.Text>}
              {email.canResend && canResend && (
                <Popconfirm
                  title={t(TEXT[email.status].confirmKey)}
                  okText={t("admin_orders.held_email_resend")} cancelText={t("common.cancel")}
                  onConfirm={() => send(email)}
                >
                  <Button size="small" disabled={loading}>{t("admin_orders.held_email_resend")}</Button>
                </Popconfirm>
              )}
            </Space>
          ))}
          {hasMore && (rows < MAX_ROWS
            ? <Button size="small" loading={reading} onClick={() => setRows(Math.min(MAX_ROWS, rows + MORE_ROWS))}>{t("admin_orders.held_email_show_more")}</Button>
            : <Typography.Text type="secondary">{t("admin_orders.held_email_limit", { n: MAX_ROWS })}</Typography.Text>)}
        </Space>
      }
    />
  );
}
