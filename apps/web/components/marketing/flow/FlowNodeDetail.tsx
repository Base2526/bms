import Link from "next/link";
import type { RefObject } from "react";

import type { FlowNode } from "./flowTypes";
import { flowDetailCopy } from "./flowDetails";
import { FlowIcon } from "./FlowIcons";
import { localizedPublicPath } from "@/lib/publicSeo";
import styles from "./BmsFlowDiagram.module.css";

type Translate = (key: string, vars?: Record<string, string | number>) => string;

export function FlowDetailFields({ lang, node, t }: { lang: "th" | "en"; node: FlowNode; t: Translate }) {
  const copy = flowDetailCopy(node.id, lang);
  return <>
    <p className={styles.detailSummary}>{t(node.detail.whatKey)}</p>
    <dl className={styles.detailFacts}>
      <div><dt>{t("bmsFlow.flowStep")}</dt><dd>{copy.step}</dd></div>
      <div><dt>{t("bmsFlow.flowActors")}</dt><dd>{copy.actors}</dd></div>
      <div><dt>{t("bmsFlow.flowRequirements")}</dt><dd>{copy.requirements}</dd></div>
      <div><dt>{t("bmsFlow.flowStatus")}</dt><dd><span className={`${styles.statusBadge} ${styles[`status_${node.status}`]}`}>{t(`bmsFlow.status.${node.status}`)}</span></dd></div>
    </dl>
    {node.detail.exampleKey && <div className={styles.exampleBox}><strong>{t("bmsFlow.example")}</strong><span>{t(node.detail.exampleKey)}</span></div>}
    {node.detail.noteKey && <div className={styles.noteBox}><strong>{t("bmsFlow.note")}</strong><span>{t(node.detail.noteKey)}</span></div>}
    <small className={styles.detailCaveat}>{t("bmsFlow.flowStatusNote")}</small>
    <Link className={styles.detailLink} href={localizedPublicPath(node.href, lang)}>{t("bmsFlow.learnMore")} →</Link>
  </>;
}

export function FlowNodeDetail({
  lang,
  node,
  onClose,
  panelRef,
  t,
}: {
  lang: "th" | "en";
  node: FlowNode;
  onClose: () => void;
  panelRef: RefObject<HTMLElement | null>;
  t: Translate;
}) {
  return (
    <aside
      aria-labelledby={`flow-detail-${node.id}`}
      className={styles.detailPanel}
      id="bms-flow-detail"
      ref={panelRef}
      role="dialog"
      tabIndex={-1}
    >
      <div className={styles.detailTop}>
        <span className={styles.detailIcon}><FlowIcon name={node.icon} /></span>
        <button aria-label={t("bmsFlow.close")} className={styles.closeButton} onClick={onClose} type="button">×</button>
      </div>
      <div className={styles.detailHeadingRow}>
        <h3 id={`flow-detail-${node.id}`}>{t(node.labelKey)}</h3>
      </div>
      <FlowDetailFields lang={lang} node={node} t={t} />
    </aside>
  );
}
