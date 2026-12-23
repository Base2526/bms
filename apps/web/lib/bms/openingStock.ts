// Opening stock (10.177): the balance a shop already has on the day it starts using BMS.
//
// Separate from product import (which never moves stock) and from a stock count (which corrects
// a balance BMS already knows). One document per branch and cut-off date; every line posts a
// STOCK_IN movement through the same ledger as a receipt, in one transaction, or nothing does.
//
// A variant can be opened once per branch, and only while it has no movement there. After that
// the ledger is the truth and a difference belongs in a stock count.
import type { PoolClient } from "pg";
import { getClient } from "@/lib/db";
import { insertAuditInTx } from "./audit";
import { insertWithDailyDocNo } from "./dailyDocNo";
import { IdempotencyConflictError } from "./idempotencyErrors";
import { inventoryIdempotency, replayInventoryResult, storeInventoryResult } from "./inventoryIdempotency";
import { receiveLotInTx, validateTransferLotReceiptInTx } from "./lots";
import { recordMovement } from "./movements";
import {
  isIsoDate, normalizeOpeningLine, OPENING_STOCK_MAX_LINES, OPENING_STOCK_MAX_QTY,
  type NormalizedOpeningLine, type OpeningStockLineInput,
} from "./openingStockTemplate";
import { markRestockSubscriptionsReady } from "./restockSubscriptions";
import { beginTenantTx } from "./tenant";
import { resolveStoreTimezone } from "./storeLocale";
import { queryInTenantTx } from "./tenantQuery";

export type OpeningLineIssue =
  | "SKU_REQUIRED" | "QTY_INVALID" | "PRODUCT_NOT_FOUND" | "VARIANT_REQUIRED" | "VARIANT_NOT_FOUND"
  | "SERIAL_NOT_SUPPORTED" | "NOT_DIRECT_STOCK" | "LOT_REQUIRED" | "EXPIRY_REQUIRED" | "EXPIRY_INVALID"
  | "LOT_TOO_LONG" | "DUPLICATE_LINE" | "ALREADY_HAS_HISTORY" | "LOT_REVIEW_REQUIRED";

export type OpeningLineCheck = NormalizedOpeningLine & {
  line: number;
  productName: string | null;
  baseUnit: string | null;
  issue: OpeningLineIssue | null;
};

export type OpeningStockRequest = {
  tenantId: string;
  locationId: string;
  cutoffDate: string;
  evidence: string;
  lines: OpeningStockLineInput[];
  actorUserId: string;
  allowedLocationIds: string[] | null;
};

type HeaderReason = "LOCATION_NOT_FOUND" | "BRANCH_FORBIDDEN" | "CUTOFF_INVALID" | "CUTOFF_IN_FUTURE"
  | "EVIDENCE_REQUIRED" | "NO_LINES" | "TOO_MANY_LINES" | "IDEMPOTENCY_KEY_REQUIRED";

export type OpeningPreviewResult =
  | { status: "INVALID"; reason: HeaderReason }
  | { status: "CHECKED"; ready: boolean; lines: OpeningLineCheck[]; units: number };

export type OpeningPostResult =
  | { status: "INVALID"; reason: HeaderReason }
  | { status: "LINES_REJECTED"; lines: OpeningLineCheck[] }
  | { status: "IDEMPOTENCY_CONFLICT" }
  | { status: "POSTED"; documentId: string; openingNo: string; lineCount: number; units: number; replayed?: boolean };

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function headerReason(input: OpeningStockRequest): HeaderReason | null {
  if (!UUID.test(input.locationId)) return "LOCATION_NOT_FOUND";
  if (input.allowedLocationIds && !input.allowedLocationIds.includes(input.locationId)) return "BRANCH_FORBIDDEN";
  if (!isIsoDate(input.cutoffDate)) return "CUTOFF_INVALID";
  const evidence = input.evidence.trim();
  if (evidence.length < 3 || evidence.length > 500) return "EVIDENCE_REQUIRED";
  if (!Array.isArray(input.lines) || input.lines.length === 0) return "NO_LINES";
  return input.lines.length > OPENING_STOCK_MAX_LINES ? "TOO_MANY_LINES" : null;
}

