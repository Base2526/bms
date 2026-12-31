# Point of Sale (POS)

> Android restaurant Kiosk QR self-checkout remains a [No-Go design](android-kiosk-self-checkout-design-th.md).
> The Android printer setting prints a synthetic test page only. Cashier PIN and human
> confirmation still govern restaurant Kiosk POS settlement; no automatic sale or receipt
> printing has been enabled.
> Android cart review reads the server catalog quote and sends its fingerprint
> back on submission. A changed quote requires another review; the quote is not
> the final POS total, stock reservation or payment evidence.
> New native Android proposals can carry a separately verified physical device
> ID in the manager trace after `10.155`; this gives no cashier or print authority.

The current operator sequence from Android device/PIN/printer setup through
restaurant POS settlement, receipt, pickup queue and reporting is in the
[Thai Android Kiosk operator guide](android-kiosk-operator-guide-th.md).

Order origin labels are separate from the payment surface: a restaurant check may include BMS
Kiosk, table QR and POS-staff lines even though its order channel is `pos`. The POS check shows
source evidence per line when available; settlement still uses the ordinary `recordPosSale()` and
tax snapshot path. See [order-origin.md](order-origin.md) for the decision table, legacy unknowns,
and money attribution limits. Migration `10.152` is a source-tree change, not a deployment claim.

## Food and beverage counter pickup Kiosk (`10.154`, assisted source pilot)

This is a separate TAKEAWAY request workflow for `business_archetype=food_beverage`.
It does not create a restaurant check, table, kitchen round, KDS ticket, order,
stock movement, drawer movement, payment or receipt when the guest submits.
The restaurant `/kiosk/[token]` contract and its `restaurant` guard stay intact.

The manager needs `retail.kiosk.manage` and branch access to issue/rotate/disable
`/retail-kiosk/[token]`, register/revoke a branch device, set its maintenance PIN,
and explicitly opt a SKU in per branch. A product also needs active `RETAIL_POS`
visibility and a supported active variant. `RETAIL_POS` alone never publishes a
product to the guest. The public URL and device credential are separate random
secrets stored as hashes; the native shell stores the credential in its secure
store. Rotation closes the old URL and expires pending proposals. For either
workflow, Android and Desktop pairing/cold start/crash/reload and discarded
guest sessions keep guests out until staff
declare checking branch POS requests and pass a fresh server-verified device
maintenance PIN; this is a human recovery gate, not proof that POS was checked.
The first catalog accepts base-pack variants, including configured recipes,
without serial or modifier selection. Weighted products, free-price rules and BUY_A_GET_B are
excluded; staff sell those cases directly in POS. This deliberately limits
some configurable drink menus in the pilot. The estimate/review resolves the
same stock-consumption lines as POS and checks their combined usable branch
stock; final POS settlement rechecks and reserves it. The pilot caps the
branch mapping at 100 SKUs and the visible menu at 100 active SKU/variant
choices. It pauses the entire screen if variant changes exceed the menu cap,
rather than silently hiding selected items.

The guest page obtains a server quote and submits a bounded, idempotent proposal.
The guest sees a request code and the actual PENDING/ACCEPTED/REJECTED/EXPIRED/SOLD
status; it keeps checking after ACCEPTED until POS records a terminal outcome.
Guest JSON and status shapes are validated before display. If a send has an uncertain result,
the page keeps the exact body/key for retry but masks the previous guest's cart after 120 seconds;
staff must check POS before restarting the screen. A late response cannot clear this privacy hold.
The displayed amount is only a base-price estimate. POS remains the
authority for tax, promotions, cash rounding, stock reservation, and final amount.
Staff open the branch inbox in retail `/pos`, search the code, and use a server
verified cashier PIN plus `pos.sell` to accept/reject. An item or estimate change
requires explicit confirmation with the guest. A rejected or expired request is
never counted as a sale. The confirmation is tied to the exact server quote
shown to staff; if the quote changes again before accept or sale, POS asks for
review again rather than applying an earlier acknowledgement to a new price.
A confirmation made at the sale step is saved (with audit) before the bill is
built, so correcting a cash tender does not ask again. If the guest leaves after
acceptance, staff use **Cancel request (no sale)** with a reason; it is refused
while a live POS bill exists for that request and ends as REJECTED. Each screen
holds at most 100 pending requests per 30 minutes.

Selling uses `recordPosSale()` with a stable `retail-kiosk:<submission-id>` key,
normal POS device/shift checks and cash tender. The finalization transaction
verifies every order item against the proposal, then stores the exact `order_id`
and audit before commit. The POS prints/reprints the receipt for that order; the
guest screen never does. A concurrent retry is serialized on the proposal, and
the globally unique POS idempotency key prevents another order across devices.
A pending order on another register/shift requires staff POS recovery.
If final POS amount differs from the estimate, that same key keeps the reserved
`PENDING` order for a corrected tender; no stock or payment has settled yet.
This correction keeps the same proposal, lines, cashier, device, shift and payment reference.
After payment, a changed tender cannot replay the completed bill. A dine-in kitchen order
similarly acquires its sale digest only when the cashier settles under the active check claim.
If catalog pricing changes after that pending order was made, the route refuses
to settle its old frozen price. Staff must inspect the pending bill, use the
authorized order cancellation workflow, and escalate the request to the pilot
lead; the proposal cannot
silently create a second bill under a new key.

This is **No-Go for live customers** until the restored-DB isolation and money
tests, real POS/receipt test, chosen Android screen/WebView/MDM test, and signed
field checklist in [retail-kiosk-pilot-checklist.md](retail-kiosk-pilot-checklist.md)
pass. No signed release or production deployment is implied by source/build tests.

## สินค้าชั่วคราวที่ยังไม่มีในแค็ตตาล็อก (`10.129`)

POS ขายปลีกบนเว็บ, Desktop และมือถือรับ **สินค้าจริงที่ยังไม่มี SKU** ได้จากปุ่ม
“ขายสินค้าชั่วคราว” พนักงานกรอกชื่อบนใบเสร็จ จำนวน ราคาต่อหน่วย และประเภท VAT
(`V` คิด VAT หรือ `N` ยกเว้น VAT) ได้สูงสุด 10 บรรทัดต่อบิล
บิลหนึ่งใบมีทั้งสินค้าในแค็ตตาล็อกและสินค้าชั่วคราวได้ หรือมีแต่สินค้าชั่วคราวก็ได้
ชื่อและจำนวนที่รับชำระจะเก็บกับบิลถาวร ไม่สร้างสินค้า/ล็อต ไม่จองหรือตัดสต็อก
และไม่เป็นค่าบริการใน `bms_order_extra_lines`.

ต้องใช้กะที่เปิด, PIN ของผู้ขาย, `pos.sell` และ `pos.open_item.sell` (ให้ Manager
ผ่าน migration) รับเงินสดเต็มจำนวนเท่านั้น ไม่มีมัดจำ ขายเชื่อ บิลร้านอาหาร/บอร์ดเกม/
ร้านยา คูปอง แต้มแลก หรือส่วนลดมือ ยอดสินค้าปกติยังได้ส่วนลดสมาชิกตามกฎเดิม
ส่วนสินค้าชั่วคราวไม่ลดราคา โหมด Emergency Offline ไม่รับรายการชนิดนี้
เมื่อมีสินค้าชั่วคราว จอไม่แสดงแต้มคาดการณ์ก่อนขาย; แต้มที่ได้รับจริงดูจากใบเสร็จหลังขาย
บิลพักเก็บรายละเอียดไว้ แต่ยังไม่ถือว่าได้รับเงินและไม่มี stock reservation.

ใบเสร็จ ใบกำกับ และหลักฐานยอดขายแสดงบรรทัดนี้จากราคาตอนขาย
การคืนบางส่วน/ทั้งบิลและ void ใช้ POS return เดิม คืนเงินตามจำนวนที่ขาย
โดยไม่เพิ่มสต็อก ต้นทุนยัง **ไม่ทราบ** และไม่ควรถูกสมมติเป็นศูนย์ในรายงานกำไร
ถ้าจะเปลี่ยนสินค้าชั่วคราว ให้คืนรายการก่อนแล้วเปิดบิลขายใหม่; ระบบไม่สร้าง
บิลเปลี่ยนสินค้าอัตโนมัติจากรายการที่ไม่มี SKU.
migration `10.130` ล็อกหลักฐานรายการขายและคืนไม่ให้ role ของแอปแก้หรือลบย้อนหลัง
อันดับสินค้าขายดีที่อิง SKU ไม่นับบรรทัดนี้ เจ้าของร้านควรลงสินค้าในแค็ตตาล็อกก่อนขายครั้งถัดไป
การ deploy ต้องใช้ migration `10.129` และ `10.130` ก่อนเริ่ม Web/POS รุ่นนี้ เพราะ receipt/history
อ่านตารางใหม่แม้บิลธรรมดา.

> Entry point: [CLAUDE.md](../../CLAUDE.md) · Payments: [payment.md](payment.md) · Inventory: [inventory.md](inventory.md)

The BMS POS+ at `/pos` is an online, general-retail checkout surface. A device token identifies the
tenant, branch, and register; a cashier user plus PIN identifies every sale, shift action, return,
and refund settlement. The browser never supplies authoritative tenant, price, pack conversion, or
stock values.

Product packaging does not split this into “Cloud” and “Hybrid” editions. BMS POS+ is one product: Cloud
is the authoritative operating mode, while **Emergency Offline Mode** is a bounded resilience
capability currently available only in the native mobile POS for plain retail cash sales. Desktop,
browser and every richer workflow still require the Cloud. See
[Cloud + Hybrid POS product contract](cloud-hybrid-pos.md).

### Selling screen by shop archetype

`business_archetype` chooses onboarding defaults and the initial screen; it is not a universal
permission or an inventory rule. The actual sellability of a product still comes from its active
variant, sales surface, stock policy, branch stock and the sale service's permission checks.

| Archetype | Counter workflow today |
| --- | --- |
| `restaurant` | Dedicated `/pos/restaurant` table, rounds, kitchen and settlement flow; native restaurant floor/menu. |
| `board_game_cafe` | General counter plus board-game sessions, loans and billing group; native board-game tab. |
| `pharmacy` | General counter with pharmacy approval and product-policy gates; a licensed pharmacist retains every clinical decision. |
| `mini_mart`, `fashion`, `home_kitchen`, `beauty_personal_care`, `food_beverage`, `gadgets_accessories`, `b2b_wholesale`, `gifts_seasonal`, `pet_supply`, `building_materials`, `other` | General retail counter; product capabilities and configuration determine packs, weighed sale, serials and other behavior. |

Online customer orders, channel messages and AI order creation use their own authenticated order
pipeline, not the counter UI. A configured archetype does not by itself enable a channel, a
provider integration, a product capability, a payment method or emergency offline sales. Restaurant,
pharmacy and board-game archetypes are excluded from native emergency offline cash; the remaining
archetypes still require each scanned product to pass the ordinary DIRECT/PACK eligibility check.

### GraphQL mobile contract and REST compatibility

Normal counter workflows have device-scoped GraphQL queries and mutations in
`graphql/bmsPosDevice.ts`. A native register calls `/api/graphql` with `x-scope: pos` and
`Authorization: Bearer <device-token>`; the HTTP context authenticates the token and derives the
tenant, branch and device. Mutations still verify a cashier PIN and the action permission, and
discounts, voids and money leaving the drawer still require a distinct second person's PIN. A
device principal is never promoted into a user principal.

Partial-return adapters reject the whole request when any selected line is malformed; they never
refund only the valid subset. A retry with the same return idempotency key must select the same
item IDs and quantities, including negative IDs for uncatalogued open items. A replay returns all
committed lines, while a changed selection reports `IDEMPOTENCY_CONFLICT` without another refund.
The key also cannot be reused across return and void actions.

The existing `/api/pos/*` routes remain compatibility adapters for the browser POS while its callers
migrate. Both transports call the same `lib/bms/*.ts` services; neither transport owns business
rules. Uploads, exports and support diagnostics remain REST because they are HTTP-native. Realtime
does not carry commands: the committed service transaction writes an outbox event, GraphQL WS sends
the scoped invalidation, and the client refetches the authoritative GraphQL snapshot.

GraphQL exposure does not automatically expose a POS command to AI. A staff tool must still wrap the
underlying service in `lib/bms/tools/catalog.ts`, derive the tenant server-side, re-check RBAC, and
remain propose-only where money or stock moves. It must not call either transport adapter as a
shortcut.

Auditing does not depend on the transport. `pos.sale`, `pos.return`, `pos.refund.complete`,
`pos.void`, `pos.cash.movement`, `pos.shift.open`, and `pos.shift.close` are all written to
`bms_audit_log` inside the same transaction as the money and stock they describe, so a committed
movement can never lack its audit row. Both ends of a shift are recorded — the float accepted at
open, and the expected/counted/variance figures at close — because a drawer that is only audited
when it closes cannot be reconciled against what was put in it.

A void is stamped in that same transaction too. `voidPosSale()` reverses the sale through
`processPosReturn()`, and the `voided_at` stamp, the tax-document cancellation, and the `pos.void`
row all happen inside that reversal's transaction under its `isVoid` flag rather than in a second
one afterwards. An earlier arrangement did use a second transaction, and a crash in the gap left a
bill fully refunded but not stamped, which the retry path then rejected with `ALREADY_RETURNED` —
recoverable only by hand. The `pos.return` entry additionally carries an `isVoid` flag, because a
void travels through the return machinery and reports counting genuine returns must not also count
bills rung up by mistake.

### Desktop refresh status

The desktop `/pos/app` refresh status stays in the header beside the refresh controls, with a
3px indeterminate track along its bottom edge. It does not cover or dim the selling workspace.
The status slot remains reserved when idle (a separate header row on narrow screens), so starting
or finishing a refresh does not move the scanner or bill. Reduced-motion settings stop the progress
animation. Refresh failures still use the existing dismissible error; cashier, shift, navigation,
and pending-sale protections are unchanged.
During refresh, show `กำลังอัปเดตข้อมูล…` only in that status slot. Keep the last observed
connection state (including an existing offline warning) until a response or transport failure
updates it; starting a refresh alone must not show `กำลังเชื่อมต่อ` or force the status online.

## Native POS client

`apps/mobile/` is the bare React Native 0.87 client for staff-operated iOS and Android registers.
It uses generated HTTPS GraphQL operations for device bootstrap/PIN, catalog and barcode reads,
discount preview, parked bills, sale/return/void, shift/drawer, restaurant checks and settlement,
incoming orders, kitchen tickets, board-game timed sessions and game loans, and branch stock
transfers/counts. Runtime screens and state providers import no mock data.
GraphQL WS carries named invalidations only; Apollo refetches the authoritative snapshot.

Native HTTP GraphQL operations share the existing 15-second deadline. Expiry aborts the request and
reports an unknown outcome, without automatically retrying a mutation. The shared timeout helper
rejects independently when a transport or response parser ignores abort, and ignores late completion.
Stock/count and incoming-line
cancellation retain their idempotency key when the result has no usable status. In-flight guards
prevent overlapping taps in stock, shift, restaurant, kitchen and board-game actions. A confirmed
mutation remains successful if its follow-up read fails; a newly opened restaurant bill retains its
ID before those reads. Cash movement forms cannot discard their draft/key while saving. Kitchen
cards retain server-provided size, modifier codes and kitchen notes, and exclude cancelled/unknown
ticket statuses from actionable work. Opening float, counted shift cash and stock-count quantities
require an explicit value: blank/whitespace is not zero, while an entered `0` is valid.

Connection errors share the presentation contract in `packages/pos-client-core/src/connectionFailure.ts`
between native Apollo and Desktop compact GraphQL: connection/timeout, authentication, permission,
rate limit, server, incompatible API and malformed response each have recovery guidance and a safe
`POS_*` category code. Failed reads warn that visible data may be stale; uncertain writes require
checking the original result before accepting money again or creating a replacement transaction.
Domain rejection messages/codes and variant-selection metadata remain server-owned. No connection
error retries a business mutation automatically. Mixed decided/unknown GraphQL errors retain uncertainty.
Native pairing verification, realtime-ticket minting and diagnostic sends have deadlines independent
of abort support. The restaurant REST adapter also bounds JSON reads and rejects proxy HTML with
HTTP 200. Diagnostics retain the category and operation, never request PINs or raw proxy bodies.

The app accepts a full POS link, a bare `pos_...` token plus server, or a
`bmspos://pair?t=...&h=...` deep link. The long-lived device token lives in
`react-native-keychain`, is masked on screen, and authenticates both GraphQL and ticket minting.
Admin POS Devices also displays a locally generated pairing QR immediately after token issuance.
The QR uses the shared `packages/pos-client-core/src/pairingQr.ts` contract and contains both the
device credential and a complete HTTPS origin; HTTP/loopback origins are not advertised to phones.
Device Settings' dedicated QR scan verifies and saves automatically through the existing provider.
Replacing an existing credential requires confirmation, and pending offline cash still blocks an
incompatible replacement. Product lookup never receives the scanned credential. External deep links
remain prefill-only. QR display is not a one-use ticket: closing it does not revoke the token, the
backend cannot redisplay the raw credential, and reissuing invalidates the old token immediately.
Issuance updates the hash and appends `pos.device.token.issue` in the same `beginTenantTx`
transaction; audit failure rolls back rotation. The actor comes from the authenticated Admin
context. The Admin page blocks overlapping issuance requests and fetches only fields allowed by
the operator's permissions; it retains the credential only in the one-time modal, not Apollo cache.
Mobile rejects malformed bootstrap identities before secure-storage writes, redacts credentials in
error/status/diagnostic text (including restored diagnostic queues), and preserves Settings after a
rejected first-pair candidate. If a saved token is rejected, the app clears the cashier session and
removes the register from navigation; an open Settings screen stays visible so the operator can read
the result and pair again. Its Back button leads to Login. A connection or server failure does not
invalidate the token. Sale/stock scanners reject pairing QRs and issued-format device tokens
before SKU resolution, clear their input and direct the operator to Settings.
Confirmed unpairing clears the local token and cashier, then leaves Device Settings open for the
next pairing QR; Back leads to Login, never to the previous register. Unresolved offline cash or a
failed queue read still blocks unpairing before any navigation change.
Tenant, branch, device, shift and store archetype are always server-derived. Cashier and
second-person PINs live only in React memory and are rechecked with action-specific RBAC on every
sensitive mutation. Manual discount, void and cash-out selectors filter the server approver list by
the exact permission and exclude the acting cashier; that filtering is UX, not authorization.

Money, board-game and stock commands preserve one idempotency key across an unknown network result.
A register that lost the answer to a sale or deposit first asks what its key became
(`/api/pos/sale/recover` on `/pos`, `bmsPosSaleRecovery` on the Desktop sell screen). It sends the
original body again only when nothing was sold, with the same cashier and approvers. The key is
stored on the machine without any PIN, so a reload or crash still finds it. The Desktop sell screen
then blocks selling until the cashier settles that bill. A return retried after the shift closed
finds the return it already saved.
Board-game time fees are display-only service lines in the client and are resolved from the frozen
session by the server; they are never submitted as product SKUs. Transfer/count screens derive the
working branch from the paired device and expose only a destination or aggregate ID for the server
to validate. Return notes use the
server's structured reason code, and parked-bill actions use the resolver's exact
`park`/`resume`/`drop` contract. Shift-bound reads are skipped until a shift is open. Named events
remain hints: the client deduplicates, batches refetches, reconciles on foreground/reconnect, and
keeps degraded polling.

The sale screen has one-shot native camera scanning and a deliberately focused Bluetooth/USB HID
mode inside `BarcodeScannerModal`. The input choice is remembered on that installation in a
dedicated Keychain service; unreadable/unknown preference data falls back to camera instead of
blocking the counter. Hardware mode keeps the modal open for repeated scans, clears both the React
and native input buffers before refocusing, and suppresses duplicate CR+LF submission while a scan
is resolving. A failed code remains selected for replacement. Thai keyboard output is rejected with
an English (US) hardware-keyboard instruction rather than guessed back into digits. Products with
modifiers or multiple packs still enter `ProductOptionsModal`, so scanning never bypasses catalog
pricing or required choices.

This is explicit focused input, not global native key capture and not a certified scanner adapter.
Native `pressesBegan`/`UIKeyCommand` or Android key-event capture outside the open modal, physical
camera/HID model verification, printer-model certification, customer-display hardware, background push, and pharmacy
review/evidence remain separate platform/specialist work. Unsupported approval-gated sales fail
closed on the server. Do not port money, stock, refund, pharmacy or tax rules into the client.

Verification for the client is `npm run lint`, `npm test -- --runInBand`, and
`npm run typecheck` from `apps/mobile/`, plus `xcodebuild` for an iOS Simulator target and
`./gradlew assembleDebug` under `apps/mobile/android/`. Generated `node_modules`, Pods, native build
directories and APKs are ignored; only source and lockfiles belong in Git. The detailed screen list,
local setup and current exclusions live in [the mobile README](../../apps/mobile/README.md).

## Desktop POS client (Windows, Linux and macOS)

`apps/desktop/` is an internal-pilot Electron shell around the POS surface the browser register already uses —
`/pos/app` (with legacy `/pos` fallback), `/pos/restaurant`, `/pos/display`, `/pos/queue-board`
and `/pos/manual`, served by the paired backend. Build targets are a Windows NSIS installer,
a Linux AppImage/DEB (x64), and a macOS disk image for Apple Silicon and Intel; these are
unsigned pilot artifacts, not certified distribution. The shell holds no database, no price list and no settlement path. A sale rung up in it is the same `recordPosSale()` transaction as one rung up in
Chrome, and the app grants a cashier nothing extra.

What it changes is where the device token lives. A browser register keeps it in `localStorage`; the
desktop client pairs once — a full POS link, a bare `pos_...` token plus server URL, or a
`bmspos://pair?t=…&h=…` link — rejects anything that is not HTTPS unless it is loopback, verifies
the token against the device-scoped `/api/pos/session` **before** writing anything, then stores it
encrypted by the operating system's keystore through Electron `safeStorage`: DPAPI on Windows,
Secret Service or KWallet on Linux, Keychain on macOS. The encrypted file is written atomically with
`0600` permissions under the app's user data directory. Because the keystores differ, a device
paired on one platform cannot be read on another — the register has to pair again, which is
expected, not a fault.

Pairing persistence rechecks that the initiating setup frame/revision is current before committing
the encrypted temporary file. Closing/replacing setup before that check preserves the previous
credential. If the atomic rename was already submitted when setup closed, the saved verified
credential can be restored later, but the old request cannot navigate a replacement window.

The renderer never sees the file. `apps/web/lib/pos/deviceTokenClient.ts` reads the token through
`window.bmsDesktop` when the bridge is present and falls back to `localStorage` otherwise, so the
same POS page runs in both shells. Every IPC handler re-checks which frame is calling: `pair` answers
only the local setup page; `app-info` also supports paired POS pages. `get-device-token` and
`get-storage-namespace` answer only a `/pos*` frame on the paired origin. Unpairing, native attention
and display controls require the cashier's main frame; utility windows and subframes cannot invoke
them. The window runs with context isolation, a
sandboxed renderer and no Node integration; navigation away from the paired origin is handed to the
system browser. Renderer-created children are limited to the cashier manual and pickup queue board;
their navigation and redirects stay on their original utility route and they cannot open more windows.
The main process
owns at most one `/pos/display` window, places it on an automatically chosen or explicitly selected
non-cashier display, remembers that choice, and reconciles display hot-plug changes. Its partition is
shared so the existing same-origin `BroadcastChannel` works, but it deliberately has no preload or
IPC bridge. The `/pos/app` renderer publishes its active cart and the server-confirmed final/change
figures into that channel; embedded legacy settings are not a second publisher. Camera permission is
granted only for video on the paired origin. "Unpair" closes the customer window, clears the stored
pairing and returns the cashier window to setup. Managed customer and queue windows retry failed
main-document loads, including HTTP 5xx, every five seconds while the pairing and window remain
current; a failed subresource does not reload the display.

Native order attention stays deliberately narrower than the web workflow. The restaurant surface
polls its existing device-scoped incoming-order read on every operational screen, even before a
shift is opened, and also treats
realtime order events as a fast refresh hint. A newly actionable acceptance, hand-off or provider-
recovery transition raises the in-page sound,
persistent rail/top-bar badge and action banner; if the Desktop window is unfocused, its allow-listed
cashier frame may additionally request taskbar attention and a generic OS notification. The IPC takes
no renderer payload, is throttled, and never places a customer name, provider, amount or order number
on the lock screen. The cashier renderer opts out of Electron background throttling so this bounded
reconciliation continues while its window is minimized. Accept/reject, ready/handoff and channel pause/resume remain the existing web
mutations with the current device token, cashier PIN, RBAC and idempotency checks. Provider-terminal
status and an expired acceptance deadline override a stale local PAID/PACKING presentation: the card
shows a problem state, removes accept/handoff actions and offers the existing cancellation/refund path
with the matching cause. Provider status, ready and terminal command changes enqueue the existing
transactional order-fulfilment invalidation; polling remains the reconciliation path.

**On Linux the shell fails closed.** Electron falls back to a `basic_text` backend when no desktop
keyring is available, and that backend does not protect a bearer credential, so pairing is blocked —
with a message telling the operator to enable GNOME Keyring/Secret Service or unlock KWallet —
rather than silently storing a device token in the clear. The same rule rejects any backend the
shell does not recognise; the message always names the keystore of the platform it is running on,
because one that names the wrong one sends a cashier to a setting that does not exist on that
machine.

Packaging is deliberately short of a release: every target is unsigned and there is no auto-update
channel, so macOS Gatekeeper blocks a first launch and an operator has to open the app from Finder
or clear the quarantine flag — which is what makes all three internal-test builds rather than a way
to distribute the register to a shop. Each platform is built by its own runner, because that is the
only place its packaging can be checked: `.github/workflows/desktop-linux.yml` builds the AppImage
and DEB on Linux, `.github/workflows/desktop-macos.yml` builds the two DMGs on macOS after the unit
tests, lint and the Electron setup smoke test, and both upload a 14-day workflow artifact without
signing, notarizing or publishing anything.

Direct ESC/POS USB/LAN printing, cash-drawer control and offline tender are not part of the shell.
Current Desktop builds support OS-driver receipt printing to an explicitly saved printer, and
station-routed kitchen tickets with a local duplicate/uncertain-job journal. Receipt printing
captures the existing server-backed receipt; kitchen printing formats the existing server ticket.
Neither creates business records. Kitchen preparation and driver submission have a bounded wait;
late work cannot submit after timeout, navigation or unpairing. Pre-submission failures can be retried,
while an uncertain driver outcome requires an explicit retry after inspecting the tray. Missing
printers never cause selection of another printer. The browser print-dialog fallback remains for
older shells without the native bridge. Linux
release acceptance still needs a distro matrix (GNOME/KDE, Wayland/X11), CUPS receipt printing,
keyboard-wedge scanners, a second customer display, suspend/reconnect, and the keyring-locked
states; a macOS rollout additionally needs an Apple Developer ID, notarization, and a decision about
how a Mac register is updated.

