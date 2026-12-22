# Build BMS POS+ Retail Local installers

Windows setup explicitly returns exit code 0 after successful install or repair. Optional
installation inventory and license reporting failures must not become the installer's result via
PowerShell's inherited `LASTEXITCODE`. Reboot-required setup still returns 3010; real setup failures
retain their error report. Empty optional native arguments are omitted for Windows PowerShell 5.1.

เส้นทาง build หลักสำหรับ Windows, Ubuntu และ macOS คือ **online bootstrap** ขนาดเล็ก เครื่องร้านต้องมี
อินเทอร์เน็ตในการติดตั้งครั้งแรก ตัว installer บรรจุเฉพาะ native agent, public release keyring และ
ตัวควบคุมติดตั้ง แล้วดาวน์โหลด Web, WS, PostgreSQL, Redis, private runtime และ POS Desktop จาก
signed release manifest แบบ resume ได้ พร้อมตรวจ publisher signature, SHA-256 และ OCI digest ก่อนใช้

offline bundle ขนาดใหญ่ยังเก็บไว้เป็นทางเลือกสำหรับ recovery หรือร้านที่ได้รับอนุมัติให้ติดตั้งแบบ
ไม่มีอินเทอร์เน็ตเท่านั้น โดยต้องระบุทั้ง `-Distribution Offline` และ `-AllowOfflineRecovery`
อย่างชัดเจน ห้าม fallback จาก Online ไป Offline อัตโนมัติเมื่อ URL, keyring หรือ target ที่ต้องการ
ยังไม่พร้อม; build ต้องหยุดและแก้ prerequisite ของ Online แทน

## Architecture ที่รองรับ

| ระบบ | Retail Local Server | POS Desktop แยก | หมายเหตุ |
| --- | --- | --- | --- |
| Windows | x64 | x64, x86 legacy | Windows x86 รันได้เฉพาะ POS client ไม่ใช่ local server |
| Ubuntu 22.04/24.04 | x64 | x64 | Electron 43 และ runtime images ไม่มี Linux 32-bit target |
| macOS 12–14 | — | Apple Silicon/Intel | รองรับเฉพาะ POS Desktop; ต้องเชื่อม Retail Local Server เครื่องอื่น |
| macOS 15+ | Apple Silicon/Intel | Apple Silicon/Intel | online bootstrap แยกสถาปัตยกรรม; ยังเป็น unsigned technical pilot |

ห้ามสร้างหรือเผยแพร่ Retail Local Server เป็น x86/32-bit เพราะ preflight, support matrix,
PostgreSQL/Redis images และ Electron รุ่นที่ใช้อยู่ไม่รองรับปลายทางนั้น สคริปต์ build ค่าเริ่มต้นและ
ผลลัพธ์ทั้งหมดเป็น x64; การส่ง `-Architecture x86` จะหยุดพร้อม error

## สิ่งที่ต้องมีสำหรับ online bootstrap

**Desktop changes require a new payload release.** Building the small bootstrap does not build
Electron and does not update a manifest's `desktop` component. Build the desktop packages from the
new source (the afterPack gate checks the actual archive), prepare new component digests, obtain a
new manifest signature through the existing signing authority, and publish to a new versioned URL.
Do not label a bootstrap pointing at an older manifest as containing the new Admin-button fix.
Unsigned staging candidates are not install-ready online releases; keep them separate from public
downloads until signing, publication, and real download/installation verification are complete.

- Windows 11 x64 และ PowerShell 7 (`pwsh`)
- Go ตาม `apps/retail-local-agent/go.mod`: build agent ด้วย toolchain **1.27.5 หรือใหม่กว่า**
  (มาตรฐาน 1.27.4 มี advisory ที่ `govulncheck` พบในเส้นทางที่เรียกจริง).
  เครื่อง build แบบ offline ต้องเตรียม toolchain ที่แก้แล้วล่วงหน้า; อย่าให้ release job
  ใช้ `GOTOOLCHAIN=local` กับ Go รุ่นเก่า.
