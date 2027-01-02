# Agent invariants (domain detail)

Detailed, per-domain rules moved out of [../AGENTS.md](../AGENTS.md) so that file stays small enough
to load into every session. **AGENTS.md carries the short version of each rule; this file carries the
reasoning, the file/migration references, and the failure mode each rule prevents.**

Read the matching section here before changing code in that domain. If a rule here and the code
disagree, inspect the migration and the service implementation before changing behavior — then fix
whichever is wrong, in the same change.

## Contents

- [AI tool-calling (two surfaces)](#ai-tool-calling-two-surfaces)
- [Authentication identity and registration](#authentication-identity-and-registration)
- [Public customer checkout (signed link)](#public-customer-checkout-signed-link)
- [Carrier booking and tracking sync](#carrier-booking-and-tracking-sync)
- [POS and tax](#pos-and-tax)
- [Retail Local deployment](#retail-local-deployment)
- [Restaurant POS (dine-in)](#restaurant-pos-dine-in)
- [Restaurant opening and campaign planning (`10.173`)](#restaurant-opening-and-campaign-planning-10173)
- [Board game cafe](#board-game-cafe)
- [Product catalog: variants, sales surfaces, and stock policies](#product-catalog-variants-sales-surfaces-and-stock-policies)
- [Restaurant online ordering (chat, delivery, sold-out)](#restaurant-online-ordering-chat-delivery-sold-out)
- [Membership and loyalty points](#membership-and-loyalty-points)
- [Branch inventory operations](#branch-inventory-operations)
- [REST route authentication and tenancy](#rest-route-authentication-and-tenancy)
- [POS and backend recheck rules (2026-12-07)](#pos-and-backend-recheck-rules-2026-12-07)
- [Reserved stock: who is holding it](#reserved-stock-who-is-holding-it)
- [AI provider selection, BYOK, and health](#ai-provider-selection-byok-and-health)
- [Follow-up automation scheduler](#follow-up-automation-scheduler)
- [Redis usage (pub/sub, cache, sessions, job runs, request metrics)](#redis-usage-pubsub-cache-sessions-job-runs-request-metrics)
- [Realtime invalidation architecture](#realtime-invalidation-architecture)
- [Observability (`/admin/system-health`)](#observability-adminsystem-health)
- [i18n coverage](#i18n-coverage-what-bilingual-actually-means-today)
- [Frontend and CSS Modules](#frontend-and-css-modules)

## AI tool-calling (two surfaces)

**Owner request history (`10.164`)**: staff/customer requests get a server UUID shared by the
redacted 90-day history row, usage event metadata and tool audit `request_id`. Administrator-only
tenant reads are checked server-side, including platform drill-down; other roles cannot read via
GraphQL. The `/admin/ai-history` layout uses the same fresh, revocation-aware admin context and
requires the signed acting-tenant flow for a platform admin before mounting Apollo reads. A denial
routes the user back to an accessible admin page; it never relaxes the GraphQL check. No raw prompt,
reply or tool arguments enter `ai.tool_call` or operational logs. Customer
text is omitted in this history; staff text is visibly redacted/omitted. Usage, ledger and audits
remain independent sources of accounting and business evidence. Unknown provider cost is `NULL`,
shown with unpriced-call count. A displayed answer never verifies a tool action. Email proposals
retain pending/confirmed/sent/unknown independently of file creation and require the same tenant,
actor and file when linked to a request. Old usage without a history UUID has no reconstructed text.

Since 2026-07, Claude drives two separate tool-calling surfaces over the same runtime
(`apps/web/lib/bms/tools/runtime.ts`) and catalog (`apps/web/lib/bms/tools/catalog.ts`):

- **Customer** (`lib/bms/pipeline.ts`, reached from every channel webhook + the chat playground) —
  only customer-safe tools (`customerTools()`): live-catalog discovery (`search_products`,
  `browse_catalog`, `list_new_arrivals`, `find_alternatives`) backed by
  `listSellableProducts()`/`resolveSellableProduct()`/`findAlternativeProducts()` in
  `lib/bms/products.ts` — always active + in-stock, queried fresh on every call with no cache to
  invalidate — plus read product/stock/own-order-status and `create_order`/`submit_payment`/
  `reorder`/`subscribe_restock_notification`. No sensitive tool is ever exposed here.
  Out-of-stock/not-found replies must offer a verified alternative size or product from these tools
  rather than ending at "not found", and the model may create a restock subscription only after the
  customer explicitly opts in. The server verifies the current customer message, an affirmative
  reply to the immediately preceding offer, or a server-rendered restock choice; subscription and
  audit commit together, with a hashed consent fingerprint instead of raw text. AI-first; falls back
  to the old deterministic rule-based path only
  when the tenant has no AI credentials or has exhausted its shared-key quota — never mid-loop, to
  avoid duplicate writes.
  Post-order delivery collection is **identity-first and PII-minimizing**: `get_customer_checkout` /
  `save_customer_checkout_details` resolve the customer only from the server-established
  `(tenant_id, channel, customer_ref)` identity — never from an id the model supplies — and the read
  tool returns completeness only (booleans, an address count, ordered `missingFields`, and an address
  label solely when it matches a generic allowlist). **Do not "helpfully" widen it to return the raw
  recipient name, phone, or address**: the model needs to know only whether to ask, and returning the
  values would ship CRM PII into a prompt and a provider log for no behavioral gain. The write tool
  persists only the fields the customer explicitly sent in that message, keeps omitted fields, and must
  not be called merely to reconfirm existing data. When a shop has no configured receiving account, the
  customer surface must not name a payment channel at all — see `lib/bms/paymentConfiguration.ts`; do
  not reintroduce a hardcoded bank/PromptPay/QR example anywhere on this surface.
  General-shop and pharmacy conversations share one tenant-scoped CRM identity: normalize the
  server-established `(channel, customer_ref)` through `customerIdentity.ts`/`customers.ts` and keep
  orders, conversations, restock subscriptions, and pharmacy assessments linked to that canonical
  `customer_id` (migration `7.74`). Canonical own-order history and reorder may span channels, but
  `submit_payment` must select only a `PENDING` order on the current channel and must use
  `submitPaymentOnce()`; never reuse broad canonical history for payment selection. Pharmacy patient
  memory is server-side only and may reuse only consented, customer-confirmed, relationship-matched
  safe fields. Current-message values win, stale age is dropped, and none of identity lookup,
  payable-order selection, or patient-memory retrieval belongs in the model tool registry.
  Website chat establishes that key through `webChatSession.ts`: only a valid tenant-bound signed
  session may resume its internal ref. An unsigned legacy id starts a new identity, never claims old
  history; invalid/expired signed sessions fail with 401. Bearer tokens must not enter CRM or prompts.
  Customer merges require `customer.edit`, a fresh actor/tenant/pair-bound server preview and explicit
  staff verification evidence/confirmation. Customers and both assistant surfaces share the review
  dialog; AI cannot supply proof. The merge and its `customer.merge` audit commit together, with the
  authenticated revision actor, or roll back together. Never restore a direct unreviewed merge path.
- **Staff** (`graphql/bmsAssistant.ts`, UI `/admin/assistant`) — `staffTools(perms)` filtered by the
  calling admin's own RBAC permissions; `runtime.ts` calls `requirePermission()` again immediately
  before execution. Read tools and non-sensitive writes execute directly; sensitive tools (refund,
  cancel order/PO/shipment, adjust stock, merge customers,
  confirm/reject payment, email a generated report to an address) are **propose-only** — the tool returns a proposal object instead of
  executing, and the UI's Confirm button fires the pre-existing permission-gated GraphQL mutation
  (e.g. `bmsRefundPayment`). The model never executes a sensitive action itself.

  The same staff boundary now also serves additive `bmsWorkAssistant` in the global admin Drawer.
  It adds deterministic bilingual guide/capability retrieval, bounded current-page hints, citations,
  and accessible deep links; it does not add a third tool runtime or a wider permission surface.
  `currentPath`/`pageId` are retrieval context only. POS-only users remain outside `/admin` and get
  deterministic POS guide search without GraphQL/AI access; device+cashier authorization stays on
  `/api/pos/*`.
  Back-office POS discrepancy questions are staff reads through `analyze_pos_shift` with
  `pos.shift.report.all`: the tool may resolve a shift from `shiftId`, latest/date/device filters,
  POS `orderId`, or receipt number, then returns the existing shift report/export facts. It compares
  a user-supplied counted-cash amount without saving it, never calls the register device route, and
  must not reveal hidden expected cash for an open blind-close shift.

Every tool attempt is centrally audited as `ai.tool_call` (success/error/denied/proposal) without raw
arguments or prompt content. Successful A2 writes also keep their domain audit action, and confirmed
A3 actions are audited by the existing mutation. Shared-key quota is consumed once before a loop,
not once per Claude round-trip.

Customer QA evidence (`10.53`) is separate from audit and never serialized into customer results.
It links exact source messages and bounded allowlisted tool snapshots under forced tenant RLS.
Missing/omitted provenance is PARTIAL, persistence failure is FAILED, legacy is NOT_CAPTURED;
none is a factual verdict. Savepoint failure must preserve the message pair and must never retry
a business action. Staff runtime remains compatible but is not captured. See [ai/quality.md](ai/quality.md).
Preserve the final pipeline digest through persistence; never replace it with a hash of changed
text and claim a match. Recheck source-message roles/links and retained call counts; integrity
failures cannot be COMPLETE. Expired headers and snapshots stay hidden even before cron cleanup.

BMS presales has one narrow deterministic write outside the model tool loop: an explicit request
for Sales to contact the prospect. `presalesCallbackIntent.ts` must match a strong current-message
request; asking for LINE ID/contact details alone remains read-only. `presalesCallback.ts` commits
the tenant conversation, `sales-callback`/`hot-lead` tags, Sales-first assignment, internal mention,
and `presales.callback_request` audit before the assistant acknowledges the queue. The Inbox sorts
active callback-tagged work first. Notifications are best-effort after commit and contain no raw
message, customer ref, phone number, or other copied PII. A write failure must never be described as
a handoff, and no response-time promise is inferred from assignment. Repeated requests within the
dedupe window keep priority but do not spam notes or notifications. The 15-minute window is anchored
to the last non-repeated request, never extended by suppressed repeats. Existing eligible owners
are preserved; a changed owner or a fresh request after completion starts a new notification cycle.
New assignees need `inbox.view` and `inbox.reply`; tenant Administrators (up to 50, even unavailable)
also receive durable internal mentions. Closing the conversation removes only `sales-callback`,
retaining `hot-lead` and other tags. Negated, conditional, quoted and status questions are read-only.

The catalog also covers store profile (`lib/bms/storeProfile.ts`, migrations `6.9`/`7.17__bms_store_profile*`
— `get_store_info`/`get_payment_info`/`get_shipping_estimate`; contact/branding/locale fields). Shop name
is a single source: `bms_tenants.name` via `getTenantName()` (the `store_name` column is deprecated — do
not reintroduce it), and a shop Administrator renames their own tenant name through
`bmsUpdateMyTenant` (`updateTenantIdentity()` in `platform.ts`, slug validated + unique); `bms_tenants`
has no revision trigger so the rename is safe, while plan/active stay platform-admin only and require
an explicit GraphQL confirmation. The active-state write and audit commit in one tenant transaction.
Slug is
read-only in the Settings UI and is now the stable public-shop handle used by
`/shop/[tenantSlug]/products/[sku]`; the mutation still accepts it for controlled future changes.
Also documents (`lib/bms/documents.ts` —
`generate_invoice`/`generate_quotation`), heuristic forecasting (`lib/bms/forecast.ts` —
`forecast_demand`/`predict_stockout`/`suggest_purchase_order`, every result tagged with its
`method`/`disclaimer` per the forecasting rules in AI_GUIDELINES). These compatibility tools and
Dashboard delegate to `inventoryIntelligence.ts`: branch is part of the key, order stock lines are
the demand source, unallocated demand/incoming stays separate, accuracy comes only from matured
forecast snapshots, and PO/draft-transfer creation is propose-only. PO receiving is not exposed to
AI. AI-native helpers
(`detect_language`/`classify_intent`/`summarize_conversation`/`recommend_products`), and propose-only
outbound (`send_customer_message` → `bmsSendMessage`, LINE/Meta only — TikTok send and email have no
real API yet, so they are intentionally not implemented rather than stubbed).

Menu and price advice (`get_menu_advice`, `lib/bms/menuAdvisor.ts`) is read-only: figures and the Thai answer
are composed on the server, `product.view` (and `tax.document.view` for rankings) is checked on top of
`report.view`, a missing cost is named instead of counted as zero, and "money left per dish" is never called
profit. It must not gain a write, a forecast or a customer surface.

Other staff sales decision reads use `lib/bms/salesInsights.ts` through `get_sales_insights` and
`get_sales_diagnostic` only, with `report.view` rechecked at runtime and the actor's server-derived
branch scope. The brief reuses `getSalesSummary()` for receipt/refund authority, compares an equal
number of preceding store-local days, sends only aggregate customer counts and bounded rankings,
and marks zero-base percentages and truncated lists. Diagnostic topics reuse the management,
profit and POS-return services; missing cost stays `null`, raw return notes never enter model
context, and neither promotion counts nor current low stock prove causal lift or lost sales.
The staff tool loop suppresses a financial model answer when no approved report read succeeded or
when a currency amount is absent from the read result; a permitted staff member receives a link
to `/admin/reports`, while a denied actor receives no report link. This numeric guard does not
certify every model sentence; live evaluations and provenance review are still required.
Profit claims require a `PROFIT` diagnostic with a known gross-profit figure. Net profit is not
supported by that diagnostic and must not be inferred from net sales.

Generated report exports (`lib/bms/reportEngine.ts`, `lib/bms/documentGenerator.ts`, migration
`7.53__bms_generated_reports.sql`) are also shared across three entry points: staff AI tool
`generate_report`, GraphQL `bmsGenerateReport`/`bmsGeneratedReports`, and REST
`POST /api/bms/reports/generate` + `GET /api/bms/reports/download/[id]`. Preserve that single-service
shape: date-range validation, report assembly, optional AI-selected verified metadata summary, file persistence, DB row,
and audit all belong in `generateReport()`, while API layers stay thin. Downloaded files must go through
the tenant-gated `/api/bms/reports/download/[id]` route, never the bare `/api/files/[id]` path, because
generated reports may contain revenue/profit/customer data. History, direct download and email
must recheck the actor's current branch rights against the report's persisted scope for every
report type. A restricted user cannot read an old shop-wide file with no explicit branch scope.
The model selects only 1–3 numbered report metadata facts; the service composes the saved summary.
Malformed selection yields no summary. It must never store free-form model prose as a report fact.
General PDF output embeds the bundled OFL Sarabun font for Thai values, but the report builders
still supply English labels and have no viewer-language parameter. Statutory VAT/stock-ledger
reports remain XLSX/CSV-only until their preamble, grouped headings and totals have a complete
PDF layout. PDF rejects more than 10,000
rows instead of silently dropping rows.
Staff VAT export requests are resolved before the model loop: an explicit sales/purchase type,
one month and XLSX/CSV format select the existing approved report tool with Gregorian dates derived
from the requested Buddhist year. Annual, ambiguous and PDF requests ask for clarification before
any file is created; the assistant never substitutes the current month. A verified tool result
supplies the download URL, while email still produces a proposal that requires human confirmation.
An unverified branch name in the chat asks for branch selection on the report page; it never widens
to all permitted branches. Generated VAT metadata stores the full tax month actually rendered.
Generating and emailing require `report.view` as well as the source permission; emailing additionally
requires `report.email`. The dedicated download route also checks the file row's tenant.
Report field completeness is a two-step contract, not one: a summary query (e.g. `getSalesSummary()`,
`listLowStock()` in `lib/bms/reports.ts`/`products.ts`) can return a field that never reaches any
output, because each `build*ReportDoc()` function in `documentGenerator.ts` explicitly lists which
columns go into which sheet. Adding a field to the query is not sufficient — add it to the matching
sheet's `columns` array too, or it is silently dropped from every format. Also remember `buildCsv()`
has no native multi-sheet concept; it now iterates every sheet in `doc.sheets` (each preceded by a
`# <sheet name>` line) — do not reduce it back to `doc.sheets[0]`, which previously dropped every
sheet but the first from CSV exports while XLSX/PDF stayed correct.

The staff assistant can also email a generated report (`email_report` tool, `lib/bms/reportEmail.ts`,
`bmsEmailReport` mutation, permission `report.email`). It generates the file the same non-sensitive way
as `generate_report`, but the _send_ is always a proposal (`sensitive: true`) because the recipient is
free text from the chat message and is never independently verified — a human must review/edit the
address and press Confirm in `/admin/assistant` before anything is emailed. `lib/mailer.ts`'s
`sendEmail()` gained optional `attachments` support for this; do not add a second, parallel way to send
an outbound email with a file attached. See § "ส่งรายงานเป็นอีเมล" in `CLAUDE.local.md`.

Adding a new AI tool: wrap the existing `lib/bms/*.ts` function in `tools/catalog.ts` (validate
model-supplied args, derive `tenantId` from `ExecCtx`, add a domain `audit()` for writes, and assign
the surface + staff permission. If it is refund/cancel/delete/adjust-inventory/merge-like, mark it
`sensitive: true` and return a proposal instead of executing),
then update [docs/ai/tools.md](ai/tools.md). Never let a tool description promise a capability the
backend does not implement. Any new customer-facing product/catalog tool should reuse
`listSellableProducts()`/`resolveSellableProduct()`/`findAlternativeProducts()` in
`lib/bms/products.ts` instead of writing a parallel product query — they already scope to
active + in-stock and are the only bounded reads covered by the `pg_trgm` indexes added in
migration `7.33__bms_product_discovery_indexes.sql`; an unindexed `ILIKE` scan on `bms_products`
will not use them. See § "AI tool-calling — example usage" in
[CLAUDE.local.md](../CLAUDE.local.md) for runnable `curl`/GraphQL examples against both surfaces.
`ALL_TOOLS` is validated at module startup by `assertValidToolRegistry()`; do not remove that guard.
It enforces unique snake_case names, valid surfaces, staff-only sensitive tools, and declared required
schema fields. Registry-only metadata (`whenToUse`/`whenNotToUse`/`commonMistakes`/`example`) stays out
of provider payloads and should be added only for a real observed ambiguity, not mechanically to every
tool. Derive tool counts from the current registry and its archetype filters rather than a
documentation snapshot. `present_customer_choices` adds a customer-only presentation tool;
it does not expand business mutation permissions.

Pharmacy customer assistance (`10.44`) stays non-clinical even with intake disabled. Medication
advice gets a deterministic pharmacist handoff; emergencies have priority. Shop-transcribed label
facts are not equivalence/suitability or sale authorization. Customer case status derives its owner
from the channel identity and omits health/decision text. A pharmacist's open-shift stamp is not
attendance: current presence, consultation hours and reply ETA remain unknown. Never turn case
expiry into a response promise or automatically extend an approval to cover waiting time.
Approval of sale policy is **not** approval to publish clinical label instructions: customer
`medicine_label` has no pharmacist publication/version/withdrawal workflow, so usage quotations
remain disabled, including household remedies. Regulatory classification may be returned only
from an approved SKU policy, never guessed from a common medicine-group name. A case reference is
a selector inside the server-established identity, never authority to read another customer's case.
Fixed emergency responses for overdose/ingestion/severe-allergy/self-harm wording do not depend on
enabling intake or on a model; conservative wording guards are not complete clinical triage.
Clinical/emergency wording must outrank service/case reads in mixed messages. Normalize only the
safety matching view (invisible formatting, Thai digits/spacing), never stored evidence or product
input. Guidance-classifier coverage alone is not routing coverage: each clinical example must also
reach an entry guard. Bare patient disclosures may still be collected by an approved active intake.
Short safety/suitability and medicine-stop questions remain clinical even without a drug name.
Load the shop profile independently of optional conversation context: a history, identity or
protocol read failure must not replace the known pharmacy archetype with a generic-shop default.
If profile loading fails, stop with fixed unavailable copy before model/tools; emergency routing
still precedes that load for all shops.

Emergency directory (`10.46`): inspect raw emergency wording **before** history/profile/identity DB
reads for every archetype. `MEDICAL`, `POISONING`, `SELF_HARM` share a pure no-import composer;
1669 and immediate emergency care always lead, 1367 supplements poisoning, 1323 supplements self-harm,
1155 is last in English. The optional shop directory has a 500 ms total read budget (including pool
acquisition) and a 400 ms SQL statement timeout; no data/error/timeout means the canonical empty-list
copy exactly. Only active 24h entries, max 3; unknown branch means all-branch entries only. Never
collect customer location. Existing-case emergency persistence is best-effort and must never delay
the response. Administrator (or verified platform admin) access, as for every other store-profile
write, and old/new branch checks gate directory edits; audit and
revision belong in the tenant transaction. Clinical guidance's 500 ms rendering budget must include
shop-placeholder reads too, not only the approved-body query.
Guidance approval (`10.47`) must acquire the licence helper's user-row SHARE lock after
`beginTenantTx`; licence evidence, version-checked update and audit commit together. Never reuse
the editor's licence hint as approval authority or grant general user-update access to `bms_app`.
Product Policy draft/submit/review writes likewise require tenant RLS and an audit in the same
transaction. Review uses the same `10.47` licence-row lock before changing the policy.
Clinical protocol draft/submit/review/enable writes have the same transaction and audit boundary;
review holds the licence lock through commit. Licence flag writes use the narrow `10.111` helper,
which rechecks the transaction tenant and Administrator actor without granting `bms_app` broad
UPDATE access to `users`. The API requires an explicit confirmation argument.
Preview uses recorded shop facts; malformed placeholders omit lines, never expose template tokens.
Built-in drafts are not instructions to start/stop/compensate medicine and never overwrite a shop's
approved text. Approval remains per tenant, not a platform-wide publication decision.

## Authentication identity and registration

- Migration `10.131` adds an append-only security-event stream. Successful login and password
  reset must record evidence before returning success; the legacy session insert and reset update
  commit with that evidence. Failed anonymous attempts and logout are best-effort so audit storage
  cannot disclose account existence or prevent sign-out. Never store a raw session token in an
  event: hash its opaque identifier. Platform drill-down and test-shop deletion use global security
  events; deletion evidence commits in the deletion transaction. See
  [audit traceability](architecture/audit-traceability.md) for coverage and rollout.
- A verified `/shop-signup` creates the new tenant's first user as an active tenant
  `Administrator`, for both email and social signup. A missing Administrator role aborts
  provisioning. Never use the Manager permissions as a substitute for shop ownership.
  Migration `10.121` repairs only a verified email signup owner who is still Manager,
  has no later user-update audit, and belongs to a shop with no Administrator; it bumps
  the admin session version and audits the repair in the same transaction. `10.128` is
  an idempotent retry with the same eligibility rules. The ordered `10.121` file has
  transaction-local timeouts; the Retail Local runner recognizes only its exact
  pre-timeout checksums for already-applied installations. Clear a failed transaction
  before retrying either file.
- Every path that creates a shop also creates its head office in the same transaction: `MAIN`,
  `branch_code = '00000'`, `is_head_office = TRUE` (`signup.ts`, `testShop.ts`,
  `localProvisioning.ts`). `upsertLocation()` refuses `00000` for a new branch and always writes
  `is_head_office = FALSE`, so a shop created without one cannot hold stock and can never print
  "สำนักงานใหญ่" on a tax invoice. The same three paths set `currency = 'THB'`, because buffet issue,
  stock valuation and net profit refuse a shop without one; the owner can change it in Settings.
  Shops that signed up before these rules are not repaired by them.
- Admin identity refresh applies the current account gates to existing sessions. A switch to
  `users.pos_only` increments `admin_session_version` in the same tenant transaction and rejects
  already-open admin sessions; unverified, Subscriber, and inactive-tenant accounts are also denied.
  The `/admin/login` redirect checks the same Redis session and refreshed identity as
  `/api/auth/me` and GraphQL. A signed but revoked or ineligible cookie must leave the login form
  reachable; checking only the JWT creates a `/admin` ↔ `/admin/login` navigation loop.
  Team edits preserve omitted optional phone/avatar fields; an explicit `null` clears them.
  Avatar changes write a tenant audit row in the account transaction and clean up a new upload if
  that transaction fails. Profile logs record changed field names, never contact values.
  Demoting or deleting a tenant Administrator must leave another tenant Administrator; the check
  serializes concurrent removals and bulk deletion enforces it per tenant.
  POS PIN changes use the same target-role boundary as Users: staff may change their own PIN,
  but cannot reset a higher-ranked or platform-admin account. The legacy login mutation also
  checks email verification before creating a session.
- Editing a tenant's role permission matrix is Administrator-only. Validate requested permission
  names against `BMS_PERMISSIONS`; show the exact grant/revoke diff to the human and require
  `confirmed: true` at GraphQL; lock the tenant and replace the matrix inside `beginTenantTx()`
  with the actor's `rbac.set` audit before commit. An insert or audit failure must preserve the old
  matrix, and another tenant's rows must never be touched. Effective permission and role-matrix reads
  also establish tenant RLS context.

- `apps/web/lib/auth/identity.ts` is the shared normalization/validation source for public login and
  registration. Username and email identity is trim + Unicode NFKC + lowercase; never add a new auth
  path that queries raw `email = $1` / `username = $1` or duplicates frontend-only validation.
- Migration `7.75__users_case_insensitive_identity.sql` adds unique indexes over
  `lower(btrim(email))` and `lower(btrim(username))`. It must abort on historical case-only duplicates;
  never auto-merge user security principals or silently rename one during a migration. Resolve those
  records explicitly, then rerun.
- Public registration reserves system handles (`admin`, `administrator`, `root`, `system`, `support`,
  etc.), validates phone/password on the backend, and does not issue `USER_COOKIE` before email
  verification. A public Subscriber must never receive `ADMIN_COOKIE`; admin login requires a
  platform admin or a non-Subscriber tenant user.
- Password comparisons must use the dummy bcrypt hash when an account is absent to reduce timing
  enumeration. Keep the 72-byte bcrypt input limit for newly registered/reset passwords. Verification
  and reset tokens are single-use via atomic SQL, not a SELECT followed by a later mark-used UPDATE.
- Auth rate limiting uses the same `lib/bms/rateLimit.ts` with IP and hashed-identity keys, counted in
  Redis so it holds across every `web` instance (see § Multi-instance readiness below). Redis failure
  denies rate-limited requests; a per-instance fallback cannot enforce the fleet limit. Never put raw
  email, username, token, or password into a rate-limit key/log.
- Google login must call `google-auth-library.verifyIdToken()` with the configured audience and require
  a verified email. Decoding claims without signature/issuer/expiry/audience validation is an account
  takeover. Facebook login must verify debug-token `app_id`, `user_id`, and `/me`; keep
  `FACEBOOK_APP_SECRET` server-only. Every provider knob must remain in all three Compose web-service
  environments, and secrets must never use a `NEXT_PUBLIC_*` runtime name.
- Social login is also gated by the global `bms_social_auth_settings` control plane. Only a platform
  admin may change it, every change is confirmed and audited, and effective availability is the
  intersection of that switch with runtime credential readiness. Public clients receive booleans
  only; provider config diagnostics are platform-admin only. UI hiding is not authorization: public,
  admin, and shop-signup social mutations re-check the same server gate immediately before token
  verification. Password login always remains available, and Retail Local social signup remains off.
  Signup attempts are fleet-rate-limited before provider verification. A verified social email may
  link an unlinked password account once; after that `(provider, provider_id)` is the stable unique
  identity, and a different provider or provider id with the same email is rejected rather than
  silently replacing the link. Platform setting mutations patch one surface under a row lock and
  cannot turn a new surface on while runtime configuration is incomplete.

## Public customer checkout (signed link)

The public retail cart is a separate intake before this signed checkout. Browser pack selection
sends only a code and count; `bms_product_packs` supplies the conversion and price. Its preview calls
`createOrderInTx()` inside a tenant transaction that is always rolled back; the confirm endpoint
accepts only the purpose-bound 10-minute quote token, rechecks publication and the server-calculated
review under a nonce lock, and commits once with an idempotency key. A stale review creates no order.
The confirmation response supplies the existing signed checkout URL; it never accepts a browser
total, tenant ID or customer identity as authority. Retail cart remains excluded for restaurant
tenants. The review shipping fee is provisional until the checkout address recalculation.

A successful customer `create_order`/`reorder` no longer ends in chat prose. The tool stores the
verified order id on the server-only `ExecCtx.createdOrderId` (`tools/types.ts`), and `pipeline.ts`
replaces the model's closing sentence with `orderCheckoutChatReply()` — a backend-built order
summary plus a signed `/checkout?t=<token>` link. Keep that ordering: the link must be derived from
the persisted order, never composed by the model.

Invariants to preserve when touching `lib/bms/checkout.ts`, `lib/bms/checkoutToken.ts`, or
`app/api/bms/checkout/*`:

- **The token is the only authority.** The HMAC binds `tenantId + orderId + exp` (7 days default,
  30 max) and is signed with `BMS_CHECKOUT_SECRET` (falls back to `JWT_SECRET`; production throws
  when neither is set). Never accept a tenant id, order id, order total, or customer identity from
  the request body — a bearer link that trusts client input is a cross-tenant read.
- **The page is a public bearer link, not an authenticated surface.** Responses stay `no-store`, the
  route stays `noindex`/`no-referrer`, and `/checkout` is listed in `skipsSessionLayer()` in
  `ClientProviders.tsx` so it never mounts admin session/chat/notification wires. Do not "fix" this
  by adding it to `isAuthPath()` — those are two different exclusions.
- **Amount comes from the order, never the browser.** `submitCheckoutPaymentByToken()` passes
  `amount: null` so `submitPayment*` derives it from `bms_orders.total_amount`.
- **Payment submission is idempotent by design.** `submitPaymentOnce()` locks the order row
  (`SELECT ... FOR UPDATE`) and returns an existing `PENDING`/`CONFIRMED` payment as
  `ALREADY_SUBMITTED` instead of creating a duplicate. A `REJECTED` payment is deliberately _not_
  active, so a customer can upload a replacement slip. Keep `submitPayment()` (staff path)
  non-reusing; the two behaviors share `submitPaymentInternal()` via overloads. `/admin/payment` asks
  before staff record a second payment while one is waiting; the server still accepts it.
- **Uploads stay untrusted.** Slips are limited to JPG/PNG/WEBP, 8 MB, and a pixel bound, and are
  re-validated by decoding with `sharp` — MIME type alone is not proof of an image. The multipart
  request body is capped while streaming before `formData()` runs, even without `Content-Length`.
- **Public checkout APIs are bounded before work.** Keep IP limits before body parsing, then
  hashed-token limits before service/storage calls (`checkout/routeHelpers.ts`). GET, PATCH and
  payment POST have independent ceilings. Delivery JSON is stream-bounded to 16 KiB and must be
  an object. Never return checkout success for `submitPaymentOnce()`'s `INVALID_ORDER_STATE`.
- **Only configured receiving accounts are offered.** The method must be `BANK_TRANSFER`/`QR` _and_
  backed by a currently configured BANK/PromptPay account (`paymentConfiguration.ts`). This matches
  the chat-surface rule: never surface a payment channel the shop cannot actually receive money on.
- **The checkout never confirms payment.** It creates `PENDING` only; a human still clicks Confirm
  before the order becomes `PAID`. Do not add auto-confirm, a payment gateway, or card fields.
- **Confirmation replay reads the durable payment state.** A second authorized call for a
  `CONFIRMED` payment ID returns the original `CONFIRMED` result after a lost response. It must
  not repeat loyalty, order state, audit, email or notifications; non-confirmed states still reject.
- **Lazada/Shopee are rejected, not re-asked.** Those channels report `marketplaceManaged` and keep
  delivery + payment in Seller Center.
- Delivery edits reuse `saveCustomerCheckoutDetails()`, so omitted fields are preserved rather than
  cleared, and customer actions are audited as `customer:checkout`.
- Only the persisted order's `fulfillment_type = 'PICKUP'` waives the shipping address;
  recipient name and phone remain required. Hide saved addresses on pickup checkout. PICKUP/POS
  are excluded from customer-profile shipping recalculation. Other recalculations quote outside
  the transaction, then lock the order and recheck payment/quote inputs before committing the fee
  and `order.shipping_recalculated` audit together. Pickup handover reuses the locked stock
  transition, without a carrier shipment; payment is never evidence that food is ready.

## Carrier booking and tracking sync

`lib/bms/carriers/` holds the provider adapters and `lib/bms/shipping.ts` owns every rule around them
(migrations `7.76`/`7.77`). Flash and Kerry are **mock-ready scaffolds, not verified live adapters** —
`getStatus()` returns `not_implemented` even when a key is set, because no merchant contract has been
obtained. Do not "finish" an adapter by guessing endpoints, payload fields, or status codes; follow
[docs/integrations/carriers.md](integrations/carriers.md) instead. Invariants to preserve:

- **A carrier call never runs inside the fulfillment transaction.** `createShipment()` commits the
  local order/stock/movement work and releases its locks first, then books. A network call holding a
  `bms_orders`/`bms_inventory` row lock is the failure mode this design exists to prevent.
- **Both shipping paths consume the same reserved stock and source lots.** `shipOrder()` and
  `createShipment()` call `consumeReservedOrderStockInTx()`, which refuses a missing or short
  inventory row before writing lot allocations and `SHIP` movements. Failure rolls back the order
  status and parcel row with the stock transition.
- **One create call attaches at most one parcel to an order.** The locked order is checked for an
  existing tenant-scoped shipment before stock or parcel writes. Matching retries return that row;
  changed carrier/tracking/note or legacy duplicate rows are conflicts for staff review. An order
  already shipped by another workflow may attach its first parcel without moving stock again.
- **The shipment UUID is the idempotency key.** It is passed as
  `CarrierCreateShipmentRequest.idempotencyKey` and must stay stable across retries; a live adapter
  must forward it through the carrier's own idempotency/reference mechanism so a retry returns the
  same parcel. `uq_bms_shipments_external_shipment_id` enforces the one-parcel-per-shipment result.
- **A failed carrier call must stay visible, never degrade silently into "manual".**
  `carrier_booking_status` keeps `failed`/`unconfigured`/`not_implemented` with a bounded error, the
  Shipping page shows it, and `bmsBookShipmentLive` retries. Do not swallow the failure just because
  the local shipment row already exists.
- **Sync re-locks before it writes.** `syncShipmentLive()` calls the carrier, then re-locks the
  shipment and re-checks carrier/tracking number before persisting status plus events in one tenant
  transaction. It must not regress a status and must not touch a terminal `DELIVERED`/`RETURNED`/
  `CANCELLED` shipment — a concurrent edit cannot be overwritten by an in-flight lookup.
- **`source: "live" | "mock"` stays on every carrier result type and on
  `bms_shipment_tracking_events.source`.** It is the only thing preventing mock data from being read
  back as real carrier history, and mock mode is blocked in production regardless of env flags.
- **Adapters return typed results and never throw.** External calls go through
  `runCarrierCall()` (`carriers/safeCall.ts`, 10-second bound); errors are normalized, not propagated.
- **Skip booking when BMS is not the one creating the parcel**: a staff-supplied tracking number means
  the parcel already exists externally, and Lazada/Shopee stay marketplace-managed in Seller Center.
- Only HTTPS carrier label URLs are retained (`normalizeCarrierLabelUrl()`); the printable BMS label
  remains the fallback. `bmsBookShipmentLive`/`bmsSyncShipmentLive` require `shipping.update` and
  `bmsShipmentTrackingEvents` requires `shipping.view`, with the tenant derived from the session —
  never from an argument.
- `POST /api/bms/shipping/sync-carriers` is the cron-secret-gated cross-tenant poller (bounded batch
  and concurrency, skips unconfigured/`not_implemented` adapters) and records into `bms_job_runs` as
  `carrier-tracking-sync`. Both scheduler manifests run it every 15 minutes.

## POS and tax

- Open-item retail sales (`10.129`) use `bms_order_open_items`, not a fake SKU or
  `bms_order_extra_lines`. Require cash-only settlement, `pos.open_item.sell`, cashier PIN,
  and the existing POS idempotency key. The immutable sale label/qty/price/VAT category
  enter receipts, tax and sale evidence. Returns write `bms_pos_return_open_items` in the
  same transaction as the refund and never move stock. Missing cost is explicit. No
  restaurant/board-game/pharmacy, deposit, coupon, points redemption, manual discount or
  emergency-offline path may accept an open item. `10.130` removes app-role UPDATE/DELETE
  on sale and return open-item rows; corrections append a return/void instead.

- Back-office payment confirmation needs `payment.confirm` and an explicit `confirmed: true` at
  GraphQL or REST after the human sees the payment identity, amount and method. The API refuses an
  omitted or false confirmation before `confirmPayment()`; that service keeps the payment, order
  and audit changes atomic. Slip analysis remains advisory.

- **Cross-SKU gifts (`10.41`) are real inventory lines.** `BUY_A_GET_B` applies only to direct-stock
  RETAIL_POS variants, with no overlapping/chained product deals. The shared pure basket engine
  previews the same gift discount that `createOrderInTx()` commits as `line_amount`. Gift quantity
  must exist in the cart; never invent a stock-free gift line. Save rule plus awarded quantity in
  sale-time `pricing_snapshot.crossSkuGifts`. Returns require gifts that lose entitlement, use
  frozen rules rather than today's promotions, and never give a free gift shelf-price weight on
  a credit note. Cross-branch approval, receiving-branch stock and idempotency remain unchanged.
  Named packs keep their fixed price and never qualify. Paid B retained after a return keeps its
  value; a paid B refunded earlier cannot replace the free gift required on a later return.

Cloud receipt requests (`10.38`) are purpose-bound capabilities, not checkout/payment authorization.
`BMS_TAX_REQUESTS_ENABLED` plus HTTPS origin/secret is opt-in; `retail-local` refuses generation and
service execution. Receipt QR never reads a previously submitted buyer: a separate 256-bit tracking
secret (hash stored) owns that access. Public requests are bounded/rate-limited and tenant/order derive
from the verified signature, never body IDs. Staff approval needs `tax.document.issue`, allowed branch,
explicit confirmation and the reviewed version. Lock order is order → request → tax document; issuance
and request completion share one tenant transaction. Replacing an abbreviated invoice preserves its
VAT snapshot rather than recomputing with today's settings. Tracking exposes a copy, never claims to
deliver e-Tax, and refuses a cancelled document. `10.39` limits initial submission + corrections to
three successes per receipt and strictly before 168 hours from the sale's abbreviated receipt issue.
The DB clock checks a frozen deadline after locking; an append-only buyer snapshot keyed by the
reviewed client version makes committed retries free even after expiry/issuance. Staff actions never
spend/reset quota or extend the deadline; timely submissions remain approvable afterward. Tracking
keeps its independent 180-day lifetime. These windows are not statutory deadlines. See
[Cloud receipt QR](business/pos.md#cloud-receipt-qr--full-tax-invoice-request-1038).

Expense evidence (`10.11`) is append-only financial history: creation uses an exact idempotency
key plus request hash, and corrections set `VOID` with a reason instead of deleting a row. Supplier,
purchase-order, location and private evidence-file references must belong to the same tenant. Input
VAT is non-zero only for a tax invoice or supplier adjustment note with document number and vendor tax ID; withholding requires
payee type, tax ID, payment date and rate. These reports support an accountant but never claim to
file PP.30, PND.3 or PND.53. Tax-document lists, sales-tax summaries, stock-ledger exports and the
generated tax-report files themselves respect `bms_user_allowed_locations`; checking only the
requested filter is insufficient because an omitted filter otherwise means every branch. A
`VAT_SALES` export also requires `tax.document.view` and `VAT_PURCHASE` requires `expense.view` in
addition to the report engine's ordinary `report.view`; those extra gates are repeated when listing,
downloading or emailing the file. The
generic `/api/files/[id]` route recognizes generated-report file ids and repeats these checks too;
changing the URL must never bypass the dedicated report download route.

Migration `10.13` closes the daily tax-document gaps. A positive input-VAT claim additionally
requires a checksum-valid Thai tax ID, an explicit five-digit supplier branch, VAT registration,
VAT within five satang of 7% of the base (supplier per-line rounding allowance), a non-future
document date, and a claim month from the document month through six months later but never in the
future (Bangkok time). Active supplier tax-invoice identity normalizes the document number by
upper-casing and removing whitespace/hyphens, and treats blank/`NULL` branch as head office
`00000`; a `23505` is reported as an already-recorded invoice. The migration aborts rather than
deleting evidence if existing rows collide after normalization.

Supplier adjustments (`10.37`) retain positive stored difference amounts; only report/summaries apply
the negative sign for `SUPPLIER_CREDIT_NOTE` (`SUPPLIER_DEBIT_NOTE` stays positive). Require received
date, invoice reference and reason, derive the claim month from receipt, and reject WHT fields. Do not
apply the normal invoice's six-month deferral to these notes. These records never issue a tax document
or change cash/stock. Tax print HTML uses the same statutory sheet data and source/branch permissions
as exports; each establishment paginates separately with page totals and a final grand total.

The generated `VAT_PURCHASE` workbook is one tax month at a time, follows `vat_claim_month` rather
than document or payment date, and contains active tax invoices plus supplier credit/debit notes. The
expense page's base and document count follow document date, while its VAT card follows claim month;
those card labels must state the different periods. Compare a tax workbook to the tax-print view for
the same claim month and branch scope, not to the expense-base card for that month.
goods/materials workbook contains the actual voucher-by-voucher movement ledger (opening, receipt,
issue and running balance) as well as the reconciliation summary; reservations, quarantine and lost
transfers are not legal stock movements and never enter those columns. Both workbooks identify the
operator and tax ID and retain the caller's branch scope in generated-file metadata so changing the
download URL cannot widen access.

When a full invoice replaces an abbreviated invoice, the abbreviated invoice remains in its original
daily sales-tax total. The full invoice is an additional zero-value reference row naming the replaced
number; moving the value to the full invoice or warning merely because the two issue dates cross a
month would double-count or move the original sale. Issued documents snapshot seller identity as well
as buyer and amounts. Full invoices require a checksum-valid seller tax ID and both addresses.
Buyer VAT registration is independent of legal personality (`10.60`). Registered buyers require a
checksum-valid tax ID and branch; explicit non-registered buyers may omit the ID and have no branch.
Missing registration flags preserve COMPANY/legacy behaviour. Preview/print reads the server-side document/order snapshot and excludes
cancelled full invoices. Superseding or
voiding an unsent document marks its e-Tax queue row `CANCELLED` in the same transaction; already-sent
rows remain intact because an external recipient may already hold them.

Paper tax controls (`10.60`) require a server-reviewed confirmation, tenant/branch scope, exact
idempotency and same-transaction audit. Corrections preserve original amounts/date and record the
actual processing date; originals are retained. Debit/price-credit notes change no cash/stock/AR and
cannot over-credit any tax bucket. POS returns on price-adjusted bills require accounting review.
Paper controls never bypass provider submission/correction requirements. New document print views
are frozen snapshots; existing documents are not reconstructed from today's identity. Period archives
are immutable versions of sales/input VAT reports, readable only with both source permissions and
branch access; current-source drift does not rewrite a saved version. The tax-point decision remains
pending in [tax-accounting-review.md](business/tax-accounting-review.md).

`lib/bms/pos.ts` (migrations `7.84`–`7.93`, plus `7.97` for parked bills, drawer cash, void and the
shift report, `9.5` for retry-safe drawer movements, `9.7` for petty-cash expenses, `9.8` for
sole-owner personal-funded expenses, and `9.9`–`9.10` for the branch petty-cash wallet) owns the counter
sale/return/refund model;
`lib/bms/{taxDocuments,vat}.ts` (`7.88`, `7.89`, `7.95`) own Thai tax-invoice issuance and credit
notes; `lib/bms/etax/*` (`7.94`) owns the e-Tax submission queue. Full operator/business detail:
[../docs/business/pos.md](business/pos.md).

- **A device token is not a user.** `/api/pos/*` resolves tenant/location from the hashed active
  device row (`x-pos-device-token`), never from a client-supplied value. Every _mutating_ route
  additionally verifies the selected cashier's PIN and an action-specific permission (`pos.sell`,
  `pos.shift.open`/`pos.shift.close`, `order.return`, `payment.refund`) except `/api/pos/park`:
  parking/resuming/dropping a cart changes no money, stock, or document and is deliberately gated by
  the active device + open shift only. Read routes are device-scoped operational reads unless the
  payload is staff-sensitive (`shift-report` re-verifies PIN + `pos.shift.report`).
- **The native client does not widen POS authority.** `apps/mobile/` uses the generated HTTPS
  GraphQL contract for bootstrap/PIN, catalog, sale, parked bills, return/void, shift/cash,
  restaurant checks, incoming orders and kitchen tickets; GraphQL WS carries only named
  invalidations. The device token is stored through `react-native-keychain`, while cashier PINs and
  second-person PINs live only in React memory. Tenant/location/device/shift and store archetype are
  server-derived, every sensitive command rechecks PIN/RBAC, and runtime screens/state import no
  mock data. Manual discount, void and cash-out callers filter the server approver list by the exact
  permission, but that filter is UX only; the resolver remains the guard. Client code never owns
  money, stock, refund, pharmacy or tax rules. See
  [apps/mobile/README.md](../apps/mobile/README.md) and
  [business/pos.md § Native POS client](business/pos.md#native-pos-client).
- **Native offline tender is a narrow cash recovery path, not a second settlement engine.** The
  encrypted device queue accepts only plain retail cash sales without members, points, coupons,
  manual discounts, serial/weighted/modifier items, pharmacy approval, credit, deposits,
  restaurant checks or board-game groups. It stores no PIN, recovers the original idempotency key
  before retrying, flushes serially and blocks shift close, device unpair, or pairing replacement
  while unresolved. Recovery may confirm and remove an already committed sale after its shift has
  closed, but an unsold request is never replayed into a different shift. Resolved product snapshots
  remain available in memory for repeated outage sales during the same signed-in session. A client
  timeout is an unknown result and must preserve that same key. A pending reference is
  not a receipt or tax document; `recordPosSale()` still commits payment, stock, audit and tax in
  the normal transaction, and the backend repeats every eligibility check.
- **The desktop shell hosts the register; it never becomes one.** `apps/desktop/` is an Electron
  window onto the same `/pos`, `/pos/restaurant`, `/pos/display` and `/pos/manual` routes the browser
  register uses, shipped for Windows, Linux and macOS. It holds no database, no pricing, no
  settlement path and no permission of its own. What it does own is the device credential: pairing verifies the token against the
  device-scoped `/api/pos/session` before anything is stored, the token is encrypted at rest through
  Electron `safeStorage` (DPAPI on Windows, Secret Service/KWallet on Linux, Keychain on macOS) in a
  `0600` file written atomically, and the web renderer reads it through `window.bmsDesktop` instead
  of `localStorage` (`apps/web/lib/pos/deviceTokenClient.ts`). Every IPC handler re-checks the
  calling frame: `pair` answers only the local setup page; `app-info` also supports paired POS pages.
  `get-device-token` and `get-storage-namespace` answer only a `/pos*` frame on the paired origin.
  Unpair, attention and display controls require the cashier main frame, never a utility or subframe.
  Navigation off that origin is handed to the system browser. Renderer-created children are limited
  to `/pos/manual` and `/pos/queue-board`, locked to that utility route including redirects and denied
  further popups. The main process owns the one `/pos/display` window on a configured non-cashier
  display. That customer window shares the same storage partition only for same-origin
  `BroadcastChannel`, carries no preload/IPC bridge, and never becomes a second register. The
  shell may own independent `/pos/queue-board` windows on detected external screens, with one
  read-only audio owner and per-screen local layout. Queue settings and window presentation remain
  shell concerns; queue state and media still come from the server's device-scoped board API. The
  managed queue window alone may request its own fullscreen state through a paired-origin,
  main-frame and window-identity checked IPC; preview, cashier and legacy popup frames cannot call
  it. Fullscreen IPC carries no POS command, token or display assignment authority. The
  shell may request generic OS-level attention for a newly observed incoming order, but that IPC is
  cashier-frame-only, throttled and accepts no renderer-supplied notification text or order data;
  the web surface still owns the badge, sound, accept/reject/ready/handoff and pause/resume flow.
  Provider cancellation, rejection, expiry, missed acceptance deadlines and terminal provider-command
  failures must override stale local PAID/PACKING actions; they refresh other registers through the
  transactional order-fulfilment invalidation, with polling retained as reconciliation. Intake status
  shown at the register includes broader and provider-specific pauses, and a branch toggle never claims
  to resume a tenant-wide pause.
  Provider/customer/order detail must never be copied into an OS lock-screen notification. The
  payment QR on that display starts only from a bounded, CRC-validated provider-issued reusable,
  amount-free
  `qrPayload` on a configured PromptPay/QR receiving account. The display preserves the provider's
  recipient data, changes the initiation method to dynamic, adds only the server-backed QR tender
  amount (the QR portion for split tender), and recomputes CRC-16/CCITT-FALSE. Customer-display
  snapshots contain masked member names,
  never phone/email, and only server-backed preview/settlement figures. Pending manual-discount
  approval or a stale pricing-preview key suppresses payable totals and QR. Restaurant display reuses
  the rounded checkout amount. Locked cashiers and non-selling workspaces publish idle state; a new
  service-only bill must not inherit a preceding receipt. The completed-sale ID and cashier-observed
  completion time anchor the ten-second privacy reset; local hello retries and reopening never renew it.
  Eight seconds without a valid cashier snapshot clears
  monetary and customer data, not public branding. An optional tenant-owned welcome background is
  idle-only and stays behind a dark overlay; it never appears behind cart, amount or payment QR.
  The screen itself remains API/IPC-free.
  A visible PromptPay ID is never enough to synthesize a receiving payload; an uploaded base must
  match that ID. Any malformed, amount-bearing or non-PromptPay base fails closed instead of falling
  back to an amount-free QR. A sale-side QR reference is optional manual evidence and is not payment
  verification; the cashier must still inspect the real incoming payment and explicitly confirm the
  sale. Card/bank-transfer/wallet sale references and pending non-cash refund references remain
  required. Media permission is
  granted only for video on the paired origin. **Linux fails
  closed:** `basic_text` is Electron's unencrypted fallback, so `secureStorageStatus()` treats it and
  every unrecognised backend as unavailable and blocks pairing until GNOME Keyring/Secret Service or
  KWallet is present. A keystore message always names the keystore of the running platform; one that
  names the wrong one sends the cashier to a setting that does not exist. Pairing state is
  deliberately not portable between platforms, because the keystores are different. Every package
  (Windows NSIS, Linux AppImage/DEB x64, macOS DMG for Intel and Apple Silicon) is unsigned with no
  auto-update, so Gatekeeper blocks a first macOS launch and all three are internal-test builds
  rather than a distribution channel; `desktop-linux.yml` and `desktop-macos.yml` build each
  platform on its own runner and upload an artifact instead of publishing a release, and a platform
  can only be certified by the runner that owns it — DPAPI, the Linux keyring check and Gatekeeper
  are each invisible to the other two. The Desktop header's update indicator is read-only release
  discovery plus an operator-clicked installer download, not auto-update. It uses public,
  non-internal, latest POS-only releases on the paired server and semantic Desktop versions;
  unknown CPU architecture requires a choice instead of a guessed download. It never installs,
  restarts, changes server runtime/schema or blocks sales. Pairing/startup probes bound both headers
  and session-body reads to five seconds; HTTP 200 without a device id/code is not a verified
  pairing. Recheck setup-frame/revision validity before committing the encrypted temporary file.
  If an atomic rename was already submitted when setup closed, its verified credential may remain
  restorable, but the old request must not navigate a replacement window. Late startup work cannot
  replace a newer window or pairing. Reopen the cashier by its own window identity, not the count
  of all Electron windows (a manual/print window may survive). Serialize pairing reads with writes
  and removal; apply restore results only to the current pairing revision/window, and share a
  pending one-use installer handoff across reopened windows. Failed removal preserves live pairing,
  cashier state and drafts, with a visible error on each POS surface. Successful removal must acknowledge renderer cleanup before
  unloading the register; only the initiating cashier frame may complete that navigation, with a
  bounded fallback for a crashed renderer. A stale local-server probe
  cannot start recovery after unpair; display hotplug cannot reopen a customer window without a
  cashier window. Managed displays retry HTTP 5xx main documents as well as network load failures;
  subresource failures never restart a working display. Cashier POS navigation and full reload keep a
  bundled loading cover visible until a same-window, same-pairing, same-origin route has visible
  register controls. A main document's HTTP 200 or load completion alone is insufficient. A bounded
  45-second UI wait ends in local recovery with safe diagnostics and Retry; Retry must not replay
  sale, payment or print operations, and display failures must not clear encrypted pairing.
  Direct ESC/POS printing, cash-drawer
  control and offline
  tender are not in the shell. OS-driver receipt printing is supported: a cashier-main-frame-only
  IPC snapshots the existing server-backed receipt into an isolated, no-preload print window and
  queues one silent copy to the explicitly saved system printer. IPC accepts no HTML or URL;
  it never recalculates money, picks a replacement printer, or retries an uncertain job. Missing
  printers and image/driver failures remain visible. Printer readiness gates receipt/reprint buttons,
  keyboard actions and native preflight; a failed health read also disables test printing rather than
  trusting an earlier `canTest`. A queued test still needs cashier confirmation of readable
  paper. Unknown driver status needs a confirmed test and a known fault cannot be overridden by that
  confirmation. Kitchen tickets use explicit station routes and a durable pre-submission journal;
  timeout and authorization checks cover preparation as well as driver submission. A late result
  cannot submit a cancelled job, and an uncertain submission never retries automatically. Concurrent
  display configuration writes are excluded across both legacy and combined controls.
  Printer trouble never blocks a sale or settlement. Customer-display first-run detection asks once,
  preserves explicit off choices, and restores an enabled display on startup/reconnect. See
  [apps/desktop/README.md](../apps/desktop/README.md) and
  [business/pos.md § Desktop POS client](business/pos.md#desktop-pos-client-windows-linux-and-macos).
- **`users.pos_only` (`7.92`) is a hard login gate, not a hidden menu item.** `loginAdmin` rejects a
  `pos_only` account outright; a `pos_only` account cannot toggle its own flag or an
  Administrator's.
- **Settlement is one atomic transaction.** Order → `COMPLETED`, stock consumption, FEFO lot
  assignment (`bms_order_item_lots`), movement rows, and tax document issuance commit together or
  not at all.
- **`bms_order_items.line_amount` is sale-line money authority (`10.13`).** `unit_price` is a
  two-decimal per-unit reference and cannot represent a 3-for-100 promotion exactly. Promotions
  are still priced once per SKU+size, then allocated to their loose lines in satang with the final
  line taking the remainder. VAT, refunds, commission, reports and order line totals read
  `line_amount`; `receipt_unit_price` remains the shelf-price snapshot used to print the explicit
  wholesale/promotion discount. Never move a product promotion into `discount_amount`, because
  that would put it under the order-discount ceiling and spread it across VAT categories.
- **Idempotency keys gate every write path** (sale, return, refund settlement, and — since `9.5` —
  standalone drawer cash in/out). A key tied to a cancelled/returned terminal state cannot be reused
  as a new sale; a `PENDING`/`PAID` sale can resume its own settlement transaction; a completed key
  replays its stored result rather than re-running the write. `recordCashMovement()` checks the
  replay row before the overdraw check so a lost response never gets re-evaluated against a drawer
  balance that has since moved.
- **Credit sales and accounts receivable (`9.30`) keep goods, debt and drawer cash separate.** A
  `CREDIT` payment completes the order and deducts stock but creates an AR invoice in that same
  settlement transaction; it never enters `drawerExpectedInTx()`. Cash collected later is a
  `bms_pos_cash_movements` `IN` on the collecting shift, not a payment added to the old order.
  Credit limits are checked before order creation and again under the account-row lock after stock
  settlement. Receipt keys are locked tenant-wide and carry a normalized request hash: an exact
  retry replays, while the same key with a different account/amount/method is a conflict. Returns
  against `CREDIT` reduce the debt immediately. If that makes an old invoice negative because it
  was already paid, the credit is ledger-transferred to the oldest open invoice (and later credit
  sales) under the same account lock so aging never reports debt the customer no longer owes.
  `ar.writeoff` remains separate from `ar.manage`.
- **"เงินสดที่ควรอยู่ในลิ้นชัก" มีสูตรเดียว `POS_SHIFT_CASH_SQL` และผู้เรียกทุกตัวต้องผ่านมัน.**
  Five surfaces ask the question — the overdraw guard, `closePosShift()`, the X/Z sheet, the
  back-office shift overview, and the XLSX detail workbook. Two rules bind all of them: a **completed**
  cash refund belongs to `COALESCE(a.completed_shift_id, pr.shift_id, o.pos_shift_id)` — the shift that
  actually handed the money over, not the one that accepted the goods — and a voided bill is excluded
  on **both** legs (`o.voided_at IS NULL`, `pr.is_void = FALSE`) rather than counted twice and netted.
  The online line-cancellation path (`9.57`) writes its allocation `PENDING` even for cash and a
  register confirms it later, so keying on the return's shift loses the payout entirely: `pr.shift_id`
  and `o.pos_shift_id` are both null there. `closePosShift()` must call `drawerCashComponentsInTx()`,
  never repeat the query — the number the manager signs and the number the register showed all shift
  have to be the same by construction. A `PENDING` allocation is deliberately keyed the other way
  (`COALESCE(pr.shift_id, o.pos_shift_id)`): nobody has paid it out of any drawer yet.
- **The shift report prints its own rounding line.** `bms_orders.total_amount` excludes the cash
  rounding adjustment by design while `bms_payments.amount` includes it, so without `roundingTotal`
  the sales figure and the payment-method breakdown printed beneath it cannot reconcile on any shop
  with `cash_rounding` enabled.
- **A POS sale retry key is bound to the original request.** Migration `10.157` adds
  `bms_orders.pos_sale_request_hash`; `createOrder()` writes the digest in the order reservation
  transaction. Every completed, pending and concurrent-create replay checks it before any payment
  or stock action. A changed request or legacy row with no digest fails closed; the read-only
  recovery endpoint can still locate a completed legacy receipt. The digest excludes only the
  transient restaurant settlement claim ID and stores no PIN or raw sale payload.
  A kitchen reservation precedes the sale request. Only its locked current CLOSING check and
  matching claim can bind the first digest during settlement. Cash-only retail kiosk PENDING
  reservations use a separate digest that omits cash amount and tendered cash while retaining
  the basket, reference, actor and scope. Successful payment binds the full digest atomically.
- **Manual loyalty adjustments are exact-replay staff commands (`10.158`).** GraphQL requires an
  idempotency key. The service serializes a tenant/key, compares customer/points/reason/actor,
  and commits the recorded balance result with the ledger and audit. Changed-body replay is a
  `CONFLICT`; an unknown network outcome retains the original browser attempt until resolved.
- **Historical Inbox and payment-slip names are private regardless of stale `files.visibility`.**
  The generic file route applies authentication, tenant and domain permissions plus `no-store`
  cache headers even before `10.159` reclassifies recognized rows. Run the aggregate read-only
  diagnostic on each target; source code cannot assert that no older public row exists there.
- **Every route under `/api/pos/**`carries its own guard, and`scripts/pos-route-guard-contract.test.mts`enforces it.**`middleware.ts`covers`/admin/\*\*` only, and these routes authenticate with a device
  token plus a cashier PIN rather than a session. Device authentication is mandatory; any route that
  writes must verify a person's PIN — a register left on a counter is not anybody's identity — unless
  it is listed with a reason that still holds (today: parking a bill, which touches no money, stock or
  document, and the read-only member-discount preview). Tenant and branch always come from the
  authenticated device, never from the body.
- **A POS PO receipt (`9.6`) is device-branch scoped and retry-safe.** The route re-checks cashier
  PIN plus `purchase.receive`; tenant/location come from the authenticated device. Inventory, lot,
  movement, PO status, audit, and `bms_pos_purchase_receipts.result` commit together. Reusing one
  device key with different normalized input is a conflict, never a second receipt.
  Mobile keeps an immutable pending receipt in OS secure storage, scoped to server/device and
  bound to the original branch/cashier, never a PIN/token. Unknown/auth failures retain it across
  screen/app restart. Receipt success survives a failed refresh; new receipts wait for a fresh PO
  read. An unreadable journal blocks receiving instead of becoming an empty queue.
- **A petty-cash expense (`9.7`) is not a generic drawer `OUT`.** Direct supplier payments and
  advances create `bms_pos_expenses` while bank drops and register transfers remain movements only.
  Create/settle writes the expense, physical drawer delta, and audits atomically and retry-safely.
  The actor holds `pos.expense.create`; a distinct approver with `pos.cash.movement` enters a second
  PIN. An advance settles to actual cost, returning change as `IN` or paying the shortfall as `OUT`,
  and an open advance blocks closing the shift.
- **Drawer cash-out rejects self-approval in the service as well as at REST/GraphQL.**
  `recordCashMovement()` requires a nonempty, distinct approver id for `OUT` before opening a
  transaction; the route/resolver still verify that person's PIN and permission on every attempt.
  `voidPosSale()` also rejects a missing or identical approver before reading a bill; its
  route/resolver still enforce the second person's PIN and permission on every retry.
  A cash-movement idempotency key reused with different shift, device, direction, amount, reason,
  actor or approver returns `INVALID`, never the earlier movement as a false success.
- **Sole-owner mode (`9.8`) never self-approves drawer cash.** An Administrator holding
  `pos.expense.personal` may record a `DIRECT` expense funded personally, with mandatory evidence.
  It creates no `bms_pos_cash_movements` row and leaves expected cash unchanged. Any later
  reimbursement from the drawer is a new cash-out and still requires a distinct second PIN.
- **The branch petty-cash wallet (`9.9`) is outside the register drawer.** An Administrator holding
  `pos.petty_cash.manage` can fund it from owner cash or a business account with mandatory evidence;
  any cashier with `pos.expense.create` can spend its available balance on a direct expense with
  evidence. Funding/debit, wallet balance, expense and audits are atomic and retry-safe. It may never
  go negative and neither direction creates `bms_pos_cash_movements` or changes expected drawer cash.
  Migration `9.10` also rejects inverted ledger rows (`IN/EXPENSE` or funding recorded as `OUT`) at
  the database boundary rather than relying only on the service.
- **Expense idempotency is checked before mutable shop state.** Funding/create/settle take a
  tenant-scoped PostgreSQL advisory lock for the request key, then look for a committed result before
  checking whether a location or shift is still open. A response lost just before shift close must
  replay the original result, and the same tenant-wide key racing across branches must become an
  idempotency conflict rather than a unique-constraint 500. Authentication, current permission and
  both PIN checks still happen at the route boundary on every retry.
- **A browser keyboard-wedge scan is globally captured only after a positive configured prefix.**
  Timing and focus are not proof that input came from a Bluetooth HID scanner. Browser
  camera/manual/HID sources share the same explicit context router and serial queue; scan context
  never grants permission.
- **The native focused-HID modal is explicit capture, not global capture.** The cashier must open
  the scanner modal, where an explicitly selected or remembered Hardware Scanner mode makes the
  focused `TextInput` the scan target. Each successful scan clears both the React value and native
  input buffer, returns focus, and rejects a second CR/LF while resolution is in flight; otherwise
  one trigger can add the same product twice. A failed lookup stays selected for replacement, and
  Thai characters fail with an English (US) hardware-keyboard instruction rather than a guessed
  remapping. Products with
  modifiers or more than one pack still go through the existing options flow before the success
  acknowledgement. The on-device camera/hardware preference is convenience state in a dedicated
  Keychain service: an unreadable or unknown value falls back to camera and never blocks a sale.
- **Serial-number checks run once, across the whole bill, not per line.** The same serial split
  across two lines is caught by dedup'ing all serials on the bill together, not line-by-line; the
  required count always comes from the server-side pack/base-qty conversion, never a client-supplied
  `baseQty`. The write that flips a serial to `SOLD` inside the sale transaction is a conditional
  `ON CONFLICT ... WHERE status = 'RETURNED'`, so a concurrent sale that already claimed the serial
  cannot be silently overwritten — the loser gets `SERIAL_ALREADY_SOLD` and its reserved order is
  cancelled rather than left holding stock nobody can sell. `settleDepositSale()` derives the
  required serial lines from the reserved order's own items, never from a caller-supplied list, so a
  short/empty submission cannot complete a sale of serial-tracked goods with no serial recorded.
- **Refunds split receiving goods from returning money.** `bms_pos_refund_allocations`: cash
  finishes immediately, non-cash stays `PENDING` until a user with `payment.refund` records the
  external reference. For a sale paid through several methods, the counter requires the operator to
  choose which original method is consumed first; the service caps it at that payment's unrefunded
  amount and uses a deterministic fallback for any excess. Never infer this order from
  `created_at, id`: split rows share one transaction timestamp and UUID order is not business intent.
  The counter shows completed and pending allocations together so an immediate cash refund cannot
  disappear while only a QR/card remainder is visible. A shift cannot close while any refund allocation from it is pending. A single
  return with a split-payment refund (cash + card) must be counted once, not once per allocation row
  — the shift report reads allocation totals from a subquery rather than joining them onto the
  per-return aggregate, which used to multiply both the return count and refund amount by the number
  of allocations. A partial return rebuilds the retained basket from an exact sale-time pricing snapshot;
  if the remaining quantity no longer qualifies for a wholesale/promotion threshold, the retained
  goods are repriced and the refundable difference falls accordingly. Never read today's product
  rules for this calculation, never reprice a legacy row without an authoritative snapshot, and
  never rewrite the original sale/tax document.
- **A return belongs to the shift that receives it, not the shift that sold the original bill.**
  `bms_pos_returns.shift_id` names the open device shift that accepted the goods and paid any immediate
  cash refund; `bms_pos_refund_allocations.completed_shift_id` names the shift that confirmed the
  external refund. Legacy rows may fall back to the sale shift only when no event-shift evidence exists.
  Closing, drawer math, X/Z totals and the detailed workbook all use the event shift first, so returning
  yesterday's bill today neither rewrites yesterday's Z report nor hides today's cash outflow.
- **A cross-branch return restores the receiving branch, not the sale branch.** The authenticated POS
  device and its open shift derive `return_location_id`; the immutable order supplies
  `sale_location_id`. A different branch requires a distinct second person with
  `pos.return.cross_branch`. Inventory, destination lot, serial location and the `RETURN` movement
  land at the receiving branch, while source-lot provenance and the original tax document continue
  to point at the sale. This is not `TRANSFER_IN`; a later movement back to the sale branch uses the
  normal two-step transfer. Bundle returns expand through `bms_order_stock_lines`.
- **A POS return preserves lot reconciliation before refunding.** Check receiving summary versus
  existing lots and source returnable allocations inside the same transaction. Reject unknown lot
  identity or conflicting expiry with `STOCK_REVIEW_REQUIRED`; no-receipt returns cannot replenish
  lot/expiry products or existing lots, even after tracking flags are disabled.
- **Tax documents are immutable snapshots.** Rate and amounts are stored on the document row at
  issue time; changing tax settings (`tax.setting.manage`) only affects bills issued afterward.
  Cash rounding (`7.95`) applies only to fully-cash bills, is its own receipt line, and never
  changes the VAT base.
- **The sales-tax export is one complete tax month and one statutory sheet per establishment.**
  Each sheet carries the tax month/year, seller tax identity, establishment address and
  head-office/branch code above the rows; the buyer's establishment is its five-digit code, and
  taxable base/VAT totals close the sheet. An all-establishment selection additionally labels each
  row with separate seller head-office/branch columns from its scoped seller location, never from
  the buyer's branch code. This does not merge establishments or change totals; an explicitly selected
  single establishment retains the compact form. The richer combined fields stay on a separate internal
  reconciliation sheet and must not replace or be mixed into the statutory per-establishment form.
- **The input-VAT export uses the same per-establishment statutory layout.** Its period is the
  recorded `vat_claim_month`, not payment or invoice month. Each sheet identifies the buyer's
  establishment and records the supplier name, tax id, five-digit establishment code, invoice
  date/number, pre-VAT amount and input VAT. All-establishment selection adds separate buyer
  head-office/branch columns for our shop from its scoped location, not the supplier's code;
  single-establishment selection keeps the compact form. Detailed buyer-location and gross-total fields remain
  on a separate reconciliation sheet.
- **Only VAT-inclusive catalog prices are currently sellable.** The setting mutation refuses
  `price_includes_vat = false`, the form disables that choice, and a legacy false value blocks POS
  readiness until a human changes it. Do not silently rewrite an existing shop setting and do not
  claim VAT-exclusive support until every collection path actually adds VAT to the amount charged.
- **A full tax invoice is for an intact completed sale.** `issueFullTaxInvoice()` row-locks the
  order and rejects anything except non-void `COMPLETED`, including a sale with any non-void POS
  return. Cancelling the abbreviated document, inserting the full document, enqueueing e-Tax and
  writing `tax.document.issue_full` audit evidence commit in one tenant transaction.
- **Back-office return/cancel/refund cannot strand an active sales tax document.** `returnOrder()`,
  `cancelOrderInTx()` and the generic confirmed-payment refund reject an order with an active
  `ABBREVIATED`/`FULL` document and direct staff to the POS return flow, which issues a credit note.
  Reservation/cron cancellation remains valid when no document exists. The sales-tax exception
  report also flags historical `RETURNED`/`CANCELLED` orders that still have an active document.
- **Document-counter creation is an upsert against the real partial unique index.** The NULL-device
  and device-bound counters use separate `ON CONFLICT ... WHERE device_id IS NULL/IS NOT NULL`
  arbiters, so two first issuers cannot race into `23505`.
- **The shift report is scoped to the requesting device, and to revenue-bearing order statuses.**
  `getPosShiftReport()` takes an optional `deviceId` and returns `null` if the shift belongs to a
  different device — a register cannot read another device's shift by guessing its UUID even though
  both share a tenant. Its sales/bill-count query filters directly to
  `status IN ('COMPLETED','RETURNED') AND voided_at IS NULL` instead of summing every order on the
  shift and subtracting voids afterward, so a `PENDING` deposit or a `CANCELLED` order sharing the
  shift can no longer leak into `salesTotal`/`billCount`.
  The same PIN + `pos.shift.report` guard protects the device's recent-shift list and XLSX detail export.
  Export is assembled server-side from the same report plus source ledgers; an open blind-close shift
  keeps the expected-cash result hidden in the workbook exactly as it is hidden on screen.
- **e-Tax submission (`7.94`) is a separate, gated background queue** — issuing a tax document does
  not submit it to the Revenue Department by itself. `processEtaxQueue()` drives
  `PENDING → BUILT → SIGNED → SENT → ACCEPTED/REJECTED/FAILED` with bounded retry/backoff, gated by
  `ETAX_ENABLED`/`bms_store_profile.etax_enabled`. `POST /api/bms/jobs/etax` uses the shared
  `x-cron-secret`/`BMS_CRON_SECRET` guard and `recordJobRun()`; enabled runs appear on
  `/admin/operations-schedule`. It remains unscheduled and flag-off until a verified signing and
  submission provider is available. A skipped disabled run writes no job history.
- **ESC/POS printing (`lib/pos/{escpos,printerClient}.ts`) is unverified against real hardware** —
  written over WebUSB for receipt/barcode/drawer-kick, with the browser print dialog as fallback.
  Treat it as untested per printer model until run against one.

## Retail Local deployment

`deploy/retail-local/`, `apps/web/scripts/retail-local-{migrate,provision}.*`,
`lib/bms/{deploymentMode,localProvisioning}.ts`, and migration `10.15` own the single-store local
deployment profile. The operator contract and remaining release gates live in
[business/retail-local.md](business/retail-local.md).

- **Local changes where services run, not which services own the truth.** The same Web, GraphQL,
  WebSocket, POS services, PostgreSQL schema, RBAC, audit, idempotency, settlement and tax paths run
  on the shop host. Never add a local-only price, stock, payment, tax or permission implementation,
  and never put a database or money rule in Electron. The local PostgreSQL instance is the sole
  source of truth; this profile deliberately has no cloud replica or background sync queue.
- **Retail Local AI is owner-funded.** A saved tenant key or a server environment chat key is an
  installation-owned credential, not a BMS AI subscription. Server-derived `bmsAiUsage.billingMode`
  distinguishes `LOCAL_OWN_KEY`, `LOCAL_UNCONFIGURED` and cloud `PLAN_POINTS`. It exposes only
  provider/model names, never keys, and describes configuration, not a live connection test.
  Local requests are zero-point events regardless of the internal tenant plan; legacy point/cost
  history remains intact. Monthly reporting still uses Bangkok midnight. Sidebar, Settings and
  Billing show owned-key/setup state; Billing shows requests/tokens/attributed cost, without point
  balances, paid SaaS cards or point-adjustment forms. Local cloud-plan changes and point adjustments
  are rejected server-side. The provisioned `business` value continues to govern existing shop
  capabilities; it is not evidence of purchasing a Cloud AI subscription. Licensing never gates this policy.
  Provider routing (including sensitive/OCR/pharmacy routes) remains unchanged: a configured chat
  key does not imply that every specialized provider is configured. Historical `source='shared'`
  means the server credential route, not who pays; deployment/billing mode determines entitlement.
- **One installation provisions one shop.** `bms_local_installation` is a database singleton and
  `provisionRetailLocal()` creates tenant, default role grants, store profile, `MAIN` branch,
  Administrator/PIN, `POS-01`, installation identity and audit evidence in one transaction under an
  advisory lock. Only a SHA-256 device-token hash is stored; the raw token is returned once. Public
  SaaS signup and pending-signup verification fail closed while `BMS_DEPLOYMENT_MODE=retail-local`.
  Do not broaden this to multiple tenants or branches without first defining licensing, support,
  backup and recovery boundaries for that product.
- **There is no seeded fallback administrator.** `db/init.sql` must remain free of public/default
  credentials. First-run provisioning happens only after the full schema is current, validates the
  owner password and POS PIN with the existing identity rules, and refuses to run outside explicit
  local mode.
- **The migration ledger is authority.** `retail-local-migrate.mjs` takes a PostgreSQL advisory
  lock, applies the historical SQL chain in numeric order, records a SHA-256 checksum for every
  applied file, and refuses checksum drift. The historical role normalisation file is inserted at
  its required point; rollback, destructive cleanup, tenant templates and the superseded role file
  stay excluded. Do not replace the runner with `schema_full.sql`, alphabetical filename order, or
  a best-effort loop that records success separately from the schema transaction.
- **A test package is self-contained and version-coherent.** `package.ps1` exports the exact tagged
  Web/WS images plus pinned PostgreSQL/Redis images, and writes the archive SHA-256 into
  `release.json`. The Web runtime image contains the matching init schema and migrations; never
  restore the source-tree migration bind mount, which makes a copied installer silently depend on a
  developer checkout. The shop-archetype catalog is version-coherent too: offline packages carry
  their embedded `shop-archetypes.json`, while Managed Runtime takes it only from the signed release
  component. Never feed an old application an unversioned latest catalog. Installation verifies the
  archive before `docker load`, then waits for both application health checks and HTTP probes instead
  of reporting success after `compose up` alone.
- **Release installers are bulk streams, not request buffers.** The platform-admin upload route
  is the Pages API `/api/admin/retail-local/releases-upload`, with `bodyParser: false`, raw Node
  `IncomingMessage`, its own platform-admin cookie guard, and a `middleware.ts` exclusion. This is a
  required isolation boundary: Next.js 14's App Route `NextRequest` adapter expands large bodies in
  memory even if user code streams them. Never move this upload into an App Route or middleware,
  and never reintroduce `request.formData()`, browser/server `arrayBuffer()`, or an S3
  `Buffer.concat()` over the complete installer. The handler parses multipart input incrementally,
  writes through the storage driver's stream API, and derives size/SHA-256 on that path. Local
  storage cleans a failed partial write; S3 uses bounded multipart parts and aborts a failed upload.
  The private `files` row and release row commit together, and a validation/pre-commit failure
  removes the unreferenced object. Purging an installer is a separate irreversible platform-admin,
  same-origin, explicitly confirmed action: the release must already be `hidden` and must not be
  `latest`. Delete the object through the configured storage driver, verify it is absent, mark the
  file deleted and audit the actor/version/platform/package/size/checksum in one transaction. Keep
  the release/file rows as a small tombstone; never turn generic `/api/files/[id]` deletion into an
  alternate release purge path.
- **Managed Runtime components publish as one signed immutable set, not as installer rows.**
  `/admin/retail-local-runtime-releases` uploads `release.jws.json`, `SHA256SUMS` and the referenced
  `*.artifact` files through the raw Pages API
  `/api/admin/retail-local/runtime-release-upload`; it has the same middleware/body-buffering
  boundary as the installer uploader. The server trusts only the configured public-key ring,
  verifies the Ed25519 envelope, exact release version/target/base URLs, and every component's
  byte size and SHA-256 before atomically renaming the staging directory into the public release
  tree. It never accepts a private key, signs a release, publishes a partial directory, or
  overwrites an existing version/target; the platform administrator reviews version, target,
  file count and size in an explicit confirmation first. Build-only descriptors and promotion
  evidence are not copied into the public tree. `/admin/retail-local-releases` remains the separate
  control plane for customer-facing `.exe`/`.deb`/`.pkg`/`.dmg` bootstrap installers.
  A platform administrator can delete one version/target after explicit confirmation. The server
  removes its entire public directory (manifest, checksums, and artifacts) under the publish lock;
  other targets remain available. Existing downloads and installers pinned to that URL may fail.
- **Local services are local by default.** PostgreSQL and Redis have no published host port; Web and
  WS publish only on `127.0.0.1`. All application and datastore secrets are generated locally and
  remain required—local mode is never permission to fall back to a literal key. Exposing the server
  to the LAN or internet is a separate security design, not a port-binding tweak.
- **Recovery needs bytes and keys.** An operable backup contains the PostgreSQL dump, file storage,
  and the exact secret file needed to decrypt stored provider credentials. That bundle is itself
  sensitive and belongs on encrypted off-host media. Update takes a backup before schema/image
  changes; restore is explicit, retains the replaced storage directory, reruns migrations, and must
  be tested instead of inferred from a successful `pg_dump`.
- **Updates are operator-initiated and recoverable.** A Retail Local host may be told that an update
  is available, but it must not silently change application/runtime/schema bytes. The local operator
  chooses **Check for update** or **Back up and update**. Check-only passes preflight, verifies the
  signed release metadata and reports up-to-date/available without staging components, installing
  runtime controls or stopping services. The release listing provides downtime, migration, rollback
  and support notes. Applying requires a second explicit confirmation and a verified encrypted backup,
  then proceeds
  through signature/digest verification, transaction-controlled migration, health-gated commit and
  recorded update evidence. Failure before commit leaves or returns the host to the prior working
  release; schema-incompatible failure restores the database, files and secrets together. License or
  trial expiry must never block corrective updates for an already-installed shop.
- **Availability claims stop at the evidence.** Docker Compose plus PowerShell is a technical-pilot
  install path, not a signed consumer installer. Do not advertise general availability until code
  signing, updater/rollback, supported peripheral certification, power-loss/disk-full/restore drills,
  off-host backup, remote diagnostics and support/licensing policy have passed their release gates.
- **Managed Runtime is a delivery layer, not another backend.** The incubating Windows WSL2/Moby and
  Ubuntu systemd/Moby host agent may install, start, update, back up and diagnose the same pinned
  services, but it never owns business rules or hands an engine socket/database credential to
  Electron. A preflight pass is only a candidate result, not a production-support claim; the signed
  target release and clean-machine failure matrix remain required. See
  [business/retail-local-managed-runtime.md](business/retail-local-managed-runtime.md).
- **Retail Local licensing is evidence-only and fail-open.** Licensing may control activation of an
  additional installation, access to a future major upgrade, commercial support, or an optional
  cloud add-on. It must never stop an already-installed shop, enter read-only mode, interrupt POS,
  payment, returns, inventory, shift close, reports, backup, restore, or access to the shop's data.
  There is no remote kill switch and no mandatory lease/renewal on a business transaction path.
  The host agent records a minimal Ed25519-signed, hash-chained evidence stream and retries its
  outbox opportunistically; endpoint failure or rejection leaves evidence queued and the shop
  running. The commercial receiver authenticates a one-time-issued ingestion token (hash stored
  server-side), verifies the Ed25519 signature, key thumbprint, event hash, sequence and prior hash,
  and stores authoritative receipt time. Suspected duplication is `LICENSE_REVIEW_REQUIRED` for back-office/customer resolution,
  never an automatic runtime sanction. Device private keys, raw hardware serials, MAC addresses,
  GPS and transaction/customer data are not license telemetry.
  A 30-day trial is control-plane commercial metadata, not a runtime lease: expiration is derived
  as `TRIAL_EXPIRED` for human follow-up while every installed local operation continues. Keep
  commercial state separate from evidence-review state, preserve the same installation and data on
  paid conversion, and append an actor/reason audit row for extension, conversion, payment review,
  reactivation or cancellation. A one-use activation exchange may configure evidence delivery, but
  failure or expiry must leave install and runtime success unchanged. Derive the evidence endpoint
  locally from the trusted HTTPS activation origin; never accept a token-delivery destination from
  the activation response. Recovery carries only the
  non-secret license reference and uses a new activation code plus a reviewable transfer event; it
  never copies an evidence private key or bearer token. Never return trial state from evidence
  ingestion as an entitlement decision that the host could use to sanction the shop, and never put
  trial/commercial state on a customer receipt, bill, tax document, or kitchen ticket.
  The shop-facing `/admin/retail-local-license` uses tenant-checked view/manage permissions and
  explicit confirmation. Web has only a request mailbox plus a read-only status mount; the host
  owns credentials, receipt reconciliation and signed evidence. Never mount the host secret root
  or engine socket into Web. Commercial snapshots use the separate token-authenticated status
  endpoint and show their last verification time; stale status never becomes a runtime lock.
  Activation retries reuse the exact code/request UUID and a domain-separated derived token
  (migration `10.35`); a new request must not replay a consumed code.
- **Installer download access is not activation and is never a runtime lock.**
  `bms_retail_local_release_assets.access_level` decides only whether an installer is public or
  delivered through onboarding. Server and Server + POS setup never prompt for or redeem an
  Activation Code; registration is an explicit post-install action. Setup may recover a credential
  already redeemed by an older interrupted install. Downloading or installing bytes does not create
  a license or start a 30-day trial, and failed activation must not block setup. Once
  installed, neither download access nor trial/commercial state may block POS, stock, payment, tax,
  backup, restore or data access; those remain fail-open under the licensing invariant above.
- **Installation inventory counts instances, never people or hardware.** A successful online POS,
  Server, or Server + POS bootstrap may report one random installation UUID, package type, OS/version,
  architecture, release, and last-seen time to the platform registry. The locally stored random secret
  authenticates later updates. Never derive this identity from a disk/CPU/BIOS serial, MAC address,
  hostname, account, tenant data, sales, or customer data; the registry never persists source IP. A wiped/reinstalled machine is
  a new installation instance; downloads are not installs; `ACTIVE` is registry state and only a recent
  `last_seen_at` indicates recent contact. Reporting is best-effort and can never fail setup or runtime.

## Food and beverage counter Kiosk (assisted source pilot)

- `food_beverage` keeps its own `/retail-kiosk/[token]`, `bms_retail_kiosk_*`
  tables and retail `/pos` inbox. Do not widen `requireRestaurantTenant()`,
  restaurant checks, `RESTAURANT_POS`, kitchen rounds or KDS. Only TAKEAWAY
  counter pickup is in scope.
- Admin issue/rotation, branch device identity and SKU opt-in need
  `retail.kiosk.manage` and branch access. The public URL, device credential,
  maintenance PIN and cashier PIN have separate authority. The latter needs
  `pos.sell` and an open shift for staff review and sale.
- Guest submissions are branch-scoped, bounded and idempotent proposals. A SKU
  needs explicit branch opt-in plus `RETAIL_POS`; the server derives every price
  and compares the quote fingerprint at review/sale. A changed quote requires
  confirmation of that exact fingerprint; a further change requires another
  review. The guest polls PENDING and ACCEPTED until a terminal result. No proposal writes money,
  order, inventory or kitchen rows.
- Replay compares parsed `{sku,size,qty}` lines, never raw JSONB text (JSONB reorders keys);
  quoted lines are built in a fixed key order so the stored fingerprint is reproducible.
  A sale-step price confirmation is persisted with audit (`retail.kiosk.sale_quote_confirmed`)
  before `recordPosSale()`, so a corrected cash tender sells once. An ACCEPTED proposal with no
  live POS bill can be cancelled to REJECTED under the sale lock (`retail.kiosk.cancel_accepted`).
  Each kiosk holds at most 100 PENDING proposals within 30 minutes; expiry uses the database clock
  and writes `retail.kiosk.expire`. The guest page resets after 120 s idle and returns to Thai
  when no send is uncertain. An uncertain send retains its exact body/key and masks the prior
  guest's cart after 120 s; staff must check POS before restarting the screen.
- `recordPosSale()` is the sole money/stock path. It uses the stable proposal
  idempotency key; finalization verifies the exact bill lines and links `order_id`
  to the proposal with audit in that transaction. Never infer kiosk sales from
  the order channel or a request code alone. Failed/expired/rejected proposals
  remain non-sales.
- Native Android/Desktop shells route by the validated URL and server binding,
  keep device credentials in secure storage and preserve the staff/PIN recovery
  gate after pairing, cold start, guest disposal, process death or uncertain POST
  for both restaurant and food/beverage workflows. No shell has business rules or
  cashier authority. Source pilot is No-Go pending restored DB and field checks.
  Android's maintenance-only LAN printer configuration may print a synthetic
  test page after a fresh server PIN; it grants no sale-receipt job or POS
  authority. A TCP connection alone is not printer readiness, and an unknown
  print result is never automatically retried.

## Restaurant POS (dine-in)

`lib/bms/restaurantPos.ts`, `app/(pos)/pos/restaurant`, `app/api/pos/restaurant/*`,
`app/api/pos/kitchen/*`, `lib/bms/restaurantWaitlist.ts` and migrations `9.44`-`9.45`, `9.63`-`9.64`, `9.87`
own dine-in service. Operator detail:
[business/pos.md § Restaurant POS](business/pos.md). Schema:
[architecture/database.md § Restaurant POS](architecture/database.md).

- **One money path, two surfaces.** A check is service state, not a second ledger. Sending a kitchen
  round creates/refreshes exactly one `PENDING` POS order that reserves ingredients before the food
  is cooked; settling closes _that_ order through `recordPosSale()`. Never add a payment, drawer,
  lot or tax-document path for the restaurant surface — every one of those already has a single
  formula, and a second one drifts silently.
- **Restaurant benefits belong to the reserved order snapshot.** Tier, coupon, points and an approved
  manual discount are frozen on the existing `PENDING` order inside the settlement-claim
  transaction. Preview reconstructs the discountable product subtotal from that order; it must not
  re-price the current catalog or discount service/extra lines. A payment failure keeps those
  benefits frozen and accepts only an exact retry, while cancellation/rebuild releases them through
  the normal order path. Both Web and RN require the same distinct `pos.discount.approve` second
  person for a manual discount.
- **Service mode is check state, not fulfillment.** `DINE_IN` checks require a real table; `TAKEAWAY`
  checks deliberately have `table_id = NULL` and no table QR/session identity. The final POS order
  stores `restaurant_service_mode` only as a receipt/history snapshot. Do not add dine-in/takeaway
  values to `bms_orders.fulfillment_type`; that field remains the online restaurant `DELIVERY`/`PICKUP`
  contract.
- **A check belongs to a branch, not to a device, shift or person.** A waiter's tablet opens it, any
  station sends it, and the register settles it — often after a shift change. The only scope check is
  the device's `location_id`, taken from the authenticated device and never from the body. Because
  `finalizePosSale()` locks a bill by device + shift + cashier, settlement re-stamps all three on the
  reservation order, so the sale belongs to the shift that actually took the money (same rule as a
  deposit hand-over in `9.0`). Without that re-stamp a different cashier closing the table is refused
  in front of the customer, and a table left open across a shift change can never be paid while its
  stock stays reserved.
- **Seating a queued party opens its check in the same transaction that closes the entry** (`9.64`),
  through the same `openRestaurantCheckInTx()` the floor screen uses. Two transactions can leave a
  table holding a bill nobody can trace to a queue entry while that entry still shows as waiting —
  both invisible. The queue is the only place in dine-in that may create a check outside the floor
  screen, and it must never grow a second way to open one.
- **Moving lines between checks rebuilds both amounts, and releases before it reserves.** Split
  (`9.63`) and merge use the same `createOrderInTx()` path a later kitchen round uses — never
  arithmetic on `amount_due`, which would be a second money formula free to drift. The source's
  reservation is released first; reserving the destination first makes splitting the last portion of
  a dish fail with `OUT_OF_STOCK` while that dish is already on the table. Kitchen tickets carry the
  `check_id` that tells the kitchen which table a plate belongs to, so they must move with their
  lines, and per-check round numbers are re-ranked rather than carried across.
- **A merge is not a void.** Every line is still charged on the destination, so it must not require a
  second `pos.void` approver and must not close the source as `CANCELLED` — a shop that merges bills
  often would otherwise read as a shop that voids bills often. `MERGED` is its own terminal status
  and records `merged_into_check_id`.
- **A table may carry several open checks; the primary is the lowest `split_group_no` still open.**
  Anything resolving "the table's check" — the floor card, a QR scan — must pick the primary
  deterministically. Ordering by `opened_at` sends a guest who scanned the table QR into whichever
  bill was split off most recently, which is someone else's.
- **Replacing a reservation is one transaction.** `sendRestaurantKitchenRound()` locks the shift
  (`FOR KEY SHARE` — the same order `createOrderInTx()` and `finalizePosSale()` take: shift before
  stock), locks the check, cancels the superseded order with `cancelOrderInTx()`, clears its
  idempotency key, and builds the new whole-check order with `createOrderInTx()`, all on one client.
  If the later round cannot be reserved because another till took the stock, the rollback keeps the
  previous order, its key and its reservation, so food already cooking stays covered. The earlier
  release-then-recreate shape could commit the release and then fail, leaving a cooking round with no
  reserved stock and a check that could not be paid.
- **`createOrderInTx()` does not own its transaction.** It never issues `BEGIN`, `COMMIT` or
  `ROLLBACK`; any result other than `CREATED` means the caller's transaction holds partial work and
  **must** roll back. `createOrder()` remains the wrapper that owns the transaction for every
  ordinary caller — do not collapse one into the other.
- **Cancelling a check is also one transaction** — order cancellation, released stock, stopped
  kitchen tickets, the closed check and its audit row commit together. Post-commit follow-up work
  (`afterOrderCancellationCommitted()`) runs after and may fail loudly; it must never be able to
  leave an `OPEN` table whose reservation is already gone.
- **Settlement is single-writer across instances.** The in-process mutex only orders requests inside
  one instance, so settlement takes a transaction-scoped advisory lock and row-locks both the check
  and its order (`FOR UPDATE OF c, o`) before re-stamping the register. A lost response may replay a
  `CLOSING`/`PAID` check **only from the same device, shift and cashier**; another register is told
  to reopen the receipt where it was paid instead of taking over the order's identity. The
  `restaurant.check_paid` audit row is written only on the real `CLOSING -> PAID` transition, so a
  replay cannot duplicate it, and the idempotency key is read from the reservation order row itself —
  a separately stored copy can drift from the order actually being paid.
- **A modifier's price is catalog data, never a payload.** The register submits modifier _codes_;
  `createOrderInTx()` resolves each active `bms_product_modifiers.price_delta` for that exact
  `(sku, size, code)` inside the tenant transaction, rejects an unknown code, adds the non-negative
  surcharge after tier/promotion pricing, and stores it in the line's sale-time `pricingSnapshot`.
  That keeps `unit_price × qty` (or `pack_unit_price × pack_qty`) equal to the taxable line amount,
  so VAT, receipts, commission and partial-return re-pricing all read one number. The POS modal shows
  the same catalog figure as a preview only.
- **A modifier is valid only on a `RECIPE` product.** Its quantity delta is relative to a recipe, so
  `resolveStockConsumptionInTx()` refuses modifier codes on `DIRECT`/`PACK` items
  (`MODIFIER_REQUIRES_RECIPE`) rather than charging the surcharge while silently skipping the
  configured ingredient movement.
- **Restaurant work has its own permissions (`9.45`).** `restaurant.floor.manage` creates the branch
  floor and `restaurant.kitchen.update` moves a kitchen ticket (the REST route _and_ the
  `/admin/kitchen` board). The order taker holding `pos.sell` may initiate whole-check cancellation,
  but must leave a non-empty cancellation note; after any kitchen send/reservation, a different
  person with `pos.void` must still approve it. Opening, adding, sending, moving and settling also
  stay on `pos.sell`. Do not go back to `pos.device.manage` or `order.ship` — a permission that names
  a different job cannot be granted or withheld honestly.
- **The admin floor editor (`9.59`) is configuration, not a register.** `/admin/restaurant-floor`
  uses the admin session plus `restaurant.floor.manage`; `/pos/restaurant` keeps device + cashier-PIN
  authentication. Both read `listRestaurantFloor()` so table state cannot drift, and the POS renders
  the saved shape + coordinates on a scrollable canvas rather than reflowing them into a grid. Both
  canvases derive decorative chairs from `seats` (capped visually at 12; the numeric capacity remains
  authoritative), rather than persisting a second chair count. An
  occupied table may be repositioned, but cannot be moved to another area, blocked or deleted. Areas and tables are
  soft-deleted, all ids are rechecked against tenant + branch in the write transaction, and layout
  saves validate the full submitted table set before updating any coordinate.
  Changing customer table-detail publication updates only the submitted branch's cached setting;
  it must preserve unsaved floor positions and table edits, including when a response arrives
  after the operator switches branches.
- **A kitchen station is a work area, not a branch (`9.54`).** Stations live in
  `bms_kitchen_stations` with their own id, active flag, sort order and optional `location_id`;
  products point at one through `bms_product_stock_policies.kitchen_station_id`. A station never
  splits stock — stock still moves by the order's `location_id`. `location_id NULL` serves every
  branch; a branch-scoped station applies only to that branch's bills, and a bill from elsewhere
  resolves to no station so the ticket lands in the unassigned column instead of being routed to a
  kitchen that branch does not have. That resolution lives in one place
  (`kitchenStationColumnsSql()`), used by both ticket writers and the single-product read; a second
  copy drifts and one path starts routing across branches. Tickets store the station **name
  snapshot** alongside `station_id`, so renaming a station never rewrites what the kitchen saw; the
  board and the SLA map therefore match on id first and name second. Deactivating is
  `active = FALSE`, never a delete, and a deactivated station still accepts tickets — losing food off
  the board because of a settings change is worse than a ticket on a station being retired. Names
  arriving through the old free-text path (product form, file import, sample data) are promoted into
  master rows in the same transaction; an orphan name cannot be ordered, renamed or given SLA
  thresholds. Reads use `product.view`, management uses `product.edit`. The Desktop pilot may map
  these server station ids to explicit OS printer names in workstation-local configuration. It
  accepts structured ticket fields only, owns no menu/routing rule, and journals one job per server
  ticket. A timeout/unknown print result is never retried automatically: staff must check the tray
  and explicitly confirm a retry. The schema's `printer_profile_id` remains unused; there is still no
  cloud, browser-only or mobile station-printer router.
- **The kitchen display polls; it is not an event queue.** The register KDS refreshes its
  branch-scoped queue every five seconds while that screen is visible, and `/admin/kitchen` keeps its
  bounded ten-second poll. A failed poll shows stale data and never invents a state transition.
  Cancelling a dine-in ticket while its check is still `OPEN` also marks that check line cancelled
  and rebuilds the remaining reservation in the same transaction, so the customer is not charged
  for food the kitchen cancelled. A ticket cancelled after settlement has started or completed
  cannot rewrite the bill and must be handled through the normal refund/adjustment workflow.
- **A table QR identifies a table; it never authorises cooking (`9.60`).** The printed URL carries
  one opaque, rotatable token. A scan creates only a hashed, expiring browser session bound to the
  table's current `OPEN` check. The browser never supplies tenant, branch, table or check authority,
  and its structured basket becomes a `PENDING` proposal only. Public endpoints are rate-limited.
- **A branch kiosk is also proposal-only (`10.144`).** Its hashed, rotatable URL derives the tenant
  and branch; the customer chooses `DINE_IN` or `TAKEAWAY` and catalog codes, never a check, price,
  device, shift or cashier. A PIN-authenticated `pos.sell` operator accepts the whole proposal into
  an existing OPEN dine-in check selected by staff, or opens a tableless takeaway check, and sends
  the ordinary reservation/KDS round in one transaction. Pending requests expire after 30 minutes;
  rotation or disable expires them immediately. The public screen never settles or mints a pickup
  queue number. The manager's request-code trace on the restaurant-floor page is a scoped, bounded
  read of proposal → check → current order → POS payment/receipt/pickup evidence. New requests
  require at least one OPEN POS shift in the URL's tenant and branch. The server checks this inside
  the submission tenant transaction, serialized with shift open/close by a branch lock. Closing
  the last shift only pauses new proposals; it does not revoke the URL, device credential or PIN,
  alter existing PENDING rows, reset their 30-minute expiry, or trigger native recovery. Opening
  a shift resumes ordering automatically. Shift handoff uses the new cashier's POS PIN; a shift
  does not prove an operator is watching the inbox. Before closing, Web/Desktop and Mobile POS show
  the server's branch pending count; a missing or malformed count is unknown and must never be
  displayed as zero. Mobile uses the count from the device-scoped Kiosk GraphQL query, not the
  bounded inbox array. `10.148`
  freezes the exact acceptance order ID on new proposals; older rows may be NULL. `10.149` also
  inserts each newly accepted line's immutable check-item ID in the acceptance transaction. Trace
  reads follow those IDs to their current check/order after later rounds or split/merge and inspect
  return quantities. Only complete line evidence with every line paid may be called PAID; missing
  legacy links, cancellation, partial return or inconsistent status require POS review. Original-check
  payment IDs and receipt must not be presented as proof of moved lines. Never report a pending proposal as a sale
  or a CLOSING/RETURNED bill as newly paid; a failed trace read directs staff to verify at POS.
  The source label in POS and manager trace comes from the accepted submission and its
  immutable check-item links. Migration `10.152` adds append-only evidence for direct staff
  check-item adds and newly accepted table-QR lines, plus trusted non-restaurant order entry.
  The shared public URL identifies a branch kiosk record, not a physical Desktop machine.
  Migration `10.155` optionally records `device_id` on a new native Android
  submission only after the service verifies an active, PIN-configured device
  credential against that tenant and branch, then rechecks it under the tenant
  transaction. A public/legacy request has no verified device. A replay from
  another device cannot claim an already device-bound request. This attribution
  does not authorize payment, POS settlement or receipt printing.
  `bms_orders.channel=pos` is a workflow value, not proof of staff entry. A paid restaurant bill
  is proven Kiosk-only only when all current order lines link to accepted Kiosk items and there
  are no extra lines; a proven mixed bill needs another proven source. Unlinked or legacy lines
  are partial/unknown, never implicitly staff. See [the source decision table](business/order-origin.md).
  Do not allocate mixed-bill discounts, VAT,
  payments or refunds to a kiosk revenue figure without per-line financial evidence.
  The attribution route checks `report.view` once per request (`authorizeAdminRoute`), and
  every aggregate statement rechecks the reader's allowed branches, including an all-branch
  request. Request counts use submission time,
  historical paid-bill counts use POS payment time, and linked return/void events use
  return creation time. A returned or voided bill remains in the ever-paid cohort;
  current full returns and voids of bills with a proven kiosk line are separate using
  `voided_at`. A linked return event may also include non-kiosk lines;
  only linked return-item quantities with a stored `pack_qty` count as kiosk pieces.
  Legacy missing links or quantities remain unknown. The customer screen displays menu
  prices as estimates; only POS determines the final payment and VAT breakdown.
  Android's native cart requests a read-only, versioned server catalog quote before
  submission and returns its branch/mode/line fingerprint. A mismatch rejects a new
  proposal for another customer review. The quote reserves no stock and cannot be
  used to create a QR, receipt, payment status or pickup number. No merchant
  provider, target hardware or auto-settlement policy approval exists for this pilot;
  a cashier still settles with their own POS PIN.
  Migration `10.156` binds each *new assisted proposal* idempotency key to a
  SHA-256 fingerprint of its normalized items, branch, mode and submitted quote
  fingerprint. Both the early replay and the insert-conflict path reject a
  different payload; legacy rows without a fingerprint compare frozen items.
  This is proposal identity, not payment evidence. The same migration adds a
  separate branch QR preference defaulting to false. No writer or payment
  adapter enables it yet, so assisted ordering remains the only runtime flow.
  New Android submissions send the reviewed quote version explicitly; the
  request fingerprint includes it. Older saved submit bodies keep the prior
  fingerprint format for exact replay. Public and private guest status reads
  expire 24 hours after submission, use rate limits and `no-store`; manager
  trace remains available through staff branch scope. Manager trace may label
  a line PAID only with a non-voided completed POS order and a confirmed payment;
  a review result must not display a pickup status as current.
  Native Android masks a submitted or uncertain request after 120 seconds idle
  without dropping its encrypted attempt. A staff member must review branch POS
  and pass the maintenance PIN before clearing the device attempt for the next
  customer; clearing the device does not cancel or settle the server request.
  `restaurantKioskSelfCheckoutPolicy` is a pure future-flow guard for exact
  provider-attempt binding, late/duplicate review and uncertain print retry.
  It does not authenticate a webhook, persist evidence or grant payment authority.
  The public `/learn/kiosk` lessons and 11-step Flow are instructional views of
  this assisted lifecycle: staff acceptance sends kitchen work before POS
  settlement. PAID requires completed sale and confirmed payment evidence;
  receipt availability is checked separately. The audio label must reflect
  published transcript-matched recordings, not an AI Studio browser preview.
  A standalone Desktop Kiosk (`10.146`) has a separate branch-bound device
  credential and maintenance PIN. Neither is a cashier PIN or POS device token.
  `10.150` allows multiple active devices in one branch, each with its own
  credential, PIN and revocation state. They share the branch public URL;
  rotating or disabling it affects all devices and pending proposals. Device
  credential/PIN actions affect only the selected device. Do not attribute a
  proposal to a device from a browser-supplied identifier.
  Guest renderer has no preload/IPC; only the bundled local staff renderer may
  ask native main to verify PIN through the device-only backend endpoint. The
  maintenance PIN unlocks local settings, never order review or URL issuance.
  The native app fails closed on missing secure storage, revoked credential,
  invalid URL binding and PIN/network failure. Device and PIN hashes must not
  appear in audit, revision snapshots, logs or admin list responses.
  On Linux, only identified Secret Service/KWallet backends may store the credential;
  `basic_text` and unknown backends fail closed. Cancelled setup/PIN/recovery
  requests must not retain a late pending proposal or reopen a prior guest.
  Device binding checks the current credential, PIN revision and public URL's
  branch together; wrong-branch/rotated-URL/PIN-change codes remain distinct.
  Native page-load callbacks must not revive a guest after PIN/recovery opens.
  The customer route uses `no-referrer`; the native guest strips external
  `Referer` headers so a third-party catalog image cannot receive the URL token.
  Desktop Kiosk installers use the dedicated `10.147` release/grant tables,
  never public app-download links or Retail Local POS package types. Only a
  platform administrator uploads drafts and grants signed published releases;
  shop downloads require an active admin session, `restaurant.floor.manage`
  and branch scope. The server rechecks the private file checksum before
  streaming it. Publishing requires the verified Authenticode signer thumbprint
  in `BMS_KIOSK_APPROVED_SIGNER_THUMBPRINTS`; an unset/malformed allowlist or a
  signer removed later blocks the shop download. The current Linux verifier
  cannot extract a signer thumbprint, so Linux publish fails closed. A draft,
  hidden, unsigned or corrupt release is not a shop
  download. Installer possession grants no URL, PIN, POS or payment authority.
  Staff review uses a server-computed catalog quote and compares its fingerprint when accepting;
  acceptance resolves and rechecks the quote on the same transaction connection as the check,
  reservation and kitchen work. The fingerprint includes option labels and group rules, and the
  frozen order receipt unit prices must match the reviewed quote. Menu cards derive starting
  prices from active sizes sellable under the branch's stock policy.
  The public menu filters only on actual non-empty `bms_products.category` values attached to
  branch-visible `RESTAURANT_POS` items; a kitchen station is not a merchandise category.
  Product media comes from the catalog primary image. A missing or failed image uses a neutral
  food-and-drink fallback, including the hero; neither demo photos nor unsupported promotion badges
  are customer content. Item detail and modifier prices are fetched from the server, and the visual
  cart total remains an estimate before POS settlement.
  Optional idle-screen promotion images (`10.151`) are distinct from product media: 1–3
  normalized private images are scoped to the branch and served only after publication
  and active schedule through the bound public kiosk URL. The upload alone is a draft.
  Admin list, upload and publication accept the full `bms_locations.id` UUID from the
  branch selector. A malformed ID is 400; a missing, inactive or other-tenant branch
  is 404; a same-tenant branch outside the actor's allowed scope is 403. The client
  stops media requests when the branch selector supplies no valid ID; it never
  substitutes a different branch.
  Only a READY, empty, non-submitting browsing screen may show them after 60 seconds;
  first touch dismisses the overlay without selecting an underlying menu or dining mode.
  The existing 120-second idle reset and exact submission retry payload remain separate.
  Video publication stays closed until format verification and target-device playback are proven.
  a changed submission-time catalog price needs explicit customer confirmation. Dine-in review
  binds the selected OPEN check's version, table and opening time, all checked again under the
  acceptance transaction lock. The request code leads to the exact check/order in the POS; it is
  neither a receipt nor a pickup queue number. The quote excludes POS promotions, VAT and discounts.
  `10.145` fails kiosk/submission RLS closed without a tenant GUC; the public locator uses only a
  transaction-local token-hash GUC for an active matching kiosk. Reads of submissions must open a
  tenant transaction; a bare pool query will return no rows after this migration. Public routes
  use shared Redis kiosk counters (503 during Redis failure), not an IP derived from untrusted
  forwarding headers, and an old URL returns 410 so the shared screen clears its guest state.
  Web and Desktop share `/pos/restaurant`; Mobile Restaurant Ops reads the same branch proposals
  through device GraphQL and uses the same server review/accept/reject services, with PIN, `pos.sell`,
  cashier branch scope and an OPEN device shift on each mutation. Mobile may open only the exact
  linked check in its existing check/checkout flow. The admin floor view exposes active/pending
  counts only to a branch-scoped floor manager; URL issue/rotate/disable stay in paired POS and
  the new token is shown once. Mobile inbox polling is ten seconds until a named invalidation
  is designed; do not infer immediate delivery from a successful build.
- **Staff acceptance is the kitchen boundary.** A device-authenticated, PIN-verified operator with
  `pos.sell` accepts or rejects the entire proposal. Acceptance adds all items, refreshes the same
  whole-check reservation, creates the normal KDS round, records the review and audit, and commits
  once. Any validation/stock/reservation failure rolls the whole action back. Existing unsent staff
  lines must be sent or removed first so acceptance cannot silently send an unrelated draft. A dish
  the branch marked sold out that day is refused here with the dish named: acceptance is an intake,
  and an intake is where the sold-out flag belongs.
- **An old scan cannot order for the next guest — but only a _closed_ check ends a scan (`9.62`).**
  Reaching a terminal status (`PAID`/`CANCELLED`) revokes every session and expires pending
  proposals in the check transaction; QR rotation also revokes its sessions. `CLOSING` must **not**:
  it is the reversible settlement claim taken the instant a cashier presses checkout (`9.48`), and
  treating it as a close meant one mismatched payment destroyed every waiting proposal at that table
  for good — invisibly, because the staff inbox lists only `PENDING`/`ACCEPTED`/`REJECTED` and the
  reopen path restores nothing. Moving a party keeps the scan-time table snapshot immutable while the
  staff inbox resolves the check's current table, and guests must scan the destination table QR again.
- **Waiting proposals are bounded per check, and their badge is live everywhere.** A 12-hour session
  under a per-minute rate limit can still accumulate, and the inbox reads the newest 100 rows, so one
  phone must not be able to push a real order off the list. The register's pending count sits on the
  left rail to be seen from any screen, so its data is polled from any screen — a badge fed only
  while its own tab is open announces nothing.
- **A table service call is not an order line (`9.69`).** Water, cutlery, bill, menu-help and a
  validated free-text request live in `bms_restaurant_service_calls`; they never enter a basket,
  reserve stock or create a kitchen ticket. The QR session supplies tenant, branch, table and check,
  while the browser supplies only the request code/note and an idempotency key. A partial unique
  index permits only one unacknowledged call per check across all phones at that table. Staff reads
  remain branch-scoped by the device; `pos.sell` plus PIN and an open shift are required to move
  `PENDING -> ACKNOWLEDGED -> COMPLETED`. Terminal check closure expires any active call in the same
  trigger as the QR session and pending order proposals; `CLOSING` remains reversible and does not.
- **Branch scope applies to floor management, not just the permission (`9.62`).**
  `restaurant.floor.manage` says a person may edit floors, never which branch's. Every floor query
  and mutation resolves the owning branch — from `locationId`, or from the area/table row when that
  is all the argument list carries — and refuses one outside the caller's `bms_user_allowed_locations`
  scope; the branch picker reads the same scoped list so the UI cannot offer what the server refuses.
  Rotating another branch's QR invalidates the sticker physically on its table and cuts the guests
  seated at it, which is the widest blast radius on this surface.
- **Not built, and not to be faked**: offline-first dine-in sync and central printer-profile
  distribution. Split/merge, the queue/reservation board and the explicitly labelled Desktop-local
  station-printer pilot are implemented above; delivery-platform support is governed separately by
  the provider-contract gates below.

## Board game cafe

**Chat booking follows branch policy (`10.48`–`10.49`).** The customer
tool previews server-resolved branch/time/duration/party details without writing; the pipeline saves
the fingerprint and accepts a short affirmative only after that exact latest assistant summary.
Consent expires after 15 minutes and any intervening message consumes it. The server rechecks all
fields/configuration inside the write transaction, locks the CRM customer to enforce at most three
active future CHAT bookings. The default inserts `REQUESTED` with no table/confirmed timestamp;
an explicitly enabled `chat_auto_confirm` allocates a table under the shared reservation locks
and inserts `CONFIRMED` atomically. No available table rolls the whole request back. The policy bit
is part of the consent fingerprint, so a changed setting requires a fresh summary. Tenant and CRM
identity are server-derived; contact name/phone are CRM snapshots, never tool arguments. A composite
customer FK cascades hard erasure (normal CRM soft deletion preserves history). Only active,
booking-enabled, no-deposit branches qualify; public-directory visibility does not apply. Staff
review retains the existing POS PIN/table locks. Chat has no email/public token/deposit, no automatic
decision notification. `manage_board_game_booking` can cancel the customer's own no-deposit CHAT
request/confirmed booking or reschedule a CONFIRMED booking on its existing table before check-in.
It rechecks channel identity, ownership, row version, branch policy and locked availability in the
write transaction. A missing/ambiguous reference or stale consent writes nothing. Refund, discount,
extra-time and staff-help actions only create a customer-confirmed Inbox note and staff mention,
with an idempotency result and audit in one transaction. Staff use existing permission-gated
payment/POS operations to approve and apply any money or time change. Status reads are tenant + customer scoped.
Every request/summary/status reply is server-composed, including after a model/provider failure.
Numbered chat choices are server-owned conversation state, not model interpretation: a code resolves
only against the exact latest prompt hash and expiry. Selecting cancel opens the existing fresh
confirmation summary; it never cancels immediately. A selected reschedule carries the verified
reference/current duration/current party size so the customer supplies only the new date/time unless
they explicitly change another field. A stale/expired menu cannot fall through to quantity parsing;
the customer gets a fixed retry reply. With no pending menu, numeric fields keep their usual meaning.
This contract also covers order/restaurant confirmation, ordinary selections registered through
`present_customer_choices`, and pharmacy intake/approved checkout. Ordinary input choices cannot
grant business confirmation. Pharmacy intake additionally rechecks case/stage/question context.
Typed confirmation has the same menu-freshness requirement. The backend claims the exact pending
menu snapshot before dispatch; a consumed or changed snapshot is refused, without replacing the
domain's own transactional idempotency. Order confirmation retains the quoted item draft, including
pack/modifier codes and allowed fulfillment arguments, rather than reconstructing it from history.
Multi-line product choices keep `A1`/`B2` internally but show one numbered menu per ambiguous line,
retaining the entire basket until every selection and the final confirmation are complete.
Stock recovery menus carry exact server-owned SKU/variant actions, not prose interpreted as an
order. A quantity reply binds to the latest exact variant question and expires; a revised basket
must be summarized and confirmed anew. Base-unit stock is never converted into a pack count by
the menu layer. Failed state persistence must not expose an unanswerable next menu.

**Keep chat and public discovery readers separate.** Customer chat reads only through
`listBoardGameChatBranches({ tenantId, client })`; `/board-game` and `/api/board-game/nearby`
read only through `listPublicBoardGameCafes()`. Never swap them or add an `includeHidden`
escape to the public reader. Chat requires a non-optional, validated tenant and unconditional
`profile.tenant_id = $1`, a saved branch profile, active branch/tenant and board-game archetype.
`profile.public_visible` controls only directory discovery; `publish_rates`,
`publish_availability`, opt-in `publish_table_details`, title visibility and lost/retired-copy
exclusions still govern chat. Published table details are grouped by active area/floor label and
seat capacity only; never expose table numbers/ids, occupants, sessions or customer data.
Both readers share one SQL projection for rates, current seating counts and game highlights;
the public reader alone retains the directory visibility and optional-tenant predicates.
Customer tool results must continue to omit internal branch/table/copy identifiers.
Pass plans and offers are a separate per-row chat publication choice (`10.117`): existing rows
default to private, and customer reads require active rows plus `publish_to_chat` in the selected
active branch or tenant-wide scope. An empty published list is `NOT_PUBLISHED`, not proof the shop
has no plan or offer. Listed terms are not eligibility or a final bill; never expose an internal
required-product SKU or staff note. A purchased-pass balance comes only from the channel-bound
customer and a matching ledger, not from the current plan catalog.
Both restaurant and board-game table detail lists are bounded to 100 groups, with a 101st group
used to detect truncation. `tableDetailsTruncated=true` must be explained as partial coverage;
never derive a whole-branch total or an absence claim from the partial list. Unpublished details
and their truncation status stay `null`.

`10.40` time buy/get offers repeat per participant over already-rounded billable minutes, using
the frozen hourly rate. They compete with other offers and member passes, never stack with them,
and freeze their net amount/discount at group close. A fixed-price cap is not an equivalent rule.
Actual-time visits qualify without buying time in advance. New snapshots retain the close-time
offer decision and buy/get paid/free minutes; checkout reads that evidence, never today's offer
configuration to explain a frozen bill. Missing legacy evidence remains unknown.

`lib/bms/boardGameCafe.ts`, `/admin/board-game`, `/board-game`, `app/api/{bms,pos}/board-game/*`,
and migrations `9.79`–`9.83`, `9.89`–`9.94`, `9.96`, `9.98`, `9.99`, and `10.0`–`10.7` own timed play sessions, where a party is sitting,
what a bill settles, and the
playable game library. The operating brief is
[business/board-game-cafe.md](business/board-game-cafe.md).

- **Time, retail goods, and playable copies stay separate.** Snacks, drinks, accessories, and games
  sold to take home remain Products/Inventory. Participant time is calculated from rate snapshots on
  the session. A library copy is an asset with checkout/return/condition state and borrowing it never
  moves sellable stock.
- **A bill belongs to a billing group, never to a table (`9.89`).** `bms_board_game_billing_groups`
  owns the settlement key, the frozen `charge_snapshot`, the `amount_due` and the settling order; the
  session owns seating and timing only. Opening a table creates one group per group number the staff
  typed, so an unsplit table still produces exactly one bill. Every operation that names a bill takes
  a **group id**: a table id is ambiguous the moment the table is split, and an operation that
  guesses will one day charge the wrong people. The session's own money columns are history —
  writing them again is how two rows start disagreeing about what the table owes.
- **A bill can be ordered onto while people are still playing (`9.90`).**
  `bms_board_game_group_items` is the tab and the group's PENDING order is a reservation derived
  from it. Adding a line reserves stock **now**, because the drink is already gone; the old
  reservation is released **inside the transaction that builds the next order**, so stock is never
  briefly free for another register to sell. Tab lines are server-owned: a caller cannot put an
  item on a bill without it passing through the add path that reserved it. Serial-tracked products
  are refused on a tab, since serials are collected from the register's cart and a tab line never
  reaches that gate. `tab_amount` is the tab's value and stays separate from `amount_due`, the
  frozen play-time charge — one column for both means closing the table overwrites the snack total.
  The register must charge `totalDue` (time + tab): billing only the time sends a short amount and
  the whole bill is discarded as `PAYMENT_MISMATCH` at the counter.
- **The group freezes the bill before POS receives it.** Opening snapshots hourly rate, minimum,
  rounding, and grace per participant. Closing requires every checked-out copy to be returned and
  writes `charge_snapshot` plus `amount_due` **on each group**, charging only that group's people;
  POS reads that frozen result and never accepts an amount supplied by the browser. `recordPosSale()`
  validates branch/state again and marks the *group* `PAID` in the same transaction as payment,
  stock, tax, drawer, receipt, and audit. A closed group refuses new players, because their time
  could never reach the lines that were already frozen.
- **One group may pay and leave while the others keep playing (Phase 3).** Closing one group freezes
  only that group's time and tab; other groups remain `OPEN`, keep accruing time and may accept new
  participants or tab items. Paying the early bill does not free the table. A game loan belongs to
  the whole session: it may stay checked out while another group is still open, but the last open
  group cannot close until every copy is returned. Awaiting payment is `g.status = 'CLOSING'`, not
  `current_order_id IS NULL`—a group with tab items already has a PENDING reservation order before
  checkout.
- **Capacity is an explicit staff override, never an accidental bypass (`10.7`).** Open, add-player,
  seating move/merge and group detach all compare the resulting active headcount with `table.seats`.
  Over-capacity requests require `allowOverCapacity = true` after the register shows the exact count;
  the server includes that decision in idempotency and audit data. A client-side warning alone is not
  a guard, and an unconditional server rejection does not match real tables that can add chairs.
- **Purchased time may belong to a participant (`10.7`).** `ACTUAL` bills elapsed time,
  `SESSION_END` follows the visit's adjustable fixed end, and `DURATION` snapshots an independent
  `planned_end_at` from that participant's join time. Charge calculation and alerts read those
  timestamps; they never persist a mutable expired flag. Changing the session end may update only
  `SESSION_END` rows—rewriting `DURATION` would change something that person already bought.
- **Open billing groups may merge or detach; frozen bills may not (`10.7`).** Merge moves the source
  participants and active tab rows into a target group in the same session, rebuilds both stock
  reservations atomically, and retains the source as `MERGED` history. Detach creates a new
  session/seating on a free table and moves one group, its participants/order, and only explicitly
  selected loans/holds. It requires another live group to remain in the source; the last group uses
  normal seating move. Neither command may rewrite a `CLOSING`, `PAID`, or cancelled bill.
- **The table belongs to a seating, the money to a session, and both statuses are derived (`9.91`).**
  A seating is the current physical occupancy: one `ACTIVE` seating owns one table (partial unique
  index), and several sessions may share it after a merge. A session is `OPEN` while any of its
  groups is; a seating is `ACTIVE` while any of its sessions is. Both formulas live once, in
  `refreshSessionFromGroupsInTx()` and `refreshBoardGameSeatingInTx()`; `pos.ts` calls the first
  instead of writing its own `UPDATE`, because two copies eventually disagree about whether the
  table can be reopened. Paying one bill must never free a table where anyone is still playing.
  `bms_board_game_sessions.table_id` is now history — the table a visit *opened* at. Every "which
  table is this?" read goes through the seating; reading the session's column shows the guest a
  table they left an hour ago.
- **Moving and merging change position only (`9.91`).** Neither touches a session, billing group,
  tab row or order, so bills, clocks and game loans keep their ids across both. `move` relocates the
  selected party to a **free** table — the seating itself when it holds one session, a detached new
  seating when the table was merged — and `merge` sends every session at this table into the
  destination's seating, closing the source as `MERGED`. Each refuses the other's job rather than
  guessing: moving onto an occupied table and merging into a free one are both rejections, because a
  silent guess moves people the operator did not choose. One tenant-level advisory lock serialises
  floor moves, and both the opening path and a relocation lock the destination `bms_board_game_tables`
  row, so a table cannot be claimed twice between check and write. Locks are taken sessions-first,
  then seatings — the same order settlement uses.
- **Both registers reach every command, and the contract checks both directions.** The browser
  (`POST /api/pos/board-game`) and the native app (`bmsPosBoardGame*`) dispatch the same
  `BOARD_GAME_POS_ACTIONS` table through `lib/bms/boardGamePosOperations.ts`; only authentication and
  the error shape belong to an adapter. `scripts/board-game-pos-parity-contract` reads the write
  actions out of the real dispatcher — never a list the test types itself — and fails when either
  surface cannot reach one. Checking only the browser is how `tab.add`/`tab.remove` sat in the table
  from `9.90` until `9.94` with no mutation for the app to call: the native register could show a
  tab it had no way to add to, and nothing was red.
- **Every mutation is scoped and retry-safe.** They use tenant transactions, advisory/idempotency
  locks, and location checks derived from the authenticated actor/device. Closing a table derives one
  settlement key per group from the caller's single key, so a retry is stable; replaying a key with a
  different request hash is an error.
- **A member pass is an entitlement, never a Product (`9.92`).** It has no SKU and never moves
  stock, exactly like play time. The plan is snapshotted onto the member's contract at sale time, so
  a price change never rewrites a contract already sold, and the minute balance is a **cache of the
  ledger** — the rule store credit (`8.9`) and points (`7.96`) already follow. Coverage is applied
  when a billing group is **closed**: the passes are locked first, the frozen snapshot records the
  gross amount, covered minutes and covered amount per person, and the minutes are spent in that
  same transaction. A preview never spends a quota, or two tables open at once are each quoted the
  same last hour. An unlimited pass must leave exactly zero (subtract the whole line, never
  recompute from minutes); a line that costs nothing never burns a quota; a member holding several
  passes uses the one that can help (unlimited, then minutes left, then soonest to expire); closing
  twice spends nothing twice and cancelling a closed table gives the minutes back. A fully covered
  bill totals ฿0 and is the **only** sale allowed to settle with no payment lines — every other
  channel still requires one, and the amount-equals-payments check still decides. That exception has
  to exist at **every adapter edge, not only in `recordPosSale()`**: each register parses its own
  payment rows before the service ever runs, so the browser route refused its own ฿0 bills from
  `9.92` until `9.94` while the service would have accepted them. It opens only for a request that
  names a `boardGameBillingGroupId`, and only that request — `scripts/board-game-pos-parity-contract`
  walks `apps/web` and fails on any other opt-in. A ฿0 total is also not proof that a pass paid:
  non-billable spectators and a visit still inside its grace window reach zero with no pass at all,
  so the amount a pass covered is read from `passCoveredAmount`, never inferred from the total.
- **A branch-scoped pass is a rule the server keeps.** `bms_board_game_pass_plans.location_id`
  declares "this pass belongs to that branch only" — `NULL` means every branch. The check lives in
  `issueBoardGameMemberPass` as well as the route, because a caller that skips the route (a test, an
  internal job, a future surface) would otherwise sell across branches with nothing to say so. The
  catalogue a screen receives is filtered the same way: offering a plan that will be refused on
  submit is a screen lying to the person using it. Since `9.94`, the member contract itself
  snapshots `location_id`: coverage, lists, totals and cancellation authorization read that immutable
  scope, never the current plan. Moving a plan therefore cannot move old customer entitlements, and
  a pass sold at one branch cannot cover time at another.
- **The pass minute balance is a cache, and the cache is measured.**
  `boardGamePassOutstanding()` recomputes every `MINUTES` balance from `bms_board_game_pass_ledger`
  and reports `balanceMismatchCount`, exactly as loyalty points (`7.96`) and store credit (`8.9`)
  do. An unlimited pass has no balance to compare and is counted as contracts, not as zero minutes.
  `balanceMismatchCount` must be 0 before books close; anything else means some write path stopped
  recomputing and nobody can say when it started. Fixtures must reach their state the way the
  system does — writing a balance with no matching ledger row makes the guard report a drift that
  is not real, and a guard that cries wolf is one nobody reads.
- **Automatic pass renewal spends real store credit or creates nothing (`10.4`).** The funding credit
  must be bound to the same CRM customer. A due cycle creates a new snapshotted pass, pass-ledger ISSUE,
  confirmed member-pass payment and store-credit REDEEM in one transaction. Insufficient/expired credit
  creates no entitlement and moves the agreement to `PAST_DUE`; retry keeps the same scheduled cycle.
  Never pretend to charge a stored card until a verified provider/vault contract exists.
- **Board-game offers discount frozen play time only (`10.3`).** The server automatically chooses the
  cheapest eligible typed offer and compares it with pass coverage; they never stack, and ties preserve
  the pass quota. A required SKU is only an eligibility condition on a real active tab line. It remains
  a Product reservation/order/stock movement and must never be smuggled into a time package.
- **POS explains the winner, not the catalogue.** Browser and native checkout read the frozen offer or
  pass benefit from the billing-group snapshot and show one compact explanation. They never download
  offer rules or recompute eligibility; renewal setup and complete offer management stay in Admin.
- **Everything the open/read/close/cancel paths of a table touch is declared in
  `scripts/schemaReadiness.mts`.** `db/checks/schema-readiness.sql` is the only tool that runs on
  the production server (no Node there). "It is gated by the archetype anyway" is not a reason to
  leave a migration out: once a shop *is* a board-game cafe every one of those paths reads those
  tables on every action, so an undeclared file makes the check answer "ready" for a database that
  cannot open a single table — which CLAUDE.md already calls worse than having no check.
- **Alerts are a projection of time.** `ENDING_SOON` and `OVERDUE` are computed from the earliest live
  session `expected_end_at` or participant `planned_end_at`, `alert_before_minutes`, and current time.
  They are not a mutable status column and cannot replace a fresh authoritative read.
- **Member identity comes from CRM.** A MEMBER participant references an existing customer/member;
  public/member-search responses expose only the bounded identity needed to select that member.
  An identity document held as collateral is a separate record (`9.93`), never a session note.
- **A held identity document is erased the moment it goes back (`9.93`).** A card belongs to the
  **visit**, not to the member. The number is optional; when typed it is stored through
  `encryptSecret()` and only its last four characters ever leave the server. **Releasing a hold
  purges the name, the number and the tail in the same transaction** and stamps `purged_at`, leaving
  a tombstone that still answers "did it go back, and who handed it over"; a hold that is still
  `HELD` keeps its number on purpose, because that is the incident it was recorded for. **A table
  cannot end while a card is held** — the gate sits at all three exits (last billing group, whole
  table, cancel), and only at the last group, so an early-paying party still leaves normally.
  A new hold is accepted only while the session is `OPEN`, so none can arrive after the close gate
  changes it to `CLOSING`; final POS settlement repeats the held-card guard for pre-`9.94` rows.
  POS locks session → billing group → order, the same order as close/cancel, to avoid a deadlock at
  the exact moment the counter takes payment.
  Returning a game copy does not release a card: the system records a physical act, it cannot
  perform one. **Reading a stored number back is its own permission** (`board_game.identity.reveal`,
  Manager), exists only in the back office, and writes an audit row every time — a register is a
  shared screen facing the customer. No photograph of a document is stored. Both registers reach
  taking and returning through the one shared command table; neither reaches the reveal.
- **Public discovery is explicit and aggregate-only.** Choosing the archetype never publishes a
  branch. Coordinates and `public_visible` must be set deliberately; the public route is rate-limited
  and returns no table ids, session ids, participant names, customer ids, or other operational data.
- **A queue row is not a session (`9.99`).** It owns the branch/service-day queue number and the
  wait before a party has a table; it never starts a clock, creates a bill, or reserves stock.
  Arrival order stays visible but is not strict FIFO because table capacity matters. Seating locks
  the queue row and calls `openBoardGameSessionInTx()` in the same tenant transaction that changes
  it to `SEATED` and links the real table/session. Never mark it seated first, duplicate the
  open-session SQL, or treat `expected_end_at` as a promised availability time.
- **A reservation is a guarded pre-session window (`10.0`), not another visit or money path.** It
  reuses the waitlist aggregate with `kind = 'RESERVATION'`, names one branch table and fixed time
  window, and starts no clock, bill, order or inventory reservation. Booking, check-in and seating
  take the table lock and reject overlapping `CONFIRMED`/`WAITING`/`CALLED` reservation windows.
  Check-in is accepted only from two hours before through six hours after the start, allocates the
  normal service-day queue number atomically and becomes `WAITING`; direct seating uses the same
  arrival window and the existing `openBoardGameSessionInTx()` transaction. A live open-ended
  session blocks a new booking, and a fixed session whose expected end crosses the requested start
  blocks it too. Editing is allowed only while `CONFIRMED`; it locks the row and old/new table keys
  in sorted order, then repeats the same capacity/session/overlap checks. The guarded frequent cron
  uses `FOR UPDATE SKIP LOCKED` to mark untouched rows `NO_SHOW` six hours after their start, never a
  party already in `WAITING`/`CALLED`. Browser and native POS dispatch the same shared commands. Do
  not turn a reservation deposit into a Product SKU or a second board-game billing ledger.
- **A public booking is a request until staff assigns a table (`10.1`).** A branch must opt in, the
  public row starts as `REQUESTED` with no table id, and staff confirmation repeats the normal table
  lock, capacity, live-session and overlap checks before becoming `CONFIRMED`. The raw customer
  management token is never stored. Public endpoints are rate-limited and expose no contact data.
  Reminder delivery claims rows with `FOR UPDATE SKIP LOCKED`, retries a bounded number of times and
  never changes booking authority.
- **Reservation completion stays in the payment domain (`10.2`).** Public `datetime-local` input is
  interpreted in the branch timezone, the browser reuses one opaque request token across retries,
  and stale `REQUESTED` rows expire. Confirmation snapshots the branch's NONE/FIXED/PERCENT deposit
  policy; private slip evidence creates a `BOARD_GAME_RESERVATION` target in `bms_payments`, and only
  normal `payment.confirm` authority changes it to paid. Check-in/seating require the deposit to be
  paid or not required. At POS settlement a linked `RESERVATION_DEPOSIT` internal tender reduces only
  cash to collect; gross tax/loyalty and the real board-game billing group/order stay authoritative.
  Applications are immutable allocations that prevent reuse. Refundable cancellation and unused
  remainders are refunded on the original payment; late cancellation/no-show forfeits them. Never
  make a deposit a Product SKU, stock reservation, or parallel money ledger.
- **Fake data remains removable.** `/api/dev/fake/bms-board-game` creates `FAKE`-marked areas, tables,
  rates, sessions, games/copies, loan states, members, and an unpublished discovery draft. Cleanup
  removes orders linked to fake sessions first, then sessions/library/floor/rates, so no FK or paid
  receipt is left pointing at deleted fixture state.
- **Analytics (`10.89`):** physical occupancy and per-session table membership are separate tenant
  ledgers, written in the seating transaction. Effective branch hours are the denominator; current
  active/blocked flags are not historical. Allocate recognized money over the full visit path before
  filtering an area; returns use frozen component allocations and can originate in older periods.
  Open intervals stop at transaction observation time. Missing hours/costs remain unknown. This is
  not net profit and does not include fixed costs or depreciation.
  `CURRENT_CAPACITY_BASIS` must disclose the current-table/seat capacity assumption; it is not
  proof of historical active/blocked state. Revenue-only heatmap buckets cannot be dropped just
  because opening hours are absent. Participant counts follow their actual area intervals, not
  everyone who ever shared their session. Reservation wait starts at check-in; missing or invalid
  arrival evidence is excluded with `WAIT_TIME_INCOMPLETE`, never replaced by reservation creation.
  Staff AI loan rankings/table revenue reuse this report through `report.view`-gated read tools;
  branch discovery is actor-scoped, costs are withheld, and no customer surface exposes these tools.
  Loan counts are not product sales or distinct players; attributed table money is not cash receipts.
  Additional SUMMARY/HEATMAP/OFFERS owner reads also withhold costs; PROFIT is merchandise-only
  gross profit and rechecks `product.view` AND `tax.document.view`. Operational floor/pass reads
  retain `board_game.session.manage`, library reads retain `board_game.library.view`; all are
  staff-only, branch-authorized and PII-free. Shared pass balances must not be summed across
  branches; expiring balance is minutes, not pass count. UNPLAYED means no retained branch loan,
  not proof never played. Disclose pagination/quality warnings. No inferred net profit, box ROI,
  causal uplift, future demand/staffing, purchase quantities or session churn; generic SKU tools
  cannot substitute. Export branch/area filters apply only to BOARD_GAME_ANALYTICS; emailing
  remains human-confirmed. See `docs/ai/tools.md` for the projections and deterministic intent guard.
- **Not built:** stored-card renewal (store-credit renewal exists in `10.4`). Extend the existing
  CRM/reporting/payment domains; do not create parallel customer or money ledgers.

## Product catalog: variants, sales surfaces, and stock policies

`lib/bms/{shopArchetypes,storeCapabilities,stockConsumption,products}.ts` and migrations
`9.40`–`9.43`, `9.51`, `9.52` own what a product _is_ (its serving options, which channels may sell
it, how its stock is consumed) independently of how many units are on a shelf.

- **Recipe definition changes append a version.** `upsertProductRecipe()` never replaces components
  or yield under an existing id; unchanged definitions and status-only edits retain their id.
  Keep allocation/activation/readiness and `product.recipe_upsert` audit in one tenant transaction
  under the product row lock. Reject fractional base quantities instead of truncating them.
- **Restaurant stock/cost evidence belongs to the check item (`10.61`).** First successful kitchen
  send freezes resolved ingredient/modifier quantities, recipe references and catalog cost (including
  unknown cost) on the item. Whole-order rebuilds, split/merge and kitchen cancellation reuse that
  evidence; NEW lines in provisional reservations are not frozen. Each order line links to its check
  item, so two rounds of the same menu may consume different recipes. Explicit v2 empty consumption
  never falls back to today's policy. Legacy SENT lines require exact persisted reservation evidence,
  labelled `LEGACY_RESERVATION`; missing/ambiguous/non-integral evidence fails closed, not reconstructed
  from current recipes or costs. This is stock/cost pinning, not price/modifier-availability pinning:
  existing catalog validation and pricing rules still apply on a rebuild. Restaurant return promotions
  group loose lines across rounds; named packs and ordinary retail behavior stay separate.

- **Subrecipes pin versions, not active pointers (`10.62`).** Recipe saves compile selected child
  versions into the existing integer leaf BOM; stock/availability/cost readers must not recursively
  expand current recipes at sale. `direct_items`, subrecipe references and ordered `sop_steps` are
  definition content: editing any of them appends a version in the same tenant transaction/audit.
  Child quantity means output base units, not batches; reject non-integral expansion, overflow,
  cycles, excessive depth/size and foreign references. Inactive pinned versions remain valid.
  Product row locking serializes saves; source recipe uses NO KEY UPDATE, compatible with child
  KEY SHARE/FK locks. Do not strengthen that source lock to FOR UPDATE without concurrency proof.
  Legacy flat inputs cannot edit away a composed definition. SOP is staff-written reference text,
  not AI guidance, a production ledger, or proof of completed kitchen work.

- **Recipe cost estimates are planning, not ledger authority (`10.63`).** `cost_assumptions` is
  copy-on-write recipe content. Omission preserves it; explicit null clears it. Labor/energy inputs
  describe the entire output batch INCLUDING child preparation; never add child overhead again.
  Read compiled leaf ingredients against current catalog costs, labelled with version/observation
  time. Missing/invalid cost or unprovided overhead is unknown, never zero; expose known subtotal
  separately and null full totals. Staff source notes are assumptions, not verified expenses. Never
  import this estimator into sales, stock, sent-item snapshots or profit reports. No actual COGS claim.
- **Yield and Q-Factor never move stock.** `qty` on a recipe line is the quantity before trimming; `yieldPercent` lives only in
  `direct_items` and must not reach the leaf BOM or multiply cost again. `qFactor` is written to `cost_assumptions` only when used,
  because older code rejects the key. An omitted field keeps the saved value (older clients); null clears it. Food cost % is
  ingredients + Q-Factor over revenue before VAT, and stays null when a cost, price or VAT setting is unknown.

- **Price/break-even preview (phase 5) is read-only planning.** Require product.view + report.view,
  derive tenant, reuse the current complete recipe estimate, and never accept a client unit cost as
  authority. Separate VAT/GP bases explicitly. Missing costs are unknown, not zero; non-positive
  contribution has no finite positive-volume target. Ceil whole-unit targets from unrounded math.
  Scenario alternatives are not a menu sales mix. Never add labor/energy or monthly expenses twice,
  persist a preview as a real price, infer tax/provider settings, or import this calculator into POS.

- **Menu/promotion planning (phase 6) is not a historical sales report or selling rule.** Require
  product.view + report.view; server-derived tenant/cost only. Bounded 2–12 distinct recipes, per-read
  observation times, staff-supplied daily demand and source/population note. Any unknown cost/demand
  disables the common engineering benchmark; zero total demand has no groups. Weighted contribution
  uses cent-rounded unit figures and exact fraction comparisons; equality is high. Negative margins
  stay negative even for a relative STAR. Bundle includes gift quantities and its own extras once;
  compare the same quantities individually, never add bundle demand/profit to the menu-mix totals.
  No price/promotion persistence, POS import, automatic tax settings or fabricated sales evidence.
  Recipe selectors must inherit the disabled Form context during calculation. Invalidate pending
  responses on edits/unmount; success, error and loading cleanup must respect the latest request.
  Compare current form values as well, since programmatic updates can skip onValuesChange.

- **Sales evidence (phase 7) is not a net-profit report.** `bmsSalesEvidence` requires report.view +
  tax.document.view; service reads branch scope in the same serializable tenant snapshot. Keep sale,
  return acceptance, completed payment refund and CREDIT debt reduction on their distinct event
  dates/branches. Never multiply them by joining headers to multiple payment allocations or subtract
  refunds twice. Use line_amount and saved cost, not current catalog/recipe estimates. Derived
  proportional discount attribution is not posted history; return quantity cost basis is not proof
  of restocking. Unallocated return VAT/shipping/rounding, tax notes and missing/legacy evidence stay
  explicit. Decimal strings/BigInt conserve satang; read caps mean INCOMPLETE, SQL failures never zero.
  Net revenue/cost/profit remain null until the later evidence reconciliation is implemented. No
  silent migration of the old profit report or reconstruction of missing historical snapshots.
  New return evidence (`10.65`) is captured at INSERT by processPosReturn under its existing tenant
  transaction/order lock, with the return audit. Snapshot updates/backfills are forbidden; replay
  and settlement cannot refresh it. Exact-pricing returns retain shipping/extras/signed rounding
  until full return; legacy proportional policy is explicitly versioned. VAT is a cumulative
  allocation of saved SALE buckets, not an issued credit note or today's VAT configuration. Unknown
  prior snapshots/buckets stay unknown. Keep post-commit credit-note issuance separate and never
  change the financial refund/stock calculation to make reporting evidence look complete.

- **Bank reconciliation (`10.110`) is an evidence sidecar, not a posting engine.** It is disabled
  unless both server and public rollout flags are explicitly enabled. Statement files are private,
  tenant-owned, size/row bounded, formula-free, hash-deduplicated and downloadable only through the
  dedicated `bank_reconciliation.view` route; the generic sequential file route must fail closed.
  Imported rows become reviewable only after explicit commit and are immutable thereafter. Candidate
  matching is deterministic, bounded and propose-only; a reviewer with `bank_reconciliation.review`
  confirms the exact source fingerprint and amount. Never mutate or infer authority over payment,
  AR, expense, refund, delivery-settlement, tax, stock or accounting rows. Ignore, void, close and
  reopen require a reason/confirmation where applicable and audit in the same tenant transaction.
  Month close rejects unresolved/stale/partial rows and known balance differences. Open Banking
  remains `NOT_CONFIGURED` until a real provider contract and credentials exist; do not simulate it.

- **Operating-cost review (`10.64`) is not a ledger.** Require report.view + expense.view +
  delivery.settlement.view and unrestricted all-branch access; writes also require expense.manage,
  human confirmation and reason. Source-derived amounts, fingerprints, optimistic versions, exact
  retries and transactional before/after audit are mandatory. Dedup uses reviewed canonical keys,
  never equal amounts or chains. Never double-count inventory purchases, statement lines or drawer
  movements. Non-cash depreciation is whole-month planning, not a tax schedule. Missing/stale/non-THB
  or truncated evidence means unknown; reviewed records do not imply complete bookkeeping.

- **Expense allocation (`10.66`, phase 8) does not post another expense.** Reuse reviewed monthly
  source amounts (including negative credits and monthly depreciation), never ingredient purchases
  or recipe overhead estimates. Require all phase-4 source permissions plus tax.document.view and
  all-branch scope; save adds expense.manage, explicit preview confirmation, matching fingerprint
  and expected version. Source/driver reads share the allocation's serializable tenant transaction.
  Append a version and audit together, never update history; exact replay is audit-free. Signed
  BigInt allocations conserve cents. Overlapping targets, zero nonzero-expense denominator and
  truncated/unknown evidence reject; no guessed equal shares. Sales drivers are gross recorded
  product activity BEFORE returns/voids, not net revenue. Stale saved allocations remain visible
  but excluded from current totals. Excluded/duplicate sources deactivate allocations without
  deleting evidence. Keep this out of existing money, stock, tax and legacy profit engines.

- **Recorded net profit (phase 9) is read-only, before income tax.** Compose the shared monthly
  sale stream, reviewed expenses and current allocations on the same serializable tenant snapshot,
  requiring all source permissions and all-branch scope. Deduct accepted returns once, never again
  at refund/CREDIT reduction. Saved SALE VAT allocation is not an issued credit note. Only historical
  CATALOG_AT_SALE cost qualifies; return quantity basis is not proof of cost reversal, so net COGS/
  profit stays unknown for returns. Detect blind returns and unvalued stock loss/adjustment evidence.
  Missing/legacy/unreconciled/truncated sources yield null full totals, not zero. Whole-tenant cost
  uses recognized source amounts once; grouped profit requires current allocations, and branch-wide
  buckets never become guessed channel costs/subtotals. COMPLETE describes loaded evidence only,
  not complete bookkeeping, purchase-lot valuation or statutory profit. Never overwrite old reports,
  backfill historical snapshots, use current recipe estimates or create accounting postings here.

- **A store capability is a real switch only if something calls `isCapabilityEnabledInTx()` for
  it.** `business_archetype` selects a preset of capability flags at signup
  (`shopArchetypes.ts`), but most of that preset is descriptive, not enforced — `PACK`,
  `MULTI_BARCODE`, `LOT_TRACKING`, `EXPIRY_TRACKING`, `FEFO`, `SERIAL`, and `PHARMACY_POLICY` are
  inferred from data that already exists (a pack row, a lot row, `serial_tracked`,
  `business_archetype = 'pharmacy'`) and toggling them changes nothing. Only `RECIPE`,
  `MODIFIER`, `WEIGHTED_PRODUCT`, `WASTAGE`, and `KITCHEN_WORKFLOW` gate real behavior, and
  `store-capability-gates-contract.test.mts` asserts the switch list on `/admin/stock-models` and
  the set of `isCapabilityEnabledInTx()` call sites are identical **in both directions** — a
  capability with no reader is a lie told to the operator, and a gate with no switch cannot be
  turned off by a shop that needs to.
- **`bms_product_variants` (`9.51`) is the one source of truth for a product's serving/size
  options — never `bms_inventory`.** A `RECIPE` or `NON_STOCK` item's own inventory row is
  deliberately held at zero (`"A recipe menu may have a variant while its own inventory remains
zero"`, verbatim from the migration comment); reading `bms_inventory` to answer "what sizes does
  this product have" returns nothing for exactly the items this system exists to sell, and the
  model has no way to recover because `create_order` requires a size. Writing to
  `bms_inventory`/`bms_product_packs`/`bms_product_recipes`/`bms_product_modifiers` syncs a variant
  row **into** `bms_product_variants` one-way via `bms_ensure_catalog_variant()`; nothing syncs the
  other direction, and `upsertProduct()` writes the variant without ever creating an inventory row.
  `listRestaurantMenu()` and `resolvePosScan()` already read variants for this reason;
  `checkStock()`'s menu-size lookup (AI/chat path) was found reading `bms_inventory` during the
  2026-09-04 restaurant-chat-delivery recheck — it looked correct because sample-data seeders and
  the `9.51` backfill both happen to write legacy sizes into the same rows, so it was green in every
  demo and broken for every menu item a real shop typed in. `listSellableProducts()`
  (`search_products`) still has this bug as of this writing — check the current source before
  trusting `availableSizes` from search results for a `RECIPE`/`NON_STOCK` product.
- **`bms_product_sales_surfaces` (`9.51`) is channel authority; `bms_products.active` is only
  lifecycle state.** A product can be `active = true` and still be invisible on
  `RETAIL_POS`/`RESTAURANT_POS`/`PUBLIC_STOREFRONT`/`CUSTOMER_AI`/`ONLINE_ORDER` individually — every
  surface that lists or sells a product (`createOrder`, `resolvePosScan`, `listSellableProducts`,
  `listRestaurantMenu`) checks its own row, and a database migrated to `9.51` without a surface row
  for a given channel sells nothing on that channel, platform-wide, until the row exists. A brand
  new product is a **draft**: `upsertProduct()` ignores an `active` value supplied on creation (a
  bulk-import "active" column has no effect on a new row) and readiness checks
  (`getProductReadinessInTx()`) re-run on **every save of an already-active product**, not just on
  first publish — a blocker that has nothing to do with the field being edited (e.g. an unset VAT
  category) locks out that edit until the blocker clears.
- **`NON_STOCK` (`9.52`) sells with zero ingredient/inventory tracking; cost comes from
  `bms_products.cost_price`.** It exists for a shop with no time to write recipes, and is meant as a
  stepping stone up to `RECIPE`, not a permanent substitute for it. `bms_order_stock_lines`
  (the one view every stock-moving write path is required to read, per the reservation rule below)
  must treat "policy is `NON_STOCK`" as "zero consumption lines, deliberately" and keep that
  distinct from "no snapshot at all" (a pre-`9.40` legacy order) — collapsing the two branches makes
  every sale of every shop on the database fail, and `scripts/non-stock-policy-contract.test.mts`
  proves this by swapping in a version of the view without that branch and checking it breaks.
- **A capability or catalog-shape migration (`9.40`–`9.43`, `9.51`, `9.52`) is read by every order,
  not only restaurant ones.** `resolveStockConsumptionInTx()`, `checkStock()`, `resolvePosScan()`
  and `createOrderInTx()` all name these tables/columns on the common path every channel shares —
  the repo has no schema probe anywhere, so a database that has not applied one of these migrations
  yet fails every sale platform-wide the moment the corresponding code deploys, not just the feature
  the migration was written for. Always confirm the target database's applied-migration state before
  deploying code that reads a new column unconditionally.

## Operations checklists and food-safety evidence (`10.91`–`10.93`)

- Release H (`10.98`): holds restrict lot availability, never physical/value/quarantine balances.
  Canonical checklist approval is not release; separate proposer/reviewer confirms exact frozen
  lot quantity, hold version and inspection identity/version. Disposal also requires stock.adjust
  and uses canonical wastage in the same audited transaction. New hold/held return needs a new
  inspection. No automatic release on full disposal, no expiry override, no auto customer recall.
  Case edits never rewrite terminal inspection evidence. Inactive variants can still be restricted/
  disposed without enabling sales; rejection of stale proposals cannot depend on catalog eligibility.
  Held replenishment invalidates inspection and commits internal change notices in the same tx.
  Trace is bounded recorded evidence with explicit unknown/restricted history. Never deploy or
  roll back to a hold-unaware stock writer while active holds exist.
  POS scan/menu/variant/branch availability uses usable stock. Transfer/count quality rejections
  return business data after full rollback, not an unknown-result GraphQL error. HOLD/RELEASE
  enqueue existing branch inventory invalidations in the same transaction (no physical stock write).

- Release G (`10.97`): frozen E BOM demand, one branch/<=7 Bangkok dates, integer base units;
  deterministic once-only allocation is not a reservation. Usable stock and pending supply stay
  separate. Unknown receipt allocation or unreconciled lots never become "ready" by guessing.
- Inspection approval never receives stock. Separate receipt checks current versions, PO quantity,
  lot/date/unit and atomically calls `receivePurchaseOrderInTx`, preserving valuation, movement,
  exact provenance, audit and idempotency. This primitive never commits; caller rolls back failures.
  Rejected quantity moves no stock. G and branch-request procurement cannot share a PO allocation.
- Branch requests reuse approved/send/receive evidence. Since `10.107` transfers carry lots (FEFO
  out, same lot in); counts still refuse lot products. See [lot transfers](business/inventory.md#lot-transfers-10107).
  Canonical tasks retain their lifecycle and My Work/review/escalation. Details:
  [production/material workflow](business/operation-production.md#release-g--materials-replenishment-and-inspected-receiving).

Release F (`10.95`–`10.96`): [standards and improvement](business/operation-improvement.md). ACK is self-only;
TRAINED and another trainer's PASS/PRACTICE assessment are distinct evidence. Immutable SOP versions pin independent ack/training
bases; carry is explicit, never RBAC or shift gating. FAIL actions link uniquely to issues; followups
reuse canonical runs/notices. Closure needs verified non-void sources and approved current-cycle
rechecks. Weekly snapshots are immutable: exclude future/VOID denominator, label current evidence,
keep recipe/unit cohorts, never guess missing waste cost or infer causal/ranking scores.

Release E (`10.94`): physical production links canonical runs but never couples approval to stock.
Pin BOM/SOP/unit evidence; separate DIRECT output from virtual recipe SKU. Lock run → batch → sorted
catalog/stock; post input/output movements, lots, weighted value, audit and replay together. Output
value comes only from same-transaction persisted input value entries; unknown stays unknown. Use
existing exact-lot wastage and stock.adjust, never dispose production yield variance twice. Date-only
expiry is explicit, not safety certification. Details: [production](business/operation-production.md).
Disposal revalidates the frozen output unit/policy; detail reads share one serializable snapshot.
Recipe/output selectors search independently on the server. A denied retry after a lost response
must release the retry-only UI while keeping the original outcome explicitly unverified.

Factory extension (`10.122`–`10.127`): `bms_factory_qc_policies` may hold a newly posted output
lot with case/hold/audit/realtime in the production transaction; the assigned QC owner must retain
quality-view access. Policy edits compare the last-read version, and both edits and output posting
serialize on the tenant/branch/output QC key so a concurrent enable cannot leave a newly posted
lot unheld. Disabling the policy does not
release an existing hold. `bms_factory_boms` are versioned direct-stock conversion definitions;
`10.127` pins output/component units in the definition and deactivates older unitless BOMs; a
changed catalog unit blocks new batches until an operator reviews and saves a new version.
the production row references exactly one legacy recipe or factory BOM, and the frozen snapshot
remains authoritative. Factory demand is planning evidence, never a reservation or fixed quote;
conversion reuses `createOrderInTx()` inside the same tenant transaction and succeeds only after
linked posted output and live customer/usable stock checks. Machine time and rejected/labor/energy
figures are explicit evidence, not inventory or actual conversion-cost postings. Optional output
expiry is allowed only when the product policy does not track expiry. Disabled catalog products
cannot enter a new BOM, demand or production post; existing output lots remain disposable. See
[factory workflow](business/operation-production.md#factory-extension-for-plastic-twine-and-straws-1012210127).

- `/admin/operations` is an admin-session surface, not a POS/PIN or offline workflow. Both
  reads and mutations require checklist permission plus server-resolved tenant/branch scope.
- Template content and run snapshots are immutable; editing creates a new version. Publication
  retires the previous active version and pauses its schedules. Never silently upgrade existing work.
- Record FAIL and create/reopen its corrective action atomically. A later PASS does not clear
  previous failure. Approval requires VERIFIED actions; separate-reviewer checks include all
  historical result authors, not only the last edit. Approved/VOID work is immutable.
- `beginTenantTx` contains state, result, event, audit and stable command-idempotency result.
  Lock template family before template rows; lock parent run before corrective-action rows.
- Images are decoded/re-encoded and private. Only the dedicated evidence route may read them,
  after view/branch checks; generic file surfaces must not bypass that boundary.
  `files` metadata uses the storage-side connection, never `bms_app` (9.28 revoked SELECT).
  Recheck the run before attaching; orphan cleanup must preserve an attachment after lost COMMIT.
- Scheduled work claims `SKIP LOCKED` and has a unique schedule/instant occurrence. Keep the
  15-minute dispatcher separate from business logic; polling is not proof a scheduled run executed.
- Shop-configured limits are not legal/clinical safety standards. Approval is work review,
  never automated food-safety certification. No new AI tool, stock or money side effect.

- Release C personal queues derive the actor from session. Notices are a tenant/recipient-scoped,
  transactional inbox; D exposes it through an admin operations bell, never external delivery. Deduplication is by
  recipient/task/due occurrence; read receipt never changes business state. Revalidate recipients'
  permission/branch before dispatch, and current viewer branch when reading old notices.
- Escalation uses an explicitly configured eligible branch supervisor. Automatic escalation is
  opt-in; one active escalation per run, including ACKNOWLEDGED. Acknowledge never approves or
  resolves anything; APPROVED/VOID closes escalation atomically. Policy changes do not reroute old
  matters; explicit manager reroute requires reason, version, confirmation and audit.
- Reports use inclusive Bangkok due-date cohorts, max 93 days. Historical FAILs count distinct runs,
  not revisions, and exclude voided work. On-time means approved by due time, denominator all
  non-void cohort runs (including future-due). No certification score or fabricated empty-data rate.

Full scope/limits: [operation-checklists](business/operation-checklists.md).

- Team rosters are not POS shifts/payroll/verified attendance. Published content is immutable;
  same-person overlap is checked under a tenant-wide publish lock, including other branches.
- DUTY assignment resolves at original occurrence time and freezes evidence. Missing/ambiguous
  eligible people remain unassigned; changing rosters must never rewrite created work.
- Submitted handover source snapshots stay immutable. Receiving never approves/closes/transfers
  work. Explicit transfer needs both handover and canonical management permissions, current source
  version/owner, reason and confirmation; use canonical assignment in the same tx, preserve due_at.
- Daily confirmation is an append-only snapshot with fingerprint/prior-version guard, never a POS
  close or financial record. On-duty supervisor is opt-in with validated static fallback; old
  escalations require explicit reroute. Notices remain tenant/recipient/branch scoped.

## Restaurant online ordering (chat, delivery, sold-out)

`lib/bms/{menuAvailability,restaurantOrdering}.ts`, `app/api/pos/restaurant/{menu,incoming}`,
`app/api/bms/menu-availability/reset`, and migrations `9.55`–`9.57` let a `restaurant`-archetype
shop take food orders through chat/online and hand them to the kitchen and a delivery rider. Recheck
findings from 2026-09-04 are folded in below as durable rules, not "recent bug" notes — see
[business/restaurant-chat-delivery.md](business/restaurant-chat-delivery.md) for the full brief and
[CLAUDE.local.md](../CLAUDE.local.md) for the incident-by-incident record.

- **Every restaurant-only branch gates on `business_archetype === 'restaurant'` specifically, read
  in its own statement.** `restaurantOrderingStateInTx()` runs for every non-POS order of _every_
  tenant, so it reads `business_archetype` first and only names the `9.56` columns
  (`restaurant_order_hours`, `restaurant_orders_paused`) once the archetype is confirmed — naming
  them in the same `SELECT` would make a database without `9.56` fail every online order of every
  shop, not just restaurants (the same class of mistake `9.29`'s first recheck finding made). A
  `food_beverage` cafe deliberately keeps ordinary online-order behavior (single-branch fallback, no
  forced fulfillment-type prompt) — do not widen this gate to "any archetype that sells food".
- **`bms_locations` has no `is_default` column.** That column belongs to
  `bms_customer_addresses`; the tie-break for "which branch is the default one" is always
  `(code = 'MAIN') DESC, is_head_office DESC, created_at`, matching
  `resolveDefaultLocationIdInTx()`. Ordering `bms_locations` by `is_default` compiles, passes `tsc`,
  and fails every query at runtime with `42703` — this broke restaurant online ordering completely
  (order creation and the `list_restaurant_order_locations` AI tool both used it) until caught by a
  test that scans every SQL literal touching `bms_locations` for the string `is_default`.
- **"Sold out today" (`9.55`) is a branch fact on `bms_product_menu_unavailability`, not a change
  to `bms_products.active`.** `products.ts` and `restaurantPos.ts` call the shared
  `isMenuSellable()`; `stock.ts`'s AI-facing `checkStock()` re-implements the same
  `temporarily_unavailable`/stock-policy logic inline against the same table and the same
  `resets_at > now()` condition rather than calling that function — if you change the meaning of
  either condition, change it in both places, because nothing enforces they stay identical. The
  flag clears on the earliest of two signals, and **both must key off `resets_at`, not off the
  event itself**: the guarded cron (`POST /api/bms/menu-availability/reset`, every 15 minutes,
  honouring each shop's own `menu_availability_reset_time`/timezone rather than assuming Bangkok
  04:00) and opening a POS shift at that branch, as a fallback sweep for a shop whose scheduler
  isn't configured yet. **Shift-open must delete only rows whose `resets_at <= now()`, never every
  row at the branch** — a shift belongs to a device and a cashier, not to a service day, so a second
  register opening (two-till restaurant, or a shift change mid-service) would otherwise put food the
  kitchen has actually run out of back on the menu, silently undoing a call staff made minutes
  earlier with nothing on screen to explain it. A cron that sweeps every tenant in one loop must
  never let one tenant's failure `throw` out of that loop — catch it, record it, and keep going, or
  every tenant queued after the first bad row stops being swept, forever, the same shape as the
  `orders/release-expired` cron bug.
- **The sold-out flag is an _intake_ rule, and a dine-in check's intake is not order creation
  (`9.62`).** Online, chat and the retail register intake a cart once, at `createOrderInTx()`, so
  that is where they are gated. A dine-in check re-submits its _whole_ content to `createOrderInTx()`
  every time the amount must be rebuilt (next kitchen round, kitchen-cancelled line), so gating there
  locks the table the moment a dish is marked sold out after being cooked: the round cannot be sent,
  `reserved_version` never catches up to `version`, the check cannot be paid, and a line already sent
  to the kitchen cannot be removed — leaving only "void a bill the guests ate". The dine-in gate
  therefore lives in `resolveRestaurantCheckItemRequest()`, the one place a line _enters_ a check
  (waiter-typed or QR-accepted), and `createOrderInTx()` skips the gate whenever `restaurantCheckId`
  is set. Any surface that returns `SOLD_OUT_TODAY` to a register must also have a case in
  `describePosFailure()`; a raw status code tells a cashier nothing about which dish or how to fix it.
- **An online restaurant order requires an explicit branch and an explicit fulfillment type
  (`9.56`); neither is ever inferred.** `createOrderInTx()` asks the customer to choose a branch
  whenever the shop has more than one active location, and refuses to proceed without a
  `DELIVERY`/`PICKUP` choice once a branch is set — `list_restaurant_order_locations` is the only
  source of a valid `locationId` for the AI, and a location id the model invents surfaces as a
  `ToolArgError` naming that tool (never a bare exception that opens an `ai.tool_failed` incident
  for what is only a bad argument). **Payment alone never creates kitchen work.** `packOrder()`
  (`PAID -> PACKING`) is the human-accept boundary, and it enqueues kitchen tickets only when the
  order carries a `fulfillment_type` — an ordinary retail bill that happens to contain a product
  with a kitchen station must never get a kitchen ticket just because it was packed.
- **Retail Click & Collect uses `retail_fulfillment_type`, never restaurant
  `fulfillment_type` (`10.134`, `10.160`).** The public cart quote binds the selected active
  branch, current catalog price and stock. Confirmation rechecks and reserves the branch in the
  order transaction. Only a paid `PACKING` retail pickup may be marked ready by a staff actor
  with `order.ship` and branch access. Readiness locks each reserved inventory row through its
  commit so a concurrent adjustment cannot make the ready message stale at commit. Ready does
  not mean handed over; a second explicit
  order-reference check records actor/time/proof and consumes reserved stock atomically. A
  signed checkout link may display only recorded readiness. Legacy audited handovers have
  `LEGACY_UNRECORDED`, never fabricated recipient proof. Uncollected paid orders need human
  policy; the existing 30-minute cron only releases old `PENDING` reservations.
- **Restaurant customer assistance (`10.43`) is evidence-first and propose-only where a table is
  involved.** Product tools expose shop-maintained positive allergen declarations and dietary menu
  labels with an explicit reviewed flag; a missing/empty declaration is unknown, and a reviewed list
  still never proves freedom from cross-contact. `get_restaurant_availability` may expose current
  branch aggregates (free tables/seats, waiting counts, open kitchen tickets and configured SLA).
  Since `10.51`, a branch may explicitly opt in to publish area/floor labels and capacity-grouped
  total/available table counts; the projection never returns table ids/codes/names, checks,
  occupants, guest/ticket identities or a fabricated wait/preparation time. Existing branches stay
  opted out. A chat booking writes a
  customer-owned `REQUESTED` waitlist row; only a PIN-authenticated `pos.sell` action may accept it
  into `WAITING`, and only seating opens the authoritative check. The customer reply must never call
  `REQUESTED`, `WAITING` or `CALLED` a confirmed/reserved table. These columns are read on the common
  product path, so apply `10.43` before deploying the matching application code.
- **Line cancellation (`9.57`) reuses the POS return engine; it is not a second money path.**
  `cancelRestaurantOrderLines()` calls `processPosReturn()` with a `restaurantCancellation` payload
  (`deviceId: null`, expected branch, per-line cause) instead of forking a parallel refund/stock
  flow, so pricing snapshot re-evaluation, coupon-threshold re-check, loyalty/credit reversal, and
  kitchen-ticket cancellation all happen inside the one transaction that already does this for a
  counter return. The cause (`MERCHANT_OUT_OF_STOCK` / `CUSTOMER_CHANGED`) is written once per
  return-item row and made **immutable by a trigger** — it is the permanent record of who was at
  fault, not an editable note. Repricing the retained lines can leave the shop owing less than it
  already collected; that shortfall becomes a `MERCHANT_ABSORBED` discount up to
  `bms_store_profile.restaurant_merchant_absorb_limit`, beyond which a distinct `restaurant.floor.manage`
  holder must approve — a **separate approval axis from the ordinary refund-amount approval rule**,
  not a special case of it. A non-cash refund lands in the same `PENDING` refund-allocation queue a
  counter return uses, and completes only from a register at the order's own branch with a transfer
  reference. `POST /api/pos/restaurant/incoming` (`cancel_lines`) accepts or rejects the whole
  request as one batch — silently dropping the lines it cannot parse and cancelling only the rest
  would refund a different amount than the register asked for, with nothing anywhere saying a line
  was skipped. The quantity handed to the cancel action is the **remaining** pack-count still live
  on that order line, in the same unit `processPosReturn()` reads (`pack_qty`, not base units) — a
  cancelled or already-shrunk line must both disappear from the counter's list and be measured
  correctly if it is still partly there.

## Delivery platform integration (`10.12`, hardened by `10.14`)

`lib/bms/deliveryPlatforms/`, the guarded `/api/bms/delivery/*` routes and migration `10.12` form the
provider boundary for GrabFood, LINE MAN and foodpanda. Full capability, setup, finance, privacy,
runbook and rollout detail is in [integrations/delivery-platforms.md](integrations/delivery-platforms.md).

- **Provider contracts are data, not guesses.** A capability is callable only when its official
  contract is `VERIFIED`. Platform partner contracts and credentials live in the global,
  platform-admin-only `/admin/delivery-provider-settings` control plane; tenant authorization and
  store/menu mappings stay in `/admin/delivery-platforms`. The tenant surface never reads platform
  secrets. GrabFood and LINE MAN stay contract-blocked until partner webhook and
  onboarding documents are reviewed; a documented SDK method alone does not authorize an invented
  webhook or payload. foodpanda uses only its published contract, and its Partner Portal webhook
  header must be configured explicitly.
- **Integration id derives tenant; verified store mapping derives branch.** A provider payload never
  supplies either authority. Only `VERIFIED` item/variant/modifier mappings may create an order, and
  any missing/stale mapping rejects the whole basket to `ACTION_REQUIRED`—never a partial order.
- **Inbox and outbox are durable and idempotent.** Verified webhooks write only a payload hash and
  allowlisted operational pointers. Logical event identity (order + status + provider revision) is
  separate from the canonical payload hash: an identical replay is a duplicate, but changed content
  under the same identity becomes action-required. A leased worker creates the order/payment/reservation in one
  tenant transaction. External provider calls run after commit from the command outbox. Desired
  pause state, provider state and sync state remain distinct; an unsupported capability is manual
  action, never a fake success.
- **Platform money is server-only.** `PLATFORM_SETTLEMENT` never enters customer checkout, POS tender
  selection or AI tools. Refund allocation remains pending until provider confirmation or finance
  reconciliation, while settlement adjustments append and never rewrite the original sale/payment.
- **Provider analytics never turns an accounting gap into a number.** BMS sales/refunds are grouped
  by their own transaction dates and remain separate from provider statement payout. Shadow intake
  is not revenue; a missing actual payout is unknown, not zero; mixed currencies are not summed; and
  statement-wide fee, commission or payout is never allocated to a branch without provider evidence.
- **A scheduled order never reaches the kitchen early.** Integration config must give an explicit
  1–240 minute preparation lead. Missing policy is action-required rather than guessed. A leased job
  creates tickets when due; accepting the order before then records acceptance without cooking.
- **Handoff is the stock boundary and evidence.** The device branch, PIN, exact permission,
  idempotency key, complete checklist and bag count are server-checked. Handoff, `PACKING -> SHIPPED`,
  stock movement, safe timeline and audit commit together. Provider delivery confirmation is a
  separate fact; a provider `DELIVERED` event completes only an order with local handoff evidence.
- **Fetch-latest cannot erase history or outrun a kill switch.** The initial webhook and fetched
  snapshot are separate timeline facts. After fetch, the worker re-locks the integration and rechecks
  active/rollout/health, credential expiry and `config_version` before any local write. Provider
  order/store identity must still match the verified pointer.
- **Currency, mapping price and transport are typed authorities.** Provider/config currency must
  match `bms_store_profile.currency` (legacy fallback `THB`), and each verified item mapping must have
  the same provider price snapshot; either mismatch rejects the whole basket. Foodpanda logistics
  sends `READY_FOR_PICKUP` at local ready, while vendor delivery sends only `DISPATCHED` from the
  committed handoff outbox. Unknown transport never guesses.
- **OAuth state is fleet-wide but not plaintext.** Foodpanda client credentials mint short-lived
  tokens cached encrypted in shared Redis with expiry margin and a refresh lock. A 401 invalidates
  and retries once. Provider HTTP attempts are counted separately from inbox/outbox lease attempts;
  neither secrets nor bearer tokens enter logs or health rows.
- **No customer PII leaks into kitchen or CRM.** Provider identity is not auto-merged. Raw webhook
  payloads and credentials are never logged or stored. Dispute evidence is private and tenant-bound.
- **A missed acceptance deadline is a hard local stop, not a guessed provider action.** The leased
  timeout worker changes the delivery workflow to action-required and records timeline/audit. Until
  an adapter has verified reject and refund semantics it must not silently cancel the paid BMS order
  or release its reservation; staff reconcile on the provider tablet and use the existing return
  engine with an immutable cancellation cause.
- Polling/reconciliation and provider-tablet fallback remain through sandbox, shadow and pilot.

## Membership and loyalty points

`lib/bms/{membership,loyaltyMath}.ts`, `graphql/bmsMembership.ts`, and migration `7.96` own member
numbers, tiers, discounts, and points. Operator detail and the go-live checklist live in
[business/pos.md](business/pos.md#membership-tier-discounts-and-loyalty-points).

- **The ledger is truth; `points_balance` is a cache.** Every earn, redeem, adjustment, expiry, and
  return reversal appends to `bms_loyalty_ledger` and updates the cached balance in the same tenant
  transaction. Negative balances are valid after returning goods whose earned points were spent.
- Receipt history reads earned points from that order's ledger, with the current member balance
  and next unconsumed grant expiry labelled as current, not an immutable sale-time balance.
  A guest bill has no member block; disabled loyalty with no earned points has no points block.
  Desktop receipts include saved `bms_order_extra_lines` (including board-game time), discounts
  and promotion descriptions from `SALE` pricing snapshots. Included gifts are described, never
  inserted again as extra quantities or money. A participant's membership is not authority to
  award a whole billing group's points to that participant; receipt membership follows the order.
- **Discount composition has one implementation.** `composeDiscounts()` applies tier discount,
  coupon, points redemption, then manual discount under the configured per-bill cap. When the cap
  binds it trims manual first, then points, coupon and tier; POS previews
  and settlement must use the same math; a manual discount still needs a distinct second person with
  `pos.discount.approve` at the route boundary.
- **Returns reverse proportionally and idempotently.** A partial return claws back only its share of
  earned and redeemed points, keyed to the POS return so replay cannot create a second ledger entry.
- **Customer AI may read only its own balance.** `get_loyalty_points` resolves identity from the
  server-established `(tenant_id, channel, customer_ref)` and never redeems or adjusts points.
Staff writes require `member.manage`, `loyalty.settings`, or `loyalty.adjust` as appropriate; a
  manual adjustment requires a reason, audit and a stable request key. The browser persists only
  a hashed actor/customer/request scope and key before transport, reuses it after reload, and
  refuses a changed payload or unavailable journal until the uncertain attempt is reviewed.
- **Maintenance is scheduled work, not a read side effect.**
  `POST /api/bms/loyalty/maintenance` expires grants FIFO and re-reviews tiers. The GitHub workflow
  calls it only when `BMS_APP_BASE_URL` and `BMS_CRON_SECRET` are configured; verify actual runs in
  `bms_job_runs`/`/admin/operations-schedule`, not from a green workflow alone.

## Branch inventory operations

Basic branch parking (`10.52`) belongs to `bms_locations.parking_info`, shared by all shop types.
Only explicit publication exposes details to `get_store_info` and its prefetched customer context.
Unknown/unpublished is never no parking, and total capacity is never current vacancy. Branch names
must be disambiguated; truncated lists cannot establish absence. Existing clients omitting parking
must preserve it. The location manager uses a scoped query, and writes validate id/code identity,
actor branch access and tenant RLS before saving.
Customer reply guards use the latest completed store read, never stale prefetched parking after
a failed/hidden reread. Only the customer's unambiguous branch may supply a quoted parking-price
exemption; a model-selected filter is not customer authority. Rejected numeric parking replies
fall back to published details with full conditions or an explicit unknown/branch question.

`lib/bms/{stockTransfers,stockCounts,dailyDocNo}.ts`, the REST admin routes under
`/api/bms/inventory/*`, and migration `7.98` own inter-branch transfers and shelf counts. Full state,
audit, and rollout detail: [business/inventory.md](business/inventory.md#multiple-branches-transfers-and-counts-798).
Migration `10.176` (first merged as `10.170`) closes the missing-GUC RLS fallback on transfer, count, transfer-lot and restock
tables. Their reads run under tenant context. Low-stock, movement and reservation reads use the
authenticated operator's branch allowlist, including the staff assistant. Count creation needs a
stable key; `inventory.count.apply` can read draft counts without gaining count/edit/cancel rights.

Migration `10.177`: opening stock (`lib/bms/openingStock.ts`) is the only way to declare a first balance. It
posts once per branch and variant, before any movement, and never writes serial, bundle, recipe or non-stock
products. `bms_business_module_settings` is a menu choice, never an authorization check; no row means nothing is
filtered. `selling_price_unset` is not price 0, and no sell path may treat it as sellable.

Migration `10.179`: `bms_tenant_module_entitlements` is the authorization check, separate from that menu choice and
always on top of RBAC. No row means legacy behaviour; never backfill one. A new permission must be listed in
`BUSINESS_MODULE_PERMISSION_REQUIREMENTS` or in the Stock Core exemptions (`businessModuleCatalog.ts`). A read that
shares `report.view` with Stock Core needs its own `requireBusinessModules` call, and a staff AI tool needs `modules`.
An internal workflow that creates an order for another module passes `businessModule` to `createOrderInTx`.

Migration `10.178`: a buffet head SKU must be `NON_STOCK`. The only actual cost of a round is stock that left for it:
ISSUE − RETURN + stock WASTE + surcharge lines that deducted stock at sale. A movement links to one round once; a production
run is provenance, never a second cost. Leftover and waste entries never move stock or add cost. Missing evidence is unknown,
never zero and never the plan. Cost per package is an allocation and must be labelled so.

Since `9.35`, an inventory row also carries non-sellable `quarantine_stock`. Product administration
must name the branch on every adjustment and reorder-point write. A transfer receive partitions sent
units into sellable, damaged/quarantined and missing; a discrepancy needs a controlled reason plus
an operator note, and the audit preserves those per-line facts. Never add damaged units to
`current_stock`, and never hide in-transit units inside a branch's available quantity.

- **A transfer is send then receive.** Sending removes only unreserved stock from the source and
  records `TRANSFER_OUT`; receiving adds the actual quantity at the destination as `TRANSFER_IN`.
  Goods in transit belong to no branch. A short receive records a separate source `STOCK_OUT` ledger
  line and exposes `unitsMissing` in the receive audit instead of hiding the loss.
- **Staff transfer scope is checked before idempotency replay.** Reads require either endpoint;
  create requires both, send/cancel source, receive destination. Admin REST and staff GraphQL share
  `commandStaffStockTransfer()` and require a stable key bound to the actor. Native POS retains its
  device-location + cashier guards. An unknown result retries the same payload/key, never a fresh key.
- **A count applies a delta, never an absolute.** Each line keeps its first-entry snapshot; apply adds
  `counted_qty - snapshot_qty` to current stock so sales during the count survive. The whole apply is
  refused if any result would fall below reserved stock. Admin REST and staff GraphQL forward a
  stable retry key to the shared service; a saved item/apply/cancel result is returned only after
  current branch access is checked. The Admin tab keeps a digest and key for an uncertain request.
- **Aggregate stock work must not erase identity.** Counts still carry only integer `SKU + size`
  quantities and therefore refuse lot/expiry-tracked stock. Since `10.107`, transfers allocate usable
  source lots FEFO, snapshot their provenance, and recreate the received good quantity as the same lot
  at the destination; unreconciled lot totals fail closed. Serial-tracked, bundle, recipe and non-stock
  products remain read-visible but fail closed in both workflows.
- **Counting and accepting variance are separate jobs.** `inventory.count` may create/edit/cancel a
  draft; `inventory.count.apply` signs the stock change. Transfers use `inventory.transfer`. The REST
  routes derive tenant and actor from the signed admin session and drill-down cookie, never the body.
- **Fish-dock intake (`10.119`) keeps history separate from stock.** The historical Excel path
  requires review of ambiguous dates, likely duplicate rows and totals before confirmation, and
  writes no stock, lot, movement or valuation. Live and opening intake convert kg to integer grams,
  require weighted/GRAM products with lots and the applicable permission, and commit stock, lot,
  reviewed line value and audit in one tenant transaction. A blank lot ID generates a distinct lot
  per receipt line; receipt details are read-only evidence and use the same tenant/branch scope as
  the list (`purchase.view` for live/history, `inventory.count` for opening). Opening accepts only an empty SKU/size
  balance. Fish receipt is not a payment or payable posting. The selling catalog price remains
  a separate two-decimal per-gram amount. Arbitrary per-kg fish rates such as 43.17 THB/kg are
  not yet exact across order/POS/customer channels; do not describe fish receipt as a complete
  weighed-fish sales pricing workflow.
- **Late fish cost (`10.138`) is append-only and value-only.** A confirmed LIVE line may receive a
  reviewed extra cost only while no physical stock movement for its branch/SKU/size follows
  the original receipt batch. The adjustment, current moving-average value, and audit commit in
  one tenant transaction. Quantity, lot, movement, original receipt values, payment, payable and
  accounting expense never change. A later sale, return, transfer, new receipt, production or
  adjustment fails closed: historical COGS cannot be reconstructed from the current balance alone.
- **Fish-owner evidence (`10.120`) does not replace stock or money authority.** Zone counts lock a
  fish lot, must sum to its actual grams, and become stale on any later lot update. Delivery plans
  bind one customer/branch and weighted fish SKU/size to multiple ordinary orders; only an order's
  shipped/completed status counts as delivered grams. A plan or link does not ship stock, confirm a
  payment or create AR. The owner read separates pending order payment from credit-sale AR, and
  labels proportional physical inventory COGS allocation by lot as gross profit rather than actual purchase-lot
  margin or net profit. All writes are tenant-scoped, branch-authorized and audited in one transaction.
  The optional profit-after-allocation estimate requires complete all-branch monthly net-profit
  evidence and the financial read permissions. It distributes reviewed shared costs and valued
  stock losses using recorded merchandise revenue before order-wide discounts/VAT; missing
  evidence returns unavailable rather than a made-up zero.
- **Every decision audit commits with its write.** Create/send/receive/cancel and count
  create/apply/cancel insert one `bms_audit_log` row inside the service transaction. Individual count
  lines are intentionally not audited. A future AI tool must wrap the service in
  `lib/bms/tools/catalog.ts`, remain propose-only for stock movement, and never call the REST route.
- **Daily numbers use one database clock.** `TRF-`/`CNT-YYMMDD-NNN` creation goes through
  `insertWithDailyDocNo()` inside an open transaction; do not combine an app-clock date with a
  database-clock counter. Apply `7.98` atomically (`psql -1`) because the migration is not self-wrapped.

## REST route authentication and tenancy

`apps/web/middleware.ts` matches `/api/:path*`, but its body only guards paths starting with
`/admin`; every other request falls into a branch that returns `NextResponse.next()`. **A REST route
under `/api/**` is therefore reachable by anyone unless it checks for itself.\*\* Nothing in the build,
the type checker, or a code review makes that visible — a handler simply works, and works for
strangers too.

Twenty-three routes written when BMS served one shop had no check at all and read the tenant from the
`DEFAULT_TENANT_ID` constant, plus two webhook mocks that cannot have one. What that allowed, before
2026-08-24:

| Route                                                   | What an anonymous caller could do                                                                                                                                                                                                  |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/bms/reserve`                                 | Reserve stock. `reserveStock()` filtered on `product_sku` + `size` only, so the `UPDATE` hit that product in **every tenant and branch** that stocked it — verified in the dev database, where `NIKE-AIR/XL` exists in two tenants |
| `POST /api/bms/order/[id]/pay` · `/complete`            | Mark a bill paid or complete                                                                                                                                                                                                       |
| `POST /api/bms/purchase/[id]/receive`                   | Book goods into the warehouse — stock out of nowhere                                                                                                                                                                               |
| `POST /api/bms/payment/[id]/verify`                     | Pass a payment slip                                                                                                                                                                                                                |
| `POST /api/bms/shipment/[id]/status`                    | Move a shipment's state                                                                                                                                                                                                            |
| `POST /api/bms/inbox/[id]/reply`                        | Send a message to a customer as the shop                                                                                                                                                                                           |
| `GET /api/bms/reports/{sales,inventory,top-products}`   | Read the shop's sales and stock                                                                                                                                                                                                    |
| `POST /api/bms/{line,tiktok}/webhook` (no `[tenantId]`) | Run the AI pipeline and write fake customer chat into the default shop's inbox — the model spend lands on the operator                                                                                                             |

The rules that follow from it:

- **Use `authorizeAdminRoute(permission)`** (`lib/bms/adminRouteAuth.ts`). It verifies the signed
  admin session, applies the drill-down cookie _only_ when that cookie was signed for this admin,
  checks RBAC, and returns `{ tenantId, adminId, admin, ctx }`. `ctx` is the same shape resolvers pass
  to `requirePermission()`/`audit()`, so a service like `generateReport()` that takes a ctx needs no
  hand-built object. The helper exists because this sequence was copy-pasted into eight routes, and
  each copy was a chance to drop the acting-tenant check that keeps one shop's admin out of another's
  data.
- Inbox Sales scope applies to GraphQL single-conversation reads, timeline and actions, plus REST
  list/reply: the caller must be the assigned owner or helper. Each conversation, nested message,
  note, helper, event and timeline source read applies that owner/helper check in the same SQL
  statement, so a reassignment between GraphQL field reads does not expose later data. A newly
  created conversation's auto-assignment locks the still-unassigned row, selects staff under the
  tenant GUC, and commits assignment with audit; it never overwrites a human assignment.
  Non-AI inbound conversation/message writes share a tenant transaction, while diagnostic
  conversation/message/audit share one transaction; failure cannot leave an unread count without
  a message or diagnostic evidence without its audit. A later assignment failure does not undo
  or misreport a committed message. Pipeline conversation creation, the AI handoff counter and
  mention-read updates also use tenant transactions; mention list joins bind their related rows
  to the same tenant. Self-availability requires `inbox.view` and uses migration `10.118`'s
  tenant/editor-checked function inside a tenant transaction, without a direct `users` UPDATE grant.
  Assignment/helper targets must be eligible staff in the same tenant. A user selected automatically
  for new or reassigned conversations must be available, not POS-only
  or a platform identity, and must currently have both `inbox.view` and `inbox.reply` (Administrator
  uses the established super-role rule). Deleting the sole eligible assignee fails and leaves the
  account and conversations untouched. Team-account create/update/delete audit commits inside the
  same user transaction; bulk deletion rejects a missing or foreign-tenant id rather than silently
  deleting a subset. Managers may manage lower-ranked Cashiers, but not protected Pharmacist accounts.
  Account deletion checks live checklist runs/actions, recurring schedules, rosters, handovers,
  supervisor policies, escalations, and quality cases before Inbox reassignment. Historical foreign
  keys may still prevent deletion; return a user-facing reason and keep the transaction unchanged.
  Public social user lookup excludes tenant staff and platform identities and omits private contact
  fields; an authenticated user may still read their own profile. Global social search applies the
  same staff exclusion. Role lists require `user.view`; role user counts use the acting tenant unless
  the caller is a platform admin outside drill-down.
  The assignment service locks the conversation, rechecks a
  Sales owner/helper within the transaction, and commits the owner change, duplicate-helper
  removal and audit together. Helper add/remove uses the same lock and scope, with its audit in
  the same transaction. Status/tag writes and unread clearing also recheck the scope after locking;
  status/tag audit commits with those writes. A note, its validated mentions and audit commit
  together; notifications are best-effort after commit. AI staff tools pass the same server-derived Sales
  scope. Store
  configuration writes (channel credentials, AI key,
  store profile/identity and branding uploads) require the shop Administrator or a DB-verified
  platform admin; an admin session by itself is insufficient.
- **The tenant never comes from the request body.** Accepting it rebuilds the original hole behind a
  login. A _branch_ may come from the body — one shop legitimately has several — because an id
  belonging to another shop matches no row and returns `NOT_FOUND`.
- **Mirror the permission of the GraphQL resolver that performs the same action** (`order.pay`,
  `order.ship`, `purchase.receive`, `payment.confirm`, `shipping.update`, `report.view`,
  `inbox.reply`). Two different rules for one action is a bug waiting for whichever path is looser.
- **"Logged in" is not a permission.** The two upload routes used a guard that only proved a session
  existed; they now require the permission the step that consumes the file needs (`product.edit`,
  `inbox.reply`).
- **A webhook cannot check a session** — it verifies a signature fail-closed against the tenant's
  `channel_secret`. The single-tenant mocks that predate per-tenant webhooks return 404 when
  `NODE_ENV=production`.
- **Public by design still means bounded.** `/api/bms/demo-chat` and the web-widget webhook are open
  on purpose, and both carry a `rateLimit()` ceiling. An open endpoint that calls a model is an open
  invoice. The web-widget body is capped at 64 KiB while streaming. Signed LINE, Meta,
  TikTok, Shopee and Lazada webhook bodies are capped at 1 MiB, delivery-platform webhooks
  at 256 KiB, and Retail Local license evidence at 64 KiB. Limits apply even when
  `Content-Length` is absent or incorrect; malformed UTF-8/JSON is rejected before any
  claim, Inbox write or AI call. Signed LINE/Meta event batches are limited to 200 entries
  before processing. LINE inbound media is capped at 10 MiB while downloading.
- `onboarding/sample-data` now uses `authorizeAdminRoute("product.edit")` (it previously gated on
  the role read from the database). What it may delete is decided by the `10.26` run ledger
  (`bms_sample_runs`/`bms_sample_records`), never by a `FAKE-`/`SAMPLE-` name prefix.
  New Starter Catalog batches share the Cloud product quota, checked under the tenant lock
  before any sample insert (tenant -> profile lock order). An existing ACTIVE run is still readable
  when over quota. Retail Local bypasses Cloud product/staff caps, including import previews.
  Dev fake seeders also enforce entire product/staff batches under the tenant lock, including recipe
  ingredients and the owner. New test/scenario shops use a validated, audited catalogue plan;
  presets fit remaining quotas and existing scenario plans never change as a reseed side effect.

`scripts/inventory-tenant-scope-contract.test.mts` walks every `route.ts` under `app/api/bms` and
fails when one carries no guard from an explicit allowlist, and requires a `rateLimit()` call on the
two files marked public by design. The allowlist deliberately excludes `requireAdminOrInternal` —
it proves a session and checks no permission.

Added by the 2026-11-24 recheck (each pinned by the named contract):

- **Compare secrets in constant time.** Webhook HMACs and the Meta `GET` verify token go through
  `verifyHexHmacSignature` / `constantTimeTextEqual` / `verifyLineSignature` / `verifyMetaSignature`
  in `lib/bms/crypto.ts`, never `===`/`!==` (`webhook-signature-compare-contract`). The tenant-scope
  contract only proves a secret is referenced, not how it is compared.
- **A PIN never travels in a URL.** POS `POST` routes take `pin` in the JSON body; a `GET` route that
  needs a person reads `x-pos-cashier-pin` and ignores `?pin=` (`pos-pin-header-contract`).
- **Anonymous routes return the service's message, never a raw caught error.** Use
  `publicErrorMessage(error, fallback)`; it hides PostgreSQL, Node system and runtime errors
  (`public-error-message-contract`).
- **A stored file id from free text is bound to the tenant.** `loadSlipImage` reads `files` by id and
  `tenant_id`; any service that turns a user-supplied `/api/files/<id>` into bytes must do the same.
- **Public intake is bounded per sender and per IP** before it writes or sends mail
  (`createSupportTicket` → `enforceAuthRateLimit`). Client log batches cannot use the reserved
  `log-admin` category (`client-log-category-contract`).

## POS and backend recheck rules (2026-12-07)

Source of each rule: [pos-backend-recheck-2026-12-07.md](architecture/pos-backend-recheck-2026-12-07.md).

- **A retry key replays only the identical request.** Deposits compare order, amount and method
  (`depositKeyState`); store credit (`10.163`) persists hashed key and complete request identity
  even for a staff-chosen code, and records `storecredit.issue` audit with the issue ledger;
  `adjustStock`/`bmsAdjustStock` use
  `bms_inventory_operation_idempotency`. The same key with a different request is refused, never
  replayed. A multi-row UI (bulk stock adjust) keeps one key per row until the dialog reopens.
- **Tenant writes run under the tenant role.** Use `runInTenantTransaction` / `beginTenantTx`, never
  `lib/db.runInTransaction` (pool login role, no `bms.tenant_id`, RLS admits any tenant). Statements
  after a claim transaction still filter `tenant_id` (e-Tax queue).
- **Price/value changes audit inside their transaction.** Pack price upsert/delete, AI point
  adjustments, loyalty expiry (cron = `SYSTEM`) and VAT settings take `AuditActorInput` and call
  `insertAuditInTx` before `COMMIT`; their resolvers pass `auditActorFromCtx(ctx)` and do not add a
  second post-commit `audit()` row.
- **Branch-restricted users read only their branches.** Stock counts and wastage take
  `allowedLocationIds`; the admin shift overview/export and admin open/close shift check the
  device/shift branch; `report.view` resolvers, single-location saved reports and staff report
  tools use `resolveReportLocationScope` (single branch = default, several = must pick, never the
  whole shop). Lifetime totals refuse restricted users. `bmsDashboard` and `get_dashboard` derive
  the allowed branch set from the actor and filter every business read, including coupons and
  customer-with-order counts; staff AI needs `coupon.view` for coupon details. The admin Dashboard
  hides shop-wide channel/operational/Action Center/AI health cards for restricted users, and those
  GraphQL queries reject them because the underlying events lack reliable branch attribution.
  The separate source-action work queue reads only payment-slip and packing-order rows with a
  persisted branch, filters by the actor's allowed locations, and rechecks branch access in the
  source transition transaction; it never exposes the shop-wide aggregate queue.
- **Staff permissions never run with another storefront identity.** `loadPermissions` refuses
  `x-scope: web` when the storefront user id differs from the staff id (`MIXED_IDENTITY`).
- **POS device-only reads mask phone numbers.** Member search/preview/enrol summaries, recent/last
  sale and deposit mappers return `maskPhoneForDevice()` (last four digits). Admin and PIN-gated
  reads keep their own mappers. The restaurant waitlist keeps the guest phone (branch scoped; staff
  call the guest).
- **Webhooks spend the shop's budget only after the signature.** Stage 1 is a shop+caller bucket
  (`limitUnverifiedWebhook`); the shop bucket follows verification. Web chat answers 404 for a
  malformed, unknown or inactive shop before the pipeline.
- **GraphQL timestamps are ISO strings** (`isoTimestampValue`) for `User`, `Notification` and
  `Comment`.
- **Desktop:** packaged builds set Electron fuses (no run-as-node, `NODE_OPTIONS` or inspect; asar
  only with integrity). `bms-pos:get-device-token` answers only a window's top-level paired POS page.
  Links leaving the POS open only over `https` or loopback `http`.
- **Mobile:** release builds pair only over `https` (loopback `http` is `__DEV__` only); the pairing
  is stored `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY` and loading it never writes.

## Reserved stock: who is holding it

`bms_inventory.reserved_stock` is a running total. **No table records which bill owns which reserved
unit**, so the number cannot, by itself, answer the question staff actually ask at the counter: a
customer wants the last piece, who is holding it, and can we sell it? `/admin/orders` cannot even
search by SKU, so before `listVariantReservations()` (`lib/bms/stock.ts`, GraphQL
`bmsVariantReservations`) the only answer was a hand-written query.

The answer is rebuilt from the bills that still hold stock, and three details are load-bearing:

- **Statuses are `PENDING`, `PAID`, `PACKING`.** A reservation is released at `SHIP` (which deducts
  both current and reserved), at cancel, and by auto-release. Including a shipped or cancelled bill
  invents a holder for units that are free to sell, and the cashier refuses a sale they could have
  made.
- **Read the `bms_order_stock_lines` view, never `bms_order_items`.** A bundle reserves its
  components (`8.8`), and a recipe/modifier order reserves its immutable consumption snapshot
  (`9.40`), so a bill can hold stock of products that do not appear on its own sale lines. The raw
  table leaves those units looking unowned. Historical rows retain direct/bundle fallback; new rows
  prefer `bms_order_item_stock_consumption`, so changing a recipe never changes who owns an existing
  reservation.
- **Report the part no bill explains.** `/api/bms/reserve` can take a hold with no order behind it, a
  bill that failed midway can strand one, and a hand-edit can too. Showing only the explainable part
  tells the reader the list is complete while stock stays locked with no owner to chase. The
  difference is clamped at zero: a negative reads as "spare stock available", which is worse than
  reporting nothing.

Two presentation rules come from the same principle. A failed query shows the error rather than an
empty table, because "nobody is holding it" and "we could not find out" lead to opposite decisions.
And a result renders only when its `sku`/`size` match what was clicked, so the answer for one size
never appears under another's heading. The query needs `order.view`, not `product.view` — it returns
bill ids, customer names, and phone numbers.

Covered by `scripts/variant-reservations-db-contract.test.mts` (12) and
`scripts/reserve-stock-db-contract.test.mts` (9).

## AI provider selection, BYOK, and health

The runtime is multi-provider, not Anthropic-only, and chat/tool-calling and slip OCR each resolve
their provider independently:

- **Chat/tool-calling** (`resolveAiCredentials()` in `lib/bms/ai.ts`, shared by `pipeline.ts` and
  `tools/runtime.ts`): tenant BYOK first (`bms_tenant_ai_config`, migration `7.35` — `anthropic` or
  `deepseek` only, never `qwen`; changing provider requires re-entering that provider's key), then the
  shared provider decided by `resolveSharedAiProviderDecision()` in `lib/bms/aiProvider.ts`
  (`BMS_AI_PROVIDER` picks the default; a detected **sensitive** staff intent — refund/cancel/
  adjust-stock-like tool names, see `hasSensitiveStaffIntent()` in `tools/runtime.ts` — is forced onto
  `BMS_AI_SENSITIVE_PROVIDER` instead, overriding both the tenant's own BYOK provider and the default
  shared one), then the deterministic template fallback. Every branch tags its usage event's `meta`
  with `routingReason`/`configuredProvider`/`effectiveProvider`/`fallbackFrom` so `bmsAiUsageEvents`
  (tenant-scoped, `ai_quality.view` permission) and the platform `/admin/env` page can show _why_ a
  call used the provider it did. Customer DeepSeek tool-loop payloads disable its default thinking
  mode. A retryable failure on the first shared DeepSeek attempt may use shared Anthropic once, but
  only before any tool has run; it reuses the same usage event/credit. BYOK and any post-tool failure
  never cross providers, because replaying a newly generated tool call after a write is unsafe.
- **Slip OCR** is a completely separate registry: `lib/bms/slipReaders/{index,anthropic,qwen}.ts`
  behind the provider-neutral `SlipReader` contract in `lib/bms/slipReader.ts`. `resolveSlipReader()`
  picks `BMS_SLIP_READER_PROVIDER` (default Qwen) with a lazy one-shot fallback to
  `BMS_SLIP_READER_FALLBACK_PROVIDER` (default Anthropic) on timeout/error, using its own
  routing-reason vocabulary (`ocr_primary`/`ocr_fallback_unconfigured`/`ocr_runtime_fallback`/…) —
  distinct from the chat one but written into the same usage-event `meta` shape. A tenant's own chat
  BYOK provider choice has no effect on OCR; OCR always uses the platform-wide shared provider.
- **Usage accounting keeps three dimensions separate** (`lib/bms/aiUsage.ts`, migration `7.82`) and an
  agent must not collapse them again: `billable_credits` = what the tenant was charged (one credit per
  _logical_ request on a finite plan, **zero** on an unlimited plan), `provider_calls` = actual provider
  attempts, `actual_cost_usd` = metered cost attributed from provider-reported tokens against the
  configured rate card. Rules that are load-bearing:
  - **A retry or provider fallback is not a second sale.** Attempts belonging to one logical request
    share `meta.usage_group_id`, and `requests` counts `DISTINCT usage_group_id` — so a shared-key
    Qwen→Anthropic OCR fallback bills one credit while reporting two provider attempts. Reuse the
    existing group id when you add a retry path; do not mint a new event id and call it a new request.
  - **Unknown cost is `NULL`, never `0`.** If no attempt reported usage, leave `actual_cost_usd` null;
    if only some did, keep the known cost and count the rest in `unpriced_provider_calls`. Every
    summary surfaces `unpricedProviderCalls` so partial knowledge is never rendered as a complete
    total. `actual_cost_usd` is cost _attribution_, not a provider invoice — do not label it as one in
    UI or docs, and do not fold platform health probes into a tenant's total.
  - **Finalization is one-shot and refunds are atomic.** `finalizeAiUsageEvent()` may run from
    overlapping cleanup paths, so it must stay idempotent per event. A reservation that ends with
    `provider_calls = 0` refunds its credits and writes a `refund` ledger row in the same transaction;
    `reconcileStaleAiReservations()` applies the same rule to reservations left `started` for more than
    15 minutes (a process that died mid-request). Shared-key deduction and adjustment balances are
    serialized on the monthly row.
  - **A real inference call is an event even when it is free.** Tenant BYOK key tests are recorded as
    zero-credit `ai_key_test` events rather than being skipped.
  - **Monthly AI points (`10.56`, `10.101`, `10.102`).** Free grants 100 points, Pro grants 1,000
    at THB 990, Growth grants 2,500 at THB 1,990, Business grants 5,000 at THB 4,900, and
    Enterprise Factory grants 10,000 starting at THB 29,900.
    `10.73`'s historical transition preserves
    the previous Business allowance through its rollout month; `planPolicy.ts` resolves both the
    current and pending allowance for the service/API. Never use the raw catalogue target to
    admit AI work before its effective date. The accounting month changes on the first at
    00:00 Asia/Bangkok, independent of host/browser timezone. Catalog changes reconcile grants
    under the monthly row lock without resetting consumption, bonuses or adjustments.
    Grant writers first lock the tenant FOR SHARE and read the plan in the same transaction
    (tenant -> month -> event); never reconcile a pre-transaction plan after a concurrent downgrade.
    Plan changes and their audit row commit or roll back together in a tenant transaction.
    Past events retain their original month; late finalization stays in that month. An old-month
    event cannot start another provider attempt. New months start without carrying unused points.
    Grant-changing GraphQL mutations (`bmsChangePlan`, `bmsSetTenantPlan`, `bmsAdjustAiCredits`)
    require live database-verified platform-admin authority. A tenant admin cannot self-grant points
    or unlimited access. The catalog price is not evidence of subscription payment: automated
    recurring billing is not implemented, so changes remain platform-admin operations.
  - **Cost is reporting, not entitlement.** The former $100 cap (`10.54`) is removed for all plans.
    `recordAiProviderAttempt()` locks month then event and persists the attempt before I/O; DB
    failure still prevents a network call. Cost/unknown pricing never denies a valid point request.
    Historical reservations and unknown costs are retained as evidence, not erased or set to zero.
    Legacy GraphQL budget fields return limit/remaining `-1`, required `0`, status `NORMAL` and
    blocked `false`; cost totals remain real. No new USD reservations or budget notices are created.
  - **Point exhaustion must be visible.** Administrator/Manager receive durable notices at 80%,
    90%, exhaustion and recovery, deduplicated by shop/Bangkok month/level. Unlimited plans do not
    produce point warnings. Personal reads/acknowledgements check both tenant and recipient;
    old budget notices are preserved but excluded from the AI inbox. The banner uses current
    server point status. Notice writes use a bounded savepoint so failure cannot undo accounting.
    See [AI cost audit](ai/usage-cost-audit.md) for rollout and compatibility details.
- **AI Provider Health** (`lib/bms/aiProviderHealth.ts`, migration `7.34`, platform-wide — no
  `tenant_id`, not RLS-scoped, and deliberately does not track tenant BYOK failures) tracks each
  `(provider, purpose)` combo's real connectivity. It is written through exactly one choke point,
  `finalizeAiUsageEvent()` in `lib/bms/aiUsage.ts`, which every shared-key chat and OCR call already
  passes through — **if you add a new shared-provider call site, route its completion through
  `finalizeAiUsageEvent()` (or extend it) rather than adding a parallel success/error path**, or this
  monitoring silently stops covering it. A `connected` row not re-checked within
  `BMS_AI_HEALTH_STALE_MINUTES` (default 60) is reclassified as `stale` at read time only — the DB
  column itself never stores `'stale'`. Visible on `/admin/env` (platform-admin only): a status table,
  a one-click "ตรวจสอบทั้งหมดตอนนี้" re-test, and a cron `POST /api/bms/ai/check-health` (no schedule
  configured yet — see CLAUDE.local.md).
- **Failure incidents** (`lib/bms/failureAlert.ts`, migration `7.36`, tenant-scoped) record and alert
  on failures that actually reached a customer or degraded a reply — a different dimension from the two
  health tables above, which only record _connection status_. Report through `reportBmsFailure()` only;
  it never throws, and callers must keep it out of the transaction that produced the failure.
  `logConversation()` reports `inbox.message_lost` at its own persistence catch before swallowing
  the error; a caller's `.catch()` cannot observe it. Failure after message insertion (for example,
  assignment) must not label the saved messages lost. Meta webhook replies inspect the tracked
  delivery result and report `channel.push_failed` when the reply is not confirmed.
  All staff, follow-up and pharmacy-intake outbound rows commit as `PENDING` before provider I/O;
  the reply audit (and any coupon-wallet assignment) commits with the staff row. A failed draft or
  audit cannot reach the provider. Delivery records `SENT`/`FAILED` afterward; a transport timeout
  remains `PENDING` because the provider might have accepted the request. Inbox retry is
  server-gated to `FAILED` push messages and atomically claims them as `PENDING` before provider I/O.
  A failed final status write leaves `PENDING` for human reconciliation, never a retryable `FAILED`.
  A reclaimed follow-up lease must reuse the committed outbound row for its `(jobId, retryIndex)`;
  a later scheduled follow-up has a different retry index and may send normally.
  LINE and Meta AI replies apply the same uncertainty rule. Meta text/image sends that only partly
  succeed record `PARTIAL` and require manual review before
  any fresh response, since resending the whole payload would duplicate the accepted part. Meta
  echo/delivery/read callbacks must preserve `PARTIAL` and must not promote explicit `PENDING` or
  `FAILED` rows into a delivered state from a broad watermark.
  Channel-health telemetry is best-effort after provider acceptance: a health DB failure cannot
  relabel an accepted reply `FAILED` and invite a duplicate resend.
  Meta messages with attachments, including text captions, enter Inbox for staff review without
  running the text-only AI pipeline; the model must not guess unseen image/file contents.
  A Meta job with no confirmed Inbox message is marked for manual review, not SUCCEEDED.
  TikTok/Shopee/Lazada inbound text and media are staff-only until an outbound send API exists;
  never run their AI pipeline and commit a business action the customer cannot see or confirm.
  A LINE media-only or TikTok/Shopee/Lazada inbound webhook may release its event claim only when
  Inbox persistence failed before AI, business writes, or provider delivery; a retry may then save it.
  Never release a text turn claim after the AI pipeline starts because its business outcome may
  already be committed.
  Staff Inbox uploads are tenant-private and owner-bound. External LINE/Meta fetches use a
  purpose-bound, tenant/file-scoped signed media URL (30-day expiry); the sender checks the
  upload proof and file's tenant before using it. Do not turn Inbox uploads into public files or
  send `/api/files/{id}` to providers: that route needs a staff session.
  Three rules an agent must not get wrong:
  - **Never hook alerting off a tool's audit `outcome`.** `auditAttempt()` in `tools/runtime.ts` looks
    like the perfect choke point, but its `outcome === "error"` merges a genuine thrown exception, a
    `ToolArgError` the model can retry itself, and a business-level `{ ok: false }` such as
    "ไม่พบสินค้า". Alerting there pages the shop every time a customer asks for a product it does not
    stock. Report next to the existing `console.error` sites, which already filter correctly.
  - **Choose the tier by who can act on it, not by severity.** Tier A (customer saw an error or got no
    reply) alerts the shop _and_ platform admins; Tier B (degraded but answered) alerts platform admins
    only. A Tier A code raised on a `staff` surface is auto-downgraded to B, since the admin already
    sees the error on their own screen. New codes go in `FAILURE_CATALOG` with an explicit tier.
  - **Keep the notification step time-bounded.** It is `await`ed so an alert is not lost when a
    serverless request ends, which puts `createNotification()` → Redis pubsub on the customer-reply
    critical path. Each recipient phase has its own `try` and a timeout; on timeout the incident row is
    still written and `notified_*_at` is left NULL, so the alert retries later rather than starting a
    silent cooldown. Preserve that ordering if you extend the delivery paths.
- Every new provider knob (a key, a model override, a base URL, a per-model cost rate) needs a
  matching entry in every compose file's `web` service `environment:` block
  (`docker-compose.yml`/`docker-compose.dev.yml`/`docker-compose.prod.yml`) — `--env-file` only makes
  `${VAR}` substitution available inside the compose YAML itself, it does not automatically inject the
  variable into the container. A key present in `.env*` but missing from all three compose files will
  silently read as `undefined` at runtime with no error.

## Follow-up automation scheduler

`entitlements.ts` is the central package authority; `plans.ts` and `featureAccess.ts` are facades.
Capacity (`10.75`) counts registered branches/devices/channels, including inactive rows. Only new
registrations are gated under the tenant lock: Free 1/1/1, Pro 1/3/3, Business 5/10/unlimited.
Existing identities remain editable/reactivatable after downgrade; capacity version 1 and Retail
Local retain unlimited capacity in those three categories. Never move gates into sales, pairing,
webhooks or existing job execution. Cohort events are telemetry, never payment evidence; unknown
AI attribution remains NULL and costs never grant/deny entitlements.

Cloud feature packaging (`10.74`) gates **new Retention generation only**, not follow-up automation
or existing-case reads/transitions/conversion/expiry. Scheduled report creation requires Pro+;
existing subscriptions continue after downgrade. `featureAccess.ts` owns both server checks;
digest reads require `report.view`; schedule/recipient changes and test sends require `report.email`,
including legacy tenants (platform overview retains its platform-admin guard).
Legacy tenant version 1 permanently retains these two features, never
future features automatically; new tenants default to 2. Never re-grandfather on migration reruns,
rewrite the version on plan changes, or gate core sales/data access/Retail Local by this policy.

`lib/bms/followups.ts` (migration `7.52`) decides whether to re-engage a customer whose conversation
went idle, via a configurable Rule Engine + Scheduler rather than a fixed timer. This is an **MVP
core** pass — the multi-step Workflow Engine, the numeric Follow-up Scoring model, and the full
Analytics dashboard are intentionally not built yet (see `CLAUDE.local.md` § Follow-up Automation).

- The scheduler (`runDueFollowups()`, called from `POST /api/bms/followups/run`) re-checks every
  stop condition live at send time — customer/staff replied since scheduling, conversation closed,
  max retry exceeded, customer opted out, rule disabled. These six are **unconditionally enforced**,
  not something a rule can opt out of; `bms_followup_rules.stop_conditions` is validated and stored
  only for a future workflow engine and must not be read as a gate today.
- Schedule only channels in `OUTBOUND_PUSH_CHANNELS`; stop an older job with
  `channel_no_outbound` before generating AI text when the channel cannot deliver a follow-up.
- `bms_conversation_intents` uses its own 10-value intent set (`ASK_PRICE`/`PRODUCT_INFORMATION`/…).
  Do not reuse or extend `nlu.ts`'s `Intent` type for this — that type is load-bearing for the live
  chat pipeline's deterministic fallback and has a different shape (`CHECK_STOCK`/`CONFIRM_ORDER`/
  `GREETING`/`UNKNOWN`).
- `runDueFollowups(tenantId?)` scans every tenant when called with no argument (the cron path). Any
  UI-triggered "run now" mutation **must** pass the caller's own `tenantId` — a tenant-scoped
  `followup.manage` grant firing a cross-tenant background job (even one whose data it can't read
  back) is a tenancy leak. This is the general rule, not just this feature: a manual trigger over an
  otherwise cross-tenant cron/service function must always be scoped to the caller's tenant.
- Follow-up rule create/update/delete writes and their audit rows share one tenant transaction;
  an audit failure rolls the rule change back. Worker reads of rules, conversations, customers,
  intents and history must bind the tenant from the claimed job, even when a globally unique ID
  is present. The fleet cron discovers due tenants read-only, then claims each tenant's work under
  its own GUC with `SKIP LOCKED`. A job outcome, history and audit commit together with a retry-index
  compare-and-swap guard; a late worker cannot overwrite a later result. A reclaimed send round
  uses the existing outbound row and its original body. An uncertain/partial provider result ends
  later automatic rounds for that job and requires human review; so does provider acceptance when
  its final Inbox status write is unconfirmed. A confirmed delivery failure is
  failed work, not a sent retry round. Scheduling compares existing jobs against the latest inbound
  customer message: cron cannot recreate a completed job for the same message, but a new inbound
  message can start a new round. The worker compares the latest tenant-scoped inbound message
  timestamp with job creation, so a later AI reply cannot hide the customer's response.
- AI-drafted follow-up text is generated by a direct `resolveAiCredentials()`/provider call in
  `followups.ts`, the same pattern `generateResponse()` in `ai.ts` already uses for the customer
  stock-reply template — this is a system-initiated text generation, not a model-selected tool call,
  so it does not go through `tools/runtime.ts`/`ExecCtx`/RBAC the way the customer/staff AI
  tool-calling surfaces do.

## Redis usage (pub/sub, cache, sessions, job runs, request metrics)

Redis backs five distinct things in this app — do not conflate them or add a sixth ad hoc client
(there are already three connections: `lib/cache.ts`, `lib/bms/rateLimit.ts`, `lib/redisSession.ts`;
reuse `sharedRedisClient` exported from `lib/cache.ts` and namespace your own keys):

- **Realtime pub/sub** (`packages/realtime/src/pubsub.ts`) — the one `RedisPubSub` instance shared by
  `apps/web` and `apps/ws` for GraphQL subscriptions (messages, notifications, `bmsInboxChanged`, the
  admin "Emit" diagnostics). `apps/web/lib/pubsub.ts` re-exports this same instance rather than
  opening a second publisher/subscriber pair — do not revert that to its own `new Redis(...)` calls.
- **Read-through cache** (`apps/web/lib/cache.ts`, `getOrSetCache()`/`invalidateCache()`) — fail-open
  by design: a Redis error is logged and treated as a cache miss, never thrown. Used today for
  `getStoreProfile()` (`lib/bms/storeProfile.ts`); call `invalidateCache()` in the same function that
  writes the row, immediately after commit. **Do not cache product/catalog reads** —
  `listSellableProducts()`/`browse_catalog`/`list_new_arrivals` are intentionally always-fresh so a
  newly created product is visible on the very next AI tool call; adding a cache there reintroduces
  exactly the staleness that design avoids.
- **Admin session revocation** (`apps/web/lib/redisSession.ts`) — the admin JWT (`ADMIN_COOKIE`) is
  still stateless and still carries its own `exp`; the registry revokes it _before_ `exp` (logout).
  The shared `verifyAdminSession()` checks Redis for server-rendered pages as well as GraphQL,
  admin REST and session refresh; platform/tenant page gates also call `refreshAdminIdentity()` for
  current account and session version. Missing `jti` or Redis failure denies admin
  access; login does not issue a cookie unless the registry write succeeds. Failed logout revocation
  returns 503 and keeps the cookie so it can be retried rather than falsely reporting sign-out.
  **Not yet extended to the community/`USER_COOKIE` login paths** (`loginUser`/`loginWithSocial`/
  `registerUser` in `resolvers.ts`) — those remain fully stateless JWT; extend using the same
  `jti` + Redis-key pattern if that's ever asked for, don't invent a second mechanism.
- **Job run history** (`apps/web/lib/bms/jobRuns.ts`, migration `7.55`) — see `docs/architecture/api.md`'s
  cron section. Every cron-secret-gated route must wrap
  its real work in `recordJobRun(jobName, "cron", () => ...)`, not call the underlying function
  directly, or that job has no run history on `/admin/operations-schedule`.
- **Request metrics** (`apps/web/lib/bms/requestMetrics.ts`, 2026-08) — latency histograms + error
  counts per GraphQL operation and wrapped REST route, read by `/admin/system-health`. Deliberately **not** a Postgres table:
  one row per request would add write load to the very database the page exists to diagnose. Stored as
  fixed-width histogram buckets (not raw samples) so memory is bounded and counters merge across
  instances for free via `HINCRBY` — an in-process `Map` would report per-instance numbers the moment
  a replica exists. Fail-open like the cache: `recordRequestMetric()` never throws and is never awaited
  on the request path (it fires after the response, so it does not count itself). Percentiles are
  therefore **approximations** interpolated from bucket boundaries, and all of it is lost on a Redis
  restart (TTL 4h, no cron cleanup) — this is monitoring data, not a system of record. The one Apollo
  plugin registered for this (`graphql/metricsPlugin.ts`, wired once in `app/api/graphql/route.ts`)
  covers admin UI, AI assistant, and eval traffic — `uploadProcess` multipart requests included, since
  they route through `server.executeOperation()`. `withRouteErrorLog()` records its static REST
  route label after the handler returns, counts HTTP 4xx/5xx as errors, and skips `/api/graphql`
  to avoid double counting Apollo. REST routes without that wrapper are not measured.

Redis auth is opt-in as of 2026-08: set `REDIS_PASSWORD` and the compose redis service starts with
`requirepass` (leave it unset and nothing changes) — `REDIS_URL` must then carry the credential as
`redis://:<password>@redis:6379`. Turn it on before Redis leaves the host it shares with `web`, since
it holds session ids, rate-limit counters, and (transiently) store payment-account data via the cache.
TLS is still not configured anywhere; use `rediss://` for any cross-host hop.

Redis is also load-bearing for rate limiting (`lib/bms/rateLimit.ts`), not just pub/sub, cache and
session revocation. A Redis outage denies rate-limited requests with `ok:false`. This sacrifices
availability until Redis recovers because a per-instance window weakens the configured fleet limit.
The read-through cache alone remains fail-open.

**Multi-instance readiness (2026-08)**: `web` and `ws` can now run as more than one container with
every default unchanged from single-instance behavior. If you add a new per-request file write, a
new rate-limited endpoint, or a new cron/scheduled job, check these invariants before assuming they
hold:

- File bytes go through `lib/storageDrivers/` (`readStoredFile`/`statStoredFile`/
  `openStoredFileStream`/`persistWebFile`/`persistUploadStream`/`persistBuffer` — all re-exported from
  `lib/storage.ts`). Never build a path from `STORAGE_DIR`/`relpath` yourself; a path built outside
  the driver is invisible to every instance except the one that wrote it.
- Anything that must be enforced fleet-wide (a rate limit, a lock, a "has this already run") goes
  through Redis or Postgres, not a module-level `Map`/counter — that state is per-process, not
  per-request.
- A cron/scheduled job that reads rows and later acts on them must claim its batch first
  (`FOR UPDATE SKIP LOCKED`, or a compare-and-set on the idempotency column) rather than
  read-then-act, or two schedulers/instances double-fire it. See `runDueFollowups()`
  (`lib/bms/followups.ts`) and `runScheduledDigests()` (`lib/bms/reportDigest.ts`) for the pattern —
  `releaseExpiredOrders()` (`lib/bms/orders.ts`) already did this correctly and is the reference
  example.
- `apps/ws` has no database connection at all (it only speaks to Redis pub/sub) — do not add one back
  without a real reason; it is what lets `ws` scale horizontally with zero extra config today.

Full history/rationale of what was found and fixed: § Multi-instance readiness in
[CLAUDE.local.md](../CLAUDE.local.md).

The opt-in Cloud Docker `scheduler` dispatches the existing cron APIs using the shared Redis
client, atomic per-job UTC-slot claims and owner-checked in-flight leases. Redis unavailability
must stop dispatch, never fall back to a process-local lock. Unknown HTTP outcomes consume the
slot; aborting a request is not proof that its server transaction stopped. Select Docker or
GitHub as the deployment's scheduler owner, never both. Business idempotency stays in the backend;
dispatch claims are not exactly-once execution. See [scheduler.md](architecture/scheduler.md).

Scheduled-job trace headers are correlation only, restricted to UUIDs on registered cron paths;
they never replace cron authentication. Request-local context binds scheduler run/request IDs to
the existing job-run row. Diagnostic events use allowlisted error codes and bounded file/line
frames, never raw HTTP bodies, SQL or free-form exception text. Preserve the original exception
when recording its failure also fails; retain stdout evidence when the database is unavailable.

## Realtime invalidation architecture

The 2026-09-10 audit records the original findings and rollout design; current implementation
status lives in the mobile GraphQL client and realtime architecture documents:
[architecture/realtime-production-audit.md](architecture/realtime-production-audit.md). Its accepted
design is [ADR 001](architecture/decisions/001-transactional-realtime-invalidation.md). The shared
event/type/topic/validation layer exists in `packages/realtime`; migrations `9.70`–`9.74` and `9.84`–`9.86`,
`realtimeOutbox.ts`, the continuous pump, and `realtimeDispatcher.ts` provide the durable handoff and
domain coverage. HTTP-minted admin/POS tickets and the hardened gateway exist; DB contract suites
exercise the triggers and live local verification covers Redis fan-out across multiple WS instances.
Production migration state, recovery/load proof, and bounded replay remain separate rollout gates.

- Realtime is an invalidation hint. PostgreSQL and the existing service/API reads remain the source
  of truth; event payloads never become a second business-state store.
- Admin realtime tickets use the refreshed identity on every mint. An acting-tenant cookie is
  honored only while that identity is still a platform administrator; a demotion must fall back to
  the user's own tenant, even when the previously signed cookie has not expired.
- **`apps/ws` and `apps/web` are one deployable unit.** The gateway accepts exactly one connection
  parameter shape (`{ ticket }`); any other shape closes the socket with `4403`, and `graphql-ws`
  treats 4403 as retryable, so an older client reconnects every ≤30s forever while realtime stays
  dead. Never ship one without the other. `WS_ALLOWED_ORIGINS` has no safe default — empty means the
  gateway throws at import, a loopback value means it boots and 401s every browser — so
  `docker-compose.prod.yml` uses `${VAR:?…}` and `preflight-deploy.mts` blocks on both cases.
- **A hint that fails must not fail the write it describes.** Legacy `pubsub.publish()` sites run
  after their row is committed, so a Redis outage there means "the screen learns late", never
  "sending failed". Use `publishRealtimeHint()` from `packages/realtime/src/pubsub.ts`: it still
  awaits, so ordering is unchanged, and only swallows the failure. The outbox dispatcher is the
  exception — `publishRealtimeEvent()` must keep throwing so the row is nacked and retried instead
  of acked as delivered.
- Every Redis command on the realtime path is bounded by `REALTIME_REDIS_COMMAND_TIMEOUT_MS`.
  `maxRetriesPerRequest: null` alone means "queue forever", which turned a Redis outage into
  `/readyz` never answering and valid sockets hanging open with neither `connection_ack` nor a close
  frame — the client then sits on "connecting" and never retries. Fail fast; the layers above
  (connection rejection, 503, dispatcher backoff, client `retryWait`) already handle it.
- Keep polling, focus refresh, mutation results, and manual refresh until replay/gap recovery and load
  tests have passed in production-like multi-instance conditions.
- A business event is inserted into `bms_realtime_outbox` in the same tenant transaction as its
  aggregate change. Never publish before commit, and do not rely on a direct after-commit Pub/Sub call
  for durable delivery.
- `apps/ws` stays database-free. HTTP now mints a short-lived, audience-bound ticket after fresh session,
  revocation, tenant/acting-tenant, permission, and location checks; WS validates that ticket and
  rechecks its Redis context version during the connection lifetime.
- Topics are built centrally and scoped to tenant, branch, or authenticated user. Client-supplied
  tenant/user/resource IDs never create an authorized iterator by themselves.
- Events carry stable ID, event type, schema version, routing IDs, entity ID, time, and only
  allowlisted scalar hints. Exclude customer PII, message bodies, payment details, raw arguments,
  attachments, and all pharmacy clinical/evidence content.
- Delivery is at least once. Dispatchers and clients must tolerate duplicate and out-of-order events,
  use bounded dedup/version checks, batch refetches, and treat a replay gap as a full-refetch signal.
- New BMS events use the types, rules, topic builders, validators, safe log projection and transport
  helpers in `packages/realtime`; do not add another event string or raw topic. Legacy direct
  `pubsub.publish()` call sites remain until their owning transaction is moved to the outbox. Do not
  copy their global-topic or client-ID authorization patterns into new subscriptions.
- The legacy chat/post resource subscriptions are served on production again, because they now
  filter on routing data the publisher attaches to the event — `messageAddedAudience` for
  `messageAdded`, `messageDeletedAudience` for `messageDeleted`, `commentDeletedPostId` for
  `commentDeleted`, `post_id` for the other two — and every one of them calls
  `requireRealtimeUserId(ctx)`, because `apps/ws` cannot look membership up itself. **Never trust
  `chat_id`, `post_id`, `user_id`, `x-scope`, Referer, or User-Agent**, and never let a filter fall
  back to `return true` when the routing field is absent: no routing data means reject. Adding a
  resource subscription means the publisher must carry its audience. User topics come from the
  ticket subject; BMS Inbox requires ticket tenant plus `inbox.view`.
  `PRODUCTION_DISABLED_SUBSCRIPTIONS` in `apps/ws/src/security.ts` now holds only `time`, a debug
  ticker no screen consumes. That list is a list of features missing from production, not a
  setting: a name added there is a screen that silently stops updating with no error anywhere,
  so `realtime-ws-security-contract` pins its exact contents and pairs "served" with "checks who
  is asking".
- The subscription surface is one invalidation stream plus 18 named views over it
  (`NAMED_REALTIME_SUBSCRIPTIONS` in `packages/realtime`). Every named field reuses
  `realtimeTopics()` and `canReceiveRealtimeEvent()` and takes **no arguments**. Do not give a named
  subscription its own auth: one authorizer is the only reason cross-tenant scope can be reasoned
  about, and `canReceiveRealtimeEvent()` lives in `packages/realtime/src/subscriptionAuth.ts` so it
  can be tested behaviourally rather than by scanning the resolver for a function call.
- A business write that mobile or admin must see needs an event. `realtime-domain-coverage-contract`
  walks every `INSERT`/`UPDATE`/`DELETE` against tables `lib/bms` writes and fails unless that exact
  operation has a trigger or an explicit classification. Migration `9.85` closes the prior 20 table
  gaps covering returns, deposits, store credit, AR, tax documents, loyalty, purchase orders,
  wastage, and related POS shift operations; `9.86` adds the parked-sale `DELETE` that table-only
  coverage originally missed.
- Production subscription rollout fails closed behind `REALTIME_SUBSCRIPTIONS_ENABLED` and separate
  order/restaurant/inventory/payment/Inbox/shipping/pharmacy/admin/POS flags. Keep the master flag at
  `0` during shadow publishing. **Know what the flags do and do not stop:** they are read only by
  `canReceiveRealtimeEvent()`, so they gate *delivery to a subscriber*. They do not stop the triggers
  from enqueuing, and they do not stop the dispatcher from publishing to Redis. Turning realtime
  "off" by flag still pays the full write amplification. Setting
  `REALTIME_OUTBOX_DISPATCH_ENABLED=0` instead stops the publishing but leaves nobody draining the
  outbox, and `bms_cleanup_realtime_outbox` only deletes `PUBLISHED`/`FAILED` — `PENDING` then grows
  without a bound. The only switch that stops event *production* is dropping the triggers, which is
  why a migration in this family needs a written `ROLLBACK` block.
- **A realtime trigger shares the business transaction, so its failure modes are business failure
  modes.** Before adding or editing one:
  - Only reference columns that exist on every table the function is attached to. PL/pgSQL resolves
    `NEW.<field>` against the actual row type; a `TG_TABLE_NAME` guard is not proof the other
    branch's field is never resolved. Use `to_jsonb(NEW)->>'x'`, or one function per table.
  - `SECURITY DEFINER` + `BYPASSRLS` is not a table grant. `BYPASSRLS` skips the row policy only;
    a missing `GRANT` is `42501` and rolls back the write that fired the trigger. Grant every table
    the function reads, plus `INSERT` on the outbox and `USAGE` on its sequence, column-level per
    `8.4`.
  - `9.70` runs `CREATE ROLE … BYPASSRLS` and therefore needs a superuser connection.
  - Prove it on the throwaway instance in
    [architecture/realtime-test-database.md](architecture/realtime-test-database.md), against a
    restored dump, with a recorded pre-migration baseline. Reading the SQL cannot answer whether a
    trigger enqueues successfully from a writer that never set `bms.tenant_id`.
- Browser POS and `apps/mobile` now mount named subscriptions; RN uses Apollo + `graphql-ws` and
  chooses base/restaurant views by the server-derived surface. Do not delete a REST route, polling
  loop or `useLiveRefresh` cycle merely because a subscription exists: business-screen caller parity
  and production recovery/load proof are still incomplete. The shared
  `realtimeInvalidation.ts` must have an entry for every event domain or that domain refetches
  nothing and reads on screen exactly like realtime being switched off.
- The Web Apollo client accepts only an absolute `ws://` or `wss://` value for the build-time
  `NEXT_PUBLIC_GRAPHQL_WS`. Missing/malformed values mark realtime degraded (or offline) and let
  existing polling/refetch paths continue; never open a relative `/admin/undefined` socket against
  the Web server. A configured gateway is still required for live invalidation.
- POS device authentication updates `bms_pos_devices.last_seen_at` as throttled bookkeeping. Keep
  that column and `receipt_seq` out of the `device.session.changed` trigger (`9.84`): otherwise an RN
  GraphQL request can emit an invalidation whose response is to verify and refetch GraphQL again.

## Typed GraphQL surface for external clients

The Web runtime uses Node.js 24 LTS, Next.js 16.4.6, React 19, Apollo Server 5 and
`graphql-upload-nextjs` 3.1.6. The custom `server.mjs` remains the production entry point; builds
use `--webpack` because `next.config.js` still defines webpack aliases. Cookie-based auth helpers
await `cookies()` and their callers await the session result. Browser multipart mutations send
`Apollo-Require-Preflight: true`, which the upload parser requires for CSRF preflight.

`/api/graphql` caps JSON at 1 MiB and multipart at 64 MiB by bytes actually read, before parsing.
The multipart `map` must point only to existing null placeholders under `variables`, never to
`__proto__`, `constructor` or `prototype`; the validated `FormData` is passed once to the uploader.
Caddy enforces the same outer ceilings. Keep these checks when replacing the uploader or upgrading
Apollo/Next, even if the current uploader also validates map paths.
The public board-game deposit upload is capped at 9 MiB per request; pharmacy evidence and fish
intake uploads are capped at 11 MiB before multipart parsing. The POS pharmacy evidence JSON path
is capped at 64 KiB. These app limits apply to the bytes read even when `Content-Length` is absent
or forged; both Caddy configs have matching outer route limits.

Dependency security review (2026-11-23): Apollo Server 5.5.2 pulls a vulnerable
`@graphql-tools/utils` range for incremental result merging. Web pins only Apollo's subtree to
12.0.4 because Apollo's declared range ends before 12.0.2; the pure contract runs the merge in a
subprocess with a malformed path and confirms a normal merge still works. The BMS executable schema
does not consume an untrusted upstream incremental response, so the installed-version advisory was
not proof of an exploitable BMS route. WS and shared GraphQL core use `@graphql-tools/schema`
10.1.5, which resolves patched `@graphql-tools/utils` 12.1.0. Keep the override scoped until Apollo
accepts a patched utils version in its own dependency range.

Web imports `nodemailer-safe` (an npm alias of Nodemailer 10.6.1) for Gmail/SMTP. `next-auth` 4
has an optional Nodemailer 7 peer for its unused Email provider; BMS configures its Facebook
provider only. The provider factory is normalized for Node ESM's CommonJS `{ default }` shape and
Next's direct-function interop; a pure contract imports the actual auth options. The alias keeps
the mail transport patched without installing that optional peer.
General request/system mail logs retain provider, status and diagnostic codes without recipient,
subject, content or raw provider response. The separately authorized mail-history table keeps its
existing delivery evidence contract.
The `xlsx` dependency comes from the official SheetJS 0.20.3 tarball because the npm registry's
0.18.5 release has no patched version. Product, bank-statement, and fish-intake workbooks are
untrusted inputs; keep their existing size and content validation when changing parsers.
The Docker builder's architecture-specific Sharp install must name the audited version in the
Web package and lockfile; an unversioned second `npm install sharp` can silently drift from them.

The mobile/POS GraphQL surface is code-generated in `apps/mobile`, and remains suitable for external
clients. Rationale and phase order:
[architecture/graphql-client-readiness-brief.md](architecture/graphql-client-readiness-brief.md);
per-screen examples: [architecture/react-native-graphql-client.md](architecture/react-native-graphql-client.md).

- **`schema.graphql` is a committed source file, not a build output.** Production disables
  introspection, so the artifact is the only thing a generator can read. Regenerate it with
  `cd apps/web && npm run schema:export` in the same change that alters the schema; the artifact is
  rendered from `buildBmsGraphqlSchema()` — the same executable schema `/api/graphql` serves — and
  `graphql-schema-artifact-contract` fails on drift. Sort order is lexicographic so import order
  cannot produce a phantom diff.
- **Scope is derived, never accepted.** No mobile input type carries `tenantId`, `deviceId` or
  `shiftId`. A POS operation reads authority from the authenticated device (`device.tenantId`,
  `device.locationId`); a staff operation reads it from `getTenantId(ctx)`. The two surviving
  `locationId` inputs (`BmsStockCountInput`, `BmsReviewRestaurantRequestInput`) are REST parity, and
  the resolver still verifies the branch belongs to the tenant. `mobile-graphql-contract` targets
  *what a value is read from*, not the variable's name, so `inputRecord(args.input).tenantId` fails
  the same way `input.tenantId` does.
- **A business rejection must never leave as `INTERNAL_SERVER_ERROR`, and Apollo's default does not
  count as a code.** `ensureBmsGraphqlErrorCode` classifies the root cause — an idempotency clash and
  a board-game rule rejection become `CONFLICT` (or `BAD_USER_INPUT`/`NOT_FOUND`), while a real fault
  stays a 500 with a stack in `system_logs`. ⚠️ Apollo fills `extensions.code` with
  `INTERNAL_SERVER_ERROR` **before** `formatError` runs, so "a code is already set" must mean *one of
  the five client-facing codes*; treating any string as already-declared makes the classifier
  unreachable in the real pipeline, which is what happened — every board-game rejection reached the
  app as a 500, and the client contract reads that as "retry with the same key", i.e. an unbreakable
  loop. A unit test that feeds a code-less error proves nothing about that path: pin the
  Apollo-shaped input.

- **Money, stock and document mutations carry `idempotencyKey`.** It is required wherever the
  service uses it. It is nullable only on the remaining `action`-dispatched multiplexers, whose
  actions do not agree on whether they need one — `bmsPosDeposit`, `bmsPosExpense`, `bmsPosPark` and
  `bmsPosShift` are still in that shape. Splitting one of them is what makes its key required.
- **Superseded fields are `@deprecated` and kept.** The eight action multiplexers that were split
  still exist and still work; the 32 named mutations inject a fixed action and delegate to the same
  compatibility resolver, so there is one service call, one PIN/RBAC check, one audit row and one
  transaction — never a copied code path. Do not remove an operation while a caller may still exist;
  some browser and native business callers have not migrated.
- **Errors and business rejections are different channels.** Every client-facing GraphQL error
  carries `extensions.code` from one set (`UNAUTHENTICATED`, `FORBIDDEN`, `BAD_USER_INPUT`,
  `NOT_FOUND`, `CONFLICT`, `INTERNAL_SERVER_ERROR`) assigned in `mobileErrorContract.ts` and
  back-filled by the route's `formatError`. A business outcome the operator must read
  (`PAYMENT_MISMATCH`, `SHIFT_NOT_OPEN`, `OUT_OF_STOCK`, `SOLD_OUT_TODAY`, `IDEMPOTENCY_CONFLICT`,
  pharmacy policy statuses) stays in `data.<operation>.status` — promoting one to a thrown error
  breaks the client's retry/re-auth/operator-action split and is a regression, not a tidy-up.
- **A spent idempotency key is `CONFLICT`, never `INTERNAL_SERVER_ERROR`.** A service that finds the
  key already bound to a different request hash throws `IdempotencyConflictError`
  (`lib/bms/idempotencyErrors.ts`) and the route's `formatError` classifies it, so one leaf class
  covers every throw site in `inventoryIdempotency.ts` and `boardGameCafe.ts` instead of a wrapper
  list each new mutation can forget to join. The code matters because the documented client action
  for `INTERNAL_SERVER_ERROR` is "retry with the exact same key": for this case that is an infinite
  loop the operator cannot leave. The mirror rule on the client is that a key survives *only* an
  unknown outcome — every client-facing code is decided before anything is written, so the next
  attempt is a new intent and mints a new key.
- **A named operation existing does not prove parity with the REST route it shadows.** There is no
  fixture-driven REST-versus-GraphQL response-shape suite yet, so moving a caller is still blocked on
  writing one. `mobile-transport-compat-contract` only proves the REST routes still exist and still
  authenticate.
- **A type resolver only runs if `graphql/resolvers.ts` lists it.** `rawResolvers` names module type
  resolvers by hand; an exported `BmsDashboard.couponSummary` mask, tracking-event mapping and
  parked-cart normaliser compiled and passed unit tests for months without ever running.
  `graphql-type-resolver-wiring-contract` builds the real schema and requires a resolve function on
  every field of every exported type resolver.
- **A branch-scoped write checks the actor's branch, not only the tenant.** `bmsAdjustStock` and
  `bmsSetReorderPoint` call `userCanAccessLocation` (`stock-adjust-branch-scope-contract`); stock
  counts (REST and GraphQL) still do not — open follow-up in
  [system-recheck-2026-11-24.md](architecture/system-recheck-2026-11-24.md).

## Observability (`/admin/system-health`)

Operational logging is a separate evidence path: redact metadata and free text before stdout,
Postgres or alerts; never log GraphQL argument values. Client log submissions must bind actor and
tenant from live server identity, be bounded, and never trigger a server-failure Slack alert.
Deleting system logs requires platform authority, explicit confirmation and a same-transaction
deletion record. Daily AI triage treats log content as untrusted data and sends only redacted,
bounded fields to the model.

Platform-admin-only page (`requirePlatformAdminPage()` in its own `layout.tsx`, same gate as
`/admin/env`) that answers "how is the system doing right now" in one place instead of across four.
It is **read-only** — it must never gain a button that writes, restarts, or mutates anything.

`lib/bms/systemHealth.ts` is a **composition layer, not a new subsystem**. Two rules for extending it:

- Reuse the existing service if one exists (`listAiProviderHealth()`, `listLatestJobRunPerJob()`,
  `listOperationSchedules()` are consumed as-is). Only add a query here when the read genuinely does
  not exist yet — today that means Postgres/Redis vitals, the cross-tenant view of Channel Health
  (`channelHealth.ts` is tenant-scoped only), and `bms_failure_incidents` (which had no list page at
  all, only bell/Slack notifications).
- Every read returns `{ok:false, error}` instead of throwing. Migrations `7.36`/`7.55` are not applied
  everywhere, and one missing table must degrade to a single warning card, not a 500 on the whole page.

A page that reads data on the server calls `requirePlatformAdminPage()` itself, before the first read. The layout gate is not
enough, because Next renders the page beside its layout (`system-health-boundary-contract`).

The running commit (`lib/bms/serverVersions.ts`) is for platform admins only: never pass it through a shared layout. The account menu's
About BMS POS+ dialog asks the protected `bmsServerRelease` and `bmsServerAbout` queries when it opens. It tells a tab left open across a
deploy by build time, not by commit, because the browser bundle is public; `next.config.js` hands one time to every build worker. Its
copied text must name no person, shop or address. `ws` reports its own through Redis (`packages/realtime/src/serviceRelease.ts`), and the card must not claim "latest". Keep `node` as the first process
of the `ws` image; under `npm run` the stop signal never arrives.

What it does **not** answer yet, so don't assume it does:

- **Which SQL query is slow.** That needs `pg_stat_statements`, which is preloaded in
  `docker-compose.yml` but requires a Postgres restart plus `CREATE EXTENSION` per database before any
  data exists. Until both are done there is no slow-query card.
- **REST route latency/errors outside `withRouteErrorLog()`.** Wrapped REST handlers are now
  instrumented with a static `rest:METHOD:/api/...` label. Next App Router still has no central
  handler hook, so routes that do not use the wrapper are absent. Timing ends when the handler
  returns a `Response`; streamed body transfer and client network time are not included.
- **CPU/memory of the container.** Deliberately skipped: reading it would mean giving the app access
  to the Docker socket, which is a real privilege escalation surface. That is a decision to take
  explicitly, not a feature to add quietly.

Rank operations by _total_ time (calls × avg), not p95 — a fast query called constantly usually costs
the database more than a slow one called rarely. The table defaults to that sort for this reason.

Full history/rationale, including the percentile-math test approach and what still isn't verified in a
live browser: § System Health + request metrics in [CLAUDE.local.md](../CLAUDE.local.md).

## i18n coverage (what "bilingual" actually means today)

**Admin audit (2026-11-12, supersedes the historical percentages below):** The shared dictionaries
contain **113 namespaces / 9,542 string leaves per language**, including **1,454 `admin_ui` keys**.
The sidebar account menu offers Thai/English on desktop and in the mobile drawer, using the
existing cookie and router refresh without signing out or clearing forms. Back-office branch/device setup, POS readiness, stock counts/transfers, receivables, commission,
product packs/labels, pharmacy review chrome, diagnostics, roles, files, logs, posts and scheduler
chrome now use Thai/English operator copy. Remaining English headings on previously bilingual
pages were included. `useUiText()` is a facade over the existing `useI18n()`/`getMessage()` dictionary,
not another translation store. Pass its translator into pure format/label helpers; never freeze
translated arrays at module initialization. UI dates use the selected locale; Thai Dayjs names are
registered for Ant Design's per-picker locale. Stored timestamps, tax calculations, workflow
identifiers and payload values do not change with language. Paired bank/province names select the
existing English name when available. The shared page-error boundary is bilingual too. The playground stock preview also reads the
current bounded product connection (`items`/`total`), with a bilingual partial-list notice.
The follow-up recheck covers comment relative times, loyalty month names, order timeline labels,
delivery-attempt statuses and pharmacy queue/case status filters; unknown status codes retain their
original value. UI labels never rewrite stored statuses or clinical evidence.
The dictionary-content pass also replaces 84 English-only values in the Thai dictionary (actions,
headings, workflow tabs and diagnostics); key parity alone does not verify a translation's content.

`admin-client-i18n-contract` scans 205 admin/shared UI files and rejects new unreviewed Thai literals
or English UI labels. Its exact-source exception inventory documents customer-message templates,
Thai input/parsing examples, CRM values, official printed tax text, brands and protocol identifiers.
It does not translate data returned by servers, clinical guidance, arbitrary logs, customer text or
OS dialogs. Runtime-built labels still need targeted review. `i18n-keys-contract` parses both quote
styles for literal `t()`/`uiText()` calls and checks full recursive dictionary parity plus `admin_ui`
placeholder parity. A translated shell is not evidence that every possible server error or every
native hardware dialog has been localized. Keep new operator copy in the shared dictionary.

**POS operator language (2026-11-12):** Mobile and Desktop now select `th`/`en` independently of
receipt language. Explicit authored copy is paired in `apps/web/i18n/pos-client.json` and translated
by the pure `posClient.ts` helper (shared with React Native); this extends the shared i18n directory,
not the dead `lib/i18n.ts`. Web POS wraps the existing `I18nProvider`, persists its cookie and syncs
with Desktop's origin-checked language IPC. Mobile keeps a separate Keychain preference, while the
shell keeps a validated `userData/language.json` and its dependency-free `renderer/locale.cjs`.
Switch in place: never reload/remount the register, clear cashier/cart/tender/pending keys, or touch
pairing to change language. Do not translate arbitrary server/user data, clinical guidance or receipt
payloads with the operator catalog. A failed preference write must not block selling. The
`pos-client-i18n-contract` checks explicit call coverage, placeholders and payment outcome parity;
Mobile and Desktop have their own persistence tests, including rapid selection and stale-save failures.
Customer and queue displays follow the register through a same-origin language-only BroadcastChannel
(handshake plus changes); do not grant these utility windows new credential IPC. Board-game controls,
queue layout/audio labels and camera/printer validation use the same operator catalog. Queue speech
and official tax-document copy retain their own language policy. Native hardware/OS dialogs are separate QA.

There are **four i18n mechanisms in this codebase; treat the first three as real, the fourth as dead**:

- **`apps/web/i18n/` + `apps/web/lib/i18nContext.tsx`** (`I18nProvider`/`useI18n()`) — the main shared
  dictionary. `app/layout.tsx` reads a `lang` cookie server-side (default `"th"`) and passes it into
  `ClientProviders.tsx`'s `I18nProvider`, which wraps the whole app including admin. As of 2026-09-24
  the dictionaries in `apps/web/i18n/{th,en}.ts` hold **84 namespaces / 5,662 leaf keys per language**,
  at exact th↔en parity — the latest +13 cover the Restaurant POS incoming-order bell, action banner,
  intake status and provider-manual guidance; the recent +3 cover provider-issued POS payment-QR configuration guidance;
  recent preceding milestones include +2 for board-game fake-data guidance/summary and +24 for board-game time alerts, member lookup and opt-in public
  nearby-store discovery; the earlier +6 are the global order-action and Inbox alert controls; the earlier +415
  are the complete bilingual restaurant POS surface in the
  new `pos_restaurant` namespace; `pos-restaurant-i18n-contract` now refuses hardcoded Thai UI copy
  there while excluding the shared baht symbol and Thai product-name matcher regexes. The earlier +16
  were the bilingual shop-archetype labels and the two
  store-archetype lock labels, while the preceding +7 are the store-profile receipt-language labels;
  the rest came from the public-page pass and admin batches 1–17 (one `admin_*` namespace per page or
  page group, e.g. `admin_login`,
  `admin_billing`, `admin_products`, `admin_pharmacy_queue`, `admin_followup_queue`, `admin_audit`).
  **Always grep the actual file for the current list** — this doc's counts are a snapshot, not a live
  value, and have been wrong before. This is what a per-user language preference (see CLAUDE.md's
  "Per-user language preference") actually switches.
- **`apps/web/lib/static-page-i18n.ts`**'s `resolveBilingual()` — a page-local pattern, each page
  hand-rolling its own `{ en: T, th: T }` content object read via `resolveBilingual(CONTENT, lang)`.
  Used by the static/legal pages (`terms`, `privacy`, `pdpa`, `license`, `open-source`, `donate`,
  `roadmap`) plus `/support`, `/help`, and `/demo` (added 2026-08 — `/demo` additionally needed its
  keyword-based intent matcher extended to recognize both languages, since it's an interactive
  simulated chat, not static prose, and the customer's raw typed/starter text drives its logic
  regardless of UI language). Reach for this pattern for any new prose-heavy public page; it is _not_
  a shared dictionary, so don't expect keys to be visible to other pages.
- **Inline `lang === "en" ? {...} : {...}"` ternary** — functionally identical to `resolveBilingual()`
  but not routed through the shared helper. Used by the public product storefront
  (`app/(main)/shop/**`, all 8 files: `ShopDirectoryView.tsx`, `PublicProductCard.tsx`,
  `ShopLandingView.tsx`, `ShopProductsView.tsx`, `PublicProductView.tsx`, and the 3 route `page.tsx`
  metadata builders) and `/checkout`'s layout metadata. Fine as-is; prefer `resolveBilingual()` for
  _new_ pages so there's one less pattern to remember, but don't "fix" these into it — they work.
- **`apps/web/lib/i18n.ts` + `lib/useTranslation.ts` + `apps/web/locales/`** — dead code. `grep` for
  `useTranslation(` outside its own definition returns zero hits anywhere in the app. Do not extend
  this; if you're touching it, delete it instead.

**Historical coverage, as of 2026-08 (superseded by the admin audit above)**: every public marketing/legal page, every auth form (login/register/
forgot/reset/verify-email — verify-email is now fully migrated, not partial), `/checkout`, the public
product storefront (`/shop/**`), and a long tail of previously-Thai-only public utility pages —
`/shop-signup`, `/settings` (the reachable Profile & Account/Security/My Posts/My Bookmarks panels;
its dead `UsersPanel`/`Files`/`Logs` sub-views, reachable only by manually setting React state since
their menu entries are commented out, were left English-only on purpose — not worth wiring dead UI),
`/search`, `/blocked`, `/notification`, `/chat` (the chat page itself is a ~3000-line legacy
English-only community feature; only 2 genuinely leaked Thai strings — a delete-confirm dialog and a
"typing…" indicator — needed fixing), `/coupon/wallet` (a public bearer-link page with no client
session, so it reads the `lang` cookie server-side via `getMessage()` rather than `useI18n()`),
`/help`, and `/demo`. **The admin app is ~62% converted as of 2026-08-13** (it was ~13% when this
paragraph was first written; batches 1–17 landed since) — of 78 `.tsx` files under
`apps/web/app/(admin)/admin/**`, **48** now carry a bilingual mechanism (`useI18n()`, or
`resolveBilingual()` for the two prose-heavy pages `admin/manual` and `admin/architecture`), and the
nav shell (`AdminSidebar.tsx`, `AdminLayoutClient.tsx`) and `admin/login/page.tsx` are converted too —
those are no longer the gap this paragraph used to flag. The remaining **30** files split into two
groups, neither of which is a Thai leak: trivial `layout.tsx`/`loading.tsx` guards with no user-visible
copy, and the **English-only legacy platform-admin pages** — `admin/roles`, `admin/logs` (×3),
`admin/files`, `admin/posts` + `admin/post/**`, `admin/operations-schedule`, `admin/dev/sql-console`.
Those predate BMS, contain no Thai at all, and would need translating _into_ Thai rather than out of
it. **2026-08-25 correction**: "converted" for `AdminSidebar.tsx` had meant the group _labels_
(`t('admin.group_shop')`, `t('admin.group_pharmacy')`, …) — the ~18 child menu item labels inside the
Store and Pharmacy submenus (`'Products'`, `'Orders'`, `'Pharmacy Intake Lab'`, etc., plus the
`pharmacyQueueLink()` badge label) were still plain English string literals passed straight to
`link()`, invisible to `t()`-based audits because they were never `t()` calls at all. Fixed by adding
18 new `admin.menu_*` keys to both dictionaries and wiring the literals to `t()`.
**2026-09-03 update**: those keys are gone. The menu moved to `lib/bms/adminNavigation.ts`, whose
entries carry a `labelKey` in the new `admin_nav` namespace, so all 40 `admin.menu_*`/`admin.group_*`
keys became dead and were deleted rather than left as a second copy of every menu name. ⚠️ Labels are
now read as `t(item.labelKey)` — a _variable_ — so the literal-scanning audit described in this
paragraph cannot see them at all; `scripts/admin-navigation-contract.test.mts` resolves every
`labelKey` and section label against both dictionaries instead, and that is the check to keep. Verified 2026-08-23
by dictionary audit (before the shop-archetype label pass): `i18n/th.ts` and `i18n/en.ts` were at exact key parity
(3,802 = 3,802 across 69 namespaces) and every `t("ns.key")` call site in `app`/`components`/`lib`
resolved to a real key — so there were **zero** raw-key-rendering bugs of the kind commit `5832eb23`
fixed, but that audit method can't catch labels that were never routed through `t()` in the first
place. Non-`t()` hardcoded strings need a separate sweep (`grep` for quoted English literals passed
as a `link()`/menu-item label argument) — re-run that audit rather than trusting these numbers; the
useful one-liners are
`grep -rl "useI18n\|resolveBilingual" apps/web/app/\(admin\)` for the file list, plus a script that
flattens both dictionaries and diffs the key sets against the `t()` calls in the tree. **Deliberately still
Thai-only, not a gap to silently fix**:
`/live-dashboard` (still mock-data-only; its copy will likely be reworked once wired to real queries,
so translating now is wasted effort — see CLAUDE.md's "Live Dashboard" section). **English-only by
age, not a Thai leak**: the legacy pre-BMS community pages `/my/profile`,
`/profile/[id]` — never localized either direction, out of scope. **Thai that a grep will flag but that
must NOT be "fixed"**: customer-facing brand-voice copy (the Inbox suggested-reply templates, the
restock notification body) stays Thai regardless of the staff member's UI language, same rule as
`applyGenderParticle()`; regexes that match a _customer's_ raw typed Thai (`/สลิป|โอน|ชำระ/` in
`admin/inbox/page.tsx`) detect what a customer wrote, not UI copy; CRM tag **values**
(`ลูกค้าใหม่`/`ลูกค้าประจำ` in `admin/customers` and `admin/dashboard`) are stored data, not labels;
the Thai column headers in `admin/products/ImportModal.tsx` are the CSV/XLSX template's header-matching
map; `admin/playground`'s sample prompts are Thai test input for the Thai NLU pipeline; the `฿` suffix
is a currency symbol; and `admin/pharmacy-review-mockup`'s Thai is mock case data (only its chrome was
converted, on purpose). Separately, `components/AppLayout.tsx` has **zero importers anywhere in the
repo** — it is dead code carrying its own untranslated PDPA bar and app-download section; the live
footer/consent bar is `components/footer/AppFooter.tsx`, which is already bilingual via a page-local
`COPY.th/en`. Delete `AppLayout.tsx` rather than translating it. Generated report files
(`lib/bms/documentGenerator.ts`) have no language parameter and retain English labels regardless
of the viewer's language; PDF now embeds Sarabun for Thai data values. Translating report labels
still requires bilingual report builders across PDF, XLSX and CSV.

If you're asked to "make X bilingual," check which of the mechanisms above (if any) the file already
uses before adding translated strings — most _admin_ files use none, and adding real 2-language
support to the admin app is a from-scratch, many-file effort (extract strings into new dictionary
namespaces, not just add keys to existing ones), not a small addition to what's already there. Before
trusting any specific file/namespace/line claim in this section, verify it against the current code —
this section gets updated per-pass, not continuously, so treat counts as "true as of the date given,"
not as live. The DB-backed email template system (`getLatestEmailTemplate(key, locale)`, real
`th`/`en` rows with genuinely distinct translated copy, `en`-fallback if a locale is missing) is the
one subsystem that's already done well and needs no rework — model any future per-locale content
store on it, not on the admin UI's current state.

**Per-user preference pattern** (theme, language — reuse this shape for any future one): store it as
a plain `NOT NULL` column on `users` with a `CHECK` constraint and a sane default; expose it on both
`bmsMe`/`User` (GraphQL) and accept it on `MeInput`; whitelist-validate the incoming value inside
`updateMe` before it reaches the `UPDATE` (do not rely on the DB `CHECK` alone — the resolver must
reject bad values so a bad request never round-trips to a constraint-violation error); re-read it
fresh from Postgres in `/api/auth/me`'s `withUserPreferences()` rather than signing it into the JWT,
so a change on one device shows up on others without waiting for token expiry; and sync it onto the
device in `SessionLayer.tsx` only when it actually differs from the current local value (compare
before writing, or you risk redundant renders/loops). Theme applies purely client-side
(`lib/theme.ts`'s cookie+localStorage+DOM class, no server round-trip needed); language is read
server-side to pick a dictionary, so applying a change requires `router.refresh()` after writing the
`lang` cookie (`lib/lang.ts`), not just a client-side toggle — check which category a new preference
falls into before copying one pattern verbatim.

## Frontend and CSS Modules

- **antd v5 static APIs need the React 19 render hook.** `message.*`, `notification.*` and
  `Modal.confirm/info/warning/error/success` mount through rc-util, which finds neither
  `createRoot` nor `render` on React 19's main `react-dom` export and silently renders nothing.
  `lib/antdReact19Render.ts` registers antd's `unstableSetRender` with `react-dom/client`; it must
  stay the first import of `app/ClientProviders.tsx` (`antd-react19-render-contract`). A page outside
  `ClientProviders` that uses these APIs must import it too.
- **Stored HTML in an iframe is sandboxed** (`sandbox=""` on every `srcDoc`,
  `stored-html-iframe-sandbox-contract`): a `srcDoc` document shares the admin origin;
  the document CSP is defense in depth and does not replace the sandbox. See
  [web document security headers](architecture/web-security-headers.md) for nonce,
  framing, and route-specific policy rules.
- **Share cards are built from the shop's own messages only.** The Inbox renders coupon/product
  cards for outbound messages; customer text stays text, and card links pass `safeStoredLinkUrl`.
- **A "today" on a shop screen is the Bangkok day** (`bangkokDateKey()` in `lib/date.ts`), never
  `toISOString().slice(0, 10)`.
- Keep public authentication routes synchronized with `isAuthPath()` in
  `apps/web/app/ClientProviders.tsx`. Public signup/login pages must not load the global session,
  chat, or notification wires unless they explicitly need them. `skipsSessionLayer()` in the same
  file is the wider gate that also covers non-auth public standalone routes such as `/checkout`; add
  new customer-facing pages there rather than widening `isAuthPath()`.
- The public checkout is a single responsive page on purpose. The wireframe in
  `docs/ui/customer-checkout-wireframe.md` is written as separate screens, but a multi-page flow
  loses the signed token in LINE/Messenger in-app browsers; keep each section's rules and acceptance
  criteria while rendering them in one page.
- Public marketing/auth surfaces are bilingual (`th`/`en`) and session-aware. If an admin session
  already exists, public CTAs should prefer "go to dashboard / manage store" over "sign up / log in"
  rather than presenting redundant entry points.
- A selector in `*.module.css` must contain at least one local class or ID. A selector made only
  from `:global(...)` fails Next.js compilation and can turn the route into a blank/500 page.
- When a CSS Module needs to target a global ancestor, combine it with a local class, for example
  `:global(.bms-auth-main):has(.page)`, or move a truly global rule to `app/globals.css`.
- Scope language-specific typography with the document language, such as
  `:global(html[lang="th"]) .heroTitle`; do not change English metrics to compensate for Thai
  stacked vowels and tone marks.
- After changing a route, layout, provider boundary, or CSS Module, open the exact route in the
  browser and verify that it compiles, renders, and remains usable at desktop and mobile widths.
- Large admin list pages must prefer server-backed search/filter arguments over client-only table
  filtering. Current patterns on Orders / Purchase / Payment / Shipping use debounced query-driven
  search so results stay correct even when the dataset exceeds the current page of rows.
- Product media is now a gallery, not just a single image. Preserve backward compatibility by
  keeping `bms_products.image_url` as the cover image while the full ordered gallery lives in
  `bms_product_images` and GraphQL `BmsProduct.images`.
- Inbox replies currently support a text body plus one attachment. Keep image/file/product sharing
  in the composer draft so staff can review before sending, and do not send `/admin/*` links to
  customers. Product links sent to customers must use the active-only public route
  `/shop/[tenantSlug]/products/[sku]`. The staff conversation may present saved text/image/file/
  public-product messages as different cards, but this presentation must not fork the underlying
  cross-channel `body + one attachment` payload contract.
- Customer 360 Quick Actions must reuse `createOrder()` for staff-created orders so price snapshots,
  CRM identity resolution, stock reservation, and rollback behavior stay identical to customer/AI
  orders. `bmsGenerateInvoice` is read-only and ephemeral; it must continue to use order-item price
  snapshots and must not create a parallel invoice source of truth.
- Bulk product import (`bmsImportProducts`, `lib/bms/productImport.ts`) must reuse the single-item
  `upsertProduct()` for the actual write and the shared `validateProductFields()` for validation, so
  quota, revision, and audit behavior stay identical to the manual product form. Preview
  (`commit:false`) and commit (`commit:true`) are the same mutation toggled by a flag — do not split
  preview into a separate query, and do not let the client's preview result be trusted as
  authoritative (the commit path re-validates server-side). Images are intentionally never imported.
- Shipping-address eligibility is a backend invariant, not only a disabled UI button. Both
  `shipOrder()` and `createShipment()` must reject `PACKING` orders without a CRM shipping address
  for LINE/Facebook/Instagram/Web/TikTok Chat. Only Lazada/Shopee are exempt because fulfillment
  addresses remain in Seller Center; TikTok in this codebase is chat commerce, not TikTok Shop.
- Profile editing should reuse the existing `bmsMe`, `updateMe`, and `uploadAvatar` flows rather
  than introducing parallel account-profile endpoints.
- Per-user UI theme (`users.theme_preference`, migration `7.50`) is read/written through `bmsMe`/
  `updateMe` like every other profile field, then applied to the browser via `lib/theme.ts`'s
  `getThemeMode()`/`setThemeMode()` — do not write the theme cookie/localStorage directly from a
  page component. `SessionLayer.tsx` is the one place that syncs a freshly loaded session's
  `themePreference` onto the local theme; `ThemeToggle` is the one place that pushes a manual toggle
  back to the server. Public/signed-out pages have no account to sync to and keep using the
  pre-existing local-only fallback.
- Inbox's `bmsConversations`/`bmsConversation` GraphQL fields take bounded `limit`/`messageLimit`/
  `eventLimit`/`noteLimit` arguments (`lib/bms/inbox.ts`, migration
  `7.51__bms_inbox_read_path_indexes.sql`). Do not reintroduce an unbounded read on either the list
  or the detail view — a busy tenant's conversation history is unbounded by nature.
- Thai polite particles in staff-facing text: an admin's own particle (ครับ vs ค่ะ) comes from
  `users.gender` (`'male'` → ครับ, `'female'`/null → ค่ะ), carried through `bmsMe.gender`. The Inbox
  "AI แนะนำคำตอบ" templates convert via `applyGenderParticle()` in the inbox page. This is only for
  text the admin sends as themselves — the customer-facing AI brand voice (`lib/bms/pipeline.ts`,
  `ai.ts`) stays ค่ะ and is not tied to any one admin's gender.
- Grid columns in shared chrome must be able to shrink. `.jachoei-header-shell` in
  `components/HeaderBar.tsx` uses `minmax(0, 1fr)` for its centre column because that column is
  **empty while signed in** (header search is disabled via `SHOW_HEADER_SEARCH`, and the product nav
  only renders for signed-out visitors). It previously reserved a hard `minmax(500px, 1fr)`, so
  adding one more right-hand quick-action button pushed the right column past the viewport, gave the
  whole document a horizontal scrollbar, and clipped the last header button on **every** page. When
  adding a header action, re-check the total width of `.jachoei-header-right` and prefer collapsing a
  label to an icon (with `Tooltip` + `aria-label`) over letting the row grow.
- A page-level `<style>{...}</style>` block in a client component is plain CSS, not a CSS Module and
  not styled-jsx. `:global(...)` inside it is invalid and silently dropped — target third-party
  classes (e.g. `.ant-alert-description`) with ordinary descendant selectors instead.
- Screens whose only purpose is watching numbers (currently `/live-dashboard`) must keep the primary
  figures reachable without scrolling on a phone. Wide children — channel strips, tables — scroll
  inside their own `overflow-x: auto` container; they must never widen the document. Explanatory
  banners get trimmed on small screens rather than pushing the data below the fold.
- When a comparison chart draws two series, normalise every series against one shared maximum.
  Scaling each line by its own maximum makes both peak at the same height and silently destroys the
  comparison the chart exists to show.
- Placeholder figures on an operator-facing screen must be unmistakable and self-documenting: a
  standing banner, a per-figure "ตัวอย่าง" tag explaining why, and a `// TODO(real):` comment naming
  the query that will replace it. Distinguish "not wired yet" (the data exists — e.g.
  `bmsOperationalAlerts`, `bmsSalesSummary().byChannel`) from "no data source exists" (live-stream
  viewers/comments/conversion, which need per-platform Live API work); never let the second kind
  imply the shop can already see it. A `?demo=1`-style bypass of the permission gate is acceptable
  only while a page has no real data to expose, and must be revisited when queries are connected.
- The Docker development stack owns its own `apps/web/.next` and `apps/web/node_modules` volumes.
  Do not remove those volume mounts or share the same Next.js output directory between host and
  container dev servers; mixed manifests cause App Router `clientModules` failures across routes.


### Restaurant costing extension (10.67–10.69)

The what-if price/menu calculators remain read-only. A separate explicit preview/confirm publication
workflow reuses shared pack/promotion writers and records append-only history and audit in one tenant
transaction. Require product.edit + report.view, access to the affected branch (unrestricted for global prices), VAT agreement and a current
fingerprint. Mixed-menu publication requires its own preview/confirmation and product activation permission; it creates a pinned recipe SKU through shared catalog/recipe services.

Moving weighted-average valuation is per SKU/variant/branch, never current-catalog historical backfill.
Physical movements and their cost evidence commit atomically. Original-consumption return and transfer
cost allocation must conserve the final micro-baht; report partial-return allocation conserves satang.
Opening values require inventory.count.apply + report.view, evidence and quantity/version confirmation.
Unknown financial/valuation evidence remains unknown. Reconcile POS credit notes only through a unique,
validated tenant/order return with matching monetary/VAT snapshot; payment refunds never reduce sales twice.

10.70: valuation browsing must be server-paged/searchable. Planners explicitly select catalog or an
authorized branch weighted average, never fallback when stock value is unknown. Unsold active recipes
are NO_SALES, not an invalidation of sold menus. Promotion scope (variant/branch/surface/time) must be
preserved from publication through POS previews, settlement and immutable return snapshots.

10.71–10.72: base/pack branch overrides are authoritative in catalog, scan and settlement, and returns
use frozen sale prices. A branch override changes price only, never pack quantity. Scheduled offers
use half-open non-overlapping windows per SKU/branch; publication preserves the current offer until
the boundary, then the next rule applies without a scheduler. No time-window overlap or implicit
stacking. Menu net profit allocates reviewed actual expenses and stock adjustments only after a
human confirms a method/reason, preserves cents, and reconciles through an explicit non-menu revenue
bucket. It is not complete if actual costs are unknown. Changed evidence invalidates the confirmation.
All sources are read in one tenant transaction. Bundle publication composes shared product, recipe
and readiness services in one transaction, requires product.edit + product.delete + report.view,
and never creates opening valuation or modifies existing SKUs.

10.116: a future branch BASE/PACK price window supersedes the current branch price only in its
half-open interval. It never changes pack quantity or historical sale snapshots. Overlap is denied
by the database; cancellation requires product.edit, branch scope, explicit confirmation and an
audit in the same transaction. Until the migration is installed, `branchPrice()` reads existing
branch overrides only; scheduled windows remain unavailable. Apply the migration before publishing
or cancelling a window. Catalog price ranges, branch product cards, stock checks, POS scans and
settlement must all show the active window price for the same branch and instant.

## Restaurant opening and campaign planning (`10.173`)

- Opening scenarios are planning evidence. Keep plan, branch, scenario title, normalized input,
  currency, projection and version history in the `restaurantLaunchPlans` service; never write a
  projection to orders, stock, payment, expenses, tax, ledger or actual-profit reports.
- Resolve tenant and actor from authenticated server context. Require `product.view` + `report.view`
  to read/preview and `product.edit` + `report.view` to save. Validate active branch and the caller's
  allowed locations in the service. Tenant writes use `beginTenantTx()` with `editorId`; a save needs
  explicit confirmation, expected version, UUID request id, idempotent replay and same-transaction
  `restaurant.launch_plan_saved` audit.
- `bms_restaurant_launch_scenario_versions` is append-only. Store the normalized input and the
  server-calculated result together. Use exact minor-unit arithmetic, preserve null as unknown, and
  require the user to affirm reviewed cost categories before an incomplete estimate can be marked
  complete. Do not infer zero, branch attribution or sales growth.
- Reuse recipe costing, Price Plan, actual Menu Engineering, promotion, coupon, CRM and loyalty
  services. Workbook export re-runs recipe Price Plan on the server, scopes weighted-average reads
  by branch, and emits no PII. Never publish a planned price/coupon/promotion from the workbook or
  planning page.
- Retention campaign segments and loyalty-tier filters select existing CRM/loyalty rows. Coupon and
  product-promotion references are tenant-validated plan metadata, never create/update/assign those
  records. Recheck target tier and references at approval and immediately before provider calls.
  Actual sends stay LINE-only, require `LINE` in the planned channels, and require verified marketing
  consent, existing staff approval and explicit confirmation; planned channels do not imply
  integration. Campaign outcome statistics are
  observed evidence, not causal attribution.
- Storefront brand color must be validated as `#RRGGBB` by the profile service and migration. SOP,
  acknowledgement, training and evaluation remain distinct; no record certifies food safety or
  staff competence.
- Migration `10.173` must be applied before Web code that reads/writes its columns/tables. Source
  tests are not production migration evidence. Update `docs/business/restaurant-launch-planning.md`,
  the restaurant readiness page and `docs/feature-inventory.md` in the same change.

# Clinic outpatient pilot (`10.141`–`10.143`)

The clinic pilot is tenant allowlisted and one-active-branch only. Patient UUID/HN, contacts,
encounters, signed notes and attachments stay in `bms_clinic_*`; CRM merge and AI tools never
gain chart access. Clinical reads need an active clinic clinician/care-team role beyond RBAC;
Administrator/platform-admin alone is insufficient. Emergency access is clinician-only,
reasoned, 15-minute and audited. `10.143` lets the clinician revoke their own active grant;
the tenant transaction records actor/time and shortens `expires_at`, so older app code cannot
reopen a revoked grant during rollback. Appointment reschedules retain a transaction-scoped request key
(`10.142`): replaying an old request must not undo a newer move. Signed notes and attachments are
immutable. The appointment list is capped at 500 and must surface `truncated`; its calendar counts
are hidden when incomplete, while database exclusion constraints still reject overlapping bookings.
A medication plan
is a note, never dispensing or stock movement. Charge sheets may create an ordinary order only
for reviewed NON_STOCK/VAT-N catalog services and must roll back if the server order amount differs.
Closed clinic orders require reconciliation; a retry must not report a cancelled or returned order
as an active replay or create a replacement automatically.
The cashier's signed-encounter worklist contains patient identity and billing state only, no
clinical notes; its access and the charge-sheet read need `clinic.billing.manage` and an active
CASHIER role. A CLINICIAN role alone does not read the charge sheet. CHECK_IN, CANCEL and NO_SHOW
retries that find their own resulting status return without another write or audit; a different
terminal status remains a conflict. Bootstrap accepts any clinic permission but never grants chart
access by itself.
The feature flag defaults off and does not establish clinical, privacy or tax release approval.
