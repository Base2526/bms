// Shop-CA pinning for a Local POS Server on the shop LAN (M2 of
// docs/architecture/local-pos-server-lan.md).
//
// A Local POS Server's HTTPS gateway uses a certificate issued by the shop's own CA, which no
// operating system trusts. For a host the register was paired with, Electron's certificate
// verification is replaced by this check: the server must present its leaf certificate together
// with the CA whose public key hash equals the pin saved at pairing. Every other host keeps
// Chromium's normal verification (callback -3), so the Cloud and the internet never trust the
// shop CA.
import { createHash, X509Certificate } from "node:crypto";
import tls from "node:tls";

export const CA_PIN = /^sha256\/[A-Za-z0-9+/]{43}=$/;
const SERVER_AUTH = "1.3.6.1.5.5.7.3.1";
const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const MAX_CHAIN = 6;

export function isCaPin(value) {
  return typeof value === "string" && CA_PIN.test(value);
}

/** The pin format the pairing QR and `bms-retail-local-lan` use: SHA-256 of the DER SPKI. */
export function spkiPin(certificate) {
  const der = certificate.publicKey.export({ type: "spki", format: "der" });
  return `sha256/${createHash("sha256").update(der).digest("base64")}`;
}

/** What the admin screen shows next to the QR: 12 characters of the pin, in groups of 4. */
export function pinFingerprint(pin) {
  return isCaPin(pin) ? pin.slice(7, 19).match(/.{4}/g).join(" ") : "";
}

