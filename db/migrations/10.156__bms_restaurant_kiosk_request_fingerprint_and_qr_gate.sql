-- Bind new assisted kiosk idempotency keys to their normalized request body.
-- Legacy rows remain nullable and are compared against their stored items by the service.
ALTER TABLE bms_restaurant_kiosk_submissions
  ADD COLUMN IF NOT EXISTS request_fingerprint TEXT;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
    WHERE conrelid = 'bms_restaurant_kiosk_submissions'::regclass
      AND conname = 'bms_restaurant_kiosk_submissions_request_fingerprint_format') THEN
    ALTER TABLE bms_restaurant_kiosk_submissions
      ADD CONSTRAINT bms_restaurant_kiosk_submissions_request_fingerprint_format
      CHECK (request_fingerprint IS NULL OR request_fingerprint ~ '^[0-9a-f]{64}$');
  END IF;
END $$;

-- Separate from the assisted URL switch. No code can create a QR or a paid
-- result from this flag alone; the provider/checkout gate remains closed.
ALTER TABLE bms_locations
  ADD COLUMN IF NOT EXISTS restaurant_kiosk_qr_enabled BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN bms_restaurant_kiosk_submissions.request_fingerprint IS
  'SHA-256 of the normalized proposal body, branch, mode and submitted catalog quote fingerprint; not a payment attempt.';
COMMENT ON COLUMN bms_locations.restaurant_kiosk_qr_enabled IS
  'Branch QR self-checkout preference, default off. Never grants payment or POS authority without verified provider/checkout readiness.';

-- ROLLBACK: disable any future QR adapter before removing the branch flag;
-- existing proposal rows remain readable without the optional hash column.
