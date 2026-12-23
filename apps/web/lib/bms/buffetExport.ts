// Buffet round, period report and cost plan → shared ReportDoc (XLSX and PDF from one shape).
import type { ReportDoc } from "./documentGenerator";
import type { BuffetPlanResult, BuffetRoundResult } from "./buffetCalc";
import { buffetLabel, type BuffetLang } from "./buffetLabels";
import { buffetReport, getBuffetRun } from "./buffetRuns";
import { getBuffetPlanForExport } from "./buffetPackages";

type Ok<T> = Extract<T, { status: "OK" }>;
type RunData = Omit<Awaited<ReturnType<typeof getBuffetRun>> & { run: any; links: any[]; entries: any[]; result: BuffetRoundResult | null }, "status">;
type ReportData = any;
const words = (lang: BuffetLang) => ({ l: (th: string, en: string) => lang === "en" ? en : th, label: (code: string | null | undefined) => buffetLabel(code, lang),
  unknown: lang === "en" ? "Unknown" : "ไม่ทราบ" });
const TH_TIME = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Bangkok", dateStyle: "short", timeStyle: "short" });
const localTime = (iso: string) => TH_TIME.format(new Date(iso));
const baht2 = (x: string | null) => x == null ? null : Number(x).toFixed(2);
/** The shop's English package name, when it wrote one. */
const packageNames = (runs: any[], lang: BuffetLang) => { const names = new Map<string, string>(runs.flatMap(r => r.packages ?? []).filter((p: any) => lang === "en" && p.nameEn).map((p: any) => [p.id, p.nameEn])); return (p: { packageId: string; name: string }) => names.get(p.packageId) ?? p.name; };
const issueText = (codes: string[], lang: BuffetLang) => codes.map(c => buffetLabel(c, lang)).join("; ");
/** A sum is printed as known only when every part is; otherwise the known part is marked as partial. */
const summed = (v: { total: string | null; known: string; knownCount: number; count: number }, lang: BuffetLang) => !v.count ? "-" : v.total ?? (v.knownCount
  ? lang === "en" ? `Unknown (known part ${v.known}, ${v.knownCount}/${v.count})` : `ไม่ทราบ (ส่วนที่ทราบ ${v.known}, ${v.knownCount}/${v.count})` : lang === "en" ? "Unknown" : "ไม่ทราบ");

