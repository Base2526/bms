// =============================================================
// POS server status keeps "reached the shop server" apart from "the internet works"
// -------------------------------------------------------------
// docs/architecture/local-pos-server-lan.md M0. Pure: the probes are injected, so no
// database or filesystem is touched. The route/UI checks are source scans with
// comments stripped first.
//
//   node scripts/run-contract-tests.mjs pure pos-server-status
// =============================================================

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { diskStateFor, getPosServerStatus, type PosServerStatusProbes } from "../apps/web/lib/bms/posServerStatus.ts";

const root = new URL("../", import.meta.url);
const read = (relative: string) => readFileSync(new URL(relative, root), "utf8");
const code = (source: string) => source
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/^[ \t]*\/\/.*$/gm, "");

const healthy: PosServerStatusProbes = {
  database: async () => ({ serverTime: "2026-12-18T03:00:00.000Z", businessDate: "2026-12-18" }),
  storage: async () => "OK",
  disk: async () => ({ available: 60, total: 100 }),
  mode: () => "retail-local",
};

test("a healthy Retail Local server never claims internet or cloud sync", async () => {
  const status = await getPosServerStatus(healthy);
  assert.equal(status.overall, "OK");
  assert.deepEqual(status.components, {
    api: "OK",
    database: "OK",
    storage: "OK",
    disk: "OK",
    internet: "NOT_CHECKED",
    cloudSync: "NOT_AVAILABLE",
  });
  assert.equal(status.serverTime, "2026-12-18T03:00:00.000Z");
  assert.equal(status.businessDate, "2026-12-18");
  assert.equal(status.timezone, "Asia/Bangkok");
});

test("cloud deployments report cloud sync as not applicable", async () => {
  const status = await getPosServerStatus({ ...healthy, mode: () => "cloud" });
  assert.equal(status.components.cloudSync, "NOT_APPLICABLE");
  assert.equal(status.components.internet, "NOT_CHECKED");
});

test("a database failure is a component result, not an exception, and leaks no error text", async () => {
  const status = await getPosServerStatus({
    ...healthy,
    database: async () => { throw new Error("connect ECONNREFUSED 10.0.0.5:5432 password=secret"); },
  });
  assert.equal(status.overall, "DEGRADED");
  assert.equal(status.components.database, "FAIL");
  assert.equal(status.serverTime, null);
  assert.equal(status.businessDate, null);
  assert.doesNotMatch(JSON.stringify(status), /ECONNREFUSED|secret|10\.0\.0\.5/);
});

test("storage failure degrades the server; an unchecked remote store does not", async () => {
  const failed = await getPosServerStatus({ ...healthy, storage: async () => { throw new Error("EACCES /app/storage"); } });
  assert.equal(failed.overall, "DEGRADED");
  assert.equal(failed.components.storage, "FAIL");
  assert.doesNotMatch(JSON.stringify(failed), /EACCES|\/app\/storage/);

  const remote = await getPosServerStatus({ ...healthy, storage: async () => "NOT_CHECKED" });
  assert.equal(remote.overall, "OK");
  assert.equal(remote.components.storage, "NOT_CHECKED");
});

test("a hung probe is bounded and reported as a failure", async () => {
  const started = Date.now();
  const status = await getPosServerStatus({ ...healthy, database: () => new Promise(() => {}) });
  assert.equal(status.components.database, "FAIL");
  assert.ok(Date.now() - started < 5_000, "probe timeout must bound the request");
});

test("the service uses the database clock and never probes the internet", () => {
  const src = code(read("apps/web/lib/bms/posServerStatus.ts"));
  assert.match(src, /now\(\) AT TIME ZONE 'Asia\/Bangkok'/);
  assert.doesNotMatch(src, /\bfetch\(|https?:\/\/|new Date\(\)|Date\.now\(\)/);
});

test("the route authenticates the device, is read-only and is never cached", () => {
  const src = code(read("apps/web/app/api/pos/server-status/route.ts"));
  assert.match(src, /authenticatePosDevice\(/);
  assert.doesNotMatch(src, /export const (POST|PUT|PATCH|DELETE)\b/);
  assert.match(src, /"Cache-Control": "no-store"/);
  assert.match(src, /status: 401/);
  assert.match(src, /getPosServerStatus\(\)/);
  assert.doesNotMatch(src, /tenantId|locationId|body|searchParams/, "no caller-supplied scope");
});

test("a shop server reports its disk as an alarm, never as a sale blocker", async () => {
  assert.equal(diskStateFor({ available: 15, total: 100 }), "OK");
  assert.equal(diskStateFor({ available: 14.9, total: 100 }), "LOW");
  assert.equal(diskStateFor({ available: 5, total: 100 }), "LOW");
  assert.equal(diskStateFor({ available: 4.9, total: 100 }), "CRITICAL");
  assert.equal(diskStateFor({ available: 0, total: 0 }), "NOT_CHECKED");
  assert.equal(diskStateFor({ available: Number.NaN, total: 100 }), "NOT_CHECKED");

  const low = await getPosServerStatus({ ...healthy, disk: async () => ({ available: 10, total: 100 }) });
  assert.equal(low.components.disk, "LOW");
  assert.equal(low.overall, "OK", "low space is a warning");
  const critical = await getPosServerStatus({ ...healthy, disk: async () => ({ available: 2, total: 100 }) });
  assert.equal(critical.components.disk, "CRITICAL");
  assert.equal(critical.overall, "DEGRADED");
  const unread = await getPosServerStatus({ ...healthy, disk: async () => { throw new Error("ENOSYS /app/storage"); } });
  assert.equal(unread.components.disk, "NOT_CHECKED");
  assert.equal(unread.overall, "OK", "an unreadable disk figure is unknown, not a fault");
  assert.doesNotMatch(JSON.stringify(unread), /ENOSYS|\/app\/storage/);

  let probed = false;
  const cloud = await getPosServerStatus({ ...healthy, mode: () => "cloud", disk: async () => { probed = true; return { available: 1, total: 100 }; } });
  assert.equal(cloud.components.disk, "NOT_APPLICABLE");
  assert.equal(cloud.overall, "OK");
  assert.equal(probed, false, "Cloud never reports its own host disk to a register");

  const pos = code(read("apps/web/lib/bms/pos.ts"));
  assert.doesNotMatch(pos, /posServerStatus|diskStateFor|statfs/, "disk space never gates a sale or a shift");
});

test("the POS chip shows server reachability and internet as separate rows", () => {
  const src = code(read("apps/web/components/realtime/RealtimeProvider.tsx"));
  assert.match(src, /"\/api\/pos\/server-status"/);
  assert.match(src, /pos_realtime\.status_server_connection/);
  assert.match(src, /pos_realtime\.status_internet_not_checked/);
  assert.match(src, /pos_realtime\.status_cloud_sync/);
  for (const file of ["apps/web/i18n/en.ts", "apps/web/i18n/th.ts"]) {
    const dictionary = read(file);
    const block = dictionary.slice(dictionary.indexOf("  pos_realtime: {"), dictionary.indexOf("  pos_restaurant: {"));
    assert.ok(block.length > 0, `${file} has a pos_realtime block`);
    for (const key of [
      "status_server_connection", "status_server_reached", "status_server_unreachable",
      "status_internet_not_checked", "status_cloud_sync_not_available", "status_cloud_sync_not_applicable",
      "status_unreachable_help", "status_unauthorized_help", "status_server_fault_help",
      "status_disk", "status_disk_low", "status_disk_critical", "status_disk_help",
    ]) {
      assert.match(block, new RegExp(`\\b${key}:`), `${file} pos_realtime.${key}`);
    }
  }
});
