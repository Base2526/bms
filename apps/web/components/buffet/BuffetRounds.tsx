"use client";
import { gql } from "@apollo/client";
import { Alert, Button, Card, Checkbox, Col, Descriptions, Drawer, Empty, Form, Input, InputNumber, Modal, Row, Select, Space, Table, Tabs, Tag, Typography, message } from "antd";
import { useRef, useState } from "react";
import { bangkokDateKey } from "@/lib/date";
import { ExportButtons, Loadable, useBuffetQuery, type BuffetUi } from "./shared";

const RUNS = gql`query BuffetRuns($filter:JSON!){bmsBuffetRuns(filter:$filter){status field data}}`;
const RUN = gql`query BuffetRun($runId:ID!){bmsBuffetRun(runId:$runId){status field data}}`;
const STOCK = gql`query BuffetStock($runId:ID!,$search:String){bmsBuffetStockOptions(runId:$runId,search:$search){status field data}}`;
const COLOR: Record<string, string> = { OPEN: "green", CLOSED: "blue", FINALIZED: "purple", VOID: "default", ISSUE: "blue", RETURN: "green", WASTE: "red", LEFTOVER: "gold", REFILL: "cyan" };
const STEPS = ["PREPARED", "SERVED", "REFILL", "LEFTOVER", "WASTE", "GUESTS"];

