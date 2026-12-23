"use client";
import { gql } from "@apollo/client";
import { Alert, Button, Card, Col, Empty, Input, Row, Select, Space, Statistic, Table, Tag, Typography } from "antd";
import { useState } from "react";
import { bangkokDateKey } from "@/lib/date";
import { ExportButtons, Loadable, useBuffetQuery, type BuffetUi } from "./shared";

const REPORT = gql`query BuffetReport($filter:JSON!){bmsBuffetReport(filter:$filter){status field data}}`;

export default function BuffetOverview({ ui, ws }: { ui: BuffetUi; ws: any }) {
  const { T } = ui, today = bangkokDateKey();
  const [filter, setFilter] = useState({ from: `${today.slice(0, 7)}-01`, to: today, locationId: null as string | null, packageId: null as string | null });
  const allowed = ui.can("report.view");
  const q = useBuffetQuery(ui, REPORT, "bmsBuffetReport", { filter }, !allowed);
  if (!allowed) return <Empty description={T.needReport} />;
  const d = q.data, k = d?.totals;
  const patch = (next: Partial<typeof filter>) => setFilter(now => ({ ...now, ...next }));
  const kpi = (title: string, value: string, hint?: string) => <Col xs={12} lg={8} xl={6} key={title}><Card size="small"><Statistic title={title} value={value} valueStyle={{ fontSize: 20, overflowWrap: "anywhere" }} />{hint && <Typography.Text type="secondary" style={{ fontSize: 12 }}>{hint}</Typography.Text>}</Card></Col>;
  const groupTable = (title: string, first: string, rows: any[]) => <Card size="small" title={title} key={title}>
    <Table size="small" rowKey="key" dataSource={rows} pagination={rows.length > 31 ? { pageSize: 31 } : false} scroll={{ x: 1050 }} columns={[
      { title: first, dataIndex: "label", fixed: "left", width: 130 }, { title: `${T.rounds} (${T.roundsHint})`, render: (_, r) => `${r.completeRounds}/${r.rounds}` }, { title: T.guests, dataIndex: "guests" },
      { title: T.sales, render: (_, r) => ui.sum(r.revenue) }, { title: T.actualCost, render: (_, r) => ui.sum(r.cost) }, { title: T.costPerGuest, render: (_, r) => ui.money(r.costPerGuest) },
      { title: T.foodCostPct, render: (_, r) => ui.pct(r.foodCostPct) }, { title: T.contribution, render: (_, r) => ui.sum(r.contribution) }, { title: T.variance, render: (_, r) => ui.sum(r.variance) }]} />
  </Card>;
  const ranking = (title: string, rows: any[]) => <Col xs={24} lg={8} key={title}><Card size="small" title={title}>
    <Table size="small" rowKey={r => `${r.name}|${r.unit}`} dataSource={rows} pagination={false} locale={{ emptyText: T.none }} scroll={{ x: 380 }} columns={[
      { title: T.item, dataIndex: "name" }, { title: T.times, dataIndex: "times" }, { title: T.qty, render: (_, r) => `${r.qty} ${r.unit}` }, { title: T.value, render: (_, r) => ui.sum(r.value) }]} />
  </Card></Col>;
  return <Space direction="vertical" size="middle" style={{ width: "100%" }}>
    <Row gutter={[8, 8]} align="bottom">
      <Col xs={12} md={4}><label>{T.from}<Input type="date" value={filter.from} max={filter.to} onChange={e => e.target.value && patch({ from: e.target.value })} /></label></Col>
      <Col xs={12} md={4}><label>{T.to}<Input type="date" value={filter.to} min={filter.from} onChange={e => e.target.value && patch({ to: e.target.value })} /></label></Col>
      <Col xs={24} md={5}><Select aria-label={T.branch} style={{ width: "100%" }} value={filter.locationId ?? ""} onChange={v => patch({ locationId: v || null })} options={[{ value: "", label: T.allBranches }, ...ws.locations.map((l: any) => ({ value: l.id, label: l.name }))]} /></Col>
      <Col xs={24} md={5}><Select aria-label={T.package} style={{ width: "100%" }} value={filter.packageId ?? ""} onChange={v => patch({ packageId: v || null })} options={[{ value: "", label: T.allPackages }, ...ws.packages.map((p: any) => ({ value: p.id, label: ui.L === "en" && p.nameEn || p.name }))]} /></Col>
      <Col xs={24} md={6}><Space wrap><Button onClick={() => void q.reload()} loading={q.loading}>{T.reload}</Button><ExportButtons ui={ui} query={{ type: "report", ...filter }} /></Space></Col>
    </Row>
    <Loadable ui={ui} q={q}>
      {d && <Space direction="vertical" size="middle" style={{ width: "100%" }}>
        {(d.unlinkedSales.heads > 0 || d.unlinkedSales.revenue.count > 0) && <Alert closable type="warning" showIcon message={T.unlinked} description={`${d.unlinkedSales.heads} ${T.people} · ${ui.sum(d.unlinkedSales.revenue)}`} />}
        {!d.rounds.length ? <Empty description={T.noRounds} /> : <>
          {d.issues.filter((i: string) => i !== "SALES_WITHOUT_ROUND").length > 0 && <Alert closable type="info" showIcon message={T.incomplete} description={ui.issues(d.issues.filter((i: string) => i !== "SALES_WITHOUT_ROUND"))} />}
          <Row gutter={[12, 12]}>
            {kpi(T.sales, ui.sum(k.revenue))}{kpi(T.guests, k.guests.toLocaleString(ui.locale))}{kpi(T.revenuePerGuest, ui.money(k.revenuePerPayingGuest))}{kpi(T.costPerGuest, ui.money(k.costPerGuest))}
            {kpi(T.foodCostPct, ui.pct(k.foodCostPct))}{kpi(T.contribution, ui.sum(k.contribution), T.contributionHint)}{kpi(T.actualCost, ui.sum(k.cost), filter.packageId ? T.allocatedHint : undefined)}{!filter.packageId && kpi(T.waste, ui.sum(k.waste), T.wasteHint)}
          </Row>
          {!filter.packageId && <Card size="small" title={T.plannedVsActual}>
            <Row gutter={[12, 12]}>{([[T.plannedCost, k.plannedCost, T.estimate], [T.planAtGuests, k.costAtActualGuests, T.estimate], [T.actualCost, k.cost, T.actual], [T.variance, k.variance, ""]] as const).map(([name, v, tag]) =>
              <Col xs={24} sm={12} lg={6} key={name}><Space size={4}>{name}{tag && <Tag color={tag === T.actual ? "green" : "gold"}>{tag}</Tag>}</Space><div style={{ fontSize: 18 }}>{ui.sum(v)}</div></Col>)}</Row>
          </Card>}
          {groupTable(T.byDay, T.date, d.byDay)}
          {d.byMonth.length > 1 && groupTable(T.byMonth, T.month, d.byMonth)}
          {d.byBranch.length > 1 && groupTable(T.byBranch, T.branch, d.byBranch)}
          <Card size="small" title={T.byPackage}><Typography.Paragraph type="secondary">{T.allocatedHint}</Typography.Paragraph>
            <Table size="small" rowKey="packageId" dataSource={d.byPackage} pagination={false} locale={{ emptyText: T.none }} scroll={{ x: 700 }} columns={[
              { title: T.package, render: (_, r: any) => ui.packageName(ws, r) }, { title: T.guests, dataIndex: "guests" }, { title: T.sales, render: (_, r: any) => ui.sum(r.revenue) }, { title: T.allocated, render: (_, r: any) => ui.sum(r.allocatedCost) },
              { title: T.contribution, render: (_, r: any) => ui.money(r.contribution) }, { title: T.foodCostPct, render: (_, r: any) => ui.pct(r.foodCostPct) }]} /></Card>
          <Row gutter={[12, 12]}>{ranking(T.refills, d.refills)}{ranking(T.leftovers, d.leftovers)}{ranking(T.wasteItems, d.waste)}</Row>
          <Card size="small" title={T.byRound}><Table size="small" rowKey={(r: any) => r.run.id} dataSource={d.rounds} pagination={{ pageSize: 20, hideOnSinglePage: true }} scroll={{ x: 1000 }} columns={[
            { title: T.date, render: (_, r: any) => r.run.serviceDate }, { title: T.branch, render: (_, r: any) => r.run.locationName }, { title: T.roundName, render: (_, r: any) => r.run.title }, { title: T.guests, dataIndex: "guests" },
            { title: T.sales, render: (_, r: any) => ui.money(r.revenue) }, { title: T.actualCost, render: (_, r: any) => ui.money(r.cost) }, { title: T.contribution, render: (_, r: any) => ui.money(r.contribution) },
            { title: T.variance, render: (_, r: any) => r.hasPlan ? ui.money(r.variance) : T.noPlan }, { title: T.status, render: (_, r: any) => <Space direction="vertical" size={0}><Tag color={r.status === "COMPLETE" ? "green" : "gold"}>{ui.label(r.status)}</Tag>{r.issues.length > 0 && <Typography.Text type="secondary" style={{ fontSize: 12 }}>{ui.issues(r.issues)}</Typography.Text>}</Space> }]} /></Card>
        </>}
      </Space>}
    </Loadable>
  </Space>;
}
