-- 10.186: live events for money that has no order. 9.71 took the branch of a payment from its order only, so
-- a table-reservation deposit or a board-game pass payment queued a branch event without a branch. The
-- dispatcher refuses such an event: it ended as FAILED in the outbox and no screen refreshed.
-- The branch now also comes from the reservation or from the pass plan. A pass sold for every branch has no
-- branch, so only the dashboard refresh is sent.
-- Safe to run twice. No row changes: old FAILED outbox rows are hints for screens long since reloaded.
-- BEFORE (read-only): SELECT count(*) FROM bms_realtime_outbox WHERE status = 'FAILED' AND entity_type = 'payment' AND location_id IS NULL;
BEGIN;

-- The trigger runs as this role. A missing grant would roll back the payment itself, so grants come first.
GRANT SELECT (id, tenant_id, location_id) ON bms_board_game_waitlist TO bms_realtime_dispatcher;
GRANT SELECT (id, tenant_id, plan_id) ON bms_board_game_member_passes TO bms_realtime_dispatcher;
GRANT SELECT (id, tenant_id, location_id) ON bms_board_game_pass_plans TO bms_realtime_dispatcher;

CREATE OR REPLACE FUNCTION public.bms_realtime_payments_trigger()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_location UUID;
  v_type TEXT;
BEGIN
  IF TG_OP = 'INSERT' THEN v_type := 'payment.submitted';
  ELSIF NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW;
  ELSIF NEW.status = 'CONFIRMED' THEN v_type := 'payment.confirmed';
  ELSIF NEW.status = 'REJECTED' THEN v_type := 'payment.rejected';
  ELSIF NEW.status = 'REFUNDED' THEN v_type := 'payment.refunded';
  ELSE v_type := 'payment.submitted';
  END IF;

  IF NEW.order_id IS NOT NULL THEN
    SELECT location_id INTO v_location FROM public.bms_orders
     WHERE tenant_id = NEW.tenant_id AND id = NEW.order_id;
  ELSIF NEW.board_game_reservation_id IS NOT NULL THEN
    SELECT location_id INTO v_location FROM public.bms_board_game_waitlist
     WHERE tenant_id = NEW.tenant_id AND id = NEW.board_game_reservation_id;
  ELSIF NEW.board_game_member_pass_id IS NOT NULL THEN
    SELECT plan.location_id INTO v_location
      FROM public.bms_board_game_member_passes pass
      JOIN public.bms_board_game_pass_plans plan ON plan.tenant_id = pass.tenant_id AND plan.id = pass.plan_id
     WHERE pass.tenant_id = NEW.tenant_id AND pass.id = NEW.board_game_member_pass_id;
  END IF;

  IF v_location IS NOT NULL THEN
    PERFORM public.bms_emit_realtime_event(v_type, NEW.tenant_id, v_location, NULL, 'payment', NEW.id::text,
      NULL, NEW.updated_at, jsonb_strip_nulls(jsonb_build_object(
        'status', NEW.status, 'previousStatus', CASE WHEN TG_OP = 'UPDATE' THEN OLD.status ELSE NULL END)));
  END IF;
  PERFORM public.bms_emit_realtime_event('dashboard.invalidated', NEW.tenant_id, NULL, NULL,
    'dashboard', NEW.tenant_id::text, NULL, NEW.updated_at, jsonb_build_object('source', 'payment'));
  RETURN NEW;
END
$$;
ALTER FUNCTION public.bms_realtime_payments_trigger() OWNER TO bms_realtime_dispatcher;

COMMIT;
-- VERIFY (read-only): SELECT proowner::regrole, prosrc LIKE '%board_game_reservation_id%' FROM pg_proc WHERE proname = 'bms_realtime_payments_trigger';
--   SELECT has_column_privilege('bms_realtime_dispatcher', 'bms_board_game_waitlist', 'location_id', 'SELECT'),
--          has_column_privilege('bms_realtime_dispatcher', 'bms_board_game_member_passes', 'plan_id', 'SELECT'),
--          has_column_privilege('bms_realtime_dispatcher', 'bms_board_game_pass_plans', 'location_id', 'SELECT');  -- all true
-- ROLLBACK: run the CREATE FUNCTION bms_realtime_payments_trigger block and its OWNER line of 9.71 again. The grants may stay.
