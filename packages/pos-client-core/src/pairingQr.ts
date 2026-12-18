/** Shared Admin/native QR contract. No URL polyfill or native dependency required. */
export interface QrPairingTarget {
  serverUrl: string;
  token: string;
}

const TOKEN = /^pos_[A-Za-z0-9_-]{16,128}$/;

/** Only a complete HTTPS origin reachable from another device can be advertised. */
export function pairingQrOrigin(value: string): string | null {
  if (value !== value.trim()) return null;
  const match = /^https:\/\/([^/?#@\s]+)\/?$/i.exec(value);
  if (!match) return null;
  const authority = match[1].toLowerCase();
  const [host, port, extra] = authority.split(":");
  if (host.length > 253) return null;
  if (
    extra !== undefined ||
    (port !== undefined && (!/^\d+$/.test(port) || +port < 1 || +port > 65535))
  )
    return null;
  if (host === "localhost" || host.endsWith(".localhost")) return null;
  if (/^\d+(?:\.\d+){3}$/.test(host)) {
    const octets = host.split(".");
    if (
      octets.some((part) => !/^(0|[1-9]\d{0,2})$/.test(part) || +part > 255) ||
      +octets[0] === 127 ||
      +octets[0] === 0 ||
      +octets[0] >= 224
    )
      return null;
  } else if (
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host)
  ) {
    return null;
  }
  return `https://${host}${port && +port !== 443 ? `:${+port}` : ""}`;
}

export function buildPairingQr(target: QrPairingTarget): string | null {
  const origin = pairingQrOrigin(target.serverUrl);
  if (
    !origin ||
    target.token !== target.token.trim() ||
    !TOKEN.test(target.token)
  )
    return null;
  const value = `bmspos://pair?t=${encodeURIComponent(
    target.token
  )}&h=${encodeURIComponent(origin)}`;
  return value.length <= 2048 ? value : null;
}

export function parsePairingQr(raw: string): QrPairingTarget | null {
  const value = raw.trim();
  if (
    raw.length > 2048 ||
    !value.startsWith("bmspos://pair?") ||
    /[#\s]/.test(value)
  )
    return null;
  const fields: Record<string, string> = Object.create(null);
  try {
    for (const part of value.slice("bmspos://pair?".length).split("&")) {
      const pieces = part.split("=");
      if (pieces.length !== 2) return null;
      const key = decodeURIComponent(pieces[0]);
      if ((key !== "t" && key !== "h") || fields[key] !== undefined)
        return null;
      fields[key] = decodeURIComponent(pieces[1]);
    }
  } catch {
    return null;
  }
  if (
    !fields.t ||
    fields.t !== fields.t.trim() ||
    !TOKEN.test(fields.t) ||
    !fields.h
  )
    return null;
  const origin = pairingQrOrigin(fields.h);
  return origin ? { serverUrl: origin, token: fields.t } : null;
}

// ---- v2: one-time pairing code (+ optional shop CA pin) -----------------------------------
//
// `bmspos://pair?v=2&c=<pcd_ code>&h=<https origin>[&fp=sha256/<base64 SPKI digest>]`
// The code is single use and expires within minutes; the app redeems it over TLS for the
// device token (POST /api/bms/pos-pairing/redeem). `fp` pins the shop's own CA for a Local
// POS Server on the LAN: a client must refuse that origin unless its certificate chain is
// issued by a CA with exactly this public key. A Cloud QR has no `fp` and uses system trust.

export interface QrPairingCodeTarget {
  serverUrl: string;
  code: string;
  /** `sha256/<base64>` of the CA's SubjectPublicKeyInfo, or null for system trust. */
  caPin: string | null;
}

const PAIRING_CODE = /^pcd_[A-Za-z0-9_-]{32}$/;
const CA_PIN = /^sha256\/[A-Za-z0-9+/]{43}=$/;

export function isPairingCode(value: string): boolean {
  return PAIRING_CODE.test(value);
}

export function isPairingCaPin(value: string): boolean {
  return CA_PIN.test(value);
}

/**
 * What an operator compares between the admin screen and a register: 12 characters of the pin,
 * in groups of 4 (72 bits). Desktop's cert-pin.mjs `pinFingerprint` must produce the same text.
 */
export function pairingPinFingerprint(pin: string): string {
  return CA_PIN.test(pin) ? (pin.slice(7, 19).match(/.{4}/g) ?? []).join(" ") : "";
}

export function buildPairingCodeQr(target: QrPairingCodeTarget): string | null {
  const origin = pairingQrOrigin(target.serverUrl);
  if (!origin || !PAIRING_CODE.test(target.code)) return null;
  if (target.caPin !== null && !CA_PIN.test(target.caPin)) return null;
  const value = `bmspos://pair?v=2&c=${encodeURIComponent(target.code)}&h=${encodeURIComponent(origin)}${
    target.caPin ? `&fp=${encodeURIComponent(target.caPin)}` : ""}`;
  return value.length <= 2048 ? value : null;
}

export function parsePairingCodeQr(raw: string): QrPairingCodeTarget | null {
  const value = raw.trim();
  if (raw.length > 2048 || !value.startsWith("bmspos://pair?") || /[#\s]/.test(value)) return null;
  const fields: Record<string, string> = Object.create(null);
  try {
    for (const part of value.slice("bmspos://pair?".length).split("&")) {
      const pieces = part.split("=");
      if (pieces.length !== 2) return null;
      const key = decodeURIComponent(pieces[0]);
      if (!["v", "c", "h", "fp"].includes(key) || fields[key] !== undefined) return null;
      fields[key] = decodeURIComponent(pieces[1]);
    }
  } catch {
    return null;
  }
  if (fields.v !== "2" || !fields.c || !PAIRING_CODE.test(fields.c) || !fields.h) return null;
  if (fields.fp !== undefined && !CA_PIN.test(fields.fp)) return null;
  const origin = pairingQrOrigin(fields.h);
  return origin ? { serverUrl: origin, code: fields.c, caPin: fields.fp ?? null } : null;
}
