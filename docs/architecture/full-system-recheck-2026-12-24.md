# Full-system recheck, third pass — 2026-12-24

Works through the [fix prompt of 2026-12-24](../business/full-system-recheck-fix-prompt-2026-12-24-th.md) on branch
`claude/recheck-followup-20261223`, from `109bf4e48`. It adds `10.184` and `10.185`.
The second round was merged into `develop` (`e0608eee8`, PR 510) during this pass, so `10.183` is left as merged there and its
correction is a migration of its own. This branch still merges with `develop` without a conflict. The evidence is source, throwaway databases with synthetic shops and intercepted browser pages. It
says nothing about production, a mail or chat provider, a printer, a signed installer or a physical device.

Statuses: `TODO`, `IN-PROGRESS`, `FIXED` (changed; its test was not seen failing on the old or a broken code), `VERIFIED` (a check of
that exact symptom fails on the old or a deliberately broken code and passes now), `NOT-A-BUG`, `BLOCKED(reason)`. Test names leave
out `-contract.test.mts`.

## 1. What the second round got wrong

| ID | Finding and change | Evidence | Status |
| --- | --- | --- | --- |
| 1.1 | `10.183` skipped deposits on web and Inbox orders. `10.185` takes the shift from the deposit row, counts its rows first and says to run it again after the deploy | `deposit-recheck-db` | VERIFIED |
| 1.2 | Wallet deposits were refused. Accepted again, and every choice in the form is compared with the service | same | VERIFIED |
| 1.3 | A deposit could land in a shift that had just closed. The shift is locked and must be open; an exact repeat still gets its answer | same | VERIFIED |
| 1.3 | Lock order when a deposit is added while it is being settled | same; no failure was seen on the old code | FIXED |
| 1.4 | Branch-limited staff could read orders, invoices, tax documents and slips of other branches | `branch-privacy-recheck-db`, `record-branch-scope-db`, `ar-db` | VERIFIED |
| 1.5 | Ordering again lost the chosen carrier. Kept while the shop still uses it | `order-confirmation-db` | VERIFIED |
| 1.6 | An expired order gives its points back once. The code was right; the proof was missing | `deposit-recheck-db` | NOT-A-BUG |
| 1.6 | The second ledger's P3 and CI rows, a swallowed setup error, the button contrast check and three missing test links | corrected in place | FIXED |
| 1.6 | The new contrast check found white text at 3.5:1 on the pay button and 3.0:1 when the pointer is on it | `pos-shift-amount` browser smoke | VERIFIED |

## 2. High impact

| ID | Finding and change | Evidence | Status |
| --- | --- | --- | --- |
| 2.1 | Inbox drafts vanished when the chat reloaded. Text, files and the retry key now belong to each chat | `inbox-draft-store`, `inbox-draft` browser smoke | VERIFIED |
| 2.2 | Resuming a board-game pass charged early or for months nobody could play | `board-game-pass-renewal-db` | VERIFIED |
| 2.3 | One shop's follow-up backlog held back every other shop | `followup-fairness-db` | VERIFIED |

## 3. Medium impact

| ID | Finding and change | Evidence | Status |
| --- | --- | --- | --- |
| 3.1 | Table and board-game bills take no deposit; a deposit on a cancelled order can be closed | `deposit-recheck-db` | VERIFIED |
| 3.2 | A full slip was accepted while a deposit was open | same | VERIFIED |
| 3.3 | Returning a deposit in cash left the drawer figure too high. The cash-out is now recorded with the close (see the owner decisions below) | same | VERIFIED |
| 3.4 | Chat charged a price the customer never saw. A changed price is summarised again | `order-confirmation-db` | VERIFIED |
| 3.5 | Without an AI provider "2 packs" became 2 pieces | same | VERIFIED |
| 3.6 | A cancelled board-game table left its deposit impossible to refund | `board-game-reservation-hold-db` | VERIFIED |
| 3.7 | LINE group and room messages were answered like private chats | `line-webhook-ack` | VERIFIED |
| 3.8 | Sales could read notes and follow-ups of chats that are not theirs | `inbox-durability-db` | VERIFIED |
| 3.9 | Repeating a staff reply after a lost answer sent it twice | same | VERIFIED |
| 3.10 | Only the first of several Messenger or Instagram images was kept | same, `inbox-draft` browser smoke | VERIFIED |
| 3.11 | An early Meta echo left a second copy of the message | same; how often Meta does this is unknown | VERIFIED |
| 3.12 | One caller could use up a shop's whole web-chat limit | `web-chat-session` | VERIFIED |
| 3.13 | A LINE message was lost if the process died during the AI turn | `line-webhook-ack`, `inbox-durability-db` | VERIFIED |
| 3.14 | Returned goods still counted as demand | `inventory-net-demand-db` | VERIFIED |
| 3.15 | Goods in transit were suggested for purchase again | same | VERIFIED |
| 3.16 | One failing shop stopped the forecast for every shop after it | `inventory-intelligence-maintenance` | VERIFIED |
| 3.17 | A table could be opened, moved or merged over a booking. It now needs a confirmation that is audited | `board-game-reservation-hold-db`, `pos-confirm-actions` browser smoke | VERIFIED |
| 3.18 | Lot recall, cancellation loss and delivery operations ignored the branch limit. A recall still lists every bill but hides other branches' customers | `record-branch-scope-db` | VERIFIED |

