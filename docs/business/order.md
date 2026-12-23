# Orders & Shipping

> Entry point: [CLAUDE.md](../../CLAUDE.md) · Tools: [../ai/tools.md](../ai/tools.md) · Data: `bms_orders`, `bms_order_items`, `bms_shipments`, `bms_coupons` ([../architecture/database.md](../architecture/database.md))

AI must never delete orders, refund payments, or change prices without explicit human
confirmation or role permission (see [../ai/prompts.md](../ai/prompts.md)).

**Order source is separate from channel and payment.** `/admin/orders` now shows the existing
`bms_orders.channel` beside a proven-source summary; `channel=pos` does not prove staff keyed every
line. New non-restaurant orders can carry append-only server entry evidence (`10.152`); restaurant
orders use current item-to-check-item links. Legacy orders without evidence remain unknown. See the
[source decision table and reporting limits](order-origin.md).

## Order lifecycle


**Implemented statuses** (`bms_orders.status`):

```
PENDING → PAID → PACKING → SHIPPED → COMPLETED
        ↘ CANCELLED (returns reserved stock)
                              SHIPPED/COMPLETED → RETURNED (returns stock to inventory)
```

There is **no separate Draft status** in the implementation — an order is created directly at
`PENDING` with stock already reserved. (Earlier planning docs described a Draft stage with no
stock deduction; that was never built this way — every order reserves stock immediately.)

