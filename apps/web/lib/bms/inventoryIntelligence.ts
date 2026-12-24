import { createHash } from "node:crypto";
import { getClient, query } from "@/lib/db";
import { forecastDataQualityFromCounts, type ForecastDataQuality } from "./forecastQuality";
import { usableStockSql } from "./lotQuality";
import { beginTenantTx } from "./tenant";
import { queryInTenantTx } from "./tenantQuery";
import { readInventoryEvidence } from "./inventoryEvidenceRead";
import type { PoolClient } from "pg";

const PAID_STATUSES = ["PAID", "PACKING", "SHIPPED", "COMPLETED"];
const METHOD = "branch_stock_consumption_velocity";
export const INVENTORY_INTELLIGENCE_METHOD_VERSION = "2.3";
/**
 * Share of each sold line the customer brought back. Demand is what customers kept, so a returned
 * quantity leaves the forecast: usable stock already shows it, and buying again to cover a return
 * would order goods nobody asked for. Goods returned as damaged (the [DAMAGED] reason code both POS
 * adapters require in the note) were wanted and must be bought again, so they stay in. A full return
 * takes its order out of PAID_STATUSES; demandOrder() keeps only the ones with damaged goods. Applied to the stock lines, it is
 * exact for packs, sets and recipes; ROUND only removes the noise of dividing a third by a third.
 */
const RETURNED_SHARE_CTE = `returned AS (
         SELECT ri.order_item_id,LEAST(SUM(ri.qty)::numeric/MAX(oi.qty),1) share
           FROM bms_pos_return_items ri
           JOIN bms_pos_returns pr ON pr.tenant_id=ri.tenant_id AND pr.id=ri.pos_return_id
            AND (pr.is_void OR COALESCE(pr.note,'') NOT LIKE '[DAMAGED]%')
           JOIN bms_order_items oi ON oi.tenant_id=ri.tenant_id AND oi.id=ri.order_item_id
          WHERE ri.tenant_id=$1 GROUP BY ri.order_item_id
       )`;
/** `statuses` is the PAID_STATUSES placeholder. */
const demandOrder = (statuses: string) => `(o.status=ANY(${statuses}::text[]) OR (o.status='RETURNED' AND EXISTS (
         SELECT 1 FROM bms_pos_returns dr WHERE dr.tenant_id=o.tenant_id AND dr.order_id=o.id
            AND NOT dr.is_void AND dr.note LIKE '[DAMAGED]%')))`;
const KEPT_QTY = "sl.qty*(1-COALESCE(returned.share,0))";
const DISCLAIMER =
  "ประมาณการจาก stock consumption และ demand ที่ตรวจสอบได้ ไม่ใช่ตัวเลขรับประกัน — ต้องให้พนักงานตรวจสอบก่อนซื้อ โอน หรือปรับสต็อก";

export type InventoryIntelligenceInput = {
  tenantId: string;
  allowedLocationIds?: readonly string[] | null;
  includeUnallocated?: boolean;
  locationId?: string | null;
  sku?: string | null;
  size?: string | null;
  windowDays?: number;
  coverageDays?: number;
  limit?: number;
  offset?: number;
};

export type InventoryIntelligenceItem = {
  locationId: string;
  locationName: string;
  sku: string;
  name: string;
  size: string;
  currentStock: number;
  reservedStock: number;
  quarantineStock: number;
  usableStock: number;
  reorderPoint: number;
  soldInWindow: number;
  soldPreviousWindow: number;
  confirmedDemand: number;
  allocatedIncoming: number;
  avgPerDay: number;
  trendPct: number;
  safetyStockDays: number;
  safetyStock: number;
  leadTimeDays: number;
  policySource: "LOCATION" | "TENANT" | "DEFAULT";
  daysToStockout: number | null;
  projectedStockoutDate: string | null;
  suggestedQty: number;
  classification: "INSUFFICIENT_DATA" | "OUT_OF_STOCK" | "DEAD" | "SLOW" | "HEALTHY";
  recommendedAction: "COLLECT_MORE_DATA" | "REORDER" | "MARKDOWN_TRANSFER_OR_BUNDLE" | "DISCONTINUE_OR_BUNDLE" | "MONITOR";
};

export type UnallocatedInventorySignal = {
  sku: string;
  size: string;
  qty: number;
};

