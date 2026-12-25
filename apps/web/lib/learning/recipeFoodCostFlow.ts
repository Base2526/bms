type Copy = { th: string; en: string };

export type RecipeFoodCostNode = {
  id: string;
  icon: string;
  title: Copy;
  detail: Copy;
  narration: Copy;
  lesson: string;
  tone?: "green" | "orange" | "purple" | "red";
  ai?: "customer" | "owner";
};

// One shrimp fried rice from weighing to pricing. Figures match the full example lesson.
export const recipeFoodCostLanes: { label: Copy; nodes: RecipeFoodCostNode[] }[] = [
  { label: { th: "ทำสูตรให้ตรงกับครัว", en: "Match the recipe to the kitchen" }, nodes: [
    {
      id: "cost", icon: "฿", lesson: "recipe-food-cost-prepare",
      title: { th: "ต้นทุนวัตถุดิบ", en: "Ingredient cost" },
      detail: { th: "กุ้งกรัมละ 0.28 บาท", en: "Shrimp ฿0.28 per gram" },
      narration: { th: "ใส่ต้นทุนต่อหน่วยฐานของวัตถุดิบทุกตัว กุ้งกิโลละ 280 บาท เท่ากับกรัมละ 0.28 บาท ถ้าเว้นว่าง ระบบจะบอกว่ายังไม่ทราบ ไม่ได้คิดเป็นศูนย์", en: "Enter the base-unit cost of every ingredient. Shrimp at 280 baht per kilogram is 0.28 baht per gram. A blank cost is reported as unknown, never as zero." },
    },
    {
      id: "weigh", icon: "⚖", lesson: "recipe-yield",
      title: { th: "ชั่งหา Yield", en: "Weigh for yield" },
      detail: { th: "600 ÷ 1,000 = 60%", en: "600 ÷ 1,000 = 60%" },
      narration: { th: "ชั่งกุ้งทั้งตัว 1,000 กรัม แกะแล้วเหลือเนื้อ 600 กรัม Yield คือ 60 เปอร์เซ็นต์ ชั่งอย่างน้อยสามครั้งแล้วใช้ค่าเฉลี่ยของร้านเอง", en: "Weigh 1,000 grams of whole shrimp. If 600 grams is left after peeling, yield is 60 percent. Weigh at least three times and use your own average." },
    },
    {
      id: "yield", icon: "✂", lesson: "recipe-yield", tone: "green",
      title: { th: "ใส่ Yield ในสูตร", en: "Enter yield" },
      detail: { th: "ใช้ 80 ก. → ตัดสต็อก 134 ก.", en: "Use 80 g → deduct 134 g" },
      narration: { th: "ใส่ Yield 60 แล้วใส่ใช้ได้จริง 80 กรัม ระบบเติมจำนวนตัดสต็อกให้เป็น 134 กรัม ตัวเลขนี้รวมเปลือกและหัวแล้ว จึงไม่ต้องเอา Yield ไปหารต้นทุนอีก", en: "Enter yield 60 and usable amount 80 grams. The stock quantity becomes 134 grams. It already includes shell and head, so do not divide the cost by yield again." },
    },
    {
      id: "q-factor", icon: "✚", lesson: "recipe-q-factor", tone: "orange",
      title: { th: "เผื่อ Q-Factor", en: "Add Q-Factor" },
      detail: { th: "น้ำมัน เกลือ ของโรย 5%", en: "Oil, salt, garnish 5%" },
      narration: { th: "เผื่อของที่ใช้จริงแต่ไม่ได้ชั่ง เช่น น้ำมัน เกลือ ผักชี เป็นเปอร์เซ็นต์ของต้นทุนวัตถุดิบ พร้อมใส่ที่มา ของที่อยู่ในสูตรแล้วห้ามนับซ้ำ และค่านี้ไม่ตัดสต็อก", en: "Allow for items you use but do not weigh, such as oil, salt and coriander, as a percentage of ingredient cost, with a source. Do not repeat items already in the recipe. This value never deducts stock." },
    },
  ] },
  { label: { th: "อ่านต้นทุน", en: "Read the cost" }, nodes: [
    {
      id: "basis", icon: "≡", lesson: "recipe-food-cost-read",
      title: { th: "เลือกฐานต้นทุน", en: "Choose a cost basis" },
      detail: { th: "ราคากลาง หรือซื้อจริงของสาขา", en: "Catalog or branch purchases" },
      narration: { th: "กางแถวสูตร กดต้นทุนประมาณการสูตร แล้วเลือกต้นทุนราคากลางที่กรอกในสินค้า หรือต้นทุนเฉลี่ยซื้อจริงของสาขา", en: "Expand the recipe row, open Recipe cost estimate, then choose the catalog cost on the product or the branch's actual weighted average." },
    },
    {
      id: "unit", icon: "Σ", lesson: "recipe-food-cost-example", tone: "green",
      title: { th: "ต้นทุนอาหารต่อจาน", en: "Food cost per plate" },
      detail: { th: "48.52 + 2.43 = 50.95", en: "48.52 + 2.43 = 50.95" },
      narration: { th: "วัตถุดิบทั้งจาน 48.52 บาท บวก Q-Factor 2.43 บาท เป็นต้นทุนอาหาร 50.95 บาทต่อจาน ยังไม่รวมค่าแรง แก๊ส ค่ากล่อง และ GP", en: "Ingredients cost 48.52 baht. Adding 2.43 baht of Q-Factor gives a food cost of 50.95 baht per plate, before labor, gas, packaging and GP." },
    },
    {
      id: "net", icon: "▤", lesson: "recipe-food-cost-read",
      title: { th: "รายรับก่อน VAT", en: "Revenue before VAT" },
      detail: { th: "139 รวม VAT → 129.91", en: "139 incl. VAT → 129.91" },
      narration: { th: "ราคา 139 บาทรวม VAT 7 เปอร์เซ็นต์ เป็นรายรับของร้าน 129.91 บาท ระบบถอด VAT ให้จากการตั้งค่าร้านและประเภท VAT ของสินค้า", en: "A price of 139 baht including 7 percent VAT is 129.91 baht of shop revenue. The system removes VAT using the shop setting and the product's VAT type." },
    },
    {
      id: "percent", icon: "%", lesson: "recipe-food-cost-read", tone: "purple",
      title: { th: "Food cost %", en: "Food cost %" },
      detail: { th: "50.95 ÷ 129.91 = 39.22%", en: "50.95 ÷ 129.91 = 39.22%" },
      narration: { th: "หาร 50.95 ด้วย 129.91 ได้ Food cost 39.22 เปอร์เซ็นต์ ถ้าลืมถอด VAT จะเข้าใจผิดว่าเหลือ 36.65 เปอร์เซ็นต์", en: "Divide 50.95 by 129.91 for a food cost of 39.22 percent. Forgetting VAT would wrongly suggest 36.65 percent." },
    },
  ] },
  { label: { th: "ตัดสินใจเรื่องราคา", en: "Decide on a price" }, nodes: [
    {
      id: "target", icon: "◎", lesson: "recipe-target-price", tone: "purple",
      title: { th: "ตั้งเป้าและจำลอง", en: "Set a target" },
      detail: { th: "เป้า 35% → 155.77 บาท", en: "35% target → ฿155.77" },
      narration: { th: "เปิดจำลองราคาและจุดคุ้มทุน ใส่เป้า 35 เปอร์เซ็นต์ ระบบบอกราคาขั้นต่ำรวม VAT 155.77 บาท การคำนวณนี้ยังไม่เปลี่ยนราคาขาย", en: "Open Price and break-even scenarios and enter a 35 percent target. The minimum price including VAT is 155.77 baht. Calculating does not change the selling price." },
    },
    {
      id: "delivery", icon: "⇄", lesson: "recipe-target-price", tone: "orange",
      title: { th: "เทียบเดลิเวอรี", en: "Compare delivery" },
      detail: { th: "179 บาท GP 30% → 30.46%", en: "฿179, 30% GP → 30.46%" },
      narration: { th: "เพิ่มสถานการณ์เดลิเวอรี ราคา 179 บาท GP 30 เปอร์เซ็นต์ Food cost เหลือ 30.46 เปอร์เซ็นต์ แต่ค่านี้ยังไม่หัก GP", en: "Add a delivery scenario at 179 baht with 30 percent GP. Food cost falls to 30.46 percent, but this figure is before GP." },
    },
    {
      id: "contribution", icon: "=", lesson: "recipe-food-cost-example", tone: "red", ai: "owner",
      title: { th: "ดูเงินที่เหลือจริง", en: "See what is left" },
      detail: { th: "หน้าร้าน 73.12 · ส่ง 51.80", en: "Dine-in 73.12 · delivery 51.80" },
      narration: { th: "ดูกำไรส่วนเกินต่อจานคู่กันเสมอ หน้าร้านเหลือ 73.12 บาท เดลิเวอรีเหลือ 51.80 บาท ทั้งที่ Food cost เปอร์เซ็นต์ของเดลิเวอรีต่ำกว่า หลังขายจริง เจ้าของร้านที่มีสิทธิ์ถาม AI เรื่องกำไรขั้นต้นจากบิลได้", en: "Always read contribution alongside it. Dine-in leaves 73.12 baht per plate and delivery leaves 51.80, even though delivery has the lower food cost percentage. After real sales, authorized owners can ask AI about gross profit from bills." },
    },
    {
      id: "publish", icon: "✓", lesson: "recipe-target-price", tone: "green", ai: "customer",
      title: { th: "ยืนยันใช้ราคา", en: "Publish the price" },
      detail: { th: "ตรวจสาขา แล้วคนยืนยัน", en: "Check branch, then confirm" },
      narration: { th: "ราคาจะเปลี่ยนเมื่อกดนำราคาไปใช้ขาย ตรวจว่าเลือกทั้งร้านหรือเฉพาะสาขา ดูราคาที่จะใช้ แล้วยืนยันเอง บิลเก่าไม่เปลี่ยน จากนั้น AI ที่ตอบลูกค้าจะเห็นเพียงราคาขาย ไม่เห็นต้นทุน", en: "Prices change only through Publish selling price. Check whether it covers the whole shop or one branch, review the price, then confirm. Past bills do not change. The AI that answers customers then sees only the selling price, never the cost." },
    },
  ] },
];

