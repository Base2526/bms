// The daily clean-up deletes logs for good, so what it may touch is proven on real rows.
// Throwaway database only.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import test, { after, before } from "node:test";

const ENV = ["BMS_CRON_SECRET", "BMS_LOG_RETENTION_ENABLED", "BMS_SUPPORT_RETENTION_HOLD", "BMS_LOG_RETENTION_PROBLEM_DAYS",
  "BMS_LOG_RETENTION_INFO_DAYS", "BMS_DEVICE_EVENT_RETENTION_DAYS"] as const;
const previous = Object.fromEntries(ENV.map((name) => [name, process.env[name]]));
const tag = `fake-retention-${randomUUID()}`;

before(() => {
  assert.ok(["localhost", "127.0.0.1", "::1", "postgres", "db"].includes(process.env.POSTGRES_HOST ?? ""), "local test DB required");
  for (const name of ENV) delete process.env[name];
  process.env.BMS_CRON_SECRET = "FAKE-cron-secret";
});
after(() => { for (const name of ENV) { if (previous[name] === undefined) delete process.env[name]; else process.env[name] = previous[name]; } });

async function setup() {
  const { query } = await import("../apps/web/lib/db");
  const { purgeExpiredLogs } = await import("../apps/web/lib/bms/logRetention");
  const log = (level: string, category: string, age: number) => query(
    "INSERT INTO system_logs(level, category, message, meta, created_at) VALUES ($1, $2, $3, '{}', now() - $4 * interval '1 day')", [level, category, tag, age]);
  const tenants = (await query<{ id: string }>("SELECT id FROM bms_tenants ORDER BY created_at LIMIT 2")).rows.map((row) => row.id);
  const event = (tenantId: string, age: number) => query(
    `INSERT INTO bms_support_events(tenant_id, client_event_id, occurred_at, category, action, status, context)
     VALUES ($1, $2, now() - $3 * interval '1 day', 'kiosk', $4, 'info', '{}')`, [tenantId, randomUUID(), age, tag]);
  const left = async () => ({
    logs: (await query<{ k: string }>(`SELECT level || ':' || category || ':' || round(extract(epoch FROM now() - created_at) / 86400) AS k
      FROM system_logs WHERE message = $1 ORDER BY 1`, [tag])).rows.map((row) => row.k),
    events: (await query<{ n: number }>("SELECT count(*)::int AS n FROM bms_support_events WHERE action = $1", [tag])).rows[0].n,
  });
  return { query, purgeExpiredLogs, log, event, tenants, left };
}

test("off by default: counts, deletes nothing, and records the run", async () => {
  const h = await setup();
  await h.query("DELETE FROM system_logs WHERE created_at < now() - interval '7 days' AND category <> 'log-admin'");
  await h.query("DELETE FROM bms_support_events WHERE occurred_at < now() - interval '30 days'");
  for (const [level, category, age] of [["info", "graphql", 13], ["info", "graphql", 15], ["debug", "x", 15], ["error", "api", 15], ["error", "api", 89],
    ["error", "api", 91], ["warn", "api", 91], ["fatal", "api", 91], ["warn", "log-admin", 400], ["info", "log-admin", 400]] as const) await h.log(level, category, age);
  for (const tenantId of h.tenants) for (const age of [89, 91, 200]) await h.event(tenantId, age);
  const before = await h.left();
  const { POST } = await import("../apps/web/app/api/bms/log-retention/purge-expired/route");
  const { NextRequest } = createRequire(new URL("../apps/web/package.json", import.meta.url))("next/server");
  const call = (secret: string) => POST(new NextRequest("http://localhost/api/bms/log-retention/purge-expired", { method: "POST", headers: { "x-cron-secret": secret } }));
  assert.equal((await call("wrong")).status, 401);
  const body = await (await call("FAKE-cron-secret")).json();
  assert.equal(body.mode, "dry-run");
  assert.deepEqual(body.expired, { infoLogs: 2, problemLogs: 3, deviceEvents: 2 * h.tenants.length });
  assert.deepEqual(body.deleted, { infoLogs: 0, problemLogs: 0, deviceEvents: 0 });
  assert.deepEqual(await h.left(), before);
  const run = (await h.query<{ status: string }>("SELECT status FROM bms_job_runs WHERE job_name = 'log-retention' ORDER BY id DESC LIMIT 1")).rows[0];
  assert.equal(run.status, "success");
});

test("a hold wins over the switch, and an overlapping run backs off", async () => {
  const h = await setup();
  const before = await h.left();
  process.env.BMS_LOG_RETENTION_ENABLED = "true";
  process.env.BMS_SUPPORT_RETENTION_HOLD = "true";
  assert.equal((await h.purgeExpiredLogs()).mode, "dry-run");
  delete process.env.BMS_SUPPORT_RETENTION_HOLD;
  const { getClient } = await import("../apps/web/lib/db");
  const other = await getClient();
  try {
    await other.query("SELECT pg_advisory_lock(hashtext('bms'), hashtext('log-retention'))");
    assert.equal((await h.purgeExpiredLogs()).mode, "skipped");
  } finally {
    await other.query("SELECT pg_advisory_unlock(hashtext('bms'), hashtext('log-retention'))");
    other.release();
  }
  assert.deepEqual(await h.left(), before);
});

test("a typo or a value under the floor never deletes more", async () => {
  const h = await setup();
  const before = await h.left();
  for (const value of ["0", "1", "-5", "abc", "", "1e9", "7 days"]) {
    process.env.BMS_LOG_RETENTION_PROBLEM_DAYS = value;
    process.env.BMS_LOG_RETENTION_INFO_DAYS = value;
    process.env.BMS_DEVICE_EVENT_RETENTION_DAYS = value;
    const { logRetentionPolicy } = await import("../apps/web/lib/bms/logRetention");
    const policy = logRetentionPolicy();
    assert.ok(policy.problemDays >= 30 && policy.infoDays >= 7 && policy.deviceEventDays >= 30, value);
  }
  for (const name of ["BMS_LOG_RETENTION_PROBLEM_DAYS", "BMS_LOG_RETENTION_INFO_DAYS", "BMS_DEVICE_EVENT_RETENTION_DAYS"]) delete process.env[name];
  assert.deepEqual(await h.left(), before);
});

test("switched on: a capped run stops early, the next ones finish, and the deletion trail stays", async () => {
  const h = await setup();
  process.env.BMS_LOG_RETENTION_ENABLED = "true";
  const first = await h.purgeExpiredLogs({ batch: 1, maxPerRun: 2 });
  assert.equal(first.more, true);
  assert.deepEqual(first.deleted, { infoLogs: 2, problemLogs: 2, deviceEvents: 2 });
  const second = await h.purgeExpiredLogs();
  assert.equal(second.more, false);
  assert.deepEqual(second.deleted, { infoLogs: 0, problemLogs: 1, deviceEvents: 2 * h.tenants.length - 2 });
  assert.deepEqual(await h.left(), { logs: ["error:api:15", "error:api:89", "info:graphql:13", "info:log-admin:400", "warn:log-admin:400"], events: h.tenants.length });
  assert.deepEqual((await h.purgeExpiredLogs()).deleted, { infoLogs: 0, problemLogs: 0, deviceEvents: 0 });
});
