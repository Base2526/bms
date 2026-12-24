# Full-system recheck — 2026-12-23

Ledger for [the recheck prompt](../business/full-system-recheck-prompt-2026-12-23-th.md), covering
`10.157`–`10.178`, on branch `claude/full-recheck-fixes-20261223` (starts from `9326981f7`; adds `10.180`).
This is source and throwaway-database evidence. It says nothing about production, a provider,
a printer, a signed installer or a physical device.

Statuses: `TODO`, `IN-PROGRESS`, `FIXED` (changed, final suite pending), `VERIFIED` (a test that
failed before now passes), `NOT-A-BUG`, `BLOCKED(reason)`.

## Baseline before any change

| Check | Result |
| --- | --- |
| Typecheck (`apps/web`) | passed |
| DB contracts (`test:db:suite`) | 148 files, 1,364 passed, 0 failed, 3 skipped; `freemium-restored` left out by design |
| Pure contracts | see the final section |

## Items

"Reported" means a read-only review traced it in source; it is not a confirmed defect until a test
fails on it.

| รหัส | อาการ | ไฟล์:บรรทัด | ความรุนแรง | สิ่งที่แก้ | test ที่พิสูจน์ | สถานะ |
| --- | --- | --- | --- | --- | --- | --- |
| L1 | Buffet head products can be sold as ordinary dishes outside the Web grid | `lib/bms/restaurantPos.ts` `listRestaurantMenu`, `resolveRestaurantCheckItemRequest` | P1 | heads hidden from the plain menu and refused on every order path except the buffet button (`2a4fc408a`) | `buffet-costing-db-contract` (red before; both guards mutated) | VERIFIED |
| L2 | `10.165`, `10.166`, `10.168`, `10.169` had no real-database test | `scripts/` | P1 | two new DB contract files | `retail-growth-db-contract`, `ui-journey-reviews-db-contract` | VERIFIED |
| L3 | Registry and capability catalog miss five shipped features | `scripts/release-feature-registry.json` | P2 | five entries added (111 features) | `release:features:check` | VERIFIED |
| L4 | Mobile has no buffet button | `apps/mobile` | P2 | by design: Mobile shows and settles buffet bills and the server refuses adding heads; guide says so. A button is listed as a possible addition | `buffet-costing-db-contract` | NOT-A-BUG |
| L5 | Readers that treat "no selling price" as 0 baht | see F16-1, F16-2 | P2 | see F16-1, F16-2; the refusal now reads as text, not a code | `stock-first-db-contract` | VERIFIED |
| L6 | Four documents not linked from the index | `docs/` | P3 | linked from the documentation map, marked as background | links checked by eye | VERIFIED |
| F7-1 | A second confirm of the same purchase suggestion answers "stale" although the PO exists | `lib/bms/purchaseSuggestions.ts` | P2 | a lost race re-reads the preview and returns the order it created | `retail-growth-db-contract` (failed first) | VERIFIED |
| F7-2 | A PO made from a suggestion is not counted as incoming, so it is suggested again | `lib/bms/inventoryIntelligence.ts` | P1 | open quantity of a confirmed suggestion counts as incoming to its branch and leaves the unallocated list | `retail-growth-db-contract`, `inventory-intelligence-sql-db-contract` | VERIFIED |
| F7-3 | Raw codes reach the user in the suggestion dialog | `admin/purchase/PoSuggestionModal.tsx` | P2 | Thai/English explanation per refusal | `retail-growth-admin` browser smoke | VERIFIED |
| F8-1 | Return page still offers quantity while a request is open | `lib/bms/customerReturnRequests.ts` | P2 | quantity is 0 while a request is open; a second one answers `ALREADY_REQUESTED` | `retail-growth-db-contract` (failed first) | VERIFIED |
| F8-2 | Return page shows raw status codes to customers | `(main)/returns/[token]/page.tsx` | P2 | each refusal explained; a busy server no longer says the link is dead | `retail-growth-public` browser smoke | VERIFIED |
| F1-1 | POS return retry refused after the shift changes; Mobile can then refund twice | `lib/bms/pos.ts` return digest | P0 | the retry looks up the saved return before it needs an open shift; the request digest accepts the shift it was saved under | `pos-return-retry-db-contract` (failed first) | VERIFIED |
| F1-2 | Mobile drops the return journal on a refused retry | `apps/mobile` `SaleDetailScreen.tsx` | P0 | a refused retry keeps the return key and its body until the result is known | `SaleDetailReturns.test.tsx` (3 failed first) | VERIFIED |
| F1-3 | Web deposit retry rebuilds the body; a conflict clears the key | `(pos)/pos/page.tsx` | P0 | looks up the key first, then resends the original body; a refusal frees the key only when no money can be held | `pos-pending-attempt-contract`, `pos-pending-attempt-browser-smoke` (10 of 10) | VERIFIED |
| F1-4 | Web sale retry rebuilds the body; the register stays stuck on a sold bill | `(pos)/pos/page.tsx` | P1 | new `/api/pos/sale/recover` tells the register what its key became, after a shift change too | `pos-sale-attempt-lookup-db-contract`, browser smoke | VERIFIED |
| F1-5 | A wrong PIN on a Web retry clears the pending sale key (older than this range) | `(pos)/pos/page.tsx` | P0 | a wrong PIN keeps the key | `pos-pending-attempt-contract`, browser smoke | VERIFIED |
| F12-1 | A redeemed pairing token is dropped when the follow-up check times out | `apps/desktop`, `apps/mobile` | P2 | a token just issued for a one-time code is kept when the follow-up check gets no answer; a 401 still refuses it, and a pasted token still has to verify | `window-lifecycle.test.mjs`, `DeviceContext.test.tsx`; not run on a real device | VERIFIED |
| F9-1 | Opt-out link sent before a customer merge does not stop messages | `lib/bms/retentionCampaigns.ts` | P1 | the token follows the merge history to the kept customer | `retention-campaign-fairness-db-contract` (failed first) | VERIFIED |
| F9-2 | Consent from one LINE account authorises another after a merge | `lib/bms/retentionCampaigns.ts` | P1 | only the LINE account of the consenting chat is used | `retention-campaign-fairness-db-contract` (failed first) | VERIFIED |
| F9-3 | Customers without consent use up the month's audience | `lib/bms/retentionCampaigns.ts` | P2 | the limit counts only people who can be contacted | `retention-campaign-fairness-db-contract` (failed first) | VERIFIED |
| F9-4 | Attribution counts one order for two campaigns; holdout ignores the filter | `lib/bms/retentionCampaigns.ts` | P2 | last campaign wins; the control group is recorded at draft | `retention-campaign-fairness-db-contract` | VERIFIED |
| F9-5 | Coupon issuing by campaign does not need `coupon.manage` | `graphql/bmsRetentionCampaigns.ts` | P2 | drafts that issue a coupon ask for `coupon.manage` | `retention-campaign-coupon-permission` | VERIFIED |
| F5-1 | Financial guard replaces valid how-to answers | `lib/bms/tools/runtime.ts` | P2 | how-to answers, pending proposals and refund, tax or debt lookups keep their own text when every figure in it came from the tool or the question | `sales-insights-contract` (failed first) | VERIFIED |
| F5-2 | "May I have … November 2026" exports May | `lib/bms/staffTaxReportRequest.ts` | P1 | every month and year in the text is collected without e-mail addresses; anything other than one month asks back | `staff-tax-report-request-contract` (failed first) | VERIFIED |
| F5-3 | A missing AI-history row blocks the report e-mail | `lib/bms/reportEmailAttempt.ts` | P2 | a missing or unfinished history row no longer blocks the confirmed e-mail; a live row of another file or person still does | `report-email-attempt-db-contract` (failed first) | VERIFIED |
| F6-1 | Some phone formats stay readable in AI history | `lib/bms/aiRequestHistory.ts` | P2 | common Thai and foreign phone formats and Thai digits are masked; dates and amounts stay readable | `ai-request-history-contract` (failed first) | VERIFIED |
| F6-2 | History purge repeats a cursor and stops the Docker runner | `lib/bms/aiRequestHistory.ts` | P3 | both AI purge jobs drain a shop, then move the cursor forward only | `ai-request-history-contract` (failed first) | VERIFIED |
| F16-1 | Clearing a pack price leaves an active product at 0 baht | `lib/bms/productPacks.ts` | P1 | saving or deleting a unit re-checks that a product on sale still has a price | `stock-first-db-contract` (failed first) | VERIFIED |
| F16-2 | A switched-off, unpriced size is still quoted and orderable at 0 baht | `lib/bms/{stock,products,orders}.ts` | P1 | switched-off sizes are left out of search, stock answers, storefront and customer orders; an order, quote or go-live check treats an unset price as missing, not 0 | `stock-first-db-contract` (failed first) | VERIFIED |
| F16-3 | Opening-stock file drops a row with a quantity but no SKU | `lib/bms/openingStockTemplate.ts` | P2 | the row is kept and reported as missing its SKU | `stock-first-contract` | VERIFIED |
| F15-1 | A branch-restricted user sees other branches' pay | `lib/bms/payroll.ts` `payrollWorkspace` | P1 | rates follow the user's own branches; the all-branch run is hidden from branch-restricted users | `payroll-db-contract` | VERIFIED |
| F15-2 | Monthly staff who left are paid with no warning | `lib/bms/payrollCalc.ts` | P1 | a visible, non-blocking warning; the salary itself is unchanged because BMS stores no leaving date | `payroll-contract` (failed first) | VERIFIED |
| F15-3 | Entries can change while a month is being approved | `lib/bms/payroll.ts` `assertMonthOpen` | P1 | entries, rates, holidays, computing and approving take the same month lock, in one order | `payroll-db-contract` | VERIFIED |
| F15-4 | OT is worked out per entry, so a split shift earns none | `lib/bms/payrollCalc.ts` | P1 | OT is counted over the work date; older drafts must be recomputed | `payroll-contract` (failed first) | VERIFIED |
| F15-5 | Second-approver rule can be passed by recomputing | `lib/bms/payroll.ts` | P2 | the last person who computed the run cannot approve it | `payroll-db-contract` | VERIFIED |
| F15-6 | Closing a branch leaves unconfirmed entries stuck | `lib/bms/payroll.ts` | P3 | already covered by the F15 change: entries of a closed branch can be confirmed | `payroll-db-contract` | VERIFIED |
| F13-1 | Three reads of the `10.176` tables run without tenant context | `lib/bms/{products,stock,restockSubscriptions}.ts` | P2 | the three reads and two demo-data deletes run inside the shop's transaction; a source test refuses a new bare read | `bms-pos-chat-inventory-recheck-contract` (failed first), `multi-store-stock-db-contract` | VERIFIED |
| X-1 | A `DATE` goes through JS `Date` and can shift one day | `lib/bms/{inventoryIntelligence,lots}.ts` | P2 | `pgDateText` reads local calendar fields in dashboard, reports, delivery, refunds, retention, lots and pharmacy | `bangkok-date-key-contract` | VERIFIED |
| F19-1 | Google sign-in button likely blocked by the login page's CSP and referrer policy | `lib/webSecurityPolicy.ts` | P1 | `/admin/login` sends its origin; Google and Facebook sign-in endpoints are in the document policy | `web-document-security-contract` (failed first); a real sign-in was not tried | FIXED |
| F14-1 | Negative satang prints as `-19412.-15`; workbook turns negatives into text; impossible margin shows a blank price | `lib/bms/restaurantLaunch{Planning,Workbook}.ts` | P2 | one minus sign, negative amounts stay amounts in Excel, and no price is shown for a margin that cannot be reached | `restaurant-launch-planning-contract` (failed first) | VERIFIED |
| F14-2 | Planner page always shows THB | `admin/restaurant-planning/page.tsx` | P3 | amounts use the shop's currency from the server | typecheck only; page not opened in a non-THB shop | FIXED |
| F11-1 | UI journey upload over 10 MiB is cut by the middleware body limit | `apps/web/middleware.ts` | P2 | `/api` no longer passes through middleware, which keeps only the first 10 MB; `next.config.js` sends the noindex header | `web-document-security-contract` (failed first) | VERIFIED |
| F18-1 | FEFO template shows about -46000 days on blank rows | `lib/bms/restaurantTemplates.ts` | P3 | an empty row stays empty | `restaurant-templates-contract` (failed first) | VERIFIED |
| F20-1 | Two cron routes are in neither the schedule nor the unscheduled list | `api/bms/jobs/report-run`, `api/admin/queue/db` | P3 | no change needed: both routes are already listed as exempt with a reason in `scheduled-jobs-coverage-contract` | `scheduled-jobs-coverage-contract` | VERIFIED |
| F1-6 | A reload or crash on the Desktop sell screen loses the key of an unanswered sale; the bill is rung up twice | `components/pos-desktop/DesktopPosRenderer.tsx` | P1 | key and body stored without PINs before sending; a dialog settles the bill at the next sign-in; an in-session retry asks first | `desktop-pending-sale-browser-smoke` (8 of 8), `desktop-sale-retry`, `pos-pending-attempt-contract` | VERIFIED |
| F1-7 | Mobile stores only cash sales; the key of a QR or card sale is lost if the app is killed before the answer | `apps/mobile` `CheckoutScreen.tsx` | P2 | the key and total of a QR, card or transfer bill are kept before sending; after the next sign-in the app asks the server and tells the cashier, and never resends. Recovery also reports a deposit instead of "not saved" | `UnfinishedSaleWatcher.test.tsx`, `pos-sale-attempt-lookup-db-contract`; app kill on a real phone not tried | VERIFIED |
| F16-4 | Asking for stock without naming a size failed with an SQL error for every ordinary product (older than this range) | `lib/bms/stock.ts` `checkStock` | P1 | the sort column is qualified | `stock-first-db-contract` (failed first) | VERIFIED |
| S1 | After midnight a buffet round of a night already ended could still take guests; rounds of a closed branch could not be finished | `lib/bms/buffet{Pos,Runs,Common}.ts` | P2 | last night's round is used only before 06:00; a round at a closed branch can still be ended and corrected | `buffet-costing-db-contract` | VERIFIED |
| S3 | The menu actual-cost report mixed buffet guests with dishes | `lib/bms/restaurantMenuActual.ts` | P2 | buffet heads are left out and the report says so; menu profit stays withheld | `buffet-costing-db-contract` | VERIFIED |
| S6 | Merging customers dropped a control-group member back into the messaged group | `lib/bms/retentionCampaigns.ts` | P2 | the control group follows the merge history | `retention-campaign-fairness-db-contract` | VERIFIED |
| S7 | A return request marked "more information needed" gives the customer nothing to do | `(main)/returns/[token]` | P3 | not changed: needs a new customer reply step, listed as a proposal | source read | BLOCKED(owner decision) |
| S8 | A purchase order with no branch was invisible when suggesting more stock | `lib/bms/{inventoryIntelligence,purchaseSuggestions}.ts` | P2 | the suggestion warns about the open quantity | `retail-growth-db-contract` | VERIFIED |
| S9 | A no-receipt refund, deposit or drawer action whose answer was lost got a new key after an edit or a wrong PIN, so it could be paid twice | `apps/mobile` `OperationsScreen.tsx`, `(pos)/pos/page.tsx` | P0 | the next press repeats the first request with its key; an edited form asks first; leaving the screen does not lose the key (closing the app does) | `OperationsScreen.test.tsx`, `pos-blind-return-retry` browser smoke | VERIFIED |
| S10 | An unused pairing code still worked after a new device token was issued directly | `lib/bms/pos.ts` | P2 | issuing a token cancels open codes | `pos-pairing-db-contract` | VERIFIED |
| S11 | Demo cleanup failed on a supplier used in a purchase preview | `api/dev/fake/cleanup` | P3 | such suppliers are kept | typecheck and source read only | FIXED |
| S2/S4/S5/S12 | Remaining cross-feature seams of the prompt | see prompt | - | no defect found | source read and the domain suites | NOT-A-BUG |
| X1 | Pairing redeem read a request body of any size | `api/pos/pairing/redeem` | P2 | body size is limited | typecheck; other public routes read in source | FIXED |
| X4 | Bank matching, waitlist and shift exports could show or match the previous day | `lib/bms/{bankReconciliation,restaurantWaitlist,openingStock}.ts`, shift exports | P1 | dates are read as text and shop time is used; payroll and campaigns still assume Bangkok | `bank-reconciliation-db-contract`, `stock-first-db-contract` | VERIFIED |
| X5 | A lone carriage return could split an exported CSV row | `lib/bms/documentGenerator.ts` | P3 | the cell is quoted | typecheck and source read only | FIXED |
| X6 | A restaurant table request from chat was sent on the first model call, with no summary or yes from the customer | `lib/bms/{pipeline,restaurantCustomer}.ts`, `tools/catalog.ts` | P1 | the server shows a summary; only a yes to that summary within 15 minutes sends the request | `restaurant-customer-assistance`, `board-game-guard`, `restaurant-request-db-contract`; no live-model run | VERIFIED |
| X7 | Restaurant grid ignored a branch price window; long lists were cut without a word | `lib/bms/{restaurantPos,productPacks,payroll,restaurantLaunchPlans}.ts` | P2 | the grid shows the price the bill charges; attendance import says more shifts remain | `buffet-costing-db-contract` | VERIFIED |
| X8 | Two staff could send the same back-in-stock message | `lib/bms/restockSubscriptions.ts` | P2 | a row is claimed before sending | `multi-store-stock` | VERIFIED |
| X9 | Known npm advisories in build tools | `apps/{mobile,desktop,kiosk-desktop}` | P3 | web and ws have none; the rest need major versions of build tools and were left | `npm audit` | BLOCKED(major upgrades) |
| X2/X3 | Tenant scope, permissions and audit on new writes | new services of this range | - | no defect found beyond the rows above | source read, `inventory-tenant-scope-contract` | NOT-A-BUG |
| R-Android | Android Kiosk build and tests | `apps/kiosk-android` | - | JVM unit tests run later the same day (Java 17 is installed; the earlier note was wrong). No emulator or device run | `:app:testDebugUnitTest`: 74 passed | VERIFIED |

