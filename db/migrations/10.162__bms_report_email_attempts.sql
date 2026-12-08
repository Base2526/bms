-- One outbound attempt per generated file and recipient. A provider error can mean
-- that delivery happened before the connection failed, so UNKNOWN is never retried
-- automatically. An operator may create a fresh report after checking the mail log.
CREATE TABLE IF NOT EXISTS bms_report_email_attempts (
  tenant_id UUID NOT NULL REFERENCES bms_tenants(id) ON DELETE CASCADE,
  file_id INTEGER NOT NULL,
  recipient_hash CHAR(64) NOT NULL,
  status TEXT NOT NULL DEFAULT 'CLAIMED'
    CHECK (status IN ('CLAIMED', 'SENT', 'UNKNOWN')),
  requested_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ,
  PRIMARY KEY (tenant_id, file_id, recipient_hash)
);

ALTER TABLE bms_report_email_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE bms_report_email_attempts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS bms_report_email_attempts_tenant_isolation ON bms_report_email_attempts;
CREATE POLICY bms_report_email_attempts_tenant_isolation ON bms_report_email_attempts
  USING (tenant_id = NULLIF(current_setting('bms.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('bms.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE ON bms_report_email_attempts TO bms_app;
