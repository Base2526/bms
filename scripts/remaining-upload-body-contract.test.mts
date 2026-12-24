import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { readBoundedBodyBytes, readBoundedFormData, readSmallJson } from "../apps/web/lib/bms/webhookBody.ts";
import { loadWithStubs } from "./testing/webhookHarness.mts";
import { publicErrorMessage } from "../apps/web/lib/publicErrorMessage.ts";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("remaining upload routes bound bytes before multipart parsing", () => {
  for (const path of [
    "apps/web/app/api/board-game/bookings/[token]/payment/route.ts",
    "apps/web/app/api/bms/pharmacy/evidence/upload/route.ts",
    "apps/web/app/api/pos/pharmacy-evidence/route.ts",
    "apps/web/app/api/bms/fish-intake/import/route.ts",
  ]) {
    const source = read(path);
    assert.match(source, /readBoundedFormData\(req,\s*MAX_REQUEST_BYTES\)/, path);
    assert.doesNotMatch(source, /req\.formData\(\)/, path);
  }
  const pos = read("apps/web/app/api/pos/pharmacy-evidence/route.ts");
  assert.match(pos, /readBoundedBodyBytes\(req, MAX_JSON_BYTES\)/);
  assert.doesNotMatch(pos, /req\.json\(\)/);
  for (const path of ["apps/web/Caddyfile.server", "apps/web/Caddyfile.local"]) {
    const source = read(path);
    for (const route of [
      "/api/board-game/bookings/*/payment", "/api/pos/pharmacy-evidence",
      "/api/bms/pharmacy/evidence/upload", "/api/bms/fish-intake/import",
    ]) assert.ok(source.includes(route), `${path}: ${route}`);
    // Caddy MB is decimal; its outer cap must not reject an app-allowed MiB body.
    assert.match(source, /request_body @boardGameDeposit \{\s*max_size 10MB\s*\}/);
    assert.match(source, /request_body @clinicalAndFishUpload \{\s*max_size 12MB\s*\}/);
  }
});

test("absent or forged Content-Length cannot bypass streaming body limits", async () => {
  for (const declared of [undefined, "1", "not-a-number"]) {
    const headers = new Headers(declared ? { "content-length": declared } : {});
    const source = {
      headers,
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(5));
          controller.enqueue(new Uint8Array(5));
          controller.close();
        },
      }),
    };
    assert.deepEqual(await readBoundedBodyBytes(source, 8),
      { ok: false, status: 413, error: "payload too large" });
  }
});

test("bounded multipart still accepts two ordinary files", async () => {
  const form = new FormData();
  form.set("first", new Blob(["a"], { type: "text/plain" }), "a.txt");
  form.set("second", new Blob(["b"], { type: "text/plain" }), "b.txt");
  const request = new Request("http://localhost/upload", { method: "POST", body: form });
  const parsed = await readBoundedFormData(request, 4096);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal((parsed.form.get("first") as File).name, "a.txt");
  assert.equal((parsed.form.get("second") as File).name, "b.txt");
});

test("each upload route returns 413 before storage or business work for chunked oversized input", async () => {
  const unexpected = () => { throw new Error("business work must not run"); };
  const modules: Record<string, unknown> = {
    "next/server": { NextResponse: { json: (body: unknown, options?: ResponseInit) => Response.json(body, options) } },
    "sharp": unexpected,
    "@/lib/bms/webhookBody": { readBoundedBodyBytes, readBoundedFormData },
    "@/lib/log/routeError": { withRouteErrorLog: (_label: string, handler: unknown) => handler },
    "@/lib/publicErrorMessage": { publicErrorMessage },
    "@/lib/bms/rateLimit": { rateLimit: async () => ({ ok: true }) },
    "@/lib/storage": { persistWebFile: unexpected, buildFileUrlById: unexpected },
    "@/lib/bms/boardGameWaitlist": {
      getPublicBoardGameReservationUploadContext: unexpected,
      submitPublicBoardGameReservationDeposit: unexpected,
    },
    "@/lib/bms/adminRouteAuth": { authorizeAdminRoute: async () => ({ ok: true, tenantId: "test-tenant" }) },
    "@/lib/bms/pharmacy/clinicalEvidence": { PHARMACY_EVIDENCE_KINDS: [], addClinicalEvidence: unexpected },
    "@/lib/bms/pos": {
      authenticatePosDevice: async () => ({ tenantId: "test-tenant" }),
      cashierHasPermission: unexpected, verifyCashierPin: unexpected,
    },
    "@/lib/bms/permissions": { requirePermission: unexpected },
    "@/lib/bms/fishIntake": { FishIntakeError: class extends Error {}, saveFishIntake: unexpected, validateFishIntake: unexpected },
    "@/lib/bms/fishImport": { FishImportError: class extends Error {}, listFishImportSheets: unexpected, parseFishImportWorkbook: unexpected },
  };
  const routes = [
    "apps/web/app/api/board-game/bookings/[token]/payment/route.ts",
    "apps/web/app/api/bms/pharmacy/evidence/upload/route.ts",
    "apps/web/app/api/pos/pharmacy-evidence/route.ts",
    "apps/web/app/api/bms/fish-intake/import/route.ts",
  ];
  for (const route of routes) {
    const { POST } = loadWithStubs(route, modules);
    const request = {
      headers: new Headers({ "content-type": "multipart/form-data; boundary=test", "content-length": "1" }),
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(6 * 1024 * 1024));
          controller.enqueue(new Uint8Array(6 * 1024 * 1024));
          controller.close();
        },
      }),
    };
    const result = await POST(request, { params: Promise.resolve({ token: "test-token" }) });
    assert.equal(result.status, 413, route);
  }
});

