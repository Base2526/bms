-- 10.182 Every open orders page asks once a minute which order emails need a person. Sent messages
-- are never deleted, so without this index that question reads the whole table of every shop.
-- Index only: no row, column, policy or grant changes, and it is safe to run again.

CREATE INDEX IF NOT EXISTS idx_bms_order_status_emails_unfinished
  ON bms_order_status_emails (tenant_id, created_at DESC)
  WHERE status IN ('PENDING','SENDING','FAILED','UNKNOWN');

-- ROLLBACK: DROP INDEX idx_bms_order_status_emails_unfinished. The page keeps working, only slower.
