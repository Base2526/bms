export type LaunchCost = { label: string; amount: string | null; source: string; monthOffset: number; endMonthOffset?: number | null; repeat: "ONCE" | "MONTHLY" };
export type RestaurantLaunchInput = {
  startMonth: string;
  horizonMonths: number;
  initialInvestment: string | null;
  workingCapitalTarget: string | null;
  averageTicket: string | null;
  transactionsPerDay: number | null;
  openDaysPerMonth: number | null;
  monthlyGrowthPercent: string | null;
  variableCostPercent: string | null;
  oneTimeCostsReviewed: boolean;
  monthlyCostsReviewed: boolean;
  costs: LaunchCost[];
  otherFlows: Array<LaunchCost & { direction: "INFLOW" | "OUTFLOW" }>;
  assumptionSource: string;
  // Optional dine-in capacity assumptions (business planning extension). Absent on plans saved
  // before them; normalisation omits them when unset so earlier request hashes stay identical.
  seats?: number;
  openHoursPerDay?: string;
  averageDiningMinutes?: number;
  guestsPerTransaction?: string;
};
export type RestaurantLaunchEconomics = {
  status: "COMPLETE" | "INCOMPLETE";
  contributionMarginPercent: string | null;
  openingMonthFixedCosts: string | null;
  breakEvenSalesPerMonth: string | null;
  breakEvenTransactionsPerDay: number | null;
  firstMonthOperatingProfit: string | null;
  lastMonthOperatingProfit: string | null;
  paybackBasis: "ONE_TIME_COSTS" | "INITIAL_INVESTMENT" | null;
  paybackAmount: string | null;
  paybackStatus: "UNKNOWN" | "NO_INVESTMENT" | "WITHIN_HORIZON" | "NOT_WITHIN_HORIZON";
  paybackMonth: number | null;
  seatTurnsPerDay: string | null;
  guestCapacityPerDay: string | null;
  openingUtilisationPercent: string | null;
  peakUtilisationPercent: string | null;
  breakEvenUtilisationPercent: string | null;
  capacityStatus: "UNKNOWN" | "WITHIN_CAPACITY" | "OVER_CAPACITY" | "BREAK_EVEN_OVER_CAPACITY";
  reasons: string[];
};
export type RestaurantLaunchProjection = {
  status: "COMPLETE" | "INCOMPLETE";
  startMonth: string;
  horizonMonths: number;
  startupCostTotal: string | null;
  workingCapitalTarget: string | null;
  months: Array<{
    month: string;
    estimatedSales: string | null;
    estimatedCostOfSales: string | null;
    monthlyCosts: string | null;
    oneTimeCosts: string | null;
    otherInflows: string | null;
    otherOutflows: string | null;
    netCashFlow: string | null;
    openingCash: string | null;
    closingCash: string | null;
    belowWorkingCapitalTarget: boolean | null;
    /** Sales − cost of sales − recurring monthly costs (before one-time costs and other flows). */
    operatingProfit?: string | null;
  }>;
  runwayStatus: "UNKNOWN" | "BELOW_AT_OPEN" | "BELOW_IN_MONTH" | "WITHIN_HORIZON";
  runwayMonths: number | null;
  incompleteReasons: string[];
  economics?: RestaurantLaunchEconomics;
};

