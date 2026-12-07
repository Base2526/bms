import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";

const root = path.resolve(import.meta.dirname, "..");
const require = createRequire(new URL("../apps/web/package.json", import.meta.url));
const ts = require("typescript") as typeof import("typescript");

test("order Kiosk source requires tenant-scoped immutable line evidence", async () => {
  const source = readFileSync(path.join(root, "apps/web/lib/bms/orderListRead.ts"), "utf8");
  const js = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const module = { exports: {} as Record<string, any> };
  let present = true;
  let readCount = 0;
  const client = { query: async (sql: string, params?: unknown[]) => {
    if (sql.includes("to_regclass")) return { rows: [{ present }] };
    readCount++;
    assert.match(sql, /m\.check_item_id\s*=\s*oi\.restaurant_check_item_id/);
    assert.match(sql, /m\.location_id\s*=\s*o\.location_id/);
    assert.match(sql, /s\.status\s*=\s*'ACCEPTED'/);
    assert.match(sql, /SELECT DISTINCT oi\.order_id, m\.submission_id/);
    assert.deepEqual(params, ["tenant-fixture", ["order-kiosk", "order-staff", "order-mixed"]]);
    return { rows: [
      { order_id: "order-kiosk", submission_id: "request-a" },
      { order_id: "order-mixed", submission_id: "request-a" },
      { order_id: "order-mixed", submission_id: "request-b" },
    ] };
  } };
  const mocks: Record<string, unknown> = {
    "@/lib/db": { query: async () => { throw new Error("unscoped Kiosk read"); } },
    "./restaurantKioskTenantRead": { kioskTenantRead: async (tenantId: string, work: (client: unknown) => Promise<unknown>) => {
      assert.equal(tenantId, "tenant-fixture");
      return work(client);
    } },
  };
  new Function("require", "module", "exports", js)((name: string) => {
    assert.ok(name in mocks, `Unexpected dependency: ${name}`);
    return mocks[name];
  }, module, module.exports);
  const load = module.exports.loadOrderKioskRequestCodes;
  const orderIds = ["order-kiosk", "order-staff", "order-mixed"];
  assert.deepEqual(await load("tenant-fixture", []), new Map());
  assert.equal(readCount, 0);
  assert.deepEqual(await load("tenant-fixture", orderIds), new Map([
    ["order-kiosk", ["request-a"]], ["order-staff", []], ["order-mixed", ["request-a", "request-b"]],
  ]));
  assert.equal(readCount, 1);
  present = false;
  assert.deepEqual(await load("tenant-fixture", orderIds), new Map(orderIds.map(id => [id, []])));
  assert.equal(readCount, 1, "missing migration must not break the Orders page");
});
