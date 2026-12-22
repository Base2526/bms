// Payroll run → shared ReportDoc, so XLSX and PDF cannot disagree on columns.
import type { ReportDoc } from "./documentGenerator";
import { formatMinor, summarizePayrollByBranch, type PayrollResult } from "./payrollCalc";
import { payrollLabel } from "./payrollLabels";

const hours = (minutes: number) => (minutes / 60).toFixed(2);
const bps = (value: number) => `${(value / 10000).toFixed(2)}x`;

export function buildPayrollReportDoc(args: {
  run: { id: string; periodMonth: string; status: string; currency: string; approvedAt: string | null; approvalNote: string | null; result: PayrollResult };
  ruleSet: { version: number; title: string; standardMinutesPerDay: number; monthlyDivisorDays: number; workdayOtBps: number;
    holidayWorkMonthlyBps: number; holidayWorkDailyBps: number; holidayOtBps: number; otRequiresApproval: boolean; reviewNote: string | null };
  locationName: string | null; locationNames: Record<string, string>; language: "th" | "en";
}): ReportDoc {
  const en = args.language === "en";
  const l = (th: string, english: string) => en ? english : th;
  const { run, ruleSet } = args;
  const money = (minor: string | null) => minor == null ? l("ไม่มีอัตรา", "No rate") : formatMinor(minor)!;
  const draft = run.status !== "APPROVED";
  return {
    title: `${l("สรุปเงินเดือนและ OT", "Payroll & OT summary")}${draft ? ` (${l("ร่าง ยังไม่อนุมัติ", "DRAFT, not approved")})` : ""}`,
    subtitle: `${run.periodMonth} · ${args.locationName ?? l("ทุกสาขา", "All branches")}`,
    meta: [
      { label: l("สถานะ", "Status"), value: payrollLabel(run.status, args.language) },
      { label: l("สกุลเงิน", "Currency"), value: run.currency },
      { label: l("ยอดรวมก่อนหัก", "Gross total"), value: formatMinor(run.result.grossMinor) ?? "0.00" },
      { label: l("ชุดกฎค่าจ้าง", "Wage rule set"), value: `v${ruleSet.version} ${ruleSet.title}` },
      { label: l("ชั่วโมงมาตรฐาน/วัน", "Standard hours/day"), value: hours(ruleSet.standardMinutesPerDay) },
      { label: l("ตัวหารรายเดือน (วัน)", "Monthly divisor (days)"), value: String(ruleSet.monthlyDivisorDays) },
      { label: l("OT วันทำงาน", "Workday OT"), value: bps(ruleSet.workdayOtBps) },
      { label: l("ทำงานวันหยุด (รายเดือน, ส่วนเพิ่ม)", "Holiday work (monthly, extra)"), value: bps(ruleSet.holidayWorkMonthlyBps) },
      { label: l("ทำงานวันหยุด (รายวัน)", "Holiday work (daily)"), value: bps(ruleSet.holidayWorkDailyBps) },
      { label: l("OT วันหยุด", "Holiday OT"), value: bps(ruleSet.holidayOtBps) },
      { label: l("OT ต้องอนุมัติ", "OT requires approval"), value: ruleSet.otRequiresApproval ? l("ใช่", "Yes") : l("ไม่", "No") },
      { label: l("บันทึกผู้ตรวจกฎ", "Rule reviewer note"), value: ruleSet.reviewNote ?? "" },
      { label: l("อนุมัติเมื่อ", "Approved at"), value: run.approvedAt ?? "" },
      { label: l("หมายเหตุอนุมัติ", "Approval note"), value: run.approvalNote ?? "" },
      { label: l("ขอบเขต", "Scope"), value: l(
        "ยอดก่อนหักเท่านั้น ไม่รวมประกันสังคม ภาษีหัก ณ ที่จ่าย เงินกู้ หรือรายการหักอื่น ไม่ใช่สลิปเงินเดือนและไม่ได้โอนเงิน",
        "Gross earnings only. Excludes social security, withholding tax, loans and other deductions. Not a payslip and no money was transferred.") },
    ],
    sheets: [{
      name: l("รายพนักงาน", "By employee"),
      columns: [
        { key: "name", label: l("พนักงาน", "Employee") },
        { key: "branch", label: l("สาขาหลัก", "Home branch") },
        { key: "basis", label: l("ฐานค่าจ้าง", "Pay basis") },
        { key: "rate", label: l("อัตรา", "Rate") },
        { key: "entries", label: l("รายการยืนยัน", "Confirmed entries") },
        { key: "regularHours", label: l("ชม.ปกติ", "Regular h") },
        { key: "otHours", label: l("ชม. OT", "OT h") },
        { key: "holidayHours", label: l("ชม.วันหยุด", "Holiday h") },
        { key: "holidayOtHours", label: l("ชม. OT วันหยุด", "Holiday OT h") },
        { key: "unapprovedOtHours", label: l("OT ไม่อนุมัติ (ไม่จ่าย)", "Unapproved OT h (unpaid)") },
        { key: "base", label: l("ค่าจ้างฐาน", "Base pay") },
        { key: "ot", label: l("ค่า OT", "OT pay") },
        { key: "holiday", label: l("ค่าทำงานวันหยุด", "Holiday pay") },
        { key: "holidayOt", label: l("ค่า OT วันหยุด", "Holiday OT pay") },
        { key: "gross", label: l("รวมก่อนหัก", "Gross") },
        { key: "issues", label: l("ประเด็นตรวจ", "Review issues") },
      ],
      rows: run.result.lines.map(line => ({
        name: line.name, branch: line.locationId ? args.locationNames[line.locationId] ?? line.locationId : "",
        basis: payrollLabel(line.payBasis, args.language), rate: money(line.rateMinor), entries: line.confirmedEntries,
        regularHours: hours(line.regularMinutes), otHours: hours(line.workdayOtMinutes), holidayHours: hours(line.holidayMinutes),
        holidayOtHours: hours(line.holidayOtMinutes), unapprovedOtHours: hours(line.unapprovedOtMinutes),
        base: money(line.baseMinor), ot: money(line.workdayOtMinor), holiday: money(line.holidayMinor), holidayOt: money(line.holidayOtMinor),
        gross: money(line.grossMinor), issues: line.issues.map(i => payrollLabel(i, args.language)).join(", "),
      })),
      footer: [[l("รวม", "Total"), "", "", "", "", hours(run.result.totals.regularMinutes), hours(run.result.totals.workdayOtMinutes),
        hours(run.result.totals.holidayMinutes), hours(run.result.totals.holidayOtMinutes), hours(run.result.totals.unapprovedOtMinutes),
        "", "", "", "", formatMinor(run.result.grossMinor) ?? "0.00", ""]],
      includeWhenEmpty: true,
    }, {
      name: l("รายสาขา", "By branch"),
      columns: [
        { key: "branch", label: l("สาขาหลักของพนักงาน", "Employees' home branch") },
        { key: "employees", label: l("พนักงาน", "Employees") },
        { key: "noRate", label: l("ไม่มีอัตรา", "Without rate") },
        { key: "regularHours", label: l("ชม.ปกติ", "Regular h") },
        { key: "otHours", label: l("ชม. OT", "OT h") },
        { key: "holidayHours", label: l("ชม.วันหยุด", "Holiday h") },
        { key: "holidayOtHours", label: l("ชม. OT วันหยุด", "Holiday OT h") },
        { key: "unapprovedOtHours", label: l("OT ไม่อนุมัติ (ไม่จ่าย)", "Unapproved OT h (unpaid)") },
        { key: "gross", label: l("รวมก่อนหัก", "Gross") },
      ],
      rows: summarizePayrollByBranch(run.result).map(row => ({
        branch: row.locationId ? args.locationNames[row.locationId] ?? row.locationId : l("ไม่ระบุสาขา", "No home branch"),
        employees: row.employees, noRate: row.employeesWithoutRate,
        regularHours: hours(row.regularMinutes), otHours: hours(row.workdayOtMinutes), holidayHours: hours(row.holidayMinutes),
        holidayOtHours: hours(row.holidayOtMinutes), unapprovedOtHours: hours(row.unapprovedOtMinutes), gross: formatMinor(row.grossMinor) ?? "0.00",
      })),
      footer: [[l("รวม", "Total"), String(run.result.lines.length), "", hours(run.result.totals.regularMinutes), hours(run.result.totals.workdayOtMinutes),
        hours(run.result.totals.holidayMinutes), hours(run.result.totals.holidayOtMinutes), hours(run.result.totals.unapprovedOtMinutes),
        formatMinor(run.result.grossMinor) ?? "0.00"]],
      includeWhenEmpty: true,
    }],
  };
}
