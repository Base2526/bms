/** Only on a disposable restored development DB, never production. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { getClient } from "../apps/web/lib/db.ts";
import {
  issueKioskDesktopDevice, kioskDesktopDeviceStatus, manageKioskDesktopDevice,
  listKioskDesktopDevices, validateKioskDesktopBinding, verifyKioskDesktopPin,
} from "../apps/web/lib/bms/restaurantKioskDevices.ts";
import { listRestaurantKioskSubmissions } from "../apps/web/lib/bms/restaurantKiosk.ts";

test("desktop kiosk device migration reapply, branch binding, RLS and redacted revision", {
  skip: process.env.BMS_KIOSK_RESTORED_DB !== "1" && "requires disposable restored development database",
}, async () => {
  const client = await getClient();
  const source = await readFile(new URL("../db/migrations/10.146__bms_restaurant_kiosk_desktop_devices.sql", import.meta.url), "utf8");
  const multiple = await readFile(new URL("../db/migrations/10.150__bms_restaurant_kiosk_multiple_devices.sql", import.meta.url), "utf8");
  const attribution = await readFile(new URL("../db/migrations/10.155__bms_restaurant_kiosk_physical_device_attribution.sql", import.meta.url), "utf8");
  const id = async (sql: string, args: unknown[]) =>
    (await client.query<{ id: string }>(sql, args)).rows[0].id;
  const reject = async (sql: string, args: unknown[], code: string) => {
    await client.query("SAVEPOINT expected_failure");
    try { await assert.rejects(client.query(sql, args), (error: unknown) =>
      (error as { code?: string }).code === code); }
    finally { await client.query("ROLLBACK TO SAVEPOINT expected_failure"); }
  };
  try {
    await client.query("BEGIN");
    await client.query(source);
    await client.query(source);
    await client.query(multiple);
    await client.query(multiple);
    await client.query(attribution);
    await client.query(attribution);
    const tag = `fake-kiosk-device-${Date.now()}`;
    const tenant = await id("INSERT INTO bms_tenants(name,slug) VALUES($1,$1) RETURNING id", [tag]);
    const other = await id("INSERT INTO bms_tenants(name,slug) VALUES($1,$1) RETURNING id", [`${tag}-other`]);
    const branch = await id("INSERT INTO bms_locations(tenant_id,code,name,branch_code) VALUES($1,'MAIN',$2,'00000') RETURNING id", [tenant, tag]);
    const siblingBranch = await id("INSERT INTO bms_locations(tenant_id,code,name,branch_code) VALUES($1,'ALT',$2,'00001') RETURNING id", [tenant, `${tag}-alt`]);
    const otherBranch = await id("INSERT INTO bms_locations(tenant_id,code,name,branch_code) VALUES($1,'MAIN',$2,'00000') RETURNING id", [other, `${tag}-other`]);
    const user = await id(`INSERT INTO users(name,username,email,role,role_id,tenant_id,password_hash,fake_test)
      SELECT $2,$3,$3,'Administrator',r.id,$1,'x',TRUE FROM roles r WHERE r.name='Administrator' LIMIT 1 RETURNING id`,
      [tenant, tag, `${tag}@example.invalid`]);
    const inserted = async (location: string, hash: string) => id(`INSERT INTO bms_restaurant_kiosk_devices
      (tenant_id,location_id,label,credential_hash,created_by) VALUES($1,$2,'pilot',$3,$4) RETURNING id`,
      [tenant, location, hash, user]);
    const device = await inserted(branch, "a".repeat(64));
    const initialPinVersion = (await client.query<{ pin_revision: string }>(
      "SELECT pin_revision FROM bms_restaurant_kiosk_devices WHERE id=$1", [device])).rows[0].pin_revision;
    const second = await inserted(branch, "b".repeat(64));
    const third = await inserted(branch, "c".repeat(64));
    const siblingDevice = await inserted(siblingBranch, "f".repeat(64));
    assert.equal(new Set([device, second, third]).size, 3);
    const kiosk = await id(`INSERT INTO bms_restaurant_kiosks
      (tenant_id,location_id,token_hash,created_by) VALUES($1,$2,$3,$4) RETURNING id`,
      [tenant, branch, "e".repeat(64), user]);
    const submit = (deviceId: string | null, key: string) => id(`INSERT INTO bms_restaurant_kiosk_submissions
      (tenant_id,location_id,kiosk_id,service_mode,idempotency_key,items,device_id)
      VALUES($1,$2,$3,'TAKEAWAY',$4,'[{"code":"FAKE"}]'::jsonb,$5) RETURNING id`,
      [tenant, branch, kiosk, key, deviceId]);
    const nativeSubmission = await submit(device, "native-12345678");
    const legacySubmission = await submit(null, "legacy-12345678");
    assert.notEqual(nativeSubmission, legacySubmission);
    const linked = await client.query<{ device_id: string | null }>(
      "SELECT device_id FROM bms_restaurant_kiosk_submissions WHERE id=$1", [nativeSubmission]);
    assert.equal(linked.rows[0].device_id, device);
    await reject(`INSERT INTO bms_restaurant_kiosk_submissions
      (tenant_id,location_id,kiosk_id,service_mode,idempotency_key,items,device_id)
      VALUES($1,$2,$3,'TAKEAWAY','wrong-device-12345678','[{"code":"FAKE"}]'::jsonb,$4)`,
      [tenant, branch, kiosk, siblingDevice], "23503");
    await reject(`INSERT INTO bms_restaurant_kiosk_devices
      (tenant_id,location_id,label,credential_hash,created_by) VALUES($1,$2,'duplicate',$3,$4)`,
      [tenant, branch, "b".repeat(64), user], "23505");
    await reject(`INSERT INTO bms_restaurant_kiosk_devices
      (tenant_id,location_id,label,credential_hash,created_by) VALUES($1,$2,'foreign',$3,$4)`,
      [tenant, otherBranch, "d".repeat(64), user], "23503");
    await client.query("UPDATE bms_restaurant_kiosk_devices SET pin_hash='slow-hash',pin_set_at=now(),pin_revision=gen_random_uuid() WHERE id=$1", [device]);
    const changedPinVersion = (await client.query<{ pin_revision: string }>(
      "SELECT pin_revision FROM bms_restaurant_kiosk_devices WHERE id=$1", [device])).rows[0].pin_revision;
    assert.notEqual(changedPinVersion, initialPinVersion);
    const revision = await client.query<{ snapshot: Record<string, unknown> }>(
      "SELECT snapshot FROM bms_restaurant_kiosk_devices_revisions WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 1", [tenant]);
    assert.equal("credential_hash" in revision.rows[0].snapshot, false);
    assert.equal("pin_hash" in revision.rows[0].snapshot, false);
    await client.query("SET LOCAL ROLE bms_app");
    const visibleSubmissions = async () => Number((await client.query<{ n: string }>(
      "SELECT count(*)::text AS n FROM bms_restaurant_kiosk_submissions WHERE id IN ($1,$2)",
      [nativeSubmission, legacySubmission])).rows[0].n);
    assert.equal(await visibleSubmissions(), 0);
    const visible = async () => Number((await client.query<{ n: string }>(
      "SELECT count(*)::text AS n FROM bms_restaurant_kiosk_devices")).rows[0].n);
    assert.equal(await visible(), 0);
    await client.query("SELECT set_config('bms.kiosk_device_hash',$1,true)", ["a".repeat(64)]);
    assert.equal(await visible(), 1);
    assert.equal(await visibleSubmissions(), 0); // device locator alone cannot read guest submissions
    const revisionsWithoutTenant = await client.query("SELECT count(*)::text AS n FROM bms_restaurant_kiosk_devices_revisions");
    assert.equal(Number(revisionsWithoutTenant.rows[0].n), 0);
    await client.query("SELECT set_config('bms.tenant_id',$1,true)", [other]);
    assert.equal(await visible(), 1); // locator remains bound to device hash, never broad tenant access
    assert.equal(await visibleSubmissions(), 0);
    await client.query("SELECT set_config('bms.tenant_id',$1,true)", [tenant]);
    assert.equal(await visibleSubmissions(), 2);
    await client.query("SELECT set_config('bms.tenant_id',$1,true)", [other]);
    await client.query("SELECT set_config('bms.kiosk_device_hash','',true)");
    assert.equal(await visible(), 0);
    await client.query("ROLLBACK");
  } catch (error) { try { await client.query("ROLLBACK"); } catch {} throw error; }
  finally { client.release(); }
});

test("desktop kiosk PIN/device service serializes attempts and invalidates old credentials", {
  skip: process.env.BMS_KIOSK_RESTORED_DB !== "1" && "requires disposable restored development database",
}, async () => {
  const client = await getClient();
  let tenant = "";
  let user = "";
  try {
    const tag = `fake-kiosk-pin-${randomUUID()}`;
    tenant = (await client.query<{ id: string }>(
      "INSERT INTO bms_tenants(name,slug) VALUES($1,$1) RETURNING id", [tag])).rows[0].id;
    const branch = (await client.query<{ id: string }>(
      "INSERT INTO bms_locations(tenant_id,code,name,branch_code) VALUES($1,'MAIN',$2,'00000') RETURNING id",
      [tenant, tag])).rows[0].id;
    const otherBranch = (await client.query<{ id: string }>(
      "INSERT INTO bms_locations(tenant_id,code,name,branch_code) VALUES($1,'ALT',$2,'00001') RETURNING id",
      [tenant, `${tag}-other`])).rows[0].id;
    user = (await client.query<{ id: string }>(`INSERT INTO users(name,username,email,role,role_id,tenant_id,password_hash,fake_test)
      SELECT $2,$3,$3,'Administrator',r.id,$1,'x',TRUE FROM roles r WHERE r.name='Administrator' LIMIT 1 RETURNING id`,
    [tenant, tag, `${tag}@example.invalid`])).rows[0].id;
    const publicToken = randomBytes(32).toString("base64url");
    const otherPublicToken = randomBytes(32).toString("base64url");
    await client.query(`INSERT INTO bms_restaurant_kiosks(tenant_id,location_id,token_hash,created_by)
      VALUES($1,$2,$3,$4)`, [tenant, branch, createHash("sha256").update(publicToken).digest("hex"), user]);
    await client.query(`INSERT INTO bms_restaurant_kiosks(tenant_id,location_id,token_hash,created_by)
      VALUES($1,$2,$3,$4)`, [tenant, otherBranch, createHash("sha256").update(otherPublicToken).digest("hex"), user]);
    const [issued, second, third] = await Promise.all(["FAKE touch screen A", "FAKE touch screen B", "FAKE touch screen C"]
      .map(label => issueKioskDesktopDevice({ tenantId: tenant, locationId: branch, actorUserId: user, label })));
    assert.equal(new Set([issued.credential, second.credential, third.credential]).size, 3);
    const listed = await listKioskDesktopDevices(tenant, branch);
    assert.equal(listed.activeCount, 3);
    assert.equal(listed.totalCount, 3);
    assert.equal(listed.devices.length, 3);
    assert.doesNotMatch(JSON.stringify(listed), /bmsk_|credentialHash|pinHash/);
    const urlHash = createHash("sha256").update(publicToken).digest("hex");
    assert.equal((await client.query<{ token_hash: string }>(
      "SELECT token_hash FROM bms_restaurant_kiosks WHERE tenant_id=$1 AND location_id=$2",
      [tenant, branch])).rows[0].token_hash, urlHash);
    for (let index = 0; index < 21; index++) {
      await client.query(`INSERT INTO bms_restaurant_kiosk_devices
        (tenant_id,location_id,label,credential_hash,created_by,active,revoked_at)
        VALUES($1,$2,$3,$4,$5,FALSE,now())`,
      [tenant, branch, `FAKE revoked ${index}`, createHash("sha256").update(randomUUID()).digest("hex"), user]);
    }
    const firstPage = await listKioskDesktopDevices(tenant, branch);
    const secondPage = await listKioskDesktopDevices(tenant, branch, 2);
    assert.equal(firstPage.activeCount, 3);
    assert.equal(firstPage.totalCount, 24);
    assert.equal(firstPage.devices.length, 20);
    assert.equal(firstPage.devices.filter(row => row.active).length, 3);
    assert.equal(secondPage.devices.length, 4);
    assert.equal((await kioskDesktopDeviceStatus(issued.credential))?.pinConfigured, false);
    await manageKioskDesktopDevice({ tenantId: tenant, locationId: branch,
      deviceId: second.deviceId, actorUserId: user, action: "setPin", pin: "234567" });
    await manageKioskDesktopDevice({ tenantId: tenant, locationId: branch,
      deviceId: third.deviceId, actorUserId: user, action: "setPin", pin: "345678" });
    const secondPinVersion = (await kioskDesktopDeviceStatus(second.credential))!.pinVersion;
    const thirdPinVersion = (await kioskDesktopDeviceStatus(third.credential))!.pinVersion;
    await assert.rejects(manageKioskDesktopDevice({ tenantId: tenant, locationId: otherBranch,
      deviceId: issued.deviceId, actorUserId: user, action: "setPin", pin: "123456" }), /ไม่พบเครื่อง/);
    await manageKioskDesktopDevice({ tenantId: tenant, locationId: branch,
      deviceId: issued.deviceId, actorUserId: user, action: "setPin", pin: "123456" });
    const before = await kioskDesktopDeviceStatus(issued.credential);
    assert.equal(before?.pinConfigured, true);
    assert.equal((await validateKioskDesktopBinding(issued.credential, publicToken, before!.pinVersion))?.status, "OK");
    assert.equal((await validateKioskDesktopBinding(second.credential, publicToken, secondPinVersion))?.status, "OK");
    assert.equal((await validateKioskDesktopBinding(third.credential, publicToken, thirdPinVersion))?.status, "OK");
    assert.equal((await validateKioskDesktopBinding(issued.credential, otherPublicToken, before!.pinVersion))?.status,
      "WRONG_BRANCH");
    assert.equal((await validateKioskDesktopBinding(issued.credential,
      randomBytes(32).toString("base64url"), before!.pinVersion))?.status, "URL_UNAVAILABLE");
    assert.equal((await validateKioskDesktopBinding(issued.credential, publicToken, randomUUID()))?.status,
      "PIN_CHANGED");
    const attempts = await Promise.all(Array.from({ length: 5 }, () =>
      verifyKioskDesktopPin(issued.credential, "000000")));
    assert.equal(attempts.filter((item) => item.status === "INVALID").length, 4);
    assert.equal(attempts.filter((item) => item.status === "LOCKED").length, 1);
    assert.equal((await verifyKioskDesktopPin(issued.credential, "123456")).status, "LOCKED");
    assert.equal((await verifyKioskDesktopPin(second.credential, "234567")).status, "OK");
    await manageKioskDesktopDevice({ tenantId: tenant, locationId: branch,
      deviceId: issued.deviceId, actorUserId: user, action: "resetPin", pin: "654321" });
    const after = await kioskDesktopDeviceStatus(issued.credential);
    assert.notEqual(after?.pinVersion, before?.pinVersion);
    assert.equal((await validateKioskDesktopBinding(issued.credential, publicToken, before!.pinVersion))?.status,
      "PIN_CHANGED");
    assert.equal((await verifyKioskDesktopPin(issued.credential, "123456")).status, "INVALID");
    assert.equal((await verifyKioskDesktopPin(issued.credential, "654321")).status, "OK");
    const rotated = await manageKioskDesktopDevice({ tenantId: tenant, locationId: branch,
      deviceId: issued.deviceId, actorUserId: user, action: "rotateCredential" });
    assert.ok(rotated.credential);
    assert.equal(await kioskDesktopDeviceStatus(issued.credential), null);
    assert.ok(await kioskDesktopDeviceStatus(rotated.credential!));
    assert.equal((await validateKioskDesktopBinding(second.credential, publicToken, secondPinVersion))?.status, "OK");
    await manageKioskDesktopDevice({ tenantId: tenant, locationId: branch,
      deviceId: second.deviceId, actorUserId: user, action: "clearPin" });
    assert.equal((await validateKioskDesktopBinding(second.credential, publicToken, secondPinVersion))?.status, "NO_PIN");
    assert.equal((await validateKioskDesktopBinding(third.credential, publicToken, thirdPinVersion))?.status, "OK");
    await manageKioskDesktopDevice({ tenantId: tenant, locationId: branch,
      deviceId: second.deviceId, actorUserId: user, action: "setPin", pin: "234567" });
    const newSecondPinVersion = (await kioskDesktopDeviceStatus(second.credential))!.pinVersion;
    await manageKioskDesktopDevice({ tenantId: tenant, locationId: branch,
      deviceId: issued.deviceId, actorUserId: user, action: "revoke" });
    assert.equal(await kioskDesktopDeviceStatus(rotated.credential!), null);
    assert.ok(await kioskDesktopDeviceStatus(second.credential));
    assert.ok(await kioskDesktopDeviceStatus(third.credential));
    await client.query("UPDATE bms_restaurant_kiosks SET active=FALSE, revoked_at=now() WHERE tenant_id=$1 AND location_id=$2", [tenant, branch]);
    assert.equal((await validateKioskDesktopBinding(third.credential, publicToken, thirdPinVersion))?.status, "URL_UNAVAILABLE");
    assert.equal((await validateKioskDesktopBinding(second.credential, publicToken, newSecondPinVersion))?.status, "URL_UNAVAILABLE");
    const rotatedPublicToken = randomBytes(32).toString("base64url");
    await client.query(`INSERT INTO bms_restaurant_kiosks(tenant_id,location_id,token_hash,created_by)
      VALUES($1,$2,$3,$4)`, [tenant, branch, createHash("sha256").update(rotatedPublicToken).digest("hex"), user]);
    assert.equal((await validateKioskDesktopBinding(third.credential, rotatedPublicToken, thirdPinVersion))?.status, "OK");
    assert.equal((await validateKioskDesktopBinding(second.credential, rotatedPublicToken, newSecondPinVersion))?.status, "OK");
    const audit = await client.query<{ meta: unknown }>(
      "SELECT meta FROM bms_audit_log WHERE tenant_id=$1", [tenant]);
    assert.ok(audit.rowCount);
    assert.doesNotMatch(JSON.stringify(audit.rows), /123456|654321|bmsk_/);
  } finally {
    if (tenant) {
      try {
        await client.query("DELETE FROM bms_restaurant_kiosk_devices WHERE tenant_id=$1", [tenant]);
        await client.query("DELETE FROM bms_restaurant_kiosks WHERE tenant_id=$1", [tenant]);
        if (user) await client.query("DELETE FROM users WHERE id=$1", [user]);
        await client.query("DELETE FROM bms_locations WHERE tenant_id=$1", [tenant]);
        await client.query("DELETE FROM bms_tenants WHERE id=$1", [tenant]);
      } finally { client.release(); }
    } else client.release();
  }
});

test("the POS kiosk inbox names the verified sending device and leaves legacy requests unattributed", {
  skip: process.env.BMS_KIOSK_RESTORED_DB !== "1" && "requires disposable restored development database",
}, async () => {
  const client = await getClient();
  let tenant = "";
  let user = "";
  try {
    const tag = `fake-kiosk-label-${randomUUID()}`;
    tenant = (await client.query<{ id: string }>(
      "INSERT INTO bms_tenants(name,slug) VALUES($1,$1) RETURNING id", [tag])).rows[0].id;
    const branch = (await client.query<{ id: string }>(
      "INSERT INTO bms_locations(tenant_id,code,name,branch_code) VALUES($1,'MAIN',$2,'00000') RETURNING id",
      [tenant, tag])).rows[0].id;
    user = (await client.query<{ id: string }>(`INSERT INTO users(name,username,email,role,role_id,tenant_id,password_hash,fake_test)
      SELECT $2,$3,$3,'Administrator',r.id,$1,'x',TRUE FROM roles r WHERE r.name='Administrator' LIMIT 1 RETURNING id`,
      [tenant, tag, `${tag}@example.invalid`])).rows[0].id;
    const device = (await client.query<{ id: string }>(`INSERT INTO bms_restaurant_kiosk_devices
      (tenant_id,location_id,label,credential_hash,created_by) VALUES($1,$2,'Front counter',$3,$4) RETURNING id`,
      [tenant, branch, randomBytes(32).toString("hex"), user])).rows[0].id;
    const kiosk = (await client.query<{ id: string }>(`INSERT INTO bms_restaurant_kiosks
      (tenant_id,location_id,token_hash,created_by) VALUES($1,$2,$3,$4) RETURNING id`,
      [tenant, branch, randomBytes(32).toString("hex"), user])).rows[0].id;
    const submit = async (deviceId: string | null, key: string) => (await client.query<{ id: string }>(
      `INSERT INTO bms_restaurant_kiosk_submissions
        (tenant_id,location_id,kiosk_id,service_mode,idempotency_key,items,device_id)
       VALUES($1,$2,$3,'TAKEAWAY',$4,'[{"sku":"FAKE-LABEL","packQty":1,"modifierCodes":[]}]'::jsonb,$5) RETURNING id`,
      [tenant, branch, kiosk, key, deviceId])).rows[0].id;
    const native = await submit(device, `native-${randomUUID()}`);
    const legacy = await submit(null, `legacy-${randomUUID()}`);
    const rows = await listRestaurantKioskSubmissions(tenant, branch);
    const byId = new Map(rows.map((row) => [row.id, row]));
    assert.equal(byId.get(native)?.deviceId, device);
    assert.equal(byId.get(native)?.deviceLabel, "Front counter");
    assert.equal(byId.get(legacy)?.deviceId, null);
    assert.equal(byId.get(legacy)?.deviceLabel, null);
    // A different branch's inbox never sees either request, attributed or not.
    const sibling = (await client.query<{ id: string }>(
      "INSERT INTO bms_locations(tenant_id,code,name,branch_code) VALUES($1,'ALT',$2,'00001') RETURNING id",
      [tenant, `${tag}-alt`])).rows[0].id;
    assert.deepEqual(await listRestaurantKioskSubmissions(tenant, sibling), []);
  } finally {
    if (tenant) {
      try {
        await client.query("DELETE FROM bms_restaurant_kiosk_submissions WHERE tenant_id=$1", [tenant]);
        await client.query("DELETE FROM bms_restaurant_kiosk_devices WHERE tenant_id=$1", [tenant]);
        await client.query("DELETE FROM bms_restaurant_kiosks WHERE tenant_id=$1", [tenant]);
        if (user) await client.query("DELETE FROM users WHERE id=$1", [user]);
        await client.query("DELETE FROM bms_locations WHERE tenant_id=$1", [tenant]);
        await client.query("DELETE FROM bms_tenants WHERE id=$1", [tenant]);
      } finally { client.release(); }
    } else client.release();
  }
});
