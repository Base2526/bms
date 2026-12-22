# Retail growth A–E implementation ledger — 2026-12-14

Branch: `codex/retail-growth-implementation-20261214`.
Scope: [feature plan](../business/retail-growth-feature-plan-th.md) and
[execution prompt](../business/retail-growth-implementation-prompt-th.md).
This ledger records source, test, and external evidence separately. No production deployment is implied.

## Baseline

- Existing user work at start: modified `CLAUDE.md`; untracked feature plan and implementation prompt.
  Preserve these files and integrate links without discarding their content.
- Existing Action Center: `actionCenter.ts`, `9.12`/`9.13`; it already has owner, due date,
  status, events, and audit. Gap: exact source identity and verified closure.
- Existing onboarding: progress and product import preview/partial commit. Gap: verified readiness
  and retry guidance.
- Existing retention: propose-only cases and holdout. Gap: consent, delivery evidence, campaign flow.
- After integration, AI history retains `10.164` and Action Center moves to `10.168`. See [upgrade handling](database.md).
- Four new migrations `10.165`–`10.168` were added. A synthetic disposable PostgreSQL 16
  instance on loopback port 55435 applied all four in order and reapplied them without error.
  `scripts/testing/retail-growth-migration-contract.sql` verified all ten forced-RLS tables,
  ten tenant policies, app-role insert/read and cross-tenant denial. The separate
  `retail-growth-constraints-contract.sql` checked event sequence grants, same-month campaign
  deduplication, active return-line uniqueness and cross-tenant token/order FK denial. This does **not** prove
  compatibility with a restored application schema or end-to-end money/stock flows.

## Work packages

| ID | Status | Source and test evidence | Outstanding |
| --- | --- | --- | --- |
| A | VERIFIED(source), VERIFIED(DB schema only), VERIFIED(browser fixture) | `10.168`, exact source service/GraphQL/dashboard, 6 dashboard and 3 source tests; synthetic migration/RLS proof; dashboard and follow-up browser smokes pass in full gate | Restored DB race/API and pilot |
| B | VERIFIED(source), VERIFIED(browser fixture) | Readiness service/GraphQL/setup card and import retry helper/UI; focused readiness 1/1, import retry 3/3, workbook 12/12; getting-started browser smoke passes in full gate | Real DB/POS shift pilot |
| C | VERIFIED(source), VERIFIED(DB schema only), VERIFIED(browser fixture) | `10.166`, private token/request/evidence, public page, staff review/reconcile; focused 3/3 and synthetic migration/RLS proof; public submit retry and admin review passed at desktop/mobile widths | Restored DB concurrency/POS/OMS |
| D | VERIFIED(source), VERIFIED(DB schema only), VERIFIED(browser fixture) | `10.165`, branch/supplier preview and purchase-service confirm; typecheck, narrow confirmation contract, synthetic migration/RLS proof; stale-preview and successful PO browser fixture passed in Thai/English at desktop/mobile widths | Restored DB stale/race/rollback |
| E | VERIFIED(source), VERIFIED(DB schema only), VERIFIED(browser fixture) | `10.167`, consent, reviewed LINE campaign, opt-out, per-recipient and staff-confirmed batch; send flag false; focused 6/6 and synthetic migration/RLS proof; admin browser flow passed 4/4 language/width combinations | Provider contract and delivery receipt, restored DB send race/rollback |
| Cross-cutting | VERIFIED(source), VERIFIED(browser fixture), BLOCKED(full DB fixture) | schema export, typecheck, production build; sixth full gate exit 0: 4,237 pure contracts passed (6 skipped), browser 85/85 passed; Mobile typecheck/Jest 535/535 and Desktop 189/189 pass; regression inventory 858 files passed; synthetic migration/RLS/constraint proof passed | Restored full DB fixture and integrated money/stock reconciliation; provider/hardware/pilot evidence |

## Defects and retests

