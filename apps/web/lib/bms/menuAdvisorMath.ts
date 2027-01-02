import { calculatePricePlan, type PriceScenario } from "./restaurantPricePlanning";

// Arithmetic and Thai wording of the menu advisor. No database and no model: the assistant only relays these figures.
// "left" = price before VAT − platform fee − cost per dish. It is money before rent and salaries, never net profit.

/** Fewer sales than this in the period cannot tell a good dish from a lucky one. Owner decision, 2027-01-02. */
export const MENU_ADVICE_MIN_UNITS = 30;
export const MENU_ADVICE_DAYS = 30;
/** A pair seen in fewer bills is shown as limited evidence, as in salesInsights.ts. */
export const MENU_ADVICE_MIN_PAIR_BILLS = 5;
export const DELIVERY_EXAMPLE = { gpPercent: 30, boxCost: 5 } as const;

export type CostGap = "labor" | "electricity" | "gas";
export type Dish = {
  sku: string; size: string; name: string; price: number; vatMode: PriceScenario["vatMode"]; vatPercent: number;
  foodUnitCost: number; unitCost: number;
  /** Costs the recipe does not record. They are named in every answer, never counted as zero silently. */
  notDeducted: CostGap[];
};
type Money = Pick<Dish, "vatMode" | "vatPercent">;

const baht = (cents: number) => Math.round(cents) / 100;
const cents = (value: number) => Math.round(value * 100);

/** One dish at one price, by the same calculator as the price-planning page. */
export function leftPerUnit(money: Money, price: number, unitCost: number, gpPercent = 0, extraUnitCost = 0): number {
  return calculatePricePlan({ recipeId: "00000000-0000-4000-8000-000000000000", assumptionSource: "menu advisor",
    dailyFixedCost: null, dailyTargetProfit: 0, scenarios: [{ label: "what-if", price, vatMode: money.vatMode,
      vatPercent: money.vatPercent, gpPercent, gpBasis: "CUSTOMER_TOTAL", extraUnitCost,
      expectedDailyUnits: null, targetMarginPercent: null }] }, unitCost)[0].contribution!;
}

/** Fewest units at the new amount per unit that keep the same money. Null when no number of units can. */
export function breakEvenUnits(units: number, before: number, after: number): number | null {
  const a = BigInt(cents(before)), b = BigInt(cents(after));
  if (a <= 0n || b <= 0n) return null;
  return Number((BigInt(units) * a + b - 1n) / b);
}

/**
 * Dishes are only comparable when the same costs were taken off each one. If some recipes lack labor or energy,
 * every dish in the list is compared on food cost alone and the answer says so.
 */
export function compareDishes<T extends Dish>(dishes: T[]): { dishes: (T & { left: number })[]; notDeducted: CostGap[] } {
  const key = (dish: Dish) => [...dish.notDeducted].sort().join();
  const same = new Set(dishes.map(key)).size <= 1;
  return { notDeducted: same ? dishes[0]?.notDeducted ?? [] : ["labor", "electricity", "gas"],
    dishes: dishes.map((dish) => ({ ...dish, left: leftPerUnit(dish, dish.price, same ? dish.unitCost : dish.foodUnitCost) })) };
}

export function priceAdvice(dish: Dish, newPrice: number, units: number, unitsChangePercent: number | null = null) {
  const currentLeft = leftPerUnit(dish, dish.price, dish.unitCost), newLeft = leftPerUnit(dish, newPrice, dish.unitCost);
  const enoughSales = units >= MENU_ADVICE_MIN_UNITS;
  const assumedUnits = unitsChangePercent == null ? null : Math.max(0, Math.round(units * (100 + unitsChangePercent) / 100));
  return { currentPrice: dish.price, newPrice, currentLeft, newLeft, unitsSold: units, enoughSales,
    breakEvenUnits: enoughSales ? breakEvenUnits(units, currentLeft, newLeft) : null,
    changeAtSameUnits: enoughSales ? Math.round(units * (newLeft - currentLeft)) : null,
    assumed: assumedUnits == null || !enoughSales ? null
      : { unitsChangePercent, units: assumedUnits, change: Math.round(assumedUnits * newLeft - units * currentLeft) },
    notDeducted: dish.notDeducted };
}

