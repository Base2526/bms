# BMS POS+ Desktop

Windows, Linux and macOS desktop shell for the existing BMS POS+ surface. The backend remains
authoritative; this app does not contain a database or a second settlement path.
The current `0.2.14-pilot.13` build is an internal pilot, not a certified shop release: installers
are unsigned and real printer, scanner, display, reconnect and OS-keystore acceptance is still open.

BMS POS+ Cloud and BMS POS+ Hybrid POS are one product. This desktop shell is currently a cloud-connected POS
surface within it; **Emergency Offline Mode is mobile-only**. The shell must not be sold as a local
server or full-offline register until it has an encrypted queue, the same server revalidation and
recovery guarantees, and its own failure-mode evidence.

## Operator language (Thai / English)

Choose Thai or English in setup, the native Language menu, or POS Settings → Display → Language.
The cashier PIN screen also has a small Device settings entry for changing language before sign-in. The shell
stores a validated preference in `userData/language.json`, separately from encrypted pairing.
Hosted POS uses the existing `I18nProvider` and a persistent `lang` cookie, with an origin-checked
IPC bridge to keep the shell and register language in sync. Old hosted deployments without this
bridge retain their existing language behaviour until the web app is updated.

Setup, startup recovery, custom and standard native menus, register checkout/settings and the embedded legacy
return/receiving/deposit/shift tools, board-game workspace, customer display and queue board use
bilingual authored copy. Restaurant keeps its existing dictionary under the same provider. Switching language
does not reload the register or clear PIN, cart, tender or pending transaction keys. Standard menu
roles (File/Edit/View/Window, Copy/Paste, Quit and related actions) are relabelled after Electron
expands its default menus, preserving native actions and shortcuts. OS-provided service entries,
external admin pages and raw server/user text retain their own language; receipt language and queue
announcement voice remain separate store/device settings.

The shared operator catalog is `apps/web/i18n/pos-client.json`; the dependency-free shell catalog is
`renderer/locale.cjs`. Keep interpolation data verbatim. Tests cover persistence, native labels and
that every literal `posText()` message in `src/` and `renderer/` has an English entry (a missing one
falls back to Thai silently); the preload bridge is tested by loading the real `preload.cjs`;
browser smokes cover setup at desktop/compact widths, language changes and retained inputs.

The customer display and queue board follow the register language while already open, using a
same-origin language-only channel without extra credential IPC. Queue voice language and receipt
language retain their separate settings. Rapid language changes keep the latest selection even if an
earlier preference write fails.

## Current milestone (0.2)

- first-run server and device pairing;
- pairing verification through the existing device-scoped `/api/pos/session` endpoint;
- pairing links with an invalid or cleartext remote server are rejected; a bare token may still
  use the server entered separately;
- one-time pairing (M2, [local-pos-server-lan.md](../../docs/architecture/local-pos-server-lan.md)):
  a `pcd_` code or a v2 QR link is redeemed at `POST /api/bms/pos-pairing/redeem` for the device
  token. A QR `fp=` shop-CA pin is enforced by `setCertificateVerifyProc` (`src/cert-pin.mjs`) for
  that host only. Each attempt uses a fresh in-memory session because Chromium caches certificate
  verdicts, and the app relaunches once if this run already trusted that host under a different pin.
  A typed code to a private IPv4 address whose certificate is not publicly trusted shows the issuer
  fingerprint for the operator to compare with `/admin/pos-devices` before it is accepted;
- device token encrypted at rest with Electron `safeStorage` (Windows DPAPI, Linux Secret Service
  or KWallet, and macOS Keychain); Linux refuses Electron's insecure `basic_text` fallback;
- locked-down Electron window with context isolation, renderer sandboxing, origin checks, and a small
  allow-listed IPC bridge;
- the new `/pos/app` renderer uses the same cashier/shift/catalog/scan/sale GraphQL operations and
  platform-neutral flow, payment, pricing, timeout, and idempotency helpers as the iOS/Android client;
- first-class desktop flow: device verification → cashier PIN → shift gate → catalogue/scan → cart →
  payment/split payment → receipt;
- specialised flows that have not yet moved into the new renderer (returns, PO receiving, deposits,
  shift management, settings, restaurant and board-game operations) hand off to the existing
  server-authoritative POS routes. Nothing is hidden or duplicated, and settlement still has one path;
- a **pharmacy** register always sells in the full sell workspace, never the compact `/pos/app` sell
  screen: the pharmacist review queue, pharmacist PIN at the counter and clinical evidence live only
  there, and the compact screen sends every pharmacy field as null. The customer display follows
  whichever workspace is visibly selling;
- rollout is backward compatible: the first connection probes `/pos/app` with `HEAD` and falls back
  to `/pos` only when a paired pre-rollout server confirms HTTP 404; the selected route is stored
  beside the encrypted pairing so later launches open immediately, then refresh compatibility in
  the background for the next launch without replacing an active cashier screen;
- paired startup paints a local connection screen before probing the server, bounds the compatibility
  probe and page navigation with timeouts, and offers retry or re-pair recovery instead of leaving the
  native window on its background colour when the network or web deployment stalls;
