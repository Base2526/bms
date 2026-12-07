# Kiosk backend connection and printer recheck — 2026-12-07

This is the follow-up ledger for the user's full Kiosk request. Read it with the
[earlier flow ledger](kiosk-recheck-2026-12-07.md), the
[restaurant gate](../business/restaurant-kiosk-pilot-checklist.md), the
[food/beverage gate](../business/retail-kiosk-pilot-checklist.md), and the
[POS diagnostic matrix](../business/pos-connection-review-matrix.md).
Branch: `codex/kiosk-backend-printer-audit-20261207`, based on the previous full-recheck
branch. Changes here are source and local-fixture evidence, not a release.
**Both pilots remain No-Go for live customers.** Nothing was deployed, merged, published,
or enabled for QR self-checkout. No production database or customer data was used.

## Scope and authority

```text
Restaurant guest Web/native Android or Desktop shell
  → public menu/detail/quote → frozen proposal key/body → tenant/branch scoped backend
  → PENDING code → cashier POS review + own PIN + pos.sell
  → ACCEPTED check + kitchen round/KDS → POS settlement → server receipt/pickup evidence

Food/beverage guest Web (including Android restricted WebView) or Desktop shell
  → opted-in branch SKU menu/quote → frozen proposal key/body → PENDING code
  → cashier POS review + own PIN + pos.sell → one server-backed retail sale
  → POS receipt (no restaurant check, kitchen round or guest payment authority)
```

The request code is not a pickup number. A catalog quote or maintenance printer page
is not payment or receipt evidence. The maintenance PIN unlocks screen settings only.

```mermaid
flowchart LR
  G[Customer Kiosk Web\nDesktop or Android shell] -->|menu, quote, frozen proposal key| A[Public Kiosk API]
  A --> S[Restaurant or Retail Kiosk service]
  S --> DB[(Tenant and branch scoped BMS database)]
  DB -->|PENDING request code| G
  P[Cashier POS Web, Desktop or Mobile] -->|staff review, cashier PIN, pos.sell| PA[POS API or GraphQL]
  PA --> S
  S -->|accepted check and kitchen round\nrestaurant only| K[Kitchen display or station printer]
  PA -->|settled server sale| R[Server receipt evidence]
  R --> RP[POS receipt printer]
  G -.->|maintenance PIN: synthetic test page only| TP[Android LAN test printer]
```

| Flow | UI / caller | Route or GraphQL | Authority and DB identity | Test / status |
| --- | --- | --- | --- | --- |
| Issue/rotate/disable URL, register multiple devices, PIN revision/revoke | Restaurant floor and retail admin; native shell setup | Admin kiosk APIs; device `status`, `bind`, `verifyPin` | `restaurantKioskDevices.ts`, `retailKioskDevices.ts`; `10.144`–`10.156`, tenant/branch RLS | Prior ledger DB and recovery tests; current kiosk DB 11/11, Desktop 14/14 and six Electron integrations: VERIFIED(source/fixture) |
| Restaurant guest menu, size/modifier, quote, cart, submit, status and idle | `/kiosk/[token]`, native Android restaurant guest | `/api/bms/restaurant-kiosk/[token]` | `restaurantKiosk.ts`, server quote and frozen proposal, `10.144`–`10.156` | Restaurant browser fixture, pure 78/78, Android 38/38, kiosk DB: VERIFIED(source/fixture) |
| Food/beverage opt-in menu, TAKEAWAY proposal, status and idle | `/retail-kiosk/[token]`, Android restricted WebView | `/api/bms/retail-kiosk/[token]` | `retailKiosk.ts`, `10.154`, SKU surface and branch RLS | Retail static + uncertain retry browser fixtures, pure 78/78, kiosk DB: VERIFIED(source/fixture) |
| POS review, accept/reject, cashier PIN, price and shift recheck | Web/Desktop POS, Mobile Kiosk panel | `/api/pos/restaurant/kiosk`, `/api/pos/retail-kiosk`, typed Mobile GraphQL | Shared restaurant/retail services, order/stock/payment transaction and audit | POS browser fixture, Mobile Jest 62/62, mobile GraphQL pure 34/34, restaurant POS DB 53/53: VERIFIED(source/fixture) |
| Kitchen/check/receipt/queue, return/void, trace/attribution | POS, KDS, manager trace, reports | POS and restaurant service APIs | `recordPosSale()`/check settlement and frozen line evidence; `10.148`/`10.149` | Restaurant POS DB 53/53 and printer suites below: VERIFIED(source/fixture); physical handoff BLOCKED(HARDWARE) |
| Cold start, reload, crash, guest discard, POS review gate | Desktop shell and Android shell | Device API and maintenance PIN | OS-protected device credential, same branch verification; no POS token | Six Electron integrations pass; Android unit/build pass; target OS/MDM BLOCKED(HARDWARE) |
| Manual, pilot lessons, admin wording | `/admin/manual`, `/learn/kiosk` | Read-only page and published guide | Documentation, no payment authority | Manual and Kiosk learning browser fixtures TH/EN 1440/390 pass |

