import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { query } from "../apps/web/lib/db.ts";
import { assertCostingTestDatabase } from "./testing/restaurantCostingFixture.mts";

const source = readFileSync(new URL("../apps/web/lib/bms/reportEngine.ts", import.meta.url), "utf8");
const scope = source.split("const GENERATED_REPORT_SCOPE_SQL = `")[1]?.split("`;", 1)[0];
assert.ok(scope, "extract the production report-history/download predicate");
const predicate = scope.replaceAll("$3::text[]", "$2::text[]");

test("saved report branch predicate rejects another branch, all-branch history, and malformed scope", async () => {
  await assertCostingTestDatabase();
  const allowed = ["branch-a", "branch-b"];
  const permitted = async (params: object, branches: string[] | null) => {
    const result = await query(
      `WITH generated(params) AS (VALUES ($1::jsonb)) SELECT COALESCE(${predicate}, false) AS permitted FROM generated`,
      [JSON.stringify(params), branches],
    );
    return result.rows[0].permitted as boolean;
  };
  assert.equal(await permitted({}, null), true, "unrestricted administrator sees shop-wide history");
  assert.equal(await permitted({ locationId: "branch-a" }, ["branch-a"]), true);
  assert.equal(await permitted({ locationId: "branch-b" }, ["branch-a"]), false);
  assert.equal(await permitted({}, ["branch-a"]), false, "historical all-branch file fails closed");
  assert.equal(await permitted({ locationId: null, locationIds: allowed }, allowed), true);
  assert.equal(await permitted({ locationIds: allowed }, ["branch-a"]), false);
  assert.equal(await permitted({ locationIds: [] }, ["branch-a"]), false);
  assert.equal(await permitted({ locationIds: {} }, ["branch-a"]), false);
  assert.equal(await permitted({ locationIds: ["branch-a"] }, []), false);
});
