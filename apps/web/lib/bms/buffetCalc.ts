// Buffet planning and round-result arithmetic (10.178). Pure: no DB, no clock, no I/O.
// Every figure is an exact fraction until it is printed, so 200 guests never carry 200 roundings.
// Unknown stays null with an issue code. A plan figure is never returned in an actual field.

export type BuffetSection = "FOOD" | "BEVERAGE";
export type BuffetTierKind = "ADULT" | "CHILD" | "SENIOR" | "OTHER";
export type BuffetVat = { mode: "NONE" | "INCLUSIVE" | "EXCLUSIVE"; rateBps: number };
export type BuffetCostSource = "RECIPE_CATALOG" | "RECIPE_WEIGHTED_AVERAGE" | "MANUAL" | "MISSING";
export type BuffetPlanTier = { code: string; label: string; kind: BuffetTierKind; mixBps: number; consumptionBps: number };
export type BuffetPlanItem = {
  name: string; section: BuffetSection; recipeId: string | null; unit: string;
  /** Baht per unit. For a recipe line the service overwrites this with the recipe's ingredient cost. */
  unitCost: string | null; costNote: string | null;
  portionQty: string; takeRateBps: number;
  /** Usable weight = after / before. Null pair = 100% yield. */
  trimBefore: string | null; trimAfter: string | null;
  refillBps: number; leftoverBps: number; wasteBps: number;
};
export type BuffetPlanCost = { label: string; kind: "LABOR" | "GAS" | "ELECTRICITY" | "RENT" | "OTHER"; amount: string | null; source: string | null };
export type BuffetPriceScenario = {
  label: string; prices: Record<string, string>;
  /** Come `group`, pay for `pay`; `shareBps` = share of guests expected to use it. */
  promo: { group: number; pay: number; shareBps: number } | null;
};
export type BuffetPlanInput = {
  costBasis: "CATALOG" | "WEIGHTED_AVERAGE";
  tiers: BuffetPlanTier[]; items: BuffetPlanItem[];
  perGuestCosts: BuffetPlanCost[]; perRoundCosts: BuffetPlanCost[];
  surcharge: { revenuePerGuest: string; costPerGuest: string | null } | null;
  guestCounts: number[]; priceScenarios: BuffetPriceScenario[];
  targetFoodCostBps: number | null; targetProfitPerRound: string | null;
};
export type ResolvedPlanItem = BuffetPlanItem & { costSource: BuffetCostSource; recipeVersion: number | null };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export class BuffetInputError extends Error {
  readonly field: string;
  constructor(field: string) { super("BUFFET_INVALID_INPUT"); this.field = field; }
}
const bad = (field: string): never => { throw new BuffetInputError(field); };

// ---------- exact fractions ----------
type Frac = { n: bigint; d: bigint };
const gcd = (a: bigint, b: bigint): bigint => { let x = a < 0n ? -a : a, y = b; while (y) [x, y] = [y, x % y]; return x || 1n; };
const frac = (n: bigint, d = 1n): Frac => { const g = gcd(n, d); return { n: n / g, d: d / g }; };
const ZERO = frac(0n), ONE = frac(1n);
const add = (a: Frac, b: Frac) => frac(a.n * b.d + b.n * a.d, a.d * b.d);
const sub = (a: Frac, b: Frac) => frac(a.n * b.d - b.n * a.d, a.d * b.d);
const mul = (a: Frac, b: Frac) => frac(a.n * b.n, a.d * b.d);
const div = (a: Frac, b: Frac): Frac | null => b.n === 0n ? null : b.n < 0n ? frac(-a.n * b.d, a.d * -b.n) : frac(a.n * b.d, a.d * b.n);
const bps = (value: number) => frac(BigInt(value), 10000n);
const int = (value: number) => frac(BigInt(value));
export function decimalFrac(value: string): Frac {
  const m = /^(-?)(\d{1,14})(?:\.(\d{1,6}))?$/.exec(value);
  if (!m) return bad("amount");
  const n = BigInt(m[2]) * 1000000n + BigInt((m[3] ?? "").padEnd(6, "0"));
  return frac(m[1] ? -n : n, 1000000n);
}
/** Half-up away from zero at two decimals. */
const money = (value: Frac | null): string | null => {
  if (!value) return null;
  const negative = value.n < 0n, n = negative ? -value.n : value.n;
  const cents = (n * 200n + value.d) / (2n * value.d);
  return `${negative && cents ? "-" : ""}${cents / 100n}.${String(cents % 100n).padStart(2, "0")}`;
};
const percent = (part: Frac | null, whole: Frac | null) => {
  if (!part || !whole || whole.n <= 0n) return null;
  return money(mul(div(part, whole)!, int(100)));
};
const ceilInt = (value: Frac) => Number((value.n + value.d - 1n) / value.d);
/** Round a price up to the next satang, so a target is met rather than narrowly missed. */
const priceUp = (value: Frac | null) => value ? money(frac((value.n * 100n + value.d - 1n) / value.d, 100n)) : null;

