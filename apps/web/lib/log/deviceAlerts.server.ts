// =============================================================
// Two faults no single row can show: screens dying on several tills at once, and a jump in sales
// whose result the till never learned. Both usually mean a bad release or a sick server.
// -------------------------------------------------------------
// Runs after a device upload that contains such an event, at most once a minute per process.
// The message names no shop, device or error: it says how many and where to look.
// =============================================================

import "server-only";

import { query } from "@/lib/db";
import { KIOSK_SCREEN_FAILURE_CODES } from "@pos-core/kioskDiagnostics";
import { POS_SALE_OPERATIONS, POS_SCREEN_FAILURE_CODES } from "@pos-core/diagnosticOperations";
import { reportAlertFailure, sendSlackAlertOnce, slackWebhook } from "./alertSlackServer";

const CHECK_EVERY_MS = 60_000;
/** Below these numbers it is one shop's hardware or Wi-Fi, which Support sees on the device page. */
const MIN_DEVICES = 3;
const MIN_UNKNOWN_SALES = 5;
const UNUSUAL_FACTOR = 3;

const SCREEN_CODES = [...POS_SCREEN_FAILURE_CODES, ...KIOSK_SCREEN_FAILURE_CODES];
const SALE_ACTIONS = POS_SALE_OPERATIONS.flatMap((operation) => [`graphql.${operation}`, `network.${operation}`]);

type DeviceEvent = { action: string; context: Record<string, unknown> };

function isScreenFailure(event: DeviceEvent) {
  return SCREEN_CODES.includes(String(event.context.errorCode));
}

function isUnknownSale(event: DeviceEvent) {
  return event.context.outcome === "unknown" && (event.context.route === "/api/pos/sale" || SALE_ACTIONS.includes(event.action));
}

let lastCheckAt = 0;

/** Callers pass only events they just stored. Never throws and never delays the upload's answer. */
export async function maybeAlertDeviceFaults(events: DeviceEvent[]): Promise<void> {
  try {
    if (!slackWebhook() || !events.some((event) => isScreenFailure(event) || isUnknownSale(event))) return;
    if (Date.now() - lastCheckAt < CHECK_EVERY_MS) return;
    lastCheckAt = Date.now();
    // One range scan per shop on (tenant_id, occurred_at): there is no fleet-wide time index, and
    // this must not read the whole table on the path that answers a till.
    const { rows } = await query<{ devices: number; unknown_now: number; unknown_day: number }>(
      `SELECT COALESCE(sum(s.devices), 0)::int AS devices,
              COALESCE(sum(s.unknown_now), 0)::int AS unknown_now,
              COALESCE(sum(s.unknown_day), 0)::int AS unknown_day
         FROM bms_tenants t
        CROSS JOIN LATERAL (
          SELECT count(DISTINCT e.device_id) FILTER (
                   WHERE e.occurred_at > now() - interval '10 minutes' AND e.context->>'errorCode' = ANY($1::text[])) AS devices,
                 count(*) FILTER (WHERE e.occurred_at > now() - interval '15 minutes' AND sale.unknown) AS unknown_now,
                 count(*) FILTER (WHERE e.occurred_at <= now() - interval '15 minutes' AND sale.unknown) AS unknown_day
            FROM bms_support_events e
           CROSS JOIN LATERAL (SELECT e.context->>'outcome' = 'unknown'
                  AND (e.context->>'route' = '/api/pos/sale' OR e.action = ANY($2::text[])) AS unknown) sale
           WHERE e.tenant_id = t.id AND e.category IN ('pos', 'kiosk')
             AND e.occurred_at > now() - interval '24 hours'
        ) s`,
      [SCREEN_CODES, SALE_ACTIONS]
    );
    const { devices = 0, unknown_now: unknownNow = 0, unknown_day: unknownDay = 0 } = rows[0] ?? {};
    if (devices >= MIN_DEVICES) {
      await sendSlackAlertOnce("devices::screen-failure", "POS/Kiosk screens are failing on several devices", [
        `*Devices (10m):* ${devices}`,
        "*Where:* /admin/pos-devices and /admin/logs",
      ]);
    }
    // 95 = the quarter-hours in the rest of the day; the usual rate comes from the same shops.
    const usual = unknownDay / 95;
    if (unknownNow >= MIN_UNKNOWN_SALES && unknownNow >= usual * UNUSUAL_FACTOR) {
      await sendSlackAlertOnce("devices::unknown-sales", "More sales than usual ended without a known result", [
        `*Sales with unknown result (15m):* ${unknownNow}`,
        `*Usual (15m):* ${usual.toFixed(1)}`,
        "*Check first:* sale history before anyone charges again",
        "*Where:* /admin/pos-devices",
      ]);
    }
  } catch (error) {
    reportAlertFailure(error);
  }
}
