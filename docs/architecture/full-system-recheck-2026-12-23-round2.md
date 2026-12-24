# Full-system recheck, round 2 — 2026-12-23

Second pass over the [first ledger](full-system-recheck-2026-12-23.md) and the whole system, on branch
`claude/recheck-followup-20261223` (starts from `39eb3bc74`; adds `10.182` and `10.183`). `develop` stayed at `74d42c71f`.
The evidence is source, throwaway databases with synthetic shops, intercepted browser pages and one emulator. It says nothing
about production, a mail or chat provider, a printer, a signed installer or a physical device.

Statuses: `TODO`, `IN-PROGRESS`, `FIXED` (changed, no test that failed first), `VERIFIED` (a check that failed before now passes),
`NOT-A-BUG`, `BLOCKED(reason)`.

## A. Doubts about the previous round

| ID | Question | Finding and change | Evidence | Status |
| --- | --- | --- | --- | --- |
| A1 | A worker declared lost reports success after staff sent the message again | Real: the success was dropped. It is now recorded, and a second copy still waiting is cancelled. A copy already with the provider cannot be recalled | `order-status-email-outbox-db-contract` | VERIFIED |
| A2 | A row stuck in `SENDING` is invisible when no scheduled job runs | Real. Messages past their lease, or long overdue, are listed without the job | same | VERIFIED |
| A3 | Ids that are not UUIDs, odd limits | Real for `emailId`: Postgres text reached the client. Now a safe answer, and database text is replaced for every GraphQL error | `order-email-resolvers-db-contract` | VERIFIED |
| A4 | Resolvers had only source-reading tests | Behaviour was right. Real calls added: no permission, no confirmation, other branch, other shop, module closed. Eight deliberate breakages are each caught | same | NOT-A-BUG |
| A5 | A new held message after the box was closed | Real: it stayed hidden. The box opens again for a new message | `order-email-resend-browser-smoke` | VERIFIED |
| A6 | More than 20 messages; nested scrolling on a phone | Real. The list opens in steps, up to 100, with no inner scroll box | same, 1280 and 390, Thai and English | VERIFIED |
| A7 | Index for the query that runs every 60 seconds | Real at 240,000 rows: 10.8 ms and 3,986 buffers. With `10.182`: 0.06 ms and 21 buffers | `EXPLAIN ANALYZE` on a throwaway database | VERIFIED |
| A8 | Manual, assistant guide, question bank, `CLAUDE.md` row | Filled in | corpus and manual contracts | VERIFIED |
| A9 | Dashboard and Reports when the module request is slow, fails or hangs | Real: a hang loaded for ever. Pages go on after 8 seconds and the server still refuses closed modules | `stock-first-browser-smoke` (slow, failing, hanging) | VERIFIED |
| A10 | Other users of the same hook | Real for Getting started, Settings and the report card: one refused field turned the whole page into a 403. `admin/page` already waited; products and import only display | same, `admin-page-module-queries` | VERIFIED |
| A11 | Every status change queues its email before `COMMIT` | Three gaps: expiry job, accepting an online restaurant order, cancelling all its lines. Fixed. Without an email on purpose: delivery platforms (no customer address), counter sales, in-store board-game bills. Kiosk writes no status itself | `order-money-recheck-db-contract` | VERIFIED |
| A12 | Colliding workers, five retries, removed address, migration run twice | Held in all four cases | `order-status-email-outbox-db-contract` | NOT-A-BUG |

## B. Bugs found by walking the flows

