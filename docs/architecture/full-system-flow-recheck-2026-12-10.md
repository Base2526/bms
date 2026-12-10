# Full system flow recheck — 2026-12-10

Working branch: `codex/full-system-flow-recheck-20261210` from `9f2cd68b`.
Baseline `git status --short --branch` was clean. This is a continuation of
[the earlier feature ledger](full-feature-recheck-2026-12-10.md); its test results
belong to that earlier commit and are not claimed for this branch.

Statuses: `NOT CHECKED`, `IN PROGRESS`, `PASS (source/test/browser/DB/device)`,
`ISSUE`, `BLOCKED (reason)`. A source or pure-test pass never means a live flow passed.

| Flow | Status | Evidence / next check |
| --- | --- | --- |
| Customer → AI → CRM → order | IN PROGRESS | AI Quality evidence, customer merge, customer purchase, order/payment and public flow browser fixtures pass; live provider/channel and disposable-tenant handoff remain |
| Order → stock reservation → payment → shipping → dashboard | IN PROGRESS | Order/Payment, Dashboard, purchase landed cost and branch requisition fixtures pass; transaction, carrier, durable status email and DB proof remain |
| Public/auth/checkout/admin, responsive and i18n | IN PROGRESS | Local fixture browser checks cover public SEO, BMS flow, Admin language, Dashboard, Order/Payment, POS/Kiosk and Retail Local AI at desktop/mobile widths; authenticated disposable-tenant flow remains |
| REST/GraphQL auth, RBAC, tenant/RLS, audit, idempotency | IN PROGRESS | DB-free gate, audit-actor, platform confirmation, reader-role dashboard, branch retry/denial browser fixtures pass; tenant RLS/rollback requires a restored disposable DB |
| Staff assistant and sensitive confirmation | IN PROGRESS | Pure gate, AI Quality evidence and customer-merge assistant confirmation browser fixture pass; live model/tool failure and provider checks remain |
| Retail POS Web/Desktop/Mobile | IN PROGRESS | Native source suites pass; Mobile return/Void journal lint fixed; live flow and DB remain |
| Restaurant POS and kitchen | IN PROGRESS | Restaurant/Kiosk POS fixtures and Restaurant register language/responsive smoke pass; real kitchen acceptance/settlement with DB remains |
| Restaurant and retail kiosk Web/Desktop/Android | IN PROGRESS | Source/fixture browser and native smokes pass on retry; live DB, POS payment and physical device remain |
| Catalog, board game, branch inventory, tax and bank reconciliation | IN PROGRESS | Cross-SKU promotion, board-game offer, branch requisitions, inventory intelligence, tax controls/request email fixtures pass; bank statement and DB money/stock proof remain |
| Pharmacy, delivery platforms, Retail Local | IN PROGRESS | Admin pharmacy/i18n, Retail Local AI and source gate pass; public Retail Local route cannot render without PostgreSQL; clinical/provider/hardware acceptance remains |
| Realtime, scheduler, Redis, observability | IN PROGRESS | Pure gate and Inbox socket-off recovery fixture pass; live Redis/WS, cron dispatch and outbox failure proof remain |
| Release gate and native suites | PASS (source/test) | Web gate, Mobile, Desktop, Kiosk Desktop and Android source suites pass; external flows remain |

## Environment and limits

- Docker daemon is available, but `docker ps` shows no BMS database container.
- No database dump is present in the repository. The documented throwaway realtime
  database must be restored from a suitable dump; migrations cannot bootstrap an
  empty database (`realtime-test-database.md`). Do not point DB tests at production.
- The user confirmed no local/throwaway PostgreSQL is available. No DB contract,
  tenant RLS, money/stock rollback, or migration-apply pass is claimed.
- No BMS web server is listening on port 3000 at baseline. Port 3001 belongs to an
  unrelated service; do not use it as BMS browser evidence.

## Verification log