const INVALID = (): never => { throw new Error("RESTAURANT_LAUNCH_INVALID_INPUT"); };
const MAX_MINOR = 99_999_999_999_999_999n;
function moneyMinor(value: unknown, nullable = true): bigint | null {
  if (value == null && nullable) return null;
  if (typeof value !== "string" || !/^(?:0|[1-9]\d{0,13})(?:\.\d{1,2})?$/.test(value)) return INVALID();
  const [whole, fraction = ""] = value.split(".");
  const amount = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
  if (amount > MAX_MINOR) return INVALID();
  return amount;
}
function percentBps(value: unknown, min: number, max: number): bigint | null {
  if (value == null) return null;
  if (typeof value !== "string" || !/^-?(?:0|[1-9]\d{0,2})(?:\.\d{1,2})?$/.test(value)) return INVALID();
  const negative = value.startsWith("-");
  const unsigned = negative ? value.slice(1) : value;
  const [whole, fraction = ""] = unsigned.split(".");
  const scaled = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
  const signed = negative ? -scaled : scaled;
  if (signed < BigInt(min * 100) || signed > BigInt(max * 100)) return INVALID();
  return signed;
}
function int(value: unknown, min: number, max: number, nullable = true): number | null {
  if (value == null && nullable) return null;
  if (!Number.isSafeInteger(value) || Number(value) < min || Number(value) > max) return INVALID();
  return Number(value);
}
function line(value: unknown, horizon: number, repeatAllowed: boolean): LaunchCost {
  if (!value || typeof value !== "object" || Array.isArray(value)) return INVALID();
  const row = value as Record<string, unknown>;
  const name = typeof row.label === "string" ? row.label.trim() : "";
  const source = typeof row.source === "string" ? row.source.trim() : "";
  const repeat = row.repeat;
  const monthOffset = int(row.monthOffset, 0, horizon - 1, false)!;
  const endMonthOffset = row.endMonthOffset == null ? null : int(row.endMonthOffset, monthOffset, horizon - 1, false);
  if (name.length < 2 || name.length > 100 || !source || source.length > 300 || (repeat !== "ONCE" && repeat !== "MONTHLY") || (!repeatAllowed && repeat !== "ONCE")) return INVALID();
  moneyMinor(row.amount);
  if (repeat === "ONCE" && endMonthOffset != null) return INVALID();
  return { label: name, amount: row.amount == null ? null : String(row.amount), source,
    monthOffset, ...(endMonthOffset == null ? {} : { endMonthOffset }), repeat };
}

export function normalizeRestaurantLaunchInput(value: unknown): RestaurantLaunchInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) return INVALID();
  const row = value as Record<string, unknown>;
  const startMonth = typeof row.startMonth === "string" ? row.startMonth : "";
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(startMonth)) return INVALID();
  const horizonMonths = int(row.horizonMonths, 1, 36, false)!;
  const assumptionSource = typeof row.assumptionSource === "string" ? row.assumptionSource.trim() : "";
  if (!assumptionSource || assumptionSource.length > 500 || typeof row.oneTimeCostsReviewed !== "boolean" || typeof row.monthlyCostsReviewed !== "boolean") return INVALID();
  moneyMinor(row.initialInvestment);
  moneyMinor(row.workingCapitalTarget);
  moneyMinor(row.averageTicket);
  const transactionsPerDay = int(row.transactionsPerDay, 0, 1_000_000);
  const openDaysPerMonth = int(row.openDaysPerMonth, 0, 31);
  const monthlyGrowthPercent = percentBps(row.monthlyGrowthPercent, -99, 100);
  const variableCostPercent = percentBps(row.variableCostPercent, 0, 100);
  if (row.costs != null && !Array.isArray(row.costs)) return INVALID();
  if (row.otherFlows != null && !Array.isArray(row.otherFlows)) return INVALID();
  const costsRaw = (row.costs ?? []) as unknown[];
  const otherRaw = (row.otherFlows ?? []) as unknown[];
  if (costsRaw.length > 100 || otherRaw.length > 100) return INVALID();
  const costs = costsRaw.map(item => line(item, horizonMonths, true));
  const otherFlows = otherRaw.map(item => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return INVALID();
    const flow = item as Record<string, unknown>;
    if (flow.direction !== "INFLOW" && flow.direction !== "OUTFLOW") return INVALID();
    return { ...line(flow, horizonMonths, true), direction: flow.direction as "INFLOW" | "OUTFLOW" };
  });
  const seats = int(row.seats, 1, 10_000);
  const openHours = row.openHoursPerDay == null ? null : decimalHundredths(row.openHoursPerDay, 25n, 2_400n);
  const diningMinutes = int(row.averageDiningMinutes, 5, 600);
  const guestsPerTx = row.guestsPerTransaction == null ? null : decimalHundredths(row.guestsPerTransaction, 1n, 5_000n);
  const labels = [...costs, ...otherFlows].map(item => `${item.label.toLocaleLowerCase()}|${item.monthOffset}|${item.repeat}`);
  if (new Set(labels).size !== labels.length) return INVALID();
  return {
    startMonth, horizonMonths,
    initialInvestment: row.initialInvestment == null ? null : String(row.initialInvestment),
    workingCapitalTarget: row.workingCapitalTarget == null ? null : String(row.workingCapitalTarget),
    averageTicket: row.averageTicket == null ? null : String(row.averageTicket),
    transactionsPerDay, openDaysPerMonth,
    monthlyGrowthPercent: row.monthlyGrowthPercent == null ? null : String(row.monthlyGrowthPercent),
    variableCostPercent: row.variableCostPercent == null ? null : String(row.variableCostPercent),
    oneTimeCostsReviewed: row.oneTimeCostsReviewed,
    monthlyCostsReviewed: row.monthlyCostsReviewed,
    costs, otherFlows, assumptionSource,
    ...(seats == null ? {} : { seats }),
    ...(openHours == null ? {} : { openHoursPerDay: String(row.openHoursPerDay) }),
    ...(diningMinutes == null ? {} : { averageDiningMinutes: diningMinutes }),
    ...(guestsPerTx == null ? {} : { guestsPerTransaction: String(row.guestsPerTransaction) }),
  };
}
/** A positive decimal string with up to 2 places, as hundredths within [min, max]. */
function decimalHundredths(value: unknown, min: bigint, max: bigint): bigint {
  if (typeof value !== "string" || !/^(?:0|[1-9]\d{0,4})(?:\.\d{1,2})?$/.test(value)) return INVALID();
  const [whole, fraction = ""] = value.split(".");
  const scaled = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
  if (scaled < min || scaled > max) return INVALID();
  return scaled;
}

