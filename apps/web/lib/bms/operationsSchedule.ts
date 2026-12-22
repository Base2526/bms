import "server-only";

import { readFile } from "node:fs/promises";
import path from "node:path";
import schedulerJobs from "../../scheduler/jobs.json";

export type OperationKind = "GitHub Action" | "Cron Endpoint";
export type OperationStatus = "Scheduled" | "Ready but unscheduled";

export type OperationScheduleRow = {
  key: string;
  name: string;
  kind: OperationKind;
  status: OperationStatus;
  when: string;
  trigger: string;
  purpose: string;
  evidence: string;
  sourcePath: string;
  docsPath?: string;
  aiView?: {
    input: string[];
    safeguards: string[];
    outcome: string[];
  };
};

type OperationDefinition = {
  key: string;
  name: string;
  kind: OperationKind;
  sourcePath: string;
  docsPath?: string;
  triggerHint?: string;
  purposeFallback: string;
  whenFallback: string;
  statusFallback: OperationStatus;
  triggerFallback: string;
  evidenceFallback: string;
};

const DEFINITIONS: OperationDefinition[] = [
  {
    key: "operation-checklists", name: "Operations Checklist Scheduling", kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/operations/run/route.ts", docsPath: "docs/business/operation-checklists.md",
    triggerHint: "POST /api/bms/operations/run", purposeFallback: "Create versioned branch checklists with bounded, duplicate-safe catch-up.",
    whenFallback: "Every 15 minutes", statusFallback: "Scheduled", triggerFallback: "Selected Docker or GitHub scheduler",
    evidenceFallback: "Both scheduler manifests include operation-checklists; inspect job history to verify execution.",
  },
  {
    key: "ai-answer-evidence-retention",
    name: "AI Answer Evidence Retention",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/ai/evidence/purge-expired/route.ts",
    docsPath: "docs/ai/quality.md",
    triggerHint: "POST /api/bms/ai/evidence/purge-expired",
    purposeFallback: "Expire safe tool snapshots after 90 days and delete evidence headers after 180 days.",
    whenFallback: "Cloud daily; Retail Local every six hours after startup",
    statusFallback: "Scheduled",
    triggerFallback: "Authenticated paginated retention worker",
    evidenceFallback: "bms-cron.yml daily retention matrix entry; Retail Local server.mjs startup timer.",
  },
  {
    key: "realtime-outbox-dispatch",
    name: "Realtime Outbox Dispatch",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/realtime/dispatch/route.ts",
    docsPath: "docs/architecture/mobile-graphql-ws-realtime.md",
    triggerHint: "POST /api/bms/realtime/dispatch",
    purposeFallback: "Claim committed invalidation events safely across instances and publish them to Redis.",
    whenFallback: "Continuous worker recommended; cron endpoint is recovery/manual trigger only",
    statusFallback: "Ready but unscheduled",
    triggerFallback: "POST /api/bms/realtime/dispatch",
    evidenceFallback: "Dispatcher endpoint exists; a continuous production worker has not been deployed yet.",
  },
  {
    key: "daily-log-triage",
    name: "Daily Log Triage",
    kind: "GitHub Action",
    sourcePath: ".github/workflows/daily-log-triage.yml",
    docsPath: "docs/architecture/system.md",
    purposeFallback:
      "Collect recent errors, redact sensitive data, ask AI to analyze them, then open a draft PR.",
    whenFallback: "Every day at 22:00 UTC",
    statusFallback: "Scheduled",
    triggerFallback: "GitHub Actions schedule + manual run",
    evidenceFallback: "Configured as cron 0 22 * * * with workflow_dispatch enabled.",
  },
  {
    key: "support-diagnostics-retention",
    name: "Support Diagnostics Retention",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/support-diagnostics/purge-expired/route.ts",
    docsPath: "docs/business/support-diagnostics.md",
    triggerHint: "POST /api/bms/support-diagnostics/purge-expired",
    purposeFallback: "Physically delete expired private diagnostic bundles and soft-delete their file records.",
    whenFallback: "Daily",
    statusFallback: "Scheduled",
    triggerFallback: "POST /api/bms/support-diagnostics/purge-expired",
    evidenceFallback: "Both scheduler manifests include this job; inspect run history to verify execution.",
  },
  {
    key: "release-expired",
    name: "Release Expired Orders",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/orders/release-expired/route.ts",
    docsPath: "docs/architecture/api.md",
    triggerHint: "POST /api/bms/orders/release-expired?minutes=30",
    purposeFallback: "Cancel stale RESERVED orders and return reserved stock.",
    whenFallback: "Every 15 minutes",
    statusFallback: "Scheduled",
    triggerFallback: "POST /api/bms/orders/release-expired?minutes=30",
    evidenceFallback: "Both scheduler manifests include this job; inspect run history to verify execution.",
  },
  {
    key: "menu-availability-reset",
    name: "Restaurant Menu Availability Reset",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/menu-availability/reset/route.ts",
    docsPath: "docs/business/pos.md",
    triggerHint: "POST /api/bms/menu-availability/reset",
    purposeFallback: "Reopen branch-scoped menus whose tenant-local service-day reset time has arrived.",
    whenFallback: "Every 15 minutes",
    statusFallback: "Scheduled",
    triggerFallback: "GitHub Actions frequent schedule",
    evidenceFallback: "Called by the frequent matrix in .github/workflows/bms-cron.yml.",
  },
  {
    key: "delivery-events-process",
    name: "Delivery Webhook Inbox",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/delivery/events/process/route.ts",
    docsPath: "docs/integrations/delivery-platforms.md",
    triggerHint: "POST /api/bms/delivery/events/process",
    purposeFallback: "Claim verified provider events, normalize them and create tenant-scoped orders atomically.",
    whenFallback: "Continuous worker recommended; 15-minute recovery schedule configured",
    statusFallback: "Scheduled",
    triggerFallback: "Continuous worker + GitHub Actions recovery schedule",
    evidenceFallback: "Called by the frequent matrix; the durable inbox remains safe across overlapping workers.",
  },
  {
    key: "meta-inbound-process",
    name: "Meta Messenger Inbound Recovery",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/meta/inbound/process/route.ts",
    docsPath: "docs/integrations/facebook-messenger.md",
    triggerHint: "POST /api/bms/meta/inbound/process",
    purposeFallback: "Recover verified Facebook/Instagram messages that were durably queued but not completed in the webhook request.",
    whenFallback: "Immediate processing in the webhook; 15-minute recovery schedule configured",
    statusFallback: "Scheduled",
    triggerFallback: "Webhook worker + GitHub Actions recovery schedule",
    evidenceFallback: "Called by the frequent matrix; retries claim tenant-scoped rows with a crash-recoverable lease and profile writes remain tenant-scoped.",
  },
  {
    key: "channel-profile-sync",
    name: "Channel Profile Cache Refresh",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/channels/sync-profiles/route.ts",
    docsPath: "docs/integrations/line.md",
    triggerHint: "POST /api/bms/channels/sync-profiles",
    purposeFallback: "Refresh bounded batches of cached LINE customer/OA and Facebook customer/Page display profiles.",
    whenFallback: "Every 15 minutes",
    statusFallback: "Scheduled",
    triggerFallback: "GitHub Actions frequent schedule",
    evidenceFallback: "Called by the frequent matrix; cache writes remain tenant-scoped and provider failures are retried with backoff.",
  },
  {
    key: "delivery-commands-process",
    name: "Delivery Command Outbox",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/delivery/commands/process/route.ts",
    docsPath: "docs/integrations/delivery-platforms.md",
    triggerHint: "POST /api/bms/delivery/commands/process",
    purposeFallback: "Send committed delivery commands with bounded retries and explicit manual-action states.",
    whenFallback: "Continuous worker recommended; 15-minute recovery schedule configured",
    statusFallback: "Scheduled",
    triggerFallback: "Continuous worker + GitHub Actions recovery schedule",
    evidenceFallback: "Called by the frequent matrix; external API calls run after the business transaction commits.",
  },
  {
    key: "delivery-intake-auto-resume",
    name: "Delivery Timed Pause Resume",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/delivery/intake/auto-resume/route.ts",
    docsPath: "docs/integrations/delivery-platforms.md",
    triggerHint: "POST /api/bms/delivery/intake/auto-resume",
    purposeFallback: "Resume expired branch/provider pauses with compare-and-set protection and provider sync tracking.",
    whenFallback: "Every 15 minutes",
    statusFallback: "Scheduled",
    triggerFallback: "GitHub Actions frequent schedule",
    evidenceFallback: "Called by the frequent matrix in .github/workflows/bms-cron.yml.",
  },
  {
    key: "delivery-scheduled-preparation",
    name: "Scheduled Delivery Preparation",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/delivery/scheduled-preparation/route.ts",
    docsPath: "docs/integrations/delivery-platforms.md",
    triggerHint: "POST /api/bms/delivery/scheduled-preparation",
    purposeFallback: "Create kitchen tickets only when an accepted scheduled provider order reaches its configured preparation time.",
    whenFallback: "Every 15 minutes (continuous worker recommended for tighter timing)",
    statusFallback: "Scheduled",
    triggerFallback: "GitHub Actions frequent schedule",
    evidenceFallback: "Called by the frequent matrix with a leased multi-instance-safe claim.",
  },
  {
    key: "delivery-acceptance-timeout",
    name: "Delivery Acceptance Timeout",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/delivery/acceptance-timeout/route.ts",
    docsPath: "docs/integrations/delivery-platforms.md",
    triggerHint: "POST /api/bms/delivery/acceptance-timeout",
    purposeFallback: "Block late acceptance and surface an audited manual-action incident without guessing provider reject/refund semantics.",
    whenFallback: "Every 15 minutes (continuous worker recommended for provider SLA timing)",
    statusFallback: "Scheduled",
    triggerFallback: "GitHub Actions frequent schedule",
    evidenceFallback: "Called by the frequent matrix with a leased multi-instance-safe claim.",
  },
  {
    key: "board-game-reservation-expiry",
    name: "Board-game Reservation Expiry",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/board-game/reservations/expire/route.ts",
    docsPath: "docs/business/board-game-cafe.md",
    triggerHint: "POST /api/bms/board-game/reservations/expire",
    purposeFallback: "Mark confirmed reservations as no-show after the six-hour arrival window.",
    whenFallback: "Every 15 minutes",
    statusFallback: "Scheduled",
    triggerFallback: "GitHub Actions frequent schedule",
    evidenceFallback: "Called by the frequent matrix in .github/workflows/bms-cron.yml.",
  },
  {
    key: "board-game-reservation-reminders",
    name: "Board-game Reservation Reminders",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/board-game/reservations/remind/route.ts",
    docsPath: "docs/business/board-game-cafe.md",
    triggerHint: "POST /api/bms/board-game/reservations/remind",
    purposeFallback: "Remind customers of confirmed board-game reservations before arrival.",
    whenFallback: "Every 15 minutes",
    statusFallback: "Scheduled",
    triggerFallback: "Selected Docker or GitHub scheduler",
    evidenceFallback: "Both scheduler manifests include this job; inspect run history to verify execution.",
  },
  {
    key: "ai-request-history-retention",
    name: "AI Request History Retention",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/ai/history/purge-expired/route.ts",
    docsPath: "docs/ai/quality.md",
    triggerHint: "POST /api/bms/ai/history/purge-expired",
    purposeFallback: "Delete AI request history after its retention period.",
    whenFallback: "Daily",
    statusFallback: "Scheduled",
    triggerFallback: "Authenticated paginated retention worker",
    evidenceFallback: "Both scheduler manifests include this job; inspect run history to verify execution.",
  },
  {
    key: "pharmacy-expire-stale",
    name: "Pharmacy Stale Case Expiry",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/pharmacy/assessments/expire-stale/route.ts",
    docsPath: "apps/web/lib/bms/pharmacy/README.md",
    triggerHint: "POST /api/bms/pharmacy/assessments/expire-stale",
    purposeFallback: "Close pharmacy cases left open past their expiry. Does nothing while pharmacy intake is disabled.",
    whenFallback: "Daily",
    statusFallback: "Scheduled",
    triggerFallback: "Selected Docker or GitHub scheduler",
    evidenceFallback: "Both scheduler manifests include this job; it records no run while PHARMACY_INTAKE_ENABLED is false.",
  },
  {
    key: "board-game-pass-renewals",
    name: "Board-game Pass Renewals",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/board-game/pass-renewals/run/route.ts",
    docsPath: "docs/business/board-game-cafe.md",
    triggerHint: "POST /api/bms/board-game/pass-renewals/run",
    purposeFallback: "Renew due member passes atomically from customer-bound store credit.",
    whenFallback: "Every 15 minutes",
    statusFallback: "Scheduled",
    triggerFallback: "GitHub Actions frequent schedule",
    evidenceFallback: "Called by the frequent matrix in .github/workflows/bms-cron.yml.",
  },
  {
    key: "loyalty-maintenance",
    name: "Loyalty Maintenance",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/loyalty/maintenance/route.ts",
    docsPath: "docs/business/pos.md",
    triggerHint: "POST /api/bms/loyalty/maintenance",
    purposeFallback:
      "Expire overdue loyalty points (FIFO) and re-evaluate membership tiers for every shop with the program enabled.",
    whenFallback: "Daily",
    statusFallback: "Scheduled",
    triggerFallback: "POST /api/bms/loyalty/maintenance",
    evidenceFallback: "Both scheduler manifests include this job; inspect run history to verify execution.",
  },
  {
    key: "channel-health",
    name: "Channel Health Check",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/channels/check-health/route.ts",
    docsPath: "docs/architecture/system.md",
    triggerHint: "POST /api/bms/channels/check-health",
    purposeFallback: "Detect channels with no inbound events for too long and flag them for ops.",
    whenFallback: "Daily",
    statusFallback: "Scheduled",
    triggerFallback: "POST /api/bms/channels/check-health",
    evidenceFallback: "Both scheduler manifests include this job; inspect run history to verify execution.",
  },
  {
    key: "ai-health",
    name: "AI Provider Health Check",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/ai/check-health/route.ts",
    docsPath: "docs/architecture/system.md",
    triggerHint: "POST /api/bms/ai/check-health",
    purposeFallback: "Run real provider checks and update shared AI health status.",
    whenFallback: "Daily",
    statusFallback: "Scheduled",
    triggerFallback: "POST /api/bms/ai/check-health",
    evidenceFallback: "Both scheduler manifests include this job; inspect run history to verify execution.",
  },
  {
    key: "report-digest",
    name: "Sales Digest Delivery",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/reports/send-digest/route.ts",
    docsPath: "docs/ui/dashboard.md",
    triggerHint: "POST /api/bms/reports/send-digest",
    purposeFallback:
      "Send daily, weekly, and monthly digest reports when each shop schedule matches the current hour.",
    whenFallback: "Hourly",
    statusFallback: "Scheduled",
    triggerFallback: "POST /api/bms/reports/send-digest",
    evidenceFallback: "Docker and GitHub scheduler manifests dispatch this job hourly; inspect run history for actual sends.",
  },
  {
    key: "etax",
    name: "e-Tax Submission Queue",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/jobs/etax/route.ts",
    docsPath: "docs/architecture/system.md",
    triggerHint: "POST /api/bms/jobs/etax",
    purposeFallback: "Process opt-in e-Tax submissions when a verified signing and submission provider is configured.",
    whenFallback: "Manual until provider certification",
    statusFallback: "Ready but unscheduled",
    triggerFallback: "POST /api/bms/jobs/etax",
    evidenceFallback: "ETAX_ENABLED is off by default; no verified live submission provider is configured.",
  },
  {
    key: "inventory-intelligence-maintenance",
    name: "Inventory Forecast Evaluation",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/inventory-intelligence/maintain/route.ts",
    docsPath: "docs/business/inventory.md",
    triggerHint: "POST /api/bms/inventory-intelligence/maintain",
    purposeFallback: "Evaluate matured branch forecasts against verified demand and record the next bounded snapshot.",
    whenFallback: "Daily",
    statusFallback: "Scheduled",
    triggerFallback: "POST /api/bms/inventory-intelligence/maintain",
    evidenceFallback: "Forecast evidence is advisory and never moves stock or creates a purchase order.",
  },
  {
    key: "tax-request-email",
    name: "Tax Invoice Email Delivery",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/tax-invoice-requests/send-pending/route.ts",
    docsPath: "docs/business/pos.md",
    triggerHint: "POST /api/bms/tax-invoice-requests/send-pending",
    purposeFallback: "Deliver confirmed tax invoice copies from the durable email queue.",
    whenFallback: "After confirmation, with recovery every 15 minutes",
    statusFallback: "Scheduled",
    triggerFallback: "POST /api/bms/tax-invoice-requests/send-pending",
    evidenceFallback: "Interrupted provider attempts require reviewed manual retry.",
  },
  {
    key: "followups",
    name: "Follow-up Automation Run",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/followups/run/route.ts",
    docsPath: "docs/business/crm.md",
    triggerHint: "POST /api/bms/followups/run",
    purposeFallback:
      "Schedule new follow-up jobs for idle conversations, then process due jobs and record the outcomes.",
    whenFallback: "Every 15 minutes",
    statusFallback: "Scheduled",
    triggerFallback: "POST /api/bms/followups/run",
    evidenceFallback: "Both scheduler manifests include this job; inspect run history to verify execution.",
  },
  {
    key: "carrier-tracking-sync",
    name: "Carrier Tracking Sync",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/shipping/sync-carriers/route.ts",
    docsPath: "docs/architecture/api.md",
    triggerHint: "POST /api/bms/shipping/sync-carriers",
    purposeFallback: "Refresh active Flash/Kerry shipment statuses from configured carrier adapters.",
    whenFallback: "Every 15 minutes",
    statusFallback: "Scheduled",
    triggerFallback: "POST /api/bms/shipping/sync-carriers",
    evidenceFallback: "Both scheduler manifests include this job; inspect run history to verify execution.",
  },
];

