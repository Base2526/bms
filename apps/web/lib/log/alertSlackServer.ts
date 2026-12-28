import "server-only";

import crypto from "crypto";
import { query } from "@/lib/db";
import { errorEvidenceLabel, safeErrorEvidence } from "./errorEvidence";
import { writeFaultLine } from "./faultEvidence.server";

type SlackLogSignal = {
  level: string;
  action?: string | null;
  category?: string | null;
  message?: string | null;
  error_message?: string | null;
  platform?: string | null;
  app_version?: string | null;
  created_by?: number | null;
  correlation_id?: string | null;
  session_id?: string | null;
};

/** Written by withRouteErrorLog() and reportRouteFailure(); the message names the route. */
function isRouteFailure(s: SlackLogSignal) {
  return s.action === "api.route.unhandled" || s.action === "api.route.failed";
}

/** One crash is an outage already, and a crash loop may never write a second row within ten minutes. */
function isProcessCrash(s: SlackLogSignal) {
  return s.action === "process.uncaught_exception";
}

function buildDedupeKey(s: SlackLogSignal) {
  const fingerprint = [s.action, s.category, s.error_message || s.message, s.platform, s.app_version,
    // Two routes can fail with the same error class; one must not hide the other.
    ...(isRouteFailure(s) ? [s.message] : [])]
    .map((value) => String(value ?? "")).join("\u0000");
  return `critical::${crypto.createHash("sha256").update(fingerprint).digest("hex")}`;
}

function isCritical(s: SlackLogSignal) {
  const level = String(s.level || "").toLowerCase();
  if (level !== "error") return false;

  if (isRouteFailure(s) || isProcessCrash(s)) return true;

  const action = String(s.action || "");
  if (/^AUDIO_/i.test(action)) return true;
  if (/MESSAGE_RENDER_ERROR/i.test(action)) return true;
  if (/UNCAUGHT_ERROR|UNHANDLED_REJECTION/i.test(action)) return true;

  const category = String(s.category || "");
  if (/graphql|network|chat|audio/i.test(category)) return true;

  return false;
}

async function claimSlackAlert(dedupeKey: string): Promise<string | null> {
  const { rows } = await query<{ last_sent_at: string }>(
    `INSERT INTO slack_alert_dedupe(dedupe_key, last_sent_at)
     VALUES ($1, now())
     ON CONFLICT (dedupe_key)
     DO UPDATE SET last_sent_at = EXCLUDED.last_sent_at
       WHERE slack_alert_dedupe.last_sent_at < now() - interval '10 minutes'
     RETURNING last_sent_at::text AS last_sent_at`,
    [dedupeKey]
  );
  return rows[0]?.last_sent_at ?? null;
}

async function releaseSlackAlert(dedupeKey: string, claimedAt: string) {
  await query(
    `DELETE FROM slack_alert_dedupe WHERE dedupe_key = $1 AND last_sent_at = $2::timestamptz`,
    [dedupeKey, claimedAt]
  );
}

export function slackWebhook(): string {
  return (process.env.SLACK_WEBHOOK_URL || "").trim();
}

/** Sends at most once per key in ten minutes; a failed delivery gives the claim back and throws. */
export async function sendSlackAlertOnce(dedupeKey: string, title: string, lines: string[]): Promise<void> {
  const webhook = slackWebhook();
  if (!webhook) return;
  const claimedAt = await claimSlackAlert(dedupeKey);
  if (!claimedAt) return;
  try {
    const response = await fetch(webhook, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: title,
        blocks: [{ type: "section", text: { type: "mrkdwn", text: `*${title}*\n${lines.join("\n")}` } }],
      }),
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) throw new Error(`Slack webhook returned HTTP ${response.status}`);
  } catch (error) {
    await releaseSlackAlert(dedupeKey, claimedAt);
    throw error;
  }
}

/** The production build strips console calls, so a silent alert channel must say so on stderr. */
export function reportAlertFailure(error: unknown): void {
  writeFaultLine("alert.failed", { error: errorEvidenceLabel(safeErrorEvidence(error)) });
}

export async function maybeAlertSlackForLog(signal: SlackLogSignal) {
  try {
    if (!slackWebhook()) return;
    if (!isCritical(signal)) return;

    // Threshold: only alert if repeated in last 10 minutes (a crashed process alerts at once).
    const action = (signal.action || "").trim() || null;
    const category = (signal.category || "").trim();
    const diagnostic = signal.error_message || signal.message || "";
    const platform = (signal.platform || "").trim() || null;
    const appVersion = (signal.app_version || "").trim() || null;

    const { rows } = await query<{ count: number }>(
      `SELECT COUNT(*)::int AS count
         FROM system_logs
        WHERE level = 'error'
          AND category = $1
          AND COALESCE(NULLIF(error_message, ''), message) = $2
          AND ($3::text IS NULL OR (action = $3 OR meta->>'action' = $3))
          AND ($4::text IS NULL OR (platform = $4 OR meta->>'platform' = $4))
          AND ($5::text IS NULL OR (app_version = $5 OR meta->>'appVersion' = $5))
          AND ($6::text IS NULL OR message = $6)
          AND created_at > (now() - interval '10 minutes')`,
      [category, diagnostic, action, platform, appVersion, isRouteFailure(signal) ? signal.message || "" : null]
    );

    const count = rows?.[0]?.count ?? 0;
    if (count < (isProcessCrash(signal) ? 1 : 3)) return;

    const env = process.env.NODE_ENV || "unknown";
    const title = `CRITICAL: ${action || signal.category || "error"} (${platform || "unknown"} v${appVersion || "?"})`;

    // Slack is outside the permission checks, so it gets no error text, person, session or
    // request id. Route and process messages are ours and only name what failed.
    const named = isRouteFailure(signal) || isProcessCrash(signal);
    await sendSlackAlertOnce(buildDedupeKey(signal), title, [
      `*Env:* ${env}`,
      `*Action:* ${action || "-"}`,
      `*Category:* ${signal.category || "-"}`,
      ...(named ? [`*Message:* ${(signal.message || "").slice(0, 600) || "-"}`] : []),
      "*Error:* see /admin/logs",
      `*Count (10m):* ${count}`,
    ]);
  } catch (error) {
    reportAlertFailure(error);
  }
}
