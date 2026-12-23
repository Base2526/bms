// Pure payroll calculation (no DB, no clock). Money is exact BigInt minor units and every
// component is rounded half-up once per employee, after minutes are summed per category,
// so re-running the same inputs always produces the same figures.
//
// Rule semantics (all multipliers are basis points of the employee's hourly equivalent):
// - DAILY basis:   hourly = daily rate / standard hours. Workday regular minutes earn the
//                  daily rate pro rata; holiday regular minutes earn holidayWorkDailyBps.
// - MONTHLY basis: hourly = monthly rate / monthlyDivisorDays / standard hours. The monthly
//                  rate is paid once for the month; holiday regular minutes earn an extra
//                  holidayWorkMonthlyBps on top of it.
// - Minutes beyond the standard day are OT, counted over the whole work date in time order, so a
//   split shift earns OT too: workdayOtBps on a workday, holidayOtBps on a holiday. When otRequiresApproval is on, OT on an entry without approval is reported as
//   unapproved and is not paid.
// The defaults a shop types are its own policy. BMS does not certify them as compliant
// with any labour law; a responsible person approves the rule set before use.

export type PayBasis = "DAILY" | "MONTHLY";
export type PayrollRules = {
  standardMinutesPerDay: number;
  monthlyDivisorDays: number;
  workdayOtBps: number;
  holidayWorkMonthlyBps: number;
  holidayWorkDailyBps: number;
  holidayOtBps: number;
  otRequiresApproval: boolean;
};
export type PayrollRate = { userId: string; locationId: string; payBasis: PayBasis; rateMinor: string; effectiveFrom: string };
export type PayrollEntry = {
  id: string; userId: string; locationId: string; workDate: string; startedAt: string; endedAt: string;
  breakMinutes: number; dayType: "WORKDAY" | "HOLIDAY"; otApproved: boolean; status: "RECORDED" | "CONFIRMED";
  /** The shop calendar lists this date as a holiday now; the entry may have been saved before that. */
  calendarHoliday?: boolean;
};
export type PayrollInput = {
  periodMonth: string;
  locationId: string | null;
  rules: PayrollRules;
  employees: Array<{ userId: string; name: string }>;
  rates: PayrollRate[];
  entries: PayrollEntry[];
};
export type PayrollIssue = "NO_RATE" | "RATE_CHANGED_IN_PERIOD" | "UNCONFIRMED_ENTRIES" | "OT_NOT_APPROVED" | "INVALID_ENTRY_TIME" | "NO_TIME_RECORDED" | "HOLIDAY_PAID_AS_WORKDAY";
export const BLOCKING_PAYROLL_ISSUES: readonly PayrollIssue[] = ["NO_RATE", "RATE_CHANGED_IN_PERIOD", "UNCONFIRMED_ENTRIES", "INVALID_ENTRY_TIME"];
export type PayrollLine = {
  userId: string; name: string; locationId: string | null; payBasis: PayBasis | null; rateMinor: string | null;
  confirmedEntries: number; unconfirmedEntries: number;
  regularMinutes: number; workdayOtMinutes: number; holidayMinutes: number; holidayOtMinutes: number; unapprovedOtMinutes: number;
  baseMinor: string | null; workdayOtMinor: string | null; holidayMinor: string | null; holidayOtMinor: string | null; grossMinor: string | null;
  issues: PayrollIssue[];
};
export type PayrollResult = {
  periodMonth: string; periodStart: string; periodEnd: string; locationId: string | null;
  lines: PayrollLine[]; grossMinor: string; blockingIssueCount: number;
  totals: { regularMinutes: number; workdayOtMinutes: number; holidayMinutes: number; holidayOtMinutes: number; unapprovedOtMinutes: number };
};

const INVALID = (): never => { throw new Error("PAYROLL_INVALID_INPUT"); };
const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const MONEY_MINOR = /^[1-9]\d{0,10}$/;

