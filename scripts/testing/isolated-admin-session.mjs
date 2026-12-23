// Admin sessions for browser smokes that run against their own disposable server.
// The server only accepts a token whose id is registered in Redis, so signing one is not enough.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../../apps/web/package.json', import.meta.url));
const jwt = require('jsonwebtoken');
const Redis = require('ioredis');

const TTL_SECONDS = 600;

/** Sign a ten-minute admin token and register it in the disposable loopback Redis of this run. */
export async function isolatedAdminToken(secret, claims) {
  const url = new URL(process.env.REDIS_URL || 'redis://missing.invalid');
  assert.ok(['localhost', '127.0.0.1'].includes(url.hostname) && Number(url.port) > 1024 && url.port !== '6379',
    'Set REDIS_URL to a disposable Redis on its own loopback port');
  const jti = randomUUID();
  const redis = new Redis(url.href, { maxRetriesPerRequest: 1 });
  try {
    await redis.set(`session:admin:${jti}`, String(claims.id), 'EX', TTL_SECONDS);
  } finally {
    redis.disconnect();
  }
  return jwt.sign({ ...claims, jti }, secret, { expiresIn: TTL_SECONDS });
}
