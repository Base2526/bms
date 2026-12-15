# Repository security and workflow recheck — 2026-12-15

This ledger records source evidence, reproducible checks, fixes and remaining
dependencies. It is not a penetration-test certificate or a production claim.
The branch was clean at `7bd5c60b5` before this pass. No production/staging
database, customer dump, live channel, deploy, flag switch or migration apply was
used.

## Surface and data-path inventory

| Surface | Authority/data path | Evidence examined in this pass | Limit |
| --- | --- | --- | --- |
| Admin/public Web, checkout and uploads | browser → guarded REST/GraphQL → `lib/bms` → Postgres/storage | Route inventory and pure contracts in Web gate; sampled GraphQL origin/body, auth/session, file and stored-HTML boundaries; production build and 85 browser fixtures | No authenticated live API/HTTPS proxy or real object-store test |
| POS Web/Mobile and desktop shell | device token + cashier PIN → POS adapter → shared money/stock service; desktop IPC stays a shell | Web POS browser fixtures, Mobile typecheck/Jest/lint, Desktop tests/lint and source boundary review | No real card terminal, drawer, printer, LAN or device pairing |
| Customer kiosks | bound public URL/device credential → proposal → staff/POS acceptance | Kiosk Desktop tests/lint, Android JVM tests/lint, Web kiosk browser fixtures | No signed release or target hardware/MDM evidence |
| AI/tools and integrations | channel signature/public intake → approved tool catalog → service; provider outbox after commit | Web pure contracts and AI/route source inventory | No live model, provider callback or real send |
| Realtime/WS and scheduler | authorized ticket → subscription-only WS; cron secret/slot claim → Web route | WS TypeScript build, shared Web contracts and dependency audit | No multi-instance live Redis/WS or cron deployment run |
| Retail Local | signed release/bootstrap → Go host agent → installed Web/DB | Go tests/vet/vuln scan and deployment-source review | No signed installer or installed-client pilot |
| Database/migrations | tenant transaction → `bms_app` + GUC → table policy/audit/outbox | `4.2`/`4.3`, tenant helper, latest migration inventory and policy-source search | **BLOCKED(full DB fixture)** for current-policy/grant and integration proof |

## Confirmed code defects and fixes

