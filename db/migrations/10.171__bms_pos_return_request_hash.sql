-- Bind a POS return idempotency key to the complete normalized request.
ALTER TABLE bms_pos_returns ADD COLUMN IF NOT EXISTS request_hash TEXT;
ALTER TABLE bms_pos_blind_returns ADD COLUMN IF NOT EXISTS request_hash TEXT;

-- Existing rows retain NULL; the service compares their stored fields on replay.