A reservation is held by `PENDING`, `PAID`, and `PACKING`, and released at `SHIP` (which deducts
current and reserved together), at cancel, and by auto-release. Nothing records which bill owns which
reserved unit, so "who is holding this piece" is rebuilt from those three statuses on demand — see
[inventory.md](inventory.md#who-is-holding-reserved-stock).

| Status | Stock effect |
| --- | --- |
| PENDING | Stock reserved at creation |
| PAID | Stock stays reserved |
| PACKING | Stock stays reserved |
| SHIPPED | Stock deducted permanently (`current_stock -= qty`, `reserved_stock -= qty`) |
| COMPLETED | No further stock change |
| CANCELLED | Reserved stock released |
| RETURNED | Stock returned to inventory (`current_stock += qty`) — refund handled separately at Payment (`REFUNDED`) |

Every transition is **atomic** (single DB transaction) to prevent oversell or double-deduction —
see `lib/bms/orders.ts`. Packing, shipping, completion, cancellation and whole-order return write
their actor audit in that transaction; an audit failure rolls back the status and stock change.
REST and GraphQL staff transitions check the same tenant and allowed branch before changing the
order. Cancellation and whole-order return also require an explicit confirmation flag at the API
boundary; the admin page and assistant send it only after the operator confirms the action.

Migration `9.15` keeps `paid_at`, `cancelled_at`, and `returned_at` separately from row creation and
generic updates. Report periods therefore follow the actual business event in `Asia/Bangkok`,
including cancellation or return after midnight. Legacy rows are backfilled from the best evidence
available; new writes set the event timestamp in the state-change transaction.

**Order status emails (2026-07):** every successful status transition — `packOrder`/`shipOrder`/
`completeOrder`/`cancelOrder`/`returnOrder` in `lib/bms/orders.ts`, plus the two other places an
order can reach `PAID`/`SHIPPED`/`COMPLETED` outside those functions (`confirmPayment()` in
`lib/bms/payments.ts`, and `createShipment()`/`setShipmentStatus()` in `lib/bms/shipping.ts`) —
queues one email in the same transaction (`enqueueOrderStatusEmailInTx()`, `lib/bms/orderNotify.ts`,
`10.181`) and tries to send it after `COMMIT`. The hook lives in the shared service layer, not at each
GraphQL/REST/AI-tool call site. A customer without an email address is a normal skip: most come from
chat channels and never provide one. A broken queue or mail provider can never block or roll back an
order-status change. How delivery behaves:

- A rolled back change leaves no message. The same status reached again later is a new message; the
  same status queued twice inside one change is one message.
- One worker claims a message before calling the provider, so two workers never send it twice, and one
  order's messages go out in order.
- **Definitely not accepted** (provider busy, never connected): tried again after 1 min, 5 min, 30 min
  and 2 h, five attempts in all, then `FAILED`. The scheduled job runs every 15 minutes, so a retry may
  wait that long.
- **Refused or not configured:** `FAILED` at once.
- **Result unknown** (timeout or dropped connection after the request, or a worker that died while
  sending): `UNKNOWN`, never sent again by itself.
- **A late success counts.** When a worker that was declared lost reports that the provider took the
  message, the row becomes `SENT`: a second copy still in the queue is cancelled, and one already with the
  provider is not tried again. A copy that has left cannot be recalled.
- **Staff can send a held message again** from `/admin/orders`. The page lists `UNKNOWN` and `FAILED`
  messages of the last 7 days, and two cases that no worker has recorded because the scheduled job is not
  running: a send that stopped more than 5 minutes ago (shown as unknown) and a message overdue by more than
  30 minutes (`OVERDUE`) (the newest message per order, in the branches the person may see). Reading
  needs `order.view`. Sending needs `order.cancel` and a confirmation that the customer may get a second
  copy, and is written to the audit log (`order.email.resend`) in the same transaction. It is refused when
  the message is older than 24 hours, when the order has a newer status message, or when the message
  changed since the page was loaded. By default Manager and Sales have `order.cancel`.
- Skipped, not sent: older than 24 hours, a retry overtaken by a newer status of the same order, or a
  customer whose address is gone. The address and text are read when sending and not stored in the queue.
- `SENT` means the provider accepted the message, not that it reached the mailbox.

`10.182` adds the index this list uses; without it the page only gets slower.
Without `10.181` orders still work but no status email is sent. Templates live in the existing global `email_templates` table
(keys `order.paid`/`order.packing`/`order.shipped`/`order.completed`/`order.cancelled`/
`order.returned`, seeded in both `th`/`en` locale by migration `7.19`), personalized per tenant at
render time via `getStoreProfile()`/`getTenantName()`.

Back-office payment confirmation requires `payment.confirm` plus an explicit confirmation flag at
GraphQL or REST. The admin payment page shows the payment ID, amount and method before sending it;
the work assistant sends the flag only from its human Confirm action. The service still owns the
atomic payment/order/audit transition. An AI slip result never confirms payment.
Orders links pending bills to the Payment page with the order ID preselected for review or
submission. The old bare `order.pay` transition refuses to mark an order paid without a confirmed
payment; older GraphQL/REST callers receive a failed transition and must use the payment workflow.

For a persisted `fulfillment_type = 'PICKUP'`, migration `10.114` supplies separate Thai/English
templates for paid, packing, shipped and completed. The paid email says the order is being
processed, not ready for collection; packing says to wait for the shop's confirmation; `SHIPPED`
means the existing pickup handover has been recorded, without a parcel or tracking claim. The
notification service selects these keys from the stored order and suppresses shipment lookup for
pickup. `createShipment()` refuses `PICKUP` even when the customer has a saved shipping address;
handover uses the locked order stock transition without creating a parcel. Cancellation and return
retain the shared templates. Apply `10.114` before deploying the
new caller; as with all mail, real-provider delivery still needs an environment-specific check.

An approved **retail quotation** or public cart pickup stores `retail_fulfillment_type='PICKUP'`
separately from restaurant `fulfillment_type`. The cart quote binds the chosen active branch and
rechecks current price and stock on confirmation; `createOrder()` reserves that branch in one
transaction. Public signed checkout asks for recipient name and phone, not a shipping address,
and shows the branch and recorded ready status. Staff with `order.ship` explicitly mark the
`PACKING` order ready after checking its reservation; handover requires them to verify the
presented order reference and confirm again. Only handover consumes reserved stock and records
an attributed `ORDER_CODE` attestation in the order transaction. After the ready commit, a
bilingual status email (`10.161`) is queued with that change for customers with an email address. Delivery is
retried a bounded number of times and is not guaranteed; checkout remains the recorded status source. Cancellation before handover
releases reservation; return after handover uses the shared order return path. This source
workflow still needs DB/browser proof and a branch pilot before public availability claims.

**Staff action alerts (2026-09):** a committed non-POS order creates a persistent, user-scoped
notification for staff with `order.view`; reaching `PAID` notifies the staff who hold `order.ship`,
and an accepted restaurant online order that creates kitchen tickets notifies staff with
`restaurant.kitchen.update`. Recipient selection is server-side, tenant-scoped, honours each user's
opt-in branch restrictions, excludes `pos_only` accounts (their operating screens already have
their own live alerts), and carries no customer PII. The admin listener turns the notification into
an in-app toast, generic browser notification without order/customer details on the lock screen,
and device-local sound; `/admin/orders` refreshes immediately
from the event and also polls every 15 seconds as recovery if realtime delivery is missed. All of
this runs after commit and is best-effort: an alert failure is logged but never rolls back or changes
the order.

Two branding fields on the store profile (migration `7.20`) let a shop make these emails
recognizable as their own without a full per-tenant template editor (the `email_templates` table has
no `tenant_id` — a real editor would need a schema change plus a safe HTML-editing UI, judged not
worth it yet): `emailThemeColor` (`#RRGGBB`, validated in `upsertStoreProfile()`, used for a header
bar + store name) and `emailFooterText` (free text, optional — omitted entirely from the email when
unset). Edited from the "อีเมลแจ้งสถานะออร์เดอร์" section of the store profile card in
`/admin/settings`.

## Staff-created orders and invoices

The staff assistant's `generate_quotation` remains an ephemeral estimate, not an approved
project quotation. It rejects the entire request with numbered line errors when a requested
SKU/size is unavailable, inactive, unpriced or has an invalid quantity; it never drops a line
and presents the remainder as a complete quotation. When the store cannot calculate shipping,
both `shippingFee` and `total` are null. The product subtotal is not a confirmed payable total.
The estimate reserves no stock and does not freeze prices, customer terms or a document revision.
It checks the active catalog variant and the retail sales surface; an empty stock row does not
make an otherwise sellable product disappear from a non-reserving estimate.

### Project quotations (`10.133`–`10.134`, pilot)

`/admin/quotations` uses `lib/bms/salesQuotations.ts` through staff-only REST routes. A draft
records a CRM customer, branch, project/site, VAT-inclusive selling unit, integer base-unit
conversion, list and agreed unit prices, line discount and authoritative line amount. A quote is
never a stock reservation. An unknown delivery fee keeps the total null and blocks approval;
PICKUP explicitly has zero fee. Product status, catalog variant, retail sales surface, pack
factor and price are read on the server. A line that is missing or invalid rejects the entire
draft, with line numbers. Duplicate SKU/variant/pack lines are rejected rather than merged.

State is `DRAFT → APPROVED → SENT → ACCEPTED → CONVERTED`, with `SENT → REJECTED` and a new
`DRAFT` revision from a draft, approved, sent or rejected revision. The prior revision becomes
`SUPERSEDED`; its lines remain immutable. The preparer cannot approve their own revision.
Approval requires resolved VAT categories, known shipping, a site address for delivery and an eligible VAT-inclusive shop
price setting. `SENT` means a staff member recorded that state; it does not send a customer
message. `ACCEPTED` requires a staff-entered evidence reference to the customer's agreement.
The approval freezes the quoted price and tax-settings snapshot until its stated expiry.

Conversion locks the accepted revision, validates the same customer/branch and expiry, then calls
`createOrderInTx()` in the same tenant transaction. That service revalidates active packs and
stock, reserves only the requested base units, and applies the quote's frozen line prices and
shipping fee. Promotions, member price discounts, coupons, points redemption, manual discounts,
extra/open items cannot alter the agreed total. A rejected order rolls everything back and the
quote remains `ACCEPTED`. A successful conversion links the order and is repeat-safe. The order's
`line_amount` and pricing snapshot preserve the quote prices for receipts and partial-return
arithmetic. `10.134` snapshots the quote's delivery site on the order, and stores retail pickup
separately from restaurant pickup. Retail pickup uses a confirmed handover that consumes reserved
stock once; ordinary shipping refuses it. A free-text site is not a structured carrier address,
so automated carrier booking rejects quote site deliveries. Staff can confirm whole-order delivery
from the order page after checking the site. Neither path supports partial dispatch yet.
The resulting order still follows the ordinary payment, shipping, cancellation,
return and tax-document services. Staff must review the actual tax-document form with an
accountant before claiming it is ready for statutory filing.

Inbox Customer 360 exposes a **สร้างออเดอร์** Quick Action for staff with `order.create`.
`bmsCreateOrder(channel, customerRef, items)` derives the tenant from the authenticated context and
calls the same `createOrder()` service used by the customer/AI pipeline. It resolves the CRM identity,
uses current active-product prices, reserves every requested variant atomically, and creates the order
directly as `PENDING`; any missing product or insufficient-stock result rolls back the whole order.
Malformed baskets also fail as a whole with `INVALID_ITEM`: an empty SKU/size, zero, negative,
fractional, non-finite, or database-overflow quantity is never filtered out while the remaining
lines are quietly ordered.

Staff with `order.view` can call `bmsGenerateInvoice(orderId)` from the same panel. The invoice is a
read-only projection of the real order: line prices are the snapshots captured at order creation and
the store header comes from the current store profile/tenant name. It is rendered for preview/print
only and is not persisted as a separate invoice, payment, or tax-document record. If a coupon was
applied, the invoice shows the discount line and code alongside the item subtotal.

The admin order surfaces read the same coupon snapshot. `/admin/orders`, Customer 360 current cart,
and the Inbox recent-order preview all show subtotal → coupon discount/code → net total, while
`bms_orders.total_amount` remains the post-discount amount owed.
Inbox Customer 360 and the expandable row on `/admin/customers` also show a dedicated
"คูปองของลูกค้า" section backed by `bms_customer_coupon_wallet`, so staff can see which coupons
belong to that customer, whether each code is still available, near expiry, reserved on an in-flight
order, or already redeemed.

For chat-created orders, the post-order reply is also deterministic about the next step: it reuses
complete CRM delivery details without asking the customer to enter them again, asks only the first
missing delivery field when incomplete, and waits until those details are complete before listing
payment accounts. It lists only accounts the store has actually configured; a store with no
receiving account gets no proactive bank/PromptPay/QR suggestion.
This does not change the order lifecycle: the order is still `PENDING`, and a submitted payment
remains `PENDING` until a human confirms it.

For customer chat orders, a successful `create_order`/`reorder` always produces a deterministic
signed `/checkout?t=...` link from the persisted order; the AI model cannot replace this with a
generic admin handoff. The checkout is read-only for order lines, prices, discount, and total. It
reuses existing CRM delivery data without requiring re-entry, and shows shipment/tracking data only
when those records exist. See [Customer Checkout & Payment Wireframe](../ui/customer-checkout-wireframe.md).

Public retail storefront product pages now offer a 10-line local variant/pack cart and `/shop/[tenantSlug]/cart`
review. `POST /api/bms/retail-cart` simulates the real `createOrderInTx()` in a tenant transaction
and rolls it back, so the review shows server-calculated lines, discounts, shipping estimate and
stock availability without reserving stock. A purpose-bound, 10-minute signed review token carries
the basket and a digest of that calculation. Pack size and price are loaded again from
`bms_product_packs`; a browser-supplied pack price or conversion is never trusted. Customer
confirmation takes a transaction advisory lock
on the token nonce, rechecks that every product is active and published for both
`PUBLIC_STOREFRONT` and `ONLINE_ORDER`, then runs the same order service. A changed price, discount,
shipping estimate or stock rejects the confirmation and requires a fresh review. A repeated confirm
returns the existing order via its unique idempotency key, then derives the existing signed checkout
URL from the persisted order. The customer enters delivery and submits a pending payment through the
existing checkout; the cart cannot confirm payment. Restaurant tenants are excluded from this retail
cart, including its public links, because their online ordering requires branch, fulfillment and
hours policy. Retail catalog cards and product details show the default order branch's usable stock;
product details show its current base price;
the review remains authoritative if either changes. Live DB and browser
validation remain required before production rollout.

## Coupons (discount codes)

**Implemented** (`bms_coupons`, migration `7.21`) — `PERCENT` (capped at 100) or `FIXED` discount
codes, managed at `/admin/coupons` (`coupon.manage`, seeded to Manager + Administrator only — pricing
is margin-sensitive, so Sales/Warehouse don't get it by default). A coupon can optionally set a
minimum order amount, a total redemption cap, a per-customer redemption cap, and a start/expiry
window; `active` is a manual on/off switch independent of those.

A coupon is applied by passing `couponCode` into `createOrder()` (`lib/bms/orders.ts`) — the same
entry point used by the customer/AI chat pipeline, `bmsCreateOrder` (admin/staff), the AI tool
catalog's `create_order` tool (both customer and staff surfaces — Claude can pass through a code the
customer mentions in chat without any NLU changes, since tool-calling already extracts structured
arguments from free text), and the REST `POST /api/bms/order` endpoint. Validation and redemption
(`applyCouponInTx()`, `lib/bms/coupons.ts`) run **inside the same transaction** as stock
reservation, locking the coupon row `FOR UPDATE` before incrementing `redemptions_count` — an invalid
or exhausted code rolls back the whole order (a new `COUPON_INVALID` result status, alongside the
existing `INSUFFICIENT`/`NOT_FOUND`/`EMPTY`), the same way insufficient stock does. The resulting
discount and code are snapshotted onto the order (`bms_orders.discount_amount`/`coupon_code`) so
historical totals stay correct even if the coupon is edited or deleted afterward.

**Customer coupon discovery / wallet link** — the customer AI surface exposes read-only
`list_customer_coupons`, `list_available_coupons`, and `check_coupon` tools. AI can answer
"มีคูปองอะไรบ้าง", "อะไรใกล้หมดอายุ", typed codes, or discount questions only after those tools
return backend-verified eligibility. AI must not infer coupon use from free-form chat text such as
`ใช้ SAVE10`, `use SAVE10`, or localized variants; when staff sends a coupon, the backend assigns it
to the customer's wallet automatically and sends a signed wallet link (`/coupon/wallet?t=...`).
`list_customer_coupons` reads the
customer's wallet assignment rows
(`bms_customer_coupon_wallet`, `7.25`) when the shop has explicitly given them a coupon;
`list_available_coupons` still works as a discovery fallback for shop-wide active coupons when no
wallet rows exist. The tools evaluate active/start/expiry/total quota/per-customer quota/
minimum-order rules and may return alternative coupons if the requested code is unavailable. This is
intentionally an "auto-validate" flow, not an AI override: opening the wallet only shows coupons;
actual discount and redemption still happen later inside `createOrder()` in the same transaction as
stock reservation. Once an order is created the wallet row becomes `RESERVED`, then `REDEEMED` when
the order reaches the paid path, and returns to `ASSIGNED` if the order is cancelled before the sale
really completes.

**Release policy** — coupon quota is released only when the sale never really happened. Staff/manual
cancel (`cancelOrder()`) and the unpaid-order cron (`releaseExpiredOrders()`) return both reserved
stock and the coupon's operational `redemptions_count` in the same transaction. That cron sweeps **one bill
per transaction**, not the whole batch in one: it used to run as a single platform-wide transaction,
so a single bill it could not release — reservation drift that would drive `reserved_stock` below
zero, or, before `9.42`, any bill holding a bundle or a menu item — rolled back the run and left
*every* tenant's expired holds locked, permanently, because the next run met the same bill again.
The endpoint answered 500 and nobody noticed the job had stopped. A bill that still fails is now
reported in the response's `failed` array and stays `PENDING` for a human, while the rest are
released. It also takes an optional tenant filter so a repair (or a test) can be scoped to one shop
instead of sweeping the whole database. Rejecting a payment
slip alone does **not** release the coupon because the order remains open for a corrected slip; the
coupon is released if that order is later cancelled or auto-released. Post-sale returns/refunds do
not automatically release coupon quota because the coupon was already used on a real transaction.
Per-customer limits are enforced by counting non-cancelled matching `bms_orders` rows directly —
there's no separate redemption log table. `reorderFromOrder()` ("ซื้อซ้ำ") does not carry a coupon
over to the new order; the customer/staff must supply the code again.

**Deletion/editing guard** — once a coupon has ever been attached to an order, it cannot be deleted
or renamed, even if a cancellation later returns its redemption count to zero. Operators should
set `active=false` to stop future use while preserving order history and usage traceability.

**Operator workflow**

1. Create the master coupon at `/admin/coupons`: code, percent/fixed amount, minimum order amount,
   total redemption cap, per-customer cap, start date, expiry date, and `active`.
2. Give the coupon to a customer from Inbox by using the coupon composer or the Customer 360
   "แจกคูปอง" action. This creates or updates the customer's `bms_customer_coupon_wallet` row.
3. Check a customer's wallet from Inbox Customer 360 or by expanding the row in `/admin/customers`.
   These views show the code, state, expiry, remaining entitlement, reason it cannot be used, and
   any reserved/redeemed order id.
4. If the customer asks "มีคูปองอะไรบ้าง", asks for expiring coupons, or types a code like `SAVE10`,
   the AI must call coupon tools before replying. It can explain eligibility, but it must not
   activate or redeem a coupon from chat text.
5. The discount is applied only when an order is created with `couponCode`. If validation fails,
   order creation returns `COUPON_INVALID` and rolls back like an insufficient-stock order.
6. Payment confirmation moves the wallet to `REDEEMED`; cancelling or auto-releasing an unpaid order
   returns the coupon quota and moves the wallet back to `ASSIGNED`.

**Condition examples**

- `SAVE10`: active, not expired, quota remains, customer has not exceeded per-customer limit, and the
  cart reaches the minimum amount → passes; the order snapshot shows subtotal, discount, code, and
  net total.
- `WELCOME50`: fixed 50 baht with no minimum and assigned to the customer wallet → appears when the
  customer asks what coupons they have.
- `FLASH100`: starts tomorrow → fails before the start time; AI/admin UI should explain that it is
  not usable yet.
- `VIP25`: minimum 1,000 baht but current cart is 850 baht → fails with a minimum-order reason and
  does not reserve or redeem the wallet row.
- `LAST1`: total redemption cap is exhausted → fails even if the customer has the coupon in their
  wallet.
- A reserved order gets cancelled or auto-released before payment → quota is returned and the wallet
  state rolls back from `RESERVED`.
- A payment slip is rejected but the order remains open → the coupon is not released yet, because the
  customer can still submit a corrected slip.
- A coupon has been used on any order → do not delete or rename it; turn `active` off to stop future
  use while keeping historical orders traceable.

**Usage history** — the "ใช้ไปแล้ว" count on each coupon's row at `/admin/coupons` is clickable and
opens a per-order breakdown (customer, channel, order status, discount, net total, timestamp) via
`bmsCouponRedemptions(couponId)`. This confirms the earlier design decision holds: no dedicated
redemption table was needed — the query reads `bms_orders` directly by `coupon_code`, the same
source used for the per-customer limit check.

**Dashboard summary** — `bmsDashboard.couponSummary` (`/admin/dashboard`) shows total discount given
and total redemptions for the current calendar month, plus the top 5 codes by redemption count. Each
top code carries recent usage rows so operators can expand it and see which customer/order/channel
used the code, including subtotal, discount, net total, and order status. All values are derived from
the same `bms_orders.coupon_code`/`discount_amount` columns (no separate redemption table). The field
is **masked to `null`** for roles without `coupon.view`
(the `BmsDashboard` type resolver; it was not wired into the schema until 2026-11-24, so before that
Sales received the full summary)
(e.g. Sales, who has `report.view` and can see the rest of the dashboard) via a field resolver in
`bmsDashboard.ts` rather than a schema-level permission — this keeps `bmsDashboard` itself usable by
every `report.view` role while still hiding margin-sensitive numbers from roles that can't open
`/admin/coupons` directly.

## Reorder ("ซื้อซ้ำ")

A repeat keeps the pack size and options of each line. From the shop's screens it stays in the branch of the original order. From chat
the customer first gets the summary with today's prices and answers yes, like any other order.

Staff can recreate a past order in one click from the customer tab in Inbox or from
`/admin/customers` (see [../ui/customer360.md](../ui/customer360.md)). `reorderFromOrder()` reads
the channel/customer_ref/items of an old order and calls the normal `createOrder()` path — so the
new order gets **current** stock and pricing, not a historical snapshot. Gated by permission
`order.create` (seeded to Manager/Sales via migration `6.3__bms_order_create_perm.sql`).

On the customer surface, latest-order lookup and ownership use the canonical CRM `customer_id`, not
only the current channel key. This lets an explicitly merged customer repeat an order from another
of their identities without exposing another customer's order. The new order is attributed to the
current channel identity; staff-initiated reorder keeps the source order's identity as before.
Staff can still reorder an internally created order whose `customer_ref` is null; canonical channel
override is applied only to customer-initiated reorder.

## Shipping

A delivered, returned or cancelled shipment is final: its status and tracking number no longer change. An unpaid order is not released
automatically while a slip is waiting for review, and an order with a deposit or a payment is refused by cancel; close the deposit or
refund first.

Carrier adapter setup and live-enablement checklist: [../integrations/carriers.md](../integrations/carriers.md).

**Implemented** (`bms_shipments`): carrier = `FLASH` / `KERRY` / `DHL` / `AUSPOST` / `NZPOST` / `OTHER`.
As of August 11, 2026, shipment rows can also keep carrier-integration metadata so BMS POS+ can
progressively support real carrier-backed shipment creation and sync (`external_shipment_id`,
`carrier_last_synced_at`, `carrier_tracking_source`, `carrier_booking_*`) without changing the core
fulfillment flow. Normalized carrier events are retained in `bms_shipment_tracking_events`.

```
PENDING → SHIPPED → IN_TRANSIT → DELIVERED
                                ↘ RETURNED / CANCELLED
```

`createShipment()` moves the order from `PACKING` → `SHIPPED`, deducts stock, and records a `SHIP`
movement and source-lot allocation — all atomic. It and `shipOrder()` use the same reserved-stock
transition. A missing inventory row or short reservation aborts the order and parcel transaction;
it cannot silently omit a movement. An order already `SHIPPED` can attach its first shipment without
deducting stock again. The order lock serializes concurrent creates: repeating the same carrier,
tracking number and note returns the original shipment without another audit, stock movement or
carrier call (`replayed: true`); different details or legacy duplicate rows return
`SHIPMENT_EXISTS` for staff review. Use the tracking editor for a deliberate change. A tracking
number is optional at shipment creation and can be added later;
an order cannot reach `COMPLETED` before it's `SHIPPED`. `PICKUP` orders are refused before stock
or parcel writes. The `shipping.create` audit row commits with the shipment for REST, GraphQL and
confirmed AI-tool calls; audit failure rolls the local shipment and stock transition back. When a
configured carrier client supports
shipment creation, BMS POS+ first commits the local fulfillment transaction, releases its database locks,
and then attempts carrier booking with the shipment UUID as a stable idempotency key. A failed,
unconfigured, or unavailable carrier no longer looks like a successful booking: its typed status and
bounded error are shown in Shipping, where staff can retry with `bmsBookShipmentLive`. Flash/Kerry
currently expose only a safe scaffold here: mock mode works end-to-end for testing, but live
request/response shapes remain intentionally unverified until merchant-specific docs/keys are wired.
If staff supplies a tracking number during creation, BMS POS+ treats the parcel as already created
externally and skips carrier shipment creation to prevent duplicates. Lazada/Shopee also skip BMS POS+
carrier booking because their fulfillment remains marketplace-managed in Seller Center.

The Shipping admin page exposes `bmsSyncShipmentLive` for Flash/Kerry shipments with a tracking
number. A successful lookup stores the sync timestamp/source and advances the shipment status from
the event with the newest valid `occurredAt`. The status and event history are persisted in one
tenant transaction after re-locking and re-checking the carrier/tracking number, so a concurrent edit
cannot revive a cancelled shipment. Carrier sync never moves a status backwards and never changes a
terminal `DELIVERED`, `RETURNED`, or `CANCELLED` shipment. Carrier label links must be HTTPS; the
existing printable BMS POS+ label remains the fallback.

`POST /api/bms/shipping/sync-carriers` is the cron-secret-gated polling entrypoint. It scans up to
100 active shipments older than 15 minutes, runs five lookups concurrently, records its job run, and
skips adapters that are not configured or still marked `not_implemented`. No repository-level cron
schedule is configured yet.

Before a `PACKING` order can become `SHIPPED`, both `shipOrder()` and `createShipment()` enforce the
same address rule:

- LINE, Facebook, Instagram, Web, and TikTok Chat require a linked CRM customer with at least one
  `bms_customer_addresses` row whose `address_type` is `shipping`.
- Lazada and Shopee are exempt because the fulfillment address remains in Seller Center. TikTok in
  this codebase is a chat-sales channel, not TikTok Shop checkout, so it is not exempt.

`BmsOrder.hasShippingAddress` lets `/admin/orders` disable the send action and link to Customers,
but the service checks are authoritative and also protect REST, GraphQL, Shipping UI, and AI-tool
call paths.

Permissions: `shipping.view` / `shipping.create` / `shipping.update`.

### Customer carrier preference (chat checkout)

`bms_store_profile.enabled_carriers TEXT[]` (which carriers a shop actually uses) and
`bms_orders.preferred_carrier TEXT` (migration `7.46`) let a customer state a carrier preference
while chatting. This is a **preference, not a commitment** — the carrier that actually ships is
`bms_shipments.carrier`, chosen by staff at packing time.

- AI must never compare price/ETA between carriers (no real data for that — would be fabrication).
  `get_store_info` returns a `carrierChoiceNote` the model must read before answering. An empty
  `enabled_carriers` means the AI must not raise carrier choice at all, not offer every carrier.
- `create_order`'s tool layer double-guards: `enumVal` checks the code is a real carrier, then checks
  it's inside the shop's `enabledCarriers`; a violation throws `ToolArgError` so the model re-asks
  instead of silently storing `null`. `createOrder()` itself (the shared service, called by
  REST/reorder too) stores `null` for an unrecognized code instead of throwing — an order must never
  fail because of this optional field.
- `reorderFromOrder()` carries `preferred_carrier` forward from the original order (unlike coupons,
  which intentionally do not carry over).
- UI: `/admin/settings`' store-profile card has a multi-select "ขนส่งที่ร้านใช้" under "ค่าส่ง".
  `/admin/shipment`'s "สร้างการจัดส่ง" modal shows the requested carrier next to each order in the
  dropdown and auto-fills the carrier field only when it's still empty (never overwrites a staff
  choice); it warns when the selected carrier differs from the customer's request but does not block
  it, since the preference isn't binding. `bmsCreateShipment` is untouched — the value actually sent
  still always comes from the form.
