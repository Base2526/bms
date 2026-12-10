import assert from "node:assert/strict";
import test from "node:test";
import { Readable } from "node:stream";
import { loadWithStubs } from "./testing/webhookHarness.mts";

class FakeResponse {
  status: number;
  body: unknown;
  headers: Headers;
  constructor(body: unknown, options: any = {}) {
    this.body = body;
    this.status = options.status ?? 200;
    this.headers = new Headers(options.headers);
  }
  static json(body: unknown, options: any = {}) { return new FakeResponse(body, options); }
}

function routeHarness(options: { auth?: 401 | 403; owned?: boolean; deleted?: boolean; stored?: boolean } = {}) {
  const calls = { ownership: 0, metadata: 0, storage: 0, stream: 0, security: 0, fileTenant: "" };
  const route = loadWithStubs("apps/web/app/api/bms/reports/download/[id]/route.ts", {
    "next/server": { NextResponse: FakeResponse },
    stream: { Readable },
    "@/lib/bms/reportEngine": { findGeneratedReportByFileId: async () => {
      calls.ownership += 1;
      return options.owned === false ? null : { id: "fake-generated-report" };
    } },
    "@/lib/db": { query: async (sql: string, args: unknown[]) => {
      calls.metadata += 1;
      assert.match(sql, /tenant_id = \$2/);
      calls.fileTenant = String(args[1]);
      return { rows: [{ filename: "fake.csv", original_name: "FAKE tax.csv", mimetype: "text/csv",
        relpath: "fake/report.csv", deleted_at: options.deleted ? new Date() : null }] };
    } },
    "@/lib/storage": {
      statStoredFile: async () => { calls.storage += 1; return options.stored === false ? null : { size: 4 }; },
      openStoredFileStream: async () => { calls.stream += 1; return Readable.from([Buffer.from("FAKE")]); },
    },
    "@/lib/bms/adminRouteAuth": { authorizeAdminRoute: async (permission: string) => {
      assert.equal(permission, "report.view");
      return options.auth ? { ok: false, status: options.auth }
        : { ok: true, tenantId: "fake-tenant", adminId: "fake-actor", ctx: {} };
    } },
    "@/lib/log/routeError": { withRouteErrorLog: (_name: string, handler: unknown) => handler },
    "@/lib/bms/securityEvents": { recordSecurityEvent: async () => { calls.security += 1; } },
  });
  const get = (id = "42") => route.GET({} as any, { params: Promise.resolve({ id }) }) as Promise<FakeResponse>;
  return { get, calls };
}

test("generated report download denies missing auth, bad ids, foreign scope, deleted and missing files", async () => {
  for (const auth of [401, 403] as const) {
    const h = routeHarness({ auth });
    assert.equal((await h.get()).status, auth);
    assert.equal(h.calls.ownership, 0);
  }
  const invalid = routeHarness();
  assert.equal((await invalid.get("bad")).status, 400);
  assert.equal(invalid.calls.ownership, 0);
  const foreign = routeHarness({ owned: false });
  assert.equal((await foreign.get()).status, 404);
  assert.equal(foreign.calls.metadata, 0);
  const deleted = routeHarness({ deleted: true });
  assert.equal((await deleted.get()).status, 404);
  assert.equal(deleted.calls.storage, 0);
  const missing = routeHarness({ stored: false });
  assert.equal((await missing.get()).status, 404);
  assert.equal(missing.calls.stream, 0);
});

test("repeat download reauthorizes each time and streams the private file without caching", async () => {
  const h = routeHarness();
  const first = await h.get();
  const second = await h.get();
  for (const response of [first, second]) {
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.match(response.headers.get("content-disposition") ?? "", /FAKE tax\.csv/);
    assert.equal(response.headers.get("content-type"), "text/csv");
  }
  assert.deepEqual(h.calls, { ownership: 2, metadata: 2, storage: 2, stream: 2, security: 2, fileTenant: "fake-tenant" });
});