| Check | Result |
| --- | --- |
| `git status --short --branch` | Clean at baseline on `codex/retail-local-pilot-15-build` |
| `docker ps` / port check | Docker running; no BMS DB/web on expected ports |
| First `cd apps/web && npm run gate` | Exit 0; 4,195 pure pass, 6 skip, 0 fail; typecheck/build passed before later source fixes. |
| Final Web `cd apps/web && npm run gate` after Restaurant CSS change | Exit 0; 4,202 assertions, 4,196 pass, 6 skip, 0 fail; release/regression inventory, typecheck and production build passed. Next's generated `next-env.d.ts` was restored after build. Browser-only fixture edits followed this gate. |
| `cd apps/desktop && npm test` | Exit 0; 189/189 tests passed |
| `cd apps/desktop && npm run lint` | Exit 0 |
| `cd apps/kiosk-desktop && npm test` | Exit 0; 14/14 tests passed |
| `cd apps/kiosk-desktop && npm run lint` | Exit 0 |
| `cd apps/mobile && npm test -- --runInBand --silent` | Exit 0; 68 suites, 535/535 tests passed before the lint fix |
| `cd apps/mobile && npm run typecheck` | Exit 0 before the lint fix |
| `cd apps/mobile && npm run lint` | Initially exit 1: missing effect dependency in SaleDetailScreen; after fix exit 0 with no warnings |
| `cd apps/mobile && npm test -- --runInBand --silent SaleDetailReturns` | Exit 0; 19/19 passed after fix |
| Final Mobile `npm test -- --runInBand --silent` / `npm run typecheck` | Exit 0; 68 suites, 535/535 tests and TypeScript passed after the fix |
| Android Kiosk `:app:testDebugUnitTest --rerun-tasks` | Exit 0; 9 JVM suites, 38/38 tests, 26 Gradle tasks executed |
| Android Kiosk `:app:lintDebug` | Exit 0; source lint passed (existing platform deprecation notices during rebuild) |
| `adb devices -l` | No connected device or emulator; instrumentation/physical behavior unverified |
| `cd apps/desktop && npm run test:smoke` | Exit 0; Electron renderer/layout/startup fixture passed |
| `cd apps/kiosk-desktop && npm run test:integration` | Exit 1 in first native smoke: timeout waiting for delayed bind request; cause pending |
| Kiosk Desktop integration isolated retry | Exit 0; all six native fixture smokes passed. First failure occurred while Web gate/Android tasks competed for resources; no reproducible product defect established. |
| Restaurant Kiosk browser smoke | Exit 0; eight desktop/mobile/tablet viewports, proposal/uncertain response/status/privacy fixture; screenshots inspected at 390px and 1440px |
| Retail Kiosk browser smoke | Exit 0; TH/EN 1440px and 390px guest/admin/POS fixture, including error views |
| Restaurant POS Kiosk browser smoke | Exit 0; 1440px/800px/390px TH/EN fixture, confirmation and retry |
| Retail Kiosk uncertain browser smoke | Exit 0; TH 1440px and EN 390px retry/idle privacy fixture |
| `bms-flow-browser-smoke.mjs` before middleware fix | Exit 1: `/th/how-it-works` repeated 307 redirects to itself |
| `bms-flow-browser-smoke.mjs` after middleware fix | Exit 0; TH/EN at 1440px, 1024px and 390px |
| Localized URL HTTP checks | `/th/how-it-works` 200 without redirect; `/how-it-works` 307 once to Thai URL, then 200 |
| `web-document-security` pure contract | Exit 0; 7/7, including new internal-rewrite and canonical-redirect behavior |
| `public-seo-contract` / `bms-flow-data` pure contracts | Exit 0; 10/10 and 15/15 |
| `order-payment-browser-smoke.mjs` | Initial fixture lacked pickup fields; after alignment exit 0, TH/EN desktop/narrow/mobile |
| `public-seo-browser-smoke.mjs` visual-only | Exit 0; 24 TH/EN desktop/mobile renders, FAQ interactions and POS links |
| Full `public-seo-browser-smoke.mjs` against `next start` with test `PUBLIC_GA4_MEASUREMENT_ID=G-BMSSEOQA` | Exit 0; 24 TH/EN desktop/mobile renders plus opt-in, safe payload, SPA, revoke, expiry, cross-tab, DNT/GPC and denied storage. The script mocks the Google tag. Earlier dev/HMR and missing test measurement-ID runs were not passes. |
| `dashboard-actions-browser-smoke.mjs` | Exit 0; manager 1440px/390px and reader 1440px, failure/retry, permissions and report drilldown. Fixture now closes the reader drawer before clicking KPI. |
| `pos-stock-rejection`, `pos-connection-errors`, `stock-transfers`, `customer-purchase` browser smokes | Exit 0 on local fixture server |
| `pos-pairing-qr-browser-smoke.mjs` | Exit 0 on production build; 9 fixture cases including narrow widths, denied issuer and retry |
| `pos-language-browser-smoke.mjs` | Exit 0 after correcting its Restaurant heading assertion and fixing real Restaurant top-status overflow; TH/EN register, cross-window displays, board game, returns and Restaurant at 1440/390/320px. 390/320 screenshots visually inspected. |
| `tax-request-form-browser-smoke.mjs` | Could not reach form: the local server correctly rendered flag-off message; requires isolated HTTPS-origin/secret test configuration |

