import { GraphQLError } from "graphql/error";
import { requireAuth } from "@/lib/auth";
import { requirePermission } from "@/lib/bms/permissions";
import { getTenantId } from "@/lib/bms/tenant";
import { userCanAccessLocation } from "@/lib/bms/locations";
import {
  isCapabilityEnabledInTx,
  listStoreCapabilities,
  resetStoreCapability,
  upsertStoreCapability,
} from "@/lib/bms/storeCapabilities";
import { query } from "@/lib/db";
import {
  getProductStockPolicy,
  upsertProductStockPolicy,
  type ProductStockPolicy,
} from "@/lib/bms/productStockPolicies";
import {
  listProductModifiers,
  listProductRecipes,
  upsertProductModifier,
  upsertProductRecipe,
} from "@/lib/bms/productRecipes";
import { importRecipeWorkbook } from "@/lib/bms/recipeWorkbookImport";
import { listProductBundleItems, setProductBundleItems } from "@/lib/bms/productBundles";
import {
  listKitchenTickets,
  updateKitchenTicketStatus,
  updateKitchenTicketsStatus,
} from "@/lib/bms/kitchen";
import {
  clearKitchenStationSla,
  listKitchenStationSlas,
  upsertKitchenStationSla,
} from "@/lib/bms/kitchenSla";
import {
  archiveKitchenStation,
  createKitchenStation,
  getKitchenStation,
  listKitchenStations,
  listUnmappedKitchenStationNames,
  updateKitchenStation,
} from "@/lib/bms/kitchenStations";
import { dropKitchenCancelledLineInTx } from "@/lib/bms/restaurantPos";
import { listInventoryWastage, recordInventoryWastage } from "@/lib/bms/wastage";
import { getProductReadiness } from "@/lib/bms/productConfiguration";
import { getRecipeCostEstimate } from "@/lib/bms/recipeCostEstimates";
import { getRecipeFoodCost } from "@/lib/bms/recipeFoodCost";

function tenantAdminId(ctx: any): string {
  const auth = requireAuth(ctx);
  if (auth.scope !== "admin") {
    throw new GraphQLError("Admin only", { extensions: { code: "FORBIDDEN", http: { status: 403 } } });
  }
  return String(auth.author_id);
}

function badInput(error: unknown, fallback: string): never {
  throw new GraphQLError(error instanceof Error ? error.message : fallback, {
    extensions: { code: "BAD_USER_INPUT", http: { status: 400 } },
  });
}

