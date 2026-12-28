# Full-system recheck, fourth pass — 2026-12-25

Works through the [fix prompt of 2026-12-25](../business/full-system-recheck-fix-prompt-2026-12-25-th.md). Section 1 was done on
`claude/recheck-fixes-20261225` and merged as Base2526/bms#527. Section 2 is on `claude/recheck-medium-20261225`, from `e037f7e5f`, with
migration `10.186`. Sections 3–4 are not started. The evidence is source, throwaway databases with synthetic shops and intercepted browser pages. Nothing
was deployed, no production data was read and no real email, LINE or Slack message was sent.

Statuses: `TODO`, `IN-PROGRESS`, `FIXED` (changed; its test was not seen failing on the old or a broken code), `VERIFIED` (a check of that
exact symptom on every affected entry path fails on the old or a deliberately broken code and passes now), `NOT-A-BUG`, `BLOCKED(reason)`.
Test names leave out `-contract.test.mts`.

## 1. Urgent

| ID | Finding and change | Evidence | Status |
| --- | --- | --- | --- |
| 1.1 | The Support form sent names, phone numbers and messages to a placeholder address on a domain that is not ours, and the PDPA page showed it. All now use `NEXT_PUBLIC_SUPPORT_TO_EMAIL`. Without it nothing is sent, the ticket is kept, a log without personal data is written and the pages point to the form. A personal address used as a fallback on the data-deletion page was removed | `support-email` | VERIFIED |
| 1.2 | No compose file passed `SLACK_WEBHOOK_URL` to `web`, so no alert could ever be sent. It and four other settings are passed now. A new test compares every setting the web code reads with the compose files | `compose-web-env` | VERIFIED |
| 1.3 | The back office could refund a payment while its deposit was open, after which the register could neither collect nor close the bill. Refused in REST and GraphQL with the reason | `deposit-recheck-db`, `booked-table-and-deposit-route` | VERIFIED |
| 1.3 | Not in the prompt: a refund pressed while the register collected the same deposit ended in a database deadlock (`40P01`). Both now lock the deposit first | `deposit-recheck-db` | VERIFIED |
| 1.3 | The Action Center listed every open deposit as a critical payment conflict and led staff to the refund button | same | VERIFIED |
| 1.4 | Deposit cash already returned from the drawer could be refunded again in the back office. The payment now records it in the same transaction | same | VERIFIED |
| 1.5 | The back office could not open, move or merge a board-game table that had a booking: it asked for a confirmation it did not offer. It now asks, and sends again with a new key only after a yes | `booked-table-and-deposit-route`, `board-game-booked-table` browser smoke | VERIFIED |
| 1.6 | A shop problem, such as a quiet LINE channel, removed customers from campaigns for the whole month. Approval and sending now stop with the reason and keep everyone's place. Only the customer's own reasons suppress. A claimed recipient returns to the queue only when the provider was never called | `retention-campaign-fairness-db` | VERIFIED |
| 1.6 | After a lost answer, a changed campaign form was refused until the page was reloaded | `campaign-report-actions` browser smoke | VERIFIED |

## 2. Medium impact

| ID | Finding and change | Evidence | Status |
| --- | --- | --- | --- |
| 2.1 | The shift overview took a voided cash bill off the drawer twice while the shift was open. It now uses the register's formula | `pos-cash-formula`, `pos-shift-ops-db` | VERIFIED |
| 2.2 | The GraphQL commission report showed every branch to staff limited to some. The branch list is now a required argument, so a caller cannot leave it out | `record-branch-scope-db` (REST service and GraphQL) | VERIFIED |
| 2.3 | Closing a deposit left open on an order already paid, packed or shipped cancelled that order. Now only an unpaid order goes with its deposit; otherwise the deposit alone is closed, only its own cash returns and no cancellation email is queued | `deposit-recheck-db` with `PAID` and `SHIPPED`, and a deposit from before payments had a key | VERIFIED |
| 2.4 | Sales could have the assistant summarise a chat they neither own nor help with | `customer-branch-scope-db` runs the tool | VERIFIED |
| 2.5 | The follow-up queue showed other people's chats to Sales, and purchases of every branch to branch-limited staff. The score no longer claims "first sale" to someone who cannot see every branch | `customer-branch-scope-db` through GraphQL | VERIFIED |
| 2.6 | A table call or waitlist change in a board-game shop never reached the tablet: the register's ticket lacked the permission. Every event of every Mobile subscription is now checked with the real ticket | `realtime-subscription-auth` | VERIFIED |
| 2.7 | A statement imported by branch-limited staff reported other branches' orders as missing and used up its reference. The import is refused and the button is hidden | `delivery-branch-scope-db`, `delivery-partial-statement` browser smoke, extended for the button: fails on the build before this change, passes on `c6031e4a2` | VERIFIED |
| 2.8 | After `.env.prod` changed, a deploy of the same commit reused the image with the old `NEXT_PUBLIC_*` values. The image carries a digest of them; both machines compare it and build again. Values are never printed | `cloud-deploy` runs the build step with a stand-in Docker | VERIFIED |
| 2.9 | Payments for table reservations and passes sent no live event. Migration `10.186` finds the branch | `realtime-domain-db` | VERIFIED |
| 2.10 | One shop with many waiting Meta messages used the whole run, and one failing shop stopped the rest. Now one job per shop in each round, longest waiting first, and a failing shop is left for the next run. If nothing at all worked, the job still fails visibly | `inbox-durability-db` | VERIFIED |