- full POS navigation and explicit full reload show a bundled loading cover while the hosted page
  starts. A read-only, main-window DOM probe accepts only a visible route-specific register surface
  with an operator control; HTTP 200, `loadURL()` and `did-finish-load` alone do not dismiss it.
  The probe also supports older hosted versions without a new server bridge. If usable UI does not
  appear within 45 seconds, the local recovery screen offers Retry and safe diagnostic reference
  `POS_UI_NOT_READY`. Retry reloads UI and checks connectivity; it never replays a sale, payment,
  or print. Cashiers should check recent transactions before repeating an uncertain action. Pairing
  and its encrypted credential remain intact. Main-frame network/5xx and renderer-crash recovery
  remain separate; a failed subresource does not displace a working register;
- the local journal also records a failed or uncertain receipt or kitchen print as a code (`src/print-diagnostics.mjs`),
  without printer name, address, content or driver message, and never prints again by itself;

  In local development, Next.js can restart when it approaches its memory threshold. A later HTTP
  200 response does not prove the client rendered. Investigate the dev server's memory and logs
  separately; increasing Docker RAM can reduce restart frequency on a constrained machine, but it is
  not the Desktop recovery mechanism and must not change production settings without measurements.
- first-run setup on **Windows, Linux and macOS** shows a quiet link under the pairing field,
  "ยังไม่มีลิงก์? …", whose target is decided by the main process, never the renderer. When this
  machine runs BMS POS+ Retail Local (macOS installation receipt, or a 1.5-second probe of the fixed
  loopback `/admin/login`) it reads **สร้างจากระบบหลังบ้านบนเครื่องนี้**: the app checks the local
  `/admin/login` (eight-second limit, no credentials or redirects) and opens `/admin/pos-devices`
  in the system browser, which still requires the normal admin login. On macOS it first validates
  the receipt/root-owned controller and starts the managed server when needed; Windows/Linux use
  the service already started by the installer, never elevate or execute a user-writable startup
  script. Otherwise (a POS-only machine) it reads **สร้างจากระบบหลังบ้าน BMS POS+** and opens the cloud
  login `https://bms.jachoei.com/admin/login`. Only the local target fills an empty Server URL, and
  neither ever overwrites a remote URL or pairing link;
- retail, restaurant, board-game, customer-display, and cashier-manual POS routes remain hosted in
  the desktop shell;
- one register owns at most one customer-display window: settings can keep it off, automatically use
  the first display other than the cashier screen, or remember one explicitly selected display;
  hot-plug changes are reconciled, the customer window has no preload/IPC bridge, and `/pos/app`
  publishes its cart and server-confirmed payment result over the existing same-device
  `BroadcastChannel`;
- Windows NSIS, Linux AppImage/DEB, and macOS DMG package configuration.
- fixed 100% renderer zoom on every platform and child POS window; Electron zoom shortcuts, wheel/
  pinch zoom, macOS trackpad pinch at Chromium startup, and menu roles are disabled while OS
  accessibility magnifiers remain available.
- across retail, Restaurant, and Board Game surfaces, `Command/Ctrl+R` refreshes authoritative data
  inside the current content workspace without destroying the shell, operator PIN or shift context;
  `Command/Ctrl+Shift+R` is labelled as the explicit full application reload for recovering a stuck
  screen. The same explanation appears in the POS help surface, and older web deployments fall back
  to a full reload when they do not expose the content-refresh bridge.
- restaurant provider/chat orders are polled from the existing device-scoped incoming-order API on
  every restaurant screen (including while the shift is closed), appear as a persistent rail badge and prominent action banner, and use
  the existing per-device sound settings. A newly actionable transition (accept, hand-off, expired/
  cancelled provider state, or failed/manual provider synchronization) can also flash the native taskbar and
  show a generic OS notification while the cashier window is unfocused; no provider, customer or
  order payload crosses that IPC boundary or appears on a lock screen. The cashier renderer remains
  active while minimized so realtime and bounded polling can still raise that attention. Provider
  terminal state and missed acceptance deadlines suppress stale accept/handoff controls, and the web
  workflow uses the existing cancellation/refund path; the native shell still owns no order action.

ESC/POS USB/LAN printing, cash-drawer control, signed releases, auto-update, and extending Emergency
Offline Mode to Desktop are separate rollout milestones.

Operations quality holds share backend usable-stock checks with Mobile: scan/variant results and
direct-stock restaurant menus exclude held/expired lots. HOLD/RELEASE enqueue the existing branch
inventory invalidation. The compact Desktop catalogue refetches its current search on availability
events without resetting the cashier, cart or payment flow; scan and settlement still revalidate.
Generic transfer/count commands return a reviewable quality-hold result after full rollback.

### Operator-initiated update notification

An ordinary application update does not expire or rotate the POS device token. The backend checks
the active device and stored token hash, with no expiry or app-version condition. Issuing another
token for the same device replaces that hash immediately. A different/restored server database can
also reject an otherwise unchanged local token; do not infer expiry from a red banner alone.

The shell restores `pairing.json` from Electron's stable user-data directory using the OS keystore.
Keep the same application identity, OS account and secure-storage backend across upgrades. Only a
missing file means first-run setup. An unreadable, malformed, unsupported or undecryptable existing
file now opens the local recovery screen, retains the original file, and offers **Retry** to read it
again after the store is unlocked. The installer handoff cannot replace that unreadable pairing.
The existing explicit **Change server** action removes pairing; it is not the first step for a
temporary storage or network failure.

