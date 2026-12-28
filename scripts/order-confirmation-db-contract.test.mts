// =============================================================
// create_order บน customer surface ต้องไม่เขียนก่อนลูกค้ายืนยัน — กับ Postgres จริง
// -------------------------------------------------------------
// **เขียนจริงลงฐาน ห้ามรันกับ production** (สร้าง/ลบข้อมูลของตัวเองครบ รันซ้ำได้)
//
// รันจาก apps/web (ดูคำสั่งเต็มใน CLAUDE.local.md § เทส):
//   cd apps/web && POSTGRES_HOST=localhost ... npx tsx \
//     --import ../../scripts/testing/next-runtime-shim.mjs \
//     --test --test-concurrency=1 --test-force-exit \
//     ../../scripts/order-confirmation-db-contract.test.mts
// =============================================================
import assert from "node:assert/strict";
import test, { after, before } from "node:test";

import { query } from "../apps/web/lib/db.ts";
import { ALL_TOOLS } from "../apps/web/lib/bms/tools/catalog.ts";
import { orderQuoteFingerprint } from "../apps/web/lib/bms/orderQuote.ts";
import type { ExecCtx } from "../apps/web/lib/bms/tools/types.ts";
import { DECLARE_FAKE_SALES_SURFACES_SQL } from "./testing/salesSurfaces.mts";

const SKU = "TEST-CONFIRM-SKU";
const SIZE = "M";
const CUSTOMER_REF = "TEST-CONFIRM-CUSTOMER";

let tenantId = "";
let locationId = "";
const createOrderTool = ALL_TOOLS.find((tool) => tool.name === "create_order")!;

function ctx(overrides: Partial<ExecCtx> = {}): ExecCtx {
  return {
    tenantId,
    surface: "customer",
    actor: "ai:customer",
    channel: "web",
    customerRef: CUSTOMER_REF,
    ...overrides,
  } as ExecCtx;
}

async function cleanup() {
  if (!tenantId) return;
  await query(
    `DELETE FROM bms_order_items WHERE order_id IN (
       SELECT id FROM bms_orders WHERE tenant_id = $1 AND customer_ref = $2)`,
    [tenantId, CUSTOMER_REF]
  );
  await query(`DELETE FROM bms_orders WHERE tenant_id = $1 AND customer_ref = $2`, [
    tenantId,
    CUSTOMER_REF,
  ]);
  // ต้องลบก่อน bms_products: FK bms_stock_movements_product_fk เป็น composite (tenant_id, sku)
  // การจอง/ตัดสต็อกของบิลที่สร้างสำเร็จในเทสนี้ทิ้งแถวไว้ที่นี่
  await query(`DELETE FROM bms_stock_movements WHERE tenant_id = $1 AND product_sku = $2`, [
    tenantId,
    SKU,
  ]);
  for (const table of ["bms_branch_price_windows", "bms_branch_prices", "bms_product_modifiers", "bms_product_modifier_groups"])
    await query(`DELETE FROM ${table} WHERE tenant_id = $1 AND product_sku = $2`, [tenantId, SKU]);
  await query(`DELETE FROM bms_product_packs WHERE tenant_id = $1 AND product_sku = $2`, [tenantId, SKU]);
  await query(`DELETE FROM bms_conversations WHERE tenant_id = $1 AND customer_ref = $2`, [tenantId, CUSTOMER_REF]);
  await query(`DELETE FROM bms_inventory WHERE tenant_id = $1 AND product_sku = $2`, [
    tenantId,
    SKU,
  ]);
  await query(`DELETE FROM bms_products WHERE tenant_id = $1 AND sku = $2`, [tenantId, SKU]);
}

