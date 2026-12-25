// Delivery finance and mappings follow the staff member's branches; a timed pause reopens a branch that has
// no live platform; a suspended shop's kiosk takes no orders and its registers open no new shift.
// Run: cd apps/web && npm run test:db:suite -- delivery-branch-scope
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

import { query } from "../apps/web/lib/db.ts";
import { uploadDeliveryDisputeEvidence, readDeliveryDisputeEvidence } from "../apps/web/lib/bms/deliveryDisputeEvidence.ts";
import { listDeliveryMappings, upsertDeliveryLocationMapping, upsertDeliveryMenuMapping } from "../apps/web/lib/bms/deliveryMenuMappings.ts";
import { runDeliveryAutoResumeBatch } from "../apps/web/lib/bms/deliveryPlatforms/intake.ts";
import {
  createDeliveryDispute, importManualDeliverySettlement, listDeliveryFinance, recordDeliveryAdjustment, transitionDeliveryDispute,
} from "../apps/web/lib/bms/deliverySettlements.ts";
import { closePosShift, openPosShift } from "../apps/web/lib/bms/pos.ts";
import { restaurantKioskScope } from "../apps/web/lib/bms/restaurantKiosk.ts";
import { withCostingFixture } from "./testing/restaurantCostingFixture.mts";

type Fixture = Parameters<Parameters<typeof withCostingFixture>[0]>[0];
const one = async (sql: string, args: unknown[] = []) => (await query<any>(sql, args)).rows[0];
const ids = (rows: any[]) => rows.map((row) => row.id).sort();
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

async function withDelivery(work: (f: Fixture, d: { integration: string; branches: Array<{ location: string; mapping: string; order: string; providerOrder: string }> }) => Promise<void>) {
  await withCostingFixture(async (f) => {
    try {
      const integration = (await one(`INSERT INTO bms_delivery_integrations (tenant_id, provider, environment)
        VALUES ($1, 'FOODPANDA', 'SANDBOX') RETURNING id`, [f.tenant])).id;
      const branches = [];
      for (const location of f.locations) {
        const mapping = (await one(`INSERT INTO bms_delivery_location_mappings (tenant_id, integration_id, provider_store_id, location_id)
          VALUES ($1, $2, $3, $4) RETURNING id`, [f.tenant, integration, `store-${location}`, location])).id;
        const providerOrder = `FAKE-${location}`;
        const order = (await one(`INSERT INTO bms_delivery_orders
          (tenant_id, integration_id, location_mapping_id, location_id, provider, provider_order_id, order_type, expected_settlement_amount)
          VALUES ($1, $2, $3, $4, 'FOODPANDA', $5, 'DELIVERY', 100) RETURNING id`, [f.tenant, integration, mapping, location, providerOrder])).id;
        branches.push({ location, mapping, order, providerOrder });
      }
      await work(f, { integration, branches });
    } finally {
      await query(`UPDATE files SET deleted_at = now() WHERE tenant_id = $1`, [f.tenant]);
      for (const table of ["bms_delivery_dispute_evidence", "bms_delivery_disputes", "bms_delivery_adjustments", "bms_delivery_settlements",
        "bms_delivery_menu_mappings", "bms_delivery_orders", "bms_delivery_intake_controls", "bms_delivery_location_mappings"])
        await query(`DELETE FROM ${table} WHERE tenant_id = $1`, [f.tenant]);
      await query(`DELETE FROM files WHERE tenant_id = $1`, [f.tenant]);
    }
  });
}

