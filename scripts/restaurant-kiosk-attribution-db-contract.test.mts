/** Run only on an isolated, disposable schema clone with BMS_KIOSK_RESTORED_DB=1. */
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";
import { getClient } from "../apps/web/lib/db.ts";
import { getRestaurantKioskAttribution } from "../apps/web/lib/bms/restaurantKioskAttribution.ts";
import { userCanAccessLocation } from "../apps/web/lib/bms/locations.ts";

test("kiosk attribution runs on PostgreSQL and limits unfiltered totals to allowed branches", {
  skip: process.env.BMS_KIOSK_RESTORED_DB !== "1" && "requires an isolated disposable schema clone",
}, async () => {
  assert.match(process.env.POSTGRES_DB ?? "", /^bms_kiosk_fixture_/,
    "this fixture test must run only on an isolated kiosk fixture database");
  const client = await getClient();
  const tag = `fake-kiosk-attribution-${randomUUID()}`;
  const tenantIds: string[] = [];
  let committed = false;
  const id = async (sql: string, args: unknown[]) =>
    String((await client.query<{ id: string }>(sql, args)).rows[0].id);
  try {
    await client.query("BEGIN");
    const tenant = await id("INSERT INTO bms_tenants(name,slug) VALUES($1,$2) RETURNING id", [tag, tag]);
    tenantIds.push(tenant);
    const foreignTenant = await id("INSERT INTO bms_tenants(name,slug) VALUES($1,$2) RETURNING id", [`${tag}-foreign`, `${tag}-foreign`]);
    tenantIds.push(foreignTenant);
    const branchA = await id("INSERT INTO bms_locations(tenant_id,code,name,branch_code) VALUES($1,'A',$2,'00001') RETURNING id", [tenant, `${tag}-A`]);
    const branchB = await id("INSERT INTO bms_locations(tenant_id,code,name,branch_code) VALUES($1,'B',$2,'00002') RETURNING id", [tenant, `${tag}-B`]);
    const foreignBranch = await id("INSERT INTO bms_locations(tenant_id,code,name,branch_code) VALUES($1,'A',$2,'00001') RETURNING id", [foreignTenant, `${tag}-foreign`]);
    const actor = await id(`INSERT INTO users(name,username,email,role,role_id,tenant_id,password_hash,fake_test)
      SELECT $2,$3,$3,'Administrator',r.id,$1,'fixture',TRUE FROM roles r
       WHERE r.name='Administrator' LIMIT 1 RETURNING id`, [tenant, tag, `${tag}@example.invalid`]);
    const unscopedActor = await id(`INSERT INTO users(name,username,email,role,role_id,tenant_id,password_hash,fake_test)
      SELECT $2,$3,$3,'Administrator',r.id,$1,'fixture',TRUE FROM roles r
       WHERE r.name='Administrator' LIMIT 1 RETURNING id`, [tenant, `${tag}-unscoped`, `${tag}-unscoped@example.invalid`]);
    await client.query("INSERT INTO bms_user_allowed_locations(tenant_id,user_id,location_id) VALUES($1,$2,$3)", [tenant, actor, branchA]);
    const kiosk = async (tenantId: string, locationId: string) => id(
      "INSERT INTO bms_restaurant_kiosks(tenant_id,location_id,token_hash,created_by) VALUES($1,$2,$3,$4) RETURNING id",
      [tenantId, locationId, createHash("sha256").update(randomUUID()).digest("hex"), actor]);
    const kioskA = await kiosk(tenant, branchA);
    const kioskB = await kiosk(tenant, branchB);
    const foreignActor = await id(`INSERT INTO users(name,username,email,role,role_id,tenant_id,password_hash,fake_test)
      SELECT $2,$3,$3,'Administrator',r.id,$1,'fixture',TRUE FROM roles r
       WHERE r.name='Administrator' LIMIT 1 RETURNING id`, [foreignTenant, `${tag}-foreign`, `${tag}-foreign@example.invalid`]);
    const foreignKiosk = await id(
      "INSERT INTO bms_restaurant_kiosks(tenant_id,location_id,token_hash,created_by) VALUES($1,$2,$3,$4) RETURNING id",
      [foreignTenant, foreignBranch, createHash("sha256").update(randomUUID()).digest("hex"), foreignActor]);
    for (const [tenantId, locationId, kioskId, suffix] of [
      [tenant, branchA, kioskA, "A"], [tenant, branchB, kioskB, "B"],
      [foreignTenant, foreignBranch, foreignKiosk, "foreign"],
    ]) {
      await client.query(`INSERT INTO bms_restaurant_kiosk_submissions
        (tenant_id,location_id,kiosk_id,service_mode,idempotency_key,items)
        VALUES($1,$2,$3,'TAKEAWAY',$4,'[{"sku":"FAKE-FOOD","packQty":1}]'::jsonb)`,
      [tenantId, locationId, kioskId, `${tag}-${suffix}`]);
    }
    await client.query("COMMIT");
    committed = true;

    const today = new Date();
    const day = (offset: number) => new Date(today.getTime() + offset * 86_400_000).toISOString().slice(0, 10);
    const range = { from: day(-2), to: day(2) };
    assert.equal(await userCanAccessLocation(tenant, actor, branchA), true);
    assert.equal(await userCanAccessLocation(tenant, actor, branchB), false);
    assert.equal(await userCanAccessLocation(tenant, unscopedActor, branchB), true);
    const scoped = await getRestaurantKioskAttribution({ tenantId: tenant, actorId: actor, ...range });
    assert.equal(scoped.requestCount, 1);
    assert.equal(scoped.pendingRequestCount, 1);
    assert.equal(scoped.paidRestaurantBillCount, 0);
    assert.equal(scoped.kioskLinkedReturnEventCount, 0);
    assert.equal(scoped.revenue, null);
    assert.equal((await getRestaurantKioskAttribution({ tenantId: tenant, actorId: actor, locationId: branchA, ...range })).requestCount, 1);
    assert.equal((await getRestaurantKioskAttribution({ tenantId: tenant, actorId: actor, locationId: branchB, ...range })).requestCount, 0);
    assert.equal((await getRestaurantKioskAttribution({ tenantId: tenant, actorId: unscopedActor, ...range })).requestCount, 2);
    assert.equal((await getRestaurantKioskAttribution({ tenantId: foreignTenant, actorId: foreignActor, ...range })).requestCount, 1);

    await client.query("BEGIN");
    await client.query("SET LOCAL ROLE bms_app");
    const count = async () => Number((await client.query<{ n: string }>(
      "SELECT count(*)::text AS n FROM bms_restaurant_kiosk_submissions")).rows[0].n);
    assert.equal(await count(), 0);
    await client.query("SELECT set_config('bms.tenant_id',$1,true)", [tenant]);
    assert.equal(await count(), 2);
    await client.query("ROLLBACK");
  } finally {
    try { await client.query("ROLLBACK"); } catch {}
    if (committed) {
      for (const tenantId of tenantIds) {
        await client.query("DELETE FROM bms_restaurant_kiosk_submissions WHERE tenant_id=$1", [tenantId]);
        await client.query("DELETE FROM bms_restaurant_kiosks WHERE tenant_id=$1", [tenantId]);
        await client.query("DELETE FROM users WHERE tenant_id=$1", [tenantId]);
        await client.query("DELETE FROM bms_locations WHERE tenant_id=$1", [tenantId]);
        await client.query("DELETE FROM bms_tenants WHERE id=$1", [tenantId]);
      }
    }
    client.release();
  }
});
