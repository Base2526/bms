# BMS Desktop Kiosk (assisted pilot)

Standalone Electron shell for restaurant `/kiosk/[token]` and food/beverage
assisted-pilot `/retail-kiosk/[token]` customer pages. The exact URL chooses
the corresponding public and device API; the server checks the credential,
archetype and branch. Retail requests are reviewed and sold in retail `/pos`.
It is not Desktop POS and cannot accept proposals, settle checks or print receipts.
For either URL, pairing, cold start, renderer crash, main-frame reload and
discarding a customer window keep the guest closed. Staff acknowledge checking
pending/recent branch POS requests
and enter a fresh server-verified maintenance PIN before reopening. Retry
alone cannot pass this gate. The acknowledgement is a human declaration, not
server proof of review; the maintenance PIN grants no POS authority.
The current `0.1.0-pilot.17` source is an assisted pilot. A local package or
fixture pass does not publish a signed branch installer or establish readiness
for an unattended customer screen.
The 30 Nov 2026 Windows source recheck ran lint, 11/11 Node unit tests,
10 renderer-smoke screenshots at desktop/mobile sizes in Thai/English, and
six native-main integration fixtures covering both URL workflows. Physical
touch, real POS/receipt and macOS/Linux acceptance remain untested. A later
[2026-12-07 local fixture recheck](../../docs/architecture/kiosk-backend-printer-recheck-2026-12-07.md)
ran disposable restored-DB Kiosk suites, browser fixtures and Electron checks;
it did not verify the target deployment or physical acceptance.

The optional idle promotion is configured per branch in the Web manager floor
screen. Only published private still images are shown after 60 seconds on a
READY screen with an empty cart; first touch returns to the normal dining-mode
choice. The existing 120-second idle reset is separate, and a pending or
uncertain submission is never covered. No media shows when offline, paused,
revoked or unset. Video publication is disabled pending file/codec verification
and playback tests on target kiosk hardware. Browser fixtures do not prove
physical touchscreen behavior.

## Provisioning

1. Manager: at `/admin/restaurant-floor`, select the branch, register a
   kiosk device for each screen, copy each one-time device credential and set its 6–8 digit
   maintenance PIN. Cashier PINs remain at `/admin/pos-devices`.
2. Cashier on a paired POS with an open shift and `restaurant.floor.manage`:
   issue the public customer URL in `/pos/restaurant` → Kiosk.
3. IT on the touch machine: install **BMS Kiosk**, enter the public URL and
   dedicated device credential. On Mac, **Staff window mode** is selected by
   default. Uncheck it only for a locked customer screen, or keep it for a staff-supervised Mac with
   native red/yellow/green controls. This is a one-time choice that the app
   remembers on this device. Window mode allows access to the Mac desktop and
   must not be described as a locked customer kiosk. The app checks the active
   URL and device belong to the same branch before opening the customer
   renderer. The credential and display choice are encrypted using Electron
   `safeStorage` in the app's own `userData` directory. Existing installations
   without a saved choice open in staff window mode from pilot.10 onward. A device
   that explicitly saved **CUSTOMER_LOCKED** remains locked. Staff window mode
   exposes the Mac desktop without a maintenance PIN; use locked mode for an
   unattended customer-facing machine.
   On the Mac setup screen, click the URL or device credential field and press
   `Command+V`, or right-click that field and choose **วาง / Paste**. Paste is
   available only in the local staff setup screen, not as a native bridge on
   the customer page. The masked URL shown in an empty field is a placeholder,
   not the URL value that will be verified.
