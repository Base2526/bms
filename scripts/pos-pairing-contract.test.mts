// =============================================================
// One-time POS pairing codes (10.170) — docs/architecture/local-pos-server-lan.md M2
// -------------------------------------------------------------
// Pure. Runtime checks cover the trust advertisement and the v2 QR format; the rest are
// source scans with comments stripped first. The transactional behaviour (single use, token
// rotation, revocation, RLS) is proven against PostgreSQL by pos-pairing-db-contract.
//
//   node scripts/run-contract-tests.mjs pure pos-pairing-contract
// =============================================================

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  buildPairingCodeQr,
  isPairingCaPin,
  pairingPinFingerprint,
  parsePairingCodeQr,
  parsePairingQr,
} from "../packages/pos-client-core/src/pairingQr.ts";
import { browserPairingCodeFrom, redeemBrowserPairingCode } from "../apps/web/lib/pos/browserPairingCode.ts";

const root = new URL("../", import.meta.url);
const read = (relative: string) => readFileSync(new URL(relative, root), "utf8").replace(/\r\n/g, "\n");
const code = (source: string) => source
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/^[ \t]*\/\/.*$/gm, "")
  .replace(/^[ \t]*#.*$/gm, "")
  .replace(/^[ \t]*--.*$/gm, "");
const between = (source: string, start: string, end: string) => {
  const from = source.indexOf(start);
  assert.ok(from >= 0, `missing anchor: ${start}`);
  const to = source.indexOf(end, from + start.length);
  assert.ok(to > from, `missing anchor: ${end}`);
  return source.slice(from, to);
};

const PIN = `sha256/${"Q".repeat(43)}=`;
const CODE = `pcd_${"k".repeat(32)}`;

test("the v2 QR carries a one-time code, an HTTPS origin and an optional CA pin, and is never a token QR", () => {
  const lan = buildPairingCodeQr({ serverUrl: "https://192.168.1.10", code: CODE, caPin: PIN });
  assert.ok(lan);
  assert.deepEqual(parsePairingCodeQr(lan!), { serverUrl: "https://192.168.1.10", code: CODE, caPin: PIN });
  assert.equal(parsePairingQr(lan!), null);
  assert.equal(lan!.includes("pos_"), false, "no device token in the QR");
  assert.equal(buildPairingCodeQr({ serverUrl: "http://192.168.1.10", code: CODE, caPin: null }), null);
  assert.equal(buildPairingCodeQr({ serverUrl: "https://localhost", code: CODE, caPin: null }), null);
  assert.equal(parsePairingCodeQr(`${lan}&fp=${encodeURIComponent(PIN)}`), null, "duplicate field");
  assert.equal(isPairingCaPin(PIN), true);
  assert.equal(isPairingCaPin("sha256/abc"), false);
  assert.equal(pairingPinFingerprint(PIN), "QQQQ QQQQ QQQQ");
});

test("the advertised origin and CA pin come only from server configuration, and bad values widen nothing", async () => {
  const { posPairingTrust } = await import("../apps/web/lib/bms/posPairing.ts");
  assert.deepEqual(posPairingTrust({}), { serverUrl: null, caPin: null });
  assert.deepEqual(posPairingTrust({ BMS_POS_PAIRING_ORIGIN: "https://192.168.1.10", BMS_POS_PAIRING_CA_PIN: PIN }),
    { serverUrl: "https://192.168.1.10", caPin: PIN });
  assert.deepEqual(posPairingTrust({ BMS_POS_PAIRING_ORIGIN: "https://192.168.1.10", BMS_POS_PAIRING_CA_PIN: "x" }),
    { serverUrl: "https://192.168.1.10", caPin: null }, "an invalid pin is dropped, not advertised");
  assert.deepEqual(posPairingTrust({ BMS_POS_PAIRING_ORIGIN: "http://192.168.1.10", BMS_POS_PAIRING_CA_PIN: PIN }),
    { serverUrl: null, caPin: null }, "a pin is meaningless without a valid HTTPS origin");

  const service = code(read("apps/web/lib/bms/posPairing.ts"));
  assert.doesNotMatch(service, /request|headers|x-forwarded|host\b/i, "trust is never derived from a request");
});

test("issuing revokes the previous code and audits in the same transaction without rotating the token", () => {
  const service = code(read("apps/web/lib/bms/posPairing.ts"));
  const issue = between(service, "export async function issuePosPairingCode", "export async function redeemPosPairingCode");
  assert.match(issue, /`pcd_\$\{crypto\.randomBytes\(24\)\.toString\("base64url"\)\}`/);
  assert.match(issue, /sha256Hex\(code\)/, "only the hash is stored");
  const tx = between(issue, "beginTenantTx(", 'client.query("COMMIT")');
  assert.match(tx, /FOR UPDATE/);
  assert.match(tx, /SET revoked_at = now\(\)/);
  assert.match(tx, /INSERT INTO bms_pos_pairing_codes/);
  assert.match(tx, /'pos\.device\.pairing_code\.issue', \$3, '\{\}'::jsonb/, "audit carries no code");
  assert.doesNotMatch(issue, /rotatePosDeviceTokenInTx|token_hash/, "issuing never touches the device token");
});

test("redeeming consumes the code, rotates the token and audits in one transaction with one generic failure", () => {
  const service = code(read("apps/web/lib/bms/posPairing.ts"));
  const redeem = service.slice(service.indexOf("export async function redeemPosPairingCode"));
  const tx = between(redeem, "beginTenantTx(", 'client.query("COMMIT")');
  assert.match(tx, /consumed_at IS NULL AND c\.revoked_at IS NULL AND c\.expires_at > now\(\)/);
  assert.match(tx, /AND d\.active/);
  assert.match(tx, /FOR UPDATE OF c, d/);
  assert.match(tx, /SET consumed_at = now\(\)/);
  assert.match(tx, /rotatePosDeviceTokenInTx\(client, tenantId, row\.device_id\)/);
  assert.match(tx, /'pos\.device\.pairing_code\.redeem', \$2, '\{\}'::jsonb/);
  assert.doesNotMatch(redeem, /DEVICE_INACTIVE/, "an inactive device looks like any other unusable code");
  const pos = code(read("apps/web/lib/bms/pos.ts"));
  const issueToken = between(pos, "export async function issuePosDeviceToken", "export async function");
  assert.match(issueToken, /rotatePosDeviceTokenInTx\(client, tenantId, deviceId\)/, "one rotation implementation");
});

test("the public redeem route is rate limited before reading a bounded JSON body and never caches", () => {
  const route = code(read("apps/web/app/api/bms/pos-pairing/redeem/route.ts"));
  const handler = between(route, "async function handlePOST", "export const POST");
  const firstBodyRead = Math.min(...[...handler.matchAll(/request\.(?:clone\(\)\.)?(?:text|json|formData|arrayBuffer|blob)\(\)|request\.body\b|readBoundedWebhookText\(request/g)]
    .map((match) => match.index!));
  assert.ok(Number.isFinite(firstBodyRead) && handler.indexOf("rateLimit(") < firstBodyRead, "limit before any body read");
  assert.match(handler, /MAX_BODY_BYTES/);
  assert.match(handler, /application\\\/json/);
  assert.match(handler, /key !== "code"/, "only the code is accepted");
  assert.match(handler, /PAIRING_CODE_INVALID/);
  assert.doesNotMatch(handler, /console\.|error\.message/, "never echoes or logs the code");
  assert.match(route, /"Cache-Control": "no-store"/);
  assert.match(route, /withRouteErrorLog\("POST \/api\/bms\/pos-pairing\/redeem"/);
  assert.doesNotMatch(route, /export const GET/);
  const scope = read("scripts/inventory-tenant-scope-contract.test.mts");
  assert.match(scope, /"app\/api\/bms\/pos-pairing\/redeem\/route\.ts"/, "declared public by design");
});

test("issuing needs pos.device.manage, the SDL is exported, and the admin keeps the code out of the cache", () => {
  const resolver = code(read("apps/web/graphql/bmsPos.ts"));
  const mutation = between(resolver, "async bmsIssuePosPairingCode", "async ");
  assert.match(mutation, /requirePermission\(ctx, "pos\.device\.manage"\)/);
  assert.match(mutation, /getTenantId\(ctx\)/);
  assert.match(read("schema.graphql"), /bmsIssuePosPairingCode\(deviceId: ID!\): BmsPosPairingCode!/);
  const admin = code(read("apps/web/app/(admin)/admin/pos-devices/page.tsx"));
  assert.match(admin, /mutation: M_PAIRING_CODE, fetchPolicy: "no-cache"/);
  assert.match(admin, /buildPairingCodeQr\(/);
  assert.match(admin, /pairingPinFingerprint\(/);
});

test("the pairing advertisement reaches web from every compose file and is managed by the LAN tool", () => {
  for (const file of ["docker-compose.yml", "docker-compose.dev.yml", "docker-compose.prod.yml"]) {
    const compose = read(file);
    assert.match(compose, /BMS_POS_PAIRING_ORIGIN: \$\{BMS_POS_PAIRING_ORIGIN:-\}/, file);
    assert.match(compose, /BMS_POS_PAIRING_CA_PIN: \$\{BMS_POS_PAIRING_CA_PIN:-\}/, file);
  }
  const local = read("deploy/retail-local/compose.yml");
  assert.match(local, /BMS_POS_PAIRING_ORIGIN: \$\{BMS_LOCAL_LAN_ORIGIN:-\}/);
  assert.match(local, /BMS_POS_PAIRING_CA_PIN: \$\{BMS_LOCAL_LAN_CA_PIN:-\}/);
  const tool = code(read("deploy/retail-local/linux-offline/bms-retail-local-lan"));
  const enable = between(tool, "cmd_enable()", "cmd_disable()");
  assert.match(enable, /set_env_value BMS_LOCAL_LAN_ORIGIN "\$origin"/);
  assert.match(enable, /set_env_value BMS_LOCAL_LAN_CA_PIN "\$pin"/);
  assert.match(enable, /compose up -d web ws/);
  const rollback = between(enable, "Closing LAN access", "die ");
  assert.match(rollback, /set_env_value BMS_LOCAL_LAN_ORIGIN ""/);
  assert.match(rollback, /set_env_value BMS_LOCAL_LAN_CA_PIN ""/);
  const disable = between(tool, "cmd_disable()", "cmd_status()");
  assert.match(disable, /set_env_value BMS_LOCAL_LAN_CA_PIN ""/);
  const lan = code(read("deploy/retail-local/linux-offline/lan.sh"));
  assert.match(lan, /lan_pairing_pin\(\) \{[\s\S]*?\^sha256\/\[A-Za-z0-9\+\/\]\{43\}=\$[\s\S]*?lan_ca_spki_pin/);
  assert.match(read("deploy/retail-local/linux-offline/bms-retail-local-doctor"), /check lan-pairing-ca-pin/);
});

test("clients pin only through the QR or an operator-confirmed fingerprint and fail closed where they cannot", () => {
  const desktop = code(read("apps/desktop/src/main.mjs"));
  assert.match(desktop, /session\.fromPartition\(`bms-pairing-\$\{randomUUID\(\)\}`\)/, "each attempt has a fresh verifier cache");
  assert.match(desktop, /ERR_CERT_AUTHORITY_INVALID[\s\S]*issuerPinForConfirmation/);
  const pin = code(read("apps/desktop/src/cert-pin.mjs"));
  assert.match(pin, /if \(!isPrivateIpv4\(host\)\) return null;/, "fingerprint confirmation only for shop-network IPs");
  assert.match(pin, /callback\(-3\)/, "unpinned hosts keep Chromium verification");
  // Mobile pins through its native trust module (Android ShopTrustManager, iOS BmsShopTrust):
  // only for a private IPv4 origin, and a binary without the module refuses a pinned server.
  const mobile = code(read("apps/mobile/src/lib/pairingCode.ts"));
  assert.match(mobile, /const restoreTrust = await pinForPairingAttempt\(target\);/);
  const trust = code(read("apps/mobile/src/lib/shopTrust.ts"));
  assert.match(trust, /if \(!host \|\| !CA_PIN\.test\(target\.caPin\)\) throw new Error\(LAN_TRUST_INVALID\(\)\);/);
  assert.match(between(trust, "export async function applyShopTrust", "export async function pinForPairingAttempt"),
    /if \(!native\) \{\s*if \(entries\.length > 0\) throw new Error\(LAN_TRUST_UNSUPPORTED\(\)\);/);
  assert.match(between(trust, "export async function pinForPairingAttempt", "\n}\n"),
    /if \(!native\) throw new Error\(LAN_TRUST_UNSUPPORTED\(\)\);/);
  assert.match(trust, /return a === 10 \|\| \(a === 172 && b >= 16 && b <= 31\) \|\| \(a === 192 && b === 168\)/);
});

test("a browser register redeems a one-time code on its own origin only", async () => {
  const origin = "https://192.168.1.20:8443";
  assert.deepEqual(browserPairingCodeFrom(`  ${CODE} `, origin), { kind: "code", code: CODE });
  const qr = buildPairingCodeQr({ serverUrl: origin, code: CODE, caPin: PIN })!;
  assert.deepEqual(browserPairingCodeFrom(qr, origin), { kind: "code", code: CODE });
  assert.deepEqual(browserPairingCodeFrom(qr, "https://shop.example.com"), { kind: "other-server", serverUrl: origin },
    "a code is never sent to a server other than the one that served this page");
  assert.equal(browserPairingCodeFrom(`pos_${"t".repeat(43)}`, origin), null, "a legacy token keeps its own path");
  assert.equal(browserPairingCodeFrom(`${origin}/pos?t=pos_${"t".repeat(43)}`, origin), null);
  assert.equal(browserPairingCodeFrom(`pcd_${"k".repeat(31)}`, origin), null);

  const token = `pos_${"b".repeat(43)}`;
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const respond = (status: number, body: unknown) => async (url: any, init: any) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  };
  assert.deepEqual(await redeemBrowserPairingCode(CODE, respond(200, { token }) as typeof fetch), { ok: true, token });
  assert.equal(calls[0].url, "/api/bms/pos-pairing/redeem", "same-origin, and the code is not in the URL");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.credentials, "omit", "an admin cookie never rides along");
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), { code: CODE });
  assert.deepEqual(await redeemBrowserPairingCode(CODE, respond(400, { error: "PAIRING_CODE_INVALID" }) as typeof fetch),
    { ok: false, reason: "INVALID" });
  assert.deepEqual(await redeemBrowserPairingCode(CODE, respond(429, { error: "RATE_LIMITED" }) as typeof fetch),
    { ok: false, reason: "RATE_LIMITED" });
  assert.deepEqual(await redeemBrowserPairingCode(CODE, respond(503, {}) as typeof fetch), { ok: false, reason: "UNAVAILABLE" });
  assert.deepEqual(await redeemBrowserPairingCode(CODE, respond(200, { token: "pos_short" }) as typeof fetch),
    { ok: false, reason: "UNAVAILABLE" }, "a malformed token is never stored");
  assert.deepEqual(await redeemBrowserPairingCode(CODE, (async () => { throw new TypeError("offline"); }) as typeof fetch),
    { ok: false, reason: "UNAVAILABLE" });
  const before = calls.length;
  assert.deepEqual(await redeemBrowserPairingCode("pcd_bad", respond(200, { token }) as typeof fetch), { ok: false, reason: "INVALID" });
  assert.equal(calls.length, before, "an invalid code is never sent");

  const page = code(read("apps/web/app/(pos)/pos/page.tsx"));
  const redeem = between(page, "browserPairingCodeFrom(raw, window.location.origin)", "let t = raw;");
  assert.match(redeem, /redeemBrowserPairingCode\(pairing\.code\)/);
  assert.match(redeem, /writeBrowserPosDeviceToken\(redeemed\.token\)/);
  assert.doesNotMatch(redeem, /searchParams|replaceState|pushState|location\.(?:href|assign|replace)/,
    "the redeemed token never enters the address bar or history");
});