export type InventoryIntelligenceResult = {
  method: typeof METHOD;
  methodVersion: string;
  generatedAt: string;
  verifiedAt: string;
  windowDays: number;
  coverageDays: number;
  assumptions: string[];
  disclaimer: string;
  dataQuality: ForecastDataQuality;
  summary: {
    lowStockCount: number;
    outOfStockCount: number;
    stockoutWithin7DaysCount: number;
    purchaseSuggestionCount: number;
    totalSuggestedQty: number;
    slowMovingCount: number;
    deadStockCount: number;
    expiringLotCount: number;
    expiringUnits: number;
    unallocatedDemandUnits: number;
    unallocatedIncomingUnits: number;
  };
  items: InventoryIntelligenceItem[];
  lowStock: InventoryIntelligenceItem[];
  stockoutRisk: InventoryIntelligenceItem[];
  purchaseSuggestions: InventoryIntelligenceItem[];
  slowMoving: InventoryIntelligenceItem[];
  expiringLots: Array<{
    locationId: string;
    locationName: string;
    sku: string;
    name: string;
    size: string;
    lotNo: string;
    expiryDate: string;
    qty: number;
    daysToExpiry: number;
    recommendedAction: "BLOCK_AND_DISPOSE" | "FEFO_MARKDOWN_OR_TRANSFER" | "FEFO_PRIORITY";
  }>;
  unallocatedDemand: UnallocatedInventorySignal[];
  unallocatedIncoming: UnallocatedInventorySignal[];
  unallocatedDemandTruncated: boolean;
  unallocatedIncomingTruncated: boolean;
  expiringLotsTruncated: boolean;
  totalCount: number;
  truncated: boolean;
  nextOffset: number | null;
};

function boundedInt(value: number | undefined, min: number, max: number, fallback: number) {
  const n = Number.isFinite(value) ? Math.floor(Number(value)) : fallback;
  return Math.min(Math.max(n, min), max);
}

function isoDateAfter(days: number) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone:"Asia/Bangkok",year:"numeric",month:"2-digit",day:"2-digit",
  }).formatToParts(new Date());
  const value = (type:string) => Number(parts.find((part)=>part.type===type)?.value);
  return new Date(Date.UTC(value("year"),value("month")-1,value("day")+Math.max(0,Math.ceil(days))))
    .toISOString().slice(0,10);
}

/** Open purchase quantity that no branch owns. */
const UNALLOCATED_INCOMING_SQL = `WITH remaining AS (
         SELECT poi.id,poi.product_sku sku,poi.size,GREATEST(poi.qty_ordered-poi.qty_received,0)::int qty
           FROM bms_purchase_order_items poi
           JOIN bms_purchase_orders po ON po.tenant_id=poi.tenant_id AND po.id=poi.po_id
          WHERE poi.tenant_id=$1 AND po.status IN ('OPEN','PARTIAL')
            AND (NOT EXISTS (SELECT 1 FROM bms_purchase_suggestion_previews preview
              WHERE preview.tenant_id=po.tenant_id AND preview.po_id=po.id AND preview.status='CONFIRMED')
              OR EXISTS (SELECT 1 FROM bms_branch_requisition_purchases rp
              WHERE rp.tenant_id=poi.tenant_id AND rp.po_item_id=poi.id))
       ), allocated AS (
         SELECT rp.po_item_id,SUM(GREATEST(rp.qty-poi.qty_received,0))::int qty
           FROM bms_branch_requisition_purchases rp
           JOIN bms_purchase_order_items poi ON poi.tenant_id=rp.tenant_id AND poi.id=rp.po_item_id
           JOIN bms_branch_requisition_items ri ON ri.tenant_id=rp.tenant_id AND ri.id=rp.item_id
           JOIN bms_branch_requisitions r ON r.tenant_id=ri.tenant_id AND r.id=ri.requisition_id
          WHERE rp.tenant_id=$1 AND r.status NOT IN ('REJECTED','CANCELLED') GROUP BY rp.po_item_id
       )
       SELECT rem.sku,rem.size,SUM(GREATEST(rem.qty-COALESCE(a.qty,0),0))::int qty
         FROM remaining rem LEFT JOIN allocated a ON a.po_item_id=rem.id
        WHERE ($2::text IS NULL OR rem.sku=$2) AND ($3::text IS NULL OR upper(rem.size)=$3)
        GROUP BY rem.sku,rem.size HAVING SUM(GREATEST(rem.qty-COALESCE(a.qty,0),0))>0
        ORDER BY qty DESC`;

/** Open purchase orders of the whole shop that name no branch, per variant. */
export async function listUnallocatedIncoming(tenantId: string): Promise<UnallocatedInventorySignal[]> {
  const rows = await queryInTenantTx<{ sku: string; size: string; qty: number }>(tenantId, UNALLOCATED_INCOMING_SQL, [tenantId, null, null]);
  return rows.rows.map(row => ({ sku: String(row.sku), size: String(row.size), qty: Number(row.qty) }));
}

export async function getInventoryIntelligence(input: InventoryIntelligenceInput): Promise<InventoryIntelligenceResult> {
  return readInventoryIntelligence(input);
}

/** Recheck a purchase preview against one serializable tenant snapshot. Caller owns the transaction. */
export async function getInventoryIntelligenceInTx(input: InventoryIntelligenceInput, client: PoolClient): Promise<InventoryIntelligenceResult> {
  return readInventoryIntelligence(input, false, client);
}

