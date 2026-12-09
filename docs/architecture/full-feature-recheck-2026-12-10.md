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
| D | Order status email | `orders.ts`/`payments.ts` call `void notifyOrderStatusEmail` after commit; `orderNotify.ts` catches failure | P1 | CONFIRMED | Durable outbox, worker and duplicate-send DB proof |
| E | Dashboard branch scope | `bmsDashboard.ts` and staff tool now pass allowed branch IDs to `getDashboard` | P1 historical | VERIFIED(source) | Previous ledger residual is fixed on current `develop`; target/DB proof remains separate |
| F | POS replay/mobile retry/offline | Residual list in `pos-backend-recheck-2026-12-07.md`: sale replay binds key without request body, Mobile return/void keys vanish on app kill, loyalty manual adjust has no retry key | P1/P2 | TODO | Reconfirm each on current HEAD; request identity migration, disposable DB and native tests |
| G | Legacy Inbox files | Target-row visibility unknown; generic file route uses stored visibility | P1 conditional | BLOCKED(target read) | Read-only target diagnostic before any data repair |
| H | Release evidence and pilots | Feature registry baseline, Kiosk/hardware/provider/target gates | P2 | TODO | Exact commit tests and external sign-off; never infer production readiness |

## Domain sweep

| Domain | Current pass | Evidence still needed |
| --- | --- | --- |
| Auth, tenant, RBAC, files | Dashboard branch fix verified in source; legacy Inbox rows remain unknown | Target read-only file visibility check; DB denial tests |
| Catalog, order, price, payment, stock, tax, shipping | Store-credit issue defect confirmed and patched; other flows retain prior ledger evidence | Disposable DB money/stock race and rollback; target schema |
| Web/Desktop/Mobile POS | Prior 2026-12-07 recheck read; Admin/staff count adapters now forward key | New DB denial cases, browser Admin count and installed devices |
| Restaurant, board game, Kiosk | Prior kiosk source/fixture ledger read | Selected hardware and assisted pilot acceptance |
| Customer channels and AI | Cross-SKU guide corrected with bilingual content test | Live model/provider and customer response evaluation |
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
4. Recheck the `2026-12-07` POS residuals on current source: sale replay request hash, loyalty
   manual adjustment identity, Mobile return/void retry journal, and Desktop CSP. Confirm with DB,
   app restart and packaged Desktop runs before changing deployment status.
5. Read target schema and legacy Inbox file visibility through a read-only account, then run
   Kiosk, printer, provider, pharmacy and Retail Local acceptance on their designated fixtures and
   hardware. Keep each source/pilot/production claim separate in the release evidence.
