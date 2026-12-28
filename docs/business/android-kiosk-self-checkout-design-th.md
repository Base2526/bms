# Android Kiosk TAKEAWAY self-checkout: design and release gates

**Status (1 ธ.ค. 2026): assisted review quote implemented; QR self-checkout No-Go.**
Migration `10.156` now binds new assisted request keys to the normalized basket,
branch, mode and submitted catalog quote. It adds a default-off branch QR
preference only; there is no management writer or checkout/payment runtime for
that flag. Its DB contract has not run because no disposable restored DB exists.
The pure `restaurantKioskSelfCheckoutPolicy` contract compares exact merchant,
tenant, branch, checkout, version, satang amount, THB and provider reference;
late/different success goes to staff review, and uncertain printer output
cannot be retried without a human tray check. It is not wired to a payment
provider, database checkout or Android print worker and cannot produce PAID.
The assisted recheck now sends quote version explicitly from Android and keeps
old encrypted submit bodies replayable. Guest reads expire after 24 hours and
use no-store; the manager trace rejects voided or payment-unconfirmed PAID
claims. This does not implement future phone tracking or QR checkout status.

## Implementation ledger (1 Dec 2026)

| Area | Verified in source | Engineering still required | External evidence/owner |
| --- | --- | --- | --- |
| Assisted request | Native review quote, device attribution, cashier acceptance, POS-backed status; `10.156` rejects changed-payload replay | Restore-DB migration, RLS, concurrency and transaction proof | Engineer/DB operator supplies disposable restored database |
| Prepayment checkout | Read-only catalog quote only | Final POS-priced versioned quote, expiring stock reservation, changed-quote acknowledgment, no-kitchen prepay lifecycle | Engineer; DB proof required before release |
| QR money | Default-off branch column and pure binding/transition guards only | Provider adapter, authenticated raw-body webhook, attempt/event store, reconciliation, late/duplicate review and staff worklist | Owner selects merchant provider and supplies sandbox/API contract, without posting secrets |
| POS and queue | Assisted cashier sale and existing pickup queue | Separate provider-paid cashier PIN settlement, after-sale kitchen dispatch and same-order queue retry | Owner confirms cashier-confirmed policy; engineer implements and DB-tests |
| Android receipt | LAN discovery/configuration, synthetic test page and pure unknown/retry guard only | Server device-bound sale receipt job, native claim/write/unknown handling, staff reprint audit | Owner selects Android/printer models; engineer tests real paper and fault cases |
| Reports/status | Assisted request trace and source-limited report | Separate checkout evidence/status/review views; source-line allocation before net/VAT/refund claims | Engineer; provider and DB test evidence |

**Go/No-Go:** assisted pilot remains **No-Go** pending restored-DB and physical
pilot evidence. QR self-checkout remains **No-Go** because the prepay lifecycle,
provider integration, cashier settlement and receipt pipeline are absent. A
passed build, emulator run or pure contract does not establish real money or
paper output. No auto-settlement exception has been approved; the proposed
pilot requires the authorized cashier's own PIN.
The Android source has a maintenance-only LAN printer setup and a synthetic test page. The
restaurant guest still submits proposals; a cashier accepts, settles and issues
the existing pickup queue. No bill-bound payment-provider account, webhook,
automatic POS sale, paid-receipt print job, target printer or field evidence has
been supplied. Never label a generated amount QR as proof of payment.

The native restaurant cart now requests a fresh server catalog quote before the
guest can submit. It shows the branch, priced lines and the server quote, then
sends a versioned branch/mode/line fingerprint; the server recomputes and rejects
a changed quote before creating a proposal. This read-only quote does **not**
reserve stock, include final POS VAT/discounts, create a sale, issue a queue or
open a QR attempt. A cashier still reviews and settles the accepted check.
New native proposal submissions can also carry a verified physical-device
credential. Migration `10.155` records the same-branch device ID for manager
trace; public/legacy requests remain unknown. This is the identity prerequisite
for a future device-assigned print job, not an implemented receipt pipeline.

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

Source audit for the next implementation: `listRecentPosSales()` in
`apps/web/lib/bms/pos.ts` builds the authoritative receipt payload but its
existing caller is scoped to a POS device and the object contains member
details. The Kiosk must not call the POS recent-sales route or copy that object
to the guest. Extract an exact-order, tenant/branch-checked receipt projection
from the same POS snapshot, omit member and payment reference data unnecessary
for paper, and create the job only after the POS sale and real pickup number
exist. The existing `KioskLanPrinter.printTest()` writes a synthetic raster;
it has no sale-receipt renderer, claim/ack protocol or server audit. A device
claim must bind the private submission proof to a verified kiosk credential
in a tenant transaction. A lost ack after any bytes are written becomes
UNKNOWN/STAFF_REVIEW, never a blind resend. This is outstanding engineering
work, followed by printer-model, Thai, QR, paper-out and reboot tests.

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

As of 1 Dec 2026 the owner has confirmed: no merchant provider or sandbox
account, no selected Android/printer model, and no approval for automatic POS
settlement. The pilot must use a cashier's own POS PIN. These are release gates,
not implementation defaults. The quote API is usable for assisted review only;
it must not be relabeled as a payment checkout.

Official-document research, **candidate only**: Omise PromptPay exposes a
bill-created source/charge with THB minor units, a QR document, expiry and
`charge.complete`; its current webhook guide specifies HMAC-SHA256 over
`timestamp.raw_body` with a base64-decoded secret and a signature rotation
format. Its PromptPay guide says those charges cannot be voided or refunded
through Omise. Therefore the owner must resolve a documented manual refund
procedure or choose a different provider before selection. This document does
not select Omise or authorize an adapter without an account and sandbox tests.
Sources: [PromptPay](https://docs.omise.co/promptpay),
[Webhooks](https://docs.omise.co/api-webhooks).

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

## Verification recorded on `codex/kiosk-qr-pilot` (1 Dec 2026)

| Command | Observed result | Limit |
| --- | --- | --- |
| `node ../../scripts/run-contract-tests.mjs pure restaurant-kiosk-contract` from `apps/web` | 16 passed, 0 failed | No database or provider |
| `npm run gate` from `apps/web` after `10.155` work | typecheck/build passed; pure 4,065 passed, 6 skipped, 0 failed | No DB suite or live money |
| Android Gradle `:app:testDebugUnitTest :app:lintDebug` after native device attribution | 34 JVM tests passed, lint passed | No attached Android device or printer; no APK release build in this change |
| `node scripts/restaurant-kiosk-browser-smoke.mjs` against local production build | 8 fixture viewports passed, including 390×844 and 320×700 | Mock API; does not exercise native Android quote or POS |
| `node scripts/restaurant-kiosk-admin-browser-smoke.mjs` against local production build | Thai/English manager trace passed at 1440/800/390 px, including known native vs unknown legacy device | Fixture API, not DB proof |
| `node scripts/android-kiosk-manual-browser-smoke.mjs` against local production build | Thai/English manual passed at 1440/390 px with no horizontal overflow | Fixture login, not operator sign-off |
| DB contract runner for device attribution | Could not start: `POSTGRES_HOST`/`POSTGRES_DB` test configuration absent | Migration/RLS/FK still unproved on restored DB |

No restored-DB contract, provider sandbox, instrumentation on target hardware,
cashier-to-kitchen end-to-end, physical Thai print, paper-error or MDM evidence
was available for this branch. The release decision remains **No-Go**.
