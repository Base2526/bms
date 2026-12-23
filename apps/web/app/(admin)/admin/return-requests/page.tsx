"use client";

import Link from "next/link";
import { gql, useMutation, useQuery } from "@apollo/client";
import { Alert, Button, Input, Modal, Select, Space, Table, Tag, Typography, message } from "antd";
import { useState } from "react";
import { useI18n } from "@/lib/i18nContext";
import { operatorMessage } from "@/lib/operatorMessage";

const Q = gql`query($status: String, $limit: Int, $offset: Int) {
  bmsCustomerReturnRequests(status: $status, limit: $limit, offset: $offset)
}`;
const M_REVIEW = gql`mutation($id: ID!, $status: String!, $note: String!, $expectedVersion: Int!, $confirmed: Boolean!) {
  bmsReviewCustomerReturnRequest(id: $id, status: $status, note: $note, expectedVersion: $expectedVersion, confirmed: $confirmed)
}`;
const M_RECONCILE = gql`mutation($id: ID!, $confirmed: Boolean!) {
  bmsReconcileCustomerReturnRequest(id: $id, confirmed: $confirmed)
}`;
type RequestRow = { id: string; order_id: string; location_id: string; order_item_id: string;
  requested_qty: number; reason: string; status: string; version: number; created_at: string; staff_note: string | null; evidence_id: string | null };

export default function ReturnRequestsPage() {
  const { t } = useI18n();
  const [status, setStatus] = useState<string | null>(null);
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<RequestRow | null>(null);
  const [decision, setDecision] = useState("NEEDS_INFO");
  const [note, setNote] = useState("");
  const { data, loading, error, refetch } = useQuery(Q, { variables: { status, limit: 50, offset }, fetchPolicy: "network-only" });
  const [review, { loading: reviewing }] = useMutation(M_REVIEW);
  const [reconcile, { loading: reconciling }] = useMutation(M_RECONCILE);
  const rows: RequestRow[] = data?.bmsCustomerReturnRequests ?? [];
  const saveDecision = async () => {
    if (!selected || note.trim().length < 5) return;
    try {
      const result = (await review({ variables: { id: selected.id, status: decision, note: note.trim(),
        expectedVersion: selected.version, confirmed: true } })).data?.bmsReviewCustomerReturnRequest;
      if (result?.status !== decision) throw new Error(result?.status || t("admin_return_requests.save_failed"));
      message.success(t("admin_return_requests.saved"));
      setSelected(null); setNote(""); await refetch();
    } catch (error: any) { message.error(operatorMessage(error, t, "write")); void refetch(); }
  };
  const checkReturn = async (row: RequestRow) => {
    try {
      const result = (await reconcile({ variables: { id: row.id, confirmed: true } })).data?.bmsReconcileCustomerReturnRequest;
      if (result?.status !== "RETURN_RECORDED") throw new Error(result?.status === "RETURN_NOT_RECORDED"
        ? t("admin_return_requests.not_recorded") : result?.status || t("admin_return_requests.save_failed"));
      message.success(t("admin_return_requests.recorded")); await refetch();
    } catch (error: any) { message.error(operatorMessage(error, t, "write")); }
  };
  return <div>
    <Typography.Title level={2}>{t("admin_return_requests.title")}</Typography.Title>
    <Alert closable type="info" showIcon style={{ marginBottom: 16 }} message={t("admin_return_requests.explanation")} />
    <Space wrap style={{ marginBottom: 16 }}>
      <Select allowClear style={{ width: 220 }} placeholder={t("admin_return_requests.filter")}
        value={status} onChange={value => { setStatus(value ?? null); setOffset(0); }}
        options={["REQUESTED", "NEEDS_INFO", "APPROVED_FOR_PROCESSING", "REJECTED", "RETURN_RECORDED"].map(value => ({ value, label: t(`admin_return_requests.status_${value.toLowerCase()}`) }))} />
      <Button onClick={() => refetch()}>{t("admin_return_requests.refresh")}</Button>
    </Space>
    {error && <Alert closable type="error" showIcon message={operatorMessage(error, t)} />}
    <Table rowKey="id" loading={loading} dataSource={rows} pagination={false} scroll={{ x: 1000 }} columns={[
      { title: t("admin_return_requests.request"), key: "id", width: 120, render: (_: unknown, row: RequestRow) => row.id.slice(0, 8) },
      { title: t("admin_return_requests.order"), key: "order", width: 170, render: (_: unknown, row: RequestRow) => <Link href={`/admin/orders?orderId=${encodeURIComponent(row.order_id)}`}>{row.order_id.slice(0, 8)}</Link> },
      { title: t("admin_return_requests.item"), key: "item", width: 110, render: (_: unknown, row: RequestRow) => `${row.order_item_id} · ${row.requested_qty}` },
      { title: t("admin_return_requests.reason"), dataIndex: "reason", key: "reason", width: 260 },
      { title: t("admin_return_requests.status"), key: "status", width: 180, render: (_: unknown, row: RequestRow) => <Tag>{t(`admin_return_requests.status_${row.status.toLowerCase()}`)}</Tag> },
      { title: t("admin_return_requests.evidence"), key: "evidence", width: 100, render: (_: unknown, row: RequestRow) => row.evidence_id
        ? <a href={`/api/bms/return-requests/evidence/${row.evidence_id}`} target="_blank" rel="noreferrer">{t("admin_return_requests.view")}</a> : "—" },
      { title: t("admin_return_requests.action"), key: "actions", width: 240, render: (_: unknown, row: RequestRow) => <Space wrap>
        {["REQUESTED", "NEEDS_INFO", "APPROVED_FOR_PROCESSING"].includes(row.status) && <Button size="small" onClick={() => { setSelected(row); setNote(""); }}>{t("admin_return_requests.review")}</Button>}
        {row.status === "APPROVED_FOR_PROCESSING" && <Button size="small" loading={reconciling} onClick={() => checkReturn(row)}>{t("admin_return_requests.verify_return")}</Button>}
      </Space> },
    ]} />
    <Space style={{ marginTop: 16 }}><Button disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 50))}>{t("admin_return_requests.previous")}</Button>
      <Button disabled={rows.length < 50} onClick={() => setOffset(offset + 50)}>{t("admin_return_requests.next")}</Button></Space>
    <Modal title={t("admin_return_requests.review")} open={Boolean(selected)} onCancel={() => setSelected(null)}
      okText={t("admin_return_requests.confirm")} okButtonProps={{ disabled: note.trim().length < 5, loading: reviewing }} onOk={saveDecision}>
      <Space direction="vertical" style={{ width: "100%" }}>
        <Alert closable type="warning" showIcon message={t("admin_return_requests.review_warning")} />
        <Select value={decision} onChange={setDecision} style={{ width: "100%" }} options={[
          "NEEDS_INFO", "REJECTED", "APPROVED_FOR_PROCESSING",
        ].map(value => ({ value, label: t(`admin_return_requests.status_${value.toLowerCase()}`) }))} />
        <Input.TextArea value={note} onChange={event => setNote(event.target.value)} maxLength={500}
          placeholder={t("admin_return_requests.note_placeholder")} rows={3} />
      </Space>
    </Modal>
  </div>;
}