async function branchReasonInTx(client: PoolClient, input: OpeningStockRequest): Promise<HeaderReason | null> {
  const found = await client.query<{ future: boolean }>(
    `SELECT $3::date > (now() AT TIME ZONE $4)::date AS future
       FROM bms_locations WHERE tenant_id = $1 AND id = $2 AND active`,
    [input.tenantId, input.locationId, input.cutoffDate, await resolveStoreTimezone(input.tenantId)]);
  if (!found.rows[0]) return "LOCATION_NOT_FOUND";
  return found.rows[0].future ? "CUTOFF_IN_FUTURE" : null;
}

type ProductFacts = {
  sku: string; name: string; base_unit: string; stock_policy: string; serial_tracked: boolean;
  is_bundle: boolean; lot_tracking: boolean; expiry_tracking: boolean; variants: string[];
};

/** `lock` = posting: hold each balance row first, so a sale or receipt cannot slip in between. */
async function checkLinesInTx(client: PoolClient, input: OpeningStockRequest, lock: boolean): Promise<OpeningLineCheck[]> {
  const lines = input.lines.map(normalizeOpeningLine);
  const skus = [...new Set(lines.map((line) => line.sku).filter(Boolean))];
  const facts = await client.query<ProductFacts>(
    `SELECT p.sku, p.name, p.serial_tracked, p.is_bundle,
            COALESCE(policy.base_unit, 'PIECE') AS base_unit,
            COALESCE(policy.stock_policy, CASE WHEN p.is_bundle THEN 'BUNDLE' ELSE 'DIRECT' END) AS stock_policy,
            COALESCE(policy.lot_tracking, FALSE) AS lot_tracking,
            COALESCE(policy.expiry_tracking, FALSE) AS expiry_tracking,
            ARRAY(SELECT v.code FROM bms_product_variants v
                   WHERE v.tenant_id = p.tenant_id AND v.product_sku = p.sku AND v.active) AS variants
       FROM bms_products p
       LEFT JOIN bms_product_stock_policies policy
         ON policy.tenant_id = p.tenant_id AND policy.product_sku = p.sku
      WHERE p.tenant_id = $1 AND p.sku = ANY($2::text[])`,
    [input.tenantId, skus]);
  const bySku = new Map(facts.rows.map((row) => [row.sku, row]));

  const checked = lines.map((line, index): OpeningLineCheck => {
    const product = bySku.get(line.sku);
    const size = matchVariant(line.size, product?.variants ?? []);
    const result = {
      ...line, size, line: index + 1, productName: product?.name ?? null, baseUnit: product?.base_unit ?? null,
    };
    return { ...result, issue: lineIssue(result, product) };
  });

  // Same variant twice only makes sense as two different lots.
  const seen = new Set<string>();
  for (const line of checked) {
    if (line.issue) continue;
    const key = JSON.stringify([line.sku, line.size, line.lotNo]);
    const variant = JSON.stringify([line.sku, line.size, "*"]);
    if (seen.has(key) || (line.lotNo === null && seen.has(variant))
      || seen.has(JSON.stringify([line.sku, line.size, null]))) line.issue = "DUPLICATE_LINE";
    seen.add(key);
    seen.add(variant);
  }

  const variants = [...new Map(checked.filter((line) => !line.issue)
    .map((line) => [JSON.stringify([line.sku, line.size]), [line.sku, line.size] as const])).values()]
    .sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
  const scope = [input.tenantId, input.locationId, variants.map((v) => v[0]), variants.map((v) => v[1])];
  if (lock && variants.length) {
    await client.query(
      `INSERT INTO bms_inventory (tenant_id, location_id, product_sku, size, current_stock, reserved_stock)
       SELECT $1, $2, v.sku, v.size, 0, 0 FROM unnest($3::text[], $4::text[]) AS v(sku, size)
        ORDER BY v.sku, v.size
       ON CONFLICT (tenant_id, location_id, product_sku, size) DO NOTHING`, scope);
    await client.query(
      `SELECT 1 FROM bms_inventory i JOIN unnest($3::text[], $4::text[]) AS v(sku, size)
          ON v.sku = i.product_sku AND v.size = i.size
        WHERE i.tenant_id = $1 AND i.location_id = $2
        ORDER BY i.product_sku, i.size FOR UPDATE OF i`, scope);
  }
  const used = await client.query<{ sku: string; size: string }>(
    `SELECT v.sku, v.size FROM unnest($3::text[], $4::text[]) AS v(sku, size)
      WHERE EXISTS (SELECT 1 FROM bms_stock_movements m
                     WHERE m.tenant_id = $1 AND m.location_id = $2 AND m.product_sku = v.sku AND upper(m.size) = upper(v.size))
         OR EXISTS (SELECT 1 FROM bms_inventory i
                     WHERE i.tenant_id = $1 AND i.location_id = $2 AND i.product_sku = v.sku AND upper(i.size) = upper(v.size)
                       AND (i.current_stock <> 0 OR i.reserved_stock <> 0 OR i.quarantine_stock <> 0))
         OR EXISTS (SELECT 1 FROM bms_inventory_lots l
                     WHERE l.tenant_id = $1 AND l.location_id = $2 AND l.product_sku = v.sku AND upper(l.size) = upper(v.size)
                       AND l.qty <> 0)`, scope);
  const history = new Set(used.rows.map((row) => JSON.stringify([row.sku, row.size])));
  for (const line of checked) {
    if (!line.issue && history.has(JSON.stringify([line.sku, line.size]))) line.issue = "ALREADY_HAS_HISTORY";
  }
  return checked;
}

