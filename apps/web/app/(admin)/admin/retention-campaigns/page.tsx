"use client";

import { useState } from "react";
import { gql, useMutation, useQuery } from "@apollo/client";
import { Alert, Button, Card, Form, Input, InputNumber, Modal, Space, Table, Tag, Typography, message } from "antd";
import { useBmsPermissions } from "@/app/hooks/useBmsPermissions";
import { useI18n } from "@/lib/i18nContext";
import AdminPageHeader from "@/components/admin/AdminPageHeader";
import { RETENTION_MARKETING_CONSENT_POLICY } from "@/lib/bms/retentionConsentPolicy";

const Q = gql`query($max:Int!){bmsRetentionCampaignAudience(maxRecipients:$max){periodKey treatmentCount holdoutCount eligibleCount suppressedCount truncated decisions{caseId customerId segment eligible reason}} bmsRetentionCampaigns{id title messageBody periodKey status version recipientCount queuedCount sentCount suppressedCount uncertainCount}}`;
const Q_DETAIL = gql`query($id:ID!){bmsRetentionCampaignRecipients(campaignId:$id){id caseId customerId status suppressionReason providerMessageId attemptedAt sentAt} bmsRetentionCampaignOutcome(campaignId:$id){caveat cohorts{cohort cases conversions gross knownPosRefunds knownCompletedRefunds returnedOrders netAfterKnownPosRefunds netAfterKnownCompletedRefunds}}}`;
const CREATE = gql`mutation($title:String!,$messageBody:String!,$maxRecipients:Int!,$requestKey:ID!){bmsCreateRetentionCampaignDraft(title:$title,messageBody:$messageBody,maxRecipients:$maxRecipients,requestKey:$requestKey){status campaignId replayed}}`;
const APPROVE = gql`mutation($campaignId:ID!,$expectedVersion:Int!,$confirmed:Boolean!){bmsApproveRetentionCampaign(campaignId:$campaignId,expectedVersion:$expectedVersion,confirmed:$confirmed){status queued}}`;
const PAUSE = gql`mutation($campaignId:ID!,$confirmed:Boolean!){bmsPauseRetentionCampaign(campaignId:$campaignId,confirmed:$confirmed){status}}`;
const SEND = gql`mutation($recipientId:ID!,$confirmed:Boolean!){bmsDispatchRetentionCampaignRecipient(recipientId:$recipientId,confirmed:$confirmed){status providerAccepted delivered reason}}`;
const BATCH = gql`mutation($campaignId:ID!,$limit:Int!,$confirmed:Boolean!){bmsDispatchRetentionCampaignBatch(campaignId:$campaignId,limit:$limit,confirmed:$confirmed){status results{recipientId status}}}`;
const RECOVER = gql`mutation($confirmed:Boolean!){bmsReconcileUncertainRetentionSends(confirmed:$confirmed){status count}}`;
const CONSENT = gql`mutation($customerId:ID!,$conversationId:ID!,$evidenceMessageId:ID!,$consentVersion:String!,$confirmed:Boolean!){bmsRecordRetentionMarketingConsent(customerId:$customerId,conversationId:$conversationId,evidenceMessageId:$evidenceMessageId,consentVersion:$consentVersion,confirmed:$confirmed){status}}`;
const REVOKE = gql`mutation($customerId:ID!,$reason:String!,$confirmed:Boolean!){bmsRevokeRetentionMarketingConsent(customerId:$customerId,reason:$reason,confirmed:$confirmed){status}}`;

