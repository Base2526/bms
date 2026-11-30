-- Branch-scoped, private kiosk attract images. Upload alone never publishes bytes.
BEGIN;

CREATE TABLE IF NOT EXISTS bms_restaurant_kiosk_attract_media (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES bms_tenants(id) ON DELETE CASCADE,
  location_id UUID NOT NULL,
  file_id INTEGER NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0 CHECK (sort_order BETWEEN 0 AND 2),
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'PUBLISHED')),
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, file_id),
  FOREIGN KEY (tenant_id, location_id) REFERENCES bms_locations(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, file_id) REFERENCES files(tenant_id, id) ON DELETE RESTRICT,
  CHECK (ends_at IS NULL OR starts_at IS NULL OR ends_at > starts_at)
);
CREATE INDEX IF NOT EXISTS idx_bms_restaurant_kiosk_attract_branch
  ON bms_restaurant_kiosk_attract_media (tenant_id, location_id, status, sort_order);

ALTER TABLE bms_restaurant_kiosk_attract_media ENABLE ROW LEVEL SECURITY;
ALTER TABLE bms_restaurant_kiosk_attract_media FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS bms_restaurant_kiosk_attract_tenant ON bms_restaurant_kiosk_attract_media;
CREATE POLICY bms_restaurant_kiosk_attract_tenant ON bms_restaurant_kiosk_attract_media
  USING (tenant_id = NULLIF(current_setting('bms.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('bms.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON bms_restaurant_kiosk_attract_media TO bms_app;

-- bms_app cannot read files directly. Return only a boolean for a tenant-bound,
-- normalized private image stored by the dedicated upload endpoint.
CREATE OR REPLACE FUNCTION public.bms_kiosk_attract_image_valid(p_tenant_id UUID, p_file_id INTEGER)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
  SELECT p_tenant_id = NULLIF(current_setting('bms.tenant_id', true), '')::uuid
    AND EXISTS (SELECT 1 FROM public.files f WHERE f.tenant_id=p_tenant_id AND f.id=p_file_id
      AND f.deleted_at IS NULL AND f.visibility='private' AND f.mimetype='image/webp'
      AND f.filename ~ '^[0-9]+-kiosk-attract-[0-9]+-[0-9a-f-]{36}[.]webp$'
      AND f.size > 0 AND f.size <= 5242880);
$$;
REVOKE ALL ON FUNCTION public.bms_kiosk_attract_image_valid(UUID, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.bms_kiosk_attract_image_valid(UUID, INTEGER) TO bms_app;

CREATE OR REPLACE FUNCTION public.bms_kiosk_attract_file(
  p_tenant_id UUID, p_location_id UUID, p_image_id UUID, p_published_only BOOLEAN)
RETURNS TABLE(relpath TEXT, mimetype TEXT, size BIGINT, checksum TEXT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT f.relpath::text, f.mimetype::text, f.size::bigint, f.checksum::text
    FROM public.bms_restaurant_kiosk_attract_media m
    JOIN public.files f ON f.tenant_id=m.tenant_id AND f.id=m.file_id
   WHERE p_tenant_id = NULLIF(current_setting('bms.tenant_id', true), '')::uuid
     AND m.tenant_id=p_tenant_id AND m.location_id=p_location_id AND m.id=p_image_id
     AND (NOT p_published_only OR (m.status='PUBLISHED'
       AND (m.starts_at IS NULL OR m.starts_at<=now())
       AND (m.ends_at IS NULL OR m.ends_at>now())))
     AND f.deleted_at IS NULL AND f.visibility='private' AND f.mimetype='image/webp'
     AND f.filename ~ '^[0-9]+-kiosk-attract-[0-9]+-[0-9a-f-]{36}[.]webp$';
$$;
REVOKE ALL ON FUNCTION public.bms_kiosk_attract_file(UUID, UUID, UUID, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.bms_kiosk_attract_file(UUID, UUID, UUID, BOOLEAN) TO bms_app;

COMMENT ON TABLE bms_restaurant_kiosk_attract_media IS
  'Private, branch-scoped customer kiosk attract images. Publication is independent of POS catalog and prices.';
COMMIT;

-- ROLLBACK (manual, after unpublishing): DROP TABLE bms_restaurant_kiosk_attract_media;
