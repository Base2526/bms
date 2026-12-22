-- A branch may provision several independent Desktop Kiosk screens.
-- The credential hash remains unique per device; tenant/location FK, forced RLS,
-- grants and the redacted revision trigger from 10.146 are unchanged.
DROP INDEX IF EXISTS uq_bms_restaurant_kiosk_devices_active_branch;

-- ROLLBACK (only after revoking all but one active device in each branch):
-- CREATE UNIQUE INDEX IF NOT EXISTS uq_bms_restaurant_kiosk_devices_active_branch
--   ON bms_restaurant_kiosk_devices (tenant_id, location_id) WHERE active;
