// =============================================================
// Browser register: pair with a one-time code instead of the reusable device token (M6)
// -------------------------------------------------------------
// A browser page can only trust the origin it was loaded from, so it redeems a code against
// that origin and nowhere else. A v2 QR naming another server is refused with that server's
// address. A shop-CA pin in the QR cannot be enforced by a web page, but the code is redeemed on
// the page's own origin: whoever could answer that request already serves this page.
// The token goes straight into the browser's device storage and is never put in a URL.
// =============================================================

import { isPairingCode, parsePairingCodeQr } from "@pos-core/pairingQr";

export type BrowserPairingCodeInput =
  | { kind: "code"; code: string }
  | { kind: "other-server"; serverUrl: string };

/** null = not a pairing code: the caller keeps treating the text as a legacy token or link. */
export function browserPairingCodeFrom(raw: string, pageOrigin: string): BrowserPairingCodeInput | null {
  const value = raw.trim();
  if (isPairingCode(value)) return { kind: "code", code: value };
  const qr = parsePairingCodeQr(value);
  if (!qr) return null;
  return qr.serverUrl === pageOrigin
    ? { kind: "code", code: qr.code }
    : { kind: "other-server", serverUrl: qr.serverUrl };
}

export type BrowserPairingRedeemResult =
  | { ok: true; token: string }
  | { ok: false; reason: "INVALID" | "RATE_LIMITED" | "UNAVAILABLE" };

const DEVICE_TOKEN = /^pos_[A-Za-z0-9_-]{20,200}$/;

export async function redeemBrowserPairingCode(
  code: string,
  fetchImpl: typeof fetch = fetch,
): Promise<BrowserPairingRedeemResult> {
  if (!isPairingCode(code)) return { ok: false, reason: "INVALID" };
  let response: Response;
  try {
    response = await fetchImpl("/api/bms/pos-pairing/redeem", {
      method: "POST",
      cache: "no-store",
      credentials: "omit",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    return { ok: false, reason: "UNAVAILABLE" };
  }
  if (response.status === 400) return { ok: false, reason: "INVALID" };
  if (response.status === 429) return { ok: false, reason: "RATE_LIMITED" };
  if (!response.ok) return { ok: false, reason: "UNAVAILABLE" };
  const body = (await response.json().catch(() => null)) as { token?: unknown } | null;
  const token = typeof body?.token === "string" ? body.token : "";
  return DEVICE_TOKEN.test(token) ? { ok: true, token } : { ok: false, reason: "UNAVAILABLE" };
}
