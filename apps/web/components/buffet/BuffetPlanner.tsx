"use client";
import { gql } from "@apollo/client";
import { Alert, Button, Card, Col, Descriptions, Divider, Empty, Form, Input, InputNumber, Modal, Row, Select, Space, Table, Tag, Typography, message } from "antd";
import { useState } from "react";
import { operatorMessage } from "@/lib/operatorMessage";
import { ExportButtons, type BuffetUi } from "./shared";

const PREVIEW = gql`query BuffetPlanPreview($input:JSON!,$locationId:ID){bmsBuffetPlanPreview(input:$input,locationId:$locationId){status field data}}`;
const PRICE = gql`query BuffetPricePreview($input:JSON!){bmsBuffetPricePreview(input:$input){status field data}}`;
const COSTS = ["LABOR", "GAS", "ELECTRICITY", "RENT", "OTHER"];
const bps = (v: unknown, fallback: number) => Math.round(Number(v ?? fallback) * 100);
const str = (v: unknown) => v == null || v === "" ? null : String(v);

const toPlan = (v: any) => ({
  costBasis: v.costBasis, tiers: v.tiers.map((t: any) => ({ code: t.code, label: t.label, kind: t.kind, mixBps: bps(t.mix, 0), consumptionBps: bps(t.consumption, 100) })),
  items: (v.items ?? []).map((i: any) => ({ name: i.name, section: i.section, recipeId: i.recipeId ?? null, unit: i.unit, unitCost: i.recipeId ? null : str(i.unitCost), costNote: i.costNote, portionQty: str(i.portionQty), takeRateBps: bps(i.take, 100),
    trimBefore: str(i.trimBefore), trimAfter: str(i.trimAfter), refillBps: bps(i.refill, 0), leftoverBps: bps(i.leftover, 0), wasteBps: bps(i.waste, 0) })),
  ...Object.fromEntries((["perGuestCosts", "perRoundCosts"] as const).map(k => [k, (v[k] ?? []).map((c: any) => ({ ...c, amount: str(c.amount) }))])),
  surcharge: v.surchargeRevenue == null ? null : { revenuePerGuest: str(v.surchargeRevenue), costPerGuest: str(v.surchargeCost) },
  guestCounts: String(v.guestCounts ?? "").split(/[\s,]+/).filter(Boolean).map(Number),
  priceScenarios: (v.scenarios ?? []).map((s: any) => ({ label: s.label, prices: Object.fromEntries(v.tiers.map((t: any) => [t.code, str(s.prices?.[t.code])])), promo: s.group && s.pay ? { group: s.group, pay: s.pay, shareBps: bps(s.share, 100) } : null })),
  targetFoodCostBps: v.targetPct == null ? null : bps(v.targetPct, 0), targetProfitPerRound: str(v.targetProfit),
});
const fromPlan = (p: any) => ({
  costBasis: p.costBasis, tiers: p.tiers.map((t: any) => ({ ...t, mix: t.mixBps / 100, consumption: t.consumptionBps / 100 })),
  items: p.items.map((i: any) => ({ ...i, unitCost: i.recipeId ? undefined : i.unitCost, take: i.takeRateBps / 100, refill: i.refillBps / 100, leftover: i.leftoverBps / 100, waste: i.wasteBps / 100 })),
  perGuestCosts: p.perGuestCosts, perRoundCosts: p.perRoundCosts, surchargeRevenue: p.surcharge?.revenuePerGuest, surchargeCost: p.surcharge?.costPerGuest, guestCounts: p.guestCounts.join(", "),
  scenarios: p.priceScenarios.map((s: any) => ({ label: s.label, prices: s.prices, group: s.promo?.group, pay: s.promo?.pay, share: s.promo ? s.promo.shareBps / 100 : undefined })),
  targetPct: p.targetFoodCostBps == null ? undefined : p.targetFoodCostBps / 100, targetProfit: p.targetProfitPerRound,
});

