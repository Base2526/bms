// Migration 10.179 on a real schema: who may write module access, who may read it, and what a
// repeat or a race does. Run: cd apps/web && npm run test:db:suite -- module-access
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test, { after, before } from "node:test";

import { getClient, query } from "../apps/web/lib/db.ts";
import {
  BusinessModuleAccessError, getBusinessModules, setBusinessModuleAccess,
} from "../apps/web/lib/bms/businessModules.ts";
import { beginTenantTx } from "../apps/web/lib/bms/tenant.ts";
import { bmsStoreProfileResolvers } from "../apps/web/graphql/bmsStoreProfile.ts";

const STAMP = `${Date.now()}-${process.pid}`;
const TABLES = ["bms_tenant_module_entitlements", "bms_tenant_deployment_profiles"];
type Shop = { id: string; admin: string; manager: string };
let shop: Shop;
let other: Shop;

async function createShop(label: string): Promise<Shop> {
  const id = (await query<{ id: string }>(
    `INSERT INTO bms_tenants (name, slug, plan) VALUES ($1, $2, 'business') RETURNING id`,
    [`FAKE module access ${label}`, `fake-module-access-${label}-${STAMP}`])).rows[0].id;
  const user = async (role: string) => (await query<{ id: string }>(
    `INSERT INTO users (name, username, email, role, role_id, tenant_id, password_hash, fake_test)
     SELECT 'FAKE module access', $2, $2, $3::text, r.id, $1, 'x', TRUE FROM roles r WHERE r.name = $3::text LIMIT 1
     RETURNING id`, [id, `fake-module-${label}-${role.toLowerCase()}-${STAMP}@example.invalid`, role])).rows[0].id;
  return { id, admin: await user("Administrator"), manager: await user("Manager") };
}
const staff = (id: string) => ({ actor: id, actorUserId: id, actorKind: "STAFF" }) as any;
const saved = async (tenant: string) => (await query<{ modules: string[] }>(
  `SELECT modules FROM bms_tenant_module_entitlements WHERE tenant_id = $1`, [tenant])).rows[0]?.modules ?? null;
const audits = async (tenant: string) => Number((await query<{ n: string }>(
  `SELECT COUNT(*) AS n FROM bms_audit_log WHERE tenant_id = $1 AND action = 'store.business_module_entitlements'`,
  [tenant])).rows[0].n);

/** One statement as the application role, always rolled back; returns its SQLSTATE or row count. */
async function asApp(tenant: string | null, sql: string, params: unknown[] = []): Promise<string | number> {
  const client = await getClient();
  try {
    if (tenant) await beginTenantTx(client, tenant);
    else { await client.query("BEGIN"); await client.query("SET LOCAL ROLE bms_app"); }
    return (await client.query(sql, params)).rowCount ?? 0;
  } catch (error: any) {
    return String(error.code);
  } finally {
    await client.query("ROLLBACK").catch(() => {});
    client.release();
  }
}

before(async () => { shop = await createShop("a"); other = await createShop("b"); });
after(async () => {
  for (const item of [shop, other]) if (item) {
    await query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [[item.admin, item.manager]]).catch(() => {});
  }
});

test("only the shop's Administrator can open modules, and only after confirming", async () => {
  const set = (bmsStoreProfileResolvers as any).Mutation.bmsSetBusinessModuleAccess;
  const ctx = (role: string, id: string) => ({ scope: "admin", tenantId: shop.id, admin: { id, role, tenant_id: shop.id } });
  const code = (expected: string) => (error: any) => error.extensions?.code === expected;
  await assert.rejects(set(null, { modules: ["POS"], confirmed: true }, ctx("Manager", shop.manager)), code("FORBIDDEN"));
  await assert.rejects(set(null, { modules: ["POS"], confirmed: true }, { scope: "admin", tenantId: shop.id }));
  await assert.rejects(set(null, { modules: ["POS"], confirmed: false }, ctx("Administrator", shop.admin)), code("BAD_USER_INPUT"));
  await assert.rejects(set(null, { modules: ["PAYROLL"], confirmed: true }, ctx("Administrator", shop.admin)), code("BAD_USER_INPUT"));
  assert.equal(await saved(shop.id), null, "a refused request enrolls nobody");
  assert.equal(await audits(shop.id), 0);

  const result = await set(null, { modules: ["POS"], confirmed: true }, ctx("Administrator", shop.admin));
  assert.deepEqual([result.accessEnforced, result.accessModules], [true, ["POS"]]);
  assert.equal(await audits(shop.id), 1);
  assert.equal(await saved(other.id), null, "the other shop is not enrolled");
});

test("a repeated request keeps the same grant and leaves evidence for each attempt", async () => {
  await setBusinessModuleAccess(shop.id, ["POS"], staff(shop.admin));
  assert.deepEqual(await saved(shop.id), ["POS"]);
  assert.equal(await audits(shop.id), 2);
  assert.equal((await query(`SELECT 1 FROM bms_tenant_module_entitlements WHERE tenant_id = $1`, [shop.id])).rowCount, 1);
});

