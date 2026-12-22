# Order origin and channel evidence

Status: implementation in source tree; migration `10.152` is **not claimed applied** to any BMS
environment by this document. Source attribution is descriptive evidence. It cannot create an order,
settle a bill, issue a tax document or allocate money.

## Three different questions

| Question | Authority | What it does not prove |
| --- | --- | --- |
| Which workflow/channel owns the order? | `bms_orders.channel` (`web`, chat channel, marketplace, `pos`, etc.) | Who entered each restaurant line. `channel=pos` can contain Kiosk and QR lines. |
| Where did an order or line enter? | Future order entry evidence in `bms_order_entry_origins`; current restaurant line evidence in the Kiosk link (`10.149`), staff or QR append-only links (`10.152`) | Who collected payment or issued a tax document. |
| Where was money received and documents issued? | POS/order payment, refund, tax snapshot and document records | That all lines of a mixed bill came from the payment surface. |

The `/admin/orders` `originKind` is a **bill summary** separate from `channel`. For restaurant
checks it is computed from the current `bms_order_items.restaurant_check_item_id` → immutable
check-item evidence. For non-restaurant orders it describes the trusted server entry path saved
with the order. It is not a line-by-line financial allocation. The POS check displays the line
source and a short Kiosk request code when proven; the Orders page links to the manager trace only
for current lines with a Kiosk link and the appropriate branch permission.

## Lineage and decision table

```text
Kiosk screen → PENDING submission → staff accepts → immutable Kiosk item/check-item link
Table QR → PENDING submission → staff accepts → immutable QR item/check-item link (new acceptances)
POS staff add → check item + immutable staff origin (same transaction)
                                   ↓
check item → kitchen rounds → current order item → bms_orders (channel=pos)
                                                 ↓
                        POS settlement/payment → return/void → tax snapshot/document
                                                 ↓
                        channel report; separate source-evidence report

Online customer/provider/request or back-office creation → bms_orders + entry-origin evidence
```

| Case | Displayed source | Required evidence | If evidence is missing |
| --- | --- | --- | --- |
| Kiosk-only restaurant bill | BMS Kiosk only | Every current order item maps to one accepted Kiosk check item; no extra/fee line | Partial or unknown |
| POS staff-only restaurant bill | Entered by POS staff | Every current order item has a direct-add append-only staff link; no extra line | Partial or unknown |
| Online-only restaurant bill | Online QR request | Every current order item has a new accepted QR append-only link; no extra line | Partial or unknown |
| Direct POS retail sale | Entered by POS staff | Trusted POS sale path stored `POS_STAFF` at order creation | Unknown if legacy/no migration |
| Direct customer/provider order | Online request | Trusted customer or provider path stored its entry origin | Unknown if legacy/no migration |
| Staff back-office order | Entered by back-office staff | Authenticated staff create/quote conversion path stored its entry origin | Unknown if legacy/no migration |
| Restaurant bill with at least two proven line origins | Mixed sources | Distinct proven immutable links on current lines | `MIXED_PARTIAL` if another line lacks evidence |
| One proven source plus unlinked item or service/extra line | Some lines unproven | At least one proven line, at least one unproven line | Never call it staff or Kiosk-only |
| No evidence, empty bill, or pre-`10.149` Kiosk / pre-`10.152` staff/QR history | Source unproven | None | Do not backfill from menu name, time, `added_by`, `kiosk_id` or `channel` |

`bms_order_origin_kind(tenant, order)` returns `KIOSK_ONLY`, `POS_STAFF_ONLY`,
`STAFF_BACKOFFICE_ONLY`, `ONLINE_ONLY`, `MIXED`, `MIXED_PARTIAL`, `PARTIAL` or `UNKNOWN`.
Conflicting marks on one check item are `UNKNOWN`. Extra/fee lines have no source link and prevent
an “only” label. Before migration `10.152`, the Orders UI returns `UNKNOWN` for the new summary;
it does not silently infer from `channel`. The report can still count an all-linked Kiosk-only bill
from `10.149`, but its proven mixed and partial fields are unavailable until `10.152`.

`accepted_order_id` records the order at Kiosk acceptance. It is not the current owner after another
kitchen round or a split/merge. The current link is `check_item_id` →
`bms_order_items.restaurant_check_item_id`; a bill may contain Kiosk, staff and QR lines together.
Source evidence follows those IDs, never menu name or a nearby timestamp. `kiosk_id` is a branch
Kiosk record, not proof of a particular physical Mac.

## Requests, orders, sales and reports

`PENDING`, `EXPIRED` and `REJECTED` Kiosk proposals stay in the manager trace for audit. They are
not `bms_orders` and are not sales. A POS accepted check can have a reserved `PENDING` order before
payment; its source badge is not a paid-sale badge. Kiosk requests count at submission time, ever-paid
restaurant bills at POS `paid_at`, accepted lines/pieces from the immutable Kiosk link, and return
events at the recorded return event time. A retry uses the existing idempotency record; kitchen
rounds and split/merge are followed by current item ID to avoid counting the same proposal as a new
request. Returned/voided bills remain in the ever-paid cohort, with current return/void status shown
separately. A return event may contain both Kiosk and other lines, so only linked returned pieces are
shown as Kiosk pieces.

The existing sales report grouped by `channel` keeps its old workflow meaning. The Kiosk attribution
report separately counts requests, linked lines/pieces, Kiosk-only bills, **proven** mixed bills,
incomplete-evidence bills, and linked returns. A bill with no Kiosk link is described exactly that
way; it is not automatically “staff-entered.” Source-specific net sales, refunds and VAT stay
`null`/unavailable because discounts, rounding, payment allocation and refunds are not fully
allocated to source lines. Do not prorate from item prices or Kiosk estimates. `recordPosSale()`
and the existing POS tax snapshot, receipt, full-invoice and credit-note rules remain the only money
and tax authorities. A source badge must not alter their amounts or eligibility.

## Scope, rollout and tests

`10.152` adds three append-only evidence tables with tenant-keyed item/order FKs, FORCE RLS, and
`bms_app` SELECT/INSERT only. The new writes use the same transaction as their order/check item;
the existing order/QR paths remain usable before the migration but leave new evidence unknown.
Parent deletion in an authorized fixture/tenant cleanup cascades to its evidence; application
roles cannot update or delete evidence rows directly while the parent exists.
The Orders GraphQL list filters `originKind` on the server **before** `LIMIT/OFFSET`, under the
existing tenant, allowed-branch and `order.view` checks. POS check reads use the device's branch
scope; manager trace links still require `restaurant.floor.manage`.

The isolated PostgreSQL fixture `scripts/order-origin-isolated-db-smoke.sh` runs `10.152` twice in a
throwaway container with no host port and tests classification, grants and tenant RLS for the new
tables. It does **not** verify the full BMS schema, POS payment transaction, refund allocation,
tax calculation, or a real device. Full restored-DB and end-to-end tests remain a rollout gate.
