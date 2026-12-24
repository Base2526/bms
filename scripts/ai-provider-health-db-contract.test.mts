// What /admin/env and the sidebar badge say about the AI providers, on the real platform-wide table.
// No provider is called: only the recorder and the readers run.
// Run: cd apps/web && npm run test:db:suite -- ai-provider-health
import assert from "node:assert/strict";
import test, { after, before } from "node:test";

import { query } from "../apps/web/lib/db.ts";
import {
  countUnhealthyAiProviders, listAiProviderHealth, recordProviderError, recordProviderSuccess, setAiProviderStatus,
} from "../apps/web/lib/bms/aiProviderHealth.ts";

const staleBefore = process.env.BMS_AI_HEALTH_STALE_MINUTES;
let original: any[] = [];
let firstNewLog = "0";

const row = async () => (await listAiProviderHealth()).find((item) => item.provider === "anthropic" && item.purpose === "chat")!;
const transitions = async () => (await query<{ status: string }>(
  `SELECT status FROM bms_ai_provider_health_log
    WHERE provider = 'anthropic' AND purpose = 'chat' AND id > $1::bigint ORDER BY id`, [firstNewLog])).rows.map((item) => item.status);

before(async () => {
  delete process.env.BMS_AI_HEALTH_STALE_MINUTES;
  original = (await query(`SELECT * FROM bms_ai_provider_health`)).rows;
  firstNewLog = (await query<{ id: string }>(`SELECT COALESCE(MAX(id), 0)::text AS id FROM bms_ai_provider_health_log`)).rows[0].id;
  // Every provider starts quiet, so the badge count below belongs to this file alone.
  await query(`UPDATE bms_ai_provider_health SET status = 'unconfigured', status_detail = NULL,
                 last_error_at = NULL, last_success_at = NULL, last_checked_at = NULL`);
});

after(async () => {
  if (staleBefore === undefined) delete process.env.BMS_AI_HEALTH_STALE_MINUTES;
  else process.env.BMS_AI_HEALTH_STALE_MINUTES = staleBefore;
  for (const item of original) {
    await query(`UPDATE bms_ai_provider_health SET status = $3, status_detail = $4, last_error_at = $5,
                   last_success_at = $6, last_checked_at = $7 WHERE provider = $1 AND purpose = $2`,
    [item.provider, item.purpose, item.status, item.status_detail, item.last_error_at, item.last_success_at, item.last_checked_at]);
  }
  await query(`DELETE FROM bms_ai_provider_health_log WHERE id > $1::bigint`, [firstNewLog]);
});

test("a provider error is named by its HTTP status and raises the badge", async () => {
  assert.equal(await countUnhealthyAiProviders(), 0, "an unconfigured provider is not a fault");
  for (const [message, status] of [
    ["Anthropic API 401", "token_expired"],
    ["request failed (HTTP 403)", "token_expired"],
    ["Anthropic API 429", "rate_limited"],
    ["Anthropic API 500", "send_failed"],
    ["socket hang up after 401 ms", "send_failed"],
    [null, "send_failed"],
  ] as const) {
    await recordProviderError("anthropic", "chat", message);
    const current = await row();
    assert.equal(current.status, status, String(message));
    assert.equal(current.status_detail, message ?? "unspecified error");
    assert.ok(current.last_error_at);
  }
  assert.equal(await countUnhealthyAiProviders(), 1);
});

test("only a change of status is written to the history, and success clears the fault", async () => {
  await setAiProviderStatus("anthropic", "chat", "send_failed", "same fault");
  const before = await transitions();
  await recordProviderError("anthropic", "chat", "Anthropic API 500");
  await recordProviderError("anthropic", "chat", "Anthropic API 502");
  assert.deepEqual(await transitions(), before, "a repeated fault adds no history row");

  const failedAt = (await row()).last_error_at;
  await recordProviderSuccess("anthropic", "chat");
  await recordProviderSuccess("anthropic", "chat");
  const current = await row();
  assert.deepEqual([current.status, current.status_detail], ["connected", null]);
  assert.equal(current.last_error_at, failedAt, "the time of the last fault stays readable");
  for (const value of [current.last_success_at, current.last_checked_at]) {
    assert.match(String(value), /^\d{4}-\d{2}-\d{2}T.*Z$/, "GraphQL String! fields need ISO text, not a Date");
  }
  assert.deepEqual(await transitions(), [...before, "connected"]);
  assert.equal(await countUnhealthyAiProviders(), 0);
});

test("a success nobody has re-checked for too long is reported as stale, not healthy", async () => {
  await recordProviderSuccess("anthropic", "chat");
  await query(`UPDATE bms_ai_provider_health SET last_checked_at = now() - interval '61 minutes'
                WHERE provider = 'anthropic' AND purpose = 'chat'`);
  assert.equal((await row()).status, "stale");
  assert.equal(await countUnhealthyAiProviders(), 1, "the badge and the page agree");

  process.env.BMS_AI_HEALTH_STALE_MINUTES = "120";
  assert.equal((await row()).status, "connected");
  assert.equal(await countUnhealthyAiProviders(), 0);
  delete process.env.BMS_AI_HEALTH_STALE_MINUTES;
});