const roundDiv = (numerator: bigint, denominator: bigint) => (numerator * 2n + denominator) / (denominator * 2n);
const formatMoney = (minor: bigint | null) => {
  if (minor == null) return null;
  const size = minor < 0n ? -minor : minor;
  return `${minor < 0n ? "-" : ""}${size / 100n}.${String(size % 100n).padStart(2, "0")}`;
};
const monthAfter = (month: string, offset: number) => {
  const [year, monthNumber] = month.split("-").map(Number);
  const serial = year * 12 + monthNumber - 1 + offset;
  return `${Math.floor(serial / 12)}-${String(serial % 12 + 1).padStart(2, "0")}`;
};
const applies = (item: LaunchCost, month: number) => month >= item.monthOffset && (item.repeat === "ONCE"
  ? month === item.monthOffset : month <= (item.endMonthOffset ?? Number.MAX_SAFE_INTEGER));

export function calculateRestaurantLaunchProjection(value: unknown): RestaurantLaunchProjection {
  const input = normalizeRestaurantLaunchInput(value);
  const reasons = new Set<string>();
  if (input.initialInvestment == null) reasons.add("INITIAL_INVESTMENT_UNKNOWN");
  if (input.workingCapitalTarget == null) reasons.add("WORKING_CAPITAL_TARGET_UNKNOWN");
  if (input.averageTicket == null || input.transactionsPerDay == null || input.openDaysPerMonth == null) reasons.add("SALES_ASSUMPTIONS_INCOMPLETE");
  if (input.monthlyGrowthPercent == null) reasons.add("SALES_GROWTH_UNKNOWN");
  if (input.variableCostPercent == null) reasons.add("VARIABLE_COST_RATE_UNKNOWN");
  if (!input.oneTimeCostsReviewed) reasons.add("ONE_TIME_COSTS_NOT_REVIEWED");
  if (!input.monthlyCostsReviewed) reasons.add("MONTHLY_COSTS_NOT_REVIEWED");
  if (input.costs.some(item => item.amount == null) || input.otherFlows.some(item => item.amount == null)) reasons.add("COST_LINE_AMOUNT_UNKNOWN");
  const initial = moneyMinor(input.initialInvestment);
  const reserve = moneyMinor(input.workingCapitalTarget);
  const averageTicket = moneyMinor(input.averageTicket);
  const growth = percentBps(input.monthlyGrowthPercent, -99, 100);
  const costRate = percentBps(input.variableCostPercent, 0, 100);
  const baseSales = averageTicket != null && input.transactionsPerDay != null && input.openDaysPerMonth != null
    ? averageTicket * BigInt(input.transactionsPerDay) * BigInt(input.openDaysPerMonth) : null;
  const months: RestaurantLaunchProjection["months"] = [];
  let previousClosing: bigint | null = initial;
  let firstBreach: number | null = null;
  let runwayUnknown = initial == null || reserve == null;
  const raw: MonthRaw[] = [];
  if (initial != null && reserve != null && initial < reserve) firstBreach = 0;
  for (let offset = 0; offset < input.horizonMonths; offset++) {
    const sales = baseSales == null || growth == null ? null : roundDiv(baseSales * (10_000n + growth) ** BigInt(offset), 10_000n ** BigInt(offset));
    const cogs = sales == null || costRate == null ? null : roundDiv(sales * costRate, 10_000n);
    const activeCosts = input.costs.filter(item => applies(item, offset));
    const activeRecurring = activeCosts.filter(item => item.repeat === "MONTHLY");
    const activeOneTime = activeCosts.filter(item => item.repeat === "ONCE");
    const recurring = input.monthlyCostsReviewed && activeRecurring.every(item => item.amount != null)
      ? activeRecurring.reduce((total, item) => total + moneyMinor(item.amount, false)!, 0n) : null;
    const oneTime = input.oneTimeCostsReviewed && activeOneTime.every(item => item.amount != null)
      ? activeOneTime.reduce((total, item) => total + moneyMinor(item.amount, false)!, 0n) : null;
    const flowItems = input.otherFlows.filter(item => applies(item, offset));
    const inflows = flowItems.filter(item => item.direction === "INFLOW");
    const outflows = flowItems.filter(item => item.direction === "OUTFLOW");
    const otherInflows = inflows.every(item => item.amount != null) ? inflows.reduce((total, item) => total + moneyMinor(item.amount, false)!, 0n) : null;
    const otherOutflows = outflows.every(item => item.amount != null) ? outflows.reduce((total, item) => total + moneyMinor(item.amount, false)!, 0n) : null;
    const parts = [sales, cogs, recurring, oneTime, otherInflows, otherOutflows];
    const net = parts.every(part => part != null) ? sales! - cogs! - recurring! - oneTime! + otherInflows! - otherOutflows! : null;
    const closing = previousClosing != null && net != null ? previousClosing + net : null;
    if (closing == null) runwayUnknown = true;
    if (firstBreach == null && reserve != null && closing != null && closing < reserve) firstBreach = offset + 1;
    const operating = sales != null && cogs != null && recurring != null ? sales - cogs - recurring : null;
    raw.push({ sales, recurring, oneTime, net, operating });
    months.push({ month: monthAfter(input.startMonth, offset), estimatedSales: formatMoney(sales), estimatedCostOfSales: formatMoney(cogs),
      monthlyCosts: formatMoney(recurring), oneTimeCosts: formatMoney(oneTime), otherInflows: formatMoney(otherInflows), otherOutflows: formatMoney(otherOutflows),
      netCashFlow: formatMoney(net), openingCash: formatMoney(previousClosing), closingCash: formatMoney(closing),
      belowWorkingCapitalTarget: reserve == null || closing == null ? null : closing < reserve, operatingProfit: formatMoney(operating) });
    previousClosing = closing;
  }
  const oneTimeTotal = input.oneTimeCostsReviewed && input.costs.filter(item => item.repeat === "ONCE").every(item => item.amount != null)
    ? input.costs.filter(item => item.repeat === "ONCE").reduce((total, item) => total + moneyMinor(item.amount, false)!, 0n) : null;
  const runwayStatus = reserve == null ? "UNKNOWN" : firstBreach === 0 ? "BELOW_AT_OPEN"
    : firstBreach != null ? "BELOW_IN_MONTH" : runwayUnknown ? "UNKNOWN" : "WITHIN_HORIZON";
  return { status: reasons.size ? "INCOMPLETE" : "COMPLETE", startMonth: input.startMonth, horizonMonths: input.horizonMonths,
    startupCostTotal: formatMoney(oneTimeTotal), workingCapitalTarget: formatMoney(reserve), months, runwayStatus,
    runwayMonths: firstBreach, incompleteReasons: [...reasons].sort(),
    economics: calculateEconomics(input, raw, { averageTicket, costRate, initial, oneTimeTotal, baseSales }) };
}

