"use client";

// Choose a buffet package for the open bill. Every price shown comes from the server; the server prices the
// lines again when they are added and refuses if the total on this screen is out of date.
import { useEffect, useMemo, useRef, useState } from "react";
import { Modal } from "antd";
import { useI18n } from "@/lib/i18nContext";
import styles from "./restaurant.module.css";

type Tier = { code: string; label: string; labelEn: string | null; kind: string; sku: string; size: string; price: number | null };
type Surcharge = { sku: string; size: string; label: string; labelEn: string | null; price: number | null };
export type BuffetCatalog = {
  packages: Array<{ id: string; version: number; name: string; nameEn: string | null; kind: string; diningMinutes: number | null; note: string | null; blocked: string | null; blockedMessage: string | null; tiers: Tier[]; surcharges: Surcharge[] }>;
  rounds: Array<{ id: string; title: string; serviceDate: string; packageIds: string[] }>;
  headSkus: string[];
  onCheck: Array<{ name: string; nameEn: string | null; heads: number; round: string | null; startedAt: string; endsAt: string | null }>;
};
export type BuffetOrder = {
  requestId: string; packageId: string; packageVersion: number; runId?: string; expectedTotal: number;
  heads: Array<{ code: string; qty: number }>; surcharges: Array<{ sku: string; size: string; qty: number }>;
};

const baht = (value: number, locale: string) => value.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function BuffetPicker({ open, catalog, working, onClose, onAdd, getContainer }: {
  open: boolean; catalog: BuffetCatalog; working: boolean; onClose: () => void; onAdd: (order: BuffetOrder) => void; getContainer: () => HTMLElement;
}) {
  const { lang, t } = useI18n();
  const locale = lang === "en" ? "en-US" : "th-TH";
  const [packageId, setPackageId] = useState("");
  const [runId, setRunId] = useState("");
  const [qty, setQty] = useState<Record<string, number>>({});
  const request = useRef({ key: "", id: "" });
  const name = (row: { name?: string; nameEn?: string | null; label?: string; labelEn?: string | null }) =>
    (lang === "en" ? row.nameEn || row.labelEn : null) || row.name || row.label || "";

  const pack = catalog.packages.find((row) => row.id === packageId) ?? null;
  const rounds = useMemo(() => catalog.rounds.filter((round) => round.packageIds.includes(packageId)), [catalog.rounds, packageId]);
  useEffect(() => {
    if (!open) return;
    const usable = catalog.packages.filter((row) => !row.blocked);
    setPackageId(usable.length === 1 ? usable[0].id : "");
    setQty({}); setRunId(""); request.current = { key: "", id: "" };
    // Only when the dialog opens: a background refresh must not clear what the cashier is entering.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const heads = pack?.tiers.map((tier) => ({ code: tier.code, qty: qty[`t:${tier.code}`] ?? 0 })).filter((row) => row.qty) ?? [];
  const extras = pack?.surcharges.map((row) => ({ sku: row.sku, size: row.size, qty: qty[`s:${row.sku}|${row.size}`] ?? 0 })).filter((row) => row.qty) ?? [];
  const total = (pack?.tiers.reduce((sum, tier) => sum + (tier.price ?? 0) * (qty[`t:${tier.code}`] ?? 0), 0) ?? 0)
    + (pack?.surcharges.reduce((sum, row) => sum + (row.price ?? 0) * (qty[`s:${row.sku}|${row.size}`] ?? 0), 0) ?? 0);
  const guests = heads.reduce((sum, row) => sum + row.qty, 0);
  const needsRound = rounds.length > 1 && !runId;
  const ready = Boolean(pack && !pack.blocked && guests && !needsRound);

  function submit() {
    if (!pack || !ready) return;
    const body = { packageId: pack.id, packageVersion: pack.version, heads, surcharges: extras, expectedTotal: Math.round(total * 100) / 100, ...(runId ? { runId } : {}) };
    // The same selection keeps its request id, so pressing again after a lost reply adds nothing twice.
    const key = JSON.stringify(body);
    if (request.current.key !== key) request.current = { key, id: crypto.randomUUID() };
    onAdd({ ...body, requestId: request.current.id });
  }
  const stepper = (key: string, label: string, price: number | null, max: number) => {
    const value = qty[key] ?? 0;
    return <div className={styles.buffetLine} key={key}>
      <span className={styles.sheetRowText}>{label}<small>{price == null ? t("pos_restaurant.buffet_no_price") : `฿${baht(price, locale)}`}</small></span>
      <div className={styles.stepper}>
        <button type="button" aria-label={t("pos_restaurant.buffet_less", { name: label })} disabled={!value || working}
          onClick={() => setQty((now) => ({ ...now, [key]: Math.max(0, (now[key] ?? 0) - 1) }))}>−</button>
        <span className={styles.stepperValue} aria-live="polite">{value}</span>
        <button type="button" aria-label={t("pos_restaurant.buffet_more", { name: label })} disabled={price == null || value >= max || working}
          onClick={() => setQty((now) => ({ ...now, [key]: Math.min(max, (now[key] ?? 0) + 1) }))}>+</button>
      </div>
    </div>;
  };

  return <Modal title={t("pos_restaurant.buffet_title")} open={open} onCancel={onClose} getContainer={getContainer} confirmLoading={working}
    onOk={submit} okText={t("pos_restaurant.buffet_add", { count: guests, total: baht(total, locale) })} okButtonProps={{ disabled: !ready }}
    cancelText={t("pos_restaurant.cancel")}>
    <div className={styles.modalGrid}>
      <div className={styles.buffetPackages} role="group" aria-label={t("pos_restaurant.buffet_choose_package")}>
        {catalog.packages.map((row) => <button key={row.id} type="button" aria-pressed={row.id === packageId} disabled={Boolean(row.blocked) || working}
          className={`${styles.buffetPackage} ${row.id === packageId ? styles.buffetPackageOn : ""}`}
          onClick={() => { setPackageId(row.id); setQty({}); setRunId(""); }}>
          <b>{name(row)}</b>
          <small>{row.blocked ? row.blockedMessage : row.diningMinutes ? t("pos_restaurant.buffet_minutes", { minutes: row.diningMinutes }) : ""}</small>
        </button>)}
      </div>
      {pack && !pack.blocked && <>
        {pack.note && <div className={styles.sheetNote}>{pack.note}</div>}
        {pack.tiers.map((tier) => stepper(`t:${tier.code}`, name(tier), tier.price, 500))}
        {pack.surcharges.length > 0 && <>
          <span className={styles.fieldLabel}>{t("pos_restaurant.buffet_surcharges")}</span>
          {pack.surcharges.map((row) => stepper(`s:${row.sku}|${row.size}`, name(row), row.price, 99))}
        </>}
        {rounds.length > 1 && <label>{t("pos_restaurant.buffet_round")}
          <select value={runId} onChange={(event) => setRunId(event.target.value)}>
            <option value="">{t("pos_restaurant.buffet_choose_round")}</option>
            {rounds.map((round) => <option key={round.id} value={round.id}>{round.title} · {round.serviceDate}</option>)}
          </select>
        </label>}
        <div className={styles.sheetNote}>{rounds.length === 1
          ? t("pos_restaurant.buffet_round_linked", { round: rounds[0].title })
          : rounds.length ? t("pos_restaurant.buffet_choose_round") : t("pos_restaurant.buffet_no_round")}</div>
      </>}
    </div>
  </Modal>;
}