The following commands used the local `next start` at `http://127.0.0.1:3194`,
`BMS_PLAYWRIGHT_MODULE` or `BMS_PLAYWRIGHT_PACKAGE` pointing to temporary
`playwright-core` outside the repository, and intercepted `FAKE-*` API replies.
They prove the rendered client/fixture interaction, not live service or DB writes.

| Browser command (`node scripts/<name>-browser-smoke.mjs`) | Result |
| --- | --- |
| `admin-language`, `answer-evidence`, `customer-merge`, `ai-usage` | Exit 0 each; TH/EN responsive admin/i18n, AI evidence, CRM merge confirmation, billing/quota fixtures. `admin-language` expected heading was updated to the current `BMS POS+` dictionary. |
| `tax-controls`, `tax-request-email`, `store-profile-payment-account` | Exit 0 each; tax preview/confirm, tax request mail queue UI, receiving account form at desktop/mobile widths. |
| `board-game-offer-checkout`, `cross-sku-promotion`, `branch-requisitions`, `inventory-intelligence`, `purchase-landed-cost` | Exit 0 each; board-game frozen offer, real gift in mocked POS basket, branch request/retry/denial, inventory failure/retry and landed-cost forms. `branch-requisitions` now targets the visible modal after a hidden modal remains mounted. |
| `kiosk-learning`, `restaurant-public`, `restaurant-playback`, `restaurant-recorded-audio` | Exit 0 each; learning, 12-diagram guide and audio/playback fixtures at desktop/mobile widths. `restaurant-public` waits for URL profile restoration and expects the current brand copy. |
| `audit-actor-flow`, `platform-tenant-confirmation`, `freemium-feature`, `inbox-detail` | Exit 0 each; actor display, explicit tenant plan/suspension confirmation, cloud feature gate and socket-off Inbox recovery. Platform screenshot path now uses `fileURLToPath()` on Windows. |
| `retail-local-ai` | Exit 0; TH/EN desktop/mobile with mocked unconfigured/saved/deleted AI key and metered report. |
| `retail-local-commercial` | Exit 1 waiting for pricing section: the local public Retail Local route cannot server-render without PostgreSQL (`ECONNREFUSED :5432`). Environment blocked; no lead submission or public route pass is claimed. |
| `operation-checklists`, `operation-production`, `operation-material`, `operation-quality` | Exit 0 each; TH/EN 1280/390px mocked work checks, production, material planning/PO/receipt and quality hold/disposal/trace. The last three initially failed to parse CRLF dictionary files on Windows; their fixtures now normalize newlines before slicing a section. |
| `operating-cost`, `net-profit`, `cost-allocation` | Exit 0 each; TH/EN desktop/mobile cost/profit evidence, preview/confirm, stale data, retry, read-only and denial fixtures. `cost-allocation` now accepts the antd loading prefix on its Refresh action. |
| `recipe-versioning`, `restaurant-menu-plan`, `restaurant-price-plan` | Exit 0 each; TH/EN desktop/mobile recipe pin/version, menu recalculation and price alternatives, including incomplete/error and permission states; mocked APIs only. |
| `admin-login-message`, `getting-started`, `public-learning-header-search`, `public-package` | Exit 0 each; login error feedback, public/auth guide routing, bilingual public search and plan comparison at desktop/mobile widths. `public-package` now expects the current `BMS POS+` table label. |
| `board-game-library`, `tax-document-preview`, `desktop-checkout-summary`, `desktop-update` | Exit 0 each; library image/QR UI, tax document preview, Desktop POS tender/receipt/print fixture and explicit update UI. `desktop-update` fixture now uses a canonical signed-release identity shape and current Restaurant heading; no installer was downloaded or installed. |
| `admin-knowledge-search`, `presales-callback`, `followup-queue`, `customer-master` | Exit 0 each; staff knowledge search, presales callback urgency, no-send follow-up reason/history and CRM address/view-only states. `followup-queue` now expects the current `BMS POS+` explanation. |
| `cost-pricing`, `shop-format`, `supplier-master`, `team` | Exit 0 each; public calculator/audio failures, signup/shop profile, supplier create/read/edit and paged team users with responsive layout; all writes are browser fixtures. |
| `desktop-pos-theme`, `desktop-pickup-queue`, `desktop-refresh-status`, `desktop-unpair`, `desktop-store-loyalty`, `desktop-scan-selection`, `pos-purchase-status` | Exit 0 each; shell display, pickup queue, connection refresh, recovery, loyalty, product variant/pack selection and purchase retry/replay UI. No installed-device or real tender proof. |
| `android-kiosk-manual`, `desktop-costing-prices`, `inbox-partial`, `learning-center`, `pet-supply-learning` | Exit 0 each; manual on desktop/mobile, Desktop cost UI, partial Inbox state and public lessons. `learning-center` opened many routes at 1440/1100/390/320px and verified per language 41 board-game, 8 pharmacy, 9 building-material, 15 inventory and 8 Kiosk articles. |
| `restaurant-actual-costs`, `restaurant-kiosk-attract`, `restaurant-kiosk-admin`, `twenty-baht`, `operation-improvement` | Exit 0 each; cost gap review, attract pause/privacy and Admin Kiosk floor at desktop/tablet/mobile, shop guide and weekly improvement workflow. `operation-improvement` also needed CRLF normalization in its fixture. |
| `fish-dock`, `playground-denial` | Exit 0 on Chromium and Firefox at desktop/mobile widths; late-cost/replay/denial UI and AI Playground denied/oversized reply with safe verified retry. All APIs are mocked. |
| `monthly-package` | Not run past its environment guard: it requires a disposable DB with platform-admin and staff fixtures plus a matching local test JWT secret. None are available; no pass is claimed. |