4. In staff window mode, click the app window to make **BMS Kiosk** the active
   macOS app, then open its menu **BMS Kiosk →
   เปลี่ยน URL / ตั้งค่าเครื่อง…**. The window toolbar has no settings
   button. The customer page uses the standard Mac title bar in a window and
   fills the native fullscreen Space without a second toolbar. In locked
   fullscreen mode, use the staff control at the top right.
   The native app menu also works if that control is hidden by a fullscreen
   Space, the customer page shows an error, or the network is down.
   `Control+Option+K` is a shortcut for the same action (`Ctrl+Alt+K`
   on Windows). Confirm that any unfinished cart
   on this screen will be cleared, then enter this device's maintenance PIN.
   This PIN changes device settings only; POS employees use their own cashier
   PINs. The menu locks on exit or after two minutes. It offers **Return to
   customer screen**, **Open resizable window** (Mac), and **Change URL / device
   settings**. **Minimize temporarily** appears only in locked fullscreen mode;
   staff window mode uses the native yellow button or `Command+M`. The window opens smaller than the Mac desktop,
   has a standard title bar and can be resized by dragging an edge. The green
   macOS button enters native fullscreen; click it again or press `Control+Command+F`
   to return to the resizable window. This fullscreen is still staff window mode:
   macOS can reach the Desktop, so it is not the locked customer mode. The
   PIN-gated menu switches to locked customer fullscreen. The choice remains after the app restarts. Switching modes clears
   the previous customer's cart and rechecks the device and URL. In window
   mode, the native yellow title-bar button or `Command+M` minimizes directly;
   no second PIN is needed. Minimize clears that screen's cart. Clicking the
   Dock icon checks the device and URL again before a fresh customer page
   appears. Use window mode only while staff supervise the Mac desktop.
   A recovery screen also offers staff settings through the same PIN. A network
   outage does not bypass PIN verification: the menu opens, but changing mode
   must wait until the device can be checked by the server again.
   From pilot.11, the setup and recovery screens also use a normal Mac window
   with native red/yellow/green controls when staff window mode is selected.
   A corrupt saved config stays locked until staff repair it; an explicit
   **CUSTOMER_LOCKED** choice never turns into a desktop-accessible window.
5. In staff window mode, press the native yellow button or `Command+M` once
   to minimize. This immediately discards that screen's customer renderer and
   cart. Click the Dock icon to reopen; staff review branch POS requests and
   pass a server-verified maintenance PIN before a fresh customer page appears,
   with the previous window size. In locked fullscreen
   mode, use the PIN-gated **Minimize temporarily** action and confirm the
   cart warning. Only this app window is minimized. The branch URL, other
   kiosks, device credential/PIN and already submitted requests are untouched.
   Click BMS Kiosk in the Dock to return. Staff review recent/pending POS
   requests and pass the server-verified maintenance PIN. The app then checks
   the device, PIN revision and branch URL before it creates a fresh customer
   session. If verification fails, it shows recovery instead of an old cart.
   If macOS policy prevents minimizing, the app shows a safe error screen.

**Mac black-screen recovery:** An older pilot build can leave a blank native
fullscreen Space after leaving the customer screen. Press `Command+Tab` to
switch apps; if the Space stays black, press `Command+Option+Escape`, select
**BMS Kiosk**, and choose **Force Quit**. Start the updated app again. Force
Quit does not rotate the branch URL or device credential and does not cancel
requests already submitted to the POS. The updated Mac shell keeps the staff
screen in a normal window above the customer Space, clears the old customer
page, and leaves native fullscreen before closing that window. In staff window
mode, setup and recovery also show native window controls. Install the
new package manually after quitting the old app; packaging never replaces the
installed copy.

On a small screen, the same staff button and menu remain available. The native
staff button is not part of `/kiosk/[token]` in a regular browser. Wrong PINs
still count toward the existing rate limit and PIN lock; opening this menu or
minimizing does not rotate the branch URL or expire pending requests.

### วิธีใช้บน Mac (ภาษาไทย)