| Finding | Fix | Narrow retest | Broad retest |
| --- | --- | --- | --- |
| PO confirm read inventory intelligence in a separate transaction | Added `getInventoryIntelligenceInTx` so stale recheck shares the serializable PO transaction | Typecheck passed; DB behavior still pending | Sixth Web gate passed |
| Full gate: 11 pure-contract failures in admin i18n/navigation/guide/realtime classification/public-route registry and old resolver mocks | Added localized copy, closable alerts, menu icons/guide/manual coverage, explicit public-route and realtime reasons, updated test stubs for new resolver dependencies | All nine affected narrow suites passed on 2026-12-14 | Sixth Web gate passed |
| Second full gate: new assistant guides had no pinned natural question | Added two coverage questions with expected guide ranking | Question corpus 11/11 passed | Sixth Web gate passed |
| Third full gate: public return/opt-out browser smoke omitted from catalog | Cataloged the fixture | Targeted public browser smoke passed | Sixth Web gate passed |
| Admin browser fixture used a nonexistent review-note placeholder | Used the exact localized placeholder and confirmation label | Admin browser flow passed at 1280/390 px in Thai and English | Sixth Web gate passed |
| Fourth full gate: dashboard Action Center fixture omitted newly queried source fields; Apollo reported missing fields and browser smoke failed (84/85) | Supplied nullable source fields in the fake action rows | Targeted dashboard browser smoke passed 1/1 | Sixth Web gate passed, browser 85/85 |
| Fifth full gate: public opt-out fixture clicked before hydration and observed no status (84/85) | Wait for a status and retry the click at most three times, preserving the same token and assertion | Direct public fixture passed at 1280/390 px; cataloged targeted smoke passed 1/1 | Sixth Web gate passed, browser 85/85 |

## DB suite limitation

`npm run test:db` was attempted against the dedicated disposable PostgreSQL on loopback port 55435.
It could not provide a valid full-suite result because this database contains only the synthetic
bootstrap for migrations `10.165`–`10.168`, not a restored BMS schema. Legacy suites failed with
missing table/column errors (`42P01`/`42703`); the run was stopped after this fixture mismatch was
clear. The passing migration/RLS/constraint SQL fixtures above are the available DB evidence.
The A–E money/stock/API integration run remains blocked on a sanitized, complete disposable BMS
database fixture; no production or customer database was used.
The named disposable PostgreSQL container was stopped and removed after collecting the SQL evidence.

## Verification commands and limits

| Command or fixture | Observed result | Limit |
| --- | --- | --- |
| `cd apps/web && npm run gate` (sixth run) | Exit 0; pure 4,237 passed, 6 skipped, 0 failed; production build/typecheck passed with 170 generated pages; browser 85/85 passed | DB path not included in gate |
| `cd apps/web && npm run regression:inventory` | 858 cataloged files passed | Inventory coverage only |
| `cd apps/mobile && npm run typecheck && npm test -- --runInBand` | Typecheck passed; 68 suites, 535 tests passed | No physical device |
| `cd apps/desktop && npm test` | 189 tests passed | No installed client or printer |
| Disposable PostgreSQL 16, `10.165`–`10.168` applied then reapplied; three `scripts/testing/retail-growth-*.sql` fixtures | Applied and reapplied; ten forced-RLS tables, ten policies, app grants/isolation and uniqueness/FK checks passed | Synthetic bootstrap, not restored full schema |
| `cd apps/web && npm run test:db` against the same disposable instance | Attempted, then stopped after legacy suites reported missing schema (`42P01`/`42703`) | No valid full-suite result without sanitized restored fixture |
| `git diff --check` | Passed (line-ending notices for committed generated schema files) | Does not run code |

## External evidence

| Dependency | Status | Owner and needed evidence |
| --- | --- | --- |
| Complete disposable BMS database | BLOCKED(external) | Environment owner: sanitized restored schema/fixture with no customer data; run full DB suite and A–E money/stock integration there |
| Pilot tenant and policy | BLOCKED(external) | Shop operator: named shop/branch, return/consent policy and acceptance |
| Channel provider | BLOCKED(external) | Integration owner: contract/credentials and verified send/delivery behavior |
| Hardware | BLOCKED(external) | Pilot operator: selected POS device/printer and installed-client checks |
| Target deployment | BLOCKED(external) | Release owner: approved migration/flag rollout and target schema evidence |

## Independent recheck — 2026-12-14

This section is a new RECHECK → FIX → RETEST pass. It does not inherit the earlier
`VERIFIED` labels as proof. Git was checked first on the same branch: the A–E work
remains uncommitted; the pre-existing `CLAUDE.md` and business plan/prompt were
preserved. No secret, customer, production or staging file/database was touched.