Verification for the shell is `npm run lint` and `npm test` (pairing and keystore-policy units) from
`apps/desktop/`, plus `npm run test:smoke`, which launches Electron and asserts the setup screen.
`npm run gate` does not run them. Setup and installer details live in
[the desktop README](../../apps/desktop/README.md).

## Supported counter workflow

1. An administrator creates an active location and POS device at `/admin/pos-devices`, issues its
   one-time token, and pairs the browser.
2. Staff PINs and RBAC are configured. Selling, opening/closing a shift, returning goods, and
   confirming a non-cash refund each have independent server-side permission checks.
   In `/admin/pos-devices`, `pos.pin.manage` can read the staff list needed to set or clear PINs;
   setting/clearing another person's PIN also follows the Users role-rank rule and cannot target a
   platform-admin account; an authorized staff member can change their own PIN.
   changing a staff account's POS-only mode requires `pos.staff.manage` and is available to roles
   that hold only that permission. Both clearing a PIN and changing POS-only mode require a visible
   confirmation. A role with only
   `support.logs.view` can read POS device events there without device-management permission.
3. The cashier opens a shift with the drawer float, scans a barcode/SKU or searches the live catalog,
   and can sell base units or configured packs.
   In the compact desktop register, a product-level code with multiple variants opens one product
   image and an explicit size selector, not an arbitrary size or a text-only error. Catalog-card
   clicks also require a choice for multi-size products. GraphQL's correctable scan conflict carries
   the same branch-stock/catalog choices and primary image as the full REST register; the client
   validates this metadata and re-resolves the original scanned code with the selected size before
   adding anything. Exact variant/pack barcodes still add directly and show that product alone.
   Out-of-stock tracked variants stay disabled; non-stock menu variants may be chosen at zero own
   stock. No price or promotion is taken from the selector: the resolved scan and normal settlement
   remain authoritative, including size-specific gifts and named packs.
   Checkout waits for an in-flight scan or unresolved size choice; quantity edits also wait for
   the scan result. The stock hint counts base units across every pack of the same SKU/size,
   including the first pack, while settlement still performs the authoritative stock check.
4. If the basket contains a pharmacy-controlled SKU that requires a pharmacist check, the cashier can
   send the case straight from POS into the pharmacy queue. That creates or reuses a product-review
   assessment, links it to a parked-bill snapshot, and clears the counter so the next customer is
   not blocked. The parked bill can be resumed only after the assessment becomes `APPROVED`.
5. One bill can be split across cash, QR, card, bank transfer, or wallet. The method is picked from
   a row of buttons under the amount; cash opens the quick-tender pad. QR may carry an optional
   reference but does not require the cashier or customer to type one; the cashier must still verify
   the recipient, amount and actual incoming payment before explicitly confirming the sale. Card,
   bank transfer and wallet keep their external reference requirement. "Split payment" switches to
   the multi-row form. The payment rows must add up to the server-computed order amount; cash
   tender/change is recorded per cash row.
6. Successful settlement changes the order to `COMPLETED`, consumes reserved/current stock, assigns
   lots FEFO where lots are tracked, records movements, and issues an abbreviated tax document when
   the tenant is VAT-registered. These steps commit atomically.
7. Recent sales can be searched by order UUID, receipt/tax document number, product barcode, SKU,
   member details, or phone number, previewed by line, and reprinted. When a query is present the
   list can widen across the tenant's POS history, but bills sold on another device stay view/print
   only on this screen; receipt-based return and exchange controls open only for bills from the
   current register. Each bill in that list is one compact row; return, refund, and exchange
   controls open on demand for one bill at a time, and the reason code plus detail are shared by
   the partial and full return actions. An exchange first commits a partial return for the exact
   quantities selected by `orderItemId`, then seeds those returned variants into a fresh cart; the
   replacement is a new sale, not a mutation of the old receipt. The new cart never inherits a
   previous cart's coupon, points, manual discount, pharmacy approval, service lines, or credit account.
   Sold line IDs are PostgreSQL `BIGSERIAL` values transported as decimal strings through receipt,
   Web/Mobile selection, REST/GraphQL return input and replay. Open-item receipt IDs use a negative
   decimal string. A JavaScript number is accepted only while it is a safe integer; clients must
   keep larger IDs as strings to avoid selecting or refunding a different line.
8. Returns may be full or partial. A reason code plus detail is mandatory, returned quantities are
   cumulative and cannot exceed the sold quantity, net refund uses the original order-level discount,
   and stock/lot provenance is restored atomically.
9. Cash refunds complete immediately. Card/QR/bank/wallet refunds remain `PENDING` until a user with
   `payment.refund` records the external refund reference. A shift cannot close while any refund
   allocation from that shift is pending.
10. Closing a shift calculates expected cash from opening float + cash collected - completed cash
    refunds, then records counted cash and variance.

Managers can review all drawers at `/admin/pos-shifts` with `pos.shift.report.all`. The page filters
by shift-open date in Asia/Bangkok, location, device, status, involved person, and operational
signals such as cash variance, stale open shifts, pending refunds, open expenses, voids, returns, and
no-sale drawer opens. This does not widen the register route: `/api/pos/shift-report` still requires
the device token plus cashier PIN and only returns the owning device's shift report. When blind close
is enabled, an open shift cannot be exported because the workbook's component rows would reveal the
hidden expected-cash figure; export becomes available after the shift is closed and counted.
The staff AI assistant uses the same back-office permission through the read-only `analyze_pos_shift`
tool. Staff can ask about a specific shift, the latest/date-filtered shift, a POS order id, or a
receipt number; the assistant resolves that to verified shift report/export facts and explains the
drawer formula, cash movements, refunds, voids, no-sale events, pending refunds, and expenses. A
counted-cash number in chat is only compared against expected cash; it is not written as a close
count.

### Pharmacy review from POS

Counter pharmacy review deliberately reuses the same gate as every other channel: `checkPharmacySaleInTx()`
still decides whether a basket is sellable, needs a pharmacist review, needs a short safety check,
or is forbidden outright. POS does not gain a bypass.

What POS adds is the operational handoff:

- The cashier can turn a `PHARMACY_REVIEW_REQUIRED` or `PHARMACY_SAFETY_CHECK_REQUIRED` failure into a
  pharmacy assessment without leaving the counter screen.
- The parked-bill snapshot now carries customer/coupon/points/extra-line context plus the linked
  assessment id/case code in `bms_pos_parked_sales.cart`, so resuming the bill restores the same
  commercial context without trusting the browser as authority for the eventual sale.
- Resume is blocked until the linked assessment is approved. An unapproved case stays visible in the
  parked list instead of being deleted and lost.
- The eventual sale still goes through `createOrder()` with
  `pharmacyApprovedAssessmentId`, so approval is re-checked inside the server transaction that takes
  money and stock.

## Per-size sale prices

The product price is the fallback price. A sized BASE pack may override it for one inventory size;
leaving that override empty restores the fallback without deleting inventory or pack history. POS,
order creation, stock/AI results, and the public shop all resolve price in the same order: sized BASE
price, shared BASE price, then product price. A fixed wholesale tier can target one size, so M and XL
may have the same minimum quantity but different unit prices; a legacy/shared fixed tier with no size
continues to apply one price to every size. Both qualify from the quantity of that SKU + size only.
If a size-specific and shared rule have the same minimum, the size-specific rule wins. Cross-size
percentage tiers qualify from the SKU's quantity across every size, then discount each size from its
own base price so two sizes with different prices never collapse to one unit price. Promotions remain
per SKU + size.

## Membership, tier discounts, and loyalty points

The customer administration page refreshes its existing read every 15 seconds while visible,
and on focus/reconnection. Expanding a purchase loads saved product and service lines (including
board-game time) and that order's EARN/REDEEM/REVERSE ledger entries, scoped to both tenant and
customer. It does not reconstruct old points from current loyalty settings or award points while
reading. Desktop checkout shows the server's reason when a selected member earns zero points.
The purchase-history "View bill" action opens the same lazy, read-only detail as the row expander.
It shows saved sale units/prices, exact product `line_amount` (including gift/promotion allocation),
service-line amounts and stored order discount/VAT/rounding/shipping/totals. It never recomputes an
old bill from current catalog prices, and displayed VAT is a component of the bill, not an added
charge. Detail reads establish tenant RLS and match both the customer and order. Error states
distinguish permission, schema-version and connection failures without exposing raw server errors;
unknown backend errors remain failures, never an empty or zero-valued bill.
Restaurant checkout uses the current reserved-order quote, including discounts and saved
non-discountable service charges, for its points message. A changed member clears requested
redemption; a stale quote cannot enable settlement. The full retail/pharmacy workspace hides
an old points message while its current cart/member quote is pending. Pharmacy approval gates
are unchanged.

Added by migration `7.96`. Before it, POS sales were always anonymous — `createOrder` received
`channel='pos'` with no `customerRef`, so `bms_orders.customer_id` was `NULL` on every counter bill.
A side effect was that coupon `per_customer_limit` never applied at the counter. Attaching a
customer fixes that too.

Migration `9.38` makes the origin of that membership auditable. Enrollment from POS takes the
branch and device from the authenticated device token, the shift from the currently open shift,
and the employee from the verified PIN. `/admin/customers` displays those facts and can filter by
enrollment branch. Repeating enrollment for an existing member never rewrites the original origin;
members created before `9.38` show an unknown origin. The system deliberately does not treat the
customer's first purchase branch as their enrollment branch.

Four independent discount layers can stack on one bill, applied in a fixed order:

| Layer                | Source                                                           | Reversible                                  |
| -------------------- | ---------------------------------------------------------------- | ------------------------------------------- |
| 1. Tier discount     | `bms_membership_tiers` via `bms_customers.tier_id`, auto-applied | yes                                         |
| 2. Coupon            | existing `bms_coupons` (unchanged)                               | hard — redemption count already incremented |
| 3. Points redemption | `bms_loyalty_ledger`, at the shop's configured rate              | yes                                         |
| 4. Manual discount   | keyed at the counter, needs supervisor approval (below)          | yes — trimmed first when the cap binds      |

Tier qualification and the sales-by-tier report count successful orders only: `PAID`, `PACKING`,
`SHIPPED`, and `COMPLETED`. A `PENDING` order has not produced revenue and must not upgrade a
customer; `CANCELLED` and `RETURNED` orders likewise do not count toward 12-month spend.

### Manual discount approval

`composeDiscounts()` has carried a `manualDiscount` layer since `7.96`, but nothing reached it —
`/api/pos/sale` hardcoded `discountApprovedBy`/`discountReason` to `null` because there was no
server-side approval flow to trust. There is one now.

The counter sends `manualDiscount`, `discountReason`, `discountApproverUserId`, and
`discountApproverPin`. The route verifies that PIN against the database with `verifyCashierPin` and
requires `pos.discount.approve` (already seeded to Manager by `7.87` — no new permission, no
migration). Only then does it pass an amount to `createOrder`. The approver's PIN is a **separate
entry from the selling cashier's PIN** even when the same person holds both, so a cashier who
happens to carry the permission still has to make a deliberate second action that lands in the audit
trail. The PIN is memory-only on the browser and is stripped from the pending-sale recovery record;
a bill recovered after a reload has to be re-approved rather than silently replaying an approval.

`createOrder` rejects the bill outright (`DISCOUNT_UNAPPROVED`) in two cases: an amount with no
approver/reason attached, and an amount that the per-bill cap would trim. The second one matters —
`composeDiscounts` trims the manual layer _first_ because it is the most reversible, so a silent
trim would charge the customer more than the counter quoted. Failing loudly and making staff re-key
is the correct outcome.

Approval is per-bill, never per-shift: `clearBillCustomerState()` drops it after every sale.

`composeDiscounts()` in [loyaltyMath.ts](../../apps/web/lib/bms/loyaltyMath.ts) is the single place
that combines them, enforces the per-bill cap (`bms_loyalty_settings.max_discount_pct`), and trims
layers from the most-reversible end when the cap binds. It is a pure function so the counter preview
(`POST /api/pos/member/preview`) and the committing path (`createOrder`) cannot disagree — if they
did, the payment rows would not match the server total and the bill would be voided as
`PAYMENT_MISMATCH`. That module imports nothing so it can be exercised directly by
Point redemption always rounds down to a whole configured redemption unit. For example, at
100 points per unit a 3,045-point balance can redeem 3,000 points and leaves 45 in both the grant
ledger and the cached balance. The POS "all" action displays and submits the 3,000 points actually
used rather than presenting the full 3,045 as if the remainder would be lost.

`scripts/loyalty-contract.test.mts` (31 tests, no database):

```bash
node --experimental-strip-types --test scripts/loyalty-contract.test.mts
```

The transaction behaviour — FIFO consume, the unique indexes behind POS replay, the revision-trigger
skip, and what points do on cancel/return/merge/delete — needs a real database, and is covered by
`scripts/loyalty-db-contract.test.mts` (23 tests). It writes to whatever database it is pointed at,
so run it against dev only; see CLAUDE.local.md for the exact command.

**The total of all layers still lands in `bms_orders.discount_amount`.** VAT base and the
abbreviated tax invoice read that column (`computeVat({ discountAmount })`), so a member discount
must never be deducted at cash-collection time. `bms_order_discounts` only records _where_ that
total came from, one row per source, and its rows always sum to `discount_amount`.

### Points rules as implemented

- **Earning** happens inside the same transaction that marks the bill `PAID`, on every channel — see
  "Where points are earned" below. Base is the amount after all discounts by default (`earn_base`),
  so discounts cannot inflate points. Only customers with a `member_no` earn — a bare CRM record
  does not.
- **Idempotency**: `UNIQUE (tenant_id, order_id, kind)` for `EARN`/`REDEEM`. A register replaying the
  same `idempotencyKey` gets the original bill and no second grant.
- **A redemption that cannot be honoured in full is rejected, not trimmed.** Asking to redeem more
  points than the member holds (or more than the bill can absorb) fails the order with
  `POINTS_INVALID`. Quietly redeeming a smaller number would hand the customer a smaller discount
  than the amount they were quoted and tendered against. The POS screen sends the already-clamped
  figure from its preview, so it only meets this when the balance changed between preview and
  payment — at which point the cashier does need to re-quote.
- **Redeeming** deducts points when the order is created, not at a separate "reserved" state.
  `cancelOrder` calls `releasePointsForOrdersInTx` to return them, so an abandoned `PENDING` bill
  never holds points hostage.
- **Returns** call `reversePointsForReturnInTx` with `ratio = this refund ÷ original net total`. It
  claws back earned points and gives back redeemed points proportionally. Without this, buy → earn →
  return is a free points generator. Cumulative ratios cannot exceed 1 because `processPosReturn`
  already refuses to refund more than was paid.
- **Balances can go negative** when a customer returns goods after spending the points. This is
  deliberate; clamping to zero would make return-after-redeem profitable. The next grant covers the
  deficit first (`consumedToCoverDeficit`).
- **Expiry** is FIFO over grant rows via `consumed_points`, driven by
  `POST /api/bms/loyalty/maintenance`. `.github/workflows/bms-cron.yml` calls it daily, but only once
  `BMS_APP_BASE_URL` and `BMS_CRON_SECRET` are set as Actions secrets — without them every job in
  that workflow skips itself, and points do not expire until someone presses the button on
  `/admin/loyalty`. Check `/admin/operations-schedule` to see whether it has actually run.
- **`bms_customers.points_balance` is a cache** of `SUM(points)`. `bmsLoyaltyOutstanding` reports
  `balanceMismatchCount`, which must always be 0; `/admin/loyalty` shows a red banner if it isn't.

### Accounting

Outstanding usable points are a liability (deferred revenue under IFRS 15), reported by
`bmsLoyaltyOutstanding` as both a point count and a baht value at the current redemption rate. Give
the accountant this figure at period end; it is not an optional dashboard number.

### Where points are earned

Earning is hooked to payment-confirmed paths that move an order to `PAID` — `confirmPayment()`, the
split-payment confirm, and `finalizePosSale()` — not just the counter, so a customer who orders over
LINE and transfers the money earns the same as one who walks in. Redemption and tier discount already
worked everywhere because they live in `createOrder()`.

Returns differ by path: POS uses `processPosReturn`, which reverses proportionally because partial
returns exist; the non-POS `returnOrder()` is a full return, so it reverses the whole thing.
`cancelOrder()` releases points the same way.

### What is deliberately not built

- **No automatic messaging to customers.** Nothing tells a customer their points are about to expire or that they
  moved up a tier. `/admin/loyalty` lists members with points expiring in 30 days so the shop can
  contact them; that list is the whole mechanism.
- **No loyalty report export.** The report engine's types are `SALES`, `INVENTORY`, `PROFIT`. Loyalty
  numbers are on-screen queries (`bmsLoyaltyOutstanding`, `bmsLoyaltyActivity`, `bmsSalesByTier`),
  not XLSX/CSV/PDF.
- **Points cannot be redeemed for goods**, only for a bill discount. Redeeming for a product would
  have to move stock, which is a different feature.
- **AI can read a balance (`get_loyalty_points`) but never redeems.** Redemption only happens when a
  bill is created.

### Permissions

`member.view`, `member.manage`, `loyalty.adjust`, `loyalty.settings` — seeded to
Manager/Sales/Cashier by `7.96` (Administrator is super). `loyalty.adjust` is deliberately separate:
a manual adjustment creates value for the customer directly, so it demands a mandatory reason and
writes to `bms_audit_log`.

## Deposits / layaway (9.0)

The POS requires payment rows to equal the bill exactly or the bill is voided as `PAYMENT_MISMATCH`.
That rule is correct for a sale finishing at the counter and **is not relaxed here** — it is what stops
money collected from diverging from what the system computed.

A deposit is a different kind of bill instead. Goods are reserved but not deducted, the order stays
`PENDING`, and when the customer returns and pays the balance the bill walks the **ordinary completion
path**: stock, FEFO lots, tax document, points, audit. That reuse is the design; a second settlement
path would be a second thing that has to be equally correct and gets tested half as much.

Consequences that fall out of it, all intended:

- **The tax invoice is issued at collection, not when the deposit is taken** — which is where title
  actually passes.
- **The sale belongs to the collecting shift.** Settlement re-stamps the order's device, shift and
  cashier, so takings and commission land with whoever handed the goods over, not whoever took the
  deposit days earlier. The re-stamp, balance payment, stock/lot deduction, tax document, loyalty
  ledger and deposit `COMPLETED` transition commit in one transaction.
- **Collection stays at the branch that reserved the goods.** The counter list is location-scoped
  and settlement re-checks the location while holding the deposit lock. Moving collection to a
  different branch requires the stock-transfer workflow first.
- A deposit equal to the bill is refused: that is a completed sale and must go the normal way, or it
  sits in the deposit list fully paid with nobody closing it. The same rule applies when a later
  instalment equals the remaining balance: use `settle`, not `add`.
- Paying the wrong balance is refused rather than accepted, the same reasoning as `PAYMENT_MISMATCH`.
- Returning a deposit at the register records its cash part as a cash out of the current shift, in the same
  transaction as the close and only once. Money taken by QR, card or transfer goes back the way it came. The cashier
  can say the cash does not come from this drawer (`cashRefundFrom: OTHER`); then nothing is recorded. The answer
  carries `cashOutRecorded` (already recorded) and `refundableCash` (still to be returned another way).
- The close is refused, and nothing changes, when the drawer should not hold enough cash or its shift has closed.
  Cash the back office already refunded is not paid out again, and cash paid out here is recorded on its payment
  (`refunded_amount`, status still `CONFIRMED`), so the back office cannot refund it again. Whoever holds `pos.deposit.cancel` is recorded as
  the approver, the same rule as a return; a cash out typed by hand still needs a second person.
- The back office cannot refund a payment while its deposit is open (`DEPOSIT_OPEN`): close the deposit at the register
  first. After a cancellation, money that did not leave the drawer is refunded in the back office as before.
- Table bills and board-game bills take no deposit, and an order with an open deposit takes no full slip:
  the balance is collected at the register. A deposit whose order was already cancelled can be closed.
- Taking or adding a deposit needs the shift to be open at that moment. A repeat of a request that was
  already stored is answered even after the shift closed, and a settlement repeated with the same tender
  in the same shift returns the finished sale.
- Taking and adding deposit payments require a stable client idempotency key. Retrying after a lost
  response returns the existing result and never inserts the same payment twice.
- If the reserved order contains serial-tracked goods, the collecting cashier scans the physical
  items and their serials into the cart before settlement. The server derives the required count
  from the reserved order, and serial writes commit with payment, stock, tax and deposit completion.

Two guards inside `finalizePosSale` needed adjusting rather than bypassing. It rejects a pending bill
that already has payment rows — a sensible defence against collecting twice — and a deposit bill has
them by design. It now takes an expected already-paid amount, turning "there must be none" into "there
must be exactly this much", which still catches an unplanned payment. And it compares the bill total
against the amount being settled, so settlement passes the **full** total (the deposit is already a
payment row) rather than the balance. The final payment-total guard includes the locked earlier
instalments plus the new balance payment (and any applicable reservation credit); it must not compare
the new payment alone with the full bill. The DB contract checks a 5,000 bill with 1,000 + 1,500 already
paid and a final 2,500 collection, including a retry that adds no payment or stock deduction.

**The system never chooses between refund and forfeit.** That is an agreement between shop and customer —
some forfeit after a deadline, some refund in full. Staff choose, with a mandatory reason, and the drawer
follows that choice: a returned deposit is a cash out, a forfeited one stays in the drawer.
Closing does cancel the pending order and release its reserved stock in the same transaction as the
deposit status change; otherwise goods can remain unavailable after the `OPEN` row disappears.

**Deposit cash stays in the drawer that received it (`10.183`, `10.185`).** Each instalment remembers its shift, so settling on another day adds
only the balance to that day's drawer. A bill that was paid with a deposit from another shift is returned, not voided: a void would
take today's drawer below what is in it. A deposit cannot be paid by `CREDIT` or `STORE_CREDIT`, and nothing can be added once the
order is no longer pending.

Open deposits carry a due date and are listed with an `overdue` flag, because **reserved goods are
goods nobody else can buy.** Without that visibility a shop accumulates stock that exists but cannot be
sold, and nobody notices.

For a walk-in customer, the deposit screen can create the order directly from the current POS cart.
The request goes through the same server-side catalog, cross-variant wholesale, promotion, member,
coupon, points and approved-manual-discount rules as a full POS sale. It creates a `PENDING` order,
reserves stock, and records the first deposit; serial numbers are intentionally deferred until the
goods are collected. The cart-deposit request has its own persisted idempotency key, so a browser or
network retry recovers the same order and payment.

For an order already created by Inbox / Customer 360, the screen lists eligible branch-local
`PENDING` orders (no existing deposit and no active payment) and sends the selected internal
`bms_orders.id` UUID. The cashier never types that UUID. A barcode or product code is rejected at the
route boundary before it reaches a UUID column in PostgreSQL.

## Gift cards and store credit (8.9)

Migration `9.4` is the idempotent repair path for long-lived deployments that skipped `8.9`–`9.2`.
It restores both store-credit tables, the deposit table, payment idempotency, RLS/grants, indexes and
role permissions in one transaction, then checks every application-facing column before committing.
This is intentionally a schema repair rather than a runtime fallback: checkout must never continue
with only part of its payment ledger available.

Closes two gaps at once: gift cards could not be sold at all, and a return could only go back as cash
or to the original payment method — never as store credit, which is what shops prefer because the money
stays in the shop.

Same ledger shape as loyalty points: the balance is `SUM` of the ledger and the column is a cache. A
column updated without a ledger entry drifts silently the moment some write path forgets it, and
nothing then reveals when the drift started. `balanceMismatchCount` must always be 0.

**One deliberate difference from points: credit cannot go negative.** Points are allowed to, because
clamping would make return-after-redeem profitable. Credit is money, and a negative balance is the shop
owing a customer with nobody having approved it — enforced by a `CHECK` on the table, not only in code.

Redemption happens **inside the sale transaction**, with `FOR UPDATE` on the card row: one card can be
scanned at two registers at once (someone buys a card as a gift and both people use it), and without
the lock both would read the old balance and overspend. Validation happens _before_ `createOrder`, so a
bad code or a short balance costs no stock, no points, no coupon.

`STORE_CREDIT` is a payment method but **not cash** — the shop took the money when the card was sold,
so it must never reach the drawer total or the expected-cash formula at close.

Returns put the credit back on the **same card**, proportionally to what was refunded. The POS return
path does not go through `cancelOrder`, so it needed its own hook; without it a customer who paid by
card and returned goods simply lost the money.

That proportional reversal forced the uniqueness design apart. A single
`UNIQUE (tenant_id, credit_id, order_id, kind)` looks right and is wrong: partial returns happen several
times per bill and each one must reverse its own share, but that constraint allows only the first — the
second is silently swallowed and the customer loses the balance. It is now three partial unique
indexes: redemption keyed by order, cancel-reversal keyed by order, return-reversal keyed by
`pos_return_id`.

Card codes come from `crypto.getRandomValues`, not a sequence. A gift card is money that whoever holds
it can spend, so sequential codes (`GC-0001`, `GC-0002`) mean anyone who buys one can guess the rest.
Visually ambiguous characters (`I`, `O`, `0`, `1`) are excluded so a code can be read over the phone.

Issuing a card now records the issue ledger and `storecredit.issue` audit in the same tenant
transaction. Migration `10.163` stores hashes of the retry key and complete issuance request
(amount, customer, chosen code, expiry, note and actor). Retrying the same key and request returns
the original card, including when staff chose its code; changing any field returns a conflict.
Cards issued before `10.163` can claim a matching legacy server-derived-code retry once. Apply
`10.163` before deploying this service because every issuance reads its new columns. Issuance
requires a stable retry key plus explicit human confirmation at REST/GraphQL boundaries; a caller
that omits either is rejected.
A customer-linked issue checks that the customer is active in the issuing tenant before inserting
the card; the foreign key alone is not a tenant check.

Outstanding credit is a **liability** (deferred revenue) exactly like outstanding points. Give the
accountant `getStoreCreditOutstanding()` at period end.

`storecredit.issue` and `storecredit.adjust` are Manager-only because issuing a card creates money in
the system; `storecredit.redeem` goes to everyone who sells, since taking a gift card is ordinary work.

## Promotions: buy-X-get-Y and N-for-a-price (8.7)

Coupons need a code the customer knows. Wholesale steps change the per-unit price. Neither answers
_"buy 3 get 1 free"_ or _"3 for ฿100"_, which are the offers Thai retail runs most.

**A promotion is not a fifth discount layer.** There are already four (tier → coupon → points →
manual) under one per-bill cap (`max_discount_pct`), and putting promotions there breaks two things at
once. A promotion the shop advertised on a shelf could get **trimmed** because that bill happened to
hit the cap — the shop breaking its word to a customer because of its own internal rule, which is
unexplainable at the counter. And the receipt would show full prices with a large discount at the
bottom, when the customer's understanding is that "3 for ฿100" _is_ the price of those three.

So it is a line-pricing mechanism like `8.1`: computed from the SKU's total quantity on the bill, and
never subject to the discount cap.

Both forms leave a remainder at full price rather than averaging across every unit, because the
customer can count what they got free. Buy 3 get 1 with 7 units means one complete group and 3 at full
price — 6 units paid.