export function payrollPeriod(periodMonth: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(periodMonth)) return INVALID();
  const [year, month] = periodMonth.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { periodStart: `${periodMonth}-01`, periodEnd: `${periodMonth}-${String(lastDay).padStart(2, "0")}` };
}

export function normalizePayrollRules(value: unknown): PayrollRules {
  if (!value || typeof value !== "object" || Array.isArray(value)) return INVALID();
  const row = value as Record<string, unknown>;
  const int = (key: string, min: number, max: number) => {
    const v = row[key];
    if (!Number.isSafeInteger(v) || Number(v) < min || Number(v) > max) return INVALID();
    return Number(v);
  };
  if (typeof row.otRequiresApproval !== "boolean") return INVALID();
  return {
    standardMinutesPerDay: int("standardMinutesPerDay", 60, 720),
    monthlyDivisorDays: int("monthlyDivisorDays", 20, 31),
    workdayOtBps: int("workdayOtBps", 10000, 50000),
    holidayWorkMonthlyBps: int("holidayWorkMonthlyBps", 0, 50000),
    holidayWorkDailyBps: int("holidayWorkDailyBps", 10000, 50000),
    holidayOtBps: int("holidayOtBps", 10000, 50000),
    otRequiresApproval: row.otRequiresApproval,
  };
}

/** Minutes worked on one entry, or null when the times cannot be trusted. */
export function entryWorkedMinutes(entry: Pick<PayrollEntry, "startedAt" | "endedAt" | "breakMinutes">): number | null {
  const start = Date.parse(entry.startedAt), end = Date.parse(entry.endedAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || end - start > 86_400_000) return null;
  if (!Number.isSafeInteger(entry.breakMinutes) || entry.breakMinutes < 0) return null;
  const minutes = Math.floor((end - start) / 60_000) - entry.breakMinutes;
  return minutes < 0 ? null : minutes;
}

// amount = numerator / denominator, half-up. Inputs are non-negative.
const roundDiv = (numerator: bigint, denominator: bigint) => (numerator * 2n + denominator) / (denominator * 2n);
const text = (value: bigint | null) => value == null ? null : value.toString();

