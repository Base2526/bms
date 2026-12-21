// =============================================================
// BMS store profile — ข้อมูลร้าน (contact/branding/locale/policy/บัญชีรับเงิน/ค่าส่ง)
// -------------------------------------------------------------
// 1 แถวต่อร้าน (migration 6.9 + 7.17) · read ด้วย query()+WHERE tenant_id,
// write ด้วย INSERT ... ON CONFLICT ผ่าน beginTenantTx (revision-safe)
// tool: get_store_info / get_payment_info / get_shipping_estimate ดึงไปตอบลูกค้า
// ชื่อร้าน = bms_tenants.name (ไม่ใช่ field ในนี้แล้ว — ดู migration 7.17)
// =============================================================

import type { PoolClient } from "pg";
import { getClient, query } from "@/lib/db";
import { getOrSetCache, invalidateCache } from "@/lib/cache";
import { beginTenantTx } from "./tenant";
import { archetypeToBusinessType, isShopArchetypeAvailableForNewInstall, normalizeShopArchetype } from "./shopArchetypes";
import { isCarrier, type Carrier } from "./carriers/constants";
import { normalizeProvince, parseWeightTiers, parseZoneRates } from "./shippingZones";
import { isReceiptLanguageMode, type ReceiptLanguageMode } from "@/lib/pos/receiptI18n";
import { normalizeRestaurantOrderHours, type RestaurantOrderInterval } from "./restaurantOrdering";
import { resolveThaiAddressCodesInTx } from "./thaiAddress";
import { FALLBACK_COUNTRIES, FALLBACK_CURRENCIES, FALLBACK_TIMEZONES } from "./platformSettings";
import { promptPayRecipientId, validateReusablePromptPayQrPayload } from "./promptPayQr";
import { validateStoreProfileShippingFields } from "./storeProfileShippingValidation";

// Read on every AI tool call (get_store_info/get_payment_info/get_shipping_estimate),
// every checkout page load, and the public storefront — but written only from
// /admin/settings. Short TTL is plenty; upsertStoreProfile() below busts it immediately
// on write so admins never see a stale save.
const STORE_PROFILE_CACHE_TTL_SECONDS = 60;
const storeProfileCacheKey = (tenantId: string) => `store-profile:${tenantId}`;

/**
 * ล้าง cache โปรไฟล์ร้าน — ให้ไฟล์อื่นที่เขียนแถวเดียวกันเรียกได้
 * (ค่าตั้งภาษีใน taxDocuments.ts เขียนคอลัมน์ในตารางนี้เหมือนกัน)
 */
export async function invalidateStoreProfileCache(tenantId: string): Promise<void> {
  await invalidateCache(storeProfileCacheKey(tenantId));
}

export type PaymentAccount = {
  type: string; // BANK / PROMPTPAY / อื่นๆ
  bankCode?: string | null;
  bankName?: string | null;
  accountName?: string | null;
  accountNo?: string | null;
  promptpayId?: string | null;
  /**
   * Exact static QR payload issued by the bank/payment provider. The POS only
   * turns these bytes into a QR image; it must never synthesize a financial
   * payload from promptpayId or other display fields.
   */
  qrPayload?: string | null;
  note?: string | null;
};

export type StoreProfile = {
  businessArchetype: string | null;
  businessType: string | null;
  aiLanguage: string;
  aiOrderingStyle: string;
  aiRequiredFields: string[];
  aiInterpretShortReplies: boolean;
  aiHandoffAfterFailedTurns: number;
  receiptLanguageMode: ReceiptLanguageMode;
  about: string | null;
  address: string | null;
  provinceCode: string | null; districtCode: string | null; subdistrictCode: string | null;
  province: string | null; district: string | null; subdistrict: string | null; postcode: string | null;
  phone: string | null;
  contactEmail: string | null;
  website: string | null;
  logoUrl: string | null;
  customerDisplayBackgroundUrl: string | null;
  customerDisplayPromoSlides: string[];
  customerDisplayPromoIntervalSeconds: number;
  taxId: string | null;
  timezone: string | null;
  country: string | null;   // TH / AU / GB (legacy text "UK" is normalized to GB)
  currency: string | null;  // THB / AUD / GBP
  businessHours: string | null;
  restaurantOrderHours: RestaurantOrderInterval[];
  restaurantOrdersPaused: boolean;
  restaurantMerchantAbsorbLimit: number;
  shippingPolicy: string | null;
  returnPolicy: string | null;
  paymentAccounts: PaymentAccount[];
  shippingFlatRate: number | null;
  shippingFreeThreshold: number | null;
  shippingEstDaysMin: number | null;
  shippingEstDaysMax: number | null;
  // Carriers the shop actually uses. Empty = not specified, and the AI must not
  // offer the customer a carrier choice at all (7.46).
  enabledCarriers: Carrier[];
  // How shipping is priced (7.47). 'flat' = pre-7.47 behaviour.
  shippingMode: "flat" | "zone" | "carrier";
  shippingOriginProvince: string | null;
  shippingOriginPostcode: string | null;
  // [{zone,fee}] / [{maxGrams,surcharge}] — parsed + validated in shippingRates.ts
  shippingZoneRates: unknown;
  shippingWeightTiers: unknown;
  emailThemeColor: string | null;  // #RRGGBB — validated at the resolver before it reaches here
  storefrontThemeColor: string | null; // #RRGGBB — customer-visible storefront accent
  emailFooterText: string | null;  // ข้อความท้ายอีเมลแจ้งสถานะออร์เดอร์ (7.19/7.20)
  barcodeMasterContributionEnabled: boolean;
};