function StockTab({ ui, d, act }: { ui: BuffetUi; d: any; act: (work: Promise<any>) => Promise<boolean> }) {
  const { T } = ui, [form] = Form.useForm(), [back] = Form.useForm(), [search, setSearch] = useState(""), [typed, setTyped] = useState(""), timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [returning, setReturning] = useState<any>(null), can = ui.can("buffet.record") && ui.can("stock.adjust"), open = d.run.status === "OPEN", late = open || d.run.status === "CLOSED";
  const options = useBuffetQuery(ui, STOCK, "bmsBuffetStockOptions", { runId: d.run.id, search }, !can || !late);
  const req = [{ required: true, message: T.required }];
  const pick = (v: any) => { const [sku, size] = JSON.parse(v.product); return { runId: d.run.id, sku, size, qty: v.qty, section: v.section, note: v.note }; };
  const done = async (work: Promise<any>) => { if (await act(work)) { form.resetFields(["product", "qty", "note", "reason", "isRefill"]); await options.reload(); } };
  const waste = async () => { const v = await form.validateFields().catch(() => null); if (!v) return; if (!v.reason?.trim()) { form.setFields([{ name: "reason", errors: [T.required] }]); return; } await done(ui.send("wasteStock", { ...pick(v), reason: v.reason })); };
  const [section, setSection] = useState("FOOD");
  return <Space direction="vertical" size="middle" style={{ width: "100%" }}>
    <Alert closable type="info" showIcon message={T.stockHint} />
    {!can && <Typography.Text type="secondary">{T.needAdjust}</Typography.Text>}
    {can && late && <Card size="small"><Form name="bf-stock" form={form} layout="vertical" initialValues={{ section: "FOOD" }} onFinish={v => void done(ui.send("issue", { ...pick(v), isRefill: !!v.isRefill }))}>
      <Row gutter={8}><Col xs={24} md={10}><Form.Item name="product" label={T.product} rules={req} help={options.problem ?? undefined}><Select showSearch filterOption={false} searchValue={typed} loading={options.loading} placeholder={T.searchProduct} notFoundContent={options.loading ? null : T.none}
        onSearch={v => { setTyped(v); clearTimeout(timer.current); timer.current = setTimeout(() => setSearch(v), 300); }} options={(options.data?.products ?? []).map((p: any) => ({ value: JSON.stringify([p.sku, p.size]), label: `${p.name}${p.size === "STD" ? "" : ` ${p.size}`} · ${T.available} ${p.stock} ${p.unit}` }))} /></Form.Item></Col>
        <Col xs={12} md={4}><Form.Item name="qty" label={T.qty} rules={req}><InputNumber min={1} precision={0} style={{ width: "100%" }} /></Form.Item></Col><Col xs={12} md={4}><Form.Item name="section" label={T.section}><Select options={["FOOD", "BEVERAGE"].map(k => ({ value: k, label: ui.label(k) }))} /></Form.Item></Col>
        <Col xs={24} md={6}><Form.Item name="note" label={T.note}><Input maxLength={500} /></Form.Item></Col><Col xs={24} md={10}><Form.Item name="reason" label={`${T.reason} (${T.wasteStock})`}><Input maxLength={300} /></Form.Item></Col><Col xs={24} md={6}><Form.Item name="isRefill" valuePropName="checked" label=" "><Checkbox>{T.isRefill}</Checkbox></Form.Item></Col></Row>
      <Space wrap>{open && <Button type="primary" htmlType="submit" loading={ui.busy === "issue"}>{T.issue}</Button>}<Button danger loading={ui.busy === "wasteStock"} onClick={() => void waste()}>{T.wasteStock}</Button></Space>
    </Form></Card>}
    <Table size="small" rowKey="id" dataSource={d.links} pagination={false} locale={{ emptyText: T.none }} scroll={{ x: 860 }} columns={[
      { title: T.time, render: (_, l: any) => ui.when(l.createdAt) }, { title: T.type, render: (_, l: any) => <Space size={2} wrap><Tag color={COLOR[l.kind]}>{ui.label(l.kind === "WASTE" ? "STOCK_WASTE" : l.kind)}</Tag>{l.isRefill && <Tag color="cyan">{ui.label("REFILL")}</Tag>}</Space> },
      { title: T.item, render: (_, l: any) => `${l.name}${l.size === "STD" ? "" : ` ${l.size}`}` }, { title: T.qty, render: (_, l: any) => `${l.qty} ${l.unit}` }, ...(d.costHidden ? [] : [{ title: T.value, render: (_: unknown, l: any) => ui.money(l.amount) }]), { title: T.by, dataIndex: "actor" }, { title: T.note, render: (_, l: any) => [l.reason, l.note].filter(Boolean).join(" · ") },
      { title: "", render: (_, l: any) => can && late && l.kind === "ISSUE" ? <Button size="small" onClick={() => { back.resetFields(); setReturning(l); }}>{T.giveBack}</Button> : null }]} />
    {can && late && <Card size="small" title={T.linkTitle}><Typography.Paragraph type="secondary">{T.linkHint}</Typography.Paragraph><Space style={{ marginBottom: 8 }}><span>{T.section}</span><Select size="small" aria-label={T.section} style={{ minWidth: 120 }} value={section} onChange={setSection} options={["FOOD", "BEVERAGE"].map(k => ({ value: k, label: ui.label(k) }))} /></Space>
      <Table size="small" rowKey="id" loading={options.loading} dataSource={options.data?.movements ?? []} pagination={{ pageSize: 10, hideOnSinglePage: true }} locale={{ emptyText: T.noMovements }} scroll={{ x: 640 }} columns={[{ title: T.time, render: (_, m: any) => ui.when(m.createdAt) }, { title: T.item, dataIndex: "name" }, { title: T.qty, dataIndex: "qty" }, { title: T.note, dataIndex: "note" },
        { title: "", render: (_, m: any) => <Button size="small" disabled={!!ui.busy} onClick={() => void done(ui.send("link", { runId: d.run.id, movementId: m.id, section, reason: m.note }))}>{T.link}</Button> }]} /></Card>}
    <Modal open={!!returning} title={T.returnTitle} okText={T.giveBack} cancelText={T.cancel} confirmLoading={ui.busy === "giveBack"} onCancel={() => setReturning(null)} onOk={() => back.submit()}>
      <Form name="bf-return" form={back} layout="vertical" onFinish={async v => { if (await act(ui.send("giveBack", { linkId: returning.id, qty: v.qty, neverServed: true, note: v.note }))) { setReturning(null); void options.reload(); } }}>
        <p>{returning?.name} · {returning?.qty} {returning?.unit}</p><Form.Item name="qty" label={T.qty} rules={req}><InputNumber min={1} max={returning?.qty} precision={0} style={{ width: "100%" }} /></Form.Item><Form.Item name="note" label={T.note}><Input maxLength={500} /></Form.Item>
        <Form.Item name="neverServed" valuePropName="checked" rules={[{ validator: (_, v) => v ? Promise.resolve() : Promise.reject(new Error(T.required)) }]}><Checkbox>{T.neverServed}</Checkbox></Form.Item></Form>
    </Modal>
  </Space>;
}