## Connection and error matrix

Only the platform's observable signal is classified. DNS, TCP and TLS may collapse into
the same `NETWORK` result in fetch/WebView; the UI does not invent a subcause. A client
attempt or local diagnostic without a server ACK is not proof that the server received it.
No diagnostic includes raw URL/token, PIN, credential, headers, note, request body or stack.

| Failure and signal | Safe class / UI and action | Cart, proposal, key | Evidence / regression |
| --- | --- | --- | --- |
| Offline before fetch, DNS/TCP/TLS without reliable native detail | `NETWORK`; ask staff to check network and POS if send began | Before send cart stays; after uncertain POST frozen body/key stay | Desktop device API test; Android API tests; Web timeout/browser lost response |
| Transport or HTTP 408 timeout, connection breaks while reading | `TIMEOUT` or uncertain send; check POS before retry | Exact frozen POST body/key retained; no automatic new proposal | New Desktop/Android tests; Web pure/client and browser tests |
| Redirect, HTML/empty/invalid UTF-8 or JSON, missing/typed-wrong fields, oversized 200 | `REDIRECT`/`INVALID_RESPONSE`; show protocol/server guidance without raw body | No false menu, paid state or rejection; uncertain send stays | New bounded readers/parsers and red→green tests in all three clients |
| Public URL 410 with the *workflow-matching* API code, device credential 401, PIN revision/branch mismatch | Proven binding/credential state; close guest and require staff recovery | Native review gate before next guest; server proposal unaffected | Desktop integration (rotation/revoke/PIN); Android unit; kiosk DB |
| Raw 410 without a verified Kiosk API code, including WebView document error | Protocol/error cover, then verify device/URL through API; do not announce rotation | No new proposal/key inferred | New Desktop/Android/Web tests and Android WebView source contract |
| Unexpected public 400/401/403/404 | Protocol error, not proof of revoked URL | Guest remains gated; no new key inferred | Desktop new red→green test; Android mapping test |
| Device 403 status vs `verifyPin` 403 | Status is protocol/permission; only the documented `INVALID`/`NO_PIN` verify-PIN body means PIN denial, while an unrelated 403 remains permission/protocol | No logout or false PIN failure from a permission response | Desktop/Android red→green API tests |
| 409 `IDEMPOTENCY_MISMATCH` (restaurant) or `CONFLICT` (retail); 429 | Outcome may include an existing proposal; check POS or retry the same frozen key. Rate limiting is not PIN lock. | Frozen send remains; no new key | New red→green Web classifier tests, Retail browser retry fixture, Android native tests |
| 503 `RATE_LIMIT_UNAVAILABLE` or 5xx | Redis unavailable/server; fail closed for limiter, keep guest/cart for transient heartbeat | No false server ACK; no reset after uncertain send | Desktop integration Redis outage; pure route tests |
| Old menu/detail/status callback after newer session | Discard by request/session version and legal status transition | No old screen or payment transition | New Web client tests and browser fixture |
| Idle 120 s during uncertain POST | Mask guest cart/code; instruct staff to check POS, preserve frozen attempt | No new guest order until staff recovery/reload gate | Restaurant browser smoke red→green; Retail source contract |
| Diagnostic upload/ACK absent | Local-only occurrence; server receipt unknown | Business key independent of diagnostics event UUID | Existing POS connection matrix; no Kiosk support-event uploader added in this patch |

The Kiosk shell has no new support-event journal or upload/ACK channel in this patch.
Device and guest errors remain coded and bounded locally; therefore an absent admin
diagnostic row cannot be interpreted as a server failure or successful delivery.
Adding cross-device support-event correlation would need a separate tenant-scoped,
privacy-reviewed contract and physical replay evidence.

