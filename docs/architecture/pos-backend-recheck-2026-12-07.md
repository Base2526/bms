# POS + backend recheck — 2026-12-07

Ledger for [pos-backend-recheck-prompt-th.md](../business/pos-backend-recheck-prompt-th.md).
Branch `codex/pos-backend-recheck-20261207` from `origin/develop` `fdeb54b8` (+ the prompt commit).
Statuses: `TODO / IN-PROGRESS / FIXED / VERIFIED / BLOCKED(reason) / ACCEPTED(reason)`. A row is
VERIFIED only when a test that fails on the old code (or a mutation that proves the test bites)
passes on the new code. FIXED = source fix with a passing test but no failing-before proof.
Nothing here deploys, applies a production migration, or proves a target tenant is enabled. All DB
evidence comes from throwaway databases on `localhost:5433` (`bms_pos_recheck_1207`, restored from
a dump, and `bms_realtime_test`). This branch adds no migration.

## Known suspects from system-recheck-2026-11-24 (K)

| ID | Suspect | Finding | Fix / test | Status |
| --- | --- | --- | --- | --- |
| K1 | Stock count branch scope; idempotency of adjust/wastage/loyalty/store credit | Counts (REST + GraphQL) and `bmsRecordInventoryWastage` ignored branch scope. Store credit issue without a code minted a new random card on retry. `bmsAdjustStock` (admin bulk adjust) had no retry key: a lost reply + retry moved stock twice | `102bbfe7` count service takes `allowedLocationIds`, wastage uses `userCanAccessLocation`; `46005970` HMAC-derived card code from optional `idempotencyKey`; `c69b3e52` `adjustStock` stores its result in `bms_inventory_operation_idempotency` (9.88) and the bulk dialog keeps one key per row until reopened. Tests: inventory-multilocation-db 17/17, stock-adjust-branch-scope 2/2, store-credit-db 12/12 (old code fails each) | VERIFIED (loyalty manual adjust key: residual) |
| K2 | Best-effort audit after commit; plain `query()` tenant writes | (a) Pack price upsert/delete, AI point adjustments, loyalty expiry and VAT settings audited after commit with `audit()` (a crash between commit and audit lost the row). (b) `expenseDocuments` and `tenantTx` paths ran on `lib/db.runInTransaction` (login role, no `bms.tenant_id`); the e-Tax queue updated rows after the claim without `tenant_id` | `9640b4f5` `insertAuditInTx` before COMMIT with `auditActorFromCtx`, `SYSTEM` actor for the expiry cron, VAT update `FOR UPDATE` with before/after; `0325d087` tenant transactions + `tenant_id` filters. Tests: sensitive-write-audit-in-tx 5/5, tenant-write-scope 3/3, loyalty-db 36/36, pos-shift-ops-db 26/26 | VERIFIED |
| K3 | `x-scope: web` with public + admin cookies | `loadPermissions` resolved staff permissions while the request carried a different storefront user | `4d23e51d` refuse `MIXED_IDENTITY` when `ctx.user.id !== ctx.admin.id` under web scope. Test: mixed-identity-permission 2/2 (old code fails) | VERIFIED |
| K4 | SQL console role | Platform-admin only, runs as the login role, writes disabled in production | none | ACCEPTED(platform-admin tool; tenant staff cannot reach it) |
| K5 | Mobile retry keys, return/void keys in memory, offline review rows | (a) Mobile keeps the old key after an edit, so the server must refuse a different payment (fixed under P5). (b) Return/void keys live in memory; an app kill between send and reply forgets them. (c) Offline `NEEDS_REVIEW` rows block shift close and unpair until a manager reviews | (a) `b318075b`. (b) design only: a per-order PIN-free journal that keeps the key and asks for the PIN again on restore. (c) intentional; manager override needs a product decision | K5a VERIFIED · K5b/K5c residual |
| K6 | Desktop token exposure, display preload, fuses, external navigation | No Electron fuses; `bms-pos:get-device-token` answered any frame; `openExternal` accepted `http` to any host | `636d1792` `electronFuses` (no run-as-node/`NODE_OPTIONS`/inspect, asar only + integrity), token IPC requires the top-level frame, external links `https` or loopback `http`. Utility windows keep the preload (language provider and queue board need it). Tests: desktop 189/189 (new packaging + window-lifecycle cases); fuse wire read back from an unpacked build | FIXED (packaged exe not launched; no CSP: residual) |
| K7 | Webhook rate-limit key before signature; web-chat tenant | Both still present | `8076a751` stage-1 shop+caller bucket before the signature, shop bucket after; web chat 404s non-UUID/unknown/inactive shops before the pipeline. Tests: webhook-rate-limit-stage 7/7, web-chat-session 4/4 (old routes fail) | VERIFIED(source) |
| K8 | Epoch-string timestamps | `User`, `Notification`, `Comment` `String!` timestamps serialized `Date` as epoch numbers | `65b0844a` `isoTimestampValue`. Test: graphql-timestamp-fields 3/3 | VERIFIED |
| K9 | Admin shift/report branch scope; device-only customer reads; diagnostics permission; Mobile localhost/keychain; printer status correlation | (a) Shift overview/export, admin open/close shift, `report.view` resolvers, saved single-location reports and staff report tools read every branch. (b) Device-only member/recent sale/deposit reads returned full phone numbers. (c) Diagnostics write needs no extra permission. (d) Mobile accepted `http://localhost` pairing in release builds; the keychain item could be restored from a backup. (e) Printer status reply correlation | (a) `84ebb414` `resolveReportLocationScope` + shift scope checks; (b) `c7dd1a55` `maskPhoneForDevice`; (d) `13d45e81` loopback `http` only in `__DEV__`, `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`; (e) `c8cbcea2` tests for late/stray/ASB bytes. Tests: report-branch-scope 6/6, pos-device-phone-mask 3/3, pos-shift-ops-db 26/26 (mutation fails 1), mobile jest 531/531 (printer mutation fails 1) | K9a/b/d/e VERIFIED · K9c ACCEPTED(append-only allowlisted events, rate limited; a new permission needs a migration + seed) · tenant-wide dashboard residual |
| K10 | Legacy pre-`9.26` Inbox files on `/api/files/<id>` (read-only) | Source alone cannot show whether legacy rows are still public | Read-only diagnostic for the operator: `SELECT visibility, count(*) FROM files WHERE filename ~ '^([0-9]+-)?(bms-inbox-\|line-(image\|video\|audio)-[0-9]+[.])' GROUP BY 1;` | BLOCKED(needs a target DB read; production not touched) |