function LogTab({ ui, ws, d, act }: { ui: BuffetUi; ws: any; d: any; act: (work: Promise<any>) => Promise<boolean> }) {
  const { T } = ui, [form] = Form.useForm(), kind = Form.useWatch("kind", form) ?? "PREPARED", linkId = Form.useWatch("stockLinkId", form), [fixing, setFixing] = useState<any>(null);
  const open = d.run.status === "OPEN", late = open || d.run.status === "CLOSED", can = ui.can("buffet.record") && late, req = [{ required: true, message: T.required }];
  const issues = d.links.filter((l: any) => l.kind === "ISSUE"), linkable = ["LEFTOVER", "WASTE"].includes(kind), guests = kind === "GUESTS";
  const names = [...new Set<string>([...ws.packages.filter((p: any) => d.run.packages.some((x: any) => x.id === p.id)).flatMap((p: any) => p.definition.items.map((i: any) => i.name)), ...d.entries.filter((e: any) => e.kind !== "GUESTS").map((e: any) => e.itemName)])];
  const submit = async (v: any) => {
    const body = { runId: d.run.id, kind: v.kind, qty: String(v.qty), reason: v.reason, note: v.note, occurredAt: v.at ? new Date(`${v.at}:00+07:00`).toISOString() : null, ...(guests ? { tierKind: v.tierKind } : linkable && v.stockLinkId ? { stockLinkId: v.stockLinkId } : { itemName: v.itemName?.[0] ?? v.itemName, unit: v.unit, recipeId: v.recipeId }),
      ...(fixing ? { replacesId: fixing.id, voidReason: v.voidReason } : {}) };
    if (await act(ui.send("record", body))) { form.resetFields(); form.setFieldsValue({ kind: v.kind }); setFixing(null); }
  };
  const fix = (e: any) => { form.resetFields(); form.setFieldsValue({ kind: e.kind, qty: Number(e.qty), unit: e.unit, itemName: e.kind === "GUESTS" ? undefined : [e.itemName], stockLinkId: e.stockLinkId ?? undefined, recipeId: e.recipeId ?? undefined, tierKind: e.tierKind ?? undefined, reason: e.reason, note: e.note }); setFixing(e); };
  const cancel = (e: any) => { let reason = ""; Modal.confirm({ title: T.voidEntry, okText: T.voidEntry, cancelText: T.cancel, content: <Input.TextArea aria-label={T.reason} placeholder={T.reason} maxLength={300} onChange={x => { reason = x.target.value; }} />,
    onOk: async () => { if (reason.trim().length < 3) { message.warning(`${T.reason}: ${T.required}`); return Promise.reject(); } if (!(await act(ui.send("voidEntry", { runId: d.run.id, entryId: e.id, reason })))) return Promise.reject(); } }); };
  return <Space direction="vertical" size="middle" style={{ width: "100%" }}>
    <Alert closable type="info" showIcon message={T.logHint} />
    {can && <Card size="small"><Form name="bf-log" form={form} layout="vertical" initialValues={{ kind: open ? "PREPARED" : "LEFTOVER" }} onFinish={submit}>
      {fixing && <Alert closable type="warning" showIcon message={T.correcting} action={<Button size="small" onClick={() => { form.resetFields(); setFixing(null); }}>{T.cancel}</Button>} style={{ marginBottom: 12 }} />}
      <Row gutter={8}><Col xs={24} md={6}><Form.Item name="kind" label={T.entryKind}><Select disabled={!!fixing} options={STEPS.filter(k => open || ["LEFTOVER", "WASTE", "GUESTS"].includes(k) || k === fixing?.kind).map(k => ({ value: k, label: ui.label(k) }))} /></Form.Item></Col>
        {guests ? <Col xs={12} md={6}><Form.Item name="tierKind" label={T.guestType} rules={req}><Select options={["ADULT", "CHILD", "SENIOR", "OTHER"].map(k => ({ value: k, label: ui.label(k) }))} /></Form.Item></Col> : <>
          {linkable && <Col xs={24} md={9}><Form.Item name="stockLinkId" label={T.fromIssue}><Select allowClear placeholder={T.notLinked} options={issues.map((l: any) => ({ value: l.id, label: `${l.name} · ${l.qty} ${l.unit} · ${ui.when(l.createdAt)}` }))} /></Form.Item></Col>}
          {!(linkable && linkId) && <><Col xs={24} md={8}><Form.Item name="itemName" label={T.itemName} rules={req}><Select mode="tags" maxCount={1} options={names.map(n => ({ value: n, label: n }))} /></Form.Item></Col><Col xs={12} md={4}><Form.Item name="unit" label={T.unit} rules={req}><Input maxLength={30} /></Form.Item></Col>
            <Col xs={24} md={6}><Form.Item name="recipeId" label={T.recipe}><Select allowClear showSearch optionFilterProp="label" placeholder={T.noRecipe} options={ws.recipes.map((x: any) => ({ value: x.id, label: `${x.name} · v${x.version}` }))} onChange={id => { const x = ws.recipes.find((y: any) => y.id === id); if (x) form.setFieldValue("unit", x.unit); }} /></Form.Item></Col></>}</>}
        <Col xs={12} md={4}><Form.Item name="qty" label={T.qty} rules={req}><InputNumber min={0.001} precision={guests || (linkable && linkId) ? 0 : 3} style={{ width: "100%" }} /></Form.Item></Col><Col xs={24} md={6}><Form.Item name="at" label={T.time}><Input type="datetime-local" /></Form.Item></Col>
        <Col xs={24} md={6}><Form.Item name="reason" label={T.reason} rules={kind === "WASTE" ? req : []}><Input maxLength={300} /></Form.Item></Col><Col xs={24} md={6}><Form.Item name="note" label={T.note} rules={guests ? req : []}><Input maxLength={500} /></Form.Item></Col>{fixing && <Col xs={24} md={6}><Form.Item name="voidReason" label={T.changeNote} rules={[{ required: true, min: 3, message: T.required }]}><Input maxLength={300} /></Form.Item></Col>}</Row>
      <Button type="primary" htmlType="submit" loading={ui.busy === "record"}>{T.record}</Button></Form></Card>}
    <Table size="small" rowKey="id" dataSource={d.entries} pagination={false} locale={{ emptyText: T.none }} scroll={{ x: 900 }} columns={[
      { title: T.time, render: (_, e: any) => ui.when(e.occurredAt) }, { title: T.entryKind, render: (_, e: any) => <Tag color={COLOR[e.kind]}>{ui.label(e.kind)}</Tag> }, { title: T.item, render: (_, e: any) => <Typography.Text delete={e.status === "VOID"}>{e.kind === "GUESTS" ? ui.label(e.tierKind) : `${e.itemName}${e.recipeVersion ? ` · v${e.recipeVersion}` : ""}`}</Typography.Text> },
      { title: T.qty, render: (_, e: any) => `${Number(e.qty).toLocaleString(ui.locale)} ${e.kind === "GUESTS" ? T.people : e.unit}` }, ...(d.costHidden ? [] : [{ title: T.value, render: (_: unknown, e: any) => !["LEFTOVER", "WASTE"].includes(e.kind) ? "—" : e.value != null ? ui.money(e.value) : e.estimatedUnitCost != null ? `≈ ${ui.money(String(Number(e.qty) * Number(e.estimatedUnitCost)))} (${T.estimateShort})` : T.unknown }]),
      { title: T.by, dataIndex: "actor" }, { title: T.note, render: (_, e: any) => [e.reason, e.note, e.status === "VOID" && `${ui.label("VOID")}: ${e.voidReason}`].filter(Boolean).join(" · ") }, { title: "", render: (_, e: any) => can && e.status === "ACTIVE" ? <Space><Button size="small" onClick={() => fix(e)}>{T.correct}</Button><Button size="small" danger onClick={() => cancel(e)}>{T.voidEntry}</Button></Space> : null }]} />
  </Space>;
}

