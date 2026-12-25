// Buffet packages, cost plans and head prices (10.178). A package never stores a price: every head and
// premium line points at a product, and the existing price tables decide what the guest pays.
import type { PoolClient } from "pg";
import { calculateBuffetPlan, BuffetInputError, normalizeBuffetPlan, TIER_KINDS, type BuffetPlanInput, type BuffetPlanResult, type BuffetTierKind, type BuffetVat, type ResolvedPlanItem } from "./buffetCalc";
import { allowedBranches, assertAllBranches, assertBranch, auditBuffet, buffetCommand, buffetTx, fail, iso, optionalText, optionalUuid, realDate, sha, text, uuid, wholeNumber } from "./buffetCommon";
import { saveBranchPriceInTx, scheduleBranchPriceInTx } from "./branchPrices";
import { getVariantBasePriceInTx, upsertProductPackInTx } from "./productPacks";
import { publishProduct } from "./productConfiguration";
import { upsertProductPromotionInTx } from "./productPromotions";
import { upsertProduct } from "./products";
import { getRecipeCostEstimate } from "./recipeCostEstimates";
import { resolveStoreTimezone } from "./storeLocale";

export const PACKAGE_KINDS = ["STANDARD", "PREMIUM", "WEEKEND", "LUNCH", "DINNER", "SEAFOOD", "HOTEL_BREAKFAST"] as const;
export type BuffetTier = { code: string; label: string; labelEn: string | null; kind: BuffetTierKind; sku: string; size: string; costWeightBps: number };
export type BuffetMenuItem = { name: string; section: "FOOD" | "BEVERAGE"; recipeId: string | null; recipeVersion: number | null };
export type BuffetSurcharge = { sku: string; size: string; label: string; labelEn: string | null };
export type BuffetDefinition = {
  diningMinutes: number | null; saleFrom: string | null; saleTo: string | null;
  /** ISO weekdays 1-7. Empty = every day. */ weekdays: number[];
  timeWindows: Array<{ start: string; end: string }>; locationIds: string[];
  tiers: BuffetTier[]; items: BuffetMenuItem[]; surcharges: BuffetSurcharge[]; note: string | null;
};
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const rows = (value: unknown, field: string, min: number, max: number): any[] => {
  if (!Array.isArray(value) || value.length < min || value.length > max) throw new BuffetInputError(field);
  return value;
};

export function normalizeBuffetDefinition(raw: any): BuffetDefinition {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new BuffetInputError("definition");
  const saleFrom = raw.saleFrom ? realDate(raw.saleFrom, "saleFrom") : null, saleTo = raw.saleTo ? realDate(raw.saleTo, "saleTo") : null;
  if (saleFrom && saleTo && saleTo < saleFrom) throw new BuffetInputError("saleTo");
  const weekdays = [...new Set(rows(raw.weekdays ?? [], "weekdays", 0, 7).map((d, i) => wholeNumber(d, 1, 7, `weekdays.${i}`)))].sort();
  const timeWindows = rows(raw.timeWindows ?? [], "timeWindows", 0, 6).map((w, i) => {
    if (!TIME.test(w?.start) || !(TIME.test(w?.end) || w?.end === "24:00") || w.end <= w.start) throw new BuffetInputError(`timeWindows.${i}`);
    return { start: String(w.start), end: String(w.end) };
  }).sort((a, b) => a.start.localeCompare(b.start));
  if (timeWindows.some((w, i) => i > 0 && w.start < timeWindows[i - 1].end)) throw new BuffetInputError("timeWindows");
  const tiers: BuffetTier[] = rows(raw.tiers, "tiers", 1, 8).map((t, i) => {
    const at = `tiers.${i}`, code = text(t?.code, 1, 20, `${at}.code`).toUpperCase();
    if (!/^[A-Z0-9_-]+$/.test(code)) throw new BuffetInputError(`${at}.code`);
    if (!TIER_KINDS.includes(t?.kind)) throw new BuffetInputError(`${at}.kind`);
    return { code, label: text(t?.label, 1, 80, `${at}.label`), labelEn: optionalText(t?.labelEn, 80, `${at}.labelEn`), kind: t.kind,
      sku: text(t?.sku, 1, 100, `${at}.sku`), size: text(t?.size ?? "STD", 1, 60, `${at}.size`),
      costWeightBps: wholeNumber(t?.costWeightBps ?? 10000, 0, 100000, `${at}.costWeightBps`) };
  });
  const surcharges: BuffetSurcharge[] = rows(raw.surcharges ?? [], "surcharges", 0, 40).map((s, i) => ({ sku: text(s?.sku, 1, 100, `surcharges.${i}.sku`),
    size: text(s?.size ?? "STD", 1, 60, `surcharges.${i}.size`), label: text(s?.label, 1, 80, `surcharges.${i}.label`), labelEn: optionalText(s?.labelEn, 80, `surcharges.${i}.labelEn`) }));
  if (new Set(tiers.map(t => t.code)).size !== tiers.length) throw new BuffetInputError("tiers.code");
  const keys = [...tiers, ...surcharges].map(x => JSON.stringify([x.sku, x.size]));
  if (new Set(keys).size !== keys.length) throw new BuffetInputError("tiers.sku");
  return {
    diningMinutes: raw.diningMinutes == null || raw.diningMinutes === "" ? null : wholeNumber(raw.diningMinutes, 10, 1440, "diningMinutes"),
    saleFrom, saleTo, weekdays, timeWindows,
    locationIds: [...new Set(rows(raw.locationIds ?? [], "locationIds", 0, 200).map((id, i) => uuid(id, `locationIds.${i}`)))].sort(),
    tiers, surcharges, note: optionalText(raw.note, 1000, "note"),
    items: rows(raw.items ?? [], "items", 0, 150).map((it, i) => {
      if (!["FOOD", "BEVERAGE"].includes(it?.section)) throw new BuffetInputError(`items.${i}.section`);
      return { name: text(it?.name, 1, 160, `items.${i}.name`), section: it.section, recipeId: optionalUuid(it?.recipeId, `items.${i}.recipeId`), recipeVersion: null };
    }),
  };
}