/**
 * What AI can do around recipe costing. Keep this to what lib/bms/tools/catalog.ts really exposes:
 * no tool calculates a recipe, food cost % or a target price, and customer tools never return cost.
 */
export const recipeFoodCostAi = {
  customer: {
    focus: "publish",
    title: { th: "ลูกค้าถามราคาเมนูในแชท", en: "Customers ask about menu prices in chat" },
    question: { th: "ข้าวผัดกุ้งราคาเท่าไร?", en: "How much is the shrimp fried rice?" },
    answer: { th: "AI ค้นเมนูที่เปิดขาย แล้วตอบราคาขายจากระบบ ถ้าไม่พบเมนูจะไม่เดาราคา", en: "AI looks up the menu item on sale and answers with the selling price from the system. If it finds no match, it does not guess." },
    capabilities: {
      th: ["ตอบราคาขายจากระบบ", "ตรวจว่าเมนูเปิดขายอยู่", "ดูตัวเลือกเสริมของเมนู", "สร้างออร์เดอร์หลังลูกค้ายืนยัน"],
      en: ["Answer the selling price from the system", "Check that the item is on sale", "Look up the item's options", "Create an order after the customer confirms"],
    },
    limit: { th: "ลูกค้าไม่เห็นสูตร Yield Q-Factor ต้นทุน หรือ Food cost %", en: "Customers never see recipes, yield, Q-Factor, cost or food cost %." },
  },
  owner: {
    focus: "contribution",
    title: { th: "เจ้าของถามผู้ช่วย AI หลังบ้าน", en: "Owners ask the back-office AI assistant" },
    question: { th: "เดือนนี้เมนูไหนขายดี กำไรขั้นต้นเท่าไร และดู Food cost ตรงไหน?", en: "Which items sold best this month, what was gross profit, and where do I see food cost?" },
    capabilities: {
      th: ["จัดอันดับเมนูขายดีตามช่วงเวลา", "สรุปกำไรขั้นต้นเมื่อต้นทุนครบ", "บอกขั้นตอนใส่ Yield และ Q-Factor", "พาไปหน้าดูต้นทุนสูตรและจำลองราคา"],
      en: ["Rank best-selling items for a period", "Summarize gross profit when costs are complete", "Explain how to enter yield and Q-Factor", "Point to the recipe cost and price scenario page"],
    },
    metrics: {
      th: [{ label: "เมนูขายดี", value: "ตามช่วงที่เลือก" }, { label: "กำไรขั้นต้น", value: "จากบิลจริง" }, { label: "Food cost %", value: "ดูที่หน้าสูตร" }],
      en: [{ label: "Best sellers", value: "For the chosen period" }, { label: "Gross profit", value: "From real bills" }, { label: "Food cost %", value: "On the recipe page" }],
    },
    limit: { th: "AI ยังคำนวณ Food cost ของสูตรในแชทไม่ได้ และไม่แก้สูตรหรือราคาแทนคน", en: "AI cannot calculate a recipe's food cost in chat yet, and it never edits recipes or prices for you." },
  },
  authority: {
    th: ["ต้นทุนสูตรและ Food cost % เป็นค่าประมาณ", "กำไรขั้นต้นจริงมาจากบิลและต้นทุนที่บันทึก", "คนที่มีสิทธิ์เท่านั้นที่แก้สูตรและยืนยันราคา"],
    en: ["Recipe cost and food cost % are estimates", "Actual gross profit comes from bills and recorded costs", "Only authorized people edit recipes and publish prices"],
  },
  architecture: {
    th: ["สูตร + Yield", "ต้นทุนและ Q-Factor", "จำลองราคา", "คนยืนยันราคา", "AI ตอบราคาขาย"],
    en: ["Recipe + yield", "Cost and Q-Factor", "Price scenarios", "A person publishes", "AI answers the price"],
  },
} as const;