function ResultTab({ ui, ws, d }: { ui: BuffetUi; ws: any; d: any }) {
  const { T } = ui, r = d.result;
  if (!r) return <Empty description={T.needReport} />;
  const box = (title: string, rows: Array<[string, string]>) => <Descriptions bordered size="small" title={title} column={{ xs: 1, md: 2 }} items={rows.map(([label, children]) => ({ key: label, label, children }))} />;
  return <Space direction="vertical" size="middle" style={{ width: "100%" }}>
    {r.issues.length > 0 && <Alert closable type="warning" showIcon message={T.incomplete} description={ui.issues(r.issues)} />}
    {box(T.actual, [[T.guestsTotal, `${r.guests.total}${r.guests.withoutSale ? ` (${T.noBill} ${r.guests.withoutSale})` : ""}`], [`${T.adults} / ${T.children}`, `${r.guests.byTier.ADULT} / ${r.guests.byTier.CHILD}`], ...(r.guests.onOpenBills ? [[T.onOpen, String(r.guests.onOpenBills)] as [string, string]] : []), [T.sales, ui.money(r.revenue.totalExVat)], [T.surchargeRev, ui.money(r.revenue.surchargeExVat)], [T.revenuePerGuest, r.guests.pos ? ui.money(r.revenue.perPayingGuest) : "—"],
      [T.actualCost, r.actual.cost == null ? `${T.unknown} (${T.knownPart} ${ui.money(r.actual.knownCost)})` : ui.money(r.actual.cost)], [T.foodCost, ui.money(r.actual.foodCost)], [T.beverageCost, ui.money(r.actual.beverageCost)], [T.costPerGuest, r.guests.total ? ui.money(r.actual.costPerGuest) : "—"], [T.foodCostPct, ui.pct(r.actual.foodCostPct)], [T.contribution, ui.money(r.actual.contribution)]])}
    {box(`${T.waste} · ${T.wasteHint}`, [[T.waste, ui.money(r.waste.total)], [T.stockWaste, ui.money(r.waste.stockWaste)], [T.thrown, ui.money(r.waste.thrownAfterService)], [T.leftover, ui.money(r.waste.leftover)], ...(r.waste.estimatedUnlinked ? [[`${T.unlinkedEstimate} (${T.estimate})`, ui.money(r.waste.estimatedUnlinked)] as [string, string]] : [])])}
    {r.plan ? box(T.plannedVsActual, [[`${T.plannedCost} (${T.estimate})`, ui.money(r.plan.plannedCost)], [`${T.planAtGuests} (${T.estimate})`, ui.money(r.plan.costAtActualGuests)], [T.variance, ui.money(r.plan.costVariance)], [T.volumeVar, ui.money(r.plan.guestVolumeVariance)], [T.perGuestVar, ui.money(r.plan.costPerGuestVariance)]]) : <Typography.Text type="secondary">{T.plannedVsActual}: {T.noPlan}</Typography.Text>}
    <Typography.Text type="secondary">{T.allocatedHint}</Typography.Text>
    <Table size="small" rowKey="packageId" dataSource={r.packages} pagination={false} locale={{ emptyText: T.none }} scroll={{ x: 640 }} columns={[{ title: T.package, render: (_, p: any) => ui.packageName(ws, p) }, { title: T.guests, dataIndex: "guests" }, { title: T.sales, render: (_, p: any) => ui.money(p.revenueExVat) }, { title: T.allocated, render: (_, p: any) => ui.money(p.allocatedCost) }, { title: T.contribution, render: (_, p: any) => ui.money(p.contribution) }, { title: T.foodCostPct, render: (_, p: any) => ui.pct(p.foodCostPct) }]} />
  </Space>;
}

