// Payroll & OT service (10.174). Gross-earnings preview from CONFIRMED work evidence.
// Rosters (10.93) can seed a RECORDED entry but never prove presence; a different
// person must confirm it. Nothing here posts to expenses, cash, tax or the ledger.
import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { getClient } from "@/lib/db";
import { beginTenantTx } from "./tenant";
import { getStoreProfile } from "./storeProfile";
import { BLOCKING_PAYROLL_ISSUES, calculatePayroll, entryWorkedMinutes, normalizePayrollRules, payrollPeriod,
  type PayrollEntry, type PayrollRate, type PayrollResult, type PayrollRules } from "./payrollCalc";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const NIL = "00000000-0000-0000-0000-000000000000";
const sha = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const fail = (code: string): never => { throw new Error(`PAYROLL_${code}`); };
export const bangkokDate = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
const text = (value: unknown, min: number, max: number, code = "INVALID_INPUT") => {
  const v = typeof value === "string" ? value.trim() : "";
  return v.length < min || v.length > max ? fail(code) : v;
};
const optionalText = (value: unknown, max: number) => {
  if (value == null || value === "") return null;
  const v = typeof value === "string" ? value.trim() : fail("INVALID_INPUT");
  return v.length > max ? fail("INVALID_INPUT") : v || null;
};

type Status<T extends object = object> = ({ status: "OK" } & T) | { status: string };

/** Runs fn in a tenant transaction; PAYROLL_* errors become `{ status }` instead of a 500. */
async function inTx<T extends object>(tenantId: string, actorId: string | null, fn: (c: PoolClient) => Promise<T>): Promise<Status<T>> {
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId, actorId ? { editorId: actorId } : {});
    const result = await fn(client);
    await client.query("COMMIT");
    return { status: "OK", ...result };
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    if (error instanceof Error && error.message.startsWith("PAYROLL_")) return { status: error.message.slice(8) };
    if ((error as any)?.code === "23505") return { status: "CONFLICT" };
    throw error;
  } finally { client.release(); }
}

async function event(c: PoolClient, tenantId: string, kind: string, subjectId: string, type: string, actorId: string, detail: object = {}) {
  await c.query(`INSERT INTO bms_payroll_events(tenant_id,subject_kind,subject_id,event_type,actor,detail) VALUES($1,$2,$3,$4,$5,$6::jsonb)`,
    [tenantId, kind, subjectId, type, actorId, JSON.stringify(detail)]);
}
async function auditTx(c: PoolClient, tenantId: string, actorId: string, action: string, target: string | null, meta: object) {
  // Never store wage amounts in the shared audit log; amounts stay in payroll tables.
  await c.query(`INSERT INTO bms_audit_log(tenant_id,actor,action,target,meta) VALUES($1,$2,$3,$4,$5::jsonb)`,
    [tenantId, actorId, action, target, JSON.stringify(meta)]);
}

/** Branches the actor may act on; empty restriction list = every active branch. */
async function allowedLocations(c: PoolClient, tenantId: string, actorId: string) {
  const restricted = await c.query<{ location_id: string }>(
    `SELECT location_id FROM bms_user_allowed_locations WHERE tenant_id=$1 AND user_id=$2`, [tenantId, actorId]);
  return restricted.rows.length ? new Set(restricted.rows.map(r => r.location_id)) : null;
}
/** closedToo: work already done at a branch that has since closed must still be confirmed and paid. */
async function assertLocation(c: PoolClient, tenantId: string, actorId: string, locationId: string | null, closedToo = false) {
  const allowed = await allowedLocations(c, tenantId, actorId);
  if (locationId == null) { if (allowed) fail("BRANCH_FORBIDDEN"); return; }
  if (!UUID.test(locationId)) fail("INVALID_INPUT");
  if (allowed && !allowed.has(locationId)) fail("BRANCH_FORBIDDEN");
  const found = await c.query(`SELECT 1 FROM bms_locations WHERE tenant_id=$1 AND id=$2 AND (active OR $3)`, [tenantId, locationId, closedToo]);
  if (!found.rowCount) fail("BRANCH_NOT_FOUND");
}
async function assertEmployee(c: PoolClient, tenantId: string, userId: string) {
  if (!UUID.test(userId)) fail("INVALID_INPUT");
  const found = await c.query(`SELECT 1 FROM users WHERE tenant_id=$1 AND id=$2`, [tenantId, userId]);
  if (!found.rowCount) fail("EMPLOYEE_NOT_FOUND");
}
/** A manager limited to some branches may not re-home, or change the pay of, someone paid by another branch. */
async function assertEmployeeBranch(c: PoolClient, tenantId: string, actorId: string, userId: string) {
  const allowed = await allowedLocations(c, tenantId, actorId);
  if (!allowed) return;
  const current = (await c.query(`SELECT location_id FROM bms_payroll_employee_rates WHERE tenant_id=$1 AND user_id=$2 AND voided_at IS NULL
    ORDER BY effective_from DESC LIMIT 1`, [tenantId, userId])).rows[0];
  if (current && !allowed.has(current.location_id)) fail("BRANCH_FORBIDDEN");
}
/** One month of one shop changes at a time, so an approval never misses an entry saved beside it. */
async function lockMonth(c: PoolClient, tenantId: string, periodMonth: string) {
  await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 1745))", [`payroll-run:${tenantId}:${periodMonth}`]);
}
/** A rate pays its first month and every later one, so none of them may already be approved. */
async function assertNoApprovedMonthFrom(c: PoolClient, tenantId: string, day: string) {
  const paid = await c.query(`SELECT 1 FROM bms_payroll_runs WHERE tenant_id=$1 AND status='APPROVED' AND period_month>=$2 LIMIT 1`,
    [tenantId, day.slice(0, 7)]);
  if (paid.rowCount) fail("PERIOD_LOCKED");
}
/** An APPROVED run freezes its month for the branches it covers. */
async function assertMonthOpen(c: PoolClient, tenantId: string, day: string, locationId: string | null) {
  await lockMonth(c, tenantId, day.slice(0, 7));
  const locked = await c.query(`SELECT 1 FROM bms_payroll_runs WHERE tenant_id=$1 AND status='APPROVED' AND period_month=$2
      AND (location_id IS NULL OR $3::uuid IS NULL OR location_id=$3::uuid) LIMIT 1`, [tenantId, day.slice(0, 7), locationId]);
  if (locked.rowCount) fail("PERIOD_LOCKED");
}

