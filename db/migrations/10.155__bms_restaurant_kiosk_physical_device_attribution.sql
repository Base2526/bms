-- Optional, server-verified physical device attribution for native restaurant proposals.
-- Existing public Web/Desktop kiosk requests stay unattributed. The device credential
-- is never stored on the submission or exposed to the customer/manager trace.
ALTER TABLE bms_restaurant_kiosk_submissions
  ADD COLUMN IF NOT EXISTS device_id UUID;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
    WHERE conname = 'bms_restaurant_kiosk_submissions_device_branch_fk') THEN
    ALTER TABLE bms_restaurant_kiosk_submissions
      ADD CONSTRAINT bms_restaurant_kiosk_submissions_device_branch_fk
      FOREIGN KEY (tenant_id, location_id, device_id)
      REFERENCES bms_restaurant_kiosk_devices (tenant_id, location_id, id);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_bms_restaurant_kiosk_submissions_device
  ON bms_restaurant_kiosk_submissions (tenant_id, location_id, device_id, submitted_at DESC)
  WHERE device_id IS NOT NULL;

COMMENT ON COLUMN bms_restaurant_kiosk_submissions.device_id IS
  'Physical native kiosk verified from its separate active device credential at submission time; NULL for public Web/Desktop/legacy requests. This is attribution, not payment or print authority.';

-- ROLLBACK after disabling native credential-bearing submits: drop the index and
-- FK, then the nullable column. No money, kitchen or receipt row depends on it.
