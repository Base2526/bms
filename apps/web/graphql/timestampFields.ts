// GraphQL `String` timestamp normalisation (CLAUDE.local.md trap 1).

/**
 * `String` timestamp fields: pg returns timestamptz as `Date`, which GraphQLString serialises as
 * epoch millis ("1733…"), and `new Date("1733…")` is Invalid Date in every client. Accept the
 * values older rows/paths may already carry (ISO text, epoch number or numeric string).
 */
export function isoTimestampValue(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  if (typeof value === "number" || (typeof value === "string" && /^\d{10,}$/.test(value))) {
    const date = new Date(Number(value));
    return Number.isNaN(date.getTime()) ? String(value) : date.toISOString();
  }
  return String(value);
}