Pairing-file reads, writes and removal share one ordered queue. A background route-cache write must finish
before an explicit unpair removes the file, so it cannot restore the old token afterward. Concurrent
writes cannot overwrite each other's temporary file. A failed write reports failure to its caller
without blocking a later removal or retry; tests cover delayed writes and rename failure. A reopened
window waits for pending removal before restoring credentials. Overlapping restores share the
one-use installer handoff, and an old read cannot replace a newer pairing or storage-recovery state.
`--pairing-handoff=<path>` is honoured only for the basenames the Retail Local installers write
(`pairing-handoff.json`, `bms-pairing-handoff.json`, `pairing-handoff-<hex>.json`); any other path is
ignored and never deleted (the consumer removes the file it reads).
If removal fails, the shell restores the live credential and customer display, reports a readable
error, and all three POS surfaces preserve the operator and draft. Startup recovery buttons remain
usable after a denied or failed action; they never report removal success on failure.
Successful unpairing acknowledges removal before invoking the renderer's cleanup callback, then
accepts navigation completion only from that same cashier frame. This prevents unloading the
renderer before it clears the operator and drafts. A five-second fallback opens setup if the
renderer stops responding; older clients retain the original immediate setup flow.
Unpair and closing the cashier window also close every `/pos/manual` and legacy
`/pos/queue-board` popup the register opened, so none keeps running on the old pairing.

Server rejection text identifies HTTP 401 without claiming expiry; HTTP 403 asks for permission
review without recommending re-pairing. Neither response automatically removes the saved token.
If the cashier page later fails to reload because the server or network is unavailable, or its main
document returns HTTP 5xx, Desktop shows its bundled recovery screen with Retry and Change server
instead of leaving Chromium's blank page. Cancelled navigations and failed subresources do not replace a working register; Retry retains
the existing pairing and device token. If Retry is pressed while the failed navigation is still
settling, Desktop waits for it before trying again and ignores the queued retry after the cashier
page, pairing, or main window has changed.
Record the exact message/status, old/new versions, server host, OS and whether installation was in
place when investigating an upgrade. Never include the token, encrypted record or cashier PIN.

First-run pairing and startup now share a five-second timeout covering response headers and the
session body. An HTTP 200 proxy/login page or a response without a device id/code is not a verified
pairing. Concurrent pairing attempts are bounded, and a verification that outlives its setup frame
cannot save a credential. Closing/changing the cashier window invalidates old startup work; a late
probe cannot replace the new setup/recovery screen. Dock activation on macOS and second launch on
all platforms reopen the cashier even if a manual/utility window is still open. A stale macOS
local-server probe cannot start recovery after unpairing. Display hotplug while the cashier is
closed cannot reopen the customer display by itself.

The 2026-11-30 source audit passed 185 desktop Node tests, lint and the Windows Electron setup/
recovery smoke. It did not exercise a paired shop, physical receipt printer, scanner, external
display, signed installer, or OS keystore on Linux/macOS.

The 2026-11-05 recheck passed 116 desktop Node tests, syntax checks, and 3,378 DB-free web tests
(two skipped). The Windows Electron smoke covers setup/recovery, reopening the cashier while a
utility window survives, failed recovery actions, and real IPC cleanup before unpair navigation.
A Windows x64 unpacked build passed the packaged-source check. Linux
and macOS behavior is covered by platform cases in the tests; native keystore/installer checks
still require their own OS runners. No installer was published by this recheck.
Web typecheck and production build passed. The browser smoke covers 14 cases at 1440px/390px:
failed unpair and retry on retail, compact Desktop and restaurant settings, missing-token recovery
on both retail surfaces, and the Thai/English manual. These browser checks use isolated API/bridge
fixtures and verify visible errors plus retained state; they do not contact a real shop.

The 2026-11-03 audit passed desktop syntax checks, all 91 Node tests after the second review, and the Windows Electron setup/
startup smoke including storage-recovery text at 1100x760 and 700x900. The 50 desktop pure-contract
tests and Web typecheck also passed. `/admin/manual` was opened in Chrome at 1440px and 390px in
Thai and English with browser-only API fixtures; the new guidance rendered without page errors.
Saved-record/decryption tests
use fixtures; they are not certification of an installer upgrade or a macOS/Linux keystore. Native
upgrade testing must confirm the same device remains paired under the same OS account before and
after installation, and cover locked-store recovery and revoked tokens separately.

The `/pos/app`, `/pos/restaurant` and standalone `/pos` headers have a download icon in Desktop
only. Pharmacy uses the full sell workspace embedded in `/pos/app`; embedded workspaces do not
mount a second update menu. Restaurant keeps the menu across floor, kitchen and settings screens,
using its existing light/dark palette. The shared menu supports Thai and English and owns its
outside-click/Escape dismissal independently of the host header. A coloured dot indicates a newer public,
non-internal `pos` installer marked `latest` in `/admin/retail-local-releases` on the paired server.
The read-only `/api/retail-local/desktop-update` endpoint compares semantic versions (including
pilot versions), excludes server/combined, hidden and trial-only packages, and matches the shell's
OS and architecture. The uploaded POS version must match the packaged Electron app version;
a bootstrap or server release number is not a Desktop version.

