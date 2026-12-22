# Kiosk full recheck — 2026-12-07

Ledger for [kiosk-full-recheck-prompt-th.md](../business/kiosk-full-recheck-prompt-th.md).
Branch `codex/kiosk-full-recheck-20261207` from `origin/develop` `90fd4643`.
Status values: `TODO` · `IN-PROGRESS` · `FIXED` · `VERIFIED` · `BLOCKED(reason)`.
This is source/test evidence only. Nothing was deployed, no migration touched a non-throwaway
database, no installer/APK was published and the QR self-checkout flag was not enabled.
Live-customer status stays **No-Go** per both pilot checklists.

## Environment

| Item | Value |
| --- | --- |
| Host | Windows 11, Node 22.23.5, Next 16.4.6 |
| Throwaway DB | `bms_kiosk_fixture_test_1207` on local `:5433`, cloned from `bms_recheck_1124_final`, then `10.140`–`10.156` applied one file at a time with `psql -1` (all OK) |
| Redis | not running locally — Redis-dependent paths verified by unit/contract tests only; a live restaurant page on the fixture server returned 503 from the menu API and showed "เชื่อมต่อไม่ได้" (fails closed) |
| Android | Codex supplied the installed Android Studio JDK and local SDK through process environment; Gradle unit tests, lint, app APK and test APK now build. Device/emulator and physical acceptance remain untested. |
| Playwright | Claude's initial checkout had no Playwright package. Codex installed it in a temporary directory outside the repository; no project dependency or lockfile changed. Starting a local `next start` server for the Playwright smokes was rejected by automatic approval review, so these browser smokes remain **BLOCKED(policy)**. |

## Baseline (before any fix)

| Command | Result |
| --- | --- |
| `node scripts/run-contract-tests.mjs pure kiosk` | exit 0 · 60/60 |
| `BMS_KIOSK_RESTORED_DB=1 … db kiosk` (fixture) | first run 1/5 (migrations not yet applied on clone); after applying `10.140`–`10.156`: exit 0 · 5/5 |
| `db restaurant-pos-db` (fixture) | exit 0 · 53/53 |
| `db order-confirmation` (fixture) | exit 0 · 5/5 |
| `apps/kiosk-desktop npm run lint` | exit 0 |
| `apps/kiosk-desktop npm test` | exit 0 · 12/12 |
| Android `:app:testDebugUnitTest` | BLOCKED(environment) |

## Final results (after fixes)