function RoundDetail({ ui, ws, runId, onClose, onChanged }: { ui: BuffetUi; ws: any; runId: string; onClose: () => void; onChanged: () => void }) {
  const { T, L } = ui, q = useBuffetQuery(ui, RUN, "bmsBuffetRun", { runId }), d = q.data;
  const act = async (work: Promise<any>) => { const ok = !!(await work); if (ok) { await q.reload(); onChanged(); } return ok; };
  const move = (action: string, title: string, content: string) => { let reason = ""; Modal.confirm({ title, okText: title, cancelText: T.cancel, content: <Space direction="vertical" style={{ width: "100%" }}><span>{content}</span>{action === "VOID" && <Input aria-label={T.reason} placeholder={T.reason} maxLength={300} onChange={e => { reason = e.target.value; }} />}</Space>,
    onOk: async () => { if (action === "VOID" && reason.trim().length < 3) { message.warning(`${T.reason}: ${T.required}`); return Promise.reject(); } await act(ui.send("moveRun", { runId, expectedVersion: d.run.version, action, reason, confirmed: true })); } }); };
  const manage = ui.can("buffet.manage"), s = d?.run.status;
  return <Drawer open width="min(1180px, 100vw)" onClose={onClose} title={d ? <Space wrap>{d.run.title}<Tag color={COLOR[s]}>{ui.label(s)}</Tag></Space> : T.tabRounds}>
    <Loadable ui={ui} q={q}>{d && <Space direction="vertical" size="middle" style={{ width: "100%" }}>
      <Typography.Text>{d.run.serviceDate} · {d.run.locationName} · {d.run.packages.map((p: any) => `${L === "en" && p.nameEn || p.name} v${p.version}`).join(", ")}{d.run.plannedGuests ? ` · ${T.plannedGuests} ${d.run.plannedGuests}` : ""}{d.run.planTitle ? ` · ${T.plan}: ${d.run.planTitle} v${d.run.planVersion}` : ""}{d.run.voidReason ? ` · ${d.run.voidReason}` : ""}</Typography.Text>
      <Space wrap>{manage && s === "OPEN" && <Button type="primary" onClick={() => move("CLOSE", T.close, T.closeConfirm)}>{T.close}</Button>}{manage && s === "CLOSED" && <><Button type="primary" onClick={() => move("FINALIZE", T.finalize, T.finalizeConfirm)}>{T.finalize}</Button><Button onClick={() => move("REOPEN", T.reopen, T.reopenConfirm)}>{T.reopen}</Button></>}
        {manage && (s === "OPEN" || s === "CLOSED") && !d.links.length && <Button danger onClick={() => move("VOID", T.void, T.voidConfirm)}>{T.void}</Button>}<Button onClick={() => void q.reload()} loading={q.loading}>{T.reload}</Button>{d.result && <ExportButtons ui={ui} query={{ type: "run", id: runId }} />}</Space>
      <Tabs items={[{ key: "stock", label: T.subStock, children: <StockTab ui={ui} d={d} act={act} /> }, { key: "log", label: T.subLog, children: <LogTab ui={ui} ws={ws} d={d} act={act} /> }, ...(ui.can("buffet.view") ? [{ key: "result", label: T.subResult, children: <ResultTab ui={ui} ws={ws} d={d} /> }] : [])]} />
    </Space>}</Loadable>
  </Drawer>;
}

