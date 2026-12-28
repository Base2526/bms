// Buffet service rounds (10.178). Physical stock moves only through the existing inventory, lot, wastage and
// value writers; a link row marks which movement belongs to which round, and one movement can be linked once.
import type { PoolClient } from "pg";
import { BuffetInputError, perHead, ratioPct, reportedShare, subtract, summarizeBuffetRound, sumRounds, TIER_KINDS,
  type BuffetEntryFact, type BuffetLinkFact, type BuffetRoundResult, type BuffetSaleFact, type BuffetSection } from "./buffetCalc";
import { allowedBranches, assertBranch, auditBuffet, buffetCommand, buffetTx, fail, iso, optionalText, optionalUuid, realDate, text, uuid, wholeNumber } from "./buffetCommon";
import { recipeIngredientUnitCost } from "./buffetPackages";
import { assertValuationLocation } from "./inventoryValuation";
import { consumeLotsForWastageInTx } from "./lots";
import { inheritQualityHold, qualityStock } from "./lotQuality";
import { recordMovement } from "./movements";
import { directProduct } from "./operationProductionProduct";
import { readOrderSalesEvidenceInTx, SALES_EVIDENCE_ORDER_LIMIT } from "./salesEvidence";
import { evidenceCents, evidenceDecimal } from "./salesEvidenceMath";
import { saleLinesExVat } from "./salesLineExVat";
import { isCapabilityEnabledInTx } from "./storeCapabilities";
import { resolveStoreTimezone } from "./storeLocale";
import { recordInventoryWastageInTx } from "./wastage";

type RunRow = { id: string; location_id: string; status: string; version: number; service_date: string };
const section = (value: unknown): BuffetSection => { if (value !== "FOOD" && value !== "BEVERAGE") throw new BuffetInputError("section"); return value; };

async function lockRun(c: PoolClient, tenantId: string, actorId: string, runId: unknown, allowed: string[]): Promise<RunRow> {
  const id = uuid(runId, "runId");
  const run = (await c.query<RunRow>("SELECT id,location_id,status,version,service_date::text AS service_date FROM bms_buffet_runs WHERE tenant_id=$1 AND id=$2 FOR UPDATE", [tenantId, id])).rows[0];
  if (!run) return fail("RUN_NOT_FOUND");
  await assertBranch(c, tenantId, actorId, run.location_id, true);
  if (!allowed.includes(run.status)) fail(run.status === "FINALIZED" ? "RUN_FINALIZED" : run.status === "VOID" ? "RUN_VOID" : "RUN_NOT_OPEN");
  return run;
}
/** Stock already explained: returned, left over or thrown away. The rest was served. */
async function explainedQty(c: PoolClient, tenantId: string, linkId: string): Promise<number> {
  return Number((await c.query<{ qty: string }>(`SELECT (COALESCE((SELECT SUM(qty) FROM bms_buffet_stock_links WHERE tenant_id=$1 AND source_link_id=$2),0)
    + COALESCE((SELECT SUM(qty) FROM bms_buffet_entries WHERE tenant_id=$1 AND stock_link_id=$2 AND status='ACTIVE'),0))::text AS qty`, [tenantId, linkId])).rows[0].qty);
}