before(async () => {
  const tenant = await query<{ id: string }>(`SELECT id FROM bms_tenants ORDER BY created_at LIMIT 1`);
  tenantId = tenant.rows[0]!.id;
  await cleanup();
  await query(
    `INSERT INTO bms_products (tenant_id, sku, name, price, active)
     VALUES ($1, $2, 'สินค้าทดสอบยืนยันออร์เดอร์', 100, TRUE)`,
    [tenantId, SKU]
  );
  // สินค้าที่ INSERT ตรง ๆ เป็นฉบับร่างตั้งแต่ 9.51 — ต้องประกาศช่องทางขายเอง
  await query(DECLARE_FAKE_SALES_SURFACES_SQL, [tenantId]);
  // bms_inventory.location_id เป็น NOT NULL ตั้งแต่ 7.84 (multi-location) — ต้องผูกสาขา
  // ใช้สำนักงานใหญ่ของร้าน ไม่สร้างสาขาใหม่ (branch_code '00000' สงวนไว้ให้สำนักงานใหญ่)
  const location = await query<{ id: string }>(
    `SELECT id FROM bms_locations
      WHERE tenant_id = $1
      ORDER BY is_head_office DESC, created_at
      LIMIT 1`,
    [tenantId]
  );
  locationId = location.rows[0]?.id ?? "";
  assert.ok(locationId, "ร้านแรกไม่มีสาขาเลย — ต้อง apply 7.84 ก่อนรันเทสนี้");
  await query(
    `INSERT INTO bms_inventory (tenant_id, product_sku, size, current_stock, reserved_stock, location_id)
     VALUES ($1, $2, $3, 50, 0, $4)`,
    [tenantId, SKU, SIZE, locationId]
  );
});

let modifiersEnabled: boolean | undefined;
const setModifiers = (enabled: boolean) => query(`INSERT INTO bms_store_capabilities (tenant_id, capability, enabled) VALUES ($1, 'MODIFIER', $2)
  ON CONFLICT (tenant_id, capability) DO UPDATE SET enabled = EXCLUDED.enabled`, [tenantId, enabled]);

after(async () => {
  await cleanup();
  // The shop is shared with other files, so its own setting comes back.
  if (modifiersEnabled !== undefined) await setModifiers(modifiersEnabled);
});

async function orderCount(): Promise<number> {
  const res = await query<{ n: string }>(
    `SELECT count(*) AS n FROM bms_orders WHERE tenant_id = $1 AND customer_ref = $2`,
    [tenantId, CUSTOMER_REF]
  );
  return Number(res.rows[0]!.n);
}

async function reservedStock(): Promise<number> {
  const res = await query<{ reserved_stock: number }>(
    `SELECT reserved_stock FROM bms_inventory WHERE tenant_id = $1 AND product_sku = $2 AND size = $3`,
    [tenantId, SKU, SIZE]
  );
  return Number(res.rows[0]!.reserved_stock);
}

const LINES = [{ sku: SKU, size: SIZE, qty: 2 }];

/** The summary a customer is shown for these arguments; its fingerprint is what their "yes" confirms. */
async function quote(args: Record<string, unknown>) {
  const execCtx = ctx();
  await createOrderTool.execute(args, execCtx);
  return execCtx.pendingOrderQuote!;
}

test("ครั้งแรกที่ยังไม่มีคำยืนยัน: ไม่สร้างบิล ไม่จองสต็อก และคืนรายการมาให้ยืนยัน", async () => {
  const before = await orderCount();
  const execCtx = ctx();
  const result = await createOrderTool.execute({ items: LINES }, execCtx);

  assert.equal(result.ok, true);
  assert.equal((result.data as any).status, "CONFIRMATION_REQUIRED");
  // ต้องคืนรายการครบ พร้อมชื่อสินค้าจริงจาก catalog (ไม่ใช่ SKU เปล่า)
  assert.equal((result.data as any).items.length, 1);
  assert.equal((result.data as any).items[0].name, "สินค้าทดสอบยืนยันออร์เดอร์");
  assert.equal((result.data as any).items[0].displayQty, 2);

  // สิ่งสำคัญที่สุดของเทสนี้: ฐานต้องไม่ขยับเลย
  assert.equal(await orderCount(), before, "ยังไม่ยืนยันแต่มีบิลเกิดขึ้น");
  assert.equal(await reservedStock(), 0, "ยังไม่ยืนยันแต่สต็อกถูกจองไปแล้ว");
  // และต้องติดธงให้ pipeline เอาไปถามยืนยัน
  // The confirmation is bound to the unit price the customer saw, not only to the lines.
  assert.equal(execCtx.pendingOrderQuote?.fingerprint, orderQuoteFingerprint([{ ...LINES[0], unitPrice: 100 }]));
  assert.equal(execCtx.createdOrderId, undefined);
});