async function readSourceIfAvailable(sourcePath: string) {
  const candidates = new Set([
    path.join(process.cwd(), sourcePath),
    path.join(process.cwd(), sourcePath.replace(/^apps\/web\//, "")),
    path.resolve(process.cwd(), "..", sourcePath),
    path.resolve(process.cwd(), "../..", sourcePath),
    path.resolve(process.cwd(), "../../..", sourcePath),
  ]);

  for (const candidate of candidates) {
    try {
      return await readFile(candidate, "utf8");
    } catch {
      // Try next candidate.
    }
  }
  return null;
}

function cleanCommentLine(line: string) {
  return line
    .replace(/^\s*\/\/\s?/, "")
    .replace(/^\s*#\s?/, "")
    .trim();
}

function extractTopCommentLines(content: string) {
  return content
    .split("\n")
    .slice(0, 18)
    .map(cleanCommentLine)
    .filter(Boolean)
    .filter((line) => !/^=+$/.test(line) && !/^-+$/.test(line));
}

function inferPurposeFromComments(lines: string[], fallback: string) {
  const candidate = lines.find(
    (line) =>
      !line.startsWith("curl ") &&
      !line.startsWith("-H ") &&
      !line.startsWith("ป้องกันด้วย header") &&
      !line.startsWith("ตั้ง cron") &&
      !line.startsWith("ยังไม่ได้ตั้ง cron") &&
      !line.startsWith("Different from") &&
      !line.startsWith("ต่างจาก") &&
      !line.startsWith("Jobs") &&
      !line.startsWith("ENV:")
  );
  return candidate || fallback;
}

function cronToText(cron: string) {
  if (cron === "0 22 * * *") return "Every day at 22:00 UTC";
  return cron;
}

function inferWhenFromComments(lines: string[], fallback: string) {
  const scheduled = lines.find((line) => line.includes("cron:"));
  if (scheduled) {
    const cron = scheduled.match(/cron:\s*"([^"]+)"/)?.[1];
    return cron ? cronToText(cron) : scheduled;
  }

  const recommendation = lines.find(
    (line) =>
      line.startsWith("ตั้ง cron") ||
      line.startsWith("Doesn't need to run") ||
      line.startsWith("ตั้ง cron ให้ยิง") ||
      line.startsWith("DeepSeek/Anthropic OCR/Qwen")
  );
  return recommendation || fallback;
}

async function buildWorkflowRow(def: OperationDefinition): Promise<OperationScheduleRow> {
  const source = await readSourceIfAvailable(def.sourcePath);
  if (!source) return buildFallbackRow(def);
  const lines = extractTopCommentLines(source);
  const cron = source.match(/cron:\s*"([^"]+)"/)?.[1];
  const hasManualRun = /workflow_dispatch:/m.test(source);
  const when = cron ? cronToText(cron) : def.whenFallback;
  const trigger = hasManualRun ? "GitHub Actions schedule + manual run" : "GitHub Actions schedule";

  return {
    key: def.key,
    name: def.name,
    kind: def.kind,
    status: cron ? "Scheduled" : "Ready but unscheduled",
    when,
    trigger,
    purpose: inferPurposeFromComments(lines, def.purposeFallback),
    evidence: cron
      ? `Cron ${cron} found in ${def.sourcePath}${hasManualRun ? " with workflow_dispatch enabled." : "."}`
      : `Workflow file exists at ${def.sourcePath}, but no schedule was found.`,
    sourcePath: def.sourcePath,
    docsPath: def.docsPath,
    aiView: def.key === "daily-log-triage" ? buildDailyLogTriageAiView(source) : undefined,
  };
}

async function buildRouteRow(def: OperationDefinition): Promise<OperationScheduleRow> {
  const source = await readSourceIfAvailable(def.sourcePath);
  if (!source) return buildFallbackRow(def);
  const workflow = await readSourceIfAvailable(".github/workflows/bms-cron.yml");
  const lines = extractTopCommentLines(source);
  const when = inferWhenFromComments(lines, def.whenFallback);
  const unauthorizedGuard = source.includes("x-cron-secret");
  const trigger =
    def.triggerHint ||
    source.match(/POST\s+(\/api\/[^\s—]+)/)?.[1] ||
    def.sourcePath;
  const routePath = trigger.replace(/^POST\s+/, "");
  const localJob = schedulerJobs.find((job) => job.path.split("?")[0] === routePath.split("?")[0]);
  const scheduled = Boolean(localJob || workflow?.includes(`path: ${routePath}`));

  return {
    key: def.key,
    name: def.name,
    kind: def.kind,
    status: scheduled ? "Scheduled" : "Ready but unscheduled",
    when: localJob ? schedulerWhen(localJob.group) : when,
    trigger,
    purpose: inferPurposeFromComments(lines, def.purposeFallback),
    evidence: localJob ? SCHEDULER_EVIDENCE : scheduled
      ? `${def.sourcePath} exposes the cron entrypoint and .github/workflows/bms-cron.yml calls it${unauthorizedGuard ? " with x-cron-secret" : ""}.`
      : `${def.sourcePath} exposes the cron entrypoint${unauthorizedGuard ? " and checks x-cron-secret" : ""}; no repo-level scheduler was found for it.`,
    sourcePath: def.sourcePath,
    docsPath: def.docsPath,
  };
}

const SCHEDULER_EVIDENCE = "Configured in apps/web/scheduler/jobs.json. Enable the Docker scheduler profile OR set GitHub BMS_CRON_RUNNER=github. Configuration is not proof of execution; check run history.";
function schedulerWhen(group: string): string {
  if (group === "daily") return "Daily at 20:00 UTC (03:00 Asia/Bangkok)";
  return group === "hourly" ? "Hourly, on the hour (UTC)" : "Every 15 minutes (UTC)";
}

function buildFallbackRow(def: OperationDefinition): OperationScheduleRow {
  const routePath = def.triggerHint?.replace(/^POST\s+/, "").split("?")[0];
  const localJob = schedulerJobs.find((job) => job.path.split("?")[0] === routePath);
  return {
    key: def.key,
    name: def.name,
    kind: def.kind,
    status: localJob ? "Scheduled" : def.statusFallback,
    when: localJob ? schedulerWhen(localJob.group) : def.whenFallback,
    trigger: def.triggerFallback,
    purpose: def.purposeFallback,
    evidence: localJob ? SCHEDULER_EVIDENCE : `${def.evidenceFallback} Source inspection is unavailable in this deployment; showing the verified operations registry.`,
    sourcePath: def.sourcePath,
    docsPath: def.docsPath,
    aiView: def.key === "daily-log-triage" ? buildDailyLogTriageAiFallback() : undefined,
  };
}

function buildDailyLogTriageAiView(source: string): NonNullable<OperationScheduleRow["aiView"]> {
  const windowHours = source.match(/LOG_WINDOW_HOURS:\s*"(\d+)"/)?.[1] || "24";
  const maxGroups = source.match(/LOG_MAX_GROUPS:\s*"(\d+)"/)?.[1] || "30";
  const promptTarget = source.includes("อ่านไฟล์ `bms-log-report.md`")
    ? "`bms-log-report.md`"
    : "redacted log report";

  return {
    input: [
      `AI reads ${promptTarget}, not raw database rows directly.`,
      `The report contains error groups from the last ${windowHours} hours, capped at ${maxGroups} groups.`,
      "Each group includes category, redacted message, count, latest timestamp, optional route, and up to 20 stack lines.",
    ],
    safeguards: [
      "Collector redacts email, phone, bearer token, API key, encrypted blobs, long hex strings, and IPv4 addresses before export.",
      "Workflow allows only limited tools for AI: read/edit code, git/gh, typecheck, and npm.",
      "Prompt forbids touching migrations, secrets, env, or broad config changes, and requires minimal high-confidence fixes only.",
    ],
    outcome: [
      "If errors exist, AI analyzes the report and opens a draft PR for human review.",
      "If no confident fix is available, the draft PR should contain analysis only instead of risky code changes.",
      "Nothing auto-merges or auto-deploys from this workflow.",
    ],
  };
}

function buildDailyLogTriageAiFallback(): NonNullable<OperationScheduleRow["aiView"]> {
  return {
    input: [
      "AI receives a redacted `bms-log-report.md` summary instead of raw logs.",
      "That report is built from recent grouped errors with counts, timestamps, route hints, and stack samples.",
      "The verified registry says the workflow uses a 24-hour log window before sending the report to AI.",
    ],
    safeguards: [
      "Sensitive values are redacted before the report leaves the collector step.",
      "The workflow is constrained to code-editing and verification tools only.",
      "The process is draft-PR only, so a human must review before merge.",
    ],
    outcome: [
      "Expected output is a draft PR with analysis and, only when confidence is high, a minimal patch proposal.",
      "If no safe fix is found, the report should still be surfaced for human review without forced code changes.",
      "Automatic deploy is intentionally excluded.",
    ],
  };
}

export async function listOperationSchedules(): Promise<OperationScheduleRow[]> {
  return Promise.all(
    DEFINITIONS.map((def) =>
      def.kind === "GitHub Action" ? buildWorkflowRow(def) : buildRouteRow(def)
    )
  );
}
