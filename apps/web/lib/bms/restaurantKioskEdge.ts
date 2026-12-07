import { createHash } from "node:crypto";
import { distributedRateLimit, type RateResult } from "./rateLimit";

type Limiter = (key: string, limit: number, windowMs: number) => Promise<RateResult | null>;

/** Public kiosk URL tokens and native device credentials are 32 random bytes, base64url. */
const KIOSK_SECRET_SHAPE = /^(?:bmsk_)?[A-Za-z0-9_-]{43}$/;

/**
 * Neither forwarded headers nor a process-local counter authorize public admission.
 * A value that cannot be a kiosk secret is refused (410) before any counter is charged, so
 * junk tokens cannot drain the platform-wide bucket every shop's kiosk shares.
 */
export async function checkRestaurantKioskRateLimit(
  token: string, action: string, ceiling: number, limiter: Limiter = distributedRateLimit
): Promise<{ status: 200 | 410 | 429 | 503; retryAfter: number }> {
  if (!KIOSK_SECRET_SHAPE.test(token)) return { status: 410, retryAfter: 0 };
  const digest = createHash("sha256").update(token).digest("hex");
  for (const [key, limit] of [
    [`restaurant-kiosk:${action}:fleet`, 1200],
    [`restaurant-kiosk:${action}:token:${digest}`, ceiling],
  ] as const) {
    let result: RateResult | null;
    try { result = await limiter(key, limit, 60_000); }
    catch { result = null; }
    if (!result) return { status: 503, retryAfter: 1 };
    if (!result.ok) return { status: 429, retryAfter: result.retryAfter };
  }
  return { status: 200, retryAfter: 0 };
}
