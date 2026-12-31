import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import en from "../apps/web/i18n/en.ts";
import th from "../apps/web/i18n/th.ts";
import { SYSTEM_FAQ } from "../apps/web/lib/bms/assistantKnowledge/faq.ts";
import { SYSTEM_GUIDES } from "../apps/web/lib/bms/assistantKnowledge/guides.ts";
import { calculateRecipeCostEstimate } from "../apps/web/lib/bms/recipeCosting.ts";
import { recipeSaleStep } from "../apps/web/lib/bms/recipeDefinition.ts";
import { calculatePricePlan } from "../apps/web/lib/bms/restaurantPricePlanning.ts";
import { recipeFoodCostExample as example, recipeFoodCostNodes } from "../apps/web/lib/learning/recipeFoodCostFlow.ts";
import { recipeFoodCostLessons } from "../apps/web/lib/learning/recipeFoodCostLessons.ts";

// The guide names screens, buttons and figures. When the product renames one, the guide must follow.
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const code = (path: string) => read(path).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const manual = read("docs/manual/recipe-food-cost.md");
const overview = code("apps/web/app/learn/RecipeFoodCostOverview.tsx");
const lessonText = (lang: "th" | "en") => JSON.stringify(recipeFoodCostLessons, (_, value) =>
  value && typeof value === "object" && typeof value.th === "string" && typeof value.en === "string" ? value[lang] : value);
const pick = (dictionary: unknown, key: string) => {
  const value = key.split(".").reduce<any>((node, part) => node?.[part], dictionary);
  assert.equal(typeof value, "string", `missing label ${key}`);
  return value as string;
};
/** Every text a dictionary can put on a screen, for exact comparison. */
const labels = (dictionary: unknown): Set<string> => {
  const found = new Set<string>();
  const walk = (node: unknown) => { if (typeof node === "string") found.add(node); else if (node && typeof node === "object") Object.values(node).forEach(walk); };
  walk(dictionary);
  return found;
};

test("every screen name quoted by the lessons is on a screen today", () => {
  const thLabels = labels(th), enLabels = labels(en), thText = lessonText("th"), enText = lessonText("en");
  for (const label of ["รูปแบบสต็อก", "เพิ่มความสามารถให้ร้าน", "ร้านจด VAT", "ค่าตั้งภาษีของร้าน", "ความพร้อมก่อนเปิด", "ประเภท VAT", "บาท (THB)", "ข้อมูลร้าน",
    "ต้นทุนจริงและ Menu Engineering", "ตรวจยอดตั้งต้น", "สูตรใหม่", "ต้นทุนประมาณการสูตร", "จำลองราคาและจุดคุ้มทุน", "ไม่มี VAT ขาย", "ราคารวม VAT", "ฐานคำนวณ GP",
    "ยอดลูกค้าจ่ายรวม VAT", "คำนวณตัวอย่าง", "เพิ่มสถานการณ์", "นำราคาไปใช้ขาย", "นำเข้าสูตรจาก Excel", "ร้านของคุณจะเห็น", "ตรวจแล้ว นำเข้าต่อด้วยค่าเหล่านี้", "ยืนยันนำเข้า"]) {
    assert.ok(thLabels.has(label), `not a label in th.ts: ${label}`);
    assert.ok(thText.includes(label), `lessons no longer mention: ${label}`);
  }
  for (const label of ["Stock Models", "Add capabilities to this shop", "Store is VAT registered", "Store tax settings", "Open-for-business check", "VAT category", "Baht (THB)", "Store info",
    "Actual costs and menu engineering", "Review opening value", "New recipe", "Recipe cost estimate", "Price & break-even scenarios", "No output VAT", "VAT included", "GP calculation base",
    "Customer payment including VAT", "Calculate preview", "Add scenario", "Publish selling price", "Import a recipe from Excel", "In your shop", "Confirm import"]) {
    assert.ok(enLabels.has(label), `not a label in en.ts: ${label}`);
    assert.ok(enText.toLowerCase().includes(label.toLowerCase()), `lessons no longer mention: ${label}`);
  }
  assert.doesNotMatch(enText, /Edit recipe|Your shop will see|VAT type/);
  for (const text of [thText, manual]) assert.doesNotMatch(text, /ใช้ ราคารวม VAT แล้ว|\| ราคารวม VAT แล้วใส่/);
  assert.equal(pick(th, "admin_stock.recipe_sale_step_tag").replace("{step}", "2"), "ขายครั้งละ 2");
});

test("the manual tells a new shop what to set first, and is not out of date", () => {
  assert.doesNotMatch(manual, /ยังไม่ได้ deploy|claude\/recipe-yield/);
  assert.doesNotMatch(manual, /certified|รับรองแล้ว/i);
  const start = manual.indexOf("### ร้านเปิดใหม่"), end = manual.indexOf("### ข้อมูลที่ต้องมี");
  assert.ok(start > 0 && end > start, "new-shop section");
  const setup = manual.slice(start, end);
  for (const word of ["บาท (THB)", "ร้านจด VAT", "อัตรา VAT (%)", "ประเภท VAT", "**สูตร**", "ต้นทุนจริงและ Menu Engineering", "สาขาเดียวกับเครื่องขาย"]) assert.ok(setup.includes(word), word);
  for (const word of ["ยอดลูกค้าจ่ายรวม VAT", "ขายครั้งละ 2", "แถว 17", "5 ไม่ใช่ 5%", "ตรวจแล้ว นำเข้าต่อด้วยค่าเหล่านี้", "โต๊ะไม่จ่ายเงิน"]) assert.ok(manual.includes(word), word);
});

