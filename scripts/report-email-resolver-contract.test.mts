import assert from "node:assert/strict";
import test from "node:test";
import { loadWithStubs } from "./testing/webhookHarness.mts";

test("report email mutation requires report.email before tenant lookup or external send", async () => {
  const calls: string[] = [];
  const resolvers = loadWithStubs("apps/web/graphql/bmsReportEngine.ts", {
    "graphql/error": { GraphQLError: class extends Error {} },
    "@/lib/bms/permissions": { requirePermission: async (_ctx: any, permission: string) => {
      calls.push(`permission:${permission}`);
      if (permission !== "report.email" && permission !== "report.view") throw new Error("wrong permission");
      if (!allowed || (permission === "report.view" && !canView)) throw new Error("FORBIDDEN");
    } },
    "@/lib/bms/tenant": { getTenantId: () => { calls.push("tenant"); return "tenant-a"; } },
    "@/lib/bms/reportEngine": { generateReport: async () => {}, listGeneratedReports: async () => {} },
    "@/lib/bms/reportEmail": { emailGeneratedReport: async (tenantId: string, _ctx: any, input: any) => {
      calls.push(`send:${tenantId}:${input.to}`);
      return { fileId: input.fileId, to: input.to };
    } },
  }).bmsReportEngineResolvers;
  let allowed = false;
  let canView = false;
  const input = { fileId: 8, to: "accountant@example.invalid" };
  await assert.rejects(resolvers.Mutation.bmsEmailReport(null, input, {}), /FORBIDDEN/);
  assert.deepEqual(calls, ["permission:report.email"]);
  allowed = true;
  await assert.rejects(resolvers.Mutation.bmsEmailReport(null, input, {}), /FORBIDDEN/);
  assert.deepEqual(calls.slice(1), ["permission:report.email", "permission:report.view"]);
  canView = true;
  assert.deepEqual(await resolvers.Mutation.bmsEmailReport(null, input, {}), input);
  assert.deepEqual(calls.slice(3), ["permission:report.email", "permission:report.view", "tenant", "send:tenant-a:accountant@example.invalid"]);
});
