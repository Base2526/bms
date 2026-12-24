// The order email resolvers called for real: permission, confirmation, branch, shop, module and bad ids.
// Run: cd apps/web && npm run test:db:suite -- order-email-resolvers
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

Object.assign(process.env, { MAIL_PROVIDER: "smtp", MAIL_FROM: "shop@example.test", SMTP_HOST: "127.0.0.1",
  SMTP_PORT: "1", SMTP_USER: "FAKE", SMTP_PASS: "FAKE" });

import { query } from "../apps/web/lib/db.ts";
import { bmsOrdersResolvers } from "../apps/web/graphql/bmsOrders.ts";
import { ensureBmsGraphqlErrorCode } from "../apps/web/graphql/mobileErrorContract.ts";
import { withCostingFixture } from "./testing/restaurantCostingFixture.mts";

type Fixture = Parameters<Parameters<typeof withCostingFixture>[0]>[0];
const { Query, Mutation } = bmsOrdersResolvers as any;
const list = (ctx: any, limit?: number) => Query.bmsHeldOrderEmails(null, limit === undefined ? {} : { limit }, ctx);
const send = (ctx: any, held: { order: string; email: string }, extra: Record<string, unknown> = {}) =>
  Mutation.bmsResendOrderStatusEmail(null, { orderId: held.order, emailId: held.email, expectedAttempts: 1, confirmed: true, ...extra }, ctx);
const refused = (code: string, reason?: string) => (error: any) => {
  assert.equal(error.extensions?.code, code, error.message);
  if (reason) assert.equal(error.extensions?.reason, reason);
  return true;
};
const status = async (email: string) => (await query<any>(`SELECT status, attempts FROM bms_order_status_emails WHERE id = $1`, [email])).rows[0];
const audits = async (f: Fixture) => (await query(`SELECT 1 FROM bms_audit_log WHERE tenant_id = $1 AND action = 'order.email.resend'`, [f.tenant])).rowCount;

async function held(f: Fixture, location = f.location) {
  const customer = (await query<{ id: string }>(`INSERT INTO bms_customers (tenant_id, name, email) VALUES ($1, 'FAKE buyer', $2) RETURNING id`,
    [f.tenant, `buyer-${randomUUID()}@example.test`])).rows[0].id;
  const order = (await query<{ id: string }>(`INSERT INTO bms_orders (tenant_id, location_id, customer_id, channel, status, total_amount)
    VALUES ($1, $2, $3, 'web', 'PAID', 107) RETURNING id`, [f.tenant, location, customer])).rows[0].id;
  const email = (await query<{ id: string }>(`INSERT INTO bms_order_status_emails (tenant_id, order_id, status_key, status, attempts, finished_at)
    VALUES ($1, $2, 'paid', 'UNKNOWN', 1, now()) RETURNING id`, [f.tenant, order])).rows[0].id;
  return { order, email };
}

test("permission and confirmation come before anything is changed", async () => withCostingFixture(async (f) => {
  const item = await held(f);
  const nobody = f.ctx("FAKE role without permissions");
  await assert.rejects(list(nobody), refused("FORBIDDEN"));
  await assert.rejects(send(nobody, item), refused("FORBIDDEN"));
  await assert.rejects(list({ scope: "web" }), refused("UNAUTHENTICATED"));
  const boss = f.ctx("Administrator");
  await assert.rejects(send(boss, item, { confirmed: false }), refused("BAD_USER_INPUT"));
  assert.deepEqual([await status(item.email), await audits(f)], [{ status: "UNKNOWN", attempts: 1 }, 0]);
  assert.deepEqual((await list(boss)).map((row: any) => row.id), [item.email]);
  assert.equal(await send(boss, item), "QUEUED");
  assert.equal(await send(boss, item), "NOT_HELD", "a second click");
  assert.equal(await audits(f), 1);
}));

test("another branch and another shop are refused", async () => withCostingFixture(async (f) => {
  const mine = await held(f), elsewhere = await held(f, f.locations[1]);
  await query(`INSERT INTO bms_user_allowed_locations (tenant_id, user_id, location_id) VALUES ($1, $2, $3)`, [f.tenant, f.actor, f.location]);
  const boss = f.ctx("Administrator");
  assert.deepEqual((await list(boss)).map((row: any) => row.id), [mine.email]);
  await assert.rejects(send(boss, elsewhere), refused("FORBIDDEN"));
  assert.equal(await send(boss, { order: mine.order, email: elsewhere.email }), "NOT_HELD", "an allowed order does not open another one's email");
  await withCostingFixture(async (other) => {
    const stranger = other.ctx("Administrator");
    assert.deepEqual(await list(stranger), []);
    await assert.rejects(send(stranger, mine), refused("FORBIDDEN"));
  });
  assert.deepEqual([(await status(mine.email)).status, (await status(elsewhere.email)).status, await audits(f)], ["UNKNOWN", "UNKNOWN", 0]);
}));

