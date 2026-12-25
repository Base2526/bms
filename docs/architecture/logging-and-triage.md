# System logs and incident triage

> Entry point: [CLAUDE.md](../../CLAUDE.md) · [System Health](system.md) ·
> [Support diagnostics](../business/support-diagnostics.md) ·
> [Daily log triage](../../scripts/bms-log-triage/README.md)

`/admin/logs` reads `system_logs` through the platform-admin-only `GET /api/logs` route. Its
`level` and `status` filters are independent. `level=error` selects entries logged at error
severity; `status=error` selects a structured event status, which can also describe a client failure.
The page is paginated (at most 200 rows per request), so one visible page is not the full history.
Use a date range and group by cause before treating the number of rows as distinct incidents.

GraphQL resolver failures and the Apollo request plugin can write separate diagnostic records for
one request (subject to log throttling). Explicit client and authorization codes (`UNAUTHENTICATED`,
`FORBIDDEN`, `BAD_USER_INPUT`, `BAD_REQUEST`, `NOT_FOUND`, `CONFLICT`, GraphQL parse/validation
and other expected codes in `graphql/expectedErrorCodes.ts`) use `level=warn`. Unexpected failures
still use `level=error`.
The resolver wrapper records operation, actor and argument **keys** only; it never writes argument
values such as phone numbers, bank accounts, passwords or customer text. The shared logger redacts
credentials, contact data, account-sized numbers and sensitive metadata keys before stdout,
`system_logs` or Slack. `system_logs.created_by` remains a legacy integer column: UUID actors stay
in redacted `meta.userId`, rather than being misparsed into an unrelated integer.
`system_logs.tenant_id` is taken from the caller's **unredacted** meta and stored only when it is a
UUID (otherwise `NULL`): the redactor masks long digit runs, and reading the redacted value turned
`DEFAULT_TENANT_ID` into `11111111-1111-1111-1111-[NUMBER]`, failed the insert (22P02) and dropped
every log of that shop until 2026-11-24 (`log-tenant-id-contract`).

Authenticated client batches to `POST /api/logs` are limited to 256 KiB and 50 records. Actor and
tenant are refreshed from the server, and each row is marked `meta.source=client`; client-submitted
errors do not trigger Slack. A failed insert returns a non-success response with `insertedCount`.
The platform-admin delete API requires an explicit confirmation header and writes a `log-admin`
deletion record in the same transaction. Those deletion records cannot be removed through the API,
and clients cannot write into `log-admin`: a `POST /api/logs` batch that names it is refused with
400 before anything is stored (`client-log-category-contract`).
Log detail and deletion accept both integer and legacy UUID row IDs. Log filters reject malformed
IDs, dates and pagination values instead of broadening a query. Legacy GraphQL resolver `console`
calls that printed customer input or returned rows have been removed; fallback error output is
sanitized before reaching stdout.

### Evidence kept for POS and Kiosk errors

