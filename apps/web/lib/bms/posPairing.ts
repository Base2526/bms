// =============================================================
// One-time POS pairing codes (10.170, Local POS Server over LAN milestone M2)
// -------------------------------------------------------------
// The admin issues a short-lived, single-use code for one device; the register redeems it over
// TLS for that device's bearer token. Only redeeming rotates the token, and the code is consumed
// in the same transaction, so a photographed pairing QR is useless after one use or 10 minutes.
//
// Every failure to redeem (unknown, used, revoked, expired, device inactive) returns the same
// error so the endpoint is not an oracle for which codes exist.
//
// The pairing QR may also carry the shop CA's key pin (`fp`) for a Local POS Server whose LAN
// gateway uses a private CA. The pin comes from this server's own environment, written by
// `bms-retail-local-lan enable`; it is never taken from a request.
// =============================================================

import crypto from "crypto";
import type { PoolClient } from "pg";
import { isPairingCaPin, isPairingCode, pairingQrOrigin } from "@pos-core/pairingQr";
import { getClient, query } from "@/lib/db";
import { beginTenantTx } from "./tenant";
import { rotatePosDeviceTokenInTx } from "./pos";

export const POS_PAIRING_CODE_TTL_MINUTES = 10;

export type PosPairingTrust = { serverUrl: string | null; caPin: string | null };

export type IssuedPosPairingCode = PosPairingTrust & { code: string; expiresAt: string };

export type RedeemedPosPairing = {
  token: string;
  device: { id: string; code: string; name: string | null; locationId: string };
};

export class PosPairingError extends Error {
  constructor(
    readonly code: "PAIRING_CODE_INVALID" | "DEVICE_INACTIVE",
    message: string
  ) {
    super(message);
    this.name = "PosPairingError";
  }
}

const INVALID = () =>
  new PosPairingError("PAIRING_CODE_INVALID", "Pairing code is invalid, used or expired");

function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

/**
 * The origin and CA pin to advertise in pairing QRs. Both come from server configuration only.
 * An invalid origin disables both (a pin is meaningless without the origin it protects), and an
 * invalid pin is dropped rather than advertised, so bad configuration never widens trust.
 */
export function posPairingTrust(env: Record<string, string | undefined> = process.env): PosPairingTrust {
  const rawOrigin = env.BMS_POS_PAIRING_ORIGIN?.trim() ?? "";
  const serverUrl = rawOrigin ? pairingQrOrigin(rawOrigin) : null;
  if (!serverUrl) return { serverUrl: null, caPin: null };
  const rawPin = env.BMS_POS_PAIRING_CA_PIN?.trim() ?? "";
  return { serverUrl, caPin: rawPin && isPairingCaPin(rawPin) ? rawPin : null };
}

async function rollbackQuietly(client: PoolClient) {
  await client.query("ROLLBACK").catch(() => undefined);
}

/**
 * Issue a pairing code for one device. Revokes that device's previous unused code in the same
 * transaction; does not touch the device token. Returns null when the device is not in this
 * tenant. The code is returned once; only its hash is stored, and the audit row carries neither.
 */
export async function issuePosPairingCode(
  tenantId: string,
  deviceId: string,
  writeContext?: { editorId?: string | number | null; auditActor?: string | null },
  env: Record<string, string | undefined> = process.env
): Promise<IssuedPosPairingCode | null> {
  const code = `pcd_${crypto.randomBytes(24).toString("base64url")}`;
  const actor = writeContext?.auditActor ?? String(writeContext?.editorId ?? "system");
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId, { editorId: writeContext?.editorId });
    // Lock the device row: two admins issuing at once serialize here instead of racing the
    // one-open-code index.
    const device = await client.query<{ active: boolean }>(
      `SELECT active FROM bms_pos_devices WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
      [tenantId, deviceId]
    );
    if (!device.rowCount) {
      await rollbackQuietly(client);
      return null;
    }
    if (!device.rows[0].active) {
      await rollbackQuietly(client);
      throw new PosPairingError("DEVICE_INACTIVE", "This register is inactive");
    }
    await client.query(
      `UPDATE bms_pos_pairing_codes SET revoked_at = now()
        WHERE tenant_id = $1 AND device_id = $2 AND consumed_at IS NULL AND revoked_at IS NULL`,
      [tenantId, deviceId]
    );
    const inserted = await client.query<{ expires_at: Date }>(
      `INSERT INTO bms_pos_pairing_codes (tenant_id, device_id, code_hash, created_by, expires_at)
       VALUES ($1, $2, $3, $4, now() + make_interval(mins => $5::int))
       RETURNING expires_at`,
      [tenantId, deviceId, sha256Hex(code), actor, POS_PAIRING_CODE_TTL_MINUTES]
    );
    await client.query(
      `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
       VALUES ($1, $2, 'pos.device.pairing_code.issue', $3, '{}'::jsonb)`,
      [tenantId, actor, deviceId]
    );
    await client.query("COMMIT");
    return {
      code,
      expiresAt: new Date(inserted.rows[0].expires_at).toISOString(),
      ...posPairingTrust(env),
    };
  } catch (error) {
    await rollbackQuietly(client);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Redeem a pairing code: consume it, rotate the device token and audit, all in one tenant
 * transaction. The previous token of that device stops working on commit.
 */
export async function redeemPosPairingCode(rawCode: unknown): Promise<RedeemedPosPairing> {
  const code = typeof rawCode === "string" ? rawCode.trim() : "";
  if (!isPairingCode(code)) throw INVALID();
  const codeHash = sha256Hex(code);
  // The register does not know its tenant yet. Like authenticatePosDevice(), find the owner by
  // hash first; everything after this runs inside that tenant's transaction.
  const owner = await query<{ tenant_id: string }>(
    `SELECT tenant_id FROM bms_pos_pairing_codes WHERE code_hash = $1`,
    [codeHash]
  );
  const tenantId = owner.rows[0]?.tenant_id;
  if (!tenantId) throw INVALID();

  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId);
    const found = await client.query<{
      id: string; device_id: string; device_code: string; device_name: string | null; location_id: string;
    }>(
      `SELECT c.id, c.device_id, d.code AS device_code, d.name AS device_name, d.location_id
         FROM bms_pos_pairing_codes c
         JOIN bms_pos_devices d ON d.tenant_id = c.tenant_id AND d.id = c.device_id
        WHERE c.tenant_id = $1 AND c.code_hash = $2
          AND c.consumed_at IS NULL AND c.revoked_at IS NULL AND c.expires_at > now()
          AND d.active
        FOR UPDATE OF c, d`,
      [tenantId, codeHash]
    );
    const row = found.rows[0];
    if (!row) {
      await rollbackQuietly(client);
      throw INVALID();
    }
    await client.query(
      `UPDATE bms_pos_pairing_codes SET consumed_at = now() WHERE tenant_id = $1 AND id = $2`,
      [tenantId, row.id]
    );
    const token = await rotatePosDeviceTokenInTx(client, tenantId, row.device_id);
    if (!token) {
      await rollbackQuietly(client);
      throw INVALID();
    }
    await client.query(
      `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
       VALUES ($1, 'pos-device', 'pos.device.pairing_code.redeem', $2, '{}'::jsonb)`,
      [tenantId, row.device_id]
    );
    await client.query("COMMIT");
    return {
      token,
      device: { id: row.device_id, code: row.device_code, name: row.device_name, locationId: row.location_id },
    };
  } catch (error) {
    await rollbackQuietly(client);
    throw error;
  } finally {
    client.release();
  }
}
