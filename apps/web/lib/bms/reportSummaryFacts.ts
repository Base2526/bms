import type { ReportDoc } from "./documentGenerator";

/** The model chooses relevant verified metadata; only the backend writes the visible sentence. */
export function reportSummaryCandidates(doc: ReportDoc): ReportDoc["meta"] {
  return doc.meta.filter((fact) => fact.label !== "Branch scope" && fact.label.trim() && fact.value.trim());
}

export function composeSelectedReportFacts(doc: ReportDoc, raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 512) return null;
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return null; }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const selected = parsed as Record<string, unknown>;
  if (Object.keys(selected).length !== 1 || !Array.isArray(selected.indices)) return null;
  const indices = selected.indices;
  const candidates = reportSummaryCandidates(doc);
  if (indices.length < 1 || indices.length > 3 || candidates.length === 0) return null;
  if (!indices.every((index) => Number.isSafeInteger(index) && index >= 0 && index < candidates.length)) return null;
  if (new Set(indices).size !== indices.length) return null;

  const sentences = [doc.title.trim(), doc.subtitle.trim()].filter(Boolean);
  const scope = doc.meta.find((fact) => fact.label === "Branch scope")?.value.trim();
  if (scope) sentences.push(`Branch scope: ${scope}`);
  for (const index of indices as number[]) {
    const fact = candidates[index];
    sentences.push(`${fact.label}: ${fact.value}`);
  }
  return `${sentences.join(". ")}.`;
}