// ---------- Reads ----------

const ruleRow = (r: any) => r && ({ id: r.id, version: r.version, title: r.title, status: r.status,
  standardMinutesPerDay: r.standard_minutes_per_day, monthlyDivisorDays: r.monthly_divisor_days, workdayOtBps: r.workday_ot_bps,
  holidayWorkMonthlyBps: r.holiday_work_monthly_bps, holidayWorkDailyBps: r.holiday_work_daily_bps, holidayOtBps: r.holiday_ot_bps,
  otRequiresApproval: r.ot_requires_approval, requireSecondApprover: r.require_second_approver, sourceNote: r.source_note,
  reviewNote: r.review_note, createdBy: r.created_by, createdAt: r.created_at?.toISOString?.() ?? r.created_at,
  approvedBy: r.approved_by, approvedAt: r.approved_at?.toISOString?.() ?? r.approved_at ?? null });
const entryRow = (r: any) => ({ id: r.id, locationId: r.location_id, userId: r.user_id, userName: r.user_name ?? null, workDate: r.work_date,
  startedAt: r.started_at.toISOString(), endedAt: r.ended_at.toISOString(), breakMinutes: r.break_minutes, dayType: r.day_type,
  otApproved: r.ot_approved, source: r.source, rosterId: r.roster_id, status: r.status, note: r.note, version: r.version,
  workedMinutes: entryWorkedMinutes({ startedAt: r.started_at.toISOString(), endedAt: r.ended_at.toISOString(), breakMinutes: r.break_minutes }),
  recordedBy: r.recorded_by, confirmedBy: r.confirmed_by, confirmedAt: r.confirmed_at?.toISOString() ?? null, voidReason: r.void_reason });
const runRow = (r: any) => ({ id: r.id, locationId: r.location_id, periodMonth: r.period_month, ruleSetId: r.rule_set_id, currency: r.currency,
  status: r.status, version: r.version, grossMinor: String(r.gross_minor), blockingIssueCount: r.blocking_issue_count,
  createdBy: r.created_by, createdAt: r.created_at.toISOString(), approvedBy: r.approved_by, approvedAt: r.approved_at?.toISOString() ?? null,
  approvalNote: r.approval_note, voidReason: r.void_reason, result: r.result_snapshot ?? null });

export async function payrollWorkspace(tenantId: string, actorId: string, args: { periodMonth: string; locationId?: string | null }) {
  if (!MONTH.test(args.periodMonth) || (args.locationId != null && !UUID.test(args.locationId))) return { status: "INVALID_INPUT" };
  const { periodStart, periodEnd } = payrollPeriod(args.periodMonth);
  const locationId = args.locationId ?? null;
  return inTx(tenantId, null, async c => {
    const allowed = await allowedLocations(c, tenantId, actorId);
    if (locationId && allowed && !allowed.has(locationId)) fail("BRANCH_FORBIDDEN");
    const scope = locationId ? [locationId] : allowed ? [...allowed] : null;
    const locations = await c.query(`SELECT id,name,branch_code FROM bms_locations WHERE tenant_id=$1 AND active
      AND ($2::uuid[] IS NULL OR id=ANY($2::uuid[])) ORDER BY name,id LIMIT 200`, [tenantId, allowed ? [...allowed] : null]);
    const ruleSets = await c.query(`SELECT * FROM bms_payroll_rule_sets WHERE tenant_id=$1 ORDER BY version DESC LIMIT 20`, [tenantId]);
    // Everyone in the shop can be paid, POS-only cashiers included.
    const employees = await c.query(`SELECT u.id,u.name,u.pos_only FROM users u WHERE u.tenant_id=$1
      AND ($2::uuid[] IS NULL OR NOT EXISTS(SELECT 1 FROM bms_user_allowed_locations a WHERE a.tenant_id=$1 AND a.user_id=u.id)
        OR EXISTS(SELECT 1 FROM bms_user_allowed_locations a WHERE a.tenant_id=$1 AND a.user_id=u.id AND a.location_id=ANY($2::uuid[])))
      ORDER BY u.name,u.id LIMIT 500`, [tenantId, scope]);
    // A branch-restricted user sees the pay of their own branches only.
    const own = allowed ? [...allowed] : null;
    const rates = await c.query(`SELECT * FROM (SELECT DISTINCT ON (user_id) id,user_id,location_id,pay_basis,rate_minor,effective_from::text,note,created_at
      FROM bms_payroll_employee_rates WHERE tenant_id=$1 AND voided_at IS NULL AND effective_from<=$2::date
      ORDER BY user_id,effective_from DESC) latest WHERE $3::uuid[] IS NULL OR location_id=ANY($3::uuid[]) ORDER BY user_id`, [tenantId, periodEnd, own]);
    const holidays = await c.query(`SELECT id,location_id,holiday_date::text,name FROM bms_payroll_holidays WHERE tenant_id=$1
      AND removed_at IS NULL AND holiday_date BETWEEN $2::date AND $3::date AND ($4::uuid[] IS NULL OR location_id IS NULL OR location_id=ANY($4::uuid[]))
      ORDER BY holiday_date`, [tenantId, periodStart, periodEnd, scope]);
    const entries = await c.query(`SELECT e.*,e.work_date::text work_date,u.name user_name FROM bms_payroll_time_entries e
      JOIN users u ON u.id=e.user_id AND u.tenant_id=e.tenant_id
      WHERE e.tenant_id=$1 AND e.work_date BETWEEN $2::date AND $3::date AND ($4::uuid[] IS NULL OR e.location_id=ANY($4::uuid[]))
      ORDER BY e.work_date,u.name,e.started_at LIMIT 2000`, [tenantId, periodStart, periodEnd, scope]);
    const runs = await c.query(`SELECT * FROM bms_payroll_runs WHERE tenant_id=$1 AND period_month=$2
      AND ($3::uuid[] IS NULL OR (location_id IS NULL AND $4::boolean) OR location_id=ANY($3::uuid[])) ORDER BY created_at DESC LIMIT 20`,
      [tenantId, args.periodMonth, scope, own == null]);
    return {
      periodMonth: args.periodMonth, periodStart, periodEnd, allBranchesAllowed: allowed == null,
      locations: locations.rows.map(l => ({ id: l.id, name: l.name, branchCode: l.branch_code })),
      ruleSets: ruleSets.rows.map(ruleRow),
      employees: employees.rows.map(u => ({ id: u.id, name: u.name, posOnly: u.pos_only === true })),
      rates: rates.rows.map(r => ({ id: r.id, userId: r.user_id, locationId: r.location_id, payBasis: r.pay_basis,
        rateMinor: String(r.rate_minor), effectiveFrom: r.effective_from, note: r.note })),
      holidays: holidays.rows.map(h => ({ id: h.id, locationId: h.location_id, holidayDate: h.holiday_date, name: h.name })),
      entries: entries.rows.map(entryRow),
      runs: runs.rows.map(runRow),
      entriesTruncated: entries.rows.length >= 2000,
    };
  });
}

