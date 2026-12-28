# Full feature/function recheck — 2026-12-10

Branch: `codex/full-feature-recheck-20261210`, based on `origin/develop` at `20aaa05a9`.
This ledger distinguishes source evidence from disposable-DB, browser, native, hardware,
provider and target deployment evidence. No production database or external provider is used.

Status vocabulary: `TODO`, `INVESTIGATING`, `CONFIRMED`, `FIXED`, `VERIFIED(source)`,
`VERIFIED(DB)`, `VERIFIED(browser/native)`, `BLOCKED(reason)`, `ACCEPTED(reason)`.

| ID | Flow | Finding / source evidence | Severity | Status | Required proof / limit |
| --- | --- | --- | --- | --- | --- |
| A | Work Assistant promotion guidance | `assistantKnowledge/guides.ts` said `BUY_A_GET_B` was unsupported; `productPromotions.ts` and `docs/business/pos.md` support it for retail POS | P1 | VERIFIED(source) | New content test failed on old copy, then 20/20 passed; live-model answer unrun |
| B | Store credit issue | `storeCredit.ts` replay compared amount/customer only and had no `bms_audit_log` insert; a supplied `customerId` also lacked a same-tenant existence check | P1 | FIXED | `10.163` + complete payload hash, required retry key, explicit REST/GraphQL confirmation, same-tx audit and tenant customer check; DB contract extended but disposable DB unavailable |
| C | Stock counts | REST and staff GraphQL omitted the service's retry key; item/apply/cancel replay preceded branch access | P1 | FIXED | Adapters forward key, Admin tab journals digest/key, service checks branch before replay; pure adapter tests pass, new DB denial cases unrun without disposable DB; POS Mobile unchanged |
| D | Order status email | `orders.ts`/`payments.ts` call `void notifyOrderStatusEmail` after commit; `orderNotify.ts` catches failure | P1 | CONFIRMED | Durable outbox, worker and duplicate-send DB proof. **Implemented 2026-12-23 in `10.181`** ([ledger](full-system-recheck-2026-12-23.md)); no real provider send |
| E | Dashboard branch scope | `bmsDashboard.ts` and staff tool now pass allowed branch IDs to `getDashboard` | P1 historical | VERIFIED(source) | Previous ledger residual is fixed on current `develop`; target/DB proof remains separate |
| F | POS replay/mobile retry/offline | `develop` already includes `10.157` sale request hash, `10.158` loyalty adjustment replay and Mobile `pendingSaleAction` journal. Older POS ledger residuals are historical. Offline `NEEDS_REVIEW` policy and installed-device recovery still need field proof | P1/P2 | VERIFIED(source) for the three historical fixes; TODO for field recovery | Current-source tests and disposable DB/native restart proof; do not reopen completed source work |
| G | Legacy Inbox files | `10.159` backfills recognized legacy Inbox and slip filenames to private, and the generic file route denies these names even before migration | P1 conditional | FIXED(source); BLOCKED(target read) | Read-only target diagnostic must establish whether migration ran and whether any unmatched historical rows remain |
| H | Release evidence and pilots | Feature registry baseline, Kiosk/hardware/provider/target gates | P2 | TODO | Exact commit tests and external sign-off; never infer production readiness |
| I | Work Assistant receipt-QR tax request guidance | Coverage inventory had no guide for the review queue, submission limits or PDF-copy boundary | P2 | VERIFIED(source) | New bilingual guide and question pins; content test failed before the guide, then 21/21 knowledge and 11/11 corpus tests passed; live model and tenant flag unrun |

## Domain sweep

