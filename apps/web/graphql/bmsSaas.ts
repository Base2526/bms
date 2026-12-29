// GraphQL resolver — BMS SaaS: signup (public) + billing (admin)
import { GraphQLError } from "graphql/error";
import { requireAuth } from "@/lib/auth";
import { query } from "@/lib/db";
import { getTenantId } from "@/lib/bms/tenant";
import { myPermissions } from "@/lib/bms/permissions";
import { listPlans, getTenantPlan, getUsage, changePlan } from "@/lib/bms/plans";
import { getTenantFeatureAccess } from "@/lib/bms/featureAccess";
import { getTenantEntitlements } from "@/lib/bms/entitlements";
import { getPackageMetrics } from "@/lib/bms/packageMetrics";
import { signupShop, signupShopWithSocial, verifyPendingShopSignup } from "@/lib/bms/signup";
import { audit } from "@/lib/bms/audit";
import { recordSecurityEvent, recordSecurityEventBestEffort } from "@/lib/bms/securityEvents";
import { getServerAbout, knownServerRelease } from "@/lib/bms/serverVersions";
import { isPlatformAdmin, requirePlatformAdmin, listTenants, setTenantActive, deleteTenant } from "@/lib/bms/platform";
import { cookies } from "next/headers";
import { signActTenant, ACT_TENANT_COOKIE } from "@/lib/auth/token";
import { issueAdminSession } from "@/lib/auth/adminSession";
import { secureSessionCookie } from "@/lib/auth/sessionCookie";
import { enforceAuthRateLimit } from "@/lib/auth/rateLimit";
import { normalizeEmail } from "@/lib/auth/identity";
import {
  getSocialAuthAvailability,
  listSocialAuthSettings,
  updateSocialAuthSetting,
} from "@/lib/bms/socialAuthSettings";

function requireTenantAdmin(ctx: any) {
  const auth = requireAuth(ctx);
  if (auth.scope !== "admin") {
    throw new GraphQLError("Admin only", { extensions: { code: "FORBIDDEN", http: { status: 403 } } });
  }
}