Limits: 2.8 was not run against the real server, and the first deploy after it always builds `web` again. 2.6 was not tried on a tablet.

## 3–4. Not started

| Section | Items | Status |
| --- | --- | --- |
| 3. Delivery platforms | 3.1–3.5 (3.4 is still only a suspicion) | TODO |
| 4. Low impact | 4.1–4.6 | TODO |
| Not reviewed by anyone | Moving a register to another branch during a shift; cancelling a board-game table when one group has paid; returning a web order that was settled at the register; access to `/api/files/[id]` | TODO |

## For the owner

1. Put `SLACK_WEBHOOK_URL` in `.env.prod` on the server. Until then alerts stay silent.
2. Confirm that `NEXT_PUBLIC_SUPPORT_TO_EMAIL` is an address someone reads. It is built into the pages, so changing it needs a new build
   (since 2.8 the deploy script notices the change before the switch; once a commit is live, a new commit is still needed).
3. 1.4 came with `bfe1c39a2` (Base2526/bms#523). Do not deploy `develop` without this branch. The deploy check of
   2026-12-25 found `42a255a9b` on production, which contains #523 and not this fix.
4. Because #523 is in use, run this read-only query. It counts deposits whose returned cash still looks unrefunded, and changes nothing:

   ```sql
   SELECT COUNT(DISTINCT d.id)
     FROM bms_pos_deposits d
     JOIN bms_payments p ON p.tenant_id = d.tenant_id AND p.order_id = d.order_id
    WHERE d.status = 'CANCELLED' AND p.method = 'CASH' AND p.status = 'CONFIRMED' AND p.refunded_amount = 0
      AND EXISTS (SELECT 1 FROM bms_pos_cash_movements m
                   WHERE m.tenant_id = d.tenant_id AND m.idempotency_key = 'deposit-refund:' || d.id);
   ```

5. Customers already suppressed by a shop problem before this change stay suppressed for that month. Restoring them was not part of this work.

6. `10.186` is applied on production (the owner's check of its five results, 2026-12-25). Other databases need the whole file, in
   either order with the web deploy: it holds the grants the trigger needs.
7. For 2.3, this read-only query lists open deposits on orders that are no longer waiting for payment. Closing one now keeps the order:

   ```sql
   SELECT o.status, COUNT(*)
     FROM bms_pos_deposits d
     JOIN bms_orders o ON o.tenant_id = d.tenant_id AND o.id = d.order_id
    WHERE d.status = 'OPEN' AND o.status <> 'PENDING'
    GROUP BY o.status;
   ```

## Final checks of section 2

Run on `759bdaee5`, after which only documents changed; the build and the browser smokes on the merge into `develop`, `c6031e4a2`.

| Check | Result |
| --- | --- |
| `release:features:check`, `regression:inventory`, `typecheck` | exit 0 each |
| The contract tests of items 2.1–2.10 | passed one by one on throwaway databases or stand-ins; `realtime-domain-db` fails without `10.186` |
| `npm run test:pure` | exit 0 · 4,597 tests: 4,591 passed, 0 failed, 6 skipped |
| `npm run test:db:suite` | exit 0 · 176 files, 1,587 passed, 0 failed, 3 skipped; `freemium-restored` is left out |
| Production build and `npm run browser:pr` | exit 0 · 102 of 102 smokes passed |
| The delivery page at 1280 and 390 px in Thai and English | passed, by the `delivery-partial-statement` smoke |

## Final checks of section 1

Run on `3dcca622a`; later commits change documents only. The gate steps ran side by side with the database suite.

| Check | Result |
| --- | --- |
| `release:features:check`, `regression:inventory`, `typecheck`, production build | exit 0 each |
| `npm run test:pure` | exit 0 · 4,595 tests: 4,589 passed, 0 failed, 6 skipped |
| `npm run test:db:suite` | exit 0 · 176 files, 1,582 passed, 0 failed, 3 skipped; `freemium-restored` is left out |
| `npm run browser:pr` (102 smokes) | exit 0 · 102 of 102 passed |
| CI of Base2526/bms#527 (`bacdd7b9b`) | GitGuardian, `database`, Mobile contracts, `linux-contract` and `windows-bootstrap` passed · `gate` still running · `macos-bootstrap` never ran: GitHub had no Mac runner for it |
| Tests against the old code | The new tests fail there: support and route contracts, compose settings, deposits, campaigns and both browser smokes |
| Changed pages in a browser | Board-game tables, campaigns, PDPA, Support and data deletion at 1280 and 390 px in Thai and English; the last three with and without a support address. The refund message on `/admin/payment` was checked through GraphQL and the page source, not in a browser |
