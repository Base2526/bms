/**
 * Menu and price advice for the shop owner. Read-only: it never changes a price, promotion, stock or order.
 * Groups come from the existing menu report, costs from the active recipe, prices from the normal selling price.
 * Callers authorize: report.view + product.view, plus tax.document.view for PUSH and LOW_LEFT (same as that report).
 */
import { query } from "@/lib/db";
import { getRecipeCostEstimate } from "./recipeCostEstimates";
import { getMenuPriceBasis } from "./recipeFoodCost";
import { getRestaurantMenuActual } from "./restaurantMenuActual";
import { MENU_ADVICE_DAYS, MENU_ADVICE_MIN_PAIR_BILLS, MENU_ADVICE_MIN_UNITS, DELIVERY_EXAMPLE, compareDishes, deliveryAdvice, deliveryText,
  leftPerUnit, lowLeftText, pairText, plainName, priceAdvice, priceText, pushText, setAdvice, skippedText,
  type CostGap, type Dish, type LowOption, type PairRow, type RankedDish, type Scope } from "./menuAdvisorMath";

export const MENU_ADVICE_TOPICS = ["PUSH", "LOW_LEFT", "PRICE", "DELIVERY", "PAIR"] as const;
export type MenuAdviceTopic = (typeof MENU_ADVICE_TOPICS)[number];
export type MenuAdviceInput = { topic: MenuAdviceTopic; menu?: string | null; size?: string | null;
  newPrice?: number | null; discountPercent?: number | null; unitsChangePercent?: number | null;
  gpPercent?: number | null; boxCost?: number | null; setPrice?: number | null };
type Advice = { status: string; topic: MenuAdviceTopic; answer: string } & Record<string, unknown>;

// Originally paid bills, returned ones included, as in salesInsights.ts.
const PAID = ["PAID", "PACKING", "SHIPPED", "COMPLETED", "RETURNED"];
const TIMEZONE = "Asia/Bangkok"; // the menu report's own day boundary
/** Below the assistant's 30 s tool limit, so a large shop gets an explanation instead of a failure. */
const SCAN_LIMIT_MS = 20_000;

export function menuAdvicePeriod(now = new Date()) {
  const day = (offset: number) => new Date(now.getTime() + 7 * 3_600_000 - offset * 86_400_000).toISOString().slice(0, 10);
  return { from: day(MENU_ADVICE_DAYS - 1), to: day(0) };
}

type DishRead = { status: "OK"; dish: Dish } | { status: "COST_UNKNOWN" | "PRICE_UNKNOWN" | "VAT_UNKNOWN" | "MENU_NOT_FOUND" };
/** Price, VAT and cost of one variant. Without a recipe the product's own cost is used, so a bottled drink works too. */
async function readDish(tenantId: string, sku: string, size: string, locationId: string | null): Promise<DishRead> {
  const row = (await query<{ name: string; cost: string | null; recipe_id: string | null }>(
    `SELECT p.name, p.cost_price::text AS cost, r.id AS recipe_id FROM bms_products p
       LEFT JOIN bms_product_recipes r ON r.tenant_id=p.tenant_id AND r.product_sku=p.sku AND r.size=$3 AND r.active
      WHERE p.tenant_id=$1 AND p.sku=$2`, [tenantId, sku, size])).rows[0];
  if (!row) return { status: "MENU_NOT_FOUND" };
  const basis = await getMenuPriceBasis(tenantId, sku, size, locationId);
  if (basis.status !== "OK" || basis.price == null) return { status: basis.status === "OK" ? "PRICE_UNKNOWN" : basis.status };
  let food = row.cost == null ? null : Number(row.cost), unit = food, notDeducted: CostGap[] = [];
  if (row.recipe_id) {
    const estimate = await getRecipeCostEstimate(tenantId, row.recipe_id);
    food = estimate?.foodUnitCost ?? null; unit = estimate?.knownUnitCost ?? null;
    notDeducted = (estimate?.overhead ?? []).filter((line) => line.batchCost == null).map((line) => line.category);
  }
  if (food == null || unit == null) return { status: "COST_UNKNOWN" };
  return { status: "OK", dish: { sku, size, name: row.name, price: basis.price, vatMode: basis.vatMode, vatPercent: basis.vatPercent,
    foodUnitCost: food, unitCost: unit, notDeducted } };
}

