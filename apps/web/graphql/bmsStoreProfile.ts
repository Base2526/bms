// GraphQL resolver — BMS store profile (ข้อมูลร้าน + ค่าส่ง)
// gate ด้วย requireTenantAdmin เดียวกับ bmsAiConfig/bmsChannels (config domain, ไม่มี permission ใหม่)
import { GraphQLError } from "graphql/error";
import { requireTenantSettingsAdministrator } from "./tenantSettingsAuth";
import { requireAuth } from "@/lib/auth";
import { getTenantId } from "@/lib/bms/tenant";
import {
  getBusinessArchetypeLockState,
  getStoreProfile,
  upsertStoreProfile,
  type StoreProfileInput,
} from "@/lib/bms/storeProfile";
import { getVatSettings } from "@/lib/bms/taxDocuments";
import { updateTenantIdentity } from "@/lib/bms/platform";
import { getOnboardingProgress, updateOnboardingProgress } from "@/lib/bms/onboarding";
import { getGoLiveReadiness } from "@/lib/bms/goLiveReadiness";
import {
  BusinessModuleAccessError, getBusinessModules, setBusinessModuleAccess, setBusinessModules,
} from "@/lib/bms/businessModules";
import { isBusinessModule } from "@/lib/bms/businessModuleCatalog";
import { auditActorFromCtx } from "@/lib/bms/audit";
import { loadPermissions } from "@/lib/bms/permissions";
import { listLocationsForUser } from "@/lib/bms/locations";
import { listEmergencyFacilities, upsertEmergencyFacility, deactivateEmergencyFacility,
  EmergencyFacilityError, type EmergencyFacilityInput } from "@/lib/bms/emergencyFacilities";

function facilityActor(ctx: any): string {
  requireTenantAdmin(ctx);
  if (!ctx?.admin?.id) throw new GraphQLError("Unauthenticated", { extensions: { code: "UNAUTHENTICATED" } });
  return String(ctx.admin.id);
}
async function facilityMutation<T>(work: () => Promise<T>): Promise<T> {
  try { return await work(); }
  catch (error) {
    if (error instanceof EmergencyFacilityError) throw new GraphQLError(error.message, { extensions: { code: "BAD_USER_INPUT" } });
    throw error;
  }
}

function requireTenantAdmin(ctx: any) {
  const auth = requireAuth(ctx);
  if (auth.scope !== "admin") {
    throw new GraphQLError("Admin only", { extensions: { code: "FORBIDDEN", http: { status: 403 } } });
  }
}

