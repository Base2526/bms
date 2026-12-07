import { test } from "node:test";
import assert from "node:assert/strict";
import { createKioskDeviceApi, KioskDeviceApiError } from "../src/device-api.mjs";

test("device API sends credential only to the fixed origin and fails closed", async () => {
  const seen = [];
  const api = createKioskDeviceApi(async (url, options) => {
    seen.push({ url: String(url), options });
    return new Response(JSON.stringify({ pinConfigured: true, status: "OK",
      storeName: "FAKE shop", locationName: "FAKE branch",
      pinVersion: "11111111-1111-4111-8111-111111111111" }),
      { status: 200, headers: { "content-type": "application/json" } });
  });
  await api.status("https://bms.jachoei.com", "secret");
  await api.verifyPin("https://bms.jachoei.com", "secret", "123456");
  await api.bind("https://bms.jachoei.com", "secret", "a".repeat(43),
    "11111111-1111-4111-8111-111111111111");
  assert.equal(seen[0].url, "https://bms.jachoei.com/api/bms/restaurant-kiosk-device");
  await api.status("https://bms.jachoei.com", "secret", "retail");
  assert.equal(seen[3].url, "https://bms.jachoei.com/api/bms/retail-kiosk-device");
  assert.equal(seen[0].options.headers["x-kiosk-device-token"], "secret");
  assert.equal(JSON.parse(seen[1].options.body).pin, "123456");
  assert.equal(seen[1].options.redirect, "manual");
  assert.deepEqual(JSON.parse(seen[2].options.body), { action: "bind",
    publicToken: "a".repeat(43), pinVersion: "11111111-1111-4111-8111-111111111111" });
  const offline = createKioskDeviceApi(async () => { throw Error("offline"); });
  await assert.rejects(offline.verifyPin("https://bms.jachoei.com", "secret", "123456"),
    (error) => error instanceof KioskDeviceApiError && error.code === "NETWORK");
  const revoked = createKioskDeviceApi(async () => new Response("{}", { status: 401 }));
  await assert.rejects(revoked.status("https://bms.jachoei.com", "secret"),
    (error) => error.code === "REVOKED");
  const publicSeen = [];
  const menu = createKioskDeviceApi(async (url, options) => {
    publicSeen.push({ url: String(url), options });
    return new Response(JSON.stringify({ storeName: "FAKE shop", locationName: "FAKE branch" }),
      { status: 200, headers: { "content-type": "application/json" } });
  });
  assert.deepEqual(await menu.publicMenu("https://bms.jachoei.com", "a".repeat(43)),
    { storeName: "FAKE shop", locationName: "FAKE branch" });
  assert.equal(publicSeen[0].options.headers, undefined);
  assert.equal(publicSeen[0].url.includes("/api/bms/restaurant-kiosk/"), true);
  assert.equal(publicSeen[0].url.includes("?identity=1"), true);
  await menu.publicMenu("https://bms.jachoei.com", "a".repeat(43), "retail");
  assert.equal(publicSeen[1].url.includes("/api/bms/retail-kiosk/"), true);
  const gone = createKioskDeviceApi(async () => new Response(
    JSON.stringify({ code: "KIOSK_UNAVAILABLE" }),
    { status: 410, headers: { "content-type": "application/json" } }));
  await assert.rejects(gone.publicMenu("https://bms.jachoei.com", "a".repeat(43)),
    (error) => error.code === "BINDING");
  const unprovenGone = createKioskDeviceApi(async () => new Response("<html>proxy</html>",
    { status: 410, headers: { "content-type": "text/html" } }));
  await assert.rejects(unprovenGone.publicMenu("https://bms.jachoei.com", "a".repeat(43)),
    (error) => error.code === "INVALID_RESPONSE");
  for (const status of [400, 401, 403, 404]) {
    const unexpected = createKioskDeviceApi(async () => new Response("{}", { status }));
    await assert.rejects(unexpected.publicMenu("https://bms.jachoei.com", "a".repeat(43)),
      (error) => error.code === "INVALID_RESPONSE", `${status} cannot prove a revoked URL`);
  }
});