| ID | Symptom | Change | Evidence | Status |
| --- | --- | --- | --- | --- |
| P1 | The last partial return, or a bill rounded up for cash, got no credit note | Uses the split saved with the return, stores rounding, last note takes what is left | `order-money-recheck-db-contract`, `tax-document-preview-browser-smoke` | VERIFIED |
| P2 | Settling a deposit moved its cash into another day's drawer | `10.183` records the receiving shift; such a bill is returned, not voided | `order-money-recheck-db-contract` | VERIFIED |
| P3 | The expiry job lost the customer's points and store credit | Both are given back. Corrected 2026-12-24: the test named here never checked points or credit, so `VERIFIED` was wrong then; the proof came in the [third pass](full-system-recheck-2026-12-24.md) | `deposit-recheck-db-contract` | VERIFIED |
| P4 | Cancelling an order left its deposit open and still taking money | Cancel is refused with a reason; a closed order takes no deposit | same | VERIFIED |
| P5 | Credit or store credit accepted as a deposit payment | Refused | same | VERIFIED |
| P6 | A mixed-payment return gave back store credit by ratio | Card gets only what the return took from it | same | VERIFIED |
| P7 | Opening float "1,000" was saved as 0 | Read as 1,000; unreadable text is refused on screen and server | same, `pos-shift-amount-browser-smoke` | VERIFIED |
| P8 | Raw database error shown to the cashier | General message; the detail stays in the log | same | VERIFIED |
| P9 | A return without a receipt took sets, recipe dishes and serial goods | Refused | same | VERIFIED |
| P10 | Unreadable pickup date on a deposit | Refused | same | VERIFIED |
| P11 | Two "open shift" presses at once: the second got a server error | Answers "already open" with the same shift | same | VERIFIED |
| P12 | Shift, pay and chosen payment buttons turned blue text on blue under the pointer | Text stays white (contrast was 1.42) | `pos-shift-amount-browser-smoke` checks the shift button. The other two got the same one-line change without a check of their own | VERIFIED (shift), FIXED (pay, method) |
| O1 | The expiry job cancelled an order whose slip was waiting for review | Left alone | `order-money-recheck-db-contract` | VERIFIED |
| O2 | Chat "order again", and ordering while no AI provider answers, wrote the order without a yes | Both show the summary and write only after the yes | `ai-eval` chat contracts | VERIFIED |
| O3 | Staff limited to a branch could list, confirm, reject and refund payments and change parcels of all branches | One branch rule for REST, GraphQL and AI tools | `record-branch-scope-db-contract` | VERIFIED |
| O4 | A new address added a delivery fee to pickup orders and replaced an agreed quote | Both left alone | `order-money-recheck-db-contract` | VERIFIED |
| O5 | A finished shipment could reopen; the change was not audited with it | Final states stay final, audit in the same transaction | same | VERIFIED |
| O6 | Ordering again lost the pack and options | Kept | same | VERIFIED |
| R4 | After one of two split bills was paid, another party could be opened on the table | Refused until the whole party has paid | `restaurant-pos-db-contract` | VERIFIED |
| R5 | Public and pre-login routes read a request of any size | 256 KB, or 1 MB on four admin routes; answer 413. A scan keeps new routes honest | `remaining-upload-body-contract` | VERIFIED |
| M2 | Turning on module access could lock a shop out of records it already has | Decided from the records | `module-access-db-contract` | VERIFIED |
| M3–M6 | Reports, staff lists, fish intake and AI tools skipped the module check | Checked on the server | `module-access-db-contract`, `admin-page-module` | VERIFIED |
| C1 | Orders took seconds while Redis was down, one wait per call | One short wait, then straight to the source | `cache-outage-contract` | VERIFIED |

Looked at and found correct: pairing `10.170`, sale settlement and replay, receipt return and void, credit sales, PIN lockout, checkout
links, retail cart, purchase receiving, lot transfer, counts, opening stock, products without a price, kiosk submission, buffet,
delivery webhooks, payroll scope and audit, campaign consent, tenant policies of `10.157`–`10.183`, guards on 297 `/api` routes,
secret comparison. Transfers accept whole numbers only (GraphQL `Int!`, REST check). Meta attachments are stored as checked links and
never downloaded by the server. Email templates escape by default, and the pages that write raw HTML escape or use fixed text.