ในโหมดหน้าต่างพนักงาน คลิกหน้าต่างแอปให้เมนูด้านบนเปลี่ยนจาก Finder เป็น **BMS Kiosk**
แล้วเปิดเมนู macOS **BMS Kiosk → เปลี่ยน URL / ตั้งค่าเครื่อง…**
แถบหน้าต่างไม่มีปุ่มตั้งค่าซ้ำ เมื่อกดปุ่มสีเขียวเข้า fullscreen จอลูกค้าจะใช้พื้นที่เต็ม
โดยไม่มีแถบชื่อซ้อนหรือช่องว่างด้านบน ส่วนโหมดจอลูกค้าล็อกยังมีปุ่มมุมขวาบน
หากปุ่มไม่ขึ้นให้ใช้เมนู macOS เดียวกัน หรือกด
`Control+Option+K` เมนูนี้เปิดได้แม้หน้าเว็บแสดงข้อผิดพลาดหรือเครือข่ายขัดข้อง
แต่ต้องต่อ server ได้ก่อนจึงจะตรวจ PIN และเปลี่ยนโหมดได้ ยืนยันการล้างตะกร้า
ที่ค้างบนจอนี้ แล้วกรอก
PIN ดูแลจอ (ไม่ใช่ PIN พนักงาน POS) จากเมนูเลือก **เปลี่ยน URL / ตั้งค่าเครื่อง** เพื่อไปยังช่อง URL, **กลับหน้าลูกค้า** หรือ
**ย่อแอปชั่วคราว** เฉพาะโหมดจอลูกค้าล็อก; โหมดหน้าต่างใช้ปุ่มสีเหลืองหรือ
`Command+M` จึงไม่แสดงปุ่มย่อซ้ำในเมนู การย่อในโหมดล็อกมีหน้าต่างยืนยันอีกครั้ง กดไอคอน BMS Kiosk
ใน Dock เพื่อกลับมา แอปจะตรวจเครื่อง, PIN revision และ URL กับ server
ก่อนเปิดจอลูกค้าใหม่ การย่อไม่ปิด URL สาขา ไม่กระทบจออื่นหรือคำขอที่ส่งแล้ว
หากระบบเครื่องไม่อนุญาตให้ย่อ จอจะแสดงเหตุขัดข้องในสถานะปลอดภัย
ถ้าแอปรุ่นเก่าค้างเป็นจอดำ ให้กด `Command+Tab` เพื่อสลับแอป หรือกด
`Command+Option+Escape` → เลือก **BMS Kiosk** → **บังคับปิด** แล้วเปิด
แอปรุ่นใหม่ การบังคับปิดไม่หมุน URL หรือรหัสจับคู่ และไม่ลบคำขอที่ส่งถึง POS แล้ว
ถ้าต้องการ **ปรับขนาดหน้าต่าง** ให้เลือก **เปิดเป็นหน้าต่าง (ปรับขนาดได้)**
ในเมนูหลังกรอก PIN แล้วลากขอบหน้าต่างเพื่อย่อหรือขยาย กด ตั้งค่าเครื่อง
และกรอก PIN อีกครั้งเพื่อเลือก **กลับไปเต็มจอ** การสลับโหมดเริ่มตะกร้าใหม่
แต่ไม่หมุน URL หรือรหัสจับคู่
ตอนจับคู่เครื่องใหม่บน Mac ระบบเลือกโหมดหน้าต่างไว้เป็นค่าเริ่มต้น
เครื่องจะจำโหมดที่เลือกหลังปิดและเปิดแอปอีกครั้ง เครื่องเดิมที่ยังไม่เคยบันทึก
โหมดจะเปิดเป็นหน้าต่างทั่วไปตั้งแต่ pilot.10 โดยอัตโนมัติ ส่วนเครื่องที่บันทึก
โหมดจอลูกค้าล็อกไว้ชัดเจนจะยังล็อกเหมือนเดิม โหมดหน้าต่างเข้าถึง Desktop ได้
โดยไม่ใช้ PIN ดูแลจอ จึงควรเลือกโหมดล็อกสำหรับจอที่ลูกค้าใช้โดยไม่มีพนักงานดูแล
เมื่ออยู่ในโหมดหน้าต่าง แอปเริ่มด้วยขนาดเล็กกว่าพื้นที่จอ ลากขอบปรับขนาดได้
ปุ่มสีเขียวของ macOS เปิดเต็มจอแบบระบบ กดซ้ำหรือกด `Control+Command+F` เพื่อกลับเป็นหน้าต่าง
เต็มจอแบบนี้ยังเข้าถึง Desktop ได้ ไม่ใช่โหมดจอลูกค้าล็อก; ถ้าจะล็อกจอต้องใช้เมนูหลัง PIN
ปุ่มสีเหลืองมุมซ้ายบนหรือ `Command+M` ใช้ย่อได้เลย แม้อยู่เต็มจอ `Command+M` จะออกจากเต็มจอก่อนย่อ
ไม่ต้องกรอก PIN ซ้ำ การย่อจะล้างตะกร้าบนจอนี้; กดไอคอนใน Dock เพื่อกลับมา
แอปจะตรวจเครื่องและ URL ก่อนเปิดจอลูกค้าใหม่ ใช้โหมดนี้เมื่อพนักงานดูแลเครื่อง
เพราะสามารถเข้าถึง Desktop ของ Mac ได้
ตั้งแต่ pilot.11 หน้าจอตั้งค่าและหน้ากู้คืนของโหมดหน้าต่างก็มีปุ่มแดง–เหลือง–เขียว
ด้วย หากไฟล์ตั้งค่าเสีย แอปจะคงโหมดปลอดภัยไว้จนพนักงานแก้ไข

