# Android Kiosk TAKEAWAY self-checkout: design and release gates

**Status (30 พ.ย. 2026): design only / No-Go for QR self-checkout.** The Android
source has a maintenance-only LAN printer setup and a synthetic test page. The
restaurant guest still submits proposals; a cashier accepts, settles and issues
the existing pickup queue. No bill-bound payment-provider account, webhook,
automatic POS sale, paid-receipt print job, target printer or field evidence has
been supplied. Never label a generated amount QR as proof of payment.

## Product boundary

Start with one restaurant branch, TAKEAWAY, one verified QR provider and an
explicitly allowlisted menu. DINE_IN, mixed/split checks, member benefits,
manual discount, deposits, pharmacy and Emergency Offline stay at the register.
The shared branch URL is not a physical device identity. A request code is not
a pickup queue number. The public kiosk, the native maintenance credential,
the provider transaction and the POS cashier have separate authority.

| Customer stage | Required server fact | Wording on the kiosk |
| --- | --- | --- |
| Review | Fresh quote, branch, availability, immutable fingerprint | Exact lines and final payable amount, or ask for a new review |
| QR active | Provider-created attempt bound to that quote/order | Awaiting payment confirmation, provider expiry and recipient |
| No provider result | Attempt still pending | Payment has not been confirmed; never assert that the customer did not pay |
| Provider unavailable | Status cannot be reconciled | Do not pay again; show request code for staff |
| Provider successful, POS not sold | Verified provider event and a pending POS operation | Funds received; staff/system reviewing the order; no pickup number |
| POS sold, queue missing | Committed sale and confirmed payment | Paid; pickup number unavailable; staff retries the same order |
| Queue issued | Existing pickup queue row for the paid order | Large queue label and PREPARING/READY/COLLECTED status |

An operator-visible recovery list must include late success after QR expiry,
duplicate funds, a provider-paid/POS-pending case, a sold/no-queue case and an
unknown printer result. No automatic second charge, second order, second queue
number or blind print retry is allowed. A stale status read must preserve
unknown, not fabricate a payment decision. No wait time is shown without a
verified source.

## Target transaction sequence

1. Create a server-quoted, versioned TAKEAWAY checkout and a bounded stock
   reservation. Do not send kitchen work while the payment is still uncertain.
   This is a new lifecycle: current kiosk acceptance already reserves stock
   **and sends a kitchen round before payment**, so attaching a QR to the old
   acceptance endpoint would cook unpaid food.
2. Create one provider attempt for the exact tenant, branch, order, amount and
   THB currency. Save only the provider reference and bounded display data;
   secrets remain server-side. The provider's real expiry governs the QR.
3. Authenticate the webhook over its raw body, deduplicate the event, then
   verify the provider transaction against the frozen checkout. Reconciliation
   reads provider status after missing/late events; public status polling never
   calls the provider directly.
4. Complete money, stock, tax document, audit and the pending order through the
   existing POS service transaction. The guest and Android device never gain
   cashier PIN or POS token authority. Publish kitchen work only after the
   agreed payment/commit boundary; preserve an outbox/recovery record if a
   post-commit dispatch fails.
5. Call the existing `issuePickupQueueAfterSale()` for that committed order.
   Its one-order uniqueness is the retry guard; an issue failure cannot undo
   a paid sale. KDS/staff authority moves the queue to READY/COLLECTED.
6. Only a confirmed paid order and its own pickup label may yield a receipt
   print job. The server assigns the job to a verified physical device or
   explicitly chosen branch printer, never to the shared URL or a browser
   supplied device id. Unknown/partial writes require staff inspection before
   manual retry. A printer outage cannot roll back the payment.

## Proposed state machines and evidence

These are design contracts, not implemented tables or API states. A transition
must compare the locked current state, immutable quote version and provider
reference inside a tenant transaction; a duplicate event returns the existing
result. Keep an append-only, redacted event/decision record alongside each
mutable aggregate.

