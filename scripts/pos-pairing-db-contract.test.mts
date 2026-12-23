// =============================================================
// One-time POS pairing codes (10.170) against a real PostgreSQL schema.
// -------------------------------------------------------------
// Writes rows, so it runs only on a disposable database: the name must contain "test" or
// BMS_POS_PAIRING_DISPOSABLE_DB=1 must be set. It creates its own FAKE-PAIR-* device in an
// existing tenant and deletes that device (and, by cascade, its codes) afterwards.
//
//   POSTGRES_DB=bms_pairing_test_… node scripts/run-contract-tests.mjs db pos-pairing
// =============================================================

import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import { getClient, query } from "../apps/web/lib/db.ts";
import { authenticatePosDevice, issuePosDeviceToken } from "../apps/web/lib/bms/pos.ts";
import { issuePosPairingCode, PosPairingError, redeemPosPairingCode } from "../apps/web/lib/bms/posPairing.ts";

const disposable = /test/i.test(process.env.POSTGRES_DB ?? "") || process.env.BMS_POS_PAIRING_DISPOSABLE_DB === "1";
const skip = disposable ? false : "needs a disposable database (name containing 'test' or BMS_POS_PAIRING_DISPOSABLE_DB=1)";

const sha = (value: string) => crypto.createHash("sha256").update(value, "utf8").digest("hex");
const invalid = (error: unknown) => error instanceof PosPairingError && error.code === "PAIRING_CODE_INVALID";
const env = { BMS_POS_PAIRING_ORIGIN: "https://192.168.1.10", BMS_POS_PAIRING_CA_PIN: `sha256/${"A".repeat(43)}=` };

async function withDevice(run: (f: { tenant: string; device: string }) => Promise<void>) {
  const location = await query<{ tenant_id: string; id: string }>(
    `SELECT tenant_id, id FROM bms_locations ORDER BY created_at LIMIT 1`
  );
  assert.ok(location.rows[0], "the disposable database needs at least one location");
  const { tenant_id: tenant, id: locationId } = location.rows[0];
  const created = await query<{ id: string }>(
    `INSERT INTO bms_pos_devices (tenant_id, location_id, code, name)
     VALUES ($1, $2, $3, 'pairing contract') RETURNING id`,
    [tenant, locationId, `FAKE-PAIR-${crypto.randomBytes(4).toString("hex")}`]
  );
  const device = created.rows[0].id;
  try {
    await run({ tenant, device });
  } finally {
    await query(`DELETE FROM bms_pos_devices WHERE tenant_id = $1 AND id = $2`, [tenant, device]);
  }
}

const tokenHash = async (tenant: string, device: string) =>
  (await query<{ token_hash: string | null }>(
    `SELECT token_hash FROM bms_pos_devices WHERE tenant_id = $1 AND id = $2`, [tenant, device]
  )).rows[0].token_hash;

test("issue does not rotate the token, revokes the previous code and audits without secrets", { skip }, () =>
  withDevice(async ({ tenant, device }) => {
    await query(`UPDATE bms_pos_devices SET token_hash = $3 WHERE tenant_id = $1 AND id = $2`,
      [tenant, device, sha("pos_existing-register-token-for-contract")]);
    const first = await issuePosPairingCode(tenant, device, { auditActor: "contract" }, env);
    assert.ok(first);
    assert.match(first.code, /^pcd_[A-Za-z0-9_-]{32}$/);
    const ttl = Date.parse(first.expiresAt) - Date.now();
    assert.ok(ttl > 9 * 60_000 && ttl <= 10 * 60_000 + 5_000, `ttl ${ttl}`);
    assert.equal(first.serverUrl, "https://192.168.1.10");
    assert.equal(first.caPin, env.BMS_POS_PAIRING_CA_PIN);
    assert.equal(await tokenHash(tenant, device), sha("pos_existing-register-token-for-contract"));

    const second = await issuePosPairingCode(tenant, device, { auditActor: "contract" }, {});
    assert.ok(second);
    assert.deepEqual([second.serverUrl, second.caPin], [null, null], "no configuration, no advertised trust");
    const codes = await query<{ open: number; revoked: number; plain: number }>(
      `SELECT COUNT(*) FILTER (WHERE consumed_at IS NULL AND revoked_at IS NULL)::int AS open,
              COUNT(*) FILTER (WHERE revoked_at IS NOT NULL)::int AS revoked,
              COUNT(*) FILTER (WHERE code_hash IN ($3, $4))::int AS plain
         FROM bms_pos_pairing_codes WHERE tenant_id = $1 AND device_id = $2`,
      [tenant, device, first.code, second.code]
    );
    assert.deepEqual(codes.rows[0], { open: 1, revoked: 1, plain: 0 }, "only hashes are stored");
    await assert.rejects(redeemPosPairingCode(first.code), invalid, "a revoked code is unusable");

    const audits = await query<{ action: string; meta: unknown }>(
      `SELECT action, meta FROM bms_audit_log
        WHERE tenant_id = $1 AND target = $2 AND action LIKE 'pos.device.pairing_code.%'`,
      [tenant, device]
    );
    assert.equal(audits.rows.length, 2);
    assert.ok(audits.rows.every((row) => JSON.stringify(row.meta) === "{}"));
  }));

test("issuing a new token by hand cancels the open pairing code", { skip }, () =>
  withDevice(async ({ tenant, device }) => {
    const code = await issuePosPairingCode(tenant, device, { auditActor: "contract" });
    assert.ok(code);
    assert.ok(await issuePosDeviceToken(tenant, device));
    const current = await tokenHash(tenant, device);
    await assert.rejects(redeemPosPairingCode(code.code), invalid, "an old QR must not replace the token just typed in");
    assert.equal(await tokenHash(tenant, device), current);
  }));

