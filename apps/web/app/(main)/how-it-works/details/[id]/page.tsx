import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";

import { flowEdges, flowNodes } from "@/components/marketing/flow/flowData";
import { flowDetailCopy, flowDetails } from "@/components/marketing/flow/flowDetails";
import { getMessage } from "@/i18n";
import { localizedPublicPath, publicPageMetadata, type PublicSeoLocale } from "@/lib/publicSeo";
import styles from "./page.module.css";

type Props = { params: Promise<{ id: string }> };

async function pageLang(): Promise<PublicSeoLocale> {
  return (await cookies()).get("lang")?.value === "en" ? "en" : "th";
}

function detailNode(id: string) {
  const node = flowNodes.find((item) => item.id === id);
  return node?.href === `/how-it-works/details/${id}` ? node : null;
}

export async function generateStaticParams() {
  return flowNodes.filter((node) => detailNode(node.id)).map((node) => ({ id: node.id }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const node = detailNode(id);
  if (!node) return { robots: { index: false, follow: false } };
  const lang = await pageLang();
  return publicPageMetadata({
    path: node.href,
    locale: lang,
    title: `${getMessage(lang, node.labelKey)} | BMS POS+`,
    description: getMessage(lang, node.detail.whatKey),
  });
}

export default async function FlowItemPage({ params }: Props) {
  const { id } = await params;
  const node = detailNode(id);
  if (!node) notFound();
  const lang = await pageLang();
  const t = (key: string) => getMessage(lang, key);
  const copy = flowDetailCopy(id, lang);
  const relatedIds = new Set(flowEdges.filter((edge) => edge.from === id || edge.to === id)
    .map((edge) => edge.from === id ? edge.to : edge.from));
  const related = flowNodes.filter((item) => relatedIds.has(item.id) && flowDetails[item.id]);

  return <main className={styles.page}>
    <nav aria-label={lang === "th" ? "เส้นทางหน้า" : "Breadcrumb"} className={styles.breadcrumb}>
      <Link href={localizedPublicPath("/how-it-works", lang)}>{t("bmsFlow.flowBack")}</Link>
      <span aria-hidden="true">/</span>
      <span aria-current="page">{t(node.labelKey)}</span>
    </nav>
    <article className={styles.article}>
      <div className={styles.heading}>
        <span className={styles.eyebrow}>{t("bmsFlow.title")}</span>
        <h1>{t(node.labelKey)}</h1>
        <span className={styles.status}>{t("bmsFlow.flowStatus")}: {t(`bmsFlow.status.${node.status}`)}</span>
      </div>
      <p className={styles.lead}>{t(node.detail.whatKey)}</p>
      <div className={styles.sections}>
        <section><h2>{t("bmsFlow.flowStep")}</h2><p>{copy.step}</p></section>
        <section><h2>{t("bmsFlow.flowActors")}</h2><p>{copy.actors}</p></section>
        <section><h2>{t("bmsFlow.flowRequirements")}</h2><p>{copy.requirements}</p></section>
        {node.detail.exampleKey && <section><h2>{t("bmsFlow.example")}</h2><p>{t(node.detail.exampleKey)}</p></section>}
        {node.detail.noteKey && <section><h2>{t("bmsFlow.note")}</h2><p>{t(node.detail.noteKey)}</p></section>}
      </div>
      <p className={styles.caveat}>{t("bmsFlow.flowStatusNote")}</p>
    </article>
    {related.length > 0 && <section className={styles.related}>
      <h2>{t("bmsFlow.flowRelated")}</h2>
      <div>{related.map((item) => <Link href={localizedPublicPath(item.href, lang)} key={item.id}>{t(item.labelKey)} →</Link>)}</div>
    </section>}
  </main>;
}
