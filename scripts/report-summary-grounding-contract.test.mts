import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { composeSelectedReportFacts } from "../apps/web/lib/bms/reportSummaryFacts.ts";

const doc = {
  title: "Sales Report",
  subtitle: "2026-11-01 – 2026-11-30",
  meta: [
    { label: "Branch scope", value: "A — Main" },
    { label: "Revenue", value: "1,200" },
    { label: "Refunds recorded in period", value: "200" },
    { label: "Net revenue", value: "1,000" },
  ],
  sheets: [],
};

test("model selects report facts but backend composes the only text shown", () => {
  const summary = composeSelectedReportFacts(doc, '{"indices":[2,0]}');
  assert.equal(summary, "Sales Report. 2026-11-01 – 2026-11-30. Branch scope: A — Main. Net revenue: 1,000. Revenue: 1,200.");
  assert.doesNotMatch(summary!, /profit|forecast|1,999/i);
});

test("malformed, invented, duplicated or out-of-range model selections fail closed", () => {
  for (const raw of [
    "Net profit increased to 1,999", '{"indices":[9]}', '{"indices":[]}',
    '{"indices":[0,0]}', '{"indices":[0],"claim":"profit grew"}',
    '{"indices":[1.5]}', '{"indices":["0"]}', '{"indices":[0,1,2,3]}',
  ]) assert.equal(composeSelectedReportFacts(doc, raw), null, raw);
  assert.equal(composeSelectedReportFacts({ ...doc, meta: [doc.meta[0]] }, '{"indices":[0]}'), null);
});

test("generation stores only server-composed summary and preserves failed provider usage", () => {
  const source = readFileSync(new URL("../apps/web/lib/bms/reportEngine.ts", import.meta.url), "utf8");
  const body = source.split("async function draftSummary(")[1]?.split("const FORMAT_MIME", 1)[0] ?? "";
  assert.match(body, /composeSelectedReportFacts\(doc, raw\)/);
  assert.match(body, /status: summary \? "completed" : "failed"/);
  assert.match(body, /return summary;/);
  assert.doesNotMatch(body, /return raw;/);
});
