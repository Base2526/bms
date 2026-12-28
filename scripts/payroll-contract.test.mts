// Pure payroll calculation contract (no DB). Run: node scripts/run-contract-tests.mjs pure payroll-contract
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { calculatePayroll, entryWorkedMinutes, normalizePayrollRules, payrollPeriod, summarizePayrollByBranch, type PayrollInput, type PayrollLine } from "../apps/web/lib/bms/payrollCalc.ts";
import { buildPayrollReportDoc } from "../apps/web/lib/bms/payrollExport.ts";

const A = "00000000-0000-4000-8000-00000000000a", B = "00000000-0000-4000-8000-00000000000b";
const L1 = "00000000-0000-4000-8000-000000000001", L2 = "00000000-0000-4000-8000-000000000002";
const rules = { standardMinutesPerDay: 480, monthlyDivisorDays: 30, workdayOtBps: 15000, holidayWorkMonthlyBps: 10000,
  holidayWorkDailyBps: 20000, holidayOtBps: 30000, otRequiresApproval: true };
let n = 0;
const entry = (patch: Partial<PayrollInput["entries"][number]> = {}) => ({ id: `e${++n}`, userId: A, locationId: L1, workDate: "2027-01-04",
  startedAt: "2027-01-04T02:00:00.000Z", endedAt: "2027-01-04T11:00:00.000Z", breakMinutes: 60, dayType: "WORKDAY" as const,
  otApproved: false, status: "CONFIRMED" as const, ...patch });
const input = (patch: Partial<PayrollInput> = {}): PayrollInput => ({ periodMonth: "2027-01", locationId: null, rules,
  employees: [{ userId: A, name: "Ann" }, { userId: B, name: "Bee" }],
  rates: [{ userId: A, locationId: L1, payBasis: "DAILY", rateMinor: "40000", effectiveFrom: "2026-12-01" }],
  entries: [entry()], ...patch });

test("period is a whole calendar month, leap years included", () => {
  assert.deepEqual(payrollPeriod("2028-02"), { periodStart: "2028-02-01", periodEnd: "2028-02-29" });
  assert.throws(() => payrollPeriod("2028-13"));
});

test("worked minutes subtract the break and refuse untrustworthy times", () => {
  assert.equal(entryWorkedMinutes(entry()), 480);
  assert.equal(entryWorkedMinutes(entry({ breakMinutes: 600 })), null);
  assert.equal(entryWorkedMinutes(entry({ endedAt: "2027-01-04T01:00:00.000Z" })), null);
  assert.equal(entryWorkedMinutes(entry({ endedAt: "2027-01-05T03:00:00.000Z" })), null);
});

test("daily staff earn the daily rate pro rata; one standard day pays exactly one day", () => {
  const result = calculatePayroll(input());
  const ann = result.lines.find(l => l.userId === A)!;
  assert.equal(ann.regularMinutes, 480);
  assert.equal(ann.baseMinor, "40000");
  assert.equal(ann.grossMinor, "40000");
  assert.equal(result.grossMinor, "40000");
  assert.equal(result.blockingIssueCount, 0);
  const half = calculatePayroll(input({ entries: [entry({ endedAt: "2027-01-04T07:00:00.000Z" })] }));
  assert.equal(half.lines[0].baseMinor, "20000");
});

test("OT is paid only when approved when the rule requires approval", () => {
  const long = { endedAt: "2027-01-04T12:00:00.000Z" }; // 10h span - 1h break = 9h → 60 min OT
  const unapproved = calculatePayroll(input({ entries: [entry(long)] })).lines[0];
  assert.equal(unapproved.workdayOtMinutes, 0);
  assert.equal(unapproved.unapprovedOtMinutes, 60);
  assert.equal(unapproved.workdayOtMinor, "0");
  assert.deepEqual(unapproved.issues, ["OT_NOT_APPROVED"]);
  const approved = calculatePayroll(input({ entries: [entry({ ...long, otApproved: true })] })).lines[0];
  // hourly 400/8 = 50.00 → 1h × 1.5 = 75.00
  assert.equal(approved.workdayOtMinor, "7500");
  assert.equal(approved.grossMinor, "47500");
  const free = calculatePayroll(input({ rules: { ...rules, otRequiresApproval: false }, entries: [entry(long)] })).lines[0];
  assert.equal(free.workdayOtMinor, "7500");
});

