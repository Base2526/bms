import assert from "node:assert/strict";
import test from "node:test";
import { loadWithStubs } from "./testing/webhookHarness.mts";

class FakeResponse {
  constructor(public body: unknown, public status = 200) {}
  static json(body: unknown, options: { status?: number } = {}) {
    return new FakeResponse(body, options.status ?? 200);
  }
}

for (const [routePath, imageDependency, prepareName] of [
  ["apps/web/app/api/bms/store-profile/logo/upload/route.ts", "@/lib/bms/storeLogo", "prepareStoreLogo"],
  ["apps/web/app/api/bms/store-profile/customer-display-background/upload/route.ts", "@/lib/bms/storeLogo", "prepareCustomerDisplayBackground"],
] as const) {
  test(`${routePath} hides storage errors and denies unauthorized uploads`, async () => {
    const file = new File([Buffer.from("FAKE")], "FAKE.png", { type: "image/png" });
    let deniedStatus: 401 | 403 | null = null;
    let storageCalls = 0;
    const reported: unknown[] = [];
    const route = loadWithStubs(routePath, {
      "next/server": { NextResponse: FakeResponse },
      "@/lib/bms/adminRouteAuth": {
        authorizeTenantSettingsAdminRoute: async () => deniedStatus
          ? { ok: false, status: deniedStatus }
          : { ok: true, tenantId: "tenant-a" },
      },
      "@/lib/log/routeError": { withRouteErrorLog: (_name: string, handler: unknown) => handler,
        reportRouteFailure: (_name: string, error: Error) => { reported.push(error.message); } },
      "@/lib/storage": {
        persistWebFile: async (_file: File, _name: unknown, _visibility: unknown, tenantId: string) => {
          storageCalls++;
          assert.equal(tenantId, "tenant-a");
          throw new Error("FAKE secret database connection string");
        },
        buildFileUrlById: () => "/api/files/1",
      },
      [imageDependency]: { [prepareName]: async () => Buffer.from("FAKE normalized image") },
      "@/lib/bms/webhookBody": { readBoundedFormData: async () => ({ ok: true, form: new Map([["file", file]]) }) },
    });
    const failed = await route.POST({});
    assert.equal(failed.status, 500);
    // No `error` text: the settings page shows its own Thai or English message instead.
    assert.deepEqual(failed.body, { status: "UPLOAD_FAILED" });
    assert.deepEqual(reported, ["FAKE secret database connection string"], "the reason goes to the log only");
    assert.equal(storageCalls, 1);

    for (const status of [401, 403] as const) {
      deniedStatus = status;
      const denied = await route.POST({});
      assert.equal(denied.status, status);
      assert.deepEqual(denied.body, { error: status === 401 ? "unauthorized" : "forbidden" });
      assert.equal(storageCalls, 1);
    }
  });
}
