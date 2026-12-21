BEGIN;
-- Payroll & OT (gross earnings preview). Planned rosters (10.93) stay planning evidence:
-- only CONFIRMED time entries are paid, and a confirmed entry is a separate row that a
-- different person confirmed. Runs never post to expenses, payments, cash drawers,
-- withholding tax, social security or the ledger; an APPROVED run is a reviewed
-- calculation snapshot for export, not a payslip or a bank transfer.

-- Configurable wage rules. Seeded defaults do not exist: a shop must create a rule set
-- and a responsible person must approve it (with a review note) before any run uses it.
CREATE TABLE IF NOT EXISTS bms_payroll_rule_sets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES bms_tenants(id) ON DELETE CASCADE,
  version integer NOT NULL CHECK (version > 0),
  title text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 120),
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','APPROVED','RETIRED')),
  standard_minutes_per_day integer NOT NULL CHECK (standard_minutes_per_day BETWEEN 60 AND 720),
  monthly_divisor_days integer NOT NULL CHECK (monthly_divisor_days BETWEEN 20 AND 31),
  workday_ot_bps integer NOT NULL CHECK (workday_ot_bps BETWEEN 10000 AND 50000),
  holiday_work_monthly_bps integer NOT NULL CHECK (holiday_work_monthly_bps BETWEEN 0 AND 50000),
  holiday_work_daily_bps integer NOT NULL CHECK (holiday_work_daily_bps BETWEEN 10000 AND 50000),
  holiday_ot_bps integer NOT NULL CHECK (holiday_ot_bps BETWEEN 10000 AND 50000),
  ot_requires_approval boolean NOT NULL DEFAULT true,
  require_second_approver boolean NOT NULL DEFAULT true,
  source_note text NOT NULL CHECK (char_length(source_note) BETWEEN 3 AND 500),
  review_note text CHECK (review_note IS NULL OR char_length(review_note) BETWEEN 3 AND 500),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  approved_by uuid REFERENCES users(id),
  approved_at timestamptz,
  retired_at timestamptz,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, version),
  CHECK ((status = 'DRAFT') = (approved_at IS NULL)),
  CHECK (status = 'DRAFT' OR (approved_by IS NOT NULL AND review_note IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS bms_payroll_rule_sets_one_approved
  ON bms_payroll_rule_sets (tenant_id) WHERE status = 'APPROVED';

-- Append-only rate history per employee. The active rate is the latest effective_from.
CREATE TABLE IF NOT EXISTS bms_payroll_employee_rates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES bms_tenants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id),
  location_id uuid NOT NULL,
  pay_basis text NOT NULL CHECK (pay_basis IN ('DAILY','MONTHLY')),
  rate_minor numeric(20,0) NOT NULL CHECK (rate_minor > 0 AND rate_minor <= 99999999999),
  effective_from date NOT NULL,
  note text CHECK (note IS NULL OR char_length(note) <= 300),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, user_id, effective_from),
  FOREIGN KEY (tenant_id, location_id) REFERENCES bms_locations(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS bms_payroll_employee_rates_lookup
  ON bms_payroll_employee_rates (tenant_id, user_id, effective_from DESC);

-- Shop holiday calendar (public holidays and shop-declared paid holidays). A NULL
-- location means every branch. Weekly rest days are marked on the time entry instead.
CREATE TABLE IF NOT EXISTS bms_payroll_holidays (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES bms_tenants(id) ON DELETE CASCADE,
  location_id uuid,
  holiday_date date NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 120),
  removed_at timestamptz,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, location_id) REFERENCES bms_locations(tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS bms_payroll_holidays_active_day
  ON bms_payroll_holidays (tenant_id, holiday_date, COALESCE(location_id, '00000000-0000-0000-0000-000000000000'::uuid))
  WHERE removed_at IS NULL;

-- Work evidence. RECORDED is a claim; CONFIRMED is reviewed by someone other than the
-- employee. A roster can seed at most one live entry but never confirms it.
CREATE TABLE IF NOT EXISTS bms_payroll_time_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES bms_tenants(id) ON DELETE CASCADE,
  location_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id),
  work_date date NOT NULL,
  started_at timestamptz NOT NULL,
  ended_at timestamptz NOT NULL,
  break_minutes integer NOT NULL DEFAULT 0 CHECK (break_minutes BETWEEN 0 AND 720),
  day_type text NOT NULL CHECK (day_type IN ('WORKDAY','HOLIDAY')),
  ot_approved boolean NOT NULL DEFAULT false,
  source text NOT NULL CHECK (source IN ('MANUAL','ROSTER')),
  roster_id uuid,
  status text NOT NULL DEFAULT 'RECORDED' CHECK (status IN ('RECORDED','CONFIRMED','VOID')),
  note text CHECK (note IS NULL OR char_length(note) <= 300),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  recorded_by uuid NOT NULL REFERENCES users(id),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  confirmed_by uuid REFERENCES users(id),
  confirmed_at timestamptz,
  void_reason text CHECK (void_reason IS NULL OR char_length(void_reason) BETWEEN 3 AND 300),
  voided_by uuid REFERENCES users(id),
  voided_at timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, location_id) REFERENCES bms_locations(tenant_id, id),
  FOREIGN KEY (tenant_id, roster_id) REFERENCES bms_operation_rosters(tenant_id, id),
  CHECK (ended_at > started_at AND ended_at <= started_at + interval '24 hours'),
  CHECK ((source = 'ROSTER') = (roster_id IS NOT NULL)),
  CHECK (status <> 'CONFIRMED' OR (confirmed_by IS NOT NULL AND confirmed_at IS NOT NULL AND confirmed_by <> user_id)),
  CHECK (status <> 'VOID' OR (void_reason IS NOT NULL AND voided_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS bms_payroll_time_entries_period
  ON bms_payroll_time_entries (tenant_id, work_date, location_id) WHERE status <> 'VOID';
CREATE UNIQUE INDEX IF NOT EXISTS bms_payroll_time_entries_roster_live
  ON bms_payroll_time_entries (tenant_id, roster_id) WHERE roster_id IS NOT NULL AND status <> 'VOID';

-- One calendar month per run. location_id NULL = every branch. DRAFT is recomputable;
-- APPROVED freezes the snapshot; VOID keeps the evidence with a reason.
CREATE TABLE IF NOT EXISTS bms_payroll_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES bms_tenants(id) ON DELETE CASCADE,
  location_id uuid,
  period_month text NOT NULL CHECK (period_month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  rule_set_id uuid NOT NULL,
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','APPROVED','VOID')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  input_fingerprint text NOT NULL CHECK (input_fingerprint ~ '^[0-9a-f]{64}$'),
  result_snapshot jsonb NOT NULL CHECK (jsonb_typeof(result_snapshot) = 'object'),
  gross_minor numeric(20,0) NOT NULL CHECK (gross_minor >= 0),
  blocking_issue_count integer NOT NULL DEFAULT 0 CHECK (blocking_issue_count >= 0),
  request_key uuid NOT NULL,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  approved_by uuid REFERENCES users(id),
  approved_at timestamptz,
  approval_note text CHECK (approval_note IS NULL OR char_length(approval_note) BETWEEN 3 AND 500),
  void_reason text CHECK (void_reason IS NULL OR char_length(void_reason) BETWEEN 3 AND 300),
  voided_by uuid REFERENCES users(id),
  voided_at timestamptz,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, request_key),
  FOREIGN KEY (tenant_id, location_id) REFERENCES bms_locations(tenant_id, id),
  FOREIGN KEY (tenant_id, rule_set_id) REFERENCES bms_payroll_rule_sets(tenant_id, id),
  CHECK (status <> 'APPROVED' OR (approved_by IS NOT NULL AND approved_at IS NOT NULL AND blocking_issue_count = 0)),
  CHECK (status <> 'VOID' OR (void_reason IS NOT NULL AND voided_at IS NOT NULL))
);
-- One live (DRAFT/APPROVED) run per branch scope and month.
CREATE UNIQUE INDEX IF NOT EXISTS bms_payroll_runs_live_scope
  ON bms_payroll_runs (tenant_id, period_month, COALESCE(location_id, '00000000-0000-0000-0000-000000000000'::uuid))
  WHERE status <> 'VOID';

CREATE TABLE IF NOT EXISTS bms_payroll_run_lines (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES bms_tenants(id) ON DELETE CASCADE,
  run_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id),
  location_id uuid,
  pay_basis text CHECK (pay_basis IS NULL OR pay_basis IN ('DAILY','MONTHLY')),
  rate_minor numeric(20,0),
  regular_minutes integer NOT NULL DEFAULT 0,
  workday_ot_minutes integer NOT NULL DEFAULT 0,
  holiday_minutes integer NOT NULL DEFAULT 0,
  holiday_ot_minutes integer NOT NULL DEFAULT 0,
  unapproved_ot_minutes integer NOT NULL DEFAULT 0,
  base_minor numeric(20,0),
  workday_ot_minor numeric(20,0),
  holiday_minor numeric(20,0),
  holiday_ot_minor numeric(20,0),
  gross_minor numeric(20,0),
  issues text[] NOT NULL DEFAULT '{}',
  FOREIGN KEY (tenant_id, run_id) REFERENCES bms_payroll_runs(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS bms_payroll_run_lines_run ON bms_payroll_run_lines (tenant_id, run_id, id);

CREATE TABLE IF NOT EXISTS bms_payroll_events (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES bms_tenants(id) ON DELETE CASCADE,
  subject_kind text NOT NULL CHECK (subject_kind IN ('RULE_SET','RATE','HOLIDAY','TIME_ENTRY','RUN')),
  subject_id uuid NOT NULL,
  event_type text NOT NULL,
  actor uuid NOT NULL REFERENCES users(id),
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS bms_payroll_events_subject ON bms_payroll_events (tenant_id, subject_kind, subject_id, id);

DO $$ DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['bms_payroll_rule_sets','bms_payroll_employee_rates','bms_payroll_holidays',
    'bms_payroll_time_entries','bms_payroll_runs','bms_payroll_run_lines','bms_payroll_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = NULLIF(current_setting(''bms.tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''bms.tenant_id'', true), '''')::uuid)', t);
    EXECUTE format('GRANT SELECT, INSERT ON %I TO bms_app', t);
    EXECUTE format('REVOKE UPDATE, DELETE ON %I FROM bms_app', t);
  END LOOP;
END $$;
-- Mutable state columns only. Rates and events are append-only.
GRANT UPDATE (status, review_note, approved_by, approved_at, retired_at) ON bms_payroll_rule_sets TO bms_app;
GRANT UPDATE (removed_at) ON bms_payroll_holidays TO bms_app;
GRANT UPDATE (started_at, ended_at, break_minutes, day_type, ot_approved, status, note, version,
  confirmed_by, confirmed_at, void_reason, voided_by, voided_at) ON bms_payroll_time_entries TO bms_app;
GRANT UPDATE (rule_set_id, currency, status, version, input_fingerprint, result_snapshot, gross_minor, blocking_issue_count, updated_at,
  approved_by, approved_at, approval_note, void_reason, voided_by, voided_at) ON bms_payroll_runs TO bms_app;
-- A DRAFT run replaces its lines when recomputed.
GRANT DELETE ON bms_payroll_run_lines TO bms_app;
GRANT USAGE, SELECT ON SEQUENCE bms_payroll_run_lines_id_seq TO bms_app;
GRANT USAGE, SELECT ON SEQUENCE bms_payroll_events_id_seq TO bms_app;

-- Salary data is sensitive: no role is seeded. Administrator (super role) has every
-- permission; grant payroll.view / payroll.manage / payroll.approve to other roles
-- per shop on /admin/permissions.
COMMIT;
-- ROLLBACK: hide /admin/payroll and revoke payroll.* first. Export approved runs that
-- must be retained, then DROP the bms_payroll_* tables in reverse dependency order.
-- No POS, cash drawer, expense, stock, tax or realtime object references these tables.
