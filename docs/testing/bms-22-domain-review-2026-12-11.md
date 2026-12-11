# BMS: review of prompts 1–22 (11 December 2026)

This review followed [the 22 domain prompts](../bms-ai-work-prompts-th.md). Each row records the main path inspected. “No verified defect” means the inspected path and available DB-free checks did not establish one; it is not a production sign-off or a claim that every branch of the domain was exercised.

## Domain results

| # | Domain | Main evidence inspected | Result |
| --- | --- | --- | --- |
| 1 | Customer AI | `pipeline.ts`, `tools/catalog.ts`, `tools/runtime.ts`, AI guidelines and runtime contracts | No verified defect in the inspected tool boundary. |
| 2 | CRM identity | `customerMergeReview.ts`, `customers.ts`, `graphql/bmsCustomers.ts`, customer merge UI and contracts | No verified defect in the inspected merge path. |
| 3 | Orders and stock | `orders.ts`, order stock-line contracts, order migrations | No verified defect in the inspected order transaction path. |
| 4 | POS, payment and tax | `pos.ts`, `taxDocuments.ts`, POS/tax invariants and contracts | No verified defect in the inspected settlement and document paths. |
| 5 | Inventory and lots | `stockTransfers.ts`, `stockCounts.ts`, inventory REST routes/UI, branch inventory invariants and contracts | No verified defect in the inspected send/receive/count paths. Lot rollout remains WIP as documented. |
| 6 | Security and permissions | Upload routes, `storage.ts`, tenant settings auth and file visibility contracts | Fixed orphaned storage bytes after a failed `files` insert and masked raw storage errors in two upload responses. |
| 7 | Delivery integrations | Webhook route, `deliveryPlatforms/webhooks.ts`, delivery invariants and contracts | No verified defect in the inspected signature/intake path. Contract-blocked providers remain blocked. |
| 8 | Dashboard and health | `systemHealth.ts`, system-health page, observability invariants and contracts | No verified defect in the inspected read-only health path. |
| 9 | Web workflow | Product, stock transfer/count and customer screens; i18n/permission contracts and fixture browser smokes | No verified defect in the inspected screens. |
| 10 | Realtime | `packages/realtime`, `apps/ws/src/security.ts`, realtime invariants and contracts | No verified defect in the inspected ticket/event boundary. No restored-database trigger proof in this run. |
| 11 | Catalog and price | `products.ts`, product UI, catalog invariants and contracts | No verified defect in the inspected variant/pack/surface path. |
| 12 | Restaurant | `restaurantPos.ts`, restaurant floor UI, restaurant invariants and contracts | No verified defect in the inspected check-to-POS path. |
| 13 | Board game | `boardGameChatActions.ts`, board-game UI, chat booking invariants and contracts | No verified defect in the inspected preview/consent path. |
| 14 | Pharmacy | Pharmacy README, `pharmacy/intake.ts`, AI guidelines and pharmacy contracts | No verified defect in the inspected non-clinical routing boundary. No live provider/clinical sign-off. |
| 15 | Kiosk | `retailKiosk.ts`, kiosk admin route/UI, kiosk invariants and contracts | No verified defect in the inspected proposal/review path. No field hardware sign-off. |
| 16 | Mobile and Desktop POS | Mobile offline/pairing code, Desktop pairing store and their own suites | No verified defect in the inspected device paths. |
| 17 | Financial operations | `expenseDocuments.ts`, `bankReconciliation.ts`, `taxDocuments.ts`, expense UI and contracts | No verified defect in the inspected expense/statement/tax paths. |
| 18 | AI accounting | `aiUsage.ts`, `aiMetering.ts`, AI accounting invariants and contracts | No verified defect in the inspected usage/cost path. |
| 19 | Cron and mail | Cron routes, scheduler/follow-up rules and mail contracts | No verified defect in the inspected cron authorization path. |
| 20 | Signup and accounts | `lib/auth/social.ts`, admin identity/session code, auth invariants and contracts | No verified defect in the inspected provider/session path. |
| 21 | Store operations | `operationChecklists.ts`, `operationQuality.ts`, operations UI, operations invariants and contracts | No verified defect in the inspected checklist/hold path. |
| 22 | Retail Local | `apps/retail-local-agent/stage.go`, Retail Local invariants and Go suite | No verified defect in the inspected signed-stage path. No installed-hardware sign-off. |

## Changes from this review

- `insertFileRow()` now removes bytes written by file, buffer or stream uploads when the metadata INSERT fails. The original INSERT error remains the caller's error even if cleanup also fails.
- Store logo and customer-display-background upload routes now return a fixed 500 message instead of a storage or database exception message.
- Added DB-free contracts for failed metadata cleanup and upload-route error/authorization behavior.

## Verification and limits

- The initial Web gate passed release inventory, regression inventory, typecheck, 4,216 pure tests (6 skipped), production build, and 83/83 PR fixture browser smokes.
- After the code changes, the two new contract files passed (4 tests), including 401/403 and server-derived tenant assertions for both upload routes. Web typecheck, regression inventory, browser catalog (93 entries), and production build passed. The full post-change pure run passed 4,220 tests (6 skipped).
- The isolated signed-checkout browser smoke passed 1/1 against a fresh, labelled PostgreSQL tmpfs fixture: Thai/English at 1280/390 px, with no payment rows. The runner removed the fixture container.
- Desktop passed 189 tests; Mobile passed 535 tests; the Retail Local Go agent passed `go test -count=1 ./...`; `packages/realtime`, `apps/ws`, and `packages/graphql-core` builds passed.
- Syntax checks passed for all 14 changed or added JavaScript runner/smoke files. The changed-file secret-pattern scan found no candidate key, token, database credential URI, or sensitive file path.
- DB contract suites, restored-database realtime triggers, live AI/provider calls, payment-provider integration, and physical POS/Kiosk hardware were not run. Those require the dedicated disposable environments or external systems described in the repo documentation.
