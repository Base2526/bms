/** Same rule as apps/web/lib/log/serverRelease.ts, so one commit reads the same in both logs. */
export function normalizeRelease(value: unknown): string {
  const text = typeof value === "string" ? value.trim().toLowerCase() : "";
  return /^[0-9a-f]{12,40}$/.test(text) ? text.slice(0, 12) : "unknown";
}
