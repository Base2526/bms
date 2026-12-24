// Payroll workflow on a disposable restored database (writes FAKE rows, then deletes them by tenant).
// Run: POSTGRES_DB=<..._test_...> node scripts/run-contract-tests.mjs db payroll-db-contract
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { getClient, query } from "../apps/web/lib/db.ts";
import { beginTenantTx } from "../apps/web/lib/bms/tenant.ts";
import {
  addPayrollHoliday, addPayrollRate, approvePayrollRuleSet, approvePayrollRun, computePayrollRun, confirmPayrollTimeEntry,
  createPayrollRuleSet, getPayrollRunForExport, importRosterTimeEntries, payrollWorkspace, recordPayrollTimeEntry, voidPayrollRate, voidPayrollRun,
} from "../apps/web/lib/bms/payroll.ts";

const rules = { standardMinutesPerDay: 480, monthlyDivisorDays: 30, workdayOtBps: 15000, holidayWorkMonthlyBps: 10000,
  holidayWorkDailyBps: 20000, holidayOtBps: 30000, otRequiresApproval: true };

async function assertDisposableDb() {
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(process.env.POSTGRES_HOST ?? ""));
  assert.match(process.env.POSTGRES_DB ?? "", /(?:^|_)(?:test|fixture|qa)(?:_|$)/);
}

async function cleanup(tenants: string[]) {
  const client = await getClient();
  try {
    await client.query("BEGIN");
    for (const table of ["bms_payroll_events", "bms_payroll_run_lines", "bms_payroll_runs", "bms_payroll_time_entries",
      "bms_payroll_holidays", "bms_payroll_employee_rates", "bms_payroll_rule_sets", "bms_operation_rosters",
      "bms_user_allowed_locations", "bms_store_profile", "bms_audit_log", "bms_locations", "users"])
      await client.query(`DELETE FROM ${table} WHERE tenant_id=ANY($1::uuid[])`, [tenants]);
    await client.query("DELETE FROM bms_tenants WHERE id=ANY($1::uuid[])", [tenants]);
    await client.query("COMMIT");
  } catch (error) { await client.query("ROLLBACK"); throw error; }
  finally { client.release(); }
}