test("device API rejects malformed or oversized successful responses", async () => {
  const identity = (response) => createKioskDeviceApi(async () => response)
    .publicMenu("https://bms.jachoei.com", "a".repeat(43));
  await assert.rejects(identity(new Response("<html>wrong origin</html>", { status: 200,
    headers: { "content-type": "text/html" } })),
  (error) => error instanceof KioskDeviceApiError && error.code === "INVALID_RESPONSE");
  await assert.rejects(identity(new Response(JSON.stringify({ storeName: "Shop", locationName: "Branch",
    padding: "x".repeat(20_000) }), { status: 200,
    headers: { "content-type": "application/json" } })),
  (error) => error instanceof KioskDeviceApiError && error.code === "INVALID_RESPONSE");
  await assert.rejects(identity(new Response(JSON.stringify({ storeName: " ", locationName: "Branch" }),
    { status: 200, headers: { "content-type": "application/json" } })),
  (error) => error instanceof KioskDeviceApiError && error.code === "INVALID_RESPONSE");
  const unexpectedStatus = createKioskDeviceApi(async () => new Response("{}", { status: 403 }));
  await assert.rejects(unexpectedStatus.status("https://bms.jachoei.com", "secret"),
    (error) => error instanceof KioskDeviceApiError && error.code === "INVALID_RESPONSE");
  const missingRoute = createKioskDeviceApi(async () => new Response("{}", { status: 404,
    headers: { "content-type": "application/json" } }));
  await assert.rejects(missingRoute.verifyPin("https://bms.jachoei.com", "secret", "123456"),
    (error) => error instanceof KioskDeviceApiError && error.code === "INVALID_RESPONSE");
  const unexpectedPinDenial = createKioskDeviceApi(async () => new Response(JSON.stringify({ code: "PERMISSION" }),
    { status: 403, headers: { "content-type": "application/json" } }));
  await assert.rejects(unexpectedPinDenial.verifyPin("https://bms.jachoei.com", "secret", "123456"),
    (error) => error instanceof KioskDeviceApiError && error.code === "INVALID_RESPONSE");
  const httpTimeout = createKioskDeviceApi(async () => new Response("{}", { status: 408 }));
  await assert.rejects(httpTimeout.status("https://bms.jachoei.com", "secret"),
    (error) => error instanceof KioskDeviceApiError && error.code === "TIMEOUT");
  const droppedBody = createKioskDeviceApi(async () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode("{")); controller.error(new Error("offline")); },
  }), { status: 200, headers: { "content-type": "application/json" } }));
  await assert.rejects(droppedBody.status("https://bms.jachoei.com", "secret"),
    (error) => error instanceof KioskDeviceApiError && error.code === "NETWORK");
});

test("device API preserves actionable error codes without exposing response details", async () => {
  const bind = (api) => api.bind("https://bms.jachoei.com", "secret", "a".repeat(43),
    "11111111-1111-4111-8111-111111111111");
  for (const [status, code, expected] of [
    [409, "WRONG_BRANCH", "WRONG_BRANCH"],
    [409, "PIN_CHANGED", "PIN_CHANGED"],
    [409, "NO_PIN", "NO_PIN"],
    [410, "URL_UNAVAILABLE", "URL_UNAVAILABLE"],
    [429, "RATE_LIMITED", "RATE_LIMITED"],
    [503, "RATE_LIMIT_UNAVAILABLE", "REDIS_UNAVAILABLE"],
    [503, "OTHER", "SERVER"],
  ]) {
    const api = createKioskDeviceApi(async () => new Response(JSON.stringify({ code, error: "FAKE detail" }),
      { status, headers: { "content-type": "application/json" } }));
    await assert.rejects(bind(api), (error) => error instanceof KioskDeviceApiError && error.code === expected);
  }
  const timeout = createKioskDeviceApi(async () => { throw new DOMException("timed out", "TimeoutError"); });
  await assert.rejects(timeout.status("https://bms.jachoei.com", "secret"),
    (error) => error.code === "TIMEOUT");
  const redis = createKioskDeviceApi(async () => new Response(
    JSON.stringify({ code: "RATE_LIMIT_UNAVAILABLE" }),
    { status: 503, headers: { "content-type": "application/json" } }));
  await assert.rejects(redis.publicMenu("https://bms.jachoei.com", "a".repeat(43)),
    (error) => error.code === "REDIS_UNAVAILABLE");
});
