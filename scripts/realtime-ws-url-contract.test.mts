import assert from "node:assert/strict";
import test from "node:test";
import { configuredRealtimeWsUrl } from "../apps/web/lib/realtimeWsUrl.ts";

test("browser realtime URL accepts only absolute WS endpoints without embedded credentials", () => {
  assert.equal(configuredRealtimeWsUrl("ws://localhost:4000/graphql"), "ws://localhost:4000/graphql");
  assert.equal(configuredRealtimeWsUrl(" wss://example.test/graphql "), "wss://example.test/graphql");
  for (const value of [undefined, "", "undefined", "/graphql", "https://example.test/graphql",
    "wss://user:secret@example.test/graphql", "wss://example.test/graphql#fragment", "ws://"]) {
    assert.equal(configuredRealtimeWsUrl(value), null);
  }
});

test("an HTTPS page follows its own host only for an explicit same-origin path", async () => {
  const { resolveRealtimeWsUrl, secureSameOriginWsPath } = await import("../apps/web/lib/realtimeWsUrl.ts");
  const retailLocal = { configuredUrl: "ws://127.0.0.1:3101/graphql", secureSameOriginPath: "/graphql" };
  // Shop LAN gateway: one HTTPS origin, the socket must follow the page host (and port).
  assert.equal(resolveRealtimeWsUrl({ ...retailLocal, page: { protocol: "https:", host: "192.168.1.10" } }),
    "wss://192.168.1.10/graphql");
  assert.equal(resolveRealtimeWsUrl({ ...retailLocal, page: { protocol: "https:", host: "192.168.1.10:8443" } }),
    "wss://192.168.1.10:8443/graphql");
  // The server machine itself keeps the published loopback WS port.
  assert.equal(resolveRealtimeWsUrl({ ...retailLocal, page: { protocol: "http:", host: "127.0.0.1:3100" } }),
    "ws://127.0.0.1:3101/graphql");
  // Cloud builds set no path and are unchanged on HTTPS.
  assert.equal(resolveRealtimeWsUrl({ configuredUrl: "wss://bms.example.test/graphql", secureSameOriginPath: undefined,
    page: { protocol: "https:", host: "bms.example.test" } }), "wss://bms.example.test/graphql");
  // No page (server render) never invents a URL from the path.
  assert.equal(resolveRealtimeWsUrl({ configuredUrl: undefined, secureSameOriginPath: "/graphql", page: null }), null);
  for (const value of [undefined, "", "graphql", "//evil.test/graphql", "/a/../graphql", "/graphql?x=1",
    "/graphql#x", "wss://evil.test/graphql", "/graph ql", `/${"a".repeat(200)}`]) {
    assert.equal(secureSameOriginWsPath(value), null, String(value));
  }
});