| Package | UI → adapter → service → SQL/audit → test evidence checked | Acceptance still without proof |
| --- | --- | --- |
| A | Dashboard/Action Center links, `bmsDashboard` permission gates, `actionCenter`/`actionSourceItems`, `10.168`, 4 focused source tests. Exact payment/order identity, conflict on still-open/missing source, tenant transaction and action/audit writes are present. All source-backed terminal transitions now verify the source. | Branch-scoped staff are denied the whole-shop action view, so the plan's branch-filtered operator queue is not delivered. Concurrent refresh/source-change and rollback need a full fixture. Direct payment/order authorization and pilot comparison need integration evidence. |
| B | Getting-started UI, `bmsGoLiveReadiness`, readiness service, import UI/helper, existing product service; focused readiness 2/2 and retry 4/4. Missing DB connection now yields `UNKNOWN`; malformed partial-import outcomes cannot silently skip rows. | Actual import quota/barcode/draft/POS open-close sequence and real bill pilot remain unverified as one flow. The readiness check is a read model, not evidence of a completed sale. |
| C | Public/staff pages, public rate-limited REST, private evidence route, `bmsOrders`, return-request service, `10.166`; focused 4/4. Token lookup enforces purpose/expiry/revocation; submit is request-only; review does not invoke money/stock writes; reconciliation requires a later POS return or OMS `RETURNED`. | Staff identity verification is asserted with `customerVerified` and audit metadata, with no independent verification record. Full DB concurrency, tax/lot/serial failure, money/stock/refund consistency and pilot return remain unverified. |
| D | Purchase modal, `bmsPurchase` RBAC, suggestion preview/confirm service, existing PO owner, `10.165`; focused confirmation checks in purchase/retention suite. Confirm re-reads evidence/mapping under serializable tenant transaction and audits with the PO. | Full DB proof for stock/reserved/incoming/cost drift, PO rollback and branch denial; real supplier/unit conversion beyond the deliberately restricted `pack_qty=1` pilot; PO comparison at pilot. |
| E | Campaign UI, GraphQL RBAC/human confirmations, public opt-out REST, consent/campaign service, `10.167`; focused 8/8. Disabled flag blocks transport; opt-out between claim and provider call suppresses; timeout stays `UNCERTAIN` with no automatic resend; provider acceptance is not labelled delivered. | Inbound evidence existence plus staff assertion does not independently prove that the message contains explicit marketing consent. Provider outbound contract/delivery receipt and real send are blocked; net cohort revenue after non-POS refunds and causal effect are not verified. |

### New defects and regression evidence

| Defect | Red proof | Fix | Retest |
| --- | --- | --- | --- |
| B readiness threw when acquiring a DB connection failed instead of reporting `UNKNOWN` | `node ../../scripts/run-contract-tests.mjs pure go-live-readiness`: 1 pass, 1 fail (`database unavailable`) | Acquire the client inside each check's catch boundary; release only an acquired client | Same command: 2/2 pass |
| B corrected-file retry accepted an incomplete/duplicate commit-result list and could skip a failed row | `node ../../scripts/run-contract-tests.mjs pure product-import-retry`: 3 pass, 1 fail (`null` instead of `ROWS_CHANGED`) | Require one unique, valid outcome per original physical row before selecting failed rows | Same command: 4/4 pass |
| A `DISMISSED`/`EXPIRED` could close a source-backed action while the payment/order was still open | `node ../../scripts/run-contract-tests.mjs pure action-source-items`: 3 pass, 1 fail (missing expected `SOURCE_STILL_OPEN` rejection) | Verify the locked source for every terminal transition in the action transaction, not only `COMPLETED` | Same command: 4/4 pass; `dashboard-actions` 6/6; `dashboard-branch-scope` 6/6 |
| Web browser gate: Android Kiosk manual English fixture returned a Thai admin session despite setting the `en` cookie | Gate browser phase failed at `android-kiosk-manual-browser-smoke.mjs` English/1440; English text absent, diagnostic showed Thai manual | Make the mocked `/api/auth/me` language match the language under test; keep the English text and visibility assertions | `node scripts/run-browser-smokes.mjs --name android-kiosk-manual-browser-smoke --skip-build`: 1/1 pass; final full gate 85/85 browser pass |
| Web browser gate: account language submenu occasionally did not open after a hover during the long route flow | A later gate browser phase failed at `admin-language-browser-smoke.mjs` while waiting for `[data-admin-language="th"]`; the same isolated flow passed on retry, identifying a timing-dependent menu opening | Retry opening the submenu up to three times, and still require the exact target and resulting document language | `node scripts/run-browser-smokes.mjs --name admin-language-browser-smoke --skip-build`: 1/1 pass after fix; final full gate 85/85 browser pass |
| Web browser gate: destination branch option was re-rendered while the stock-transfer fixture clicked it | A later gate browser phase failed at `stock-transfers-browser-smoke.mjs`: option initially resolved, became unstable/invisible, then timed out | Reopen the select after a transient click failure, at most three attempts; keep the selected-branch and transfer-flow assertions | `node scripts/run-browser-smokes.mjs --name stock-transfers-browser-smoke --skip-build`: 1/1 pass after fix; final full gate 85/85 browser pass |