export function buildBuffetRunDoc(data: RunData, lang: BuffetLang): ReportDoc {
  const { l, label, unknown } = words(lang), r = data.result, v = (x: string | null | undefined) => x ?? unknown;
  const packageName = packageNames([data.run], lang);
  const metric = (name: string, value: string | number, source: string) => ({ name, value, source });
  const actual = l("ผลจริง", "Actual"), plan = l("แผน", "Plan"), diff = l("จริง − แผน", "Actual − plan");
  return {
    title: l("สรุปต้นทุนรอบบุฟเฟต์", "Buffet round cost summary"), subtitle: `${data.run.serviceDate} · ${data.run.title} · ${data.run.locationName}`,
    meta: [
      { label: l("สถานะรอบ", "Round status"), value: label(data.run.status) },
      { label: l("แพ็กเกจ", "Packages"), value: data.run.packages.map((p: any) => `${lang === "en" && p.nameEn || p.name} v${p.version}`).join(", ") },
      { label: l("ข้อมูล", "Data"), value: r ? label(r.status) : unknown }, { label: l("สิ่งที่ยังขาด", "What is missing"), value: r ? issueText(r.issues, lang) || "-" : "-" },
      { label: l("หลักการ", "Basis"), value: l("ต้นทุนจริง = มูลค่าวัตถุดิบที่เบิกเข้ารอบ − คืนสต็อก + ของเสียจากสต็อก + ต้นทุนรายการเสริมที่ตัดสต็อกตอนขาย · ยอดขายไม่รวม VAT หลังหักส่วนลดและคืนสินค้า", "Actual cost = value of stock issued − returned + stock waste + surcharge items deducted at sale. Sales exclude VAT and are after discounts and returns.") },
    ],
    sheets: [
      { name: l("ผลของรอบ", "Round result"), columns: [{ key: "name", label: l("รายการ", "Item") }, { key: "value", label: l("ค่า", "Value") }, { key: "source", label: l("ที่มา", "Source") }], includeWhenEmpty: true,
        rows: !r ? [] : [
          metric(l("ลูกค้าทั้งหมด", "Guests"), r.guests.total, actual), metric(l("ผู้ใหญ่", "Adults"), r.guests.byTier.ADULT, actual), metric(l("เด็ก", "Children"), r.guests.byTier.CHILD, actual),
          metric(l("ลูกค้าที่ไม่มีบิล", "Guests without a bill"), r.guests.withoutSale, actual), metric(l("ยอดขายบุฟเฟต์ (ไม่รวม VAT)", "Buffet sales (ex VAT)"), v(r.revenue.totalExVat), actual), metric(l("รายได้รายการเสริม", "Surcharge revenue"), v(r.revenue.surchargeExVat), actual),
          metric(l("รายได้เฉลี่ยต่อหัวที่จ่าย", "Revenue per paying guest"), v(r.revenue.perPayingGuest), actual), metric(l("ต้นทุนจริง", "Actual cost"), v(r.actual.cost), actual), metric(l("ส่วนที่ทราบของต้นทุนจริง", "Known part of actual cost"), r.actual.knownCost, actual),
          metric(l("ต้นทุนอาหาร", "Food cost"), v(r.actual.foodCost), actual), metric(l("ต้นทุนเครื่องดื่ม", "Beverage cost"), v(r.actual.beverageCost), actual), metric(l("ต้นทุนจริงต่อหัว", "Actual cost per guest"), v(r.actual.costPerGuest), actual),
          metric("Food Cost %", v(r.actual.foodCostPct), actual), metric(l("กำไรส่วนเกิน", "Contribution"), v(r.actual.contribution), actual), metric(l("กำไรส่วนเกินต่อหัว", "Contribution per guest"), v(r.actual.contributionPerGuest), actual),
          metric(l("มูลค่าของเสีย (อยู่ในต้นทุนแล้ว)", "Waste value (already in cost)"), v(r.waste.total), actual), metric(l("มูลค่าของเหลือ (อยู่ในต้นทุนแล้ว)", "Leftover value (already in cost)"), v(r.waste.leftover), actual),
          ...(r.waste.estimatedUnlinked ? [metric(l("ของเหลือ/ของเสียที่ไม่ผูกการเบิก (ประมาณจากสูตร)", "Unlinked leftover/waste (recipe estimate)"), r.waste.estimatedUnlinked, l("ประมาณการ", "Estimate"))] : []),
          ...(r.plan ? [metric(l("ต้นทุนตามแผน", "Planned cost"), v(r.plan.plannedCost), plan), metric(l("ต้นทุนแผนที่จำนวนลูกค้าจริง", "Plan at actual guests"), v(r.plan.costAtActualGuests), plan), metric(l("ผลต่างต้นทุน", "Cost variance"), v(r.plan.costVariance), diff), metric(l("ผลต่างจากจำนวนลูกค้า", "Guest-volume variance"), v(r.plan.guestVolumeVariance), plan)] : []),
        ] },
      { name: l("แยกตามแพ็กเกจ", "By package"), columns: [{ key: "name", label: l("แพ็กเกจ", "Package") }, { key: "guests", label: l("ลูกค้า", "Guests") }, { key: "revenue", label: l("ยอดขาย", "Sales") }, { key: "cost", label: l("ต้นทุนที่ปันส่วน", "Allocated cost") }, { key: "contribution", label: l("กำไรส่วนเกิน", "Contribution") }, { key: "pct", label: "Food Cost %" }],
        rows: (r?.packages ?? []).map(p => ({ name: packageName(p), guests: p.guests, revenue: v(p.revenueExVat), cost: v(p.allocatedCost), contribution: v(p.contribution), pct: v(p.foodCostPct) })), includeWhenEmpty: true },
      { name: l("สต็อก", "Stock"), columns: [{ key: "at", label: l("เวลา (ไทย)", "Time (Bangkok)") }, { key: "kind", label: l("ประเภท", "Type") }, { key: "name", label: l("รายการ", "Item") }, { key: "qty", label: l("จำนวน", "Qty") }, { key: "unit", label: l("หน่วย", "Unit") }, { key: "amount", label: l("มูลค่า", "Value") }, { key: "movement", label: l("เลขเคลื่อนไหว", "Movement") }, { key: "by", label: l("ผู้บันทึก", "Recorded by") }, { key: "note", label: l("หมายเหตุ", "Note") }],
        rows: data.links.map(x => ({ at: localTime(x.createdAt), kind: label(x.kind === "WASTE" ? "STOCK_WASTE" : x.kind) + (x.isRefill ? ` · ${label("REFILL")}` : ""), name: `${x.name}${x.size === "STD" ? "" : ` ${x.size}`}`, qty: x.qty, unit: x.unit, amount: v(baht2(x.amount)), movement: x.movementId, by: x.actor ?? "", note: [x.reason, x.note].filter(Boolean).join(" · ") })), includeWhenEmpty: true },
      { name: l("บันทึกครัว", "Kitchen log"), columns: [{ key: "at", label: l("เวลา (ไทย)", "Time (Bangkok)") }, { key: "kind", label: l("ประเภท", "Type") }, { key: "name", label: l("รายการ", "Item") }, { key: "qty", label: l("จำนวน", "Qty") }, { key: "unit", label: l("หน่วย", "Unit") }, { key: "value", label: l("มูลค่าจากการเบิก", "Value from issue") }, { key: "by", label: l("ผู้บันทึก", "Recorded by") }, { key: "note", label: l("เหตุผล/หมายเหตุ", "Reason/note") }, { key: "state", label: l("สถานะ", "State") }],
        rows: data.entries.map(x => ({ at: localTime(x.occurredAt), kind: label(x.kind), name: x.kind === "GUESTS" ? label(x.tierKind) : x.itemName, qty: x.qty, unit: x.kind === "GUESTS" ? l("คน", "people") : x.unit, value: ["LEFTOVER", "WASTE"].includes(x.kind) ? v(x.value) : "-", by: x.actor ?? "", note: [x.reason, x.note, x.voidReason].filter(Boolean).join(" · "), state: x.status === "VOID" ? label("VOID") : "" })), includeWhenEmpty: true },
    ],
  };
}