## Flow sweep (P / RP / B / X)

Suite results come from the DB sweep and pure runs listed under Commands.

| ID | Flow | Finding | Fix / test | Status |
| --- | --- | --- | --- | --- |
| P1 | Pairing + device auth | Mobile release builds accepted cleartext loopback pairing (K9d); desktop token IPC (K6) | `13d45e81`, `636d1792`; pos-route-guard pure suite, mobile pairing/deviceStore tests | VERIFIED |
| P2 | Cashier PIN on every mutation | No gap found; `pos-route-guard-contract` enforces PIN + permission on every `/api/pos` mutation | existing suites | VERIFIED |
| P3 | Sale via `recordPosSale()` | Replay matches by key only; comparing the body needs a request-hash column (migration + readiness blocker). Clients keep the body with its key | pos-open-item-db, pos-serial-db, pos-offline-product-db, pos-shift-ops-db | VERIFIED · body hash residual |
| P4 | Return / void / refund | No new gap; return/void keys in memory (K5b) | pos-blind-return-db, pos-cross-branch-return-db | VERIFIED · K5b residual |
| P5 | Shift, cash movement, approvals | Deposit `takeDeposit`/`addToDeposit` replayed TAKEN for any payment with the key (other bill/amount/method). Mobile operations keep the old key after an edit, so they hit this | `b318075b` exact-payment replay, otherwise INVALID (also the concurrent path). Tests: deposits-db 12/12 (old code fails), pos-shift-ops-db, pos-approvals-db, pos-cash-formula-db | VERIFIED |
| P6 | Member, loyalty, store credit, AR | Store credit retry (K1), device phone exposure (K9b) | `46005970`, `c7dd1a55`; store-credit-db, loyalty-db, pos-loyalty-db, ar-db | VERIFIED · loyalty manual key residual |
| P7 | Receipt and tax documents | e-Tax queue tenant filter, VAT audit (K2) | `0325d087`, `9640b4f5`; tax-document-numbering-db, tax-sales-report-db, tax-backoffice-guards-db, cloud-tax-request-db, receipt-delivery-db, expense-documents-db | VERIFIED (no real e-Tax provider) |
| P8 | Pickup queue, parked sales, diagnostics | Diagnostics permission (K9c accepted) | pos-scan-manager-db | VERIFIED · restaurant-pickup-db not run (no `:5547` DB) |
| P9 | Language and operator errors | No gap found in source; Thai/English strings covered by existing pure suites | existing suites | VERIFIED(source) |
| RP1–RP4 | Restaurant POS, kitchen, payment, Kiosk handoff | No new gap in source | restaurant-pos-db, kitchen-station-db, restaurant-completion-db, restaurant-request-db, restaurant-floor-admin-db, restaurant-kiosk(-device/-attribution)-db, retail-kiosk-db, restaurant-costing/actual-costs-db | VERIFIED (no physical printer or Kiosk device) |
| B1 | Orders | No new gap | order-confirmation-db, order-extra-lines-db, order-list-batch-db, reserve-stock-db | VERIFIED |
| B2 | Inventory | K1 count/wastage scope, adjust key | multi-store-stock-db, stock-integrity-db, stock-ledger-db, staff-stock-transfer-route-db, inventory-multilocation-db | VERIFIED |
| B3 | Payments | Slip tenant scope intact; no real provider called | payment-slip-tenant-db | VERIFIED |
| B4 | Auth / tenancy | K3 mixed identity, K2b tenant writes | mixed-identity-permission, tenant-write-scope, inventory-tenant-scope, pharmacy-counter-authorization-db | VERIFIED |
| B5 | Audit | K2a | sensitive-write-audit-in-tx, user-admin-audit-db; audit-traceability-db skips without its disposable flag | VERIFIED · audit-traceability-db not run |
| B6 | Realtime | No new gap | realtime-domain-db, realtime-outbox-db on `bms_realtime_test` | VERIFIED |
| B7 | Redis | No new gap; webhook buckets (K7) | webhook-rate-limit-stage | VERIFIED(source) |
| B8 | GraphQL | K8 timestamps; new optional keys exported to `schema.graphql` and mobile codegen | graphql-timestamp-fields, schema export | VERIFIED |
| B9 | Cron | Loyalty expiry audit actor `SYSTEM` (K2a) | loyalty-db | VERIFIED |
| B10 | Logging | This branch adds no secrets or PII to logs | review | VERIFIED(source) |
| X | Cross-cutting: branch scope, device masking, retry keys | Covered by the K1/K9 rows | see above | VERIFIED |