function PublishPrice({ ui, ws, pack, reload }: { ui: BuffetUi; ws: any; pack: any; reload: () => Promise<void> }) {
  const { T, L } = ui, [form] = Form.useForm(), mode = Form.useWatch("mode", form), [seen, setSeen] = useState<any>(null), [open, setOpen] = useState(false), [loading, setLoading] = useState(false);
  const input = (v: any) => ({ packageId: pack.id, tierCode: v.tierCode, mode: v.mode, price: str(v.price), group: v.group, pay: v.pay, locationId: v.mode === "BASE" ? null : v.locationId ?? null,
    startsAt: v.startsAt ? new Date(`${v.startsAt}:00+07:00`).toISOString() : null, endsAt: v.endsAt ? new Date(`${v.endsAt}:00+07:00`).toISOString() : null });
  const look = async (v: any) => {
    setLoading(true);
    try { const r = (await ui.client.query({ query: PRICE, variables: { input: input(v) }, fetchPolicy: "network-only" })).data.bmsBuffetPricePreview;
      if (r.status === "OK") setSeen({ ...r.data, input: input(v) }); else { setSeen(null); message.error(ui.reject(r)); } }
    catch (e) { message.error(operatorMessage(e, ui.t)); } finally { setLoading(false); }
  };
  const p = seen?.preview, req = [{ required: true, message: T.required }];
  return <>
    <Button onClick={() => { form.resetFields(); form.setFieldsValue({ tierCode: pack.definition.tiers[0].code, mode: ws.allBranches ? "BASE" : "BRANCH" }); setSeen(null); setOpen(true); }}>{T.publish}</Button>
    <Modal open={open} title={`${T.publish} · ${pack.name}`} onCancel={() => setOpen(false)} okText={seen ? T.publishConfirm : T.preview} cancelText={T.cancel} confirmLoading={loading || ui.busy === "publishPrice"}
      onOk={async () => { if (!seen) { form.submit(); return; } if (await ui.send("publishPrice", { ...seen.input, fingerprint: seen.fingerprint, confirmed: true }, T.published)) { setOpen(false); await reload(); } else setSeen(null); }}>
      <Typography.Paragraph type="secondary">{T.publishIntro}</Typography.Paragraph>
      <Form name="bf-price" form={form} layout="vertical" onFinish={look} onValuesChange={() => setSeen(null)}>
        <Form.Item name="tierCode" label={T.guestType} rules={req}><Select options={pack.definition.tiers.map((t: any) => ({ value: t.code, label: L === "en" && t.labelEn || t.label }))} /></Form.Item>
        <Form.Item name="mode" label={T.mode} rules={req}><Select options={(ws.allBranches ? ["BASE", "BRANCH", "WINDOW", "PROMOTION"] as const : ["BRANCH", "WINDOW", "PROMOTION"] as const).map(m => ({ value: m, label: T[m] }))} /></Form.Item>
        {mode !== "BASE" && <Form.Item name="locationId" label={T.branch} rules={mode === "PROMOTION" && ws.allBranches ? [] : req}><Select allowClear placeholder={mode === "PROMOTION" ? T.allBranches : undefined} options={ws.locations.map((l: any) => ({ value: l.id, label: l.name }))} /></Form.Item>}
        {mode === "PROMOTION" ? <Space><Form.Item name="group" label={T.promoCome} rules={req}><InputNumber min={2} max={100} /></Form.Item><Form.Item name="pay" label={T.promoPay} rules={req}><InputNumber min={1} max={99} /></Form.Item></Space>
          : <Form.Item name="price" label={`${T.next} (${T.baht})`} rules={req}><InputNumber min={0.01} precision={2} style={{ width: "100%" }} /></Form.Item>}
        {(mode === "WINDOW" || mode === "PROMOTION") && <Space wrap><Form.Item name="startsAt" label={T.startsAt} rules={mode === "WINDOW" ? req : []}><Input type="datetime-local" /></Form.Item><Form.Item name="endsAt" label={T.endsAt}><Input type="datetime-local" /></Form.Item></Space>}
      </Form>
      {p && <Descriptions bordered size="small" column={1} items={[{ key: "n", label: T.now, children: p.currentPrice == null ? T.noPrice : `฿${ui.money(p.currentPrice)}` }, { key: "x", label: p.promotion ? T.PROMOTION : T.next, children: p.promotion ? `${T.promoCome} ${p.promotion.group} ${T.promoPay} ${p.promotion.pay}` : `฿${ui.money(p.newPrice)}` },
        { key: "e", label: T.existing, children: `${p.branchOverrides} / ${p.activeWindows} / ${p.activePromotions}` }, ...(p.alsoAffects.length ? [{ key: "a", label: T.alsoAffects, children: p.alsoAffects.join(", ") }] : [])]} />}
    </Modal>
  </>;
}

