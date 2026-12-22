import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { getMessage } from "../apps/web/i18n/index.ts";

// A cron route nobody calls looks finished: it is guarded, tested and listed, and its work
// silently never happens. Every cron-guarded route is therefore scheduled or exempt with a
// reason, and /admin/operations-schedule must describe the same set.
const root = path.resolve(import.meta.dirname, "..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8").replace(/\r\n/g, "\n");
const apiRoot = path.join(root, "apps/web/app/api");

const EXEMPT: Record<string, string> = {
  "/api/bms/jobs/etax":
    "No verified signing/submission provider exists; scheduling waits for provider certification.",
  "/api/bms/realtime/dispatch":
    "The in-process outbox pump (instrumentation.node.ts) owns dispatch; this route is manual recovery.",
  "/api/bms/jobs/report-run":
    "Callback used by jobs that run outside the app to record their outcome; it performs no work itself.",
  "/api/admin/queue/db":
    "Read-only admin queue inspection that reuses the fail-closed guard with ADMIN_TOKEN.",
};

const routeFiles = (readdirSync(apiRoot, { recursive: true }) as string[])
  .map((file) => file.replaceAll("\\", "/"))
  .filter((file) => file.endsWith("/route.ts"));
const guarded = new Map(
  routeFiles
    .map((file) => [`/api/${file.slice(0, -"/route.ts".length)}`, read(`apps/web/app/api/${file}`)] as const)
    .filter(([, source]) => /\bauthorizeCronRequest\(/.test(source))
);

type Job = { name: string; group: string; path: string };
const jobs: Job[] = JSON.parse(read("apps/web/scheduler/jobs.json"));
const pathOf = (job: Job) => job.path.split("?")[0];
const scheduled = new Set(jobs.map(pathOf));

const registry = read("apps/web/lib/bms/operationsSchedule.ts");
const definitions = registry
  .slice(registry.indexOf("const DEFINITIONS"), registry.indexOf("\n];"))
  .split(/\n  \{\n/)
  .slice(1)
  .map((block) => {
    const field = (name: string) => block.match(new RegExp(`\\b${name}:\\s*"([^"]*)"`))?.[1] ?? "";
    return {
      key: field("key"),
      kind: field("kind"),
      sourcePath: field("sourcePath"),
      status: field("status"),
      route: field("triggerHint").replace(/^POST\s+/, "").split("?")[0],
    };
  });
const byRoute = new Map(definitions.filter((row) => row.route).map((row) => [row.route, row]));

test("every cron-guarded route is scheduled or exempt with a reason", () => {
  assert.ok(guarded.size >= 25, `route scan found only ${guarded.size} guarded routes`);
  const orphaned = [...guarded.keys()].filter((route) => !scheduled.has(route) && !(route in EXEMPT));
  assert.deepEqual(orphaned, [], "schedule these routes in jobs.json and bms-cron.yml, or exempt them");
});

test("exemptions stay real, reasoned and unscheduled", () => {
  for (const [route, reason] of Object.entries(EXEMPT)) {
    assert.ok(guarded.has(route), `${route} no longer exists or lost its cron guard`);
    assert.ok(!scheduled.has(route), `${route} is scheduled; remove the exemption`);
    assert.ok(reason.length >= 40, `${route} needs a real reason`);
  }
});

test("the operations page lists every scheduled job and says it is scheduled", () => {
  assert.ok(definitions.length >= 25, `registry parse found only ${definitions.length} rows`);
  assert.equal(new Set(definitions.map((row) => row.key)).size, definitions.length);
  for (const job of jobs) {
    const row = byRoute.get(pathOf(job));
    assert.ok(row, `${job.name} is missing from operationsSchedule.ts`);
    assert.equal(row.status, "Scheduled", `${row.key} is scheduled in jobs.json`);
  }
});

test("the operations page explains every job in Thai and English", () => {
  const thai = /[\u0E00-\u0E7F]/;
  const needed = new Set(["when_frequent", "when_hourly", "when_daily", "evidence_scheduler", "trigger_workflow"]);
  for (const row of definitions) {
    const id = row.key.replaceAll("-", "_");
    needed.add(`purpose_${id}`);
    if (!scheduled.has(row.route)) { needed.add(`when_${id}`); needed.add(`evidence_${id}`); }
  }
  for (const key of needed) {
    const [th, en] = (["th", "en"] as const).map((lang) => getMessage(lang, `admin_operations_schedule.${key}`));
    assert.match(th, thai, `${key} has no Thai text`);
    assert.ok(en.length > 5 && !en.includes("admin_operations_schedule") && !thai.test(en), `${key} has no English text`);
  }
  // A sentence written into the registry would show English to a Thai user again.
  assert.doesNotMatch(registry.slice(registry.indexOf("const DEFINITIONS")), /\b(?:purpose|when|evidence)\w*:\s*"/);
});

test("the log-triage text matches its workflow", () => {
  const workflow = read(".github/workflows/daily-log-triage.yml");
  assert.match(workflow, /cron: "0 22 \* \* \*"/);
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /LOG_WINDOW_HOURS: "24"/);
  assert.match(workflow, /LOG_MAX_GROUPS: "30"/);
});

test("the operations page never claims a schedule that does not exist", () => {
  for (const row of definitions.filter((item) => item.kind === "Cron Endpoint")) {
    assert.ok(guarded.has(row.route), `${row.key} points at a route without a cron guard: ${row.route}`);
    assert.equal(row.status === "Scheduled", scheduled.has(row.route), row.key);
  }
});

test("run history is recorded under the key the operations page looks up", () => {
  for (const row of definitions.filter((item) => item.kind === "Cron Endpoint")) {
    const source = guarded.get(row.route)!;
    const recorded = [...source.matchAll(/recordJobRun\(\s*"([^"]+)"/g)].map((match) => match[1]);
    assert.deepEqual(recorded, [row.key], `${row.route} must record its runs as ${row.key}`);
  }
});

test("retention and expiry jobs stay harmless when repeated or switched off", () => {
  const pharmacy = guarded.get("/api/bms/pharmacy/assessments/expire-stale")!;
  assert.ok(pharmacy.indexOf("!isPharmacyIntakeEnabled()") < pharmacy.indexOf('recordJobRun("'));
  const support = read("apps/web/lib/bms/supportDiagnostics.ts");
  const purge = support.slice(support.indexOf("export async function purgeExpiredSupportBundles"));
  assert.match(purge.slice(0, 1600), /FOR UPDATE SKIP LOCKED/);
  assert.match(purge.slice(0, 1600), /expires_at <= now\(\)/);
});
