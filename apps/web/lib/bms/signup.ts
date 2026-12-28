// =============================================================
// BMS SaaS — self-serve signup (สร้างร้าน + เจ้าของร้าน)
// -------------------------------------------------------------
// เก็บคำขอไว้ก่อน แล้วสร้าง tenant + owner ในทรานแซกชันเดียวหลังยืนยันอีเมล
// ผู้สร้างร้านที่ยืนยันตัวตนแล้วเป็น Administrator ของร้านนั้น
// =============================================================

import crypto from "crypto";
import bcrypt from "bcryptjs";
import { getClient } from "@/lib/db";
import { getLatestEmailTemplate, renderEmailTemplate } from "@/lib/emailTemplates";
import { sendEmail } from "@/lib/mailer";
import { validateEmail, validateNewPassword } from "@/lib/auth/identity";
import { verifySocialIdentity } from "@/lib/auth/social";
import { archetypeToBusinessType, isValidShopArchetype, normalizeShopArchetype } from "./shopArchetypes";
import { isRetailLocalDeployment } from "./deploymentMode";
import { DEFAULT_LOCATION_CODE } from "./locations";
import { assertSocialAuthAvailable } from "./socialAuthSettings";
import { recordPackageSignup } from "./packageMetrics";

function slugify(name: string): string {
  const base = name.trim().toLowerCase()
    .replace(/[^a-z0-9ก-๙]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "shop";
  return base;
}

export type SignupInput = {
  shopName: string;
  name?: string;
  email: string;
  password: string;
  businessArchetype?: string | null;
};

function parseShopChoice(input: { shopName: unknown; businessArchetype?: unknown }):
  { shopName: string; businessArchetype: string | null } | null {
  if (typeof input.shopName !== "string" ||
      (input.businessArchetype != null && typeof input.businessArchetype !== "string")) return null;
  const shopName = input.shopName.trim();
  const rawArchetype = typeof input.businessArchetype === "string" ? input.businessArchetype.trim() : "";
  if (!shopName || shopName.length > 120 || !isValidShopArchetype(rawArchetype)) return null;
  return { shopName, businessArchetype: normalizeShopArchetype(rawArchetype) };
}

export function parseEmailShopSignupInput(input: SignupInput):
  { shopName: string; ownerName: string | null; email: string; password: string; businessArchetype: string | null } | null {
  const shop = parseShopChoice(input);
  const email = validateEmail(input.email);
  const password = validateNewPassword(input.password);
  if (input.name != null && typeof input.name !== "string") return null;
  const ownerName = input.name?.trim() || null;
  if (!shop || !email.ok || !password.ok || (ownerName?.length ?? 0) > 120) return null;
  return { ...shop, ownerName, email: email.value, password: password.value };
}
export type SignupResult =
  | { status: "PENDING_VERIFICATION" }
  | { status: "VERIFIED"; tenantId: string; slug: string; user: SignupUser }
  | { status: "EMAIL_TAKEN" }
  | { status: "INVALID" };

export type VerifyShopSignupResult =
  | { status: "VERIFIED"; tenantId: string; slug: string }
  | { status: "INVALID_OR_EXPIRED" }
  | { status: "EMAIL_TAKEN" };

const VERIFY_EXPIRY_MINUTES = 30;

type SignupUser = {
  id: string;
  name: string;
  email: string;
  role: string;
  tenant_id: string | null;
  is_platform_admin?: boolean | null;
  admin_session_version?: number | string | null;
};

function tokenHash(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

async function createShopOwnerInTx(
  client: Awaited<ReturnType<typeof getClient>>,
  input: {
    shopName: string;
    ownerName: string | null;
    email: string;
    passwordHash: string;
    businessArchetype: string | null;
    provider?: string | null;
    providerId?: string | null;
    avatar?: string | null;
  }
) {
  const businessArchetype = normalizeShopArchetype(input.businessArchetype);
  const businessType = archetypeToBusinessType(businessArchetype);

  const baseSlug = slugify(input.shopName);
  let tenantId = "";
  let slug = "";
  for (let n = 0; n < 100; n++) {
    const candidate = n === 0 ? baseSlug : `${baseSlug}-${n}`;
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO bms_tenants (name, slug, plan)
       VALUES ($1, $2, 'free') ON CONFLICT (slug) DO NOTHING RETURNING id`,
      [input.shopName, candidate]
    );
    if (inserted.rows[0]) {
      tenantId = inserted.rows[0].id;
      slug = candidate;
      break;
    }
  }
  if (!tenantId) throw new Error("Unable to allocate a unique shop slug");

  const roleRes = await client.query<{ id: string }>(
    `SELECT id FROM roles WHERE name = 'Administrator' AND is_active LIMIT 1`
  );
  const roleId = roleRes.rows[0]?.id;
  if (!roleId) throw new Error("Administrator role is missing after migrations");
  await client.query(
    `INSERT INTO bms_role_permissions (tenant_id, role_id, permission)
     SELECT $1, role_id, permission FROM bms_role_permissions
      WHERE tenant_id = '11111111-1111-1111-1111-111111111111'
     ON CONFLICT DO NOTHING`,
    [tenantId]
  );
  const userResult = await client.query<SignupUser>(
    `INSERT INTO users
       (name, username, email, role, role_id, tenant_id, password_hash, is_email_verified,
        provider, provider_id, avatar)
     VALUES ($1, $2, $2, 'Administrator', $3, $4, $5, TRUE, $6, $7, $8)
     RETURNING *`,
    [
      input.ownerName || input.shopName,
      input.email,
      roleId,
      tenantId,
      input.passwordHash,
      input.provider || "password",
      input.providerId || null,
      input.avatar || null,
    ]
  );
  await client.query(
    `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
     VALUES ($1, $2, 'shop.signup.owner_created', $3, $4::jsonb)`,
    [tenantId, userResult.rows[0].id, userResult.rows[0].id, JSON.stringify({ role: "Administrator" })]
  );
  await client.query(
    // ไม่มีสกุลเงิน = เบิกบุฟเฟต์/ต้นทุนสต็อก/กำไรสุทธิปฏิเสธทั้งหมด; แพลตฟอร์มคิดเงินเป็นบาท เจ้าของแก้ได้ที่หน้าตั้งค่า
    `INSERT INTO bms_store_profile (tenant_id, business_type, business_archetype, currency)
     VALUES ($1, $2, $3, 'THB')
     ON CONFLICT (tenant_id) DO UPDATE SET
       business_type = COALESCE(bms_store_profile.business_type, EXCLUDED.business_type),
       business_archetype = COALESCE(bms_store_profile.business_archetype, EXCLUDED.business_archetype),
       currency = COALESCE(bms_store_profile.currency, EXCLUDED.currency),
       updated_at = now()`,
    [tenantId, businessType, businessArchetype]
  );
  // ร้านต้องมีสำนักงานใหญ่ตั้งแต่แรก: ไม่มีสาขา = ใส่สต็อก/จับคู่ POS ไม่ได้ และหน้าเพิ่มสาขา
  // สร้าง 00000 เองไม่ได้โดยตั้งใจ (upsertLocation) — ใช้ชื่อแบบเดียวกับ testShop/localProvisioning
  await client.query(
    `INSERT INTO bms_locations (tenant_id, code, name, branch_code, is_head_office)
     VALUES ($1, $2, $3, '00000', TRUE)`,
    [tenantId, DEFAULT_LOCATION_CODE, `${input.shopName} สาขาหลัก`]
  );

  return { tenantId, slug, user: userResult.rows[0] };
}

export async function signupShop(input: SignupInput): Promise<SignupResult> {
  // Retail Local is intentionally one provisioned shop. Keeping the public SaaS
  // signup active would silently turn one local installation into a second
  // multi-tenant platform without backup/licensing/support boundaries for it.
  if (isRetailLocalDeployment()) return { status: "INVALID" };
  const parsed = parseEmailShopSignupInput(input);
  if (!parsed) return { status: "INVALID" };
  const { shopName, email, password, ownerName, businessArchetype } = parsed;

  const rawToken = crypto.randomBytes(32).toString("hex");
  const hash = await bcrypt.hash(password, 10);
  const client = await getClient();
  try {
    await client.query("BEGIN");

    const exists = await client.query(`SELECT 1 FROM users WHERE lower(email) = $1`, [email]);
    if (exists.rowCount) {
      await client.query("ROLLBACK");
      return { status: "EMAIL_TAKEN" };
    }

    await client.query(
      `INSERT INTO bms_pending_shop_signups
         (email, shop_name, owner_name, password_hash, token_hash, expires_at, business_archetype)
       VALUES ($1, $2, $3, $4, $5, now() + ($6 * interval '1 minute'), $7)`,
      [email, shopName, ownerName, hash, tokenHash(rawToken), VERIFY_EXPIRY_MINUTES, businessArchetype]
    );

    await client.query("COMMIT");
  } catch (err) {
    try { await client.query("ROLLBACK"); } catch {}
    if ((err as any)?.code === "23505") return { status: "EMAIL_TAKEN" };
    throw err;
  } finally {
    client.release();
  }

  const baseUrl = process.env.NEXT_PUBLIC_BASE_URL;
  if (!baseUrl) throw new Error("Missing NEXT_PUBLIC_BASE_URL");
  const tpl = await getLatestEmailTemplate("auth.shop_verify", "th");
  const verifyUrl = `${baseUrl.replace(/\/$/, "")}/verify-email?token=${encodeURIComponent(rawToken)}`;
  const rendered = renderEmailTemplate(tpl, {
    user_name: ownerName || shopName,
    shop_name: shopName,
    verify_url: verifyUrl,
    expiry_minutes: VERIFY_EXPIRY_MINUTES,
  });
  await sendEmail({ to: email, ...rendered }, { category: "auth", triggeredBy: "signup:verify-email" });
  return { status: "PENDING_VERIFICATION" };
}

export async function signupShopWithSocial(input: {
  shopName: string;
  businessArchetype?: string | null;
  provider: string;
  accessToken: string;
}): Promise<SignupResult> {
  if (isRetailLocalDeployment()) return { status: "INVALID" };
  const provider = await assertSocialAuthAvailable(input.provider, "SHOP_SIGNUP");
  const shop = parseShopChoice(input);
  if (!shop) {
    return { status: "INVALID" };
  }
  const { shopName, businessArchetype } = shop;

  const social = await verifySocialIdentity(provider, input.accessToken);
  if (!social?.email_verified) return { status: "INVALID" };
  const emailResult = validateEmail(social.email);
  if (!emailResult.ok) return { status: "INVALID" };
  const email = emailResult.value;

  const passwordHash = await bcrypt.hash(crypto.randomBytes(32).toString("hex"), 10);
  const client = await getClient();
  try {
    await client.query("BEGIN");
    await client.query(`SELECT pg_advisory_xact_lock(hashtext(lower($1)))`, [email]);

    const exists = await client.query(
      `SELECT 1 FROM users
        WHERE lower(btrim(email)) = $1
           OR (lower(COALESCE(provider, '')) = $2 AND provider_id = $3)
        LIMIT 1`,
      [email, social.provider, social.provider_id],
    );
    if (exists.rowCount) {
      await client.query("ROLLBACK");
      return { status: "EMAIL_TAKEN" };
    }

    const created = await createShopOwnerInTx(client, {
      shopName,
      ownerName: social.name || null,
      email,
      passwordHash,
      businessArchetype,
      provider: social.provider,
      providerId: social.provider_id,
      avatar: social.picture || null,
    });

    await client.query("COMMIT");
    await recordPackageSignup(created.tenantId, client);
    return { status: "VERIFIED", ...created };
  } catch (err) {
    try { await client.query("ROLLBACK"); } catch {}
    if ((err as any)?.code === "23505") return { status: "EMAIL_TAKEN" };
    throw err;
  } finally {
    client.release();
  }
}

export async function verifyPendingShopSignup(rawToken: string): Promise<VerifyShopSignupResult> {
  if (isRetailLocalDeployment()) return { status: "INVALID_OR_EXPIRED" };
  if (!rawToken || rawToken.length > 256) return { status: "INVALID_OR_EXPIRED" };

  const client = await getClient();
  try {
    await client.query("BEGIN");
    const pendingResult = await client.query<{
      id: string; email: string; shop_name: string; owner_name: string | null; password_hash: string;
      business_archetype: string | null;
    }>(
      `SELECT id, email, shop_name, owner_name, password_hash, business_archetype
         FROM bms_pending_shop_signups
        WHERE token_hash = $1 AND verified_at IS NULL AND expires_at > now()
        FOR UPDATE`,
      [tokenHash(rawToken)]
    );
    const pending = pendingResult.rows[0];
    if (!pending) {
      await client.query("ROLLBACK");
      return { status: "INVALID_OR_EXPIRED" };
    }
    // A choice that was withdrawn while the verification email was in flight
    // cannot create a newly unsupported shop during a rolling deployment.
    if (!isValidShopArchetype(pending.business_archetype)) {
      await client.query("ROLLBACK");
      return { status: "INVALID_OR_EXPIRED" };
    }

    // Serialize different valid tokens for the same email so only one can create an account.
    await client.query(`SELECT pg_advisory_xact_lock(hashtext(lower($1)))`, [pending.email]);
    const exists = await client.query(`SELECT 1 FROM users WHERE lower(email) = lower($1)`, [pending.email]);
    if (exists.rowCount) {
      await client.query(
        `UPDATE bms_pending_shop_signups SET verified_at = now(), updated_at = now() WHERE id = $1`,
        [pending.id]
      );
      await client.query("COMMIT");
      return { status: "EMAIL_TAKEN" };
    }

    const created = await createShopOwnerInTx(client, {
      shopName: pending.shop_name,
      ownerName: pending.owner_name,
      email: pending.email,
      passwordHash: pending.password_hash,
      businessArchetype: pending.business_archetype,
    });
    await client.query(
      `UPDATE bms_pending_shop_signups
          SET verified_at = now(), tenant_id = $2, updated_at = now()
        WHERE id = $1`,
      [pending.id, created.tenantId]
    );
    await client.query(
      `UPDATE bms_pending_shop_signups
          SET verified_at = now(), updated_at = now()
        WHERE lower(email) = lower($1) AND verified_at IS NULL AND id <> $2`,
      [pending.email, pending.id]
    );
    await client.query("COMMIT");
    await recordPackageSignup(created.tenantId, client);
    return { status: "VERIFIED", tenantId: created.tenantId, slug: created.slug };
  } catch (err) {
    try { await client.query("ROLLBACK"); } catch {}
    throw err;
  } finally {
    client.release();
  }
}