test("เรียกซ้ำโดยยังไม่ยืนยัน ก็ยังไม่เขียน (ไม่มีทางหลุดด้วยการยิงซ้ำ)", async () => {
  const before = await orderCount();
  await createOrderTool.execute({ items: LINES }, ctx());
  await createOrderTool.execute({ items: LINES }, ctx());
  assert.equal(await orderCount(), before);
  assert.equal(await reservedStock(), 0);
});

test("ยืนยันแล้วด้วยรายการชุดเดิม: สร้างบิลจริงและจองสต็อกจริง", async () => {
  const before = await orderCount();
  const execCtx = ctx({
    customerConfirmedQuote: { fingerprint: (await quote({ items: LINES })).fingerprint },
  });
  const result = await createOrderTool.execute({ items: LINES }, execCtx);

  assert.equal(result.ok, true);
  assert.equal((result.data as any).status, "CREATED");
  assert.equal(await orderCount(), before + 1);
  assert.equal(await reservedStock(), 2);
  assert.ok(execCtx.createdOrderId, "บิลถูกสร้างแล้วแต่ไม่ได้ตั้ง createdOrderId");
  assert.equal(execCtx.pendingOrderQuote, undefined);
});

test("คำยืนยันของตะกร้าอื่นใช้ข้ามตะกร้าไม่ได้", async () => {
  const before = await orderCount();
  const reservedBefore = await reservedStock();
  // ลูกค้ายืนยัน 2 ชิ้น แต่โมเดลส่ง 9 ชิ้นมา — ต้องไม่ผ่าน
  const execCtx = ctx({
    customerConfirmedQuote: { fingerprint: (await quote({ items: [{ sku: SKU, size: SIZE, qty: 2 }] })).fingerprint },
  });
  const result = await createOrderTool.execute(
    { items: [{ sku: SKU, size: SIZE, qty: 9 }] },
    execCtx
  );
  assert.equal((result.data as any).status, "CONFIRMATION_REQUIRED");
  assert.equal(await orderCount(), before, "จำนวนถูกเปลี่ยนหลังลูกค้ายืนยันแล้วยังสร้างบิลได้");
  assert.equal(await reservedStock(), reservedBefore);
});

test("staff surface ไม่ถูกกระทบ — แอดมินสร้างบิลได้ในครั้งเดียวเหมือนเดิม", async () => {
  const before = await orderCount();
  const execCtx = ctx({
    surface: "staff",
    actor: "staff@example.com",
    customerRef: null,
    ctx: { admin: { id: null } },
  });
  const result = await createOrderTool.execute(
    { items: LINES, customerRef: CUSTOMER_REF, channel: "web" },
    execCtx
  );
  assert.equal(result.ok, true);
  assert.equal((result.data as any).status, "CREATED");
  assert.equal(await orderCount(), before + 1);
  assert.equal(execCtx.pendingOrderQuote, undefined);
});

// The pipeline has two more ways to an order besides the model's own create_order call.
const orderLines = async () => (await query(
  `SELECT i.qty, i.pack_code, i.pack_qty FROM bms_order_items i JOIN bms_orders o ON o.id = i.order_id
    WHERE o.tenant_id = $1 AND o.customer_ref = $2 ORDER BY o.created_at DESC, i.id LIMIT 1`, [tenantId, CUSTOMER_REF])).rows;

async function chat(t: any) {
  t.mock.method(globalThis, "fetch", async () => { throw new Error("no provider may be contacted"); });
  const { runPipeline } = await import("../apps/web/lib/bms/pipeline.ts");
  const { logConversation } = await import("../apps/web/lib/bms/inbox.ts");
  return async (message: string) => {
    const result = await runPipeline(message, "web", tenantId, CUSTOMER_REF);
    await logConversation(tenantId, "web", CUSTOMER_REF, message, result.reply, result.quality);
    return result;
  };
}