export function buildBuffetReportDoc(d: ReportData, lang: BuffetLang): ReportDoc {
  const { l, label, unknown } = words(lang), v = (x: string | null | undefined) => x ?? unknown;
  const cols = (first: string) => [{ key: "label", label: first }, { key: "rounds", label: l("รอบ", "Rounds") }, { key: "guests", label: l("ลูกค้า", "Guests") }, { key: "revenue", label: l("ยอดขาย (ไม่รวม VAT)", "Sales (ex VAT)") }, { key: "perGuest", label: l("รายได้/หัว", "Revenue/guest") }, { key: "cost", label: l("ต้นทุนจริง", "Actual cost") }, { key: "costPerGuest", label: l("ต้นทุน/หัว", "Cost/guest") }, { key: "pct", label: "Food Cost %" }, { key: "contribution", label: l("กำไรส่วนเกิน", "Contribution") }, { key: "waste", label: l("ของเสีย", "Waste") }, { key: "planned", label: l("แผนที่จำนวนลูกค้าจริง", "Plan at actual guests") }, { key: "variance", label: l("ผลต่าง", "Variance") }];
  const row = (name: string, g: any) => ({ label: name, rounds: `${g.completeRounds}/${g.rounds}`, guests: g.guests, revenue: summed(g.revenue, lang), perGuest: v(g.revenuePerPayingGuest), cost: summed(g.cost, lang), costPerGuest: v(g.costPerGuest), pct: v(g.foodCostPct), contribution: summed(g.contribution, lang), waste: summed(g.waste, lang), planned: summed(g.costAtActualGuests, lang), variance: summed(g.variance, lang) });
  const packageName = packageNames(d.rounds.map((r: any) => r.run), lang);
  const ranking = (name: string, rows: any[]) => ({ name, columns: [{ key: "name", label: l("เมนู/รายการ", "Item") }, { key: "times", label: l("ครั้ง", "Times") }, { key: "qty", label: l("จำนวน", "Qty") }, { key: "unit", label: l("หน่วย", "Unit") }, { key: "value", label: l("มูลค่าที่ทราบ", "Known value") }], rows: rows.map(r => ({ name: r.name, times: r.times, qty: r.qty, unit: r.unit, value: summed(r.value, lang) })), includeWhenEmpty: true });
  return {
    title: l("รายงานบุฟเฟต์", "Buffet report"), subtitle: `${d.period.from} – ${d.period.to}`,
    meta: [{ label: l("ข้อควรทราบ", "Notes"), value: issueText(d.issues, lang) || "-" }, { label: l("ยอดขายที่ไม่ผูกรอบ (ไม่รวมในตาราง)", "Sales without a round (not in the tables)"), value: `${d.unlinkedSales.heads} ${l("คน", "guests")} · ${summed(d.unlinkedSales.revenue, lang)}` },
      { label: l("หลักการ", "Basis"), value: l("นับตามวันที่ให้บริการ · รอบ = ครบ/ทั้งหมด · แผนเป็นประมาณการ ไม่รวมในผลจริง", "By service date. Rounds = complete/all. Plan figures are estimates and never part of actual results.") }],
    sheets: [
      { name: l("รวมและรายวัน", "Total and daily"), columns: cols(l("วันที่", "Date")), rows: [row(l("รวม", "Total"), d.totals), ...d.byDay.map((g: any) => row(g.label, g))], includeWhenEmpty: true },
      { name: l("รายเดือน", "By month"), columns: cols(l("เดือน", "Month")), rows: d.byMonth.map((g: any) => row(g.label, g)), includeWhenEmpty: true },
      { name: l("รายสาขา", "By branch"), columns: cols(l("สาขา", "Branch")), rows: d.byBranch.map((g: any) => row(g.label, g)), includeWhenEmpty: true },
      { name: l("แพ็กเกจ", "Packages"), columns: [{ key: "name", label: l("แพ็กเกจ", "Package") }, { key: "guests", label: l("ลูกค้า", "Guests") }, { key: "revenue", label: l("ยอดขาย", "Sales") }, { key: "cost", label: l("ต้นทุนที่ปันส่วน", "Allocated cost") }, { key: "contribution", label: l("กำไรส่วนเกิน", "Contribution") }, { key: "pct", label: "Food Cost %" }], rows: d.byPackage.map((p: any) => ({ name: packageName(p), guests: p.guests, revenue: summed(p.revenue, lang), cost: summed(p.allocatedCost, lang), contribution: v(p.contribution), pct: v(p.foodCostPct) })), includeWhenEmpty: true },
      { name: l("รายรอบ", "Rounds"), columns: [{ key: "date", label: l("วันที่", "Date") }, { key: "branch", label: l("สาขา", "Branch") }, { key: "title", label: l("รอบ", "Round") }, { key: "guests", label: l("ลูกค้า", "Guests") }, { key: "revenue", label: l("ยอดขาย", "Sales") }, { key: "cost", label: l("ต้นทุนจริง", "Actual cost") }, { key: "contribution", label: l("กำไรส่วนเกิน", "Contribution") }, { key: "variance", label: l("ผลต่างจากแผน", "Variance") }, { key: "state", label: l("ข้อมูล", "Data") }, { key: "issues", label: l("สิ่งที่ยังขาด", "What is missing") }], rows: d.rounds.map((r: any) => ({ date: r.run.serviceDate, branch: r.run.locationName, title: r.run.title, guests: r.guests, revenue: v(r.revenue), cost: v(r.cost), contribution: v(r.contribution), variance: r.hasPlan ? v(r.variance) : "-", state: label(r.status), issues: issueText(r.issues, lang) })), includeWhenEmpty: true },
      ranking(l("เติมบ่อย", "Most refilled"), d.refills), ranking(l("เหลือบ่อย", "Most left over"), d.leftovers), ranking(l("ของเสีย", "Waste"), d.waste),
    ],
  };
}