test("payroll: rule review, second-person confirmation, roster import, run approval lock, branch overlap and RLS", async () => {
  await assertDisposableDb();
  const sql = readFileSync(new URL("../db/migrations/10.174__bms_payroll.sql", import.meta.url), "utf8");
  const voidSql = readFileSync(new URL("../db/migrations/10.180__bms_payroll_rate_void.sql", import.meta.url), "utf8");
  { const c = await getClient(); try { await c.query(sql); await c.query(sql); await c.query(voidSql); await c.query(voidSql); } finally { c.release(); } }
  const tenant = randomUUID(), other = randomUUID();
  try {
    for (const id of [tenant, other]) await query("INSERT INTO bms_tenants(id,name,slug,plan) VALUES ($1,'FAKE payroll',$2,'business')", [id, `fake-payroll-${id}`]);
    await query("INSERT INTO bms_store_profile(tenant_id,currency) VALUES ($1,'THB')", [tenant]);
    const [main, second] = await Promise.all(["A", "B"].map(async (code, i) => (await query(`INSERT INTO bms_locations(tenant_id,code,name,branch_code,is_head_office,active)
      VALUES ($1,$2,$2,$3,$4,TRUE) RETURNING id`, [tenant, `FAKE-${code}`, i ? "00001" : "00000", i === 0])).rows[0].id as string));
    const user = async (label: string) => (await query(`INSERT INTO users(name,username,email,role,role_id,tenant_id,password_hash,fake_test)
      SELECT $2,$2,$2,'Administrator',id,$1,'x',TRUE FROM roles WHERE name='Administrator' ORDER BY id LIMIT 1 RETURNING id`,
      [tenant, `fake-${label}-${tenant}@example.invalid`])).rows[0].id as string;
    const owner = await user("owner"), manager = await user("manager"), staff = await user("staff");
    const month = "2031-03";

    // A rule set needs a different reviewer when require_second_approver is on.
    const rule = await createPayrollRuleSet(tenant, owner, { title: "FAKE shop rules", sourceNote: "FAKE accountant memo", rules, requireSecondApprover: true });
    assert.equal(rule.status, "OK");
    const ruleId = (rule as any).ruleSet.id;
    assert.equal((await approvePayrollRuleSet(tenant, owner, { ruleSetId: ruleId, reviewNote: "self", confirmed: true })).status, "SECOND_APPROVER_REQUIRED");
    assert.equal((await approvePayrollRuleSet(tenant, manager, { ruleSetId: ruleId, reviewNote: "Checked against shop regulation", confirmed: true })).status, "OK");

    assert.equal((await addPayrollRate(tenant, owner, { userId: staff, locationId: main, payBasis: "DAILY", rate: "400", effectiveFrom: "2031-01-01" })).status, "OK");
    assert.equal((await addPayrollRate(tenant, owner, { userId: staff, locationId: main, payBasis: "DAILY", rate: "400.001", effectiveFrom: "2031-02-01" })).status, "INVALID_INPUT");
    assert.equal((await addPayrollHoliday(tenant, owner, { holidayDate: `${month}-10`, name: "FAKE holiday" })).status, "OK");

    // Manual entry on a calendar holiday picks HOLIDAY automatically. 09:00–19:00 +07 with 60 min break = 9 h.
    const recorded = await recordPayrollTimeEntry(tenant, owner, { userId: staff, locationId: main,
      startedAt: `${month}-10T09:00:00+07:00`, endedAt: `${month}-10T19:00:00+07:00`, breakMinutes: 60 });
    assert.equal(recorded.status, "OK");
    const entryId = (recorded as any).entryId;
    assert.equal((await recordPayrollTimeEntry(tenant, owner, { userId: staff, locationId: main,
      startedAt: `${month}-10T18:00:00+07:00`, endedAt: `${month}-10T20:00:00+07:00`, breakMinutes: 0 })).status, "ENTRY_OVERLAP");
    assert.equal((await confirmPayrollTimeEntry(tenant, staff, { entryId, expectedVersion: 1, otApproved: true, confirmed: true })).status, "SELF_CONFIRMATION_FORBIDDEN");
    assert.equal((await confirmPayrollTimeEntry(tenant, manager, { entryId, expectedVersion: 1, otApproved: true, confirmed: true })).status, "OK");

    // A roster the assignee accepted and ended seeds a RECORDED entry; the planned window caps it.
    await query(`INSERT INTO bms_operation_rosters(tenant_id,location_id,duty_key,duty_name,assigned_to,starts_at,ends_at,status,accepted_at,ended_at,created_by)
      VALUES ($1,$2,'fake','FAKE duty',$3,$4,$5,'PUBLISHED',$6,$7,$8)`, [tenant, main, staff, `${month}-11T09:00:00+07:00`,
      `${month}-11T17:00:00+07:00`, `${month}-11T08:30:00+07:00`, `${month}-11T17:30:00+07:00`, owner]);
    const imported = await importRosterTimeEntries(tenant, owner, { locationId: main, fromDate: `${month}-01`, toDate: `${month}-31` });
    assert.equal(imported.status, "OK");
    assert.equal((imported as any).created, 1);
    assert.equal(((await importRosterTimeEntries(tenant, owner, { locationId: main, fromDate: `${month}-01`, toDate: `${month}-31` })) as any).created, 0);

    // Draft with an unconfirmed roster entry is blocked.
    const draft = await computePayrollRun(tenant, owner, { periodMonth: month, locationId: null, requestKey: randomUUID() });
    assert.equal(draft.status, "OK");
    let run = (draft as any).run;
    assert.equal(run.status, "DRAFT");
    assert.equal(run.blockingIssueCount, 1);
    assert.equal((await approvePayrollRun(tenant, manager, { runId: run.id, expectedVersion: run.version, approvalNote: "Looks fine", confirmed: true })).status, "BLOCKING_ISSUES");

    const ws = await payrollWorkspace(tenant, owner, { periodMonth: month });
    const rosterEntry = (ws as any).entries.find((e: any) => e.source === "ROSTER");
    assert.equal(rosterEntry.startedAt, new Date(`${month}-11T09:00:00+07:00`).toISOString());
    assert.equal(rosterEntry.endedAt, new Date(`${month}-11T17:00:00+07:00`).toISOString());
    assert.equal((await confirmPayrollTimeEntry(tenant, manager, { entryId: rosterEntry.id, expectedVersion: 1, otApproved: false,
      breakMinutes: 60, confirmed: true })).status, "OK");
    // The draft is now stale; approval re-derives and refuses until recomputed.
    assert.equal((await approvePayrollRun(tenant, manager, { runId: run.id, expectedVersion: run.version, approvalNote: "Looks fine", confirmed: true })).status, "RECOMPUTE_REQUIRED");
    const again = await computePayrollRun(tenant, owner, { periodMonth: month, locationId: null, requestKey: randomUUID() });
    run = (again as any).run;
    assert.equal(run.blockingIssueCount, 0);
    const line = run.result.lines.find((l: any) => l.userId === staff);
    // Holiday 8 h × 50 × 2 = 800; holiday OT 1 h × 50 × 3 = 150; workday 7 h → 350.
    assert.equal(line.holidayMinor, "80000");
    assert.equal(line.holidayOtMinor, "15000");
    assert.equal(line.baseMinor, "35000");
    assert.equal(run.grossMinor, "130000");
    assert.equal((await approvePayrollRun(tenant, owner, { runId: run.id, expectedVersion: run.version, approvalNote: "Looks fine", confirmed: true })).status, "SECOND_APPROVER_REQUIRED");
    assert.equal((await approvePayrollRun(tenant, manager, { runId: run.id, expectedVersion: run.version, approvalNote: "Reviewed", confirmed: true })).status, "OK");

    // Approved month is frozen; a branch run would double count; export needs no write.
    assert.equal((await recordPayrollTimeEntry(tenant, owner, { userId: staff, locationId: second,
      startedAt: `${month}-12T09:00:00+07:00`, endedAt: `${month}-12T12:00:00+07:00`, breakMinutes: 0 })).status, "PERIOD_LOCKED");
    assert.equal((await computePayrollRun(tenant, owner, { periodMonth: month, locationId: main, requestKey: randomUUID() })).status, "OVERLAPPING_RUN_SCOPE");
    assert.equal((await computePayrollRun(tenant, owner, { periodMonth: month, locationId: null, requestKey: randomUUID() })).status, "PERIOD_LOCKED");
    const exported = await getPayrollRunForExport(tenant, owner, run.id);
    assert.equal(exported.status, "OK");

    // Branch-restricted users cannot see an all-branch run; other tenants cannot read rows at all.
    await query("INSERT INTO bms_user_allowed_locations(tenant_id,user_id,location_id) VALUES ($1,$2,$3)", [tenant, manager, second]);
    assert.equal((await getPayrollRunForExport(tenant, manager, run.id)).status, "NOT_FOUND");
    assert.equal((await voidPayrollRun(tenant, manager, { runId: run.id, reason: "FAKE", confirmed: true })).status, "BRANCH_FORBIDDEN");
    const c = await getClient();
    try {
      await beginTenantTx(c, other);
      assert.equal((await c.query("SELECT count(*)::int n FROM bms_payroll_runs WHERE id=$1", [run.id])).rows[0].n, 0);
      assert.equal((await c.query("SELECT count(*)::int n FROM bms_payroll_time_entries WHERE tenant_id=$1", [tenant])).rows[0].n, 0);
      await c.query("ROLLBACK");
    } finally { c.release(); }

    // Audit rows carry no wage amounts.
    const audits = await query(`SELECT action,meta::text meta FROM bms_audit_log WHERE tenant_id=$1 AND action LIKE 'payroll.%'`, [tenant]);
    assert.ok(audits.rowCount! >= 6);
    for (const row of audits.rows) assert.doesNotMatch(row.meta, /40000|rate_minor|grossMinor/);
  } finally {
    await cleanup([tenant, other]);
  }
});

