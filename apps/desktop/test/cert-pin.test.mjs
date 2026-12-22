import assert from "node:assert/strict";
import { X509Certificate } from "node:crypto";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  createCertificatePinning,
  electronChainPems,
  isPrivateIpv4,
  issuerPinForConfirmation,
  pinFingerprint,
  probePinnedHost,
  spkiPin,
  tlsPeerChainPems,
  verifyPinnedChain,
} from "../src/cert-pin.mjs";

const fixture = (name) => readFileSync(new URL(`./fixtures/lan-pin/${name}`, import.meta.url), "utf8");
const shopCa = fixture("shop-ca.pem");
const leaf = fixture("leaf.pem");
const otherCa = fixture("other-ca.pem");
const otherLeaf = fixture("other-leaf.pem");
const clientLeaf = fixture("client-leaf.pem");
const pins = Object.fromEntries(fixture("pins.txt").trim().split(/\r?\n/).map((line) => line.split(" ")));
const SHOP_PIN = pins["shop-ca"];
const OTHER_PIN = pins["other-ca"];
// Inside every fixture's validity window, so the test does not expire with the certificates.
const NOW = new X509Certificate(leaf).validFromDate?.getTime() ?? Date.parse(new X509Certificate(leaf).validFrom);
const now = NOW + 24 * 60 * 60 * 1000;

test("the pin matches what OpenSSL (and bms-retail-local-lan) computes", () => {
  assert.equal(spkiPin(new X509Certificate(shopCa)), SHOP_PIN);
  assert.equal(spkiPin(new X509Certificate(otherCa)), OTHER_PIN);
  assert.match(pinFingerprint(SHOP_PIN), /^[A-Za-z0-9+/]{4} [A-Za-z0-9+/]{4} [A-Za-z0-9+/]{4}$/);
  assert.equal(pinFingerprint("sha256/short"), "");
});

test("a pinned host trusts only a leaf for that IP issued by the pinned CA", () => {
  const ok = { hostname: "192.168.1.10", pems: [leaf, shopCa], pin: SHOP_PIN, now };
  assert.equal(verifyPinnedChain(ok), true);
  assert.equal(verifyPinnedChain({ ...ok, pin: OTHER_PIN }), false, "another shop's CA");
  assert.equal(verifyPinnedChain({ ...ok, pems: [otherLeaf, otherCa] }), false, "attacker CA with the same IP");
  assert.equal(verifyPinnedChain({ ...ok, pems: [otherLeaf, shopCa] }), false, "leaf not signed by the pinned CA");
  assert.equal(verifyPinnedChain({ ...ok, hostname: "192.168.1.11" }), false, "leaf for another IP");
  assert.equal(verifyPinnedChain({ ...ok, pems: [leaf] }), false, "server did not send its CA");
  assert.equal(verifyPinnedChain({ ...ok, pems: [shopCa, leaf] }), false, "CA presented as the leaf");
  assert.equal(verifyPinnedChain({ ...ok, pems: [clientLeaf, shopCa] }), false, "not a TLS server certificate");
  assert.equal(verifyPinnedChain({ ...ok, now: NOW - 24 * 60 * 60 * 1000 }), false, "not yet valid");
  assert.equal(verifyPinnedChain({ ...ok, now: now + 400 * 24 * 60 * 60 * 1000 }), false, "expired leaf");
  assert.equal(verifyPinnedChain({ ...ok, pems: [leaf, "not a certificate"] }), false);
  assert.equal(verifyPinnedChain({ ...ok, pin: "sha256/not-a-pin" }), false);
});

test("a fingerprint is offered for confirmation only for a private IPv4 host and a sound chain", () => {
  assert.equal(issuerPinForConfirmation({ hostname: "192.168.1.10", pems: [leaf, shopCa], now }), SHOP_PIN);
  assert.equal(issuerPinForConfirmation({ hostname: "shop.example.com", pems: [leaf, shopCa], now }), null);
  assert.equal(issuerPinForConfirmation({ hostname: "8.8.8.8", pems: [leaf, shopCa], now }), null);
  assert.equal(issuerPinForConfirmation({ hostname: "192.168.1.10", pems: [otherLeaf, shopCa], now }), null);
  assert.equal(issuerPinForConfirmation({ hostname: "192.168.1.10", pems: [leaf], now }), null);
  assert.deepEqual(["10.0.0.1", "172.16.0.1", "172.31.255.1", "192.168.0.1"].map(isPrivateIpv4), [true, true, true, true]);
  assert.deepEqual(["172.32.0.1", "11.0.0.1", "127.0.0.1", "192.169.0.1", "300.1.1.1", "::1"].map(isPrivateIpv4),
    [false, false, false, false, false, false]);
});

