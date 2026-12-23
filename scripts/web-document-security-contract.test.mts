import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(new URL("../apps/web/package.json", import.meta.url));
const { NextRequest } = require("next/server") as typeof import("../apps/web/node_modules/next/server.js");
const { middleware } = await import("../apps/web/middleware.ts");
const { documentContentSecurityPolicy } = await import("../apps/web/lib/webSecurityPolicy.ts");

function request(pathname: string) {
  return middleware(new NextRequest(`https://bms.jachoei.com${pathname}`));
}

test("localized public rewrite does not redirect its internal target", () => {
  const localized = request("/th/how-it-works");
  assert.equal(new URL(localized.headers.get("x-middleware-rewrite")!).pathname, "/how-it-works");
  assert.equal(localized.headers.get("x-middleware-request-x-bms-public-locale"), "th");

  const rewritten = middleware(new NextRequest("https://bms.jachoei.com/how-it-works", {
    headers: { cookie: "lang=th", "x-bms-public-locale": "th", "x-bms-public-path": "/how-it-works" },
  }));
  assert.equal(rewritten.status, 200);
  assert.equal(rewritten.headers.get("location"), null);

  const direct = request("/how-it-works");
  assert.equal(direct.status, 307);
  assert.equal(new URL(direct.headers.get("location")!).pathname, "/th/how-it-works");
});

test("document responses carry a fresh nonce CSP and deny framing", () => {
  const first = request("/th");
  const second = request("/th");
  const csp = first.headers.get("content-security-policy") ?? "";
  const nonce = csp.match(/'nonce-([^']+)'/)?.[1];
  assert.ok(nonce);
  assert.notEqual(csp, second.headers.get("content-security-policy"));
  assert.equal(first.headers.get("x-frame-options"), "DENY");
  assert.match(csp, /frame-ancestors 'none'/);
  assert.doesNotMatch(csp, /script-src[^;]*'unsafe-inline'/);
  assert.equal(first.headers.get("x-middleware-request-x-nonce"), nonce);
  assert.equal(first.headers.get("x-middleware-request-content-security-policy"), csp);
  assert.equal(first.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
  assert.match(first.headers.get("permissions-policy") ?? "", /camera=\(self\)/);
});

test("connect sources include the configured realtime endpoint without internal server origins", () => {
  const csp = documentContentSecurityPolicy("testnonce", false, "wss://realtime.example.test/graphql");
  const connect = csp.match(/connect-src ([^;]+)/)?.[1] ?? "";
  assert.match(connect, /wss:\/\/realtime\.example\.test/);
  assert.doesNotMatch(connect, /0\.0\.0\.0|localhost/);
  assert.doesNotMatch(connect, /(?:^| )(?:https:|wss:|ws:)(?: |$)/);
  assert.match(csp, /font-src 'self' data:/);
  assert.doesNotMatch(csp, /script-src[^;]*'unsafe-inline'/);
});

test("configured cross-origin GraphQL HTTP remains reachable without opening arbitrary origins", () => {
  const csp = documentContentSecurityPolicy("testnonce", false, undefined, "https://api.example.test/api/graphql");
  const connect = csp.match(/connect-src ([^;]+)/)?.[1] ?? "";
  assert.match(connect, /https:\/\/api\.example\.test/);
  for (const invalid of ["javascript:alert(1)", "https://user:pass@api.example.test/graphql", "http://api.example.test/graphql", "not-a-url"]) {
    const restricted = documentContentSecurityPolicy("testnonce", false, undefined, invalid);
    assert.doesNotMatch(restricted, /api\.example\.test|javascript:|not-a-url/);
  }
  assert.match(documentContentSecurityPolicy("testnonce", true, undefined, "http://127.0.0.1:3100/api/graphql"), /http:\/\/127\.0\.0\.1:3100/);
});

