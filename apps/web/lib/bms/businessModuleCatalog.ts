// Pure catalog of the modules a shop can add on top of Stock Core.
// No React and no database import: the sidebar, setup page and server share it.
// Display choices are not authorization; explicit tenant enrollment and RBAC are separate gates.

export const BUSINESS_MODULES = [
  "PROCUREMENT",
  "INSIGHTS",
  "POS",
  "ORDERS",
  "CRM",
  "PRODUCTION",
] as const;

export type BusinessModule = (typeof BUSINESS_MODULES)[number];

/** Report types that read commerce/customer/operations data outside a stock report. */
export const BUSINESS_MODULE_REPORT_REQUIREMENTS: Readonly<Record<string, readonly BusinessModule[]>> = {
  SALES: ["POS", "ORDERS"], PROFIT: ["POS", "ORDERS"], PRODUCTS: ["POS", "ORDERS"],
  PAYMENTS: ["POS", "ORDERS"], PURCHASES: ["PROCUREMENT"], CUSTOMERS: ["CRM"],
  OPERATIONS: ["PRODUCTION", "POS", "ORDERS"], SPECIALIZED: ["PRODUCTION", "POS", "ORDERS", "CRM"],
  VAT_SALES: ["POS", "ORDERS"], VAT_PURCHASE: ["PROCUREMENT", "POS", "ORDERS"],
  BOARD_GAME_ANALYTICS: ["POS"],
};

/** Composite reports require every source module in these lists to avoid partial data leaks. */
export const BUSINESS_MODULE_REPORT_ALL_REQUIREMENTS: Readonly<Record<string, readonly BusinessModule[]>> = {
  OPERATIONS: ["POS", "ORDERS", "PRODUCTION", "PROCUREMENT"],
  SPECIALIZED: BUSINESS_MODULES,
};

export function businessModuleReportAllowed(
  enforced: boolean, enabled: readonly BusinessModule[], reportType: string,
): boolean {
  if (!enforced) return true;
  const all = BUSINESS_MODULE_REPORT_ALL_REQUIREMENTS[reportType];
  if (all) return all.every((module) => enabled.includes(module));
  return businessModulesAllow(enforced, enabled, BUSINESS_MODULE_REPORT_REQUIREMENTS[reportType] ?? []);
}

/**
 * Server-side access rules for permissions that belong to an optional module.
 * If a permission serves more than one module, any enabled module in the list may use it;
 * the service still validates the concrete record/channel and normal RBAC remains required.
 * Permissions omitted here are deliberate Stock Core/platform permissions.
 */
