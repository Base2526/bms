import * as XLSX from "xlsx";
import { calculateRestaurantLaunchProjection, normalizeRestaurantLaunchInput, type RestaurantLaunchProjection } from "./restaurantLaunchPlanning";
import type { ReportDoc } from "./documentGenerator";
import { launchLabel, launchLabels } from "./restaurantLaunchLabels";

const safeCell = (value: unknown) => {
  const text = String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 1000);
  // A plain negative amount cannot run as a formula and must stay readable as a number.
  return /^[=+\-@]/.test(text) && !/^-\d+(?:\.\d+)?$/.test(text) ? `'${text}` : text;
};
const formula = (ws: XLSX.WorkSheet, cell: string, expression: string) => { ws[cell] = { t: "n", v: 0, f: expression }; };
const moneyCell = (value: unknown, unknownLabel: string) => {
  if (value == null) return unknownLabel;
  const raw = typeof value === "number" && Number.isFinite(value) ? String(value) : String(value);
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(raw);
  if (!match) return safeCell(raw);
  return `${match[1]}${match[2]}.${(match[3] ?? "").padEnd(2, "0")}`;
};

export function buildRestaurantLaunchWorkbook(args: { input: unknown; planTitle?: string; scenarioTitle?: string; currency: string; language?: string;
  menuResult?: { input: unknown; result: { estimate: any; scenarios: any[] } } | null }) {
  const input = normalizeRestaurantLaunchInput(args.input);
  const projection = calculateRestaurantLaunchProjection(input);
  const en = args.language === "en";
  const label = (th: string, english: string) => en ? english : th;
  const amount = (value: string | null) => value == null ? label("ยังไม่ทราบ", "Unknown") : value;
  const wb = XLSX.utils.book_new();

  const planningRows: unknown[][] = [
    [label("แผนเปิดร้าน", "Restaurant opening plan"), safeCell(args.planTitle ?? "")],
    [label("สถานการณ์", "Scenario"), safeCell(args.scenarioTitle ?? "")],
    [label("สกุลเงิน", "Currency"), safeCell(args.currency)],
    [label("เดือนเริ่ม", "Start month"), safeCell(input.startMonth)],
    [label("ระยะคาดการณ์ (เดือน)", "Projection horizon (months)"), input.horizonMonths],
    [label("เงินลงทุนเริ่มต้น", "Opening investment"), safeCell(input.initialInvestment)],
    [label("เงินทุนหมุนเวียนเป้าหมาย", "Working capital target"), safeCell(input.workingCapitalTarget)],
    [label("ยอดซื้อต่อบิล", "Average ticket"), safeCell(input.averageTicket)],
    [label("จำนวนบิลต่อวัน", "Transactions per day"), input.transactionsPerDay ?? label("ยังไม่ทราบ", "Unknown")],
    [label("วันเปิดต่อเดือน", "Open days per month"), input.openDaysPerMonth ?? label("ยังไม่ทราบ", "Unknown")],
    [label("การเติบโตยอดขายต่อเดือน (%)", "Monthly sales growth (%)"), safeCell(input.monthlyGrowthPercent)],
    [label("ต้นทุนผันแปรต่อยอดขาย (%)", "Variable cost rate (%)"), safeCell(input.variableCostPercent)],
    [label("ตรวจค่าใช้จ่ายครั้งเดียวแล้ว", "One-time costs reviewed"), input.oneTimeCostsReviewed ? label("ใช่", "Yes") : label("ไม่", "No")],
    [label("ตรวจค่าใช้จ่ายประจำแล้ว", "Recurring costs reviewed"), input.monthlyCostsReviewed ? label("ใช่", "Yes") : label("ไม่", "No")],
    [label("ที่มาสมมติฐาน", "Assumption source"), safeCell(input.assumptionSource)],
    [],
    [label("ค่าใช้จ่ายเปิดร้านและประจำ", "Opening and recurring costs")],
    [label("รายการ", "Item"), label("จำนวนเงิน", "Amount"), label("แหล่งข้อมูล", "Source"), label("เดือนเริ่ม", "Start month index"), label("สิ้นสุดเดือน", "End month index"), label("ความถี่", "Frequency")],
    ...input.costs.map(row => [safeCell(row.label), safeCell(row.amount), safeCell(row.source), row.monthOffset,
      row.endMonthOffset ?? "", row.repeat]),
    [],
    [label("เงินสดเข้า/ออกอื่น", "Other cash flows")],
    [label("รายการ", "Item"), label("ทิศทาง", "Direction"), label("จำนวนเงิน", "Amount"), label("แหล่งข้อมูล", "Source"), label("เดือนเริ่ม", "Start month index"), label("สิ้นสุดเดือน", "End month index"), label("ความถี่", "Frequency")],
    ...input.otherFlows.map(row => [safeCell(row.label), row.direction, safeCell(row.amount), safeCell(row.source), row.monthOffset,
      row.endMonthOffset ?? "", row.repeat]),
  ];
  const planSheet = XLSX.utils.aoa_to_sheet(planningRows);
  planSheet["!cols"] = [{ wch: 32 }, { wch: 28 }, { wch: 34 }, { wch: 16 }, { wch: 16 }, { wch: 16 }, { wch: 16 }];
  XLSX.utils.book_append_sheet(wb, planSheet, en ? "Opening plan" : "แผนเปิดร้าน");

  const cashRows: unknown[][] = [
    [label("ประมาณการจากการคำนวณของ BMS", "BMS server-calculated projection")],
    [label("สถานะ", "Status"), launchLabel(projection.status, args.language)],
    [label("สกุลเงิน", "Currency"), args.currency],
    [label("เหตุที่ข้อมูลไม่ครบ", "Incomplete reasons"), launchLabels(projection.incompleteReasons, args.language)],
    [label("สถานะเงินทุนหมุนเวียน", "Working-capital status"), launchLabel(projection.runwayStatus, args.language)],
    [label("เดือนแรกที่ต่ำกว่าเป้า", "First month below target"), projection.runwayMonths ?? label("ยังไม่ทราบ", "Unknown")],
    [],
    [label("เดือน", "Month"), label("ยอดขายประมาณการ", "Estimated sales"), label("ต้นทุนขายประมาณการ", "Estimated cost of sales"),
      label("ค่าใช้จ่ายประจำ", "Recurring costs"), label("ค่าใช้จ่ายครั้งเดียว", "One-time costs"), label("เงินสดเข้าอื่น", "Other inflows"),
      label("เงินสดออกอื่น", "Other outflows"), label("กระแสเงินสดสุทธิ", "Net cash flow"), label("เงินสดต้นงวด", "Opening cash"),
      label("เงินสดปลายงวด", "Closing cash"), label("ต่ำกว่าเงินทุนหมุนเวียน", "Below working-capital target")],
    ...projection.months.map(row => [row.month, amount(row.estimatedSales), amount(row.estimatedCostOfSales), amount(row.monthlyCosts),
      amount(row.oneTimeCosts), amount(row.otherInflows), amount(row.otherOutflows), amount(row.netCashFlow), amount(row.openingCash),
      amount(row.closingCash), row.belowWorkingCapitalTarget == null ? label("ยังไม่ทราบ", "Unknown") : row.belowWorkingCapitalTarget ? "Yes" : "No"]),
  ];
  const cashSheet = XLSX.utils.aoa_to_sheet(cashRows);
  cashSheet["!cols"] = [{ wch: 14 }, ...Array.from({ length: 10 }, () => ({ wch: 22 }))];
  XLSX.utils.book_append_sheet(wb, cashSheet, en ? "Server cash flow" : "กระแสเงินสดจาก BMS");

  const economicsSheet = XLSX.utils.aoa_to_sheet([
    [label("จุดคุ้มทุน คืนทุน และความจุที่นั่ง (ประมาณการ)", "Break-even, payback and seat capacity (estimate)")],
    [label("คำนวณจากสมมติฐานในแผนนี้เท่านั้น ไม่ใช่ผลจริงหรือคำแนะนำทางการเงิน", "Calculated from this plan's assumptions only; not actual results or financial advice")],
    [],
    ...launchEconomicsRows(projection, args.language).map(([name, value]) => [name, safeCell(value)]),
  ]);
  economicsSheet["!cols"] = [{ wch: 46 }, { wch: 28 }];
  XLSX.utils.book_append_sheet(wb, economicsSheet, en ? "Break-even & payback" : "จุดคุ้มทุนและคืนทุน");

  const calculatorRows: unknown[][] = [
    [label("แบบคำนวณเมนูและราคา", "Menu cost and price calculator")],
    [label("ใช้ต้นทุนสูตรต่อหน่วยจาก BMS Recipe Cost Estimate; กรอก 0 ในค่าแรง/พลังงานเพิ่มเมื่อรวมอยู่ในต้นทุนสูตรแล้ว", "Use BMS Recipe Cost Estimate per-unit cost. Enter 0 for extra labor/energy when already included in recipe cost.")],
    [label("กรอก 0 เฉพาะเมื่อยืนยันว่าไม่มีค่าใช้จ่ายนั้น ช่องว่างทำให้ผลที่เกี่ยวข้องยังไม่ทราบ สูตรปัดตามหน่วยสตางค์แบบ Price Plan ของ BMS", "Enter 0 only when an evidenced cost is zero. Blank required inputs keep dependent results unknown. Formulas use BMS Price Plan satang rounding.")],
    [label("เมนู/สูตร", "Menu / recipe"), label("ต้นทุนสูตรต่อหน่วย", "Recipe cost / unit"), label("ค่าแรงเพิ่ม/หน่วย", "Extra labor / unit"),
      label("พลังงานเพิ่ม/หน่วย", "Extra energy / unit"), label("ค่าใช้จ่ายจัดสรร/หน่วย", "Allocated cost / unit"),
      label("ต้นทุนผันแปรเพิ่ม/หน่วย", "Other variable cost / unit"), label("ราคาก่อน VAT", "Price before VAT"), label("ฐาน VAT", "VAT mode"),
      label("VAT %", "VAT %"), label("GP %", "GP %"), label("ฐาน GP", "GP basis"), label("หน่วย/วัน", "Units / day"),
      label("เป้ากำไรส่วนเกิน %", "Target contribution margin %"), label("ต้นทุนคงที่/วัน", "Daily fixed cost"), label("เป้ากำไร/วัน", "Target profit / day"),
      label("ต้นทุนสูตรรวม", "Recipe cost total"), label("ยอดลูกค้าจ่าย", "Customer total"), label("รายรับไม่รวม VAT", "Net revenue"),
      label("GP/ค่าธรรมเนียม", "GP / fee"), label("ต้นทุนผันแปรรวม", "Total variable cost"), label("กำไรส่วนเกิน", "Contribution"),
      label("Margin %", "Margin %"), label("จำนวนจุดคุ้มทุน", "Break-even units"), label("จำนวนถึงเป้ากำไร", "Units for target profit"),
      label("ราคาถึงเป้า margin", "Price for target margin"), label("ที่มา/การจัดสรร", "Source / allocation")],
  ];
  const calcSheet = XLSX.utils.aoa_to_sheet(calculatorRows);
  for (let index = 0; index < 20; index++) {
    const row = index + 5;
    formula(calcSheet, `P${row}`, `IF(COUNTBLANK(B${row}:E${row})>0,"",ROUND(SUM(B${row}:E${row}),2))`);
    formula(calcSheet, `Q${row}`, `IF(OR(G${row}="",H${row}="",I${row}=""),"",IF(H${row}="EXCLUSIVE",ROUND(G${row}*(1+I${row}/100),2),ROUND(G${row},2)))`);
    formula(calcSheet, `R${row}`, `IF(OR(G${row}="",H${row}="",I${row}=""),"",IF(H${row}="INCLUSIVE",ROUND(G${row}/(1+I${row}/100),2),ROUND(G${row},2)))`);
    formula(calcSheet, `S${row}`, `IF(OR(Q${row}="",R${row}="",J${row}="",K${row}=""),"",ROUND(IF(K${row}="CUSTOMER_TOTAL",Q${row},R${row})*J${row}/100,2))`);
    formula(calcSheet, `T${row}`, `IF(OR(P${row}="",F${row}=""),"",ROUND(P${row}+F${row},2))`);
    formula(calcSheet, `U${row}`, `IF(OR(R${row}="",S${row}="",T${row}=""),"",ROUND(R${row}-S${row}-T${row},2))`);
    formula(calcSheet, `V${row}`, `IF(OR(U${row}="",R${row}=0),"",ROUND(U${row}/R${row}*100,2))`);
    formula(calcSheet, `W${row}`, `IF(OR(N${row}="",U${row}="",U${row}<=0),"",ROUNDUP(N${row}/U${row},0))`);
    formula(calcSheet, `X${row}`, `IF(OR(N${row}="",O${row}="",U${row}="",U${row}<=0),"",ROUNDUP((N${row}+O${row})/U${row},0))`);
    const inclusiveNet = `IF(H${row}="INCLUSIVE",1/(1+I${row}/100),1)`;
    const feeBase = `IF(K${row}="CUSTOMER_TOTAL",IF(H${row}="EXCLUSIVE",1+I${row}/100,1),${inclusiveNet})`;
    // What is left of each unit of price after VAT, the platform fee and the target margin.
    const priceShare = `(${inclusiveNet}*(1-M${row}/100)-${feeBase}*J${row}/100)`;
    formula(calcSheet, `Y${row}`, `IF(OR(M${row}="",T${row}="",J${row}="",I${row}="",H${row}="",K${row}=""),"",IF(${priceShare}<=0,"",MAX(0.01,ROUNDUP(T${row}/${priceShare},2))))`);
  }
  calcSheet["!ref"] = "A1:Z24";
  calcSheet["!cols"] = Array.from({ length: 26 }, () => ({ wch: 18 }));
  XLSX.utils.book_append_sheet(wb, calcSheet, en ? "Menu cost calculator" : "คำนวณต้นทุนเมนู");

  const formRows: unknown[][] = [
    [label("แบบฟอร์มเตรียมเปิดร้าน", "Restaurant opening checklist form")],
    [label("รายการ", "Planning topic"), label("ข้อมูลที่ต้องกรอก", "Input / evidence"), label("เจ้าของงาน", "Owner"), label("สถานะ/วันที่", "Status / date"), label("แหล่งข้อมูล", "Source")],
    ...[
      ["สถานที่และสาขา", "Location and branch"], ["เงินลงทุนและเงินสำรอง", "Investment and cash reserve"],
      ["ค่าใช้จ่ายครั้งเดียว", "One-time costs"], ["ค่าใช้จ่ายประจำ", "Recurring costs"],
      ["ยอดขายและจำนวนบิลที่สมมติ", "Sales and transaction assumptions"], ["สูตรมาตรฐานและ yield", "Standard recipes and yield"],
      ["ต้นทุนวัตถุดิบ/ค่าแรง/พลังงาน", "Ingredient, labor and energy cost"], ["ราคาขายและภาษีที่ทบทวน", "Reviewed selling price and tax"],
      ["แบรนด์และช่องทางที่เลือก", "Brand and selected channels"], ["SOP และการรับทราบพนักงาน", "SOP and staff acknowledgement"],
      ["โปรโมชันที่ต้องอนุมัติ", "Promotions requiring approval"], ["ทบทวนความเสี่ยง/ข้อจำกัด", "Risks and limitations review"],
    ].map(([th, english]) => [label(th, english), "", "", "", ""]),
  ];
  const formSheet = XLSX.utils.aoa_to_sheet(formRows);
  formSheet["!cols"] = [{ wch: 34 }, { wch: 48 }, { wch: 24 }, { wch: 22 }, { wch: 36 }];
  XLSX.utils.book_append_sheet(wb, formSheet, en ? "Opening form" : "แบบฟอร์มเปิดร้าน");

  if (args.menuResult) {
    const plan = args.menuResult.input as Record<string, any>;
    const estimate = args.menuResult.result.estimate ?? {};
    const rows: unknown[][] = [
      [label("ผลคำนวณเมนูจากเซิร์ฟเวอร์ BMS", "BMS server-calculated menu results")],
      [label("สูตร", "Recipe"), safeCell(estimate.recipeId), label("เวอร์ชันสูตร", "Recipe version"), estimate.recipeVersion ?? label("ยังไม่ทราบ", "Unknown")],
      [label("เวลาคำนวณ", "Calculated at"), safeCell(estimate.calculatedAt ?? label("ยังไม่ทราบ", "Unknown")),
        label("สถานะต้นทุนสูตร", "Recipe cost status"), safeCell(launchLabel(estimate.status ?? "UNKNOWN", args.language))],
      [label("ฐานต้นทุน", "Cost basis"), safeCell(estimate.costBasis ?? plan.costBasis ?? "CATALOG"),
        label("ต้นทุนต่อหน่วยสูตร", "Recipe cost / unit"), moneyCell(estimate.totalUnitCost, label("ยังไม่ทราบ", "Unknown"))],
      [label("ค่าใช้จ่ายคงที่/วัน", "Daily fixed cost"), moneyCell(plan.dailyFixedCost, label("ยังไม่ทราบ", "Unknown")),
        label("กำไรเป้าหมาย/วัน", "Daily target profit"), moneyCell(plan.dailyTargetProfit, label("ยังไม่ทราบ", "Unknown"))],
      [label("ที่มาสมมติฐาน", "Assumption source"), safeCell(plan.assumptionSource ?? "")],
      [],
      [label("สถานการณ์", "Scenario"), label("ราคา", "Price"), label("VAT mode", "VAT mode"), label("VAT %", "VAT %"),
        label("GP %", "GP %"), label("ฐาน GP", "GP basis"), label("ต้นทุนเพิ่ม/หน่วย", "Extra cost/unit"),
        label("หน่วย/วัน", "Units/day"), label("เป้า margin %", "Target margin %"), label("ลูกค้าจ่าย", "Customer total"),
        label("รายรับไม่รวม VAT", "Net revenue"), label("VAT ขาย", "Output VAT"), label("GP/ค่าธรรมเนียม", "GP / fee"),
        label("ต้นทุนผันแปร/หน่วย", "Variable cost / unit"), label("กำไรส่วนเกิน/หน่วย", "Contribution / unit"),
        label("Margin %", "Margin %"), label("จุดคุ้มทุน (หน่วย/วัน)", "Break-even units/day"),
        label("ยอดขายถึงจุดคุ้มทุน", "Break-even customer sales"), label("หน่วยถึงเป้ากำไร/วัน", "Units for target profit/day"),
        label("กำไรประมาณ/วัน", "Estimated profit/day"), label("ราคาถึงเป้า margin", "Target-margin price"), label("สถานะ", "Status"),
        label("ต้นทุนอาหาร/หน่วย (รวม Q-Factor)", "Food cost / unit (with Q-Factor)"), label("Food cost %", "Food cost %"),
        label("เป้า Food cost %", "Target food cost %"), label("ราคาถึงเป้า Food cost", "Target-food-cost price")],
      ...args.menuResult.result.scenarios.map((row: any, index: number) => {
        const scenario = plan.scenarios?.[index] ?? {};
        return [safeCell(row.label), moneyCell(scenario.price, label("ยังไม่ทราบ", "Unknown")), scenario.vatMode ?? "UNKNOWN",
          scenario.vatPercent ?? label("ยังไม่ทราบ", "Unknown"), scenario.gpPercent ?? label("ยังไม่ทราบ", "Unknown"),
          scenario.gpBasis ?? "UNKNOWN", moneyCell(scenario.extraUnitCost, label("ยังไม่ทราบ", "Unknown")),
          scenario.expectedDailyUnits ?? label("ยังไม่ทราบ", "Unknown"), scenario.targetMarginPercent ?? label("ยังไม่ทราบ", "Unknown"),
          moneyCell(row.customerTotal, label("ยังไม่ทราบ", "Unknown")), moneyCell(row.netRevenue, label("ยังไม่ทราบ", "Unknown")),
          moneyCell(row.outputVat, label("ยังไม่ทราบ", "Unknown")), moneyCell(row.gpAmount, label("ยังไม่ทราบ", "Unknown")),
          moneyCell(row.variableUnitCost, label("ยังไม่ทราบ", "Unknown")), moneyCell(row.contribution, label("ยังไม่ทราบ", "Unknown")),
          row.contributionMarginPercent ?? label("ยังไม่ทราบ", "Unknown"), row.breakEvenUnits ?? label("ยังไม่ทราบ", "Unknown"),
          moneyCell(row.breakEvenCustomerSales, label("ยังไม่ทราบ", "Unknown")), row.targetDailyUnits ?? label("ยังไม่ทราบ", "Unknown"),
          moneyCell(row.projectedDailyProfit, label("ยังไม่ทราบ", "Unknown")), moneyCell(row.targetPrice, label("ยังไม่ทราบ", "Unknown")), safeCell(row.status),
          moneyCell(row.foodUnitCost, label("ยังไม่ทราบ", "Unknown")), row.foodCostPercent ?? label("ยังไม่ทราบ", "Unknown"),
          scenario.targetFoodCostPercent ?? label("ไม่ได้ระบุ", "Not set"), moneyCell(row.targetFoodCostPrice, label("ยังไม่ทราบ", "Unknown"))];
      }),
    ];
    const menuSheet = XLSX.utils.aoa_to_sheet(rows);
    menuSheet["!cols"] = [{ wch: 24 }, ...Array.from({ length: 25 }, () => ({ wch: 22 }))];
    XLSX.utils.book_append_sheet(wb, menuSheet, en ? "BMS menu results" : "ผลเมนูจาก BMS");
  }
  (wb as any).Workbook = { ...(wb as any).Workbook, CalcPr: { calcId: "191029", fullCalcOnLoad: true, forceFullCalc: true } };
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx", compression: true }) as Buffer;
}