type HeadProduct = { sku: string; size: string; name: string | null; exists: boolean; active: boolean; policy: string | null; onRestaurantPos: boolean; priced: boolean; vatCategory: string | null };
async function readProducts(c: PoolClient, tenantId: string, keys: Array<{ sku: string; size: string }>): Promise<Map<string, HeadProduct>> {
  const found = (await c.query(`SELECT k.sku,k.size,p.name,p.sku IS NOT NULL AND v.code IS NOT NULL AS present,COALESCE(p.active AND v.active,false) AS active,
      COALESCE(sp.stock_policy,'DIRECT') AS policy,NOT COALESCE(p.selling_price_unset,false) AS priced,p.vat_category,
      EXISTS(SELECT 1 FROM bms_product_sales_surfaces s WHERE s.tenant_id=$1 AND s.product_sku=k.sku AND s.surface='RESTAURANT_POS' AND s.enabled) AS on_pos
    FROM unnest($2::text[],$3::text[]) AS k(sku,size)
    LEFT JOIN bms_products p ON p.tenant_id=$1 AND p.sku=k.sku
    LEFT JOIN bms_product_variants v ON v.tenant_id=$1 AND v.product_sku=k.sku AND v.code=k.size
    LEFT JOIN bms_product_stock_policies sp ON sp.tenant_id=$1 AND sp.product_sku=k.sku`,
  [tenantId, keys.map(k => k.sku), keys.map(k => k.size)])).rows;
  return new Map(found.map(r => [JSON.stringify([r.sku, r.size]), { sku: r.sku, size: r.size, name: r.name, exists: r.present, active: r.active,
    policy: r.present ? r.policy : null, onRestaurantPos: r.on_pos, priced: r.priced, vatCategory: r.vat_category }]));
}

/** A head that deducts a recipe would take ingredients the kitchen already issued to the round. */
async function checkDefinition(c: PoolClient, tenantId: string, d: BuffetDefinition, forSale: boolean) {
  if (d.locationIds.length) {
    const n = (await c.query<{ n: number }>("SELECT count(*)::int AS n FROM bms_locations WHERE tenant_id=$1 AND id=ANY($2::uuid[]) AND active", [tenantId, d.locationIds])).rows[0].n;
    if (n !== d.locationIds.length) fail("BRANCH_NOT_FOUND");
  }
  const products = await readProducts(c, tenantId, [...d.tiers, ...d.surcharges]);
  for (const line of [...d.tiers, ...d.surcharges]) {
    const p = products.get(JSON.stringify([line.sku, line.size]))!, head = "costWeightBps" in line;
    if (!p.exists) fail("PRODUCT_NOT_FOUND");
    if (head && p.policy !== "NON_STOCK") fail("HEAD_SKU_MUST_BE_NON_STOCK");
    if (forSale && (!p.active || !p.onRestaurantPos || !p.priced)) fail("PRODUCT_NOT_ON_SALE");
  }
}
async function pinRecipes(c: PoolClient, tenantId: string, d: BuffetDefinition): Promise<BuffetDefinition> {
  const ids = [...new Set(d.items.map(i => i.recipeId).filter((v): v is string => !!v))];
  if (!ids.length) return d;
  const found = new Map((await c.query("SELECT id,version FROM bms_product_recipes WHERE tenant_id=$1 AND id=ANY($2::uuid[])", [tenantId, ids])).rows.map(r => [r.id, Number(r.version)]));
  if (found.size !== ids.length) fail("RECIPE_NOT_FOUND");
  return { ...d, items: d.items.map(i => ({ ...i, recipeVersion: i.recipeId ? found.get(i.recipeId)! : null })) };
}

