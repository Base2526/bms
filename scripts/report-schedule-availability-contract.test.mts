// Scheduled reports are sent only when a cron owner runs report-digest. Until a deployment says so, nothing a
// customer reads may offer them, and nobody's plan rights or saved schedule may change because of it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { reportScheduleAvailable, unavailablePlanFeatures } from "../apps/web/lib/bms/featureAvailability.ts";
import { composePresalesRecommendation, extractPresalesNeeds } from "../apps/web/lib/bms/presalesAdvisor.ts";
import { composeBmsPlanReply, type PublicPlan } from "../apps/web/lib/bms/platformPresales.ts";
import { BMS_PRESALES_FAQ } from "../apps/web/lib/bms/platformPresalesFaq.ts";
import { resolveFeatureAccess } from "../apps/web/lib/bms/featurePolicy.ts";

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const KEY = "BMS_REPORT_SCHEDULE_AVAILABLE";
function withSwitch<T>(value: string | undefined, run: () => T): T {
  const before = process.env[KEY];
  if (value === undefined) delete process.env[KEY]; else process.env[KEY] = value;
  try { return run(); } finally { if (before === undefined) delete process.env[KEY]; else process.env[KEY] = before; }
}
const OFFERS = /ตั้งเวลารายงานเริ่มที่|ตั้งเวลาส่งรายงานเริ่ม|scheduled reports (?:start|require)/i;
const PAUSED = /ยังไม่เปิดให้ใช้|not open yet/;
const plan = (code: string, price: number): PublicPlan => ({
  code, name: code, price_monthly: price, price_yearly: price * 10, max_devices: 3, max_branches: 1, max_users: 5, max_channels: 3,
  max_products: 5000, max_orders_month: -1, ai_credits_monthly: 1000, verifiedAt: new Date().toISOString(),
  // listBmsPublicPlans() drops a paused feature from the included list.
  feature_keys: price && reportScheduleAvailable() ? ["REPORT_SCHEDULE"] : [], unavailable_feature_keys: unavailablePlanFeatures(),
});

test("off unless the deployment says exactly true", () => {
  for (const value of [undefined, "", "false", "1", "yes"]) assert.equal(withSwitch(value, reportScheduleAvailable), false, String(value));
  for (const value of ["true", " TRUE "]) assert.equal(withSwitch(value, reportScheduleAvailable), true, value);
  for (const file of ["docker-compose.yml", "docker-compose.dev.yml", "docker-compose.prod.yml"]) {
    assert.match(read(file), /^      BMS_REPORT_SCHEDULE_AVAILABLE: \$\{BMS_REPORT_SCHEDULE_AVAILABLE:-false\}$/m, file);
  }
});

test("the assistant never offers a report the server will not send, and offers it again when it does", () => {
  const faq = () => BMS_PRESALES_FAQ.find((entry) => entry.id === "reports")!.answer;
  for (const locale of ["th", "en"] as const) {
    const answers = () => [composeBmsPlanReply([plan("free", 0), plan("pro", 990)], locale), faq()[locale]];
    for (const answer of withSwitch(undefined, answers)) { assert.match(answer, PAUSED); assert.doesNotMatch(answer, OFFERS); }
    for (const answer of withSwitch("true", answers)) { assert.match(answer, OFFERS); assert.doesNotMatch(answer, PAUSED); }
  }
});

test("asking for scheduled reports does not sell a plan while they are paused", () => {
  const ask = () => composePresalesRecommendation([plan("free", 0), plan("pro", 990)], extractPresalesNeeds(["ต้องการตั้งเวลาส่งรายงาน"]), "th") ?? "";
  const paused = withSwitch(undefined, ask);
  assert.match(paused, PAUSED);
  assert.doesNotMatch(paused, /pro 990/);
  assert.doesNotMatch(withSwitch("true", ask), PAUSED);
});

test("plan rights stay the same whichever way the switch is set", () => {
  const rights = () => resolveFeatureAccess("pro", 2, false, false, ["REPORT_SCHEDULE"]);
  assert.deepEqual(withSwitch(undefined, rights), withSwitch("true", rights));
  assert.ok(rights().some((access) => access.feature === "REPORT_SCHEDULE" && access.allowed));
  for (const file of ["lib/bms/featurePolicy.ts", "lib/bms/featureAccess.ts", "lib/bms/reportDigest.ts"]) {
    assert.doesNotMatch(read(`apps/web/${file}`), /featureAvailability|BMS_REPORT_SCHEDULE_AVAILABLE/, file);
  }
});

test("every screen that shows the feature reads the server's answer", () => {
  assert.match(read("apps/web/app/(main)/HomePageClient.tsx"), /unavailable_feature_keys/);
  assert.match(read("apps/web/lib/bms/publicPackagePdf.ts"), /unavailable_feature_keys/);
  assert.match(read("apps/web/app/(admin)/admin/billing/page.tsx"), /unavailable_feature_keys/);
  assert.match(read("apps/web/app/(admin)/admin/settings/ReportSubscriptionCard.tsx"), /available/);
  assert.match(read("apps/web/app/(admin)/admin/report-schedule/page.tsx"), /report-schedule-paused/);
  assert.match(read("schema.graphql"), /unavailable_feature_keys: \[String!\]/);
});