/** An exact SKU or name wins. Anything else that fits more than one dish is asked back, never guessed. */
async function findMenu(tenantId: string, text: string, size: string | null) {
  const pattern = `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const rows = (await query<{ sku: string; size: string; name: string; exact: boolean }>(
    `SELECT r.product_sku AS sku, r.size, p.name, (lower(p.sku)=lower($2) OR lower(btrim(p.name))=lower($2)) AS exact
       FROM bms_product_recipes r JOIN bms_products p ON p.tenant_id=r.tenant_id AND p.sku=r.product_sku
      WHERE r.tenant_id=$1 AND r.active AND ($4::text IS NULL OR lower(r.size)=lower($4))
        AND (lower(p.sku)=lower($2) OR p.name ILIKE $3)
      ORDER BY exact DESC, p.name, r.product_sku, r.size LIMIT 11`, [tenantId, text, pattern, size])).rows;
  const exact = rows.filter((row) => row.exact);
  return exact.length ? exact : rows;
}

/** Net units of one variant: same sale and return dates as the menu report, without reading every bill's cost. */
async function soldUnits(tenantId: string, sku: string, size: string, period: { from: string; to: string }, locationId: string | null) {
  const row = (await query<{ units: string }>(
    `SELECT ((SELECT COALESCE(SUM(i.qty),0) FROM bms_order_items i JOIN bms_orders o ON o.tenant_id=i.tenant_id AND o.id=i.order_id
        WHERE i.tenant_id=$1 AND i.product_sku=$2 AND i.size=$3 AND (o.paid_at IS NOT NULL OR o.status=ANY($8::text[]))
          AND ($6::uuid IS NULL OR o.location_id=$6::uuid)
          AND COALESCE(o.paid_at,o.created_at) >= ($4::date::timestamp AT TIME ZONE $7)
          AND COALESCE(o.paid_at,o.created_at) < (($5::date+1)::timestamp AT TIME ZONE $7))
      -(SELECT COALESCE(SUM(ri.qty),0) FROM bms_pos_return_items ri
        JOIN bms_pos_returns r ON r.tenant_id=ri.tenant_id AND r.id=ri.pos_return_id
        JOIN bms_order_items i ON i.tenant_id=ri.tenant_id AND i.id=ri.order_item_id
        WHERE ri.tenant_id=$1 AND i.product_sku=$2 AND i.size=$3 AND ($6::uuid IS NULL OR r.return_location_id=$6::uuid)
          AND r.created_at >= ($4::date::timestamp AT TIME ZONE $7)
          AND r.created_at < (($5::date+1)::timestamp AT TIME ZONE $7)))::text AS units`,
    [tenantId, sku, size, period.from, period.to, locationId, TIMEZONE, PAID])).rows[0];
  return Math.max(0, Number(row.units));
}

/** What else was on the same paid bills. Free items are left out: a gift is not something the customer chose to buy. */
async function readPairs(tenantId: string, sku: string, size: string, period: { from: string; to: string }, locationId: string | null): Promise<PairRow[]> {
  const rows = (await query<{ sku: string; size: string; name: string; bills: number }>(
    `SELECT b.product_sku AS sku, b.size, p.name, COUNT(DISTINCT o.id)::int AS bills
       FROM bms_orders o
       JOIN bms_order_items b ON b.tenant_id=o.tenant_id AND b.order_id=o.id AND b.line_amount>0 AND b.product_sku<>$2
       JOIN bms_products p ON p.tenant_id=b.tenant_id AND p.sku=b.product_sku
      WHERE o.tenant_id=$1 AND o.status=ANY($8::text[]) AND ($6::uuid IS NULL OR o.location_id=$6::uuid)
        AND COALESCE(o.paid_at,o.created_at) >= ($4::date::timestamp AT TIME ZONE $7)
        AND COALESCE(o.paid_at,o.created_at) < (($5::date+1)::timestamp AT TIME ZONE $7)
        AND EXISTS (SELECT 1 FROM bms_order_items a WHERE a.tenant_id=o.tenant_id AND a.order_id=o.id
          AND a.product_sku=$2 AND a.size=$3 AND a.line_amount>0)
      GROUP BY b.product_sku,b.size,p.name ORDER BY bills DESC,b.product_sku,b.size LIMIT 5`,
    [tenantId, sku, size, period.from, period.to, locationId, TIMEZONE, PAID])).rows;
  return rows.map((row) => ({ ...row, bills: Number(row.bills), limitedEvidence: Number(row.bills) < MENU_ADVICE_MIN_PAIR_BILLS }));
}

/** The most common partner whose price and cost are both known. */
async function bestPartner(tenantId: string, pairs: PairRow[], locationId: string | null) {
  for (const pair of pairs.filter((row) => !row.limitedEvidence)) {
    const read = await readDish(tenantId, pair.sku, pair.size, locationId);
    if (read.status === "OK") return { pair, dish: read.dish };
  }
  return null;
}

const REPORT = "/admin/reports", RECIPES = "/admin/stock-models";
const GAP_REASON: Record<string, string> = { NO_STOCK_MOVEMENT: "ไม่มีการตัดสต็อกวัตถุดิบ", VALUE_NOT_CONFIRMED: "ยังไม่ยืนยันมูลค่าวัตถุดิบในสต็อก" };

export async function getMenuAdvice(tenantId: string, actorId: string, locationId: string | null, input: MenuAdviceInput, now = new Date()): Promise<Advice> {
  const { topic } = input, period = menuAdvicePeriod(now), scope: Scope = { ...period, branchOnly: locationId != null };
  const reply = (status: string, answer: string, data: Record<string, unknown> = {}): Advice =>
    ({ status, topic, period: { ...period, days: MENU_ADVICE_DAYS, timeZone: TIMEZONE }, locationId, answer, ...data });
  // Every amount below is written in baht.
  const currency = (await query<{ currency: string }>("SELECT currency FROM bms_store_profile WHERE tenant_id=$1", [tenantId])).rows[0]?.currency;
  if (currency !== "THB") return reply("CURRENCY_NOT_SUPPORTED", "ผู้ช่วยเรื่องเมนูคิดได้เฉพาะร้านที่ตั้งสกุลเงินเป็นบาท ตรวจที่ /admin/settings");
  if (topic === "PUSH" || topic === "LOW_LEFT") return rankMenus(tenantId, actorId, locationId, topic, scope, reply);

  const matches = await findMenu(tenantId, input.menu!, input.size ?? null);
  if (!matches.length) return reply("MENU_NOT_FOUND", `ไม่พบเมนูที่มีสูตรและตรงกับ “${plainName(input.menu!)}” ตรวจชื่อเมนูหรือเพิ่มสูตรที่ ${RECIPES}`);
  if (matches.length > 1) {
    const shown = matches.slice(0, 10);
    return reply("CHOOSE_MENU", `มีหลายเมนูที่ตรงกัน ต้องการเมนูไหน\n${shown.map((row) => `- ${plainName(row.name)} (SKU ${row.sku}${row.size === "BASE" ? "" : ` ขนาด ${row.size}`})`).join("\n")}`,
      { candidates: shown.map(({ sku, size, name }) => ({ sku, size, name })), candidatesTruncated: matches.length > 10 });
  }
  const { sku, size, name } = matches[0], menu = { sku, size, name }, read = await readDish(tenantId, sku, size, locationId);
  if (read.status !== "OK") {
    const missing = read.status === "COST_UNKNOWN" ? "ต้นทุนวัตถุดิบในสูตรยังไม่ครบ" : read.status === "PRICE_UNKNOWN" ? "ยังไม่ได้ตั้งราคาขาย" : "ยังไม่ได้เลือกประเภท VAT ของเมนู";
    return reply(read.status, `ยังคิดให้${plainName(name)}ไม่ได้ เพราะ${missing} แก้ที่ ${read.status === "COST_UNKNOWN" ? RECIPES : "/admin/products"} ระบบไม่เดาตัวเลขแทน`, { menu });
  }
  const dish = read.dish;
  if (topic === "DELIVERY") {
    const example = input.gpPercent == null || input.boxCost == null;
    const result = deliveryAdvice(dish, input.gpPercent ?? DELIVERY_EXAMPLE.gpPercent, input.boxCost ?? DELIVERY_EXAMPLE.boxCost, input.newPrice ?? null);
    return reply("OK", deliveryText(dish, result, example), { menu, ...result, usesExampleFee: example });
  }
  if (topic === "PRICE") {
    const newPrice = input.newPrice ?? Math.round(dish.price * (100 - input.discountPercent!)) / 100;
    const result = priceAdvice(dish, newPrice, await soldUnits(tenantId, sku, size, period, locationId), input.unitsChangePercent ?? null);
    return reply("OK", priceText(dish, result, scope), { menu, ...result });
  }
  const pairs = await readPairs(tenantId, sku, size, period, locationId), partner = await bestPartner(tenantId, pairs, locationId);
  const separate = partner ? Math.round((dish.price + partner.dish.price) * 100) / 100 : 0;
  // An illustration only, and only where ten baht is a small discount.
  const setPrice = input.setPrice ?? (separate >= 50 ? separate - 10 : null);
  const set = partner && setPrice != null ? setAdvice(dish, partner.dish, partner.pair.bills, setPrice) : null;
  const gaps = partner ? [...new Set([...dish.notDeducted, ...partner.dish.notDeducted])] : dish.notDeducted;
  return reply("OK", pairText(dish, pairs, partner?.pair ?? null, set, input.setPrice == null, scope, gaps),
    { menu, pairs, partner: partner?.pair ?? null, set, usesExampleSetPrice: input.setPrice == null, notDeducted: gaps });
}

async function rankMenus(tenantId: string, actorId: string, locationId: string | null, topic: "PUSH" | "LOW_LEFT", scope: Scope,
  reply: (status: string, answer: string, data?: Record<string, unknown>) => Advice): Promise<Advice> {
  const actual = await getRestaurantMenuActual(tenantId, actorId, { from: scope.from, to: scope.to, locationId }, undefined, SCAN_LIMIT_MS);
  if (!actual.rows.length) return reply("NO_RECIPES", `ร้านยังไม่มีเมนูที่ผูกสูตร จึงยังเทียบเมนูไม่ได้ เพิ่มสูตรที่ ${RECIPES}`);
  if (actual.truncated) return reply("TOO_MANY_SALES", `ยอดขาย ${MENU_ADVICE_DAYS} วันมีมากเกินกว่าจะอ่านในแชทได้ครบ เปิดรายงานเมนูที่ ${REPORT} แล้วเลือกช่วงวันสั้นลง`);
  if (BigInt(actual.totalUnits) <= 0n) return reply("NO_SALES", `ยังไม่มียอดขายเมนูที่มีสูตรใน ${MENU_ADVICE_DAYS} วันล่าสุด จึงยังบอกไม่ได้ว่าเมนูไหนควรดัน`);
  if (!actual.complete) {
    const gaps = actual.costGaps.slice(0, 10).map((gap) => ({ sku: gap.sku, size: gap.size, name: gap.name, reason: gap.reason, orderCount: gap.orderCount }));
    return reply("INCOMPLETE", gaps.length
      ? `**ยังจัดอันดับเมนูไม่ได้ เพราะ ${actual.costGaps.length} เมนูไม่มีต้นทุนครบ**\n\n${gaps.map((gap) => `- ${plainName(gap.name ?? gap.sku)}: ${GAP_REASON[gap.reason] ?? "ต้นทุนไม่ครบ"}`).join("\n")}\n\nถ้าจัดอันดับตอนนี้ เมนูอื่นอาจดูดีหรือแย่กว่าความจริง ระบบจึงไม่เดาต้นทุนให้ ตรวจที่ ${REPORT} ระหว่างนี้ยังถามเรื่องราคาของเมนูที่สูตรมีต้นทุนครบได้`
      : `**ยังจัดอันดับเมนูไม่ได้ เพราะบางรายการขายหรือคืนต้องตรวจก่อน**\n\nเปิดรายงานเมนูที่ ${REPORT} เพื่อดูรายการที่ต้องตรวจ`,
    { costGaps: gaps, costGapCount: actual.costGaps.length, issues: actual.issues });
  }
  const units = (row: { units: string }) => Number(row.units), enough = actual.rows.filter((row) => units(row) >= MENU_ADVICE_MIN_UNITS);
  const few = { minimumUnits: MENU_ADVICE_MIN_UNITS, menusBelowMinimum: actual.rows.length - enough.length };
  if (!enough.length) return reply("FEW_SALES", `**ยอดขายยังน้อยเกินไปที่จะบอกว่าเมนูไหนควรดัน**\n\nยังไม่มีเมนูที่ขายถึง ${MENU_ADVICE_MIN_UNITS} จานใน ${MENU_ADVICE_DAYS} วันล่าสุด ระหว่างนี้ยังถามว่าแต่ละเมนูเหลือจานละเท่าไรได้ เพราะคิดจากสูตร`, few);

  const perUnit = (row: { contribution: string | null; units: string }) => Number(row.contribution) / units(row);
  const ranked = (group: string, order: (a: (typeof enough)[number], b: (typeof enough)[number]) => number) => enough.filter((row) => row.classification === group).sort(order);
  const puzzles = ranked("PUZZLE", (a, b) => perUnit(b) - perUnit(a)).slice(0, 8);
  const plowhorses = ranked("PLOWHORSE", (a, b) => units(b) - units(a)).slice(0, 5);
  const best = [...enough].sort((a, b) => units(b) - units(a))[0];
  const key = (row: { sku: string; size: string }) => JSON.stringify([row.sku, row.size]), dishes: (Dish & { units: number })[] = [], skipped: string[] = [];
  for (const row of new Map((topic === "PUSH" ? [...puzzles, best] : plowhorses).map((item) => [key(item), item])).values()) {
    const read = await readDish(tenantId, row.sku, row.size, locationId);
    if (read.status === "OK") dishes.push({ ...read.dish, units: units(row) }); else skipped.push(row.name ?? row.sku);
  }
  const compared = compareDishes(dishes), find = (row: { sku: string; size: string }) => compared.dishes.find((dish) => key(dish) === key(row)) ?? null;
  const show = (dish: RankedDish) => ({ sku: dish.sku, size: dish.size, name: dish.name, price: dish.price, left: dish.left, units: dish.units });
  const say = (status: string, answer: string, data: Record<string, unknown> = {}) =>
    reply(status, [answer, skippedText(skipped)].filter(Boolean).join("\n\n"), { ...data, ...few, notCompared: skipped });
  const only = (rows: typeof enough) => rows.map(find).filter((dish): dish is RankedDish => dish != null);

  if (topic === "PUSH") {
    const push = only(puzzles).filter((dish) => dish.left > 0).sort((a, b) => b.left - a.left).slice(0, 3), top = find(best);
    if (!push.length) return say("NO_CANDIDATE", `**ยังไม่มีเมนูที่เหลือเงินมากแต่ขายน้อย**\n\nเทียบเฉพาะเมนูที่ขายถึง ${MENU_ADVICE_MIN_UNITS} จานใน ${MENU_ADVICE_DAYS} วันล่าสุด ดูทุกเมนูได้ที่ ${REPORT}`);
    const moved = top && key(top) !== key(push[0]) ? Math.round(top.units * 0.05) : 0, gain = top ? Math.round(moved * (push[0].left - top.left)) : 0;
    const move = moved > 0 && gain > 0 ? { units: moved, gain } : null;
    return say("OK", pushText(push, top, move, scope, compared.notDeducted),
      { push: push.map(show), topSeller: top && show(top), assumedSwitch: move && { ...move, percent: 5 }, notDeducted: compared.notDeducted });
  }
  const low = only(plowhorses);
  if (!low.length) return say("NO_CANDIDATE", `**ยังไม่มีเมนูที่ขายดีแต่เหลือเงินน้อย**\n\nเทียบเฉพาะเมนูที่ขายถึง ${MENU_ADVICE_MIN_UNITS} จานใน ${MENU_ADVICE_DAYS} วันล่าสุด ดูทุกเมนูได้ที่ ${REPORT}`);
  const first = low[0], partner = await bestPartner(tenantId, await readPairs(tenantId, first.sku, first.size, scope, locationId), locationId);
  const more = partner ? { units: Math.round(first.units * 0.1), left: leftPerUnit(partner.dish, partner.dish.price, partner.dish.unitCost) } : null;
  const options: LowOption[] = [
    { kind: "PRICE_UP", change: Math.round(first.units * (leftPerUnit(first, first.price + 5, first.unitCost) - leftPerUnit(first, first.price, first.unitCost))) },
    { kind: "FOOD_DOWN", change: first.units * 2 },
    ...(more && more.units > 0 && more.left > 0 ? [{ kind: "ADD_PARTNER" as const, partner: partner!.pair.name, units: more.units, change: Math.round(more.units * more.left) }] : []),
  ];
  return say("OK", lowLeftText(low, options, scope, compared.notDeducted), { menus: low.map(show), options, notDeducted: compared.notDeducted });
}
