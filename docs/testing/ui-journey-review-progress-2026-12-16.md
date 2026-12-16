# UI Journey Review implementation ledger

Branch: `codex/ui-journey-review-plan` · Started 2026-12-16 · Base commit `d822336bd8a517d0ba6914fdfeeb296047b87721`. Review runs record a separate worktree fingerprint when the tree is dirty.

| Work | Status | Evidence / limit |
| --- | --- | --- |
| Existing surface and test inventory | VERIFIED | `scripts/ui-journey/coverage.mjs` inventories 97 browser entries, repository contracts and native source tests; `flows.json` has 17 named flows across Web, backend, POS and both Kiosk shells. Candidate tests do not imply feature acceptance. |
| Versioned journey format and validator | VERIFIED (source) | `schema.mjs` requires tenant scope, privacy classification, reviewer and capture context, then checks DAG, image bytes, checksum, local real paths and revision-matched passing result JSON. `uiJourneyBundle.ts` repeats checks and rejects pending privacy review at publication. Pure validator and bundle contracts pass. |
| Opt-in browser capture and CLI | VERIFIED (source) | `--review` preserves named captures only when requested. Ordinary browser gate behavior remains unchanged. `run-check.mjs` records a pure contract with the same worktree fingerprint; `assemble.mjs`, `cli.mjs` and `pack.mjs` create a local private review and a separately confirmed publish bundle. |
| Four review slices | VERIFIED (partial fixture evidence) | Checkout invalid link, POS stock rejection, retail Kiosk uncertain retry, and restaurant Kiosk staff acceptance/retry were recaptured after the mobile viewer fix. Each was assembled, validated, built and packed from fingerprint `d822336bd8a5-dirty-f142c11b3d43`. Four review browser runs and four matching pure checks exited 0. The final static viewers passed 1280px/390px browser inspection: no page errors, external requests or page overflow; backend and unverified gap cards were visible. These remain partial slices, not end-to-end payment or stock proof. |
| Private admin publishing and read-only viewer | VERIFIED (source), BLOCKED (DB) | Platform-admin routes, same-origin bounded writes, private byte storage, publish/revoke audit in one transaction, list/detail, pre-publication image preview and i18n are implemented. Final-build anonymous checks: all five API operations returned 401; list/import/detail routes redirected to `/admin/login` at 1280px and 390px without page overflow. Target DB migration, authenticated publish/revoke and screenshot streaming remain unverified without a disposable database. |
| Full surface coverage registry | VERIFIED (inventory) | Every listed surface has named flows and explicit gaps. Native source tests, hardware and provider states are not promoted to observed. |
| Verification and documentation | VERIFIED (available suites) | Final Web pure suite: 4,286 pass, 0 fail, 6 skip across 4,292 tests / 493 files. Web browser PR catalog: 85/85 pass. Final production build, typecheck, release-feature and regression-inventory checks passed. Mobile typecheck and 68 Jest suites/537 tests passed; Desktop 190/190 and Kiosk Desktop 14/14 Node tests passed. Android source tests are blocked: no Gradle wrapper or Gradle executable on this host. |

## Acceptance still outside this source change

The combined `npm run gate` attempt exited 1 during an intermediate build because an origin guard was placed in GET. That typo was fixed. Its pure stage passed, and the final source was then verified with a separate full pure run, production build, typecheck, release/inventory checks and the complete 85/85 PR browser group. There is no claim that the combined command itself exited 0.

- Migration `10.169` has not been applied to a disposable or production DB. Docker daemon is unavailable here; no RLS/grant/transaction claim is based on a live DB run.
- The four captured fixture slices do not prove catalog-to-checkout, sale-to-return/void, or Kiosk proposal-to-acceptance-to-POS-payment end to end. Real money, stock, signed links, provider, receipt printer, kiosk hardware and target tenant remain separate acceptance gates.
- A human must inspect every image pixel and metadata field before importing a bundle. No CI run auto-publishes it. Stored review bytes have a 25 MiB per-bundle limit; lifecycle/retention operations need a target-environment policy before production rollout.
- A bundled `result.json` proves internal revision/result consistency, not a cryptographic CI attestation. Reviewers must compare it with the original runner artifact; this feature never changes release-gate status automatically.
- The `/admin/ui-journeys` protected content needs a target DB and verified platform-admin account for a full desktop/mobile visual check. Anonymous redirects were checked at both widths.

This ledger records source and test progress. It is not production or hardware acceptance.

## Final local review artifacts

All four are private ignored `.test-output` artifacts. The bundle validator accepted each in a read-only check with explicit `confirm` and `inspectedPixels` inputs; none was published to the admin store. Final browser screenshots were inspected on desktop and mobile, and the capture metadata identifies each as a synthetic fixture.

| Flow | Viewer directory | Bundle | Captured assets |
| --- | --- | --- | ---: |
| Checkout invalid link | `.test-output/ui-journey/review-checkout` | `.test-output/ui-journey/review-checkout.bundle.json` | 6 |
| POS stock rejection | `.test-output/ui-journey/review-pos` | `.test-output/ui-journey/review-pos.bundle.json` | 6 |
| Retail Kiosk uncertain retry | `.test-output/ui-journey/review-retail-kiosk` | `.test-output/ui-journey/review-retail-kiosk.bundle.json` | 10 |
| Restaurant Kiosk staff handoff | `.test-output/ui-journey/review-restaurant-kiosk` | `.test-output/ui-journey/review-restaurant-kiosk.bundle.json` | 20 |

Run `node scripts/ui-journey/cli.mjs preview .test-output/ui-journey/review-checkout --port 43192` from the repository root to inspect the first viewer on `http://127.0.0.1:43192/`; choose another directory and free port for the other flows. The ledger update itself was made after capture and changes the working-tree fingerprint; the captured source code did not change after the four review runs. Do not treat these fixture captures as release acceptance.
