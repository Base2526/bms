# BMS feature log

## Full-system recheck hardening (no migration, 2026-11-24)

- Secrets and comparisons: marketplace HMACs and the Meta verify token use the constant-time helpers
  in `lib/bms/crypto.ts`, because a plain string compare leaks how many leading bytes matched. The
  cashier PIN for `/api/pos/{ar,shift-report,store-credit}` moved from the GET query string to the
  `x-pos-cashier-pin` header, so it no longer lands in proxy and access logs.
- Tenant boundaries: slip OCR loads the slip file by `id` and `tenant_id`, so a slip URL cannot read
  another shop's file. Stock adjustment and reorder points require access to the target branch
  (stock counts are not yet scoped this way). The emergency directory is Administrator-only like
  other shop settings, and the Pharmacy Lab needs `pharmacy.assessment.read`.
- Things that silently did nothing: four GraphQL type resolvers were defined but not listed in
  `rawResolvers`, so the Sales coupon mask never ran. antd static toasts and confirm dialogs render
  nothing on React 19 without the `unstableSetRender` hook. Redaction rewrote the default-tenant UUID,
  so those log rows were dropped. Each now has a contract that fails when the wiring disappears.
- Public error text goes through `publicErrorMessage`, which hides Postgres, syscall and runtime
  detail; the SQL console refuses server-access function families and discards a pooled session after
  use. Mail-log HTML previews are sandboxed, and Inbox share cards are built only from the shop's own
  messages, so a customer cannot plant a link that looks like a shop card.
- Remaining risks (stock-count branch scope, idempotency keys on some stock/points mutations,
  post-commit audits, legacy public Inbox files, hardware and providers) are listed in the
  [recheck ledger](architecture/system-recheck-2026-11-24.md) and are not verified in production.

## Release recheck and Thai report PDF (no migration, 2026-11-17)

- The release registry still covers 88 known code capabilities rather than every BMS workflow.
  Direct workflow test-link debt fell from 6 to 2; marketplace settings and carrier integrations
  remain unlinked until provider contracts can be verified. The local evidence and remaining gates
  are recorded in [the full-feature recheck](architecture/full-feature-recheck-2026-11-17.md).
- General generated-report PDFs now embed the existing OFL Sarabun font, preserve Thai text through
  PDFKit's Sara Am shaping with NFKD-equivalent extraction, and include rows beyond the old silent
  200-row cutoff. Reports over 10,000 rows fail explicitly with an XLSX/CSV alternative. VAT and
  stock-ledger PDFs remain unavailable until their statutory table layout is complete.

## Operational boundaries and log triage (no migration, 2026-11-16)

- GraphQL client/auth rejection codes are recorded as warnings in both resolver and Apollo log
  paths. Empty or malformed JSON at `/api/graphql` returns `400 BAD_REQUEST`; a nullable database
  username and a post without an author no longer turn a read into a server error. The daily log
  collector selects `level=error` rather than treating every `status=error` row as a server fault.
  See the [log runbook](architecture/logging-and-triage.md) for audit scope and limits.
- Bare order-pay adapters refuse to move an order to `PAID` without a confirmed payment. Staff use
  the Payment review flow; cancellation and whole-order return require confirmation and branch
  access, with actor audit inside the stock transaction. Order list reads batch selected child
  fields. See [order](business/order.md), [payment](business/payment.md), and
  [API](architecture/api.md).
- Signed inbound routes now bound streamed bodies and reject malformed UTF-8/JSON before an event
  claim; LINE media downloads are size bounded. Browser/OS notifications show generic text on lock
  screens while authenticated in-app views retain operational context. See
  [integration notes](integrations/line.md) and [Inbox](manual/inbox.md).
- Fish intake and owner views distinguish reviewed receipt cost, inventory valuation and the
  separate two-decimal per-gram selling price; arbitrary per-kg rates are not yet sale-ready across
  channels. See [inventory](business/inventory.md).
- Verification on 2026-11-16: web `npm run gate` passed (3,795 pass, 10 skip), mobile typecheck and
  Jest passed (473/473). The DB runner on `bms_realtime_test` passed 911, skipped 20 and reported
  eight name/port guards; those eight passed separately on their required disposable databases.
  These are local tests, not production deployment or authenticated admin-browser verification.

## Verified shop owner role (`10.121`, 2026-11-14)

Both email-verified and social `/shop-signup` now create the first shop user as its
Administrator. This matches tenant settings and RBAC ownership. Migration `10.121`
repairs only proven email-signup owners still on Manager when their shop has no
Administrator and no later user-update audit; other Managers remain unchanged.
Repair and audit are atomic, sessions are invalidated, and rerunning the migration
does not promote anyone twice. Earlier social signups have no equivalent verified
pending-email record and require individual review before any role change.
The ordered `10.121` file now applies a two-minute statement timeout only inside its
transaction, so sequential migration runs can complete on a database with a shorter
session limit. Retail Local accepts the exact old checksum where `10.121` was already
applied. `10.128` (2026-11-16) repeats the same repair idempotently after `10.121`.

## Inbox AI reply delivery status and media handoff (no migration, 2026-11-09)

- LINE/Meta AI replies are now saved `PENDING` and become `SENT` or `FAILED` only after the channel
  call, so the Inbox never shows a delivery outcome before one exists. A later `DELIVERED`/`READ`
  status is not downgraded when the send result is recorded.
- "ส่งใหม่" (`bmsRetryMessage`, `inbox.reply`) is server-gated to `FAILED` push messages and holds the
  row lock through the provider call; a second click or a stale screen gets `NOT_RETRYABLE` instead
  of a duplicate resend.
- Channel-health telemetry runs best-effort after the provider accepted the message. A health-table
  failure can no longer relabel an accepted reply `FAILED` and invite staff to send it twice.
- Meta messages carrying an attachment — even with a text caption — go to Inbox for staff without the
  text-only AI pipeline, because the model cannot see the image/file and must not answer as if it had.
- Evidence: `inbox-ai-reply-delivery-contract` plus updated webhook/worker contracts (pure). No live
  channel run is recorded for this change.

## Pharmacy protocol and licence hardening (`10.111`, 2026-11-09)

- The Administrator licence form (`/admin/pharmacy-protocols/licenses`) previously issued a plain
  `UPDATE users` and audited separately. It now calls the narrow `10.111` SECURITY DEFINER helper,
  which re-checks the transaction tenant and a same-tenant Administrator actor in the database and
  commits with the audit; `bms_app` still gets no general UPDATE on licence columns.
- `bmsSetPharmacistLicense` requires `confirmed: true` and the page asks the operator to confirm the
  exact person and new state, because granting a licence flag unlocks clinical approvals.
- `bmsPharmacyLicenseCandidates(search)` is bounded (≤ 100-character search, ≤ 50 rows) instead of
  returning every user of the shop.
- Protocol draft/submit/review/enable writes audit in the same tenant transaction; review holds the
  `10.47` licence-row lock through commit so a concurrent revocation cannot slip between check and
  commit, and concurrent enables of two versions of one protocol are serialized.
- The licence flag is shop-recorded evidence, not an external registry check. Evidence:
  `pharmacy-protocol-write-contract` (pure); no DB contract for `10.111` yet.

## Super Admin tag on admin users (no migration, 2026-11-08)

- The role column showed only the shop role, so a platform administrator looked like an ordinary
  Administrator. `/admin/users` now shows a purple "Super Admin" tag before the shop role when
  `users.is_platform_admin` is true (desktop table and mobile cards). Display only; RBAC unchanged.

## Bank reconciliation phases 1–6 (`10.110`, 2026-11-07)

- Built as an evidence sidecar, not a ledger: five new tenant tables and no trigger or constraint on
  existing payment/AR/expense/refund/delivery/tax/stock tables, so a reconciliation bug cannot move
  money or rewrite a source document.
- Imported dates, amounts, fingerprints, account identity and the source file are immutable to the
  app role (UPDATE granted on workflow columns only). Bank tables and their revision tables deny
  access when the tenant GUC is unset, stricter than the shared revision helper's default.
- Candidates are deterministic (exact amount/date ranked highest) and only a reviewer with
  `bank_reconciliation.review` creates a link, bound to the source fingerprint; a changed source
  becomes stale instead of silently staying matched. No AI and no automatic confirmation.
- Import, review and month close are separate permissions because each is a different
  financial-control boundary; `10.110` seeds all four only to Manager.
- Statement files are private and served only by the dedicated route; `/api/files/[id]` refuses
  them so the generic sequential-id route cannot bypass `bank_reconciliation.view`.
- Full account numbers are never stored (last four + HMAC fingerprint). Open Banking reports
  `NOT_CONFIGURED` rather than simulating a provider. Defaults off behind server and public flags;
  evidence is a pure contract only — no DB contract or pilot is recorded.

## File, chat and GraphQL request hardening; Retail Local installer purge (`10.109`, 2026-11-07)

- Tenant equality alone does not authorize one user to list or change another user's personal file,
  so `10.109` adds `files.owner_user_id`; the settings panel lists only the caller's unreferenced
  files and the global inventory (REST and GraphQL) is platform-admin only.
- Chat image/audio is backfilled private and streaming checks current membership, so a former member
  loses access even if they own the file. Chat send/list/manage resolvers check membership, reply
  ownership and recipients; DM creation is serialized with an advisory lock.
- Files that have dedicated routes (clinical/operation evidence, support bundles, release assets,
  bank statements) and identifiable legacy key/config/script/installer artifacts always 404 on the
  generic route, so it can never be an alternate path around narrower checks.
- `/api/graphql` enables CSRF prevention, refuses cross-origin browser POSTs, bounds request bodies
  and uploads, and rejects over-deep/over-wide/alias-heavy operations before resolvers run.
  `authorizeAdminRoute()` now re-reads identity and revocation like the GraphQL context and honours
  drill-down only for a database-verified platform admin.
- Platform admins can purge the stored installer of a `hidden`, non-`latest` Retail Local release
  (typed confirmation, same-origin, audited, tombstone kept). Purge is a separate action so that
  generic file deletion never becomes a release-purge path. Evidence: pure contracts plus
  `retail-local-release-purge-db-contract`; no DB contract for the `10.109` backfill.

## Admin knowledge search and synced profile identity (no migration, 2026-11-06)

- The header search now sends an admin session to `/admin/search`, a deterministic page over the
  capability/guide catalog that never calls the AI assistant; other visitors go to `/learn`.
  Browser search history is kept per admin account and bounded to ten terms.
- Display name, username and avatar are re-read from Postgres on each admin request instead of being
  trusted from the JWT, so a profile change reaches the sidebar/header without signing in again.
- Evidence: `header-search-contract`, `user-admin-contract`, two browser smokes.

## Pet-supply setup and Product Policy recheck (no migration, 2026-11-06)

- Product price and cost now reject sub-satang values. `bms_products.price` is `NUMERIC(12,2)`, so
  Postgres would otherwise round silently; for gram-priced weighed goods this means per-kilogram
  prices move in 10-baht steps, which the guides now state.
- Starter catalog pet food/litter ship as one size each, because the starter price is shared across
  variants; FEFO comes from a real product policy, not the shop preset.
- Product Policy draft/submit/review writes audit in the same tenant transaction and review uses the
  `10.47` licence lock; a failed audit or revoked licence rolls the policy change back.

## Public feature search (no migration, 2026-11-06)

- `/features` lets a prospect describe a need and returns one reviewed presales answer with its
  limits. No match says "no verified answer yet" rather than "not supported", and partially matched
  multi-topic questions are not summarized as fully supported.
- Pricing questions point to the current Cloud packages, and Retail Local pricing to the team,
  instead of quoting stale knowledge-base prices. It searches product knowledge only, never shop
  data, and the LINE button opens a conversation without creating a callback task.

## Lot identity through branch transfers — rollout status (`10.107`, 2026-11-02 – 2026-11-05)

- **WIP for rollout; committed and clone-DB verified, production deployment unverified.** Do not
  describe lot transfers as available on a target database before confirming `10.107` there.
- Transfers previously moved totals only, so a central kitchen's output lots or PO lots with expiry
  lost their identity at the destination. SEND now allocates usable FEFO lots and RECEIVE recreates
  the same lot number/expiry, keeping a recall path from source to destination lot.
- Because the current transfer code reads `bms_stock_transfer_item_lots`, `10.107` is declared in
  schema readiness: deploying the code without it breaks transfers.

## Stock integrity for purchase receiving, counts and lots (no migration, 2026-11-05)

- Staff PO receipts accept an `idempotencyKey` in the existing `9.88` ledger so an unknown network
  result can be retried without receiving stock twice; a committed receipt replays before branch
  availability is re-checked, so disabling a branch cannot misreport a receipt that already moved stock.
- Tracked products require lot/expiry even on the first receipt into an empty branch, and quantities
  must be JSON integers — booleans, arrays and numeric strings are refused rather than converted into
  physical units.
- Counts require an explicit non-negative integer: a missing quantity is not zero and fractions are
  not truncated. Back-office full returns that cannot reconcile lot evidence roll back with
  `STOCK_REVIEW_REQUIRED`.
- Native Mobile gained PO receiving with one immutable pending receipt in secure storage; desktop
  gained unpair and window-lifecycle handling. Evidence: `stock-integrity-contract`,
  `stock-integrity-db-contract` and eight DB suites on a restored disposable database
  ([inventory.md](business/inventory.md)); the desktop README records 116 Node tests and a Windows
  Electron smoke for the 2026-11-05 recheck. No mobile device run is recorded.

## Retail Local pilot rounds 6–7 (no migration, 2026-11-02 – 2026-11-05)

- `0.2.14-pilot.6` / `pilot.7` release preparation. The Linux Managed Runtime release script now
  derives `schemaVersion` from the newest migration file instead of a hard-coded `10.36`, so a
  release cannot advertise a stale schema.
- Platform admins can delete one published Managed Runtime version/target to reclaim disk; it takes
  the publish lock, refuses non-directory/symlinked paths and keeps sibling targets. Installers
  pinned to that URL may fail, so a set that current installers or downloads still need must not be
  deleted. The commit records that the
  admin page was not browser-checked. Retail Local remains a technical pilot, not GA.

## Mobile QR pairing (no migration, 2026-11-03)

- `/admin/pos-devices` shows the newly issued credential plus an HTTPS origin as a locally generated
  QR; Device Settings scans, verifies and saves it. HTTP/loopback origins are not advertised to phones.
- Token issuance now commits the hash and its credential-free audit in one transaction, so a failed
  audit rolls the rotation back. Closing the QR does not revoke the token; reissuing does.
- Sale/stock scanners refuse pairing QRs and device tokens before SKU lookup, and replacing an
  existing credential needs confirmation while pending offline cash still blocks it.

## Mobile iOS/Android audit and desktop pairing store (no migration, 2026-11-03)

- A code and automated-test audit, not device certification: iOS link forwarding, Metro on port
  8082, sequence/staleness fixes in pairing, health and realtime state, retry-key handling and
  server-backed sale-history search. Android release builds stay unsigned without the external upload
  key instead of silently using the debug key. No iOS native build was run (Windows host).
- Desktop pairing persistence moved to a serialized pairing store; an unreadable record opens a
  recovery screen instead of first-run setup.

## Retail Local consented leads and PDPA erasure (`10.105`–`10.106`, 2026-10-30)

- The `/retail-local` contact form is optional, consent-gated (unchecked by default) and rate-limited;
  the public role can only call `bms_submit_retail_local_lead()`, which returns no id or PII.
- Lead capture is Cloud-only: on a shop's own install the endpoint answers 404, because a lead stored
  in the shop's database never reaches BMS while telling the visitor it was received.
- Erasure needed its own migration because the trigger froze contact fields and every edit copied them
  into revision snapshots. `10.106` clears contact fields and all snapshots, records actor/time and
  freezes the row; re-running `10.105` alone would restore the old trigger, so re-apply `10.106`.
- The linked privacy policy does not yet describe these leads; legal review is required before
  collecting them in production.

## Meta inbox enrichment and channel profile sync (`10.108`, 2026-10-30 – 2026-11-02)

- Builds on the `10.104` durable Facebook/Instagram inbound queue (2026-10-29). `10.108` adds a
  bounded `event_meta` for reply targets, quick replies and ad referrals; the raw signed payload is
  never stored. It was renumbered from a duplicate `10.106` (the lead-erasure file kept that number);
  the change is `ADD COLUMN IF NOT EXISTS`, so applying `10.108` where the old file already ran is
  harmless.
- Business Suite echoes become outbound timeline rows that never enter AI; delivery/read webhooks
  advance outbound status to `DELIVERED`/`READ`.
- Facebook and LINE display profiles are cached on the identity after the message is persisted and
  refreshed by the `channel-profile-sync` cron (20 per channel per run). A profile failure never
  rejects the webhook, hides the message or fails the reply, and Inbox never calls the provider.

## Customer-display branding and shop-owned payment QR (2026-10-25)

- Store branding now includes an optional uploaded customer-display welcome background. The image
  is decoded and normalized to a bounded WebP, remains tenant-owned, and is rendered with a dark
  overlay only while the customer display is idle; all cart/payment/QR/completion states retain the
  solid background for legibility.
- Store Settings now lets the owner choose a PNG, JPEG or WebP image of a reusable, amount-free
  merchant QR issued by the bank/payment provider. The browser decodes the image locally and saves
  only the existing bounded QR payload; the source image is neither uploaded nor retained.
- Amount-free bank QR payloads using initiation method 12 are accepted as reusable bases alongside
  method 11. This covers bank-generated account QRs such as Krungthai while continuing to reject
  any QR that already embeds a transaction amount.
- PromptPay rows no longer show the unrelated bank-account-number field, label the accepted
  PromptPay identifiers explicitly, and render the decoded QR preview before the profile is saved.
  The raw payload is kept in a hidden form field because it embeds the receiving identifier; owners
  instead see decoded/missing status and explicit replace/remove controls.
- Each receiving account is now a separate labelled card with a readable delete action, responsive
  fields, and a searchable bank picker whose menu shows the full localized bank name and code.
  PromptPay and QR guidance is placed next to the field or action it explains.
- The POS continues to use the configured payment payload as authority: choosing QR displays it on
  `/pos/display` as a new Dynamic PromptPay QR with the QR tender amount embedded, including only
  the QR portion of a split payment. BMS validates the provider base and recipient, changes only the
  initiation method and amount, and recomputes CRC; a PromptPay ID alone is still never converted
  into receiving authority.
- The in-app cashier manual now documents where to configure the QR and what the second customer
  screen shows in Thai and English.
