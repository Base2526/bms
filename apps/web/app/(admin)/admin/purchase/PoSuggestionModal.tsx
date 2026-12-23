"use client";

import { gql, useLazyQuery, useMutation, useQuery } from "@apollo/client";
import { Alert, Button, Checkbox, Input, InputNumber, Modal, Select, Space, Table, Typography, message } from "antd";
import { useState } from "react";
import { useI18n } from "@/lib/i18nContext";
import { operatorMessage } from "@/lib/operatorMessage";

const Q_LOCATIONS = gql`query { bmsPoSuggestionLocations { id name active } }`;
const Q_CANDIDATES = gql`query($locationId: ID!, $supplierId: ID!) {
  bmsPoSuggestionCandidates(locationId: $locationId, supplierId: $supplierId)
}`;
const M_PREVIEW = gql`mutation($locationId: ID!, $supplierId: ID!, $items: [BmsPoSuggestionItemInput!]!) {
  bmsPreviewPoSuggestion(locationId: $locationId, supplierId: $supplierId, items: $items)
}`;
const M_CONFIRM = gql`mutation($previewId: ID!, $confirmed: Boolean!) {
  bmsConfirmPoSuggestion(previewId: $previewId, confirmed: $confirmed)
}`;

type Candidate = {
  evidence: {
    sku: string; size: string; name: string; currentStock: number; reservedStock: number;
    usableStock: number; allocatedIncoming: number; soldInWindow: number; confirmedDemand: number;
    leadTimeDays: number; safetyStock: number; suggestedQty: number; classification: string;
  };
  mapping: { supplierSku: string; unitCost: number; minOrderQty: number; baseUnit: string } | null;
  openPoWithoutBranch: number;
  eligible: boolean;
  reason: string | null;
};

