# API Surface

## Community accounts and live display

The public sign-in page uses `loginUser` and validates its local return path. The admin sign-in
flow is separate. Community notifications use the authenticated author ID.

Community posts are closed (2026-12-29, `lib/bms/communityPosts.ts`). The post, comment and bookmark
fields stay in the schema as `@deprecated` for released clients: reads answer empty and writes fail
with `COMMUNITY_POSTS_CLOSED`. `globalSearch` returns users only, `scamPhonesDelta` is empty, and the
other phone lists leave out a number known only from a post; numbers that users reported stay.
The rows are kept in the database.

The live display at `/live-dashboard` explicitly requests the admin session for its permission
and data queries. The GraphQL route verifies that session and each resolver enforces its own
permissions. Demo mode makes no live dashboard queries.

## Work assistant confirmations

The full page and the drawer render nested proposal arguments and check the business result
returned by the selected mutation. A rejected payment or failed transfer keeps the proposal
available for review. A successful stock transfer proposal creates a draft. Stock moves only
in the subsequent branch workflow.

## Order-source summary (`10.152`)

`bmsOrders(originKind: BmsOrderOriginKind, search, status, locationId, limit, offset)` returns
`channel` and `originKind` separately. The origin filter/search runs in the tenant-scoped SQL
before pagination and retains the authenticated user's allowed-branch restriction and `order.view`
permission. Search can match a Kiosk request code only through an accepted immutable check-item
link, under the same tenant and branch query; this also runs before pagination. `bmsOrder.originKind`
rechecks branch access on a detail read. When the source migration
is absent, the summary is `UNKNOWN`; the API does not infer staff entry from `channel=pos`.
`kioskRequestCodes` comes only from accepted current order-item links and is not a public token.
The POS check read returns `sourceKind` and an optional short display of the Kiosk request code
for each line under device/branch scope. These fields are descriptive and do not change settlement,
payments, returns or tax. See [order-origin.md](../business/order-origin.md).

## Branch limits and request size (recheck 2026-12-23)

- A person limited to some branches sees and changes only payments and shipments of those branches, over REST, GraphQL and the AI
  tools (`lib/bms/recordBranch.ts`). A refused change answers 403 / `FORBIDDEN`; a refused single read answers nothing. A member-pass
  payment belongs to the whole shop and stays open to everyone with the permission.
- `POST /api/bms/order` accepts an optional `locationId`. Someone limited to one branch gets that branch; someone limited to several
  must choose one (400), and a branch outside the limit answers 403.
- `POST /api/bms/order/[id]/cancel` answers 409 with the reason when the order has a deposit, a paid bill or a finished shipment.
- Routes that read JSON before they know the caller (public pages, and POS routes that take the PIN from the body) accept 256 KB,
  four admin routes 1 MB. A larger body answers 413.

## Held order status emails (`10.181`)