test("delivery finance of another branch is neither listed nor changed", async () => withDelivery(async (f, { integration, branches: [mine, theirs] }) => {
  const common = { tenantId: f.tenant, actorUserId: f.actor, integrationId: integration };
  const only = [mine.location];
  const statement = (reference: string, orders: string[], allowedLocationIds: string[] | null) => importManualDeliverySettlement({
    ...common, allowedLocationIds, provider: "FOODPANDA", statementReference: reference, periodStart: "2026-12-01T00:00:00Z", periodEnd: "2026-12-08T00:00:00Z",
    lines: orders.map((providerOrderId) => ({ providerOrderId, grossAmount: 100, actualNetAmount: 100 })),
  });
  await statement("both", [mine.providerOrder, theirs.providerOrder], null);
  await statement("mine", [mine.providerOrder], null);
  const dispute = (deliveryOrderId: string | null, allowedLocationIds: string[] | null) =>
    createDeliveryDispute({ ...common, allowedLocationIds, deliveryOrderId, reason: "FAKE", claimedAmount: 10 });
  const adjust = (target: object, allowedLocationIds: string[] | null) => recordDeliveryAdjustment({
    ...common, ...target, allowedLocationIds, adjustmentType: "REFUND", amount: -5, reason: "FAKE", effectiveAt: "2026-12-02T00:00:00Z" });
  const myDispute = (await dispute(mine.order, only)).id, theirDispute = (await dispute(theirs.order, null)).id;
  await dispute(null, null);
  const all = await listDeliveryFinance(f.tenant, 100, null);
  const theirLine = all.lines.find((line: any) => line.delivery_order_id === theirs.order)!.id;
  const myLine = all.lines.find((line: any) => line.delivery_order_id === mine.order)!.id;
  const myAdjustment = (await adjust({ settlementLineId: myLine }, only)).id;
  await adjust({ settlementLineId: theirLine }, null);

  const seen = await listDeliveryFinance(f.tenant, 100, only);
  const [mineOnly, shared] = ["mine", "both"].map((reference) => seen.settlements.find((row: any) => row.statement_reference === reference));
  assert.deepEqual([mineOnly.partial, Number(mineOnly.actual_net_amount)], [false, 100]);
  assert.deepEqual([shared.partial, Number(shared.actual_net_amount), Number(shared.gross_amount), Number(shared.expected_net_amount)], [true, 100, 100, 100],
    "a statement shared with another branch shows this branch's share");
  assert.deepEqual([shared.status, shared.commission_amount, shared.discount_amount], [null, null, null], "what belongs to the whole statement is left out");
  assert.equal(Number(all.settlements.find((row: any) => row.statement_reference === "both").actual_net_amount), 200);
  assert.deepEqual((await listDeliveryFinance(f.tenant, 100, [randomUUID()])).settlements, [], "a branch without a line sees no statement");
  assert.deepEqual([...new Set(seen.lines.map((row: any) => row.delivery_order_id))], [mine.order]);
  assert.deepEqual(ids(seen.adjustments), [myAdjustment]);
  assert.deepEqual(ids(seen.disputes), [myDispute]);
  assert.deepEqual(ids(seen.orders), [mine.order]);
  assert.deepEqual(ids(seen.availableLocations), [mine.location]);
  assert.deepEqual([all.settlements.length, all.disputes.length, all.orders.length], [2, 3, 2], "staff of every branch still see all of it");

  const evidence = (disputeId: string, allowedLocationIds: string[] | null) =>
    uploadDeliveryDisputeEvidence({ tenantId: f.tenant, actorUserId: f.actor, disputeId, bytes: PNG, allowedLocationIds });
  const file = (await evidence(theirDispute, null)).fileId;
  const forbidden = /DELIVERY_FINANCE_BRANCH_FORBIDDEN/, missing = /NOT_FOUND/;
  const rows = () => one(`SELECT (SELECT count(*) FROM bms_delivery_settlements WHERE tenant_id=$1)||'/'||(SELECT count(*) FROM bms_delivery_adjustments WHERE tenant_id=$1)
    ||'/'||(SELECT string_agg(status, ',' ORDER BY id) FROM bms_delivery_disputes WHERE tenant_id=$1)||'/'||(SELECT count(*) FROM bms_delivery_dispute_evidence WHERE tenant_id=$1) AS n`, [f.tenant]);
  const before = (await rows()).n;
  await assert.rejects(statement("theirs", [mine.providerOrder, theirs.providerOrder], only), forbidden);
  // A statement covers every branch: importing one branch's share would use up its reference and report the rest as missing.
  await assert.rejects(statement("only-mine", [mine.providerOrder], only), forbidden);
  assert.deepEqual([seen.canImportStatement, all.canImportStatement], [false, true]);
  for (const target of [{ deliveryOrderId: theirs.order }, { settlementLineId: theirLine }, {}]) await assert.rejects(adjust(target, only), forbidden);
  await assert.rejects(dispute(theirs.order, only), forbidden);
  await assert.rejects(dispute(null, only), forbidden);
  await assert.rejects(transitionDeliveryDispute({ ...common, allowedLocationIds: only, disputeId: theirDispute, status: "SUBMITTED" }), missing);
  await assert.rejects(evidence(theirDispute, only), missing);
  await assert.rejects(readDeliveryDisputeEvidence(f.tenant, file, only), missing);
  assert.equal((await rows()).n, before, "nothing was written");
  assert.ok((await readDeliveryDisputeEvidence(f.tenant, file, null)).length);
  assert.equal((await transitionDeliveryDispute({ ...common, allowedLocationIds: only, disputeId: myDispute, status: "SUBMITTED" })).status, "SUBMITTED");
}));

