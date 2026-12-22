// Marketing campaign extension (10.175): purchase-history filter validation, pilot send gate,
// and the source rules that keep coupon issuance and attribution honest.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { campaignLabel } from "../apps/web/lib/bms/retentionCampaignLabels.ts";
import {
  audienceFilterParams, audienceFilterSql, EMPTY_AUDIENCE_FILTER, isEmptyAudienceFilter, normalizeRetentionAudienceFilter,
} from "../apps/web/lib/bms/retentionAudienceFilter.ts";
import { retentionSendEnabled } from "../apps/web/lib/bms/retentionCampaigns.ts";

const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").split(/\r?\n/).map(l => l.replace(/^\s*\/\/.*$/, "")).join("\n");
const service = stripComments(readFileSync(new URL("../apps/web/lib/bms/retentionCampaigns.ts", import.meta.url), "utf8"));
const migration = readFileSync(new URL("../db/migrations/10.175__bms_campaign_audience_attribution.sql", import.meta.url), "utf8");

test("an empty or missing filter keeps the existing audience", () => {
  assert.deepEqual(normalizeRetentionAudienceFilter(null), EMPTY_AUDIENCE_FILTER);
  assert.deepEqual(normalizeRetentionAudienceFilter({}), EMPTY_AUDIENCE_FILTER);
  assert.ok(isEmptyAudienceFilter(normalizeRetentionAudienceFilter({ minSpend: "", purchasedSkus: [] })));
});

test("filters normalise bounds and SKUs, and reject what cannot be meant", () => {
  const f = normalizeRetentionAudienceFilter({ minFrequency: 3, minSpend: 1500, maxSpend: "9000.5",
    purchasedSkus: [" LATTE ", "CAKE", "LATTE"], purchasedWithinDays: 60 });
  assert.equal(f.minSpend, "1500");
  assert.equal(f.maxSpend, "9000.5");
  assert.deepEqual(f.purchasedSkus, ["CAKE", "LATTE"]);
  assert.deepEqual(audienceFilterParams(f), [3, null, "1500", "9000.5", null, null, ["CAKE", "LATTE"], 60]);
  assert.deepEqual(audienceFilterParams(EMPTY_AUDIENCE_FILTER).slice(6), [null, 365]);
  for (const bad of [[], "x", { unknown: 1 }, { minFrequency: 0 }, { minFrequency: 1.5 }, { minFrequency: 5, maxFrequency: 2 },
    { minSpend: "10", maxSpend: "9.99" }, { minSpend: "1.234" }, { minSpend: -1 }, { minRecencyDays: 40, maxRecencyDays: 10 },
    { purchasedWithinDays: 30 }, { purchasedSkus: ["", "A"] }, { purchasedSkus: "A" }, { purchasedSkus: Array(21).fill("A") }])
    assert.throws(() => normalizeRetentionAudienceFilter(bad), /RETENTION_AUDIENCE_FILTER_INVALID/, JSON.stringify(bad));
});

test("the filter SQL only narrows the case audience and binds every value", () => {
  const sql = audienceFilterSql(5);
  for (let i = 5; i <= 12; i++) assert.ok(sql.includes(`$${i}::`), `$${i}`);
  assert.equal(sql.includes("$13"), false);
  assert.match(sql, /o\.tenant_id=rc\.tenant_id AND o\.customer_id=rc\.customer_id/);
  assert.match(sql, /o\.status IN \('PAID','PACKING','SHIPPED','COMPLETED'\)/);
  assert.equal(/\bOR\s+NOT\b/i.test(sql), false);
});