test("the verifier pins only paired hosts and leaves every other host to Chromium", () => {
  const pinning = createCertificatePinning({ now: () => now });
  const electronCert = { data: leaf, issuerCert: { data: shopCa } };
  const verdict = (hostname, certificate = electronCert) => {
    let result;
    pinning.verifyProc({ hostname, certificate, errorCode: -202 }, (value) => { result = value; });
    return result;
  };
  assert.deepEqual(electronChainPems(electronCert), [leaf, shopCa]);
  assert.equal(verdict("192.168.1.10"), -3, "unpinned: Chromium decides (and rejects an unknown CA)");
  pinning.set("192.168.1.10", SHOP_PIN);
  assert.equal(verdict("192.168.1.10"), 0);
  assert.equal(verdict("192.168.1.10", { data: otherLeaf, issuerCert: { data: otherCa } }), -2);
  assert.equal(verdict("shop.example.com"), -3, "the shop CA never applies to another host");
  pinning.delete("192.168.1.10");
  assert.equal(verdict("192.168.1.10"), -3);
  assert.throws(() => pinning.set("192.168.1.10", "sha256/bad"));

  const seen = [];
  const stop = pinning.observe("192.168.1.10", (observation) => seen.push(observation));
  assert.equal(verdict("192.168.1.10"), -3, "observing never changes the verdict");
  stop();
  verdict("192.168.1.10");
  assert.equal(seen.length, 1);
  assert.deepEqual(seen[0], { pems: [leaf, shopCa], errorCode: -202 });
});

// node:tls reports a peer chain as linked objects carrying DER; a self-signed root links to itself.
function tlsPeer(...pems) {
  const nodes = pems.map((pem) => {
    const certificate = new X509Certificate(pem);
    return { raw: certificate.raw, fingerprint256: certificate.fingerprint256 };
  });
  nodes.forEach((node, index) => { node.issuerCertificate = nodes[index + 1] ?? node; });
  return nodes[0];
}

function fakeConnect(script) {
  const calls = [];
  const connect = (options) => {
    calls.push(options);
    const socket = new EventEmitter();
    socket.destroyed = false;
    socket.destroy = () => { socket.destroyed = true; };
    socket.setTimeout = (ms, onTimeout) => { socket.timeoutMs = ms; socket.onTimeout = onTimeout; };
    socket.getPeerCertificate = () => script.peer;
    queueMicrotask(() => {
      if (script.event === "timeout") socket.onTimeout();
      else if (script.event === "error") socket.emit("error", new Error("ECONNREFUSED"));
      else socket.emit("secureConnect");
    });
    calls.socket = socket;
    return socket;
  };
  return { connect, calls };
}

test("the TLS peer chain converts to the same PEM chain Electron reports", () => {
  assert.deepEqual(
    tlsPeerChainPems(tlsPeer(leaf, shopCa)).map((pem) => new X509Certificate(pem).fingerprint256),
    [leaf, shopCa].map((pem) => new X509Certificate(pem).fingerprint256),
  );
  assert.deepEqual(tlsPeerChainPems({}), []);
});

test("the pin probe tells a changed certificate apart from an unreachable server", async () => {
  const probe = async (script, extra = {}) => {
    const fake = fakeConnect(script);
    const verdict = await probePinnedHost({ hostname: "192.168.1.10", port: "8443", pin: SHOP_PIN,
      connect: fake.connect, now: () => now, ...extra });
    return { verdict, fake };
  };
  const match = await probe({ peer: tlsPeer(leaf, shopCa) });
  assert.equal(match.verdict, "match");
  assert.equal(match.fake.calls[0].rejectUnauthorized, false, "the probe reads the chain itself");
  assert.equal(match.fake.calls[0].port, 8443);
  assert.equal(match.fake.calls[0].servername, undefined, "no SNI for an IP address");
  assert.equal(match.fake.calls.socket.destroyed, true, "nothing is sent over the probe connection");

  assert.equal((await probe({ peer: tlsPeer(otherLeaf, otherCa) })).verdict, "mismatch");
  assert.equal((await probe({ peer: tlsPeer(leaf) })).verdict, "mismatch", "a leaf without its CA fails the pin");
  assert.equal((await probe({ event: "error" })).verdict, "unreachable");
  assert.equal((await probe({ event: "timeout" })).verdict, "unreachable");
  assert.equal((await probe({ peer: tlsPeer(leaf, shopCa) }, { pin: "sha256/bad" })).verdict, "unreachable");
  const throwing = await probePinnedHost({ hostname: "192.168.1.10", port: 8443, pin: SHOP_PIN,
    connect: () => { throw new Error("blocked"); } });
  assert.equal(throwing, "unreachable");
});