| Domain | Current pass | Evidence still needed |
| --- | --- | --- |
| Auth, tenant, RBAC, files | Dashboard branch fix and legacy filename guard verified in source; `10.159` backfill is committed | Target read-only file visibility and migration check; DB denial tests |
| Catalog, order, price, payment, stock, tax, shipping | Store-credit issue defect confirmed and patched; other flows retain prior ledger evidence | Disposable DB money/stock race and rollback; target schema |
| Web/Desktop/Mobile POS | Prior 2026-12-07 recheck read; current source also has sale request hash and Mobile return/void retry journal; Admin/staff count adapters now forward key | New DB denial cases, browser Admin count and installed-device restart |
| Restaurant, board game, Kiosk | Prior kiosk source/fixture ledger read | Selected hardware and assisted pilot acceptance |
| Customer channels and AI | Cross-SKU guide corrected; receipt-QR tax request guide added with bilingual content and retrieval tests | Live model/provider and customer response evaluation |
| Regulated, clinic, factory and Retail Local | No new code verification in this pass | Domain-specific DB/clinical/privacy/physical acceptance |
| Platform, realtime, cron and email | Status email best-effort path confirmed | Durable email design and DB recovery; live Redis/WS |
| Release and migrations | `10.163` added with schema-readiness coverage | Disposable apply/test, exact artifact and target deployment evidence |

## Verification log

| Check | Result | Scope |
| --- | --- | --- |
| `git status --short --branch` | Clean `develop` before branch; new branch created from fetched `origin/develop` | Source state only |
| `node scripts/run-contract-tests.mjs pure work-assistant-knowledge` | New test failed 19/20 on old copy, then passed 20/20 after fix | Deterministic guide data |
| `node scripts/run-contract-tests.mjs pure work-assistant-question-corpus` | 11/11 passed | Retrieval ranking |
| `node scripts/run-contract-tests.mjs pure schema-readiness` | 8/8 passed | SQL generation and migration/source coverage |
| `node scripts/run-contract-tests.mjs pure migration-order` | 3/3 passed | Migration identity/source structure |
| `cd apps/web && npm run typecheck` / `npm run typecheck:db-verification` | Both exit 0 | TypeScript only |
| `cd apps/web && npm run release:features:check` | Exit 0: 97 known, 2 without feature-level test links, baseline in progress | Registry linkage, not execution |
| First `cd apps/web && npm run gate` | Exit 0: release/regression/typecheck/pure/build; source was edited further during the run, so this is not the final-tree gate. Build reported webpack cache ENOSPC warnings. | Earlier working-tree snapshot only |
| `node scripts/run-contract-tests.mjs pure stock-integrity` | 43/43 passed after adapter-key assertion | REST/staff GraphQL boundary |
| `node scripts/run-contract-tests.mjs pure graphql-action-alias` / `mobile-graphql` | 3/3 and 34/34 passed | Named GraphQL/typed contract |
| `cd apps/mobile && npm run typecheck` | Exit 0 after GraphQL regeneration | Types only |
| `npm run schema:export` and `cd apps/mobile && npm run graphql:codegen` | Exit 0 after required store-credit input fields | Committed SDL and RN types regenerated |
| Second `cd apps/web && npm run gate` | Exit 0 after stock-count adapter changes, but before required store-credit key/confirmation and regenerated SDL | Earlier working-tree snapshot only |
| Final `cd apps/web && npm run gate` | Exit 0 after all source edits and GraphQL regeneration: 4,190 pure tests passed, 0 failed; production build completed | DB-free release gate only |
| Final Web and Mobile `npm run typecheck` | Both exit 0 after required store-credit input fields | Types only |
| Admin stock-count browser at desktop/mobile widths | Not run: no local server on port 3000, no disposable DB or authenticated test tenant | Browser UI remains unverified |
| Disposable DB availability | `pg_isready` 5432/5433/5547: no response; Docker daemon unavailable; no local dump found | Store-credit DB test not run |
| `node scripts/run-contract-tests.mjs pure loyalty-adjust-replay` | Exit 0, 1/1 on current branch | Staff retry source contract; DB behavior not exercised |
| `node scripts/run-contract-tests.mjs pure pos-sale-replay` | Exit 2: filter matches no file; no test claim | Use `pos-sale-request-replay` for the relevant suite |
| `node scripts/run-contract-tests.mjs pure pos-sale-request-replay` | Exit 0, 2/2 on current branch | Request hash paths and normalization; DB replay not exercised |
| `node scripts/run-contract-tests.mjs pure loyalty-adjust-journal` | Exit 0, 3/3 on current branch | Browser storage/retry helper contract; app restart not exercised |
| `node scripts/run-contract-tests.mjs pure web-document-security` | Exit 0, 6/6 on current branch | Web response policy source contract; packaged Desktop origin not exercised |
| `cd apps/mobile && npm test -- --runInBand SaleDetailScreen` | Exit 1: filter matches no file; no test claim | Full Jest suite below includes `SaleDetailReturns` and `pendingSaleAction` |
| `cd apps/mobile && npm test -- --runInBand --silent` | Exit 0, 68 suites and 535 tests passed | Jest/native source behavior; no physical device restart |
| `cd apps/desktop && npm test` | Exit 0, 189/189 passed | Electron unit/source tests; installed binary not launched |
| `node scripts/run-contract-tests.mjs pure work-assistant-knowledge` | New receipt-QR test failed 20/21 before guide; after guide exit 0, 21/21 | Bilingual contract and retrieval ranking |
| `node scripts/run-contract-tests.mjs pure work-assistant-question-corpus` | Exit 0, 11/11 after two receipt-QR question pins | Corpus ranking, not live-model output |
| `node scripts/run-contract-tests.mjs pure inbox-legacy-visibility` | Exit 0, 2/2 on current branch | Filename guard and idempotent backfill source; target rows unknown |
| Intermediate `npm run gate` | Stopped with exit 130 after source changed during its run; no pass claim | A fresh exact-tree run is required |
| Final `cd apps/web && npm run gate` after guide commit `f0d928892` | Exit 0: 4,201 pure assertions (4,191 pass, 10 skip, 0 fail); release registry, regression inventory, typecheck and production build passed | Current code and tests; no database, provider or browser execution. Next generated `next-env.d.ts` was restored after the build. |