/** Lowest whole-baht delivery price that leaves as much as the counter does, or null when the fee makes it unreachable. */
export function deliveryAdvice(dish: Dish, gpPercent: number, boxCost: number, askedPrice: number | null = null) {
  const counterLeft = leftPerUnit(dish, dish.price, dish.unitCost);
  const at = (price: number) => leftPerUnit(dish, price, dish.unitCost, gpPercent, boxCost);
  let low = 1, high = 1_000_000;
  const reachable = at(high) >= counterLeft;
  while (reachable && low < high) { const middle = Math.floor((low + high) / 2); if (at(middle) >= counterLeft) high = middle; else low = middle + 1; }
  return { counterPrice: dish.price, counterLeft, gpPercent, boxCost, leftAtCounterPrice: at(dish.price),
    samePrice: reachable ? low : null, samePriceLeft: reachable ? at(low) : null,
    asked: askedPrice == null ? null : { price: askedPrice, left: at(askedPrice) }, notDeducted: dish.notDeducted };
}

export type SetPartner = Money & { name: string; price: number; unitCost: number };
/** A set wins money from customers who bought one item and gives some back to those who already bought both. */
export function setAdvice(dish: Dish, partner: SetPartner, billsWithBoth: number, setPrice: number) {
  const separatePrice = baht(cents(dish.price) + cents(partner.price));
  if (dish.vatMode !== partner.vatMode || dish.vatPercent !== partner.vatPercent) return { status: "VAT_DIFFERS" as const, setPrice, separatePrice };
  const dishLeft = leftPerUnit(dish, dish.price, dish.unitCost), partnerLeft = leftPerUnit(partner, partner.price, partner.unitCost);
  const setLeft = leftPerUnit(dish, setPrice, baht(cents(dish.unitCost) + cents(partner.unitCost)));
  const gain = baht(cents(setLeft) - cents(dishLeft)), lose = baht(cents(dishLeft) + cents(partnerLeft) - cents(setLeft));
  return { status: "OK" as const, setPrice, separatePrice, setLeft, gainPerNewSet: gain, lossPerExistingPair: lose,
    newSetsNeeded: gain <= 0 ? null : lose <= 0 ? 0 : Math.ceil(billsWithBoth * cents(lose) / cents(gain)) };
}