/** Labelled economics figures, shared by the workbook sheet and the PDF summary. */
export function launchEconomicsRows(projection: RestaurantLaunchProjection, language?: string): Array<[string, string]> {
  const en = language === "en";
  const label = (th: string, english: string) => en ? english : th;
  const unknown = label("ยังไม่ทราบ", "Unknown");
  const v = (value: string | number | null | undefined, suffix = "") => value == null ? unknown : `${value}${suffix}`;
  const e = projection.economics;
  if (!e) return [[label("สถานะ", "Status"), label("บันทึกแผนใหม่เพื่อคำนวณ", "Save the plan again to calculate")]];
  return [
    [label("สถานะ", "Status"), launchLabel(e.status, language)],
    [label("อัตรากำไรส่วนเกิน (%)", "Contribution margin (%)"), v(e.contributionMarginPercent)],
    [label("ค่าใช้จ่ายคงที่เดือนแรก", "Opening-month fixed costs"), v(e.openingMonthFixedCosts)],
    [label("ยอดขายคุ้มทุนต่อเดือน", "Break-even sales per month"), v(e.breakEvenSalesPerMonth)],
    [label("จำนวนบิลคุ้มทุนต่อวัน", "Break-even transactions per day"), v(e.breakEvenTransactionsPerDay)],
    [label("กำไรจากการดำเนินงานเดือนแรก", "First-month operating profit"), v(e.firstMonthOperatingProfit)],
    [label("กำไรจากการดำเนินงานเดือนสุดท้าย", "Last-month operating profit"), v(e.lastMonthOperatingProfit)],
    [label("ฐานคืนทุน", "Payback basis"), e.paybackBasis ? launchLabel(e.paybackBasis, language) : unknown],
    [label("จำนวนเงินที่ต้องคืนทุน", "Amount to recover"), v(e.paybackAmount)],
    [label("สถานะคืนทุน", "Payback status"), launchLabel(`PAYBACK_${e.paybackStatus}`, language)],
    [label("คืนทุนในเดือนที่", "Payback month"), v(e.paybackMonth)],
    [label("รอบที่นั่งต่อวัน", "Seat turns per day"), v(e.seatTurnsPerDay)],
    [label("รับลูกค้าได้สูงสุดต่อวัน", "Guest capacity per day"), v(e.guestCapacityPerDay)],
    [label("การใช้ที่นั่งเดือนแรก (%)", "Opening seat utilisation (%)"), v(e.openingUtilisationPercent)],
    [label("การใช้ที่นั่งสูงสุด (%)", "Peak seat utilisation (%)"), v(e.peakUtilisationPercent)],
    [label("การใช้ที่นั่ง ณ จุดคุ้มทุน (%)", "Break-even seat utilisation (%)"), v(e.breakEvenUtilisationPercent)],
    [label("สถานะความจุ", "Capacity status"), launchLabel(e.capacityStatus, language)],
    [label("ข้อมูลที่ยังขาด", "Missing evidence"), e.reasons.length ? launchLabels(e.reasons, language) : "—"],
  ];
}

