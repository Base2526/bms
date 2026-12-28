"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useI18n } from "@/lib/i18nContext";
import styles from "../uiJourneys.module.css";

type BundleAsset = { path: string; mime: string; sha256: string; base64: string };
type Bundle = { manifest: { flowId: string; title: string; revision: string; tenantScope: string; privacyClassification: string; reviewer: string; captureContext: { platform: string; device: string; locales: string[]; viewports: string[]; themes: string[] } }; assets: BundleAsset[]; confirm: boolean; inspectedPixels: boolean };
type Review = { id: string; title: string; flow_id: string; source_revision: string };

export default function UiJourneyImportPage() {
  const { t } = useI18n();
  const [bundle, setBundle] = useState<Bundle | null>(null);
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);
  const [publishedId, setPublishedId] = useState("");
  const [reviews, setReviews] = useState<Review[]>([]);
  const refresh = () => fetch("/api/admin/ui-journeys", { cache: "no-store" })
    .then(response => { if (!response.ok) throw new Error(); return response.json(); })
    .then(data => setReviews(Array.isArray(data.reviews) ? data.reviews : []))
    .catch(() => setError(t("ui_journey.unavailable"))); // Never shown as "no reviews".
  useEffect(() => { void refresh(); }, []);

  async function choose(file: File | null) {
    setError(""); setBundle(null); setChecked(false);
    if (!file) return;
    if (file.size > 36 * 1024 * 1024 || !file.name.endsWith(".json")) { setError(t("ui_journey.publish_failed")); return; }
    try {
      const value = JSON.parse(await file.text());
      if (value?.manifest?.schemaVersion !== 1 || !Array.isArray(value?.assets) || value.assets.length > 100 ||
        value.assets.some((asset: BundleAsset) => !asset || typeof asset.path !== "string" || typeof asset.mime !== "string" || typeof asset.sha256 !== "string" || typeof asset.base64 !== "string")) throw new Error();
      setBundle(value);
    } catch { setError(t("ui_journey.publish_failed")); }
  }

  async function publish() {
    if (!bundle || !checked) return;
    setWorking(true); setError("");
    try {
      const response = await fetch("/api/admin/ui-journeys", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...bundle, confirm: true, inspectedPixels: true }),
      });
      if (!response.ok) throw new Error();
      const result = await response.json();
      setPublishedId(result.id); setBundle(null); setChecked(false);
      await refresh();
    } catch { setError(t("ui_journey.publish_failed")); }
    finally { setWorking(false); }
  }

  async function revoke(review: Review) {
    if (!window.confirm(`${t("ui_journey.revoke_confirm")} ${review.flow_id} · ${review.source_revision}`)) return;
    setWorking(true); setError("");
    try {
      const response = await fetch(`/api/admin/ui-journeys/${encodeURIComponent(review.id)}`, {
        method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirm: true }),
      });
      if (!response.ok) throw new Error();
      await refresh();
    } catch { setError(t("ui_journey.revoke_failed")); }
    finally { setWorking(false); }
  }

  return <main className={styles.page}>
    <Link href="/admin/ui-journeys">← {t("ui_journey.back")}</Link>
    <h1>{t("ui_journey.import_title")}</h1>
    <p className={styles.notice}>{t("ui_journey.import_note")}</p>
    <label className={styles.uploadLabel}>{t("ui_journey.choose_file")} <input type="file" accept="application/json,.json" onChange={event => void choose(event.target.files?.[0] ?? null)} /></label>
    {bundle && <div className={styles.importSummary}>
      <h2>{bundle.manifest.title}</h2>
      <p>{bundle.manifest.flowId} · {bundle.manifest.revision} · {bundle.assets.length} {t("ui_journey.assets")}</p>
      <p>{t("ui_journey.provenance")}: {bundle.manifest.tenantScope} · {bundle.manifest.privacyClassification} · {bundle.manifest.captureContext?.platform} · {bundle.manifest.captureContext?.device} · {bundle.manifest.captureContext?.locales?.join(", ")} · {bundle.manifest.captureContext?.viewports?.join(", ")} · {bundle.manifest.captureContext?.themes?.join(", ")} · {bundle.manifest.reviewer}</p>
      <h3>{t("ui_journey.preview_title")}</h3>
      <ul className={styles.previewList}>{bundle.assets.map(asset => <li key={asset.path}>
        <strong>{asset.path}</strong><small>{asset.mime} · {t("ui_journey.sha256")} {asset.sha256}</small>
        {["image/png", "image/jpeg", "image/webp"].includes(asset.mime) && <img src={`data:${asset.mime};base64,${asset.base64}`} alt={asset.path} />}
      </li>)}</ul>
      <label><input type="checkbox" checked={checked} onChange={event => setChecked(event.target.checked)} /> {t("ui_journey.confirm")}</label>
      <p><button type="button" disabled={!checked || working} onClick={() => void publish()}>{t("ui_journey.publish")}</button></p>
    </div>}
    {publishedId && <p role="status">{t("ui_journey.published")}: <Link href={`/admin/ui-journeys/${publishedId}`}>{publishedId}</Link></p>}
    {error && <p role="alert">{error}</p>}
    <h2>{t("ui_journey.title")}</h2>
    <ul className={styles.list}>{reviews.map(review => <li key={review.id}>
      <strong>{review.title}</strong><p>{review.flow_id} · {review.source_revision}</p>
      <Link href={`/admin/ui-journeys/${review.id}`}>{t("ui_journey.open")}</Link>
      <p><button type="button" disabled={working} onClick={() => void revoke(review)}>{t("ui_journey.revoke")}</button></p>
    </li>)}</ul>
  </main>;
}
