/** The daily channel check covers every shop: one shop that fails must not hide the others. */
import assert from "node:assert/strict";
import test from "node:test";
import { loadWithStubs } from "./testing/webhookHarness.mts";

function harness(broken: string[]) {
  const updated: string[] = [];
  const service = loadWithStubs("apps/web/lib/bms/channelHealth.ts", {
    "@/lib/db": {
      query: async () => ({ rows: ["FAKE-a", "FAKE-b", "FAKE-c"].map((tenant_id) => ({ tenant_id, channel: "line" })) }),
      getClient: async () => ({
        release() {},
        query: async (sql: string, params: unknown[] = []) => {
          if (/SELECT status/.test(sql)) return { rows: [{ status: "connected" }] };
          if (/UPDATE bms_tenant_channels/.test(sql)) {
            if (broken.includes(String(params[0]))) throw new Error("FAKE row is broken");
            updated.push(String(params[0]));
          }
          return { rows: [], rowCount: 1 };
        },
      }),
    },
    "./tenant": { beginTenantTx: async () => {} },
    "./channels": { getChannel: async () => null },
  });
  return { service, updated };
}

test("a failing shop does not stop the shops after it, and the run still reports the failure", async () => {
  const { service, updated } = harness(["FAKE-a"]);
  await assert.rejects(service.detectStaleChannels(), /1 of 3.*FAKE-a/s);
  assert.deepEqual(updated, ["FAKE-b", "FAKE-c"]);
});

test("a clean run returns every channel it flagged", async () => {
  const { service } = harness([]);
  assert.deepEqual((await service.detectStaleChannels()).map((row: any) => row.tenantId), ["FAKE-a", "FAKE-b", "FAKE-c"]);
});
