// =============================================================
// Signed webhooks spend the shop's own rate-limit bucket only after the signature verified.
// -------------------------------------------------------------
// Found 2026-12-07 (POS + backend recheck, K7): every signed channel webhook took
// `rateLimit(`<channel>:${tenantId}`)` before reading the signature, so anyone who knew a shop's
// public webhook URL could exhaust that bucket with unsigned requests and make the platform's real
// deliveries fail with 429. Stage 1 is now a shop+caller bucket (limitUnverifiedWebhook) and the
// shop bucket is taken after verification.
// =============================================================
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { loadWithStubs } from "./testing/webhookHarness.mts";

const ROUTES: Array<[string, RegExp]> = [
  ["line", /verifyLineSignature\(/],
  ["facebook", /verifyMetaSignature\(/],
  ["instagram", /verifyMetaSignature\(/],
  ["tiktok", /verifyHexHmacSignature\(/],
  ["shopee", /verifyHexHmacSignature\(/],
  ["lazada", /verifyHexHmacSignature\(/],
];

const code = (source: string) => source
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .split(/\r?\n/)
  .map((line) => line.replace(/^\s*\/\/.*$/, ""))
  .join("\n");

function indexOrFail(source: string, pattern: RegExp, label: string): number {
  const match = pattern.exec(source);
  assert.ok(match, `anchor not found: ${label}`);
  return match.index;
}

for (const [channel, verifyCall] of ROUTES) {
  test(`${channel} webhook limits unverified work first and the shop bucket only after the signature`, () => {
    const src = code(readFileSync(new URL(`../apps/web/app/api/bms/${channel}/webhook/[tenantId]/route.ts`, import.meta.url), "utf8"));
    const unverified = indexOrFail(src, /limitUnverifiedWebhook\(req, /, `${channel} unverified limit`);
    const verify = indexOrFail(src, verifyCall, `${channel} signature check`);
    const shopBucket = indexOrFail(src, /const verifiedLimit = await rateLimit\(/, `${channel} verified limit`);
    assert.ok(unverified < verify, "the unverified bound must run before any signature work");
    assert.ok(verify < shopBucket, "the shop bucket must be spent only by a verified delivery");
    assert.equal(/\brateLimit\(/.test(src.slice(0, verify)), false, "no shop-wide rateLimit() before verification");
  });
}

test("the unverified bucket is per shop and per caller, and never stores the raw address", async () => {
  const keys: string[] = [];
  const mod = loadWithStubs("apps/web/lib/bms/webhookRateLimit.ts", {
    crypto: await import("node:crypto"),
    "./rateLimit": { rateLimit: async (key: string) => { keys.push(key); return { ok: true }; } },
  });
  const req = (ip: string) => ({ headers: new Headers({ "x-forwarded-for": `${ip}, 10.0.0.1` }) });
  await mod.limitUnverifiedWebhook(req("203.0.113.9"), "line:FAKE-shop-a");
  await mod.limitUnverifiedWebhook(req("203.0.113.9"), "line:FAKE-shop-b");
  await mod.limitUnverifiedWebhook(req("198.51.100.4"), "line:FAKE-shop-a");
  assert.equal(new Set(keys).size, 3, "shop and caller both separate buckets");
  assert.ok(keys.every((key) => key.includes(":unverified:")));
  assert.ok(keys.every((key) => !key.includes("203.0.113.9") && !key.includes("198.51.100.4")));
  assert.ok(keys[0].startsWith("line:FAKE-shop-a:unverified:"));
});