## Printer authority review

| Surface | Current source contract | Automated evidence | Missing field evidence / decision |
| --- | --- | --- | --- |
| Android maintenance printer | LAN private IPv4/port, 58/80 mm, bounded DNS-SD, persisted device setting under maintenance PIN. `DLE EOT` checks online, cover and paper before Thai raster + QR synthetic test page. `UNKNOWN_PRINT` after bytes start is never auto-retried. No cutter/drawer/paid receipt job. | Android 38/38 unit, lint and debug/test APK builds | BLOCKED(HARDWARE): printer model/firmware, paper image and QR scan, outage after bytes, target Android device/MDM |
| Restaurant kitchen/KDS | Server creates kitchen round only after staff accepts proposal. Desktop station print has durable journal before spool and human review of uncertain output. | `apps/desktop` kitchen/receipt Node suites 24/24; restaurant POS DB 53/53 | BLOCKED(HARDWARE): branch/station mapping, real spool, duplicate/timeout, KDS ticket and redacted round ID |
| POS receipt | Only a server-backed completed sale gives printable receipt; POS print failure does not undo settlement or make a new sale. Native Wi-Fi uses `DLE EOT` then receipt raster; uncertain print requires tray inspection/manual reprint. | Mobile printer/preview Jest included in 62/62; Web/desktop receipt contracts | BLOCKED(HARDWARE): actual bill/payment/receipt IDs, offline/paper-out/reprint, Thai and QR on chosen printer |
| Desktop Kiosk | No printer authority | Source boundary review | No guest receipt printer. A future customer receipt job needs server-backed receipt ID, authorization and once-only/uncertain print contract before implementation. |

## Changes, regression evidence and limits

| Finding | Before → cause | Fix | Red then green evidence | Limit |
| --- | --- | --- | --- | --- |
| Desktop public identity response could be a large/HTML/malformed catalog, or unexpected 4xx appeared as a revoked URL | `apps/kiosk-desktop/src/device-api.mjs` read unbounded body and classified all public 4xx as binding | Small `?identity=1` request, 16 KiB JSON/UTF-8 bound, strict identity, precise HTTP classes; shell protocol wording | New `device-api.test.mjs` failed for malformed/oversize and 400, then 3/3 passed; full 14/14 | Network stack cannot always distinguish DNS/TCP/TLS |
| Android device and native restaurant clients accepted malformed success or mislabelled timeout/404/409/410 and invalid UTF-8 | `KioskDeviceApi.kt`, `RestaurantKioskApi.kt`, `KioskActivity.kt` | Content type/size/strict UTF-8/shape checks, 408 timeout, 401/403 split and safe messages; unverified 410 is not rotation, unknown 409 is not rejection | New JVM/source cases failed before fix, now 38/38 | Connected instrumentation and physical network unrun |
| Web could display malformed menu/status or overwrite newer state | Both customer pages | Bounded 1 MiB JSON reader, typed parsers, 8 s timeout, request/session version and legal status transition | New pure parser tests failed before implementation; kiosk pure 78/78 | Browser fixtures do not prove real Redis/network |
| 409 could discard a frozen attempt even if that key already held a proposal | Restaurant generic 409 and Retail `CONFLICT` handling | Clear a key only for an explicit `QUOTE_CHANGED`/`KIOSK_PAUSED` or Retail `INVALID`/`PAUSED`; unverified 410 also stays uncertain | Web classifier tests red→green; Retail browser retry compares byte-identical body/key | Staff must review POS after an ambiguous conflict |
| Shared guest could expose old cart indefinitely after uncertain POST | Both customer pages' idle behavior | Privacy hold after 120 s while retaining exact retry body/key; only staff/POS recovery should restart | Restaurant browser fixture failed before fix, then passed at 1440/1920/2940/960/800/1080 portrait/390/320; pure source contract | Browser reload alone loses in-memory attempt; native shells must enforce recovery gate; physical proof pending |
| A late submit result after the idle hold could reset the guest page and expose a new-order path without staff recovery | Restaurant and Retail customer pages | Keep the privacy hold and frozen attempt on late success or definite refusal; never call the ordinary next-guest reset from an expired send | Restaurant and Retail source contracts failed before fix and passed after (25/25 and 4/4) | Direct browser reload remains outside the native recovery gate; pilots stay No-Go |
| Native error codes could give a false recovery instruction | Android public identity accepted the other workflow's 410 code and treated a public 401 as device revocation; Desktop/Android PIN check accepted unrelated 403 as a bad PIN | Bind public 410 to the parsed workflow, distinguish public authentication from device revocation, and require the documented PIN result status | Desktop device API 3/3 and Android device API 7/7; new assertions failed before the fix | Real proxy/WAF responses remain hardware/network validation |
| Old fixtures asserted impossible/outdated states | Restaurant REJECTED+PAID, Desktop status missing store/branch, attract URL not a published UUID route | Updated fixtures to the current server contract, unique image IDs for cache test | Electron integration and attract browser fixture now pass | Fixture updates are not service fixes |

