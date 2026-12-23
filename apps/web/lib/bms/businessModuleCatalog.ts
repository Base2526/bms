// Pure catalog of the modules a shop can add on top of Stock Core.
// No React and no database import: the sidebar, the setup page and the server share it.
//
// This is a *display* choice. It never grants or removes a permission, never stops a service,
// and never touches a product, a balance or an order. A shop that has not chosen (`null`)
// sees exactly the menu it always had.

export const BUSINESS_MODULES = [
  "PROCUREMENT",
  "INSIGHTS",
  "POS",
  "ORDERS",
  "CRM",
  "PRODUCTION",
] as const;

export type BusinessModule = (typeof BUSINESS_MODULES)[number];

const MODULE_SET = new Set<string>(BUSINESS_MODULES);

export function isBusinessModule(value: unknown): value is BusinessModule {
  return typeof value === "string" && MODULE_SET.has(value);
}

/** Keep catalog order and drop duplicates; unknown codes are the caller's error to report. */
export function normalizeBusinessModules(values: readonly unknown[]): BusinessModule[] {
  const unknown = values.find((value) => !isBusinessModule(value));
  if (unknown !== undefined) throw new Error(`ไม่รู้จักโมดูล: ${String(unknown)}`);
  const wanted = new Set(values as BusinessModule[]);
  return BUSINESS_MODULES.filter((module) => wanted.has(module));
}

/**
 * Admin menu entries that belong to a module. Anything not listed is Stock Core or shop
 * administration and is always shown (subject to its own permission). An entry with several
 * modules appears when any of them is on.
 */
const NAV_ITEM_MODULES: Record<string, readonly BusinessModule[]> = {
  "sales.clinic": ["POS"],
  "sales.operations": ["PRODUCTION"],
  "sales.orders": ["ORDERS", "POS"],
  "sales.return-requests": ["ORDERS"],
  "sales.quotations": ["ORDERS"],
  "sales.shipment": ["ORDERS"],
  "sales.pos-shifts": ["POS"],
  // Packed online orders reach the kitchen board too.
  "sales.kitchen": ["POS", "ORDERS"],
  "sales.restaurant-floor": ["POS"],
  "sales.buffet": ["POS"],
  "sales.restaurant-planning": ["POS"],
  "sales.restaurant-templates": ["POS"],
  "sales.retail-kiosk": ["POS"],
  "sales.delivery-platforms": ["ORDERS"],
  "sales.board-game": ["POS"],
  "sales.pos-manual": ["POS"],
  "inventory.weighted-prices": ["POS", "ORDERS"],
  "inventory.purchase": ["PROCUREMENT"],
  "inventory.branch-requisitions": ["PROCUREMENT"],
  "inventory.fish-intake": ["PROCUREMENT"],
  "inventory.fish-owner": ["ORDERS"],
  "customers.inbox": ["CRM"],
  "customers.mentions": ["CRM"],
  "customers.customers": ["CRM"],
  "customers.restock": ["CRM"],
  "customers.loyalty": ["CRM"],
  "customers.coupons": ["CRM"],
  "customers.promotions": ["POS", "ORDERS"],
  "customers.followup-rules": ["CRM"],
  "customers.followup-queue": ["CRM"],
  "customers.retention-campaigns": ["CRM"],
  "finance.payment": ["POS", "ORDERS"],
  "finance.receivables": ["POS", "ORDERS"],
  "finance.tax-documents": ["POS", "ORDERS"],
  "finance.expenses": ["PROCUREMENT", "POS", "ORDERS"],
  "finance.bank-reconciliation": ["POS", "ORDERS"],
  "finance.commission": ["POS", "ORDERS"],
  "finance.payroll": ["PRODUCTION", "POS"],
  "shopfloor.pharmacy-queue": ["POS", "ORDERS", "CRM"],
  "shopfloor.pharmacy-intake-lab": ["POS", "ORDERS", "CRM"],
  "shopfloor.pharmacy-protocols": ["POS", "ORDERS", "CRM"],
  "shopfloor.pharmacy-guidance": ["POS", "ORDERS", "CRM"],
  "shopfloor.pharmacist-licenses": ["POS", "ORDERS", "CRM"],
  "shopfloor.pharmacist-manual": ["POS", "ORDERS", "CRM"],
  "settings.pos-devices": ["POS"],
  "settings.pos-readiness": ["POS"],
  "settings.playground": ["CRM"],
  "settings.ai-quality": ["CRM"],
  "settings.realtime-diagnostics": ["CRM"],
};

export const MODULE_NAV_ITEM_IDS: readonly string[] = Object.keys(NAV_ITEM_MODULES);

const shown = (required: readonly BusinessModule[] | undefined, active: readonly BusinessModule[] | null | undefined) =>
  !required || active == null || required.some((module) => active.includes(module));

/** `active == null` = the shop never chose, so nothing is filtered. */
export function navItemInModules(itemId: string, active: readonly BusinessModule[] | null | undefined): boolean {
  return shown(NAV_ITEM_MODULES[itemId], active);
}

/** The dashboard's stock-out, purchase and slow-stock advice, which needs sales recorded in BMS. */
export function showsStockInsights(active: readonly BusinessModule[] | null | undefined): boolean {
  return shown(["INSIGHTS"], active);
}

/** Go-live checks and setup steps that only matter once a module is on. */
const READINESS_MODULES: Record<string, readonly BusinessModule[]> = {
  PAYMENT_METHOD: ["POS", "ORDERS"],
  POS_CASHIER: ["POS"],
  CHAT_CHANNEL: ["CRM"],
};
const SETUP_STEP_MODULES: Record<string, readonly BusinessModule[]> = {
  payment: ["POS", "ORDERS"],
  channels: ["CRM"],
  restock: ["CRM"],
};

export function readinessCheckInModules(code: string, active: readonly BusinessModule[] | null | undefined): boolean {
  return shown(READINESS_MODULES[code], active);
}

export function setupStepInModules(key: string, active: readonly BusinessModule[] | null | undefined): boolean {
  return shown(SETUP_STEP_MODULES[key], active);
}
