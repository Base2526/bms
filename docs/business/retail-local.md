# BMS POS+ Retail Local

New Retail Local provisioning records `OFFLINE_LOCAL` with a `SINGLE_MAIN` branch policy in
migration `10.179`. The location service enforces that profile for the new installation. Existing
Local installations have no profile backfill and retain their current branch behavior. This profile
does not provide Local-to-Cloud replication; Retail Local remains a technical pilot, not GA.

## Audio and diagram guide

The public `/th/retail-local` and `/en/retail-local` pages place a 12-chapter guide below the hero,
before requirements, pricing and downloads, replacing the old six-step strip. It covers preparation,
verified download, installation, shop/POS setup, daily use, optional activation and Trial/Paid,
off-host backup setup and checking, restore/reconciliation, license transfer and updates.
Deep links such as `#retail-local-guide-backup-setup` select a chapter without starting audio.

The local `/admin/retail-local-license` page opens the same guide from activation and backup buttons.
Backup warnings link to `?guide=backup-setup#backup`, selecting the matching chapter in a drawer.
Closing it stops audio. This guidance does not submit activation, start backups or change permissions.
The existing local-mode, tenant and license-view guards continue to apply to the admin page.

Thai narration uses the same pinned synthetic voice as cost/pricing. English has translated diagrams
and captions with an explicit Thai-audio label. Audio is bundled locally, user-started, resumable within
the chapter, and advances the diagram only after the recording ends. Changing chapter, navigating away,
closing the drawer or hiding the page stops playback. Failed playback leaves readable captions and a retry.
There is a downloadable complete MP3. No browser TTS, runtime provider call or customer data is involved.
The guide keeps installation separate from activation, does not start a trial, and states the current
macOS scheduled off-host backup limitation. It is guidance for a technical pilot, not a GA claim.
The daily-use diagram separates internet services from the local sale/data path. The backup diagram
shows the recovery key separately from the host-to-USB/NAS path; neither uses an arrow implying
that core sales require cloud access or that the recovery key belongs on the backup media.

Verified on 30 October 2026: 12 generated chapters (178.4 seconds total), audio/provenance contracts,
shared-player regression checks, 300 pure suites (3,287 passed, 2 skipped, 0 failed), and production
build/type checking. Real Chrome checks passed eight groups: Thai/English at 1280/390px on the public
page and authenticated local admin route. They covered actual audio progression, pause/resume,
speed, blocked/missing media, retry, context/deep links, drawer teardown and the updated manual.
Mobile checks use viewport emulation, not physical iOS/Android hardware. This change was not deployed.

The follow-up alignment audit on the same date passed all eight browser groups again, checking
every chapter by direct selection and sequential playback on both surfaces (96 selections and
96 sequential tracks). Each check compared the selected chapter, title, full caption, three diagram
nodes, outcome and actual playing MP3 URL. Switching during playback, stale callbacks, previous/next
and replay of the completed final chapter also passed. Audio provenance/checksum and shared-player
contracts passed (4 tests), as did the updated production build. Decoding and waveform comparison
confirmed all 12 chapters occur in the downloadable summary in order, allowing for MP3 encoder
priming/padding (each chapter correlation exceeded 0.999). These checks verify script provenance,
file integrity and browser synchronization; they are not an independent human pronunciation review.

## AI usage and owner keys

Retail Local has no BMS POS+ AI point subscription. A tenant key saved in Settings or a chat provider key
configured in the local server environment is paid by the installation owner. The sidebar shows
**AI ใช้คีย์ของคุณ** / **AI uses your key** when configured, or **ยังไม่ได้เชื่อมต่อ AI** /
**AI not configured** with a link to AI Settings otherwise. This is configuration status, not a
provider connectivity/credit check; specialized OCR/pharmacy routing keeps its own requirements.
Deleting a saved key may leave a configured server key active.

The local `/admin/billing` page is an AI usage report: requests, provider attempts, input/output
tokens, attributed cost and unpriced-call counts, with feature breakdown. Reporting periods start
on the first at 00:00 Asia/Bangkok. No point balance, Cloud subscription, cloud plan selector or
point-adjustment controls are shown. Runtime records zero new point charges independent of the
internal tenant plan; old accounting evidence is preserved. Cloud-plan changes/point adjustments
are refused by the backend in local mode. The provisioned `business` plan is retained for shop
capabilities and is not evidence of an AI subscription or payment. License/trial state is unrelated.



Commercial self-install development is tracked separately in
[Retail Local Managed Runtime](retail-local-managed-runtime.md). It is an incubating Windows
WSL2/Moby, Ubuntu systemd/Moby, and macOS Apple Virtualization Framework/Lima delivery layer. The
macOS Apple Silicon and Intel online bootstraps are internal technical pilots whose clean-machine evidence,
signing, notarization, update, and recovery gates are still open; none of these
paths replaces the self-contained technical pilot package until its install, update, backup,
restore, and failure-mode gates have evidence.

