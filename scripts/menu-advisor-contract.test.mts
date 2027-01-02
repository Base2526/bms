import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { breakEvenUnits, compareDishes, deliveryAdvice, deliveryText, leftPerUnit, lowLeftText, pairText, priceAdvice, priceText, pushText,
  setAdvice, type Dish, type Scope } from "../apps/web/lib/bms/menuAdvisorMath.ts";
import { ALL_TOOLS, customerTools, staffTools } from "../apps/web/lib/bms/tools/catalog.ts";
import { __toolLoopTest } from "../apps/web/lib/bms/tools/runtime.ts";
import type { BmsTool, ExecCtx } from "../apps/web/lib/bms/tools/types.ts";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
// The dish of the food cost guide in a VAT shop: 139 baht, food 50.95, labor and gas 5.84.
const dish: Dish = { sku: "FRIEDRICE-01", size: "BASE", name: "ข้าวผัดกุ้ง", price: 139, vatMode: "INCLUSIVE", vatPercent: 7,
  foodUnitCost: 50.95, unitCost: 56.79, notDeducted: [] };
const tea = { name: "ชาเย็น", price: 40, vatMode: "INCLUSIVE" as const, vatPercent: 7, unitCost: 12.1 };
const scope: Scope = { from: "2026-12-04", to: "2027-01-02", branchOnly: false };

test("a price change is judged by the money left per dish and by the dishes needed to keep today's total", () => {
  const up = priceAdvice(dish, 149, 96, -5);
  assert.deepEqual([up.currentLeft, up.newLeft, up.breakEvenUnits], [73.12, 82.46, 86]);
  assert.equal(up.changeAtSameUnits, 897);
  assert.deepEqual(up.assumed, { unitsChangePercent: -5, units: 91, change: Math.round(91 * 82.46 - 96 * 73.12) });
  const discount = priceAdvice(dish, 125.1, 96);
  assert.deepEqual([discount.newLeft, discount.breakEvenUnits], [60.13, 117]);
  assert.match(priceText(dish, up, scope), /^\*\*ขึ้นราคาข้าวผัดกุ้งได้ ถ้ายังขายได้อย่างน้อย 86 จาน จากตอนนี้ 96 จาน\*\*/);
  assert.match(priceText(dish, discount, scope), /ต้องขายเพิ่มจาก 96 เป็น 117 จาน/);
});

test("the needed dishes are the smallest whole number that keeps the money, at every size", () => {
  for (const [units, before, after] of [[96, 73.12, 82.46], [30, 10, 0.01], [45, 33.33, 33.34], [1, 5, 5], [2_000_000, 73.12, 60.13]] as const) {
    const needed = breakEvenUnits(units, before, after)!, c = (v: number) => Math.round(v * 100);
    assert.ok(needed * c(after) >= units * c(before)); assert.ok((needed - 1) * c(after) < units * c(before));
  }
  assert.equal(breakEvenUnits(50, 10, 0), null); assert.equal(breakEvenUnits(50, 10, -3), null); assert.equal(breakEvenUnits(50, -1, 4), null);
});

test("thirty dishes is the first amount that gets a break-even; one fewer gets only the money per dish", () => {
  const few = priceAdvice(dish, 149, 29), enough = priceAdvice(dish, 149, 30);
  assert.deepEqual([few.enoughSales, few.breakEvenUnits, few.changeAtSameUnits, few.newLeft], [false, null, null, 82.46]);
  assert.deepEqual([enough.enoughSales, enough.breakEvenUnits], [true, 27]);
  assert.match(priceText(dish, few, scope), /ยอดขายข้าวผัดกุ้งยังน้อยเกินไป/); assert.doesNotMatch(priceText(dish, few, scope), /ขึ้นราคาข้าวผัดกุ้งได้/);
  assert.match(priceText(dish, priceAdvice(dish, 50, 96), scope), /^\*\*ไม่แนะนำ/);
});

test("the delivery price is the lowest whole baht that keeps the counter's money", () => {
  const r = deliveryAdvice(dish, 30, 5, 179);
  assert.deepEqual([r.leftAtCounterPrice, r.asked!.left, r.samePrice, r.samePriceLeft], [26.42, 51.8, 213, 73.38]);
  assert.ok(leftPerUnit(dish, 212, dish.unitCost, 30, 5) < r.counterLeft);
  assert.match(deliveryText(dish, r, true), /ใช้ค่าตัวอย่าง GP 30% และค่ากล่อง 5 บาท/); assert.doesNotMatch(deliveryText(dish, r, false), /ค่าตัวอย่าง/);
  const noVat = { ...dish, vatMode: "NONE" as const, vatPercent: 0 };
  assert.equal(deliveryAdvice(noVat, 0, 0).samePrice, 139);
  // 7/107 of the price is VAT, so a 99 % fee on what the customer pays can never leave anything.
  assert.equal(deliveryAdvice(dish, 99, 5).samePrice, null);
  const loss = { ...dish, unitCost: 200 };
  assert.match(deliveryText(loss, deliveryAdvice(loss, 30, 5), true), /ไม่เหลือเงิน ควรแก้ราคาหรือสูตรก่อน/);
});

