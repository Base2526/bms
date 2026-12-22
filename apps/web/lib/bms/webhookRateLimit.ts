// =============================================================
// Webhook rate limits in two stages.
// -------------------------------------------------------------
// A shop's webhook URL is public, so a per-shop bucket checked BEFORE the signature lets anyone
// spend it with unsigned requests: the platform's real deliveries then get 429 and messages are
// lost. Stage 1 (here) bounds unverified work per shop and caller; it never touches the shop's
// own bucket. Stage 2 is the existing per-shop limit, taken only after the signature verified.
//
// The caller key deliberately includes the shop: LINE/Meta deliver every shop's events from a
// small set of addresses, so an address-only bucket would let one busy shop throttle the rest.
// =============================================================

import { createHash } from "crypto";
import { rateLimit } from "./rateLimit";

export const UNVERIFIED_WEBHOOK_LIMIT_PER_MINUTE = 240;

/** Stable, non-reversible caller identity for bucket keys (never logged as an address). */
export function webhookCallerKey(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = forwarded || headers.get("x-real-ip")?.trim() || "unknown";
  return createHash("sha256").update(ip).digest("hex").slice(0, 24);
}

/** Stage 1: limit work done for a request whose signature has not been checked yet. */
export function limitUnverifiedWebhook(req: { headers: Headers }, scope: string) {
  return rateLimit(
    `${scope}:unverified:${webhookCallerKey(req.headers)}`,
    UNVERIFIED_WEBHOOK_LIMIT_PER_MINUTE,
    60_000,
  );
}