## 4. Low impact

| ID | Finding and change | Evidence | Status |
| --- | --- | --- | --- |
| 4.1 | A failed scheduled report was not tried again. Now up to three times that day, only where nobody received it | `report-digest-retry-db` | VERIFIED |
| 4.2 | A booking with a submitted slip became a no-show | `board-game-reservation-hold-db` | VERIFIED |
| 4.3 | A Meta job that failed before any effect was dropped | `inbox-durability-db` | VERIFIED |
| 4.4 | A message stayed `PENDING` when it failed before the provider | same | VERIFIED |
| 4.5 | A campaign draft held its customers all month. It can be cancelled (`10.184`) | `retention-campaign-fairness-db`, `campaign-report-actions` browser smoke | VERIFIED |
| 4.6 | POS routes read a body of any size | `remaining-upload-body` | VERIFIED |
| 4.7 | A pay rate could be added behind an approved month | `payroll-db` | VERIFIED |
| 4.8 | One shop stopped the channel check; a pharmacy case could close without its event | `channel-health-isolation`, `pharmacy-expiry-evidence-db` | VERIFIED |

## 5. Questions that needed proof first

| Question | Answer | Status |
| --- | --- | --- |
| QR order against a table move | A real deadlock (`40P01`). Both now lock the bill first: `restaurant-pos-db` | VERIFIED |
| Expiry job against a sale to the same member | A real lock-order conflict; stock is now locked first: `deposit-recheck-db` | VERIFIED |
| `getCommissionReport` has no branch filter | Real for branch-limited staff; filtered: `record-branch-scope-db`. Corrected on 2026-12-25: only the REST report was filtered then, GraphQL `bmsCommissionReport` was not until item 2.2 of the [fourth pass](full-system-recheck-2026-12-25.md) | VERIFIED |
| Customer pages show orders of every branch | Now limited to the assigned branches, see the owner decisions: `customer-branch-scope-db` | VERIFIED |

## 6. Parts nobody had reviewed

| Area | Result | Status |
| --- | --- | --- |
| Slip images and private files | Limited to the branch being paid: `branch-privacy-recheck-db` | VERIFIED |
| Websocket gateway | A place granted after the socket closed is returned: `realtime-ws-lease` | VERIFIED |
| Delivery statements, adjustments, disputes, evidence, mappings, statistics | Followed no branch limit; now they do: `delivery-branch-scope-db` | VERIFIED |
| Delivery workers, tax-invoice email, retention clean-up, LINE and Facebook profiles | One shop or one lost claim stopped the rest: `scheduled-shop-isolation` | VERIFIED |
| A timed delivery pause on a branch without a live platform | Never ended; now it does: `delivery-branch-scope-db` | VERIFIED |
| Restaurant Kiosk of a suspended shop | Still took orders; now refused: same | VERIFIED |
| Retail Kiosk staff acceptance | A bill was refused because of its own reservation: `retail-kiosk-db` | VERIFIED |
| Sending receipts | Unfinished bills refused with a reason, uncatalogued lines listed: `receipt-delivery-db` | VERIFIED |
| Board-game split and time changes | Bought time is billed and kept: `board-game-reservation-hold-db` | VERIFIED |
| Found in the browser: on a phone the POS help button covered the Settings tab, and the campaign tables pushed the page sideways | Fixed: `pos-confirm-actions`, `campaign-report-actions` | VERIFIED |
| Found by the final gate: a reply sent while the chat was still refreshing stayed invisible, because the older answer replaced the newer one | Refreshes run one after another: `inbox-draft` browser smoke, five runs in a row | VERIFIED |

Read without a finding: receivable lists, quotations, payroll and buffet exports, return evidence, Kiosk devices, mention list, chat
booking. **Not reviewed:** the middle of `eventWorker.ts`, deposits through offline replay and Retail Local end to end, the channel
settings components, branch assignment in realtime triggers after `9.71`, two `shiftId` fallbacks in `bmsPosDevice.ts`, and the send
part of `retentionCampaigns.ts` in depth. Mobile has no staff chat operations.

