# Local POS Server over shop Wi-Fi/LAN — assessment, target architecture and plan

Status: **design + milestones M0, M1 and M2 (server + Desktop) in source (2026-12-18, branch
`codex/local-pos-lan`, not merged).** M1 is the Linux offline package only and was tested in
containers, not on a shop network or a real iPad/Android. M2 adds migration `10.170` (not applied
anywhere but a throwaway database). iPad/Android **cannot** pair with a shop-CA server yet: they
refuse such a QR. This document is not evidence that any device can sell through a shop server
over the LAN. Nothing here is enabled in production and no feature flag is turned on.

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
| Code | `apps/mobile/src/lib/offlineSales.ts`, `OfflineSalesContext.tsx`, migration `10.5` | `deploy/retail-local/**`, `lib/bms/localProvisioning.ts`, migration `10.15` | Not built yet (see § 4) |
| Cloud sync | Replay through `recordPosSale()` using the same idempotency key | **None.** The local DB is the only source of truth | Not built (M5) |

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
| Pairing token expiry / one-time pairing code | **M2 (source)** | The device token still never expires (deliberate, `apps/mobile/src/lib/deviceStore.ts`). New: a 10-minute single-use `pcd_` code (`lib/bms/posPairing.ts`, `10.170`) that the QR v2 carries instead of the token. The old token link/QR (v1) still exists beside it |
| Server identity / certificate pinning | **M2: Desktop only** | QR v2 `fp=` carries the shop CA's SPKI pin; Desktop enforces it with `setCertificateVerifyProc` (`apps/desktop/src/cert-pin.mjs`). iPad/Android have no native pinning and refuse a QR with `fp=` |
| Server discovery (mDNS / QR / manual IP) | **Partial** | Manual URL and HTTPS QR exist. No mDNS/Bonjour. Desktop hard-codes `http://127.0.0.1:3100` for a managed local server and falls back to the Cloud URL otherwise |
| Cashier PIN + permission on every mutation | **Exists** | `requirePosCashier` (`graphql/posDeviceAuth.ts`); `scripts/pos-route-guard-contract.test.mts` covers REST |
| PIN brute-force lockout | **Exists** | 5 failures lock the user for 15 minutes (`pos.ts` `PIN_MAX_FAILURES`) |
| Rate limit on device-token auth | **Missing** | The token has 256 bits of randomness; there is no per-IP limit |
| Idempotent sale, DB-clock document numbers in Asia/Bangkok | **Exists** | `uq_bms_orders_idempotency`, request-hash replay conflict, `issueAbbreviatedInvoiceInTx` with `SELECT now()` and `taxClockOf()` |
| Shift open/close, cash sale, returns | **Exists** (connected path) | `openPosShift`, `closePosShift`, `recordPosSale`, `/api/pos/{shift,sale,return,void}` |
| Separate "shop server reachable" vs "internet" status | **Missing → M0 adds the server side and the Web/Desktop view** | Mobile `ServerHealthContext` and Desktop `posConnectionMode` probe only the BMS server; nothing names the internet separately |
| Server health beyond "login page answers" | **Missing → M0** | Compose health checks `GET /admin/login`; WS `/readyz` pings Redis only; there is no DB/storage health endpoint |
| Receipt printing | **Exists on the client** | Mobile ESC/POS over TCP with DLE EOT (`networkPrinter.ts`); Desktop OS printer + status bitmask/IPP. No server record of print success, and none on certified hardware |
| Linux offline restore script | **Missing** | Only Managed Runtime has restore and off-host backup. `linux-offline/bms-retail-local-backup` copies secrets unencrypted with a warning |
| Firewall automation | **M1 (Linux offline, source)** | One `DOCKER-USER` rule matching the conntrack original destination (gateway IP:port) drops sources outside the shop subnet. Docker-published ports bypass ufw/INPUT, which is why the rule is not in ufw. No Windows or Managed Runtime rule |
| Container timezone | **Not set** | Containers run in UTC. Business dates use `Asia/Bangkok` in SQL, which is correct |
| Cloud ↔ local sync | **Missing** | No replication or sync outbox in the code. Existing outboxes (realtime `9.70`, delivery `10.12`, tax e-mail `10.58`) are good patterns to copy |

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
 │  sync-worker (M5)── outbound HTTPS to BMS Cloud only when the internet is up
 └───────────────────────────────────────────────────────────────────────────────────────────────┘
        │ outbound only, optional
        ▼
   BMS Cloud (M5: receives committed local events; never on the sale path)
