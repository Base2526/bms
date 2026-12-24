-- 10.181 Order status emails are queued in the same transaction as the status change.
-- One row per transition: the same status reached again by a later transaction is a new row, and
-- the same status queued twice inside one transaction is one row (transitioned_at is now(), the
-- transaction clock). No recipient or message text is stored: both are read when sending, so a
-- corrected address is used and an erased customer is not written to. No existing row changes.

CREATE TABLE IF NOT EXISTS bms_order_status_emails (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES bms_tenants(id) ON DELETE CASCADE,
  order_id UUID NOT NULL,
  status_key TEXT NOT NULL
    CHECK (status_key IN ('paid','packing','ready','shipped','completed','cancelled','returned')),
  transitioned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- clock_timestamp() while the order row is locked, so it follows the real order of transitions
  -- even when an older transaction waited for a newer one.
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  -- UNKNOWN: the provider may have accepted the message. It is never sent again automatically.
  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING','SENDING','SENT','FAILED','UNKNOWN','SKIPPED')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 20),
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  error_code TEXT CHECK (length(error_code) <= 60),
  provider_message_id TEXT CHECK (length(provider_message_id) <= 300),
  UNIQUE (tenant_id, order_id, status_key, transitioned_at),
  FOREIGN KEY (tenant_id, order_id) REFERENCES bms_orders(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_bms_order_status_emails_open
  ON bms_order_status_emails (tenant_id, next_attempt_at) WHERE status IN ('PENDING','SENDING');
CREATE INDEX IF NOT EXISTS idx_bms_order_status_emails_order
  ON bms_order_status_emails (tenant_id, order_id, created_at);

ALTER TABLE bms_order_status_emails ENABLE ROW LEVEL SECURITY;
ALTER TABLE bms_order_status_emails FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS bms_order_status_emails_tenant_isolation ON bms_order_status_emails;
CREATE POLICY bms_order_status_emails_tenant_isolation ON bms_order_status_emails
  USING (tenant_id = NULLIF(current_setting('bms.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('bms.tenant_id', true), '')::uuid);
REVOKE ALL ON bms_order_status_emails FROM bms_app;
GRANT SELECT ON bms_order_status_emails TO bms_app;
GRANT INSERT (tenant_id, order_id, status_key) ON bms_order_status_emails TO bms_app;
GRANT UPDATE (status, attempts, next_attempt_at, started_at, finished_at, error_code, provider_message_id)
  ON bms_order_status_emails TO bms_app;

-- ROLLBACK: deploy the previous application first, then DROP TABLE bms_order_status_emails.
-- Queued messages that were not sent are lost; no order, payment or stock row is affected.