// ---------- input ----------
const text = (value: unknown, max: number, field: string, min = 1) => {
  const v = typeof value === "string" ? value.trim() : "";
  return v.length < min || v.length > max ? bad(field) : v;
};
const optional = (value: unknown, max: number, field: string) => value == null || value === "" ? null : text(value, max, field);
const amount = (value: unknown, field: string, max = 99_999_999): string => {
  const v = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
  if (!/^\d{1,8}(?:\.\d{1,6})?$/.test(v) || Number(v) > max) return bad(field);
  return v;
};
const price = (value: unknown, field: string) => {
  const v = amount(value, field);
  return /^\d+(?:\.\d{1,2})?$/.test(v) ? v : bad(field);
};
const rate = (value: unknown, field: string, fallback: number, max = 10000, min = 0): number => {
  const v = value == null || value === "" ? fallback : Number(value);
  return !Number.isInteger(v) || v < min || v > max ? bad(field) : v;
};
const list = (value: unknown, field: string, min: number, max: number): any[] =>
  !Array.isArray(value) || value.length < min || value.length > max ? bad(field) : value;
export const TIER_KINDS = ["ADULT", "CHILD", "SENIOR", "OTHER"] as const;
const COST_KINDS = ["LABOR", "GAS", "ELECTRICITY", "RENT", "OTHER"] as const;

const costLines = (value: unknown, field: string): BuffetPlanCost[] => list(value ?? [], field, 0, 20).map((raw, i) => {
  const at = `${field}.${i}`;
  const known = raw?.amount != null && raw.amount !== "";
  return { label: text(raw?.label, 80, `${at}.label`), kind: COST_KINDS.includes(raw?.kind) ? raw.kind : bad(`${at}.kind`),
    amount: known ? price(raw.amount, `${at}.amount`) : null,
    // A typed figure without a source cannot be reviewed later.
    source: known ? text(raw?.source, 200, `${at}.source`) : optional(raw?.source, 200, `${at}.source`) };
});

