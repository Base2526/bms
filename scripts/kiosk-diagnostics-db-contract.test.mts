// A Kiosk credential may only add events about its own screen, and only staff of that shop read them.
// Throwaway database only.
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import test, { before } from "node:test";
import { gunzipSync } from "node:zlib";

// The suite has no Redis, and admission is refused without it. Only the counter commands are simulated.
const counters = new Map<string, number>();
before(() => {
  assert.ok(["localhost", "127.0.0.1", "::1", "postgres", "db"].includes(process.env.POSTGRES_HOST ?? ""), "local test DB required");
  const Redis = createRequire(new URL("../apps/web/package.json", import.meta.url))("ioredis");
  Redis.prototype.multi = function () {
    let key = "";
    const chain = { incr(name: string) { key = name; return chain; }, pexpire: () => chain,
      async exec() { counters.set(key, (counters.get(key) ?? 0) + 1); return [[null, counters.get(key)], [null, 1]]; } };
    return chain;
  };
  Redis.prototype.pttl = async () => 30_000;
});

test("two shops, two workflows: events stay with the credential that sent them", async () => {
  const { query } = await import("../apps/web/lib/db");
  const { listPosDeviceDiagnosticPage, buildSupportBundle } = await import("../apps/web/lib/bms/supportDiagnostics");
  const { authenticatePosDevice } = await import("../apps/web/lib/bms/pos");
  const { POST } = await import("../apps/web/app/api/bms/kiosk-diagnostics/events/route");
  const { NextRequest } = createRequire(new URL("../apps/web/package.json", import.meta.url))("next/server");
  const tag = `fake-kiosk-event-${Date.now()}`;
  const id = async (sql: string, args: unknown[]) => (await query<{ id: string }>(sql, args)).rows[0].id;
  const shop = async (name: string) => {
    const tenant = await id("INSERT INTO bms_tenants(name,slug) VALUES($1,$1) RETURNING id", [`${tag}-${name}`]);
    const user = await id(`INSERT INTO users(name,username,email,role,role_id,tenant_id,password_hash,fake_test)
      SELECT $2,$3,$3,'Administrator',r.id,$1,'x',TRUE FROM roles r WHERE r.name='Administrator' LIMIT 1 RETURNING id`,
      [tenant, `${tag}-${name}`, `${tag}-${name}@example.invalid`]);
    const branch = (code: string, number: string) => id("INSERT INTO bms_locations(tenant_id,code,name,branch_code) VALUES($1,$2,$2,$3) RETURNING id", [tenant, code, number]);
    return { tenant, user, main: await branch("MAIN", "00000"), second: await branch("ALT", "00001") };
  };
  const a = await shop("a");
  const b = await shop("b");
  const device = async (table: string, owner: typeof a, location: string) => {
    const credential = `bmsk_${randomBytes(32).toString("base64url")}`;
    const deviceId = await id(`INSERT INTO ${table}(tenant_id,location_id,label,credential_hash,created_by) VALUES($1,$2,$3,$4,$5) RETURNING id`,
      [owner.tenant, location, "Front screen", createHash("sha256").update(credential).digest("hex"), owner.user]);
    return { credential, deviceId };
  };
  const restaurant = await device("bms_restaurant_kiosk_devices", a, a.main);
  const secondBranch = await device("bms_restaurant_kiosk_devices", a, a.second);
  const retail = await device("bms_retail_kiosk_devices", b, b.main);
  const event = (extra: object = {}) => ({ eventId: randomUUID(), occurredAt: new Date().toISOString(), action: "kiosk.renderer", status: "error",
    context: { errorCode: "KIOSK_RENDERER_CRASHED", appVersion: "0.1.0", platform: "win32" }, ...extra });
  const send = async (credential: string, events: object[]) => {
    const response = await POST(new NextRequest("http://localhost/api/bms/kiosk-diagnostics/events", { method: "POST",
      headers: { "x-kiosk-device-token": credential, "content-type": "application/json" }, body: JSON.stringify({ events }) }));
    return { status: response.status, body: await response.json() };
  };
  const count = async (tenant: string) => (await query<{ n: number }>("SELECT count(*)::int AS n FROM bms_support_events WHERE tenant_id=$1", [tenant])).rows[0].n;

  // Everything the screen says about where it belongs is ignored.
  const claimed = event({ tenantId: b.tenant, locationId: b.main, deviceId: retail.deviceId, category: "pos",
    context: { errorCode: "KIOSK_RENDERER_CRASHED", workflow: "retail", source: "desktop-pos" } });
  const first = await send(restaurant.credential, [claimed]);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.results[0].status, "accepted");
  const row = (await query("SELECT tenant_id, location_id, device_id, category, context FROM bms_support_events WHERE client_event_id=$1", [claimed.eventId])).rows;
  assert.equal(row.length, 1);
  assert.deepEqual([row[0].tenant_id, row[0].location_id, row[0].device_id, row[0].category, row[0].context.workflow, row[0].context.source],
    [a.tenant, a.main, restaurant.deviceId, "kiosk", "restaurant", "kiosk"]);
  assert.equal(await count(b.tenant), 0);

  // The same event again adds no row.
  assert.equal((await send(restaurant.credential, [claimed])).body.results[0].status, "duplicate");
  assert.equal(await count(a.tenant), 1);

  assert.equal((await send(retail.credential, [event()])).body.results[0].status, "accepted");
  await send(secondBranch.credential, [event()]);
  const page = (tenantId: string, extra: object = {}) => listPosDeviceDiagnosticPage({ tenantId, deviceType: "kiosk", ...extra });
  const items = async (tenantId: string, extra?: object) => (await page(tenantId, extra)).events;
  assert.equal((await items(a.tenant)).length, 2);
  assert.equal((await items(b.tenant)).length, 1);
  assert.equal((await items(a.tenant, { deviceId: retail.deviceId })).length, 0, "another shop's screen cannot be looked up");
  assert.equal((await items(a.tenant, { locationIds: [a.main] })).length, 1, "a branch-limited reader");
  assert.equal((await items(a.tenant, { locationIds: [] })).length, 0);
  assert.equal((await items(a.tenant, { errorCode: "KIOSK_RENDERER_CRASHED", deviceId: restaurant.deviceId })).length, 1);
  assert.equal((await items(a.tenant))[0].deviceLabel, "Front screen");
  assert.equal((await listPosDeviceDiagnosticPage({ tenantId: a.tenant })).events.length, 0, "a till timeline never lists screens");
  const bundle = gunzipSync((await buildSupportBundle({ tenantId: a.tenant, actorId: a.user })).buffer).toString("utf8");
  assert.match(bundle, /KIOSK_RENDERER_CRASHED/);
  assert.doesNotMatch(bundle, new RegExp(b.tenant));

  // One noisy screen is slowed down; the others are not.
  let limited;
  for (let call = 0; call < 40 && !limited; call += 1) {
    const response = await send(secondBranch.credential, []);
    if (response.status === 429) limited = call;
  }
  assert.ok(limited, "a screen that keeps calling is refused");
  assert.equal((await send(retail.credential, [event()])).status, 200);

  // The credential opens nothing else, and a revoked one opens nothing at all.
  assert.equal(await authenticatePosDevice(restaurant.credential).catch(() => null), null);
  await query("UPDATE bms_restaurant_kiosk_devices SET active=FALSE, revoked_at=now() WHERE id=$1", [restaurant.deviceId]);
  assert.equal((await send(restaurant.credential, [event()])).status, 401);
  assert.equal((await send(`bmsk_${randomBytes(32).toString("base64url")}`, [event()])).status, 401);
  assert.equal((await send("short", [event()])).status, 401);
  assert.equal(await count(a.tenant), 2);
});
