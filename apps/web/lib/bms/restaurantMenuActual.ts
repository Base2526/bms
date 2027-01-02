import type { PoolClient } from "pg";
import { getClient } from "@/lib/db";
import { beginTenantTx } from "./tenant";
import { buffetHeadSkus } from "./buffetHeadSkus";
import { scanSalesEvidenceInTx } from "./salesEvidence";
import { createMenuPerformanceAccumulator } from "./restaurantMenuPerformance";
import { evidenceCents as cents, evidenceDecimal as money } from "./salesEvidenceMath";
import { saleLinesExVat } from "./salesLineExVat";

/** Menu engineering from posted sales and returns. Cash refunds do not reduce sales a second time. */
export async function getRestaurantMenuActual(tenant: string, actor: string, filter: unknown, transaction?: PoolClient, timeLimitMs?: number) {
  if (!filter || typeof filter!=="object" || Array.isArray(filter)) throw new Error("SALES_EVIDENCE_INVALID_INPUT");
  const client = transaction ?? await getClient(), menu = createMenuPerformanceAccumulator(), issues = new Set<string>();
  let incomplete = false;
  // One line without a known cost stops the whole month from being grouped, so say which one.
  const gaps = new Map<string, {sku:string;size:string;reason:string;orders:Set<string>;firstDay:string;firstOrderId:string}>();
  try {
    if (!transaction) await beginTenantTx(client,tenant,{serializable:true});
    const catalog = (await client.query(`SELECT DISTINCT product_sku AS sku,size FROM bms_product_recipes
      WHERE tenant_id=$1 AND active ORDER BY product_sku,size LIMIT 20001`,[tenant])).rows;
    if (catalog.length>20000) { incomplete=true; issues.add("MENU_POPULATION_TRUNCATED"); }
    const selected = (filter as {menuSkus?:string[]}|null)?.menuSkus;
    if (selected != null && (!Array.isArray(selected) || !selected.length || selected.length>200 || selected.some(s=>typeof s!=="string" || !s || s.length>100))) throw new Error("SALES_EVIDENCE_INVALID_MENU_SELECTION");
    const population = new Set(catalog.slice(0,20000).filter(r=>!selected||selected.includes(r.sku)).map(r=>JSON.stringify([r.sku,r.size])));
    for (const key of population) { const [sku,size]=JSON.parse(key); menu.add({sku,size,units:"0",revenue:"0",cost:"0"}); }
    // A buffet head has no recipe: its food is issued to the round and reported on the buffet page.
    const heads = await buffetHeadSkus(tenant,client);
    const {menuSkus: _selection,...salesFilter} = filter as Record<string,unknown>;
    const scan = await scanSalesEvidenceInTx(client,tenant,actor,salesFilter,event=> {
      if (event.kind==='REFUND' || (event.kind==='TAX_ADJUSTMENT' && event.payload.reconciledReturn===true)) return;
      if (event.kind!=='SALE' && event.kind!=='RETURN') {
        incomplete=true; issues.add(`${event.kind}_REQUIRES_RECONCILIATION`); return;
      }
      const p=event.payload, allocated=saleLinesExVat(event), sale=event.kind==='SALE';
      if (allocated.issues.length) { incomplete=true; for (const c of allocated.issues) issues.add(c); }
      if (allocated.lineLimit) { incomplete=true; return; }
      const amounts = allocated.amounts;
      if (!amounts) { incomplete=true; issues.add('MENU_LINE_VAT_UNRECONCILED'); }
      p.lines.forEach((line:{sku:string;size:string;qty:string;actualCost:string|null;actualCostGap?:string|null},i:number)=> {
        if (selected && !selected.includes(line.sku)) return;
        // An item typed at the register is no menu: it has neither a recipe nor a cost to compare.
        if (line.sku.startsWith('OPEN:') && !line.size) { issues.add('OPEN_ITEMS_EXCLUDED'); return; }
        if (heads.has(line.sku)) { issues.add('BUFFET_HEADS_EXCLUDED'); return; }
        if (line.actualCost==null) {
          issues.add('ACTUAL_INVENTORY_COST_UNKNOWN');
          const reason=line.actualCostGap ?? 'VALUE_NOT_CONFIRMED', key=JSON.stringify([line.sku,line.size,reason]), known=gaps.get(key);
          if (!known) gaps.set(key,{sku:line.sku,size:line.size,reason,orders:new Set([event.orderId]),firstDay:event.day,firstOrderId:event.orderId});
          else {
            known.orders.add(event.orderId);
            if (event.day<known.firstDay) { known.firstDay=event.day; known.firstOrderId=event.orderId; }
          }
        }
        menu.add({sku:line.sku,size:line.size,units:`${sale?'':'-'}${line.qty}`,
          revenue:amounts ? money(cents(amounts[i])*(sale?1n:-1n)) : null,
          cost:line.actualCost==null ? null : money(cents(line.actualCost)*(sale?1n:-1n))});
      });
    },true,undefined,timeLimitMs);
    const result = menu.finish(incomplete||scan.truncated);
    const names = new Map((await client.query<{sku:string;name:string}>(`SELECT sku,name FROM bms_products WHERE tenant_id=$1 AND sku=ANY($2::text[])`,
      [tenant,[...new Set([...result.rows,...gaps.values()].map(row=>row.sku))]])).rows.map(row=>[row.sku,row.name]));
    if (!transaction) await client.query("COMMIT");
    return {status:"OK",...scan,...result,rows:result.rows.map(row=>({...row,name:names.get(row.sku)??null})),issues:[...issues].sort(),
      costGaps:[...gaps.values()].map(({orders,...gap})=>({...gap,name:names.get(gap.sku)??null,orderCount:orders.size}))
        .sort((a,b)=>b.orderCount-a.orderCount || a.sku.localeCompare(b.sku) || a.size.localeCompare(b.size)).slice(0,50),
      basis:"POSTED_SALES_RETURNS_EX_VAT",costBasis:"MOVING_WEIGHTED_AVERAGE",classificationBasis:"70_PERCENT_EQUAL_SHARE_AND_WEIGHTED_UNIT_CONTRIBUTION"};
  } catch(e) { if (!transaction) await client.query("ROLLBACK"); throw e; } finally { if (!transaction) client.release(); }
}
