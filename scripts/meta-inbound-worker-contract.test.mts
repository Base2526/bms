import assert from "node:assert/strict";
import test from "node:test";
import { loadWithStubs } from "./testing/webhookHarness.mts";

const job = { id: "job-1", tenantId: "tenant-1", channel: "facebook", eventId: "mid-1",
  externalAccountId: "123456", customerRef: "998877", messageText: "hello", attachments: [], attempts: 2 };

function harness(options: { claimed?: number; active?: boolean; account?: string; expired?: boolean; mode?: string; profileThrows?: boolean; delivered?: boolean; uncertain?: boolean; partial?: boolean; statusWriteFails?: boolean; inboundSaved?: boolean; conversationSaved?: boolean } = {}) {
  const calls = { pipeline: 0, pipelineArgs: [] as any[][], sends: 0, profiles: 0, deliveryStatuses: [] as any[][],
    inbound: [] as any[][],
    profileNotifications: [] as any[][], stuckChecks: 0, incidents: [] as any[], sql: [] as string[] };
  const client = { release() {}, query: async (sql: string, args: any[]) => {
    calls.sql.push(sql);
    if (sql.includes("SET effects_started_at=now()")) {
      assert.equal(args[2], job.attempts);
      assert.match(sql, /attempts=\$3/);
      assert.match(sql, /lease_until>now\(\)/);
      assert.match(sql, /effects_started_at IS NULL/);
      return { rows: [], rowCount: options.claimed ?? 1 };
    }
    return { rows: [], rowCount: options.expired && sql.includes("RETURNING id") ? 1 : 0 };
  } };
  const noop = async () => {};
  const worker = loadWithStubs("apps/web/lib/bms/metaInboundJobs.ts", {
    "@/lib/db": { getClient: async () => client, query: async (sql: string) => {
      calls.sql.push(sql);
      assert.doesNotMatch(sql, /effects_started_at IS NULL/,
        "fleet discovery must include expired jobs whose effects already started");
      return { rows: [{ tenant_id: job.tenantId }] };
    } },
    "./tenant": { beginTenantTx: noop },
    "./facebookAssistantMode": { facebookAssistantMode: () => options.mode ?? "shop_commerce" },
    "./channels": { getChannel: async () => ({ active: options.active ?? true, access_token: "FAKE-page-token", external_account_id: options.account ?? job.externalAccountId }) },
    "./facebookProfile": { syncFacebookUserProfile: async () => {
      calls.profiles++;
      if (options.profileThrows) throw new Error("FAKE-profile-write-failed");
      return { ok: true, conversationIds: ["conversation-1"] };
    }, syncFacebookPageProfile: async () => ({ ok: true }) },
    "./pipeline": { runPipeline: async (...args: any[]) => { calls.pipeline++; calls.pipelineArgs.push(args); return { reply: "hello" }; } },
    "./inbox": { logConversation: async () => options.conversationSaved === false ? null : { outboundMessageId: "message-1" },
      logInboundMessage: async (...args: any[]) => { calls.inbound.push(args); return options.inboundSaved === false ? null : "conversation-1"; },
      notifyInboxConversationChanged: (...args: any[]) => { calls.profileNotifications.push(args); },
      flagStuckInboundTurns: async () => { calls.stuckChecks++; return 0; },
      recordAiReplyDelivery: async (...args: any[]) => { calls.deliveryStatuses.push(args); if (options.statusWriteFails) throw new Error("FAKE status write failed"); },
      deliverToChannelTracked: async () => { calls.sends++; return { delivered: options.delivered ?? true, providerMessageIds: [],
        ...(options.uncertain ? { uncertain: true } : {}), ...(options.partial ? { partial: true } : {}) }; } },
    "./customerAnswerEvidence": { fallbackEvidenceQuality: () => ({}) },
    "./channelHealth": { recordInboundEvent: noop },
    "./failureAlert": { reportBmsFailure: async (incident: any) => { calls.incidents.push(incident); } },
  });
  return { worker, calls };
}

test("stale or already-spent worker lease cannot run AI or send", async () => {
  const { worker, calls } = harness({ claimed: 0 });
  await assert.rejects(worker.processMetaInboundJob(job), /META_INBOUND_LEASE_LOST/);
  assert.equal(calls.pipeline, 0);
  assert.equal(calls.sends, 0);
  assert.ok(calls.sql.includes("ROLLBACK"));
});

test("disabled or rebound account blocks queued customer actions", async () => {
  for (const options of [{ active: false }, { account: "654321" }]) {
    const { worker, calls } = harness(options);
    await assert.rejects(worker.processMetaInboundJob(job), /META_CHANNEL_DISABLED_OR_REBOUND/);
    assert.equal(calls.pipeline, 0);
    assert.equal(calls.sends, 0);
  }
});

