-- Staff-confirmed, short-lived display evidence for a single-source kiosk check.
-- This does not create a payment, payment intent, tax document or pickup number.
ALTER TABLE bms_restaurant_kiosk_submissions
  ADD COLUMN IF NOT EXISTS payment_confirmed_check_id UUID,
  ADD COLUMN IF NOT EXISTS payment_confirmed_order_id UUID,
  ADD COLUMN IF NOT EXISTS payment_confirmed_check_version INTEGER,
  ADD COLUMN IF NOT EXISTS payment_confirmed_total NUMERIC(12,2),
  ADD COLUMN IF NOT EXISTS payment_confirmed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS payment_confirmed_by UUID;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bms_kiosk_payment_confirmation_complete') THEN
    ALTER TABLE bms_restaurant_kiosk_submissions
      ADD CONSTRAINT bms_kiosk_payment_confirmation_complete CHECK (
        (payment_confirmed_at IS NULL AND payment_confirmed_check_id IS NULL
          AND payment_confirmed_order_id IS NULL AND payment_confirmed_check_version IS NULL
          AND payment_confirmed_total IS NULL AND payment_confirmed_by IS NULL)
        OR (payment_confirmed_at IS NOT NULL AND payment_confirmed_check_id IS NOT NULL
          AND payment_confirmed_order_id IS NOT NULL AND payment_confirmed_check_version IS NOT NULL
          AND payment_confirmed_total > 0 AND payment_confirmed_by IS NOT NULL)
      );
  END IF;
END $$;

COMMENT ON COLUMN bms_restaurant_kiosk_submissions.payment_confirmed_total IS
  'POS-confirmed display amount, valid only while check/version/current order/total still match; never payment evidence.';
