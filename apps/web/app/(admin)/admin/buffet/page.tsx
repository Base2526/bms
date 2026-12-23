"use client";

// Buffet Costing (10.178). The server computes every figure; this page collects input, shows server results
// and asks for confirmation before anything that changes stock, prices or what the register sells.
import { gql } from "@apollo/client";
import { Card, Empty, Tabs } from "antd";
import { useState } from "react";
import AdminPageHeader from "@/components/admin/AdminPageHeader";
import BuffetOverview from "@/components/buffet/BuffetOverview";
import BuffetPackages from "@/components/buffet/BuffetPackages";
import BuffetPlanner from "@/components/buffet/BuffetPlanner";
import BuffetRounds from "@/components/buffet/BuffetRounds";
import { Loadable, useBuffetQuery, useBuffetUi } from "@/components/buffet/shared";

const WORKSPACE = gql`query BuffetWorkspace($locationId:ID){bmsBuffetWorkspace(locationId:$locationId){status field data}}`;

export default function BuffetPage() {
  const ui = useBuffetUi(), { T, can } = ui;
  const canView = can("buffet.view"), canRecord = can("buffet.record"), allowed = canView || canRecord;
  const ws = useBuffetQuery(ui, WORKSPACE, "bmsBuffetWorkspace", {}, ui.permLoading || !allowed);
  const [tab, setTab] = useState<string | null>(null);
  if (ui.permLoading) return <Card loading />;
  if (!allowed) return <Card title={T.title}><Empty description={T.noAccess} /></Card>;
  const data = ws.data;
  return <div>
    <AdminPageHeader title={T.title} />
    <Loadable ui={ui} q={ws}>
      {data && <Tabs activeKey={tab ?? (canView ? "overview" : "rounds")} onChange={setTab} destroyOnHidden={false} items={[
        ...(canView ? [{ key: "overview", label: T.tabOverview, children: <BuffetOverview ui={ui} ws={data} /> }] : []),
        { key: "rounds", label: T.tabRounds, children: <BuffetRounds ui={ui} ws={data} /> },
        ...(canView ? [
          { key: "packages", label: T.tabPackages, children: <BuffetPackages ui={ui} ws={data} reload={ws.reload} /> },
          { key: "planner", label: T.tabPlanner, children: <BuffetPlanner ui={ui} ws={data} reload={ws.reload} /> },
        ] : []),
      ]} />}
    </Loadable>
  </div>;
}