test("valid lease processes one customer turn and reply", async () => {
  const { worker, calls } = harness();
  await worker.processMetaInboundJob(job);
  assert.equal(calls.pipeline, 1);
  assert.equal(calls.sends, 1);
  assert.deepEqual(calls.deliveryStatuses, [[job.tenantId, "message-1", { delivered: true, providerMessageIds: [] }]]);
  assert.equal(calls.profiles, 1);
  assert.deepEqual(calls.profileNotifications[0], [job.tenantId, "conversation-1", "CONVERSATION_CHANGED"]);
});

test("Facebook profile enrichment failure never blocks the verified message or reply", async () => {
  const { worker, calls } = harness({ profileThrows: true });
  await worker.processMetaInboundJob(job);
  assert.equal(calls.pipeline, 1);
  assert.equal(calls.sends, 1);
  assert.equal(calls.profiles, 1);
  assert.equal(calls.incidents.length, 0);
});

test("Meta failed push records a failed AI message and alerts staff", async () => {
  const { worker, calls } = harness({ delivered: false });
  await assert.rejects(worker.processMetaInboundJob(job), /META_REPLY_DELIVERY_FAILED/);
  assert.deepEqual(calls.deliveryStatuses, [[job.tenantId, "message-1", { delivered: false, providerMessageIds: [] }]]);
  assert.deepEqual(calls.incidents.map(incident => incident.code), ["channel.push_failed"]);
});

test("Meta uncertain delivery or status write failure never replays the customer reply", async () => {
  for (const options of [
    { delivered: false, uncertain: true },
    { delivered: false, partial: true },
    { delivered: true, statusWriteFails: true },
  ]) {
    const { worker, calls } = harness(options);
    await worker.processMetaInboundJob(job);
    assert.equal(calls.sends, 1);
    assert.equal(calls.pipeline, 1);
  }
});

test("Meta text with an attachment reaches staff without asking AI to guess the media", async () => {
  const { worker, calls } = harness();
  await worker.processMetaInboundJob({ ...job, messageText: "รูปนี้คือสินค้าอะไร", attachments: [
    { type: "image", url: "https://example.test/image.jpg" },
  ] });
  assert.equal(calls.pipeline, 0);
  assert.equal(calls.sends, 0);
  assert.equal(calls.inbound.length, 1);
  assert.equal(calls.inbound[0][3].body, "รูปนี้คือสินค้าอะไร");
  assert.equal(calls.inbound[0][3].meta.unsupportedForAi, true);
  assert.equal(calls.inbound[0][3].attachment.url, "https://example.test/image.jpg");
});

test("Meta media is not marked processed when the Inbox write failed", async () => {
  const { worker, calls } = harness({ inboundSaved: false });
  await assert.rejects(worker.processMetaInboundJob({ ...job, attachments: [
    { type: "image", url: "https://example.test/image.jpg" },
  ] }), /META_INBOUND_PERSIST_FAILED/);
  assert.equal(calls.pipeline, 0);
  assert.equal(calls.sends, 0);
});

test("Meta reply can be sent but an unrecorded turn requires manual review", async () => {
  const { worker, calls } = harness({ conversationSaved: false });
  await assert.rejects(worker.processMetaInboundJob(job), /META_INBOUND_PERSIST_FAILED/);
  assert.equal(calls.pipeline, 1);
  assert.equal(calls.sends, 1);
  assert.equal(calls.deliveryStatuses.length, 0);
});

test("the designated Facebook Page uses presales while shops and Instagram retain commerce", async () => {
  for (const channel of ["facebook", "instagram"]) {
    for (const mode of ["bms_presales", "shop_commerce"]) {
      const { worker, calls } = harness({ mode });
      await worker.processMetaInboundJob({ ...job, channel });
      assert.deepEqual(calls.pipelineArgs[0][4], channel === "facebook" && mode === "bms_presales"
        ? { assistantMode: "bms_presales" } : undefined);
      assert.equal(calls.pipelineArgs[0][2], job.tenantId);
      assert.equal(calls.pipelineArgs[0][3], job.customerRef);
    }
  }
});

test("cron finds and reports expired uncertain jobs even with no pending work", async () => {
  const { worker, calls } = harness({ expired: true });
  await worker.runMetaInboundBatch(10);
  assert.equal(calls.pipeline, 0);
  assert.equal(calls.incidents.length, 1);
  assert.equal(calls.incidents[0].tenantId, job.tenantId);
  assert.equal(calls.stuckChecks, 1, "the same cron hands interrupted LINE turns to a person");
  await worker.runMetaInboundBatch(10, job.tenantId);
  assert.equal(calls.stuckChecks, 1, "a webhook nudge for one shop does not sweep every shop");
});