## 7. Still not run

| What | Next command | Status |
| --- | --- | --- |
| `freemium-restored` and a migration rehearsal | restore a copy, then `BMS_RESTORED_REHEARSAL=1 node scripts/run-contract-tests.mjs db freemium-restored`, then each missing file with `psql -1` | BLOCKED(no copy of a real database) |
| CI on Linux | Passed on `develop` at `7fa05631f` (`gate` and `database`). The owner-decision branch has not run there | VERIFIED for `develop` |
| Three `restaurant-costing*-live` smokes | `npm run browser:isolated:costing` with their account fixture | BLOCKED(no fixture builder) |
| Four installer tests | `npm run test:pure` on a machine with `pwsh` | BLOCKED(needs PowerShell 7) |
| Kiosk Desktop integration | `cd apps/kiosk-desktop && npm run test:integration` | BLOCKED(takes over the display in use) |
| Real mail, LINE, Meta and delivery providers, printers, tablets, signed installers | pilot checklists | BLOCKED(no provider account or device) |

## Decisions for the owner

The owner asked for all six to be changed (branch `claude/owner-decisions-20261224`, no migration). The owner did not say how, so the
behaviour below is a choice that can still be changed.

| Question | Behaviour now | Evidence | Status |
| --- | --- | --- | --- |
| Cash of a returned deposit | Recorded as a cash out of the current shift, once. Staff can say it came from elsewhere. Refused when the drawer is short | `deposit-recheck-db`, `pos-confirm-actions` browser smoke, Mobile `OperationsScreen` | VERIFIED |
| A customer's orders in other branches | Hidden from staff limited to branches, with the counts and spending. Points, coupons and contact details stay shared | `customer-branch-scope-db` | VERIFIED |
| A delivery statement covering several branches | Shown with their own lines and totals only, marked as partial | `delivery-branch-scope-db`, `delivery-partial-statement` browser smoke | VERIFIED |
| Delivery credentials and channel settings | Still one per shop. An account limited to branches can no longer save or test them | `tenant-settings-auth` | VERIFIED |
| Damaged returns in the forecast | Still count as demand, because the customer wanted the goods. Any other return lowers it. Method version 2.3, so older accuracy figures are not mixed in | `inventory-net-demand-db` | VERIFIED |
| Registers of a suspended shop | Cannot open a new shift. An open shift can finish, so it can sell until it is closed. Retail Local is exempt | `delivery-branch-scope-db`, `platform-tenant-confirmation` browser smoke | VERIFIED |

## Final checks

Run on `fa638d9bc`, before the owner decisions above; their own run is at the end of this section.

| Check | Result |
| --- | --- |
| `npm run gate` | exit 0 · pure 4,564 tests: 4,554 passed, 0 failed, 10 skipped · production build · 100 of 100 browser smokes |
| `npm run test:db:suite` | exit 0 · 175 files, 1,566 passed, 0 failed, 3 skipped; `freemium-restored` is left out |
| Mobile · Desktop · Kiosk Desktop | exit 0 each · 575, 209 and 41 passed; run on `785203353`; later commits changed only the web Inbox page, its smoke, `10.183`/`10.185` and their test |
| Changed pages in a browser | Inbox, POS shift, POS receipt address, board-game tables, campaigns and the report schedule at 1280 and 390 px in Thai and English. Order, delivery and tax pages were checked by their existing smokes only |
| Migration numbers, `schema.graphql`, readiness file, `git diff --check`, secret scan of the branch | no duplicate, no difference, clean |

The first gate run, on `785203353`, failed on `inbox-draft` (99 of 100). That was the chat bug in section 6, not a fault in the check.

### After the owner decisions

Run on `aedd70461`, the same content as the merge `18abf49c6` (Base2526/bms#523). The gate steps ran side by side with the database suite.

| Check | Result |
| --- | --- |
| Every step of `npm run gate` | exit 0 each · pure 4,581 tests: 4,571 passed, 0 failed, 10 skipped · production build · 101 of 101 browser smokes |
| `npm run test:db:suite` | **exit 1** · 176 files, 1,572 passed, 1 failed, 3 skipped. `inventory-intelligence-sql-db` builds its own small schema, which lacked `bms_pos_returns`; the forecast now reads that table. The table exists in every real database since `7.91`. With the fixture corrected the whole suite was run again: exit 0 · 176 files, 1,573 passed, 0 failed, 3 skipped |
| Mobile | exit 0 · 577 passed |
| CI on the pull request | `database` failed on the same file |
