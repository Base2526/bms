-- Explicit marketing consent and reviewable retention campaigns. No send is implied by a queued row.
CREATE UNIQUE INDEX IF NOT EXISTS bms_retention_cases_tenant_id_id_unique
  ON bms_retention_cases (tenant_id, id);
CREATE TABLE IF NOT EXISTS bms_retention_marketing_consents (
  tenant_id UUID NOT NULL REFERENCES bms_tenants(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL REFERENCES bms_customers(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel='line'),
  purpose TEXT NOT NULL DEFAULT 'MARKETING' CHECK (purpose='MARKETING'),
  status TEXT NOT NULL CHECK (status IN ('GRANTED','REVOKED')),
  evidence_ref TEXT NOT NULL,
  consent_version TEXT NOT NULL,
  recorded_by UUID REFERENCES users(id),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ,
  PRIMARY KEY (tenant_id, customer_id, channel),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES bms_customers(tenant_id, id)
);

CREATE TABLE IF NOT EXISTS bms_retention_campaigns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES bms_tenants(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 3 AND 120),
  period_key TEXT NOT NULL,
  message_body TEXT NOT NULL CHECK (char_length(message_body) BETWEEN 10 AND 900),
  channel TEXT NOT NULL DEFAULT 'line' CHECK (channel='line'),
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','APPROVED','PAUSED','COMPLETED')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  approved_by UUID REFERENCES users(id),
  approved_at TIMESTAMPTZ,
  max_recipients INTEGER NOT NULL CHECK (max_recipients BETWEEN 1 AND 100),
  created_by UUID NOT NULL REFERENCES users(id),
  request_key UUID NOT NULL,
  payload_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, request_key)
);

CREATE TABLE IF NOT EXISTS bms_retention_campaign_recipients (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES bms_tenants(id) ON DELETE CASCADE,
  campaign_id UUID NOT NULL,
  case_id UUID NOT NULL,
  customer_id UUID NOT NULL,
  period_key TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'line' CHECK (channel='line'),
  status TEXT NOT NULL DEFAULT 'ELIGIBLE' CHECK (status IN
    ('ELIGIBLE','SUPPRESSED','QUEUED','SENDING','SENT_TO_PROVIDER','FAILED','UNCERTAIN')),
  suppression_reason TEXT,
  provider_message_id TEXT,
  attempted_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, campaign_id, case_id),
  UNIQUE (tenant_id, customer_id, period_key),
  FOREIGN KEY (tenant_id, campaign_id) REFERENCES bms_retention_campaigns(tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES bms_customers(tenant_id, id),
  FOREIGN KEY (tenant_id, case_id) REFERENCES bms_retention_cases(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS bms_retention_campaign_recipients_queue_idx
  ON bms_retention_campaign_recipients (tenant_id, status, updated_at);

CREATE TABLE IF NOT EXISTS bms_retention_campaign_events (
  id BIGSERIAL PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES bms_tenants(id) ON DELETE CASCADE,
  campaign_id UUID NOT NULL,
  recipient_id UUID,
  event_type TEXT NOT NULL,
  actor TEXT NOT NULL,
  detail JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, campaign_id) REFERENCES bms_retention_campaigns(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS bms_retention_campaign_events_campaign_idx
  ON bms_retention_campaign_events (tenant_id, campaign_id, id);

DO $$ DECLARE table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['bms_retention_marketing_consents','bms_retention_campaigns',
    'bms_retention_campaign_recipients','bms_retention_campaign_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', table_name||'_tenant_isolation', table_name);
    EXECUTE format('CREATE POLICY %I ON %I USING (tenant_id = NULLIF(current_setting(''bms.tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''bms.tenant_id'', true), '''')::uuid)',
      table_name||'_tenant_isolation', table_name);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO bms_app', table_name);
  END LOOP;
END $$;
GRANT USAGE, SELECT ON SEQUENCE bms_retention_campaign_events_id_seq TO bms_app;
-- ROLLBACK: disable campaign worker, preserve consent/send history, then drop these tables after export.
