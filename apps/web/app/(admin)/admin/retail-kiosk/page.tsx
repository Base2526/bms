"use client";

import { gql, useLazyQuery, useQuery } from "@apollo/client";
import { Alert, Button, Card, Input, Select, Space, Tag, Typography } from "antd";
import { useEffect, useState } from "react";
import { useBmsPermissions } from "@/app/hooks/useBmsPermissions";
import { useI18n } from "@/lib/i18nContext";
import RetailKioskDevices from "@/components/admin/RetailKioskDevices";

const LOCATIONS = gql`query RetailKioskLocations { bmsLocations { id name active } }`;
const PRODUCTS = gql`query RetailKioskProducts($search: String) {
  bmsProducts(search: $search, limit: 30, offset: 0) { items { sku name active } }
}`;
type Product = { sku: string; name: string; active: boolean };
type State = { active: boolean; pendingCount: number; productSkus: string[] };

export default function RetailKioskAdminPage() {
  const { t, lang } = useI18n();
  const { can, loading: permissionLoading } = useBmsPermissions();
  const allowed = can("retail.kiosk.manage");
  const locations = useQuery(LOCATIONS, { skip: !allowed });
  const [searchProducts, products] = useLazyQuery(PRODUCTS, { fetchPolicy: "network-only" });
  const [locationId, setLocationId] = useState("");
  const [search, setSearch] = useState("");
  const [state, setState] = useState<State | null>(null);
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => setUrl(""), [locationId]);
  useEffect(() => {
    setState(null); setError("");
    if (!locationId || !allowed) return;
    const controller = new AbortController();
    void fetch(`/api/bms/retail-kiosk-admin?locationId=${encodeURIComponent(locationId)}`,
      { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || t("admin_retail_kiosk.failed"));
        setState(data as State);
      })
      .catch((cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : t("admin_retail_kiosk.failed")); });
    return () => controller.abort();
  }, [locationId, allowed, revision, t]);

  async function change(body: Record<string, unknown>) {
    if (!locationId || busy || !window.confirm(t("admin_retail_kiosk.confirm"))) return;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/bms/retail-kiosk-admin", { method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...body, locationId, confirmed: true }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || t("admin_retail_kiosk.failed"));
      if (typeof data.token === "string") setUrl(`${window.location.origin}/retail-kiosk/${data.token}`);
      else setUrl("");
      setRevision((value) => value + 1);
    } catch (cause) { setError(cause instanceof Error ? cause.message : t("admin_retail_kiosk.failed")); }
    finally { setBusy(false); }
  }
  if (!permissionLoading && !allowed) return <Alert type="error" showIcon closable message={t("admin_retail_kiosk.no_permission")} />;
  const list: Product[] = products.data?.bmsProducts?.items ?? [];
  return <main style={{ width: "100%", maxWidth: 1080, minWidth: 0, boxSizing: "border-box",
    margin: "0 auto", padding: "clamp(12px,2vw,24px)", display: "grid",
    gridTemplateColumns: "minmax(0,1fr)", gap: 16 }}>
    <Typography.Title level={2}>{t("admin_retail_kiosk.title")}</Typography.Title>
    <Alert type="warning" showIcon closable message={t("admin_retail_kiosk.pilot")} />
    <Select style={{ minWidth: 0 }} aria-label={t("admin_retail_kiosk.branch")} value={locationId || undefined}
      placeholder={t("admin_retail_kiosk.select_branch")} onChange={setLocationId}
      options={(locations.data?.bmsLocations ?? []).filter((row: { active: boolean }) => row.active)
        .map((row: { id: string; name: string }) => ({ value: row.id, label: row.name }))} />
    {error && <Alert type="error" showIcon closable message={error} />}
    {state && <>
      <Card style={{ minWidth: 0 }} title={state.active ? t("admin_retail_kiosk.active") : t("admin_retail_kiosk.inactive")}>
        <p>{t("admin_retail_kiosk.pending")}: {state.pendingCount}</p>
        <Space wrap>
          {!state.active && <Button loading={busy} onClick={() => void change({ action: "issue" })}>{t("admin_retail_kiosk.issue")}</Button>}
          {state.active && <Button loading={busy} onClick={() => void change({ action: "rotate" })}>{t("admin_retail_kiosk.rotate")}</Button>}
          {state.active && <Button danger loading={busy} onClick={() => void change({ action: "disable" })}>{t("admin_retail_kiosk.disable")}</Button>}
        </Space>
        {url && <Alert style={{ marginTop: 16 }} type="info" showIcon closable message={t("admin_retail_kiosk.one_time")}
          description={<Input value={url} readOnly onFocus={(event) => event.target.select()} />} />}
      </Card>
      <RetailKioskDevices locationId={locationId}
        locationName={(locations.data?.bmsLocations ?? []).find((row: { id: string }) => row.id === locationId)?.name ?? null}
        lang={lang} />
      <Card style={{ minWidth: 0 }} title={t("admin_retail_kiosk.selected_products")}>
        <Space wrap>{state.productSkus.map((sku) => <Tag key={sku} closable
          onClose={(event) => { event.preventDefault(); void change({ action: "product", sku, enabled: false }); }}>{sku}</Tag>)}</Space>
        <Space.Compact style={{ display: "flex", marginTop: 16 }}>
          <Input style={{ minWidth: 0 }} value={search} onChange={(event) => setSearch(event.target.value)}
            placeholder={t("admin_retail_kiosk.product_search")}
            onPressEnter={() => void searchProducts({ variables: { search } })} />
          <Button onClick={() => void searchProducts({ variables: { search } })}>{t("admin_retail_kiosk.search")}</Button>
        </Space.Compact>
        <div style={{ display: "grid", gap: 8, marginTop: 12 }}>
          {list.filter((product) => product.active).map((product) => <div key={product.sku}
            style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
            <span>{product.name} · {product.sku}</span>
            <Button size="small" loading={busy} onClick={() => void change({ action: "product",
              sku: product.sku, enabled: !state.productSkus.includes(product.sku) })}>
              {t(state.productSkus.includes(product.sku) ? "admin_retail_kiosk.disable_product" : "admin_retail_kiosk.enable_product")}
            </Button>
          </div>)}
        </div>
      </Card>
    </>}
  </main>;
}
