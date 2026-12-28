// Stock-first shops (10.177): database-free rules.
// Run: node scripts/run-contract-tests.mjs pure stock-first
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

import { ADMIN_NAV_ITEMS, buildAdminNavigation, type AdminNavContext } from "../apps/web/lib/bms/adminNavigation.ts";
import {
  BUSINESS_MODULES, BUSINESS_MODULE_CORE_PERMISSION_EXEMPTIONS, BUSINESS_MODULE_PERMISSION_REQUIREMENTS,
  BUSINESS_MODULE_REPORT_REQUIREMENTS, MODULE_NAV_ITEM_IDS, businessModuleReportAllowed, businessModulesAllow, effectiveBusinessModules, normalizeBusinessModules,
  readinessCheckInModules, setupStepInModules,
  showsStockInsights,
} from "../apps/web/lib/bms/businessModuleCatalog.ts";
import {
  isIsoDate, OPENING_STOCK_HEADERS, OPENING_STOCK_MAX_LINES, OpeningStockFileError, parseOpeningStockWorksheet,
} from "../apps/web/lib/bms/openingStockTemplate.ts";
import { buildOpeningStockWorkbook, parseOpeningStockWorkbook } from "../apps/web/lib/bms/openingStockWorkbook.ts";
import { parseProductImportWorksheet, PRODUCT_IMPORT_TEMPLATE_HEADERS } from "../apps/web/lib/bms/productImportTemplate.ts";
import { SHOP_ARCHETYPE_OPTIONS } from "../apps/web/lib/bms/shopArchetypes.ts";
import {
  decodeStockReason, encodeStockReason, reasonsForDelta, STOCK_IN_REASONS, STOCK_OUT_REASONS,
} from "../apps/web/lib/bms/stockAdjustReasons.ts";
import { newRequestKey } from "../apps/web/lib/clientRequestKey.ts";
import en from "../apps/web/i18n/en.ts";
import th from "../apps/web/i18n/th.ts";

const XLSX = createRequire(new URL("../apps/web/package.json", import.meta.url))("xlsx");

const admin = (overrides: Partial<AdminNavContext> = {}): AdminNavContext => ({
  can: () => true, isPlatformAdmin: false, isAdministrator: true, archetype: null,
  kitchenBoardEnabled: true, wastageEnabled: true, packToolsConfigured: true, ...overrides,
});
const ids = (ctx: AdminNavContext) => {
  const nav = buildAdminNavigation(ctx, "SHOP");
  return [...nav.topLevel, ...nav.sections.flatMap((section) => section.items)].map((item) => item.id);
};

test("a shop that never chose modules keeps its whole menu, for every shop type", () => {
  const everyId = new Set(ADMIN_NAV_ITEMS.map((item) => item.id));
  for (const id of MODULE_NAV_ITEM_IDS) assert.ok(everyId.has(id), `module map names a menu entry that does not exist: ${id}`);

  for (const archetype of [null, ...SHOP_ARCHETYPE_OPTIONS.map((option) => option.value)]) {
    const before = ids(admin({ archetype }));
    assert.ok(!before.includes("inventory.opening-stock"), "the new entry must not appear in an existing shop's menu");
    assert.deepEqual(ids(admin({ archetype, businessModules: null })), before);
    // Everything on = the old menu plus the one new entry, in the same order.
    assert.deepEqual(ids(admin({ archetype, businessModules: BUSINESS_MODULES })).filter((id) => id !== "inventory.opening-stock"), before);
  }
});

test("stock only shows stock work, and a module never widens a permission", () => {
  const stockOnly = ids(admin({ businessModules: [] }));
  for (const id of ["inventory.products", "inventory.stock-counts", "inventory.stock-transfers", "inventory.opening-stock"]) {
    assert.ok(stockOnly.includes(id), `${id} belongs to Stock Core`);
  }
  for (const id of MODULE_NAV_ITEM_IDS) assert.ok(!stockOnly.includes(id), `${id} is not Stock Core`);

  const none = ids(admin({ can: () => false, isAdministrator: false, businessModules: BUSINESS_MODULES }));
  assert.ok(!none.includes("inventory.opening-stock"));
  assert.deepEqual(none, ids(admin({ can: () => false, isAdministrator: false })));
});

test("every module changes something a shop can see", () => {
  const stockOnly = ids(admin({ businessModules: [] })).length;
  for (const module of BUSINESS_MODULES) {
    const more = ids(admin({ businessModules: [module] })).length > stockOnly;
    assert.ok(more || (showsStockInsights([module]) && !showsStockInsights([])), `${module} is a choice with no effect`);
  }
  assert.equal(showsStockInsights(null), true, "a shop that never chose keeps every card");
  assert.ok(ids(admin({ businessModules: ["ORDERS"] })).includes("sales.kitchen"), "packed online orders reach the kitchen board");
});

