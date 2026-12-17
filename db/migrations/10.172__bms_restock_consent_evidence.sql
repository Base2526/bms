-- Non-PII fingerprint of the current customer message establishing opt-in.
ALTER TABLE bms_restock_subscriptions ADD COLUMN IF NOT EXISTS consent_message_hash TEXT;