for (const [name, message] of [
  ["ordering again", "สั่งเหมือนเดิม"],
  ["ordering while the AI provider is unavailable", "เอา สินค้าทดสอบยืนยันออร์เดอร์ ไซซ์ M 2 ชิ้น"],
] as const) {
  test(`${name} shows every line and writes nothing until the customer says yes`, async (t) => {
    const say = await chat(t);
    const orders = await orderCount(), reserved = await reservedStock();
    const quote = await say(message);
    assert.equal(await orderCount(), orders, `${quote.tool}: ${quote.reply}`);
    assert.equal(await reservedStock(), reserved);
    assert.match(quote.reply, /สินค้าทดสอบยืนยันออร์เดอร์[\s\S]*ยืนยัน/);
    const done = await say("ยืนยัน");
    assert.equal(await orderCount(), orders + 1, `${done.tool}: ${done.reply}`);
    assert.equal(await reservedStock(), reserved + 2);
    await say("ยืนยัน");
    assert.equal(await orderCount(), orders + 1, "a second yes is not a second order");
  });
}

test("ordering a pack again asks about the pack, not loose pieces", async (t) => {
  await query(`INSERT INTO bms_product_packs (tenant_id, product_sku, pack_code, unit_name, base_qty, price)
    VALUES ($1, $2, 'BOX', 'กล่องทดสอบ', 6, 500)`, [tenantId, SKU]);
  const staff = ctx({ surface: "staff", actor: "staff@example.com", customerRef: null, ctx: { admin: { id: null } } } as any);
  await createOrderTool.execute({ items: [{ sku: SKU, size: SIZE, qty: 1, packCode: "BOX" }], customerRef: CUSTOMER_REF, channel: "web" }, staff);
  const say = await chat(t);
  assert.match((await say("สั่งเหมือนเดิม")).reply, /กล่องทดสอบ/);
  await say("ยืนยัน");
  assert.deepEqual(await orderLines(), [{ qty: 6, pack_code: "BOX", pack_qty: 1 }]);
});

// ---- The price in the summary is the price of the order ----
const lastOrder = async () => (await query(
  `SELECT o.id, o.total_amount::float AS total, o.preferred_carrier AS carrier, i.qty, i.pack_code, i.pack_qty, i.line_amount::float AS amount
     FROM bms_orders o JOIN bms_order_items i ON i.order_id = o.id
    WHERE o.tenant_id = $1 AND o.customer_ref = $2 ORDER BY o.created_at DESC LIMIT 1`, [tenantId, CUSTOMER_REF])).rows[0];
const setPrice = (price: number) => query(`UPDATE bms_products SET price = $3 WHERE tenant_id = $1 AND sku = $2`, [tenantId, SKU, price]);
const addWindow = (pack: string, price: number) => query(`INSERT INTO bms_branch_price_windows (tenant_id, location_id, product_sku, size, pack_code, price, starts_at)
  VALUES ($1, $2, $3, $4, $5, $6, now() - interval '1 minute')`, [tenantId, locationId, SKU, SIZE, pack, price]);

test("setup: enough stock, a case of 4, a menu option", async () => {
  await query(`UPDATE bms_inventory SET current_stock = 500 WHERE tenant_id = $1 AND product_sku = $2`, [tenantId, SKU]);
  await query(`INSERT INTO bms_product_packs (tenant_id, product_sku, pack_code, unit_name, base_qty, price)
    VALUES ($1, $2, 'CASE', 'แพ็ค', 4, 350)`, [tenantId, SKU]);
  await query(`WITH g AS (INSERT INTO bms_product_modifier_groups (tenant_id, product_sku, size, code, name)
      VALUES ($1, $2, $3, 'OPTIONS', 'FAKE options') RETURNING id)
    INSERT INTO bms_product_modifiers (tenant_id, product_sku, size, group_id, code, name, price_delta)
    SELECT $1, $2, $3, id, 'EXTRA', 'เพิ่มพิเศษ', 10 FROM g`, [tenantId, SKU, SIZE]);
  modifiersEnabled = (await query(`SELECT enabled FROM bms_store_capabilities WHERE tenant_id = $1 AND capability = 'MODIFIER'`, [tenantId])).rows[0]?.enabled ?? false;
  await setModifiers(true);
});

