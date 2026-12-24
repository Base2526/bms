import "server-only";

import schedulerJobs from "../../scheduler/jobs.json";

export type OperationKind = "GitHub Action" | "Cron Endpoint";
export type OperationStatus = "Scheduled" | "Ready but unscheduled";

type OperationDefinition = {
  key: string;
  name: string;
  kind: OperationKind;
  sourcePath: string;
  docsPath?: string;
  triggerHint?: string;
  status: OperationStatus;
};

/**
 * One row of /admin/operations-schedule. The page shows its own language, so a row carries keys of
 * the `admin_operations_schedule` dictionary, never a sentence. A new job needs `purpose_<key>` in
 * th and en; `scheduled-jobs-coverage-contract` fails without it.
 */
export type OperationScheduleRow = OperationDefinition & {
  purposeKey: string;
  whenKey: string;
  evidenceKey: string;
  hasAiView: boolean;
};

const DEFINITIONS: OperationDefinition[] = [
  {
    key: "operation-checklists", name: "Operations Checklist Scheduling", kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/operations/run/route.ts", docsPath: "docs/business/operation-checklists.md",
    triggerHint: "POST /api/bms/operations/run", status: "Scheduled",
  },
  {
    key: "ai-answer-evidence-retention",
    name: "AI Answer Evidence Retention",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/ai/evidence/purge-expired/route.ts",
    docsPath: "docs/ai/quality.md",
    triggerHint: "POST /api/bms/ai/evidence/purge-expired",
    status: "Scheduled",
  },
  {
    key: "realtime-outbox-dispatch",
    name: "Realtime Outbox Dispatch",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/realtime/dispatch/route.ts",
    docsPath: "docs/architecture/mobile-graphql-ws-realtime.md",
    triggerHint: "POST /api/bms/realtime/dispatch",
    status: "Ready but unscheduled",
  },
  {
    key: "daily-log-triage",
    name: "Daily Log Triage",
    kind: "GitHub Action",
    sourcePath: ".github/workflows/daily-log-triage.yml",
    docsPath: "docs/architecture/system.md",
    status: "Scheduled",
  },
  {
    key: "support-diagnostics-retention",
    name: "Support Diagnostics Retention",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/support-diagnostics/purge-expired/route.ts",
    docsPath: "docs/business/support-diagnostics.md",
    triggerHint: "POST /api/bms/support-diagnostics/purge-expired",
    status: "Scheduled",
  },
  {
    key: "log-retention",
    name: "Log Retention",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/log-retention/purge-expired/route.ts",
    docsPath: "docs/architecture/logging-and-triage.md",
    triggerHint: "POST /api/bms/log-retention/purge-expired",
    status: "Scheduled",
  },
  {
    key: "release-expired",
    name: "Release Expired Orders",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/orders/release-expired/route.ts",
    docsPath: "docs/architecture/api.md",
    triggerHint: "POST /api/bms/orders/release-expired?minutes=30",
    status: "Scheduled",
  },
  {
    key: "menu-availability-reset",
    name: "Restaurant Menu Availability Reset",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/menu-availability/reset/route.ts",
    docsPath: "docs/business/pos.md",
    triggerHint: "POST /api/bms/menu-availability/reset",
    status: "Scheduled",
  },
  {
    key: "delivery-events-process",
    name: "Delivery Webhook Inbox",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/delivery/events/process/route.ts",
    docsPath: "docs/integrations/delivery-platforms.md",
    triggerHint: "POST /api/bms/delivery/events/process",
    status: "Scheduled",
  },
  {
    key: "meta-inbound-process",
    name: "Meta Messenger Inbound Recovery",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/meta/inbound/process/route.ts",
    docsPath: "docs/integrations/facebook-messenger.md",
    triggerHint: "POST /api/bms/meta/inbound/process",
    status: "Scheduled",
  },
  {
    key: "channel-profile-sync",
    name: "Channel Profile Cache Refresh",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/channels/sync-profiles/route.ts",
    docsPath: "docs/integrations/line.md",
    triggerHint: "POST /api/bms/channels/sync-profiles",
    status: "Scheduled",
  },
  {
    key: "delivery-commands-process",
    name: "Delivery Command Outbox",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/delivery/commands/process/route.ts",
    docsPath: "docs/integrations/delivery-platforms.md",
    triggerHint: "POST /api/bms/delivery/commands/process",
    status: "Scheduled",
  },
  {
    key: "delivery-intake-auto-resume",
    name: "Delivery Timed Pause Resume",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/delivery/intake/auto-resume/route.ts",
    docsPath: "docs/integrations/delivery-platforms.md",
    triggerHint: "POST /api/bms/delivery/intake/auto-resume",
    status: "Scheduled",
  },
  {
    key: "delivery-scheduled-preparation",
    name: "Scheduled Delivery Preparation",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/delivery/scheduled-preparation/route.ts",
    docsPath: "docs/integrations/delivery-platforms.md",
    triggerHint: "POST /api/bms/delivery/scheduled-preparation",
    status: "Scheduled",
  },
  {
    key: "delivery-acceptance-timeout",
    name: "Delivery Acceptance Timeout",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/delivery/acceptance-timeout/route.ts",
    docsPath: "docs/integrations/delivery-platforms.md",
    triggerHint: "POST /api/bms/delivery/acceptance-timeout",
    status: "Scheduled",
  },
  {
    key: "board-game-reservation-expiry",
    name: "Board-game Reservation Expiry",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/board-game/reservations/expire/route.ts",
    docsPath: "docs/business/board-game-cafe.md",
    triggerHint: "POST /api/bms/board-game/reservations/expire",
    status: "Scheduled",
  },
  {
    key: "board-game-reservation-reminders",
    name: "Board-game Reservation Reminders",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/board-game/reservations/remind/route.ts",
    docsPath: "docs/business/board-game-cafe.md",
    triggerHint: "POST /api/bms/board-game/reservations/remind",
    status: "Scheduled",
  },
  {
    key: "ai-request-history-retention",
    name: "AI Request History Retention",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/ai/history/purge-expired/route.ts",
    docsPath: "docs/ai/quality.md",
    triggerHint: "POST /api/bms/ai/history/purge-expired",
    status: "Scheduled",
  },
  {
    key: "pharmacy-expire-stale",
    name: "Pharmacy Stale Case Expiry",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/pharmacy/assessments/expire-stale/route.ts",
    docsPath: "apps/web/lib/bms/pharmacy/README.md",
    triggerHint: "POST /api/bms/pharmacy/assessments/expire-stale",
    status: "Scheduled",
  },
  {
    key: "board-game-pass-renewals",
    name: "Board-game Pass Renewals",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/board-game/pass-renewals/run/route.ts",
    docsPath: "docs/business/board-game-cafe.md",
    triggerHint: "POST /api/bms/board-game/pass-renewals/run",
    status: "Scheduled",
  },
  {
    key: "loyalty-maintenance",
    name: "Loyalty Maintenance",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/loyalty/maintenance/route.ts",
    docsPath: "docs/business/pos.md",
    triggerHint: "POST /api/bms/loyalty/maintenance",
    status: "Scheduled",
  },
  {
    key: "channel-health",
    name: "Channel Health Check",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/channels/check-health/route.ts",
    docsPath: "docs/architecture/system.md",
    triggerHint: "POST /api/bms/channels/check-health",
    status: "Scheduled",
  },
  {
    key: "ai-health",
    name: "AI Provider Health Check",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/ai/check-health/route.ts",
    docsPath: "docs/architecture/system.md",
    triggerHint: "POST /api/bms/ai/check-health",
    status: "Scheduled",
  },
  {
    key: "report-digest",
    name: "Sales Digest Delivery",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/reports/send-digest/route.ts",
    docsPath: "docs/ui/dashboard.md",
    triggerHint: "POST /api/bms/reports/send-digest",
    status: "Scheduled",
  },
  {
    key: "etax",
    name: "e-Tax Submission Queue",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/jobs/etax/route.ts",
    docsPath: "docs/architecture/system.md",
    triggerHint: "POST /api/bms/jobs/etax",
    status: "Ready but unscheduled",
  },
  {
    key: "inventory-intelligence-maintenance",
    name: "Inventory Forecast Evaluation",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/inventory-intelligence/maintain/route.ts",
    docsPath: "docs/business/inventory.md",
    triggerHint: "POST /api/bms/inventory-intelligence/maintain",
    status: "Scheduled",
  },
  {
    key: "tax-request-email",
    name: "Tax Invoice Email Delivery",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/tax-invoice-requests/send-pending/route.ts",
    docsPath: "docs/business/pos.md",
    triggerHint: "POST /api/bms/tax-invoice-requests/send-pending",
    status: "Scheduled",
  },
  {
    key: "order-status-email",
    name: "Order Status Email Delivery",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/orders/status-emails/send-pending/route.ts",
    docsPath: "docs/business/order.md",
    triggerHint: "POST /api/bms/orders/status-emails/send-pending",
    status: "Scheduled",
  },
  {
    key: "followups",
    name: "Follow-up Automation Run",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/followups/run/route.ts",
    docsPath: "docs/business/crm.md",
    triggerHint: "POST /api/bms/followups/run",
    status: "Scheduled",
  },
  {
    key: "carrier-tracking-sync",
    name: "Carrier Tracking Sync",
    kind: "Cron Endpoint",
    sourcePath: "apps/web/app/api/bms/shipping/sync-carriers/route.ts",
    docsPath: "docs/architecture/api.md",
    triggerHint: "POST /api/bms/shipping/sync-carriers",
    status: "Scheduled",
  },
];

const PREFIX = "admin_operations_schedule";

export async function listOperationSchedules(): Promise<OperationScheduleRow[]> {
  return DEFINITIONS.map((definition) => {
    const id = definition.key.replaceAll("-", "_");
    const route = definition.triggerHint?.replace(/^POST\s+/, "").split("?")[0];
    const job = schedulerJobs.find((item) => item.path.split("?")[0] === route);
    // jobs.json is the evidence: a job missing there is not scheduled, whatever the row says.
    const status: OperationStatus = definition.kind === "GitHub Action" || job ? definition.status : "Ready but unscheduled";
    return {
      ...definition,
      status,
      purposeKey: `${PREFIX}.purpose_${id}`,
      whenKey: job ? `${PREFIX}.when_${job.group}` : `${PREFIX}.when_${id}`,
      evidenceKey: job ? `${PREFIX}.evidence_scheduler` : `${PREFIX}.evidence_${id}`,
      hasAiView: definition.key === "daily-log-triage",
    };
  });
}
