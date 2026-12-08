import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(new URL("../apps/web/lib/bms/reportEngine.ts", import.meta.url), "utf8");

test("generated report history and download enforce branch scope for every report type", () => {
  const scope = source.split("const GENERATED_REPORT_SCOPE_SQL = `")[1]?.split("`;", 1)[0] ?? "";
  assert.doesNotMatch(scope, /report_type NOT IN/);
  assert.match(scope, /\$3::text\[\] IS NULL/);
  assert.match(scope, /params->>'locationId' = ANY\(\$3::text\[\]\)/);
  assert.match(scope, /jsonb_array_length\(CASE WHEN jsonb_typeof\(params->'locationIds'\) = 'array'/);
  assert.match(scope, /END\) > 0/);
  assert.match(scope, /NOT EXISTS \(/);
  assert.match(source.split("export async function listGeneratedReports")[1], /AND \$\{GENERATED_REPORT_SCOPE_SQL\}/);
  assert.match(source.split("export async function findGeneratedReportByFileId")[1], /AND \$\{GENERATED_REPORT_SCOPE_SQL\}/);
});