for (const [name, item, change, shown, now] of [
  ["a higher price", {}, () => setPrice(120), 100, 120],
  ["a lower price", {}, () => setPrice(80), 120, 80],
  ["a new option price", { modifierCodes: ["EXTRA"] }, () => query(`UPDATE bms_product_modifiers SET price_delta = 15 WHERE tenant_id = $1 AND product_sku = $2`, [tenantId, SKU]), 90, 95],
  ["a new pack price", { packCode: "CASE" }, () => query(`UPDATE bms_product_packs SET price = 360 WHERE tenant_id = $1 AND product_sku = $2 AND pack_code = 'CASE'`, [tenantId, SKU]), 350, 360],
  ["a branch price window for a pack", { packCode: "CASE" }, () => addWindow("CASE", 300), 360, 300],
  ["a branch price window", {}, () => addWindow("BASE", 70), 80, 70],
] as const) {
  test(`${name} after the summary asks again and writes nothing`, async () => {
    const args = { items: [{ sku: SKU, size: SIZE, qty: 2, ...item }] };
    const first = await quote(args);
    assert.equal(first.lines[0].unitPrice, shown);
    await change();
    const orders = await orderCount(), reserved = await reservedStock();
    const again = ctx({ customerConfirmedQuote: { fingerprint: first.fingerprint } });
    assert.equal(((await createOrderTool.execute(args, again)) as any).data.status, "CONFIRMATION_REQUIRED");
    assert.deepEqual([await orderCount(), await reservedStock()], [orders, reserved]);
    assert.equal(again.pendingOrderQuote!.lines[0].unitPrice, now);
    assert.equal(again.pendingOrderQuote!.lines[0].priceChanged, true);

    const done: any = await createOrderTool.execute(args, ctx({ customerConfirmedQuote: { fingerprint: again.pendingOrderQuote!.fingerprint } }));
    assert.equal(done.data.status, "CREATED", JSON.stringify(done));
    assert.equal((await lastOrder()).amount, now * 2, "the order charges the price in the summary");
  });
}

test("in chat a changed price is shown once more before the order", async (t) => {
  const say = await chat(t);
  const orders = await orderCount();
  assert.match((await say("เอา สินค้าทดสอบยืนยันออร์เดอร์ ไซซ์ M 2 ชิ้น")).reply, /140 บาท/);
  await query(`UPDATE bms_branch_price_windows SET price = 75 WHERE tenant_id = $1 AND product_sku = $2 AND pack_code = 'BASE'`, [tenantId, SKU]);
  const again = await say("ยืนยัน");
  assert.equal(await orderCount(), orders, again.reply);
  assert.match(again.reply, /150 บาท[^\n]*ราคาเปลี่ยน/);
  await say("ยืนยัน");
  assert.equal(await orderCount(), orders + 1);
  assert.equal((await lastOrder()).amount, 150);
});

test("a summary saved before prices were remembered is shown again, then ordered", async (t) => {
  const say = await chat(t);
  const orders = await orderCount();
  await say("เอา สินค้าทดสอบยืนยันออร์เดอร์ ไซซ์ M 2 ชิ้น");
  await query(`UPDATE bms_conversations SET ai_state = jsonb_set(ai_state, '{pendingQuoteFingerprint}', to_jsonb($3::text))
    WHERE tenant_id = $1 AND customer_ref = $2`, [tenantId, CUSTOMER_REF, orderQuoteFingerprint(LINES)]);
  const again = await say("ยืนยัน");
  assert.equal(await orderCount(), orders, again.reply);
  assert.match(again.reply, /150 บาท/);
  assert.doesNotMatch(again.reply, /ราคาเปลี่ยน/, "the old price is unknown, so nothing is claimed about it");
  await say("ยืนยัน");
  assert.equal(await orderCount(), orders + 1);
});