export default function PoSuggestionModal({ open, suppliers, onClose, onCreated }: {
  open: boolean;
  suppliers: Array<{ id: string; name: string }>;
  onClose: () => void;
  onCreated: (poId: string) => void;
}) {
  const { t } = useI18n();
  const { data: locations } = useQuery(Q_LOCATIONS, { skip: !open });
  const [loadCandidates, { data: candidateData, loading: loadingCandidates, error: candidateError }] = useLazyQuery(Q_CANDIDATES, { fetchPolicy: "network-only" });
  const [makePreview, { loading: previewing }] = useMutation(M_PREVIEW);
  const [confirm, { loading: confirming }] = useMutation(M_CONFIRM);
  const [locationId, setLocationId] = useState<string | null>(null);
  const [supplierId, setSupplierId] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Record<string, { qty: number; reason: string }>>({});
  const [preview, setPreview] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const candidates: Candidate[] = candidateData?.bmsPoSuggestionCandidates?.candidates ?? [];
  const keyOf = (item: Candidate) => JSON.stringify([item.evidence.sku, item.evidence.size]);
  const reset = () => { setChosen({}); setPreview(null); setError(null); };
  const close = () => { reset(); setLocationId(null); setSupplierId(null); onClose(); };
  const load = async () => {
    reset();
    if (!locationId || !supplierId) return;
    try { await loadCandidates({ variables: { locationId, supplierId } }); }
    catch (e: any) { setError(operatorMessage(e, t, "read")); }
  };
  const previewSelected = async () => {
    if (!locationId || !supplierId) return;
    const items = candidates.filter(item => chosen[keyOf(item)]).map(item => ({
      sku: item.evidence.sku, size: item.evidence.size,
      qty: chosen[keyOf(item)].qty, reason: chosen[keyOf(item)].reason || null,
    }));
    if (!items.length) return;
    try {
      const result = await makePreview({ variables: { locationId, supplierId, items } });
      setPreview(result.data?.bmsPreviewPoSuggestion);
      setError(null);
    } catch (e: any) { setError(operatorMessage(e, t, "write")); }
  };
  const confirmPreview = async () => {
    if (!preview?.id) return;
    try {
      const result = (await confirm({ variables: { previewId: preview.id, confirmed: true } })).data?.bmsConfirmPoSuggestion;
      if (result?.status === "CREATED" && result.poId) {
        message.success(t("admin_purchase.suggestion_created"));
        onCreated(result.poId);
        close();
      } else {
        setPreview(null);
        setError(result?.status === "STALE" || result?.status === "EXPIRED"
          ? t("admin_purchase.suggestion_stale") : operatorMessage(result?.status ?? "", t, "write"));
      }
    } catch (e: any) { setError(operatorMessage(e, t, "write")); }
  };

  return <Modal title={t("admin_purchase.suggestion_title")} open={open} onCancel={close} width={1100}
    footer={<Space wrap>
      <Button onClick={close}>{t("common.cancel")}</Button>
      <Button onClick={previewSelected} loading={previewing} disabled={!Object.keys(chosen).length || Boolean(preview)}>{t("admin_purchase.suggestion_preview")}</Button>
      {preview && <Button type="primary" loading={confirming} onClick={confirmPreview}>{t("admin_purchase.suggestion_confirm")}</Button>}
    </Space>}>
    <Space direction="vertical" style={{ width: "100%" }} size={12}>
      <Alert closable type="info" showIcon message={t("admin_purchase.suggestion_explanation")} />
      <Space wrap>
        <Select style={{ width: 250 }} placeholder={t("admin_purchase.suggestion_branch")}
          value={locationId} onChange={value => { setLocationId(value); reset(); }}
          options={(locations?.bmsPoSuggestionLocations ?? []).map((row: any) => ({ value: row.id, label: row.name }))} />
        <Select showSearch optionFilterProp="label" style={{ width: 250 }} placeholder={t("admin_purchase.suggestion_supplier")}
          value={supplierId} onChange={value => { setSupplierId(value); reset(); }}
          options={suppliers.map(row => ({ value: row.id, label: row.name }))} />
        <Button loading={loadingCandidates} disabled={!locationId || !supplierId} onClick={load}>{t("admin_purchase.suggestion_load")}</Button>
      </Space>
      {(error || candidateError) && <Alert closable type="error" showIcon message={error || operatorMessage(candidateError, t)} />}
      {candidateData?.bmsPoSuggestionCandidates && <>
        <Typography.Text type="secondary">{t("admin_purchase.suggestion_quality")}: {t(candidateData.bmsPoSuggestionCandidates.dataQuality?.status === "SUFFICIENT"
          ? "admin_purchase.suggestion_quality_ok" : "admin_purchase.suggestion_quality_low")}
          {candidateData.bmsPoSuggestionCandidates.truncated ? ` · ${t("admin_purchase.suggestion_truncated")}` : ""}</Typography.Text>
        <Table size="small" rowKey={keyOf} dataSource={candidates} pagination={{ pageSize: 10 }} scroll={{ x: 1300 }}
          columns={[
            { title: "", key: "select", width: 52, render: (_: unknown, item: Candidate) => <Checkbox disabled={!item.eligible || Boolean(preview)}
              checked={Boolean(chosen[keyOf(item)])} onChange={event => {
                setChosen(current => {
                  const next = { ...current };
                  if (event.target.checked) next[keyOf(item)] = { qty: Math.max(item.evidence.suggestedQty, item.mapping?.minOrderQty ?? 1), reason: "" };
                  else delete next[keyOf(item)];
                  return next;
                });
              }} /> },
            { title: t("admin_purchase.suggestion_sku"), key: "sku", width: 170, render: (_: unknown, item: Candidate) => `${item.evidence.sku} / ${item.evidence.size}` },
            { title: t("admin_purchase.suggestion_stock"), key: "stock", width: 125, render: (_: unknown, item: Candidate) => `${item.evidence.usableStock} (${item.evidence.currentStock}−${item.evidence.reservedStock})` },
            { title: t("admin_purchase.suggestion_demand"), key: "demand", width: 125, render: (_: unknown, item: Candidate) => `${item.evidence.soldInWindow} + ${item.evidence.confirmedDemand}` },
            { title: t("admin_purchase.suggestion_incoming"), key: "incoming", width: 150, render: (_: unknown, item: Candidate) => <>{item.evidence.allocatedIncoming}
              {item.openPoWithoutBranch > 0 && <Typography.Text type="warning" style={{ display: "block", fontSize: 12 }}>{t("admin_purchase.suggestion_open_po", { qty: item.openPoWithoutBranch })}</Typography.Text>}</> },
            { title: t("admin_purchase.suggestion_lead_safety"), key: "lead", width: 110, render: (_: unknown, item: Candidate) => `${item.evidence.leadTimeDays} / ${item.evidence.safetyStock}` },
            { title: t("admin_purchase.suggestion_suggested"), key: "suggested", width: 90, render: (_: unknown, item: Candidate) => item.evidence.suggestedQty },
            { title: t("admin_purchase.suggestion_cost"), key: "cost", width: 130, render: (_: unknown, item: Candidate) => item.mapping ? `${item.mapping.unitCost} / ${item.mapping.baseUnit}` : t("admin_purchase.suggestion_unavailable") },
            { title: t("admin_purchase.suggestion_qty"), key: "qty", width: 100, render: (_: unknown, item: Candidate) => chosen[keyOf(item)]
              ? <InputNumber min={item.mapping?.minOrderQty ?? 1} max={100000} precision={0} disabled={Boolean(preview)} value={chosen[keyOf(item)].qty}
                  onChange={value => setChosen(current => ({ ...current, [keyOf(item)]: { ...current[keyOf(item)], qty: Number(value) } }))} /> : "—" },
            { title: t("admin_purchase.suggestion_reason"), key: "reason", width: 220, render: (_: unknown, item: Candidate) => chosen[keyOf(item)]
              ? <Input maxLength={500} disabled={Boolean(preview)} value={chosen[keyOf(item)].reason}
                  onChange={event => setChosen(current => ({ ...current, [keyOf(item)]: { ...current[keyOf(item)], reason: event.target.value } }))} /> : "—" },
          ]} />
      </>}
      {preview && <Alert closable type="warning" showIcon message={t("admin_purchase.suggestion_confirm_warning")}
        description={`${t("admin_purchase.suggestion_total")}: ${Number(preview.total).toLocaleString()} ฿ · ${t("admin_purchase.suggestion_expires")}: ${new Date(preview.expiresAt).toLocaleString()}`} />}
    </Space>
  </Modal>;
}