async function readInventoryIntelligence(input: InventoryIntelligenceInput, all = false, txClient?: PoolClient): Promise<InventoryIntelligenceResult> {
  const windowDays = boundedInt(input.windowDays, 7, 180, 30);
  const coverageDays = boundedInt(input.coverageDays, 1, 180, 30);
  const limit = boundedInt(input.limit, 1, 100, 20);
  const offset = boundedInt(input.offset, 0, 100_000, 0);
  const locationId = input.locationId?.trim() || null;
  const sku = input.sku?.trim() || null;
  const size = input.size?.trim().toUpperCase() || null;
  const allowed = input.allowedLocationIds ? [...input.allowedLocationIds] : null;
  const includeUnallocated = input.includeUnallocated ?? allowed === null;
  if (locationId && allowed && !allowed.includes(locationId)) throw new Error("ไม่มีสิทธิ์ดูสาขานี้");

  const params = [input.tenantId, windowDays, PAID_STATUSES, locationId, allowed, sku, size];
  const loadEvidence = (client: PoolClient) => Promise.all([
    client.query<{ location_id: string; paid_order_count: number; active_sales_days: number }>(
      `SELECT o.location_id,COUNT(DISTINCT o.id)::int AS paid_order_count,
              COUNT(DISTINCT (COALESCE(o.paid_at,o.created_at) AT TIME ZONE 'Asia/Bangkok')::date)::int AS active_sales_days
         FROM bms_orders o
        WHERE o.tenant_id=$1 AND o.status=ANY($3)
          AND COALESCE(o.paid_at,o.created_at)>=now()-make_interval(days=>$2)
          AND ($4::uuid IS NULL OR o.location_id=$4)
          AND ($5::uuid[] IS NULL OR o.location_id=ANY($5))
          AND ($6::text IS NULL OR EXISTS (
            SELECT 1 FROM bms_order_stock_lines sl
             WHERE sl.tenant_id=o.tenant_id AND sl.order_id=o.id
               AND sl.product_sku=$6 AND ($7::text IS NULL OR upper(sl.size)=$7)
          )) GROUP BY o.location_id`,
      params
    ),
    client.query<any>(
      `WITH ${RETURNED_SHARE_CTE}, sales AS (
         SELECT sl.location_id,sl.product_sku sku,sl.size,
           COALESCE(ROUND(SUM(${KEPT_QTY}) FILTER (WHERE COALESCE(o.paid_at,o.created_at)>=now()-make_interval(days=>$2))),0)::int sold_recent,
           COALESCE(ROUND(SUM(${KEPT_QTY}) FILTER (WHERE COALESCE(o.paid_at,o.created_at)<now()-make_interval(days=>$2))),0)::int sold_previous
         FROM bms_order_stock_lines sl
         JOIN bms_orders o ON o.tenant_id=sl.tenant_id AND o.id=sl.order_id
         LEFT JOIN returned ON returned.order_item_id=sl.order_item_id
         WHERE sl.tenant_id=$1 AND ${demandOrder("$3")}
           AND COALESCE(o.paid_at,o.created_at)>=now()-make_interval(days=>$2*2)
         GROUP BY sl.location_id,sl.product_sku,sl.size
       ), local_demand AS (
         SELECT location_id,product_sku sku,size,SUM(qty)::int qty
           FROM bms_inventory_demand_events
          WHERE tenant_id=$1 AND location_id IS NOT NULL
            AND occurred_at>=now()-make_interval(days=>$2)
          GROUP BY location_id,product_sku,size
       ), allocated_incoming AS (
         SELECT location_id,sku,size,SUM(qty)::int qty FROM (
         SELECT r.location_id,ri.product_sku sku,ri.size,
           GREATEST(rp.qty-poi.qty_received,0) qty
           FROM bms_branch_requisition_purchases rp
           JOIN bms_branch_requisition_items ri ON ri.tenant_id=rp.tenant_id AND ri.id=rp.item_id
           JOIN bms_branch_requisitions r ON r.tenant_id=ri.tenant_id AND r.id=ri.requisition_id
           JOIN bms_purchase_order_items poi ON poi.tenant_id=rp.tenant_id AND poi.id=rp.po_item_id
           JOIN bms_purchase_orders po ON po.tenant_id=poi.tenant_id AND po.id=poi.po_id
          WHERE rp.tenant_id=$1 AND r.status NOT IN ('REJECTED','CANCELLED') AND po.status IN ('OPEN','PARTIAL')
         UNION ALL
         -- A PO confirmed from a branch's own suggestion is on its way to that branch.
         SELECT preview.location_id,poi.product_sku,poi.size,GREATEST(poi.qty_ordered-poi.qty_received,0)
           FROM bms_purchase_suggestion_previews preview
           JOIN bms_purchase_orders po ON po.tenant_id=preview.tenant_id AND po.id=preview.po_id
           JOIN bms_purchase_order_items poi ON poi.tenant_id=po.tenant_id AND poi.po_id=po.id
          WHERE preview.tenant_id=$1 AND preview.status='CONFIRMED' AND po.status IN ('OPEN','PARTIAL')
            AND NOT EXISTS (SELECT 1 FROM bms_branch_requisition_purchases rp
              WHERE rp.tenant_id=poi.tenant_id AND rp.po_item_id=poi.id)
         UNION ALL
         -- Already sent by another branch: it left that branch's stock and is not in this one's yet.
         SELECT t.to_location,ti.product_sku,ti.size,ti.qty
           FROM bms_stock_transfers t
           JOIN bms_stock_transfer_items ti ON ti.tenant_id=t.tenant_id AND ti.transfer_id=t.id
          WHERE t.tenant_id=$1 AND t.status='IN_TRANSIT'
         ) incoming GROUP BY location_id,sku,size
       )
       SELECT i.location_id,l.name location_name,i.product_sku sku,p.name,i.size,
              i.current_stock::int,i.reserved_stock::int,i.quarantine_stock::int,
              ${usableStockSql("i")} usable_stock,i.reorder_point::int,
              COALESCE(s.sold_recent,0)::int sold_recent,COALESCE(s.sold_previous,0)::int sold_previous,
              COALESCE(d.qty,0)::int confirmed_demand,COALESCE(inc.qty,0)::int allocated_incoming,
              COALESCE(lp.safety_stock_days,tp.safety_stock_days,7)::int safety_stock_days,
              COALESCE(lp.lead_time_days,tp.lead_time_days,7)::int lead_time_days,
              CASE WHEN lp.tenant_id IS NOT NULL THEN 'LOCATION' WHEN tp.tenant_id IS NOT NULL THEN 'TENANT' ELSE 'DEFAULT' END policy_source
         FROM bms_inventory i
         JOIN bms_products p ON p.tenant_id=i.tenant_id AND p.sku=i.product_sku AND p.active
         JOIN bms_locations l ON l.tenant_id=i.tenant_id AND l.id=i.location_id AND l.active
         LEFT JOIN sales s ON s.location_id=i.location_id AND s.sku=i.product_sku AND s.size=i.size
         LEFT JOIN local_demand d ON d.location_id=i.location_id AND d.sku=i.product_sku AND d.size=i.size
         LEFT JOIN allocated_incoming inc ON inc.location_id=i.location_id AND inc.sku=i.product_sku AND inc.size=i.size
         LEFT JOIN bms_inventory_location_policies lp ON lp.tenant_id=i.tenant_id AND lp.location_id=i.location_id AND lp.product_sku=i.product_sku AND lp.size=i.size
         LEFT JOIN bms_inventory_policies tp ON tp.tenant_id=i.tenant_id AND tp.product_sku=i.product_sku AND tp.size=i.size
        WHERE i.tenant_id=$1
          AND ($4::uuid IS NULL OR i.location_id=$4)
          AND ($5::uuid[] IS NULL OR i.location_id=ANY($5))
          AND ($6::text IS NULL OR i.product_sku=$6)
          AND ($7::text IS NULL OR upper(i.size)=$7)
        ORDER BY l.name,p.name,i.size`,
      params
    ),
    client.query<any>(
      `SELECT lot.location_id,l.name location_name,lot.product_sku sku,p.name,lot.size,lot.lot_no,lot.expiry_date::text,lot.qty::int,
              (lot.expiry_date-(now() AT TIME ZONE 'Asia/Bangkok')::date)::int days_to_expiry
         FROM bms_inventory_lots lot
         JOIN bms_products p ON p.tenant_id=lot.tenant_id AND p.sku=lot.product_sku
         JOIN bms_locations l ON l.tenant_id=lot.tenant_id AND l.id=lot.location_id
        WHERE lot.tenant_id=$1 AND lot.qty>0 AND lot.expiry_date IS NOT NULL
          AND lot.expiry_date<=(now() AT TIME ZONE 'Asia/Bangkok')::date+60
          AND ($2::uuid IS NULL OR lot.location_id=$2)
          AND ($3::uuid[] IS NULL OR lot.location_id=ANY($3))
          AND ($4::text IS NULL OR lot.product_sku=$4)
          AND ($5::text IS NULL OR upper(lot.size)=$5)
        ORDER BY lot.expiry_date,lot.qty DESC`,
      [input.tenantId, locationId, allowed, sku, size]
    ),
    includeUnallocated ? client.query<any>(
      `SELECT product_sku sku,MAX(size COLLATE "C") size,SUM(qty)::int qty FROM (
         SELECT product_sku,size,qty FROM bms_inventory_demand_events
          WHERE tenant_id=$1 AND location_id IS NULL AND occurred_at>=now()-make_interval(days=>$2)
         UNION ALL
         SELECT product_sku,size,requested_qty qty FROM bms_restock_subscriptions
          WHERE tenant_id=$1 AND status IN ('ACTIVE','READY_TO_NOTIFY','NOTIFIED')
       ) q WHERE ($3::text IS NULL OR product_sku=$3) AND ($4::text IS NULL OR upper(size)=$4)
       -- Restock requests keep an upper-cased size, demand keeps the catalog's: one variant, one row.
       GROUP BY product_sku,upper(size) ORDER BY qty DESC`,
      [input.tenantId, windowDays, sku, size]
    ) : Promise.resolve({ rows: [] }),
    includeUnallocated ? client.query<any>(
      UNALLOCATED_INCOMING_SQL,
      [input.tenantId, sku, size]
    ) : Promise.resolve({ rows: [] }),
  ]);
  const [qualityRows, rows, expiring, unallocatedDemandRows, unallocatedIncomingRows] = txClient
    ? await loadEvidence(txClient) : await readInventoryEvidence(input.tenantId, loadEvidence);

  const quality = forecastDataQualityFromCounts(
    qualityRows.rows.reduce((sum, row) => sum + Number(row.paid_order_count), 0),
    Math.max(0, ...qualityRows.rows.map((row) => Number(row.active_sales_days)))
  );
  const branchQuality = new Map(qualityRows.rows.map((row) => [String(row.location_id),
    forecastDataQualityFromCounts(Number(row.paid_order_count), Number(row.active_sales_days))]));
  const allItems: InventoryIntelligenceItem[] = rows.rows.map((row: any) => {
    const sufficient = branchQuality.get(String(row.location_id))?.status === "SUFFICIENT";
    const usableStock = Number(row.usable_stock);
    const soldRecent = Number(row.sold_recent);
    const confirmedDemand = Number(row.confirmed_demand);
    const observed = soldRecent + confirmedDemand;
    const avgPerDay = observed / windowDays;
    const previous = Number(row.sold_previous);
    const trendPct = previous > 0 ? ((soldRecent - previous) / previous) * 100 : soldRecent > 0 ? 100 : 0;
    const safetyStockDays = Number(row.safety_stock_days);
    const leadTimeDays = Number(row.lead_time_days);
    const safetyStock = Math.ceil(avgPerDay * safetyStockDays);
    const target = Math.ceil(avgPerDay * (leadTimeDays + safetyStockDays + coverageDays));
    const suggestedQty = sufficient ? Math.max(0, target - usableStock - Number(row.allocated_incoming)) : 0;
    const classification: InventoryIntelligenceItem["classification"] = !sufficient
      ? "INSUFFICIENT_DATA"
      : usableStock <= 0
        ? "OUT_OF_STOCK"
        : observed === 0
          ? "DEAD"
          : usableStock > observed * 3 ? "SLOW" : "HEALTHY";
    const daysToStockout = sufficient && avgPerDay > 0 ? +(Math.max(usableStock, 0) / avgPerDay).toFixed(1) : null;
    const recommendedAction: InventoryIntelligenceItem["recommendedAction"] = classification === "INSUFFICIENT_DATA"
      ? "COLLECT_MORE_DATA"
      : classification === "DEAD"
        ? "DISCONTINUE_OR_BUNDLE"
        : classification === "SLOW"
          ? "MARKDOWN_TRANSFER_OR_BUNDLE"
          : suggestedQty > 0 ? "REORDER" : "MONITOR";
    return {
      locationId: String(row.location_id), locationName: String(row.location_name), sku: String(row.sku),
      name: String(row.name), size: String(row.size), currentStock: Number(row.current_stock),
      reservedStock: Number(row.reserved_stock), quarantineStock: Number(row.quarantine_stock), usableStock,
      reorderPoint: Number(row.reorder_point), soldInWindow: soldRecent, soldPreviousWindow: previous,
      confirmedDemand, allocatedIncoming: Number(row.allocated_incoming), avgPerDay: +avgPerDay.toFixed(3),
      trendPct: +trendPct.toFixed(1), safetyStockDays, safetyStock, leadTimeDays,
      policySource: row.policy_source, daysToStockout,
      projectedStockoutDate: daysToStockout == null ? null : isoDateAfter(daysToStockout), suggestedQty,
      classification, recommendedAction,
    };
  });

  const unallocatedDemand = unallocatedDemandRows.rows.map((row: any) => ({ sku: String(row.sku), size: String(row.size), qty: Number(row.qty) }));
  const unallocatedIncoming = unallocatedIncomingRows.rows.map((row: any) => ({ sku: String(row.sku), size: String(row.size), qty: Number(row.qty) }));
  const lowStockAll = allItems.filter((item) => item.usableStock <= item.reorderPoint).sort((a, b) => a.usableStock - b.usableStock);
  const stockoutRiskAll = allItems.filter((item) => item.daysToStockout != null).sort((a, b) => a.daysToStockout! - b.daysToStockout!);
  const purchaseAll = allItems.filter((item) => item.suggestedQty > 0).sort((a, b) => b.suggestedQty - a.suggestedQty);
  const slowAll = allItems.filter((item) => item.classification === "SLOW" || item.classification === "DEAD")
    .sort((a, b) => b.usableStock - a.usableStock);
  const expiringLots = expiring.rows.map((row: any) => {
    const days = Number(row.days_to_expiry);
    return {
      locationId: String(row.location_id), locationName: String(row.location_name), sku: String(row.sku),
      name: String(row.name), size: String(row.size), lotNo: String(row.lot_no),
      expiryDate: String(row.expiry_date),
      qty: Number(row.qty), daysToExpiry: days,
      recommendedAction: (days < 0 ? "BLOCK_AND_DISPOSE" : days <= 30 ? "FEFO_MARKDOWN_OR_TRANSFER" : "FEFO_PRIORITY") as
        "BLOCK_AND_DISPOSE" | "FEFO_MARKDOWN_OR_TRANSFER" | "FEFO_PRIORITY",
    };
  });
  const paged = all ? allItems : allItems.slice(offset, offset + limit);
  const truncated = !all && offset + limit < allItems.length;
  const slice = <T>(values: T[]) => values.slice(offset, offset + limit);
  return {
    method: METHOD,
    methodVersion: INVENTORY_INTELLIGENCE_METHOD_VERSION,
    generatedAt: new Date().toISOString(),
    verifiedAt: new Date().toISOString(),
    windowDays,
    coverageDays,
    assumptions: [
      "ยอดใช้สต็อกอ่านจาก bms_order_stock_lines ซึ่งเป็น sale-time stock consumption snapshot",
      "ของพร้อมขายตัดล็อตหมดอายุ lot hold และกรณียอดล็อต reconcile ไม่ได้",
      "PO และ demand ที่ยังไม่มีสาขาแสดงแยกและไม่ถูกกระจายซ้ำทุกสาขา",
      "PO ที่รับบางส่วนหักยอดรับจากทุก allocation อย่างระมัดระวัง ส่วนที่ระบุสาขาไม่ได้แสดงเป็น unallocated",
      "ความพร้อมของข้อมูลประเมินแยกสาขา; activeSalesDays สรุปเป็นจำนวนวันขายสูงสุดของสาขา",
    ],
    disclaimer: quality.reason ? `${DISCLAIMER} — ${quality.reason}` : DISCLAIMER,
    dataQuality: quality,
    summary: {
      lowStockCount: lowStockAll.length,
      outOfStockCount: allItems.filter((item) => item.usableStock <= 0).length,
      stockoutWithin7DaysCount: stockoutRiskAll.filter((item) => item.daysToStockout! <= 7).length,
      purchaseSuggestionCount: purchaseAll.length,
      totalSuggestedQty: purchaseAll.reduce((sum, item) => sum + item.suggestedQty, 0),
      slowMovingCount: slowAll.length,
      deadStockCount: slowAll.filter((item) => item.classification === "DEAD").length,
      expiringLotCount: expiringLots.length,
      expiringUnits: expiringLots.reduce((sum, item) => sum + item.qty, 0),
      unallocatedDemandUnits: unallocatedDemand.reduce((sum, item) => sum + item.qty, 0),
      unallocatedIncomingUnits: unallocatedIncoming.reduce((sum, item) => sum + item.qty, 0),
    },
    items: paged,
    lowStock: slice(lowStockAll),
    stockoutRisk: slice(stockoutRiskAll),
    purchaseSuggestions: slice(purchaseAll),
    slowMoving: slice(slowAll),
    expiringLots: slice(expiringLots),
    unallocatedDemand: slice(unallocatedDemand),
    unallocatedIncoming: slice(unallocatedIncoming),
    unallocatedDemandTruncated: offset + limit < unallocatedDemand.length,
    unallocatedIncomingTruncated: offset + limit < unallocatedIncoming.length,
    expiringLotsTruncated: offset + limit < expiringLots.length,
    totalCount: allItems.length,
    truncated,
    nextOffset: truncated ? offset + limit : null,
  };
}