type MonthRaw = { sales: bigint | null; recurring: bigint | null; oneTime: bigint | null; net: bigint | null; operating: bigint | null };
const formatBps = (bps: bigint | null) => {
  if (bps == null) return null;
  const sign = bps < 0n ? "-" : "";
  const abs = bps < 0n ? -bps : bps;
  return `${sign}${abs / 100n}.${String(abs % 100n).padStart(2, "0")}`;
};
const ceilDiv = (numerator: bigint, denominator: bigint) => (numerator + denominator - 1n) / denominator;

/**
 * Shop-level economics from the same assumptions as the cash projection. Every figure is an
 * estimate from the owner's inputs: unknown inputs give null with a reason, never zero.
 * - Break-even uses the opening month's recurring costs as fixed costs and the variable-cost rate
 *   as the only variable cost (one-time costs and other flows excluded).
 * - Payback is the first month whose cumulative operating cash (net cash flow before one-time
 *   costs) covers the one-time costs, or the initial investment when no one-time cost is listed.
 * - Utilisation = guests needed ÷ seat capacity, where capacity = seats × open minutes ÷ dining minutes.
 */
function calculateEconomics(input: RestaurantLaunchInput, months: MonthRaw[], base: {
  averageTicket: bigint | null; costRate: bigint | null; initial: bigint | null; oneTimeTotal: bigint | null; baseSales: bigint | null;
}): RestaurantLaunchEconomics {
  const reasons = new Set<string>();
  const margin = base.costRate == null ? null : 10_000n - base.costRate;
  const fixed = months[0]?.recurring ?? null;
  if (margin == null) reasons.add("VARIABLE_COST_RATE_UNKNOWN");
  if (fixed == null) reasons.add("MONTHLY_COSTS_UNKNOWN");
  let breakEvenSales: bigint | null = null;
  let breakEvenTx: number | null = null;
  if (margin != null && fixed != null) {
    if (margin <= 0n) reasons.add("NO_CONTRIBUTION_MARGIN");
    else {
      breakEvenSales = ceilDiv(fixed * 10_000n, margin);
      if (base.averageTicket != null && base.averageTicket > 0n && input.openDaysPerMonth) {
        breakEvenTx = Number(ceilDiv(breakEvenSales, base.averageTicket * BigInt(input.openDaysPerMonth)));
      } else reasons.add("SALES_ASSUMPTIONS_INCOMPLETE");
    }
  }

  let paybackBasis: RestaurantLaunchEconomics["paybackBasis"] = null;
  let paybackAmount: bigint | null = null;
  if (base.oneTimeTotal == null) reasons.add("ONE_TIME_COSTS_UNKNOWN");
  else if (base.oneTimeTotal > 0n) { paybackBasis = "ONE_TIME_COSTS"; paybackAmount = base.oneTimeTotal; }
  else if (base.initial != null && base.initial > 0n) { paybackBasis = "INITIAL_INVESTMENT"; paybackAmount = base.initial; }
  let paybackStatus: RestaurantLaunchEconomics["paybackStatus"] = "UNKNOWN";
  let paybackMonth: number | null = null;
  if (base.oneTimeTotal != null && paybackAmount == null) paybackStatus = base.initial == null ? "UNKNOWN" : "NO_INVESTMENT";
  else if (paybackAmount != null) {
    let cumulative = 0n;
    paybackStatus = "NOT_WITHIN_HORIZON";
    for (let index = 0; index < months.length; index++) {
      const { net, oneTime } = months[index];
      if (net == null || oneTime == null) { paybackStatus = "UNKNOWN"; reasons.add("CASH_FLOW_INCOMPLETE"); break; }
      cumulative += net + oneTime;
      if (cumulative >= paybackAmount) { paybackStatus = "WITHIN_HORIZON"; paybackMonth = index + 1; break; }
    }
  }
  if (paybackStatus === "UNKNOWN" && base.initial == null && base.oneTimeTotal === 0n) reasons.add("INITIAL_INVESTMENT_UNKNOWN");

  // Capacity: all four dine-in inputs, or none of the capacity figures.
  const capacityKnown = input.seats != null && input.openHoursPerDay != null && input.averageDiningMinutes != null && input.guestsPerTransaction != null;
  let turns: bigint | null = null; let capacity: bigint | null = null;
  let opening: bigint | null = null; let peak: bigint | null = null; let breakEvenUtil: bigint | null = null;
  if (!capacityKnown) reasons.add("CAPACITY_ASSUMPTIONS_INCOMPLETE");
  else {
    const hours = decimalHundredths(input.openHoursPerDay, 25n, 2_400n);
    const guests = decimalHundredths(input.guestsPerTransaction, 1n, 5_000n);
    const seats = BigInt(input.seats!); const dining = BigInt(input.averageDiningMinutes!);
    // seat-minutes per day = seats × hours100 × 60 / 100; guest-minutes needed = tx × guests100 × dining / 100.
    turns = roundDiv(hours * 60n * 100n, dining * 100n);           // hundredths of a turn per seat
    capacity = roundDiv(seats * hours * 60n * 100n, dining * 100n); // hundredths of a guest per day
    const utilisation = (tx: bigint) => roundDiv(tx * guests * dining * 10_000n, seats * hours * 60n);
    if (input.transactionsPerDay != null) {
      opening = utilisation(BigInt(input.transactionsPerDay));
      const salesPeak = months.reduce<bigint | null>((max, m) => m.sales == null || max == null ? null : m.sales > max ? m.sales : max, 0n);
      peak = salesPeak == null || base.baseSales == null ? null : base.baseSales === 0n ? opening
        : roundDiv(opening * salesPeak, base.baseSales);
    } else reasons.add("SALES_ASSUMPTIONS_INCOMPLETE");
    if (breakEvenTx != null) breakEvenUtil = utilisation(BigInt(breakEvenTx));
  }
  const capacityStatus: RestaurantLaunchEconomics["capacityStatus"] = !capacityKnown ? "UNKNOWN"
    : breakEvenUtil != null && breakEvenUtil > 10_000n ? "BREAK_EVEN_OVER_CAPACITY"
    : peak != null && peak > 10_000n ? "OVER_CAPACITY"
    : opening != null ? "WITHIN_CAPACITY" : "UNKNOWN";

  return {
    status: breakEvenSales != null && paybackStatus !== "UNKNOWN" && capacityStatus !== "UNKNOWN" ? "COMPLETE" : "INCOMPLETE",
    contributionMarginPercent: formatBps(margin),
    openingMonthFixedCosts: formatMoney(fixed),
    breakEvenSalesPerMonth: formatMoney(breakEvenSales),
    breakEvenTransactionsPerDay: breakEvenTx,
    firstMonthOperatingProfit: formatMoney(months[0]?.operating ?? null),
    lastMonthOperatingProfit: formatMoney(months.at(-1)?.operating ?? null),
    paybackBasis, paybackAmount: formatMoney(paybackAmount), paybackStatus, paybackMonth,
    seatTurnsPerDay: formatBps(turns), guestCapacityPerDay: formatBps(capacity),
    openingUtilisationPercent: formatBps(opening), peakUtilisationPercent: formatBps(peak),
    breakEvenUtilisationPercent: formatBps(breakEvenUtil), capacityStatus,
    reasons: [...reasons].sort(),
  };
}

