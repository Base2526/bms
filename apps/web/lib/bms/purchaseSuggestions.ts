import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { getClient } from "@/lib/db";
import { beginTenantTx } from "./tenant";
import { queryInTenantTx } from "./tenantQuery";
import { allowedLocationIdsForUser } from "./locations";
import { getInventoryIntelligence, getInventoryIntelligenceInTx, listUnallocatedIncoming, type InventoryIntelligenceItem } from "./inventoryIntelligence";
import { createPurchaseOrderInTx, type PoItemInput } from "./purchase";

type Mapping = {
  supplierSku: string;
  unitCost: number;
  minOrderQty: number;
  packQty: number;
  baseUnit: string;
};
type Chosen = { sku: string; size: string; qty: number; reason?: string | null };
type PreviewLine = { evidence: InventoryIntelligenceItem; mapping: Mapping; qty: number; reason: string | null };

function hash(value: unknown): string {
  const canonical = (input: unknown): unknown => Array.isArray(input)
    ? input.map(canonical)
    : input && typeof input === "object"
      ? Object.fromEntries(Object.entries(input).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonical(item)]))
      : input;
  return createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
}

async function assertBranch(tenantId: string, actorId: string, locationId: string): Promise<void> {
  const allowed = await allowedLocationIdsForUser(tenantId, actorId);
  if (allowed && !allowed.includes(locationId)) throw new Error("BRANCH_FORBIDDEN");
}

async function readMappingInTx(client: PoolClient, tenantId: string, supplierId: string, sku: string, size: string): Promise<Mapping | null> {
  const result = await client.query<any>(
    `SELECT sp.supplier_sku,sp.last_unit_cost,sp.min_order_qty,sp.pack_qty,policy.base_unit
       FROM bms_supplier_products sp
       JOIN bms_products p ON p.tenant_id=sp.tenant_id AND p.sku=sp.product_sku AND p.active
       JOIN bms_product_stock_policies policy ON policy.tenant_id=p.tenant_id AND policy.product_sku=p.sku
      WHERE sp.tenant_id=$1 AND sp.supplier_id=$2 AND sp.product_sku=$3 AND sp.size=$4
        AND sp.active AND policy.stock_policy='DIRECT'`,
    [tenantId, supplierId, sku, size]
  );
  const row = result.rows[0];
  if (!row || row.last_unit_cost == null || Number(row.pack_qty) !== 1) return null;
  return {
    supplierSku: String(row.supplier_sku), unitCost: Number(row.last_unit_cost),
    minOrderQty: Number(row.min_order_qty), packQty: Number(row.pack_qty), baseUnit: String(row.base_unit),
  };
}

async function readMapping(tenantId: string, supplierId: string, sku: string, size: string): Promise<Mapping | null> {
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId);
    const result = await readMappingInTx(client, tenantId, supplierId, sku, size);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function readEvidence(tenantId: string, locationId: string, sku: string, size: string, client?: PoolClient): Promise<InventoryIntelligenceItem | null> {
  const args = { tenantId, locationId, sku, size, limit: 1, includeUnallocated: false };
  const result = client ? await getInventoryIntelligenceInTx(args, client) : await getInventoryIntelligence(args);
  return result.items.find(item => item.locationId === locationId && item.sku === sku && item.size === size) ?? null;
}

export async function listPoSuggestionCandidates(input: { tenantId: string; actorId: string; locationId: string; supplierId: string }) {
  await assertBranch(input.tenantId, input.actorId, input.locationId);
  const client = await getClient();
  try {
    await beginTenantTx(client, input.tenantId);
    const supplier = await client.query(`SELECT 1 FROM bms_suppliers WHERE tenant_id=$1 AND id=$2`, [input.tenantId, input.supplierId]);
    const branch = await client.query(`SELECT 1 FROM bms_locations WHERE tenant_id=$1 AND id=$2 AND active`, [input.tenantId, input.locationId]);
    await client.query("COMMIT");
    if (!supplier.rowCount || !branch.rowCount) throw new Error("SUPPLIER_OR_BRANCH_NOT_FOUND");
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    throw error;
  } finally { client.release(); }
  const forecast = await getInventoryIntelligence({ tenantId: input.tenantId, locationId: input.locationId, limit: 100, includeUnallocated: false });
  // An ordinary PO names no branch, so it cannot be subtracted here, but the buyer must see it.
  const openPo = new Map((await listUnallocatedIncoming(input.tenantId)).map(row => [JSON.stringify([row.sku, row.size]), row.qty]));
  const candidates = await Promise.all(forecast.purchaseSuggestions.map(async evidence => {
    const mapping = await readMapping(input.tenantId, input.supplierId, evidence.sku, evidence.size);
    return { evidence, mapping, openPoWithoutBranch: openPo.get(JSON.stringify([evidence.sku, evidence.size])) ?? 0, eligible: mapping !== null, reason: mapping ? null : "MISSING_VERIFIED_SUPPLIER_COST_OR_UNIT" };
  }));
  return { generatedAt: forecast.verifiedAt, dataQuality: forecast.dataQuality, truncated: forecast.truncated, candidates };
}