## Commands run

| Command | Exit | Result |
| --- | --- | --- |
| `node scripts/run-contract-tests.mjs pure` (after `84ebb414`) | 0 | 4128 pass / 0 fail |
| `node scripts/run-contract-tests.mjs pure <new suites>` | 0 | timestamp 3/3, webhook stage 7/7, web chat 4/4, tenant write 3/3, audit in tx 5/5, report scope 6/6, phone mask 3/3, mixed identity 2/2 |
| DB sweep (one suite at a time; table below) | 0 | 493 pass / 0 fail across 41 suites; 5 skipped by their own flags; 1 not run |
| `apps/desktop`: `npm test` · `npm run lint` · receipt · smoke | 0 | 189/189 · ok · 13/13 · ok |
| `apps/mobile`: `npm run typecheck` · `npm run lint` · `npx jest` | 0 | ok · 0 errors (2 warnings) · 67 suites / 531 tests |
| `npm run regression:inventory` | 0 | 816 files classified |
| `cd apps/web && npm run gate` (first run) | 1 | pure 4129/4 fail: two lifted-source harnesses lacked `maskPhoneForDevice` and the inventory retry stubs; fixed in `db26cfbc` |
| `cd apps/web && npm run gate` (`db26cfbc`) | 0 | release features + regression inventory + typecheck + pure (4139 tests, 4133 pass, 0 fail) + build |

DB sweep (`pass/fail/skip`; `bms_pos_recheck_1207` unless marked):