export function calculatePayroll(input: PayrollInput): PayrollResult {
  const rules = normalizePayrollRules(input.rules);
  const { periodStart, periodEnd } = payrollPeriod(input.periodMonth);
  const std = BigInt(rules.standardMinutesPerDay);
  const divisor = BigInt(rules.monthlyDivisorDays);
  const inScope = (locationId: string) => input.locationId == null || locationId === input.locationId;
  const names = new Map(input.employees.map(e => [e.userId, e.name]));
  for (const rate of input.rates) {
    if (!DATE.test(rate.effectiveFrom) || !MONEY_MINOR.test(rate.rateMinor) || (rate.payBasis !== "DAILY" && rate.payBasis !== "MONTHLY")) INVALID();
  }
  for (const entry of input.entries) if (!DATE.test(entry.workDate)) INVALID();

  const entries = input.entries.filter(e => e.workDate >= periodStart && e.workDate <= periodEnd && inScope(e.locationId));
  const ratesByUser = new Map<string, PayrollRate[]>();
  for (const rate of [...input.rates].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom))) {
    ratesByUser.set(rate.userId, [...(ratesByUser.get(rate.userId) ?? []), rate]);
  }
  const activeAt = (userId: string, day: string) => (ratesByUser.get(userId) ?? []).filter(r => r.effectiveFrom <= day).at(-1) ?? null;

  // Who belongs on this run: anyone with an in-scope entry, plus monthly staff whose
  // active rate at the period start is homed in scope (they are owed the month regardless).
  const userIds = new Set(entries.map(e => e.userId));
  for (const [userId] of ratesByUser) {
    const rate = activeAt(userId, periodEnd);
    if (rate?.payBasis === "MONTHLY" && inScope(rate.locationId)) userIds.add(userId);
  }

  const lines: PayrollLine[] = [];
  for (const userId of [...userIds].sort((a, b) => (names.get(a) ?? a).localeCompare(names.get(b) ?? b) || a.localeCompare(b))) {
    const issues = new Set<PayrollIssue>();
    const mine = entries.filter(e => e.userId === userId);
    const confirmed = mine.filter(e => e.status === "CONFIRMED");
    const unconfirmed = mine.length - confirmed.length;
    if (unconfirmed) issues.add("UNCONFIRMED_ENTRIES");
    const startRate = activeAt(userId, periodStart);
    const endRate = activeAt(userId, periodEnd);
    const rate = endRate;
    if (!rate) issues.add("NO_RATE");
    else if (!startRate || startRate.effectiveFrom !== rate.effectiveFrom) {
      // A rate that starts after day 1 is fine only for a brand-new employee with no earlier rate
      // and no entries before it; anything else needs a human to split the month.
      const startsMidMonth = rate.effectiveFrom > periodStart;
      const workedBefore = mine.some(e => e.workDate < rate.effectiveFrom);
      if (startRate || (startsMidMonth && (workedBefore || rate.payBasis === "MONTHLY"))) issues.add("RATE_CHANGED_IN_PERIOD");
    }
    let regular = 0, workdayOt = 0, holiday = 0, holidayOt = 0, unapproved = 0;
    const workedOnDay = new Map<string, number>();
    for (const entry of [...confirmed].sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt) || a.id.localeCompare(b.id))) {
      if (entry.calendarHoliday && entry.dayType === "WORKDAY") issues.add("HOLIDAY_PAID_AS_WORKDAY");
      const worked = entryWorkedMinutes(entry);
      if (worked == null) { issues.add("INVALID_ENTRY_TIME"); continue; }
      const earlier = workedOnDay.get(entry.workDate) ?? 0;
      workedOnDay.set(entry.workDate, earlier + worked);
      const reg = Math.min(worked, Math.max(0, rules.standardMinutesPerDay - earlier));
      const over = worked - reg;
      const paidOver = rules.otRequiresApproval && !entry.otApproved ? 0 : over;
      if (over > paidOver) { unapproved += over - paidOver; issues.add("OT_NOT_APPROVED"); }
      if (entry.dayType === "HOLIDAY") { holiday += reg; holidayOt += paidOver; }
      else { regular += reg; workdayOt += paidOver; }
    }
    // A monthly salary is still owed, but a person who already left looks exactly like this: ask.
    if (rate?.payBasis === "MONTHLY" && inScope(rate.locationId) && !mine.length) issues.add("NO_TIME_RECORDED");
    let base: bigint | null = null, otAmount: bigint | null = null, holidayAmount: bigint | null = null, holidayOtAmount: bigint | null = null;
    if (rate) {
      const r = BigInt(rate.rateMinor);
      // hourly-equivalent per minute = r / perMinuteDenominator
      const perMinuteDenominator = rate.payBasis === "DAILY" ? std : divisor * std;
      const pay = (minutes: number, bps: number) => roundDiv(r * BigInt(minutes) * BigInt(bps), perMinuteDenominator * 10_000n);
      // A monthly salary is paid once, on the run that covers the employee's home branch;
      // a branch run elsewhere pays only the time worked there.
      base = rate.payBasis === "MONTHLY" ? (inScope(rate.locationId) ? r : 0n) : roundDiv(r * BigInt(regular), std);
      otAmount = pay(workdayOt, rules.workdayOtBps);
      holidayAmount = pay(holiday, rate.payBasis === "MONTHLY" ? rules.holidayWorkMonthlyBps : rules.holidayWorkDailyBps);
      holidayOtAmount = pay(holidayOt, rules.holidayOtBps);
    }
    const gross = base == null ? null : base + otAmount! + holidayAmount! + holidayOtAmount!;
    lines.push({
      userId, name: names.get(userId) ?? userId, locationId: rate?.locationId ?? null, payBasis: rate?.payBasis ?? null,
      rateMinor: rate?.rateMinor ?? null, confirmedEntries: confirmed.length, unconfirmedEntries: unconfirmed,
      regularMinutes: regular, workdayOtMinutes: workdayOt, holidayMinutes: holiday, holidayOtMinutes: holidayOt, unapprovedOtMinutes: unapproved,
      baseMinor: text(base), workdayOtMinor: text(otAmount), holidayMinor: text(holidayAmount), holidayOtMinor: text(holidayOtAmount),
      grossMinor: text(gross), issues: [...issues].sort(),
    });
  }
  const sum = (pick: (line: PayrollLine) => number) => lines.reduce((total, line) => total + pick(line), 0);
  return {
    periodMonth: input.periodMonth, periodStart, periodEnd, locationId: input.locationId, lines,
    grossMinor: lines.reduce((total, line) => total + BigInt(line.grossMinor ?? "0"), 0n).toString(),
    blockingIssueCount: lines.reduce((total, line) => total + line.issues.filter(i => BLOCKING_PAYROLL_ISSUES.includes(i)).length, 0),
    totals: { regularMinutes: sum(l => l.regularMinutes), workdayOtMinutes: sum(l => l.workdayOtMinutes),
      holidayMinutes: sum(l => l.holidayMinutes), holidayOtMinutes: sum(l => l.holidayOtMinutes), unapprovedOtMinutes: sum(l => l.unapprovedOtMinutes) },
  };
}