**Quantity spans sizes and the offer is charged once per SKU per bill.** Two 60ml plus two 150ml is
four of that product, so it earns the offer; charging per line would either miss it (two lines of two,
neither complete) or bill it twice. There is a test for both wrong answers.

**A promotion that costs more than buying loose is not applied.** A shop that cuts the normal price
below its own bundle price — or leaves a stale promotion running — would otherwise have the system
overcharge customers in the name of an offer, which is damage the shop cannot explain. The lower total
always wins.

Only one promotion can be active per product **per scope** (partial unique indexes enforce it). Two in
the same scope would require answering which one wins, and there is no answer staff can give a
customer. Date windows mean an expired offer stops applying on its own, without anyone remembering to
edit the product — a stale promotion is how a shop keeps selling at a loss without noticing.

### Branch quantity pricing (`9.65`)

`8.1` put the quantity ladder ("buy 5, pay 90 each") at tenant level, so a wholesale branch on a
main road and a mall branch paying far higher rent had to sell at the same bulk price. `9.65` adds
the same `location_id` scope `9.61` gave promotions.

The rule differs from promotions in one important way: **a branch ladder replaces the store ladder
entirely, it does not merge with it.** A product has several rungs, and mixing two sets produces a
ladder nobody declared — a branch that set only a 10-unit rung would silently inherit the store's
5-unit rung in the middle of its own ladder, and no one could explain where the price came from. The
sentence staff can say is "this branch sets its own bulk price", which has to mean one complete set.

Both the register preview and `createOrder` pick the ladder through the same
`pickPriceTiersForLocation()` — a second copy would drift and cost a bill to `PAYMENT_MISMATCH`.
Saving with no rungs removes the branch ladder, and that branch falls back to the store price.

The product form still edits the **store-wide** ladder only, and its delete is scoped to
`location_id IS NULL`; without that scope every product save would wipe every branch's ladder with
nothing on screen to say so. Shelf price, pack price and membership-tier discounts remain store-wide.

### Each branch runs its own offer (`9.61`)

`8.7` priced promotions for the whole tenant, so a chain could not do what Thai retail does every
day: the branch by the school clears stock at "3 for ฿100" while the mall branch sells at list price.
`bms_product_promotions.location_id` makes the scope explicit — `NULL` is the store-wide offer (every
row `8.7` ever wrote, so applying the migration changes no bill), a branch id is that branch alone.

**A branch offer overrides the store-wide offer for the same product.** That does not reopen the
"which one wins" problem `8.7` closed, because the answer fits in one sentence a cashier can say:
_this branch set its own offer, over head office's_. What is deliberately **not** the rule is "pick
the cheaper one" — which is cheaper depends on how many the customer picked up (buy-2-get-1 and
3-for-฿100 trade places by quantity), so the same bill would be priced by different offers depending
on basket size. Comparing against the _normal_ price still happens, unchanged.

One function decides it, `pickPromotionForLocation()` in `lib/bms/pricing.ts`, and both readers call
it: the register previewing a line through `resolvePosScan()` and `createOrder()` recomputing at
commit. Two copies of that rule drift into a screen and a server that disagree by a satang, which is
`PAYMENT_MISMATCH` and a bill discarded in front of the customer. A path that does not know the
branch — a bill lookup, for instance — sees only store-wide offers; guessing a branch and then
charging for it is worse than not discounting.

Offers are set on **`/admin/promotions`** (read `product.view`, write `product.edit` — the same gate
`8.7` argued for, since setting an offer is setting that product's selling price, so nothing new needs
seeding). Saving the same scope again edits that offer rather than adding a second. Stopping one
deactivates it instead of deleting it, because "which branch ran what, and when" is the first question
asked when a month's margin looks wrong. Staff restricted by `bms_user_allowed_locations` (`9.37`) can
only set offers for their own branches and cannot set a store-wide one, which would reach branches
outside the scope the shop gave them.

**Wholesale steps (`8.1`) are still store-wide.** They are a per-unit price, not an advertised offer,
and splitting them per branch is a separate decision with its own migration.

Named packs are excluded, same as wholesale steps: the pack row already states what the box costs.
Their underlying pieces do not enter the promotion quantity and are not charged again as loose units.

**Not covered:** cross-product offers ("buy A, get B free"). Those cannot be expressed as one SKU's
group price and need their own mechanism.

## Charges that are not stock (8.6)

Bag fees, service fees, gift wrapping: collecting money for something that is not in `bms_products`
previously meant inventing a fake SKU, which puts phantom goods in the warehouse and corrupts stock
reporting.

`bms_order_extra_lines` is a separate table rather than a relaxation of `bms_order_items`, because
product rows still require a real product, stock row, and one row per selling unit:

```
UNIQUE (order_id, product_sku, size, normalized pack)  → one row per real selling unit
FK (tenant_id, product_sku) → bms_products              → needs a real SKU first
FK (tenant_id, location_id, product_sku, size)
                            → bms_inventory             → needs a stock row first
```

Loosening that product-line model would make the table **every channel shares** — POS, online, LINE, TikTok,
Lazada/Shopee — weaker in order to carry rows that are not goods. A bag fee genuinely is not an
inventory line; it is a service charge attached to a bill, so a separate table matches the meaning and
leaves the working paths untouched.

**Charges are inside the VAT base.** A service fee charged by a VAT-registered business is taxable, so
the tax document's line loader unions them in. Adding the amount to the total _after_ VAT is computed
would make every invoice report a base smaller than the money taken — under-declaring by the sum of
every service fee the shop ever charged.

They are **not discountable**. Tier discounts, coupons, redeemed points, and manual discounts use the
product subtotal; charges are added afterwards. They remain inside the VAT base at their full amount,
so the tax calculation marks extra lines as non-discountable instead of proportionally spreading the
order discount onto them.

Rows that are incomplete — no label, no amount — are dropped rather than failing the bill, because the
counter adds a row before typing in it. `pos.sell` is enough: charging ฿3 for a bag is routine work,
the money lands in the drawer that gets counted at close, and the label prints on the receipt, so the
customer sees every line charged. That visibility is a tighter control than a permission gate.

The same drop-not-fail rule now covers quantity: a row must have a positive whole-number quantity or
it is dropped. It used to clamp anything else (`0`, a negative number, `1.5`) up to `1`, which silently
undercharged a "3 bags" row typed as a decimal, or overcharged a `0`-quantity row a customer changed
their mind about, rather than telling the cashier the row didn't make it onto the bill.

## Wholesale steps (8.1)

The system had two pricing mechanisms and neither answered _"buy ten, get the wholesale price"_.
`bms_product_packs` (`7.86`) prices a **container** — a box of ten strips at ฿230 — which is about
packaging, not quantity; a customer buying ten loose strips got nothing. Membership tiers (`7.96`)
take a percentage off the **whole bill** and are not tied to any product.

`bms_product_price_tiers` fills the gap: a per-unit price that changes with how many are bought.
The step with the highest `min_qty` not exceeding the quantity wins, and it applies to every unit,
not only the ones past the threshold.

Two decisions worth stating:

Each step chooses one explicit scope. **Fixed price by size** combines repeated lines of the same
SKU + size and applies either that size's configured unit price or the shared all-size fallback. This
supports, for example, five M units at ฿80 each and five XL units at ฿120 each under separate rules
with the same minimum. **Combine sizes: percentage** sums every size of the SKU to qualify, then
applies the configured percentage to each variant's own base price. For
example S ฿10 × 4, M ฿12 × 3, and L ฿15 × 3 qualify together at ten units; 20% off produces ฿8,
฿9.60, and ฿12 respectively, for ฿96.80 total. The form also permits an explicit "all sizes" fixed
price for shops that intentionally want one wholesale price across variants; it is never inferred
from a size-specific row.

**A line sold as a pack keeps the pack's price.** The pack row is the shop stating outright what the
box costs; letting two mechanisms compete for the same line produces a bill nobody can explain. The
pack's units still count toward the same SKU + size threshold, but the pack line itself keeps its
configured pack price.

Steps are not required to get cheaper as they climb, and nothing corrects them if they do not. A shop
charging more for a full case because it needs special packing means it. The function's job is to do
what was configured, predictably — not to infer intent and quietly pick the lowest price.

`unitPriceForQty()` in [pricing.ts](../../apps/web/lib/bms/pricing.ts) is a pure function for the same
reason `composeDiscounts()` is: the counter screen previews the price and `createOrder` commits it,
and if the two disagree by one satang the register's payment rows no longer match the server total and
the bill is thrown out as `PAYMENT_MISMATCH` in front of a customer. `resolvePosScan()` therefore
returns the steps with the scan result, and both sides call the same function. The screen previews;
the server still decides.

Staff quotations use this same quantity calculation. A wholesale inquiry that qualifies across
sizes therefore shows the same per-size unit prices that a later order will use; the quotation is
still ephemeral, reserves no stock, and can change if the catalogue is edited before ordering.

The cart refreshes each existing line's server-owned price, wholesale steps, pack metadata, and
promotion immediately before a new payment attempt. If an administrator changed any of them after
the product entered the cart, payment stops before writing an order, the latest total replaces the
stale preview, and the cashier must review and receive payment again. Wholesale steps and promotions
are SKU-wide, so scanning any size replaces that pricing snapshot for every size of the same SKU
already in the cart; this prevents one size using an older policy than another. Re-scanning an
existing line also replaces its cached pricing metadata instead of only incrementing its quantity.
Member, coupon, and points previews are tied to the exact subtotal that produced them, so an older
asynchronous preview cannot authorize payment after the cart total changes.

A recovered attempt must first replay its original body and idempotency key because the previous
response may have been lost after a successful commit. If that replay returns `PAYMENT_MISMATCH`,
the server has cancelled the rejected order, so the POS then refreshes the whole cart automatically,
clears the stale payment and discount preview, and asks the cashier to verify the new amount once.

Steps are edited on the product form and saved with the product. Neither the price nor the percentage
box forces a decimal shape on what the shop types: a 3% step reads as `3`, not `3.0000`. The stored
scale is still fixed — `unit_price` at two decimals, `discount_pct` at four — and `upsertProduct()`
rounds to those before writing, so the display change cannot widen what a shop can actually store.
A fixed-price row explicitly selects
one existing size or "all sizes (same price)"; cross-size percentage rows intentionally have no size.
Sending the field replaces the whole
set, omitting it leaves the existing steps alone — the same rule as `vat_category`, and for the same
reason: a bulk import that does not know about the field must not wipe a shop's wholesale pricing.

## Parking a bill

A customer forgets something or cannot find their card while a queue builds. `bms_pos_parked_sales`
(`7.97`) stores that cart against the open shift so the register can serve the next person.

Parked carts **do not reserve stock**, and they do not lock in prices. Both are deliberate: a
reservation held by a customer who never comes back stays held until somebody clears it by hand,
which in practice means never; and a cart parked in the morning would otherwise sell at the morning's
price after an afternoon price change. Resuming re-reads the catalogue, so a sold-out item fails at
`createOrder` with `INSUFFICIENT` the same as any other bill.

Resume is a single `DELETE ... RETURNING`, not a read followed by a delete, because two registers
sharing one shift would otherwise both pull the same cart and sell it twice. Parked carts die with
the shift (`ON DELETE CASCADE`) rather than surviving into the next day. Twenty per shift is the cap.

The register asks for a name before it parks a bill (button or `F2`, sell tab only), and shows a refusal
inside that dialog with the cart untouched. A bill that includes board-game play time cannot be parked:
the play time is not part of the stored cart and would stay on screen for the next customer.

## Cash in and out of the drawer

Money moves in and out of a till without a sale: a mid-shift bank drop, change borrowed from the
next register, petty cash for ice. Before `7.97` none of it could be recorded, so every one of those
shifts closed short with nowhere to explain why — and a real shortage looked exactly like a bank drop.

A completed cash sale is already included in expected drawer cash from its confirmed payment. Staff
must not enter that money again as drawer cash-in: doing so describes a second, external inflow and
therefore doubles the expected cash. Standalone cash-in is only for money entering from outside the
sale flow, such as owner-funded change or a transfer from another register. The counter requires an
explicit acknowledgement of that distinction before recording a standalone cash-in.

`bms_pos_cash_movements` records each one with a mandatory reason. Expected cash at close is now

```
opening float + cash taken in − cash refunds paid out + drawer cash in − drawer cash out
```

Each standalone drawer cash-in/cash-out request also carries a stable client idempotency key (`9.5`).
If the database commits but the response is lost, retrying returns the original movement instead of
subtracting or adding the same cash twice.

Cash **out** needs a second person: the staff member enters their own PIN, and an approver with
`pos.cash.movement` enters theirs. Cash **in** does not — adding money to a drawer is not the fraud
path, and requiring a supervisor to walk over every time someone fetches coins is how you end up with
nobody recording anything and the close-of-shift numbers broken again.

A movement that would drive expected cash below zero is refused (`WOULD_OVERDRAW`). The system does
not know how much cash is physically present, but it does know that an amount larger than everything
the drawer could hold is a typo — ฿99,999 keyed for ฿999 — and letting it through poisons the
arithmetic for the rest of the shift.

## Petty-cash expenses

Migration `9.7` separates a real shop expense from a generic drawer movement. Paying an ice supplier
or buying sugar is an expense; dropping cash at the bank or moving change to another register is not.
Drawer-funded expenses move physical cash through `bms_pos_cash_movements`, while a personal-funded
expense does not; both create a `bms_pos_expenses` business document and reach the expense total in
the shift report.

The counter supports four flows:

- **Direct** — pay the supplier now. The expense is settled immediately for the amount removed from
  the drawer.
- **Advance** — take cash to buy something, then return and enter the actual cost. If the actual cost
  is lower, the difference creates a drawer `IN`; if it is higher, the difference creates another
  drawer `OUT`. The expense total is the actual cost, never the amount originally advanced.
- **Sole owner / personal funds (`9.8`)** — an Administrator with `pos.expense.personal` can record a
  direct expense paid from their own money. A receipt or evidence reference is mandatory. This flow
  creates the expense and audit row but deliberately creates no drawer movement, so it needs no
  second PIN and does not change expected cash. It is not a way to self-approve cash taken from the
  drawer; direct/advance drawer spending still follows dual control.
- **Branch petty-cash wallet (`9.9`)** — an Administrator with `pos.petty_cash.manage` funds a
  per-branch wallet from owner cash or a business account and records a mandatory evidence reference.
  A cashier with `pos.expense.create` can then pay a direct expense from the available wallet balance
  with evidence, without a second PIN. Funding and spending are an append-only ledger outside the
  register drawer: neither changes expected cash, and a spend that would make the wallet negative is
  refused. This gives a one-person shop a reusable shop-funded float without pretending the same
  person approved cash out of the till.

Create and settle requests are retry-safe and write the expense row, any drawer movement(s), and
audit rows in one tenant transaction. The acting cashier needs `pos.expense.create`; drawer-funded
create/settle actions additionally need a distinct second person with `pos.cash.movement`. A
personal-funded expense instead needs the actor's `pos.expense.personal`. An open advance blocks
shift close, because closing a drawer while the actual cost and change are still unknown would make
the expense report permanently ambiguous.

The original shift id travels with create/settle retries; after current authentication, permission,
and PIN checks, the service resolves an already-committed idempotency key before requiring the shift
or branch to remain open. This handles the narrow but important case where the commit succeeds, the
response is lost, and the shift closes before the register retries. Reusing the key with changed input
is still a conflict, and tenant-wide advisory locking prevents two branches racing the same key into a
database error.

The shift report includes personal- and petty-cash-funded expenses in the shop expense total and also
shows their count/amount separately so a manager knows which costs did not leave that shift's drawer.
The feature records the expense, not a reimbursement payable; returning the owner's money remains a
separate drawer-out action with a distinct approver.

Categories are intentionally operational rather than an accounting chart of accounts:
ingredients, packaging, delivery, transport, cleaning, repairs, utilities, and other. `receipt_ref`
is optional for drawer-funded expenses and mandatory for personal- or petty-cash-funded expenses; it stores a
receipt/invoice or evidence reference, and file upload is not implied by that field.

## Voiding a bill

A void and a return end in the same place — goods back in stock, money back to the customer, points
clawed back — but they mean different things, and `7.97` keeps them apart.

A return is a completed sale the customer changed their mind about; it belongs in the returns report.
A void is a bill that should never have existed: a double scan, the wrong customer, a change of mind
before anyone left the counter. Forcing voids down the returns path meant a cashier who fumbles twice
a day tripped the "unusual return frequency" alert on `/admin/reports` (fed by
`/api/bms/reports/pos-return-audit`) every week, until nobody believed that alert any more.

`voidPosSale()` reuses the return machinery wholesale — stock, lots, points, refund settlement — and
then flags the row `bms_pos_returns.is_void`. All five return-report queries filter it out. Writing a
second reversal path for voids would mean a second path that has to be equally correct and is tested
half as much.

The result also carries `settlementStatus` and `pendingRefundAmount`. QR, card and transfer refunds are
still `PENDING` after a void, so the register says how much is owed to the customer instead of reporting
the refund as done; a retry returns the same amounts.

The scope is deliberately narrow, so that void is this minute's eraser and not a back door for
deleting old sales:

- only bills in a shift that is still open — once the cash has been counted and handed over, the
  correction is a return
- only bills with no prior return against them
- two people: the cashier's PIN plus an approver holding `pos.void`
- a mandatory reason, stored on `bms_orders.void_reason`

The tax document is **cancelled, not deleted** (`cancelled_at`). A number missing from the sequence is
the first thing an auditor asks about, and there is no good answer.

Voided bills leave `salesTotal` and `billCount` and appear on their own line of the shift report.
They already leave revenue reporting for free, because a full return moves the order to `RETURNED`
and revenue counts only `PAID`/`PACKING`/`SHIPPED`/`COMPLETED`.

## Customer display and receipt delivery (8.6)

### The customer-facing screen

`/pos/display` is a read-only page for a second monitor turned toward the customer: the lines as they
are scanned, the running total, the discount, and after payment the change due in the largest type on
the screen. It has no buttons and talks to no API, because customers reach out and touch it.

It syncs over **`BroadcastChannel`, not a WebSocket**. The second screen is another window of the same
browser on the same machine, hanging off the HDMI port, so messages never leave the device. That
matters for one specific failure: if the shop's internet drops, a WebSocket-driven display freezes
showing a stale total — the worst possible moment for the customer-facing number to be wrong. If no
display window is open, the broadcast simply has no listener.

The Desktop shell also offers a one-screen test preview. It opens the same `/pos/display` listener
in a framed, resizable window centered inside the cashier display, so a developer or operator can
exercise the full item/payment/Dynamic-QR flow without connecting another monitor. Preview state is
process-local only: it does not change or persist the `off`/`auto`/`selected` display configuration,
never reopens at startup, and yields to the configured non-cashier display when one becomes
available. The customer and queue previews are independent and may remain open together for a
one-screen comparison; the queue preview is cascaded so both native title bars remain reachable.
The real managed customer display remains restricted to a display other than the cashier.

When a QR tender is selected, the customer display creates a new Dynamic PromptPay QR containing the
amount assigned to that tender. Its receiving authority still comes only from the exact static QR
issued by the bank/payment provider and stored on a configured PromptPay/QR account; a visible
PromptPay ID is never enough to synthesize the recipient. The parser verifies the base's PromptPay
merchant AID, Thai baht/country fields and CRC, requires it to be amount-free, and accepts either
initiation method 11 or 12 because some banks issue reusable account QRs marked as 12. It also
requires the embedded recipient to match the configured PromptPay ID. The renderer then changes
only the initiation method, adds Tag 54 with the two-decimal tender amount and recomputes
CRC-16/CCITT-FALSE. A failure shows no payment QR rather than falling back to a static one. Split
tender therefore encodes only the QR portion, not the whole bill. Because a POS tender currently
chooses a method, not an account, the first configured PromptPay/QR account with a valid base is the
deterministic display account.
The owner may choose a PNG, JPEG or WebP QR image in **Settings > Receiving accounts**. The browser
decodes it locally and stores only the bounded QR payload in the existing profile field; it does not
upload or retain the source image. The operator must use a reusable amount-free merchant QR issued
by the bank/provider; both provider initiation methods 11 and 12 are accepted. Settings derives and
verifies the recipient against the PromptPay ID;
the POS later turns that verified base into the per-bill Dynamic QR.
While an image is being decoded, the settings form is temporarily disabled so removing or editing
accounts cannot redirect a decode result to another row. A background refresh that replaces the row
also discards its pending decode result.
The checkout reference remains optional for QR sales. It is manual evidence only, not part of the
Dynamic QR or proof that funds arrived; the cashier explicitly confirms after checking the real bank
notification or account activity. This does not relax the external-reference requirement for card,
bank-transfer or wallet sales, or for pending non-cash refund settlement.

The display has four states: welcome, recent items, payment, and completed sale. The header uses the
tenant name, branch and uploaded shop logo from the authenticated POS session (REST and GraphQL).
Logo uploads decode the actual PNG/JPEG/WebP bytes before publishing, reject empty/corrupt/animated
images and inputs above 20 million pixels, and produce an orientation-correct PNG bounded to
1024 pixels per side with transparency retained. The upload remains admin-authenticated,
tenant-owned and public; existing URL logos are not rewritten.
The owner may also upload an optional welcome background. The server decodes it under the same
5 MB / 20-million-pixel bounds, rotates it, scales it within 2560×1440, and publishes a tenant-owned
WebP. It renders with a dark readability overlay only in the idle welcome phase; cart, payment, QR
and completion phases keep the solid background. A missing or failed image falls back to the existing
solid welcome screen and never blocks the register or customer display.
Welcome can show the configured business hours and website/social URL as a QR. These are shop profile
fields, not invented branch hours, a membership enrolment link or a LINE OA integration.

The latest three to eight lines are shown according to monitor height, with the newest highlighted
and a count of earlier lines. Restaurant publishing still includes only SENT items. Names are masked
before broadcasting; phone/email are not member labels. Existing server previews supply expected
points, while earned/balance points and change come from the completed sale. The completed view
groups the paid total, cash received, change, member status and tax-request QR into one summary band.
Membership is separate from the masked display name: a member whose name is hidden still gets a
generic member label and the server-reported points. Desktop freezes that presentation state with
the sale attempt, including retries, so loading receipt details does not briefly label a member as a
guest. Only an explicitly unlinked sale gets the general-customer/no-points message; a legacy
snapshot with no membership evidence does not infer guest status. On medium-width screens the
member/tax section moves below the payment/change row so the summary is not clipped.
Desktop also hides the payment QR while the latest benefits preview is pending or failed, or the
tender allocation no longer matches the displayed total. Expected points use the preview field;
earned points appear only after settlement.
A pending manual
discount or a price preview that does not match the current bill hides the payable total and payment
QR. Restaurant checkout reuses the cashier's rounded amount, not the unrounded preview. Locking the
cashier or moving to non-selling work clears the customer view. A new service-only bill takes
precedence over the previous receipt even when its retail cart is empty. A receipt
tax-request QR appears only when the current completed sale supplies its real purpose-bound URL;
it is labelled as a tax-invoice request, not an online receipt download.

The completed state clears ten seconds after the cashier received settlement success. This local
presentation timestamp is not a financial issue date. Repeated snapshots, workspace switching and
reopening the display cannot restart that timer; a different sale ID or new bill takes precedence
immediately. The display sends a local hello every two seconds
to recover late-opened cashier windows. After eight seconds without a valid snapshot, it hides the
cart, money, member and payment QR, keeping only public branding and a neutral waiting message.
This detects a lost cashier window, not internet connectivity or payment status.

Promotional carousels, wholesale nudges, enrolment/review QR codes and pharmacy-name preferences from
the design reference are not connected in this version. No mock offer, savings calculation, QR
expiry, VAT or points rule is substituted for missing authoritative data.

### Sending a receipt

Receipts previously left the shop on paper only, despite the mailer and LINE integration already
existing. `sendReceipt()` composes a copy and sends it by email or LINE.

**The figures come from the issued tax document, never from a fresh calculation.** The abbreviated
invoice stores its own base, VAT and exempt amounts (`7.88`); recomputing `total × 7/107` breaks the
moment a bill mixes VAT-exempt goods, and the customer would then hold evidence contradicting what the
shop filed. No document, no VAT block.

**A failed send never damages the sale.** The sale completed when the money was taken; a bounced email
is a failed copy, so the caller gets a result to display rather than an exception.

An address typed at the counter beats whatever is on the customer record — staff ask for an email out
loud all the time, and the bill may have no customer attached at all. That address is **not** written
back to the customer profile: typing an email to get one receipt is not consent to be stored.

LINE identities live in `bms_customer_identities` (`7.74`), not on `bms_customers`. Reading the wrong
table would tell customers who _have_ linked LINE that they have not, so there is a test pinning it.

## Sales commission (8.5)

The system already knew who sold each bill (`bms_orders.cashier_user_id` since `7.87`); what was
missing was a rate, so shops paying commission calculated it entirely outside the system.

`bms_commission_rules` stores rates **with an effective date**, and the report picks the rule in force
on the date of each bill. This is the whole design, and it exists to avoid one specific failure: with a
single current rate, the day a shop moves 2% to 3% every already-paid month silently restates. Staff
open the report, see figures that do not match the payslips they were given, and nobody can explain or
audit it. Changing a rate here means adding a row, not overwriting one, so history stays fixed without
storing commission amounts on order rows.

Specificity resolves product → category → default, each within the dates in force.

Two correctness rules the report enforces:

**Returned goods take their commission back.** Without that, "sell it, have the customer return it
tomorrow" farms commission — and it is among the hardest frauds to notice, because every individual
step looks correct. Voided bills earn nothing at all.

**Bill-level discounts are spread across lines.** Commission is computed per line, since rates depend
on product and category, so a bill with a large coupon would otherwise pay commission on money the
shop never received.

`commission.view` and `commission.manage` are separate: a team lead should be able to read their team's
figures without being able to raise their own rate. Both are seeded to Manager.

One trap worth recording, found by the test suite: `pg` returns a `DATE` as a `Date` at local midnight,
so `toISOString().slice(0, 10)` shifts every date back a day in UTC+7. The effective date is now cast to
text in SQL and never passed through a JS `Date`. A rate starting on the 1st would otherwise have been
applied from the previous month.

## Serial numbers (8.3)

Lots (`7.85`) answer _which batch did this come from_. Serials answer _who bought **this** unit, and
when_ — the question asked when someone arrives with a warranty claim and no receipt. A lot is a
group; a serial is a piece.

Set `serial_tracked` on a product and the counter must supply one serial per base unit before the sale
will go through: two boxes of ten is twenty serials, not two. Validation happens **before**
`createOrder`, so a short entry costs nothing — no stock reserved, no points deducted, no coupon
counted. Validating afterwards would mean unwinding all of it, which is the easier thing to get wrong.

Duplicates are refused across the whole bill (including two separate lines), and a serial already
marked `SOLD` is refused. The second matters more than it looks. Staff pick up the wrong box
regularly, and letting it through points the warranty history at the previous customer — a mistake
that only surfaces at the claim, when it is too late to reconstruct.

