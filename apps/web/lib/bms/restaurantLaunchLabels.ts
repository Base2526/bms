// Operator wording for launch-planner codes, shared by /admin/restaurant-planning and the
// Excel/PDF export so the screen and the file never describe the same result differently.
// Payback has its own prefix: "within the horizon" means something else for payback than for cash.
// An unknown code shows as itself.
const LABELS: Record<string, { th: string; en: string }> = {
  COMPLETE: { th: "ข้อมูลครบ", en: "Complete" },
  INCOMPLETE: { th: "ข้อมูลยังไม่ครบ", en: "Incomplete" },
  UNKNOWN: { th: "ยังไม่ทราบ", en: "Unknown" },
  BELOW_AT_OPEN: { th: "เงินทุนต่ำกว่าเป้าตั้งแต่วันเปิด", en: "Below target at opening" },
  BELOW_IN_MONTH: { th: "เงินทุนต่ำกว่าเป้าระหว่างแผน", en: "Falls below target during the plan" },
  WITHIN_HORIZON: { th: "เงินทุนไม่ต่ำกว่าเป้าตลอดแผน", en: "Stays above target for the whole plan" },
  PAYBACK_UNKNOWN: { th: "ยังคำนวณระยะคืนทุนไม่ได้", en: "Payback unknown" },
  PAYBACK_NO_INVESTMENT: { th: "ไม่มีเงินลงทุนให้คืน", en: "No investment to pay back" },
  PAYBACK_WITHIN_HORIZON: { th: "คืนทุนภายในช่วงแผน", en: "Pays back within the plan" },
  PAYBACK_NOT_WITHIN_HORIZON: { th: "ไม่คืนทุนภายในช่วงแผน", en: "Does not pay back within the plan" },
  ONE_TIME_COSTS: { th: "ค่าใช้จ่ายครั้งเดียว", en: "One-time costs" },
  INITIAL_INVESTMENT: { th: "เงินลงทุนเริ่มต้น", en: "Initial investment" },
  WITHIN_CAPACITY: { th: "ที่นั่งรองรับได้", en: "Within seat capacity" },
  OVER_CAPACITY: { th: "ลูกค้าเกินที่นั่งในบางเดือน", en: "Over seat capacity in some months" },
  BREAK_EVEN_OVER_CAPACITY: { th: "จุดคุ้มทุนเกินที่นั่งที่มี", en: "Break-even needs more than the seats available" },
  INITIAL_INVESTMENT_UNKNOWN: { th: "ยังไม่ระบุเงินลงทุนเริ่มต้น", en: "Initial investment missing" },
  WORKING_CAPITAL_TARGET_UNKNOWN: { th: "ยังไม่ระบุเป้าเงินทุนหมุนเวียน", en: "Working-capital target missing" },
  SALES_ASSUMPTIONS_INCOMPLETE: { th: "สมมติฐานยอดขายยังไม่ครบ", en: "Sales assumptions incomplete" },
  SALES_GROWTH_UNKNOWN: { th: "ยังไม่ระบุอัตราเติบโต", en: "Sales growth missing" },
  VARIABLE_COST_RATE_UNKNOWN: { th: "ยังไม่ระบุต้นทุนผันแปร %", en: "Variable cost % missing" },
  ONE_TIME_COSTS_NOT_REVIEWED: { th: "ยังไม่ยืนยันว่าตรวจค่าใช้จ่ายครั้งเดียวแล้ว", en: "One-time costs not reviewed" },
  MONTHLY_COSTS_NOT_REVIEWED: { th: "ยังไม่ยืนยันว่าตรวจค่าใช้จ่ายรายเดือนแล้ว", en: "Monthly costs not reviewed" },
  COST_LINE_AMOUNT_UNKNOWN: { th: "มีรายการที่ยังไม่ใส่จำนวนเงิน", en: "A line has no amount" },
  MONTHLY_COSTS_UNKNOWN: { th: "ยังไม่ทราบค่าใช้จ่ายรายเดือน", en: "Monthly costs unknown" },
  ONE_TIME_COSTS_UNKNOWN: { th: "ยังไม่ทราบค่าใช้จ่ายครั้งเดียว", en: "One-time costs unknown" },
  NO_CONTRIBUTION_MARGIN: { th: "ขายแล้วไม่เหลือกำไรส่วนเกิน", en: "No contribution margin" },
  CASH_FLOW_INCOMPLETE: { th: "กระแสเงินสดยังไม่ครบ", en: "Cash flow incomplete" },
  CAPACITY_ASSUMPTIONS_INCOMPLETE: { th: "ข้อมูลที่นั่ง/เวลานั่งยังไม่ครบ", en: "Seating assumptions incomplete" },
  NO_PAID_SALES_IN_PERIOD: { th: "ไม่มียอดขายที่ชำระในช่วงนี้", en: "No paid sales in this period" },
  COST_OF_SALES_INCOMPLETE: { th: "ต้นทุนขายยังไม่ครบ", en: "Cost of sales incomplete" },
  COST_ABOVE_REVENUE: { th: "ต้นทุนสูงกว่ารายได้", en: "Cost above revenue" },
  NO_ACTIVE_TABLES: { th: "ไม่มีโต๊ะที่เปิดใช้", en: "No active tables" },
  NO_DINE_IN_CHECKS: { th: "ไม่มีบิลโต๊ะที่ใช้คำนวณได้", en: "No usable dine-in checks" },
  DINING_TIME_IMPLAUSIBLE: { th: "เวลานั่งเฉลี่ยเกิน 10 ชั่วโมง ตรวจโต๊ะที่เปิดค้าง", en: "Average table time over 10 hours; check for tables left open" },
};

export const launchLabel = (code: string | null | undefined, language?: string) =>
  code ? LABELS[code]?.[language === "en" ? "en" : "th"] ?? code : "";
export const launchLabels = (codes: readonly string[] | null | undefined, language?: string) =>
  (codes ?? []).map(code => launchLabel(code, language)).join(" · ");