export async function openBuffetRun(tenantId: string, actorId: string, input: any) {
  return buffetCommand(tenantId, actorId, "run.open", input, async c => {
    const locationId = uuid(input.locationId, "locationId"), serviceDate = realDate(input.serviceDate, "serviceDate"), title = text(input.title, 1, 80, "title");
    await assertBranch(c, tenantId, actorId, locationId);
    const planned = input.plannedGuests == null || input.plannedGuests === "" ? null : wholeNumber(input.plannedGuests, 1, 100000, "plannedGuests");
    if (!Array.isArray(input.packageIds) || !input.packageIds.length || input.packageIds.length > 20) throw new BuffetInputError("packageIds");
    const packageIds = [...new Set((input.packageIds as unknown[]).map((id, i) => uuid(id, `packageIds.${i}`)))];
    const packages = (await c.query("SELECT id,current_version,status FROM bms_buffet_packages WHERE tenant_id=$1 AND id=ANY($2::uuid[])", [tenantId, packageIds])).rows;
    if (packages.length !== packageIds.length) fail("PACKAGE_NOT_FOUND");
    if (packages.some(p => p.status !== "ACTIVE")) fail("PACKAGE_NOT_ACTIVE");
    const planId = optionalUuid(input.planId, "planId");
    let planVersion: number | null = null;
    if (planId) {
      const plan = (await c.query("SELECT package_id,location_id,current_version FROM bms_buffet_plans WHERE tenant_id=$1 AND id=$2", [tenantId, planId])).rows[0];
      if (!plan) fail("PLAN_NOT_FOUND");
      if (!packageIds.includes(plan.package_id) || (plan.location_id && plan.location_id !== locationId)) fail("PLAN_DOES_NOT_MATCH_ROUND");
      planVersion = plan.current_version;
    }
    if ((await c.query("SELECT 1 FROM bms_buffet_runs WHERE tenant_id=$1 AND location_id=$2 AND service_date=$3 AND lower(title)=lower($4) AND status<>'VOID'", [tenantId, locationId, serviceDate, title])).rowCount) fail("RUN_TITLE_IN_USE");
    const runId = (await c.query<{ id: string }>(`INSERT INTO bms_buffet_runs(tenant_id,location_id,service_date,title,planned_guests,plan_id,plan_version,opened_by)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, [tenantId, locationId, serviceDate, title, planned, planId, planVersion, actorId])).rows[0].id;
    for (const p of packages) await c.query("INSERT INTO bms_buffet_run_packages(tenant_id,run_id,package_id,package_version) VALUES($1,$2,$3,$4)", [tenantId, runId, p.id, p.current_version]);
    await auditBuffet(c, tenantId, actorId, "run_opened", runId, { locationId, serviceDate, packages: packageIds.length });
    return { runId, version: 1 };
  });
}

const MOVES: Record<string, { from: string[]; to: string }> = {
  CLOSE: { from: ["OPEN"], to: "CLOSED" }, REOPEN: { from: ["CLOSED"], to: "OPEN" },
  FINALIZE: { from: ["CLOSED"], to: "FINALIZED" }, VOID: { from: ["OPEN", "CLOSED"], to: "VOID" },
};
export async function moveBuffetRun(tenantId: string, actorId: string, input: any) {
  return buffetCommand(tenantId, actorId, "run.move", input, async c => {
    const move = MOVES[input.action];
    if (!move) throw new BuffetInputError("action");
    if (input.confirmed !== true) fail("CONFIRMATION_REQUIRED");
    const run = await lockRun(c, tenantId, actorId, input.runId, move.from);
    if (run.version !== wholeNumber(input.expectedVersion, 1, 1_000_000, "expectedVersion")) fail("VERSION_CONFLICT");
    const reason = input.action === "VOID" ? text(input.reason, 3, 300, "reason") : null;
    if (input.action === "VOID") {
      const used = (await c.query(`SELECT 1 FROM bms_buffet_stock_links WHERE tenant_id=$1 AND run_id=$2
        UNION ALL SELECT 1 FROM bms_buffet_admissions WHERE tenant_id=$1 AND run_id=$2 LIMIT 1`, [tenantId, run.id])).rowCount;
      if (used) fail("RUN_HAS_EVIDENCE");
    }
    if (input.action === "FINALIZE") {
      const open = (await c.query(`SELECT 1 FROM bms_buffet_admissions a JOIN bms_restaurant_check_items i ON i.tenant_id=a.tenant_id AND i.id=a.check_item_id
        JOIN bms_restaurant_checks k ON k.tenant_id=i.tenant_id AND k.id=i.check_id
        WHERE a.tenant_id=$1 AND a.run_id=$2 AND i.status<>'CANCELLED' AND k.status IN ('OPEN','CLOSING') LIMIT 1`, [tenantId, run.id])).rowCount;
      if (open) fail("RUN_HAS_OPEN_BILLS");
    }
    await c.query(`UPDATE bms_buffet_runs SET status=$3,version=version+1,
        closed_by=CASE $4 WHEN 'CLOSE' THEN $5::uuid WHEN 'REOPEN' THEN NULL ELSE closed_by END,
        closed_at=CASE $4 WHEN 'CLOSE' THEN now() WHEN 'REOPEN' THEN NULL ELSE closed_at END,
        finalized_by=CASE WHEN $4='FINALIZE' THEN $5::uuid ELSE finalized_by END,finalized_at=CASE WHEN $4='FINALIZE' THEN now() ELSE finalized_at END,
        voided_by=CASE WHEN $4='VOID' THEN $5::uuid ELSE voided_by END,voided_at=CASE WHEN $4='VOID' THEN now() ELSE voided_at END,void_reason=COALESCE($6,void_reason)
      WHERE tenant_id=$1 AND id=$2`, [tenantId, run.id, move.to, input.action, actorId, reason]);
    await auditBuffet(c, tenantId, actorId, `run_${String(input.action).toLowerCase()}`, run.id, { from: run.status, to: move.to });
    return { runId: run.id, version: run.version + 1, runStatus: move.to };
  });
}

/** The finished batch a lot came from, when it is exactly one. Provenance only: its cost is already in the lot. */
async function productionOf(c: PoolClient, tenantId: string, lots: Array<{ id: string }>) {
  if (!lots.length) return null;
  const found = (await c.query(`SELECT id,recipe_id,(snapshot->>'recipeVersion')::int AS recipe_version FROM bms_operation_production
    WHERE tenant_id=$1 AND output_lot_id=ANY($2::uuid[]) AND status='POSTED' LIMIT 2`, [tenantId, lots.map(l => l.id)])).rows;
  return found.length === 1 ? found[0] : null;
}
async function insertLink(c: PoolClient, tenantId: string, actorId: string, row: { runId: string; kind: string; section: string; movementId: string; sourceLinkId?: string | null; sku: string; name: string; size: string;
  unit: string; qty: number; lots?: unknown[]; wastageId?: string | null; production?: any; isRefill?: boolean; reason?: string | null; note?: string | null }) {
  return (await c.query<{ id: string }>(`INSERT INTO bms_buffet_stock_links(tenant_id,run_id,kind,section,movement_id,source_link_id,product_sku,product_name,size,base_unit,qty,lots,wastage_id,production_id,recipe_id,recipe_version,is_refill,reason,note,created_by)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14,$15,$16,$17,$18,$19,$20) RETURNING id`,
  [tenantId, row.runId, row.kind, row.section, row.movementId, row.sourceLinkId ?? null, row.sku, row.name, row.size, row.unit, row.qty, JSON.stringify(row.lots ?? []), row.wastageId ?? null,
    row.production?.id ?? null, row.production?.recipe_id ?? null, row.production?.recipe_version ?? null, row.isRefill ?? false, row.reason ?? null, row.note ?? null, actorId])).rows[0].id;
}
const productName = async (c: PoolClient, tenantId: string, sku: string) => (await c.query<{ name: string }>("SELECT name FROM bms_products WHERE tenant_id=$1 AND sku=$2", [tenantId, sku])).rows[0]?.name ?? sku;

/** Takes stock out for the service line. This is the only step that makes ingredients a buffet cost. */
export async function issueBuffetStock(tenantId: string, actorId: string, input: any) {
  return buffetCommand(tenantId, actorId, "stock.issue", input, async c => {
    const run = await lockRun(c, tenantId, actorId, input.runId, ["OPEN"]);
    const sku = text(input.sku, 1, 100, "sku"), size = text(input.size, 1, 60, "size"), qty = wholeNumber(input.qty, 1, 100_000_000, "qty"), part = section(input.section), note = optionalText(input.note, 500, "note");
    await assertValuationLocation(c, tenantId, actorId, run.location_id);
    const unit = await directProduct(c, tenantId, sku, size), stock = await qualityStock(c, tenantId, run.location_id, sku, size);
    if (!stock.reconciled) fail("LOT_BALANCE_MISMATCH");
    if (stock.available < qty) fail("INSUFFICIENT_STOCK");
    const lots = await consumeLotsForWastageInTx(c, { tenantId, locationId: run.location_id, productSku: sku, size, qty, forProduction: true });
    const updated = await c.query(`UPDATE bms_inventory SET current_stock=current_stock-$5,updated_at=now() WHERE tenant_id=$1 AND location_id=$2 AND product_sku=$3 AND size=$4
      AND current_stock-reserved_stock>=$5`, [tenantId, run.location_id, sku, size, qty]);
    if (!updated.rowCount) fail("INSUFFICIENT_STOCK");
    const movementId = await recordMovement(c, { tenantId, locationId: run.location_id, sku, size, type: "STOCK_OUT", qty, note: `BUFFET:${run.id}`, actor: `user:${actorId}` });
    const linkId = await insertLink(c, tenantId, actorId, { runId: run.id, kind: "ISSUE", section: part, movementId, sku, name: await productName(c, tenantId, sku), size, unit, qty, lots,
      production: await productionOf(c, tenantId, lots), isRefill: input.isRefill === true, note });
    await auditBuffet(c, tenantId, actorId, "stock_issued", run.id, { linkId, sku, size, qty, movementId, refill: input.isRefill === true });
    return { linkId, movementId };
  });
}

/** Puts back stock that never left the kitchen. Food that was served is a leftover, never a return. */
export async function returnBuffetStock(tenantId: string, actorId: string, input: any) {
  return buffetCommand(tenantId, actorId, "stock.return", input, async c => {
    if (input.neverServed !== true) fail("NEVER_SERVED_CONFIRMATION_REQUIRED");
    const linkId = uuid(input.linkId, "linkId"), qty = wholeNumber(input.qty, 1, 100_000_000, "qty"), note = optionalText(input.note, 500, "note");
    const at = (await c.query("SELECT run_id FROM bms_buffet_stock_links WHERE tenant_id=$1 AND id=$2 AND kind='ISSUE'", [tenantId, linkId])).rows[0];
    if (!at) fail("ISSUE_NOT_FOUND");
    const run = await lockRun(c, tenantId, actorId, at.run_id, ["OPEN", "CLOSED"]);
    const link = (await c.query("SELECT * FROM bms_buffet_stock_links WHERE tenant_id=$1 AND id=$2", [tenantId, linkId])).rows[0];
    if (await explainedQty(c, tenantId, linkId) + qty > link.qty) fail("QTY_EXCEEDS_ISSUE");
    await assertValuationLocation(c, tenantId, actorId, run.location_id);
    await qualityStock(c, tenantId, run.location_id, link.product_sku, link.size); // locks balance and lots
    const lots = link.lots as Array<{ id: string; qty: number }>, back: Array<{ id: string; qty: number }> = [];
    if (lots.length) {
      const prior = new Map<string, number>();
      for (const r of (await c.query("SELECT lots FROM bms_buffet_stock_links WHERE tenant_id=$1 AND source_link_id=$2", [tenantId, linkId])).rows)
        for (const l of r.lots as Array<{ id: string; qty: number }>) prior.set(l.id, (prior.get(l.id) ?? 0) + l.qty);
      let left = qty;
      // Last lot taken goes back first, so the lot that expires soonest stays used.
      for (const l of [...lots].reverse()) {
        const take = Math.min(left, l.qty - (prior.get(l.id) ?? 0));
        if (take <= 0) continue;
        if (!(await c.query("UPDATE bms_inventory_lots SET qty=qty+$3,updated_at=now() WHERE tenant_id=$1 AND id=$2", [tenantId, l.id, take])).rowCount) fail("LOT_NOT_FOUND");
        await inheritQualityHold(c, tenantId, l.id, l.id, `user:${actorId}`, "RETURN");
        back.push({ id: l.id, qty: take }); left -= take;
        if (!left) break;
      }
      if (left) fail("QTY_EXCEEDS_ISSUE");
    } else if ((await c.query("SELECT 1 FROM bms_inventory_lots WHERE tenant_id=$1 AND location_id=$2 AND product_sku=$3 AND size=$4 AND qty>0 LIMIT 1", [tenantId, run.location_id, link.product_sku, link.size])).rowCount) {
      // The product gained lots after this issue; adding loose stock would break the lot balance.
      fail("LOT_REQUIRED");
    }
    if (!(await c.query("UPDATE bms_inventory SET current_stock=current_stock+$5,updated_at=now() WHERE tenant_id=$1 AND location_id=$2 AND product_sku=$3 AND size=$4",
      [tenantId, run.location_id, link.product_sku, link.size, qty])).rowCount) fail("PRODUCT_NOT_FOUND");
    const movementId = await recordMovement(c, { tenantId, locationId: run.location_id, sku: link.product_sku, size: link.size, type: "STOCK_IN", qty, note: `BUFFET-RETURN:${run.id}`, actor: `user:${actorId}`,
      buffetIssueMovementId: String(link.movement_id) });
    const returnLinkId = await insertLink(c, tenantId, actorId, { runId: run.id, kind: "RETURN", section: link.section, movementId, sourceLinkId: linkId, sku: link.product_sku, name: link.product_name, size: link.size, unit: link.base_unit, qty, lots: back, note });
    await auditBuffet(c, tenantId, actorId, "stock_returned", run.id, { linkId: returnLinkId, sourceLinkId: linkId, qty, movementId });
    return { linkId: returnLinkId, movementId };
  });
}

/** Stock spoiled before it was issued. It leaves through the normal wastage writer, then belongs to the round. */
export async function wasteBuffetStock(tenantId: string, actorId: string, input: any) {
  return buffetCommand(tenantId, actorId, "stock.waste", input, async c => {
    const run = await lockRun(c, tenantId, actorId, input.runId, ["OPEN", "CLOSED"]);
    const sku = text(input.sku, 1, 100, "sku"), size = text(input.size, 1, 60, "size"), qty = wholeNumber(input.qty, 1, 100_000_000, "qty"), part = section(input.section);
    const reason = text(input.reason, 1, 300, "reason"), note = optionalText(input.note, 500, "note");
    await assertValuationLocation(c, tenantId, actorId, run.location_id);
    const unit = await directProduct(c, tenantId, sku, size);
    if (!(await isCapabilityEnabledInTx(c, tenantId, "WASTAGE"))) fail("WASTAGE_NOT_ENABLED");
    const stock = await qualityStock(c, tenantId, run.location_id, sku, size);
    if (!stock.reconciled) fail("LOT_BALANCE_MISMATCH");
    if (stock.stock - stock.reserved < qty) fail("INSUFFICIENT_STOCK");
    const waste = await recordInventoryWastageInTx(c, { tenantId, locationId: run.location_id, productSku: sku, size, qty, reason, actorUserId: actorId });
    const linkId = await insertLink(c, tenantId, actorId, { runId: run.id, kind: "WASTE", section: part, movementId: waste.movementId, sku, name: await productName(c, tenantId, sku), size, unit, qty, wastageId: waste.id, reason, note });
    await auditBuffet(c, tenantId, actorId, "stock_wasted", run.id, { linkId, sku, size, qty, movementId: waste.movementId });
    return { linkId, movementId: waste.movementId };
  });
}

const LINKABLE = `m.tenant_id=$1 AND m.location_id=$2 AND m.ref_order_id IS NULL AND m.type IN ('STOCK_OUT','WASTAGE')
  AND m.created_at>=($3::date-2)::timestamptz AND m.created_at<($3::date+3)::timestamptz
  AND NOT EXISTS(SELECT 1 FROM bms_buffet_stock_links l WHERE l.tenant_id=m.tenant_id AND l.movement_id=m.id)`;
/** Attach a stock-out or wastage somebody already recorded, instead of deducting the same food again. */
export async function linkBuffetMovement(tenantId: string, actorId: string, input: any) {
  return buffetCommand(tenantId, actorId, "stock.link", input, async c => {
    const run = await lockRun(c, tenantId, actorId, input.runId, ["OPEN", "CLOSED"]), part = section(input.section), movementId = String(input.movementId ?? "");
    if (!/^\d{1,18}$/.test(movementId)) throw new BuffetInputError("movementId");
    const m = (await c.query(`SELECT m.id::text AS id,m.type,m.product_sku,m.size,m.qty,m.note,COALESCE(sp.base_unit,'PIECE') AS unit FROM bms_stock_movements m
      LEFT JOIN bms_product_stock_policies sp ON sp.tenant_id=m.tenant_id AND sp.product_sku=m.product_sku WHERE ${LINKABLE} AND m.id=$4`, [tenantId, run.location_id, run.service_date, movementId])).rows[0];
    if (!m) fail("MOVEMENT_NOT_LINKABLE");
    const linkId = await insertLink(c, tenantId, actorId, { runId: run.id, kind: m.type === "WASTAGE" ? "WASTE" : "ISSUE", section: part, movementId, sku: m.product_sku, name: await productName(c, tenantId, m.product_sku), size: m.size, unit: m.unit, qty: Number(m.qty),
      reason: m.type === "WASTAGE" ? text(input.reason || m.note || "WASTAGE", 1, 300, "reason") : null, note: optionalText(input.note, 500, "note") });
    await auditBuffet(c, tenantId, actorId, "movement_linked", run.id, { linkId, movementId, type: m.type });
    return { linkId, movementId };
  });
}

/** Kitchen log row. Never moves stock and never adds cost. */
export async function recordBuffetEntry(tenantId: string, actorId: string, input: any) {
  return buffetCommand(tenantId, actorId, "entry.record", input, async c => {
    const kind = input.kind;
    if (!["PREPARED", "SERVED", "REFILL", "LEFTOVER", "WASTE", "GUESTS"].includes(kind)) throw new BuffetInputError("kind");
    // After closing, only results and corrections are left to record.
    const late = ["LEFTOVER", "WASTE", "GUESTS"].includes(kind) || Boolean(input.replacesId);
    const run = await lockRun(c, tenantId, actorId, input.runId, late ? ["OPEN", "CLOSED"] : ["OPEN"]);
    const qtyText = String(input.qty ?? "").trim();
    if (!/^\d{1,9}(?:\.\d{1,3})?$/.test(qtyText) || Number(qtyText) <= 0) throw new BuffetInputError("qty");
    const reason = kind === "WASTE" ? text(input.reason, 1, 300, "reason") : optionalText(input.reason, 300, "reason");
    const note = kind === "GUESTS" ? text(input.note, 1, 500, "note") : optionalText(input.note, 500, "note");
    const tierKind = kind === "GUESTS" ? input.tierKind : null;
    if (kind === "GUESTS" && (!TIER_KINDS.includes(tierKind) || !/^\d+$/.test(qtyText))) throw new BuffetInputError("tierKind");
    const at = input.occurredAt == null || input.occurredAt === "" ? new Date() : new Date(String(input.occurredAt));
    if (!Number.isFinite(at.getTime()) || at.getTime() > Date.now() + 300_000 || Math.abs(at.getTime() - Date.parse(`${run.service_date}T00:00:00Z`)) > 4 * 86_400_000) throw new BuffetInputError("occurredAt");
    const replacesId = optionalUuid(input.replacesId, "replacesId");
    if (replacesId) await voidEntry(c, tenantId, actorId, run.id, replacesId, text(input.voidReason, 3, 300, "voidReason"), kind);
    const linkId = optionalUuid(input.stockLinkId, "stockLinkId");
    let name: string, unit: string, recipeId = optionalUuid(input.recipeId, "recipeId"), recipeVersion: number | null = null, estimate: string | null = null;
    if (linkId) {
      if (!["LEFTOVER", "WASTE"].includes(kind) || !/^\d+$/.test(qtyText)) throw new BuffetInputError("stockLinkId");
      const link = (await c.query("SELECT * FROM bms_buffet_stock_links WHERE tenant_id=$1 AND id=$2 AND run_id=$3 AND kind='ISSUE'", [tenantId, linkId, run.id])).rows[0];
      if (!link) fail("ISSUE_NOT_FOUND");
      if (await explainedQty(c, tenantId, linkId) + Number(qtyText) > link.qty) fail("QTY_EXCEEDS_ISSUE");
      name = link.product_name; unit = link.base_unit; recipeId = link.recipe_id; recipeVersion = link.recipe_version;
    } else {
      name = kind === "GUESTS" ? "GUESTS" : text(input.itemName, 1, 160, "itemName");
      unit = kind === "GUESTS" ? "PERSON" : text(input.unit, 1, 30, "unit");
      if (kind === "GUESTS") recipeId = null;
      if (recipeId) {
        // Frozen now, so a later recipe or price edit cannot rewrite this row.
        const cost = await recipeIngredientUnitCost(c, tenantId, actorId, recipeId, "CATALOG", null);
        recipeVersion = cost.version;
        const own = (await c.query("SELECT COALESCE(sp.base_unit,'PIECE') AS base,sp.display_unit FROM bms_product_recipes r LEFT JOIN bms_product_stock_policies sp ON sp.tenant_id=r.tenant_id AND sp.product_sku=r.product_sku WHERE r.tenant_id=$1 AND r.id=$2", [tenantId, recipeId])).rows[0];
        // A recipe cost is per recipe unit; another unit would silently value kilograms as portions.
        if ([own.base, own.display_unit].includes(unit)) estimate = cost.unitCost;
      }
    }
    const entryId = (await c.query<{ id: string }>(`INSERT INTO bms_buffet_entries(tenant_id,run_id,kind,item_name,recipe_id,recipe_version,stock_link_id,tier_kind,qty,unit,estimated_unit_cost,occurred_at,reason,note,replaces_id,recorded_by)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::numeric,$10,$11::numeric,$12,$13,$14,$15,$16) RETURNING id`,
    [tenantId, run.id, kind, name, recipeId, recipeVersion, linkId, tierKind, qtyText, unit, estimate, at.toISOString(), reason, note, replacesId, actorId])).rows[0].id;
    await auditBuffet(c, tenantId, actorId, "entry_recorded", run.id, { entryId, kind, qty: qtyText, unit, replacesId });
    return { entryId };
  });
}
async function voidEntry(c: PoolClient, tenantId: string, actorId: string, runId: string, entryId: string, reason: string, kind?: string) {
  const done = await c.query(`UPDATE bms_buffet_entries SET status='VOID',void_reason=$4,voided_by=$5,voided_at=now() WHERE tenant_id=$1 AND id=$2 AND run_id=$3 AND status='ACTIVE' AND ($6::text IS NULL OR kind=$6)`,
    [tenantId, entryId, runId, reason, actorId, kind ?? null]);
  if (!done.rowCount) fail("ENTRY_NOT_FOUND");
}
export async function voidBuffetEntry(tenantId: string, actorId: string, input: any) {
  return buffetCommand(tenantId, actorId, "entry.void", input, async c => {
    const run = await lockRun(c, tenantId, actorId, input.runId, ["OPEN", "CLOSED"]), entryId = uuid(input.entryId, "entryId");
    await voidEntry(c, tenantId, actorId, run.id, entryId, text(input.reason, 3, 300, "reason"));
    await auditBuffet(c, tenantId, actorId, "entry_voided", run.id, { entryId });
    return { entryId };
  });
}

/** What the kitchen may issue, plus unlinked movements around the service date. */
export async function buffetStockOptions(tenantId: string, actorId: string, args: { runId: string; search?: string | null }) {
  return buffetTx(tenantId, null, async c => {
    const run = (await c.query("SELECT location_id,service_date::text AS service_date FROM bms_buffet_runs WHERE tenant_id=$1 AND id=$2", [tenantId, uuid(args.runId, "runId")])).rows[0];
    if (!run) fail("RUN_NOT_FOUND");
    await assertBranch(c, tenantId, actorId, run.location_id, true);
    const search = `%${(args.search ?? "").trim().slice(0, 80).replace(/[\\%_]/g, "\\$&")}%`;
    const products = (await c.query(`SELECT i.product_sku AS sku,i.size,p.name,COALESCE(sp.base_unit,'PIECE') AS unit,GREATEST(i.current_stock-i.reserved_stock,0) AS stock FROM bms_inventory i
      JOIN bms_products p ON p.tenant_id=i.tenant_id AND p.sku=i.product_sku AND p.active AND NOT p.serial_tracked AND NOT p.is_bundle
      JOIN bms_product_variants v ON v.tenant_id=i.tenant_id AND v.product_sku=i.product_sku AND v.code=i.size AND v.active
      LEFT JOIN bms_product_stock_policies sp ON sp.tenant_id=i.tenant_id AND sp.product_sku=i.product_sku
      WHERE i.tenant_id=$1 AND i.location_id=$2 AND COALESCE(sp.stock_policy,'DIRECT')='DIRECT' AND i.current_stock>0 AND (p.name ILIKE $3 OR p.sku ILIKE $3) ORDER BY p.name,i.size LIMIT 50`, [tenantId, run.location_id, search])).rows;
    const movements = (await c.query(`SELECT m.id::text AS id,m.type,m.product_sku AS sku,m.size,m.qty,m.note,m.created_at,p.name FROM bms_stock_movements m LEFT JOIN bms_products p ON p.tenant_id=m.tenant_id AND p.sku=m.product_sku
      WHERE ${LINKABLE} ORDER BY m.created_at DESC,m.id DESC LIMIT 100`, [tenantId, run.location_id, run.service_date])).rows;
    return { products: products.map(p => ({ ...p, stock: Number(p.stock) })), movements: movements.map(m => ({ id: m.id, type: m.type, sku: m.sku, size: m.size, qty: Number(m.qty), name: m.name ?? m.sku, note: m.note, createdAt: iso(m.created_at) })) };
  });
}

// ---------- reading results ----------
type LinkRow = BuffetLinkFact & { runId: string; sku: string; name: string; size: string; unit: string; movementId: string; isRefill: boolean; reason: string | null; note: string | null; productionId: string | null; recipeVersion: number | null; actor: string | null; createdAt: string };
type EntryRow = BuffetEntryFact & { runId: string; itemName: string; unit: string; recipeId: string | null; recipeVersion: number | null; occurredAt: string; reason: string | null; note: string | null; status: string; voidReason: string | null; replacesId: string | null; actor: string | null; value: string | null };
export const BUFFET_REPORT_ORDER_LIMIT = 5000;

type AdmissionSales = { facts: Map<string, BuffetSaleFact[]>; openHeads: Map<string, number>; incomplete: Set<string>; unlinked: { heads: number; revenue: Array<string | null>; openHeads: number } };
/** Paid evidence for buffet lines. The key is the check item, so split, merged and moved bills stay correct. */
async function admissionSales(c: PoolClient, tenantId: string, where: { runIds: string[]; unlinked?: { from: string; to: string; locationIds: string[] | null; timezone: string; packageId: string | null } }): Promise<AdmissionSales> {
  const u = where.unlinked;
  const rows = (await c.query(`SELECT a.id,a.run_id,a.package_id,p.name AS package_name,a.line_kind,a.tier_kind,a.cost_weight_bps,a.qty,i.status AS item_status,k.status AS check_status,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('id',o.id::text,'orderId',o.order_id,'direct',o.stock_consumption_version>=2 AND NOT EXISTS(SELECT 1 FROM bms_order_stock_lines s WHERE s.tenant_id=o.tenant_id AND s.order_item_id=o.id)))
        FROM bms_order_items o JOIN bms_orders b ON b.tenant_id=o.tenant_id AND b.id=o.order_id
        WHERE o.tenant_id=a.tenant_id AND o.restaurant_check_item_id=a.check_item_id AND (b.paid_at IS NOT NULL OR b.status IN ('PAID','PACKING','SHIPPED','COMPLETED','RETURNED'))),'[]'::jsonb) AS lines
    FROM bms_buffet_admissions a JOIN bms_buffet_packages p ON p.tenant_id=a.tenant_id AND p.id=a.package_id
    JOIN bms_restaurant_check_items i ON i.tenant_id=a.tenant_id AND i.id=a.check_item_id JOIN bms_restaurant_checks k ON k.tenant_id=i.tenant_id AND k.id=i.check_id
    WHERE a.tenant_id=$1 AND (a.run_id=ANY($2::uuid[]) OR ($3::boolean AND a.run_id IS NULL AND a.created_at>=($4::date::timestamp AT TIME ZONE $6) AND a.created_at<(($5::date+1)::timestamp AT TIME ZONE $6)
      AND ($7::uuid[] IS NULL OR a.location_id=ANY($7::uuid[])) AND ($8::uuid IS NULL OR a.package_id=$8)))
    ORDER BY a.id LIMIT 20001`, [tenantId, where.runIds, !!u, u?.from ?? "2000-01-01", u?.to ?? "2000-01-01", u?.timezone ?? "Asia/Bangkok", u?.locationIds ?? null, u?.packageId ?? null])).rows;
  if (rows.length > 20000) fail("REPORT_TOO_LARGE");
  const orders = [...new Set(rows.flatMap(r => (r.lines as Array<{ orderId: string }>).map(l => l.orderId)))];
  if (orders.length > BUFFET_REPORT_ORDER_LIMIT) fail("REPORT_TOO_LARGE");
  type Line = { qty: number; returned: number; net: bigint | null; cost: bigint | null };
  const lines = new Map<string, Line>(), broken = new Set<string>();
  const blank = (): Line => ({ qty: 0, returned: 0, net: 0n, cost: 0n });
  for (let i = 0; i < orders.length; i += SALES_EVIDENCE_ORDER_LIMIT)
    for (const event of await readOrderSalesEvidenceInTx(c, tenantId, orders.slice(i, i + SALES_EVIDENCE_ORDER_LIMIT))) {
      if (event.kind === "REFUND" || (event.kind === "TAX_ADJUSTMENT" && event.payload.reconciledReturn === true)) continue;
      if (event.kind !== "SALE" && event.kind !== "RETURN") { broken.add(event.orderId); continue; }
      const sale = event.kind === "SALE", allocated = saleLinesExVat(event);
      if (allocated.lineLimit) { broken.add(event.orderId); continue; }
      event.payload.lines.forEach((line: any, n: number) => {
        const key = String(sale ? line.id : line.orderItemId), t = lines.get(key) ?? blank(), sign = sale ? 1n : -1n;
        if (sale) t.qty += Number(line.qty); else t.returned += Number(line.qty);
        t.net = t.net == null || !allocated.amounts ? null : t.net + sign * evidenceCents(allocated.amounts[n]);
        t.cost = t.cost == null || line.actualCost == null ? null : t.cost + sign * evidenceCents(line.actualCost);
        lines.set(key, t);
      });
    }
  const facts = new Map<string, BuffetSaleFact[]>(), openHeads = new Map<string, number>(), incomplete = new Set<string>();
  const unlinked = { heads: 0, revenue: [] as Array<string | null>, openHeads: 0 };
  for (const r of rows) {
    const own = (r.lines as Array<{ id: string; orderId: string; direct: boolean }>);
    if (!own.length) {
      // A cancelled line or bill is no sale; an unpaid one is only a promise.
      if (r.line_kind === "HEAD" && r.item_status !== "CANCELLED" && ["OPEN", "CLOSING"].includes(r.check_status)) {
        if (r.run_id) openHeads.set(r.run_id, (openHeads.get(r.run_id) ?? 0) + Number(r.qty)); else unlinked.openHeads += Number(r.qty);
      }
      continue;
    }
    for (const line of own) {
      const t = lines.get(line.id), net = !t || t.net == null || broken.has(line.orderId) ? null : evidenceDecimal(t.net);
      if (!r.run_id) { if (r.line_kind === "HEAD") unlinked.heads += (t?.qty ?? 0) - (t?.returned ?? 0); unlinked.revenue.push(net); continue; }
      if (net == null) incomplete.add(r.run_id);
      const list = facts.get(r.run_id) ?? [];
      list.push({ packageId: r.package_id, packageName: r.package_name, kind: r.line_kind, tierKind: r.tier_kind, costWeightBps: Number(r.cost_weight_bps), soldQty: t?.qty ?? 0, returnedQty: t?.returned ?? 0, netExVat: net,
        // No stock line on the order means the sale deducted nothing, which is a known zero.
        saleStockCost: line.direct ? "0" : t?.cost == null ? null : evidenceDecimal(t.cost) });
      facts.set(r.run_id, list);
    }
  }
  return { facts, openHeads, incomplete, unlinked };
}

async function readEvidence(c: PoolClient, tenantId: string, runIds: string[]) {
  const links: LinkRow[] = (await c.query(`SELECT l.*,l.movement_id::text AS movement_id,v.amount::text AS amount,u.name AS actor FROM bms_buffet_stock_links l
      LEFT JOIN bms_inventory_value_entries v ON v.tenant_id=l.tenant_id AND v.movement_id=l.movement_id LEFT JOIN users u ON u.id=l.created_by
      WHERE l.tenant_id=$1 AND l.run_id=ANY($2::uuid[]) ORDER BY l.created_at,l.id LIMIT 50001`, [tenantId, runIds])).rows
    .map(r => ({ id: r.id, runId: r.run_id, kind: r.kind, section: r.section, qty: Number(r.qty), amount: r.amount, sourceLinkId: r.source_link_id, sku: r.product_sku, name: r.product_name, size: r.size, unit: r.base_unit, movementId: r.movement_id,
      isRefill: r.is_refill, reason: r.reason, note: r.note, productionId: r.production_id, recipeVersion: r.recipe_version == null ? null : Number(r.recipe_version), actor: r.actor, createdAt: iso(r.created_at)! }));
  const entries: EntryRow[] = (await c.query(`SELECT e.*,e.qty::text AS qty,e.estimated_unit_cost::text AS estimated_unit_cost,u.name AS actor FROM bms_buffet_entries e LEFT JOIN users u ON u.id=e.recorded_by
      WHERE e.tenant_id=$1 AND e.run_id=ANY($2::uuid[]) ORDER BY e.occurred_at,e.id LIMIT 50001`, [tenantId, runIds])).rows
    .map(r => ({ id: r.id, runId: r.run_id, kind: r.kind, stockLinkId: r.stock_link_id, qty: r.qty, tierKind: r.tier_kind, estimatedUnitCost: r.estimated_unit_cost, itemName: r.item_name, unit: r.unit, recipeId: r.recipe_id,
      recipeVersion: r.recipe_version == null ? null : Number(r.recipe_version), occurredAt: iso(r.occurred_at)!, reason: r.reason, note: r.note, status: r.status, voidReason: r.void_reason, replacesId: r.replaces_id, actor: r.actor, value: null }));
  if (links.length > 50000 || entries.length > 50000) fail("REPORT_TOO_LARGE");
  for (const e of entries) e.value = reportedShare(e, links);
  return { links, entries };
}
const RUN_SELECT = `SELECT r.*,r.service_date::text AS service_date,l.name AS location_name,pv.result_snapshot->'perGuest'->>'ingredientCost' AS plan_cost,p.title AS plan_title,
    (SELECT jsonb_agg(jsonb_build_object('id',k.id,'name',k.name,'nameEn',k.name_en,'version',x.package_version) ORDER BY k.name) FROM bms_buffet_run_packages x JOIN bms_buffet_packages k ON k.tenant_id=x.tenant_id AND k.id=x.package_id WHERE x.tenant_id=r.tenant_id AND x.run_id=r.id) AS packages
  FROM bms_buffet_runs r JOIN bms_locations l ON l.tenant_id=r.tenant_id AND l.id=r.location_id LEFT JOIN bms_buffet_plans p ON p.tenant_id=r.tenant_id AND p.id=r.plan_id
  LEFT JOIN bms_buffet_plan_versions pv ON pv.tenant_id=r.tenant_id AND pv.plan_id=r.plan_id AND pv.version=r.plan_version`;
const mapRun = (r: any) => ({ id: r.id as string, locationId: r.location_id as string, locationName: r.location_name as string, serviceDate: r.service_date as string, title: r.title as string, status: r.status as string, version: Number(r.version),
  plannedGuests: r.planned_guests as number | null, planId: r.plan_id as string | null, planTitle: r.plan_title as string | null, planVersion: r.plan_version as number | null, openedAt: iso(r.opened_at)!, closedAt: iso(r.closed_at), finalizedAt: iso(r.finalized_at), voidReason: r.void_reason as string | null,
  packages: (r.packages ?? []) as Array<{ id: string; name: string; nameEn: string | null; version: number }> });
const planOf = (r: any) => r.plan_id ? { plannedGuests: r.planned_guests, ingredientPerGuest: r.plan_cost } : null;
const roundResult = (row: any, links: LinkRow[], entries: EntryRow[], sales: AdmissionSales) => summarizeBuffetRound({ links: links.filter(l => l.runId === row.id), entries: entries.filter(e => e.runId === row.id && e.status === "ACTIVE"),
  sales: sales.facts.get(row.id) ?? [], plan: planOf(row), salesIncomplete: sales.incomplete.has(row.id), openHeads: sales.openHeads.get(row.id) ?? 0 });

function normalizePeriod(args: any) {
  const from = realDate(args?.from, "from"), to = realDate(args?.to, "to"), days = (Date.parse(to) - Date.parse(from)) / 86_400_000;
  if (days < 0 || days > 366) throw new BuffetInputError("to");
  return { from, to, locationId: optionalUuid(args.locationId, "locationId"), packageId: optionalUuid(args.packageId, "packageId") };
}
export async function listBuffetRuns(tenantId: string, actorId: string, args: any) {
  return buffetTx(tenantId, null, async c => {
    const p = normalizePeriod(args), allowed = await allowedBranches(c, tenantId, actorId);
    if (p.locationId) await assertBranch(c, tenantId, actorId, p.locationId);
    const rows = (await c.query(`${RUN_SELECT} WHERE r.tenant_id=$1 AND r.service_date BETWEEN $2 AND $3 AND ($4::uuid IS NULL OR r.location_id=$4) AND ($5::uuid[] IS NULL OR r.location_id=ANY($5::uuid[]))
      AND ($6::uuid IS NULL OR EXISTS(SELECT 1 FROM bms_buffet_run_packages x WHERE x.tenant_id=r.tenant_id AND x.run_id=r.id AND x.package_id=$6)) ORDER BY r.service_date DESC,r.opened_at DESC,r.id LIMIT 201`,
    [tenantId, p.from, p.to, p.locationId, allowed, p.packageId])).rows;
    return { runs: rows.slice(0, 200).map(mapRun), truncated: rows.length > 200 };
  });
}
/** `seeCost` / `seeSales` follow the caller's permissions; hidden figures are null, never zero. */
export async function getBuffetRun(tenantId: string, actorId: string, runId: string, access: { seeCost: boolean; seeSales: boolean }) {
  return buffetTx(tenantId, null, async c => {
    const row = (await c.query(`${RUN_SELECT} WHERE r.tenant_id=$1 AND r.id=$2`, [tenantId, uuid(runId, "runId")])).rows[0];
    if (!row) fail("RUN_NOT_FOUND");
    await assertBranch(c, tenantId, actorId, row.location_id, true);
    const { links, entries } = await readEvidence(c, tenantId, [row.id]);
    const result: BuffetRoundResult | null = access.seeCost && access.seeSales ? roundResult(row, links, entries, await admissionSales(c, tenantId, { runIds: [row.id] })) : null;
    return { run: mapRun(row), links: access.seeCost ? links : links.map(l => ({ ...l, amount: null })), entries: access.seeCost ? entries : entries.map(e => ({ ...e, value: null, estimatedUnitCost: null })), result, costHidden: !access.seeCost };
  });
}

const milliQty = (n: bigint) => n % 1000n ? `${n / 1000n}.${String(n % 1000n).padStart(3, "0").replace(/0+$/, "")}` : String(n / 1000n);
type Rolled = ReturnType<typeof rollUp>;
type RoundLine = { guests: number; payingGuests: number; revenue: string | null; cost: string | null; contribution: string | null; waste: string | null; leftover: string | null; plannedCost: string | null; costAtActualGuests: string | null; variance: string | null; hasPlan: boolean; complete: boolean };
function rollUp(lines: RoundLine[]) {
  const sum = (pick: (l: RoundLine) => string | null, own = lines) => sumRounds(own.map(pick));
  const guests = lines.reduce((n, l) => n + l.guests, 0), paying = lines.reduce((n, l) => n + l.payingGuests, 0);
  const revenue = sum(l => l.revenue), cost = sum(l => l.cost), contribution = sum(l => l.contribution), planned = lines.filter(l => l.hasPlan);
  return { rounds: lines.length, completeRounds: lines.filter(l => l.complete).length, guests, payingGuests: paying, revenue, cost, contribution, waste: sum(l => l.waste), leftover: sum(l => l.leftover),
    revenuePerPayingGuest: perHead(revenue.total, paying), costPerGuest: perHead(cost.total, guests), contributionPerGuest: perHead(contribution.total, guests), foodCostPct: ratioPct(cost.total, revenue.total),
    plannedRounds: planned.length, plannedCost: sum(l => l.plannedCost, planned), costAtActualGuests: sum(l => l.costAtActualGuests, planned), variance: sum(l => l.variance, planned) };
}
/** Period report by service date. Estimates only appear in fields named planned / estimated. */
export async function buffetReport(tenantId: string, actorId: string, args: any) {
  return buffetTx(tenantId, null, async c => {
    const p = normalizePeriod(args), allowed = await allowedBranches(c, tenantId, actorId);
    if (p.locationId) await assertBranch(c, tenantId, actorId, p.locationId);
    const branches = p.locationId ? [p.locationId] : allowed;
    const rows = (await c.query(`${RUN_SELECT} WHERE r.tenant_id=$1 AND r.status<>'VOID' AND r.service_date BETWEEN $2 AND $3 AND ($4::uuid[] IS NULL OR r.location_id=ANY($4::uuid[]))
      AND ($5::uuid IS NULL OR EXISTS(SELECT 1 FROM bms_buffet_run_packages x WHERE x.tenant_id=r.tenant_id AND x.run_id=r.id AND x.package_id=$5)) ORDER BY r.service_date,r.opened_at,r.id LIMIT 1001`, [tenantId, p.from, p.to, branches, p.packageId])).rows;
    if (rows.length > 1000) fail("REPORT_TOO_LARGE");
    const ids = rows.map(r => r.id as string), { links, entries } = await readEvidence(c, tenantId, ids);
    const sales = await admissionSales(c, tenantId, { runIds: ids, unlinked: { from: p.from, to: p.to, locationIds: branches, timezone: await resolveStoreTimezone(tenantId), packageId: p.packageId } });
    const rounds = rows.map(row => ({ run: mapRun(row), result: roundResult(row, links, entries, sales) }));
    const line = (r: typeof rounds[number]): RoundLine => {
      const x = r.result;
      if (p.packageId) {
        // One package of a shared round: revenue is its own, cost is its allocated share. Waste and plan are not split.
        const own = x.packages.find(k => k.packageId === p.packageId);
        return { guests: own?.guests ?? 0, payingGuests: own?.guests ?? 0, revenue: own ? own.revenueExVat : "0.00", cost: own ? own.allocatedCost : x.actual.sharedCost == null ? null : "0.00", contribution: own ? own.contribution : null,
          waste: null, leftover: null, plannedCost: null, costAtActualGuests: null, variance: null, hasPlan: false, complete: x.status === "COMPLETE" };
      }
      return { guests: x.guests.total, payingGuests: x.guests.pos, revenue: x.revenue.totalExVat, cost: x.actual.cost, contribution: x.actual.contribution, waste: x.waste.total, leftover: x.waste.leftover,
        plannedCost: x.plan?.plannedCost ?? null, costAtActualGuests: x.plan?.costAtActualGuests ?? null, variance: x.plan?.costVariance ?? null, hasPlan: !!x.plan, complete: x.status === "COMPLETE" };
    };
    const group = (key: (r: typeof rounds[number]) => string, label: (r: typeof rounds[number]) => string) => {
      const map = new Map<string, { label: string; lines: RoundLine[] }>();
      for (const r of rounds) { const k = key(r), g = map.get(k) ?? { label: label(r), lines: [] }; g.lines.push(line(r)); map.set(k, g); }
      return [...map].map(([k, g]): { key: string; label: string } & Rolled => ({ key: k, label: g.label, ...rollUp(g.lines) }));
    };
    const packages = new Map<string, { name: string; guests: number; revenue: Array<string | null>; cost: Array<string | null> }>();
    for (const r of rounds) for (const k of r.result.packages) {
      const g = packages.get(k.packageId) ?? { name: k.name, guests: 0, revenue: [], cost: [] };
      g.guests += k.guests; g.revenue.push(k.revenueExVat); g.cost.push(k.allocatedCost); packages.set(k.packageId, g);
    }
    // Quantities in different units are never added together.
    const rank = (kinds: string[]) => {
      const map = new Map<string, { name: string; unit: string; times: number; milli: bigint; values: Array<string | null> }>();
      const push = (name: string, unit: string, qty: string, value: string | null) => { const k = JSON.stringify([name, unit]), g = map.get(k) ?? { name, unit, times: 0, milli: 0n, values: [] }, [a, b = ""] = qty.split(".");
        g.times++; g.milli += BigInt(a) * 1000n + BigInt(b.padEnd(3, "0")); g.values.push(value); map.set(k, g); };
      for (const e of entries) if (e.status === "ACTIVE" && kinds.includes(e.kind)) push(e.itemName, e.unit, e.qty, e.value);
      if (kinds.includes("REFILL")) for (const l of links) if (l.kind === "ISSUE" && l.isRefill) push(l.name, l.unit, String(l.qty), l.amount);
      return [...map.values()].map(g => ({ name: g.name, unit: g.unit, times: g.times, qty: milliQty(g.milli), value: sumRounds(g.values) }));
    };
    const byTimes = (a: { times: number; name: string }, b: { times: number; name: string }) => b.times - a.times || a.name.localeCompare(b.name);
    const issues = [...new Set([...rounds.flatMap(r => r.result.issues), ...(sales.unlinked.heads || sales.unlinked.openHeads || sales.unlinked.revenue.length ? ["SALES_WITHOUT_ROUND"] : [])])].sort();
    return { period: { from: p.from, to: p.to }, locationId: p.locationId, packageId: p.packageId, totals: rollUp(rounds.map(line)), issues,
      byDay: group(r => r.run.serviceDate, r => r.run.serviceDate), byMonth: group(r => r.run.serviceDate.slice(0, 7), r => r.run.serviceDate.slice(0, 7)), byBranch: group(r => r.run.locationId, r => r.run.locationName),
      byPackage: [...packages].map(([id, g]) => { const revenue = sumRounds(g.revenue), cost = sumRounds(g.cost); return { packageId: id, name: g.name, guests: g.guests, revenue, allocatedCost: cost, contribution: subtract(revenue.total, cost.total), foodCostPct: ratioPct(cost.total, revenue.total) }; }),
      rounds: rounds.map(r => ({ run: r.run, status: r.result.status, issues: r.result.issues, ...line(r), costPerGuest: r.result.actual.costPerGuest, foodCostPct: r.result.actual.foodCostPct })),
      refills: rank(["REFILL"]).sort(byTimes).slice(0, 20), leftovers: rank(["LEFTOVER"]).sort(byTimes).slice(0, 20), waste: rank(["WASTE"]).sort(byTimes).slice(0, 20),
      unlinkedSales: { heads: sales.unlinked.heads, openHeads: sales.unlinked.openHeads, revenue: sumRounds(sales.unlinked.revenue) },
      basis: { dates: "SERVICE_DATE", revenue: "PAID_LESS_RETURNS_EX_VAT", cost: "ISSUED_LESS_RETURNED_PLUS_STOCK_WASTE", packageCost: "GUESTS_TIMES_WEIGHT" } };
  });
}