test("real sends need the global flag AND the tenant on the pilot allowlist", () => {
  const t = "AAAAAAAA-0000-4000-8000-000000000001";
  assert.equal(retentionSendEnabled(t, {}), false);
  assert.equal(retentionSendEnabled(t, { BMS_RETENTION_SEND_PILOT_TENANTS: t }), false);
  assert.equal(retentionSendEnabled(t, { BMS_RETENTION_SEND_ENABLED: "true" }), false);
  assert.equal(retentionSendEnabled(t, { BMS_RETENTION_SEND_ENABLED: "true", BMS_RETENTION_SEND_PILOT_TENANTS: "other" }), false);
  assert.equal(retentionSendEnabled(t, { BMS_RETENTION_SEND_ENABLED: "TRUE", BMS_RETENTION_SEND_PILOT_TENANTS: t }), false);
  assert.equal(retentionSendEnabled(t, { BMS_RETENTION_SEND_ENABLED: "true", BMS_RETENTION_SEND_PILOT_TENANTS: ` other , ${t.toLowerCase()} ` }), true);
  for (const file of ["docker-compose.yml", "docker-compose.dev.yml", "docker-compose.prod.yml"])
    assert.match(readFileSync(new URL(`../${file}`, import.meta.url), "utf8"), /BMS_RETENTION_SEND_PILOT_TENANTS: \$\{BMS_RETENTION_SEND_PILOT_TENANTS:-\}/, file);
});

test("provider acceptance marks the case contacted and coupon issuance never resets a used coupon", () => {
  assert.match(service, /UPDATE bms_retention_cases SET status='CONTACTED',contacted_at=COALESCE\(contacted_at,\s*now\(\)\)/);
  assert.match(service, /ALREADY_IN_WALLET/);
  assert.match(service, /SAVEPOINT/);
  assert.equal(/coupon_issue_status[^;]*'REDEEMED'/.test(service), false);
});

test("attribution reports its window, holdout and caveat rather than claiming causation", () => {
  assert.match(service, /CAMPAIGN_ATTRIBUTION_DAYS\s*=\s*30/);
  assert.match(service, /export async function retentionCampaignAttribution/);
  assert.match(service, /holdout/i);
  assert.match(service, /caveat/);
});

test("10.175 is additive, constrained and keeps a rollback note", () => {
  assert.match(migration, /ADD COLUMN IF NOT EXISTS audience_filter JSONB NOT NULL DEFAULT '\{\}'/);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS issue_linked_coupon BOOLEAN NOT NULL DEFAULT FALSE/);
  assert.match(migration, /ISSUED.*ALREADY_IN_WALLET.*COUPON_UNAVAILABLE.*FAILED/s);
  assert.match(migration, /ROLLBACK/i);
  assert.equal(/\bDROP\s+(TABLE|COLUMN)\b(?![^\n]*--)/i.test(migration.replace(/--[^\n]*/g, "")), false);
});

test("every campaign status and reason has Thai and English wording", () => {
  const code = service.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const codes = new Set([...code.matchAll(/(?:status|reason|suppression)\s*[:=]\s*"([A-Z_]+)"/g)].map(m => m[1]));
  // The one-click opt-out page has its own wording; this admin page never receives its token error.
  codes.delete("INVALID_TOKEN");
  const table = readFileSync(new URL("../db/migrations/10.167__bms_retention_campaigns.sql", import.meta.url), "utf8")
    + migration.replace(/--[^\n]*/g, "");
  for (const list of table.matchAll(/status\s+IN\s*\(([^)]+)\)/g)) for (const m of list[1].matchAll(/'([A-Z_]+)'/g)) codes.add(m[1]);
  assert.ok(codes.size > 35, `found only ${codes.size} codes`);
  for (const c of codes) {
    assert.match(campaignLabel(c, "th"), /[\u0E00-\u0E7F]/, `${c} has no Thai wording`);
    assert.notEqual(campaignLabel(c, "en"), c, `${c} has no English wording`);
  }
});

test("a purchase filter that was typed but not applied stops the save instead of being dropped", () => {
  const page = readFileSync(new URL("../apps/web/app/(admin)/admin/retention-campaigns/page.tsx", import.meta.url), "utf8");
  const guard = page.indexOf("JSON.stringify(typed) !== JSON.stringify(audienceFilter)");
  const save = page.indexOf('"bmsCreateRetentionCampaignDraft");');
  assert.ok(guard > 0 && save > guard, "the guard must run before the draft is created");
  assert.match(page.slice(guard, save), /setAudienceFilter\(typed\);[\s\S]*?message\.warning[\s\S]*?return;/);
});