**Not examined in depth:** the inbox React screens beyond attachment links, PDF generation, `inventoryIntelligence.ts` arithmetic, several
board-game and kiosk admin screens, and signature details of each delivery platform.

## C. Evidence that was missing

| Item | Result | Status |
| --- | --- | --- |
| Isolated browser files (catalog has 12, not 14) | 9 of 12 pass, and two adjacent licence runs. The installer and monthly smokes signed sessions the server now refuses, and the checkout fixture lacked a `10.173` column; the smokes were corrected, not the product | VERIFIED |
| Three `restaurant-costing*-live` files | need a hand-made shop with more than 1,000 rows, behind a local HTTPS proxy; the repository has nothing that creates it. Command: `BMS_BROWSER_DISPOSABLE=1 BMS_LIVE_COSTING_FIXTURE=<json> BMS_SMOKE_URL=https://<local host> node scripts/run-browser-smokes.mjs --group isolated-costing` | BLOCKED(no fixture builder) |
| 10 skipped pure tests | 2 Redis and 2 S3 pass on throwaway containers (rclone's S3 server; the MinIO image is no longer public), board-game save and tax print pass | VERIFIED |
| The other 4 | need PowerShell 7: `cd apps/web && npm run test:pure` on a machine with `pwsh` | BLOCKED(no PowerShell 7 here) |
| 3 skipped DB tests | two need a database from before `10.41` and `10.157`; the third runs in its own file and is skipped only when a name filter picks it up twice | NOT-A-BUG |
| Desktop | 209 unit tests and 10 Electron smokes pass. Not run: the queue-board route smoke (wants the dev server) and the keychain smoke | VERIFIED |
| Kiosk Desktop | 41 unit tests and the window smoke pass. The integration set takes the whole screen, so it was not run: `cd apps/kiosk-desktop && npm run test:integration` | BLOCKED(takes over the display in use) |
| Android Kiosk on an emulator (API 37) | 10 of 10 pass, the offline case with the network off; the emulator ran read-only | VERIFIED |
| Mobile | 575 tests and typecheck pass; GraphQL types regenerated | VERIFIED |
| CI on Linux | never ran on this branch. Corrected 2026-12-24: no pull request is needed, `gate.yml` can be started by hand (Actions → Gate → Run workflow → this branch) | BLOCKED(the owner starts it) |
| `freemium-restored`, migration rehearsal | need a restored copy of a real database: `BMS_RESTORED_REHEARSAL=1 node scripts/run-contract-tests.mjs db freemium-restored`, then every file from the first missing number with `psql -1` | BLOCKED(no copy of a real database) |

## For the owner to decide

- A campaign left as a draft holds its customers for that month and has no cancel button.
- A deposit bill from another shift is returned, not voided. This is the safer choice for the drawer and can be changed.
- Staff limited to several branches must choose one when creating an order by API.
- Some POS routes that check the device first still read a body without a size limit; only a paired device reaches them.

## Final checks

Run on `e7d4ae980`, the last commit that changes code or tests. Only this record was added after it.

| Check | Result |
| --- | --- |
| `npm run gate` | exit 0 · pure 4,540 tests: 4,530 passed, 0 failed, 10 skipped (see part C) · production build · 97 of 97 browser smokes |
| `npm run test:db:suite` | exit 0 · 165 files, 1,477 passed, 0 failed, 3 skipped; `freemium-restored` is left out |
| Mobile · Desktop · Kiosk Desktop | exit 0 each · 575, 209 and 41 passed |
| Android Kiosk unit tests | exit 0 · 74 passed |
| Migration numbers, `schema.graphql`, readiness file, `git diff --check`, secret scan of the branch | no duplicate, no difference, clean |

The first gate run, on `4a3203e10`, failed with 5 red tests. Four contracts still matched wording that the module and request-size
changes had replaced; each rule was still in the code. They now match the new form, one also covers a shop without the sales
module, and five deliberate breakages of the code are each caught.