## Order status email design still open

`notifyOrderStatusEmail()` is called after commit from orders, payments and shipping and catches
provider errors. A durable replacement must identify the **transition event**, not merely
`(order_id, status)`: a valid order can encounter repeated status labels in separate events. Queue
the recipient/template facts with that transition in the same tenant transaction, claim due rows
with `SKIP LOCKED`, and record send outcome plus a bounded retry/uncertain-send state. A worker
restart or provider timeout after acceptance can duplicate an email unless the provider supports
a stable idempotency identifier; where it does not, surface uncertain delivery for operator review.
Do not send the mail inside the business transaction or change a committed order because delivery
failed. The existing `bms_tax_request_emails` outbox is purpose-bound to tax-request copies, so
its table must not be reused for ordinary order status mail. This work spans all transition callers
and requires a disposable restored DB before rollout; the current branch has not implemented it.

## Next verification and repair queue

1. Restore a sanitized dump into a disposable local PostgreSQL instance. Apply `10.163` and run
   `node scripts/run-contract-tests.mjs db store-credit-db` and
   `node scripts/run-contract-tests.mjs db inventory-multilocation-db` against that instance only.
   Confirm retry conflicts, one audit/ledger pair, foreign-tenant customer denial, branch-revoked
   replay denial, and transaction rollback. A pure gate is not evidence for these behaviors.
2. Run the Admin stock-count page with an authenticated disposable tenant at desktop and mobile
   widths. Test an interrupted POST, exact retry, edited form after uncertain delivery, 4xx
   rejection, and branch permission change. Check the rendered page and console, not only `tsc`.
3. Add order-status mail outbox rows at each actual state transition, committed with the business
   write. Use a claimed worker with bounded attempts and explicit uncertain-send handling. Test
   crash before send, crash after provider acceptance, duplicate worker, and an order whose status
   label repeats in a later event.
4. Verify the already-committed `10.157` sale request hash, `10.158` loyalty adjustment identity,
   Mobile return/void retry journal, and Web document CSP on a disposable DB or installed client.
   Desktop shell and local runtime policy need a separate packaged-run review. Do not rebuild these
   features from the older ledger's residual list.
5. Read target schema, `10.159` application state and legacy Inbox file visibility through a read-only account, then run
   Kiosk, printer, provider, pharmacy and Retail Local acceptance on their designated fixtures and
   hardware. Keep each source/pilot/production claim separate in the release evidence.