- Not yet done: public checkout (`/checkout?t=`) does not offer carrier choice; the deterministic
  no-credential fallback in `pipeline.ts` doesn't know this slot (same gap as coupons); `/admin/orders`
  doesn't show `preferred_carrier` (only the shipment-creation modal does); no carrier webhooks (only
  polling) and no cancel-with-carrier flow yet.

### Shipping fee calculation (zones/weight, migration `7.47`)

Shipping fee is a real, collected amount, computed by one engine — `quoteShipping()`
(`lib/bms/shippingRates.ts`). The older `estimateShipping()` (flat-rate-only, destination-blind, and
never actually added to the order) was deleted, not deprecated, so there is never a second fee
formula between "shown to the customer" and "actually charged".

- `bms_orders.total_amount` still means product total minus discount (unchanged, because
  dashboard/report/digest/coupon logic all read it) — it is **not** shipping-inclusive. The amount a
  customer must pay is `total_amount + shipping_fee`, computed only at the money-collection points
  (payments/checkout/invoice); old orders default `shipping_fee` to 0 so historical totals don't move.
- Precedence: `carrier` → `zone` → `flat` → `none`. A `fee: null` result must never be guessed as 0.
- `lib/bms/shippingZones.ts` has no imports (usable from client components; avoids a circular import
  with `storeProfile.ts`, which needs `parseZoneRates`/`parseWeightTiers` for validation). Zones are
  3 tiers only — BANGKOK / PERIMETER / UPCOUNTRY (Bangkok + the 5 surrounding provinces vs. everything
  else) — deliberately not a full 77-province table, since a long hand-typed list is itself a source
  of typos. `normalizeProvince()` strips `จ.`/`จังหวัด` and known aliases (กทม/Bangkok/bkk).