test("a store mapping cannot be read or moved across branches", async () => withDelivery(async (f, { integration, branches: [mine, theirs] }) => {
  const only = [mine.location];
  const save = (providerStoreId: string, locationId: string, allowedLocationIds: string[] | null) => upsertDeliveryLocationMapping({
    tenantId: f.tenant, actorUserId: f.actor, integrationId: integration, providerStoreId, locationId, active: true, allowedLocationIds });
  const menu = (locationMappingId: string, allowedLocationIds: string[] | null) => upsertDeliveryMenuMapping({
    tenantId: f.tenant, actorUserId: f.actor, integrationId: integration, locationMappingId, mappingKind: "ITEM",
    providerItemId: "FAKE-item", providerName: "FAKE", mappingStatus: "UNMAPPED", allowedLocationIds });
  await menu(theirs.mapping, null);
  const mineMenu = (await menu(mine.mapping, only)).id;
  const seen = await listDeliveryMappings(f.tenant, null, only);
  assert.deepEqual([ids(seen.locations), ids(seen.menus), ids(seen.availableLocations)], [[mine.mapping], [mineMenu], [mine.location]]);
  assert.equal((await listDeliveryMappings(f.tenant, null, null)).locations.length, 2);

  const forbidden = /DELIVERY_MAPPING_BRANCH_FORBIDDEN/;
  await assert.rejects(save("FAKE-new", theirs.location, only), forbidden);
  await assert.rejects(save(`store-${theirs.location}`, mine.location, only), forbidden, "another branch's store is not taken over");
  await assert.rejects(menu(theirs.mapping, only), forbidden);
  assert.equal((await one(`SELECT location_id FROM bms_delivery_location_mappings WHERE id = $1`, [theirs.mapping])).location_id, theirs.location);
  assert.equal((await save(`store-${mine.location}`, mine.location, only)).id, mine.mapping);
}));

test("a timed pause ends by itself, with or without a live platform", async () => withDelivery(async (f, { integration, branches: [mine, theirs] }) => {
  await query(`UPDATE bms_store_profile SET business_archetype = 'restaurant' WHERE tenant_id = $1`, [f.tenant]);
  const pause = async (location: string, until: string) => (await one(`INSERT INTO bms_delivery_intake_controls
    (tenant_id, location_id, scope, desired_state, paused_until) VALUES ($1, $2, 'BRANCH', 'PAUSED', now() + $3::interval) RETURNING id`, [f.tenant, location, until])).id;
  const due = await pause(mine.location, "-1 minute"), later = await pause(theirs.location, "1 hour");
  const state = async (id: string) => one(`SELECT desired_state, sync_status, paused_until FROM bms_delivery_intake_controls WHERE id = $1`, [id]);

  await query(`UPDATE bms_delivery_integrations SET active = TRUE, rollout_mode = 'LIVE', health_status = 'AUTH_FAILED' WHERE id = $1`, [integration]);
  await runDeliveryAutoResumeBatch(100);
  assert.equal((await state(due)).desired_state, "PAUSED", "a live platform that cannot be reached still waits");

  await query(`UPDATE bms_delivery_integrations SET active = FALSE, rollout_mode = 'OFF', health_status = 'DISABLED' WHERE id = $1`, [integration]);
  await runDeliveryAutoResumeBatch(100);
  assert.deepEqual(await state(due), { desired_state: "ACCEPTING", sync_status: "LOCAL_ONLY", paused_until: null });
  assert.equal((await state(later)).desired_state, "PAUSED");
  assert.equal((await one(`SELECT count(*)::int AS n FROM bms_audit_log WHERE tenant_id = $1 AND action = 'restaurant.delivery_intake_auto_resume'`, [f.tenant])).n, 1);
}));