test("payroll: branch privacy, last-computer approval, closed branches, and no entry slipping past an approval", async () => {
  await assertDisposableDb();
  const tenant = randomUUID(), month = "2031-05";
  try {
    await query("INSERT INTO bms_tenants(id,name,slug,plan) VALUES ($1,'FAKE payroll',$2,'business')", [tenant, `fake-payroll-${tenant}`]);
    await query("INSERT INTO bms_store_profile(tenant_id,currency) VALUES ($1,'THB')", [tenant]);
    const branch: string[] = [];
    for (const [i, code] of ["A", "B"].entries()) branch.push((await query(`INSERT INTO bms_locations(tenant_id,code,name,branch_code,is_head_office,active)
      VALUES ($1,$2,$2,$3,$4,TRUE) RETURNING id`, [tenant, `FAKE-${code}`, i ? "00001" : "00000", i === 0])).rows[0].id);
    const user = async (label: string) => (await query(`INSERT INTO users(name,username,email,role,role_id,tenant_id,password_hash,fake_test)
      SELECT $2,$2,$2,'Administrator',id,$1,'x',TRUE FROM roles WHERE name='Administrator' ORDER BY id LIMIT 1 RETURNING id`,
      [tenant, `fake-${label}-${tenant}@example.invalid`])).rows[0].id as string;
    const owner = await user("owner"), manager = await user("manager"), third = await user("third"), branchLead = await user("lead");
    const staffA = await user("staff-a"), staffB = await user("staff-b");
    const rule = await createPayrollRuleSet(tenant, owner, { title: "FAKE rules", sourceNote: "FAKE memo", rules, requireSecondApprover: true }) as any;
    assert.equal((await approvePayrollRuleSet(tenant, manager, { ruleSetId: rule.ruleSet.id, reviewNote: "Checked", confirmed: true })).status, "OK");
    for (const [userId, locationId] of [[staffA, branch[0]], [staffB, branch[1]]])
      assert.equal((await addPayrollRate(tenant, owner, { userId, locationId, payBasis: "DAILY", rate: "400", effectiveFrom: "2031-01-01" })).status, "OK");
    const record = (userId: string, locationId: string, day: string) => recordPayrollTimeEntry(tenant, owner, { userId, locationId,
      startedAt: `${month}-${day}T09:00:00+07:00`, endedAt: `${month}-${day}T17:00:00+07:00`, breakMinutes: 0 }) as any;
    const confirm = (entryId: string) => confirmPayrollTimeEntry(tenant, manager, { entryId, expectedVersion: 1, otApproved: false, confirmed: true });
    const first = await record(staffA, branch[0], "05"), closing = await record(staffB, branch[1], "05");
    assert.equal((await confirm(first.entryId)).status, "OK");

    // Work done before a branch closed can still be confirmed.
    await query("UPDATE bms_locations SET active=FALSE WHERE id=$1", [branch[1]]);
    assert.equal((await confirm(closing.entryId)).status, "OK");
    assert.equal((await record(staffB, branch[1], "06")).status, "BRANCH_NOT_FOUND", "no new work at a closed branch");
    await query("UPDATE bms_locations SET active=TRUE WHERE id=$1", [branch[1]]);

    const compute = async (actor: string) => (await computePayrollRun(tenant, actor, { periodMonth: month, locationId: null, requestKey: randomUUID() }) as any).run;
    await compute(owner);
    const run = await compute(manager);

    // A lead limited to one branch sees neither the other branch's pay nor the all-branch total.
    await query("INSERT INTO bms_user_allowed_locations(tenant_id,user_id,location_id) VALUES ($1,$2,$3)", [tenant, branchLead, branch[0]]);
    const limited = await payrollWorkspace(tenant, branchLead, { periodMonth: month }) as any;
    assert.deepEqual(limited.rates.map((rate: any) => rate.userId), [staffA]);
    assert.deepEqual(limited.runs, []);
    const full = await payrollWorkspace(tenant, owner, { periodMonth: month, locationId: branch[0] }) as any;
    assert.equal(full.rates.length, 2);
    assert.equal(full.runs.length, 1);

    const approve = (actor: string) => approvePayrollRun(tenant, actor, { runId: run.id, expectedVersion: run.version, approvalNote: "Reviewed", confirmed: true });
    assert.equal((await approve(manager)).status, "SECOND_APPROVER_REQUIRED", "the last person to compute cannot approve their own figures");
    assert.equal((await approve(owner)).status, "SECOND_APPROVER_REQUIRED");

    // An entry being saved while the month is approved must be seen by one side or the other.
    const c = await getClient();
    try {
      await beginTenantTx(c, tenant);
      await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 1745))", [`payroll-run:${tenant}:${month}`]);
      let settled = false;
      const late = record(staffA, branch[0], "07").finally(() => { settled = true; });
      await new Promise((done) => setTimeout(done, 400));
      assert.equal(settled, false, "an entry waits for whoever is changing the month");
      await c.query("COMMIT");
      assert.equal((await late).status, "OK");
    } finally { c.release(); }
    assert.equal((await approve(third)).status, "RECOMPUTE_REQUIRED");
  } finally { await cleanup([tenant]); }
});

