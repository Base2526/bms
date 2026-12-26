// The admin shows which commit runs. It must be the real one, only for platform admins, and never claim more than it knows.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { readServiceReleases, removeServiceRelease, reportServiceRelease, serviceReleaseMember, SERVICE_RELEASE_STALE_MS } from "../packages/realtime/src/serviceRelease.ts";
import { loadWithStubs } from "./testing/webhookHarness.mts";

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const code = (file: string) => read(file).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const WEB = "aaaaaaaaaaaa", OTHER = "bbbbbbbbbbbb", STARTED = "2026-12-24T16:29:00.000Z";

/** The few sorted-set commands the module uses. */
function fakeRedis() {
  const sets = new Map<string, Map<string, number>>();
  const set = (key: string) => sets.get(key) ?? sets.set(key, new Map()).get(key)!;
  return {
    zadd: async (key: string, score: number, member: string) => { set(key).set(member, score); },
    zrem: async (key: string, member: string) => { set(key).delete(member); },
    zremrangebyscore: async (key: string, _min: string, max: number) => { for (const [member, score] of set(key)) if (score <= max) set(key).delete(member); },
    pexpire: async () => 1,
    zrangebyscore: async (key: string, min: number) => [...set(key)].filter(([, score]) => score >= min).sort((a, b) => a[1] - b[1]).map(([member]) => member),
  };
}

function loadVersions(release: string, redis: unknown) {
  return loadWithStubs("apps/web/lib/bms/serverVersions.ts", {
    "@/lib/cache": { sharedRedisClient: redis },
    "@/lib/log/serverRelease": { serverRelease: () => release },
    "../../../../packages/realtime/src/serviceRelease": { readServiceReleases },
  }) as typeof import("../apps/web/lib/bms/serverVersions.ts");
}

test("a ws process is listed while it is alive, and not after it stops or goes silent", async () => {
  const redis = fakeRedis(), now = Date.now();
  const one = serviceReleaseMember({ release: WEB, startedAt: STARTED }, "p1"), two = serviceReleaseMember({ release: OTHER, startedAt: STARTED }, "p2");
  await reportServiceRelease(redis, "ws", one, now);
  await reportServiceRelease(redis, "ws", one, now + 1000);
  await reportServiceRelease(redis, "ws", two, now + 1000);
  assert.deepEqual((await readServiceReleases(redis, "ws", now + 1000)).map((row) => row.release), [WEB, OTHER], "one row per process");
  await removeServiceRelease(redis, "ws", two);
  assert.deepEqual(await readServiceReleases(redis, "ws", now + 1000), [{ release: WEB, startedAt: STARTED }]);
  assert.deepEqual(await readServiceReleases(redis, "ws", now + 1001 + SERVICE_RELEASE_STALE_MS), []);
});

test("the card says match only when every process names the same commit", async () => {
  const state = async (web: string, ws: string[]) => {
    const redis = fakeRedis();
    for (const [index, release] of ws.entries()) await reportServiceRelease(redis, "ws", serviceReleaseMember({ release, startedAt: STARTED }, String(index)));
    return (await loadVersions(web, redis).getServerVersions()).state;
  };
  assert.equal(await state(WEB, [WEB]), "MATCH");
  assert.equal(await state(WEB, [WEB, WEB]), "MATCH");
  assert.equal(await state(WEB, [WEB, OTHER]), "MISMATCH", "an old process still running beside the new one");
  assert.equal(await state(WEB, []), "WS_SILENT");
  assert.equal(await state("unknown", [WEB]), "UNKNOWN");
  assert.equal(await state(WEB, ["unknown"]), "UNKNOWN");
  assert.equal(await state("unknown", ["unknown"]), "UNKNOWN", "two builds without a commit are not proven equal");
});

test("without Redis the card still names the web commit, and a dev build offers no comparison", async () => {
  const broken = { zrangebyscore: async () => { throw new Error("redis is down"); } };
  const result = await loadVersions(WEB, broken).getServerVersions();
  assert.equal(result.web.release, WEB);
  assert.deepEqual([result.ws, result.state], [{ ok: false, error: "redis is down" }, "UNKNOWN"]);
  assert.equal(result.compareUrl, `https://github.com/Base2526/bms/compare/${WEB}...develop`);
  assert.ok(Date.parse(result.web.startedAt) <= Date.now());
  const dev = loadVersions("unknown", fakeRedis());
  assert.equal((await dev.getServerVersions()).compareUrl, null);
  assert.equal(dev.knownServerRelease(), null);
});

test("only a platform admin can read the commit", () => {
  assert.match(code("apps/web/graphql/bmsSaas.ts"), /async bmsServerRelease\([^)]*\) \{\n\s+await requirePlatformAdmin\(ctx\);\n\s+return knownServerRelease\(\);/);
  const sidebar = code("apps/web/components/AdminSidebar.tsx");
  assert.match(sidebar, /const Q_PLATFORM_STATUS = gql`query \{ bmsAiProviderHealthCount bmsServerRelease \}`/);
  assert.match(sidebar, /useQuery\(Q_PLATFORM_STATUS, \{\n\s+skip: !isPlatformAdmin/);
  assert.match(sidebar, /\.\.\.\(isPlatformAdmin \? \[\{\s*key: 'about'/);
  assert.match(sidebar, /const aboutDialog = isPlatformAdmin && \(\s*<Modal/);
  assert.match(sidebar, /const buildId = serverRelease\?\.slice\(0, 9\)/);
  assert.match(sidebar, /copyTextToClipboard\(buildId\)/);
  // Props of a layout reach every signed-in user's page source.
  for (const file of ["apps/web/app/(admin)/admin/layout.tsx", "apps/web/app/layout.tsx"]) assert.doesNotMatch(code(file), /serverRelease|serverVersions|BMS_SOURCE_COMMIT/i, file);
});

test("ws reports on start and at intervals, leaves on shutdown, and never fails because of it", () => {
  const ws = code("apps/ws/src/ws.ts");
  assert.match(ws, /const reportRelease = \(\) => \{ void reportRealtimeServiceRelease\("ws", RELEASE_MEMBER\)\.catch\(\(\) => undefined\); \};/);
  assert.match(ws, /setInterval\(reportRelease, SERVICE_RELEASE_HEARTBEAT_MS\)/);
  assert.match(ws, /httpServer\.listen\([\s\S]*?reportRelease\(\);/);
  // npm does not pass the stop signal on, and an old process would then look like a version mismatch.
  assert.match(read("apps/ws/Dockerfile"), /^CMD \["node", "--import", "tsx", "src\/ws\.ts"\]$/m);
  const shutdown = ws.slice(ws.indexOf("async function shutdown"));
  assert.ok(shutdown.indexOf("clearInterval(releaseTimer)") > 0 && shutdown.indexOf("clearInterval(releaseTimer)") < shutdown.indexOf("removeRealtimeServiceRelease"));
  assert.ok(shutdown.indexOf("removeRealtimeServiceRelease") < shutdown.indexOf("closeRealtimeRedis()"));
});