```

### 2.1 Data flow of a LAN cash sale (target)

1. Cashier on the iPad enters a PIN. `POST /api/pos/sale` with the device token over TLS reaches
   the shop server.
2. `recordPosSale()` runs on the shop server in one tenant transaction: order, payment, stock
   movement, abbreviated tax invoice number from the **DB clock**, audit, realtime outbox row,
   and (M5) a cloud-sync outbox row. The same idempotency key is used on every retry.
3. Only the server's `SOLD` response lets the client show "paid" and print. A timeout means
   **uncertain**: the client recovers by `bmsPosSaleRecovery(idempotencyKey)` before any retry,
   exactly as Mobile does today. It never shows a sale as done because a request is in memory.
4. (M5) After commit, the sync worker ships the event to Cloud when the internet is up. Failures
   leave the row pending; the sale is never re-run.

### 2.2 Decisions (and why)

| Decision | Choice | Reason / risk |
| --- | --- | --- |
| LAN transport | **HTTPS/WSS through a dedicated gateway** bound to the LAN IP; web/ws stay loopback | Keeps every current client rule (HTTPS-only for non-loopback) and the existing CSP valid. Plain HTTP would leak the non-expiring device token on shared Wi-Fi |
| Certificate trust offline | **Per-install shop CA** generated on the server at first run (private key `0600`, never leaves the host, included in the encrypted backup). The server cert is issued for the LAN IP (and optional `.local` name). Clients **pin the CA's SPKI SHA-256**, delivered in the pairing QR (`fp=` parameter) | A public CA needs DNS and internet. Installing a CA profile on iPads is manual and on Android 7+ apps ignore user CAs by default. Pinning avoids both, but needs native work: an iOS `URLSession` trust handler, an Android `network_security_config` plus OkHttp `CertificatePinner`, and Electron `setCertificateVerifyProc` |
| Discovery | **QR (primary) → manual IP (fallback)**. mDNS is optional later | QR carries origin + one-time pairing code + CA pin; it works with no DNS. mDNS is often blocked by AP client isolation and on iOS needs the local-network permission, so it is unreliable as the only method |
| Pairing credential | **One-time pairing code** (10 minutes, single use, hash stored) exchanged for the long-lived device token **inside TLS**. The QR never contains the reusable device token | The current link/QR embeds the device token itself, which can be photographed and reused |
| Revocation / rotation | Reuse `issuePosDeviceToken` rotation and `active=false`; add an optional `token_expires_at` later | No new identity model |
| Who owns the truth | Shop server PostgreSQL owns sales, stock, shifts and documents for its branch. Cloud owns nothing on the sale path | Matches the Retail Local invariant. Bidirectional ownership is M5 and needs its own conflict policy (§ 3, M5) |
| Payments | Cash only in the first LAN scope. QR/card/wallet providers that confirm online stay **unavailable** while the internet is down, with an honest message | Never report provider payment success without provider confirmation |
| Server status | Report each component separately: `api`, `database`, `storage`, `internet` (**not checked by the sale path**), `cloudSync` (**not available** until M5) | One green dot must never stand for both LAN and internet |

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
- **Not covered:** Mobile UI (M6), a host-level health command (M4).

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
- **Not verified / not done:** a second machine on a real shop subnet, `nmap` from the LAN and
  from another subnet, iPad/Android/Desktop trusting the shop CA (native clients still need M2
  pinning), Managed Runtime (Windows/macOS/Linux) and the Windows `package.ps1` install path have
  no LAN mode, a real `.deb` build, and IPv6 (`ip6tables` is not touched; the gateway binds one
  IPv4 address only).
- **Left for M3:** server-built absolute URLs still use `NEXT_PUBLIC_BASE_URL`
  (`http://127.0.0.1:3100` in Retail Local): e-mail links, the receipt tax-request QR
  (`lib/bms/taxRequestToken.ts`), checkout links and SEO metadata. They are not on the cash-sale
  path, but M3 must confirm that no LAN screen depends on them.
- **Risks:** the LAN gateway makes every device share one source IP towards `ws`
  (`WS_TRUST_PROXY=0`, default 100 connections per IP: enough for one shop, but a limit). The
  `secrets.env` and `lan.tar.gz` in a backup are unencrypted (existing warning). `COOKIE_SECURE`
  stays `0` because the raw HTTP ports are loopback-only; a browser session cookie set over the
  LAN origin is therefore not marked `Secure`. Changing the server IP needs `enable` again and
  devices to re-pair to the new address (the CA, and so the pin, stays the same).

### M2 — Secure pairing for LAN clients (**server + Desktop done in this branch, not deployed; iPad/Android not done**)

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
- **iPad/Android (not done):** Mobile redeems codes against publicly trusted HTTPS servers (Cloud)
  only. It **refuses a QR with `fp=` before any request** (`LAN_TRUST_UNSUPPORTED`) instead of
  falling back to the OS trust store. Remaining native work:
  - Android: `OkHttpClientProvider.setOkHttpClientFactory` with an `X509ExtendedTrustManager` that
    accepts only the pinned CA for the paired host (`WebSocketModule` builds from the same
    provider).
  - iOS: an `NSURLSession` challenge handler for `RCTHTTPRequestHandler` plus SocketRocket's
    security policy.