/**
 * The catalog's own spelling ("60 ml"), never an upper-cased copy: the register and receiving
 * look the balance up by the exact code, so another spelling would be stock nobody can sell.
 */
function matchVariant(typed: string, codes: readonly string[]): string {
  if (!typed) return codes.length === 1 ? codes[0] : "";
  if (codes.includes(typed)) return typed;
  const alike = codes.filter((code) => code.toUpperCase() === typed.toUpperCase());
  return alike.length === 1 ? alike[0] : typed;
}

function lineIssue(line: NormalizedOpeningLine, product: ProductFacts | undefined): OpeningLineIssue | null {
  if (!line.sku) return "SKU_REQUIRED";
  if (!product) return "PRODUCT_NOT_FOUND";
  if (product.serial_tracked || product.stock_policy === "SERIALIZED") return "SERIAL_NOT_SUPPORTED";
  if (product.is_bundle || ["BUNDLE", "RECIPE", "NON_STOCK"].includes(product.stock_policy)) return "NOT_DIRECT_STOCK";
  if (!line.size) return "VARIANT_REQUIRED";
  if (!product.variants.includes(line.size)) return "VARIANT_NOT_FOUND";
  if (!Number.isSafeInteger(line.qty) || line.qty < 1 || line.qty > OPENING_STOCK_MAX_QTY) return "QTY_INVALID";
  if (line.lotNo && line.lotNo.length > 120) return "LOT_TOO_LONG";
  if ((product.lot_tracking || product.expiry_tracking || line.expiryDate) && !line.lotNo) return "LOT_REQUIRED";
  if (product.expiry_tracking && !line.expiryDate) return "EXPIRY_REQUIRED";
  return line.expiryDate && !isIsoDate(line.expiryDate) ? "EXPIRY_INVALID" : null;
}

const unitsOf = (lines: readonly { qty: number }[]) => lines.reduce((sum, line) => sum + line.qty, 0);

