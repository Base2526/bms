import assert from "node:assert/strict";
import test from "node:test";
import { getGoLiveReadiness } from "../apps/web/lib/bms/goLiveReadiness.ts";

test("readiness refuses to call an unreadable check and marks source failure UNKNOWN", async () => {
  const pool = (globalThis as any).__bmsPostgresPool;
  const originalConnect = pool.connect;
  const seen: Array<{ sql: string; args: unknown[] }> = [];
  pool.connect = async () => ({
    release() {},
    async query(sql: string, args: unknown[] = []) {
      seen.push({ sql, args });
      if (sql.includes("FROM bms_store_profile p JOIN bms_tenants")) throw new Error("missing migration");
      if (sql.includes("FROM bms_tenant_channels c")) return { rows: [{ ready: true }] };
      return { rows: [] };
    },
  });
  try {
    const checks = await getGoLiveReadiness("tenant-a", new Set());
    assert.equal(checks.length, 6);
    assert.equal(checks.find(c => c.code === "SHOP_BRANCH")?.status, "UNKNOWN");
    assert.equal(checks.find(c => c.code === "CHAT_CHANNEL")?.status, "PASS");
    assert.equal(checks.find(c => c.code === "PAYMENT_METHOD")?.detail, "PERMISSION_REQUIRED");
    assert.equal(seen.some(c => c.sql.includes("payment_accounts")), false);
    assert.ok(seen.some(c => c.sql.includes("ROLLBACK")));
    assert.ok(seen.filter(c => c.sql.includes("bms_store_profile") || c.sql.includes("bms_tenant_channels"))
      .every(c => c.args[0] === "tenant-a"));
  } finally {
    pool.connect = originalConnect;
  }
});

test("readiness reports UNKNOWN when a database connection cannot be acquired", async () => {
  const pool = (globalThis as any).__bmsPostgresPool;
  const originalConnect = pool.connect;
  pool.connect = async () => { throw new Error("database unavailable"); };
  try {
    const checks = await getGoLiveReadiness("tenant-a", new Set());
    assert.equal(checks.length, 6);
    assert.deepEqual(checks.filter(c => c.detail !== "PERMISSION_REQUIRED").map(c => c.status),
      ["UNKNOWN", "UNKNOWN"]);
    assert.ok(checks.filter(c => c.detail === "READ_FAILED").every(c => c.status === "UNKNOWN"));
  } finally {
    pool.connect = originalConnect;
  }
});
