# Retention engine

Cloud feature policy (`10.74`): Business is required for new analyses in newly created shops.
All pre-rollout shops retain permanent access; Retail Local is separate. The service checks
entitlement before scanning order history/generating cases, within the write transaction.
After downgrade, old cases/analytics remain readable and existing-case transitions remain
permission-gated as before. `bmsRefreshRetention(existingOnly:true)` updates conversion/expiry
without generating recommendations or new cases. The default remains full generation and denies
without entitlement. Both refresh modes audit transactionally; holdout and human approval remain.

`/admin/followup-queue` includes a permission-gated Retention engine tab backed by
`bmsRetentionCases` and `bmsRetentionAnalytics`. Refresh creates one monthly case per identified
customer with paid POS or online history. The queue shows RFM, value, expected return date, risk,
recommended contact channel, bilingual message, safe no-discount service offer, next product when
basket evidence exists, and the reason for the recommendation.

Treatment cases require `retention.manage` and explicit `Accept` before staff can mark them
contacted. The application never sends the proposed message automatically. Holdout cases cannot be
accepted or contacted at the service layer. Paid orders after contact (treatment) or assignment
(holdout) drive conversion and revenue attribution; the UI reports both rates and their difference
as estimated incremental lift.
Attribution is limited to 30 days and stale open cases become `EXPIRED`.

## Campaign audience, coupons and attribution (`10.175`)

`/admin/retention-campaigns` builds on the retention campaigns above; nothing is sent automatically.

- **Purchase-history filter.** Optional bounds on order count, spend, days since the last purchase,
  and "bought SKU X within N days" (paid orders only). The filter can only narrow the RFM audience.
  Saving with a typed but unapplied filter stops, refreshes the preview and asks for a second save.
  It is stored on the campaign (`audience_filter`) and is part of the draft's request hash only when
  it is set.
- **Who is counted.** The recipient limit counts only people the shop may contact now; people without
  consent no longer use up the month's audience. The message goes only to the LINE account whose own
  chat holds the consent, never to another account linked to the same customer.
- **Shop problems wait, customer reasons end it.** A LINE channel that cannot send (off, no token or an expired token), a
  coupon or promotion that is not usable, a time outside the schedule, a paused campaign or a missing HTTPS address stops the
  approval or the send and says why; everyone keeps their place. Only the customer's own reasons (opt-out, no consent, no LINE
  account, tier or case changed) suppress them for the month. A quiet channel, one bad webhook signature or one failed send does
  not stop a campaign. A claimed recipient goes back to the queue only when the provider was never called.
- **Opt-out after a merge.** An opt-out link sent before staff merged two customers applies to the
  customer record that was kept. Consent and campaign rows move with the merge.
- **Cancelling a draft (`10.184`).** A draft that nobody approved can be cancelled after a confirmation (`retention.manage`). Its
  customers can join another campaign in the same month; the draft and its recipient rows stay as evidence with an audit entry. An
  approved campaign cannot be cancelled this way, only paused.
- **Contact evidence.** When the provider accepts a message, the case becomes `CONTACTED` with
  `contacted_at`. Earlier code never set it, so treatment conversions were not counted.
- **Linked coupon issuance** (opt-in per campaign, `issue_linked_coupon`):
  - The coupon is assigned to the recipient's wallet only after a provider accepts the message, in a
    savepoint.
  - Creating the draft needs `coupon.manage`, the permission for assigning a coupon by hand.
  - A customer who already holds that coupon in any state is skipped (`ALREADY_IN_WALLET`), so a
    redeemed coupon is never reset.
  - A failed issue never undoes the send record. The result per recipient is
    `coupon_issue_status`.
- **Attribution** (`bmsRetentionCampaignAttribution`, `retention.view`), over 30 days after each
  send:
  - the funnel, buyers and conversion
  - gross, returned and net sales; linked-coupon redemptions; points earned and redeemed
  - the planned budget
  - a holdout comparison. The control group is recorded when the draft is made; a filtered campaign
    drafted before that shows no control figure instead of an unfair one
  - each purchase and point entry counts for the last campaign the customer received, never for two
  
  It is correlation with a holdout, not proof the campaign caused the sales.
- **Pilot gate.** Real sends need `BMS_RETENTION_SEND_ENABLED=true` **and** the tenant UUID in
  `BMS_RETENTION_SEND_PILOT_TENANTS` (comma-separated). An environment that already had only the
  flag stops sending until its tenant is listed. Run the LINE provider test and a one-shop pilot
  first.