export function PlanResult({ ui, r, tierName }: { ui: BuffetUi; r: any; tierName: (t: any) => string }) {
  const { T } = ui, breakEven = (s: any) => s.breakEvenStatus === "NEVER" ? T.never : s.breakEvenGuests == null ? T.unknown : `${s.breakEvenGuests} ${T.people}`;
  const suggest = (s: any) => s ? `${ui.money(s.averagePrice)}${s.tiers.length > 1 ? ` (${s.tiers.map((t: any) => `${tierName(t)} ${ui.money(t.price)}`).join(", ")})` : ""}` : T.notReachable;
  return <Card size="small" title={<Space wrap>{T.result}<Tag color="gold">{T.estimate}</Tag><Tag color={r.status === "COMPLETE" ? "green" : "gold"}>{ui.label(r.status)}</Tag></Space>}><Space direction="vertical" style={{ width: "100%" }} size="middle">
    {r.issues.length > 0 && <Alert closable type="warning" showIcon message={ui.issues(r.issues)} />}
    <Descriptions bordered size="small" column={{ xs: 1, sm: 2, lg: 3 }} items={[[T.foodPer, r.perGuest.foodCost], [T.beveragePer, r.perGuest.beverageCost], [T.ingredientPer, r.perGuest.ingredientCost], [T.variablePer, r.perGuest.totalVariableCost], [T.fixedRound, r.fixedPerRound]].map(([label, v]) => ({ key: String(label), label, children: ui.money(v as string) }))} />
    {r.scenarios.map((s: any) => <div key={s.label}><Space wrap><b>{s.label}</b><span>{T.avgPrice} ฿{ui.money(s.averagePrice)}</span><span>{T.foodCostPct} {ui.pct(s.foodCostPct)}</span>{s.meetsFoodCostTarget != null && <Tag color={s.meetsFoodCostTarget ? "green" : "red"}>{s.meetsFoodCostTarget ? "≤" : ">"} {T.targetPct}</Tag>}<span>{T.contribution} {ui.money(s.contributionPerGuest)} ({ui.pct(s.contributionPct)})</span><span>{T.breakEven}: {breakEven(s)}</span></Space>
      <Table size="small" rowKey="guests" pagination={false} dataSource={s.byGuests} scroll={{ x: 640 }} columns={[{ title: T.guests, dataIndex: "guests" }, { title: T.sales, render: (_, g: any) => ui.money(g.revenueExVat) }, { title: T.totalCost, render: (_, g: any) => ui.money(g.totalCost) }, { title: T.totalPer, render: (_, g: any) => g.guests ? ui.money(g.costPerGuest) : "—" }, { title: T.profit, render: (_, g: any) => ui.money(g.profit) }, { title: T.profitPer, render: (_, g: any) => g.guests ? ui.money(g.profitPerGuest) : "—" }]} /></div>)}
    {(r.targets.foodCost || r.targets.profit) && <Descriptions bordered size="small" column={1} title={T.suggested} items={[...(r.targets.foodCost ? [{ key: "f", label: T.targetPct, children: suggest(r.targets.foodCost) }] : []), ...(r.targets.profit ?? []).map((x: any) => ({ key: x.guests, label: `${T.targetProfit} · ${x.guests} ${T.people}`, children: suggest(x.suggestion) }))]} />}
    <Table size="small" rowKey={(_, i) => String(i)} pagination={false} dataSource={r.items} locale={{ emptyText: T.none }} scroll={{ x: 640 }} columns={[{ title: T.item, dataIndex: "name" }, { title: T.section, render: (_, i: any) => ui.label(i.section) }, { title: T.unitCost, render: (_, i: any) => i.unitCost == null ? T.unknown : `${i.unitCost} / ${i.unit}` }, { title: T.ingredientPer, render: (_, i: any) => ui.money(i.costPerGuest) }, { title: T.source, render: (_, i: any) => [ui.label(i.costSource), i.recipeVersion && `v${i.recipeVersion}`, i.costNote].filter(Boolean).join(" · ") }]} />
    <Typography.Text type="secondary">{T.assumptions}: {ui.issues(r.assumptions)}</Typography.Text>
  </Space></Card>;
}

