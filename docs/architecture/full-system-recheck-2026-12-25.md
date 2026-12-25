# Full-system recheck, fourth pass — 2026-12-25

Works through the [fix prompt of 2026-12-25](../business/full-system-recheck-fix-prompt-2026-12-25-th.md) on branch
`claude/recheck-fixes-20261225`, from `0d8a62abb`. Only section 1 was done; sections 2–4 were set aside by the owner and nothing in them
was changed. There is no migration. The evidence is source, throwaway databases with synthetic shops and intercepted browser pages. Nothing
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

## 2–4. Set aside

| Section | Items | Status |
| --- | --- | --- |
| 2. Medium impact | 2.1–2.10 | TODO |
| 3. Delivery platforms | 3.1–3.5 (3.4 is still only a suspicion) | TODO |
| 4. Low impact | 4.1–4.6 | TODO |
| Not reviewed by anyone | Moving a register to another branch during a shift; cancelling a board-game table when one group has paid; returning a web order that was settled at the register; access to `/api/files/[id]` | TODO |

## For the owner

1. Put `SLACK_WEBHOOK_URL` in `.env.prod` on the server. Until then alerts stay silent.
2. Confirm that `NEXT_PUBLIC_SUPPORT_TO_EMAIL` is an address someone reads. It is built into the pages, so changing it needs a new build
   (see 2.8 in the prompt: a deploy of the same commit reuses the old image).
3. 1.4 came with `bfe1c39a2` (Base2526/bms#523). Do not deploy `develop` without this branch. The last production commit on record,
   `4f2af9087`, does not contain it, but that was not checked on the server.
4. If #523 has already been in use, this read-only query counts deposits whose returned cash still looks unrefunded. It changes nothing:

   ```sql
   SELECT COUNT(DISTINCT d.id)
     FROM bms_pos_deposits d
     JOIN bms_payments p ON p.tenant_id = d.tenant_id AND p.order_id = d.order_id
    WHERE d.status = 'CANCELLED' AND p.method = 'CASH' AND p.status = 'CONFIRMED' AND p.refunded_amount = 0
      AND EXISTS (SELECT 1 FROM bms_pos_cash_movements m
                   WHERE m.tenant_id = d.tenant_id AND m.idempotency_key = 'deposit-refund:' || d.id);
   ```

5. Customers already suppressed by a shop problem before this change stay suppressed for that month. Restoring them was not part of this work.

## Final checks

Run on `3dcca622a`; later commits change documents only. The gate steps ran side by side with the database suite.

| Check | Result |
| --- | --- |
| `release:features:check`, `regression:inventory`, `typecheck`, production build | exit 0 each |
| `npm run test:pure` | exit 0 · 4,595 tests: 4,589 passed, 0 failed, 6 skipped |
| `npm run test:db:suite` | exit 0 · 176 files, 1,582 passed, 0 failed, 3 skipped; `freemium-restored` is left out |
| `npm run browser:pr` (102 smokes) | IN-PROGRESS |
| Tests against the old code | The new tests fail there: support and route contracts, compose settings, deposits, campaigns and both browser smokes |
| Changed pages in a browser | Board-game tables, campaigns, PDPA, Support and data deletion at 1280 and 390 px in Thai and English; the last three with and without a support address. The refund message on `/admin/payment` was checked through GraphQL and the page source, not in a browser |
