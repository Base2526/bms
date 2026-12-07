// =============================================================
// Admin shift and sales/management reports follow the user's branch scope
// (POS + backend recheck 2026-12-07, K9a).
// -------------------------------------------------------------
// A user limited by bms_user_allowed_locations used to read every branch through the admin shift
// overview/export, admin open/close shift, the report.view resolvers, saved reports of
// single-location types, and the staff assistant's sales/top/inventory tools.
// pos-shift-ops-db-contract proves the overview SQL filter on a throwaway database.
// =============================================================
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { loadWithStubs } from "./testing/webhookHarness.mts";

const read = (rel: string) => readFileSync(new URL(`../apps/web/${rel}`, import.meta.url), "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .split(/\r?\n/)
  .map((line) => line.replace(/^\s*\/\/.*$/, ""))
  .join("\n");

function locationsWith(scopes: Record<string, string[]>) {
  const query = async (sql: string, params: unknown[]) => {
    const userId = String(params[1]);
    if (sql.includes("AS scoped")) return { rows: [{ scoped: userId in scopes }], rowCount: 1 };
    if (sql.includes("JOIN bms_user_allowed_locations")) {
      const rows = (scopes[userId] ?? []).map((id) => ({ id, code: id, name: id }));
      return { rows, rowCount: rows.length };
    }
    throw new Error(`unexpected SQL: ${sql.slice(0, 80)}`);
  };
  return loadWithStubs("apps/web/lib/bms/locations.ts", {
    "./entitlements": { requireCapacityForUpsert: async () => {} },
    "@/lib/db": { query, getClient: async () => assert.fail("read-only helper must not open a tx") },
    "./tenant": { beginTenantTx: async () => {} },
    "./locationParking": {
      normalizeLocationParking: (v: unknown) => v,
      publicLocationParking: (v: unknown) => v,
      readLocationParking: () => null,
    },
    "./thaiAddress": { resolveThaiAddressCodesInTx: async () => null },
  });
}

test("resolveReportLocationScope keeps unrestricted users and narrows restricted ones", async () => {
  const mod = locationsWith({ single: ["b1"], multi: ["b1", "b2"], none: [] });
  const resolve = mod.resolveReportLocationScope as (t: string, u: string | null, r?: string | null) => Promise<any>;
  assert.deepEqual(await resolve("t", "owner", null), { ok: true, locationId: null }, "unrestricted = whole shop");
  assert.deepEqual(await resolve("t", "owner", "b9"), { ok: true, locationId: "b9" });
  assert.deepEqual(await resolve("t", null, null), { ok: true, locationId: null }, "system job keeps its request");
  assert.deepEqual(await resolve("t", "single", null), { ok: true, locationId: "b1" }, "single branch is the default");
  assert.deepEqual(await resolve("t", "single", "b2"), { ok: false, reason: "OUT_OF_SCOPE" });
  assert.deepEqual(await resolve("t", "multi", "b2"), { ok: true, locationId: "b2" });
  assert.deepEqual(await resolve("t", "multi", null), { ok: false, reason: "PICK_BRANCH" }, "never the whole shop");
  assert.deepEqual(await resolve("t", "none", null), { ok: false, reason: "PICK_BRANCH" });
});

test("report.view resolvers pass the scoped branch, never the raw argument", () => {
  const src = read("graphql/bmsReports.ts");
  assert.equal((src.match(/await scopedLocation\(ctx, args\.locationId\)/g) ?? []).length, 4);
  assert.equal(/args\.locationId \?\? null/.test(src), false, "raw locationId must not reach a service");
});

test("admin shift overview and export are branch scoped", () => {
  const route = read("app/api/bms/pos-shifts/route.ts");
  assert.match(route, /allowedLocationIdsForUser\(auth\.tenantId, String\(auth\.adminId\)\)/);
  assert.match(route, /listPosShiftOverview\(auth\.tenantId, \{\s*allowedLocationIds,/);
  const exp = read("app/api/bms/pos-shifts/export/route.ts");
  const check = exp.indexOf("userCanAccessLocation(auth.tenantId, String(auth.adminId), locationId)");
  const load = exp.indexOf("getPosShiftExportData(auth.tenantId, shiftId, null)");
  assert.ok(check > 0 && load > check, "branch check runs before the export is built");
  const pos = read("lib/bms/pos.ts");
  assert.match(pos, /where\.push\(`s\.location_id = ANY\(\$\$\{params\.length\}::uuid\[\]\)`\)/);
  assert.match(pos, /FROM bms_pos_devices\s+WHERE tenant_id = \$1 AND \(\$2::uuid\[\] IS NULL OR location_id = ANY\(\$2::uuid\[\]\)\)/);
});

test("admin open/close shift refuse a device or shift outside the caller's branches", () => {
  const src = read("graphql/bmsPos.ts");
  const open = src.slice(src.indexOf("async bmsOpenPosShift("), src.indexOf("async bmsSetPharmacyCounterSettings("));
  assert.match(open, /posDeviceLocationId\(tenantId, args\.deviceId\)/);
  assert.ok(open.indexOf("userCanAccessLocation(tenantId, openedBy, deviceLocation)") < open.indexOf("openPosShift({"));
  const close = src.slice(src.indexOf("async bmsClosePosShift("));
  assert.match(close, /posShiftLocationId\(tenantId, args\.shiftId\)/);
  assert.ok(close.indexOf("userCanAccessLocation(tenantId, closedBy, shiftLocation)") < close.indexOf("closePosShift({"));
});

test("saved single-location reports default or refuse for restricted users", () => {
  const src = read("lib/bms/reportEngine.ts");
  assert.match(src, /if \(!locationId && allowedLocationIds && !LOCATION_SENSITIVE_REPORT_TYPES\.has\(reportType\)\)/);
  assert.match(src, /locationId = allowedLocationIds\[0\];/);
});

test("staff assistant report tools follow the same scope", () => {
  const src = read("lib/bms/tools/catalog.ts");
  assert.match(src, /getInventorySummary\(ec\.tenantId, scope\.locationId\)/);
  assert.match(src, /getSalesSummary\(ec\.tenantId, from, to, reportScope\.locationId\)/);
  assert.match(src, /getTopSellingProducts\(ec\.tenantId, from, to, limit, reportScope\.locationId\)/);
  assert.equal((src.match(/if \(reportScope\.locationId\) return \{ ok: false/g) ?? []).length, 2, "lifetime totals refuse restricted users");
  assert.equal((src.match(/allowedLocationIds: shiftScope,/g) ?? []).length, 2, "shift tool overview is scoped");
  assert.match(src, /!selectedLocation \|\| !shiftActorId \|\| !\(await userCanAccessLocation\(ec\.tenantId, shiftActorId, selectedLocation\)\)/, "fails closed without a user");
});
