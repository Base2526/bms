-- 10.180: a pay rate entered by mistake can be voided while its month is still open.
-- 10.174 kept one rate per person and date for ever, so a wrong amount could be neither
-- replaced on the same date nor followed by another one in the same month.
-- Additive and safe to run twice. No row changes; every existing rate stays live.
-- BEFORE (read-only): SELECT count(*) FROM bms_payroll_employee_rates;
BEGIN;
ALTER TABLE bms_payroll_employee_rates
  ADD COLUMN IF NOT EXISTS voided_at timestamptz,
  ADD COLUMN IF NOT EXISTS voided_by uuid REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS void_reason text;

DO $$ DECLARE old_name text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'bms_payroll_employee_rates'::regclass
      AND conname = 'bms_payroll_rates_void_complete') THEN
    ALTER TABLE bms_payroll_employee_rates ADD CONSTRAINT bms_payroll_rates_void_complete
      CHECK ((voided_at IS NULL AND voided_by IS NULL AND void_reason IS NULL)
        OR (voided_at IS NOT NULL AND voided_by IS NOT NULL AND char_length(void_reason) BETWEEN 3 AND 300));
  END IF;
  -- The live-only index comes first, so there is no moment without a uniqueness rule.
  CREATE UNIQUE INDEX IF NOT EXISTS bms_payroll_employee_rates_live_day
    ON bms_payroll_employee_rates (tenant_id, user_id, effective_from) WHERE voided_at IS NULL;
  FOR old_name IN SELECT conname FROM pg_constraint WHERE conrelid = 'bms_payroll_employee_rates'::regclass
      AND contype = 'u' AND pg_get_constraintdef(oid) = 'UNIQUE (tenant_id, user_id, effective_from)' LOOP
    EXECUTE format('ALTER TABLE bms_payroll_employee_rates DROP CONSTRAINT %I', old_name);
  END LOOP;
END $$;
-- Amount, person and date stay append-only.
GRANT UPDATE (voided_at, voided_by, void_reason) ON bms_payroll_employee_rates TO bms_app;
COMMIT;
-- VERIFY (read-only): SELECT count(*) FILTER (WHERE voided_at IS NULL) live, count(*) FROM bms_payroll_employee_rates;
-- ROLLBACK: deploy the previous web build. It would read voided rates as live, so first list them with
--   SELECT id, user_id, effective_from FROM bms_payroll_employee_rates WHERE voided_at IS NOT NULL;
--   and keep payroll closed until they are dealt with. Leave the columns in place: they are the audit trail.