/** Read only: tells the shop which rows would be refused before anything is written. */
export async function previewOpeningStock(input: OpeningStockRequest): Promise<OpeningPreviewResult> {
  const reason = headerReason(input);
  if (reason) return { status: "INVALID", reason };
  const client = await getClient();
  try {
    await beginTenantTx(client, input.tenantId);
    const branchReason = await branchReasonInTx(client, input);
    if (branchReason) return { status: "INVALID", reason: branchReason };
    const lines = await checkLinesInTx(client, input, false);
    return {
      status: "CHECKED", ready: lines.every((line) => !line.issue), lines,
      units: unitsOf(lines.filter((line) => !line.issue)),
    };
  } finally {
    await client.query("ROLLBACK").catch(() => {});
    client.release();
  }
}

export async function postOpeningStock(
  input: OpeningStockRequest & { idempotencyKey: string | null; actor: string },
): Promise<OpeningPostResult> {
  const reason = headerReason(input);
  if (reason) return { status: "INVALID", reason };
  const key = input.idempotencyKey?.trim() ?? "";
  if (key.length < 8 || key.length > 200) return { status: "INVALID", reason: "IDEMPOTENCY_KEY_REQUIRED" };
  const evidence = input.evidence.trim();
  const request = inventoryIdempotency("opening.post", key, {
    locationId: input.locationId.toLowerCase(), cutoffDate: input.cutoffDate, evidence,
    // JSON has no NaN, so an unreadable quantity must still change the fingerprint.
    lines: input.lines.map(normalizeOpeningLine).map((line) => ({ ...line, qty: String(line.qty) })),
  });

  const client = await getClient();
  let posted: OpeningLineCheck[] = [];
  let result: OpeningPostResult;
  try {
    await beginTenantTx(client, input.tenantId, { editorId: input.actorUserId });
    const prior = await replayInventoryResult<Extract<OpeningPostResult, { status: "POSTED" }>>(client, input.tenantId, request);
    if (prior) {
      await client.query("COMMIT");
      return { ...prior, replayed: true };
    }
    const branchReason = await branchReasonInTx(client, input);
    if (branchReason) {
      await client.query("ROLLBACK");
      return { status: "INVALID", reason: branchReason };
    }
    const lines = await checkLinesInTx(client, input, true);
    if (lines.some((line) => line.issue)) {
      await client.query("ROLLBACK");
      return { status: "LINES_REJECTED", lines };
    }

    const { documentId, openingNo } = await insertWithDailyDocNo(
      client, { tenantId: input.tenantId, table: "bms_opening_stock_documents", prefix: "OPN" },
      async (docNo) => {
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO bms_opening_stock_documents (tenant_id, opening_no, location_id, cutoff_date, evidence, created_by)
           VALUES ($1, $2, $3, $4::date, $5, $6) RETURNING id`,
          [input.tenantId, docNo, input.locationId, input.cutoffDate, evidence, input.actorUserId]);
        return { documentId: inserted.rows[0].id, openingNo: docNo };
      });

    for (const line of lines) {
      const variant = { tenantId: input.tenantId, locationId: input.locationId, productSku: line.sku, size: line.size };
      await client.query(
        `UPDATE bms_inventory SET current_stock = current_stock + $5, updated_at = now()
          WHERE tenant_id = $1 AND location_id = $2 AND product_sku = $3 AND size = $4`,
        [input.tenantId, input.locationId, line.sku, line.size, line.qty]);
      const lotProblem = await validateTransferLotReceiptInTx(client, {
        ...variant, receivedQty: line.qty,
        lots: line.lotNo ? [{ lot_no: line.lotNo, expiry_date: line.expiryDate, qty: line.qty }] : [],
      });
      if (lotProblem) {
        await client.query("ROLLBACK");
        return { status: "LINES_REJECTED", lines: lines.map((row) => row === line ? { ...row, issue: "LOT_REVIEW_REQUIRED" } : row) };
      }
      if (line.lotNo) {
        // No cost here: opening value is confirmed separately with its own evidence.
        await receiveLotInTx(client, { ...variant, lotNo: line.lotNo, qty: line.qty, expiryDate: line.expiryDate });
      }
      const movementId = await recordMovement(client, {
        tenantId: input.tenantId, locationId: input.locationId, sku: line.sku, size: line.size,
        type: "STOCK_IN", qty: line.qty, note: `OPENING:${openingNo}`, actor: input.actor,
      });
      await client.query(
        `INSERT INTO bms_opening_stock_lines
           (tenant_id, document_id, location_id, product_sku, size, base_unit, qty, lot_no, expiry_date, movement_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::date, $10)`,
        [input.tenantId, documentId, input.locationId, line.sku, line.size, line.baseUnit, line.qty,
          line.lotNo, line.expiryDate, movementId]);
    }

    result = { status: "POSTED", documentId, openingNo, lineCount: lines.length, units: unitsOf(lines) };
    await insertAuditInTx(client, {
      tenantId: input.tenantId, actor: input.actor, actorKind: "STAFF", actorUserId: input.actorUserId,
      action: "inventory.opening.post", target: documentId, targetKind: "INVENTORY", source: "OPENING_STOCK_SERVICE",
      meta: { openingNo, locationId: input.locationId, cutoffDate: input.cutoffDate, lineCount: lines.length, units: result.units },
    });
    await storeInventoryResult(client, input.tenantId, request, result);
    await client.query("COMMIT");
    posted = lines;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    if (error instanceof IdempotencyConflictError) return { status: "IDEMPOTENCY_CONFLICT" };
    throw error;
  } finally {
    client.release();
  }

  for (const [sku, size] of new Map(posted.map((line) => [JSON.stringify([line.sku, line.size]), [line.sku, line.size]])).values()) {
    try {
      await markRestockSubscriptionsReady(input.tenantId, sku, size);
    } catch (error) {
      console.error("[BMS] restock ready hook failed after opening stock:", error);
    }
  }
  return result;
}

export type OpeningDocument = {
  id: string; openingNo: string; locationId: string; locationName: string; cutoffDate: string;
  evidence: string; createdByName: string | null; createdAt: string; lineCount: number; units: number;
};

export async function listOpeningDocuments(tenantId: string, allowedLocationIds: string[] | null): Promise<OpeningDocument[]> {
  const found = await queryInTenantTx<any>(tenantId,
    `SELECT d.id, d.opening_no, d.location_id, l.name AS location_name, d.cutoff_date::text AS cutoff_date,
            d.evidence, u.name AS created_by_name, d.created_at, lines.count, lines.units
       FROM bms_opening_stock_documents d
       JOIN bms_locations l ON l.tenant_id = d.tenant_id AND l.id = d.location_id
       LEFT JOIN users u ON u.id = d.created_by
       CROSS JOIN LATERAL (SELECT COUNT(*)::int AS count, COALESCE(SUM(qty), 0)::bigint AS units
                             FROM bms_opening_stock_lines WHERE tenant_id = d.tenant_id AND document_id = d.id) lines
      WHERE d.tenant_id = $1 AND ($2::uuid[] IS NULL OR d.location_id = ANY($2::uuid[]))
      ORDER BY d.created_at DESC, d.opening_no DESC LIMIT 100`, [tenantId, allowedLocationIds]);
  return found.rows.map((row) => ({
    id: row.id, openingNo: row.opening_no, locationId: row.location_id, locationName: row.location_name,
    cutoffDate: row.cutoff_date, evidence: row.evidence, createdByName: row.created_by_name ?? null,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    lineCount: Number(row.count), units: Number(row.units),
  }));
}

export type OpeningDocumentLine = NormalizedOpeningLine & { productName: string; baseUnit: string; movementId: string };

/** null = no such document in a branch this user may see. */
export async function getOpeningDocumentLines(
  tenantId: string, documentId: string, allowedLocationIds: string[] | null,
): Promise<OpeningDocumentLine[] | null> {
  if (!UUID.test(documentId)) return null;
  const found = await queryInTenantTx<any>(tenantId,
    `SELECT line.product_sku, p.name, line.size, line.base_unit, line.qty, line.lot_no,
            line.expiry_date::text AS expiry_date, line.movement_id::text AS movement_id
       FROM bms_opening_stock_lines line
       JOIN bms_products p ON p.tenant_id = line.tenant_id AND p.sku = line.product_sku
      WHERE line.tenant_id = $1 AND line.document_id = $2
        AND ($3::uuid[] IS NULL OR line.location_id = ANY($3::uuid[]))
      ORDER BY line.id`, [tenantId, documentId, allowedLocationIds]);
  if (!found.rowCount) return null;
  return found.rows.map((row) => ({
    sku: row.product_sku, productName: row.name, size: row.size, baseUnit: row.base_unit, qty: Number(row.qty),
    lotNo: row.lot_no ?? null, expiryDate: row.expiry_date ?? null, movementId: row.movement_id,
  }));
}

export type OpeningCandidate = {
  sku: string; productName: string; size: string; baseUnit: string; needsLot: boolean; needsExpiry: boolean;
};

/** Variants that still can be opened at this branch, so nobody has to type every SKU. */
export async function listOpeningCandidates(
  tenantId: string, locationId: string, allowedLocationIds: string[] | null,
): Promise<{ items: OpeningCandidate[]; truncated: boolean } | null> {
  if (!UUID.test(locationId) || (allowedLocationIds && !allowedLocationIds.includes(locationId))) return null;
  const found = await queryInTenantTx<any>(tenantId,
    `SELECT DISTINCT p.sku, p.name, v.code AS size, COALESCE(policy.base_unit, 'PIECE') AS base_unit,
            (COALESCE(policy.lot_tracking, FALSE) OR COALESCE(policy.expiry_tracking, FALSE)) AS needs_lot,
            COALESCE(policy.expiry_tracking, FALSE) AS needs_expiry
       FROM bms_products p
       JOIN bms_locations l ON l.tenant_id = p.tenant_id AND l.id = $2 AND l.active
       JOIN bms_product_variants v ON v.tenant_id = p.tenant_id AND v.product_sku = p.sku AND v.active
       LEFT JOIN bms_product_stock_policies policy ON policy.tenant_id = p.tenant_id AND policy.product_sku = p.sku
      WHERE p.tenant_id = $1 AND NOT p.is_bundle AND NOT p.serial_tracked
        AND COALESCE(policy.stock_policy, 'DIRECT') NOT IN ('SERIALIZED', 'BUNDLE', 'RECIPE', 'NON_STOCK')
        AND NOT EXISTS (SELECT 1 FROM bms_stock_movements m WHERE m.tenant_id = p.tenant_id AND m.location_id = $2
                          AND m.product_sku = p.sku AND upper(m.size) = upper(v.code))
        AND NOT EXISTS (SELECT 1 FROM bms_inventory i WHERE i.tenant_id = p.tenant_id AND i.location_id = $2
                          AND i.product_sku = p.sku AND upper(i.size) = upper(v.code)
                          AND (i.current_stock <> 0 OR i.reserved_stock <> 0 OR i.quarantine_stock <> 0))
        AND NOT EXISTS (SELECT 1 FROM bms_inventory_lots lot WHERE lot.tenant_id = p.tenant_id AND lot.location_id = $2
                          AND lot.product_sku = p.sku AND upper(lot.size) = upper(v.code) AND lot.qty <> 0)
      ORDER BY p.sku, size LIMIT $3`, [tenantId, locationId, OPENING_STOCK_MAX_LINES + 1]);
  return {
    truncated: found.rows.length > OPENING_STOCK_MAX_LINES,
    items: found.rows.slice(0, OPENING_STOCK_MAX_LINES).map((row) => ({
      sku: row.sku, productName: row.name, size: row.size, baseUnit: row.base_unit,
      needsLot: row.needs_lot === true, needsExpiry: row.needs_expiry === true,
    })),
  };
}
