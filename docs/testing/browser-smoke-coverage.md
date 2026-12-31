# Browser smoke coverage and limits

The [catalog](../../scripts/browser-smoke-catalog.json) is the per-file audit of every
`scripts/*-browser-smoke.mjs`: server/origin, browser, fixture style, extra environment,
database/services and whether the script writes to a real backend. Its entries are checked
against the filenames on disk by `browser:catalog` and `regression:inventory`. A catalog entry
means a command exists, **not** that the script passed or the feature is ready for production.
The [runner](../../scripts/run-browser-smokes.mjs) and [scripts README](../../scripts/README.md)
give the setup, execution and failure-evidence commands.

## Browser evidence by workflow

| AGENTS.md area / important routes | Existing browser evidence | Boundary still requiring other evidence |
| --- | --- | --- |
| Public landing, learning, auth and package pages | `public-seo`, `public-package`, `getting-started`, `learning-center`, `admin-login-message`, `checkout-invalid-link`, Kiosk learning smokes; `checkout-signed-link` runs against an ephemeral synthetic PostgreSQL instance | Fixture HTTP cannot prove production SEO crawl, OAuth or account provisioning; the signed checkout smoke proves the read path only, not payment submission |
| CRM, orders, payments and tax | `customer-master`, `customer-purchase`, `customer-merge`, `order-payment`, `tax-controls`, `tax-request-form`, `tax-request-email`, `tax-document-preview` | Money/document issuance and rollback need DB contracts and a disposable real-server run |
| POS, branch inventory and stock | `pos-language`, `pos-confirm-actions`, `pos-shift-amount`, `pos-pairing-qr`, `pos-park-bill`, `pos-recipe-search`, `pos-stock-rejection`, `stock-transfers`, `branch-requisitions`, desktop renderer smokes | Native RN printer/device behavior and real stock ledger need their own suites |
| AI, inbox and assistant evidence | `answer-evidence`, `ai-usage`, `inbox-detail`, `inbox-draft`, `inbox-partial`, `campaign-report-actions`, `playground-denial`, `admin-knowledge-search` | Provider calls, customer response provenance and real Inbox persistence need AI/DB suites; `inbox-real-db` is isolated |
| Restaurant, board game and Kiosk | `restaurant-public`, `restaurant-price-plan`, `restaurant-kiosk-*`, `board-game-library`, `board-game-booked-table`, `board-game-offer-checkout`, `retail-kiosk-*` | Kitchen/payment settlement, hardware and shell installation need isolated DB/native evidence |
| Retail Local and licensing | `retail-local-ai` uses a PR fixture; `retail-local-commercial`, `retail-local-guide` and the two adjacent real-browser programs need the labelled Retail Local clone | The public commercial page reads release data on the server, so its browser smoke cannot use the closed-DB PR fixture; pilot deployment/activation evidence is separate from UI render |

The release feature registry accepts only `*.test.*`
links and does not treat a browser script as a feature verdict. Comparing literal route references
in the current smokes with the [AGENTS.md](../../AGENTS.md) workflow map identifies concrete
browser gaps: the valid signed `/checkout` page now has a separate disposable-DB browser
smoke, while its missing-token branch has a PR fixture. The read-only `/admin/system-health` page has a disposable-DB browser
smoke, but it cannot run without the labelled Retail Local fixture. The
pharmacy clinical decision boundary is also not established by a
browser fixture; the pharmacist/DB contracts remain authoritative. Add browser assertions only
for UI behavior with a stable fixture. Do not convert these gaps into claims of real payment,
clinical approval or observability accuracy.

## Automation boundary

`browser-pr` runs in the PR gate with a production Web build on loopback, synthetic fixtures and
closed DB/Redis ports. It checks rendered routes and interactions, including Thai/English and
desktop/mobile where the script covers them. The manual `browser-isolated` workflow runs
`isolated-checkout` on a fresh GitHub runner with a labelled tmpfs PostgreSQL fixture. Other
isolated groups need provisioned disposable PostgreSQL/Redis/HTTPS or special installer-report fixtures and run in the separate manual
workflow. No CI result is a production deployment or customer-tenant test. The two raw-Chrome
Kiosk scripts capture screenshots but do not produce Playwright traces; other browser smokes
retain trace ZIPs and final screenshots on failure.

## Local verification, 2026-12-11

- Reconciled 93 `*-browser-smoke.mjs` files: 83 PR, 1 isolated checkout, 4 isolated Retail Local,
  1 installer, 1 monthly package and 3 costing. Two additional Retail Local browser programs are
  cataloged in the isolated runner; the board-game analytics browser preview is manual.
- `npm run gate` exited 0 locally. Pure contracts: 4,216 passed, 0 failed, 6 conditional skips;
  Web build passed; PR browser smokes: 83/83 passed. The first gate attempt found a stale
  Playwright `.check()` wait in `desktop-scan-selection`; after replacing it with the click and
  existing basket assertions, a narrow rerun and the complete gate rerun passed.
- `isolated-checkout` passed 1/1 locally against the fresh synthetic PostgreSQL tmpfs fixture.
  Four language/viewport combinations passed. Its signed link showed the FAKE item and server
  total; a different signed tenant and a tampered token could not reveal the order. There were
  no browser mutation requests and no payment rows. The runner removed the labelled container.
- The other nine isolated smoke files and two Retail Local browser programs were **not run**:
  Retail Local lacked its labelled container, installer/monthly lacked a configured loopback
  disposable database, and costing lacked its synthetic account fixture. Guard rejection is not
  a passing browser test. The PR and isolated GitHub Actions workflows were **not run on a CI
  runner** for this working tree; no CI pass or artifact inspection is claimed.

Per-file local exit codes and logs are in ignored `.test-output/browser-smokes/<script>/result.json`
and `attempts/<timestamp>-<pid>/`. Failed attempts retain their own screenshots/traces after a
successful rerun. The manual CI checkout job is configured but remains unverified until dispatched
from a committed revision.