Additional focused fault checks: `action-source-items` 4/4; `customer-return-requests`
4/4 (including rejected expired/revoked lookup, over-request and replay);
`retail-growth-purchase-retention` 8/8 (including opt-out after claim and
provider timeout without resend). These tests use mocks and do not establish
full-database concurrency or actual provider behavior.

### Recheck commands and evidence boundary

| Command | Observed result in this pass | Boundary |
| --- | --- | --- |
| Numeric migration filename scan | `10.165`–`10.168` follow AI history `10.164` after integration | Local tree only |
| PostgreSQL 16 disposable synthetic bootstrap, apply `10.165`–`10.168` twice, run `retail-growth-migration-contract.sql` and `retail-growth-constraints-contract.sql` | Exit 0, rerun/RLS/grants/isolation/FK/unique fixture checks passed; container removed | Synthetic prerequisite tables; **not** full BMS schema |
| `cd apps/mobile; npm run typecheck; npm test -- --runInBand` | Typecheck pass; 68 suites and 535 tests pass | No device or POS/shift integration |
| `cd apps/desktop; npm test` | 189/189 pass | No installed client, printer or hardware |
| `git diff --check` | Exit 0; only existing LF/CRLF warnings for schema/readiness artifacts | Whitespace check only |
| `cd apps/web; npm run gate` | Exit 0; regression inventory 858 files; typecheck passed; pure contracts 4,243 passed, 6 skipped, 0 failed; production build generated 170 pages; browser smokes 85/85 passed, including A–E admin/public fixture flows at desktop/mobile widths | DB, real provider and hardware paths are outside this gate |
| `cd apps/web; npm run test:db` plus one-shop A–E integration | **BLOCKED(full DB fixture)** — no sanitized, complete disposable BMS fixture is present; no synthetic result is substituted | Do not run against production/staging/customer dump |

Three in-progress gate runs were stopped after the test/source set changed, before
they could serve as final evidence. Three subsequent gates passed pure contracts and
production build, then found the browser fixture/timing defects above and were stopped
after failure; none was a full pass. The fourth subsequent full gate passed after all
recheck edits (exit 0, 4,243 pure pass, 6 skip, 85/85 browser pass). External LINE/email
send, flags, deployment, migrations on real DB, merge and hardware validation were not
performed.

## Completion pass after independent recheck — 2026-12-14

This pass follows `docs/business/retail-growth-completion-prompt-th.md`. Git status was
checked before editing; the pre-existing A–E work and `CLAUDE.md` remain untouched outside
the listed changes. No real customer message, real database migration, flag rollout or merge
was authorized or performed.