test("a retry key can be made on a LAN address, where randomUUID does not exist", () => {
  const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
  assert.match(newRequestKey(), uuid);
  const original = Object.getOwnPropertyDescriptor(globalThis, "crypto")!;
  const { webcrypto } = createRequire(import.meta.url)("node:crypto");
  Object.defineProperty(globalThis, "crypto", { configurable: true, value: { getRandomValues: (bytes: Uint8Array) => webcrypto.getRandomValues(bytes) } });
  try {
    assert.match(newRequestKey(), uuid);
    assert.notEqual(newRequestKey(), newRequestKey());
  } finally {
    Object.defineProperty(globalThis, "crypto", original);
  }
});

test("setup steps and go-live checks follow the choice and default to all", () => {
  for (const code of ["SHOP_BRANCH", "PAYMENT_METHOD", "CATALOG", "POS_CASHIER", "CHAT_CHANNEL"]) {
    assert.equal(readinessCheckInModules(code, null), true);
  }
  assert.equal(readinessCheckInModules("POS_CASHIER", []), false);
  assert.equal(readinessCheckInModules("POS_CASHIER", ["POS"]), true);
  assert.equal(readinessCheckInModules("CATALOG", []), true);
  assert.equal(setupStepInModules("channels", null), true);
  assert.equal(setupStepInModules("channels", ["POS"]), false);
  assert.equal(setupStepInModules("products", []), true);
  assert.deepEqual(normalizeBusinessModules(["CRM", "POS", "CRM"]), ["POS", "CRM"]);
  assert.throws(() => normalizeBusinessModules(["PAYROLL"]));
});

test("server module rules classify every RBAC permission exactly once", async () => {
  const { readFileSync } = await import("node:fs");
  const permissionSource = readFileSync(new URL("../apps/web/lib/bms/permissions.ts", import.meta.url), "utf8");
  const permissions = [...permissionSource.matchAll(/^\s*"([a-z0-9_.-]+)",?\s*$/gm)].map((match) => match[1]);
  const classified = [...Object.keys(BUSINESS_MODULE_PERMISSION_REQUIREMENTS), ...BUSINESS_MODULE_CORE_PERMISSION_EXEMPTIONS];
  assert.equal(new Set(permissions).size, 180, "the permission catalog parser must cover the current permission set");
  assert.equal(new Set(classified).size, classified.length, "a permission cannot be both mapped and exempt or mapped twice");
  assert.deepEqual([...new Set(permissions)].filter((permission) => !classified.includes(permission)), []);
  assert.deepEqual(classified.filter((permission) => !permissions.includes(permission)), []);
  for (const modules of Object.values(BUSINESS_MODULE_PERMISSION_REQUIREMENTS)) {
    assert.ok(modules.length > 0);
    for (const module of modules) assert.ok(BUSINESS_MODULES.includes(module));
  }
});

test("legacy tenants keep prior navigation and access; opted-in Stock Core denies optional modules", () => {
  assert.equal(businessModulesAllow(false, [], ["POS"]), true);
  assert.equal(businessModulesAllow(true, [], ["POS", "ORDERS"]), false);
  assert.equal(businessModulesAllow(true, ["ORDERS"], ["POS", "ORDERS"]), true);
  assert.deepEqual(effectiveBusinessModules(null, false, []), null);
  assert.deepEqual(effectiveBusinessModules(["POS", "CRM"], false, []), ["POS", "CRM"]);
  assert.deepEqual(effectiveBusinessModules(null, true, ["POS"]), ["POS"]);
  assert.deepEqual(effectiveBusinessModules(["POS", "CRM"], true, ["POS"]), ["POS"]);
  assert.deepEqual(effectiveBusinessModules([], true, ["POS"]), []);
});

test("report access keeps Stock Core reports available and gates commerce/customer composites", () => {
  assert.equal(businessModuleReportAllowed(false, [], "SALES"), true, "un-enrolled tenants retain legacy access");
  assert.equal(businessModuleReportAllowed(true, [], "INVENTORY"), true, "inventory reports are Stock Core");
  assert.equal(businessModuleReportAllowed(true, [], "STOCK_LEDGER"), true, "stock ledger is Stock Core");
  assert.equal(businessModuleReportAllowed(true, [], "SALES"), false);
  assert.equal(businessModuleReportAllowed(true, ["POS"], "SALES"), true);
  assert.equal(businessModuleReportAllowed(true, ["CRM"], "CUSTOMERS"), true);
  assert.equal(businessModuleReportAllowed(true, ["CRM"], "SALES"), false);
  assert.equal(businessModuleReportAllowed(true, ["POS"], "OPERATIONS"), false, "composite operations requires all contributing modules");
  assert.equal(businessModuleReportAllowed(true, BUSINESS_MODULES, "SPECIALIZED"), true);
  for (const modules of Object.values(BUSINESS_MODULE_REPORT_REQUIREMENTS)) {
    for (const module of modules) assert.ok(BUSINESS_MODULES.includes(module));
  }
});

