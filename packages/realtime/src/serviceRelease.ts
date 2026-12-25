/**
 * Which build of a background service is running, so the web admin can compare it with its own.
 * A sorted set per service: the member names one process, the score is its last sign of life.
 * No Redis connection here: ws passes its own client, and web imports this file for reading.
 */
export const SERVICE_RELEASE_HEARTBEAT_MS = 10_000;
/** Three missed signs of life. Short, so a killed process does not look like an old version for long. */
export const SERVICE_RELEASE_STALE_MS = 30_000;

export type ServiceRelease = { release: string; startedAt: string };

type ReleaseWriter = {
  zadd(key: string, score: number, member: string): Promise<unknown>;
  zremrangebyscore(key: string, min: string, max: number): Promise<unknown>;
  pexpire(key: string, ms: number): Promise<unknown>;
};
type ReleaseReader = { zrangebyscore(key: string, min: number, max: string): Promise<string[]> };

const keyFor = (service: string) => `service-release:${service}`;

export function serviceReleaseMember(entry: ServiceRelease, processId: string): string {
  return `${entry.release}|${entry.startedAt}|${processId}`;
}

export async function reportServiceRelease(redis: ReleaseWriter, service: string, member: string, now = Date.now()): Promise<void> {
  await redis.zadd(keyFor(service), now, member);
  await redis.zremrangebyscore(keyFor(service), "-inf", now - SERVICE_RELEASE_STALE_MS);
  await redis.pexpire(keyFor(service), SERVICE_RELEASE_STALE_MS * 2);
}

export async function removeServiceRelease(redis: { zrem(key: string, member: string): Promise<unknown> }, service: string, member: string): Promise<void> {
  await redis.zrem(keyFor(service), member);
}

export async function readServiceReleases(redis: ReleaseReader, service: string, now = Date.now()): Promise<ServiceRelease[]> {
  const members = await redis.zrangebyscore(keyFor(service), now - SERVICE_RELEASE_STALE_MS, "+inf");
  return members.flatMap((member) => {
    const [release, startedAt] = member.split("|");
    return release && Number.isFinite(Date.parse(startedAt ?? "")) ? [{ release, startedAt }] : [];
  });
}
