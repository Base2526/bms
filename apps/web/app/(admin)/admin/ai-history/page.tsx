"use client";

import { gql, useQuery } from "@apollo/client";
import { Alert, Button, Card, DatePicker, Descriptions, Drawer, Empty, Input, Select, Space, Table, Tag, Typography } from "antd";
import { useState } from "react";
import { useIsMobile } from "@/app/hooks/useMediaQuery";
import { useI18n } from "@/lib/i18nContext";
import { operatorMessage } from "@/lib/operatorMessage";

const Q_HISTORY = gql`query AiRequestHistory($from: String, $to: String, $actorSearch: String, $feature: String, $status: String) {
  bmsAiRequestHistory(from: $from, to: $to, actorSearch: $actorSearch, feature: $feature, status: $status, limit: 100) {
    id actor actorUserId surface feature channel status createdAt requestText requestCapture
    points providerCalls unpricedCalls costUsd
  }
}`;
const Q_ITEM = gql`query AiRequestHistoryItem($id: ID!) { bmsAiRequestHistoryItem(id: $id) {
  id tenantId actor actorUserId surface feature channel status createdAt completedAt
  requestText requestCapture replyText replyCapture completeness tools proposalState generatedFileId
  points providerCalls unpricedCalls inputTokens outputTokens costUsd usageEvents creditLedger toolAndBusinessAudits
} }`;
const Q_LEGACY = gql`query AiLegacyUsageEvents { bmsAiLegacyUsageEvents(limit: 20) }`;

type Row = { id: string; actor: string | null; actorUserId: string | null; surface: string;
  feature: string; channel: string | null; status: string; createdAt: string;
  requestText: string; requestCapture: string; points: number; providerCalls: number;
  unpricedCalls: number; costUsd: number | null };

const STATUS = ["STARTED", "SUCCESS", "CLARIFICATION", "DENIED", "TOOL_FAILED",
  "PROVIDER_FAILED", "FALLBACK", "UNVERIFIED"];

