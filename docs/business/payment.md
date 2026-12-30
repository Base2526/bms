# Payments

> Android restaurant Kiosk QR self-checkout remains a [No-Go design](android-kiosk-self-checkout-design-th.md).
> The maintenance-only LAN printer test and POS-backed queue-status display do not create a
> bill-bound provider payment attempt. The current Kiosk still requires cashier settlement.
> Android now checks a branch-bound catalog quote fingerprint at review and
> submission. This is neither a stock reservation nor payment evidence.
> `10.155` may identify the native device that submitted a proposal, but that
> credential never confirms funds or permits settlement.
> Migration `10.156` only tightens assisted proposal replay and adds a default-off
> branch QR preference. Neither creates a provider attempt, payment event, or
> payment authority. No provider merchant account or sandbox has been selected.
> Pure self-checkout guards require exact attempt terms and route late or second
> success to staff review, but no authenticated provider adapter calls them yet.
> Assisted guest status is limited to 24 hours and is not phone tracking for a
> future QR checkout. Manager trace requires a confirmed payment and non-voided
> POS order before calling a linked line PAID.

See the [Android Kiosk operator guide](android-kiosk-operator-guide-th.md) for
the current cashier-confirmed payment workflow and its reporting/recovery steps.

> Entry point: [CLAUDE.md](../../CLAUDE.md) · Tools: [../ai/tools.md](../ai/tools.md) · Data: `bms_payments` ([../architecture/database.md](../architecture/database.md))

An order cannot move to `PAID` without payment verification, and **only the backend confirms
payment** — AI may assist by reading a payment slip, but it never decides the outcome itself.
The legacy `bmsPayOrder`/`POST /api/bms/order/:id/pay` Boolean adapters now refuse a bare
order-ID transition. Staff open the Payment page from a pending order, record the actual payment
if needed, review its identity/method/amount, and explicitly confirm it with `payment.confirm`.
`confirmPayment()` commits the payment, order, loyalty effects and audit together.
When the order already has a payment waiting for confirmation, the record form names it and asks before
adding another. This is a warning on that screen only: REST and the staff assistant still accept a second one.
If a confirmation response is lost after commit, calling it again for the same payment ID returns
`CONFIRMED` from the locked payment row without earning points, auditing or notifying twice.
This is source-tested; the new concurrent restored-DB contract is pending an isolated database.
REST and GraphQL order cancellation/whole-order return are separate goods workflows: they require
an explicit human confirmation, branch access, and an actor audit in the same stock transaction.
Returning goods does not itself refund a confirmed payment; the payment refund workflow is separate.

## Methods & lifecycle (`bms_payments`)

Methods: `BANK_TRANSFER` / `QR` / `CARD` / `TIKTOK` / `CASH` / `WALLET` / `STORE_CREDIT`.

```
PENDING → CONFIRMED → REFUNDED
        ↘ REJECTED
```

`CONFIRMED` is atomic with the order transition `PENDING → PAID`. Both rows are locked and the
operation is refused if the order is no longer `PENDING`; a confirmed payment can no longer be
committed while silently leaving its order pending. Full-payment submission derives product total,
shipping, and cash rounding from the locked order and never trusts a client amount.

GraphQL and the legacy REST confirm/reject/refund adapters all require a signed admin session,
derive the tenant from that session (including the established drill-down cookie), and re-check
`payment.confirm` or `payment.refund` immediately before execution. The service writes the sensitive
transition's audit row in the same tenant transaction as the payment/order state change.

Migration `9.15` retains `confirmed_at`, `rejected_at`, and `refunded_at`. Reports use the event
timestamp in `Asia/Bangkok`, so a refund completed tomorrow appears tomorrow even when the original
sale happened today. POS partial/split refunds use the completed allocation amount/time; a whole
non-POS refund uses the payment row. This avoids both missing partial refunds and double counting a
fully refunded split payment.

## Public checkout