/** Routes that read JSON before they know who is calling: public pages, and POS routes that take the PIN from the body. */
function readsBeforeKnowingTheCaller(source: string): boolean {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");
  return [...code.matchAll(/(?:req|request)\.json\(\)/g)].some((match) => {
    // From the start of its handler; `ctx(` and `requireShift(` are local names for the device check.
    const handler = code.slice(code.lastIndexOf("async ", match.index), match.index);
    return !/\b(?:authorize\w*|authenticate\w*|require(?:Admin|Platform|Shift)\w*|ctx)\(/.test(handler);
  });
}

test("no route reads an unlimited JSON body before it knows the caller", () => {
  const api = path.join(import.meta.dirname, "../apps/web/app/api");
  const files = (readdirSync(api, { recursive: true }) as string[]).filter((file) => file.endsWith("route.ts"));
  assert.ok(files.length > 200, `only ${files.length} routes were found`);
  assert.equal(readsBeforeKnowingTheCaller("async function handlePOST(req) { const body = await req.json(); }"), true);
  assert.equal(readsBeforeKnowingTheCaller("async function handlePOST(req) { const a = await authorizeAdminRoute(1); await req.json(); }"), false);
  assert.deepEqual(files.filter((file) => readsBeforeKnowingTheCaller(readFileSync(path.join(api, file), "utf8"))), []);
});

test("every POS route bounds its JSON body, and the money routes still take a full-size bill", async () => {
  const pos = path.join(import.meta.dirname, "../apps/web/app/api/pos");
  const files = (readdirSync(pos, { recursive: true }) as string[]).filter((file) => file.endsWith("route.ts"));
  assert.ok(files.length > 40, `only ${files.length} POS routes were found`);
  const code = (file: string) => readFileSync(path.join(pos, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");
  assert.deepEqual(files.filter((file) => /\b(?:req|request)\.json\(\)/.test(code(file))), []);
  for (const file of files.filter((name) => /readSmallJson\(/.test(code(name))))
    assert.match(code(file), /status: 413|, 413\)/, `${file} must say that the request was too large`);
  const bill = JSON.stringify({ lines: Array.from({ length: 500 }, (_, i) => ({ sku: `SKU-${i}`, size: "BASE", packQty: 1, note: "ก".repeat(120) })) });
  assert.ok(Buffer.byteLength(bill) < 1024 * 1024);
  for (const file of ["sale", "park", "return", "blind-return", "purchase"])
    assert.match(code(`${file}/route.ts`), /readSmallJson\(req, 1024 \* 1024\)/, file);
  const parsed = await readSmallJson(new Request("http://localhost/", { method: "POST", body: bill }), 1024 * 1024);
  assert.equal((parsed?.lines as unknown[]).length, 500);
});

test("a small JSON body is read, a broken one is empty and an oversized one is refused", async () => {
  const send = (body: string, headers: Record<string, string> = {}) =>
    readSmallJson(new Request("http://localhost/", { method: "POST", body, headers }), 64);
  assert.deepEqual(await send('{"a":1}'), { a: 1 });
  for (const body of ["", "{", "null", "[1]", '"text"']) assert.deepEqual(await send(body), {}, body);
  assert.equal(await send(JSON.stringify({ a: "x".repeat(80) })), null);
  assert.equal(await send(JSON.stringify({ a: "ก".repeat(30) })), null, "bytes are counted, not characters");
});
