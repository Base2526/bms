import { createPosTranslator } from "@/i18n/posClient";
import { describeStockRule, type StockRuleCode, type StockRuleParams } from "@/lib/pos/stockRuleText";

/** A sale the recipe or its options cannot supply. `message` keeps the short code for logs. */
export class StockRuleError extends Error {
  constructor(readonly code: StockRuleCode, message: string, readonly params: StockRuleParams) {
    super(message);
    this.name = "StockRuleError";
  }
}

/**
 * What a refused sale returns: a sentence for clients that only show `reason`, plus the code
 * and values so a screen can say the same thing in its own language.
 */
export function stockRuleRefusal(error: unknown): { reason: string; code?: StockRuleCode; params?: StockRuleParams } {
  if (error instanceof StockRuleError) {
    return { reason: describeStockRule(error.code, error.params, createPosTranslator("th")), code: error.code, params: error.params };
  }
  return { reason: error instanceof Error ? error.message : "คำนวณ Stock ไม่สำเร็จ" };
}