| Suite | pass/fail/skip |
| --- | --- |
| ar-db | 26/0/1 |
| cloud-tax-request-db | 19/0/0 |
| deposits-db | 12/0/0 |
| expense-documents-db | 6/0/0 |
| inventory-multilocation-db | 17/0/0 |
| kitchen-station-db | 17/0/0 |
| loyalty-db | 36/0/0 |
| multi-store-stock-db | 18/0/0 |
| order-confirmation-db | 5/0/0 |
| order-extra-lines-db | 9/0/0 |
| order-list-batch-db `[bms_realtime_test]` | 1/0/0 |
| payment-slip-tenant-db | 1/0/0 |
| pharmacy-counter-authorization-db | 17/0/0 |
| pos-approvals-db | 5/0/0 |
| pos-blind-return-db | 9/0/0 |
| pos-cash-formula-db | 6/0/0 |
| pos-cross-branch-return-db | 4/0/0 |
| pos-loyalty-db | 13/0/0 |
| pos-offline-product-db `[bms_realtime_test]` | 3/0/0 |
| pos-open-item-db | 11/0/0 |
| pos-scan-manager-db | 7/0/0 |
| pos-serial-db | 12/0/0 |
| pos-shift-ops-db | 26/0/0 |
| receipt-delivery-db | 7/0/0 |
| reserve-stock-db | 9/0/0 |
| restaurant-completion-db `[bms_realtime_test]` | 10/0/0 |
| restaurant-floor-admin-db | 9/0/0 |
| restaurant-pos-db | 53/0/0 |
| restaurant-request-db | 1/0/0 |
| staff-stock-transfer-route-db `[bms_requisition_test]` | 2/0/0 |
| stock-integrity-db `[bms_realtime_test]` | 17/0/0 |
| stock-ledger-db | 8/0/0 |
| store-credit-db | 12/0/0 |
| tax-backoffice-guards-db | 6/0/0 |
| tax-document-numbering-db | 10/0/0 |
| tax-sales-report-db | 19/0/0 |
| user-admin-audit-db `[bms_realtime_test]`, `BMS_TEAM_DISPOSABLE_DB=1` | 2/0/0 |
| realtime-domain-db `[bms_realtime_test]` | 1/0/0 |
| realtime-outbox-db `[bms_realtime_test]` | 1/0/0 |
| restaurant-costing-db `[bms_realtime_test]` | 25/0/0 |
| restaurant-actual-costs-db `[bms_realtime_test]` | 21/0/0 |
| audit-traceability-db | 0/0/3 (skipped: needs `BMS_AUDIT_DISPOSABLE_DB=1`) |
| restaurant-kiosk-db, restaurant-kiosk-device-db, restaurant-kiosk-attribution-db, retail-kiosk-db | skipped (their own disposable-fixture flags; covered by the Kiosk recheck ledger) |
| restaurant-pickup-db | not run: needs `bms_restaurant_readiness_test` on `:5547`, not running here |

## Not run / blocked

- Production DB, production deploy, real providers (payment, e-Tax, carrier, email, LINE, SMS): not touched, by rule.
- K10 legacy file visibility needs a read of the target DB.
- `audit-traceability-db` skips without `BMS_AUDIT_DISPOSABLE_DB=1`; not run.
- `restaurant-pickup-db` needs `bms_restaurant_readiness_test` on `:5547` (not running here); this branch did not touch pickup code.
- Kiosk DB suites skip without their fixture flags; see the Kiosk recheck ledgers.
- The desktop build was unpacked only to read the fuse wire; the exe was not launched (it shares the real `userData`).
- No physical printer, cash drawer, Kiosk, or signed installer/APK.

## Residual risk

- The tenant-wide dashboard (`bmsDashboard` and the AI `get_dashboard` tool) still aggregates every branch for a branch-restricted user; one query feeds the admin home page and needs a redesign.
- K5b: mobile return/void keys live in memory; a kill between send and reply forgets the key.
- K5c: offline `NEEDS_REVIEW` rows block shift close/unpair until reviewed (product decision).
- P3: sale replay compares the key, not the body (request-hash column = migration + readiness blocker).
- Loyalty manual adjust has no retry key (needs a migration; single-shot dialog with a mandatory reason).
- The desktop renderer has no CSP; utility windows keep the preload.
- Existing mobile keychain items keep their old accessibility class until the device re-pairs.
- The throwaway DB is a restored dump, not the production schema; production migration state is unknown from `9.94` on.