Serials are written inside the transaction that closes the sale, so a committed bill can never lack
them. The conflict write only transitions `RETURNED` back to `SOLD`; it cannot overwrite another
concurrent sale that won the same serial first.

**Serials are captured at the sale, not at goods-in.** A small shop is not going to scan fifty handsets
into the system when a delivery arrives, but it does pick up the box at the counter. The trade-off is
that the serial count and the stock count do not match until stock sells through, which is accurate to
how the shop actually works.

A full return frees the serials to be sold again (`RETURNED` → `SOLD` on the next sale), which is
ordinary for exchanges and second-hand goods. **A partial return does not**, because nothing records
which physical unit came back — serials are captured per line, not bound to individual pieces.
Guessing the first serial in the set would point the warranty history at the wrong unit, which is worse
than leaving it alone.

**Only the POS enforces this.** An online order cannot: at checkout nobody knows which unit will be
picked, and the packer does. Enforcing it there would block online sales of every tracked product.

## Returning goods with no receipt (8.2)

`7.91` handled returns against a bill and required an `orderId`, so a customer who lost the receipt
could not be served at all and there was no override. `bms_pos_blind_returns` adds the path.

This is the most direct fraud route a shop has — bring in goods that were never bought, walk out with
cash — so three controls apply at once: an approver with `pos.return.noreceipt` (seeded to Manager
only) enters their own PIN, a reason is mandatory, and the refund per unit **cannot exceed today's
shelf price**. Without that cap the amount is whatever someone types.

It is a separate table rather than a nullable `order_id` on `bms_pos_returns`. Every row in that table
resolves back to real prices, lots and payments; a receiptless return has nothing to resolve to. And
the five return-report queries in `reports.ts` all join through the order — making the column nullable
would mean complicating five correct queries to carry rows that mean something else.

**The cash goes out through `bms_pos_cash_movements`,** the same table ordinary drawer movements use.
Expected cash at close has exactly one formula, and a second source of cash leaving that does not feed
into it means every shift closes short by exactly the refunds with nobody able to explain the gap. The
drawer must also actually hold the money: a refund larger than the drawer is refused, because you
cannot hand over cash that is not there.

The return audit at `/admin/reports/pos-return-audit` counts these **separately** from ordinary
returns and raises a signal whenever there is even one. Folding them into the same number would bury
the loudest signal in the report under routine activity.

**No credit note is issued.** There is no source tax invoice to reference, so the row is internal
evidence for the accountant, not a tax document.

The counter still tries to recover the original bill first. In the Returns tab, a cashier can now
search by receipt number, order id, member number, customer phone, SKU/product text, or even by
scanning the product barcode itself. When a search query is present, POS widens the lookup across
the tenant's POS bills instead of only the current device's last few receipts, so "which register
sold this?" stops blocking the review. Opening the no-receipt flow also makes the scanner add the
returned item to the blind-return cart **and** search for matching historical bills at the same time;
only if none of those candidates is usable does the manager-approved blind return remain the final
path.

That wider lookup created two extra counter rules. First, a bill found from another POS device is
still useful evidence — the row now shows its real branch/register origin and can be reprinted —
but the return/exchange actions stay closed because `processPosReturn()` still binds receipt-based
returns to the original device. Second, the no-receipt flow must not share an active sale cart: if
the cashier leaves blind-return mode or decides to continue with a real receipt instead, POS now
forces an explicit discard of the blind-return draft before any sale/exchange/receipt-return action
can continue, so returned goods cannot be accidentally sold or parked as a normal bill.

## Blind close and no-sale (8.0)

Two internal controls the shift work in `7.97` left open.

### Blind close

`closePosShift()` always computed expected cash on the server, but the shift report added in `7.97`
would happily show it _before_ the count — so whoever counted the drawer could read the answer and
type it back, and variance was zero forever. A control that cannot be failed is not a control.

With `bms_store_profile.pos_blind_close` on (**the default**), `getPosShiftReport()` returns
`expectedCash: null` for a shift that is still open, with `expectedCashHidden: true` so the screen can
say _why_ the number is missing rather than looking broken. After the shift closes, everything shows.

It hides the number from everyone, managers included. A blind close with exceptions is not blind: a
number on a screen cannot be stopped from being repeated to the person doing the counting.

The obvious leak was closed with it. `recordCashMovement()` returned `drawerAfter` — the expected
total, exactly — so a cashier could pay ฿1 into the drawer and read the answer off the confirmation.
Under blind close that field and the `WOULD_OVERDRAW` amount both come back `null`. Over-withdrawal
is still refused; the refusal just stops naming the figure.

Facts that are not the answer stay visible: opening float, cash in, cash out, refunds. Without those
the report explains nothing.

**This changes behaviour for existing shops on upgrade** — the column defaults to `TRUE`. A shop that
wants the old behaviour turns it off at `/admin/pos-readiness` (tax settings card, permission
`tax.setting.manage`). The change applies at once, to shifts that are already open too.

`updateVatSettings()` writes the setting only when the caller sends `blindClose` as true or false.
Omitted or `null` keeps the stored value, and a shop with no profile row starts at `TRUE`. Until
2026-12-28 the page did not send the field and the service stored `FALSE`, so **every save of the tax
settings turned blind close off** without saying so. The fix does not change stored values: a shop at
`FALSE` may have lost the control that way, and its owner decides whether to turn it back on. In a
`tax.setting.update` audit row, `before.blindClose` true and `after.blindClose` false marks the save
that did it.

### No-sale

Opening the drawer to break a note for a customer is routine, and it cannot be forbidden: every till
drawer has a manual release underneath, so a system that refuses just moves the action somewhere with
no record at all. `bms_pos_no_sales` records each one with a mandatory reason, and the count appears
on the shift report — a spike in no-sales is one of the oldest signals in retail.

`pos.nosale` is seeded to Manager, Sales and Cashier. No approver, deliberately: requiring a
supervisor for every roll of coins is what pushes staff to the manual release. The control is the
record, not the gate.

The POS settings tab used to carry a bare "open drawer" button that fired the ESC/POS pulse with
nothing written down — the exact hole this feature exists to close. It now points at the shift tab,
where a reason and a PIN are required and the drawer opens as part of recording the event.

## Suspended shops

When a platform admin suspends a shop, its Kiosks stop taking orders at once and its registers cannot open a new
shift (`SHOP_SUSPENDED`, HTTP 409). A shift that is already open can still sell, refund, settle and close, so no bill
or offline sale is lost; it can therefore keep selling until somebody closes it. Retail Local is exempt, because it
runs on the shop's own server and nothing may stop its register.

## Shift report (X / Z)

`GET /api/pos/shift-report` returns the sheet a manager signs when taking cash from a cashier: net
sales, bill count, discounts, voids, returns, a breakdown by payment method and by cashier, drawer
movements, expected cash, counted cash, and variance. Reading it mid-shift is an X report; reading it
after close is a Z report — same code, and the only difference is whether the shift is closed.
The cashier PIN for this and the other person-gated `GET` routes (`/api/pos/ar`,
`/api/pos/store-credit`) travels in the `x-pos-cashier-pin` header; `?pin=` is ignored because query
strings reach proxy logs and browser history (2026-11-24).

It is reachable from the counter itself (`pos.shift.report`, seeded to Manager/Sales/Cashier) rather
than only from the back office, for the same reason opening a shift moved to the counter: needing a
second computer to close the till means it does not happen.

A closed shift reports the `expected_cash` **stored at close**, not a fresh calculation. Recomputing
would let a backdated data change make today's printout disagree with the paper signed yesterday.
The DB contract suite asserts that the report and `closePosShift()` produce the same expected cash;
two formulas drifting apart is exactly the failure that makes the signed sheet disagree with the till.

The counter can list recent shifts from the same register and download an XLSX detail workbook. The
summary remains the signed X/Z result; detail sheets expose bills and payment legs, drawer movements,
return/refund allocations, expenses, no-sales and credit activity without customer PII. An open
blind-close workbook still says the expected cash is hidden, so export is not a side door around counting.

Migration `9.32` separates event time from sale time. `bms_pos_returns.shift_id` is the shift that
physically accepted the goods and paid an immediate cash refund, while
`bms_pos_refund_allocations.completed_shift_id` records where an external refund was confirmed. Reports
and close checks prefer those fields and use the original order's shift only for legacy rows with no
event-shift evidence. Returning yesterday's receipt today therefore affects today's drawer and return
totals, not yesterday's already-signed Z report.

**There is one cash formula, `POS_SHIFT_CASH_SQL`, and every consumer reads it.** Expected cash is
asked for in five places — the guard that refuses to pay out more than the drawer holds, the close,
the X/Z sheet, the back-office shift overview, and the XLSX detail workbook. Three of them used to
key completed refunds on the _return's_ shift instead of the shift that actually handed over the
money, so the rule stated in the paragraph above held only for the two report surfaces. That matters
because the online line-cancellation path (`9.57`) always writes its allocation `PENDING`, **even when
the method is cash**, and a register confirms the payout later: `pr.shift_id` is null (no device took
the return) and `o.pos_shift_id` is null (an online bill has no shift), so the cash left the till while
the number that decides "what should be in this drawer" never moved. The till then counts short by
exactly the refund with nothing on any screen to explain it, and the workbook's own "ตรวจสอบยอด" sheet
stops adding up to the total printed beneath it. `closePosShift()` now calls
`drawerCashComponentsInTx()` rather than repeating the query, so the number a manager signs and the
number the register showed all shift are the same number by construction, not by coincidence.

**The report carries its own rounding line.** `bms_orders.total_amount` deliberately excludes the cash
rounding adjustment while `bms_payments.amount` includes it, so on a shop with `cash_rounding` enabled
"ยอดขายสุทธิ" and the payment-method breakdown printed directly beneath it cannot reconcile. The X/Z
sheet, the counter panel and the workbook now print `roundingTotal` between them.

**A device can only read its own shift's report.** `GET /api/pos/shift-report` passes the requesting
device's id into `getPosShiftReport()`, which returns nothing if the shift belongs to a different
device — knowing another register's shift UUID is not enough to read its numbers, even inside the
same store.

**Sales and bill count come straight from the order statuses that count as revenue.** The query
filters to `COMPLETED`/`RETURNED` orders with `voided_at IS NULL` directly, rather than summing every
order sharing the shift and subtracting voids afterward — a still-open deposit (`PENDING`) or a
cancelled bill sharing the shift id can no longer add itself into `salesTotal`/`billCount`.

**A split-payment refund counts once.** A return refunded partly in cash and partly to a card writes
two rows to `bms_pos_refund_allocations`. The return-count and refund-total queries read that table
through a subquery instead of joining it onto the per-return aggregate — joining multiplied both
numbers by the allocation count on any split refund.

For a bill paid through several methods, the return form lists the still-refundable amount for each
original method and requires the operator to choose which one is used first. The server never trusts
an amount chosen by the browser: it caps the allocation at the unrefunded amount of that original
payment and sends any excess through a fixed fallback order. Migration `9.31` records the preferred
method on `bms_pos_returns` so an idempotent replay with a different choice is a conflict. The bill
card displays every allocation together — cash marked completed immediately and card/QR/wallet
marked pending until its real external reference is confirmed — rather than hiding the completed
leg and making the pending method look like the whole refund.

## Counter screen layout

A till is typically 768px tall, so vertical space is the scarce axis. Work that happens a few times
a shift sits on a 68px icon rail down the left — sell, returns, shift, settings — and only the left
column of the screen changes with it. The totals, cash pad, and pay button stay on the right at all
times, because queues overlap: the first customer is still paying when the next one hands over a
bill to return. Below 768px wide the rail becomes a bottom bar.

The page itself never scrolls; each column scrolls inside its own box, so the pay button cannot be
pushed off screen by a long cart. Three things stay outside the rail on purpose: the "can't sell
yet" checklist, the cashier selector with the PIN field (memory-only, so it is needed again after
every reload), and the name of whoever is currently selling. Leaving the sell tab and coming back
returns focus to the scan box — a scanner typing into the wrong field is the worst failure this
screen has.

### Keyboard-wedge Scan Manager (`9.6`)

A Bluetooth HID scanner is still a keyboard to the browser. The POS therefore does not infer a
scanner merely from the focused field or from fast typing. Every register has one of two device
settings:

- `FOCUS` preserves the original scan box for unconfigured hardware. It is compatible, but the
  operator must keep the correct field focused.
- `PREFIX` is the production-safe mode. Program the physical scanner to send the configured prefix
  function key (`F1`–`F24`, normally `F9`) before its payload and the configured suffix (`Enter` or
  `Tab`, normally `Enter`) afterward. Printable prefix characters are rejected because ordinary
  typing could otherwise arm global capture.
  Once the prefix arrives, the page captures the whole payload before any member, PIN, payment,
  coupon, or free-text input can receive it. A malformed/timed-out frame is discarded through its
  suffix rather than allowing the tail to leak into the focused field.

Keyboard wedge, camera, and manual code entry enter one serial queue and are routed from explicit
screen state: Sell adds to the cart, product lookup reads without adding, Returns searches a receipt
(or adds a blind-return item when that workflow is explicitly open), and Receive adds to the
selected PO draft. Shift, Settings, sensitive overlays, busy writes, and an unresolved sale disable
scanning. The scan context shown in the header is the routing authority; DOM focus is not.

### Weighed-product labels (`9.41`)

A product configured as `WEIGHTED` with base unit `GRAM`, a five-digit scale item code, and an exact
inventory size can be sold from a prefix-`22` scale label. The cart retains the raw barcode and the
sale service parses it again at commit; browser-supplied `baseQty` is ignored. Different labels stay
on different cart keys, while scanning the exact same label twice increments that label count.

Prefix `21` labels embed a price rather than a weight and are refused. Deriving grams by dividing a
rounded label price by the current unit price would corrupt stock when price or rounding changes.
Configure the physical scale to print prefix `22` labels for BMS POS+.

For a gram-counted retail product with a published `10.136` rate, a Manager sets a VAT-inclusive
price per kilogram in **Weighed prices**. Publication requires the product's web/storefront/customer
AI sales surfaces to be off. The backend re-parses each label and computes satang with integer
arithmetic, rounding half up per physical label; the scanned `packPrice` is only a cashier preview.
The sale freezes rate revision, 1,000-gram basis, label quantities and rounding rule in the order
line. Receipt totals use frozen `line_amount`; a rounded per-gram display price is not money
authority. A rate change after a sale cannot reprice its return. The current pilot has no
per-meter cut workflow or hardware certification.

### Receiving a purchase order at the register (`9.6`)

The Receive tab is a thin POS workflow over the existing purchase service. A cashier selects an
`OPEN`/`PARTIAL` PO, scans items into a draft, reviews quantities plus optional lot/expiry fields,
and explicitly confirms once. Nothing moves during scanning. Confirmation re-verifies the cashier
PIN and `purchase.receive`, derives tenant and branch from the POS device, and calls
`receivePurchaseOrder()`; inventory, lot, movement, PO status, audit, and the POS retry receipt
commit together. The stable device idempotency key replays a committed result if the HTTP response
was lost instead of receiving the same goods twice.

## Tax settings