export default function BuffetRounds({ ui, ws }: { ui: BuffetUi; ws: any }) {
  const { T, L } = ui, today = bangkokDateKey(), [form] = Form.useForm(), [opening, setOpening] = useState(false), [selected, setSelected] = useState<string | null>(null);
  const [filter, setFilter] = useState({ from: new Date(Date.parse(`${today}T00:00:00Z`) - 6 * 86_400_000).toISOString().slice(0, 10), to: today, locationId: null as string | null });
  const q = useBuffetQuery(ui, RUNS, "bmsBuffetRuns", { filter }), active = ws.packages.filter((p: any) => p.status === "ACTIVE"), req = [{ required: true, message: T.required }];
  const chosen = Form.useWatch("packageIds", form) ?? [], branch = Form.useWatch("locationId", form);
  const patch = (next: Partial<typeof filter>) => setFilter(now => ({ ...now, ...next }));
  return <Space direction="vertical" size="middle" style={{ width: "100%" }}>
    <Row gutter={[8, 8]} align="bottom"><Col xs={12} md={4}><label>{T.from}<Input type="date" value={filter.from} max={filter.to} onChange={e => e.target.value && patch({ from: e.target.value })} /></label></Col><Col xs={12} md={4}><label>{T.to}<Input type="date" value={filter.to} min={filter.from} onChange={e => e.target.value && patch({ to: e.target.value })} /></label></Col>
      <Col xs={24} md={6}><Select aria-label={T.branch} style={{ width: "100%" }} value={filter.locationId ?? ""} onChange={v => patch({ locationId: v || null })} options={[{ value: "", label: T.allBranches }, ...ws.locations.map((l: any) => ({ value: l.id, label: l.name }))]} /></Col>
      <Col xs={24} md={10}><Space wrap>{ui.can("buffet.manage") && <Button type="primary" disabled={!active.length} onClick={() => { form.resetFields(); form.setFieldsValue({ serviceDate: today, locationId: ws.locations.length === 1 ? ws.locations[0].id : undefined, packageIds: active.length === 1 ? [active[0].id] : [] }); setOpening(true); }}>{T.openRound}</Button>}<Button onClick={() => void q.reload()} loading={q.loading}>{T.reload}</Button></Space></Col></Row>
    {!active.length && <Alert closable type="info" showIcon message={T.noActive} />}
    <Loadable ui={ui} q={q}><Space direction="vertical" style={{ width: "100%" }}>{q.data?.truncated && <Alert closable type="warning" showIcon message={T.truncated} />}
      {!q.data?.runs.length ? <Empty description={T.noRounds} /> : <Table size="small" rowKey="id" dataSource={q.data.runs} pagination={{ pageSize: 20, hideOnSinglePage: true }} scroll={{ x: 760 }} columns={[{ title: T.date, dataIndex: "serviceDate" }, { title: T.roundName, dataIndex: "title" }, { title: T.branch, dataIndex: "locationName" }, { title: T.package, render: (_, r: any) => r.packages.map((p: any) => L === "en" && p.nameEn || p.name).join(", ") },
        { title: T.status, render: (_, r: any) => <Tag color={COLOR[r.status]}>{ui.label(r.status)}</Tag> }, { title: "", render: (_, r: any) => <Button size="small" onClick={() => setSelected(r.id)}>{T.open}</Button> }]} />}</Space></Loadable>
    {selected && <RoundDetail key={selected} ui={ui} ws={ws} runId={selected} onClose={() => setSelected(null)} onChanged={() => void q.reload()} />}
    <Modal open={opening} title={T.openRound} okText={T.openRound} cancelText={T.cancel} confirmLoading={ui.busy === "openRun"} onCancel={() => setOpening(false)} onOk={() => form.submit()}>
      <Form name="bf-round" form={form} layout="vertical" onFinish={async v => { const r = await ui.send("openRun", { ...v, planId: v.planId ?? null }); if (r) { setOpening(false); await q.reload(); setSelected(r.runId); } }}>
        <Form.Item name="title" label={T.roundName} rules={req} extra={T.roundNameHint}><Input maxLength={80} /></Form.Item><Row gutter={8}><Col span={12}><Form.Item name="serviceDate" label={T.date} rules={req}><Input type="date" /></Form.Item></Col><Col span={12}><Form.Item name="plannedGuests" label={T.plannedGuests}><InputNumber min={1} max={100000} style={{ width: "100%" }} /></Form.Item></Col></Row>
        <Form.Item name="locationId" label={T.branch} rules={req}><Select options={ws.locations.map((l: any) => ({ value: l.id, label: l.name }))} /></Form.Item><Form.Item name="packageIds" label={T.package} rules={req}><Select mode="multiple" optionFilterProp="label" options={active.map((p: any) => ({ value: p.id, label: L === "en" && p.nameEn || p.name }))} /></Form.Item>
        <Form.Item name="planId" label={T.plan}><Select allowClear placeholder={T.noPlan} options={ws.plans.filter((p: any) => chosen.includes(p.packageId) && (!p.locationId || p.locationId === branch)).map((p: any) => ({ value: p.id, label: `${p.title} · v${p.version}` }))} /></Form.Item></Form>
    </Modal>
  </Space>;
}