test("a product taken off sale after the summary is refused, not summarised again without a price", async () => {
  const first = await quote({ items: LINES });
  const orders = await orderCount();
  await query(`UPDATE bms_products SET active = FALSE WHERE tenant_id = $1 AND sku = $2`, [tenantId, SKU]);
  try {
    const after = ctx({ customerConfirmedQuote: { fingerprint: first.fingerprint } });
    const result: any = await createOrderTool.execute({ items: LINES }, after);
    assert.notEqual(result.data?.status, "CREATED");
    assert.notEqual(result.data?.status, "CONFIRMATION_REQUIRED");
    assert.equal(after.pendingOrderQuote, undefined);
    assert.equal(await orderCount(), orders);
  } finally { await query(`UPDATE bms_products SET active = TRUE WHERE tenant_id = $1 AND sku = $2`, [tenantId, SKU]); }
});

// ---- The unit the customer counted in ----
for (const verb of ["เอา", "สั่ง"]) {
  test(`without an AI provider "${verb} … 2 แพ็ค" orders two packs`, async (t) => {
    const say = await chat(t);
    const summary = await say(`${verb} สินค้าทดสอบยืนยันออร์เดอร์ ไซซ์ M 2 แพ็ค`);
    assert.match(summary.reply, /× 2 แพ็ค — 600 บาท/, summary.tool);
    await say("ยืนยัน");
    assert.deepEqual(await orderLines(), [{ qty: 8, pack_code: "CASE", pack_qty: 2 }]);
  });

  test(`without an AI provider "${verb} … 2 ถุง" asks for a unit the shop sells`, async (t) => {
    const say = await chat(t);
    const orders = await orderCount();
    const asked = await say(`${verb} สินค้าทดสอบยืนยันออร์เดอร์ ไซซ์ M 2 ถุง`);
    assert.match(asked.reply, /ถุง[\s\S]*แพ็ค/, asked.tool);
    assert.doesNotMatch(asked.reply, /ยืนยันสั่งซื้อ/);
    await say("ยืนยัน");
    assert.equal(await orderCount(), orders);
  });
}

test("a size answered later keeps the unit from the first message", async (t) => {
  const say = await chat(t);
  // The SKU, because the fixture's name contains the order word "ยืนยัน", which is not part of a name.
  await say(`สั่ง ${SKU} 2 แพ็ค`);
  await say("ไซซ์ M");
  const quote = await say("สั่งเลย");
  assert.match(quote.reply, /× 2 แพ็ค — 600 บาท/, `${quote.tool}: ${quote.reply}`);
});

test("the shop's own name for one piece is still one piece", async (t) => {
  await query(`INSERT INTO bms_product_packs (tenant_id, product_sku, pack_code, unit_name, base_qty, is_base)
    VALUES ($1, $2, 'BASE', 'ขวด', 1, TRUE)`, [tenantId, SKU]);
  const say = await chat(t);
  for (const unit of ["ขวด", "ชิ้น"]) assert.match((await say(`เอา สินค้าทดสอบยืนยันออร์เดอร์ ไซซ์ M 2 ${unit}`)).reply, /× 2 — 150 บาท/, unit);
});

// ---- Ordering again keeps the carrier the customer chose ----
test("ordering again keeps the old carrier only while the shop still uses it", async (t) => {
  const enabled = (await query(`SELECT enabled_carriers FROM bms_store_profile WHERE tenant_id = $1`, [tenantId])).rows[0].enabled_carriers;
  const carriers = (list: string[]) => query(`UPDATE bms_store_profile SET enabled_carriers = $2 WHERE tenant_id = $1`, [tenantId, list]);
  try {
    const say = await chat(t);
    for (const [list, kept] of [[["FLASH", "KERRY"], "FLASH"], [["KERRY"], null]] as const) {
      await query(`UPDATE bms_orders SET preferred_carrier = 'FLASH' WHERE tenant_id = $1 AND customer_ref = $2`, [tenantId, CUSTOMER_REF]);
      await carriers([...list]);
      const orders = await orderCount();
      await say("สั่งเหมือนเดิม");
      const done = await say("ยืนยัน");
      assert.equal(await orderCount(), orders + 1, done.reply);
      assert.equal((await lastOrder()).carrier, kept);
    }
  } finally { await carriers(enabled); }
});
