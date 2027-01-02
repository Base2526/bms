# BMS status log

Per-feature decision narrative moved out of [CLAUDE.md](../CLAUDE.md) on 2026-10-13 to keep the
always-loaded agent context small. The moved text is unchanged; newest entries are at the end.
Entries were brought up to date on 2026-12-23 (through migration `10.186`). The
detailed 2026-11-16 boundary and log notes are in [feature-log.md](feature-log.md). The compact area index lives in CLAUDE.md
§ Current status; full
per-domain rules live in [agent-invariants.md](agent-invariants.md).

## Current status summary (as written 2026-11)

Not production-ready (🧪): **Shopee/Lazada** (beta, signatures unverified) · **Flash/Kerry carriers**
(safety layer done, adapters await a real merchant contract) · **AI Pharmacy Intake** (flag-gated
off) · **e-Tax submission** (built, gated off by default, no signing/submission provider verified) ·
**ESC/POS printing and cash drawer** (browser WebUSB code and the native app's Wi-Fi/LAN raster
receipt printing are written and unit-tested but never certified on real hardware) ·
**Windows/Linux/macOS desktop POS client** (MVP shell — every package is unsigned, with no
auto-update and no offline tender) · **Delivery platforms** (foodpanda sandbox/shadow only; GrabFood
and LINE MAN contract-blocked; no provider is live-ready) · **Retail Local** (technical pilot, not
Commercial/GA — installers are unsigned and clean-machine/restore/failure drills are still open) ·
**Tax-invoice PDF email and the SMTP relay** (built, not yet sent through a real provider) ·
**Automated AI plan billing** (none; plan prices are catalogue evidence, not payment) · **Q4
profit/growth simulation** (planned). Pharmacy guidance texts have not been clinically reviewed by a
licensed pharmacist.

Built but explicitly not rolled out: lot identity through branch transfers (`10.107` — committed and
clone-DB verified, WIP for rollout, production deployment unverified); bank reconciliation
(`10.110`, both feature flags off by default, migration-first controlled pilot); branch requisitions
and store operations (`10.87`–`10.88`, `10.91`–`10.98`, code built, not piloted); platform master
data (`10.76`–`10.86`, pilot data review pending). A migration file in the repository is not
evidence that a target database has it — check the target before claiming a feature there.

Everything else in the CLAUDE.md area index is built. POS counter sale/return/refund and Thai tax
invoicing (migrations `7.84`–`7.95`), membership/tiers/loyalty points (`7.96`), parked bills +
drawer movements + void + shift report (`7.97`, hardened through `9.5` with idempotent drawer cash
movements, whole-bill serial checks, and shift-report correctness fixes), inter-branch stock
transfers + stock counts (`7.98`), and a keyboard-wedge Scan Manager plus retry-safe PO receiving at
the register (`9.6`) are fully built — see [business/pos.md](business/pos.md) and
[business/inventory.md](business/inventory.md). The `8.0`–`9.4` POS additions — blind close/no-sale
(`8.0`), wholesale price tiers (`8.1`), blind returns (`8.2`), serials (`8.3`), commission (`8.5`),
non-stock charge lines (`8.6`), promotions (`8.7`), bundles and scale barcodes (`8.8`), gift
cards/store credit (`8.9`), deposits (`9.0`, `9.2`) and branch management (`9.1`, repairs
`9.3`–`9.4`) — each have their own section in those two documents. Their per-migration build/verify
narrative, like that of later migrations, is archived in
[local-notes-archive.md](local-notes-archive.md); search it by migration number (for example
`grep -n "8.7" docs/local-notes-archive.md`).

The native iOS/Android register has one-shot camera scanning and an explicitly opened, focused
Bluetooth/USB HID mode. It remembers camera versus hardware input on the device, keeps the modal
open for consecutive scans, suppresses CR+LF duplicates, and preserves the existing modifier/pack
selection flow. Global hardware-key capture outside that modal and real-device scanner certification
remain rollout work; this is not the browser Scan Manager's global PREFIX mode.

The commercial intelligence roadmap is built through **Q3**: Phase 1 bundles the daily Action Center
and inventory purchasing intelligence (`9.12`–`9.13`, extended per branch by `10.99`–`10.100`),
while Phase 2 adds the monthly customer retention engine (`9.14`) with RFM/risk scoring, verified
next-product evidence, a propose-only comeback queue, deterministic holdout, and bounded 30-day
conversion attribution. See [ui/dashboard.md](ui/dashboard.md),
[ui/retention-engine.md](ui/retention-engine.md), and [business/crm.md](business/crm.md). Q4
profit/growth simulation remains planned. The commit-bound release inventory is
[release-feature-control.md](release-feature-control.md).


## Feature entries

**REST surface hardening (2026-08-24, no migration)** — `middleware.ts` only guards `/admin/**`, so
every route under `/api/**` needs its own check. Twenty-three single-tenant-era routes had none:
`/api/bms/reserve` could reserve stock in *every* shop selling a SKU without logging in, and the
order/payment/purchase/shipment/report/inbox routes let an anonymous caller act on the default shop.
All now use `authorizeAdminRoute(<permission>)` with the tenant taken from the signed session; two
webhook mocks that cannot check a session are 404 in production, the public demo endpoint gained a
rate limit, and the two upload routes — authenticated but permission-less — now require the
permission the step that consumes the file needs. `/admin/products` also gained a drill-down that answers "who is holding this reserved
stock". Details: [business/inventory.md](business/inventory.md) and
[architecture/api.md](architecture/api.md).

**Global AI Work Assistant (2026-08-28, no migration, no new permission)** — the staff tool-calling
runtime now also serves `bmsWorkAssistant` from a Drawer on every back-office page, grounded on a
deterministic bilingual catalog (51 capabilities, 119 guides, 20 FAQ answers, 24 limit groups/139
rules per language — counted from the catalog module on 2026-10-02; counts drift as features ship, so re-count
before quoting them, and note the board-game queue/reservation/offer/renewal work is **not yet** in the catalog)
covering every Sidebar
destination and every routable Admin page. `/pos` gets the same catalog as offline guide search with
no GraphQL/AI call, so a `pos_only` cashier is never pulled toward `/admin`. No new tool executes
anything a permission did not already allow. The FAQ *and* the limits/traps moved out of
`/admin/manual` into the catalog, so the page and the assistant read one array instead of two copies. Every question the product asks
is pinned to the entry that must *lead* its answer (`scripts/ai-eval/work-assistant-question-corpus.mts`)
— retrieving the right guide at rank 6 is a failure, not a pass. Coverage, status vocabulary and the
regression gates: [ai/work-assistant-coverage.md](ai/work-assistant-coverage.md).

