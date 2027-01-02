# BMS POS+ — AI Business Management System

`Customer → AI → CRM → Order → Inventory → Payment → Shipping → Dashboard`. Not a chatbot: AI only
calls approved backend tools; business logic lives in `apps/web/lib/bms/*.ts`, shared by REST and
GraphQL. This file = navigation index + AI rules. Agent working rules: [AGENTS.md](AGENTS.md) ·
full per-domain rules: [docs/agent-invariants.md](docs/agent-invariants.md) · per-feature history:
[docs/status-log.md](docs/status-log.md) · machine-local notes: [CLAUDE.local.md](CLAUDE.local.md).

## Documentation map

| Doc | Covers |
| --- | --- |
| [architecture/system.md](docs/architecture/system.md) · [database.md](docs/architecture/database.md) · [api.md](docs/architecture/api.md) | Build status/RBAC/roadmap · tables, RLS, migrations · REST/GraphQL + auth gates |
| [local-pos-server-lan.md](docs/architecture/local-pos-server-lan.md) | Local POS Server over shop Wi-Fi/LAN: verified current state, target TLS/pairing/sync architecture, milestones; M0 (server-status reporting), M1 (Linux offline opt-in HTTPS LAN gateway + shop CA + subnet firewall, container-tested) and M2 (one-time pairing code `10.170`, QR v2 with shop-CA pin enforced by Desktop/Android/iOS, browser register code), M3 cash-sale path run on one dev machine (Android emulator + Desktop through the gateway; two retry/float bugs fixed), M4 disk/clock/log-rotation health (backup/restore not done), M5 decided as no cloud sync; nothing deployed, no real iPad/tablet/shop network |
| [cloud-deploy.md](docs/architecture/cloud-deploy.md) | One-command Cloud deploy from a developer machine: checks, backup, image upload, confirmed switch, rollback; never build on the server · step-by-step Thai guides: [Windows](docs/manual/cloud-deploy-windows.md) · [Mac](docs/manual/cloud-deploy-mac.md) |
| [Scheduler first start on production](docs/architecture/scheduler.md#เปิดครั้งแรกบน-production) · [backlog count SQL](db/checks/scheduler-backlog.sql) | Not running and not approved (2026-12-28): what each of the 27 jobs does to old data, runner choice, staged opening with `BMS_SCHEDULER_JOBS`, stop and what cannot be undone |
| Video material: [storyboard + demo shop prep, one page](apps/web/content/video-guide.html), shown to platform admins at `/admin/video-guide` · [scripts 1](docs/business/video-scripts-th.md) · [scripts 2](docs/business/video-scripts-2-th.md) · [readiness fix prompt](docs/business/video-readiness-fix-prompt-th.md) | 42 Thai clips for fake demo shops only; what may not be claimed yet is listed at the top of scripts 2 |
| [web-security-headers.md](docs/architecture/web-security-headers.md) | Document CSP/nonce and framing policy, proxy HSTS/nosniff, route exceptions, and rollout checks |
| [realtime-production-audit.md](docs/architecture/realtime-production-audit.md) · [ADR 001](docs/architecture/decisions/001-transactional-realtime-invalidation.md) · [realtime-test-database.md](docs/architecture/realtime-test-database.md) | Realtime outbox/invalidation audit, design, and the throwaway-DB runbook for `9.70`–`9.74`/`9.84`–`9.86` |
| [mobile-graphql-ws-realtime.md](docs/architecture/mobile-graphql-ws-realtime.md) · [react-native-graphql-client.md](docs/architecture/react-native-graphql-client.md) · [graphql-client-readiness-brief.md](docs/architecture/graphql-client-readiness-brief.md) · [`schema.graphql`](schema.graphql) | Mobile GraphQL/WS, RN client contract, committed SDL (`npm run schema:export`) |
| [multi-instance-readiness.md](docs/architecture/multi-instance-readiness.md) · [admin-scale-readiness.md](docs/architecture/admin-scale-readiness.md) · [scheduler.md](docs/architecture/scheduler.md) · [logging-and-triage.md](docs/architecture/logging-and-triage.md) | >1 instance · admin load · opt-in Docker cron scheduler (one owner via `BMS_CRON_RUNNER`) · error-log interpretation |
| [pos-runtime-readiness.md](docs/architecture/pos-runtime-readiness.md) | Optional dedicated POS runtime, readiness probe, and rollout checklist |
| [business/order.md](docs/business/order.md) · [order-origin.md](docs/business/order-origin.md) · [inventory.md](docs/business/inventory.md) · [payment.md](docs/business/payment.md) · [pos.md](docs/business/pos.md) · [board-game-cafe.md](docs/business/board-game-cafe.md) · [crm.md](docs/business/crm.md) · [restaurant-chat-delivery.md](docs/business/restaurant-chat-delivery.md) · [bank-reconciliation.md](docs/business/bank-reconciliation.md) | Domain specs and order-source evidence |
| [cloud-hybrid-pos.md](docs/business/cloud-hybrid-pos.md) · [retail-local.md](docs/business/retail-local.md) · [install manual](docs/business/retail-local-install-manual.md) · [managed runtime](docs/business/retail-local-managed-runtime.md) · [GA readiness](docs/business/retail-local-ga-readiness.md) · [BUILD.md](deploy/retail-local/BUILD.md) | Emergency Offline boundary · Retail Local pilot (**not GA**) |
| [integrations/](docs/integrations/) · [delivery-platforms.md](docs/integrations/delivery-platforms.md) · [ui/](docs/ui/) | LINE/TikTok/Lazada/carriers/delivery platforms · UI specs |
| [support-diagnostics.md](docs/business/support-diagnostics.md) · [app-downloads.md](docs/business/app-downloads.md) · [product-barcode-autofill.md](docs/business/product-barcode-autofill.md) | Diagnostics to Support · homepage app links · barcode lookup |
| [product-overview-th.md](docs/business/product-overview-th.md) · [feature-inventory.md](docs/feature-inventory.md) · [feature-log.md](docs/feature-log.md) · [release-feature-control.md](docs/release-feature-control.md) | Thai sales overview + allowed claims · what is proven · why features work as they do · commit-bound release inventory |
| [retail-growth-feature-plan-th.md](docs/business/retail-growth-feature-plan-th.md) · [implementation prompt](docs/business/retail-growth-implementation-prompt-th.md) | Proposed five-feature retail growth plan and a code → test → fix → retest execution prompt; not a release claim |
| [factory-twine-straw-pilot-th.md](docs/business/factory-twine-straw-pilot-th.md) · [operation-production.md](docs/business/operation-production.md) | Thai factory demo, unit/SKU choices, controlled-pilot workflow and production limits |
| [clinic-adoption-plan-th.md](docs/business/clinic-adoption-plan-th.md) · [clinic data flow](docs/business/clinic-data-flow-map-th.md) | Proposed Thai outpatient-clinic adoption plan, observed data paths and gaps, build-vs-integrate decision, clinical/privacy rollout gates |
| [clinic feature matrix](docs/business/clinic-full-feature-matrix-th.md) · [EMR decision (pending)](docs/business/clinic-emr-architecture-decision-th.md) · [clinic backlog](docs/business/clinic-full-backlog-th.md) | Full outpatient and service-specific inventory, conditional source-of-truth architecture, dependency-ordered work |
| [clinic-pilot-technical-th.md](docs/business/clinic-pilot-technical-th.md) · [phase 1 acceptance](docs/business/clinic-phase1-acceptance-2026-11-26-th.md) · [emergency revocation acceptance](docs/business/clinic-emergency-revocation-acceptance-2026-11-26-th.md) | Flag-disabled one-branch outpatient technical pilot (`10.141`–`10.143`), implemented boundaries, current evidence and release gates |
| [Excel recipe import (Thai requirements)](docs/business/recipe-excel-import-requirements-th.md) | One menu per file from the food cost workbook: per-cell errors, file-vs-BMS comparison, all-or-nothing save, owner decisions D1–D3; no migration, on production since 2026-12-31 |
| [Recipe and food cost recheck (2026-12-31)](docs/architecture/recipe-food-cost-recheck-2026-12-31.md) | Hand-worked dishes against workbook, recipe screen, bill and reports; every finding with its test, blocked checks and owner decisions; no migration. The deploy history says which release production runs |
| [stock-first-onboarding-th.md](docs/business/stock-first-onboarding-th.md) | Stock-only start and later modules: opening stock, products without a price, Local vs Cloud, Local → Cloud cutover checklist |
| [twenty-baht-shop-pilot-th.md](docs/business/twenty-baht-shop-pilot-th.md) · [small-retail-readiness-2026-11-20.md](docs/business/small-retail-readiness-2026-11-20.md) | One-branch twenty-baht-shop pilot scope, code evidence, plan fit and external Go/No-Go gates · per-field small-retail readiness ledger (code path vs. real DB/device evidence) |
| [feature-completion-plan.md](docs/feature-completion-plan.md) · [system-recheck-2026-11-14.md](docs/architecture/system-recheck-2026-11-14.md) · [system-recheck-2026-11-23.md](docs/architecture/system-recheck-2026-11-23.md) · [system-recheck-2026-11-24.md](docs/architecture/system-recheck-2026-11-24.md) · [full-feature-recheck-2026-12-10.md](docs/architecture/full-feature-recheck-2026-12-10.md) · [full-system-flow-recheck-2026-12-10.md](docs/architecture/full-system-flow-recheck-2026-12-10.md) · [POS + backend recheck prompt](docs/business/pos-backend-recheck-prompt-th.md) | Ordered completion backlog, release evidence and external rollout gates · Inbox/Desktop/Mobile/Admin evidence ledgers and what stays unverified · Thai prompt for the next POS/backend code → test → fix → retest loop |
| [system-security-recheck-2026-12-15.md](docs/architecture/system-security-recheck-2026-12-15.md) | Repository-wide security/workflow source and test ledger, dependency fixes, and full-DB/provider/hardware boundaries |
| [full-system audit](docs/qa/full-system-audit/FINAL-REPORT.md) · [22-domain review](docs/testing/bms-22-domain-review-2026-12-11.md) · [browser smoke coverage](docs/testing/browser-smoke-coverage.md) | December 2026 audit reports (partially verified), open blockers, and which browser smokes run on each PR |
| [full-system-recheck-2026-12-23.md](docs/architecture/full-system-recheck-2026-12-23.md) | Ledger of the `10.157`–`10.178` recheck: each finding, its fix, the test that proves it and what stays unverified |
| [full-system recheck, round 2 (2026-12-23)](docs/architecture/full-system-recheck-2026-12-23-round2.md) · [fix prompt (2026-12-24)](docs/business/full-system-recheck-fix-prompt-2026-12-24-th.md) | Second pass over the first ledger and the whole system: money, tax, chat confirmation, branch and module access, isolated browser tests, and what stays BLOCKED |
| [full-system recheck, third pass (2026-12-24)](docs/architecture/full-system-recheck-2026-12-24.md) | Result of that fix prompt and of the six owner decisions after it, one row per item: deposits, branch limits, chat durability, fair scheduled jobs, `10.184`–`10.185`, what nobody reviewed and what the owner must decide |
| [Fix prompt (2026-12-25)](docs/business/full-system-recheck-fix-prompt-2026-12-25-th.md) | Thai work order for what a source review of `0d8a62abb` found after the third pass: support email address, alert settings, deposit refunds, booked tables in the back office, campaigns, delivery; sections 1–2 are done, sections 3–4 are not |
| [Full-system recheck, fourth pass (2026-12-25)](docs/architecture/full-system-recheck-2026-12-25.md) | Result of sections 1–2 of that prompt with evidence per item, the sections still to do, and what the owner must set before the next deploy |
| [One-round recheck prompt (2026-12-26)](docs/business/full-system-recheck-prompt-2026-12-26-th.md) | Current Thai work order for a complete recheck: why earlier passes missed things, case codes per surface, known open items, exit criteria. `scripts/recheck-coverage.mjs` lists every surface from source and fails while one lacks a result; not a release claim |
| [desktop-recheck-2026-11-17.md](docs/architecture/desktop-recheck-2026-11-17.md) · [Android Kiosk native UI prompt](docs/business/android-kiosk-native-ui-prompt-th.md) · [clinic pilot completion prompt](docs/business/clinic-pilot-completion-prompt-th.md) · [competitor pricing (2026-10-28)](docs/business/competitor-pricing-th.md) | Older audit, work prompts and a dated price comparison; background, not current status |
| [release-blockers-recheck-2026-12-22.md](docs/architecture/release-blockers-recheck-2026-12-22.md) · [fix prompt](docs/business/release-blockers-fix-prompt-th.md) · [follow-up prompt](docs/business/release-blockers-followup-prompt-th.md) | Release-blocker ledger (schema readiness, duplicate migration number, scheduled jobs, route error logging, page smokes) with evidence per item and what stays BLOCKED |
| [full-system recheck prompt 2026-12-23](docs/business/full-system-recheck-prompt-2026-12-23-th.md) | Thai prompt for the next whole-system recheck of `10.157`–`10.178`: source-read leads, new-feature and cross-feature checklists, exact commands and exit criteria; not a release claim |
| [AI log diagnosis ledger 2026-12-23](docs/architecture/ai-log-diagnosis-2026-12-23.md) · [prompt](docs/business/ai-log-diagnosis-prompt-th.md) | POS/Kiosk error evidence, release in every server log, daily AI report, alerts, Kiosk events, POS screen/printer faults and log retention (counts only until enabled); merged into `develop`, nothing deployed, no physical device |
| [AI_GUIDELINES.md](docs/AI_GUIDELINES.md) · [ai/](docs/ai/) ([workflow](docs/ai/workflow.md) · [tools](docs/ai/tools.md) · [prompts](docs/ai/prompts.md) · [quality](docs/ai/quality.md) · [usage-cost-audit](docs/ai/usage-cost-audit.md) · [work-assistant-coverage](docs/ai/work-assistant-coverage.md) · [customer-inbox coverage audit](docs/ai/customer-inbox-coverage-audit-th.md) · [question bank](docs/ai/customer-inbox-question-bank-th.md)) | AI rules, pipeline, tools, evidence, AI points, staff assistant catalog, customer-inbox question coverage |
| [pharmacy/README.md](apps/web/lib/bms/pharmacy/README.md) | Pharmacy intake, guidance (`10.45`/`10.47`), emergency directory (`10.46`) — read before touching `lib/bms/pharmacy/` |
| [apps/mobile/README.md](apps/mobile/README.md) · [apps/desktop/README.md](apps/desktop/README.md) | Native RN POS (scanner, Wi-Fi printing) · Electron POS shell |
| [apps/kiosk-desktop/README.md](apps/kiosk-desktop/README.md) · [restaurant kiosk pilot gate](docs/business/restaurant-kiosk-pilot-checklist.md) · [food/beverage pilot gate](docs/business/retail-kiosk-pilot-checklist.md) · [full recheck prompt](docs/business/kiosk-full-recheck-prompt-th.md) · [recheck ledger 2026-12-07](docs/architecture/kiosk-recheck-2026-12-07.md) · [connection/printer ledger](docs/architecture/kiosk-backend-printer-recheck-2026-12-07.md) | Separate customer Kiosk shell for both workflows and outstanding assisted-pilot evidence; no POS payment or receipt authority |
| [Android Kiosk source](apps/kiosk-android/README.md) · [operator guide](docs/business/android-kiosk-operator-guide-th.md) · [plan](docs/business/android-kiosk-install-plan-th.md) · [implementation contract](docs/business/android-kiosk-implementation-prompt-th.md) · [recheck prompt](docs/business/android-kiosk-recheck-prompt-th.md) · [Desktop + Android recheck prompt](docs/business/kiosk-shell-recheck-prompt-th.md) · [process recovery fix prompt](docs/business/android-kiosk-process-recovery-prompt-th.md) · [install/recovery runbook](docs/business/android-kiosk-install-runbook-th.md) | Source-only Android customer shell; operator setup, PIN, LAN printer, POS order, receipt/queue and reports are documented, but signed release, selected screen/MDM and physical pilot evidence remain pending |
| [scripts/README.md](scripts/README.md) · [scripts/ai-eval/README.md](scripts/ai-eval/README.md) | How to run every suite, exit codes, live-model evals |
| [UI Journey Review plan](docs/testing/ui-journey-review-plan-th.md) · [implementation ledger](docs/testing/ui-journey-review-progress-2026-12-16.md) | Opt-in fixture capture, offline reviewer and private platform-admin source implementation; target DB and device acceptance pending |
| Thai manuals: [inbox](docs/manual/inbox.md) · [ต้นทุนสูตรและ Food cost](docs/manual/recipe-food-cost.md) · [restaurant POS](docs/restaurant-pos-guide.md) · [ร้านอาหาร](docs/คู่มือร้านอาหาร.md) · [ร้านยา](docs/คู่มือร้านขายยา.md) · [ร้านวัสดุก่อสร้าง (pilot)](docs/คู่มือร้านวัสดุก่อสร้าง.md) · [product examples](docs/shop-product-examples.md) | Operator guides |
| [Public learning center](docs/ui/learning-center.md) · [Kiosk pilot guide](docs/ui/learning-center.md#kiosk-pilot-guide) · [Kiosk Flow prompt](docs/business/kiosk-learning-flow-prompt-th.md) · [public POS guides](docs/public-pos-guides/README.md) | `/learn/kiosk`: eight bilingual assisted-pilot lessons and an 11-step Flow with transcripts. Its audio manifest is empty, so playback uses device speech where available; no Google AI Studio recording or Kiosk Word/PDF download is published. `/learn` also hosts other searchable paths and verified POS handbooks. |

## Current status (repository index updated 2026-12-23)

**Not production-ready (🧪):** Shopee/Lazada (signatures unverified) · Flash/Kerry (await merchant
contract) · AI Pharmacy Intake (flag off) · e-Tax submission (no verified provider) · ESC/POS and
cash drawer, browser and native Wi-Fi printing (never certified on real hardware) · desktop POS
(unsigned, no auto-update/offline tender) · delivery platforms (foodpanda sandbox only;
GrabFood/LINE MAN contract-blocked) · Retail Local (technical pilot) · tax-invoice PDF email and
SMTP relay (not sent through a real provider) · automated AI plan billing (none) · bank
reconciliation (`10.110`, flags off by default, controlled pilot) · Q4 profit/growth simulation
(planned) · restaurant and food/beverage customer Kiosks (assisted source pilots, No-Go for live
customers) · outpatient clinic (`10.141`–`10.143`, flag off, clinical/privacy acceptance pending).
Pharmacy guidance texts are not clinically reviewed. Kiosk source, local fixture, disposable restored
DB and Android build evidence are recorded in the [connection/printer ledger](docs/architecture/kiosk-backend-printer-recheck-2026-12-07.md);
none certifies a production migration, signed installer or physical printer.

The remaining rows describe source implementations unless explicitly marked WIP/pilot; they do not
prove a target tenant is enabled or migrated. Area index (narrative per entry in
[status-log.md](docs/status-log.md)):

| Area | Migrations | Doc |
| --- | --- | --- |
| POS sale/return/tax, loyalty, shifts, transfers/counts, Scan Manager | `7.84`–`7.98`, `8.0`–`9.6` | [pos.md](docs/business/pos.md) · [inventory.md](docs/business/inventory.md) |
| Retail cash sale of an uncatalogued physical item (Web/Desktop/Mobile POS; append-only sale/return evidence, no stock movement) | `10.129`–`10.130` — **branch implementation; throwaway-DB and browser verified, production deployment unverified** | [pos.md § สินค้าชั่วคราว](docs/business/pos.md) · [database.md](docs/architecture/database.md) |
| Credit sales / AR | `9.30` | [agent-invariants § POS and tax](docs/agent-invariants.md#pos-and-tax) |
| Decision intelligence (Action Center, purchasing, retention) | `9.12`–`9.14` | [dashboard.md](docs/ui/dashboard.md) · [retention-engine.md](docs/ui/retention-engine.md) |
| Catalog variants, sales surfaces, stock policies, archetypes | `9.40`–`9.43`, `9.51`–`9.52` | [inventory.md](docs/business/inventory.md) |
| Restaurant POS, kitchen stations, chat delivery, floor editor, table QR | `9.44`–`9.62` | [pos.md](docs/business/pos.md) · [restaurant-chat-delivery.md](docs/business/restaurant-chat-delivery.md) |
| Restaurant self-order Kiosk, separate Desktop Kiosk device and private Windows installer | `10.144`–`10.153`, `10.155`–`10.156` — **assisted pilot / No-Go for live customers; target DB sign-off, signed installer and physical acceptance pending** | [pilot checklist](docs/business/restaurant-kiosk-pilot-checklist.md) · [Kiosk shell](apps/kiosk-desktop/README.md) |
| Food/beverage counter pickup Kiosk | `10.154` — **TAKEAWAY assisted source pilot / No-Go for live customers; target DB sign-off, physical POS/receipt and target-screen acceptance pending** | [pilot checklist](docs/business/retail-kiosk-pilot-checklist.md) · [POS contract](docs/business/pos.md#food-and-beverage-counter-pickup-kiosk-10154-assisted-source-pilot) |
| Android customer Kiosk shell | **source pilot only** — JVM/debug and emulator instrumentation exist; no selected target hardware, MDM policy, signed release, target-device run or live-customer approval | [Android source](apps/kiosk-android/README.md) · [install plan](docs/business/android-kiosk-install-plan-th.md) |
| Restaurant bill-bound QR self-checkout | `10.156` adds a default-off branch preference and assisted replay fingerprint only — **No-Go**; no provider checkout, settlement or Android sale-receipt job | [self-checkout design](docs/business/android-kiosk-self-checkout-design-th.md) · [payment rules](docs/business/payment.md) |
| Proven order entry and restaurant line source, separate from channel/payment | `10.149`, `10.152` — **source-tree implementation; isolated SQL fixture only, full BMS DB/deployment unverified** | [order-origin.md](docs/business/order-origin.md) · [database.md](docs/architecture/database.md) |
| Realtime outbox + typed GraphQL surface | `9.70`–`9.74`, `9.84`–`9.86` | [realtime audit](docs/architecture/realtime-production-audit.md) |
| Board game cafe (sessions, groups, passes, holds, queue, reservations, offers, chat booking; per-row chat publication of passes/offers) | `9.79`–`10.7`, `10.40`, `10.42`, `10.48`–`10.50`, `10.117` | [board-game-cafe.md](docs/business/board-game-cafe.md) |
| Profit snapshots, persisted reports | `9.95`, `9.97` | [database.md](docs/architecture/database.md) |
| Emergency Offline (mobile cash queue) | `10.5` | [cloud-hybrid-pos.md](docs/business/cloud-hybrid-pos.md) |
| Thai tax evidence, expenses, supplier notes, receipt-QR invoice requests + PDF email | `10.8`–`10.13`, `10.23`–`10.25`, `10.37`–`10.39`, `10.58` | [pos.md](docs/business/pos.md#cloud-receipt-qr--full-tax-invoice-request-1038) |
| Delivery platforms | `10.12`, `10.14`, `10.21` | [delivery-platforms.md](docs/integrations/delivery-platforms.md) |
| Retail Local (licence fail-open, registry, installer reports) · release identity (installer filename must match package/platform/version; conflicting rows hidden) | `10.15`–`10.20`, `10.27`–`10.36` · `10.139` — **merged (#452); not applied to production** | [retail-local.md](docs/business/retail-local.md) |
| Social Login · sample-data ledger · verified shop owner = Administrator (repair of email-signup owners left on Manager) | `10.22` · `10.26`, `10.30` · `10.121`, `10.128` | [agent-invariants](docs/agent-invariants.md) · [owner-repair rollout](docs/architecture/owner-repair-rollout.md) |
| Cross-SKU buy-A-get-B gifts | `10.41` | [pos.md](docs/business/pos.md) |
| Customer chat facts: restaurant/pharmacy assistance, table details, parking, answer evidence | `10.43`–`10.44`, `10.51`–`10.53` | [ai/quality.md](docs/ai/quality.md) |
| Pharmacist-approved guidance, emergency directory, Administrator-only pharmacist licence write | `10.45`–`10.47`, `10.111` | [pharmacy README](apps/web/lib/bms/pharmacy/README.md) |
| AI monthly points (cost = reporting) | `10.54`–`10.56` | [usage-cost-audit.md](docs/ai/usage-cost-audit.md) |
| Homepage app links · SMTP mail provider | `10.57` · `10.59` | [app-downloads.md](docs/business/app-downloads.md) |
| Costing, valuation, branch pricing, promotions · scheduled branch price windows | `10.60`–`10.72` · `10.116` — **source candidate, not deployed** | [database.md](docs/architecture/database.md) · [inventory.md](docs/business/inventory.md) |
| SaaS packages, feature/capacity policy, platform master data | `10.73`–`10.86`, `10.101`–`10.102` | [system.md](docs/architecture/system.md) · [database.md](docs/architecture/database.md) |
| Branch requisitions, operations, production, materials, quality | `10.87`–`10.98` | [agent-invariants.md](docs/agent-invariants.md) · [system.md](docs/architecture/system.md) |
| Branch inventory intelligence · purchase landed cost | `10.99`–`10.100`, `10.103` | [inventory.md](docs/business/inventory.md) |
| Meta inbound hardening/enrichment · Retail Local consented leads/erasure | `10.104`–`10.106`, `10.108` | [database.md](docs/architecture/database.md) · [facebook-messenger.md](docs/integrations/facebook-messenger.md) |
| Pickup queue numbers + call screen (`/pos/queue-board`), queue experience/promo slides, pickup status emails, branch queue-board media; Desktop sell-screen queue strip and one managed queue window per selected external monitor (no migration; multi-monitor hardware/audio unverified) | `10.112`–`10.115` — **new; not yet applied to production** | [pos.md](docs/business/pos.md#pickup-queue-numbers-and-the-call-screen-10111) · [order.md](docs/business/order.md) · [desktop README](apps/desktop/README.md#external-displays) |
| Inbox scope/transaction hardening (Sales owner/helper scope, atomic audit, private media capability) · self-availability | `10.118` | [system-recheck-2026-11-14.md](docs/architecture/system-recheck-2026-11-14.md) · [crm.md](docs/business/crm.md#omnichannel-inbox) |
| Fish-dock intake (live/opening receipts, historical Excel evidence) · owner day view, storage counts, delivery plans · append-only late cost on confirmed LIVE receipts (value only) | `10.119`–`10.120`, `10.138` — **new; not yet applied to production** | [inventory.md](docs/business/inventory.md) · [database.md](docs/architecture/database.md) · [api.md](docs/architecture/api.md) |
| Factory BOM, opt-in output QC hold, production demand, machine evidence | `10.122`–`10.127` — **branch implementation; not applied to production** | [factory-twine-straw-pilot-th.md](docs/business/factory-twine-straw-pilot-th.md) · [operation-production.md](docs/business/operation-production.md) · [database.md](docs/architecture/database.md) |
| Building-material shop pilot: versioned sales quotations, quote site/pickup on orders, sourced technical specs, per-kg weighed prices, supplier-unit PO snapshots | `10.133`–`10.137` — **PILOT / INCOMPLETE; not applied to production** | [building-materials-readiness.md](docs/business/building-materials-readiness.md) · [release evidence](docs/business/building-materials-release-evidence-2026-11-19.md) · [คู่มือร้านวัสดุก่อสร้าง](docs/คู่มือร้านวัสดุก่อสร้าง.md) |
| Twenty-baht shop pilot guide (`/learn/twenty-baht-shop`, `noindex`), product-import `ประเภท VAT` column, mobile return/void original-body retry | no migration — **pilot guide; real-shop evidence pending** | [twenty-baht-shop-pilot-th.md](docs/business/twenty-baht-shop-pilot-th.md) · [learning-center.md](docs/ui/learning-center.md) |
| Lot identity through branch transfers | `10.107` — **WIP for rollout; committed and clone-DB verified, production deployment unverified** | [system.md](docs/architecture/system.md) · [inventory.md](docs/business/inventory.md) |
| File ownership + private community-chat media (personal uploads bound to a user; chat media needs membership) | `10.109` | [database.md](docs/architecture/database.md) · [files API README](apps/web/app/api/files/README.md) |
| Bank reconciliation (imported statements are evidence only; a match exists only after a reviewer confirms it) | `10.110` | [bank-reconciliation.md](docs/business/bank-reconciliation.md) |
| POS connection incident timeline and Support search (legacy diagnostic free text scrubbed) | `10.140` — **not applied to production** | [support-diagnostics.md](docs/business/support-diagnostics.md) |
| POS sale request digest, exact-replay loyalty adjustments, private legacy Inbox/slip files, retail Click & Collect ready/handover + ready email, branch-scoped saved reports | `10.157`–`10.161` — **not applied to production** | [database.md](docs/architecture/database.md) · [order.md](docs/business/order.md) · [pos-backend recheck](docs/architecture/pos-backend-recheck-2026-12-07.md) |
| Store credit issue bound to one exact retry request (+ same-tenant customer check and audit) | `10.163` — **not applied to production** | [full-feature-recheck-2026-12-10.md](docs/architecture/full-feature-recheck-2026-12-10.md) · [database.md](docs/architecture/database.md) |
| Per-request AI history for the store Administrator (redacted before insert; `/admin/ai-history`) | `10.164` — **not applied to production** | [usage-cost-audit.md](docs/ai/usage-cost-audit.md) · [database.md](docs/architecture/database.md) |
| Retail growth: reviewed purchase suggestions · customer after-sale requests (evidence only) · LINE-consented retention campaigns · exact Action Center sources | `10.165`–`10.168` — **not applied to production; read by current code** | [growth plan](docs/business/retail-growth-feature-plan-th.md) · [retention-engine.md](docs/ui/retention-engine.md) · [database.md](docs/architecture/database.md) |
| Private platform-admin UI journey reviews (`/admin/ui-journeys`) | `10.169` — **not applied to production** | [plan](docs/testing/ui-journey-review-plan-th.md) · [database.md](docs/architecture/database.md) |
| One-time POS pairing code (10-minute single-use QR/code redeemed for the device token; QR v2 with optional shop-CA pin enforced by Desktop/Android/iOS; iOS pinning compiled only) | `10.170` — **not applied to production** | [local-pos-server-lan.md § M2](docs/architecture/local-pos-server-lan.md) · [database.md](docs/architecture/database.md) · [api.md](docs/architecture/api.md) |
| POS return/blind-return retries bound to the complete request · restock opt-in evidence fingerprint | `10.171`–`10.172` — **not applied to production; every POS return and restock opt-in needs them** | [pos.md](docs/business/pos.md) · [database.md](docs/architecture/database.md) |
| Restaurant opening plans (versioned scenarios), campaign plan metadata, storefront theme colour | `10.173` — **not applied to production; `/shop` and store settings read it** | [restaurant-launch-planning.md](docs/business/restaurant-launch-planning.md) · [database.md](docs/architecture/database.md) |
| Payroll: void a mistaken pay rate with a reason (append-only evidence) | `10.180` — **merged (#508); not applied to production; `/admin/payroll` reads it** | [payroll.md](docs/business/payroll.md) · [recheck ledger](docs/architecture/full-system-recheck-2026-12-23.md) |
| Order status emails queued with the status change: bounded retry, an uncertain send is held and never repeated by itself; `/admin/orders` lists held messages and staff may send one again after confirming | `10.181`–`10.182` — **branch implementation; throwaway-DB verified, no real provider send, not applied to production** | [order.md](docs/business/order.md) · [database.md](docs/architecture/database.md) |
| Deposits belong to the shift that received them, so settling one later never moves its cash into another drawer | `10.183` (merged, #510), `10.185` (web/Inbox orders, data only) — **throwaway-DB verified, not applied to production; every shift close and report reads the column** | [pos.md](docs/business/pos.md) · [database.md](docs/architecture/database.md) |
| Live events for reservation-deposit and board-game pass payments (trigger function and grants only) | `10.186` — **merged (#528); applied to production 2026-12-25 (owner's check); payments work without it** | [database.md](docs/architecture/database.md) |
| Cancelling a retention campaign draft nobody approved, which frees its customers for that month | `10.184` — **branch implementation; throwaway-DB verified, not applied to production; creating a draft needs its index** | [retention-engine.md](docs/ui/retention-engine.md) · [database.md](docs/architecture/database.md) |
| Fail-closed tenant policies for transfers, counts, transfer lots and restock (merged as a second `10.170`, renumbered with identical SQL) | `10.176` — **not applied to production** | [database.md](docs/architecture/database.md) |
| One-shot generated-report email attempts, branch-scoped VAT/stock-ledger exports, `/learn/tax-accounting` guide | `10.162` — **not applied to production** | [ai/tools.md](docs/ai/tools.md) · [database.md](docs/architecture/database.md) · [learning-center.md](docs/ui/learning-center.md) |
| Stock-first onboarding: opt-in menu modules, opening stock documents, products without a selling price, adjustment reasons | `10.177` — **merged (#501); not applied to production; every product read needs the column** | [stock-first-onboarding-th.md](docs/business/stock-first-onboarding-th.md) · [inventory.md](docs/business/inventory.md) |
| Opt-in module access per shop, checked on the server on top of RBAC (enabled modules can only be added); `OFFLINE_LOCAL`/`SINGLE_MAIN` profile for newly provisioned Retail Local shops | `10.179` — **merged (#509); not applied to production; a shop without a row keeps its old behaviour, but a new Retail Local install cannot finish without the table** | [stock-first-onboarding-th.md](docs/business/stock-first-onboarding-th.md) · [database.md](docs/architecture/database.md) · [api.md](docs/architecture/api.md) |
| Buffet costing: per-head packages, cost/price plan, service rounds (issue/return/waste), web restaurant POS sale, planned vs actual, 10 forms (`/admin/buffet`) | `10.178` — **merged (#506); not applied to production, throwaway-DB verified only** | [buffet-costing-th.md](docs/business/buffet-costing-th.md) |
| Restaurant/café management gaps: payroll & OT (gross pay runs, confirmed time, no deductions, no role seeded) · campaign purchase-history filter, linked-coupon issuance, 30-day attribution, per-tenant send pilot allowlist · planner break-even/payback/seat utilisation + actual-sales baseline + PDF · 65 restaurant templates (`/admin/restaurant-templates`) | `10.174`–`10.175` — **merged (#498); not applied to production, throwaway-DB verified only** | [payroll.md](docs/business/payroll.md) · [gap review + rollout limits](docs/business/restaurant-management-gaps-2026-12-21-th.md) · [retention-engine.md](docs/ui/retention-engine.md) · [restaurant-launch-planning.md](docs/business/restaurant-launch-planning.md) |
| Reviewed customer merges, signed web-chat sessions, Work Assistant, desktop shell, native printing, mobile QR pairing, stock integrity (receiving/counts/lots), admin knowledge search + public feature search, Inbox AI reply delivery status, release feature manifest, server-reviewed public retail cart (published packs), retry-safe shipment creation, tenant-settings Administrator gate, Thai/English POS/mobile/desktop language switching, operator error messages, admin-session live gates, log redaction ([logging-and-triage.md](docs/architecture/logging-and-triage.md)), HTTPS-only pairing links, same-shift offline replay, all-or-nothing partial-return lines with replay matching, Inbox list/detail split and race-safe mark-read, supplier master editor (`bmsUpsertSupplier`), transactional customer master writes, validated shipping settings, configured-only realtime WebSocket URL, menu and price advice in the staff assistant (`get_menu_advice`, text answers, BETA) | no migration | [crm.md](docs/business/crm.md) · [work-assistant-coverage.md](docs/ai/work-assistant-coverage.md) · [pos.md](docs/business/pos.md) · [inventory.md](docs/business/inventory.md) · [release-feature-control.md](docs/release-feature-control.md) |

Migrations not yet applied to production: [CLAUDE.local.md](CLAUDE.local.md) § ก่อน production —
check the target DB; several features need their migration first.
The open-item POS build needs `10.129` and `10.130` applied in order before rollout. Audit
traceability now uses `10.131`/`10.132`; the factory migrations retain `10.122`–`10.127`. See
[audit traceability rollout](docs/architecture/audit-traceability.md#verification-and-rollout)
for handling environments that ran the old audit filenames. The building-material pilot needs
`10.133`–`10.137` before its code is deployed: `10.134`, `10.136` and `10.137` are read by every
order insert, POS price check and PO create/receipt (declared in schema-readiness). `10.139` hides
existing Retail Local release rows whose filename disagrees with their metadata; run the read-only
release identity diagnostic before applying it. `10.140` irreversibly nulls legacy
`bms_support_events.message` and non-coded context. `10.157`, `10.158` and `10.160` are read by
POS sale, loyalty adjustment and order paths (declared in schema-readiness), so apply them before
deploying current `develop`. `10.159` makes recognised Inbox/slip files private; never revert it to
public. `10.163` (store credit issue) is also declared in schema-readiness, as are `10.165`–`10.181`, `10.183`
and `10.184`; run `10.185` once more right after the web deploy;
migrations left out on purpose carry a reason in `READINESS_EXEMPTIONS` (`scripts/schemaReadiness.mts`). The last
recorded full local run is 2026-12-24 on the follow-up branch: 526 pure files, 175 DB contract files on a throwaway
database with synthetic shops, the production build and the PR browser smokes
([third-pass ledger](docs/architecture/full-system-recheck-2026-12-24.md#final-checks)). CI (`gate.yml`) now runs the gate and, in a separate `database` job,
every DB contract except `freemium-restored` on each PR. Neither establishes production deployment or
that a migration works on real shop data.

## AI rules (non-negotiable)

- AI **never** writes SQL or touches the DB — only approved tools ([ai/tools.md](docs/ai/tools.md)).
  It never fabricates stock/price/order numbers, and never sets a price, pack size or
  pieces-per-unit (a pack code reaches `create_order` as a name; size/price come from
  `bms_product_packs` server-side).
- Sensitive actions (delete, refund, cancel, change price, adjust stock) need **human confirmation
  + RBAC**. Every AI tool attempt is audited without raw args/PII; sensitive writes audit **inside
  the same transaction** as the money/stock they move; revisions hold before/after snapshots.
- **No customer order before the customer saw every line and said yes.** First `create_order`
  writes nothing (`CONFIRMATION_REQUIRED`); the pipeline shows a server-composed summary; only a
  call matching the affirmed fingerprint writes. The signal is server-only (`ExecCtx`). Ambiguous
  pharmacy matches use server line codes (`A1/B2`) and still need that second confirmation.
- **Chat table bookings follow the same rule:** preview writes nothing; only a short affirmative
  to the latest server summary (15-min fingerprint, consumed by any other message) creates a
  request; only branch policy or PIN-authenticated staff confirm a table. `REQUESTED`/`WAITING` is
  never "reserved". Board-game and restaurant tables both follow it.
- **Customer chat states what the shop published, never an inference.** Unknown = "not provided",
  never "none"; capacity ≠ vacancy; a truncated list never proves absence. Clinical questions get
  approved guidance or the fixed pharmacist handoff; emergency wording is checked before any
  context read.
- **No empty turn.** A text-less model turn is a failure (`ai.empty_reply`): tell the customer the
  system failed and alert a human; never ask them to retype.
- **Staff assistant catalog states capability, never tenant state.** `AVAILABLE`/`CONDITIONAL`/
  `BETA`/`MOCK` per capability; anything not proven end to end (e-Tax, Shopee/Lazada, ESC/POS) is
  `BETA`. Page context re-ranks but never answers or grants permission (`matchedQuery` gates
  citations); guide routes must render. FAQ/limit text is payload, never scored. Every question
  shipped or verified is pinned in `scripts/ai-eval/work-assistant-question-corpus.mts` to the
  entry that must rank **first**; every entry needs one. `/pos` uses register-only guides
  (`pageId === "pos"`), no AI call.
- **Licensing never sanctions a shop.** Retail Local licence/trial/review state never blocks POS,
  payment, stock, tax, backup, restore, updates or data access; no kill switch.
- **`/api` is not protected by location.** `middleware.ts` guards `/admin/**` only. Every route
  authenticates itself (`authorizeAdminRoute(perm)`, verified webhook signature, cron token) and
  derives the tenant server-side; public routes need a rate limit. Enforced by
  `inventory-tenant-scope-contract`.
- **POS/branch ops:** device Bearer + `x-scope: pos`; server derives tenant/location/device; every
  mutation re-checks cashier PIN + permission. REST and GraphQL call the same service, neither is an
  AI tool; a future tool needs a `tools/catalog.ts` wrapper. Never call one adapter from another.
- **Realtime is a hint sharing the business transaction.** Outbox row in the same tenant tx,
  published after commit; `apps/ws` never touches Postgres. A trigger bug rolls back the business
  write: touch only its own table's columns, grant the `SECURITY DEFINER` owner explicitly, and
  emit allowlisted scalars only (no PII/bodies/payments/clinical). See
  [agent-invariants § Realtime](docs/agent-invariants.md#realtime-invalidation-architecture).
- **A column `createOrderInTx()` always writes is a deploy blocker.** Declare it in
  `scripts/schemaReadiness.mts` and regenerate `db/checks/schema-readiness.sql` in the same change
  (`schema-readiness-coverage-contract`).
- **`schema.graphql` is the client contract.** Regenerate with `npm run schema:export` in the same
  change; mobile ops never take tenant/location/device/shift from the caller; money/stock/document
  mutations carry `idempotencyKey`; old fields stay `@deprecated`.
