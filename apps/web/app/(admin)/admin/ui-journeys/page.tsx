"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useI18n } from "@/lib/i18nContext";
import styles from "./uiJourneys.module.css";

type Review = { id: string; flow_id: string; title: string; source_revision: string; published_at: string };

export default function UiJourneysPage() {
  const { t } = useI18n();
  const [reviews, setReviews] = useState<Review[]>([]);
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/admin/ui-journeys", { cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error();
        return response.json();
      })
      .then(data => setReviews(Array.isArray(data.reviews) ? data.reviews : []))
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, []);
  return <main className={styles.page}>
    <div className={styles.heading}>
      <div><h1>{t("ui_journey.title")}</h1><p>{t("ui_journey.subtitle")}</p></div>
      <Link href="/admin/ui-journeys/import">{t("ui_journey.import")}</Link>
    </div>
    <p className={styles.notice}>{t("ui_journey.gap")}</p>
    {error ? <p role="alert">{t("ui_journey.unavailable")}</p>
      : reviews.length === 0 ? <p>{t("ui_journey.empty")}</p>
        : <ul className={styles.list}>{reviews.map(review => <li key={review.id}>
            <h2>{review.title}</h2>
            <p>{review.flow_id} · {review.source_revision} · {new Date(review.published_at).toLocaleString()}</p>
            <Link href={`/admin/ui-journeys/${review.id}`}>{t("ui_journey.open")}</Link>
          </li>)}</ul>}
  </main>;
}
