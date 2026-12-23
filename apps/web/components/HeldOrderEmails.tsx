"use client";

// Order status emails the queue gave up on (10.181). Nothing renders while there are none.
import { gql, useMutation, useQuery } from "@apollo/client";
import { Alert, Button, Popconfirm, Space, Tag, Typography, message } from "antd";
import { useI18n } from "@/lib/i18nContext";

const PAGE_SIZE = 20;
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
  id: string; orderId: string; statusKey: string; status: "FAILED" | "UNKNOWN";
  attempts: number; createdAt: string; canResend: boolean;
};

export default function HeldOrderEmails({ canResend }: { canResend: boolean }) {
  const { t, lang } = useI18n();
  const { data, error, refetch } = useQuery<{ bmsHeldOrderEmails: HeldEmail[] | null }>(Q_HELD, {
    variables: { limit: PAGE_SIZE }, fetchPolicy: "cache-and-network", pollInterval: 60_000,
  });
  const [resend, { loading }] = useMutation(M_RESEND);
  const emails = data?.bmsHeldOrderEmails ?? [];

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

  if (error && !data) {
    return <Alert type="warning" showIcon closable style={{ marginBottom: 16 }} message={t("admin_orders.held_email_load_error")} />;
  }
  if (!emails.length) return null;
  return (
    <Alert
      type="warning" showIcon closable style={{ marginBottom: 16 }}
      message={t(emails.length < PAGE_SIZE ? "admin_orders.held_email_title" : "admin_orders.held_email_title_more", { n: emails.length })}
      description={
        <Space direction="vertical" size={8} style={{ width: "100%", maxHeight: 260, overflowY: "auto" }}>
          {emails.map((email) => (
            <Space key={email.id} wrap size={8} data-held-email={email.id}>
              <Typography.Text strong>#{email.orderId.slice(0, 8).toUpperCase()}</Typography.Text>
              <span>{t(`admin_orders.held_email_key_${email.statusKey}`)}</span>
              <Tag color={email.status === "UNKNOWN" ? "gold" : "red"}>
                {t(email.status === "UNKNOWN" ? "admin_orders.held_email_unknown" : "admin_orders.held_email_failed")}
              </Tag>
              <Typography.Text type="secondary">
                {new Date(email.createdAt).toLocaleString(lang === "en" ? "en-GB" : "th-TH", { timeZone: "Asia/Bangkok" })}
              </Typography.Text>
              {!email.canResend && <Typography.Text type="secondary">{t("admin_orders.held_email_too_old")}</Typography.Text>}
              {email.canResend && canResend && (
                <Popconfirm
                  title={t(email.status === "UNKNOWN" ? "admin_orders.held_email_confirm_unknown" : "admin_orders.held_email_confirm_failed")}
                  okText={t("admin_orders.held_email_resend")} cancelText={t("common.cancel")}
                  onConfirm={() => send(email)}
                >
                  <Button size="small" disabled={loading}>{t("admin_orders.held_email_resend")}</Button>
                </Popconfirm>
              )}
            </Space>
          ))}
        </Space>
      }
    />
  );
}
