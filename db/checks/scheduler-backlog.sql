-- Read-only. What the first run of each scheduled job would find, by age. Counts only: no name, contact,
-- shop or order number. Run it before the scheduler is ever enabled (docs/architecture/scheduler.md):
--   docker compose exec -T postgres psql -U <user> -d <db> -f - < db/checks/scheduler-backlog.sql
-- The conditions copy the job services; scripts/scheduler-backlog-db-contract.test.mts keeps both in step.
BEGIN TRANSACTION READ ONLY;
SET LOCAL statement_timeout = '60s';

WITH expired_orders AS (
  SELECT o.id, o.tenant_id, o.customer_id, o.created_at
    FROM bms_orders o
   WHERE o.status = 'PENDING' AND o.restaurant_check_id IS NULL
     AND o.board_game_session_id IS NULL AND o.board_game_billing_group_id IS NULL
     AND NOT EXISTS (SELECT 1 FROM bms_pos_deposits d WHERE d.tenant_id = o.tenant_id AND d.order_id = o.id)
     AND NOT EXISTS (SELECT 1 FROM bms_payments p WHERE p.tenant_id = o.tenant_id AND p.order_id = o.id
                       AND p.status IN ('PENDING','CONFIRMED'))
     AND o.created_at < now() - interval '30 minutes'
), found(job, effect, tenant_id, since) AS (
  SELECT 'release-expired', 'orders cancelled, stock released', tenant_id, created_at FROM expired_orders
  UNION ALL
  SELECT 'release-expired', 'customers emailed about that cancellation', o.tenant_id, o.created_at
    FROM expired_orders o JOIN bms_customers c ON c.tenant_id = o.tenant_id AND c.id = o.customer_id
   WHERE btrim(COALESCE(c.email, '')) <> ''
  UNION ALL
  SELECT 'order-status-email', CASE WHEN created_at < now() - interval '24 hours'
           THEN 'waiting emails closed without sending' ELSE 'waiting emails sent' END, tenant_id, created_at
    FROM bms_order_status_emails WHERE status = 'PENDING' AND next_attempt_at <= now()
  UNION ALL
  SELECT 'tax-request-email', 'waiting tax invoice emails sent (no age limit)', tenant_id, created_at
    FROM bms_tax_request_emails WHERE status = 'PENDING'
  UNION ALL
  SELECT 'followups-run', 'open chats a rule may message (upper bound, no age limit)', c.tenant_id, c.last_message_at
    FROM bms_conversations c
   WHERE c.status IN ('OPEN','PENDING') AND c.channel IN ('line','facebook','instagram')
     AND c.last_sender_type IS NOT NULL AND c.last_sender_type <> 'staff'
     AND EXISTS (SELECT 1 FROM bms_followup_rules r WHERE r.tenant_id = c.tenant_id AND r.enabled)
     AND EXISTS (SELECT 1 FROM bms_messages m WHERE m.tenant_id = c.tenant_id AND m.conversation_id = c.id AND m.direction = 'IN')
     AND NOT EXISTS (SELECT 1 FROM bms_followup_jobs j WHERE j.tenant_id = c.tenant_id AND j.conversation_id = c.id
                       AND j.created_at >= (SELECT max(m.created_at) FROM bms_messages m
                             WHERE m.tenant_id = c.tenant_id AND m.conversation_id = c.id AND m.direction = 'IN'))
  UNION ALL
  SELECT 'followups-run', 'follow-ups already due', tenant_id, next_run_at
    FROM bms_followup_jobs WHERE status = 'PENDING' AND next_run_at <= now()
  UNION ALL
  SELECT 'carrier-tracking-sync', 'shipments checked with the carrier', tenant_id, created_at
    FROM bms_shipments WHERE carrier IN ('FLASH','KERRY') AND tracking_no IS NOT NULL AND status IN ('SHIPPED','IN_TRANSIT')
     AND (carrier_last_synced_at IS NULL OR carrier_last_synced_at < now() - interval '15 minutes')
  UNION ALL
  SELECT 'menu-availability-reset', 'menu items back on sale', tenant_id, resets_at
    FROM bms_product_menu_unavailability WHERE resets_at <= now()
  UNION ALL
  SELECT 'delivery-events-process', 'delivery platform events processed', tenant_id, received_at
    FROM bms_delivery_events WHERE available_at <= now() AND processing_status IN ('PENDING','RETRY','PROCESSING')
  UNION ALL
  SELECT 'delivery-commands-process', 'commands sent to a delivery platform', c.tenant_id, c.created_at
    FROM bms_delivery_commands c JOIN bms_delivery_integrations i ON i.tenant_id = c.tenant_id AND i.id = c.integration_id
   WHERE c.next_retry_at <= now() AND c.status IN ('PENDING','RETRY','PROCESSING')
     AND i.active AND i.outbound_commands_enabled AND i.rollout_mode = 'LIVE'
  UNION ALL
  SELECT 'delivery-intake-auto-resume', 'paused branches reopened', tenant_id, paused_until
    FROM bms_delivery_intake_controls WHERE desired_state = 'PAUSED' AND paused_until <= now()
  UNION ALL
  SELECT 'delivery-scheduled-preparation', 'scheduled orders sent to the kitchen', tenant_id, start_preparation_at
    FROM bms_delivery_orders WHERE local_status = 'ACCEPTED' AND bms_order_id IS NOT NULL AND start_preparation_at <= now()
  UNION ALL
  SELECT 'delivery-acceptance-timeout', 'delivery orders marked for staff action', tenant_id, acceptance_deadline_at
    FROM bms_delivery_orders WHERE local_status IN ('RECEIVED','AWAITING_ACCEPTANCE') AND acceptance_deadline_at <= now()
  UNION ALL
  SELECT 'meta-inbound-process', 'Facebook/Instagram messages answered (no age limit)', tenant_id, created_at
    FROM bms_channel_inbound_jobs WHERE available_at <= now()
     AND (status IN ('PENDING','FAILED') OR (status = 'PROCESSING' AND lease_until < now()))
  UNION ALL
  SELECT 'channel-profile-sync', 'LINE/Facebook profiles read again', ci.tenant_id, COALESCE(ci.profile_synced_at, ci.updated_at)
    FROM bms_customer_identities ci JOIN bms_tenant_channels tc ON tc.tenant_id = ci.tenant_id AND tc.channel = ci.channel
   WHERE ci.channel IN ('facebook','line') AND tc.active AND tc.access_token IS NOT NULL
     AND (ci.profile_synced_at IS NULL OR ci.profile_synced_at < now() - interval '24 hours')
  UNION ALL
  SELECT 'board-game-reservation-expiry', CASE
           WHEN status = 'REQUESTED' THEN 'booking requests expired'
           WHEN deposit_status = 'PENDING' AND deposit_due_at <= now() THEN 'bookings expired, deposit not paid'
           WHEN deposit_status = 'PAID' THEN 'bookings marked no-show, PAID DEPOSIT FORFEITED'
           ELSE 'bookings marked no-show' END, tenant_id, reserved_for
    FROM bms_board_game_waitlist WHERE kind = 'RESERVATION' AND (
         (status = 'REQUESTED' AND (request_expires_at <= now() OR reserved_for <= now()))
      OR (status = 'CONFIRMED' AND deposit_status = 'PENDING' AND deposit_due_at <= now())
      OR (status = 'CONFIRMED' AND deposit_status <> 'SUBMITTED' AND reserved_for < now() - interval '6 hours'))
  UNION ALL
  SELECT 'board-game-reservation-reminders', 'reminders for upcoming bookings', tenant_id, created_at
    FROM bms_board_game_waitlist WHERE kind = 'RESERVATION' AND status = 'CONFIRMED' AND guest_email IS NOT NULL
     AND deposit_status IN ('NOT_REQUIRED','PAID') AND reserved_for > now()
     AND reserved_for - make_interval(mins => reminder_minutes_before) <= now()
     AND reminder_status IN ('PENDING','FAILED','SENDING') AND reminder_attempts < 3
  UNION ALL
  SELECT 'board-game-reservation-reminders', 'late confirm/reject notices (no age limit)', tenant_id, updated_at
    FROM bms_board_game_waitlist WHERE source = 'PUBLIC' AND status IN ('CONFIRMED','REJECTED')
     AND decision_notification_status IN ('PENDING','FAILED','SENDING') AND decision_notification_attempts < 3
  UNION ALL
  SELECT 'board-game-pass-renewals', 'passes renewed from store credit', tenant_id, next_attempt_at
    FROM bms_board_game_pass_renewals WHERE status IN ('ACTIVE','PAST_DUE') AND next_attempt_at <= now()
  UNION ALL
  SELECT 'operation-checklists', 'due checklist schedules', tenant_id, next_at
    FROM bms_operation_schedules WHERE active AND next_at <= now()
  UNION ALL
  SELECT 'operation-checklists', 'open tasks checked for reminders', tenant_id, followup_at
    FROM bms_operation_runs WHERE status NOT IN ('APPROVED','VOID')
  UNION ALL
  SELECT 'loyalty-maintenance', 'point grants expired', l.tenant_id, l.expires_at
    FROM bms_loyalty_ledger l JOIN bms_loyalty_settings s ON s.tenant_id = l.tenant_id
   WHERE s.enabled AND s.points_expire_months > 0 AND l.points > l.consumed_points AND l.points > 0 AND l.expires_at <= now()
  UNION ALL
  SELECT 'loyalty-maintenance', 'members whose tier is reviewed', c.tenant_id, c.created_at
    FROM bms_customers c JOIN bms_loyalty_settings s ON s.tenant_id = c.tenant_id
   WHERE s.enabled AND c.member_no IS NOT NULL AND c.deleted_at IS NULL
  UNION ALL
  SELECT 'report-digest', 'shops with a saved schedule (one report each, latest period only)', tenant_id, updated_at
    FROM bms_report_subscriptions WHERE enabled
  UNION ALL
  SELECT 'channel-health', 'chat channels marked as silent', tenant_id, COALESCE(last_inbound_event_at, updated_at)
    FROM bms_tenant_channels WHERE active AND status = 'connected'
     AND COALESCE(last_inbound_event_at, updated_at) < now() - interval '3 days'
  UNION ALL
  SELECT 'inventory-intelligence-maintenance', 'shops with a new forecast snapshot', id, created_at FROM bms_tenants
  UNION ALL
  SELECT 'ai-answer-evidence-retention', 'AI evidence rows expired or deleted', tenant_id, LEAST(snapshot_expires_at, expires_at)
    FROM bms_ai_turn_evidence WHERE (snapshot_expires_at <= now() AND status <> 'EXPIRED') OR expires_at <= now()
  UNION ALL
  SELECT 'ai-request-history-retention', 'AI history rows deleted', tenant_id, expires_at
    FROM bms_ai_request_history WHERE expires_at <= now()
  UNION ALL
  SELECT 'support-diagnostics-retention', 'support files deleted', tenant_id, expires_at
    FROM bms_support_bundles WHERE status = 'SENT' AND file_id IS NOT NULL AND expires_at <= now()
  UNION ALL
  SELECT 'support-diagnostics-retention', 'installer reports deleted', NULL::uuid, expires_at
    FROM bms_installer_reports WHERE expires_at <= now()
  UNION ALL
  SELECT 'pharmacy-expire-stale', 'pharmacy cases closed (only while intake is on)', tenant_id, expires_at
    FROM bms_pharmacy_assessments WHERE expires_at < now() AND deleted_at IS NULL
     AND status NOT IN ('APPROVED','REJECTED','REFER_TO_DOCTOR','EMERGENCY_REFERRAL','CLOSED')
)
SELECT job, effect, count(*) AS total, count(DISTINCT tenant_id) AS shops,
       count(*) FILTER (WHERE since >= now() - interval '1 day') AS under_1_day,
       count(*) FILTER (WHERE since < now() - interval '1 day' AND since >= now() - interval '7 days') AS days_1_to_7,
       count(*) FILTER (WHERE since < now() - interval '7 days' AND since >= now() - interval '30 days') AS days_7_to_30,
       count(*) FILTER (WHERE since < now() - interval '30 days') AS over_30_days
  FROM found GROUP BY job, effect ORDER BY job, effect;

-- Not listed when nothing is waiting. No backlog to count: ai-health (one test call per AI provider key)
-- and log-retention (counts only unless BMS_LOG_RETENTION_ENABLED=true; its own dry run reports the numbers).
ROLLBACK;
