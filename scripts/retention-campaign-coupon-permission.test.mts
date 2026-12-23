import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";

// Runs the real resolver with stubbed services: which permissions does a draft ask for?
const require = createRequire(new URL("../apps/web/package.json", import.meta.url));
const ts = require("typescript");
const source = readFileSync(new URL("../apps/web/graphql/bmsRetentionCampaigns.ts", import.meta.url), "utf8");
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;

function draft(args: Record<string, unknown>, denied?: string) {
  const asked: string[] = [];
  let created = 0;
  const stubs: Record<string, unknown> = {
    "graphql/error": { GraphQLError: Error },
    "@/lib/auth": { requireAuth: () => ({ author_id: "FAKE-actor" }) },
    "@/lib/bms/permissions": { requirePermission: async (_ctx: unknown, name: string) => { asked.push(name); if (name === denied) throw new Error("FORBIDDEN"); } },
    "@/lib/bms/tenant": { getTenantId: () => "FAKE-tenant" },
    "@/lib/bms/retentionCampaigns": { createRetentionCampaignDraft: async () => { created++; return { status: "CREATED" }; } },
    "@/lib/bms/retentionAudienceFilter": { normalizeRetentionAudienceFilter: (value: unknown) => value },
  };
  const module = { exports: {} as any };
  new Function("require", "module", "exports", js)((name: string) => {
    assert.ok(name in stubs, `unexpected import ${name}`);
    return stubs[name];
  }, module, module.exports);
  const run = module.exports.bmsRetentionCampaignResolvers.Mutation.bmsCreateRetentionCampaignDraft({}, args, {});
  return { run, asked, created: () => created };
}

test("a draft that issues its coupon needs coupon.manage before anything is written", async () => {
  const issuing = draft({ linkedCouponId: "FAKE-coupon", issueLinkedCoupon: true }, "coupon.manage");
  await assert.rejects(issuing.run, /FORBIDDEN/);
  assert.equal(issuing.created(), 0);

  const linkOnly = draft({ linkedCouponId: "FAKE-coupon", issueLinkedCoupon: false }, "coupon.manage");
  await linkOnly.run;
  assert.equal(linkOnly.created(), 1);
  assert.deepEqual(linkOnly.asked, ["retention.manage", "coupon.view"]);
});