## Source fixes in this pass

- Mobile sale-detail recovery: capture the cashier and branch IDs as primitive
  effect inputs, so a changed identity reloads the pending return/Void journal
  without a stale `session` closure. Removed two variable-shadow warnings.
  Open-item label control-character rejection is intentional; the lint directive
  documents that narrow regex. No business result or stored journal format changed.
- Public SEO: an internally rewritten localized path was redirected to itself by
  the middleware's unlocalized-path branch. Skip that redirect for the locale
  marker carried by the rewrite; direct unlocalized URLs still redirect once.
  Browser reproduction failed before and passed after. A new pure contract
  covers both internal and direct requests.
- Browser fixtures: Dashboard includes the required `restrictedToBranches`
  field and uses a real click for the KPI drill-down; Order/Payment includes
  the current nullable retail pickup fields. These align mocked GraphQL results
  with the committed schema, without changing production behavior.
- Restaurant POS mobile header: the online/shift status group kept one line at
  390px and extended 5px beyond the viewport. The <=640px CSS now permits the
  group to wrap and shrink. The production-build POS language smoke passes at
  390px and 320px; screenshots were inspected after the fix.
- Browser fixtures were aligned with current UI copy, mounted-modal behavior,
  asynchronous public profile restoration and Windows screenshot paths. The
  Dashboard reader path now closes its action drawer before KPI navigation.
