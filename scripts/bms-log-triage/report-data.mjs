// =============================================================
// What the daily report reads, and the proof that it could read it.
// -------------------------------------------------------------
// Two sources: `system_logs` (what the server saw) and `bms_support_events` (what tills and
// kiosks saw, sent later when they were offline). Shops and devices leave here as counts only.
//
// "No errors" and "could not read" must never look the same. Both tables use row-level security,
// where a role without a matching policy gets zero rows instead of an error, so every source is
// checked before its rows are believed.
// =============================================================

export const SOURCES = {
  system_logs: ["id", "created_at", "level", "category", "message", "error_message", "stack", "route_name",
    "action", "correlation_id", "tenant_id", "meta"],
  bms_support_events: ["id", "tenant_id", "device_id", "occurred_at", "received_at", "category", "action", "status",
    "correlation_id", "context"],
};
const TIME_COLUMN = { system_logs: "created_at", bms_support_events: "received_at" };

/** Safe to print: built only from the names above. */
export class SourceUnreadableError extends Error {
  constructor(source, reason) {
    super(`cannot read ${source}: ${reason}`);
    this.name = "SourceUnreadableError";
  }
}

/** Ranking pattern, used by Postgres (~*) and JavaScript alike: money, stock, or a till that cannot sell. */
export const CRITICAL_PATTERN =
  "sale|checkout|settle|payment|refund|return|void|deposit|cash|shift|order|purchase|receiv|stock|inventor|transfer|kiosk|renderer|startup|crash|not_ready|pos/(session|scan|search)|pos(session|scan|search|bootstrap)";
const CRITICAL = new RegExp(CRITICAL_PATTERN, "i");
export const MAX_GROUPS_READ = 2_000;

export async function checkSource(client, source) {
  const table = (await client.query(
    `SELECT c.oid::bigint AS oid, c.reltuples::bigint AS estimate, row_security_active(c.oid) AS rls
       FROM pg_class c WHERE c.oid = to_regclass($1)`, [`public.${source}`])).rows[0];
  if (!table) throw new SourceUnreadableError(source, "the table does not exist; check the migrations of this database");
  const columns = (await client.query(
    `SELECT a.attname AS name, has_column_privilege(a.attrelid, a.attnum, 'SELECT') AS readable
       FROM pg_attribute a WHERE a.attrelid = $1::bigint::oid AND a.attnum > 0 AND NOT a.attisdropped`, [table.oid])).rows;
  const known = new Map(columns.map((column) => [column.name, column.readable]));
  const missing = SOURCES[source].filter((name) => !known.has(name));
  if (missing.length) throw new SourceUnreadableError(source, `missing column ${missing.join(", ")}; check the migrations of this database`);
  const denied = SOURCES[source].filter((name) => !known.get(name));
  if (denied.length) throw new SourceUnreadableError(source, `this login has no SELECT on ${denied.length === SOURCES[source].length ? "the table" : denied.join(", ")}`);
  const latest = (await client.query(`SELECT max(${TIME_COLUMN[source]})::timestamptz AS latest FROM ${source}`)).rows[0].latest;
  if (!latest && table.rls && Number(table.estimate) > 0) {
    throw new SourceUnreadableError(source, "row-level security hides every row from this login");
  }
  return { source, latest: latest ? new Date(latest) : null, rls: table.rls };
}

// Only a commit counts: any other text would be taken for the newest release.
const RELEASE = "CASE WHEN meta->>'serverRelease' ~ '^[0-9a-f]{12}$' THEN meta->>'serverRelease' ELSE 'unknown' END";

// created_at has no time zone; cast in SQL, or the driver would read it in the runner's own zone.
const EVIDENCE = `
  SELECT created_at::timestamptz AS created_at, tenant_id, correlation_id, stack, route_name,
         COALESCE(meta->>'source', 'server')                  AS source,
         category, COALESCE(action, '')                       AS action,
         ${RELEASE} AS release,
         COALESCE(meta->>'sqlstate', meta->>'errorCode', meta->>'errorName') AS kind,
         meta->>'errorName'                                   AS error_name,
         meta->>'faultFrame'                                  AS frame,
         COALESCE(NULLIF(error_message, ''), message)         AS msg
    FROM system_logs
   WHERE created_at >= now() - make_interval(hours => $1) AND level = 'error'`;

