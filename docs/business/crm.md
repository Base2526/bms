# CRM & Customer Conversations

> Entry point: [CLAUDE.md](../../CLAUDE.md) · Tools: [../ai/tools.md](../ai/tools.md) · UI: [../ui/customer360.md](../ui/customer360.md) · Data: `bms_customers`, `bms_customer_identities`, `bms_customer_addresses`, `bms_conversations` ([../architecture/database.md](../architecture/database.md))

## Customer identity

General-shop and pharmacy-shop archetypes use the same tenant-scoped CRM source of truth:
`bms_customers` for the person and `bms_customer_identities` for their channel accounts. Orders,
addresses, conversations, restock subscriptions, coupon wallet rows, and pharmacy assessments all
reference that shared `customer_id`; there is no separate pharmacy-customer table. This sharing is
inside one tenant only. Two different shops/tenants must never share or resolve customer data across
the tenant boundary.

A customer may come from multiple channels (LINE, TikTok, Facebook, Website, ...) that should
resolve to the same person. **Implemented matching key:** `(tenant_id, channel, external_ref)` via
`bms_customer_identities` — this is narrower than the originally planned priority list
(customer ID → LINE ID → TikTok ID → Facebook ID → email → phone). There is **no automatic
cross-channel dedup** by phone or email: the same person messaging via two different channels
becomes two separate customer records until staff manually merges them
(`mergeCustomers()` — see [../ui/customer360.md](../ui/customer360.md)).

For every persisted customer channel, the pipeline establishes the identity before routing either
the general commerce flow or pharmacy intake rather than waiting for checkout. New identities claim
older unlinked orders, conversations, restock subscriptions, and assessments with the exact same
channel key; migration `7.74__bms_shared_customer_identity_backfill.sql` repairs historical rows for
identities that already existed. This makes purchase history, saved delivery details, and consented,
customer-confirmed patient memory discoverable on later visits. It does not weaken the cross-channel
rule above: identities from different channels are still joined only by an explicit staff merge,
not by an unverified matching name or phone number.

Every API route that invokes the customer pipeline also invokes the shared Inbox logger, including
the legacy default-tenant LINE/TikTok mock routes. The logger establishes a missing identity before
persisting its conversation as a final safety net, so early-return and fallback replies do not leave
a persistable conversation detached from CRM merely because specialized routing returned first.

Channel identities may also cache platform display metadata. LINE OA currently syncs
`display_name`, `picture_url`, `status_message`, `language`, `profile_synced_at`, and any sync
error fields on `bms_customer_identities`. This metadata is a display fallback for Inbox only:
staff-maintained `bms_customers` data remains authoritative and must not be overwritten by a
background platform sync. GraphQL/UI reads must use the cache; they must not call external profile
APIs during list rendering.

A customer can have multiple shipping addresses (add/edit/set-default/delete from the Customers
page; deleting an address never affects the customer or their orders). For LINE/Facebook/Instagram/
Web/TikTok Chat orders, at least one address with `address_type = 'shipping'` is required before an
order can move from `PACKING` to `SHIPPED`; `shipOrder()` and `createShipment()` both enforce this.
Lazada/Shopee are exempt because the shipping address stays in Seller Center. Customers are **never
hard deleted** — only soft-deleted (`deleted_at`).

Customer profile, tags, address, default-address and soft-delete writes use a tenant transaction with
the authenticated staff editor and an audit row before commit. Choosing a new default clears the old
one in that same transaction; two choices for one customer serialize on the customer row. A failed
audit or second update rolls back the entire change. Soft delete rechecks usable member points in
its serializable transaction. An API update that omits phone, note or tags preserves the saved value;
explicit null clears it. Address updates likewise preserve omitted Thai-address codes and clear
the saved codes/text/postcode when the editor explicitly clears the structured fields. The staff
AI customer tool uses the same service and never supplies a model-selected tenant or editor.