// ---------- Rule sets ----------

export async function createPayrollRuleSet(tenantId: string, actorId: string, input: { title: string; sourceNote: string; rules: unknown; requireSecondApprover: boolean }) {
  return inTx(tenantId, actorId, async c => {
    const title = text(input.title, 3, 120), sourceNote = text(input.sourceNote, 3, 500);
    let rules: PayrollRules;
    try { rules = normalizePayrollRules(input.rules); } catch { return fail("INVALID_INPUT"); }
    if (typeof input.requireSecondApprover !== "boolean") fail("INVALID_INPUT");
    await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 1744))", [`payroll-rules:${tenantId}`]);
    const next = await c.query<{ v: number }>(`SELECT COALESCE(MAX(version),0)+1 v FROM bms_payroll_rule_sets WHERE tenant_id=$1`, [tenantId]);
    const row = await c.query(`INSERT INTO bms_payroll_rule_sets(tenant_id,version,title,standard_minutes_per_day,monthly_divisor_days,
        workday_ot_bps,holiday_work_monthly_bps,holiday_work_daily_bps,holiday_ot_bps,ot_requires_approval,require_second_approver,source_note,created_by)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`, [tenantId, next.rows[0].v, title, rules.standardMinutesPerDay,
      rules.monthlyDivisorDays, rules.workdayOtBps, rules.holidayWorkMonthlyBps, rules.holidayWorkDailyBps, rules.holidayOtBps,
      rules.otRequiresApproval, input.requireSecondApprover, sourceNote, actorId]);
    await event(c, tenantId, "RULE_SET", row.rows[0].id, "CREATED", actorId, { version: next.rows[0].v });
    await auditTx(c, tenantId, actorId, "payroll.rule_set.create", row.rows[0].id, { version: next.rows[0].v });
    return { ruleSet: ruleRow(row.rows[0]) };
  });
}

/** The responsible reviewer approves a rule set; it replaces the previously approved one. */
export async function approvePayrollRuleSet(tenantId: string, actorId: string, input: { ruleSetId: string; reviewNote: string; confirmed: boolean }) {
  return inTx(tenantId, actorId, async c => {
    if (input.confirmed !== true || !UUID.test(input.ruleSetId)) fail("CONFIRMATION_REQUIRED");
    const reviewNote = text(input.reviewNote, 3, 500);
    const found = await c.query(`SELECT * FROM bms_payroll_rule_sets WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [tenantId, input.ruleSetId]);
    const rule = found.rows[0];
    if (!rule) fail("NOT_FOUND");
    if (rule.status !== "DRAFT") fail("INVALID_STATE");
    if (rule.require_second_approver && rule.created_by === actorId) fail("SECOND_APPROVER_REQUIRED");
    await c.query(`UPDATE bms_payroll_rule_sets SET status='RETIRED',retired_at=now() WHERE tenant_id=$1 AND status='APPROVED'`, [tenantId]);
    const saved = await c.query(`UPDATE bms_payroll_rule_sets SET status='APPROVED',review_note=$3,approved_by=$4,approved_at=now()
      WHERE tenant_id=$1 AND id=$2 RETURNING *`, [tenantId, input.ruleSetId, reviewNote, actorId]);
    await event(c, tenantId, "RULE_SET", input.ruleSetId, "APPROVED", actorId, { reviewNote });
    await auditTx(c, tenantId, actorId, "payroll.rule_set.approve", input.ruleSetId, { version: rule.version });
    return { ruleSet: ruleRow(saved.rows[0]) };
  });
}

// ---------- Rates and holidays ----------

export async function addPayrollRate(tenantId: string, actorId: string, input: { userId: string; locationId: string; payBasis: string; rate: string; effectiveFrom: string; note?: string | null }) {
  return inTx(tenantId, actorId, async c => {
    if (input.payBasis !== "DAILY" && input.payBasis !== "MONTHLY") fail("INVALID_INPUT");
    if (!DATE.test(String(input.effectiveFrom)) || !/^(?:[1-9]\d{0,8})(?:\.\d{1,2})?$|^0\.(?:0[1-9]|[1-9]\d?)$/.test(String(input.rate))) fail("INVALID_INPUT");
    const [whole, fraction = ""] = String(input.rate).split(".");
    const minor = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
    await assertEmployee(c, tenantId, input.userId);
    await assertLocation(c, tenantId, actorId, input.locationId);
    await assertEmployeeBranch(c, tenantId, actorId, input.userId);
    await assertMonthOpen(c, tenantId, input.effectiveFrom, null);
    await assertNoApprovedMonthFrom(c, tenantId, input.effectiveFrom);
    const row = await c.query(`INSERT INTO bms_payroll_employee_rates(tenant_id,user_id,location_id,pay_basis,rate_minor,effective_from,note,created_by)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, [tenantId, input.userId, input.locationId, input.payBasis, minor.toString(),
      input.effectiveFrom, optionalText(input.note, 300), actorId]);
    await event(c, tenantId, "RATE", row.rows[0].id, "CREATED", actorId, { userId: input.userId, payBasis: input.payBasis, effectiveFrom: input.effectiveFrom });
    await auditTx(c, tenantId, actorId, "payroll.rate.create", input.userId, { payBasis: input.payBasis, effectiveFrom: input.effectiveFrom });
    return { rateId: row.rows[0].id as string };
  });
}

