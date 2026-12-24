-- 10.184: a campaign draft nobody approved can be cancelled, which frees its customers for another
-- campaign in the same month. 10.167 gave every customer one place per month, and a draft kept that
-- place for ever. Cancelled rows stay as evidence; they only stop holding the place.
-- Safe to run twice. No row changes. It rebuilds one small unique index and two CHECK constraints.
-- BEFORE (read-only): SELECT status, count(*) FROM bms_retention_campaigns GROUP BY 1;
BEGIN;
DO $$ DECLARE old_name text;
BEGIN
  ALTER TABLE bms_retention_campaigns DROP CONSTRAINT IF EXISTS bms_retention_campaigns_status_check;
  ALTER TABLE bms_retention_campaigns ADD CONSTRAINT bms_retention_campaigns_status_check
    CHECK (status IN ('DRAFT','APPROVED','PAUSED','COMPLETED','CANCELLED'));
  ALTER TABLE bms_retention_campaign_recipients DROP CONSTRAINT IF EXISTS bms_retention_campaign_recipients_status_check;
  ALTER TABLE bms_retention_campaign_recipients ADD CONSTRAINT bms_retention_campaign_recipients_status_check
    CHECK (status IN ('ELIGIBLE','SUPPRESSED','QUEUED','SENDING','SENT_TO_PROVIDER','FAILED','UNCERTAIN','CANCELLED'));
  -- The new index comes first, so there is no moment without a one-place-per-month rule.
  CREATE UNIQUE INDEX IF NOT EXISTS bms_retention_campaign_recipients_live_month
    ON bms_retention_campaign_recipients (tenant_id, customer_id, period_key) WHERE status <> 'CANCELLED';
  FOR old_name IN SELECT conname FROM pg_constraint WHERE conrelid = 'bms_retention_campaign_recipients'::regclass
      AND contype = 'u' AND pg_get_constraintdef(oid) = 'UNIQUE (tenant_id, customer_id, period_key)' LOOP
    EXECUTE format('ALTER TABLE bms_retention_campaign_recipients DROP CONSTRAINT %I', old_name);
  END LOOP;
END $$;
COMMIT;
-- VERIFY (read-only): SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint
--   WHERE conrelid = 'bms_retention_campaign_recipients'::regclass;
-- ROLLBACK: deploy the previous web build and leave the database as it is. The old build shows a cancelled
--   campaign with its raw status and keeps treating its customers as already in a campaign this month.