- **Verified:**
  - `pos-pairing-db-contract` 6/6 on a throwaway restored database: issue without rotation, single
    use under concurrency, expiry/inactive/malformed, schema limits, RLS.
  - `pos-pairing-contract` 8/8 pure, with mutations caught.
  - Desktop `npm test` (199), including `cert-pin.test.mjs` with real OpenSSL-made certificates.
  - Mobile Jest for the parser, redeem and scanner.
  - A real Electron 43 run against an HTTPS server on a LAN IP with a throwaway shop CA.
  - The admin modal and a real redeem (200, then 400 on reuse) on a dev server over the clone
    database.
- **Not verified:** a real iPad/Android (cannot pair on LAN by design today), a signed Desktop
  build, a real shop network, and the old v1 token QR flow being retired (it remains).

### M3 — LAN POS transaction path (reuse, do not fork)

- **Goal:** login/PIN, open shift, catalog/price, **cash sale**, stock movement, receipt, close
  shift, all served by the shop server.
- **Work is mostly verification:** the routes and `recordPosSale()` already run on the shop host.
  Confirm that no step on the sale path calls the internet. Today nothing does by design, but
  audit `lib/bms/pos.ts` imports for provider calls; post-commit e-mail/LINE notifications must be
  outbox-driven and fail independently.
- **Client behaviour:** the Desktop and Web POS must treat a timeout as **uncertain** and recover
  by idempotency key before retrying. Desktop lacks Mobile's Sync Center; a Desktop equivalent is
  needed before multi-device LAN selling is claimed.
- **Disable explicitly in LAN-without-internet:** QR/card/wallet tenders that need provider
  confirmation, e-Tax submission, AI, chat channels and carrier calls. Each shows "needs internet".
- **Acceptance:** 3 clients sell concurrently against one server with the WAN unplugged. Stock and
  document numbers are consistent, there are no duplicate bills after forced retries, and shift
  totals reconcile.

### M4 — Printing, health, backup/restore, update

- **Printing:** keep Mobile DLE EOT and Desktop OS status. Optionally add a server-side
  `bms_pos_print_events` evidence row (client-reported, never "printed" without device evidence).
- **Health:** `bms-retail-local-doctor` calls an authenticated host health command (DB, storage,
  disk free on Docker's data root, cert expiry/SAN versus the current IP, gateway up, time source).
- **Backup/restore:** port Managed Runtime's encrypted backup and guarded restore to Linux offline.
  The backup includes the shop CA.
- **Disk-full:** stop accepting new sales before PostgreSQL runs out of space (alarm at 15 %, block
  new shifts at 5 %), with a clear operator message.
- **Timezone:** set `TZ=Asia/Bangkok` for logs only. Numbering already uses the DB clock.
- **Log rotation:** Docker `json-file` `max-size`/`max-file` on every service.

### M5 — Durable cloud sync (separate project, design review before code)

- **Outbound only first:** a `bms_cloud_sync_outbox` row written **inside** the same tenant
  transaction as the business write. Copy the `9.70` claim/lease pattern: `attempts`,
  `available_at`, `claim_token`, exponential backoff with jitter, and a `FAILED` state needing
  human review. Delivery carries `(installation_id, sequence, idempotency_key)`; Cloud stores
  received keys with a unique constraint, so duplicates are a no-op.
- **Ownership:** sales/stock/shift/documents for the branch belong to the shop server. Products,
  prices and staff are edited in **one** place only, chosen per installation. With no ownership
  rule there is no automatic merge: conflicts go to a review queue and are never overwritten.
- **Must not:** replay a sale through `recordPosSale()` on Cloud (that would create a second bill
  and stock movement); Cloud stores a copy of committed documents and never re-numbers them.
- **Status:** pending count and the last error code in Admin, with no PII.

### M6 — Admin UI, Mobile status, i18n, manuals

- `/admin/pos-devices`: ~~LAN origin, CA fingerprint, pairing QR v2~~ (M2), online devices
  (`last_seen_at`), revoke, and retiring the v1 token QR once all clients support v2.
- Mobile `OfflineStatusBanner`: same split as M0 (server / internet / sync).
- Thai/English installer guide and troubleshooting runbook (Wi-Fi, IP changed, certificate,
  client isolation, server down, disk full, restore).

## 4. Things only real devices and networks can verify

- iPad/Android trust of a pinned private CA on a LAN IP, including iOS local-network permission.
- AP client isolation, band steering and roaming between APs during a sale.
- Wi-Fi drop mid-request, followed by idempotent recovery on each client type.
- Server power loss during a sale; reboot without operator input; disk full.
- ESC/POS printers and cash drawers on the LAN (nothing is certified today).
- Concurrent throughput with 3–10 clients on one low-end server.

## 5. Open decisions for the owner

1. Is the first LAN scope **retail cash only** (recommended), or do restaurant/board-game need
   multi-device LAN from day one?
2. Who owns products/prices once cloud sync exists: the shop server or Cloud (M5)?
3. Is a server-side print-evidence record wanted (M4)?
4. Supported server hardware/OS list for the LAN profile (Ubuntu 24.04 x86_64 only, as now?).
