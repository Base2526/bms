"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useI18n } from "@/lib/i18nContext";
import styles from "./uiJourneys.module.css";

type Evidence = { label: string; path: string; result?: string };
type Node = { id: string; kind: string; status: string; title: string; description?: string; image?: { path: string; fixture: boolean; captureMethod: string }; evidence: Evidence[] };
type Edge = { from: string; to: string; label: string };
type Manifest = { title: string; flowId: string; revision: string; environment: string; fixture: boolean; tenantScope: string; privacyClassification: string; reviewer: string; captureContext: { platform: string; device: string; locales: string[]; viewports: string[]; themes: string[] }; nodes: Node[]; edges: Edge[] };

export default function JourneyReviewClient({ id }: { id: string }) {
  const { t } = useI18n();
  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [imagePath, setImagePath] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/admin/ui-journeys/${encodeURIComponent(id)}`, { cache: "no-store", signal: controller.signal })
      .then(async response => { if (!response.ok) throw new Error(); return response.json(); })
      .then(data => { if (!data.review?.manifest) throw new Error(); setManifest(data.review.manifest); })
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [id, attempt]);
  const selected = useMemo(() => manifest?.nodes.find(node => node.id === selectedId) ?? manifest?.nodes[0] ?? null, [manifest, selectedId]);
  const assetUrl = (path: string) => `/api/admin/ui-journeys/${encodeURIComponent(id)}/asset?path=${encodeURIComponent(path)}`;
  if (error) return <main className={styles.page}><Link href="/admin/ui-journeys">{t("ui_journey.back")}</Link><p role="alert">{t("ui_journey.unavailable")} <button type="button" onClick={() => { setError(false); setAttempt(value => value + 1); }}>{t("ui_journey.retry")}</button></p></main>;
  if (!manifest) return <main className={styles.page}><p role="status">{t("ui_journey.loading")}</p></main>;
  return <main className={styles.page}>
    <Link href="/admin/ui-journeys">← {t("ui_journey.back")}</Link>
    <h1>{manifest.title}</h1>
    <p>{manifest.flowId} · {manifest.revision} · {manifest.environment} · {manifest.fixture ? t("ui_journey.fixture") : t("ui_journey.real")}</p>
    <p>{t("ui_journey.provenance")}: {manifest.tenantScope} · {manifest.privacyClassification} · {manifest.captureContext.platform} · {manifest.captureContext.device} · {manifest.captureContext.locales.join(", ")} · {manifest.captureContext.viewports.join(", ")} · {manifest.captureContext.themes.join(", ")} · {manifest.reviewer}</p>
    <p className={styles.notice}>{t("ui_journey.gap")}</p>
    <div className={styles.controls}>
      <button type="button" onClick={() => setZoom(value => Math.max(0.5, value - 0.15))}>−</button>
      <button type="button" onClick={() => setZoom(value => Math.min(2, value + 0.15))}>+</button>
      <button type="button" onClick={() => setZoom(1)}>{t("ui_journey.reset")}</button>
    </div>
    <div className={styles.viewer}>
      <section className={styles.canvasViewport} aria-label={manifest.title}>
        <div className={styles.canvas} style={{ transform: `scale(${zoom})` }}>
          {manifest.nodes.map(node => <button type="button" key={node.id} className={`${styles.card} ${selected?.id === node.id ? styles.active : ""}`} onClick={() => setSelectedId(node.id)}>
            <span className={styles.status}>{node.kind} · {node.status}</span><strong>{node.title}</strong>
            {node.image && <img src={assetUrl(node.image.path)} alt={node.title} />}
            {node.description && <span>{node.description}</span>}
            {manifest.edges.filter(edge => edge.from === node.id).map(edge => <span key={`${edge.from}-${edge.to}`} className={styles.next}>{edge.label} → {manifest.nodes.find(item => item.id === edge.to)?.title ?? edge.to}</span>)}
          </button>)}
        </div>
      </section>
      <aside className={styles.details}>
        {selected && <>
          <h2>{selected.title}</h2><p>{selected.kind} · {selected.status}</p>
          {selected.description && <p>{selected.description}</p>}
          {selected.image && <button type="button" className={styles.imageButton} onClick={() => setImagePath(selected.image!.path)}><img src={assetUrl(selected.image.path)} alt={selected.title} /></button>}
          <h3>{t("ui_journey.evidence")}</h3>
          {selected.evidence.map(item => <p key={item.path}><a href={assetUrl(item.path)} target="_blank" rel="noopener noreferrer">{item.label}{item.result ? ` · ${item.result}` : ""}</a></p>)}
        </>}
      </aside>
    </div>
    {imagePath && <div className={styles.modal} role="dialog" aria-modal="true" aria-label={t("ui_journey.screenshot")} onClick={() => setImagePath(null)}>
      <button type="button" onClick={() => setImagePath(null)}>×</button><img src={assetUrl(imagePath)} alt={t("ui_journey.screenshot")} />
    </div>}
  </main>;
}
