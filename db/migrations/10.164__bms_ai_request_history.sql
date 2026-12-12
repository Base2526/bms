-- Per-request owner evidence. Text is redacted before insert; this is separate from
-- bms_audit_log and never changes the existing usage/credit accounting authority.
-- Rollback: stop history readers/writers and retention job, then DROP TABLE.
CREATE TABLE IF NOT EXISTS bms_ai_request_history (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES bms_tenants(id) ON DELETE CASCADE,
  actor_user_id UUID,
  surface TEXT NOT NULL CHECK (surface IN ('staff','customer')),
  feature TEXT NOT NULL,
  channel TEXT,
  request_text TEXT NOT NULL,
  reply_text TEXT,
  request_capture TEXT NOT NULL CHECK (request_capture IN ('REDACTED','TRUNCATED','COMPLETE','OMITTED')),
  reply_capture TEXT NOT NULL DEFAULT 'OMITTED'
    CHECK (reply_capture IN ('REDACTED','TRUNCATED','COMPLETE','OMITTED')),
  status TEXT NOT NULL DEFAULT 'STARTED' CHECK (status IN
    ('STARTED','SUCCESS','CLARIFICATION','DENIED','TOOL_FAILED','PROVIDER_FAILED','FALLBACK','UNVERIFIED')),
  tool_trace JSONB NOT NULL DEFAULT '[]'::jsonb,
  proposal_state TEXT CHECK (proposal_state IN ('PENDING','CONFIRMED','SENT','UNKNOWN','DISMISSED')),
  proposal_file_id BIGINT,
  source_conversation_id TEXT,
  source_message_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '90 days'),
  CHECK (jsonb_typeof(tool_trace) = 'array')
);

CREATE INDEX IF NOT EXISTS idx_bms_ai_request_history_tenant_time
  ON bms_ai_request_history (tenant_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_bms_ai_request_history_tenant_actor
  ON bms_ai_request_history (tenant_id, actor_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bms_ai_request_history_expires
  ON bms_ai_request_history (expires_at);
CREATE INDEX IF NOT EXISTS idx_bms_ai_usage_events_request_id
  ON bms_ai_usage_events (tenant_id, (meta->>'request_id'))
  WHERE meta ? 'request_id';

ALTER TABLE bms_ai_request_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE bms_ai_request_history FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS bms_ai_request_history_tenant ON bms_ai_request_history;
CREATE POLICY bms_ai_request_history_tenant ON bms_ai_request_history
  USING (tenant_id = NULLIF(current_setting('bms.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('bms.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON bms_ai_request_history TO bms_app;