export const BUSINESS_MODULE_PERMISSION_REQUIREMENTS: Readonly<Record<string, readonly BusinessModule[]>> = {
  "purchase.view": ["PROCUREMENT"], "purchase.edit": ["PROCUREMENT"],
  "purchase.receive": ["PROCUREMENT"], "purchase.cancel": ["PROCUREMENT"],
  "inventory.requisition.view": ["PROCUREMENT"], "inventory.requisition.create": ["PROCUREMENT"],
  "inventory.requisition.review": ["PROCUREMENT"],

  "order.view": ["POS", "ORDERS"], "order.create": ["POS", "ORDERS"],
  "order.pay": ["POS", "ORDERS"], "order.ship": ["POS", "ORDERS"],
  "order.cancel": ["POS", "ORDERS"], "order.return": ["POS", "ORDERS"],
  "order.line.cancel": ["POS", "ORDERS"],
  "quotation.view": ["ORDERS"], "quotation.create": ["ORDERS"],
  "quotation.approve": ["ORDERS"], "quotation.send": ["ORDERS"],
  "quotation.accept": ["ORDERS"], "quotation.convert": ["ORDERS"],
  "shipping.view": ["ORDERS"], "shipping.create": ["ORDERS"], "shipping.update": ["ORDERS"],
  "delivery.integration.view": ["ORDERS"], "delivery.integration.manage": ["ORDERS"],
  "delivery.mapping.manage": ["ORDERS"], "delivery.settlement.view": ["ORDERS"],
  "delivery.settlement.manage": ["ORDERS"], "delivery.dispute.manage": ["ORDERS"],
  "restaurant.order_intake.manage": ["POS", "ORDERS"],
  "restaurant.delivery.review": ["POS", "ORDERS"], "restaurant.delivery.handoff": ["POS", "ORDERS"],
  "payment.view": ["POS", "ORDERS"], "payment.submit": ["POS", "ORDERS"],
  "payment.confirm": ["POS", "ORDERS"], "payment.refund": ["POS", "ORDERS"],
  "tax.document.view": ["POS", "ORDERS"], "tax.document.issue": ["POS", "ORDERS"],
  "tax.document.adjust": ["POS", "ORDERS"], "tax.period.close": ["POS", "ORDERS"],
  "tax.setting.manage": ["POS", "ORDERS"], "etax.view": ["POS", "ORDERS"],
  "etax.manage": ["POS", "ORDERS"], "bank_reconciliation.view": ["POS", "ORDERS"],
  "bank_reconciliation.import": ["POS", "ORDERS"], "bank_reconciliation.review": ["POS", "ORDERS"],
  "bank_reconciliation.close": ["POS", "ORDERS"],
  "ar.view": ["POS", "ORDERS"], "ar.sell": ["POS", "ORDERS"],
  "ar.collect": ["POS", "ORDERS"], "ar.manage": ["POS", "ORDERS"],
  "ar.writeoff": ["POS", "ORDERS"], "commission.view": ["POS", "ORDERS"],
  "commission.manage": ["POS", "ORDERS"],
  "expense.view": ["PROCUREMENT", "POS", "ORDERS"],
  "expense.manage": ["PROCUREMENT", "POS", "ORDERS"],

  "pos.sell": ["POS"], "pos.open_item.sell": ["POS"], "pos.shift.open": ["POS"],
  "pos.shift.close": ["POS"], "pos.discount.approve": ["POS"], "pos.device.manage": ["POS"],
  "pos.pin.manage": ["POS"], "pos.staff.manage": ["POS"], "pos.void": ["POS"],
  "pos.cash.movement": ["POS"], "pos.expense.create": ["POS"], "pos.expense.personal": ["POS"],
  "pos.petty_cash.manage": ["POS"], "pos.shift.report": ["POS"], "pos.shift.report.all": ["POS"],
  "pos.nosale": ["POS"], "pos.return.cross_branch": ["POS"], "pos.return.noreceipt": ["POS"],
  "pos.deposit.take": ["POS"], "pos.deposit.cancel": ["POS"],
  "retail.kiosk.manage": ["POS"], "restaurant.floor.manage": ["POS"],
  "restaurant.kitchen.update": ["POS"], "restaurant.check.cancel": ["POS"],
  "board_game.session.manage": ["POS"], "board_game.session.override_time": ["POS"],
  "board_game.session.cancel": ["POS"], "board_game.floor.manage": ["POS"],
  "board_game.rate.manage": ["POS"], "board_game.library.view": ["POS"],
  "board_game.library.manage": ["POS"], "board_game.reports.view": ["POS"],
  "board_game.pass.manage": ["POS"], "board_game.offer.manage": ["POS"],
  "board_game.identity.reveal": ["POS"], "clinic.staff.manage": ["POS"],
  "clinic.patient.register": ["POS"], "clinic.patient.read": ["POS"],
  "clinic.appointment.manage": ["POS"], "clinic.record.read": ["POS"],
  "clinic.record.write": ["POS"], "clinic.record.sign": ["POS"],
  "clinic.billing.manage": ["POS"], "clinic.audit.read": ["POS"],
  "buffet.view": ["POS"], "buffet.manage": ["POS"], "buffet.record": ["POS"],

  "customer.view": ["CRM"], "customer.edit": ["CRM"], "inbox.view": ["CRM"],
  "inbox.reply": ["CRM"], "inbox.manage": ["CRM"], "inbox.assign": ["CRM"],
  "member.view": ["CRM"], "member.manage": ["CRM"], "loyalty.adjust": ["CRM"],
  "loyalty.settings": ["CRM"], "coupon.view": ["CRM"], "coupon.manage": ["CRM"],
  "followup.view": ["CRM"], "followup.manage": ["CRM"], "retention.view": ["CRM"],
  "retention.manage": ["CRM"], "ai_quality.view": ["CRM"], "ai_quality.review": ["CRM"],
  "storecredit.issue": ["CRM", "POS"], "storecredit.redeem": ["CRM", "POS"],
  "storecredit.adjust": ["CRM", "POS"],
  "pharmacy.assessment.read": ["POS", "ORDERS", "CRM"],
  "pharmacy.assessment.assign": ["POS", "ORDERS", "CRM"],
  "pharmacy.assessment.request_more_information": ["POS", "ORDERS", "CRM"],
  "pharmacy.assessment.review": ["POS", "ORDERS", "CRM"],
  "pharmacy.assessment.approve": ["POS", "ORDERS", "CRM"],
  "pharmacy.assessment.reject": ["POS", "ORDERS", "CRM"],
  "pharmacy.protocol.manage": ["POS", "ORDERS", "CRM"],
  "pharmacy.audit.read": ["POS", "ORDERS", "CRM"],
  "pharmacy.evidence.read": ["POS", "ORDERS", "CRM"],
  "pharmacy.evidence.manage": ["POS", "ORDERS", "CRM"],
  "pharmacy.policy.read": ["POS", "ORDERS", "CRM"],
  "pharmacy.policy.review": ["POS", "ORDERS", "CRM"],

  "operations.quality.view": ["PRODUCTION"], "operations.quality.manage": ["PRODUCTION"],
  "operations.quality.hold": ["PRODUCTION"], "operations.quality.review": ["PRODUCTION"],
  "operations.material.view": ["PRODUCTION"], "operations.material.manage": ["PRODUCTION"],
  "operations.material.review": ["PRODUCTION"], "operations.roster.manage": ["PRODUCTION"],
  "operations.production.manage": ["PRODUCTION"], "operations.production.post": ["PRODUCTION"],
  "operations.standard.manage": ["PRODUCTION"], "operations.standard.assess": ["PRODUCTION"],
  "operations.improvement.manage": ["PRODUCTION"], "operations.roster.accept": ["PRODUCTION"],
  "operations.handover.manage": ["PRODUCTION"], "operations.handover.receive": ["PRODUCTION"],
  "operations.summary.review": ["PRODUCTION"], "operations.checklist.view": ["PRODUCTION"],
  "operations.checklist.execute": ["PRODUCTION"], "operations.checklist.review": ["PRODUCTION"],
  "operations.checklist.manage": ["PRODUCTION"],
  "payroll.view": ["PRODUCTION", "POS"], "payroll.manage": ["PRODUCTION", "POS"],
  "payroll.approve": ["PRODUCTION", "POS"],

  "report.email": ["INSIGHTS"],
  "product.weighted_price.publish": ["POS", "ORDERS"],
};

/** Explicitly kept outside optional modules: Stock Core, tenant administration, or platform operations. */
export const BUSINESS_MODULE_CORE_PERMISSION_EXEMPTIONS = [
  "retail_local.license.view", "retail_local.license.manage",
  "product.view", "product.edit", "product.spec.publish", "product.delete", "stock.adjust",
  "inventory.transfer", "inventory.count", "inventory.count.apply", "report.view", "action.manage",
  "user.view", "user.manage", "location.manage",
  "support.logs.view", "support.logs.export", "support.logs.send",
] as const;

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

/** Navigation uses display choice, capped by enabled modules after explicit enrollment. */
export function effectiveBusinessModules(
  display: readonly BusinessModule[] | null,
  enforced: boolean,
  allowed: readonly BusinessModule[],
): BusinessModule[] | null {
  if (!enforced) return display == null ? null : [...display];
  return (display ?? allowed).filter((module) => allowed.includes(module));
}

export function businessModulesAllow(
  enforced: boolean,
  enabled: readonly BusinessModule[],
  required: readonly BusinessModule[],
): boolean {
  return !enforced || required.length === 0 || required.some((module) => enabled.includes(module));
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