- Inno Setup 6
- WSL2 + Ubuntu สำหรับประกอบแพ็กเกจ `.deb`
- public-key-only Ed25519 keyring จากระบบ release ที่เชื่อถือได้
- HTTPS URL ของ signed manifest แยก Windows, Ubuntu, macOS Apple Silicon และ macOS Intel

private release key ต้องอยู่ใน isolated signing service เท่านั้น ห้ามวางไว้ใน repository,
installer หรือเครื่องร้าน

หลัง isolated signing job สร้างโฟลเดอร์ของ target ครบแล้ว platform administrator เลือกทั้ง
โฟลเดอร์ที่ `/admin/retail-local-runtime-releases` หน้าเว็บจะส่งเฉพาะ `release.jws.json`,
`SHA256SUMS` และ `*.artifact` ที่เป็น public payload (ไม่ส่ง `release-descriptor.json`,
promotion evidence หรือไฟล์ key) ระบบจะ stream ไฟล์ ตรวจ Ed25519 signature
ด้วย public keyring ตรวจ URL/size/SHA-256 ของ component ทุกตัว แล้ว publish ไปยัง
`<release-root>/retail-local/<version>/<target>` แบบ atomic และแก้ทับไม่ได้ หน้า
`/admin/retail-local-releases` ยังใช้สำหรับไฟล์ bootstrap installer ที่ลูกค้าดาวน์โหลดเท่านั้น
ห้ามอัปโหลด private signing key, build-only metadata หรือ unsigned draft ผ่านหน้าใดก็ตาม

## 1. เปลี่ยน version

```powershell
pwsh .\deploy\retail-local\build-release.ps1 -Version 0.2.13 -UpdateVersion
git add apps/desktop/package.json apps/desktop/package-lock.json
git commit -m "build: bump Retail Local to 0.2.13"
```

## 2. Build online bootstrap บน Windows

```powershell
pwsh .\deploy\retail-local\build-release.ps1 `
  -Version 0.2.13 `
  -Keyring C:\secure\bms\trusted-release-keys.json `
  -ReleaseBaseUri https://releases.jachoei.com/retail-local `
  -ActivationUri https://bms.jachoei.com/api/bms/retail-local/activate
```

ผลลัพธ์หลักอยู่ใน `artifacts/retail-local/`:

All three PowerShell builders default to `https://releases.jachoei.com/retail-local`.
`release-urls.ps1` derives `<base>/<version>/<folder>/release.jws.json` for Windows x64,
Windows x86 POS, Linux x64 and both macOS CPUs. The x86 folder is **windows-10-x86**;
the signed target remains **windows-10-x86-pos**. Explicit per-target manifest arguments
remain available for controlled tests/other release channels; there is no automatic GitHub fallback.
Activation/inventory still use the separate BMS control-plane URL, not the static release host.
Changing the hosting base requires rebuilding bootstraps AND changing component URLs in newly
signed manifests. Copying files does not change embedded URLs or make unsigned drafts installable.

New release artifacts use the `BMS-POS-Plus-Retail-Local-*` prefix. Keep previously signed
`BMS-Retail-Local-*` manifests and files published for existing installations; the
updater follows the signed component URL instead of deriving a filename from the product
name. Installer titles and installed shortcuts display **BMS POS+ Retail Local**.

- `BMS-POS-Plus-Retail-Local-Server-POS-<version>-windows-x64.exe`
- `BMS-POS-Plus-Retail-Local-Server-<version>-windows-x64.exe`
- `BMS-POS-Plus-Retail-Local-Server-POS-<version>-linux-x64.deb`
- `BMS-POS-Plus-Retail-Local-Server-<version>-linux-x64.deb`
- `BMS-POS-Plus-Retail-Local-POS-<version>-windows-x64.exe`
- `BMS-POS-Plus-Retail-Local-POS-<version>-windows-x86-legacy.exe`
- `BMS-POS-Plus-Retail-Local-POS-<version>-linux-x64.deb`
- `.sha256` และ `.json` metadata ของแต่ละไฟล์