test("a blank import price stays an error unless the importer said it means no price", () => {
  const row = PRODUCT_IMPORT_TEMPLATE_HEADERS.map((name) => (name === "SKU" ? "FAKE-1" : name === "ชื่อสินค้า" ? "FAKE" : ""));
  const sheet = [[...PRODUCT_IMPORT_TEMPLATE_HEADERS], row];
  const strict = parseProductImportWorksheet(sheet)[0];
  assert.ok(strict.price < 0, "a forgotten price must be refused by the server check");
  assert.equal("selling_price_unset" in strict, false);

  const unpriced = parseProductImportWorksheet(sheet, { blankPriceMeansUnset: true })[0];
  assert.equal(unpriced.price, 0);
  assert.equal(unpriced.selling_price_unset, true);

  const priceColumn = PRODUCT_IMPORT_TEMPLATE_HEADERS.findIndex((name) => name.includes("ราคาขาย"));
  assert.ok(priceColumn >= 0);
  const zero = parseProductImportWorksheet([sheet[0], row.map((cell, index) => (index === priceColumn ? "0" : cell))], { blankPriceMeansUnset: true })[0];
  assert.equal(zero.price, 0);
  assert.equal("selling_price_unset" in zero, false, "a typed 0 is a price of 0, not a missing price");
});

test("opening stock file: blanks are skipped, unreadable quantities are kept for the check", () => {
  const head = [...OPENING_STOCK_HEADERS];
  assert.deepEqual(parseOpeningStockWorksheet([head, ["A", "m", "1,200", "", ""], ["B", "", "", "", ""]]),
    [{ sku: "A", size: "m", qty: 1200, lotNo: null, expiryDate: null }]);
  assert.deepEqual(parseOpeningStockWorksheet([head, ["A", "", "1"], ["", "", "50"]]).map((line) => [line.sku, line.qty]),
    [["A", 1], ["", 50]], "50 counted pieces must not vanish because the SKU cell is empty");
  for (const bad of ["1.5", "-2", "12 ชิ้น", "1,2"]) {
    assert.ok(Number.isNaN(parseOpeningStockWorksheet([head, ["A", "", bad]])[0].qty), `${bad} must not become a number`);
  }
  const code = (rows: unknown[][]) => {
    try { parseOpeningStockWorksheet(rows); } catch (error) { return (error as OpeningStockFileError).code; }
    return null;
  };
  assert.equal(code([]), "EMPTY_FILE");
  assert.equal(code([head]), "EMPTY_FILE");
  assert.equal(code([["SKU"], ["A"]]), "MISSING_HEADERS");
  assert.equal(code([head, ...Array.from({ length: OPENING_STOCK_MAX_LINES + 1 }, (_, i) => [`S${i}`, "", "1"])]), "TOO_MANY_ROWS");
  assert.equal(isIsoDate("2026-02-30"), false);
  assert.equal(isIsoDate("2028-02-29"), true);
});

test("opening stock workbook round-trips and reads Excel date cells without shifting the day", () => {
  const workbook = buildOpeningStockWorkbook([{ sku: "00123", size: "STD" }]);
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  sheet.C2 = { t: "n", v: 7 };
  sheet.D2 = { t: "s", v: "LOT-1" };
  sheet.E2 = { t: "n", v: 46387, z: "yyyy-mm-dd" }; // 2026-12-31
  const read = XLSX.read(XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }), { type: "buffer", raw: true });
  assert.deepEqual(parseOpeningStockWorkbook(read),
    [{ sku: "00123", size: "STD", qty: 7, lotNo: "LOT-1", expiryDate: "2026-12-31" }]);
});