test("payroll: a mistaken rate can be replaced until its month is approved, other branches' pay is off limits, and a late holiday is flagged", async () => {
  await assertDisposableDb();
  const tenant = randomUUID(), month = "2031-07";
  try {
    await query("INSERT INTO bms_tenants(id,name,slug,plan) VALUES ($1,'FAKE payroll',$2,'business')", [tenant, `fake-payroll-${tenant}`]);
    await query("INSERT INTO bms_store_profile(tenant_id,currency) VALUES ($1,'THB')", [tenant]);
    const branch: string[] = [];
    for (const [i, code] of ["A", "B"].entries()) branch.push((await query(`INSERT INTO bms_locations(tenant_id,code,name,branch_code,is_head_office,active)
      VALUES ($1,$2,$2,$3,$4,TRUE) RETURNING id`, [tenant, `FAKE-${code}`, i ? "00001" : "00000", i === 0])).rows[0].id);
    const user = async (label: string) => (await query(`INSERT INTO users(name,username,email,role,role_id,tenant_id,password_hash,fake_test)
      SELECT $2,$2,$2,'Administrator',id,$1,'x',TRUE FROM roles WHERE name='Administrator' ORDER BY id LIMIT 1 RETURNING id`,
      [tenant, `fake-${label}-${tenant}@example.invalid`])).rows[0].id as string;
    const owner = await user("owner"), manager = await user("manager"), lead = await user("lead"), staff = await user("staff");
    await query("INSERT INTO bms_user_allowed_locations(tenant_id,user_id,location_id) VALUES ($1,$2,$3)", [tenant, lead, branch[1]]);
    const rule = await createPayrollRuleSet(tenant, owner, { title: "FAKE rules", sourceNote: "FAKE memo", rules, requireSecondApprover: false }) as any;
    assert.equal((await approvePayrollRuleSet(tenant, manager, { ruleSetId: rule.ruleSet.id, reviewNote: "Checked", confirmed: true })).status, "OK");
    const rate = (actor: string, locationId: string, amount: string, day = "01") =>
      addPayrollRate(tenant, actor, { userId: staff, locationId, payBasis: "DAILY", rate: amount, effectiveFrom: `${month}-${day}` }) as any;
    const wrong = await rate(owner, branch[0], "5000");
    assert.equal((await rate(owner, branch[0], "500")).status, "CONFLICT", "two live rates for one date stay impossible");
    // A manager limited to branch B can neither re-home nor void someone paid by branch A.
    assert.equal((await rate(lead, branch[1], "900", "02")).status, "BRANCH_FORBIDDEN");
    assert.equal((await voidPayrollRate(tenant, lead, { rateId: wrong.rateId, reason: "FAKE typo", confirmed: true })).status, "BRANCH_FORBIDDEN");
    assert.equal((await voidPayrollRate(tenant, owner, { rateId: wrong.rateId, reason: "FAKE typo", confirmed: true })).status, "OK");
    assert.equal((await voidPayrollRate(tenant, owner, { rateId: wrong.rateId, reason: "FAKE typo", confirmed: true })).status, "NOT_FOUND");
    const right = await rate(owner, branch[0], "500");
    assert.equal(right.status, "OK");

    const entry = await recordPayrollTimeEntry(tenant, owner, { userId: staff, locationId: branch[0],
      startedAt: `${month}-10T09:00:00+07:00`, endedAt: `${month}-10T17:00:00+07:00`, breakMinutes: 0 }) as any;
    assert.equal((await confirmPayrollTimeEntry(tenant, manager, { entryId: entry.entryId, expectedVersion: 1, otApproved: false, confirmed: true })).status, "OK");
    const compute = async () => (await computePayrollRun(tenant, owner, { periodMonth: month, locationId: null, requestKey: randomUUID() }) as any).run;
    let run = await compute();
    assert.equal(run.grossMinor, "50000", "the corrected rate pays, not the voided one");
    assert.deepEqual(run.result.lines[0].issues, []);
    assert.equal((await payrollWorkspace(tenant, owner, { periodMonth: month }) as any).rates[0].rateMinor, "50000");

    // The calendar changed after the draft: approval must ask for a new look, and say why.
    assert.equal((await addPayrollHoliday(tenant, owner, { holidayDate: `${month}-10`, name: "FAKE late holiday" })).status, "OK");
    assert.equal((await approvePayrollRun(tenant, manager, { runId: run.id, expectedVersion: run.version, approvalNote: "Looks fine", confirmed: true })).status, "RECOMPUTE_REQUIRED");
    run = await compute();
    assert.deepEqual(run.result.lines[0].issues, ["HOLIDAY_PAID_AS_WORKDAY"]);
    assert.equal(run.blockingIssueCount, 0, "a deliberate workday stays payable");
    assert.equal((await approvePayrollRun(tenant, manager, { runId: run.id, expectedVersion: run.version, approvalNote: "Looks fine", confirmed: true })).status, "OK");
    assert.equal((await voidPayrollRate(tenant, owner, { rateId: right.rateId, reason: "FAKE too late", confirmed: true })).status, "PERIOD_LOCKED");
    // The approved month was paid without this rate, so a rate from an earlier, still open month is refused too.
    const backdated = (effectiveFrom: string) => addPayrollRate(tenant, owner,
      { userId: staff, locationId: branch[0], payBasis: "DAILY", rate: "650", effectiveFrom });
    assert.equal((await backdated("2031-05-01")).status, "PERIOD_LOCKED");
    assert.equal((await backdated("2031-08-01")).status, "OK", "months after the approved one stay open");

    // bms_app may void a rate but never rewrite its amount.
    const c = await getClient();
    try {
      await beginTenantTx(c, tenant);
      await assert.rejects(c.query("UPDATE bms_payroll_employee_rates SET rate_minor=1 WHERE id=$1", [right.rateId]), /permission denied/);
    } finally { await c.query("ROLLBACK"); c.release(); }
  } finally { await cleanup([tenant]); }
});
