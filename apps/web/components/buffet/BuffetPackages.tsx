"use client";
import { gql } from "@apollo/client";
import { Alert, Button, Card, Col, Divider, Drawer, Empty, Form, Input, InputNumber, Modal, Row, Select, Space, Table, Tag, Typography } from "antd";
import { useState } from "react";
import { buffetLabel } from "@/lib/bms/buffetLabels";
import { Loadable, SkuInput, useBuffetQuery, type BuffetUi } from "./shared";

const HISTORY = gql`query BuffetHistory($packageId:ID!){bmsBuffetPackageHistory(packageId:$packageId){status field data}}`;
const KINDS = ["STANDARD", "PREMIUM", "WEEKEND", "LUNCH", "DINNER", "SEAFOOD", "HOTEL_BREAKFAST", "OTHER"], TIERS = ["ADULT", "CHILD", "SENIOR", "OTHER"];
const COLOR: Record<string, string> = { DRAFT: "gold", ACTIVE: "green", ARCHIVED: "default" };
const weekday = (locale: string, day: number) => new Date(Date.UTC(2024, 0, day)).toLocaleDateString(locale, { weekday: "short", timeZone: "UTC" });
const blank = { kind: "STANDARD", diningMinutes: 90, weekdays: [], timeWindows: [], locationIds: [], surcharges: [], items: [],
  tiers: [{ code: "ADULT", kind: "ADULT", label: buffetLabel("ADULT", "th"), labelEn: buffetLabel("ADULT", "en"), size: "STD", weight: 100 }, { code: "CHILD", kind: "CHILD", label: buffetLabel("CHILD", "th"), labelEn: buffetLabel("CHILD", "en"), size: "STD", weight: 50 }] };

function History({ ui, packageId }: { ui: BuffetUi; packageId: string }) {
  const q = useBuffetQuery(ui, HISTORY, "bmsBuffetPackageHistory", { packageId });
  return <Loadable ui={ui} q={q}><Table size="small" rowKey="version" pagination={false} dataSource={q.data?.versions ?? []} scroll={{ x: 520 }} columns={[
    { title: ui.T.version, dataIndex: "version" }, { title: ui.T.time, render: (_, v: any) => ui.when(v.createdAt) }, { title: ui.T.by, dataIndex: "actor" }, { title: ui.T.changeNote, dataIndex: "changeNote" },
    { title: ui.T.tiers, render: (_, v: any) => v.definition.tiers.map((t: any) => `${t.label} (${t.sku})`).join(", ") }, { title: ui.T.menu, render: (_, v: any) => v.definition.items.map((i: any) => `${i.name}${i.recipeVersion ? ` v${i.recipeVersion}` : ""}`).join(", ") }]} /></Loadable>;
}