- **"Unknown ≠ guess" is the core rule here — do not make this smarter without re-reading this note:**
  - Unknown province → falls back to `flat`, never a guessed zone (a wrong zone guess is silent
    mischarging).
  - Any item missing `weight_grams` → `sumItemWeightGrams()` returns `null` for the whole order (never
    a partial sum), skips the weight surcharge, and adds a warning.
  - `guessProvinceFromAddress()` only recognizes special-cased free-text names and always flags
    `provinceIsGuess: true` plus a "should confirm before charging" warning — needed because existing
    address rows have no structured `province` column, so without a guess the zone mode would never
    apply to existing customers.
  - `mode: carrier` with no key/client configured falls back to zone/flat with a warning instead of
    returning a made-up live-looking price.
- The fee is computed at two points because identity-first checkout collects the address **after**
  order creation: (1) inside `createOrder()`'s transaction (`computeOrderShippingFeeInTx`, usually
  flat/0 since there's no address yet; failures are caught and return 0 so a fee that can't be
  computed never rolls back the reserved order/stock), and (2) `recalculateOrderShipping(tenantId,
  customerId)`, called from both `checkout.ts`'s PATCH handler and the `save_customer_checkout_details`
  tool once an address arrives (deliberately not called from inside `customers.ts` itself, to avoid a
  circular import with `orders.ts`). Recalculation only touches `PENDING` orders with no
  `PENDING`/`CONFIRMED` payment yet — an order a customer already paid at the old total is never moved.
