// Order status email outbox: retry policy and where messages are queued. No database, no provider.
// The behaviour on a real schema is in order-status-email-outbox-db-contract.test.mts.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer, type AddressInfo } from "node:net";
import test from "node:test";
import {
  classifyMailFailure, ORDER_EMAIL_MAX_ATTEMPTS, orderEmailRetryDelaySeconds,
} from "../apps/web/lib/bms/orderEmailPolicy.ts";

const read = (relative: string) =>
  readFileSync(new URL(`../${relative}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const withoutComments = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const failure = (message: string, extra: Record<string, unknown> = {}) =>
  classifyMailFailure(Object.assign(new Error(message), extra));

test("only a message that was certainly not accepted is tried again", () => {
  for (const error of [
    failure("Message failed: 451 try later", { code: "EMESSAGE", responseCode: 451 }),
    failure("421 busy", { responseCode: 421 }),
    failure("Too Many Requests", { code: 429 }),
    failure("Service Unavailable", { code: 503 }),
    failure("connect ECONNREFUSED", { code: "ESOCKET", syscall: "connect" }),
    failure("getaddrinfo ENOTFOUND", { code: "EDNS" }),
    failure("Connection timeout", { code: "ETIMEDOUT", command: "CONN" }),
    failure("Greeting never received", { code: "ETIMEDOUT", command: "CONN" }),
  ]) assert.equal(error.outcome, "RETRY", error.code);
});

test("a timeout or a dropped connection may follow an accepted message, so it is never retried", () => {
  for (const error of [
    failure("Timeout", { code: "ETIMEDOUT", command: "CONN" }),
    failure("read ECONNRESET", { code: "ECONNECTION", command: "CONN", syscall: "read" }),
    failure("Connection closed unexpectedly", { code: "ECONNECTION" }),
    failure("Request Timeout", { code: 408 }),
    failure("Internal Server Error", { code: 500 }),
    failure("Gateway Timeout", { code: 504 }),
    failure("something new"),
    classifyMailFailure(undefined),
    classifyMailFailure("text"),
  ]) assert.deepEqual(error, { outcome: "UNKNOWN", code: "PROVIDER_RESULT_UNKNOWN" });
});

// The real mail library against a server on this machine, so the shapes above are not guesses.
const nodemailer = createRequire(new URL("../apps/web/package.json", import.meta.url))("nodemailer-safe");
async function sendThrough(afterMessage: string | "drop" | "silent") {
  let received = 0;
  const server = createServer((socket) => {
    let body = false;
    socket.on("error", () => {});
    socket.write("220 test\r\n");
    socket.on("data", (chunk) => {
      const text = chunk.toString();
      if (body) {
        if (!text.endsWith("\r\n.\r\n")) return;
        body = false;
        received += 1;
        if (afterMessage === "drop") socket.destroy();
        else if (afterMessage !== "silent") socket.write(`${afterMessage}\r\n`);
      } else if (text.startsWith("DATA")) { body = true; socket.write("354 go\r\n"); }
      else if (text.startsWith("QUIT")) socket.end("221 bye\r\n");
      else socket.write("250 ok\r\n");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const transport = nodemailer.createTransport({ host: "127.0.0.1", port: (server.address() as AddressInfo).port,
    secure: false, ignoreTLS: true, socketTimeout: 300 });
  try {
    await transport.sendMail({ from: "shop@example.test", to: "buyer@example.test", subject: "FAKE", text: "FAKE" });
    return { received, result: null };
  } catch (error) {
    return { received, result: classifyMailFailure(error) };
  } finally { server.close(); }
}

test("the mail library's own errors: the server took the message, then vanished or went silent", async () => {
  assert.deepEqual(await sendThrough("250 queued"), { received: 1, result: null });
  for (const ending of ["drop", "silent"] as const) {
    const { received, result } = await sendThrough(ending);
    assert.equal(received, 1, "the server has the whole message");
    assert.equal(result?.outcome, "UNKNOWN", ending);
  }
  assert.equal((await sendThrough("451 try later")).result?.outcome, "RETRY");
  assert.equal((await sendThrough("554 refused")).result?.outcome, "FAILED");
});

test("the mail library's own error when nothing is listening is safe to retry", async () => {
  const transport = nodemailer.createTransport({ host: "127.0.0.1", port: 1, secure: false });
  const error = await transport.sendMail({ from: "a@example.test", to: "b@example.test", text: "FAKE" }).then(() => null, (e: unknown) => e);
  assert.deepEqual(classifyMailFailure(error), { outcome: "RETRY", code: "PROVIDER_UNREACHABLE" });
});

test("a definite refusal or a missing setting stops at once", () => {
  assert.deepEqual(failure("Invalid login: 535", { code: "EAUTH", responseCode: 535 }), { outcome: "FAILED", code: "PROVIDER_AUTH" });
  assert.deepEqual(failure("550 no such user", { code: "EENVELOPE", responseCode: 550 }), { outcome: "FAILED", code: "PROVIDER_REJECTED" });
  assert.deepEqual(failure("Bad Request", { code: 400 }), { outcome: "FAILED", code: "PROVIDER_REJECTED" });
  assert.deepEqual(failure("Forbidden", { code: 403 }), { outcome: "FAILED", code: "PROVIDER_AUTH" });
  assert.deepEqual(failure("Missing SENDGRID_API_KEY"), { outcome: "FAILED", code: "MAIL_NOT_CONFIGURED" });
});

test("the reason stored for staff never carries the provider's text or an address", () => {
  const result = failure("550 <buyer@example.test> unknown", { responseCode: 550 });
  assert.doesNotMatch(JSON.stringify(result), /buyer|example|550/);
});

test("retries are few and spread out", () => {
  const delays = Array.from({ length: ORDER_EMAIL_MAX_ATTEMPTS - 1 }, (_, index) => orderEmailRetryDelaySeconds(index + 1));
  assert.deepEqual(delays, [60, 300, 1800, 7200]);
  assert.equal(orderEmailRetryDelaySeconds(0), 60);
  assert.equal(orderEmailRetryDelaySeconds(99), 7200);
});

test("every status change queues its email before COMMIT and only then tries to send", () => {
  const expected: Record<string, string[]> = {
    orders: ["packing", "completed", "shipped", "ready", "shipped", "returned", "cancelled", "cancelled"],
    payments: ["paid", "paid"],
    shipping: ["shipped", "completed", "completed"],
    deposits: ["cancelled"],
    restaurantPos: ["cancelled"],
    restaurantOrdering: ["packing"],
    pos: ["cancelled"],
  };
  for (const [name, keys] of Object.entries(expected)) {
    const source = withoutComments(read(`apps/web/lib/bms/${name}.ts`));
    const calls = [...source.matchAll(/await enqueueOrderStatusEmailInTx\((?:dbClient|client), [^;]*?"(\w+)"\);/g)];
    assert.deepEqual(calls.map((call) => call[1]), keys, name);
    for (const call of calls) {
      const rest = source.slice(call.index);
      const commit = rest.search(/lient\.query\("COMMIT"\)/);
      const deliver = rest.search(/deliverOrderStatusEmails\(|afterOrderCancellationCommitted\(/);
      assert.ok(commit > 0 && deliver > commit, `${name}: ${call[1]} must be queued, committed, then sent`);
    }
    assert.doesNotMatch(source, /notifyOrderStatusEmail/, name);
    assert.doesNotMatch(source, /await deliverOrderStatusEmails/, `${name}: staff must not wait for the mail provider`);
  }
});

test("sending a held email again needs permission, a confirmation and access to the order's branch, in that order", () => {
  const source = withoutComments(read("apps/web/graphql/bmsOrders.ts"));
  const start = source.indexOf("async bmsResendOrderStatusEmail(");
  assert.ok(start > 0);
  const body = source.slice(start, source.indexOf("async bmsReturnOrder(", start));
  const steps = ['requirePermission(ctx, "order.cancel")', "args.confirmed !== true", "assertOrderBranchAccess(ctx, tenantId, args.orderId)",
    "resendOrderStatusEmail({", "void deliverOrderStatusEmails("].map((step) => body.indexOf(step));
  assert.ok(steps.every((at, index) => at > (steps[index - 1] ?? -1)), JSON.stringify(steps));
  const list = source.slice(source.indexOf("async bmsHeldOrderEmails("));
  assert.match(list.slice(0, 300), /requirePermission\(ctx, "order\.view"\)/);
});
