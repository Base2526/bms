# AI log diagnosis, phases 1–7 — 2026-12-23

Ledger for [the prompt](../business/ai-log-diagnosis-prompt-th.md), sections 1–8, on branch
`claude/ai-log-diagnosis-20261223` (starts from `900a397b8`; merged into `develop` the same day). No migration. Nothing was deployed, no production
data was read, and the real *Daily Log Triage* workflow was not run.

## Items

| ข้อ | หลักฐานก่อนแก้ | สิ่งที่แก้ | test ที่พิสูจน์ | สถานะ |
| --- | --- | --- | --- | --- |
| 1.1 หลักฐาน error ของ POS | REST and GraphQL rows of POS had `stack`, message and SQLSTATE dropped or blank | `lib/log/errorEvidence.ts`: listed class, SQLSTATE or listed code, repository positions; used by all three writers | `error-evidence`, `pos-server-log-privacy` | VERIFIED |
| 1.2 error ที่ถูกห่อ | GraphQL logged only the outer error | `originalError`/`cause` followed up to six levels, loops stopped | `error-evidence` | VERIFIED |
| 1.3 ความเป็นส่วนตัว | contract demanded `stack = null` | now "safe positions only"; every earlier PIN/email/phone/token assertion kept, forged frames, hostile names and codes added | `pos-server-log-privacy`, `error-evidence` | VERIFIED |
| 1.4 ใช้ได้บน production build | positions were `.next/server/chunks/…:1:98765` | server source maps, read only when a throttled row is stored | `fault-evidence`; production build run below | VERIFIED |
| 1.4 ตัวห่อฐานข้อมูล | found in that run: every query pointed at `lib/db.ts:99`, so different faults looked like one | wrapper skipped; throttle compares four positions | `error-evidence` | VERIFIED |
| 1.5 กฎเดิม | — | business refusals, throttle and user-facing answers unchanged | `route-error-log-coverage`, `rest-request-metrics` | VERIFIED |
| 1.6 ร้านของ Kiosk | Kiosk errors had no shop | shop resolved on the server from the Kiosk credential; neither token nor hash is stored | `kiosk-error-tenant`, `pos-server-log-privacy` | VERIFIED for a device token; public link proven by contract only |
| 1.x ทางถอยใน container log | found while checking 1.4: `removeConsole` strips every `console.*`, so the documented fallback never printed in production | one JSON line on stderr | `fault-evidence`; production build run below | VERIFIED |
| 2.1 release ทุกแถว | `BMS_SOURCE_COMMIT` was an image label only | runtime variable; `meta.serverRelease`; `app_version` untouched | `server-release`, `logger-contract` | VERIFIED |
| 2.2 compose | `docker-compose.prod.yml` did not pass the argument | passed at build time, `unknown` when absent | `server-release` | VERIFIED in source; images not built here |
| 2.3 `apps/ws` | — | `release` in every security log line | `server-release` | VERIFIED |
| 3.1–3.3 รายงานสองแหล่ง | one table, grouped by message text | grouped by cause and release; device events; pairing by attempt id within one shop | `log-triage-report-db-contract` | VERIFIED |
| 3.4 อ่านไม่ได้ ≠ ไม่มี error | an unreadable table could read as a quiet day | table, column, privilege and RLS-hidden rows each fail by name | `log-triage-report-db-contract` | VERIFIED |
| 3.5 release กับ `develop` | analysed `main` and opened PRs into it | checks out `develop` with history; report compares commits; draft PR into `develop` | `log-triage-workflow` | VERIFIED in source; BLOCKED on GitHub (needs merge to `main` and the owner's go-ahead) |
| 3.6 ขอบเขตของ AI | the model held `git:*`, `gh:*`, `npm:*` and a write token | model job is read-only; a second job without a model checks the patch and pushes | `log-triage-workflow` (fake remote) | VERIFIED locally; GitHub run BLOCKED as above |
| 3.7 คำสั่งให้ AI | — | eight required headings per group; "not enough evidence" is an allowed answer | `log-triage-workflow` | VERIFIED in source |
| 3.8 ลำดับและจำนวนที่ถูกตัด | sorted by row count, cut silently | impact first; the number of cut groups is printed | `log-triage-report-db-contract` | VERIFIED |
| 3.9 fixture | — | repeats, releases, shops, prompt text, secrets, empty, missing grant/table/column, late events | `log-triage-report-db-contract` | VERIFIED |

### Phases 4–7

| ข้อ | หลักฐานก่อนแก้ | สิ่งที่แก้ | test ที่พิสูจน์ | สถานะ |
| --- | --- | --- | --- | --- |
| 4.1 process ล่ม | needed three crashes in ten minutes; the row and alert were started while the process was dying | first crash alerts; a file written synchronously is reported by the next start | `process-crash-alert` | VERIFIED; a recreated container loses the file |
| 4.2 จอล่มหลายเครื่อง, ผลขายไม่แน่ใจ | no such signal | three devices in ten minutes; unknown sales against the usual rate; no shop, id or message in the text | `device-fault-alert`; the run below sent one alert to a local fake webhook | VERIFIED |
| 4.3 ฐานล่มทั้งตัว | — | runbook: external monitor on `/api/pos/server-status`; missing `web` restart policy written down | [runbook](logging-and-triage.md#alerts) | VERIFIED as documentation |
| 5.1–5.2 endpoint ของ Kiosk | none | own route; shop, branch, device and workflow come from the credential | `kiosk-diagnostics`, `kiosk-diagnostics-db` | VERIFIED |
| 5.3 รหัสเหตุการณ์ | none | one list in `pos-client-core`; the copies in both shells are compared with it | `kiosk-diagnostics` | VERIFIED |
| 5.4–5.5 Kiosk Windows | `console.error` only | bounded local queue, backoff, one pairing per queue, export behind the PIN | 41 unit tests, smoke and Electron integration | VERIFIED on this Windows machine; not on an installed or signed build, macOS or Linux |
| 5.6 Kiosk Android | nothing | the same, plus a crash record that always calls the original handler | 74 JVM tests | VERIFIED in the JVM; not on an emulator or a device |
| 5.7 JavaScript error ในหน้า Kiosk | not recorded | nothing opened; the shell reports what it sees | — | BLIND SPOT, by decision of the prompt |
| 5.8 หลังบ้าน | POS only | device-type filter in the same timeline; branch limit enforced on the server | `kiosk-diagnostics-db` | VERIFIED |
| 6.1–6.2 POS บนเบราว์เซอร์ | `posDiagnosticFetch()` did nothing without Desktop; restaurant events waited for a PIN | one reporter for all `/pos` pages; the bundle still needs the PIN | `pos-browser-diagnostics`, `pos-diagnostic-fetch`, `support-activity-browser` | VERIFIED |
| 6.3 จอ POS พัง | console only, which the build strips | code, class and bundle position; same guidance on screen | `pos-browser-diagnostics`; real Chromium in the run below | VERIFIED |
| 6.4 Mobile | no boundary or handler | both; the original handler always runs; crashes and sales survive a full queue | `crashReport` and the 575-test suite | VERIFIED in Jest; not on a phone |
| 6.5 เครื่องพิมพ์ | text shown on screen only | seven result codes from Desktop and Mobile | `print-diagnostics`, `networkPrinter` | VERIFIED with fakes; no printer used |
| 6.6 รหัสที่ server ไม่รู้จัก | `POS_UI_NOT_READY` was sent by Desktop and stored as `POS_UNKNOWN_ERROR` | added; every code an app can send must be known | `pos-browser-diagnostics` | VERIFIED |
| 7.1–7.3 อายุ log | no clean-up job | daily job, counting only by default | `log-retention-db`, `scheduled-jobs-coverage` | VERIFIED; deleting is off |
| 7.4 `DB_LOG` | `info` on by default; a POS resolver message could be stored | default `error,warn`; POS faults keep the safe class | `logger`, `pos-server-log-privacy` | VERIFIED |
| 8.5 รายงานซ่อนรหัสของเราเอง | found in the run below: the token filter ignored case, so `POS_SCREEN_CRASHED` became `[REDACTED]` | device tokens are matched in lower case only, in the report and in the log sanitizer | `logger`, `log-triage-report-db` | VERIFIED |

No new index: on 600,000 log rows and 300,000 events the count took 311 ms and a 1,000-row delete 3–14 ms.

## Production build run (phases 1–3)

`next build --webpack` output started with `server.mjs` against a throwaway database and Redis, with four columns or
tables renamed and fake secrets in the query string, PIN header, tokens and GraphQL variables.

| Check | Result |
| --- | --- |
| POS REST, POS GraphQL, Kiosk device, Kiosk public link | each row names the source file and line that ran the query |
| Shop on the row | correct for both POS and the Kiosk device, including with a forged `x-tenant-id` |
| Fake secrets, tokens, token hashes, database password, machine path in rows or process log | 0 found |
| Server `.map` over HTTP (five path forms) | 404, not served |
| Postgres refused connections | request answered 500; the fault and `log.write_failed` reached stderr |

Cost: `.next/server` grew from 63 MB to 168 MB (682 maps, 103 MB); public `.next/static` stayed 23 MB with no maps.
Build time was 280 s before and 201–268 s after, but other work ran alongside, so no difference can be claimed.
Parsing the largest map (7 MB) took 95 ms, once per new position; process memory was not measured.

## Safeguards removed on purpose

Fourteen were removed one at a time (position filter, message cut, name list, SQLSTATE shape, POS REST and GraphQL message,
Kiosk shop lookup, client-set release, permission mode, patch scope, shop match on both joins, receive-time window).
Each made a test fail. One survived at first because a workflow comment satisfied the check; the test now ignores comments.

For phases 5–6 eleven more were removed (four code and class lists, two frame filters, device and workflow taken from the client, the
shop and branch limits of the timeline, the category check). Ten make a test fail; the browser-frame filter needed a new test first.
Removing the shop condition of the timeline changes nothing, because the query also runs under row-level security.

## Eight known faults, end to end (8.4)

A production build with three planted bugs, a renamed column, a throwaway database and a real Chromium page. Two release names were run from
that one build. The kiosk, printer, timeout and offline events were posted to the real endpoints by a script, not by the apps. A second agent
read only the report and a source snapshot. It was not told what had been changed.

| Fault | Answer | Result |
| --- | --- | --- |
| Sale fails, column missing (42703) | the exact statement, the right column and its migration `10.157`; no sale was saved | exact |
| Mobile GraphQL exception | the exact line and the shape of data that triggers it | exact |
| Bug in the newest release only | the exact line, cause and fix; "only in this release" | exact |
| Sale timed out after sending | only "no answer" is proven; find the order by its key, do not charge again | right scope |
| Network lost before the server | network-level failure, separate incident | right scope |
| POS screen crash | render of `/pos`, `TypeError`; the line cannot be known without the browser map | right scope |
| Kiosk page crash | the page's process ended; the cause cannot be known | right scope |
| Printer did not answer | receipt job stopped before the driver took it; reprint, do not sell again | right scope |

**Eight of eight located (target six), three to the line, no confident wrong answer.** One run only. What it asked for: the name of the missing
column, Electron's exit reason for a Kiosk page, the browser build behind a crash, and how long a request waited. Only the wait time was
added to the report; the others are open.

## Leak check (8.5)

In the same run six fake secrets (PIN, phone, email, token, Kiosk public link, Thai product name) went into 24 client-controlled
fields of POS and Kiosk events, headers, queries and a sale body. They were then searched for, together with the real test credentials
and their hashes, in both log tables, process output, the Slack payload, the report, the support bundle and the browser's local queue:
**0 found**. The queues inside the Kiosk, Desktop and Mobile apps are covered by their own tests, not by this run. A Kiosk credential on the POS endpoint and a POS
token on the Kiosk endpoint both answered 401.

## Diagnosis from the report alone (phases 1–3)

A second agent received only the report from the production build run and the source, not the answers.

| Group | Injected fault | Answer | Result |
| --- | --- | --- | --- |
| S1 Kiosk device | `pin_revision` renamed | the right statement; that column among eight candidates; low confidence on which | right scope |
| S2 Kiosk public link | `token_hash` renamed | the right statement; that column among thirteen candidates; low confidence on which | right scope |
| S3 POS search | `bms_products.name` renamed | the right statement and tables; "not enough evidence" for the column; `name` was not in its list | right scope |
| S4 POS session | `bms_pos_shifts` renamed | the exact table, and that it was renamed or dropped rather than never migrated | exact |
| D1 sale timeout | no server row | "not enough evidence"; check for a completed sale before selling again | right |
| D2 search error | same attempt as S3 | S3 | right |
| D3 offline two days earlier | no server row | network; not linked to S4 | right |

Seven of seven located, no confident wrong answer, and S1–S4 were recognised as one schema mismatch. This is one run of
seven faults, four of one kind, not the prompt's eight-fault test, which also needs phases 5–6. The agent also noticed that the device
rows were synthetic: `graphql.PosSearch` and `not_sent` are values the real endpoint refuses.

**Evidence still missing:** the name of the missing column, because the message that holds it is never stored. Postgres also returns
the character position of the fault in the SQL, a plain number that could be stored safely. Not added here.

## Suites

One Windows machine, 2026-12-23. `gate` steps were run separately on the merged code (`develop` at `74d42c71f`, with #508 and #509, plus the
dashboard fix below), the browser smokes in three queues.

| Suite | Result |
| --- | --- |
| Release features, regression inventory, typecheck, production build | passed |
| Pure contracts | 4,515 passed, 0 failed, 6 skipped |
| DB contracts, throwaway database with synthetic shops | 157 files: 1,408 passed, 0 failed, 3 skipped; `freemium-restored` not run |
| PR browser smokes | 95 of 95 |
| Desktop POS · Mobile POS | 209 · 575 passed, before #508/#509 were merged in |
| Kiosk Windows · Android JVM | 41 · 74 passed, before the same merge |

Earlier runs of the same day were not green. The first gate stopped because the Kiosk event route was missing from the public-route
list. The next browser runs failed on `dashboard-actions`: #509 hid the low-stock, out-of-stock and expiring-lot cards from shops that had
only chosen a Stock-only menu, and its query had six fields the test did not mock. Both are fixed.
`operation-checklists` failed once while the machine was at full load and passed the next three runs; no cause was found.

Not run: the triage workflow on GitHub, Docker images, Android instrumentation.

## Not covered here

- A browser crash gives a bundle position, not a source line: browser source maps stay off. To read it, build the same commit with maps.
- The blind spots listed in [Support diagnostics](../business/support-diagnostics.md#faults-of-the-screen-printer-and-kiosk).
- Android instrumentation, a signed or installed Kiosk, iOS, macOS and Linux shells.
- Found in passing, not changed: POS GraphQL answers an unexpected database error with the driver's own text
  (for example `relation "…" does not exist`), while REST answers with a general sentence.
- No physical till, Kiosk or phone was used.

## Rollout

1. Grant the read-only log user `SELECT` on `bms_support_events` ([commands](../../scripts/bms-log-triage/README.md)).
2. Build `web` and `ws` with `BMS_SOURCE_COMMIT` and deploy them together. Both containers are replaced; there is no migration.
3. Check that new rows carry a commit:
   `SELECT meta->>'serverRelease' AS release, count(*) FROM system_logs WHERE created_at > now() - interval '1 hour' GROUP BY 1;`
4. Merge to `main` so that GitHub uses the new workflow.
5. Release the apps only after the server: Desktop POS, Mobile POS, then the pilot Kiosks. An older server does not know the new codes
   or the Kiosk endpoint; the apps keep their events and retry, and selling is not affected.
6. Last, and separately: read the counts of `log-retention` for a few days, back up both tables, then set
   `BMS_LOG_RETENTION_ENABLED=true` ([steps](logging-and-triage.md#volume-and-retention)). Deleted logs cannot be restored.

Roll back by deploying the previous images; the extra `meta` keys are ignored by older code. Reverting the workflow on
`main` restores the old report.