/** Actual figures for one branch over a past period, as the baseline service reads them. */
export type LaunchActuals = {
  periodDays: number;
  salesDays: number;
  orders: number;
  revenueMinor: bigint;
  costOfSalesMinor: bigint | null;
  paidChecks: number;
  guests: number;
  avgTableMinutes: number | null;
  activeSeats: number;
};
export type LaunchInputSuggestion = {
  averageTicket: string | null;
  transactionsPerDay: number | null;
  openDaysPerMonth: number | null;
  variableCostPercent: string | null;
  seats: number | null;
  averageDiningMinutes: number | null;
  guestsPerTransaction: string | null;
  reasons: string[];
};

/**
 * Turns a branch's past figures into planner inputs. Pure and conservative: a figure without
 * evidence stays null with a reason (never zero), and the owner still reviews every value before
 * saving. Variable cost uses cost of sales only — no labour, delivery fees or card fees.
 */
export function suggestLaunchInputFromActuals(actual: LaunchActuals): LaunchInputSuggestion {
  const reasons = new Set<string>();
  const hasSales = actual.orders > 0 && actual.salesDays > 0 && actual.revenueMinor > 0n;
  if (!hasSales) reasons.add("NO_PAID_SALES_IN_PERIOD");
  const averageTicket = hasSales ? formatMoney(roundDiv(actual.revenueMinor, BigInt(actual.orders))) : null;
  const transactionsPerDay = hasSales ? Math.max(1, Math.round(actual.orders / actual.salesDays)) : null;
  const openDaysPerMonth = hasSales && actual.periodDays > 0
    ? Math.min(31, Math.max(1, Math.round(actual.salesDays * 30 / actual.periodDays))) : null;
  let variableCostPercent: string | null = null;
  if (actual.costOfSalesMinor == null) reasons.add("COST_OF_SALES_INCOMPLETE");
  else if (hasSales) {
    const bps = roundDiv(actual.costOfSalesMinor * 10_000n, actual.revenueMinor);
    if (bps > 10_000n) reasons.add("COST_ABOVE_REVENUE");
    else variableCostPercent = formatBps(bps);
  }
  const seats = actual.activeSeats > 0 ? actual.activeSeats : null;
  if (seats == null) reasons.add("NO_ACTIVE_TABLES");
  // Tables left open for days are not dining time: say so instead of suggesting a capped figure.
  const implausibleDining = actual.paidChecks > 0 && actual.avgTableMinutes != null && actual.avgTableMinutes > 600;
  if (implausibleDining) reasons.add("DINING_TIME_IMPLAUSIBLE");
  const averageDiningMinutes = actual.paidChecks > 0 && !implausibleDining && actual.avgTableMinutes != null && actual.avgTableMinutes >= 5
    ? Math.round(actual.avgTableMinutes) : null;
  const guestsPerTransaction = actual.paidChecks > 0 && actual.guests > 0
    ? formatBps(roundDiv(BigInt(actual.guests) * 100n, BigInt(actual.paidChecks))) : null;
  if ((averageDiningMinutes == null && !implausibleDining) || guestsPerTransaction == null) reasons.add("NO_DINE_IN_CHECKS");
  return { averageTicket, transactionsPerDay, openDaysPerMonth, variableCostPercent, seats, averageDiningMinutes,
    guestsPerTransaction: guestsPerTransaction != null && guestsPerTransaction !== "0.00" ? guestsPerTransaction : null,
    reasons: [...reasons].sort() };
}
