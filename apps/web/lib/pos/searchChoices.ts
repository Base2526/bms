// What the register may do with one product-search result.
//
// RECIPE and NON_STOCK products keep their own stock at 0 on purpose: the sale takes ingredients
// (or nothing). Their 0 is not "sold out", so it must not hide the size or block the click.
// The server still checks ingredients when the bill is paid.

export type PosSearchChoiceInput = {
  availability?: string | null;
  /** Absent on an older server: treat the number as real stock. */
  stockTracked?: boolean | null;
  availableTotal: number;
  availableSizes: Array<{ size: string; available: number }>;
};

export type PosSearchChoices = {
  soldOutToday: boolean;
  stockTracked: boolean;
  /** Sizes the cashier can press. */
  sizes: Array<{ size: string; available: number }>;
  /** What a press on the whole row adds. null = the cashier must press a size (or nothing can be sold). */
  rowPick: { size: string | null } | null;
};

export function posSearchChoices(item: PosSearchChoiceInput): PosSearchChoices {
  const stockTracked = item.stockTracked !== false;
  if (item.availability === "SOLD_OUT_TODAY") {
    return { soldOutToday: true, stockTracked, sizes: [], rowPick: null };
  }
  const sizes = stockTracked
    ? item.availableSizes.filter((variant) => variant.available > 0)
    : item.availableSizes;
  const rowPick = sizes.length === 1
    ? { size: sizes[0].size }
    // A product without any size row still has a code; let the server resolve it and answer.
    : sizes.length === 0 && !stockTracked ? { size: null } : null;
  return { soldOutToday: false, stockTracked, sizes, rowPick };
}
