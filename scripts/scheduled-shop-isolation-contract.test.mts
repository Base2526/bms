// A scheduled job that visits every shop must not stop at the first shop that fails, and a worker must not
// hold work it has not started. Run: node scripts/run-contract-tests.mjs pure scheduled-shop-isolation
import assert from "node:assert/strict";
import test from "node:test";

import { runEvidenceRetention } from "../apps/web/answer-evidence-retention.mjs";
import { loadWithStubs } from "./testing/webhookHarness.mts";

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";

test("a purge that fails in one shop still clears the next and reports the failure", async () => {
  for (const [file, run] of [["aiRequestHistory", "purgeAiRequestHistory"], ["answerEvidenceStore", "purgeAnswerEvidence"]] as const) {
    const visited: string[] = [];
    let tenant = "";
    const client = {
      release() {},
      query: async (sql: string) => {
        if (/FOR UPDATE SKIP LOCKED/.test(sql)) {
          visited.push(tenant);
          if (tenant === A) throw new Error("FAKE lock timeout");
        }
        if (sql === "ROLLBACK") throw new Error("FAKE connection lost");
        return { rows: [], rowCount: 0 };
      },
    };
    const store = loadWithStubs(`apps/web/lib/bms/${file}.ts`, {
      crypto: { randomUUID: () => A, createHash: () => ({}) }, "graphql/error": {},
      "@/lib/db": { getClient: async () => client, query: async () => ({ rows: [{ id: A }, { id: B }] }) },
      "@/lib/auth": {}, "./platform": {}, "./tenant": { beginTenantTx: async (_client: unknown, id: string) => { tenant = id; } },
      "./answerEvidence": {}, "./aiQuality": {}, "./customerAnswerEvidence": {}, "./audit": {},
    });
    const result = await store[run]();
    assert.deepEqual(visited, [A, B], file);
    assert.equal(result.failed, 1, file);
    assert.equal(result.nextTenant, null, file);
  }
});

test("the retention run walks every page before it reports a failed shop", async () => {
  const pages = [{ failed: 1, nextTenant: A }, { failed: 0, nextTenant: null }];
  const asked: string[] = [];
  const fetcher = async (url: URL) => {
    asked.push(url.searchParams.get("afterTenant") ?? "start");
    return { ok: true, json: async () => pages[asked.length - 1] };
  };
  await assert.rejects(runEvidenceRetention("http://127.0.0.1:1", "FAKE", fetcher as any), /1 shop/);
  assert.deepEqual(asked, ["start", A]);
});

test("one shop's tax-invoice email failure does not hold back the next shop", async () => {
  const visited: string[] = [];
  const mail = loadWithStubs("apps/web/lib/bms/taxRequestEmail.ts", {
    "@/lib/db": {
      getClient: async () => ({ release() {}, query: async () => ({ rows: [], rowCount: 0 }) }),
      query: async () => ({ rows: [{ id: A, tenant_id: A }, { id: B, tenant_id: B }] }),
    },
    "@/lib/mailer": {}, "./taxDocuments": {}, "./taxInvoicePdf": {},
    "./tenant": { beginTenantTx: async (_client: unknown, id: string) => {
      visited.push(id);
      if (id === A) throw new Error("FAKE shop failure");
    } },
    "./taxRequestToken": { taxRequestConfiguration: () => ({ enabled: true }) },
  });
  assert.deepEqual(await mail.runTaxRequestEmailQueue(), { processed: 0, failed: 1 });
  assert.deepEqual(visited, [A, B]);
});

/** Claims hand out what is still queued; a store that lost its lease cannot save the result. */
function queueHarness(ids: string[]) {
  const queue = [...ids], claims: number[] = [];
  let current = "";
  const row = (id: string) => ({ id, tenant_id: A, integration_id: B, claim_token: id, attempts: 1,
    command_type: "FAKE", idempotency_key: "fake-key-1", desired_state: {}, sanitized_payload: {} });
  const client = {
    release() {},
    query: async (sql: string) => {
      if (/UPDATE bms_delivery_(commands|events)/.test(sql)) return { rows: [], rowCount: current === ids[0] ? 0 : 1 };
      return { rows: [], rowCount: 0 };
    },
  };
  const modules = {
    crypto: { createHash: () => ({}) },
    "@/lib/db": {
      getClient: async () => client,
      query: async (_sql: string, [limit]: number[]) => {
        const rows = queue.splice(0, limit).map(row);
        if (rows.length) { claims.push(rows.length); current = rows[0].id; }
        return { rows };
      },
    },
    "../orders": {}, "../tenant": { beginTenantTx: async () => {} }, "../crypto": { decryptSecret: () => null },
    "../realtimeOutbox": {}, ".": {},
  };
  return { modules, claims };
}

for (const [file, run] of [["commands", "runDeliveryCommandBatch"], ["eventWorker", "runDeliveryEventBatch"]] as const) {
  test(`${run} holds one item at a time and goes on after a lost claim`, async () => {
    const { modules, claims } = queueHarness(["first", "second", "third"]);
    const worker = loadWithStubs(`apps/web/lib/bms/deliveryPlatforms/${file}.ts`, modules);
    const result = await worker[run](25);
    assert.deepEqual(claims, [1, 1, 1], "nothing waits behind a slow provider call with its lease running");
    assert.equal(result.claimed, 3);
    assert.equal(result.errors, 1, "only the lost claim");
    const none = queueHarness(["first", "second"]);
    const late = await loadWithStubs(`apps/web/lib/bms/deliveryPlatforms/${file}.ts`, none.modules)[run](25, 0);
    assert.equal(late.claimed, 0, "no new claim after the time budget");
  });
}

for (const [file, run, channel] of [["facebookProfile", "runFacebookProfileBackfill", "facebook"], ["lineProfile", "runLineProfileBackfill", "line"]] as const) {
  test(`${run} records an unreadable channel token instead of picking the same customers again`, async () => {
    const written: any[][] = [];
    const modules: Record<string, unknown> = {
      "@/lib/db": {
        query: async () => ({ rows: [{ tenant_id: A, external_ref: "FAKE-customer" }] }),
        getClient: async () => ({ release() {}, query: async (sql: string, args: any[]) => {
          if (sql.includes("profile_error")) written.push(args);
          return { rows: [], rowCount: 1 };
        } }),
      },
      "./tenant": { beginTenantTx: async () => {} },
      "./channels": { getChannel: async () => ({ channel, active: true, access_token: null, extra: {} }) },
      "./inbox": {}, "./customers": {}, "./crypto": {}, "./lineBotIdentity": {},
    };
    const profile = loadWithStubs(`apps/web/lib/bms/${file}.ts`, modules);
    const result = await profile[run]();
    assert.equal(result.failed, 1);
    assert.deepEqual(written, [[A, "FAKE-customer", "CHANNEL_TOKEN_UNREADABLE"]]);
  });
}
