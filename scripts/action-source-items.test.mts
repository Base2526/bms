import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { transitionAction } from "../apps/web/lib/bms/actionCenter.ts";

const require = createRequire(new URL("../apps/web/package.json", import.meta.url));
const ts = require("typescript");
const source = readFileSync(new URL("../apps/web/lib/bms/actionSourceItems.ts", import.meta.url), "utf8");
const method = source.slice(source.indexOf("export async function verifyActionSourceResolvedInTx("));
const js = ts.transpileModule(method.replace("export ", ""), {
  compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText;
const verify = new Function(`${js}; return verifyActionSourceResolvedInTx;`)() as (
  client: { query: (sql: string, args: unknown[]) => Promise<{ rows: unknown[]; rowCount: number }> },
  tenantId: string, actionId: string,
) => Promise<unknown>;

function clientFor(sourceType: string, status: string | null) {
  const calls: Array<{ sql: string; args: unknown[] }> = [];
  return {
    calls,
    client: {
      async query(sql: string, args: unknown[]) {
        calls.push({ sql, args });
        if (sql.includes("SELECT source_type")) return { rows: [{ source_type: sourceType, source_id: "source-id" }], rowCount: 1 };
        if (sql.includes("SELECT status")) return status == null ? { rows: [], rowCount: 0 }
          : { rows: [{ status }], rowCount: 1 };
        return { rows: [], rowCount: 1 };
      },
    },
  };
}

test("a pending payment slip cannot be marked complete from a task note", async () => {
  const { client, calls } = clientFor("PAYMENT_SLIP", "PENDING");
  await assert.rejects(verify(client, "tenant-id", "action-id"), /SOURCE_STILL_OPEN/);
  assert.equal(calls.some((call) => call.sql.includes("UPDATE bms_action_source_items")), false);
  assert.deepEqual(calls[1].args, ["tenant-id", "source-id"]);
  assert.match(calls[1].sql, /FOR SHARE/);
});

test("a resolved source gets verified evidence but missing source fails closed", async () => {
  const payment = clientFor("PAYMENT_SLIP", "CONFIRMED");
  assert.deepEqual(await verify(payment.client, "tenant-id", "action-id"), {
    sourceType: "PAYMENT_SLIP", sourceId: "source-id", state: "CONFIRMED",
  });
  assert.match(payment.calls[2].sql, /resolution_state='RESOLVED'/);
  const missing = clientFor("PACKING_ORDER", null);
  await assert.rejects(verify(missing.client, "tenant-id", "action-id"), /SOURCE_UNAVAILABLE/);
  assert.equal(missing.calls.length, 2);
});

test("packing remains open until its order leaves PACKING", async () => {
  const open = clientFor("PACKING_ORDER", "PACKING");
  await assert.rejects(verify(open.client, "tenant-id", "action-id"), /SOURCE_STILL_OPEN/);
  const shipped = clientFor("PACKING_ORDER", "SHIPPED");
  assert.deepEqual(await verify(shipped.client, "tenant-id", "action-id"), {
    sourceType: "PACKING_ORDER", sourceId: "source-id", state: "SHIPPED",
  });
});

test("a source-backed action cannot be dismissed or manually expired while the source is still open", async () => {
  const pool = (globalThis as any).__bmsPostgresPool;
  const originalConnect = pool.connect;
  const calls: string[] = [];
  pool.connect = async () => ({
    release() {},
    async query(sql: string) {
      calls.push(sql);
      if (sql.includes("SELECT * FROM bms_actions")) return { rows: [{ status: "ACCEPTED" }], rowCount: 1 };
      if (sql.includes("SELECT source_type,source_id")) return { rows: [{ source_type: "PAYMENT_SLIP", source_id: "payment-a" }], rowCount: 1 };
      if (sql.includes("SELECT status FROM bms_payments")) return { rows: [{ status: "PENDING" }], rowCount: 1 };
      if (sql.includes("UPDATE bms_actions SET status=$3")) return { rows: [{ id: "action-a", status: "DISMISSED" }], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    },
  });
  try {
    for (const status of ["DISMISSED", "EXPIRED"] as const) {
      calls.length = 0;
      await assert.rejects(transitionAction("tenant-a", "action-a", "staff-a", status, "Reviewed by staff"), /SOURCE_STILL_OPEN/);
      assert.equal(calls.some(sql => sql.includes("UPDATE bms_actions SET status=$3")), false);
      assert.equal(calls.some(sql => sql.includes("INSERT INTO bms_action_events")), false);
      assert.equal(calls.at(-1), "ROLLBACK");
    }
  } finally { pool.connect = originalConnect; }
});