export async function explainInventoryRisk(input: InventoryIntelligenceInput & { sku: string; size: string }) {
  const result = await getInventoryIntelligence({ ...input, limit: 100, offset: 0 });
  return {
    method: result.method,
    methodVersion: result.methodVersion,
    generatedAt: result.generatedAt,
    dataQuality: result.dataQuality,
    disclaimer: result.disclaimer,
    items: result.items,
    truncated: result.truncated,
    totalCount: result.totalCount,
    nextOffset: result.nextOffset,
    unallocatedDemand: result.unallocatedDemand,
    unallocatedIncoming: result.unallocatedIncoming,
    unallocatedDemandTruncated: result.unallocatedDemandTruncated,
    unallocatedIncomingTruncated: result.unallocatedIncomingTruncated,
    formula: "ceil(avgPerDay × (leadTimeDays + safetyStockDays + coverageDays)) - usableStock - allocatedIncoming",
  };
}

export async function findInventoryTransferOpportunities(input: InventoryIntelligenceInput) {
  const result = await readInventoryIntelligence({ ...input, limit: 100, offset: 0 }, true);
  const items = result.items;
  const surplus = new Map(items.map((item) => [item,
    item.classification === "INSUFFICIENT_DATA" || item.suggestedQty > 0 ? 0 : Math.max(0,
      item.usableStock - item.safetyStock - Math.ceil(item.avgPerDay * (result.coverageDays + item.leadTimeDays)))]));
  const opportunities: Array<{sku:string;name:string;size:string;fromLocationId:string;fromLocationName:string;toLocationId:string;toLocationName:string;qty:number;donorSurplus:number;receiverShortage:number;reason:string}> = [];
  for (const receiver of items.filter((item)=>item.suggestedQty>0)) {
    let remaining=receiver.suggestedQty;
    const donors=items.filter((item)=>item.sku===receiver.sku&&item.size===receiver.size&&item.locationId!==receiver.locationId)
      .map((item)=>({item,surplus:surplus.get(item) ?? 0}))
      .filter((entry)=>entry.surplus>0).sort((a,b)=>b.surplus-a.surplus);
    for (const donor of donors) {
      if (remaining<=0) break;
      const qty=Math.min(remaining,donor.surplus);
      opportunities.push({sku:receiver.sku,name:receiver.name,size:receiver.size,fromLocationId:donor.item.locationId,
        fromLocationName:donor.item.locationName,toLocationId:receiver.locationId,toLocationName:receiver.locationName,
        qty,donorSurplus:donor.surplus,receiverShortage:receiver.suggestedQty,
        reason:"โอนเฉพาะ usable stock ที่เหลือเหนือ safety stock และ demand coverage ของสาขาต้นทาง"});
      remaining-=qty;
      surplus.set(donor.item, donor.surplus - qty);
    }
  }
  const limit = boundedInt(input.limit, 1, 50, 20);
  return {method:result.method,methodVersion:result.methodVersion,generatedAt:result.generatedAt,dataQuality:result.dataQuality,
    disclaimer:result.disclaimer,items:opportunities.slice(0,limit),
    totalCount:opportunities.length,truncated:opportunities.length>limit};
}

