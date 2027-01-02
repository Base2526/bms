import { query } from "@/lib/db";
import { getVariantBasePrice } from "./productPacks";
import { calculatePricePlan, type PriceScenario } from "./restaurantPricePlanning";

export type RecipeFoodCost = {
  status: "COMPLETE" | "COST_UNKNOWN" | "PRICE_UNKNOWN" | "VAT_UNKNOWN";
  sellingPrice: number | null;
  netRevenue: number | null;
  foodCostPercent: number | null;
};

type TaxFacts = { vat_category: string | null; vat_registered: boolean | null; price_includes_vat: boolean | null; vat_rate: string | null };
export type MenuPriceBasis = { status: "OK" | "PRICE_UNKNOWN" | "VAT_UNKNOWN"; price: number | null }
  & Pick<PriceScenario, "vatMode" | "vatPercent">;

/** One rule for how VAT sits in a menu price, shared by food cost and the menu advisor. */
function priceBasis(price: number | null, tax: TaxFacts): MenuPriceBasis {
  const none = { vatMode: "NONE" as const, vatPercent: 0 };
  // Products may be saved without a selling price (10.177), which is stored as 0.
  if (price == null || price <= 0) return { status: "PRICE_UNKNOWN", price: null, ...none };
  if (tax.vat_registered == null || (tax.vat_registered && !["V", "N"].includes(tax.vat_category ?? ""))) {
    return { status: "VAT_UNKNOWN", price, ...none };
  }
  if (!tax.vat_registered || tax.vat_category !== "V") return { status: "OK", price, ...none };
  return { status: "OK", price, vatMode: tax.price_includes_vat ? "INCLUSIVE" : "EXCLUSIVE", vatPercent: Number(tax.vat_rate) };
}

/** Today's normal price of one variant. A draft's price counts: a menu is costed before it goes on sale. */
export async function getMenuPriceBasis(tenantId: string, sku: string, size: string, locationId: string | null): Promise<MenuPriceBasis> {
  const tax = (await query<TaxFacts>(
    `SELECT p.vat_category, s.vat_registered, s.price_includes_vat, s.vat_rate::text AS vat_rate
       FROM bms_products p LEFT JOIN bms_store_profile s ON s.tenant_id = p.tenant_id
      WHERE p.tenant_id = $1 AND p.sku = $2`, [tenantId, sku])).rows[0];
  return priceBasis(tax ? await getVariantBasePrice(tenantId, sku, size, locationId, true) : null, tax);
}

/**
 * Food cost % at today's normal price: the branch price when a branch was chosen, otherwise the shared one.
 * Read-only. Promotions, packs, modifiers and platform fees are not applied.
 */
export async function getRecipeFoodCost(tenantId: string,
  estimate: { recipeId: string; locationId: string | null; foodUnitCost: number | null }): Promise<RecipeFoodCost> {
  const unknown = (status: RecipeFoodCost["status"], sellingPrice: number | null = null): RecipeFoodCost =>
    ({ status, sellingPrice, netRevenue: null, foodCostPercent: null });
  const row = (await query<{ product_sku: string; size: string } & TaxFacts>(
    `SELECT r.product_sku, r.size, p.vat_category, s.vat_registered, s.price_includes_vat, s.vat_rate::text AS vat_rate
       FROM bms_product_recipes r
       JOIN bms_products p ON p.tenant_id = r.tenant_id AND p.sku = r.product_sku
       LEFT JOIN bms_store_profile s ON s.tenant_id = r.tenant_id
      WHERE r.tenant_id = $1 AND r.id = $2`, [tenantId, estimate.recipeId])).rows[0];
  if (!row) return unknown("PRICE_UNKNOWN");
  // A menu is costed before it goes on sale, so a draft's price counts here.
  const { status, price, vatMode, vatPercent } = priceBasis(
    await getVariantBasePrice(tenantId, row.product_sku, row.size, estimate.locationId, true), row);
  if (status !== "OK" || price == null) return unknown(status === "OK" ? "PRICE_UNKNOWN" : status, price);
  const [result] = calculatePricePlan({ recipeId: estimate.recipeId, assumptionSource: "current selling price",
    dailyFixedCost: null, dailyTargetProfit: 0, scenarios: [{ label: "current", price,
      vatMode, vatPercent,
      gpPercent: 0, gpBasis: "NET_REVENUE", extraUnitCost: 0, expectedDailyUnits: null, targetMarginPercent: null }] },
  null, estimate.foodUnitCost);
  return { status: estimate.foodUnitCost == null ? "COST_UNKNOWN" : "COMPLETE", sellingPrice: price,
    netRevenue: result.netRevenue, foodCostPercent: result.foodCostPercent };
}