Checks run at startup, every 30 minutes while visible, and on focus/reconnect (five-minute
throttle). The icon and popover are rendered only after a check finds a newer eligible release.
No release, an up-to-date version, an unknown version, or a failed check hides the entire control;
background checks continue so a later published update can appear without restarting the app.
Operators can check again in the available-update popover. Older shells without architecture
metadata require an explicit platform choice. No user-agent CPU guessing.

The operator's download link opens the existing public release download in the system browser.
It does not stop the register, install bytes, change pairing or restart the app. The cashier
finishes selling and opens the installer themselves. This is a manual-download notification,
not an in-app updater or a Retail Local server/runtime update. No forced minimum version is added.
Local installations see releases published on their paired server; no cloud fallback is assumed.

`scripts/desktop-update-browser-smoke.mjs` exercises the real Next routes with browser-only fixtures:
retail, pharmacy embedded/standalone, restaurant PIN-to-floor navigation and operational screens,
mobile bounds, explicit downloads, errors, old shells, browser-only hiding and English/dark mode.
Run with the dev server on port 3000 and Playwright available (or set `BMS_PLAYWRIGHT_MODULE` to
its module path). This does not test native installation or write shop data.

The `/pos/app` register uses a light-only palette. Its nested Ant theme and select popups
stay light even when the saved app theme or OS preference is dark; the global preference and
Restaurant POS theme are unchanged. `scripts/desktop-pos-theme-browser-smoke.mjs` verifies
member search and board-game copy selection on that real route using browser-only fixtures,
including light/dark/system preferences, desktop/mobile widths and portalled dropdowns.
It uses the same dev-server and Playwright environment as the update smoke above.

## Desktop window recheck (2026-11-14)

The cashier window now discards navigation/recovery/refresh work from a destroyed predecessor
before opening its replacement. A late `closed` event from that predecessor no longer closes the
replacement's customer or queue display windows. Regression tests cover both races; the Desktop
Node suite passes 153/153, source syntax checks pass, and the native macOS setup/recovery,
managed-display and Keychain smokes pass. Windows and Linux window and keystore behavior remain
covered by platform-specific unit cases and their native CI workflows; those installers and OS
keystores were not run on this macOS host.

## Desktop feature recheck (2026-11-12)

The recheck covers pairing/recovery, local-server handoff, startup/login integration, POS route
handoffs, checkout contracts, receipt/kitchen printing, customer/queue displays, notifications,
manual update discovery and packaging. Fixes bound the entire kitchen-print preparation (including
font/page loading), cancel stale work before submission, preserve uncertain jobs when journal writes
fail, and allow recovery from a missing printer without claiming a job was submitted. The Windows
kitchen fixture now uses Winspool status instead of a CUPS status value.

Unpair, attention and display controls now require the cashier main frame. Manual/queue utility
windows cannot navigate or redirect into another register or open nested windows. Display settings
and kitchen-printer configuration reject overlapping writes; a failed save preserves the live
display preview. Display smoke selectors follow the current accessible controls, and the button
hover test measures final CSS values instead of sampling an in-progress theme transition. The managed
display fixture loads the shipped POS/settings CSS so its width checks exercise the real layout.

The follow-up cross-app recheck also prevents a setup frame that closed during a queued disk write
from replacing the saved credential. Frame validity is checked before the atomic rename; if the
rename was already submitted when the frame closed, its valid saved credential remains restorable,
but the old request cannot navigate a replacement window. The shared POS operation deadline now
rejects independently of transport abort, including a transport or body parser that ignores abort.
Late completions do not turn the timed-out request into success or trigger an automatic retry.