`BMS POS+ Retail Local` is a deployment profile of the existing BMS POS+ codebase, not a second POS, database
model, or settlement engine. The technical pilot runs one shop on one supported host. Electron or a
browser connects to `http://127.0.0.1:3100`; the same Web/API services remain authoritative for
price, stock, permission, payment, tax documents, and audit.

## Current supported boundary

- one installation, one provisioned tenant, one `MAIN` branch, and one initial `POS-01` device;
- first-run selection of one supported shop archetype; the selected archetype is an onboarding
  preset, never an alternate price, stock, or settlement engine;
- `packages/retail-local-contract/shop-archetypes.json` is the versioned catalog authority. Offline
  packages carry that release's snapshot; Managed Runtime receives the same file as a signed,
  checksummed release component. Installers show only `enabledForNewInstall` entries that are not
  `deprecated`. Removing a type means deprecating/hiding it for new installs, never invalidating the
  stable id already stored by an existing shop. SaaS signup and later profile changes enforce the
  same new-selection rule, while the settings UI keeps an existing deprecated id readable;
- optional resumable sample data through the shared onboarding seeder; sample products follow the
  selected archetype, remain marked as fake data, and use bundled product-specific photos instead of
  remote random images; the restaurant onboarding set keeps its menu-specific food photos and also creates a visibly labelled
  starter floor with two zones and eight tables, but never mixes sample tables into an existing
  operator-created floor;
- local PostgreSQL, Redis, Web, WebSocket, and file storage packaged with Docker Compose;
- portable test ZIP with prebuilt application/PostgreSQL/Redis images and SHA-256 verification;
- deterministic ordered migrations with checksums and an advisory lock;
- first-run tenant/admin/PIN/device provisioning in one database transaction;
- database + storage + secret backup, guarded restore, start/stop/status, and backup-before-update;
- loopback-only published ports. PostgreSQL and Redis are never published to the LAN;
- Linux offline package only, **pilot, opt-in, container-tested**: `bms-retail-local-lan enable`
  puts an HTTPS gateway (shop-generated CA, TLS 1.2+, subnet-only `DOCKER-USER` rule) on the
  server's private LAN address. Web/WS stay on loopback. `enable` also advertises the LAN origin and
  shop-CA pin for one-time pairing QRs (`10.170`) and restarts web/ws for up to a minute. Desktop,
  Android and iOS pin the shop CA (iOS compiled only). A cash sale ran through the gateway image on
  one development machine (Android emulator and Desktop); nothing is verified on real shop devices
  or a real shop network
  ([local-pos-server-lan.md § M1–M2](../architecture/local-pos-server-lan.md));