test("the labor, gas and electricity entries and the GP base give the figures in the guide", () => {
  const source = "guide";
  const cost = calculateRecipeCostEstimate({ outputQty: 1,
    ingredients: example.ingredients.map((item) => ({ sku: item.name.en, size: "STD", qty: item.qty, unitCost: String(item.unitCost) })),
    assumptions: { labor: { quantity: 5, rate: 60, source }, gas: { quantity: 0.028, rate: 30, source }, electricity: { quantity: 0, rate: 0, source }, qFactor: { percent: example.qFactorPercent, source } } } as Parameters<typeof calculateRecipeCostEstimate>[0]);
  assert.equal(cost.status, "COMPLETE");
  assert.deepEqual([cost.ingredientBatchCost?.toFixed(2), cost.qFactor?.batchCost?.toFixed(2), cost.foodUnitCost?.toFixed(2)], [example.ingredientTotal, example.qFactor, example.foodCost]);
  const delivery = example.scenarios[2];
  const contribution = (gpBasis: "CUSTOMER_TOTAL" | "NET_REVENUE") => calculatePricePlan({ recipeId: "00000000-0000-4000-8000-000000000001", assumptionSource: source, dailyFixedCost: null, dailyTargetProfit: 0,
    scenarios: [{ label: "d", price: delivery.price, vatMode: "INCLUSIVE", vatPercent: 7, gpPercent: delivery.gpPercent, gpBasis, extraUnitCost: delivery.box, expectedDailyUnits: null, targetMarginPercent: null, targetFoodCostPercent: 35 }] },
  cost.totalUnitCost, cost.foodUnitCost)[0].contribution?.toFixed(2);
  assert.equal(contribution("CUSTOMER_TOTAL"), delivery.contribution);
  // The screen's default base. The manual quotes it so a reader can recognise the mistake.
  assert.equal(contribution("NET_REVENUE"), "55.31");
  assert.ok(manual.includes("55.31"));
  for (const figure of ["48.52", "2.43", "50.95", "129.91", "39.22", "155.77", "36.65", "145.58", "167.29", "30.46", "53.70", "73.12", "51.80"]) assert.ok(manual.includes(figure), figure);
  for (const lang of ["th", "en"] as const) for (const figure of ["155.77", "145.58", "129.91", "36.65", "53.70"]) assert.ok(lessonText(lang).includes(figure), `${lang} ${figure}`);
  assert.deepEqual(recipeSaleStep({ outputQty: 2, items: [{ sku: "EGG", size: "STD", qty: 3 }] }).step, 2);
});

test("the recorded audio still says what the page shows", () => {
  const manifest = JSON.parse(read("apps/web/app/learn/recipeFoodCostThaiAudio.json"));
  assert.equal(recipeFoodCostNodes.length, 12);
  recipeFoodCostNodes.forEach((node, index) => assert.equal(node.narration.th, manifest[String(index)].text, `step ${index + 1}`));
});

test("the assistant sends recipe questions to pages that exist and quotes no shop figures", () => {
  const ids = ["inventory.recipe-food-cost", "inventory.stock-models", "inventory.stock-sale-blockers", "inventory.count", "reports.actual-food-cost", "pos.void-return"];
  for (const id of ids) {
    const guide = SYSTEM_GUIDES.find((entry) => entry.id === id);
    assert.ok(guide, id);
    assert.ok(existsSync(new URL(`../apps/web/app/(admin)${guide.route}/page.tsx`, import.meta.url)), guide.route);
  }
  const guide = SYSTEM_GUIDES.find((entry) => entry.id === "reports.actual-food-cost")!;
  const reports = code("apps/web/app/(admin)/admin/reports/page.tsx");
  assert.match(reports, /<RestaurantActualCosts\s*\/>/);
  assert.ok(guide.steps.th.join(" ").includes(pick(th, "restaurant_actual.open")));
  assert.ok(guide.steps.th.join(" ").includes(pick(th, "restaurant_actual.confirm")));
  // The worked example belongs to the guide. In an answer it would read as the shop's own number.
  const recipeGuide = SYSTEM_GUIDES.find((entry) => entry.id === "inventory.recipe-food-cost");
  const recipeFaq = SYSTEM_FAQ.filter((faq) => ids.includes(faq.guideId));
  const answers = JSON.stringify([recipeGuide, guide, recipeFaq]);
  for (const figure of ["48.52", "50.95", "39.22", "155.77", "36.65", "145.58"]) assert.ok(!answers.includes(figure), figure);
  assert.doesNotMatch(answers, /\d+(\.\d+)?\s*(บาท(?!ต่อ)|baht\b)|฿\s*\d/);
  const limits = SYSTEM_FAQ.find((faq) => faq.id === "faq.recipe-import-limits")!;
  const workbook = code("apps/web/lib/bms/recipeWorkbook.ts");
  const first = Number(/FIRST_ROW\s*=\s*(\d+)/.exec(workbook)?.[1]), last = Number(/LAST_ROW\s*=\s*(\d+)/.exec(workbook)?.[1]);
  for (const lang of ["th", "en"] as const) for (const value of [last - first + 1, last, last + 1]) assert.ok(limits.answer[lang].includes(String(value)), `${lang} ${value}`);
});

test("the public page repeats the settings its own figures need", () => {
  for (const text of ["ร้านจด VAT", "Store tax settings", "ยอดลูกค้าจ่ายรวม VAT", "Customer payment including VAT", "ไฟฟ้าเป็น 0", "electricity as 0"]) assert.ok(overview.includes(text), text);
});
