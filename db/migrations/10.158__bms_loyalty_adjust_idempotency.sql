-- Exact replay for staff point adjustments. Result is committed with the ledger and audit.
BEGIN;

CREATE TABLE IF NOT EXISTS bms_loyalty_adjust_idempotency (
  tenant_id UUID NOT NULL REFERENCES bms_tenants(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL CHECK (length(idempotency_key) BETWEEN 8 AND 200),
  request_hash TEXT NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  -- Historical request identity survives a later customer merge/delete.
  customer_id UUID NOT NULL,
  balance_after INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, idempotency_key)
);

ALTER TABLE bms_loyalty_adjust_idempotency ENABLE ROW LEVEL SECURITY;
ALTER TABLE bms_loyalty_adjust_idempotency FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS bms_loyalty_adjust_idempotency_tenant ON bms_loyalty_adjust_idempotency;
CREATE POLICY bms_loyalty_adjust_idempotency_tenant ON bms_loyalty_adjust_idempotency
  USING (tenant_id = NULLIF(current_setting('bms.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('bms.tenant_id', true), '')::uuid);

GRANT SELECT, INSERT ON bms_loyalty_adjust_idempotency TO bms_app;
COMMIT;

-- ROLLBACK (after stopping code that reads/writes the table):
-- DROP TABLE IF EXISTS bms_loyalty_adjust_idempotency;
