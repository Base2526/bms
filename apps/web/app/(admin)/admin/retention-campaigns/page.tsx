"use client";

import { useState } from "react";
import { gql, useMutation, useQuery } from "@apollo/client";
import { Alert, Button, Card, Checkbox, Descriptions, Form, Input, InputNumber, Modal, Select, Space, Table, Tag, Typography, message } from "antd";
import { useBmsPermissions } from "@/app/hooks/useBmsPermissions";
import { useI18n } from "@/lib/i18nContext";
import AdminPageHeader from "@/components/admin/AdminPageHeader";
import { RETENTION_MARKETING_CONSENT_POLICY } from "@/lib/bms/retentionConsentPolicy";
import { campaignLabel } from "@/lib/bms/retentionCampaignLabels";

const Q = gql`query($max:Int!,$segments:[String!],$tierIds:[ID!],$filter:JSON){bmsRetentionCampaignAudience(maxRecipients:$max,targetSegments:$segments,targetMembershipTierIds:$tierIds,audienceFilter:$filter){audienceFilter periodKey segments selectedSegments invalidTargetSegments selectedMembershipTierIds invalidTargetMembershipTierIds treatmentCount holdoutCount eligibleCount suppressedCount truncated decisions{caseId customerId segment eligible reason}} bmsRetentionCampaigns{id title messageBody periodKey status version maxRecipients plannedBudgetMinor scheduledStartAt scheduledEndAt targetSegments targetMembershipTierIds linkedCouponId linkedPromotionIds plannedChannels audienceFilter issueLinkedCoupon recipientCount queuedCount sentCount suppressedCount uncertainCount}}`;
const Q_COUPONS = gql`query RetentionCampaignCoupons { bmsCoupons { id code active startsAt expiresAt } }`;
const Q_PROMOTIONS = gql`query RetentionCampaignPromotions { bmsProductPromotions { id productSku productName locationName kind active startsAt endsAt } }`;
const Q_TIERS = gql`query RetentionCampaignTiers { bmsMembershipTiers(activeOnly:true) { id code name } }`;
const Q_DETAIL = gql`query($id:ID!){bmsRetentionCampaignRecipients(campaignId:$id){id caseId customerId status suppressionReason providerMessageId attemptedAt sentAt couponIssueStatus} bmsRetentionCampaignAttribution(campaignId:$id) bmsRetentionCampaignOutcome(campaignId:$id){caveat cohorts{cohort cases conversions gross knownPosRefunds knownCompletedRefunds returnedOrders netAfterKnownPosRefunds netAfterKnownCompletedRefunds}}}`;
const CREATE = gql`mutation($title:String!,$messageBody:String!,$maxRecipients:Int!,$requestKey:ID!,$plannedBudget:String,$scheduledStartAt:String,$scheduledEndAt:String,$targetSegments:[String!],$targetMembershipTierIds:[ID!],$linkedCouponId:ID,$linkedPromotionIds:[ID!],$plannedChannels:[String!],$audienceFilter:JSON,$issueLinkedCoupon:Boolean){bmsCreateRetentionCampaignDraft(title:$title,messageBody:$messageBody,maxRecipients:$maxRecipients,requestKey:$requestKey,plannedBudget:$plannedBudget,scheduledStartAt:$scheduledStartAt,scheduledEndAt:$scheduledEndAt,targetSegments:$targetSegments,targetMembershipTierIds:$targetMembershipTierIds,linkedCouponId:$linkedCouponId,linkedPromotionIds:$linkedPromotionIds,plannedChannels:$plannedChannels,audienceFilter:$audienceFilter,issueLinkedCoupon:$issueLinkedCoupon){status campaignId replayed}}`;
const APPROVE = gql`mutation($campaignId:ID!,$expectedVersion:Int!,$confirmed:Boolean!){bmsApproveRetentionCampaign(campaignId:$campaignId,expectedVersion:$expectedVersion,confirmed:$confirmed){status queued}}`;
const CANCEL = gql`mutation($campaignId:ID!,$confirmed:Boolean!){bmsCancelRetentionCampaignDraft(campaignId:$campaignId,confirmed:$confirmed){status}}`;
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
  const mayViewCoupons = can("coupon.view");
  const mayViewPromotions = can("product.view");
  const mayViewTiers = can("member.view");
  const [max, setMax] = useState(30);
  const [targetSegments, setTargetSegments] = useState<string[]>([]);
  const [targetMembershipTierIds, setTargetMembershipTierIds] = useState<string[]>([]);
  // Purchase-history filter (10.175). Only applied to the preview when "Apply filter" is pressed.
  const [audienceFilter, setAudienceFilter] = useState<Record<string, unknown> | null>(null);
  const typedFilter = (v: any): Record<string, unknown> | null => {
    const money = (x: unknown) => x == null || x === "" ? null : Number(x).toFixed(2);
    const next = { minFrequency: v.filterMinFrequency ?? null, maxFrequency: v.filterMaxFrequency ?? null, minSpend: money(v.filterMinSpend),
      maxSpend: money(v.filterMaxSpend), minRecencyDays: v.filterMinRecencyDays ?? null, maxRecencyDays: v.filterMaxRecencyDays ?? null,
      purchasedSkus: v.filterSkus ?? [], purchasedWithinDays: v.filterSkus?.length ? v.filterWithinDays ?? null : null };
    return Object.values(next).some(x => Array.isArray(x) ? x.length : x != null) ? next : null;
  };
  const [selected, setSelected] = useState<string | null>(null);
  const [draftKey, setDraftKey] = useState(() => crypto.randomUUID());
  const [form] = Form.useForm();
  const [consentForm] = Form.useForm();
  const { data, loading, error, refetch } = useQuery(Q, { variables: { max, segments: targetSegments.length ? targetSegments : null,
    tierIds: targetMembershipTierIds.length ? targetMembershipTierIds : null, filter: audienceFilter }, skip: permissionsLoading || !mayView, fetchPolicy: "network-only" });
  const browserTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const coupons = useQuery(Q_COUPONS, { skip: permissionsLoading || !mayView || !mayViewCoupons, fetchPolicy: "network-only" });
  const promotions = useQuery(Q_PROMOTIONS, { skip: permissionsLoading || !mayView || !mayViewPromotions, fetchPolicy: "network-only" });
  const tiers = useQuery(Q_TIERS, { skip: permissionsLoading || !mayView || !mayViewTiers, fetchPolicy: "network-only" });
  const detail = useQuery(Q_DETAIL, { variables: { id: selected }, skip: !selected, fetchPolicy: "network-only" });
  const [create] = useMutation(CREATE);
  const [approve] = useMutation(APPROVE);
  const [pause] = useMutation(PAUSE);
  const [cancel] = useMutation(CANCEL);
  const [send] = useMutation(SEND);
  const [batch] = useMutation(BATCH);
  const [recover] = useMutation(RECOVER);
  const [consent] = useMutation(CONSENT);
  const [revoke] = useMutation(REVOKE);
  const refresh = async () => { await refetch(); if (selected) await detail.refetch(); };
  const report = (status: string) => message.info(campaignLabel(status, lang));
  const run = async (operation: () => Promise<any>, field: string) => {
    try { const result = await operation(); report(result.data?.[field]?.status ?? "UNKNOWN"); await refresh(); }
    catch (error: any) { message.error(error.message); }
  };
  if (!permissionsLoading && !mayView) return <Alert closable type="warning" showIcon message={en ? "No retention permission" : "ไม่มีสิทธิ์ดูแคมเปญ"} />;
  const audience = data?.bmsRetentionCampaignAudience;
  return <div style={{ padding: 24 }}>
    <AdminPageHeader title={en ? "Retention campaigns" : "แคมเปญลูกค้ากลับมาซื้อซ้ำ"} />
    <Alert closable showIcon type="info" style={{ marginBottom: 16 }} message={en ? "Staff review is required. A provider acceptance is not a delivery receipt. Real sending stays off until the server flag is on AND this shop is on the pilot allowlist after its provider test." : "พนักงานต้องตรวจและยืนยันก่อนส่ง การรับจากผู้ให้บริการไม่ใช่หลักฐานว่าลูกค้าได้รับ การส่งจริงปิดอยู่จนกว่าจะเปิด flag ของเซิร์ฟเวอร์และร้านนี้อยู่ในรายชื่อ pilot หลังทดสอบผู้ให้บริการแล้ว"} />
    {mayManage && <Button style={{ marginBottom: 16 }} onClick={() => Modal.confirm({ title: en ? "Mark stalled attempts as uncertain?" : "ทำเครื่องหมายรายการส่งที่ค้างว่าไม่แน่ชัด?", content: en ? "This never retries a provider call." : "การตรวจนี้จะไม่ส่งข้อความซ้ำ", onOk: () => run(() => recover({ variables: { confirmed: true } }), "bmsReconcileUncertainRetentionSends") })}>{en ? "Review stalled sends" : "ตรวจรายการส่งค้าง"}</Button>}
    {error && <Alert closable type="error" showIcon message={error.message} />}
    <Card title={en ? "Current audience" : "กลุ่มเป้าหมายรอบนี้"} loading={loading} style={{ marginBottom: 16 }}>
      <Space wrap><span>{en ? "Treatment" : "กลุ่มติดต่อ"}: {audience?.treatmentCount ?? "–"}</span><span>{en ? "Holdout" : "กลุ่มพักไว้"}: {audience?.holdoutCount ?? "–"}</span><span>{en ? "Eligible" : "ส่งได้"}: {audience?.eligibleCount ?? "–"}</span><span>{en ? "Suppressed" : "ถูกระงับ"}: {audience?.suppressedCount ?? "–"}</span></Space>
      {audience?.truncated && <Alert closable type="warning" showIcon message={en ? "Audience preview was truncated" : "ตัวอย่างกลุ่มเป้าหมายแสดงไม่ครบ"} />}
      <Table size="small" scroll={{ x: "max-content" }} rowKey="caseId" pagination={{ pageSize: 10 }} dataSource={audience?.decisions ?? []} columns={[
        { title: en ? "Customer ID" : "รหัสลูกค้า", dataIndex: "customerId", ellipsis: true },
        { title: en ? "RFM segment" : "กลุ่ม RFM", dataIndex: "segment" },
        { title: en ? "Decision" : "ผลตรวจ", render: (_: unknown, row: any) => row.eligible ? <Tag color="green">{en ? "Eligible" : "ส่งได้"}</Tag> : <Tag color="red" style={{ whiteSpace: "normal" }}>{campaignLabel(row.reason, lang)}</Tag> },
      ]} />
    </Card>
    {mayManage && <Card title={en ? "Create draft for review" : "สร้างฉบับรอตรวจ"} style={{ marginBottom: 16 }}>
      <Form form={form} layout="vertical" initialValues={{ maxRecipients: max, targetSegments: [] }} onFinish={values => {
        // A filter that was typed but never applied must not be dropped: that would message customers the
        // owner meant to exclude. Refresh the preview and make them review it before saving.
        const typed = typedFilter(values);
        if (JSON.stringify(typed) !== JSON.stringify(audienceFilter)) {
          setAudienceFilter(typed);
          message.warning(en ? "The purchase filter had not been applied. The audience above is now updated; review it, then save again."
            : "ตัวกรองประวัติซื้อยังไม่ได้ใช้ ระบบอัปเดตกลุ่มเป้าหมายด้านบนแล้ว ตรวจก่อนแล้วกดบันทึกอีกครั้ง", 8);
          return;
        }
        return run(async () => {
        const toUtc = (value: string | undefined) => value ? new Date(value).toISOString() : null;
        const { filterMinFrequency: _a, filterMaxFrequency: _b, filterMinSpend: _c, filterMaxSpend: _d, filterMinRecencyDays: _e,
          filterMaxRecencyDays: _f, filterSkus: _g, filterWithinDays: _h, ...rest } = values;
        const result = await create({ variables: { ...rest, requestKey: draftKey, audienceFilter,
          issueLinkedCoupon: values.issueLinkedCoupon === true && !!values.linkedCouponId,
          targetSegments: values.targetSegments?.length ? values.targetSegments : audience?.segments ?? [],
          targetMembershipTierIds: values.targetMembershipTierIds?.length ? values.targetMembershipTierIds : null,
          linkedPromotionIds: values.linkedPromotionIds ?? [],
          scheduledStartAt: toUtc(values.scheduledStartAt), scheduledEndAt: toUtc(values.scheduledEndAt) } });
        const status = result.data?.bmsCreateRetentionCampaignDraft?.status;
        // These answers use the key up. Keeping it would refuse every later save until the page is reloaded.
        if (["DRAFT", "IDEMPOTENCY_CONFLICT", "CANCELLED"].includes(status)) setDraftKey(crypto.randomUUID());
        return result;
        }, "bmsCreateRetentionCampaignDraft");
      }}>
        <Form.Item name="title" label={en ? "Title" : "ชื่อแคมเปญ"} rules={[{ required: true }]}><Input maxLength={120} /></Form.Item>
        <Form.Item name="messageBody" label={en ? "Exact message body" : "ข้อความที่จะส่งจริง"} rules={[{ required: true }]}><Input.TextArea rows={4} maxLength={900} /></Form.Item>
        <Form.Item name="maxRecipients" label={en ? "Maximum recipients" : "ผู้รับสูงสุด"} rules={[{ required: true }]}><InputNumber min={1} max={100} onChange={value => setMax(value ?? 30)} /></Form.Item>
        <Form.Item name="targetSegments" label={en ? "Target RFM segments" : "เลือกกลุ่ม RFM เป้าหมาย"}>
          <Select mode="multiple" allowClear options={(audience?.segments ?? []).map((segment: string) => ({ value: segment, label: segment }))}
            onChange={(value: string[]) => setTargetSegments(value)} placeholder={en ? "All current segments when blank" : "เว้นว่างเพื่อเลือกทุกกลุ่มที่มีอยู่"} />
        </Form.Item>
        {mayViewTiers && <Form.Item name="targetMembershipTierIds" label={en ? "Optional loyalty tiers" : "กรองชั้นสมาชิก (ไม่บังคับ)"}>
          <Select mode="multiple" allowClear loading={tiers.loading} options={(tiers.data?.bmsMembershipTiers ?? []).map((tier: any) => ({ value: tier.id, label: `${tier.name} (${tier.code})` }))}
            onChange={(value: string[]) => setTargetMembershipTierIds(value)} placeholder={en ? "Blank includes all customers" : "เว้นว่างเพื่อรวมลูกค้าทุกคน"} />
        </Form.Item>}
        {mayViewCoupons && <Form.Item name="linkedCouponId" label={en ? "Existing coupon reference (optional)" : "อ้างอิงคูปองเดิม (ไม่บังคับ)"}>
          <Select allowClear loading={coupons.loading} options={(coupons.data?.bmsCoupons ?? []).map((coupon: any) => ({ value: coupon.id,
            label: `${coupon.code}${coupon.active ? "" : en ? " (inactive)" : " (ปิดใช้งาน)"}`, disabled: !coupon.active }))} />
        </Form.Item>}
        <Card size="small" type="inner" title={en ? "Purchase-history filter (optional)" : "กรองตามประวัติซื้อ (ไม่บังคับ)"} style={{ marginBottom: 12 }}>
          <Space wrap align="start">
            <Form.Item name="filterMinFrequency" label={en ? "Orders ≥" : "จำนวนครั้งซื้อ ≥"}><InputNumber min={1} /></Form.Item>
            <Form.Item name="filterMaxFrequency" label={en ? "Orders ≤" : "จำนวนครั้งซื้อ ≤"}><InputNumber min={1} /></Form.Item>
            <Form.Item name="filterMinSpend" label={en ? "Total spend ≥" : "ยอดซื้อรวม ≥"}><InputNumber min={0} precision={2} /></Form.Item>
            <Form.Item name="filterMaxSpend" label={en ? "Total spend ≤" : "ยอดซื้อรวม ≤"}><InputNumber min={0} precision={2} /></Form.Item>
            <Form.Item name="filterMinRecencyDays" label={en ? "Days since last order ≥" : "ห่างจากครั้งล่าสุด ≥ (วัน)"}><InputNumber min={0} /></Form.Item>
            <Form.Item name="filterMaxRecencyDays" label={en ? "Days since last order ≤" : "ห่างจากครั้งล่าสุด ≤ (วัน)"}><InputNumber min={0} /></Form.Item>
            <Form.Item name="filterSkus" label={en ? "Bought any of these SKUs" : "เคยซื้อ SKU เหล่านี้"}><Select mode="tags" style={{ minWidth: 220 }} tokenSeparators={[","]} /></Form.Item>
            <Form.Item name="filterWithinDays" label={en ? "…within days" : "…ภายใน (วัน)"}><InputNumber min={1} max={730} /></Form.Item>
          </Space>
          <Button onClick={() => setAudienceFilter(typedFilter(form.getFieldsValue()))}>{en ? "Apply filter to preview" : "ใช้ตัวกรองกับกลุ่มเป้าหมาย"}</Button>
          <Typography.Paragraph type="secondary" style={{ marginTop: 8, marginBottom: 0 }}>{en ? "Figures come from the latest retention refresh. A filter only narrows the audience; consent and opt-out still apply." : "ตัวเลขมาจากการคำนวณ retention ล่าสุด ตัวกรองทำได้แค่จำกัดกลุ่ม ยังต้องมีการยินยอมและไม่ได้ยกเลิกรับข้อความ"}</Typography.Paragraph>
        </Card>
        {mayViewCoupons && <Form.Item name="issueLinkedCoupon" valuePropName="checked"><Checkbox>{en ? "Put the linked coupon in each recipient's wallet after LINE accepts the message (skipped if they ever held it)" : "แจกคูปองที่อ้างอิงเข้ากระเป๋าคูปองของผู้รับ หลัง LINE รับข้อความ (ข้ามคนที่เคยมีคูปองนี้แล้ว)"}</Checkbox></Form.Item>}
        {mayViewPromotions && <Form.Item name="linkedPromotionIds" label={en ? "Existing product promotions to reference" : "อ้างอิงโปรโมชันสินค้าที่มีอยู่"}>
          <Select mode="multiple" allowClear loading={promotions.loading} options={(promotions.data?.bmsProductPromotions ?? []).map((promotion: any) => ({ value: promotion.id,
            label: `${promotion.productSku} · ${promotion.productName ?? promotion.kind}${promotion.locationName ? ` · ${promotion.locationName}` : ""}` }))} />
        </Form.Item>}
        <Form.Item name="plannedBudget" label={en ? "Planned budget (shop currency)" : "งบประมาณที่วางแผน (สกุลเงินร้าน)"}><Input inputMode="decimal" placeholder="0.00" /></Form.Item>
        <Space wrap>
          <Form.Item name="scheduledStartAt" label={en ? "Planned start (browser time)" : "เวลาเริ่มตามแผน (เวลาอุปกรณ์นี้)"}><Input type="datetime-local" /></Form.Item>
          <Form.Item name="scheduledEndAt" label={en ? "Planned end (browser time)" : "เวลาสิ้นสุดตามแผน (เวลาอุปกรณ์นี้)"}><Input type="datetime-local" /></Form.Item>
        </Space>
        <Typography.Paragraph type="secondary">{en ? `Schedule times are converted from this browser's ${browserTimeZone} timezone to exact instants.` : `ระบบแปลงเวลาตารางจากเขตเวลาอุปกรณ์นี้ (${browserTimeZone}) เป็นเวลา UTC ที่แน่นอน`}</Typography.Paragraph>
        <Form.Item name="plannedChannels" label={en ? "Planned channels" : "ช่องทางตามแผน"} initialValue={["LINE"]}>
          <Select mode="multiple" options={[{ value: "LINE", label: "LINE" }, { value: "IN_STORE", label: en ? "In-store" : "หน้าร้าน" }, { value: "PUBLIC_STOREFRONT", label: en ? "Public storefront" : "หน้าร้านออนไลน์" }]} />
        </Form.Item>
        <Alert closable type="info" showIcon style={{ marginBottom: 12 }} message={en ? "Budget, dates, channels and linked product promotions are planning references only. A linked coupon is assigned to wallets only when the box above is ticked; coupons and promotions are never created or changed here. Existing delivery can send only when LINE is a planned channel, after explicit consent, approval and confirmation; no other channel is called." : "งบ วันเวลา ช่องทาง คูปอง และโปรโมชันที่อ้างอิงเป็นข้อมูลแผนเท่านั้น ระบบแจกคูปองเข้ากระเป๋าเฉพาะเมื่อติ๊กช่องด้านบน และไม่สร้างหรือแก้คูปอง/โปรโมชัน ส่งผ่าน LINE ได้เมื่อเลือก LINE เป็นช่องทางตามแผนและมี consent การอนุมัติ และการยืนยันเท่านั้น ไม่มีการเรียกช่องทางอื่น"} />
        <Typography.Paragraph type="secondary">{en ? "Only verified LINE identities with explicit marketing consent qualify. The opt-out link is appended at send time." : "ส่งได้เฉพาะ LINE ที่ยืนยันตัวตนและมีหลักฐานยินยอมการตลาด ระบบเติมลิงก์ยกเลิกก่อนส่ง"}</Typography.Paragraph>
        <Button htmlType="submit" type="primary">{en ? "Save draft" : "บันทึกฉบับรอตรวจ"}</Button>
      </Form>
    </Card>}
    <Card title={en ? "Campaign review" : "ตรวจแคมเปญ"} style={{ marginBottom: 16 }}>
      <Table scroll={{ x: "max-content" }} rowKey="id" dataSource={data?.bmsRetentionCampaigns ?? []} columns={[
        { title: en ? "Campaign" : "แคมเปญ", dataIndex: "title" },
        { title: en ? "Status" : "สถานะ", dataIndex: "status", render: (value: string) => campaignLabel(value, lang) },
        { title: en ? "Plan metadata" : "ข้อมูลแผน", render: (_: unknown, row: any) => <Typography.Text>{en ? "Budget (minor): " : "งบ (หน่วยย่อย): "}{row.plannedBudgetMinor ?? (en ? "Unknown" : "ไม่ทราบ")}<br />{en ? "Window: " : "ช่วงเวลา: "}{row.scheduledStartAt ?? "—"} → {row.scheduledEndAt ?? "—"}<br />{en ? "RFM segments: " : "กลุ่ม RFM: "}{(row.targetSegments ?? []).join(", ") || "—"}<br />{en ? "Loyalty tier IDs: " : "รหัสชั้นสมาชิก: "}{(row.targetMembershipTierIds ?? []).join(", ") || (en ? "All" : "ทุกคน")}<br />{en ? "Coupon: " : "คูปอง: "}{coupons.data?.bmsCoupons?.find((coupon: any) => coupon.id === row.linkedCouponId)?.code ?? "—"}<br />{en ? "Product promotions: " : "โปรโมชันสินค้า: "}{(row.linkedPromotionIds ?? []).map((id: string) => promotions.data?.bmsProductPromotions?.find((promo: any) => promo.id === id)?.productSku ?? id).join(", ") || "—"}<br />{en ? "Planned channels: " : "ช่องทางตามแผน: "}{(row.plannedChannels ?? []).join(", ")}</Typography.Text> },
        { title: en ? "Queued / Accepted / Uncertain" : "รอส่ง / ผู้ให้บริการรับ / ไม่แน่ชัด", render: (_: unknown, row: any) => `${row.queuedCount} / ${row.sentCount} / ${row.uncertainCount}` },
        { title: en ? "Review" : "ตรวจ", render: (_: unknown, row: any) => <Space><Button onClick={() => setSelected(row.id)}>{en ? "Open" : "เปิด"}</Button>
          {mayManage && row.status === "DRAFT" && <Button onClick={() => Modal.confirm({ title: en ? "Approve exact message and audience?" : "ยืนยันข้อความและกลุ่มผู้รับนี้?", content: <><p>{row.messageBody}</p><p>{row.recipientCount} {en ? "candidates" : "รายที่ตรวจ"}</p></>, onOk: () => run(() => approve({ variables: { campaignId: row.id, expectedVersion: row.version, confirmed: true } }), "bmsApproveRetentionCampaign") })}>{en ? "Approve" : "อนุมัติ"}</Button>}
          {mayManage && row.status === "DRAFT" && <Button danger onClick={() => Modal.confirm({ title: en ? "Cancel this draft?" : "ยกเลิกฉบับรอตรวจนี้?", content: en ? "Its customers can join another campaign this month. The draft stays in the list as a record." : "ลูกค้าในฉบับนี้จะเข้าแคมเปญอื่นของเดือนนี้ได้ ระบบเก็บฉบับนี้ไว้ในรายการเป็นหลักฐาน", okText: en ? "Cancel draft" : "ยกเลิกฉบับรอตรวจ", cancelText: en ? "Keep it" : "เก็บไว้", onOk: () => run(() => cancel({ variables: { campaignId: row.id, confirmed: true } }), "bmsCancelRetentionCampaignDraft") })}>{en ? "Cancel draft" : "ยกเลิกฉบับรอตรวจ"}</Button>}
          {mayManage && row.status === "APPROVED" && <Button danger onClick={() => Modal.confirm({ title: en ? "Pause this campaign?" : "หยุดแคมเปญนี้?", onOk: () => run(() => pause({ variables: { campaignId: row.id, confirmed: true } }), "bmsPauseRetentionCampaign") })}>{en ? "Pause" : "หยุด"}</Button>}
          {mayManage && row.status === "APPROVED" && row.queuedCount > 0 && <Button onClick={() => Modal.confirm({ title: en ? "Send up to 10 reviewed recipients?" : "ส่งให้ผู้รับที่ตรวจแล้วสูงสุด 10 ราย?", content: <p>{row.messageBody}</p>, onOk: () => run(() => batch({ variables: { campaignId: row.id, limit: 10, confirmed: true } }), "bmsDispatchRetentionCampaignBatch") })}>{en ? "Confirm batch" : "ยืนยันส่งชุด"}</Button>}</Space> },
      ]} />
    </Card>
    {selected && <Card title={en ? "Recipient decisions and observed outcomes" : "สถานะผู้รับและผลที่สังเกตได้"} style={{ marginBottom: 16 }}>
      <Typography.Paragraph>{data?.bmsRetentionCampaigns?.find((row: any) => row.id === selected)?.messageBody}</Typography.Paragraph>
      <Table scroll={{ x: "max-content" }} rowKey="id" dataSource={detail.data?.bmsRetentionCampaignRecipients ?? []} loading={detail.loading} columns={[
        { title: en ? "Customer ID" : "รหัสลูกค้า", dataIndex: "customerId", ellipsis: true },
        { title: en ? "Status" : "สถานะ", render: (_: unknown, row: any) => <>{campaignLabel(row.status, lang)}{row.suppressionReason && ` (${campaignLabel(row.suppressionReason, lang)})`}</> },
        { title: en ? "Provider reference" : "รหัสผู้ให้บริการ", dataIndex: "providerMessageId", ellipsis: true },
        { title: en ? "Coupon" : "คูปอง", dataIndex: "couponIssueStatus", render: (value: string | null) => campaignLabel(value, lang) || "—" },
        { title: en ? "Action" : "ดำเนินการ", render: (_: unknown, row: any) => mayManage && row.status === "QUEUED" ? <Button onClick={() => Modal.confirm({ title: en ? "Send this exact message to one customer?" : "ส่งข้อความนี้ให้ลูกค้ารายนี้?", content: en ? "Eligibility is checked again before the provider call." : "ระบบจะตรวจสิทธิ์และการยินยอมอีกครั้งก่อนเรียกผู้ให้บริการ", onOk: () => run(() => send({ variables: { recipientId: row.id, confirmed: true } }), "bmsDispatchRetentionCampaignRecipient") })}>{en ? "Confirm send" : "ยืนยันส่ง"}</Button> : null },
      ]} />
      {detail.data?.bmsRetentionCampaignAttribution && (() => { const a = detail.data.bmsRetentionCampaignAttribution; return (
        <Descriptions size="small" bordered column={{ xs: 1, md: 3 }} style={{ margin: "16px 0" }} title={en ? `Campaign result (first ${a.windowDays} days after send)` : `ผลแคมเปญ (${a.windowDays} วันหลังส่ง)`}>
          <Descriptions.Item label={en ? "Accepted by provider" : "ผู้ให้บริการรับ"}>{a.sent}</Descriptions.Item>
          <Descriptions.Item label={en ? "Buyers" : "ผู้ที่กลับมาซื้อ"}>{a.buyers}</Descriptions.Item>
          <Descriptions.Item label={en ? "Conversion" : "อัตราการกลับมาซื้อ"}>{a.conversionRate == null ? "—" : `${(a.conversionRate * 100).toFixed(1)}%`}</Descriptions.Item>
          <Descriptions.Item label={en ? "Holdout conversion" : "อัตรากลุ่มพักไว้"}>{a.holdout.conversionRate == null ? "—" : `${(a.holdout.conversionRate * 100).toFixed(1)}% (${a.holdout.converted}/${a.holdout.cases})`}</Descriptions.Item>
          <Descriptions.Item label={en ? "Orders" : "ออเดอร์"}>{a.orders}</Descriptions.Item>
          <Descriptions.Item label={en ? "Sales (net of known refunds)" : "ยอดขาย (หักคืนเงินที่ทราบ)"}>{a.netAfterKnownRefunds.toLocaleString()}</Descriptions.Item>
          <Descriptions.Item label={en ? "Linked coupon used" : "ใช้คูปองที่ผูก"}>{a.linkedCouponRedemptions ?? "—"}</Descriptions.Item>
          <Descriptions.Item label={en ? "Points earned / redeemed" : "แต้มที่ได้ / ใช้"}>{a.pointsEarned} / {a.pointsRedeemed}</Descriptions.Item>
          <Descriptions.Item label={en ? "Coupons issued" : "คูปองที่แจก"}>{(a.couponIssues ?? []).map((c: any) => `${campaignLabel(c.status, lang)}: ${c.count}`).join(", ") || "—"}</Descriptions.Item>
        </Descriptions>); })()}
      {detail.data?.bmsRetentionCampaignAttribution && <Typography.Paragraph type="secondary">{en ? detail.data.bmsRetentionCampaignAttribution.caveat : "นับเฉพาะผู้รับที่ผู้ให้บริการรับข้อความแล้ว ภายใน 30 วันหลังส่ง การรับจากผู้ให้บริการไม่ใช่หลักฐานว่าลูกค้าได้รับหรืออ่าน กลุ่มพักไว้คือกลุ่มเปรียบเทียบในช่วงเดียวกัน ความต่างเป็นข้อสังเกต ไม่ใช่ข้อพิสูจน์ว่าแคมเปญเป็นสาเหตุ"}</Typography.Paragraph>}
      <Table scroll={{ x: "max-content" }} rowKey="cohort" pagination={false} dataSource={detail.data?.bmsRetentionCampaignOutcome?.cohorts ?? []} columns={[
        { title: en ? "Cohort" : "กลุ่ม", dataIndex: "cohort", render: (value: string) => campaignLabel(value, lang) }, { title: en ? "Cases" : "เคส", dataIndex: "cases" },
        { title: en ? "Conversions" : "กลับมาซื้อ", dataIndex: "conversions" }, { title: en ? "Gross" : "ยอดขาย", dataIndex: "gross" },
        { title: en ? "Completed refunds" : "คืนเงินที่สำเร็จ", dataIndex: "knownCompletedRefunds" },
        { title: en ? "Net after completed refunds" : "สุทธิหลังคืนเงินสำเร็จ", dataIndex: "netAfterKnownCompletedRefunds" },
      ]} />
      <Typography.Paragraph type="secondary">{en ? detail.data?.bmsRetentionCampaignOutcome?.caveat : detail.data?.bmsRetentionCampaignOutcome && "นับเฉพาะกลุ่ม RFM ที่เลือก ยอดคืนเงินรวมรายการที่ POS คืนสำเร็จและการชำระที่คืนแล้ว ไม่รวมรายการที่ค้างหรือคืนนอกระบบ ไม่ใช่ข้อพิสูจน์ว่าแคมเปญเป็นสาเหตุ"}</Typography.Paragraph>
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