`bmsHeldOrderEmails(limit)` (`order.view`) lists the order status emails that will not be sent again by
themselves, in the branches the caller may see. `bmsResendOrderStatusEmail(orderId, emailId, expectedAttempts,
confirmed)` (`order.cancel` and access to the order's branch) queues one again and returns `QUEUED`, `NOT_HELD`,
`EXPIRED` or `SUPERSEDED`. See [order.md](../business/order.md).

## Assisted customer Kiosk pilots (`10.144`–`10.156`)

`GET/POST /api/bms/restaurant-kiosk/[token]` serves the restaurant public identity/menu,
item detail, quote, proposal and status. `GET/POST /api/bms/retail-kiosk/[token]` is the separate
food/beverage counter menu, proposal and status route. Both take a bounded request body, apply
public rate limits, resolve the tenant and branch from the server-side URL binding, and return
no-store responses for proposal/status evidence. A request code is not a pickup number or a sale.

`GET/POST /api/bms/{restaurant,retail}-kiosk-device` uses a separate branch-bound device
credential for binding and maintenance PIN checks. The public URL, device credential, maintenance
PIN and cashier PIN confer different authority; the device route has no settlement action.
`GET/POST /api/pos/restaurant/kiosk` and `/api/pos/retail-kiosk` use the paired POS device for
branch-scoped reads. Their mutations additionally require an open shift, cashier PIN, branch
access and the action's permission. Restaurant acceptance creates the check and
kitchen round through the restaurant service; retail sale calls `recordPosSale()` with a stable
idempotency key. The guest cannot call either staff route. See the
[restaurant](../business/restaurant-kiosk-pilot-checklist.md) and
[counter](../business/retail-kiosk-pilot-checklist.md) pilot gates. Both remain No-Go for live
customers pending target-device, POS/receipt and rollout evidence.

## Outpatient clinic technical pilot

`GET/POST /api/bms/clinic` is a session-authenticated admin adapter. Actions cover bootstrap,
patient registration/search/read, appointment create/list/transition/reschedule, encounter
open/draft/sign/addendum/history, emergency access, a bounded signed-encounter cashier worklist,
charge sheet review/order creation and patient access history. Business actions have a clinic
permission and a separate active clinic staff check; tenant is derived from the session.
Reschedule requires a stable `requestKey`. A reused key with different target values returns
`REQUEST_KEY_CONFLICT`; a delayed retry cannot revert a later move (`10.142`).
`GET action=emergencyAccess` returns only the caller clinician's active expiry for one patient;
`POST action=revokeEmergencyAccess` requires `clinic.record.read`, active clinician role and explicit
confirmation. It revokes only the caller's grants for that patient; a repeat returns
`ALREADY_INACTIVE`. Apply `10.143` before this app version.
Appointment list returns `{ appointments, truncated }`; the server reads at most 501 rows and
returns 500, with `truncated=true` when the selected range is incomplete. Calendar counts must not
be treated as availability evidence in that state; overlap exclusion remains authoritative.
Bootstrap accepts any `clinic.*` permission so billing
staff can enter without clinical-record read access. Request bodies are capped at 32 KiB. The flag
`BMS_CLINIC_PILOT_TENANTS` is empty by default and all routes answer no-store.

`GET/POST /api/bms/clinic/attachments` streams at most 2 MiB of PDF/PNG/JPEG through a
clinic-only route that rechecks encounter assignment, care team and tenant on every access.
There is no public signed URL, generic `files` route or AI tool. See
[pilot scope](../business/clinic-pilot-technical-th.md) for financial and release limits.

> Entry point: [CLAUDE.md](../../CLAUDE.md) · Architecture overview: [system.md](system.md)

## Package capacity and pilot metrics (`10.75`)

Package capacity / pilot evidence (`10.75`): `bmsEntitlements` is admin-authenticated, accepts no
tenant/plan/version argument, and returns effective capacities with used/limit/source/canAdd plus
feature access. `bmsPublicPlans` adds max_branches/max_devices (max_channels already exists).
These fields are display information, not client authority. Resource upserts call the same central
admission service in their tenant transaction; existing adapters keep their RBAC/error contracts.
`bmsPackageMetrics(from: String!, to: String!)` requires DB-verified platform-admin authority,
validates a half-open interval up to 366 days, and returns separate Free SIGNUP/BASELINE cohorts,
distinct plan conversions, untracked cohort count and nullable AI attribution by tenant/shared/BYOK.
It never claims payment conversion, revenue or total operating cost. A missing 10.75 migration
returns available=false. The Tenants card refreshes a rolling 30-day window on demand.

## Customer answer evidence (`10.53`)

- `bmsAiAnswerEvidence(messageId: ID!): JSON`: bounded versioned QA projection for one AI message,
  including non-sampled turns. Requires `ai_quality.view`; server-derived tenant; inaccessible
  messages return null. Exact Q/A comes from existing Inbox rows, redacted for review. Unknown
  delivery remains UNKNOWN; no raw prompt, credentials, clinical evidence or signed URL export.
- `bmsAiAnswerEvidenceCoverage(days: Int = 30): JSON!`: clamps 1–90 days, same permission and tenant.
  Counts capture-time COMPLETE/PARTIAL/FAILED/NOT_CAPTURED across all AI OUT messages, not accuracy.
- `POST /api/bms/ai/evidence/purge-expired?afterTenant=<uuid>`: cron authority only; unset secret
  refuses access. Returns bounded batch counts and `nextTenant` until exhausted, with job history.
  The cursor does not grant tenant authority. Cloud daily and Retail Local six-hour scheduling
  use the same endpoint; never expose it through a tenant-authorized “run all shops” button.

## Mobile GraphQL primary API

### Pharmacy guidance editor

`bmsPharmacyGuidanceEditorContext` has no client arguments and requires `pharmacy.assessment.read`.
It derives tenant and actor from the session and returns recorded shop phone/business hours/address
plus a display-only `licensedPharmacist` hint. The preview renders these facts with the same pure
renderer used for customers. Unknown/malformed placeholders omit lines. The existing approval
mutation still requires `pharmacy.protocol.manage`, version matching and the transaction-locked
licence check from `10.47`; the UI hint never authorizes approval. No new AI tool or permission.

The template lifecycle (`10.45`, module `graphql/bmsPharmacy.ts`, page `/admin/pharmacy-guidance`):
`bmsPharmacyGuidanceTemplates` and `bmsPharmacyGuidanceDefaults` read with
`pharmacy.assessment.read`; `bmsSavePharmacyGuidanceDraft`, `bmsSeedPharmacyGuidanceDrafts`
(copies the built-in defaults in as this shop's own DRAFT rows), `bmsApprovePharmacyGuidance(id,
version)` and `bmsRetirePharmacyGuidance(id)` require `pharmacy.protocol.manage`. Approval
additionally requires the actor to be a licensed pharmacist, re-checked in the service with no
Administrator shortcut. Customers only ever receive an `APPROVED` row of their own shop.

### Pharmacist licence records (`10.111`)

`bmsPharmacyLicenseCandidates(search: String)` and `bmsSetPharmacistLicense(userId,
isLicensedPharmacist, licenseNo, confirmed: Boolean!)` (page `/admin/pharmacy-protocols/licenses`)
are gated by `requireAdministrator()` — an authenticated tenant `Administrator`, not a
`BMS_PERMISSIONS` entry. The candidate read is tenant-scoped, accepts a search of at most 100
characters and returns at most 50 users. The write requires `confirmed: true` and calls
`setPharmacistLicense()`, which uses the narrow `10.111` SECURITY DEFINER helper (transaction tenant +
same-tenant Administrator actor re-checked in the database) and commits the licence change with its
audit in one tenant transaction; a missing helper fails closed. The flag and number are
shop-recorded evidence, not a check against an external licence registry. In the same change,
protocol draft/submit/review/enable writes — and, since the earlier pet-supply recheck, Product
Policy draft/submit/review writes — moved their audit inside the service transaction (resolvers still
require `pharmacy.protocol.manage`); reviews hold the `10.47` licence-row lock through commit. No new
permission or AI tool.

### Emergency directory (`10.46`)

`bmsEmergencyFacilities(locationId)` and `bmsEmergencyFacilityLocations` read the Settings
directory/allowed branches. `bmsUpsertEmergencyFacility(input)` creates or updates;
`bmsDeactivateEmergencyFacility(id, confirmed:true)` soft-deactivates. Reads use the admin-scope
guard; the two writes require the shop Administrator or a verified platform admin
(`requireTenantSettingsAdministrator`, like other store-profile writes, since 2026-11-24 — before
that any admin-scope login could change the numbers customer emergency replies quote). No new
permission; server-derived tenant and authenticated actor.
The service checks both old/new branch scope, audits inside the tenant transaction and never deletes.
They are **not AI tools**. The customer pipeline reads active 24-hour entries via the bounded service,
not GraphQL, and never accepts a customer location or model-selected tenant.

The accepted mobile contract uses GraphQL queries and mutations over HTTPS for normal React Native,
Android, iOS, browser admin, and future POS workflows. Resolvers remain thin and call the same
`apps/web/lib/bms/*.ts` services as compatible REST routes. GraphQL WebSocket subscriptions carry
only scoped invalidations; clients refetch authoritative GraphQL snapshots after delivery.

Device-authenticated POS coverage is implemented for every normal `/api/pos/*` workflow. Binary
pharmacy evidence, shift-report export, and support diagnostics remain REST. The exact route
classification, authentication model, operation list, and rollout state are in
[mobile-graphql-ws-realtime.md](mobile-graphql-ws-realtime.md); native client wiring is in
[react-native-graphql-client.md](react-native-graphql-client.md).

## Cloud feature access

Cloud package feature reads (`10.74`): `bmsFeatureAccess` is admin-authenticated and resolves the
tenant from context, taking no tenant/plan arguments. Each entry returns `feature`, `minimumPlan`,
`allowed`, and `source` (`PLAN`, `LEGACY`, `EXISTING_WORK`, `RETAIL_LOCAL`, `LOCKED`). This is
entitlement only, never an RBAC grant. Public `BmsPlan.feature_keys` describes the package, not
the shop's grandfathered rights. Schedule creation and new Retention generation check entitlement
in the shared service; denials return GraphQL `FEATURE_NOT_INCLUDED`, not logout/401.

## Realtime subscriptions

Subscriptions run through `apps/ws` and Redis. They are not a mutation transport or source of truth.
Existing polling and focus reconciliation remain enabled. Admin and POS browsers obtain short-lived
tickets from `POST /api/bms/realtime/ticket`; tenant, location, user, device and permission scope are
derived by HTTP and cannot be selected in the subscription. Domain writes enqueue migration `9.71`
events in the transaction, and the client uses them only to refetch matching active queries.
`REALTIME_SUBSCRIPTIONS_ENABLED=0` is the query-only kill switch; per-domain flags permit staged
rollout. See the [realtime production audit](realtime-production-audit.md) and
[ADR 001](decisions/001-transactional-realtime-invalidation.md).

## Buffet costing (`10.178`)

- Admin GraphQL `bmsBuffet*` takes `input: JSON!` and returns `BmsBuffetResult { status field data }`. Reads need `buffet.view`;
  kitchen staff with only `buffet.record` can read rounds with money removed.
- Writes need `buffet.manage` or `buffet.record`; stock commands also need `stock.adjust`, price publication `product.edit`.
- `GET /api/bms/buffet/export?type=run|plan|report&format=xlsx|pdf&lang=th|en` needs `buffet.view`, plus `report.view` for runs and reports; `no-store`.
- POS: `GET /api/pos/restaurant/buffet?checkId=` (device token) and `POST /api/pos/restaurant/checks/[id]` with `action: "add_buffet"`
  (cashier PIN + permission). The server prices the lines and refuses a stale `expectedTotal`.

## Payroll, campaign attribution, planning baseline and templates (`10.174`, `10.175`)

**Payroll — GraphQL:**
- `bmsPayrollWorkspace(periodMonth, locationId)` needs `payroll.view`.
- `bmsPayroll*` mutations take `input: JSON!` and return `BmsPayrollResult { status data }`.
- Writes need `payroll.view` plus `payroll.manage`. Approving a rule set, approving a run and voiding
  a run need `payroll.approve`.
- The tenant and actor come from the session; branch scope comes from the user's allowed locations.

**Payroll — REST:**
- `GET /api/bms/payroll/runs/[id]/export?format=xlsx|pdf&lang=th|en` needs `payroll.view`.
- A run outside the caller's branches returns 404.
- Each export records an `ADMIN_PAYROLL_EXPORT` security event and is sent `no-store`.

**Campaigns:**
- `bmsRetentionCampaignAudience` accepts `audienceFilter: JSON`.
- The create-draft mutation accepts `audienceFilter` and `issueLinkedCoupon`.
- `bmsRetentionCampaignAttribution(campaignId)` needs `retention.view`.
- An invalid filter returns `BAD_USER_INPUT`.

**Planner:**
- `bmsRestaurantPlanningBaseline(fromDate, toDate)` needs `product.view` + `report.view`, is
  read-only, and refuses periods outside 7–366 days.
- `POST /api/bms/restaurant-planning/workbook` also accepts `format: "pdf"`.

**Templates:**
- `GET /api/bms/restaurant-templates/[id]?format=xlsx|pdf&lang=th|en` needs `report.view`.
- It serves a static FORM from the catalogue; live-workflow entries return 404.

## REST exceptions and compatibility

REST remains the permanent transport for file upload/download, generated exports, external
webhooks/payment callbacks, signed public checkout/restaurant-QR flows, cron/job triggers, and
diagnostic/stream-oriented endpoints. Existing `/api/pos/*` and admin compatibility routes stay
available while callers migrate and production telemetry is collected. A REST state change and its GraphQL
equivalent must call the same service and enqueue the same event; neither adapter may reimplement
business rules.

Two API layers exist side by side, both calling into the same `lib/bms/*.ts` services:

- **REST** (`apps/web/app/api/bms/*`) — channel webhooks (public, per-tenant), a couple of
  debug/curl-testable endpoints, and legacy per-status order-transition routes.
- **GraphQL** (`apps/web/graphql/bms*.ts`, wired into `graphql/resolvers.ts` + `graphql/typeDefs.ts`)
  — the primary API the admin UI (`/admin/*`) talks to.

## REST — channel webhooks

One route per channel, all shaped `POST /api/bms/{channel}/webhook/[tenantId]`:

| Channel | Route | Signature verification |
| --- | --- | --- |
| LINE | `line/webhook/[tenantId]` | `X-Line-Signature` (`verifyLineSignature`) |
| TikTok | `tiktok/webhook/[tenantId]` | HMAC-SHA256 hex header (`verifyHexHmacSignature`, constant time) |
| Facebook | `facebook/webhook/[tenantId]` | `X-Hub-Signature-256` (`verifyMetaSignature`) + `GET` challenge (verify token compared in constant time) |
| Instagram | `instagram/webhook/[tenantId]` | `X-Hub-Signature-256` (`verifyMetaSignature`) + `GET` challenge (verify token compared in constant time) |
| Web | `web/webhook/[tenantId]` | public bootstrap; signed tenant-bound `sessionId` for continuity, rate-limit + CORS; unsigned legacy IDs start fresh, invalid signed tokens return 401 |
| Shopee 🧪 | `shopee/webhook/[tenantId]` | placeholder HMAC via `verifyHexHmacSignature` — **not verified against real API docs** |
| Lazada 🧪 | `lazada/webhook/[tenantId]` | placeholder HMAC via `verifyHexHmacSignature` — **not verified against real API docs** |

Events with a stable platform id are atomically claimed in `bms_inbound_events` before
`runPipeline()`. Retries return success without repeating AI or writes. Web Chat accepts
`messageId` or `Idempotency-Key`; message text is intentionally never used as a dedup key.

Signatures and the Meta `GET` verify token are always compared in constant time through
`lib/bms/crypto.ts`; never compare a secret with `===`/`!==` (`webhook-signature-compare-contract`).

Details per channel: [../integrations/](../integrations/).

## REST — cron endpoints

Routes using `authorizeCronRequest()` require header `x-cron-secret` matching
`BMS_CRON_SECRET`; an unset secret fails closed with 503 and a wrong header returns 401. Exactly
one scheduler owner should call them: the opt-in Docker `scheduler` service (registry
`apps/web/scheduler/jobs.json`, 27 jobs: 17 every 15 minutes, 1 hourly, 9 daily) or the GitHub Action
`.github/workflows/bms-cron.yml` with repository variable `BMS_CRON_RUNNER=github` — see
[scheduler.md](scheduler.md). Other routes remain visible as ready-but-unscheduled on
`/admin/operations-schedule`.

- `POST /api/bms/tax-invoice-requests/send-pending` (`10.58`) — drains the tax-invoice email outbox
  (`runTaxRequestEmailQueue()`, `lib/bms/taxRequestEmail.ts`) inside `recordJobRun("tax-request-email")`.
  It is the recovery path for an issuance whose immediate send did not complete; a stale `SENDING`
  row becomes `UNKNOWN`, never an automatic resend. Scheduled every 15 minutes.
- `POST /api/bms/orders/status-emails/send-pending` (`10.181`) — sends order status emails that are still waiting
  (`runOrderStatusEmailQueue()`, `lib/bms/orderNotify.ts`), recorded as `order-status-email`. Each status change
  already tries once after its commit; this job does the retries. An interrupted or uncertain send becomes `UNKNOWN`
  and is never sent again. At most 50 messages per shop and about 20 seconds per run. Scheduled every 15 minutes.
- `POST /api/bms/menu-availability/reset` (`9.55`) — clears "sold out today" rows whose own
  `resets_at` has passed, recorded as `menu-availability-reset`. Scheduled every 15 minutes so each
  shop's own reset time and timezone are honoured.

- `POST /api/bms/meta/inbound/process` (`10.104`) — crash-recovery pass over the durable
  Facebook/Instagram `bms_channel_inbound_jobs` queue (`runMetaInboundBatch(50)`), recorded as
  `meta-inbound-process`. New messages are processed immediately by the webhook; this job reclaims a
  lease only before business effects start, and an uncertain job after `effects_started_at` becomes
  `DEAD` for review rather than being replayed. Scheduled every 15 minutes.
- `POST /api/bms/channels/sync-profiles` — refreshes bounded batches of cached Facebook and LINE
  customer profiles (`runFacebookProfileBackfill(20)` + `runLineProfileBackfill(20)`), recorded as
  `channel-profile-sync`. The cache on `bms_customer_identities` is display-only (the Facebook path
  never overwrites a staff-maintained CRM customer name), a failed read is retried later, and Inbox
  reads never call the provider. Scheduled every 15 minutes.

- `POST /api/bms/realtime/dispatch` — recovery/manual trigger for the same dispatcher used by the
  continuous web-process pump. It claims committed rows with `FOR UPDATE SKIP LOCKED`, publishes to
  Redis outside the claim transaction, then acknowledges or schedules a bounded retry.

- `POST /api/bms/orders/release-expired?minutes=30` — cancels `RESERVED` orders older than N
  minutes, releasing their stock reservation. `lib/bms/orders.ts` `releaseExpiredOrders()`.
- `POST /api/bms/channels/check-health` — flags channels with no inbound webhook event in
  `NO_EVENTS_THRESHOLD_DAYS` (3) days as `no_events`. `lib/bms/channelHealth.ts` `detectStaleChannels()`.
  Doesn't need to run more than daily — the threshold is in days, not minutes.
- `POST /api/bms/ai/check-health` — actively probes each shared AI provider/purpose combo and writes
  the result to `bms_ai_provider_health`. `lib/bms/aiConfig.ts` `testPlatformAiKey()`. Recommended
  hourly; DeepSeek/Qwen checks make a real (small-cost) request, not a bare ping.
- `POST /api/bms/reports/send-digest` — sends the DAILY/WEEKLY/MONTHLY sales digest (email/Slack/
  LINE) to every enabled tenant subscription whose scheduled hour/weekday/day-of-month matches now
  and whose current period hasn't already been sent. `lib/bms/reportDigest.ts` `runScheduledDigests()`.
  Idempotency comes from `last_period_key`, not cron frequency — safe to invoke hourly or more often
  without double-sending; recommended schedule is hourly. `bmsPublicPlans`/`bmsBillingInfo` plans carry
  `unavailable_feature_keys` and `BmsFeatureAccess` carries `available`: whether this deployment really delivers a
  feature (`BMS_REPORT_SCHEDULE_AVAILABLE`), separate from whether the plan includes it.
- `POST /api/bms/jobs/report-run` — lets a job that runs *outside* this app (currently only the
  `daily-log-triage` GitHub Action) record its own outcome into the same run-history table as the
  four endpoints above. Not itself a job to schedule — it's the write-back path for one.
- `POST /api/bms/shipping/sync-carriers` — polls active configured Flash/Kerry shipments whose
  tracking is at least 15 minutes stale, with a bounded batch/concurrency. Recommended every
  15 minutes; unavailable adapters are skipped.
- `POST /api/bms/jobs/etax` — drives one pass of the e-Tax submission queue
  (`processEtaxQueue()`, `lib/bms/etax/queue.ts`), gated off by default
  (`ETAX_ENABLED`/`bms_store_profile.etax_enabled`). **Inconsistent with every route above**: it
  authenticates with header `x-job-token` against `BMS_JOB_TOKEN`, not `x-cron-secret`/
  `BMS_CRON_SECRET`, and it does not call `recordJobRun()` — so it has no run history on
  `/admin/operations-schedule`. Known gap, not the pattern to copy into a new cron route.

Every scheduled-work endpoint above (2026-08) records each invocation into `bms_job_runs`
(migration `7.55__bms_job_runs.sql`, `lib/bms/jobRuns.ts` `recordJobRun()`/`recordExternalJobRun()`)
so `/admin/operations-schedule` (platform-admin only) can show real last-run status/history instead
of only the source-derived "what this job is supposed to do" text it showed before. A new cron route
should wrap its work in `recordJobRun(jobName, "cron", () => ...)` rather than skip it, or that job
silently has no run history on the ops page.

- `POST /api/bms/followups/run` — Follow-up Automation MVP core: schedules new jobs for idle
  conversations that match an enabled rule, then processes due jobs (re-checks stop conditions live,
  drafts an AI follow-up, sends it, logs the result). `lib/bms/followups.ts` `runDueFollowups()`.
  Scans every tenant when called with no argument (this cron path); the GraphQL "run now" mutation
  passes its own tenant id instead — see `bmsRunFollowupsNow` below. The route records each invocation
  into `bms_job_runs` under `followups`; per-message outcomes remain in `bms_followup_history`.

## REST — signed customer checkout

- `GET /api/bms/checkout?t=<token>` returns the tenant/order-scoped checkout projection.
- `PATCH /api/bms/checkout` saves explicit recipient/phone/address changes without clearing omitted
  CRM fields.
- `POST /api/bms/checkout/payment` validates the signed token, configured receiving method, order
  state, and slip image before recording a `PENDING` payment.
- `GET /api/public/thai-addresses?level=&provinceCode=&districtCode=` is a read-only, rate-limited
  public hierarchy lookup used by signed checkout and tax-request forms. It returns bounded active
  master codes/names/postcodes only; it accepts no tenant or customer identity.

These routes are intentionally public bearer-link endpoints, not admin APIs. The HMAC token binds
`tenantId`, `orderId`, and expiry; the browser cannot select a tenant, order total, or another
customer. Responses use `no-store`, the page uses `no-referrer`/`noindex`, and Lazada/Shopee writes
are rejected because Seller Center remains authoritative. Runtime signing uses
`BMS_CHECKOUT_SECRET` (all compose files inject it, defaulting to the deployment's `JWT_SECRET`);
production refuses to create or verify links when no secret is configured.

Public routes that catch errors (checkout `PATCH`, board-game booking request/read/cancel/payment,
nearby search) answer with `publicErrorMessage()` (`lib/publicErrorMessage.ts`): the service's own
customer-facing message, or the route fallback for PostgreSQL, Node system and JavaScript runtime
errors, so anonymous callers never see constraint, column or stack details.

## REST — tax reports and receipt-QR tax-invoice requests (`10.37`–`10.39`, `10.58`)

| Route | Guard | Purpose |
| --- | --- | --- |
| `GET /api/bms/reports/tax-print?reportType=&from=&to=[&locationId=]` | `authorizeAdminRoute("report.view")`, then `tax.document.view` (`VAT_SALES`) or `expense.view` (`VAT_PURCHASE`) and the actor's branch scope | Printable HTML of the statutory VAT sales/purchase report (supplier credit/debit notes from `10.37` included in the purchase side); `private, no-store`, nonce CSP, `frame-ancestors 'none'` |
| `POST /api/bms/tax-invoice-request` | **public by design**; `rateLimit()` 60/min per IP and 20/min per hashed credential, 8 KiB body | Customer side of the printed receipt QR: `inspect`, `submit` and `recover` take the signed receipt token; `track` and `revise` take the private tracking secret. Never a session; tenant/order come from the signed token. Errors never log tokens or buyer identity |
| `GET /api/bms/tax-invoice-requests?status=&offset=` | `authorizeAdminRoute("tax.document.view")`; rows filtered to the actor's allowed branches | Staff review queue, including the latest email attempt |
| `POST /api/bms/tax-invoice-requests` | `authorizeAdminRoute("tax.document.issue")` + same-origin check; branch-scoped lookup | `ISSUE`, `NEEDS_INFO`, `REJECT` or `EMAIL`, each with `confirmed: true` and the expected `version`. `ISSUE` issues the full tax invoice in the same transaction and may enqueue the email (`sendEmail`); `EMAIL` needs the reviewed recipient, a stable `emailKey` and the latest email id. Delivery is attempted after commit and never turns a committed issuance into a failure |
| `POST /api/bms/tax-invoice-requests/send-pending` | `authorizeCronRequest()` | Outbox recovery cron (see § cron endpoints) |
| `POST /api/bms/orders/status-emails/send-pending` | `authorizeCronRequest()` | Order status email retries (see § cron endpoints) |

The public QR service is off unless `BMS_TAX_REQUESTS_ENABLED=true`, an HTTPS public origin
(`BMS_PUBLIC_ORIGIN` or `NEXT_PUBLIC_BASE_URL`) and a signing secret are configured, and it is never
enabled in a Retail Local deployment; the customer page is `/tax-invoice/request`. A request is
unique per order, limited to three customer submissions inside a 168-hour window from the
abbreviated receipt, and each submission is an immutable buyer snapshot. Business rules:
[../business/pos.md](../business/pos.md).

## REST — platform homepage settings (`10.57`)

- `GET|PUT /api/admin/app-downloads` — `authorizePlatformAdminRoute()`; the write service checks
  the authority again, validates both URLs (explicit `https://`, no credentials, ≤ 2,048 characters)
  before writing either, and audits. Shop Administrators cannot change these links.
- `GET /api/public/app-downloads` — public, `rateLimit()` 120/min per IP, `no-store`; returns only
  the two URLs, never the actor or update metadata. See
  [../business/app-downloads.md](../business/app-downloads.md).
- `GET /api/geocode/search?q=` · `GET /api/geocode/reverse?lat=&lng=` — public proxies to OpenStreetMap
  Nominatim used by community-chat location sharing. Nominatim allows ~1 request/second and bans
  abusive IPs, so both share `rateLimit()` keys: 30/min per IP and 60/min overall; a limited call
  answers 429 with the same empty shape (`results: []` / `placeName: null`).
- Every route under `/api/public`, `/api/retail-local` and `/api/geocode` must call `rateLimit()`
  (`inventory-tenant-scope-contract`, since 2026-11-09); `/api/bms` public routes are listed in that
  contract's `PUBLIC_BY_DESIGN`, and `/api/pos` is covered by `pos-route-guard-contract`.

## REST — POS device surface

`/api/pos/*` uses `x-pos-device-token`; tenant and location always come from the hashed active-device
record (`authenticatePosDevice()` compares a SHA-256 hash — the raw token is stored nowhere — and
rejects an unknown or deactivated device with `401`). A device token identifies the register, never a
person, so the acting human is a separate layer: `cashierUserId` + `pin` verified by
`verifyCashierPin()` (bcrypt, 5 wrong PINs lock the user for 15 minutes) and the action permission by
`cashierHasPermission()`. POST routes carry `pin` in the JSON body; a GET route that needs a person
takes it from the `x-pos-cashier-pin` header and never reads `?pin=`, because query strings reach
proxy access logs and browser history (`pos-pin-header-contract`, 2026-11-24).
Read routes expose session, scan/search, and device-local recent/last sales.
One header serves all three registers, and only the place the token rests differs: the browser keeps
it in `localStorage`, the native app in `react-native-keychain`, and the desktop shell
(`apps/desktop`) in the OS keystore, handing it to its renderer over IPC. The desktop shell also uses
the read-only `GET /api/pos/session` as its pairing probe, so an unknown, revoked or re-issued token
is rejected before anything is stored.
`GET /api/pos/server-status` (device token, read-only, `no-store`) reports `database`, `storage`,
`internet` and `cloudSync` as separate components so a register never reads "reached the server" as
"the internet works": the server never probes the internet (`NOT_CHECKED`), and Retail Local reports
cloud sync as `NOT_AVAILABLE` because none exists. Retail Local with local storage also reports
`disk`: `OK`, `LOW` (under 15 % free) or `CRITICAL` (under 5 %, which makes `overall` `DEGRADED`).
This is an alarm only; no sale or shift reads it. Probes are bounded to 3 s and return no error
text. See [local-pos-server-lan.md](local-pos-server-lan.md) M0 and M4.

One-time pairing (`10.170`, M2 in [local-pos-server-lan.md](local-pos-server-lan.md)): the
GraphQL mutation `bmsIssuePosPairingCode(deviceId)` (`pos.device.manage`) returns a 10-minute
single-use `pcd_` code and, from server configuration only, the advertised HTTPS origin and shop-CA
pin. It does not rotate the device token. `POST /api/bms/pos-pairing/redeem` is public by design:
the code is the credential. It is rate limited per source address before the body is read, accepts
only `{"code": "pcd_…"}` as JSON of at most 1 KiB, answers `no-store`, and returns
`{token, device}` once. Every unusable code gets the same 400 `PAIRING_CODE_INVALID`. Redeeming
consumes the code and rotates the device token in one audited transaction, so the register that
used the old token is signed out.

Mutating routes verify both layers — `/api/pos/park` is the single deliberate exception:

- `POST /api/pos/shift` — open/close the device drawer; close is blocked by pending refund settlement, and a suspended shop opens no new shift (409 `SHOP_SUSPENDED`).
- `POST /api/pos/shifts` — PIN + `pos.shift.report`; recent shifts belonging to the authenticated device. The PIN stays in the JSON body, never the URL.
- `POST /api/pos/shift-report/export` — PIN + `pos.shift.report`; device-scoped XLSX source ledger for one X/Z report. The PIN stays in the JSON body.
- `POST /api/pos/sale` — server-resolved product/pack prices, multi-payment, idempotent atomic close.
- `POST /api/pos/sale/recover` — device token, cashier PIN and `pos.sell`. Reads what this register's
  idempotency key became and collects no money: `SOLD`, `DEPOSIT_TAKEN`, `PENDING` (order exists,
  not paid) or `NONE`. Works for any cashier and after the shift changed.
  At least one payment row is required, with one exception: a request naming a
  `boardGameBillingGroupId` may send `payments: []`, because a member pass (`9.92`) can leave the
  bill at ฿0. `recordPosSale()` still locks that group in the shift's branch and compares the
  frozen amount with what was sent, so a bill that still owes money ends as `PAYMENT_MISMATCH`.
  A payment row with `method: "CREDIT"` (`9.30`) sells on account: the bill completes in full and a
  receivable is raised instead of money arriving. It requires a customer, and the seller must hold
  `ar.sell` or supply `creditApproverUserId` + `creditApproverPin` from someone who does — unlike a
  manual discount, that approver may be the seller. Over-limit answers `409 AR_NOT_ALLOWED` before
  any stock is reserved.
- `POST /api/pos/return` — explicit `FULL`/`PARTIAL`, mandatory structured reason and idempotency key.
- `POST /api/pos/refund-settlement` — authorized confirmation of a pending non-cash refund reference.
- `GET|POST /api/pos/park` (`7.97`) — parked carts for the device's open shift. `GET` returns
  `{ parked }`. `POST` takes `action: "park" | "resume" | "drop"` (default `"park"`): `park` needs
  `cashierUserId`, `label`, `cart`, `itemCount`, `subtotalHint` and answers `PARKED` (200),
  `SHIFT_NOT_OPEN`/`TOO_MANY` (409, cap 20 per shift) or `EMPTY` (400); `resume` and `drop` take
  `parkedId` and answer 200 or 404. **The one mutating POS route with no PIN and no permission
  check** — parking touches no money, no stock, and no document, so gating it would only push
  cashiers back to writing on paper.
- `GET|POST /api/pos/cash-movement` (`7.97`, idempotency key `9.5`) — non-sale drawer movements for
  the open shift. `GET` returns `{ movements }`. `POST` takes `direction: "IN" | "OUT"`, `amount`,
  `reason`, `cashierUserId`, `pin`, and a required `idempotencyKey` (`≤240` chars, `400` if missing —
  a retried request with the same key replays the original movement instead of moving cash again);
  `OUT` additionally requires `approverUserId` + `approverPin` from a **second** user holding
  `pos.cash.movement` (`400` when either is missing, `403` when the PIN or the permission fails;
  using the actor as approver is `400`). Results: `RECORDED` (200, with `drawerAfter` and
  `replayed`), `SHIFT_NOT_OPEN`/`WOULD_OVERDRAW` (409), `INVALID` (400). Cash **in** needs no
  approver on purpose — see [../business/pos.md](../business/pos.md).
- `POST /api/pos/purchase` (`9.6`) — one PIN-bearing adapter for the Receive tab. `action: "list"`
  returns at most 50 `OPEN`/`PARTIAL` POs; `detail` returns one receivable PO; `receive` takes
  `poId`, validated positive-integer lines, and a required stable `idempotencyKey`. Every action
  resolves tenant/location from the active device, re-verifies cashier PIN and `purchase.receive`,
  and never accepts a client location. Receive calls the shared purchase service, whose inventory,
  movement, PO status, audit, and retry-ledger writes are one transaction. A reused key with the
  same normalized request replays; a key reused for different input returns `409`. Each line's
  `qty` must be a JSON number and optional `lotNo`/`expiryDate` must be strings or null (`400
  INVALID_INPUT` otherwise); the shared service requires lot/expiry evidence for a tracked product
  even on its first receipt into a branch, and a PO that is no longer receivable answers
  `409 INVALID_STATE`.
- `POST /api/pos/void` (`7.97`) — cancel a mis-rung bill; deliberately not the return path. Requires
  `orderId`, a non-empty `reason`, `idempotencyKey`, the seller's `cashierUserId` + `pin`, and
  **always** `approverUserId` + `approverPin` from a second user holding `pos.void`. Results:
  `VOIDED` (200), `NOT_FOUND` (404), `SHIFT_CLOSED`/`ALREADY_RETURNED` (409), `NOT_VOIDABLE` (400).
- `GET /api/pos/ar?customerId=&cashierUserId=` + header `x-pos-cashier-pin` (`9.30`) — the credit account of the customer
  attached to the bill, plus its open invoices. Requires `ar.view`. A customer with no account
  answers `200` with `account: null`, not `404`: "this customer has no credit account" is the
  correct answer to the question, not an error. The counter needs this *before* deciding to extend
  credit, not after the sale is refused.
- `POST /api/pos/ar/collect` (`9.30`) — take a payment against outstanding invoices, oldest due
  first. Requires `ar.collect`, `accountId`, `amount`, `method`, and a client `idempotencyKey`.
  **Shift, device and branch come from the authenticated device, never from the body** — a register
  that could name its own shift could post cash into another register's drawer. Cash requires an
  open shift (`409` otherwise) and writes a `bms_pos_cash_movements` `IN` row inside the same
  transaction, so it lands in the one drawer formula that exists. Paying more than the outstanding
  total is `409 OVER_PAYMENT` rather than being held as an unexplained credit. The receipt key is
  locked tenant-wide and bound to a normalized request hash; exact retries replay, while reusing the
  key with a different payload returns `409 IDEMPOTENCY_CONFLICT`.
- `GET /api/pos/scan|search|recent-sales|last-sale|session` — device-scoped operational reads.
  A barcode shared by several variants of one product makes `scan` answer `409` with
  `reason: "VARIANT_SELECTION_REQUIRED"` and a `selection` (product name, image, branch variant
  choices) instead of guessing a size; the native register gets the same as a GraphQL `CONFLICT`.
  Sale receipts carry `taxRequestUrl` / `taxRequestUnavailableReason` for the cloud receipt QR
  (`10.38`); an ineligible receipt or an unready service yields a reason, never an unusable link.
- `GET /api/pos/health` — public runtime readiness. Returns database state and latency on `200`
  or `503`, and `429` with `Retry-After` when rate-limited.
- `GET|POST /api/pos/restaurant/floor` (`9.44`, `9.45`) — dining areas and tables of the device's
  branch. `POST` seeds a default floor and needs PIN + `restaurant.floor.manage`; the branch is never
  read from the body.
- `POST /api/pos/restaurant/checks` (`9.44`) — open a dine-in check on a table. PIN + `pos.sell` and
  an open shift on the calling device; a second open check on the same table is `409` from the
  partial unique index, not a duplicate bill.
- `GET|POST /api/pos/restaurant/checks/[id]` (`9.44`, `9.63`) — one PIN-bearing adapter for the check:
  `add_item`, `remove_item`, `send_kitchen`, `move`, `split`, `merge`, `cancel`, `settle`. Every action is scoped to the
  device's branch but **deliberately not to the device or shift that opened the check** — a check is
  opened on a waiter's tablet, sent from anywhere, and paid at the register, possibly after a shift
  change. An order taker with `pos.sell` may initiate `cancel` (the dedicated
  `restaurant.check.cancel` grant remains accepted for compatibility); every cancellation needs a
  note, and a sent/reserved check additionally needs a distinct `pos.void` approver. Other actions
  stay on `pos.sell` — including `split` and `merge` (`9.63`), which move lines between checks but
  never drop one: a merge closes the source as `MERGED`, not `CANCELLED`, and therefore does not
  borrow the void approval that exists to protect food actually being thrown away.
  `send_kitchen` reserves stock by creating/refreshing one PENDING POS order — cancelling the
  superseded order and creating its replacement share one transaction, so a round that cannot be
  reserved leaves the previous reservation intact. `settle` accepts split tender, re-stamps that
  order's device/shift/cashier under a check + order row lock, and closes it through
  `recordPosSale()`, so money, stock, drawer and tax documents keep the single POS settlement path;
  a replayed response is honoured only for the same device, shift and cashier.
- `GET /api/pos/kitchen/tickets` and `POST /api/pos/kitchen/tickets/[id]/status` (`9.44`) — the
  register-side kitchen queue. Both are scoped to the device's branch (the admin board at
  `/admin/kitchen` stays store-wide); moving a ticket needs PIN + `restaurant.kitchen.update`
  (`9.45`, previously `order.ship`) and never moves stock. The register board polls this read every
  five seconds while it is open.
- GraphQL `bmsProductPriceTiers` / `bmsReplaceProductPriceTiers` (`9.65`, module
  `graphql/bmsProductPriceTiers.ts`) — branch-scoped quantity price ladders on `product.view` /
  `product.edit`, the same gate promotions use (`8.7`): setting a rung is setting that product's
  selling price. A branch-restricted user (`bms_user_allowed_locations`, `9.37`) cannot write the
  store-wide ladder, which would reach branches they do not run. The write replaces one whole
  ladder for one (product, branch) because a branch ladder replaces rather than merges.
- `GET|POST /api/pos/restaurant/waitlist` (`9.64`) — the branch's walk-in queue and table
  reservations. `add`, `call`, `accept_request` (`10.43`: the only transition of a customer-chat `REQUESTED`
  row into the operational `WAITING` queue), `cancel`, `no_show`, `seat`; all on PIN + `pos.sell`, the same gate as
  opening a table, because nothing here moves money or stock and the one action that does — `seat`,
  which opens a dine-in check — goes through the same `openRestaurantCheckInTx()` the floor screen
  uses, inside the transaction that closes the queue entry. Queue numbers and the service day are
  derived server-side from the shop's timezone; the client never supplies either.
- `GET|POST /api/pos/restaurant/menu` (`9.44`, `9.55`) — the dine-in menu grid for the device's
  branch, including each item's sales-day availability so the register can grey out a dish the
  kitchen marked sold out. `POST` is the one-tap "sold out today / back on sale" toggle and needs
  PIN + `pos.sell`; the branch comes from the device, never the body.
- `GET|POST /api/pos/restaurant/incoming` (`9.56`) — chat/online food orders waiting for a human
  accept. Payment alone never creates kitchen work; the `PAID -> PACKING` accept does, and it needs
  PIN + `pos.sell`.
- `GET|POST /api/bms/board-game/passes` (`9.92`, hardened in `9.94`) — member passes. `GET` returns
  the plan catalogue and contracts members hold, both filtered to tenant-wide or actor-accessible
  branches, and needs only `board_game.session.manage`, because the counter has
  to know what the person at the table already paid for before explaining a bill. `POST` carries
  `plan`, `issue` or `cancel` and needs `board_game.pass.manage` — all three change what the shop
  owes a customer. Price and minutes always come from the plan server-side; issuing takes an
  `idempotencyKey` and a key already spent on a different request answers `409`, never a `500`.
- `GET|POST /api/pos/restaurant/qr-orders` (`9.60`) — the staff inbox for table-QR proposals. `GET`
  lists the last 24 hours for the device's branch; `POST` takes `accept` or `reject` with PIN +
  `pos.sell`. Accepting adds the customer's lines to the existing check, reserves stock and issues
  the kitchen tickets in **one** transaction, so a partially accepted round cannot exist. A menu
  marked sold out that day is refused at acceptance with the dish named, and acceptance is blocked
  while the check still holds staff-typed lines that were never sent.
- `GET|POST /api/bms/board-game/offers` (`10.3`) — the play-time package/promotion catalogue.
  `GET` needs only `board_game.session.manage` and is filtered to the branches the actor may see,
  because the counter has to be able to explain a discounted bill; writing needs
  `board_game.offer.manage` and re-checks branch access against **both** the offer's current branch
  and the branch being assigned, so an edit cannot move another branch's offer to itself. Nothing
  here applies a discount: the server picks the winning offer when a billing group is closed.
  `10.40` adds the `TIME_BUY_GET` kind (per-player paid/free minute cycles applied after
  billing-time rounding) to the same route and permissions.
- `POST|DELETE /api/bms/board-game/library/image?titleId=` (`10.42`) — upload or remove a title's
  public artwork. `authorizeAdminRoute("board_game.library.manage")`; PNG/JPEG/WebP only, 5 MB
  streamed limit (`413` beyond it); the server re-encodes the image as a public file owned by the
  title's tenant, shared by every physical copy.
- `GET|POST /api/bms/board-game/discovery` — branch public profile; `board_game.floor.manage` plus
  branch access. Besides the `9.83` publish flags it now saves `publishTableDetails` (`10.50`,
  area labels and capacity-grouped counts only) and `chatAutoConfirm` (`10.49`, refused unless
  booking is enabled and the deposit policy is `NONE`). Both default off.
- `GET|POST /api/bms/board-game/pass-renewals` (`10.4`) — automatic member-pass renewal agreements.
  `GET` lists them for accessible branches on `board_game.session.manage`; `POST` carries `create`,
  `pause`, `resume`, `cancel` or `retry` and needs `board_game.pass.manage` — every one changes what
  the shop will take from a customer. Funding is store credit bound to the **same** member, so the
  route resolves the branch from the pass or the agreement rather than from the body.
- `POST /api/bms/board-game/pass-renewals/run` (`10.4`) — the guarded cron that charges due cycles.
  `authorizeCronRequest()` + `recordJobRun()`; it creates the new pass, its ledger `ISSUE`, the
  confirmed payment and the store-credit `REDEEM` in one transaction, and leaves the agreement
  `PAST_DUE` (no entitlement) when the credit cannot cover it.
- `POST /api/bms/board-game/reservations/{expire,remind}` (`10.0`, `10.1`) — the two reservation crons.
  Both are cron-token only, claim due rows with `FOR UPDATE SKIP LOCKED`, and record a job run.
  `expire` marks a confirmed booking `NO_SHOW` six hours after its start but deliberately leaves a
  checked-in `WAITING`/`CALLED` party to staff; `remind` is a retryable projection (≤3 attempts,
  bounded failure reason) and never authority for the booking itself.
- `POST /api/board-game/bookings` · `GET|PATCH /api/board-game/bookings/[token]` ·
  `POST /api/board-game/bookings/[token]/payment` (`10.1`, `10.2`) — the **public** booking surface,
  opt-in per branch. A submission is `REQUESTED`, never a table promise: it holds no
  `reserved_table_id` until PIN-authenticated staff confirm it under the same per-table advisory
  lock and overlap checks a staff-created booking uses. The customer's manage token is stored only
  as a SHA-256 hash, reads return a bounded booking view (no contact details, no internal table
  ids), every endpoint is rate-limited per IP, and a deposit slip is re-encoded and size/pixel
  bounded before it becomes a `PENDING` payment a human still has to verify.
- `GET|POST /api/bms/board-game/identity` (`9.93`) — the card held while a game box is out. `GET`
  lists a table's cards, or what the branch is holding right now, with `board_game.session.manage`;
  `POST` carries `take`, `release` or `reveal`. Taking and returning use the same counter permission,
  but `reveal` requires `board_game.identity.reveal` (Manager) and writes an audit row every time —
  reading a stored number is a different act from holding a card. Returning a card erases the name,
  the number and the last four in the same transaction; the row stays as proof it went back. The
  number itself never appears in any other response, only its last four characters.
- `POST /api/pos/board-game` (`9.79`–`9.83`, extended through `10.7`) — one PIN-bearing adapter for
  the register's **table/time** tab: `workspace` (floor, time rates, playable library), `session`,
  `checkout`, and the writing commands `open`, `participant.add`, `participant.leave`, `timing`,
  `tab.add`, `tab.remove`, `seating.move`, `seating.merge`, `group.merge`, `group.detach`,
  `group.close`, `close`, `cancel`,
  `copy.checkout`, `copy.return`, `identity.hold`, `identity.release`, the guest-bell pair
  `service.access`/`service.acknowledge`/`service.complete` (`9.96`), the walk-in queue
  `waitlist.add`/`waitlist.call`/`waitlist.close`/`waitlist.seat` (`9.99`), and the reservation
  commands `reservation.add`/`reservation.check_in`/`reservation.update`/`reservation.review`
  (`10.0`–`10.2`). **There is deliberately no `identity.reveal`
  here**: a register is a shared screen facing the customer, so reading a stored ID number back is
  back-office only — the native register (`bmsPosTakeBoardGameIdentityHold` /
  `bmsPosReleaseBoardGameIdentityHold`) has the same two commands and the same omission. Reads require a PIN too, because the floor carries member and guest names and the GraphQL equivalent (`bmsPosBoardGame*`) demands the same — which is why every
  action is `POST`: a PIN must never reach an access log through a query string. Permissions, the
  branch check and input normalization all come from `lib/bms/boardGamePosOperations.ts`, the same
  module the native register reaches through GraphQL, so neither surface can drift into allowing
  what the other refuses. Every writing command also has to be *reachable* from both: the tab pair
  reached the native register only with the `9.94` work
  (`bmsPosAddBoardGameTabItem` / `bmsPosRemoveBoardGameTabItem`), so the contract now fails in both
  directions instead of only when the browser falls behind. A rule rejection answers
  `400`/`404`/`409` carrying the reason the counter needs; only a real fault stays a `500`.
- `GET /api/pos/board-game/session?id=` (`9.79`, re-keyed by `9.89`) — the closed time bill handed
  to the Sell tab. `id` is a **billing group**, not a session: one table visit can hand the register
  several bills, so naming the table cannot say which one is being paid. The response carries
  `sessionId`, `groupNo` and `sessionGroupCount` so the counter can see that another bill of the
  same table is still waiting. Device token only: it is the handoff target of the
  `/admin/board-game` link and loads before a cashier has typed a PIN.
- `POST /api/pos/diagnostics/events` — bounded batches of register telemetry. Device token only and
  rate-limited per device; tenant, branch and device come from the authenticated device and the
  actor is recorded as `pos:<device id>`. This is one of the two documented `/api/pos` writes with
  **no** cashier PIN (`pos-route-guard-contract` holds the exception and its reason): it moves no
  money, stock or document, and the events worth having most — a rejected token, a failed
  bootstrap, a dead network — happen before anyone has typed a PIN. Staff read them back through
  `bmsPosDeviceDiagnostics`, which requires `support.logs.view`. A Kiosk credential is refused here.
- `POST /api/bms/kiosk-diagnostics/events` — the same batch contract (256 KiB, 100 events, one result per event) for customer
  Kiosks. Header `x-kiosk-device-token` only; shop, branch, device and workflow come from that credential and values in the body
  are ignored. Rate-limited per device, and refused with 503 while Redis is unavailable. It only writes; staff read
  through `bmsPosDeviceDiagnostics(deviceType: "kiosk")`.
- `POST /api/bms/log-retention/purge-expired` — cron only. Counts expired logs and device events, and deletes them only when
  `BMS_LOG_RETENTION_ENABLED=true` ([details](logging-and-triage.md#volume-and-retention)).
- `GET /api/pos/shift-report?cashierUserId=[&shiftId=]` + header `x-pos-cashier-pin` (`7.97`) — X (mid-shift) / Z
  (post-close) summary as `{ report }`; omitting `shiftId` reports the device's open shift, and no
  shift at all is `404`. An explicit `shiftId` is still scoped to the calling device — a shift
  belonging to a different register in the same store answers `404`, not that register's numbers.
  Requires `pos.shift.report` even though it writes nothing: the report breaks sales down per
  cashier, and a till left open on the counter must not hand that to whoever walks past. Both
  credentials are read from the query string, so treat the URL as secret-bearing.

Second-person PIN approval is a route-level rule, not a permission-table one: manual discounts
(`pos.discount.approve`), voids (`pos.void`), and cash-out (`pos.cash.movement`) all re-verify a
different user's PIN even when the seller holds the permission themselves — holding a right and
exercising it must be two separate acts in the evidence.

None of these routes has a GraphQL equivalent, and that is a consequence of the auth model rather
than a gap: a register has no admin session, so there is no GraphQL context for `requirePermission()`
to read. The cost is that counter actions are invisible to the GraphQL schema and therefore to the AI
tool catalogue (`lib/bms/tools/catalog.ts`) today. GraphQL itself is not required for a tool; any
future wrapper must preserve the POS device + acting-person checks, re-check RBAC, and remain
propose-only for money/stock movement. A tool or resolver must never call the REST route as a shortcut.

The admin POS return reports use the signed admin cookie, derive the active tenant (including signed
platform drill-down), and require `report.view`; they never accept a tenant id in query parameters.
See [../business/pos.md](../business/pos.md) for the operator flow and go-live checklist.

## REST — debug / test endpoints

- `POST /api/bms/chat` — run the AI pipeline on a message and return the full trace (intent,
  tool, reply). Used by the Playground admin page; it requires an active admin session and
  `ai_quality.view`, and derives tenant from the session (including signed platform-admin drill-down),
  never from request JSON. Since AI tool-calling
  landed, `tool` is `"ai:tool-calling"` and the response includes a `trace[]` of which tools Claude
  actually called whenever the tenant has AI credentials; it only falls back to the old
  intent/tool/checkStock shape when there's no AI key or the shared quota is exhausted. Channel
  `test` does not log to Inbox; non-test channels with a customer ref can persist a conversation
  and confirmed business actions. The request body is capped at 64 KiB, the message at 10,000
  characters, and the customer reference at 256 characters; malformed input is rejected before
  the pipeline runs.
- `POST /api/bms/order` — create an order directly via curl, bypassing chat. Both endpoints
  validate `channel` against a local allowlist that must be kept in sync with `lib/bms/pipeline.ts`'s
  `Channel` type (see the lesson recorded in [CLAUDE.local.md](../../CLAUDE.local.md) about channel
  arrays being duplicated in several places).

**Every one of these single-tenant-era routes now requires a signed admin session.** They were written
when there was one shop, so they authenticated nothing and read the tenant from `DEFAULT_TENANT_ID` —
and `middleware.ts` only guards `/admin/**`, so anything under `/api/**` that is not an admin page is
reachable by anyone. Twenty-two routes across orders, payment, purchase, shipments, reports, and inbox
therefore let an anonymous caller mark bills paid, receive stock, or read the default shop's sales.
They now call `authorizeAdminRoute(<permission>)` with the same permission as the equivalent GraphQL
resolver (`order.pay`, `purchase.receive`, `report.view`, …) and take the tenant from the session or
the drill-down cookie, so an admin of one shop can no longer act on another's data through them.
`scripts/inventory-tenant-scope-contract.test.mts` fails if any route under `/api/bms` has no guard.

The staff report GET routes for `sales`, `inventory`, `top-products`, `pos-returns` and
`pos-return-audit` apply `report.view` and resolve `locationId` from the actor's allowed branches.
An unrestricted account may omit the filter. One assigned branch becomes the default. Several
assigned branches require an explicit selection (400 `PICK_BRANCH`). A disallowed branch returns
403 `OUT_OF_SCOPE`, and a malformed UUID returns 400 `INVALID_LOCATION`. A selected management
report lists sales only for that branch. The report picker reads the allowed branch list separately.
The mobile `bmsPosReturnSummary` and `bmsPosReturnAuditSummary` queries have no branch selector.
When a branch choice is required they return `BAD_USER_INPUT` with reason `PICK_BRANCH`.
Use the report center to choose a permitted branch.

The eight routes that already authenticated by hand — payment confirm/refund/reject, report
generate/download/pos-returns/pos-return-audit, and the AI playground `chat` — now call the same
helper instead of repeating the session + acting-tenant + permission dance locally. That repetition
was the reason `authorizeAdminRoute()` exists, and each copy was a place to forget the drill-down
check that keeps one shop's admin out of another's data. The helper also returns the `ctx` object that
services like `generateReport()` expect, and accepts `null` for a route that needs a session but has
no matching permission in the catalog. `onboarding/sample-data` was left out of that sweep because it
gated on the role read from the database; since the `10.26` sample-data ledger it uses
`authorizeAdminRoute("product.edit")` like the rest. The two upload endpoints (`products/upload`, `inbox/upload`) previously accepted any
logged-in user — they now require `product.edit` and `inbox.reply`, the permissions the steps that
consume the file already need.

Two single-tenant webhook mocks (`/api/bms/line/webhook` and `/api/bms/tiktok/webhook`, the versions
without a `[tenantId]`) cannot be fixed this way — a webhook has no session to check. They write
into the default shop's inbox for anyone who posts in development; LINE also runs the AI pipeline.
Both return 404 when `NODE_ENV=production`. In development they have a shared 20-per-minute limit
per mock route, a 64 KiB streaming body limit, and a 200-event cap. The real path is the per-tenant
webhook that verifies the channel signature fail-closed. `/api/bms/demo-chat` stays public on purpose
(it is the marketing demo) but was calling
the model with no ceiling at all, and now carries a 20-per-minute-per-IP limit like the web-widget
webhook already did.
- `GET /api/bms/restaurant-qr/[token]`, `GET /api/bms/restaurant-qr/menu`,
  `POST /api/bms/restaurant-qr/menu-item`, `GET|POST /api/bms/restaurant-qr/submissions` (`9.60`) —
  the four routes a diner's phone talks to. **Public by design and the only unauthenticated write
  surface in `/api/bms`**, so each one carries `requireRestaurantQrRateLimit()` (opening a QR is
  IP-scoped; the rest are scoped by a digest of the session cookie, because a restaurant's guests
  share one NAT address). Possession of a printed table token identifies a table, never a right: it
  resolves to a session only while that table already has a staff-opened `OPEN` check, and every
  write lands as a `PENDING` proposal that staff must accept at the register. The session is an
  HttpOnly `SameSite=Lax` cookie and the table token travels in the `x-bms-restaurant-qr` header, so
  a cross-origin page can neither send the cookie on a POST nor set the header. Tenant, branch,
  table and check are always derived from the session row — never read from the body.
- `POST /api/bms/reserve` — hold stock without a bill. Requires a signed admin session with
  `stock.adjust`; the tenant is derived server-side from the session or the drill-down cookie and is
  never read from the body. Reserves in one branch only and writes a `RESERVE` movement in the same
  transaction. It shipped without authentication and without any tenant filter, so it wrote to every
  shop stocking the SKU — see
  [../business/inventory.md](../business/inventory.md#holding-stock-without-a-bill-apibmsreserve).
- `POST /api/bms/products/upload` — product image upload endpoint used by `/admin/products`
  before saving the product form. It stores files first, then the product save mutation decides
  which uploaded image becomes `image_url` (cover) and which remain in the gallery.
- `POST /api/bms/reports/generate` — signed-admin, tenant-derived, curl-testable report export that
  calls `generateReport()` directly. Accepts `reportType`, `format`, optional `dateFrom`/`dateTo`,
  and `includeSummary`; requires `report.view`; used for scripting and debugging without going
  through GraphQL or AI tool-calling.
- `GET /api/bms/reports/download/[id]` — signed-admin, tenant-gated report download. It verifies the
  current tenant owns a `bms_generated_reports` row for the requested `file_id` before streaming the
  underlying `files` row from `STORAGE_DIR`; deliberately not interchangeable with `/api/files/[id]`.

## Admin diagnostics

- `/admin/inbox/realtime-diagnostics` is Administrator/platform-admin only. `Emit` publishes a
  tenant-scoped `bmsInboxChanged` invalidation event without writing DB rows; success is measured
  by the Realtime Probe receiving the event and showing latency, not by a new Inbox row. `Create
  Msg` creates a diagnostic inbox conversation/message for the current tenant and publishes the
  same realtime event, without sending anything to LINE/Meta/TikTok/Shopee/Lazada. See
  [../ui/inbox-diagnostics.md](../ui/inbox-diagnostics.md).

## REST — stored files and community chat (`9.26`, `9.27`, `10.109`)

- `GET /api/files/[id]` — anonymous only for `visibility = 'public'`; a missing or unknown visibility
  is private. Chat image/audio requires **current** chat membership (401 without a session, 404 for
  a non-member). Otherwise a private file opens for its exact `owner_user_id`, or for an admin of the
  owning tenant through `authorizeAdminRoute(null)` (a foreign tenant gets 404); a generated-report
  file additionally needs `report.view` and the report's own scope check. An ownerless private
  legacy row opens only for a platform admin. Files that have dedicated routes — pharmacy clinical
  evidence, operation evidence, support bundles, Retail Local release assets, bank statements — and
  blocked legacy key/database/config/script/installer artifacts always answer 404 here.
- An image attached to a community post answers 404 to everyone except a platform admin, whatever its
  `visibility` says, because posts are closed. One that is also a user's avatar stays readable.
- `PATCH`/`DELETE /api/files/[id]` — platform admin, or the owning user for a personal file that no
  post, chat message or avatar references.
- `GET`/`POST /api/files` — a platform admin gets the global inventory; any other signed-in user sees
  only unreferenced files they own. Uploads are private, ≤ 25 MB and rate-limited to 20 per minute
  per actor; the storage key (`relpath`) is never returned.
- GraphQL `filesPaged`, `deleteFile`, `deleteFiles` and `renameFile` require `requirePlatformOnly()`;
  deletes are soft deletes and the list never exposes `relpath`.
- Community chat resolvers (`graphql/resolvers.ts`) require current membership to list, send, add a
  member (group chats only) or rename; recipients and reply targets must belong to the room; only the
  creator deletes a chat and only the sender deletes a message. `getOrCreateDm` validates the peer,
  takes a transaction advisory lock and creates the room and both memberships atomically.

`POST /api/graphql` (same change): Apollo `csrfPrevention` is on, a browser POST whose `Origin`
host differs from the request host is refused with 403 (native clients send no `Origin`), JSON bodies
are capped at 1 MiB and multipart uploads at 64 MiB per request / 25 MiB per file with an image/audio
MIME allowlist, and the `graphqlRequestLimitsRule` validation rule rejects operations deeper than 30,
with more than 2,500 fields (fragment expansions counted) or more than 200 aliases before any
resolver runs. A malformed or empty JSON POST returns 400 with `BAD_REQUEST` before Apollo parses it;
it is a caller error, not a server 500. Resolver logging records explicit GraphQL client and
authorization rejection codes as warnings so they do not inflate the system error count.

## REST — order/payment/purchase/shipment transition routes

Thin per-action routes (`order/[id]/pay`, `/pack`, `/ship`, `/complete`, `/cancel`, `/return`;
`payment/[id]/confirm|reject|refund|verify`; `purchase/[id]/receive|cancel`;
`shipment/[id]/status|tracking|label`) — these predate the GraphQL admin UI and call the exact
same `lib/bms/*.ts` functions the GraphQL mutations use. `reports/*` and `inbox/*` similarly expose
read/write REST equivalents of their GraphQL counterparts.

Staff PO receiving (`POST /api/bms/purchase/[id]/receive`, `purchase.receive`, and GraphQL
`bmsReceivePurchaseOrder(id, items, idempotencyKey)`) accepts an optional `idempotencyKey`
(8–200 characters on REST) bound to the authenticated actor in the existing `9.88` inventory
operation ledger (action `purchase.receive`), plus per-line `lotNo`/`expiryDate`. Quantities must be
JSON numbers, lot/date values strings or null; a committed receipt replays (`replayed: true`) before
branch-availability checks, a key reused with a different payload is `409 IDEMPOTENCY_CONFLICT`, and
an inactive/missing branch is `404 LOCATION_NOT_FOUND`. The GraphQL result additionally carries
`reasonCode`, `sku` and `size` for an `INVALID_INPUT` line. `POST .../cancel` (`purchase.cancel`)
now writes its `purchase.cancel` audit inside the cancellation transaction. No new table or migration.

## REST — inventory transfers and stock counts (`7.98`)

These routes remain REST compatibility adapters; the mobile equivalents are `bmsStockTransfers` /
`bmsStockTransfer` and `bmsStockCounts` / `bmsStockCount`. Unlike `/api/pos/*`, the REST adapters use
the admin session: both call `authorizeAdminRoute(permission)` (`lib/bms/adminRouteAuth.ts`), which runs
`verifyAdminSession()` → checks the Redis session is still active → re-reads role, tenant,
platform-admin status and session version from Postgres (`refreshAdminIdentity()`, the same refresh the
GraphQL context performs) → resolves the acting tenant from the signed `BMS_ACT_TENANT` drill-down
cookie (only when its `by` matches this admin, the admin is a database-verified platform admin and the
tenant still exists; otherwise the admin's own tenant) → `requirePermission()`. Failures
return `{ error: "unauthorized" }` with `401` (no session) or `{ error: "forbidden" }` with `403` (no
permission). The actor recorded on every write is the admin id from that session, not a body field.

- `GET /api/bms/inventory/transfers?status=` — requires `inventory.transfer`. Returns
  `{ transfers, locations }`; `status` is honoured only when it is one of `DRAFT`, `IN_TRANSIT`,
  `RECEIVED`, `CANCELLED`, and anything else is treated as no filter.
- `POST /api/bms/inventory/transfers` — requires `inventory.transfer` for every action.
  `action: "create"` takes `fromLocationId`, `toLocationId`, `items[] {sku, size, qty}`, optional
  `note` → `CREATED` (200, with `transferId`/`transferNo`) or `INVALID` (400). `send`, `receive`
  (optional `received[]` to receive short), and `cancel` take `transferId` (missing → 400) and answer
  `OK` (200), `NOT_FOUND` (404), or 409 for `WRONG_STATE`/`INSUFFICIENT`.
- `GET /api/bms/inventory/opening-stock` — requires `inventory.count.apply`. Returns `{ documents, locations }`
  for the caller's branches. `?id=` returns `{ lines }` and `?candidatesFor=<locationId>` returns
  `{ items, truncated }`; both answer 404 outside the caller's branches.
- `POST /api/bms/inventory/opening-stock` — same permission. `action: "preview"` writes nothing and answers
  `CHECKED` (200) with an `issue` per line. `action: "post"` needs `idempotencyKey` (8–200 characters) and
  answers `POSTED` (200), `INVALID` (400), or 409 for `LINES_REJECTED`/`IDEMPOTENCY_CONFLICT`. Both take
  `locationId`, `cutoffDate`, `evidence` and `lines[] {sku, size?, qty, lotNo?, expiryDate?}` (at most 500).
- GraphQL `bmsBusinessModules` / `bmsSetBusinessModules(modules)` — menu display choice only. The mutation
  needs the Administrator role; `null` restores the full menu. The query also returns the module access and
  deployment profile fields of `10.179`.
- GraphQL `bmsSetBusinessModuleAccess(modules, confirmed)` (`10.179`) — opt-in access check for the whole shop.
  Needs the Administrator role and `confirmed: true`. It refuses to leave out a module that is already enabled or
  already holds data; records that either of two modules can open need only one of them. After that, a call that needs a module the shop has not enabled answers `FORBIDDEN` with
  `reason: BUSINESS_MODULE_NOT_ENABLED`, `POST /api/bms/order` answers 403 `MODULE_NOT_ENABLED`, and the public
  web-chat webhook answers 404. A shop that never opted in sees no change.
- `GET /api/bms/inventory/counts?status=` — requires `inventory.count`. Returns `{ counts, locations }`;
  the accepted `status` values are `DRAFT`, `APPLIED`, `CANCELLED`.
- `POST /api/bms/inventory/counts` — **the permission depends on the action**: `apply` requires
  `inventory.count.apply`, everything else `inventory.count`, because accepting a variance is an
  accounting decision rather than walking the shelf. `create` takes `locationId` + optional `note` →
  `CREATED` (200) / `INVALID` (400); `item` takes `countId`, `sku`, `size`, `countedQty`, optional
  `note` → `OK` (200, with `snapshotQty`/`variance`), `NOT_FOUND` (404), `WRONG_STATE` (409),
  `INVALID` (400); `apply` → `APPLIED` (200, with `adjustedItems`/`varianceUnits`), `NOT_FOUND` (404),
  else 409 (`WRONG_STATE`, `WOULD_BREAK_RESERVED`); `cancel` → `OK` (200) / `NOT_FOUND` (404) / 409.
  An unknown action, or a missing `countId`, is 400. `countedQty` must be an explicit JSON number
  holding a non-negative integer: a missing value is no longer read as zero and a fraction is
  rejected, not truncated (the GraphQL `bmsMobileOperations.ts` adapter applies the same rule).

Both `GET`s deliberately return the tenant's `locations` alongside the main payload: the screens
always need the branch picker, and fetching it through GraphQL `bmsLocations` would demand
`product.view`, which a warehouse role need not have.

The reason for staying off GraphQL is the counting loop — one short request per scanned line, hundreds
of times, from a handheld on shop wifi — and neither screen ever wants a client-composed selection.
The cost is the same one `/api/pos/*` pays: these writes are absent from the GraphQL schema and from
the AI tool catalogue today. A future tool does not need a GraphQL mutation, but it does need a
validated `lib/bms/tools/catalog.ts` wrapper that derives tenant context, enforces permission, keeps
the service's in-transaction audit, and proposes stock movement for human confirmation. Calling the
REST route from a resolver or tool is not an acceptable shortcut. Audit actions
(`inventory.transfer.create|send|receive|cancel`, `inventory.count.create|apply|cancel`) are written
inside the same transaction as the stock movement, with `actor` stored as a raw `users.id` that
`listAudit()` resolves to an email on read. Full rationale and the audit-meta table:
[../business/inventory.md](../business/inventory.md).

## REST — delivery platforms (`10.12`, `10.14`, `10.21`)

| Route | Guard | Purpose |
| --- | --- | --- |
| `POST /api/bms/delivery/[provider]/webhook/[integrationId]` | provider verification + `rateLimit()`; the opaque integration id derives the tenant | Writes a sanitized durable inbox row only; no order is created in the request |
| `GET`/`POST /api/bms/delivery/integrations` | `delivery.integration.view` / `.manage` | Tenant store authorization and integration state; `POST` answers 403 `SHOP_WIDE_SETTING` to a user limited to branches |
| `GET`/`POST /api/bms/delivery/mappings` | `delivery.integration.view` / `delivery.mapping.manage` | Store, item, variant and modifier mappings (only `VERIFIED` ones create orders) |
| `/api/bms/delivery/operations` | `delivery.integration.view` + per-action permission | Intake pause/resume, review, handoff |
| `/api/bms/delivery/settlements` · `/analytics` | `delivery.settlement.view` (+ `.manage` for writes) | Statement import/reconciliation · provider analytics that keep sales date separate from payout |
| `POST /api/bms/delivery/{events/process,commands/process,intake/auto-resume,scheduled-preparation,acceptance-timeout}` | `authorizeCronRequest()` | Inbox worker, post-commit command outbox, intake auto-resume, scheduled prep and acceptance timeout |
| `GET`/`POST /api/admin/delivery-providers` | `authorizePlatformAdminRoute()` | Platform partner contracts and encrypted credentials (`bms_delivery_provider_settings`); tenants never receive these secrets |

## Bank reconciliation (`10.110`)

Feature-flagged evidence sidecar (`BMS_BANK_RECONCILIATION_ENABLED` server flag, default off; the UI
also needs `NEXT_PUBLIC_BMS_BANK_RECONCILIATION_ENABLED`). Every service read/write in
`lib/bms/bankReconciliation.ts` calls `requireBankReconciliationEnabled()`; the readiness
projection (`bmsBankReconciliationReadiness`, gated by `bank_reconciliation.view`) is a static
capability list whose `enabled` field reads the same server flag (`isBankReconciliationEnabled()`,
fixed 2026-11-09 — it used to return `true` unconditionally).
Nothing here updates payment, AR, expense, refund,
delivery-settlement, tax, stock or ledger rows. Owner doc:
[../business/bank-reconciliation.md](../business/bank-reconciliation.md).

| Route | Guard | Purpose |
| --- | --- | --- |
| `POST /api/bms/bank-reconciliation/imports/preview` | `authorizeAdminRoute("bank_reconciliation.import")` + same-origin check; 404 when the flag is off; multipart body bounded (file ≤ 10 MB, 413 beyond) | Parses a CSV/XLS/XLSX statement (formulas rejected, ≤ 50,000 rows), stores the file as a private tenant-owned file and creates a `VALIDATED` import under an `idempotencyKey`; returns at most 20 preview rows. A replay discards the duplicate upload; a duplicate file/row is `409` |
| `GET /api/bms/bank-reconciliation/imports/[id]/file` | `authorizeAdminRoute("bank_reconciliation.view")`; tenant-scoped import lookup; 404 when the flag is off or the row is foreign | Downloads the original statement as an attachment (`private, no-store`). `/api/files/[id]` deliberately refuses these files |
| `GET /api/bms/bank-reconciliation/export?accountId=&month=YYYY-MM&format=xlsx\|csv` | `authorizeAdminRoute("bank_reconciliation.view")`; 404 when the flag is off | Accountant export of committed entries for one account/month with match status and confirmed source keys; money stays text, formula-like cells are escaped, and the export is audited (`bank_reconciliation.export`) |

GraphQL (`graphql/bmsBankReconciliation.ts`, SDL in [`schema.graphql`](../../schema.graphql)); tenant
and actor are server-derived. Reads: `bmsBankAccounts`, `bmsBankStatementImports`,
`bmsBankStatementEntries`, `bmsBankReconciliationSummary`, `bmsBankReconciliationPeriods`,
`bmsBankReconciliationReadiness` need `bank_reconciliation.view`; `bmsBankMatchCandidates` and
`bmsBankReconciliationLinks` need `bank_reconciliation.review`. Mutations: `bmsCreateBankAccount`,
`bmsArchiveBankAccount`, `bmsCommitBankStatementImport(confirmed)`,
`bmsVoidBankStatementImport(reason, confirmed)` need `bank_reconciliation.import`;
`bmsConfirmBankMatch(input, confirmed)`, `bmsVoidBankMatch(reason, confirmed)`,
`bmsIgnoreBankStatementEntry(reason, confirmed)` need `bank_reconciliation.review`;
`bmsCloseBankReconciliationPeriod(confirmed)` and `bmsReopenBankReconciliationPeriod(reason,
confirmed)` need `bank_reconciliation.close`. Every mutation except account create/archive requires
`confirmed: true`. Candidates are deterministic suggestions; only a confirm mutation creates a link.
Readiness reports Open Banking as `NOT_CONFIGURED`. The four permissions are seeded to Manager by
`10.110`; Administrator holds them implicitly. Not an AI tool.

## REST — Retail Local and installer reports (`10.15`–`10.36`, `10.105`–`10.106`)

| Route | Guard | Purpose |
| --- | --- | --- |
| `GET /api/retail-local/releases` | public, `rateLimit` 120/min per IP | Published release listing for the `/retail-local` download page |
| `GET /api/retail-local/download/[id]` | public assets open (`rateLimit` 30 per 10 min per IP); onboarding/trial assets need a platform admin | Installer download; downloading creates no licence or trial |
| `GET /api/retail-local/desktop-update?version=&platform=&arch=` | public, `rateLimit` 120/min per IP | Desktop shell update check (polled every 30 min by `DesktopUpdateMenu`); validates platform/arch, read-only |
| `GET /api/admin/retail-local/releases` · `PATCH .../releases/[id]` | `authorizePlatformAdminRoute()` | Release asset listing/state (`POST` answers 410 — uploads go through the route below) |
| `DELETE /api/admin/retail-local/releases/[id]` | `authorizePlatformAdminRoute()` + exact same-origin check + 1 KiB JSON body that must repeat the `releaseId` and the typed confirmation `PURGE-RETAIL-LOCAL-RELEASE-FILE` | Irreversibly purges the stored installer bytes of a release that is already `hidden` and not `latest`: deletes through the storage driver, verifies absence, sets `files.deleted_at` and writes one audit row in the same transaction (audited on the platform admin's home tenant). Release/file rows stay as a tombstone; a purged asset cannot be edited, restored or downloaded |
| `POST /api/admin/retail-local/releases-upload` | Pages API, `bodyParser: false`, own platform-admin cookie guard, excluded from `middleware.ts` | Streams a multi-GB installer to storage with bounded memory; must never move to an App Route |
| `GET`/`DELETE /api/admin/retail-local/runtime-releases` | `authorizePlatformAdminRoute()`; `DELETE` also requires an exact same-origin request with JSON `{ releaseVersion, platformTarget }` | Lists signed Managed Runtime releases and readiness; `DELETE` removes one published version/target directory (manifest, checksums, artifacts) under the same publish lock uploads use, refuses non-directory/symlinked paths and keeps sibling targets. Installers or downloads pinned to that URL may fail afterwards |
| `POST /api/admin/retail-local/runtime-release-upload` | Pages API, `bodyParser: false`, same-origin check + `authorizePlatformAdminCookieHeader()` | Publishes a signed Managed Runtime release target |
| `POST /api/public/retail-local/lead` (`10.105`) | **public**; Cloud only (404 in a Retail Local deployment); `rateLimit()` 5 per IP per hour; JSON body ≤ 4 KiB with allowlisted fields; `consent: true` and a Thai phone or LINE ID required | Optional sales contact from the `/retail-local` page. Calls only `bms_submit_retail_local_lead(...)` and returns no id or PII; downloading never requires it |
| `GET /api/admin/retail-local/leads` · `PATCH`/`DELETE .../leads/[id]` (`10.105`, `10.106`) | `authorizePlatformAdminRoute()`; `PATCH`/`DELETE` also require `Origin` equal to the request origin | Leads tab of `/admin/retail-local-licenses`: filter, edit status/note/follow-up (contact and consent fields are immutable). `DELETE` is PDPA erasure through `bms_erase_retail_local_lead()` and returns no PII |
| `GET /api/admin/retail-local/backup-status` | `retail_local.license.view`; 404 outside Retail Local mode | Allowlisted local backup status/time for the in-shop backup reminder; a read failure answers `503` with status `unknown`, never a lock |
| `GET`/`POST /api/admin/retail-local/licenses` · `GET .../licenses/[id]` · `POST .../[id]/{activation,commercial,resolve,token}` · `POST .../[id]/follow-ups/[followUpId]/acknowledge` | `authorizePlatformAdminRoute()` | Licence control plane: activation codes, trial/paid lifecycle with actor/reason audit, evidence review, ingestion tokens, follow-ups |
| `GET /api/admin/retail-local/installations` | `authorizePlatformAdminRoute()` | Installation registry (instances, never people or hardware) |
| `GET`/`POST /api/admin/retail-local/local-license` | `retail_local.license.view` / `.manage`; 404 outside Retail Local mode | Shop-side licence page: reads status, queues an activation/transfer request into the host mailbox |
| `POST /api/bms/retail-local/activate` | one-use activation code, `rateLimit()` | Exchanges a code for evidence delivery; a retry replays only the exact code + request id (`10.35`) |
| `POST /api/bms/retail-local/license-evidence` | Bearer ingestion token (hash stored), `rateLimit()` | Ed25519-signed, hash-chained evidence ingestion; never returns an entitlement decision |
| `POST /api/bms/retail-local/license-status` | Bearer token, `rateLimit()` | Commercial status snapshot for the local page; stale status never becomes a runtime lock |
| `POST /api/bms/retail-local/installations` | Bearer `bmsit_…` installation secret, `rateLimit()` | Best-effort instance heartbeat; stores no source IP |
| `POST /api/installer-reports` | Pages API; `BMS_INSTALLER_REPORTS_ENABLED=true`, `X-BMS-Report-Consent: 1`, 64 KiB, 10/source/hour, 1000/day | Opt-in installer failure report; only allow-listed normalised JSON is kept |
| `GET /api/admin/installer-reports` · `GET`/`PATCH .../[id]` | `authorizePlatformAdminRoute()` | Triage reports (`NEW`/`INVESTIGATING`/`RESOLVED`) on `/admin/installer-reports` |

## GraphQL modules

| File | Covers |
| --- | --- |
| `bmsProducts.ts` | products (`bmsProducts` list plus lazy `bmsProductBySku` configuration detail), categories, stock adjustments and reorder points (`stock.adjust` plus branch access through `userCanAccessLocation`), bulk CSV/XLSX product/menu import (`bmsImportProducts`), catalog variants and sales surfaces, publish readiness (`bmsPublishProduct`), draft configuration cloning (`bmsDuplicateProduct`), shop-maintained customer facts on `BmsProduct` (`allergenCodes`, `allergenInformationProvided`, `dietaryTags`, `foodSafetyNote` from `10.43`; `medicineLabel` from `10.44`; written through the normal `product.edit` upsert, and an empty unreviewed declaration means unknown), and reservation drill-down (`bmsVariantReservations`, gated on `order.view` because the answer carries bill ids and customer contact) |
| `bmsOrders.ts` | order lifecycle transitions, staff create/reorder, invoice projection, shipping-address eligibility |
| `bmsCustomers.ts` | CRM: profile, addresses, tags, merge. Orders, order counts and spending follow the caller's branches. `bmsCustomerOrderDetail(customerId, orderId)` (`customer.view`) returns one purchase's exact sale lines, totals and points. A merge is reviewed: `bmsCustomerMergePreview` (`customer.edit`) returns a ten-minute signed preview with server-counted impact, and `bmsMergeCustomers` requires its `review` input (preview token, reason, verification method, evidence reference, `confirmed`) — old callers without a review are refused. See [../business/crm.md](../business/crm.md) |
| `bmsInbox.ts` | conversations, messages, notes, timeline, diagnostic Inbox message creation (`bmsCreateInboxDiagnosticMessage`). Outbound `status` includes `PENDING`/`PARTIAL`/`SENT`/`DELIVERED`/`READ`/`FAILED` (null = legacy row): LINE/Meta replies commit as `PENDING` before provider I/O; Meta delivery/read webhooks advance confirmed sends without promoting an uncertain or partial row. `bmsRetryMessage` (`inbox.reply`) atomically claims only a `FAILED` push message as `PENDING` before external I/O. Assignment, helper, status, tag, unread and note writes recheck Sales scope under a tenant transaction; mutation audit and note mentions commit with the write, with notifications after commit |
| `bmsChannels.ts` | per-tenant channel credentials (settings page) + Channel Health status/test (`bmsChannelHealth`, `bmsChannelHealthCount`, `bmsTestChannel`) + realtime signal probe (`bmsEmitInboxDiagnosticEvent`); saving, testing and the Messenger profile are refused to a user limited to branches |
| `bmsPurchase.ts` | supplier purchase orders; `bmsReceivePurchaseOrder(id, items, idempotencyKey)` (`purchase.receive`) — see § transition routes for the retry ledger and lot/expiry rules |
| `bmsBankReconciliation.ts` | `10.110` bank accounts, statement imports/entries, match candidates/links, month periods — `bank_reconciliation.view`/`.import`/`.review`/`.close`, feature-flagged (see § Bank reconciliation) |
| `bmsPayments.ts` | payment submission/confirmation/refund |
| `bmsShipping.ts` | shipments, tracking, carrier sync (`bmsSyncShipmentLive`), labels |
| `bmsCoupons.ts` | discount code CRUD + usage history (`bmsCoupons`, `bmsCouponRedemptions`) |
| `bmsProductPromotions.ts` | buy-X-get-Y / N-for-a-price offers and, since `10.41`, cross-SKU `BUY_A_GET_B` (`buySize`, `giftSku`, `giftSize`; direct-stock retail variants only), store-wide or per branch (`bmsProductPromotions`, `bmsPromotionLocations`, `bmsUpsertProductPromotion`, `bmsDeactivateProductPromotion`) — reads `product.view`, writes `product.edit`; branch-restricted staff (`bms_user_allowed_locations`) may only set offers for their own branches and never a store-wide one |
| `bmsRestaurantFloorAdmin.ts` | restaurant areas, tables, drag-and-drop floor layout and the printable table QR (`9.59`, `9.60`): `bmsRestaurantFloorAdmin`, `bmsRestaurantFloorLocations`, `bmsRestaurantTableQr`, `bmsIssueRestaurantTableQr`, plus area/table create-rename-reorder-delete, `bmsSaveRestaurantFloorLayout` and `bmsSetRestaurantCustomerTableDetails(locationId, publish)` (`10.51`, opt-in publication of area labels and capacity-grouped table counts to customer chat). All of it uses one permission, `restaurant.floor.manage`, and every operation additionally resolves the owning branch (from the locationId, or from the area/table row when that is all the argument list carries) and rejects a branch outside the caller's `bms_user_allowed_locations` scope — rotating a QR invalidates the sticker physically on another branch's table and cuts the guests seated at it |
| `bmsAr.ts` | credit accounts, invoice aging, receivable ledger, non-cash collection and write-off (`9.30`). Selling on credit and collecting **cash** are absent by design — those live on `/api/pos/*`, because cash has to reach the drawer of the shift that is actually open |
| `bmsRevisions.ts` | revision history list/detail/compare for products, orders, payments, shipments, and purchase orders (header + line items) |
| `bmsReports.ts` / `bmsDashboard.ts` | analytics plus Phase 1 daily actions and advisory inventory intelligence (`bmsActions(limit, group, offset)` — `group` is `ALL`/`NEW`/`ACCEPTED`/`HISTORY`, `bmsActionMetrics`, `bmsInventoryActionCenter`) |
| `bmsPharmacy.ts` | pharmacy intake/queue/protocols/policies, plus the `10.45` guidance-template lifecycle (see § Pharmacy guidance editor) and the `10.111` Administrator licence form (see § Pharmacist licence records) |
| `bmsStoreProfile.ts` | store profile and the `10.46` emergency directory (see § Emergency directory) |
| `bmsAiQuality.ts` | AI quality review plus the `10.53` answer-evidence reads (see § Customer answer evidence) |
| `bmsMailLog.ts` | read-only platform mail log (`bmsMailLog`, `bmsMailLogEntry`, `bmsMailLogStats`) — platform admin only; `provider` is `sendgrid`, `gmail` or `smtp` (`10.59`) |
| `bmsFollowups.ts` | follow-up automation plus separately permissioned retention queue/analytics; `bmsRefreshRetention(existingOnly: Boolean = false)` requires Business/legacy/Local for generation; existing-only conversion/expiry and old-case transitions survive downgrade |
| `bmsReportEngine.ts` | generated report export history + on-demand XLSX/CSV/PDF generation (`bmsGeneratedReports`, `bmsGenerateReport`); tax/stock-ledger exports persist their location scope and re-check it on history, download and email, while `VAT_SALES` additionally requires `tax.document.view` and `VAT_PURCHASE` requires `expense.view` at every one of those boundaries |
| `bmsReportSchedule.ts` | sales digest subscription config + delivery history (own tenant: `bmsReportSubscription`/`bmsReportDeliveries`/`bmsUpsertReportSubscription`/`bmsSendTestReportNow`; platform-wide: `bmsReportSubscriptions`/`bmsReportDeliveriesForTenant`) |
| `graphql/resolvers.ts` (`createSupportTicket`, `bmsSupportTickets`, `bmsUpdateSupportTicket`) | public support intake + platform ticket review/status/comments |
| `bmsAiConfig.ts` | tenant BYOK key config + key tests (`bmsAiConfig`, `bmsSetAiKey`, `bmsRemoveAiKey`, `bmsTestAiKey`), AI usage/points reporting (`bmsAiUsage`, `bmsAiUsageBreakdown`, `bmsAiUsageEvents`, `bmsAiCreditLedger`), the per-recipient AI limit inbox (`bmsAiLimitNotifications`, `bmsReadAiLimitNotification`, `10.55`), platform-only point adjustment (`bmsAdjustAiCredits`), and platform-only provider health (`bmsAiProviderHealth`, `bmsAiProviderHealthCount`, `bmsCheckAllAiProviderHealth`, `bmsTestPlatformAiKey`) |
| `bmsSaas.ts` | platform admin: tenants, plans, signup, drill-down. `bmsChangePlan` and `bmsSetTenantPlan` both require database-verified platform admin — shop access is not payment evidence |
| `bmsAssistant.ts` | staff AI assistant (`bmsAssistant` + additive `bmsWorkAssistant`) — shared tool-calling runtime filtered by caller RBAC; the work surface adds bounded page context, citations and links; sensitive tools return proposals instead of executing. `bmsPharmacyAssistantTest` (Pharmacy Intake Lab simulator) requires `pharmacy.assessment.read`, the same permission as its menu entry |
| `bmsPos.ts` | POS back-office: locations (`bmsUpsertLocation` re-checks the actor's branch scope, carries the `10.52` `parking` object; `bmsManageableLocations` lists the branches a `location.manage` holder may edit), devices/pairing tokens (`bmsIssuePosDeviceToken`, `pos.device.manage`, commits the new token hash and a credential-free `pos.device.token.issue` audit in one tenant transaction; `/admin/pos-devices` renders the one-time credential plus an HTTPS origin as a locally generated pairing QR — no new operation, and closing the QR does not revoke the token), cashier PIN/account-mode management, shift open/close, lot listing/reconciliation, VAT settings, tax document issuance, e-Tax queue status, product pack/barcode setup. Counter selling is **not** here — the browser register uses `/api/pos/*` and the native register uses `bmsPosDevice.ts` |
| `bmsTaxReports.ts` | Branch-scoped tax-document list and sales-tax summary (`tax.document.view`), including buyer tax identity and reconciliation exceptions; every read intersects `bms_user_allowed_locations` |
| `bmsExpenseDocuments.ts` | Tenant-scoped expense evidence, input-VAT/withholding summaries, idempotent creation and reason-required voiding (`expense.view` / `expense.manage`). Since `10.37` the same mutation records `SUPPLIER_CREDIT_NOTE` / `SUPPLIER_DEBIT_NOTE` with `receivedDate`, `referenceDocumentNo` and `adjustmentReason`; the VAT claim month is the month received |
| `bmsPosDevice.ts` | Device-scoped surface for the native register (`apps/mobile`), authenticated by a device Bearer token plus a cashier PIN re-checked on every mutation — not by an admin session. Covers selling, returns/void, shift and drawer, restaurant checks/kitchen, branch stock transfers and counts, and board-game sessions/library. Tenant, branch, device and shift are derived from the authenticated device and are never accepted as input; money/stock/document mutations require `idempotencyKey`, and a key already spent on a different request body is refused as `CONFLICT` (`reason: IDEMPOTENCY_CONFLICT`), never a 500. Every operation calls the same `lib/bms/*` service the REST route calls — one adapter never calls the other |
| `bmsMobileOperations.ts` | The remaining mobile back-office gaps that are not device-scoped. Ordinary `getTenantId(ctx)` + `requirePermission()` resolvers over the same services as their REST compatibility routes |
| `bmsStockCapabilities.ts` | Multi-store stock model (`9.40`–`9.41`, `9.51`): tenant capability overrides (`bmsStoreCapabilities`, `bmsUpsertStoreCapability`, `bmsResetStoreCapability`), per-product stock policies (`bmsProductStockPolicy`, `bmsUpsertProductStockPolicy`), versioned recipes and grouped modifiers (`bmsProductRecipes`, `bmsProductModifiers`, `bmsUpsertProductRecipe`, `bmsUpsertProductModifier`), readiness (`bmsProductReadiness`), the kitchen station master (`bmsKitchenStations`, `bmsUnmappedKitchenStationNames`, `bmsCreateKitchenStation`, `bmsUpdateKitchenStation`, `bmsArchiveKitchenStation` — `9.54`, read `product.view` / manage `product.edit`), kitchen tickets and wastage. Reads use `product.view` / `order.view`, model edits use `product.edit`, ticket moves use `restaurant.kitchen.update`, and write-off uses `stock.adjust`. Modifier surcharge and group constraints are server-owned and re-resolved during order creation. Recipe composition/SOP (`10.62`) adds `directItems`, pinned `subrecipes { recipeId qty }`, and ordered `sopSteps` to the existing recipe mutation/read. Legacy `items` remains the compiled BOM on reads; writers must choose either `items` or `directItems`, and may not flatten away existing pins. Omitted pins/SOP preserve existing content; changed content returns a new id/version. Tenant and actor remain server-derived. |

Restaurant menu planning (phase 6): query `bmsRestaurantMenuPlan(input: BmsRestaurantMenuPlanInput!)`
requires product.view + report.view before deriving tenant and calling the service. Input has a source
note, nullable daily fixed cost, target profit, 2–12 distinct recipe/scenario items and optional bundle
parts/scenario. All assumptions are validated before I/O; no tenant, cost, sales authority or mutation.
Result status OK/INVALID_INPUT/NOT_FOUND with errorCode, per-recipe estimates and nullable analysis.
Missing and foreign recipes share NOT_FOUND without partial results. Infrastructure errors propagate.
Analysis states COMPLETE/INCOMPLETE_COST/INCOMPLETE_DEMAND/NO_DEMAND; groups STAR/PLOWHORSE/PUZZLE/DOG/
UNCLASSIFIED. Bundle uses existing price-plan status/target contracts. See inventory phase-6 formulas,
limits and explicit manually supplied demand basis; this endpoint never queries historical sales.

Restaurant price planning (phase 5): query `bmsRestaurantPricePlan(input: BmsRestaurantPricePlanInput!)`
requires product.view + report.view and derives tenant on the server. No mutation. Validates assumptions
before reading the existing recipe estimator. Returns typed status OK/INVALID_INPUT/NOT_FOUND,
errorCode, estimate (recipe version, observation time, full cost evidence) and scenario results.
Missing and foreign recipe ids share NOT_FOUND. Infrastructure/auth failures remain errors.
Per-scenario states: COMPLETE/INCOMPLETE_COST/INCOMPLETE_FIXED_COST/NON_POSITIVE_CONTRIBUTION;
target-price states COMPLETE/NOT_REQUESTED/INCOMPLETE_COST/UNREACHABLE. Nullable outputs preserve
unknown evidence; zero revenue has no contribution-margin percentage. See inventory phase-5 formulas
and limits. No tenant, authoritative unit cost, branch financial data or actual selling-price write
is accepted from the caller. Full schema is generated in the same change.

Operating-cost reconciliation (`10.64`): `bmsOperatingCosts(month: String!)` requires report.view +
expense.view + delivery.settlement.view and unrestricted all-branch access. YYYY-MM input; output
ALL_BRANCHES/THB rows with source fingerprints/review versions, separate operating/GP/depreciation
and known totals, nullable reviewedTotal, complete/truncated/unresolvedCount. No caller scope.
`bmsReviewOperatingCost(input)` additionally requires expense.manage. Inputs: sourceKey,
sourceFingerprint, expectedVersion, disposition, reason, confirmed=true; duplicateKey only for
DUPLICATE; startMonth/lifeMonths/residual only for DEPRECIATION. Source eligibility/amounts are
server-derived. Exact retry returns saved version. Stale source/version: CONFLICT; scope: FORBIDDEN;
invalid business input: BAD_USER_INPUT. Infrastructure errors are not recast as validation.
No new REST/AI/native adapter or financial ledger write. See inventory phase-4 semantics.

Recipe planning (`10.63`): `bmsRecipeCostEstimate(recipeId: ID!)` requires `product.view` and derives
tenant from context. Missing/foreign ids return null; malformed UUIDs are `BAD_USER_INPUT`. Output
includes version, current-catalog observation time, leaf cost provenance, known subtotal, missing
ingredient count and nullable complete batch/unit totals. It never writes or supplies bill costs.
`bmsImportRecipeWorkbook(cells, commit, previewToken, updateCostSkus, acknowledgeWarnings)` needs `product.edit`. The browser
sends only the known cells of the workbook; the server validates and recalculates them. `commit: false` writes nothing. A commit
needs the token of the preview that was confirmed; otherwise it returns `CHANGED` with a new preview. Issues carry a code, a cell
and parameters, and `recipeWorkbookMessages.ts` words them.

`bmsUpsertProductRecipe` adds optional `costAssumptions { labor electricity gas }`, each null or
`{quantity rate source}`. Omission preserves existing assumptions; explicit null clears all; a provided
object replaces all three categories. These are whole-batch values INCLUDING child preparation;
labor uses person-minutes/THB per hour, electricity kWh/THB per kWh, gas kg/THB per kg. Every supplied
category needs a source even when quantity is zero. Editing amounts/source creates a recipe version
under existing `product.edit` and transactional audit; no new permission or AI tool is introduced.

Yield, Q-Factor and food cost: `directItems[].yieldPercent` (above 0, at most 100, two decimals) and `costAssumptions.qFactor
{ percent source }` are optional; omitting either keeps the saved value, null clears it. The estimate adds `yieldPercent`, `usableQty`
and `usableUnitCost` per ingredient, `qFactor`, `foodBatchCost`, `foodUnitCost` and `foodCost { status sellingPrice netRevenue
foodCostPercent }` with status COMPLETE/COST_UNKNOWN/PRICE_UNKNOWN/VAT_UNKNOWN. Price-plan scenarios accept `targetFoodCostPercent` and
return `foodCostPercent`, `targetFoodCostPrice` and `targetFoodCostStatus` (COMPLETE/NOT_REQUESTED/INCOMPLETE_COST). Menu plans share
the scenario type but return null for these fields.

Most resolvers follow the same shape: `requirePermission(ctx, "<resource>.<action>")` →
`getTenantId(ctx)` → call the matching `lib/bms/*.ts` function → optionally `audit(ctx, ...)`.
The permission catalog lives in `lib/bms/permissions.ts` (`BMS_PERMISSIONS`) and is read
dynamically by the `/admin/permissions` UI — adding a permission there does not require touching
any frontend permission list. `bmsChannels.ts` is a deliberate exception: it gates with a plain
`requireTenantAdmin(ctx)` (any admin role in the tenant) instead of a `BMS_PERMISSIONS` entry — no
permission was ever added for channel config, so Channel Health reuses the same gate rather than
introducing one just for itself.

**User/staff management is a two-layer gate**, not a plain `requirePermission`. `requireUserAdmin()`
(`graphql/resolvers.ts`) fronts `users`/`user`/`upsertUser`/`uploadAvatar`/`deleteUser`/`deleteUsers`
and answers only "may this caller open the Users module?" — platform admin or tenant `Administrator`
short-circuit through, any other role needs `user.view` (reads) / `user.manage` (writes), seeded to
`Manager` for every tenant by migration `7.78`. *Which rows* the caller may touch and *which roles*
they may assign is a second, independent layer: `lib/bms/staffRoles.ts` defines a role rank
(`Administrator` 100 · `Manager` 60 · `Sales`/`Warehouse`/`Staff` 20 · `Subscriber` 0) and
`lib/bms/userAdmin.ts` enforces it server-side — a caller may only manage a role **strictly below**
its own. Three rules there are load-bearing and must not be relaxed:

1. the target's role is always re-read from Postgres, never taken from the request;
2. a row with `is_platform_admin` is untouchable regardless of rank (a platform admin is an ordinary
   `users` row carrying a `tenant_id`, so a low-ranked one sitting in the shop would otherwise be a
   password-reset takeover path);
3. the requested role is resolved against `roles` **before** any write and an unknown name is
   rejected — the DB trigger `trg_users_sync_role_and_role_id`
   (`db/migrations/001_normalize_roles_phase1.sql`) silently `INSERT`s a new global role row for
   unrecognized `users.role` text, so `upsertUser` writes `role_id` only and never raw role text.

Tenant-scoped callers cannot list or open platform-admin identities, even when such a row carries
their `tenant_id`. Where a caller may see such a row, `/admin/users` shows a "Super Admin" tag before
the shop role from `is_platform_admin` (display only; no API or permission change). Mutations re-check and lock target rows, role rows, and the tenant quota inside
the same transaction as the write; batch deletes lock targets in stable UUID order and never choose
another member of the deletion batch as a conversation assignee. These checks close both cross-tenant
visibility and role/quota time-of-check-to-time-of-use gaps.

Because `/admin/permissions` itself stays behind `requireSuper` (`bmsDashboard.ts`), a `Manager`
can never grant `user.manage` to anyone — only the shop `Administrator` can, which also makes
unticking it the kill switch for this feature.

### POS + backend recheck changes (2026-12-07)

No migration. Ledger: [pos-backend-recheck-2026-12-07.md](pos-backend-recheck-2026-12-07.md).

- `bmsAdjustStock(..., idempotencyKey: String)` — optional retry key stored in
  `bms_inventory_operation_idempotency` (`9.88`); the same key replays the first result, a different
  request with that key is refused. The admin bulk dialog sends one key per row.
- `BmsIssueStoreCreditInput.idempotencyKey` — optional; with no `code`, the card code is derived
  from the tenant and key, so a retry returns the same card instead of issuing a second one.
- `report.view` resolvers, saved single-location reports, the shift overview/export
  (`/api/bms/pos-shifts`) and admin open/close shift stay inside the caller's
  `bms_user_allowed_locations`: one branch is the default, several must be picked, an outside branch
  answers `NOT_FOUND`/404. The tenant-wide `bmsDashboard` is a known residual.
- `x-scope: web` requests whose storefront user differs from the staff session get `FORBIDDEN`
  (`MIXED_IDENTITY`) instead of staff permissions.
- POS device-only member, recent sale and deposit reads return a masked phone (last four digits).
- `User.createdAt`, `Notification.createdAt` and `Comment.createdAt` are ISO strings.

### Orders and Customer 360 Quick Actions

- `bmsCreateOrder(channel, customerRef, items)` requires `order.create`, derives the tenant and
  editor from the authenticated admin context, and delegates to `createOrder()` for atomic stock
  reservation and order creation.
- `bmsGenerateInvoice(orderId)` requires `order.view` and delegates to `generateInvoice()`. The
  result is computed from tenant-scoped order snapshots and is not persisted.
- `BmsOrder.hasShippingAddress` is a tenant-scoped eligibility field used by the Orders UI. It is
  not the only gate: `shipOrder()` and `createShipment()` independently enforce the same rule before
  moving non-marketplace orders from `PACKING` to `SHIPPED`. Lazada/Shopee are the only marketplace
  exemptions; TikTok is treated as TikTok Chat.

### Shipping carrier sync

`bmsBookShipmentLive(id)` and `bmsSyncShipmentLive(id)` require `shipping.update` and derive the
tenant from the authenticated admin context. Booking uses the shipment UUID as its idempotency key,
runs outside the inventory transaction, persists a retryable `carrier_booking_status`, and never
hides an unavailable/error result behind a successful manual fallback. Sync calls the registered
adapter with a 10-second boundary timeout, then re-locks the shipment and atomically stores normalized
events/status/source without status regression. `bmsShipmentTrackingEvents` requires `shipping.view`.

`POST /api/bms/shipping/sync-carriers` is the cross-tenant polling entrypoint, protected by
`x-cron-secret` and wrapped in `recordJobRun("carrier-tracking-sync", ...)`. Missing credentials and
unverified live adapters are typed/skipped rather than throwing or pretending the carrier accepted
the request. Both scheduler manifests (`apps/web/scheduler/jobs.json` and `bms-cron.yml`) call it every
15 minutes. A failed scheduled job answers `{ ok: false, error: "JOB_FAILED" }`; the reason is only in the
job history and `system_logs`.

### Membership & loyalty (`7.96`)

Reads (`bmsLoyaltySettings`, `bmsMembershipTiers`, `bmsMembers`, `bmsMember`, `bmsLoyaltyLedger`,
`bmsMembersExpiringPoints`, `bmsMemberDiscountPreview`) require `member.view`; enrolment and tier
review require `member.manage`; program settings and tiers require `loyalty.settings`; manual point
adjustment requires `loyalty.adjust` and a mandatory reason. The three report queries
(`bmsLoyaltyOutstanding`, `bmsLoyaltyActivity`, `bmsSalesByTier`) sit behind `report.view` because
outstanding points are an accounting liability, not a marketing statistic. All four permissions are
seeded by `7.96` to Manager, and `member.*` also to Sales and Cashier.

Like coupon redemption, earning and redeeming points are not resolver-level concerns. Redemption
happens inside `createOrder()` alongside `applyCouponInTx()`, and earning happens on payment-confirmed
paths that move an order to `PAID` — `confirmPayment()`, the split-payment confirm, and
`finalizePosSale()` — so every caller gets it without opting in. Tier is re-evaluated after each of
those, outside the transaction, because a failed review must not undo a payment that already happened.

POS uses device-token routes rather than GraphQL: `GET /api/pos/member` (search, three-character
minimum so a till left open cannot page through the customer list), `POST /api/pos/member` (enrol,
requires cashier PIN plus `member.manage`), and `POST /api/pos/member/preview` (read-only discount
preview). The preview must agree with `createOrder()` to the satang or the register's payment rows
will not match the server total and the bill is voided — which is why the arithmetic lives in the
import-free `lib/bms/loyaltyMath.ts` and is covered by `scripts/loyalty-contract.test.mts`.

`POST /api/bms/loyalty/maintenance` (cron secret) expires points FIFO and re-reviews tiers for every
shop with the program on. It is idempotent, and `.github/workflows/bms-cron.yml` now calls it daily
along with the other cron endpoints that previously had no caller at all. That workflow needs
`BMS_APP_BASE_URL` and `BMS_CRON_SECRET` as Actions secrets; without them each job logs a notice and
exits 0, so CI stays green before the app is deployed. `/admin/operations-schedule` reads
`bms_job_runs` and is the place to confirm a job really ran.

### Coupons

`bmsUpsertCoupon`/`bmsDeleteCoupon` require `coupon.manage`; `bmsCoupons`/`bmsCouponRedemptions`
require the lighter `coupon.view` — both seeded only to Manager and Administrator (pricing/margin
impact), not Sales/Warehouse. Redemption is not a resolver-level concern: it happens inside
`createOrder()` (`lib/bms/orders.ts`) itself via `applyCouponInTx()`, in the same DB transaction as
stock reservation, so every caller of `createOrder()` — `bmsCreateOrder`, the customer/AI pipeline,
the `create_order` AI tool, the REST order endpoint, — gets validated, atomic coupon redemption for
free. See [../business/order.md](../business/order.md#coupons-discount-codes) for the full
validation order and the `COUPON_INVALID` result status. `bmsCouponRedemptions(couponId)` has no
backing table of its own; it reads `bms_orders` directly by `coupon_code`.

### Follow-up Automation (MVP core)

`graphql/bmsFollowups.ts` gates every field with real `BMS_PERMISSIONS` entries (not a local
`requireTenantAdmin`, unlike the Coupons/Sales-digest modules above), the same shape as
`bmsCoupons.ts`: `bmsFollowupRules` / `bmsFollowupQueue` / `bmsFollowupHistory` require
`followup.view`; `bmsFollowupAnalytics(windowDays)` also requires `followup.view`; and
`bmsUpsertFollowupRule` / `bmsDeleteFollowupRule` / `bmsRunFollowupsNow` require `followup.manage`.
`bmsRunFollowupsNow` is a manual test trigger (same idea as
`bmsSendTestReportNow`) but calls `runDueFollowups(getTenantId(ctx))` — **always pass the caller's
own tenant id here**; calling the bare cron function would let a tenant-scoped `followup.manage`
grant fire (and be attributed to) every tenant's conversations, not just the caller's own. See
[../business/crm.md](../business/crm.md) and `CLAUDE.local.md` § Follow-up Automation for the rule
engine/stop-condition/scheduler design. The queue query now also returns queue-level heuristics
(`score`, `scoreLabel`, `scoreReasons`, idle minutes, simple customer value context) so the admin
UI can sort and explain which pending jobs look most promising without embedding business logic in
React. The analytics query summarizes 30-day history by goal/intent/day using the same underlying
tenant-scoped tables (`bms_followup_jobs`, `bms_followup_history`, `bms_messages`, `bms_orders`).
The fleet cron discovers due tenants read-only and leases each tenant's jobs inside a tenant
transaction. Scheduling suppresses a repeat for the same inbound customer message but allows a
later inbound message to start a new round. A confirmed provider failure records failed work;
partial or uncertain delivery requires manual review and stops further automatic attempts for
that job. Outcome, history and audit commit together.
See the § "Follow-up automation scheduler" note in [AGENTS.md](../../AGENTS.md) for the durable
invariants.

### Decision intelligence (Q1-Q3)

Phase 1 dashboard reads require `report.view`; `bmsDashboard.couponSummary` additionally needs
`coupon.view` and resolves to `null` without it (the `BmsDashboard` type resolver; every exported
type resolver must be listed in `graphql/resolvers.ts`, checked by
`graphql-type-resolver-wiring-contract`). Action refresh/transitions require `report.manage`;
inventory demand feedback and policy writes use `inventory.adjust`. Recommendations are advisory and
do not create POs or move stock. Phase 2 retention is intentionally independent from follow-up
permissions: `bmsRetentionCases`/`bmsRetentionAnalytics` require `retention.view`, while refresh and
explicit lifecycle transitions require `retention.manage`. The shared `/admin/followup-queue` page
must remain usable when the caller has retention permission but not `followup.view`. Holdout contact
is rejected in `lib/bms/retention.ts`, not merely hidden in React. See
[../ui/dashboard.md](../ui/dashboard.md) and [../ui/retention-engine.md](../ui/retention-engine.md).

### Bulk product import (preview + commit over one mutation)

`bmsImportProducts(items: [BmsProductImportRowInput!]!, commit: Boolean = false): BmsProductImportResult!`
requires `product.edit` (same permission as `bmsUpsertProduct`) and establishes this codebase's first
bulk-operation-with-structured-per-row-result pattern: a single mutation toggled by a `commit` flag
rather than a separate preview query, so preview and commit share one validation path
(`lib/bms/productImport.ts` `runImport()` → `validateProductFields()`) and can never drift apart.
`commit: false` (default) validates only; `commit: true` writes by looping the existing
`upsertProduct()` per row. Row count is capped at `PRODUCT_IMPORT_MAX_ROWS` (500), enforced in the
resolver even though the client also checks it before calling the mutation at all. See
[../business/inventory.md](../business/inventory.md) for the full field mapping, quota, and
duplicate-SKU rules. If a future feature needs a similar "review before you commit" bulk mutation,
follow this same shape rather than inventing a separate preview-only query/REST endpoint.

### Sales digest report subscriptions

Slack destinations must be official `https://hooks.slack.com/services/...` incoming webhook URLs.
The server validates the full URL when staff save it and again before a scheduled or test send;
legacy arbitrary HTTPS destinations now fail without a network call. Redirects are refused. Shops
that previously used a non-Slack relay must replace it with an official Slack webhook before
re-enabling report delivery. This does not change email or LINE delivery.

`bmsReportSchedule.ts` splits into a tenant-facing half and a platform-admin half, both backed by
`lib/bms/reportDigest.ts`:

- Schedule matching, report boundaries, and labels use each store's validated IANA timezone from
  `bms_store_profile.timezone_code`. `Asia/Bangkok` remains the code fallback during rollout or a
  reference-data outage; DST boundaries come from `Intl`, not a fixed UTC offset.

- `bmsReportSubscription` / `bmsReportDeliveries` require an admin session and `report.view`.
  `bmsUpsertReportSubscription` / `bmsSendTestReportNow` require an admin session and `report.email`,
  matching permission to send business reports outside the system. This also applies to legacy
  tenants; package eligibility does not grant staff permissions. The existing permission catalog is
  reused without changing role grants. Upserts additionally enforce package/new-work admission.
- `bmsReportSubscriptions` / `bmsReportDeliveriesForTenant` gate with `requirePlatformAdmin(ctx)`
  (cross-tenant, like `bmsTenants` in `bmsSaas.ts`) and back the platform-only `/admin/report-schedule`
  audit page.
- `bmsSendTestReportNow` calls `sendTestDigest()`, which computes the last 24h as an ad-hoc period
  and writes to `bms_report_deliveries` without mutating the subscription's real
  `last_sent_at`/`last_period_key` — testing configuration never desyncs the real schedule.

### On-demand generated report exports

`bmsReportEngine.ts` is the read/write GraphQL layer for the export flow behind `/admin/reports`,
backed by `lib/bms/reportEngine.ts`:

- `bmsGeneratedReports(limit)` requires `report.view` and returns the tenant's own append-only export
  history, newest first, capped server-side.
- `bmsGenerateReport(input)` also requires `report.view` and calls `generateReport()`, which validates
  `reportType` (`SALES` / `INVENTORY` / `PROFIT`) and `format` (`XLSX` / `CSV` / `PDF`), reads the
  existing report services, optionally drafts a short AI executive summary from those exact facts,
  persists the file to the shared storage/files system, writes a `bms_generated_reports` row, and
  audits `report.generate`.
- The staff AI tool `generate_report` and REST `POST /api/bms/reports/generate` both call the same
  service function. Keep validation, file generation, persistence, and audit inside the service so
  the three entry points cannot drift apart.

### AI usage, credits, and cost reporting

`bmsAiUsage`, `bmsAiUsageBreakdown`, and `bmsAiUsageEvents` expose three deliberately separate
dimensions (migration `7.82`), and a client must not add them together or substitute one for another:

| Field | Means | Not |
| --- | --- | --- |
| `billableCredits` | what the tenant was charged — one credit per *logical* request on a finite plan | not a count of provider calls; it is `0` for every request on an unlimited plan |
| `providerCalls` | actual provider attempts, including tool-loop rounds, validation retries, and OCR fallbacks | not something the customer is charged per-unit |
| `actualCostUsd` | metered cost attributed from provider-reported tokens against the configured rate card | **not a provider invoice**, and it excludes platform-wide health probes |
| `unpricedProviderCalls` | attempts that returned no usage, so their cost is unknown | not zero-cost calls |

`requests` counts `DISTINCT meta.usage_group_id`, so a Qwen→Anthropic slip-OCR fallback is one
request with two provider calls. `actualCostUsd` is nullable on `BmsAiUsageEvent` — when nothing
reported usage, the API returns `null` rather than `0`. Any surface that shows a cost total must also
show `unpricedProviderCalls`, otherwise partially-known cost reads as a complete figure.
`bmsAiCreditLedger` is the append-only credit trail (grant / usage / refund / adjustment) and is where
an automatic refund appears when a reservation ends without a provider call, including the 15-minute
stale-reservation sweep. `bmsAdjustAiCredits` is the manual adjustment path; the monthly row is locked
so two adjustments cannot be computed from the same balance. Since the `10.56` recheck it requires
database-verified platform admin (as do `bmsChangePlan` and `bmsSetTenantPlan`), because a shop could
otherwise self-issue points or an unlimited plan.

Gates as implemented: `bmsAiConfig`, `bmsAiUsage`, `bmsAiUsageBreakdown`, `bmsAiCreditLedger` and the
key mutations need an authenticated `admin`-scope session of the tenant; `bmsAiUsageEvents` needs
`ai_quality.view`; provider health needs platform admin. Credits are presented as **AI points**
(`10.73`/`10.101`/`10.102`: Free 100/month, Pro 1,000, Growth 2,500, Business 5,000 after rollout-month
grace, Enterprise 10,000; the catalogue is editable data in `bms_plans`; the month resets
at 00:00 Asia/Bangkok on the first). `BmsPlan.ai_credits_monthly` and `max_ai_messages_month`
remain the effective allowance. Nullable `ai_credits_next_monthly` and `ai_credits_change_at`
announce the pending change and ISO timestamp, then become null when it takes effect. Old clients
can keep selecting existing fields. There is **no per-shop USD cap**: the `10.54` shared-budget fields on `BmsAiUsage` are
kept for compatibility and report limit/remaining `-1`, status `NORMAL`, `blocked: false`, while real
spent/reserved totals stay available. `billingMode` is `PLAN_POINTS`, or `LOCAL_OWN_KEY` /
`LOCAL_UNCONFIGURED` on Retail Local, where usage is metered without point charges.
`bmsAiLimitNotifications` / `bmsReadAiLimitNotification` (`10.55`) are the caller's own points
notices (80%, 90%, exhausted, recovered), read and acknowledged per recipient and tenant. Policy:
[../ai/usage-cost-audit.md](../ai/usage-cost-audit.md).

### Support tickets

`createSupportTicket` powers the public `/support` form. It needs no login, so it is rate limited
before any write (`enforceAuthRateLimit`: 5 per sender address and 20 per IP per hour; excess calls
get `RATE_LIMITED`). It persists the ticket row, best-effort emails the support inbox, and returns a ticket code the user can keep for follow-up. Platform
admins review tickets through `bmsSupportTickets`, change status and leave internal notes through
`bmsUpdateSupportTicket`, and the resolver appends those notes to `support_ticket_comments` so the
status trail stays visible. The UI is intentionally BMS-specific rather than a generic contact page.

### Revision history GraphQL

`bmsRevisions.ts` exposes the read-only revision browser used by `/admin/revisions`:

- `bmsRevisionHistory(kind, entityId, limit)` lists recent snapshots. `kind` is one of `products`,
  `orders`, `payments`, `shipments`, `purchase` (PO header), or `purchaseItems` (PO line items).
  `entityId` is a search string, not only an exact ID: products search `sku/name/barcode`;
  orders/payments/shipments search their id/status/reference fields; `purchase` searches
  `id/status/note`; `purchaseItems` searches `po_id/product_sku/size` (line-item history is grouped
  by its parent PO id, since the line-item's own id is an internal bigserial).
- `bmsRevisionDetail(kind, revisionId)` returns one snapshot and its editor label.
- `bmsRevisionCompare(kind, fromRevisionId, toRevisionId)` returns field-level JSON diffs between
  two snapshots.

Each query gates through the matching read permission (`product.view`, `order.view`, `payment.view`,
`shipping.view`, or `purchase.view`) and tenant id from the authenticated admin context. The purchase
snapshots are populated by the revision trigger on every `receivePurchaseOrder()`/
`cancelPurchaseOrder()` write; both now thread the acting admin id into `beginTenantTx()` so the
Editor column shows who received/cancelled rather than `system`.

### Inbox realtime

The admin Inbox subscribes to `bmsInboxChanged` over the WebSocket gateway. Webhook processing
publishes a small tenant-scoped invalidation event after the conversation and its messages are
committed. The event contains only the conversation ID, change kind, and timestamp; the UI then
refetches through the normal `bmsConversations` / `bmsConversation` queries so existing RBAC and
tenant scoping remain authoritative. The first event refreshes immediately; sustained bursts are
coalesced to at most two list queries per second with a guaranteed trailing refresh. The existing
20-second conversation-list poll remains a recovery path for a missed socket event.

When `MESSAGES_CHANGED` targets the conversation currently open in Inbox, the browser clears that
conversation's unread state optimistically and persists `bmsMarkConversationRead`. A successful
transition publishes the narrower `READ_CHANGED` event; clients apply that authoritative zero to
their list/detail caches without refetching either query. This avoids the old self-triggered
list/detail request loop while other operators still see the read state in realtime. A
rendered-message guard and the 20-second list poll cover delayed or missed socket events. Because
Apollo normalizes list/detail conversation objects, the active list item's `unread > 0` state is
also observed directly rather than relying only on timestamp differences. An operator therefore
does not need to click the already-open conversation again.

The active chat pane treats a position within 120 pixels of the bottom as pinned. New messages keep
a pinned pane at the bottom, while a pane scrolled into older history preserves its position and
shows a local `ข้อความใหม่ N` jump control. Staff-originated sends always return to the bottom.
Deferred content resizing (for example an image finishing loading) follows the same pinned-state
rule, preventing attachments from either hiding the newest message or pulling an operator away
from older history.

LINE profile sync is a second, non-critical invalidation source. After the Inbox write/reply path,
the LINE webhook best-effort fetches the user's LINE display profile, stores it on
`bms_customer_identities`, then publishes `CONVERSATION_CHANGED` for any affected conversation so
open Inbox screens can replace the raw LINE userId with cached display name/avatar. This sync must
remain cache-backed and short-timeout; GraphQL read resolvers and React list rendering must never
call external profile APIs.

The same LINE webhook path best-effort syncs the receiving LINE OA/bot info into
`bms_tenant_channels.extra`. Inbox GraphQL exposes this cached channel source as
`sourceDisplayName`, `sourceHandle`, and `sourceAvatar`, allowing operators to see which OA/shop the
customer messaged without extra API calls during page rendering.

Diagnostics use the same subscription path. `Emit` intentionally uses a `diag:{channel}:{probeId}`
conversation ID that does not exist in `bms_conversations`; it validates PubSub/WebSocket delivery
only. `Create Msg` writes a real diagnostic conversation/message first, then publishes
`MESSAGES_CHANGED`, so the normal Inbox list should update immediately. The diagnostics matrix
keeps `IN real`/`OUT real` from Channel Health separate from `IN diag`, which is read from the
latest diagnostic message rows.

This describes current behavior, not a production-complete delivery guarantee. The 2026-09-10
hardening removed the WS default-tenant fallback, requires `inbox.view`, and replaces raw cookie/JWT
gateway auth with a short-lived ticket minted after strict revocation, fresh identity, acting-tenant,
permission, and location checks. Direct legacy Inbox Pub/Sub still has a commit-to-publish loss
window and no replay. Keep the 20-second poll enabled until Inbox writes use the transactional outbox
and the recovery tests and staged rollout in the
[realtime production audit](realtime-production-audit.md) are complete. The accepted target contract
is recorded in [ADR 001](decisions/001-transactional-realtime-invalidation.md).

`POST /api/bms/realtime/ticket?scope=admin|web|android|pos` is the only socket credential minting path.
It returns `{ ticket, expiresAt }` with `Cache-Control: no-store`; tenant, permissions, and allowed
locations are server-derived. The gateway accepts only `connectionParams.ticket`, permits one
subscription field per operation, and exposes `/healthz`, `/readyz`, and local `/metrics`. Legacy
chat/post subscriptions that still require resource membership are disabled in production.

## Auth scopes

The GraphQL HTTP context recognizes four scopes carried via the `x-scope` header on the
GraphQL endpoint (`app/api/graphql/route.ts`): `admin` (cookie session, the BMS admin panel),
`web`, `android` (user Bearer token), and `pos` (POS-device Bearer token). POS context is handled by
`requirePosDevice()` rather than `requireAuth()` because a device is not a user; each protected
operation then verifies its cashier/approver PIN and named permission. See
[system.md](system.md) for how tenant/RBAC context is derived once authenticated.

Public web pages are intentionally session-aware: when a browser already has an admin cookie, the
`web` scope may reuse that existing admin identity instead of forcing a separate `/login` session.
This keeps landing/self-service surfaces aligned with the active admin session while preserving the
explicit `admin` scope for `/admin/*` routes and RBAC-gated admin operations.

**Login identity (migration `7.75`):** usernames and email addresses are canonicalized with trim +
lowercase before lookup or persistence. Application input also uses Unicode NFKC normalization, so
case/full-width variants of the same public username resolve to one identity. Postgres unique
expression indexes on `lower(btrim(email))` and `lower(btrim(username))` close concurrent-register
and direct-SQL races; the migration refuses to guess if historical case-only duplicates already
exist and requires those accounts to be resolved first. Public registration validates username,
email, phone, and bcrypt's 72-byte password boundary on the backend, reserves system-like handles,
and does not issue a login cookie until email verification. `loginUser`, `loginAdmin`, legacy
`login`, social login, mobile login, and password-reset lookup all use the same canonical identity.
Auth attempts use Redis-backed IP + hashed-identity rate limits across instances. If Redis cannot
check a counter, the attempt is denied until it recovers.

Google social login verifies the ID token signature, issuer, expiry, audience, subject, and verified
email through `google-auth-library`; decoding JWT claims without verification is forbidden. Facebook
login accepts only a valid debug-token response whose `app_id` and `user_id` match the configured app
and `/me` response. `FACEBOOK_APP_SECRET` is server-only; the old
`NEXT_PUBLIC_FACEBOOK_APP_SECRET` name is not accepted at runtime and must never be injected into a
client build.

Social provider visibility and execution are controlled by the global `bms_social_auth_settings`
rows. Platform administrators can enable Google or Facebook independently for public login, Admin
login, and shop signup, but a switch becomes effective only when the corresponding runtime
credentials are complete and consistent. `socialAuthAvailability` is deliberately public and returns
only provider booleans; `bmsSocialAuthSettings` and its confirmed update mutation are platform-admin
only. Every social mutation checks the server-side effective setting before verifying a provider
token, so a hidden button cannot be bypassed with a direct GraphQL request.
Setting updates patch one surface at a time under a row lock, reject a new enable while provider
configuration is incomplete, and write their before/after values to the global setting event log.
Signup attempts are rate-limited before any provider call. The first verified social login may bind
an unlinked password account; subsequent login uses the unique provider user id, and a conflicting
provider binding is rejected instead of being replaced by an email match.

Email verification and password-reset consumption are single atomic SQL statements, so one token
cannot succeed twice under concurrent requests. Admin login additionally rejects public Subscriber
accounts rather than issuing them an admin cookie.

Password-reset tokens are stored as SHA-256 hashes (`password_reset_tokens.token_hash`), expire after
15 minutes, and are invalidated when email delivery fails. Production reset URLs require an explicit
HTTP(S) `NEXT_PUBLIC_BASE_URL`; they must not silently fall back to localhost. Resetting a password
increments the user's admin session version so existing admin JWTs stop working on their next request.

**Admin session lifetime (2026-07):** `loginAdmin` (`graphql/resolvers.ts`) signs the JWT and sets
`ADMIN_COOKIE`'s `maxAge` from the same `sessionMaxAgeSec` value, so the two can't drift apart —
Administrator (full RBAC permissions) gets a 1-day session; Manager/Sales/Warehouse get 7 days.
Admin session ids are stored in Redis, so logout can revoke an admin token before JWT expiry.
Registry failure denies login and admin requests; logout reports 503 without clearing the cookie
when revocation cannot be confirmed. Expiry itself is enforced only
when the *next* request is made: `verifyTokenString()`
(`lib/auth/token.ts`) swallows `jwt.verify()`'s `TokenExpiredError` and returns `null`, `requireAuth()`
(`lib/auth.ts`) then throws `UNAUTHENTICATED`/`reason: "backend_admin"`, and the Apollo `errorLink`
(`lib/apollo.ts`) catches that to clear the cookie and redirect to `/admin/login`. There is no
client-side timer — an idle tab with no polling keeps showing stale UI until it makes a request, but
in practice the admin sidebar's own polling (unread count/channel health every 15s, AI usage every
60s) triggers the redirect within about a minute of real expiry.

Every admin GraphQL request, `/api/auth/me` and (since the file-security hardening)
`authorizeAdminRoute()` also refreshes role, tenant, platform-admin status, tenant activity, and
`admin_session_version` from Postgres. The same refresh re-reads the display-only `name`,
`username` and `avatar`, which are never trusted from the JWT, so a profile or avatar change reaches
the admin sidebar/header without signing in again. Role/password changes increment that
version, and deletion or tenant deactivation makes refresh fail, so stale JWT claims cannot retain
permissions for the rest of their nominal lifetime. The Redis check remains an additional explicit
logout mechanism rather than the source of role truth.

`users.username` is nullable for email-only accounts. GraphQL `User.username` is nullable as well;
callers that display an identity use the existing name/email fallback instead of treating a missing
username as a failed request.

## Operational list search

The admin UI now relies on server-backed search for the main operational tables:

- `bmsOrders(search, status, limit, offset)`
- `bmsPurchaseOrders(search, limit, offset)`
- `bmsPayments(search, orderId, status, limit, offset)`
- `bmsShipments(search, orderId, status, limit, offset)`
- `bmsCustomers(search, limit, offset)` (existing)

UI callers debounce the input, then re-run the GraphQL query. Search is intentionally implemented
at the resolver/service layer rather than as a client-only table filter so results remain correct
when the dataset is larger than the currently loaded page.

## Public/self-service GraphQL surfaces

- `bmsPublicPlans` powers the public landing page pricing cards.
- `bmsSignup` powers `/shop-signup`. It stores an expiring pending request and emails a verification
  link; it does not create a tenant or user yet. `bmsVerifyShopSignup` consumes that link atomically,
  then creates the free tenant and Manager account. Repeated unverified requests keep independent
  tokens, so an attacker cannot invalidate the real owner's link; the first valid verification creates
  the account and consumes the remaining requests for that email.
  The signup page stops waiting after 45 seconds, aborts its HTTP request, and keeps a visible
  error with inbox/spam guidance. A timeout means the outcome is unknown: it does not undo the
  pending request or a delivered email, and no retry is automatic. The shared mailer uses native
  provider timeouts (SendGrid: 20 seconds; Gmail and the generic `MAIL_PROVIDER=smtp` relay: DNS 5
  seconds, connect/greeting 10 seconds each, socket inactivity 20 seconds) so a stalled provider does
  not retain a request for minutes. The SMTP relay (`SMTP_HOST`/`SMTP_PORT`/`SMTP_USER`/`SMTP_PASS`,
  `MAIL_FROM`) uses implicit TLS on ports 465/2465 and requires STARTTLS on every other port; logging
  it needs migration `10.59`.
- `/shop-signup` also accepts an **optional** `businessArchetype` field and persists it on the
  pending signup row until verification. The verified flow initializes the tenant's first
  store-profile archetype/business-type defaults in the same transaction. This is for onboarding,
  sample-data, and AI-context defaults only; it does not restrict features. See
  [../ui/shop-signup-archetype-spec.md](../ui/shop-signup-archetype-spec.md).
- `bmsOnboardingProgress` and `bmsUpdateOnboardingProgress` persist completed, skipped, dismissed,
  and last-seen onboarding state for the current tenant. The service validates the fixed step
  allowlist before storing it.
- `bmsRestockMetrics` includes recovered subscriptions, customers, orders, and revenue. Revenue
  comes from the linked order-item price snapshot, never from a client-supplied amount.
- `GET`/`POST`/`DELETE /api/bms/onboarding/sample-data` require `product.edit`
  (`authorizeAdminRoute`) and work in production. POST seeds the `STARTER_CATALOG` only; a
  tenant-scoped run ledger (`bms_sample_runs`/`bms_sample_records`, `10.26`) allows one live run,
  resumes a failed run stage by stage, and is the only authority for what DELETE may remove — a
  `FAKE-`/`SAMPLE-` prefix never is. DELETE requires the body confirmation `DELETE SAMPLE`. Unlike
  `/api/dev/fake/*`, it does not use the development fake-seed feature flag.
- `bmsMe`, `updateMe`, and `uploadAvatar` power `/admin/profile` and other self-profile surfaces.

## Recorded monthly net profit (phase 9)

Phase 9 adds the separate read-only `bmsNetProfit(month: String!): BmsNetProfitReport!` query.
Month is 20xx YYYY-MM; caller cannot supply tenant, actor, amounts, location/channel scope or a basis.
Requires report.view + expense.view + delivery.settlement.view + tax.document.view and all-branch
access, with tenant/currency/scope repeated in the serializable service transaction. Expected evidence
rejections return status REJECTED/errorCode; auth/scope remains FORBIDDEN, SQL failures propagate.
OK responses include month/observedAt, coverage flags, exact nullable money strings, known subtotals,
branch/channel groups, bounded diagnostic codes/counts/samples and explicit calculation bases.
Only the dedicated P&L query calculates net fields; `bmsSalesEvidence` remains an evidence adapter
with null net fields. No mutation/new REST endpoint/export replaces existing report behavior.
See inventory.md phase 9 for before-income-tax, catalog-cost, return-reversal and source-gap limits.

## Monthly cost allocation (phase 8)

`bmsCostAllocations(month)` returns typed current/unknown totals, branch/channel groups, source review
state and the latest frozen allocation version. `bmsPreviewCostAllocation(input)` accepts month,
sourceKey and rule `{method,reason,targets:[{locationId,channel?,weight?}]}`; it returns server-derived
amount/allocations, fingerprint and expectedVersion. Methods: DIRECT, EQUAL, WEIGHTED, SALES_GROSS,
SALES_UNITS. Weight is an integer string only for WEIGHTED. Blank/null channel means all channels
within the target branch; overlapping targets reject. Month is 20xx YYYY-MM, at most 100 targets.

`bmsSaveCostAllocation(input)` repeats the preview input plus expectedVersion, previewFingerprint and
confirmed:true. It recomputes against current evidence in its tenant transaction before appending a
version. Caller tenant/actor/amount/result/denominator are not inputs. All operations require report,
expense, delivery-settlement and tax-document read permissions plus unrestricted branch access;
save adds expense.manage. Business rejections stay in data as status REJECTED/errorCode. Permission
failures remain FORBIDDEN; DB failures are not empty successful reports. Exact latest-request retries
return SAVED/replayed:true without another audit. No new REST route or AI tool.

Money is decimal strings. SALES_* means recorded paid product activity after bill discounts, VAT
inclusive, excluding extras/shipping/rounding and BEFORE return/void reversals. It is not net revenue.
STALE allocations are visible but excluded from current groups/totals; INACTIVE source allocations
are retained without being charged again. allocatedTotal=null when evidence/review/allocation is
incomplete; knownAllocated is only the current known subset. Existing profit/POS APIs are unchanged.

## Sales evidence foundation (phase 7)

`bmsSalesEvidence(input: {from, to, locationId?, channel?})` requires `report.view` AND
`tax.document.view`. Tenant and actor are server-derived. The service repeats branch authorization
inside its tenant transaction, including omitted filters. Dates must be valid 20xx ISO calendar
dates, inclusive Bangkok, with at most 366 days. There is no caller tenant, actor, cost or amount.

Returns typed decimal-string totals and day/branch/original-channel groups, source quality counts,
up to 100 diagnostic source-id samples, observation time and explicit calculation bases. Sale,
return claim, returned quantity cost basis, completed refund and completed credit reduction are
separate metrics; tax notes/standalone refunds/back-office returns stay unallocated. `netRevenue`,
`netCost` and `netProfit` are deliberately null: this is phase-7 evidence, not the later P&L API.
`COMPLETE` means no detected gap in the selected read, not complete bookkeeping. `INCOMPLETE` also
covers scan/line caps and legacy/missing evidence; known subtotals are not full financial totals.
The store currency must explicitly be THB; it is labelled current configuration, not sale-time
currency proof. Missing/non-THB configuration returns a review-required rejection.

Phase-7 return completion adds decimal-string `returnKnownMerchandiseGross`, `returnKnownExtrasGross`,
`returnKnownShippingGross`, `returnKnownRounding`, `returnAllocatedVat` and `returnAllocatedExVat` to
totals and group totals. Known component totals come only from validated `10.65` snapshots whose
amount and item identities match the return. These are known subsets, not full totals when gaps exist.
`returnVatBasis = SALE_BUCKET_CUMULATIVE_ALLOCATION_NOT_CREDIT_NOTE`; allocated VAT is embedded in
gross, excludes rounding, and is never added again or substituted for issued credit-note evidence.
`RETURN_VAT_IS_SALE_ALLOCATION` intentionally keeps reconciliation visible; legacy/invalid snapshots
remain `RETURN_COMPONENTS_UNALLOCATED`/`RETURN_SNAPSHOT_INVALID`, and missing VAT remains explicit.
The existing POS REST/GraphQL return inputs/responses, authentication, cashier approvals and money
semantics do not change; clients cannot supply or rewrite financial snapshots. No new mutation.

Validation/evidence rejections return `status: REJECTED` plus `errorCode`, with null totals and empty
groups/issues/samples. Permission failures remain GraphQL FORBIDDEN, never logout. Infrastructure
errors are not transformed into empty successful reports. No mutation, AI exposure, price publication,
new REST route, UI change or replacement of existing report queries. Regenerate schema.graphql with
schema:export. Real SQL/RLS/consistency/performance tests remain deferred; DB-free tests use fakes.

## Board-game profit and utilization

`bmsBoardGameAnalytics(input)` is a typed GraphQL read requiring `report.view`. Input is an inclusive
20xx ISO calendar range of at most 92 days plus optional `locationId`, `areaId` and granularity. Tenant,
actor, allowed branches and timezone are server-derived; a branch-scoped actor cannot omit the branch
to widen the query. Output keeps decimal money as strings and includes totals, table/area rows,
weekday-hour heatmap, top frozen offers, queue/pass/library observations, completeness, truncation and
bounded issue counts. Product cost/gross profit are nullable and are omitted with `COST_HIDDEN` when
the caller lacks both `product.view` and `tax.document.view`; other metrics remain available.

`bmsBoardGameBranchHours(locationId)` requires `report.view` and repeats branch scope. The
`bmsUpsertBoardGameBranchHours(input)` mutation requires `board_game.floor.manage`, exactly seven
distinct weekday rows, an effective date, valid 24-hour times or an explicit closed day. It writes the
hours and `board_game.branch_hours_upsert` audit in one tenant transaction. Neither operation accepts
a tenant or actor from the caller.

The analytics query returns `{status, code, report}`; branch-hour reads/writes return
`{status, code, hours, locationId, effectiveFrom}`. Expected validation rejections remain in `status`,
with no report/empty hours; authentication/permission failures remain GraphQL errors. Every returned
hour includes its required `effectiveFrom`, including immediately after saving.

The existing `bmsGenerateReport` mutation accepts `reportType: BOARD_GAME_ANALYTICS` with date range,
optional branch and `areaId`, and `format: XLSX`; other formats are rejected and AI summary is disabled. The same
branch and cost-disclosure rules are reused. No REST endpoint was added. Staff-only AI reads
`get_board_game_top_games` and `get_board_game_table_revenue` reuse this service with costs
withheld; `list_board_game_report_branches` supplies bounded, actor-scoped branch choices and
the current date in the report timezone. All require `report.view`; none is a customer tool.
`get_board_game_report` adds SUMMARY/HEATMAP/OFFERS and product PROFIT (the latter also rechecks
`product.view` + `tax.document.view`). Read-only `get_board_game_live_operations` and
`get_board_game_pass_balances` mirror the existing `board_game.session.manage` read permission;
`get_board_game_library_report` uses `board_game.library.view`. All validate server-derived
tenant/actor branch access, return bounded allowlisted data and omit customer identity. These add
no endpoint or schema. `generate_report`/`email_report` now forward branch/area filters for
BOARD_GAME_ANALYTICS only; XLSX/date constraints and confirmation semantics remain enforced.

## Fish-dock owner REST

`GET /api/bms/fish-owner?day=YYYY-MM-DD` composes branch-scoped receipt, lot, production,
sale/valuation, delivery-plan and AR evidence. It requires `report.view`, `purchase.view`,
`product.view`, `shipping.view` and `ar.view`. `POST` requires an explicit `confirmed` flag and
uses action-specific `inventory.count.apply`, `order.create` or `shipping.update` permission;
the services check actor branch access and audit in the tenant transaction.
`GET /api/bms/fish-owner/options` is a bounded server search for order creators or shipping staff.
`GET /api/bms/fish-owner/net?day=...` uses the reviewed monthly net-profit source and requires
the base read permissions plus `expense.view`, `delivery.settlement.view` and
`tax.document.view`, and all-branch access. It returns an unavailable status if the evidence is
incomplete; READY is explicitly a revenue-share management estimate using positive gross
merchandise sales as weights (returns retain negative revenue with zero shared-cost weight).
Non-void POS returns affect line margin on the recorded return date even when cash refund is
pending. Non-void partial returns reduce linked delivery grams, and missing return-lot evidence blocks
the estimate. All routes derive tenant
and actor from the admin session, never the request body.

## Fake-store ground truth

`POST /api/dev/fake/provision-demo-shops` requires one recognized `shopKey` and provisions exactly
one fixed scenario tenant per request. An empty body is rejected with `400`; it never means
"provision all shops" because each scenario contains 10,000 orders and bulk creation can overload a
development database or exceed an HTTP timeout. `DELETE` on the same route intentionally remains a
single platform-admin action that removes every fixed scenario tenant. Deletion is one transaction,
uses the current FK-safe POS/order/product/user ordering, and refuses to commit unless the number of
deleted tenant rows matches the locked scenario tenants.

`GET|POST|PUT /api/dev/fake/ground-truth` is guarded by the fake-seed environment gate and platform
administrator check. `GET` returns the latest answer-key run for an existing selected tenant,
`POST` derives a new run from current database facts, and `PUT` scores bounded structured answers.
The tenant must resolve through `resolveExistingTenantId`; a client-provided tenant id is never used
without that server-side existence/authorization check. This API is for QA only and is not an AI
tool.

## Video storyboard

`GET /api/admin/video-guide` returns `apps/web/content/video-guide.html` to a DB-verified platform admin
only. It carries its own CSP (one nonce per response, no network access, `frame-ancestors 'self'`) and
`no-store`; `/admin/video-guide` shows it in a same-origin frame. The page reads no shop data, and its
ticks stay in the browser's `localStorage`. It is not an AI tool.

"Export PDF" on a clip builds the paper inside the page and opens the browser's print window, where the
reader picks "Save as PDF"; the server makes no file. Kinds: full script, spoken lines only, set-up
checklist. Range: this clip, its filming round, or every clip. Page numbers in the footer need Chrome or Edge.

## UI journey reviews

`GET /api/admin/ui-journeys` lists at most 100 published reviews. `POST` accepts a validated,
size-bounded bundle only from a DB-verified platform admin after explicit metadata/pixel review
confirmation. POST and DELETE require a same-origin JSON request; the import page previews each
image before confirmation. `GET /api/admin/ui-journeys/[id]` returns one published manifest, and
`GET /api/admin/ui-journeys/[id]/asset?path=...` streams only that review's private image/evidence
with `no-store` and `nosniff`. `DELETE /api/admin/ui-journeys/[id]` requires explicit confirmation
and revokes the review; its asset URLs then return 404. Publish/revoke and audit share a tenant
transaction. The `/admin/ui-journeys` list and detail are read-only; management is on a separate
platform-admin page. This is review evidence, not a release gate or AI tool.