/** Takes back a rate entered by mistake. The row stays as evidence; months already approved are not touched. */
export async function voidPayrollRate(tenantId: string, actorId: string, input: { rateId: string; reason: string; confirmed: boolean }) {
  return inTx(tenantId, actorId, async c => {
    if (input.confirmed !== true || !UUID.test(String(input.rateId))) fail("CONFIRMATION_REQUIRED");
    const reason = text(input.reason, 3, 300);
    const rate = (await c.query(`SELECT user_id,location_id,effective_from::text effective_from FROM bms_payroll_employee_rates
      WHERE tenant_id=$1 AND id=$2 AND voided_at IS NULL`, [tenantId, input.rateId])).rows[0];
    if (!rate) fail("NOT_FOUND");
    await assertLocation(c, tenantId, actorId, rate.location_id, true);
    await assertMonthOpen(c, tenantId, rate.effective_from, null);
    await assertNoApprovedMonthFrom(c, tenantId, rate.effective_from);
    const saved = await c.query(`UPDATE bms_payroll_employee_rates SET voided_at=now(),voided_by=$3,void_reason=$4
      WHERE tenant_id=$1 AND id=$2 AND voided_at IS NULL`, [tenantId, input.rateId, actorId, reason]);
    if (!saved.rowCount) fail("NOT_FOUND");
    await event(c, tenantId, "RATE", input.rateId, "VOIDED", actorId, { reason, userId: rate.user_id, effectiveFrom: rate.effective_from });
    await auditTx(c, tenantId, actorId, "payroll.rate.void", rate.user_id, { effectiveFrom: rate.effective_from });
    return {};
  });
}

export async function addPayrollHoliday(tenantId: string, actorId: string, input: { holidayDate: string; name: string; locationId?: string | null }) {
  return inTx(tenantId, actorId, async c => {
    if (!DATE.test(String(input.holidayDate))) fail("INVALID_INPUT");
    const name = text(input.name, 2, 120);
    await assertLocation(c, tenantId, actorId, input.locationId ?? null);
    await assertMonthOpen(c, tenantId, input.holidayDate, input.locationId ?? null);
    const row = await c.query(`INSERT INTO bms_payroll_holidays(tenant_id,location_id,holiday_date,name,created_by) VALUES($1,$2,$3,$4,$5) RETURNING id`,
      [tenantId, input.locationId ?? null, input.holidayDate, name, actorId]);
    await event(c, tenantId, "HOLIDAY", row.rows[0].id, "CREATED", actorId, { holidayDate: input.holidayDate });
    await auditTx(c, tenantId, actorId, "payroll.holiday.create", row.rows[0].id, { holidayDate: input.holidayDate });
    return { holidayId: row.rows[0].id as string };
  });
}

export async function removePayrollHoliday(tenantId: string, actorId: string, input: { holidayId: string }) {
  return inTx(tenantId, actorId, async c => {
    if (!UUID.test(input.holidayId)) fail("INVALID_INPUT");
    const found = await c.query(`SELECT holiday_date::text d,location_id FROM bms_payroll_holidays WHERE tenant_id=$1 AND id=$2 AND removed_at IS NULL FOR UPDATE`,
      [tenantId, input.holidayId]);
    if (!found.rows[0]) fail("NOT_FOUND");
    await assertLocation(c, tenantId, actorId, found.rows[0].location_id);
    await assertMonthOpen(c, tenantId, found.rows[0].d, found.rows[0].location_id);
    await c.query(`UPDATE bms_payroll_holidays SET removed_at=now() WHERE tenant_id=$1 AND id=$2`, [tenantId, input.holidayId]);
    await event(c, tenantId, "HOLIDAY", input.holidayId, "REMOVED", actorId);
    await auditTx(c, tenantId, actorId, "payroll.holiday.remove", input.holidayId, {});
    return {};
  });
}

/** Holiday if the shop calendar lists the date for this branch (or every branch). */
async function calendarDayType(c: PoolClient, tenantId: string, locationId: string, day: string) {
  const found = await c.query(`SELECT 1 FROM bms_payroll_holidays WHERE tenant_id=$1 AND holiday_date=$2::date AND removed_at IS NULL
    AND (location_id IS NULL OR location_id=$3)`, [tenantId, day, locationId]);
  return found.rowCount ? "HOLIDAY" : "WORKDAY";
}

// ---------- Time entries ----------

function checkTimes(startedAt: unknown, endedAt: unknown, breakMinutes: unknown) {
  if (typeof startedAt !== "string" || typeof endedAt !== "string" || !/(?:Z|[+-]\d{2}:\d{2})$/.test(startedAt) || !/(?:Z|[+-]\d{2}:\d{2})$/.test(endedAt)) fail("INVALID_INPUT");
  const minutes = entryWorkedMinutes({ startedAt: startedAt as string, endedAt: endedAt as string, breakMinutes: Number(breakMinutes) });
  if (minutes == null || !Number.isSafeInteger(breakMinutes)) fail("INVALID_TIME");
  return { startedAt: new Date(startedAt as string).toISOString(), endedAt: new Date(endedAt as string).toISOString(), workDate: bangkokDate(startedAt as string) };
}
async function assertNoOverlap(c: PoolClient, tenantId: string, userId: string, startedAt: string, endedAt: string, exceptId: string | null) {
  const overlap = await c.query(`SELECT 1 FROM bms_payroll_time_entries WHERE tenant_id=$1 AND user_id=$2 AND status<>'VOID'
    AND ($5::uuid IS NULL OR id<>$5::uuid) AND tstzrange(started_at,ended_at) && tstzrange($3::timestamptz,$4::timestamptz) LIMIT 1`,
    [tenantId, userId, startedAt, endedAt, exceptId]);
  if (overlap.rowCount) fail("ENTRY_OVERLAP");
}