ชื่อ `server-pos` หมายถึง signed manifest มี POS Desktop เป็น component ที่ดาวน์โหลดหลังตรวจสอบ
ไม่ได้หมายความว่า Electron มี database หรือ business logic ของตัวเอง
`server` ใช้ signed manifest ชุดเดียวกัน แต่ `stage-server` จะไม่ดาวน์โหลด ติดตั้ง หรืออัปเดต
Desktop component บนเครื่อง Server-only

POS-only ทั้งสามไฟล์เป็น bootstrap ขนาดเล็กเช่นกัน ไม่ได้ฝัง Electron ไว้ใน installer และใช้
`stage-desktop` ดาวน์โหลดเฉพาะ Desktop component แบบ resume ได้ Windows x86 ใช้ signed manifest
แยกจาก x64 เพราะตัว Electron installer คนละสถาปัตยกรรม ส่วน Linux x86 ไม่มี target ที่รองรับ
`-ActivationUri` ยังเป็น control-plane origin สำหรับ installation inventory ของ POS-only ด้วย
และต้องไม่ใช้โดเมนของ release manifest แทน เพราะ payload อาจอยู่บน GitHub หรือ object storage;
การรายงานยังเป็น best-effort และไม่ทำให้การติดตั้งล้ม

Builder ปกติปฏิเสธโดเมนตัวอย่างและ `.invalid` เพื่อไม่ให้ไฟล์ทดสอบถูกส่งให้ร้านโดยบังเอิญ
`-AllowTestEndpoints` มีไว้สำหรับ smoke test ภายในเท่านั้น และเติม `SMOKE-ONLY` ในชื่อ artifact
อัตโนมัติ

## 3. Build offline recovery bundle

ใช้เฉพาะเมื่อตั้งใจสร้าง payload เต็มขนาดใหญ่และ Docker Desktop พร้อมทำงาน:

```powershell
pwsh .\deploy\retail-local\build-release.ps1 `
  -Version 0.2.13 -Distribution Offline -AllowOfflineRecovery
```

เส้นทางนี้สร้าง Server, Server + POS, POS-only และ image archive แบบเดิม จึงใช้พื้นที่ build มากกว่า
20 GB และ artifact รวมหลาย GB ห้ามใช้เป็นค่าเริ่มต้นสำหรับการ upload release

## 4. Build macOS online bootstrap

เตรียม signed release แยกตาม CPU ก่อน ตัวอย่าง Apple Silicon (Intel เปลี่ยนเป็น `x64` และใช้
`BMS POS.app` ที่ build สำหรับ Intel):

```bash
deploy/retail-local/managed-runtime/macos/prepare-release.sh \
  --version 0.2.13 \
  --architecture arm64 \
  --base-url https://releases.jachoei.com/retail-local/0.2.13/macos-15-arm64 \
  --desktop-app 'apps/desktop/dist/mac-arm64/BMS POS.app' \
  --private-key /secure/bms-release/release-private.pem \
  --key-id production-2026-09
```

จากนั้น upload เฉพาะไฟล์ใน release directory ไปยัง `--base-url` เดิม แล้วสร้าง bootstrap ทั้งสอง CPU
บน Mac จริง:

```powershell
pwsh ./deploy/retail-local/build-release.ps1 `
  -Version 0.2.13 -Target MacOS -Distribution Online `
  -Keyring /secure/bms-release/trusted-release-keys.json `
  -ReleaseBaseUri https://releases.jachoei.com/retail-local
```

