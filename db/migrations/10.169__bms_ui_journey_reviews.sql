-- Private, platform-owned UI journey review artifacts. Never expose these bytes through /api/files.
-- Reviews contain curated evidence only; publication is an explicit platform-admin action.
CREATE TABLE IF NOT EXISTS bms_ui_journey_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  flow_id text NOT NULL,
  title text NOT NULL,
  source_revision text NOT NULL,
  manifest jsonb NOT NULL,
  status text NOT NULL DEFAULT 'PUBLISHED' CHECK (status IN ('PUBLISHED', 'REVOKED')),
  published_by text NOT NULL,
  published_at timestamptz NOT NULL DEFAULT now(),
  revoked_by text,
  revoked_at timestamptz,
  total_bytes integer NOT NULL CHECK (total_bytes >= 0 AND total_bytes <= 26214400)
);

CREATE INDEX IF NOT EXISTS bms_ui_journey_reviews_recent_idx
  ON bms_ui_journey_reviews (published_at DESC, id DESC) WHERE status = 'PUBLISHED';

CREATE TABLE IF NOT EXISTS bms_ui_journey_assets (
  review_id uuid NOT NULL REFERENCES bms_ui_journey_reviews(id) ON DELETE CASCADE,
  asset_path text NOT NULL,
  mime_type text NOT NULL,
  sha256 text NOT NULL,
  bytes bytea NOT NULL,
  PRIMARY KEY (review_id, asset_path)
);

-- Both tables are platform-owned and contain no tenant rows. Routes and services allow only
-- database-verified platform admins. Tenant-specific audit rows still use beginTenantTx.
GRANT SELECT, INSERT, UPDATE ON bms_ui_journey_reviews TO bms_app;
GRANT SELECT, INSERT ON bms_ui_journey_assets TO bms_app;

-- ROLLBACK (only after all published reviews have been exported/retired):
-- DROP TABLE IF EXISTS bms_ui_journey_assets;
-- DROP TABLE IF EXISTS bms_ui_journey_reviews;
