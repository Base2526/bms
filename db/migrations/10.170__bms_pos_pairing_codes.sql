-- =============================================================
-- 10.170 — One-time POS pairing codes (Local POS Server over LAN, milestone M2)
-- -------------------------------------------------------------
-- A pairing QR used to carry the device's long-lived bearer token. A photo of that QR was a
-- working credential forever. A pairing code is instead:
--   * short-lived (at most 30 minutes; the service issues 10),
--   * single use (consumed under a row lock in the same transaction that rotates the token),
--   * stored only as a SHA-256 hash, like bms_pos_devices.token_hash.
-- Issuing a code does not touch the device token; only redeeming it rotates the token, so an
-- already-paired register keeps working until the new one actually pairs.
--
-- Nothing reads this table on the sale path. Without it, only the new pairing-code button fails;
-- the existing token/link pairing keeps working.
-- See docs/architecture/local-pos-server-lan.md (M2).
-- =============================================================

CREATE TABLE IF NOT EXISTS bms_pos_pairing_codes (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    UUID NOT NULL REFERENCES bms_tenants(id) ON DELETE CASCADE,
  device_id    UUID NOT NULL REFERENCES bms_pos_devices(id) ON DELETE CASCADE,
  code_hash    TEXT NOT NULL UNIQUE CHECK (code_hash ~ '^[0-9a-f]{64}$'),
  created_by   TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ NOT NULL,
  consumed_at  TIMESTAMPTZ,
  revoked_at   TIMESTAMPTZ,
  CONSTRAINT bms_pos_pairing_codes_expiry_window
    CHECK (expires_at > created_at AND expires_at <= created_at + interval '30 minutes'),
  CONSTRAINT bms_pos_pairing_codes_single_outcome
    CHECK (consumed_at IS NULL OR revoked_at IS NULL)
);

-- At most one usable code per device: issuing a new one revokes the previous one in the same
-- transaction, and this index makes a concurrent second issue fail instead of leaving two.
CREATE UNIQUE INDEX IF NOT EXISTS uq_bms_pos_pairing_codes_open_per_device
  ON bms_pos_pairing_codes (tenant_id, device_id)
  WHERE consumed_at IS NULL AND revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_bms_pos_pairing_codes_expiry
  ON bms_pos_pairing_codes (expires_at)
  WHERE consumed_at IS NULL AND revoked_at IS NULL;

-- RLS (copy 4.2 / 7.87). Redeeming happens before the device knows its tenant: the lookup by
-- code hash runs without bms.tenant_id, exactly like authenticatePosDevice(); the write then
-- runs inside beginTenantTx() for the tenant that owns the code.
ALTER TABLE bms_pos_pairing_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE bms_pos_pairing_codes FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS bms_pos_pairing_codes_tenant_isolation ON bms_pos_pairing_codes;
CREATE POLICY bms_pos_pairing_codes_tenant_isolation ON bms_pos_pairing_codes
  USING (tenant_id = COALESCE(NULLIF(current_setting('bms.tenant_id', true), '')::uuid, tenant_id))
  WITH CHECK (tenant_id = COALESCE(NULLIF(current_setting('bms.tenant_id', true), '')::uuid, tenant_id));

-- No DELETE: consumed/revoked rows are the pairing history next to the audit log.
GRANT SELECT, INSERT, UPDATE ON bms_pos_pairing_codes TO bms_app;

-- ROLLBACK (after the code that issues pairing codes is rolled back):
-- DROP TABLE IF EXISTS bms_pos_pairing_codes;
