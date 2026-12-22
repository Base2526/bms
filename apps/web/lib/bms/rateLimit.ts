// =============================================================
// BMS fixed-window rate limit (webhooks + auth)
// -------------------------------------------------------------
// Counters live in Redis so the limit is enforced across the whole fleet.
// A per-process Map used to be the store, which meant the real limit was
// (configured limit x number of instances) — harmless for one container,
// but it silently weakens login brute-force protection in proportion to how
// far the app is scaled out.
//
// If Redis is unreachable, deny admission. A per-process counter cannot
// enforce a fleet-wide limit and can be bypassed by switching replicas.
// =============================================================

import Redis from "ioredis";

export type RateResult = { ok: boolean; remaining: number; retryAfter: number };

const url = process.env.REDIS_URL || "redis://redis:6379";

const client = new Redis(url, {
  lazyConnect: true,
  maxRetriesPerRequest: 1,
  retryStrategy: (times) => Math.min(times * 200, 2000),
});

client.on("error", (err) => {
  console.error(
    "[rateLimit] redis error; admission denied",
    err?.name || "RedisError"
  );
});

const keyFor = (key: string) => `ratelimit:${key}`;

/**
 * Fixed window in Redis: INCR the counter, and set the TTL only on the call
 * that created it (count === 1) so the window starts at the first hit and is
 * not extended by later ones. PTTL gives the caller an accurate Retry-After.
 */
async function redisRateLimit(
  key: string,
  limit: number,
  windowMs: number
): Promise<RateResult> {
  const redisKey = keyFor(key);
  const [[incrErr, countRaw], [pexpireErr]] = (await client
    .multi()
    .incr(redisKey)
    .pexpire(redisKey, windowMs, "NX")
    .exec()) as [[Error | null, number], [Error | null, unknown]];

  if (incrErr) throw incrErr;
  if (pexpireErr) throw pexpireErr;

  const count = Number(countRaw);

  if (count > limit) {
    const pttl = await client.pttl(redisKey);
    // -1 = key exists with no TTL, -2 = key already gone. Neither should
    // happen given the NX expire above, but never report a negative wait.
    const retryAfter = pttl > 0 ? Math.ceil(pttl / 1000) : Math.ceil(windowMs / 1000);
    return { ok: false, remaining: 0, retryAfter };
  }

  return { ok: true, remaining: limit - count, retryAfter: 0 };
}

/** ตรวจ rate limit; คืน ok=false ถ้าเกินโควตาในหน้าต่างนี้ */
export async function rateLimit(
  key: string,
  limit = 60,
  windowMs = 60_000
): Promise<RateResult> {
  try {
    return await redisRateLimit(key, limit, windowMs);
  } catch (err: any) {
    console.error(
      "[rateLimit] redis check failed; admission denied",
      err?.name || "RedisError"
    );
    return { ok: false, remaining: 0, retryAfter: 1 };
  }
}

/** Public kiosk admission needs one fleet-wide counter; an unavailable Redis denies admission. */
export async function distributedRateLimit(
  key: string, limit: number, windowMs: number
): Promise<RateResult | null> {
  try { return await redisRateLimit(key, limit, windowMs); }
  catch { return null; }
}
