// A failed Kiosk request is attributed by looking its own credential up again on the server.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { loadWithStubs } from "./testing/webhookHarness.mts";

const TOKEN = "K".repeat(43);
const calls: string[][] = [];
const lookup = (name: string, result: unknown) => async (value: string) => { calls.push([name, value]); return result; };
const { kioskErrorTenant, kioskRequestCredential } = loadWithStubs("apps/web/lib/bms/kioskErrorTenant.ts", {
  "./restaurantKioskDevices": { restaurantKioskDeviceTenant: lookup("restaurant-device", "shop-a") },
  "./restaurantKiosk": { restaurantKioskScope: lookup("restaurant-url", { tenantId: "shop-b" }) },
  "./retailKioskDevices": { retailKioskDeviceTenant: lookup("retail-device", "shop-c") },
  "./retailKiosk": { retailKioskScope: async () => { throw new Error("revoked"); } },
});
const request = (path: string, headers: Record<string, string> = {}) => new Request(`https://x.test${path}`, { headers });

test("each Kiosk route resolves its shop from the credential that route authenticates with", async () => {
  const device = { "x-kiosk-device-token": `bmsk_${TOKEN}`, "x-tenant-id": "forged" };
  assert.equal(await kioskErrorTenant(request("/api/bms/restaurant-kiosk-device", device)), "shop-a");
  assert.equal(await kioskErrorTenant(request(`/api/bms/restaurant-kiosk/${TOKEN}/attract/1?tenant=forged`, device)), "shop-b");
  assert.equal(await kioskErrorTenant(request("/api/bms/retail-kiosk-device", device)), "shop-c");
  assert.deepEqual(calls.map(([name]) => name), ["restaurant-device", "restaurant-url", "retail-device"]);
});

test("a revoked, missing or foreign credential leaves the row unattributed", async () => {
  assert.equal(await kioskErrorTenant(request(`/api/bms/retail-kiosk/${TOKEN}`)), null);
  for (const path of ["/api/bms/restaurant-kiosk-device", "/api/bms/restaurant-kiosk/short", "/api/bms/restaurant-kiosk-devices", "/api/pos/retail-kiosk"]) {
    assert.equal(kioskRequestCredential(request(path)), null, path);
    assert.equal(await kioskErrorTenant(request(path)), null, path);
  }
  assert.equal(await kioskErrorTenant(undefined), null);
});

test("device lookups for attribution go through the active-credential locator", () => {
  for (const file of ["restaurantKioskDevices", "retailKioskDevices"]) {
    const source = readFileSync(new URL(`../apps/web/lib/bms/${file}.ts`, import.meta.url), "utf8");
    const body = source.slice(source.indexOf("KioskDeviceTenant("), source.indexOf("KioskDeviceTenant(") + 200);
    assert.match(body, /await locate\w+Device\(credential\)\)\?\.tenant_id/, file);
  }
});
