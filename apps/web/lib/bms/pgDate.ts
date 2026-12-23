/**
 * A Postgres DATE column as YYYY-MM-DD.
 *
 * node-postgres returns DATE as a JavaScript Date at midnight in the server's own time zone.
 * toISOString().slice(0, 10) then moves it to UTC, which is the day before on any server east of
 * Greenwich. Read the local calendar fields instead, or cast the column to text in SQL.
 */
export function pgDateText(value: unknown): string {
  if (!(value instanceof Date)) return String(value ?? "").slice(0, 10);
  const two = (part: number) => String(part).padStart(2, "0");
  return `${String(value.getFullYear()).padStart(4, "0")}-${two(value.getMonth() + 1)}-${two(value.getDate())}`;
}