export function buildBuffetPlanDoc(p: Ok<Awaited<ReturnType<typeof getBuffetPlanForExport>>>, lang: BuffetLang): ReportDoc {
  const { l, label, unknown } = words(lang), v = (x: string | null | undefined) => x ?? unknown, r: BuffetPlanResult = p.result;
  return {
    title: l("แผนต้นทุนบุฟเฟต์ (ประมาณการ)", "Buffet cost plan (estimate)"), subtitle: `${p.packageName} · ${p.title} · v${p.version}`,
    meta: [{ label: l("สาขา", "Branch"), value: p.locationName ?? l("ทุกสาขา", "All branches") }, { label: l("สกุลเงิน", "Currency"), value: p.currency }, { label: l("บันทึกเมื่อ", "Saved at"), value: p.savedAt }, { label: l("ข้อมูล", "Data"), value: `${label(r.status)}${r.issues.length ? ` · ${issueText(r.issues, lang)}` : ""}` }, { label: l("สมมติฐาน", "Assumptions"), value: issueText(r.assumptions, lang) }],
    sheets: [
      { name: l("ต่อหัว", "Per guest"), columns: [{ key: "name", label: l("รายการ", "Item") }, { key: "value", label: l("บาท", "Baht") }], rows: [[l("ต้นทุนอาหาร/หัว", "Food cost/guest"), r.perGuest.foodCost], [l("ต้นทุนเครื่องดื่ม/หัว", "Beverage cost/guest"), r.perGuest.beverageCost], [l("ต้นทุนวัตถุดิบรวม/หัว", "Ingredient cost/guest"), r.perGuest.ingredientCost], [l("ต้นทุนผันแปรรวม/หัว", "Total variable cost/guest"), r.perGuest.totalVariableCost], [l("ต้นทุนคงที่/รอบ", "Fixed cost/round"), r.fixedPerRound]].map(([name, value]) => ({ name, value: v(value) })) },
      { name: l("เปรียบเทียบราคา", "Price scenarios"), columns: [{ key: "price", label: l("แบบราคา", "Scenario") }, { key: "guests", label: l("ลูกค้า", "Guests") }, { key: "average", label: l("ราคาเฉลี่ย/หัว", "Average price") }, { key: "revenue", label: l("ยอดขายไม่รวม VAT", "Sales ex VAT") }, { key: "cost", label: l("ต้นทุนรวม", "Total cost") }, { key: "costPer", label: l("ต้นทุนรวม/หัว", "Total cost/guest") }, { key: "pct", label: "Food Cost %" }, { key: "profit", label: l("กำไร/รอบ", "Profit/round") }, { key: "profitPer", label: l("กำไร/หัว", "Profit/guest") }, { key: "breakEven", label: l("จุดคุ้มทุน (คน)", "Break-even (guests)") }],
        rows: r.scenarios.flatMap(s => s.byGuests.map(g => ({ price: s.label, guests: g.guests, average: s.averagePrice, revenue: g.revenueExVat, cost: v(g.totalCost), costPer: g.guests ? v(g.costPerGuest) : "-", pct: v(s.foodCostPct), profit: v(g.profit), profitPer: g.guests ? v(g.profitPerGuest) : "-", breakEven: s.breakEvenStatus === "NEVER" ? l("ไม่คุ้มทุน", "Never") : s.breakEvenGuests ?? unknown }))), includeWhenEmpty: true },
      { name: l("เมนู", "Menu"), columns: [{ key: "name", label: l("เมนู", "Item") }, { key: "section", label: l("กลุ่ม", "Section") }, { key: "portion", label: l("ปริมาณ/คน", "Portion") }, { key: "unit", label: l("หน่วย", "Unit") }, { key: "unitCost", label: l("ต้นทุน/หน่วย", "Unit cost") }, { key: "cost", label: l("ต้นทุน/หัว", "Cost/guest") }, { key: "source", label: l("ที่มา", "Source") }], rows: r.items.map(i => ({ name: i.name, section: label(i.section), portion: i.portionQty, unit: i.unit, unitCost: v(i.unitCost), cost: v(i.costPerGuest), source: `${label(i.costSource)}${i.recipeVersion ? ` v${i.recipeVersion}` : ""}${i.costNote ? ` · ${i.costNote}` : ""}` })), includeWhenEmpty: true },
    ],
  };
}

export async function buffetExportDoc(tenantId: string, actorId: string, args: { type: string; id: string | null; filter: any; lang: BuffetLang }): Promise<{ status: "OK"; doc: ReportDoc; name: string } | { status: string }> {
  if (args.type === "run") {
    const r = await getBuffetRun(tenantId, actorId, args.id ?? "", { seeCost: true, seeSales: true }) as any;
    return r.status === "OK" ? { status: "OK", doc: buildBuffetRunDoc(r, args.lang), name: `buffet-round-${r.run.serviceDate}` } : { status: r.status };
  }
  if (args.type === "plan") {
    const r = await getBuffetPlanForExport(tenantId, actorId, args.id ?? "") as any;
    return r.status === "OK" ? { status: "OK", doc: buildBuffetPlanDoc(r, args.lang), name: `buffet-plan-v${r.version}` } : { status: r.status };
  }
  const r = await buffetReport(tenantId, actorId, args.filter) as any;
  return r.status === "OK" ? { status: "OK", doc: buildBuffetReportDoc(r, args.lang), name: `buffet-report-${r.period.from}-${r.period.to}` } : { status: r.status };
}
