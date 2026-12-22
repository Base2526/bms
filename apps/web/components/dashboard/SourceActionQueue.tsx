"use client";

import { useState } from "react";
import { gql, useMutation, useQuery } from "@apollo/client";
import { Alert, Button, Card, Empty, Input, Modal, Pagination, Select, Space, Spin, Tag, Typography } from "antd";
import Link from "next/link";
import { useI18n } from "@/lib/i18nContext";

export const Q_SOURCE_ACTION_QUEUE = gql`query SourceActionQueue($group:String!,$locationId:ID,$ownerId:ID,$dueBefore:String,$offset:Int!){
  bmsActionSourceWorkQueue(group:$group,locationId:$locationId,ownerId:$ownerId,dueBefore:$dueBefore,limit:20,offset:$offset){
    totalCount pendingCount locations{id name branchCode} owners{id name}
    items{id title titleEn status ownerName dueAt deepLink sourceType sourceId sourceLocationId sourceState resolutionState}
  }
}`;
const M_TRANSITION = gql`mutation SourceActionTransition($id:ID!,$status:BmsActionStatus!){
  bmsTransitionActionSource(id:$id,status:$status){id status}
}`;

type QueueAction = { id: string; title: string; titleEn: string; status: string; ownerName: string | null;
  dueAt: string | null; deepLink: string; sourceType: string; sourceId: string;
  sourceLocationId: string; sourceState: string; resolutionState: string };
type Queue = { totalCount: number; pendingCount: number; items: QueueAction[];
  locations: { id: string; name: string; branchCode: string }[]; owners: { id: string; name: string | null }[] };