// Without a kind and a frame (rows older than this evidence, client rows) only the text tells faults apart.
const SERVER_GROUPS = `
  WITH evidence AS (${EVIDENCE}), reporters AS (
    SELECT DISTINCT ON (tenant_id, correlation_id) tenant_id, correlation_id, device_id
      FROM bms_support_events
     WHERE received_at >= now() - make_interval(hours => $1) AND correlation_id IS NOT NULL AND device_id IS NOT NULL
     ORDER BY tenant_id, correlation_id, id
  ), grouped AS (
    SELECT source, category, action, COALESCE(route_name, '') AS route, kind, error_name, frame, release,
           CASE WHEN kind IS NULL OR frame IS NULL THEN msg END AS text_key,
           count(*)::int                                        AS rows,
           count(DISTINCT evidence.tenant_id)::int              AS shops,
           count(DISTINCT reporters.device_id)::int             AS devices,
           count(*) FILTER (WHERE evidence.tenant_id IS NULL)::int AS unattributed,
           min(created_at) AS first_at, max(created_at) AS last_at,
           (array_agg(msg   ORDER BY created_at DESC))[1]       AS msg,
           (array_agg(stack ORDER BY created_at DESC) FILTER (WHERE stack IS NOT NULL))[1] AS stack
      FROM evidence LEFT JOIN reporters
        ON reporters.tenant_id = evidence.tenant_id AND reporters.correlation_id = evidence.correlation_id
     GROUP BY source, category, action, COALESCE(route_name, ''), kind, error_name, frame, release, text_key
  )
  SELECT g.source, g.category, g.action, g.route, g.kind, g.error_name, g.frame, g.release, g.rows, g.shops,
         g.unattributed, g.devices, g.first_at, g.last_at, g.msg, g.stack,
         count(*) OVER ()::int AS total_groups
    FROM grouped g
   ORDER BY (g.route || ' ' || g.action) ~* $2 DESC, g.shops DESC, g.rows DESC
   LIMIT ${MAX_GROUPS_READ}`;

const RELEASES = `
  SELECT ${RELEASE} AS release, min(created_at)::timestamptz AS first_at,
         max(created_at)::timestamptz AS last_at, count(*)::int AS rows, count(*) FILTER (WHERE level = 'error')::int AS errors
    FROM system_logs WHERE created_at >= now() - make_interval(hours => $1)
   GROUP BY 1 ORDER BY first_at DESC`;

// received_at picks the window: a till that was offline sends last week's failure today. The server
// row is therefore looked for over the longest age the ingest accepts (7 days) before the window.
const DEVICE_EVENTS = `
  SELECT e.tenant_id, e.device_id, e.occurred_at, e.received_at, e.category, e.action, e.correlation_id,
         COALESCE(e.context->>'errorCode', '')  AS code,
         COALESCE(e.context->>'route', '')      AS route,
         COALESCE(e.context->>'platform', '')   AS platform,
         COALESCE(e.context->>'appVersion', '') AS app_version,
         COALESCE(e.context->>'outcome', '')    AS outcome,
         COALESCE(e.context->>'errorName', e.context->>'errorClass', '') AS error_name,
         COALESCE(e.context->>'errorFrame', e.context->>'frame', '')     AS frame,
         COALESCE(e.context->>'httpStatus', '') AS http_status,
         COALESCE(e.context->>'nativeCode', '') AS native_code,
         COALESCE(e.context->>'workflow', '')   AS workflow,
         CASE WHEN e.context->>'durationMs' ~ '^[0-9]{1,6}$' THEN (e.context->>'durationMs')::int END AS duration_ms,
         e.context->>'serverResponded' = 'false' AS no_answer,
         EXISTS (SELECT 1 FROM system_logs s
                  WHERE s.correlation_id = e.correlation_id AND s.level IN ('error', 'warn')
                    AND s.created_at >= now() - make_interval(hours => $1 + 168)
                    AND s.tenant_id IS NOT DISTINCT FROM e.tenant_id) AS seen_by_server
    FROM bms_support_events e
   WHERE e.received_at >= now() - make_interval(hours => $1) AND e.status IN ('error', 'warning')`;