export async function createPoSuggestionPreview(input: {
  tenantId: string; actorId: string; locationId: string; supplierId: string; items: Chosen[];
}) {
  await assertBranch(input.tenantId, input.actorId, input.locationId);
  if (!Array.isArray(input.items) || input.items.length < 1 || input.items.length > 20) throw new Error("INVALID_ITEMS");
  const seen = new Set<string>();
  const lines: PreviewLine[] = [];
  for (const item of input.items) {
    const sku = String(item.sku ?? "").trim();
    const size = String(item.size ?? "").trim();
    const key = JSON.stringify([sku, size]);
    if (!sku || !size || seen.has(key) || !Number.isSafeInteger(item.qty) || item.qty <= 0 || item.qty > 100000) throw new Error("INVALID_ITEMS");
    seen.add(key);
    const [evidence, mapping] = await Promise.all([
      readEvidence(input.tenantId, input.locationId, sku, size),
      readMapping(input.tenantId, input.supplierId, sku, size),
    ]);
    if (!evidence || evidence.suggestedQty <= 0 || !mapping) throw new Error("MISSING_VERIFIED_EVIDENCE");
    if (item.qty < mapping.minOrderQty) throw new Error("BELOW_MOQ");
    const reason = typeof item.reason === "string" ? item.reason.trim().slice(0, 500) : null;
    if (Math.abs(item.qty - evidence.suggestedQty) > Math.max(1, evidence.suggestedQty * 0.5) && !reason) throw new Error("REASON_REQUIRED");
    lines.push({ evidence, mapping, qty: item.qty, reason });
  }
  const evidenceHash = hash(lines);
  const client = await getClient();
  try {
    await beginTenantTx(client, input.tenantId, { editorId: input.actorId });
    const created = await client.query<{ id: string; expires_at: Date }>(
      `INSERT INTO bms_purchase_suggestion_previews(tenant_id,actor_id,location_id,supplier_id,items,evidence_hash)
       VALUES($1,$2,$3,$4,$5::jsonb,$6) RETURNING id,expires_at`,
      [input.tenantId, input.actorId, input.locationId, input.supplierId, JSON.stringify(lines), evidenceHash]
    );
    await client.query("COMMIT");
    return { id: created.rows[0].id, expiresAt: created.rows[0].expires_at.toISOString(), evidenceHash,
      total: lines.reduce((sum, line) => sum + line.qty * line.mapping.unitCost, 0), items: lines };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
}

export async function confirmPoSuggestionPreview(input: { tenantId: string; actorId: string; previewId: string; confirmed: boolean }) {
  if (!input.confirmed) return { status: "CONFIRMATION_REQUIRED", poId: null };
  const client = await getClient();
  try {
    await beginTenantTx(client, input.tenantId, { editorId: input.actorId, serializable: true });
    const found = await client.query<any>(
      `SELECT id,location_id,supplier_id,items,evidence_hash,status,po_id,expires_at
         FROM bms_purchase_suggestion_previews WHERE tenant_id=$1 AND id=$2 AND actor_id=$3 FOR UPDATE`,
      [input.tenantId, input.previewId, input.actorId]
    );
    const preview = found.rows[0];
    if (!preview) { await client.query("ROLLBACK"); return { status: "NOT_FOUND", poId: null }; }
    await assertBranch(input.tenantId, input.actorId, preview.location_id);
    const currentScope = await client.query<{ restricted: boolean; allowed: boolean }>(
      `SELECT EXISTS(SELECT 1 FROM bms_user_allowed_locations WHERE tenant_id=$1 AND user_id=$2) AS restricted,
        EXISTS(SELECT 1 FROM bms_user_allowed_locations
          WHERE tenant_id=$1 AND user_id=$2 AND location_id=$3) AS allowed`,
      [input.tenantId, input.actorId, preview.location_id]);
    if (!currentScope.rows[0] || (currentScope.rows[0].restricted && !currentScope.rows[0].allowed))
      throw new Error("BRANCH_FORBIDDEN");
    if (preview.status === "CONFIRMED") { await client.query("COMMIT"); return { status: "CREATED", poId: preview.po_id, replayed: true }; }
    if (new Date(preview.expires_at).getTime() <= Date.now()) { await client.query("ROLLBACK"); return { status: "EXPIRED", poId: null }; }
    const branch = await client.query(`SELECT 1 FROM bms_locations
      WHERE tenant_id=$1 AND id=$2 AND active FOR SHARE`, [input.tenantId, preview.location_id]);
    if (!branch.rowCount) { await client.query("ROLLBACK"); return { status: "STALE", poId: null }; }
    const lines = preview.items as PreviewLine[];
    if (hash(lines) !== preview.evidence_hash || lines.length < 1 || lines.length > 20) { await client.query("ROLLBACK"); return { status: "STALE", poId: null }; }
    for (const line of lines) {
      const current = await readEvidence(input.tenantId, preview.location_id, line.evidence.sku, line.evidence.size, client);
      const mapping = await readMappingInTx(client, input.tenantId, preview.supplier_id, line.evidence.sku, line.evidence.size);
      const stock = await client.query<any>(
        `SELECT current_stock,reserved_stock,quarantine_stock FROM bms_inventory
          WHERE tenant_id=$1 AND location_id=$2 AND product_sku=$3 AND size=$4 FOR SHARE`,
        [input.tenantId, preview.location_id, line.evidence.sku, line.evidence.size]
      );
      if (!current || hash(current) !== hash(line.evidence) || hash(mapping) !== hash(line.mapping) ||
          !stock.rowCount || Number(stock.rows[0].current_stock) !== line.evidence.currentStock ||
          Number(stock.rows[0].reserved_stock) !== line.evidence.reservedStock ||
          Number(stock.rows[0].quarantine_stock) !== line.evidence.quarantineStock) {
        await client.query("ROLLBACK"); return { status: "STALE", poId: null };
      }
    }
    const poItems: PoItemInput[] = lines.map(line => ({
      sku: line.evidence.sku, size: line.evidence.size, qty: line.qty,
      unitCost: line.mapping.unitCost, supplierSku: line.mapping.supplierSku,
      packQty: 1, minOrderQty: line.mapping.minOrderQty, leadTimeDays: line.evidence.leadTimeDays,
    }));
    const result = await createPurchaseOrderInTx(client, {
      tenantId: input.tenantId, supplierId: preview.supplier_id, items: poItems,
      requestId: `suggestion:${preview.id}`,
      note: `Suggested purchase for branch ${preview.location_id}; preview ${preview.id}. No automatic receiving.`,
    });
    if (result.status !== "CREATED") { await client.query("ROLLBACK"); return { status: result.status, poId: null }; }
    await client.query(`UPDATE bms_purchase_suggestion_previews SET status='CONFIRMED',po_id=$3
      WHERE tenant_id=$1 AND id=$2`, [input.tenantId, preview.id, result.poId]);
    await client.query(`INSERT INTO bms_audit_log(tenant_id,actor,action,target,meta)
      VALUES($1,$2,'purchase.suggestion_confirm',$3,$4::jsonb)`, [input.tenantId, input.actorId, result.poId,
      JSON.stringify({ previewId: preview.id, locationId: preview.location_id, supplierId: preview.supplier_id, total: result.total })]);
    await client.query("COMMIT");
    return { status: "CREATED", poId: result.poId, replayed: false };
  } catch (error: any) {
    try { await client.query("ROLLBACK"); } catch {}
    if (error?.code !== "40001") throw error;
  } finally { client.release(); }
  // Lost a race. If the winner was this same preview (double click, retried request), its order is the answer.
  const winner = await queryInTenantTx<{ po_id: string }>(input.tenantId,
    `SELECT po_id FROM bms_purchase_suggestion_previews WHERE tenant_id=$1 AND id=$2 AND actor_id=$3 AND status='CONFIRMED'`,
    [input.tenantId, input.previewId, input.actorId]);
  return winner.rows[0] ? { status: "CREATED", poId: winner.rows[0].po_id, replayed: true } : { status: "STALE", poId: null };
}