| Finding and evidence before change | Root-cause change | Retest |
| --- | --- | --- |
| `redisSession.ts` returned active on Redis errors or missing `jti`, and swallowed registry creation failure while issuing an admin cookie. The new outage test failed before the fix. | Admin registry create/check/revoke fail closed; login writes the registry before the success event/cookie. Logout returns 503 and retains the retriable cookie when revocation cannot be confirmed. | `security-runtime-boundaries` outage and logout tests pass. Redis availability now affects admin login/access by design. |
| `verifyAdminSession()` checked only the JWT, so server-rendered admin page gates could read data after logout even while API requests rejected the cookie. Platform/tenant page gates also queried role without checking the current `admin_session_version`. | Check the Redis revocation registry in the shared cookie verifier and use `refreshAdminIdentity()` for the page gates, matching API account/version checks. | The new page regressions prove revoked, missing-`jti` and invalidated-version tokens are denied; valid registered/current tokens pass. |
| `rateLimit.ts` used a process `Map` when Redis failed, multiplying the effective fleet limit by replica count. | Deny rate-limited requests while Redis is unavailable; remove the local counter and avoid logging the key. | `multi-instance-contract` outage test passes; live Redis counter tests skip without Redis. |
| Cloud production `ADMIN_COOKIE`/`USER_COOKIE` depended on `COOKIE_SECURE="true"`, and the admin logout/acting-tenant paths used inconsistent settings. | One `secureSessionCookie()` helper makes cloud production secure by default. Only explicit Retail Local HTTP (`BMS_DEPLOYMENT_MODE=retail-local`, `COOKIE_SECURE=0`) opts out. Login/logout/acting-tenant use it. | Production/cloud/local helper cases pass; Web production build passed. |
| Web `db.ts` supplied `localhost`/`appdb`/`app` when production DB env was absent. | Validate host/database/user/password at each DB entry point before connecting; keep build-time imports and development defaults. | Missing-env `query()` and `getClient()` reject in the pure test; Web production build passed. |
| Fish-dock late-cost browser flow intermittently opened an antd static `Modal.confirm` whose Confirm click dispatched but sent no commit request (first at conflict, then at replay). The standalone fixture passed, so this was not a backend rejection. | Replace the repeated static confirmation with a React-controlled modal in the page tree. Keep the same preview, explicit human confirmation, idempotency key and server authority. | Rebuilt fish-dock browser flow passed 3/3 isolated reruns and the full Web gate; desktop/mobile viewport checks included. |
| `ws@8.21.3` on the gateway and older `ws`/`cross-spawn`/parser/minifier versions in Mobile had registry advisories ([ws](https://github.com/advisories/GHSA-37g9-w4hg-h9qr), [cross-spawn](https://github.com/advisories/GHSA-ghv9-86vm-4v8m)); Desktop/Kiosk build tools had the critical `cross-spawn` advisory. | Upgrade compatible lockfile patches; gateway direct `ws` is now `8.23.2`. Go agent's local 1.27.4 stdlib scan had four called-symbol findings, so `go.mod` requests 1.27.5. | WS build and production-dependency audit 0; Mobile typecheck/lint and 537 Jest tests pass; Desktop 190 and Kiosk Desktop 14 tests pass; Go test/vet and `govulncheck` under 1.27.5 pass. |

## Confirmed design/configuration risks, not proven incidents

- **Legacy RLS/DB role:** `4.2` permits tenant rows to `bms_app` when
  `bms.tenant_id` is absent; 95 migration files contain the permissive expression
  historically. The current number of live permissive policies is unknown.
  Existing Compose initializes Postgres with `POSTGRES_USER`, which is typically
  the bootstrap superuser, and plain pool reads do not switch to `bms_app`.
  `beginTenantTx()` correctly sets role and tenant GUC for its writes, but RLS is
  not a universal backup for a missed tenant predicate. Tightening live policies
  and separating runtime login from schema owner need a complete disposable BMS
  restore and a query/grant/trigger compatibility run. No unsafe migration was
  guessed from an empty synthetic database.
- **Legacy plaintext secrets:** `decryptSecret()` still returns stored values
  without the `enc:` prefix. This code path is confirmed; whether any real row
  remains plaintext is unknown without an authorized DB audit. Rotation and
  re-encryption need operator-controlled data work, not a blind source-only
  change that could disable channels.
- **Non-admin user sessions:** Web/social/mobile login still issue seven-day
  `USER_COOKIE`/Bearer JWTs without a revocation id; user logout clears the
  browser cookie but cannot invalidate a copied token. Admin sessions now use
  the Redis registry, but extending it to user/Bearer clients requires a
  coordinated login, logout and mobile client migration. This pass did not
  silently invalidate existing user sessions or make cashier/device sessions
  depend on a new store. Treat a suspected stolen user token as an incident
  requiring credential/key rotation under the existing runbook.
- **SendGrid env alias:** the old server mailer accepted
  `NEXT_PUBLIC_SENDGRID_API_KEY`; Compose passed it to Web at runtime. No key was
  set in this checkout and the local client build did not contain that variable
  name, so an actual client leak was **not** demonstrated. The alias is removed
  from mailer and Cloud Compose. Before deploying this code, set the server-only
  `SENDGRID_API_KEY` and `SENDGRID_FROM_EMAIL`; rotate a key if its prior exposure
  is independently established.
- **Dependency residual:** Mobile's Metro build tool still brings
  [`image-size@1.2.1`](https://github.com/advisories/GHSA-5p2g-fcmc-qvqq)
  (high) and React Native SVG brings
  [`css-what@6.2.2`](https://github.com/advisories/GHSA-4x64-245j-54h4)
  (moderate; current app uses SVG primitives/QR, not selector parsing). The
  fixed `image-size` major changes Metro's required default-call API; forcing
  it through an override would break bundling. Desktop/Kiosk Electron packaging
  still brings [`tar@7.5.24`](https://github.com/advisories/GHSA-mpg7-vg3p-wc3m)
  (high) and moderate build-tool advisories; production
  dependency audits for those shells are 0. Keep release inputs trusted and
  re-evaluate vendor-compatible updates before packaging. No new installer was
  built or published here.

## Unverified dependencies

- **BLOCKED(full DB fixture):** local Docker Desktop Linux engine is unavailable.
  `npm run test:db`, current RLS/grant proof, migration rerun, and integrated
  customer → order → POS → stock/payment/refund/audit reconciliation did not run.
- **BLOCKED(external evidence):** live Redis outage/recovery across replicas,
  production HTTPS/cookie/proxy headers, providers, real email/LINE delivery,
  hardware, signed installers and customer pilots were not exercised.
- A source/fixture gate does not establish absence of exploitable flaws in
  every endpoint. No disruptive pentest was run.

## Verification commands and outcomes

The pre-change Web `cd apps/web; npm run gate` passed release inventory (867
files), typecheck, pure contracts, the 172-route build and browser fixtures
85/85. The first post-change gate found two stale test harness dependency mocks;
both were fixed and their narrow tests passed. The next gate passed typecheck,
4,283 pure tests (6 skipped, 0 failed), and the 172-route build. Its browser
run finished 83/85: fish-dock's second confirmation click produced no commit
request in the trace, while a standalone rerun passed 1/1; learning-center
timed out waiting for `networkidle` despite checking actual footer links later.
The learning-center script now waits for DOM content and those links, and its
standalone rerun passed 1/1. Another full browser run again exposed the
fish-dock Confirm event gap, this time on replay; its trace had no commit
request. The UI now uses a controlled confirmation modal. The rebuilt fish-dock
flow passed three standalone reruns and the final full Web gate passed
typecheck, 4,283 pure tests (6 skipped, 0 failed), a 172-route build and
85/85 fixture browser smokes with exit code 0. Neither earlier failure was
hidden as a green gate.

| Command | Result |
| --- | --- |
| `cd apps/web; npm run gate` (final rerun) | Exit 0; feature/inventory checks, typecheck, 4,283 pure pass / 6 skipped / 0 fail, 172-route build, 85/85 browser smokes |
| `node ../../scripts/run-contract-tests.mjs pure security-runtime-boundaries` (from `apps/web`) | Red 0/3 before fix; green 6/6 after fixes and page-gate additions |
| `node ../../scripts/run-browser-smokes.mjs --name fish-dock-browser-smoke --skip-build` | 3/3 isolated passes on rebuilt UI; full browser group 85/85 |
| `node ../../scripts/run-browser-smokes.mjs --name learning-center-browser-smoke --skip-build` | 1/1 after DOM/link readiness fix; full browser group 85/85 |
| `node ../../scripts/run-contract-tests.mjs pure multi-instance-contract` | 7 pass / 4 skipped (Redis/S3 unavailable), 0 fail |
| `node ../../scripts/run-contract-tests.mjs pure mailer-smtp-contract` | 11/11 pass |
| `cd apps/mobile; npm run typecheck; npm run lint; npm test -- --runInBand` | Typecheck/lint pass; 68 suites / 537 tests pass after lockfile update |
| `cd apps/desktop; npm test; npm run lint` | 190/190 tests and lint pass after lockfile update |
| `cd apps/kiosk-desktop; npm test; npm run lint` | 14/14 tests and lint pass after lockfile update |
| `cd apps/ws; npm run build; npm audit --omit=dev` | Build pass; 0 advisories after `ws` update |
| `cd apps/kiosk-android; :app:testDebugUnitTest :app:lintDebug` via local Gradle/JDK/SDK | 38 JVM tests, 0 failures; lint pass |
| `cd apps/kiosk-android; :app:assembleDebug :app:assembleDebugAndroidTest` | Both debug builds pass; no attached device for instrumentation |
| `cd apps/retail-local-agent; go test ./...; go vet ./...; govulncheck ./...` | Pass; no findings with Go 1.27.5 (1.27.4 had four called-symbol stdlib findings) |
| Go cross-builds: Linux amd64, Darwin amd64/arm64 | Pass; temporary output binaries removed, no signed release |
| `npm audit` | Web, WS, realtime and GraphQL core 0; Mobile residual 33 total (5 with `--omit=dev`); Desktop/Kiosk build tooling residual 12 each (0 with `--omit=dev`) |
