import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import * as lineBotIdentity from "../../apps/web/lib/bms/lineBotIdentity.ts";
import { isBmsLineOfficialAccount } from "../../apps/web/lib/bms/lineOfficialAccount.ts";
import { facebookAssistantMode } from "../../apps/web/lib/bms/facebookAssistantMode.ts";

const require = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const ts = require("typescript");

export function loadWithStubs(file: string, modules: Record<string, unknown>, fetchStub?: Function) {
  const source = readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports: Record<string, any> = {};
  new Function("require", "exports", "console", "fetch", compiled)(
    (name: string) => { assert.ok(name in modules, `Unexpected dependency: ${name}`); return modules[name]; },
    exports,
    { error() {}, warn() {} },
    fetchStub ?? (() => { throw new Error("Unexpected network request"); })
  );
  return exports;
}

export function webhookHarness(channel: "line" | "facebook" | "instagram", options: {
  claim?: Function;
  pipeline?: Function;
  deliver?: Function;
  fetch?: Function;
  signatureValid?: boolean;
  secret?: string | null;
  lineBotExtra?: Record<string, unknown>;
  botSync?: Function;
  profileSync?: Function;
  healthThrows?: boolean;
  inboundSaved?: boolean;
  /** Result of storing the inbound text before AI (3.13); null = the early save failed. */
  recordTurn?: Function;
} = {}) {
  const calls = { claims: [] as any[][], pipeline: [] as any[][], logs: [] as any[][], deliveryStatuses: [] as any[][],
    deliveries: [] as any[][], incidents: [] as any[], routeFailures: [] as any[][], health: [] as any[][], inbound: [] as any[][], releases: [] as any[][],
    turns: [] as any[][], stuckChecks: [] as any[][],
    profiles: 0, botSync: [] as any[][] };
  const verifiedExtra = { botBasicId: "@fake-shop", botInfoSyncedAt: new Date().toISOString(),
    botIdentityTokenHash: lineBotIdentity.lineBotTokenHash("FAKE-token") };
  const noop = async () => {};
  let queuedMetaEvents: any[] = [];
  const worker = loadWithStubs("apps/web/lib/bms/metaInboundJobs.ts", {
    "@/lib/db": { getClient: async () => ({ release() {}, query: async () => ({ rows: [], rowCount: 1 }) }) },
    "./tenant": { beginTenantTx: noop },
    "./facebookAssistantMode": { facebookAssistantMode },
    "./channels": { getChannel: async () => ({ active: true, access_token: "FAKE-token", external_account_id: "123456789012345" }) },
    "./facebookProfile": { syncFacebookUserProfile: async () => {
      calls.profiles++; return { ok: true, conversationIds: [] };
    }, syncFacebookPageProfile: async () => ({ ok: true }) },
    "./pipeline": { runPipeline: async (...args: any[]) => { calls.pipeline.push(args); return options.pipeline ? options.pipeline(...args) : { reply: `reply:${args[0]}` }; } },
    "./inbox": {
      logConversation: async (...args: any[]) => { calls.logs.push(args); return { outboundMessageId: `FAKE-out-${calls.logs.length}` }; },
      logInboundMessage: async (...args: any[]) => { calls.inbound.push(args); return options.inboundSaved === false ? null : "FAKE-conversation"; },
      notifyInboxConversationChanged() {},
      flagStuckInboundTurns: async () => 0,
      recordAiReplyDelivery: async (...args: any[]) => { calls.deliveryStatuses.push(args); },
      deliverToChannelTracked: async (...args: any[]) => {
        calls.deliveries.push(args);
        return { delivered: options.deliver ? await options.deliver(...args) : true, providerMessageIds: [] };
      },
      deliverToChannel: async (...args: any[]) => { calls.deliveries.push(args); return options.deliver ? options.deliver(...args) : true; },
    },
    "./customerAnswerEvidence": { fallbackEvidenceQuality: () => ({ outcome: "FAILURE" }) },
    "./channelHealth": { recordInboundEvent: noop },
    "./failureAlert": { reportBmsFailure: async (incident: any) => { calls.incidents.push(incident); } },
  });
  const processQueuedMetaEvents = async () => {
    let processed = 0;
    let deadLettered = 0;
    for (const event of queuedMetaEvents.splice(0)) {
      try {
        await worker.processMetaInboundJob({ id: event.eventId, tenantId: "FAKE-tenant", channel,
          eventId: event.eventId, externalAccountId: event.externalAccountId,
          customerRef: event.senderId, messageText: event.text, attachments: event.attachments,
          eventMeta: event.meta ?? {}, attempts: 1 });
        processed++;
      } catch {
        deadLettered++;
      }
    }
    return { processed, failed: 0, deadLettered };
  };
  const route = loadWithStubs(`apps/web/app/api/bms/${channel}/webhook/[tenantId]/route.ts`, {
    "next/server": { NextResponse: { json: (body: unknown, options?: { status: number }) => ({ body, status: options?.status ?? 200 }) } },
    "@/lib/bms/rateLimit": { rateLimit: async () => ({ ok: true }) }, "@/lib/bms/webhookRateLimit": { limitUnverifiedWebhook: async () => ({ ok: true }) },
    "@/lib/bms/webhookBody": {
      readBoundedWebhookText: async (req: { text: () => Promise<string> }) => ({ ok: true, text: await req.text() }),
      readBoundedBodyBytes: async (resp: { arrayBuffer: () => Promise<ArrayBuffer> }) =>
        ({ ok: true, bytes: new Uint8Array(await resp.arrayBuffer()) }),
    },
    "@/lib/bms/channels": { getChannel: async () => ({ active: true, channel_secret: options.secret === undefined ? "FAKE-secret" : options.secret, access_token: "FAKE-token", webhook_verify_token: "FAKE-verify-token-0123456789012345", external_account_id: "123456789012345", extra: options.lineBotExtra ?? verifiedExtra }) },
    "@/lib/bms/crypto": { verifyLineSignature: () => options.signatureValid !== false, verifyMetaSignature: () => options.signatureValid !== false },
    "@/lib/bms/inboundEvents": { claimInboundEvent: async (...args: any[]) => { calls.claims.push(args); return options.claim ? options.claim(...args) : true; },
      releaseUnprocessedInboundEvent: async (...args: any[]) => { calls.releases.push(args); } },
    "@/lib/bms/pipeline": { runPipeline: async (...args: any[]) => { calls.pipeline.push(args); return options.pipeline ? options.pipeline(...args) : { reply: `reply:${args[0]}` }; } },
    "@/lib/bms/customerAnswerEvidence": { fallbackEvidenceQuality: () => ({ outcome: "FAILURE", reasonCodes: ["PIPELINE_EXCEPTION"], successfulToolCalls: 0, failedToolCalls: 0 }) },
    "@/lib/bms/inbox": {
      logConversation: async (...args: any[]) => { calls.logs.push(args); return { outboundMessageId: `FAKE-out-${calls.logs.length}` }; },
      recordAiReplyDelivery: async (...args: any[]) => { calls.deliveryStatuses.push(args); },
      logInboundMessage: async (...args: any[]) => { calls.inbound.push(args); return options.inboundSaved === false ? null : "FAKE-conversation"; },
      notifyInboxConversationChanged() {},
      recordInboundTurn: async (...args: any[]) => { calls.turns.push(args); return options.recordTurn
        ? options.recordTurn(...args) : { conversationId: "FAKE-conversation", messageId: `FAKE-in-${calls.turns.length}` }; },
      flagStuckInboundTurns: async (...args: any[]) => { calls.stuckChecks.push(args); return 0; },
      deliverToChannel: async (...args: any[]) => { calls.deliveries.push(args); return options.deliver ? options.deliver(...args) : true; },
    },
    "@/lib/bms/channelHealth": {
      recordInboundEvent: async (...args: any[]) => { calls.health.push(args); },
      recordWebhookVerifyFailed: noop,
      recordOutboundSuccess: async () => { if (options.healthThrows) throw new Error("FAKE health write failed"); },
      recordOutboundError: async () => { if (options.healthThrows) throw new Error("FAKE health write failed"); },
      formatOutboundErrorDetail: () => "FAKE-delivery-error",
    },
    "@/lib/bms/failureAlert": { reportBmsFailure: async (incident: any) => { calls.incidents.push(incident); } },
    // Leave errors visible to assert.rejects; production wraps these in a non-200 response.
    "@/lib/log/routeError": { withRouteErrorLog: (_name: string, handler: unknown) => handler,
      reportRouteFailure: (...args: any[]) => { calls.routeFailures.push(args); } },
    "@/lib/bms/meta": { metaChallenge: () => null, metaEnvelopeMatches: () => true,
      parseMetaInboxSignals: () => [],
      parseMetaEvents: (body: any) => body.events.map((item: any) => ({ ...item, meta: item.meta ?? {}, externalAccountId: "123456789012345" })) },
    "@/lib/bms/metaInboxSignals": { applyMetaInboxSignals: async () => ({ echoes: 0, deliveries: 0, reads: 0 }) },
    "@/lib/bms/metaInboundJobs": {
      enqueueMetaInboundEvents: async (_tenantId: string, _channel: string, events: any[]) => {
        calls.claims.push([_tenantId, _channel, ...events]);
        const accepted = options.claim ? await options.claim(...events) : true;
        if (accepted) queuedMetaEvents.push(...events);
        return { accepted: accepted ? events.length : 0, duplicates: accepted ? 0 : events.length };
      },
      runMetaInboundBatch: processQueuedMetaEvents,
    },
    "@/lib/storage": {},
    "@/lib/bms/lineProfile": {
      syncLineUserProfile: async (...args: any[]) => {
        calls.profiles++;
        return options.profileSync ? options.profileSync(...args) : { ok: true, conversationIds: [] };
      },
      syncLineBotInfo: async (...args: any[]) => { calls.botSync.push(args); return options.botSync ? options.botSync(...args) : { ok: true, extra: verifiedExtra }; },
    },
    "@/lib/bms/lineOfficialAccount": { isBmsLineOfficialAccount },
    "@/lib/bms/lineBotIdentity": lineBotIdentity,
  }, async (...args: any[]) => {
    calls.deliveries.push(args);
    return options.fetch ? options.fetch(...args) : { ok: true };
  });
  const event = (text: string, id = "FAKE-event") => channel === "line"
    ? { type: "message", message: { id, type: "text", text }, replyToken: `FAKE-reply-${id}`, source: { userId: "FAKE-customer" } }
    : { text, eventId: id, externalAccountId: "123456789012345", senderId: "FAKE-customer", attachments: [] };
  const post = (events = [event("hello")], readBody = async () => JSON.stringify({ events })) => route.POST(
    { headers: new Headers(), text: readBody }, { params: { tenantId: "FAKE-tenant" } }
  );
  return { calls, event, post };
}