/** PDF/XLSX summary of one scenario through the shared document generator. */
export function buildRestaurantLaunchReportDoc(args: { input: unknown; planTitle?: string; scenarioTitle?: string; currency: string; language?: string }): ReportDoc {
  const input = normalizeRestaurantLaunchInput(args.input);
  const projection = calculateRestaurantLaunchProjection(input);
  const en = args.language === "en";
  const label = (th: string, english: string) => en ? english : th;
  const unknown = label("ยังไม่ทราบ", "Unknown");
  return {
    title: label("แผนเปิดร้าน/ขยายสาขา (ประมาณการ)", "Opening / expansion plan (estimate)"),
    subtitle: `${String(args.planTitle ?? "").slice(0, 120)} · ${String(args.scenarioTitle ?? "").slice(0, 80)}`,
    meta: [
      { label: label("สกุลเงิน", "Currency"), value: args.currency },
      { label: label("เดือนเริ่ม", "Start month"), value: input.startMonth },
      { label: label("สถานะกระแสเงินสด", "Cash-flow status"), value: launchLabel(projection.status, args.language) },
      { label: label("เงินทุนหมุนเวียน", "Runway"), value: launchLabel(projection.runwayStatus, args.language) },
      { label: label("ที่มาสมมติฐาน", "Assumption source"), value: input.assumptionSource },
      { label: label("ข้อจำกัด", "Limits"), value: label("ประมาณการจากสมมติฐานที่เจ้าของกรอก ไม่ใช่ผลจริงหรือคำแนะนำทางการเงิน",
        "Estimate from the owner's assumptions; not actual results or financial advice") },
    ],
    sheets: [
      { name: label("จุดคุ้มทุน", "Economics"), columns: [{ key: "k", label: label("รายการ", "Item") }, { key: "v", label: label("ค่า", "Value") }],
        rows: launchEconomicsRows(projection, args.language).map(([k, v]) => ({ k, v })) },
      { name: label("รายเดือน", "Monthly"), columns: [
        { key: "month", label: label("เดือน", "Month") }, { key: "sales", label: label("ยอดขาย", "Sales") },
        { key: "cogs", label: label("ต้นทุนขาย", "Cost of sales") }, { key: "recurring", label: label("ค่าใช้จ่ายประจำ", "Recurring") },
        { key: "operating", label: label("กำไรดำเนินงาน", "Operating profit") }, { key: "oneTime", label: label("ครั้งเดียว", "One-time") },
        { key: "net", label: label("เงินสดสุทธิ", "Net cash") }, { key: "closing", label: label("เงินสดปลายเดือน", "Closing cash") },
      ], rows: projection.months.map(m => ({ month: m.month, sales: m.estimatedSales ?? unknown, cogs: m.estimatedCostOfSales ?? unknown,
        recurring: m.monthlyCosts ?? unknown, operating: m.operatingProfit ?? unknown, oneTime: m.oneTimeCosts ?? unknown,
        net: m.netCashFlow ?? unknown, closing: m.closingCash ?? unknown })) },
    ],
  };
}