export function normalizeBuffetPlan(raw: any): BuffetPlanInput {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return bad("plan");
  const tiers: BuffetPlanTier[] = list(raw.tiers, "tiers", 1, 8).map((t, i) => ({
    code: text(t?.code, 20, `tiers.${i}.code`).toUpperCase(), label: text(t?.label, 80, `tiers.${i}.label`),
    kind: TIER_KINDS.includes(t?.kind) ? t.kind : bad(`tiers.${i}.kind`),
    mixBps: rate(t?.mixBps, `tiers.${i}.mixBps`, 0), consumptionBps: rate(t?.consumptionBps, `tiers.${i}.consumptionBps`, 10000, 50000) }));
  if (new Set(tiers.map(t => t.code)).size !== tiers.length) bad("tiers.code");
  if (tiers.reduce((n, t) => n + t.mixBps, 0) !== 10000) bad("tiers.mixBps");
  const items: BuffetPlanItem[] = list(raw.items, "items", 0, 150).map((it, i) => {
    const at = `items.${i}`;
    const recipeId = it?.recipeId == null || it.recipeId === "" ? null : UUID.test(String(it.recipeId)) ? String(it.recipeId).toLowerCase() : bad(`${at}.recipeId`);
    const known = it?.unitCost != null && it.unitCost !== "";
    const hasTrim = (it?.trimBefore != null && it.trimBefore !== "") || (it?.trimAfter != null && it.trimAfter !== "");
    const trimBefore = hasTrim ? amount(it.trimBefore, `${at}.trimBefore`) : null;
    const trimAfter = hasTrim ? amount(it.trimAfter, `${at}.trimAfter`) : null;
    if (hasTrim && (Number(trimAfter) <= 0 || Number(trimAfter) > Number(trimBefore))) bad(`${at}.trimAfter`);
    const portionQty = amount(it?.portionQty, `${at}.portionQty`, 100000);
    if (Number(portionQty) <= 0) bad(`${at}.portionQty`);
    return { name: text(it?.name, 160, `${at}.name`), section: it?.section === "BEVERAGE" ? "BEVERAGE" as const : it?.section === "FOOD" ? "FOOD" as const : bad(`${at}.section`),
      recipeId, unit: text(it?.unit, 30, `${at}.unit`),
      unitCost: recipeId || !known ? null : amount(it.unitCost, `${at}.unitCost`),
      costNote: recipeId || !known ? optional(it?.costNote, 200, `${at}.costNote`) : text(it?.costNote, 200, `${at}.costNote`),
      portionQty, takeRateBps: rate(it?.takeRateBps, `${at}.takeRateBps`, 10000), trimBefore, trimAfter,
      refillBps: rate(it?.refillBps, `${at}.refillBps`, 0, 50000), leftoverBps: rate(it?.leftoverBps, `${at}.leftoverBps`, 0, 50000),
      wasteBps: rate(it?.wasteBps, `${at}.wasteBps`, 0, 50000) };
  });
  const guestCounts = list(raw.guestCounts, "guestCounts", 1, 8).map((n, i) => {
    const v = Number(n); return !Number.isInteger(v) || v < 0 || v > 100000 ? bad(`guestCounts.${i}`) : v; });
  if (new Set(guestCounts).size !== guestCounts.length) bad("guestCounts");
  const priceScenarios: BuffetPriceScenario[] = list(raw.priceScenarios, "priceScenarios", 1, 8).map((s, i) => {
    const at = `priceScenarios.${i}`;
    const prices = Object.fromEntries(tiers.map(t => [t.code, price(s?.prices?.[t.code], `${at}.prices.${t.code}`)]));
    let promo: BuffetPriceScenario["promo"] = null;
    if (s?.promo != null) {
      const group = Number(s.promo.group), pay = Number(s.promo.pay);
      if (!Number.isInteger(group) || !Number.isInteger(pay) || pay < 1 || group <= pay || group > 100) bad(`${at}.promo`);
      promo = { group, pay, shareBps: rate(s.promo.shareBps, `${at}.promo.shareBps`, 10000) };
    }
    return { label: text(s?.label, 80, `${at}.label`), prices, promo };
  });
  const target = raw.targetFoodCostBps == null || raw.targetFoodCostBps === "" ? null : rate(raw.targetFoodCostBps, "targetFoodCostBps", 0, 9999, 1);
  return {
    costBasis: raw.costBasis === "WEIGHTED_AVERAGE" ? "WEIGHTED_AVERAGE" : raw.costBasis == null || raw.costBasis === "CATALOG" ? "CATALOG" : bad("costBasis"),
    tiers, items, perGuestCosts: costLines(raw.perGuestCosts, "perGuestCosts"), perRoundCosts: costLines(raw.perRoundCosts, "perRoundCosts"),
    surcharge: raw.surcharge == null ? null : { revenuePerGuest: price(raw.surcharge.revenuePerGuest, "surcharge.revenuePerGuest"),
      costPerGuest: raw.surcharge.costPerGuest == null || raw.surcharge.costPerGuest === "" ? null : price(raw.surcharge.costPerGuest, "surcharge.costPerGuest") },
    guestCounts, priceScenarios, targetFoodCostBps: target,
    targetProfitPerRound: raw.targetProfitPerRound == null || raw.targetProfitPerRound === "" ? null : price(raw.targetProfitPerRound, "targetProfitPerRound"),
  };
}

