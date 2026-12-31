/** Recipe quantities are PostgreSQL INTEGER base units, not rounded display quantities. */
/**
 * qty is what leaves stock, before trimming. yieldPercent only records how much of it is usable afterwards:
 * it never changes stock or cost, because the trimmed-off part is already inside qty.
 */
export type RecipeComponentInput = { sku: string; size: string; qty: number; yieldPercent?: number | null };
export type RecipeDefinition = { outputQty: number; items: RecipeComponentInput[] };

export function positiveBaseQuantity(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= 2_147_483_647;
}

/** More than 0, at most 100, at most two decimals. */
export function validYieldPercent(value: unknown): value is number {
  return typeof value === "number" && value > 0 && value <= 100 && /^\d+(?:\.\d{1,2})?$/.test(String(value));
}

/** Whole base units to take from stock so that at least usableQty is left after trimming. */
export function stockQtyForUsable(usableQty: number, yieldPercent: number): number | null {
  if (!Number.isFinite(usableQty) || usableQty <= 0 || !validYieldPercent(yieldPercent)) return null;
  const qty = Math.ceil(Number(((usableQty * 100) / yieldPercent).toFixed(6)));
  return positiveBaseQuantity(qty) ? qty : null;
}

/**
 * Stock moves in whole base units, so a batch that does not divide evenly can only be sold in steps.
 * 30 eggs for 20 bowls is 1.5 eggs a bowl: step 2, and the eggs are what makes it so.
 */
export function recipeSaleStep(input: { outputQty: number; items: Array<{ sku: string; size: string; qty: number }> }) {
  const gcd = (a: number, b: number): number => b === 0 ? a : gcd(b, a % b);
  let step = 1;
  const uneven: Array<{ sku: string; size: string; qty: number; step: number }> = [];
  if (!positiveBaseQuantity(input.outputQty)) return { step, uneven };
  for (const { sku, size, qty } of input.items) {
    if (!positiveBaseQuantity(qty)) continue;
    const own = input.outputQty / gcd(input.outputQty, qty);
    if (own > 1) uneven.push({ sku, size, qty, step: own });
    step = step / gcd(step, own) * own;
  }
  return { step, uneven };
}

export function normalizeRecipeDefinition(input: RecipeDefinition): RecipeDefinition {
  if (!positiveBaseQuantity(input.outputQty)) throw new Error("จำนวนผลผลิตต้องเป็นจำนวนเต็มบวกของหน่วยฐาน");
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new Error("สูตรต้องมีวัตถุดิบอย่างน้อย 1 รายการ");
  }
  const keys = new Set<string>();
  const items = input.items.map((item) => {
    const sku = typeof item?.sku === "string" ? item.sku.trim() : "";
    const size = typeof item?.size === "string" ? item.size.trim() : "";
    if (!sku || !size || !positiveBaseQuantity(item?.qty)) {
      throw new Error("วัตถุดิบและจำนวนหน่วยฐานไม่ถูกต้อง ต้องใช้จำนวนเต็มบวก");
    }
    const key = JSON.stringify([sku, size]);
    if (keys.has(key)) throw new Error(`วัตถุดิบซ้ำในสูตร: ${sku} (${size})`);
    keys.add(key);
    if (item.yieldPercent != null && !validYieldPercent(item.yieldPercent)) {
      throw new Error(`Yield ของ ${sku} (${size}) ต้องมากกว่า 0 และไม่เกิน 100% ทศนิยมไม่เกิน 2 ตำแหน่ง`);
    }
    return { sku, size, qty: item.qty, ...(item.yieldPercent == null ? {} : { yieldPercent: item.yieldPercent }) };
  });
  return { outputQty: input.outputQty, items };
}

/** Row order is presentation only; reordering a recipe must not manufacture a new version. */
export function sameRecipeDefinition(a: RecipeDefinition, b: RecipeDefinition): boolean {
  const canonical = (items: RecipeComponentInput[]) => items
    .map(({ sku, size, qty, yieldPercent }) => JSON.stringify([sku, size, qty, yieldPercent ?? null])).sort();
  return a.outputQty === b.outputQty
    && JSON.stringify(canonical(a.items)) === JSON.stringify(canonical(b.items));
}
