import { kioskTenantRead } from "./restaurantKioskTenantRead";
import { resolveStoreTimezone } from "./storeLocale";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
function validDay(value: string) {
  if (!DAY.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))
    || new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value) {
    throw new Error("Invalid report date");
  }
  return value;
}

/** Counts only identities proven by the immutable kiosk-line link. No estimated price is a sale. */
export async function getRestaurantKioskAttribution(input: {
  tenantId: string; actorId: string; from: string; to: string; locationId?: string | null;
}) {
  const from = validDay(input.from);
  const to = validDay(input.to);
  if (from > to || (Date.parse(to) - Date.parse(from)) / 86_400_000 > 366) {
    throw new Error("Invalid report range");
  }
  const timezone = await resolveStoreTimezone(input.tenantId);
  return kioskTenantRead(input.tenantId, async (client) => {
    const args = [input.tenantId, from, to, input.locationId ?? null, timezone, input.actorId];
    const originAvailable = (await client.query<{ present: boolean }>(
      "SELECT to_regprocedure('public.bms_order_origin_kind(uuid,uuid)') IS NOT NULL AS present"
    )).rows[0]?.present ?? false;
    // Recheck the actor's branch scope in each report statement. Reading an allowed-ID
    // list earlier would leave a window for a permission change before these reads.
    const allowed = (branch: string) => `(
      NOT EXISTS (SELECT 1 FROM bms_user_allowed_locations al
                   WHERE al.tenant_id=$1 AND al.user_id=$6)
      OR EXISTS (SELECT 1 FROM bms_user_allowed_locations al
                  WHERE al.tenant_id=$1 AND al.user_id=$6 AND al.location_id=${branch})
    )`;
    const requests = await client.query<{
      requests: string; pending: string; accepted: string; rejected: string; expired: string;
    }>(`SELECT COUNT(*) AS requests,
              COUNT(*) FILTER (WHERE status='PENDING'
                AND submitted_at > now() - interval '30 minutes') AS pending,
              COUNT(*) FILTER (WHERE status='ACCEPTED') AS accepted,
              COUNT(*) FILTER (WHERE status='REJECTED') AS rejected,
              COUNT(*) FILTER (WHERE status='EXPIRED'
                OR status='PENDING' AND submitted_at <= now() - interval '30 minutes') AS expired
         FROM bms_restaurant_kiosk_submissions s
        WHERE s.tenant_id=$1 AND ($4::uuid IS NULL OR s.location_id=$4::uuid)
          AND ${allowed("s.location_id")}
          AND s.submitted_at >= ($2::date::timestamp AT TIME ZONE $5)
          AND s.submitted_at < (($3::date + 1)::timestamp AT TIME ZONE $5)`, args);
    const lines = await client.query<{
      linked_requests: string; linked_lines: string; accepted_pieces: string;
    }>(`SELECT COUNT(DISTINCT m.submission_id) AS linked_requests,
              COUNT(DISTINCT m.check_item_id) AS linked_lines,
              COALESCE(SUM(i.pack_qty),0) AS accepted_pieces
         FROM bms_restaurant_kiosk_submission_items m
         JOIN bms_restaurant_kiosk_submissions s
           ON s.tenant_id=m.tenant_id AND s.location_id=m.location_id
          AND s.id=m.submission_id AND s.status='ACCEPTED'
         JOIN bms_restaurant_check_items i
           ON i.tenant_id=m.tenant_id AND i.id=m.check_item_id
        WHERE m.tenant_id=$1 AND ($4::uuid IS NULL OR m.location_id=$4::uuid)
          AND ${allowed("m.location_id")}
          AND s.submitted_at >= ($2::date::timestamp AT TIME ZONE $5)
          AND s.submitted_at < (($3::date + 1)::timestamp AT TIME ZONE $5)`, args);
    const bills = await client.query<{
      paid_bills: string; kiosk_only: string; unattributed: string;
      paid_kiosk_pieces: string; fully_returned: string; voided_bills: string;
      proven_mixed: string; kiosk_partial: string;
    }>(`WITH bill_lines AS (
           SELECT o.id AS order_id, o.tenant_id, o.status AS order_status, o.voided_at, COUNT(oi.id) AS item_count,
                  COUNT(m.check_item_id) AS kiosk_count,
                  MAX(extra.line_count) AS extra_count,
                  COALESCE(SUM(COALESCE(oi.pack_qty, oi.qty))
                    FILTER (WHERE m.check_item_id IS NOT NULL),0) AS kiosk_pieces
             FROM bms_orders o
             LEFT JOIN bms_order_items oi
               ON oi.tenant_id=o.tenant_id AND oi.order_id=o.id
             LEFT JOIN bms_restaurant_kiosk_submission_items m
               ON m.tenant_id=oi.tenant_id AND m.location_id=o.location_id
              AND m.check_item_id=oi.restaurant_check_item_id
             LEFT JOIN LATERAL (
               SELECT COUNT(*) AS line_count FROM bms_order_extra_lines e
                WHERE e.tenant_id=o.tenant_id AND e.order_id=o.id
             ) extra ON TRUE
            WHERE o.tenant_id=$1 AND ($4::uuid IS NULL OR o.location_id=$4::uuid)
              AND ${allowed("o.location_id")}
              AND o.restaurant_check_id IS NOT NULL
              AND o.status IN ('PAID','PACKING','SHIPPED','COMPLETED','RETURNED')
              AND o.paid_at >= ($2::date::timestamp AT TIME ZONE $5)
              AND o.paid_at < (($3::date + 1)::timestamp AT TIME ZONE $5)
            GROUP BY o.id, o.status, o.voided_at
         ), classified AS (
           SELECT bl.*, ${originAvailable ? "bms_order_origin_kind(bl.tenant_id, bl.order_id)" : "'UNKNOWN'::text"} AS origin_kind
             FROM bill_lines bl
         ) SELECT COUNT(DISTINCT order_id) AS paid_bills,
                  COUNT(DISTINCT order_id) FILTER (WHERE kiosk_count>0 AND order_status='RETURNED' AND voided_at IS NULL) AS fully_returned,
                  COUNT(DISTINCT order_id) FILTER (WHERE kiosk_count>0 AND voided_at IS NOT NULL) AS voided_bills,
                  COUNT(DISTINCT order_id) FILTER (WHERE kiosk_count>0 AND kiosk_count=item_count AND extra_count=0
                    AND (${originAvailable ? "origin_kind='KIOSK_ONLY'" : "TRUE"})) AS kiosk_only,
                  COUNT(DISTINCT order_id) FILTER (WHERE kiosk_count>0 AND origin_kind='MIXED') AS proven_mixed,
                  COUNT(DISTINCT order_id) FILTER (WHERE kiosk_count>0 AND origin_kind IN ('PARTIAL','MIXED_PARTIAL')) AS kiosk_partial,
                  COUNT(DISTINCT order_id) FILTER (WHERE kiosk_count=0) AS unattributed,
                  COALESCE(SUM(kiosk_pieces),0) AS paid_kiosk_pieces
             FROM classified`, args);
    const returns = await client.query<{
      return_events: string; returned_pieces: string; void_events: string;
      unknown_return_lines: string;
    }>(`SELECT COUNT(DISTINCT pr.id) FILTER (WHERE NOT pr.is_void) AS return_events,
              COUNT(DISTINCT pr.id) FILTER (WHERE pr.is_void) AS void_events,
              COALESCE(SUM(ri.pack_qty) FILTER (WHERE NOT pr.is_void),0) AS returned_pieces,
              COUNT(*) FILTER (WHERE NOT pr.is_void AND ri.pack_qty IS NULL) AS unknown_return_lines
         FROM bms_pos_returns pr
         JOIN bms_orders o ON o.tenant_id=pr.tenant_id AND o.id=pr.order_id
         JOIN bms_pos_return_items ri ON ri.tenant_id=pr.tenant_id AND ri.pos_return_id=pr.id
         JOIN bms_order_items oi ON oi.tenant_id=ri.tenant_id AND oi.id=ri.order_item_id
         JOIN bms_restaurant_kiosk_submission_items m
           ON m.tenant_id=oi.tenant_id AND m.location_id=o.location_id
          AND m.check_item_id=oi.restaurant_check_item_id
        WHERE pr.tenant_id=$1 AND ($4::uuid IS NULL OR o.location_id=$4::uuid)
          AND ${allowed("o.location_id")}
          AND pr.created_at >= ($2::date::timestamp AT TIME ZONE $5)
          AND pr.created_at < (($3::date + 1)::timestamp AT TIME ZONE $5)`, args);
    const r = requests.rows[0];
    const l = lines.rows[0];
    const b = bills.rows[0];
    const ret = returns.rows[0];
    return {
      from, to, locationId: input.locationId ?? null,
      requestCount: Number(r.requests), pendingRequestCount: Number(r.pending),
      acceptedRequestCount: Number(r.accepted),
      rejectedRequestCount: Number(r.rejected), expiredRequestCount: Number(r.expired),
      linkedRequestCount: Number(l.linked_requests), linkedLineCount: Number(l.linked_lines),
      acceptedPiecesWithEvidence: Number(l.accepted_pieces),
      paidRestaurantBillCount: Number(b.paid_bills), fullyReturnedPaidBillCount: Number(b.fully_returned),
      voidedPaidBillCount: Number(b.voided_bills),
      kioskOnlyBillCount: Number(b.kiosk_only),
      mixedBillCount: originAvailable ? Number(b.proven_mixed) : null,
      unattributedBillCount: Number(b.unattributed),
      kioskLinkedPartialBillCount: originAvailable ? Number(b.kiosk_partial) : null,
      paidKioskPiecesBeforeReturns: Number(b.paid_kiosk_pieces),
      kioskLinkedReturnEventCount: Number(ret.return_events),
      kioskLinkedReturnedPieces: Number(ret.returned_pieces),
      kioskLinkedVoidEventCount: Number(ret.void_events),
      kioskLinkedReturnLinesWithoutPackQty: Number(ret.unknown_return_lines),
      revenue: null, // Mixed-bill discounts, VAT and refund allocations have no proven per-source ledger.
    };
  });
}
