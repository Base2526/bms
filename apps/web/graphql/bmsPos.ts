// GraphQL resolvers — BMS POS+ (เครื่องขายหน้าร้าน, กะ/ลิ้นชักเงินสด, lot)
//
// ที่นี่คือ "หลังร้าน": ตั้งค่าเครื่อง เปิด/ปิดกะ ดูสาขา ดู lot ใกล้หมดอายุ
// การขายจริงไม่ผ่าน GraphQL — เครื่องหน้าร้านยิง POST /api/pos/sale ด้วย
// device token เพราะเปิดค้างทั้งวันและใช้ session cookie ของ admin ไม่ได้
import { GraphQLError } from "graphql/error";
import { requireAuth } from "@/lib/auth";
import { allowedBranches, canAccessBranch } from "./branchGuard";
import { loadPermissions, requirePermission } from "@/lib/bms/permissions";
import { getTenantId } from "@/lib/bms/tenant";
import { audit, auditActorFromCtx } from "@/lib/bms/audit";
import { allowedLocationIdsForUser, listLocations, listLocationsForUser, upsertLocation, userCanAccessLocation } from "@/lib/bms/locations";
import {
  clearCashierPin,
  closePosShift,
  getOpenPosShift,
  getPosOperationalReadiness,
  issuePosDeviceToken,
  listPosCashiers,
  listTenantStaff,
  listPosDevices,
  openPosShift,
  posDeviceLocationId,
  posShiftLocationId,
  setCashierAccountMode,
  setCashierPin,
  upsertPosDevice,
} from "@/lib/bms/pos";
import { listExpiringLots, listLots, listOrdersForLot, reconcileLotTotals } from "@/lib/bms/lots";
import { issuePosPairingCode, PosPairingError } from "@/lib/bms/posPairing";
import { setVatCategoryForUnknown } from "@/lib/bms/products";
import {
  getVatSettings,
  issueFullTaxInvoice,
  listTaxDocumentsForOrder,
  updateVatSettings,
} from "@/lib/bms/taxDocuments";
import { backfillEtaxQueue, getEtaxSummary, listEtaxSubmissions, processEtaxQueue } from "@/lib/bms/etax/queue";
import {
  deleteProductPack,
  listProductPacks,
  listProductsNeedingBarcodes,
  listSizesForProduct,
  upsertProductPack,
  type UpsertPackInput,
} from "@/lib/bms/productPacks";
import {
  getPharmacyPolicyReadiness,
  setPharmacyCounterSettings,
  listProductsNeedingPolicyReview,
} from "@/lib/bms/pharmacy/policyReadiness";
import { listPosDeviceDiagnosticEvents, listPosDeviceDiagnosticPage,
  SupportDiagnosticsInputError } from "@/lib/bms/supportDiagnostics";

type ID_ = string;

