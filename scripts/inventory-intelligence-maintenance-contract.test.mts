import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(new URL("../apps/web/package.json", import.meta.url));
const ts = require("typescript");
const source = readFileSync(new URL("../apps/web/app/api/bms/inventory-intelligence/maintain/route.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
const NEXT = "22222222-2222-4222-8222-222222222222";
function route(options: { failed?: number; denied?: boolean } = {}) {
  const states: string[] = [], calls: any[] = [];
  const deps: Record<string, any> = {
    "next/server": { NextResponse: { json: (body: any, init?: any) => ({ body, status: init?.status ?? 200 }) } },
    "@/lib/bms/cronRouteAuth": { authorizeCronRequest: () => options.denied ? { ok: false, response: { status: 401 } } : { ok: true } },
    "@/lib/bms/inventoryIntelligence": { runInventoryForecastMaintenancePage: async (...args: any[]) => {
      calls.push(args); return { processed: 2, failed: options.failed ?? 0, nextTenant: NEXT };
    } },
    "@/lib/bms/jobRuns": { recordJobRun: async (_name: string, _trigger: string, work: () => Promise<any>, problemWith?: (result: any) => string | null) => {
      try { const result = await work(); states.push(problemWith?.(result) ? "error" : "success"); return result; }
      catch (e) { states.push("error"); throw e; }
    } },
    "@/lib/log/routeError": { withRouteErrorLog: (_name: string, handler: any) => handler },
  };
  const module = { exports: {} as any };
  new Function("require", "module", "exports", compiled)((name: string) => { assert.ok(name in deps); return deps[name]; }, module, module.exports);
  return { states, calls, run: (query = "") => module.exports.POST({ nextUrl: new URL(`http://localhost/api/bms/inventory-intelligence/maintain${query}`) }) };
}

test("maintenance rejects unauthorized requests before starting work", async () => {
  const h = route({ denied: true });
  assert.equal((await h.run()).status, 401);
  assert.deepEqual(h.calls, []);
});
test("maintenance rejects a malformed pagination cursor", async () => {
  const h = route();
  assert.equal((await h.run("?afterTenant=invalid")).status, 400);
  assert.deepEqual(h.calls, []);
});
test("one failed shop is recorded and reported, and the cursor still reaches the next page", async () => {
  const h = route({ failed: 1 });
  const response = await h.run();
  assert.equal(response.status, 200);
  assert.equal(response.body.failed, 1);
  assert.equal(response.body.nextTenant, NEXT);
  assert.deepEqual(h.states, ["error"], "the job history must not call this run a success");
});
test("the workflow walks every page before it fails for the shops that failed", async () => {
  const workflow = readFileSync(new URL("../.github/workflows/bms-cron.yml", import.meta.url), "utf8");
  const script = workflow.split(/\r?\n/).find((line) => line.includes("/api/bms/inventory-intelligence/maintain\","))!
    .match(/-e '(.*)'\s*$/)![1];
  const walk = async (pages: any[]) => {
    const urls: string[] = [];
    let exit: number | null = null;
    const run = new Function("fetch", "process", "URL", "AbortSignal", `return (async()=>{${script}})()`);
    const stop = new Error("exit");
    const error = await run(async (url: URL) => { const page = pages[urls.length]; urls.push(url.search);
      return { ok: true, status: 200, json: async () => page }; },
    { env: { BASE_URL: "http://localhost", BMS_CRON_SECRET: "FAKE" }, exit: (code: number) => { exit = code; throw stop; } },
    URL, AbortSignal).then(() => null, (e: Error) => e === stop ? null : e);
    return { urls, exit, error };
  };
  const failed = await walk([{ failed: 1, nextTenant: NEXT }, { failed: 0, nextTenant: null }]);
  assert.deepEqual(failed.urls, ["", `?afterTenant=${NEXT}`]);
  assert.match(failed.error!.message, /1 shop/);
  const clean = await walk([{ failed: 0, nextTenant: NEXT }, { failed: 0, nextTenant: null }]);
  assert.equal(clean.exit, 0);
  assert.equal(clean.error, null);
});
test("successful maintenance preserves the page cursor and bounded tenant batch", async () => {
  const h = route();
  const cursor = "11111111-1111-4111-8111-111111111111";
  const response = await h.run(`?afterTenant=${cursor}`);
  assert.equal(response.status, 200);
  assert.equal(response.body.ok, true);
  assert.deepEqual(h.states, ["success"]);
  assert.deepEqual(h.calls, [[cursor,25]]);
});
