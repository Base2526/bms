# Payroll & OT (`10.174`)

`/admin/payroll` computes **gross** pay for a month from approved wage rules, employee rates and
**confirmed** time entries. Status: source implementation, verified on a throwaway restored
database only. It is not applied to production and no role is granted access by default.

## What it is and is not

| It does | It does not |
| --- | --- |
| Daily and monthly rates, OT, work on holidays and OT on holidays | Withholding tax, social security, provident fund, loans or other deductions |
| Per-employee and per-branch totals, review, approval, void | Payslips, bank transfers, or payments |
| Excel/PDF export of a run, labelled DRAFT until approved | Accounting entries or expense rows |
| Import of accepted and ended roster shifts as *recorded* time | Treat a roster (plan) as proof that someone worked |

## Wage rules (`bms_payroll_rule_sets`)

A rule set is versioned: `DRAFT → APPROVED → RETIRED`, and a tenant has at most one APPROVED set.
Approving a new set retires the previous one. Fields:

- standard minutes per day (default 480)
- monthly divisor days (default 30)
- workday OT rate (default 1.5×)
- holiday-work rate for monthly staff (default 1.0× on top of salary)
- holiday-work rate for daily staff (default 2.0×)
- holiday OT rate (default 3.0×)
- `ot_requires_approval`
- `require_second_approver`
- a source note, and a review note recorded at approval

The defaults mirror common Thai practice, but **BMS does not certify them**. The page says so; a
responsible person must check the numbers against the law and the employment contracts before
approving. A rule set that requires a second approver cannot be approved by its creator, and runs
under it cannot be approved by whoever computed them.

## Rates, holidays, time

- **Rates** (`bms_payroll_employee_rates`): append-only rows per user, with home branch, pay basis
  (DAILY/MONTHLY), amount and an effective-from date. There is no edit — add a new row.
  A rate entered by mistake can be **voided** with a reason (`10.180`) and entered again, until a month it
  pays is approved. A user limited to some branches cannot add or void a rate for someone whose current
  rate belongs to another branch.
- **Holidays** (`bms_payroll_holidays`): the shop's own payroll calendar, for one branch or for all
  branches. It is separate from the display-only master holidays (`10.80`).
- **Time entries** (`bms_payroll_time_entries`):
  - Fields: start/end (at most 24 h), break minutes, day type, and an `ot_approved` flag.
  - Statuses: `RECORDED → CONFIRMED`, or `VOID`.
  - Rules:
    - The database rejects confirmation by the employee themself (`confirmed_by <> user_id`).
    - Overlapping live entries for one person are rejected.
    - Corrections made while confirming keep the before-values in the event log.
- **Roster import**: only PUBLISHED shifts that were accepted *and* ended, for a user-id
  assignment. Time is clamped to `max(start, accepted) → min(end, ended)`. Each shift imports once,
  and every imported entry still needs confirmation.

## Calculation (`payrollCalc.ts`, pure)

- **Per-minute rate:**
  - DAILY: rate ÷ standard minutes.
  - MONTHLY: rate ÷ (divisor days × standard minutes).
- **Base pay:**
  - DAILY: paid for regular minutes worked.
  - MONTHLY: paid the full month only when the rate's home branch is in the run's scope.
- **Holiday work:** paid at the holiday rate for the basis.
- **OT (minutes beyond the standard day):** counted over the whole work date, so a split shift can
  earn OT. A run for one branch counts only the time worked at that branch. Paid at the workday or holiday OT rate. Unapproved OT is
  **unpaid and flagged**.
- **No work time in the month:** monthly staff are still paid in full, with a warning to check that
  the person still works there. It does not block approval; BMS has no end-of-employment date.
- **Holiday added after the time was recorded:** the entry keeps its saved day type. The run warns that a
  holiday is paid as a workday and must be recomputed; void and record the entry again if that is wrong.
- **Money** is BigInt minor units with half-up rounding.
- **Blocking issues**, which prevent approval:
  - no rate
  - the rate changed inside the month
  - unconfirmed entries
  - invalid entry times

## Runs (`bms_payroll_runs`, `bms_payroll_run_lines`)

One live run per month per scope: one branch, or all branches. Branch runs and an all-branch run
for the same month cannot coexist.

- **Computing a run:**
  - Recomputing replaces the DRAFT's lines.
  - It stores an input fingerprint (SHA-256).
- **Approving a run:**
  - Approval recomputes the fingerprint and refuses with `RECOMPUTE_REQUIRED` if any input changed.
  - It needs zero blocking issues.
  - With `require_second_approver`, neither the person who opened the draft nor the last person who
    computed it may approve it.
  - Entries, rates, holidays, computing and approving take turns on the month, so an entry saved
    during an approval is either in the figures or refused.
  - Work at a branch that has since closed can still be confirmed, computed and approved.
  - An APPROVED run locks that month's entries, rates and holidays (`PERIOD_LOCKED`). Void the run
    to change them.

Each run is summarised per employee and per branch. The branch summary (`summarizePayrollByBranch`,
also the "By branch" sheet in Excel/PDF) groups employees by their home branch — the branch on their
pay rate. Someone who worked shifts at another branch still counts once, at their home branch;
employees without a rate are counted but add nothing to gross.

All writes go through `beginTenantTx()` with FORCE RLS and audit in the same transaction; audit rows
never store amounts.

## Permissions

`payroll.view`, `payroll.manage` and `payroll.approve` are **not seeded** to any role. The
Administrator super-role has them, so every shop Administrator can see and change pay as soon as
this is deployed. Grant them to other roles per shop at `/admin/permissions` after the shop
decides who may see pay. Branch-restricted users see and export only their branches:
no rates of other branches, and no all-branch run.

## Rollout

1. Apply `10.174` with `psql -1` on the target. It adds tables only. Rollback (footer of the migration):
   hide the page and revoke `payroll.*`, export approved runs to keep as records, then drop the
   tables in the listed order after the code is reverted.
2. Deploy the web code.
3. Grant `payroll.*` to the chosen roles.
4. Have the responsible person review and approve a rule set.
5. Run one month in parallel with the existing payroll process and compare totals before relying on
   it.

Tests: `scripts/payroll-contract.test.mts` (pure) and `scripts/payroll-db-contract.test.mts`
(throwaway DB). The DB contract applies the migration twice and runs a two-tenant workflow:
record → confirm → compute → approve → lock → void.
