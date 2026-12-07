// =============================================================
// User / Notification / Comment timestamps reach clients as ISO text.
// -------------------------------------------------------------
// Found 2026-12-07 (POS + backend recheck, K8): these `String!` fields returned the raw pg `Date`,
// which GraphQLString serialises as epoch millis. Clients then rendered Invalid Date (comment
// mutations showed no time at all, because `new Date("1733…")` is NaN) and pages kept
// `new Date(Number(x))` workarounds. CLAUDE.local.md trap 1.
// =============================================================
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { isoTimestampValue } from "../apps/web/graphql/timestampFields.ts";

test("timestamp values normalise to ISO from Date, epoch number and epoch string", () => {
  const iso = "2026-12-07T03:04:05.000Z";
  const ms = Date.parse(iso);
  assert.equal(isoTimestampValue(new Date(iso)), iso);
  assert.equal(isoTimestampValue(ms), iso);
  assert.equal(isoTimestampValue(String(ms)), iso);
  assert.equal(isoTimestampValue(iso), iso, "ISO text passes through unchanged");
  assert.equal(isoTimestampValue(null), null);
  assert.equal(isoTimestampValue(""), null);
  assert.equal(isoTimestampValue(new Date("bad")), null);
  assert.equal(Number.isNaN(new Date(isoTimestampValue(new Date(iso)) as string).getTime()), false);
});

const code = (source: string) => source
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .split(/\r?\n/)
  .map((line) => line.replace(/^\s*\/\/.*$/, ""))
  .join("\n");

function typeBlock(source: string, typeName: string): string {
  const start = source.indexOf(`\n  ${typeName}: {`);
  assert.ok(start >= 0, `resolver block not found: ${typeName}`);
  const end = source.indexOf("\n  },", start);
  assert.ok(end > start, `resolver block end not found: ${typeName}`);
  return source.slice(start, end);
}

test("User, Notification and Comment resolve their timestamp fields through the ISO helper", () => {
  const src = code(readFileSync(new URL("../apps/web/graphql/resolvers.ts", import.meta.url), "utf8"));
  assert.match(typeBlock(src, "User"), /created_at:\s*\(parent: any\) => isoTimestampValue\(parent\?\.created_at\)/);
  assert.match(typeBlock(src, "Notification"), /created_at:\s*\(parent: any\) => isoTimestampValue\(/);
  const comment = typeBlock(src, "Comment");
  assert.match(comment, /created_at:\s*\(parent: any\) => isoTimestampValue\(/);
  assert.match(comment, /updated_at:\s*\(parent: any\) => isoTimestampValue\(/);
});

test("the profile page no longer assumes epoch text for the user's join date", () => {
  const page = code(readFileSync(new URL("../apps/web/app/(main)/profile/[id]/page.tsx", import.meta.url), "utf8"));
  assert.equal(/new Date\(\s*Number\(u\.created_at\)\s*\)/.test(page), false);
  assert.match(page, /toDate\(u\.created_at\)/);
});