const n = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 });
const signed = (value: number) => `${value > 0 ? "+" : ""}${n(value)}`;
const GAP_TH: Record<CostGap, string> = { labor: "ค่าแรง", electricity: "ค่าไฟ", gas: "ค่าแก๊ส" };
/** A product name is shop text: keep it on one line and out of the answer's own formatting. */
export const plainName = (value: string) => value.replace(/[*`\r\n]+/g, " ").trim().slice(0, 120);
const costNote = (gaps: CostGap[]) => gaps.length
  ? `หักต้นทุนอาหารแล้ว แต่ยังไม่หัก${gaps.map((gap) => GAP_TH[gap]).join(" ")} เพราะสูตรยังใส่ไม่ครบ`
  : "หักต้นทุนอาหาร ค่าแรง ค่าไฟ และค่าแก๊สต่อจานแล้ว";

export type Scope = { from: string; to: string; branchOnly: boolean };
const source = (scope: Scope | null, gaps: CostGap[]) => `ที่มา: ${scope ? `ยอดขาย ${MENU_ADVICE_DAYS} วันล่าสุด (${scope.from} ถึง ${scope.to}) ${scope.branchOnly ? "เฉพาะสาขาที่คุณดูได้" : "ทุกสาขา"} · ` : ""}ต้นทุนจากสูตรปัจจุบัน · ${costNote(gaps)} ยังไม่หักค่าเช่าและเงินเดือนประจำ`;
const lines = (...parts: (string | false | null)[]) => parts.filter(Boolean).join("\n\n");
const list = (items: (string | false | null)[]) => items.filter(Boolean).map((item) => `- ${item}`).join("\n");

/** Dishes the recipe cannot price are named, so the list is never read as complete. */
export const skippedText = (names: string[]) => names.length ? `ยังไม่ได้เทียบ ${names.map(plainName).join(" · ")} เพราะราคาหรือต้นทุนในสูตรยังไม่ครบ` : "";
export type RankedDish = Dish & { left: number; units: number };
export function pushText(push: RankedDish[], top: RankedDish | null, move: { units: number; gain: number } | null, scope: Scope, gaps: CostGap[]) {
  const [first, ...rest] = push, name = plainName(first.name);
  return lines(`**ควรดัน${name}ก่อน เหลือจานละ ${n(first.left)} บาท แต่ขายได้แค่ ${n(first.units)} จาน**`,
    list([top && top.sku !== first.sku && `เมนูขายดีที่สุดคือ${plainName(top.name)} ${n(top.units)} จาน เหลือจานละ ${n(top.left)} บาท`,
      top && move && `ถ้าลูกค้าที่สั่ง${plainName(top.name)} ${n(move.units)} จาน (สมมติ 5%) เปลี่ยนมาสั่ง${name} เงินที่เหลือเพิ่มราว ${n(move.gain)} บาทใน ${MENU_ADVICE_DAYS} วัน`,
      rest.length > 0 && `เมนูถัดไปที่เหลือมากแต่ขายน้อย: ${rest.map((dish) => `${plainName(dish.name)} (เหลือ ${n(dish.left)} บาท ขาย ${n(dish.units)} จาน)`).join(" · ")}`,
      "ลองวางเป็นเมนูแนะนำ 2 สัปดาห์ แล้วเทียบจำนวนจานกับช่วงก่อน"]), source(scope, gaps));
}
export type LowOption = { kind: "PRICE_UP" | "FOOD_DOWN" | "ADD_PARTNER"; change: number; partner?: string; units?: number };
export function lowLeftText(dishes: RankedDish[], options: LowOption[], scope: Scope, gaps: CostGap[]) {
  const first = dishes[0], label = (option: LowOption) => option.kind === "PRICE_UP" ? `ขึ้นราคา 5 บาท: เหลือเพิ่มราว ${n(option.change)} บาท`
    : option.kind === "FOOD_DOWN" ? `ลดต้นทุนอาหารจานละ 2 บาท: เหลือเพิ่มราว ${n(option.change)} บาท`
      : `ขาย${plainName(option.partner!)}เพิ่มกับ 1 ใน 10 จาน: เหลือเพิ่มราว ${n(option.change)} บาท`;
  return lines(`**${plainName(first.name)}ควรแก้ก่อน เพราะขายดี ${n(first.units)} จาน แต่เหลือจานละ ${n(first.left)} บาท**`,
    dishes.length > 1 && `เมนูอื่นที่ขายดีแต่เหลือน้อย: ${dishes.slice(1).map((dish) => `${plainName(dish.name)} (ขาย ${n(dish.units)} จาน เหลือ ${n(dish.left)} บาท)`).join(" · ")}`,
    options.length > 0 && `ทางเลือกใน ${MENU_ADVICE_DAYS} วัน ถ้ายอดขายเท่าเดิม\n${list(options.map(label))}`, source(scope, gaps));
}
export function priceText(dish: Dish, r: ReturnType<typeof priceAdvice>, scope: Scope) {
  const name = plainName(dish.name), up = r.newPrice > r.currentPrice;
  const head = r.newPrice === r.currentPrice ? `${name}ขายราคา ${n(r.newPrice)} บาทอยู่แล้ว`
    : r.newLeft <= 0 ? `ไม่แนะนำ ราคา ${n(r.newPrice)} บาทไม่เหลือเงินจาก${name}เลย`
      : !r.enoughSales ? `ยอดขาย${name}ยังน้อยเกินไปที่จะบอกว่าคุ้มไหม`
        : r.breakEvenUnits == null ? `ราคาตอนนี้ของ${name}ไม่เหลือเงิน ราคาใหม่จะเริ่มเหลือเงิน`
          : up ? `ขึ้นราคา${name}ได้ ถ้ายังขายได้อย่างน้อย ${n(r.breakEvenUnits)} จาน จากตอนนี้ ${n(r.unitsSold)} จาน`
            : `ลดราคา${name}แล้วต้องขายเพิ่มจาก ${n(r.unitsSold)} เป็น ${n(r.breakEvenUnits)} จาน เงินที่เหลือจึงเท่าเดิม`;
  return lines(`**${head}**`, `ที่ ${n(r.newPrice)} บาท เหลือจานละ ${n(r.newLeft)} บาท จากเดิม ${n(r.currentLeft)} บาท ที่ราคา ${n(r.currentPrice)} บาท`,
    list([!r.enoughSales && `ขายได้ ${n(r.unitsSold)} จานใน ${MENU_ADVICE_DAYS} วัน ระบบรอให้ถึง ${MENU_ADVICE_MIN_UNITS} จานก่อนจึงบอกจุดคุ้ม`,
      r.changeAtSameUnits != null && r.changeAtSameUnits !== 0 && `ถ้าขายได้เท่าเดิม เงินที่เหลือเปลี่ยน ${signed(r.changeAtSameUnits)} บาทใน ${MENU_ADVICE_DAYS} วัน`,
      r.assumed && `ถ้ายอดขายเปลี่ยน ${signed(r.assumed.unitsChangePercent!)}% เหลือ ${n(r.assumed.units)} จาน เงินที่เหลือเปลี่ยน ${signed(r.assumed.change)} บาท`,
      r.breakEvenUnits != null && r.newPrice !== r.currentPrice && "ระบบไม่รู้ว่าลูกค้าจะเพิ่มหรือหายไปกี่คน จึงบอกได้แค่จุดคุ้ม",
      r.breakEvenUnits != null && r.newPrice !== r.currentPrice && `ลองขายราคาใหม่ 2 สัปดาห์ ถ้ายอดต่ำกว่าอัตรา ${n(r.breakEvenUnits)} จานต่อ ${MENU_ADVICE_DAYS} วัน ให้กลับราคาเดิม`,
      "AI เปลี่ยนราคาให้ไม่ได้ ให้คนที่มีสิทธิ์ตรวจและยืนยันที่ /admin/stock-models"]), source(scope, r.notDeducted));
}
export function deliveryText(dish: Dish, r: ReturnType<typeof deliveryAdvice>, example: boolean) {
  const name = plainName(dish.name);
  if (r.counterLeft <= 0) return lines(`**${name}ขายหน้าร้าน ${n(r.counterPrice)} บาทแล้วไม่เหลือเงิน ควรแก้ราคาหรือสูตรก่อนคิดราคาเดลิเวอรี**`, source(null, r.notDeducted));
  return lines(r.samePrice == null ? `**GP ${n(r.gpPercent)}% สูงเกินไป ไม่มีราคาที่ทำให้${name}เหลือเท่าขายหน้าร้าน**`
    : `**${name}ต้องตั้งราว ${n(r.samePrice)} บาท จึงเหลือเท่าขายหน้าร้าน**`,
  list([`หน้าร้านขาย ${n(r.counterPrice)} บาท เหลือจานละ ${n(r.counterLeft)} บาท`,
    `ถ้าขายเดลิเวอรีราคาเดิม เหลือจานละ ${n(r.leftAtCounterPrice)} บาท`,
    r.asked && `ถ้าตั้ง ${n(r.asked.price)} บาท เหลือจานละ ${n(r.asked.left)} บาท`,
    example ? `ใช้ค่าตัวอย่าง GP ${n(r.gpPercent)}% และค่ากล่อง ${n(r.boxCost)} บาท บอกค่าจริงตามสัญญาเพื่อคิดใหม่ได้`
      : `คิดที่ GP ${n(r.gpPercent)}% และค่ากล่อง ${n(r.boxCost)} บาท`,
    "คิด GP จากราคาที่ลูกค้าจ่าย ยังไม่รวม VAT ของค่า GP"]), source(null, r.notDeducted));
}
export type PairRow = { sku: string; size: string; name: string; bills: number; limitedEvidence: boolean };
export function pairText(dish: Dish, pairs: PairRow[], partner: PairRow | null, set: ReturnType<typeof setAdvice> | null, example: boolean, scope: Scope, gaps: CostGap[]) {
  const name = plainName(dish.name);
  return lines(partner ? `**จับคู่${name}กับ${plainName(partner.name)} มีลูกค้าซื้อด้วยกันอยู่แล้ว ${n(partner.bills)} บิล**`
    : `**ยังไม่มีสินค้าที่ซื้อคู่กับ${name}บ่อยพอจะแนะนำ**`,
  pairs.length > 0 && `บิลที่ซื้อคู่กัน\n${list(pairs.map((pair) => `${plainName(pair.name)} ${n(pair.bills)} บิล${pair.limitedEvidence ? " (ข้อมูลน้อย ยังไม่ควรใช้ตัดสินใจ)" : ""}`))}`,
  set?.status === "VAT_DIFFERS" && "สองอย่างนี้คิด VAT ต่างกัน ระบบจึงยังคิดราคาชุดให้ไม่ได้",
  set?.status === "OK" && `${example ? "ตัวอย่างชุด" : "ชุด"} ${n(set.setPrice)} บาท จากซื้อแยก ${n(set.separatePrice)} บาท เหลือชุดละ ${n(set.setLeft)} บาท\n${list([
    set.gainPerNewSet > 0 ? `ลูกค้าที่เดิมซื้อแค่${name} ร้านเหลือเพิ่มชุดละ ${n(set.gainPerNewSet)} บาท` : `ไม่แนะนำราคานี้ ขายชุดแล้วเหลือไม่มากกว่าขาย${name}อย่างเดียว`,
    set.lossPerExistingPair > 0 && `ลูกค้าที่ซื้อทั้งสองอย่างอยู่แล้ว ร้านเหลือน้อยลงชุดละ ${n(set.lossPerExistingPair)} บาท`,
    set.newSetsNeeded != null && set.newSetsNeeded > 0 && `ถ้าลูกค้าเดิมทั้ง ${n(partner!.bills)} บิลซื้อชุด ต้องมีคนที่เดิมซื้อแค่${name}เปลี่ยนมาซื้อชุดอย่างน้อย ${n(set.newSetsNeeded)} ชุดจึงคุ้ม`])}`,
  partner != null && "การซื้อคู่กันไม่ได้พิสูจน์ว่าโปรจะทำให้ขายเพิ่ม ถ้าจะทำจริงให้คนตั้งโปรที่ /admin/promotions", source(scope, gaps));
}
