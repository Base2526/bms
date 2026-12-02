import assert from "node:assert/strict";
import test from "node:test";
import { readKioskAdminResponse } from "../apps/web/components/admin/kioskAdminResponse.ts";

test("Kiosk admin JSON reads distinguish a real empty result from an empty response", async () => {
  const valid = await readKioskAdminResponse(Response.json({ devices: [], activeCount: 0, totalCount: 0 }));
  assert.equal(valid.kind, "ok");
  if (valid.kind === "ok") assert.deepEqual(valid.body.devices, []);

  for (const response of [
    new Response("", { status: 200, headers: { "content-type": "application/json" } }),
    new Response("<html>login</html>", { status: 200, headers: { "content-type": "text/html" } }),
    new Response("{", { status: 200, headers: { "content-type": "application/json" } }),
    new Response("[]", { status: 200, headers: { "content-type": "application/json" } }),
    new Response(null, { status: 204 }),
  ]) {
    assert.equal((await readKioskAdminResponse(response)).kind, "invalid");
  }
});

test("Kiosk admin JSON reads preserve HTTP denials and server failures without parsing raw text", async () => {
  const unavailable = await readKioskAdminResponse(Response.json({ code: "RELEASE_UNAVAILABLE" }, { status: 503 }));
  assert.deepEqual(unavailable, { kind: "http", status: 503, body: { code: "RELEASE_UNAVAILABLE" } });
  const denied = await readKioskAdminResponse(new Response("", { status: 403 }));
  assert.deepEqual(denied, { kind: "http", status: 403, body: null });
  const rateLimited = await readKioskAdminResponse(new Response("<html>gateway</html>", {
    status: 429, headers: { "content-type": "text/html" },
  }));
  assert.deepEqual(rateLimited, { kind: "http", status: 429, body: null });
});