ผลลัพธ์รวม 4 ไฟล์: `.pkg` online bootstrap สองไฟล์ และ POS-only `.dmg` online bootstrap สองไฟล์
สำหรับ `arm64` และ Intel `x64` ตามลำดับ ทั้ง `.pkg` และ `.dmg` ไม่มี Electron, Lima, Ubuntu,
Moby หรือ service images ฝังอยู่ จึงมีขนาดเล็ก ตัว POS-only จะดาวน์โหลดเฉพาะ signed
`desktop.artifact` ที่ตรงกับ CPU ในการติดตั้งครั้งแรก ส่วน Server + POS จะดาวน์โหลดทุก component
ที่จำเป็น หลัง setup ร้านแล้ว private runtime ยังทำงานในเครื่องตามเดิม (Intel คือ x64 ไม่ใช่
macOS 32-bit) POS-only รองรับ macOS 12 Monterey ขึ้นไปตาม Electron Desktop shell ส่วน Server และ
Server + POS ยังคงต้องใช้ macOS 15 ขึ้นไปตาม Managed Runtime support matrix

- `BMS-POS-Plus-Retail-Local-Server-POS-<version>-arm64.pkg`
- `BMS-POS-Plus-Retail-Local-Server-POS-<version>-x64.pkg`
- `BMS-POS-Plus-Retail-Local-POS-<version>-macos-arm64.dmg`
- `BMS-POS-Plus-Retail-Local-POS-<version>-macos-x64.dmg`

เมื่อต้องสร้าง full offline recovery package ให้ระบุ Offline อย่างชัดเจน:

```powershell
pwsh ./deploy/retail-local/build-release.ps1 `
  -Version 0.2.13 -Target MacOS -Distribution Offline -AllowOfflineRecovery
