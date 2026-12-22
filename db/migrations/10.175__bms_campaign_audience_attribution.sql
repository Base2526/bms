BEGIN;
-- Marketing campaign extension of the retention campaigns (10.167, 10.173).
-- audience_filter narrows the RFM audience by purchase frequency, spend, recency and
-- products bought; it never widens consent or bypasses opt-out. issue_linked_coupon is an
-- opt-in: after the provider accepts a send, BMS assigns the linked coupon to the
-- recipient's wallet only if that customer never held it (a redeemed coupon is not
-- re-issued). Attribution is read-only reporting; nothing here moves money or stock.
ALTER TABLE bms_retention_campaigns
  ADD COLUMN IF NOT EXISTS audience_filter JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS issue_linked_coupon BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE bms_retention_campaign_recipients
  ADD COLUMN IF NOT EXISTS coupon_issue_status TEXT;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
    WHERE conrelid = 'bms_retention_campaigns'::regclass AND conname = 'bms_retention_campaigns_audience_filter_check') THEN
    ALTER TABLE bms_retention_campaigns ADD CONSTRAINT bms_retention_campaigns_audience_filter_check CHECK (
      jsonb_typeof(audience_filter) = 'object'
      AND (NOT issue_linked_coupon OR linked_coupon_id IS NOT NULL)
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
    WHERE conrelid = 'bms_retention_campaign_recipients'::regclass AND conname = 'bms_retention_campaign_recipients_coupon_issue_check') THEN
    ALTER TABLE bms_retention_campaign_recipients ADD CONSTRAINT bms_retention_campaign_recipients_coupon_issue_check CHECK (
      coupon_issue_status IS NULL OR coupon_issue_status IN ('ISSUED','ALREADY_IN_WALLET','COUPON_UNAVAILABLE','FAILED')
    );
  END IF;
END $$;
-- 10.167 already grants SELECT, INSERT, UPDATE on both tables to bms_app (table level).
COMMIT;
-- ROLLBACK: deploy code that ignores the columns first, then
-- ALTER TABLE bms_retention_campaign_recipients DROP COLUMN coupon_issue_status;
-- ALTER TABLE bms_retention_campaigns DROP CONSTRAINT bms_retention_campaigns_audience_filter_check,
--   DROP COLUMN issue_linked_coupon, DROP COLUMN audience_filter;
-- Coupons already assigned stay in customer wallets (revoke them on /admin/coupons if needed).
