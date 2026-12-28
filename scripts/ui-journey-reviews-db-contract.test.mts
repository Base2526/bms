// UI journey reviews (10.169) on a real schema: publish, read and revoke through the platform-admin service.
// Run: cd apps/web && npm run test:db:suite -- ui-journey
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";
import { query } from "../apps/web/lib/db.ts";
import { getPublishedUiJourneyAsset, getPublishedUiJourneyReview, listPublishedUiJourneyReviews, publishUiJourneyReview, revokeUiJourneyReview } from "../apps/web/lib/bms/uiJourneyReviews.ts";
import { assertCostingTestDatabase, withAuditFailure, withCostingFixture } from "./testing/restaurantCostingFixture.mts";

const bytes = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"), sha256 = createHash("sha256").update(bytes).digest("hex");
const bundle = (flowId: string) => ({
  confirm: true, inspectedPixels: true,
  assets: [{ path: "shots/one.png", mime: "image/png", sha256, base64: bytes.toString("base64") }],
  manifest: { schemaVersion: 1, flowId, title: "FAKE flow", revision: "abc1234", environment: "test", capturedAt: new Date().toISOString(), actor: "FAKE", fixture: true,
    tenantScope: "synthetic", privacyClassification: "synthetic", reviewer: "FAKE", captureContext: { platform: "web", device: "desktop", locales: ["th"], viewports: ["1280x800"], themes: ["light"] },
    surfaces: ["pos"], edges: [], nodes: [{ id: "one", kind: "screen", status: "observed", title: "One", evidence: [], image: { path: "shots/one.png", sha256, captureMethod: "playwright", fixture: true } }] },
});

test("publish stores review, picture and audit together; revoke hides both", () => withCostingFixture(async f => {
  await assertCostingTestDatabase();
  const auth = (platform: boolean) => ({ ok: true, adminId: f.actor, tenantId: f.tenant, admin: { id: f.actor, tenant_id: f.tenant, is_platform_admin: platform } }) as any;
  const flow = `fake-${randomUUID()}`, admin = auth(true);
  try {
    await assert.rejects(publishUiJourneyReview(auth(false), bundle(flow)), /FORBIDDEN/);
    await assert.rejects(listPublishedUiJourneyReviews(auth(false)), /FORBIDDEN/);
    await withAuditFailure(f.tenant, "ui_journey.publish", async () => { await assert.rejects(publishUiJourneyReview(admin, bundle(flow)), /TEST_COST_AUDIT_FAILURE/); });
    assert.equal((await query("SELECT 1 FROM bms_ui_journey_reviews WHERE flow_id=$1", [flow])).rowCount, 0);
    const id = await publishUiJourneyReview(admin, bundle(flow));
    assert.ok((await listPublishedUiJourneyReviews(admin)).some(r => r.id === id));
    assert.equal((await getPublishedUiJourneyReview(admin, id))!.manifest.reviewer, f.actor, "the server names the reviewer");
    assert.deepEqual((await getPublishedUiJourneyAsset(admin, id, "shots/one.png"))!.bytes, bytes);
    assert.equal(await getPublishedUiJourneyAsset(admin, id, "../one.png"), null);
    assert.equal(await revokeUiJourneyReview(admin, id, true), true); assert.equal(await revokeUiJourneyReview(admin, id, true), false);
    assert.equal(await getPublishedUiJourneyReview(admin, id), null); assert.equal(await getPublishedUiJourneyAsset(admin, id, "shots/one.png"), null);
    assert.deepEqual((await query("SELECT action FROM bms_audit_log WHERE tenant_id=$1 AND action LIKE 'ui_journey.%' ORDER BY id", [f.tenant])).rows.map(r => r.action), ["ui_journey.publish", "ui_journey.revoke"]);
  } finally { await query("DELETE FROM bms_ui_journey_reviews WHERE flow_id=$1", [flow]); }
}));
