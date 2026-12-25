import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { supportEmail } from "../apps/web/lib/supportEmail.ts";

const WEB = fileURLToPath(new URL("../apps/web/", import.meta.url));
const ts = createRequire(new URL("../apps/web/package.json", import.meta.url))("typescript");

async function withEmail<T>(value: string | undefined, work: () => Promise<T> | T): Promise<T> {
  const old = process.env.NEXT_PUBLIC_SUPPORT_TO_EMAIL;
  if (value === undefined) delete process.env.NEXT_PUBLIC_SUPPORT_TO_EMAIL; else process.env.NEXT_PUBLIC_SUPPORT_TO_EMAIL = value;
  try { return await work(); } finally {
    if (old === undefined) delete process.env.NEXT_PUBLIC_SUPPORT_TO_EMAIL; else process.env.NEXT_PUBLIC_SUPPORT_TO_EMAIL = old;
  }
}

/** Runs the real resolver body with only its database, limiter, log and mail calls replaced. */
async function createTicket() {
  const source = readFileSync(`${WEB}graphql/resolvers.ts`, "utf8").replaceAll("\r\n", "\n");
  const start = source.indexOf("    createSupportTicket: async (");
  const end = source.indexOf("\n    },\n", start);
  assert.ok(start > 0 && end > start);
  const calls = { stored: [] as unknown[][], mail: [] as any[], logs: [] as unknown[][] };
  const stubs: Record<string, unknown> = {
    enforceAuthRateLimit: async () => {}, crypto: { randomBytes }, escapeHtml: String, sanitizeLogValue: String, supportEmail,
    query: async (sql: string, args: unknown[]) => { assert.match(sql, /INSERT INTO support_tickets/); calls.stored.push(args); },
    sendEmail: async (mail: unknown) => { calls.mail.push(mail); },
    addLog: async (...args: unknown[]) => { calls.logs.push(args); },
  };
  const { outputText } = ts.transpileModule(`const map = {\n${source.slice(start, end)}\n    }\n};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } });
  const map = new Function(...Object.keys(stubs), `${outputText}\nreturn map;`)(...Object.values(stubs));
  const answer = await map.createSupportTicket(null, { input: { name: "FAKE person", email: "fake@example.invalid", topic: "account",
    subject: "FAKE subject", message: "FAKE private message" } }, {});
  return { answer, calls };
}

test("a support ticket is emailed to the configured address", () => withEmail(" help@shop.example ", async () => {
  const { answer, calls } = await createTicket();
  assert.equal(answer.ok, true);
  assert.equal(calls.stored.length, 1);
  assert.deepEqual(calls.mail.map((mail) => mail.to), ["help@shop.example"]);
}));

test("without an address the ticket is kept, nothing is sent and the log holds no personal data", async () => {
  for (const value of [undefined, "", "  "]) await withEmail(value, async () => {
    const { answer, calls } = await createTicket();
    assert.equal(answer.ok, true);
    assert.equal(calls.stored.length, 1);
    assert.deepEqual(calls.mail, []);
    assert.equal(calls.logs.length, 1);
    assert.doesNotMatch(JSON.stringify(calls.logs), /FAKE|example\.invalid/);
  });
});

test("no page or service carries an invented or personal support address", () => {
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (/\.(ts|tsx)$/.test(entry.name) && /yourdomain\.com|whosscam\.io@gmail\.com/.test(readFileSync(file, "utf8"))) found.push(path.relative(WEB, file));
    }
  };
  for (const dir of ["app", "components", "graphql", "i18n", "lib"]) walk(path.join(WEB, dir));
  assert.deepEqual(found, []);
});