test("private documents do not refer bearer URLs and API route CSPs remain independent", () => {
  for (const path of ["/checkout?t=test", "/pos", "/admin/orders", "/kiosk/test", "/retail-kiosk/test"]) {
    const result = request(path);
    assert.equal(result.headers.get("referrer-policy"), "no-referrer", path);
    assert.equal(result.headers.get("x-frame-options"), "DENY", path);
  }
  const api = request("/api/bms/tax-controls");
  assert.equal(api.headers.get("content-security-policy"), null);
  assert.equal(api.headers.get("x-frame-options"), null);
});

test("production proxy adds host-only HSTS and nosniff without overriding route CSP", () => {
  const source = readFileSync(new URL("../apps/web/Caddyfile.server", import.meta.url), "utf8");
  const bmsHost = source.slice(source.indexOf("bms.jachoei.com {"), source.indexOf("releases.jachoei.com {"));
  assert.match(bmsHost, /Strict-Transport-Security "max-age=15552000"/);
  assert.match(bmsHost, /X-Content-Type-Options "nosniff"/);
  assert.doesNotMatch(bmsHost, /^\s*Strict-Transport-Security[^\r\n]*(?:includeSubDomains|preload)/m);
  assert.doesNotMatch(bmsHost, /^\s*Content-Security-Policy/m);
  const printRoute = readFileSync(new URL("../apps/web/app/api/bms/tax-controls/route.ts", import.meta.url), "utf8");
  assert.match(printRoute, /frame-ancestors 'self'/);
});

test("language cookie remains readable by the frontend and secure on HTTPS", () => {
  const lang = readFileSync(new URL("../apps/web/lib/lang.ts", import.meta.url), "utf8");
  assert.match(lang, /document\.cookie\.match/);
  assert.match(lang, /location\.protocol === "https:" \? "; secure"/);
});

test("Google and Facebook sign-in load under the document policy", () => {
  const csp = documentContentSecurityPolicy("testnonce", false, undefined);
  const source = (name: string) => csp.match(new RegExp(`${name} ([^;]+)`))?.[1] ?? "";
  assert.match(source("connect-src"), /https:\/\/accounts\.google\.com\/gsi\//);
  assert.match(source("style-src"), /https:\/\/accounts\.google\.com\/gsi\/style/);
  assert.match(source("connect-src"), /https:\/\/graph\.facebook\.com/);
  assert.match(source("connect-src"), /https:\/\/www\.facebook\.com/);
  // Google refuses a button whose page hides its origin; only the origin leaves this page.
  assert.equal(request("/admin/login").headers.get("referrer-policy"), "strict-origin-when-cross-origin");
  assert.equal(request("/admin/login-history").headers.get("referrer-policy"), "no-referrer");
  assert.equal(request("/admin").headers.get("referrer-policy"), "no-referrer");
});

test("API request bodies never pass through middleware, which keeps only the first 10 MB", async () => {
  const { config } = await import("../apps/web/middleware.ts");
  const matches = (path: string) => config.matcher.some((source: string) => source.startsWith("/((")
    ? new RegExp(`^${source}$`).test(path) : path.startsWith(source.replace("/:path*", "")));
  for (const path of ["/api/admin/ui-journeys", "/api/files", "/api/graphql", "/api/bms/products/upload", "/api/installer-reports",
    "/api/admin/kiosk-desktop-releases-upload", "/api/admin/retail-local/releases-upload", "/api/admin/retail-local/runtime-release-upload"]) {
    assert.equal(matches(path), false, path);
  }
  for (const path of ["/admin/orders", "/th", "/pos", "/checkout", "/apiary"]) assert.equal(matches(path), true, path);
  const nextConfig = readFileSync(new URL("../apps/web/next.config.js", import.meta.url), "utf8");
  assert.match(nextConfig, /source: "\/api\/:path\*"[\s\S]{0,120}X-Robots-Tag[\s\S]{0,60}noindex, nofollow/);
});
