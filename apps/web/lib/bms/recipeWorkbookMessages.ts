import type { RecipeWorkbookIssueCode, RecipeWorkbookIssue } from "./recipeWorkbook";

type Text = [problem: string, fix: string];
const UNIT_TH: Record<string, string> = { GRAM: "กรัม", MILLILITER: "มิลลิลิตร", PIECE: "ชิ้น/ฟอง" };
const UNIT_EN: Record<string, string> = { GRAM: "gram", MILLILITER: "millilitre", PIECE: "piece" };
const VAT_TH: Record<string, string> = { INCLUSIVE: "ราคารวม VAT", EXCLUSIVE: "บวก VAT เพิ่ม", NONE: "ไม่คิด VAT" };
const VAT_EN: Record<string, string> = { INCLUSIVE: "price includes VAT", EXCLUSIVE: "VAT added on top", NONE: "no VAT" };

/** What is wrong, then how to put it right. {name} comes from the issue's params. */
const MESSAGES: Record<RecipeWorkbookIssueCode, { th: Text; en: Text }> = {
  FILE_UNREADABLE: { th: ["เปิดไฟล์นี้ไม่ได้", "เลือกไฟล์ .xlsx ที่ไม่ได้ใส่รหัสผ่าน หรือดาวน์โหลดไฟล์ใหม่"], en: ["This file cannot be opened", "Choose an .xlsx file without a password, or download a new copy"] },
  FILE_TOO_LARGE: { th: ["ไฟล์ใหญ่เกิน 5 MB", "ลบรูปหรือชีตที่เพิ่มเข้าไป หรือดาวน์โหลดไฟล์ใหม่"], en: ["The file is larger than 5 MB", "Remove added pictures or sheets, or download a new copy"] },
  NOT_BMS_FILE: { th: ["ไม่พบชีต “4 เมนูของคุณ”", "เลือกไฟล์แบบฝึกที่ดาวน์โหลดจาก BMS และอย่าเปลี่ยนชื่อชีต"], en: ["The sheet “4 เมนูของคุณ” is missing", "Choose the exercise file downloaded from BMS and keep its sheet names"] },
  VERSION_UNSUPPORTED: { th: ["ไฟล์นี้เป็นคนละรุ่นกับที่ BMS อ่านได้ ({version})", "ดาวน์โหลดไฟล์ใหม่ แล้วคัดลอกข้อมูลช่องเหลืองไปใส่"], en: ["This file is not the version BMS reads ({version})", "Download a new copy and move your yellow cells across"] },
  HEADER_CHANGED: { th: ["หัวตารางถูกแก้หรือย้าย ต้องเป็น “{expected}”", "แก้กลับ หรือดาวน์โหลดไฟล์ใหม่"], en: ["A heading was changed or moved. It must be “{expected}”", "Put it back or download a new copy"] },
  NO_INGREDIENTS: { th: ["ยังไม่มีวัตถุดิบ", "กรอกวัตถุดิบอย่างน้อย 1 แถว"], en: ["There are no ingredients", "Fill in at least one row"] },
  ROW_OUTSIDE_TABLE: { th: ["แถวนี้อยู่นอกตารางวัตถุดิบ จึงไม่ถูกนำไปคิดต้นทุน", "ใช้แถวว่างในตารางไม่เกินแถว {last} (สูงสุด {max} รายการ) ถ้ามีมากกว่านั้นให้เพิ่มที่หน้ารูปแบบสต็อกหลังนำเข้า"], en: ["This row is outside the ingredient table, so its cost would be left out", "Use an empty row up to row {last} (at most {max} ingredients). Add any others in Stock models after the import"] },
  REQUIRED: { th: ["ยังไม่ได้กรอก {label}", "กรอกช่องนี้ หรือถ้าไม่ใช้แถวนี้ให้ลบทั้งแถว"], en: ["{label} is empty", "Fill it in, or clear the whole row if you do not use it"] },
  NOT_A_NUMBER: { th: ["{label} ต้องเป็นตัวเลขอย่างเดียว", "ลบหน่วยหรือตัวอักษรออก และพิมพ์เป็นเลขอารบิก เช่น 100"], en: ["{label} must be a number only", "Remove units and letters, and use digits such as 100"] },
  NUMBER_AS_TEXT: { th: ["{label} เป็นตัวเลขที่ Excel เก็บเป็นข้อความ", "ลบช่องนี้แล้วพิมพ์ตัวเลขใหม่ โดยไม่ใส่ลูกน้ำหรือ ' นำหน้า"], en: ["Excel stored {label} as text", "Clear the cell and type the number again without a comma or leading '"] },
  FORMULA_IN_INPUT: { th: ["{label} มีสูตร Excel อยู่", "พิมพ์ตัวเลขหรือข้อความแทนสูตร"], en: ["{label} holds an Excel formula", "Type the value instead"] },
  EXCEL_ERROR: { th: ["{label} เป็น error ของ Excel", "ลบช่องนี้แล้วกรอกใหม่"], en: ["{label} is an Excel error", "Clear the cell and fill it in again"] },
  TEXT_TOO_LONG: { th: ["{label} ยาวเกิน {max} ตัวอักษร", "ย่อข้อความให้สั้นลง"], en: ["{label} is longer than {max} characters", "Shorten it"] },
  SKU_UNSAFE_NUMBER: { th: ["SKU เป็นตัวเลขที่ Excel อาจปัดหรือตัดหลักทิ้ง", "ตั้งช่องเป็นข้อความ แล้วพิมพ์รหัสใหม่"], en: ["Excel may have rounded this numeric SKU", "Format the cell as text and type the code again"] },
  SKU_DUPLICATE: { th: ["SKU ซ้ำกับช่อง {other}", "ใช้รหัสที่ไม่ซ้ำ หรือรวมสองแถวเป็นแถวเดียว"], en: ["The SKU repeats cell {other}", "Use a different code, or merge the two rows"] },
  SKU_IS_MENU: { th: ["วัตถุดิบใช้ SKU เดียวกับเมนู (ช่อง {other})", "ใช้รหัสของวัตถุดิบ"], en: ["The ingredient has the menu's own SKU (cell {other})", "Use the ingredient's code"] },
  UNIT_UNKNOWN: { th: ["ไม่รู้จักหน่วยนี้", "เลือก {allowed}"], en: ["Unknown unit", "Choose {allowed}"] },
  VAT_MODE_UNKNOWN: { th: ["ไม่รู้จักค่านี้", "เลือก {allowed}"], en: ["Unknown value", "Choose {allowed}"] },
  NOT_POSITIVE: { th: ["{label} ต้องมากกว่า 0", "ใส่ตัวเลขมากกว่า 0"], en: ["{label} must be more than 0", "Enter a number above 0"] },
  NEGATIVE: { th: ["{label} ติดลบไม่ได้", "ใส่ 0 ขึ้นไป"], en: ["{label} cannot be negative", "Enter 0 or more"] },
  NOT_WHOLE: { th: ["{label} ต้องเป็นจำนวนเต็ม", "ใส่ตัวเลขที่ไม่มีทศนิยม"], en: ["{label} must be a whole number", "Enter it without decimals"] },
  QTY_NEEDS_WHOLE: { th: ["จำนวนต้องเป็นจำนวนเต็ม เมื่อไม่ได้ใส่ Yield", "ใช้หน่วยที่เล็กลง เช่น กรัม หรือใส่ Yield"], en: ["The quantity must be whole when there is no yield", "Use a smaller unit such as grams, or enter a yield"] },
  YIELD_RANGE: { th: ["Yield ต้องมากกว่า 0 และไม่เกิน 100", "ใส่เปอร์เซ็นต์ที่เหลือใช้ได้ เช่น 60 ถ้าไม่ตัดแต่งให้เว้นว่าง"], en: ["Yield must be above 0 and at most 100", "Enter the usable percent, such as 60. Leave it empty when nothing is trimmed"] },
  PERCENT_RANGE: { th: ["{label} อยู่นอกช่วง 0 ถึง 100 หรือเป็น 0 ในช่องที่ต้องมากกว่า 0", "ใส่ 35 ถ้าหมายถึง 35%"], en: ["{label} is outside 0 to 100, or is 0 where it must be more", "Enter 35 for 35%"] },
  TOO_MANY_DECIMALS: { th: ["{label} มีทศนิยมเกิน {places} ตำแหน่ง", "ปัดให้เหลือ {places} ตำแหน่ง"], en: ["{label} has more than {places} decimals", "Round it to {places} decimals"] },
  TOO_LARGE: { th: ["{label} มากเกินที่ระบบเก็บได้ (สูงสุด {max})", "ตรวจว่าพิมพ์เลขเกินหรือไม่"], en: ["{label} is more than the system can hold ({max})", "Check for extra digits"] },
  RESULT_OVERWRITTEN: { th: ["ช่องผลลัพธ์ถูกพิมพ์ทับ BMS คิดได้ {expected}", "กด Undo ให้กลับเป็นสูตร หรือดาวน์โหลดไฟล์ใหม่ แล้วแก้เฉพาะช่องเหลือง"], en: ["A result cell was typed over. BMS calculates {expected}", "Undo to restore the formula, or download a new copy and edit only yellow cells"] },
  RESULT_STALE: { th: ["ผลในไฟล์ไม่ตรง BMS คิดได้ {expected}", "เปิดไฟล์ด้วย Excel ให้คำนวณใหม่แล้วบันทึก ถ้ายังไม่ตรง แปลว่าสูตรถูกแก้ ให้ดาวน์โหลดไฟล์ใหม่"], en: ["The file's result differs. BMS calculates {expected}", "Open it in Excel so it recalculates, then save. If it still differs, the formula was changed: download a new copy"] },
  RECIPE_DISABLED: { th: ["ร้านยังไม่ได้เปิดความสามารถ “สูตร”", "เปิดที่หน้ารูปแบบสต็อก แล้วอัปโหลดอีกครั้ง"], en: ["The Recipe capability is off for this shop", "Turn it on in Stock models, then upload again"] },
  QUOTA: { th: ["{detail}", "ใช้วัตถุดิบที่มีอยู่แล้ว หรือปรับแพ็กเกจ"], en: ["The import would exceed the product limit of your plan", "Use existing ingredients or change the plan"] },
  INGREDIENT_POLICY: { th: ["สินค้านี้ในร้านไม่ได้เก็บสต็อกโดยตรง ({policy}) จึงใช้เป็นวัตถุดิบไม่ได้", "ใช้ SKU อื่น หรือใส่สูตรนี้เองที่หน้ารูปแบบสต็อก"], en: ["This product does not hold its own stock ({policy}), so it cannot be an ingredient", "Use another SKU, or enter this recipe in Stock models"] },
  MENU_POLICY: { th: ["SKU นี้มีอยู่แล้วและไม่ใช่เมนูแบบสูตร ({policy})", "ใช้ SKU ใหม่ หรือเปลี่ยนรูปแบบสต็อกของสินค้านี้ก่อน"], en: ["This SKU exists and is not a recipe menu ({policy})", "Use a new SKU, or change that product's stock model first"] },
  BASE_UNIT_MISMATCH: { th: ["หน่วยไม่ตรงกับของร้าน ร้านใช้ {shop}", "เปลี่ยนหน่วย จำนวน และราคาในแถวนี้ให้เป็นหน่วยของร้าน"], en: ["The unit differs from the shop's, which is {shop}", "Change the unit, quantity and price in this row to match"] },
  SIZE_UNCLEAR: { th: ["สินค้านี้มีหลายไซซ์หรือไม่มีไซซ์ ({sizes}) ไฟล์ระบุไซซ์ไม่ได้", "ใช้ SKU ที่มีไซซ์เดียว หรือใส่สูตรนี้เองที่หน้ารูปแบบสต็อก"], en: ["This product has several sizes or none ({sizes}) and the file cannot name one", "Use a SKU with one size, or enter this recipe in Stock models"] },
  MENU_HAS_SUBRECIPES: { th: ["เมนูนี้ใช้สูตรย่อย ไฟล์นี้เก็บสูตรย่อยไม่ได้", "แก้สูตรที่หน้ารูปแบบสต็อก"], en: ["This menu uses subrecipes, which the file cannot hold", "Edit the recipe in Stock models"] },
  YIELD_LOOKS_LIKE_FRACTION: { th: ["อ่านได้เป็น {read}% ซึ่งต่ำผิดปกติ", "ถ้าหมายถึง {meant}% ให้พิมพ์ {meant}"], en: ["This reads as {read}%, which is unusually low", "Type {meant} if you mean {meant}%"] },
  SALE_STEP: { th: ["สูตรได้ {output} จาน แต่แบ่งต่อจานไม่ลงตัว ({items}) เมนูนี้จะขายได้ครั้งละ {step} จานเท่านั้น", "ใช้หน่วยที่เล็กลง เช่น กรัมแทนฟอง หรือปรับจำนวนให้หารด้วยจำนวนจานลงตัว"],
    en: ["The batch makes {output} plates but does not divide evenly ({items}), so this menu can only be sold {step} at a time", "Use a smaller unit, such as grams instead of pieces, or an amount that divides by the number of plates"] },
  COST_ZERO: { th: ["ต้นทุนเป็น 0 บาท", "ตรวจว่าได้มาฟรีจริง"], en: ["The cost is 0", "Check that it really was free"] },
  COST_ROUNDED: { th: ["ต้นทุนจริง {exact} บาท BMS เก็บเป็น {stored} คลาด {percent}%", "ยอมรับได้ถ้าใช้น้อย ดูผลที่แถวสุดท้ายของผลลัพธ์ในไฟล์"], en: ["The true cost is {exact}. BMS stores {stored}, {percent}% off", "Fine for small amounts. The last result row in the file shows the effect"] },
  NAME_DIFFERS: { th: ["SKU นี้ในร้านชื่อ “{shop}”", "ถ้าเป็นคนละอย่าง ให้เปลี่ยน SKU ถ้าเป็นอย่างเดียวกัน ระบบจะใช้ชื่อของร้าน"], en: ["This SKU is called “{shop}” in the shop", "Change the SKU if it is a different item. Otherwise the shop's name stays"] },
  PRICE_DIFFERS: { th: ["ร้านตั้งราคาขายไว้ {shop} บาท", "ระบบไม่เปลี่ยนราคาขาย ถ้าต้องการเปลี่ยนให้แก้ที่หน้าสินค้า"], en: ["The shop sells it at {shop}", "The import never changes a selling price. Change it on the product page"] },
  SHOP_COST_MISSING: { th: ["ร้านยังไม่ได้ใส่ต้นทุนของวัตถุดิบนี้", "ติ๊กใช้ต้นทุนจากไฟล์ มิฉะนั้น Food cost จะยังไม่ทราบ"], en: ["The shop has no cost for this ingredient", "Tick “use the file's cost”, or food cost stays unknown"] },
  VAT_DIFFERS: { th: ["ร้านตั้ง VAT ไว้เป็น {mode} {percent}%", "หน้าสูตรจะใช้ค่าของร้าน ดูตัวเลขในช่อง “ร้านของคุณจะเห็น”"], en: ["The shop's VAT setting is {mode}, {percent}%", "The recipe screen uses the shop's setting. See “In your shop”"] },
  VAT_UNSET: { th: ["ร้านยังไม่ได้ตั้งค่า VAT ของร้านหรือของเมนูนี้", "ตั้งค่า VAT ก่อนเปิดขาย มิฉะนั้นหน้าสูตรจะยังไม่แสดง Food cost %"], en: ["VAT is not set for the shop or this menu", "Set it before selling, or the recipe screen cannot show food cost %"] },
};