export default function BuffetPackages({ ui, ws, reload }: { ui: BuffetUi; ws: any; reload: () => Promise<void> }) {
  const { T, L } = ui, [form] = Form.useForm(), [head] = Form.useForm();
  const [editing, setEditing] = useState<any>(null), [headOpen, setHeadOpen] = useState(false), [history, setHistory] = useState<any>(null);
  const canEdit = ui.can("buffet.manage") && ws.allBranches, canHead = canEdit && ui.can("product.edit") && ui.can("product.delete");
  const open = (p: any | null) => {
    form.resetFields();
    form.setFieldsValue(p ? { code: p.code, name: p.name, nameEn: p.nameEn, kind: p.kind, ...p.definition, tiers: p.definition.tiers.map((t: any) => ({ ...t, weight: t.costWeightBps / 100 })) } : blank);
    setEditing(p ?? {});
  };
  const save = async (v: any) => {
    const { code, name, nameEn, kind, changeNote, tiers, ...definition } = v;
    const done = await ui.send("savePackage", { ...(editing.id ? { id: editing.id, expectedVersion: editing.version } : {}), code, name, nameEn, kind, changeNote,
      definition: { ...definition, items: v.items ?? [], surcharges: v.surcharges ?? [], timeWindows: v.timeWindows ?? [], tiers: (tiers ?? []).map(({ weight, ...t }: any) => ({ ...t, costWeightBps: Math.round(Number(weight ?? 100) * 100) })) } });
    if (done) { setEditing(null); await reload(); }
  };
  const move = (p: any, status: string, content: string) => Modal.confirm({ title: `${p.name}`, content, okText: T.confirm, cancelText: T.cancel,
    onOk: async () => { if (await ui.send("packageStatus", { id: p.id, expectedVersion: p.version, status, confirmed: true })) await reload(); } });
  const req = [{ required: true, message: T.required }];
  const price = (sku: string, size: string) => ws.prices[`${sku}|${size}`];
  return <Space direction="vertical" size="middle" style={{ width: "100%" }}>
    {!canEdit && ui.can("buffet.manage") && <Alert closable type="info" showIcon message={T.allBranchNeeded} />}
    {canEdit && <Space wrap><Button type="primary" onClick={() => open(null)}>{T.newPackage}</Button>{canHead && <Button onClick={() => { head.resetFields(); head.setFieldsValue({ vatCategory: "V" }); setHeadOpen(true); }}>{T.headProduct}</Button>}</Space>}
    {!ws.packages.length && <Empty description={T.noPackages} />}
    <Row gutter={[12, 12]}>{ws.packages.map((p: any) => <Col xs={24} lg={12} key={p.id}><Card size="small" style={{ height: "100%" }} styles={{ title: { whiteSpace: "normal" } }}
      title={<Space wrap><Tag color={COLOR[p.status]}>{ui.label(p.status)}</Tag>{L === "en" && p.nameEn || p.name}<Typography.Text type="secondary">{p.code} · {T.version} {p.version}</Typography.Text></Space>}>
      <Space direction="vertical" style={{ width: "100%" }}>
        <span>{ui.label(p.kind)}{p.definition.diningMinutes ? ` · ${T.minutes} ${p.definition.diningMinutes}` : ""}{p.definition.weekdays.length ? ` · ${p.definition.weekdays.map((d: number) => weekday(ui.locale, d)).join(" ")}` : ""}{p.definition.timeWindows.length ? ` · ${p.definition.timeWindows.map((w: any) => `${w.start}–${w.end}`).join(", ")}` : ""}</span>
        <Space wrap>{p.definition.tiers.map((t: any) => <Tag key={t.code}>{L === "en" && t.labelEn || t.label}: {price(t.sku, t.size) == null ? T.noPrice : `฿${ui.money(price(t.sku, t.size))}`}</Tag>)}</Space>
        <Typography.Text type="secondary">{p.definition.items.length ? p.definition.items.map((i: any) => i.name).join(", ") : T.none}</Typography.Text>
        {p.problems.length > 0 && <Alert closable type="warning" showIcon message={ui.issues(p.problems)} />}
        <Space wrap>
          {canEdit && p.status !== "ARCHIVED" && <Button size="small" onClick={() => open(p)}>{T.edit}</Button>}
          {canEdit && p.status === "DRAFT" && <Button size="small" type="primary" disabled={!!ui.busy} onClick={() => move(p, "ACTIVE", T.activateConfirm)}>{T.activate}</Button>}
          {canEdit && p.status !== "DRAFT" && <Button size="small" disabled={!!ui.busy} onClick={() => move(p, "DRAFT", p.status === "ACTIVE" ? T.offConfirm : T.toDraft)}>{T.toDraft}</Button>}
          {canEdit && p.status !== "ARCHIVED" && <Button size="small" disabled={!!ui.busy} onClick={() => move(p, "ARCHIVED", T.offConfirm)}>{T.archive}</Button>}
          <Button size="small" onClick={() => setHistory(p)}>{T.history}</Button>
        </Space>
      </Space></Card></Col>)}</Row>
    <Modal open={!!history} title={`${T.history} · ${history?.name ?? ""}`} footer={null} width={900} onCancel={() => setHistory(null)} destroyOnHidden>{history && <History ui={ui} packageId={history.id} />}</Modal>
    <Modal open={headOpen} title={T.headProduct} okText={T.create} cancelText={T.cancel} confirmLoading={ui.busy === "createHead"} onCancel={() => setHeadOpen(false)} onOk={() => head.submit()}>
      <Typography.Paragraph type="secondary">{T.headIntro}</Typography.Paragraph>
      <Form name="bf-head" form={head} layout="vertical" onFinish={async v => { if (await ui.send("createHead", { ...v, price: String(v.price), confirmed: true })) setHeadOpen(false); }}>
        <Form.Item name="sku" label={T.sku} rules={req}><Input maxLength={60} /></Form.Item><Form.Item name="name" label={T.name} rules={req}><Input maxLength={160} /></Form.Item>
        <Form.Item name="price" label={`${T.perHead} (${T.baht})`} rules={req}><InputNumber min={0.01} precision={2} style={{ width: "100%" }} /></Form.Item>
        <Form.Item name="vatCategory" label={T.vatCategory} rules={req}><Select options={[{ value: "V", label: T.vatable }, { value: "N", label: T.exempt }]} /></Form.Item>
      </Form>
    </Modal>
    <Drawer open={!!editing} title={editing?.id ? T.editPackage : T.newPackage} width="min(960px, 100vw)" onClose={() => setEditing(null)} destroyOnHidden extra={<Button type="primary" loading={ui.busy === "savePackage"} onClick={() => form.submit()}>{T.save}</Button>}>
      <Form name="bf-package" form={form} layout="vertical" onFinish={save} scrollToFirstError>
        <Row gutter={12}>
          <Col xs={12} md={6}><Form.Item name="code" label={T.code} rules={[...req, { pattern: /^[A-Za-z0-9_-]+$/, message: "A–Z 0–9 _ -" }]}><Input disabled={!!editing?.id} maxLength={30} /></Form.Item></Col>
          <Col xs={12} md={6}><Form.Item name="kind" label={T.kind} rules={req}><Select options={KINDS.map(k => ({ value: k, label: ui.label(k) }))} /></Form.Item></Col>
          <Col xs={24} md={6}><Form.Item name="name" label={T.name} rules={req}><Input maxLength={120} /></Form.Item></Col><Col xs={24} md={6}><Form.Item name="nameEn" label={T.nameEn}><Input maxLength={120} /></Form.Item></Col>
          <Col xs={24} md={6}><Form.Item name="diningMinutes" label={T.minutes}><InputNumber min={10} max={1440} style={{ width: "100%" }} /></Form.Item></Col>
          <Col xs={12} md={6}><Form.Item name="saleFrom" label={T.saleFrom}><Input type="date" /></Form.Item></Col><Col xs={12} md={6}><Form.Item name="saleTo" label={T.saleTo}><Input type="date" /></Form.Item></Col>
          <Col xs={24} md={12}><Form.Item name="weekdays" label={T.weekdays}><Select mode="multiple" options={[1, 2, 3, 4, 5, 6, 7].map(d => ({ value: d, label: weekday(ui.locale, d) }))} /></Form.Item></Col>
          <Col xs={24} md={12}><Form.Item name="locationIds" label={T.branches}><Select mode="multiple" optionFilterProp="label" options={ws.locations.map((l: any) => ({ value: l.id, label: l.name }))} /></Form.Item></Col>
        </Row>
        <Divider orientation="left">{T.hours}</Divider>
        <Form.List name="timeWindows">{(rows, { add, remove }) => <>{rows.map(r => <Space key={r.key} align="end" wrap><Form.Item name={[r.name, "start"]} label={T.start} rules={req}><Input type="time" /></Form.Item><Form.Item name={[r.name, "end"]} label={T.end} rules={req}><Input type="time" /></Form.Item><Form.Item><Button onClick={() => remove(r.name)}>{T.remove}</Button></Form.Item></Space>)}<div><Button onClick={() => add({})} disabled={rows.length >= 6}>{T.add}</Button></div></>}</Form.List>
        <Divider orientation="left">{T.tiers}</Divider><Typography.Paragraph type="secondary">{T.tiersHint} · {T.weightHint}</Typography.Paragraph>
        <Form.List name="tiers">{(rows, { add, remove }) => <>{rows.map(r => <Card size="small" key={r.key} style={{ marginBottom: 8 }}><Row gutter={8} align="bottom">
          <Col xs={12} md={4}><Form.Item name={[r.name, "kind"]} label={T.type} rules={req}><Select options={TIERS.map(k => ({ value: k, label: ui.label(k) }))} /></Form.Item></Col><Col xs={12} md={3}><Form.Item name={[r.name, "code"]} label={T.code} rules={req}><Input maxLength={20} /></Form.Item></Col>
          <Col xs={12} md={4}><Form.Item name={[r.name, "label"]} label={T.name} rules={req}><Input maxLength={80} /></Form.Item></Col><Col xs={12} md={3}><Form.Item name={[r.name, "labelEn"]} label={T.nameEn}><Input maxLength={80} /></Form.Item></Col>
          <Col xs={14} md={4}><Form.Item name={[r.name, "sku"]} label={T.sku} rules={req}><SkuInput ui={ui} /></Form.Item></Col><Col xs={10} md={2}><Form.Item name={[r.name, "size"]} label={T.size} rules={req}><Input /></Form.Item></Col>
          <Col xs={14} md={2}><Form.Item name={[r.name, "weight"]} label={T.weight} rules={req}><InputNumber min={0} max={1000} style={{ width: "100%" }} /></Form.Item></Col><Col xs={10} md={2}><Form.Item><Button block disabled={rows.length < 2} onClick={() => remove(r.name)} aria-label={T.remove}>×</Button></Form.Item></Col>
        </Row></Card>)}<Button onClick={() => add({ kind: "OTHER", size: "STD", weight: 100 })} disabled={rows.length >= 8}>{T.add}</Button></>}</Form.List>
        <Divider orientation="left">{T.menu}</Divider>
        <Form.List name="items">{(rows, { add, remove }) => <>{rows.map(r => <Row gutter={8} key={r.key} align="bottom">
          <Col xs={24} md={9}><Form.Item name={[r.name, "name"]} label={T.item} rules={req}><Input maxLength={160} /></Form.Item></Col><Col xs={10} md={4}><Form.Item name={[r.name, "section"]} label={T.section} rules={req}><Select options={["FOOD", "BEVERAGE"].map(k => ({ value: k, label: ui.label(k) }))} /></Form.Item></Col>
          <Col xs={10} md={9}><Form.Item name={[r.name, "recipeId"]} label={T.recipe}><Select allowClear showSearch optionFilterProp="label" placeholder={T.noRecipe} options={ws.recipes.map((x: any) => ({ value: x.id, label: `${x.name}${x.size === "STD" ? "" : ` ${x.size}`} · v${x.version}` }))} onChange={id => {
            const recipe = ws.recipes.find((x: any) => x.id === id); if (recipe && !form.getFieldValue(["items", r.name, "name"])) form.setFieldValue(["items", r.name, "name"], recipe.name); }} /></Form.Item></Col>
          <Col xs={4} md={2}><Form.Item><Button block onClick={() => remove(r.name)} aria-label={T.remove}>×</Button></Form.Item></Col></Row>)}<Button onClick={() => add({ section: "FOOD" })} disabled={rows.length >= 150}>{T.add}</Button></>}</Form.List>
        <Divider orientation="left">{T.surcharges}</Divider>
        <Form.List name="surcharges">{(rows, { add, remove }) => <>{rows.map(r => <Row gutter={8} key={r.key} align="bottom">
          <Col xs={14} md={8}><Form.Item name={[r.name, "sku"]} label={T.sku} rules={req}><SkuInput ui={ui} /></Form.Item></Col><Col xs={10} md={3}><Form.Item name={[r.name, "size"]} label={T.size} rules={req}><Input /></Form.Item></Col>
          <Col xs={10} md={6}><Form.Item name={[r.name, "label"]} label={T.name} rules={req}><Input maxLength={80} /></Form.Item></Col><Col xs={10} md={5}><Form.Item name={[r.name, "labelEn"]} label={T.nameEn}><Input maxLength={80} /></Form.Item></Col><Col xs={4} md={2}><Form.Item><Button block onClick={() => remove(r.name)} aria-label={T.remove}>×</Button></Form.Item></Col></Row>)}<Button onClick={() => add({ size: "STD" })} disabled={rows.length >= 40}>{T.add}</Button></>}</Form.List>
        <Divider /><Form.Item name="note" label={T.note}><Input.TextArea maxLength={1000} /></Form.Item>{editing?.id && <Form.Item name="changeNote" label={T.changeNote}><Input maxLength={300} /></Form.Item>}
      </Form>
    </Drawer>
  </Space>;
}
