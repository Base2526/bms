// The daily retention job deletes private files for good, so its limits are proven on real rows.
// Throwaway database only; files are written to a temporary folder.
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";

const LOCAL = ["localhost", "127.0.0.1", "::1", "postgres", "db"];
const ENV = ["STORAGE_DIR", "STORAGE_DRIVER", "BMS_CRON_SECRET", "BMS_SUPPORT_RETENTION_HOLD"] as const;
const previous = Object.fromEntries(ENV.map((name) => [name, process.env[name]]));
let directory = "";

before(async () => {
  assert.ok(LOCAL.includes(process.env.POSTGRES_HOST ?? ""), "local test DB required");
  directory = await mkdtemp(path.join(os.tmpdir(), "bms-support-retention-"));
  Object.assign(process.env, { STORAGE_DIR: directory, STORAGE_DRIVER: "local", BMS_CRON_SECRET: "FAKE-cron-secret" });
  delete process.env.BMS_SUPPORT_RETENTION_HOLD;
});
after(async () => {
  for (const name of ENV) { if (previous[name] === undefined) delete process.env[name]; else process.env[name] = previous[name]; }
  if (directory) await rm(directory, { recursive: true, force: true });
});

const storedFiles = async () => (await readdir(directory, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile()).length;

test("expired support evidence is deleted once, live evidence never, and a hold keeps everything", async () => {
  const { query } = await import("../apps/web/lib/db");
  const { persistWebFile } = await import("../apps/web/lib/storage");
  const { purgeExpiredSupportBundles } = await import("../apps/web/lib/bms/supportDiagnostics");
  const { POST } = await import("../apps/web/app/api/bms/support-diagnostics/purge-expired/route");
  const { NextRequest } = createRequire(new URL("../apps/web/package.json", import.meta.url))("next/server");
  const run = async () => (await POST(new NextRequest("http://localhost/api/bms/support-diagnostics/purge-expired",
    { method: "POST", headers: { "x-cron-secret": "FAKE-cron-secret" } }))).json();

  await query("DELETE FROM bms_support_bundles");
  await query("DELETE FROM bms_installer_reports");
  const tenantId = (await query<{ id: string }>("SELECT id FROM bms_tenants ORDER BY created_at LIMIT 1")).rows[0].id;
  const bundle = async (status: string, expires: string) => {
    const file = await persistWebFile(new File(["FAKE bundle"], "bundle.ndjson.gz", { type: "application/gzip" }), undefined, "private", tenantId);
    return (await query<{ id: string; file_id: number }>(
      `INSERT INTO bms_support_bundles (tenant_id, requested_by, status, range_from, range_to, file_id, expires_at)
       VALUES ($1, 'FAKE', $2, now() - interval '1 day', now(), $3, now() + $4::interval) RETURNING id, file_id`,
      [tenantId, status, file.id, expires])).rows[0];
  };
  const live = await bundle("SENT", "1 hour");
  const exported = await bundle("EXPORTED", "-1 day"); // Never sent: not this job's row.
  const expired: Array<{ id: string; file_id: number }> = [];
  for (let index = 0; index < 12; index += 1) expired.push(await bundle("SENT", "-1 day"));
  assert.equal(await storedFiles(), 14);

  process.env.BMS_SUPPORT_RETENTION_HOLD = "true";
  const held = await run();
  assert.equal(held.ok, true);
  assert.match(held.skipped, /BMS_SUPPORT_RETENTION_HOLD/);
  assert.equal(held.waitingBundles, 12);
  assert.equal(await storedFiles(), 14, "a hold deletes nothing");
  const history = (await query<{ status: string; output: { skipped?: string } }>(
    "SELECT status, output FROM bms_job_runs WHERE job_name = 'support-diagnostics-retention' ORDER BY id DESC LIMIT 1")).rows[0];
  assert.equal(history.status, "success");
  assert.match(String(history.output.skipped), /HOLD/, "the hold is visible in the job history");
  delete process.env.BMS_SUPPORT_RETENTION_HOLD;

  // Two schedulers at once: together they delete each file exactly once.
  const both = await Promise.all([purgeExpiredSupportBundles(100), purgeExpiredSupportBundles(100)]);
  assert.equal(both[0].claimed + both[1].claimed, 12);
  assert.equal(both[0].purged + both[1].purged, 12);
  assert.equal(both[0].failed + both[1].failed, 0);
  assert.equal(await storedFiles(), 2);

  const rows = await query<{ id: string; status: string; file_id: number | null }>("SELECT id, status, file_id FROM bms_support_bundles");
  const byId = new Map(rows.rows.map((row) => [row.id, row]));
  assert.deepEqual([byId.get(live.id)?.status, byId.get(exported.id)?.status], ["SENT", "EXPORTED"]);
  assert.ok(byId.get(live.id)?.file_id && byId.get(exported.id)?.file_id, "live rows keep their file");
  assert.ok(expired.every(({ id }) => byId.get(id)?.status === "PURGED" && byId.get(id)?.file_id === null));
  const deleted = await query<{ n: number }>("SELECT count(*)::int AS n FROM files WHERE id = ANY($1::int[]) AND deleted_at IS NOT NULL",
    [[...expired, live, exported].map((row) => row.file_id)]);
  assert.equal(deleted.rows[0].n, 12);

  const again = await run();
  assert.equal(again.ok, true);
  assert.deepEqual([again.claimed, again.purged, again.failed, again.installerReportsDeleted], [0, 0, 0, 0]);
});