```

ทุก installer ปัจจุบันยัง unsigned internal technical pilot จนกว่าจะผ่าน code signing,
clean-machine, update/rollback, backup/restore และ hardware acceptance gates ห้ามใช้ `-SkipTests`
กับไฟล์ที่จะส่งให้ร้าน

## Release gate สำหรับ Online Installer

### Interrupted first installation

Run the same online installer/setup again after reconnecting the network or restarting the machine.
Do not uninstall, erase shop data, remove the private VM, or delete `.env` to retry installation.
The retry still fetches and verifies the signed release manifest. It reuses complete components
only after checking size and SHA-256, resumes `.part` files using validated HTTP Range responses,
and restarts an individual corrupt component once instead of trusting its partial prefix.

Agent 0.5.3 uses an OS-held download lock that is released on process death/reboot, including when
lock metadata is incomplete. Corrupt download-progress JSON is preserved as diagnostic evidence
and rebuilt from verified component files; it is not an installation receipt or business data.
Runtime-file transfers check length/hash before atomic replacement and flush before/after rename.
Secrets and provisioning checkpoints must survive retries without regeneration or another shop.

Agent 0.5.4 executes WSL commands with `--exec`: otherwise WSL's default shell evaluates
`$(...)` before the runtime write creates its temporary file, breaking nested receipt/config writes.
An opt-in integration test (`BMS_TEST_WSL_DISTRO=Ubuntu`, `go test -run TestWSLRuntimeWriteQuoting`)
checks real Windows-to-WSL byte transfer in an isolated `/tmp` directory, including UTF-8 content.
Windows/Linux updates now check the existing shop before downloading/loading new images. If it is
stopped, preparation starts only existing containers (no `compose up`, migration or secret reset),
then waits at most 180 seconds for health with visible status. An unhealthy database still blocks
updates and needs diagnostics; the encrypted backup and transaction health gates remain mandatory.

Windows preserves unregistered disks left by an interrupted WSL import and uses a new directory
for another import. It never unregisters a potentially data-bearing VM automatically. A registered
but damaged VM, damaged database, invalid existing secrets, or unreadable final receipt requires
diagnosis/restore rather than an automatic erase. Linux configures interrupted package operations
before installing dependencies; unrecoverable package-manager errors still stop visibly. A complete
Linux/macOS receipt takes a service/health recovery path instead of provisioning a second shop.

Reopening the Windows installer with an existing receipt restores the runtime startup task and
checks the signed manifest. The same version repairs the signed POS component and checks the
existing server health without changing its schema, images, secrets, or shop receipt; a newer
version still uses the backup-first update transaction. Downgrades remain rejected. Check-only
never installs components, and a failed POS repair remains a setup failure. A missing registered
WSL runtime is a diagnostic error, not permission to create a replacement shop over preserved data.
Linux repeat setup reinstalls its runtime controls and service unit and re-enables startup, which
uninstall had disabled. The macOS app launcher always enters the idempotent setup path so a receipt
written before the final pairing/launch step cannot bypass recovery.

Each update attempt creates a separate encrypted pre-update backup. Retrying a version after
rollback or an interrupted backup no longer collides with the previous attempt's filename, and
previous recovery backups are retained. The transaction regression suite verifies rollback,
retry of that same version, successful commit, and preservation of the first backup.

Provisioning is database-idempotent. If power is lost after its database commit but before the
one-time POS token is checkpointed, the shop/admin remain intact; the operator may need to pair POS
using the existing administrator account. Setup must never reset the owner's credentials to get
past that case. Re-entering details does not replace the already-provisioned shop or its password.

Automated tests kill a real download subprocess, reopen the lock, resume bytes and verify the final
hash. Additional tests cover corrupt prefixes, wrong Range responses, torn state, interrupted
runtime-file input, failed Windows metadata replacement and late Linux/macOS setup retries.
These tests do not simulate storage-controller failure or prove recovery from every physical power
loss. Perform hard-power-off acceptance in disposable VMs/snapshots, not on a live shop machine.

การ build สำเร็จอย่างเดียวไม่ถือว่าพร้อมปล่อย Workflow
`.github/workflows/retail-local-managed-runtime.yml` ต้องผ่านทั้งสามระบบก่อนสร้าง release:

- Windows: build Server + POS x64 และ POS-only x64/x86 ด้วย Inno Setup จริง
- Ubuntu: build และ inspect Server + POS กับ POS-only `.deb` จริง
- macOS: build Server + POS `.pkg` และ POS-only `.dmg` สำหรับ Apple Silicon/Intel บน runner macOS จริง

ทุก online bootstrap ต้องไม่เกิน 25 MiB และต้องไม่มี service image, Electron หรือ application
payload ฝังอยู่ การติดตั้งครั้งแรกจึงต้องต่ออินเทอร์เน็ตเพื่อดาวน์โหลด signed manifest และ payload
ที่ตรงกับ OS/CPU แบบ resume ได้

The native CI jobs also execute `scripts/retail-local-bootstrap-behavior.test.mjs`: Windows POS
and Server EXEs must return failure when their child setup fails or is cancelled; the Server
accepts reboot-required status without reporting an installation error. Windows prerequisites
accept DISM status 3010 and WSL discovery normalizes embedded NUL characters. macOS progress must handle
events without optional fields. Linux runs data-preserving uninstall in a disposable container
with a deliberately stuck service. Manifest requests have a 60-second request limit; Unix
installers additionally stop a stalled response and retry within a bounded window. Payload
downloads retain their separate idle timeout so a large download can continue while bytes arrive.
The Windows native agent temporarily disables console Quick Edit during its work, then restores
the original input mode. This prevents an accidental text selection from pausing progress output;
it does not change the user's persistent terminal settings.

Windows uninstall tests inspect the second-phase uninstaller log, not only the launcher exit
code: Inno can return success while a script callback raises `Could not call proc`. Inno destroys
`UninstallProgressForm` before `usPostUninstall`, so that callback must log completion without
accessing the form. The native regression test compiles the production callback into an isolated
disposable installer; it never stops or removes an existing shop.

These are controlled failure tests, not evidence that a production signed release has completed
first-run provisioning on every supported machine. CI smoke artifacts use test endpoints and
must never be uploaded as customer installers. Existing published pilot files are not rebuilt
by this workflow.

CI นี้เป็น package-level gate ไม่แทน clean-machine acceptance ก่อนส่งลูกค้า รุ่นที่จะปล่อยจริงยังต้อง
ติดตั้งและอัปเดตบนเครื่องจริงตามรายการใน `docs/business/retail-local-ga-readiness.md`; macOS ยังเป็น
technical pilot จนกว่าจะลง Developer ID, notarize และผ่าน Gatekeeper บน Apple Silicon/Intel