| Package | Source change and direct evidence | Remaining evidence boundary |
| --- | --- | --- |
| A | New source-only work queue has server-side status/owner/branch/due filters, a pending count and pagination. Aggregate Action Center remains hidden for branch-scoped staff. Source read binds persisted branch and source-type permissions; transition rechecks branch access after locking the action. `action-source-work-queue` 5/5 and dashboard browser 1440/390 plus restricted 390 px pass. | Full DB concurrency/rollback and a real-shift comparison still require a complete disposable BMS fixture and pilot. |
| B | Prior readiness and import retry fixes remain. No new B source change in this pass. | One-shop import → POS sale → shift close and payment/stock reconciliation need the full fixture and pilot. |
| C | Removed `customerVerified` checkbox authority. A return link now requires a recent exact request from the order customer's linked LINE identity; audit stores the conversation/message references. GraphQL now carries the `BIGSERIAL` message ID as a validated string. `customer-return-requests` 7/7 and the order dialog browser guard pass. | No complete disposable DB proof of the token/return/refund/lot/tax chain; no real pilot return. Only the verified LINE route is enabled for issuance. |
| D | Confirm rechecks current branch grant and active branch inside its serializable transaction. UI states that the pilot supports one-to-one supplier packs only. `retail-growth-purchase-retention` branch regression passes. | Pack conversion above one remains deliberately unsupported; full DB stock/reserved/incoming/cost drift, PO rollback and pilot comparison remain open. |
| E | `marketing-v2` demands exact staff prompt, provider-accepted outbound state, and exact customer reply from the linked LINE identity. Old staff-asserted versions are ineligible. GraphQL carries the evidence `BIGSERIAL` ID as a validated string. Cohort outcome now reads completed POS and refunded-payment amounts from `reportRefunds` and exposes the known net after both. Focused consent/timeout/legacy/refund tests pass. | Provider contract/delivery receipt/real sending and external refund coverage remain unverified; no causal lift claim. |

The proposed `marketing-v2` Thai invitation is `ร้านนี้ขออนุญาตส่งข้อความการตลาดผ่าน LINE คุณยกเลิกได้ทุกเมื่อด้วยลิงก์ในข้อความ โปรดตอบ "ยินยอมรับข้อความการตลาดจากร้านนี้" หากยินยอม`; the accepted customer reply is exactly `ยินยอมรับข้อความการตลาดจากร้านนี้`. The English invitation and exact reply are defined beside it in `retentionConsentPolicy.ts`. The shop operator has not approved this pilot copy, so real sending remains blocked.

### Completion-pass defects, fixes and retests

| Defect | Red evidence | Fix and narrow retest |
| --- | --- | --- |
| E arbitrary inbound message could grant marketing consent | `retail-growth-purchase-retention`: 8 pass, 1 fail (`GRANTED` instead of `EVIDENCE_NOT_FOUND`) | Exact reviewed prompt and reply, verified LINE identity/senders, accepted outbound state and version `marketing-v2`; focused suite later 13/13. Older `marketing-v1` grants cannot authorize transport. |
| C staff checkbox alone issued a private return link | `customer-return-requests`: 4 pass, 1 fail (missing expected rejection) | Require linked LINE inbound exact request and message reference; focused suite 7/7. |
| A restricted user still saw an empty aggregate Action Center card | New restricted-width browser case failed (`tasks.count()` was 1) | Hide the card when disabled; targeted dashboard browser smoke passed 1/1 including restricted 390 px. |
| E cohort omitted completed non-POS payment refunds | `retail-growth-purchase-retention`: 10 pass, 1 fail (`knownCompletedRefunds` missing) | Exact-order completed refund read in `reportRefunds`, applied inside cohort transaction; 13/13 focused, dashboard refund 6/6 and report center 15/15. |
| D confirm did not verify an active branch inside its transaction | `retail-growth-purchase-retention` branch case failed: no `bms_locations ... active ... FOR SHARE` read | Recheck active branch and current user branch grant in confirm transaction; focused suite 13/13. |
| C/E evidence message IDs used GraphQL `Int` against `bms_messages.id BIGSERIAL` | Schema comparison showed IDs above 2,147,483,647 could not reach the service; the order UI also converted them through JavaScript `Number` | Use GraphQL `ID` and a canonical positive signed-64-bit string validator; focused return 7/7 and retention 13/13, including ID 4,294,967,297 and overflow rejection. |
| Full Web gate detected one nonclosable alert and four dashboard test harness syntax failures | First gate reported `every Admin alert can be dismissed` and four `Unexpected token 'export'` failures after the new queue function fell inside the older harness slice | Make the alert closable and stop the harness slice at the new function while retaining all assertions; affected contracts 32/32 passed. The first gate was stopped because it could not be final evidence. |

### Completion-pass verification status

