# AI log diagnosis, phases 1–3 — 2026-12-23

Ledger for [the prompt](../business/ai-log-diagnosis-prompt-th.md), sections 1–3 (P0), on branch
`claude/ai-log-diagnosis-20261223` (starts from `900a397b8`). No migration. Nothing was deployed, no production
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

## Production build run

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

## Diagnosis from the report alone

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

RESULT_SUITES

## Not covered here

- Phases 4–7: alerts, Kiosk shells sending events, POS browser/mobile/printer errors, retention and `DB_LOG`.
- With `DB_LOG=true`, `lib/logger.ts` can still store a POS resolver's message (prompt item 7.4).
- Found in passing, not changed: POS GraphQL answers an unexpected database error with the driver's own text
  (for example `relation "…" does not exist`), while REST answers with a general sentence.
- No physical till, Kiosk or phone was used.

## Rollout

1. Grant the read-only log user `SELECT` on `bms_support_events` ([commands](../../scripts/bms-log-triage/README.md)).
2. Build `web` and `ws` with `BMS_SOURCE_COMMIT` and deploy them together. Both containers are replaced; there is no migration.
3. Check that new rows carry a commit:
   `SELECT meta->>'serverRelease' AS release, count(*) FROM system_logs WHERE created_at > now() - interval '1 hour' GROUP BY 1;`
4. Merge to `main` so that GitHub uses the new workflow.

Roll back by deploying the previous images; the extra `meta` keys are ignored by older code. Reverting the workflow on
`main` restores the old report.