VAT registration, rate, VAT rounding method, document calendar era, abbreviated-invoice approval,
cash rounding and [blind close](#blind-close) live on the store profile row and are edited at
`/admin/pos-readiness` (permission `tax.setting.manage`, every change audited with before/after).
Apart from blind close, they apply to new bills only — an issued document keeps the rate and amounts
stored on its own row.

Every collection path currently charges the catalog amount as-is, so only **VAT-inclusive** catalog
prices are supported. Saving `priceIncludesVat = false` is rejected and that choice is disabled in
the form. A shop with a legacy false value gets a readiness blocker and must explicitly switch to
VAT included; the system does not rewrite the setting silently. Supporting VAT-exclusive prices
later requires adding VAT to every amount-collection path, not merely changing invoice arithmetic.

Cash rounding applies solely to bills paid entirely in cash. The rounded difference is its own line
on the bill and on the receipt; it is not a discount and does not change the VAT base. The counter
screen reads the same setting through `/api/pos/session` and charges the rounded amount, so the
amount it sends matches what the server computes — a mismatch would cancel the bill outright.

Back-office tax reporting has three accountant-facing XLSX/CSV exports. `/admin/tax-documents`
exports the sales-tax report and the goods/materials ledger; both include the operator identity and
tax ID. The goods/materials workbook includes the actual voucher-by-voucher receipt, issue and
running-balance ledger plus a reconciliation summary, and remains explicit that closing value uses
current cost rather than FIFO or average cost. `/admin/expenses` exports one input-VAT month at a
time from active tax invoices and supplier credit/debit notes, using the recorded `vat_claim_month` as the filing
period rather than the invoice or payment date. Export requires `report.view` plus the source-data permission (`tax.document.view` for sales
tax, `expense.view` for input VAT), and generated-file history/download/email repeat both permission
and branch-scope checks.

The sales-tax export also accepts only one tax month and expands the selection to that complete
month. Its workbook has one statutory sheet per establishment, including a zero-activity sheet,
with tax period, seller identity, establishment address/head-office or branch code, the buyer's
five-digit establishment code, and taxable-base/VAT totals. A separate internal-reconciliation
sheet retains document kind, exempt sales, references, counts and rounding without crowding the
statutory layout.

Selecting **all establishments** adds a grouped **seller establishment (our shop)** heading with
separate head-office and branch columns on every sales-tax row in XLSX/CSV and browser print.
The seller's code is text (`00000` for head office); only its matching column is filled. These
columns come from the row's seller location, never the buyer's branch code, which remains separate
and explicitly labelled buyer establishment. Per-establishment sheets/pages and totals remain
separate. Selecting one establishment keeps the compact original form; an all-establishment
selection still shows the new columns even when permissions allow only one branch.

The input-VAT workbook follows the same one-sheet-per-establishment form, including the buyer's
identity/address and head-office or branch marker, the supplier's five-digit establishment code,
grouped invoice headings, and pre-VAT/input-VAT totals. Its separate reconciliation sheet retains
the internal buyer location and gross amount.

As with sales tax, selecting **all establishments** adds our shop's head-office/branch columns
to every input-VAT row in XLSX/CSV and browser print, here grouped as **buyer establishment
(our shop)**. Supplier establishment remains a separate, explicitly labelled column. The shop's
codes come from the scoped buyer location, not the supplier; per-establishment pages/sheets and
totals remain separate, and choosing one establishment keeps the compact original form.

Migration `10.37` adds supplier credit/debit notes to `/admin/expenses`. Enter positive **difference**
amounts, original invoice reference(s), adjustment reason and received date. These are records of
received supplier documents, not an issuer for new notes or a refund/stock/WHT operation. Credit notes
subtract base/VAT; debit notes add them. Their tax period is the month received (not the ordinary
invoice's six-month deferred-claim window), per [Revenue Department P.80/2542 clause 5](https://www.rd.go.th/3574.html).
The same tax-ID, branch and VAT-registration checks apply. Active note identity is unique per tenant,
supplier tax ID/branch, kind and normalized document number; retries return the same evidence and
corrections still require `VOID` with a reason. Retain the original supplier document for accountant review.

Both tax pages offer **Print tax report**: `/api/bms/reports/tax-print` repeats source/report permissions
and branch scope, serves no-store HTML, and uses the same statutory rows as XLSX. The A4 landscape form
has seller tax-ID boxes, head-office/branch marker, repeated headings, page numbers per establishment,
per-page totals and a final establishment grand total. Browser fonts must support Thai; use 100% scale
and disable browser headers/footers. Oversized single rows fail visibly rather than clipping evidence.
Large monetary values use compact 7pt text only when needed, including page/grand totals; if a value
still cannot fit its own cell, printing is blocked with an XLSX fallback message instead of overlapping
the adjacent amount. This layout check does not change any amount or round away digits.
This does not enable the existing server-generated tax PDF option, which remains unavailable.

An authorised user can select an active abbreviated invoice on `/admin/tax-documents`, enter the
buyer identity and issue a full invoice with `tax.document.issue`. The service still owns the
decision: it accepts only a non-void COMPLETED order with no non-void POS return,
including a zero-value return or a return already backed by a credit note. It cancels the abbreviated
invoice (if any) and issues the full invoice atomically. The seller needs a checksum-valid tax ID
and address; the buyer needs a name and address, and a checksum-valid tax ID and branch for
VAT-registered buyers, independently of legal personality. An explicit `vatRegistered=false`
permits an optional tax ID and omits the branch. Unspecified registration preserves COMPANY/legacy
behaviour; an individual registered for VAT must supply the tax ID and branch. Issuance enforces the staff member's branch scope.

An active abbreviated or full invoice blocks back-office cancellation, return and payment refund,
even when credit notes cover its whole value. Use the POS return flow for its cashier, approval,
stock, refund and credit-note controls. No automatic back-office credit-note path is provided.
The guard locks the order before reading documents, serializing with concurrent full issuance.
Paid orders that are not yet completed cannot issue a full invoice. The issue action in the
exceptions list still calls the same eligibility-checked service.

Existing re-issued credit notes remain readable in reports without double-counting or moving
periods, but new partial-return-to-full conversions are refused. Cancelled full invoices cannot
be retrieved as printable originals or customer copies.

Every partial return of a full-invoice bill issues its own credit note, up to and including the last one. The note uses the net and VAT
split saved with the return, keeps the cash rounding on a line of its own, and the note that completes the bill takes exactly what is
left of each amount.

Printing: full invoices and credit notes (section 86/10: original invoice number/date, original
value, previously credited, correct value, difference, VAT of the difference, reason, returned lines
plus an adjustment line when the refund was re-priced) print from `/admin/tax-documents` with an
original/copy label chosen at print time (print counts are not tracked) and dates in the shop's
calendar era. The customer copy and the emailed PDF use the same identity and date rules. Seller identity is snapshotted on issue so a later profile edit
cannot rewrite history. In the sales-tax report the original abbreviated value stays in its daily
total and the replacing full invoice is a zero-value reference row. An unsent e-Tax queue row for a
superseded or voided document is marked `CANCELLED` inside the same transaction.

## Cloud receipt QR → full tax invoice request (10.38)

This is **Cloud-only and opt-in**, not an e-Tax delivery implementation. Apply migration
`10.38__bms_cloud_tax_invoice_requests.sql` and `10.39__bms_tax_request_submission_limits.sql`
before enabling these server environment variables:

```dotenv
BMS_DEPLOYMENT_MODE=cloud
BMS_TAX_REQUESTS_ENABLED=true
BMS_PUBLIC_ORIGIN=https://your-public-bms-origin.example
BMS_TAX_REQUEST_SECRET=<a-long-random-server-secret-shared-by-all-web-instances>
```

The origin must be public HTTPS (origin only, at most 150 characters). A dedicated secret is preferred;
if absent, the existing `BMS_CHECKOUT_SECRET`, `AUTH_SECRET`, or `JWT_SECRET` is used in that order.
With no secret/origin, the feature stays off without breaking a completed sale. `retail-local` always
disables generation **and** public/staff service execution, even if the flag is true. Keep the origin
and signing key stable: rotation invalidates previously printed request QR codes. Configure the reverse
proxy to replace client-supplied forwarding headers, and keep the existing shared Redis rate limiter
healthy. Never log request bodies or URL fragments for this page.

Eligible completed POS sales with an abbreviated tax document carry a signed request link. It appears
as QR on browser/desktop print previews, ESC/POS byte output, and native mobile receipt screens. Email
receipts include a PNG QR attachment and link; text-only LINE receipts include the same tappable link.
Deposits, unconfirmed Emergency Offline references, non-VAT receipts, voids and returned bills are not
invoice-claimable. Reprints use the same link; the server always rechecks eligibility when scanned.
Native manual Wi-Fi/LAN ESC/POS printing sends the server-backed receipt raster only after the
printer's online/cover/paper checks. Physical printers still need per-model QR scan verification before
rollout; USB, Bluetooth, AirPrint and IPP printer transports are not implemented.

The customer scans without signing in and selects Individual, Company or Foreigner. The form collects
buyer name, a checksum-valid Thai 13-digit tax ID (required for Company, optional for Individual and
Foreigner), address line 1 (required), line 2 (optional), province (required), required contact email,
and optional five-digit postcode and phone. Since `10.77`, a customer may also select the platform
province/district/subdistrict hierarchy; the server validates the hierarchy and freezes its Thai names
and postcode into the request and issued invoice. The legacy province field remains accepted during
rollout, and printing reads only the frozen buyer-address snapshot, never the current master rows.
Companies also enter a five-digit branch (`00000` for head
office); other types have no branch. Foreigners still need a Thai address online; the form directs
buyers with a foreign address to the shop. A passport number is never accepted as a tax ID. The server validates and composes the invoice address, retaining the separate fields and
email in the request/submission JSON snapshots for tracking, corrections and staff review. Legacy
single-address requests remain supported. New submissions and corrections require a valid contact
email on both the form and server, including single-address clients. Existing requests without email
remain readable and committed retries remain valid. Email is contact information only, not automatic delivery.
The customer explicitly submits. Staff review
the queue at `/admin/tax-documents` (`tax.document.view`, scoped to their allowed branches). The review
dialog shows the receipt/amount and exact buyer details; `tax.document.issue` plus explicit confirmation
can issue, ask for corrected information, or reject with a reason. Polling refreshes status every 15
seconds. Approval rechecks the sale and uses the existing full-invoice issuer in the **same** transaction
as request completion, including cancellation of the abbreviated document and its unsent e-Tax queue
row. Replacement preserves the original receipt's VAT amounts/rate, not current settings. Normal sales-tax
report replacement rules continue to apply; this creates neither another sale nor another payment.

One receipt has one request. Retries with the same independently generated browser secret recover the
same request; a different bearer cannot overwrite it. After submission, the customer must save the
**private tracking link** (copy button). The printed receipt QR is request-only and cannot reveal an
existing buyer or invoice. Tracking uses a separate 256-bit secret whose hash alone is stored; tokens
travel in fragments and POST bodies, not URL queries. The original browser tab can recover a lost
response from session storage. Closing that tab without saving the private link requires contacting
the shop. Treat the tracking link as confidential: anyone possessing it can read the buyer details.
There is no email/OTP identity verification, public reset, or automatic issuance.
With migration `10.58`, staff can confirm an email of the issued PDF copy in the review dialog.
The checkbox defaults on for a valid buyer email; the exact recipient is displayed and checked again
server-side against the reviewed request. `tax.document.issue` and the request's allowed branch are
required for both issuance and sending. An issued request also offers reviewed send/resend, with a
stable action key and latest-email guard so duplicate clicks do not enqueue another message.
The invoice and initial email job commit together. Delivery uses the existing mail provider only after
commit and includes an embedded Thai font, selected in the PDFKit constructor so bundled server code
does not try to load a missing default Helvetica AFM file. The admin list shows a safe failure reason
(PDF generation, pre-send verification, provider rejection, uncertain delivery or cancellation),
never raw provider errors or credentials. The tenant-scoped outbox stores the issued invoice view,
recipient and attempt status; it never sends a tracking bearer link. Provider acceptance is not proof
of inbox delivery. A failed email does not undo issuance. Uncertain or interrupted attempts require
explicit manual retry, with a duplicate-delivery warning. Cancellation is checked at enqueue, claim,
and again after PDF rendering, before the provider call. An expired/recovered claim cannot start a
send, and a late provider result never overwrites or misreports its recovered status. Cancellation
after the provider call starts cannot recall an email already in flight.
The normal response attempts delivery immediately; the guarded `tax-invoice-requests/send-pending`
endpoint recovers queued jobs through the existing 15-minute scheduler (enable one scheduler only).
The PDF is a copy, not an e-Tax submission. Apply migration `10.58` before deploying these readers.
Staff must verify the purchase and buyer before confirming, especially for disputed/lost receipts.

Self-service submission and corrections close exactly **168 hours (7 days) after the abbreviated
receipt was issued in the successful sale transaction**, not after scanning or reprinting. The deadline
is frozen on the request and checked against the database clock after locking; equality is expired.
Each receipt permits **3 successful submissions total: initial + 2 corrections**. Staff actions, invalid
input, viewing/tracking and printing copies do not count. An identical retry with the same reviewed
version replays its committed submission even after exhaustion, expiry or issuance; a different payload
with that version is a conflict. Independent tabs cannot race past the per-receipt limit. All accepted
buyer snapshots are append-only in `bms_tax_request_submissions`; the `version` is not the usage counter.
Migration 10.39 derives existing usage from the recorded revision audits (capped at 3) and marks the
only known current buyer snapshot as legacy rather than fabricating earlier buyer details.
Staff can still approve a request submitted in time after the deadline or after all three submissions
are used; requesting more information does not reset either limit. Customers needing further changes
contact the shop. Private tracking retains its independent 180-day expiry from request creation,
so the seven-day submission cutoff does not remove issued copies. These are technical access windows,
**not legal claim or retention limits**. An expired/rejected request is not silently deleted or reopened.
Pending/needs-info buyer edits also use a version check so staff approval cannot be overwritten.
Issued buyer details are immutable; corrections follow the existing staff document workflow. Tracking
stops exposing a cancelled invoice. Customer printouts are clearly marked **copies, not e-Tax Invoice**;
the shop supplies the original through its established process. Enabling this flag does not enable the
separately gated e-Tax provider/signing queue. Have the accountant approve that original-delivery process
and the shop's privacy/retention policy before enabling customer access.

Verification: `npm run test:pure -- cloud-tax-request`, and the guarded DB runner's
`db cloud-tax-request` filter against a disposable local schema with migrations 10.38 and 10.39. Never run DB
contracts against customer/production data.

## Product VAT category

`7.88` added `bms_products.vat_category` (`V` taxable / `N` exempt / `UNKNOWN`) defaulting to
`UNKNOWN`, and four places read it: the order line snapshot, the tax invoice's taxable/exempt split,
the e-Tax XML, and the go-live blocker on `/admin/pos-readiness`. Nothing wrote it. `upsertProduct()`
listed thirteen columns and this was not one of them, there was no mutation and no form field, so a
VAT-registered shop hit _"สินค้าที่เปิดขายยังไม่ระบุประเภท VAT N รายการ"_ with no way to clear it
short of hand-written SQL.

It is now editable per product on `/admin/products`, and settable in one shot from
`/admin/pos-readiness` when any active product is still unset.

Three rules the write path enforces:

- **Omitting the field keeps the stored value.** The upsert uses
  `COALESCE($14, bms_products.vat_category)` rather than `EXCLUDED`, because bulk import and any
  caller that predates the field would otherwise reset every product to `UNKNOWN` on the next save —
  wiping a shop's tax classification silently. An unrecognised value is treated as _not supplied_
  for the same reason, rather than throwing and failing a whole import over one bad cell.
- **A new product is `UNKNOWN`, never guessed.** Defaulting to `V` would be right most of the time
  and wrong invisibly the rest, on a field that ends up on filed tax documents.
- **The bulk setter touches only `UNKNOWN` rows**, and only active ones by default. A shop that has
  already separated `V` from `N` correctly must not lose that to one button press.
- **A failed POS settlement can recover after an `UNKNOWN` category is corrected.** The first
  payment attempt may already have committed its reserved `PENDING` order before abbreviated-invoice
  issuance detects the missing category. Retrying must reuse that order to preserve idempotency, so
  settlement fills only its still-`UNKNOWN` item snapshots from the current product `V`/`N` values
  inside the payment/stock/tax transaction. Existing `V`/`N` snapshots and issued documents are
  never rewritten.
- **Desktop and native checkout retain a pending sale's entire request.** `PAYMENT_FAILED` and
  `SERVER_ERROR`, a missing result, or an incomplete success do not create a fresh idempotency key.
  Retrying skips new-basket pricing/benefit previews and reuses the original products, coupon,
  points and tender. A subsequent permission denial cannot erase an earlier pending attempt.
  Fresh definitive rejections (for example invalid coupon or payment mismatch) still allow correction.
  The native screen holds the operator on a read-only retry view; eligible cash recovery keeps its
  durable staged row. Explicit business failures require manual retry rather than automatic tender.
  Successful settlement clears the attempt even if refreshing the sales list fails afterward.
- **Connection health and sale outcome are separate.** Business rejections and GraphQL error
  responses show their own messages. Only transport failure, timeout or HTTP service unavailability
  changes API health to offline; local validation/storage errors do not change it. An incomplete
  response can leave payment uncertain while the server remains reachable.

The bulk mutation requires `tax.setting.manage`, not `product.edit`: classifying the whole shop's
goods for tax is not the same decision as editing a product's name or price.

## e-Tax submission queue

Migration `10.79` moves document-code, VAT-rate, and buyer-type references into effective-dated
global master tables. Queue XML resolves its compatibility code using the document's `issue_date`,
never the worker's current date. This preserves historical output when a future code version is
added. The VAT row is a readiness advisory only and never feeds `vat.ts` or changes bill amounts.
The initial XML mapping intentionally preserves the existing BETA byte contract; it is not proof of
XSD conformance or readiness for real submission.

Issuing a tax document at the counter never talks to the Revenue Department by itself — it only
writes the local document row described above. Submitting that document as e-Tax XML is a separate
background queue (`bms_etax_submissions`, migration `7.94`), gated off by default via
`ETAX_ENABLED`/`bms_store_profile.etax_enabled`. When enabled, `processEtaxQueue()` drives each
submission through `PENDING → BUILT → SIGNED → SENT → ACCEPTED/REJECTED/FAILED` with bounded
retry/backoff; `POST /api/bms/jobs/etax` runs one pass. That route authenticates with
`x-cron-secret`/`BMS_CRON_SECRET` like the other cron routes (see
[api.md](../architecture/api.md)) and records into `bms_job_runs` for
`/admin/operations-schedule`. Until a real signing/submission provider is wired up
and verified, leave `ETAX_ENABLED` off and rely on locally generated documents plus the accountant's
own filing process.

## Receipt preview

The preview dialog is one card: a header stating the outcome (document number, amount, payment
method, change), the receipt paper, and the action bar. `Enter` prints, `Esc` closes, and the cash
drawer button appears only when an ESC/POS printer is connected over WebUSB — the browser print
dialog cannot open a drawer.

Paper content for a VAT-registered tenant carries the shop's tax id, the split between net amount,
VAT, VAT-exempt goods, and cash rounding, and a Code 39 barcode of the document number for scanning
the bill back at return time. Those tax figures are read from the abbreviated tax document that was
issued with the sale; the browser never derives them from the bill total, because a bill mixing
exempt goods would then print numbers that disagree with the filed document. Return and exchange
slips omit the VAT block — a credit note is a separate document.

The shop tax id comes from the store profile (`/admin/settings`); leaving it blank prints a receipt
without the `TAX#` line, which is not a valid abbreviated tax invoice.

### Line prices on a reprint (9.22)

Desktop checkout previews each retail line's shelf amount, wholesale/promotion saving, and
post-promotion amount using the shared cart pricing preview. Cross-SKU gifts are labelled with
the awarded base-unit quantity (partially free lines retain their paid remainder). These line
amounts reconcile to the product subtotal; member/coupon/points discounts and cash rounding
remain separate bill-level rows. Settlement still rechecks prices on the server.
The cash field follows the current payable automatically until the cashier enters a received
amount or selects a banknote amount. That explicit amount is preserved on repricing, even if it
becomes insufficient; **พอดี** opts back into automatic exact cash. Split allocations and pending
or unknown settlement attempts are never automatically rewritten.
Changing a split row's method to cash starts a new automatic tender; changing its allocation
then follows that amount until the cashier explicitly enters cash. Removing the other row restores
the single-payment automatic total. After an explicitly refused settlement, reconcile any payable
change received while locked; an unknown result keeps the original retry payload and tender frozen.
Native checkout uses the same per-row cash-default helper: editing a QR reference does not mark
cash as manually received, and collapsing a split rechecks the remaining single allocation.
A restaurant/board-game preview refresh is not a new bill and must not reset cash or split rows.
Only switching bill identity resets those rows. A changed-price preflight keeps explicit cash for
review; insufficient cash still blocks confirmation. Deposit allocations remain separate from the
full-sale automatic total.

A line prints at its **shelf price**, and any wholesale step or promotion appears as its own
`ส่วนลดราคาส่ง/โปรโมชั่น` line, so the printed lines always add up to the net total the customer
paid. That price is snapshotted onto the order line at sale time (`bms_order_items.receipt_unit_price`),
separately from `unit_price`, which is the effective price the order arithmetic uses.
Cross-SKU gift notes use the saved product name and exact size and explicitly say that the gift
value is already deducted below. They never add another free-item line or deduct the gift twice.
For example, shelf lines totalling 11,017 with a 1,458 gift discount produce a 9,559 receipt.
A recorded cash tender of 12,354 produces change of 2,795; reprinting preserves that payment
evidence even after a client-side tender-default bug is fixed. Never replace a historical tender
with today's basket/default amount or infer what cash was physically handed over.

Migration `10.13` adds `line_amount` as the exact monetary result of that arithmetic. A promotion
such as 3 for 100 cannot be represented by `qty × NUMERIC(12,2) unit_price` without losing a satang,
so the promotion is allocated back to order lines in whole satang and the final line receives any
remainder. VAT, returns, commission and financial reports use `line_amount`; `unit_price` remains a
rounded per-unit reference, while `receipt_unit_price` still prints the shelf price and the receipt's
explicit promotion/wholesale discount reconciles it to the net sale.

The two columns exist because they answer different questions, and collapsing them breaks one of the
answers. Reprinting from `unit_price` alone makes a 1,000 size sold under a 10% step reprint as 900 —
indistinguishable from someone having edited the product price after the sale. Storing only the
charged price instead removes the discount from the paper entirely, so the customer can no longer see
what they saved. Keeping both means a reprint months later reproduces the original paper exactly,
without reading any current product record.

Rows created before `9.22` were backfilled once from the best evidence available at migration time
(pack price → per-size base pack → shared base pack → product price → the historical `unit_price`).
Those legacy values are a reconstruction, not a snapshot; the shelf price at the moment of an old
sale was never recorded anywhere.

### A sale receipt is never rewritten by a later return

Returning goods does not reduce the quantities or the total on the original sale receipt. That
document is the abbreviated tax invoice that was issued and filed; the return produces its own credit
note. What the counter gets instead is disclosure, so a full-value reprint is never mistaken for a
return that failed to record:

- the recent-sales row shows `ยอดขายเดิม` with the returned and remaining amounts beside it, and its
  button reads **ดูใบขายเดิม** rather than `ดู/พิมพ์`
- the preview dialog puts a notice above the paper: this is the original sale, the printed total is
  still the amount charged at the time, followed by the returned and remaining totals (and any refund
  still awaiting cash settlement)
- the returned-sales row offers **ดูใบรับคืนล่าสุด**, while `BillHistoryPanel` lists the sale and
  every return in the order they happened and can reopen the slip for each individual return
- a return slip labels its item amounts as the actual refunded value after allocating the original
  bill's discounts; it does not present that amount as a new shelf price, and it never carries the
  original sale's tendered cash, change, or cash-rounding line
- the slip labels the separately issued credit-note number, but its barcode contains the original
  sale document number so scanning it returns to the searchable bill rather than a CN number that the
  receipt search does not treat as sale authority

### Partial returns recheck quantity pricing (9.23)

The immutable original receipt does not mean the customer keeps a wholesale price after returning
below its minimum. Every partial return rebuilds the retained basket with the wholesale tiers and
promotion snapshotted at sale time. For example, five units at a 90 wholesale price cost 450; returning
one leaves four units at the 100 shelf price, so the refund is 50 and the retained balance is 400 — not
a 90 refund that leaves the four retained units at wholesale price.

Sale-time rules are used deliberately. Reading today's product rules would let a later admin edit
change the refund on an old receipt. Order-level member/coupon/points/manual discounts keep their
original proportional treatment; only quantity pricing is re-evaluated. The return row stores both
the pricing adjustment and the net balance afterward, and Bill history discloses them. If repricing
would make the requested return require collecting additional money instead of paying a refund, the
refund-only flow is refused rather than silently accepting goods with an unexplained zero payout.

Rows created before `9.23` do not contain a provable sale-time rule set. They deliberately keep the
old proportional-refund behavior: a migration-time reconstruction is useful evidence for support,
but is never trusted to alter a legacy customer's real refund. New rows carry `source: "SALE"` in
their pricing snapshot and are the only rows eligible for retained-basket repricing.

### Cross-SKU gifts (10.41)

`/admin/promotions` supports `BUY_A_GET_B`: choose one purchase SKU/active catalog variant,
one different gift SKU/variant, purchase quantity, gift quantity, branch scope and dates.
It repeats for every qualifying set. The gift must be present as a real basket line; the
Desktop/browser counter offers an explicit add-gift action, never silently hands out stock.
Excess gifts are charged at shelf price. The server computes and persists exact `line_amount`
and moves gift stock through the ordinary sale/FEFO/tax transaction.

Initial scope is RETAIL_POS with direct stocked goods. Pharmacy-policy products, bundles,
recipes, serials and weighted goods are excluded. Named packs and modifier lines do not qualify
and retain their normal prices even alongside qualifying loose units. Restaurant/online ordering does not apply this promotion. The selected
variants use shelf prices, not wholesale tiers; other variants retain normal pricing.
Overlapping active product promotions involving either SKU in an overlapping branch scope
are rejected, including store-wide/branch overrides and chained gifts. Order-level benefits
still use their existing rules. Stop an overlapping promotion before replacing its scope.

Both participating variants save the rule and awarded quantity in `pricing_snapshot.crossSkuGifts`.
Returns use that frozen evidence even if the promotion changes or stops. A purchase return must
include any gift quantity that loses eligibility (`GIFT_RETURN_REQUIRED`); returning a free gift
alone refunds zero. Paid extra units of the gift SKU remain refundable. Refund allocation never
uses the average paid/free B price as credit-note weight: it uses value no longer retained.
A paid B already refunded on an earlier return cannot substitute for a free gift on a later
purchase return; return the remaining gift if losing eligibility would increase its retained price.
Cross-branch returns use the same rule
and require the existing second-person approval; returned stock belongs to the receiving branch.
This requires branches in the same tenant/database, not separate Retail Local installations.
Return requests lock their tenant-scoped idempotency key before checking for a replay, so
concurrent retries return the original result instead of reaching the unique constraint.

Apply migration `10.41` and update native clients before enabling the promotion. During a staged
rollout, legacy promotion reads/writes and sales continue without the new columns; creating a
cross-SKU promotion refuses with an explicit migration-required error. Older native clients do not understand the new preview metadata; server payment
validation still refuses a mismatched total. Electron loads the Web POS and owns no pricing logic.
Regression coverage: `cross-sku-promotion.test.mts`, `cross-sku-promotion-db-contract.test.mts`
(disposable `bms_gift_test_*` database only), and `cross-sku-promotion-browser-smoke.mjs`.

### Cross-branch and cross-channel returns (9.34)

With a search term, the Returns tab searches completed bills across the tenant rather than only the
current POS device. POS, web, and direct social-channel bills may be received at the counter;
Lazada/Shopee remain marketplace-managed and are shown only to point the operator to the correct
workflow. A bill from another register in the same branch is an ordinary receipt return. A bill from
another branch requires a distinct second person's PIN and `pos.return.cross_branch`.

The sale branch and receiving branch are never collapsed into one value. `bms_orders.location_id`
and `bms_pos_returns.sale_location_id` retain where the goods were sold, while
`bms_pos_returns.return_location_id` is derived from the authenticated register and its open shift.
Sellable stock and the `RETURN` movement go to the receiving branch. Cash is paid from that branch's
current shift, but the credit note continues to reference the immutable original sale document.

For lot-tracked goods, `bms_pos_return_item_lots.lot_id` remains the source lot used by the sale and
`restock_lot_id` identifies the receiving branch's lot row. The destination copies the original lot
number, expiry, receipt provenance, supplier and unit cost; an existing destination lot with a
different expiry is rejected rather than overwritten. Bundle returns restore the component rows
from `bms_order_stock_lines`, not the bundle parent SKU. A full serial-tracked return moves the serial
to the receiving branch. Partial cross-branch serial returns are deliberately refused until the
counter captures the exact serial being handed back.

This is a customer return, not a stock transfer: branch A is not incremented when branch B accepts
the item. If operations later want the item back at A, create the ordinary two-step B → A transfer.

### Clinical evidence for a pharmacy case (9.25)

Once a bill has been sent to the pharmacist queue, the counter can attach what makes the hand-over
defensible: a photo or PDF of the prescription, the prescriber's reference number, or a note of what
was advised. Attaching is never required — the pharmacist decides whether a case needs it, and no
policy blocks a sale for lacking it.

The register writes but cannot read. `/api/pos/pharmacy-evidence` takes the device token plus the
cashier's PIN and `pos.sell`, and answers with an id only, so a cashier can capture the prescription
a customer hands over without being able to browse anyone else's. Reading and deleting need
`pharmacy.evidence.read` / `pharmacy.evidence.manage`, seeded to Pharmacist alone (Administrator
holds every permission as a super-role) — a manager who can read the case still cannot open the
prescription image. Details, including why images never travel through `/api/files/[id]`, are in
[the pharmacy README](../../apps/web/lib/bms/pharmacy/README.md).

### The pharmacist authorises at the register (9.29)

A pharmacy counter does not queue every restricted item for a remote review. The pharmacist
is standing there, so the register asks for that pharmacist's PIN and the sale continues.

When a sale is refused by a pharmacy policy, the sell tab now offers the PIN panel beside
the existing "send the case to the pharmacist" button: pick the pharmacist (only users
recorded as licensed appear), enter their PIN — the cashier's own PIN counts when the
cashier is the pharmacist — optionally type what was advised or the prescription's number,
then press Pay again. The authorisation belongs to that bill only; clearing the cart or
finishing the sale drops it, and the PIN is never written to browser storage.

It clears an unreviewed product policy, a short safety check, a pharmacist-approval item, an
online-prohibited item, and a prescription item. (A prescription item can also go the other
route — the pharmacist queue accepts a case raised **from a register**, so a shop whose
pharmacist is in the back is not stuck. Neither route sells a prescription item over the
internet: that is a counter act only.) It does not clear a product's per-sale quantity cap —
that number is the shop's own setting, so exceeding it means editing the policy, not pressing a
key at the counter.

Every authorisation writes a row naming the pharmacist, the item, the quantity, and the policy
that was cleared, in the same transaction as the bill, plus an audit entry. **บันทึกการจ่ายยาที่
เคาน์เตอร์** at the bottom of `/admin/pharmacy-queue` reads those rows back (pharmacist, cashier,
bill code, receipt number, policy released) for anyone with `pharmacy.audit.read`. The pharmacist
is also recorded as the shift's pharmacist when none was recorded at open. If the bill had already
been sent to the queue, that case is closed in the same transaction as the sale — an open case
could otherwise be approved afterwards and become a second spendable approval for goods that
already left the shop.

A bill parked mid-authorisation behaves like one parked mid-discount: the PIN is not stored, so
recovering it asks the pharmacist to authorise again (deposits included — the previous version let
a recovered deposit fail with "PIN required" and then discarded its idempotency key, which is how
the same deposit could be taken twice).

Two switches at `/admin/pos-readiness` control the behaviour: whether counter authorisation is
allowed at all (on by default), and whether an incomplete policy review blocks opening a till (off
by default now — an unreviewed product asks for a PIN instead of stopping the queue). Details are
in [the pharmacy README](../../apps/web/lib/bms/pharmacy/README.md).

## Selling on credit / accounts receivable (9.30)

Before this, no payment method meant _"no money yet"_. A shop whose regulars open a tab and settle at
month end — wholesalers, builders' merchants, anyone supplying the restaurants on their street — could
not use this POS at all. Not inconveniently: at all.

**Credit is the mirror image of a deposit, not a variant of it.**

|                 | Deposit (9.0)               | Credit sale (9.30)                               |
| --------------- | --------------------------- | ------------------------------------------------ |
| Goods           | reserved, still in the shop | **delivered, deducted from stock**               |
| Order           | stays `PENDING`             | completes in full — lots, tax invoice, points    |
| Money           | partly collected up front   | **not collected at all yet**                     |
| What it creates | a reservation to chase      | a **receivable** — an asset on the balance sheet |

### Why credit is a payment method and not an unpaid bill

The rule that payment rows must equal the bill exactly is what stops money collected from diverging
from what the system computed, and it **is not relaxed**. Making the unpaid remainder a payment row
(`bms_payments.method = 'CREDIT'`) means the entire completion path is reused untouched — including
the return path, which already allocates refunds back against _the payment rows that paid_. Returning
a credit sale therefore reduces the debt on its own, with no new code deciding what a refund means.

Modelling it as an unpaid order instead would have required a second return path, a second void path
and a second tax-document rule, each tested half as much as the one that already works.

It also makes **part cash, part on account** fall out for free, which is how these shops actually
trade.

### The two numbers that must never mix

- **`CREDIT` is not cash.** `drawerExpectedInTx()` filters `method = 'CASH'`, so credit is excluded
  structurally rather than by remembering to exclude it — the same guarantee `STORE_CREDIT` gets.
  A pure contract test reads that function and fails if any non-cash method appears in it, because
  the failure it prevents is silent: bills stay correct, money stays correct, and every till that
  sells on credit simply counts short by the day's credit total.
- **Cash collected later belongs to the shift that collected it**, not the shift that sold. It is
  written to `bms_pos_cash_movements` (direction `IN`) inside the receipt transaction, so it enters
  the one drawer formula that already exists. Writing it to the original order's `bms_payments`
  would post the money into a shift that closed days ago.

### Credit limit

`bms_ar_accounts` holds a limit, terms in days, and a status (`ACTIVE` / `ON_HOLD` / `CLOSED`). A
new account starts at limit 0 — opening an account is not the same as granting credit.

The limit is checked twice by **one function** (`evaluateArCharge`, in a dependency-free module so it
is tested without a database): once before the order is created, so a refusal costs no reserved
stock, and again inside the transaction that deducts stock, under `SELECT … FOR UPDATE` on the
account row, because two registers can sell to the same customer at the same time. Two formulas
deciding the same thing drift, and the screen would start promising sales the server refuses.

`ON_HOLD` blocks new credit but still accepts payment — suspending an account means _stop lending_,
not _stop collecting_. `CLOSED` requires a zero balance; closing an account that still owes money is
how a debt disappears from the report while the money is still outstanding.

### Who may sell on credit

`ar.sell` is seeded to Manager and Sales, **not Cashier**. A cashier without it can still ring a
credit sale if someone holding `ar.sell` enters their PIN — the 9.29 shape, not the manual-discount
shape: **the approver may be the seller.** A wholesaler writing ten tabs a day cannot fetch a second
person for each one; forcing it means the shop routes around its own system. What is recorded is who
decided, which survives either way.

### Collecting

One receipt (`bms_ar_receipts`) settles oldest-due-first across as many invoices as it covers. Aging
is the only tool that says _which_ debt is stale, and it cannot answer that if payments just decrement
a single running balance.

- **Overpayment is refused, not absorbed.** Money handed over above the outstanding total at a
  counter is almost always a typo. A customer genuinely paying ahead has a deposit (9.0) or store
  credit (8.9), both of which already have a path.
- **Cash requires an open shift** on the authenticating register; the shift and branch come from the
  device, never from the request body.
- Receipts carry a client idempotency key. A retry after a lost response replays the original
  allocation instead of taking the money twice. The key is serialized tenant-wide before any
  account/shift state is touched and is bound to a hash of the normalized request; reusing it with
  a different account, amount, method or context is a conflict, never a replay of unrelated money.

### Returns, voids and write-offs

A return of a credit sale allocates against the `CREDIT` payment row and is marked `COMPLETED`
immediately: reducing a debt has no external leg to confirm, and leaving it `PENDING` would block the
shift from closing on a refund with no money to refund. The debt reduction is keyed by
`pos_return_id`, not `order_id`, so partial returns each reduce their own share — the 8.9 lesson.
If the invoice had already been paid, that reduction becomes a customer credit. Under the same
account lock the ledger moves that credit to the oldest open invoice, or leaves the unused remainder
negative until a later credit sale can consume it. The transfer nets to zero at account level; it
exists so aging cannot show an open debt while the same account says the shop owes the customer.

Voiding a credit sale runs the same machinery and closes the invoice as `VOID`.

`ar.writeoff` is separate from `ar.manage` because writing off is destroying an asset, not
configuring one. The invoice stays in the system as `WRITTEN_OFF` with the ledger row naming who
wrote it off and why. A debt that simply vanishes from the report is where embezzlement hides.

### Numbers for the accountant

`getArOutstanding()` returns the outstanding total, the overdue total, and the aging buckets. This is
an **asset**, the opposite side of the balance sheet from loyalty points and store credit, both of
which are liabilities. `balanceMismatchCount` must always be 0; anything else means a write path
stopped recomputing the cached balance from the ledger, and the figures must not be filed until it is
fixed. The counter's shift report also carries the shift's credit sales and collections separately,
so the manager counting the till can see how much of the day's takings has not arrived yet.

### Not built here

No statements or dunning letters, no interest or late fees, no per-customer payment schedules beyond
a single due date per invoice, and no credit-limit approval workflow — a manager sets the number.

## Failure and retry behavior

- A read-only refresh (`GET`/`HEAD`) that receives a proxy/network failure reports that current data
  could not be loaded and asks the operator to refresh. It must not claim that a bill may have been
  written. A mutating request that loses a `502`/`503`/`504` response remains an unknown outcome:
  refresh authoritative state first and never invite an immediate retry with a fresh key.
- Every sale has a UUID idempotency key. A lost response or network interruption leaves a recovery
  record in browser storage; pressing Pay again reuses the same key and cannot create a second bill.
- A `PENDING` or `PAID` sale can resume its settlement transaction. A completed key replays the
  original result. Keys tied to cancelled/returned terminal states cannot be reused as a new sale.
- Returns also require an idempotency key based on the receipt and cumulative returned quantities.
- This is not a general offline POS. Native POS may queue only a plain retail sale paid entirely in
  cash, with no member, points, coupon, manual discount, serial/weighted/modifier item, pharmacy
  approval, credit, deposit, restaurant check, or board-game billing group. The signed-in scan
  supplies a server-derived offline eligibility flag; a missing flag fails closed. At sync the
  server rechecks the product's current stock policy and bundle/serial status: only ordinary
  DIRECT and PACK products are accepted. RECIPE, WEIGHTED, BUNDLE, SERIALIZED and NON_STOCK
  products require an online sale even when entered by SKU rather than a special barcode.
  The encrypted device
  queue stores no PIN, recovers by the original idempotency key before retrying, flushes serially
  under the original cashier while that device shift remains open,
  and blocks shift close while unresolved. A rejected sync remains visible for review and can be
  retried with the same key after its stock or pricing cause is corrected. Mobile exposes these
  states in a full-screen device-local Sync Center; accepted-cash rows cannot be discarded there.
  Interrupted `STAGED`/`SYNCING` rows restart as unknown outcomes so recovery runs before replay, and
  a versioned integrity fingerprint binds the encrypted request to its device, branch, shift,
  cashier, tender time and amount. Unknown queue formats and failed Keychain writes fail closed.
  Mobile and server both reject pharmacy, restaurant, and board-game archetypes; the server also
  rejects a tender time from before the current shift so an externally closed shift cannot silently
  move accepted cash into the next one. Pairing replacement and unpair both fail closed while any
  accepted-cash row remains. Recovery can confirm a committed result without an open shift, while an
  unsold row stops for manager review instead of replaying into another shift. Product snapshots
  resolved during the signed-in session remain available in memory for repeated eligible outage
  sales. The pending reference is not a receipt or tax document.
  Scan, settlement and recovery requests have a bounded client wait;
  a timeout is an unknown outcome and therefore keeps the same key for recovery. Device unpairing or
  pairing replacement is refused while its encrypted queue contains incompatible accepted cash. Once committed, recent-sale views
  on both native and web POS identify the bill as an offline tender that has synced;
  payment, stock, audit and tax still commit only in the normal server transaction. Every other
  search, sale, return, settlement, and shift action requires BMS POS+ and PostgreSQL to be reachable.

## Go-live checklist

For a dedicated POS runtime, apply the device-token index migration `10.187` and follow the
[runtime rollout checklist](../architecture/pos-runtime-readiness.md#activation-checklist).

Treat every line below as a blocker unless explicitly marked as a warning:

- Apply migrations through `9.10__bms_pos_petty_cash_wallet_hardening.sql` on the target database
  (includes `7.92` cashier-only accounts, `7.93` per-size packs, `7.94` e-Tax submissions,
  `7.96` membership/tiers/points + `bms_order_discounts`, `7.97` parked bills + drawer
  movements + void, `7.98` branch transfers + stock counts, `9.0` deposits, `9.5` retry-safe
  drawer movements, `9.6` Scan Manager/PO receipts, `9.7` petty-cash expenses, `9.8`
  personal-funded sole-owner expenses, `9.9` the branch petty-cash wallet, and `9.10` its ledger
  integrity constraints). Also apply `9.21` (pack-aware line uniqueness), `9.22`
  (`receipt_unit_price` snapshot) — without `9.22` a receipt reprint shows the discounted price as if
  the product price had been edited after the sale, and its one-time backfill of existing rows only
  runs when the migration does. Apply `9.23` and its `9.24` provenance guard as well so partial
  returns recheck retained quantities against an exact sale-time wholesale/promotion snapshot
  instead of preserving a now-unqualified price or guessing from a legacy bill.
  Apply `9.30` before enabling credit sales; without it `CREDIT`, the AR tables and all five
  `ar.*` permissions do not exist, so the receivables menu and POS credit controls stay hidden.
  `7.97` seeds `pos.void` and
  `pos.cash.movement` to Manager only, and `pos.shift.report` to Manager/Sales/Cashier —
  without it those buttons 403 silently. `9.7` seeds `pos.expense.create` to
  Manager/Sales/Cashier and adds the expense ledger; `9.8` seeds `pos.expense.personal` only to
  Administrator; `9.9` seeds `pos.petty_cash.manage` only to Administrator. Apply `7.98` with `psql -1`: a mid-file failure
  leaves half its tables behind, and they have to be dropped by hand before retrying.
- If the shop runs more than one branch, work through the branch-inventory checklist in
  [inventory.md](inventory.md#go-live-checklist-multi-branch-798) as well — `7.98` seeds
  `inventory.transfer`/`inventory.count` to Manager and Warehouse and `inventory.count.apply`
  to Manager only. Staff with `inventory.count.apply` may review draft counts but need
  `inventory.count` to open, edit, or cancel one. Opening a count requires a stable
  idempotency key; retries with the same key return the same count.
- Decide who may approve a manual discount (`pos.discount.approve`), a void (`pos.void`), and
  cash out of the drawer (`pos.cash.movement`). All three are "money leaves the count" actions and
  all three demand a second person's PIN at the counter regardless of who is logged in. Petty-cash
  expenses also use `pos.cash.movement` for their second-person approval.
  The initiating cashier needs `order.return` for void and no-receipt return, and `pos.sell`
  for a drawer movement. A retry of either return type must reuse the original request body
  with its key; changing the reason, lines, or approval identity is rejected.
- If the loyalty program will be used: enable it at `/admin/loyalty`, set the earn/redeem rates, point
  lifetime, and per-bill discount cap, and review the three seeded tiers (Silver/Gold/Platinum are
  defaults, not a recommendation). Then schedule `POST /api/bms/loyalty/maintenance` daily —
  **nothing expires points or re-evaluates tiers on its own.** Run one rehearsal bill per layer:
  tier-only, coupon + tier, points redemption, and a partial return of a bill that both earned and
  redeemed points; confirm the ledger nets out and `balanceMismatchCount` stays 0.
- Create at least one active location, one active paired device per register, and confirm the device
  is attached to the intended branch.
- Set cashier PINs and verify role permissions: `pos.sell`, `pos.shift.open`, `pos.shift.close`,
  `order.return`, `pos.expense.create`; supervisors settling non-cash refunds need `payment.refund`.
- Confirm every active product has a SKU, sale price, inventory row at the device location, barcode
  where scanning is used, and correct pack conversion/pack price where packs are sold.
- If inventory lots are used, reconcile lot totals to inventory before opening; expired lots are
  skipped and a tracked SKU cannot sell more than its unexpired lots. The readiness page marks a lot
  expired against the Bangkok calendar day (before 2026-11-24 it used the UTC date, so between 00:00
  and 06:59 a lot that expired yesterday still looked valid).
- For VAT-registered tenants, set the tax settings at `/admin/pos-readiness`, fill in the shop tax id
  at `/admin/settings`, and set the tax category on every sellable product. Verify numbering and receipt content with the business's accountant/tax adviser.
  BMS POS+ generates documents locally by default; e-Tax submission to the Revenue Department is a
  separate background queue (`bms_etax_submissions`, migration `7.94`), gated off unless
  `ETAX_ENABLED`/`bms_store_profile.etax_enabled` is turned on — see "e-Tax submission queue" below.
- A `pos_only` cashier account (migration `7.92`) is hard-blocked from `/admin` login by `loginAdmin`
  itself. Changing the flag increments the admin session version, and admin identity refresh rejects
  an already-open session while `pos_only` is true; it also cannot toggle its own `pos_only` flag or
  any Administrator/platform-admin account's.
- Pair the actual scanner (keyboard-wedge input), receipt printer, paper size, cash drawer process,
  and payment terminals. Printing falls back to the browser print dialog; the ESC/POS path over
  WebUSB (receipt, barcode, drawer kick) is written but has never been run against real hardware, so
  test it per printer model before go-live. There is no EDC driver.
- Run a rehearsal on each register: cash sale/change, split payment, card/QR reference, reprint,
  partial return, full return, non-cash refund settlement, rejected unauthorized action, and shift
  close with a known cash variance. Add to that: a manual discount with supervisor PIN, a parked bill
  resumed from a second register, a drawer bank-drop, a void, and an X report read before close.
- Confirm backups, monitoring, stable network/power, and the manual outage/reconciliation procedure.

## Restaurant POS (`9.40`, `9.44`–`9.49`, `9.54`–`9.55`, `9.63`–`9.64`, `9.87`)

Delivery-platform orders (`10.12`) share this register and the existing kitchen/stock engines rather
than adding a second checkout path. The Incoming surface shows provider and local status separately,
requires a human accept, delays scheduled kitchen tickets until the configured prep time, and records
ready plus rider handoff with device/PIN/RBAC/idempotency checks. Handoff performs the existing
`PACKING -> SHIPPED` stock settlement inside the evidence transaction. Provider-managed delivery
never books Flash/Kerry. See [delivery-platform integration](../integrations/delivery-platforms.md).

### Dine-in and takeaway checks (`9.87`)

Restaurant counter service mode belongs to the **check**, not to the online-order fulfillment field.
`bms_restaurant_checks.service_mode` is `DINE_IN` for a table check and `TAKEAWAY` for a branch
queue check with no table. `bms_orders.fulfillment_type` stays the online restaurant contract
(`DELIVERY`/`PICKUP`) and must not grow a `DINE_IN` value just to print a counter receipt.

The final POS order snapshots the check mode in `bms_orders.restaurant_service_mode` so receipts,
reprints and history do not infer it later from mutable floor state. Takeaway checks do not get a
fake table or table QR session; they appear in the open-check rail and kitchen board with a takeaway
label, and table-only actions such as move, split and merge stay dine-in only.

### Walk-in queue and table reservations (`9.64`, customer requests `10.43`)

A restaurant with full tables always has people waiting, and a restaurant that takes bookings gets
phone calls all day. Before `9.64` the system had nowhere to put **a party without a table**, so
shops kept a paper list next to the register — which means nobody could answer how many parties are
waiting, how long they have waited, or who has already been called. Wait time is the number that
decides whether a guest stays or leaves.

Walk-in queue tickets and advance reservations are **one list**, not two systems. They differ only
in whether the shop knew in advance; what happens when a table frees up is identical — pick a free
table, open a check, link it back. That last part is the piece that touches real money and stock, so
having two of it would mean two paths free to drift apart. The two genuinely different fields
(`queue_no` and `reserved_for`) are shape-checked in the database instead.

At the counter:

- **Seating opens the check in the same transaction that closes the queue entry.** A separate
  transaction could leave a table with an open bill nobody can trace back to a queue entry, while
  that entry is still shown as waiting — two failures that are both invisible.
- **The check's guest count comes from the party size recorded when the number was issued.** Nothing
  to re-enter at the moment a table frees up and the host is in a hurry.
- **Queue numbers run through the shop's service day**, restarting at the same boundary the
  sold-out-today flag uses (04:00 local by default). A shop open past midnight keeps counting instead
  of resetting to 1 in front of people who are still waiting. A shop with two different day
  boundaries could not say what "today" means.
- **A requested table is a preference, not a hold.** Holding a table in advance means a table that
  cannot be sold while it sits empty, which real restaurants do not do.
- **No-show and cancelled are separate outcomes.** "Called and never came" and "guest changed their
  mind" are different numbers when a shop asks whether its queue is too long; collapsing them makes
  that question unanswerable forever.
- **Seating a table that already has an open check fails and leaves the queue entry waiting** —
  including a double tap on an unresponsive screen, which cannot open a second bill for one party.
- A restaurant customer may now submit an advance reservation **request** through chat. It enters
  the same list as `REQUESTED`, with canonical customer identity resolved server-side. It does not
  hold a table, receive a queue number, or become callable/seatable until a PIN-authenticated
  `pos.sell` operator presses **Accept request**, which moves it to `WAITING`.
- Since `10.51`, a floor manager may opt in per branch to let customer chat describe the public
  floor/area labels and table capacities. The read groups tables by area and seat count and reports
  only total/currently available counts. It never publishes a table id, code, display name, open
  check, occupant or guest detail, and existing branches remain opted out. A live free count is an
  observation, not a hold or reservation guarantee.
- Customers still cannot take a walk-in queue number themselves and there is no SMS/LINE
  notification when a party is called; both remain staff screen actions.

<a id="pickup-queue-numbers-and-the-call-screen-10111"></a>

### Pickup queue numbers and the call screen (`10.112`–`10.113`)

A cafe or food stall hands the customer a number at the counter and calls it on a screen when the
order is ready. `9.64` numbers people waiting for a **table**; this is the separate number for people
waiting for an **order**.

- **Per branch, with a per-till override.** Locations → เลขคิวรับของ enables numbering for every
  eligible online sale in that branch. The same branch form controls whether PREPARING numbers are
  public, the board message and how many minutes a READY number remains on the customer board
  (`0` keeps it until staff closes it). POS → ตั้งค่า → เลขคิวรับของ remains a device-local opt-in
  for a cafe counter in a branch that is otherwise off (web/desktop uses `localStorage`, native uses
  the Keychain). Dine-in checks keep their table number; **take-away checks** settled at the
  restaurant register (web or mobile) get a pickup number at payment. Offline cash replay never
  creates a number even when the branch policy is on: the customer has already left.
- **Issued after the sale commits, never inside it.** Every adapter (`/api/pos/sale`, the
  restaurant settle route, GraphQL `bmsPosSale` and `bmsPosRestaurantSettleCheck` with
  `pickupQueue: true`) calls `issuePickupQueueAfterSale()` only after the sale returned `SOLD`, in
  its own transaction. It never throws: a queue failure answers `SOLD` with `pickupQueueError`,
  because the money is already in. One number per order (`UNIQUE (tenant_id, order_id)`), so a
  replayed sale gets the same number. Mobile offline cash sales synced later never ask for one:
  the customer already left with the goods.
- **Numbers run per branch per service day**, using the same shop-timezone boundary as the table
  queue. A branch can set a short prefix and the first number for a new empty service day; issued rows
  snapshot that prefix and a later setting change never renames old receipts. Numbers keep at least
  three digits (`A042`) at the top of the receipt in double size. Receipt history and reprints (web,
  restaurant, mobile `BmsPosReceipt.pickupQueueLabel`) read the same stored label.
- **Ready comes from the kitchen or the cashier.** When every live kitchen ticket of the order (or
  of the take-away check) is `READY`/`SERVED`, the number moves to ready inside the kitchen ticket
  transaction; a number issued after the kitchen already finished starts as ready. A kitchen undo
  withdraws only readiness the kitchen set (`ready_source = 'KITCHEN'`); a number a cashier called by
  hand stays called. Shops without a kitchen board call numbers from the strip on the sell tab, the
  restaurant floor or the mobile menu screen (เรียกคิว / เรียกซ้ำ / รับแล้ว / ย้อน; GraphQL
  `bmsPosPickupQueue` / `bmsPosPickupQueueAction`), which needs the cashier PIN and `pos.sell`.
- **Staff queue manager.** The strip stays visible while the till numbers orders and opens
  **จัดการคิว**: a number keypad ("42" finds `042` or `A042`) to call or collect by number, filters for
  open / preparing / ready / closed today, and per-row เรียกคิว / เรียกซ้ำ / รับแล้ว / ย้อน /
  ยกเลิก. Cancel takes two taps (the first only arms a red confirmation), because it removes the
  number from the customer screen for good. The staff-only `?view=day` list shows up to 500 numbers,
  prioritizing open numbers and recent activity before closed history, with the bill reference;
  keypad input looks up an exact service-day number on the server when it is outside the list.
  The till strip takes the 200 most recently active open numbers. The customer board applies branch
  visibility and READY auto-hide before selecting its 200 most recently active visible numbers, so
  recalling an older number can bring it back on screen. The mobile
  strip has the same actions per tapped number, with a confirmation dialog for cancel.
  The Desktop compact sell screen reads the same per-device queue switch as its Settings workspace,
  requests a number with the committed sale, and shows the strip above the catalog. After a successful
  retry it reloads the saved receipt before printing, so the new number appears on the paper too.
- **Retry a number that failed to issue.** Where a committed sale reported `pickupQueueError`
  (web sell screen, restaurant settlement, mobile receipt screen) a **ออกเลขคิวใหม่** button asks
  again for the same bill (REST `action: "issue"` with `orderId`; GraphQL `bmsPosPickupQueueAction`
  with `action: "issue"`), and the server returns the existing number if one was issued meanwhile.
  The service verifies that the device's bill is still `COMPLETED` and not voided before issuing or
  returning a number; a pending or cancelled bill cannot appear on the call screen.
- **The kitchen sees the number.** Kitchen tickets carry `pickupQueueLabel` (counter orders by
  order, take-away checks through the order that settled the check), and the card header on
  `/admin/kitchen`, the restaurant register's kitchen screen and the mobile kitchen board reads
  `คิว 042` instead of the bill or "Take away #…" label, so the food on the pass matches the number
  being called.
- **Voiding a bill takes its number off the screen** in the void transaction.
- The customer-facing queue board omits the operator guide assistant and the floating WebSocket
  fallback indicator. It reports its own queue API connectivity in the header; a disconnected
  realtime socket alone does not mean the polled queue is offline. The header has a 44 px icon
  control with bilingual expand/exit labels. A managed Desktop queue window uses a window-identity
  and paired-origin checked Electron fullscreen command (simple fullscreen on macOS, where the
  fixed managed window did not enter Spaces fullscreen);
  preview and older shells use browser fullscreen. The icon or Escape exits fullscreen. A rejected
  request shows a short retry message; repeated taps during a transition are ignored. Reload keeps
  the native managed window's fullscreen state. After an external screen disconnects and reconnects,
  the Desktop shell reopens the saved screen in windowed mode; the operator taps the expand icon
  again. The fullscreen bridge has no POS action, device token or display configuration authority.
- The board header shows a compact, read-only audio status icon. Tapping its information disclosure
  shows the full source or mute reason. Green indicates ready, amber a system-voice/chime fallback or
  preparation, and gray a mute or another audio owner. The separate speaker button appears only when
  the device
  needs a user gesture to enable audio. Opening audio details does not change sound or audio ownership.
- **The call screen** is `/pos/queue-board`. A current Desktop shell configures it together with the
  customer display under POS Settings → External displays. The Desktop shell can open **one queue
  window per selected external monitor**. Auto mode offers the count of free external monitors and
  retains a saved count while screens are disconnected. Selected mode keeps the selected screens, with
  missing screens shown as waiting until they reconnect. A cashier screen is never eligible. The
  customer display keeps its own role; explicitly assigning one of its screens to the queue releases
  that customer role. Each queue screen can use its own locally saved layout, or select Follow default
  to remove its override and track later changes to the workstation layout. All queue screens show the same branch queue and media; they are not separate
  queue groups. Exactly one active managed queue window owns announcements, chosen automatically or
  by the operator. This selects among the queue TVs. A sound-ready queue window publishes a
  short-lived workstation-local presence signal; the cashier's local announcement is suppressed
  only while that signal is live. A muted, disconnected, blocked or offline screen returns audio
  to the cashier. Desktop display state is the fallback if local storage is unavailable. If the
  selected screen disconnects, the first remaining active queue window takes audio.
  Temporary previews may stay open together on the cashier display and are muted; they never change
  the saved roles. Legacy single-screen settings migrate to one screen without enabling more screens.
  Older shells show an update prompt instead of sending the operator to a manual URL. The screen uses the till's device token
  (never a public link) and polls
  `/api/pos/pickup-queue?view=board`, which returns numbers, status and public presentation
  references only: no order ids, names, phones, items or amounts. The branch chooses the spotlight duration. A newly called number is
  highlighted inside the ready panel, so the preparing and ready lists remain visible instead of
  being pushed below a full-width overlay. Pressing **เรียกคิว** or **เรียกซ้ำ** at the till unlocks
  Web Audio in that cashier click and announces the successful call from the configured Thai/English
  release-time voice pack generated by Google AI Studio; the browser makes no Gemini/provider request.
  Until that pack is installed, or if a segment cannot be decoded, the active audio owner speaks the same
  full sentence with the OS Thai/English voice; only a missing speech engine falls back to the local
  chime. Missing release manifests are checked with a bounded wait and cached briefly so repeated
  calls use the OS voice promptly instead of repeatedly requesting absent audio files. Call-screen
  sound defaults on for a new till. POS Settings → External displays has a
  per-device sound switch shared by the queue windows; an explicit off is
  persisted locally and wins over that default. Desktop permits this trusted managed screen to arm
  Web Audio at startup. A browser that still blocks autoplay shows a tap-to-enable recovery button
  without silently changing the saved preference. Only calls from the last 30 s on the server clock are announced, so a
  screen that reconnects never chimes for numbers called minutes ago.
  A successful staff queue action sends a same-origin refresh hint without queue data; the board
  still polls every three seconds when that hint is unavailable. A slow successful poll is applied
  until a newer response has actually been applied, so a steady delay longer than three seconds
  cannot leave the board stuck on its previous snapshot. The same card lets the owner choose a
  workstation-local layout: เรียกเด่น, สามโซน, แถบเตรียม, มินิมอลทีวี, ป้ายรายการ or
  แบ่งครึ่ง. This is the default layout for the workstation and temporary preview; an individual
  managed screen may override it and updates while open. The layout
  it is presentation only and cannot change queue status. Dense layouts page numbers every eight
  seconds instead of making them unreadably small, so a busy service never needs scrolling. The
  workstation can also choose four distinct AI Studio voices (Kore polite female, Aoede bright
  female, Puck friendly male and Charon male announcer), Kore speech plus a counter bell, counter bell, double beep or
  soft ping and preview queue `001`. The release generator builds one immutable pack per profile;
  until a profile pack is installed, the deterministic OS fallback varies voice selection, rate and
  pitch to preserve a useful distinction between profiles. This local choice never overrides a
  branch-wide `OFF`; missing speech support still falls back to the local chime. `npm run test:queue-board` in
  `apps/desktop` renders it in Electron with the real desktop preload and saves screenshots. The desktop app opens it inside its own POS partition (so it can read the
  paired token) but never treats it as a cashier frame: it cannot print or change display settings.
  Opening the URL directly in Chrome is unsupported; a missing, expired or revoked device token is
  replaced by instructions to reopen it from POS Settings and is never shown as a raw token error.
- **Branch media on the call screen (`10.115`).** Locations → สื่อจอคิว publishes up to eight
  public PNG/JPG/WebP images per branch. Staff can order them, enable them individually, set start/end
  times in the shop timezone, choose a 4–30 second rotation and fade/slide/cut transition, and set
  one default image. The default appears when no promotion is eligible; without it the queue keeps
  its normal background. The call screen filters unavailable images and keeps numbers visible in all
  six layouts. Publishing needs `location.manage` and branch access, validates tenant-owned files,
  and records an audit row with the settings in one transaction. The board read falls back to an
  empty media configuration if this presentation migration is absent, preserving the queue itself.
  Video upload is not enabled. Deployment of this optional media feature requires migration `10.115`
  and verification on the target display.
- **The till and customer display share the hand-off.** A kitchen-sourced transition to READY plays
  the device's configured `PICKUP_READY` sound and shows a short banner at the selling screen; the
  first load is silent so old work does not chime again. After payment, the read-only customer
  display shows the issued number prominently alongside the verified settlement result.
- **Idle customer-display promotions never cover a sale.** Store Profile can hold up to eight
  tenant-owned public image URLs plus a 4–30 second interval. The read-only display preloads and rotates them only
  in its idle state; cart, payment, settlement and queue hand-off screens take precedence, and a
  failed image falls back to the configured welcome background.
- **Queue-board media (`10.115`) belongs to the branch.** Locations → สื่อจอคิว manages up to
  eight ordered, individually enabled images with optional start/end instants, one default image,
  a 4–30 second interval and fade/short-slide/cut transitions. Images are validated, resized and
  stored as tenant-owned public files immediately on upload, so operators must use non-confidential
  artwork; only `location.manage` staff with access to that branch
  can publish. The board API still requires its paired device token and returns only queue numbers,
  status and public media references. An unavailable or expired image falls back to the next image,
  then the branch default, then the normal board background. Calls pause rotation and dim the media;
  the queue and its announcement always remain visible. The branch setting starts disabled on
  migration, preserving existing call screens. Media publication is audited in the same tenant
  transaction as the settings/playlist change. An image uploaded and then discarded before
  publication remains a public file; this release does not yet purge such unused uploads.
  Video is not enabled in `10.115`: the current image
  upload and generic file response do not establish a verified, cross-platform inline-video path.
- **Polling, not realtime push, by design.** The strip polls every 5 s and the screen every 3 s
  through the device-token API. "Your order is ready" tolerates a few seconds, and a screen that lost
  the shop's internet recovers on the next poll without a socket to re-authenticate.

### Splitting and merging bills (`9.63`)

`9.44` allowed one open check per table, which is the right shape for a shop starting out and the
wrong shape for two things a Thai restaurant does daily: a table asking to pay separately, and two
tables asking to pay as one. Before `9.63` the only route through either was to void a check and
re-enter the order — which needed a second `pos.void` approver, threw away the kitchen history, and
left a cancelled bill nobody could explain.

The primitive is **moving lines between checks**; split and merge are the two directions.

- **Split** moves selected lines onto a **new check on the same table**. That is what the customer
  actually asks for ("this table wants to pay separately"); moving to another table already has its
  own button. Each bill is a full check — it reserves its own stock, issues its own tax document and
  settles through `recordPosSale()` like any other — so no partial-payment mechanism was needed, and
  the rule that a bill must be paid exactly is untouched. At least one line has to stay on the
  original.
- **Merge** moves _every_ line onto a destination check and closes the source as **`MERGED`**.
  A merge is not a void: no food was thrown away and every line is still charged, so it needs no
  second approver. It gets its own terminal status rather than reusing `CANCELLED` because
  a shop that merges bills often would otherwise look like a shop that voids bills often.
  `merged_into_check_id` records which bill absorbed it.

What follows the lines, and what does not:

- **The amount is always rebuilt, never adjusted.** Both sides release their reservation and rebuild
  it through `createOrderInTx()`, the same path a later kitchen round uses. Adding or subtracting
  line prices from `amount_due` would be a second money formula, free to drift from the first.
- **Release before reserve.** The source's reservation is returned _before_ the destination reserves,
  or the two bills contend for the same stock and a split of the last portion of a dish fails with
  `OUT_OF_STOCK` while that dish is already on the table.
- **Kitchen tickets follow, and round numbers are renumbered.** A ticket's `check_id` is the only
  thing telling the kitchen which table the plate belongs to. Round numbers are per check, so moved
  rounds are re-ranked (order preserved) instead of colliding with the destination's own "round 1".
- **A table can now carry several open checks**, numbered by `split_group_no`. The **primary** bill is
  simply the lowest number still open — no flag to maintain, and when the primary is paid the next
  one becomes primary on its own. The floor plan aggregates them into one card with a bill-count
  badge; the amount on the card is the primary bill, not the table total.
- **A table QR always lands on the primary bill.** Ordering by `opened_at` would have sent guests to
  whichever bill was split off most recently — someone else's.
- **Merging expires the source's QR** the same way paying or cancelling does; the `9.62` trigger
  treats `MERGED` as terminal.

### “Sold out today” menu availability (`9.55`)

Temporary availability is a branch fact, not the product's durable `active` state. One row in
`bms_product_menu_unavailability` closes one SKU at one location for every sales surface. The shared
`isMenuSellable()` policy treats `NON_STOCK` and `RECIPE` menu items as available until the shop
closes them, while countable `DIRECT`/`PACK` goods still require real stock. The order transaction
rechecks the flag at its selected location, so a stale screen or chat result cannot bypass it.

A `RECIPE` or `NON_STOCK` product keeps its own stock at 0 on purpose, so that 0 is never "sold out". The
search and scan answers carry `stockTracked`; when it is false the retail register shows "พร้อมขาย" instead of
a count and lets the cashier press the search result (`lib/pos/searchChoices.ts`). Ingredients are still
checked when the bill is saved. A product marked sold out today is shown but cannot be pressed.

The flag is an **intake** rule, and where the intake happens differs by surface. Online, chat and
the retail register intake a whole cart at order creation, so `createOrderInTx()` rechecks there. A
dine-in check does not: it hands the _entire_ check to `createOrderInTx()` again every time the
amount has to be rebuilt — the next kitchen round, or a line the kitchen cancelled. Re-gating there
meant a dish marked sold out _after_ it was cooked and served locked the whole table: the next round
could not be sent, so `reserved_version` never caught up to `version`, so the check could not be
paid, and a line already sent to the kitchen cannot be removed. The only exit was voiding a bill the
guests had eaten. The dine-in intake is therefore `resolveRestaurantCheckItemRequest()` — the moment
a line _enters_ a check, whether a waiter typed it or staff accepted it from a table QR — and
`createOrderInTx()` skips the gate when it is rebuilding a check's reservation.

Both reset signals honour the same `resets_at` stamp on the row: the guarded cron (every 15 minutes,
so each shop's own `bms_store_profile.menu_availability_reset_time` and timezone are respected — 04:00
local by default), and opening a POS shift at that branch as the fallback sweep for a shop whose
scheduler is not wired up. Resetting at 04:00 rather than midnight avoids putting a sold-out
late-night dish back on sale in the middle of service — and for exactly that reason **shift-open
clears only rows whose `resets_at` has already passed**. A shift belongs to a device and a cashier,
not to a service day: a two-register restaurant, or one that changes shift at lunch, opens several
shifts a day, so clearing the whole branch would undo a sold-out call made minutes earlier with
nothing on screen to say so. Kitchen and restaurant order screens expose the same one-tap control;
neither path changes `bms_products.active`.

### Kitchen stations (`9.54`)

One branch can run several kitchens — a hot line, a cold line, a bar — and each works at a different
pace. Stations are managed on **Stock models → Kitchen stations** (`product.edit`); each menu item
points at one from its stock model, and the timing thresholds that colour the board stay on the
existing per-station SLA card (`9.53`).

What matters at the counter:

- **A station is not a branch and does not split stock.** Stock still moves by the branch that sold
  the bill. A station only answers "who cooks this".
- **Store-wide is the safe default.** A branch-only station applies to that branch's bills alone, so
  every other branch selling the same item sees its tickets in the **unassigned** column. The
  product's readiness card warns about that instead of blocking the sale.
- **An item with no station is not hidden** — it lands in the unassigned column, which is why that
  column exists.
- **Renaming a station is safe.** Each ticket keeps the station name the kitchen actually saw, so
  yesterday's history does not change; the SLA thresholds follow the new name automatically.
- **Deactivating is not deleting.** Old tickets and history stay, a deactivated station that still
  has food in the kitchen keeps its button on the board, and deactivating one that selling menu items
  still point at asks for confirmation first.
- **Desktop has a local station-printer pilot.** Each workstation explicitly maps a server station
  id to an installed OS printer, 58/80 mm width and optional auto-print. The main process receives
  bounded structured ticket data (never HTML/URL), prints one journalled job per server ticket and
  suppresses successful duplicates. An unknown/timeout result requires the operator to inspect the
  tray before confirming retry. Routes are not stored in `printer_profile_id`, not shared between
  workstations and do not add browser-only/mobile printing.

A dine-in check is settled by the same `recordPosSale()` engine as a retail bill, so the line
re-validation inside that engine takes the **bill's own** sales surface: `RESTAURANT_POS` when a
`restaurantCheckId` is present, `RETAIL_POS` otherwise. Pinning it to the retail surface would
make the register's default new-menu template (prepared menu, whose only surface is
`RESTAURANT_POS`) orderable and cookable but impossible to pay for — the failure would land at
the table, after the food, as an `INVALID_PACK` that says nothing about surfaces.

`/pos/restaurant` is a separate operating surface selected only for the `restaurant` archetype. It
owns dining areas, tables, open checks, kitchen rounds, table moves and check cancellation. Sending
a round creates or refreshes one PENDING POS order for the whole check, so ingredients are reserved
before the kitchen starts. Checkout settles that same order through `recordPosSale()`; stock, FEFO,
payments, drawer totals and tax documents therefore keep the normal POS source of truth. Restaurant
kitchen tickets are attached to check items and appear before payment. Settlement does not enqueue a
second copy of those tickets.

The desktop shell and the restaurant surface share the already verified operator only through the
common POS layout's React memory. A client-side route change therefore does not ask for the same PIN
again, while refresh, app restart, explicit lock and unpair all discard it. The PIN is never written
to local/session storage, a cookie or the URL, and every restaurant mutation still sends it to the
existing server-side device, PIN, permission and open-shift guard. Changing staff verifies the new
PIN before changing the active identity; merely selecting another name is not authentication.
After the desktop shell verifies an operator for a restaurant tenant, a plain `/pos/app` entry opens
the restaurant floor automatically. An explicit `module` deep-link is the exception: it represents
an intentional choice from Other sales work and remains in that selected workspace.

Restaurant-only navigation keeps uncommon retail work behind the **Other sales work** hub instead
of presenting “retail mode” as a second primary mode. The hub deep-links to the existing sale,
return, purchase-receipt and deposit workspaces; it does not copy their money or stock mutations.
Restaurant shops retain the restaurant visual identity in those workspaces, and the table entry in
the POS rail is the explicit route back. Browser and desktop routes both select the requested
workspace directly while the normal server-side device, PIN and permission guards remain unchanged.

Incoming web/chat/delivery orders are a primary restaurant screen, not a hidden retail tab. Its
badge remains visible from the floor, kitchen and queue screens, while its action banner may be
dismissed without clearing that badge or the underlying work;
the embedded workspace owns polling while it is open and feeds the shell's badge/intake state back
without a second request loop. The same screen exposes separate pause/resume controls for the
restaurant's direct channels and configured delivery platforms. A provider without a confirmed
pause API is shown as manual action required so a local toggle is never mistaken for proof that the
provider tablet stopped accepting orders. The displayed delivery intake state combines tenant-wide,
branch and provider-specific controls; a register cannot pretend to resume a broader central pause.
Overlapping manual, realtime and polling reads are sequence-guarded so an older response cannot
resurrect an accepted/cancelled order or stale badge.

Member tier, coupon, points redemption and approved manual discount are also applied to that same
reserved order, not to a replacement order at the register. Preview reconstructs the discountable
product subtotal from the order's immutable sale-time snapshot (`total + discount - extra lines`),
so a menu-price edit after the kitchen round cannot change the guest's bill and service/extra lines
remain non-discountable. Settlement locks the check and order, reserves the coupon, redeems the exact
previewed points, writes the four discount-source rows and updates `amount_due` in one transaction
before taking payment. A failed payment leaves those benefits frozen on the pending order; only an
exact retry is accepted, while cancelling or rebuilding the reservation releases them through the
normal order-cancellation path. Manual discount still requires a distinct second person's PIN with
`pos.discount.approve` on both Web and React Native.

The branch floor is maintained from `/admin/restaurant-floor`, behind an admin session and
`restaurant.floor.manage`. An administrator selects a branch, creates and orders area tabs, manages
table names/seats/shapes, and drags tables on a grid before saving the accumulated coordinate
changes. The restaurant register renders those saved shapes and coordinates on a scrollable,
read-only canvas instead of reflowing the tables into a CSS grid, so its floor matches the admin
layout at every viewport width. Both surfaces draw chairs from the table's configured seat count;
the stored seat count remains authoritative, while the compact canvas caps the decorative chairs at
12 to keep unusually large communal tables legible. This is deliberately read-only for check state: occupied tables show
their status and can still be repositioned, but their configuration cannot change until the check closes. Opening,
editing, moving or settling a check remains exclusively on `/pos/restaurant` with device + PIN
authentication.

The same restaurant register also owns the ordinary counter close-out work. After settlement it
keeps the server result and the pre-close check snapshot on screen, including tendered cash, change,
tax-document number, VAT, discounts, loyalty result and kitchen-ticket count. Both registers render the receipt through one
component (`components/pos/ReceiptPaper.tsx`) fed by the **same `ReceiptPayload` that feeds the
printer**, so what the cashier sees is what the paper says — including the `9.22` pricing-discount line, without which the
item lines of a bill carrying a wholesale tier or promotion do not add up to the total. It never
recalculates money in the browser. Printing goes to WebUSB ESC/POS and **falls back to the browser
print dialog** when that path is unavailable (non-Chromium, no paired printer, a transfer error);
before this the restaurant register had a single print path, and that path is still the one marked
"never run against real hardware". Printing kicks the cash drawer **only** for the sale just settled
and only when cash was tendered — a reprint never opens it, because an unaudited drawer open is
exactly what `8.0` moved behind `pos.nosale`, a stated reason and the shift report; the fallback
cannot open a drawer at all and says so. Emailing or LINE-ing a copy stays a retail-mode action.

Unifying the two renderers closed four gaps where the screen and the paper disagreed, all of them
visible only to whoever compared a printed slip against the register: a split-tender bill printed
"multiple payment methods" and one tendered/change pair while the screen listed each method; a
return slip printed nothing about **where the money went back** or whether a leg was still pending;
the cash-rounding line lived inside the VAT block, so a shop that is not VAT-registered never
printed it even though it rounds; and the restaurant register printed a raw UTC ISO timestamp,
seven hours off the sale it documents. Payment-method labels moved to `lib/pos/receiptI18n.ts` for
the same reason — two tables drift, and the loser prints `STORE_CREDIT` at a customer. The **Bills** screen lists only sales stamped to that device and
supports detail, reprint and resend. The **Shift** screen exposes cash in/out, audited no-sale drawer
opens, the device's X report and shift close. Cash out still requires a distinct approver. A member
selected at checkout is tenant-validated before settlement, then stamped onto the reservation order
inside the same transaction that takes payment, awards points and closes the check. When the member
search successfully returns no rows, the same checkout panel can enroll by phone and name through
`POST /api/pos/member`; that route derives the shop, branch and register from the device, re-verifies
the operator PIN plus `member.manage`, links an existing non-member customer instead of duplicating
it, and returns the server-issued member for immediate selection on the check. A failed search never
exposes the enrollment action, and the inline form avoids stacking another modal over the payment
modal. The shared `bms-pos-display` BroadcastChannel lets `/pos/display` show the table bill without
a second transport.

The kitchen board's station chips are a **filter**, so their counts describe what pressing one
shows — every ticket the board renders, served history included. Counting only unfinished work made
one screen contradict itself: the chip read "all 2" beside lanes adding up to 7, and `/admin/kitchen`
(same module) had counted every row all along. The "how much is still queued" signal keeps its own
places — the register's kitchen badge and the floor summary strip. A served ticket's timer runs from
when it was served, not when it was ordered, for the same reason `READY` already did: a slip ordered
yesterday and served a minute ago showed "65h" in red, which is how a colour stops meaning anything.

Every restaurant mutation resolves tenant _and branch_ from the device and verifies a staff PIN. What
it deliberately does **not** pin down is the register or the shift: a check is opened on a waiter's
tablet, added to from anywhere in the branch, and paid at the counter — often after a shift change.
Binding a check to the device or shift that opened it made those checks unpayable and stranded their
reserved stock, so `send_kitchen` and `settle` re-stamp the serving device, shift and cashier onto the
order instead. The sale therefore belongs to the shift that took the money, the same rule deposits
follow in `9.0` — and `finalizePosSale()` locks a bill by cashier, so without that re-stamp a
different person closing the check is refused at the counter.
Composite database FKs mirror that authority chain: a device belongs to the tenant location, its
shift belongs to that exact device/location, and a restaurant check must name the same tuple. This is
defence in depth for maintenance SQL and future service callers, not a replacement for route auth.

Migration `9.45` stops borrowing unrelated permissions: floor setup requires
`restaurant.floor.manage` and KDS transitions require `restaurant.kitchen.update`. The order taker
holding `pos.sell` can initiate whole-check cancellation and must enter a non-empty note explaining
why. Once anything has been sent/reserved, the existing distinct `pos.void` approval still applies.
Ordinary open/add/send/move/settle actions also retain `pos.sell`. The restaurant KDS refreshes its branch-scoped queue every five seconds while visible;
the admin KDS keeps its bounded ten-second poll. This is near-real-time polling, not an offline event
queue, and a failed poll never invents a state transition.

Adding a later round increments the check version; payment is refused until that version has been
sent and reserved. Concurrency is held by database facts rather than by an application lock:
`status = 'OPEN'` plus `FOR UPDATE` on item edits, `version = n` on the reservation link, the partial
unique index for one open check per table, and one idempotency key per (check, version) on the
reservation order. A transaction-scoped advisory lock (`pg_advisory_xact_lock`) orders concurrent
writers across instances, and an in-process mutex collapses double taps. It must stay
transaction-scoped: a session-level lock has to park a pooled connection for the whole operation
while the work inside borrows another, and five tables sending at once exhausts the ten-connection
pool for the entire instance, not just for restaurant traffic.

Cancelling a table before anything has been sent to the kitchen remains a normal correction by the
order taker, but a cancellation note is mandatory at both the route and service boundaries. Once
any line is `SENT` or a reservation order exists, cancellation releases reserved stock and stops
active kitchen tickets, so it is treated as a void: the route requires a different person's PIN and
`pos.void`, the service re-checks the sent/reservation state under the locked check row, and
`restaurant.check_cancel` records the operator, note and `approvedByUserId`. This second check closes
the race where a kitchen round could be sent after the route first inspected the bill.

Refreshing the reservation for a later round cancels the previous PENDING order and creates the new
whole-check snapshot in one tenant transaction through `createOrderInTx()`. If the larger basket
fails validation or has insufficient stock, the transaction rolls back: the previous order, its
idempotency key, the ingredient reservation and the already-sent kitchen lines remain unchanged.
The new lines remain `NEW`, `reserved_version` remains behind `version`, and checkout stays blocked.

`CLOSING` is a transient but durable settlement lease. Its random attempt id prevents a second app
instance from re-stamping the order while the first cashier is receiving payment; a crashed lease can
be reclaimed or cancelled after five minutes. A failed attempt may reopen only its own claim and only
while the linked order remains `PENDING`, so an older failure cannot reopen a newer or already-paid
check. The POS transaction marks the check `PAID` together with payment, stock, FEFO and tax, removing
the old crash window where money committed but the table stayed occupied. The reservation order's
idempotency key is read back from the order row rather than rebuilt, so a re-send after a failed
payment attempt can never settle under a stale key and reserve the food twice. Abandoning a
reservation releases its key together with the stock.

Dine-in kitchen tickets cover **every** line that was sent, not only recipe-priced menu items; the
retail board filters on `RECIPE` because retail bills are full of non-food SKUs, while every line on a
dine-in check is something a person carries to a table. They still require the `KITCHEN_WORKFLOW`
capability, and a ticket without a station lands in the "no station" lane rather than vanishing.
Cancelling a dine-in ticket on the board while its check remains `OPEN` stops the cooking, removes
that line from the amount due and rebuilds the remaining reservation in the same transaction. If
settlement has started or the check is already closed, the ticket can still be stopped but the
issued bill is not rewritten; staff must use the normal refund/adjustment workflow.

Modifier `price_delta` is non-negative catalog data resolved again inside the order transaction.
The register submits only modifier codes. The surcharge is added after tier/promotion pricing and
stored in the sale-time pricing snapshot and line prices, so VAT, receipts, commission allocation
and partial returns use the same amount. The menu modal shows the same catalog preview, but the
server remains price authority. Restaurant checkout accepts multiple payment allocations and still
uses the normal POS settlement/idempotency path; cash rounding applies only to a single all-cash
payment, never to a mixed split. A stock modifier is valid only on a `RECIPE` product: its quantity
delta is relative to that recipe. DIRECT/PACK products reject modifier codes instead of charging a
surcharge while silently skipping the configured ingredient movement. Commission uses the stored
pack price/pack quantity where present, so a named pack with modifiers is not reported at base-unit
revenue.

Migration `9.51` groups modifiers per menu variant. Each group declares `SINGLE` or `MULTIPLE`, a
minimum, an optional maximum, display order and defaults. The restaurant register renders radio or
checkbox controls from that catalog, but order creation revalidates unknown codes and every group
minimum/maximum inside the transaction. A crafted request therefore cannot skip a required choice
or select two values from a single-choice group. Restaurant menu visibility is also explicit through
the `RESTAURANT_POS` product surface; recipe membership and positive menu-row stock are no longer
used as proxies for whether an item belongs on the menu.

Settlement takes a tenant transaction advisory lock and row-locks both the check and reservation
order before stamping the active register. A second app instance therefore cannot steal the same
check while the first is finalizing it. A stale `CLOSING` claim can be reclaimed after its bounded
lease only by the same device, shift and cashier; an already `PAID` check can replay its completed
sale immediately. The paid audit is inserted only on the actual `CLOSING -> PAID` transition.

### Incoming-order alerts and screen freshness

Three paths bring work to a restaurant's screens — a server sending a round from the register, a
guest submitting from a table QR, and a chat/AI request waiting for review — and each one now has
its own alert sound, its own counter on the left rail, and its own automatic refresh. Before this,
sound existed on exactly one screen (the register's kitchen board) and was off by default, so a
newly paired tablet was silent with nothing on screen saying so.

**Sound settings belong to the device, not the shop.** A kitchen display hanging over the range and
a cashier's tablet want different tones and different volumes, and the person adjusting one is
standing in front of it. Turning the counter down must never mute the kitchen. Settings live in that
browser's local storage; clearing site data returns the device to the defaults, which are _on_.

**Browsers block audio until someone interacts with the page.** That happens after every refresh and
every tablet reboot, so a screen whose sound is blocked shows a banner asking for one tap rather
than staying quiet. Reporting a sound as played while it was actually silent is what let the earlier
bug survive unnoticed, so the player returns a failure and the screen surfaces it.

**An alert repeats until someone acknowledges it** (every 20 seconds, up to 10 times by default) and
stops on its own when the kitchen starts the ticket, because the ticket leaves the waiting pile. A
single chime is missed by whoever was at the range when it played, which is the entire reason the
sound exists.

**Why orders could appear minutes late.** Nothing was slow at the moment of writing: kitchen tickets
are inserted in the same transaction that sends the round and committed immediately, the route is
`force-dynamic`, and the register fetches with `cache: "no-store"`. Everything that made an order
take minutes to appear was on the reading side, and there were two independent causes.

The first was _when_ the screens asked. Kitchen tickets were fetched only while the kitchen tab was
open, so the rail counter could not move while staff stood at the floor plan — and the floor plan
itself went stale with it. There was no `visibilitychange` handler anywhere, so picking the tablet
back up still meant waiting for the next tick of a timer the browser had already throttled: Chrome
slows timers in hidden tabs and drops them to roughly once a minute after five minutes, and Android
may freeze the page outright when the screen sleeps. Every screen now fetches on becoming visible,
on regaining network, and on a slower interval while in the background, and the kitchen board asks
the device to keep the screen awake so it never enters that state.

The second cause is the one that bites a display left awake on the kitchen tab, where none of the
above applies — and it is the one a shop actually reported. **The board's query cost grew with the
shop's history rather than with how busy the kitchen was.** `listKitchenTickets()` unions the two
ticket tables and used to filter status _outside_ that union, and the indexes that existed lead with
`station`, which the board never filters on. Postgres therefore read every ticket the shop had ever
produced, joined it to order items or checks and tables, sorted the lot, and only then kept the most
recent two hundred. A shop three months old was reading tens of thousands of rows every five
seconds, and the read got slower every day it stayed open.

That alone would have been survivable if each round waited for the previous one. It did not: the
poll fired every five seconds regardless. Once a response took longer than the interval, requests
piled up against the browser's six-connections-per-origin limit and the newest answer queued behind
progressively more stale ones, so the visible lag grew into minutes. A stalled connection on shop
Wi-Fi made it worse, because `fetch` has no timeout of its own.

Three changes close it. The status filter now sits inside each branch of the union, and migration
`9.68` adds partial indexes covering exactly the rows the board shows — unfinished tickets by
creation time, served tickets by the time they were served. Those indexes stay small forever, so
reading the board costs what the kitchen is doing now rather than what the shop did last quarter.
The status list is written into the SQL as literals rather than passed as a parameter, because the
planner cannot prove a runtime parameter matches a partial index predicate and would quietly ignore
the index. And every poll now runs one at a time, aborts after ten seconds, and always releases its
turn — a guard without a timeout would be worse than no guard, since one hung request would freeze
the board permanently. The floor plan was also split onto its own slower cycle instead of being
fetched alongside every ticket refresh.

The kitchen queue response also carries `Cache-Control: no-store`. `force-dynamic` governs only
Next's own caching and says nothing to a reverse proxy in front of the app, and a queue cached even
for a minute is a kitchen seeing orders late with nothing on screen explaining why.

**The "last updated" pill reports the last successful fetch, not the clock.** It previously showed a
ticking clock, which kept looking healthy long after the network had died — and a kitchen board
frozen in silence reads exactly like a kitchen board with no orders, which is the most expensive
failure in this whole area. The pill turns amber when the feed is slower than expected and red when
it has stopped.

The POS and kitchen boards still use polling as their authoritative recovery path, so work appears
even if a realtime event is missed. Admin staff additionally receive persistent post-commit
order-action notifications (toast, browser notification and sound); the kitchen board's own polling
and sound remain independent, so a Redis/WebSocket outage cannot make a live kitchen queue disappear.

### Counter self-order screen (`10.144`)

The branch's rotatable `/kiosk/[token]` URL lets a customer choose `TAKEAWAY` or `DINE_IN`, select
catalog variants/modifiers and submit an idempotent proposal. The public screen cannot open a
check, send food to the kitchen, settle a bill or select tenant/branch authority. It displays an
estimate and a request code, not a pickup queue number. A PIN-authenticated `pos.sell` operator
reviews the request on `/pos/restaurant` → Kiosk. For takeaway, acceptance opens a tableless check;
for dine-in, the operator selects a real OPEN table check. Acceptance revalidates the menu and
stock and commits the normal reservation and kitchen round with the review and audit. The cashier
then settles the check through the existing POS flow. The customer screen resets after 120 seconds
of ordinary inactivity; an uncertain send retains its exact retry and masks the prior cart until
staff review. Pending proposals expire after 30 minutes; rotating or disabling the URL expires
them immediately. Kiosk payment and
unseated dine-in orders are outside this phase.

An unexpected kiosk API failure leaves the send uncertain, so the customer screen keeps the same
frozen submission body and idempotency key for a retry. Only an explicit quote change or pause
clears the attempt; a generic 409 or unverified 410 does not prove rejection or URL rotation.
Malformed JSON/status also cannot be displayed as a successful proposal. After a proposal commits, an
informational server log records its eight-character request-code prefix, status, replay flag,
tenant, branch and kiosk record ID. It does not record the URL token, idempotency key, item JSON,
customer note or an unverified physical device identity. POS accept/reject audit rows and the
branch-scoped manager trace link the request to its check, kitchen items and later payment.

On the customer review step, wide screens place the selected items on the left and a sticky request summary on the right; narrow and portrait screens stack them. The summary shows service mode, line count and estimated total beside the staff-review submit action. Removing an item updates the estimate immediately; an empty cart cannot submit. Add items returns to the catalog with the cart and service mode intact. A paused branch keeps the cart but disables submission until ordering resumes.

**Shift handoff.** Pair each Desktop Kiosk once. A branch accepts new requests while at least
one POS shift in that branch is open. Closing one of several shifts leaves ordering available;
closing the last pauses new proposals without changing the branch URL, device credentials,
maintenance PINs or existing PENDING proposals. The customer screen shows a bilingual pause and
polls for readiness, preserving an in-progress cart until its normal idle reset. The next cashier
opens a POS shift with their own PIN, checks pending request codes, and continues review through
the existing POS permission and PIN flow. Closing a shift clears the POS operator session and
prompts the next employee to verify their own PIN. An open shift is not evidence that someone is watching
the inbox; assign an operator during the pilot. The server serializes final shift close and
proposal submission under a branch transaction lock. An existing request keeps its original
30-minute expiry. Only an intentional branch URL rotation/disable expires pending proposals.
The Mobile shift-close dialog refreshes the branch count and open-shift count from device GraphQL;
an unavailable count tells staff to check the Kiosk inbox instead of displaying zero.

**One-branch assisted pilot procedure.** Assign one cashier to watch the Kiosk badge and one
floor worker to help guests; they may be the same person only while the badge remains visible.
Desktop hosts this same `/pos/restaurant` screen, including its paired-device token, shift/PIN
checks and the exact-check link; its local diagnostic journal records the kiosk API route without
URL tokens, PINs or guest notes. On mobile, Restaurant Ops → จอสั่งอาหาร uses device GraphQL to
show pending requests, search the server by the customer's code, preview the server quote and the
selected split check, confirm any changed price and the guest's table, then accept/reject using
`pos.sell`, PIN, branch scope and an open shift. The linked check opens the existing mobile check
detail and checkout; mobile does not issue/rotate the kiosk URL. Mobile polls the branch inbox
every ten seconds and alerts on new pending requests; the app still needs a real device test.
The admin restaurant-floor page shows the branch's active state and valid pending count to a
branch-scoped `restaurant.floor.manage` user, with a link to the paired POS. URL issue/rotation/
disable remain POS actions that require the open shift and PIN; the admin summary never exposes
the token. If migration `10.144` is missing, the admin card reports unavailable status instead
of claiming the kiosk is off.
For dine-in, the floor worker opens a table check before accepting. Ask the guest for the request
code, search it in the Kiosk panel, choose the exact check (including split-bill number), review
the server's latest catalog quote against the amount recorded at submission, and confirm the
guest's table/bill with the guest. If price changed, explain it and check the explicit confirmation.
The quote uses VAT-inclusive catalog selling prices before promotions and discounts. The final
amount and VAT breakdown are calculated by the normal POS settlement. Accept **only when the guest
is ready to proceed**, because acceptance reserves
stock and sends the kitchen round before payment. The service compares the preview fingerprint and
the selected check's version/table/opening time again before committing. A closed, moved or changed
check requires a new preview. An operator must not infer the table from the kiosk: the browser
never supplies one. If another person's order has opened at that table, select only the new check
after verifying the guest; never reuse the prior request or old check.

After acceptance, the panel displays the request code → exact check → current order reference and
an **Open this bill in POS** button. For takeaway, process each guest from that exact bill and
collect payment through the existing POS tender flow, including discount approval, VAT and receipt.
When pickup numbering is enabled for the branch/device, the existing queue service may issue a
pickup number **after the sale commits**. A failed queue issue leaves the sale sold; use the
existing issue-again action on that completed bill. Without numbering, staff call and hand over
by the bill/receipt. KDS READY, call, collect and receipt printing remain the ordinary POS flow.
The kiosk request code is never a pickup number or proof of payment.
From `10.153`, the cashier may confirm a **display-only** amount in the restaurant
checkout panel for a single accepted Kiosk request whose entire current check has
immutable linked lines, no member/discount, no cash rounding and no unsent items.
The guest sees the server's current order lines and amount for at most five minutes
while the check version, order, amount and OPEN/PENDING states remain unchanged.
This does not take money. Cash is handed to staff; only the existing POS settlement
records payment, receipt and tax. QR on the Kiosk remains disabled without a
bill-bound provider confirmation path; card availability is not asserted from a
store-wide account. Mixed, split, changed or unverified bills stay counter-only.
The guest's private status read requires the in-memory submission idempotency key
in a POST body; idle reset discards it. A completed sale is shown as paid only when
all linked lines and a confirmed payment still support that state. A pickup number
is shown only when the existing POS queue service issued one.
POS and the
manager trace label the proposal **BMS Kiosk** using its branch-scoped submission and
immutable check-item links. The kiosk record belongs to the shared public branch URL;
it does not identify which physical Desktop sent a request. The sales report counts
submitted/accepted requests by submission date and paid restaurant bills by POS payment
date. A bill with mapped Kiosk and other lines is mixed; a bill without mapped lines is
unattributed, not proven staff-entered. Kiosk net revenue remains unavailable because
mixed discounts and completed refunds are not allocated to source lines; estimated
customer totals are never sales.

At `/admin/restaurant-floor`, a branch manager with `restaurant.floor.manage` can search the
customer's request code in **Track kiosk requests**. The server rechecks branch scope and returns
only a bounded branch history without basket notes or device credentials. `PENDING`, `REJECTED`
and `EXPIRED` are proposals, never sales. An accepted request links to its check; the displayed
order is the **current check order**, because later kitchen rounds can replace an earlier pending
reservation. From `10.148`, the trace also preserves the **order created at acceptance** as
immutable provenance; older accepted requests may have no recorded acceptance order. `10.149`
records each accepted proposal line's check-item ID in the same transaction as stock reservation
and kitchen send. The manager trace follows each line to its current check and current order after
later rounds or split/merge, and shows kitchen and return evidence without customer notes. `PAID`
requires every mapped line to have an order item on a PAID check with a COMPLETED order and a
payment time. Partial return, cancellation, missing mapping or inconsistent evidence requires POS
review; older accepted requests have no line mapping and remain review-only. `RETURNED` requires
return quantity covering every line. Top-level payment IDs and receipt belong to the check at
acceptance; after a split, use each line's current order ID in POS to inspect its payment and
receipt. The existing pickup number appears only for a paid takeaway when issued after sale.
This trace is a lookup, not a
new sales ledger; existing POS reports and settlement remain authoritative. If a status read fails,
check the request code and exact bill at POS before re-entering anything.

The Kiosk attribution card under reports uses the signed-in reader's allowed branches even when
no branch is selected. It counts proposals by submission time, ever-paid restaurant bills by POS
payment time, and return/void events that contain linked Kiosk lines by return creation time.
Ever-paid includes a bill later returned or voided; the full-return and void cards describe
current status for bills with a proven Kiosk line separately using `voided_at`.
Only a check-item link proves Kiosk provenance. A paid bill without linked lines is unattributed,
not proven staff-entered. Return event count may include mixed returns; linked returned pieces
exclude old return rows without `pack_qty`. Payment, refunds, discounts and VAT cannot yet be
allocated to Kiosk lines, so Kiosk net sales, refund amount and source-specific tax remain unknown.
The public estimated menu price must not be described as before VAT: POS prices are configured
inclusive, and the POS alone finalizes the bill and tax breakdown.
New assisted Kiosk proposals after migration `10.156` reject reuse of the same
idempotency key for a different normalized basket, service mode, branch or
submitted catalog quote. Existing proposal rows compare their frozen basket.
New Android submissions include quote version `1` in the replay identity;
older saved submit bodies retain the prior hash format for exact retry.
This does not make a quote a POS payable total or reserve stock; the separate
QR branch preference remains default-off with no settlement path.
The manager request trace now requires an active confirmed POS payment and a
non-voided completed order before labelling linked lines PAID. A voided or
payment-evidence-missing line needs POS review, and its pickup status is hidden.

Before closing a shift, check the server pending count and resolve or hand over pending request
codes. Closing the last POS shift temporarily pauses new kiosk requests; it does not disable the
branch URL or expire pending requests. The next cashier opens a shift with their own POS PIN and
checks the same branch inbox. If the pending count cannot be loaded, treat it as unknown and check
the inbox before closing. On a network/POS/KDS/printer failure, use
the request-code search and exact check link to determine whether acceptance already committed
before typing an order again. A lost response can replay acceptance without creating a new check;
do not automatically retry an uncertain kitchen print job. Check the physical tray and Desktop
print journal, then use its manual retry flow. If a guest leaves without paying, a manager handles
the open check via the normal cancellation/void path; a paid refund/return stays on the POS path.
The public screen clears state after two idle minutes and shows a status-poll error instead of
continuing to claim it is waiting. After a browser restart or refresh, it does not restore another
guest's basket or note; ask staff to search before starting a second order. An old/revoked URL
returns HTTP 410 and replaces the pending screen with a terminal staff-help message; a temporary
poll/network error remains retryable. The starting price on a menu card uses only active,
sellable sizes at that branch; unavailable sizes cannot be chosen. Recipe sizes do not require
their own direct stock. The displayed amount remains an estimate.

The red-and-white customer screen shows the shop's own menu, never demo dishes or promotions.
`listRestaurantMenu()` selects active `RESTAURANT_POS` products for the token's branch. Its exact
`bms_products.category` text supplies category filters only when a visible menu item has that value;
the editable `bms_product_categories` list feeds the product form but is not inferred from a kitchen
station. An uncategorized item remains under All. The dining choice stays ahead of the menu; customers
can see real catalog cards before choosing but cannot add an item until choosing dine-in or takeaway.
On wide screens a compact introduction and catalog sit side by side, while narrow screens put the
catalog immediately after a short introduction. The introduction uses the first sellable menu image and
the cards use `listPrimaryProductImages()` from the shop's catalog; missing/failed images fall back
to a neutral food-and-drink graphic. Card starting prices use the same branch stock-policy/active-size
calculation as Restaurant POS. Opening a card fetches the selected size, base price and modifier
groups from the public detail API; the cart and modal are estimates, with no authoritative client
pricing. The header instructs customers to
ask staff for help; it does not pretend to send a service call. A sticky cart and item dialog provide
large touch controls, keyboard focus/close handling and Thai/English UI. The current kiosk route
does not take payment, select a table, print a ticket or estimate wait time. Reset invalidates
in-flight detail/submit/status responses so a late reply cannot restore the previous guest's data.

**Pilot gate:** a local disposable restored-DB fixture passed the recorded Kiosk and restaurant POS
suites in the [2026-12-07 connection/printer ledger](../architecture/kiosk-backend-printer-recheck-2026-12-07.md).
Target database/migration sign-off and live touch/POS/KDS/receipt/queue tests remain open.
Fixture, typecheck, build and source-level contracts do not authorize customer traffic. The public
route bounds JSON to 32 KiB while streaming, and the Caddy ingress caps that route at 32 KiB.
Kiosk rate limits use Redis counters shared across instances and return 503 when Redis is
unavailable, rather than a process-local fallback. A global and token-digest counter are used;
client-supplied `x-forwarded-for` is ignored for kiosk throttling. The global ceiling needs a
multi-branch load test before broad rollout. Retention/cleanup and fleet monitoring remain
multi-branch work.

**Standalone Desktop Kiosk shell (`apps/kiosk-desktop`, `10.146`; assisted pilot).** The customer
window loads only the exact approved `/kiosk/[token]` or `/retail-kiosk/[token]` URL in a sandboxed Electron
renderer with no preload, POS pairing, cashier PIN, IPC bridge or payment access.
The local red-and-white setup/PIN/recovery screens are a separate renderer. A
branch-scoped `restaurant.floor.manage` administrator registers each kiosk
device at `/admin/restaurant-floor`, receives its dedicated one-time
device credential, and sets its own 6–8 digit maintenance PIN. Multiple active
screens in one branch share the same public ordering URL; adding a device does
not rotate that URL or expire pending proposals. Staff install each credential
on its named touch machine only. Revocation, credential rotation and PIN changes
affect only the selected device. Rotating or disabling the branch URL affects
every screen in that branch and expires pending requests under the existing rule.
The backend binds the credential and URL
to the same active branch, displays server-derived shop/branch names for staff
confirmation, and rechecks the binding before saving/opening the customer page.
The credential is stored with the OS secure-storage facility; the public URL
alone cannot verify the PIN. On Linux, only an identified Secret Service/KWallet
backend may store the credential; `basic_text` or an unknown backend opens
recovery without replacing the saved record. A late setup/PIN or recovery
response cannot restore a cancelled staff action or open an old guest.
The maintenance PIN unlocks local settings only, for two minutes; it cannot
review proposals, issue URLs, open checks or take payment. Cashier PINs
remain at `/admin/pos-devices` and retain the POS authorities.
After pairing, cold start or discarding a guest window (including reload,
crash and minimize), both workflows require an operator declaration that
recent/pending POS requests were checked and a fresh server-verified
maintenance PIN before a new guest session. This declaration is not server
proof of POS review and the PIN grants no POS sale authority. Press
`Ctrl+Alt+K` on the kiosk hardware to enter the local PIN screen; the recovery
screen also offers staff settings behind the same PIN. A revoked device, rotated
URL or missing PIN closes the guest window. A transient heartbeat network
failure leaves the current Web guest and cart alone; its own API errors remain
visible. A rotated device
credential requires OS administrator recovery and reprovisioning. Staff search
the request code in POS before any manual re-entry. Restored-DB, physical
USB-touch, KDS and payment acceptance remain pilot gates.
The local shell names the reason and next action separately for a wrong-branch
URL, rotated/closed URL, changed or missing maintenance PIN, locked PIN,
HTTP 429, Redis admission 503, network timeout, server 5xx, secure-storage
failure and renderer crash. HTTP 429 does not mean the PIN is locked. A late
customer-page load cannot take focus from a PIN or recovery screen; leaving
settings creates a fresh guest session.
Catalog images may use external URLs; the customer route and native guest
strip the kiosk URL from external `Referer` headers while keeping the Web image
fallback for a failed image.

**Installer distribution (`10.147`).** A branch manager with
`restaurant.floor.manage` and branch scope selects the branch at
`/admin/restaurant-floor` → Kiosk devices → Install BMS Kiosk. Only a platform
administrator uploads a Windows x64 NSIS draft and publishes a verified release
for that branch. The release is separate from public Android/iOS links and
Retail Local POS packages. The private download API checks the admin session,
permission and branch again; the kiosk URL, device credential and maintenance
PIN grant no download authority. The manager sees version, minimum OS, size,
SHA-256 and release notes. IT compares the downloaded hash and verifies the
Authenticode signature and approved signer before installing, upgrading or
rolling back under the same OS account so encrypted configuration persists.
The platform sets `BMS_KIOSK_APPROVED_SIGNER_THUMBPRINTS` to the verified
40-character SHA-1 Authenticode certificate thumbprint (comma-separated for a
planned certificate rotation). Publish re-verifies the actual stored binary
and signer; download fails closed if the recorded signer is no longer approved.
An unset or malformed allowlist blocks publication and downloads. Linux
`osslsigncode` verification currently does not extract a signer thumbprint, so
publication needs a Windows verifier until that path is implemented and tested.
Unsigned, hidden, draft and corrupt artifacts are not distributed. The
previous locally built installer was `NotSigned`; signing, restored-DB tests
and installation on pilot hardware are still required before any live use.

Before the first live pilot, apply and verify `10.144` through `10.156` in order on the target
restored database; the local fixture checks in the 2026-12-07 ledger do not sign off that target. Exercise the
following with a paired POS, an open shift and a separate touch screen. Use test products and
reverse test bills through the normal POS flow; do not run these checks against live customer data.

| Test | Expected result |
| --- | --- |
| Open and rotate the kiosk URL | Only the new URL opens; pending requests on the old screen expire; the token is shown once. |
| Browse both modes, sizes and required modifiers | Only RESTAURANT_POS menu items appear; unavailable menus are disabled and required choices are enforced. |
| Add multiple items, remove one, try a 21st line, leave screen idle | The estimate changes; the 21st line is refused; ordinary idle resets after 2 minutes. An uncertain send masks the old cart but retains the exact retry for staff recovery. |
| Submit the same request twice or lose the first response | One proposal exists; the same request code is returned. |
| Accept takeaway with an open shift and `pos.sell` PIN | One tableless check and kitchen round are created; payment is still due at the POS. |
| Accept dine-in without an open table check | Acceptance fails without a reservation, kitchen ticket or partial bill. |
| Open a table, select its check and accept dine-in | The items join that check; the existing reservation and kitchen round are replaced atomically. |
| Change price, mark sold out, or exhaust stock between submit and accept | Staff see the changed server quote and must reconfirm price with the guest; sold-out/stock failure rolls the whole acceptance back. |
| Use a wrong PIN, a user without permission, a different branch device, or a closed shift | Review and management are denied; the proposal remains unchanged. |
| Reject with a reason, then retry accept; rotate with a pending request | Rejected/expired proposals cannot create a bill; customer and staff status reflect the decision. |
| Settle both accepted check types, then return or void through the POS | Existing tax, stock, payment and refund rules hold; the kiosk itself never takes payment. |

Record the actual touch size, resolution, OS/browser, USB touch calibration, network path, receipt
printer/KDS connection, test operator, date and any failed case. Start with one branch and one screen;
enable for customers only after the database and hardware cases pass.

### Table QR self-ordering (`9.60`)

The floor editor issues one permanent QR URL per table and can download, print or rotate it. The QR
is a locator, not a dynamic order id: after scanning, the server finds that table's current OPEN
check and creates an HttpOnly session tied to that exact check. With no open check, the guest sees a
waiting screen and cannot submit. Closing the check revokes its sessions, so the same browser cannot
order for the next party; rotating a damaged or leaked QR invalidates the old printed code.

"Closing" here means a **terminal** status — `PAID` or `CANCELLED` (`9.62`). `CLOSING` is the
reversible settlement claim a register takes the moment the cashier presses checkout (`9.48`), and
`9.60` originally treated it as a close: one mismatched payment marked every waiting proposal
`EXPIRED` and cut every phone at the table, permanently and invisibly, because the staff inbox only
lists `PENDING`/`ACCEPTED`/`REJECTED` and the reopen path never restored anything. Issuing the QR is
also branch-scoped now: `restaurant.floor.manage` says a person may edit floors, not which branch's,
so every floor operation resolves the owning branch — from the area or table row when that is all the
argument carries — and refuses one outside the caller's `bms_user_allowed_locations` scope.

The mobile menu uses the same `RESTAURANT_POS` surface, variants, packs, modifier rules and temporary
sold-out state as the register. A submission contains structured catalog codes, not prices or
tenant/table/check identifiers, is capped and idempotent, and remains `PENDING`. Displayed prices are
estimates because promotion, tier, stock and recipe checks run again during acceptance.

The QR inbox on `/pos/restaurant` is branch-scoped to the authenticated device. A PIN-verified
`pos.sell` operator accepts or rejects the whole proposal. Acceptance adds the
lines, replaces the whole-check stock reservation, creates the normal kitchen round, records the
review and audit, and commits once. Failure leaves both proposal and check unchanged. A dish the
branch marked sold out that day is refused at acceptance with the dish named, because acceptance is
an intake, not a recalculation. Existing
unsent staff draft lines must be sent or removed first, preventing an unrelated draft from riding
along with the accepted QR round. The pending-proposal count per check is capped, so one phone
cannot push real orders off the 100-row inbox during a service. The register's badge for waiting
proposals refreshes from every screen, not only while the QR tab happens to be open. If the party moves, the proposal retains its scan-time table
snapshot for referential integrity while the staff inbox displays the check's current table; the old
browser session no longer matches that moved check and the guest must scan the destination QR.

The same ready QR page keeps a floating staff-call bell above the bottom navigation on every tab.
Guests choose water, cutlery/tissues, the bill, menu help, or a short free-text request. The request
uses the existing table session as authority, is idempotent and rate-limited, and does not create an
order line or kitchen work. A table cannot send another call until staff acknowledges the current
one; the database unique index enforces this across multiple phones. `/pos/restaurant` shows a live
branch-scoped badge and service-call board from every screen. A PIN-verified `pos.sell` operator
acknowledges the call (the guest may call again) and marks it complete after helping the table.
Closing or merging the check expires any call still active, while a reversible `CLOSING` attempt
does not.

Known boundaries remain: delivery aggregators such as GrabFood require their official API/webhook
contracts and credentials; no mock adapter is presented as live. Reservations/queue numbers,
split/merge **checks** (payment split is supported), centrally managed station-printer profiles
and offline-first sync are separate modules. Receipt and kitchen hardware remain browser/OS
driven. If re-reserving fails while
a later round is being sent, the replacement now rolls back as one transaction: the previous PENDING
order, its idempotency key, the ingredient reservation and the already-sent kitchen lines remain
unchanged. `createOrderInTx()` exists specifically so cancelling the superseded reservation and
creating the new whole-check snapshot share the restaurant transaction; its public `createOrder()`
wrapper still owns BEGIN/COMMIT for every ordinary caller. Cancelling a check uses the same rule —
order cancellation, released stock, stopped kitchen tickets, closed check and audit commit together.

Returns, goods receiving, deposits, gift cards/store credit and credit sales all still live on the
retail register, so the restaurant surface links back to `/pos?surface=retail` instead of trapping the
shop on the floor plan.

### Who can approve this

Ten counter actions need someone with the right permission, and six of them need a second person to
walk over and type a PIN. Every one of those pickers used to filter the staff list on "has a PIN"
alone — never on whether that person could actually approve _this_ action. So the sequence at the
counter was: pick a name, fetch them, they type their PIN in front of the customer, and only then
the server answers "ไม่มีสิทธิ์". The system knew the answer before the name was picked.

The session now carries `approvers`: everyone who holds at least one counter-approval permission,
with the set they hold. This is deliberately **not** the same list as `cashiers`, which is filtered
to `pos.sell` — a manager who never stands at a till has no `pos.sell` and would vanish from the
approver list while being the only person in the shop who can approve. People who hold the
permission but have not set a PIN are still listed, disabled, saying so; disappearing without a
reason is what sends staff to ask why the right person is missing.

A refusal now names the job in words a cashier uses and the roles in _this_ shop that hold it —
never the raw permission id, which means nothing at a counter. A job another person can approve ends
with "ให้คนที่มีสิทธิ์เดินมากด PIN อนุมัติ"; a job that only a permission grant can unlock ends with
where to grant it. Two rules the code keeps: `Administrator` holds every permission implicitly and
has no rows in `bms_role_permissions`, so it must be added by name or the owner disappears from the
answer; and the pharmacist gate is a **licence**, not a permission, so its refusal is worded
separately — telling staff to "ask for the permission" would be untrue about dispensing medicine.

**The filtered list is UX, not a gate.** Every route still re-checks the approver's permission
server-side. `scripts/pos-approvals-contract.test.mts` keeps the screen and the counter reading the
same permission, and fails if any picker goes back to filtering on a PIN alone.

**A field the register sends is not a field the server receives.** `parsePosSaleLines()` is an
allowlist, so anything it does not name is dropped between the screen and `recordPosSale` with no
error on either side. That is how `9.40`/`9.41` shipped broken: `modifierCodes` was discarded, so a
menu sold with an option deducted the plain recipe and produced a kitchen ticket that never mentioned
the option, and `scaleBarcode` was discarded, so a weighed line was priced as one base unit and every
such bill died on `PAYMENT_MISMATCH`. Adding a line field means adding it to that parser, and pinning
it in `scripts/pos-contract.test.mts` — a DB contract that calls `createOrder()` directly never
crosses the route and will not catch it.

# Restaurant chat and online orders

Customer chat first creates a request for staff review (`REQUEST_RECEIVED`), without reserving
stock or requesting payment. Staff review/contact the customer and confirm the agreed quantities
through `restaurantRequests.ts`; only that confirmation creates the order and signed checkout.
The paid-order acceptance below is a later step that creates kitchen work.

Restaurant chat orders carry an explicit active branch, `DELIVERY`/`PICKUP`, and an optional promised
time. Paid orders appear in the **ออร์เดอร์เข้า** tab at `/pos`; staff must accept an order before its
kitchen tickets are created. The tab is scoped to the POS device's branch. Managers see the same
fulfilment metadata on the admin orders page. Structured weekly hours and the temporary whole-shop
pause live in Store Profile; the customer assistant refuses clearly while paused or closed.

These branch, fulfilment, acceptance and kitchen-queue rules apply only to
`business_archetype = 'restaurant'`. A cafe configured as `food_beverage` still supports AI chat and
ordinary online ordering—including catalog-backed modifier codes—but keeps the retail order flow and
does not silently inherit restaurant hours, branch selection, or kitchen acceptance.

Signed checkout derives pickup eligibility from the persisted order's `fulfillment_type`.
PICKUP requires the recipient name and phone, but neither an address nor a shipping fee;
customer-profile shipping recalculation excludes PICKUP and POS orders. The checkout displays
the verified branch and hides saved delivery addresses. Staff explicitly confirm **handover at
the shop** after checking the recipient; the existing locked PACKING -> SHIPPED stock transaction
is reused without creating a carrier shipment. Payment alone never means food is ready.
See [restaurant/cafe readiness](restaurant-cafe-readiness.md) for the tested scope and launch limits.

Staff can cancel individual incoming-order lines from the same POS tab. The server infers
merchant-caused cancellation when that branch has marked the menu sold out, otherwise the operator
must record merchant or customer cause. The shared return engine reprices remaining quantities,
re-evaluates coupon eligibility, releases only the cancelled reservation, reverses proportional
loyalty/credit, closes only matching kitchen tickets, writes the audit, and creates non-cash refund
allocations atomically. Pending refunds and their age are actionable in POS and mirrored on admin
orders; completion requires a real transfer reference and can be performed only by an authenticated
register at the order's branch. If the operator identifies a merchant stock-out, POS offers to mark
that exact menu unavailable for the branch after the cancellation succeeds.

Restaurant delivery deliberately uses the existing flat shipping configuration and prepaid order
lifecycle. COD is not part of this rollout. For an in-house rider, select carrier `OTHER` and record
the rider name in tracking; live parcel-carrier adapters are not inferred. Sample restaurant data
offers a quick menu with no ingredient recipes by default and an opt-in recipe set for operators who
want ingredient-level depletion.


## Paper document controls and period archives (10.60)

On **Sales tax**, the document-controls card operates on the current server-backed document list.
Use the existing month/search/page controls to locate older sources. Staff first reviews a server
preview, then explicitly confirms; changed data requires a fresh review. Retries keep the same key.

- **Substitute**: `tax.document.issue`, active FULL/CREDIT_NOTE/DEBIT_NOTE, customer request/evidence
  and reason. Records consecutive substitute number, processing date, issuing staff and snapshot;
  print includes a signature line. The operator signs and retains the evidence and annotates the
  retained copy. Sales reports receive a zero-value note in the processing month. This does not issue
  a new invoice or move money.
- **Buyer correction**: `tax.document.adjust`, completed/non-void/non-returned bill without earlier
  adjustment notes, recovered/cancelled original confirmation and evidence. Issues a new FULL number
  with original document date, seller and monetary values, links and cancels the original in one
  transaction. The action retains the original view and the corrected view. Report value stays on
  the original document; the replacement is zero-value and the processing month gets an annotation.
  This date rule is only for correction, not a changed first-invoice tax point.
- **Price debit/credit note**: `tax.document.adjust`, intact completed FULL source, stated affected
  goods/services, evidence and event date. Enter positive taxable base/exempt differences; server
  derives VAT at the original rate and checks cumulative credit limits per tax bucket. Event must be
  current month, or previous month with a necessary-delay reason. These are **tax-document-only**
  records, not refunds, inventory receipts or AR entries. Accounting must reconcile corresponding
  cash/receivable actions separately. POS refuses subsequent automatic returns on price-adjusted
  bills to prevent refunding the unadjusted basket; such cases require accounting reconciliation.
- **Electronic documents**: paper substitutes/adjustments/corrections refuse e-Tax-enabled shops or outstanding/
  sent provider submissions. They do not pretend to send provider corrections. These paper records
  are excluded from electronic enqueue/backfill. Existing PDF email remains a copy, not e-Tax.
- **Period archive**: `tax.period.close` plus `expense.view`; select one establishment and a completed
  past month. Resolve sales-report exceptions, review both VAT reports, then save an immutable version.
  The archive has print and JSON download. Viewing detects drift from current source data; a new
  reviewed version with reason preserves all previous versions. This does not submit PP.30, lock
  every operational ledger, or claim a filing has been accepted. Archive reads need both source
  permissions and current branch access. Lists show at most 200 entries for a selected month.

New full/credit/debit documents preserve print snapshots so changing store identity, catalog labels
or calendar era does not rewrite them. Historical documents without this snapshot retain the prior
fallback behaviour; the system cannot reconstruct facts that were never recorded.

Tax-point changes remain pending in [tax-accounting-review.md](tax-accounting-review.md). In this
round the user requested no database use: migration 10.60 has not been applied and transactional SQL,
RLS, grants and concurrent calls have not been proven against PostgreSQL.


10.67 actual costing adds append-only valuation evidence to the existing stock movement transaction.
It does not change authoritative line_amount, payment totals, reservation semantics or refund timing.
A receipt uses PO unit cost; shipment uses branch moving weighted average; a physical POS return
restores original consumed value. Cost recovery needs structured order-item/return references and
never uses today's catalog cost. Net-profit reporting deduplicates only a uniquely matched credit
note whose amount/VAT agrees with the saved return snapshot. Unverified legacy evidence remains a gap.

New non-VAT POS settlements also freeze an exempt revenue bucket with the shared VAT calculator,
without issuing a tax document. Later store registration changes do not rewrite this evidence.

10.70 extends N-for-price to an optional variant and sales surface. Scope is enforced by scan,
order settlement and shared web/native cart pricing. Other variants retain normal tier pricing;
publication can select branch and schedule, and preserves exact tax-inclusive customer amounts.
With 10.71, active schedules for a SKU/branch may be adjacent but cannot overlap. A future
publication ends its predecessor at the new start time; expired/future rules do not apply now. Catalog checkout remains VAT-inclusive; exclusive planning input is converted before review.


Mobile/Desktop pricing verification (10.71–10.72): both clients use branch-resolved scan prices
and the shared variant-scoped promotion calculator. Rescanning an existing cart line replaces its
price snapshot; Desktop rechecks every line before requesting review of a changed cart. Native cart,
checkout and confirmation show product-level discounts explicitly, including free lines; member,
coupon and points discounts remain at bill level. The server still revalidates at settlement.
Administrative cost opening, Menu Engineering and menu-profit review remain admin-web workflows,
not new native POS screens. A disconnected client cannot know a newly published price or schedule;
its existing emergency cash queue/review rules still apply. These changes do not supply missing
opening valuation evidence or certify Windows/Linux hardware, native mobile devices, or printers.