export const bmsStoreProfileResolvers = {
  Query: {
    async bmsEmergencyFacilities(_p: unknown, args: { locationId?: string }, ctx: any) {
      const actorId = facilityActor(ctx);
      return listEmergencyFacilities(getTenantId(ctx), args.locationId, actorId);
    },
    async bmsEmergencyFacilityLocations(_p: unknown, _a: unknown, ctx: any) {
      const actorId = facilityActor(ctx);
      return listLocationsForUser(getTenantId(ctx), actorId);
    },
    async bmsStoreProfile(_p: unknown, _a: unknown, ctx: any) {
      requireTenantAdmin(ctx);
      const tenantId = getTenantId(ctx);
      // vatRegistered ไม่ได้อยู่ใน getStoreProfile() (มี cache อ่านผ่าน) จึงอ่านจาก
      // ตัวเดียวกับที่ออกใบกำกับใช้ — ฟอร์มสินค้าต้องรู้ว่าจะถามประเภท VAT ไหม
      const [profile, archetypeLock, vat] = await Promise.all([
        getStoreProfile(tenantId),
        getBusinessArchetypeLockState(tenantId),
        getVatSettings(tenantId),
      ]);
      return {
        ...profile,
        businessArchetypeLocked: archetypeLock.locked,
        vatRegistered: vat.vatRegistered,
      };
    },
    async bmsOnboardingProgress(_p: unknown, _a: unknown, ctx: any) {
      requireTenantAdmin(ctx);
      return getOnboardingProgress(getTenantId(ctx));
    },
    async bmsGoLiveReadiness(_p: unknown, _a: unknown, ctx: any) {
      requireTenantAdmin(ctx);
      return getGoLiveReadiness(getTenantId(ctx), await loadPermissions(ctx));
    },
    async bmsBusinessModules(_p: unknown, _a: unknown, ctx: any) {
      requireTenantAdmin(ctx);
      try {
        return await getBusinessModules(getTenantId(ctx));
      } catch (error: any) {
        // Unknown must mean "show everything": a failed read may never hide a shop's work.
        console.error("[bmsBusinessModules] read failed", {
          sqlstate: typeof error?.code === "string" && /^[0-9A-Z]{5}$/.test(error.code) ? error.code : null,
        });
        return null;
      }
    },
  },
  Mutation: {
    // Store configuration that customer emergency replies quote: shop Administrator (or verified
    // platform admin) like the rest of Settings → store, not any admin-scope login.
    async bmsUpsertEmergencyFacility(_p: unknown, args: { input: EmergencyFacilityInput }, ctx: any) {
      await requireTenantSettingsAdministrator(ctx);
      const actorId = facilityActor(ctx);
      return facilityMutation(() => upsertEmergencyFacility(getTenantId(ctx), actorId, args.input));
    },
    async bmsDeactivateEmergencyFacility(_p: unknown, args: { id: string; confirmed: boolean }, ctx: any) {
      await requireTenantSettingsAdministrator(ctx);
      const actorId = facilityActor(ctx);
      if (args.confirmed !== true) throw new GraphQLError("Confirmation required", { extensions: { code: "BAD_USER_INPUT" } });
      return facilityMutation(() => deactivateEmergencyFacility(getTenantId(ctx), actorId, args.id));
    },
    async bmsUpsertStoreProfile(_p: unknown, args: { input: StoreProfileInput }, ctx: any) {
      await requireTenantSettingsAdministrator(ctx);
      try {
        const tenantId = getTenantId(ctx);
        const result = await upsertStoreProfile(tenantId, args.input ?? {}, ctx?.admin?.id ?? null);
        const [archetypeLock, vat] = await Promise.all([
          getBusinessArchetypeLockState(tenantId),
          getVatSettings(tenantId),
        ]);
        return {
          ...result,
          businessArchetypeLocked: archetypeLock.locked,
          vatRegistered: vat.vatRegistered,
        };
      } catch (e: any) {
        throw new GraphQLError(e?.message || "บันทึกข้อมูลร้านไม่สำเร็จ", { extensions: { code: "BAD_USER_INPUT" } });
      }
    },
    async bmsUpdateOnboardingProgress(
      _p: unknown,
      args: { completed?: string[] | null; skipped?: string[] | null; dismissed?: boolean | null },
      ctx: any
    ) {
      await requireTenantSettingsAdministrator(ctx);
      const result = await updateOnboardingProgress({
        tenantId: getTenantId(ctx),
        completed: args.completed,
        skipped: args.skipped,
        dismissed: args.dismissed,
        editorId: ctx?.admin?.id ?? null,
      });
      return result;
    },
    /** modules: null = forget the choice and show the full menu again. */
    async bmsSetBusinessModules(_p: unknown, args: { modules?: string[] | null }, ctx: any) {
      await requireTenantSettingsAdministrator(ctx);
      const modules = args.modules ?? null;
      if (modules && modules.some((module) => !isBusinessModule(module))) {
        throw new GraphQLError("ไม่รู้จักโมดูลที่เลือก", { extensions: { code: "BAD_USER_INPUT" } });
      }
      return setBusinessModules(getTenantId(ctx), modules, auditActorFromCtx(ctx));
    },
    async bmsSetBusinessModuleAccess(
      _p: unknown, args: { modules: string[]; confirmed: boolean }, ctx: any,
    ) {
      await requireTenantSettingsAdministrator(ctx);
      if (args.confirmed !== true) {
        throw new GraphQLError("ต้องยืนยันการเปิดหรือเพิ่มสิทธิ์โมดูลก่อน", { extensions: { code: "BAD_USER_INPUT" } });
      }
      if (!Array.isArray(args.modules) || args.modules.some((module) => !isBusinessModule(module))) {
        throw new GraphQLError("ไม่รู้จักโมดูลที่เลือก", { extensions: { code: "BAD_USER_INPUT" } });
      }
      try {
        const actor = auditActorFromCtx(ctx);
        const result = await setBusinessModuleAccess(getTenantId(ctx), args.modules, {
          ...actor, actorUserId: String(ctx.admin.id),
        });
        if (ctx.__bmsModuleAccess) delete ctx.__bmsModuleAccess[getTenantId(ctx)];
        return result;
      } catch (error) {
        if (error instanceof BusinessModuleAccessError) {
          throw new GraphQLError(error.message, {
            extensions: { code: "BAD_USER_INPUT", reason: error.reason, modules: error.modules },
          });
        }
        throw error;
      }
    },
    // แก้ชื่อร้าน (tenant name) + slug — Administrator ของร้านแก้เองได้
    async bmsUpdateMyTenant(_p: unknown, args: { name?: string; slug?: string }, ctx: any) {
      await requireTenantSettingsAdministrator(ctx);
      try {
        const t = await updateTenantIdentity(getTenantId(ctx), { name: args.name ?? null, slug: args.slug ?? null }, String(ctx.admin.id));
        return t;
      } catch (e: any) {
        throw new GraphQLError(e?.message || "แก้ข้อมูลร้านไม่สำเร็จ", { extensions: { code: "BAD_USER_INPUT" } });
      }
    },
  },
};
