import { query } from "@/lib/db";
import { getVariantBasePrice } from "./productPacks";
import { calculatePricePlan } from "./restaurantPricePlanning";

export type RecipeFoodCost = {
  status: "COMPLETE" | "COST_UNKNOWN" | "PRICE_UNKNOWN" | "VAT_UNKNOWN";
  sellingPrice: number | null;
  netRevenue: number | null;
  foodCostPercent: number | null;
};

/**
 * Food cost % at today's normal price: the branch price when a branch was chosen, otherwise the shared one.
 * Read-only. Promotions, packs, modifiers and platform fees are not applied.
 */
export async function getRecipeFoodCost(tenantId: string,
  estimate: { recipeId: string; locationId: string | null; foodUnitCost: number | null }): Promise<RecipeFoodCost> {
  const unknown = (status: RecipeFoodCost["status"], sellingPrice: number | null = null): RecipeFoodCost =>
    ({ status, sellingPrice, netRevenue: null, foodCostPercent: null });
  const row = (await query<{ product_sku: string; size: string; vat_category: string | null;
    vat_registered: boolean | null; price_includes_vat: boolean | null; vat_rate: string | null }>(
    `SELECT r.product_sku, r.size, p.vat_category, s.vat_registered, s.price_includes_vat, s.vat_rate::text AS vat_rate
       FROM bms_product_recipes r
       JOIN bms_products p ON p.tenant_id = r.tenant_id AND p.sku = r.product_sku
       LEFT JOIN bms_store_profile s ON s.tenant_id = r.tenant_id
      WHERE r.tenant_id = $1 AND r.id = $2`, [tenantId, estimate.recipeId])).rows[0];
  if (!row) return unknown("PRICE_UNKNOWN");
  // A menu is costed before it goes on sale, so a draft's price counts here.
  const price = await getVariantBasePrice(tenantId, row.product_sku, row.size, estimate.locationId, true);
  // Products may be saved without a selling price (10.177), which is stored as 0.
  if (price == null || price <= 0) return unknown("PRICE_UNKNOWN");
  if (row.vat_registered == null || (row.vat_registered && !["V", "N"].includes(row.vat_category ?? ""))) {
    return unknown("VAT_UNKNOWN", price);
  }
  const taxed = row.vat_registered && row.vat_category === "V";
  const [result] = calculatePricePlan({ recipeId: estimate.recipeId, assumptionSource: "current selling price",
    dailyFixedCost: null, dailyTargetProfit: 0, scenarios: [{ label: "current", price,
      vatMode: !taxed ? "NONE" : row.price_includes_vat ? "INCLUSIVE" : "EXCLUSIVE", vatPercent: taxed ? Number(row.vat_rate) : 0,
      gpPercent: 0, gpBasis: "NET_REVENUE", extraUnitCost: 0, expectedDailyUnits: null, targetMarginPercent: null }] },
  null, estimate.foodUnitCost);
  return { status: estimate.foodUnitCost == null ? "COST_UNKNOWN" : "COMPLETE", sellingPrice: price,
    netRevenue: result.netRevenue, foodCostPercent: result.foodCostPercent };
}
