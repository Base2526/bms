import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../apps/web");
const read = (file: string) => readFileSync(path.join(web, file), "utf8");
const { renderVideoGuide } = await import("../apps/web/lib/bms/videoGuide.ts");

async function render(theme?: string) {
  const before = process.cwd();
  process.chdir(web); // The Web server runs from apps/web.
  try { return await renderVideoGuide(theme); } finally { process.chdir(before); }
}

test("the storyboard runs under its own strict policy and asks no other host for anything", async () => {
  const { html, headers } = await render();
  const csp = headers["Content-Security-Policy"];
  const nonce = csp.match(/script-src 'nonce-([^']+)'/)?.[1];
  assert.ok(nonce);
  assert.deepEqual(html.match(/<script\b[^>]*>/g), [`<script nonce="${nonce}">`], "one script, carrying the nonce");
  assert.doesNotMatch(csp, /script-src[^;]*unsafe|https?:|\*/);
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /frame-ancestors 'self'/);
  assert.equal(headers["Cache-Control"], "private, no-store");
  assert.doesNotMatch(html, /<link\b|@import|url\(\s*["']?https?:|\ssrc=["']?https?:/i, "no request the policy would block");
  assert.doesNotMatch(html, /\son[a-z]+\s*=\s*["']/i, "inline handlers would be blocked");
  assert.notEqual((await render()).headers["Content-Security-Policy"], csp, "a nonce is never reused");
});

test("only a known theme value reaches the document", async () => {
  assert.match((await render("dark")).html, /<html lang="th" data-theme="dark">/);
  assert.match((await render('"><script>alert(1)</script>')).html, /<html lang="th">/);
});

test("the page and its content both require a verified platform admin", () => {
  assert.match(read("app/(admin)/admin/video-guide/layout.tsx"), /await requirePlatformAdminPage\(\);\s*return children/);
  const route = read("app/api/admin/video-guide/route.ts");
  const guard = route.indexOf("await authorizePlatformAdminRoute()");
  const refuse = route.indexOf("if (!auth.ok) return");
  const send = route.indexOf("await renderVideoGuide(");
  assert.ok(guard > 0 && guard < refuse && refuse < send);
});