- Three operation browser fixtures normalize CRLF dictionary files before
  slicing JSON-like i18n sections. Cost-allocation's Refresh locator tolerates
  antd's temporary loading prefix; all four initially failing scripts passed
  their full desktop/mobile language matrices after the fixture repairs.
- Public package and Desktop update fixtures were brought into line with the
  current accessibility label and strict release identity contract. A fake
  release missing UUID, package type, canonical filename and SHA-256 must be
  hidden by the real UI; the corrected fixture passes. The update smoke also
  uses the current Restaurant heading. No real installer was installed.
- The follow-up queue smoke now expects the current `BMS POS+` text. Its mocked
  stopped-channel and uncertain-delivery reasons passed at 1440px and 390px;
  no customer message was sent.
- The operation improvement fixture also normalizes CRLF before reading its
  dictionary block; it passed the four language/viewport cases on retry.

## Open repair queue

1. Earlier ledger confirms order-status email is fire-and-forget after commit.
   Inspect all transitions and implement a durable transition-keyed outbox with
   retries only after the transaction and DB proof before claiming it fixed.
2. Recheck store-credit `10.163` and stock-count replay/branch denial on a
   disposable restored database; pure contract results alone are insufficient.
3. Browser-check Admin stock counts and kiosk/POS handoff with disposable auth and
   physical-device acceptance separately.
4. Re-run the blocked public Retail Local commercial route with a disposable
   restored PostgreSQL database and no real lead destination. Do not classify
   its current skeleton/error render as a public-page pass.

## Changed files in this branch

- Product/source: `apps/web/middleware.ts`,
  `apps/web/app/(pos)/pos/restaurant/restaurant.module.css`,
  `apps/mobile/src/screens/sell/{MenuScreen,SaleDetailScreen}.tsx`.
- Regression proof: `scripts/web-document-security-contract.test.mts` and
  browser fixtures `admin-language`, `branch-requisitions`, `cost-allocation`,
  `dashboard-actions`, `desktop-update`, `followup-queue`, `operation-improvement`,
  `operation-material`, `operation-production`, `operation-quality`,
  `order-payment`, `platform-tenant-confirmation`, `pos-language`,
  `public-package`, `restaurant-public` (`*-browser-smoke.mjs`).
- This ledger. No `.env`, secret, customer data, dump, production row or
  deployment was changed.

## Resume point

The source and fixture tests above are complete for this pass; they do not
constitute a full live end-to-end acceptance. Restore a sanitized compatible
dump to an isolated PostgreSQL instance before the DB suites named in the
earlier feature ledger (`store-credit-db`, `inventory-multilocation-db`) and
before money/stock, tenant RLS, audit and transaction rollback claims. Then
use an authenticated disposable tenant for Customer → AI → CRM → order →
payment → shipping → dashboard and assisted Kiosk → staff acceptance → POS
settlement, with provider and hardware checks only on designated test devices.
The order-status email outbox design in that ledger remains a confirmed open
P1; this branch did not replace the fire-and-forget calls.
