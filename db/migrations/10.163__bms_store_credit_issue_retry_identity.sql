-- Bind each store-credit issue retry key to one exact request, including an explicitly chosen code.
-- Rollback: stop issue traffic, deploy the previous service, then drop the index and columns.
-- Existing cards retain NULL identity; the service can claim a matching legacy derived-code replay.
ALTER TABLE bms_store_credits
  ADD COLUMN IF NOT EXISTS issue_request_key_hash TEXT,
  ADD COLUMN IF NOT EXISTS issue_request_hash TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS uq_bms_store_credits_issue_request_key
  ON bms_store_credits (tenant_id, issue_request_key_hash)
  WHERE issue_request_key_hash IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'bms_store_credit_issue_request_identity_check'
      AND conrelid = 'bms_store_credits'::regclass
  ) THEN
    ALTER TABLE bms_store_credits
      ADD CONSTRAINT bms_store_credit_issue_request_identity_check
      CHECK ((issue_request_key_hash IS NULL) = (issue_request_hash IS NULL));
  END IF;
END $$;