The dependency review also updates Electron **43.7.2 → 43.8.8** within the existing major release,
including the upstream [TLS certificate mitigation](https://github.com/electron/electron/security/advisories/GHSA-jr5w-w6x2-84p9).
Compatible `fast-uri` and both `undici` dependency versions were refreshed in the lockfile.
Desktop's audit falls from **9 findings (2 high)** to **6 moderate findings**, all in the
electron-builder/minimatch build-tool chain; zero high/critical findings remain in this audit.
The Node tests, all ten UI smokes, native Windows keystore smoke and Windows x64 unpacked package
were rerun successfully on Electron 43.8.8. The resulting package is under
`dist/recheck-20261112-secure/win-unpacked`; it is not a signed installer/upgrade acceptance test.

Verification on Windows: **135/135 Desktop Node tests**, syntax checks, Web typecheck and **3,529
passing DB-free web tests (six skipped)**. All ten Electron smoke commands passed: setup/recovery,
receipt, customer display, managed displays, queue board, queue manager, restaurant hover, kitchen,
service mode and header. These use isolated API/bridge fixtures, not live-shop transactions.
A Windows x64 unpacked build passed the packaged-source/version check using the locally installed
Electron distribution; the initial ZIP-extraction build hit a Windows file-lock error. This is not
an NSIS installation/upgrade test or a published release.

`npm run test:keystore-smoke` also passed real Windows `safeStorage` encryption/decryption with
synthetic text and an isolated Electron profile. It does not read the register's pairing or prove an
installed-client upgrade. The command starts a separate Electron process and removes its temporary
profile when the probe exits. The parent stops the probe after 30 seconds even if a synchronous
native call blocks Electron. A timeout leaves the host keystore unverified.

Logs for the follow-up are under repository-root `.test-output/cross-app-*`.

These are source changes; installed clients need a rebuilt package. Native keystore upgrade tests,
physical printers/displays and Linux/macOS installation acceptance remain separate checks.

### Remaining release findings

The existing Web installation was Next.js **14.2.5**, while the committed lockfile specifies
**14.2.35**. The original checkout's Web gate passed, but that alone does not verify the lockfile.
A separate detached worktree with the changed sources and clean locked Web/realtime dependencies
also passed the complete Web gate on **Next.js 14.2.35**, including **3,529 tests (six skipped)** and
the production build. The original Web environment was not modified.

The locked Web dependency audit on 2026-11-12 reports **17 affected packages: 1 critical, 9 high,
3 moderate and 4 low**. Next.js 14.2.35 remains affected; a passing build is not security clearance.
Upstream advisories include [Windows-hosted server RCE](https://github.com/vercel/next.js/security/advisories/GHSA-p293-qw3h-jr36)
and [Linux image optimization RCE](https://github.com/vercel/next.js/security/advisories/GHSA-2464-fhr4-w9xw).
These concern the Web server and its deployment conditions, not proof that an Electron Windows
client is exploitable. The audit recommends Next.js 16.4.6, a major upgrade; the framework/image
dependency migration and its compatibility/security verification remain outstanding. No force-upgrade
or deployment was performed. The audit JSON is `.test-output/cross-app-dependency-audit.json`.
The six remaining Desktop build-tool advisories require a compatible upstream builder/minimatch
solution; npm's proposed forced downgrade of electron-builder is not applied. Desktop audit evidence
is `.test-output/cross-app-desktop-dependency-audit-after.json`.

## Backend connection recheck (2026-11-12)

The compact renderer and native app share `packages/pos-client-core/src/connectionFailure.ts`:
safe category/HTTP codes, recovery steps, and separate failed-read/unknown-write messages.
GraphQL preserves domain rejection/variant metadata, rejects malformed success data, and treats
HTTP 5xx/408 and mixed decided/unknown errors as uncertain. Raw internal errors and proxy bodies
are not shown. The restaurant REST adapter bounds headers plus JSON parsing and refuses HTML 200
as a successful response. Required floor/waitlist/menu/kitchen arrays are checked before replacing
the last snapshot; malformed boards cannot crash rendering or silently become an empty board.
The POS error boundary also avoids claiming that a failed screen proves no write occurred.
The compact startup gate stops its spinner on failure and retains retry controls when its detail
banner is dismissed. Before the first valid restaurant floor snapshot, tables/bills show unavailable
rather than fabricated zero counts or an empty-floor setup action; existing snapshots survive failed reads.
An offline indicator never proves that a submitted write was unsent.
The shell writes coded startup, pairing, navigation, main-frame HTTP 5xx and renderer-crash events
to a user-only local journal (500 events/30 days). The recovery and pairing screens export that
journal without the backend, including dropped-count/time-range summaries and rejected upload
reasons. After the saved pairing is verified, only events for that server/token target are uploaded;
server ACKs remove accepted or duplicate items only. The export contains no credential, URL query,
request/response body or free-text exception. A timed-out sale still has an unknown outcome and
must be checked with its original idempotency key before any follow-up action.
Pairing probes now describe HTTP 408/429 as temporary failures instead of an incompatible server.

Desktop Node tests: **137 passed**, syntax checks passed. The shared transport contract tests cover
401/403/429/5xx, malformed bodies, preserved business results, external cancellation, and uncertain
idempotency handling. The operator manual has matching Thai/English recovery guidance. Logs and
browser screenshots are kept under `.test-output/connection-*`. Physical hardware, live backend
commit/rollback and installed-client upgrade acceptance remain separate checks.

The isolated locked-dependency Web gate passed **3,542 tests (six skipped)** and the production
build. The subsequent board-response/error-boundary hardening passed **15 focused connection
contracts** and a fresh production build; those focused tests overlap the gate inventory.
The final UI changes also passed the Desktop, restaurant and i18n contract filters. Browser smoke
passed **18 cases** across `/pos/app` and `/pos/restaurant` at **1440 px and 390 px**, using mocked
HTML-200, HTTP 503/403, network failures and malformed floor responses. It checks visible recovery,
no raw proxy body, no page exceptions or horizontal overflow, stopped startup spinners, and unknown
floor data instead of false empty counts. These browser cases make no live business API calls;
WebSockets are intercepted as unavailable, so this is not a live gateway/reconnect test.
The Electron setup/recovery smoke and a Windows unpacked build passed; the latter is not a signed
installer or an install/upgrade test. Re-run the browser smoke with `BMS_SMOKE_URL` pointing to a
local production server and `node scripts/pos-connection-errors-browser-smoke.mjs` from the repo root
(Playwright with Chrome is required; `BMS_PLAYWRIGHT_MODULE` can select an isolated module).

## Develop

```powershell
cd apps/desktop
npm install
npm test          # pairing + keystore-policy units, no Electron needed
npm run lint
npm start
```

`npm run gate` in `apps/web` does not run these; run them from this directory when you change the
shell.

## Start with the computer

The **BMS POS+** menu has a checkbox, *เปิดแอปอัตโนมัติเมื่อเปิดเครื่อง*. It is a per-user OS setting,
not a server setting. It is **on by default**: the first packaged launch registers the app, and
`launch-at-login.json` in the user-data folder records the choice so unticking it is never undone by
a restart or an update:

- **macOS / Windows** — Electron `app.setLoginItemSettings`. macOS 13+ may hold the item for approval
  in System Settings > General > Login Items; the checkbox shows what the OS actually kept and warns
  when it did not stick.
- **Linux** — writes `~/.config/autostart/bms-pos.desktop` (honours `XDG_CONFIG_HOME`). AppImage
  builds point the entry at `$APPIMAGE`, not the temporary mount.
- macOS: the default (and the checkbox) waits until the app runs from Applications, not the DMG.
- Each launch re-points an existing entry at the current copy (Windows reinstall into another
  folder, a newer AppImage), but never re-enables one the operator switched off in Task Manager or
  Startup Applications. The Windows uninstaller removes the Run value
  (`installer/uninstall-login-item.nsh`), but not during an update.
- Unpackaged `npm run dev` builds show the checkbox disabled, so a dev machine never registers the
  bare Electron binary at login.

## External displays

Connect customer-facing monitors as an **extended** desktop, not mirrored screens. In the register,
open **Settings → External displays** and configure the customer display and pickup queue display
from the same card. Each role can use automatic selection, one specific connected display, Off or a
temporary same-screen preview. On an unconfigured installation, the shell offers to enable the
customer display once after detecting a second monitor. Both acceptance and refusal are remembered;
an existing explicit off setting is never overridden. Enabled displays reopen on app startup.
"Identify displays" places a temporary number on every screen. The shell detects display
add/remove/metric changes and restores the configured customer window when its target is available.
For development or cashier training on a computer with only one monitor, **Open test window on this
display** opens the same live customer view as a normal framed, resizable window. This preview is
temporary: it is not saved as a second-display choice and never reopens with the app. Closing it has
no effect on the cashier window or the persisted automatic/selected display setting.

One register supports one cashier display, one read-only customer window, and one read-only queue
window per selected external monitor. The queue count is limited by the monitors the shell detects,
not by a fixed cap (`MAX_QUEUE_DISPLAYS = 32` only rejects malformed saved or IPC input; the
preload forwards up to the same 32 ids — before 2026-11-24 it silently kept only the first 4). Auto mode
offers the count of free external monitors and keeps a saved count while screens are disconnected;
Selected mode keeps the chosen screens and shows a missing one as waiting until it reconnects.
With one external monitor, enabling customer or queue atomically releases the other role and reuses
that screen; an explicit queue setup also claims a customer screen that it selects. With more
external monitors, both roles may stay open; automatic selection keeps them on different screens.
All queue windows show the same branch queue and media, and exactly one active queue window owns
announcements; if it disconnects, the first remaining active queue window takes audio. Identify, temporary preview, startup reopen and display hot-plug recovery follow
the same policy for both roles. On Linux Wayland the compositor may refuse application-directed positioning;
the settings page reports that limitation so the operator can move the window manually.

The queue-display card also has a workstation-local presentation selector: Spotlight, Three zones,
Preparing ticker, Minimal TV, Queue list, or Split. The saved choice is the workstation default for
that till's managed queue displays and temporary preview. Each queue screen may override it, or pick
Follow default to remove its override and track later default changes. Changes update an
already-open window through origin storage events,
and never changes queue status or branch policy. Dense layouts page visible numbers every eight
seconds instead of shrinking them beyond across-the-room readability.
Promotion and default images are configured per branch in Backoffice → Locations → Queue board media;
the workstation setting controls only layout and sound. Customer and queue windows keep rendering
while the cashier has focus and retry a failed page load, including an HTTP 5xx main document,
every five seconds until the configured window closes or the pairing changes. Failed subresources
and unrelated windows do not trigger a display reload.
The same card chooses AI Studio speech, AI Studio speech plus a counter bell, counter bell only,
double beep, or soft ping, with a queue-001 preview button. A branch-wide `OFF` policy still wins;
the workstation choice cannot silently re-enable announcements disabled by the owner for the branch.

The web renderer capability-checks these IPC methods. Older installed shells keep the customer
display control and show an update prompt for the managed queue display instead of asking the
operator to open a credential-bearing URL manually.

When the cashier selects QR payment, the display turns the verified, reusable amount-free PromptPay QR
configured under **Admin → Settings → Receiving accounts** into a new Dynamic QR containing the
amount assigned to that QR tender. A PromptPay ID by itself is display text, not authority to invent
an EMV payload, so no QR is generated until the shop supplies the real base from its bank/provider.

The web-owned display uses a branded welcome, recent items, payment and completed-sale layout. A
completed sale with an issued pickup number shows that number prominently without exposing order or
customer details.
It clears completed bills after ten seconds and hides sensitive data after eight seconds without
a valid cashier snapshot. No shell rebuild is needed for these web layouts. Run
`npm run test:customer-display` for a sandboxed Electron check of all four states, responsive
viewports, QR rendering, local reconnection, completion expiry and member privacy.

## Receipt printer

In **Settings → เครื่องพิมพ์ใบเสร็จ**, select an OS-installed printer and 58 or 80 mm paper, then
save. The receipt screen also exposes these settings. Print sends one copy directly to that exact
printer without the OS selection dialog. Settings are local to the workstation and survive restart.
Save changes before using **พิมพ์ทดสอบ** to queue a clearly labelled non-receipt test page.
The cashier then confirms whether the paper actually came out and is readable. A spool callback
alone never confirms that. A printer whose driver exposes no status requires that confirmation
before receipt printing; it is remembered for the saved printer/paper combination.

The cashier surfaces share one status poll (every five seconds and on window focus), disable
receipt/reprint buttons while checking, busy, missing, unhealthy or awaiting a test result, and
show the reason with **ตรวจสอบอีกครั้ง** and **พิมพ์ทดสอบ** beside the receipt. Keyboard-triggered
printing follows the same guard. Known offline/paper-out/jam/paused states block test jobs too;
after fixing the device, refresh its status to re-enable testing. A failed receipt job stays blocked
until a new test is confirmed. Sales/payment remain available regardless of printer readiness.

Native preflight repeats this check before queuing, even if the UI was stale. Windows status uses
the [Winspool flags](https://learn.microsoft.com/en-us/windows/win32/printdocs/printer-info-2);
macOS/Linux use [CUPS state/reasons](https://www.cups.org/doc/cupspm.html). Driver reports can lag
or omit physical failures; neither polling nor a successful test guarantees a future job. The UI
does not claim real-time hardware certification. Older native bridges lacking health reporting
show an update-required warning and disable direct receipt printing.

Only the paired cashier main frame (`/pos`, `/pos/app`, `/pos/restaurant`) may call printer IPC.
No HTML, URL, credential, or document payload is accepted from IPC arguments: the shell captures
only the existing server-backed `#pos-receipt` DOM, waits for images/fonts, and prints a sandboxed
hidden window with no preload or POS storage partition. It never calculates or settles money.
The print document embeds the app's bundled Thai font and does not depend on OS Thai font support.
A missing saved printer, failed image load, or driver error is visible and never silently selects
another printer or opens a fallback dialog. Concurrent jobs are rejected; timeouts instruct the
cashier to inspect the queue before retrying, because a spool acknowledgement is not proof of paper.
Existing authorized WebUSB drawer kicks remain separate from native receipt printing.

Older shells and ordinary browsers keep the existing WebUSB/browser-dialog flow. Deploying only
the web app cannot add native printer support: rebuild/update the desktop shell too. Direct ESC/POS
USB/LAN from the main process remains a separate milestone. Physical printer/driver combinations
still require hardware acceptance testing on each supported OS.

`npm test` includes mocked print failures, timeouts, duplicate clicks and frame authorization.
`npm run test:receipt-smoke` renders the real receipt/settings in Electron at 58/80 mm and
desktop/mobile widths, exercises mock controls, and writes screenshots to `dist-smoke/` without
sending anything to a physical printer (requires the web app's development dependencies).

For local development, the setup screen accepts `http://localhost:<port>`. Non-loopback servers must
use HTTPS because the device token is a bearer credential.

## Build and test on Linux

The supported first rollout is x64 Linux with a desktop keyring. GNOME sessions need Secret Service
(normally `gnome-keyring`/libsecret); KDE sessions need an unlocked KWallet. The app deliberately
blocks pairing when Electron selects `basic_text`, because that backend does not provide acceptable
protection for a bearer device token.

```bash
cd apps/desktop
npm install
npm run lint
npm test
npm run test:smoke
npm run pack:linux
```

The build writes both `BMS-POS-Plus-<version>-x86_64.AppImage` and
`BMS-POS-Plus-<version>-amd64.deb` to `apps/desktop/dist/`. AppImage is the portable pilot artifact; the
DEB is the managed install for Debian/Ubuntu deployments. Build production Linux artifacts on a
Linux CI runner even though electron-builder can prepare some Linux targets from other hosts: that
runner is where executable permissions, desktop integration, dependencies, and launch behaviour
can be verified together. `.github/workflows/desktop-linux.yml` provides a manual build and uploads
both packages as a 14-day workflow artifact; it deliberately does not publish or sign a release.

The DEB must not rely on anything a minimal Debian/Ubuntu install lacks, because `apt` then reports
success while the app cannot start or cannot be read:

- `build.deb.depends` restates electron-builder's default Depends list (setting the key replaces it)
  and adds `libasound2t64 | libasound2`. The Electron binary links `libasound.so.2`, the default list
  omits it, and Ubuntu 24.04 renamed the package with the `t64` suffix.
- The setup and startup pages ship IBM Plex Sans Thai (SIL OFL 1.1, `renderer/fonts/`) instead of
  naming a font the OS may not have; without it every Thai glyph renders as an empty box. It is the
  same face `/pos` self-hosts through `next/font`.

`test/packaging.test.mjs` pins both rules. Verified 2026-10-01 on WSL Ubuntu 24.04 with no Thai
font and no ALSA preinstalled: `apt` pulled `libasound2t64`, `ldd` reported no missing library,
both pages loaded the bundled Thai faces, and install → remove → purge left no files behind.
WSL does not run AppArmor, so the profile install/removal in the maintainer scripts is still
unverified there.

Linux release acceptance still needs a supported-distro matrix covering GNOME/KDE, Wayland/X11,
CUPS receipt printing, keyboard-wedge scanners, a second customer display, suspend/reconnect, and
keyring locked/unavailable states. AppImage/DEB packaging does not add offline tender or direct
ESC/POS/cash-drawer support.

## Build and test on macOS

The macOS build produces unsigned disk images for Intel and Apple Silicon. It supports macOS 12
(Monterey) or newer and shares the same Electron shell as Windows and Linux, but must be built and
exercised on a Mac. Keep the Electron major below 44 while Monterey remains supported: Electron 44
and newer require macOS 13.

```bash
cd apps/desktop
npm install          # pulls the darwin Electron binary for this machine
npm run lint
npm test             # pairing + keystore-policy units, no Electron needed
npm run test:smoke   # launches Electron, asserts the setup screen, writes dist-smoke/setup.png
npm start
```

What differs on macOS, and what it means for a test result:

- `safeStorage` is backed by the **macOS Keychain** instead of DPAPI. macOS asks for Keychain access
  the first time the device token is written; denying it makes pairing fail with a Keychain message,
  which is the correct behaviour, not a bug.
- A device token paired on Windows **cannot be read on macOS** and the reverse is also true. The two
  keystores are different, so the Mac has to pair the device again. Pairing state is not portable.
- The menu bar is the system menu on macOS, so `autoHideMenuBar` has no effect. The extra Electron
  menu is a platform difference, not a regression.
- Each platform can only be certified on itself. Windows-only behaviour — DPAPI, the NSIS
  installer, `AppUserModelId` taskbar identity — and Linux-only behaviour — the Secret
  Service/KWallet check, AppImage/DEB packaging, desktop integration — cannot be proven on a Mac,
  and Gatekeeper, the system menu bar and the Keychain prompt cannot be proven anywhere else. A pass
  on one host covers only the checks actually run there; it certifies no other build. Real pairing,
  IPC authorization, keystore prompts, installer launch and physical printing need separate checks.
- `npm run test:smoke` uses the host platform and package version, with the same label/security-note
  helpers as the application. Pairing, storage readiness and setup actions remain stubbed. It checks
  setup/startup rendering, responsive layout and error recovery; it does not exercise the real
  keystore, pairing API, IPC authorization, installer or printer driver. A 60-second watchdog fails
  the smoke if renderer initialization stalls.

The disk images must be built **on macOS** — electron-builder cannot produce a `.app` from Windows
or Linux:

```bash
cd apps/desktop
npm run pack:mac
```

The build writes `BMS-POS-Plus-<version>-arm64.dmg` for Apple Silicon and
`BMS-POS-Plus-<version>-x64.dmg` for Intel Macs to `apps/desktop/dist/`.
The macOS bundle remains `BMS POS.app` on disk so it replaces an existing installation;
Finder, Dock, and the application menu display `BMS POS+`.

When this same client is embedded in the Retail Local `server-pos` package and is paired to the exact
managed origin `http://127.0.0.1:3100`, opening BMS POS+ also checks the local service. If launchd has
not started it yet, Desktop invokes only the root-owned `bms-retail-local ensure-running` controller
and waits for health before opening the register. This behavior never applies to a remote pairing,
to `localhost`, or to another port, so Desktop cannot silently change a cashier's selected server.
Before pairing, the same controller is available only through the macOS setup action that opens the
local POS-device administration page; it does not guess or replace a remote server URL.
`.github/workflows/desktop-macos.yml` creates the two unsigned DMGs on a macOS runner after tests,
lint and the Electron setup smoke test, and keeps them as a 14-day workflow artifact.

The image is unsigned, so Gatekeeper blocks the first launch. This is suitable only for internal
testing. Open it from Finder with right-click → Open, or clear the quarantine flag:

```bash
xattr -dr com.apple.quarantine "/Applications/BMS POS.app"
```

## Build the Windows installer

Every electron-builder target runs `scripts/verify-packaged-app.cjs` after packing. It compares
the actual `app.asar` renderer/IPC source bytes and app version against the build source and fails
on drift. This does not refresh an already published online payload: a desktop change also needs
a new `desktop.artifact`, newly signed manifest with its new digest, and publication of that release.
Rebuilding only the small online bootstrap still downloads the old app from the old manifest.

```powershell
cd apps/desktop
npm run pack:win
```

`pack:win` pins x64 explicitly, including when invoked on an ARM build host. The unsigned installer
is written to `apps/desktop/dist/`. Production distribution still requires a
Windows code-signing certificate and a release/update policy; the Linux AppImage/DEB and the macOS
DMGs are unsigned for the same reason and have no update channel either. A signed macOS release
additionally needs an Apple Developer ID and notarization — the macOS workflow runs with
`CSC_IDENTITY_AUTO_DISCOVERY` off so a runner holding no certificate still builds deterministically,
which keeps every artifact internal-test only until those decisions are made.

`.github/workflows/desktop-windows.yml` runs units, lint and the Electron setup smoke before building
the NSIS installer on a Windows runner and uploads it
as a 14-day internal-test artifact. Windows, Linux and macOS jobs intentionally package on their own
operating systems; one host's passing build is not evidence for another host's keystore or installer.
All three jobs retain setup smoke screenshots for 14 days (including screenshots captured before a
failure). A successful CI package is not installation or hardware acceptance; validate real pairing,
locked/unavailable keystores, install/upgrade/uninstall, receipt printing and the customer display on
each target OS before release.
