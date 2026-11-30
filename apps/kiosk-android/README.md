# BMS Android Kiosk (source pilot)

**Status, 30 Nov 2026:** Kotlin/Android source, 21/21 JVM tests, lint with no
issues, a debug APK and an Android test APK build exist. No target screen,
DPC/MDM, signed release, instrumented device run, live touchscreen run or
production deployment exists. Customer rollout remains **No-Go** under the
[restaurant kiosk pilot gate](../../docs/business/restaurant-kiosk-pilot-checklist.md).
Food/beverage counter pickup has its own
[pilot gate](../../docs/business/retail-kiosk-pilot-checklist.md). The device
model, firmware, WebView provider and distribution path are
**PENDING HARDWARE**.

This app is a native shell for the existing restaurant `/kiosk/[token]` and
food/beverage `/retail-kiosk/[token]` customer pages. The exact bound URL
selects the corresponding `restaurant-kiosk-device` or `retail-kiosk-device`
endpoint; the server checks the credential, archetype and branch. It uses
GET/POST there for status, binding and maintenance PIN. The guest WebView
uses only the public kiosk URL. The shell never receives cashier credentials,
accepts proposals, calculates prices, settles checks or prints sale receipts.
`apps/mobile/` remains the staff POS; `apps/kiosk-desktop/` remains a separate
assisted-pilot Electron customer shell.

## Current behavior

- Setup accepts an exact HTTPS URL from the two reviewed cloud origins and
  one per-device `bmsk_` credential. It validates the device's PIN revision,
  binds the URL to the device's tenant/branch on the server, reads the public
  menu, and displays the verified shop/branch before saving.
  A temporary extra HTTPS origin can be supplied to **debug builds only** via
  `BMS_KIOSK_DEBUG_ORIGIN` for synthetic staging tests; release builds retain
  only the two reviewed cloud origins. The value must be an origin without a path.
- After pairing, or on every cold start with saved config, the shell keeps the
  guest closed until a staff member acknowledges checking recent/pending POS
  requests and passes the server-verified maintenance PIN. A recovery that
  discards a working guest uses the same gate. The acknowledgement is a human
  declaration, not server proof of POS review; the PIN grants no POS authority.
- The URL, credential and PIN revision are saved as one authenticated AES-GCM
  blob using a non-exportable Android Keystore key in `noBackupFilesDir`.
  Backup/data transfer are disabled. A corrupt, missing-key or revoked
  configuration goes to Recovery; there is no plaintext fallback.
- The guest WebView has no native JavaScript bridge or device-token header.
  It rejects non-HTTPS/cross-origin resources, top-level URLs other than the
  bound kiosk URL, staff routes and BMS API paths outside this kiosk token's
  public API, popups, downloads, file/content access,
  external intents, permission requests and TLS certificate errors. The Web
  route already advertises `no-referrer`; a physical network trace is still
  required, because WebView resource interception does not cover every
  redirect. A failed image/resource certificate is cancelled without locking
  the working page; a main-document certificate failure covers it. Server
  route authorization remains authoritative.
- The activity checks device status and binding before guest entry, on resume
  and every 15 seconds while active. Revocation, URL rotation and PIN changes
  close the guest. Transient network/429/5xx/Redis errors cover the existing
  guest without deleting its cart or submitting anything again. A successful
  heartbeat keeps the WebView and cart. Initial page-load failure may reload
  after device revalidation; failure after the page was ready stays covered
  until staff review the POS request and enter the maintenance PIN. Late replies
  cannot reopen a guest after a screen transition.
- Process death/reboot during an uncertain Web proposal still needs device
  acceptance: the Web page keeps its retry payload/idempotency key in memory,
  so the shell never resubmits after restart. The source-level startup gate
  requires staff POS review before a fresh WebView; actual reboot/renderer
  behavior and operator procedure remain unverified on a managed screen.
- Staff opening maintenance see an explicit warning that the local cart will
  be cleared. PIN verification is server-only, with the server's lockout and
  audit. The two-minute local maintenance window controls settings only.
  Backgrounding the activity locks pairing, PIN entry and maintenance while
  preserving a covered guest cart during a heartbeat. Reprovision after lost storage
  requires manager-side revoke/rotation.
- `DevicePolicyManager.isLockTaskPermitted()` and actual
  `LOCK_TASK_MODE_LOCKED` are required before opening the customer page.
  Immersive UI is only visual. OS policy, boot launch, remote exit, USB
  controls and updates belong to the selected MDM/DPC and are unverified.
- After a fresh server-verified maintenance PIN, staff can configure a LAN
  ESC/POS printer by private IPv4, TCP port and 58/80 mm width. A bounded
  DNS-SD search lists `_pdl-datastream._tcp.` devices if they advertise it;
  manual entry remains available. Saving requires online/cover/paper `DLE EOT`
  replies, and a synthetic Thai/QR test page is explicitly marked **not a
  receipt**. Pairing to a different URL/credential clears this preference.
  This is a device-side setup/test surface only: no paid-receipt print job,
  USB/Bluetooth/OEM driver or automatic QR payment integration exists yet.
  Physical paper, Thai font and QR scanning remain unverified.

## Build and tests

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
`app/build/outputs/apk/debug/`; for the current version this is
`bms-kiosk_debug_0.1.0-pilot.1.apk`. The release variant uses
`bms-kiosk_release_<versionName>.apk` when an approved signing
environment is available. The Android test APK retains Gradle's test-artifact
name. All APKs stay under ignored `build/` directories.
The shared Web `restaurant-kiosk` pure contract filter passed 34/34 tests
on 30 Nov 2026; DB-backed contracts and physical POS/KDS flows were not run.
The broader Web gate on the same date passed 4,062 of 4,068 pure tests
(6 skipped, 0 failed), typecheck and production build; its synthetic
food/beverage browser fixture does not replace restored-DB or physical POS
acceptance.
The 21/21 JVM result includes two printer policy tests. The instrumentation tests check Keystore roundtrip, tamper rejection,
interrupted atomic-write recovery, and that a saved config cold start shows
the review screen without creating a WebView in the isolated `.debug` package.
They have **compiled but not run**: no device or
emulator was attached. It must be run on a disposable test device with:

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
