-- 10.179 Business module access is opt-in and separate from display preferences and RBAC.
-- No tenant is enrolled by this migration. No existing business data, role grant or branch changes.

CREATE TABLE IF NOT EXISTS bms_tenant_module_entitlements (
  tenant_id UUID PRIMARY KEY REFERENCES bms_tenants(id) ON DELETE CASCADE,
  modules TEXT[] NOT NULL DEFAULT '{}',
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'bms_tenant_module_entitlements'::regclass
                 AND conname = 'bms_tenant_module_entitlements_known') THEN
    ALTER TABLE bms_tenant_module_entitlements ADD CONSTRAINT bms_tenant_module_entitlements_known
      CHECK (modules <@ ARRAY['PROCUREMENT','INSIGHTS','POS','ORDERS','CRM','PRODUCTION']::text[]);
  END IF;
END $$;

ALTER TABLE bms_tenant_module_entitlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE bms_tenant_module_entitlements FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS bms_tenant_module_entitlements_tenant_isolation ON bms_tenant_module_entitlements;
CREATE POLICY bms_tenant_module_entitlements_tenant_isolation ON bms_tenant_module_entitlements
  USING (tenant_id = NULLIF(current_setting('bms.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('bms.tenant_id', true), '')::uuid);
REVOKE ALL ON bms_tenant_module_entitlements FROM bms_app;
GRANT SELECT, INSERT ON bms_tenant_module_entitlements TO bms_app;
GRANT UPDATE (modules, updated_by, updated_at) ON bms_tenant_module_entitlements TO bms_app;

-- Only newly provisioned Retail Local shops receive this profile. Existing Local installations
-- keep their current branch behavior; absence of a row never changes an existing tenant.
CREATE TABLE IF NOT EXISTS bms_tenant_deployment_profiles (
  tenant_id UUID PRIMARY KEY REFERENCES bms_tenants(id) ON DELETE CASCADE,
  deployment_mode TEXT NOT NULL,
  branch_policy TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'bms_tenant_deployment_profiles'::regclass
                 AND conname = 'bms_tenant_deployment_profiles_mode_check') THEN
    ALTER TABLE bms_tenant_deployment_profiles ADD CONSTRAINT bms_tenant_deployment_profiles_mode_check
      CHECK (deployment_mode IN ('ONLINE_CLOUD','OFFLINE_LOCAL'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'bms_tenant_deployment_profiles'::regclass
                 AND conname = 'bms_tenant_deployment_profiles_branch_check') THEN
    ALTER TABLE bms_tenant_deployment_profiles ADD CONSTRAINT bms_tenant_deployment_profiles_branch_check
      CHECK (branch_policy IN ('MULTI_BRANCH','SINGLE_MAIN'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'bms_tenant_deployment_profiles'::regclass
                 AND conname = 'bms_tenant_deployment_profiles_check') THEN
    ALTER TABLE bms_tenant_deployment_profiles ADD CONSTRAINT bms_tenant_deployment_profiles_check
      CHECK ((deployment_mode = 'OFFLINE_LOCAL' AND branch_policy = 'SINGLE_MAIN')
          OR (deployment_mode = 'ONLINE_CLOUD' AND branch_policy = 'MULTI_BRANCH'));
  END IF;
END $$;

ALTER TABLE bms_tenant_deployment_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE bms_tenant_deployment_profiles FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS bms_tenant_deployment_profiles_tenant_isolation ON bms_tenant_deployment_profiles;
CREATE POLICY bms_tenant_deployment_profiles_tenant_isolation ON bms_tenant_deployment_profiles
  USING (tenant_id = NULLIF(current_setting('bms.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('bms.tenant_id', true), '')::uuid);
REVOKE ALL ON bms_tenant_deployment_profiles FROM bms_app;
GRANT SELECT ON bms_tenant_deployment_profiles TO bms_app;
GRANT INSERT (tenant_id, deployment_mode, branch_policy) ON bms_tenant_deployment_profiles TO bms_app;

-- ROLLBACK: deploy the previous application first. Then remove only the new profile/entitlement
-- metadata after confirming no tenant enrolled under 10.179. This migration never changes stock,
-- order, payment, product, customer or permission rows. Keep profiles while an installation uses
-- the single-MAIN branch contract; do not remove them as routine cleanup.