The guest renderer has no preload, IPC bridge, POS session or cashier PIN. It
allows only the exact bound URL. The app verifies the shop and branch before a
separate staff confirmation saves the configuration. It blocks extra windows,
downloads, permissions and navigation. Network/PIN verification failures do
not unlock settings. A revoked/rotated URL or device closes the customer page;
a transient heartbeat failure does not discard an in-progress customer cart.
Customer state is held in an in-memory Electron partition, not disk. The server
checks the device credential, current PIN revision and branch URL again when
binding a screen, including after a PIN or credential change.
Native load callbacks are bound to their own window: a page that finishes
loading late cannot hide a PIN/recovery screen or revive an earlier guest.
Late device/PIN and URL checks also cannot finish a cancelled setup or
maintenance step, keep its pending proposal, or reopen a customer window after
the staff screen has changed. An encrypted rename already in progress may
leave a verified credential for the next launch. On Linux the app accepts only
identified Secret Service/KWallet secure-storage backends; `basic_text` and unknown backends
leave the saved credential untouched and open recovery. Each encrypted read/write
rechecks the backend, so a keyring becoming unavailable during a running session
cannot silently write a credential with a fallback backend.
The native customer window checks the document response status and visible page
content before showing it. A non-2xx document or an empty page opens a local
recovery screen rather than a blank customer window. Recovery never displays the
branch URL or credential; changing device settings still requires the maintenance
PIN. The bundled staff screen also has a static local fallback if its renderer
cannot show any content. The fixture-only `test/native-gui-probe.mjs` covers
normal, empty-200 and HTTP-500 native page loads.
The screen distinguishes wrong branch, URL rotation, PIN change or missing PIN,
request throttling (429), unavailable shared rate limiting (503), network
timeout, server error, secure-storage failure and renderer crash. A 429 is not
a PIN lock; staff should wait and retry, while a locked PIN requires the
manager's back-office action or the lock interval to expire.
Public URL validation requests the small `?identity=1` response and requires
bounded JSON with a store and branch. HTTP 410 with the expected API code closes
the guest as an invalid URL; unexpected 400/401/403/404, HTML, empty or oversized replies are protocol
errors and do not prove rotation. After an uncertain submission sits idle for
two minutes, the Web guest masks the old cart and asks staff to inspect POS;
restarting the native guest still requires its POS-review and maintenance-PIN gate.
Device and URL checks use Electron's network stack and the operating system's
trusted certificate authorities. A local development certificate must be
trusted by the OS; the app never disables HTTPS certificate verification.
Catalog images may come from external URLs. The Web kiosk sets `no-referrer` and
the native guest session removes `Referer` on external requests so its public
URL token is not sent to an image host; broken images use the Web fallback.

## Windows pilot machine

- Use a dedicated standard OS account for customers and a separate IT
  administrator account. Record the Windows edition/build, touch monitor,
  resolution, scaling and OS policy in the pilot checklist. The packaged app
  attempts per-user launch registration at sign-in; a real
  logout/login and reboot test is still required.