- Desktop POS can open the live customer display as a temporary framed window on the cashier monitor
  for one-screen testing. It does not persist or replace the existing off/automatic/selected
  second-monitor configuration; a real customer display still requires a non-cashier monitor.
- QR checkout no longer requires a cashier or customer to type a transaction reference. The field
  remains available as optional evidence and the cashier must still verify the actual incoming
  payment before confirming. Card, bank-transfer, wallet and non-cash refund references remain
  required.

## Freemium handoff: paused before live E2E / pilot (2026-10-16)

- User is switching to other features. Implementation and local restored-dump rehearsal are done
  within the verified scope below; this is **not** a completed pilot or production release.
- Seven-step status: 1 Free/order-limit changes, 2 finite Business AI, 3 central entitlements,
  and 4 capacity limits are implemented. Step 5 pilot has not started. Step 6 conversion/AI-cost
  instrumentation is implemented but real pilot evidence has not been collected. Step 7 recurring
  billing remains intentionally deferred until after pilot evaluation.
- Remaining: live browser/device E2E against the isolated backend; sandbox integration checks for
  the pilot's enabled channels/providers; pilot cohort, success/stop criteria and rollback plan;
  then explicitly authorized pilot execution and measurement. No production action is authorized.
- Resume from [Freemium remaining work and resume checkpoint](architecture/freemium-rehearsal.md#remaining-work-and-resume-checkpoint).
  Start with environment/code-drift checks and isolated live E2E, not a blind migration replay.
  Existing rehearsal containers are stopped; original dump and local test volumes are retained.
- This entry records status only: no application, database, container or deployment was changed.

## Freemium restored-dump rehearsal (2026-10-16)

- Restored the user-provided PostgreSQL 16.11 archive into a new local isolated instance, keeping
  ownership/ACLs and the original dump immutable. Role membership's original `GRANTED BY app`
  failed; the local bootstrap admin restored the same effective membership/options. This changes
  only the test-cluster grantor, not application permissions. Both tested PG patch versions showed
  the same restore issue. See [evidence and limitations](architecture/freemium-rehearsal.md).
- Before/after/rerun comparison: all 348 checked existing public-table fingerprints match; all
  29 existing shops retain legacy feature and capacity access. Only intended package metadata and
  baseline evidence were added. Existing schema ownership, RLS/grants, functions and triggers are
  unchanged. Business's effective transition is 2026-11-01 00:00 Bangkok; reruns keep that deadline.
- Original-data comparisons stay on the pristine restored DB; write tests use separate restored
  copies and fake shops. Workflow tests: 7 passed / 2 intentionally skipped before 10.75; 9 passed
  after. AI platform authority/concurrency tests: 5 passed before and 5 after. A further migration
  rerun with newer version-2 fixture shops preserves their policy versions.
- Added an opt-in restored-schema suite and expanded the read-only fingerprint script from selected
  core tables to all public tables except plans/events. Fixed a fixture to supply the branch required
  by the real order schema. No application or migration SQL fix was necessary for these checks.
- Web typecheck, DB-verification typecheck and full pure suite passed (2,873 passed / 2 skipped).
  No production access/deployment, real-shop pilot, outbound customer delivery or AI inference.
  These targeted service tests do not replace live browser/device and external-integration smokes.

## Freemium offline hardening (2026-10-16)

- Zero-provider-call events no longer turn unknown AI cost into a misleading zero; groups with no
  attempts still report zero. Added a DB-free regression and extended the future PostgreSQL fixture.
- Best-effort package telemetry bounds statement/lock waits (1 s / 250 ms, preserving stricter
  caller settings); restores settings on success or savepoint rollback. Plan audit remains atomic.
- Added the [restored-dump rehearsal runbook](architecture/freemium-rehearsal.md) and read-only
  fingerprint/ACL/trigger snapshot script. The script refuses other database names and restricted
  snapshot roles; repeatable read covers every tenant consistently. No existing migration rewritten.
- Offline verification: `npm run gate` passed: Web typecheck, 2,873 pure tests (2 skipped), and
  production build. Build still prints unavailable localhost:5432 warnings while collecting the
  operations-schedule page, then exits 0. The SQL-source guard test does not execute PostgreSQL.
  No DB test, migration, browser smoke, real-shop pilot or production
  deployment was run in this follow-up; restored-dump verification remains a deployment prerequisite.

## Central entitlements, capacity and package pilot metrics (`10.75`, 2026-10-16)

- `entitlements.ts` now owns the package catalogue/effective AI allowance, product/staff admission,
  feature access and branch/POS-device/channel registration limits. Existing plans/featureAccess
  imports remain compatible re-exports; RBAC and AI usage accounting remain independent.
- New-shop matrix: Free 1/1/1, Pro 1/3/3, Business 5/10/unlimited. Count registered rows, including
  disabled ones. Admission uses the tenant lock and the same resource transaction; simultaneous
  requests cannot overrun capacity. Editing/re-enabling existing identities and normal operations
  remain available after downgrade. Existing shops and Retail Local retain unlimited capacity in
  these three categories, independently of 10.74's feature grandfathering. Reruns preserve cutoffs.
- Channel credential saves now use tenant transactions and atomic audit. No quota gate is added to
  sales, pairing, credential refresh, webhooks, cron deliveries or existing Retention work.
- Append-only `bms_package_events` captures rollout baselines, verified signup cohorts and plan
  transitions. Telemetry failures preserve business outcomes; authoritative plan audits retain
  from/to evidence for conversion fallback. Repeated upgrades count a shop once. Missing signup
  cohorts are exposed as untracked. No historic payments or conversions are invented.
- Billing/public plans show capacities. Platform Tenants shows 30-day cohort conversion and nullable
  AI attribution by shop/shared/BYOK, with unpriced calls explicit; never payment revenue, total
  operating cost or a falsely precise provider split across multi-provider attempts.
- Verified: 2,866 pure tests passed (2 skipped), 28 dedicated PostgreSQL tests, Web and Mobile
  typechecks, production build, and both
  mocked-API browser scripts in Thai/English at 1440px/390px (Billing, public plans, manual, Tenants,
  report access and Retention continuity). Screenshots inspected. Build emits existing unavailable
  default-DB warnings while collecting operations-schedule data, but completes successfully.
- No production, real-shop pilot, provider calls or recurring billing. DB suites use isolated
  synthetic schemas: a restored-dump rehearsal is still required before production deployment.

## Freemium phase 1–2 review hardening (2026-10-16)

- AI grant reads now occur under a tenant lock inside the accounting transaction, preventing a
  concurrent downgrade from being overwritten by stale allowances in all six grant-writing paths.
- Starter Catalog can no longer add editable products beyond the Cloud quota; reject the complete
  batch before creating rows. Preserve existing products/runs and update-only imports. Retail Local
  product admission and import previews explicitly bypass Cloud caps, like staff admission.
- Plan changes and their actor audit now commit/roll back together through `beginTenantTx`.
  Platform-admin authority, legacy feature version and existing-work policy remain unchanged.
- Digest reads now require report.view; changing schedules/recipients and test sends require
  report.email, matching the existing report-export policy. Grandfathered feature access does not
  override staff permissions. Administrator and previously granted Manager permissions stay intact;
  custom roles without report.email are read-only. Existing cron deliveries continue unchanged.
- No additional migration, provider call or deployment introduced.
- Verified on final code: 2,864 pure tests passed (2 skipped), 20 dedicated PostgreSQL freemium
  tests passed, Web typecheck and production build passed, and both mocked-API browser smokes
  passed in Thai/English at 1440px/390px, including digest read-only/no-permission states.
  Screenshots inspected. Build still reports unavailable default-DB page-data warnings; no full
  restored-schema accounting suite, real channel delivery or production rollout is claimed.

## Cloud freemium phase two (`10.74`, 2026-10-16)

- New shops need Pro+ for scheduled reports and Business for new Retention analyses. Core POS,
  CRM, stock, payment, tax, ordinary reports and export remain unchanged. Existing RBAC still applies.
- Existing shops permanently retain both features using tenant `feature_policy_version=1`;
  migration atomically changes the insertion default to 2 and is safe to rerun without granting
  new shops legacy access. No usage-history inference and no expiry. Future features are not
  implicitly included. This does not waive phase-one capacity/AI quotas; Retail Local is separate.
- Service-side checks serialize admission with plan changes. Even disabled schedule creation
  needs entitlement. Existing schedules can still be edited, enabled, tested and delivered after
  downgrade; existing Retention cases remain readable/actionable. An explicit existing-only
  refresh reconciles conversions/expiry without new recommendations or case generation.
- Settings, Retention, Billing, public packages and the manual explain rights in Thai/English.
  Public package features and private effective access are separate GraphQL fields; the latter
  takes no caller tenant or plan. Configuration/generation audit writes now share tenant transactions.
- Deploy all compatible app instances before migration; before migration access remains legacy.
  Do not drop/recreate the version column on rollback. No production migration/deployment,
  provider delivery or full restored-database replay has been performed.
- Verified: production build (page-data collection warns about the unavailable default local DB),
  Web/Mobile TypeScript, full pure suite 2,860 passed / 2 skipped / 0 failed, and 11 isolated
  PostgreSQL checks across phases 1–2. Mocked-API browser smokes pass in Thai/English at
  1440px/390px for Settings/Retention (locked, legacy, existing-work, paid), Billing, Landing,
  Manual and Assistant. Screenshots inspected; no real delivery or subscription payment tested.

## Cloud freemium phase one (`10.73`, 2026-10-16)

- Free/Pro/Business: 100/unlimited/unlimited SKUs, 2/5/20 users including owner,
  unlimited orders, unchanged THB 0/599/1,990 prices. Existing over-limit rows remain usable.
- Business moves to 5,000 AI points at the first Bangkok month boundary after migration;
  schedule-aware plan reads keep the old allowance until then and expose the pending change.
  Rerunning the migration does not postpone the effective date or reset usage.
- Landing/Billing show the scheduled date in Thai/English. Unsupported channel quota claims are
  removed; channel usage remains visible. Retail Local bypasses the new cloud user cap.
- No new branch/device/channel gates, paid modules, report limits, trial or subscription checkout.
  Deploy the schedule-aware application before migration. Application rollback needs the raw
  Business AI columns restored first; see migration notes.
- Accounting resolves the allowance and Bangkok ledger month at the same captured instant,
  including a plan query that crosses the month boundary.
- Verified: Web/Mobile TypeScript, production build, 2,853 pure tests (2 skipped, 0 failed),
  4 temporary-table PostgreSQL migration/service checks, and mocked-API browser smoke in
  Thai/English at 1440px/390px (Landing, Billing, Manual and Assistant).
  Build completed with missing-default-DB warnings during page-data collection; no live provider,
  payment, full accounting DB suite or production deployment is claimed for this change.

Detailed implementation notes for features already built, moved out of `CLAUDE.md` so that file
stays small enough to load into every session. Nothing here is a rule — for rules see
[../AGENTS.md](../AGENTS.md); for the current build status see
[architecture/system.md](architecture/system.md).

Entries are historical: each records what a change did and why at the time it landed. Counts, file
lists, and "not yet applied" notes are snapshots — verify against the code before relying on them.

---

## Reviewed customer merges and signed web-chat sessions (no migration, 2026-10-13)

- Customers, the assistant page and the global Drawer share one review dialog.
  `bmsMergeCustomers` now requires a ten-minute signed preview bound to tenant, actor, direction and
  snapshot, a reason, a verification method, a short internal evidence reference and explicit
  confirmation. It is a staff attestation, not OTP verification. The merge re-reads the snapshot in a
  serializable transaction and writes `customer.merge` before commit; there is no automatic unmerge.
- The public web-chat `sessionId` is now an opaque signed bearer token (30 days, bound to the URL's
  tenant). Unsigned legacy ids start a fresh visitor with `sessionReset: true`; history is retained
  but cannot be claimed with an unsigned id.

## SMTP relay mail provider (`10.59`, 2026-10-13)

- `lib/mailer.ts` gains `MAIL_PROVIDER=smtp`, a generic SMTP relay (Resend, Amazon SES, Postmark,
  Brevo, Mailgun) configured by `SMTP_HOST/PORT/USER/PASS` and `MAIL_FROM`. Ports 465/2465 use SSL;
  every other port requires STARTTLS. SendGrid reads `SENDGRID_API_KEY` first and falls back to the
  old `NEXT_PUBLIC_SENDGRID_*` names, so production does not have to rename anything yet.
- A shop reply-to address (`bms_store_profile.contact_email`) passes through `normalizeReplyTo()`
  (one address only; an invalid value is dropped rather than failing the send) and is wired into
  receipts and order-status mail. Tax-request and digest mail are not wired yet.
- `10.59` widens the `bms_mail_log.provider` CHECK to accept `smtp`. Without it mail still sends but
  `recordMailLog()` swallows the CHECK violation, so `/admin/mail-log` silently shows no SMTP mail.
  It is deliberately absent from schema readiness because missing it does not break code paths.
- Not yet verified: the migration has not been applied or run against any database, no real send
  through Resend has been made, and there is no bounce/complaint webhook.

## Tax invoice PDF email outbox (`10.58`, 2026-10-12 – 2026-10-13)

- Cloud tax-invoice requests now require a buyer contact email. When staff issue the full invoice
  from a request they can confirm sending a PDF copy; the invoice and the first
  `bms_tax_request_emails` row commit in one transaction, and delivery runs after commit through the
  existing mail provider. Issued requests also offer a reviewed resend guarded by a stable action key
  and the latest-email id, so duplicate clicks do not enqueue another message.
- The guarded `tax-invoice-requests/send-pending` cron recovers queued jobs; cancellation is
  checked at enqueue, claim and again after rendering. A failed email never undoes issuance, and
  uncertain or interrupted attempts need an explicit manual retry with a duplicate warning.
- Follow-up fix (2026-10-13): the bundled server renderer looked for PDFKit's default Helvetica AFM
  file, which the bundle does not contain, so every send failed as `PDF_FAILED`. The embedded Sarabun
  font is now passed to the PDFKit constructor, and `tax-invoice-pdf-bundle-contract` bundles the
  renderer with Next's webpack and asserts the Thai font is embedded. The admin list shows a safe,
  localized failure reason instead of raw provider errors.
- The PDF is a copy, not an e-Tax submission; provider acceptance is not proof of inbox delivery.
  Verified with contracts and a mocked-API browser smoke (`tax-request-email-browser-smoke.mjs`);
  no send through a real mail provider is recorded.

## Homepage app download links (`10.57`, 2026-10-12)

- A platform-owned singleton (`bms_app_download_settings`) holds Android and App Store URLs shown on
  the public homepage. Only platform administrators edit them at `/admin/app-downloads`; the write
  service rechecks that authority, validates both URLs before writing either (explicit `https://`, no
  credentials/control characters/backslashes, ≤ 2,048 characters) and records an audit action.
- An empty link keeps visitors on the homepage; the public read is rate-limited to 120/min/IP and
  returns only the two URLs. No APK build, store publication or mobile app change is included.

## Monthly AI points (`10.54`–`10.56`, 2026-10-09 – 2026-10-12)

- `10.54`/`10.55` first introduced a shared monthly USD budget (lowered from $2,000 to $100 the same
  day) with reserved-cost holds and owner limit notices. `10.56` replaced that entitlement with
  monthly AI points: Free 100, Pro 1,000 (THB 599), Business unlimited (THB 1,990), resetting at
  00:00 Asia/Bangkok on the first with no rollover. One logical request costs one point; retries,
  tool rounds and provider fallback share it. Known cost is reporting only — no per-shop USD cap
  remains — and unknown cost stays NULL.
- Owner notices cover points at 80%, 90%, exhaustion and recovery. A recheck found that
  `bmsChangePlan` and `bmsAdjustAiCredits` only checked an admin scope, letting shop staff grant
  themselves points or plans; both now require database-verified platform-admin authority.
- Retail Local is separate: a saved or environment key reports `LOCAL_OWN_KEY`, usage is metered
  without point charges or plan notices.
- Verified on isolated PostgreSQL (43 accounting tests, including concurrent last-point admission and
  Bangkok-midnight rollover) and a mocked-API browser smoke. No real provider calls, subscription
  charging or deployment; the plan catalogue does not collect THB automatically.

## Central Docker scheduler (no migration, 2026-10-09)

- An opt-in `scheduler` Compose service dispatches the existing authenticated cron APIs listed in
  `apps/web/scheduler/jobs.json`. It owns timing only — no database, AI or GitHub credentials, no host
  ports — and uses a Redis claim so replicas and restarts do not double-fire.
- `.github/workflows/bms-cron.yml` now runs on schedule only when the repository variable
  `BMS_CRON_RUNNER=github`; `docker` also blocks manual dispatch, and enabled jobs fail instead of
  skipping silently when credentials are missing. Choose one runner. Verified by pure contracts and a
  local container smoke (`scripts/testing/scheduler-smoke.mjs`); a configured schedule is not proof a
  job ran — check `/admin/operations-schedule`.

## Customer AI answer evidence (`10.53`, 2026-10-08)

- `bms_ai_turn_evidence` / tool evidence link the exact customer input message and AI reply with
  bounded, allowlisted tool-result snapshots under forced tenant RLS. It is QA provenance, separate
  from the security audit and from human verdicts: `PARTIAL`, `FAILED` and `NOT_CAPTURED` describe
  capture, never factual correctness.
- A savepoint keeps the message pair when evidence persistence fails and never retries a business
  action. Snapshots expire after 90 days, headers after 180; retention runs from the scheduler.
  `/admin/ai-quality` shows the timeline.
- Verified with pure contracts, a disposable minimal-schema PostgreSQL run and a mocked-API browser
  smoke. Production-like full-schema and live-model sandbox verification are still open rollout gates.

## Branch parking and customer-safe table details (`10.50`–`10.52`, 2026-10-08)

- `10.52` adds `bms_locations.parking_info`, shared by every shop type: provided / none / not
  specified, optional capacity, entrance, fees, hours, alternatives and an HTTPS map link. Only an
  explicitly published entry reaches `get_store_info`; unknown is never "no parking" and capacity is
  never current vacancy. Reply guards use the latest store read, not stale prefetched parking.
- `10.50` (board-game) and `10.51` (restaurant) let a branch opt in to publishing area/floor labels
  and capacity-grouped table counts to customer chat. Both default off and never expose table
  numbers, ids, open checks, sessions or occupants; a live free count is not a hold.

## Board-game chat bookings (`10.48`–`10.49`, 2026-10-07 – 2026-10-08)

- `10.48` lets customer chat submit a booking into the existing `bms_board_game_waitlist` as
  `REQUESTED` with no table, only for active, booking-enabled, no-deposit branches. The server
  previews the details, and only a short affirmative to that exact latest summary (15-minute consent,
  consumed by any intervening message) writes the request. A CRM row lock caps three pending
  requests per customer; staff still confirm at POS with their PIN and no decision message is sent.
- `10.49` adds opt-in `chat_auto_confirm` (default off): with it, the server allocates a compatible
  table under the reservation locks and commits `CONFIRMED`, or creates nothing. Customers can cancel
  or reschedule their own no-deposit chat booking through a fresh server summary and consent.
  Refund/discount/extra-time requests become Inbox notes mentioning staff — no automatic money or
  time change.
- `10.49` was verified on a schema-only isolated database (chat-action 7/7, waitlist 10/10, migration
  applied twice). Live channel/model and authenticated browser verification have not been done.

## Pharmacist-approved guidance and emergency directory (`10.45`–`10.47`, 2026-10-07)

- `10.45`: clinical customer questions are classified deterministically into 11 types; a shop's own
  licensed pharmacist can approve per-type, per-locale text that replaces the fixed handoff. Only
  `APPROVED` rows reach a customer; editing approved text returns it to `DRAFT` in the service and a
  DB trigger; reads are bounded to 500 ms and fail safe to the existing handoff byte for byte.
  Starting drafts live in code, are never seeded, and contain no medicine names or doses.
- `10.47` adds a narrow helper that checks the transaction tenant and locks the pharmacist's licence
  row until approval and audit commit; no Administrator shortcut and no new user-column grants.
- `10.46`: every shop type checks raw emergency wording before context reads. 1669 is always the
  first line, with 1367 (poisoning), 1323 (self-harm) and 1155 (English) added by case. A shop can
  list nearby 24-hour emergency departments (near the shop, not the customer; at most three shown).
- The DB suites for `10.45` and `10.46` have not been run, and none of the wording has been
  clinically reviewed. No flag, protocol or approval was enabled.

## Pharmacy customer assistance (`10.44`, 2026-10-07)

- Second recheck maps all 58 customer questions to a single counted capability status in
  `scripts/ai-eval/pharmacy-question-matrix.mjs` and a checked generated table in the eval README.
  It corrects unsupported nearest-branch/restock ETA/dispatch/membership-enrollment claims and
  leaves approved label-use quoting unimplemented, not implicitly enabled by Product Policy.
- Shared fixed emergency copy adds overdose, ingestion, severe-allergy and self-harm routes;
  mental-health support is distinct from emergency response. Clinical detours add missed doses,
  adverse effects, chronic conditions, persistent symptoms, storage/label questions and pets.
  Safety text and explicit case selectors are preserved before short-reply/context expansion, so
  a clarification such as "ข้อแรก" cannot erase an overdose or self-harm report in the same message.
- Product facts expose only APPROVED regulatory/sale policy; explicit case references remain
  tenant/channel/identity-scoped and a colliding short reference is not arbitrarily resolved.

- Deterministic medication-advice refusal now precedes the general customer AI/order path and
  remains active when intake is disabled. Emergency routing retains priority (Thai/English);
  symptom-only questions fall back to a pharmacist when no approved intake can handle them.
- Pharmacy-only customer reads expose shop-transcribed label facts, configured packs, optional
  branch/variant expiry snapshots, open-shift evidence and the chat identity's own case status.
  Missing data remains unknown; no clinical decision text or staff/patient identity is exposed.
- An open-shift pharmacist stamp is historical evidence, not a live presence guarantee. No reply
  ETA is invented and case expiry still requires pharmacist re-evaluation.
- Product form + GraphQL + migration `10.44` add bounded ingredient/strength/form label data;
  these never authorize a sale or establish clinical equivalence. Existing product policy remains
  authoritative. Clinical feature flags and protocol approvals are unchanged.
- Shared synthetic customer corpus runs as pure contracts and live-eval cases. Pure tests do not
  constitute DB/RLS/provider verification; no clinical activation is implied by their passing.

## Restaurant customer assistance (`10.43`, 2026-10-07)

- Restaurant product forms now store bounded, structured positive allergen declarations and dietary
  menu labels. Customer product tools expose an explicit unknown/reviewed state and always mark
  kitchen cross-contact as unknown, so a missing description can no longer become a safety claim.
- Customer AI can read one branch's current aggregate free-table, queue and kitchen load without
  receiving operational ids or personal data. The service deliberately returns null wait/preparation
  estimates: ticket count and SLA thresholds do not encode table fit, station capacity or dish mix.
- A chat booking enters the existing restaurant waitlist as `REQUESTED`, linked to the canonical
  channel customer. The POS queue shows it separately; a PIN-authenticated operator must accept it
  before call/seat actions are enabled. The pipeline replaces model prose with a server-built receipt
  that says the table is not reserved or confirmed yet.
- AI evaluation inventory and contract coverage pin the new tools, food-safety unknown state,
  request-only wording and aggregate-data boundary.
- Recheck: reservation input rejects fractional party sizes, missing timezones and impossible dates;
  changed retry payloads cannot claim an unpersisted change. Branch SLA excludes other branches.
  CRM merges preserve request ownership and refuse conflicting live appointments; customer deletion
  can clear the ownership FK without violating the historical-row constraint.
  Expected reservation refusals retain actionable messages through the AI tool boundary instead of
  becoming generic tool-failure incidents.

## Board-game library images (`10.42`, 2026-10-06)

- Board-game titles gain an optional catalogue image shared by every playable copy. Library managers
  upload PNG/JPEG/WebP up to 5 MB; the server decodes, strips metadata and resizes to at most 1200 px.
  Ownership comes from the authenticated tenant and no client file id is accepted. Older databases
  still list titles without images; image writes require the migration.

## Cross-SKU gift promotions (`10.41`, 2026-10-05)

- `BUY_A_GET_B` gives a different SKU/variant per qualifying set. The gift must be a real basket line
  (the counter offers an explicit add-gift action), excess gifts are charged at shelf price, and gift
  stock moves through the normal sale/FEFO/tax transaction. Scope is `RETAIL_POS` direct-stock goods;
  pharmacy-policy, bundle, recipe, serial and weighted products are excluded.
- Both variants freeze the rule and awarded quantity in `pricing_snapshot.crossSkuGifts`, so returns
  use sale-time evidence: returning the purchase requires returning a gift that loses eligibility
  (`GIFT_RETURN_REQUIRED`). Overlapping promotions involving either SKU are rejected.

## Board-game buy/get time offers (`10.40`, 2026-10-04)

- `TIME_BUY_GET` runs each player's already-rounded billable minutes through repeating paid/free
  cycles (default 120 paid + 60 free). It is compared with other eligible offers and passes, and the
  winner is frozen without stacking. It discounts billable minutes at close; it does not extend the
  timer, and closed bills are never repriced.

## Cloud receipt-QR tax invoice requests (`10.38`–`10.39`, 2026-10-04)

- Cloud-only and opt-in through server environment variables (`BMS_TAX_REQUESTS_ENABLED`, a public
  HTTPS origin and a signing secret); Retail Local always disables it. Eligible completed POS sales
  with an abbreviated invoice carry a signed QR/link; the customer submits buyer details without
  signing in and staff with `tax.document.issue` review and issue the full invoice in the same
  transaction that completes the request.
- `10.39` freezes a 168-hour submission deadline from the abbreviated receipt's issue and allows three
  successful submissions (initial + two corrections); accepted buyer snapshots are append-only. The
  private tracking link has its own 180-day expiry. These are technical access windows, not legal
  limits, and the feature is not an e-Tax delivery.

## Supplier credit and debit notes (`10.37`, 2026-10-03)

- `/admin/expenses` records received supplier credit/debit notes as positive difference amounts with
  the original invoice reference, reason and received date. Credit notes subtract base/VAT and debit
  notes add them, in the month received. They are evidence only: no stock, cash, payment or WHT
  change. Active note identity is unique per supplier tax id/branch, kind and normalized number.

---

## Native Mobile POS camera + focused HID scanner (2026-09-29)

- The sale screen now has two real scan inputs behind the same server-side `bmsPosScan` resolver:
  one-shot `react-native-data-scanner` camera capture and an explicitly selected Bluetooth/USB HID
  mode whose focused `TextInput` receives keyboard-wedge output. The latter stays open for a run of
  items; it is not global native key capture and does not inherit the browser Scan Manager's PREFIX
  semantics.
- The selected camera/hardware mode is remembered on the installation in a dedicated
  `react-native-keychain` service. Reads wait for an in-flight write so reopening immediately cannot
  restore the old mode. Missing, unreadable, or unexpected preference data falls back to camera;
  convenience state must never prevent a sale.
- Hardware submissions use synchronous refs as well as React state. This closes the CR+LF race in
  which the line-feed arrives before the state clear and resolves the same item twice. A successful
  scan clears the JS/native buffers, restores focus, and names the added product; a failed lookup
  stays selected for replacement. Thai keyboard output is rejected with an English (US) keyboard
  instruction rather than being guessed back into digits.
- Scanning still cannot skip product policy. Items with modifiers or multiple packs pass through the
  existing `ProductOptionsModal` before the success acknowledgement, so server-derived variant,
  pack, modifier, price, and availability rules remain authoritative.
- Unit coverage includes Thai-character detection, option routing, Keychain fallback/read-write
  ordering, and the source contract guards the lazy native import, cancellation, mode switching,
  focus/clear behavior, duplicate-submit guard, and product-options handoff. Physical iOS/Android
  camera/HID models and real scanner terminators remain rollout verification.

---

## Managed desktop customer display (2026-09-19)

- Desktop register settings now model the normal counter topology explicitly: one cashier display
  plus at most one read-only customer display. Electron discovers connected displays itself; the
  operator chooses off, automatic external-display selection, or one remembered display instead of
  entering a display count that becomes stale after a cable is moved.
- The main process owns the dedicated `/pos/display` window, restores it after startup and display
  hot-plug, and exposes only frame-checked list/configure/identify IPC. The customer window shares
  the POS storage partition for same-origin `BroadcastChannel` but has no preload bridge and cannot
  read the device credential.
- `/pos/app` now publishes its live retail/board-game summary and the server result after payment.
  The embedded legacy workspace suppresses its own publisher so opening Settings cannot replace the
  real desktop cart with an empty one. Browser POS and restaurant POS keep using the same read-only
  customer-display route and local channel.
- The server-side renderer capability-checks the new bridge methods rather than treating the
  presence of `window.bmsDesktop` as a version check. An older installed shell keeps the manual
  display button and remains usable while the server rolls forward; managed selection appears after
  installing desktop 0.2.3.
- A PromptPay/QR receiving account may now store the exact static payload issued by its bank or
  payment provider. Selecting QR at retail, restaurant, or board-game checkout renders that payload
  on the customer display with the QR tender amount (including split payment); a PromptPay ID alone
  is deliberately never converted into financial QR data.

---

## macOS packages for the desktop POS client (2026-09-18)

- The macOS build stopped being a way to exercise the shell and became a target of its own: a DMG
  for Apple Silicon and one for Intel, built by `.github/workflows/desktop-macos.yml` on a macOS
  runner after the unit tests, lint and the Electron setup smoke test. A Mac is the only host that
  can produce a `.app`, and Gatekeeper behaviour, the system menu bar and the Keychain prompt cannot
  be observed anywhere else, so the platform is built and judged by its own runner exactly as Linux
  is.
- Nothing about the security boundary changed — pairing, the Keychain-backed token, the frame-checked
  IPC bridge and the origin-restricted navigation are the same code all three platforms run. What
  changed is only what is produced and where.
- The images stay unsigned with `CSC_IDENTITY_AUTO_DISCOVERY` off, which keeps the workflow
  deterministic on a runner that holds no certificate, and keeps the result honest: Gatekeeper blocks
  a first launch, so these are internal-test builds. Shipping a Mac register needs an Apple Developer
  ID, notarization and an update story — decisions, not build flags.

---

## Desktop POS client for Windows and Linux (2026-09-18)

- `apps/desktop/` packages the POS surface that already exists as an installed application — an
  Electron window onto `/pos`, `/pos/restaurant`, `/pos/display` and `/pos/manual` on the paired
  server. It was deliberately built as a shell and not as a native register: a second register would
  mean a second pricing and settlement path, and the whole value of the register is that
  `recordPosSale()` is the only place money and stock move.
- The one thing the shell owns is the device credential. A browser register keeps the device token
  in `localStorage`, which is readable by anything with access to the profile; the desktop client
  verifies the token against the device-scoped `/api/pos/session` before storing anything and then
  encrypts it through Electron `safeStorage` — DPAPI on Windows, Secret Service/KWallet on Linux,
  Keychain on macOS — into a `0600` file written atomically. The web page reads it back through
  `window.bmsDesktop` (`apps/web/lib/pos/deviceTokenClient.ts`) and falls back to `localStorage` when
  that bridge is absent, so one POS page serves both shells.
- The IPC bridge checks which frame is calling rather than trusting the channel: `pair`/`app-info`
  answer only the local setup page, and `get-device-token`/`get-storage-namespace`/`unpair` answer
  only a `/pos*` frame on the paired origin. Navigation off that origin, and any window-open other
  than the customer display or the cashier manual, is handed to the system browser; the renderer runs
  sandboxed with context isolation and no Node integration, and camera permission is limited to video
  on the paired origin.
- Linux support fails closed rather than degrading. Electron falls back to a `basic_text` backend
  when no desktop keyring exists, and storing a bearer token under it is not meaningfully different
  from storing it in the clear, so `secureStorageStatus()` treats `basic_text` and every unrecognised
  backend as unavailable and blocks pairing with a message naming GNOME Keyring/Secret Service or
  KWallet. The keystore message is chosen per platform for the same reason a wrong one is worse than
  none: it sends a cashier to a setting their machine does not have.
- Packaging stops short of a release on purpose. Windows NSIS, Linux AppImage/DEB (x64) and a macOS
  DMG are all unsigned with no auto-update channel, and `.github/workflows/desktop-linux.yml` lints,
  tests and builds the Linux packages on a Linux runner — the only host where executable permissions,
  desktop integration and launch behaviour can be checked together — then uploads them as a 14-day
  artifact instead of publishing. Direct ESC/POS printing, cash-drawer control and offline tender are
  not in the shell; receipt printing still goes through the browser print path.
- The macOS build exists to exercise the shell when no Windows or Linux machine is available. A pass
  there proves the POS surface, pairing flow, IPC allow-list and window security; it certifies
  neither DPAPI, the NSIS installer, the Linux keyring check, nor AppImage/DEB packaging, and the
  Electron smoke test asserts Windows labels from a stubbed preload on every host.

---

## Admin menu search / command palette (2026-09-03)

- Added a keyboard-triggered jump list (⌘K / Ctrl+K, plus a visible "ค้นหาเมนู" button in the
  sidebar header for the collapsed rail and the mobile Drawer, where there is no physical
  keyboard) over the ~60 destinations the sidebar now holds across both workspaces. Scanning a
  collapsed accordion for something opened once a month does not scale; typing the word a cashier
  or bookkeeper actually uses does.
- The word list is the assistant's own knowledge catalog (`lib/bms/assistantKnowledge`) — the same
  verified guide aliases, folded-in FAQ phrasings, and limit phrasings `bmsWorkAssistant` and
  `/pos` already search — reused via `searchAssistantKnowledge(query, {kind:'guide', ...})`, not a
  second alias list written for the sidebar. Writing one would have repeated the exact mistake the
  40 `admin.menu_*` keys were deleted for two commits ago. Coverage is already enforced elsewhere
  (`work-assistant-knowledge-contract.test.mts`: every sidebar route has a guide at that exact
  route), so the palette benefits from that guarantee for free.
- Two layers, merged: an instant label-substring match needs no network request, and a catalog
  alias match joins in once the catalog has loaded, for the words that aren't the menu's own name
  ("เครดิตหมด" → Billing & Plan, "ของหมดอายุ" → Wastage, "เปิดร้านไม่ได้" → the POS readiness
  checklist — verified against the real shipped catalog, not invented for a demo).
- **The catalog (~360KB of source: guides + FAQ + limits) is never imported statically.** Every
  Admin page renders the sidebar, so a static import would have shipped that to every page load
  whether or not anyone ever searches. `adminNavSearch.ts` loads it with a single dynamic
  `import()` behind a module-level singleton promise the first time the palette opens, shared by
  every consumer. Verified against the real production build: `/admin/orders`'s first load grew by
  1KB (571KB, from 570KB before this change), and the guide/FAQ/limit text lives in its own
  215KB chunk that does not appear in the Admin layout's initial bundle at all.
- **The palette can never show a route the account's own sidebar wouldn't** — it searches
  `searchableAdminNavItems(navContext)`, the exact same permission-filtered list the menu itself
  renders from (both workspaces, so a platform admin can jump straight to `/admin/env` without
  switching areas first), not the catalog's own separate `accessible` flag. A guide match for a
  route outside that list is dropped before it can render.
- ⚠️ Known gap, disclosed rather than silently left: "VAT" is not currently an alias of the POS
  readiness guide in the catalog (searched; confirmed empty), even though that page's own Manual
  description mentions VAT — the Manual's prose was never wired into the search corpus (by design,
  see `assistantKnowledge`'s "answer text is never scored" invariant). Adding it is a content
  change to `guides.ts`, not a wiring change, and is left for whoever owns that alias list next.
- Not shipped in this pass: the mobile Drawer gets the same modal (tapping the header button opens
  it, the native keyboard appears), not the friendlier "inline filter pinned above the menu list"
  pattern a touch screen deserves — that needs restructuring how the Drawer's `<Menu>` items are
  built and was scoped out to ship the higher-value desktop piece with real tests rather than both
  surfaces half-verified.

## Admin navigation by task (2026-09-03)

- Menu data moved out of `AdminSidebar.tsx` into `lib/bms/adminNavigation.ts` — a pure module with
  no React or database imports, so the whole menu is asserted by calling it rather than by scraping
  JSX. Icons and badge counters stay in the shell; the module owns ids, routes, i18n keys, sections,
  guards and route ownership. Hiding an entry remains presentation only: every page still enforces
  its own permissions server-side.
- Groups are now the work people do — Sales, Products & stock, Customers & marketing, Finance &
  reports, Shop-specific work, Settings & administration — instead of one 16-item "Shop" group
  holding sales, customers, finance, stock and setup together. Items are filtered first and
  empty sections are dropped, so a group header never opens onto nothing.
- Platform tools (ENV, Logs, System Health, Dev Console, Fake data, all-shops, Roles, Posts, Files)
  moved to a separate workspace behind a switch that only platform admins see. **The switch selects
  a tool set, not a tenant** — drill-down and the acting-shop banner are untouched, no permission is
  granted, and AI Quality plus Playground stay in the shop area because they are tenant permissions.
  The workspace follows the URL when a route belongs to one, so deep links and Back stay consistent.
- Three guards disagreed with the pages they opened. The follow-up queue renders for
  `retention.view` alone, but the menu required `followup.view` — a retention-only role had no route
  to its own queue. POS Readiness reads with four permissions while the menu offered it for one, so
  three of the four landed on an access screen. Pack and label tools read with `product.view` but
  sat inside a POS-conditional group, leaving a catalog manager no way in.
- `/admin` used to redirect to `/admin/dashboard`, which reads `report.view` — a warehouse or
  catalog role signed in and landed on a permission warning. It now picks the first destination the
  navigation policy says that account can open (see the landing order below), and
  `getting-started` is open to any admin session, so the answer is never "nowhere". The four guards that bounce people back into the shop
  (`requirePlatformAdminPage`, `requireTenantAdministratorPage`, and the login/shop-signup layouts)
  had the same dead end and now send people to `/admin` as well, so one place decides the landing.
  The Admin shell layout must stay guard-free or that redirect would loop; a test pins it.
- The 40 `admin.menu_*`/`admin.group_*` i18n keys the old sidebar used are deleted, not left
  behind. Menu names live once, in `admin_nav`; the `admin` namespace is down to 20 keys. Nothing
  reads a menu label from two places any more — including the pharmacy queue's custom two-pill
  renderer, which took its own key and so quietly ignored the entry's label.
- Archetype changes emphasis, never reach: declared entries float to the top of the section they
  already belong to, the order never changes with usage, and the same permissions reach the same
  pages in every shop type. Only capability-driven entries (packs, wastage, the kitchen board)
  differ in visibility, and each follows a real data signal rather than the archetype alone.
- Two kinds of entry sit above the groups, and nothing else qualifies: the **home** page (the
  dashboard, exactly one) and **queues** where someone is waiting — Inbox, My mentions, and, in a
  pharmacy, the intake queue. The "Overview" group that used to hold the dashboard was a group
  whose own name repeated its main child ("ภาพรวม" › "ภาพรวมวันนี้") and whose other two members
  are opened rarely, so it cost a click and bought nothing; it is dissolved. Getting started now
  leads the settings group (it is setup work, and the fallback landing page), and the AI assistant
  joined the manual in the pinned footer — it is already mounted as a Drawer on every Admin page,
  so its full page is a second entrance, not the one that deserved a prime row.
- `/admin` now lands on the most central thing the account can open: dashboard if it can read one,
  otherwise its live queue (a cashier whose whole job is the Inbox should not have to go find it),
  otherwise the first section it has, and for an account with no permission rows at all, the setup
  checklist.
- Queues above the groups: A group header does not aggregate its
  children's badges and a collapsed group renders as a hover popup, so an unread count inside a
  group is invisible from every page except its own; grouping Inbox had silently undone the reason
  it was pulled out of the Store group in the first place. Restock notifications deliberately stay
  in their group: those customers have already waited days, and pinning a badge that is almost
  always non-zero is how a red pill stops meaning anything. Pinned order is fixed for every shop
  type, pinned entries leave their section rather than appearing twice, and signing in still lands
  on the overview — the badge is what pulls someone into a queue.
- Posts, Files and Logs shipped hardcoded badge counts (2, 5, 1) that read as unread work; they are
  gone. Every remaining badge maps to a counter the shell already polls.
- Detail pages select their parent by route boundary, most specific first, so
  `/admin/inbox/mentions`, `/admin/pharmacy-protocols/licenses` and `/admin/users/42/edit` no longer
  highlight the wrong entry, and `openKeys` is controlled so navigating opens the new group.
- Every alert in the Admin tree can be dismissed. 237 of 265 already carried `closable`; the 28
  that did not were readiness blockers, permission notes and load errors that stack up on a busy
  screen and cover the work underneath with no way past them. A contract test now pins the
  convention. ⚠️ Where the alert *is* the whole page (a permission wall, a failed query), closing
  it leaves an empty page until reload — that was already true of the 237 and is accepted here for
  consistency. The acting-shop banner in `AdminLayoutClient` is a plain div, not an `Alert`, so it
  stays undismissable on purpose: it says whose data is on screen.
- The Manual's sidebar map was a second copy of the old structure. It keeps its per-destination
  bilingual notes but is now grouped like the real menu, and a contract test fails if the two ever
  document different destinations.

## Archetype-aware shop experience (2026-09-03)

- Added one pure experience profile covering all 13 shop archetypes. Products, imports, Stock
  Models, Store Profile and the admin sidebar now prioritize the current shop's workflow while
  keeping additional or already-configured capabilities reachable.
- Centralized product-template defaults so the client and backend cannot disagree. General retail
  shops now start from the general product preset, while restaurant products retain their explicit
  Restaurant POS defaults.
- Moved the archetype out of the AI-only settings section, added explicit Pharmacy/Restaurant mode
  warnings, derived the legacy broad `business_type`, and generated import examples per archetype.
- Restaurant product forms now keep catalog essentials visible while progressively disclosing
  barcode, shipping weight, brand, and wholesale tiers. Existing saved values reveal themselves
  automatically on edit and remain preserved when the section is hidden.
- Inbox AI now selects one precise archetype example set instead of mixing it with the legacy broad
  business type, and proactive follow-ups receive the same commerce policy. Existing product
  visibility remains governed by explicit `CUSTOMER_AI` + `ONLINE_ORDER` sales surfaces.
- The final cross-surface audit separated archetype recommendations from capabilities detected in
  real product data, mirrored the POS Readiness page's complete permission boundary in the sidebar,
  and kept Restaurant sample products on `RESTAURANT_POS` until the shop explicitly enables online
  or customer-AI visibility.

## Product catalog foundation (9.51, 2026-09-02)

- Added catalog variants independent of branch stock, explicit product sales surfaces, and
  draft-first creation/import with one readiness-gated publish path. Store archetype remains a
  starter preset rather than product authority; ingredients can be active internal inventory
  without leaking into restaurant POS, storefront, customer AI or online ordering.
- Added restaurant modifier groups with single/multiple selection, min/max/default rules and
  server-side order validation. Restaurant menu lookup now uses `RESTAURANT_POS` visibility and
  catalog variants instead of positive stock or recipe-membership heuristics.
- Added adaptive product templates, zero-stock option creation, recipe cost readiness, safe stock
  policy transition confirmation, quick ingredient creation, configuration duplication as draft,
  and menu-aware bulk import columns. Copies never clone stock, lots, serials or barcodes.

---

## Shop archetype lock + bilingual labels (9.43, 2026-08-31)

- Added shared `shop_archetypes.*` labels in both `en` and `th` for the shop archetype dropdown and
  related admin/profile screens, so the UI can show the same stable ids with localized labels.
- Locked `business_archetype` after the tenant's first real order. Demo rows marked with `FAKE-*`
  remain editable, but real order history now freezes the preset so onboarding, checklist, and AI
  defaults cannot drift away from the business record.

---

## POS shift reconciliation export (9.32, 2026-08-29)

- Added device-scoped recent shift history and a PIN + `pos.shift.report` protected XLSX download.
  The workbook includes the server X/Z summary and source sheets for bills, payments, drawer
  movements, return/refund allocations, expenses, no-sales and credit activity; it omits customer PII.
- Added explicit event-shift attribution: `bms_pos_returns.shift_id` records where goods were accepted
  and immediate cash left the drawer, while refund allocations record the shift that confirmed their
  external settlement. Shift close/report formulas prefer those event shifts and retain the original
  order shift only as a legacy fallback.
- Kept blind close intact in downloads: an open shift exports the contributing facts but not the
  expected-cash answer. Closed reports continue to use the expected/count/variance snapshot stored at close.

## Global AI Work Assistant V1 (2026-08)

- Added a server-safe bilingual capability/guide catalog with deterministic Unicode-normalized
  retrieval, implementation status (`AVAILABLE`/`CONDITIONAL`/`BETA`/`MOCK`/`UNAVAILABLE`), routes,
  prerequisites, warnings, and required permissions.
- Added additive `bmsWorkAssistant`, reusing the staff runtime, quota, audit, RBAC re-check, and
  propose-only confirmation path while returning structured citations and accessible deep links.
- Mounted a global admin Drawer and shared its existing confirmation mutations with the full-page
  assistant. Added tenant-scoped staff access lookup and tenant loyalty-program status tools.
- Kept POS-only accounts outside `/admin`: `/pos` receives deterministic shared POS guide search
  with no GraphQL/AI call and cannot read sales data or perform actions.

**Recheck pass (2026-08-28)** — the first cut shipped four claims it could not keep, all fixed here.
Page proximity added a larger bonus than any relevance floor, so *every* guide on the current page
scored as an answer to *any* question: the register's "no verified guide matched" branch was
unreachable and every message got page guides as "citations". Results now carry `matchedQuery`, and
only query-matched entries become citations or links. Retrieval was always Thai because
`users.language` is deliberately not a session claim, so `ctx.admin.language` is always undefined —
the clients now send `locale` (presentation only, never authorization) and the dead `sectionId`
input was removed. `get_my_access` reported `displayName: null` and `posOnly: false` from session
fields that do not exist; both are read from `users` now. The Drawer's Confirm button showed only
model prose, while the full-page assistant shows the mutation and its server-composed arguments and
gates an emailed report on a reviewed recipient — the Drawer now does both. The register assistant
served `/admin/pos-devices` and `/admin/pos-readiness` (they share the `pos.` id prefix) to cashiers
who cannot open `/admin` at all; it is now restricted to `pageId === "pos"`. `platform.edit-post`
linked to `/admin/post`, which has no index page and 404s. Capability status was corrected to match
the real build state: shipping is `AVAILABLE` with a separate `MOCK` carrier-integration entry
(one entry cannot say both), and e-Tax, Shopee/Lazada, and ESC/POS printing are `BETA` — written but
never verified end to end. Four register workflows with live `/api/pos/*` routes had no guide at all
(credit sale/collection, no-receipt return, store credit, pharmacist counter authorization); a
cashier asking about them got an unrelated guide presented as the answer. Both contract suites moved
into `npm run test:pure` — they lived in `scripts/ai-eval/`, which the gate's directory walk never
entered, so they would only ever have run by hand.


**REST surface hardening + reserved-stock attribution (2026-08-24)** — ✅ implemented, no migration.
`middleware.ts` matches `/api/:path*` but only guards paths under `/admin`, so every REST route needs
its own check; twenty-four written for a single-tenant BMS had none. `/api/bms/reserve` was the worst:
`reserveStock()` filtered on `product_sku` + `size` with no `tenant_id` and no `location_id`, so one
unauthenticated call reserved stock in every shop and branch stocking that SKU (`NIKE-AIR/XL` exists
in two dev tenants) and wrote no stock movement, against this module's own rule. It now runs in
`beginTenantTx`, reserves one branch, writes a `RESERVE` movement in the same transaction, and takes
its tenant from the session. The order/payment/purchase/shipment/report/inbox routes moved to
`authorizeAdminRoute(<permission>)` using the same permission as the equivalent resolver; eight routes
that had hand-inlined the session + acting-tenant + permission sequence now share that helper (which
grew a `ctx` return and a `null` permission for the playground); the two upload endpoints stopped
accepting "any logged-in user" and require `product.edit`/`inbox.reply`. The single-tenant webhook
mocks return 404 in production — they ran the AI pipeline for anyone who posted — and the public demo
endpoint gained a 20/min/IP ceiling.

The same change answers a question the products page could not: `reserved_stock` is a running total
and nothing records which bill owns which unit, so clicking the reserved figure now lists the bills
holding it (`listVariantReservations()`, `bmsVariantReservations`, gated on `order.view` because the
answer carries customer contact). It counts `PENDING`/`PAID`/`PACKING` only, reads the
`bms_order_stock_lines` view so a bundle's components are attributed to the bill that bought the set,
and reports the part no bill explains rather than rounding it away. Also fixed in passing: four i18n
keys filed under the wrong namespace rendered as raw key strings on screen, and the wholesale form
forced `3.0000`/`600.00` into boxes where the shop had typed `3` and `600`. Contracts:
`scripts/variant-reservations-db-contract.test.mts`, `scripts/reserve-stock-db-contract.test.mts`,
`scripts/inventory-tenant-scope-contract.test.mts`, `scripts/i18n-keys-contract.test.mts` — the last
two are static scans that fail on the *class* of mistake, since both classes had already recurred.

**Data-integrity edge cases (2026-08-23)** — ✅ implemented in migration `9.15` and shared services.
Order/payment lifecycle events now retain their own timestamps and report on Bangkok business days;
payment confirmation cannot commit without the locked order moving `PENDING -> PAID`; POS partial
refunds report by settled allocation, and legacy payment REST mutations now enforce signed
tenant-scoped RBAC with in-transaction audit. Malformed order quantities fail the whole basket, missing cost
no longer becomes zero profit cost, Action Center exposes missing/duplicate/conflict/outlier evidence,
customer merge carries newer customer-owned modules, live catalog/stock results expose verification
time, and cold-start forecasts return insufficient-data evidence instead of confident advice.
Contracts: `scripts/data-integrity-contract.test.mts` and
`scripts/data-integrity-db-contract.test.mts`.

**Commercial intelligence Q1-Q3 (2026-08-22)** — ✅ implemented. Phase 1 combines a Bangkok-day
Action Center with advisory inventory intelligence (`9.12`–`9.13`): evidence, priority, expected
impact, confidence, owner/due date, audited lifecycle and measured outcomes sit beside stock-out
horizon, reorder quantity, incoming PO supply, lost-sale/restock feedback, slow/dead stock and FEFO
expiry actions. Phase 2 adds the tenant-scoped retention engine (`9.14`): monthly RFM/value/return
rhythm and risk, verified basket-derived next product, safe bilingual comeback proposals, explicit
treatment acceptance/contact, deterministic holdout, attributed revenue and estimated incremental
lift. Attribution is capped at 30 days and stale cases expire. UI lives on `/admin/dashboard` and the
permission-independent Retention tab in `/admin/followup-queue`; Q4 profit/growth remains planned.
Contract suites: `scripts/phase1-action-center-contract.test.mts` and
`scripts/retention-engine-contract.test.mts`.

**Customer 360 (Inbox right panel)** — ✅ implemented and documented in
[docs/ui/customer360.md](ui/customer360.md): `lib/bms/customer360.ts` · migration
`6.2__bms_customer_360.sql` · GraphQL `bmsCustomer360`/`bmsCustomerTimeline`/
`bmsCustomerInsights` · UI `Customer360Panel.tsx`. Inbox (`/admin/inbox`) is a real 3-column
layout — conversation list · message thread · customer panel — showing summary/contact/stats/recent
orders/products/cart/notes (eager) plus a lazy cross-channel timeline and fact-grounded AI insights.
Staff with `order.create` can create a `PENDING` order for the active customer directly from Quick
Actions; stock is reserved atomically at current prices. Staff with `order.view` can render and print
an ephemeral invoice from an existing order (snapshot prices; no document row is persisted).

**Recent frontend/admin additions (2026-07)** — ✅ implemented:

- **Public landing + signup refresh**: `/` is now an interactive bilingual infographic with
  session-aware CTAs (logged-in admins are sent toward `/admin/dashboard`, logged-out users toward
  `/shop-signup`). `/shop-signup` was rebuilt with auth-safe provider boundaries and pure CSS Module
  selectors to avoid the blank/500 page failure mode.
- **Product gallery**: products support multiple images through migration
  `6.5__bms_product_images.sql`; `image_url` remains the cover image for backward compatibility and
  `images[]` is the ordered gallery used by the Products page.
- **Public product pages**: `/shop/[tenantSlug]/products/[sku]` exposes active products from active
  shops without login, including the gallery, price, description, and available stock by size. Inbox
  product sharing stages this customer-safe URL in the editable draft and optionally attaches only
  the cover image; `/admin/products` remains staff-only.
- **Admin profile editing**: `/admin/profile` now supports avatar upload plus self-editing of
  name/phone/language/gender via `bmsMe`, `uploadAvatar`, and `updateMe`.
- **Live Dashboard (`/live-dashboard`, 2026-08)** — 🚧 **layout only; every number is mock data**:
  a public route (in `app/(main)/`, *not* `/admin/*`) for watching sales during a live-selling
  session without entering the admin shell — intended for a TV/second monitor in the shop. Reuses the
  existing session cookie: `report.view` sees the dashboard, signed-in-without-permission sees 403,
  signed-out gets a login prompt to `/admin/login?next=/live-dashboard` (that route now honors
  `?next=` instead of always redirecting to `/admin`). Sections: KPI + "เทียบเมื่อวาน" deltas ·
  งานค้าง tiles linking into Payment/Orders/Inbox · ออเดอร์ที่เพิ่งเข้า feed · GMV-by-channel donut ·
  sales trend vs. previous period · สินค้าขายดี · ออเดอร์ตามสถานะ + สินค้าใกล้หมด · sidebar channel
  rows with connection-status dots. Fullscreen uses `requestFullscreen()` with CSS `:fullscreen`
  scaling plus a `fullscreenchange` listener as the single source of truth for button state.
  **No query is wired yet** — the page holds `MOCK_*` constants, shows a standing warning banner,
  tags every figure with a "ตัวอย่าง" chip, and carries `// TODO(real):` comments naming the intended
  source (`bmsOperationalAlerts`, `bmsSalesSummary().byChannel`, `salesDaily[]`, `bmsOrders(limit)`,
  `bmsChannelHealth`, …). Do not remove those tags before the corresponding query is connected.
  ผู้ชมสด/Conversion/คอมเมนต์ are a separate category — BMS has **no data for them at all** and they
  need per-platform Live API integration, so they sit last on a dashed card. `?demo=1` renders the
  layout with no session for design review; it is safe only while the page has no real data.
  Full section: [docs/ui/dashboard.md](ui/dashboard.md) § Live Dashboard.
- **Per-user theme preference (2026-08)**: `users.theme_preference` (migration
  `7.50__users_theme_preference.sql` — `system`/`light`/`dark`, `CHECK` constraint, default
  `'system'`) persists a signed-in user's UI theme across browsers/devices. `bmsMe`/`updateMe` read
  and write it (`themePreference` on both `GraphQL User` and `MeInput`); `/admin/profile` and the
  public `/settings` page each expose a theme `Select` and call `setTheme()` (`lib/useTheme`) after a
  successful save. `SessionLayer.tsx` applies the session's `themePreference` to the local
  cookie/localStorage theme on load (via `lib/theme.ts`'s `getThemeMode()`/`setThemeMode()`) so a
  freshly logged-in browser picks up the account's saved choice; `ThemeToggle` also pushes a manual
  toggle back to the server through the same `updateMe` mutation, swallowing the error on
  public/signed-out pages where the mutation can't succeed (local cookie/storage fallback still
  applies there). Public and signed-out pages are unaffected — they still use the pre-existing local
  cookie/localStorage theme with no account to sync to.
- **Per-user language preference (2026-08)**: `users.language` (added long ago in
  `1.13__users_username-language.sql`, `TEXT NOT NULL DEFAULT 'en'`, but never read/written outside
  registration until now) now drives a real per-account UI language switcher, following the exact
  same shape as theme preference above. Migration `7.56__users_language_check.sql` adds a
  `CHECK (language IN ('th','en'))` constraint; `updateMe` now whitelist-validates `language` before
  writing (it previously accepted any string — the resolver-level guard `themePreference` already had
  but `language` didn't). `/admin/profile` and public `/settings` both expose a language `Select`
  that already posted to `updateMe`, but neither actually *applied* the change until now: on a
  successful save both pages take the server-confirmed `language` and call the new
  `lib/lang.ts`'s `setLangCookie()` + `router.refresh()` (language, unlike theme, is read
  server-side in `app/layout.tsx` to pick the i18n dictionary, so a fresh server render — not just a
  client-side DOM toggle — is required for it to visibly take effect). `SessionLayer.tsx` syncs a
  freshly loaded session's `language` into the local `lang` cookie the same way it does for
  `themePreference`, and `/api/auth/me`'s `withUserPreferences()` re-reads `language` fresh from
  Postgres on every call (not signed into the JWT) for the same staleness reasons. `HeaderBar.tsx`'s
  existing public-site language switcher was refactored to use the new shared `getLangCookie()`/
  `setLangCookie()` helpers instead of its own inline cookie regex, so there's one cookie
  read/write implementation, not two. **Scope note (updated 2026-08, see next bullets)**: this made
  the switch itself work end-to-end, but at the time the dictionary only covered public marketing/
  auth/nav chrome and the admin app had zero i18n plumbing; both have since been expanded.
  See "i18n coverage" in [AGENTS.md](../AGENTS.md) for the current breakdown of what's covered vs. not.
- **New accounts default to Thai (2026-08-13, migration `7.81`)**: every anonymous/logged-out surface
  already defaulted to Thai (`cookie === "en" ? "en" : "th"`, repeated in ~10 entry points), but
  `users.language` carried `DEFAULT 'en'` from `1.13__users_username-language.sql`, and none of the
  three `INSERT INTO users` paths (community register, social login, admin-created BMS staff) set the
  column — so `SessionLayer.tsx`'s language sync flipped a Thai visitor's UI to English the moment a
  brand-new account logged in for the first time. `7.81` changes only the column default to `'th'`.
  Existing `'en'` rows are deliberately **not** backfilled: an explicit English choice is
  indistinguishable from an untouched default, and flipping the wrong ones is worse than leaving them.
  Verified against the dev docker Postgres (default changed, migration re-runs idempotently, a real
  `INSERT` omitting the column lands `'th'`); **not applied to production yet**.
- **Public-page i18n coverage expanded (2026-08)**: a follow-up pass took the `apps/web/i18n/`
  dictionary from ~12 namespaces to 25 (new: `shopSignup`, `settingsPage`, `blockedPage`, `chatPage`,
  `couponWallet`, plus more keys added to `searchPage`/`notificationPage`/`verify`) and wired
  `useI18n()` into every public/auth page that was still Thai-only or partially migrated:
  `/verify-email` (finished the last 2 hardcoded strings), `/shop-signup`, `/settings` (Profile &
  Account/Security/My Posts/My Bookmarks panels — the dead `UsersPanel`/`Files`/`Logs` sub-views
  reachable only via a commented-out menu item were left English-only, not worth wiring), `/search`,
  `/blocked`, `/notification`, `/chat` (2 leaked strings — a delete-confirm dialog and a "typing…"
  indicator; the rest of that 3000-line legacy chat page was already English), and `/coupon/wallet`
  (rewritten as a server component reading the `lang` cookie via `getMessage()`, since it's a public
  bearer-link page with no client-side session). `/help` and `/demo` — both large prose/content pages
  with **no prior i18n scaffolding at all** — got full English translations via a page-local
  `resolveBilingual()` content object (same pattern as `/privacy`/`/terms`/etc., see below). `/demo`
  is the tricky one: it's an *interactive* simulated chat, not static prose, so its keyword-based
  intent detection (`inferFlowStep()`/`buildOrderState()` in that file) had to be extended to
  recognize **both** Thai and English phrasing — translating only the display strings would have left
  the demo's simulated "AI" blind to English input. **Verified already fine, not touched**: `/support`,
  `/privacy`, `/roadmap`, `/donate`, `/license`, `/open-source`, `/pdpa`, `/terms` (all already used
  `resolveBilingual()` correctly — an earlier raw-Thai-character grep had flagged their `th:` content
  values as false-positive "leaks") and the public product storefront `/shop/**` (already bilingual
  via an inline `lang === "en" ? ... : ...` ternary in each view component — a fourth, page-local
  pattern equivalent in effect to `resolveBilingual()` but not routed through the shared helper).
  **Deliberately left as-is**: `/live-dashboard` (still mock-data-only per the note above — translating
  copy that will likely be reworked once wired to real queries isn't worth it yet) and the legacy
  community pages `/my/posts`, `/my/profile`, `/post/**`, `/post/[id]/edit`, `/profile/[id]` (English-
  only, no Thai to leak, simply never localized — out of scope, these predate BMS). The admin app
  (`/admin/**`) was completely unaffected by this pass and had zero i18n plumbing *at that point* —
  see the two bullets below for what changed since.
- **Admin app i18n — batches 1–17 done, ~62% of the admin app (2026-08)**: a series of follow-up passes
  converted `/admin/**` from 0% (no file called `useI18n()`) to **48 of 78** admin `.tsx` files carrying
  a bilingual mechanism, with the shared dictionary now at **70 namespaces / 4,000 keys per language at
  exact th↔en parity** (verified 2026-08-31 after the shop-archetype label pass). The nav shell (`AdminSidebar.tsx`/`AdminLayoutClient.tsx`)
  and `admin/login/page.tsx` — both previously flagged here as priority gaps — are converted. The
  remaining 30 files are **not Thai leaks**: they are trivial `layout.tsx`/`loading.tsx` guards with no
  user-visible copy, plus the English-only legacy platform-admin pages (`admin/roles`, `admin/logs`,
  `admin/files`, `admin/posts`/`admin/post/**`, `admin/operations-schedule`, `admin/dev/sql-console`)
  that predate BMS and would need translating *into* Thai rather than out of it. Treat
  [AGENTS.md](../AGENTS.md) § i18n coverage as authoritative for the file-by-file breakdown and for the
  list of Thai strings that a grep flags but that must **not** be "fixed" (brand voice, customer-input
  regexes, CRM tag values, CSV template headers, mock case data); re-run the audit rather than trusting
  any count written down here. The paragraph below records what the first pass did and why.
- **Admin app i18n — first 10 files (2026-08, historical detail)**: the pass that started the work.
  `admin_dashboard`/`admin_orders`/`admin_reports`/
  `admin_settings`/`admin_store_profile`/`admin_report_subscription` namespaces already existed with
  most keys wired; this pass finished the one gap in `admin/dashboard/page.tsx` (the "no `report.view`
  permission" `Alert` was still two hardcoded Thai strings) and fully converted the Inbox surface —
  `admin/inbox/page.tsx` (2,261 lines; new `admin_inbox` namespace, ~150 keys), plus confirming
  `Customer360Panel.tsx`/`admin/inbox/mentions/page.tsx`/`admin/inbox/realtime-diagnostics/page.tsx`
  were already fully converted in an earlier untracked pass (they use `admin_inbox_customer360`/
  `admin_inbox_mentions`/`admin_inbox_diagnostics`, which is why an earlier Thai-character-density
  audit of this codebase mis-flagged them as untranslated — it counted raw Thai characters without
  excluding files that had already moved their copy into the dictionary). At the end of *that* pass the
  dictionary held 30 namespaces and 10 of 78 admin files called `useI18n()` — see the bullet above for
  current numbers.
  Two non-obvious fixes needed while converting `admin/inbox/page.tsx`: (1) several render closures
  reused the loop/prop variable name `t` (`rows.map((t) => ...)`, `tags.map((t) => ...)`) which shadowed
  the `t()` translate function pulled from `useI18n()` — renamed those to `row`/`tag`; (2) `nextAction()`
  returned a `value` string (e.g. `"เช็กสต็อก"`) that other code compared against with `===` to derive
  an AI-intent label — translating `value` directly would have silently broken that comparison, so the
  function now also returns a stable, untranslated `key` (`"confirm_slip"` / `"issue_tracking"` / …) for
  comparisons, keeping `label`/`value` as display-only. **Deliberately left in Thai on purpose, not a
  gap**: customer-facing message content — the AI suggested-reply templates, the composer's quick-reply
  buttons' canned text, and the coupon/product text a staff member inserts into a draft message — stays
  Thai regardless of the admin's UI language, same rule as `applyGenderParticle()`'s ครับ/ค่ะ elsewhere
  in this file (brand voice sent to a Thai-speaking customer must not silently become English just
  because the staff member's own UI is set to English). Regex patterns matching a *customer's* raw Thai
  chat text (e.g. `/สลิป|โอน|ชำระ/`) are correctly left untouched too — they detect words a customer
  typed, not UI copy. Update [AGENTS.md](../AGENTS.md) § i18n coverage (not just this file) after any
  future admin i18n pass, since that section carries the authoritative namespace/file counts.
- **Tenant-scoped Users page**: `/admin/users` now respects the acting tenant when a platform admin
  drills into a shop. In Shop B mode the list/detail/delete/avatar paths are tenant-scoped, so the
  page no longer leaks cross-tenant users or opens a user from another shop by direct URL. The
  empty state now explicitly says when the current shop has no users yet.
- **Support tickets + comments**: `/support` now persists tickets to `support_tickets` and
  `/admin/support-tickets` lets platform admins review the queue, change status, and leave internal
  comments. `support_ticket_comments` keeps the status trail and note history; support topics were
  narrowed to BMS-relevant categories and a fake seed route exists for testing.
- **Batch & Cron ops view**: `/admin/operations-schedule` lists the batch/cron jobs, when they last
  ran, what each one does, and why it exists so operators don't have to guess whether a job already
  ran today.
- **Bulk product import (CSV/XLSX)**: `/admin/products` "นำเข้า" button opens `ImportModal.tsx`,
  which parses the file client-side (`xlsx`) and drives a preview-then-commit flow over one
  mutation, `bmsImportProducts(items, commit)` — `commit:false` validates only, `commit:true` writes
  by looping the existing single-item `upsertProduct()`. No images in the file (added afterward via
  the normal edit form); duplicate SKUs in-file and quota-exceeding imports are rejected as a whole
  rather than partially applied. See
  [docs/business/inventory.md](business/inventory.md#bulk-product-import-csvxlsx) and
  [docs/architecture/api.md](architecture/api.md) for the full rules.
- **Gender-aware Inbox suggested replies**: admins set their gender in `/admin/profile`
  (migration `7.15__bms_users_gender.sql` → `users.gender`, exposed on `bmsMe.gender`); the Inbox
  "AI แนะนำคำตอบ" templates then end with ครับ for male admins and ค่ะ for female/unset (via
  `applyGenderParticle()`). Customer-facing AI brand voice stays ค่ะ and is unaffected.
- **Compact Inbox workspace**: the conversation queue and active-chat header use compact controls
  to preserve message space. Recent orders open in an in-context preview first, with the full Orders
  page available in a new tab. The composer stages one image/file attachment with the text draft;
  the product picker can stage product text alone or product text plus its cover image. The internal
  Products link opens in a new tab for staff, while the public product link is included in the
  editable customer draft. Saved messages render as four compact types: sender-colored text bubbles,
  light image cards, file cards, and public-product cards with cover/price/stock/`ดูสินค้า`; the
  cross-channel `body + one attachment` contract remains unchanged.
- **Inbox mockup-driven redesign (2026-08)**: visual/UX polish only, no schema/permission/payload
  changes — every step was mocked up as an HTML artifact and approved before editing code (see
  `CLAUDE.local.md` for the per-change design rationale). Queue header's quick-filter row is split
  into a scrollable content-filter strip plus a pinned "ของฉัน" chip so it never wraps. The chat
  header's "ผู้ช่วยตอบ"/"แท็ก" controls are two independent `Popover` buttons instead of one toggle
  that expanded both together. The "AI แนะนำคำตอบ" suggestion card is a single-column grid so its
  button row can no longer squeeze the suggested text into a narrow ribbon on mobile. The Customer
  360 panel's own title bar is sticky within its own scroll container (the panel itself no longer
  sets a redundant `position: sticky` with nothing to stick to) and has an explicit background so
  scrolled content cannot show through the gap; its order-card and channel/status badges share one
  `Pill`/`OutlinePill` chip system with the rest of Inbox instead of raw antd `Tag` presets; Quick
  Actions render as icon-led rows with the primary action visually distinct, keeping the same
  permission/disabled/tooltip logic. The in-chat image viewer is a transparent, blurred lightbox
  (not an opaque white card) with icon-only close/download controls, same-styled prev/next arrows on
  every screen size, and no caption or thumbnail strip — sender/time is a small floating chip on the
  image itself. `chatImages`/`movePreview`/`imagePreviewIndex` are unchanged.
- **Inbox read-path performance (2026-08)**: `bmsConversations`/`bmsConversation` now take bounded
  `limit`/`messageLimit`/`eventLimit`/`noteLimit` args instead of returning every row — the list caps
  at `INBOX_CONVERSATION_LIST_LIMIT` (50) and a conversation's detail caps at `INBOX_DETAIL_*_LIMIT`
  (messages 80, events 30, notes 30), all clamped server-side in `lib/bms/inbox.ts`
  (`listSystemEvents()`/`listNotes()`; `listMessages()` already took a limit). Migration
  `7.51__bms_inbox_read_path_indexes.sql` adds tenant/status/recency indexes for the conversation
  list and message reads, plus `pg_trgm` GIN indexes so bounded `ILIKE` search stays indexed across
  conversation previews, customer refs, message bodies, CRM names, and cached channel display names.
  Do not reintroduce an unbounded read on the initial inbox view. The conversation-list row is also
  extracted into a memoized `ConversationListItem`, and the page wraps its derived lists/callbacks
  (`listVariables`, `convVariables`, `visibleConversations`, etc.) in `useMemo`/`useCallback` so a
  poll tick or unrelated state change doesn't re-render every row. The Customer 360 panel now mounts
  ~350ms after a conversation is opened (`customer360Ready`) instead of immediately, so rapidly
  clicking through the queue doesn't mount/query it for chats the operator is just passing through.
- **Operational search on admin pages**: Orders / Purchase / Payment / Shipping now use server-side
  search arguments with debounced live search, while Customers keeps its existing search by
  name/phone.
- **Fulfillment address guard**: LINE/Facebook/Instagram/Web/TikTok Chat orders must have a CRM
  shipping address before either `shipOrder()` or `createShipment()` can move them from `PACKING`
  to `SHIPPED`. Lazada/Shopee are exempt because their address remains in Seller Center. The Orders
  page exposes `hasShippingAddress` and links operators to Customers when the address is missing.
- **Inbox realtime diagnostics**: `/admin/inbox/realtime-diagnostics` is Administrator/platform-admin
  only. `Emit` verifies Redis/WebSocket delivery without writing DB rows; `Create Msg` creates a
  diagnostic Inbox message for the current tenant without sending anything to external platforms.
- **LINE profile display cache**: LINE webhooks now best-effort sync `displayName`/`pictureUrl`
  into `bms_customer_identities` after the critical Inbox write/reply path. Inbox may display the
  cached profile as fallback, but staff-maintained CRM fields stay authoritative.
  See [docs/ui/inbox-diagnostics.md](ui/inbox-diagnostics.md).
- **AI tool-calling (customer + staff assistant)**: Claude now calls real backend tools instead of
  keyword-matching NLU. Customer-facing pipeline (`lib/bms/pipeline.ts`) tries AI tool-calling first
  (falls back to the old deterministic rule-based path only when no AI credentials/quota exist).
  Staff get a separate `/admin/assistant` page (`bmsAssistant` mutation) with the full read/write
  tool catalog, filtered by their own RBAC and re-checked at execution time; every tool attempt is
  recorded as redacted `ai.tool_call` audit metadata. Sensitive actions (refund, cancel, adjust stock, merge
  customers, …) are **propose-only** — the AI prepares a request, a human clicks Confirm, and that
  fires the same permission-gated mutation the admin UI already used. See
  [docs/ai/workflow.md](ai/workflow.md) and [docs/ai/tools.md](ai/tools.md) for the full
  design, and § AI tool-calling in [CLAUDE.local.md](../CLAUDE.local.md) for gotchas/example usage.
- **Deterministic AI routing + eval suites**: unambiguous customer intents (own-order status, payment
  submission, reorder, coupon wallet, and a fully confirmed single-item order) are routed by the
  server through `runApprovedTool()` — the same authorization, argument-validation, and audit boundary
  as model-selected calls, minus provider tool-selection variance. Within one provider loop, a
  repeated successful tool call replays its earlier result instead of writing twice, and every
  customer reply passes one sanitizer that shortens UUIDs and keeps the shop's `ค่ะ` brand voice.
  Verification lives in [`scripts/ai-eval/`](../scripts/ai-eval/README.md): a deterministic runtime
  contract suite (no network/DB) plus a live-model end-to-end suite that asserts backend state — see
  [docs/AI_GUIDELINES.md](AI_GUIDELINES.md#evaluation-checklist). Live evals write real data,
  including `ACTIVE` restock subscriptions from explicit-consent cases, so they run against
  development/sandbox tenants only. The live archetype-commerce-policy coverage is also split into
  per-`businessArchetype` case ids such as `archetype-commerce-policy-mini_mart` and
  `archetype-commerce-policy-fashion`, while `BMS_EVAL_CASES=archetype-commerce-policy` remains a
  selector for the whole group.
- **AI tool catalog — batch 2 (store / documents / forecast / AI-native / outbound)**: the catalog now
  also covers **store profile** (migrations `6.9`/`7.17__bms_store_profile*` — hours/address/policies/
  receiving accounts/shipping config, plus contact email/website/logo/tax id/timezone/country/currency,
  edited at `/admin/settings`; tools `get_store_info`/`get_payment_info`/`get_shipping_estimate` let AI
  answer the shop-info questions customers ask most). **Shop name is a single source** — `bms_tenants.name`
  (the store-profile `store_name` column is deprecated); a shop **Administrator can now rename their own
  tenant name + slug** via `bmsUpdateMyTenant` (self-service, gated `requireTenantAdmin`; plan/active
  remain platform-admin only; **slug is read-only in the UI** — it is now the stable handle in public
  product URLs, while the `bmsUpdateMyTenant` mutation remains available for controlled changes and
  the Settings card sends only the name). Also **documents**
  (`generate_invoice`/`generate_quotation`, `lib/bms/documents.ts`), **forecasting**
  (`forecast_demand`/`predict_stockout`/`suggest_purchase_order`, `lib/bms/forecast.ts` — heuristic
  velocity, always tagged with uncertainty), **AI-native helpers** (`detect_language`, `classify_intent`,
  `summarize_conversation`, `recommend_products`), and **propose-only outbound**
  (`send_customer_message` → `bmsSendMessage`, LINE/Meta only). See [docs/ai/tools.md](ai/tools.md).
- **AI catalog discovery + sales recovery (customer surface)**: three new customer/staff tools —
  `browse_catalog` (broad "what do you sell?" questions), `list_new_arrivals` (reads `created_at`
  fresh on every call, no cache to invalidate), and `find_alternatives` (2–5 verified substitutes when
  an exact product/size is unavailable) — backed by a new sellable-catalog service in
  `lib/bms/products.ts` (`listSellableProducts()`/`resolveSellableProduct()`/
  `findAlternativeProducts()`) that always searches the tenant's active + in-stock catalog by
  name/SKU/barcode/alias/category/brand instead of relying on chat history or the old
  `keywords[]`-substring lookup. Migration `7.33__bms_product_discovery_indexes.sql` adds `pg_trgm`
  GIN indexes (name/sku/category/brand) plus an active/`created_at` index so these reads stay bounded
  without a parallel search store. Out-of-stock/not-found replies (`ai.ts` templates, `pipeline.ts`,
  and the deterministic no-credential fallback) now offer a verified alternative size or product
  instead of ending the conversation at "ไม่มี". `nlu.ts`/`pipeline.ts`'s order-slot memory also
  understands Thai colloquial quantities (`อันนึง`, `สองชิ้น`), in-place corrections (`ขอ 2 แทน`,
  `เปลี่ยนเป็น XL`) that update only the intended slot, and an explicit draft-cancellation phrase
  (`ไม่เอาแล้ว`/`ไว้ก่อน`/`ยกเลิก`) that clears stored slots and stops older turns from being revived.
  See [docs/ai/workflow.md](ai/workflow.md), [docs/ai/tools.md](ai/tools.md), and the new
  `BMS_EVAL_MODE=natural` suite in [`scripts/ai-eval/`](../scripts/ai-eval/README.md).
- **Multi-provider AI: DeepSeek chat + per-tenant BYOK provider choice**: the shared chat/tool-calling
  provider is no longer Anthropic-only — `BMS_AI_PROVIDER` picks the default (DeepSeek is the current
  primary for ordinary customer chat cost reasons), while `BMS_AI_SENSITIVE_PROVIDER` forces sensitive
  staff-assistant turns (refund/cancel/adjust-stock intents, detected by `tools/runtime.ts`) onto a
  fixed baseline regardless of the tenant's own BYOK choice. Migration `7.35` adds a `provider` column
  (`anthropic`/`deepseek` only — Qwen is never a BYOK option) to `bms_tenant_ai_config`; a shop admin
  picks their own BYOK provider on `/admin/settings`' "AI BYOK" card, and changing provider requires
  re-entering that provider's key. Slip OCR is unaffected by a tenant's BYOK choice — it always uses
  the platform-wide shared provider (`BMS_SLIP_READER_PROVIDER`, default Qwen, with an env-configured
  fallback `BMS_SLIP_READER_FALLBACK_PROVIDER`, default Anthropic). Every credential-resolution branch
  (chat and OCR, which use two separate routing-reason vocabularies) now tags its usage event with
  `routingReason`/`configuredProvider`/`effectiveProvider`/`fallbackFrom` so `bmsAiUsageEvents`
  (tenant-scoped, `ai_quality.view` permission) and the platform-wide `/admin/env` "Recent Actual
  Usage" table can show *why* a call used the provider it did, not just which one.
- **Auditable AI usage accounting (2026-08-13, migration `7.82`)**: billing, provider activity, and
  metered cost used to be conflated in one `credits_used`/`estimated_cost` pair, so a multi-round tool
  loop, a validation retry, or an OCR provider fallback was indistinguishable from a customer doing
  more work — and `/admin/billing` filled the gap with client-side *mock* estimators (a hardcoded
  $0.35/credit and a `buildMockLedger()` fabricating grant/usage/top-up rows). `7.82` makes the three
  dimensions first-class columns on `bms_ai_usage_events`: **`billable_credits`** (what the tenant was
  charged — one credit per *logical* request on a finite plan, zero on an unlimited plan),
  **`provider_calls`** (actual provider attempts), and **`actual_cost_usd`** (metered cost attributed
  from provider-reported tokens against the configured rate card — **not a provider invoice**), plus
  `unpriced_provider_calls` for attempts that returned no usage. Cost widens to `NUMERIC(16,8)` so a
  small-but-real per-request cost is no longer rounded to a falsely authoritative `$0`; when *no*
  attempt reports usage, `actual_cost_usd` is `NULL` rather than `0`, and summaries surface
  `unpricedProviderCalls` so partial knowledge is never presented as complete. The backfill classifies
  legacy rows and stamps `meta.usage_accounting_version = '2'` so it is idempotent. Retries and
  fallbacks share one `meta.usage_group_id`, and `requests` counts `DISTINCT usage_group_id` — a
  shared-key Qwen→Anthropic OCR fallback is therefore one billed logical request with two provider
  attempts. Finalization (`finalizeAiUsageEvent()`) is one-shot, so overlapping cleanup paths cannot
  double-add cost; a reservation that ends with `provider_calls = 0` is refunded atomically with a
  `refund` ledger row, and `reconcileStaleAiReservations()` sweeps reservations left `started` for over
  15 minutes (a process that died mid-request) on the same terms. Tenant BYOK key tests are real
  inference calls and are recorded as zero-credit `ai_key_test` events; platform-wide health probes stay
  outside tenant billing entirely. `/admin/billing` now renders the real
  `bmsAiUsage`/`bmsAiUsageBreakdown` fields (`billableCredits`/`providerCalls`/`actualCostUsd`/
  `unpricedProviderCalls`) and the mock estimators are deleted. Wired across chat, pharmacy, follow-ups,
  report generation, BYOK tests, and slip OCR, with regression coverage in
  [`scripts/ai-eval/`](../scripts/ai-eval/README.md) for retries, partial usage, unknown models, and
  provider rate cards. Full contract: [docs/ai/workflow.md](ai/workflow.md). **Migration `7.82` has
  not been applied to production yet.**
- **AI Provider Health**: shared AI providers (Anthropic/DeepSeek/Qwen OCR) used to fail silently —
  a broken key/quota/outage fell back to a template reply or "verify manually," with no alert.
  Migration `7.34` adds a platform-wide (no `tenant_id`) `bms_ai_provider_health` table tracking each
  `(provider, purpose)` combo's real connection status — `anthropic/chat`, `deepseek/chat`,
  `anthropic/ocr`, `qwen/ocr` — written through a single choke point (`finalizeAiUsageEvent()` in
  `lib/bms/aiUsage.ts`, which every shared-key chat/OCR call already passes through), the existing
  `/admin/env` "ทดสอบ" buttons (4 of them — Anthropic Chat, Anthropic OCR Fallback, DeepSeek, Qwen;
  "Anthropic OCR Fallback" is a UI/test-selector string only, not a stored identity — it still writes
  to the same `(anthropic, ocr)` row), a one-click "ตรวจสอบทั้งหมดตอนนี้" button
  (`bmsCheckAllAiProviderHealth`) that refreshes the on-page table without reloading, and a cron
  `POST /api/bms/ai/check-health`. A `connected` row that hasn't been checked within
  `BMS_AI_HEALTH_STALE_MINUTES` (default 60) is reclassified as `stale` at read time only — `'stale'`
  is never written to the DB column itself, and `stale` rows count toward the unhealthy badge same as
  a real error. Visible via a status table and sidebar badge on `/admin/env` (platform-admin only).
  Tenant BYOK keys are intentionally not tracked here. See § AI Provider Health in
  [CLAUDE.local.md](../CLAUDE.local.md).
- **Failure incident alerting**: AI Provider Health only covers *provider connectivity*, so a real
  outage caused by anything else (a missing migration, a Postgres error, a broken reply push) still
  reached customers silently — a live shop's customer got "ขออภัยค่ะ ระบบขัดข้องชั่วคราว" three times
  across a day with the provider table showing all-green. Migration `7.36` adds tenant-scoped,
  append-only `bms_failure_incidents`, written only through `reportBmsFailure()`
  (`lib/bms/failureAlert.ts`). Incidents are classified into two tiers with **different recipients**:
  **Tier A** (the customer saw an error, or got no reply at all) notifies the shop
  (Administrator/Manager plus the conversation's assigned staff) *and* platform admins; **Tier B**
  (degraded quality, the customer still got an answer) notifies platform admins only, because the shop
  cannot act on it. A Tier A code raised on a staff surface is automatically downgraded to Tier B —
  the admin already sees the error on their own screen. Alerting fires on the **first** occurrence and
  is then suppressed by a per-`(tenant_id, code)` cooldown (`BMS_FAILURE_ALERT_COOLDOWN_MINUTES`,
  default 30) rather than the legacy "3 within 10 minutes" burst threshold, which structurally could
  not catch failures hours apart. Delivery reuses the existing `notifications` table + subscription
  (in-app bell and browser notification via `GlobalFailureNotifier`), plus Slack when
  `SLACK_WEBHOOK_URL` is set; there is deliberately no email or LINE-to-owner path yet. Wired at the
  AI tool runtime, the customer pipeline, and the LINE webhook. See § Failure Incidents in
  [CLAUDE.local.md](../CLAUDE.local.md) for the two non-obvious rules (never hook the alert off a tool's
  audit `outcome`; the notification step must stay time-bounded because it is awaited on the
  customer-reply path).
- **Customer reply policy: contextual browsing + configuration-first payment guidance**: two
  small shared policy modules keep the customer surface from inventing things. `browse_catalog` is now
  server-routed for contextual follow-ups ("ดูอย่างอื่น", "สินค้าอื่น", "มีรุ่นอื่นไหม"), excluding the
  products named in the immediately previous reply and offering up to three different in-stock choices
  instead of asking the customer to repeat a product name or size
  (`lib/bms/customerReplyPolicy.ts`). Payment guidance is derived from the shop's actual configuration:
  `lib/bms/paymentConfiguration.ts` treats blank receiving-account rows as unconfigured, so
  `get_payment_info` returns `configured:false`, proactive bank/PromptPay/QR suggestions are stripped
  from the reply, and the customer-surface `submit_payment` tool refuses an unconfigured method
  (`PAYMENT_METHOD_NOT_CONFIGURED`) instead of creating a PENDING payment against a channel the shop
  cannot receive money on. Staff surfaces keep their existing latitude to record other methods.
  Covered by `scripts/ai-eval/customer-policy-contract.test.mts`.
- **Identity-first chat checkout**: after a chat order the AI no longer asks for delivery details the
  shop already has. `getCustomerCheckoutStatus()` (`lib/bms/customers.ts`) reports *completeness* for
  the server-established `(channel, customer_ref)` identity — booleans, an address count, ordered
  `missingFields`, and an address label only when it is a generic allowlisted one such as
  บ้าน/ที่ทำงาน. It deliberately never returns the raw recipient name, phone, or address, so deciding
  whether to ask does not ship CRM PII into a model prompt. Two customer-only tools expose it:
  `get_customer_checkout` (read; also embedded as `checkout` in a successful `create_order` result) and
  `save_customer_checkout_details` (writes only the fields the customer explicitly sent, preserves
  omitted ones, reuses an identical existing address as default instead of duplicating it, audited as
  `customer.checkout_update`). Complete details are reused automatically; incomplete details are
  collected **one field at a time** and payment channels are listed only once delivery is complete.
  Lazada/Shopee report `marketplaceManaged:true` and are never asked for Seller Center data. The
  customer's answer to the deterministic name/phone/address question is server-routed back through the
  same approved save tool, so the flow also completes with no AI credentials or quota.
- **Shared customer identity across general + pharmacy flows (2026-08)**: both surfaces now resolve
  the same tenant-scoped `bms_customers` record through normalized `(channel, customer_ref)` identities
  (`lib/bms/customerIdentity.ts` / `customers.ts`); there is no pharmacy-only customer table and no
  cross-tenant sharing. Migration `7.74` backfills historical orders, conversations, restock
  subscriptions, and pharmacy assessments onto that canonical customer. Own-order history/reorder may
  follow canonical `customer_id` across channels, but customer payment auto-selection is deliberately
  narrower: only a `PENDING` order on the current channel is payable, marketplace payment remains in
  Seller Center, and repeated notices use `submitPaymentOnce()` rather than creating duplicates.
  Pharmacy patient memory reuses only consented, customer-confirmed, relationship-matched safe fields;
  current-message values win and stale age is discarded. Inbox logging best-effort establishes the
  identity even on deterministic/mock/fallback routes so early exits do not leave CRM history unlinked.
- **AI function registry hardening (2026-08)**: `tools/catalog.ts` remains the authoritative registry
  (66 total tools, 21 customer tools at this snapshot). `assertValidToolRegistry()` now fails startup
  for duplicate/non-snake-case names, invalid/duplicate surfaces, sensitive tools exposed to customers,
  or required schema fields that were never declared. Registry-only disambiguation metadata now also
  covers `get_order_status`, `get_customer_checkout`, `save_customer_checkout_details`, and
  `submit_payment`, preserving the canonical-history vs. current-channel-payment boundary. Internal
  identity lookup, payable-order selection, and pharmacy patient-memory helpers are intentionally not
  model-callable tools because model-supplied customer/health identifiers must never become authority.
- **Public customer checkout (`/checkout?t=<signed-token>`)** — ✅ implemented; the wireframe in
  [docs/ui/customer-checkout-wireframe.md](ui/customer-checkout-wireframe.md) is now an
  implementation contract rather than a plan. A successful customer `create_order`/`reorder` sets a
  server-only `createdOrderId` on the tool exec context, and `pipeline.ts` replaces the model's closing
  prose with `orderCheckoutChatReply()` — a backend-built order summary plus the signed link — so the
  model can no longer end a successful order at "wait for an admin". `lib/bms/checkoutToken.ts` signs
  an HMAC binding `tenantId + orderId + exp` (7 days, 30 max) with `BMS_CHECKOUT_SECRET` (falls back to
  `JWT_SECRET`; production refuses to run unsigned), and `lib/bms/checkout.ts` builds a tenant/order
  scoped projection: order lines are read-only, existing CRM delivery details are reused, and only the
  missing fields are collected. `GET/PATCH /api/bms/checkout` reads and saves delivery details;
  `POST /api/bms/checkout/payment` validates token/method/order state and re-decodes the uploaded slip
  with `sharp` (JPG/PNG/WEBP, ≤8 MB) before recording a payment. Amount always comes from the order,
  never the browser. `submitPaymentOnce()` locks the order row and returns an existing
  `PENDING`/`CONFIRMED` payment as `ALREADY_SUBMITTED` instead of duplicating it, while a `REJECTED`
  payment may be replaced. Only `BANK_TRANSFER`/`QR` methods backed by a configured BANK/PromptPay
  account are offered, Lazada/Shopee are rejected as `marketplaceManaged`, and the page **never
  confirms payment** — it creates `PENDING` and a human still clicks Confirm. The route is a public
  bearer link, so it is excluded from the session layer via `skipsSessionLayer()` in
  `ClientProviders.tsx` (not `isAuthPath()`), and responses are `no-store`. Token scope/tamper/expiry
  is covered by `scripts/ai-eval/checkout-token-contract.test.mts`.
- **Revision History**: BMS now has tenant-scoped revision snapshots via migrations `7.0`–`7.14`.
  The `/admin/revisions` page can list recent revisions, inspect a snapshot, and compare two
  versions for products, orders, payments, shipments, and purchase orders (header + line items,
  kinds `purchase`/`purchaseItems`). Product/inventory writes — and now purchase receive/cancel —
  pass the logged-in admin id into `beginTenantTx()`, so new revision rows show the editor label
  instead of `system`.
- **Sales digest reports (email/Slack/LINE)**: each shop can subscribe to an automatic sales
  summary (revenue, order count, top products, breakdown by channel) sent DAILY/WEEKLY/MONTHLY.
  Migration `7.37` adds `bms_report_subscriptions` (one row per tenant, like `bms_store_profile`)
  and append-only `bms_report_deliveries` (one row per channel per send attempt, like
  `bms_audit_log`). `lib/bms/reportDigest.ts` computes all periods with direct UTC+7 arithmetic
  (Asia/Bangkok has no DST, consistent with the rest of the codebase's `Intl.DateTimeFormat`-based
  date handling — no timezone library dependency added); `runScheduledDigests()` is the cron
  entrypoint and is idempotent per `(tenant, period)` via `last_period_key`, so it can be invoked
  at any frequency (e.g. hourly) without double-sending. LINE delivery reuses the shop's own LINE
  OA `access_token` to push to an admin-supplied LINE user id — there is no separate LINE-to-owner
  integration. `sendTestDigest()` lets an admin trigger an immediate send (last 24h as the period)
  without touching the real schedule's `last_sent_at`/`last_period_key`. Configured on
  `/admin/settings` (`ReportSubscriptionCard.tsx`, `requireTenantAdmin` gate — same config-domain
  pattern as `bmsChannels`/`bmsStoreProfile`, no new permission); a platform-admin-only
  `/admin/report-schedule` page audits every tenant's subscription + delivery history. Cron
  `POST /api/bms/reports/send-digest` follows the same `x-cron-secret` pattern as the other two
  cron endpoints and is likewise **not yet scheduled**. See [docs/ui/dashboard.md](ui/dashboard.md)
  and [docs/architecture/api.md](architecture/api.md).
- **Report Center expansion (2026-09-17)**: `/admin/reports` now composes tenant-scoped live facts for
  branch performance, product/cost coverage, payment reconciliation, purchases/suppliers, customer
  repeat behavior, fulfillment, POS controls and the shop-wide loyalty/store-credit/AR balances. The
  shared exporter adds Products, Payments, Purchases, Customers and Operations to the original Sales,
  Inventory and Profit files; branch filtering is carried through screen, POS-return REST reads and
  generated files. Inventory now separates retail value from cost valuation and refuses to present
  missing product cost as zero. A second layer is selected from the server-derived
  `business_archetype`: restaurant table/kitchen/QR facts, pharmacy product-policy and expiry controls
  (never patient or clinical-case data under `report.view`), board-game session/library/pass facts,
  and retail/wholesale variant/pack/lot/serial/wastage/AR emphasis. `SPECIALIZED` exports that layer;
  migration `9.95` expands the persisted generated-report type constraint.
  Migration `9.97` adds immutable sale-time cost evidence to order lines (including resolved recipe,
  bundle and modifier components), with legacy rows explicitly marked as reconstructed or missing.
  The same report now adds like-for-like previous-period comparison, net-payment/cash/ledger
  reconciliation, inventory activity aging and estimated cover, supplier fill rate and approximate
  lead time, discount/promotion signals, and verified paid-customer segments. These facts are shared
  by GraphQL, the admin screen and the downloadable documents; approximate methods are labeled and
  no missing cost is silently converted to zero.
- **Generated reports & document export (2026-08)**: `/admin/reports` now includes an **AI Report
  Generator** card that produces real XLSX/CSV/PDF files for Sales / Inventory / Profit, stores an
  append-only audit row in `bms_generated_reports` (migration `7.53`), and lets staff re-download
  prior exports from the same page. The shared service is `lib/bms/reportEngine.ts`: GraphQL
  (`bmsGenerateReport` / `bmsGeneratedReports`), REST (`POST /api/bms/reports/generate`), and the
  staff AI tool `generate_report` all call the same function so export behavior cannot drift across
  surfaces. Files are persisted through the existing `files`/`STORAGE_DIR` mechanism via
  `persistBuffer()` (`lib/storage.ts`) but must be downloaded through the tenant-gated
  `/api/bms/reports/download/[id]` route rather than `/api/files/[id]`, because these exports may
  contain business-sensitive data. Profit reports use `bms_order_items.cost_amount_snapshot`: new
  orders record resolved sale-time component cost, while migration `9.97` marks legacy backfill as
  `LEGACY_CURRENT` and genuinely missing cost as `MISSING`. The screen/export disclose that evidence
  state, and never turn missing cost into zero. PDF output currently keeps headings in English because `pdfkit`'s default fonts do not
  render Thai glyphs correctly; XLSX/CSV remain UTF-8 and handle Thai data today.
  **Fixed (2026-08)** — three fields were queried but silently dropped before reaching the output
  file: CSV export only ever wrote `doc.sheets[0]`, so a Sales report's "Top products"/"By
  channel"/"By status" sheets were missing from CSV (XLSX/PDF were unaffected, they already
  iterated every sheet); `getSalesSummary()`'s `byStatus` breakdown was fetched from the DB but never
  mapped into any sheet in any format; and the Inventory report's low-stock sheet omitted
  `reorder_point` even though `listLowStock()` already selects it. All three are fixed in
  `lib/bms/documentGenerator.ts` (`buildCsv()` now iterates every sheet with a `# <sheet name>`
  marker line between sections; `buildSalesReportDoc()` adds a "By status" sheet; the inventory
  sheet's column list adds `reorder_point`). If you add a new field to a report's underlying summary
  query, it does not appear anywhere until you also add it to the corresponding `build*ReportDoc()`
  column/sheet list in the same file — the query and the file layout are two separate steps.
- **Email a generated report — `email_report` (2026-08, A3)**: the staff assistant can now do
  "generate this report and email it to X" in one command (e.g. "ขอรายงานยอดขายเดือนนี้เป็นไฟล์ Excel
  แล้วส่ง email owner@example.com"). The file is generated immediately via the existing
  `generateReport()` (not sensitive), but sending it is always a **human-confirmed proposal** — the
  recipient is free text from the chat message and is never independently verified, so the tool only
  proposes; the admin reviews (and can edit) the address in `/admin/assistant` before pressing Confirm,
  which fires the new `bmsEmailReport` mutation. New permission `report.email` (migration `7.54`,
  Manager + Administrator only — deliberately narrower than `report.view`, since exporting data outside
  the system is riskier than viewing/downloading it inside). `lib/mailer.ts`'s `sendEmail()` gained
  optional `attachments` support (both SendGrid and Gmail SMTP paths) to make this possible — no other
  caller passes attachments yet. See § "ส่งรายงานเป็นอีเมล" in [CLAUDE.local.md](../CLAUDE.local.md) for
  the full design and unverified items (migration not yet applied/exercised against a live mail
  provider).
- **Follow-up Automation (`lib/bms/followups.ts`, 2026-08; v2 analytics/queue scoring update 2026-08-11)** — 🚧 **MVP core with v2 visibility**: a configurable
  Rule Engine + Scheduler decides whether to re-engage a customer whose conversation went quiet,
  instead of a fixed timer. Migration `7.52` adds `bms_conversations.last_sender_type` (set by
  `logConversation()`/`sendStaffMessage()`/`sendFollowupMessage()` in `inbox.ts` — the cheap indexed
  signal for "did the customer/staff reply since we scheduled this"), `bms_customers.followup_opt_out`,
  and 4 new tables: `bms_conversation_intents` (append-only intent+confidence log, AI-first with a
  deterministic keyword fallback — a separate 10-value intent set from `nlu.ts`'s customer-chat
  `Intent`, do not conflate them), `bms_followup_rules` (the config surface — intent/enabled/priority/
  delay/max_retry/`message_goal`/`business_hours_only`/template; the scheduler never hardcodes a
  delay or goal), `bms_followup_jobs` (one row per conversation+rule in flight), and
  `bms_followup_history` (append-only send/skip/fail log, like `bms_audit_log`). Cron
  `POST /api/bms/followups/run` (same `x-cron-secret` pattern, **not yet scheduled**) calls
  `runDueFollowups()`, which re-checks every stop condition live at send time (customer/staff replied
  since scheduling, conversation closed, max retry, opted out, rule disabled) — these six are
  **always enforced**, not opt-in per rule; `bms_followup_rules.stop_conditions` is stored/validated
  only for a future workflow engine and is not read by the scheduler yet. AI-drafted messages follow
  a goal → guidance map (Close Sale/Collect Missing Info/.../Support Follow-up — never a bare "are you
  still interested?") with a template/plain-text fallback when there's no AI credentials/quota, same
  AI-then-template shape as `generateResponse()`. `/admin/followup-rules` (CRUD, `followup.manage`)
  and `/admin/followup-queue` (read-only queue/history + manual "run now", `followup.view`) are
  gated by two new permissions, seeded to Manager (both) and Sales (view only). As of **August 11,
  2026**, the queue page also exposes **v2 operator visibility**: a heuristic per-job opportunity
  score (`HOT`/`WARM`/`COOL`) with human-readable reasons, plus 30-day analytics
  (`bmsFollowupAnalytics`) for reply rate, order-after-follow-up rate, top goals/intents, and a
  daily trend. The cron route `POST /api/bms/followups/run` now also records run history in
  `bms_job_runs` under the key `followups`, so `/admin/operations-schedule` can show actual
  scheduler invocations in addition to per-message outcomes from `bms_followup_history`.
  **Still deferred on purpose** (see `CLAUDE.local.md` § Follow-up Automation for why): the
  multi-step branching Workflow Engine + visual Workflow Builder, and a truly **decision-driving**
  numeric scoring model that replaces rule selection rather than merely helping operators prioritize
  the queue. `business_hours_only` is a fixed 09:00–18:00 Asia/Bangkok approximation, not a parse
  of the shop's free-text `businessHours` (no structured open/close schema exists yet). **Not
  verified against a live DB in the session that built it** — `tsc` passed but the migration was
  never applied/exercised end-to-end; verify before relying on it.
- **Redis infrastructure hardening (2026-08)**: the legacy social-media auto-publish job queue
  (`packages/social-queue`, `packages/events`, `apps/web/scripts/social-worker.mjs`, `/admin/queue`)
  was removed entirely — it published blog/community posts to Facebook, was unrelated to BMS, and had
  no consumer left worth keeping. What's new instead: `apps/web/lib/cache.ts` (generic fail-open
  read-through Redis cache, applied to `getStoreProfile()`), `apps/web/lib/redisSession.ts`
  (Redis-backed revocation for the admin `ADMIN_COOKIE` JWT — logout now actually invalidates a
  session instead of only clearing the browser cookie; enforced once in `createContext()` in
  `app/api/graphql/route.ts`), and Redis persistence (`--appendonly yes` + a named volume in
  `docker-compose.yml`, inherited by dev/prod). `apps/web/lib/pubsub.ts` now re-exports the single
  shared `RedisPubSub` instance from `packages/realtime` instead of opening a second one. See "Redis
  usage" in [AGENTS.md](../AGENTS.md) for the invariants (what's cached vs. never cached, fail-open
  design, what's *not* covered — community/`USER_COOKIE` logins are still stateless JWT with no
  revocation). Redis auth is now **opt-in** rather than absent: setting `REDIS_PASSWORD` makes the
  compose redis service start with `requirepass` (unset = unchanged, no password), and `REDIS_URL`
  must carry the credential too. **Still not done**: TLS — use `rediss://` and terminate properly
  before Redis leaves the host it shares with `web`.
- **Multi-instance readiness (2026-08)** — ✅ every piece of per-instance state that would break
  running more than one `web` (or `ws`) container is gone, with every default preserving
  single-instance behavior — nothing here requires setting a new env var to keep working exactly as
  before. See § Multi-instance readiness in [CLAUDE.local.md](../CLAUDE.local.md) for the full list
  (pg pool sizing on both `web` and `ws`, Redis-backed rate limiting, the `lib/storageDrivers/`
  abstraction with a `local`/`s3` driver, two cron jobs that used to read-then-act and could
  double-send under concurrent schedulers, and removal of a second unused Postgres pool inside
  `apps/ws`). Verified against real Postgres/Redis/MinIO, not just `tsc` — see that section for what
  each test actually proved. Not yet done: an end-to-end run with `STORAGE_DRIVER=s3` through the
  app itself, and adding replicas/LB to any compose file (a topology decision, not a code change).
- **Authentication identity + social-login hardening (2026-08)**: `lib/auth/identity.ts` is the
  shared public-login/register contract: trim + Unicode NFKC + lowercase for username/email,
  server-side username/email/phone/password validation, reserved system handles, and bcrypt's
  72-byte effective password bound. Migration `7.75` canonicalizes stored values and adds unique
  indexes on `lower(btrim(email))` / `lower(btrim(username))`; it intentionally aborts if historical
  case-only duplicates exist rather than merging security principals. `Admin`/`admin`/`aDmin` are
  therefore one login identity, while public registration rejects `admin` entirely. Public
  registration no longer creates a session before email verification, public Subscribers cannot get
  an admin cookie, missing-account password checks use a dummy bcrypt hash, and auth endpoints have
  bounded IP + hashed-identity limits (Redis-backed since the multi-instance pass above, so the
  limit is fleet-wide; it degrades to the old per-instance window if Redis is unreachable rather
  than failing open). Mobile login is implemented; email verification/password reset consume tokens
  atomically. Google ID tokens must be verified with `google-auth-library` (never decoded-only), and
  Facebook debug-token `app_id`/`user_id` must match. `FACEBOOK_APP_SECRET` is server-only; Compose
  accepts the old public-named env only as a temporary value fallback without exposing that name to
  the app runtime. See [docs/architecture/api.md](architecture/api.md).
- **Cron/batch run history (2026-08)**: `/admin/operations-schedule` (platform-admin only) used to
  only describe what a job is *supposed* to do by reading source files — it explicitly said it had no
  real run history. Migration `7.55__bms_job_runs.sql` + `lib/bms/jobRuns.ts` (`recordJobRun()`/
  `recordExternalJobRun()`) now record every invocation (status, duration, output/error) of the
  cron-secret-gated endpoints (`orders/release-expired`, `channels/check-health`, `ai/check-health`,
  `reports/send-digest`) and, via a new `POST /api/bms/jobs/report-run` write-back endpoint, the
  `daily-log-triage` GitHub Action too (only if `BMS_APP_BASE_URL`/`BMS_CRON_SECRET` are set as repo
  secrets — otherwise that one step just skips itself). The page now shows a real "Last run"
  status/history per job and flags a `running` row stuck past 30 minutes as needing attention. Still
  requires applying migration `7.55` before any run shows up, and still doesn't give any of those
  endpoints an actual external scheduler — this only makes existing/future invocations observable, it
  doesn't schedule them (see the unchanged "ตั้ง cron schedule จริง" item in Roadmap remaining below).
  Note: this migration was renumbered from `7.53` to `7.55` while merging `feat/redis-infra-improvements`
  into `feat/report-generation`, because `7.53` was already taken by
  `7.53__bms_generated_reports.sql` on this branch; `7.54` is `7.54__bms_report_email_permission.sql`.
- **Carrier shipment booking + tracking sync (2026-08)** — 🧪 **safety layer complete, live Flash/Kerry
  request shapes still unverified**: `bms_shipments` now carries carrier-integration state (migrations
  `7.76`/`7.77` — `external_shipment_id`, `carrier_last_synced_at`, `carrier_tracking_source`,
  `carrier_booking_status`/`_error`/`_attempted_at`) plus a normalized event history in
  `bms_shipment_tracking_events`. `createShipment()` commits the local fulfillment transaction and
  releases its order/inventory locks **before** any carrier call, then books with the shipment UUID as
  a stable idempotency key; a failed/unconfigured/`not_implemented` carrier is persisted as a visible,
  retryable state (`bmsBookShipmentLive`) instead of silently looking like a successful manual
  shipment. `bmsSyncShipmentLive` (and cron `POST /api/bms/shipping/sync-carriers`, recommended every
  15 minutes, **not yet scheduled** — it does record its run into `bms_job_runs` as
  `carrier-tracking-sync`) re-locks and re-checks the shipment after the network call, writes
  status + events atomically, never regresses a status or touches a terminal
  `DELIVERED`/`RETURNED`/`CANCELLED` shipment, and keeps only HTTPS label URLs. Staff supplying a
  tracking number at creation, and Lazada/Shopee orders, skip carrier booking entirely (already
  created externally / marketplace-managed). Every carrier call is bounded by a 10-second timeout and
  normalized into a typed result — adapters never throw. **What is still not real**: Flash and Kerry
  remain mock-ready scaffolds; `getStatus()` reports `not_implemented` even with a key set, because
  neither merchant contract (base URLs, auth/signing, consignment rules, callbacks) has been obtained
  and this codebase does not guess payload shapes — same lesson as the Lazada/Shopee webhook
  placeholder. Mock mode is tagged `source: "mock"` end-to-end and refuses to run in production. See
  [docs/integrations/carriers.md](integrations/carriers.md) for the live-enablement checklist.

- **Shop owners (Manager role) manage their own staff (2026-08)** — ✅ implemented; previously only a
  tenant `Administrator` or a platform admin could touch users, because user CRUD predates the
  permission engine and gated on a hardcoded `ctx.admin.role === "Administrator"` string. Now a
  **two-layer** model: new permission keys `user.view`/`user.manage` (`BMS_PERMISSIONS`, seeded to
  `Manager` per-tenant by migration `7.78`) decide *whether* the Users module opens, and a separate
  code-level role rank (`lib/bms/staffRoles.ts`: Administrator 100 · Manager 60 ·
  Sales/Warehouse/Staff 20 · Subscriber 0, enforced by `lib/bms/userAdmin.ts`) decides *which rows*
  may be touched and *which roles* may be assigned — **strictly below the actor's own rank**, which
  in one rule blocks self-escalation, peer-Manager password resets, and peer demotion. `Administrator`
  and platform admins short-circuit permission/rank checks for non-platform targets. Three rules there
  are load-bearing: the target's role is always re-read from Postgres (never trusted from the request); a
  row with `is_platform_admin` is untouchable by another account regardless of rank (a platform admin is an ordinary
  `users` row carrying a `tenant_id`, so a low-ranked one inside the shop would otherwise be a
  password-reset takeover path); and the requested role is resolved against `roles` **before** any
  write with unknown names rejected — because the trigger `trg_users_sync_role_and_role_id`
  (`db/migrations/001_normalize_roles_phase1.sql`) silently `INSERT`s a *new global role row* for
  unrecognized `users.role` text, so `upsertUser` now writes `role_id` only and both raw-text write
  paths are deleted. `/admin/permissions` stays `requireSuper`, so a Manager can never grant itself
  `user.manage`; unticking it there is the kill switch. User CRUD also now writes `bms_audit_log`
  (`user.create`/`update`/`delete`/`delete_bulk`, plus `user.manage_denied` on refusals — never the
  password hash) so the shop Administrator can see what their Manager did; the previous `system_logs`
  entries are unchanged. User quota checks now lock the tenant row in the create transaction, while
  the mandatory `reassignStaffConversations()`-before-delete runs in the delete transaction and
  excludes every member of a bulk-delete set from reassignment. Full rules:
  [docs/architecture/api.md](architecture/api.md) § RBAC. **Not yet verified against a live DB** —
  `tsc` + `next build` pass, but migration `7.78` has not been applied or exercised end-to-end.

- **System Health page + request metrics (2026-08)** — ✅ implemented, **no migration, no new
  permission**: `/admin/system-health` (platform-admin only, gated by `requirePlatformAdminPage()` in
  its own `layout.tsx` like `/admin/env`) is a single read-only page answering "how is the system doing
  right now", which previously required visiting four separate pages. `lib/bms/systemHealth.ts` is a
  composition layer — it reuses `listAiProviderHealth()` and `listLatestJobRunPerJob()` unchanged, and
  only adds reads that genuinely did not exist: Postgres vitals (`pg_stat_activity` connections,
  longest running query, DB size), a Redis PING/INFO, a **cross-tenant** view of Channel Health
  (`channelHealth.ts` is tenant-scoped only), and a list of `bms_failure_incidents` — that table
  (migration `7.36`) had shipped with no list page at all, visible only through bell/Slack
  notifications. Every read returns `{ok:false, error}` rather than throwing, so an unapplied
  migration degrades to one warning card instead of a 500 on the whole page.
  **Latency/error-rate instrumentation** is the second half: `graphql/metricsPlugin.ts` (one Apollo
  plugin registered in `app/api/graphql/route.ts`) records duration + error code for every GraphQL
  operation into Redis via `lib/bms/requestMetrics.ts`, surfaced as a p50/p95/p99 + error-rate table
  with a 15min/1h/3h window selector. Storage is deliberately Redis histogram buckets, not a Postgres
  table: one row per request would add write load to the very database the page exists to diagnose,
  raw samples would be unbounded in memory, and an in-process `Map` would report per-instance numbers
  the moment a replica exists (`HINCRBY` merges across instances for free). Consequences to keep in
  mind: percentiles are **approximations** interpolated from bucket boundaries, and all metrics are
  lost on a Redis restart (TTL 4h). The table sorts by *total* time (calls × avg) by default, not p95,
  because a fast operation called constantly usually costs the database more than a slow one called
  rarely. **Not covered yet**: which SQL statement is slow (needs `pg_stat_statements` — now preloaded
  in `docker-compose.yml`, but requires a Postgres restart plus `CREATE EXTENSION` per database before
  any data exists), REST route timing (Next App Router has no central place to time a route handler;
  `recordRequestMetric()` already namespaces by name prefix so `rest:/api/bms/...` needs no code
  change), and container CPU/memory (skipped on purpose — it would require Docker socket access).
  **Not yet verified against a live browser** — `tsc` + `next build` pass and the percentile math has
  13 passing unit-style cases, but the docker stack wasn't running on the machine that built this, so
  the page itself, and the new cross-tenant channel-health/failure-incident queries, have never run
  against a real DB. See § Observability in [AGENTS.md](../AGENTS.md).

- **Point of Sale + Thai tax invoicing (2026-08)** — ✅ implemented, migrations `7.84`–`7.98`, fully
  documented in [docs/business/pos.md](business/pos.md): a device-token-paired counter screen
  (`/pos`) sells against a location/lot/pack-aware inventory model. Build order was locations → lots
  → product packs (`7.84`–`7.86`) → POS devices/shifts (`7.87`) → VAT/tax documents (`7.88`, `7.89`)
  → cashier PIN (`7.90`) → returns/refund settlement (`7.91`) → cashier-only accounts (`7.92`) →
  per-size pack barcodes (`7.93`) → e-Tax submission queue (`7.94`) → credit notes/cash rounding
  (`7.95`), then a side-rail layout pass restyled the till for a fixed 768px screen. A device token
  identifies tenant/location; a cashier PIN identifies every action, checked server-side per
  mutating route against its own permission (`pos.sell`, `pos.shift.open/close`, `order.return`,
  `payment.refund`). Settlement (stock, FEFO lot consumption, tax document issuance) is one atomic
  transaction; idempotency keys make sale/return/refund-settlement writes safe to retry. Refund
  allocations split cash (immediate) from non-cash (pending until confirmed), and a shift can't
  close with one pending. Tax documents are immutable snapshots — changing tax settings only affects
  bills issued afterward; cash rounding applies only to fully-cash bills and never touches the VAT
  base. e-Tax XML submission to the Revenue Department (`lib/bms/etax/*`, `7.94`) is a separate
  background queue, gated off by default, with no real signing/submission provider wired up yet —
  its cron route also authenticates differently (`x-job-token`) and doesn't yet record into
  `bms_job_runs` like the rest of the cron endpoints do. ESC/POS printing and cash-drawer kick over
  WebUSB (`lib/pos/escpos.ts`) are written but have never been run against real printer hardware.
  `7.96` adds membership tiers, a loyalty ledger, layered discounts, POS member lookup, and the daily
  expiry/tier-review job. `7.97` adds parked bills, audited drawer cash movements, two-person voids,
  and X/Z shift reports. `7.98` adds two-step inter-branch transfers and snapshot-difference stock
  counts, with separate permission to apply a variance. Operator details and go-live checks are in
  [docs/business/pos.md](business/pos.md) and [docs/business/inventory.md](business/inventory.md).
  Full invariants: [docs/agent-invariants.md § POS and tax](agent-invariants.md#pos-and-tax).
  `9.5` (2026-08-20) closed a retry gap the other write paths already had: standalone drawer cash
  in/out had no idempotency key, so a lost response could move the same cash twice. The same pass
  fixed four correctness bugs found on recheck: serial-number dedup now spans the whole bill instead
  of one line at a time, and the in-transaction write that marks a serial `SOLD` is race-safe against
  two bills claiming it at once; deposit settlement now requires the reserved order's own serials
  instead of accepting an empty list; the shift report is scoped to the requesting device and counts
  sales directly off `COMPLETED`/`RETURNED` orders instead of subtracting voids after summing every
  status; and a split cash+card refund on one return no longer doubles its count and total.

- **Multi-store stock capabilities (`9.40`–`9.41`, 2026-08-31)** — Added additive archetype presets
  for pet supply, building materials, and restaurants; tenant capability overrides; product stock
  policies; integer-base measured goods; versioned recipes/modifiers; immutable order consumption
  snapshots; kitchen tickets; and audited wastage. `createOrder()` now resolves and reserves actual
  component lines once, while every existing reserve/release/ship/return/FEFO/movement path continues
  through `bms_order_stock_lines`. POS prefix-22 scale labels are mapped and re-parsed server-side;
  price-embedded prefix-21 labels fail closed. Legacy direct/bundle orders keep their original view
  fallback. Migrations were applied twice against local Postgres; pure and DB contracts cover preset,
  snapshot, recipe/modifier reserve+cancel, and weighed-label mapping.
  Three Admin pages ship with it — `/admin/stock-models` (capabilities + per-product model + recipes
  and modifiers), `/admin/wastage`, and `/admin/kitchen` — all bilingual and reachable from the
  sidebar. Stock Models and Wastage sit in the shop group behind `product.view`; the kitchen board
  appears only for the restaurant archetype, the one preset that turns `KITCHEN_WORKFLOW` on. No new
  permission: model edits reuse `product.edit`, ticket moves `order.ship`, write-offs `stock.adjust`.
  A recheck then found three failures the feature tests had not touched: `9.42` widens
  `bms_stock_movements_type_check` for `WASTAGE` (without it every write-off rolled back), and both
  `createShipment()` and `releaseExpiredOrders()` were still moving stock straight from
  `bms_order_items` — broken for bundles since `8.8`, and for every menu bill after `9.40`. The
  view invariant is now enforced by `scripts/order-stock-lines-contract.test.mts` instead of prose.
  A POS-focused pass then found the register half had never worked end to end: `parsePosSaleLines()`
  is an allowlist and dropped both `modifierCodes` (options deducted nothing, silently) and
  `scaleBarcode` (weighed lines priced as one base unit, so every such bill died on
  `PAYMENT_MISMATCH`); a scale-shaped barcode that mapped to nothing made that product unscannable
  instead of falling through to the ordinary lookup; `inStoreBarcode()` could mint codes in the two
  prefixes the scale owns; and the cart line, the line amount and the customer display each computed
  a weighed line differently from the bill total.
  A follow-up pass on "does the register differ by shop type" answered mostly no — one code path,
  six fixed tabs, and only the pharmacy archetype changes the sale itself — and closed what that
  exposed: eight of the thirteen capability flags were switches nobody read (they now render as
  detected status and refuse to be written, with `store-capability-gates-contract` keeping the
  switch list equal to the real gates); kitchen tickets were created from `stock_policy` alone, so a
  shop using recipes only to deduct ingredients accumulated tickets no page showed, and the sidebar
  entry now follows the same `KITCHEN_WORKFLOW` flag that creates them; and the register now reports
  how many lines went to the kitchen instead of leaving the cashier to walk over and ask.
  A final audit of the three new shop types confirmed both database constraints, the signup and
  settings pickers, and the `businessType` mapping already covered them, and that pre-`9.40` shops
  are untouched — proven rather than argued, by a contract that builds a shop with an old archetype
  and no `9.40` rows, sells from it, and flips its archetype without its stock changing meaning. It
  also found three switch statements the new types had never been wired into (AI examples and the
  onboarding checklist), plus two older gaps of the same shape: `b2b_wholesale` had four translated
  checklist lines no case ever selected, and `pharmacy` had none of its own at all.
  Clearing the last outstanding items turned up two failures older than this work. Two sales rung on
  the same shift at the same moment deadlocked, because `createOrder()` reserved stock and only then
  touched the shift row through the `pos_shift_id` foreign key, while `finalizePosSale()` locks the
  shift first — opposite orders, so a retry racing its own original could take both down;
  `createOrder()` now takes the shift lock the key check will need before it reserves anything. And
  the unpaid-order cron ran as one transaction across every tenant, so a single unreleasable bill
  rolled back the whole sweep and met the same bill again next run — it now sweeps one bill per
  transaction and reports the ones a human has to look at.
  One more pass over the operational half found four faults nothing had exercised. The kitchen board
  asked for tickets oldest-first under a row cap, so a restaurant that had pushed more tickets than
  the cap was served the oldest — all long since eaten — and no new ticket could ever appear again:
  the board now shows open work plus the last 12 hours of served tickets, drops cancelled ones
  entirely, and lets the cap discard history rather than today. Voiding or cancelling a bill left its
  tickets open, so the kitchen cooked and binned food for a refunded bill with nothing on the board
  saying why; both paths now close their tickets in the same transaction as the refund. The write-off
  path moved `bms_inventory` without touching `bms_inventory_lots`, breaking the invariant `lots.ts`
  depends on for exactly the flow discarded stock uses — a binned expired lot kept its quantity, FEFO
  offered it again, and the reconcile job reported drift with nothing to trace it to; write-offs now
  consume the soonest-expiring lot first without skipping expired ones, and refuse outright when the
  lot rows are short of the summary row. Lastly the two capability mutations checked only for an
  admin session while the screen hid their switches behind `product.edit` — a hidden button is not a
  gate, and these switches change how every bill in the shop is deducted.
- **Atomic restaurant round replacement (2026-09-01, no migration)** — sending a later kitchen
  round no longer commits the release of the previous PENDING order before attempting its
  replacement. `createOrderInTx()` now exposes the existing order builder to a caller-owned tenant
  transaction, so the old order/key/reservation, the new whole-check reservation, new kitchen
  tickets and the check link commit or roll back together. An insufficient later round keeps the
  earlier reservation intact for food already being prepared. Whole-check cancellation now applies
  the same boundary to order cancellation, released stock, stopped tickets, the closed check and its
  audit. The public `createOrder()` contract and ordinary callers remain unchanged.
- **Support diagnostics (`9.46`, 2026-09-01)** — authorised shops can export or explicitly send a
  seven-day diagnostics bundle containing an allowlisted local activity timeline, tenant system
  errors, failure incidents and business audit, and sending creates a `SUP-*` platform ticket. Sent
  bundles are private, checksummed, and lose Support download access after 90 days; a
  cron-secret-gated, multi-instance-safe retention worker then physically deletes the private object
  through the configured storage driver. The legacy fleet-wide log APIs are now
  platform-admin-only, and restaurant add/remove item decisions are audited in their transaction.
  Recheck corrected two role/RLS defects before any database saw the migration: the platform
  download joined `files` under `bms_app`, a grant `9.28` had revoked on purpose, so it could only
  ever fail; and the new tables used a stricter policy than `4.2`, which matches zero rows for the
  table owner under forced RLS and would have left the fleet-wide retention worker purging nothing
  while reporting success. A caller-supplied range now answers 400 instead of a 500 that pages ops.
- **Restaurant core completion (`9.45`, 2026-09-01)** — modifiers now carry a server-owned,
  non-negative surcharge per menu unit. `createOrderInTx()` resolves it from the active tenant
  catalog and snapshots it into line pricing, preserving VAT/receipt/commission/return arithmetic;
  `/admin/stock-models` edits it and `/pos/restaurant` previews it. Restaurant checkout now accepts
  split tender through the existing POS payment settlement, and its KDS auto-refreshes the
  branch-scoped queue every five seconds. Floor setup, kitchen transitions and whole-check
  cancellation use new semantic permissions instead of borrowing `pos.device.manage`, `order.ship`
  and blanket `pos.sell`. A follow-up hardening pass locks the check and reservation order across
  instances during settlement, makes paid-response replay same-register-only, rejects stock
  modifiers outside RECIPE instead of ignoring their ingredient deltas, and makes commission use
  named-pack revenue rather than base-unit multiplication.
- **Approver visibility at the counter (2026-08-31, no migration, no new permission)** — every
  approver picker at `/pos` filtered the staff list on "has a PIN" alone, so a cashier could pick a
  colleague who could not approve and only found out after that person had typed their PIN in front
  of the customer. The session now carries `approvers` — everyone holding a counter-approval
  permission, with the set they hold — kept deliberately separate from `cashiers` (filtered to
  `pos.sell`), because a manager who never stands at a till would otherwise vanish from the one list
  where they matter. Holders without a PIN stay listed and disabled, saying why. All 25 permission
  refusals now name the job in words staff use plus the roles in that shop that hold it, never the
  raw permission id, and end with the way forward. The filtered list is UX only: every route still
  re-checks the approver server-side.

- **Production realtime audit and accepted design (2026-09-10, documentation only)** — inventoried
  all GraphQL subscriptions, publishers, React consumers, polling fallbacks, authentication paths,
  and transaction boundaries. The audit found production blockers in tenant/permission enforcement,
  client-selected chat/user scopes, session lifecycle, operation/connection bounds, observability,
  and direct Pub/Sub durability. [ADR 001](architecture/decisions/001-transactional-realtime-invalidation.md)
  accepts short-lived HTTP-minted WS tickets plus scoped invalidation envelopes and a transactional
  outbox, while keeping `apps/ws` database-free and retaining polling until recovery/load gates pass.
  No runtime behavior or database schema changed in this phase. See the
  [audit and phased plan](architecture/realtime-production-audit.md).
- **Mobile GraphQL/WS architecture inventory (2026-09-10, documentation only)** — classified all 76
  BMS and 41 POS REST routes into permanent HTTP surfaces, existing GraphQL compatibility paths, and
  missing mobile/POS contracts. Normal React Native commands and reads converge on HTTPS GraphQL;
  WebSocket remains a scoped invalidation channel; webhook/file/export/cron/signed-public flows stay
  REST. The retail/restaurant POS REST APIs remain intact until device-scoped GraphQL authorization,
  parity tests, and staged client migration are complete. See
  [mobile-graphql-ws-realtime.md](architecture/mobile-graphql-ws-realtime.md).
- **Shared realtime event contract (2026-09-10, no migration)** — `packages/realtime` now owns the
  closed event-type/rule union, versioned minimal envelope, tenant/location/user/device topic
  builders, runtime payload validation, safe logging projection, publish/subscribe helpers, fixtures,
  and bounded client deduplication. Routing scope is server-shaped and topic segments reject
  separators. Payloads accept only event-specific scalar hints and reject PII/clinical/evidence keys.
  The existing legacy publishers are unchanged pending the transactional-outbox phase.
- **Transactional realtime outbox (`9.70`, 2026-09-10)** — business services can insert a validated
  invalidation with their existing tenant transaction. A narrow non-login dispatcher role claims
  committed rows with a lease and `FOR UPDATE SKIP LOCKED`; Redis delivery happens after claim commit,
  ack is bound to event/claim token, and failures use bounded backoff before visible `FAILED` state.
  The guarded dispatch route records job-run evidence and all three compose files carry the worker
  controls. Pure dispatcher/migration contracts pass; the local DB contract exists but has not run in
  this environment because no disposable Postgres is available.
- **Realtime gateway security hardening (2026-09-10, no migration)** — browsers and native clients
  now obtain a short-lived signed ticket from HTTP after authoritative session checks. The WS
  gateway no longer chooses scope or tenant from connection parameters/cookies, rechecks admin
  revocation, closes expired tickets, permits subscription operations only, bounds connection and
  payload cost, validates origins, and exposes Redis-aware readiness plus graceful drain. Inbox
  requires `inbox.view`; user feeds bind to the authenticated subject. Unsafe legacy chat/post
  resource fields are disabled in production pending membership capabilities. Polling is retained.
- **Mobile/POS GraphQL server contract (2026-09-11, no migration)** — `/api/graphql` now recognizes
  a distinct `pos` device principal from a Bearer device token without treating it as a user.
  `graphql/bmsPosDevice.ts` provides named read and command operations for every normal retail,
  restaurant, kitchen, shift, drawer, member, purchase and pharmacy-handoff POS route; each derives
  tenant/location/device server-side and preserves cashier PIN, named permission, distinct approver,
  idempotency, audit and service transaction boundaries. `graphql/bmsMobileOperations.ts` closes the
  inventoried staff-mobile gaps for stock transfers/counts, restaurant requests, store credit,
  commissions and POS-return reports. REST remains for binary/export/diagnostic transports and as a
  browser-POS compatibility layer. The realtime ticket endpoint accepts the same Bearer credential;
  WS still carries invalidations only. See the [native client contract](architecture/react-native-graphql-client.md).

- **Dedicated POS runtime readiness (`10.187`)** adds a device-token index and a public, rate-limited
  health probe. The optional Compose profile shares the Web image, PostgreSQL and Redis.
  [POS runtime rollout checklist](architecture/pos-runtime-readiness.md#activation-checklist)

**Roadmap remaining:** TikTok send API · email/voice outbound · live Flash/Kerry carrier adapters
(booking/label/tracking plumbing is built and hardened — see "Carrier shipment booking + tracking
sync" above; what's missing is the carrier-issued merchant contract and credentials, then following
[docs/integrations/carriers.md](integrations/carriers.md)) ·
AI OCR (beyond payment-slip verify) · ML-grade forecasting (current is heuristic) · WhatsApp AI ·
Shopee/Lazada signature verification against real Open Platform docs · configuring
`BMS_APP_BASE_URL` and `BMS_CRON_SECRET` in GitHub so `.github/workflows/bms-cron.yml` can trigger
the seven scheduled endpoints (including `loyalty/maintenance`) instead of silently skipping them ·
adding a password/TLS
to Redis before a real
production deploy (see "Redis infrastructure hardening" above) · Follow-up Automation's Workflow Engine,
decision-driving scoring model, and deeper analytics/dashboarding beyond the current queue summary
(see above) · finishing admin i18n (48 of 78 admin `.tsx` files are bilingual; the remaining 30 are
layout/loading guards and English-only legacy platform pages — see [AGENTS.md](../AGENTS.md) § i18n
coverage before assuming any of them is a leak) · restarting Postgres to make the already-preloaded
`pg_stat_statements` take effect (plus `CREATE EXTENSION` per database) so `/admin/system-health` can
add a slow-query card · instrumenting remaining REST routes not yet covered by `withRouteErrorLog()`
· deciding whether container CPU/memory belongs on `/admin/system-health` given the Docker-socket
access it would require.
