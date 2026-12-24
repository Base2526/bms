/**
 * Closing an expired case and extending one keep their evidence: the case and its event change together,
 * and one shop that cannot be written does not stop the others.
 *
 * Adds a temporary trigger, so it runs only on a throwaway database (`npm run test:db:suite`).
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, before } from "node:test";
import { query } from "../apps/web/lib/db.ts";
import { expireStaleAssessments, reopenAfterExpiry } from "../apps/web/lib/bms/pharmacy/assessments.ts";

const broken = randomUUID(), healthy = randomUUID();
const actor = randomUUID();
before(async () => {
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(process.env.POSTGRES_HOST ?? ""));
  assert.match(process.env.POSTGRES_DB ?? "", /(?:^|_)test(?:_|$)/);
  for (const id of [broken, healthy]) await query("INSERT INTO bms_tenants (id,name,slug) VALUES ($1,'FAKE rx expiry',$2)", [id, `fake-rx-${id}`]);
  await query(`CREATE FUNCTION fake_rx_event_failure() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.tenant_id = '${broken}' THEN RAISE EXCEPTION 'FAKE event store unavailable'; END IF; RETURN NEW; END $$`);
  await query(`CREATE TRIGGER fake_rx_event_failure BEFORE INSERT ON bms_pharmacy_assessment_events
    FOR EACH ROW EXECUTE FUNCTION fake_rx_event_failure()`);
});
after(async () => {
  await query("DROP TRIGGER IF EXISTS fake_rx_event_failure ON bms_pharmacy_assessment_events");
  await query("DROP FUNCTION IF EXISTS fake_rx_event_failure()");
  for (const table of ["bms_pharmacy_assessment_events", "bms_pharmacy_assessments", "bms_audit_log"])
    await query(`DELETE FROM ${table} WHERE tenant_id = ANY($1::uuid[])`, [[broken, healthy]]);
  await query("DELETE FROM bms_tenants WHERE id = ANY($1::uuid[])", [[broken, healthy]]);
});
const makeCase = async (tenant: string, status: string, expired = true) => (await query<{ id: string }>(
  `INSERT INTO bms_pharmacy_assessments (tenant_id, channel_id, patient_relationship, consent_status, status, expires_at)
   VALUES ($1,'web','SELF','GRANTED',$2, now() + make_interval(hours => $3)) RETURNING id`,
  [tenant, status, expired ? -1 : 1])).rows[0].id;
const read = async (id: string) => (await query<any>("SELECT status, version, expires_at FROM bms_pharmacy_assessments WHERE id=$1", [id])).rows[0];
const events = async (id: string) => (await query<any>(
  "SELECT action, previous_state, next_state FROM bms_pharmacy_assessment_events WHERE assessment_id=$1 ORDER BY id", [id])).rows;

test("an expired case closes with its event, or not at all, and other shops still close theirs", async () => {
  const stuck = await makeCase(broken, "COLLECTING_INFORMATION");
  const closed = await makeCase(healthy, "WAITING_FOR_PHARMACIST");
  const done = await makeCase(healthy, "APPROVED");
  const fresh = await makeCase(healthy, "DRAFT", false);
  await assert.rejects(expireStaleAssessments(), new RegExp(`1 shops not processed.*${broken}`, "s"));
  assert.equal((await read(stuck)).status, "COLLECTING_INFORMATION", "no evidence, so the case stays open for the next run");
  assert.equal((await read(closed)).status, "CLOSED");
  assert.deepEqual(await events(closed), [{ action: "assessment.expired", previous_state: "WAITING_FOR_PHARMACIST", next_state: "CLOSED" }]);
  assert.equal((await read(done)).status, "APPROVED");
  assert.equal((await read(fresh)).status, "DRAFT");
});

test("extending a case is saved only together with its event", async () => {
  const ok = await makeCase(healthy, "PHARMACIST_REVIEWING");
  assert.equal(await reopenAfterExpiry(healthy, ok, actor), true);
  assert.ok((await read(ok)).expires_at.getTime() > Date.now());
  assert.deepEqual((await events(ok)).map((row: any) => row.action), ["assessment.reopened_after_expiry"]);

  const refused = await makeCase(broken, "PHARMACIST_REVIEWING");
  const before = await read(refused);
  await assert.rejects(reopenAfterExpiry(broken, refused, actor), /FAKE event store unavailable/);
  assert.deepEqual(await read(refused), before);

  const closed = await makeCase(healthy, "CLOSED");
  assert.equal(await reopenAfterExpiry(healthy, closed, actor), false);
});
