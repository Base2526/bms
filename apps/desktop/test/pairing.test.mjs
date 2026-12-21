import assert from "node:assert/strict";
import test from "node:test";
import { normalizeServerUrl, parsePairingHandoff, parsePairingInput } from "../src/pairing.mjs";

const TOKEN = `pos_${"a".repeat(32)}`;

test("normalizes a production server to its HTTPS origin", () => {
  assert.equal(normalizeServerUrl("shop.example.com/path"), "https://shop.example.com");
});

test("rejects cleartext remote servers but permits localhost development", () => {
  assert.equal(normalizeServerUrl("http://shop.example.com"), null);
  assert.equal(normalizeServerUrl("http://localhost:3000"), "http://localhost:3000");
});

test("parses the full pairing link used by the admin POS device page", () => {
  assert.deepEqual(parsePairingInput({ pairingInput: `https://shop.example.com/pos?t=${TOKEN}` }), {
    ok: true, serverUrl: "https://shop.example.com", token: TOKEN,
  });
});

test("accepts a token with a separately supplied server", () => {
  assert.deepEqual(parsePairingInput({ serverUrl: "shop.example.com", pairingInput: TOKEN }), {
    ok: true, serverUrl: "https://shop.example.com", token: TOKEN,
  });
});

test("does not accept credentials embedded in a server URL", () => {
  assert.equal(normalizeServerUrl("https://operator@shop.example.com"), null);
});

test("a malformed linked server cannot silently fall back to the entered server", () => {
  assert.equal(parsePairingInput({
    serverUrl: "shop.example.com",
    pairingInput: `http://other.example.com/pos?t=${TOKEN}`,
  }).ok, false);
  assert.equal(parsePairingInput({
    serverUrl: "shop.example.com",
    pairingInput: `bmspos://pair?t=${TOKEN}&h=${encodeURIComponent("http://other.example.com")}`,
  }).ok, false);
});

test("rejects malformed device tokens", () => {
  assert.equal(parsePairingInput({ serverUrl: "shop.example.com", pairingInput: "pos_short" }).ok, false);
});

test("accepts only a short-lived exact local-install pairing handoff", () => {
  const now = Date.parse("2026-09-24T12:00:00.000Z");
  const handoff = {
    version: 1,
    serverUrl: "http://127.0.0.1:3100",
    token: TOKEN,
    expiresAt: new Date(now + 5 * 60_000).toISOString(),
  };
  assert.deepEqual(parsePairingHandoff(handoff, now), {
    ok: true,
    serverUrl: "http://127.0.0.1:3100",
    token: TOKEN,
  });
  assert.equal(parsePairingHandoff({ ...handoff, expiresAt: new Date(now - 1).toISOString() }, now), null);
  assert.equal(parsePairingHandoff({ ...handoff, extra: true }, now), null);
});

const CODE = `pcd_${"b".repeat(32)}`;
const PIN = `sha256/${"C".repeat(43)}=`;

test("a one-time pairing QR (v2) carries its server and shop-CA pin; a typed code needs an HTTPS server", async () => {
  const { parsePairingCodeInput } = await import("../src/pairing.mjs");
  const qr = `bmspos://pair?v=2&c=${CODE}&h=${encodeURIComponent("https://192.168.1.10")}&fp=${encodeURIComponent(PIN)}`;
  assert.deepEqual(parsePairingCodeInput({ pairingInput: qr }),
    { ok: true, kind: "code", serverUrl: "https://192.168.1.10", code: CODE, caPin: PIN });
  assert.deepEqual(parsePairingCodeInput({ serverUrl: "https://shop.example.com", pairingInput: CODE }),
    { ok: true, kind: "code", serverUrl: "https://shop.example.com", code: CODE, caPin: null });
  assert.equal(parsePairingCodeInput({ pairingInput: CODE }).ok, false, "a code without a server");
  assert.equal(parsePairingCodeInput({ pairingInput: `bmspos://pair?t=${TOKEN}` }), null, "v1 stays with the token parser");
  assert.equal(parsePairingCodeInput({ pairingInput: TOKEN }), null);
  for (const bad of [
    `bmspos://pair?v=2&c=${CODE}&h=${encodeURIComponent("http://192.168.1.10")}`,
    `bmspos://pair?v=2&c=${CODE}&h=${encodeURIComponent("https://192.168.1.10")}&fp=sha256%2Fshort`,
    `bmspos://pair?v=2&c=pcd_short&h=${encodeURIComponent("https://192.168.1.10")}`,
    `bmspos://pair?v=2&c=${CODE}&c=${CODE}&h=${encodeURIComponent("https://192.168.1.10")}`,
    `bmspos://pair?v=2&c=${CODE}&h=${encodeURIComponent("https://192.168.1.10")}&t=${TOKEN}`,
  ]) assert.equal(parsePairingCodeInput({ pairingInput: bad }).ok, false, bad);
  // A confirmed pin applies to a typed code but can never replace the pin a QR carries.
  assert.equal(parsePairingCodeInput({ serverUrl: "https://192.168.1.10", pairingInput: CODE, confirmedCaPin: PIN }).caPin, PIN);
  assert.equal(parsePairingCodeInput({ pairingInput: qr, confirmedCaPin: `sha256/${"D".repeat(43)}=` }).ok, false);
  assert.equal(parsePairingCodeInput({ serverUrl: "https://192.168.1.10", pairingInput: CODE, confirmedCaPin: "x" }).ok, false);
  assert.equal(parsePairingCodeInput({ serverUrl: "http://localhost:3100", pairingInput: CODE, confirmedCaPin: PIN }).ok, false);
});