These paths handle PINs, tokens and customer text, so the exception message, constraint, path and
request are never stored. What a device can add about itself is listed in
[Support diagnostics](../business/support-diagnostics.md#faults-of-the-screen-printer-and-kiosk). `lib/log/errorEvidence.ts` keeps what cannot carry them:

| Field | Content |
| --- | --- |
| `meta.errorName` | Class from a fixed list; any other name becomes `Error` |
| `meta.sqlstate`, `meta.errorCode` | SQLSTATE, or a listed network/Redis/filesystem code |
| `meta.faultFrame` | First position in our own code, past the driver and `lib/db.ts` |
| `stack` | Up to 12 repository positions; lines quoted inside a message are cut off first |
| `meta.serverRelease` | First 12 characters of the built commit, or `unknown`; a client cannot set it |

An allowlisted name set by a new error class must be added to `ERROR_NAMES`
(`error-evidence-contract` fails otherwise). Kiosk errors resolve their shop on the server from the
device credential or public link; neither is stored. `app_version` stays the client's own version.

A production build runs minified chunks. Building with `NEXT_SERVER_SOURCE_MAPS=1` (off by default)
turns on `experimental.serverSourceMaps`, which writes maps beside the server chunks. Compiling with
maps was killed at a 6.5 GB memory limit; without them it peaked near 4.5 GB, and the whole build
passed at 6.5 GB but was killed at 5 GB (measured 2026-12-24, Linux container without swap). Enable maps
only on a build host with more free memory. When maps exist,
`lib/log/faultEvidence.server.ts` reads one only when a throttled row is about to be stored. They are
not served over HTTP; browser maps stay off. Without a map the row keeps the chunk position, which
still works together with the release.

`removeConsole` strips **every** `console.*` call from the production web build, so older text that
described a `console.error` fallback did not hold there. The fallback is one JSON line on stderr
(`"component":"web"`), written even while Postgres is down: `api.route.unhandled` and
`api.route.failed` for every REST fault (not throttled), `graphql.failed` for unexpected POS GraphQL
faults (throttled) and `log.write_failed` when a row could not be stored. Positions in it are chunk
positions. Admin GraphQL faults do not write this line.

Re-running migration `10.140` clears `stack` and `meta` of POS rows, including this evidence.

The Redis request metric records every GraphQL error response, including expected ones; its error
rate is a request-outcome metric, not a count of server faults. Wrapped REST routes use a static
`rest:METHOD:/api/...` metric label. Every route is wrapped by
`withRouteErrorLog()` or exempt with a reason (`scripts/route-error-log-coverage-contract.test.mts`).
Routes that answer a 5xx from their own `catch` or shared error helper call `reportRouteFailure()`; it writes
`action = 'api.route.failed'` with the error class, SQLSTATE and stack frames, never the exception message.
The same contract scans every such block, so a new silent 5xx fails the gate. Three kinds are left out on
purpose: scheduled jobs (`recordJobRun()` stores the reason and writes `scheduler.job.failed`),
`/api/pos/server-status` (its 503 already says the database is down), and the development seeder.
With `SLACK_WEBHOOK_URL` set, `api.route.unhandled` and `api.route.failed` alert after three repeats of the
same route within ten minutes. The alert names the route and points to `/admin/logs`; it never carries the error text.

### Alerts

All alerts need `SLACK_WEBHOOK_URL` on `web`; the compose files pass it since 2026-12-25, and an empty value sends nothing. The same alert is sent at most once in ten minutes, and a failed
delivery writes `alert.failed` to stderr. No alert names a shop, a device or an error message.

| Signal | Sent when | First look |
| --- | --- | --- |
| Web process crash (`process.uncaught_exception`) | The first time | Container log, then `/admin/logs` |
| Route failure | Three of the same route in ten minutes | `/admin/logs` |
| POS or Kiosk screens failing | Three or more devices in ten minutes | `/admin/pos-devices` |
| Sales with an unknown result | At least five in 15 minutes and three times the usual rate | Sale history, **before anyone charges again** |

The last two are checked only when a device uploads such an event, at most once a minute per process, so devices
that cannot reach the server raise no alert. A crash is written to a small file before the process ends; the
next start of the **same container** stores and alerts it. A container that is recreated loses the file, and only
the stderr line remains.

**What BMS cannot tell you about itself.** If Postgres, Redis, the host or the network is down, nothing here can
be stored, and an alert needs Postgres to claim its slot. Use an external monitor that calls
`GET /api/pos/server-status` from outside the network; it answers 503 when the database is down. The compose files
also give `web` **no `restart:` policy** (only `scheduler` has one), so a crashed `web` stays down, and its crash
file waits, until something starts it. Adding a policy is the owner's decision.

### Volume and retention

`DB_LOG=true` writes only `error` and `warn` unless `DB_LOG_LEVELS` names more. Recommended in production:
`DB_LOG_LEVELS=error,warn`. `info` adds two rows for every Query and Mutation; turn it on for a short investigation only.
A POS resolver fault written this way holds the safe class, not the message.

The daily job `log-retention` (`POST /api/bms/log-retention/purge-expired`) **deletes nothing by default**. It counts
what it would delete and stores the numbers in the job history (`/admin/operations-schedule`).

| Variable on `web` | Default | Lowest accepted | Rows |
| --- | --- | --- | --- |
| `BMS_LOG_RETENTION_PROBLEM_DAYS` | 90 | 30 | `system_logs` at `error`, `warn` or an unknown level |
| `BMS_LOG_RETENTION_INFO_DAYS` | 14 | 7 | `system_logs` at `info` or `debug` |
| `BMS_DEVICE_EVENT_RETENTION_DAYS` | 90 | 30 | `bms_support_events` |
| `BMS_LOG_RETENTION_ENABLED` | `false` | — | `true` starts deleting |

It deletes 1,000 rows at a time, at most 50,000 per kind and run, and never a `log-admin` row. `BMS_SUPPORT_RETENTION_HOLD=true`
puts it back to counting. **Deleted logs cannot be restored**, so before enabling: read a few days of counts, confirm the
periods with the owner, and take a backup of both tables:

```bash
pg_dump --data-only -t system_logs -t bms_support_events -Fc -f logs-before-retention.dump "$DATABASE_URL"
```

Changing a variable recreates `web` (a short interruption for POS and admin). To stop deleting, set the variable
back to `false` and recreate `web` again.

The [daily collector](../../scripts/bms-log-triage/README.md) reads `level=error` rows and error or
warning events from `bms_support_events`, groups them by cause and release, ranks by impact, counts
shops and devices without naming them, and redacts every exported field. It fails when a table
cannot be read. The report is untrusted input to its model workflow; text inside a log cannot
authorize an action. The model's job can only read the repository; a second job checks which files
the patch touches and opens a draft PR into `develop`. It does not equate
`status=error` with a server failure. A locally copied/restored database and the live deployment
can have different log IDs, counts, timestamps and schema state; record which source was inspected
before comparing trends or claiming a production fix.

## Triage sequence

1. Set the time window and inspect `level`, `status`, category, route, platform and operation name.
   Group repeated messages or error codes. A request may have both a resolver and an Apollo row.
2. For `UNAUTHENTICATED`/`FORBIDDEN`, verify the session, role and permission path. A normal denial
   is not a server outage. For malformed GraphQL JSON, check the HTTP status: empty or malformed
   JSON now returns `400 BAD_REQUEST` before Apollo parsing.
   Read `meta.faultFrame` against the commit in `meta.serverRelease`, not against today's `develop`.
   A position from a browser or mobile crash (`20492-….js:269:3133`) names a bundle, not a source line, because public maps
   stay off. Build that same commit locally with browser maps and look the position up there; do not publish the maps.
3. For mobile `Network request failed`, correlate nearby operations, device connectivity and the
   configured API origin. Several unrelated operations failing at the same instant can indicate a
   client or emulator network problem; it does not identify one broken resolver.
4. For `column does not exist` or `relation does not exist`, compare the deployed service version
   with migration history on that same database. A restored copy having a column does not prove it
   exists in production. Do not rewrite an applied migration to repair a rollout mismatch.
5. For process errors such as `EADDRINUSE`, inspect which service owns the port and deployment
   startup state. Do not hide a process crash by downgrading its log level.
6. Reproduce a confirmed code defect at the narrow boundary, run the relevant contract tests and
   `npm run gate` from `apps/web`, then verify the deployed behavior separately after release.

Use read-only, parameterized queries or the authenticated admin API for inspection. Do not copy
raw tokens, customer data, request bodies or database credentials into an issue or AI prompt.
The commit running now is on `/admin/system-health` ([what each label means](cloud-deploy.md#ดูว่า-production-ใช้รุ่นไหนอยู่)).
`/admin/system-health` is read-only and summarizes current signals; it is not a replacement for
the time-ordered log and process/container logs. When PostgreSQL is unavailable, `system_logs`
cannot capture the database outage itself, so check durable container output as well.

## 2026-11-16 audit scope

A read-only review of the accessible local database copy found 41,946 rows with
`level=error OR status=error` through 2026-11-15. Most historical rows were authentication
denials, revoked device tokens, or earlier schema mismatches. The Android emulator screenshot
shows an April network failure; the HeidiSQL screenshot shows a migration query, not a log entry.
The live log API was sampled separately and had different IDs, so the local count is **not** a
production total. Code changes in this branch classify expected GraphQL rejections as warnings,
return HTTP 400 for malformed JSON, allow nullable `User.username`, and render posts without an
author. These changes require deployment before they affect live logs. Admin page browser
verification still requires an authenticated session.