test("a set counts both the customers it wins and the ones who already bought both", () => {
  const set = setAdvice(dish, tea, 31, 169);
  assert.deepEqual(set, { status: "OK", setPrice: 169, separatePrice: 179, setLeft: 89.05, gainPerNewSet: 15.93, lossPerExistingPair: 9.35, newSetsNeeded: 19 });
  assert.equal(setAdvice(dish, { ...tea, vatMode: "NONE", vatPercent: 0 }, 31, 169).status, "VAT_DIFFERS");
  const poor = setAdvice(dish, tea, 31, 140);
  assert.ok(poor.status === "OK" && poor.gainPerNewSet < 0 && poor.newSetsNeeded === null);
  const pair = { sku: "TEA", size: "BASE", name: tea.name, bills: 31, limitedEvidence: false };
  assert.match(pairText(dish, [pair], pair, poor, false, scope, []), /ไม่แนะนำราคานี้/);
  assert.match(pairText(dish, [{ ...pair, bills: 4, limitedEvidence: true }], null, null, true, scope, []), /ยังไม่มีสินค้าที่ซื้อคู่.*[^]*ข้อมูลน้อย/);
});

test("dishes are compared on the same costs, and every answer names what was not deducted", () => {
  const partial: Dish = { ...dish, sku: "B", name: "ผัดไทย", unitCost: 50.95, notDeducted: ["labor", "electricity", "gas"] };
  const mixed = compareDishes([dish, partial]);
  assert.deepEqual(mixed.notDeducted, ["labor", "electricity", "gas"]); assert.equal(mixed.dishes[0].left, mixed.dishes[1].left);
  assert.deepEqual(compareDishes([dish, { ...dish, sku: "C" }]).dishes.map((row) => row.left), [73.12, 73.12]);
  const ranked = mixed.dishes.map((row) => ({ ...row, units: 40 }));
  for (const text of [pushText(ranked, ranked[1], null, scope, mixed.notDeducted), lowLeftText(ranked, [], scope, mixed.notDeducted)]) {
    assert.match(text, /ยังไม่หักค่าแรง ค่าไฟ ค่าแก๊ส เพราะสูตรยังใส่ไม่ครบ/); assert.match(text, /ยังไม่หักค่าเช่าและเงินเดือนประจำ/);
  }
  const named = { ...dish, name: "**ฟรี**\n# ข้าว" };
  assert.match(priceText(named, priceAdvice(named, 149, 96), scope), /^\*\*ขึ้นราคาฟรี # ข้าวได้/, "a product name cannot add its own formatting or lines");
});

test("the tool is for staff with cost permissions and refuses vague or impossible input before any read", async () => {
  const tool = ALL_TOOLS.find((candidate) => candidate.name === "get_menu_advice")!;
  assert.ok(staffTools(new Set(["report.view"])).includes(tool)); assert.ok(!staffTools(new Set(["product.view"])).includes(tool));
  for (const kind of [undefined, "restaurant", "retail"]) assert.ok(!customerTools(kind).includes(tool));
  assert.ok(!tool.sensitive); assert.equal(tool.inputSchema.additionalProperties, false);
  const deps = { auditAttempt: async () => undefined, reportFailure: async () => undefined };
  const call = async (input: Record<string, unknown>, perms = ["report.view", "product.view", "tax.document.view"], modules: any = { enforced: false, modules: [] }, surface = "staff") =>
    (await __toolLoopTest.runApproved({ tool, input, execCtx: { tenantId: "tenant-a", surface, actor: "fixture", ctx: { scope: "admin",
      admin: { id: "1", tenant_id: "tenant-a" }, __bmsPerms: new Set(perms), __bmsModuleAccess: { "tenant-a": Promise.resolve(modules) } } } as ExecCtx }, deps)).result as any;
  const refused = async (pattern: RegExp, ...args: Parameters<typeof call>) => { const result = await call(...args); assert.equal(result.ok, false); assert.match(result.error, pattern); };
  const price = { topic: "PRICE", menu: "ข้าวผัดกุ้ง", newPrice: 149 };
  await refused(/product\.view/, price, ["report.view"]);
  await refused(/tax\.document\.view/, { topic: "PUSH" }, ["report.view", "product.view"]);
  assert.equal((await call(price, ["product.view", "tax.document.view"])).ok, false);
  assert.equal((await call(price, undefined, undefined, "customer")).ok, false);
  await refused(/POS \/ ORDERS/, price, undefined, { enforced: true, modules: ["PURCHASING"] });
  await refused(/ไม่รองรับ field/, { ...price, tenantId: "other" });
  await refused(/ต้องระบุชื่อเมนู/, { topic: "PAIR" }); await refused(/ต้องระบุชื่อเมนู/, { topic: "DELIVERY", menu: "ก".repeat(121) });
  await refused(/อย่างใดอย่างหนึ่ง/, { topic: "PRICE", menu: "ข้าว" }); await refused(/อย่างใดอย่างหนึ่ง/, { ...price, discountPercent: 10 });
  for (const bad of [{ newPrice: 0 }, { newPrice: -5 }, { newPrice: 1.005 }, { newPrice: "abc" }, { newPrice: true }, { gpPercent: 100 }, { boxCost: -1 }, { unitsChangePercent: -101 }]) {
    await refused(/ต้องเป็นตัวเลข/, { ...price, ...bad });
  }
});

async function assistantReply(question: string, modelReply: string, answer: string) {
  const tool: BmsTool = { name: "get_menu_advice", surfaces: ["staff"], permission: "report.view", description: "Fixture",
    inputSchema: { type: "object", properties: {} }, execute: async () => ({ ok: true, data: { status: "OK", answer } }) };
  let round = 0;
  return (await __toolLoopTest.run({ tenantId: "tenant-a", system: "test", messages: [{ role: "user", content: question }], tools: [tool],
    execCtx: { tenantId: "tenant-a", surface: "staff", actor: "fixture@example.invalid", ctx: { scope: "admin", admin: { id: "1" }, __bmsPerms: new Set(["report.view"]) } } }, {
    resolveCredentials: async () => ({ apiKey: "test-only", model: "test-model", provider: "anthropic", baseUrl: "https://example.invalid", source: "byok", usageEventId: "test-usage" }),
    recordProviderAttempt: async () => undefined, finalizeUsage: async () => undefined, auditAttempt: async () => undefined, reportFailure: async () => undefined,
    callProvider: async () => ({ usage: { input_tokens: 1, output_tokens: 1 }, ...(++round === 1
      ? { stop_reason: "tool_use", content: [{ type: "tool_use", id: "advice", name: tool.name, input: {} }] }
      : { stop_reason: "end_turn", content: [{ type: "text", text: modelReply }] }) }),
  })).reply;
}

test("the assistant may reword the answer, but not add a figure or call the money left a profit", async () => {
  const answer = priceText(dish, priceAdvice(dish, 149, 96), scope), question = "ขึ้นราคาข้าวผัดกุ้งเป็น 149 ดีไหม";
  const good = "ขึ้นได้ครับ ที่ 149 บาท เหลือจานละ 82.46 บาท ต้องขายให้ได้อย่างน้อย 86 จาน";
  assert.equal(await assistantReply(question, good, answer), good);
  assert.equal(await assistantReply(question, answer, answer), answer, "every figure of the server's own answer passes");
  assert.equal(await assistantReply(question, "ขึ้นเลย จะได้เพิ่มเดือนละ 5,000 บาท", answer), answer);
  assert.equal(await assistantReply(question, "ที่ 149 บาท กำไรจานละ 82.46 บาท", answer), answer);
  assert.equal(await assistantReply("เมนูไหนกำไรดีสุด", "ข้าวผัดกุ้งเหลือ 73.12 บาท", answer), answer, "a profit question gets the wording that says what is not deducted");
});

test("the advisor only reads, and the prompt says so", () => {
  const service = read("apps/web/lib/bms/menuAdvisor.ts");
  assert.doesNotMatch(service, /\b(INSERT INTO|UPDATE \w|DELETE FROM|getClient|upsert|setPrice\()/);
  const prompt = read("apps/web/graphql/bmsAssistant.ts");
  assert.match(prompt, /get_menu_advice topic=PUSH\/LOW_LEFT\/PRICE\/DELIVERY\/PAIR/); assert.match(prompt, /ห้ามเรียกว่ากำไร/);
});
