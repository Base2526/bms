import assert from "node:assert/strict";
import test from "node:test";
import { createInboxDraftStore, EMPTY_DRAFT } from "../apps/web/app/(admin)/admin/inbox/inboxDrafts.ts";
import { loadWithStubs } from "./testing/webhookHarness.mts";

const store = () => { let n = 0; return createInboxDraftStore(() => `key-${++n}`); };
const file = { url: "/api/files/1", name: "a.png", mimeType: "image/png", isImage: true };

test("each conversation has its own draft and a late upload reaches the chat it belongs to", () => {
  const drafts = store();
  let renders = 0;
  const stop = drafts.subscribe(() => { renders += 1; });
  drafts.patch("a", { reply: "ถึงลูกค้า A", note: "โน้ต A" });
  drafts.patch("b", { reply: "ถึงลูกค้า B" });
  drafts.patch("a", { attachment: file });
  assert.deepEqual([drafts.get("a").reply, drafts.get("a").note, drafts.get("a").attachment], ["ถึงลูกค้า A", "โน้ต A", file]);
  assert.deepEqual([drafts.get("b").reply, drafts.get("b").attachment], ["ถึงลูกค้า B", null]);
  assert.equal(drafts.get("c"), EMPTY_DRAFT, "a stable value, or React would render forever");
  assert.equal(renders, 3);
  stop(); drafts.patch("a", { reply: "" });
  assert.equal(renders, 3);
});

test("the same content keeps its request key until it was sent", () => {
  const drafts = store();
  const first = drafts.requestKey("a", "hi", null);
  assert.equal(drafts.requestKey("a", "hi", null), first, "a lost answer is asked again with the same key");
  assert.notEqual(drafts.requestKey("a", "hi", file.url), first);
  const again = drafts.requestKey("a", "hi", null);
  drafts.sent("a", "hi", null);
  assert.notEqual(drafts.requestKey("a", "hi", null), again, "sending the same words on purpose is a new message");
});

test("a finished send keeps what was typed meanwhile", () => {
  const drafts = store();
  drafts.patch("a", { reply: " hi ", attachment: file, note: "n" });
  drafts.sent("a", "hi", file.url);
  assert.deepEqual(drafts.get("a"), { ...EMPTY_DRAFT, note: "n" });
  drafts.patch("a", { reply: "hi, one more thing", attachment: file });
  drafts.sent("a", "hi", null);
  assert.equal(drafts.get("a").reply, "hi, one more thing");
  assert.equal(drafts.get("a").attachment, file);
});

test("the mutation forwards the key and the message lists every safe file", async () => {
  const sent: any[] = [];
  const rows = [{ id: 1, direction: "IN", body: "", sender: "customer", created_at: new Date(0),
    meta: { attachment: { url: "https://cdn.test/1.png", mimeType: "image/png" }, attachments: [
      { url: "https://cdn.test/1.png", mimeType: "image/png" }, { url: "javascript:alert(1)", mimeType: "image/png" },
      { url: "/api/bms/inbox/media/42?token=FAKE", mimeType: "image/png" }] } },
    { id: 2, direction: "IN", body: "x", sender: "customer", created_at: new Date(0),
      meta: { attachment: { url: "https://cdn.test/old.png", mimeType: "image/png" } } },
    { id: 3, direction: "IN", body: "x", sender: "customer", created_at: new Date(0), meta: null }];
  const { bmsInboxResolvers: resolvers } = loadWithStubs("apps/web/graphql/bmsInbox.ts", {
    "./branchGuard": { allowedBranches: async () => null },
    "@/lib/bms/inbox": { sendStaffMessage: async (...args: any[]) => { sent.push(args); return { status: "REQUEST_MISMATCH" }; },
      getMessages: async () => rows, listMessages: async () => rows, channelSupportsPush: () => true, isImageMime: (mime: string) => /^image\//.test(mime) },
    "@/lib/bms/inboxMedia": { safeInboxAttachmentUrl: (url: unknown) => typeof url === "string" && !/^javascript:/.test(url) ? url : null },
    "@/lib/bms/permissions": { requirePermission: async () => {} },
    "@/lib/bms/tenant": { getTenantId: () => "FAKE-tenant" },
    "@/lib/auth": { requireAuth: () => ({ scope: "admin" }) },
    "@/lib/bms/platform": { isPlatformAdmin: async () => false },
    "graphql/error": { GraphQLError: Error },
  });
  const ctx = { admin: { id: "FAKE-actor", role: "Manager" } };
  const answer = await resolvers.Mutation.bmsSendMessage(null, { id: "FAKE-chat", body: "hi", idempotencyKey: "key-1" }, ctx);
  assert.equal(sent[0][5].idempotencyKey, "key-1");
  assert.equal(answer.status, "REQUEST_MISMATCH");
  assert.match(answer.message, /กดส่งอีกครั้ง/);
  await resolvers.Mutation.bmsSendMessage(null, { id: "FAKE-chat", body: "hi" }, ctx);
  assert.equal("idempotencyKey" in sent[1][5], false, "an older app sends no key and works as before");
  await assert.rejects(resolvers.Mutation.bmsSendMessage(null, { id: "x", body: "hi", idempotencyKey: "k".repeat(201) }, ctx));
  const listed = await resolvers.BmsConversation.messages({ id: "FAKE-chat", channel: "facebook" }, {}, ctx);
  assert.deepEqual(listed.map((m: any) => m.attachments.map((f: any) => f.url)),
    [["https://cdn.test/1.png", "/api/files/42"], ["https://cdn.test/old.png"], []]);
  assert.deepEqual(listed.map((m: any) => m.attachment?.url ?? null), ["https://cdn.test/1.png", "https://cdn.test/old.png", null]);
});