The customer chat checkout reads delivery completeness through `getCustomerCheckoutStatus()`, scoped
to the channel identity. Its AI tool returns only booleans/counts, an optional address label, and
ordered missing-field names; raw CRM PII is not sent merely to decide whether a form is needed.
Complete saved details are reused automatically. Incomplete details are collected one field at a
time and saved by `saveCustomerCheckoutDetails()` only when the customer explicitly supplied them.
An identical shipping address is selected as default rather than inserted again.

Since `10.77`, new non-marketplace delivery addresses resolve through the platform Thai-address
hierarchy and save both stable codes and Thai display snapshots. Checkout forms use cascading
province/district/subdistrict selection. The customer AI tool resolves customer-typed address text
against the same master rows; a subdistrict name matching more than one province is a clarification,
never a guess. Legacy address rows without codes remain valid for ordering, shipping and display.

Customer-safe own-order status, payment submission, and reorder resolve the channel identity to its
canonical `customer_id` first. After staff merges duplicate LINE/Facebook/etc. records, those reads
therefore see the combined cross-channel order history. Legacy orders with no `customer_id` remain
readable only through their exact server-established `(channel, customer_ref)` key. A customer
reorder creates the new order on the channel currently talking to BMS POS+, even when its source order
came from another merged identity.

Payment auto-selection is deliberately narrower: it uses only the latest `PENDING` order whose
stored `(channel, customer_ref)` matches the current server-established identity. It never silently
selects a merged order from another channel, and Lazada/Shopee remain Seller Center-managed.
Repeated customer notices reuse an existing active payment instead of inserting another `PENDING`
payment row.

### Customers belong to the shop, orders to their branch

Every branch can find a customer, with their contact details, tags, notes, points and coupons. Staff limited to branches see only the
orders of those branches: lists, details, Customer 360, chat timeline, favourite products, order counts, spending, and the answers of
the staff assistant. Whether somebody is a new or a returning customer still counts the whole shop. Their customer summary is plain
text from their own numbers and is not stored, because the stored AI summary is shared by everybody.

### Customer-visible memory and “do not ask twice” behavior

Memory is scoped to the canonical customer that the server resolved; the model never chooses a
customer id. For ordinary commerce, a complete saved delivery profile is reused without asking the
customer to fill the form again. If it is incomplete, the assistant asks only the next missing field
and saves only what the customer explicitly supplied. A reorder may use verified order history, but
the server still composes a fresh itemized basket confirmation before creating the new order.

