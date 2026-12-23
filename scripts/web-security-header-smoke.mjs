// Read-only HTTP check for a running Web build. Use --expect-proxy when Caddy is
// in front so its HSTS and nosniff headers are part of the assertion.
import assert from "node:assert/strict";

const base = new URL(process.argv[2] || "http://127.0.0.1:3114");
const expectProxy = process.argv.includes("--expect-proxy");
assert.ok(["http:", "https:"].includes(base.protocol));
assert.equal(base.pathname, "/");

async function read(path) {
  const response = await fetch(new URL(path, base), { redirect: "follow" });
  return { response, html: await response.text() };
}

for (const path of ["/th", "/admin/login", "/checkout", "/pos", "/kiosk/test", "/retail-kiosk/test"]) {
  const { response, html } = await read(path);
  assert.equal(response.status, 200, `${path} status`);
  const csp = response.headers.get("content-security-policy") || "";
  const nonce = csp.match(/'nonce-([^']+)'/)?.[1];
  assert.ok(nonce, `${path} nonce`);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.doesNotMatch(csp, /script-src[^;]*'unsafe-inline'/);
  assert.doesNotMatch(csp, /0\.0\.0\.0|localhost/, `${path} CSP must not expose an internal origin`);
  assert.equal(response.headers.get("x-frame-options"), "DENY", path);
  assert.match(response.headers.get("permissions-policy") || "", /camera=\(self\)/);
  assert.equal(response.headers.get("referrer-policy"), path === "/th" || path === "/admin/login" ? "strict-origin-when-cross-origin" : "no-referrer");
  const scripts = [...html.matchAll(/<script\b[^>]*>/g)].map(([tag]) => tag);
  assert.ok(scripts.length > 0, `${path} scripts`);
  assert.ok(scripts.every((tag) => tag.includes(`nonce="${nonce}"`)), `${path} script nonce mismatch`);
  if (expectProxy) {
    assert.equal(response.headers.get("strict-transport-security"), "max-age=15552000", path);
    assert.equal(response.headers.get("x-content-type-options"), "nosniff", path);
  }
  console.log(`PASS ${path}: nonce, framing, referrer, permissions${expectProxy ? ", HSTS, nosniff" : ""}`);
}

const first = (await read("/th")).response.headers.get("content-security-policy");
const second = (await read("/th")).response.headers.get("content-security-policy");
assert.notEqual(first, second, "nonce must change on each request");

const deniedApi = await read("/api/bms/tax-invoice-requests");
assert.equal(deniedApi.response.status, 401);
assert.equal(deniedApi.response.headers.get("content-security-policy"), null, "API must keep its own CSP scope");

const probe = 'BMS_PROBE_"><b>probe</b>';
for (const path of ["/en/features", "/th/features", "/th/learn", "/search"]) {
  const url = new URL(path, base);
  url.searchParams.set("q", probe);
  const response = await fetch(url);
  const html = await response.text();
  assert.equal(response.status, 200, `${path} search status`);
  assert.ok(html.includes("BMS_PROBE_"), `${path} must render the probe safely`);
  assert.ok(!html.includes(probe), `${path} must not reflect an executable HTML tag`);
  assert.ok(html.includes("&lt;b&gt;probe&lt;/b&gt;") || html.includes("\\u003cb\\u003eprobe"), `${path} must escape the tag`);
  console.log(`PASS ${path}: search text escaped`);
}
for (const key of ["role", "track"]) {
  const url = new URL("/th/learn", base);
  url.searchParams.set(key, probe);
  const html = await (await fetch(url)).text();
  assert.ok(!html.includes(probe), `/th/learn ${key} must not reflect an HTML tag`);
  console.log(`PASS /th/learn ${key}: no raw HTML reflection`);
}

console.log("PASS web security header smoke");