export async function recordInventoryForecastSnapshot(input: InventoryIntelligenceInput & { horizonDays?: number }) {
  const first = await readInventoryIntelligence({ ...input, limit: 100, offset: 0 }, true);
  const forecastItems = first.items.filter((item) => item.classification !== "INSUFFICIENT_DATA");
  const horizonDays = boundedInt(input.horizonDays, 1, 180, first.coverageDays);
  const evidenceDigest = createHash("sha256").update(JSON.stringify({
    method: first.method, methodVersion: first.methodVersion, windowDays: first.windowDays,
    horizonDays, items: forecastItems.map((item) => [item.locationId, item.sku, item.size, item.soldInWindow]),
  })).digest("hex");
  const targetDate = isoDateAfter(horizonDays);
  const client = await getClient();
  try {
    await beginTenantTx(client, input.tenantId);
    const run = await client.query<{ id: string }>(
      `INSERT INTO bms_inventory_forecast_runs
        (tenant_id,method,method_version,window_days,horizon_days,data_quality,evidence_digest)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7)
       ON CONFLICT (tenant_id,method_version,window_days,horizon_days,snapshot_date) DO NOTHING
       RETURNING id`,
      [input.tenantId, first.method, first.methodVersion, first.windowDays, horizonDays, JSON.stringify(first.dataQuality), evidenceDigest]
    );
    if (!run.rowCount) {
      const existing = await client.query<{id:string}>(
        `SELECT id FROM bms_inventory_forecast_runs
          WHERE tenant_id=$1 AND method_version=$2 AND window_days=$3 AND horizon_days=$4
            AND snapshot_date=(now() AT TIME ZONE 'Asia/Bangkok')::date`,
        [input.tenantId, first.methodVersion, first.windowDays, horizonDays]
      );
      await client.query("COMMIT");
      return {runId:existing.rows[0]?.id ?? null,targetDate,itemCount:0,evidenceDigest,replayed:true};
    }
    const runId = run.rows[0].id;
    for (const item of forecastItems) {
      // Accuracy compares paid consumption with paid consumption, excluding unmet demand.
      const predicted = +(item.soldInWindow / first.windowDays * horizonDays).toFixed(3);
      await client.query(
        `INSERT INTO bms_inventory_forecast_items
          (tenant_id,run_id,location_id,product_sku,size,target_date,predicted_qty,lower_bound,upper_bound)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING`,
        [input.tenantId, runId, item.locationId, item.sku, item.size, targetDate, predicted,
          null, null]
      );
    }
    await client.query("COMMIT");
    return { runId, targetDate, itemCount: forecastItems.length, evidenceDigest };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function evaluateDueInventoryForecasts(tenantId: string): Promise<number> {
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId);
    const updated = await client.query(
      `WITH due AS (
         SELECT fi.id FROM bms_inventory_forecast_items fi
           JOIN bms_inventory_forecast_runs fr ON fr.tenant_id=fi.tenant_id AND fr.id=fi.run_id
          WHERE fi.tenant_id=$1 AND fi.actual_qty IS NULL AND fr.method_version=$3
            AND fr.generated_at+make_interval(days=>fr.horizon_days)<=now()
          FOR UPDATE OF fi SKIP LOCKED
       ), ${RETURNED_SHARE_CTE}, actuals AS (
         SELECT fi.id,ROUND(COALESCE(SUM(${KEPT_QTY}) FILTER (WHERE o.id IS NOT NULL),0)) AS actual_qty
           FROM bms_inventory_forecast_items fi
           JOIN due ON due.id=fi.id
           JOIN bms_inventory_forecast_runs fr ON fr.tenant_id=fi.tenant_id AND fr.id=fi.run_id
           LEFT JOIN bms_order_stock_lines sl ON sl.tenant_id=fi.tenant_id AND sl.location_id=fi.location_id
            AND sl.product_sku=fi.product_sku AND sl.size=fi.size
           LEFT JOIN returned ON returned.order_item_id=sl.order_item_id
           LEFT JOIN bms_orders o ON o.tenant_id=sl.tenant_id AND o.id=sl.order_id
            AND ${demandOrder("$2")} AND COALESCE(o.paid_at,o.created_at)>=fr.generated_at
            AND COALESCE(o.paid_at,o.created_at)<fr.generated_at+make_interval(days=>fr.horizon_days)
          WHERE fi.tenant_id=$1 AND fi.actual_qty IS NULL
          GROUP BY fi.id
       )
       UPDATE bms_inventory_forecast_items fi
          SET actual_qty=a.actual_qty,evaluated_at=now()
         FROM actuals a WHERE fi.tenant_id=$1 AND fi.id=a.id AND fi.actual_qty IS NULL`,
      [tenantId, PAID_STATUSES, INVENTORY_INTELLIGENCE_METHOD_VERSION]
    );
    await client.query("COMMIT");
    return updated.rowCount ?? 0;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function getInventoryForecastAccuracy(input: {
  tenantId: string;
  allowedLocationIds?: readonly string[] | null;
  locationId?: string | null;
  days?: number;
}) {
  const days = boundedInt(input.days, 7, 365, 90);
  const locationId = input.locationId?.trim() || null;
  const allowed = input.allowedLocationIds ? [...input.allowedLocationIds] : null;
  if (locationId && allowed && !allowed.includes(locationId)) throw new Error("ไม่มีสิทธิ์ดูสาขานี้");
  const result = await readInventoryEvidence(input.tenantId, (client) => client.query<any>(
    `SELECT COUNT(*)::int sample_count,
            COALESCE(AVG(ABS(fi.predicted_qty-fi.actual_qty)),0)::numeric mae,
            CASE WHEN SUM(fi.actual_qty)>0 THEN SUM(ABS(fi.predicted_qty-fi.actual_qty))/SUM(fi.actual_qty) ELSE NULL END AS wape,
            COALESCE(AVG(fi.predicted_qty-fi.actual_qty),0)::numeric bias,
            MIN(fr.generated_at) first_generated_at,MAX(fi.evaluated_at) last_evaluated_at
       FROM bms_inventory_forecast_items fi
       JOIN bms_inventory_forecast_runs fr ON fr.tenant_id=fi.tenant_id AND fr.id=fi.run_id
      WHERE fi.tenant_id=$1 AND fi.actual_qty IS NOT NULL AND fr.generated_at>=now()-make_interval(days=>$2)
        AND fr.method_version=$5
        AND ($3::uuid IS NULL OR fi.location_id=$3)
        AND ($4::uuid[] IS NULL OR fi.location_id=ANY($4))`,
    [input.tenantId, days, locationId, allowed, INVENTORY_INTELLIGENCE_METHOD_VERSION]
  ));
  const row = result.rows[0] ?? {};
  return {
    method:METHOD,methodVersion:INVENTORY_INTELLIGENCE_METHOD_VERSION,windowDays:days,
    sampleCount:Number(row.sample_count ?? 0),mae:+Number(row.mae ?? 0).toFixed(3),
    wape:row.wape == null ? null : +Number(row.wape).toFixed(4),bias:+Number(row.bias ?? 0).toFixed(3),
    firstGeneratedAt:row.first_generated_at?.toISOString?.() ?? row.first_generated_at ?? null,
    lastEvaluatedAt:row.last_evaluated_at?.toISOString?.() ?? row.last_evaluated_at ?? null,
    disclaimer:"Accuracy is evidence from matured forecast snapshots; a small sample is not proof that future demand will match.",
  };
}

export async function runInventoryForecastMaintenancePage(afterTenant?: string | null, pageSize = 25) {
  const limit = boundedInt(pageSize, 1, 50, 25);
  const tenants = await query<{ id:string }>(
    `SELECT id FROM bms_tenants WHERE ($1::uuid IS NULL OR id>$1) ORDER BY id LIMIT $2`,
    [afterTenant?.trim() || null, limit + 1]
  );
  const page = tenants.rows.slice(0, limit);
  const results: Array<{tenantId:string;evaluated:number;snapshotItems:number;status:"OK"|"FAILED";error?:string}> = [];
  for (const tenant of page) {
    try {
      const evaluated = await evaluateDueInventoryForecasts(tenant.id);
      const snapshotItems = (await recordInventoryForecastSnapshot({
        tenantId:tenant.id,windowDays:30,coverageDays:30,horizonDays:30,
      })).itemCount;
      results.push({tenantId:tenant.id,evaluated,snapshotItems,status:"OK"});
    } catch (error) {
      results.push({tenantId:tenant.id,evaluated:0,snapshotItems:0,status:"FAILED",error:error instanceof Error ? error.message.slice(0,200) : "unknown"});
    }
  }
  return {processed:page.length,failed:results.filter((row)=>row.status==="FAILED").length,results,
    nextTenant:tenants.rows.length>limit ? page.at(-1)?.id ?? null : null};
}