/** Price without VAT. INCLUSIVE strips it, EXCLUSIVE and NONE already are. */
const exVat = (gross: Frac, vat: BuffetVat) => vat.mode === "INCLUSIVE" ? div(gross, add(ONE, bps(vat.rateBps)))! : gross;
const listPrice = (net: Frac | null, vat: BuffetVat) => net && vat.mode === "INCLUSIVE" ? mul(net, add(ONE, bps(vat.rateBps))) : net;

/** Cost of one adult-equivalent guest for one menu line. */
function itemPerGuest(item: ResolvedPlanItem): Frac | null {
  if (item.unitCost == null) return null;
  const prepared = add(ONE, bps(item.refillBps + item.leftoverBps + item.wasteBps));
  const eaten = mul(mul(decimalFrac(item.portionQty), bps(item.takeRateBps)), prepared);
  const raw = item.trimBefore ? mul(eaten, div(decimalFrac(item.trimBefore), decimalFrac(item.trimAfter!))!) : eaten;
  return mul(decimalFrac(item.unitCost), raw);
}
const sumKnown = (values: Array<Frac | null>) => values.reduce<Frac>((s, v) => v ? add(s, v) : s, ZERO);
const allKnown = (values: Array<Frac | null>) => values.every(v => v != null);

export function calculateBuffetPlan(input: Omit<BuffetPlanInput, "items"> & { items: ResolvedPlanItem[] }, vat: BuffetVat) {
  const issues = new Set<string>();
  const factor = input.tiers.reduce<Frac>((s, t) => add(s, mul(bps(t.mixBps), bps(t.consumptionBps))), ZERO);
  const lines = input.items.map(item => ({ item, cost: itemPerGuest(item) }));
  if (lines.some(l => l.cost == null)) issues.add("ITEM_COST_UNKNOWN");
  if (!lines.length) issues.add("NO_MENU_ITEMS");
  const section = (name: BuffetSection) => {
    const own = lines.filter(l => l.item.section === name).map(l => l.cost);
    return { known: mul(sumKnown(own), factor), total: allKnown(own) && lines.length ? mul(sumKnown(own), factor) : null };
  };
  const food = section("FOOD"), beverage = section("BEVERAGE");
  const perGuestAmounts = input.perGuestCosts.map(c => c.amount == null ? null : decimalFrac(c.amount));
  const perRoundAmounts = input.perRoundCosts.map(c => c.amount == null ? null : decimalFrac(c.amount));
  if (!allKnown(perGuestAmounts)) issues.add("PER_GUEST_COST_UNKNOWN");
  if (!allKnown(perRoundAmounts)) issues.add("PER_ROUND_COST_UNKNOWN");
  if (!perRoundAmounts.length) issues.add("NO_FIXED_COST_ENTERED");
  const surchargeCost = !input.surcharge ? ZERO : input.surcharge.costPerGuest == null ? null : decimalFrac(input.surcharge.costPerGuest);
  if (!surchargeCost) issues.add("SURCHARGE_COST_UNKNOWN");
  const surchargeNet = input.surcharge ? exVat(decimalFrac(input.surcharge.revenuePerGuest), vat) : ZERO;
  const ingredient = food.total && beverage.total && surchargeCost ? add(add(food.total, beverage.total), surchargeCost) : null;
  const variable = allKnown(perGuestAmounts) ? sumKnown(perGuestAmounts) : null;
  const fixed = allKnown(perRoundAmounts) ? sumKnown(perRoundAmounts) : null;
  const costPerGuest = ingredient && variable ? add(ingredient, variable) : null;

  const averagePrice = (s: BuffetPriceScenario) => {
    const full = input.tiers.reduce<Frac>((sum, t) => add(sum, mul(bps(t.mixBps), decimalFrac(s.prices[t.code]))), ZERO);
    if (!s.promo) return full;
    const saved = mul(bps(s.promo.shareBps), frac(BigInt(s.promo.group - s.promo.pay), BigInt(s.promo.group)));
    return mul(full, sub(ONE, saved));
  };
  const scenarios = input.priceScenarios.map(s => {
    const average = averagePrice(s), net = add(exVat(average, vat), surchargeNet);
    const contribution = costPerGuest ? sub(net, costPerGuest) : null;
    const breakEven = contribution && fixed ? contribution.n > 0n ? ceilInt(div(fixed, contribution)!) : null : null;
    return {
      label: s.label, promo: s.promo, averagePrice: money(average)!, netRevenuePerGuest: money(net)!,
      foodCostPct: percent(ingredient, net), contributionPerGuest: money(contribution), contributionPct: percent(contribution, net),
      breakEvenGuests: breakEven,
      breakEvenStatus: !contribution || !fixed ? "UNKNOWN" as const : contribution.n > 0n ? "OK" as const : "NEVER" as const,
      meetsFoodCostTarget: input.targetFoodCostBps == null || !ingredient || net.n <= 0n ? null
        : ingredient.n * net.d * 10000n <= net.n * ingredient.d * BigInt(input.targetFoodCostBps),
      byGuests: input.guestCounts.map(guests => {
        const n = int(guests);
        const revenue = mul(net, n), ingredientTotal = ingredient && mul(ingredient, n), variableTotal = variable && mul(variable, n);
        const total = ingredientTotal && variableTotal && fixed ? add(add(ingredientTotal, variableTotal), fixed) : null;
        const profit = total && sub(revenue, total);
        return { guests, revenueExVat: money(revenue)!, ingredientCost: money(ingredientTotal), variableCost: money(variableTotal),
          fixedCost: money(fixed), totalCost: money(total),
          // Zero guests has a round cost but no cost per head.
          costPerGuest: guests && total ? money(div(total, n)) : null, profit: money(profit),
          profitPerGuest: guests && profit ? money(div(profit, n)) : null, profitPct: percent(profit, revenue) };
      }),
    };
  });

  // Suggested prices scale the first scenario so child/premium keep their relative position.
  const baseAverage = averagePrice({ ...input.priceScenarios[0], promo: null });
  const suggestion = (net: Frac | null) => {
    const headNet = net && sub(net, surchargeNet);
    if (!headNet || headNet.n <= 0n) return null;
    const average = listPrice(headNet, vat)!, scale = div(average, baseAverage);
    return { averagePrice: priceUp(average)!, tiers: scale && baseAverage.n > 0n ? input.tiers.map(t => ({ code: t.code, label: t.label,
      price: priceUp(mul(decimalFrac(input.priceScenarios[0].prices[t.code]), scale))! })) : [] };
  };
  const targetProfit = input.targetProfitPerRound == null ? null : decimalFrac(input.targetProfitPerRound);
  return {
    status: issues.size && [...issues].some(i => i !== "NO_FIXED_COST_ENTERED") ? "INCOMPLETE" as const : "COMPLETE" as const,
    issues: [...issues].sort(), vat, consumptionFactor: money(mul(factor, int(100))),
    perGuest: { foodCost: money(food.total), beverageCost: money(beverage.total), surchargeCost: money(surchargeCost),
      ingredientCost: money(ingredient), knownIngredientCost: money(add(add(food.known, beverage.known), surchargeCost ?? ZERO))!,
      variableCost: money(variable), totalVariableCost: money(costPerGuest) },
    fixedPerRound: money(fixed), knownFixedPerRound: money(sumKnown(perRoundAmounts))!,
    items: lines.map(({ item, cost }) => ({ name: item.name, section: item.section, recipeId: item.recipeId, recipeVersion: item.recipeVersion,
      unit: item.unit, unitCost: item.unitCost, costSource: item.costSource, costNote: item.costNote, portionQty: item.portionQty,
      costPerGuest: money(cost && mul(cost, factor)) })),
    scenarios,
    targets: {
      foodCost: input.targetFoodCostBps == null || !ingredient ? null : suggestion(div(ingredient, bps(input.targetFoodCostBps))),
      profit: targetProfit == null || !costPerGuest || !fixed ? null : input.guestCounts.map(guests => ({ guests,
        suggestion: guests ? suggestion(add(costPerGuest, div(add(fixed, targetProfit), int(guests))!)) : null })),
    },
    assumptions: ["AVERAGE_GUEST_MIX", "PREPARED_ON_TOP_OF_EATEN", "RECIPE_INGREDIENTS_ONLY", "FIXED_COST_PER_ROUND", "ESTIMATE_NOT_ACTUAL"],
  };
}
export type BuffetPlanResult = ReturnType<typeof calculateBuffetPlan>;