## Checks performed on this branch

| Command / surface | Result |
| --- | --- |
| `node scripts/run-contract-tests.mjs pure kiosk` | exit 0, 78/78 (new regression tests shown red before fixes; one intermediate source assertion was corrected) |
| `node scripts/run-contract-tests.mjs pure mobile-graphql` | exit 0, 34/34 |
| Web and Mobile `npm run typecheck` | exit 0 each |
| Kiosk Desktop `npm run lint`, `npm test`, `npm run test:integration`, `npm run test:smoke` | exit 0; 14/14 unit, six Electron integrations, 10 screenshot smoke |
| Kiosk Android `:app:testDebugUnitTest :app:lintDebug :app:assembleDebug :app:assembleDebugAndroidTest` | exit 0; 38/38 JVM; test APK built but instrumented tests not run |
| Mobile Jest Kiosk panel/shift/network printer/PrinterContext/receipt preview | exit 0; 62/62 |
| Local browser fixtures | Final rerun after all Web fixes: Restaurant customer 8 viewports, Retail guest/admin/POS 1440/390 TH/EN and Retail uncertain retry/idle TH 1440/EN 390 passed (exit 0). Earlier restaurant POS 1440/800/390 TH/EN, attract 1440/800/390, Desktop 1080 portrait/1920 landscape/390, admin floor, manual and Kiosk learning TH/EN also passed. |
| Local restored DB `bms_kiosk_fixture_test_1207` at `127.0.0.1:5433` | Identity and tables verified before writes. `db kiosk` 11/11; `db restaurant-pos-db` 53/53; `db order-confirmation` 5/5; `db receipt-delivery` 7/7. |
| `cd apps/web && npm run gate` | Final run exit 0, 4,109 pure (4,103 pass, 6 skip, 0 fail), production build and TypeScript passed after the late-idle and native error fixes. |

## External gates and Go/No-Go

| Area | Status | Remaining evidence |
| --- | --- | --- |
| Restaurant Kiosk guest flow | VERIFIED(source/fixture), **No-Go live** | Target screen, real POS cashier/shift, restored DB sign-off, field recovery |
| Food/beverage Retail Kiosk guest flow | VERIFIED(source/fixture), **No-Go live** | Target screen, branch opt-in catalog, real POS cashier/shift and field recovery |
| Backend connection and POS review | VERIFIED(source/fixture), **No-Go live** | Connected outage/recovery trace, server ACK correlation, target tenant/branch |
| Desktop shell | VERIFIED(Windows Electron fixture), **No-Go live** | Signed installer, chosen OS lockdown and physical recovery |
| Android shell | VERIFIED(JVM/build), **No-Go live** | Connected instrumented tests, signed release, target MDM/lock task and process-death drill |
| Restaurant kitchen printer/KDS | BLOCKED(HARDWARE), **No-Go live** | Selected station/model/firmware, real accepted round ID, duplicate/timeout and owner sign-off |
| Android maintenance test printer | BLOCKED(HARDWARE), **No-Go live** | Target device, LAN/model/firmware, paper/Thai/QR scan and unknown-output recovery |
| POS receipt printer | BLOCKED(HARDWARE), **No-Go live** | Real settled bill/receipt ID, paper-out and reprint without another sale, Thai/QR and owner sign-off |

The previous recheck used a disposable restored database. This run independently verified
the named local fixture before writing DB tests. It does not certify production migration
state, deployment, signed packages or real printer output.