export type BusinessArchetypeLockState = {
  locked: boolean;
  reason: string | null;
};

const EMPTY: StoreProfile = {
  businessType: null,
  businessArchetype: null,
  aiLanguage: "th",
  aiOrderingStyle: "catalog_variant",
  aiRequiredFields: ["product", "size", "qty"],
  aiInterpretShortReplies: true,
  aiHandoffAfterFailedTurns: 3,
  receiptLanguageMode: "th",
  about: null, address: null, provinceCode:null,districtCode:null,subdistrictCode:null,
  province:null,district:null,subdistrict:null,postcode:null, phone: null, contactEmail: null, website: null,
  logoUrl: null, customerDisplayBackgroundUrl: null, customerDisplayPromoSlides: [],
  customerDisplayPromoIntervalSeconds: 8, taxId: null, timezone: null, country: null, currency: null,
  businessHours: null, shippingPolicy: null, returnPolicy: null,
  restaurantOrderHours: [], restaurantOrdersPaused: false, restaurantMerchantAbsorbLimit: 2000,
  paymentAccounts: [],
  shippingFlatRate: null, shippingFreeThreshold: null,
  shippingEstDaysMin: null, shippingEstDaysMax: null,
  enabledCarriers: [],
  shippingMode: "flat",
  shippingOriginProvince: null, shippingOriginPostcode: null,
  shippingZoneRates: [], shippingWeightTiers: [],
  emailThemeColor: null, storefrontThemeColor: null, emailFooterText: null,
  barcodeMasterContributionEnabled: false,
};

export const DEFAULT_EMAIL_THEME_COLOR = "#1677ff";

const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

export async function getStoreProfile(tenantId: string): Promise<StoreProfile> {
  return getOrSetCache(storeProfileCacheKey(tenantId), STORE_PROFILE_CACHE_TTL_SECONDS, () =>
    fetchStoreProfile(tenantId)
  );
}

async function fetchStoreProfile(tenantId: string): Promise<StoreProfile> {
  return fetchStoreProfileWithClient(tenantId);
}

