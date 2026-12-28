# Database

## Branch of a payment without an order (`10.186`)

Replaces the function `bms_realtime_payments_trigger()` from `9.71`. It took the branch from the order only, so a table-reservation
deposit or a board-game pass payment queued a branch event without a branch; the dispatcher refused it and no screen refreshed. The
branch now also comes from the reservation or the pass plan. A pass valid in every branch sends only the dashboard refresh. The file also
grants the trigger's owner `SELECT` on the few columns it reads: a missing grant would roll back the payment itself, so apply the whole
file, never the function alone. No row changes and it is safe to run twice. It is not in schema-readiness, because payments work without
it. To go back, run the function and its `OWNER` line from `9.71` again; the grants can stay.

## Deposits on orders without a shift (`10.185`)

`10.183` took the receiving shift from the order, so deposits on web and Inbox orders were skipped. This file fills them from the
deposit row. Data only, open deposits only, safe to run twice; it needs `10.183`. **Run it again right after the web deploy**, because
the old build keeps writing deposits without the column until then. The file holds a read-only `SELECT` that counts the rows it will
change. A report recomputed for an earlier shift may rise; the total frozen when that shift closed does not. It is not in
schema-readiness, since it changes rows and no structure. To go back, return to the previous code and keep the values.

## Cancelled campaign drafts (`10.184`)

Adds the status `CANCELLED` to retention campaigns and their recipients. The rule "one campaign per customer per month" becomes a
partial unique index that ignores cancelled rows, so a draft nobody approved no longer holds its customers for the whole month.
Cancelled rows stay as evidence. No row changes and it is safe to run twice; it rebuilds one small index and two `CHECK` constraints.
Declared in schema-readiness, because creating a campaign draft relies on the new index. To go back, return to the previous code and
leave the database as it is: once a customer has a cancelled and a live row in one month, the old rule can no longer be restored.

## Shift that received a deposit (`10.183`)

`bms_payments.received_shift_id` names the register shift that took a deposit instalment. Settling the deposit used to re-stamp the
order with the collecting shift, so cash taken yesterday appeared in today's drawer. Shift totals now use this column when it is set
and the order's shift otherwise. The migration fills it for deposits that are still open; bills already settled keep their old figures.
Declared in schema-readiness: deposits, shift reports and shift close read it, so apply it before deploying the code, then apply
`10.185` for orders without a shift. It only adds a column and is safe to run twice. To go back, return to the previous code; the column can stay.

## Order status email queue (`10.181`)

`bms_order_status_emails` holds one row per committed order status change that should reach a customer: order, status key,
transaction time, delivery status, attempts, next attempt, a coded error and the provider message id. No address and no message text
is stored. Unique on `(tenant_id, order_id, status_key, transitioned_at)`; RLS is forced and fails closed; the application role may
insert the first three columns, update delivery columns only, and never delete. Rows leave with their order or tenant. The insert
runs in a savepoint inside the order transaction, so a missing table or a failed insert loses the email, not the order change.
Declared in schema-readiness: without it no status email is sent. Additive and safe to run twice; it changes no existing row. To go
back, return to the previous code first, then drop the table (unsent messages are lost). Rules:
[order.md](../business/order.md). `10.182` adds a partial index for the held-message list that `/admin/orders` asks for every
minute (240,000 rows: 10.8 ms before, 0.06 ms after). It changes no data; without it the list still works.

## Voided pay rates (`10.180`)

Adds `voided_at`, `voided_by` and `void_reason` to `bms_payroll_employee_rates`. A mistaken rate is voided with a reason, never edited
or deleted, and payroll ignores it. Additive and safe to run twice; `/admin/payroll` needs it before deploy (declared in
schema-readiness). To go back, return to the previous code and keep the columns. Details: [payroll.md](../business/payroll.md).

## Business module access and deployment profiles (`10.179`)

- `bms_tenant_module_entitlements` is opt-in per tenant. A missing row preserves legacy access
  behavior; an enrolled row lists only optional modules, with Stock Core always available.
  The tenant Administrator can add modules, but cannot remove enabled modules. `bms_business_module_settings`
  remains a separate display preference and does not grant permissions.
- Module access is a server-side gate in addition to RBAC. Every mapped staff permission requires
  its module entitlement and its existing user permission; entitlement never grants RBAC. POS
  cashier/device checks use the same module map. Order creation checks the channel's owning module
  inside the stock/order transaction. Inventory Insights resolvers and staff AI tools have an
  explicit `INSIGHTS` check because they share the general `report.view` permission with Stock Core.
  Sales/customer/management report reads, scheduled sales digests, generated-report listing and
  download use the same module access rules; inventory reports and Stock Ledger remain Stock Core.
- `bms_tenant_deployment_profiles` stores the deployment and branch policy for new Retail Local
  provisions (`OFFLINE_LOCAL` + `SINGLE_MAIN`). Its absence leaves existing Local installations and
  Cloud tenants unchanged. The profile is metadata and does not implement Local-to-Cloud sync.
- Both tables use FORCE RLS with fail-closed tenant policies. The entitlement table grants
  `bms_app` SELECT/INSERT and column-level UPDATE for additive module lists; it grants no DELETE.
  The deployment profile is readable by `bms_app`; its only insert grant is for the tenant,
  deployment mode and branch policy fields used by new Local provisioning. It has no update/delete grant.
- No existing tenant is backfilled. Rollback is documented in the migration; revert app code first.

## Buffet costing (`10.178`)

Ten tenant tables with FORCE RLS (fail-closed `bms.tenant_id`), all `bms_buffet_*`:
- `packages` / `package_versions`, `plans` / `plan_versions`: current row plus append-only versions. A package stores SKUs, never prices.
- `runs`, `run_packages`: OPEN/CLOSED/FINALIZED/VOID service rounds that pin package and plan versions.
- `stock_links`: one stock movement belongs to at most one round (unique), as ISSUE, RETURN or WASTE.
- `entries`: prepared/served/refill/leftover/waste/guest evidence. Corrected by void and replace; never moves stock.
- `admissions`: which bill lines were sold through which package version and round.
- `requests`: request id + hash for exact retries.

`bms_app` gets SELECT/INSERT and column-level UPDATE on status fields only. Seeds `buffet.view/manage/record` to `Manager`.
Nothing else reads these tables except net profit (guarded by `to_regclass`). Rollout and rollback:
[buffet-costing-th.md](../business/buffet-costing-th.md).

## Payroll & OT (`10.174`)

Seven tenant tables with FORCE RLS (fail-closed `bms.tenant_id`):
- `bms_payroll_rule_sets`: versioned DRAFT/APPROVED/RETIRED, one APPROVED per tenant.
- `bms_payroll_employee_rates`: append-only, unique per user and effective date.
- `bms_payroll_holidays`: per branch or shop-wide; soft removal.
- `bms_payroll_time_entries`: RECORDED/CONFIRMED/VOID. A CHECK enforces `confirmed_by <> user_id`.
  One live entry per roster shift.
- `bms_payroll_runs`: DRAFT/APPROVED/VOID. One live run per tenant, month and scope; a CHECK refuses
  approval while blocking issues remain. Stores the input fingerprint and the result snapshot.
- `bms_payroll_run_lines`.
- `bms_payroll_events`: append-only.

Privileges for `bms_app`:
- `SELECT, INSERT` on every table, `DELETE` only on run lines (recompute).
- Column-level `UPDATE` on the status fields only.
- `UPDATE/DELETE` revoked on events and rates.

Nothing references POS, cash, expense, stock, tax or realtime objects. No role is seeded with
`payroll.*`. Rollback (migration footer): hide the page and revoke the permissions, export approved
runs, then drop the tables.

## Campaign audience and attribution (`10.175`)

- `bms_retention_campaigns.audience_filter JSONB NOT NULL DEFAULT '{}'`, with a CHECK that it is an
  object.
- `bms_retention_campaigns.issue_linked_coupon BOOLEAN NOT NULL DEFAULT FALSE`, with a CHECK that a
  linked coupon exists when it is true.
- `bms_retention_campaign_recipients.coupon_issue_status`: `ISSUED`, `ALREADY_IN_WALLET`,
  `COUPON_UNAVAILABLE` or `FAILED`.

The campaign list and dispatch read these columns, so apply `10.175` before deploying that code.
Additive only; the rollback is to drop the three columns after reverting the code.

## Restaurant opening and campaign planning (`10.173`)

`bms_restaurant_launch_plans` owns a tenant and optional `location_id`;
`bms_restaurant_launch_scenarios` belongs to a plan and points to its current version;
`bms_restaurant_launch_scenario_versions` is append-only normalized input/projection/currency
evidence; `bms_restaurant_launch_requests` stores the idempotency digest and original save result.
All four tables use FORCE RLS with `tenant_id = NULLIF(current_setting('bms.tenant_id', true), '')::uuid`.
Plans/scenarios allow the service's reviewed title/current-version update; versions and request rows
are insert/read only for `bms_app`. The service uses `beginTenantTx()`, server actor/tenant,
expected-version checks, branch access and same-transaction audit. Forecast values never enter a
payment, expense, stock, tax, ledger or actual-profit table.

The same migration adds `bms_store_profile.storefront_theme_color`, constrained to `#RRGGBB`, and
campaign planning columns on `bms_retention_campaigns`: budget in minor units, scheduled instants,
RFM segments, optional loyalty tier UUID array, optional existing coupon UUID, existing product
promotion BIGINT array, and planned channels. References are tenant-validated in the service; they do
not create or mutate coupon/promotion rows. Actual dispatch still uses the pre-existing consented
LINE flow and rechecks linked references before a provider call. The extra channel labels do not
create integrations or provider calls. Apply `10.173` before deploying readers/writers of these
columns. Roll back the app first; the migration carries a rollback note and drops only these planning
columns/tables, never ledger evidence.

## Retail Click & Collect readiness and handover (`10.160`)

`bms_orders` records staff-ready time/actor and physical handover time/actor/proof for
`retail_fulfillment_type='PICKUP'`. The existing order RLS and `bms_app` grants cover the new
columns; no tenant-owned table or new grant is introduced. The check constraint allows only
`ORDER_CODE` for new handovers. Historical audited handovers receive their original audit time
and `LEGACY_UNRECORDED`, without fabricated readiness or recipient evidence. The ready write
checks the branch reservation and records audit in the same tenant transaction. The handover
locks the order, consumes reserved stock and records proof/audit atomically. Apply `10.160`
before the Web binary that selects these columns. Roll back the binary, not the evidence columns.
The DB contract requires an isolated restored database; it has not run in this source review.

`10.161` adds bilingual `order.pickup.ready` email templates without replacing operator-published
versions. The ready email is best-effort and sent only after the ready transaction commits; a
missing customer email or mail-provider failure leaves the recorded order state intact. Apply
`10.161` before enabling the caller and verify publication with the pickup-mail readiness check.

## POS sale replay request digest (`10.157`)

`bms_orders.pos_sale_request_hash` is nullable for non-POS and historical orders. New POS sale and
deposit orders store a SHA-256 digest of the server request at creation, in the same reservation
transaction. Replaying a key with a changed request or a historical NULL digest cannot perform a
write. The read-only POS recovery path can still retrieve a completed historical receipt. The
existing `bms_orders` tenant RLS policy and `bms_app` table grants cover this column; no new table
or policy is introduced. Apply `10.157` before starting Web code that reads or inserts the column.
Kitchen reservations have no payment request yet. The owning restaurant settlement claim binds
the digest under the check and order locks. Retail kiosk reservations initially hash the fixed
proposal and cashier context with a separate prefix, allowing cash correction while unpaid.
Both paths commit the full digest with settlement. A failed payment rolls that change back.

## Manual loyalty adjustment replay (`10.158`)

`bms_loyalty_adjust_idempotency` stores a tenant/key, request digest and original balance result.
The staff mutation requires a key. It takes a tenant/key transaction advisory lock, compares the
request, then commits the result with the points ledger and audit. A changed request returns a
conflict, and an exact retry returns the recorded result without a second point movement. The table
has tenant ID, FORCE RLS requiring the tenant GUC, and `bms_app` SELECT/INSERT grants. Apply before
using the staff loyalty adjustment UI on this release.

## Legacy Inbox and slip visibility (`10.159`)

Migration `10.159` changes only active files with recognized Inbox or payment-slip stored-name
patterns to `private`; repeated runs change no additional rows. The generic file GET also treats
those names as private even while a historical row still says `public`, including no-store caching.
Run `db/checks/legacy-sensitive-files-readonly.sql` with an authorized read-only target role before
and after migration to count matching rows by visibility and missing tenant ownership. No target
counts were available in the source review. An old bare Inbox file URL cannot be resent to an
external provider after the private migration; staff must attach it through the signed Inbox upload
route. Do not restore public visibility as a rollback.


The proposed Android Kiosk QR self-checkout has [design and release gates](../business/android-kiosk-self-checkout-design-th.md),
but this change adds no quote, reservation, payment-attempt or print-job table and no migration.
Existing POS payment, order, pickup-queue and Kiosk submission rows retain their current
authority and lifecycle. Printer configuration is a non-secret, device-local preference.

## Order entry and restaurant line origins (`10.152`)

`bms_order_entry_origins` freezes a trusted server entry path for newly created non-restaurant
orders. `bms_restaurant_staff_item_origins` freezes direct POS staff adds;
`bms_restaurant_qr_item_origins` freezes newly accepted QR item-to-check-item links because the
older QR `accepted_check_item_id` column is mutable. Each table has a tenant-keyed order/item FK,
FORCE RLS denying a missing tenant GUC, and `bms_app` SELECT/INSERT without UPDATE/DELETE. The
writers add evidence in the order/check acceptance transaction; an unapplied migration leaves
the source unknown without blocking the existing order path. The existing `10.149` Kiosk line link
is the Kiosk authority. The invoker functions `bms_restaurant_check_item_origin()` and
`bms_order_origin_kind()` classify conflicting or missing links as unknown/partial; current order
items determine ownership after kitchen rounds and split/merge. No table here allocates payments,
refunds, discounts or VAT. See [order-origin.md](../business/order-origin.md). The isolated fixture
checks SQL/RLS but is not proof of full-schema deployment or settlement.

## Outpatient clinic technical pilot (`10.141`–`10.143`)

Flag-disabled, one-active-branch pilot. `bms_clinic_patients` owns patient UUID/HN separately from CRM;
`bms_clinic_patient_contacts` records staff-verified contacts without granting portal access.
`bms_clinic_staff` grants explicit clinic roles; `bms_clinic_break_glass` holds 15-minute clinician
emergency access with reason. `10.143` adds `revoked_at`/`revoked_by` and a tenant-keyed actor FK;
the clinician's own revocation shortens `expires_at` in the same transaction, so rollback to an
older app cannot reopen the grant. `bms_app` may update only these three revocation fields.
`bms_clinic_appointments` has tenant-scoped request-key uniqueness and
GiST exclusion constraints for practitioner and room overlap. `10.142` adds append-only
`bms_clinic_appointment_reschedules` with a tenant-scoped request key and payload hash, so an old
retry cannot revert a later move. It has tenant-keyed FKs, FORCE RLS and `bms_app` SELECT/INSERT
grants without UPDATE/DELETE. `bms_clinic_encounters` stores only the mutable draft and optimistic
version; `bms_clinic_signed_notes` is append-only, with addenda linked
to their source. `bms_clinic_attachments` stores bounded PDF/PNG/JPEG bytes outside generic `files`.
`bms_clinic_charge_sheets` and lines freeze reviewed non-stock, VAT-N service prices before atomically
linking an ordinary BMS order. A prescription note never moves stock.

Every table has tenant-keyed FKs, FORCE RLS with a missing-GUC deny policy and explicit `bms_app`
grants; signed notes and attachments have no UPDATE/DELETE grant and have immutable triggers.
Sensitive writes audit in the tenant transaction, reads write `bms_security_events` without clinical
text. No migration or archetype opens the feature; see [pilot scope](../business/clinic-pilot-technical-th.md).
The phase 1 calendar bound changes no schema: a tenant-scoped read fetches at most 501 rows to
report whether the first 500 are incomplete. The disposable fixture check does not replace a
restored BMS-schema rehearsal; see [phase 1 evidence](../business/clinic-phase1-acceptance-2026-11-26-th.md).

## POS device credential issuance (existing tables)

### Open retail sale lines (`10.129`)

`bms_order_open_items` stores tenant/order FK, immutable sale label, integer qty,
unit/line amount and `V`/`N` VAT category. It has no SKU or inventory link.
`bms_pos_return_open_items` stores tenant/return/open-line FK, returned qty and
allocated refund. Both tables have tenant RLS and `bms_app` SELECT/INSERT and
sequence grants. Migration `10.130` revokes UPDATE/DELETE from `bms_app` so a
return or void adds evidence without rewriting the sale or an earlier return.
The Manager role gains `pos.open_item.sell`; existing permissions and cashier PIN
still apply. Negative open-line IDs in POS return and financial-snapshot APIs are
an adapter namespace for these positive DB IDs; they are never inventory IDs.
Apply this migration before the application because ordinary POS receipts, history,
tax and sales evidence query these tables unconditionally.

`issuePosDeviceToken()` updates `bms_pos_devices.token_hash/token_issued_at` and inserts the
`pos.device.token.issue` row in `bms_audit_log` on the same client inside `beginTenantTx()`.
The authenticated Admin supplies editor/audit attribution; device lookup is constrained by both
tenant and device ID. A missing device writes nothing, and audit/update failure rolls back rotation.
Only the SHA-256 hash is stored; raw tokens and QR contents never enter audit metadata. The QR
workflow introduces no new table or migration and does not change token lifetime.

Migration [`10.187`](../../db/migrations/10.187__bms_pos_runtime_readiness.sql) adds a unique
partial index on `bms_pos_devices.token_hash` for device authentication. It permits multiple
unpaired devices with `NULL` hashes. Device authentication already throttles the
`last_seen_at` write to once per minute per register.

## Operations quality and lot holds (`10.98`)

Four FORCE-RLS tables with strict missing-GUC denial, composite tenant FKs, bms_app SELECT/INSERT
and narrow UPDATE grants (no DELETE): `bms_operation_quality_cases` (OPEN/INVESTIGATING/REVIEW/
CLOSED, version, owner/due/facts/hypothesis/findings, canonical run and optional source references),
`bms_operation_lot_holds` (ACTIVE/RELEASED, unique active tenant/lot, base unit, inherited return
hold), `bms_operation_quality_decisions` (RELEASE/DISPOSE, PENDING/APPLIED/REJECTED, frozen hold/
quantity/run identity+version, different proposer/reviewer, wastage movement),
`bms_operation_quality_events` (append-only decision/snapshot evidence). Existing team notices
accept QUALITY. Manager receives four quality permissions. Tenant purge removes H before G/E/lots.