export async function recordPayrollTimeEntry(tenantId: string, actorId: string, input: {
  userId: string; locationId: string; startedAt: string; endedAt: string; breakMinutes: number; dayType?: string | null; note?: string | null;
}) {
  return inTx(tenantId, actorId, async c => {
    const times = checkTimes(input.startedAt, input.endedAt, input.breakMinutes);
    if (input.dayType != null && input.dayType !== "WORKDAY" && input.dayType !== "HOLIDAY") fail("INVALID_INPUT");
    await assertEmployee(c, tenantId, input.userId);
    await assertLocation(c, tenantId, actorId, input.locationId);
    await assertMonthOpen(c, tenantId, times.workDate, input.locationId);
    await assertNoOverlap(c, tenantId, input.userId, times.startedAt, times.endedAt, null);
    const dayType = input.dayType ?? await calendarDayType(c, tenantId, input.locationId, times.workDate);
    const row = await c.query(`INSERT INTO bms_payroll_time_entries(tenant_id,location_id,user_id,work_date,started_at,ended_at,break_minutes,
        day_type,source,note,recorded_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'MANUAL',$9,$10) RETURNING id`,
      [tenantId, input.locationId, input.userId, times.workDate, times.startedAt, times.endedAt, input.breakMinutes, dayType,
        optionalText(input.note, 300), actorId]);
    await event(c, tenantId, "TIME_ENTRY", row.rows[0].id, "RECORDED", actorId, { source: "MANUAL" });
    return { entryId: row.rows[0].id as string };
  });
}

/**
 * Proposes RECORDED entries from published rosters whose assignee accepted and ended the duty.
 * Proposed times are the overlap of the planned window and the self-reported accept/end times.
 * Nothing is confirmed here and existing live entries for a roster are left alone.
 */
export async function importRosterTimeEntries(tenantId: string, actorId: string, input: { locationId: string; fromDate: string; toDate: string }) {
  return inTx(tenantId, actorId, async c => {
    if (!DATE.test(String(input.fromDate)) || !DATE.test(String(input.toDate)) || input.toDate < input.fromDate) fail("INVALID_INPUT");
    if ((Date.parse(input.toDate) - Date.parse(input.fromDate)) / 86_400_000 > 31) fail("RANGE_TOO_LONG");
    await assertLocation(c, tenantId, actorId, input.locationId);
    // A shift accepted after midnight belongs to the next day, which can be the next month.
    const months = new Set<string>();
    for (let day = Date.parse(input.fromDate); day <= Date.parse(input.toDate) + 86_400_000; day += 86_400_000)
      months.add(new Date(day).toISOString().slice(0, 7));
    for (const month of months) await lockMonth(c, tenantId, month);
    const rosters = await c.query(`SELECT r.id,r.assigned_to,GREATEST(r.starts_at,r.accepted_at) started_at,LEAST(r.ends_at,r.ended_at) ended_at
      FROM bms_operation_rosters r WHERE r.tenant_id=$1 AND r.location_id=$2 AND r.status='PUBLISHED'
        AND r.accepted_at IS NOT NULL AND r.ended_at IS NOT NULL
        AND (r.starts_at AT TIME ZONE 'Asia/Bangkok')::date BETWEEN $3::date AND $4::date
        AND r.assigned_to ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        AND NOT EXISTS(SELECT 1 FROM bms_payroll_time_entries e WHERE e.tenant_id=r.tenant_id AND e.roster_id=r.id AND e.status<>'VOID')
      ORDER BY r.starts_at LIMIT 501`, [tenantId, input.locationId, input.fromDate, input.toDate]);
    let created = 0; const skipped: Record<string, number> = {};
    const skip = (reason: string) => { skipped[reason] = (skipped[reason] ?? 0) + 1; };
    if (rosters.rows.length > 500) skip("MORE_SHIFTS_REMAIN"); // importing again takes the next ones
    for (const r of rosters.rows.slice(0, 500)) {
      const startedAt = r.started_at.toISOString(), endedAt = r.ended_at.toISOString();
      if (Date.parse(endedAt) <= Date.parse(startedAt)) { skip("NO_OVERLAP_WITH_PLAN"); continue; }
      const user = await c.query(`SELECT 1 FROM users WHERE tenant_id=$1 AND id=$2::uuid`, [tenantId, r.assigned_to]);
      if (!user.rowCount) { skip("ASSIGNEE_NOT_EMPLOYEE"); continue; }
      const workDate = bangkokDate(startedAt);
      const locked = await c.query(`SELECT 1 FROM bms_payroll_runs WHERE tenant_id=$1 AND status='APPROVED' AND period_month=$2
        AND (location_id IS NULL OR location_id=$3) LIMIT 1`, [tenantId, workDate.slice(0, 7), input.locationId]);
      if (locked.rowCount) { skip("PERIOD_LOCKED"); continue; }
      const overlap = await c.query(`SELECT 1 FROM bms_payroll_time_entries WHERE tenant_id=$1 AND user_id=$2::uuid AND status<>'VOID'
        AND tstzrange(started_at,ended_at) && tstzrange($3::timestamptz,$4::timestamptz) LIMIT 1`, [tenantId, r.assigned_to, startedAt, endedAt]);
      if (overlap.rowCount) { skip("ENTRY_OVERLAP"); continue; }
      const dayType = await calendarDayType(c, tenantId, input.locationId, workDate);
      const row = await c.query(`INSERT INTO bms_payroll_time_entries(tenant_id,location_id,user_id,work_date,started_at,ended_at,break_minutes,
          day_type,source,roster_id,recorded_by) VALUES($1,$2,$3::uuid,$4,$5,$6,0,$7,'ROSTER',$8,$9) RETURNING id`,
        [tenantId, input.locationId, r.assigned_to, workDate, startedAt, endedAt, dayType, r.id, actorId]);
      await event(c, tenantId, "TIME_ENTRY", row.rows[0].id, "RECORDED", actorId, { source: "ROSTER", rosterId: r.id });
      created++;
    }
    await auditTx(c, tenantId, actorId, "payroll.time_entry.import_roster", input.locationId, { created, skipped, from: input.fromDate, to: input.toDate });
    return { created, skipped: Object.entries(skipped).map(([reason, count]) => ({ reason, count })) };
  });
}