export default function BuffetPlanner({ ui, ws, reload }: { ui: BuffetUi; ws: any; reload: () => Promise<void> }) {
  const { T, L } = ui, [form] = Form.useForm(), [packageId, setPackageId] = useState<string | null>(null), [plan, setPlan] = useState<any>(null), [result, setResult] = useState<any>(null), [stale, setStale] = useState(false), [loading, setLoading] = useState(false);
  const pack = ws.packages.find((p: any) => p.id === packageId), tiers = Form.useWatch("tiers", form) ?? [], items = Form.useWatch("items", form) ?? [];
  // The shop writes both names on the package; the plan keeps the Thai one.
  const tierName = (t: any) => (L === "en" && pack?.definition.tiers.find((x: any) => x.code === t?.code)?.labelEn) || t?.label;
  const canSave = ui.can("buffet.manage"), req = [{ required: true, message: T.required }];
  const start = (id: string) => {
    const p = ws.packages.find((x: any) => x.id === id), n = p.definition.tiers.length;
    form.resetFields();
    form.setFieldsValue({ title: p.name, costBasis: "CATALOG", tiers: p.definition.tiers.map((t: any, i: number) => ({ code: t.code, label: L === "en" && t.labelEn || t.label, kind: t.kind, mix: n === 1 ? 100 : i === 0 ? 80 : i === 1 ? 20 : 0, consumption: t.costWeightBps / 100 })),
      items: menu(p), perGuestCosts: [], perRoundCosts: [{ label: ui.label("LABOR"), kind: "LABOR" }], guestCounts: "50, 100, 150, 200",
      scenarios: [{ label: T.now, prices: Object.fromEntries(p.definition.tiers.map((t: any) => [t.code, ws.prices[`${t.sku}|${t.size}`] ?? undefined])) }] });
    setPackageId(id); setPlan(null); setResult(null); setStale(false);
  };
  const menu = (p: any) => p.definition.items.map((i: any) => ({ name: i.name, section: i.section, recipeId: i.recipeId ?? undefined, unit: ws.recipes.find((r: any) => r.id === i.recipeId)?.unit ?? "", portionQty: 1, take: 100, refill: 0, leftover: 0, waste: 0 }));
  const load = (id: string) => { const p = ws.plans.find((x: any) => x.id === id); form.resetFields(); form.setFieldsValue({ title: p.title, locationId: p.locationId ?? undefined, ...fromPlan(p.input) }); setPackageId(p.packageId); setPlan(p); setResult(p.result); setStale(false); };
  const calculate = async (v: any) => {
    setLoading(true);
    try { const r = (await ui.client.query({ query: PREVIEW, variables: { input: toPlan(v), locationId: v.locationId ?? null }, fetchPolicy: "network-only" })).data.bmsBuffetPlanPreview;
      if (r.status === "OK") { setResult(r.data.result); setStale(false); } else message.error(ui.reject(r)); }
    catch (e) { message.error(operatorMessage(e, ui.t)); } finally { setLoading(false); }
  };
  const save = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return;
    const done = await ui.send("savePlan", { ...(plan ? { id: plan.id, expectedVersion: plan.version } : {}), packageId, locationId: v.locationId ?? null, title: v.title, plan: toPlan(v) });
    if (done) { setPlan({ id: done.planId, version: done.version }); await calculate(v); await reload(); }
  };
  if (!ws.packages.length) return <Empty description={T.noPackages} />;
  const num = (name: any, label: string, max = 500, md = 3) => <Col xs={8} md={md}><Form.Item name={name} label={label}><InputNumber min={0} max={max} style={{ width: "100%" }} /></Form.Item></Col>;
  const costs = (name: string, title: string) => <><Divider orientation="left">{title}</Divider><Form.List name={name}>{(rows, { add, remove }) => <>{rows.map(r => <Row gutter={8} key={r.key} align="bottom">
    <Col xs={12} md={5}><Form.Item name={[r.name, "kind"]} label={T.type} rules={req}><Select options={COSTS.map(k => ({ value: k, label: ui.label(k) }))} /></Form.Item></Col><Col xs={12} md={6}><Form.Item name={[r.name, "label"]} label={T.item} rules={req}><Input maxLength={80} /></Form.Item></Col>
    <Col xs={10} md={4}><Form.Item name={[r.name, "amount"]} label={T.amount}><InputNumber min={0} precision={2} placeholder={T.unknown} style={{ width: "100%" }} /></Form.Item></Col>
    <Col xs={10} md={7}><Form.Item noStyle shouldUpdate>{({ getFieldValue }) => <Form.Item name={[r.name, "source"]} label={T.source} rules={getFieldValue([name, r.name, "amount"]) == null ? [] : req}><Input maxLength={200} /></Form.Item>}</Form.Item></Col><Col xs={4} md={2}><Form.Item><Button block aria-label={T.remove} onClick={() => remove(r.name)}>×</Button></Form.Item></Col></Row>)}<Button onClick={() => add({ kind: "OTHER" })}>{T.add}</Button></>}</Form.List></>;
  return <Space direction="vertical" size="middle" style={{ width: "100%" }}>
    <Alert closable type="info" showIcon message={T.planIntro} />
    <Row gutter={[8, 8]}>
      <Col xs={24} md={8}><Select style={{ width: "100%" }} aria-label={T.newPlan} placeholder={`${T.newPlan}: ${T.package}`} value={plan ? undefined : packageId ?? undefined} onChange={start} options={ws.packages.filter((p: any) => p.status !== "ARCHIVED").map((p: any) => ({ value: p.id, label: L === "en" && p.nameEn || p.name }))} /></Col>
      <Col xs={24} md={8}><Select style={{ width: "100%" }} aria-label={T.savedPlan} placeholder={T.savedPlan} value={plan?.id} onChange={load} options={ws.plans.map((p: any) => ({ value: p.id, label: `${p.title} · v${p.version}` }))} notFoundContent={T.none} /></Col>
      <Col xs={24} md={8}><Space wrap>{plan && <ExportButtons ui={ui} query={{ type: "plan", id: plan.id }} />}{pack && canSave && ui.can("product.edit") && <PublishPrice key={pack.id} ui={ui} ws={ws} pack={pack} reload={reload} />}</Space></Col>
    </Row>
    {!pack && <Empty description={T.none} />}
    <Form name="bf-plan" form={form} layout="vertical" onFinish={calculate} onValuesChange={() => setStale(true)} style={{ display: pack ? undefined : "none" }} scrollToFirstError>
      <Row gutter={8}><Col xs={24} md={8}><Form.Item name="title" label={T.planTitle} rules={req}><Input maxLength={120} /></Form.Item></Col>
        <Col xs={12} md={8}><Form.Item name="locationId" label={T.branch}><Select allowClear disabled={!!plan} placeholder={T.allBranches} options={ws.locations.map((l: any) => ({ value: l.id, label: l.name }))} /></Form.Item></Col>
        <Col xs={12} md={8}><Form.Item name="costBasis" label={T.costBasis}><Select options={[{ value: "CATALOG", label: T.catalog }, { value: "WEIGHTED_AVERAGE", label: T.average }]} /></Form.Item></Col></Row>
      <Divider orientation="left">{T.guestType}</Divider><Typography.Text type="secondary">{T.mixHint}</Typography.Text>
      <Form.List name="tiers">{rows => <Row gutter={8}>{rows.map(r => <Col xs={24} md={8} key={r.key}><Card size="small" title={tierName(tiers[r.name])}><Form.Item hidden name={[r.name, "code"]}><Input /></Form.Item><Form.Item hidden name={[r.name, "label"]}><Input /></Form.Item><Form.Item hidden name={[r.name, "kind"]}><Input /></Form.Item>
        <Space><Form.Item name={[r.name, "mix"]} label={T.mix} rules={req}><InputNumber min={0} max={100} /></Form.Item><Form.Item name={[r.name, "consumption"]} label={T.consumption} rules={req}><InputNumber min={0} max={500} /></Form.Item></Space></Card></Col>)}</Row>}</Form.List>
      <Divider orientation="left">{T.menu}</Divider>
      <Form.List name="items">{(rows, { add, remove }) => <>{rows.map(r => { const recipe = items[r.name]?.recipeId; return <Card size="small" key={r.key} style={{ marginBottom: 8 }} extra={<Button size="small" onClick={() => remove(r.name)}>{T.remove}</Button>} title={items[r.name]?.name || `${T.item} ${r.name + 1}`}><Row gutter={8}>
        <Col xs={24} md={6}><Form.Item name={[r.name, "name"]} label={T.item} rules={req}><Input maxLength={160} /></Form.Item></Col><Col xs={12} md={4}><Form.Item name={[r.name, "section"]} label={T.section} rules={req}><Select options={["FOOD", "BEVERAGE"].map(k => ({ value: k, label: ui.label(k) }))} /></Form.Item></Col>
        <Col xs={12} md={6}><Form.Item name={[r.name, "recipeId"]} label={T.recipe}><Select allowClear showSearch optionFilterProp="label" placeholder={T.noRecipe} options={ws.recipes.map((x: any) => ({ value: x.id, label: `${x.name} · v${x.version}` }))} onChange={id => { const x = ws.recipes.find((y: any) => y.id === id); if (x) form.setFieldValue(["items", r.name, "unit"], x.unit); }} /></Form.Item></Col>
        {!recipe && <><Col xs={12} md={3}><Form.Item name={[r.name, "unitCost"]} label={T.unitCost}><InputNumber min={0} placeholder={T.unknown} style={{ width: "100%" }} /></Form.Item></Col><Col xs={12} md={5}><Form.Item name={[r.name, "costNote"]} label={T.costNote} rules={items[r.name]?.unitCost == null ? [] : req}><Input maxLength={200} /></Form.Item></Col></>}
        <Col xs={8} md={3}><Form.Item name={[r.name, "unit"]} label={T.unit} rules={req}><Input maxLength={30} /></Form.Item></Col><Col xs={8} md={3}><Form.Item name={[r.name, "portionQty"]} label={T.portion} rules={req}><InputNumber min={0.001} style={{ width: "100%" }} /></Form.Item></Col>
        {num([r.name, "take"], T.take, 100)}{num([r.name, "trimBefore"], T.trimBefore, 100000)}{num([r.name, "trimAfter"], T.trimAfter, 100000)}{num([r.name, "refill"], T.refillPct)}{num([r.name, "leftover"], T.leftoverPct)}{num([r.name, "waste"], T.wastePct)}</Row></Card>; })}
        <Space wrap><Button onClick={() => add({ section: "FOOD", take: 100, portionQty: 1 })}>{T.add}</Button>{pack && !rows.length && <Button onClick={() => { form.setFieldValue("items", menu(pack)); setStale(true); }}>{T.addFromPackage}</Button>}</Space></>}</Form.List>
      {costs("perRoundCosts", T.perRoundCosts)}<Typography.Text type="secondary">{T.costHint}</Typography.Text>{costs("perGuestCosts", T.perGuestCosts)}
      <Divider orientation="left">{T.scenarios}</Divider><Typography.Text type="secondary">{T.scenarioHint}</Typography.Text>
      <Form.List name="scenarios">{(rows, { add, remove }) => <>{rows.map(r => <Row gutter={8} key={r.key} align="bottom"><Col xs={24} md={5}><Form.Item name={[r.name, "label"]} label={T.scenario} rules={req}><Input maxLength={80} /></Form.Item></Col>
        {tiers.map((t: any) => <Col xs={12} md={3} key={t.code}><Form.Item name={[r.name, "prices", t.code]} label={`${T.price} ${tierName(t)}`} rules={req}><InputNumber min={0} precision={2} style={{ width: "100%" }} /></Form.Item></Col>)}
        {num([r.name, "group"], T.promoCome, 100, 2)}{num([r.name, "pay"], T.promoPay, 99, 2)}{num([r.name, "share"], T.promoShare, 100)}<Col xs={6} md={2}><Form.Item><Button block aria-label={T.remove} disabled={rows.length < 2} onClick={() => remove(r.name)}>×</Button></Form.Item></Col></Row>)}<Button disabled={rows.length >= 8} onClick={() => add({ prices: form.getFieldValue(["scenarios", 0, "prices"]) })}>{T.add}</Button></>}</Form.List>
      <Divider /><Row gutter={8}><Col xs={24} md={6}><Form.Item name="guestCounts" label={T.guestCounts} rules={req}><Input /></Form.Item></Col>{[["surchargeRevenue", T.surchargeRevenue], ["surchargeCost", T.surchargeCost], ["targetProfit", T.targetProfit]].map(([n, l]) => <Col xs={12} md={5} key={n}><Form.Item name={n} label={l}><InputNumber min={0} precision={2} style={{ width: "100%" }} /></Form.Item></Col>)}<Col xs={12} md={3}><Form.Item name="targetPct" label={T.targetPct}><InputNumber min={1} max={99} style={{ width: "100%" }} /></Form.Item></Col></Row>
      <Space wrap><Button type="primary" htmlType="submit" loading={loading}>{T.calculate}</Button>{canSave && <Button loading={ui.busy === "savePlan"} onClick={() => void save()}>{T.savePlan}</Button>}</Space>
    </Form>
    {pack && result && <>{stale && <Alert closable type="warning" showIcon message={T.stale} />}<div style={{ opacity: stale ? 0.5 : 1 }}><PlanResult ui={ui} r={result} tierName={tierName} /></div></>}
  </Space>;
}
