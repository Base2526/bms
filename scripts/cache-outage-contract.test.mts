// A Redis outage must not slow the shop down: the cache is optional, its reconnect wait is not free.
import assert from "node:assert/strict";
import test from "node:test";

test("a Redis outage costs a short wait once, not on every call", async (t) => {
  process.env.REDIS_URL = "redis://127.0.0.1:1";
  t.mock.method(console, "error", () => {});
  const { getOrSetCache, invalidateCache, sharedRedisClient } = await import("../apps/web/lib/cache.ts");
  try {
    for (let i = 0; i < 6; i++) await invalidateCache("outage"); // long enough to notice the outage
    const started = performance.now();
    for (let i = 0; i < 20; i++) {
      assert.equal(await getOrSetCache("outage", 5, async () => i), i, "the real value is always served");
      await invalidateCache("outage");
    }
    assert.ok(performance.now() - started < 1000, `20 cached reads took ${Math.round(performance.now() - started)} ms`);
    // Back again: the first "ready" ends the shortcut.
    sharedRedisClient.emit("ready");
    const get = t.mock.method(sharedRedisClient, "get", async () => JSON.stringify("cached"));
    assert.equal(await getOrSetCache("outage", 5, async () => "source"), "cached");
    assert.equal(get.mock.callCount(), 1);
  } finally {
    sharedRedisClient.disconnect();
  }
});
