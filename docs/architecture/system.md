# System Architecture

> Entry point: [CLAUDE.md](../../CLAUDE.md) · Business rules: [../business/](../business/) · AI: [../ai/](../ai/)

## Vision

Every customer conversation should become an executable business workflow.

```
Traditional:  Customer → Human → Excel → ERP
BMS:       Customer → AI → CRM → Order → Inventory → Payment → Shipping → Dashboard
```

BMS is **not** a chatbot — it is an AI Business Operating System. AI orchestrates; it never
becomes the source of truth (the database is).

## Core philosophy

AI never accesses the database directly and never writes SQL. AI only:

- Understands user intent
- Selects the correct business tool
- Summarizes data
- Explains results

Business logic lives in backend services (`apps/web/lib/bms/*.ts`). Database access is only
allowed through those approved service functions. See [../ai/prompts.md](../ai/prompts.md) for
the concrete guardrails enforced in the actual Claude prompt.

## High-level flow

```
Customer → Channel Integration → Omnichannel Inbox → AI Orchestrator
         → Business Functions → Database → Response Generator → Customer
```

## System modules

| # | Module | Responsibility |
| - | --- | --- |
| 1 | Channel Integration | Normalize LINE/TikTok/Facebook/Instagram/Web/Shopee/Lazada into one internal message format |
| 2 | Omnichannel Inbox | Unified chat history, assignment, notes, tags, customer 360 view, attachments, search |
| 3 | AI Orchestrator | Intent detection → entity extraction → tool selection → response generation |
| 4 | CRM | Customer profile across channels, addresses, purchase history, merge |
| 5 | Product Management | Products, variants, SKU, pricing, categories, brands |
| 6 | Inventory (IMS) | Current/reserved/available stock, movements |
| 7 | Orders (OMS) | Order lifecycle, staff create/reorder, invoice preview, fulfillment address guard |
| 8 | Purchase | Supplier purchase orders, receiving |
| 9 | Payment | Bank transfer/QR/card/cash/TikTok, public signed-link checkout, AI slip verification (advisory only) |
| 10 | Shipping | Carrier tracking, packing, labels |
| 11 | Reports | Dashboard, sales, inventory, profit estimate, generated XLSX/CSV/PDF exports |
| 12 | Public Marketing & Onboarding | Landing infographic, pricing, self-serve signup, session-aware CTA routing |

Full per-domain rules: [../business/order.md](../business/order.md) ·
[../business/inventory.md](../business/inventory.md) · [../business/payment.md](../business/payment.md) ·
[../business/crm.md](../business/crm.md)

Scale planning for admin workloads: [admin-scale-readiness.md](./admin-scale-readiness.md)

## Build status (updated 2026-09-29, through migration `10.30`)

Operational modules per this spec are **fully built** — order lifecycle closes end-to-end
(order → payment → shipping → delivered/completed) with omnichannel capture on every major channel.

