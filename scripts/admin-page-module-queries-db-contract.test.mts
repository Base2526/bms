// One refused field turns a whole GraphQL response into HTTP 403, so an admin query that mixes a
// module's field with Stock Core data takes the page down for a shop without that module. This runs
// every admin query against the real resolvers as a shop that enforces modules and enabled none.
// Run: cd apps/web && npm run test:db:suite -- admin-page-module-queries
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { execute, isEnumType, isInputObjectType, isListType, isNonNullType, parse, typeFromAST } from "../apps/web/node_modules/graphql/index.js";
import { query } from "../apps/web/lib/db.ts";
import { buildBmsGraphqlSchema } from "../apps/web/graphql/schema.ts";
import { withCostingFixture } from "./testing/restaurantCostingFixture.mts";

const web = path.resolve(import.meta.dirname, "../apps/web");
const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const full = path.join(dir, name);
  return statSync(full).isDirectory() ? walk(full) : /\.tsx?$/.test(name) ? [full] : [];
});
const files = ["app/(admin)", "components", "app/hooks"].flatMap((dir) => walk(path.join(web, dir)));

/** Mixed on purpose. The page must not send it, or must cope, when the module is off: say how. */
const REVIEWED: Record<string, string> = {
  "app/(admin)/admin/inbox/realtime-diagnostics/page.tsx": "a page of the customer module",
  "app/(admin)/admin/loyalty/page.tsx": "a page of the customer module",
  "app/(admin)/admin/pos-devices/page.tsx": "a page of the POS module",
  "app/(admin)/admin/pos-readiness/page.tsx": "a page of the POS module",
  "app/(admin)/admin/restaurant-floor/page.tsx": "a page of the POS module",
  "app/(admin)/admin/reports/page.tsx": "waits for the modules, then picks the query that fits (stock-first smoke)",
  "app/(admin)/admin/settings/ReportSubscriptionCard.tsx": "settings shows this tab only with POS or ORDERS (stock-first smoke)",
};

/** Any value of the right shape: a module refusal comes before the arguments are used. */
function anyValue(type: any): unknown {
  if (!isNonNullType(type)) return undefined;
  const inner = type.ofType as any;
  if (isListType(inner)) return [];
  if (isEnumType(inner)) return inner.getValues()[0].value;
  if (isInputObjectType(inner)) {
    return Object.fromEntries(Object.values(inner.getFields()).filter((field: any) => isNonNullType(field.type))
      .map((field: any) => [field.name, anyValue(field.type)]));
  }
  return ({ Int: 1, Float: 1, Boolean: true, ID: randomUUID(), String: "2026-12-01" } as Record<string, unknown>)[inner.name] ?? null;
}

test("no admin query mixes a module's field with data the shop may read", async () => withCostingFixture(async (f) => {
  await query(`INSERT INTO bms_tenant_module_entitlements (tenant_id, modules) VALUES ($1, '{}')`, [f.tenant]);
  const schema = buildBmsGraphqlSchema();
  const mixed: string[] = [];
  let checked = 0;
  for (const file of files) {
    for (const [, source] of readFileSync(file, "utf8").matchAll(/gql`([^`]*)`/g)) {
      if (source.includes("${")) continue;
      const document: any = parse(source);
      const operation = document.definitions.find((item: any) => item.operation === "query");
      if (!operation || operation.selectionSet.selections.length < 2) continue;
      checked += 1;
      const variableValues = Object.fromEntries((operation.variableDefinitions ?? [])
        .map((item: any) => [item.variable.name.value, anyValue(typeFromAST(schema as any, item.type))]).filter((item: any) => item[1] !== undefined));
      const refusedFields: string[] = [], allowedFields: string[] = [];
      // One root field at a time: in one response a refused non-null field hides its neighbours.
      for (const field of operation.selectionSet.selections) {
        const single = { ...document, definitions: document.definitions.map((item: any) => item === operation
          ? { ...operation, selectionSet: { ...operation.selectionSet, selections: [field] } } : item) };
        const result: any = await execute({ schema: schema as any, document: single, contextValue: f.ctx("Administrator"), variableValues });
        const refused = (result.errors ?? []).some((error: any) => /^BUSINESS_MODULE/.test(error.extensions?.reason ?? ""));
        (refused ? refusedFields : allowedFields).push(field.name.value);
      }
      if (refusedFields.length && allowedFields.length) {
        mixed.push(`${path.relative(web, file)} · ${refusedFields.join(",")} with ${allowedFields.join(",")}`);
      }
    }
  }
  assert.ok(checked >= 40, `only ${checked} queries were found`);
  const unexplained = mixed.filter((item) => !Object.keys(REVIEWED).some((key) => item.startsWith(key)));
  assert.deepEqual(unexplained, [], "split the query, or explain it in REVIEWED");
  assert.deepEqual(Object.keys(REVIEWED).filter((key) => !mixed.some((item) => item.startsWith(key))), [], "stale explanations");
}));