## Final checks

Run on 2026-12-23 on one Windows machine, step by step instead of with one `npm run gate` command. Later commits changed only
tests and documents.

| Check | Result |
| --- | --- |
| Pure contracts | 510 files: 4,454 passed, 0 failed, 6 skipped. First run: 26 failures, all in stubs or source patterns that did not know the new code |
| DB contracts, throwaway database with synthetic shops | 154 files: 1,392 passed, 1 failed, 3 skipped. The failure was a missing stub; that file passes after the fix. `freemium-restored` is left out by design |
| Typecheck Web, WebSocket gateway, Mobile | passed |
| Web production build | passed |
| PR browser smokes | all 95 passed, over several runs. `desktop-checkout-summary` first failed because its fixture did not answer the new "what became of this bill" lookup; `stock-transfers` timed out once with the machine at full load and then passed 3 of 3 alone |
| Mobile lint and tests | passed, 568 tests |
| Desktop and Desktop Kiosk unit tests | 204 and 15 passed |
| Feature registry, regression inventory, schema readiness, GraphQL SDL | current |

Not run: live-model evals, `isolated-*` browser smokes, packaged Desktop/Kiosk smokes, Android Kiosk on an emulator or device, real
Google/Facebook sign-in, LINE, e-mail, printers, tablets, and any migration on real shop data.