| Module | Status | Location (service · migration) |
| --- | --- | --- |
| Channel Integration | ✅ | `app/api/bms/{line,tiktok,facebook,instagram,web}/webhook` · `lib/bms/meta.ts` |
| Channel Integration — Shopee/Lazada | 🧪 beta | `app/api/bms/{shopee,lazada}/webhook` — see [../integrations/lazada.md](../integrations/lazada.md) |
| Channel Health Status | ✅ | `lib/bms/channelHealth.ts` · `6.4__bms_channel_health.sql` · badges on `/admin/settings` + sidebar/dashboard alerts + `POST /api/bms/channels/check-health` cron |
| AI Provider Health | ✅ | `lib/bms/aiProviderHealth.ts` · `7.34__bms_ai_provider_health.sql` · platform-wide table/badge on `/admin/env` + `POST /api/bms/ai/check-health` cron |
| Failure Incident Alerting | ✅ | `lib/bms/failureAlert.ts` · `7.36__bms_failure_incidents.sql` · tier-split in-app/browser alerts to shop + platform admins (`GlobalFailureNotifier`) |
| Omnichannel Inbox | ✅ | `lib/bms/inbox.ts` · `5.5__bms_inbox.sql` · see [../ui/customer360.md](../ui/customer360.md) |
| Inbox Realtime Diagnostics | ✅ | `/admin/inbox/realtime-diagnostics` · see [../ui/inbox-diagnostics.md](../ui/inbox-diagnostics.md) |
| AI Orchestrator | ✅ | `lib/bms/{nlu,pipeline,ai}.ts` — see [../ai/workflow.md](../ai/workflow.md) |
| AI Tool-Calling (customer + global staff assistant) | ✅ | `lib/bms/tools/{types,runtime,catalog}.ts` · `lib/bms/assistantKnowledge/` · `graphql/bmsAssistant.ts` · global admin Drawer + `/admin/assistant`; POS-only gets deterministic guide search — see [../ai/workflow.md](../ai/workflow.md) and [../ai/tools.md](../ai/tools.md) |
| AI Usage, Credits & Cost Accounting | ✅ | `lib/bms/{aiUsage,aiConfig}.ts` · `6.8` / `7.27` / `7.35` / `7.82` · `/admin/billing` — billable credits, provider calls, and attributed USD cost are three separate dimensions; see [../ai/workflow.md](../ai/workflow.md) |
| AI Quality Review | ✅ | `7.31` / `7.32` · `/admin/ai-quality` — see [../ai/quality.md](../ai/quality.md) |
| AI Pharmacy Intake Assistant | 🧪 flag-gated, off by default | `lib/bms/pharmacy/*` · `7.57`–`7.73` + `7.83` · `/admin/pharmacy-queue`, `/admin/pharmacy-protocols`, `/admin/pharmacy-intake-lab` — AI takes the intake, a **licensed pharmacist** makes every clinical decision; see [`lib/bms/pharmacy/README.md`](../../apps/web/lib/bms/pharmacy/README.md) and the [QA script](../testing/pharmacy-protocol-workflow-and-test-cases.md) |
| Product promotions (buy-X-get-Y, N-for-a-price) — per branch | ✅ | `lib/bms/{productPromotions,pricing}.ts` · `graphql/bmsProductPromotions.ts` · `8.7` + `9.61__bms_product_promotions_branch_scope.sql` · `/admin/promotions` — `location_id IS NULL` is the store-wide offer and a branch row overrides it for that branch; `pickPromotionForLocation()` is the single rule both the register preview and `createOrder()` call, so the screen and the server cannot price a line differently. Reuses `product.edit`, so no permission seeding — see [../business/pos.md](../business/pos.md#each-branch-runs-its-own-offer-961) |
| Coupons / Discount Codes | ✅ | `lib/bms/coupons.ts` · `7.21` / `7.23` / `7.25` · `/admin/coupons` + customer coupon wallet — see [../business/order.md](../business/order.md) |
| Restock Notifications | ✅ | `bms_restock_subscriptions` / `bms_restock_deliveries` · `7.41` · `/admin/restock-subscriptions` — customer opt-in requires explicit consent |
| Revision History | ✅ | `graphql/bmsRevisions.ts` · `7.0`–`7.14`, `7.22` · `/admin/revisions` — before-UPDATE snapshots for products/orders/payments/shipments/purchase/coupons |
| Shop Archetype & Onboarding | ✅ | `7.42`–`7.44` · `/shop-signup` capture → sample-data seeding → runtime commerce policy — see [../ui/shop-signup-archetype-spec.md](../ui/shop-signup-archetype-spec.md) |
| CRM | ✅ | `lib/bms/customers.ts` · `3.6__bms_crm.sql` · cross-channel merge — see [../ui/customer360.md](../ui/customer360.md) |
| Product Management | ✅ | `lib/bms/products.ts` · `3.2` / `5.9` / `6.0` / `6.5` (multi-image gallery) |
| Product Bulk Import (CSV/XLSX) | ✅ | `lib/bms/productImport.ts` · `graphql/bmsProducts.ts` (`bmsImportProducts`) · `/admin/products` `ImportModal.tsx` — see [../business/inventory.md](../business/inventory.md) |
| Inventory (IMS) | ✅ | `lib/bms/{stock,movements}.ts` · `3.2` / `3.4` · `adjustStock()` takes an optional `locationId` (omitted = default branch) and verifies the branch belongs to the shop · `reserveStock()` is tenant- and branch-scoped and writes a `RESERVE` movement in the same transaction · `listVariantReservations()` / `bmsVariantReservations` rebuilds "which bills hold this reserved stock" for the `/admin/products` drill-down (needs `order.view`) — see [../business/inventory.md](../business/inventory.md) |
| Inventory — branch transfers & stock counts | ✅ | `lib/bms/{stockTransfers,stockCounts,dailyDocNo,inventoryIdempotency}.ts` · migrations `7.98` + `9.88` · REST compatibility in `app/api/bms/inventory/{transfers,counts}` · admin GraphQL in `graphql/bmsMobileOperations.ts` · device-scoped native POS GraphQL in `graphql/bmsPosDevice.ts` · `/admin/stock-transfers` + `/admin/stock-counts` + `apps/mobile` — send/receive in two steps so goods in transit belong to no branch; counts apply a difference against a snapshot, never an absolute. See [../business/inventory.md](../business/inventory.md) |
| Product catalog foundation (variants, sales surfaces, capabilities) | ✅ | `lib/bms/{shopArchetypes,storeCapabilities,products}.ts` · `9.40`–`9.43`, `9.51`, `9.52` · `/admin/stock-models` — `bms_product_variants` is the serving/size-option truth independent of branch stock; `bms_product_sales_surfaces` makes per-channel visibility explicit and separate from `active`; a new/imported product is a draft until published; `NON_STOCK` sells with zero ingredient tracking. Only 5 of 13 capability flags gate real behavior — see [../business/inventory.md](../business/inventory.md) §§ Multi-store stock policies / Catalog lifecycle |
| Orders (OMS) | ✅ | `lib/bms/orders.ts` · `3.3` / `3.5` · staff create/reorder + invoice preview — see [../business/order.md](../business/order.md) |
| Purchase | ✅ | `lib/bms/purchase.ts` · `5.2__bms_purchase.sql` |
| Payment | ✅ | `lib/bms/payments.ts` · `5.3__bms_payments.sql` (+ AI slip verify) |
| Credit sales & accounts receivable | ✅ | `lib/bms/{pos,arCredit}.ts` · `9.30__bms_ar_credit_sales.sql` · `/admin/receivables` — `CREDIT` completes the sale and opens an AR invoice in the same settlement transaction rather than counting as drawer cash; limits checked before order creation and again under the account lock; a return reduces debt immediately and an over-collection ledger-transfers to the oldest open invoice — see [../agent-invariants.md](../agent-invariants.md#pos-and-tax) |
| POS (counter sale/return/refund) | ✅ | `lib/bms/{pos,locations,lots,productPacks}.ts` · `graphql/bmsPos.ts` · `app/(pos)/pos` · `app/api/pos/*` · migrations `7.84`–`7.93` — see [../business/pos.md](../business/pos.md) |
| POS — parked bills, drawer cash, void, shift report | ✅ | `lib/bms/pos.ts` · `7.97__bms_pos_park_cash_void.sql` · `app/api/pos/{park,cash-movement,void,shift-report}` — a manual discount, a void, and cash out each need a second person's PIN; a void reuses the return machinery under `isVoid` and stamps the bill inside that same transaction |
| POS — restaurant dine-in (floor, checks, kitchen rounds) | ✅ | `lib/bms/restaurantPos.ts` · `app/(pos)/pos/restaurant` · `app/api/pos/{restaurant,kitchen}/*` · `/admin/kitchen` · migrations `9.44`–`9.45` — a check reserves stock when a kitchen round is sent and settles through the one `recordPosSale()` path; modifier surcharges are server-owned catalog data; floor/kitchen/cancel use `restaurant.*` permissions — see [../business/pos.md](../business/pos.md) |
| Board game cafe operations | ✅ | `lib/bms/{boardGameCafe,boardGameWaitlist,boardGameOffers,boardGamePassRenewals}.ts` · `/admin/board-game` · `/board-game` · `app/api/{bms,pos}/board-game/*` · `app/api/board-game/bookings/*` · `apps/mobile` · migrations `9.79`–`9.83`, `9.89`–`9.94`, `9.96`, `9.98`–`10.7` — timed participants with independent purchased-time boundaries, explicit capacity overrides, per-group tabs, group merge/detach and one-at-a-time settlement while others keep playing, table moves and merges, member passes with branch scope and store-credit renewal, server-chosen play-time offers, encrypted identity holds, guest service calls, waitlists/reservations/deposits, game-copy loans, atomic POS handoff/receipt lines, opt-in aggregate public discovery, and removable dev fixtures — see [../business/board-game-cafe.md](../business/board-game-cafe.md) |
| Native POS mobile client | ✅ core + Q6B workflows | `apps/mobile/` — bare React Native POS (iOS/Android, phone and tablet) with secure device pairing, cashier PIN/RBAC, generated GraphQL retail/pharmacy/restaurant/board-game/branch-inventory/shift commands, pharmacist counter authorization, camera and Bluetooth/USB HID barcode scanning, and named WS invalidation. ESC/POS printing, cash-drawer kick, a second-device customer display and real-hardware soak tests remain — see [../../apps/mobile/README.md](../../apps/mobile/README.md) |
| Cloud + Hybrid POS — Emergency Offline Mode | ✅ bounded (Mobile only) | `apps/mobile` encrypted queue · `10.5__bms_pos_offline_tenders.sql` — one product, not a second edition: during an outage the paired mobile register may accept **plain retail cash sales only**, then replays them serially with the original idempotency key through the normal settlement path, which re-checks price/stock/tax/shift/permission. Restaurant, board-game, pharmacy, member/coupon, non-cash, split, return and Web/Desktop registers are excluded; an offline reference is never a receipt or tax document — see [../business/cloud-hybrid-pos.md](../business/cloud-hybrid-pos.md) |
| Windows/Linux/macOS POS client | 🧪 MVP shell (0.2) | `apps/desktop/` — Electron client for the authoritative POS: first-run pairing verified through `/api/pos/session`, OS-keystore token storage (DPAPI · Secret Service/KWallet, failing closed on Linux · Keychain), origin-restricted IPC, a `/pos/app` renderer sharing the mobile cashier/shift/scan/sale flow, hand-off to the full `/pos` workspaces for returns/receiving/restaurant/board-game/pharmacy, and a managed customer-display window. Packaged as Windows NSIS (x64, plus x86 legacy), Linux AppImage/DEB (x64) and macOS DMG (Intel + Apple Silicon) — **all unsigned, no auto-update, no offline tender**, direct ESC/POS/LAN printing and drawer still unverified — see [../../apps/desktop/README.md](../../apps/desktop/README.md) |
| Kitchen stations (registered work areas, SLA) | ✅ | `lib/bms/kitchenStations.ts` · `9.53`–`9.54` · `/admin/kitchen`, register KDS — a station is a registered row (id, active flag, sort order, optional branch) matched id-first then by a name snapshot, never a free-text label; per-station SLA colors the board; deactivating a station never blocks tickets already routed to it — see [../business/pos.md](../business/pos.md) § Kitchen stations |
| Restaurant chat ordering + delivery | ✅ | `lib/bms/{menuAvailability,restaurantOrdering}.ts` · `9.55`–`9.57` · `app/api/pos/restaurant/{menu,incoming}` — branch-scoped "sold out today" flag with dual-signal reset (cron + shift-open, both keyed off `resets_at`); an online order needs an explicit branch and `DELIVERY`/`PICKUP` before payment creates any kitchen work; line cancellation reuses the POS return engine with an immutable cause and merchant-absorbed repricing — see [../business/restaurant-chat-delivery.md](../business/restaurant-chat-delivery.md) |
| Delivery platforms (GrabFood · LINE MAN · foodpanda) | 🧪 foundation built, no provider in production | `lib/bms/delivery*.ts` · `lib/bms/deliveryPlatforms/` · `10.12`, `10.14`, `10.21` · `/admin/delivery-platforms`, `/admin/delivery-provider-settings` — fail-closed integration contract: tenant resolved from an opaque integration id, only `VERIFIED` menu mappings become order lines, webhook dedup by logical id + payload hash, re-lock and kill-switch recheck after every provider fetch, order + reservation + `PLATFORM_SETTLEMENT` payment in one transaction, and provider commands sent from an outbox after commit. foodpanda has verified OAuth/order/status shapes against the public spec (sandbox only); GrabFood and LINE MAN are contract-blocked adapters that make no network call; settlement files are not public for any of the three — see [../integrations/delivery-platforms.md](../integrations/delivery-platforms.md) |
| Membership, tiers & loyalty points | ✅ | `lib/bms/{membership,loyaltyMath}.ts` · `graphql/bmsMembership.ts` · `7.96__bms_membership_and_loyalty.sql` · `/admin/loyalty` — points are a ledger, not a balance column, and reverse proportionally on a return; outstanding points are an accounting liability (`bmsLoyaltyOutstanding`) — see [../business/pos.md](../business/pos.md) |
| Tax (VAT invoices, credit notes) | ✅ | `lib/bms/{taxDocuments,taxDocumentNumber,taxDocumentGuards,vat}.ts` · migrations `7.88`, `7.89`, `7.95`, `10.8`, `10.13`, `10.24` · `/admin/tax-documents` — abbreviated/full tax invoices, credit notes, cash rounding; documents are immutable once issued, dated in shop time (`10.8`), snapshot the seller identity at issue (`10.24`), and `bms_order_items.line_amount` is the monetary authority so a promotion basket cannot lose a satang (`10.13`). A full invoice is refused for a voided/returned bill, and back-office cancel/return/refund is refused once an active tax document exists — returns go through POS so a credit note is issued |
| Tax reports & expense documents | ✅ | `lib/bms/{taxReports,taxReportMath,expenseDocuments,thaiTaxId}.ts` · `10.9`–`10.11`, `10.23` · `/admin/expenses`, `/admin/reports` — output-VAT (`VAT_SALES`) and input-VAT (`VAT_PURCHASE`) reports per establishment, goods-and-materials `STOCK_LEDGER` (count adjustments now carry direction, `10.10`), and one expense-evidence table for purchase tax invoices, bills and withholding tax. Input VAT validates the Thai tax-ID checksum, 5-digit branch, VAT-registered seller, claim month and a 7% amount within ฿0.05; a duplicate supplier invoice is rejected by normalized number + branch |
| Tax — e-Tax submission queue | 🧪 flag-gated, off by default | `lib/bms/etax/*` · `7.94`, `10.25` · `POST /api/bms/jobs/etax` — background XML submission to the Revenue Department; issuing a tax document does not submit it by itself, and a superseded unsent document stays in the audit trail without being submitted (`10.25`). No real signing/submission provider is wired or verified |
| Public Customer Checkout (signed link) | ✅ | `lib/bms/{checkout,checkoutToken}.ts` · `app/api/bms/checkout/*` · `app/(checkout)/checkout` — no migration; slip upload creates `PENDING` only, human confirms — see [../ui/customer-checkout-wireframe.md](../ui/customer-checkout-wireframe.md) |
| Shipping | ✅ | `lib/bms/shipping.ts` · migrations `5.4`, `7.76`, `7.77` · idempotent carrier booking, event history, manual/cron sync seam for Flash/Kerry (mock-ready, live merchant docs still pending) · [carrier integration checklist](../integrations/carriers.md) |
| Reports | ✅ | `lib/bms/{dashboard,reports}.ts` · `9.97__bms_sale_cost_report_foundation.sql` — historical profit reads each line's `cost_amount_snapshot` (`CATALOG_AT_SALE`), so editing a catalog cost can no longer rewrite a closed period; rows reconstructed at migration time are labelled as such — see [../ui/dashboard.md](../ui/dashboard.md) |
| Generated Reports & Document Export | ✅ | `lib/bms/{reportEngine,documentGenerator}.ts` · `7.53__bms_generated_reports.sql` + `9.95` (the persisted `report_type` CHECK now covers every export the engine produces, instead of refusing the newer management reports at insert) · `/admin/reports` AI Report Generator + GraphQL/REST/AI tool entry points — see [../ui/dashboard.md](../ui/dashboard.md) |
| Sales Digest Reports (email/Slack/LINE) | ✅ | `lib/bms/reportDigest.ts` · `7.37__bms_report_subscriptions.sql` · `/admin/settings` card + platform-admin `/admin/report-schedule` + `POST /api/bms/reports/send-digest` cron (not yet scheduled) — see [../ui/dashboard.md](../ui/dashboard.md) |
| Follow-up Automation | ✅ | `lib/bms/followups.ts` · `7.52__bms_followups.sql` · `/admin/followup-rules` + `/admin/followup-queue` + `POST /api/bms/followups/run` — queue includes heuristic score + 30-day analytics summary |
| Phase 1 — Action Center + Inventory Intelligence | ✅ | `lib/bms/{actionCenter,dashboard}.ts` · `9.12`–`9.13` · `/admin/dashboard` — daily evidence-backed actions, lifecycle metrics, stock-out/reorder/slow/dead/FEFO recommendations, observed-demand feedback; advisory only |
| Phase 2 — Customer Retention Engine | ✅ | `lib/bms/retention.ts` · `9.14` · `/admin/followup-queue` Retention tab — RFM/risk/return window, verified basket next-product, propose-only treatment, holdout and 30-day conversion attribution |
| Global AI Work Assistant | ✅ | `lib/bms/assistantKnowledge/` · `graphql/bmsAssistant.ts` (`bmsWorkAssistant`) · `components/work-assistant/` — no migration, no new permission. A deterministic bilingual catalog of capabilities, guides, FAQ answers and limit groups (no DB/network; re-count from the module before quoting numbers — they drift as features ship) grounds a Drawer on every admin page and `/admin/assistant`; `/pos` reuses the catalog as offline guide search with no GraphQL/AI call. Capability status is per capability, not per module (`AVAILABLE`/`CONDITIONAL`/`BETA`/`MOCK`), page context re-ranks but never fabricates a match, and a Confirm button shows the mutation and its server-composed arguments — see [../ai/work-assistant-coverage.md](../ai/work-assistant-coverage.md) |
| Multi-tenant · RLS · RBAC · Plans · Audit | ✅ | `lib/bms/{tenant,permissions,plans,audit}.ts` · `4.0–5.1` / `5.7` / `5.8` |
| REST route authentication | ✅ | `lib/bms/adminRouteAuth.ts` — every `/api/bms/*` staff route runs `authorizeAdminRoute(<permission>)` with the tenant derived from the signed session (`middleware.ts` guards `/admin/**` only, so a route has no protection it does not apply itself); webhooks verify signatures fail-closed, cron uses a token, and the two by-design public endpoints carry rate limits. Guarded by `scripts/inventory-tenant-scope-contract.test.mts` — see [api.md](./api.md) |
| SaaS: Self-serve Signup | ✅ | `lib/bms/{signup,socialAuthSettings}.ts` · `/shop-signup` · `10.22` + `/admin/auth-settings` — Google/Facebook login is off per surface until a platform admin enables it; OAuth credentials stay in the runtime environment, never in the table |
| Public Landing / Interactive Infographic | ✅ | `app/(main)/page.tsx` · bilingual/session-aware CTA flow |
| Self Profile & Avatar | ✅ | `/admin/profile` · `bmsMe` / `updateMe` / `uploadAvatar` · per-user `theme_preference` / `language` |
| Support Tickets | ✅ | `support_tickets` / `support_ticket_comments` · `/support` · `/admin/support-tickets` |
| Support Diagnostics | ✅ | `lib/bms/supportDiagnostics.ts` · `POST /api/pos/diagnostics/events` (device token, no cashier PIN, rate-limited per device) · `bmsPosDeviceDiagnostics` on `/admin/pos-devices` gated by `support.logs.view` — append-only, tenant-scoped, context allowlisted; a tenant is never read from the body |
| Batch & Cron Ops View | ✅ | `lib/bms/operationsSchedule.ts` · `/admin/operations-schedule` |
| Cron/Batch Run History | ✅ | `lib/bms/jobRuns.ts` · `7.55__bms_job_runs.sql` · every cron endpoint records status/duration/output; `POST /api/bms/jobs/report-run` lets the GitHub Action report back |
| System Health (`/admin/system-health`) | ✅ | `lib/bms/systemHealth.ts` · no migration, no new permission — reuses AI Provider Health/job-run/operations-schedule services, adds Postgres/Redis vitals, cross-tenant Channel Health, and a `bms_failure_incidents` list; GraphQL latency/error-rate via `lib/bms/requestMetrics.ts` (Redis histograms, `graphql/metricsPlugin.ts`) — not yet verified against a live browser/DB |
| Staff Management by Shop Owner (Manager) | ✅ | `lib/bms/{userAdmin,staffRoles}.ts` · `7.78__bms_user_management_perms.sql` · `/admin/users` — `user.view`/`user.manage` opens the module, a code-level role rank decides which rows may be touched; see [api.md](./api.md) § RBAC |
| Per-user Language & Theme Preference | ✅ | `users.language` / `users.theme_preference` · `7.50` / `7.56` / `7.81` (new accounts default to Thai) · `/admin/profile` + public `/settings` |
| Live Dashboard (`/live-dashboard`) | ✅ phase 1 real data | `app/(main)/live-dashboard/page.tsx` · `bmsLiveDashboard` — public route reusing the session cookie + `report.view`, with real KPIs, trend, channel, order and stock signals; see [../ui/dashboard.md](../ui/dashboard.md) |
| Platform Admin (cross-tenant) | ✅ | `lib/bms/platform.ts` · `/admin/tenants` · `5.6__bms_platform_admin.sql` |
| Tenant Drill-down (impersonate) | ✅ | `bmsEnterTenant`/`bmsExitTenant` · signed cookie `BMS_ACT_TENANT` |
| Ops: Daily AI Log Triage | ✅ | `.github/workflows/daily-log-triage.yml` · `scripts/bms-log-triage/*` |
| Dev: Fake Data Seeder & onboarding sample data | ✅ | `/admin/dev/fake` · `app/api/dev/fake/*` · `lib/bms/onboardingSampleData.ts` · `10.26`, `10.30` — one-click fixtures per archetype (including the board-game operator dataset) with FK-ordered cleanup; production onboarding sample data registers every root record it creates, so cleanup proves ownership instead of inferring it from a `FAKE-`/`SAMPLE-` prefix |
| BMS Retail Local (single-store on-premise) | 🧪 technical pilot / release candidate — **not GA** | `deploy/retail-local/` · `lib/bms/{localProvisioning,retailLocalLicensing}.ts` · `10.15`–`10.20`, `10.27`–`10.29` · `/admin/retail-local-licenses`, `/admin/retail-local-releases` — a deployment profile of the same codebase with one local source of truth and no Cloud replication. The legacy pilot needs Docker Desktop on Windows 11; the **Managed Runtime** replaces it with a private WSL2 distribution (Windows), systemd/Moby (Ubuntu 24.04) or a Lima VM (macOS 15, experimental), and adds resumable signed install, one-time POS pairing handoff, encrypted backup/restore, scheduled encrypted off-host backup, a signed **user-initiated** transactional updater with rollback/data restore (Windows/Ubuntu only), fail-open licensing with 30-day trials, and consent-gated diagnostics. GA is blocked on code signing, release-key custody and real-machine evidence — see [../business/retail-local-ga-readiness.md](../business/retail-local-ga-readiness.md) |

### Realtime architecture status (2026-09-10)

The GraphQL WebSocket path now carries centrally validated BMS invalidations for admin and
device-authenticated POS clients. Polling, focus refresh, mutation responses, and manual refresh
remain required recovery paths while bounded replay and production recovery/load proof are pending.

The repository audit found authorization, lifecycle, transaction-boundary, replay, and operational
gaps that must be closed before expanding subscription coverage. The accepted direction is a
short-lived HTTP-minted WS ticket, scoped safe invalidation events, and a PostgreSQL transactional
outbox dispatched to Redis while `apps/ws` remains database-free. Migration `9.70`, the event
contract, dispatcher, continuous multi-instance-safe web pump, short-lived HTTP-minted admin/POS WS
tickets, gateway limits/lifecycle, and migration `9.71` domain triggers are implemented. The client
deduplicates and version-checks events, batches targeted active-query refetches, reconciles on
  reconnect/focus, and exposes degraded state. The DB contract and multi-instance Redis/WS live
  smoke pass; production soak/load monitoring remains.
See the [full audit](realtime-production-audit.md) and
[ADR 001](decisions/001-transactional-realtime-invalidation.md).

The mobile transport decision is implemented server-side: normal React Native/POS reads and commands
use HTTPS GraphQL, while GraphQL WS carries invalidations. Device-scoped GraphQL context and named
operations now cover the normal POS workflows, and the in-repository RN client calls the core
retail/restaurant/board-game/branch-inventory/shift workflows. The 41 POS REST routes remain compatibility APIs until browser and
external-client rollout completes. See the
[mobile GraphQL/WS architecture and route inventory](mobile-graphql-ws-realtime.md).

**Roadmap remaining (updated 2026-09-29).** Grouped by what actually unblocks each item — most of
the list is no longer code.

*Blocked on an external party (contract, credentials, certificate):*
- **Delivery platforms** — GrabFood partner onboarding/webhook confirmation, LINE MAN partner API
  (nothing public; intake in [../integrations/lineman-partner-intake.md](../integrations/lineman-partner-intake.md)),
  foodpanda Partner Portal webhook header + production credentials, tax approval of the
  `PLATFORM_SETTLEMENT` treatment and one real settlement cycle each. Automatic store pause stays off
  until retry/timezone/reason semantics are approved.
- **Live Flash/Kerry carrier adapters** — booking/tracking/label plumbing and its safety contract are
  built (`7.76`/`7.77`); missing is the carrier-issued merchant contract and credentials, then the
  [carrier checklist](../integrations/carriers.md).
- **e-Tax submission** — built and flag-gated off; no real signing/submission provider is wired or
  verified, and `POST /api/bms/jobs/etax` still does not record into `bms_job_runs`.
- **Shopee/Lazada** signature verification against the real Open Platform docs · **TikTok** send
  API (inbound only today; `inbox.ts` persists the reply without sending).
- **Code signing** for every shipped binary — Windows Authenticode (Desktop POS + Retail Local
  bootstrap/agent), Apple Developer ID + notarization, signed Linux repository metadata — plus a
  tested update channel for the Desktop POS client (it has none).

*Blocked on real hardware / field evidence (code exists, never proven):*
- ESC/POS printing and cash-drawer kick — WebUSB (`lib/pos/escpos.ts`), Desktop USB/LAN and mobile
  Bluetooth/USB — against a named printer/drawer matrix.
- Retail Local GA gates: clean-machine install, signed update + incompatible-schema rollback, power
  loss/disk full/suspend, replacement-machine restore with reconciled totals, off-host backup restore
  sampling, peripheral matrix, and release-key custody. `verify-promotion-evidence.mjs` refuses the
  `stable` channel until those links exist.
- Mobile real-device soak: outage, process kill, reconnect, duplicate response, multi-hour runs and
  audible alert sounds on iOS/Android.

*Engineering work still to do:*
- **Emergency Offline Mode beyond Mobile retail cash** — Desktop encrypted queue, a fleet/admin
  reconciliation view of every device's Sync Center, then (only with its own design) more
  workflows. A store-local server that syncs with Cloud is an Enterprise phase needing replication,
  conflict, tax-numbering and DR design.
- **Retail Local on macOS** — signed transactional update, scheduled off-host backup, restore
  orchestration and licensing activation (Windows/Ubuntu have them).
- **Native POS integrations** — second-device customer display (`/pos/display` is a same-browser
  `BroadcastChannel`), native hardware-key capture beyond focused HID input, and the ESC/POS item above.
- Board-game utilization/profit reports (passes, renewals, reservations, offers and waitlists are built).
- Q4 profit/growth simulation (the commercial-intelligence roadmap is built through Q3).
- AI OCR beyond payment-slip verification · ML forecasting (today's forecasting is heuristic) ·
  WhatsApp / Email / Voice AI · Follow-up Automation's workflow engine and decision-driving scoring.
- Failure-incident reporting beyond the LINE webhook (Facebook/Instagram/TikTok/Shopee/Lazada do not
  report yet); the platform list lives on `/admin/system-health` only.
- Proactive external alert for Channel/AI Provider Health (needs an admin-to-LINE-user binding that
  does not exist).
- Admin i18n still incomplete — see [AGENTS.md](../../AGENTS.md) § i18n coverage for what is and is
  not a gap.
- **Insurance Sales Inbox (planned, new BMS module)** — policy/premium/claim domain sold through LINE
  chat, built as a tenant module on the Omnichannel Inbox and the confirm-before-write AI pattern.
  Close two existing gaps first (no automatic cross-channel customer dedup; Follow-up Automation never
  DB-verified), reuse the `9.25` clinical-evidence pattern for ID/health documents, and get legal
  review of OIC (คปภ.) digital-sales rules before any AI-assisted quote goes live.

*Operations before a real production deploy:*
- Redis password/TLS.
- Set `BMS_APP_BASE_URL` + `BMS_CRON_SECRET` in the repository. `.github/workflows/bms-cron.yml`
  now drives every cron endpoint (orders, follow-ups, carriers, menu-availability reset, delivery
  events/commands/intake/preparation/acceptance timeout, board-game reservation expiry/reminders/pass
  renewals, loyalty, channel and AI health). Without the two secrets each job skips itself
  **silently** — the workflow stays green while nothing runs. Confirm at
  `/admin/operations-schedule`, which reads `bms_job_runs`.

**Which migrations a database is missing** is answered by the target database, not by a list in
this file (the dated list that used to live here stopped at `7.82` and went stale). Run the
read-only `db/checks/schema-readiness.sql` with psql on the server (no Node needed) or
`scripts/check-schema-readiness.mts`, and read [CLAUDE.local.md](../../CLAUDE.local.md) for the
per-migration production status. Several migrations seed permissions or add a column the order
path writes unconditionally — skipping one fails a screen with 403 or stops every sale.

**Clean-room replay does not work.** Applying `db/init.sql` plus every migration in order against an
empty database fails (verified 2026-08-18): `init.sql` ends with a seed referencing a column a later
migration adds, and 19 of the 175 migrations error out, leaving `roles` and `bms_role_permissions`
incomplete. These files are applied by hand against a database that grew with them. Disaster recovery
means restoring a dump, not replaying migrations.

## RBAC model (two tiers)

- **Platform admin** (`users.is_platform_admin`) — manages the whole platform (every shop / plan /
  role). Views shop-level data only via **drill-down** (impersonation), never mixed across tenants.
- **Tenant role** (Administrator / Manager / Sales / Warehouse) — manages only their own shop.
  Every resolver scopes with `getTenantId(ctx)` + `requirePermission()`.

Users list/CRUD is gated to Administrator/platform, but platform admins in drill-down mode are
treated as tenant-scoped so `/admin/users` only shows the current shop. Role CRUD is platform-only.
Platform-level pages (Architecture, ENV/Logs/Posts/Files/Queue) are gated server-side in
`layout.tsx` via `requirePlatformAdminPage()` — not just a hidden menu item.

401 vs 403: 401 = not logged in / bad token → forced logout. 403 = logged in but lacking
permission → shows an error, does **not** log out (`apollo.ts` errorLink only logs out on 401).

## Folder structure

```
apps/
  web/
    app/api/bms/*        REST endpoints + per-channel webhooks
    app/api/pos/*        POS device REST surface (x-pos-device-token, not admin session)
    app/(admin)/admin/*  Admin UI (Next.js app router)
    app/(pos)/pos        Counter POS screen — separate route group, no admin chrome
    graphql/*            GraphQL SDL + resolvers (bms* modules)
    lib/bms/*            Business logic — the ONLY place with SQL
    lib/pos/*            Device-side helpers (ESC/POS printing, barcode) — not business logic
  mobile/                Bare React Native POS client (generated GraphQL operations)
  desktop/               Electron POS shell — Windows/Linux/macOS; hosts /pos, owns no business rule
  ws/                    Subscription-only GraphQL WebSocket gateway — never connects to PostgreSQL
packages/
  realtime/              Event union, audience/permission rules, topics, ticket claims
  graphql-core/          typeDefs/resolvers shared by web and ws
db/
  migrations/*.sql        Idempotent, applied in numeric order
docs/                      This documentation tree
schema.graphql             Committed SDL artifact (`npm run schema:export`)
```

## Current UI notes

- `/` is a bilingual marketing surface, not just a static hero. It includes an interactive
  infographic of the message → order → payment → shipping → dashboard flow and must remain
  aligned with the actual implemented workflow.
- `/shop-signup` is a public auth-safe route. It must stay in the auth-route allowlist so it
  doesn't initialize admin session/chat providers unnecessarily. Signup remains pending until the
  owner verifies the emailed link; only then are the tenant and Manager account created.
- `/shop-signup` offers an optional shop archetype selector that survives the pending-verification
  flow and seeds the initial store profile / onboarding tips without restricting features. This is
  especially useful for demo/sample-data flows and for emphasizing revenue-recovery patterns such as
  `restock subscriptions`. See
  [../ui/shop-signup-archetype-spec.md](../ui/shop-signup-archetype-spec.md).
- `/shop/[tenantSlug]/products/[sku]` is the no-login product detail/gallery shared from Inbox. It
  resolves active shops/products through `lib/bms/products.ts`, exposes sale-safe fields only, and
  treats the tenant slug as a stable public routing handle.
- `/admin/orders`, `/admin/purchase`, `/admin/payment`, and `/admin/shipment` now use backend
  search args with debounced live search. This is the expected pattern for large operational lists.
- `/admin/profile` is the self-service account surface for avatar/name/phone/language updates.
- `/admin/inbox/realtime-diagnostics` is an Administrator/platform-admin tool. `Emit` proves the
  Redis/WebSocket invalidation path; `Create Msg` creates a diagnostic Inbox message for the
  current tenant without contacting external platforms.

## Coding rules

```
Business Logic → Services (lib/bms/*)
Database       → accessed only through those services
AI             → never contains SQL, never touches the DB directly
Frontend       → never contains business logic
```
