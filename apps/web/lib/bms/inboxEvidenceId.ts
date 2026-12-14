/** Preserve the full BIGSERIAL message id through GraphQL and PostgreSQL. */
export function parseInboxEvidenceMessageId(value: unknown): string | null {
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value) || value < 1) return null;
    value = String(value);
  }
  if (typeof value !== "string" || !/^[1-9]\d{0,18}$/.test(value)) return null;
  return BigInt(value) <= 9223372036854775807n ? value : null;
}