/** A different person reviews the times (optionally correcting them) and confirms the entry. */
export async function confirmPayrollTimeEntry(tenantId: string, actorId: string, input: {
  entryId: string; expectedVersion: number; otApproved: boolean; startedAt?: string | null; endedAt?: string | null;
  breakMinutes?: number | null; dayType?: string | null; note?: string | null; confirmed: boolean;
}) {
  return inTx(tenantId, actorId, async c => {
    if (input.confirmed !== true || !UUID.test(input.entryId) || typeof input.otApproved !== "boolean") fail("CONFIRMATION_REQUIRED");
    const found = await c.query(`SELECT *,work_date::text work_date FROM bms_payroll_time_entries WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [tenantId, input.entryId]);
    const e = found.rows[0];
    if (!e) fail("NOT_FOUND");
    if (e.status !== "RECORDED") fail("INVALID_STATE");
    if (e.version !== input.expectedVersion) fail("STALE");
    if (e.user_id === actorId) fail("SELF_CONFIRMATION_FORBIDDEN");
    await assertLocation(c, tenantId, actorId, e.location_id, true);
    const times = checkTimes(input.startedAt ?? e.started_at.toISOString(), input.endedAt ?? e.ended_at.toISOString(), input.breakMinutes ?? e.break_minutes);
    if (input.dayType != null && input.dayType !== "WORKDAY" && input.dayType !== "HOLIDAY") fail("INVALID_INPUT");
    if (times.workDate !== e.work_date) fail("WORK_DATE_CHANGED");
    await assertMonthOpen(c, tenantId, e.work_date, e.location_id);
    await assertNoOverlap(c, tenantId, e.user_id, times.startedAt, times.endedAt, e.id);
    const changed = times.startedAt !== e.started_at.toISOString() || times.endedAt !== e.ended_at.toISOString()
      || (input.breakMinutes ?? e.break_minutes) !== e.break_minutes || (input.dayType ?? e.day_type) !== e.day_type;
    await c.query(`UPDATE bms_payroll_time_entries SET started_at=$3,ended_at=$4,break_minutes=$5,day_type=$6,ot_approved=$7,
        note=COALESCE($8,note),status='CONFIRMED',confirmed_by=$9,confirmed_at=now(),version=version+1
      WHERE tenant_id=$1 AND id=$2`, [tenantId, e.id, times.startedAt, times.endedAt, input.breakMinutes ?? e.break_minutes,
      input.dayType ?? e.day_type, input.otApproved, optionalText(input.note, 300), actorId]);
    await event(c, tenantId, "TIME_ENTRY", e.id, "CONFIRMED", actorId, { corrected: changed, otApproved: input.otApproved,
      before: changed ? { startedAt: e.started_at.toISOString(), endedAt: e.ended_at.toISOString(), breakMinutes: e.break_minutes, dayType: e.day_type } : undefined });
    await auditTx(c, tenantId, actorId, "payroll.time_entry.confirm", e.id, { corrected: changed, otApproved: input.otApproved });
    return { version: e.version + 1 };
  });
}

export async function voidPayrollTimeEntry(tenantId: string, actorId: string, input: { entryId: string; reason: string; confirmed: boolean }) {
  return inTx(tenantId, actorId, async c => {
    if (input.confirmed !== true || !UUID.test(input.entryId)) fail("CONFIRMATION_REQUIRED");
    const reason = text(input.reason, 3, 300);
    const found = await c.query(`SELECT status,location_id,work_date::text work_date FROM bms_payroll_time_entries WHERE tenant_id=$1 AND id=$2 FOR UPDATE`,
      [tenantId, input.entryId]);
    const e = found.rows[0];
    if (!e) fail("NOT_FOUND");
    if (e.status === "VOID") fail("INVALID_STATE");
    await assertLocation(c, tenantId, actorId, e.location_id, true);
    await assertMonthOpen(c, tenantId, e.work_date, e.location_id);
    await c.query(`UPDATE bms_payroll_time_entries SET status='VOID',void_reason=$3,voided_by=$4,voided_at=now(),version=version+1
      WHERE tenant_id=$1 AND id=$2`, [tenantId, input.entryId, reason, actorId]);
    await event(c, tenantId, "TIME_ENTRY", input.entryId, "VOIDED", actorId, { reason, previous: e.status });
    await auditTx(c, tenantId, actorId, "payroll.time_entry.void", input.entryId, { previous: e.status });
    return {};
  });
}

// ---------- Runs ----------

/** Raise when calculatePayroll() changes meaning, so an older draft must be recomputed before approval. */
const PAYROLL_CALCULATION = 2;

async function loadCalculation(c: PoolClient, tenantId: string, periodMonth: string, locationId: string | null, ruleSetId: string) {
  const { periodStart, periodEnd } = payrollPeriod(periodMonth);
  const rule = (await c.query(`SELECT * FROM bms_payroll_rule_sets WHERE tenant_id=$1 AND id=$2`, [tenantId, ruleSetId])).rows[0];
  const rules: PayrollRules = { standardMinutesPerDay: rule.standard_minutes_per_day, monthlyDivisorDays: rule.monthly_divisor_days,
    workdayOtBps: rule.workday_ot_bps, holidayWorkMonthlyBps: rule.holiday_work_monthly_bps, holidayWorkDailyBps: rule.holiday_work_daily_bps,
    holidayOtBps: rule.holiday_ot_bps, otRequiresApproval: rule.ot_requires_approval };
  const rates = (await c.query(`SELECT user_id,location_id,pay_basis,rate_minor,effective_from::text effective_from
    FROM bms_payroll_employee_rates WHERE tenant_id=$1 AND voided_at IS NULL AND effective_from<=$2::date ORDER BY user_id,effective_from`, [tenantId, periodEnd])).rows
    .map((r): PayrollRate => ({ userId: r.user_id, locationId: r.location_id, payBasis: r.pay_basis, rateMinor: String(r.rate_minor), effectiveFrom: r.effective_from }));
  const entries = (await c.query(`SELECT id,user_id,location_id,work_date::text work_date,started_at,ended_at,break_minutes,day_type,ot_approved,status,
      EXISTS(SELECT 1 FROM bms_payroll_holidays h WHERE h.tenant_id=e.tenant_id AND h.holiday_date=e.work_date AND h.removed_at IS NULL
        AND (h.location_id IS NULL OR h.location_id=e.location_id)) calendar_holiday
    FROM bms_payroll_time_entries e WHERE tenant_id=$1 AND status<>'VOID' AND work_date BETWEEN $2::date AND $3::date
      AND ($4::uuid IS NULL OR location_id=$4::uuid) ORDER BY id`, [tenantId, periodStart, periodEnd, locationId])).rows
    .map((e): PayrollEntry => ({ id: e.id, userId: e.user_id, locationId: e.location_id, workDate: e.work_date, startedAt: e.started_at.toISOString(),
      endedAt: e.ended_at.toISOString(), breakMinutes: e.break_minutes, dayType: e.day_type, otApproved: e.ot_approved, status: e.status,
      calendarHoliday: e.calendar_holiday }));
  const ids = [...new Set([...rates.map(r => r.userId), ...entries.map(e => e.userId)])];
  const employees = (await c.query(`SELECT id,name FROM users WHERE tenant_id=$1 AND id=ANY($2::uuid[]) ORDER BY id`, [tenantId, ids])).rows
    .map(u => ({ userId: u.id, name: u.name ?? u.id }));
  const input = { periodMonth, locationId, rules, employees, rates, entries };
  const result = calculatePayroll(input);
  return { result, fingerprint: sha({ calculation: PAYROLL_CALCULATION, ruleSetId, input }), rule };
}

async function writeLines(c: PoolClient, tenantId: string, runId: string, result: PayrollResult) {
  await c.query(`DELETE FROM bms_payroll_run_lines WHERE tenant_id=$1 AND run_id=$2`, [tenantId, runId]);
  for (const l of result.lines) await c.query(`INSERT INTO bms_payroll_run_lines(tenant_id,run_id,user_id,location_id,pay_basis,rate_minor,
      regular_minutes,workday_ot_minutes,holiday_minutes,holiday_ot_minutes,unapproved_ot_minutes,base_minor,workday_ot_minor,holiday_minor,
      holiday_ot_minor,gross_minor,issues) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17::text[])`,
    [tenantId, runId, l.userId, l.locationId, l.payBasis, l.rateMinor, l.regularMinutes, l.workdayOtMinutes, l.holidayMinutes,
      l.holidayOtMinutes, l.unapprovedOtMinutes, l.baseMinor, l.workdayOtMinor, l.holidayMinor, l.holidayOtMinor, l.grossMinor, l.issues]);
}

/** Creates the month's DRAFT run, or recomputes an existing DRAFT with the same request key/scope. */
export async function computePayrollRun(tenantId: string, actorId: string, input: { periodMonth: string; locationId?: string | null; requestKey: string }) {
  return inTx(tenantId, actorId, async c => {
    if (!MONTH.test(String(input.periodMonth)) || !UUID.test(String(input.requestKey))) fail("INVALID_INPUT");
    const locationId = input.locationId ?? null;
    await assertLocation(c, tenantId, actorId, locationId, true);
    await lockMonth(c, tenantId, input.periodMonth);
    const rule = (await c.query(`SELECT id FROM bms_payroll_rule_sets WHERE tenant_id=$1 AND status='APPROVED'`, [tenantId])).rows[0];
    if (!rule) fail("NO_APPROVED_RULE_SET");
    const live = await c.query(`SELECT * FROM bms_payroll_runs WHERE tenant_id=$1 AND period_month=$2 AND status<>'VOID' FOR UPDATE`,
      [tenantId, input.periodMonth]);
    // An all-branch run and a branch run for the same month would pay the same time twice.
    const sameScope = live.rows.find(r => (r.location_id ?? NIL) === (locationId ?? NIL));
    if (!sameScope && live.rows.some(r => r.location_id == null || locationId == null)) fail("OVERLAPPING_RUN_SCOPE");
    if (sameScope && sameScope.status !== "DRAFT") fail("PERIOD_LOCKED");
    const currency = String((await getStoreProfile(tenantId)).currency ?? "").toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) fail("CURRENCY_NOT_CONFIGURED");
    const { result, fingerprint } = await loadCalculation(c, tenantId, input.periodMonth, locationId, rule.id);
    let runId: string;
    if (sameScope) {
      runId = sameScope.id;
      await c.query(`UPDATE bms_payroll_runs SET rule_set_id=$3,currency=$4,input_fingerprint=$5,result_snapshot=$6::jsonb,gross_minor=$7,
          blocking_issue_count=$8,version=version+1,updated_at=now() WHERE tenant_id=$1 AND id=$2`,
        [tenantId, runId, rule.id, currency, fingerprint, JSON.stringify(result), result.grossMinor, result.blockingIssueCount]);
      await event(c, tenantId, "RUN", runId, "RECOMPUTED", actorId, { blockingIssueCount: result.blockingIssueCount, lines: result.lines.length });
    } else {
      const row = await c.query(`INSERT INTO bms_payroll_runs(tenant_id,location_id,period_month,rule_set_id,currency,input_fingerprint,result_snapshot,
          gross_minor,blocking_issue_count,request_key,created_by) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11) RETURNING id`,
        [tenantId, locationId, input.periodMonth, rule.id, currency, fingerprint, JSON.stringify(result), result.grossMinor,
          result.blockingIssueCount, input.requestKey, actorId]);
      runId = row.rows[0].id;
      await event(c, tenantId, "RUN", runId, "DRAFTED", actorId, { blockingIssueCount: result.blockingIssueCount, lines: result.lines.length });
    }
    await writeLines(c, tenantId, runId, result);
    await auditTx(c, tenantId, actorId, "payroll.run.compute", runId, { periodMonth: input.periodMonth, locationId, employees: result.lines.length,
      blockingIssueCount: result.blockingIssueCount });
    const saved = await c.query(`SELECT * FROM bms_payroll_runs WHERE tenant_id=$1 AND id=$2`, [tenantId, runId]);
    return { run: runRow(saved.rows[0]) };
  });
}

/** Approval re-derives the result; any change since the draft (entries, rates, rules) forces a recompute. */
export async function approvePayrollRun(tenantId: string, actorId: string, input: { runId: string; expectedVersion: number; approvalNote: string; confirmed: boolean }) {
  return inTx(tenantId, actorId, async c => {
    if (input.confirmed !== true || !UUID.test(input.runId) || !Number.isSafeInteger(input.expectedVersion)) fail("CONFIRMATION_REQUIRED");
    const note = text(input.approvalNote, 3, 500);
    // Same lock order as computePayrollRun(): the month first, then the run.
    const month = (await c.query(`SELECT period_month FROM bms_payroll_runs WHERE tenant_id=$1 AND id=$2`, [tenantId, input.runId])).rows[0];
    if (!month) fail("NOT_FOUND");
    await lockMonth(c, tenantId, month.period_month);
    const run = (await c.query(`SELECT * FROM bms_payroll_runs WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [tenantId, input.runId])).rows[0];
    if (run.status !== "DRAFT") fail("INVALID_STATE");
    if (run.version !== input.expectedVersion) fail("STALE");
    await assertLocation(c, tenantId, actorId, run.location_id, true);
    const { result, fingerprint, rule } = await loadCalculation(c, tenantId, run.period_month, run.location_id, run.rule_set_id);
    if (rule.status !== "APPROVED") fail("RULE_SET_NOT_APPROVED");
    if (fingerprint !== run.input_fingerprint) fail("RECOMPUTE_REQUIRED");
    if (result.blockingIssueCount > 0) fail("BLOCKING_ISSUES");
    if (rule.require_second_approver) {
      // Whoever last worked out these figures counts, not only whoever opened the draft.
      const last = (await c.query(`SELECT actor FROM bms_payroll_events WHERE tenant_id=$1 AND subject_kind='RUN' AND subject_id=$2
        AND event_type IN ('DRAFTED','RECOMPUTED') ORDER BY created_at DESC,id DESC LIMIT 1`, [tenantId, run.id])).rows[0];
      if (run.created_by === actorId || last?.actor === actorId) fail("SECOND_APPROVER_REQUIRED");
    }
    await c.query(`UPDATE bms_payroll_runs SET status='APPROVED',approved_by=$3,approved_at=now(),approval_note=$4,version=version+1,updated_at=now()
      WHERE tenant_id=$1 AND id=$2`, [tenantId, run.id, actorId, note]);
    await event(c, tenantId, "RUN", run.id, "APPROVED", actorId, { fingerprint });
    await auditTx(c, tenantId, actorId, "payroll.run.approve", run.id, { periodMonth: run.period_month, locationId: run.location_id, employees: result.lines.length });
    return { version: run.version + 1 };
  });
}