| Check | Result |
| --- | --- |
| GraphQL `schema:export`; Web typecheck | Passed after the `BIGSERIAL` evidence-ID change; final gate TypeScript and build also passed |
| `action-source-work-queue`, `customer-return-requests`, `retail-growth-purchase-retention` | 5/5, 7/7, 13/13 pass with mocked DB; these are not full DB integration |
| `dashboard-refund-reconciliation`, `report-center-contract` | 6/6 and 15/15 pass |
| Targeted `dashboard-actions-browser-smoke` | 1/1 pass after aggregate-card fix; desktop/mobile and restricted 390 px fixture |
| `retail-growth-admin-browser-smoke`, `retail-growth-public-browser-smoke` | Both passed again inside the final gate from the current build; admin fixture covers Thai/English at 1280/390 px, public fixture covers desktop/mobile widths |
| Web `cd apps/web; npm run gate` | Exit 0; release feature check passed; regression inventory 859 files; typecheck and production build passed with 170 generated pages; pure contracts 4,256 passed, 6 skipped, 0 failed; browser smokes 85/85 passed, including the A–E fixture flows. Log: `apps/web/.test-output/retail-growth-completion-gate-final.log` |
| Mobile `npm run typecheck; npm test -- --runInBand` | Typecheck passed; 68 suites and 535 tests passed earlier in this completion pass; no device proof |
| Desktop `npm test` | 189/189 passed earlier in this completion pass; no printer or installed-client proof |
| `npm run test:db` and one-shop A–E integration | **BLOCKED(full DB fixture)**: no complete sanitized disposable BMS schema found; the only previous local proof was the synthetic migration bootstrap. |
| Provider, hardware, pilot, target rollout | **BLOCKED(external evidence)**; no real send, flag change, device validation or deployment |

## Post-merge recheck — 2026-12-15

The clean `develop` checkout already contains the merged A–E work and the resolved
`10.164` collision (`10.165`–`10.168`). This review runs on
`codex/retail-growth-recheck-20261215`; it does not reuse the pre-merge gate as proof.

| Defect | Red evidence | Fix and retest |
| --- | --- | --- |
| C return-line IDs lost precision | `bms_order_items.id` is `BIGSERIAL`, but the public form used `Number(id)` and the service accepted only a JavaScript number. A retry with ID `9007199254740993` failed `INVALID_INPUT` (6/7 focused). | Keep the line ID as a string through the form, REST and SQL; validate the positive signed-64-bit range with the shared parser. Preserve legacy numeric payload hashes for exact retries. Focused 7/7; public browser fixture with the large ID passed 1/1 at desktop/mobile widths. |
| E late provider response could contradict the durable send state | A watchdog changing `SENDING` to `UNCERTAIN` during provider I/O caused finalize's conditional update to affect zero rows, yet it still wrote a normal outcome event and returned `SENT_TO_PROVIDER` (13/14 focused). | Check the update count. When the persisted status is `UNCERTAIN`, keep it and append a distinct `LATE_PROVIDER_OUTCOME` event plus audit in the same transaction; never resend. Focused 14/14. |

Web typecheck passed. The final `cd apps/web; npm run gate` exited 0: regression
inventory 867 files, pure contracts 4,276 passed/6 skipped/0 failed, production
build and TypeScript passed with 172 generated pages, and browser smokes 85/85
passed including retail growth admin/public. The run log is
`apps/web/.test-output/retail-growth-post-merge-recheck-gate.log`.
No complete sanitized BMS
database fixture was found in the repository, and the local Docker daemon was unavailable;
`npm run test:db` and an integrated A–E money/stock/refund flow remain
**BLOCKED(full DB fixture)**. The existing POS return API and GraphQL still use
`Int`/JavaScript `Number` for `orderItemId`, so processing a POS return with an ID above
their safe range remains a separate system-wide compatibility gap. No real provider,
hardware, pilot, migration deployment or customer message was used in this recheck.

## POS return ID completion — 2026-12-15

The `codex/retail-growth-recheck-20261215` branch was clean before this pass. This
pass closes the POS compatibility gap recorded above. No migration was changed or added.
The public C request remains review-only; the actual return still goes through the
existing POS transaction with device/PIN/permission, branch, stock, refund and audit
checks. GraphQL and REST continue to share that service.