Every successful customer chat order receives a signed `/checkout?t=...` link generated from the
persisted tenant/order pair. `GET/PATCH /api/bms/checkout` reads the order snapshot and reuses CRM
recipient/phone/default shipping address; the form renders only missing fields unless the customer
explicitly chooses to edit existing data. Lazada/Shopee remain in Seller Center.

`POST /api/bms/checkout/payment` accepts only JPG/PNG/WEBP slips up to 8 MB and only
`BANK_TRANSFER`/`QR` methods backed by the shop's currently configured BANK/PromptPay account. The
amount always comes from the order, not the browser. `submitPaymentOnce()` locks the order and
returns an existing `PENDING`/`CONFIRMED` payment to prevent duplicate submissions; a `REJECTED`
payment may be replaced. A successful upload creates `PENDING` only and requires the existing human
Confirm action before the order becomes `PAID`.

Public checkout API requests pass separate IP and hashed-token limits (per minute: read 120,
delivery edit 30, slip submission 10). The IP limit precedes request-body parsing; a denied request
returns 429 with Retry-After and no-store. Delivery JSON is bounded to 16 KiB on the actual stream
and must be an object. A concurrent order-state rejection from `submitPaymentOnce()` remains a
failed checkout result. These guards do not cover the server-rendered checkout page, which reads
the service directly. See [retail readiness](retail-omnichannel-readiness.md) for verification scope.

## AI slip verification

`verifyPaymentSlip()` loads and normalizes the image (only a `files` row of the paying tenant: the
slip URL is free text from `payment.submit`, so `loadSlipImage` binds `files.tenant_id` and a legacy
slip without a tenant falls back to manual checking — `payment-slip-tenant-db-contract`), obtains the active provider through
`lib/bms/slipReaders/index.ts`, calls the provider-neutral `SlipReader` contract, and compares the
extracted amount against the expected backend amount. The current adapters are
`lib/bms/slipReaders/anthropic.ts` and `lib/bms/slipReaders/qwen.ts`; provider selection now lives
in the slip-reader registry, so adding an internal OCR service must be done as another registered
adapter rather than adding provider logic back into `payments.ts`.

Provider output is untrusted: the reader accepts only the exact `amount` / `date` / `ref` / `bank`
JSON contract and applies a bounded request timeout. Since OCR is read-only, a runtime provider
failure may retry the configured fallback once; each attempt consumes/records usage independently.
If both fail, the flow falls back to manual review. Verification is still **advisory only** and never changes payment
status; a human with `payment.confirm` must click Confirm. Without available AI credentials,
credits, or a readable slip image, the service asks the human to check manually.

## Permissions

`payment.view` / `payment.submit` / `payment.confirm` / `payment.refund` — refunding additionally
requires Manager-level approval in practice (permission is granted narrowly).

## POS settlement

POS payment rows are created as `CONFIRMED` inside the same transaction that marks the order paid,
fulfils stock, allocates lots, and issues the abbreviated tax document. A bill may have multiple
payment rows, but their rounded total must equal the server-computed amount. Browser-supplied product
prices and pack conversions are never authoritative.

Goods return and money settlement are deliberately separate. `bms_pos_returns`/return-item rows
record the accepted goods and restored stock; `bms_pos_refund_allocations` allocates the net refund
against the original confirmed payments. Cash completes immediately. Non-cash methods stay pending
until a user with `payment.refund` records an external reference, and the register shift cannot close
while one of its allocations is pending. Full workflow: [pos.md](pos.md).

## Internal receivables statement

`bmsArStatement(accountId)` requires `ar.view` and derives the tenant from the authenticated
session. `getArStatement()` reads the account, nonzero invoice balances, overdue amounts and recent
events from `bms_ar_ledger` in one SQL snapshot. It compares the cached account/invoice amounts
with that ledger and displays a mismatch warning. The result is bounded to 200 invoices and 200
entries, with explicit truncation flags. This is an internal preview: it does not issue a tax
document, send a reminder or alter AR. Credit after a paid return remains a negative balance rather
than an invented incoming payment. See [construction-material release evidence](building-materials-release-evidence-2026-11-19.md).
