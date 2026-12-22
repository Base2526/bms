import assert from "node:assert/strict";
import test from "node:test";
import {
  adminUrlForServer,
  cloudAdminUrl,
  assertPairingServerResponse,
  canRecoverByStartingManagedLocalRuntime,
  PairingServerResponseError,
  fetchPairingSession,
} from "../src/pairing-server.mjs";

test("admin URL follows the paired server origin without carrying POS credentials", () => {
  assert.equal(adminUrlForServer("http://127.0.0.1:3100"), "http://127.0.0.1:3100/admin/login");
  assert.equal(adminUrlForServer("https://shop.example.com"), "https://shop.example.com/admin/login");
  assert.doesNotMatch(adminUrlForServer("https://shop.example.com"), /token|pos_/i);
});

test("pairing server probe accepts only successful HTTP responses", () => {
  assert.doesNotThrow(() => assertPairingServerResponse({ ok: true, status: 200 }));
  assert.throws(
    () => assertPairingServerResponse({ ok: false, status: 502 }),
    (error) => error instanceof PairingServerResponseError
      && error.status === 502
      && error.userMessage.includes("HTTP 502"),
  );
});

test("pairing server probe gives actionable authentication errors", () => {
  assert.throws(
    () => assertPairingServerResponse({ ok: false, status: 401 }),
    (error) => error.userMessage.includes("HTTP 401")
      && error.userMessage.includes("ออก token ใหม่")
      && !error.userMessage.includes("หมดอายุ"),
  );
  assert.throws(
    () => assertPairingServerResponse({ ok: false, status: 403 }),
    (error) => error.userMessage.includes("ไม่มีสิทธิ์")
      && error.userMessage.includes("HTTP 403")
      && !error.userMessage.includes("จับคู่เครื่องใหม่"),
  );
});

test("managed local runtime retries transport and server failures, not rejected credentials", () => {
  assert.equal(canRecoverByStartingManagedLocalRuntime(new Error("offline")), true);
  assert.equal(
    canRecoverByStartingManagedLocalRuntime(new PairingServerResponseError(503, "unavailable")),
    true,
  );
  assert.equal(
    canRecoverByStartingManagedLocalRuntime(new PairingServerResponseError(401, "unauthorized")),
    false,
  );
});

test("POS-only setup sends people to the cloud BMS login", () => {
  assert.equal(cloudAdminUrl(), "https://bms.jachoei.com/admin/login");
});

const pairing = {serverUrl:"https://shop.example.com",token:"FAKE-device-token"};
for (const status of [408, 429]) test(`temporary pairing HTTP ${status} does not imply the server is incompatible`, () => {
  assert.throws(() => assertPairingServerResponse({ ok: false, status }), error => {
    assert.ok(error instanceof PairingServerResponseError);
    assert.ok(error.userMessage.includes(`HTTP ${status}`));
    assert.ok(!error.userMessage.includes('ไม่รองรับ'));
    assert.equal(canRecoverByStartingManagedLocalRuntime(error), false);
    return true;
  });
});
test("pairing checks the authenticated session body without following a redirect", async () => {
  const session={device:{id:"device",code:"POS-01"}};
  assert.deepEqual(await fetchPairingSession(pairing,async(url,options)=>{
    assert.equal(url.toString(),"https://shop.example.com/api/pos/session");
    assert.equal(options.headers["x-pos-device-token"],pairing.token);
    assert.equal(options.redirect,"manual");
    return {ok:true,status:200,json:async()=>session};
  }),session);
});
test("a rejected pairing response retains only a validated client attempt and echoed proof", async () => {
  let sentAttempt;
  await assert.rejects(fetchPairingSession(pairing, async (_url, options) => {
    sentAttempt = options.headers['x-pos-attempt-id'];
    return { ok: false, status: 503, headers: { get: key => key === 'x-pos-attempt-id' ? sentAttempt : null } };
  }), error => {
    assert.match(sentAttempt, /^[0-9a-f-]{36}$/);
    assert.equal(error.attemptId, sentAttempt);
    assert.equal(error.serverResponded, true);
    assert.ok(error.durationMs >= 0);
    return true;
  });
});
for(const body of [null,{}, {device:{id:"device"}}, {device:{id:"",code:"POS-01"}}]) {
  test(`HTTP 200 with an invalid session is not successful pairing: ${JSON.stringify(body)}`,async()=>{
    await assert.rejects(fetchPairingSession(pairing,async()=>({ok:true,status:200,json:async()=>body})),
      error=>error instanceof PairingServerResponseError && !canRecoverByStartingManagedLocalRuntime(error));
  });
}
test("HTML and redirected sign-in pages cannot be saved as pairing",async()=>{
  await assert.rejects(fetchPairingSession(pairing,async()=>({ok:true,status:200,json:async()=>{throw Error('HTML');}})),/HTTP 200/);
  await assert.rejects(fetchPairingSession(pairing,async()=>({ok:false,status:302})),/HTTP 302/);
});
for(const phase of ['headers','body']) test(`pairing times out and aborts a hanging ${phase} read`,async()=>{
  let signal;
  const result=fetchPairingSession(pairing,async(_url,options)=>{
    signal=options.signal;
    if(phase==='headers')return new Promise(()=>{});
    return {ok:true,status:200,json:()=>new Promise(()=>{})};
  },10);
  await assert.rejects(result,error=>error.userMessage.includes('ไม่ตอบภายในเวลาที่กำหนด'));
  assert.equal(signal.aborted,true);
});

test("redeeming a pairing code posts only the code and accepts only a device token back", async () => {
  const { redeemPairingCode } = await import("../src/pairing-server.mjs");
  const code = `pcd_${"b".repeat(32)}`;
  const token = `pos_${"t".repeat(43)}`;
  const calls = [];
  const reply = (status, body) => async (url, init) => {
    calls.push({ url: String(url), init });
    return { ok: status >= 200 && status < 300, status, json: async () => body };
  };
  assert.deepEqual(await redeemPairingCode({ serverUrl: "https://192.168.1.10", code }, reply(200, { token, device: { id: "d1" } })),
    { token, deviceId: "d1" });
  assert.equal(calls[0].url, "https://192.168.1.10/api/bms/pos-pairing/redeem");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.redirect, "error");
  assert.equal(calls[0].init.body, JSON.stringify({ code }));
  assert.equal(String(calls[0].url).includes(code), false, "the code never travels in the URL");
  await assert.rejects(redeemPairingCode({ serverUrl: "https://s", code }, reply(400, { error: "PAIRING_CODE_INVALID" })),
    (error) => error.status === 400 && /QR|pairing/i.test(error.userMessage));
  await assert.rejects(redeemPairingCode({ serverUrl: "https://s", code }, reply(404, {})), (error) => error.status === 404);
  await assert.rejects(redeemPairingCode({ serverUrl: "https://s", code }, reply(200, { token: "pos_short", device: { id: "d" } })));
  await assert.rejects(redeemPairingCode({ serverUrl: "https://s", code }, async () => { throw new Error("net::ERR_CERT_AUTHORITY_INVALID"); }),
    (error) => error.code === "POS_NETWORK" && !String(error.userMessage).includes(code));
});
