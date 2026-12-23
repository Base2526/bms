# BMS Android Kiosk (source pilot)

Thai step-by-step [operator guide](../../docs/business/android-kiosk-operator-guide-th.md)
covers branch/POS setup, one-time device credential, maintenance PIN, LAN printer,
TAKEAWAY requests, cashier settlement, receipt/pickup queue, reports and recovery.
The public [bilingual pilot lessons and 11-step Flow](../../docs/ui/learning-center.md#kiosk-pilot-guide)
follow the same assisted sequence; staff accept and send kitchen work before
cashier payment. PAID comes from POS sale/payment evidence, not an Android
receipt print or the synthetic LAN test page.
Backend migration `10.156` rejects a repeated assisted request key with changed
items or quote fingerprint and adds a default-off QR branch preference. It does
not add a QR payment screen, receipt print job or Android printer command.
New assisted submissions send quote version `1` with the fingerprint. Encrypted
older submit bodies retain their prior form for safe retry. Guest status reads
expire after 24 hours; staff can continue tracing an older request in POS.
An earlier 1 Dec 2026 source-only check after that change passed 34/34 JVM tests
and Android lint with the local JDK/SDK. No connected device or emulator
executable was available in that run; this does not establish physical kiosk behavior.
IT deployment and rollback remain in the
[install runbook](../../docs/business/android-kiosk-install-runbook-th.md).

**Status, 1 Dec 2026:** Kotlin/Android source with a native restaurant customer UI
that calls the existing public Kiosk API. The food/beverage retail customer route
still uses the restricted WebView. This is a source pilot, not a proven Android →
POS end-to-end release. Earlier tests of the self-contained
debug demo was installed on an isolated emulator with Wi-Fi/mobile data off and
no `adb reverse`; menu, cart, review and synthetic PENDING were clicked through
in the app's WebView. An isolated Pixel_6a
API 37 emulator ran 5/5 instrumentation tests on 30 Nov 2026. A separate AVD
using the Pixel 9 Pro skin and 1280×2856/480-dpi hardware settings with the
installed API 37 image installed the `0.1.0-pilot.2` debug APK and passed 5/5
instrumentation tests. No target screen, DPC/MDM, signed release,
physical-device test, live touchscreen run or production deployment exists.
Customer rollout remains **No-Go** under the
[restaurant kiosk pilot gate](../../docs/business/restaurant-kiosk-pilot-checklist.md).
Food/beverage counter pickup has its own
[pilot gate](../../docs/business/retail-kiosk-pilot-checklist.md). The device
model, firmware, WebView provider and distribution path are
**PENDING HARDWARE**.

Another 1 Dec 2026 run passed 21/21 JVM tests, Android lint and
7/7 emulator instrumentation tests, including a bundled-asset/readiness check
and offline pairing retry with network disabled. A real Android phone has not yet been tested with this
APK.
One manual emulator launch immediately after reinstall displayed a transient
Android ANR; the captured main-thread stack waited in
`HardwareRenderer.setStopped`. Two subsequent cold launches displayed the
bundled menu. This still needs a physical-device check.

This app has native Android customer screens for restaurant `/kiosk/[token]`.
The food/beverage `/retail-kiosk/[token]` route still hosts the existing customer
page in a restricted WebView; its ordering flow has not been rewritten as native.
The exact bound URL
selects the corresponding `restaurant-kiosk-device` or `retail-kiosk-device`
endpoint; the server checks the credential, archetype and branch. It uses
GET/POST there for status, binding and maintenance PIN. Native restaurant
proposal submissions include the active device credential in a native HTTPS
header so the server can bind a new submission to this physical device. Menu,
quote and status reads still use only the public kiosk URL. The retail guest
WebView never receives this header or a JavaScript bridge. A shared public URL
or a browser proposal remains unattributed; `10.155` adds only verified device
attribution, not payment or print authority. The shell
never receives cashier credentials, accepts proposals, calculates prices,
settles checks or prints sale receipts. The native maintenance screen can print
only a synthetic printer test page.
`apps/mobile/` remains the staff POS; `apps/kiosk-desktop/` remains a separate
assisted-pilot Electron customer shell.

## Current behavior

- The native operator screens now share a BMS-branded header, labeled fields,
  high-contrast actions and scrollable layouts for setup, branch confirmation,
  POS review, maintenance PIN, maintenance and recovery. Guest loading/error
  covers use the same visual language. The restaurant customer menu is native;
  the retail customer menu remains a WebView.
  Setup has an explicit **Paste** action for a device credential copied on the
  same Android device. The masked credential field and Paste action share one
  outlined row on narrow screens, with a short hint and at least 44dp for Paste.
  It reads plain clipboard text only after the tap,
  validates the `bmsk_` shape and uses an explicit password transformation to
  hide the value; it never logs the credential. Pairing checks for an active
  Internet-capable network before clearing the entered credential. If the
  emulator has Wi-Fi disabled, it keeps the form and asks the operator to
  enable Wi-Fi; DNS lookup failures have a separate message. Leaving
  first-time setup for LINE clears unsaved fields and returns directly to a
  fresh setup form. PIN/maintenance after pairing still lock the operator flow.
  Operator panels apply status-bar/cutout and keyboard insets to the scrolling
  viewport, so the header clears the notch and the setup action can be scrolled
  above the keyboard; the native restaurant view and retail WebView occupy the guest viewport.
  Native screen appearance and clipboard behavior still
  need a run on the chosen physical Android screen. The
  [native UI follow-up prompt](../../docs/business/android-kiosk-native-ui-prompt-th.md)
  records the intended full-screen checks.
- Setup accepts an exact HTTPS URL from the two reviewed cloud origins and
  one per-device `bmsk_` credential. It validates the device's PIN revision,
  binds the URL to the device's tenant/branch on the server, reads only the
  public branch identity, and displays the verified shop/branch before saving.
  The identity response contains just the shop and branch names; pairing does
  not download the full catalog into the native 16 KiB response reader. The
  native restaurant customer UI fetches the live catalog after guest admission.
  Registering a device does not set its maintenance PIN. In the same branch's
  admin device list, set a 6–8 digit maintenance PIN for that device before
  entering its one-time credential in Android. If setup reports `NO_PIN`, the
  device status was found but pairing was stopped before binding or saving;
  set the PIN for that exact device, then enter the URL and credential again.
  A temporary extra HTTPS origin can be supplied to **debug builds only** via
  `BMS_KIOSK_DEBUG_ORIGIN` for synthetic staging tests; release builds retain
  only the two reviewed cloud origins. The value must be an origin without a path.
- After pairing, or on every cold start with saved config, the shell keeps the
  guest closed until a staff member acknowledges checking recent/pending POS
  requests and passes the server-verified maintenance PIN on the same screen.
  The action stays disabled until acknowledgement; a failed PIN returns to a
  fresh review with the PIN cleared. A recovery that
  discards a working guest uses the same gate. The acknowledgement is a human
  declaration, not server proof of POS review; the PIN grants no POS authority.
- The URL, credential and PIN revision are saved as one authenticated AES-GCM
  blob using a non-exportable Android Keystore key in `noBackupFilesDir`.
  Backup/data transfer are disabled. A corrupt, missing-key or revoked
  configuration goes to Recovery; there is no plaintext fallback.
- The retail guest WebView has no native JavaScript bridge or device-token header.
  It rejects non-HTTPS/cross-origin resources, top-level URLs other than the
  bound kiosk URL, staff routes and BMS API paths outside this kiosk token's
  public API, popups, downloads, file/content access,
  external intents, permission requests and TLS certificate errors. Public
  catalog images may load only from the numeric same-origin `/api/files/:id`
  route; the server still decides file visibility, and the guest sends no
  session cookie. The Web
  route already advertises `no-referrer`; a physical network trace is still
  required, because WebView resource interception does not cover every
  redirect. A failed image/resource certificate is cancelled without locking
  the working page; a main-document certificate failure covers it. Server
  route authorization remains authoritative.
- The activity checks device status and binding before guest entry, on resume
  and every 15 seconds while active. Revocation, URL rotation and PIN changes
  close the guest. Transient network/429/5xx/Redis errors cover the existing
  guest without deleting its cart or submitting anything again. A successful
  heartbeat keeps the native restaurant view or retail WebView and cart. Retail initial page-load failure may reload
  after device revalidation; failure after the page was ready stays covered
  until staff review the POS request and enter the maintenance PIN. Late replies
  cannot reopen a guest after a screen transition.
- Restaurant proposals freeze their request body and idempotency key in a
  separate Android Keystore AES-GCM file before the network call. A timed-out or
  unknown result keeps that file and blocks a new cart. If a submission ID is
  known, retry reads its private status first; otherwise retry resends the same
  body and key. After process death, the staff POS review and PIN gate still
  runs before the saved request can be checked. Retail WebView proposals retain
  their earlier in-memory retry behavior and require POS review after restart.
  Neither path has a verified reboot/managed-hardware test yet.
- Staff opening maintenance see an explicit warning that the local cart will
  be cleared. PIN verification is server-only, with the server's lockout and
  audit. The two-minute local maintenance window controls settings only.
  Backgrounding first-time pairing clears its unsaved URL and device credential,
  then returns to a fresh pairing form without an extra recovery screen. After
  pairing, backgrounding PIN entry and maintenance locks those operator screens
  while preserving a covered guest cart during a heartbeat. Reprovision after lost storage
  requires manager-side revoke/rotation.
- Release builds require `DevicePolicyManager.isLockTaskPermitted()` and actual
  `LOCK_TASK_MODE_LOCKED` before opening the customer UI. A debug APK on a
  personal test phone without DPC may open the **real server-backed customer UI** only
  after server-verified device pairing, branch confirmation, POS review,
  maintenance PIN and a separate explicit acknowledgement that the device is
  **not locked**. The guest keeps system bars and a visible test banner.
  This does not replace MDM/DPC; the server may create real pending requests,
  so use an isolated test tenant and branch only. The normal server launcher
  contains no synthetic catalog or submit stub. OS policy, boot launch,
  remote exit, USB controls and updates belong to the MDM/DPC and are unverified.
- After a fresh server-verified maintenance PIN, staff can configure a LAN
  ESC/POS printer by private IPv4, TCP port and 58/80 mm width. A bounded
  DNS-SD search lists `_pdl-datastream._tcp.` devices if they advertise it;
  manual entry remains available. Saving requires online/cover/paper `DLE EOT`
  replies. The Thai/QR test page is marked **not a receipt**. Pairing to a
  different URL/credential clears this device preference. Returning from
  printer settings does not extend the two-minute PIN window. No paid-receipt
  print job, USB/Bluetooth/OEM driver or automatic QR payment integration
  exists. Physical paper, Thai font and QR scanning remain unverified.
- Device and restaurant API clients reject HTML, invalid UTF-8, oversized or malformed 200
  replies as protocol errors. HTTP 408 is a timeout; 401 and 403 remain distinct
  except the documented maintenance-PIN denial. An unverified 410 or unknown
  409/404 does not prove URL rotation or guest proposal rejection. An uncertain send retains its encrypted
  body and key for POS review; the retail WebView masks it after two idle minutes.
- Native restaurant cart review now requests the existing server-priced catalog
  quote and displays the branch, lines and amount before submitting. It sends a
  versioned fingerprint back; a changed price/option/branch is rejected for a
  fresh review. The quote is an estimate before POS tax/discount and is not a
  stock reservation or QR payment attempt. The old cashier-assisted flow remains
  in force; there is no provider account, selected printer hardware or approval
  for automatic POS settlement.
  On the `codex/kiosk-qr-pilot` source branch, 33/33 Android JVM tests,
  `lintDebug`, `assembleDebug` and `assembleDebugAndroidTest` passed. No Android
  device was attached for instrumentation or physical printing in this run.

## Fault diagnostics

The shell keeps a small queue of its own faults and sends it to
`POST /api/bms/kiosk-diagnostics/events` with the device credential in the same
header as the status check. It is evidence for support, not a health guarantee:
this remains an assisted pilot.

- **What is kept:** time, area, a code from
  [`KioskDiagnosticContract.kt`](app/src/main/java/com/jachoei/bms/kiosk/KioskDiagnosticContract.kt),
  app version and, where they apply, the HTTP status, duration, WebView error
  number, exception class and one `File.kt:line`. There is no field for an
  exception message, URL, credential, PIN, shop or branch name, order, customer
  or printer address.
- **Covered:** WebView renderer loss, page network/HTTP/TLS/timeout/blank
  faults, saved-config and order-storage errors, refused lock task, device
  status/binding/menu checks, maintenance PIN check faults and lockout, a
  restaurant order whose result is unknown (once per attempt), LAN printer
  faults, an app crash (reported on the next start), and one recovery event
  when the area works again. The same code repeats only after recovery or ten
  minutes. Recording a fault never resends an order or prints again.
- **Where and how long:** `kiosk-diagnostics.json` in `noBackupFilesDir`, up to
  500 events for 30 days. Anything dropped is counted and sent as a gap. An
  event is deleted once the server answers accepted or duplicate for its id;
  rejected events stay. Uninstalling or clearing app data deletes the queue.
- **Pairing:** saving a different URL or credential starts a new random pairing
  id first. Earlier events stay on the device and are never sent with the new
  credential. Faults while entering a new URL/credential also stay local,
  because no saved device owns them yet.
- **Sending:** on its own background threads, up to 50 events a request, retried
  after 30 seconds and up to 15 minutes. A 401 stops sending until a device
  check succeeds or the kiosk is paired again.
- **How to see it:** maintenance PIN → **ดูบันทึกปัญหาของเครื่อง** shows
  pending, rejected and dropped counts and the latest 50 entries. There is no
  file export: a save dialog belongs to another app, opening it pauses this one,
  and pausing locks maintenance; lock task mode also limits which apps MDM lets
  run. A revoked credential cannot pass the PIN check, so its entries can be
  read only after the kiosk is paired again.

**What it cannot see:** ANRs, native (NDK) crashes, kills by the system or MDM,
power loss, and crashes before the activity starts. The retail page's own
JavaScript errors and unknown order results stay inside the WebView. If saved
storage is unreadable the fault is on screen, but it is not sent after pairing
again. A crash during a write can lose the most recent event.

## Build and tests

### Native restaurant guest contract (pilot)

After server-verified pairing, POS review and maintenance PIN, the restaurant
guest uses Android Views and the existing public `GET/POST
/api/bms/restaurant-kiosk/[token]` API. It selects dine-in/takeaway, reads the
live menu, fetches server-priced size/modifier details, edits a local cart,
sends a read-only quote request and displays the server-priced review,
sends one frozen proposal, and polls private status using the submission ID
and idempotency key in a POST body. A proposal remains `PENDING` until POS staff
review. `ACCEPTED` can expose POS-confirmed amount and cash-at-counter steps;
`PAID` is shown only when the server's payment evidence reports it. No QR,
cashier PIN, POS token or Electron bridge is present in the guest UI. Product
images load only from same-origin numeric public file routes, with a neutral
fallback for missing, external or broken images.
When a paid takeaway has an issued pickup queue, native status shows the
server-reported PREPARING/READY/COLLECTED state. A paid order without a queue
number asks staff to check the request code; it does not invent a number.

The customer UI distinguishes loading, empty menu, READY, PAUSED, network/DNS,
TLS, timeout, rate limit, server failure, unavailable URL, rejected/expired
proposal and uncertain submission. It offers retry or staff guidance without
showing a raw URL, token, credential, PIN or server code. Refreshing readiness
does not erase a cart. After 120 seconds idle, an unsent cart is cleared;
a submitted or uncertain request instead shows a privacy screen with no code,
payment or queue. Staff must check the branch POS, pass the device maintenance
PIN, and use **Check POS and start next customer** to clear the saved attempt.
The server request is not cancelled. A frozen proposal survives process death
in an encrypted, no-backup file until staff clears it; returning to the guest
screen after the PIN gate restores the same attempt. Release still requires
managed lock task. This native
flow has not yet been exercised against an isolated/restorable DB tenant or
physical Android screen, so POS acceptance, check/order creation and payment
remain unverified for this APK.
If a guest session loses its binding, the first recovery screen shows a plain
customer message and a staff action; device steps appear in the operator
recovery view without displaying the raw URL or credential.

The current pilot APK is `versionCode 11` / `versionName 0.1.0-pilot.11`.
Increment both values in `app/build.gradle` for each APK handed to a test
device so Android can recognize a newer build during installation.

### Try customer ordering in the Android debug APK

The **BMS Kiosk ออฟไลน์** launcher in the debug APK opens the older bundled restaurant
customer page in an Android `WebView`, with a small native demo banner. The
page assets and three synthetic menu items are bundled in the APK. Sending a
request returns synthetic `PENDING`; it never creates an order or calls the
real kiosk API. The demo runs without Wi-Fi, a server, `adb reverse`, a device
URL, credential, PIN or DPC. The normal **BMS Kiosk · Server** launcher uses
real server pairing, POS review and PIN; without DPC it also requires the
personal-test acknowledgement above. Release **BMS Kiosk** still requires
managed lock task. The demo activity and
assets exist in the debug variant only; its WebView has no native bridge
and blocks network loads.

Install the debug APK on a test phone and open **BMS Kiosk ออฟไลน์**. For an
emulator, the equivalent commands are:

```bash
./apps/mobile/android/gradlew -p apps/kiosk-android :app:assembleDebug
adb -s emulator-5556 install -r apps/kiosk-android/app/build/outputs/apk/debug/bms-kiosk_debug_0.1.0-pilot.11.apk
adb -s emulator-5556 shell am start -n \
  com.jachoei.bms.kiosk.debug/com.jachoei.bms.kiosk.DemoKioskActivity
```

Replace `emulator-5556` with the ID from `adb devices`. The emulator mouse acts
as a touch; choose dine-in/takeaway, select a synthetic dish, add it to the
cart, review and send a synthetic request. The bundled page can be refreshed
from a local production Web build using `node scripts/package-android-kiosk-demo.mjs`
while that build is served by `next start -p 3198` on the development Mac;
the server is needed only when **building** a new APK, never when using it.
The packager copies the selected `/_next/static` assets into `web-static/`
because Android excludes asset folders beginning with `_`. Rebuild the APK
after repackaging. The debug demo tests customer interaction in the Android
APK, but bypasses device pairing and does not prove the managed
production guest path, POS acceptance, payment or physical touch hardware.

### Test the real server flow on a personal device

Open **BMS Kiosk · Server** in the debug APK. In an isolated test tenant/branch,
issue a branch Kiosk URL and a separate Android device credential, set that
device's maintenance PIN, then enter the URL and credential in the app. Verify
the server-returned branch before saving. On the review screen, check the
branch's recent/pending requests in POS, acknowledge that review, acknowledge
the unlocked personal-device test, and enter the maintenance PIN. The app then
opens native restaurant customer screens; their catalog and readiness come from
the server. The screens use the existing detail, proposal and private status endpoints; POS
acceptance, check/order creation and payment remain on the staff side. A
`PENDING` request is not a sale, and no QR payment is enabled by this APK.

The test acknowledgement is required anew after a cold start or recovery. It
does not bypass server branch binding, credential revocation, PIN checks or the
release DPC gate. No URL, credential or PIN is bundled in the APK. Previous source
changes were verified with synthetic API/JVM tests and an offline emulator; no
isolated server/DB tenant, POS acceptance or real Android phone was available
for a live end-to-end run.

The provisional `minSdk` is 26 and `targetSdk`/`compileSdk` are 36, using the
repository's Gradle 9.4.1 wrapper, AGP 9.0.0 and Kotlin 2.2.0. Revisit these
against the chosen hardware and its WebView build before release. A JDK and
Android SDK are required. From the repo root on Windows:

```powershell
$env:JAVA_HOME = 'C:\Program Files\Android\Android Studio\jbr'
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
& .\apps\mobile\android\gradlew.bat -p .\apps\kiosk-android :app:testDebugUnitTest :app:lintDebug :app:assembleDebug :app:assembleDebugAndroidTest
```

The debug APK is named `bms-kiosk_debug_<versionName>.apk` in
`app/build/outputs/apk/debug/` (`bms-kiosk_debug_0.1.0-pilot.11.apk` for this
version). A signed release would use `bms-kiosk_release_<versionName>.apk`.
The Android test APK retains Gradle's test-artifact name.

The debug APK and Android test APK stay under ignored `build/` directories.
After merging the printer setup with the native restaurant guest flow on
1 Dec 2026, 32/32 JVM tests, `lintDebug`, `assembleDebug` and
`assembleDebugAndroidTest` passed. No Android device was attached for this
combined build; printer paper and the combined native UI remain untested on
hardware.
The combined Web `npm run gate` passed 4,063 of 4,069 pure tests (6 skipped,
0 failed), typecheck and production build. The restaurant browser fixture then
passed at eight desktop/mobile sizes with POS-backed PAID/READY copy in Thai
and English. These are mocked browser APIs, not payment or printer evidence.
The shared Web `restaurant-kiosk` pure contract filter passed 35/35 tests
on 1 Dec 2026; DB-backed contracts and physical POS/KDS flows were not run.
The broader Web gate passed 4,059 of 4,069 pure tests (10 skipped,
0 failed), typecheck and production build. The browser fixture exercises
the customer page but does not replace restored-DB or physical POS acceptance.
For `0.1.0-pilot.10` on 1 Dec 2026, the Android JVM suite passed 30/30,
lint reported 0 errors and 9 warnings, and a separate API 37 Pixel_6a emulator
passed 9/9 instrumentation tests. The new native error-state test captured
Thai and English views under `app/build/test-screenshots/`; it uses a synthetic
503 response only to verify the visible failure/retry UI. No catalog or
`PENDING` stub was used to claim the live customer flow. The APK was installed
only on that isolated emulator. The real Android → server → POS → check/order
flow and its payment states remain untested because there is no confirmed
isolated, restorable restaurant fixture tenant and no target Android hardware.
An earlier idle-privacy change passed `:app:testDebugUnitTest :app:lintDebug`
(34/34 JVM tests) and compiled `:app:assembleDebugAndroidTest`. The new
instrumentation checks that a synthetic paid queue disappears from the screen
after idle while its encrypted attempt remains. At that point it had **not run**:
`adb devices` returned no attached device. The Web gate passed 4,070/4,076 pure tests (6
skipped), typecheck and build; `/admin/manual` browser fixture passed Thai/English
at 1440/390 px. These checks do not establish real payment or paper output.
For `0.1.0-pilot.11` on 1 Dec 2026, a separate Pixel 9 Pro-sized Android 17
(API 37) AVD installed the debug APK. A fresh-boot run found that the offline
demo instrumentation waited only two seconds for the first WebView JavaScript
callback; its repeat passed. After allowing ten seconds for only that first
callback, a rebooted AVD passed all 10/10 instrumentation tests, including the
idle-privacy check. JVM tests passed 34/34 and lint reported 0 errors and 22
warnings. The normal server launcher displayed the unpaired branch setup
screen. No test tenant URL/device credential or restorable fixture database
was available, so ordering through POS and payment remain unverified.
The instrumentation tests check Keystore roundtrip, tamper rejection,
interrupted atomic-write recovery, that a saved config cold start shows
the review and PIN on one screen without creating a WebView, and that the device credential
is pasted only after an explicit tap, and that an unpaired setup resumes on a
fresh form after backgrounding. An additional UI test verifies that the header
clears the status bar and the setup action can scroll above the open keyboard.
All 5 passed in an isolated `.debug`
package on a temporary Pixel_6a API 37 emulator data directory on
30 Nov 2026, including a 720×1280 run at 320 dpi and a 1.3 font scale.
The UI hierarchy was inspected at 1080 and 840 physical pixels
wide; Android `FLAG_SECURE` prevents a screen capture of the native app.
On 30 Nov 2026, the isolated emulator recheck also found no device owner/DPC
and `mLockTaskModeState=NONE`, so Android guest entry was blocked by the required
lock-task gate. A separate fresh API 37 Pixel 9 Pro-style test AVD then installed
a temporary, locally built test DPC as Device Owner and allowlisted only its own
package plus `com.jachoei.bms.kiosk.debug`. `isLockTaskPermitted()` returned true;
launching the debug APK entered `mLockTaskModeState=LOCKED`. The test DPC is not
production MDM, and no fixture URL/device credential was supplied, so this does
not prove guest WebView or order submission. Production Web browser fixtures opened the actual admin floor,
restaurant POS and guest routes with intercepted synthetic APIs; they did not
exercise database writes or an Android WebView. No local, isolated, restorable
restaurant DB fixture was established for this run.

These results do not replace the disposable **physical** test device. Run on
that device with:

```powershell
& .\apps\mobile\android\gradlew.bat -p .\apps\kiosk-android :app:connectedDebugAndroidTest
```

Do not run that command against a shop device. Native WebView, lockdown,
reboot, touch, captive portal, URL rotation, POS/KDS/payment/receipt and
restored-DB evidence remain in the pilot checklist.

## Release and installation

Any task graph that builds a release variant, including generic `build`,
requires these environment variables, supplied by the
approved signing process outside the repository:

```text
BMS_KIOSK_ANDROID_KEYSTORE_FILE
BMS_KIOSK_ANDROID_KEYSTORE_PASSWORD
BMS_KIOSK_ANDROID_KEY_ALIAS
BMS_KIOSK_ANDROID_KEY_PASSWORD
```

Do not set these in tracked files or paste values into tickets. No signing
key or private release channel is provided here. Use managed Play with a
fully managed dedicated device when the chosen hardware supports it, or a
verified OEM DPC/MDM signed-APK path for AOSP. `10.147` is a Windows
Authenticode release path and does not publish Android files. Follow the
[Android plan](../../docs/business/android-kiosk-install-plan-th.md),
[implementation contract](../../docs/business/android-kiosk-implementation-prompt-th.md)
and [install/recovery runbook](../../docs/business/android-kiosk-install-runbook-th.md).
The [detailed recheck prompt and defect ledger](../../docs/business/android-kiosk-recheck-prompt-th.md)
record this source audit and the remaining hardware gates.
The [process-death recovery prompt and source result](../../docs/business/android-kiosk-process-recovery-prompt-th.md)
and [combined Desktop/Android recheck prompt](../../docs/business/kiosk-shell-recheck-prompt-th.md)
record the source gate and the field acceptance tests still required.