export async function voidPayrollRun(tenantId: string, actorId: string, input: { runId: string; reason: string; confirmed: boolean }) {
  return inTx(tenantId, actorId, async c => {
    if (input.confirmed !== true || !UUID.test(input.runId)) fail("CONFIRMATION_REQUIRED");
    const reason = text(input.reason, 3, 300);
    const run = (await c.query(`SELECT status,location_id,period_month FROM bms_payroll_runs WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [tenantId, input.runId])).rows[0];
    if (!run) fail("NOT_FOUND");
    if (run.status === "VOID") fail("INVALID_STATE");
    await assertLocation(c, tenantId, actorId, run.location_id, true);
    await c.query(`UPDATE bms_payroll_runs SET status='VOID',void_reason=$3,voided_by=$4,voided_at=now(),version=version+1,updated_at=now()
      WHERE tenant_id=$1 AND id=$2`, [tenantId, input.runId, reason, actorId]);
    await event(c, tenantId, "RUN", input.runId, "VOIDED", actorId, { reason, previous: run.status });
    await auditTx(c, tenantId, actorId, "payroll.run.void", input.runId, { previous: run.status, periodMonth: run.period_month });
    return {};
  });
}

export type PayrollRunExport = {
  run: ReturnType<typeof runRow>; ruleSet: ReturnType<typeof ruleRow>;
  locationName: string | null; locationNames: Record<string, string>;
};

export async function getPayrollRunForExport(tenantId: string, actorId: string, runId: string): Promise<Status<PayrollRunExport>> {
  if (!UUID.test(runId)) return { status: "INVALID_INPUT" };
  return inTx<PayrollRunExport>(tenantId, null, async c => {
    const run = (await c.query(`SELECT * FROM bms_payroll_runs WHERE tenant_id=$1 AND id=$2`, [tenantId, runId])).rows[0];
    if (!run) fail("NOT_FOUND");
    const allowed = await allowedLocations(c, tenantId, actorId);
    if (allowed && (run.location_id == null || !allowed.has(run.location_id))) fail("NOT_FOUND");
    const location = run.location_id ? (await c.query(`SELECT name FROM bms_locations WHERE tenant_id=$1 AND id=$2`, [tenantId, run.location_id])).rows[0] : null;
    const rule = (await c.query(`SELECT * FROM bms_payroll_rule_sets WHERE tenant_id=$1 AND id=$2`, [tenantId, run.rule_set_id])).rows[0];
    const names = new Map((await c.query(`SELECT id,name FROM bms_locations WHERE tenant_id=$1`, [tenantId])).rows.map(l => [l.id, l.name]));
    return { run: runRow(run), locationName: location?.name ?? null, ruleSet: ruleRow(rule), locationNames: Object.fromEntries(names) };
  });
}

export { BLOCKING_PAYROLL_ISSUES };