test("the kiosk of a suspended shop takes no orders", async () => withCostingFixture(async (f) => {
  await query(`UPDATE bms_store_profile SET business_archetype = 'restaurant' WHERE tenant_id = $1`, [f.tenant]);
  try {
    const token = randomToken();
    await query(`INSERT INTO bms_restaurant_kiosks (tenant_id, location_id, token_hash, created_by)
      VALUES ($1, $2, encode(sha256(convert_to($3, 'UTF8')), 'hex'), $4)`, [f.tenant, f.location, token, f.actor]);
    assert.equal((await restaurantKioskScope(token)).locationId, f.location);
    await query(`UPDATE bms_tenants SET active = FALSE WHERE id = $1`, [f.tenant]);
    await assert.rejects(restaurantKioskScope(token), (error: any) => error.code === "KIOSK_UNAVAILABLE");
  } finally { await query(`DELETE FROM bms_restaurant_kiosks WHERE tenant_id = $1`, [f.tenant]); }
}));

test("a suspended shop finishes the open shift but opens no new one, except on its own server", async () => withCostingFixture(async (f) => {
  const { device, shift } = await f.register();
  const open = () => openPosShift({ tenantId: f.tenant, deviceId: device, openedBy: f.actor, openingFloat: 0 });
  await f.product("FAKE-SUSPENDED");
  await query(`UPDATE bms_tenants SET active = FALSE WHERE id = $1`, [f.tenant]);
  assert.equal((await open()).status, "ALREADY_OPEN");
  await f.sale("FAKE-SUSPENDED");
  const counted = await closePosShift({ tenantId: f.tenant, shiftId: shift, closedBy: f.actor, countedCash: 0 } as any);
  assert.equal(counted.status, "CLOSED");
  assert.equal((await open()).status, "SHOP_SUSPENDED");
  assert.equal((await one(`SELECT count(*)::int AS n FROM bms_pos_shifts WHERE tenant_id = $1`, [f.tenant])).n, 1);
  const mode = process.env.BMS_DEPLOYMENT_MODE;
  try { process.env.BMS_DEPLOYMENT_MODE = "retail-local"; assert.equal((await open()).status, "OPENED"); }
  finally { if (mode === undefined) delete process.env.BMS_DEPLOYMENT_MODE; else process.env.BMS_DEPLOYMENT_MODE = mode; }
}));

const randomToken = () => (randomUUID() + randomUUID()).replaceAll("-", "").slice(0, 43);

test("every delivery admin route passes the staff member's branches", () => {
  const read = (path: string) => readFileSync(new URL(`../apps/web/app/api/bms/delivery/${path}/route.ts`, import.meta.url), "utf8");
  for (const [path, times] of [["settlements", 2], ["mappings", 2], ["disputes/evidence", 1], ["disputes/evidence/[id]", 1]] as const)
    assert.equal(read(path).match(/await allowedLocationIdsForUser\(auth\.tenantId, /g)?.length, times, path);
  assert.match(read("analytics"), /reportRouteScope\(auth, url\)[\s\S]*locationId: scope\.locationId/);
});