test("a shop that enforces modules needs ORDERS or POS", async () => withCostingFixture(async (f) => {
  const item = await held(f);
  const enable = (modules: string[]) => query(`INSERT INTO bms_tenant_module_entitlements (tenant_id, modules) VALUES ($1, $2::text[])
    ON CONFLICT (tenant_id) DO UPDATE SET modules = EXCLUDED.modules`, [f.tenant, modules]);
  await enable(["CRM"]);
  await assert.rejects(list(f.ctx("Administrator")), refused("FORBIDDEN", "BUSINESS_MODULE_NOT_ENABLED"));
  await assert.rejects(send(f.ctx("Administrator"), item), refused("FORBIDDEN", "BUSINESS_MODULE_NOT_ENABLED"));
  assert.equal((await status(item.email)).status, "UNKNOWN");
  for (const module of ["ORDERS", "POS"]) {
    await enable([module]);
    assert.equal((await list(f.ctx("Administrator"))).length, 1, module);
  }
  assert.equal(await send(f.ctx("Administrator"), item), "QUEUED");
}));

test("ids that are not ids and odd limits get a safe answer, never database text", async () => withCostingFixture(async (f) => {
  const item = await held(f);
  const boss = f.ctx("Administrator");
  for (const bad of ["", "1", "' OR 1=1 --", `${item.email}x`]) {
    await assert.rejects(send(boss, { ...item, order: bad }), refused("FORBIDDEN"));
    assert.equal(await send(boss, { ...item, email: bad }), "NOT_HELD", bad);
  }
  for (const expectedAttempts of [-1, 0, 2_147_483_647]) assert.equal(await send(boss, item, { expectedAttempts }), "NOT_HELD");
  for (const limit of [-5, 0, 1, 2_147_483_647]) assert.equal((await list(boss, limit)).length, 1, String(limit));
  assert.equal((await status(item.email)).status, "UNKNOWN");
}));

test("a database error reaches a GraphQL client without the database's words", async () => {
  const cause = await query(`SELECT $1::uuid`, ["FAKE-not-an-id"]).then(() => null, (error) => error);
  assert.match(cause.message, /invalid input syntax/);
  const formatted = ensureBmsGraphqlErrorCode({ message: cause.message, extensions: { code: "INTERNAL_SERVER_ERROR" } } as any, { originalError: cause });
  assert.doesNotMatch(JSON.stringify(formatted), /invalid input|uuid|FAKE-not-an-id/);
  assert.equal(formatted.extensions?.code, "INTERNAL_SERVER_ERROR");

  // Real errors of the kinds a resolver may rethrow as `new GraphQLError(error.message)`.
  for (const [sql, params] of [
    [`INSERT INTO bms_tenants (name) VALUES (NULL)`, []], [`SELECT no_such_column FROM bms_orders`, []], [`SELECT 1 FROM fake_missing_table`, []],
    [`SELECT 99999999999::int`, []], [`SELECT 1/0`, []], [`SELECT fake_missing_function()`, []], [`SELECT 'x'::numeric`, []], [`SELEC 1`, []],
    [`INSERT INTO bms_order_status_emails (tenant_id, order_id, status_key) VALUES ($1, $1, 'paid')`, [randomUUID()]],
  ] as [string, unknown[]][]) {
    const error = await query(sql, params).then(() => assert.fail(sql), (caught) => caught);
    const rethrown = ensureBmsGraphqlErrorCode({ message: error.message, extensions: { code: "BAD_USER_INPUT" } } as any, new Error(error.message));
    assert.deepEqual([rethrown.message, rethrown.extensions?.code], ["เซิร์ฟเวอร์ผิดพลาด", "BAD_USER_INPUT"], error.message);
  }
  // A sentence our own migrations raise is meant to be read, whatever its SQLSTATE.
  const ours = await query(`DO $$ BEGIN RAISE EXCEPTION 'PLATFORM_ADMIN_REQUIRED' USING ERRCODE = '42501'; END $$`).then(() => null, (error) => error);
  assert.equal(ensureBmsGraphqlErrorCode({ message: ours.message } as any, { originalError: ours }).message, "PLATFORM_ADMIN_REQUIRED");
  assert.equal(ensureBmsGraphqlErrorCode({ message: "บาร์โค้ดซ้ำ", extensions: { code: "BAD_USER_INPUT" } } as any).message, "บาร์โค้ดซ้ำ");
});