export default function RetentionCampaignsPage() {
  const { lang } = useI18n();
  const en = lang === "en";
  const { can, loading: permissionsLoading } = useBmsPermissions();
  const mayView = can("retention.view");
  const mayManage = can("retention.manage");
  const [max, setMax] = useState(30);
  const [selected, setSelected] = useState<string | null>(null);
  const [draftKey, setDraftKey] = useState(() => crypto.randomUUID());
  const [form] = Form.useForm();
  const [consentForm] = Form.useForm();
  const { data, loading, error, refetch } = useQuery(Q, { variables: { max }, skip: permissionsLoading || !mayView, fetchPolicy: "network-only" });
  const detail = useQuery(Q_DETAIL, { variables: { id: selected }, skip: !selected, fetchPolicy: "network-only" });
  const [create] = useMutation(CREATE);
  const [approve] = useMutation(APPROVE);
  const [pause] = useMutation(PAUSE);
  const [send] = useMutation(SEND);
  const [batch] = useMutation(BATCH);
  const [recover] = useMutation(RECOVER);
  const [consent] = useMutation(CONSENT);
  const [revoke] = useMutation(REVOKE);
  const refresh = async () => { await refetch(); if (selected) await detail.refetch(); };
  const report = (status: string) => message.info(status);
  const run = async (operation: () => Promise<any>, field: string) => {
    try { const result = await operation(); report(result.data?.[field]?.status ?? "UNKNOWN"); await refresh(); }
    catch (error: any) { message.error(error.message); }
  };
  if (!permissionsLoading && !mayView) return <Alert closable type="warning" showIcon message={en ? "No retention permission" : "ไม่มีสิทธิ์ดูแคมเปญ"} />;
  const audience = data?.bmsRetentionCampaignAudience;
  return <div style={{ padding: 24 }}>
    <AdminPageHeader title={en ? "Retention campaigns" : "แคมเปญลูกค้ากลับมาซื้อซ้ำ"} />
    <Alert closable showIcon type="info" style={{ marginBottom: 16 }} message={en ? "Staff review is required. A provider acceptance is not a delivery receipt. Sending is disabled until the server flag is enabled." : "พนักงานต้องตรวจและยืนยันก่อนส่ง การรับจากผู้ให้บริการไม่ใช่หลักฐานว่าลูกค้าได้รับ ค่าเริ่มต้นปิดการส่งจริง"} />
    {mayManage && <Button style={{ marginBottom: 16 }} onClick={() => Modal.confirm({ title: en ? "Mark stalled attempts as uncertain?" : "ทำเครื่องหมายรายการส่งที่ค้างว่าไม่แน่ชัด?", content: en ? "This never retries a provider call." : "การตรวจนี้จะไม่ส่งข้อความซ้ำ", onOk: () => run(() => recover({ variables: { confirmed: true } }), "bmsReconcileUncertainRetentionSends") })}>{en ? "Review stalled sends" : "ตรวจรายการส่งค้าง"}</Button>}
    {error && <Alert closable type="error" showIcon message={error.message} />}
    <Card title={en ? "Current audience" : "กลุ่มเป้าหมายรอบนี้"} loading={loading} style={{ marginBottom: 16 }}>
      <Space wrap><span>{en ? "Treatment" : "กลุ่มติดต่อ"}: {audience?.treatmentCount ?? "–"}</span><span>{en ? "Holdout" : "กลุ่มพักไว้"}: {audience?.holdoutCount ?? "–"}</span><span>{en ? "Eligible" : "ส่งได้"}: {audience?.eligibleCount ?? "–"}</span><span>{en ? "Suppressed" : "ถูกระงับ"}: {audience?.suppressedCount ?? "–"}</span></Space>
      {audience?.truncated && <Alert closable type="warning" showIcon message={en ? "Audience preview was truncated" : "ตัวอย่างกลุ่มเป้าหมายแสดงไม่ครบ"} />}
      <Table size="small" rowKey="caseId" pagination={{ pageSize: 10 }} dataSource={audience?.decisions ?? []} columns={[
        { title: en ? "Customer ID" : "รหัสลูกค้า", dataIndex: "customerId", ellipsis: true },
        { title: en ? "Segment" : "กลุ่ม", dataIndex: "segment" },
        { title: en ? "Decision" : "ผลตรวจ", render: (_: unknown, row: any) => row.eligible ? <Tag color="green">{en ? "Eligible" : "ส่งได้"}</Tag> : <Tag color="red">{row.reason}</Tag> },
      ]} />
    </Card>
    {mayManage && <Card title={en ? "Create draft for review" : "สร้างฉบับรอตรวจ"} style={{ marginBottom: 16 }}>
      <Form form={form} layout="vertical" initialValues={{ maxRecipients: max }} onFinish={values => run(async () => {
        const result = await create({ variables: { ...values, requestKey: draftKey } });
        if (result.data?.bmsCreateRetentionCampaignDraft?.status === "DRAFT") setDraftKey(crypto.randomUUID());
        return result;
      }, "bmsCreateRetentionCampaignDraft")}>
        <Form.Item name="title" label={en ? "Title" : "ชื่อแคมเปญ"} rules={[{ required: true }]}><Input maxLength={120} /></Form.Item>
        <Form.Item name="messageBody" label={en ? "Exact message body" : "ข้อความที่จะส่งจริง"} rules={[{ required: true }]}><Input.TextArea rows={4} maxLength={900} /></Form.Item>
        <Form.Item name="maxRecipients" label={en ? "Maximum recipients" : "ผู้รับสูงสุด"} rules={[{ required: true }]}><InputNumber min={1} max={100} onChange={value => setMax(value ?? 30)} /></Form.Item>
        <Typography.Paragraph type="secondary">{en ? "Only verified LINE identities with explicit marketing consent qualify. The opt-out link is appended at send time." : "ส่งได้เฉพาะ LINE ที่ยืนยันตัวตนและมีหลักฐานยินยอมการตลาด ระบบเติมลิงก์ยกเลิกก่อนส่ง"}</Typography.Paragraph>
        <Button htmlType="submit" type="primary">{en ? "Save draft" : "บันทึกฉบับรอตรวจ"}</Button>
      </Form>
    </Card>}
    <Card title={en ? "Campaign review" : "ตรวจแคมเปญ"} style={{ marginBottom: 16 }}>
      <Table rowKey="id" dataSource={data?.bmsRetentionCampaigns ?? []} columns={[
        { title: en ? "Campaign" : "แคมเปญ", dataIndex: "title" },
        { title: en ? "Status" : "สถานะ", dataIndex: "status" },
        { title: en ? "Queued / Accepted / Uncertain" : "รอส่ง / ผู้ให้บริการรับ / ไม่แน่ชัด", render: (_: unknown, row: any) => `${row.queuedCount} / ${row.sentCount} / ${row.uncertainCount}` },
        { title: en ? "Review" : "ตรวจ", render: (_: unknown, row: any) => <Space><Button onClick={() => setSelected(row.id)}>{en ? "Open" : "เปิด"}</Button>
          {mayManage && row.status === "DRAFT" && <Button onClick={() => Modal.confirm({ title: en ? "Approve exact message and audience?" : "ยืนยันข้อความและกลุ่มผู้รับนี้?", content: <><p>{row.messageBody}</p><p>{row.recipientCount} {en ? "candidates" : "รายที่ตรวจ"}</p></>, onOk: () => run(() => approve({ variables: { campaignId: row.id, expectedVersion: row.version, confirmed: true } }), "bmsApproveRetentionCampaign") })}>{en ? "Approve" : "อนุมัติ"}</Button>}
          {mayManage && row.status === "APPROVED" && <Button danger onClick={() => Modal.confirm({ title: en ? "Pause this campaign?" : "หยุดแคมเปญนี้?", onOk: () => run(() => pause({ variables: { campaignId: row.id, confirmed: true } }), "bmsPauseRetentionCampaign") })}>{en ? "Pause" : "หยุด"}</Button>}
          {mayManage && row.status === "APPROVED" && row.queuedCount > 0 && <Button onClick={() => Modal.confirm({ title: en ? "Send up to 10 reviewed recipients?" : "ส่งให้ผู้รับที่ตรวจแล้วสูงสุด 10 ราย?", content: <p>{row.messageBody}</p>, onOk: () => run(() => batch({ variables: { campaignId: row.id, limit: 10, confirmed: true } }), "bmsDispatchRetentionCampaignBatch") })}>{en ? "Confirm batch" : "ยืนยันส่งชุด"}</Button>}</Space> },
      ]} />
    </Card>
    {selected && <Card title={en ? "Recipient decisions and observed outcomes" : "สถานะผู้รับและผลที่สังเกตได้"} style={{ marginBottom: 16 }}>
      <Typography.Paragraph>{data?.bmsRetentionCampaigns?.find((row: any) => row.id === selected)?.messageBody}</Typography.Paragraph>
      <Table rowKey="id" dataSource={detail.data?.bmsRetentionCampaignRecipients ?? []} loading={detail.loading} columns={[
        { title: en ? "Customer ID" : "รหัสลูกค้า", dataIndex: "customerId", ellipsis: true },
        { title: en ? "Status" : "สถานะ", render: (_: unknown, row: any) => <>{row.status}{row.suppressionReason && ` (${row.suppressionReason})`}</> },
        { title: en ? "Provider reference" : "รหัสผู้ให้บริการ", dataIndex: "providerMessageId", ellipsis: true },
        { title: en ? "Action" : "ดำเนินการ", render: (_: unknown, row: any) => mayManage && row.status === "QUEUED" ? <Button onClick={() => Modal.confirm({ title: en ? "Send this exact message to one customer?" : "ส่งข้อความนี้ให้ลูกค้ารายนี้?", content: en ? "Eligibility is checked again before the provider call." : "ระบบจะตรวจสิทธิ์และการยินยอมอีกครั้งก่อนเรียกผู้ให้บริการ", onOk: () => run(() => send({ variables: { recipientId: row.id, confirmed: true } }), "bmsDispatchRetentionCampaignRecipient") })}>{en ? "Confirm send" : "ยืนยันส่ง"}</Button> : null },
      ]} />
      <Table rowKey="cohort" pagination={false} dataSource={detail.data?.bmsRetentionCampaignOutcome?.cohorts ?? []} columns={[
        { title: en ? "Cohort" : "กลุ่ม", dataIndex: "cohort" }, { title: en ? "Cases" : "เคส", dataIndex: "cases" },
        { title: en ? "Conversions" : "กลับมาซื้อ", dataIndex: "conversions" }, { title: en ? "Gross" : "ยอดขาย", dataIndex: "gross" },
        { title: en ? "Completed refunds" : "คืนเงินที่สำเร็จ", dataIndex: "knownCompletedRefunds" },
        { title: en ? "Net after completed refunds" : "สุทธิหลังคืนเงินสำเร็จ", dataIndex: "netAfterKnownCompletedRefunds" },
      ]} />
      <Typography.Paragraph type="secondary">{detail.data?.bmsRetentionCampaignOutcome?.caveat}</Typography.Paragraph>
    </Card>}
    {mayManage && <Card title={en ? "Consent evidence and opt-out" : "หลักฐานยินยอมและยกเลิก"}>
      <Typography.Paragraph>{en ? "Send this exact invitation in the linked LINE conversation. The customer must reply with the exact sentence below. The server verifies both messages and their order." : "ส่งคำเชิญนี้ตรงตัวในบทสนทนา LINE ที่ผูกกับลูกค้า ลูกค้าต้องตอบตรงตามประโยคด้านล่าง ระบบตรวจทั้งสองข้อความและลำดับก่อนบันทึก"}</Typography.Paragraph>
      <Typography.Paragraph copyable>{RETENTION_MARKETING_CONSENT_POLICY.prompts[en ? 1 : 0]}</Typography.Paragraph>
      <Typography.Paragraph type="secondary">{en ? "Required customer reply: " : "คำตอบที่ต้องได้รับจากลูกค้า: "}{RETENTION_MARKETING_CONSENT_POLICY.replies[en ? 1 : 0]}</Typography.Paragraph>
      <Form form={consentForm} layout="inline" onFinish={values => Modal.confirm({ title: en ? "Record verified marketing consent from this conversation?" : "บันทึกการยินยอมที่ตรวจจากบทสนทนานี้?", content: en ? "The server checks the exact invitation and customer reply." : "ระบบตรวจคำเชิญและคำตอบตรงตัวจากลูกค้า", onOk: () => run(() => consent({ variables: { ...values, confirmed: true } }), "bmsRecordRetentionMarketingConsent") })}>
        <Form.Item name="customerId" rules={[{ required: true }]}><Input placeholder={en ? "Customer ID" : "รหัสลูกค้า"} /></Form.Item>
        <Form.Item name="conversationId" rules={[{ required: true }]}><Input placeholder={en ? "LINE conversation ID" : "รหัสบทสนทนา LINE"} /></Form.Item>
        <Form.Item name="evidenceMessageId" rules={[{ required: true }, { pattern: /^[1-9]\d*$/ }]}><Input inputMode="numeric" placeholder={en ? "Inbound consent message ID" : "รหัสข้อความยินยอมจากลูกค้า"} /></Form.Item>
        <Form.Item name="consentVersion" initialValue={RETENTION_MARKETING_CONSENT_POLICY.version} hidden><Input /></Form.Item>
        <Button htmlType="submit">{en ? "Record consent" : "บันทึกการยินยอม"}</Button>
      </Form>
      <Form layout="inline" style={{ marginTop: 16 }} onFinish={values => Modal.confirm({ title: en ? "Stop marketing for this customer?" : "หยุดส่งการตลาดให้ลูกค้ารายนี้?", onOk: () => run(() => revoke({ variables: { ...values, confirmed: true } }), "bmsRevokeRetentionMarketingConsent") })}>
        <Form.Item name="customerId" rules={[{ required: true }]}><Input placeholder={en ? "Customer ID" : "รหัสลูกค้า"} /></Form.Item>
        <Form.Item name="reason" rules={[{ required: true }]}><Input placeholder={en ? "Reason" : "เหตุผล"} /></Form.Item>
        <Button htmlType="submit" danger>{en ? "Opt out" : "ยกเลิกการยินยอม"}</Button>
      </Form>
    </Card>}
  </div>;
}
