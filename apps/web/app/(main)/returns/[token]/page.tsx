"use client";

import { useParams } from "next/navigation";
import { Alert, Button, Card, Form, Input, InputNumber, Select, Space, Typography, Upload, message } from "antd";
import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "@/lib/i18nContext";

type View = {
  order: { id: string; status: string };
  lines: Array<{ id: string; sku: string; name: string; size: string; soldQty: number; requestableQty: number }>;
  requests: Array<{ id: string; order_item_id: string; requested_qty: number; status: string; evidenceUrl: string | null; created_at: string;
    events: Array<{ status: string; note: string | null; at: string }> }>;
};

/** What the customer can do about each refusal. Anything else gets the general "try again" text. */
const REFUSALS: Record<string, string> = {
  ALREADY_REQUESTED: "customer_returns.already_requested", OVER_REQUEST: "customer_returns.over_request",
  IDEMPOTENCY_CONFLICT: "customer_returns.changed", LINE_NOT_FOUND: "customer_returns.changed",
  NOT_ELIGIBLE: "customer_returns.not_eligible", INVALID_INPUT: "customer_returns.check_input",
  INVALID_IMAGE: "customer_returns.invalid_image", INVALID_TOKEN: "customer_returns.link_invalid",
  RATE_LIMITED: "customer_returns.rate_limited",
};
const ORDER_STATUSES = ["SHIPPED", "COMPLETED", "RETURNED"];

