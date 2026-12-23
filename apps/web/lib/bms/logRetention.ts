// =============================================================
// Daily clean-up of system_logs and bms_support_events
// -------------------------------------------------------------
// Nothing is deleted until the owner sets BMS_LOG_RETENTION_ENABLED=true. Until then, and while
// BMS_SUPPORT_RETENTION_HOLD is on, a run only counts what it would delete.
//
// Fleet-wide, so it uses the owner connection: bms_app has no DELETE on these tables and RLS would
// hide other shops. The `log-admin` rows record who deleted logs, and no path here can reach them.
// =============================================================

import { getClient } from "@/lib/db";

const BATCH = 1_000;
/** Per class and run. A long backlog is cleared over several nights instead of in one long run. */
const MAX_PER_RUN = 50_000;
const COUNT_LIMIT = 1_000_000;
const TIME_BUDGET_MS = 40_000;
const DAY_MS = 86_400_000;

/** A typo or a value under the floor must keep more, never less. */
function days(name: string, fallback: number, floor: number): number {
  const raw = process.env[name]?.trim() ?? "";
  return /^\d{1,4}$/.test(raw) ? Math.max(floor, Number(raw)) : fallback;
}

export function logRetentionPolicy() {
  return {
    enabled: process.env.BMS_LOG_RETENTION_ENABLED === "true",
    held: process.env.BMS_SUPPORT_RETENTION_HOLD === "true",
    problemDays: days("BMS_LOG_RETENTION_PROBLEM_DAYS", 90, 30),
    infoDays: days("BMS_LOG_RETENTION_INFO_DAYS", 14, 7),
    deviceEventDays: days("BMS_DEVICE_EVENT_RETENTION_DAYS", 90, 30),
  };
}

const LOGS = "FROM system_logs l WHERE l.created_at < $1 AND l.category <> 'log-admin'";
// Per shop, because the only time index on this table starts with tenant_id.
const EVENTS = `FROM bms_tenants t CROSS JOIN LATERAL (
     SELECT e.id FROM bms_support_events e
      WHERE e.tenant_id = t.id AND e.occurred_at < $1 ORDER BY e.occurred_at LIMIT $2) l`;

/** Unlisted levels count as problems and are kept for the longer time. */
const CLASSES = [
  { key: "infoLogs", days: "infoDays", table: "system_logs", from: `${LOGS} AND l.level IN ('info', 'debug')` },
  { key: "problemLogs", days: "problemDays", table: "system_logs", from: `${LOGS} AND l.level NOT IN ('info', 'debug')` },
  { key: "deviceEvents", days: "deviceEventDays", table: "bms_support_events", from: EVENTS },
] as const;

type Counts = Record<(typeof CLASSES)[number]["key"], number>;

export async function purgeExpiredLogs(limits = { batch: BATCH, maxPerRun: MAX_PER_RUN }) {
  const policy = logRetentionPolicy();
  const deleting = policy.enabled && !policy.held;
  const startedAt = Date.now();
  const expired: Counts = { infoLogs: 0, problemLogs: 0, deviceEvents: 0 };
  const deleted: Counts = { infoLogs: 0, problemLogs: 0, deviceEvents: 0 };
  let more = false;

  const client = await getClient();
  let locked = false;
  try {
    locked = (await client.query<{ locked: boolean }>(
      "SELECT pg_try_advisory_lock(hashtext('bms'), hashtext('log-retention')) AS locked")).rows[0].locked;
    if (!locked) return { ...policy, mode: "skipped" as const, reason: "another run is still deleting", expired, deleted, more };
    for (const item of CLASSES) {
      const cutoff = new Date(startedAt - policy[item.days] * DAY_MS);
      if (!deleting) {
        expired[item.key] = (await client.query<{ count: number }>(
          `SELECT count(*)::int AS count FROM (SELECT 1 ${item.from} LIMIT $2) counted`, [cutoff, COUNT_LIMIT])).rows[0].count;
        more ||= expired[item.key] === COUNT_LIMIT;
        continue;
      }
      while (true) {
        const room = Math.min(limits.batch, limits.maxPerRun - deleted[item.key]);
        if (room <= 0 || Date.now() - startedAt > TIME_BUDGET_MS) { more = true; break; }
        const result = await client.query(
          `DELETE FROM ${item.table} WHERE id IN (SELECT l.id ${item.from} LIMIT $2)`, [cutoff, room]);
        deleted[item.key] += result.rowCount ?? 0;
        if ((result.rowCount ?? 0) < room) break;
      }
    }
    return { ...policy, mode: deleting ? "deleted" as const : "dry-run" as const, expired, deleted, more };
  } finally {
    if (locked) await client.query("SELECT pg_advisory_unlock(hashtext('bms'), hashtext('log-retention'))").catch(() => undefined);
    client.release();
  }
}
