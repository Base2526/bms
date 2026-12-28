// =============================================================
// lib/redisSession.ts — Redis-backed admin session registry
// -------------------------------------------------------------
// The JWT itself is still stateless and still carries `exp` — this module
// does NOT replace it. It only adds one thing the JWT alone structurally
// cannot do: **revoke a session before its `exp`** (logout, or a future
// "sign out everywhere"/force-logout-on-password-change action).
//
// Design: every admin JWT gets a random `jti`. On login we write
// `session:admin:<jti> = userId` with the same TTL as the cookie/JWT. On
// logout we delete that key. `isAdminSessionActive()` is the enforcement
// check — called once per request in app/api/graphql/route.ts's
// createContext(), which is the choke point nearly every admin action goes
// through (GraphQL is where BMS business logic lives, per CLAUDE.md).
//
// A missing registry entry or unavailable Redis denies admin access. A valid
// JWT alone cannot prove that the session has not been revoked.
//
// The shared cookie verifier checks this registry before server-rendered
// admin pages or API adapters may trust an admin session.
// =============================================================

import Redis from "ioredis";

const url = process.env.REDIS_URL || "redis://redis:6379";

const client = new Redis(url, {
  lazyConnect: true,
  maxRetriesPerRequest: 1,
  retryStrategy: (times) => Math.min(times * 200, 2000),
});

client.on("error", (err) => {
  console.error("[redisSession] redis error", err?.name || "RedisError");
});

const sessionKey = (jti: string) => `session:admin:${jti}`;

export async function createAdminSession(jti: string, userId: string | number, ttlSeconds: number): Promise<void> {
  try {
    await client.set(sessionKey(jti), String(userId), "EX", ttlSeconds);
  } catch (err: any) {
    console.error("[redisSession] create failed closed", err?.name || "RedisError");
    throw new Error("Admin session store unavailable");
  }
}

/** Tokens without a registry id and Redis outages cannot prove active state. */
export async function isAdminSessionActive(jti: string | undefined | null): Promise<boolean> {
  if (!jti) return false;
  try {
    const exists = await client.exists(sessionKey(jti));
    return exists === 1;
  } catch (err: any) {
    console.error("[redisSession] check failed closed", err?.name || "RedisError");
    return false;
  }
}

/**
 * Realtime tickets fail closed: a long-lived transport must never be created when
 * revocation cannot be checked or when the token predates the session registry.
 */
export async function isAdminSessionActiveForRealtime(
  jti: string | undefined | null,
  expectedUserId: string | number,
): Promise<boolean> {
  if (!jti) return false;
  try {
    return (await client.get(sessionKey(jti))) === String(expectedUserId);
  } catch (err: any) {
    console.error("[redisSession] realtime check failed closed", {
      error: err?.name || "RedisError",
    });
    return false;
  }
}

export async function revokeAdminSession(jti: string | undefined | null): Promise<void> {
  if (!jti) return;
  try {
    await client.del(sessionKey(jti));
  } catch (err: any) {
    console.error("[redisSession] revoke failed closed", err?.name || "RedisError");
    throw new Error("Admin session store unavailable");
  }
}