test("adjustment reasons are stable codes with labels, and old notes read back unchanged", () => {
  assert.deepEqual(reasonsForDelta(-1), STOCK_OUT_REASONS);
  assert.deepEqual(reasonsForDelta(1), STOCK_IN_REASONS);
  for (const reason of new Set([...STOCK_OUT_REASONS, ...STOCK_IN_REASONS])) {
    assert.deepEqual(decodeStockReason(encodeStockReason(reason, " slip 9 ")), { reason, detail: "slip 9" });
    assert.deepEqual(decodeStockReason(encodeStockReason(reason)), { reason, detail: null });
    for (const dictionary of [th, en] as any[]) {
      assert.equal(typeof dictionary.admin_products[`adjust_reason_${reason.toLowerCase()}`], "string", reason);
    }
  }
  assert.deepEqual(decodeStockReason("PO:123"), { reason: null, detail: "PO:123" });
  assert.deepEqual(decodeStockReason("REASON:MADE_UP"), { reason: null, detail: "REASON:MADE_UP" });
  assert.deepEqual(decodeStockReason(null), { reason: null, detail: null });
});

test("every module and every refusal the service can return has a label in both languages", async () => {
  const { readFileSync } = await import("node:fs");
  const service = readFileSync(new URL("../apps/web/lib/bms/openingStock.ts", import.meta.url), "utf8");
  const union = (name: string) => {
    const body = new RegExp(`type ${name} =([\\s\\S]*?);`).exec(service)?.[1] ?? "";
    const codes = [...body.matchAll(/"([A-Z_]+)"/g)].map((match) => match[1]);
    assert.ok(codes.length > 5, `${name} was not found in the service`);
    return codes;
  };
  for (const dictionary of [th, en] as any[]) {
    for (const code of union("OpeningLineIssue")) assert.equal(typeof dictionary.admin_opening_stock[`issue_${code.toLowerCase()}`], "string", code);
    for (const code of union("HeaderReason")) assert.equal(typeof dictionary.admin_opening_stock[`reason_${code.toLowerCase()}`], "string", code);
    for (const module of BUSINESS_MODULES) {
      assert.equal(typeof dictionary.admin_business_modules[module.toLowerCase()], "string", module);
      assert.equal(typeof dictionary.admin_business_modules[`${module.toLowerCase()}_desc`], "string", module);
    }
  }
});

test("the opening stock route checks permission, takes the shop from the session and reports clearly", async () => {
  const { loadWithStubs } = await import("./testing/webhookHarness.mts");
  const calls: any[] = [];
  let auth: any = { ok: true, tenantId: "FAKE-shop", adminId: 7 };
  let result: any = { status: "POSTED" };
  const permissions: string[] = [];
  const route = loadWithStubs("apps/web/app/api/bms/inventory/opening-stock/route.ts", {
    "next/server": { NextResponse: { json: (body: unknown, init?: { status?: number }) => ({ body, status: init?.status ?? 200 }) } },
    "@/lib/bms/adminRouteAuth": { authorizeAdminRoute: async (permission: string) => { permissions.push(permission); return auth; } },
    "@/lib/bms/locations": { allowedLocationIdsForUser: async () => ["FAKE-branch"], listLocationsForUser: async () => [] },
    "@/lib/bms/openingStock": {
      postOpeningStock: async (input: any) => { calls.push(["post", input]); return result; },
      previewOpeningStock: async (input: any) => { calls.push(["preview", input]); return result; },
      listOpeningDocuments: async () => [], getOpeningDocumentLines: async () => null, listOpeningCandidates: async () => null,
    },
    "@/lib/log/routeError": { withRouteErrorLog: (_name: string, handler: Function) => handler },
  });
  const post = (body: unknown) => route.POST({ json: async () => body });
  const get = (search: string) => route.GET({ nextUrl: new URL(`http://localhost/x${search}`) });

  assert.equal((await post({ action: "post", tenantId: "OTHER-shop", allowedLocationIds: null, actorUserId: "OTHER", idempotencyKey: "FAKE-key-1" })).status, 200);
  const sent = calls[0][1];
  assert.deepEqual([sent.tenantId, sent.actorUserId, sent.allowedLocationIds, sent.idempotencyKey], ["FAKE-shop", "7", ["FAKE-branch"], "FAKE-key-1"]);
  for (const [status, code] of [["INVALID", 400], ["LINES_REJECTED", 409], ["IDEMPOTENCY_CONFLICT", 409]] as const) {
    result = { status };
    assert.equal((await post({ action: "post" })).status, code);
  }
  assert.equal((await post({ action: "apply" })).status, 400);
  assert.equal((await get("?id=x")).status, 404);
  assert.equal((await get("?candidatesFor=x")).status, 404);

  calls.length = 0;
  for (const status of [401, 403]) {
    auth = { ok: false, status };
    assert.equal((await post({ action: "post" })).status, status);
    assert.equal((await get("")).status, status);
  }
  assert.deepEqual(calls, []);
  assert.deepEqual([...new Set(permissions)], ["inventory.count.apply"]);
});