Pharmacy patient memory is narrower because it is health data. For the same canonical customer and
`SELF` relationship, intake may reuse only consented, customer-confirmed age (up to 365 days),
biological sex, allergies, and chronic diseases. Current symptoms, current medications, pregnancy,
breastfeeding, and every dependent-patient case are collected again. Reuse is disclosed without
echoing health values early; the final intake summary shows every reused and newly collected value
for customer confirmation before the case enters the pharmacist queue. Purchase history alone is
not consent. Full rules and a sample conversation are in
[the pharmacy README](../../apps/web/lib/bms/pharmacy/README.md#customer-facing-intake-and-final-confirmation-example).

Manual merge preserves customer-level profile fields as well as linked rows: tags are unioned;
missing phone/email/note/language/timezone values are filled from the merged record; and follow-up
opt-out is combined conservatively with boolean OR so merging can never silently re-enable messages
for a customer who opted out on either identity. It also moves orders, channel identities,
addresses, conversations, pharmacy/restock/coupon/loyalty history, POS deposits, identified
no-receipt returns, and store-credit ownership to the kept customer. Non-conflicting retention cases
move too; a same-period collision stays attached to the soft-deleted source row so treatment/holdout
evidence is not destroyed or combined unsafely.

Action Center detects possible duplicates by a sufficiently long normalized phone and shows counts
only, never the phone itself. This is review evidence, not proof: LINE and Instagram records are
merged only after staff verifies they are the same person. It also flags identified non-marketplace
customers with an active order but no phone or shipping address; checkout/shipping continue to block
at the normal completeness boundary rather than letting AI invent the missing PII.

### Reviewed staff merges and web-chat ownership (2026-10)

Customers, the assistant page and the global assistant drawer share one review dialog.
`bmsCustomerMergePreview` requires `customer.edit` and shows both customers, channel names,
masked phones, member numbers, and server-calculated counts/balances for orders, addresses,
conversations, pharmacy cases (no clinical text), ledger points, coupons, store credit, open
deposits, game passes/renewals and reservation requests. Recorded balances are not promises
of redeemable availability. Existing merge conflict/business rules remain in force.

`bmsMergeCustomers` retains its name and IDs but requires a `review` at execution time:
a ten-minute signed preview bound to tenant, actor, direction and snapshot; a reason
(`DUPLICATE_CHANNELS` / `DUPLICATE_ENTRY`); a verification method (`BOTH_CHANNELS`, `IN_PERSON`,
`SUPPORT_CASE`); a 3–120 character internal evidence reference; and explicit confirmation.
Old callers without review receive an actionable refusal. This is a staff attestation,
**not** automatic OTP verification or proof that an external case exists. Staff keep actual
evidence in the referenced record; never enter PII, credentials or health data in the reference.
AI only proposes IDs; staff enter evidence themselves.

The service re-reads the snapshot inside a serializable tenant transaction, locks customer rows
in ID order, checks the preview, and writes `customer.merge` before commit. Audit failure rolls
back the merge. Audit holds IDs, method, reason, evidence reference, impact totals and snapshot
digest, never raw contacts/clinical details or tokens. The private snapshot includes exact identity
bindings, so replacing/adding an account on the same channel also invalidates the preview; those
bindings never leave the service in the preview or audit. Revisions receive the authenticated editor.
Refresh and re-confirm after expired/changed previews or serialization conflicts. No automatic unmerge.

Web chat retains `{message, sessionId?, messageId?}` and `{reply, sessionId}`. The returned
`sessionId` is now an opaque signed bearer token valid for 30 days and bound to the URL's tenant.
Clients must store the **returned** value for subsequent requests. Only its verified internal
`web-UUID` reaches CRM/pipeline/Inbox. Responses add `sessionReset` and `Cache-Control: no-store`.
Message deduplication is scoped to the visitor as well as tenant/channel. Before a client has a
signed token, a separate bootstrap claim uses the legacy id (if any) and message id strictly for
deduplication, never identity ownership. Use a unique message id (or `Idempotency-Key`, allowed by
CORS) for every new message and keep it on retries. Bootstrap retries return `duplicate: true`
without the original reply/token/history; a lost initial token cannot be recovered using public ids.
Requests without a message id have no duplicate protection, as before.

Unsigned legacy IDs start a fresh visitor with `sessionReset: true`; historical CRM data is
retained but cannot be claimed with that unsigned ID. This one-time history discontinuity is
necessary because the old API recorded no ownership proof. Invalid/expired signed tokens return
401 `INVALID_CHAT_SESSION` before AI or Inbox work. The client should explicitly start a new
conversation without `sessionId`; never reattach old history by name/phone. This is anonymous
session continuity, not authenticated membership. Tokens must not be shared, put in URLs or logged.
There is no individual token revocation yet.

Both purposes reuse existing secret precedence: `BMS_CHECKOUT_SECRET`, `NEXTAUTH_SECRET`,
`AUTH_SECRET`, `JWT_SECRET`; production without a secret fails closed. Purposes are signed to
prevent token substitution. Rotation invalidates existing chat/review tokens. No database
migration or new required configuration is introduced.

## Omnichannel Inbox

Every conversation belongs to exactly one customer and is **never deleted**. Internal notes are
never visible to the customer.

**Implemented** (`bms_conversations` / `bms_messages` / `bms_conversation_notes`): accepted
text turns and supported media events are logged by the channel adapter when Inbox persistence succeeds.
One conversation = `(tenant, channel, customer_ref)`. Staff can assign conversations, set status
(`OPEN`/`PENDING`/`CLOSED`), tag, add internal notes (`inbox.manage` only), reply directly
(`sendStaffMessage`, with image/file attachments), and view a merged timeline of
messages + notes + orders. Since this session, a dedicated "ลูกค้า" tab also surfaces purchase
history, lifetime spend, tags, and notes the moment a conversation is opened — see
[../ui/customer360.md](../ui/customer360.md).
Sales reads enforce owner/helper scope in each service SQL statement, including nested GraphQL
messages, notes, helpers, events and each timeline source; an adapter check alone is not sufficient
when another staff member can reassign the conversation. New-conversation auto-assignment locks an
unassigned row and commits the owner and `inbox.assign` audit together; a human assignment wins if
it committed first. Pipeline conversation creation also uses a tenant transaction; an assignment
failure after creation does not make the created conversation disappear from the caller's result.
The self-availability switch requires `inbox.view` and the signed-in user's own ID. Migration
`10.118` provides a narrow `bms_app` function that checks the acting tenant and editor inside the
transaction before updating the legacy `users` table; it does not grant direct table UPDATE.

The list and selected detail use separate reads. Detail includes bounded message, note and system
event fields; `bms_audit_log.target` is text, so the event query compares it to the conversation
UUID converted to text. A selected chat shows loading, error/Retry, or not-found/access-denied
states instead of the unselected prompt. Its link keeps `?c=<id>` across refreshes. The page
marks unread as read only after a current message has loaded, and passes that message ID to
`bmsMarkConversationRead`. The server leaves unread intact if a newer inbound message committed
before the mark-read transaction. The optional ID keeps older callers compatible.

**Incoming-message alerts (2026-09):** `GlobalInboxNotifier` is mounted for every admin session with
`inbox.view`, not only on the Inbox route. A committed unread customer message outside the chat the
operator is currently viewing produces a local two-beep sound, an in-app toast and (when permitted)
a browser notification, all deep-linking to that conversation. The realtime payload names its
message source so staff replies and automated outbound follow-ups never alert the sender; repeated
delivery of the same message is deduplicated by its stable message id, including across several
open tabs on the same device. Diagnostic messages update the Inbox without ringing every coworker's
device. Browser autoplay restrictions are surfaced through the single global sound-recovery banner
shared with order alerts rather than failing silently. The in-app toast can show the conversation
context; the browser/OS notification uses a generic title without customer or message details so
the lock screen does not reveal them.

**@mention in internal notes (2026-07):** typing `@name` while writing a note opens a picker over
`bmsAssignableStaff` (Sales/Manager/Administrator only, same list used for assign/helper); selecting
a name inserts `@Name` into the note body for display and separately records the mentioned user's id
— the mutation (`bmsAddConversationNote(id, body, mentionedUserIds)`) never parses `@name` out of
free text, so a duplicate/misspelled name can't misfire. Each valid mention is both logged in
`bms_conversation_note_mentions` (tenant/note/conversation/user, with a `read_at` column reserved for
a future "my mentions" view) and pushed through the existing generic `notifications` table/
`notificationCreated` subscription — no new realtime channel. `GlobalMentionNotifier` (mounted
alongside `GlobalInboxNotifier`) turns that into a browser notification deep-linking to
`/admin/inbox?c=<id>` without putting note text on the lock screen. Gated by the existing
`inbox.manage` permission (creating a mention) and
`inbox.view` (reading your own); no new permission was added. A sidebar badge next to a dedicated
"เมนชันของฉัน" page (`/admin/inbox/mentions`, `bmsMyMentionsUnreadCount`/`bmsMyMentions`) lists a
user's own mentions, filterable by unread, with mark-read/mark-all-read actions
(`bmsMarkMentionRead`/`bmsMarkAllMentionsRead`) that use the `read_at` column reserved when the
mentions table was first created. These updates and the AI handoff counter use tenant transactions;
mention list joins bind note, conversation and customer rows to the same tenant.

The desktop right-hand Customer 360 panel also provides permission-gated Quick Actions: staff can
create a `PENDING` order for the active identity through the shared order service and can preview/
print an ephemeral invoice from an existing order. These actions do not move CRM or order business
rules into the frontend.

**Outbound message status (Phase 1):** capability-gated per channel. LINE/Facebook/Instagram AI replies
start `PENDING` when saved, then become `SENT` or `FAILED` after the channel call. `FAILED` shows a
"ส่งใหม่" retry button; the server permits retry only while the message is still failed. Web/TikTok/
Shopee/Lazada don't push at all yet, so they're marked `SENT` once persisted (no fake failure state). Read
receipts are not implemented on channels that can't genuinely report them (LINE, TikTok).

The Inbox composer reads `supportsOutboundPush` from the backend. For web/TikTok/Shopee/Lazada it
labels the action as **Save in Inbox** and warns that the text will only be visible to staff. A
failed LINE/Meta push keeps the saved message, shows a failure, and permits a server-checked retry
only for an explicit `FAILED` status. An uncertain or partly accepted provider request is held for
manual review. If the provider accepted a staff reply but its status write failed, the mutation
reports the acceptance with `needsReview`; the stored row stays `PENDING` and the UI asks staff to
check the channel before replying again. Shopee and Lazada webhook payload/signature mappings
remain unverified scaffolds;
their Inbox presence is not evidence of a production chat integration. TikTok has no outbound send
API in BMS POS+ yet. Inbound text on TikTok/Shopee/Lazada is saved for staff without running AI or
committing an unseen business action. Web chat returns an AI reply in the widget's HTTP response; staff Inbox drafts are
not pushed back to the widget.

Meta messages that contain an attachment and a text caption are saved together as an inbound Inbox
message for staff. The AI text pipeline does not inspect attachments, so it does not answer those
messages as if it had seen the media.
If LINE media cannot be downloaded, Inbox records a clear unavailable-file note so staff can ask
the customer to send it again; the attachment is never shown as if it were stored.

**Diagnostics:** `/admin/inbox/realtime-diagnostics` is not a customer channel. `Emit` proves only
that realtime invalidation reaches the browser; it does not create a conversation. `Create Msg`
creates a tenant-scoped diagnostic conversation/message with `customer_ref =
diagnostic:{channel}:{adminId}` and `sender = diagnostic` so staff can verify that the Inbox list
updates immediately. It does not call the AI pipeline and does not send anything to external
platforms. Conversation/message/audit commit together, so a failed diagnostic write leaves no
partial test message. Non-AI inbound media likewise commits its conversation unread update with
its message; failure rolls both back. Post-commit auto-assignment failure does not misreport a
persisted message as lost.
If a LINE/TikTok/Shopee/Lazada non-text event cannot be saved, its pre-effect idempotency claim is
released and the webhook fails so a provider retry can try again. A missing LINE user identity is
reported and never enters the AI or Inbox path. Meta's durable worker marks an unsaved media turn
or an unsaved AI turn for manual review instead of recording a false success; a text turn may already
have performed an action or sent a reply, so it is never replayed automatically.

Permissions: `inbox.view` / `inbox.reply` / `inbox.manage` · `customer.view` / `customer.edit`.

**Follow-up Automation (MVP core, `lib/bms/followups.ts`, migration `7.52`):** rather than a fixed
timer, a configurable Rule Engine decides whether a customer whose conversation went idle should be
re-engaged. `bms_conversations.last_sender_type` tracks who sent the most recent message
(`customer`/`staff`/`ai`) so the scheduler can tell "the customer already replied" without joining
`bms_messages`; a per-customer `followup_opt_out` flag (`bms_customers`) suppresses future
follow-ups entirely. Every AI-drafted follow-up records why it was sent (`message_goal`, e.g. Close
Sale/Recover Abandoned Cart) and is stored in `bms_messages` like a normal AI reply, tagged
`meta.followup`, so it appears in the same conversation thread. Six stop conditions — customer/staff
already replied, conversation closed, retry limit reached, customer opted out, rule disabled — are
**always enforced by the scheduler**, not something a rule can turn off. Managed at
`/admin/followup-rules` (`followup.manage`) and observed at `/admin/followup-queue`
(`followup.view`, seeded to Sales as read-only). A completed job is not silently scheduled again for
the same inbound customer message; a later inbound message can start a new round. An outbound row
is committed before provider I/O; a confirmed
delivery failure leaves failed work for staff, while an uncertain or partial result stops subsequent
automatic rounds until staff checks the actual channel. An accepted provider send whose final DB
status cannot be written also stops later rounds for manual review. Each job outcome, history row and audit row
commit in one tenant transaction.
New jobs are scheduled only for LINE/Facebook/Instagram, the channels with an outbound API.
Older jobs on Web/TikTok/Shopee/Lazada stop as `channel_no_outbound` before generating AI text.
As of 2026-08-11, the queue page also includes a
**heuristic opportunity score** (`HOT/WARM/COOL`) per job plus a lightweight analytics summary for
the last 30 days: sent/skipped/failed counts, reply rate after follow-up, order-after-follow-up
rate, top goals/intents, and a 7-day trend. These v2 metrics are intentionally heuristic and
observational: they help operators prioritize and review rule quality, but they do not yet replace
the scheduler's rule matching with a separate numeric scoring engine. See `CLAUDE.local.md` §
Follow-up Automation for what is still deliberately not implemented (multi-step workflow branching
and a full scoring/workflow model).

## Self profile

Separate from CRM customer records, staff/admin users now have a self-service profile page at
`/admin/profile` backed by `bmsMe`, `updateMe`, and `uploadAvatar`. This is for the logged-in
operator's own account metadata (name, phone, language, avatar, and UI theme preference) and does
not change customer records or tenant-wide user-role assignments. The UI theme is stored on
`users.theme_preference` as `system`, `light`, or `dark`, so it follows the user across devices
after login while public/signed-out pages continue to use the local cookie/storage fallback.
UI language works the same way via `users.language` (`th`/`en`), synced into the browser's `lang`
cookie on login and re-applied with a page refresh (language, unlike theme, is resolved
server-side to pick an i18n dictionary, so it needs that refresh rather than a client-only toggle).
The setting only changes pages wired to the i18n dictionary. As of 2026-08-13 that is every public
marketing/auth page, the storefront, the checkout, the nav chrome, and 48 of 78 admin pages; the
remaining admin files are layout/loading guards and English-only legacy platform pages rather than
untranslated Thai. See [AGENTS.md](../../AGENTS.md) § i18n coverage for the current breakdown, and
re-run the audit there instead of trusting a percentage written in prose. New accounts default to
Thai (migration `7.81`).
## Retention engine (9.14)

`lib/bms/retention.ts` builds a monthly, tenant-scoped case for each identified customer with paid
POS or online orders. It derives recency, frequency, monetary value, an expected return date from the
customer's observed purchase gap, an at-risk score and an RFM segment. A basket-pattern query may
recommend a product only when verified orders support it; otherwise the product remains empty.

Each case snapshots the recommended channel, bilingual message, offer, product and evidence. It is
propose-only: treatment cases move `NEW -> ACCEPTED -> CONTACTED`, while holdout cases are hard-blocked
from contact. A later paid order converts the case and attributes revenue. The dashboard compares
treatment and holdout conversion rates; `treatment rate - holdout rate` is reported as incremental
lift. Conversion attribution is bounded to 30 days from contact for treatment and case creation for
holdout; open cases older than that window expire so later organic orders are not misattributed.
This is an experiment estimate, not proof of causality when cohorts are small.

## Structured Thai address references (`10.76`)

Customer addresses may store nullable province, district and subdistrict codes plus the existing
postcode and free-text address. New back-office selections are validated against the platform
master hierarchy and save the Thai province/postcode snapshot. Existing text-only addresses remain
readable and editable and do not block orders or tax documents.
