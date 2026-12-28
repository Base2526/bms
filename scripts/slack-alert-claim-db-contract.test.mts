// A Slack delivery that failed must give its ten-minute claim back, or the next failure stays silent.
// Needs a real database: a stub returns whatever timestamp it was given and hides lost microseconds.
import assert from "node:assert/strict";
import test from "node:test";
import { query } from "../apps/web/lib/db";
import { maybeAlertSlackForLog } from "../apps/web/lib/log/alertSlackServer";

test("a failed Slack delivery can be retried, a delivered one stays quiet", async () => {
  assert.ok(["localhost", "127.0.0.1", "::1", "postgres", "db"].includes(process.env.POSTGRES_HOST ?? ""), "local test DB required");
  const signal = { level: "error", category: "api", action: "api.route.failed", message: "route failed: GET /api/fake-slack-claim", error_message: "Error (57014)" };
  for (let index = 0; index < 3; index += 1) {
    await query("INSERT INTO system_logs (level, category, message, action, error_message) VALUES ('error', 'api', $1, $2, $3)",
      [signal.message, signal.action, signal.error_message]);
  }
  const realFetch = globalThis.fetch;
  const realError = console.error;
  const webhook = process.env.SLACK_WEBHOOK_URL;
  process.env.SLACK_WEBHOOK_URL = "https://example.test/slack";
  let status = 500;
  let sent = 0;
  globalThis.fetch = (async () => { sent += 1; return new Response(null, { status }); }) as typeof fetch;
  console.error = () => {};
  try {
    await maybeAlertSlackForLog(signal);
    assert.equal(sent, 1);
    status = 200;
    await maybeAlertSlackForLog(signal);
    assert.equal(sent, 2, "the failed delivery released its claim");
    await maybeAlertSlackForLog(signal);
    assert.equal(sent, 2, "a delivered alert is not repeated");
  } finally {
    globalThis.fetch = realFetch;
    console.error = realError;
    if (webhook === undefined) delete process.env.SLACK_WEBHOOK_URL; else process.env.SLACK_WEBHOOK_URL = webhook;
  }
});