/** Private shop-network IPv4 (10/8, 172.16/12, 192.168/16), the only hosts a shop CA may serve. */
export function isPrivateIpv4(hostname) {
  const match = IPV4.exec(String(hostname ?? ""));
  if (!match) return false;
  const octets = match.slice(1).map(Number);
  if (octets.some((octet) => octet > 255)) return false;
  const [a, b] = octets;
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

function parseChain(pems) {
  if (!Array.isArray(pems) || pems.length < 2 || pems.length > MAX_CHAIN) return null;
  try {
    return pems.map((pem) => new X509Certificate(pem));
  } catch {
    return null;
  }
}

function within(certificate, now) {
  const from = certificate.validFromDate?.getTime() ?? Date.parse(certificate.validFrom);
  const to = certificate.validToDate?.getTime() ?? Date.parse(certificate.validTo);
  return Number.isFinite(from) && Number.isFinite(to) && from <= now && now <= to;
}

function namesHost(leaf, hostname) {
  if (IPV4.test(hostname)) return leaf.checkIP(hostname) !== undefined;
  return leaf.checkHost(hostname, { subject: "never" }) !== undefined;
}

function servesTls(leaf) {
  const usages = leaf.extKeyUsage ?? leaf.keyUsage;
  return Array.isArray(usages) && usages.includes(SERVER_AUTH);
}

/** The usable leaf and the CA that directly issued it, or null. The shop CA has pathlen 0. */
function leafAndIssuer(hostname, pems, now) {
  const chain = parseChain(pems);
  if (!chain) return null;
  const [leaf, ...rest] = chain;
  if (leaf.ca || !within(leaf, now) || !namesHost(leaf, hostname) || !servesTls(leaf)) return null;
  const issuer = rest.find((candidate) => candidate.ca && leaf.checkIssued(candidate));
  if (!issuer || !within(issuer, now) || !leaf.verify(issuer.publicKey)) return null;
  return { leaf, issuer };
}

/** True only when the leaf for `hostname` is issued by the CA whose key hash is `pin`. */
export function verifyPinnedChain({ hostname, pems, pin, now = Date.now() }) {
  if (!isCaPin(pin)) return false;
  const pair = leafAndIssuer(String(hostname ?? "").toLowerCase(), pems, now);
  return Boolean(pair && spkiPin(pair.issuer) === pin);
}

/**
 * The CA pin a register may offer the operator to compare with the admin screen, when the
 * operator typed a pairing code without the QR. Only for a private IPv4 host, and only for a
 * well-formed chain; the operator's confirmation is still what makes it trusted.
 */
export function issuerPinForConfirmation({ hostname, pems, now = Date.now() }) {
  const host = String(hostname ?? "").toLowerCase();
  if (!isPrivateIpv4(host)) return null;
  const pair = leafAndIssuer(host, pems, now);
  return pair ? spkiPin(pair.issuer) : null;
}

/** Leaf first, then the certificates the server sent with it, as Electron reports them. */
export function electronChainPems(certificate) {
  const pems = [];
  const seen = new Set();
  let current = certificate;
  while (current && typeof current.data === "string" && pems.length < MAX_CHAIN && !seen.has(current.data)) {
    pems.push(current.data);
    seen.add(current.data);
    current = current.issuerCert;
  }
  return pems;
}

function derToPem(raw) {
  return `-----BEGIN CERTIFICATE-----\n${raw.toString("base64").match(/.{1,64}/g).join("\n")}\n-----END CERTIFICATE-----\n`;
}

/** Leaf first, then each issuer the server sent, as node:tls reports a peer chain. */
export function tlsPeerChainPems(certificate) {
  const pems = [];
  const seen = new Set();
  let current = certificate;
  while (current?.raw && pems.length < MAX_CHAIN && !seen.has(current.fingerprint256)) {
    pems.push(derToPem(current.raw));
    seen.add(current.fingerprint256);
    current = current.issuerCertificate;
  }
  return pems;
}

/**
 * After a pinned host failed to load: does that host now present a chain that fails the pin?
 * Chromium reports a pin rejection as a bare ERR_FAILED and caches the verdict, so the register
 * asks the server again with one TLS handshake of its own. "mismatch" lets the screen say the
 * certificate changed instead of "check the internet". The probe sends nothing over the
 * connection and never changes what the register trusts.
 */
export function probePinnedHost({ hostname, port, pin, timeoutMs = 4000, connect = tls.connect, now = () => Date.now() }) {
  return new Promise((resolve) => {
    const host = String(hostname ?? "").toLowerCase();
    if (!isCaPin(pin) || !host) {
      resolve("unreachable");
      return;
    }
    let socket = null;
    let settled = false;
    const finish = (verdict) => {
      if (settled) return;
      settled = true;
      try { socket?.destroy(); } catch {}
      resolve(verdict);
    };
    try {
      socket = connect({ host, port: Number(port) || 443, rejectUnauthorized: false,
        ...(IPV4.test(host) ? {} : { servername: host }) });
    } catch {
      finish("unreachable");
      return;
    }
    socket.setTimeout(timeoutMs, () => finish("unreachable"));
    socket.once("error", () => finish("unreachable"));
    socket.once("secureConnect", () => {
      let pems = [];
      try { pems = tlsPeerChainPems(socket.getPeerCertificate(true)); } catch {}
      finish(verifyPinnedChain({ hostname: host, pems, pin, now: now() }) ? "match" : "mismatch");
    });
  });
}

/**
 * Pins by hostname, consulted by every session's certificate verifier. `observe()` lets one
 * pairing attempt see the chain an unpinned host presented (for the fingerprint confirmation)
 * without changing how that host is verified.
 */
export function createCertificatePinning({ now = () => Date.now() } = {}) {
  const pins = new Map();
  const observers = new Map();
  return {
    set(hostname, pin) {
      if (!isCaPin(pin)) throw new Error("Invalid CA pin");
      pins.set(String(hostname).toLowerCase(), pin);
    },
    get(hostname) {
      return pins.get(String(hostname).toLowerCase()) ?? null;
    },
    delete(hostname) {
      pins.delete(String(hostname).toLowerCase());
    },
    clear() {
      pins.clear();
    },
    observe(hostname, listener) {
      const key = String(hostname).toLowerCase();
      observers.set(key, listener);
      return () => {
        if (observers.get(key) === listener) observers.delete(key);
      };
    },
    verifyProc(request, callback) {
      const hostname = String(request?.hostname ?? "").toLowerCase();
      const pin = pins.get(hostname);
      if (pin) {
        let trusted = false;
        try {
          trusted = verifyPinnedChain({ hostname, pems: electronChainPems(request.certificate), pin, now: now() });
        } catch {
          trusted = false;
        }
        callback(trusted ? 0 : -2);
        return;
      }
      const observer = observers.get(hostname);
      if (observer) {
        try {
          observer({ pems: electronChainPems(request.certificate), errorCode: request.errorCode });
        } catch {
          // Observation never changes the verdict.
        }
      }
      callback(-3);
    },
  };
}