Inventory/lot locks serialize holds with consumption. Holds change no balances/value; canonical
approved disposal changes stock/lot/movement/value/decision/audit/idempotency in one transaction.
Held returns inherit restrictions and invalidate current inspection evidence. Online shipping
records exact lot allocations and full returns restore them, without historical backfill.
Apply before all new stock writers/readiness/report code. No new realtime trigger. Rollback cannot
run a hold-unaware writer with active holds. See [H workflow](../business/operation-production.md#release-h--quality-cases-lot-holds-and-impact-evidence).

## Operations materials and receipt evidence (`10.97`)

Six FORCE-RLS tenant tables with strict missing-GUC denial and bms_app grants:
`bms_operation_material_plans` (DRAFT/CONFIRMED/CLOSED/CANCELLED, version, branch, <=7 dates,
canonical run, current snapshot/fingerprint), `bms_operation_material_sources` (frozen production
membership/priority, unique active membership), `bms_operation_material_links` (immutable PO item OR
approved branch-request allocation), `bms_operation_material_inspections` (canonical review run,
frozen quantities/lot/date, PENDING/POSTED/REJECTED/CANCELLED, consumed approval evidence),
`bms_purchase_receipt_evidence` (append-only G receipt/PO-item/branch/lot/movement identity,
unique tenant/movement), `bms_operation_material_events` (append-only decisions and saved snapshots).
Composite tenant FKs protect source/run/PO-item/request links; only narrow decision columns are
updateable. App role cannot delete evidence. Authorized whole-tenant purge unwinds G then A–F;
ordinary PO/task deletion cannot erase receiving provenance.

Dependencies: 10.87/10.88, 10.91–10.96, existing purchase/lot/valuation schema. Apply before app,
including branch PO allocation and weekly reporting. No new realtime trigger; purchase receipt
retains existing transactional events. `receivePurchaseOrderInTx` never commits: composing callers
must roll back non-success. Existing public wrapper retains POS idempotency and post-commit restock.
No historical receipt backfill. Rollback disables G entry points but retains tables/evidence.
See [workflow and limits](../business/operation-production.md#release-g--materials-replenishment-and-inspected-receiving).


## Operations standards and improvement (`10.95`)

`10.96` additionally allows immutable TRAINED learning evidence, distinct from ACK/PASS/PRACTICE.
Apply both before F. Rollback retains the wider constraint and all evidence.
Schema readiness checks the validated constraint definition for TRAINED, not only table existence.

Seven FORCE-RLS tenant tables: `bms_operation_standards` (immutable family/version/source, one ACTIVE,
self-referenced ack/training bases), `bms_operation_learning` (append-only ACK/PASS/PRACTICE; unique
ACK per staff/basis), `bms_operation_issues` (OPEN/CLOSED, versioned decision fields/open-cycle time),
`bms_operation_issue_sources` (unique action membership), `bms_operation_improvements` (canonical
run, immutable target/baseline, optional review), `bms_operation_weekly_reviews` (append-only
branch/week/version), `bms_operation_improvement_events` (append-only history). Composite tenant FKs;
missing tenant GUC denies. bms_app updates only SOP status and issue decision fields.

New weekly snapshot JSON pins `ack_basis_id`, `training_basis_id`, `acknowledgement_id`,
`training_id` and `assessment_id` for each readiness row. Learning row IDs are strings (bigserial),
NULL means no evidence. Same-verdict reassessment changes the fingerprint; old immutable snapshots
retain their original shape without backfilling guessed evidence. Detail learning reads match ACK
only to its acknowledgement basis and TRAINED/PASS/PRACTICE only to their training basis.

Nullable `bms_operation_production_waste.movement_id` binds new waste to its exact canonical movement
in the same stock transaction. Historical NULL stays unknown. Depends on 10.91–10.94 and 10.67;
no new stock action/realtime trigger. [Workflow/rollback](../business/operation-improvement.md).

## Operations production (`10.94`)

`bms_operation_production`: one branch, canonical run and pinned recipe/output/BOM/SOP snapshot;
DRAFT → READY → POSTED, or CANCELLED before posting, optimistic version and dated output lot.
`bms_operation_production_inputs`: append-only actual inputs, source lot allocations and canonical
movement IDs. `bms_operation_production_events`: append-only actor/reason history.
`bms_operation_production_waste`: append-only link to existing wastage, exact output lot and optional
same-run corrective action. All four tenant tables use FORCE RLS, strict missing-GUC denial and
bms_app grants; only batch state fields are mutable. Dependencies: 10.91–10.93, existing recipe/lot
and 10.67 valuation tables. New movement kinds PRODUCTION_OUT/PRODUCTION_IN transfer material value
without counting conversion as expense. No new realtime triggers; inventory's existing triggers fire.
Read details and rollback in [production workflow](../business/operation-production.md).

### Factory production extension (`10.122`–`10.127`)

`10.122` creates tenant/branch/output `bms_factory_qc_policies` (required/due minutes/version).
`10.123` creates immutable-version `bms_factory_boms` and `bms_factory_bom_items`, adds nullable
`factory_bom_id` to production, and makes `recipe_id` nullable with an exactly-one-source check.
`10.124` creates `bms_factory_demands` (OPEN/ORDERED/CANCELLED, required CRM customer, output,
quantity/due, linked order), plus nullable production `factory_demand_id`. `10.125` creates
`bms_factory_machines` and optional machine/time/rejected/labor/energy evidence on production.
`10.126` adds an explicit eligible QC case owner to policy settings; existing legacy rows may be
null and are checked against the posting actor before use.
`10.127` pins output and component base units on BOM versions. It deactivates older unitless BOMs
because their original units cannot be reconstructed safely; existing production snapshots remain
unchanged. New active versions require pinned units, and planning refuses catalog unit drift.
New tables have tenant FKs, FORCE RLS, missing-GUC denial, bms_app read/insert and narrow update
grants. BOM items and posted production evidence have no app DELETE/UPDATE authority. Factory
machine actual intervals are guarded in the service under a per-machine transaction lock. Demand
conversion calls the existing order writer in the demand transaction; no order/stock state is
inferred from planning demand. Apply all six migrations after `10.98` before new app code; a
rollout must never deploy a writer that reads the policy/BOM tables before they exist. No destructive
down migration or historical backfill. [Operator flow](../business/operation-production.md#factory-extension-for-plastic-twine-and-straws-1012210127).

## Operations checklists / food-safety evidence (`10.91`–`10.93`)

Nine new tenant-owned tables: `bms_operation_templates` (immutable family/version content,
one ACTIVE version), `bms_operation_runs` (branch/station snapshot and optimistic state),
`bms_operation_results` (append-only item revisions), `bms_operation_actions` (one corrective
action per run/item), `bms_operation_evidence` (private file association),
`bms_operation_events` (append-only actor history), `bms_operation_commands` (tenant/actor/key
idempotency), `bms_operation_schedules` (pinned template/timezone/weekday), and
`bms_operation_occurrences` (unique schedule/instant). Composite tenant FKs protect branch,
template and run references; staff/station/file associations are validated by the service.

Runs: OPEN/IN_PROGRESS/SUBMITTED/APPROVED/REJECTED/VOID. Actions:
OPEN/IN_PROGRESS/RESOLVED/VERIFIED. Only template status is updateable by `bms_app`;
result/event/evidence/command/occurrence grants are append-only. Run/action/schedule UPDATE
grants are column-limited: run snapshots and template contents cannot be overwritten by `bms_app`.
All nine tables have
fail-closed FORCE RLS. Service decisions and audit rows share `beginTenantTx`.
`files` receives column-limited INSERT and sequence grants for private image registration.
Existing users/roles/branch/station/file/audit schema and read grants are prerequisites.
No stock/money or realtime trigger is added; workspace uses bounded polling.
See [workflow, privacy, scheduling and rollback](../business/operation-checklists.md).

Release C adds `bms_operation_policies` (one versioned supervisor/reminder policy per tenant/branch),
`bms_operation_notices` (recipient + dedup key unique; only read_at mutable), and
`bms_operation_escalations` (OPEN → ACKNOWLEDGED → CLOSED; one non-closed row per tenant/run).
All have forced fail-closed tenant RLS, explicit column UPDATE grants and composite tenant FKs.
Supervisor references are text user IDs validated against current tenant, RBAC and branch at each
delivery; changes to policy never rewrite existing escalation recipients. Explicit audited REROUTE
changes recipient and resets acknowledgment. APPROVED/VOID closes active escalation in the same tx.
Run `followup_at` is mutable sweep bookkeeping, indexed for oldest-first bounded claims. No trigger.
Notices and escalation creation are in the originating business transaction, or a cron tenant tx
holding the parent run lock. No generic `notifications` rows or external delivery are produced.
Command idempotency reuses `bms_operation_commands`; follow-up fingerprints are namespaced.
Report queries read historical results without new score/history tables or writes.

Release D adds five FORCE-RLS tables with tenant/branch composite FKs and explicit grants:
`bms_operation_rosters` (DRAFT/PUBLISHED/CANCELLED, person/time interval, optimistic version,
accept/end acknowledgments), `bms_operation_handovers` (DRAFT/SUBMITTED/RECEIVED/CANCELLED,
one non-cancelled per roster, JSON source snapshots, recipient/due/version),
`bms_operation_team_events` (append-only), `bms_operation_team_notices` (unique recipient/dedup
key; read_at only mutable), and `bms_operation_daily_reviews` (append-only branch/Bangkok-day/
version, fingerprint, snapshot, note/reviewer). Team event sequence grants are explicit. Mutable
roster/handover columns are limited; service state rules freeze published roster content and
submitted handover snapshots. No history DELETE grant, POS/FIFO/payroll table or realtime trigger.
Schedules gain assignment_mode FIXED (back-compatible) / DUTY and duty_key. Runs gain immutable
assignment_evidence. Policies gain opt-in use_duty_supervisor and supervisor_duty_key; existing
static supervisor is the fallback. Handover followup_at is sweep bookkeeping only.
Tenant-wide publish advisory lock serializes cross-branch same-person overlap checks. Parent run
locks precede action locks; handover receipt does not acquire or mutate task ownership. Explicit
transfer invokes the canonical service in the handover transaction with the original due time.
Daily confirmation uses a serializable snapshot, source fingerprint and prior version. D command
fingerprints are namespaced in the existing actor/key ledger. Apply 10.93 before serving this app;
no migration probe bypasses missing columns on the existing checklist path.

## Branch requisition planning (`10.87`)

`bms_branch_requisitions` stores the destination, Bangkok-day `REQ-` number, creator, date,
NORMAL/URGENT priority and optimistic version. States are DRAFT, SUBMITTED, APPROVED,
REJECTED (all lines approved at zero), CLOSED and CANCELLED. `bms_branch_requisition_items`
stores catalog SKU/variant/name snapshots and integer requested/approved quantities (approved
between zero and requested); draft editing replaces lines before any fulfilment link exists.

`bms_branch_requisition_transfers` links each transfer item to exactly one request item.
`bms_branch_requisition_purchases` allocates quantities to PO items, bounded under a PO row lock;
repeat allocation to the same pair increments the allocation and records the delta in history.
`bms_branch_requisition_events` is an append-only decision/actor timeline. Each decision also
writes `bms_audit_log` and the existing `bms_inventory_operation_idempotency` result in the same
tenant transaction. Headers use row locks/version checks. Links have composite tenant FKs; the
destination FK also includes tenant. All five tables have fail-closed RLS and explicit `bms_app`
grants. Migration seeds Manager view/create/review and Warehouse view/create, preserving custom
permissions. Existing tenant role configuration still determines transfer/purchase authority.
Ordinary deletion of linked evidence remains restricted. The existing authorized whole-tenant
purge removes requisition children/headers before its PO, product, branch and user dependencies;
all removals remain in the purge transaction and scope.

Progress is derived from existing transfer status/receipts, never a duplicate inventory ledger.
Only good received units count as delivered. PO cumulative receipts lack destination/request
evidence, so they do not count as requisition fulfilment. No realtime trigger/subscriber is added:
the page refreshes explicitly and after decisions; stock/PO events remain owned by existing services.
Dependencies: existing inventory/PO/transfer schema including discrepancy fields, inventory
idempotency, branch allowlists, audit grants and daily document numbering. Apply migration before
deploying the UI; readiness checks include all five tables. Roll back application access while
retaining request/document/audit evidence. See [implementation scope](../business/branch-requisitions-plan.md).

`10.88__bms_requisition_operations.sql` adds a branch/need-by index and a partial personal-notice
index, plus column-only SELECT grants for `users.language/pos_only` and the required notification
read fields. No new business state/table/trigger is introduced. Notifications reuse `notifications`
with `entity_type=bms_requisition_action`, the request UUID and a fixed kind/href payload, with no
free-text request notes. Recipients are re-resolved by tenant, RBAC and branch; reads join the request
under RLS and match the current recipient. They are best-effort after commit and cannot undo the
decision. The page reads the latest 20 notices; no new named realtime invalidation event is added.
Summary metrics and transfer timeline are derived reads, never duplicate stock/fulfilment columns.

> Entry point: [CLAUDE.md](../../CLAUDE.md) · Architecture overview: [system.md](system.md)

Tenant-owned BMS tables carry `tenant_id` and RLS policies, but the historical policies are not
uniformly fail-closed. Migration `4.2__bms_rls.sql` and later files use
`COALESCE(NULLIF(current_setting('bms.tenant_id', true), '')::uuid, tenant_id)` on some tables;
without the tenant GUC that expression admits every non-null tenant row to `bms_app`.
`beginTenantTx()` (`lib/bms/tenant.ts`) sets `bms.tenant_id` and switches to `bms_app` for BMS
writes. Plain pool queries use the runtime database login, which may be a superuser in existing
Compose installations and therefore bypass RLS. Service `WHERE tenant_id` checks remain essential.
The 2026-12-15 security recheck records this as an unresolved defense-in-depth gap: changing the
older policies and runtime role needs a complete disposable BMS database to inventory every
policy, grant, trigger and legacy read before rollout. A synthetic fixture cannot prove that change.

Web database connection entry points reject missing `POSTGRES_HOST`, `POSTGRES_DB`,
`POSTGRES_USER` or `POSTGRES_PASSWORD` in production before opening a connection. The old
localhost/`appdb`/`app` defaults are development-only; builds can still compile without runtime
credentials. Deployment must supply all four variables explicitly.

Plain `pg_dump` backups made with `--no-owner` / `--no-privileges` do not include PostgreSQL
cluster roles or object grants. After restoring one, apply migrations through
`6.6__bms_rls_role_restore_hardening.sql`; it idempotently provisions `bms_app`, restores the
current BMS grants, and ensures the older tenant-owned channel/RBAC/audit tables have RLS enabled.
If the runtime database login is not named `app`, grant it membership in `bms_app` explicitly.

Migrations are plain numbered SQL files under `db/migrations/`, applied in order, and written to
be idempotent (`CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`, guarded `ALTER`s).
BMS-specific migrations start at `3.2`; anything before that belongs to the base platform template
this project was built on top of (users/sessions/messages/etc.) and is out of scope here.

The base-platform `users` table originally had case-sensitive unique constraints. Migration `7.75`
adds canonical lowercase/trim checks and unique indexes for both email and username. It aborts when
historical case-insensitive duplicates exist rather than merging security principals automatically;
operators must resolve those records before retrying the migration.

### Stored-file ownership (`9.26`, `9.27`, `10.109`)

`files.visibility` is the anonymous-read boundary and defaults to `private`; `tenant_id` identifies
the owning shop for BMS artifacts. Migration `10.109` adds nullable `owner_user_id → users.id` for
personal/community uploads because tenant equality alone does not authorize one user to list or
change another user's file. The generic settings panel lists only the signed-in user's unreferenced
files. Global file inventory and its rename/delete operations are platform-admin only.

Chat image/audio rows are backfilled to private and their owner is recovered from the sending
message where available. Streaming also checks current chat membership, so ownership alone does not
grant a former/non-member access. Public storefront/post/avatar images remain public. Identifiable
legacy key, database, config, script, installer and path-like artifacts are reclassified private and
the generic sequential-id route denies them; supported release artifacts continue through the
platform-admin release download route. Clinical, operation, support-bundle and release references
likewise cannot use the generic route.

## Tables by module

### Bank reconciliation sidecar (`10.110`)

Five tenant-owned tables, each `tenant_id NOT NULL → bms_tenants ON DELETE CASCADE` with composite
`(tenant_id, …)` foreign keys between them: `bms_bank_accounts` (bank code, display name, last four
digits and a tenant-scoped HMAC-SHA-256 `account_fingerprint` — never the full account number —
unique per tenant; optional default branch; `ACTIVE`/`ARCHIVED`), `bms_bank_statement_imports`
(account, private `files` row, file SHA-256, parser key/version, period, balances, 1–50,000 rows,
`VALIDATED`/`COMMITTED`/`VOID`, tenant-unique `idempotency_key` + request hash, unique per account/file
hash; a void needs a reason), `bms_bank_statement_entries` (dated `IN`/`OUT` positive
`NUMERIC(18,2)` amounts, reference/description/masked counterparty, row fingerprint unique per
account, `UNMATCHED`/`SUGGESTED`/`PARTIAL`/`MATCHED`/`IGNORED`/`STALE`; ignore needs a reason),
`bms_bank_reconciliation_links` (human-confirmed `CONFIRMED`/`VOID` links from an entry to a
polymorphic `source_key` — `PAYMENT`, `AR_RECEIPT`, `EXPENSE_DOCUMENT`, `REFUND`,
`DELIVERY_SETTLEMENT` or `BANK_ENTRY` + UUID — with matched amount, source fingerprint, rule,
confidence and version; one active link per entry/source) and `bms_bank_reconciliation_periods`
(per account/month `OPEN`/`READY`/`CLOSED`/`REOPENED`, versioned; reopen needs a reason).

All five use ENABLE + FORCE RLS with a strict policy: an unset `bms.tenant_id` matches nothing
(no `COALESCE` fallback). `bms_app` gets SELECT/INSERT, UPDATE/DELETE is revoked, and UPDATE is
re-granted only on workflow columns (status, commit/void/ignore/close/reopen actors and timestamps,
period balances, version) — imported dates, amounts, fingerprints, account identity and the source
file cannot be rewritten. `create_revision_trigger()` adds a `_revisions` table per table; those
revision tables get the same strict tenant policy and are append-only for `bms_app`. The migration
adds no trigger or constraint to existing sales/payment/AR/expense/refund/delivery/tax/stock tables
and seeds the four `bank_reconciliation.*` permissions to Manager for every tenant. It is additive
and idempotent (it also repairs an earlier draft's commit-shape CHECK). Rollback is operational —
turn the flags off; do not drop evidence tables after links have been confirmed. Not declared in
schema readiness: nothing on the order path reads it. `realtime-domain-coverage-contract` classifies
the five tables as evidence with no realtime subscriber (the page refreshes on open, on manual
reload and after each mutation). Verify with the `pg_class` RLS and
`bms_role_permissions` queries at the end of the file. No DB contract exists yet. See
[../business/bank-reconciliation.md](../business/bank-reconciliation.md).

### Transfer-lot provenance (`10.107`) — WIP for rollout

**Committed and clone-DB verified; production deployment unverified.** Do not describe lot
transfers as available on a target database before confirming it has `10.107`.
`bms_stock_transfer_item_lots` stores one row per (transfer line, source lot): composite FKs to
`bms_stock_transfer_items`, source/destination `bms_inventory_lots` and optional supplier (the
migration adds the `UNIQUE (tenant_id, id)` keys those FKs need), plus lot number, expiry, unit cost,
sent quantity and the receipt split (`received_qty + damaged_qty <= qty`). RLS is enabled and forced
with the older `COALESCE(current_setting('bms.tenant_id'), tenant_id)` policy shape, and `bms_app`
holds SELECT/INSERT/UPDATE/DELETE plus the sequence. It is declared in `scripts/schemaReadiness.mts`:
the current transfer list/receipt code reads this table, so deploying that code without `10.107`
breaks stock transfers (admin, mobile and branch requests). Rollback is only possible before
dependent transfers exist. Behaviour: [../business/inventory.md § Lot transfers](../business/inventory.md#lot-transfers-10107).

### Mail log provider (`7.40`, `10.59`)

`bms_mail_log` (`7.40`) is the platform mail log written best-effort by `sendEmail()` in
`lib/mailer.ts`; `tenant_id` is nullable (`ON DELETE SET NULL`) and `bms_app` holds only
SELECT/INSERT. Reads go through the platform-admin-only `bmsMailLog*` resolvers. `10.59` widens the
single-column `provider` CHECK from `('sendgrid','gmail')` to add `'smtp'` for `MAIL_PROVIDER=smtp`
(generic SMTP relay). It finds the old CHECK by shape (single column `provider`, definition
mentioning `sendgrid`) rather than by a generated name. Without it, SMTP mail still sends but the
log INSERT violates the CHECK and is swallowed, so `/admin/mail-log` shows none of it — apply
before setting `MAIL_PROVIDER=smtp`. Rollback is only possible while no `provider='smtp'` row
exists. Not in schema readiness because a missing row does not break a code path.

### Homepage app download settings (`10.57`)

`bms_app_download_settings` is a platform-global singleton (`singleton BOOLEAN PRIMARY KEY` with
`CHECK (singleton = TRUE)`), not tenant-owned and without RLS. `android_url`/`ios_url` default to
`''` (an empty value keeps the homepage badge inert) and are each capped at 2,048 characters;
`updated_by` references `users(id)` `ON DELETE SET NULL`. The migration inserts the one row with
`ON CONFLICT DO NOTHING`, revokes PUBLIC and grants `bms_app` SELECT/INSERT/UPDATE. Writes require a
platform administrator (route + service), and URL validation (HTTPS only, no credentials) lives in
the service, not the database — see [../business/app-downloads.md](../business/app-downloads.md).

### Customer answer evidence (`10.53`)

`bms_ai_turn_evidence` links a server-generated turn UUID to exact tenant/conversation/IN/OUT
message IDs, capture status/reasons, counts, projection schema version, final-reply digest and
expiry. Composite FKs prevent a same-UUID cross-tenant or cross-conversation link and cascade
when either source message is deleted. `bms_ai_tool_evidence` holds bounded projected inputs,
outputs, outcomes, source and timing, keyed by tenant/turn/sequence. Both tables FORCE RLS and
missing `bms.tenant_id` fails closed; `bms_app` has explicit grants. This operational QA data has
no realtime business event: reads refresh on inspection.

The message transaction owns evidence via a savepoint: snapshot failure rolls back only the
snapshot and persists `meta.aiEvidence.status=FAILED` with the exact input link. A tenant/turn
advisory lock plus partial unique message index prevents repeated persistence of the same turn.
Payload expiry is 90 days and header expiry 180 days; source deletion wins. The authenticated
retention worker processes locked batches under per-tenant RLS. Old backups expire according to
backup policy, separately from online deletion. No old message is backfilled with invented facts.

### Basic branch parking (`10.52`)

`bms_locations.parking_info` is one shared JSONB object for every shop archetype, edited in
`/admin/locations`. `status` is `UNKNOWN`, `AVAILABLE` or `NONE`; `published` defaults to false.
Optional `carSpaces`/`motorcycleSpaces` are integer total capacities (0–10000), not live vacancy,
and require `AVAILABLE`. `details` (1500 characters) carries entrance, fees, validation, hours,
restrictions and clearly distinguished nearby alternatives. `mapUrl` (1000 characters) allows
only HTTPS without credentials. The service rejects unknown fields and malformed values; database
constraints enforce the object/status/publication shape and a bounded payload. No occupancy ledger
or parking booking is created. Existing rows stay unknown and unpublished; legacy writes omitting
parking preserve the saved object. Branch writes run under tenant RLS, validate id/code identity,
and recheck the acting user's location scope; scoped staff cannot create an unassigned branch.
Customer reads expose only active tenant-owned branch names and published parking facts; before
the migration, reads return unknown/unpublished via `to_jsonb(location)` rather than breaking chat.

### Opt-in public table details (`10.50`, `10.51`)

Two independent opt-in booleans, both `NOT NULL DEFAULT FALSE`, so no existing branch publishes
anything new until a manager enables it. `10.50` adds
`bms_board_game_public_locations.publish_table_details` (saved through the existing
`board_game.floor.manage` discovery route); `10.51` adds
`bms_locations.publish_restaurant_table_details` (restaurant-only, written by
`bmsSetRestaurantCustomerTableDetails` under `restaurant.floor.manage` and branch scope). When on,
customer reads may expose active area labels and capacity-grouped table counts only — never table
ids, codes, sessions/checks, occupants or customer data. Both files are declared in
`scripts/schemaReadiness.mts`.

### Board-game chat reservations and actions (`10.48`, `10.49`)

`10.48` lets customer chat create a reservation **request** on the existing
`bms_board_game_waitlist` aggregate rather than a second table. It adds `customer_id`
(composite FK `(tenant_id, customer_id)` → `bms_customers` `ON DELETE CASCADE`, because `SET NULL`
would violate the chat shape), `chat_request_key_hash` and `chat_request_hash` (64-char hashes;
partial unique `(tenant_id, chat_request_key_hash) WHERE source = 'CHAT'`), and a customer
index. `source` now accepts `CHAT`; the rebuilt `kind_shape`, `public_shape` and new `chat_shape`
CHECKs require a `CHAT` row to be a `RESERVATION` with a customer, no staff creator, no guest
email/public token, deposit policy `NONE`/`NOT_REQUIRED`/0, and no reminder or decision
notification. A chat request starts `REQUESTED` with no table; a staff confirmation (or, after
`10.49`, the opted-in automatic path) is the only way to `CONFIRMED`. Rollback is allowed only when
no `source = 'CHAT'` rows exist.

`10.49` adds `bms_board_game_public_locations.chat_auto_confirm BOOLEAN NOT NULL DEFAULT FALSE`.
The service accepts it only when booking is enabled and the deposit policy is `NONE`; when on, a
customer-confirmed chat booking allocates a capacity-compatible table under the reservation locks
and commits `CONFIRMED`, or creates nothing. Chat cancel/reschedule of the customer's own no-deposit
`CHAT` booking reuse the same row and idempotency path; refund/discount/extra-time/staff-help
requests are Inbox notes, not money or time writes. See
[../business/board-game-cafe.md](../business/board-game-cafe.md).

### Pharmacy guidance approval (`10.45`, hardened by `10.47`)

`bms_pharmacy_guidance_templates` is tenant-only (one code/locale row); built-in defaults are
copied as DRAFT on an explicit shop action, never seeded or approved across shops. Editing an
approved body returns it to DRAFT. `10.47` adds the narrow SECURITY DEFINER function
`bms_lock_guidance_pharmacist_license(tenant,user)`: transaction-tenant check, scoped user-row
SHARE lock, existing `bms_is_licensed_pharmacist` check and licence-number snapshot. The lock
lasts through the template/version update and audit commit; revocation must wait. PUBLIC cannot
execute it; only `bms_app` is granted EXECUTE, with no new users-table grants.
Apply `10.47` before new approvals; a missing helper fails closed. Existing customer reads and
checkout do not depend on it. SQL execution/idempotency/locking/RLS have **not been DB-verified**.

`10.111` adds `bms_set_pharmacist_license(tenant,user,flag,number)`, a narrow SECURITY DEFINER
helper for the Administrator licence form. It checks the transaction tenant and `app.editor_id`
against a same-tenant Administrator and locks that actor row through commit, then updates only
the target's licence columns. The service
commits this call and its audit in one tenant transaction. No general licence-column UPDATE grant
is added to `bms_app`; a missing helper fails closed.

### Optional emergency directory (`10.46`)

`bms_emergency_facilities` stores tenant, optional shop branch, public name/phone/address/HTTPS map,
24-hour emergency flag, shop distance/order, active flag and actor/timestamps. Composite branch FK
depends on `9.37`; forced tenant RLS and `bms_app` SELECT/INSERT/UPDATE grants apply. Updates create
revision snapshots; both save and soft-deactivation audit atomically. Null branch means all branches.
No customer coordinates or store-profile columns are added. This optional table is intentionally
absent from schema readiness: missing/slow DB reads return standard emergency copy within a 500 ms
response budget. Migration idempotency and real RLS/CRUD remain unverified until the DB suite runs.

### Board-game time buy/get offers (`10.40`)

`bms_board_game_offers` gains `buy_minutes` and `free_minutes` (each 1–1440) and the kind
`TIME_BUY_GET`. The rebuilt `value_shape` CHECK makes the three value families mutually exclusive:
`TIME_PERCENT` needs only `percent_off`, `TIME_FIXED_PER_PERSON`/`GROUP_FIXED` need only
`fixed_price`, and `TIME_BUY_GET` needs only the two minute columns. The minutes are per player and
apply after normal billing-time rounding, as repeating paid/free cycles; the winning offer is
chosen server-side at group close and frozen into the charge snapshot, so already-frozen bills are
never repriced. Declared in schema readiness.

`10.117` adds `publish_to_chat BOOLEAN NOT NULL DEFAULT FALSE` to existing
`bms_board_game_pass_plans` and `bms_board_game_offers`. Existing rows stay private until a
staff member with the relevant manage permission opts in per row. Customer chat reads use the
tenant transaction/RLS context, require a chat-visible active branch, and include only active,
published rows scoped to that branch (plus tenant-wide rows); expired offers are excluded.
The flag controls disclosure only. It does not affect offer evaluation, pass sales, billing,
or an already-frozen charge. Apply the migration before enabling the new reader/UI.

### Supplier VAT adjustment notes (`10.37`)

`bms_expense_documents` gains `received_date`, `reference_document_no` and `adjustment_reason`,
and `document_kind` adds `SUPPLIER_CREDIT_NOTE` / `SUPPLIER_DEBIT_NOTE`. These notes may carry VAT
(alongside `TAX_INVOICE`) and need a document number plus payee tax id. The `adjustment_shape`
CHECK requires, for a note: a `received_date` on/after `document_date`, a 1–500 character
reference document number, a 1–2000 character reason, a payee branch code, positive VAT, a
`vat_claim_month` equal to the month received, and no withholding; every other kind must leave the
three new columns NULL. A separate partial unique index normalises the note number per
tenant/kind/payee tax id/branch for `ACTIVE` notes, leaving the existing invoice key unchanged.
Notes are evidence only: no stock, cash or payment row moves. A credit note reduces input VAT and a
debit note increases it (`lib/bms/expenseAdjustments.ts`).

| Module | Tables | Key migration |
| --- | --- | --- |
| Products & Inventory | `bms_products`, `bms_product_images`, `bms_inventory`, `bms_stock_movements`, `bms_product_categories`, `bms_product_bundle_items`, `bms_product_stock_policies`, `bms_product_recipes`, `bms_product_recipe_items`, `bms_product_modifiers`, `bms_product_modifier_items`, `bms_product_menu_unavailability`, `bms_order_item_stock_consumption`, `bms_inventory_wastage` (+ `bms_order_stock_lines` view) | `3.2`, `5.9`, `6.0`, `6.5`, `7.33` (AI discovery indexes), `8.8` (`9.3` repair), `9.40`–`9.41`, `9.55`, `10.43` (allergen/dietary declarations), `10.44` (`medicine_label`) |
| Stock-first onboarding | `bms_products.selling_price_unset`, `bms_business_module_settings`, `bms_opening_stock_documents`, `bms_opening_stock_lines` | `10.177` |
| Orders | `bms_orders`, `bms_order_items` | `3.3`, `3.5`, `7.21` (discount columns), `7.86` (pack snapshot), `9.21` (pack-aware line uniqueness), `9.22` (receipt price snapshot), `9.23` (pricing-rule snapshot), `9.24` (snapshot provenance), `10.13` (exact sale-line amount) |
| Coupons | `bms_coupons`, `bms_customer_coupon_wallet` | `7.21`, `7.25` |
| CRM | `bms_customers`, `bms_customer_identities`, `bms_customer_addresses` | `3.6` |
| Purchase | `bms_suppliers`, `bms_supplier_products`, `bms_purchase_orders`, `bms_purchase_order_items` | `5.2`, `9.18` |
| Payment | `bms_payments` | `5.3` |
| POS & tax | `bms_locations`, `bms_inventory_lots`, `bms_stock_transfer_item_lots`, `bms_product_packs`, `bms_product_price_tiers`, `bms_pos_devices`, `bms_pos_shifts`, `bms_pos_purchase_receipts`, `bms_pos_expenses`, `bms_pos_petty_cash_wallets`, `bms_pos_petty_cash_ledger`, `bms_order_item_lots`, `bms_pos_returns`, `bms_pos_return_items`, `bms_pos_return_item_lots`, `bms_pos_refund_allocations`, `bms_store_credits`, `bms_store_credit_ledger`, `bms_pos_deposits`, `bms_ar_accounts`, `bms_ar_invoices`, `bms_ar_receipts`, `bms_ar_ledger`, `bms_tax_documents`, `bms_expense_documents`, `bms_tenant_vat_settings`, `bms_etax_submissions`, `bms_tax_invoice_requests`, `bms_tax_request_submissions`, `bms_tax_request_emails` (+ supplier credit/debit-note columns on expense documents; `users.pos_only`, per-size pack and wholesale-price columns, cross-size wholesale scope/percentage, credit-note/cash-rounding columns; scanner protocol columns on POS devices; deposit, drawer-movement, expense, and PO-receipt idempotency; `CREDIT` added to payment/refund methods; preferred split-refund method; return/refund event-shift attribution; sale/receiving branch and source/destination lot attribution for returns and transfers; `10.163` adds hashed request key/payload identity to store-credit issuance; `10.171` adds return request hashes) | `7.84`–`10.11` (`9.4` repair), `10.37` (supplier VAT notes), `10.38`–`10.39` (receipt-QR tax-invoice requests), `10.58` (tax-request email outbox), `10.107` (transfer-lot provenance), `10.163` (store-credit retry identity), `10.171` (return retry identity) |
| Shipping | `bms_shipments`, `bms_shipment_tracking_events` | `5.4`, `7.76`, `7.77` |
| Omnichannel Inbox | `bms_conversations`, `bms_messages`, `bms_conversation_notes`, `bms_conversation_note_mentions`, `bms_channel_inbound_jobs` (Facebook/Instagram durable inbound queue) | `5.5`, `7.18`, `7.51` (read/search indexes), `10.104` (inbound jobs + `bms_tenant_channels.webhook_verify_token`/`external_account_id`), `10.108` (bounded `event_meta`), `10.118` (tenant/editor-checked self-availability function) |
| Restock follow-up | `bms_restock_subscriptions`, `bms_restock_deliveries` (`consent_message_hash` holds a non-PII fingerprint of the customer opt-in) | `7.41`, `10.176` (fail-closed RLS), `10.172` (consent evidence) |
| Multi-tenant / RBAC | `bms_tenants`, `bms_tenant_channels`, `bms_role_permissions`, `bms_plans`, `bms_audit_log` | `4.0`–`5.1`, `5.7`, `5.8`, `7.78` |
| Channel Health | `bms_channel_health_log` (+ columns on `bms_tenant_channels`) | `6.4` |
| Store profile / AI policy | `bms_store_profile`, `bms_store_capabilities` | `6.9`, `7.17`, `7.30`, `9.39` (receipt language), `9.40`, `9.43`, `10.90` (customer-display welcome background) |
| Branch customer facts | `bms_locations.parking_info`, `bms_locations.publish_restaurant_table_details` | `10.51`, `10.52` |
| Customer AI answer evidence | `bms_ai_turn_evidence`, `bms_ai_tool_evidence` | `10.53` |
| Pharmacy guidance, licence and emergency directory | `bms_pharmacy_guidance_templates`, `bms_emergency_facilities` (+ `bms_lock_guidance_pharmacist_license()`, `bms_set_pharmacist_license()`) | `10.45`–`10.47`, `10.111` |
| Product promotions | `bms_product_promotions` (per-branch scope; `BUY_A_GET_B` gift columns) | `8.7`, `9.61`, `10.41` |
| Board game cafe | `bms_board_game_*` (floor, sessions, billing groups, library, passes, offers, waitlist/reservations, public locations) | `9.79`–`9.83`, `9.89`–`9.94`, `9.96`, `9.98`–`10.7`; `10.40` (time buy/get), `10.42` (title images), `10.48`–`10.49` (chat reservations/actions), `10.50` (public table details) |
| Bank reconciliation | `bms_bank_accounts`, `bms_bank_statement_imports`, `bms_bank_statement_entries`, `bms_bank_reconciliation_links`, `bms_bank_reconciliation_periods` (+ `_revisions`; strict tenant RLS, workflow-column UPDATE only) | `10.110` |
| Stored files / community chat | `files.owner_user_id`, `files.visibility` (chat media private) | `9.26`, `9.27`, `10.109` |
| Retail Local leads (platform-global) | `bms_retail_local_leads`, `bms_retail_local_leads_revisions`, `bms_retail_local_lead_events` (+ `bms_submit_retail_local_lead()`, `bms_erase_retail_local_lead()`) | `10.105`, `10.106` |
| Mail log | `bms_mail_log` (platform-wide, nullable `tenant_id`) | `7.40`, `10.59` (`smtp` provider) |
| Homepage app downloads | `bms_app_download_settings` (platform-global singleton, no `tenant_id`) | `10.57` |
| AI usage / credits | `bms_tenant_ai_config`, `bms_ai_usage_monthly`, `bms_ai_usage_events`, `bms_ai_credit_ledger`, `bms_ai_limit_notices`, `bms_ai_request_history` | `6.8`, `7.27`, `7.35`, `7.82` (billing/provider/cost split), `10.54` (shared cost reservations, historical since `10.56`), `10.55` (owner notices and refusal status), `10.56` (monthly AI point packages on `bms_plans`; no USD cap), `10.164` (90-day redacted request history) |

`10.164__bms_ai_request_history.sql` adds an owner-facing request evidence row keyed by a
server UUID. It holds tenant and staff actor IDs, surface/feature/channel, bounded redacted
request/reply text with capture labels, terminal status, sanitized tool names/outcomes, a
proposal state and optional report file ID. There is no raw tool argument column. RLS is forced
and requires the tenant GUC for reads and writes; `bms_app` has only the table CRUD grants.
Tenant/time, tenant/actor/time and expiry indexes support the owner view and daily 90-day
retention. An expression index on `(tenant_id, meta->>'request_id')` links existing usage events
without changing point accounting. Request history deletion does not rewrite credit or audit
ledgers. Older or expired usage events are displayed as events with “ไม่มีข้อมูลย้อนหลัง”.
| AI context safety / learning | `bms_inbound_events`, `bms_ai_synonym_candidates`; `bms_conversations.ai_state` | `7.30` |
| AI quality review | `bms_messages.meta.aiQuality`, `bms_ai_quality_reviews` | `7.31`, `7.32` |
| AI Provider Health | `bms_ai_provider_health`, `bms_ai_provider_health_log` (platform-wide, no `tenant_id`) | `7.34` |
| Failure incidents | `bms_failure_incidents` | `7.36` |
| Generated report exports | `bms_generated_reports` | `7.53` |
| Sales digest reports | `bms_report_subscriptions`, `bms_report_deliveries` | `7.37` |
| Support tickets | `support_tickets`, `support_ticket_comments` | `7.45` |
| Support diagnostics | `bms_support_events`, `bms_support_bundles`; `system_logs.tenant_id`; diagnostic linkage on `support_tickets`; POS lookup indexes and legacy event/context and identifiable POS server-log privacy scrub | `9.46`, `10.140` |
| Follow-up Automation (MVP core) | `bms_conversation_intents`, `bms_followup_rules`, `bms_followup_jobs`, `bms_followup_history` (+ `bms_conversations.last_sender_type`, `bms_customers.followup_opt_out`) | `7.52` |
| Report email permission | (permission-only, no new table) | `7.54` |
| Job run history | `bms_job_runs` (platform-wide, no `tenant_id`) | `7.55` (renumbered from `7.53` — see note below) |
| Membership & loyalty | `bms_loyalty_settings`, `bms_membership_tiers`, `bms_loyalty_ledger`, `bms_order_discounts` (+ member and enrollment-attribution columns on `bms_customers`) | `7.96`, `9.38` |
| POS park / drawer cash / void | `bms_pos_parked_sales`, `bms_pos_cash_movements` (+ `bms_pos_returns.is_void`, `bms_orders.voided_at/voided_by/void_reason`; cash-movement idempotency) | `7.97`, `9.5` |
| POS Scan Manager / PO receipt retry | `bms_pos_purchase_receipts` (+ `bms_pos_devices.scanner_mode/scanner_prefix_key/scanner_suffix_key/scanner_max_gap_ms`) | `9.6` |
| POS petty-cash expenses | `bms_pos_expenses` (drawer-funded rows link atomically to `bms_pos_cash_movements`; personal-funded rows intentionally do not), `bms_pos_petty_cash_wallets`, `bms_pos_petty_cash_ledger` | `9.7`–`9.10` |
| Stock transfers & counts | `bms_stock_transfers`, `bms_stock_transfer_items`, `bms_stock_counts`, `bms_stock_count_items`; branch quarantine + receive discrepancy evidence + transfer-loss visibility | `7.98`, `9.35`, `9.36` |
| Phase 1 action + branch inventory intelligence | `bms_actions`, `bms_action_events`, `bms_inventory_policies`, `bms_inventory_demand_events` (+ nullable branch attribution), `bms_inventory_location_policies`, `bms_inventory_forecast_runs`, `bms_inventory_forecast_items`, `bms_purchase_order_idempotency` | `9.12`–`9.13`, `10.99`–`10.100` |
| Phase 2 retention engine | `bms_retention_cases` | `9.14` |
| Data-integrity lifecycle | event timestamps on `bms_orders` / `bms_payments`; non-negative product-cost constraint | `9.15` |

## Notable schema details

**Branch inventory intelligence (`10.99`)** — tenant policy remains the fallback; a row in
`bms_inventory_location_policies` overrides it for one `(location, SKU, size)`. A null
`bms_inventory_demand_events.location_id` means unallocated demand and must not be multiplied across
branches. Migration `10.100` changes the demand FK to `ON DELETE SET NULL (location_id)` so branch
deletion cannot clear the non-null tenant. Forecast runs/items are append-only evidence until the
run's exact `generated_at + horizon_days` timestamp, after which only
`actual_qty` and `evaluated_at` may be filled. `bms_purchase_order_idempotency` makes an assistant
confirmation retry replay the same PO rather than create another one. All four tables use forced RLS;
stock remains authoritative in `bms_inventory` plus its same-transaction movement ledger. Evidence
reads set the tenant GUC under `bms_app`. Method `2.1` accuracy excludes earlier method versions;
uncalibrated bounds remain null and due evaluations claim rows with `FOR UPDATE SKIP LOCKED`.

**Tax-document eligibility (2026-10-14 review)** — no schema change. Full issuance requires a
non-void `COMPLETED` order with no non-void POS return, even when existing credit notes cover the
return. Active `ABBREVIATED`/`FULL` documents block back-office cancellation, return and refund
regardless of credited balance. Existing `replaces_document_id` credit-note chains remain readable
for historical reporting; new partial-return conversions do not create such chains. Cancelled full
documents are excluded from printable/copy readers. See [POS tax behavior](../business/pos.md).

**`bms_inventory.reserved_stock` has no ownership ledger** — the table is keyed by
`(tenant_id, location_id, product_sku, size)` and `reserved_stock` is a running total that
`createOrder()` increments and `SHIP`/cancel decrement. No column or table says which bill owns which
reserved unit, which is why "who is holding this piece" has to be rebuilt from the bills still in
`PENDING`/`PAID`/`PACKING` (via the `bms_order_stock_lines` view, so a bundle's components are
attributed to the bill that bought the set) and why the part no bill explains must be reported rather
than hidden. Any statement against this table that omits `tenant_id` silently affects every shop
stocking the same SKU — `scripts/inventory-tenant-scope-contract.test.mts` fails on one. Detail:
[../business/inventory.md](../business/inventory.md#who-is-holding-reserved-stock).

**Size-specific wholesale tiers (`9.20`)** — `bms_product_price_tiers.size` targets a
`PER_VARIANT_FIXED` rule to one inventory size. `NULL` preserves legacy rows as a shared fixed price
for all sizes, while `CROSS_VARIANT_PERCENT` requires `NULL` because it qualifies from the SKU-wide
quantity. The unique rule key is tenant + SKU + scope + normalized size + minimum quantity, allowing
M and XL to carry different prices at the same minimum without duplicate rules for either size.

**Supplier product mapping (`9.18`)** — `bms_supplier_products` is tenant-owned and maps one
supplier-facing SKU to one authoritative shop `product_sku + size`. Supplier SKU uniqueness is
case-insensitive within a supplier. The mapping can retain supplier name/barcode, latest unit cost,
pack/minimum quantities, and lead time, while PO items snapshot the supplier SKU and product name
used at creation. Inventory foreign keys and all receiving mutations continue to use the shop SKU.

**Data-integrity lifecycle (`9.15`)** — orders retain `paid_at`, `cancelled_at`, and `returned_at`;
payments retain `confirmed_at`, `rejected_at`, and `refunded_at`. These are event timestamps, not
aliases for `created_at`/`updated_at`, so a refund or cancellation performed on a later Bangkok
business day remains attributable to the day it happened. Existing terminal rows are backfilled
with the best available legacy evidence. New transitions set the timestamp inside the same tenant
transaction as the state change. The migration also adds a `NOT VALID` non-negative `cost_price`
check: it protects every new/updated row without making deployment fail on a legacy bad row that
operators still need to repair.

**Phase 1 action center (`9.12`)** — `bms_actions` materializes one tenant-scoped action per Bangkok
business day and signal. It stores priority, evidence, expected impact, confidence, owner, due date,
deep link and the terminal lifecycle `NEW -> ACCEPTED -> COMPLETED` or `DISMISSED`/`EXPIRED`.
`bms_action_events` is the append-only transition history; the service writes its domain audit row in
the same tenant transaction. `bms_inventory_policies` supplies per-variant safety-stock and supplier
lead-time assumptions. `bms_inventory_demand_events` records lost sales and restock requests so unmet
demand contributes to later purchase recommendations. All four tables use forced tenant RLS and
`bms_app` grants. Recommendations remain advisory and never create a PO automatically.

**Exact Action Center sources (`10.168`, pending deployment)** —
`bms_action_source_items` binds one payment slip or overdue packing order to one existing
`bms_actions` row using `(tenant_id, source_type, source_id)` as its stable identity.
The source item keeps the branch, first/last observation, last source state and verified
resolution state. The application creates these two kinds of actions under stable source keys
instead of daily aggregate keys. A refresh marks a source resolved only after reading a
persisted terminal payment/order state; an operator's `COMPLETED` transition rechecks and
locks the source in the same tenant transaction. A missing source stays unresolved.
The new table has tenant-scoped foreign keys, forced RLS and `bms_app` read/write grants;
no source item carries copied customer PII or money/stock authority. Apply `10.168`
before deploying the Action Center code that reads this table.

**Phase 2 retention engine (`9.14`)** — `bms_retention_cases` stores one monthly case per tenant and
identified customer. It snapshots RFM inputs, expected return date, risk, bilingual recommendation,
verified channel/product evidence, treatment/holdout cohort, operator lifecycle and attributed order
revenue. Treatment contact is explicit and audited; holdout contact is refused by the service.
Conversions are attributed for at most 30 days from treatment contact or holdout assignment, after
which open cases become `EXPIRED`. The table has forced tenant RLS and no delete grant.

**Loyalty ledger (`7.96`)** — `bms_loyalty_ledger` is append-only and is the only source of truth for
points. `bms_customers.points_balance` is a cache of `SUM(points)` and may go negative when a customer
returns goods after redeeming; the next grant covers the deficit through `consumed_points` before
adding anything usable. Usable points are `SUM(points - consumed_points)` over grant rows that have
not expired, consumed FIFO by `expires_at`. `UNIQUE (tenant_id, order_id, kind)` on `EARN`/`REDEEM`
makes POS replay idempotent; `UNIQUE (tenant_id, pos_return_id, kind)` does the same for partial
returns, and cancel/full-return reversals are the rows with `pos_return_id IS NULL`.

**Member enrollment attribution (`9.38`)** — `bms_customers.enrollment_channel` records how the
membership was created. A POS enrollment snapshots the authenticated register's
`enrolled_location_id`, `enrolled_pos_device_id`, current `enrolled_shift_id` when one is open, and
the PIN-verified `enrolled_by` user. These fields are written only on the first successful
enrollment and are not inferred from the first order or overwritten by a repeated enrollment.
Legacy members remain `NULL` and the UI labels them as unknown rather than inventing a branch.
Composite tenant foreign keys prevent a location, device, or shift from another shop being stored.

Two things about writing to these tables:

- `bms_customers` has a revision trigger (`7.1`/`7.6`), so every balance write must set
  `app.skip_revision` (`7.24`) or the revision table grows by one full row snapshot per sale. Only a
  real tier change is worth a revision.
- `bms_order_discounts` records where a bill's discount came from, one row per source, and its rows
  always sum to `bms_orders.discount_amount`. That column stays the number the VAT base and the
  abbreviated tax invoice read — a member discount must never be applied at cash-collection time.

**POS sale/return ledger (`7.84`–`7.91`)** — devices bind a browser token to one tenant/location,
shifts bind the drawer to one device, and orders snapshot device/shift/cashier plus an idempotency
key. `bms_order_item_lots` records FEFO lot consumption. A return has item rows and separate lot
provenance rows, so repeated partial returns restore each sold lot quantity only once.
`bms_pos_refund_allocations` separates receiving goods from returning money: cash allocations finish
immediately while non-cash allocations remain pending until an authorized operator records the
provider/terminal reference. Migration `9.31` adds nullable
`bms_pos_returns.preferred_refund_method`: the counter records which original payment method the
operator selected first for a split-payment return, and idempotent replay must match it. Allocation
is capped by the original payment's remaining refundable amount and never derives method priority
from same-transaction timestamps or random UUID order. Migration `9.32` adds
`bms_pos_returns.shift_id` (the shift that accepted the return) and
`bms_pos_refund_allocations.completed_shift_id` (the shift that confirmed the money leg). Both are
nullable only for legacy evidence gaps; new writes bind them from the authenticated device's open
shift. Migration `9.33` adds the separate `pos.shift.report.all` back-office permission plus a
shift-list index; the register-scoped `pos.shift.report` still only answers for the owning device,
while the admin overview can read shifts across devices for the same tenant. All POS tables are
tenant-owned, RLS-protected, and granted to `bms_app`. See
[../business/pos.md](../business/pos.md).

**Cashier-only accounts (`7.92__bms_cashier_role_and_pos_only_accounts.sql`)** — adds `users.pos_only`;
enforced as a hard login gate in `loginAdmin`, not just a hidden menu item. A `pos_only` account
cannot toggle its own flag or an Administrator's.

**Pack sizes v2 (`7.93__bms_product_packs_per_size.sql`)** — reworks `bms_product_packs` to carry a
barcode/price per pack size rather than one conversion factor per product.

**Cloud receipt requests (`10.38`, `10.39`)** — `bms_tax_invoice_requests` is unique per tenant/order,
scoped to its sale branch, with `PENDING → NEEDS_INFO → PENDING` corrections or terminal `REJECTED` /
`ISSUED`. Buyer details and a hashed independent tracking secret belong to the request; an issued
document FK is tenant-bound. `request_deadline` freezes abbreviated receipt issuance + 168 hours;
`submission_count` (CHECK 1–3) is separate from the staff/customer optimistic-lock `version`.
`bms_tax_request_submissions` stores immutable buyer snapshots: PK `(tenant_id,request_id,submission_no)`,
unique `(tenant_id,request_id,client_version)` makes identical retries free. Initial submission uses
client version 0; migrated last-known snapshots have NULL client version and `legacy_snapshot=TRUE`.
Both tables use strict tenant RLS. History grants only SELECT/INSERT to `bms_app`; request updates,
history insert and sanitized audit commit together. Tenant/order teardown cascades, but normal issued
documents remain immutable. The server checks deadlines with `clock_timestamp()` after row locks;
staff approval and independent 180-day private tracking do not consume customer submission quota.

**e-Tax submission queue (`7.94__bms_etax_submissions.sql`)** — `bms_etax_submissions`, one row per
issued tax document, tracks `PENDING → BUILT → SIGNED → SENT → ACCEPTED/REJECTED/FAILED` with
`attempts`/`next_attempt_at` for backoff retry. Written only through `lib/bms/etax/queue.ts`,
processed by `POST /api/bms/jobs/etax` — that route authenticates with `x-job-token`/`BMS_JOB_TOKEN`
(unlike every other cron route's `x-cron-secret`) and does not yet call `recordJobRun()`, so it has
no run history on `/admin/operations-schedule`. Gated off by default
(`ETAX_ENABLED`/`bms_store_profile.etax_enabled`).

**Credit note / cash rounding (`7.95__bms_credit_note_and_cash_rounding.sql`)** — adds cash-rounding
columns to `bms_tax_documents`/`bms_tenant_vat_settings` and formalizes `CREDIT_NOTE` as a `doc_type`
alongside `ABBREVIATED`/`FULL`. A tax document's rate/amounts are a snapshot at issue time; changing
`bms_tenant_vat_settings` only affects documents issued afterward.

**Parked bills / drawer cash / void (`7.97__bms_pos_park_cash_void.sql`)** — three things in one file
because all of them hang off the same shift and all of them feed the close-shift cash formula; applying
half of it means closing a drawer with half the numbers.

`bms_pos_parked_sales` is a basket snapshot per shift: `label` (`CHECK (btrim(label) <> '')`, required
so staff can tell two parked bills apart), `cart JSONB`, `item_count`, `subtotal_hint`, plus
`location_id`, `device_id`, `shift_id`, `parked_by`. `shift_id` is `ON DELETE CASCADE` on purpose —
closing the drawer expires the parked bills with it instead of carrying them across a day of price and
stock changes. A parked row reserves **no** stock and locks **no** price: resume re-prices from the live
catalog, and `createOrder()` still answers `INSUFFICIENT` if the goods sold out meanwhile. That is
deliberate; reserving stock for a customer who never came back means locked inventory nobody sweeps up.
`resumeParkedSale()` reads and deletes in a single `DELETE ... RETURNING`, so two terminals sharing one
shift cannot resume the same basket onto both screens. The 20-per-shift ceiling lives in
`lib/bms/pos.ts`, not the schema.

`bms_pos_cash_movements` records drawer money that is not a sale: `direction`
(`CHECK (direction IN ('IN','OUT'))`), `amount NUMERIC(12,2) CHECK (amount > 0)`, a mandatory `reason`
(`CHECK (btrim(reason) <> '')`), and a deliberately separate `actor_user_id` (NOT NULL) and
`approved_by` (nullable — the second person is enforced in code, not by the column). The expected drawer
balance is computed by one formula in both places that need it (`drawerExpectedInTx()` when recording a
movement and `closePosShift()` when closing): opening float + `CASH` payments on the shift's orders with
status `CONFIRMED`/`REFUNDED` − completed `CASH` refund allocations + `IN` − `OUT`. An `OUT` that would
drive that expected balance negative is refused (`WOULD_OVERDRAW`) — not because the system knows what
is physically in the drawer, but because such a line is a typo for certain and would make the whole
shift unexplainable. Every movement also writes a `pos.cash.movement` row to `bms_audit_log` in the same
transaction, since whoever asks "who took money out this month" reads the audit log, not this table.

**POS petty-cash expenses (`9.7__bms_pos_petty_cash_expenses.sql`)** — `bms_pos_expenses` gives a
drawer `OUT` its business meaning without treating every cash transfer as an expense. `DIRECT` rows
are immediately `SETTLED`; `ADVANCE` rows begin `OPEN` and settle against an actual amount. A lower
actual amount links an `IN` change-return movement, while a higher amount links an extra `OUT`.
`create_cash_movement_id` is mandatory for `funding_source = 'DRAWER'`; `9.8` permits it to be null
for a `DIRECT` personal-funded row with mandatory evidence and no approver. `9.9` adds a third
`PETTY_CASH` funding source: it has no drawer movement or approver, but must link exactly one debit in
`bms_pos_petty_cash_ledger`. The per-branch row in `bms_pos_petty_cash_wallets` is locked before each
credit/debit, may never be negative, and is updated in the same tenant transaction as the append-only
ledger, expense and audit rows. Funding can identify owner cash or a business account, always requires
evidence, and never enters a shift's expected-cash formula. `9.10` additionally constrains ledger
shape: outside funding is `IN` without a shift/device, while an expense debit is `OUT` with both, and
bounded text/hash fields must match the service contract. `settlement_movement_id` is optional when an
advance matches exactly, and request key/hash pairs make create and settle replay-safe while rejecting
a reused key with changed input. The service serializes each tenant/scope/key with a transaction-level
PostgreSQL advisory lock and resolves a committed replay before checking mutable shift/location state,
so concurrent cross-branch reuse cannot leak a unique-constraint error and retry still works after a
shift or location closes. Open advances block shift close. The table is tenant-owned, RLS-protected,
and granted only `SELECT`/`INSERT`/`UPDATE` to `bms_app`; rows are never deleted by the service.

Void adds `bms_pos_returns.is_void BOOLEAN NOT NULL DEFAULT FALSE`, `bms_orders.voided_at`/`voided_by`/
`void_reason`, and a partial index `idx_bms_orders_voided ... WHERE voided_at IS NOT NULL`. A void
reuses the return machinery exactly (`processPosReturn({ isVoid: true })`) so stock, lots, loyalty and
refunds unwind through the one already-tested path; `is_void` is what keeps a mis-scan out of the return
reports and out of the `pos-return-audit` fraud signal that fires on frequent cashier returns. The
stamping happens **inside** that refund transaction — `voided_at`/`voided_by`/`void_reason`, cancelling
(never deleting) the order's `bms_tax_documents` row through `cancelled_at`/`cancelled_reason` so no
issued number vanishes from the sequence, and a `pos.void` audit line carrying the approver — so
"refunded but never stamped" is unreachable. `voidPosSale()` accepts only a `COMPLETED`/`PAID` order on
the still-open shift that owns it and with no prior return; a replay of an already-voided order answers
`VOIDED` instead of erroring. `getPosShiftReport()` (the X/Z report) removes voided bills from every
figure rather than just the bill count, and a closed shift reports the `expected_cash` stored at close
rather than recomputing, so a reprint matches the paper a manager already signed. Both new tables carry
the standard tenant RLS policy and `bms_app` grants. Permissions seeded: `pos.void` and
`pos.cash.movement` for `Manager` only (money disappearing from sales and money disappearing from the
drawer are the two classic retail leaks), `pos.shift.report` for `Manager`/`Sales`/`Cashier`. A cashier
can still perform a void or a cash-out, but with a supervisor's PIN at that moment rather than by
holding the permission.

`10.177` is additive. `bms_products.selling_price_unset` (default `FALSE`) means "no selling price yet"
only while `price` is 0. `bms_business_module_settings` holds one display choice per shop; no row means
the full menu. `bms_opening_stock_documents`/`_lines` are append-only for `bms_app` (SELECT/INSERT), and
every line points at its `STOCK_IN` movement. All three tables use fail-closed RLS. Product reads need the
column, so apply it before deploying the code. Rules and rollback:
[stock-first-onboarding-th.md](../business/stock-first-onboarding-th.md).

`10.176` replaces the legacy transfer, count, transfer-lot, and restock policies with fail-closed
tenant checks when `bms.tenant_id` is missing. It does not backfill or expose any rows. It was first
merged as `10.170__bms_inventory_restock_rls_fail_closed.sql`, colliding with
`10.170__bms_pos_pairing_codes.sql`; the SQL is unchanged. The Retail Local runner recognizes only that
exact old SQL (LF or CRLF), renames the ledger row and keeps `applied_at`. On a manually managed database,
`10.170` alone proves neither file ran: check `to_regclass('public.bms_pos_pairing_codes')` for pairing and
the policies below for RLS, then run whichever is missing. `10.176` is rerunnable and needs `7.98`, `7.41`
and `10.107` first.

```sql
SELECT tablename, policyname, qual, with_check FROM pg_policies
 WHERE schemaname = 'public'
   AND tablename IN ('bms_stock_transfers','bms_stock_transfer_items','bms_stock_counts',
                     'bms_stock_count_items','bms_stock_transfer_item_lots',
                     'bms_restock_subscriptions','bms_restock_deliveries');
-- Applied when every qual/with_check uses NULLIF(...) and none uses COALESCE(..., tenant_id).
```

**Inter-branch transfers & stock counts (`7.98__bms_stock_transfers_and_counts.sql`)** — `7.84` added
`bms_locations` and `bms_inventory.location_id`, but there was no way to move goods between branches and
no way to reconcile a shelf against the system, so a second location's numbers could only drift. The
migration first widens the `bms_stock_movements` type CHECK to accept `TRANSFER_IN`, `TRANSFER_OUT` and
`COUNT_ADJUST` alongside `STOCK_IN`/`STOCK_OUT`/`RESERVE`/`RELEASE`/`SHIP`/`RETURN`. The split matters
for reporting: a transfer is not stock leaving the company, and a count variance is goods already lost
and only now discovered — neither should read as an ordinary receipt or sale.

`bms_stock_transfers` is two-step by design (`status` `DRAFT` → `IN_TRANSIT` → `RECEIVED`, or
`CANCELLED` from `DRAFT` only), with `UNIQUE (tenant_id, transfer_no)`,
`CHECK (from_location <> to_location)`, and per-step actor/time columns (`sent_by`/`sent_at`,
`received_by`/`received_at`, `cancelled_by`/`cancelled_at`). Goods in transit are in no branch's stock
at all, which is the correct answer: sending decrements `current_stock` at the source, receiving
increments the destination, so a count run at the source mid-journey rightly does not find them.
Sending also refuses to push the source below its `reserved_stock` — stock a customer was already
promised must not be driven to another branch. `bms_stock_transfer_items` has
`UNIQUE (transfer_id, product_sku, size)`, `qty CHECK (qty > 0)`, and a nullable
`received_qty CHECK (received_qty >= 0)`: receiving less than was sent is legitimate (breakage, loss,
miscount at packing) and the shortfall is written as its own `TRANSFER_LOST` movement at the
**source** with a note naming the transfer, rather than being absorbed silently into the difference
between two branches. `9.36` keeps that loss visible on product inventory as an operational follow-up
number, but it is deliberately outside company-held stock because the goods are neither sellable nor
physically held in quarantine.

`bms_stock_counts` / `bms_stock_count_items` (`DRAFT` → `APPLIED`/`CANCELLED`,
`UNIQUE (tenant_id, count_no)`, `UNIQUE (count_id, product_sku, size)`) exist for the case where the
shop keeps selling while somebody walks the aisles. `snapshot_qty` is the system quantity captured the
moment a line is first entered, and is deliberately **not** refreshed when the counter corrects a typo;
applying the count adds `counted_qty − snapshot_qty` to `current_stock` instead of overwriting it, so a
sale made during the count is not conjured back onto the shelf. Applying is refused
(`WOULD_BREAK_RESERVED`) when the result would fall below `reserved_stock`; that is a conflict for a
human to settle, not one for the system to pick a side on quietly. Item-level entry is intentionally not
audited — a shelf count is hundreds of lines and would bury the log — but `inventory.count.apply` writes
one `bms_audit_log` row naming who accepted the shrinkage.

Both item tables use a composite `FOREIGN KEY (tenant_id, product_sku) REFERENCES
bms_products(tenant_id, sku)`, because `bms_products`' primary key is `(tenant_id, sku)`. The composite
form enforces that the line's tenant and the product's tenant are the same row, not merely that the SKU
exists in *some* tenant. The services still validate SKUs before inserting, so a typo returns a sentence
naming the bad SKU instead of a bare 500 from the FK. All four tables carry the standard tenant RLS
policy and `bms_app` grants. Permissions seeded: `inventory.transfer` and `inventory.count` for
`Manager`/`Warehouse`, `inventory.count.apply` for `Manager` only — entering the numbers is warehouse
work, accepting that the goods are really gone is an accounting decision, and the two should not be the
same person.

Two things to know before applying `7.98`. **Apply it with `psql -1`**: the file is not self-wrapping,
and the first attempt on this repo's dev database failed partway through on a wrong (non-composite) FK,
leaving half its tables behind to be dropped by hand before a retry. Second, a branch created without an
explicit `bms_locations.branch_code` takes that column's `'00000'` default from `7.84` and immediately
collides with head office under `uq_bms_locations_branch_code (tenant_id, branch_code)`; multi-branch
transfers are the first feature that makes a second location routine, so this is where it first bites.

**Daily document numbers (`lib/bms/dailyDocNo.ts`)** — `bms_stock_transfers.transfer_no` and
`bms_stock_counts.count_no` are `TRF-YYMMDD-NNN` / `CNT-YYMMDD-NNN`, per tenant per day, not a global
sequence. Both the date stamp and the counter come from a single SQL statement, so an app running in
`Asia/Bangkok` against a UTC database cannot stamp today's date onto a counter that is still counting
yesterday's rows — that produced genuinely duplicate numbers, not merely an unlucky race. The insert
runs under a `SAVEPOINT` and retries (up to five times) on unique violation `23505`, which converges:
losing the race means the other writer has committed, so the recount sees its row. It must therefore be
called from inside an already-open transaction.

**`bms_products` customer discovery (`7.33`)** — customer AI reads the live active catalog directly;
there is no product embedding/cache that must be refreshed after an insert. A newly created active
product with sellable inventory is therefore visible to `browse_catalog`/`list_new_arrivals` on the
next tool call, even if it introduces a new category. The active-tenant/creation-time index supports
new-arrival reads, while trigram indexes support bounded partial matching over name, SKU, category,
and brand. Product aliases remain authoritative in `bms_products.keywords`.

**`bms_customer_identities`** — maps `(tenant_id, channel, external_ref)` → `customer_id`, with a
`UNIQUE (tenant_id, channel, external_ref)` constraint (added in `4.0`, originally per-channel-only
in `3.6`). This is *the* matching key for "who is this customer" — there is no automatic dedup by
phone/email across channels (see [../ui/customer360.md](../ui/customer360.md) for the manual merge
feature that fixes this per-customer). Since `6.7`, the table also stores cached channel profile
metadata (`display_name`, `picture_url`, `status_message`, `language`, `profile_synced_at`,
`profile_error_at`, `profile_error`) for display-only use. LINE OA and Facebook Messenger sync write
these fields after webhook processing and through the bounded `channel-profile-sync` maintenance job;
Inbox uses them as fallback when no authoritative CRM customer name/avatar is available.

Pharmacy intake establishes this identity before creating an assessment, then stores the canonical
`customer_id` on `bms_pharmacy_assessments`. Migration `7.69` changes new assessments to begin with
`patient_relationship = 'UNKNOWN'`; intake must resolve `SELF`/`CHILD`/`PARENT`/`OTHER` before any
patient memory can be reused. Historical implicit `SELF` values are reset to `UNKNOWN`. The partial
patient-memory index supports newest consented and customer-confirmed profile reads by tenant,
customer, and relationship.

Migration `7.70` adds `display_label` and `trigger_terms` to `bms_pharmacy_protocols`. Active
protocol reads require `status = 'APPROVED'`, `clinically_approved = true`, and `enabled = true`;
the ENV allowlist remains an independent platform kill switch.

Migration `10.44` adds `bms_products.medicine_label`, a bounded JSON object for shop-transcribed
active ingredients, labelled strength and dosage form. Absent fields remain unknown; there is no
dose, therapeutic-equivalence inference or sale approval in this data. Existing tenant RLS and
product management permissions apply. Customer reads require an active `CUSTOMER_AI` SKU;
optional stock-expiry summaries require a tenant-owned active branch and exact active variant.

Migration `7.71` adds tenant/SKU-scoped `bms_pharmacy_product_policies`. Product names and free-text
categories are never regulatory authority: a policy starts as `DRAFT`, must be reviewed by a user
verified through `bms_is_licensed_pharmacist`, and only `APPROVED` rows participate in order
authorization. The order transaction checks this table before reserving inventory and fails closed
for a pharmacy SKU with no approved policy.

Migration `7.72` replaces free-text regulatory classification with a structured framework/class pair
(`DRUG`, `MEDICAL_DEVICE`, `NOT_REGULATED`, or `UNKNOWN`) and an evidence source/reference. A Draft may
remain `UNKNOWN`, but it cannot be submitted for pharmacist review until both the classification and
its evidence source are identified. On first installation, legacy policies return to `DRAFT` because
their previous approval did not verify the new evidence fields. Its legacy backfill runs only once, so rerunning
the idempotent migration does not overwrite pharmacist-reviewed values.

Migration `7.73` adds a database constraint between `product_type` and `regulatory_framework`.
Contradictory legacy rows are reset to `UNKNOWN`/`DRAFT` for human review instead of being guessed
into a legal class.

**Omnichannel Inbox read path (`7.51`)** — `/admin/inbox` reads the latest conversation list and the
selected conversation separately. Recent-list indexes cover tenant/status/time ordering, detail
indexes cover latest message/event slices, and trigram indexes support bounded text search across
conversation previews, customer refs, message bodies, CRM names, and cached channel display names.
Keep list/detail GraphQL queries bounded; do not reintroduce unbounded message/note/event reads on
the initial inbox view.

**Inbox self-availability (`10.118`)** — `bms_set_own_inbox_availability(tenant, user, available)`
is a narrow security-definer update of the legacy `users.is_available` field. It rejects missing
input and a transaction whose `bms.tenant_id` or `app.editor_id` differs from the requested tenant
or user, updates only that tenant/user row, and returns whether it found one. Only `bms_app` receives
EXECUTE; it receives no direct `users` UPDATE grant. Apply this migration before deploying the
service change that calls the function.

Explicit BMS presales callback requests reuse this existing work queue rather than creating a
parallel lead table. The transaction reopens the conversation, adds `sales-callback` and `hot-lead`
tags and ensures at least one unread marker. It preserves an eligible assignee, otherwise chooses
the least-loaded available Sales user (then Manager/Administrator fallback) with `inbox.view` and
`inbox.reply`. It writes PII-minimized internal mentions for the assignee and tenant Administrators
(up to 50, including unavailable ones) and appends `presales.callback_request` to `bms_audit_log`. Active
callback-tagged conversations sort ahead of ordinary recency. Notification delivery is best-effort
after commit; the committed Inbox row and audit remain the source of truth. Repeats within 15 minutes
of the last non-repeated request do not duplicate the note/notification but still append an audit
occurrence and retain priority. Reassignment or a fresh callback after completion bypasses that
dedupe. Closing the conversation removes `sales-callback` in the tenant transaction, so a later
ordinary message does not inherit completed urgency. Other tags, including `hot-lead`, remain.

**`bms_orders` / `bms_order_items`** — orders start directly at `PENDING` with stock already
reserved; there is no separate `DRAFT` status in the implementation despite earlier planning docs
mentioning one. `bms_order_items` snapshots `unit_price` at order time (not a live join to
`bms_products.price`), so historical order totals don't change if a product's price changes later.
Since `7.21`, `bms_orders.total_amount` is the **post-discount** amount actually owed;
`discount_amount`/`coupon_code` are snapshotted at order creation the same way item prices are, so
totals stay correct even if the coupon is later edited or deleted.

Since `7.86`, an item can snapshot a selling unit in `pack_code`, `pack_qty`, and
`pack_unit_price`. Migration `9.21` makes line uniqueness match that model: one order may contain the
same SKU and size once per normalized selling unit (for example, one `BOX` line plus one loose
`BASE` line). `NULL`, blank, and any case/spacing variation of `BASE` all identify the same loose-unit
line, so they cannot bypass uniqueness or produce duplicate base rows.

Since `9.22`, `receipt_unit_price` separately snapshots the selling-unit price shown before
wholesale/promotion and order-level discounts. Since `10.13`, `line_amount` is the exact amount
charged by the sale line before order-level discount; it is authoritative for VAT, refunds,
commission and reports because a two-decimal `unit_price` cannot encode 100 / 3 exactly. The
per-unit `unit_price` remains a rounded display/reference value. Receipt reprints use
`receipt_unit_price` plus the snapshotted discount breakdown,
so a size priced at 1,000 with a 10% cross-size wholesale rule still reprints as 1,000 and an
explicit −100 adjustment instead of silently relabelling the product price as 900. Legacy rows are
backfilled once from the best available variant/base-pack evidence at migration time; new rows are
exact snapshots created with the order.

Since `9.23`, `pricing_snapshot` preserves the wholesale tiers and product promotion used when the
order was created. A POS partial return prices the retained quantities against this snapshot, not the
shop's current rules: dropping below a wholesale threshold therefore removes that price from the
retained basket. `bms_pos_returns.pricing_adjustment_amount` records how much this reduced the current
refund, while `remaining_amount_after_return` records the resulting net balance. The original order
and tax document remain immutable. Legacy rule snapshots are reconstructed once from the rules present
when `9.23` is applied, because the exact historical rule set was not previously stored. That
reconstruction is not authoritative and is never used to change a legacy refund; only snapshots
written with `source: "SALE"` while creating a new order can trigger retained-basket repricing.
Migration `9.24` enforces that provenance marker and updates the database comment so support tools do
not mistake legacy reconstruction for an exact historical snapshot.

Migration `10.41` adds `BUY_A_GET_B` to `bms_product_promotions`, with `buy_size`,
`gift_sku` and `gift_size`. Its CHECK requires positive purchase/gift quantities, different SKUs,
both variant codes and no bundle price; the gift foreign key includes `tenant_id`. Existing
scope uniqueness and RLS remain unchanged. Only direct-stock RETAIL_POS variants qualify.
Both participating loose-unit order lines snapshot `crossSkuGifts: [{ rule, awardedQty }]`;
the rule includes its ID, SKUs, variants and quantities. Named packs keep their own prices and
do not earn or consume gifts. The gift is a normal stock-backed line with an exact `line_amount`,
not an order-level discount. Partial returns use frozen evidence and refuse
`GIFT_RETURN_REQUIRED` before writes when a gift losing entitlement has not been returned.
Refund allocation preserves paid B retained by the customer and a previously refunded paid B
cannot stand in for a free gift on a subsequent return. No additional financial ledger is created.
Legacy promotion reads/writes and sales also work before `10.41`; only the new kind requires it.
The gift-product foreign key intentionally restricts ordinary product deletion. The authorized
whole-tenant purge deletes the tenant's promotion rows before its products so that this second
product reference cannot block deletion; the purge remains atomic and does not weaken the FK.

**Input-tax identity (`10.13__bms_tax_leak_guards.sql`)** — the active tax-invoice unique index uses
tenant, supplier tax ID, normalized supplier branch (`NULL`/blank → `00000`) and a document number
normalized by upper-casing and removing whitespace/hyphens. Its preflight aborts when historical
rows collide; it never chooses or deletes a financial record automatically.

**Shipping carrier integration (`7.76`/`7.77`)** — both migrations are additive on `bms_shipments`;
a manual shipment stays valid and simply keeps `carrier_booking_status = 'manual'` with the sync
columns null. `7.76` adds `external_shipment_id`, `carrier_last_synced_at`, and
`carrier_tracking_source` (`manual`/`live`/`mock`). `7.77` adds the retryable booking state —
`carrier_booking_status` (`manual`/`ready`/`booking`/`booked`/`failed`/`unconfigured`/
`not_implemented`), `carrier_booking_error`, `carrier_booking_attempted_at` — and replaces `7.76`'s
lookup index with `uq_bms_shipments_external_shipment_id` on `(tenant_id, carrier,
external_shipment_id)`, so an idempotent retry can never bind one carrier parcel to two local
shipments. `bms_shipment_tracking_events` is the tenant-scoped, RLS-protected event history:
`UNIQUE (shipment_id, carrier_status, occurred_at)` makes repeated polling idempotent, and
`source` is constrained to `live`/`mock` so mock-mode data can never be read back as real carrier
history. Carrier requests happen outside the fulfillment transaction, so these columns — not an
in-transaction call result — are the record of what the carrier actually accepted.

**`bms_coupons` (`7.21`)** — one row per discount code, `UNIQUE (tenant_id, code)`. `type` is
`PERCENT` (capped at 100 by a `CHECK`) or `FIXED`. Redemption is applied inside the same transaction
as `createOrder()` (`applyCouponInTx()`, `lib/bms/coupons.ts`) — the coupon row is locked with
`FOR UPDATE` and `redemptions_count` incremented atomically, so concurrent checkouts can't both
"win" the last redemption of a limited coupon. `redemptions_count` is decremented again only for
pre-sale cancellation paths (`cancelOrder()` and unpaid-order auto-release) in the same transaction
that returns reserved stock. Payment rejection alone leaves the order open and does not release the
coupon; post-sale returns/refunds do not release coupon quota automatically. Per-customer limits are
checked by counting matching non-cancelled `bms_orders` rows directly; there is no separate
redemption-log table.

**`bms_customer_coupon_wallet` (`7.25`)** — a light entitlement table that records which coupons a
customer has explicitly received. One row represents one `(tenant, customer, coupon)` relationship;
the unique constraint is intentionally permanent, so re-granting the same coupon later reuses the
row by clearing `revoked_at` and refreshing `assigned_at` instead of creating duplicates. This table
does **not** carry the source of truth for usage counts or redemption state — those still come from
`bms_orders` — but it lets the product answer "which coupons belong to this customer", "what was
sent to them in chat", and "which assigned coupons are near expiry" without guessing from all global
active coupons. The current assignment flow is best-effort from staff Inbox coupon sends
(`sendStaffMessage()`), source-tagged as `MANUAL_CHAT`.

Since `7.26`, the same table also carries a lightweight lifecycle snapshot: `ASSIGNED`, `RESERVED`,
`REDEEMED`, `REVOKED`, `EXPIRED`, plus timestamps and order links
(`claimed_at`, `reserved_at`/`reserved_order_id`, `redeemed_at`/`redeemed_order_id`, `expired_at`).
These fields are intentionally derivative and UX-oriented: they help AI and operators talk about
"ลูกค้าใช้คูปองนี้ไปหรือยัง" or "กำลังจองอยู่กับออเดอร์ไหน" without replacing the authoritative
order/payment facts. Pre-sale cancellation clears a reservation (and even a paid-path redemption if
that order is cancelled before shipping) so the wallet remains consistent with the coupon quota
release policy. The database CHECK still accepts legacy `CLAIMED` rows from the earlier claim-link
experiment, but the current product flow normalizes those rows back to `ASSIGNED`; customers no
longer need to press a claim button.

**`bms_tenant_channels`** — one row per `(tenant_id, channel)`, `channel` is a free-text column
(no CHECK constraint / enum), storing `access_token`, `channel_secret`, and the distinct
`webhook_verify_token` **encrypted** (AES-256-GCM via `lib/bms/crypto.ts`), plus a provider-owned
`external_account_id`, an `extra JSONB` column and `active BOOLEAN`. For Facebook Messenger,
`external_account_id` is the Page ID: the webhook binds `entry.id` to it rather than treating the
tenant id in the callback URL as provider authority. Because `channel` is
unconstrained text, adding a new channel (e.g. Shopee/Lazada) needs no migration — only application
code needs to know the new value (see [../integrations/](../integrations/)). LINE OA bot/source
display metadata is cached in `extra` (`botDisplayName`, `botBasicId`, `botPictureUrl`,
`botChatMode`, `botInfoSyncedAt`) so Inbox can show which OA/shop received a message without
calling LINE APIs during reads. The server-owned `botIdentityTokenHash` binds provider-verified
identity to the current access token for assistant routing (a digest, not a bearer credential).
Channel settings cannot overwrite provider-owned fields; token replacement clears them. Bot-cache
writes run in `beginTenantTx()` and compare the stored encrypted token before merging the JSONB,
so responses from an old token cannot overwrite a replacement's identity. Existing unbound caches
are verified once before text processing; no schema migration is needed for these JSONB fields.

**Channel Health (`6.4__bms_channel_health.sql`)** — `bms_tenant_channels` also carries `status`
(CHECK-constrained enum: `connected`/`token_expired`/`webhook_failed`/`rate_limited`/`no_events`/
`send_failed`), `status_detail`, `last_error_at`, `last_inbound_event_at`, `last_outbound_success_at`,
`last_checked_at` — the shop's actual connection health, deliberately separate from `active` (the
admin's on/off switch). `active`+`has_token` are checked client-side before trusting `status` at all,
since a never-configured channel still defaults to `status = 'connected'` in the DB (meaningless until
a real webhook/send event happens). `bms_channel_health_log` is an append-only history of status
transitions (written only when status actually changes), separate from `bms_audit_log` because these
are automated events from external platforms, not admin actions. Written exclusively through
`setChannelStatus()` in `lib/bms/channelHealth.ts` — see [../integrations/lazada.md](../integrations/lazada.md)
for a caveat on what a `webhook_failed` badge means for the Shopee/Lazada beta scaffold specifically.

**AI Provider Health (`7.34__bms_ai_provider_health.sql`)** — same shape as Channel Health but for the
shared platform AI provider (Anthropic/DeepSeek/Qwen OCR) instead of a chat channel. `bms_ai_provider_health`
has **no `tenant_id`** and no RLS (same convention as `bms_plans`) because it tracks the platform's own
shared credentials, not any one shop's data — a tenant's own BYOK key failing is that tenant's problem
and is intentionally not tracked here. Composite primary key `(provider, purpose)` because one provider
can serve more than one purpose independently (Anthropic can back sensitive `chat` baseline/fallback
and, if `BMS_SLIP_READER_FALLBACK_PROVIDER=anthropic`, `ocr` slip fallback — each can be
healthy/unhealthy on its own).
Written exclusively through `setAiProviderStatus()` in `lib/bms/aiProviderHealth.ts`, called from three
places: `finalizeAiUsageEvent()` in `lib/bms/aiUsage.ts` (the single choke point every shared-key chat
and OCR call already passes through — BYOK-sourced events are skipped by checking `source = 'shared'`),
the `/admin/env` "ทดสอบ" button (`testPlatformAiKey()` in `lib/bms/aiConfig.ts`), and the cron
`POST /api/bms/ai/check-health`. `bms_ai_provider_health_log` is append-only history, written only on
an actual status change (same anti-spam rule as `bms_channel_health_log`).
The UI derives `STALE` for a connected row whose `last_checked_at` is older than the configured
freshness window; `stale` is not stored in the database status constraint.

**Tenant AI provider (`7.35__bms_tenant_ai_provider.sql`)** — adds a constrained
`bms_tenant_ai_config.provider` (`anthropic`/`deepseek`, default `anthropic`) so legacy BYOK rows
retain their meaning while new tenants can supply a DeepSeek key. The encrypted-key column remains
the same and arbitrary tenant-supplied base URLs are intentionally unsupported.

**Failure incidents (`7.36__bms_failure_incidents.sql`)** — tenant-scoped, append-only log of system
failures that reached a customer or degraded AI behavior, written only through `reportBmsFailure()`
in `lib/bms/failureAlert.ts`. Deliberately **per-occurrence rows** (like `bms_audit_log`) rather than
one status row per subject (like `bms_ai_provider_health`): the question this table answers is *which
conversations were affected*, so a shop can follow up with each customer, not *is it broken right
now*. `conversation_id` is **intentionally not a foreign key** — an incident must still be recorded
when resolving the conversation is itself the failure being reported, and when the conversation was
later deleted. `notified_shop_at`/`notified_platform_at` double as the alert-cooldown source
(`MAX(...)` per `(tenant_id, code)`), so no separate dedupe table is needed; they are set only after a
notification actually succeeded, so a failed/timed-out notification retries instead of starting a
silent cooldown. This table complements rather than replaces Channel Health and AI Provider Health:
those record *connection status*, this records *customer-visible events that already happened*.

**Generated report exports (`7.53__bms_generated_reports.sql`)** — tenant-scoped, append-only rows
describing each on-demand report export (`SALES` / `INVENTORY` / `PROFIT`) created from
`lib/bms/reportEngine.ts`, regardless of whether the caller came from GraphQL, REST, or the staff AI
tool. Each row stores the export type/format, user-supplied params JSON, optional AI executive
summary text, `generated_by`, and a nullable `file_id` reference into the shared `files` table. The
database row is tenant-owned and RLS-protected, but the referenced file still lives in the global
`files` table, so downloads must verify both: the requester's tenant owns a row in
`bms_generated_reports` for that `file_id`, and the underlying `files` row exists and is not deleted.
That is why report downloads use `/api/bms/reports/download/[id]` instead of the public-ish
`/api/files/[id]` path used for ordinary attachments/images. This table is an audit/history ledger,
not a mutable "latest report" state table: re-generating the same report creates a new row and file.

**Job run history (`7.55__bms_job_runs.sql`, renumbered from `7.53` while merging
`feat/redis-infra-improvements` into `feat/report-generation` — `7.53` was already
`7.53__bms_generated_reports.sql` on this branch, and `7.54` is
`7.54__bms_report_email_permission.sql`)** — platform-wide (no `tenant_id`/RLS, same convention
as `bms_ai_provider_health`) append-only log of every cron/batch invocation, filling a gap
`/admin/operations-schedule` used to admit openly: that page could describe a job's intended
schedule/purpose by reading source files, but never showed a real last-run status. One row per
invocation via `lib/bms/jobRuns.ts` `recordJobRun()` (inserts `status='running'`, then updates to
`success`/`error` once the wrapped function settles — the same helper closes the row on both
outcomes so a route can't forget to) or `recordExternalJobRun()` for a job that already finished
outside this process (currently only the `daily-log-triage` GitHub Action, reporting back through
`POST /api/bms/jobs/report-run`). `job_name` matches the `key` used in
`lib/bms/operationsSchedule.ts`'s `DEFINITIONS` array by convention, not a foreign key — the two
were built as separate registries (one describes "what a job is", the other "what actually
happened") and are joined only in the UI. A `running` row whose process crashed before finishing is
never auto-corrected; the UI flags it "stuck" once it's older than a fixed threshold rather than
guessing at a real outcome.

**Sales digest reports (`7.37__bms_report_subscriptions.sql`)** — `bms_report_subscriptions` is one
row per tenant (`tenant_id` PK, like `bms_store_profile`): frequency (`DAILY`/`WEEKLY`/`MONTHLY`),
send hour (+ weekday for weekly / day-of-month for monthly), a recipient + enable flag per channel
(email address, Slack webhook URL — encrypted like `channel_secret` via `lib/bms/crypto.ts`, LINE
user id), an overall `enabled` flag, and `last_sent_at`/`last_period_key`/`last_status` for
idempotency. `bms_report_deliveries` is append-only (like `bms_audit_log`), one row per channel per
send attempt, so the platform-admin page can show real delivery history instead of just a single
last-status field. `last_period_key` (e.g. `DAILY:2026-07-30`) is the actual dedup key — the cron
can be invoked at any frequency (hourly, even more often) without ever double-sending, since a
tenant whose current period already matches `last_period_key` is skipped. `sendTestDigest()`
deliberately does not touch `last_sent_at`/`last_period_key`, so testing configuration never
disturbs the real schedule. Both tables have the standard tenant-owned RLS policy and `bms_app`
grants; there is no new permission — the shop-facing config mutation gates with the same
`requireTenantAdmin()` pattern as `bms_store_profile`/`bms_tenant_channels`, and the cross-tenant
platform view gates with `requirePlatformAdmin()`.

**`bms_product_images` (`6.5__bms_product_images.sql`)** — ordered gallery rows
`(tenant_id, product_sku, file_id, sort_order)` pointing at the shared `files` table. The older
`bms_products.image_url` column remains in place as the canonical cover image for backward
compatibility with existing UI/API consumers. In the current implementation, product save replaces
the gallery rows for that SKU inside the same tenant-scoped transaction, then repopulates them in
the submitted order. The table has its own RLS policy and explicit `bms_app` grants; forgetting
those breaks product save even if the table itself exists.

**Support tickets (`7.45__support_ticket_comments.sql`)** — `support_tickets` stores the public
support intake from `/support`; it keeps the user-submitted contact/topic/message plus page/UA/IP
metadata and trackable `updated_at` / `closed_at` timestamps. `support_ticket_comments` stores the
internal notes and status transitions for `/admin/support-tickets`, preserving a readable history
of what changed and why. The support tables are platform-wide rather than tenant-owned because
they belong to ops/support, not a specific shop's business data. Anonymous intake is rate limited
before the insert (5 per sender address, 20 per IP per hour).

**`bms_role_permissions`** — composite key `(tenant_id, role_id, permission)`; `permission` is a
free-text string validated against the `BMS_PERMISSIONS` catalog in `lib/bms/permissions.ts`, not a
DB-level enum. Administrator role bypasses this table entirely (hardcoded super-access in code).
Verified self-serve shop signup creates the shop's first user with the active `Administrator`
role; both `users.role` and `users.role_id` must agree, and missing role setup aborts signup.
Migration `10.121` upgrades only email-verified signup owners still on `Manager` when that shop
has no Administrator and no later `user.update` audit for the owner. Other Manager accounts are
left unchanged. The role change and its audit row are atomic, and the session version is bumped.
The ordered `10.121` file now uses a transaction-local two-minute statement limit, five-second
lock limit, and advisory lock. Retail Local accepts only the exact pre-timeout `10.121` checksums
for installations that already applied it, preserving their ledger evidence; fresh installs run
the bounded file in order. Migration `10.128` repeats the same guarded repair after `10.121`
for older installations and is idempotent. After a failed HeidiSQL attempt, run `ROLLBACK;`
alone in the same connection before rerunning the ordered sequence; see
[the owner-repair runbook](owner-repair-rollout.md). A zero-row retry is valid when no eligible
owner remains.
Migration `7.78` seeds `user.view`/`user.manage` here for `Manager` in every tenant, which is what
lets a shop owner manage their own staff; *which* users they may touch is a separate code-level role
rank (`lib/bms/staffRoles.ts`) and is not stored in this table — see the RBAC section of
[api.md](api.md) before changing either half.
`setRolePermissions()` validates every requested permission, locks the tenant row, replaces that
tenant's role matrix, and writes the actor's `rbac.set` audit in one tenant transaction. A failed
insert or audit rolls the prior matrix back; the GraphQL resolver checks Administrator before calling
the service and requires an explicit `confirmed` argument. The UI shows the exact grants and
revocations before sending that argument. Effective permission and matrix reads also establish
tenant RLS context. The pure
contract covers rollback; verify grants and RLS on an isolated database.

**Shared AI budget (`10.54__bms_ai_cost_budget.sql`)** — adds nonnegative
`budget_reserved_usd NUMERIC(16,8) NOT NULL DEFAULT 0` to `bms_ai_usage_events` and a partial
`(tenant_id, year_month)` index for `source='shared'`. Existing RLS/grants continue to apply.
The USD admission cap was removed by policy `10.56`; the column/index remain as historical
accounting evidence. New attempts record provider counters before I/O but reserve no USD.
Unknown costs remain NULL and old reservations retain the existing finalization behavior.
See [current policy and historical audit](../ai/usage-cost-audit.md).

**AI limit notices (`10.55__bms_ai_limit_notices.sql`)** — the former budget-denial columns remain
for compatibility. `bms_ai_limit_notices` is tenant-RLS protected and unique by tenant/month/
dimension/level. Since `10.56`, only CREDITS (displayed as AI points) produces notices; historical
BUDGET notices are stored but excluded from the AI inbox. Reads and acknowledgements join by
recipient and tenant. Point thresholds are 80%, 90%, exhaustion and recovery; notification failure
rolls back only its savepoint and retries on later accounting operations/reads.

**AI point packages (`10.56__bms_ai_points_packages.sql`)** — at this historical migration, Free was
100/month, Pro 1,000/month at THB 599, and Business unlimited at THB 1,990; `10.73` below supersedes
the current Business allowance with 5,000/month after its rollout-month transition. `10.56` updates
`price_monthly`, `ai_credits_monthly` and legacy
`max_ai_messages_month`. Periods reset at 00:00 Asia/Bangkok on the first; previously recorded
UTC-month events are not reassigned. Runtime grant reconciliation preserves consumption and
adjustments. Legacy budget API limit/remaining are -1, status NORMAL, blocked false.

**Cloud freemium phase one (`10.73__bms_freemium_phase_one.sql`)** — updates the existing global
`bms_plans` catalogue: Free/Pro/Business have 100/unlimited/unlimited products, 2/5/20 users
(including owner), and unlimited orders. Prices stay 0/599/1,990 THB. No tenant resources are
deleted or disabled; quota checks continue to reject additions only. Product counts include all
SKUs, not only active ones. At this phase, channel limits remained legacy metadata; `10.75` below
later introduced and advertised branch/device/channel admission limits for new shops.
Two nullable columns, `ai_credits_previous_monthly` and `ai_credits_effective_at`, preserve the
old Business AI allowance until the first Bangkok midnight of the month after migration.
The raw target is 5,000 in both AI columns; plan reads resolve the schedule before accounting or
display. Accounting captures one instant for both the resolved allowance and Bangkok ledger month,
so a slow query across midnight cannot apply an old allowance to the new month.
Grant-writing services read the live plan under a tenant FOR SHARE lock in the same transaction
as the monthly grant (tenant -> month -> event lock order). Plan mutation and its audit are atomic;
an audit failure rolls back entitlement changes. Starter Catalog checks the complete batch against
the shared product quota under the tenant lock before inserting any sample rows; old rows remain
untouched. Retail Local bypasses Cloud product/staff caps in manual, sample and import paths.
Reruns retain the original deadline and old allowance. No new tenant table/RLS/grant is
needed. Deploy schedule-aware code first; restore raw AI values before an application rollback.
This is not recurring billing, trial expiry, paid feature gating, or a branch/device/channel cap.

**Feature access (`10.74__bms_feature_access.sql`)** — additive non-null SMALLINT
`bms_tenants.feature_policy_version`, CHECK 1/2. One atomic migration adds the column with
default 1 for existing shops then changes the insertion default to 2. Reruns never backfill or
reclassify shops. Version 1 permanently retains only `REPORT_SCHEDULE` and `RETENTION_ENGINE`;
version 2 uses the live plan (Pro+ / Business respectively). No expiry, tenant-facing setter,
new table or RLS/grant is introduced. `featureAccess.ts` selects by server-derived tenant and
locks the tenant in admission transactions to serialize against plan updates. An absent column
before migration means legacy, but missing tenants and DB failures never grant access.
Existing subscription rows retain operational access after downgrades. Existing Retention cases
remain readable/actionable, with an explicit existing-only reconciliation that creates no cases
or recommendations. Both write entry points now audit in their tenant transaction. Core services,
cron delivery, point quotas and Retail Local remain unchanged. Deploy all instances before the
migration; rollback application gates without dropping/recreating the version column.

**Capacity and package evidence (`10.75`)** — `bms_plans.max_branches/max_devices` plus
`max_channels`: Free 1/1/1, Pro 1/3/3, Business 5/10/-1. New
`bms_tenants.capacity_policy_version` uses the same atomic existing=1/new=2 rollout,
independently of `feature_policy_version`; it is never rewritten on plan changes or reruns.
`entitlements.ts` owns plan lookup, product/staff limits, feature admission and registered
capacity. `plans.ts`/`featureAccess.ts` are compatibility re-exports. Tenant FOR UPDATE serializes
branch/device/channel admission with concurrent registrations and plan changes. Channels here means
configured LINE/TikTok/Facebook/Instagram/web/Shopee/Lazada rows in `bms_tenant_channels`, not POS
sales or the separate contract-gated delivery adapters. Count ALL rows, including disabled
registrations. Existing identities always remain editable/reactivatable;
legacy and Retail Local have unlimited capacity in these three categories only. No gate on
checkout, device pairing/token refresh, webhooks, existing jobs or AI provider calls is added.

Dev fake seeders use the same product/user quota authority under tenant locks; recipe ingredients
and the owner count toward their respective limits. New test-shop plan selections are validated
against `bms_plans` and recorded as `dev.fake.shop.provision` in the same transaction. Full/scenario
presets fit remaining capacity; reseeding never changes an existing plan. Legacy fake AI usage
counter writes are retired (HTTP 410); point tests use the existing audited platform adjustment flow.

`bms_package_events`: UUID key, tenant FK (cascade only on tenant deletion), kind
BASELINE/SIGNUP/PLAN_CHANGE, nullable from_plan, required to_plan, actor and occurred_at.
One BASELINE or SIGNUP per tenant via partial unique index; changes require distinct from/to.
Tenant RLS with SELECT/INSERT grants only; no app UPDATE/DELETE. Time and tenant indexes support
cohort reads. Baseline snapshots legacy shops at rollout, never invents their historical signup
or conversion. Verified signup captures SIGNUP after commit using a fresh tenant transaction;
plan changes capture transitions under the tenant lock, alongside the authoritative audit.
Telemetry savepoints preserve business outcomes on telemetry failure; telemetry statements are
bounded to 1 second and lock waits to 250 ms (or stricter caller limits). Caller settings are
restored on success or savepoint rollback. Logs report gaps and the
platform report counts untracked cohorts. The authoritative plan audit also stores fromPlan/planCode;
conversion reads use that evidence if telemetry failed, without counting a shop twice. SIGNUP time
uses the verified tenant's creation timestamp, not the later telemetry write. Unobserved history
before rollout is never invented. No business-table trigger or provider I/O is installed.

Platform-only `bmsPackageMetrics(from,to)` uses a half-open window (max 366 days), distinct shops
per Free cohort, and excludes test-* tenants. New SIGNUP and legacy BASELINE conversions remain
separate; repeated upgrades count once. This is plan conversion, not payment/revenue. Cost reads
reuse `bms_ai_usage_events` by tenant/shared-vs-BYOK; SUM(NULL) stays NULL, with explicit
unpriced call counts. Zero-call events cannot mask unknown cost on real provider attempts; a group
with no attempts has zero cost. Cross-provider attempts in one event cannot be attributed entirely to its
original provider label. These are attributed AI costs only, not total operating costs or invoices.

Restored-schema rollout evidence must follow [the freemium rehearsal runbook](freemium-rehearsal.md).
Its read-only snapshots compare counts/fingerprints and trigger metadata; offline source checks
do not certify the migration against existing shop data.
Roll out compatible code on every instance before 10.75. Rollback application gates, not policy
columns/history. Rehearse on a restored throwaway DB before any production rollout.

**Sustainable package catalogue (`10.101`, `10.102`)** — the current public Cloud matrix is
Free/Pro/Growth/Business/Enterprise Factory at THB 0/990/1,990/4,900/29,900 per month and
THB 0/9,900/19,900/49,000/329,000 per year. Enforced product limits are
100/5,000/15,000/50,000/200,000; total-user limits are 2/5/15/40/150;
branch/device/channel limits are 1/1/1, 1/3/3, 3/6/5, 5/10/10 and 10/50/20; AI grants are
100/1,000/2,500/5,000/10,000. Orders remain
unlimited because no order-volume package admission gate exists; the catalogue must not advertise
an unenforced transaction cap. Enterprise carries both paid feature keys but is not self-serve:
the public UI routes it to sales and states the workload assessment and minimum annual contract.
The migrations are idempotent, preserve tenants and resources, and bump a plan version only when
the row actually changes. Monthly prices and `price_yearly` are catalogue evidence, not payment.
Recurring collection and storage/API metering,
Full-vs-Light user licensing, support hours, implementation, custom
integrations and SLA enforcement are not implemented by this migration and must not be implied.

**AI usage accounting (`7.82__bms_ai_usage_accounting.sql`)** — splits what used to be one
`credits_used`/`estimated_cost` pair on `bms_ai_usage_events` into three independent dimensions:
`billable_credits` (what the tenant was charged — one credit per *logical* request on a finite plan,
zero on an unlimited plan), `provider_calls` (actual provider attempts), and `actual_cost_usd` (metered
cost attributed from provider-reported tokens against the configured rate card), plus
`unpriced_provider_calls` for attempts that returned no usage. `estimated_cost` on both
`bms_ai_usage_events` and `bms_ai_usage_monthly` widens to `NUMERIC(16,8)`, because the old
`NUMERIC(12,4)` rounded small but valid per-request costs to zero. `actual_cost_usd` is nullable **on
purpose**: unknown cost must never be recorded as an authoritative `$0`. `CHECK` constraints keep all
three counters non-negative and `unpriced_provider_calls <= provider_calls`. The backfill classifies
legacy rows (using `meta.provider_calls`, `error_message`, `status`, `source` and `completed_at`) and
stamps `meta.usage_accounting_version = '2'`, so re-running the migration is a no-op. Two indexes
support the read paths: `created_at DESC` for the recent-usage tables and a partial
`(tenant_id, year_month, created_at) WHERE status = 'started' AND completed_at IS NULL` for the stale
reservation sweep. Attempts belonging to one logical request share `meta.usage_group_id`, and
`requests` counts `DISTINCT usage_group_id` — do not treat one event as one billed request.

**Default account language (`7.81__users_language_default_th.sql`)** — changes only the `users.language`
column default from `'en'` (set way back in `1.13`) to `'th'`, because none of the three `INSERT INTO
users` paths set the column and a brand-new account therefore flipped a Thai visitor's UI to English on
first login. Existing `'en'` rows are intentionally left alone: an explicit English choice cannot be
distinguished from an untouched default. The `CHECK (language IN ('th','en'))` from `7.56` still applies.

**Auth hardening (`7.80__auth_session_and_reset_token_hardening.sql`)** —
`users.admin_session_version` invalidates existing admin JWTs after a password or role change;
request authentication compares it with the live user row. `password_reset_tokens.token_hash`
stores only a SHA-256 digest of the bearer token. The legacy plaintext `token` column remains
nullable for migration compatibility but new code never writes or queries it.

**`bms_audit_log`** — append-only business audit. Required decisions use `insertAuditInTx()`
(`lib/bms/audit.ts`) and roll back with the business write if audit fails. Legacy resolver
`audit(ctx, action, target, meta)` remains best-effort and swallows failures.
Migration `10.131` adds stable `actor_user_id`, actor/source/target classification, request and
idempotency keys, and removes `UPDATE`/`DELETE` grants from `bms_app`. Required business audits use
`insertAuditInTx()` on the same transaction; `audit(ctx)` remains best-effort for diagnostics.
Migration `10.132` adds a tenant/legacy-text-actor/time index for exact UUID-text history lookups;
`listAuditTimeline()` limits each source before merging them, then uses keyset cursors rather than
offsets. This bounds the final merge even when the audit tables are large. The tables themselves
are still unpartitioned and have no retention/archive policy; see the audit traceability capacity
section before claiming ten-year operating readiness.
`bms_security_events` records auth and sensitive-read events, including platform/unknown-tenant
events that cannot fit `bms_audit_log.tenant_id NOT NULL`. See
[audit traceability](audit-traceability.md) for guarantees and known gaps.
The AI runtime writes `ai.tool_call` for every tool success, failure, denial, or proposal. Its meta
contains only surface/outcome/permission/sensitivity/channel—not raw args, prompts, or customer PII.
Successful AI writes also retain their normal domain action, while confirmed sensitive proposals
are audited by the existing GraphQL mutation.
Realtime diagnostics write `inbox.diagnostic_event` for `Emit` and `inbox.diagnostic_message` for
`Create Msg`. The latter also creates ordinary tenant-scoped `bms_conversations`/`bms_messages`
rows using `customer_ref = diagnostic:{channel}:{adminId}`, `sender = diagnostic`, and
`meta.diagnostic = true`; no separate diagnostic tables or migrations are required.

**`bms_store_profile` (`6.9__bms_store_profile.sql`, `7.30__bms_ai_context_strategy.sql`,
`10.90__bms_customer_display_background.sql`)** —
one row per tenant (`tenant_id` PK), holding the store facts AI may disclose to customers:
business type, name/about/address/phone/hours, shipping and return policies, shop-owned receiving
accounts, and flat/free-threshold delivery estimates. It has forced RLS and explicit `bms_app`
grants; writes run through `beginTenantTx()`. Carrier quotes are not stored or implied—the current
estimate is only the shop-configured flat-rate policy.
The nullable `customer_display_background_url` stores the tenant-owned public file URL used only by
the idle customer-display welcome phase; cart and payment screens do not consume it.

Receipt-language extension (`9.39`) stores `receipt_language_mode` (`th`, `en`, or `bilingual`) on
the same tenant profile. It is customer-document policy shared by the POS preview, ESC/POS output,
email, and LINE; it is deliberately independent from the AI language and staff UI preference.

Signup/onboarding extension (`7.42`) — the current store-profile `business_type` remains the broad
AI-facing classification, while the separate optional `business_archetype` field captures richer
onboarding/demo defaults. `bms_pending_shop_signups.business_archetype` stores the value until email
verification, then `verifyPendingShopSignup()` copies it into the first `bms_store_profile` row in
the same transaction that creates the tenant and Administrator owner. Email/password signup uses
the shared NFKC email identity and password rules (at least 8 characters, at most 72 UTF-8 bytes).
See
[../ui/shop-signup-archetype-spec.md](../ui/shop-signup-archetype-spec.md).

Migration `7.43` enforces the shared archetype allowlist at the database boundary (while allowing
`NULL`) and stores durable onboarding state on `bms_store_profile`: completed/skipped step keys,
dismissed time, and last-seen time. It also adds `resolved_order_id` and an order-item
`recovered_revenue` snapshot to restock subscriptions, so recovery KPIs are attributable to a real
tenant order rather than inferred from status alone.

Migration `7.44` adds the intermediate restock `ORDERED` state and a tenant-scoped
`bms_onboarding_seed_runs` ledger. The ledger records completed seed stages and allows a failed or
stale run to resume without repeating already completed stages; RLS and `bms_app` grants match the
other tenant-owned onboarding data.

Migration `9.43` makes `business_archetype` immutable after the tenant's first real order. The
service reads and merges the profile inside a tenant transaction, while database triggers enforce
the same rule for every write path. Both sides lock the tenant row before checking order history;
because `bms_orders.tenant_id` references that row, a concurrent first order and archetype change
are serialized rather than both passing on stale snapshots. Demo-seed orders identified by the
reserved `FAKE-*` customer marker do not establish this lock.
When an archetype is selected, the profile service derives the legacy `business_type` from it even
if a GraphQL caller submits a conflicting type. Shops without an archetype retain their editable
legacy type. The settings form submits `tenantName` with the profile in one tenant transaction, so
a rejected profile cannot leave a renamed `bms_tenants` row behind. Both writes and their audit
entries commit or roll back together.

Migration `7.30` also adds validated AI language/ordering/required-field/short-reply/handoff policy.
`bms_inbound_events` is the tenant/channel/platform-event idempotency ledger, while
`bms_ai_synonym_candidates` stores bounded search misses for human review. Both have forced RLS and
`bms_app` grants. `bms_conversations.ai_state` is non-authoritative conversation memory; orders and
stock remain backend sources of truth.

Migration `10.104` adds `bms_channel_inbound_jobs` for Facebook/Instagram messages. Migration
`10.108` adds its bounded `event_meta` JSONB context for reply targets, quick replies and ad
referrals; it never stores the raw signed webhook payload. The unique
tenant/channel/event key is Meta `message.mid`; bounded message fields commit before AI or Graph API
I/O. `PENDING`/`FAILED` rows and pre-effect expired `PROCESSING` leases are retryable. Once
`effects_started_at` is stamped, an unknown outcome becomes `DEAD` instead of replaying a possible
order or stock write; `SUCCEEDED` is complete. The tenant-owned table has forced RLS and `bms_app`
grants; every claim/update runs inside `beginTenantTx()`.

**Multi-store stock capabilities (`9.40`–`9.41`, `9.45`)** — `bms_store_capabilities` stores manual tenant
overrides on top of archetype presets. `bms_product_stock_policies` stores product-level stock mode,
integer base unit, lot/expiry/FEFO flags, kitchen station, and optional scale mapping. Versioned
`bms_product_recipes`/items and product modifiers describe derived consumption. New orders snapshot
the resolved component lines into `bms_order_item_stock_consumption`; `bms_order_stock_lines` prefers
that snapshot and preserves direct/bundle fallback only for historical rows. `bms_kitchen_tickets`
and `bms_inventory_wastage` are tenant-scoped operational ledgers. Every new table has forced RLS,
`bms_app` grants, and composite tenant foreign keys.

Recipe content preservation (service change, no migration): `upsertProductRecipe()` appends a new
`bms_product_recipes` row and component rows when the definition changes, instead of replacing
components under an existing id. Only `active`/`updated_at` may change on an existing recipe via
this service. The product row lock serializes version allocation; the existing unique version and
one-active-version indexes remain authoritative. The same transaction records
`product.recipe_upsert` with the source recipe id. Old overwritten definitions cannot be recovered;
direct SQL is not prevented by a new trigger. No new recipe lifecycle columns are introduced.

**Restaurant item snapshots (`10.61`)** add nullable `bms_restaurant_check_items.stock_snapshot`
(JSONB object, version 1) and `bms_order_items.restaurant_check_item_id` (UUID composite tenant FK).
No new table, permission or trigger is introduced; existing tenant RLS and table grants remain.
The JSON records provenance (`FIRST_SEND` or `LEGACY_RESERVATION`), source order/item ids, base quantity,
resolved stock lines with recipe/modifier references, and cost amount/source. FIRST_SEND is written
only for NEW rows in the successful kitchen-send transaction, with `WHERE stock_snapshot IS NULL`.
SENT evidence is reused and moves with the check-item row; it is never sent through public APIs.
The FK intentionally prevents deleting a referenced check item: cleanup deletes order items first.
The authorized full-tenant purge is the exception: `deleteTenantRows()` nulls only the selected
tenants' order-item links before deleting checks, inside the existing purge transaction. A failed
purge restores these links; ordinary check operations cannot detach historical evidence.
The same purge also nulls those tenants' `bms_orders.restaurant_check_id` links before deleting
checks, releasing the reverse FK from migration `9.44` in that transaction.
Before deleting checks, it deletes the selected tenants' QR service calls, proposals, sessions,
table tokens and waitlist rows in FK order, then releases split/merge self-links. These actions
remain inside the authorized whole-tenant purge transaction.
The purge also clears member enrollment's `enrolled_shift_id` for the selected tenants after
their orders are removed and before their POS shifts are removed (`9.38`); customer rows are
deleted later in that same transaction.
Before deleting users, the purge removes the selected tenants' pharmacy assessments and then
protocols: assessments reference protocols without cascade, and reviewed protocols reference
their reviewer without cascade. A reviewer still referenced by another tenant's clinical record
blocks deletion; the purge never alters that other tenant's approval evidence.

The old SKU/size/pack unique index now applies only to non-restaurant lines. Restaurant orders use
unique `(order_id, restaurant_check_item_id)`, allowing different round snapshots for the same menu.
New restaurant order items use `stock_consumption_version=2`: the stock view must not apply either
legacy direct or bundle expansion when that explicit snapshot is empty. Return processing likewise
accepts an empty v2 snapshot as no stock to restore. Ordinary orders retain version 1 behavior.
Legacy adoption reads the current reservation's persisted consumption/cost only; source totals must
match exactly and per-item stock allocation must be integral. Unknown cost is retained, known cost
cents are allocated cumulatively. Insufficient evidence aborts the caller transaction.

Apply `10.61` before deploying: common order inserts/return reads reference the new column, so an
unmigrated database breaks more than the restaurant screen. Both columns are in schema readiness.
Re-running is guarded; rollout still requires the restored disposable-DB migration/RLS/transaction
checks. Rollback must retain snapshots, the split unique indexes and v2 stock-view semantics while
multi-line orders exist; do not restore the old unique index or discard evidence.

**Pinned subrecipes and SOP (`10.62`, restaurant costing phase 2).** Recipe headers add nullable
`direct_items` JSONB (NULL = legacy flat definition) and `sop_steps` JSONB (ordered strings, default
empty). `bms_product_recipe_subrecipes` stores `(tenant_id, recipe_id, child_recipe_id, qty)` with a
composite primary key, tenant foreign keys to both recipe versions, positive integer output quantity,
no direct self-reference, forced tenant RLS and `bms_app` grants. Parent deletion cascades its links;
deleting a referenced child is refused. Full-tenant purge deletes the product/recipe graph together;
partial cleanup must delete parent references/recipes first. No new realtime or revision trigger.
Like recipe headers, composition is configuration read on open and refreshed after save, explicitly
classified in the realtime coverage contract; it has no new websocket event or kitchen work event.

The save service expands child **output base units** into a compiled `bms_product_recipe_items` leaf
BOM using exact integer arithmetic. No batch production or prepared-product inventory is created.
Stocked preparation is a separate explicit workflow in `10.94`; see
[Release E](../business/operation-production.md). Recipe saves alone still never move stock.
All existing stock, availability and catalog-cost readers continue reading that BOM unchanged.
References keep explicit ids/versions even after deactivation. Parent recipes never auto-upgrade.
Definitions/SOP remain copy-on-write at service level, not protected against arbitrary SQL edits.
Changing SOP alone appends a version. Unchanged saves/status changes keep the id; omitted SOP/pins
preserve existing content. Legacy `items` remains the flat read shape; new `directItems` is the
authoring input. A legacy client may resave an unchanged flat BOM but cannot edit away composed
provenance. New editors submit `directItems`, `subrecipes`, `sopSteps` and never both ingredient inputs.

Bounds: 200 direct/compiled ingredients, 20 immediate child references, 64 distinct reachable versions,
8 child levels, 256 traversal visits, 50 SOP steps of 2,000 characters. Reject fractions/overflow,
missing or foreign children, repeated product ancestry, and malformed JSON; never truncate or guess.
The product lock serializes version allocation. Source headers use `FOR NO KEY UPDATE`, compatible
with pinned-child `FOR KEY SHARE`, to avoid opposite-reference edits taking incompatible key locks.
The recipe content/compiled BOM/references/activation/audit commit together.

Apply `10.62` before recipe editor/read APIs deploy (also apply `10.61` for phase 1). There is no
backfill and no update to historical order/check snapshots. Rollback retains definition evidence and
compiled BOM; do not use old editors to overwrite composed definitions. DB-free tests cover compiler,
service orchestration and API boundaries only. SQL execution, RLS/grants, FK cascade and concurrency
are unverified here: the user explicitly deferred DB tests on this machine.

**Recipe cost assumptions (`10.63`, restaurant costing phase 3).** Add nullable `cost_assumptions`
JSONB to the existing tenant-owned `bms_product_recipes`; SQL NULL means no assumptions. The guarded
constraint accepts only SQL NULL or an object. Existing recipe RLS and table-level `bms_app` grants
apply; no new table, trigger, ledger, sequence or historical backfill. The service validates the full
JSON shape: optional `labor`, `electricity`, `gas`, each null or `{quantity,rate,source}`. It stores a
canonical three-key object and appends a recipe version when assumptions/source change. Null category
means unknown, not zero. Labor is person-minutes and THB/person-hour; electricity kWh and THB/kWh;
gas kg and THB/kg. These describe the whole output batch INCLUDING subrecipe preparation, not an
extra recursively inherited surcharge. Omitted mutation field preserves old data; explicit null
clears all; provided object replaces all categories. Product lock, readiness and audit stay atomic.

Two optional keys were added later without a migration, because both columns are JSONB: `cost_assumptions.qFactor`
`{percent,source}` and `yieldPercent` on a line of `direct_items`. **Rollback:** a web version from before them ignores `yieldPercent`,
but rejects `qFactor`, so the recipe list and cost estimates of products that use it fail there; selling is not affected. Before going
back to such a version, back up `bms_product_recipes`, then check and clear the key (this deletes the Q-Factor values):

```sql
SELECT tenant_id, product_sku, version FROM bms_product_recipes WHERE cost_assumptions ? 'qFactor';
UPDATE bms_product_recipes SET cost_assumptions = cost_assumptions - 'qFactor' WHERE cost_assumptions ? 'qFactor';
```

`recipeCostEstimates.ts` reads the saved version and its flattened ingredient costs in one tenant-scoped
statement. `statement_timestamp()` is catalog observation time, NOT the assumption's effective date or
an immutable cost snapshot. `recipeCosting.ts` uses fixed-point arithmetic, bounds and unknown-aware
totals. Current catalog changes update only these on-demand estimates; no bill/order/expense or report
rows are written. Apply `10.63` after `10.62` before deploying the recipe API. Rollback retains the
column/evidence; older clients must not overwrite it. DB migration idempotency, grants, RLS and real
transactions were originally deferred. The 2026-10-15 Docker DB follow-up now covers real estimates,
version writes, tenant isolation, migration application/reapplication and rollback; see the
[coverage matrix](../../scripts/README.md#restaurant-phases-1–9-real-db-follow-up-2026-10-15).

**Monthly cost allocations (`10.66`, phase 8).** Adds `bms_cost_allocations` keyed by
`(tenant_id,month,source_key,version)`, with request_hash, snapshot JSONB, created_by and created_at.
Source identity is polymorphic DOCUMENT/POS_EXPENSE/STATEMENT and validated against phase-4 reviewed
evidence by the service; targets are validated against tenant locations. FORCE RLS uses a strict
tenant GUC in USING/WITH CHECK. bms_app gets SELECT/INSERT only; UPDATE/DELETE are explicitly revoked.
Deleting a user nulls the creator FK without deleting the evidence; the audit retains actor identity.
There is no sequence, trigger or historical backfill. Every correction appends a new version, leaving
the prior snapshot intact; current reports derive whether that version is still applicable.

Source month, recognized amount, classification/review/fingerprint, normalized target rule, full sales
driver fingerprint (when applicable), exact allocated decimal amounts and calculation-basis version
are frozen. Canonical key ordering prevents JSONB property order from invalidating fingerprints.
The service reuses getOperatingCostsInTx/scanSalesEvidenceInTx under one serializable beginTenantTx,
rechecks all-branch access/currency, and serializes writes with a tenant/month advisory lock. New
version plus audit commit atomically; exact latest-request replay creates neither. Serialization and
the version PK collision are reported as conflicts; other DB errors propagate. The read is bounded
by existing 1,000 cost rows / 20,000 sales events plus probes, 1,000 latest allocations/locations,
100 targets per rule and SQL timeout. It never alters source expense, inventory, cash or tax rows.
Readiness includes 10.66. Rollback retains all allocation versions/audits. The Docker DB follow-up
tests apply/reapply, RLS/grants, concurrent conflicts, source consistency and audit rollback.
Production-scale query plans and latency remain separate deployment checks.

**Recorded net-profit read (phase 9).** No new schema/migration or write. `netProfit.ts` composes the
shared sales scan and `getCostAllocationReportInTx` on one serializable tenant client, passing the
same monthly sales driver into allocation validation (no second scan/snapshot). Supplemental reads
of `bms_pos_blind_returns` and `bms_stock_movements` detect unvalued/unreconciled gaps, bounded at
1,000 + probe; they never infer valuation from current products or mutation notes. Existing source
grants/RLS and migrations through 10.66 remain prerequisites. Report source failures roll back and
propagate, never become zero profit. Real SQL and serializable source consistency are covered by
the Docker DB follow-up; production-scale query plans remain unverified. Business limits
(catalog rather than purchase-lot costs, unknown return reversals,
unvalued losses, tax-note reconciliation) are separate from DB verification; see inventory.md phase 9.

**Sales evidence foundation (phase 7).** The read adapter itself makes no business writes. Reads
`bms_orders`, `bms_order_items`, `bms_order_extra_lines`, `bms_pos_returns`, `bms_pos_return_items`,
`bms_pos_refund_allocations`, `bms_payments`, `bms_tax_documents`, `bms_locations`,
`bms_user_allowed_locations` and `bms_store_profile` in one serializable beginTenantTx snapshot.
Prerequisites are the existing source migrations, including order extras (8.6), cost snapshots
(9.97), exact line amounts (10.13), return branch/cancellation metadata and tax adjustments (10.60).
Keyset paging orders source-kind/id identities with C collation. Date/branch/channel filtering
precedes bounded line expansion. Branch permissions are read in the same transaction. No current
catalog/BOM reads, source updates, snapshot rewrites or financial backfill in this reader.
See inventory.md phase 7 for event-date semantics and explicit unresolved allocations. Real SQL,
RLS/grants, index/query-plan performance and snapshot consistency still require the deferred restored
DB checks; fake-client tests do not certify them. Existing reports and common sale inserts do not
depend on this optional read path.

**Return financial snapshots (`10.65`, phase-7 completion).** Adds nullable JSONB
`bms_pos_returns.financial_snapshot`; existing tenant RLS and table-level bms_app grants apply.
No new table or permission. A guarded CHECK requires a v1 object with the expected keys; the service
validates decimal strings, line identity, totals and VAT invariants. The table-specific caller-rights
`bms_pos_return_snapshot_immutable` trigger rejects all changes to the column (including legacy NULL
backfill); it reads no other table, references only this table's columns, and emits no events.
It does not fire on normal settlement_status/updated_at updates. The writer supplies the snapshot
at INSERT, under the existing order row lock, same beginTenantTx and decision audit as the return.
Previous return reads are tenant/order scoped, capped at 1,001 to detect overflow; gaps stay explicit.
Snapshot components separate merchandise/extra/shipping gross and signed non-VAT rounding. Tax
fields are sale-bucket cumulative ALLOCATION evidence, not issued tax-document amounts. Source
amounts, returned line ids/classifications and policy version are frozen alongside result/reasons.
Replay never writes, settlement never refreshes, and post-commit credit-note issuance is unchanged.
Apply after existing return/tax/extra-line migrations and BEFORE deploying this writer/reader.
Readiness is updated; rollback retains evidence and rolls the app back first. The Docker DB follow-up
tests first application/reapplication, grants/RLS, immutable guards, partial/full/void returns,
concurrent retries, mixed VAT/extras/signed rounding and real audit rollback on a restored instance
with realtime triggers. Production-scale query plans and wider legacy evidence remain rollout checks.

**Restaurant menu/promotion planning (phase 6).** No new migration/table/column or stored scenarios.
Reuse the 10.63 tenant-scoped recipe estimator for at most 12 distinct versions; each result carries
its own observation timestamp. This is not a transaction-wide snapshot. No sales/refund/branch-ledger
query, stock change, actual promotion rule or financial write. Demand/price inputs are planning
assumptions, never imported history. Actual recipe reads/RLS still need the deferred DB check.

**Restaurant price planning (phase 5).** No new migration/table/column: ephemeral read-only scenarios
reuse the tenant-scoped recipe estimate introduced in 10.63. Scenario inputs/results are not stored
in product prices, recipe definitions, expense reviews, bills or ledgers. Existing recipe cost source
reads are the only DB dependency; no additional branch financial data is loaded. SQL/RLS source reads
remain deferred for this machine; fake-service and browser tests do not prove live DB behavior.

**Operating-cost reviews (`10.64`, phase 4).** New `bms_operating_cost_reviews` stores current human
decisions under `(tenant_id, source_key)`: version, source_fingerprint, decision JSONB, request_hash,
reviewed_by and reviewed_at. DOCUMENT/POS_EXPENSE/STATEMENT UUID keys are polymorphic; source existence
and tenant ownership are checked by the service, not an FK. Force RLS uses the tenant GUC for both
USING/WITH CHECK, with bms_app table grants. Reads and writes use beginTenantTx. Existing expense
document, POS expense and delivery settlement source migrations are prerequisites.
Tenant advisory locks serialize review graphs; source rows are shared-locked, fingerprints/versions
checked, and before/after audit committed atomically. Exact retries do not audit twice. There are no
new triggers, financial mutations or historical backfills. Classification is on-demand configuration,
without realtime events; rollback retains evidence. SQL execution/reapplication, RLS/grants and real
locking remain unverified because DB testing was explicitly deferred; fake/source tests do not prove them.

**Kitchen station master (`9.54`)** — a station used to exist only as free text on
`bms_product_stock_policies.kitchen_station`, so everything that referred to one referred to it by an
exactly-matching name: SLA thresholds (`9.53`) are keyed by name, tickets stored a name, and the
board's filter was built from whichever names happened to have open work. Renaming a station was
impossible, because the name *was* the identity. `bms_kitchen_stations` gives a station its own id,
an active flag, a sort order and an optional branch scope. Three rules it does not bend:

- **A station is a work area inside a branch — never a branch, and never a stock location.** Stock
  still moves by the order's `location_id`; nothing in `9.54` touches a stock or money path.
- **`location_id NULL` means the station serves every branch**; a non-null one belongs to that branch
  alone, and a bill from any other branch resolves to no station (the ticket lands in the board's
  unassigned column rather than being routed to a kitchen that branch does not have).
- **Tickets store both `station_id` and a `station` name snapshot.** Renaming a station today must
  not rewrite what the kitchen saw yesterday, so `bms_kitchen_tickets.station` and
  `bms_restaurant_kitchen_tickets.station` keep the name recorded at queue time while `station_id`
  is the live reference. Both foreign keys are `ON DELETE SET NULL`, so a station deleted directly in
  the database cannot take menu items or history with it.

Station names are unique per tenant across every branch and both active states, because the SLA table
is still keyed by name; two stations called "บาร์" would give one ticket two different thresholds.
Codes are unique per scope through two partial indexes — a plain `UNIQUE (tenant_id, location_id,
code)` would not constrain the store-wide rows at all, since NULL never conflicts with NULL. The
`9.54` backfill promotes every station name still present in stock policies, SLA rows and both ticket
tables into a store-wide master row, and never drops the legacy text columns: readers that predate
`9.54` keep working through a deploy. `printer_profile_id` remains a placeholder with no table
behind it, no reader and no writer. The Desktop pilot added later keeps station-to-OS-printer routes
in that workstation's local configuration; it does not turn this column into authority and does not
create cloud/browser/mobile printer routing.

`9.45` adds non-negative `bms_product_modifiers.price_delta`. It is a surcharge per sold menu unit,
resolved from active tenant catalog rows during order creation and copied into the order item's
sale-time `pricing_snapshot`; POS payloads never provide a modifier price. The same migration seeds
the restaurant floor, kitchen-transition and whole-check-cancel permissions for operational roles.
Modifier consumption is intentionally recipe-relative; order creation rejects modifier codes on
DIRECT/PACK products so pricing and stock snapshots cannot diverge.

**`bms_ai_quality_reviews` (`7.31__bms_ai_quality_review.sql`)** — a tenant-scoped review queue that
references the existing Inbox conversation and AI message. It stores only automatic outcome/reason
codes, sampling source, severity, workflow status, and a human verdict/category/note; it does not
duplicate customer or AI message text. Every failure/handoff/unresolved turn is queued, plus a
stable approximately 5% sample of normal turns. Source-message deletion cascades to the review row.
Each message has at most one review. Tenant/date and severity-queue indexes serve dashboard reads;
foreign-key and partial Inbox indexes keep cascade deletion, metrics, and customer-preview lookups
bounded as volume grows. RLS and `bms_app` grants follow the standard tenant-owned table pattern. See
[AI quality control](../ai/quality.md) for metric definitions and privacy behavior.

## Revision checklist

Use revision tables only for records where a before/after snapshot materially improves auditability,
rollback confidence, or dispute handling. For everything else, prefer append-only history tables or
`bms_audit_log`.

### Should have revision history

These entities are likely to benefit from `_revisions` tables or an equivalent snapshot history:

- `bms_orders`
- `bms_order_items`
- `bms_payments`
- `bms_shipments`
- `bms_products`
- `bms_inventory`
- `bms_customers`
- `bms_customer_addresses`
- `bms_customer_identities`
- `bms_suppliers`
- `bms_purchase_orders`
- `bms_purchase_order_items`
- `bms_store_profile`
- `bms_tenant_channels`
- `bms_tenant_ai_config`

### Should not have revision history

These tables are better served by immutable rows, append-only logs, or reference-style updates:

- `bms_plans`
- `bms_role_permissions`
- `bms_tenants`
- `bms_product_categories`
- `bms_ai_usage_monthly`
- `bms_channel_health_log`
- `bms_customer_ai_summary`
- `bms_audit_log`

### Case-by-case

Decide per workflow rather than forcing a blanket rule:

- `bms_conversations` — use revision only if state fields such as assignment/status/tags need
  exact before/after snapshots; otherwise audit/event history is usually enough.
- `bms_messages` — usually append-only; do not add revision unless message edit history becomes a
  product requirement.
- `bms_conversation_notes` — revision is optional if staff edits to notes must be recoverable.
- `bms_stock_movements` — usually the movement rows themselves are the history; revision is only
  needed if you add mutable metadata that must be snapshotted.

### Rule of thumb

- If the row changes money, stock, customer master data, shipping/order state, or AI-visible store
  settings, revision is usually worth it.
- If the row is reference data, usage data, an append-only log, or a derived summary, revision is
  usually wasteful.
- If reviewers only need "who did what and when", `bms_audit_log` is the right tool.

### Suggested rollout priority

If revision history is added gradually, this is the order I would use:

| Priority | Tables | Why first |
| --- | --- | --- |
| 1 | `bms_orders`, `bms_payments`, `bms_shipments` | Highest dispute risk; customers and staff need exact historical state |
| 2 | `bms_products`, `bms_inventory`, `bms_stock_movements` | Stock and pricing mistakes are expensive and hard to reconstruct |
| 3 | `bms_customers`, `bms_customer_addresses`, `bms_customer_identities` | CRM merges and edits need a recoverable before/after trail |
| 4 | `bms_purchase_orders`, `bms_purchase_order_items`, `bms_suppliers` | Procurement history matters, but usually after sales-critical flows |
| 5 | `bms_store_profile`, `bms_tenant_channels`, `bms_tenant_ai_config` | Config changes affect behavior, but can often be audited before revisionized |

### Quick review checklist

Before adding a revision table, ask:

- Can a human dispute this record later?
- Would a rollback need the exact previous row state?
- Is the table frequently edited instead of appended to?
- Would an audit log alone be enough?
- Does the record affect money, stock, or customer trust?

If the answer is "yes" to the first, second, or fifth question, revision is usually justified.

### Migration plan

The repo carries a generic revision pattern (`create_revision_trigger()` /
`trg_generic_revision()`). Migration `7.0__bms_revision_helpers.sql` standardizes it for BMS by
creating tenant-scoped `<table>_revisions` tables, enabling RLS, granting `bms_app`, and recording
`app.editor_id` / `app.revision_id` from the current transaction. `beginTenantTx()` accepts
`{ editorId }` for attributable tenant writes. That means rollout can be incremental instead of a
database rewrite.

Recommended plan:

1. Confirm the target tables for revision and freeze the initial scope.
2. Add one numbered migration that creates or reuses the generic revision helpers if the current
   database does not already have them.
3. Add revision tables for the first rollout batch only:
   - `bms_orders`
   - `bms_payments`
   - `bms_shipments`
   - `bms_products`
   - `bms_inventory`
4. Backfill only if the business truly needs historical snapshots from before the migration date.
   For most tables, starting from the migration timestamp is enough.
5. Add second-batch revision tables in a later migration:
   - `bms_customers`
   - `bms_customer_addresses`
   - `bms_customer_identities`
   - `bms_purchase_orders`
   - `bms_purchase_order_items`
   - `bms_suppliers`
6. Add config-facing revision tables only after the operational tables are stable:
   - `bms_store_profile`
   - `bms_tenant_channels`
   - `bms_tenant_ai_config`
7. Leave append-only logs and reference tables as-is; do not force them into revision just to be
   consistent.
8. Verify:
   - the revision trigger fires only on update,
   - the revision row stores the correct editor/revision id,
   - RLS and grants still apply to the new tables,
   - reads and writes to the parent tables remain backward compatible.

Implemented migration shape:

- `7.0__bms_revision_helpers.sql` creates/replaces the helper functions.
- `7.1`–`7.3` are broad batch wrappers for core/purchase/config revision tables.
- `7.4`–`7.14` are narrower per-domain wrappers for teams that prefer applying one area at a time.
- Minimal snapshot columns: `id`, `tenant_id`, `editor_id`, `revision_id`, `snapshot`, `created_at`.
- Revision rows store the row state before `UPDATE`; they do not backfill changes made before the
  trigger existed.
- The admin UI at `/admin/revisions` supports list/detail/compare for products, orders, payments,
  and shipments through GraphQL.
- No business logic in the migration beyond table/trigger setup.
- One follow-up validation step per batch using the existing integration or SQL smoke checks.

If a future table needs revision, prefer another small wrapper that calls `create_revision_trigger()`
instead of duplicating trigger DDL.

## Adding a table for a new module

Copy the RLS policy from `4.2` and the `bms_app` grant from `4.3` for any new `bms_*` table — see
the "adding a new module" checklist referenced from [CLAUDE.local.md](../../CLAUDE.local.md).

## Fake evaluation ground truth (`9.16`)

`bms_fake_eval_runs` stores an immutable, tenant-scoped snapshot and SHA-256 fingerprint of a fake
store dataset. `bms_fake_eval_cases` stores the corresponding questions, typed expected values,
tolerances, and bounded evidence references; `bms_fake_eval_results` preserves submitted structured
answers and deterministic scores. All three tables use tenant RLS, `bms_app` grants, and cascade with
the tenant/run. The migration grants `bms_app` only the additional non-PII `users` flags needed for
staff/POS/pharmacist counts; it does not widen access to password, PIN hash, email, or phone. These
tables are QA answer-key storage only: no customer or staff AI tool exposes them.

Full-shop fake seeding writes the run only after all business fixtures succeed. A later data change
does not rewrite history; per-domain row signatures make even a non-aggregate product/message edit
change the fingerprint. The service reports that run as stale and refuses to score against it. Fake
cleanup deletes the run, which cascades its cases and score history.

## Branch visibility and policy scope (`9.37`)

`bms_coupon_locations` stores the optional branch allow-list for a discount code. The primary key is
`(tenant_id, coupon_id, location_id)` and all foreign keys include tenant-owned parents, so a coupon
cannot be scoped to a branch in another shop. No rows means "usable at every active branch"; rows
present means "usable only at these branches". The table has tenant RLS and `bms_app` grants.

`bms_user_allowed_locations` is the Phase 4 foundation for branch-restricted staff access. It is
tenant-scoped by `(tenant_id, user_id, location_id)`, has tenant RLS and `bms_app` grants, and is
deliberately optional for backward compatibility: no rows for a user preserves existing tenant-wide
RBAC until each page/mutation is wired to enforce the allow-list.

## Restaurant POS (`9.44`–`9.49`, `9.63`–`9.64`, `9.87`)

`bms_restaurant_areas` and `bms_restaurant_tables` are branch-owned floor configuration.
Migration `9.59` adds each table's `shape` (`round`/`rect`) and non-negative pixel coordinates
`position_x + position_y`. Areas remain ordered tabs rather than drawable regions. Existing tables
are backfilled into a four-column grid per area so an upgraded floor never opens as one overlapping
stack. Admin edits soft-delete areas/tables to retain closed-check history; every write is tenant- and
branch-validated and audited in the same transaction.
Composite foreign keys added in `9.47` require an area's table and a table's check to carry the same
`tenant_id + location_id`; tenant isolation alone is not enough because one tenant can own several
branches.
Migration `9.49` extends the same database-level chain through
`location -> POS device -> shift -> restaurant check`, including the device id carried by the shift;
a UUID from another branch or tenant can no longer satisfy a restaurant check FK even if supplied by
SQL outside the service.
`bms_restaurant_checks` is the open restaurant service state. Migration `9.87` adds
`service_mode`: `DINE_IN` rows keep a non-null `table_id`, while `TAKEAWAY` rows deliberately keep
`table_id` null and are branch queue checks rather than fake tables. `bms_orders.restaurant_service_mode`
snapshots that value for POS receipts/history; `bms_orders.fulfillment_type` remains only the online
`DELIVERY`/`PICKUP` contract.

Migration `9.63` widens the partial unique
index to `(tenant_id, table_id, split_group_no)` so a table can carry several open bills at once —
the primary bill is simply the lowest `split_group_no` still open, which needs no flag to maintain
and hands the role to the next bill when the primary is paid. The same migration adds the terminal
status `MERGED` (with `merged_into_check_id`, and `split_from_check_id` for the other direction):
a merged bill is not a void, so counting it as `CANCELLED` would inflate every void metric by the
number of times a shop combined bills. `MERGED` is terminal, so it carries `closed_at` and the `9.62`
QR-expiry trigger fires on it. `version` changes with cart edits and `reserved_version` records the
version represented by `current_order_id`; checkout requires equality so unsent food cannot bypass
stock reservation or the kitchen. Replacing that order for a later kitchen round is atomic: the old
PENDING order is cancelled and the new whole-check order is created through `createOrderInTx()` in
the same tenant transaction. An insufficient new basket therefore rolls back to the prior order and
reservation instead of leaving already-cooking lines unexplained. Check cancellation likewise closes
the order, reservation, tickets, check and audit in one transaction.

Migration `9.48` adds `settlement_attempt_id + settlement_started_at`, making `CLOSING` a
cross-instance lease: an active cashier cannot be overwritten by another register, while a crashed
attempt becomes recoverable after the bounded lease. The check changes to `PAID` inside the same POS
transaction as payment, stock, FEFO and tax; `9.48` also repairs legacy OPEN/CLOSING checks whose
linked order had already reached `COMPLETED` in the old two-transaction flow.

`bms_product_price_tiers` gains `location_id` in `9.65` with the same meaning it has on
`bms_product_promotions` (`9.61`): NULL is the store-wide ladder, a branch id is that branch only,
and a branch ladder replaces the store ladder for that SKU instead of merging rungs into it. The
rule unique index had to take the branch into the key (with `COALESCE` for the NULL scope, since
NULL never collides with NULL) or a branch could not set a rung at a quantity the store already uses
— the most common case there is.

`bms_restaurant_waitlist` (`9.64`, extended by `10.43`) holds parties that do not have a table yet — walk-in queue
tickets and advance reservations in one table, because seating them is the same action and a second
seating path would be free to drift. `kind` selects which of `queue_no` / `reserved_for` must be
present, and a `SEATED` row is required to name both the table and the check it opened, so the wait a
shop actually delivered stays measurable. `service_date` is stamped server-side from the shop
timezone and is part of the queue-number unique index, so a shop open past midnight keeps counting
instead of restarting at 1.

Migration `10.43` adds `source` and a tenant-bound `customer_id`. Customer chat may insert only a
`CUSTOMER_AI` / `RESERVATION` / `REQUESTED` row with no staff creator; existing and manually entered
rows remain `STAFF` with a required creator. A partial unique index deduplicates unresolved retries
for the same customer, branch and appointment. The staff accept action is the only transition from
`REQUESTED` to `WAITING`; the existing seating transaction remains the only path to `SEATED`.
An exact retry returns stored values; different party sizes or notes for the same appointment are
rejected for staff correction. CRM merge transfers the request history to the surviving customer,
but refuses conflicting live appointments until staff resolves them. Customer deletion clears only
the ownership link and preserves the operational entry; an orphan is not readable through chat.
The same migration adds positive allergen declarations, a reviewed flag, dietary menu labels and a
bounded safety note to `bms_products`. Empty arrays remain unknown unless the reviewed flag is true,
and no database value asserts freedom from kitchen cross-contact.

Product upserts must type the array defaults in the `INSERT` expression, e.g.
`COALESCE($15::text[], '{}')`. Without the cast, PostgreSQL resolves the expression as `text`
and rejects it before either insertion or conflict-update can run. The insert casts were added
in `5fdd2706`; explicit casts in the conflict clause are defensive and do not substitute for them.
`scripts/product-food-array-db-contract.test.mts` executes the service SQL on a temporary table
and reproduces error `42804` by removing each insert cast. A deployment still reporting this
error needs its running application version checked against that change; no column migration
is needed to repair this expression-type mismatch.

`bms_restaurant_check_items` keeps menu, pack, modifier and kitchen-note snapshots by service round.
`bms_restaurant_kitchen_tickets` drives pre-payment KDS states independently from the completed-order
tickets introduced in `9.40`; because those tickets exist before any sale, the kitchen board's
`orderId` is nullable and dine-in rows identify themselves by table and round instead. The settling `bms_orders` row references `restaurant_check_id`, both to
preserve traceability and to suppress duplicate kitchen-ticket creation during POS fulfilment. All
five new tables have tenant RLS and `bms_app` grants; editable floor/check records use revision
triggers, while the high-volume ticket state is represented by its audit events.

Migration `9.60` adds static table QR ordering without creating a second check or kitchen path.
`bms_restaurant_table_qr_tokens` stores one active, opaque, rotatable public locator per table plus
its lookup digest so SQL error parameters never contain the printable token;
`bms_restaurant_qr_sessions` stores only a SHA-256 hash of the browser token and binds it to the
table's current OPEN check. `bms_restaurant_qr_submissions` and its item rows are structured,
idempotent customer proposals with `PENDING -> ACCEPTED | REJECTED | EXPIRED` state. Composite
foreign keys enforce one tenant/location/table/check/session chain. Leaving OPEN revokes sessions
and expires unreviewed proposals in the check transaction; moving an OPEN check revokes its old-table
sessions while pending proposals follow the check in the staff inbox. Acceptance is a PIN-authenticated
`pos.sell` action that adds the proposal and runs the existing whole-check reservation/KDS send before
committing the accepted state; a failure rolls all of it back.

Migration `9.69` adds `bms_restaurant_service_calls` for non-food requests raised from that same QR
session. Each row carries the composite tenant/location/table/check/session chain, an allowlisted
request code and optional bounded note, plus `PENDING -> ACKNOWLEDGED -> COMPLETED` (or `EXPIRED` on
terminal check closure). A partial unique index allows only one `PENDING` row per check, making the
anti-repeat rule safe across phones and app instances. These rows are deliberately separate from QR
submission items: they never carry product data, prices, stock reservations or kitchen tickets.
Staff transitions and their audit rows commit in one tenant transaction.

Migration `10.154` adds separate food/beverage retail counter Kiosk tables:
`bms_retail_kiosks` (one active hashed URL per branch),
`bms_retail_kiosk_products` (explicit tenant/branch/SKU opt-in),
`bms_retail_kiosk_submissions` (unique kiosk idempotency key, bounded JSON
lines, quote fingerprints, PENDING/ACCEPTED/REJECTED/EXPIRED/SOLD, exact POS
`order_id` FK), and `bms_retail_kiosk_devices` (one active branch maintenance
identity with hashed credential and PIN). Each has tenant/location FKs, RLS,
`bms_app` grants and revisions; the device revision trigger removes credential
and PIN hashes. Locator RLS reads require their own transaction-local token or
device hash GUC. `beginTenantTx()` protects writes and audit. `SOLD` is written
inside normal POS settlement with exact order-line verification; submissions
never create orders themselves. This migration and its DB behavior remain
unverified on a restored throwaway database and are **not** a rollout signal.

Migration `10.144` adds `bms_restaurant_kiosks` and `bms_restaurant_kiosk_submissions` for
branch-bound customer self-order screens. A kiosk row stores only the SHA-256 token digest and may
be rotated or disabled by a PIN-authenticated floor manager. Its token selects the tenant and branch
for public menu reads and bounded `PENDING` proposals; it never authorizes a POS mutation. The
proposal freezes structured item codes and `DINE_IN`/`TAKEAWAY` intent, with a per-kiosk idempotency
key and status `PENDING -> ACCEPTED | REJECTED | EXPIRED`. An unreviewed request reads as expired
after 30 minutes and cannot be accepted or rejected after that point. Composite foreign keys bind
the kiosk and accepted check to the same branch. `DINE_IN` acceptance requires staff to
select an existing OPEN table check; `TAKEAWAY` acceptance opens a tableless check. Both paths add
items, reserve stock and send the existing kitchen round in the staff transaction, then link the
accepted check and write audit. Rotation/disable expires pending proposals in the same tenant
transaction. The tables have tenant RLS, `bms_app` grants and revision triggers.
Each submitted item also carries a server-derived catalog price evidence object in the same
`items` JSONB; browsers do not supply that object. Staff preview recomputes prices and a SHA-256
fingerprint that includes selected option names/prices and active modifier group selection rules.
Acceptance resolves the quote on its order transaction's connection, checks frozen receipt unit
prices and re-reads the quote before commit. A changed fingerprint is rejected. It also rechecks the selected
dine-in check's version, table and opening time under the transaction lock. The recorded quote is
not the settlement ledger; promotions, VAT and discounts remain in the ordinary POS order/payment.
Android assisted review calls a stateless, versioned catalog quote endpoint. Its
SHA-256 fingerprint binds the priced lines, branch and service mode. Submission
recomputes it before creating a proposal and rejects a mismatch. This adds no
checkout, reservation, payment-attempt or print-job table; the review quote is
not persisted and does not reserve inventory.
The existing `10.144` migration is not rewritten for these application-only fields. Migration
`10.145` replaces its permissive RLS fallback: submissions require the tenant GUC, while an
active kiosk locator may be read only when its token hash matches the transaction-local
`bms.kiosk_token_hash` GUC. All proposal reads use a scoped tenant transaction. This policy and
the public locator must be proven under `bms_app` on a disposable restored database before rollout.
The admin restaurant-floor kiosk summary uses the same tenant-scoped read to count unexpired
`PENDING` proposals and active URLs for a branch selected from the manager's allowed locations.
It returns no token or token hash. Mobile device GraphQL lists proposals from the paired device's
tenant/branch and requires cashier PIN, `pos.sell`, branch scope and an OPEN device shift for
preview/accept/reject; all three call the same kiosk services as Web POS. No new table or payment
ledger is introduced for these surfaces.

Migration `10.146` adds `bms_restaurant_kiosk_devices` as a separate native
Desktop Kiosk identity. Each row stores
only a SHA-256 digest of a dedicated device credential and a bcrypt
maintenance-PIN hash, PIN revision UUID, lock counter/time, revocation state and attribution.
The public kiosk token is not a device credential. Tenant/location composite FK,
`bms_app` grants and forced RLS apply. Without a tenant GUC, a transaction may
locate only the active row matching `bms.kiosk_device_hash`; writes require the
tenant GUC. Five wrong PIN attempts lock the row for 15 minutes under `FOR UPDATE`
so concurrent attempts share one count. Device/PIN changes and lock/unlock write
audit in the same transaction. The custom revision trigger removes both hashes
from OLD snapshots, and revision RLS fails closed without a tenant GUC. The
credential cannot perform a POS mutation or change the public kiosk URL.
Local disposable restored-DB checks are recorded in the
[Kiosk recheck](kiosk-recheck-2026-12-07.md); target DB and installer sign-off remain pilot gates.
Migration `10.150` drops only the partial unique index that limited active
devices to one per `(tenant_id, location_id)`. A branch may have multiple active
screens with distinct IDs, labels, credentials and PIN state. The credential
hash remains unique; tenant/location FK, forced RLS, grants and redacted
revisions remain intact. The manager list is server paginated, sorts active
devices first and counts active/total rows per branch. Existing device rows and
the branch public URL are unchanged by this migration.

Migration `10.147` adds a platform-owned `bms_kiosk_desktop_releases` catalog
for immutable BMS Kiosk Windows x64 version/channel/file identities. Drafts
record the private file id, size, SHA-256 and actual Authenticode verification
result. Publish requires a valid signature and records publisher/time; hidden
is terminal. The separate tenant-owned
`bms_kiosk_desktop_release_branches` grants a published release to an active
branch through a tenant/location composite FK. It has forced, fail-closed RLS,
`bms_app` grants and revisions. Upload, publish, grant and hide decisions write
audit in the same DB transaction as the decision. Download checks the grant,
release state and stored-byte checksum, then streams the private file. No
release is seeded by the migration. Local release DB checks are recorded in the
[Kiosk recheck](kiosk-recheck-2026-12-07.md); target DB and signed-file verification
still require pilot sign-off.

Migration `10.148` adds `accepted_order_id` to the existing kiosk submission.
The acceptance transaction stores the exact newly reserved order ID with the
check link and audit before commit. A later kitchen round may replace the
check's `current_order_id`; the acceptance ID remains immutable and does not
claim to be the paid order. A tenant/location composite FK binds it to an
order in the same branch, and a trigger requires it for new accept transitions
while leaving older accepted rows NULL rather than guessing their history.
The existing fail-closed RLS, `bms_app` grants and revision trigger cover the
new column. A branch-scoped index on `split_from_check_id` supports the bounded
manager trace's conservative split detection. The local disposable restored-DB Kiosk suite
reapplied `10.148`; target-schema and operator sign-off remain pilot gates.

Migration `10.149` adds append-only `bms_restaurant_kiosk_submission_items` to
bind each newly accepted kiosk proposal line number to the exact restaurant
check-item ID. The acceptance transaction inserts these links after the order,
stock reservation, kitchen tickets and frozen-price checks, before its audit and
commit. Tenant/location and tenant/item composite FKs plus an insert guard require
the line to belong to the accepted check in that branch; unique keys prevent a
line or check item being linked twice. The table has forced fail-closed tenant RLS,
`bms_app` SELECT/INSERT only, and a scoped revision table. Later kitchen rounds
may replace `current_order_id`, and split/merge may change an item's `check_id`;
the immutable item ID resolves the current check/order/payment/return on read.
No backfill guesses identities for legacy accepted requests. The local disposable
restored-DB Kiosk suite reapplied `10.149`; target-schema and end-to-end trace
sign-off remain pilot gates. Deploy this migration before the matching service and trace UI.

Migration `10.153` adds nullable POS-confirmed display amount, check/order/version,
timestamp and confirmer columns to `bms_restaurant_kiosk_submissions`. The public
read must revalidate all of them against the current check and order. These fields
are not a payment intent or money evidence; they expire after five minutes and
are invalidated by split/merge, a later kitchen round, settlement, cancellation or
an amount/version change. No new RLS surface is created; writes retain the table's
tenant policy, POS cashier permission and same-transaction audit.

Migration `10.155` adds nullable `device_id` to restaurant kiosk submissions with
a composite `(tenant_id, location_id, device_id)` FK to the separately paired
physical kiosk. A partial index supports tenant/branch/device trace reads. The
existing forced tenant RLS and `bms_app` grants on the submission table apply;
there is no new payment or receipt table. Only a native submission carrying an
active same-branch device credential can set this field. Public URL and legacy
submissions stay NULL. Deploy the migration before the matching native/API
changes. Local fixture evidence is recorded in the
[Kiosk recheck](kiosk-recheck-2026-12-07.md); target-schema FK/RLS sign-off remains open.

Migration `10.156` adds nullable `request_fingerprint` to
`bms_restaurant_kiosk_submissions`, constrained to a lowercase 64-character
SHA-256 hex string. New assisted submissions bind their idempotency key to the
normalized proposal and submitted catalog quote; legacy rows stay NULL for
frozen-item replay comparison. It also adds
`bms_locations.restaurant_kiosk_qr_enabled BOOLEAN NOT NULL DEFAULT FALSE`.
These are existing tenant-owned tables with their existing RLS and grants; no
payment attempt, stock reservation or print job table exists yet. There is no
management writer for this flag and no runtime QR flow. The DB contract applies
the migration twice and checks the default and constraint. It ran in the local
disposable restored-DB fixture recorded in the
[2026-12-07 Kiosk recheck](kiosk-recheck-2026-12-07.md); this does not prove a target database
has the migration or grant production use.
The Android/API assisted submit contract now carries quote version `1` as well
as the quote fingerprint; its request digest uses a new format for that explicit
version. Old saved bodies without a version preserve their earlier digest for
replay. No schema change is needed beyond `10.156`. Guest status reads expire
after 24 hours; the manager's branch-scoped trace remains available. Trace
reads check the order void marker and count confirmed payments before labelling
linked lines PAID; this is a read rule, not a new financial record.

Migration `10.151` adds `bms_restaurant_kiosk_attract_media` for up to three
branch-scoped still images shown only while an empty customer kiosk is idle.
Rows reference a tenant-owned private `files` record, carry draft/published
state and optional start/end times, and have forced tenant RLS with `bms_app`
grants. A narrow tenant-GUC-checked definer function validates normalized
private WebP bytes by file metadata before linking or publishing; the dedicated
public media route rechecks kiosk URL binding, branch, publication, schedule,
stored length and SHA-256 on every read. The generic file route blocks this
file kind. Manager actions require `restaurant.floor.manage`, allowed branch
scope and same-transaction audit. No order, price or POS state is stored here.
Apply/reapply, RLS/grants/FKs and branch isolation still require a disposable
restored-DB test before enabling the feature outside fixtures.

`9.45` does not add a second payment or kitchen ledger. Split tender continues to write the normal
POS payment allocations, and KDS polling reads the existing branch-scoped ticket rows. Its only
schema addition is modifier catalog pricing plus the restaurant-specific RBAC seeds.

## Board game cafe and native inventory replay (`9.79`–`9.83`, `9.88`)

Board-game cafe service state is separate from normal POS carts. Areas and tables describe the
branch floor; sessions and participants preserve timed attendance plus rate snapshots; titles and
physical copies form a lending library; session-game rows record each checkout and return. Closing
a session freezes its time charges, while payment still settles through the existing POS order and
payment transaction. Public discovery reads only an explicitly published branch profile and
aggregate availability, never active-session or customer rows.

`bms_inventory_operation_idempotency` stores the canonical request hash and exact success result for
mobile transfer/count commands. Its key is `(tenant_id, action, idempotency_key)`, it is protected by
forced tenant RLS, and the service records it in the same transaction as the inventory mutation.
This table is required before releasing the Q6B native POS client: retries after an unknown network
result must replay the original response rather than move or adjust stock twice.

## Product catalog foundation (`9.51`)

`bms_product_variants` stores product options independently of branch stock. Its composite primary
key is `(tenant_id, product_sku, code)` and its product FK is tenant-composite. Migration backfill
unions inventory, pack, recipe and modifier sizes; insert triggers on those four legacy sources keep
older writers compatible without creating stock.

`bms_product_sales_surfaces` stores explicit product visibility for retail POS, restaurant POS,
public storefront, customer AI and online order creation. `bms_products.active` remains lifecycle
state; reads and order creation require both active and the appropriate enabled surface.

`bms_product_modifier_groups` owns per-product/variant selection rules. Existing modifier rows are
backfilled into an `OPTIONS` group and receive `group_id`, `default_selected` and `sort_order`.
All three new tables carry tenant RLS, `bms_app` grants and revision triggers. The modifier group FK
includes `tenant_id`, preventing a modifier from linking to another shop's group.
# Restaurant online order acceptance (9.56)

`bms_orders.fulfillment_type` (`DELIVERY`/`PICKUP`) and `promised_at` are first-class fields so the
incoming queue and kitchen can sort without parsing notes. `bms_store_profile` stores validated
weekly `restaurant_order_hours` plus the audited whole-shop pause state. An online restaurant order
reserves stock when created, but payment does not start cooking: a human at the order's branch moves
it from `PAID` to `PACKING` and creates kitchen tickets in the same tenant transaction.

## Restaurant line cancellation (9.57)

Restaurant line cancellation reuses `bms_pos_returns`, its item rows, refund allocations, pricing
snapshots, loyalty reversal, and audit transaction. `pos_device_id = NULL` identifies the online
path. Each return item records an immutable merchant/customer cause; a branch sold-out flag forces
the merchant cause. Repricing differences absorbed by the shop use the distinct
`MERCHANT_ABSORBED` order-discount source and accumulate on conflict. The store-level approval limit
defaults to ฿2,000. `order.line.cancel` is seeded to Manager and Cashier without widening
`order.return`.

## Realtime outbox and domain triggers (`9.70`–`9.71`)

`bms_realtime_outbox` is the tenant-owned durable handoff between committed business changes and
Redis. Business services call `enqueueRealtimeEventInTx()` with the same `beginTenantTx()` client
that changes the aggregate. The row stores the central event identifiers/routing fields plus an
allowlisted JSON payload capped at 16 KiB. Forced RLS fails closed when `bms.tenant_id` is missing,
and `bms_app` receives only tenant-scoped SELECT/INSERT access.

The dispatcher functions run as the non-login `bms_realtime_dispatcher` role, which has only
SELECT/UPDATE/DELETE on this table and owns fixed-`search_path`, `SECURITY DEFINER` functions. The
ordinary app role can call claim/ack/nack/cleanup but cannot supply SQL or bypass their bounded
parameters. Claim uses a committed lease plus `FOR UPDATE SKIP LOCKED`; Redis I/O happens after that
claim transaction. A crash after publish and before ack may publish the same stable `event_id` again,
so delivery remains at least once.

Failed publishes return to `PENDING` with bounded exponential backoff and jitter, then become
`FAILED` for operator visibility after the configured attempt limit. Published and failed retention
are separate. `POST /api/bms/realtime/dispatch` is a cron-secret-gated recovery/manual entrypoint and
records `realtime-outbox-dispatch` in job runs. Next instrumentation starts the same dispatcher as a
continuous bounded pump on every web instance; `SKIP LOCKED` and claim tokens keep this safe when web
scales horizontally. `REALTIME_OUTBOX_DISPATCH_ENABLED=0` stops delivery without rolling back code.

Migration `9.71` installs trigger-only, fixed-`search_path` enqueue functions for orders, payments,
refunds, inventory, transfers/counts, product/menu availability, Inbox, shipping, pharmacy,
restaurant checks/rounds/KDS/QR/service calls/floor/waitlist, POS device/shift, notifications and
dashboard invalidation. The triggers perform no network I/O. Purchase receipt uses
`enqueueRealtimeEventInTx()` directly because its authoritative branch is resolved inside the
service and is not stored on the PO row. The migration also exposes aggregate outbox counts, retry
count and oldest unpublished lag through a narrow read function used by System Health. See
[ADR 001](decisions/001-transactional-realtime-invalidation.md)
and the [realtime production audit](realtime-production-audit.md).

## Board-game catalogue images (`10.42`)

`bms_board_game_titles.image_file_id` is a nullable FK to `files(id)` with `ON DELETE SET NULL`.
The server uploads normalized public artwork owned by the title's tenant. All physical copies
share that title image. Copy codes, loans, inventory, rates and settlement schemas are unchanged.
Reads tolerate pre-migration databases; image mutations fail visibly until `10.42` is applied.

## Emergency Offline evidence and board-game receipt snapshots (`10.5`–`10.7`)

- `10.5` adds `bms_orders.pos_offline_tendered_at` (when the phone took the cash) and
  `pos_offline_synced_at` (when the server committed the sale); a CHECK forbids a synced time
  without a tendered time. These columns are evidence only — the sale still settles through
  `recordPosSale()` with its original idempotency key, and there is no second payment or tax path.
- `10.6` freezes `rate_code_snapshot` / `rate_name_snapshot` on board-game participants; a billable
  row must carry a label, so renaming a rate never rewrites an old receipt.
- `10.7` adds participant `time_mode` (`ACTUAL`/`SESSION_END`/`DURATION`) and `planned_end_at`
  (charged at least through that time; old fixed-duration rows are backfilled) and lets a billing
  group become `MERGED` with `merged_into_group_id` (FK + shape CHECK) so open bills merge/detach.

## Tax evidence and report types (`10.8`–`10.10`, `10.23`–`10.25`)

- `10.8`: `bms_tax_documents.issue_date` defaults to the Bangkok date; existing rows were backfilled
  from `issued_at` with a revoked backup table `bms_tax_documents_issue_date_backup_10_8`; `doc_no`
  is untouched.
- `10.9` / `10.11` / `10.23`: the `bms_generated_reports.report_type` CHECK adds `VAT_SALES`,
  `STOCK_LEDGER` and `VAT_PURCHASE`. **Note:** `10.23` re-creates the list without the `EXPENSES`,
  `WHT` and `ACCOUNTING_PACK` values that `10.11` added. Nothing writes those types today
  (`REPORT_TYPES` does not include them); a future persisted export of those kinds needs the CHECK
  widened again first.
- `10.10`: `bms_stock_movements.direction` (`IN`/`OUT`) for `COUNT_ADJUST` movements, backfilled
  from the note; the requiring constraint is `NOT VALID`.
- `10.24`: `seller_name/tax_id/branch_code/address/phone` on `bms_tax_documents`, written at issue;
  older rows were backfilled from the current store profile (no rollback provided).
- `10.25`: e-Tax submission status `CANCELLED`; unsent rows of cancelled documents were repaired,
  `SENT`/`ACCEPTED` rows are left as they are.

## Delivery platforms (`10.12`, `10.14`, `10.21`)

`10.12` creates sixteen tenant tables with RLS — `bms_delivery_integrations`,
`_location_mappings`, `_menu_mappings`, `_orders`, `_order_lines`, `_order_modifiers`, `_events`
(durable webhook inbox), `_commands` (post-commit outbox), `_intake_controls`, `_order_events`,
`_handoffs`, `_settlements`, `_settlement_lines`, `_adjustments`, `_disputes`, `_dispute_evidence` —
plus the `PLATFORM_SETTLEMENT` payment/refund method, a delivery return cause, the NOLOGIN
BYPASSRLS `bms_delivery_worker` role with narrow claim grants, and the definer function
`bms_resolve_delivery_webhook_integration(uuid)`. It seeds nine `delivery.*`/`restaurant.*`
permissions (Manager all; Sales and Cashier `restaurant.delivery.review` and `.handoff`). `10.14`
adds `bms_delivery_integrations.config_version`, `bms_delivery_orders.transport_type` and
`provider_call_attempts` on events and commands. `10.21` adds platform-global
`bms_delivery_provider_settings` (one row per provider + `SANDBOX`/`LIVE`, AES-GCM `*_encrypted`
credentials) and append-only `bms_delivery_provider_setting_events`; tenants never read them.

## Social Login settings (`10.22`)

Aborts if `users` already has a duplicate `(provider, provider_id)`, then adds the partial unique
index `users_social_provider_identity_uidx` on `(lower(provider), provider_id)` for Google/Facebook.
`bms_social_auth_settings` (PK `provider`; `public_login_enabled`, `admin_login_enabled`,
`shop_signup_enabled`, all default `FALSE`) and `bms_social_auth_setting_events` (previous/next
booleans) are platform-global. Client ids and secrets are environment variables, never columns.

## Sample data ledger (`10.26`, `10.30`)

`bms_sample_runs` (one live run per tenant, mode `STARTER_CATALOG` or `FULL_DEMO`) and
`bms_sample_records` (the exact root records a run created, plus a baseline) are tenant tables with
forced RLS. These rows — never a `FAKE-`/`SAMPLE-` prefix — decide what removal may delete. `10.30`
widens the `bms_onboarding_seed_runs` archetype CHECK to every archetype (restaurant seeding failed
before it).

## Retail Local installation and releases (`10.15`, `10.17`–`10.20`, `10.27`–`10.29`, `10.32`–`10.34`, `10.139`)

- `10.15` `bms_local_installation`: database singleton written once by first-run provisioning, with RLS.
- `10.17` adds licence type, commercial status, trial start/expiry and conversion columns to
  `bms_retail_local_licenses` plus `bms_retail_local_license_commercial_events` (actor/reason audit).
  Trial expiry is derived commercial metadata, never a runtime lease.
- `10.18` `bms_retail_local_license_bootstrap_tokens` (one-use activation codes, hashes only) and
  `bms_retail_local_trial_followups`; commercial events gain `operation_id`/`details`.
- `10.19` `bms_retail_local_release_assets` (platform, channel, status, an `is_latest` trigger, a
  private `files` FK); `10.20` adds `package_type` (`server-pos`/`server`/`pos`) and makes "latest"
  unique per platform + package type.
- `10.27` adds `access_level` (`public`/`trial`); `10.32` drops the CHECK that forced combined
  installers to `trial`, so they may be public. Access level controls downloads only, never activation.
- `10.28` requires a well-formed `customer_reference` (CHECK `NOT VALID`); `10.29` adds `macos-x64`;
  `10.33` adds `windows-x86-legacy` restricted to `package_type = 'pos'`; `10.34` re-labels x86 POS
  installers that had been stored as `windows-x64`.
- `10.139` derives package/platform/version only from canonical installer names. Conflicting legacy
  rows are retained for audit but changed to `hidden`/not-latest; CHECK constraints prevent them from
  becoming downloadable again. It never changes a Server row into POS. The migration also hides a
  release whose `files.original_name`, stored filename/`relpath`, size, checksum or deletion state no
  longer agrees with that identity. The application repeats those checks, verifies object presence
  for discovery/listing, and streams a SHA-256 verification pass before opening the download stream.

## Retail Local license evidence control plane (`10.16`)

The five `bms_retail_local_license_*` tables are platform-global operational evidence, not
tenant-owned shop state. `licenses` owns the commercial identifier and allowed active-installation
count; `tokens` stores only SHA-256 hashes of issued ingestion credentials; `installations` tracks a
random installation id and Ed25519 public-key thumbprint; `events` is the append-only signed timeline
with both device `occurred_at` and server `received_at`; and `reviews` records human resolution of
limit, key, chain and transfer conflicts. These tables are read and mutated only by the token-bound
ingestion service and platform-admin routes. No POS, payment, inventory, startup, backup or restore
query reads them, so an outage or `REVIEW_REQUIRED` state cannot disable a shop.

Review resolution locks the parent license before its installation rows, matching ingestion's lock
order. This serializes approval/capacity checks and transfers under the same license. A transfer
changes the active source to `TRANSFERRED`, activates the target and records `resolved_by` and
`resolution = TRANSFER` on its open reviews in one transaction. A missing/inactive source rolls back
the whole operation. Later valid source heartbeats retain `TRANSFERRED`; they do not reactivate it.
The platform-admin detail drawer exposes this explicitly confirmed transfer and review history.

Migration `10.35` adds nullable `redemption_request_id UUID` to the existing
`bms_retail_local_license_bootstrap_tokens` table. Code redemption locks the bootstrap and
license rows, consumes the one-use code, records the caller's retry UUID and inserts the ingestion
token hash in the same transaction. An exact code/UUID retry can recover the same host token while
the code remains unexpired/unrevoked and the token remains active; another UUID is refused. Recovery
derives a domain-separated token from `BMS_SECRET_KEY`; neither raw codes nor recoverable token
plaintext are stored in these tables. Existing consumed rows have NULL and remain non-replayable.
Key rotation ends retry recovery for old requests without revoking previously issued host tokens.

Migration `10.36` adds `bms_retail_local_installation_registry`, a platform-global inventory of
successful online installation instances. Its UUID and bearer are generated randomly on the host;
only the bearer SHA-256 is stored centrally. Rows contain the allow-listed package type, OS/version,
architecture, release, optional tenant/license references, install time and last-seen time. They do
not contain hardware serials, MAC addresses, hostnames, source IP addresses, customer or transaction data.
The table is operational telemetry, not license authority: ingestion is best-effort and no local
availability or business path reads it. A wipe/reinstall creates a new instance; a download creates none.

The host-only `license-status` endpoint authenticates that token hash and joins an installation only
within its license. The shop-facing `/admin/retail-local-license` uses a sanitized host snapshot,
not direct cloud-table access. Its `retail_local.license.view` / `.manage` permissions, singleton
local-tenant check and explicit confirmation guard access to a file mailbox; the host alone owns
the signing identity and ingestion credential. No new tenant-owned table or POS license gate is added.

## Retail Local consented leads (`10.105`)

`bms_retail_local_leads` is a platform-global sales follow-up queue containing only contact data
submitted from the public download page after explicit consent. It requires at least a Thai phone
number or LINE ID and records the consent timestamp/text version, source, platform and locale.
`NEW`, `CONTACTED`, `TRIAL_ISSUED`, `PAID` and `NOT_INTERESTED` are back-office workflow states;
none is license authority or an input to a local runtime.

The public role has no direct table insert or read privilege. It can call only
`bms_submit_retail_local_lead(...)`, a narrow function that inserts a row and returns no PII or id.
RLS protects reads/updates through a database-verified platform admin in `app.editor_id`.
`bms_retail_local_leads_revisions` stores the previous row snapshot on each update, while
`bms_retail_local_lead_events` records the actor, status transition and whether note/follow-up fields
changed in the same transaction. Contact and consent fields are immutable after submission.

### Lead erasure (`10.106`)

PDPA erasure on request goes through `bms_erase_retail_local_lead(uuid)`, a SECURITY DEFINER function
callable only when `app.editor_id` is a database-verified platform admin (`42501` otherwise). In one
transaction it clears shop/contact name, phone, LINE ID, business type, note and follow-up date, sets
`erased_at`/`erased_by`, rewrites every earlier revision snapshot of that lead to
`{"erased": true, "status": ...}`, and appends a `LEAD_ERASED` event (status and actor only).
Platform, locale, consent time/version and status remain as proof of lawful collection. The revision
trigger refuses any later update of an erased lead. Erasing twice returns `false`.

`10.106` replaces the `10.105` trigger body. Re-running `10.105` alone after `10.106` restores the
old trigger and silently drops the erasure rules, so always re-apply `10.106` after it.

## Installer error reports (`10.31`)

`bms_installer_reports` stores platform-global pre-install evidence; an installation may
not have a tenant or device yet. It has no tenant authority, cloud replica, or effect on
local POS/runtime availability. Public ingestion is deployment-opt-in, consent-gated,
rate-limited and bounded to 64 KiB. The service in `lib/bms/installerReports.ts` stores
only a normalized allow-listed JSON report (database constraint: <=32 KiB), not raw
archives, transcripts, client filenames, IP addresses or environment variables.

- UUID receipt; unique SHA-256 `content_hash` provides retry deduplication. `fingerprint`
  together with `product` groups matching sanitized failures, not devices or independently
  verified causes; POS and Server + POS never share an aggregate or drill-down count.
- Indexed platform, architecture, product, installer version, OS version, stage and
  server receipt time; client occurrence time is unverified evidence inside the JSON.
- `NEW`, `INVESTIGATING`, `RESOLVED` are support workflow states. A bounded sanitized
  note, `updated_by` (`users.id`, nullable after user deletion), timestamp and optimistic
  `revision` identify the latest human edit; this is not an append-only investigation history.
- Platform-admin routes alone expose reads/triage. No public lookup and no `bms_app`
  or `PUBLIC` table privileges. There is no tenant realtime audience; the inbox refreshes
  on request and after edits rather than broadcasting uploaded errors to shop clients.
- Expiry is 90 days from first receipt. Reads exclude expired rows immediately, retries
  do not renew expiry, and the existing authenticated support-diagnostics retention cron
  physically deletes up to 1,000 expired rows per run.

Archive parsing depends on `yauzl` (lazy ZIP reads with validated entry sizes) and
`tar-stream` (in-memory TAR parsing after bounded gzip decompression). Unexpected names,
links and duplicate entries are rejected; no uploaded entry is written to disk.
Deployment and operator workflow: [Retail Local installation reports](../business/retail-local.md#installation-error-reports).

## Tax Request Email Outbox (10.58)

`bms_tax_request_emails` is a tenant-owned, RLS-protected delivery outbox referencing the originating
`bms_tax_invoice_requests` and issued full tax document through composite tenant foreign keys.
The initial job commits with issuance; manual sends require branch-scoped `tax.document.issue`,
explicit confirmation, the reviewed recipient, a stable idempotency key and the latest job id.
The immutable invoice-view JSON and recipient are private delivery snapshots, not a new tax ledger.
`PENDING -> SENDING -> SENT/FAILED/UNKNOWN`; cancelled documents become `CANCELLED` before delivery.
`SENT` means provider acceptance. A stale `SENDING` becomes `UNKNOWN`, never an automatic resend.
Only a new explicitly confirmed action may retry a terminal attempt; prior attempts remain history.
The worker claims one row using `FOR UPDATE SKIP LOCKED`, commits before network I/O, and stores only
bounded error codes and job ids in audit metadata. Font assets are bundled under `public/fonts/sarabun`.
The staff request list reads the latest email attempt with a tenant/request-scoped join. Its UI polls
every 15 seconds and refreshes after confirmed actions (plus manual refresh); this outbox is classified
as a polled operational surface, not an unimplemented realtime subscription. Recipient and invoice
snapshots are never broadcast in realtime events.


## Tax document controls (10.60)

`bms_tax_documents` and `bms_document_counters` additionally accept `DEBIT_NOTE`.
`buyer_vat_registered` snapshots VAT registration independently of buyer personality; NULL retains
legacy semantics. `print_snapshot` freezes full-invoice / credit / debit print data, including lines,
seller/buyer identity, amounts and calendar era for newly issued documents. Existing documents are
not backfilled with today's identity. `adjustment_kind` distinguishes paper `PRICE` notes and
`CORRECTION` invoices; provider enqueue/backfill excludes these unsupported electronic workflows.

`bms_tax_document_actions` stores SUBSTITUTE/CORRECT/CREDIT/DEBIT actions, source/result documents,
request hash and idempotency key, evidence reference, reason, actor/name, processing date, substitute
number and the immutable print snapshot. `bms_tax_period_snapshots` stores per-establishment/month
versions of sales and input VAT reports with report/request hashes, reason and actor. Both tables use
strict tenant-GUC RLS, FORCE RLS, composite tenant/location/document FKs, and SELECT/INSERT-only
`bms_app` grants. They are append-only; no pruning job is added. A database operator's backup/retention
policy is still required. Seller/order documents must not be deleted around these evidence FKs.

Dependencies: existing tax documents/counters and credit-note columns, 10.24 seller snapshots,
10.25 e-Tax cancellation, 10.37 supplier adjustments, 10.38 tenant document index. Migration 10.60
seeds Manager permissions `tax.document.adjust` and `tax.period.close`; substitute issuance retains
`tax.document.issue`. Archived sales/purchase views require `tax.document.view` plus `expense.view`.
All new writes use `beginTenantTx`, same-transaction audit, explicit reviewed confirmation and
idempotency. Order-first locking is shared with full issuance and POS returns. Period versions are
serialized by tenant/branch/month; current/future months and reports with unresolved exceptions
cannot close. A close freezes a report version, not every operational transaction: later changes
produce a drift warning when viewing the archive, and a new reviewed version preserves the old one.

Migration and real DB behaviour were not exercised in this round, at the user's request. See
[business/tax-accounting-review.md](../business/tax-accounting-review.md).

## Platform master data foundation (`10.76`)

`bms_master_banks`, `bms_master_units`, `bms_master_th_provinces`,
`bms_master_th_districts` and `bms_master_th_subdistricts` are platform-global reference tables.
They deliberately have no `tenant_id` and no RLS. `bms_app` has `SELECT` only; platform-admin
writes use the guarded master-data service and commit the revision plus `bms_audit_log` row in the
same transaction. Rows are retired with `active=false`, not deleted, and external provenance is
stored as `source` plus `source_version`.

The migration seeds a bounded Thai bank/unit starter set. The full Thai address hierarchy is not
embedded in SQL: `scripts/import-th-address.mts` requires a recorded source, version and licence,
runs as a rollback-only dry run by default, and needs `--apply` to commit. It upserts stable codes so
running the same version twice does not grow the row count.

Tenant data keeps snapshots: payment-account JSON stores both `bankCode` and `bankName`, product
packs store nullable `unit_code`, and new order items freeze it as `pack_unit_code` for e-Tax.
Customer address codes are nullable; legacy `address`, `province` and `postcode` text remains valid.
Apply `10.76` before deploying the readers/writers; schema readiness checks the master bank/unit
tables and the order-item snapshot column.

Corrective migration `10.86` adds seven narrow `SECURITY DEFINER` entry points for bank, unit,
Thai-address and carrier upserts plus insert-only province-zone initialization. The editor service
checks platform authorization, enters `bms_app` with the audit tenant GUC, and calls these functions
instead of direct table writes. Each function rechecks the revision editor's platform-admin flag;
table grants remain SELECT-only. Audit failure rolls back the edit and its revision together.
Apply `10.86` after `10.85` before deploying this editor service. It changes functions/grants only,
without rewriting data or taking a master-table DDL lock. Back up the function definitions/grants
before rollout; rollback the application first, then revoke the new EXECUTE grants if required.
Retain master rows, tenant snapshots and revision history. Verify an editor save plus its audit,
direct `bms_app` UPDATE denial, and ordinary-admin denial after rollout.

## Structured Thai address snapshots (`10.77`)

Phase 2 adds nullable master codes plus Thai display snapshots to `bms_store_profile` and
`bms_locations`, district/subdistrict snapshots to `bms_customer_addresses`, and immutable buyer
code/text snapshots to `bms_tax_documents`. Legacy free-text columns remain valid and no existing
row is backfilled automatically. New structured writes validate the complete
province → district → subdistrict hierarchy against active master rows and copy the Thai names and
postcode into the tenant/document row. Printing reads `buyer_address` and the saved snapshot only;
it never joins mutable master data.

`scripts/match-th-addresses.mts` is tenant-scoped and rollback-only by default. It proposes
`EXACT`, `AMBIGUOUS`, or `NONE`; `--apply` requires an actor UUID and writes only unique exact
matches with revision and audit evidence. Apply `10.76` before `10.77`.

## Shipping master data (`10.78`)

`bms_master_carriers` is the platform-global carrier directory and preserves the six legacy carrier
codes. `bms_app` can read but not write it. `integration_status` is `LIVE`, `MOCK`, or `NONE`; only
`LIVE` represents a verified production connection. Optional tracking templates must be HTTPS and
contain `{trackingNo}`. Tracking patterns are bounded and advisory.

`bms_master_th_shipping_zones` maps imported Thai province codes to the existing three shipping
zones. The address importer upserts missing defaults, while `bms_shipping_zone_overrides` stores a
tenant-scoped override under forced RLS. Override mutations use `beginTenantTx()` and commit their
audit row with the change. Shipping quotes resolve override → platform default by province code,
falling back to the legacy name aliases only for old or unknown structured data.

`bms_shipments.carrier_name`, `tracking_url`, and `tracking_no_warning` are issue-time snapshots.
Historical shipments remain readable after a carrier is renamed or deactivated, and a format
mismatch remains a warning rather than a fulfillment rejection.

## Tax reference master data (`10.79`)

`bms_master_tax_document_types`, `bms_master_vat_rates`, and
`bms_master_tax_buyer_types` are platform-global, provenance-bearing, effective-dated reference
tables. `bms_app` receives `SELECT` only. Document-code resolution uses the immutable tax-document
issue date. The initial BMS mappings preserve the pre-10.79 beta XML bytes and are explicitly not
evidence that the XML has passed the Revenue Department XSD or provider acceptance tests.

The Thai VAT reference is advisory only. It reflects the 7% rate through 30 September 2027 under
Royal Decree 807 B.E. 2569; `bms_store_profile.vat_rate` remains the sale-time authority, and a
mismatch adds a POS-readiness warning without blocking sales or changing issued amounts. Buyer-type
rows version the tax-ID and branch-code policy while the Thai 13-digit checksum remains application
code. Issued buyer, seller, VAT, and document snapshots remain immutable.

## Starter and emergency reference data (`10.80`)

`bms_master_category_templates` and `bms_master_archetype_units` are global suggestions keyed by
shop archetype. A tenant must explicitly click **Use starter categories** (or explicitly create a
Starter Catalog) before anything is copied. `bms_category_template_applications` is tenant-scoped,
forced-RLS history: it prevents a second click from recreating a template after the shop renamed or
deleted its local category. Local categories remain fully editable and no existing tenant is seeded.

`bms_master_holidays` stores provenance-bearing `PUBLIC` and `BANK` display references.
`scripts/import-th-holidays.mts` validates a single annual JSON file and rolls back by default;
`--apply`, an actor UUID, and an audit tenant UUID are required to commit. Holiday rows do not alter
AR due dates, order acceptance, or cron scheduling in this phase.

`bms_master_emergency_numbers` stores the Thai 1669, 1367, 1323, and 1155 directory. The emergency
guard still evaluates the raw message before context reads. Its optional lookup is bounded and the
pure composer retains code constants, so missing tables, pool saturation, timeout, or a database
outage produce the same byte-exact customer copy. All four global tables give `bms_app` SELECT only
and use global revision history; the tenant application ledger receives tenant RLS and normal grants.

## Barcode master cache (`10.81`)

`bms_master_barcodes` is a global reviewed suggestion table with barcode, descriptive catalog
fields, provenance, confirmation count and `CANDIDATE`/`APPROVED`/`REJECTED` status. It deliberately
has no `tenant_id`, shop name, price, cost, stock, or provider image URL. Codes in the restricted
20–29 range, including 21/22 scale labels and zero-padded equivalents, are rejected. Only
`APPROVED` rows are used for autofill, before the external provider, and never write a product.

`bms_store_profile.barcode_master_contribution_enabled` is false by default. An enabled shop must
still explicitly confirm each product save. `bms_barcode_master_contributions` is a forced-RLS,
tenant-owned deduplication ledger so one shop contributes at most once per barcode; tenant identity
never enters the global row or its revision history. A narrowly granted `SECURITY DEFINER` function
rechecks tenant context, opt-in, GTIN checksum and restricted prefixes, records the audit row, and
updates the candidate count in the product transaction. Platform review is separately gated and
audited. Provider responses remain uncached because Barcode Lookup's limited, non-sublicensable
subscription and termination deletion clause do not establish a durable redistribution right.

## Drug master suggestions (`10.82`)

`bms_master_drugs` is a platform-global, provenance-bearing catalogue of optional Product Policy
starting values. It has no `tenant_id` and no RLS; `bms_app` receives `SELECT` only on the table.
Platform-admin writes and Phase 6 barcode review use narrowly scoped `SECURITY DEFINER` functions
after application RBAC, so the shared runtime role never receives a general global-table write grant. A row records
the generic name, form, strength, Thai regulatory class, suggested sale policy/quantity limit,
source version, effective period, dataset version and the named pharmacist review evidence when one exists. Edits
close the current effective period and insert a new `(code, version)` row instead of overwriting history. The only
seed is inactive `SAMPLE-DO-NOT-USE`; no real drug dataset is shipped until a named licensed
pharmacist owns and reviews it.

Automatic matching goes through an `APPROVED` Phase 6 barcode row and can use a product or active
pack barcode. A shop may also select a drug reference manually. Either route merely copies values
into a tenant Product Policy in `DRAFT`: `master_drug_suggestion_snapshot` freezes the exact version,
source and reviewer metadata that was used. Editing the global row later never changes the tenant
policy, and no global review counts as approval for another shop. Applying requires
`pharmacy.policy.review` and writes `pharmacy.product_policy.master_suggestion_applied` in the same
tenant transaction as the Draft. Sale decisions continue to read only the tenant policy fields.

## Platform reference settings and multi-country foundation (`10.83`–`10.85`)

`bms_master_countries`, `bms_master_currencies`, and `bms_master_timezones` are global, read-only-to-
`bms_app` catalogues. `bms_store_profile.country_code`, `currency_code`, and `timezone_code` are
validated foreign keys while the old text columns remain compatibility snapshots during rollout.
The migration backfills only explicit recognised values. It records every non-empty unknown value
in the tenant-RLS `bms_master_reference_backfill_issues` ledger instead of guessing. `10.85` keeps
that ledger current after rollout: a newly observed unknown value is opened, and fixing the profile
marks its issue resolved without deleting history.
Partial locale edits validate only the submitted fields, so repairing a currency does not require
replacing an unknown legacy country or timezone in the same request.

Country authority uses ISO alpha-2 `TH`, `AU`, and `GB`. Corrective migration `10.84` moves any
temporary `UK` profile reference created by `10.83` to `GB`, leaves `UK` inactive for compatibility,
and updates the legacy-text synchronization trigger. AU state/suburb/postcode and UK postcode
tables are intentionally empty. Their non-null source,
licence, and residency evidence columns are structural gates, and the country catalogue remains
`REVIEW_REQUIRED`; schema presence is not permission to import a dataset.

`bms_master_ai_rates` is an effective-dated accounting rate card. Finalization selects the row in
effect at the AI event's immutable `created_at`, records its source/version in event metadata, and
never revisits a completed event. Environment overrides keep precedence for the existing Qwen OCR
deployment settings. `10.84` serializes each provider/model timeline and closes adjacent periods so
future rates cannot overlap even when admins add them out of chronological order. Unknown model cost
remains `NULL`; this table never grants AI entitlement.
Tool-loop and pharmacy retries pass each provider response's token breakdown to finalization, so a
multi-provider event uses the effective rate for each provider/model. A call with incomplete usage
remains in `unpriced_provider_calls`; known costs from other calls remain a subtotal. Older callers
that supply an explicit cost without per-response evidence retain that estimate and are labelled
`CALLER_ESTIMATE` in event metadata.

Operational reports, scheduled digests, restaurant ordering hours, menu reset boundaries, waitlist
service dates, customer reservations, and pharmacy lot dates prefer the validated `timezone_code`.
They retain the legacy `timezone` field and `Asia/Bangkok` as rolling-deploy/outage fallbacks, with
the Thai date-boundary contract unchanged. SQL date paths validate the selected zone against
`pg_timezone_names` before `AT TIME ZONE`, so an unmapped invalid legacy value also takes the fallback
instead of raising a PostgreSQL error.

`bms_plans.feature_keys`, `version`, and `updated_at` make the cloud catalogue editable through a
platform-admin-only preview/confirm flow. Preview counts all shops on the plan and separately counts
feature-policy-v2 shops that gain or lose new feature access. Save rechecks the version and preview
fingerprint, writes through a narrow `SECURITY DEFINER` function, and appends an audit row in the same
transaction. Legacy/existing-work feature rules and Retail Local fail-open licensing remain
independent, and no plan catalogue edit disables POS or sales. Application preview/save reject
finite monthly order limits (orders are unlimited) and differing legacy AI-message/AI-point
allowances. The editor exposes one AI allowance and submits it to both compatibility fields.
Billing channel usage counts all registered rows, including disabled ones, matching capacity admission.


### 10.67–10.69 — weighted inventory valuation and confirmed price publication

`bms_inventory_values` holds the current moving weighted average per `(tenant_id, location_id,
product_sku, size)`: integer base quantity, nullable NUMERIC(26,6) total THB value and version.
NULL means unverified opening/receipt; a zero balance resets to known zero. No historical backfill.
`bms_inventory_value_entries` stores immutable movement amounts and structured purchase item,
order item, return and transfer item references in the stock transaction. Reservations/releases
are excluded; transfers carry original value, quarantine remains an asset, transit loss is expensed.
`bms_inventory_value_openings` stores explicit evidence-backed confirmations, stale quantity/version
checks and request hash/idempotency. Known values cannot be overwritten by the opening workflow.

`bms_price_plan_publications` stores the exact confirmed plan/observed cost and pricing snapshot,
request identity, actor and timestamp. It does not replace the pricing engine: shared pack and
promotion writers execute in the publication transaction. VAT mismatch, stale observations,
branch-restricted actors and missing confirmation are rejected. Global packs and same-SKU promotions
apply across channels; a multi-variant SKU cannot publish a single-recipe N-for-price promotion.

All four tables enforce strict tenant GUC RLS and bms_app grants. Only the current valuation balance
is updateable; history is SELECT/INSERT only. Migrations are re-runnable and contain rollback notes.
Actual reporting is opt-in at the internal scanner; the existing sales-evidence catalog diagnostics
stay unchanged. The operator net-profit GraphQL resolver selects actual valuation. Missing historical
cost remains unknown. A credit note linked uniquely to a matching tenant/order return and validated
financial/VAT snapshot is a duplicate representation of that return, not another revenue reduction.
Unlinked adjustments, back-office financial returns and blind returns still require reconciliation.

10.69 ties the mutable valuation balance to the exact inventory row with a composite cascading FK,
so deleting/recreating a SKU cannot inherit an obsolete balance. Only orphaned derived balances are
removed; opening and movement evidence remain append-only. A tenant/period index bounds report scans.

### 10.70 — variant and surface price promotions

`bms_product_promotions.buy_size` now also scopes N_FOR_PRICE. NULL preserves legacy all-variant
behavior. The guarded gift-shape constraint still requires gift fields to be NULL for N_FOR_PRICE.
New nullable `sales_surface` accepts RETAIL_POS, RESTAURANT_POS or ONLINE_ORDER; NULL means all surfaces.
Existing tenant RLS/grants, one-active-rule-per-SKU/branch indexes, and starts_at/ends_at remain in force.
POS scan and order settlement filter surface, then branch; variant eligibility is applied by the web
and native cart calculators and settlement before money is committed. Historical sale snapshots retain
buySize; old snapshots retain their original all-variant behavior. Migration is idempotent; rollback
requires reviewing/deactivating scoped rules before reinstating the old shape.

### 10.71–10.72: branch prices, scheduled promotions and confirmed menu profit

`bms_branch_prices` keys `(tenant_id,location_id,product_sku,size,pack_code)` and stores an explicit
nonnegative price; absence inherits the shared catalog. It changes no physical stock or pack size.
Tenant RLS is fail-closed, with bms_app read/write grants. Writes go through confirmed publication
with branch authorization and atomic publication/audit history.

Migration `10.116` adds `bms_branch_price_windows` for future branch base/pack prices. An active
half-open window supersedes the current `bms_branch_prices` row only within its interval; after
expiry or confirmed cancellation the current row applies again. A GiST exclusion prevents two
uncancelled windows for the same tenant/branch/SKU/size/pack from overlapping. The table is
tenant-scoped with forced RLS and `bms_app` grants. Publication and cancellation each commit an
audit in the same tenant transaction. The reader falls back to current branch overrides when this
table is absent; deploy the migration before publishing or cancelling windows.

Promotion active-SKU partial indexes are replaced by `bms_promotion_windows_exclusive`, a GiST
exclusion on tenant/SKU/coalesced branch and `[starts_at,ends_at)` for active rows. Requires btree_gist.
This permits multiple future windows while forbidding ambiguity at checkout. Old/current rule start
and sale snapshots stay intact; new scheduling can shorten a predecessor at the future boundary.
No cron or trigger is required. Reapplication preserves data; rollback must retain schedules and
resolve them before restoring old unique indexes.

`bms_menu_profit_allocations` is append-only per tenant/month/scope/version, with tenant/request UUID
idempotency and snapshot/fingerprint/rationale/actor. RLS is fail-closed; bms_app can SELECT/INSERT,
not UPDATE/DELETE. Read states are UNREVIEWED, CURRENT or STALE; stale figures are withheld.
Confirmed snapshots reconcile menu totals to existing net-profit evidence including a separate
non-menu revenue bucket. Bundle publication reuses `bms_price_plan_publications` with mode MENU_BUNDLE
and existing product/recipe tables, all in one tenant transaction. No guessed opening stock values.

### 10.103 — purchase landed cost

`bms_purchase_order_items.additional_unit_cost` stores a reviewed per-unit allocation of acquisition
costs such as freight, duty and non-recoverable tax. `unit_cost` remains the supplier's invoiced goods
price, so supplier-price history and landed inventory valuation are not conflated. The field defaults
to zero for existing callers and rows and is constrained nonnegative. A positive amount requires a
1–500 character `additional_cost_note` recording the allocation source/basis; zero requires no note.
The API rejects sub-satang precision, values beyond the receiving lot's NUMERIC(12,2) range,
and duplicate SKU/size lines with conflicting prices, allocations or evidence. Identical lines
may merge. Zero-allocation requests retain their pre-rollout idempotency fingerprint.

On PO receipt, the immutable stock movement valuation and lot cost use
`(unit_cost + additional_unit_cost) × received quantity` in the same tenant transaction as the
physical `STOCK_IN`. Partial receipts therefore carry the same frozen per-unit allocation without
reallocating prior receipts. Existing received stock and historical value entries are never
backfilled. The PO UI and GraphQL reader expose base, additional and landed unit costs plus the
allocation evidence separately.

### 10.137 — supplier package snapshot on purchase orders

`bms_purchase_order_items` adds nullable `supplier_unit_name`,
`supplier_unit_qty_ordered`, `base_qty_per_supplier_unit` and
`supplier_unit_evidence`. All four are null for legacy/base-unit lines. A check constraint requires
a complete sourced package snapshot and enforces `supplier_unit_qty_ordered ×
base_qty_per_supplier_unit = qty_ordered`. Existing tenant RLS and `bms_app` grants apply to the
columns. The PO creation service validates this before writing, freezes the values with the line,
and includes them in the request fingerprint only when a conversion is supplied so legacy retries
retain their old hash. Converted lines require an explicit base-unit cost and a stable create key.
Receipts of converted lines require a stable staff/device retry key and supply integer supplier package count and base
quantity; the service checks the frozen factor under the PO/line locks before stock, lot and
`STOCK_IN` movement commit. Staff and POS receipt idempotency hashes include the package count;
GraphQL POS, REST POS and Admin adapters forward it without trusting their own quantity preview.
Staff receipt transactions lock the actor's allowed-location rows and return `BRANCH_FORBIDDEN`
before stock changes when the default receiving branch is outside that scope. POS keeps the
device-derived branch. Admin branch selection is not yet available for a differently scoped user.
The quantity and cost ledger still use integer base units and per-base-unit cost. Supplier invoice,
AP and fractional cost allocation are separate, unimplemented contracts.

## Restaurant pickup checkout audit (2026-10-22; no schema change)

Existing `bms_orders.fulfillment_type = 'PICKUP'` (9.56) waives the shipping-address
requirement at signed checkout and stock handover. Existing PACKING/SHIPPED states remain;
handover locks the order before consuming its reserved stock. DELIVERY/legacy rules remain.
Customer-triggered shipping recalculation excludes PICKUP/POS and locks an eligible PENDING order,
then rechecks payment and quote inputs before writing. The new `bms_audit_log.action`
`order.shipping_recalculated` has actor `system:shipping-recalculation`, order id as target,
and `{ shippingFee, source }` metadata, committed in the same tenant transaction as the fee.
No new table, permission, migration, or external carrier command is introduced.

### 10.89 — board-game occupancy and effective branch hours

`bms_board_game_table_occupancy` is the tenant/location/table/seating-scoped interval ledger used by
the board-game utilization denominator and allocation. One open interval per physical table is
enforced by a partial unique index, with a second unique index for one open interval per seating. Open/move/merge/detach/cancel/final-close update it inside the
existing business transaction. Existing seatings are inserted once with `backfilled = true`; a
closed backfill has `end_reason = BACKFILL`, while an active backfill stays open. That flag is evidence
that table-move history before 10.89 is unrecoverable, not a reason to invent a split.

`bms_board_game_session_table_occupancy` is the separate per-session membership timeline used only
to allocate frozen group/tab money across moves, merges and detaches. Keeping it separate prevents
two merged sessions from double-counting one physical occupied table. A detached billing group copies
the source session's table path up to the detachment instant and then opens its own target interval.

`bms_board_game_branch_hours` stores one effective-dated row per tenant/location/weekday. A row is
either closed with null times or open with distinct start/end times; `closes_at <= opens_at` means an
overnight interval. Analytics selects the latest row in effect for each service date and validates the
store timezone through `pg_timezone_names`. Public profile opening-hours prose remains unchanged.

All three tables have composite tenant FKs, forced RLS and explicit `bms_app` grants. Session membership
also binds the session's location through its composite FK. Moving a seating does not reopen membership
for an already-terminal session. Tenant deletion
removes them before the session tree. The migration also extends the existing
`bms_generated_reports.report_type` check with `BOARD_GAME_ANALYTICS`; no generated file is a money
authority. The report reads current active/unblocked table configuration because table-state history
does not yet exist, a limitation disclosed in the business documentation and UI.
## Staff purchase receipt retry ledger

Staff PO receipts reuse `bms_inventory_operation_idempotency` (migration `9.88`) with action
`purchase.receive`. The hash binds PO, requested location, authenticated actor and normalized lines.
The PO lock and ledger advisory lock serialize retries; the result commits with inventory, lots,
movement, PO progress, audit and realtime evidence. POS retains its device-specific
`bms_pos_purchase_receipts` ledger. No new table or migration is required. Purchase cancellation
and its `purchase.cancel` audit also commit or roll back together.
Receipt replay precedes mutable branch availability checks, including default-branch resolution
for staff, so disabling a branch cannot misreport an already committed stock movement as failed.
New receipts still require an active branch; the device branch and actor remain part of the POS hash.

## Pickup queue numbers and branch experience (`10.112`–`10.115`)

`bms_pickup_queue` holds one pickup number per counter POS order (`UNIQUE (tenant_id, order_id)`),
unique per branch per service day (`tenant_id, location_id, service_date, queue_no`). Status is
`PREPARING → READY → COLLECTED`, or `CANCELLED`; `ready_source` (`KITCHEN`/`STAFF`) records who
made it ready. Rows are tenant-isolated with forced RLS, cascade from their order and branch, and
hold no customer identity or amounts. The row is written after the sale commits, never by
`createOrderInTx()`; kitchen status changes and bill voids update it in their own transactions, so
`bms_locations` holds the branch policy (`pickup_queue_enabled`, customer-board PREPARING
visibility, READY auto-hide minutes and an optional 120-character board message). Auto-hide is a
read-time customer-board filter; it never deletes the queue row or hides staff history.

`10.113` adds the branch prefix/start number, spotlight duration and announcement preferences. Each
queue row snapshots `queue_prefix`, so changing a branch from `A` to `B` never renames already-issued
numbers or receipt history. The service still serializes issue under the branch/service-day lock and
starts an empty day at `pickup_queue_start_no`; a start-number change never rewinds a day that already
has rows. Voice mode/language/repeat/volume are presentation settings only. The call screen plays
release-time AI Studio assets from the same origin and falls back to its local chime; it never sends
customer or order data to a speech provider at runtime.

The same migration adds `customer_display_promo_slides` (a bounded JSON array of tenant-owned public file API
URLs) and `customer_display_promo_interval_seconds` to `bms_store_profile`. Slides run only while the
display is idle; sale/payment state always wins. Therefore `10.113` is a deployment requirement
declared in `scripts/schemaReadiness.mts`. See
[business/pos.md](../business/pos.md#pickup-queue-numbers-and-the-call-screen-10111).

`10.114` seeds Thai/English `order.pickup.*` status email templates for orders whose persisted
`fulfillment_type` is `PICKUP` (apply before deploying the `orderEmailTemplateKey()` caller; see
[business/order.md](../business/order.md)).

`10.115` adds branch queue-board presentation columns to `bms_locations`: media enabled,
default public file ID, 4–30 second interval, transition and optimistic version. The new
`bms_queue_board_media` table stores at most eight ordered image file IDs per tenant/branch,
per-item active state and optional `[starts_at, ends_at)` instants. Composite tenant/branch
and tenant/file foreign keys, tenant RLS and `bms_app` grants keep the playlist isolated.
Publication replaces the bounded playlist and inserts its audit row in one `beginTenantTx()`.
No queue number, order, stock or payment row is changed by publishing media.

## Fish-dock intake evidence (`10.119`)

`bms_fish_intakes` is the tenant-scoped, idempotent header for `HISTORICAL`, `LIVE` and
`OPENING` batches. `bms_fish_intake_lines` stores source-row/date, supplier, vessel,
fish/size/quality, bill and actual grams, reviewed THB amounts and optional stock identity.
Both tables use forced tenant RLS and `bms_app` grants. `(tenant_id, kind, request_key)`
is unique; a payload hash rejects reuse of a key with changed facts. Historical rows have
no SKU, location or movement and never enter stock. Confirmed live/opening lines bind to
one `bms_stock_movements` row and one lot receipt. `bms_inventory_value_entries` gains a
nullable `fish_intake_line_id` FK to preserve the source of its reviewed amount. The stock,
lot, movement, value entry and decision audit use one tenant transaction. The app stores
integer grams because the existing inventory and movement quantities are integers; kg
input is accepted to three decimal places without changing shared quantity columns.

Migration `10.138` adds `bms_fish_late_cost_adjustments`, an append-only tenant-scoped value-only
ledger for confirmed LIVE intake lines. The row stores the original line link, request key/hash,
category, reviewed THB amount, reason/reference, actor/time, on-hand valuation before/after and
quantity snapshot. Forced RLS and `bms_app` SELECT/INSERT grants apply; UPDATE/DELETE are revoked.
On commit, the service locks the branch/SKU/size `bms_inventory_values` row and increases only
its value/version if no later physical stock movement exists after the intake batch. The
adjustment, value update and `fish.cost.adjust` audit are atomic. Existing intake rows, physical
movements, lots and stock quantities remain unchanged. This records a current-value correction;
historic SHIP/RETURN COGS entries are not rewritten. Deploy `10.138` before the application code.
General sales reports that use frozen `bms_order_items.cost_amount_snapshot` remain a separate
cost basis; this value-only correction flows to future physical valuation movements instead.

## Fish-dock owner evidence (`10.120`)

`bms_fish_storage_counts` and its lines hold a human-confirmed READY/COLD_ROOM/OTHER split of
one lot. Its grams must match the locked lot. The stored `lot_updated_at_count` and quantity
identify a current placement snapshot; any later lot write marks it stale in reads. These rows
are evidence only and never change `bms_inventory`, lots or movements.

`bms_fish_delivery_plans` and lines store customer/branch fish commitments in integer grams.
`bms_fish_delivery_plan_orders` links multiple ordinary orders to one plan; the service rejects
other customers/branches, unrelated SKU/size and over-committed grams. The ordinary order,
shipment, payment and AR tables remain authoritative. New rows have composite tenant foreign
keys, forced tenant RLS and `bms_app` grants. Both creation and linking audit in the same tenant
transaction. The sidecar has no implicit stock or money mutation.

## Project quotations (`10.133`)

`bms_sales_quotations` stores one immutable revision per row with `(tenant_id, quote_no,
revision_no)` uniqueness, a root id, request-key/hash retry guard, branch/customer identity,
human state transitions, VAT-inclusive money totals and a VAT settings snapshot. The current
revision is unique per tenant/root; old revisions are `SUPERSEDED`. `bms_sales_quotation_lines`
stores each exact SKU, variant, selling-pack quantity, integer base quantity, price and VAT
category. Composite tenant FKs, forced tenant RLS and `bms_app` grants protect both tables.
The additional `users.is_platform_admin` column-level read grant supports branch validation
inside `beginTenantTx()` without exposing password columns. Approval, revision and conversion
audit in their own transaction. `CONVERTED` links to a real order, whose ordinary stock,
payment and tax rows remain authoritative; quotations never move or reserve stock.

`10.134` adds `bms_orders.quote_site_address` and `retail_fulfillment_type` as conversion
snapshots. The retail field is separate from restaurant `fulfillment_type`, so packing a
retail order does not enqueue kitchen work. Delivery uses the stored site rather than a CRM
default; pickup stock handover requires a separate confirmed operation. The schema does not
yet represent line-level dispatch or a structured carrier destination for project sites.

## Exact weighted-kilogram rates (`10.136`)

`10.136` adds `bms_weighted_kg_prices`: one current revision per tenant/SKU/variant,
with an integer satang rate per 1,000-gram basis, request key/hash, publisher and timestamp.
A partial unique index selects the current revision. Tenant RLS and `bms_app` grants protect
reads/writes. Publication locks the product, retires the prior current row, inserts a revision
and audits in one tenant transaction. Orders snapshot the rate and revalidated prefix-22 labels
in `bms_order_items.pricing_snapshot`; monetary authority stays `line_amount`. Retail-scale pilot
only; it does not define a cut-length or web price contract.

## Sourced product technical facts (`10.135`)

`bms_product_technical_specs` has a tenant/variant/revision primary key, composite variant FK,
forced RLS and `bms_app` grants. A draft and a published revision may coexist; unique partial
indexes permit one of each per variant. New drafts do not withdraw an older published fact.
Publication moves the previous published row to `SUPERSEDED` and marks the reviewed draft
`PUBLISHED` in one tenant transaction with audit. Request key/hash makes staging retry-safe.
Customer tools project only published facts and omit the source reference; drafts and previous
revisions remain staff evidence, not customer claims.

## Generated-report email attempts (`10.162`)

`bms_report_email_attempts` claims one send per tenant, generated file id, and SHA-256
hash of the normalized recipient. Its `CLAIMED`, `SENT`, and `UNKNOWN` states prevent
concurrent confirms and blind retries after uncertain provider errors. The file id has no
foreign key so deletion of an expired report cannot erase the retry guard. Tenant RLS,
`bms_app` grants, and in-transaction claim/outcome audits protect the record. The table
stores no recipient address; the existing mail log records delivery details.

## Retail growth evidence (`10.165`–`10.168`)

The merge reserved `10.164` for AI request history. Action Center moved from
`10.164__bms_action_source_items.sql` to `10.168__bms_action_source_items.sql` with identical SQL.
For Retail Local, the runner renames only a matching legacy ledger entry after validating its
checksum. A mismatch stops the upgrade. Keep the AI entry intact. For manually managed databases,
verify both filenames separately and apply the idempotent 10.168 migration in numeric order.
Preserve existing source evidence. Check the table, indexes, tenant policy and grants before rollout.

`10.168` adds `bms_action_source_items`, unique by tenant, source type and exact source id, and
by tenant and action. Payment-slip and packing-order actions retain their first-seen identity
across refreshes. Resolution records the checked source state; an Action Center status alone
does not settle payment or ship an order. The source-only work queue filters by the persisted
`location_id` and current staff branch grants; aggregate actions without trustworthy branches
remain restricted to whole-shop staff.

`10.165` adds `bms_purchase_suggestion_previews`. A ten-minute, actor-bound JSON evidence
snapshot and SHA-256 hash guard PO confirmation. Confirmation rechecks branch access, supplier
mapping and inventory intelligence before calling the existing purchase service in a tenant
transaction. A preview never moves or receives stock.
Confirmation also rechecks that the branch remains active inside that transaction. The pilot
accepts only verified one-to-one supplier packs (`pack_qty=1`); other conversions require review.

`10.166` adds tenant-bound return-request tokens, requests, events and private image evidence.
Tokens are hashed and purpose-bound; rotation revokes older links. A unique active request per
order line and sold-minus-returned-minus-pending quantity checks prevent over-requesting.
Staff review changes request state only; `RETURN_RECORDED` needs a verified POS return line or
completed OMS return. Refund status is not inferred from request status.
Issuing a private link requires a recent exact inbound request from the order customer's linked
LINE identity; a staff checkbox alone cannot create one. The audit records message and
conversation references without copying the customer's text.
`bms_order_items.id` and `bms_order_open_items.id` are `BIGSERIAL`: POS receipt,
partial-return and restaurant cancellation adapters carry their IDs as decimal GraphQL `ID`
strings (open items use a negative string). The return service uses the same canonical ID for
locked-line lookup, pricing, replay, stock/return rows and credit-note VAT allocation; it never
rounds an int8 through JavaScript `Number`. This is an application contract and adds no migration.

`10.167` adds explicit LINE marketing consent evidence, campaigns, recipient decisions and
append-only campaign events. One customer can enter at most one campaign per Bangkok month.
Approval rechecks opt-out and channel state; send claims are durable and uncertain attempts are
never blindly retried. `SENT_TO_PROVIDER` means provider acceptance only, not delivery. The
`BMS_RETENTION_SEND_ENABLED` flag is false by default in all Web compose profiles.
Consent version `marketing-v2` requires an exact staff-sent opt-in prompt and exact inbound
customer reply in the same linked LINE conversation, after provider acceptance of the prompt.
Earlier staff-asserted versions are ineligible for sending. Cohort outcome uses the same
completed POS allocation and refunded-payment cap as the sales report; pending and unverified
external refunds remain outside the known net figure.

All ten new tables have tenant ids, forced RLS, tenant policies and `bms_app` grants. The
event sequences grant `USAGE` and `SELECT` to `bms_app`. These migrations were syntax and RLS
checked on a synthetic disposable PostgreSQL schema; restored-schema and production rollout
are separate gates.

## Private UI journey reviews (`10.169`)

`bms_ui_journey_reviews` stores curated published manifests and revocation state;
`bms_ui_journey_assets` stores their private image/evidence bytes. These are platform-owned
artifacts, not tenant business rows. Only DB-verified platform admins may use the dedicated
service/routes; assets never use `/api/files` or `public/`. Publishing and revocation write a
tenant-scoped audit row in the same `beginTenantTx` transaction as the review change. The
25 MiB per-review limit bounds each PostgreSQL bytea bundle; the audit uses the platform
administrator's home tenant even during acting-tenant drill-down. Physical retention is not
automated yet, so rollout needs an operator retention policy. Migration presence is not approval
to publish real customer captures.
The stored manifest's `reviewer` is replaced with the authenticated publisher ID at publication;
the uploaded file cannot name an arbitrary reviewer as an authority.

## One-time POS pairing codes (`10.170`)

`bms_pos_pairing_codes` holds a SHA-256 hash of each short-lived pairing code (`code_hash`, 64 hex
characters, unique), never the code itself, with `tenant_id`, `device_id`, `created_by`,
`expires_at`, `consumed_at` and `revoked_at`. CHECKs keep expiry at most 30 minutes after creation
and forbid a row that is both consumed and revoked; a partial unique index allows one open code per
device. RLS is ENABLE + FORCE with the standard `bms.tenant_id` policy; `bms_app` gets SELECT,
INSERT and UPDATE (no DELETE: expired rows stay as evidence). Redeem looks up the tenant by hash
before entering the tenant transaction, then consumes the code and rotates
`bms_pos_devices.token_hash` in that transaction with its audit row. Not in schema-readiness: only
pairing reads the table, and it fails closed without it. Rollback: `DROP TABLE
bms_pos_pairing_codes` after reverting the code; device tokens are unaffected. See
[local-pos-server-lan.md](local-pos-server-lan.md) M2.