export const bmsStockCapabilityResolvers = {
  BmsRecipeCostEstimate: {
    // The parent query already checked permissions and branch access for this recipe and location.
    foodCost: (estimate: { recipeId: string; locationId: string | null; foodUnitCost: number | null }, _a: unknown, ctx: any) =>
      getRecipeFoodCost(getTenantId(ctx), estimate),
  },
  Query: {
    async bmsStoreCapabilities(_p: unknown, _a: unknown, ctx: any) {
      await requirePermission(ctx, "product.view");
      return listStoreCapabilities(getTenantId(ctx));
    },
    /**
     * ใช้ตัดสินว่าจะขึ้นเมนู "กระดานครัว" ใน sidebar ไหม — ยิงทุกครั้งที่เปิดหน้าหลังบ้าน
     * จึงต้องเป็น query เดี่ยวที่เบา ไม่ใช่ `bmsStoreCapabilities` ทั้งชุดซึ่งรัน UNION
     * ตรวจ "ตั้งค่าไปแล้วหรือยัง" ของทั้ง 13 ความสามารถ
     *
     * ล้มแล้วตอบ false ไม่ throw: เมนูที่หายไปคือความไม่สะดวก แต่ sidebar ที่พังทั้งอัน
     * (เช่นฐานที่ยังไม่ apply 9.40) แปลว่าเปิดหลังบ้านไม่ได้เลยสักหน้า
     */
    async bmsKitchenBoardEnabled(_p: unknown, _a: unknown, ctx: any) {
      tenantAdminId(ctx);
      try {
        return await isCapabilityEnabledInTx({ query }, getTenantId(ctx), "KITCHEN_WORKFLOW");
      } catch {
        return false;
      }
    },
    /** Lightweight sidebar checks; keep the full 13-capability UNION on Stock Models only. */
    async bmsWastageEnabled(_p: unknown, _a: unknown, ctx: any) {
      tenantAdminId(ctx);
      try {
        return await isCapabilityEnabledInTx({ query }, getTenantId(ctx), "WASTAGE");
      } catch {
        return false;
      }
    },
    async bmsPackToolsConfigured(_p: unknown, _a: unknown, ctx: any) {
      tenantAdminId(ctx);
      try {
        const result = await query<{ configured: boolean }>(
          `SELECT EXISTS (
             SELECT 1
               FROM bms_product_packs
              WHERE tenant_id = $1
                AND active
                AND (NOT is_base OR barcode IS NOT NULL)
             UNION ALL
             SELECT 1
               FROM bms_products
              WHERE tenant_id = $1
                AND barcode IS NOT NULL
             UNION ALL
             SELECT 1
               FROM bms_product_stock_policies
              WHERE tenant_id = $1
                AND stock_policy IN ('PACK', 'BUNDLE')
           ) AS configured`,
          [getTenantId(ctx)]
        );
        return result.rows[0]?.configured === true;
      } catch {
        return false;
      }
    },
    async bmsProductStockPolicy(_p: unknown, args: { productSku: string }, ctx: any) {
      await requirePermission(ctx, "product.view");
      return getProductStockPolicy(getTenantId(ctx), args.productSku);
    },
    async bmsProductReadiness(_p: unknown, args: { productSku: string }, ctx: any) {
      await requirePermission(ctx, "product.view");
      return getProductReadiness(getTenantId(ctx), args.productSku);
    },
    async bmsProductRecipes(_p: unknown, args: { productSku: string; size?: string | null }, ctx: any) {
      await requirePermission(ctx, "product.view");
      return listProductRecipes(getTenantId(ctx), args.productSku, args.size);
    },
    async bmsRecipeCostEstimate(_p: unknown, args: { recipeId: string;costBasis?:"CATALOG"|"WEIGHTED_AVERAGE";locationId?:string }, ctx: any) {
      await requirePermission(ctx, "product.view");
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(args.recipeId)) {
        badInput(new Error("Invalid recipe id"), "Invalid recipe id");
      }
      if (args.costBasis === "WEIGHTED_AVERAGE") await requirePermission(ctx,"report.view");
      return getRecipeCostEstimate(getTenantId(ctx), args.recipeId,undefined,args,String(requireAuth(ctx).author_id));
    },
    async bmsProductModifiers(_p: unknown, args: { productSku: string; size?: string | null }, ctx: any) {
      await requirePermission(ctx, "product.view");
      return listProductModifiers(getTenantId(ctx), args.productSku, args.size);
    },
    async bmsProductBundleItems(_p: unknown, args: { bundleSku: string }, ctx: any) {
      await requirePermission(ctx, "product.view");
      return listProductBundleItems(getTenantId(ctx), args.bundleSku);
    },
    async bmsKitchenTickets(_p: unknown, args: { status?: string | null; limit?: number | null }, ctx: any) {
      await requirePermission(ctx, "order.view");
      return listKitchenTickets(getTenantId(ctx), args.status, args.limit ?? 100);
    },
    async bmsKitchenStationSlas(_p: unknown, _a: unknown, ctx: any) {
      await requirePermission(ctx, "product.view");
      return listKitchenStationSlas(getTenantId(ctx));
    },
    // อ่านด้วย product.view เหมือนรูปแบบสต็อก/เกณฑ์เวลา — สถานีเป็นข้อมูลแคตตาล็อกของเมนู
    // (จอครัวอ่านสถานีของตัวเองผ่าน bmsKitchenTickets ซึ่ง gate ด้วย order.view อยู่แล้ว)
    async bmsKitchenStations(
      _p: unknown,
      args: { locationId?: string | null; includeInactive?: boolean | null },
      ctx: any
    ) {
      await requirePermission(ctx, "product.view");
      return listKitchenStations(getTenantId(ctx), {
        locationId: args.locationId ?? null,
        includeInactive: args.includeInactive === true,
      });
    },
    async bmsUnmappedKitchenStationNames(_p: unknown, _a: unknown, ctx: any) {
      await requirePermission(ctx, "product.view");
      return listUnmappedKitchenStationNames(getTenantId(ctx));
    },
    async bmsInventoryWastage(_p: unknown, args: { limit?: number | null }, ctx: any) {
      await requirePermission(ctx, "product.view");
      return listInventoryWastage(getTenantId(ctx), args.limit ?? 100);
    },
  },
  Mutation: {
    async bmsUpsertStoreCapability(
      _p: unknown,
      args: { capability: string; enabled: boolean; config?: unknown },
      ctx: any
    ) {
      // ⚠️ สวิตช์ความสามารถเปลี่ยนพฤติกรรมการขายทั้งร้าน (ปิดชั่งขาย/เปิดสูตร) จึงต้องใช้
      // สิทธิ์เดียวกับที่หน้าจอซ่อนปุ่มไว้ — การซ่อนปุ่มฝั่ง client ไม่ใช่ด่าน
      await requirePermission(ctx, "product.edit");
      const actorId = tenantAdminId(ctx);
      try {
        const result = await upsertStoreCapability(getTenantId(ctx), args, actorId);
        return result;
      } catch (error) {
        badInput(error, "บันทึกความสามารถร้านไม่สำเร็จ");
      }
    },
    async bmsResetStoreCapability(_p: unknown, args: { capability: string }, ctx: any) {
      await requirePermission(ctx, "product.edit");
      const actorId = tenantAdminId(ctx);
      try {
        const result = await resetStoreCapability(getTenantId(ctx), args.capability, actorId);
        return result;
      } catch (error) {
        badInput(error, "คืนค่า preset ไม่สำเร็จ");
      }
    },
    async bmsUpsertProductStockPolicy(
      _p: unknown,
      args: { input: Partial<ProductStockPolicy> & { productSku: string } },
      ctx: any
    ) {
      await requirePermission(ctx, "product.edit");
      try {
        const result = await upsertProductStockPolicy(
          getTenantId(ctx), args.input, String(requireAuth(ctx).author_id)
        );
        return result;
      } catch (error) {
        badInput(error, "บันทึกนโยบาย Stock ไม่สำเร็จ");
      }
    },
    async bmsUpsertProductRecipe(_p: unknown, args: { input: any }, ctx: any) {
      await requirePermission(ctx, "product.edit");
      try {
        const result = await upsertProductRecipe(
          getTenantId(ctx), args.input, String(requireAuth(ctx).author_id)
        );
        // The recipe service commits its audit with the new version/activation, never afterwards.
        return result;
      } catch (error) {
        badInput(error, "บันทึกสูตรไม่สำเร็จ");
      }
    },
    async bmsImportRecipeWorkbook(_p: unknown, args: { cells: any[]; commit?: boolean; previewToken?: string | null; updateCostSkus?: string[] | null; acknowledgeWarnings?: boolean | null }, ctx: any) {
      // Creates products and recipe versions, so it needs what both of those screens need. The service audits inside its transaction.
      await requirePermission(ctx, "product.edit");
      try {
        return await importRecipeWorkbook(getTenantId(ctx), args, { commit: args.commit === true, editorId: String(requireAuth(ctx).author_id) });
      } catch (error) {
        badInput(error, "นำเข้าสูตรไม่สำเร็จ");
      }
    },
    async bmsSetProductBundleItems(
      _p: unknown,
      args: { bundleSku: string; items: any[] },
      ctx: any
    ) {
      // สิทธิ์เดียวกับรูปแบบสต็อก/สูตร — ส่วนประกอบของชุดเปลี่ยนว่าขายแล้วตัดของอะไรบ้าง
      await requirePermission(ctx, "product.edit");
      try {
        const result = await setProductBundleItems(
          getTenantId(ctx), args.bundleSku, args.items ?? [], String(requireAuth(ctx).author_id)
        );
        return result;
      } catch (error) {
        badInput(error, "บันทึกส่วนประกอบของชุดไม่สำเร็จ");
      }
    },
    async bmsUpsertProductModifier(_p: unknown, args: { input: any }, ctx: any) {
      await requirePermission(ctx, "product.edit");
      try {
        const result = await upsertProductModifier(
          getTenantId(ctx), args.input, String(requireAuth(ctx).author_id)
        );
        return result;
      } catch (error) {
        badInput(error, "บันทึก Modifier ไม่สำเร็จ");
      }
    },
    async bmsUpsertKitchenStationSla(
      _p: unknown,
      args: { station: string; warnMinutes: number; lateMinutes: number },
      ctx: any
    ) {
      // สิทธิ์เดียวกับสวิตช์ความสามารถและรูปแบบสต็อก — เป็นค่าตั้งของหน้า /admin/stock-models
      await requirePermission(ctx, "product.edit");
      try {
        const saved = await upsertKitchenStationSla(getTenantId(ctx), args, String(requireAuth(ctx).author_id));
        return { ...saved, configured: true };
      } catch (error) {
        badInput(error, "บันทึกเกณฑ์เวลาของสถานีไม่สำเร็จ");
      }
    },
    // ⚠️ จัดการสถานีใช้ `product.edit` ตัวเดียวกับสวิตช์ความสามารถ/รูปแบบสต็อก/เกณฑ์เวลา —
    // การซ่อนปุ่มฝั่ง client ไม่ใช่ด่าน และสถานีเปลี่ยนว่าอาหารทั้งร้านไปโผล่ที่ครัวไหน
    async bmsCreateKitchenStation(_p: unknown, args: { input: any }, ctx: any) {
      await requirePermission(ctx, "product.edit");
      const actorId = tenantAdminId(ctx);
      try {
        const created = await createKitchenStation(getTenantId(ctx), args.input ?? {}, actorId);
        return (await getKitchenStation(getTenantId(ctx), created.id)) ?? created;
      } catch (error) {
        badInput(error, "สร้างสถานีครัวไม่สำเร็จ");
      }
    },
    async bmsUpdateKitchenStation(_p: unknown, args: { id: string; input: any }, ctx: any) {
      await requirePermission(ctx, "product.edit");
      const actorId = tenantAdminId(ctx);
      try {
        const saved = await updateKitchenStation(getTenantId(ctx), args.id, args.input ?? {}, actorId);
        return (await getKitchenStation(getTenantId(ctx), saved.id)) ?? saved;
      } catch (error) {
        badInput(error, "บันทึกสถานีครัวไม่สำเร็จ");
      }
    },
    async bmsArchiveKitchenStation(_p: unknown, args: { id: string; force?: boolean | null }, ctx: any) {
      await requirePermission(ctx, "product.edit");
      const actorId = tenantAdminId(ctx);
      try {
        const saved = await archiveKitchenStation(getTenantId(ctx), args.id, actorId, {
          force: args.force === true,
        });
        return (await getKitchenStation(getTenantId(ctx), saved.id)) ?? saved;
      } catch (error) {
        badInput(error, "ปิดใช้งานสถานีครัวไม่สำเร็จ");
      }
    },
    async bmsClearKitchenStationSla(_p: unknown, args: { station: string }, ctx: any) {
      await requirePermission(ctx, "product.edit");
      try {
        return await clearKitchenStationSla(getTenantId(ctx), args.station, String(requireAuth(ctx).author_id));
      } catch (error) {
        badInput(error, "ล้างเกณฑ์เวลาของสถานีไม่สำเร็จ");
      }
    },
    // กระดานหลังบ้านรวมใบเหมือนจอครัวของเครื่องขาย ปุ่มเดียวจึงขยับหลายตั๋ว —
    // ใช้ service ตัวเดียวกัน (ทรานแซกชันเดียว ทั้งหมดหรือไม่เลื่อนเลย)
    async bmsUpdateKitchenTicketsStatus(_p: unknown, args: { ids: string[]; status: string }, ctx: any) {
      await requirePermission(ctx, "restaurant.kitchen.update");
      try {
        return await updateKitchenTicketsStatus({
          tenantId: getTenantId(ctx),
          ticketIds: args.ids,
          status: args.status,
          actorUserId: String(requireAuth(ctx).author_id),
          onRestaurantCheckLineCancelled: dropKitchenCancelledLineInTx,
        });
      } catch (error) {
        badInput(error, "อัปเดต Kitchen ticket ไม่สำเร็จ");
      }
    },
    async bmsUpdateKitchenTicketStatus(_p: unknown, args: { id: string; status: string }, ctx: any) {
      await requirePermission(ctx, "restaurant.kitchen.update");
      try {
        return await updateKitchenTicketStatus({
          tenantId: getTenantId(ctx),
          ticketId: args.id,
          status: args.status,
          actorUserId: String(requireAuth(ctx).author_id),
          // กระดานหลังบ้านต้องให้ผลเดียวกับเครื่องขาย: ยกเลิกแล้วบรรทัดหลุดจากยอด
          onRestaurantCheckLineCancelled: dropKitchenCancelledLineInTx,
        });
      } catch (error) {
        badInput(error, "อัปเดต Kitchen ticket ไม่สำเร็จ");
      }
    },
    async bmsRecordInventoryWastage(_p: unknown, args: { input: any }, ctx: any) {
      await requirePermission(ctx, "stock.adjust");
      const tenantId = getTenantId(ctx);
      const input = args.input ?? {};
      // Same branch rule as bmsAdjustStock: write-off moves stock, so a branch-limited actor may only
      // record it for a branch they hold.
      const permissionActor = String(ctx?.admin?.id ?? "");
      if (!permissionActor || !(await userCanAccessLocation(tenantId, permissionActor, input.locationId))) {
        throw new GraphQLError("ไม่มีสิทธิ์จัดการสต็อกของสาขานี้", {
          extensions: { code: "FORBIDDEN", http: { status: 403 } },
        });
      }
      try {
        return await recordInventoryWastage({
          locationId: input.locationId,
          productSku: input.productSku,
          size: input.size,
          qty: input.qty,
          reason: input.reason,
          orderId: input.orderId ?? null,
          tenantId,
          actorUserId: String(requireAuth(ctx).author_id),
        });
      } catch (error) {
        badInput(error, "บันทึกของเสียไม่สำเร็จ");
      }
    },
  },
};
