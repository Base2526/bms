-- New POS-entered restaurant lines receive explicit source evidence. Existing
-- lines stay unknown: added_by also names the operator who accepted QR/Kiosk.
BEGIN;
-- This describes how a non-restaurant order entered the system. It does not
-- replace channel, settlement surface, or per-line restaurant provenance.
CREATE TABLE IF NOT EXISTS bms_order_entry_origins (
  tenant_id UUID NOT NULL,
  order_id UUID NOT NULL,
  entry_origin TEXT NOT NULL CHECK (entry_origin IN
    ('POS_STAFF','ONLINE_CUSTOMER','ONLINE_PROVIDER','ONLINE_REQUEST','STAFF_BACKOFFICE')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, order_id),
  FOREIGN KEY (tenant_id, order_id) REFERENCES bms_orders(tenant_id, id) ON DELETE CASCADE
);
ALTER TABLE bms_order_entry_origins ENABLE ROW LEVEL SECURITY;
ALTER TABLE bms_order_entry_origins FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS bms_order_entry_origins_tenant ON bms_order_entry_origins;
CREATE POLICY bms_order_entry_origins_tenant ON bms_order_entry_origins
  USING (tenant_id = NULLIF(current_setting('bms.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('bms.tenant_id', true), '')::uuid);
REVOKE ALL ON bms_order_entry_origins FROM PUBLIC, bms_app;
GRANT SELECT, INSERT ON bms_order_entry_origins TO bms_app;
COMMENT ON TABLE bms_order_entry_origins IS
  'Append-only entry evidence for a whole non-restaurant order; not a replacement for channel or per-line restaurant source.';

CREATE TABLE IF NOT EXISTS bms_restaurant_staff_item_origins (
  tenant_id UUID NOT NULL,
  check_item_id UUID NOT NULL,
  actor_id UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, check_item_id),
  FOREIGN KEY (tenant_id, check_item_id)
    REFERENCES bms_restaurant_check_items(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (actor_id) REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_bms_restaurant_staff_item_origins_actor
  ON bms_restaurant_staff_item_origins (tenant_id, actor_id, created_at DESC);
ALTER TABLE bms_restaurant_staff_item_origins ENABLE ROW LEVEL SECURITY;
ALTER TABLE bms_restaurant_staff_item_origins FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS bms_restaurant_staff_item_origins_tenant ON bms_restaurant_staff_item_origins;
CREATE POLICY bms_restaurant_staff_item_origins_tenant ON bms_restaurant_staff_item_origins
  USING (tenant_id = NULLIF(current_setting('bms.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('bms.tenant_id', true), '')::uuid);
REVOKE ALL ON bms_restaurant_staff_item_origins FROM PUBLIC, bms_app;
GRANT SELECT, INSERT ON bms_restaurant_staff_item_origins TO bms_app;
COMMENT ON TABLE bms_restaurant_staff_item_origins IS
  'Append-only evidence for check items entered directly by POS staff. Absence is unknown, never proof of another source.';

-- Existing QR accepted_check_item_id is mutable. Freeze future QR acceptance
-- identities in the same POS transaction; do not infer older links from it.
CREATE UNIQUE INDEX IF NOT EXISTS uq_bms_restaurant_qr_items_origin_fk
  ON bms_restaurant_qr_submission_items (tenant_id, submission_id, id);
CREATE TABLE IF NOT EXISTS bms_restaurant_qr_item_origins (
  tenant_id UUID NOT NULL,
  submission_id UUID NOT NULL,
  submission_item_id UUID NOT NULL,
  check_item_id UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, submission_item_id),
  UNIQUE (tenant_id, check_item_id),
  FOREIGN KEY (tenant_id, submission_id)
    REFERENCES bms_restaurant_qr_submissions(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, submission_id, submission_item_id)
    REFERENCES bms_restaurant_qr_submission_items(tenant_id, submission_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, check_item_id)
    REFERENCES bms_restaurant_check_items(tenant_id, id) ON DELETE CASCADE
);
ALTER TABLE bms_restaurant_qr_item_origins ENABLE ROW LEVEL SECURITY;
ALTER TABLE bms_restaurant_qr_item_origins FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS bms_restaurant_qr_item_origins_tenant ON bms_restaurant_qr_item_origins;
CREATE POLICY bms_restaurant_qr_item_origins_tenant ON bms_restaurant_qr_item_origins
  USING (tenant_id = NULLIF(current_setting('bms.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('bms.tenant_id', true), '')::uuid);
REVOKE ALL ON bms_restaurant_qr_item_origins FROM PUBLIC, bms_app;
GRANT SELECT, INSERT ON bms_restaurant_qr_item_origins TO bms_app;
COMMENT ON TABLE bms_restaurant_qr_item_origins IS
  'Append-only QR submission-item to accepted check-item evidence for new acceptances only.';

CREATE OR REPLACE FUNCTION bms_restaurant_check_item_origin(p_tenant_id uuid, p_item_id uuid)
RETURNS text
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = public
AS $$
  SELECT CASE
    WHEN (marks.kiosk::int + marks.staff::int + marks.online::int) <> 1 THEN 'UNKNOWN'
    WHEN marks.kiosk THEN 'KIOSK'
    WHEN marks.staff THEN 'POS_STAFF'
    ELSE 'ONLINE_QR' END
  FROM (SELECT
    EXISTS (
      SELECT 1 FROM bms_restaurant_kiosk_submission_items km
      JOIN bms_restaurant_kiosk_submissions ks
        ON ks.tenant_id=km.tenant_id AND ks.id=km.submission_id
       AND ks.location_id=km.location_id AND ks.status='ACCEPTED'
      WHERE km.tenant_id=p_tenant_id AND km.check_item_id=p_item_id
    ) AS kiosk,
    EXISTS (
      SELECT 1 FROM bms_restaurant_staff_item_origins sm
      WHERE sm.tenant_id=p_tenant_id AND sm.check_item_id=p_item_id
    ) AS staff,
    EXISTS (
      SELECT 1 FROM bms_restaurant_qr_item_origins qm
      JOIN bms_restaurant_qr_submissions qs
        ON qs.tenant_id=qm.tenant_id AND qs.id=qm.submission_id AND qs.status='ACCEPTED'
      WHERE qm.tenant_id=p_tenant_id AND qm.check_item_id=p_item_id
    ) AS online
  ) marks;
$$;
REVOKE ALL ON FUNCTION bms_restaurant_check_item_origin(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION bms_restaurant_check_item_origin(uuid, uuid) TO bms_app;

-- Evaluate the current order-item chain, not accepted_order_id: kitchen rounds,
-- split, and merge can replace the order that owns a check item. One check item
-- carrying contradictory marks is UNKNOWN. Service/extra lines are also UNKNOWN.
CREATE OR REPLACE FUNCTION bms_order_origin_kind(p_tenant_id uuid, p_order_id uuid)
RETURNS text
LANGUAGE plpgsql STABLE SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_check_id uuid;
  v_entry text;
  v_kiosk bigint := 0;
  v_staff bigint := 0;
  v_online bigint := 0;
  v_unknown bigint := 0;
BEGIN
  SELECT restaurant_check_id INTO v_check_id
    FROM bms_orders WHERE tenant_id = p_tenant_id AND id = p_order_id;
  IF NOT FOUND THEN RETURN 'UNKNOWN'; END IF;
  IF v_check_id IS NULL THEN
    SELECT entry_origin INTO v_entry FROM bms_order_entry_origins
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    RETURN CASE v_entry
      WHEN 'POS_STAFF' THEN 'POS_STAFF_ONLY'
      WHEN 'STAFF_BACKOFFICE' THEN 'STAFF_BACKOFFICE_ONLY'
      WHEN 'ONLINE_CUSTOMER' THEN 'ONLINE_ONLY'
      WHEN 'ONLINE_PROVIDER' THEN 'ONLINE_ONLY'
      WHEN 'ONLINE_REQUEST' THEN 'ONLINE_ONLY'
      ELSE 'UNKNOWN' END;
  END IF;

  WITH marked AS (
    SELECT CASE bms_restaurant_check_item_origin(oi.tenant_id, oi.restaurant_check_item_id)
      WHEN 'ONLINE_QR' THEN 'ONLINE'
      ELSE bms_restaurant_check_item_origin(oi.tenant_id, oi.restaurant_check_item_id)
    END AS source
    FROM bms_order_items oi WHERE oi.tenant_id=p_tenant_id AND oi.order_id=p_order_id
  )
  SELECT count(*) FILTER (WHERE source = 'KIOSK'),
         count(*) FILTER (WHERE source = 'POS_STAFF'),
         count(*) FILTER (WHERE source = 'ONLINE'),
         count(*) FILTER (WHERE source = 'UNKNOWN')
    INTO v_kiosk, v_staff, v_online, v_unknown
    FROM marked;
  SELECT v_unknown + count(*) INTO v_unknown FROM bms_order_extra_lines
   WHERE tenant_id = p_tenant_id AND order_id = p_order_id;

  IF v_kiosk + v_staff + v_online = 0 THEN RETURN 'UNKNOWN'; END IF;
  IF (v_kiosk > 0)::int + (v_staff > 0)::int + (v_online > 0)::int > 1 THEN
    RETURN CASE WHEN v_unknown > 0 THEN 'MIXED_PARTIAL' ELSE 'MIXED' END;
  END IF;
  IF v_unknown > 0 THEN RETURN 'PARTIAL'; END IF;
  IF v_kiosk > 0 THEN RETURN 'KIOSK_ONLY'; END IF;
  IF v_staff > 0 THEN RETURN 'POS_STAFF_ONLY'; END IF;
  RETURN 'ONLINE_ONLY';
END;
$$;
REVOKE ALL ON FUNCTION bms_order_origin_kind(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION bms_order_origin_kind(uuid, uuid) TO bms_app;
COMMIT;

-- ROLLBACK (after removing readers/writer and exporting evidence):
-- DROP TABLE bms_restaurant_staff_item_origins;
-- DROP TABLE bms_restaurant_qr_item_origins;
-- DROP TABLE bms_order_entry_origins;
-- DROP FUNCTION bms_order_origin_kind(uuid, uuid);
-- DROP FUNCTION bms_restaurant_check_item_origin(uuid, uuid);