export function recipeWorkbookIssueText(issue: Pick<RecipeWorkbookIssue, "code" | "params"> & { cell?: string | null }, lang: string): { problem: string; fix: string } {
  const th = lang !== "en", text = MESSAGES[issue.code]?.[th ? "th" : "en"];
  if (!text) return { problem: issue.code, fix: "" };
  const params: Record<string, string> = { ...issue.params };
  // B19–B26 describe the menu itself: there is no row to clear, the value is needed.
  if (issue.code === "REQUIRED" && /^B(?:19|2[0-6])$/.test(issue.cell ?? "")) {
    return { problem: text[0].replace("{label}", params.label ?? ""), fix: th ? "กรอกช่องนี้ เมนูต้องมีข้อมูลนี้จึงจะนำเข้าได้" : "Fill it in: the menu cannot be imported without it" };
  }
  // Yield may be left empty, so a refused one holds a space nobody can see (Excel cannot calculate with it either).
  if (issue.code === "REQUIRED" && /^E\d+$/.test(issue.cell ?? "")) {
    return { problem: th ? "ช่อง Yield % มีแต่ช่องว่างที่มองไม่เห็น" : "The Yield % cell holds only an invisible space",
      fix: th ? "กดปุ่ม Delete ที่ช่องนี้ให้ว่างจริง (เท่ากับ 100%) หรือพิมพ์เปอร์เซ็นต์" : "Press Delete on the cell to empty it (that means 100%), or type a percentage" };
  }
  if (issue.code === "BASE_UNIT_MISMATCH") params.shop = (th ? UNIT_TH : UNIT_EN)[params.shop] ?? params.shop;
  if (issue.code === "VAT_DIFFERS") params.mode = (th ? VAT_TH : VAT_EN)[params.mode] ?? params.mode;
  const fill = (value: string) => value.replace(/\{(\w+)\}/g, (_, key) => params[key] ?? "");
  return { problem: fill(text[0]), fix: fill(text[1]) };
}