export async function saveBuffetPackage(tenantId: string, actorId: string, input: any) {
  return buffetCommand(tenantId, actorId, "package.save", input, async c => {
    await assertAllBranches(c, tenantId, actorId);
    const id = optionalUuid(input.id, "id"), code = text(input.code, 1, 30, "code").toUpperCase();
    if (!/^[A-Z0-9_-]+$/.test(code)) throw new BuffetInputError("code");
    const name = text(input.name, 1, 120, "name"), nameEn = optionalText(input.nameEn, 120, "nameEn");
    if (!PACKAGE_KINDS.includes(input.kind)) throw new BuffetInputError("kind");
    const changeNote = optionalText(input.changeNote, 300, "changeNote");
    const definition = await pinRecipes(c, tenantId, normalizeBuffetDefinition(input.definition));
    let packageId = id, version = 1;
    if (!packageId) {
      await checkDefinition(c, tenantId, definition, false);
      if ((await c.query("SELECT 1 FROM bms_buffet_packages WHERE tenant_id=$1 AND code=$2", [tenantId, code])).rowCount) fail("CODE_IN_USE");
      packageId = (await c.query<{ id: string }>(`INSERT INTO bms_buffet_packages(tenant_id,code,name,name_en,kind,created_by) VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,
        [tenantId, code, name, nameEn, input.kind, actorId])).rows[0].id;
    } else {
      const row = (await c.query("SELECT code,status,current_version FROM bms_buffet_packages WHERE tenant_id=$1 AND id=$2 FOR UPDATE", [tenantId, packageId])).rows[0];
      if (!row) fail("PACKAGE_NOT_FOUND");
      if (row.status === "ARCHIVED") fail("PACKAGE_ARCHIVED");
      if (row.code !== code) throw new BuffetInputError("code");
      if (row.current_version !== wholeNumber(input.expectedVersion, 1, 1_000_000, "expectedVersion")) fail("VERSION_CONFLICT");
      // An edit to a package on sale takes effect at the register immediately, so it meets the sale rules.
      await checkDefinition(c, tenantId, definition, row.status === "ACTIVE");
      version = row.current_version + 1;
      await c.query("UPDATE bms_buffet_packages SET name=$3,name_en=$4,kind=$5,current_version=$6,updated_at=now() WHERE tenant_id=$1 AND id=$2",
        [tenantId, packageId, name, nameEn, input.kind, version]);
    }
    await c.query("INSERT INTO bms_buffet_package_versions(tenant_id,package_id,version,definition,change_note,created_by) VALUES($1,$2,$3,$4::jsonb,$5,$6)",
      [tenantId, packageId, version, JSON.stringify(definition), changeNote, actorId]);
    await auditBuffet(c, tenantId, actorId, "package_saved", packageId!, { version, code });
    return { packageId, version };
  });
}

export async function setBuffetPackageStatus(tenantId: string, actorId: string, input: any) {
  return buffetCommand(tenantId, actorId, "package.status", input, async c => {
    await assertAllBranches(c, tenantId, actorId);
    if (input.confirmed !== true) fail("CONFIRMATION_REQUIRED");
    if (!["DRAFT", "ACTIVE", "ARCHIVED"].includes(input.status)) throw new BuffetInputError("status");
    const id = uuid(input.id, "id");
    const row = (await c.query("SELECT status,current_version FROM bms_buffet_packages WHERE tenant_id=$1 AND id=$2 FOR UPDATE", [tenantId, id])).rows[0];
    if (!row) fail("PACKAGE_NOT_FOUND");
    if (row.current_version !== wholeNumber(input.expectedVersion, 1, 1_000_000, "expectedVersion")) fail("VERSION_CONFLICT");
    if (input.status === "ACTIVE") {
      const d = (await c.query("SELECT definition FROM bms_buffet_package_versions WHERE tenant_id=$1 AND package_id=$2 AND version=$3", [tenantId, id, row.current_version])).rows[0].definition as BuffetDefinition;
      await checkDefinition(c, tenantId, d, true);
    }
    await c.query("UPDATE bms_buffet_packages SET status=$3,updated_at=now() WHERE tenant_id=$1 AND id=$2", [tenantId, id, input.status]);
    await auditBuffet(c, tenantId, actorId, "package_status", id, { from: row.status, to: input.status });
    return { packageId: id, packageStatus: input.status };
  });
}

/** Why a package cannot be sold at this branch right now; null = on sale. Uses the store's own clock. */
export function buffetSaleBlock(d: BuffetDefinition, locationId: string, now: { date: string; time: string; weekday: number }): string | null {
  if (d.locationIds.length && !d.locationIds.includes(locationId)) return "NOT_AT_THIS_BRANCH";
  if ((d.saleFrom && now.date < d.saleFrom) || (d.saleTo && now.date > d.saleTo)) return "OUTSIDE_SALE_DATES";
  if (d.weekdays.length && !d.weekdays.includes(now.weekday)) return "NOT_ON_THIS_DAY";
  if (d.timeWindows.length && !d.timeWindows.some(w => now.time >= w.start && now.time < w.end)) return "OUTSIDE_SALE_HOURS";
  return null;
}
export async function storeClock(c: PoolClient, tenantId: string) {
  const zone = await resolveStoreTimezone(tenantId);
  const r = (await c.query(`SELECT to_char(now() AT TIME ZONE $1,'YYYY-MM-DD') AS date,to_char(now() AT TIME ZONE $1,'HH24:MI') AS time,
    extract(isodow FROM now() AT TIME ZONE $1)::int AS weekday`, [zone])).rows[0];
  return { zone, date: r.date as string, time: r.time as string, weekday: r.weekday as number };
}

export async function readPackages(c: PoolClient, tenantId: string, where: { activeOnly?: boolean; ids?: string[] } = {}) {
  return (await c.query(`SELECT p.*,v.definition,v.created_at AS version_at FROM bms_buffet_packages p
    JOIN bms_buffet_package_versions v ON v.tenant_id=p.tenant_id AND v.package_id=p.id AND v.version=p.current_version
    WHERE p.tenant_id=$1 AND ($2::boolean IS NOT TRUE OR p.status='ACTIVE') AND ($3::uuid[] IS NULL OR p.id=ANY($3::uuid[]))
    ORDER BY (p.status='ARCHIVED'),p.code LIMIT 300`, [tenantId, where.activeOnly ?? false, where.ids ?? null])).rows
    .map(r => ({ id: r.id as string, code: r.code as string, name: r.name as string, nameEn: r.name_en as string | null, kind: r.kind as string, status: r.status as string,
      version: Number(r.current_version), definition: r.definition as BuffetDefinition, updatedAt: iso(r.version_at)! }));
}

export async function readVat(c: PoolClient, tenantId: string): Promise<{ vat: BuffetVat; currency: string; registered: boolean; supported: boolean }> {
  const r = (await c.query("SELECT vat_registered,price_includes_vat,vat_rate::text AS vat_rate,currency FROM bms_store_profile WHERE tenant_id=$1", [tenantId])).rows[0];
  const rateBps = Math.round(Number(r?.vat_rate ?? 7) * 100), registered = r?.vat_registered === true;
  return { registered, currency: r?.currency ?? "THB", supported: !registered || r.price_includes_vat === true,
    vat: !registered ? { mode: "NONE", rateBps: 0 } : { mode: r.price_includes_vat === false ? "EXCLUSIVE" : "INCLUSIVE", rateBps } };
}

export async function buffetWorkspace(tenantId: string, actorId: string, args: { locationId?: string | null; canSeeCost: boolean }) {
  return buffetTx(tenantId, null, async c => {
    const allowed = await allowedBranches(c, tenantId, actorId), locationId = optionalUuid(args.locationId, "locationId");
    if (locationId) await assertBranch(c, tenantId, actorId, locationId);
    const locations = (await c.query("SELECT id,name FROM bms_locations WHERE tenant_id=$1 AND active AND ($2::uuid[] IS NULL OR id=ANY($2::uuid[])) ORDER BY name,id LIMIT 200", [tenantId, allowed])).rows;
    const packages = await readPackages(c, tenantId), priceAt = locationId ?? (allowed ? allowed[0] : null);
    const lines = packages.flatMap(p => [...p.definition.tiers, ...p.definition.surcharges]);
    const products = lines.length ? await readProducts(c, tenantId, lines) : new Map<string, HeadProduct>();
    const prices: Record<string, string | null> = {};
    for (const line of lines) {
      const key = `${line.sku}|${line.size}`;
      if (key in prices) continue;
      const known = products.get(JSON.stringify([line.sku, line.size]));
      const value = known?.priced ? await getVariantBasePriceInTx({ query: c.query.bind(c) as any }, tenantId, line.sku, line.size, priceAt) : null;
      prices[key] = value == null ? null : value.toFixed(2);
    }
    const plans = (await c.query(`SELECT p.id,p.package_id,p.location_id,p.title,p.current_version,v.package_version,v.input_snapshot,v.result_snapshot,v.created_at
      FROM bms_buffet_plans p JOIN bms_buffet_plan_versions v ON v.tenant_id=p.tenant_id AND v.plan_id=p.id AND v.version=p.current_version
      WHERE p.tenant_id=$1 AND ($2::uuid[] IS NULL OR p.location_id=ANY($2::uuid[])) ORDER BY p.updated_at DESC,p.id LIMIT 200`, [tenantId, allowed])).rows;
    const recipes = (await c.query(`SELECT r.id,r.product_sku,r.size,r.version,r.output_qty,p.name,COALESCE(sp.display_unit,sp.base_unit) AS unit
      FROM bms_product_recipes r JOIN bms_products p ON p.tenant_id=r.tenant_id AND p.sku=r.product_sku
      LEFT JOIN bms_product_stock_policies sp ON sp.tenant_id=r.tenant_id AND sp.product_sku=r.product_sku
      WHERE r.tenant_id=$1 AND r.active ORDER BY p.name,r.size LIMIT 1001`, [tenantId])).rows;
    const vat = await readVat(c, tenantId);
    return {
      locations, allBranches: allowed == null, vat: vat.vat, currency: vat.currency, prices, priceLocationId: priceAt,
      packages: packages.map(p => ({ ...p, problems: [...new Set([...p.definition.tiers, ...p.definition.surcharges].flatMap(l => {
        const k = products.get(JSON.stringify([l.sku, l.size])), head = "costWeightBps" in l;
        return !k?.exists ? ["PRODUCT_NOT_FOUND"] : head && k.policy !== "NON_STOCK" ? ["HEAD_SKU_MUST_BE_NON_STOCK"] : !k.active || !k.onRestaurantPos || !k.priced ? ["PRODUCT_NOT_ON_SALE"] : [];
      }))] })),
      plans: plans.map(p => ({ id: p.id, packageId: p.package_id, locationId: p.location_id, title: p.title, version: Number(p.current_version), packageVersion: Number(p.package_version),
        input: args.canSeeCost ? p.input_snapshot : null, result: args.canSeeCost ? p.result_snapshot : null, savedAt: iso(p.created_at) })),
      recipes: recipes.slice(0, 1000).map(r => ({ id: r.id, sku: r.product_sku, size: r.size, version: Number(r.version), outputQty: Number(r.output_qty), name: r.name, unit: r.unit ?? "PIECE" })),
      recipesTruncated: recipes.length > 1000,
    };
  });
}

export async function buffetPackageHistory(tenantId: string, packageId: string) {
  return buffetTx(tenantId, null, async c => ({ versions: (await c.query(`SELECT v.version,v.definition,v.change_note,v.created_at,u.name AS actor FROM bms_buffet_package_versions v
      LEFT JOIN users u ON u.id=v.created_by WHERE v.tenant_id=$1 AND v.package_id=$2 ORDER BY v.version DESC LIMIT 100`, [tenantId, uuid(packageId, "packageId")])).rows
    .map(r => ({ version: Number(r.version), definition: r.definition as BuffetDefinition, changeNote: r.change_note, createdAt: iso(r.created_at), actor: r.actor })) }));
}

// ---------- cost plans ----------
/** Ingredient cost only. Labour, energy and Q-Factor stored on a recipe are left out because the plan has its own lines for them. */
export async function recipeIngredientUnitCost(c: PoolClient, tenantId: string, actorId: string, recipeId: string, basis: BuffetPlanInput["costBasis"], locationId: string | null) {
  const e = await getRecipeCostEstimate(tenantId, recipeId, c, { costBasis: basis, locationId }, actorId);
  if (!e) return fail("RECIPE_NOT_FOUND");
  if (e.missingIngredientCount || !e.ingredients.length) return { unitCost: null, version: e.recipeVersion };
  const micro = e.ingredients.reduce((n, i) => n + BigInt(Math.round(i.unitCost! * 1e6)) * BigInt(i.qty), 0n), out = BigInt(e.outputQty);
  const unit = (micro * 2n + out) / (2n * out);
  return { unitCost: `${unit / 1_000_000n}.${String(unit % 1_000_000n).padStart(6, "0")}`, version: e.recipeVersion };
}
async function resolvePlan(c: PoolClient, tenantId: string, actorId: string, raw: unknown, locationId: string | null) {
  const input = normalizeBuffetPlan(raw);
  if (input.costBasis === "WEIGHTED_AVERAGE" && !locationId) fail("BRANCH_REQUIRED_FOR_AVERAGE_COST");
  const vat = await readVat(c, tenantId), costs = new Map<string, { unitCost: string | null; version: number }>();
  for (const id of new Set(input.items.map(i => i.recipeId).filter((v): v is string => !!v)))
    costs.set(id, await recipeIngredientUnitCost(c, tenantId, actorId, id, input.costBasis, locationId));
  const items: ResolvedPlanItem[] = input.items.map(i => {
    const recipe = i.recipeId ? costs.get(i.recipeId)! : null, unitCost = recipe ? recipe.unitCost : i.unitCost;
    return { ...i, unitCost, recipeVersion: recipe?.version ?? null,
      costSource: unitCost == null ? "MISSING" : recipe ? input.costBasis === "CATALOG" ? "RECIPE_CATALOG" : "RECIPE_WEIGHTED_AVERAGE" : "MANUAL" };
  });
  return { input: { ...input, items }, result: calculateBuffetPlan({ ...input, items }, vat.vat), currency: vat.currency };
}
export async function previewBuffetPlan(tenantId: string, actorId: string, args: { input: unknown; locationId?: string | null }) {
  return buffetTx(tenantId, null, async c => {
    const locationId = optionalUuid(args.locationId, "locationId");
    if (locationId) await assertBranch(c, tenantId, actorId, locationId);
    return resolvePlan(c, tenantId, actorId, args.input, locationId);
  }, { serializable: true });
}
export async function saveBuffetPlan(tenantId: string, actorId: string, input: any) {
  return buffetCommand(tenantId, actorId, "plan.save", input, async c => {
    const id = optionalUuid(input.id, "id"), packageId = uuid(input.packageId, "packageId"), locationId = optionalUuid(input.locationId, "locationId");
    await assertBranch(c, tenantId, actorId, locationId);
    const title = text(input.title, 2, 120, "title");
    const pack = (await c.query("SELECT current_version FROM bms_buffet_packages WHERE tenant_id=$1 AND id=$2", [tenantId, packageId])).rows[0];
    if (!pack) fail("PACKAGE_NOT_FOUND");
    const plan = await resolvePlan(c, tenantId, actorId, input.plan, locationId);
    let planId = id, version = 1;
    if (!planId) planId = (await c.query<{ id: string }>("INSERT INTO bms_buffet_plans(tenant_id,package_id,location_id,title,created_by) VALUES($1,$2,$3,$4,$5) RETURNING id",
      [tenantId, packageId, locationId, title, actorId])).rows[0].id;
    else {
      const row = (await c.query("SELECT package_id,location_id,current_version FROM bms_buffet_plans WHERE tenant_id=$1 AND id=$2 FOR UPDATE", [tenantId, planId])).rows[0];
      if (!row) fail("PLAN_NOT_FOUND");
      if (row.package_id !== packageId || (row.location_id ?? null) !== locationId) fail("PLAN_SCOPE_FIXED");
      if (row.current_version !== wholeNumber(input.expectedVersion, 1, 1_000_000, "expectedVersion")) fail("VERSION_CONFLICT");
      version = row.current_version + 1;
      await c.query("UPDATE bms_buffet_plans SET title=$3,current_version=$4,updated_at=now() WHERE tenant_id=$1 AND id=$2", [tenantId, planId, title, version]);
    }
    await c.query(`INSERT INTO bms_buffet_plan_versions(tenant_id,plan_id,version,package_version,currency,input_snapshot,result_snapshot,created_by) VALUES($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8)`,
      [tenantId, planId, version, pack.current_version, plan.currency, JSON.stringify(plan.input), JSON.stringify(plan.result), actorId]);
    await auditBuffet(c, tenantId, actorId, "plan_saved", planId!, { version, packageId, planStatus: plan.result.status });
    return { planId, version, planStatus: plan.result.status };
  });
}
export async function getBuffetPlanForExport(tenantId: string, actorId: string, planId: string) {
  return buffetTx(tenantId, null, async c => {
    const r = (await c.query(`SELECT p.title,p.location_id,l.name AS location_name,k.name AS package_name,k.code,v.version,v.package_version,v.currency,v.input_snapshot,v.result_snapshot,v.created_at
      FROM bms_buffet_plans p JOIN bms_buffet_packages k ON k.tenant_id=p.tenant_id AND k.id=p.package_id
      JOIN bms_buffet_plan_versions v ON v.tenant_id=p.tenant_id AND v.plan_id=p.id AND v.version=p.current_version
      LEFT JOIN bms_locations l ON l.tenant_id=p.tenant_id AND l.id=p.location_id WHERE p.tenant_id=$1 AND p.id=$2`, [tenantId, uuid(planId, "planId")])).rows[0];
    if (!r) fail("PLAN_NOT_FOUND");
    await assertBranch(c, tenantId, actorId, r.location_id);
    return { title: r.title as string, locationName: r.location_name as string | null, packageName: r.package_name as string, packageCode: r.code as string, version: Number(r.version),
      packageVersion: Number(r.package_version), currency: r.currency as string, savedAt: iso(r.created_at)!, input: r.input_snapshot as Omit<BuffetPlanInput, "items"> & { items: ResolvedPlanItem[] }, result: r.result_snapshot as BuffetPlanResult };
  });
}

// ---------- head products and real prices ----------
/** Creates and publishes one NON_STOCK price SKU through the normal product writer. Never touches an existing SKU. */
export async function createBuffetHeadProduct(tenantId: string, actorId: string, input: any) {
  return buffetCommand(tenantId, actorId, "head.create", input, async c => {
    await assertAllBranches(c, tenantId, actorId);
    if (input.confirmed !== true) fail("CONFIRMATION_REQUIRED");
    const sku = text(input.sku, 1, 60, "sku"), name = text(input.name, 1, 160, "name"), price = baht(input.price, "price");
    if ((await c.query("SELECT 1 FROM bms_products WHERE tenant_id=$1 AND sku=$2", [tenantId, sku])).rowCount) fail("SKU_IN_USE");
    const vat = await readVat(c, tenantId), category = input.vatCategory;
    if (vat.registered && !["V", "N"].includes(category)) throw new BuffetInputError("vatCategory");
    await upsertProduct(tenantId, { sku, name, price, stock_policy: "NON_STOCK", sales_surfaces: ["RESTAURANT_POS"], variant_codes: ["STD"],
      vat_category: ["V", "N"].includes(category) ? category : null }, actorId, null, c);
    await publishProduct(tenantId, sku, actorId, c);
    await auditBuffet(c, tenantId, actorId, "head_product_created", sku, { price });
    return { sku, size: "STD" };
  });
}
function baht(value: unknown, field: string): number {
  const v = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
  if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(v)) throw new BuffetInputError(field);
  return Number(v);
}

const PRICE_MODES = ["BASE", "BRANCH", "WINDOW", "PROMOTION"] as const;
async function preparePrice(c: PoolClient, tenantId: string, actorId: string, input: any) {
  const packageId = uuid(input.packageId, "packageId"), code = text(input.tierCode, 1, 20, "tierCode").toUpperCase();
  if (!PRICE_MODES.includes(input.mode)) throw new BuffetInputError("mode");
  const mode = input.mode as typeof PRICE_MODES[number], locationId = optionalUuid(input.locationId, "locationId");
  if ((mode === "BRANCH" || mode === "WINDOW") && !locationId) throw new BuffetInputError("locationId");
  if (mode === "BASE" && locationId) throw new BuffetInputError("locationId");
  await assertBranch(c, tenantId, actorId, locationId);
  const pack = (await readPackages(c, tenantId, { ids: [packageId] }))[0] ?? fail("PACKAGE_NOT_FOUND");
  const tier = pack.definition.tiers.find((t: BuffetTier) => t.code === code) ?? fail("TIER_NOT_FOUND");
  const vat = await readVat(c, tenantId), product = (await readProducts(c, tenantId, [tier])).values().next().value!;
  if (vat.currency !== "THB") fail("CURRENCY_REVIEW_REQUIRED");
  if (!vat.supported) fail("VAT_EXCLUSIVE_NOT_SUPPORTED");
  if (vat.registered && !["V", "N"].includes(product.vatCategory ?? "")) fail("VAT_CATEGORY_REQUIRED");
  const date = (v: unknown, field: string) => { if (v == null || v === "") return null; const d = new Date(String(v)); if (!Number.isFinite(d.getTime())) throw new BuffetInputError(field); return d.toISOString(); };
  const startsAt = mode === "WINDOW" || mode === "PROMOTION" ? date(input.startsAt, "startsAt") : null, endsAt = mode === "WINDOW" || mode === "PROMOTION" ? date(input.endsAt, "endsAt") : null;
  if (mode === "WINDOW" && !startsAt) throw new BuffetInputError("startsAt");
  if (startsAt && endsAt && endsAt <= startsAt) throw new BuffetInputError("endsAt");
  const now = (await c.query("SELECT transaction_timestamp() AS now")).rows[0].now as Date;
  if (mode === "WINDOW" && new Date(startsAt!) <= now) throw new BuffetInputError("startsAt");
  const price = mode === "PROMOTION" ? null : baht(input.price, "price");
  const promotion = mode !== "PROMOTION" ? null : { group: wholeNumber(input.group, 2, 100, "group"), pay: wholeNumber(input.pay, 1, 99, "pay") };
  if (promotion && promotion.pay >= promotion.group) throw new BuffetInputError("pay");
  const state = {
    current: await getVariantBasePriceInTx({ query: c.query.bind(c) as any }, tenantId, tier.sku, tier.size, locationId),
    packs: (await c.query("SELECT id,pack_code,unit_name,unit_code,barcode,size,price::text,is_base,active FROM bms_product_packs WHERE tenant_id=$1 AND product_sku=$2 ORDER BY id", [tenantId, tier.sku])).rows,
    branches: (await c.query("SELECT location_id,size,pack_code,price::text FROM bms_branch_prices WHERE tenant_id=$1 AND product_sku=$2 ORDER BY 1,2,3", [tenantId, tier.sku])).rows,
    windows: (await c.query(`SELECT id,location_id,size,price::text,starts_at,ends_at FROM bms_branch_price_windows WHERE tenant_id=$1 AND product_sku=$2 AND cancelled_at IS NULL
      AND (ends_at IS NULL OR ends_at>transaction_timestamp()) ORDER BY id LIMIT 100`, [tenantId, tier.sku])).rows,
    promotions: (await c.query("SELECT id,kind,buy_qty,get_qty,bundle_price::text,location_id,starts_at,ends_at FROM bms_product_promotions WHERE tenant_id=$1 AND product_sku=$2 AND active ORDER BY id", [tenantId, tier.sku])).rows,
  };
  const shared = new Set((await readPackages(c, tenantId)).filter(p => p.id !== packageId && p.status !== "ARCHIVED"
    && [...p.definition.tiers, ...p.definition.surcharges].some(t => t.sku === tier.sku && t.size === tier.size)).map(p => p.name));
  const change = { packageId, packageVersion: pack.version, tierCode: code, sku: tier.sku, size: tier.size, mode, locationId, price, promotion, startsAt, endsAt };
  return { change, state, fingerprint: sha({ change, state }), view: { ...change, tierLabel: tier.label, packageName: pack.name, currentPrice: state.current == null ? null : state.current.toFixed(2),
    newPrice: price == null ? null : price.toFixed(2), alsoAffects: [...shared], activePromotions: state.promotions.length, activeWindows: state.windows.length, branchOverrides: state.branches.length } };
}
/** Read-only. Shows exactly what publishing would change and which other packages share the SKU. */
export async function previewBuffetPrice(tenantId: string, actorId: string, input: any) {
  return buffetTx(tenantId, null, async c => { const p = await preparePrice(c, tenantId, actorId, input); return { fingerprint: p.fingerprint, preview: p.view }; }, { serializable: true });
}
/** Writes through the existing price and promotion services after the reviewed state is re-checked. */
export async function publishBuffetPrice(tenantId: string, actorId: string, input: any) {
  return buffetCommand(tenantId, actorId, "price.publish", input, async c => {
    if (input.confirmed !== true) fail("CONFIRMATION_REQUIRED");
    await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,1041))", [tenantId]);
    const p = await preparePrice(c, tenantId, actorId, input), x = p.change;
    if (p.fingerprint !== input.fingerprint) fail("PRICE_CHANGED_SINCE_PREVIEW");
    if (x.mode === "PROMOTION") await upsertProductPromotionInTx(c, { tenantId, actorUserId: actorId, productSku: x.sku, kind: "BUY_X_GET_Y", locationId: x.locationId,
      buyQty: x.promotion!.pay, getQty: x.promotion!.group - x.promotion!.pay, salesSurface: "RESTAURANT_POS", startsAt: x.startsAt, endsAt: x.endsAt, note: `Buffet ${x.tierCode}` });
    else if (x.mode === "WINDOW") {
      try { await scheduleBranchPriceInTx(c, tenantId, actorId, x.locationId!, x.sku, x.size, "BASE", x.price!, x.startsAt!, x.endsAt); }
      catch (e) { if ((e as { code?: string }).code === "23P01") fail("PRICE_WINDOW_OVERLAP"); throw e; }
    } else if (x.mode === "BRANCH") await saveBranchPriceInTx(c, tenantId, actorId, x.locationId!, x.sku, x.size, "BASE", x.price!);
    else {
      const base = p.state.packs.find(k => k.is_base && k.size === x.size);
      await upsertProductPackInTx(c, tenantId, { id: base?.id, productSku: x.sku, size: x.size, packCode: base?.pack_code ?? "BASE", unitName: base?.unit_name, unitCode: base?.unit_code,
        barcode: base?.barcode, baseQty: 1, price: x.price!, isBase: true, active: true });
    }
    await auditBuffet(c, tenantId, actorId, "price_published", x.sku, { ...x, previousPrice: p.view.currentPrice });
    return { sku: x.sku, mode: x.mode };
  });
}