export const recipeFoodCostNodes = recipeFoodCostLanes.flatMap((lane) => lane.nodes);

/** The full example, also shown as tables on the guide page. */
export const recipeFoodCostExample = {
  qFactorPercent: 5, ingredientTotal: "48.52", qFactor: "2.43", foodCost: "50.95", targetPercent: 35,
  ingredients: [
    { name: { th: "กุ้งสด", en: "Shrimp" }, usable: 80, yieldPercent: 60, qty: 134, unit: { th: "ก.", en: "g" }, unitCost: 0.28, cost: "37.52" },
    { name: { th: "ข้าวสาร", en: "Rice" }, usable: null, yieldPercent: null, qty: 100, unit: { th: "ก.", en: "g" }, unitCost: 0.04, cost: "4.00" },
    { name: { th: "ไข่ไก่", en: "Egg" }, usable: null, yieldPercent: null, qty: 1, unit: { th: "ฟอง", en: "pc" }, unitCost: 4.5, cost: "4.50" },
    { name: { th: "ผักรวม", en: "Vegetables" }, usable: 40, yieldPercent: 80, qty: 50, unit: { th: "ก.", en: "g" }, unitCost: 0.05, cost: "2.50" },
  ],
  labor: 5, gas: 0.84,
  scenarios: [
    { name: { th: "หน้าร้าน รวม VAT 7%", en: "Dine-in, 7% VAT included" }, price: 139, vatPercent: 7, gpPercent: 0, box: 0, net: "129.91", percent: "39.22%", target: "155.77", contribution: "73.12" },
    { name: { th: "หน้าร้าน ไม่จด VAT", en: "Dine-in, not VAT registered" }, price: 139, vatPercent: 0, gpPercent: 0, box: 0, net: "139.00", percent: "36.65%", target: "145.58", contribution: "82.21" },
    { name: { th: "เดลิเวอรี รวม VAT 7% · GP 30% · กล่อง 5 บาท", en: "Delivery, 7% VAT included · 30% GP · ฿5 box" }, price: 179, vatPercent: 7, gpPercent: 30, box: 5, net: "167.29", percent: "30.46%", target: "155.77", contribution: "51.80" },
  ],
};