| Command | Result |
| --- | --- |
| `pure kiosk` | exit 0 · 69/69 |
| `pure restaurant` | exit 0 · 331/331 |
| `pure assistant` | exit 0 · 82/82 |
| `db kiosk` (fixture, includes new `retail-kiosk-db-contract` and the device-label test) | exit 0 · 11/11 |
| `db restaurant-pos-db` / `db order-confirmation` (fixture) | exit 0 · 53/53 · 5/5 |
| `apps/web` typecheck · `apps/mobile` typecheck | clean · clean |
| `apps/mobile` jest (kiosk panel, operations, restaurant commands) | 21/21 |
| Mobile shift close + kiosk panel jest | exit 0 · 8/8 (after #31) |
| Mobile GraphQL pure contract + learning-center pure contract | exit 0 · 34/34 · 15/15 (after #31) |
| `apps/web` typecheck · `apps/mobile` typecheck | exit 0 · exit 0 (after #31) |
| `apps/kiosk-desktop` lint · `npm test` · `test:integration` (6 Electron smokes) · `test:smoke` | exit 0 · 13/13 · exit 0 · exit 0 |
| `scripts/retail-kiosk-browser-smoke.mjs` (local `next dev --webpack`, synthetic API) | exit 0 · guest/admin/POS at 1440 and 390 px |
| `cd apps/web && npm run gate` | Claude's run before #31: exit 0; Codex run after GraphQL/i18n changes: exit 0 (`.test-output/kiosk-gate-codex-final.log`), 4,100 pure tests, 4,094 passed, 6 skipped; final Mobile logic was separately rechecked with Jest and typecheck. |
| Android Gradle tasks | exit 0 · unit tests 35/35, lintDebug, assembleDebug and assembleDebugAndroidTest (`.test-output/kiosk-android-codex.log`). `connectedDebugAndroidTest` not run: no device/emulator. |

Mutation checks (each new test shown red on the old code, then green):
retail replay compare, quote key order and missing sale-step confirmation (retail DB suite);
device-label JOIN replaced by `NULL` (device DB suite); Mobile per-request reason (jest);
Desktop acknowledgement reset, cross-origin frame and Ctrl+Alt+K (Electron recovery smoke).

## Flow table

| Flow | Scope | Status | Notes |
| --- | --- | --- | --- |
| R1 | URL issue/rotate/disable, 410 | VERIFIED | Rotation contract; malformed tokens now get 410 before any limiter bucket is charged (#9) |
| R2 | Device register, multi-device, bind, PIN | VERIFIED | Device DB suite 3/3; action allowlist before rate-limit key (#7); PIN re-lock audited (#8); Desktop Electron smokes |
| R3 | Customer menu/page | BLOCKED(policy browser smoke) | no-store menu (#12), English errors (#6), idle language reset (#27). Playwright restaurant smoke could not run because local server launch was rejected by automatic approval review. |
| R4 | Submit: open shift, idempotency, `10.156` fingerprint, Redis 503, `10.155` | VERIFIED | 429 keeps the saved key (#10), explicit codes (#11), empty device header (#13); restaurant DB suite. Redis 503 by contract only |
| R5 | Guest status polling, expiry | VERIFIED | Retail 24 h bound and DB-clock expiry (#5); contract + retail DB suite |
| R6 | Last-shift close pause, pending count unknown ≠ 0 | VERIFIED | Mobile Operations shows `?` on poll failure (#20). Shift close now reads the authoritative branch count and open-shift count through device GraphQL (#31); a failed read stays unknown. |
| R7 | POS accept/reject (Web/Desktop/Mobile) | VERIFIED | Verified device label (#16), UUID 400 (#17), legacy amount label (#18), Mobile per-request state (#19); restaurant-pos-db 53/53, jest |
| R8 | Kitchen round after accept | VERIFIED | Existing restaurant-pos-db coverage; no finding |
| R9 | Settlement/receipt/pickup queue | VERIFIED | Existing restaurant-pos-db coverage; no finding |
| R10 | Manager trace | VERIFIED | Existing contract; no finding |
| R11 | Attribution report | VERIFIED | Attribution DB 1/1; invariant wording corrected (#21) |
| R12 | Idle attract media `10.151` | BLOCKED(policy browser smoke) | Limiter 410 mapping on the attract route (#9); Playwright attract smoke could not run because local server launch was rejected. |
| R13 | QR self-checkout gate stays off | VERIFIED | Flag and `10.156` untouched |
| F1–F5 | Food/beverage counter pickup | VERIFIED | New `retail-kiosk-db-contract` 5/5 (#1–#4); retail browser smoke |
| S | Desktop + Android shells | VERIFIED (source/build) | Desktop VERIFIED (#22–#25). Android #28–#29 compiled with 35/35 unit tests and lint; physical device/MDM acceptance remains open. |
| D | Desktop installer releases `10.147` | VERIFIED | Summary metadata-only + rate limit (#26); release contract 7/7, release DB 1/1 |
| M | Mobile Restaurant Ops kiosk panel | VERIFIED | #18–#20; jest 21/21, typecheck |
| L | Learning center / manual / assistant | BLOCKED(policy browser smoke) | Assistant guide + BETA capability + 4 corpus questions (#30). Learning-center pure contract 15/15 verifies bilingual Kiosk guide and Flow; browser layout smoke could not run because local server launch was rejected. |
| X | Cross-cutting (tenant, RLS, auth, logs, realtime, readiness) | VERIFIED | RLS asserted in retail/device DB suites; no new column in `createOrderInTx()` (no readiness change needed) |

## Findings and fixes

| # | Flow | Severity | Before | Cause and file | Fix | Tests added | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | F | High | A genuine same-key retry got 409, so the guest's next tap created a duplicate proposal | JSONB reorders keys (`{qty,sku,size}`); replay compared raw JSON — `retailKiosk.ts` | `retailKioskReplayMatches()` compares parsed lines | policy + retail DB | VERIFIED |
| 2 | F | High | Staff accept always reported a price change | `quote()` spread line objects in a different key order than the stored fingerprint | Fixed key order `{sku,size,qty,…}` | retail DB | VERIFIED |
| 3 | F | High | Sale-step price confirmation followed by a cash mismatch left the proposal stuck | Confirmation was never persisted — `app/api/pos/retail-kiosk/route.ts` | `confirmRetailKioskSaleQuote()` with audit before `recordPosSale()` | boundary + retail DB | VERIFIED |
| 4 | F | Medium | ACCEPTED had no terminal non-sale state | No cancel path | `cancelAcceptedRetailKiosk()` under the sale lock, refused while a live bill exists | retail DB | VERIFIED |
| 5 | F | Medium | Unbounded pending requests; finished rows listed above open work; app-clock expiry; no expiry audit | `retailKiosk.ts` | Cap 100/30 min, open-first order, DB-clock expiry with `retail.kiosk.expire` audit, 24 h status bound | retail DB | VERIFIED |
| 6 | F | Low | English mode showed Thai server errors; cart stayed on a shared screen | `retail-kiosk/[token]/page.tsx` | Translated paused/unavailable text; 120 s idle reset (never mid-send) | retail browser smoke | VERIFIED |
| 7 | R2/F | Medium | Arbitrary `action` named a rate-limit bucket | Device routes | `retailKioskDeviceAction()` allowlist first; limiter 410 → 401 | policy contract | VERIFIED |
| 8 | R2 | Low | PIN re-lock after the first lock was not audited | `retailKioskDevices.ts`, `restaurantKioskDevices.ts` | Audit on every `failures >= PIN_MAX_FAILURES` | contract | VERIFIED |
| 9 | R1/R12 | Medium | Junk tokens drained the fleet-wide limiter | `restaurantKioskEdge.ts` | Token shape check returns 410 before charging any bucket; routes map 410 | restaurant contract | VERIFIED |
| 10 | R4 | High | A 429 dropped the saved request key, so a retry could duplicate | `kiosk/[token]/page.tsx` | 429 handled before `KioskRejectedError` | restaurant contract | VERIFIED |
| 11 | R4 | Medium | Device/replay failures were indistinguishable for shells | `restaurantKiosk.ts` + route | `KIOSK_DEVICE_UNAVAILABLE` (410), `IDEMPOTENCY_MISMATCH` (409, non-definite on Android) | contract + Android unit (35/35 across all Android suites) | VERIFIED (source/build) |
| 12 | R3 | Low | Menu GET cacheable | restaurant public route | `no-store` | contract | VERIFIED |
| 13 | R4 | Low | Empty device header treated as a credential | restaurant public route | `|| undefined` | contract | VERIFIED |
| 14 | X | Low | Several source-scanning tests sliced with an unchecked `indexOf` (vacuous on a missing anchor) | `restaurant-kiosk-contract.test.mts` | `between()` asserts both anchors | — | VERIFIED |
| 15 | X | Low | Release contract scanned comments | `kiosk-desktop-release-contract.test.mts` | Strip comments before matching | — | VERIFIED |
| 16 | R7 | Medium | POS inbox could not show which device sent a request | `listRestaurantKioskSubmissions` | LEFT JOIN device label; "unknown" for public URL/legacy | device DB (real query) + attribution contract | VERIFIED |
| 17 | R7 | Low | Malformed ids gave a DB 500 | `app/api/pos/restaurant/kiosk/route.ts` | UUID check → 400 | restaurant contract | VERIFIED |
| 18 | R7/M | Low | Legacy request amount showed ฿0 | Web + Mobile panels | "not recorded (older request)" | jest | VERIFIED |
| 19 | M | High | Mobile shared one table/reason for all pending requests; polling could submit one request's reason or table for another | `RestaurantKioskMobilePanel.tsx` | State keyed by request id | jest (red→green) | VERIFIED |
| 20 | R6/M | Medium | Failed kiosk poll showed 0 waiting | `OperationsScreen.tsx` | Shows `?` while the poll is failing | restaurant contract | VERIFIED |
| 21 | R11 | Low | Invariant said every aggregate rechecks `report.view` | `docs/agent-invariants.md` | Wording matches route (one auth, per-branch scope) | — | VERIFIED |
| 22 | S | High | POS review acknowledgement stayed ticked into the next stop | `kiosk-desktop/renderer/shell.js` | Reset on every state change and after success | Electron recovery smoke (red→green) | VERIFIED |
| 23 | S | Medium | Child frames could load any origin in the guest window | `main.mjs` only had `will-navigate` | `will-frame-navigate` + `guestFrameMayNavigate()` | unit + Electron smoke (red→green) | VERIFIED |
| 24 | S | Medium | Ctrl+Alt+K did nothing on local status screens (Windows); "Try again" did nothing while a review was pending | `main.mjs` | Shortcut on shell; retry opens the review form | Electron smoke (shortcut red→green); retry path by review | VERIFIED |
| 25 | S | Medium | A config written during a stale setup/mode change was on disk but not in memory | `main.mjs` activate/toggle | Apply after a committed write; send to POS review | lint + integration smokes | VERIFIED |
| 26 | D | Medium | Every Admin page load read and hashed the installer; no rate limit | `kioskDesktopReleases.ts`, summary route | Summary metadata-only; 60/10 min per admin; downloads still verify bytes | release contract | VERIFIED |
| 27 | R3/F | Low | Next guest inherited the previous guest's language | both customer pages | Idle reset returns to Thai | restaurant contract | VERIFIED |
| 28 | S | Medium | Android guest blocked `/graphql` but not the real `/api/graphql` or other APIs | `GuestNavigationPolicy.kt` | Only the bound public API and `/api/files/<id>` pass | `GuestNavigationPolicyTest` 4/4; Gradle build/lint | VERIFIED (source/build) |
| 29 | S | Low | Android restaurant guest said "Loading item options…" while sending | `RestaurantKioskGuest.kt` | "Sending request…" | Gradle build/lint | VERIFIED (source/build) |
| 30 | L | Low | Staff assistant had no restaurant kiosk entry | `assistantKnowledge` | Guide `restaurant.kiosk-setup`, BETA capability `restaurant.kiosk-self-order`, 4 corpus questions, registry test links | assistant suites | VERIFIED |
| 31 | R6/M | Medium | Mobile shift-close dialog omitted pending Kiosk requests, so staff could close the last shift without seeing the handoff | `ShiftScreen.tsx` had no Kiosk state; inbox list is bounded to 100 | Expose branch counts from existing `restaurantKioskState()` through device GraphQL; refresh on opening the close dialog; show count and last-shift pause, or an explicit unknown message if the refresh fails | `ShiftScreen.test.tsx` red→green (including stale data plus refresh failure), mobile GraphQL contract | VERIFIED |

## Residual risks and decisions needed

- **Rate-limit capacity under status polling** — per-branch and fleet buckets have not been
  load-tested with several devices polling; needs a load test or an owner decision on limits.
- **Revision snapshots** keep the hash of a revoked URL token and the proposal key. Low risk
  (hashes, tenant RLS); no change made.
- Android connected tests, target hardware, MDM and physical recovery are still unverified.
- **Playwright smokes** (restaurant customer, POS, admin, attract, Desktop visual, learning center) not run: automatic approval review rejected launching the local fixture server needed for them.
- **Desktop "Try again" on the minimize-unavailable screen** is verified by source review only.
- Restored production-like DB, signed installer, target hardware/MDM and physical acceptance
  remain open per the pilot checklists.

## Delivery status

- Source fixes are committed through `27dd66e6`; no new migration was added in this branch.
- Web, Mobile, Desktop and Android source checks listed above pass. The final kiosk pure run is
  69/69 and the final Mobile GraphQL contract is 34/34. The Android unit suite is 35/35.
- Browser layout checks remain blocked by automatic approval review of the local fixture-server
  launch. Connected Android tests remain blocked by the absence of an attached device or emulator.
- Go for branch review and further pilot validation; **No-Go for live customers** until the
  restored DB, signed installer, real POS/receipt/printer, target hardware/MDM and field recovery
  evidence in the pilot checklists is completed and signed by the owners.