export default function AiRequestHistoryPage() {
  const { lang, t } = useI18n();
  const mobile = useIsMobile();
  const en = lang === "en";
  const [filter, setFilter] = useState<{ from?: string; to?: string; actorSearch?: string;
    feature?: string; status?: string }>({});
  const [id, setId] = useState<string | null>(null);
  const { data, loading, error, refetch } = useQuery(Q_HISTORY, {
    variables: filter, fetchPolicy: "network-only", errorPolicy: "all",
  });
  const detail = useQuery(Q_ITEM, { variables: { id }, skip: !id,
    fetchPolicy: "network-only", errorPolicy: "all" });
  const legacy = useQuery(Q_LEGACY, { fetchPolicy: "network-only", errorPolicy: "all" });
  const forbidden = [error, detail.error, legacy.error].some(value =>
    value?.graphQLErrors?.some(item => item.extensions?.code === "FORBIDDEN"));
  const rows: Row[] = data?.bmsAiRequestHistory ?? [];
  const item = detail.data?.bmsAiRequestHistoryItem;
  // A failed refetch is rendered from the query error, not as an unhandled rejection.
  const retry = (query: { refetch: () => Promise<unknown> }) => { void query.refetch().catch(() => undefined); };
  const failure = (error: unknown, query: { refetch: () => Promise<unknown> }) => <Empty description={operatorMessage(error, t, "read")}>
    <Button onClick={() => retry(query)}>{en ? "Try again" : "ลองใหม่"}</Button></Empty>;
  const cost = (value: number | null, unpriced: number) => value == null || unpriced > 0
    ? `${en ? "Unknown" : "ไม่ทราบ"} (${unpriced} ${en ? "unpriced calls" : "ครั้งที่ยังไม่มีราคา"})`
    : `$${value.toFixed(8)}`;
  const capture = (value: string) => value === "COMPLETE" ? (en ? "Complete" : "ครบตามที่รับไว้")
    : value === "OMITTED" ? (en ? "Omitted for privacy" : "ปกปิดทั้งข้อความ")
    : value === "TRUNCATED" ? (en ? "Truncated / redacted" : "ตัดหรือปกปิดบางส่วน")
    : (en ? "Redacted" : "ปกปิดบางส่วน");
  const statusLabel = (value: string) => en ? value : ({ STARTED: "กำลังทำงาน", SUCCESS: "สำเร็จ",
    CLARIFICATION: "ขอข้อมูลเพิ่ม", DENIED: "ไม่มีสิทธิ์", TOOL_FAILED: "ทูลล้มเหลว",
    PROVIDER_FAILED: "ผู้ให้บริการ AI ล้มเหลว", FALLBACK: "ใช้คำตอบสำรอง",
    UNVERIFIED: "ยืนยันผลไม่ได้" } as Record<string, string>)[value] ?? value;
  const proposalLabel = (value: string | null) => en ? value ?? "No proposal recorded"
    : ({ PENDING: "รอยืนยัน", CONFIRMED: "ยืนยันแล้ว รอผลส่ง", SENT: "ส่งสำเร็จ",
      UNKNOWN: "ผลส่งไม่แน่ชัด", DISMISSED: "ยกเลิก" } as Record<string, string>)[value ?? ""] ?? "ไม่มีข้อเสนอที่บันทึก";
  if (forbidden) return <div style={{ padding: mobile ? 12 : 24, maxWidth: 720, margin: "auto" }}>
    <Card>
      <Typography.Title level={4}>{en ? "Administrator access required" : "หน้านี้สำหรับ Administrator เท่านั้น"}</Typography.Title>
      <Button href="/admin">{en ? "Back to admin" : "กลับหน้าหลังบ้าน"}</Button>
    </Card>
  </div>;
  return <div style={{ padding: mobile ? 12 : 24, maxWidth: 1400, margin: "auto" }}>
    <Typography.Title level={mobile ? 3 : 2}>{en ? "AI request history" : "ประวัติการใช้ AI รายคำขอ"}</Typography.Title>
    <Alert type="info" showIcon closable style={{ marginBottom: 16 }} message={en
      ? "Owner view. Text may be redacted; provider cost is recorded usage, not a provider invoice. Older requests have no text history."
      : "สำหรับ Administrator: ข้อความอาจถูกปกปิด ต้นทุนคือค่าที่ระบบบันทึก ไม่ใช่ใบแจ้งหนี้จาก provider และคำขอเก่าไม่มีข้อความย้อนหลัง"} />
    <Card style={{ marginBottom: 16 }}><Space wrap>
      <DatePicker placeholder={en ? "From" : "ตั้งแต่"} onChange={v => setFilter(f => ({ ...f, from: v?.startOf("day").toISOString() }))} />
      <DatePicker placeholder={en ? "Before" : "ก่อนวันที่"} onChange={v => setFilter(f => ({ ...f, to: v?.add(1, "day").startOf("day").toISOString() }))} />
      <Input style={{ width: 235 }} placeholder={en ? "User email / channel" : "อีเมลผู้ใช้/ช่องทาง"} onChange={e => setFilter(f => ({ ...f, actorSearch: e.target.value || undefined }))} />
      <Select allowClear style={{ width: 190 }} placeholder={en ? "Feature" : "ความสามารถ"} options={["staff_assistant", "customer_tool_loop"].map(v => ({ value: v, label: v }))}
        onChange={v => setFilter(f => ({ ...f, feature: v }))} />
      <Select allowClear style={{ width: 180 }} placeholder={en ? "Status" : "สถานะ"} options={STATUS.map(v => ({ value: v, label: statusLabel(v) }))}
        onChange={v => setFilter(f => ({ ...f, status: v }))} />
      <Button onClick={() => retry({ refetch })}>{en ? "Refresh" : "รีเฟรช"}</Button>
    </Space></Card>
    <Table<Row> rowKey="id" loading={loading} dataSource={rows} scroll={{ x: 900 }} pagination={{ pageSize: 20 }}
      locale={{ emptyText: error ? failure(error, { refetch }) : <Empty description={en ? "No captured requests. Older usage has no request text history." : "ยังไม่มีคำขอที่บันทึกไว้ ข้อมูลเก่าไม่มีข้อความย้อนหลัง"} /> }}
      onRow={row => ({ onClick: () => setId(row.id), style: { cursor: "pointer" } })}
      columns={[
        { title: en ? "Time" : "เวลา", dataIndex: "createdAt", render: (v: string) => new Date(v).toLocaleString(en ? "en-US" : "th-TH", { timeZone: "Asia/Bangkok" }) },
        { title: en ? "User / channel" : "ผู้ใช้/ช่องทาง", render: (_, r) => r.actor ?? r.channel ?? r.surface },
        { title: en ? "Feature" : "ความสามารถ", dataIndex: "feature" },
        { title: en ? "Request (redacted)" : "คำสั่ง (ปกปิดตามสถานะ)", dataIndex: "requestText", ellipsis: true },
        { title: en ? "Status" : "สถานะ", dataIndex: "status", render: (v: string) => <Tag>{statusLabel(v)}</Tag> },
        { title: en ? "Points" : "แต้ม AI", dataIndex: "points" },
        { title: en ? "Calls" : "ครั้งที่เรียก", dataIndex: "providerCalls" },
        { title: en ? "Cost (USD)" : "ต้นทุน (USD)", render: (_, r) => cost(r.costUsd, r.unpricedCalls) },
      ]} />
    <Card title={en ? "Older usage events without request history" : "รายการใช้ AI เก่าที่ไม่มีประวัติคำขอ"} style={{ marginTop: 16 }}>
      <Typography.Paragraph type="secondary">{en
        ? "These are accounting events, not reconstructed requests. Original commands and answers are unavailable."
        : "ส่วนนี้เป็นรายการบัญชีการใช้ AI ไม่ใช่คำขอที่สร้างย้อนหลัง คำสั่งและคำตอบเดิมไม่มีข้อมูลย้อนหลัง"}</Typography.Paragraph>
      <Table<any> rowKey="id" loading={legacy.loading} dataSource={legacy.data?.bmsAiLegacyUsageEvents ?? []}
        locale={legacy.error ? { emptyText: failure(legacy.error, legacy) } : undefined}
        scroll={{ x: 760 }} pagination={{ pageSize: 10 }} columns={[
          { title: en ? "Time" : "เวลา", dataIndex: "createdAt", render: (v: string) => new Date(v).toLocaleString(en ? "en-US" : "th-TH", { timeZone: "Asia/Bangkok" }) },
          { title: en ? "Feature" : "ความสามารถ", dataIndex: "feature" },
          { title: en ? "Command / answer" : "คำสั่ง/คำตอบ", render: () => en ? "No historical data" : "ไม่มีข้อมูลย้อนหลัง" },
          { title: en ? "Points" : "แต้ม AI", dataIndex: "points" },
          { title: en ? "Calls" : "ครั้งที่เรียก", dataIndex: "providerCalls" },
          { title: en ? "Cost (USD)" : "ต้นทุน (USD)", render: (_: unknown, r: any) => cost(r.costUsd, r.unpricedCalls) },
        ]} />
    </Card>
    <Drawer open={!!id} onClose={() => setId(null)} width={mobile ? "100%" : 720}
      title={en ? "Request details" : "รายละเอียดคำขอ"}>
      {detail.loading ? <p>{en ? "Loading…" : "กำลังโหลด…"}</p> : item ? <>
        <Alert type="warning" showIcon closable style={{ marginBottom: 16 }} message={en
          ? "A displayed answer does not verify a tool result. Review each tool outcome separately."
          : "คำตอบที่แสดงไม่ใช่หลักฐานว่าทูลทำงานสำเร็จ ให้ตรวจผลแต่ละทูลแยกกัน"} />
        <Descriptions column={1} bordered size="small" items={[
          { key: "id", label: en ? "Request ID" : "รหัสคำขอ", children: item.id },
          { key: "tenant", label: en ? "Tenant ID" : "รหัสร้าน", children: item.tenantId },
          { key: "time", label: en ? "Time" : "เวลา", children: new Date(item.createdAt).toLocaleString(en ? "en-US" : "th-TH", { timeZone: "Asia/Bangkok" }) },
          { key: "actor", label: en ? "User / channel" : "ผู้ใช้/ช่องทาง", children: item.actor ?? item.channel ?? item.surface },
          { key: "feature", label: en ? "Surface / feature" : "ช่องทางใช้งาน / ความสามารถ", children: `${item.surface} / ${item.feature}` },
          { key: "status", label: en ? "Status" : "สถานะ", children: statusLabel(item.status) },
          { key: "request", label: en ? "Request" : "คำสั่ง", children: <><Tag>{capture(item.requestCapture)}</Tag><div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{item.requestText}</div></> },
          { key: "reply", label: item.surface === "customer"
            ? (en ? "Pipeline reply (delivery unverified)" : "คำตอบจากระบบ (ยังไม่ยืนยันการส่งถึงลูกค้า)")
            : (en ? "Displayed answer" : "คำตอบที่แสดง"), children: <><Tag>{capture(item.replyCapture)}</Tag><div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{item.replyText ?? (en ? "No historical data" : "ไม่มีข้อมูลย้อนหลัง")}</div></> },
          { key: "tools", label: en ? "Tools" : "เครื่องมือ AI", children: Array.isArray(item.tools) && item.tools.length ? item.tools.map((v: any, n: number) => <div key={n}>{v.tool}: {v.outcome}</div>) : (en ? "None recorded" : "ไม่มีรายการ") },
          { key: "file", label: en ? "Generated file" : "ไฟล์ที่สร้าง", children: item.generatedFileId
            ? <a href={`/api/bms/reports/download/${item.generatedFileId}`}>{en ? "Download file" : "ดาวน์โหลดไฟล์"} #{item.generatedFileId}</a>
            : (en ? "No linked file" : "ไม่มีไฟล์ที่ผูกกับคำขอนี้") },
          { key: "confirm", label: en ? "Confirmation / delivery" : "การยืนยัน/การส่ง", children: proposalLabel(item.proposalState) },
          { key: "points", label: en ? "Points" : "แต้ม AI", children: item.points },
          { key: "calls", label: en ? "Provider calls" : "ครั้งที่เรียก provider", children: item.providerCalls },
          { key: "tokens", label: en ? "Input / output tokens" : "โทเคนขาเข้า / ขาออก", children: `${item.inputTokens ?? (en ? "Unknown" : "ไม่ทราบ")} / ${item.outputTokens ?? (en ? "Unknown" : "ไม่ทราบ")}` },
          { key: "cost", label: en ? "Cost (USD)" : "ต้นทุน (USD)", children: cost(item.costUsd, item.unpricedCalls) },
          { key: "events", label: en ? "Usage events" : "รายการ usage", children: Array.isArray(item.usageEvents) ? item.usageEvents.map((v: any) => <div key={v.id}>{v.id} · {v.source} · {v.provider}/{v.model ?? "?"} · {v.status} · {v.calls} {en ? "calls" : "ครั้ง"}</div>) : "—" },
          { key: "ledger", label: en ? "Credit ledger" : "บัญชีแต้ม AI", children: Array.isArray(item.creditLedger) && item.creditLedger.length ? item.creditLedger.map((v: any) => <div key={v.id}>{v.id} · {v.entryType} · {v.amount} {en ? "points" : "แต้ม"}</div>) : "—" },
          { key: "audit", label: en ? "Tool / business audit" : "หลักฐานทูล/ธุรกิจ", children: Array.isArray(item.toolAndBusinessAudits) && item.toolAndBusinessAudits.length ? item.toolAndBusinessAudits.map((v: any) => <div key={v.id}>{v.id} · {v.action} · {v.target} {v.outcome ? `· ${v.outcome}` : ""}</div>) : "—" },
        ]} />
      </> : detail.error ? failure(detail.error, detail) : <Empty description={en ? "No record for this tenant" : "ไม่พบข้อมูลในร้านนี้"} />}
    </Drawer>
  </div>;
}