- no Cloud replication. The database on this host is the sole source of truth. Moving to Cloud is a
  supervised one-time cutover, with no tool yet
  ([checklist](stock-first-onboarding-th.md#ย้ายจาก-local-ไป-cloud)).

Internet-dependent capabilities (AI providers, email, chat channels, payment terminals, carriers,
delivery platforms, and e-Tax providers) still require the internet and their real provider
configuration. Local deployment is not a promise that those external services work offline.

## Build installers

The default Windows/Ubuntu/macOS release build is the small online bootstrap. First install requires
internet access; signed release components are downloaded progressively, resumed after interruption,
and verified before use. The bootstrap never contains application images, a database, shop secrets,
or a private release key. Build it with the external public keyring and the platform-specific signed
manifest URLs documented in [`deploy/retail-local/BUILD.md`](../../deploy/retail-local/BUILD.md).

Platform administrators publish an already-signed component directory from
`/admin/retail-local-runtime-releases`. The folder picker sends the complete public target set
(`release.jws.json`, `SHA256SUMS`, and the signed manifest's `*.artifact` files) through a raw,
streaming Pages API. Publication fails closed unless the configured public keyring validates the
signature and every target, URL, size and checksum matches. A successful set is immutable under
`BMS_RETAIL_LOCAL_RELEASE_ROOT/retail-local/<version>/<target>` and is served from
`BMS_RETAIL_LOCAL_RELEASE_BASE_URL`; the static release host must map that URL to the same host
directory and support ranged downloads.

The Managed Runtime Releases table can delete a selected version/target after confirmation. This
removes its manifest, checksums and component artifacts from the release host to reclaim disk space;
other targets are retained. Do not delete a set that current installers or downloads still need.

Configure production with:

```env
RETAIL_LOCAL_RELEASE_HOST_DIR=/mnt/volume_sgp1_01/releases
BMS_RETAIL_LOCAL_RELEASE_BASE_URL=https://releases.jachoei.com/retail-local
BMS_RETAIL_LOCAL_RELEASE_KEYRING_JSON={"formatVersion":1,"keys":{"production-key-id":"-----BEGIN PUBLIC KEY-----..."}}
BMS_RETAIL_LOCAL_RELEASE_SET_MAX_BYTES=34359738368
BMS_HTTP_REQUEST_TIMEOUT_MS=1800000
BMS_RETAIL_LOCAL_UPLOAD_IDLE_TIMEOUT_MS=120000
```

The production Compose overlay mounts `RETAIL_LOCAL_RELEASE_HOST_DIR` into Web at `/app/releases`
and into this repository's Caddy at `/srv/bms-releases`; `apps/web/Caddyfile.server` serves the
latter. If another stack owns ports 80/443 (as on the current shared VM), that front proxy must bind
the same host directory read-only at `/srv/bms-releases`. Do not hard-code a second release path in
either Compose project: a successful Admin publish followed by a public 404 means the publisher and
the front proxy are looking at different directories.

The keyring contains public keys only. Signing and private keys remain isolated from the Web host.
`BMS_HTTP_REQUEST_TIMEOUT_MS` is the Web server's total request-body deadline. It must be long
enough for the largest release set at the slowest supported upload speed; 30 minutes avoids Node's
five-minute default terminating a healthy multi-gigabyte stream. This does not replace
`BMS_RETAIL_LOCAL_UPLOAD_IDLE_TIMEOUT_MS`: the upload parser still aborts and cleans up a partial
staging directory when no bytes arrive for two minutes.
Set `BMS_RETAIL_LOCAL_RELEASE_KEYRING_JSON` to the complete JSON content of the signing job's
`metadata/trusted-release-keys.json`, compacted onto one line; do not set it to the PEM file itself,
the private key, a filename, or the example placeholder above. For example, on the deployment host:

```bash
export BMS_RETAIL_LOCAL_RELEASE_KEYRING_JSON="$(jq -c . /secure/bms-release/trusted-release-keys.json)"
docker compose -f docker-compose.prod.yml up -d --force-recreate web
```

The Managed Runtime release page checks this verifier configuration before enabling a multi-gigabyte
upload and shows only the trusted key IDs, never the public-key contents.
`release-descriptor.json` and promotion evidence are build/signing records rather than runtime
payloads and are deliberately not copied into the public release tree; descriptors can contain
absolute paths from the isolated builder. If the build's `SHA256SUMS` includes those records or
absolute build paths, publication validates the required public entries and writes a canonical
runtime-only `SHA256SUMS` containing basenames for `release.jws.json` and signed artifacts.
The `windows-10-x86` public folder remains a POS-only compatibility alias whose signed target is
`windows-10-x86-pos`; it must never be described or selected as a Retail Local Server target.
The existing `/admin/retail-local-releases` page separately uploads the small customer-facing
`.exe`/`.deb`/`.pkg`/`.dmg` bootstrap installers after their component manifests are published.

Retail Local Server supports Windows x64 and Ubuntu x64 only. Windows x86 remains a separate legacy
POS client option, and Linux 32-bit is unsupported by Electron/runtime dependencies. Do not publish a
32-bit server installer whose preflight or downloaded components cannot run.

The self-contained image bundle below is the explicit offline recovery/technical-pilot path, not the
default upload artifact. On a development machine at the repository root:

For the Windows, Linux and macOS online workflow, explicit offline fallback, POS version
update instructions, checksums, and architecture policy, see
[`deploy/retail-local/BUILD.md`](../../deploy/retail-local/BUILD.md).

```powershell
pwsh .\deploy\retail-local\package.ps1 -Version 0.1.0-pilot.1
```

This produces a ZIP and a `.sha256` file under `artifacts/retail-local/`. The ZIP contains prebuilt
Web, WS, PostgreSQL and Redis images; the target machine does not need the repository, Node.js, npm,
or internet access to fetch images. It also contains the archetype-catalog snapshot compatible with
those images. The Web image contains the exact init schema and migrations used by its migration
runner. The checksum detects corruption or modification but is not a publisher signature. An old
offline EXE deliberately keeps its old compatible snapshot; publish a new package to add a new type.

For an internal Windows pilot, wrap that verified payload in a single offline Inno Setup executable.
The combined variant embeds the existing x64 POS installer and starts it only after the server writes
its installation receipt:

```powershell
pwsh .\deploy\retail-local\windows-offline\build-offline-exe.ps1 `
  -Version 0.2.11 -PackageType all
```

This creates `Server`, `Server + POS`, `POS x64`, and `POS x86 Legacy` `.exe` files plus SHA-256
sidecars under `artifacts/retail-local/`. It does not turn the pilot into a signed or generally
available release; the server targets still require Windows x64, PowerShell 7 and Docker Desktop.

## Install (technical pilot)

Prerequisites: Windows 11, PowerShell 7, Docker Desktop running, enough free disk space, and a tested
UPS for the host.

Verify the ZIP checksum, extract the complete folder to a stable local path, start Docker Desktop,
then double-click `Install-BMS-POS-Plus-Retail-Local.cmd` or run `pwsh .\install.ps1`. The installer runs a
preflight check, validates and loads the image archive, creates local secrets, migrates/provisions,
waits for both Web and WS to become healthy, then performs HTTP health checks. Running directly from
source remains supported for development; in that mode the installer builds the images locally.

The installer asks for the shop name, shop archetype, whether to create optional sample data, owner
identity, password, and POS PIN. It generates every
database/application secret locally, loads the packaged Web/WS images (or builds them in source-dev
mode), applies all migrations, provisions the shop atomically, and starts the stack. The POS pairing
token is displayed once and is stored in the database only as a SHA-256 hash. Paste it into BMS POS+
with server URL `http://127.0.0.1:3100`; Electron stores it in the OS keystore.

Archetype is committed in the same transaction as the shop. The installer writes a protected
provisioning checkpoint containing the one-time pairing result before it starts optional sample
data. Seeding then runs in a separate process through `createOnboardingSampleData()`, so products
match the selected archetype and a seed crash or power loss cannot strand the new register without
its token. The macOS, Windows, and Linux installers retry a requested Starter Catalog when the
provisioning status is missing or incomplete, and accept restaurant completion only when the result
contains both the product step and `restaurant_layout`; the installation receipt records the actual
sample status. If optional seeding fails, the usable shop is preserved and the operator can resume
the seed safely from Getting Started. The database-backed
`retail-local-onboarding-all-archetypes-db-contract` walks this same installer entry point for every
enabled archetype, verifies the matching 12-product/photo catalog and sales surface, verifies the
restaurant's two zones and eight tables, then replays the seed and requires all row counts to remain
unchanged.

The generated `.env.local` contains encryption/signing keys. It is ACL-restricted by the installer,
git-ignored, and must never be emailed or committed.

Use [the installation test checklist](../../deploy/retail-local/TEST-INSTALL.md) on a clean Windows
machine. `doctor.ps1` checks secret presence without printing values, Compose/service health, HTTP,
the migration ledger, the installation singleton, and writable storage. `uninstall.ps1` keeps data
by default; its permanent test reset requires both `-EraseData` and the exact confirmation text.

## Operations

### After installation

After installation, the POS first-run screen exposes **เปิดระบบหลังบ้านบนเครื่องนี้**
on Windows, Linux and macOS, including when automatic pairing was not completed.
It opens the fixed local `/admin/pos-devices` page in the system browser after an
eight-second-bounded login-page readiness check; normal administrator authentication
is still required. macOS first uses its verified managed-runtime controller to start
the service. Windows/Linux do not execute privileged startup commands from Electron;
an unavailable service produces a repair/setup message instead. An empty Server URL is
filled after opening successfully, but existing remote URLs and pairing links are preserved.

### Installation error reports

The Windows, Linux and macOS POS and Server + POS setup scripts create a local
support archive when installation fails. Review the archive and submit it through
`https://bms.jachoei.com/installer-report` with explicit consent. There is no automatic
upload. The same form accepts Windows ZIP, Linux/macOS TAR.GZ, or the contained
`diagnostics.json` / `diagnostics.txt`. Keep the file and retry when offline; a failed
submission never changes the installation or deletes the local report.

| Platform | Location and access |
| --- | --- |
| Windows Server + POS | `%ProgramData%\BMS\RetailLocal\diagnostics\bms-install-error-*.zip`; **Send error report** opens the report folder and browser form |
| Windows POS | `%LOCALAPPDATA%\BMS\POSBootstrap\diagnostics\bms-install-error-*.zip`; **Send error report** opens the report folder and browser form |
| Linux POS / Server + POS | `/var/tmp/bms-install-report.*/report.tar.gz`; the exact path is printed on failure, with the private report directory/archive assigned to the sudo operator |
| macOS Server + POS | `~/Library/Application Support/BMS/RetailLocal/diagnostics/report.*/report.tar.gz`; the setup launcher offers to open Finder |
| macOS POS | `~/Library/Application Support/BMS/POSBootstrap/diagnostics/report.*/report.tar.gz`; setup offers to open Finder |

Windows `diagnostics.json` includes the bootstrap version, failed stage, redacted exception,
Windows version/build/architecture, RAM, system-disk capacity/free space,
virtualization flags, selected WSL/Docker service states and the current user's WSL
package version/BMSRuntime registration when available. Inventory has an eight-second
wait limit; a timed-out or unavailable check stays explicitly unknown. It does not
start WSL, Docker or the shop. Reporting failure does not replace the setup error.

Linux/macOS `diagnostics.txt` includes the bootstrap version, failed stage, exit code,
source line and a redacted setup reason. Command failures without a setup-specific reason
are identified by their stage/exit code/line; raw stderr is not exported. System fields
include OS version/build or distribution/kernel, architecture, RAM, processor count and
disk space. Linux adds CPU virtualization flags and selected systemd service states;
macOS adds Hypervisor support and the selected private Lima VM state when available.
Each external inventory probe has a two-second limit and reports unavailable on failure.
The archive uses system `tar`, so reporting does not require Python, jq, zip, a running
VM, or an internet connection. Linux reports are placed outside the root-only shop
directory so sharing one does not require granting access to shop data.

Only the diagnostic summary and a review note enter the archive. Raw transcripts, shop/customer data,
database/backups, environment files, machine/user names, hardware serials, credentials
and command lines are excluded. Known credential patterns, URLs, email addresses and
local paths are removed from exception text; users should still review the report
before sharing because error text may contain unexpected information. Existing
raw setup logs remain local and must not be attached without separate review.
Each failure gets a unique report; a later retry does not overwrite it. Unix setup
handles HUP/INT/TERM while preserving a nonzero exit. Power loss, SIGKILL or force-closing
PowerShell cannot run the failure handler; these reports do not replace the installer's
existing resume/checkpoint mechanism. Native package-manager failures before setup starts
still use the operating system's package logs.

#### Central report inbox

Platform administrators use **Platform > Installer error reports** at
`/admin/installer-reports`. The inbox filters platform, architecture, product, installer
version, OS version, failed stage, status and received date; search accepts error text
or a report reference. Matching sanitized failures are grouped by product, platform, architecture,
installer version, stage, error text and exit/HRESULT code. Counts represent reports,
not unique computers. The details drawer exposes the allow-listed system evidence and
sanitized failure, JSON download, investigation notes and New/Investigating/Resolved
status. Concurrent edits are rejected rather than overwriting another administrator;
the drawer refresh button reloads the current revision before editing again. Requests
time out after 30 seconds and can be retried. Received-date filters reject nonexistent
dates and reversed ranges.

These are **unverified, user-submitted pre-install reports**, not authenticated machine
identity, tenant data, an automatic root-cause diagnosis, or proof that a fix was tested.
No shop account is required to submit. Only platform-admin authenticated APIs can read
or update reports; no public report lookup exists, even with a receipt UUID.

Deployment prerequisites (not enabled by a source change alone):

1. Apply migration `10.31__bms_installer_reports.sql` on the central BMS POS+ database.
2. Set `BMS_INSTALLER_REPORTS_ENABLED=true` on **central BMS POS+ only**, not shop installs.
   Missing/false returns 503 and preserves the user's local report.
3. Serve the central host over trusted HTTPS. Configure the ingress to replace
   `X-Forwarded-For`, cap request bodies at 64 KiB and impose a body timeout. Redis
   limits submissions to 10/source/hour and 1,000/fleet/day; the shared limiter's
   existing per-process fallback applies when Redis is unavailable.
4. Keep the existing daily `support-diagnostics-retention` cron enabled with its
   `BMS_CRON_SECRET`. It now also deletes up to 1,000 expired installer reports per
   run. Reports become inaccessible after 90 days even if cron is delayed; physical
   deletion requires the worker to run successfully. Monitor its run history.
5. Deploy the web app before distributing newly built installers with the send link.

`POST /api/installer-reports` accepts a bounded binary/text body with
`X-BMS-Report-Consent: 1`. It returns a receipt only after persistence succeeds.
The endpoint uses a raw Pages API stream with body parsing disabled and a middleware
exclusion, enforcing 64 KiB while receiving even without Content-Length. A stalled body
times out after 15 seconds; rejected partial bodies close their connection without draining.
The server re-redacts and allow-lists fields, never persists the original archive,
rejects unexpected archive entries/links/paths, and bounds decompression in memory.
Retries of identical normalized reports return the original receipt without adding
another row or extending retention. Neither IP addresses nor submitted filenames are
stored. Existing authenticated tenant support bundles remain a separate feature at
`/admin/support-diagnostics`; this inbox also works before a tenant has been created.

Verification: `node scripts/run-contract-tests.mjs pure installer-reports`; isolated
DB tests use `POSTGRES_DB=bms_installer_reports_test` and a loopback PostgreSQL server
via `node scripts/run-contract-tests.mjs db installer-reports`. The browser smoke
script `scripts/installer-reports-browser-smoke.mjs` targets only localhost:3107 with
that disposable database and a test-only signing secret, never a live deployment.

```powershell
.\start.ps1
.\status.ps1
.\doctor.ps1
.\stop.ps1
.\backup.ps1
.\update.ps1
```

`start.ps1` refuses to start Web/WS if migrations fail. `update.ps1` takes a backup before building
or migrating. Backups contain the database, stored files, and the secrets needed to decrypt channel
credentials; the backup directory therefore needs encrypted removable media or another encrypted
destination.

For managed-runtime installs, updates follow the standard user-initiated flow in
[retail-local-managed-runtime.md](retail-local-managed-runtime.md#update-and-recovery): show the
signed release manifest and release notes, run preflight, create a verified encrypted backup, stage
and verify the new bytes, migrate through the transaction controller, health-check before commit, and
fall back through rollback/full restore if needed. Early pilot shops may receive frequent updates, but
they still require an operator action such as **Check for update** or **Back up and update**; do not
ship a silent auto-update path for schema/runtime changes.

On Windows, the installed shortcuts separate **BMS POS+ Retail Local Check for Updates** from **BMS POS+ Retail
Local Update**. On Ubuntu, `sudo bms-retail-local-update --check` performs the same signed preview and
`sudo bms-retail-local-update` asks for `UPDATE` before it stages components. `--yes` is reserved for
an operator-facing launcher that already displayed the verified preview and captured the same explicit
consent; it is not permission for a silent schedule.

Restore is intentionally explicit and destructive to the current local database:

```powershell
.\restore.ps1 -BackupDirectory 'D:\BMS-Backup\20260924-120000' -ConfirmRestore
```

The existing storage directory is moved aside with a timestamp before the restored archive is
expanded. Do not delete that retained directory until the restored store has been reconciled.

## macOS online bootstrap

The normal customer `.pkg` is architecture-specific and contains only the native agent, trusted
public keyring, manifest URL, controller, and setup UI. Build it on a development Mac after publishing
the matching signed release:

```bash
deploy/retail-local/managed-runtime/macos/build-bootstrap-pkg.sh \
  --version 0.4.0-internal.1 --architecture arm64 \
  --manifest-url https://releases.example.com/retail-local/0.4.0/macos-15-arm64/release.jws.json \
  --keyring /secure/bms-release/trusted-release-keys.json

deploy/retail-local/managed-runtime/macos/build-pos-bootstrap-dmg.sh \
  --version 0.4.0-internal.1 --architecture arm64 \
  --manifest-url https://releases.example.com/retail-local/0.4.0/macos-15-arm64/release.jws.json \
  --keyring /secure/bms-release/trusted-release-keys.json
```

The first Setup requires internet and progressively downloads the pinned Ubuntu VM image, Lima,
private Moby/Compose/age runtime, BMS POS+ service images, archetype contract, and matching BMS POS+ app.
Downloads resume after interruption; the signed manifest, byte sizes, SHA-256 hashes and OCI image
IDs are verified before execution. A Retail Local Server or Server + POS target Mac needs macOS 15
or newer, matching Apple Silicon or Intel architecture, at least 8 GiB RAM and 12 GiB free disk
(30 GiB recommended); it does not need Docker Desktop, Homebrew, Node.js, or the source repository.

The POS-only `.dmg` uses the same trust chain but downloads only `desktop.artifact`. It intentionally
does not embed Electron, so it stays a few megabytes while still verifying the signed manifest,
target architecture, byte size and SHA-256 before installing `/Applications/BMS POS.app`. POS-only
keeps that on-disk bundle path for in-place upgrades while Finder displays **BMS POS+**.
supports macOS 12 Monterey or newer; that broader client support does not lower the Server runtime
requirement. Because a quarantined app opened from a downloaded DMG may be assigned a temporary
App Translocation path, the launcher first copies its small bootstrap to private per-user
Application Support storage before opening Terminal. Payload trust still comes from the signed
manifest and verified component hash, not from that local copy.

After installing the `.pkg`, the operator opens **BMS POS+ Retail Local** in Applications
(the existing on-disk path remains `Applications/BMS Retail Local.app`), enters
the first shop/admin details, and waits for migration, provisioning, and health checks. Runtime data
stays under that operator's `~/Library/Application Support/BMS/RetailLocal`; the system package owns
only immutable runtime/payload bytes. The launchd agent starts the private VM for that operator after
login. Operational commands are `bms-retail-local status`, `doctor`, `start`, `stop`, `logs`, and
`backup OUTPUT.age AGE_RECIPIENT`.

The signed Desktop component is installed after the server passes health checks. Setup hands the
one-time `POS-01` credential to BMS POS+ automatically, so the operator does not need to paste a local
URL or pairing token. Later launches can still use **เปิดระบบหลังบ้านบนเครื่องนี้** to start or open
the trusted local runtime.

`build-pkg.sh` remains an explicit, large full-offline recovery builder. It is not the default
customer artifact and must be selected only for an approved no-internet installation.

## Migration authority

`apps/web/scripts/retail-local-migrate.mjs` is the Retail Local migration authority. It is packaged
inside the Web image together with `db/init.sql` and `db/migrations/`, so a target install never reads
schema SQL from a source-tree bind mount. It:

1. takes a database advisory lock;
2. applies the base schema and numbered SQL in numeric order;
3. inserts the authoritative legacy role migration before `1.24` and excludes the incompatible dead
   role migration, rollback, destructive cleanup, and tenant-specific pharmacy template;
4. strips only standalone transaction-wrapper lines, then applies each migration and its history row
   in one transaction;
5. records SHA-256 checksums and refuses to continue if an already-applied file changes.

Do not replace this with `db/schema_full.sql`; that generated file was not an applied-migration
ledger and historically missed the BMS POS+ migration chain.

## Release gates still open

This is an unsigned ZIP technical pilot, not yet a consumer-ready signed `.exe` or `.pkg` installer.
Commercial self-install release still requires:

- signed Windows bootstrapper, signed/notarized macOS server package, and signed Electron installer;
- automatic updater with tested application + schema rollback policy;
- supported printer/scanner/drawer matrix and real hardware certification;
- power-loss, disk-full, forced-restart, backup corruption, and restore drills;
- qualification evidence for the Managed Runtime encrypted off-host scheduler, retention/failure
  reporting, and a replacement-machine sample restore;
- remote diagnostic/support workflow that never exports secrets or raw customer data;
- production deployment/operations evidence for the fail-open licensing evidence receiver,
  duplicate review/device transfer, and a documented support lifecycle;
- signed/notarized qualification of the private macOS Lima/VZ runtime as the supported replacement
  for Docker Desktop on Apple Silicon and Intel.

Do not advertise Retail Local as generally available until those gates have evidence. In particular,
do not describe the current Electron package as containing the server: it remains a keystore-backed
client window around the authoritative local Web service.

## Website release downloads

The public `/retail-local` page reads installer releases from
`bms_retail_local_release_assets`. Platform admins publish those rows from
`/admin/retail-local-releases` by uploading the exact installer, setting its platform, package type,
version, minimum OS, release notes, and deciding whether that asset is `latest`.
The upload form and service classify the package from explicit `POS`, `Server`, or `Server-POS`
filename markers and reject a mismatch with the selected package type. Public listings, Desktop
update discovery, and direct downloads also fail closed for old rows whose package metadata does not
match the installer filename; hide or purge that row and upload the correct installer again.

### Release identity recovery runbook

Migration `10.139` does not guess that Server bytes are POS bytes. It sets conflicting rows to
`hidden` and `is_latest=false`, then prevents a non-hidden row whose canonical filename disagrees
with `(platform, package_type, version)`. Before deployment, run the read-only audit:

```bash
npx tsx --import scripts/testing/next-runtime-shim.mjs \
  scripts/retail-local-release-identity-diagnostic.mts --verify-storage --limit 1000
```

For each finding, keep the corrupt row hidden. Rebuild or retrieve the intended **Online** installer,
verify its `.json`/`.sha256` sidecars, and upload that exact installer from Retail Local Downloads.
Confirm the previewed filename, platform, package type, version, size, and SHA-256 before publishing
it as latest. Never relabel an existing Server object as POS. After deployment, call the desktop
update endpoint, download the returned release id, and compare `Content-Disposition`,
`Content-Length`, and `X-Checksum-SHA256` with the newly uploaded POS artifact.

The public page and Desktop discovery issue bounded storage metadata checks and omit missing/size-
mismatched objects. Direct download then streams the object once to verify its full size/SHA-256 and
opens it again for the response. This keeps memory bounded and fails before sending unverified bytes,
at the cost of two storage reads and a delayed first byte. Retail Local object keys are UUID-suffixed
and are not overwritten by the application; storage credentials must still enforce that immutability.

Each platform has three independent package types:

- `server-pos` is the recommended combined installer for a one-computer store;
- `server` installs only the authoritative Retail Local services on a dedicated host;
- `pos` installs only BMS POS+ Desktop on an additional cashier device and must be paired to an
  existing Retail Local Server.

The package type describes delivery, not a new runtime boundary. A combined installer still installs
the existing server and client components; POS Desktop never owns a database or alternate sales rules.
Download access and first-install activation are separate controls. A combined `server-pos` package
may use `access_level = public` and appear on the anonymous download page. Server and Server + POS
install without asking for or redeeming an Activation Code. After setup, users who have a code can
register using Windows **Start > BMS POS+ Retail Local > Activate or Transfer**,
`sudo bms-retail-local-activate` on Ubuntu, or `bms-retail-local activate` on macOS.
The Activation URL and trusted release keyring remain packaged; signature verification is unchanged.
Downloading or installing without registration creates no cloud license and starts no 30-day trial.
An activation exchange failure must remain visible but must not block runtime. Use
`access_level = trial` only when the installer itself must be delivered to a named recipient. Neither
choice may become a runtime lease for an installed shop. Trial onboarding uses the release asset and
a Retail Local license whose `customer_reference` names the customer/account the platform issued it
to. After activation, signed evidence adds the actual tenant/POS references reported by the installed
host.

Release platforms are deliberately architecture-specific: `windows-x64`, `windows-x86-legacy`,
`ubuntu-x64`, and the experimental `macos-arm64`/`macos-x64`. `windows-x86-legacy` is restricted to
the `pos` package type: a 32-bit Windows machine may run the legacy POS Desktop client but must never
be presented as a Local Server or Server + POS host. Windows packages use `.exe` and Ubuntu packages
use `.deb`. On macOS, `server` and `server-pos` use Apple Installer packages (`.pkg`), while `pos`
uses the existing POS Desktop disk image (`.dmg`).

The browser sends installer bytes to the dedicated
`/api/admin/retail-local/releases-upload` Pages API route. That route disables the Pages body parser,
reads the raw Node `IncomingMessage`, and is excluded from `middleware.ts`; do not move it into an App
Route/`NextRequest`. Next.js 14's request adapter expands large request bodies in memory even when
application code consumes `request.body` as a stream (`vercel/next.js#59519`), which OOM-killed the
1.9 GiB production Web process during a 2 GiB upload.

The uploaded bytes stream from that raw multipart request directly through the shared storage driver;
neither the browser nor the upload handler reads the complete installer into an `ArrayBuffer`/`Buffer`.
The local driver writes incrementally and the S3 driver uses bounded multipart parts, while SHA-256
and size are computed over that same stream. The default upload ceiling is 4 GiB and may be changed
with `BMS_RETAIL_LOCAL_RELEASE_MAX_BYTES` (bytes). Keep release files as private `files` rows. The
file row and its `bms_retail_local_release_assets` owner are committed in one database transaction;
a validation or pre-commit failure removes the stored bytes.

Public users download through `/api/retail-local/download/[id]`, which serves only non-hidden public
Retail Local assets with `Content-Disposition: attachment` and the stored SHA-256 header. Trial-locked
assets require platform-admin authorization. Do not point the public page at `/api/files/[id]`
directly.

Release notes are operational instructions, not marketing copy. For every Retail Local installer they
must call out the expected update path, downtime/restart expectation, backup requirement, migration or
data-risk notes, and rollback/restore status so the shop owner can decide when to press update.

Release status controls the website:

- `latest` is the primary download button for that platform and package type; only one asset per
  `(platform, package_type)` may be latest.
- `supported`, `legacy`, and `deprecated` remain in the archive for controlled rollback or
  diagnostics.
- `hidden` is not listed and cannot be downloaded from the Retail Local endpoint. The platform-admin
  release table hides it by default; **Show hidden releases** reveals it for inspection and file purge.

To reclaim installer storage, a platform administrator must first change the asset to `hidden` and
then explicitly confirm **Delete file**. The purge is same-origin and platform-admin guarded, locks
the release and file rows against a concurrent re-publish, physically deletes the object through the
configured local/S3 storage driver, and records the actor plus version/platform/package/size/checksum
in the tenant audit log in the same transaction that marks `files.deleted_at`. It never permits a
`latest` asset. The small release and file rows remain as a tombstone so the operator can still see
what was published and when; a purged asset cannot be edited, restored, or downloaded. Existing
installers pinned to that release URL will fail after purge, so retain the rollback versions required
by the support policy rather than deleting every non-latest build.

The older env-based URL knobs remain as a temporary **server-only** fallback for deployments that
have not migrated to managed release uploads yet:

```text
RETAIL_LOCAL_WINDOWS_DOWNLOAD_URL=https://downloads.example.com/BMS-POS-Plus-Retail-Local-Setup.exe
RETAIL_LOCAL_UBUNTU_DOWNLOAD_URL=https://downloads.example.com/bms-retail-local-bootstrap_VERSION_amd64.deb
RETAIL_LOCAL_MACOS_DOWNLOAD_URL=https://downloads.example.com/BMS-POS-Plus-Retail-Local-VERSION-arm64.pkg
```

If no managed release exists for a platform, a valid HTTPS fallback URL may enable the button. An
unset or invalid URL leaves that platform's download button disabled; the page must not invent a link
or fall back to an unversioned file. Older releases stay outside the primary download action because
an in-place downgrade may be incompatible with the installed schema.

## Commercial pricing and consented follow-up

Retail Local remains a technical pilot. Proposed prices and the installation-help offer live only in
`apps/web/lib/bms/retailLocalPricing.ts`; the public page, admin device notice, staff guide and BMS POS+
presales knowledge all read that module. Owner approval, EULA review and accounting approval are
still outstanding; the public page labels the proposal accordingly. Free use has no expiry and
commercial state never blocks transactions, backup, recovery or corrective updates.

Downloads do not require the optional contact form. Explicit unchecked-by-default consent is required
before `/api/public/retail-local/lead` accepts a bounded request, subject to an IP rate limit. Consent
version/time and contact details are stored by migration `10.105`. Platform administrators use the
Leads tab of `/admin/retail-local-licenses` to filter status and edit notes/follow-up dates; revisions
and redacted change events commit with each edit. Contact/consent identity is immutable.

Lead capture is Cloud-only. On a shop's own Retail Local install the contact form is hidden and the
public endpoint answers 404, because a lead stored in the shop's local database never reaches BMS POS+.

When a person asks BMS POS+ to delete their details, a platform administrator uses **Erase** on that lead
(confirmation required). Migration `10.106` clears the contact fields and every history snapshot that
held them, records who erased it and when, and freezes the row. The privacy policy linked from the
consent box does not yet describe these leads, their retention or how to request erasure; that text
needs legal review before leads are collected in production.

## Backup reminders

The host license-status mailbox includes an allowlisted backup status/time read from the host's
existing off-host scheduler report. The report contains no destination, recipient or private key.
Only the provisioned local tenant can read it, with `retail_local.license.view`. Admin pages show a
dismissible warning for unconfigured, failed, over-seven-day or unavailable evidence. A missing or
stale host heartbeat is unknown even when the last backup passed. No warning is mounted in POS.
The License page links to host setup instructions; configuring USB/NAS remains an operator action.
An older host agent without this field reports unknown; deploy matching Web and agent releases.

Operational drafts: [rollout status](retail-local-commercial/rollout-status.md),
[decisions](retail-local-commercial/decisions.md), [recovery](retail-local-machine-recovery.md).