| Aggregate | Proposed states | Transition authority |
| --- | --- | --- |
| Quote/reservation | DRAFT → QUOTED → RESERVED → CONSUMED or EXPIRED | Server-priced menu/stock check; expiry worker only releases the same reservation |
| Payment attempt | CREATED → AWAITING → VERIFIED or FAILED/EXPIRED/REVIEW | Provider lookup matched on merchant, attempt, order, branch, THB and exact minor-unit amount |
| POS sale | NOT_STARTED → COMMITTING → SOLD or REVIEW | Existing POS transaction, with one stable sale key; an uncertain response is looked up before retry |
| Pickup queue | MISSING → PREPARING → READY → COLLECTED; CANCELLED by staff | Existing `pickupQueue` service and KDS/staff; one queue row per sold order |
| Print job | PENDING → CLAIMED → SENT or UNKNOWN/FAILED → STAFF_REVIEW | Server assigned device/printer, with a unique receipt version and job key |

Do not interpret `EXPIRED` as unpaid: the attempt must be reconciled with the
provider before another payment is offered. A verified payment is durable even
when POS or queue creation fails. `SENT` means bytes were written, not proof
that a customer received paper. A staff retry needs the same receipt/version,
an explicit decision and an audit trail; it may produce a marked duplicate.

## Provider adapter contract to implement after selection

The provider adapter needs `createAttempt(idempotencyKey, merchant, order,
amountMinor, currency)`, `getAttempt(providerReference)` and a raw-body webhook
verifier. Persist the attempt and response IDs, expiry, event ID/digest and
redacted status evidence; never store a full QR payload in a public log.
Creation timeout first queries by the same idempotency key or merchant
reference. Webhook processing must be bounded, signed, deduplicated and safe
out of order. A scheduled reconciler claims due attempts in bounded batches;
it does not run from guest polling. The selected provider's official contract
must resolve whether a second QR can be created after expiry, how late money
arrives and how refunds actually work. If it cannot, that provider is No-Go.

## Printer capability matrix

| Transport | Source status | Required field gate |
| --- | --- | --- |
| LAN ESC/POS raw TCP | Maintenance setup, private IPv4 entry, DNS-SD discovery, status check and synthetic raster test page only | Confirm `DLE EOT`, Thai print, QR scan, 58/80 mm, cover/paper error and partial-write behavior on the exact printer |
| USB host | Not implemented | Select printer and Android model, verify USB permission, disconnect/reconnect and vendor protocol |
| Built-in OEM | Not implemented | Select kiosk model, SDK and firmware; obtain vendor test device |
| Bluetooth | Not implemented | Select device pair, Android permission model and reliability tests |

The native app has no guest JavaScript print bridge. A real receipt job needs
a separate authenticated server contract and a POS-backed receipt payload;
the maintenance test page is never a receipt.

## Authorization decision required before automatic settlement

`AGENTS.md` currently requires RBAC, cashier PIN and explicit human
confirmation for sensitive POS mutations. A provider webhook is external
payment evidence, **not** a cashier. Automatic settlement needs an explicitly
approved, tightly scoped service actor and an update to that policy. Until it
is approved, a safe pilot may show verified provider funds to staff while the
cashier confirms the existing POS settlement with their own PIN. Do not use an
embedded PIN, a forged user, the kiosk maintenance credential or a cron secret
to bypass this boundary.

## Provider and printer selection gates

- Select a provider only after checking its current official API contract,
  merchant identity, dynamic QR, webhook authentication, transaction lookup,
  expiry, late/duplicate payment, refunds and sandbox. A configured receiving
  account or the POS's amount-bearing PromptPay QR is insufficient. Record the
  owner of each merchant account and the exact pilot branch. Provider calls
  cannot be enabled without test credentials and an approved account.
- Select an Android model, firmware, MDM/DPC and printer model. The source
  currently supports maintenance-only **private IPv4 raw TCP ESC/POS** setup,
  `DLE EOT` status checks, 58/80 mm raster and a synthetic Thai/QR test page.
  DNS-SD only discovers printers that advertise `_pdl-datastream._tcp.`;
  manual entry is available. USB, Bluetooth and embedded OEM printers require
  a separate verified hardware driver. Actual paper, Thai glyphs and QR scan
  must be tested before release.
- A separate release gate requires restored-DB tenant/RLS/grant and rollback
  tests, provider sandbox success/failure/late-event tests, POS/KDS/queue/receipt
  end-to-end tests, physical printer tests, signed APK, locked target device,
  network-loss recovery and operator sign-off. Source/build success alone
  remains No-Go.

Related contracts: [payment.md](payment.md), [pos.md](pos.md),
[agent-invariants.md](../agent-invariants.md),
[Android source](../../apps/kiosk-android/README.md).