export default function CustomerReturnPage() {
  const { t } = useI18n();
  const params = useParams<{ token: string }>();
  const token = params?.token ?? "";
  const [view, setView] = useState<View | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [image, setImage] = useState<string | null>(null);
  const pendingSubmission = useRef<{ payload: string; key: string } | null>(null);
  const [form] = Form.useForm();
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch(`/api/bms/return-requests?t=${encodeURIComponent(token)}`, { cache: "no-store" });
      if (!response.ok) {
        // Only 404 means the link is dead; a busy or failing server must not tell the customer that.
        setError(t(response.status === 404 ? "customer_returns.link_invalid"
          : response.status === 429 ? "customer_returns.rate_limited" : "customer_returns.load_failed"));
        return;
      }
      setView(await response.json());
      setError(null);
    } catch { setError(t("customer_returns.load_failed")); }
    finally { setLoading(false); }
  }, [token, t]);
  useEffect(() => { if (token) void load(); }, [load, token]);

  const submit = async (values: { orderItemId: string; qty: number; reason: string }) => {
    setSubmitting(true);
    const payload = JSON.stringify({ ...values, imageDataUrl: image });
    const key = pendingSubmission.current?.payload === payload
      ? pendingSubmission.current.key : crypto.randomUUID();
    pendingSubmission.current = { payload, key };
    try {
      const response = await fetch("/api/bms/return-requests", {
        method: "POST", headers: { "content-type": "application/json" }, cache: "no-store",
        body: JSON.stringify({ token, ...values, imageDataUrl: image, idempotencyKey: key }),
      });
      const result = await response.json();
      if (result.status !== "REQUESTED") {
        if (["ALREADY_REQUESTED", "OVER_REQUEST", "IDEMPOTENCY_CONFLICT", "LINE_NOT_FOUND"].includes(result.status)) await load();
        setError(t(REFUSALS[result.status] ?? "customer_returns.submit_failed"));
        return;
      }
      message.success(t("customer_returns.submitted"));
      pendingSubmission.current = null;
      form.resetFields();
      setImage(null);
      await load();
    } catch { setError(t("customer_returns.submit_failed")); }
    finally { setSubmitting(false); }
  };

  const available = view?.lines.filter(line => line.requestableQty > 0) ?? [];
  return <main style={{ maxWidth: 760, margin: "24px auto", padding: 16 }}>
    <Typography.Title level={2}>{t("customer_returns.title")}</Typography.Title>
    <Typography.Paragraph>{t("customer_returns.explanation")}</Typography.Paragraph>
    {error && <Alert type="error" showIcon message={error} style={{ marginBottom: 16 }} />}
    {loading && <Card loading />}
    {view && <Space direction="vertical" style={{ width: "100%" }} size={16}>
      <Card title={`${t("customer_returns.order")}: ${view.order.id.slice(0, 8)}`}>
        {ORDER_STATUSES.includes(view.order.status) && <Typography.Text type="secondary">
          {t("customer_returns.order_status")}: {t(`customer_returns.order_${view.order.status.toLowerCase()}`)}</Typography.Text>}
      </Card>
      {available.length > 0 && <Card title={t("customer_returns.new_request")}>
        <Form form={form} layout="vertical" onFinish={submit}>
          <Form.Item name="orderItemId" label={t("customer_returns.item")} rules={[{ required: true }]}>
            <Select options={available.map(line => ({ value: line.id, label: `${line.name} · ${line.size} (${t("customer_returns.max")}: ${line.requestableQty})` }))} />
          </Form.Item>
          <Form.Item shouldUpdate={(previous, current) => previous.orderItemId !== current.orderItemId} noStyle>
            {({ getFieldValue }) => {
              const line = available.find(item => item.id === getFieldValue("orderItemId"));
              return <Form.Item name="qty" label={t("customer_returns.qty")} rules={[{ required: true }]}>
                <InputNumber min={1} max={line?.requestableQty ?? 1} precision={0} style={{ width: "100%" }} />
              </Form.Item>;
            }}
          </Form.Item>
          <Form.Item name="reason" label={t("customer_returns.reason")} rules={[{ required: true, max: 1000, message: t("customer_returns.reason_rule") },
            { validator: (_, value) => !value || String(value).trim().length >= 5 ? Promise.resolve() : Promise.reject(new Error(t("customer_returns.reason_rule"))) }]}>
            <Input.TextArea rows={3} maxLength={1000} />
          </Form.Item>
          <Upload accept="image/jpeg,image/png,image/webp" maxCount={1} showUploadList={Boolean(image)}
            beforeUpload={async file => {
              if (file.size > 2_097_152) { setError(t("customer_returns.image_too_large")); return false; }
              const dataUrl = await new Promise<string>((resolve, reject) => {
                const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsDataURL(file);
              });
              setImage(dataUrl); setError(null); return false;
            }} onRemove={() => { setImage(null); return true; }}>
            <Button>{t("customer_returns.add_image")}</Button>
          </Upload>
          <div style={{ marginTop: 16 }}><Button type="primary" htmlType="submit" loading={submitting}>{t("customer_returns.submit")}</Button></div>
        </Form>
      </Card>}
      <Card title={t("customer_returns.history")}>
        {view.requests.length === 0 ? <Typography.Text type="secondary">{t("customer_returns.no_requests")}</Typography.Text>
          : <Space direction="vertical" style={{ width: "100%" }}>{view.requests.map(request => <div key={request.id}>
            <Typography.Text strong>{request.id.slice(0, 8)}</Typography.Text>{" · "}
            {t(`customer_returns.status_${request.status.toLowerCase()}`)}{" · "}
            {new Date(request.created_at).toLocaleString()}
            {request.evidenceUrl && <div><a href={`${request.evidenceUrl}?t=${encodeURIComponent(token)}`} target="_blank" rel="noreferrer">{t("customer_returns.view_image")}</a></div>}
            {request.events.map((event, index) => <div key={`${request.id}-${index}`}>
              <Typography.Text type="secondary">{new Date(event.at).toLocaleString()} · {t(`customer_returns.status_${event.status.toLowerCase()}`)}{event.note ? ` · ${event.note}` : ""}</Typography.Text>
            </div>)}
          </div>)}</Space>}
      </Card>
      <Button onClick={load}>{t("customer_returns.refresh")}</Button>
    </Space>}
  </main>;
}