async function fetchStoreProfileWithClient(tenantId: string, client?: PoolClient): Promise<StoreProfile> {
  const sql =
    `SELECT business_archetype, business_type, ai_language, ai_ordering_style, ai_required_fields,
            ai_interpret_short_replies, ai_handoff_after_failed_turns, receipt_language_mode,
            about, address, phone, contact_email, website, logo_url, customer_display_background_url,
            customer_display_promo_slides, customer_display_promo_interval_seconds, tax_id,
            COALESCE(to_jsonb(bms_store_profile)->>'timezone_code', timezone) AS timezone,
            COALESCE(to_jsonb(bms_store_profile)->>'country_code', country) AS country,
            COALESCE(to_jsonb(bms_store_profile)->>'currency_code', currency) AS currency,
            business_hours, restaurant_order_hours,
            restaurant_orders_paused, restaurant_merchant_absorb_limit, shipping_policy, return_policy,
            payment_accounts, shipping_flat_rate, shipping_free_threshold,
            shipping_est_days_min, shipping_est_days_max, enabled_carriers,
            shipping_mode, shipping_origin_province, shipping_origin_postcode,
            shipping_zone_rates, shipping_weight_tiers,
            email_theme_color, storefront_theme_color, email_footer_text, barcode_master_contribution_enabled,
            province_code,district_code,subdistrict_code,province,district,subdistrict,postcode
       FROM bms_store_profile WHERE tenant_id = $1`;
  const res = client ? await client.query<any>(sql, [tenantId]) : await query<any>(sql, [tenantId]);
  const r = res.rows[0];
  if (!r) return { ...EMPTY };
  return {
    businessArchetype: normalizeShopArchetype(r.business_archetype) ?? null,
    businessType: r.business_type ?? null,
    aiLanguage: r.ai_language || "th",
    aiOrderingStyle: r.ai_ordering_style || "catalog_variant",
    aiRequiredFields: Array.isArray(r.ai_required_fields) ? r.ai_required_fields : ["product", "size", "qty"],
    aiInterpretShortReplies: r.ai_interpret_short_replies !== false,
    aiHandoffAfterFailedTurns: Number(r.ai_handoff_after_failed_turns || 3),
    receiptLanguageMode: isReceiptLanguageMode(r.receipt_language_mode) ? r.receipt_language_mode : "th",
    about: r.about ?? null,
    address: r.address ?? null,
    provinceCode:r.province_code??null,districtCode:r.district_code??null,subdistrictCode:r.subdistrict_code??null,
    province:r.province??null,district:r.district??null,subdistrict:r.subdistrict??null,postcode:r.postcode??null,
    phone: r.phone ?? null,
    contactEmail: r.contact_email ?? null,
    website: r.website ?? null,
    logoUrl: r.logo_url ?? null,
    customerDisplayBackgroundUrl: r.customer_display_background_url ?? null,
    customerDisplayPromoSlides: Array.isArray(r.customer_display_promo_slides)
      ? r.customer_display_promo_slides.filter((value: unknown): value is string => typeof value === "string")
      : [],
    customerDisplayPromoIntervalSeconds: Number(r.customer_display_promo_interval_seconds ?? 8),
    taxId: r.tax_id ?? null,
    timezone: r.timezone ?? null,
    country: r.country ?? null,
    currency: r.currency ?? null,
    businessHours: r.business_hours ?? null,
    restaurantOrderHours: normalizeRestaurantOrderHours(r.restaurant_order_hours),
    restaurantOrdersPaused: Boolean(r.restaurant_orders_paused),
    restaurantMerchantAbsorbLimit: Number(r.restaurant_merchant_absorb_limit ?? 2000),
    shippingPolicy: r.shipping_policy ?? null,
    returnPolicy: r.return_policy ?? null,
    paymentAccounts: Array.isArray(r.payment_accounts) ? r.payment_accounts : [],
    shippingFlatRate: num(r.shipping_flat_rate),
    shippingFreeThreshold: num(r.shipping_free_threshold),
    shippingEstDaysMin: r.shipping_est_days_min ?? null,
    shippingEstDaysMax: r.shipping_est_days_max ?? null,
    enabledCarriers: Array.isArray(r.enabled_carriers) ? r.enabled_carriers.filter(isCarrier) : [],
    shippingMode: SHIPPING_MODES.has(r.shipping_mode) ? r.shipping_mode : "flat",
    shippingOriginProvince: r.shipping_origin_province ?? null,
    shippingOriginPostcode: r.shipping_origin_postcode ?? null,
    shippingZoneRates: Array.isArray(r.shipping_zone_rates) ? r.shipping_zone_rates : [],
    shippingWeightTiers: Array.isArray(r.shipping_weight_tiers) ? r.shipping_weight_tiers : [],
    emailThemeColor: r.email_theme_color ?? null,
    storefrontThemeColor: r.storefront_theme_color ?? null,
    emailFooterText: r.email_footer_text ?? null,
    barcodeMasterContributionEnabled: r.barcode_master_contribution_enabled === true,
  };
}

export type StoreProfileInput = Partial<StoreProfile> & { tenantName?: string | null };

const NON_NULL_PROFILE_KEYS = [
  "aiLanguage", "aiOrderingStyle", "aiRequiredFields", "aiInterpretShortReplies",
  "aiHandoffAfterFailedTurns", "receiptLanguageMode", "restaurantOrderHours",
  "restaurantOrdersPaused", "restaurantMerchantAbsorbLimit", "paymentAccounts",
  "enabledCarriers", "shippingMode", "shippingZoneRates", "shippingWeightTiers",
  "barcodeMasterContributionEnabled", "customerDisplayPromoSlides", "customerDisplayPromoIntervalSeconds",
] as const satisfies ReadonlyArray<keyof StoreProfile>;