export const bmsPosResolvers = {
  Query: {
    async bmsManageableLocations(_p: unknown, _a: unknown, ctx: any) {
      await requirePermission(ctx, "location.manage");
      const auth = requireAuth(ctx);
      return listLocationsForUser(getTenantId(ctx), String(auth.author_id));
    },
    async bmsLocations(_p: unknown, _a: unknown, ctx: any) {
      const perms = await loadPermissions(ctx);
      if (!perms.has("pos.device.manage")) await requirePermission(ctx, "product.view");
      return listLocations(getTenantId(ctx));
    },

    async bmsPosDevices(_p: unknown, _a: unknown, ctx: any) {
      await requirePermission(ctx, "pos.device.manage");
      return listPosDevices(getTenantId(ctx));
    },

    async bmsPosDeviceDiagnostics(_p: unknown, args: { deviceId?: string | null; limit?: number | null }, ctx: any) {
      await requirePermission(ctx, "support.logs.view");
      return listPosDeviceDiagnosticEvents({
        tenantId: getTenantId(ctx),
        deviceId: args.deviceId ?? null,
        limit: args.limit ?? 50,
      });
    },

    async bmsPosDeviceDiagnosticsPage(_p: unknown, args: { filter?: {
      deviceId?: string | null; from?: string | null; to?: string | null; status?: string | null;
      errorCode?: string | null; correlationId?: string | null; cursor?: string | null; limit?: number | null;
      deviceType?: string | null;
    } | null }, ctx: any) {
      await requirePermission(ctx, "support.logs.view");
      const tenantId = getTenantId(ctx);
      try {
        return await listPosDeviceDiagnosticPage({ ...(args.filter ?? {}), tenantId,
          // Every Kiosk event carries its branch, so a branch-limited account sees only its own.
          locationIds: args.filter?.deviceType === "kiosk"
            ? await allowedLocationIdsForUser(tenantId, String(ctx.admin?.id ?? "")) : null });
      } catch (error) {
        if (error instanceof SupportDiagnosticsInputError)
          throw new GraphQLError("Invalid POS diagnostic filter", { extensions: { code: "BAD_USER_INPUT" } });
        throw error;
      }
    },

    /** ผู้จัดการ PIN ต้องเห็นรายชื่อผู้ที่จะตั้ง PIN ได้; การแก้โหมดบัญชียังใช้ pos.staff.manage */
    async bmsPosStaff(_p: unknown, _a: unknown, ctx: any) {
      await requirePermission(ctx, (await loadPermissions(ctx)).has("pos.pin.manage") ? "pos.pin.manage" : "pos.staff.manage");
      return listTenantStaff(getTenantId(ctx));
    },

    /** หน่วยขายของสินค้า 1 ตัว — ไซซ์ / บาร์โค้ด / ราคาต่อหน่วย */
    async bmsProductPacks(_p: unknown, args: { productSku: string }, ctx: any) {
      await requirePermission(ctx, "product.view");
      const tenantId = getTenantId(ctx);
      const [packs, sizes] = await Promise.all([
        listProductPacks(tenantId, args.productSku),
        listSizesForProduct(tenantId, args.productSku),
      ]);
      return { packs, sizes };
    },

    /** สินค้าหลายไซซ์ที่ยังมีบาร์โค้ดไม่ครบ — ยิงไม่เจอ ต้องค้นชื่อเอา */
    async bmsProductsNeedingBarcodes(_p: unknown, args: { limit?: number | null }, ctx: any) {
      await requirePermission(ctx, "product.view");
      return listProductsNeedingBarcodes(getTenantId(ctx), args.limit ?? 200);
    },

    async bmsEtaxSummary(_p: unknown, _a: unknown, ctx: any) {
      await requirePermission(ctx, "etax.view");
      return getEtaxSummary(getTenantId(ctx));
    },

    async bmsEtaxSubmissions(_p: unknown, args: { status?: string | null; limit?: number | null }, ctx: any) {
      await requirePermission(ctx, "etax.view");
      return listEtaxSubmissions(getTenantId(ctx), { status: args.status ?? null, limit: args.limit ?? 100 });
    },

    async bmsPosCashiers(_p: unknown, _a: unknown, ctx: any) {
      await requirePermission(ctx, "pos.pin.manage");
      return listPosCashiers(getTenantId(ctx));
    },

    async bmsPosOpenShift(_p: unknown, args: { deviceId: string }, ctx: any) {
      await requirePermission(ctx, "pos.sell");
      return getOpenPosShift(getTenantId(ctx), args.deviceId);
    },

    async bmsPosOperationalReadiness(_p: unknown, _a: unknown, ctx: any) {
      await requirePermission(ctx, "pos.device.manage");
      return getPosOperationalReadiness(getTenantId(ctx));
    },

    async bmsInventoryLots(
      _p: unknown,
      args: { productSku?: string | null; size?: string | null; locationId?: string | null },
      ctx: any
    ) {
      await requirePermission(ctx, "product.view");
      return listLots(getTenantId(ctx), {
        productSku: args.productSku ?? null,
        size: args.size ?? null,
        locationId: args.locationId ?? null,
      });
    },

    async bmsExpiringLots(_p: unknown, args: { withinDays?: number | null }, ctx: any) {
      await requirePermission(ctx, "product.view");
      return listExpiringLots(getTenantId(ctx), args.withinDays ?? 90);
    },

    /** เรียกคืน: lot นี้ออกไปในบิลไหนบ้าง — ลูกค้าเดินเข้าที่ไม่ผูกตัวตนจะไม่มีชื่อ */
    async bmsLotRecall(_p: unknown, args: { lotId: string }, ctx: any) {
      await requirePermission(ctx, "product.view");
      return listOrdersForLot(getTenantId(ctx), args.lotId, await allowedBranches(ctx));
    },

    /** ตรวจ invariant lot vs ยอดสรุป — ควรได้ผลว่างหลัง backfill ครบ */
    async bmsLotReconcile(_p: unknown, _a: unknown, ctx: any) {
      await requirePermission(ctx, "stock.adjust");
      return reconcileLotTotals(getTenantId(ctx));
    },

    async bmsTaxDocuments(_p: unknown, args: { orderId: ID_ }, ctx: any) {
      await requirePermission(ctx, "tax.document.view");
      if (!(await canAccessBranch(ctx, { orderId: args.orderId }))) return [];
      return listTaxDocumentsForOrder(getTenantId(ctx), args.orderId);
    },

    /** ค่าตั้งภาษีของร้าน — เดิมแก้ได้ทาง SQL อย่างเดียว */
    async bmsTaxSettings(_p: unknown, _a: unknown, ctx: any) {
      await requirePermission(ctx, "tax.setting.manage");
      return getVatSettings(getTenantId(ctx));
    },

    async bmsPharmacyPolicyReadiness(_p: unknown, _a: unknown, ctx: any) {
      await requirePermission(ctx, "pharmacy.policy.read");
      return getPharmacyPolicyReadiness(getTenantId(ctx));
    },

    async bmsProductsNeedingPolicyReview(
      _p: unknown,
      args: { limit?: number | null; offset?: number | null },
      ctx: any
    ) {
      await requirePermission(ctx, "pharmacy.policy.read");
      return listProductsNeedingPolicyReview(getTenantId(ctx), {
        limit: args.limit ?? 100,
        offset: args.offset ?? 0,
      });
    },
  },

  Mutation: {
    async bmsUpsertLocation(_p: unknown, args: { input: any }, ctx: any) {
      await requirePermission(ctx, "location.manage");
      try {
        const auth = requireAuth(ctx);
        const location = await upsertLocation(getTenantId(ctx), args.input, String(auth.author_id));
        await audit(ctx, "location.upsert", location.id, { code: location.code, branchCode: location.branchCode });
        return location;
      } catch (e: any) {
        throw new GraphQLError(e?.message || "บันทึกสาขาไม่สำเร็จ", {
          extensions: { code: e?.message === "FORBIDDEN" ? "FORBIDDEN" : "BAD_USER_INPUT" },
        });
      }
    },

    async bmsUpsertPosDevice(_p: unknown, args: { input: any }, ctx: any) {
      await requirePermission(ctx, "pos.device.manage");
      try {
        const auth = requireAuth(ctx);
        const device = await upsertPosDevice(getTenantId(ctx), args.input, {
          editorId: auth.author_id,
          auditActor: String(ctx?.admin?.email ?? ctx?.admin?.id ?? auth.author_id),
        });
        return device;
      } catch (e: any) {
        throw new GraphQLError(e?.message || "บันทึกเครื่องขายไม่สำเร็จ", {
          extensions: { code: "BAD_USER_INPUT" },
        });
      }
    },

    /** คืนค่า token จริงครั้งเดียว — ฐานข้อมูลเก็บแต่ hash */
    async bmsIssuePosDeviceToken(_p: unknown, args: { deviceId: string }, ctx: any) {
      await requirePermission(ctx, "pos.device.manage");
      const auth = requireAuth(ctx);
      const issued = await issuePosDeviceToken(getTenantId(ctx), args.deviceId, {
        editorId: auth.author_id,
        auditActor: String(ctx?.admin?.email ?? ctx?.admin?.id ?? auth.author_id),
      });
      if (!issued) {
        throw new GraphQLError("ไม่พบเครื่องขายนี้", { extensions: { code: "NOT_FOUND" } });
      }
      // The service commits the token hash and credential-free audit in the same tenant transaction.
      return issued;
    },

    /** One-time pairing code (10.170). Does not rotate the token; redeeming it does. */
    async bmsIssuePosPairingCode(_p: unknown, args: { deviceId: string }, ctx: any) {
      await requirePermission(ctx, "pos.device.manage");
      const auth = requireAuth(ctx);
      let issued;
      try {
        issued = await issuePosPairingCode(getTenantId(ctx), args.deviceId, {
          editorId: auth.author_id,
          auditActor: String(ctx?.admin?.email ?? ctx?.admin?.id ?? auth.author_id),
        });
      } catch (e) {
        if (e instanceof PosPairingError && e.code === "DEVICE_INACTIVE") {
          throw new GraphQLError("เครื่องขายนี้ปิดใช้งานอยู่", { extensions: { code: "BAD_USER_INPUT" } });
        }
        throw e;
      }
      if (!issued) {
        throw new GraphQLError("ไม่พบเครื่องขายนี้", { extensions: { code: "NOT_FOUND" } });
      }
      return issued;
    },

    /**
     * ตั้งค่าภาษีของร้าน (จด VAT / อัตรา / วิธีปัดเศษ / อนุมัติใบกำกับอย่างย่อ)
     * มีผลกับบิลใหม่เท่านั้น เอกสารที่ออกไปแล้วเก็บอัตราของตัวเองไว้ในแถวของมัน
     */
    async bmsUpdateTaxSettings(_p: unknown, args: { input: any }, ctx: any) {
      await requirePermission(ctx, "tax.setting.manage");
      const tenantId = getTenantId(ctx);
      try {
        // The service writes the before/after audit in the same transaction as the settings row.
        return await updateVatSettings(tenantId, args.input, auditActorFromCtx(ctx));
      } catch (e: any) {
        throw new GraphQLError(e?.message || "บันทึกค่าตั้งภาษีไม่สำเร็จ", {
          extensions: { code: "BAD_USER_INPUT" },
        });
      }
    },

    /**
     * ตั้งประเภท VAT ให้สินค้าที่ยังไม่ระบุทั้งหมดในคราวเดียว
     *
     * สิทธิ์ที่ใช้คือ tax.setting.manage ไม่ใช่ product.edit — นี่คือการจัดประเภทภาษี
     * ของทั้งร้าน ไม่ใช่การแก้สินค้ารายตัว คนที่แก้ชื่อ/ราคาสินค้าได้ไม่ควรตัดสินใจ
     * แทนร้านว่าสินค้าทั้งหมดคิด VAT หรือยกเว้น
     */
    async bmsSetVatCategoryForUnknown(
      _p: unknown,
      args: { vatCategory: string; activeOnly?: boolean | null },
      ctx: any
    ) {
      await requirePermission(ctx, "tax.setting.manage");
      const tenantId = getTenantId(ctx);
      const category = String(args.vatCategory ?? "").trim().toUpperCase();
      if (category !== "V" && category !== "N") {
        throw new GraphQLError("ประเภท VAT ต้องเป็น V หรือ N", { extensions: { code: "BAD_USER_INPUT" } });
      }
      const activeOnly = args.activeOnly ?? true;
      const changed = await setVatCategoryForUnknown(tenantId, category, {
        activeOnly,
        editorId: requireAuth(ctx).author_id,
      });
      // เปลี่ยนฐานภาษีของสินค้าหลายตัวพร้อมกัน — ต้องรู้ว่าใครกดและกดเป็นอะไร
      await audit(ctx, "tax.product_category.bulk_set", tenantId, { category, activeOnly, changed });
      return changed;
    },

    /**
     * ลูกค้าขอใบกำกับเต็มรูป — ยกเลิกใบย่อแล้วออกใบใหม่ที่อ้างอิงเลขเดิม
     * ตามที่ใบกำกับจริงทุกใบทำ ("เป็นการยกเลิกใบกำกับภาษีอย่างย่อเลขที่ ...")
     */
    async bmsIssueFullTaxInvoice(
      _p: unknown,
      args: { orderId: ID_; buyer: any },
      ctx: any
    ) {
      await requirePermission(ctx, "tax.document.issue");
      const tenantId = getTenantId(ctx);
      // ผู้ที่ถูกจำกัดสาขาออกใบเต็มให้บิลของสาขาอื่นไม่ได้ (เหมือนการอ่านรายงานภาษี)
      const locations = await listLocationsForUser(tenantId, String(ctx.admin.id));
      const result = await issueFullTaxInvoice({
        tenantId,
        orderId: args.orderId,
        buyer: args.buyer,
        issuedBy: String(requireAuth(ctx).author_id),
        allowedLocationIds: locations.map((location) => location.id),
      });
      return result;
    },

    /**
     * ตั้ง/ล้าง PIN ของพนักงาน — PIN ไม่เคยถูกส่งกลับหรือบันทึกลง audit
     * ล้าง PIN = คนนั้นขายหน้าร้านไม่ได้ทันที (ใช้ตอนลาออก)
     */
    async bmsSetCashierPin(_p: unknown, args: { userId: ID_; pin?: string | null }, ctx: any) {
      await requirePermission(ctx, "pos.pin.manage");
      const tenantId = getTenantId(ctx);
      const actorUserId = String(requireAuth(ctx).author_id);
      try {
        if (args.pin) await setCashierPin(tenantId, args.userId, args.pin, actorUserId);
        else await clearCashierPin(tenantId, args.userId, actorUserId);
      } catch (e: any) {
        if (e instanceof GraphQLError) throw e;
        throw new GraphQLError(e?.message || "ตั้ง PIN ไม่สำเร็จ", { extensions: { code: "BAD_USER_INPUT" } });
      }
      return true;
    },

    /** เปิด/ปิดทางเข้าหลังบ้านของบัญชีพนักงานหน้าร้าน (7.92) */
    async bmsSetCashierAccountMode(_p: unknown, args: { userId: ID_; posOnly: boolean }, ctx: any) {
      await requirePermission(ctx, "pos.staff.manage");
      try {
        await setCashierAccountMode(
          getTenantId(ctx), args.userId, args.posOnly, String(requireAuth(ctx).author_id)
        );
      } catch (e: any) {
        if (e instanceof GraphQLError) throw e;
        throw new GraphQLError(e?.message || "ตั้งค่าบัญชีไม่สำเร็จ", { extensions: { code: "BAD_USER_INPUT" } });
      }
      return true;
    },

    async bmsUpsertProductPack(_p: unknown, args: { input: UpsertPackInput }, ctx: any) {
      await requirePermission(ctx, "product.edit");
      try {
        // The service writes the audit (price before/after) in the same transaction as the pack.
        return await upsertProductPack(getTenantId(ctx), args.input, auditActorFromCtx(ctx));
      } catch (e: any) {
        throw new GraphQLError(e?.message || "บันทึกหน่วยขายไม่สำเร็จ", { extensions: { code: "BAD_USER_INPUT" } });
      }
    },

    async bmsDeleteProductPack(_p: unknown, args: { id: ID_ }, ctx: any) {
      await requirePermission(ctx, "product.edit");
      return deleteProductPack(getTenantId(ctx), args.id, auditActorFromCtx(ctx));
    },

    /** เดินคิวด้วยมือ — ปกติ cron ทำให้ แต่ต้องกดเองได้ตอนไล่ปัญหา */
    async bmsRunEtaxQueue(_p: unknown, args: { limit?: number | null }, ctx: any) {
      await requirePermission(ctx, "etax.manage");
      const result = await processEtaxQueue(getTenantId(ctx), args.limit ?? 20);
      await audit(ctx, "etax.queue.run", null, result as any);
      return result;
    },

    /** เอาใบกำกับที่ออกก่อนเปิด e-Tax เข้าคิวย้อนหลัง */
    async bmsBackfillEtaxQueue(_p: unknown, args: { limit?: number | null }, ctx: any) {
      await requirePermission(ctx, "etax.manage");
      const n = await backfillEtaxQueue(getTenantId(ctx), args.limit ?? 500);
      await audit(ctx, "etax.queue.backfill", null, { queued: n });
      return n;
    },

    async bmsOpenPosShift(
      _p: unknown,
      args: { deviceId: string; openingFloat?: number | null; pharmacistUserId?: string | null },
      ctx: any
    ) {
      await requirePermission(ctx, "pos.shift.open");
      const tenantId = getTenantId(ctx);
      const openedBy = String(requireAuth(ctx).author_id);
      // A device outside the caller's branches answers like a missing device.
      const deviceLocation = await posDeviceLocationId(tenantId, args.deviceId);
      if (!deviceLocation || !(await userCanAccessLocation(tenantId, openedBy, deviceLocation))) {
        return { status: "DEVICE_NOT_FOUND" };
      }
      const result = await openPosShift({
        tenantId,
        deviceId: args.deviceId,
        openedBy,
        openingFloat: args.openingFloat ?? 0,
        pharmacistUserId: args.pharmacistUserId ?? null,
      });
      // openPosShift commits the shift and its audit on one client.
      return result;
    },

    /**
     * ตั้งค่าการอนุมัติของเภสัชกรที่เคาน์เตอร์ (9.29)
     *
     * ใช้สิทธิ์ `pharmacy.policy.review` (สิทธิ์เดียวกับการอนุมัตินโยบายรายสินค้า)
     * เพราะสองสวิตช์นี้คือ "ใครปล่อยยาออกจากร้านได้บ้าง" ในระดับร้าน ไม่ใช่ค่าตั้ง
     * ของเครื่องขาย · แคชเชียร์เปิด-ปิดเองไม่ได้
     */
    async bmsSetPharmacyCounterSettings(
      _p: unknown,
      args: { counterAuthorization?: boolean | null; blockShiftOnUnreviewed?: boolean | null },
      ctx: any
    ) {
      await requirePermission(ctx, "pharmacy.policy.review");
      // audit เขียนในทรานแซกชันเดียวกับค่าที่เปลี่ยน (ในตัว service) ไม่ใช่ยิงต่อท้ายที่นี่
      return setPharmacyCounterSettings(
        getTenantId(ctx),
        {
          counterAuthorization: args.counterAuthorization ?? null,
          blockShiftOnUnreviewed: args.blockShiftOnUnreviewed ?? null,
        },
        ctx?.admin?.email || ctx?.admin?.id || null
      );
    },

    async bmsClosePosShift(
      _p: unknown,
      args: { shiftId: string; countedCash: number; note?: string | null },
      ctx: any
    ) {
      await requirePermission(ctx, "pos.shift.close");
      const tenantId = getTenantId(ctx);
      const closedBy = String(requireAuth(ctx).author_id);
      // A shift outside the caller's branches answers like a shift that is not open.
      const shiftLocation = await posShiftLocationId(tenantId, args.shiftId);
      if (!shiftLocation || !(await userCanAccessLocation(tenantId, closedBy, shiftLocation))) {
        return { status: "NOT_OPEN" };
      }
      const result = await closePosShift({
        tenantId,
        shiftId: args.shiftId,
        closedBy,
        countedCash: args.countedCash,
        note: args.note ?? null,
      });
      // closePosShift commits cash variance and audit in the shift transaction.
      return result;
    },
  },
};