export const bmsSaasResolvers = {
  Query: {
    async bmsEntitlements(_p: unknown, _a: unknown, ctx: any) {
      requireTenantAdmin(ctx);
      return getTenantEntitlements(getTenantId(ctx));
    },
    async bmsPackageMetrics(_p: unknown, args: { from: string; to: string }, ctx: any) {
      await requirePlatformAdmin(ctx);
      try { return await getPackageMetrics(args.from, args.to); }
      catch (error) {
        if (error instanceof RangeError) throw new GraphQLError(error.message, { extensions: { code: "BAD_USER_INPUT" } });
        throw error;
      }
    },
    async bmsFeatureAccess(_p: unknown, _a: unknown, ctx: any) {
      requireTenantAdmin(ctx);
      return getTenantFeatureAccess(getTenantId(ctx));
    },
    // public — ไม่ต้อง auth (โชว์ราคาแพ็กเกจที่หน้าแรก/landing page)
    async bmsPublicPlans() {
      return listPlans();
    },
    async socialAuthAvailability(_p: unknown, args: { surface: string }) {
      return getSocialAuthAvailability(args.surface);
    },
    async bmsBilling(_p: unknown, _a: unknown, ctx: any) {
      requireTenantAdmin(ctx);
      const tid = getTenantId(ctx);
      const [plan, usage, plans] = await Promise.all([getTenantPlan(tid), getUsage(tid), listPlans()]);
      return { plan, usage, plans };
    },

    // ===== โปรไฟล์ของ admin ที่ล็อกอินอยู่ (อ่านสดจาก DB) =====
    async bmsMe(_p: unknown, _a: unknown, ctx: any) {
      const auth = requireAuth(ctx);
      if (auth.scope !== "admin") {
        throw new GraphQLError("Admin only", { extensions: { code: "FORBIDDEN", http: { status: 403 } } });
      }
      const u = await query<any>(
        `SELECT id, name, username, email, phone, avatar, role, language, gender,
                theme_preference, tenant_id, is_platform_admin, is_available, created_at
           FROM users WHERE id = $1`,
        [auth.author_id]
      );
      const user = u.rows[0];
      if (!user) {
        throw new GraphQLError("ไม่พบผู้ใช้", { extensions: { code: "NOT_FOUND", http: { status: 404 } } });
      }
      let tenant = null;
      if (user.tenant_id) {
        const t = await query<any>(
          `SELECT id, name, slug, plan FROM bms_tenants WHERE id = $1`,
          [user.tenant_id]
        );
        tenant = t.rows[0] ?? null;
      }
      const permissions = await myPermissions(ctx);
      return {
        id: user.id,
        name: user.name,
        username: user.username,
        email: user.email,
        phone: user.phone,
        avatar: user.avatar,
        role: user.role,
        language: user.language,
        gender: user.gender ?? null,
        themePreference: user.theme_preference || "system",
        is_platform_admin: user.is_platform_admin === true,
        is_available: user.is_available !== false,
        // pg คืน Date object — ต้องแปลงเป็น ISO string เอง (ไม่งั้น GraphQLString.serialize จะได้ epoch number ผิดรูปแบบ)
        created_at: user.created_at instanceof Date ? user.created_at.toISOString() : (user.created_at ?? null),
        tenant,
        permissions,
      };
    },

    // ===== Platform admin (เจ้าของแพลตฟอร์ม — ข้ามร้าน) =====
    async bmsIsPlatformAdmin(_p: unknown, _a: unknown, ctx: any) {
      return isPlatformAdmin(ctx);
    },
    async bmsServerRelease(_p: unknown, _a: unknown, ctx: any) {
      await requirePlatformAdmin(ctx);
      return knownServerRelease();
    },
    async bmsServerAbout(_p: unknown, _a: unknown, ctx: any) {
      await requirePlatformAdmin(ctx);
      return getServerAbout();
    },
    async bmsTenants(_p: unknown, _a: unknown, ctx: any) {
      await requirePlatformAdmin(ctx);
      return listTenants();
    },
    async bmsSocialAuthSettings(_p: unknown, _a: unknown, ctx: any) {
      await requirePlatformAdmin(ctx);
      return listSocialAuthSettings();
    },
    // ร้านที่ platform admin กำลัง "เข้าดู" อยู่ (null = ไม่ได้ impersonate) — ใช้โชว์ banner
    async bmsActingTenant(_p: unknown, _a: unknown, ctx: any) {
      const actId = ctx?.admin?.__actingTenantId;
      if (!actId) return null;
      const r = await query<any>(`SELECT id, name, slug FROM bms_tenants WHERE id = $1`, [actId]);
      return r.rows[0] ?? null;
    },
  },
  Mutation: {
    // public — ไม่ต้อง auth (สมัครใช้งานเอง)
    async bmsSignup(
      _p: unknown,
      args: { shopName: string; name?: string; email: string; password: string; businessArchetype?: string | null },
      ctx: any,
    ) {
      await enforceAuthRateLimit(
        ctx, "shop-signup", normalizeEmail(args.email), 3, 20, 60 * 60_000,
      );
      return signupShop({
        shopName: args.shopName,
        name: args.name,
        email: args.email,
        password: args.password,
        businessArchetype: args.businessArchetype,
      });
    },
    async bmsSignupWithSocial(
      _p: unknown,
      args: { shopName: string; businessArchetype?: string | null; provider: string; accessToken: string },
      ctx: any,
    ) {
      await enforceAuthRateLimit(
        ctx,
        "shop-signup-social",
        `${String(args.provider ?? "unknown")}:${String(args.accessToken ?? "").slice(0, 8192)}`,
        5,
        20,
        60 * 60_000,
      );
      const result = await signupShopWithSocial({
        shopName: args.shopName,
        businessArchetype: args.businessArchetype,
        provider: args.provider,
        accessToken: args.accessToken,
      });
      if (result.status !== "VERIFIED") return result;

      const token = await issueAdminSession(result.user, "SHOP_SIGNUP");
      return { ...result, token };
    },
    async bmsVerifyShopSignup(_p: unknown, args: { token: string }) {
      return verifyPendingShopSignup(args.token);
    },
    async bmsChangePlan(_p: unknown, args: { planCode: string }, ctx: any) {
      // Plan grants spend platform money; shop access is not payment evidence.
      await requirePlatformAdmin(ctx);
      try {
        return await changePlan(getTenantId(ctx), args.planCode, String(requireAuth(ctx).author_id));
      } catch (err: any) {
        throw new GraphQLError(err?.message || "failed", { extensions: { code: "BAD_USER_INPUT" } });
      }
    },

    // ===== Platform admin — จัดการร้านข้ามร้าน =====
    async bmsSetTenantActive(_p: unknown, args: { tenantId: string; active: boolean; confirm: boolean }, ctx: any) {
      await requirePlatformAdmin(ctx);
      if (args.confirm !== true) throw new GraphQLError("Confirmation required", {
        extensions: { code: "CONFIRMATION_REQUIRED", http: { status: 400 } },
      });
      return setTenantActive(args.tenantId, args.active, String(requireAuth(ctx).author_id));
    },
    async bmsSetTenantPlan(_p: unknown, args: { tenantId: string; planCode: string; confirm: boolean }, ctx: any) {
      await requirePlatformAdmin(ctx);
      if (args.confirm !== true) throw new GraphQLError("Confirmation required", {
        extensions: { code: "CONFIRMATION_REQUIRED", http: { status: 400 } },
      });
      try {
        return await changePlan(args.tenantId, args.planCode, String(requireAuth(ctx).author_id), "tenant.plan.change");
      } catch (err: any) {
        throw new GraphQLError(err?.message || "failed", { extensions: { code: "BAD_USER_INPUT" } });
      }
    },
    async bmsUpdateSocialAuthSetting(
      _p: unknown,
      args: {
        input: {
          provider: string;
          surface: string;
          enabled: boolean;
        };
        confirm: boolean;
      },
      ctx: any,
    ) {
      await requirePlatformAdmin(ctx);
      if (args.confirm !== true) {
        throw new GraphQLError("Confirmation required", {
          extensions: { code: "CONFIRMATION_REQUIRED", http: { status: 400 } },
        });
      }
      const auth = requireAuth(ctx);
      const saved = await updateSocialAuthSetting(args.input, String(auth.author_id || ""));
      return saved;
    },
    // ลบร้านถาวร (ใช้กับร้านทดสอบเท่านั้น — deleteTenant() ปฏิเสธ slug ที่ไม่ขึ้นต้นด้วย "test-")
    // The platform-global event commits in deleteTenant's own transaction.
    async bmsDeleteTenant(_p: unknown, args: { tenantId: string }, ctx: any) {
      await requirePlatformAdmin(ctx);
      try {
        await deleteTenant(args.tenantId, String(requireAuth(ctx).author_id));
        return true;
      } catch (err: any) {
        throw new GraphQLError(err?.message || "failed", { extensions: { code: "BAD_USER_INPUT" } });
      }
    },

    // ===== drill-down: platform admin เข้า/ออก มุมร้าน =====
    async bmsEnterTenant(_p: unknown, args: { tenantId: string }, ctx: any) {
      await requirePlatformAdmin(ctx);
      const r = await query<any>(`SELECT id FROM bms_tenants WHERE id = $1`, [args.tenantId]);
      if (!r.rowCount) throw new GraphQLError("ไม่พบร้าน", { extensions: { code: "BAD_USER_INPUT" } });
      const adminId = requireAuth(ctx).author_id;
      if (!adminId) throw new GraphQLError("Admin identity required", { extensions: { code: "FORBIDDEN" } });
      const actingToken = signActTenant(args.tenantId, adminId);
      await recordSecurityEvent({
        tenantId: null, actorUserId: String(adminId),
        event: "tenant.impersonate.enter", outcome: "SUCCESS", source: "PLATFORM_ADMIN",
        meta: { targetTenantId: args.tenantId },
      });
      (await cookies()).set(ACT_TENANT_COOKIE, actingToken, {
        httpOnly: true, sameSite: "lax", path: "/", secure: secureSessionCookie(),
      });
      return true;
    },
    async bmsExitTenant(_p: unknown, _a: unknown, ctx: any) {
      const actId = ctx?.admin?.__actingTenantId;
      (await cookies()).delete(ACT_TENANT_COOKIE);
      if (actId) await recordSecurityEventBestEffort({
        tenantId: null, actorUserId: String(ctx?.admin?.id ?? ""),
        event: "tenant.impersonate.exit", outcome: "SUCCESS", source: "PLATFORM_ADMIN",
        meta: { targetTenantId: String(actId) },
      });
      return true;
    },
  },
};