test("two people adding different modules at once never drop each other's module", async () => {
  const results = await Promise.allSettled([
    setBusinessModuleAccess(shop.id, ["POS", "ORDERS"], staff(shop.admin)),
    setBusinessModuleAccess(shop.id, ["POS", "CRM"], staff(shop.admin)),
  ]);
  const refused = results.filter((item) => item.status === "rejected") as PromiseRejectedResult[];
  assert.equal(refused.length, 1, "the second writer must see the first one's module");
  assert.ok(refused[0].reason instanceof BusinessModuleAccessError);
  assert.equal(refused[0].reason.reason, "MODULES_CANNOT_BE_DISABLED");
  const winner = results.find((item) => item.status === "fulfilled") as PromiseFulfilledResult<any>;
  assert.deepEqual(await saved(shop.id), winner.value.accessModules);
  assert.equal(await audits(shop.id), 3, "a refused change is not audited as done");
});

test("the application role reads and writes only the shop it is working for", async () => {
  await query(`INSERT INTO bms_tenant_deployment_profiles (tenant_id, deployment_mode, branch_policy)
               VALUES ($1, 'OFFLINE_LOCAL', 'SINGLE_MAIN')`, [shop.id]);
  for (const table of TABLES) {
    assert.equal(await asApp(shop.id, `SELECT 1 FROM ${table}`), 1, `${table}: the shop reads its own row`);
    assert.equal(await asApp(other.id, `SELECT 1 FROM ${table}`), 0, `${table} leaked another shop's row`);
    assert.equal(await asApp(null, `SELECT 1 FROM ${table}`), 0, `${table} without a shop must show nothing`);
    assert.equal(await asApp(shop.id, `DELETE FROM ${table}`), "42501", `${table}: no delete`);
  }
  const grant = `INSERT INTO bms_tenant_module_entitlements (tenant_id, modules) VALUES ($1, '{POS}')`;
  const profile = `INSERT INTO bms_tenant_deployment_profiles (tenant_id, deployment_mode, branch_policy) VALUES ($1, 'ONLINE_CLOUD', 'MULTI_BRANCH')`;
  for (const sql of [grant, profile]) {
    assert.equal(await asApp(other.id, sql, [other.id]), 1, "positive control: a shop can write its own row");
    assert.equal(await asApp(shop.id, sql, [other.id]), "42501", "writing for another shop");
    assert.equal(await asApp(null, sql, [other.id]), "42501", "writing with no shop chosen");
  }
  assert.equal(await asApp(other.id, `UPDATE bms_tenant_module_entitlements SET modules = '{}'`), 0, "another shop's row is out of reach");
  assert.equal(await asApp(shop.id, `UPDATE bms_tenant_module_entitlements SET tenant_id = $1`, [other.id]), "42501");
  assert.equal(await asApp(shop.id, `UPDATE bms_tenant_module_entitlements SET created_by = NULL`), "42501");
  assert.equal(await asApp(shop.id, `UPDATE bms_tenant_deployment_profiles SET branch_policy = 'MULTI_BRANCH'`), "42501",
    "a Local install cannot be turned into a multi-branch one by the application");
});

test("the database refuses unknown modules and mismatched profiles", async () => {
  await assert.rejects(query(`UPDATE bms_tenant_module_entitlements SET modules = '{PAYROLL}' WHERE tenant_id = $1`, [shop.id]),
    (error: any) => error.code === "23514");
  await assert.rejects(query(`INSERT INTO bms_tenant_deployment_profiles (tenant_id, deployment_mode, branch_policy)
    VALUES ($1, 'OFFLINE_LOCAL', 'MULTI_BRANCH')`, [other.id]), (error: any) => error.code === "23514");
});

test("running the migration again keeps enrolled shops, constraints and policies", async () => {
  const dir = new URL("../db/migrations/", import.meta.url);
  const file = readdirSync(dir).find((name) => name.startsWith("10.179__"))!;
  const shape = async () => (await query(
    `SELECT (SELECT array_agg(conrelid::regclass || ' ' || conname || ' ' || pg_get_constraintdef(oid) ORDER BY conrelid::regclass::text, conname)
               FROM pg_constraint WHERE conrelid = ANY($1::regclass[])) AS constraints,
            (SELECT array_agg(tablename || ' ' || policyname || ' ' || qual || ' ' || with_check ORDER BY tablename, policyname)
               FROM pg_policies WHERE tablename = ANY($2::text[])) AS policies,
            (SELECT array_agg(table_name || ' ' || column_name || ' ' || privilege_type ORDER BY table_name, column_name, privilege_type)
               FROM information_schema.column_privileges WHERE grantee = 'bms_app' AND table_name = ANY($2::text[])) AS grants,
            (SELECT array_agg(relname || relrowsecurity || relforcerowsecurity ORDER BY relname)
               FROM pg_class WHERE oid = ANY($1::regclass[])) AS rls`, [TABLES, TABLES])).rows[0];
  const before = { shape: await shape(), state: await getBusinessModules(shop.id) };
  assert.equal(before.state.accessEnforced, true);
  const client = await getClient();
  try {
    await client.query("BEGIN");
    await client.query(readFileSync(new URL(file, dir), "utf8"));
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
  assert.deepEqual({ shape: await shape(), state: await getBusinessModules(shop.id) }, before);
  assert.equal(await saved(other.id), null, "a rerun enrolls no shop");
});