const DEVICE_GROUPS = `
  WITH events AS (${DEVICE_EVENTS})
  SELECT category, action, code, route, platform, app_version, outcome,
         error_name, frame, http_status, native_code, workflow,
         count(*)::int AS rows, count(DISTINCT tenant_id)::int AS shops, count(DISTINCT device_id)::int AS devices,
         min(occurred_at) AS first_at, max(occurred_at) AS last_at,
         count(*) FILTER (WHERE received_at - occurred_at > interval '1 hour')::int AS late,
         max(duration_ms)::int AS longest_ms,
         count(*) FILTER (WHERE seen_by_server)::int AS seen_by_server,
         count(*) FILTER (WHERE no_answer)::int      AS no_answer,
         count(*) OVER ()::int AS total_groups
    FROM events
   GROUP BY category, action, code, route, platform, app_version, outcome,
            error_name, frame, http_status, native_code, workflow
   ORDER BY outcome = 'unknown' AND action NOT LIKE 'pos.print.%' DESC, (action || ' ' || route) ~* $2 DESC, shops DESC, rows DESC
   LIMIT ${MAX_GROUPS_READ}`;

const PAIRING = `
  WITH events AS (${DEVICE_EVENTS})
  SELECT count(*)::int AS events,
         count(*) FILTER (WHERE outcome = 'unknown' AND action NOT LIKE 'pos.print.%')::int AS unknown_outcome,
         count(*) FILTER (WHERE correlation_id IS NOT NULL)::int             AS with_attempt,
         count(*) FILTER (WHERE seen_by_server)::int                         AS seen_by_server,
         count(*) FILTER (WHERE no_answer AND NOT seen_by_server)::int       AS no_answer_not_seen,
         count(*) FILTER (WHERE no_answer AND seen_by_server)::int           AS no_answer_but_seen
    FROM events`;

/** 1 money/stock/cannot sell · 2 several shops · 3 first seen in the newest release · 4 the rest. */
export function rankServerGroups(groups, releases) {
  const known = releases.filter((item) => item.release !== "unknown")
    .sort((a, b) => new Date(b.first_at) - new Date(a.first_at));
  const newest = known.length > 1 ? known[0].release : null;
  // The file without its line: the same fault moves a few lines between two releases.
  const file = (frame) => String(frame ?? "").replace(/:\d+:\d+$/, "");
  const identity = (group) => JSON.stringify([group.source, group.action, group.route, group.kind ?? group.msg, file(group.frame)]);
  const releasesOf = new Map();
  for (const group of groups) releasesOf.set(identity(group), (releasesOf.get(identity(group)) ?? new Set()).add(group.release));
  return groups.map((group) => {
    const seenIn = [...releasesOf.get(identity(group))].sort();
    const isNew = newest !== null && group.release === newest && seenIn.length === 1;
    const impact = CRITICAL.test(`${group.route} ${group.action}`) ? 1 : group.shops > 1 ? 2 : isNew ? 3 : 4;
    return { ...group, impact, isNew, seenIn };
  }).sort((a, b) => a.impact - b.impact || b.shops - a.shops || Number(b.isNew) - Number(a.isNew) || b.rows - a.rows);
}

export async function collectReportData(client, { hours, maxGroups }) {
  const sources = [];
  for (const source of Object.keys(SOURCES)) sources.push(await checkSource(client, source));
  const releases = (await client.query(RELEASES, [hours])).rows;
  const server = (await client.query(SERVER_GROUPS, [hours, CRITICAL_PATTERN])).rows;
  const device = (await client.query(DEVICE_GROUPS, [hours, CRITICAL_PATTERN])).rows;
  const pairing = (await client.query(PAIRING, [hours])).rows[0];
  const total = (rows) => rows[0]?.total_groups ?? 0;
  return {
    sources, releases, pairing,
    server: rankServerGroups(server, releases).slice(0, maxGroups), serverTotal: total(server),
    device: device.slice(0, maxGroups), deviceTotal: total(device),
  };
}