export default function SourceActionQueue({ enabled, canManage }: { enabled: boolean; canManage: boolean }) {
  const { lang } = useI18n();
  const en = lang === "en";
  const [group, setGroup] = useState("ALL");
  const [locationId, setLocationId] = useState<string | null>(null);
  const [ownerId, setOwnerId] = useState<string | null>(null);
  const [dueBefore, setDueBefore] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const { data, loading, error, refetch } = useQuery<{ bmsActionSourceWorkQueue: Queue }>(Q_SOURCE_ACTION_QUEUE, {
    variables: { group, locationId, ownerId, dueBefore, offset: (page - 1) * 20 },
    skip: !enabled, fetchPolicy: "network-only", notifyOnNetworkStatusChange: true,
  });
  const [transition, { loading: changing }] = useMutation(M_TRANSITION);
  const [operationError, setOperationError] = useState(false);
  if (!enabled) return null;
  const queue = data?.bmsActionSourceWorkQueue;
  const update = (setter: (value: any) => void, value: any) => { setter(value ?? null); setPage(1); };
  const change = (action: QueueAction) => {
    const status = action.status === "NEW" ? "ACCEPTED" : "COMPLETED";
    Modal.confirm({
      title: en ? "Confirm source task change" : "ยืนยันการเปลี่ยนสถานะงานต้นทาง",
      content: <><p>{en ? action.titleEn : action.title}</p><p>{action.sourceType} · {action.sourceId}</p>
        <p>{en ? "The server will verify the source and current branch permission." : "ระบบจะตรวจรายการต้นทางและสิทธิ์สาขาปัจจุบันอีกครั้ง"}</p></>,
      onOk: async () => {
        setOperationError(false);
        try { await transition({ variables: { id: action.id, status } }); await refetch(); }
        catch (failure) { setOperationError(true); throw failure; }
      },
    });
  };
  return <Card title={en ? "Source work queue" : "คิวงานจากรายการต้นทาง"} style={{ marginTop: 16 }}>
    <Typography.Paragraph type="secondary">{en
      ? "Only payment slips and overdue packing orders with a verified branch are shown. An unresolved source cannot be closed."
      : "แสดงเฉพาะสลิปและออร์เดอร์แพ็กเกินกำหนดที่มีสาขาชัดเจน งานที่ต้นทางยังค้างปิดไม่ได้"}</Typography.Paragraph>
    <Space wrap style={{ marginBottom: 12 }}>
      <Select aria-label={en ? "Task status" : "สถานะงาน"} value={group} style={{ minWidth: 140 }}
        onChange={value => update(setGroup, value)} options={[
          { value: "ALL", label: en ? "All" : "ทั้งหมด" },
          { value: "NEW", label: en ? "To do" : "รอดำเนินการ" },
          { value: "ACCEPTED", label: en ? "In progress" : "กำลังดำเนินการ" },
          { value: "HISTORY", label: en ? "History" : "ประวัติ" },
        ]} />
      <Select aria-label={en ? "Branch" : "สาขา"} allowClear placeholder={en ? "All permitted branches" : "ทุกสาขาที่มีสิทธิ์"}
        value={locationId} style={{ minWidth: 190 }} onChange={value => update(setLocationId, value)}
        options={(queue?.locations ?? []).map(item => ({ value: item.id, label: `${item.name} (${item.branchCode})` }))} />
      <Select aria-label={en ? "Owner" : "ผู้รับผิดชอบ"} allowClear placeholder={en ? "All owners" : "ทุกผู้รับผิดชอบ"}
        value={ownerId} style={{ minWidth: 180 }} onChange={value => update(setOwnerId, value)}
        options={(queue?.owners ?? []).map(item => ({ value: item.id, label: item.name || item.id }))} />
      <Input aria-label={en ? "Due before date" : "กำหนดเสร็จก่อนวันที่"} type="date" value={dueBefore ?? ""}
        onChange={event => update(setDueBefore, event.target.value)} style={{ width: 175 }} />
      <Button onClick={() => void refetch()} loading={loading}>{en ? "Refresh" : "โหลดใหม่"}</Button>
    </Space>
    {(error || operationError) && <Alert type="error" showIcon closable message={en ? "Could not load or update source tasks" : "โหลดหรือเปลี่ยนสถานะงานไม่สำเร็จ"} />}
    <Typography.Paragraph>{en ? "Pending tasks" : "งานค้างจริง"}: <strong>{queue?.pendingCount ?? "—"}</strong></Typography.Paragraph>
    <Spin spinning={loading}>
      {queue?.items?.length ? <div>{queue.items.map(action => <Card key={action.id} size="small" style={{ marginBottom: 8 }}>
        <Space wrap style={{ width: "100%", justifyContent: "space-between" }}>
          <div><strong>{en ? action.titleEn : action.title}</strong><br />
            <Typography.Text type="secondary">{action.sourceType} · {action.sourceId}</Typography.Text><br />
            <Typography.Text type="secondary">{action.ownerName || (en ? "Unassigned" : "ยังไม่มอบหมาย")}
              {action.dueAt ? ` · ${new Date(action.dueAt).toLocaleString(en ? "en-GB" : "th-TH")}` : ""}</Typography.Text>
          </div>
          <Space wrap><Tag>{action.resolutionState === "RESOLVED" ? (en ? "Source resolved" : "ต้นทางแก้แล้ว") : action.status}</Tag>
            <Link href={action.deepLink}>{en ? "Open source" : "เปิดรายการต้นทาง"}</Link>
            {canManage && ["NEW", "ACCEPTED"].includes(action.status) && <Button size="small" loading={changing}
              onClick={() => change(action)}>{action.status === "NEW" ? (en ? "Accept" : "รับงาน") : (en ? "Verify and complete" : "ตรวจแล้วปิดงาน")}</Button>}
          </Space>
        </Space>
      </Card>)}</div> : !loading && !error ? <Empty description={en ? "No source tasks in this filter" : "ไม่มีงานต้นทางในตัวกรองนี้"} /> : null}
    </Spin>
    <Pagination current={page} pageSize={20} total={queue?.totalCount ?? 0} onChange={value => setPage(value)}
      showSizeChanger={false} size="small" />
  </Card>;
}
