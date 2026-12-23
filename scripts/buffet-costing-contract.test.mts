// Pure buffet costing contract (no DB). Run: node scripts/run-contract-tests.mjs pure buffet-costing-contract
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { allocateByWeight, calculateBuffetPlan, normalizeBuffetPlan, summarizeBuffetRound, sumRounds, BuffetInputError, type BuffetSaleFact } from "../apps/web/lib/bms/buffetCalc.ts";
import { buffetLabel, hasBuffetLabel } from "../apps/web/lib/bms/buffetLabels.ts";
import { COPY } from "../apps/web/components/buffet/copy.ts";
import en from "../apps/web/i18n/en.ts";
import th from "../apps/web/i18n/th.ts";

const read = (p: string) => readFileSync(new URL(`../apps/web/${p}`, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").split(/\r?\n/).filter(l => !/^\s*(\/\/|\{\/\*)/.test(l)).join("\n");
const VAT = { mode: "INCLUSIVE", rateBps: 700 } as const;
const base = { tiers: [{ code: "ADULT", label: "Adult", kind: "ADULT", mixBps: 10000 }], perGuestCosts: [], perRoundCosts: [], guestCounts: [0, 50, 100, 150, 200], priceScenarios: [{ label: "Normal", prices: { ADULT: "321" } }],
  items: [{ name: "Pork", section: "FOOD", unit: "kg", unitCost: "160", costNote: "quote", portionQty: "0.25", trimBefore: "10", trimAfter: "8", refillBps: 1000, leftoverBps: 500, wasteBps: 300 }, { name: "Soda", section: "BEVERAGE", unit: "glass", unitCost: "6", costNote: "quote", portionQty: "2", takeRateBps: 8000, wasteBps: 500 }] };
/** The service resolves recipe costs before calculating; hand-entered costs need only their source. */
const plan = (patch: object = {}) => { const input = normalizeBuffetPlan({ ...base, ...patch }); return calculateBuffetPlan({ ...input, items: input.items.map(i => ({ ...i, recipeVersion: null, costSource: i.unitCost == null ? "MISSING" : "MANUAL" })) } as any, VAT); };

test("plan: yield, refill, leftover, waste and take rate give cost per head, Food Cost % and profit per guest count", () => {
  const r = plan({ perRoundCosts: [{ label: "Crew", kind: "LABOR", amount: "4619", source: "roster" }] });
  // Pork 160 × .25 / .8 × 1.18 = 59.00; soda 6 × 2 × .8 × 1.05 = 10.08
  assert.deepEqual([r.perGuest.foodCost, r.perGuest.beverageCost, r.perGuest.ingredientCost], ["59.00", "10.08", "69.08"]);
  const s = r.scenarios[0];
  assert.equal(s.netRevenuePerGuest, "300.00"); assert.equal(s.foodCostPct, "23.03"); assert.equal(s.contributionPerGuest, "230.92"); assert.equal(s.breakEvenGuests, 21);
  assert.deepEqual(s.byGuests.map(g => g.guests), [0, 50, 100, 150, 200]);
  assert.deepEqual([s.byGuests[2].revenueExVat, s.byGuests[2].totalCost, s.byGuests[2].profit], ["30000.00", "11527.00", "18473.00"]);
  assert.equal(s.byGuests[0].costPerGuest, null); assert.equal(s.byGuests[0].profit, "-4619.00"); assert.equal(r.status, "COMPLETE");
});

test("plan: adult and child prices use the guest mix and how much each eats", () => {
  const r = plan({ tiers: [{ code: "ADULT", label: "A", kind: "ADULT", mixBps: 7500 }, { code: "CHILD", label: "C", kind: "CHILD", mixBps: 2500, consumptionBps: 5000 }],
    priceScenarios: [{ label: "Normal", prices: { ADULT: "428", CHILD: "214" } }, { label: "4 for 3", prices: { ADULT: "428", CHILD: "214" }, promo: { group: 4, pay: 3 } }] });
  assert.equal(r.scenarios[0].averagePrice, "374.50"); assert.equal(r.scenarios[0].netRevenuePerGuest, "350.00"); assert.equal(r.scenarios[1].netRevenuePerGuest, "262.50");
  assert.equal(r.perGuest.ingredientCost, "60.45"); // 69.08 × (0.75 + 0.25 × 0.5) = 60.445
});

test("plan: an unknown cost stays unknown, and a price below cost never breaks even", () => {
  const unknown = plan({ items: [...base.items, { name: "Prawn", section: "FOOD", unit: "kg", portionQty: "0.1" }] });
  assert.equal(unknown.perGuest.ingredientCost, null); assert.equal(unknown.perGuest.knownIngredientCost, "69.08"); assert.equal(unknown.status, "INCOMPLETE");
  assert.equal(unknown.scenarios[0].breakEvenStatus, "UNKNOWN"); assert.equal(unknown.scenarios[0].byGuests[2].profit, null); assert.equal(unknown.scenarios[0].foodCostPct, null);
  assert.equal(plan({ priceScenarios: [{ label: "x", prices: { ADULT: "10" } }], perRoundCosts: [{ label: "Crew", kind: "LABOR", amount: "1", source: "r" }] }).scenarios[0].breakEvenStatus, "NEVER");
});

test("plan: the target price really meets its target", () => {
  const r = plan({ targetFoodCostBps: 3000, targetProfitPerRound: "10000", perRoundCosts: [{ label: "Crew", kind: "LABOR", amount: "4619", source: "roster" }] });
  const price = r.targets.foodCost!.tiers[0].price;
  assert.equal(plan({ targetFoodCostBps: 3000, priceScenarios: [{ label: "x", prices: { ADULT: price } }] }).scenarios[0].meetsFoodCostTarget, true);
  assert.equal(r.targets.profit!.find(x => x.guests === 0)!.suggestion, null);
  const at100 = r.targets.profit!.find(x => x.guests === 100)!.suggestion!.tiers[0].price;
  const again = plan({ guestCounts: [100], priceScenarios: [{ label: "x", prices: { ADULT: at100 } }], perRoundCosts: [{ label: "Crew", kind: "LABOR", amount: "4619", source: "roster" }] });
  assert.ok(Number(again.scenarios[0].byGuests[0].profit) >= 10000);
});

test("plan: input without a source, a wrong mix or impossible trimming is refused with its field", () => {
  const refused = (patch: object, field: RegExp) => assert.throws(() => plan(patch), (e: unknown) => e instanceof BuffetInputError && field.test((e as any).field));
  refused({ tiers: [{ ...base.tiers[0], mixBps: 9000 }] }, /mixBps/); refused({ items: [{ ...base.items[0], costNote: "" }] }, /costNote/);
  refused({ items: [{ ...base.items[0], trimAfter: "11" }] }, /trimAfter/); refused({ perRoundCosts: [{ label: "Rent", kind: "RENT", amount: "5" }] }, /source/); refused({ guestCounts: [-1] }, /guestCounts/);
});

const link = (id: string, patch: object = {}) => ({ id, kind: "ISSUE", section: "FOOD", qty: 100, amount: "1000", sourceLinkId: null, ...patch }) as any;
const sale = (patch: Partial<BuffetSaleFact> = {}) => ({ kind: "HEAD", packageId: "p", packageName: "P", tierKind: "ADULT", soldQty: 10, returnedQty: 0, costWeightBps: 10000, netExVat: "3000", saleStockCost: "0", ...patch }) as BuffetSaleFact;
const round = (patch: object = {}) => summarizeBuffetRound({ links: [link("a")], entries: [], sales: [sale()], plan: null, ...patch } as any);

test("round: returns reduce cost, and leftovers or thrown food are shown but never added again", () => {
  const r = round({ links: [link("a"), link("b", { kind: "RETURN", qty: 20, amount: "200", sourceLinkId: "a" }), link("c", { kind: "WASTE", qty: 5, amount: "50" })],
    entries: [{ kind: "LEFTOVER", stockLinkId: "a", qty: "10", tierKind: null, estimatedUnitCost: null }, { kind: "WASTE", stockLinkId: "a", qty: "5", tierKind: null, estimatedUnitCost: null }] });
  assert.equal(r.actual.cost, "850.00"); assert.equal(r.actual.costPerGuest, "85.00"); assert.equal(r.waste.leftover, "100.00"); assert.equal(r.waste.total, "100.00"); assert.equal(r.status, "COMPLETE");
});

test("round: no evidence, unknown value and zero guests never become zero cost", () => {
  const none = round({ links: [] }); assert.equal(none.actual.cost, null); assert.ok(none.issues.includes("NO_STOCK_EVIDENCE")); assert.equal(none.actual.contribution, null);
  const unknown = round({ links: [link("a"), link("b", { amount: null })] }); assert.equal(unknown.actual.cost, null); assert.equal(unknown.actual.knownCost, "1000.00");
  const empty = round({ sales: [] }); assert.equal(empty.actual.cost, "1000.00"); assert.equal(empty.actual.costPerGuest, null); assert.equal(empty.actual.foodCostPct, null);
});

test("round: plan variance separates price from volume, and package shares add up to the shared cost", () => {
  const r = round({ sales: [sale({ soldQty: 9, returnedQty: 2 }), sale({ packageId: "q", packageName: "Q", tierKind: "CHILD", soldQty: 6, costWeightBps: 5000, netExVat: "900" })], plan: { plannedGuests: 20, ingredientPerGuest: "70" } });
  assert.deepEqual([r.plan!.plannedCost, r.plan!.costAtActualGuests, r.plan!.costVariance, r.plan!.guestVolumeVariance], ["1400.00", "910.00", "90.00", "-490.00"]);
  assert.deepEqual(r.packages.map(p => p.allocatedCost), ["700.00", "300.00"]); assert.deepEqual([r.guests.byTier.ADULT, r.guests.byTier.CHILD], [7, 6]);
  const parts = allocateByWeight("100", [1n, 1n, 1n]).map(Number); assert.equal(Math.round(parts.reduce((a, b) => a + b, 0) * 100), 10000);
  assert.deepEqual(sumRounds(["10.00", null]), { total: null, known: "10.00", knownCount: 1, count: 2 });
});

test("every code the services can return has Thai and English words", () => {
  const codes = new Set<string>();
  for (const f of ["buffetCalc", "buffetCommon", "buffetPackages", "buffetRuns"]) for (const m of read(`lib/bms/${f}.ts`).matchAll(/fail\("([A-Z_]+)"\)|issues?\.add\("([A-Z_]+)"\)/g)) codes.add(m[1] ?? m[2]);
  assert.ok(codes.size > 25);
  for (const code of codes) { assert.ok(hasBuffetLabel(code), code); assert.notEqual(buffetLabel(code, "th"), code); assert.match(buffetLabel(code, "th"), /[\u0E00-\u0E7F]/, code); assert.doesNotMatch(buffetLabel(code, "en"), /[\u0E00-\u0E7F]/, code); }
  for (const [key, v] of Object.entries(COPY)) { assert.ok(v.th && v.en, key); assert.doesNotMatch(v.en, /[\u0E00-\u0E7F]/, key); }
  const used = [...read("app/(pos)/pos/restaurant/BuffetPicker.tsx").matchAll(/pos_restaurant\.(\w+)/g), ...read("app/(pos)/pos/restaurant/page.tsx").matchAll(/pos_restaurant\.(buffet_\w+)/g)].map(m => m[1]);
  assert.ok(used.length > 15);
  for (const key of used) for (const words of [th, en] as any[]) assert.ok(words.pos_restaurant[key], key);
});

test("adapters guard themselves; money and stock commands need the owning permission too", () => {
  const gql = read("graphql/bmsBuffet.ts");
  assert.doesNotMatch(gql, /\bquery\(|getClient\(/);
  for (const [name, perms] of [["bmsIssueBuffetStock", "stock.adjust"], ["bmsReturnBuffetStock", "stock.adjust"], ["bmsWasteBuffetStock", "stock.adjust"], ["bmsLinkBuffetMovement", "stock.adjust"], ["bmsPublishBuffetPrice", "product.edit"], ["bmsCreateBuffetHeadProduct", "product.delete"]])
    assert.match(gql, new RegExp(`${name}: command\\(\\[[^\\]]*"${perms}"`), name);
  assert.match(read("app/api/bms/buffet/export/route.ts"), /authorizeAdminRoute\("buffet\.view"\)[\s\S]*authorizeAdminRoute\("report\.view"\)[\s\S]*private, no-store/);
  assert.match(read("app/api/pos/restaurant/buffet/route.ts"), /authenticateRestaurantRead\(req\)/);
});

test("every buffet form has its own name, so labels never point at a field on another tab", () => {
  const names: string[] = [];
  for (const f of ["BuffetPackages", "BuffetPlanner", "BuffetRounds"]) for (const m of read(`components/buffet/${f}.tsx`).matchAll(/<Form (?:name="([\w-]+)")?/g)) names.push(m[1]);
  assert.equal(names.length, 8);
  assert.ok(names.every(Boolean)); assert.equal(new Set(names).size, names.length);
});
