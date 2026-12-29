// The admin shows which commit runs. It must be the real one, only for platform admins, and never claim more than it knows.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { readServiceReleases, removeServiceRelease, reportServiceRelease, serviceReleaseMember, SERVICE_RELEASE_STALE_MS } from "../packages/realtime/src/serviceRelease.ts";
import { describeBrowser, pageVersion, timeZoneName } from "../apps/web/lib/aboutBms.ts";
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

function loadVersions(release: string, redis: unknown, about: { builtAt?: string; local?: boolean; query?: () => Promise<unknown> } = {}) {
  return loadWithStubs("apps/web/lib/bms/serverVersions.ts", {
    "@/lib/cache": { sharedRedisClient: redis },
    "@/lib/log/serverRelease": { serverRelease: () => release },
    "@/lib/buildInfo": { getBuildTime: () => about.builtAt ?? "unknown" },
    "@/lib/db": { query: about.query ?? (async () => ({ rows: [] })) },
    "./deploymentMode": { isRetailLocalDeployment: () => about.local === true },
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
  assert.match(code("apps/web/graphql/bmsSaas.ts"), /async bmsServerAbout\([^)]*\) \{\n\s+await requirePlatformAdmin\(ctx\);\n\s+return getServerAbout\(\);/);
  assert.match(sidebar, /useQuery\(Q_PLATFORM_STATUS, \{\n\s+skip: !isPlatformAdmin/);
  assert.match(sidebar, /\.\.\.\(isPlatformAdmin \? \[\{\s*key: 'about'/);
  assert.match(sidebar, /const aboutDialog = isPlatformAdmin && <AboutBmsDialog open=\{aboutOpen\}/);
  const dialog = code("apps/web/components/AboutBmsDialog.tsx");
  assert.match(dialog, /bmsServerRelease\?\.slice\(0, 9\)/);
  assert.match(dialog, /skip: !open, fetchPolicy: 'network-only'/, "asked again every time it opens, and never before");
  assert.doesNotMatch(dialog, /email|phone|author_id|admin\.id|tenant|location\.(href|host|origin)/i, "the copied text names no person, shop or address");
  // Props of a layout reach every signed-in user's page source.
  for (const file of ["apps/web/app/(admin)/admin/layout.tsx", "apps/web/app/layout.tsx"]) assert.doesNotMatch(code(file), /serverRelease|serverVersions|BMS_SOURCE_COMMIT/i, file);
});

test("the About dialog reports the build time, the kind of system and whether the database answers", async () => {
  const ok = await loadVersions(WEB, fakeRedis(), { builtAt: STARTED }).getServerAbout();
  assert.deepEqual(ok, { builtAt: STARTED, deployment: "CLOUD", databaseOk: true });
  const down = await loadVersions(WEB, fakeRedis(), { local: true, query: async () => { throw new Error("password authentication failed for user app"); } }).getServerAbout();
  assert.deepEqual(down, { builtAt: null, deployment: "RETAIL_LOCAL", databaseOk: false }, "a failure is a state, without its reason");
});

test("a tab from an older build is told apart, and a missing time is never called current", () => {
  assert.equal(pageVersion(STARTED, STARTED), "CURRENT");
  assert.equal(pageVersion("2026-12-20T00:00:00.000Z", STARTED), "OLD");
  assert.equal(pageVersion(STARTED, "2026-12-20T00:00:00.000Z"), "OLD", "after a rollback the open tab is the newer one, and still not what runs");
  for (const [page, server] of [[undefined, STARTED], [STARTED, null], ["unknown", "unknown"]]) assert.equal(pageVersion(page, server), "UNKNOWN");
  // Build workers read the config separately; without a shared value every page would look old.
  assert.match(read("apps/web/next.config.js"), /NEXT_PUBLIC_BUILD_TIME: \(process\.env\.NEXT_PUBLIC_BUILD_TIME \|\|= new Date\(\)\.toISOString\(\)\)/);
});

test("the browser is named from what it says, and not guessed", () => {
  const chrome = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";
  const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15";
  assert.deepEqual(describeBrowser(chrome), { browser: "Chrome 143", os: "Windows" });
  assert.deepEqual(describeBrowser(`${chrome} Edg/143.0.0.0`), { browser: "Edge 143", os: "Windows" });
  assert.deepEqual(describeBrowser(mac), { browser: "Safari 26", os: "macOS" });
  assert.deepEqual(describeBrowser(mac, 5), { browser: "Safari 26", os: "iPadOS" });
  assert.deepEqual(describeBrowser("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/143.0.0.0 Mobile/15E148 Safari/604.1"), { browser: "Chrome 143", os: "iOS" });
  assert.deepEqual(describeBrowser("Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36"), { browser: "Samsung Internet 28", os: "Android" });
  assert.deepEqual(describeBrowser("something else"), { browser: null, os: null });
  assert.deepEqual([-420, 0, 210, -345].map(timeZoneName), ["GMT+7", "GMT+0", "GMT-3:30", "GMT+5:45"]);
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