## Left for the owner

- `10.180` and every other migration of this range must be applied before the matching code. Nothing was applied outside the
  throwaway database.
- A customer return marked "more information needed" has no way to reply (S7).
- Over GraphQL, a deposit accepts a shift id from the client when no shift is open; the REST route refuses it.
- Payroll and campaigns always use Bangkok time.
- The fish-dock owner view does not subtract stock returned from a buffet round.
- A lot forgotten when opening stock was confirmed cannot be added as opening stock later.
- Older installed Mobile and Desktop versions were not tested against the new retry rules.
- `10.179` was separate uncommitted work at the time; it is now the module-access migration, merged in #509.

## Follow-up on `10.179` and the release inventory

Branch `claude/recheck-followup-20261223`, from `develop` at `74d42c71f`. The request described an older working tree: 44 pure-test
failures and an uncommitted `10.179`. Both were already merged (#508, #509). The pure suite was run again before any change and had
one failure (U1). The old failure list no longer exists, so its 44 lines cannot be matched one by one; the areas the request named
are U5–U12, each read in source and run again.

| รหัส | อาการ | ไฟล์:บรรทัด | ความรุนแรง | สิ่งที่แก้ | test ก่อน/หลัง | สถานะ |
| --- | --- | --- | --- | --- | --- | --- |
| U1 | The log-triage patch gate checked nothing and exited 0 when started through a symlinked folder; two installer release checks had the same mistake | `scripts/bms-log-triage/patch-scope.mjs`, `verify-release.mjs`, `verify-promotion-evidence.mjs` (entry check) | P1 | the entry check compares real paths (`682f7bb52`) | before: 1 failure in the pure suite. After: `cli-entrypoint-symlink`, `log-triage-workflow` pass | VERIFIED |
| U2 | `10.179` had no real-database proof of writes, isolation, refusal, races or reruns | `scripts/module-access-db-contract.test.mts` | P1 | new contract; the migration itself needed no change (order, forced RLS, grants, readiness and realtime class were correct) | before: none. After: 6 of 6 | VERIFIED |
| U3 | A duplicate import in a DB contract | `scripts/stock-first-db-contract.test.mts` | P3 | removed; it never broke the file | 20 of 20 before and after | VERIFIED |
| U4 | An order status email was lost when the process stopped or the provider failed after commit | `lib/bms/orderNotify.ts` `enqueueOrderStatusEmailInTx`, `processOrderStatusEmail`; `10.181` | P1 | queued in the status transaction, bounded retry, one worker per email, uncertain sends held (`6f04d89d1`) | before: none. After: `order-status-email-outbox` 8, `order-status-email-outbox-db` 12: timeout after acceptance, two workers, repeated transition, rollback | VERIFIED |
| U5 | Admin alerts that could not be closed | `admin/dashboard/page.tsx`, `admin/reports/page.tsx`, `components/admin/BusinessModulesCard.tsx` | P2 | already fixed in #509; every alert there is `closable` | `admin-navigation` 26 of 26 | NOT-A-BUG |
| U6 | `BmsOperationalAlerts` resolver exported but not wired | `graphql/resolvers.ts:7991` | P1 | already fixed in #509 | `graphql-type-resolver-wiring` | NOT-A-BUG |
| U7 | Desktop sale retry and pending attempt | `components/pos-desktop/DesktopPosRenderer.tsx`, `lib/pos/desktopSaleAttempt.ts` | P0 | already fixed in #508 (F1-6) | `desktop-sale-retry` 11, `pos-pending-attempt` 9 | NOT-A-BUG |
| U8 | Retention send, timeout, watchdog and opt-out | `lib/bms/retentionCampaigns.ts` `dispatchRetentionCampaignRecipient` | P1 | no defect: consent is read again under a lock before the send, a timeout becomes `UNCERTAIN`, and a late answer is kept as evidence without a second send | `retention-` 13, `retail-growth-db`, `retention-campaign-fairness-db` | NOT-A-BUG |
| U9 | Staff AI tool refused although the request had permission | `lib/bms/tools/runtime.ts:368` | P1 | no defect: permission first, then the shop's modules | `ai-eval/runtime` 78 | NOT-A-BUG |
| U10 | Kiosk attribution branch scope | `api/bms/reports/kiosk-attribution/route.ts` | P1 | no defect: the route checks permission, module and branch before reading | `restaurant-kiosk-attribution` 3 and its DB contract | NOT-A-BUG |
| U11 | Report scope, tax export, Slack SSRF, report-email claim | `lib/bms/{reportEngine,reportRecipients,reportEmailAttempt}.ts` | P1 | no defect: Slack accepts only `https://hooks.slack.com/services/…` and refuses redirects; the email claim is a unique row | `report-` 96 passed and 1 skipped, `tax-export` 2, `report-email-attempt-db` | NOT-A-BUG |
| U12 | Route and session contracts | `api/**`, `lib/auth/adminSession.ts` | P1 | no defect | `admin-login-session`, `pos-route-guard`, `inventory-tenant-scope` | NOT-A-BUG |
| U13 | The release inventory was an unfinished baseline: 113 features, rows without an ID | `docs/feature-inventory.md`, `scripts/release-feature-registry.json`, `scripts/featureInventoryReconciliation.mts` | P2 | 202 features; every row has an ID, drift fails the gate, and code, suites, pilot and production are separate answers | `release-features` 3 (drift cases included) | VERIFIED |
| U14 | "SOP and work control" was marked ready although its features are pilots | `docs/feature-inventory.md` section 3 | P2 | marked 🧪 | the check in U13 refused it | VERIFIED |
| U15 | AI provider health and the storefront colour had no behavioural test | `lib/bms/{aiProviderHealth,storeProfile}.ts` | P3 | two new DB contracts; no defect found | before: none. After: `ai-provider-health-db` 3, `storefront-theme-db` 3 | VERIFIED |
| U18 | The dashboard browser smoke predates `10.179`: its fixture lacked the new module fields and it expected the low-stock focus card without Inventory Insights (already failing on `develop`) | `scripts/dashboard-actions-browser-smoke.mjs` | P2 | the fixture answers like the server. Owner decision 2026-12-24: a shop that only chose a Stock-only menu keeps the low-stock, out-of-stock and expiring-lot cards; only a shop enrolled in module access without Inventory Insights gets the "Stock-only view", with the low-stock tile and no stock query | before: 94 of 95 smokes. After: five module/access cases at each manager width | VERIFIED |
| U20 | Dashboard and Reports sent the full queries before the shop's modules were known, so a stock-only shop had refused requests on every page load | `admin/dashboard/page.tsx:239`, `admin/reports/page.tsx:310` | P2 | both wait for the module answer; if it cannot be read they still show everything, as before | `stock-first-browser-smoke` (failed first on Reports), `dashboard-actions-browser-smoke` (failed first), at 1280 and 390 px | VERIFIED |
| U19 | Eight restaurant contract checks did not know the new email queue (caused by U4) | `scripts/restaurant-kitchen-snapshot-contract.test.mts`, `scripts/restaurant-pos-contract.test.mts` | P2 | source unchanged; a kitchen round must not queue an email, and only the check released by this request may (`0666eaa89`) | before: 8 failed. After: 9 and 76 pass | VERIFIED |
| U16 | A held (`UNKNOWN`) or failed order email had no staff screen and no resend button | `lib/bms/orderNotify.ts`, `graphql/bmsOrders.ts`, `components/HeldOrderEmails.tsx` | P2 | `/admin/orders` lists held messages; resending needs `order.cancel`, branch access and a confirmation, is audited in the same transaction, and is refused for old, overtaken or changed messages. The owner can move the permission later | `order-status-email-outbox-db-contract` (17 tests), `order-status-email-outbox-contract`, `order-email-resend-browser-smoke` at 1280 and 390 px, Thai and English | VERIFIED |
| U17 | Order email through a real provider | `lib/mailer.ts` | P1 | not run: real sends were not allowed here | next: one order email from the deployment host in a test shop | BLOCKED(real provider) |

Checks on commit `04c4a1d9c`, on one development machine:

| Check | Result |
| --- | --- |
| `npm run gate` | exit 0: release check, test inventory, typecheck, pure tests, production build, browser smokes (counts below) |
| Pure tests | 4,533 tests: 4,523 passed, 0 failed, 10 skipped |
| Browser smokes | 96/96 passed |
| `npm run test:db:suite` | exit 0: 161 files, 1,437 passed, 0 failed, 3 skipped, on a throwaway database with synthetic shops |
| Mobile (`graphql:check` equivalent, typecheck, lint, `npm test`) | exit 0: 72 suites, 575 passed, run on an exported copy of the commit |
| `freemium-restored` DB contract | BLOCKED(needs a restored copy of a real database): `node scripts/run-contract-tests.mjs db freemium-restored` |
| Android Kiosk JVM tests (`./apps/mobile/android/gradlew -p apps/kiosk-android :app:testDebugUnitTest`) | exit 0: 74 passed, 0 failed, on the exported copy. No emulator or device run |
| Desktop suite | not run: no Desktop file changed |

None of this shows that a migration works on real shop data or that anything is deployed.