// ---------- actual round result ----------
export type BuffetLinkFact = { id: string; kind: "ISSUE" | "RETURN" | "WASTE"; section: BuffetSection; qty: number; amount: string | null; sourceLinkId: string | null };
export type BuffetEntryFact = { id: string; kind: "PREPARED" | "SERVED" | "REFILL" | "LEFTOVER" | "WASTE" | "GUESTS"; stockLinkId: string | null; qty: string; tierKind: BuffetTierKind | null; estimatedUnitCost: string | null };
export type BuffetSaleFact = { packageId: string; packageName: string; kind: "HEAD" | "SURCHARGE"; tierKind: BuffetTierKind | null; costWeightBps: number;
  soldQty: number; returnedQty: number; /** Sales after returns, discount and VAT. */ netExVat: string | null;
  /** Stock this line deducted through its own recipe on sale. "0" for a NON_STOCK line, null when unknown. */ saleStockCost: string | null };
export type BuffetPlanFact = { plannedGuests: number | null; ingredientPerGuest: string | null };

/** Value of a report-only leftover/waste row: its share of the issue it came from. */
export function reportedShare(entry: BuffetEntryFact, links: BuffetLinkFact[]): string | null {
  const link = entry.stockLinkId ? links.find(l => l.id === entry.stockLinkId) : null;
  return link?.amount == null ? null : money(mul(decimalFrac(link.amount), div(decimalFrac(entry.qty), int(link.qty))!));
}