export type PayrollBranchSummary = {
  locationId: string | null; employees: number; employeesWithoutRate: number;
  regularMinutes: number; workdayOtMinutes: number; holidayMinutes: number; holidayOtMinutes: number; unapprovedOtMinutes: number;
  grossMinor: string;
};

/**
 * Groups a run's lines by each employee's home branch (the branch on their pay rate). Employees
 * who worked shifts at another branch still count once, under their home branch; money is exact
 * BigInt minor units and a line without a rate adds nothing to gross but is counted separately.
 */
export function summarizePayrollByBranch(result: Pick<PayrollResult, "lines">): PayrollBranchSummary[] {
  const groups = new Map<string, PayrollBranchSummary & { gross: bigint }>();
  for (const line of result.lines) {
    const key = line.locationId ?? "";
    const row = groups.get(key) ?? { locationId: line.locationId, employees: 0, employeesWithoutRate: 0, regularMinutes: 0,
      workdayOtMinutes: 0, holidayMinutes: 0, holidayOtMinutes: 0, unapprovedOtMinutes: 0, grossMinor: "0", gross: 0n };
    row.employees += 1;
    if (line.grossMinor == null) row.employeesWithoutRate += 1; else row.gross += BigInt(line.grossMinor);
    row.regularMinutes += line.regularMinutes; row.workdayOtMinutes += line.workdayOtMinutes;
    row.holidayMinutes += line.holidayMinutes; row.holidayOtMinutes += line.holidayOtMinutes;
    row.unapprovedOtMinutes += line.unapprovedOtMinutes;
    groups.set(key, row);
  }
  return [...groups.values()]
    // Branches in a stable order; employees with no home branch always last.
    .sort((a, b) => a.locationId === b.locationId ? 0 : a.locationId == null ? 1 : b.locationId == null ? -1 : a.locationId < b.locationId ? -1 : 1)
    .map(({ gross, ...row }) => ({ ...row, grossMinor: gross.toString() }));
}

export const formatMinor = (minor: string | null) => {
  if (minor == null) return null;
  const value = BigInt(minor);
  const negative = value < 0n, abs = negative ? -value : value;
  return `${negative ? "-" : ""}${abs / 100n}.${String(abs % 100n).padStart(2, "0")}`;
};