**Credit sales and accounts receivable (`9.30`, written 2026-08-27)** — a `CREDIT` payment method
completes an order and deducts stock like any other sale, but opens an AR invoice in the same
settlement transaction instead of counting toward drawer cash; collecting the debt later is a drawer
cash-in on the *collecting* shift, never a payment added to the old order. Credit limits are checked
before order creation and again under the account lock after stock settlement, and a return against
`CREDIT` reduces the debt immediately — a resulting negative balance transfers to the oldest open
invoice under that lock rather than reporting debt the customer no longer owes. `ar.writeoff` stays
separate from `ar.manage`. See
[agent-invariants.md § POS and tax](agent-invariants.md#pos-and-tax).

**Shop archetype lock + bilingual labels (2026-08-31)** — the `9.40`–`9.43` archetype work expanded
the catalog and now locks `business_archetype` after the tenant's first real order; the dropdown
labels themselves now live in the shared `th`/`en` dictionary. Demo rows marked with `FAKE-*` stay
editable, but real order history freezes the preset so AI guidance, onboarding checklists and
capability defaults cannot drift behind the business record. See
[ui/shop-signup-archetype-spec.md](ui/shop-signup-archetype-spec.md) and
[shop-archetype-guide.md](shop-archetype-guide.md).

**Restaurant POS (`9.44`–`9.45`, 2026-09-01)** — `/pos/restaurant` is a separate operating surface
selected only for the `restaurant` archetype: floor plan, open checks, kitchen rounds sent before
payment, table moves, split-tender checkout and a branch-scoped kitchen display. It reuses the one
POS settlement engine (`recordPosSale()`), so money, stock, FEFO lots, the drawer and tax documents
keep a single formula. `9.45` closes the remaining core gaps: a modifier's `price_delta` is
server-owned catalog data resolved inside the order transaction and snapshotted into that line's
sale-time pricing — the register submits codes, never prices — and floor setup, kitchen transitions
and whole-check cancellation get semantic permissions (`restaurant.floor.manage`,
`restaurant.kitchen.update`, `restaurant.check.cancel`) instead of borrowing `pos.device.manage`
and `order.ship`. Replacing a check's reservation for a later round now happens in one transaction
through `createOrderInTx()`: a round that cannot be reserved rolls back to the previous order rather
than leaving food already cooking without reserved stock. See
[business/pos.md](business/pos.md) § Restaurant POS and
[architecture/database.md](architecture/database.md) § Restaurant POS.

**Product catalog foundation + multi-store stock capabilities (`9.40`–`9.43`, `9.51`–`9.52`,
2026-08-31–09-02)** — `bms_product_variants` is now the source of truth for a product's
serving/size options, independent of branch stock: a `RECIPE`/`NON_STOCK` item's own inventory row
stays at zero on purpose, so a variant can exist while every branch has zero stock. Inventory/pack/
recipe/modifier writes sync a variant row into it one-way; reading `bms_inventory` to discover a
product's sizes is wrong for these policies and was found live in the AI chat stock-check path.
`bms_product_sales_surfaces` makes channel visibility explicit
(`RETAIL_POS`/`RESTAURANT_POS`/`PUBLIC_STOREFRONT`/`CUSTOMER_AI`/`ONLINE_ORDER`) and separate from
`active` lifecycle state; a new/imported product is a draft until a surface is turned on. `NON_STOCK`
(`9.52`) sells with zero ingredient tracking, using `cost_price` for margin reporting, as a stepping
stone toward `RECIPE`. Of the thirteen `bms_store_capabilities` flags an archetype preset can carry,
only five gate real behavior (`RECIPE`, `MODIFIER`, `WEIGHTED_PRODUCT`, `WASTAGE`,
`KITCHEN_WORKFLOW`); the rest describe what the shop's data already looks like. See
[business/inventory.md](business/inventory.md) §§ Multi-store stock policies / Catalog
lifecycle and [agent-invariants.md](agent-invariants.md#product-catalog-variants-sales-surfaces-and-stock-policies).

**Kitchen stations (`9.53`–`9.54`, 2026-09-02–09-03)** — a station is a registered work area
(`bms_kitchen_stations`: id, active flag, sort order, optional branch scope), not a free-text label
and not a branch. Tickets carry both `station_id` and a name **snapshot**, so renaming a station
never rewrites what the kitchen already saw, and a branch-scoped station's bills from elsewhere
route to an unassigned column instead of a kitchen that branch doesn't have. Per-station SLA
thresholds color the register KDS and `/admin/kitchen`; a station stays open to new tickets even
after being deactivated, because losing food off the board from a settings change is worse than a
ticket sitting on a station being retired. See [business/pos.md](business/pos.md) § Kitchen
stations.

**Restaurant chat ordering + delivery (`9.55`–`9.57`, 2026-09-04)** — a `restaurant`-archetype shop
can now take food orders through chat/online and hand them to the kitchen and a delivery rider,
reusing the existing `flat` shipping mode and prepaid-only checkout rather than building a second
fulfillment model. A branch can mark one menu item "sold out today" (`9.55`) without touching
`bms_products.active`; the flag resets on the earliest of a 15-minute cron (honoring each shop's own
reset time/timezone) or the branch's next shift-open — shift-open clears only closures whose
service day has actually ended, never the whole branch, because a shift belongs to a device and a
cashier, not to a service day. An online order requires an explicit branch and `DELIVERY`/`PICKUP`
choice (`9.56`); payment alone never creates kitchen work, only a human `PAID -> PACKING` accept
does. Line cancellation (`9.57`) reuses the POS return engine rather than a second money path,
writes an immutable merchant/customer cause, and reprices/absorbs/queues a refund exactly like a
counter partial return. A same-day recheck found and fixed ten defects before this shipped
end-to-end, including a query ordering by a `bms_locations` column that does not exist (every
online order failed to create), a migration that could drop the wrong `bms_order_discounts` check
constraint, and the same "read `bms_inventory` instead of the catalog variant" mistake called out
above — see [business/restaurant-chat-delivery.md](business/restaurant-chat-delivery.md) for
the full brief and [local-notes-archive.md](local-notes-archive.md) § Restaurant chat delivery rollout
(2026-09-04) for the incident-by-incident record.

**Pharmacy non-clinical customer assistance (`10.44`, 2026-10-07)** — fixed medication-advice
handoff remains active with intake disabled. Pharmacy-only reads expose shop-transcribed label
facts, bounded expiry snapshots, historical shift evidence (not confirmed presence) and own-case
status/expiry without health content. No invented reply ETA or clinical activation. See
[pharmacy README](../apps/web/lib/bms/pharmacy/README.md#non-clinical-customer-assistance-1044).

**Restaurant customer answers + reservation requests (`10.43`, 2026-10-07)** — customer product
tools now read structured, shop-maintained positive allergen declarations and dietary labels; an
empty/unreviewed declaration remains unknown and cross-contact is never guaranteed. A branch-safe
aggregate tool reports current table/queue/kitchen counts but deliberately returns no invented
wait/preparation estimate. Chat may submit a table `REQUESTED` row linked to the canonical customer,
but only a PIN-authenticated `pos.sell` operator can accept it into the operational waitlist; the
server-built reply always says the table is not reserved or confirmed yet.

**Restaurant floor editor + table QR self-ordering (`9.59`–`9.60`, `9.62`, 2026-09-06)** —
`/admin/restaurant-floor` lays out zones and tables by drag-and-drop and prints one rotatable QR per
table; a guest who scans it gets a menu bound to that table's **already-open** check and can only
send a `PENDING` proposal, which a PIN-verified `pos.sell` operator accepts (lines + reservation +
kitchen round in one transaction) or rejects with a reason. Possession of a printed token identifies
a table, never a right. A recheck of the whole restaurant surface fixed three things that made the
feature unsafe or unusable in a real service: `9.62` stops the QR expiry trigger from firing on the
reversible `CLOSING` settlement claim — before it, **one mismatched payment silently destroyed every
waiting proposal at that table and cut every guest's phone, permanently**; the "sold out today" gate
moved from order-rebuild time to the moment a line enters a check, because re-gating a whole dine-in
check made a dish marked sold out *after* it was served block that table from sending another round
or paying at all; and every floor operation (including QR rotation, which invalidates a sticker on a
physical table) now resolves the owning branch and honours `bms_user_allowed_locations`. See
[business/pos.md](business/pos.md) § Table QR self-ordering and
[agent-invariants.md § Restaurant POS](agent-invariants.md#restaurant-pos-dine-in).

**Transactional realtime invalidation (`9.70`–`9.74`, `9.84`–`9.86`, updated 2026-09-14).** The shared event
contract, outbox, domain triggers, leased dispatcher, hardened database-free WS gateway,
HTTP-minted tickets, one generic stream and 18 named views pass pure and local DB contracts.
`9.73` fixed the first POS device row-shape failure and `9.74` split the device/shift trigger
functions permanently; `9.84` filters heartbeat noise, `9.85` closes the final 20 known
business-table coverage gaps, and `9.86` invalidates parked bills when resume/discard deletes them.
The coverage guard now checks each `INSERT`/`UPDATE`/`DELETE`, not only whether a table has some
trigger. A live local probe has also proved HTTP ticket minting and PostgreSQL ->
outbox dispatcher -> Redis -> two WS instances. Browser POS and `apps/mobile` now call named views;
RN also compiles generated Apollo operations and verifies cashier PIN through GraphQL. Keep REST and
polling until per-workflow parity plus production recovery/load proof pass. Rollout flags gate
*delivery only* — see
[agent-invariants.md § Realtime invalidation](agent-invariants.md#realtime-invalidation-architecture).
**`apps/ws` and `apps/web` deploy together or not at all**, `WS_ALLOWED_ORIGINS` has no safe
default, and every Redis command on this path is time-bounded — the deployment requirements and
what each gets wrong are in
[architecture/realtime-production-audit.md](architecture/realtime-production-audit.md#deployment-requirements-verified-2026-09-14).

**Board game cafe (`9.79`–`9.83`, 2026-09-14).** The `board_game_cafe` archetype now has an
operational module for timed table play without turning play time into a Product field. Board-game
tables, time rates, participants/bill groups, fixed-duration alerts, member lookup, playable game
library copies, POS handoff, receipts/reprints and opt-in public nearby-store discovery are wired
through `apps/web/lib/bms/boardGameCafe.ts`, thin REST routes, `/admin/board-game`, `/pos`, and the
public `/board-game` directory. Settlement still uses the existing POS order/payment path, while
public discovery exposes only published profile data, rates, game highlights and aggregate table
availability. The platform-admin fake seeder now creates a removable full operator dataset for this
archetype, including members, alert states, split billing groups, loans/issues and an unpublished
discovery draft. Member passes (`9.92`), encrypted identity holds (`9.93`) and automatic renewal
(`10.4`) have since landed; board-game profitability/utilization analytics remain a later
reporting phase. See
[business/board-game-cafe.md](business/board-game-cafe.md).

**A board-game bill belongs to a group, not a table (`9.89`, 2026-09-15).** `9.80` put the money on
the table session — one settlement key, one frozen snapshot, one settling order — so a split table
could produce only one bill and "this group pays and leaves" had nowhere to be recorded.
`bms_board_game_billing_groups` now owns the settlement state; the session owns seating and timing.
An unsplit table still produces exactly one bill, because one group is created for it. Closing a
table closes every open group into **one bill each**, charging only that group's people, and the
table's status is derived from its groups — paying one bill never frees a table where another group
is still playing. Every operation that names a bill takes a group id; a table id is ambiguous the
moment the table is split. The session's own money columns are kept as history and are no longer
written. This is phase 1 of moving the billing unit from the table toward the person; table moves
that do not touch billing build on it.

**A board-game bill can be ordered onto during play (`9.90`, 2026-09-15).** Phase 2: staff add
snacks and drinks to a group's tab while the table is still playing, and the stock is reserved at
that moment — because the drink is already gone, and an unreserved one can be promised to a second
table that only finds out at settlement. `bms_board_game_group_items` is the tab; the group's
PENDING order is a reservation derived from it and rebuilt whenever the lines change. Settlement
releases that reservation **inside the same transaction** that builds the final bill, so stock is
never briefly free. Closing a table bills the tab and the play time on one order. See
[business/board-game-cafe.md](business/board-game-cafe.md) and
[agent-invariants.md § Board game cafe](agent-invariants.md#board-game-cafe).

**A board-game group can pay while the others keep playing (Phase 3, 2026-09-15).** The register can
freeze one `OPEN` billing group, settle its time plus tab through the existing POS flow, and leave
every other group accruing time on the same occupied table. The session status remains derived from
all groups, so paying the early bill never frees the table. Game loans belong to the session: an
early group may leave while a copy remains in use, but the final open group cannot close until all
copies are returned. Browser REST and native GraphQL expose the same `group.close` operation and
checkout is addressed by billing-group id throughout.

**A board-game table can be moved or merged without touching a bill (`9.91`, 2026-09-15).** Phase 4
splits *where a party sits* from *whose visit it is*: `bms_board_game_seatings` is the current
physical occupancy of one table, and a session points at the seating it currently occupies. Moving
sends the selected party to a free table — the seating itself when the party sits alone, a detached
new seating when the table had been merged, so merging is not a one-way door. Merging sends every
party at a table into an occupied destination and closes the source as `MERGED`; several sessions
then share one card on the floor while each keeps its own clock, tab and bills. Neither command
touches a session, billing group, tab row or order. `bms_board_game_sessions.table_id` becomes
history — the table the visit *opened* at — so every "which table is this?" read goes through the
seating, and a table is free only once every session sharing it is settled or cancelled. See
[business/board-game-cafe.md](business/board-game-cafe.md) and
[agent-invariants.md § Board game cafe](agent-invariants.md#board-game-cafe).

**A board-game member can pay for play time in advance (`9.92`, 2026-09-15).** Phase 5 sells a
monthly unlimited pass or an hour bundle as an **entitlement, not a Product** — no SKU, no stock,
with the plan's price/kind/minutes snapshotted onto the member's contract so a later price change
never rewrites what was sold. The minute balance is a cache of `bms_board_game_pass_ledger`.
Coverage is applied when a billing group is **closed**, which is the one moment a group claims
settlement exclusively: the passes are locked, the frozen charge snapshot records the gross amount,
covered minutes and covered amount per person, and the minutes are spent in the same transaction —
a preview never spends a quota. An unlimited pass leaves exactly ฿0, and such a bill is the only
sale in the platform allowed to settle with no payment lines. Closing twice spends nothing twice,
and cancelling a table that was already closed gives the minutes back. Selling a pass is its own
permission (`board_game.pass.manage`) in the shape gift cards already use; taking the money still
goes through the existing POS sale. See
[business/board-game-cafe.md](business/board-game-cafe.md) and
[agent-invariants.md § Board game cafe](agent-invariants.md#board-game-cafe).

**A board-game cafe holds a card, not an ID database (`9.93`, 2026-09-16).** Phase 6: the card a
cafe keeps while a game box is out becomes a record instead of a slip of paper. A hold belongs to
the **visit**, not to the member, and the number is optional — a shop that only keeps the physical
card still gets the gate, and requiring the number would push it back to paper. When typed, the
number goes through `encryptSecret()` before it touches the table and only its last four characters
ever leave the server. **Handing the card back erases the name, the number and the tail in the same
transaction**, leaving a tombstone that still answers "did it go back, and who handed it over"; a
hold that is still `HELD` keeps its number on purpose, because that is the incident it was recorded
for. **A table cannot end while a card is held** — at all three exits (last billing group, whole
table, cancel), and only at the last group so an early-paying party still leaves normally. Reading a
stored number back is its own permission (`board_game.identity.reveal`, Manager), exists only in the
back office, and is audited every time: a register is a shared screen that faces the customer. See
[business/board-game-cafe.md](business/board-game-cafe.md) and
[agent-invariants.md § Board game cafe](agent-invariants.md#board-game-cafe).

**Board-game branch and checkout hardening (`9.94`, 2026-09-16).** A sold member pass now snapshots
its branch, so editing a plan cannot move old entitlements and a branch pass cannot cover another
branch's visit; scoped lists and outstanding totals use the same contract scope. Pass issuance
rejects a missing branch for branch plans, validates linked orders in-tenant, and hashes every
semantic field for idempotency. Identity holds can be taken only while a session is `OPEN`, final
POS settlement rechecks old held-card rows, and the settlement lock order is session → billing group
→ order to match close/cancel and remove the payment-time deadlock.

**Reports that can be persisted, and profit that cannot be rewritten (`9.95`, `9.97`,
2026-09-17).** `/admin/reports` grew past its original three exports, but
`bms_generated_reports.report_type` still carried the `7.53` CHECK — the new management reports were
generated and then refused at insert. `9.95` widens it. `9.97` is the larger rule: historical profit
used to join **today's** `bms_products.cost_price`, so editing a cost silently rewrote last quarter.
Each sold line now carries `cost_amount_snapshot` with a `cost_snapshot_source`; new sales are
`CATALOG_AT_SALE` and rows reconstructed at migration time say so, because a reconstruction must
never be presented as equally authoritative evidence.

**A board-game guest can call staff without touching the bill (`9.96`, scope hardened by `9.98`,
2026-09-17).** A table QR (`/bg/...`) raises a service call. It is operational work only: it never
moves play time, a bill, stock, or a game-copy condition, and a reported game problem still goes
through the existing loan/issue path. The call is session-scoped, so move/merge resolves the current
table from the seating and a terminal session revokes the guest token and expires its open calls.
`9.96` copied branch/session/token/table ids onto the call row for fast reads but proved only tenant
ownership one pair at a time; `9.98` adds the composite constraints, so a future writer cannot
assemble a session, token and table from three different branches of the same tenant.

**A party without a table is its own state (`9.99`–`10.2`, 2026-09-17).** A board-game session only
starts once a party has a real table, so everything before that lives in
`bms_board_game_waitlist` — never a second clock, bill, stock reservation or POS path. A walk-in
takes a queue number scoped to the branch **service day** (shop timezone, 04:00 by default), because
a cafe open past midnight must not hand out queue 1 in front of people who have waited an hour.
Seating locks the row and calls `openBoardGameSessionInTx()` in the same transaction, so a commit
can never leave a seated queue with no clock. `10.0` adds advance reservations as the same row with
`kind = 'RESERVATION'`, serialized per table by an advisory lock; check-in converts the promise into
today's queue. `10.1` opens an explicit per-branch public request: the customer gets `REQUESTED`,
not a table, until PIN-authenticated staff confirm it under the same overlap checks, the manage
token is stored only as a SHA-256 hash, and reminder delivery is a retryable projection that is
never authority for the booking. `10.2` completes it — branch-local time input, bounded
request/payment expiry, decision-delivery evidence, and a reservation **deposit carried by the
existing payment ledger**: a deposit is a liability until it is applied to a real POS order, never a
Product SKU and never a second board-game money ledger.

**A play-time package is chosen by the server, not by the register (`10.3`, 2026-09-18).**
`bms_board_game_offers` holds typed rules over the frozen play-time charge only — percentage off,
fixed price per person, or one fixed price for the billing group — optionally scoped by
branch/date/weekday/time and gated on a minimum duration, party size, or an exact SKU that is
**already on the group's real tab**. That SKU stays an ordinary Product line with its normal
reservation and stock movement; an offer never manufactures an included item. At group close the
server evaluates every eligible offer, compares the best result with member-pass coverage, and
freezes the winner into the charge snapshot — they never stack, and a tie chooses the offer so no
pass quota is burned. Both registers read that frozen amount and show one compact explanation; the
catalogue is Admin-only (`board_game.offer.manage`). See
[business/board-game-cafe.md](business/board-game-cafe.md) and
[agent-invariants.md § Board game cafe](agent-invariants.md#board-game-cafe).

**A member pass can renew itself, but only from real money (`10.4`, 2026-09-18).** The platform has
no verified stored-card provider, so automatic renewal is deliberately funded by **store credit
bound to the same CRM customer** — pretending to charge a card would be a promise the system cannot
keep. Staff enable it from an active pass and record consent; the agreement snapshots the sold terms
and branch, and each due cycle creates a **new** pass instead of extending the old entitlement. The
frequent guarded cron (`/api/bms/board-game/pass-renewals/run`) locks one agreement and its funding
credit, then writes the pass, its ledger `ISSUE`, a confirmed `BOARD_GAME_MEMBER_PASS` payment and
the store-credit `REDEEM` in one transaction. Expired, foreign or insufficient credit creates no
entitlement at all: the agreement becomes `PAST_DUE` and retries the same scheduled cycle. The
generic payment-refund button refuses a renewal payment, because it knows neither whether the pass
was used nor which credit to restore, and marking money refunded without moving any is worse than
no button.

**A register can say what went wrong on it (no migration, `support.logs.view`).**
`POST /api/pos/diagnostics/events` accepts bounded batches of device telemetry on a device token,
rate-limited per device, with tenant/branch/device derived from that token and the actor recorded as
`pos:<device id>`. It deliberately needs **no cashier PIN**: it touches no money, stock or document,
and the events worth having most — a rejected token, a failed bootstrap, a dead network — happen
before anyone has typed one. Staff read them back through `bmsPosDeviceDiagnostics` on
`/admin/pos-devices`, gated by `support.logs.view`.

**A desktop register is a window onto `/pos`, not a second register (`apps/desktop`, no
migration, no permission).** The Electron shell for Windows, Linux and macOS hosts the same authoritative
`/pos`, `/pos/restaurant`, `/pos/display` and `/pos/manual` routes: it carries no database, no
pricing and no settlement path, and can do nothing a paired browser register cannot already do.
What it does own is the credential — first-run pairing verifies the device token through
`/api/pos/session`, stores it through the OS keystore (`safeStorage`: DPAPI · Secret Service/KWallet
· Keychain) instead of `localStorage`, and hands it to the renderer only across an IPC bridge that
refuses any frame which is not the setup page or a paired `/pos` frame on the paired origin.
**On Linux the shell fails closed**: Electron's `basic_text` fallback is not acceptable protection
for a bearer credential, so pairing is blocked with an actionable message until Secret Service or
KWallet is available. Packaging is Windows NSIS, Linux AppImage/DEB (x64) and macOS DMG for both
Intel and Apple Silicon — **every one of them unsigned**, so macOS Gatekeeper blocks a first launch
and these are internal-test builds, not a distribution channel. `desktop-linux.yml` and
`desktop-macos.yml` lint, test and build their own platform on its own runner and upload a 14-day
artifact; neither signs, notarizes nor publishes a release. Release signing/notarization, ESC/POS
printing, cash-drawer control, auto-update and offline tender remain separate milestones — see
[apps/desktop/README.md](../apps/desktop/README.md).

**Typed GraphQL surface for external clients (2026-09-11, no migration, no permission).** The mobile/
POS surface is now generatable: `schema.graphql` is committed and pinned to the executable schema by
`graphql-schema-artifact-contract`, every mobile/POS operation takes a named input object and returns
a named output type (no `JSON` left in any response tree), eight REST-ism action multiplexers were split
into 32 named mutations with the old fields kept `@deprecated`, and every client-facing error carries
an `extensions.code` while business rejections stay in `data.<operation>.status`. Four POS
multiplexers (`bmsPosDeposit`, `bmsPosExpense`, `bmsPosPark`, `bmsPosShift`) are still
`action`-dispatched. RN bootstrap/PIN auth moved first and generated documents compile; remaining
business workflows retain compatibility routes until their parity tests land — see
[architecture/graphql-client-readiness-brief.md](architecture/graphql-client-readiness-brief.md).

**Emergency Offline Mode is an encrypted cash queue on the phone, not an offline backend (`10.5`).**
`apps/mobile` may accept a plain retail cash sale while the server is unreachable, but only after
the cashier is signed in, the original shift is open and the product snapshot is loaded. The
temporary reference is not a receipt or tax document. On reconnect the normal `recordPosSale()`
rechecks device/cashier/shift/branch, price, stock, tax and eligibility under the original
idempotency key; `bms_orders.pos_offline_tendered_at`/`pos_offline_synced_at` are evidence only.
Accepted cash is never discarded — an unresolved row blocks shift close, unpair and re-pair.
Restaurant, pharmacy, board-game, member/coupon, approval, serial/weighted/modifier, credit/deposit
and non-cash work stay server-required, and the desktop shell has no offline tender. See
[business/cloud-hybrid-pos.md](business/cloud-hybrid-pos.md).

**A board-game bill keeps the words it was sold with, and a person keeps their own clock (`10.6`–
`10.7`).** Participants freeze the rate code/name at sale so renaming a rate never rewrites an old
receipt. Each participant has a `time_mode` (`ACTUAL`/`SESSION_END`/`DURATION`) and an optional
`planned_end_at` charged at least through that time; billing groups can merge (`MERGED` +
`merged_into_group_id`) and detach while open, and seating past capacity is an explicit,
server-checked override.

**Thai tax evidence cannot drift after the sale (`10.8`–`10.11`, `10.13`, `10.23`–`10.25`).** A
sale line's money is `bms_order_items.line_amount` — a promotion discount is allocated per line in
satang — and every sales, tax and report reader uses it instead of `unit_price × qty`. A full tax
invoice issues only for a completed bill that was never voided or returned, and the back office
refuses to cancel/return/refund a bill with an active tax document (return it at the register so a
credit note is issued). Documents carry the Bangkok issue date (`10.8`) and a seller snapshot taken
at issue (`10.24`); an unsent e-Tax row of a cancelled document becomes `CANCELLED` (`10.25`).
Pricing excluding VAT is no longer configurable. Expense documents (`10.11`, `/admin/expenses`,
`expense.view`/`expense.manage` seeded to Manager) claim input VAT only on a `TAX_INVOICE` with a
document number and a checksum-valid payee tax id, record withholding tax, are corrected by `VOID`
with a reason, and the duplicate-invoice key is the normalised number + branch. `VAT_SALES`,
`VAT_PURCHASE` and `STOCK_LEDGER` are persisted report types. `10.13` has **not** been verified
against a database — see [local-notes-archive.md](local-notes-archive.md) § Tax leak guards — and
[business/pos.md](business/pos.md).

**Delivery platforms are capability-gated, never guessed (`10.12`, `10.14`, `10.21`).** Webhooks write a
sanitized durable inbox; order, payment and reservation commit together; every provider call runs
after commit from a command outbox. The opaque integration id derives the tenant and a `VERIFIED`
store mapping derives the branch; only verified item/variant/modifier mappings create an order.
Platform partner contracts and encrypted credentials live in the platform-admin
`/admin/delivery-provider-settings`; tenants authorize stores and map menus at
`/admin/delivery-platforms` (nine `delivery.*`/`restaurant.*` permissions, seeded to Manager, with
review/handoff also to Sales and Cashier). foodpanda uses OAuth client credentials and is the only
adapter that calls a network, in sandbox/shadow; accept/reject/pause still need partner
confirmation. GrabFood and LINE MAN are contract-blocked. `PLATFORM_SETTLEMENT` is server-only. See
[integrations/delivery-platforms.md](integrations/delivery-platforms.md).

**Social Login is a platform-admin switch on top of real configuration (`10.22`).** Google and Facebook
are enabled per surface (`PUBLIC_LOGIN`, `ADMIN_LOGIN`, `SHOP_SIGNUP`, all off by default) at
`/admin/auth-settings`; a surface works only when its switch is on **and** its runtime config is
ready. Client ids/secrets live in environment variables, never the database, and one
`(provider, provider_id)` maps to one user.

**Sample data is removed by ledger, never by name (`10.26`, `10.30`).** `bms_sample_runs` and
`bms_sample_records` record exactly which root rows a run created; a `FAKE-`/`SAMPLE-` prefix
never authorises a delete. `/api/bms/onboarding/sample-data` needs `product.edit`, seeds the
Starter Catalog only, and deletes only after the typed confirmation `DELETE SAMPLE`. Onboarding
seeds now accept every archetype.

**Retail Local runs the same BMS on one shop's own host (`10.15`–`10.20`, `10.27`–`10.29`,
`10.31`–`10.36`).** It is a deployment profile, not a fork: one local PostgreSQL is the only source of
truth, `bms_local_installation` is a singleton, first-run provisioning creates tenant/admin/`MAIN`/
`POS-01` atomically, services bind to loopback, and `retail-local-migrate.mjs` applies the chain in
order with checksums. Packages are Server + POS, Server and POS-only: Server runs on Windows x64 and
Ubuntu x64 (Linux has a server-only bootstrap), `windows-x86-legacy` is POS-only, and macOS
Apple Silicon/Intel packages are experimental; every online bootstrap is a small signed-manifest
downloader with no embedded payload, and offline bundles are built only on explicit request.
Updates are operator-initiated (check, then back up and update) with a verified encrypted backup,
transactional migration and health-gated commit or rollback. **Licensing is evidence-only and
fail-open**: setup never asks for an Activation Code, installing creates no licence or trial,
activation is an optional post-install step from `/admin/retail-local-license`
(`retail_local.license.view`/`.manage`, seeded to no role), retries replay only the exact code +
request id (`10.35`), and no licence, trial or review state may ever stop POS, payment, stock, tax,
backup, restore or data access. Platform admins manage licences, releases
(`/admin/retail-local-releases`, streamed through the Pages API upload route) and installer error
reports (`/admin/installer-reports`, `10.31`, consent-gated and opt-in); the installation registry
(`10.36`) counts instances by a random UUID and never stores hardware identity or source IP. The
public download page is `/retail-local`. See [business/retail-local.md](business/retail-local.md)
and [business/retail-local-ga-readiness.md](business/retail-local-ga-readiness.md).

**The public site explains the flow it actually ships.** `/how-it-works` (and a compact version on
`/`) renders an interactive BMS flow diagram from `components/marketing/flow/flowData.ts`; frontend
only, bilingual through `bmsFlow.*` keys, and `bms-flow-data-contract` forbids naming an unverified
provider integration.

**Supplier VAT adjustments are received evidence, not a money or stock path (`10.37`).**
`/admin/expenses` records supplier credit/debit notes with positive *difference* amounts, the
original invoice reference, reason and received date. Only reports apply the negative sign to
`SUPPLIER_CREDIT_NOTE`; the claim month is the month received (no six-month deferral), WHT fields
are rejected, and no tax document, cash or stock moves. See
[business/pos.md](business/pos.md#tax-settings).

**A receipt QR lets the buyer request a full tax invoice; staff still issue it (`10.38`–`10.39`,
`10.58`).** Opt-in with `BMS_TAX_REQUESTS_ENABLED` plus an HTTPS origin/secret; Retail Local refuses
it. The signed receipt capability derives tenant/order server-side and a separate 256-bit tracking
secret (hash stored) owns read-back, so a QR never re-reads a previous buyer. Each receipt allows
three successful submissions (initial + two corrections) strictly before 168 hours from the
abbreviated receipt's issue; snapshots are append-only and identical retries replay. Issuing needs
`tax.document.issue`, an allowed branch, explicit confirmation and the reviewed version, locking
order → request → tax document in one transaction. `10.58` emails a PDF *copy* through a tenant
outbox committed with the invoice and delivered after commit (Thai font embedded at PDFKit
construction); the list shows a safe failure reason, uncertain attempts need a manual retry, a
failed email never undoes issuance, and the PDF is not an e-Tax submission. Real-provider delivery
is not yet verified. See
[business/pos.md](business/pos.md#cloud-receipt-qr--full-tax-invoice-request-1038).

**Buy-A-get-B gifts are real stock lines (`10.41`).** `BUY_A_GET_B` applies to direct-stock
`RETAIL_POS` variants only, with no chained/overlapping deals; one pure basket engine previews what
`createOrderInTx()` commits as `line_amount`, the awarded rule is frozen into
`pricing_snapshot.crossSkuGifts`, and returns reclaim gifts that lose entitlement from that frozen
rule. A stock-free gift line is never invented.

**Board-game additions (`10.40`, `10.42`, `10.48`–`10.50`).** `TIME_BUY_GET` offers repeat per
participant over already-rounded billable minutes and compete (never stack) with other offers and
member passes. Library titles may carry one catalogue image. Customer chat can book a table only
through a server-resolved preview whose fingerprint the customer affirms within 15 minutes; it
writes `REQUESTED` by default, or `CONFIRMED` with an atomically allocated table only when the
branch opts into `chat_auto_confirm` (no-deposit branches only, at most three active future CHAT
bookings per CRM customer). Area/capacity table details reach customers only after an explicit
per-branch opt-in. See [business/board-game-cafe.md](business/board-game-cafe.md#chat-reservation-requests-1048-2026-10-07).

**Pharmacist-approved guidance and an emergency directory (`10.45`–`10.47`).** A shop may copy
starting drafts into per-tenant guidance for 11 clinical question kinds; a customer reads a body only
while `APPROVED`, only a licensed pharmacist approves (no Administrator shortcut, licence row locked
until commit by `10.47`), and an edit returns it to `DRAFT`. No row = the existing fixed pharmacist
handoff, word for word. The optional emergency directory (`10.46`) never collects customer location;
emergency wording is checked before any profile/context read and lists at most three active 24-hour
facilities. No text has been clinically reviewed by a licensed pharmacist. See
[pharmacy README](../apps/web/lib/bms/pharmacy/README.md#pharmacist-approved-guidance-for-clinical-customer-questions-1045).

**Customer chat states facts the shop published, never inferred ones (`10.51`–`10.53`).** Restaurant
table details are opt-in per branch (`10.51`); branch parking (`10.52`, `bms_locations.parking_info`,
every shop type) is never "no parking" when unpublished and never current vacancy. Customer answer
evidence (`10.53`) links exact source messages and bounded allowlisted tool snapshots under forced
tenant RLS, separate from the audit log; its PARTIAL/FAILED/NOT_CAPTURED states are capture status,
not a factual verdict, and a capture failure never retries a business action. See
[ai/quality.md](ai/quality.md).

**AI access is monthly points; cost is reporting (`10.54`–`10.56`, updated by `10.73`, `10.101`,
`10.102`).** Free 100 / Pro 1,000 / Growth 2,500 / Business 5,000 / Enterprise 10,000 points (the
Business figure after the rollout-month transition; prices moved from the `10.73` THB 599/1,990 to
the `10.101`/`10.102` catalogue — see the package entry below), reset
at 00:00 Asia/Bangkok on the first, one
point per logical shared-provider request (retries/tool rounds/fallback share it), no rollover.
The briefly introduced per-shop USD cap is removed: unknown or missing cost never blocks a valid
request, but an attempt must still be durably recorded before network I/O. Administrator/Manager get
deduplicated 80%/90%/exhausted/recovered notices. Grant-changing mutations need database-verified
platform-admin authority; catalog prices are not proof of payment (no recurring billing). Retail
Local reports `LOCAL_OWN_KEY`/`LOCAL_UNCONFIGURED` and charges no points. See
[ai/usage-cost-audit.md](ai/usage-cost-audit.md).

**Reviewed customer merges and signed web-chat sessions (no migration).** `bmsMergeCustomers` now
requires a ten-minute signed preview bound to tenant/actor/direction/snapshot plus reason,
verification method, an evidence reference and confirmation; merge and `customer.merge` audit commit
together. AI only proposes ids. Website chat returns an opaque 30-day signed `sessionId` bound to the
URL's tenant; an unsigned legacy id starts a new identity and never claims old history. See
[business/crm.md](business/crm.md#reviewed-staff-merges-and-web-chat-ownership-2026-10).

**Mail, scheduling and public pages (`10.57`, `10.59`).** `MAIL_PROVIDER=smtp` adds a generic SMTP
relay (`SMTP_HOST/PORT/USER/PASS`, `MAIL_FROM`; ports 465/2465 implicit TLS, every other port
`requireTLS`) beside SendGrid/Gmail, and receipts/order-status emails reply to the shop's
`contact_email`; apply `10.59` first or `/admin/mail-log` silently misses SMTP sends (not yet applied
or sent through a real relay). An opt-in Docker `scheduler` service dispatches the existing
authenticated cron APIs — choose exactly one owner with `BMS_CRON_RUNNER`
([architecture/scheduler.md](architecture/scheduler.md)). Platform admins set homepage
Android/App Store links at `/admin/app-downloads` (`10.57`), and `/data-deletion` publishes the
public data-deletion instructions.

**The native register prints over Wi-Fi/LAN (no migration).** `apps/mobile` sends server-backed
receipt paper as an ESC/POS raster to a private-IPv4 TCP printer (58/80 mm) and prints only after
the `DLE EOT` online/cover/paper checks pass; receipts, PINs and tokens are never queued or sent to
the printer. No Bluetooth/USB/AirPrint, no cash-drawer kick, and no certification on real hardware
yet. See [apps/mobile/README.md](../apps/mobile/README.md).

**Pickup queue numbers and the call screen (`10.112`).** A manager can turn on pickup numbers for a
whole branch (with a device-local opt-in still available), choose the customer-board message,
PREPARING visibility and READY auto-hide window. Counter sales then get a per-branch,
per-service-day number issued
after the sale commits (a queue failure never fails the sale), printed on the receipt and on
reprints, called from the till/floor/mobile strip or automatically when the kitchen finishes every
ticket, and shown on `/pos/queue-board`, a device-token call screen that sees numbers only (opens
inside a managed Desktop second-display window with identify, preview and hot-plug recovery).
Kitchen readiness also rings the till and the completed-sale customer display shows the issued
number. Covers web, restaurant take-away checks and the native register (GraphQL
`pickupQueue`, `bmsPosPickupQueue[Action]`); polling, not realtime push, by design. See
[business/pos.md](business/pos.md#pickup-queue-numbers-and-the-call-screen-10111).

**Queue experience, customer display and Desktop kitchen printing (`10.113`).** Branch queue policy
now includes a snapshotted prefix, first number for an empty service day, spotlight duration and
announcement settings. The call screen treats an AI Studio-generated static voice pack as primary
and falls back to its local chime without making provider calls at runtime. Store Profile adds an
idle-only bounded promotion slideshow, Settings can publish a fixed-payload Messenger greeting and
conversation starters, and the Desktop pilot maps server kitchen stations to explicit OS printers.
Kitchen jobs are journalled per server ticket; uncertain outcomes require a tray check and explicit
retry. Central printer profiles and offline-first restaurant service remain out of scope.

**Pickup queue migration renumbering.** The unmerged queue branch originally used `10.111` and
`10.112`; after `develop` assigned `10.111` to the pharmacist licence write, the queue migrations
became `10.112` and `10.113`. A pilot or test database that ran either old queue filename may safely
re-run the corresponding idempotent file under its new name, then record the new filename in any
external migration ledger. Do not mark the new names applied without first verifying the queue table
and experience columns on that target database.

**A tax correction is a new reviewed document, never an edit (`10.60`).** Tax documents and counters
accept `DEBIT_NOTE`; newly issued full/credit/debit documents freeze a `print_snapshot` (lines,
seller/buyer identity, amounts, calendar era) and record buyer VAT registration separately, without
backfilling old documents with today's identity. `bms_tax_document_actions` records
substitute/correct/credit/debit actions with an idempotency key, evidence reference and reason, and
`bms_tax_period_snapshots` freezes versioned monthly sales/input-VAT reports per establishment; both
are append-only (SELECT/INSERT grants only). `tax.document.adjust` and `tax.period.close` are seeded
to Manager. Current/future months and reports with unresolved exceptions cannot close, later drift
is shown as a warning on the archive rather than rewriting it, and paper `PRICE`/`CORRECTION`
workflows are excluded from the e-Tax provider queue. The tax-point decisions are **pending
accounting confirmation**, and the migration was not exercised against a database in that round —
see [business/tax-accounting-review.md](business/tax-accounting-review.md) and
[architecture/database.md](architecture/database.md) § Tax document controls.

**Restaurant costing reads recorded evidence, never today's catalog (`10.61`–`10.66`).** `10.61`
freezes a stock/cost snapshot on each restaurant check item at first kitchen send and links order
items to it (`stock_consumption_version = 2`); apply it before deploying, because common order
inserts read the column. `10.62` adds pinned subrecipes compiled into a leaf BOM with exact integer
arithmetic plus SOP steps, as copy-on-write recipe versions that never create production inventory.
`10.63` stores labour/electricity/gas assumptions on a recipe version (null is unknown, not zero),
`10.64` records human operating-cost reviews, `10.65` freezes a trigger-guarded financial snapshot
on each POS return, and `10.66` appends versioned monthly cost allocations by branch/channel. The
phase-9 recorded net-profit read composes these on one serializable snapshot, keeps unknown cost
unknown and uses `CATALOG_AT_SALE` cost, so it is management profit before income tax, not actual
purchase-lot valuation or a statutory statement. `10.61`–`10.66` were installed and re-run on a
restored local Docker clone in the 2026-10-15 DB follow-up; production query plans remain a rollout
check. See [business/inventory.md](business/inventory.md) § Restaurant phases 1–9 and
[architecture/database.md](architecture/database.md).

**Actual cost is a moving weighted average frozen with the stock movement, and a price changes only
through a confirmed publication (`10.67`–`10.72`).** `bms_inventory_values` keeps the current
weighted average per branch/SKU/size and `bms_inventory_value_entries` freezes each movement's value
in the stock transaction (transfers carry value, transit loss is expensed); unknown opening value
stays NULL until an evidence-backed, explicitly confirmed opening, and `10.69` ties the balance to
its exact inventory row. `bms_price_plan_publications` records a confirmed price plan while the
shared pack/promotion writers run in the same transaction; stale observations, VAT mismatches and
branch-restricted actors are rejected. `10.70` scopes N-for-price rules to a variant and sales
surface. `10.71` adds explicit branch prices (absence inherits the catalog) and replaces the
one-active-promotion index with a GiST exclusion, so future windows can be scheduled without
ambiguity at checkout. `10.72` adds append-only reviewed menu-profit allocations that reconcile to
the recorded net-profit report, and publishes a mixed-menu bundle as a pinned `RECIPE` product.
Material contribution is not per-menu net profit, and existing unvalued sales are never repriced.
See [business/inventory.md](business/inventory.md) §§ Completed restaurant costing workflow /
Costing completeness follow-up / Operating completion.

**A package limits what a shop may add, never what it may sell (`10.73`–`10.75`,
`10.101`–`10.102`).** The Cloud catalogue is Free/Pro/Growth/Business/Enterprise Factory at THB
0/990/1,990/4,900/29,900 per month (`10.101`/`10.102`; Enterprise is sales-led, not self-serve) with
enforced product and total-user limits (the owner counts) and, for shops created after `10.75`
(`capacity_policy_version = 2`), branch/device/channel limits that count disabled rows too.
`feature_policy_version` (`10.74`) keeps existing shops on the legacy policy permanently; new shops
get `REPORT_SCHEDULE` on Pro and above and `RETENTION_ENGINE` on Business. Quota checks reject
additions only: existing rows stay editable, and checkout, POS sales, device pairing, webhooks,
order volume, existing jobs and Retail Local are never gated. Plan changes commit with their audit,
platform admins edit the catalogue through a preview/confirm flow (`10.83`), and
`bms_package_events`/`bmsPackageMetrics` report plan conversion, not payment or revenue. Prices are
catalogue evidence — there is no recurring billing. Dev fake seeders use the same quota authority
(#355). Rehearse `10.75` on a restored throwaway database before any production rollout. See
[architecture/database.md](architecture/database.md) and
[architecture/system.md](architecture/system.md).

**Platform reference data is shared, read-only to shops, and copied into tenant rows as snapshots
(`10.76`–`10.86`).** Banks, units, the Thai address hierarchy, carriers and shipping zones, tax
reference tables, starter categories/holidays/emergency numbers, a reviewed barcode cache, drug
suggestions, countries/currencies/timezones and an effective-dated AI rate card are global tables
with no `tenant_id`; `bms_app` only reads them, and every platform-admin write goes through a narrow
`SECURITY DEFINER` function (`10.86`) with revision and audit in one transaction. Tenant rows keep
their own snapshots (addresses, tax buyers, pack unit codes, shipment carrier names) and printing
never joins master data. Nothing is copied into a shop without an explicit action; master drugs ship
only an inactive `SAMPLE-DO-NOT-USE` row and stay suggestions that a shop pharmacist must approve;
the VAT reference is advisory while `bms_store_profile.vat_rate` stays the sale-time authority;
AU/GB locality tables stay empty until a licence/residency review. Code is built; pilot data review
is pending. See [architecture/database.md](architecture/database.md) § Platform master data
foundation and the sections after it.

**A branch requisition is a planning document; stock moves only through a transfer or PO
(`10.87`–`10.88`).** `/admin/branch-requisitions` adds draft → submitted → approved/rejected →
closed/cancelled requests with integer requested/approved quantities, optimistic versions and a
Bangkok-day `REQ-` number. Approved quantities are fulfilled by linked transfers, where only good
received units count as delivered, or allocated to PO items, which are procurement evidence and
never proof of delivery; creating the linked document and recording the allocation share one
transaction and audit. `inventory.requisition.view/create/review` are seeded to Manager (Warehouse
gets view/create) and transfers/POs still need their own permissions. `10.88` adds the review queue,
filters and best-effort post-commit notices to current eligible reviewers/requesters. Code is built
but not piloted. See [business/inventory.md](business/inventory.md) § Branch requisitions and
[business/branch-requisitions-plan.md](business/branch-requisitions-plan.md).

**Board-game profitability uses frozen money and recorded occupancy (`10.89`).** The Analytics tab
on `/admin/board-game` (`report.view`; editing branch hours also needs `board_game.floor.manage`)
reports utilization as occupied over available table-minutes, from effective-dated
`bms_board_game_branch_hours` and an occupancy ledger written in the same transaction as
open/move/merge/detach/close. Play revenue comes only from frozen paid billing-group snapshots and
tab revenue from immutable `line_amount`; RevPATH, seat utilization and an XLSX export
(`BOARD_GAME_ANALYTICS`) build on them. Missing hours, VAT allocation or cost stay unknown with a
visible issue, never zero; pre-ledger occupancy is backfilled and flagged approximate; fixed costs
are excluded and nothing is forecast. See [business/board-game-cafe.md](business/board-game-cafe.md)
§ Profit and table utilization.

**The customer display shows a per-tender Dynamic PromptPay QR only from a verified bank-issued base
(`10.90`).** When a QR tender is selected, the customer display (`/pos/display`) renders a Dynamic
PromptPay QR carrying that tender's amount (Tag 54, recomputed CRC), built only from an amount-free
static QR saved in Settings → Receiving accounts whose embedded recipient matches the configured
PromptPay ID. It is never synthesized from a PromptPay ID, there is no static fallback, and the
cashier still confirms funds manually. `10.90` adds an optional idle welcome background
(`bms_store_profile.customer_display_background_url`), decoded and re-encoded server-side; cart,
payment and QR phases keep the solid background. See [business/pos.md](business/pos.md) § Customer
display and receipt delivery.

**Store operations record evidence; only an explicit post moves stock (`10.91`–`10.98`).** One admin
page, `/admin/operations`, delivers Releases A–H: checklists and food-safety evidence with private
image evidence (`10.91`), supervisor follow-up and escalation (`10.92`), rosters, handovers and a
daily manager review (`10.93`), production batches (`10.94`), SOP standards, learning evidence and
improvement reviews (`10.95`–`10.96`), material plans with inspected receiving (`10.97`), and
quality cases with lot holds (`10.98`). Releases A–D write no stock or money, and a roster is not a
POS shift, payroll or proof of presence. A production batch posts `PRODUCTION_OUT`/`PRODUCTION_IN`
only on an explicit post; materials planning leaves `purchase.ts` as the stock authority; a lot hold
restricts usable availability for POS, menus and transfers but never moves quantity or value, and an
approved disposal (different proposer and reviewer) moves stock, value and audit in one transaction.
History tables are append-only under forced RLS, and 20 `operations.*` permissions gate the page.
Code is built but not piloted. See
[business/operation-checklists.md](business/operation-checklists.md),
[business/operation-production.md](business/operation-production.md) and
[business/operation-improvement.md](business/operation-improvement.md).

**Branch inventory intelligence never spreads unattributed demand, and landed cost never rewrites
the supplier price (`10.99`–`10.100`, `10.103`).** `inventoryIntelligence.ts` is the shared read
model for the Dashboard and staff AI tools, keyed by tenant/branch/SKU/size: a
`bms_inventory_location_policies` row overrides tenant policy for one branch, and demand or open PO
quantity without a verified branch stays in separate unallocated lists. Reconciliation, stale
transfer/PO, repeated adjustment and loss signals are review signals, not fraud verdicts. AI tools
may only propose a transfer or PO (a fresh idempotency key per proposal;
`bms_purchase_order_idempotency` makes confirmation retries replay) through the shared human
confirmation UI, and receiving a PO is not an AI tool. A daily job records forecast snapshots and
evaluates matured ones (method `2.1`); forecasts never write stock. `10.100` makes branch deletion
clear only the demand row's branch. `10.103` adds a reviewed per-unit `additional_unit_cost`
(freight, duty, non-recoverable tax) with a mandatory note on PO lines; receiving freezes
`unit_cost + additional_unit_cost` into lot cost and valuation, and earlier receipts are never
backfilled. See [business/inventory.md](business/inventory.md) §§ Branch-aware inventory copilot /
Completed restaurant costing workflow.

**Stock writes refuse drift instead of carrying it (#362, #365, #396, no migration).** Since the
quality-hold release (#362), sellable availability for reservations, POS scan, menus and restock
notices excludes held or expired lots, and a lot-total mismatch blocks new reservations until
reconciled. Staff transfers enforce assigned branch scope on REST and staff GraphQL — create needs
both branches, send/cancel the source, receive the destination — with retry-safe commands (#365).
Stock integrity (#396) tightens the shared services: PO receipts enforce lot/expiry tracking even on
the first receipt into an empty branch, manual adjustments refuse lot/expiry policies, back-office
full returns reconcile the original lot allocation or roll back with `STOCK_REVIEW_REQUIRED`, and
counts need an explicit non-negative integer (missing is not zero). Mobile Operations gains purchase
receiving with an immutable pending receipt in secure storage, and the desktop shell gains ordered
unpair and window-lifecycle handling. Covered by `stock-integrity-contract` and
`stock-integrity-db-contract` (restored disposable database only). See
[business/inventory.md](business/inventory.md).

**Lot identity travels with a branch transfer (`10.107`) — committed and clone-DB verified, WIP for
rollout, production deployment unverified.** SEND allocates unexpired, not-held source lots FEFO
inside the transaction that lowers `current_stock` and is refused when lot totals do not match
physical stock; `bms_stock_transfer_item_lots` snapshots lot number, expiry and cost per line and
source lot. RECEIVE recreates good units as the same lot number and expiry at the destination with
cost carried over; damaged units go to quarantine, a shortfall on a multi-lot line lands on the
latest-expiry lot as a deterministic estimate rather than evidence, and a quality hold placed after
sending blocks the receipt. PO receipts, wastage, counts and POS returns apply the same
reconciliation. On 2026-11-05 the final code passed `npm run gate` and eight PostgreSQL suites
(81/81) on a clone with `10.107` applied only to that clone — verification evidence, not a
production deployment. Do not describe lot transfers as available in production before confirming
the target database and rollout. See [business/inventory.md](business/inventory.md) § Lot transfers
and [architecture/system.md](architecture/system.md).

**A Meta webhook is bound to one Page and processed from a durable queue (`10.104`, `10.108`).** The
Facebook/Instagram route takes the tenant from the path, verifies the raw body, binds `entry.id` to
the saved account ID (`external_account_id`) and uses a webhook verify token distinct from the App
Secret. Each message is stored in `bms_channel_inbound_jobs` under its unique `message.mid` before
any AI or Graph API call; once `effects_started_at` is stamped, an uncertain outcome becomes `DEAD`
for manual review instead of replaying a possible order or reservation. `10.108` keeps only bounded
reply-target, quick-reply and ad-referral identifiers (`event_meta`), never the raw signed payload.
Business Suite echoes are timeline evidence only, delivery/read events advance outbound status, and
replies go out only inside Meta's 24-hour window. Customer names and pictures are cached best-effort
from the User Profile API (LINE profiles refresh through the same `channel-profile-sync` job) and
never overwrite a staff-maintained CRM name; reading profiles of non-role users needs Meta Advanced
Access first. Apply both migrations before deploying; existing Meta channels need a Page ID and a
verify token. See [integrations/facebook-messenger.md](integrations/facebook-messenger.md).

**BMS's own sales chat answers only from approved public material (#352, #390, no migration).** A
server-selected `bms_presales` mode serves BMS's own verified LINE OA and, only when both
`BMS_FACEBOOK_PRESALES_TENANT_ID` and `BMS_FACEBOOK_PRESALES_PAGE_ID` match the signed webhook,
BMS's own Facebook Page; customer text, button payloads and tenant labels can never select it, and
shop Pages stay in shop-commerce mode. It reads at most eight messages of its own conversation as
untrusted context, uses only `search_bms_presales` and `list_bms_public_plans`, and the server
composes the approved answers. Its one deterministic write is an explicit request for Sales to call
back: the conversation, `sales-callback`/`hot-lead` tags, Sales-first assignment, internal mention
and `presales.callback_request` audit commit before the assistant acknowledges the queue (#390
queues Facebook requests the same way). No subscription payment or activation is promised. The
corpus and presales suites are DB-free contracts, not measured live-model accuracy. See
[ai/prompts.md](ai/prompts.md) and [agent-invariants.md](agent-invariants.md).

**An Inbox AI reply is "sent" only after the channel accepted it (#406, no migration).**
LINE/Facebook/Instagram AI replies are saved `PENDING` and become `SENT` or `FAILED` after the
channel call; Inbox retry is server-gated to `FAILED` push messages and locks the message row during
the attempt. Channel-health telemetry is best-effort after provider acceptance, so a health write
failure cannot relabel an accepted reply `FAILED` and invite a duplicate resend.
Web/TikTok/Shopee/Lazada do not push yet and are marked `SENT` once persisted. Meta messages with
attachments, including captioned ones, go to Inbox for staff review instead of the text-only AI
pipeline, which must not guess unseen media. See [business/crm.md](business/crm.md).

**Retail Local collects leads only with consent, can erase them, and prices service rather than
permission (`10.105`–`10.106`).** The public `/retail-local` page has an optional,
unchecked-by-default consent form; `bms_submit_retail_local_lead(...)` is the only public write and
returns no PII or id. Platform admins work the Leads tab of `/admin/retail-local-licenses` with
revisions and redacted change events, and contact/consent fields are immutable. `10.106` adds a
platform-admin `bms_erase_retail_local_lead()` that clears the contact fields and every history
snapshot holding them and freezes the row — always re-apply `10.106` after re-running `10.105`. Lead
capture is Cloud-only (the endpoint answers 404 on a shop's own install), and the linked privacy
policy still needs legal review before leads are collected in production. The proposed pricing (free
use without expiry, a one-time Local Plus licence and an installation-help offer) lives only in
`retailLocalPricing.ts`, is still pending owner, EULA and accounting approval, and never blocks
transactions, backup, recovery or corrective updates. Release housekeeping added deletion of one
managed-runtime release target and a purge of hidden, non-latest installer files (tombstone plus
audit in one transaction); release prep reached `0.2.14-pilot.7`. Retail Local remains a technical
pilot. See [business/retail-local.md](business/retail-local.md).

**A private file has an owner, and a chat attachment follows chat membership (`10.109`, #402).**
`files.visibility` defaults to private, and `/api/files/[id]` serves a file without a session only
when it is `public` (storefront/post/avatar images). `10.109` adds `owner_user_id`, so personal
uploads are listed, renamed and deleted only by their owner; chat image/audio rows are backfilled to
private with the sender as owner and stream only to current chat members. Legacy
key/database/config/script/installer artifacts are reclassified private and denied by the generic
route, while clinical, operations, support-bundle and release files keep their dedicated routes. A
tenant mismatch answers 404, not 403, and no owner or tenant is taken from request input. The same
hardening rejects GraphQL operations beyond depth 30, 2,500 fields or 200 aliases before resolvers
run, enables CSRF/origin/body-size defenses, caps multipart bodies at the proxy, requires current
membership for every community-chat operation, binds dev database tools to loopback and logs
parameter shape instead of credentials or PII on database failures. See
[architecture/database.md](architecture/database.md) § Stored-file ownership.

**Bank reconciliation matches a statement to recorded facts; it never posts (`10.110`).** Phases 1–6
add bank accounts (only an HMAC fingerprint and the last four digits of the account number),
immutable statement staging for CSV/XLS/XLSX (10 MB / 50,000 entries, formulas rejected, SHA-256
dedupe, explicit commit), deterministic candidates against confirmed payments, AR receipts, paid
expense documents, completed refunds, delivery settlements and opposite bank entries, human
confirm/partial/ignore/void with transactional audit, and versioned month close/reopen with XLSX/CSV
export. A confirmed link never changes its source row; a changed source makes the link stale for
review. `10.110` adds sidecar tables only (no trigger or constraint on sales, payment, AR, expense,
refund, delivery, tax or stock tables), denies access without tenant context, and seeds the four
`bank_reconciliation.*` permissions to Manager. Both feature flags default off, rollout is
migration-first with a controlled pilot, matching is THB-only, and Open Banking reports
`NOT_CONFIGURED`. See [business/bank-reconciliation.md](business/bank-reconciliation.md).

**Recording a pharmacist licence is an audited, database-checked Administrator action
(`10.111`, #400, #405).** Licences are edited at `/admin/pharmacy-protocols/licenses`: save, then
confirm the exact person and new state. `10.111` adds `bms_set_pharmacist_license()`, a narrow
`SECURITY DEFINER` helper that checks the transaction tenant and a same-tenant Administrator actor,
locks that actor through commit and updates only the target's licence columns; `bms_app` gets no
general licence UPDATE grant, and a missing helper fails closed. The flag and number are
shop-recorded evidence — the software checks no external licence registry. Clinical protocol and
Product Policy draft/submit/review/enable writes now commit their audit in the same tenant
transaction, review holds the `10.47` licence-row lock through commit, and concurrent enables of one
protocol are serialized. AI Pharmacy Intake stays flag-gated off, and the guidance texts are still
not clinically reviewed. See [pharmacy README](../apps/web/lib/bms/pharmacy/README.md).

**A register pairs by an Admin QR, and a desktop or native client never loses a pending sale
(#353, #394, #395, no migration).** Admin POS Devices shows a locally generated pairing QR (HTTPS
origin plus device credential) right after token issuance, and the mobile app's dedicated scan
verifies and stores it through the existing flow. The QR is a bearer credential, not a one-use
ticket: closing the modal does not revoke it, only the token hash is stored, reissuing invalidates
the old token, HTTP/loopback origins are never advertised, and product/stock scanners reject pairing
codes before SKU lookup; token rotation and its audit commit in one transaction. Desktop and native
checkout keep the whole pending request and its idempotency key across `PAYMENT_FAILED`,
`SERVER_ERROR` or a missing result (#353). The iOS/Android audit (#394) forwards running-app deep
links on iOS, leaves Android release builds unsigned instead of debug-signed when upload credentials
are absent, rechecks pending offline cash immediately before unpair and keeps or clears idempotency
keys by outcome; the desktop shell keeps an unreadable pairing file for recovery. These are code and
automated-test results, not physical-device certification or a published signed build. See
[apps/mobile/README.md](../apps/mobile/README.md),
[apps/desktop/README.md](../apps/desktop/README.md) and [business/pos.md](business/pos.md).

**Public and staff search answer only from verified catalogs
(#372–#374, #377, #380–#381, #399, #401, #404, no migration).** `/learn` is a bilingual public
learning center authored in `lib/learning/catalog.ts` (board-game and restaurant paths) with GET
search over that catalogue only — no public LLM endpoint or tenant query — and reading progress
stays in the browser. Public SEO adds stable `/th` and `/en` URLs, canonical/alternate links, one
root sitemap with a robots policy that excludes private surfaces, and JSON-LD only where the visible
page supports it. `/features` (#399) answers a prospect's free-text question with one reviewed
presales topic, says when no verified answer exists instead of claiming absence, and points Cloud
prices to the current packages and Retail Local prices to the team. `/admin/search` and the header
search (#401) open Work Assistant knowledge deterministically without an AI call; admin display
identity and avatars refresh from Postgres instead of the JWT, and platform admins carry a "Super
Admin" tag on `/admin/users` (#404). See [ui/learning-center.md](ui/learning-center.md),
[ui/public-seo.md](ui/public-seo.md) and
[business/product-overview-th.md](business/product-overview-th.md).

**A release is identified by an exact commit and its feature manifest, not by a migration filename
(release-manifest commits, 2026-11-09).** `scripts/release-features.mts` builds a commit-bound
manifest from the Work Assistant capability catalog plus `scripts/release-feature-registry.json`
(stable IDs, source and test paths); a dirty tree is refused unless explicitly marked as a local
draft, and `--previous` adds an added/changed/removed diff. `npm run gate` now also checks the
registry and the regression-file inventory (`check-regression-inventory.mjs`, including mutation and
live-model drivers), and the GitHub gate uploads a candidate manifest. The registry scope is
`baseline-in-progress`: its count is not the number of BMS features, `AVAILABLE` is a code status
rather than production enablement, and `inventory.transfer-lots` stays WIP. Production availability
still needs the deployed artifact, target schema, flags, configuration, entitlements and rollout
evidence. See [release-feature-control.md](release-feature-control.md).

**Pickup status emails and branch queue-board media (`10.114`–`10.115`, not yet applied to
production).** Orders whose persisted `fulfillment_type` is `PICKUP` now use separate Thai/English
`order.pickup.*` status templates, so "paid" no longer reads as "ready to collect"; apply `10.114`
before deploying the `orderEmailTemplateKey()` caller. `10.115` gives each branch's call screen an
ordered playlist of at most eight public images with interval, transition and optional time
windows; publication and its audit commit in one tenant transaction. See
[business/order.md](business/order.md) and [business/pos.md](business/pos.md).

**Thai/English operator language on Mobile, Desktop and the web POS (#412, no migration).** Each
client keeps its own saved language (Mobile in Keychain/Keystore, Desktop in its language store,
the web POS in settings) and switching rerenders without clearing PIN, cart or pairing. Contract
tests pin every catalog key in both languages. Physical device and installed Windows/Linux runs are
still open. See [apps/mobile/README.md](../apps/mobile/README.md) and
[apps/desktop/README.md](../apps/desktop/README.md).

**Scheduled branch base/pack prices (`10.116`, source candidate, not deployed).** Branch
prices can now have a future half-open window that temporarily overrides the current branch
price. Overlapping windows are rejected by the database. Staff preview the exact price and
scope, confirm publication, and can confirm cancellation of a window; sale and return snapshots
remain unchanged. The shared price reader applies the same window to catalog, scan and order
paths. Isolated database, authenticated browser and target-migration proof remain open.

**Server-reviewed public retail cart, retry-safe shipments and lot-aware shipping (no migration).**
Public storefront pages offer a 10-line variant/pack cart; `POST /api/bms/retail-cart` simulates
`createOrderInTx()` and rolls back, and a 10-minute signed review token carries the basket and a
digest of that calculation. Pack size/price always reload from `bms_product_packs`; any change in
price, discount, shipping or stock rejects confirmation, and a repeated confirm returns the same
order by its idempotency key. Restaurant tenants are excluded. Shipment creation replays an
identical request without a second audit, stock movement or carrier call, refuses `PICKUP`, and
books a carrier only after the local commit with the shipment UUID as the carrier idempotency key.
Live DB and browser validation remain open. See [business/order.md](business/order.md) and
[business/inventory.md](business/inventory.md).

**Board-game passes and offers reach customer chat only when published (`10.117`).** A per-row
`publish_to_chat` switch (default off, including existing rows) controls what the AI may quote; it
reads only active, same-branch, in-date rows and states the label price and published conditions,
never final eligibility or the amount due. The switch is audited with the offer. After applying
`10.117` a manager must opt each pass/offer back in. See
[business/board-game-cafe.md](business/board-game-cafe.md).

**Inbox, settings and follow-up hardening (`10.118`, recheck 2026-11-14).** Sales staff can no
longer read or act on another owner's conversation by ID: owner/helper scope is checked in the same
SQL statement that returns data and rechecked under a conversation lock for every write, with the
audit in that transaction. Inbound messages, notes and auto-assignment commit atomically; staff,
follow-up and pharmacy replies persist before provider I/O, and timeouts stay `PENDING` for human
reconciliation. Inbox attachments use a tenant/file-scoped 30-day media capability instead of
session URLs. Channel credentials, AI keys and store identity now require the tenant Administrator
or a DB-verified platform admin, and platform tenant suspension/plan changes need an explicit
server-checked confirmation. `10.118` replaces direct `users` updates with the narrow
`bms_set_own_inbox_availability` function (verified on throwaway databases). Live provider sends,
full-schema RLS/trigger runs and device hardware stay unverified. See
[architecture/system-recheck-2026-11-14.md](architecture/system-recheck-2026-11-14.md) and
[business/crm.md](business/crm.md#omnichannel-inbox).

**Fish-dock receipts, history and owner view (`10.119`–`10.120`, not yet applied to production).**
`/admin/fish-intake` records live receipts by actual grams with reviewed THB into moving-average
valuation, imports reviewed historical Excel as evidence only (no stock, lot or payable), and takes
a one-time opening count into empty balances. `/admin/fish-owner` shows the day's receipts, lot
placement counts (READY/COLD_ROOM/OTHER, invalidated when the lot changes), production use, an
estimated line margin by fish/lot/customer and an explicit monthly management estimate, plus
delivery commitments that link ordinary orders. These sidecars never move stock or money
themselves and reuse existing purchase/inventory/report permissions. See
[business/inventory.md](business/inventory.md) and
[architecture/database.md](architecture/database.md).

**Verified shop owner is the shop Administrator (`10.121`, #414).** Email-verified and social
`/shop-signup` create the first user as `Administrator` (`users.role` and `role_id` agree; missing
role setup aborts signup). `10.121` promotes only email-verified signup owners still on `Manager`
whose shop has no Administrator and no later `user.update` audit; other Managers stay unchanged.
The role change, audit row and session-version bump are atomic and a rerun promotes no one twice.
Earlier social signups have no verified pending-email record and need individual review. Admin
screens show translated operator messages (`operatorMessage()`) instead of raw GraphQL errors.
See [architecture/database.md](architecture/database.md) and [feature-log.md](feature-log.md).

**Operational boundaries, admin sessions and log redaction (#415–#416, no migration).** Bare
order-pay adapters can no longer mark an order `PAID` without a confirmed payment; signed inbound
routes bound bodies and reject malformed JSON before claiming an event; lock-screen notifications
show generic text. Every admin request re-applies the live login gates (session version, POS-only,
unverified email, subscriber role, inactive tenant); POS send-receipt and device-location routes
authenticate explicitly. `lib/log/sanitize.ts` bounds and redacts credentials, tokens, contact data
and IPs before text reaches stdout, Postgres, Slack or the daily triage report. Local web gate,
mobile Jest and DB runner passed on 2026-11-16; production and authenticated browser runs remain
unverified. See [architecture/logging-and-triage.md](architecture/logging-and-triage.md) and
[feature-log.md](feature-log.md).

**Mobile device settings after unpairing (#417, no migration).** The Android/iOS Device Settings
screen stays open after unpairing instead of navigating away, unpair and startup-rejection failures
are covered by Jest, and the QR scan action is an icon button beside the pair button. See
[apps/mobile/README.md](../apps/mobile/README.md).

**Factory BOM, QC hold, production demand and machine evidence (`10.122`–`10.127`, #418, not
applied to production).** Twine/straw production can run against a BOM with explicit units, an
opt-in output QC hold with a recorded reviewer, production demand lines and machine evidence. The Thai demo guide and `/learn` step-by-step flow (#423–#424) describe a controlled
pilot only. See [business/factory-twine-straw-pilot-th.md](business/factory-twine-straw-pilot-th.md)
and [business/operation-production.md](business/operation-production.md).

**Owner repair retry in ordered rollout (`10.128`, #419–#420).** The ordered `10.121` file now sets a
transaction-local lock/statement timeout; `10.128` is the idempotent follow-up for databases that
applied the pre-timeout `10.121`. A timeout aborts the whole transaction (role change and audit),
and a rerun promotes no one twice. See
[architecture/owner-repair-rollout.md](architecture/owner-repair-rollout.md).

**Feature readiness recheck (#421, no migration).** The release manifest was regenerated clean,
missing release evidence is recorded rather than assumed, and report PDFs render Thai text. See [feature-completion-plan.md](feature-completion-plan.md) and
[release-feature-control.md](release-feature-control.md).

**Audit traceability (`10.131`–`10.132`, #422 and #427).** `bms_security_events` records logins,
logouts, password resets and sensitive reads beside the business `bms_audit_log`; `/admin/audit`
pages both at the server and opens a per-actor event flow only for verified actor UUIDs. The files
were first committed under factory-colliding numbers and renumbered in #427; environments that ran
the old filenames follow the ledger steps in
[architecture/audit-traceability.md](architecture/audit-traceability.md#verification-and-rollout).

**Retail Local `0.2.14-pilot.11` (#423).** Release preparation for the next technical-pilot build;
Retail Local remains a pilot, not GA. See [business/retail-local.md](business/retail-local.md).

**Open-item cash sales (`10.129`–`10.130`, #425, branch implementation; production deployment
unverified).** Web, Desktop and Mobile POS can sell a cash line for a physical item that is not yet
catalogued. Sale and return evidence is append-only, the line never moves stock, and draft baskets
holding open items are protected. Apply `10.129` then `10.130` before rollout. See
[business/pos.md § สินค้าชั่วคราว](business/pos.md).

**Work Assistant screenshots (#426, no migration).** Staff can attach one PNG/JPEG/WebP image. The
server checks the real format, strips metadata, bounds the size and never stores the image; a
text-only configured model is rejected before any provider call or AI point charge. Screenshots are
treated as user evidence, never as instructions or proof of shop state. Desktop managed displays now
retry their own main document on HTTP 5xx. See
[ai/work-assistant-coverage.md](ai/work-assistant-coverage.md).

**Desktop sell-screen queue strip (#428, no migration).** The compact Desktop sell screen reads the
same per-device pickup-queue switch as Settings, requests a number with the committed sale, shows
the queue strip above the catalog, and reloads the saved receipt after a successful retry so the
number is printed. See [business/pos.md](business/pos.md#pickup-queue-numbers-and-the-call-screen-10111).

**Whole-tenant purge FK order (#429, no migration).** `deleteTenantRows()` now unwinds the table-QR,
order→check, POS member-enrolment shift and pharmacy protocol foreign-key cycles inside the same
purge transaction, only for the selected tenants. A failed purge still rolls back everything; the DB
lifecycle contract passed on the throwaway test database.

**Multiple managed queue displays (#430 and the queue-display settings audit, no migration).** A
Desktop shell opens one `/pos/queue-board` window per selected external monitor (the former limit
of three is replaced by the detected monitors; `MAX_QUEUE_DISPLAYS = 32` only guards malformed saved
input). Each screen may override the layout or follow the workstation default; exactly one active
window owns announcements. An explicit queue setup claims the only external screen, or a customer
screen it selects. The staff `?view=day` list returns up to 500 rows (open first) and the keypad
looks up any service-day number on the server; the customer board applies branch visibility and
READY auto-hide in SQL before its 200-row limit. Issuing a number now requires a `COMPLETED`,
non-voided bill, and the REST route rejects malformed JSON and non-UUID ids. Desktop unit tests and
Electron smokes cover the policy; real multi-monitor hardware and audio remain unverified. See
[business/pos.md](business/pos.md#pickup-queue-numbers-and-the-call-screen-10111) and
[apps/desktop/README.md](../apps/desktop/README.md#external-displays).

**Assistant answer presentation and BMS-only screenshots (no migration).** The global Drawer and
`/admin/assistant` share a text-only answer renderer (short headings, paragraphs, numbered steps,
code blocks, links, report download) that never renders arbitrary HTML; copy, history and tool
evidence still use the original answer string. A screenshot attachment now needs an explicit staff
confirmation that it shows BMS (`imageBmsConfirmed`, added to `schema.graphql`); the resolver
rejects an unconfirmed image before decoding it or making any AI provider call or point charge. The
screen-capture picker was removed (choose or paste only). The image reader now uses the
`graphql-upload-nextjs` field `mimeType`; the old `mimetype` read rejected every upload. Customer AI
replies pass through `formatGeneratedCustomerReply()`, which strips stray Markdown headings, bold and
inline code from model prose but leaves server-composed summaries and approved wording untouched.
Settings has an **Open my shop** button for `/shop/{slug}`. Pure contracts
`assistant-answer-presentation` (3/3) and `work-assistant-image-contract` (8/8) passed on
2026-11-18; the full gate and browser runs were not. See
[ai/work-assistant-coverage.md](ai/work-assistant-coverage.md#screenshot-questions) and
[ai/workflow.md](ai/workflow.md). Merged as #432.

**Retail Local `0.2.14-pilot.12` (#433).** Release preparation for the next technical-pilot build;
Retail Local remains a pilot, not GA. See [business/retail-local.md](business/retail-local.md).

**Branded not-found pages (#434–#435, no migration).** A missing shop slug shows a shop not-found
state with navigation back, and other unknown routes get a site-wide branded, context-aware
not-found page instead of the framework default.

**Building-material shop pilot (`10.133`–`10.137`, #436, PILOT / INCOMPLETE, not applied to
production).** `10.133` adds versioned sales quotations (a submitted revision is immutable; quotes
never reserve stock or move money; independent approval freezes VAT-inclusive prices; unknown
freight blocks approval). `10.134` keeps the quote site address and retail pickup decision on the
converted order. `10.135` stores sourced, variant-specific technical specs whose drafts never reach
customer tools. `10.136` adds exact per-kilogram VAT-inclusive rates for gram-counted prefix-22
labels. `10.137` freezes the supplier package and integer base-unit factor on each new PO line.
`10.134`, `10.136` and `10.137` are declared in `schemaReadiness.mts`: ordinary order inserts,
every POS scan/price check and every PO create/receipt need them, so apply the migrations before
deploying this code. Line-level multi-trip delivery, a customer quote tool and tax/hardware
certification remain open. See
[business/building-materials-readiness.md](business/building-materials-readiness.md),
[release evidence](business/building-materials-release-evidence-2026-11-19.md) and
[คู่มือร้านวัสดุก่อสร้าง](คู่มือร้านวัสดุก่อสร้าง.md).

**Twenty-baht shop pilot guide (#437, no migration).** The
public, `noindex` `/learn/twenty-baht-shop` page walks one branch through same-price distinct SKUs,
CSV/XLSX preview, opening count, PO receipt, sale, partial return, shift close and outage recovery
using fictional data, with five locally hosted Thai narration MP3s (checksum provenance). Product
import gains an optional `ประเภท VAT` column (`V`/`N`/`UNKNOWN`; blank keeps an existing SKU's
value, new SKUs stay unknown; invalid values are row errors) and downloaded examples fill
`UNKNOWN` rather than guessing. Mobile sale detail keeps the original return/void request body
with its idempotency key and blocks starting a different return or void while a previous result
is unknown. Real-shop evidence, accountant VAT review and hardware remain go-live gates. See
[business/twenty-baht-shop-pilot-th.md](business/twenty-baht-shop-pilot-th.md) and
[ui/learning-center.md](ui/learning-center.md).

**Backend, Desktop and Mobile audit (#438, no migration).**
- **Pairing:** Desktop and Mobile reject a pairing link whose remote server is invalid or cleartext
  (production needs HTTPS); a bare token may still use the server entered in Settings.
- **Emergency Offline:** a queued cash sale replays only into the shift that originally accepted
  its tender (`canReplayOfflineSaleInShift`). Legacy rows without an original shift ID stay in
  manager review when recovery finds no committed bill.
- **POS returns:** REST and GraphQL partial returns reject the whole request when any line is
  malformed (`parsePosReturnLines`) instead of refunding the valid subset. A retry with the same
  idempotency key must select the same item IDs and quantities, including negative IDs for open
  items (`matchesPosReturnReplayLines`). A changed selection returns `IDEMPOTENCY_CONFLICT` without
  another refund, and a key cannot be reused across return and void.
- **Inbox:** list and detail are separate reads. The detail event query compares
  `bms_audit_log.target` (text) with the conversation UUID cast to text, and a selected chat shows
  loading, error/Retry or not-found states and keeps `?c=<id>` across refreshes.
  `bmsMarkConversationRead` takes an optional `observedLatestMessageId` (`schema.graphql` updated)
  and leaves unread intact when a newer inbound message committed first; older callers are
  unchanged.

Pure contracts `pos-contract` (98/98), `return-financial-snapshot-contract` (37/37),
`inbox-conversation-access-contract` (6/6), `inbox-read-tenant-scope-contract` (1/1) and the Desktop
pairing unit test (8/8) passed on 2026-11-19. The new DB contract `inbox-read-db-contract`, the Inbox
browser smokes, mobile Jest, typecheck and build were not run in that pass. See
[business/pos.md](business/pos.md), [business/cloud-hybrid-pos.md](business/cloud-hybrid-pos.md),
[business/crm.md](business/crm.md#omnichannel-inbox) and
[ui/inbox-diagnostics.md](ui/inbox-diagnostics.md).

**Stale in-transit anomaly query (#439, no migration).** The inventory anomaly check for stale
in-transit transfers selected `*_location_id` columns that `bms_stock_transfers` (`7.98`) does not
have and failed with SQLSTATE `42703`; it now uses the real `from_location`/`to_location` columns.

**Public POS guides and getting-started path (#440, no migration).**
- **Downloads:** each of the five business tracks (retail, restaurant, pharmacy, board game,
  building materials) offers an anonymous Thai Word and PDF handbook under
  `apps/web/public/guides/pos/`. The building-materials book is marked PILOT on every page.
- **Source:** the handbooks are generated from `docs/public-pos-guides/` by
  `scripts/build-public-pos-guides.py` (python-docx). `scripts/export-public-pos-guides-pdf.ps1`
  converts them to PDF through Microsoft Word on Windows.
- **Content rules:** the handbooks use invented data only. The online `/learn` track remains the
  latest reference, and the review date is shared by `downloads.ts` and the build script.
- **Getting started:** `/learn/getting-started` adds 16 bilingual articles, from signup and sign-in
  through shop profile, staff, channels, products, POS, inbound verification, diagnostics and
  go-live review. `GuideLinks` puts the relevant article on signup/login, the manual, Settings,
  Dashboard, Users, POS Devices, Audit, Revisions, Support, Realtime Diagnostics and System Health.
- **Access:** article action links still require the normal `/admin` session and permission.

Pure `learning-center-contract` (12/12), `regression:inventory` and `release:features:check`
passed on 2026-11-19. The getting-started browser smoke, a visual DOCX/PDF pair review, typecheck
and build were not run in that pass. See [ui/learning-center.md](ui/learning-center.md) and
[public-pos-guides/README.md](public-pos-guides/README.md).

**Web Docker image export (`5bb7d241`, direct to `develop`, no migration).** `apps/web/Dockerfile`
now deletes `.next/cache/webpack` after `npm run build` and drops a second `COPY` of
`apps/web/node_modules`; the runner's `COPY --from=builder /app/apps/web ./` already includes it.
A built image was not started from this repository record; check `/` and `/api/graphql` after the
next image build.

**Small-retail readiness (#441, no migration).**
- **Suppliers:** the Purchase page's **Manage suppliers** action (`purchase.edit`) creates or
  edits supplier master data through the new `bmsUpsertSupplier` mutation (`BmsSupplierInput`,
  `schema.graphql` updated). Fields are name, phone, email, individual/company type, 13-digit tax
  ID, 5-digit branch code, address and note, all existing `5.2`/`10.11` columns. Validation,
  tenant transaction and actor audit commit together. Omitted optional fields keep their value and
  explicit null clears it. Existing POs and issued expense documents are not rewritten.
- **Customers:** profile, tags, address, default-address and soft-delete writes run in one tenant
  transaction with the editor and audit row. Choosing a new default clears the old one atomically.
  Omitted phone/note/tags/Thai-address codes are preserved. The staff AI `upsert_customer` tool
  uses the same service.
- **Store profile shipping:** flat rate, free-shipping threshold and delivery days are validated
  as nonnegative satang/whole days with min ≤ max. An older invalid flat rate returns an
  unavailable fee plus a warning instead of a negative charge.
- **Product weight:** stored in whole grams; fractional input is rejected rather than truncated.
- **Realtime:** the admin client opens a WebSocket only for a configured `ws://`/`wss://`
  `NEXT_PUBLIC_GRAPHQL_WS` (`realtimeWsUrl.ts`). Otherwise it marks realtime degraded or offline and
  keeps polling/refetch, never a relative `/admin/undefined` socket.
- **Readiness ledger:** [business/small-retail-readiness-2026-11-20.md](business/small-retail-readiness-2026-11-20.md)
  separates code paths from real DB/device/provider evidence for a one-branch DIRECT-stock shop.

Pure `supplier-master-contract` (4/4), `store-profile-shipping-contract` (3/3),
`realtime-ws-url-contract` (1/1), `customer-master-transaction-contract` (7/7) and
`shop-archetype-experience-contract` (17/17), `regression:inventory` and `release:features:check`
passed on 2026-11-20. Not run in that pass: the supplier/customer browser smokes, DB suites,
typecheck and build. See [business/crm.md](business/crm.md),
[business/inventory.md](business/inventory.md), [business/order.md](business/order.md) and
[ai/tools.md](ai/tools.md).

**Admin login redesign (#442, no migration).** The `/admin/login` page was redesigned, and the
learning-center header groups its navigation.

**Desktop guide chapter and fish late cost (`10.138`, #443, not applied to production).**
- **Handbooks:** the public POS handbooks gained a Desktop setup chapter and were rebuilt.
- **Fish late cost:** staff with `purchase.view` + `purchase.edit` can add a forgotten cost
  (transport, ice, handling, other) to one line of a confirmed LIVE fish receipt on
  `/admin/fish-intake`. The flow is preview then explicit confirm, and a stable request key makes
  retries idempotent.
- **`10.138`:** adds append-only `bms_fish_late_cost_adjustments` (forced RLS; `bms_app` has
  SELECT/INSERT only) and a partial index on `bms_stock_movements`. Committing locks the
  branch/SKU/size `bms_inventory_values` row and raises only its moving-average value, together with
  the adjustment row and a `fish.cost.adjust` audit in one tenant transaction.
- **What never changes:** stock grams, lots, movements, receipt amounts, payments, payables and
  expenses. A later physical movement after the receipt makes the adjustment fail closed.
- **Readiness:** the fish-intake service reads the table, but `10.138` is not in schema-readiness;
  apply it with the fish-dock migrations (`10.119`–`10.120`) before deploying that code.

See [architecture/database.md](architecture/database.md).

**Product renamed to BMS POS+ (#444, no migration).**
- **Renamed:** the user-visible name changed from "BMS" / "BMS POS" / "BMS Retail Local" to
  "BMS POS+" / "BMS POS+ Retail Local" across web pages, admin, POS, `/learn`, metadata, i18n, the
  Electron shell, the React Native display name, Retail Local installers/scripts and docs. The 29
  restaurant Thai narration clips that say the product name were re-recorded.
- **Kept stable so existing installs keep working:** the Desktop appId `com.bms.pos.desktop`, URL
  scheme and Windows executable name. Packaged userData stays in the old "BMS POS" folder, so the
  pairing token, printer settings and launch preference survive. Mobile bundle IDs and Inno Setup
  AppIds, install directories and service names are also unchanged.
- **Upgrades:** the Retail Local installer removes the old shortcuts and launcher `.cmd` files.

**Retail Local `0.2.14-pilot.13` (`39c1d1e8`, #445).** The Desktop
package version was bumped for the next technical-pilot build; Retail Local remains a pilot, not GA.

**Pet-supply guide and admin login loop (#445, no migration).**
- **Guide:** `/th/learn/pet-supply` and `/en/learn/pet-supply` add 11 bilingual lessons
  (`petSupplyLessons.ts`) on the existing track, plus a sixth Thai Word/PDF handbook.
  The pet-supply flow has text and a diagram but no recorded narration.
- **Handbooks:** each handbook now has its own review date in `downloads.ts`, and the builder and
  exporter can rebuild one guide (`pet-supply`).
- **Shop archetype guide:** it no longer implies veterinary or diagnostic advice.
- **Admin login loop:** the `/admin/login` redirect now checks the same Redis session and refreshed
  identity as `/api/auth/me` and GraphQL, so a signed but revoked or ineligible cookie no longer
  loops between `/admin` and `/admin/login` (`admin-login-session-contract`).
- **Admin loading screen:** `admin/loading.tsx` now shows a visible loading status.
- **Evidence:** the review and its unproven boundaries (no real-DB transactions or scanner test;
  animal-health answers need expert review) are in
  [public-pos-guides/verification-pet-supply-2026-11-23.md](public-pos-guides/verification-pet-supply-2026-11-23.md).

On 2026-11-23, `learning-center-contract` (13/13), `admin-login-session-contract` (2/2),
`regression:inventory` and `release:features:check` passed. `admin-client-i18n-contract` then failed
(4/5) on the untranslated `admin/loading.tsx` copy; the 2026-11-23 recheck localized it and #449
replaced the text with a responsive skeleton.

**Full-system recheck branch (2026-11-23, `recheck/full-system-2026-11-23`, #446, no migration).**
The detailed A–E checklist, fixes, test commands and blocked live evidence are in
[architecture/system-recheck-2026-11-23.md](architecture/system-recheck-2026-11-23.md).
The branch fixes Admin loading localization, offline-sale preservation after refused Mobile
sign-in, platform scope on global roles/counts, file-download permission gates, same-origin
Admin login redirects and stored shop/payment links. The unsigned LINE/TikTok development
webhook mocks now rate-limit and bound bodies/events before Inbox/AI work; production still returns
404. RN generated GraphQL types were refreshed from `schema.graphql` after `graphql:check`
exposed drift. `npm run gate` exited 0 (401 pure files,
3,903 passed, 6 skipped; production build completed); Desktop Node tests passed 166/166 and
`pack:win` completed; Mobile Jest passed 493/493, typecheck and `graphql:check` completed.
The local DB clone lacks 10 readiness migrations, so current-code DB transactions and a complete
customer-to-dashboard flow were not verified. Admin/session-backed browser routes, providers and
physical POS hardware remain unverified in this pass.

**Next 16 and GraphQL runtime upgrade (#447, no migration).** Next.js and the GraphQL server runtime
moved to supported releases, and GraphQL multipart maps and request bodies are bounded. After pulling
this, run `npm ci` in every package; a stale host `node_modules` (Next 14) fails the gate at
typecheck. The dev server needs `next dev --webpack`.

**Security hardening (#448, no migration).** Duplicate GraphQL multipart map entries are rejected;
upload bounds, report webhooks and mail runtime paths are hardened; vulnerable GraphQL, mail and
spreadsheet dependencies were updated.

**Admin loading skeleton and POS setup failures (#449–#450, no migration).** Admin route loading
shows a responsive skeleton instead of text, and the POS setup page handles loading and query
failures instead of rendering an empty form.

**Full-system recheck branch (2026-11-24, `recheck/full-system-2026-11-24`, #451, no migration).**
Evidence ledger: [architecture/system-recheck-2026-11-24.md](architecture/system-recheck-2026-11-24.md).
Uncommitted files on `develop` that undid the 2026-11-23 recheck fixes were preserved
(`5f51de9b`) and reverted (`739e354a`). Fixed: slip OCR reading another shop's file; four GraphQL
type resolvers never wired (including the Sales coupon mask); constant-time marketplace/Meta webhook
checks; cashier PIN moved from GET query strings to a header; sandboxed mail-log preview; Inbox
cards only from the shop's own messages; emergency directory Administrator-only; Pharmacy Lab
permission; public error text; SQL console function families and pooled sessions; global-role
audits; support-form rate limit; reserved log category; stock adjustment branch scope; antd
toasts/confirm dialogs rendering nothing on React 19; `/admin/receivables` crashing on open; default
shop logs dropped by redaction; Role `Invalid Date`; Bangkok expiry day; two analytics i18n keys;
four Desktop shell defects; two Mobile i18n defects; and eight DB contracts that could not pass on a
correct schema. `npm run gate` exited 0 (419 pure files, 3,962 tests, 3,956 passed, 6 skipped; build 149 pages); Desktop 171/171 and `pack:win`; Mobile 65 suites / 501 tests; every DB contract green on its throwaway database; Admin crawled in Thai (1440 px) and English (375 px) plus a dark-mode subset on a local dev server. Remaining risks (stock-count branch scope, missing idempotency keys on
some stock/points mutations, post-commit audits, legacy public Inbox files, hardware and providers)
are listed in the ledger and are not verified in production.

**Retail Local release identity (`10.139`, #452, not applied to production).** Historical filename inference matched the `BMS-POS-Plus` brand token before the
explicit `Server` marker, so a Server installer could be listed or offered to Desktop update as POS.
- **Upload:** the form and service classify the package only from explicit `POS`, `Server` or
  `Server-POS` filename markers (`retailLocalReleaseFilename.ts`) and reject a mismatch with the
  selected package type.
- **Discovery:** public listings and Desktop update discovery fail closed for rows whose metadata
  disagrees with the filename, and bounded storage checks omit missing or size-mismatched objects.
- **Download:** before opening the response stream, the server streams the object once to verify its
  full size and SHA-256. That costs two storage reads and delays the first byte.
- **What `10.139` changes in existing data:** it adds `bms_retail_local_filename_*` functions and
  sets conflicting `bms_retail_local_release_assets` rows to `status='hidden'`, `is_latest=false`.
  Conflicts are filename versus package/platform/version, a missing or deleted file, a
  name/size/checksum mismatch, shared cross-package files and duplicate latest rows.
- **Constraints and rollback:** CHECK constraints stop a non-hidden row from disagreeing with its
  filename. It never relabels Server bytes as POS. Rollback is manual: drop the constraints and
  functions, but do not unhide rows; upload and publish the correct installer.
- **Before deploying:** run the read-only `scripts/retail-local-release-identity-diagnostic.mts
  --verify-storage` and follow the runbook in
  [business/retail-local.md § Release identity recovery runbook](business/retail-local.md).
- **Dependency:** adds `@noble/hashes` to `apps/web`.

Pure release filename (4/4), online-build identity (2/2), identity diagnostic (1/1), upload UI
(3/3), download (2/2), upload (6/6), `desktop-update` (6/6), `admin-client-i18n` (5/5) and
`retail-local-migration-checksum` (4/4) contracts, `regression:inventory` and
`release:features:check` passed on 2026-11-25. The two new DB contracts
(`retail-local-release-flow-db-contract`, `retail-local-release-identity-migration-db-contract`),
typecheck and build were not run in that pass.

**POS connection diagnostics and support history (`10.140`, #453, not applied to production).**
POS devices record a server-backed connection incident timeline that Support can search; see
[business/support-diagnostics.md § POS connection incident timeline](business/support-diagnostics.md).
**`10.140` permanently scrubs existing data:** it sets every `bms_support_events.message` to NULL
and keeps only allowlisted coded keys in `context`. The old free text cannot be recovered and is
no longer searchable.

**Outpatient clinic technical pilot (`10.141`–`10.143`, #454–#461, flag off, not applied to
production).** The work is a one-branch outpatient pilot behind a disabled flag:
- appointments with idempotent reschedule (`10.142`) and status transitions;
- cashier reads;
- emergency access revocation that guards stale chart views (`10.143`);
- a public clinic guide with a step-by-step flow;
- the shop's business type on the platform tenants page.

The EMR source-of-truth decision is still pending, and clinical and privacy acceptance are release
gates. See [business/clinic-pilot-technical-th.md](business/clinic-pilot-technical-th.md) and the
phase 1 and emergency revocation acceptance records. #455–#457 also render the public header and
plan pricing in the initial HTML, and repair the local dev origin.

**Restaurant and food/beverage customer Kiosks (`10.144`–`10.156`, #461–#471 plus direct commits
`bb87f0a2`/`55b7e992`, assisted pilots, No-Go for live customers).** The work added:
- restaurant self-order Kiosk ordering (`10.144`–`10.145`);
- a separate Desktop Kiosk device with a signed private Windows installer and branch download
  (`10.146`–`10.147`);
- traces from accepted order and item to sale (`10.148`–`10.149`, `10.152`);
- multiple devices and attract media (`10.150`–`10.151`);
- payment confirmation (`10.153`);
- a food/beverage TAKEAWAY counter-pickup Kiosk (`10.154`);
- physical-device attribution (`10.155`);
- a request fingerprint and a default-off QR self-checkout gate (`10.156`).

The native Android customer shell is source-only; it covers LAN printer setup and POS-backed
queue status and was verified on an API 37 emulator. macOS window controls and setup paste were
fixed, and a bilingual `/learn/kiosk` guide with a narrated flow was added. Target DB sign-off, the
signed installer, MDM/target screen and physical printer acceptance remain open. See
[business/restaurant-kiosk-pilot-checklist.md](business/restaurant-kiosk-pilot-checklist.md),
[business/retail-kiosk-pilot-checklist.md](business/retail-kiosk-pilot-checklist.md) and
[business/order-origin.md](business/order-origin.md).

**Queue board audio and fullscreen (#472–#474, no migration).** The managed queue screen owns pickup
call audio, while queue-board audio, refresh and native fullscreen are more reliable and show a
compact audio status. Hidden Retail Local releases are hidden in the admin table by default.

**Kiosk full recheck (2026-12-07, no migration; branch `codex/kiosk-full-recheck-20261207`)** — ran
[kiosk-full-recheck-prompt-th.md](business/kiosk-full-recheck-prompt-th.md) across retail and
restaurant guest/staff surfaces, Mobile, Desktop/Android shells, installer releases and the staff
assistant; 30 findings with fixes and tests are in
[architecture/kiosk-recheck-2026-12-07.md](architecture/kiosk-recheck-2026-12-07.md). Highlights:
retail same-key retries replay instead of duplicating, sale-step price confirmations persist, a
429 keeps the restaurant request key, Mobile review state is per request, Desktop requires a fresh
POS acknowledgement on every stop and blocks cross-origin child frames, and the installer summary
no longer hashes the file on every page load. Verified on a throwaway fixture DB and local
Electron/browser fixtures only; Android changes are source-only (Gradle blocked in that
environment). Live-customer status stays No-Go.

**Kiosk connection and printer follow-up (2026-12-07, #475; separate source/fixture evidence)** —
[connection/printer ledger](architecture/kiosk-backend-printer-recheck-2026-12-07.md) records
bounded JSON/status validation for both guest pages, uncertain-send privacy hold after 120 seconds
with the exact retry preserved, and tighter Desktop/Android classification of URL, device and PIN
failures. Its recorded checks include browser fixtures, a disposable restored DB, Electron suites
and Android 38/38 JVM tests with lint/debug and test APK builds. This supersedes the older run's
Android build blocker for source validation only. Connected Android instrumentation, chosen
screen/MDM, signed installer, real KDS and sale-receipt printer acceptance remain open; both
customer pilots are still **No-Go**. Neither ledger proves production deployment.

**POS + backend recheck (2026-12-07, no migration, #477)** —
ran [pos-backend-recheck-prompt-th.md](business/pos-backend-recheck-prompt-th.md); findings, fixes and
residuals are in [architecture/pos-backend-recheck-2026-12-07.md](architecture/pos-backend-recheck-2026-12-07.md).
Fixes: a deposit key reused for another payment is refused; store credit issue and admin bulk stock
adjust are retry-safe; stock counts, wastage, shift overview/export and `report.view` reads stay
inside the user's branches; webhooks verify the shop before spending its budget and web chat 404s
unknown shops; price/value writes (packs, AI points, loyalty expiry, VAT) audit inside their
transaction; expense and e-Tax writes run under tenant scope; staff permissions refuse a different
storefront identity; device-only reads mask phone numbers; Desktop sets Electron fuses and narrows
the token and link bridges; Mobile pairs over `https` only in release builds and keeps the token out
of backups. Verified on throwaway restored databases, desktop/mobile suites and an unpacked desktop
build only; the tenant-wide dashboard scope, mobile return/void key persistence, sale body hashing
and a loyalty adjust key remain residual. Nothing was deployed. (#480 closed the sale body hashing
and loyalty adjust key residuals with `10.157`/`10.158`.)

**Profile permissions and staff sales insights (#478–#479, no migration).** The profile page groups
permissions by area with search. The staff Work Assistant gained sales insight and diagnostic tools;
see [ai/tools.md](ai/tools.md).

**POS+ branch scope, retries and retail Click & Collect (`10.157`–`10.161`, #480, not applied to
production).**
- **`10.157`:** stores the digest of each validated POS sale request, so a retry key only replays a
  matching body; existing orders keep NULL.
- **`10.158`:** makes manual loyalty adjustments exact-replay commands, and the retry key survives
  reloads.
- **`10.159`:** makes recognised legacy Inbox and payment-slip files private. Its rollback note
  forbids making them public again.
- **`10.160`:** adds retail pickup ready/handover columns. Stock is locked before readiness, and
  handover consumes the reserved stock with proof and audit in one transaction.
- **`10.161`:** adds a bilingual `order.pickup.ready` email, sent only after the ready commit.
- **Reports:** saved report files are scoped to the user's current branch rights, and report AI
  highlights are composed only from verified facts.
- **Readiness:** `10.157`, `10.158` and `10.160` are in schema-readiness because POS sale, loyalty
  adjustment and order reads use them. See [architecture/database.md](architecture/database.md).

**Generated-report email attempts and tax-accounting guide (`10.162`, #481, not applied to
production).**
- **`10.162`:** adds `bms_report_email_attempts`, which claims one send per tenant, generated file
  and recipient hash. A success replays without a second email; a provider error becomes `UNKNOWN`
  and is never retried automatically.
- **Tax reports:** VAT sales/purchase and stock-ledger reports accept one verified branch.
- **Guide:** `/learn/tax-accounting` and its Thai Word/PDF handbook were added.
- **Tests:** pure contracts passed on 2026-12-08; the new DB contracts, typecheck and build were not
  run in that pass.

See [ai/tools.md](ai/tools.md) and [architecture/database.md](architecture/database.md).

**Documentation sync (#482, docs only).** Added the #452–#481 entries above and refreshed the
CLAUDE.md area index and local notes.

**Web document security headers (#483, no migration).** `apps/web/middleware.ts` applies one policy
from `lib/webSecurityPolicy.ts` to public, admin, checkout, POS and Kiosk documents.
- **CSP:** a per-request nonce, with no `unsafe-inline` scripts. `connect-src` lists only the
  configured GraphQL HTTP and realtime WebSocket endpoints, and production admits only HTTPS
  GraphQL.
- **Framing:** documents deny it (`frame-ancestors 'none'`, `X-Frame-Options: DENY`).
- **API routes:** they keep their own route-specific policies.
- **Proxy:** do not add a second global CSP at Caddy or in `next.config.js`.

See [architecture/web-security-headers.md](architecture/web-security-headers.md).

**Full feature recheck 2026-12-10 (`10.163`, #484, not applied to production).** The ledger is
[architecture/full-feature-recheck-2026-12-10.md](architecture/full-feature-recheck-2026-12-10.md).
- **Store credit (`10.163`):** issue retries are bound to one exact request, including an explicitly
  chosen code. `10.163` adds `issue_request_key_hash`/`issue_request_hash` to `bms_store_credits`
  with a unique key index. Issue now checks that the customer belongs to the tenant and writes an
  audit row. Existing cards keep NULL identity. `10.163` is in schema-readiness.
- **Stock counts:** REST and staff GraphQL forward the retry key, and branch access is checked before
  item/apply/cancel replay.
- **Work Assistant:** it no longer claims `BUY_A_GET_B` is unsupported, and it gained a receipt-QR
  tax request guide.
- **Still open (confirmed):** post-commit order status email has no durable outbox. Release evidence,
  pilots, hardware, providers and target deployment remain TODO.

**Retail Local `0.2.14-pilot.15` (#485).** Bumps the Desktop
package version and updates the bootstrap test for the BMS POS+ admin title. Retail Local remains a
technical pilot, not GA. `node --test scripts/retail-local-bootstrap-behavior.test.mjs` passed
21/21 with 21 platform skips on 2026-12-10.

**Full system flow recheck 2026-12-10 (#486, no migration).** The ledger
[architecture/full-system-flow-recheck-2026-12-10.md](architecture/full-system-flow-recheck-2026-12-10.md)
walks every end-to-end flow and separates source, test and browser-fixture evidence from DB, device
and live evidence.
- **Fixed:** the public middleware redirected an internally rewritten localized path (for example
  `/th/how-it-works`) to itself in a 307 loop. It now skips that redirect when the rewrite's locale
  marker is present, while a direct unlocalized URL still redirects once
  (`web-document-security-contract` 7/7).
- **Also fixed:** Restaurant register top-status overflow at 390/320 px; a Mobile `SaleDetailScreen`
  effect-dependency lint error; Mobile control-character lint in open-item labels; and a dozen
  browser-smoke fixtures realigned with current UI copy and `BMS POS+` text.
- **Recorded results:** Web `npm run gate` exit 0 (4,196 pass, 6 skip), Desktop 189/189, Kiosk
  Desktop 14/14 and six native smokes, Mobile 68 suites / 535 tests plus typecheck and lint,
  Android Kiosk 38/38 JVM tests plus lint, and many TH/EN desktop/mobile browser fixtures.
- **Not verified:** no PostgreSQL was available, so no DB contract, tenant RLS, money/stock rollback
  or migration apply ran. There was no Android device or emulator, and no live provider or hardware.
  Every flow stays `IN PROGRESS` except the release gate and native suites.

**Local POS Server over shop LAN, M0–M2 (`10.170`; merged in #497, not applied to production).** See [architecture/local-pos-server-lan.md](architecture/local-pos-server-lan.md).
- **M0:** `GET /api/pos/server-status` reports server, database, storage, internet (`NOT_CHECKED`)
  and cloud sync (`NOT_AVAILABLE` on Retail Local) separately, so reaching the server is never read
  as having internet.
- **M1 (Linux offline only):** `bms-retail-local-lan` turns on an opt-in HTTPS gateway (Caddy,
  shop-generated CA, subnet-only `DOCKER-USER` rule) on the server's private LAN address. Web, WS,
  PostgreSQL and Redis stay on loopback.
- **M2:** a 10-minute single-use pairing code (hash stored) replaces the device token in the QR.
  - Issuing does not rotate the token. Redeeming consumes the code, rotates the token and audits in
    one transaction.
  - QR v2 may carry the shop-CA SPKI pin.
  - Desktop enforces the pin per host. A real Electron run showed Chromium caches certificate
    verdicts per session, so each attempt uses a fresh session and a pin change relaunches the app.
  - iPad/Android first refused pinned QRs; the M2/M3 follow-up below adds native pinning.
- **Recorded results:**
  - `pos-pairing-db-contract` 6/6 on a throwaway restored DB; `pos-pairing-contract` 8/8.
  - Desktop 199/199; Mobile pairing Jest suites.
  - 22-case privileged-container run of the LAN tool.
  - A real Electron 43 HTTPS/WSS run on a LAN IP with a throwaway CA.
  - The admin modal at 1280/375 px plus a real redeem (200, then 400 on reuse) on the clone DB.
- **Not verified:** a real shop network, iPad/Android pairing over LAN, a signed Desktop build, a
  real `.deb`, and any sale through the LAN. No claim is made that LAN offline selling works.

**Local POS Server over shop LAN, M2 native pinning, M3 runs, M4/M5/M6 (same branch, no new
migration; merged in #497, not applied to production).**
- **M2:** Android (`ShopTrustManager` through `OkHttpClientProvider`, fetch + WebSocket) and iOS
  (`BmsShopTrust`: URLSession challenge + SocketRocket policy) pin the shop CA, for private IPv4
  hosts only. The browser register redeems a one-time code on its own origin. The v1 token QR is
  kept until every register runs a v2 build.
- **M3, one development machine, real gateway image + shop CA + production build + clone DB:**
  - Runs: Android emulator and Electron Desktop paired, sold cash and closed shifts; a scripted
    client ran concurrent sales and same-key retries.
  - Fixed: an overlapping same-key retry returned `PAYMENT_FAILED` although the sale had
    committed; it now returns the committed sale.
  - Fixed: the Mobile drawer field turned "0.00" + "500" into ฿0.01.
  - Fixed: Desktop loading-failure support events were rejected as `invalid_action`.
  - Fixed: Desktop now names a substituted certificate instead of blaming the internet.
  - A code audit found no internet call on the retail cash-sale path.
- **M4:** server-status `disk` (alarm at 15 %/5 %, never blocks a sale); `doctor` checks disk and
  clock; Docker log rotation (10 MB × 5). Linux encrypted backup/restore is **not** built.
- **M5:** owner decision, no cloud sync. **M6:** the Mobile banner names the shop server, Web/Desktop
  show the disk row, and there is a Thai/English troubleshooting runbook.
- **Not verified:** a real iPad (iOS pinning only compiled), a real Android tablet, a shop network,
  WAN unplugged, printers, and the packaged Linux install.

**Restaurant/café management gaps — payroll, campaigns, planning economics, 55 templates
(`10.174`–`10.175`, 2026-12-21; merged in #498, not applied to production).** Gap review, tests and rollout limits:
[restaurant-management-gaps-2026-12-21-th.md](business/restaurant-management-gaps-2026-12-21-th.md).
- **Payroll & OT (`10.174`, [payroll.md](business/payroll.md)):**
  - versioned wage rules that need approval
  - daily and monthly rates, and a shop holiday calendar
  - time confirmed by someone else, imported from accepted and ended roster shifts
  - gross pay runs per branch or for the whole shop, with fingerprinted approval and a period lock
  - Excel/PDF export
  
  No deductions; no role is seeded.
- **Campaigns (`10.175`):**
  - a purchase-history audience filter
  - `contacted_at` is now set when the provider accepts a send (bug fix)
  - opt-in issuance of the linked coupon that never resets a redeemed coupon
  - 30-day per-campaign attribution
  - a per-tenant pilot allowlist for real sends
  
  Also fixed: untiered drafts inserted NULL into a NOT NULL tier column.
- **Planner (no migration):**
  - break-even, operating profit, payback and seat utilisation
  - an actual-sales baseline per allowed branch that the owner reviews before saving
  - a branch comparison
  - an economics sheet and a PDF summary
- **Templates:** 55 in 8 categories — 22 link to live BMS workflows, 33 are Excel (formulas) and PDF
  forms in Thai or English.
- **Recorded results:**
  - typecheck
  - pure: payroll 11, audience 7, economics 7, templates 6, existing retention/launch suites green
  - throwaway-DB payroll and campaign attribution contracts green (each found and fixed one real bug)
  - Thai PDF rendered
- **Not verified:**
  - browser walkthrough of the new pages (done 2026-12-22, next entry)
  - LINE provider sends
  - the planning baseline on a database with real restaurant orders
  - the other DB suites
  - production

**Entries added on 2026-12-22 for work merged 2026-12-12 to 2026-12-21 (none applied to production).**
Written from the merged code and migration comments; no database was available for this pass.
- **AI request history (`10.164`):** one redacted evidence row per AI request, readable by the store
  Administrator. It never changes usage or credit accounting, and a failed write never fails the
  request.
- **Retail growth (`10.165`–`10.168`, #491/#493):**
  - `10.165`: a ten-minute preview that a person confirms before a purchase order exists.
  - `10.166`: after-sale requests with private evidence. They move no money and no stock.
  - `10.167`: explicit LINE marketing consent and reviewed campaigns. A queued row is not a send.
  - `10.168`: Action Center tasks tied to their exact payment or packing source.
- **UI journey reviews (`10.169`, #495):** platform-admin only, private bytes, never `/api/files`.
- **POS return and restock hardening (`10.171`–`10.172`):** a return retry must match the complete
  original request, and a restock opt-in keeps a non-PII fingerprint of the message that gave it.
- **Restaurant opening plans (`10.173`):** versioned scenarios and campaign plan metadata. They are
  planning evidence and never post to expenses, stock, tax or payments. The same file adds
  `bms_store_profile.storefront_theme_color`, which `/shop` and store settings read.
- **Restock/transfer RLS (`10.176`):** merged as a second `10.170` and renumbered with identical SQL.

**Release-blocker fixes (2026-12-22; merged in #501, no new schema, nothing deployed).** Evidence per item, and what stays BLOCKED:
[release-blockers-recheck-2026-12-22.md](architecture/release-blockers-recheck-2026-12-22.md).
- Schema readiness now covers every migration it had missed or records why it is left out, and a
  contract fails when a new one is neither.
- Two daily jobs that nothing ran are scheduled: support-bundle retention and pharmacy case expiry.
- Every API route leaves a log trace when it fails, without request or customer values.
- Payroll, AI history and UI journey pages show a failed load as a failure with a retry. The planner
  replays one request when a save answer is lost.
- `/help` is a real help page that links to `/learn`, the admin manual and Support.
- The opening planner (`10.173`) could not save at all: it locked a row in a table the app role may
  only read and append to. Found by its DB contract, fixed, and guarded by the pure contract.
- 141 of 142 DB contract files pass on a throwaway database built from zero to `10.176`.
  `freemium-restored` still needs a restored copy of a real database.
- Follow-up on the same branch: `npm run test:db:suite` builds a throwaway database from the migrations and runs
  every DB contract; CI has a separate `database` job for it.
- Schema readiness also checks policies and functions, so a database without `10.176` is no longer reported ready.
- Every route that answers 5xx itself now leaves a trace, checked by a scan of all routes. Slack alerts per failing route.
- Two old bugs with the same cause, a timestamp that lost its microseconds in a JavaScript `Date`: the support-bundle
  purge deleted the file but never closed the bundle, and a failed Slack delivery was never retried.
- `BMS_SUPPORT_RETENTION_HOLD=true` keeps expired support evidence without stopping the scheduler.
- A test shop that used payroll, quotations, counts, store credit, Kiosks, factory, fish dock or delivery can be deleted.
- `/admin/operations-schedule` explains each job in Thai and English.

**Stock-first onboarding (`10.177`, 2026-12-22; merged in #501, not applied to production).**
Rules and limits: [stock-first-onboarding-th.md](business/stock-first-onboarding-th.md).
- A shop can choose which work it uses. This filters menus and setup steps only; a shop that never chose sees no change.
- Products can be saved, imported and made active for stock work with no selling price, which is not price 0.
- Opening stock is its own document per branch, posted once per variant with evidence, movement and audit together.
- Manual adjustments can carry a reason, and quick and manual adjustments now send a retry key. A failed adjustment no
  longer also shows the success message.
- Checked on synthetic shops only: 507 pure files, 146 DB contract files on a throwaway database, the production build and
  91 PR browser smokes. `stock-transfers` failed once while four smokes ran in parallel, then passed three times alone.
- Fixed an older bug found here: adjustments, reorder points, counts, transfers, demand records and stock policies
  upper-cased the variant, so `60 ml` could get a second balance row `60 ML`. They now use the catalog's spelling, and a
  branch requisition can transfer such a variant. Rows already split stay as they are
  ([how to find them](business/inventory.md#variant-spelling-in-stock-work)). No migration.
- Second review of the two commits above found and fixed: purchase orders could still create the `60 ML` twin; filtering
  stock advice by variant missed lots, incoming orders and unallocated demand; approving an AI synonym turned "no price"
  into 0; the AI product read and shelf labels showed 0 baht for a product with no price; a stopped bulk adjustment left old
  balances on screen; a new adjustment equal to one whose answer was lost could be ignored; the stock-insights choice had no
  effect; menus with their own records (payroll, coupons, suppliers and others) could be hidden; and adjustments needed
  HTTPS or localhost for their retry key. No migration.

**Restaurant management pages — browser walkthrough and fixes (2026-12-22; merged in #499, no
migration, not deployed).** Checked on a disposable clone in Thai and English; details in § 5 of
[restaurant-management-gaps-2026-12-21-th.md](business/restaurant-management-gaps-2026-12-21-th.md).
- **Saving a launch plan failed everywhere:** a `FOR UPDATE` on `bms_restaurant_launch_requests`, which
  `bms_app` may only SELECT/INSERT, and the page showed no error. The row lock is gone; the advisory
  lock already serialises retries. `restaurant-launch-planning-db-contract` reproduces it.
- **A campaign filter that was typed but not applied was dropped,** widening the audience. Saving now
  stops until the refreshed audience is reviewed.
- Average table time over 10 hours is reported as implausible instead of being capped at 600 minutes.
- Payroll note dialogs keep their text; statuses and reasons have Thai/English wording on the payroll,
  planner and campaign pages and in payroll/planner exports; planner page overflow and epoch
  timestamps fixed.

**Entries added on 2026-12-23 for merged work this log had missed (#487–#505; no migration unless named).**
Written from the merged code, commit messages and existing ledgers; no test in these ledgers was rerun.
- **Admin AI point status (#487):** `/admin` pages send `x-scope: admin` to GraphQL. They send no
  `Referer`, so the route had verified the web session instead of the admin one.
- **VAT files from the staff assistant (#488):** a parser settles the report type, tax month and format
  before any model round. It asks when one is missing, refuses PDF, refuses a branch named only in free
  text, and never falls back to the current month. Report email and download also need `report.view`.
  See [ai/tools.md](ai/tools.md).
- **22-domain review (#489):** failed uploads no longer leave stored bytes behind, and browser smokes
  joined the gate. Evidence: [bms-22-domain-review-2026-12-11.md](testing/bms-22-domain-review-2026-12-11.md),
  [browser-smoke-coverage.md](testing/browser-smoke-coverage.md).
- **Full-system audit (#490, #492):** partially verified; start at
  [FINAL-REPORT.md](qa/full-system-audit/FINAL-REPORT.md) and
  [BLOCKERS.md](qa/full-system-audit/BLOCKERS.md). A restaurant bill can be settled after a shift
  change, a rejected Kiosk cash amount can be corrected without replaying a completed bill, and AI
  history hides cashier PINs. #492 also moved the Action Center migration to `10.168` after a number clash.
- **Security recheck (#494):** session and deployment hardening; see
  [system-security-recheck-2026-12-15.md](architecture/system-security-recheck-2026-12-15.md).
- **CI and packaging (#496, #502–#505):** Kiosk attract, tax-request, team and shop-archetype tests no
  longer fail on timing or environment. Desktop and Kiosk packaging pass `--publish never`; before that,
  every push to `develop` failed after the installer was built. #503 added nothing beyond #501.
- **Roadmap (#500, docs only):** [architecture/system.md](architecture/system.md) groups the remaining
  work by what unblocks it.

**Buffet costing (`10.178`, 2026-12-23; merged in #506, not applied to production).** Scope, gap analysis,
rollout and limits: [buffet-costing-th.md](business/buffet-costing-th.md).
- Per-head SKUs are `NON_STOCK`, so selling guests never deducts food again; the round's own stock issues are the actual cost.
- Two shared services changed: `salesLineExVat.ts` now holds the discount/VAT split menu engineering used, and net profit
  subtracts stock returned from a buffet round.
- Found while testing: two forms on the page shared an element id, so a label could point at a field on another tab; buffet
  rows would have blocked deleting a test shop. Both fixed and pinned by tests.
- Restaurant templates: 55 → 65 (nine categories). Each buffet example is checked against its own Excel formula.

**Full-system recheck of `10.157`–`10.178` (2026-12-23; merged in #508, nothing deployed).** Every finding, its test and what is
unproven: [full-system-recheck-2026-12-23.md](architecture/full-system-recheck-2026-12-23.md).
- **Paying or refunding twice:** Web, Desktop and Mobile now repeat the first request with its key when an answer was lost, for
  sales, deposits, receipt returns, no-receipt returns and drawer actions. A changed form asks first; a wrong PIN keeps the key.
- **Buffet and prices:** a buffet head is sold only through its package; an active product cannot fall to 0 baht by clearing a pack
  price; an unpriced, switched-off size is no longer quoted.
- **Payroll (`10.180`):** split shifts earn OT, a mistaken rate can be voided, branch managers see only their own branches.
- **Campaigns:** opt-out, consent and control group follow a customer merge.
- **Purchasing:** confirmed suggestions and orders without a branch count as goods on the way.
- **Chat:** a restaurant table request needs the customer's yes to a server summary.

**Logs an AI can diagnose from, phases 1–3 (2026-12-23; merged into `develop`, no migration, nothing deployed).** Each item, its test and
what is unproven: [ai-log-diagnosis-2026-12-23.md](architecture/ai-log-diagnosis-2026-12-23.md).
- **POS and Kiosk server errors** keep the class, SQLSTATE and source position, still never the message; Kiosk errors know their shop.
- **Every server log row names its commit** when the image is built with `BMS_SOURCE_COMMIT`.
- **Container log fallback** now exists in production: the build strips `console.*`, so the old one never printed.
- **Daily report** adds device events, groups by cause and release, and fails when a table cannot be read. It needs
  `SELECT` on `bms_support_events` before the new workflow reaches `main`.

**Logs an AI can diagnose from, phases 4–7 (2026-12-23; merged into `develop`, no migration, nothing deployed).** Same
[ledger](architecture/ai-log-diagnosis-2026-12-23.md).
- **Alerts:** a web crash alerts the first time; screens failing on three devices, or a jump in sales with an unknown result, also alert.
- **Kiosk Windows/Android** keep a small local queue of their own faults and send it with the Kiosk credential. Still an assisted pilot.
- **POS** in a browser, on Desktop and on Mobile now report a crashed screen; Desktop and Mobile report printer results as codes.
- **Retention:** a daily job counts expired logs. It deletes only after the owner sets `BMS_LOG_RETENTION_ENABLED=true`.

**Module access per shop (`10.179`, 2026-12-23; merged in #509, not applied to production).** Rules:
[stock-first-onboarding-th.md](business/stock-first-onboarding-th.md); tables: [database.md](architecture/database.md).
- A shop opts in explicitly. From then on the server refuses a module it has not enabled, on top of RBAC. Enabled modules can be
  added to, never turned off. A shop without a row behaves as before, and no shop is enrolled by the migration.
- A newly provisioned Retail Local shop is limited to its `MAIN` branch; existing installs are not. Provisioning needs the table.
- Found while preparing the commit: the resolver that hides slip, chat and packing counts from a shop without the module was
  exported but not listed in `resolvers.ts`, so it never ran. Four new Admin notices could not be closed. Both fixed.
- Fifteen contract files used stubs or source patterns that did not know the module check. They were updated, and new checks cover
  sales and Kiosk reports, VAT files, web chat and the Administrator-only mutation.
- Not checked on this branch: the production build, the browser smokes, a real shop.

**Recheck follow-up (2026-12-23; branch `claude/recheck-followup-20261223`, `10.181`, not applied to production).** Each finding and its
test: [full-system-recheck-2026-12-23.md § Follow-up](architecture/full-system-recheck-2026-12-23.md#follow-up-on-10179-and-the-release-inventory).
- **Order status email (`10.181`):** saved in the same transaction as the status change and sent after it. Up to five attempts in 24 hours.
  When the provider may already have accepted a message, it is held as `UNKNOWN` and never sent again. An email problem never undoes an
  order. No email was sent through a real provider, and staff cannot see or resend a held message yet.
- **Release checks:** three command-line safety checks did nothing, and still reported success, when started through a linked folder. Fixed.
- **Module access (`10.179`):** writes, shop isolation, refusal, races and reruns are now proven on a real database.
- **Release inventory:** 202 features. Every row of the feature inventory names its ID and the gate fails if the two lists drift. Pilot and
  production evidence is separate and empty for every feature. SOP and work control was marked ready; it is a pilot.
- **Stock-only shops:** Dashboard and Reports asked for reports the shop has not enabled while its modules were still loading. They now wait.
- **Held order emails:** `/admin/orders` lists order status emails that will not be sent again by themselves and lets staff with `order.cancel` send one again after confirming. No migration beyond `10.181`; no real provider send.

**Full-system recheck, round 2 (2026-12-23; branch `claude/recheck-followup-20261223`, `10.182`–`10.183`, not applied to production).**
Each finding and its test: [full-system-recheck-2026-12-23-round2.md](architecture/full-system-recheck-2026-12-23-round2.md).
- **Money:** deposit cash stays in the shift that took it, every partial return gets a credit note, and a mixed-payment return gives a
  card only what the return took from it. An unreadable opening float is refused, not saved as 0.
- **Orders:** an order with a slip, a deposit or a payment is no longer released or cancelled silently. Finished shipments stay finished.
- **Chat:** "order the same again" now shows a summary and waits for the customer's yes, like every other order.
- **Access:** staff limited to a branch no longer see or change payments and parcels of other branches. Reports and AI tools of a module
  are closed for a shop that has not opened it, and a shop cannot opt in without the modules its records need.
- **Restaurant:** a table with an unpaid split bill cannot take another party.
- **Held order emails:** a late success is recorded, stuck messages show even when no scheduled job runs, and long lists open in steps.
- **Reliability:** a Redis outage costs one short wait, not one per call; public requests have a size limit.

**Full-system recheck, third pass (2026-12-24; same branch, `10.184`–`10.185`, not applied to production).** One row per item:
[full-system-recheck-2026-12-24.md](architecture/full-system-recheck-2026-12-24.md).
- **Deposits:** wallet works again, money needs an open shift, and `10.185` covers web and Inbox orders. Returning a deposit in
  cash tells staff which cash-out to record.
- **Branch limits:** order details, slips, tax documents, commission, lot recall and delivery finance follow the assigned branches.
- **Chat:** drafts stay with their chat, a repeated reply is sent once, LINE text is saved before AI runs, group chats are not
  answered, and a changed price is shown again before the order.
- **Scheduled jobs:** one shop's backlog or failure no longer stops the others; a failed report is tried again the same day.
- **Board game:** a booked table needs a recorded confirmation, and cancelling a table frees its unused deposit.
- **Campaigns (`10.184`):** a draft nobody approved can be cancelled.
- **POS on a phone:** the help button no longer covers the Settings tab.

**Cloud deploy script (2026-12-24, no migration).** Production runs `2d142e25d` with `10.184` and `10.185` applied. The server cannot
build the web image (exit 137), so [cloud-deploy.md](architecture/cloud-deploy.md) builds on a developer machine, backs up, asks,
switches and rolls back a release that does not answer. Rehearsed on a throwaway Ubuntu server; first real
deployment the same day (`4f2af9087`). After a good switch it also removes older release images, keeping the running and previous ones.

**Six owner decisions (2026-12-24; branch `claude/owner-decisions-20261224`, no migration, not deployed).** Details:
[recheck ledger](architecture/full-system-recheck-2026-12-24.md#decisions-for-the-owner).
- Returning a deposit in cash records the cash out of the shift by itself; staff can say the money came from elsewhere.
- Staff limited to branches see a customer's orders and spending of those branches only, and their share of a delivery statement.
- They can no longer save or test delivery and chat connections, which every branch shares.
- Goods returned as damaged still count as demand.
- A suspended shop cannot open a new shift; an open one can finish. Retail Local is exempt.

**Smaller images (2026-12-25; branch `perf/smaller-images`, no migration, not deployed).** The upload of a deployment went from 564 MB to
203 MB: build tools, development packages and local test output no longer enter the images. Cloud and Retail Local share these
Dockerfiles; `tsx` stays in the web image for provisioning. Details: [cloud-deploy.md](architecture/cloud-deploy.md).

**Deployment history (2026-12-25; branch `feat/cloud-deploy-full-history`, no migration, not used in production yet).** Each result now also
names the person, the SSH key fingerprint, the backup file, new migrations, the switch time and a rollback reason. `-History`/`--history`
shows every line and keeps a copy on the deploying machine. A typed `yes` with stray keys in front of it is asked again instead of
ending the round. Details: [cloud-deploy.md](architecture/cloud-deploy.md#ประวัติ-deploy).

**Six urgent fixes (2026-12-25; branch `claude/recheck-fixes-20261225`, no migration, not deployed).** Details and what is still to do:
[fourth-pass ledger](architecture/full-system-recheck-2026-12-25.md).
- Support mail goes only to `NEXT_PUBLIC_SUPPORT_TO_EMAIL`; without it the ticket is kept and nothing is sent.
- The compose files pass `SLACK_WEBHOOK_URL` and four other settings that `web` reads; a test keeps the two in step.
- A payment cannot be refunded while its deposit is open, and deposit cash returned from the drawer cannot be refunded again.
- The back office asks before it uses a booked board-game table, as the register does.
- A shop problem no longer removes customers from campaigns for the month.

**Ten medium fixes (2026-12-25; branch `claude/recheck-medium-20261225`, migration `10.186`, not deployed).** Section 2 of the
[fourth-pass ledger](architecture/full-system-recheck-2026-12-25.md).
- Money: the open-shift overview counts a void once, and closing an old deposit keeps an order that is already paid.
- Access: the GraphQL commission report, the follow-up queue and the assistant's chat summary follow branch and chat ownership; a
  delivery statement needs access to every branch.
- Live events: board-game calls reach the register, and reservation and pass payments refresh screens (`10.186`).
- Meta retries take one job per shop in turn. A deploy builds again when `NEXT_PUBLIC_*` changed.

**Running version, and page-level platform checks (2026-12-25; branch `claude/admin-version-20261225`, no migration, not deployed).**
- `/admin/env`, `/admin/system-health` and `/admin/operations-schedule` now check for a platform admin themselves, before reading
  anything, as well as in their layout.
- Platform admins see the running commit under the left menu and, with the one of `ws`, on `/admin/system-health`.
- `ws` now receives the stop signal, so a deploy tells its clients to reconnect instead of cutting them off.

**Recipe yield, Q-Factor and food cost % (2026-12-26; branch `claude/recipe-yield-qfactor-foodcost`, no migration, not deployed).**
Recipe lines can record the usable share after trimming, a recipe can add a percentage for small unmeasured items, and the recipe cost
dialog, price plan and planning workbook show food cost % with an optional target price. None of it changes stock, bills or reports.
The staff assistant has a guide for it (`inventory.recipe-food-cost`), pinned by eleven corpus questions.
`/learn/recipe-food-cost` is a ten-lesson Thai/English guide with a step Flow, real screens, recorded Thai
narration (Google AI Studio) and a worked example that a test recalculates.
Rules: [inventory.md](business/inventory.md). Before rolling the web back past this change, read the Q-Factor note in
[database.md](architecture/database.md).

**Blind close kept when tax settings are saved (2026-12-28; branch `claude/keep-blind-close-setting`, no migration, not deployed).**
Saving the tax settings at `/admin/pos-readiness` always stored `pos_blind_close = FALSE`, because the page and the GraphQL input had
no such field. An omitted value now keeps the stored one, and the page has a switch for it. Stored values are not changed: shops
already at `FALSE` need their owner's decision. Rules: [pos.md § Blind close](business/pos.md#blind-close).

**Video readiness (2026-12-28; branch `claude/video-readiness-20261228`, no migration, not deployed).**
- Scheduled reports are no longer advertised while nothing sends them: `BMS_REPORT_SCHEDULE_AVAILABLE` (default off) controls the
  homepage, package PDF, presales assistant, Billing and Settings. Plan rights and saved schedules are unchanged.
- Browser `/pos` can print a test page that is not a sale, and the pairing dialog explains pairing by code and copies it.
- The scheduler runs only the jobs named in `BMS_SCHEDULER_JOBS`; production refuses to start without it. `deploy.sh --scheduler`
  ships its image without starting it. The first-start plan, impact table and backlog SQL are ready; **the scheduler is still off**.
- 38 clip scripts, the storyboard and the demo-shop sheet are in `docs/business/video-*`.
- A shop created by `/shop-signup` (email or social) now gets its head office `MAIN`/`00000` in the signup transaction. Before,
  it had no branch, could not enter stock, and any branch it added printed as "สาขา 00001". Existing shops are unchanged.
- `/pos` can park a bill again: the button and F2 set a flag that no dialog ever read. The new dialog asks for a name, sends the
  bill once even on a double press, and refuses a bill that includes board-game play time. F2 now works on the sell tab only.
- New shops (signup, platform test shop, Retail Local) start with currency THB. Existing shops are unchanged.
- The two pharmacist switches on `/admin/pos-readiness` save again; their audit insert used one parameter as both uuid and text.
- The retention list puts accepted customers first, so they no longer fall outside its 100-row limit.

**Video storyboard inside Admin (2026-12-29; merged and deployed the same day, no migration).**
- `/admin/video-guide` shows the storyboard, script and demo shop prep for all 38 clips to platform admins, with a BMS sign-in only.
  A clip has its own link, for example `/admin/video-guide#clip-7`. No migration.
- The HTML moved from `docs/business/video-storyboard-th.html` to `apps/web/content/video-guide.html`, because the Web image does not
  include `docs/`. That file is the only source; changing a script needs a Web deploy.
- Ticks stay in the browser that made them. A shop Administrator gets 403 from `/api/admin/video-guide` and is sent back to `/admin`.

**Community posts closed (2026-12-29; merged in #538 and deployed the same day as `d1502f6d5`, no migration).**
- The owner asked to remove "บทความ", close the public pages and keep the data. The feature predates BMS and no shop flow uses it.
- Gone: `/post`, `/my/posts`, `/admin/posts`, `/admin/post`, the menu, guides, manual links, the "new post" button, and the post and
  bookmark tabs in `/settings` and `/notification`. An old link gives a 404.
- Closed on the server: every post, comment and bookmark query answers empty and every write is refused; search and the shared
  phone lists no longer carry a number that is known only from a post; post images open for a platform admin only.
- No row was deleted. Undo by reverting the commit. A browser that already loaded an image may keep its own copy.

**More detail in About BMS POS+ (2026-12-29; branch `claude/about-dialog-details`, no migration, not deployed).**
- The dialog in the account menu, still for platform admins only, now shows the build ID, build time, Cloud or Retail Local, whether the
  web, live updates and database answer, and the browser, window size and clock of the device. "Copy all" makes one message for support.
- It says when the open tab is from another build than the server and offers a reload. Before, the ID always came from the server, so an old
  tab showed the new ID.
- New query `bmsServerAbout`, asked only when the dialog opens. It answers states, never an error text.

**Fixes found while checking the video guide (2026-12-30; branch `claude/fix-video-guide-findings`, no migration, not deployed).**
- Duplicating a product now copies the whole recipe: yield %, labour, energy, Q-Factor, preparation steps, subrecipes and the pack unit
  code. Copies made before this keep their gaps; check their food cost by hand.
- Voiding a bill paid by QR, card or transfer says how much is still owed to the customer, on the register and on mobile.
- Unknown gross profit reads "ยังไม่ทราบ", not 0.00. Internal notes left the billing page. Stray braces left the getting-started page.
- New questions before the action: cutting wastage, receiving an expired lot (Admin, register, mobile), recording a second payment for one order.
- Unchanged on purpose, waiting for the owner: a damaged return still goes back to sellable stock (staff now see a note), and the server
  still accepts a second pending payment.

**Detailed video guide (2026-12-30; branch `claude/video-guide-detail`, no migration, not deployed).**
- `/admin/video-guide`: every scene now says where to be, the state to start from, each click in order, values to copy, how to frame the shot
  and what to do when stuck. Each of the 80 set-up tasks says why, where, who and how to know it worked. "ดูแบบย่อ" hides the detail.
- All 38 clips were compared with the source of the screens, not rehearsed again and not compared with the live site. Steps that could not
  work were rewritten, for example: clip 29 recorded the customer's payment twice, clip 35 tried to approve a locked parked bill, clip 34 waited
  for a warning an open-ended table never shows, clip 27 used a Cashier who cannot count stock, clip 20 saved a recipe with no ingredients.
- Clip 3 has a second import file, `docs/business/demo-shop/1-clip03-import-fixed.xlsx`. Both script documents follow the page again.
- `video-guide-contract` fails when a scene or task lacks these details or names an Admin or POS page that does not exist.

**Export PDF on the video guide (2026-12-30; branch `claude/video-guide-pdf`, no migration, not deployed).**
- Each clip in `/admin/video-guide` has "Export PDF": full script, spoken lines in large type, or a set-up checklist to tick with a pen, for
  this clip, its filming round or all 38. The browser's print window saves the file; no server work and no new package.
- In a round or all-clip checklist a job shared by several clips is printed once and later clips point back to it.
- `video-guide-pdf-browser-smoke` covers all nine combinations in Chrome at desktop and phone width. Safari and a paper printer were not tried.

**Video guide follows the new warnings (2026-12-30; branch `claude/video-guide-new-screens`, no migration, not deployed).**
- Clips 2, 11, 26, 29, 33 and 38 and their set-up tasks now describe the screens deployed that day: the wastage and expired-lot questions,
  the second-payment question, unknown gross profit, "not refunded yet" after voiding a QR bill, and the billing page without internal notes.
- Clips 11 and 26 now say what a damaged return does: it goes back to sellable stock first, then a supervisor cuts it on the Wastage page.
- Wording was compared with source, not with the signed-in live site.

**Food cost Excel exercise (2026-12-30; branch `claude/food-cost-workbook`, no migration, on production since 2026-12-31).**
- `/learn/recipe-food-cost` and the Stock models page offer a Thai workbook: 25 questions to work out by hand, a place to type what BMS
  shows, live answers and an own-menu sheet. Rebuilt with `scripts/build-food-cost-workbook.py`.
- Two contracts tie the committed file to the calculators and to a real import, purchase and sale on a throwaway database.
- The manual and lesson said the purchase average avoids the 2-decimal cost limit. Purchase order prices have the same limit; both now say so.

**Excel recipe import (2026-12-30; branch `claude/food-cost-workbook`, no migration, on production since 2026-12-31).**
- Stock models → Import a recipe from Excel takes the own-menu sheet of that workbook. It lists every wrong cell with the value found and
  the fix, compares each result in the file with a fresh BMS calculation, and shows what this shop's own costs, price and VAT will give.
- One transaction creates drafts, the recipe and the audit row. Shop costs change only when chosen; a menu with a recipe gets a waiting
  version; a shop that changed since the preview is shown again. The browser's figures are never trusted.
- Found while testing: the recipe screen showed no food cost % for a draft menu, because the shared price lookup skips drafts. It now
  reads a draft's price for planning only; selling still ignores it.
- Decisions D1–D3 and the rules: [requirements](business/recipe-excel-import-requirements-th.md).
- The pure test list had reached the Windows command-length limit, so `run-contract-tests.mjs` now runs long lists in batches and merges
  exit code, counts and TAP. A batch that dies leaves the merged result marked unfinished.
- `/learn/recipe-food-cost` now leads with the Excel exercise: four steps under the hero, an import section, an eleventh lesson
  (`recipe-excel-import`) and two import screens per language. The 12-step narrated Flow is unchanged. On production since 2026-12-31.

**Retail register: a recipe menu can be picked from search (2026-12-31; branch `claude/pos-search-recipe-menu`, no migration, on production since 2026-12-31).**
- Since 2026-08-16 the search result only accepted a size with its own stock above 0. A recipe or non-stock product keeps 0 by design, so
  pressing it did nothing and said nothing; typing the code and Enter worked. "Check stock" called the same menu sold out.
- `/api/pos/search` and `/api/pos/scan` now say `stockTracked`, as the mobile GraphQL scan already did. Restaurant and mobile screens were
  not affected. Counted stock keeps its rule, and a menu marked sold out today is shown but cannot be pressed.
- Tests: `pos-search-choices-contract`, `pos-recipe-search-browser-smoke`, and one real sale on a throwaway shop.

**Report totals are rounded, not cut (2026-12-31; branch `claude/reports-rounding`, no migration, on production since 2026-12-31).**
- antd `Statistic` cuts extra decimals off. Gross profit 278 − 97.04 is stored as 180.9599…, so `/admin/reports` showed 180.95 and a margin
  of 65.0%; a calculator says 180.96 and 65.1%. Stored figures and exports were right; only these cards were wrong.
- The page now uses `components/admin/RoundedStatistic`. The other admin pages followed in the recheck below.
- Test: `reports-rounded-statistic-contract`, which renders the card.

**Recipe and food cost recheck, end to end (2026-12-31; branch `claude/recipe-cost-recheck`, no migration; the deploy history says which release production runs).**
- Five reference dishes, 2,000 random ones and seven shop journeys agree with paper on the workbook, recipe screen, bill and reports.
- Bills: an open table can still pay after its dish is switched off or its lot expires; kitchen rounds and cancellations that share
  ingredients wait instead of deadlocking; a second round never promises an expired lot; a batch that cannot be split is refused with the
  quantity that works.
- Orders: a web or chat order with one dish cancelled ships, or cancels, only what is left.
- Stock counts: two sheets no longer take one loss twice, the screen asks whether the figure includes cooked but unpaid food, and one conflicting item is recounted alone.
  `BmsMobileStockCountActionResult` gained `openTableQty` and `restartedAfterCount`.
- Reports: cancelled and returned web orders leave nothing behind, best sellers and days of cover count what customers kept, and a month
  that is incomplete names the items responsible. Workbook: `5%` is questioned and a 13th ingredient is refused.
- Every finding, its test, what stays blocked and the owner's decisions:
  [ledger](architecture/recipe-food-cost-recheck-2026-12-31.md).

**Video guide: clip 39, importing a recipe from Excel (2027-01-01; no migration).**
- `/admin/video-guide` and its script gained clip 39 in the food cost group: work the plate out in the workbook, import a file with four
  mistakes, import the right one, compare ten results, confirm, and read the same cost in the recipe. It is filmed and shown after clip 23.
- `docs/business/demo-shop/4-recipe-with-errors.xlsx` is the file with mistakes, because Excel itself stops most of them while typing.
- The contract test reads both files and fails if they stop giving the figures in the script. The clip was not rehearsed in the demo kitchen shop.
- Every scene now reads like a talk script: number and time, what to do, and the spoken line in a green box. Clicks, sketch and framing open
  under the scene, or for all scenes at once; this replaces "ดูแบบย่อ". The full PDF uses the same colours and still prints every step.
- The page is plain: white, one green, red only for warnings. The side menu opens the current round only, and the set-up tab is a list to tick
  that opens the first job not done. Words, clip numbers and saved ticks did not change.
- The food cost clips (20–23 and 39) start with a diagram of where each figure comes from. A box goes to its scene, and the full PDF prints the
  diagram. The contract test fails when a figure in it is not in the script. PDFs saved from the dark theme no longer get a black sheet.
- The set-up tab of clips 16–20 has a second example recipe, tom yum goong (56.80 baht), to practise costing. Its figures are made up and it is
  not entered in the demo shop, where tom yum does not move stock.
- Clips 40–42 complete the food cost group: where the 139 baht goes, preparing ingredient prices, units and VAT, and reading the actual cost of
  one sold plate. Viewers watch 40, 41, 20–23, 39, 42; they are filmed after clip 39. Clip 42 sells `FRIEDRICE-02` once on camera, so it must
  not be sold before. Labels were compared with the code. Clip 42 was rehearsed with one real sale in a demo shop without VAT: stock fell by
  the recipe and the actual cost was 48.52. Clips 40 and 41 were walked through there read-only. The
  purchase order, opening a table, the kitchen order and the VAT figures (39.22%, 129.91, 81.39) were rehearsed in a local throwaway kitchen shop.

**Letter instead of the grey profile icon (2027-01-01; branch `claude/default-avatar-letter`, no migration, not deployed).**
- Someone without a picture gets the first letter of their name, or of their email when there is no name: profile page, admin sidebar,
  site header and team page. Thai vowels written before the consonant are skipped, so "เจ้าของร้าน" gives "จ".
- Each person keeps one of eight flat colours, worked out from their user id, on every one of those screens. Two people may share one.
- It is drawn on screen and never stored, so existing accounts get it too and an uploaded picture still wins.

**Menu advisor in the staff assistant, text answers (2027-01-02; branch `claude/menu-advisor`, no migration, not deployed).**
- `get_menu_advice` answers which dish to promote, what sells well but keeps little, whether a new price or discount pays, the delivery price
  that keeps the counter's money, and what to pair. Figures come from the recipe, the normal price and the last 30 days; the server writes the answer.
- Owner decisions: money left is before rent and salaries; a dish needs 30 sales in 30 days before it is recommended; only people who may see
  reports can ask. The code also asks for `product.view`, and `tax.document.view` for rankings, because recipe cost and the menu report need them.
- No chart or slider yet. Tested with hand-worked kitchens on a throwaway database; not tried with a live AI model.