/** Split an amount by integer weights; the parts always add back to the whole satang. */
export function allocateByWeight(total: string, weights: bigint[]): string[] | null {
  const sum = weights.reduce((a, b) => a + b, 0n);
  if (sum <= 0n || weights.some(w => w < 0n)) return null;
  const value = decimalFrac(total), cents = (value.n * 200n + (value.n < 0n ? -value.d : value.d)) / (2n * value.d);
  let used = 0n, seen = 0n;
  return weights.map(w => { seen += w; const upTo = cents * seen / sum; const part = upTo - used; used = upTo; return money(frac(part, 100n))!; });
}

export function summarizeBuffetRound(input: { links: BuffetLinkFact[]; entries: BuffetEntryFact[]; sales: BuffetSaleFact[]; plan: BuffetPlanFact | null; salesIncomplete?: boolean;
  /** Heads on bills not paid yet. They are not guests or sales until the bill is paid. */ openHeads?: number }) {
  const { links, entries, sales, plan } = input;
  const issues = new Set<string>();
  const signed = (l: BuffetLinkFact) => l.amount == null ? null : l.kind === "RETURN" ? sub(ZERO, decimalFrac(l.amount)) : decimalFrac(l.amount);
  const cost = (own: BuffetLinkFact[]) => ({ known: sumKnown(own.map(signed)), total: allKnown(own.map(signed)) ? sumKnown(own.map(signed)) : null });
  const hasEvidence = links.some(l => l.kind !== "RETURN");
  if (!hasEvidence) issues.add("NO_STOCK_EVIDENCE");
  if (links.some(l => l.amount == null)) issues.add("STOCK_VALUE_UNKNOWN");
  // Stock already deducted by the sale itself (a premium dish with its own recipe) is a different movement
  // from anything issued to the round, so adding it here cannot count one ingredient twice.
  const saleCost = (own: BuffetSaleFact[]) => own.some(s => s.saleStockCost == null) ? null : sumKnown(own.map(s => decimalFrac(s.saleStockCost!)));
  const soldStock = saleCost(sales);
  if (!soldStock) issues.add("SALE_STOCK_VALUE_UNKNOWN");
  const all = cost(links);
  const shared = hasEvidence ? all.total : null;
  const actual = shared && soldStock ? add(shared, soldStock) : null;
  const bySection = (s: BuffetSection) => { const own = links.filter(l => l.section === s); return hasEvidence ? cost(own).total : null; };

  const heads = sales.filter(s => s.kind === "HEAD");
  const posGuests = heads.reduce((n, s) => n + s.soldQty - s.returnedQty, 0);
  const manual = entries.filter(e => e.kind === "GUESTS");
  const manualGuests = manual.reduce((n, e) => n + Math.trunc(Number(e.qty)), 0);
  const guests = posGuests + manualGuests;
  const byTier = Object.fromEntries(TIER_KINDS.map(k => [k,
    heads.filter(s => s.tierKind === k).reduce((n, s) => n + s.soldQty - s.returnedQty, 0)
    + manual.filter(e => e.tierKind === k).reduce((n, e) => n + Math.trunc(Number(e.qty)), 0)])) as Record<BuffetTierKind, number>;
  if (input.openHeads) issues.add("OPEN_BILLS");
  if (!guests) issues.add("NO_GUESTS");
  if (manualGuests) issues.add("GUESTS_WITHOUT_POS_SALE");
  if (input.salesIncomplete || sales.some(s => s.netExVat == null)) issues.add("SALES_INCOMPLETE");
  const revenueOf = (own: BuffetSaleFact[]) => own.some(s => s.netExVat == null) || input.salesIncomplete ? null : sumKnown(own.map(s => decimalFrac(s.netExVat!)));
  const revenue = revenueOf(sales), headRevenue = revenueOf(heads), surchargeRevenue = revenueOf(sales.filter(s => s.kind === "SURCHARGE"));
  const contribution = revenue && actual ? sub(revenue, actual) : null;
  const perGuest = (value: Frac | null) => guests && value ? money(div(value, int(guests))) : null;

  const reported = (kind: "LEFTOVER" | "WASTE") => {
    const own = entries.filter(e => e.kind === kind);
    const values = own.map(e => reportedShare(e, links));
    const estimates = own.map((e, i) => values[i] == null && e.estimatedUnitCost != null ? mul(decimalFrac(e.estimatedUnitCost), decimalFrac(e.qty)) : null);
    return { rows: own.length, value: values.every(v => v != null) ? sumKnown(values.map(v => decimalFrac(v!))) : null,
      known: sumKnown(values.map(v => v == null ? null : decimalFrac(v))), estimate: estimates.some(Boolean) ? sumKnown(estimates) : null,
      unknownRows: values.filter(v => v == null).length };
  };
  const leftover = reported("LEFTOVER"), thrown = reported("WASTE");
  if (leftover.unknownRows || thrown.unknownRows) issues.add("LEFTOVER_VALUE_UNKNOWN");
  const stockWaste = cost(links.filter(l => l.kind === "WASTE"));
  const wasteTotal = stockWaste.total && thrown.value ? add(stockWaste.total, thrown.value) : null;

  const planPerGuest = plan?.ingredientPerGuest == null ? null : decimalFrac(plan.ingredientPerGuest);
  if (plan && !planPerGuest) issues.add("PLAN_INCOMPLETE");
  const plannedTotal = planPerGuest && plan?.plannedGuests ? mul(planPerGuest, int(plan.plannedGuests)) : null;
  const flexed = planPerGuest ? mul(planPerGuest, int(guests)) : null;

  const packageIds = [...new Set(sales.map(s => s.packageId))];
  const weights = packageIds.map(id => heads.filter(s => s.packageId === id)
    .reduce((n, s) => n + BigInt(s.soldQty - s.returnedQty) * BigInt(s.costWeightBps), 0n));
  // Guests without a POS sale belong to no package, so their share stays visibly unallocated.
  const manualWeight = BigInt(manualGuests) * 10000n;
  const allocated = shared ? allocateByWeight(money(shared)!, [...weights, manualWeight]) : null;
  return {
    status: issues.size && [...issues].some(i => !["GUESTS_WITHOUT_POS_SALE", "LEFTOVER_VALUE_UNKNOWN", "PLAN_INCOMPLETE"].includes(i)) ? "INCOMPLETE" as const : "COMPLETE" as const,
    issues: [...issues].sort(),
    guests: { total: guests, pos: posGuests, withoutSale: manualGuests, onOpenBills: input.openHeads ?? 0, byTier },
    revenue: { totalExVat: money(revenue), headExVat: money(headRevenue), surchargeExVat: money(surchargeRevenue),
      perPayingGuest: posGuests && revenue ? money(div(revenue, int(posGuests))) : null },
    actual: { cost: money(actual), knownCost: money(add(all.known, sumKnown(sales.map(s => s.saleStockCost == null ? null : decimalFrac(s.saleStockCost)))))!,
      sharedCost: money(shared), soldStockCost: money(soldStock), foodCost: money(bySection("FOOD")), beverageCost: money(bySection("BEVERAGE")),
      costPerGuest: perGuest(actual), foodCostPct: percent(actual, revenue), contribution: money(contribution), contributionPerGuest: perGuest(contribution) },
    waste: { total: money(wasteTotal), stockWaste: money(stockWaste.total), thrownAfterService: money(thrown.value), leftover: money(leftover.value),
      knownTotal: money(add(stockWaste.known, thrown.known))!, knownLeftover: money(leftover.known)!, estimatedUnlinked: money(leftover.estimate && thrown.estimate ? add(leftover.estimate, thrown.estimate) : leftover.estimate ?? thrown.estimate),
      unknownRows: leftover.unknownRows + thrown.unknownRows, sharePct: percent(wasteTotal, actual) },
    plan: plan ? { plannedGuests: plan.plannedGuests, costPerGuest: money(planPerGuest), plannedCost: money(plannedTotal), costAtActualGuests: money(flexed),
      costVariance: actual && flexed ? money(sub(actual, flexed)) : null,
      guestVolumeVariance: flexed && plannedTotal ? money(sub(flexed, plannedTotal)) : null,
      costPerGuestVariance: actual && planPerGuest && guests ? money(sub(div(actual, int(guests))!, planPerGuest)) : null } : null,
    packages: packageIds.map((id, i) => {
      const own = sales.filter(s => s.packageId === id), net = revenueOf(own), direct = saleCost(own);
      const share = allocated && direct ? add(decimalFrac(allocated[i]), direct) : null;
      const count = own.filter(s => s.kind === "HEAD").reduce((n, s) => n + s.soldQty - s.returnedQty, 0);
      return { packageId: id, name: own[0].packageName, guests: count, revenueExVat: money(net), allocatedCost: money(share),
        contribution: net && share ? money(sub(net, share)) : null, foodCostPct: percent(share, net) };
    }),
  };
}
export type BuffetRoundResult = ReturnType<typeof summarizeBuffetRound>;

/** Sum rounds. One unknown makes the total unknown; the known part and how many rounds it covers stay visible. */
export function sumRounds(values: Array<string | null>) {
  const known = values.filter((v): v is string => v != null);
  const total = known.reduce<Frac>((s, v) => add(s, decimalFrac(v)), ZERO);
  return { total: values.length && known.length === values.length ? money(total) : null, known: money(total)!, knownCount: known.length, count: values.length };
}
export const ratioPct = (part: string | null, whole: string | null) => part == null || whole == null ? null : percent(decimalFrac(part), decimalFrac(whole));
export const perHead = (value: string | null, guests: number) => value == null || guests <= 0 ? null : money(div(decimalFrac(value), int(guests)));
export const subtract = (a: string | null, b: string | null) => a == null || b == null ? null : money(sub(decimalFrac(a), decimalFrac(b)));