test("holiday rates differ for daily and monthly staff and holiday OT uses its own multiplier", () => {
  const holiday = entry({ dayType: "HOLIDAY", endedAt: "2027-01-04T12:00:00.000Z", otApproved: true });
  const daily = calculatePayroll(input({ entries: [holiday] })).lines[0];
  assert.equal(daily.baseMinor, "0");
  assert.equal(daily.holidayMinor, "80000");   // 8h × 50 × 2.0
  assert.equal(daily.holidayOtMinor, "15000"); // 1h × 50 × 3.0
  const monthly = calculatePayroll(input({
    rates: [{ userId: A, locationId: L1, payBasis: "MONTHLY", rateMinor: "1500000", effectiveFrom: "2026-12-01" }], entries: [holiday] })).lines[0];
  // hourly 15000/30/8 = 62.50 → holiday extra 8h × 62.50 × 1.0 = 500.00; OT 1h × 62.50 × 3 = 187.50
  assert.equal(monthly.baseMinor, "1500000");
  assert.equal(monthly.holidayMinor, "50000");
  assert.equal(monthly.holidayOtMinor, "18750");
  assert.equal(monthly.grossMinor, "1568750");
});

test("monthly staff are owed the month without entries, once, on the home-branch run", () => {
  const rates = [{ userId: B, locationId: L2, payBasis: "MONTHLY" as const, rateMinor: "1200000", effectiveFrom: "2026-01-01" }];
  const all = calculatePayroll(input({ rates, entries: [] }));
  assert.equal(all.lines[0].userId, B);
  assert.equal(all.lines[0].baseMinor, "1200000");
  const home = calculatePayroll(input({ rates, entries: [], locationId: L2 }));
  assert.equal(home.lines[0].baseMinor, "1200000");
  const elsewhere = calculatePayroll(input({ rates, locationId: L1, entries: [entry({ userId: B, otApproved: true, endedAt: "2027-01-04T12:00:00.000Z" })] }));
  assert.equal(elsewhere.lines[0].baseMinor, "0");
  assert.equal(elsewhere.lines[0].workdayOtMinor, "7500"); // 12000/30/8 = 50/h → 1h × 1.5
});

test("blocking issues: unconfirmed time, no rate, mid-month rate change", () => {
  const unconfirmed = calculatePayroll(input({ entries: [entry({ status: "RECORDED" })] }));
  assert.deepEqual(unconfirmed.lines[0].issues, ["UNCONFIRMED_ENTRIES"]);
  assert.equal(unconfirmed.lines[0].regularMinutes, 0);
  assert.equal(unconfirmed.blockingIssueCount, 1);
  const noRate = calculatePayroll(input({ entries: [entry({ userId: B })] }));
  const bee = noRate.lines.find(l => l.userId === B)!;
  assert.deepEqual(bee.issues, ["NO_RATE"]);
  assert.equal(bee.grossMinor, null);
  assert.equal(noRate.grossMinor, "0");
  const changed = calculatePayroll(input({ rates: [...input().rates, { userId: A, locationId: L1, payBasis: "DAILY", rateMinor: "45000", effectiveFrom: "2027-01-15" }] }));
  assert.deepEqual(changed.lines[0].issues, ["RATE_CHANGED_IN_PERIOD"]);
  const newHire = calculatePayroll(input({ rates: [{ userId: A, locationId: L1, payBasis: "DAILY", rateMinor: "40000", effectiveFrom: "2027-01-04" }] }));
  assert.deepEqual(newHire.lines[0].issues, []);
});

test("entries outside the month or the branch scope are ignored", () => {
  const result = calculatePayroll(input({ locationId: L2, entries: [entry(), entry({ workDate: "2027-02-01" })] }));
  assert.equal(result.lines.length, 0);
});

test("rule normalisation rejects out-of-range or missing settings", () => {
  assert.throws(() => normalizePayrollRules({ ...rules, workdayOtBps: 9000 }));
  assert.throws(() => normalizePayrollRules({ ...rules, otRequiresApproval: "yes" }));
  assert.throws(() => normalizePayrollRules({ ...rules, standardMinutesPerDay: 1.5 }));
});

test("export doc labels drafts and says it is gross only", () => {
  const result = calculatePayroll(input());
  const doc = buildPayrollReportDoc({ run: { id: "r", periodMonth: "2027-01", status: "DRAFT", currency: "THB", approvedAt: null, approvalNote: null, result },
    ruleSet: { version: 1, title: "Shop rules", reviewNote: "Checked", ...rules }, locationName: null, locationNames: { [L1]: "Main" }, language: "en" });
  assert.match(doc.title, /DRAFT/);
  assert.ok(doc.meta.some(m => /Gross earnings only/.test(m.value)));
  assert.equal(doc.sheets[0].rows[0].gross, "400.00");
  assert.equal(doc.sheets[0].rows[0].branch, "Main");
});

