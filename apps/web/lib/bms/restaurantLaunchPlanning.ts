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
  }>;
  runwayStatus: "UNKNOWN" | "BELOW_AT_OPEN" | "BELOW_IN_MONTH" | "WITHIN_HORIZON";
  runwayMonths: number | null;
  incompleteReasons: string[];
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
  };
}

const roundDiv = (numerator: bigint, denominator: bigint) => (numerator * 2n + denominator) / (denominator * 2n);
const formatMoney = (minor: bigint | null) => minor == null ? null : `${minor / 100n}.${String(minor % 100n).padStart(2, "0")}`;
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
    months.push({ month: monthAfter(input.startMonth, offset), estimatedSales: formatMoney(sales), estimatedCostOfSales: formatMoney(cogs),
      monthlyCosts: formatMoney(recurring), oneTimeCosts: formatMoney(oneTime), otherInflows: formatMoney(otherInflows), otherOutflows: formatMoney(otherOutflows),
      netCashFlow: formatMoney(net), openingCash: formatMoney(previousClosing), closingCash: formatMoney(closing),
      belowWorkingCapitalTarget: reserve == null || closing == null ? null : closing < reserve });
    previousClosing = closing;
  }
  const oneTimeTotal = input.oneTimeCostsReviewed && input.costs.filter(item => item.repeat === "ONCE").every(item => item.amount != null)
    ? input.costs.filter(item => item.repeat === "ONCE").reduce((total, item) => total + moneyMinor(item.amount, false)!, 0n) : null;
  const runwayStatus = reserve == null ? "UNKNOWN" : firstBreach === 0 ? "BELOW_AT_OPEN"
    : firstBreach != null ? "BELOW_IN_MONTH" : runwayUnknown ? "UNKNOWN" : "WITHIN_HORIZON";
  return { status: reasons.size ? "INCOMPLETE" : "COMPLETE", startMonth: input.startMonth, horizonMonths: input.horizonMonths,
    startupCostTotal: formatMoney(oneTimeTotal), workingCapitalTarget: formatMoney(reserve), months, runwayStatus,
    runwayMonths: firstBreach, incompleteReasons: [...reasons].sort() };
}