/** GraphQL nullable fields may arrive as null, but these domain values map to NOT NULL columns. */
export function mergeStoreProfileInput(current: StoreProfile, input: StoreProfileInput): StoreProfile {
  const { tenantName: _tenantName, ...profileInput } = input;
  const merged = { ...current, ...profileInput } as StoreProfile;
  for (const key of NON_NULL_PROFILE_KEYS) {
    if (input[key] == null) (merged as any)[key] = current[key];
  }
  return merged;
}

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const BUSINESS_TYPES = new Set(["fashion", "beauty", "food", "electronics", "home", "general"]);
const AI_LANGUAGES = new Set(["th", "en", "th-en"]);
const AI_ORDERING_STYLES = new Set(["catalog_variant", "simple_catalog", "inquiry_first"]);
const AI_REQUIRED_FIELDS = new Set(["product", "size", "qty"]);
const SHIPPING_MODES = new Set(["flat", "zone", "carrier"]);
const ARCHETYPE_LOCK_REASON =
  "ร้านนี้มีออร์เดอร์จริงแล้ว จึงล็อก Shop archetype ไว้เพื่อกัน AI / checklist / preset เปลี่ยนตามหลังข้อมูลจริง";
const REAL_ORDER_EXISTS_SQL = `
  SELECT EXISTS (
    SELECT 1
      FROM bms_orders
     WHERE tenant_id = $1
       AND (customer_ref IS NULL OR customer_ref NOT LIKE 'FAKE-%')
  ) AS has_orders`;

async function businessArchetypeLockState(
  tenantId: string,
  client?: PoolClient
): Promise<BusinessArchetypeLockState> {
  const result = client
    ? await client.query<{ has_orders: boolean }>(REAL_ORDER_EXISTS_SQL, [tenantId])
    : await query<{ has_orders: boolean }>(REAL_ORDER_EXISTS_SQL, [tenantId]);
  const locked = Boolean(result.rows[0]?.has_orders);
  return { locked, reason: locked ? ARCHETYPE_LOCK_REASON : null };
}

export async function getBusinessArchetypeLockState(tenantId: string): Promise<BusinessArchetypeLockState> {
  return businessArchetypeLockState(tenantId);
}

