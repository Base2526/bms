# Local POS Server over shop Wi-Fi/LAN — assessment, target architecture and plan

Status (work of 2026-12-18 to 2026-12-21, merged into `develop` in #497; not deployed):

- **In source:** M0, M1 (Linux offline package only), M2 (server, Desktop, Android and iOS shop-CA
  pinning, browser register code), the M4 health/log items and the M6 status items. M2 adds
  migration `10.170`, which has been applied to throwaway databases only.
- **M3 ran on one development machine.** An Android emulator, the Electron Desktop app and a
  scripted second client sold cash through the real gateway image with a shop CA. A browser
  register paired on the server itself. Two bugs found on that path are fixed (§ M3).
- **Not yet run anywhere:** a shop network, a real iPad or Android tablet (iOS pinning has only
  been compiled), the WAN unplugged, the packaged Linux install, or a printer.
- **Decided, not built:** M5 is decided as **no cloud sync**.

This document does not claim that LAN selling is supported. Nothing here is enabled in production
and no feature flag is turned on.

Related: [retail-local.md](../business/retail-local.md) ·
[cloud-hybrid-pos.md](../business/cloud-hybrid-pos.md) ·
[agent-invariants § Retail Local deployment](../agent-invariants.md#retail-local-deployment) ·
[web-security-headers.md](web-security-headers.md)

## 1. What exists today (verified in code, not only docs)

Facts below were read from the source on 2026-12-18. "Inference" marks conclusions not proven by
a run.

### 1.1 Three different things that must not be confused

| | Emergency Offline (Mobile) | Retail Local (technical pilot) | Local POS Server over LAN (this design) |
| --- | --- | --- | --- |
| Where the sale is committed | Later, on the Cloud server, when the phone replays | On the shop host's PostgreSQL | On the shop host's PostgreSQL |
| Who can sell | The one phone that queued it | Only clients **on the host itself** (`127.0.0.1:3100`) | Several iPad/Android/Desktop clients on the shop LAN |
| What is recorded during the outage | An encrypted queue item and `OFF-…` reference: not a bill, receipt or tax document | A real bill, stock movement and receipt | A real bill, stock movement and receipt |
| Code | `apps/mobile/src/lib/offlineSales.ts`, `OfflineSalesContext.tsx`, migration `10.5` | `deploy/retail-local/**`, `lib/bms/localProvisioning.ts`, migration `10.15` | Retail Local's services, plus the M0–M2/M4/M6 pieces in § 3 |
| Cloud sync | Replay through `recordPosSale()` using the same idempotency key | **None.** The local DB is the only source of truth | **None, by decision** (M5): the shop server is the only source of truth |

### 1.2 Feature table

| Capability | State | Evidence |
| --- | --- | --- |
| Same Web/API/POS services run on a shop host (Retail Local) | **Exists** | `deploy/retail-local/compose.yml`; invariant "Local changes where services run, not which services own the truth" |
| One-transaction first-run provisioning (tenant, `MAIN`, admin/PIN, `POS-01`, token hash) | **Exists** | `lib/bms/localProvisioning.ts`, `10.15` |
| Offline install from a prebuilt image bundle (SHA-256 checked) | **Exists**, no signature | `linux-offline/bms-retail-local-setup` runs `sha256sum --check image.sha256`. The signed path is Managed Runtime only (`managed-runtime/verify-release.mjs`) |
| Web/WS listening on a LAN address | **By design: no.** M1 puts an HTTPS gateway on the LAN instead | `BMS_LOCAL_BIND_ADDRESS` (your working-tree variable) stays `127.0.0.1`; `bms-retail-local-lan` refuses to run otherwise. `managed-runtime/compose.managed.yml` and the macOS Lima template have no LAN mode |
| Browser client bundle pointing at a LAN address | **M1 (Linux offline, source)** | Retail Local builds GraphQL as relative `/api/graphql` and sets `NEXT_PUBLIC_GRAPHQL_WS_SECURE_PATH=/graphql`, so on an HTTPS page `resolveRealtimeWsUrl()` uses `wss://<page host>/graphql`; on `http://127.0.0.1` it keeps the absolute loopback WS URL. Cloud leaves the knob empty (unchanged) |
| TLS on the LAN | **M1 (Linux offline, source)** | `lan-gateway` (Caddy, compose profile `lan`) with a per-shop CA from `bms-retail-local-lan`. `COOKIE_SECURE=0` is still the Retail Local value (`lib/auth/sessionCookie.ts`); see the M1 risks |
| Clients accepting a LAN server | **Blocked unless it uses HTTPS** | Mobile `normalizeServerUrl` allows plain `http` only to loopback in `__DEV__`. Desktop `pairing.mjs` allows plain `http` only to loopback. Pairing QR (`packages/pos-client-core/src/pairingQr.ts`) requires `https` and rejects loopback, but accepts `https://192.168.x.x` |
| CSP on plain HTTP | **Blocker (inference)** | `lib/webSecurityPolicy.ts` adds `upgrade-insecure-requests` outside development and lists only `https` GraphQL origins. A plain-HTTP LAN page would likely have its requests upgraded. Needs a real-browser check |
| Device pairing and token storage | **Exists** | `issuePosDeviceToken` (`lib/bms/pos.ts`): `pos_` + 32 random bytes, SHA-256 hash stored, audit in the same transaction, re-issuing rotates. Keychain/Keystore on Mobile, `safeStorage` on Desktop |
| Pairing token expiry / one-time pairing code | **M2 (source)** | The device token still never expires (deliberate, `apps/mobile/src/lib/deviceStore.ts`). New: a 10-minute single-use `pcd_` code (`lib/bms/posPairing.ts`, `10.170`) that the QR v2 carries instead of the token. Desktop, Mobile and the browser register (`lib/pos/browserPairingCode.ts`, own origin only) redeem it. The old token link/QR (v1) still exists beside it (§ M2, retirement) |
| Server identity / certificate pinning | **M2: Desktop, Android, iOS (source)** | QR v2 `fp=` carries the shop CA's SPKI pin. Desktop: `setCertificateVerifyProc` (`apps/desktop/src/cert-pin.mjs`). Android: `ShopTrustManager` through `OkHttpClientProvider` (fetch and WebSocket). iOS: `BmsShopTrust` (URLSession challenge + SocketRocket policy). Runs: Desktop and Android emulator through the gateway; iOS compiled only |
| Server discovery (mDNS / QR / manual IP) | **Partial** | Manual URL and HTTPS QR exist. No mDNS/Bonjour. Desktop hard-codes `http://127.0.0.1:3100` for a managed local server and falls back to the Cloud URL otherwise |
| Cashier PIN + permission on every mutation | **Exists** | `requirePosCashier` (`graphql/posDeviceAuth.ts`); `scripts/pos-route-guard-contract.test.mts` covers REST |
| PIN brute-force lockout | **Exists** | 5 failures lock the user for 15 minutes (`pos.ts` `PIN_MAX_FAILURES`) |
| Rate limit on device-token auth | **Missing** | The token has 256 bits of randomness; there is no per-IP limit |
| Idempotent sale, DB-clock document numbers in Asia/Bangkok | **Exists** | `uq_bms_orders_idempotency`, request-hash replay conflict, `issueAbbreviatedInvoiceInTx` with `SELECT now()` and `taxClockOf()` |
| Shift open/close, cash sale, returns | **Exists** (connected path) | `openPosShift`, `closePosShift`, `recordPosSale`, `/api/pos/{shift,sale,return,void}` |
| Separate "shop server reachable" vs "internet" status | **M0 + M6 (source)** | `GET /api/pos/server-status` and the Web/Desktop details menu name server, database, storage, disk, internet (not checked) and cloud sync separately. The Mobile banner names the shop server when the register is paired with a private IPv4 address |
| Server health beyond "login page answers" | **M0 + M4 (source)** | The status endpoint checks the database, storage and (Retail Local) disk free space. `bms-retail-local-doctor` checks disk on the runtime and Docker data roots and whether the clock is synchronised. Compose health checks still use `GET /admin/login` |
| Receipt printing | **Exists on the client** | Mobile ESC/POS over TCP with DLE EOT (`networkPrinter.ts`); Desktop OS printer + status bitmask/IPP. No server record of print success, and none on certified hardware |
| Linux offline restore script | **Missing (not built in this branch)** | Only Managed Runtime has restore and off-host backup. `linux-offline/bms-retail-local-backup` copies secrets unencrypted with a warning. See § M4 for why it was left out |
| Container log rotation | **M4 (source)** | `deploy/retail-local/compose.yml`: `json-file`, 10 MB × 5 files on every service |
| Firewall automation | **M1 (Linux offline, source)** | One `DOCKER-USER` rule matching the conntrack original destination (gateway IP:port) drops sources outside the shop subnet. Docker-published ports bypass ufw/INPUT, which is why the rule is not in ufw. No Windows or Managed Runtime rule |
| Container timezone | **Not set (deliberately unchanged)** | Containers run in UTC, so log timestamps are UTC. Business dates, shift dates and document numbers use the DB clock in `Asia/Bangkok`, which is correct |
| Cloud ↔ local sync | **None, by decision (M5)** | No replication or sync outbox. If it is ever revisited, the existing outboxes (realtime `9.70`, delivery `10.12`, tax e-mail `10.58`) are the patterns to copy |

### 1.3 Why "set the bind address to the LAN IP" is not enough

1. The prebuilt image has `127.0.0.1` built into the browser bundle, so a browser on another device
   would call its own loopback.
2. Every native client refuses `http://<LAN IP>`, deliberately: the device token is a bearer
   credential that never expires, and plain HTTP on shop Wi-Fi exposes it to anyone on that network.
3. The production CSP upgrades insecure requests.
4. The WS server's `/metrics`, `/healthz` and `/readyz` have no authentication and would become
   reachable on the LAN.
5. The invariant already says: "Exposing the server to the LAN or internet is a separate security
   design, not a port-binding tweak."

**Recommendation:** keep the in-progress `BMS_LOCAL_BIND_ADDRESS` default at `127.0.0.1`, and
expose the LAN only through the TLS gateway in M1. Do not document plain-HTTP LAN as supported.
Note also that the old loopback regex in `scripts/retail-local-contract.test.mts`
(`127\.0\.0\.1:\$\{BMS_LOCAL_WEB_PORT`) now matches the default **URL** text rather than the
**port binding**. `scripts/retail-local-lan-gateway-contract.test.mts` (M1) now pins each of the
`web` and `ws` services to exactly one published port of the form
`${BMS_LOCAL_BIND_ADDRESS:-127.0.0.1}:${BMS_LOCAL_*_PORT:-310x}:…`.

## 2. Target architecture

```
 Shop LAN (Wi-Fi/Ethernet, e.g. 192.168.1.0/24, no internet required)
 ┌──────────────┐  ┌──────────────┐  ┌──────────────┐
 │ iPad POS     │  │ Android POS  │  │ Desktop POS  │   Paired: device token in Keychain/Keystore/safeStorage
 │ (RN)         │  │ (RN)         │  │ (Electron)   │   + pinned SPKI hash of the shop CA
 └──────┬───────┘  └──────┬───────┘  └──────┬───────┘
        │ HTTPS/WSS (TLS 1.2+, cert issued by the shop's own CA, pinned)
        ▼
 ┌─────────────────────────────── Linux shop server (fixed DHCP reservation) ───────────────────┐
 │  lan-gateway (Caddy) :443   ── only service bound to the LAN IP, host firewall: shop subnet only
 │     /            → web:3000   (Next.js: /pos, /admin, /api/pos/*, /api/graphql)
 │     /graphql-ws  → ws:8080    (WS; /metrics, /healthz, /readyz NOT routed)
 │  web, ws         ── 127.0.0.1 only (unchanged)
 │  postgres, redis ── no published port (unchanged)
 │  (no sync worker: M5 decision; the shop server is the only source of truth)
 └───────────────────────────────────────────────────────────────────────────────────────────────┘
   BMS Cloud is not connected to this server and is never on the sale path.
```

### 2.1 Data flow of a LAN cash sale (target)

1. Cashier on the iPad enters a PIN. `POST /api/pos/sale` with the device token over TLS reaches
   the shop server.
2. `recordPosSale()` runs on the shop server in one tenant transaction: order, payment, stock
   movement, abbreviated tax invoice number from the **DB clock**, audit and realtime outbox row.
   The same idempotency key is used on every retry.
3. Only the server's `SOLD` response lets the client show "paid" and print. A timeout means
   **uncertain**: Mobile recovers by `bmsPosSaleRecovery(idempotencyKey)` before any retry. The
   Web/Desktop register keeps the sale body and its key in `bms.pos.pendingSale` and resends that
   same request, which the server answers as a replay. No client shows a sale as done because a
   request is in memory.
4. Nothing is sent to Cloud afterwards (M5 decision).

### 2.2 Decisions (and why)

| Decision | Choice | Reason / risk |
| --- | --- | --- |
| LAN transport | **HTTPS/WSS through a dedicated gateway** bound to the LAN IP; web/ws stay loopback | Keeps every current client rule (HTTPS-only for non-loopback) and the existing CSP valid. Plain HTTP would leak the non-expiring device token on shared Wi-Fi |
| Certificate trust offline | **Per-install shop CA** generated on the server at first run (private key `0600`, never leaves the host, included in the encrypted backup). The server cert is issued for the LAN IP (and optional `.local` name). Clients **pin the CA's SPKI SHA-256**, delivered in the pairing QR (`fp=` parameter) | A public CA needs DNS and internet. Installing a CA profile on iPads is manual and on Android 7+ apps ignore user CAs by default. Pinning avoids both, but needs native work: an iOS `URLSession` trust handler, an Android `network_security_config` plus OkHttp `CertificatePinner`, and Electron `setCertificateVerifyProc` |
| Discovery | **QR (primary) → manual IP (fallback)**. mDNS is optional later | QR carries origin + one-time pairing code + CA pin; it works with no DNS. mDNS is often blocked by AP client isolation and on iOS needs the local-network permission, so it is unreliable as the only method |
| Pairing credential | **One-time pairing code** (10 minutes, single use, hash stored) exchanged for the long-lived device token **inside TLS**. The QR never contains the reusable device token | The current link/QR embeds the device token itself, which can be photographed and reused |
| Revocation / rotation | Reuse `issuePosDeviceToken` rotation and `active=false`; add an optional `token_expires_at` later | No new identity model |
| Who owns the truth | Shop server PostgreSQL owns everything for its installation. **Owner decision (2026-12-18): no cloud sync** | Matches the Retail Local invariant. There is no second copy to reconcile, so there is no conflict policy to design (§ 3, M5) |
| Payments | **Cash only is the first LAN scope** (owner decision, 2026-12-18) | No POS tender calls a payment provider: QR, card and wallet are recorded by the cashier with a reference. So the code does not block them on the LAN, but they are outside the verified scope, and the cashier must see the money arrive before recording one |
| Server status | Report each component separately: `api`, `database`, `storage`, `disk`, `internet` (**not checked by the sale path**), `cloudSync` (**not available**, by decision) | One green dot must never stand for both LAN and internet |

### 2.3 Router/AP requirements for installers

- Give the server a **DHCP reservation** (fixed IP). The certificate and the pairing QR name that IP.
- Server and POS devices must be on the **same subnet/VLAN**. **AP/client isolation ("guest
  mode") must be off** on the SSID the POS devices use, otherwise devices cannot reach the server.
- Do not put POS devices on the guest SSID. Prefer a dedicated staff SSID with WPA2/WPA3.
- Host firewall: allow TCP 443 from the shop subnet only. PostgreSQL 5432, Redis 6379 and the
  internal 3100/3101 ports are never reachable from the LAN.
- Internet is optional. DNS is not needed on the LAN because clients use the IP in the QR.
- A UPS for the server and the router/AP. A server reboot must bring the stack back without
  anyone typing anything (systemd unit already exists for Linux offline).

## 3. Milestones (ordered by dependency)

Each milestone keeps business logic in `apps/web/lib/bms/*.ts`; routes and resolvers stay thin.

### M0 — Separate status reporting (**done in this branch, not deployed**)

- **Goal:** the POS can tell "shop server reachable", "database OK", "storage OK", "internet" and
  "cloud sync" apart, and say plainly that the server does not check the internet.
- **Files:** `apps/web/lib/bms/posServerStatus.ts`, `apps/web/app/api/pos/server-status/route.ts`,
  `apps/web/components/realtime/RealtimeProvider.tsx` (connection chip becomes a details menu),
  `apps/web/i18n/{th,en}.ts` (`pos_realtime.*`), `scripts/pos-server-status-contract.test.mts`.
- **API:** `GET /api/pos/server-status`, device token required, read-only, `Cache-Control: no-store`.
  No migration, no GraphQL change, no PII, no secret, no host path in the response.
- **Acceptance:** wrong token → 401. A DB failure reports `database: FAIL` instead of a 500. The
  internet is always `NOT_CHECKED`; cloud sync is `NOT_AVAILABLE` in retail-local and
  `NOT_APPLICABLE` in cloud mode.
- **Later additions:** the `disk` component (M4), the Mobile banner wording (M6).

### M1 — LAN endpoint: TLS gateway, shop CA, firewall (**Linux offline: done in this branch, not deployed**)

- **Goal:** one HTTPS origin on the server's LAN IP that every client already accepts, with
  Web/WS/PostgreSQL/Redis never listening on the LAN.
- **Operator command (Linux offline package):**
  `sudo bms-retail-local-lan enable --address <server IP> --subnet <shop CIDR> [--port 443]`,
  then `status`, `renew-cert` and `disable`. `bms-retail-local-start` re-applies it on every boot;
  `bms-retail-local-doctor` checks it; `bms-retail-local-backup` keeps the CA in `lan.tar.gz`.
- **Files:** `deploy/retail-local/compose.yml` (`lan-gateway` under profile `lan`, read-only root,
  all capabilities dropped except `NET_BIND_SERVICE`, bound only to `BMS_LOCAL_LAN_ADDRESS`),
  `deploy/retail-local/lan/Caddyfile`, `linux-offline/lan.sh` + `linux-offline/bms-retail-local-lan`,
  `linux-offline/common.sh` (`compose()` adds `--profile lan` when enabled), `-start`, `-doctor`,
  `-backup`, `-setup`, `build-debs.sh`, `package.ps1` (`caddy:2-alpine` in the image archive,
  `release.json` `capabilities: ["lan-gateway"]`); `apps/web/Dockerfile`,
  `lib/realtimeWsUrl.ts`, `lib/apollo.ts`, all three root compose files
  (`NEXT_PUBLIC_GRAPHQL_WS_SECURE_PATH`, empty by default).
- **Shop CA:** EC P-256, 10 years, `CA:TRUE, pathlen:0`, key `0600` under
  `/var/lib/bms-retail-local/lan/ca` (generated there, never in `/tmp`). Server certificate:
  EC P-256, 397 days, `CA:FALSE`, `serverAuth`, `subjectAltName=IP:<address>`, served with the CA in
  the chain. The CA's SPKI SHA-256 (`ca.spki-sha256`, printed as `sha256/…`) is what M2 puts in the
  pairing QR. `renew-cert` re-issues the leaf with the same CA, so the pin does not change.
- **Fail-closed rules:** the address must be RFC 1918, assigned to this server and inside a /16–/30
  subnet; `BMS_LOCAL_BIND_ADDRESS` must be `127.0.0.1`; the installed release must declare
  `lan-gateway`; a missing `DOCKER-USER` chain stops it; the firewall rule is added and verified
  before the gateway starts; `enable` rolls back (gateway removed, rule removed, flag off) if
  HTTPS and the WebSocket upgrade do not both answer against the shop CA. At boot, a changed IP or
  a certificate that expires within 30 days fails `bms-retail-local-start` with a message; it
  never falls back to plain HTTP.
- **Gateway behaviour:** TLS 1.2/1.3 only, `default_sni` for IP clients, only `/graphql` upgrade
  requests go to `ws`; `/metrics`, `/healthz`, `/readyz` go to `web` (404). `X-Real-IP` and
  `X-Forwarded-For` are overwritten with the peer address, so the Web rate limiter still sees each
  device. Same request-size ceilings as Cloud (GraphQL JSON 1 MB, uploads 64 MB, pharmacy evidence
  12 MB, other 26 MB). `Server`/`Via` are removed.
- **Verified (containers, 2026-12-18):** `docker compose config` with and without the profile;
  real `caddy:2-alpine` with this Caddyfile and the same restrictions on the dev stack: `200` over
  HTTP/2 with the shop CA, refused without it, TLS 1.1 refused, WS `101` with an allowed Origin and
  `401` with a foreign one, `413` above 1 MB, spoofed `X-Real-IP`/`X-Forwarded-For` replaced,
  `caddy validate` clean. The CA/leaf were produced by `lan.sh` itself. The command flow
  (validation, CA, firewall, rollback, idempotency, renew, disable, start/doctor) ran in a
  privileged Linux container with Docker stubbed; see the final report of the branch for that run.
- **Not verified / not done:**
  - a second physical machine on a real shop subnet, and `nmap` from the LAN and from another subnet;
  - the firewall rule on a real host (the M3 runs used the same gateway image on a development Mac,
    where there is no `DOCKER-USER` chain);
  - LAN mode for Managed Runtime (Windows/macOS/Linux) and the Windows `package.ps1` install path,
    which have none;
  - a real `.deb` build;
  - IPv6: `ip6tables` is not touched, and the gateway binds one IPv4 address only.
- **Absolute URLs (checked in M3):** server-built URLs still use `NEXT_PUBLIC_BASE_URL`
  (`http://127.0.0.1:3100` in Retail Local). That covers e-mail links, checkout links, SEO metadata
  and the receipt tax-request QR. None is on the cash-sale path. The tax-request QR is switched off
  unless the public origin is HTTPS (`taxRequestConfiguration()`), so a Retail Local receipt does not
  print a loopback link.
- **Risks:** the LAN gateway makes every device share one source IP towards `ws`
  (`WS_TRUST_PROXY=0`, default 100 connections per IP: enough for one shop, but a limit). The
  `secrets.env` and `lan.tar.gz` in a backup are unencrypted (existing warning). `COOKIE_SECURE`
  stays `0` because the raw HTTP ports are loopback-only; a browser session cookie set over the
  LAN origin is therefore not marked `Secure`. Changing the server IP needs `enable` again and
  devices to re-pair to the new address (the CA, and so the pin, stays the same).

### M2 — Secure pairing for LAN clients (**server, Desktop, Android, iOS and browser in source; not deployed**)

- **Goal:** a register pairs by scanning a QR on `/admin/pos-devices` without the reusable token
  ever appearing in a QR, URL or log, and (on the LAN) only with the shop's own CA.
- **Migration `10.170__bms_pos_pairing_codes.sql`:** `bms_pos_pairing_codes` stores only the
  SHA-256 of the code. Expiry is at most 30 minutes after creation (CHECK), there is one open code
  per device (partial unique index), and a code is consumed or revoked, never both. RLS ENABLE +
  FORCE; `bms_app` has SELECT/INSERT/UPDATE and no DELETE. Rollback: `DROP TABLE` (codes are
  10-minute secrets; device tokens are untouched).
- **Service `lib/bms/posPairing.ts`:**
  - `issuePosPairingCode()` (GraphQL `bmsIssuePosPairingCode`, needs `pos.device.manage`) revokes
    any open code, stores the hash of a new `pcd_` code for 10 minutes, and audits
    `pos.device.pairing_code.issue` with empty meta, in one tenant transaction. It does **not**
    rotate the device token, so issuing a QR cannot sign out a working register.
  - `redeemPosPairingCode()` locks the code and device rows, consumes the code, rotates the device
    token (`rotatePosDeviceTokenInTx`, shared with `issuePosDeviceToken`) and audits
    `pos.device.pairing_code.redeem`, again in one transaction. Wrong, reused, expired, revoked and
    inactive-device codes all return the same `PAIRING_CODE_INVALID`.
  - The advertised origin and pin come only from server configuration
    (`BMS_POS_PAIRING_ORIGIN`, `BMS_POS_PAIRING_CA_PIN`), never from the request. An invalid origin
    advertises nothing; an invalid pin is dropped.
- **Route `POST /api/bms/pos-pairing/redeem`:** public by design (the code is the credential).
  Rate limited per source address before the body is read (20/minute), JSON only, at most 1 KiB,
  one key `code`, `Cache-Control: no-store`, generic 400. Declared in
  `inventory-tenant-scope-contract`.
- **Retail Local:** `bms-retail-local-lan enable` writes `BMS_LOCAL_LAN_ORIGIN` and
  `BMS_LOCAL_LAN_CA_PIN` (the pin is re-derived from `ca.crt` and must match `ca.spki-sha256`), then
  recreates `web` and `ws` before the gateway. **This restarts the shop server's web for up to a
  minute**, and the tool says so. Rollback and `disable` clear both values. `doctor` checks them.
  Root compose files pass `BMS_POS_PAIRING_ORIGIN`/`BMS_POS_PAIRING_CA_PIN` (empty by default).
- **QR v2 (`packages/pos-client-core/src/pairingQr.ts`):**
  `bmspos://pair?v=2&c=<code>&h=<https origin>[&fp=sha256/<base64 SPKI>]`. It has no token, its
  keys are strict, and it never parses as a v1 token QR. The admin modal shows the QR, the code
  (for typing), the server and a short CA fingerprint (`pin.slice(7,19)` in groups of 4).
- **Desktop (`apps/desktop/src/cert-pin.mjs`, `main.mjs`):**
  - A pinned host is trusted only when the leaf names the host, has serverAuth, is in date and is
    signed by the next certificate in the chain, and that issuer's SPKI equals the pin; every other
    certificate for that host is refused. Unpinned hosts keep Chromium's verdict (`-3`).
  - **Finding from a real Electron 43 run:** Chromium caches certificate verdicts per session, and
    neither re-installing the verify proc nor `closeAllConnections()` clears that cache. So:
    - every pairing attempt runs in a fresh in-memory session;
    - the persistent sessions only ever see the committed pin;
    - the app relaunches if this run already checked that host under a different pin.
  - A typed code without a QR, against a shop-network IP whose certificate is not publicly trusted,
    shows the operator the issuer fingerprint. Pairing continues only if they confirm it matches
    `/admin/pos-devices`. A QR's `fp` can never be replaced by such a confirmation.
  - The pin is stored with the pairing in `safeStorage`.
- **iPad/Android (`apps/mobile/src/lib/shopTrust.ts` + native modules):**
  - A pin is accepted only for a **private IPv4** server (10/8, 172.16/12, 192.168/16). A QR with `fp=`
    for any other host is refused (`LAN_TRUST_INVALID`).
  - A build without the native module refuses a pinned QR before any request
    (`LAN_TRUST_UNSUPPORTED`). It never falls back to the OS trust store.
  - The pin is applied to the native layer before the redeem request, stored with the pairing in
    Keychain/Keystore, and re-applied at start-up.
  - **Android** (`android/.../shoptrust/`): `ShopTrustManager` is an `X509ExtendedTrustManager`
    installed with `OkHttpClientProvider.setOkHttpClientFactory`, so `fetch` and the WebSocket
    both use it. A pinned host is checked only against its shop CA (`ShopTrustVerifier`: host in the
    SAN, serverAuth, validity, signature by the pinned issuer). Every other host keeps the
    platform's verdict.
  - **iOS** (`ios/BmsShopTrust/`): a server-trust challenge handler is added to
    `RCTHTTPRequestHandler`'s URL session. SocketRocket gets a policy that validates the chain with
    the shop CA as the only anchor, because SocketRocket's own pinning only checks that a
    certificate *appears* in the chain. Unpinned hosts keep default handling.
- **Browser register (`/pos`):** the pairing field accepts a `pcd_` code or a v2 QR text. A QR for
  another origin is refused with the server it names, and no request is sent. The redeem call
  uses `credentials: "omit"`, and the rotated token goes to the same storage as the old token path.
  Browsers on other devices still cannot trust the shop CA (installing it would make that device
  trust it for every site, so the runbook forbids that). The browser register is therefore for
  the server itself.
- **v1 token QR/link: kept, not retired.**
  - Registers already in the field run builds that parse only v1, and
    `scripts/pos-pairing-qr-browser-smoke.mjs` asserts the v1 QR.
  - Retiring it is a release decision for the owner. Do it only after every register in use runs
    a build with v2 and pinning.
- **Verified:**
  - `pos-pairing-db-contract` 6/6 on a throwaway restored database: issue without rotation, single
    use under concurrency, expiry/inactive/malformed, schema limits, RLS.
  - `pos-pairing-contract` 9/9 pure (adds the browser register), with mutations caught.
  - Desktop `npm test` (202), including `cert-pin.test.mjs` with real OpenSSL-made certificates.
  - Mobile Jest (70 suites / 557 tests), `tsc` and ESLint clean.
  - Android `ShopTrustVerifierTest` 4/4 (JVM), `assembleDebug`.
  - iOS `pod install` + `xcodebuild` for the simulator. Compiled only; it never ran.
  - Runs through the real gateway image with a shop CA:
    - Android emulator: paired from a v2 QR with `fp`, refused a gateway serving another CA, and
      kept its pairing across a cold restart.
    - Electron 43: paired, then refused a substituted certificate.
    - Browser register: paired from a typed code (code consumed, token rotated, old token 401,
      nothing in the URL).
- **Not verified:**
  - a real iPad (iOS pinning has never executed) or a real Android tablet;
  - a signed Desktop build;
  - a real shop network;
  - the v1 token QR being retired (it remains; see above).

### M3 — LAN POS transaction path (**ran on one development machine; not on a shop network**)

- **Goal:** login/PIN, open shift, catalog/price, **cash sale**, stock movement, receipt, close
  shift, all served by the shop server. Nothing was forked: every client uses the existing
  `/api/pos/*` routes and `recordPosSale()`.
- **No internet on the sale path (code audit, 2026-12-18):**
  - `recordPosSale` → `createOrder` → `finalizePosSale` makes no outbound call.
  - After commit, `createOrder` waits for `notifyOrderActionCommitted`: in-app notifications in
    PostgreSQL/Redis on the same server, capped at 2 s.
  - Order status e-mails are sent only from pack/complete/ship/ready transitions, never from a POS
    sale.
  - Off the cash-sale path: a return whose credit note fails calls `reportBmsFailure` (Slack,
    bounded by its own timeout), and a restaurant cancellation's chat message is caught.
  - No POS tender calls a payment provider.
- **Uncertain results:** Mobile uses `bmsPosSaleRecovery`. Web/Desktop keep the request and its
  key in `bms.pos.pendingSale`, resend the same key, and clear the record only after a definite
  answer (`PAYMENT_FAILED`/`SERVER_ERROR` keep it).
- **Bugs found on this path and fixed in this branch:**
  1. **Overlapping same-key retries.** A retry that reached `finalizePosSale` while the first copy
     was committing found the bill `COMPLETED` and got
     `PAYMENT_FAILED: บิลอยู่สถานะ COMPLETED ไม่สามารถปิดการขายได้`, although the sale had been
     made. The order lock now reads `idempotency_key`. A bill completed under the same key and
     the same request hash returns the committed sale. `pos-shift-ops-db-contract` fires 6
     concurrent copies: one bill, six identical answers.
  2. **Mobile drawer amount.** The float field was pre-filled with `0.00`, so typing after it gave
     `0.00500`. `Number()` read that as 0.005, and the shift opened with ฿0.01. Drawer amounts now
     go through `parseDrawerCountInput` (digits, at most 2 decimals), and the field selects its
     text on focus.
  3. **Desktop support events.** The server rejected `desktop.renderer.not_ready` and
     `desktop.loading_screen.failed` as `invalid_action`, so the Support timeline missed exactly
     the LAN loading failures. They are now allowed, and a contract checks that every action the
     Desktop journal records is accepted.
  4. **Desktop certificate message.** A pinned server presenting another certificate showed the
     generic "check the internet" screen, because Chromium reports it as `ERR_FAILED`. Desktop
     now probes the host itself (`probePinnedHost`: TLS handshake only, sends nothing) and says
     the certificate does not match the pairing.
- **Runs (2026-12-18, development Mac, `caddy:2-alpine` gateway with the M1 Caddyfile and a
  `lan.sh`-made shop CA on `192.168.1.224:8443`, production build of `apps/web`, a restored
  clone database):**
  - **Android emulator:** paired, PIN login, opened a shift, cash sale, live update over WSS, shift
    close.
    - Stopping the gateway showed "ยังเชื่อมต่อเซิร์ฟเวอร์ในร้านไม่ได้" within 10 s; restarting it
      cleared that within 10 s.
  - **Electron 43 Desktop:** PIN login, ฿500 float, cash sale of ฿205 with ฿500 tendered and ฿295
    change.
    - The DB shows the order `COMPLETED` with its idempotency key and request hash, a `CASH`
      payment `CONFIRMED`, stock 26 → 25, and audit rows `pos.shift.open`, `order.create` and
      `pos.sale`.
    - Shift close: expected ฿705, counted ฿705, variance 0.
    - A substituted certificate was refused with the new message; the real one loaded again.
  - **Status menu (Electron):** with 5 % free disk on the development machine, it showed the disk
    row as "ใกล้เต็ม" (`CRITICAL`) in red with its help line; the API answered `overall: DEGRADED`. Internet and cloud sync stayed on separate rows.
  - **Scripted second client:** concurrent sales and a burst of 6 retries with one key returned
    one bill.
  - **DB suites on the clone:**
    - pos-shift-ops 27/27, restaurant-pos 53, deposits 12, pos-serial 12, pos-loyalty 13;
    - board-game-billing 32, pos-open-item 11, store-credit 13, ar 26.
- **Test-setup note:** `next dev` behind the gateway never hydrates. Next 16 blocks its dev
  resources for another origin unless `allowedDevOrigins` is set, so the POS stays on "กำลังโหลด…".
  Test the LAN with a production build. Retail Local ships production builds, so shops are not
  affected.
- **Not verified (acceptance still open):**
  - 3 physical clients selling at once with the WAN unplugged;
  - Wi-Fi dropping mid-request on each client type;
  - a real iPad;
  - printers and cash drawers;
  - the packaged Linux install on a real host.

### M4 — Printing, health, backup/restore, update (**health and logs in source; backup/restore not done**)

- **Health (source):**
  - `GET /api/pos/server-status` has a `disk` component. Retail Local with local storage reads
    `statfs(STORAGE_DIR)`: `OK`, `LOW` below 15 % free, `CRITICAL` below 5 %. A failed probe gives
    `NOT_CHECKED`, and Cloud gives `NOT_APPLICABLE`.
  - `CRITICAL` makes the overall state `DEGRADED`.
  - `bms-retail-local-doctor` checks free space on the runtime root and on Docker's data root
    (PASS ≥ 15 %, WARN < 15 %, FAIL < 5 %).
  - It also checks `timedatectl` NTP sync, as WARN only, since a shop without internet may have no
    time source.
  - Certificate expiry/SAN against the current IP and the gateway were already checked by M1.
- **Disk full: alarm only, no block (changed from the original plan).**
  - The plan was to block new shifts at 5 %. That would stop a shop that may still have days of
    room, and it would add a failure mode on its only server.
  - If PostgreSQL really runs out of space, the sale transaction fails. The register then gets a
    server error and keeps the pending sale under the same key.
  - `pos.ts` does not read the disk state; a contract checks this.
- **Log rotation (source):** `json-file`, `max-size: 10m`, `max-file: 5` on all eight Retail Local
  services. `docker compose config` resolves it.
- **Timezone:** containers stay UTC (log timestamps are UTC). Business dates and numbering use
  the DB clock in `Asia/Bangkok`.
- **Printing:** unchanged. Mobile uses DLE EOT; Desktop uses OS status. There is no server-side
  print-evidence record (open decision, § 5).
- **Backup/restore: not done in this branch.** Linux offline still writes `secrets.env` and
  `lan.tar.gz` unencrypted and has no restore command. Porting Managed Runtime's encrypted backup
  and guarded restore is its own change, because restore:
  - overwrites the live database;
  - is coupled to the PostgreSQL password in `secrets.env` and to the shop CA (which keeps the
    pins valid);
  - needs a drill on a replacement host before anyone relies on it.

  Until then the runbook tells shops to call support for a restore.

### M5 — Cloud sync (**decided: none**)

- **Owner decision (2026-12-18):** the shop server is the only source of truth for its
  installation, and there is no cloud sync. Nothing on the sale path talks to Cloud. The
  server-status `cloudSync` component stays `NOT_AVAILABLE`, and the POS says so in words.
- **Consequences to tell the shop:**
  - Cloud dashboards and reports do not include this server's sales.
  - The only copy off the server is the backup, which today is manual and unencrypted (M4).
- **If this is ever revisited (design review before code):**
  - Use an outbound-only `bms_cloud_sync_outbox` row written inside the same tenant transaction.
    Copy the `9.70` claim/lease, backoff and `FAILED` review state.
  - Delivery carries `(installation_id, sequence, idempotency_key)`, and Cloud keeps a unique
    receipt.
  - Cloud stores copies and never replays `recordPosSale()` (that would create a second bill and
    stock movement) or re-numbers documents.
  - Products, prices and staff must be edited in one place only.

### M6 — Admin UI, Mobile status, i18n, manuals (**source; manuals partly**)

- `/admin/pos-devices`: pairing QR v2 with code and CA fingerprint (M2). Last seen
  (`last_seen_at`, updated by device auth) and deactivate already existed. Retiring the v1 token
  QR is kept for later (§ M2).
- **Mobile `OfflineStatusBanner`:** for a register paired with a private IPv4 server it says
  "ยังเชื่อมต่อเซิร์ฟเวอร์ในร้านไม่ได้" / "เชื่อมต่อเซิร์ฟเวอร์ในร้านแล้ว" instead of
  ออฟไลน์/ออนไลน์. Cloud registers keep the old words. It is a floating pill, so on a phone it can
  cover the screen title while shown.
- **Web/Desktop:** the status menu shows the disk row and its help line (th/en).
- **Runbook:**
  - Thai: in the package README (`deploy/retail-local/linux-offline/README.template.md`,
    "แก้ปัญหาการเชื่อมต่อในร้าน").
  - English: § 6 below.
  - Not written: a separate installer manual with screenshots of a real shop network.

## 4. Things only real devices and networks can verify

- iPad/Android trust of a pinned private CA on a LAN IP on real hardware. This includes the iOS
  local-network permission, and iOS pinning running at all (it has only been compiled).
- AP client isolation, band steering and roaming between APs during a sale.
- Wi-Fi drop mid-request, followed by idempotent recovery on each client type.
- Server power loss during a sale; reboot without operator input; a disk that really fills.
- ESC/POS printers and cash drawers on the LAN (nothing is certified today).
- Concurrent throughput with 3–10 clients on one low-end server, with the WAN unplugged.
- The firewall rule and `nmap` from inside and outside the shop subnet on the packaged install.

## 5. Decisions

Taken by the owner on 2026-12-18:

1. The first LAN scope is **retail cash only**.
2. There is **no cloud sync**; the shop server is the only source of truth (M5).

Still open:

3. Is a server-side print-evidence record wanted (M4)?
4. Which server hardware/OS is supported for the LAN profile (Ubuntu 24.04 x86_64 only, as now)?
5. When to retire the v1 token QR/link (after every register in use runs a v2 + pinning build).
6. When to build Linux encrypted backup and guarded restore (M4). This is recommended before any
   pilot shop relies on the LAN.
7. Whether disk `CRITICAL` should ever block new shifts. The current choice is alarm only.

## 6. Troubleshooting (English; the Thai version ships in the package README)

| Symptom | Usual cause | What to do |
| --- | --- | --- |
| Every register says it cannot reach the shop server | Server off, its IP changed, or the registers are on another Wi-Fi/subnet | Run `sudo bms-retail-local-doctor` on the server. If `lan-address-on-server` fails, restore the DHCP reservation or run `enable` with the new IP and re-pair the registers (same CA, so the pin is unchanged) |
| Some registers connect, others do not | AP/client isolation, guest SSID, or a device outside `--subnet` | Move them to the staff SSID, turn client isolation off, and check the device IP is inside the configured subnet |
| Desktop says the server certificate does not match its pairing | Another device answers on that IP, or the server was reinstalled with a new CA | **Stop selling on that register.** Compare the fingerprint in `sudo bms-retail-local-lan status` with `/admin/pos-devices`. If the CA changed because of a reinstall, restore `lan.tar.gz` from backup or re-pair every register |
| iPad/Android cannot connect after a server reinstall | The CA changed, and the app refuses it as pinned | As above |
| `doctor` warns or fails on `disk-runtime` / `disk-docker-data` | Less than 15 % / 5 % free | Move old backups off the server or grow the disk. When the disk is really full, sales fail to save; the register keeps the pending sale |
| `doctor` warns on `clock-synchronized` | No time source (no internet) | Check the server's date and time before opening shifts: bill numbers, shifts and VAT reports use it |
| `lan-certificate-valid-30-days` fails | The leaf certificate (397 days) is close to expiry | `sudo bms-retail-local-lan renew-cert` (same CA, no re-pairing) |
| A restore is needed | — | The Linux offline package has no restore command yet. Do a supervised restore with support, and rehearse it on a test machine first |

Never accept a certificate warning on a register, and never install the shop CA into a device or
browser trust store: the shop CA is not name-constrained, so a device trusting it would trust any
site it signs.