test("branch summary groups by home branch with exact totals and counts employees without a rate", () => {
  const line = (over: Partial<PayrollLine>): PayrollLine => ({ userId: "u", name: "n", locationId: L1, payBasis: "DAILY", rateMinor: "50000",
    confirmedEntries: 1, unconfirmedEntries: 0, regularMinutes: 480, workdayOtMinutes: 60, holidayMinutes: 0, holidayOtMinutes: 0,
    unapprovedOtMinutes: 0, baseMinor: "50000", workdayOtMinor: "9375", holidayMinor: "0", holidayOtMinor: "0", grossMinor: "59375", issues: [], ...over });
  const rows = summarizePayrollByBranch({ lines: [
    line({ userId: "a", grossMinor: "99999999999" }), line({ userId: "b", grossMinor: "1" }),
    line({ userId: "c", locationId: L2, grossMinor: null, rateMinor: null, payBasis: null }),
    line({ userId: "d", locationId: null, grossMinor: "250", regularMinutes: 30, workdayOtMinutes: 0 }),
  ] });
  assert.deepEqual(rows.map(r => [r.locationId, r.employees, r.employeesWithoutRate, r.grossMinor, r.regularMinutes, r.workdayOtMinutes]), [
    [L1, 2, 0, "100000000000", 960, 120],
    [L2, 1, 1, "0", 480, 60],
    [null, 1, 0, "250", 30, 0],
  ]);
  const result = calculatePayroll(input());
  const doc = buildPayrollReportDoc({ run: { id: "r", periodMonth: "2027-01", status: "APPROVED", currency: "THB", approvedAt: "x", approvalNote: null, result },
    ruleSet: { version: 1, title: "Shop rules", reviewNote: "Checked", ...rules }, locationName: null, locationNames: { [L1]: "Main" }, language: "th" });
  assert.equal(doc.sheets[1].name, "รายสาขา");
  const total = doc.sheets[1].rows.reduce((sum, r) => sum + BigInt(String(r.gross).replace(".", "")), 0n);
  assert.equal(`${total / 100n}.${String(total % 100n).padStart(2, "0")}`, doc.sheets[0].footer![0][14]);
});

test("schema keeps rosters separate from confirmed work and forbids self-confirmation", () => {
  const sql = readFileSync(new URL("../db/migrations/10.174__bms_payroll.sql", import.meta.url), "utf8");
  assert.match(sql, /confirmed_by <> user_id/);
  assert.match(sql, /bms_payroll_time_entries_roster_live/);
  assert.match(sql, /bms_payroll_runs_live_scope/);
  assert.match(sql, /FORCE ROW LEVEL SECURITY/);
  assert.doesNotMatch(sql, /COALESCE\(current_setting/);
  assert.doesNotMatch(sql, /INSERT INTO bms_role_permissions/);
  const service = readFileSync(new URL("../apps/web/lib/bms/payroll.ts", import.meta.url), "utf8");
  assert.match(service, /SELF_CONFIRMATION_FORBIDDEN/);
  assert.match(service, /SECOND_APPROVER_REQUIRED/);
  assert.match(service, /RECOMPUTE_REQUIRED/);
  assert.match(service, /OVERLAPPING_RUN_SCOPE/);
});

test("OT counts the whole work day, so a split shift is not paid as two short days", () => {
  const morning = entry({ startedAt: "2027-01-04T01:00:00.000Z", endedAt: "2027-01-04T06:00:00.000Z", breakMinutes: 0 });
  const evening = entry({ startedAt: "2027-01-04T10:00:00.000Z", endedAt: "2027-01-04T15:00:00.000Z", breakMinutes: 0, otApproved: true });
  for (const entries of [[morning, evening], [evening, morning]]) {
    const line = calculatePayroll(input({ entries })).lines[0];
    assert.equal(line.regularMinutes, 480);
    assert.equal(line.workdayOtMinutes, 120);
    assert.equal(line.grossMinor, "55000"); // 400 + 2h x 50 x 1.5
  }
  const refused = calculatePayroll(input({ entries: [morning, { ...evening, otApproved: false }] })).lines[0];
  assert.equal(refused.unapprovedOtMinutes, 120);
  assert.deepEqual(refused.issues, ["OT_NOT_APPROVED"]);
  const nextDay = calculatePayroll(input({ entries: [morning, { ...evening, workDate: "2027-01-05",
    startedAt: "2027-01-05T10:00:00.000Z", endedAt: "2027-01-05T15:00:00.000Z" }] })).lines[0];
  assert.equal(nextDay.workdayOtMinutes, 0);
});

test("a monthly salary with no work time in the month asks for a check, without blocking the run", () => {
  const rates = [{ userId: B, locationId: L2, payBasis: "MONTHLY" as const, rateMinor: "1200000", effectiveFrom: "2026-01-01" }];
  const silent = calculatePayroll(input({ rates, entries: [] }));
  assert.deepEqual(silent.lines[0].issues, ["NO_TIME_RECORDED"]);
  assert.equal(silent.blockingIssueCount, 0);
  assert.equal(silent.lines[0].grossMinor, "1200000");
  const worked = calculatePayroll(input({ rates, entries: [entry({ userId: B, locationId: L2 })] }));
  assert.deepEqual(worked.lines[0].issues, []);
});