| Defect | Red evidence | Root-cause fix | Retest |
| --- | --- | --- | --- |
| POS `bms_order_items.id`/open-item IDs are signed `BIGSERIAL`, but receipt, GraphQL input/output, Web/Mobile return drafts, replay, pricing and credit-note VAT allocation used `Int`/`Number` | `node ../../scripts/run-contract-tests.mjs pure pos-contract` failed the new exact-string assertion (97/98). A string `9007199254740993` was previously rejected by the route parser. | Canonical decimal string IDs through receipt, `BmsPosReturnLineInput`/restaurant cancellation/result SDL, REST parser, locked service lookup, return rows, replay, pricing and credit note. Reject unsafe numeric input; keep safe numeric legacy input. Update committed `schema.graphql` and Mobile codegen; Mobile persisted uncertain-action journals normalize legacy safe numeric IDs. | `pos-contract` 98/98, `pos-exchange-contract` 6/6, `return-financial-snapshot-contract` 38/38, including commit/replay/conflict at `9007199254740993`. Mobile typecheck and 68 suites / 537 tests passed. |
| Web POS dropped `payments[].id` while mapping both latest and recent receipts, leaving split-payment refund choices empty | Extended `pos-language-browser-smoke` with two original payment IDs: browser timed out waiting for the refund-method select before the fix. | Preserve the server payment ID in both receipt mappers; `getRefundPaymentOptions` can now subtract prior allocations and show available methods. | Same browser fixture passed 1/1 at 390 px: selected CASH, sent the exact large line ID, received a simulated `ITEM_NOT_FOUND`, retried the same key/body, and displayed the return receipt. It also renders the return screen at 1440 px. Fixture calls are intercepted and prove UI transport, not a database refund. |
| POS stock-rejection browser fixture expected numeric `orderItemId: 1` after the API contract changed to a canonical string | The second full gate reached browser smokes and failed only that stale payload assertion. | Update the fixture to expect `orderItemId: "1"`; keep the rejection and retry behavior under test. | Targeted `pos-stock-rejection-browser-smoke` passed 1/1, then passed again in the complete 85/85 browser suite. |

`npm run schema:export`, Mobile `npm run graphql:codegen`, Web typecheck and
production build (172 routes) passed. Mobile `npm run typecheck` and
`npm test -- --runInBand` passed (68 suites, 537 tests); Desktop `npm test`
passed (190 tests). The first full Web gate was stopped during browser execution
after discovering the split-payment mapper defect. The second found the stale
POS stock-rejection browser assertion above. After both fixes, the Web
`npm run gate` exited 0: release-feature check and regression inventory (867
files) passed, typecheck passed, pure contracts 4,277 passed / 6 skipped / 0
failed, production build generated 172 routes, and browser smokes passed 85/85,
including retail-growth admin/public and both POS return fixtures at desktop and
mobile widths. These are fixture browser flows, not full-DB or provider proof.

| Package | Acceptance evidence on this pass | Remaining boundary |
| --- | --- | --- |
| A | Previous branch-scoped queue/source-transition source contracts remain in the full pure suite; no A code changed here. | Concurrent source refresh, migration/RLS and pilot comparison need the full disposable DB and authorized pilot. |
| B | Previous readiness `UNKNOWN`/import retry source contracts remain in the full pure suite; no B code changed here. | Actual import → POS sale → shift close and quota/rollback checks need the full disposable DB. |
| C | Public request large-ID path from the prior recheck plus the POS ID/service/replay/browser evidence above. Review still writes no money or stock. | One-shop request → actual POS/OMS return, lot/serial/tax rollback and report totals need the full disposable DB and pilot. |
| D | Previous preview/confirm branch, stale evidence and PO source contracts remain in the full pure suite; no D code changed here. | Full-schema supplier/unit/cost/stock concurrency and PO reconciliation need the full disposable DB. |
| E | Previous consent, holdout, opt-out, uncertainty and refund source contracts remain in the full pure suite; no E code changed here. | Provider receipt, real delivery state, cohort reconciliation on the full DB and pilot remain unproved. |

**BLOCKED(full DB fixture):** repository search found only domain-specific SQL
fixtures (`clinic-pilot-fixture-base.sql`, `checkout-browser-fixture.sql`,
`operation-checklists-fixture.sql`), not a complete sanitized BMS fixture.
`docker info` could not connect to the local Docker Desktop Linux engine. No
unverified local connection, production/staging DB or customer dump was used;
`npm run test:db` and a one-shop A–E integration flow were not run. Provider,
hardware and pilot evidence are separately **BLOCKED(external evidence)**.
No LINE/email/SMS was sent and no flag, deployment, live migration or merge was made.