- Electron fullscreen does not lock Windows. For an Electron desktop app,
  evaluate [Shell Launcher](https://learn.microsoft.com/windows/configuration/shell-launcher/)
  on a supported Enterprise/Education/IoT Enterprise edition and add explicit
  lockdown policy; Shell Launcher has no default lockdown rules. Microsoft
  describes [Assigned Access](https://learn.microsoft.com/windows/configuration/kiosk)
  for Edge/UWP single-app or a restricted multi-app experience. Do not assume
  that Pro Assigned Access can directly host this Electron app as a single-app
  kiosk. IT must select and test the OS policy for the actual edition before
  customers use the screen. Shell Launcher and Assigned Access cannot both be
  configured on one system.
- Install the Windows x64 package under IT supervision, select the customer
  touch display as primary, calibrate all corners, test 100/125/150% scaling,
  virtual keyboard (Thai/English), reboot and network recovery. Test Alt+Tab,
  Alt+F4, Windows key, touch gestures and a newly attached USB keyboard under
  the chosen OS policy. POS pairing and printer credentials do not belong on
  the kiosk account.
- Upgrade with the same OS account; verify encrypted configuration survives
  and the active URL still binds. Test a rollback installer separately before
  approving a version. A reinstall does not prove config recovery by itself.
- To retire a machine: disable the public URL from POS, revoke the kiosk device
  in the back office, confirm pending proposals have been handled, then have
  IT uninstall the app and remove its dedicated `userData` record and OS
  account according to the shop's retention policy. Never copy the encrypted
  record to a different OS account as a recovery shortcut.
  On Windows, the encrypted record is under the kiosk account's
  `%APPDATA%\BMS Kiosk\kiosk-device.enc.json`. Only IT should rename this file
  during reprovisioning; preserve a protected copy for diagnosis until the
  manager confirms the replacement device credential works.

## Recovery

If the OS secure-storage key is unavailable, the app remains in recovery and
does not delete the encrypted record. IT must sign in to the machine with an
OS administrator account and restore the OS credential store or reprovision
the machine with a new credential issued in the back office. If a device
credential was rotated, the old one cannot verify the PIN; IT reprovisions
under OS administrator control. There is no hardcoded fallback PIN. Before
staff re-enter an order after any outage, search its request code in POS to
check whether the original proposal/check already committed.

## Fault log

The shell keeps a small local log of its own faults and sends it to the paired
BMS server in the background (`POST /api/bms/kiosk-diagnostics/events`, same
device credential). It is assisted-pilot evidence, not monitoring: nothing on
screen waits for it, and a failed upload never changes or delays ordering.

- Each entry holds a time, a fixed action and code (`src/diagnostic-codes.mjs`),
  an HTTP status or Electron load error number where there is one, the app
  version and the platform. It never holds a message, URL, credential, PIN,
  shop or branch name, cart or customer data.
- File: `kiosk-diagnostics.json` in the kiosk account's `BMS Kiosk` data folder
  (Windows: `%APPDATA%\BMS Kiosk`). At most 500 entries, for at most 30 days.
  An entry leaves the file when the server confirms it. Entries that had to be
  dropped are counted, and the count is reported too. A damaged file is renamed
  to `kiosk-diagnostics.json.unreadable`; only the latest one is kept.
- The same fault is recorded again only after it recovered or after 10 minutes.
  Failed uploads retry after 30 seconds, then up to every 15 minutes. After a
  401 the entries stay, and sending resumes once the server accepts the
  credential again.
- Installing another URL or credential starts a new pairing. Entries from an
  earlier pairing, including those from before the first one, are never sent;
  they can only be exported.
- Export: open staff settings, enter the maintenance PIN, then choose **Save
  this device's fault log**. A revoked credential cannot pass the PIN check, so
  export then has to wait until the machine is paired again. Close the save
  dialog before leaving the machine: it stays open when the maintenance time
  runs out, although the file is then no longer written.

What it cannot see: an order request whose result is unknown (the customer page
has no link to this shell), a fault inside the page that still shows text, a
native crash, power loss or forced stop of the app (only an uncaught error in
the main process leaves a crash marker, `kiosk-crash.json`), the POS, the
kitchen or a printer. An empty log does not prove that the screen worked.

## Verification

```sh
npm ci
npm run lint
npm test
npm run test:smoke
npm run test:integration
npm run pack:win
```

On macOS, run the same checks and replace `pack:win` with `npm run pack:mac`.
This creates unsigned Intel (`x64`) and Apple Silicon (`arm64`) DMGs in
`apps/kiosk-desktop/dist/`. They are for local testing; macOS distribution
requires Developer ID signing, notarization, and checks on the target Mac.
The Windows pilot setup and release flow below does not publish these DMGs.
The packaged app accepts exact kiosk URLs from `https://bms.jachoei.com` and
`https://jachoei.com`; the device credential and URL must be issued by the same
server and branch. Other origins and non-kiosk paths remain blocked.

`test:smoke` is a local Electron renderer fixture. `test:integration` runs the
real native main against a local FAKE HTTP server in a temporary OS data
directory, including a transient outage, device revocation and both workflow
recovery gates. Both write
screenshots to
`.test-output/kiosk-desktop-shell/`. It is not a physical USB-touch, restored-DB,
KDS, printer, cash or receipt acceptance test. See
`docs/business/restaurant-kiosk-pilot-checklist.md` for the live gate.
## Download and release gate

The installation screen shows Windows x64, macOS Intel x64 / Apple Silicon
arm64, and Linux x64 separately. These are availability descriptions, not
three download channels. Running an Electron app locally, producing a package,
and publishing a verified installer to a branch are separate gates:

| OS | Package in the main checkout | Verified branch distribution |
| --- | --- | --- |
| Windows x64 | NSIS `.exe` (`pack:win`); Windows 10 x64 is the pilot minimum | Only a checksum-matching, Authenticode-verified release from an approved signer explicitly granted to the branch |
| macOS Intel / Apple Silicon | Source has an unsigned `pack:mac` DMG build target; no signed/notarized release package | Closed. Define a supported minimum OS, test both architectures, sign with Developer ID, notarize, verify the result, and test installation before designing a Mac release channel |
| Linux x64 | No package format or minimum distribution defined | Closed. Select and test a package format and publisher/integrity verification before designing a Linux release channel |

The current server upload and download routes remain Windows-only; neither
macOS nor Linux can be published by renaming a package or presenting a Windows
Authenticode result. No installer contains a branch URL, device credential,
maintenance PIN or cashier PIN. If a branch has no verified release, the UI
shows that state without a download action.

Platform release management now selects the OS first. Windows x64 selects an
NSIS `.exe`; the admin page reads the version and architecture from the required
filename and hashes the selected file in yielding chunks. The administrator
reviews the computed SHA-256 and minimum OS before uploading. The server
compares the stored bytes to that digest and rejects content without a PE and
NSIS header. A valid package format alone is not signature evidence. The
platform administrator must run the on-demand stored-file verification before
the branch publish button is enabled; the publish service re-verifies the bytes,
Authenticode certificate and configured signer allowlist. macOS and Linux show
their missing gates but have no upload or publish control.

The branch manager downloads a published Windows x64 installer from
`/admin/restaurant-floor` → select branch → **Kiosk device / maintenance PIN**
→ **Install BMS Kiosk**. `restaurant.floor.manage` and branch scope are checked
again by the download API. Only a platform administrator uploads a draft and
publishes it for a branch. Android/iOS public app links and Retail Local POS
packages are separate release channels. The customer kiosk page has no download.

After a customer submits a request, the branch manager can search its visible request code at
`/admin/restaurant-floor` under **Track kiosk requests**. This read-only view distinguishes a
pending proposal, an accepted check and a paid POS sale, with the check's current order, receipt
and pickup number when present. New accepted requests also retain each check-item identity so
the manager can follow items after later kitchen rounds or split/merge. Incomplete legacy or
partially returned evidence requires POS review. It does not authorize acceptance or payment. If the read fails,
staff verify the code and bill in the paired POS before entering anything again.

The platform administrator records the SHA-256, uploads the NSIS `.exe` as a
draft, and checks the actual stored bytes and Authenticode signature before
publishing. A locally built unsigned installer remains a draft; it is **not**
available to a shop. After download, IT compares the downloaded SHA-256 to the
back-office value (`Get-FileHash -Algorithm SHA256`) and verifies Authenticode
(`Get-AuthenticodeSignature`) reports `Valid`, then checks the signer against
the approved BMS signing identity. A filename or uploaded checksum alone does
not prove a signature. The Web release service requires the verified certificate
thumbprint in `BMS_KIOSK_APPROVED_SIGNER_THUMBPRINTS` before publish and on each
download. IT must configure this server-side allowlist from the approved
certificate, never from the upload form. Empty or malformed configuration
blocks delivery. The Linux verifier currently cannot extract that thumbprint;
publish on Linux remains blocked until this is implemented or a Windows
verification worker is used. The current package has previously reported `NotSigned`;
signing, verification and installation on the actual pilot machine remain
release gates.

For upgrade or rollback, IT uses an explicitly published and signed version,
records its checksum, installs under the same OS account, and verifies that the
encrypted configuration survives and the URL/device still bind. A hidden
release is no longer downloadable; ask the platform release administrator for
an approved version. If download or verification fails, do not install the
file or switch to a public mirror. Keep POS ordering available while IT resolves
the release. The private release store must be durable across web instances;
local ephemeral container storage is insufficient for this route.