export async function upsertStoreProfile(
  tenantId: string,
  input: StoreProfileInput,
  editorId?: string | null
): Promise<StoreProfile> {
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId, editorId ? { editorId } : undefined);
    // The tenant row is also referenced by every order. FOR UPDATE serializes this
    // decision with a concurrent order INSERT, so "first real order" is an exact boundary.
    const tenant = await client.query<{ name: string }>(`SELECT name FROM bms_tenants WHERE id = $1 FOR UPDATE`, [tenantId]);
    if (!tenant.rowCount) throw new Error("ไม่พบร้านที่ระบุ");
    const tenantName = input.tenantName === undefined ? undefined :
      typeof input.tenantName === "string" ? input.tenantName.trim() : "";
    if (tenantName !== undefined && tenantName !== tenant.rows[0].name &&
        (!tenantName || tenantName.length > 120)) {
      throw new Error("ชื่อร้านต้องมีความยาว 1–120 ตัวอักษร");
    }

    // Merge from the transaction's fresh row, never from the read-through cache. Otherwise
    // an unrelated concurrent save can write a stale archetype back over the locked value.
    const cur = await fetchStoreProfileWithClient(tenantId, client);
    const merged = mergeStoreProfileInput(cur, input);
    validateStoreProfileShippingFields(input, cur);

    // Validate explicit locale changes against the platform catalogue. During a
    // rolling deploy the catalogue may not exist yet, so the code fallback is
    // intentionally the same three values seeded by migration 10.83.
    if (input.country !== undefined || input.currency !== undefined || input.timezone !== undefined) {
      let countries = new Set<string>(FALLBACK_COUNTRIES.map(row => row.code));
      let currencies = new Set<string>(FALLBACK_CURRENCIES.map(row => row.code));
      let timezones = new Set<string>(FALLBACK_TIMEZONES.map(row => row.code));
      const catalogueTables = await client.query<{ countries:string|null;currencies:string|null;timezones:string|null }>(
        `SELECT to_regclass('public.bms_master_countries')::text AS countries,
                to_regclass('public.bms_master_currencies')::text AS currencies,
                to_regclass('public.bms_master_timezones')::text AS timezones`
      );
      if (catalogueTables.rows[0]?.countries && catalogueTables.rows[0]?.currencies && catalogueTables.rows[0]?.timezones) {
        const [countryRows,currencyRows,timezoneRows] = await Promise.all([
          client.query<{code:string}>(`SELECT code FROM bms_master_countries WHERE active`),
          client.query<{code:string}>(`SELECT code FROM bms_master_currencies WHERE active`),
          client.query<{code:string}>(`SELECT code FROM bms_master_timezones WHERE active`),
        ]);
        countries = new Set(countryRows.rows.map(row=>row.code));
        currencies = new Set(currencyRows.rows.map(row=>row.code));
        timezones = new Set(timezoneRows.rows.map(row=>row.code));
      }
      // An unmapped legacy value in another field must not block a partial repair.
      if (input.country !== undefined) {
        merged.country = merged.country == null ? null : String(merged.country).trim().toUpperCase() || null;
        if (merged.country && !countries.has(merged.country)) throw new Error("รหัสประเทศไม่อยู่ในข้อมูลกลาง");
      }
      if (input.currency !== undefined) {
        merged.currency = merged.currency == null ? null : String(merged.currency).trim().toUpperCase() || null;
        if (merged.currency && !currencies.has(merged.currency)) throw new Error("รหัสสกุลเงินไม่อยู่ในข้อมูลกลาง");
      }
      if (input.timezone !== undefined) {
        merged.timezone = merged.timezone == null ? null : String(merged.timezone).trim() || null;
        if (merged.timezone && !timezones.has(merged.timezone)) throw new Error("เขตเวลาไม่อยู่ในข้อมูลกลาง");
      }
    }

    const rawBusinessArchetype = merged.businessArchetype?.trim?.() ?? merged.businessArchetype;
    const normalizedBusinessArchetype = normalizeShopArchetype(rawBusinessArchetype);
    if (rawBusinessArchetype && !normalizedBusinessArchetype) {
      throw new Error("archetype ร้านไม่ถูกต้อง");
    }
    merged.businessArchetype = normalizedBusinessArchetype;
    // A selected archetype is the authoritative classification. The legacy type
    // remains independently editable only for shops that have no archetype yet.
    if (merged.businessArchetype) merged.businessType = archetypeToBusinessType(merged.businessArchetype);
    const currentArchetype = normalizeShopArchetype(cur.businessArchetype);
    if (currentArchetype !== merged.businessArchetype) {
      // Deprecated/disabled ids remain readable for existing shops, but they cannot be
      // selected for a new shop or introduced later through a crafted GraphQL request.
      if (merged.businessArchetype && !isShopArchetypeAvailableForNewInstall(merged.businessArchetype)) {
        throw new Error("archetype ร้านนี้ไม่เปิดให้เลือกใหม่แล้ว");
      }
      const archetypeLock = await businessArchetypeLockState(tenantId, client);
      if (archetypeLock.locked) {
        throw new Error(archetypeLock.reason ?? ARCHETYPE_LOCK_REASON);
      }
    }
    if (merged.businessType != null && !BUSINESS_TYPES.has(merged.businessType)) {
      throw new Error("ประเภทร้านไม่ถูกต้อง");
    }
    if (!AI_LANGUAGES.has(merged.aiLanguage)) throw new Error("ภาษาหลักของ AI ไม่ถูกต้อง");
    if (!isReceiptLanguageMode(merged.receiptLanguageMode)) throw new Error("ภาษาใบเสร็จไม่ถูกต้อง");
    if (!AI_ORDERING_STYLES.has(merged.aiOrderingStyle)) throw new Error("รูปแบบการรับออร์เดอร์ไม่ถูกต้อง");
    merged.aiRequiredFields = Array.from(new Set(merged.aiRequiredFields)).filter((field) => AI_REQUIRED_FIELDS.has(field));
    if (!merged.aiRequiredFields.includes("product") || !merged.aiRequiredFields.includes("qty")) {
      throw new Error("ข้อมูลที่ต้องถามต้องมีสินค้าและจำนวน");
    }
    merged.aiHandoffAfterFailedTurns = Math.trunc(Number(merged.aiHandoffAfterFailedTurns));
    if (merged.aiHandoffAfterFailedTurns < 1 || merged.aiHandoffAfterFailedTurns > 10) {
      throw new Error("จำนวนรอบก่อนส่งต่อแอดมินต้องอยู่ระหว่าง 1–10");
    }
    // Drop unknown carrier codes rather than throwing — same forgiving filter as aiRequiredFields.
    merged.enabledCarriers = Array.from(new Set(merged.enabledCarriers ?? [])).filter(isCarrier);
    merged.restaurantOrderHours = normalizeRestaurantOrderHours(merged.restaurantOrderHours);
    merged.restaurantMerchantAbsorbLimit = Number(merged.restaurantMerchantAbsorbLimit);
    if (!Number.isFinite(merged.restaurantMerchantAbsorbLimit) || merged.restaurantMerchantAbsorbLimit < 0) {
      throw new Error("เพดานส่วนต่างที่ร้านรับต้องเป็นจำนวนตั้งแต่ 0 ขึ้นไป");
    }

    if (!SHIPPING_MODES.has(merged.shippingMode)) throw new Error("รูปแบบการคิดค่าส่งไม่ถูกต้อง");
    // Normalize/validate through the same parsers the rate engine uses, so what we store
    // is exactly what quoteShipping() will accept — no silently-ignored rows in the DB.
    merged.shippingZoneRates = parseZoneRates(merged.shippingZoneRates);
    merged.shippingWeightTiers = parseWeightTiers(merged.shippingWeightTiers);
    if (merged.shippingMode === "zone" && (merged.shippingZoneRates as unknown[]).length === 0) {
      throw new Error("โหมดคิดค่าส่งตามโซน ต้องตั้งเรตอย่างน้อย 1 โซน");
    }
    merged.shippingOriginProvince = normalizeProvince(merged.shippingOriginProvince);
    if (merged.shippingOriginPostcode != null) {
      const pc = String(merged.shippingOriginPostcode).trim();
      if (pc && !/^\d{5}$/.test(pc)) throw new Error("รหัสไปรษณีย์ต้นทางต้องเป็นเลข 5 หลัก");
      merged.shippingOriginPostcode = pc || null;
    }
    if (merged.emailThemeColor != null) {
      const color = merged.emailThemeColor.trim();
      if (color && !HEX_COLOR_RE.test(color)) {
        throw new Error("สีธีมอีเมลต้องเป็นรหัสสี hex แบบ #RRGGBB (เช่น #1677ff)");
      }
      merged.emailThemeColor = color || null;
    }
    if (merged.storefrontThemeColor != null) {
      const color = merged.storefrontThemeColor.trim();
      if (color && !HEX_COLOR_RE.test(color)) throw new Error("สีร้านค้าสาธารณะต้องเป็นรหัสสี hex แบบ #RRGGBB");
      merged.storefrontThemeColor = color || null;
    }
    if (merged.emailFooterText != null) {
      merged.emailFooterText = merged.emailFooterText.trim().slice(0, 300) || null;
    }
    if (merged.customerDisplayBackgroundUrl != null) {
      merged.customerDisplayBackgroundUrl = merged.customerDisplayBackgroundUrl.trim().slice(0, 2048) || null;
      if (merged.customerDisplayBackgroundUrl && !/^\/api\/files\/\d+$/.test(merged.customerDisplayBackgroundUrl)) {
        throw new Error("รูปพื้นหลังจอลูกค้าต้องมาจากไฟล์ที่อัปโหลดในระบบ");
      }
    }
    if (!Array.isArray(merged.customerDisplayPromoSlides)) throw new Error("สไลด์จอลูกค้าต้องเป็นรายการรูปภาพ");
    if (merged.customerDisplayPromoSlides.length > 8) throw new Error("สไลด์จอลูกค้ามีได้สูงสุด 8 รูป");
    merged.customerDisplayPromoSlides = Array.from(new Set(merged.customerDisplayPromoSlides.map((value) => String(value).trim())))
      .filter(Boolean)
      .slice(0, 8);
    if (merged.customerDisplayPromoSlides.some((value) => !/^\/api\/files\/\d+$/.test(value))) {
      throw new Error("สไลด์จอลูกค้าต้องมาจากไฟล์ที่อัปโหลดในระบบ");
    }
    merged.customerDisplayPromoIntervalSeconds = Math.trunc(Number(merged.customerDisplayPromoIntervalSeconds));
    if (!Number.isFinite(merged.customerDisplayPromoIntervalSeconds)
      || merged.customerDisplayPromoIntervalSeconds < 4
      || merged.customerDisplayPromoIntervalSeconds > 30) {
      throw new Error("เวลาเปลี่ยนสไลด์จอลูกค้าต้องอยู่ระหว่าง 4-30 วินาที");
    }
    // payment_accounts is JSONB, so bound and normalize the values here rather
    // than allowing an admin form to persist an arbitrarily large QR payload.
    // 2 KB is comfortably above normal merchant-presented EMV payloads while
    // still small enough to render reliably on the customer display.
    merged.paymentAccounts = (merged.paymentAccounts ?? []).slice(0, 20).map((account) => {
      const type = String(account?.type ?? "BANK").trim().toUpperCase().slice(0, 40) || "BANK";
      const promptpayId = String(account?.promptpayId ?? "").trim().slice(0, 80) || null;
      const qrPayload = String(account?.qrPayload ?? "").trim().slice(0, 2048) || null;
      if ((type === "PROMPTPAY" || type === "QR") && qrPayload) {
        let qrRecipientId: string;
        try {
          qrRecipientId = promptPayRecipientId(validateReusablePromptPayQrPayload(qrPayload));
        } catch {
          throw new Error("QR พร้อมเพย์ต้องเป็น QR รับเงินแบบใช้ซ้ำที่ไม่ระบุยอดจากธนาคาร/ผู้ให้บริการ");
        }
        if (promptpayId?.replace(/\D/g, "") !== qrRecipientId) {
          throw new Error("PromptPay ID ไม่ตรงกับบัญชีปลายทางใน QR");
        }
      }
      return {
        type,
        bankCode: String(account?.bankCode ?? "").trim().toUpperCase().slice(0, 12) || null,
        bankName: String(account?.bankName ?? "").trim().slice(0, 120) || null,
        accountName: String(account?.accountName ?? "").trim().slice(0, 160) || null,
        accountNo: String(account?.accountNo ?? "").trim().slice(0, 80) || null,
        promptpayId,
        qrPayload,
        note: String(account?.note ?? "").trim().slice(0, 300) || null,
      };
    });
    // bankName is a display snapshot. Never trust a client-supplied name when a
    // master code is present; resolving here also lets an already configured,
    // inactive bank keep its historical account readable.
    for (const account of merged.paymentAccounts) {
      if (!account.bankCode) continue;
      const bank = await client.query<{ name_th: string }>(
        `SELECT name_th FROM bms_master_banks WHERE country_code='TH' AND code=$1`,
        [account.bankCode]
      );
      if (!bank.rowCount) throw new Error(`ไม่พบรหัสธนาคาร ${account.bankCode} ในข้อมูลกลาง`);
      account.bankName = bank.rows[0].name_th;
    }
    const structuredAddress = await resolveThaiAddressCodesInTx(client, merged);
    if (structuredAddress) Object.assign(merged, structuredAddress);

    await client.query(
      `INSERT INTO bms_store_profile (
        tenant_id, business_archetype, business_type, ai_language, ai_ordering_style, ai_required_fields,
        ai_interpret_short_replies, ai_handoff_after_failed_turns, receipt_language_mode,
        about, address, phone, contact_email, website, logo_url, tax_id,
        timezone, country, currency, business_hours, shipping_policy, return_policy,
        payment_accounts, shipping_flat_rate, shipping_free_threshold, shipping_est_days_min, shipping_est_days_max,
        enabled_carriers, email_theme_color, email_footer_text,
        shipping_mode, shipping_origin_province, shipping_origin_postcode,
        shipping_zone_rates, shipping_weight_tiers, restaurant_order_hours, restaurant_orders_paused, restaurant_merchant_absorb_limit,
        province_code,district_code,subdistrict_code,province,district,subdistrict,postcode,
        barcode_master_contribution_enabled, customer_display_background_url,
        customer_display_promo_slides, customer_display_promo_interval_seconds, storefront_theme_color
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23::jsonb,$24,$25,$26,$27,$28,$29,$30,
               $31,$32,$33,$34::jsonb,$35::jsonb,$36::jsonb,$37,$38,$39,$40,$41,$42,$43,$44,$45,$46,$47,$48::jsonb,$49,$50)
     ON CONFLICT (tenant_id) DO UPDATE SET
        business_archetype = EXCLUDED.business_archetype,
        business_type = EXCLUDED.business_type,
        ai_language = EXCLUDED.ai_language,
        ai_ordering_style = EXCLUDED.ai_ordering_style,
        ai_required_fields = EXCLUDED.ai_required_fields,
        ai_interpret_short_replies = EXCLUDED.ai_interpret_short_replies,
        ai_handoff_after_failed_turns = EXCLUDED.ai_handoff_after_failed_turns,
        receipt_language_mode = EXCLUDED.receipt_language_mode,
        about = EXCLUDED.about, address = EXCLUDED.address, phone = EXCLUDED.phone,
        contact_email = EXCLUDED.contact_email, website = EXCLUDED.website,
        logo_url = EXCLUDED.logo_url, tax_id = EXCLUDED.tax_id, timezone = EXCLUDED.timezone,
        country = EXCLUDED.country, currency = EXCLUDED.currency,
        business_hours = EXCLUDED.business_hours, shipping_policy = EXCLUDED.shipping_policy,
        return_policy = EXCLUDED.return_policy, payment_accounts = EXCLUDED.payment_accounts,
        shipping_flat_rate = EXCLUDED.shipping_flat_rate,
        shipping_free_threshold = EXCLUDED.shipping_free_threshold,
        shipping_est_days_min = EXCLUDED.shipping_est_days_min,
        shipping_est_days_max = EXCLUDED.shipping_est_days_max,
        enabled_carriers = EXCLUDED.enabled_carriers,
        shipping_mode = EXCLUDED.shipping_mode,
        shipping_origin_province = EXCLUDED.shipping_origin_province,
        shipping_origin_postcode = EXCLUDED.shipping_origin_postcode,
        shipping_zone_rates = EXCLUDED.shipping_zone_rates,
        shipping_weight_tiers = EXCLUDED.shipping_weight_tiers,
        restaurant_order_hours = EXCLUDED.restaurant_order_hours,
        restaurant_orders_paused = EXCLUDED.restaurant_orders_paused,
        restaurant_merchant_absorb_limit = EXCLUDED.restaurant_merchant_absorb_limit,
        province_code=EXCLUDED.province_code,district_code=EXCLUDED.district_code,
        subdistrict_code=EXCLUDED.subdistrict_code,province=EXCLUDED.province,
        district=EXCLUDED.district,subdistrict=EXCLUDED.subdistrict,postcode=EXCLUDED.postcode,
        email_theme_color = EXCLUDED.email_theme_color,
        email_footer_text = EXCLUDED.email_footer_text,
        barcode_master_contribution_enabled = EXCLUDED.barcode_master_contribution_enabled,
        customer_display_background_url = EXCLUDED.customer_display_background_url,
        customer_display_promo_slides = EXCLUDED.customer_display_promo_slides,
        customer_display_promo_interval_seconds = EXCLUDED.customer_display_promo_interval_seconds,
        storefront_theme_color = EXCLUDED.storefront_theme_color,
        updated_at = now()`,
      [
        tenantId, merged.businessArchetype, merged.businessType, merged.aiLanguage, merged.aiOrderingStyle, merged.aiRequiredFields,
        merged.aiInterpretShortReplies, merged.aiHandoffAfterFailedTurns, merged.receiptLanguageMode,
        merged.about, merged.address, merged.phone, merged.contactEmail, merged.website,
        merged.logoUrl, merged.taxId, merged.timezone, merged.country, merged.currency,
        merged.businessHours, merged.shippingPolicy, merged.returnPolicy,
        JSON.stringify(merged.paymentAccounts ?? []),
        merged.shippingFlatRate, merged.shippingFreeThreshold, merged.shippingEstDaysMin, merged.shippingEstDaysMax,
        merged.enabledCarriers, merged.emailThemeColor, merged.emailFooterText,
        merged.shippingMode, merged.shippingOriginProvince, merged.shippingOriginPostcode,
        JSON.stringify(merged.shippingZoneRates ?? []), JSON.stringify(merged.shippingWeightTiers ?? []),
        JSON.stringify(merged.restaurantOrderHours ?? []), merged.restaurantOrdersPaused, merged.restaurantMerchantAbsorbLimit,
        merged.provinceCode,merged.districtCode,merged.subdistrictCode,merged.province,merged.district,merged.subdistrict,merged.postcode,
        merged.barcodeMasterContributionEnabled, merged.customerDisplayBackgroundUrl,
        JSON.stringify(merged.customerDisplayPromoSlides), merged.customerDisplayPromoIntervalSeconds, merged.storefrontThemeColor,
      ]
    );
    if (tenantName !== undefined && tenantName !== tenant.rows[0].name) {
      await client.query(`UPDATE bms_tenants SET name = $2 WHERE id = $1`, [tenantId, tenantName]);
      if (editorId) {
        await client.query(
          `INSERT INTO bms_audit_log(tenant_id,actor,action,target,meta)
           VALUES($1,$2,'tenant.identity_update',$1::uuid::text,$3::jsonb)`,
          [tenantId, editorId, JSON.stringify({ name: tenantName })]
        );
      }
    }
    if (editorId) {
      await client.query(
        `INSERT INTO bms_audit_log(tenant_id,actor,action,target,meta)
         VALUES($1,$2,'store.profile_update',$1::uuid::text,'{}'::jsonb)`,
        [tenantId, editorId]
      );
    }
    await client.query("COMMIT");
    await invalidateCache(storeProfileCacheKey(tenantId));
    return merged;
  } catch (err) {
    try { await client.query("ROLLBACK"); } catch {}
    throw err;
  } finally {
    client.release();
  }
}

// ค่าส่งย้ายไปคิดที่ lib/bms/shippingRates.ts (quoteShipping) ตั้งแต่ 7.47 — จุดเดียว
// ที่รู้เรื่องโซน/น้ำหนัก/carrier ห้ามคำนวณค่าส่งซ้ำในไฟล์นี้อีก ไม่งั้นจะได้ตัวเลข
// คนละชุดระหว่างที่โชว์ลูกค้ากับที่เก็บเงินจริง