test("redeem consumes once, rotates the token and the new token authenticates", { skip }, () =>
  withDevice(async ({ tenant, device }) => {
    const issued = await issuePosPairingCode(tenant, device, { auditActor: "contract" });
    assert.ok(issued);
    const redeemed = await redeemPosPairingCode(issued.code);
    assert.match(redeemed.token, /^pos_[A-Za-z0-9_-]{43}$/);
    assert.equal(redeemed.device.id, device);
    assert.equal(await tokenHash(tenant, device), sha(redeemed.token));
    const authenticated = await authenticatePosDevice(redeemed.token);
    assert.equal(authenticated?.id, device);
    assert.equal(authenticated?.tenantId, tenant);
    await assert.rejects(redeemPosPairingCode(issued.code), invalid, "second use");
    const redeemAudit = await query<{ actor: string; meta: unknown }>(
      `SELECT actor, meta FROM bms_audit_log
        WHERE tenant_id = $1 AND target = $2 AND action = 'pos.device.pairing_code.redeem'`,
      [tenant, device]
    );
    assert.deepEqual(redeemAudit.rows.map((r) => [r.actor, JSON.stringify(r.meta)]), [["pos-device", "{}"]]);
  }));

test("concurrent redeems of one code produce exactly one token", { skip }, () =>
  withDevice(async ({ tenant, device }) => {
    const issued = await issuePosPairingCode(tenant, device, { auditActor: "contract" });
    assert.ok(issued);
    const results = await Promise.allSettled([1, 2, 3, 4].map(() => redeemPosPairingCode(issued.code)));
    const won = results.filter((r) => r.status === "fulfilled");
    assert.equal(won.length, 1);
    assert.ok(results.filter((r) => r.status === "rejected").every((r) => invalid((r as PromiseRejectedResult).reason)));
    assert.equal(await tokenHash(tenant, device), sha((won[0] as PromiseFulfilledResult<{ token: string }>).value.token));
  }));

test("expired codes, inactive devices and malformed input are all the same invalid code", { skip }, () =>
  withDevice(async ({ tenant, device }) => {
    const expired = `pcd_${crypto.randomBytes(24).toString("base64url")}`;
    await query(
      `INSERT INTO bms_pos_pairing_codes (tenant_id, device_id, code_hash, created_at, expires_at)
       VALUES ($1, $2, $3, now() - interval '20 minutes', now() - interval '10 minutes')`,
      [tenant, device, sha(expired)]
    );
    await assert.rejects(redeemPosPairingCode(expired), invalid);
    for (const bad of ["", "pcd_short", `pos_${"a".repeat(43)}`, null, 42, `pcd_${"x".repeat(32)} `]) {
      await assert.rejects(redeemPosPairingCode(bad), invalid, String(bad));
    }
    await assert.rejects(redeemPosPairingCode(`pcd_${crypto.randomBytes(24).toString("base64url")}`), invalid);

    await query(`UPDATE bms_pos_pairing_codes SET revoked_at = now() WHERE tenant_id = $1 AND device_id = $2`, [tenant, device]);
    const open = await issuePosPairingCode(tenant, device, { auditActor: "contract" });
    assert.ok(open);
    await query(`UPDATE bms_pos_devices SET active = false WHERE tenant_id = $1 AND id = $2`, [tenant, device]);
    await assert.rejects(redeemPosPairingCode(open.code), invalid, "inactive device");
    await assert.rejects(issuePosPairingCode(tenant, device, { auditActor: "contract" }),
      (e: unknown) => e instanceof PosPairingError && e.code === "DEVICE_INACTIVE");
    assert.equal(await issuePosPairingCode(tenant, crypto.randomUUID(), { auditActor: "contract" }), null);
  }));

test("the schema refuses long-lived codes and a second open code per device", { skip }, () =>
  withDevice(async ({ tenant, device }) => {
    await assert.rejects(query(
      `INSERT INTO bms_pos_pairing_codes (tenant_id, device_id, code_hash, expires_at)
       VALUES ($1, $2, $3, now() + interval '31 minutes')`, [tenant, device, sha("too-long")]
    ), /bms_pos_pairing_codes_expiry_window/);
    await query(
      `INSERT INTO bms_pos_pairing_codes (tenant_id, device_id, code_hash, expires_at)
       VALUES ($1, $2, $3, now() + interval '5 minutes')`, [tenant, device, sha("open-1")]
    );
    await assert.rejects(query(
      `INSERT INTO bms_pos_pairing_codes (tenant_id, device_id, code_hash, expires_at)
       VALUES ($1, $2, $3, now() + interval '5 minutes')`, [tenant, device, sha("open-2")]
    ), /uq_bms_pos_pairing_codes_open_per_device/);
  }));

test("another tenant cannot see a tenant's pairing codes under RLS", { skip }, () =>
  withDevice(async ({ tenant, device }) => {
    assert.ok(await issuePosPairingCode(tenant, device, { auditActor: "contract" }));
    const client = await getClient();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL ROLE bms_app");
      await client.query("SELECT set_config('bms.tenant_id', $1, true)", [crypto.randomUUID()]);
      const visible = await client.query(`SELECT COUNT(*)::int AS n FROM bms_pos_pairing_codes WHERE device_id = $1`, [device]);
      assert.equal(visible.rows[0].n, 0);
      await client.query("SELECT set_config('bms.tenant_id', $1, true)", [tenant]);
      const own = await client.query(`SELECT COUNT(*)::int AS n FROM bms_pos_pairing_codes WHERE device_id = $1`, [device]);
      assert.equal(own.rows[0].n, 1);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  }));