- UI: `/admin/settings`' store-profile card has a "ค่าส่ง" section for mode (flat/zone/ask-carrier),
  origin province/postcode, a zone-rate `Form.List`, and a weight-tier `Form.List`. `/admin/products`
  has a weight-in-grams field next to cost price. `/checkout` shows a "ค่าจัดส่ง" line (free = "ฟรี").
  The chat order-confirmation message breaks out product total / shipping / grand total whenever
  shipping is non-zero, so the customer doesn't see a total higher than what was discussed without
  explanation. Product weight is stored in whole grams; fractional input is rejected instead of
  being truncated.
- Store profile shipping inputs are checked on save: flat rate and free-shipping threshold must be
  nonnegative satang amounts; estimated days must be nonnegative whole numbers with minimum no
  greater than maximum. An older invalid flat rate is not quoted as a negative charge: the estimate
  returns an unavailable fee and a warning until an Administrator corrects the settings. An invalid
  free-shipping threshold is ignored with a warning. Unrelated profile edits preserve old values.
- `get_shipping_estimate` accepts `province`/`items` and its description tells the model to read
  `warnings` before answering (guessed province/incomplete weight must be disclosed as an estimate).
  `save_customer_checkout_details` accepts `province`/`postcode` and is told never to guess a province
  from free-text address itself.
- Carrier-quoted rates are a seam only (no live key/docs yet): `CarrierClient.quoteRate?()` is
  optional; `flash.ts`/`kerry.ts` return `unconfigured`/`not_implemented`; `mock.ts`'s
  `buildMockRateResult()` deliberately does not try to mimic real Flash/Kerry rates and is tagged
  `source: "mock"`, which `quoteShipping()` turns into a "do not use for real charging" warning. Mock
  is disabled in production the same way carrier tracking mock is.
- Not yet done: no per-carrier rate table (one zone-rate set applies to every carrier); no dimensional
  weight; addresses are still one free-text field plus optional `province`/`postcode` (no
  district/subdistrict split, no backfill of old addresses); `/admin/orders` doesn't show
  `shipping_fee`; REST `POST /api/bms/order` doesn't accept province; bulk product import doesn't
  accept a weight column; no live carrier rate API (see above).

## Purchase Orders (supplier replenishment)

See [inventory.md](inventory.md) — Purchase Orders are documented there since receiving stock is
what actually moves inventory.
