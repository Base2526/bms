'use client';
import { gql, useQuery, useMutation } from "@apollo/client";
import { Card, Input, InputNumber, Button, Space, Tag, message, Form, Divider, Typography, Select, Row, Col, Switch, Alert, Collapse, Upload, Image } from "antd";
import { ShopOutlined, SaveOutlined, PlusOutlined, DeleteOutlined, UploadOutlined, PictureOutlined, LinkOutlined, CheckOutlined } from "@ant-design/icons";
import { useEffect, useRef, useState } from "react";
import { localizedShopArchetypeLabel, localizedShopArchetypeOptions, onboardingChecklistKeysForArchetype, archetypeToBusinessType, type ShopArchetype } from "@/lib/bms/shopArchetypes";
import { shopExperienceForArchetype } from "@/lib/bms/shopExperience";
import { CARRIER_CODES, CARRIER_LABELS } from "@/lib/bms/carriers/constants";
import { useI18n } from "@/lib/i18nContext";
import ThaiAddressFields from "@/components/ThaiAddressFields";
import { promptPayRecipientId, validateReusablePromptPayQrPayload } from "@/lib/bms/promptPayQr";

const { Text } = Typography;

const Q = gql`
  query {
    bmsMyTenant { id name slug }
    bmsStoreProfile {
      businessArchetype businessArchetypeLocked businessType aiLanguage aiOrderingStyle aiRequiredFields aiInterpretShortReplies aiHandoffAfterFailedTurns
      receiptLanguageMode
      about address provinceCode districtCode subdistrictCode province district subdistrict postcode phone contactEmail website logoUrl
      customerDisplayBackgroundUrl customerDisplayPromoSlides customerDisplayPromoIntervalSeconds
      taxId timezone country currency
      businessHours restaurantOrderHours restaurantOrdersPaused restaurantMerchantAbsorbLimit shippingPolicy returnPolicy
      paymentAccounts { type bankCode bankName accountName accountNo promptpayId qrPayload note }
      shippingFlatRate shippingFreeThreshold shippingEstDaysMin shippingEstDaysMax
      enabledCarriers
      shippingMode shippingOriginProvince shippingOriginPostcode
      shippingZoneRates { zone fee }
      shippingWeightTiers { maxGrams surcharge }
      emailThemeColor storefrontThemeColor emailFooterText
      barcodeMasterContributionEnabled
    }
    bmsMasterBanks(includeInactive: true) { code nameTh nameEn active }
  }
`;

const M_PROFILE = gql`
  mutation ($input: BmsStoreProfileInput!) {
    bmsUpsertStoreProfile(input: $input) { about }
  }
`;

const PROFILE_KEYS = [
  "businessType", "aiLanguage", "aiOrderingStyle", "aiRequiredFields", "aiInterpretShortReplies",
  "receiptLanguageMode",
  "businessArchetype",
  "aiHandoffAfterFailedTurns", "about", "address", "phone", "contactEmail", "website", "logoUrl", "customerDisplayBackgroundUrl",
  "customerDisplayPromoSlides", "customerDisplayPromoIntervalSeconds", "taxId",
  "provinceCode", "districtCode", "subdistrictCode", "postcode",
  "timezone", "country", "currency", "businessHours", "restaurantOrderHours", "restaurantOrdersPaused", "restaurantMerchantAbsorbLimit", "shippingPolicy", "returnPolicy",
  "shippingFlatRate", "shippingFreeThreshold", "shippingEstDaysMin", "shippingEstDaysMax",
  "enabledCarriers",
  "shippingMode", "shippingOriginProvince", "shippingOriginPostcode",
  "emailThemeColor", "storefrontThemeColor", "emailFooterText",
  "barcodeMasterContributionEnabled",
] as const;

const DEFAULT_EMAIL_THEME_COLOR = "#1677ff";
const MAX_LOGO_BYTES = 5 * 1024 * 1024;
const ALLOWED_LOGO_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_CUSTOMER_DISPLAY_BACKGROUND_BYTES = 5 * 1024 * 1024;
const MAX_PAYMENT_QR_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_PAYMENT_QR_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

function SectionHeader({ children, note }: { children: React.ReactNode; note?: string }) {
  return (
    <Space size={8} wrap>
      <Text strong style={{ fontSize: 13.5 }}>{children}</Text>
      {note && <Text type="secondary" style={{ fontSize: 12 }}>{note}</Text>}
    </Space>
  );
}

function PaymentQrPreview({ payload, label }: { payload?: string | null; label: string }) {
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const value = payload?.trim();
    if (!value) {
      setSrc(null);
      return () => { active = false; };
    }
    void import("qrcode")
      .then(({ default: QRCode }) => QRCode.toDataURL(value, {
        errorCorrectionLevel: "M",
        margin: 3,
        width: 320,
      }))
      .then((dataUrl) => { if (active) setSrc(dataUrl); })
      .catch(() => { if (active) setSrc(null); });
    return () => { active = false; };
  }, [payload]);

  if (!src) return null;
  return (
    <div style={{ marginBottom: 12 }}>
      <Text strong style={{ display: "block", marginBottom: 8 }}>{label}</Text>
      <Image src={src} alt={label} width={160} preview={false} />
    </div>
  );
}

export default function StoreProfileCard() {
  const { t, lang } = useI18n();
  const SHIPPING_MODE_OPTIONS = [
    { value: "flat", label: t("admin_store_profile.shipping_mode_flat") },
    { value: "zone", label: t("admin_store_profile.shipping_mode_zone") },
    { value: "carrier", label: t("admin_store_profile.shipping_mode_carrier") },
  ];
  const ZONE_OPTIONS = [
    { value: "BANGKOK", label: t("admin_store_profile.zone_bangkok") },
    { value: "PERIMETER", label: t("admin_store_profile.zone_perimeter") },
    { value: "UPCOUNTRY", label: t("admin_store_profile.zone_upcountry") },
  ];

  const [form] = Form.useForm();
  const { data, loading, refetch } = useQuery(Q, { fetchPolicy: "cache-and-network" });
  const masterBanks: Array<{ code: string; nameTh: string; nameEn: string; active: boolean }> = data?.bmsMasterBanks ?? [];
  const [saveProfile, { loading: savingP }] = useMutation(M_PROFILE);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [uploadingCustomerDisplayBackground, setUploadingCustomerDisplayBackground] = useState(false);
  const [uploadingCustomerDisplayPromo, setUploadingCustomerDisplayPromo] = useState(false);
  const [showLogoUrlInput, setShowLogoUrlInput] = useState(false);
  const [logoUrlDraft, setLogoUrlDraft] = useState("");
  const [decodingPaymentQrKey, setDecodingPaymentQrKey] = useState<number | null>(null);
  const decodingPaymentQrRef = useRef(false);
  const selectedArchetype = Form.useWatch("businessArchetype", form);
  const shopName = Form.useWatch("name", form) as string | undefined;
  const logoUrl = Form.useWatch("logoUrl", form) as string | null | undefined;
  const customerDisplayBackgroundUrl = Form.useWatch("customerDisplayBackgroundUrl", form) as string | null | undefined;
  const paymentAccounts = Form.useWatch("paymentAccounts", form) as Array<{
    type?: string;
    qrPayload?: string | null;
  }> | undefined;
  const configuredArchetype = data?.bmsStoreProfile?.businessArchetype as string | null | undefined;
  const activeArchetypeOptions = localizedShopArchetypeOptions(t);
  // Keep a deprecated type legible for an existing shop while omitting it from all
  // new selections. Ant Select would otherwise fall back to displaying the raw id.
  const archetypeOptions = configuredArchetype &&
    !activeArchetypeOptions.some((option) => option.value === configuredArchetype)
    ? [...activeArchetypeOptions, {
        value: configuredArchetype as ShopArchetype,
        label: localizedShopArchetypeLabel(configuredArchetype, t),
        disabled: true,
      }]
    : activeArchetypeOptions;
  const archetypeLocked = Boolean(data?.bmsStoreProfile?.businessArchetypeLocked);
  const checklistKeys = onboardingChecklistKeysForArchetype(selectedArchetype);
  const shopExperience = shopExperienceForArchetype(selectedArchetype);
  const highlightRestock = shopExperience.restockEmphasis;

  useEffect(() => {
    const tenantData = data?.bmsMyTenant;
    const p = data?.bmsStoreProfile;
    if (tenantData || p) {
      form.setFieldsValue({
        name: tenantData?.name || "",
        slug: tenantData?.slug || "",
        businessArchetype: p?.businessArchetype || undefined,
        businessType: p?.businessType || undefined,
        aiLanguage: p?.aiLanguage || "th",
        aiOrderingStyle: p?.aiOrderingStyle || "catalog_variant",
        aiRequiredFields: p?.aiRequiredFields || ["product", "size", "qty"],
        aiInterpretShortReplies: p?.aiInterpretShortReplies !== false,
        aiHandoffAfterFailedTurns: p?.aiHandoffAfterFailedTurns || 3,
        receiptLanguageMode: p?.receiptLanguageMode || "th",
        about: p?.about, address: p?.address, provinceCode:p?.provinceCode,districtCode:p?.districtCode,
        subdistrictCode:p?.subdistrictCode,postcode:p?.postcode, phone: p?.phone,
        contactEmail: p?.contactEmail, website: p?.website, logoUrl: p?.logoUrl,
        customerDisplayBackgroundUrl: p?.customerDisplayBackgroundUrl,
        customerDisplayPromoSlides: p?.customerDisplayPromoSlides || [],
        customerDisplayPromoIntervalSeconds: Number(p?.customerDisplayPromoIntervalSeconds ?? 8),
        taxId: p?.taxId,
        timezone: p?.timezone, country: p?.country || undefined, currency: p?.currency || undefined,
        businessHours: p?.businessHours,
        restaurantOrderHours: p?.restaurantOrderHours || [],
        restaurantOrdersPaused: p?.restaurantOrdersPaused === true,
        restaurantMerchantAbsorbLimit: Number(p?.restaurantMerchantAbsorbLimit ?? 2000),
        shippingPolicy: p?.shippingPolicy, returnPolicy: p?.returnPolicy,
        paymentAccounts: (p?.paymentAccounts || []).map((a: any) => ({ ...a })),
        shippingFlatRate: p?.shippingFlatRate, shippingFreeThreshold: p?.shippingFreeThreshold,
        shippingEstDaysMin: p?.shippingEstDaysMin, shippingEstDaysMax: p?.shippingEstDaysMax,
        enabledCarriers: p?.enabledCarriers || [],
        shippingMode: p?.shippingMode || "flat",
        shippingOriginProvince: p?.shippingOriginProvince,
        shippingOriginPostcode: p?.shippingOriginPostcode,
        shippingZoneRates: (p?.shippingZoneRates || []).map((r: any) => ({ zone: r.zone, fee: r.fee })),
        shippingWeightTiers: (p?.shippingWeightTiers || []).map((wt: any) => ({ maxGrams: wt.maxGrams, surcharge: wt.surcharge })),
        emailThemeColor: p?.emailThemeColor || DEFAULT_EMAIL_THEME_COLOR,
        storefrontThemeColor: p?.storefrontThemeColor || "#1677ff", emailFooterText: p?.emailFooterText,
        barcodeMasterContributionEnabled: p?.barcodeMasterContributionEnabled === true,
      });
    }
  }, [data, form]);

  const onFinish = async (v: any) => {
    if (decodingPaymentQrRef.current) return;
    try {
      // Save the tenant name and profile in one server transaction.
      const input: any = {};
      for (const k of PROFILE_KEYS) input[k] = v[k] ?? null;
      input.tenantName = v.name?.trim() || null;
      // This field is a NOT NULL boolean. Conditional form rendering may omit it while the
      // archetype data is loading, so preserve the server value instead of sending null.
      input.restaurantOrdersPaused = v.restaurantOrdersPaused
        ?? data?.bmsStoreProfile?.restaurantOrdersPaused
        ?? false;
      // Archetype is now the single visible driver, but older shops may have only the
      // legacy AI business type. Preserve that value until the operator actually picks
      // an archetype; saving an unrelated profile field must not silently reset AI context.
      input.businessType = v.businessArchetype
        ? archetypeToBusinessType(v.businessArchetype)
        : (v.businessType ?? null);
      input.paymentAccounts = (v.paymentAccounts || []).map((a: any) => ({
        type: a.type || "BANK", bankCode: a.bankCode ?? null, bankName: a.bankName ?? null, accountName: a.accountName ?? null,
        accountNo: a.accountNo ?? null, promptpayId: a.promptpayId ?? null,
        qrPayload: a.qrPayload ?? null, note: a.note ?? null,
      }));
      // Form.List rows can be half-filled while editing — drop those instead of
      // sending nulls the backend parser would silently discard anyway.
      input.shippingZoneRates = (v.shippingZoneRates || [])
        .filter((r: any) => r?.zone && r?.fee != null)
        .map((r: any) => ({ zone: r.zone, fee: Number(r.fee) }));
      input.shippingWeightTiers = (v.shippingWeightTiers || [])
        .filter((wt: any) => wt?.maxGrams != null && wt?.surcharge != null)
        .map((wt: any) => ({ maxGrams: Number(wt.maxGrams), surcharge: Number(wt.surcharge) }));
      await saveProfile({ variables: { input } });
      message.success(t("admin_store_profile.save_success"));
      refetch();
    } catch (e: any) {
      message.error(e?.message || t("admin_store_profile.save_failed"));
    }
  };

  const uploadLogo = async (file: File) => {
    if (!ALLOWED_LOGO_TYPES.has(file.type)) {
      message.error(t("admin_store_profile.logo_upload_type_error"));
      return false;
    }
    if (file.size > MAX_LOGO_BYTES) {
      message.error(t("admin_store_profile.logo_upload_size_error"));
      return false;
    }

    setUploadingLogo(true);
    try {
      const body = new FormData();
      body.append("file", file);
      const response = await fetch("/api/bms/store-profile/logo/upload", {
        method: "POST",
        body,
        credentials: "include",
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.url) {
        throw new Error(result?.error || t("admin_store_profile.logo_upload_failed"));
      }
      form.setFieldsValue({ logoUrl: result.url });
      setShowLogoUrlInput(false);
      setLogoUrlDraft("");
      message.success(t("admin_store_profile.logo_upload_success"));
    } catch (error: any) {
      message.error(error?.message || t("admin_store_profile.logo_upload_failed"));
    } finally {
      setUploadingLogo(false);
    }
    return false;
  };

  const openLogoUrlInput = () => {
    setLogoUrlDraft(logoUrl?.startsWith("/api/files/") ? "" : (logoUrl ?? ""));
    setShowLogoUrlInput(true);
  };

  const applyLogoUrl = () => {
    form.setFieldsValue({ logoUrl: logoUrlDraft.trim() || null });
    setShowLogoUrlInput(false);
  };

  const removeLogo = () => {
    form.setFieldsValue({ logoUrl: null });
    setLogoUrlDraft("");
    setShowLogoUrlInput(false);
  };

  const uploadCustomerDisplayBackground = async (file: File) => {
    if (!ALLOWED_LOGO_TYPES.has(file.type)) {
      message.error(t("admin_store_profile.customer_display_background_type_error"));
      return false;
    }
    if (file.size > MAX_CUSTOMER_DISPLAY_BACKGROUND_BYTES) {
      message.error(t("admin_store_profile.customer_display_background_size_error"));
      return false;
    }

    setUploadingCustomerDisplayBackground(true);
    try {
      const body = new FormData();
      body.append("file", file);
      const response = await fetch("/api/bms/store-profile/customer-display-background/upload", {
        method: "POST",
        body,
        credentials: "include",
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.url) {
        throw new Error(result?.error || t("admin_store_profile.customer_display_background_upload_failed"));
      }
      form.setFieldValue("customerDisplayBackgroundUrl", result.url);
      message.success(t("admin_store_profile.customer_display_background_upload_success"));
    } catch (error: any) {
      message.error(error?.message || t("admin_store_profile.customer_display_background_upload_failed"));
    } finally {
      setUploadingCustomerDisplayBackground(false);
    }
    return false;
  };

  const removeCustomerDisplayBackground = () => {
    form.setFieldValue("customerDisplayBackgroundUrl", null);
  };

  const uploadCustomerDisplayPromo = async (file: File, add: (value: string) => void) => {
    if (!ALLOWED_LOGO_TYPES.has(file.type)) {
      message.error(t("admin_store_profile.customer_display_background_type_error"));
      return false;
    }
    if (file.size > MAX_CUSTOMER_DISPLAY_BACKGROUND_BYTES) {
      message.error(t("admin_store_profile.customer_display_background_size_error"));
      return false;
    }
    const existing = form.getFieldValue("customerDisplayPromoSlides") ?? [];
    if (existing.length >= 8) {
      message.warning(t("admin_store_profile.customer_display_promo_limit"));
      return false;
    }
    setUploadingCustomerDisplayPromo(true);
    try {
      const body = new FormData();
      body.append("file", file);
      const response = await fetch("/api/bms/store-profile/customer-display-background/upload", {
        method: "POST", body, credentials: "include",
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.url) throw new Error(result?.error || t("admin_store_profile.customer_display_promo_upload_failed"));
      add(result.url);
      message.success(t("admin_store_profile.customer_display_promo_upload_success"));
    } catch (error: any) {
      message.error(error?.message || t("admin_store_profile.customer_display_promo_upload_failed"));
    } finally {
      setUploadingCustomerDisplayPromo(false);
    }
    return false;
  };

  const readPaymentQrImage = async (file: File, fieldName: number, fieldKey: number) => {
    // Only one decode at a time; keep Form.List indices stable until it completes.
    if (decodingPaymentQrRef.current) return false;
    if (!ALLOWED_PAYMENT_QR_IMAGE_TYPES.has(file.type)) {
      message.error(t("admin_store_profile.qr_image_type_error"));
      return false;
    }
    if (file.size > MAX_PAYMENT_QR_IMAGE_BYTES) {
      message.error(t("admin_store_profile.qr_image_size_error"));
      return false;
    }

    decodingPaymentQrRef.current = true;
    setDecodingPaymentQrKey(fieldKey);
    const targetAccount = form.getFieldValue(["paymentAccounts", fieldName]);
    const objectUrl = URL.createObjectURL(file);
    try {
      const { BrowserQRCodeReader } = await import("@zxing/browser");
      const result = await new BrowserQRCodeReader().decodeFromImageUrl(objectUrl);
      const payload = result.getText().trim();
      if (!payload || payload.length > 2048) {
        throw new Error(t("admin_store_profile.qr_image_payload_error"));
      }
      const recipientId = promptPayRecipientId(validateReusablePromptPayQrPayload(payload));
      // A background profile refresh can replace rows even while controls are disabled.
      if (form.getFieldValue(["paymentAccounts", fieldName]) !== targetAccount) return false;
      const currentId = String(form.getFieldValue(["paymentAccounts", fieldName, "promptpayId"]) ?? "")
        .replace(/\D/g, "");
      if (currentId && currentId !== recipientId) {
        throw new Error(t("admin_store_profile.qr_image_recipient_mismatch"));
      }
      form.setFieldValue(["paymentAccounts", fieldName, "promptpayId"], recipientId);
      form.setFieldValue(["paymentAccounts", fieldName, "qrPayload"], payload);
      message.success(t("admin_store_profile.qr_image_read_success"));
    } catch (error: any) {
      const translated = [
        t("admin_store_profile.qr_image_payload_error"),
        t("admin_store_profile.qr_image_recipient_mismatch"),
      ].includes(error?.message)
        ? error.message
        : error?.message === "PROMPTPAY_BASE_QR_MUST_BE_AMOUNT_FREE"
          ? t("admin_store_profile.qr_image_amount_error")
          : typeof error?.message === "string" && /^(?:INVALID_|UNSUPPORTED_|NOT_|PROMPTPAY_)/.test(error.message)
            ? t("admin_store_profile.qr_image_invalid_error")
        : t("admin_store_profile.qr_image_read_failed");
      message.error(translated);
    } finally {
      URL.revokeObjectURL(objectUrl);
      decodingPaymentQrRef.current = false;
      setDecodingPaymentQrKey(null);
    }
    return false;
  };

  return (
    <Card
      title={<Space><Tag color="green"><ShopOutlined /> {t("admin_store_profile.card_title")}</Tag><Text type="secondary" style={{ fontSize: 12, fontWeight: 400 }}>{t("admin_store_profile.card_subtitle")}</Text></Space>}
      loading={loading}
      style={{ marginBottom: 16 }}
    >
      <div style={{ maxWidth: 920 }}>
        <Text type="secondary" style={{ display: "block", marginBottom: 16 }}>
          {t("admin_store_profile.intro")}
        </Text>
        <Form form={form} layout="vertical" onFinish={onFinish} requiredMark="optional" disabled={decodingPaymentQrKey !== null}>
          {/* แต่ละหมวดเป็น Collapse panel — เดิมทั้ง 8 หมวดเรียงต่อกันเป็นฟอร์มยาวเดียว ต้องเลื่อนผ่าน
              ทุกหมวดแม้จะมาแก้แค่จุดเดียว (เช่น มาต่ออายุบัญชีรับเงินแต่ต้องเลื่อนผ่าน AI/ค่าส่งก่อน)
              forceRender เพื่อให้ทุก Form.Item ลงทะเบียนกับ form store ตั้งแต่แรก ไม่ต้องพึ่ง lazy-mount */}
          <Collapse
            defaultActiveKey={["shop-name"]}
            style={{ marginBottom: 20 }}
            items={[
              {
                key: "shop-name",
                forceRender: true,
                label: <SectionHeader>{t("admin_store_profile.section_shop_name")}</SectionHeader>,
                children: (
                  <Row gutter={16}>
                    <Col xs={24} md={14}>
                      <Form.Item name="name" label={t("admin_store_profile.shop_name_label")} rules={[{ required: true, message: t("admin_store_profile.shop_name_required") }]}>
                        <Input placeholder={t("admin_store_profile.shop_name_placeholder")} />
                      </Form.Item>
                    </Col>
                    <Col xs={24} md={10}>
                      <Form.Item name="slug" label={t("admin_store_profile.slug_label")} tooltip={t("admin_store_profile.slug_tooltip")}>
                        <Input disabled addonBefore="/" />
                      </Form.Item>
                    </Col>
                  </Row>
                ),
              },
              {
                key: "business-profile",
                forceRender: true,
                label: <SectionHeader note={t("admin_store_profile.section_business_profile_note")}>{t("admin_store_profile.section_business_profile")}</SectionHeader>,
                children: (
                  <>
                    <Row gutter={16}>
                      <Col xs={24} md={12}>
                        <Form.Item name="businessArchetype" label={t("admin_store_profile.shop_archetype_label")}>
                          <Select
                            allowClear
                            disabled={archetypeLocked}
                            placeholder={t("admin_store_profile.shop_archetype_placeholder")}
                            options={archetypeOptions}
                            onChange={(value) => form.setFieldValue(
                              "businessType",
                              value ? archetypeToBusinessType(value) : null
                            )}
                          />
                        </Form.Item>
                        <Form.Item name="businessType" hidden><Input /></Form.Item>
                      </Col>
                      <Col xs={24} md={12}>
                        <Alert closable
                          type={shopExperience.specialMode === "NONE" ? "info" : "warning"}
                          showIcon
                          message={t(shopExperience.descriptionKey)}
                          description={shopExperience.specialMode === "NONE"
                            ? t("admin_store_profile.archetype_effect_desc")
                            : t(`admin_store_profile.special_mode_${shopExperience.specialMode.toLowerCase()}`)}
                        />
                      </Col>
                    </Row>
                    {archetypeLocked && (
                      <Alert closable
                        style={{ marginBottom: 12 }}
                        type="warning"
                        showIcon
                        message={t("admin_store_profile.archetype_locked_title")}
                        description={t("admin_store_profile.archetype_locked_desc")}
                      />
                    )}
                    {shopExperience.recommendedCapabilities.length > 0 && (
                      <Space wrap style={{ marginBottom: 12 }}>
                        <Text type="secondary">{t("admin_store_profile.recommended_capabilities")}</Text>
                        {shopExperience.recommendedCapabilities.map((capability) => (
                          <Tag key={capability}>{t(`admin_stock.cap_${capability.toLowerCase()}_title`)}</Tag>
                        ))}
                      </Space>
                    )}
                    <Alert closable
                      style={{ marginBottom: 4 }}
                      type={highlightRestock ? "success" : "info"}
                      showIcon
                      message={highlightRestock ? t("admin_store_profile.checklist_highlight_title") : t("admin_store_profile.checklist_default_title")}
                      description={
                        <div>
                          {checklistKeys.map((key) => <div key={key}>- {t(`admin_getting_started.${key}`)}</div>)}
                          {highlightRestock && (
                            <div style={{ marginTop: 8 }}>
                              - {t("admin_store_profile.checklist_restock_hint")} <b>/admin/restock-subscriptions</b> {t("admin_store_profile.checklist_restock_hint_end")}
                            </div>
                          )}
                        </div>
                      }
                    />
                  </>
                ),
              },
              {
                key: "receipt-language",
                forceRender: true,
                label: <SectionHeader note={t("admin_store_profile.section_receipt_language_note")}>{t("admin_store_profile.section_receipt_language")}</SectionHeader>,
                children: (
                  <Row gutter={16}>
                    <Col xs={24} md={12}>
                      <Form.Item name="receiptLanguageMode" label={t("admin_store_profile.receipt_language_label")}>
                        <Select options={[
                          { value: "th", label: t("admin_store_profile.receipt_language_th") },
                          { value: "en", label: t("admin_store_profile.receipt_language_en") },
                          { value: "bilingual", label: t("admin_store_profile.receipt_language_bilingual") },
                        ]} />
                      </Form.Item>
                    </Col>
                    <Col xs={24} md={12}>
                      <Alert closable type="info" showIcon message={t("admin_store_profile.receipt_language_help")} />
                    </Col>
                  </Row>
                ),
              },
              {
                key: "ai-context",
                forceRender: true,
                label: <SectionHeader note={t("admin_store_profile.section_ai_context_note")}>{t("admin_store_profile.section_ai_context")}</SectionHeader>,
                children: (
                  <>
                    <Row gutter={16}>
                      <Col xs={24} md={12}>
                        <Form.Item name="aiLanguage" label={t("admin_store_profile.ai_language_label")}>
                          <Select options={[
                            { value: "th", label: t("admin_store_profile.lang_th") },
                            { value: "en", label: t("admin_store_profile.lang_en") },
                            { value: "th-en", label: t("admin_store_profile.lang_th_en") },
                          ]} />
                        </Form.Item>
                      </Col>
                      <Col xs={24} md={12}>
                        <Form.Item name="aiOrderingStyle" label={t("admin_store_profile.ai_ordering_style_label")}>
                          <Select options={[
                            { value: "catalog_variant", label: t("admin_store_profile.ordering_catalog_variant") },
                            { value: "simple_catalog", label: t("admin_store_profile.ordering_simple_catalog") },
                            { value: "inquiry_first", label: t("admin_store_profile.ordering_inquiry_first") },
                          ]} />
                        </Form.Item>
                      </Col>
                    </Row>
                    <Row gutter={16}>
                      <Col xs={24} md={12}>
                        <Form.Item
                          name="aiRequiredFields"
                          label={t("admin_store_profile.required_fields_label")}
                          rules={[{ required: true, message: t("admin_store_profile.required_fields_rule") }]}
                        >
                          <Select mode="multiple" options={[
                            { value: "product", label: t("admin_store_profile.field_product") },
                            { value: "size", label: t("admin_store_profile.field_size") },
                            { value: "qty", label: t("admin_store_profile.field_qty") },
                          ]} />
                        </Form.Item>
                      </Col>
                      <Col xs={12} md={6}>
                        <Form.Item name="aiHandoffAfterFailedTurns" label={t("admin_store_profile.handoff_label")}>
                          <InputNumber min={1} max={10} addonAfter={t("admin_store_profile.handoff_addon")} style={{ width: "100%" }} />
                        </Form.Item>
                      </Col>
                      <Col xs={12} md={6}>
                        <Form.Item name="aiInterpretShortReplies" label={t("admin_store_profile.interpret_short_replies_label")} valuePropName="checked">
                          <Switch checkedChildren={t("admin_store_profile.switch_on")} unCheckedChildren={t("admin_store_profile.switch_off")} />
                        </Form.Item>
                        <Form.Item
                          name="barcodeMasterContributionEnabled"
                          label={t("admin_store_profile.barcode_master_opt_in_label")}
                          extra={t("admin_store_profile.barcode_master_opt_in_extra")}
                          valuePropName="checked"
                        >
                          <Switch checkedChildren={t("admin_store_profile.switch_on")} unCheckedChildren={t("admin_store_profile.switch_off")} />
                        </Form.Item>
                      </Col>
                    </Row>
                  </>
                ),
              },
              {
                key: "contact-brand",
                forceRender: true,
                label: <SectionHeader>{t("admin_store_profile.section_contact_brand")}</SectionHeader>,
                children: (
                  <>
                    <Row gutter={16}>
                      <Col xs={24} sm={12} md={8}><Form.Item name="phone" label={t("admin_store_profile.phone_label")}><Input placeholder={t("admin_store_profile.phone_placeholder")} /></Form.Item></Col>
                      <Col xs={24} sm={12} md={8}><Form.Item name="contactEmail" label={t("admin_store_profile.contact_email_label")}><Input type="email" placeholder={t("admin_store_profile.contact_email_placeholder")} /></Form.Item></Col>
                      <Col xs={24} sm={12} md={8}><Form.Item name="website" label={t("admin_store_profile.website_label")}><Input placeholder="https://..." /></Form.Item></Col>
                      <Col xs={24} sm={12} md={12}>
                        <Form.Item name="logoUrl" hidden><Input /></Form.Item>
                        <Form.Item
                          label={t("admin_store_profile.logo_url_label")}
                          extra={t("admin_store_profile.logo_upload_hint")}
                        >
                          <div style={{ display: "flex", alignItems: "flex-start", gap: 12, width: "100%" }}>
                            <div
                              style={{
                                width: 80,
                                height: 80,
                                flex: "0 0 80px",
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "center",
                                overflow: "hidden",
                                border: "1px solid var(--border-color, #d9d9d9)",
                                borderRadius: 6,
                                background: "var(--background-color, #fff)",
                              }}
                            >
                              {logoUrl ? (
                                <Image
                                  src={logoUrl}
                                  alt={t("admin_store_profile.logo_preview_alt")}
                                  preview={false}
                                  width={78}
                                  height={78}
                                  style={{ objectFit: "contain" }}
                                />
                              ) : (
                                <PictureOutlined style={{ fontSize: 28, color: "#bfbfbf" }} />
                              )}
                            </div>
                            <Space direction="vertical" size={8} style={{ minWidth: 0, flex: 1, width: "100%" }}>
                              <Space wrap size={8}>
                                <Upload
                                  accept="image/png,image/jpeg,image/webp"
                                  showUploadList={false}
                                  beforeUpload={uploadLogo}
                                >
                                  <Button icon={<UploadOutlined />} loading={uploadingLogo}>
                                    {logoUrl
                                      ? t("admin_store_profile.logo_change_button")
                                      : t("admin_store_profile.logo_upload_button")}
                                  </Button>
                                </Upload>
                                <Button icon={<LinkOutlined />} onClick={openLogoUrlInput}>
                                  {t("admin_store_profile.logo_use_url_button")}
                                </Button>
                                {logoUrl && (
                                  <Button type="text" danger icon={<DeleteOutlined />} onClick={removeLogo}>
                                    {t("admin_store_profile.logo_remove_button")}
                                  </Button>
                                )}
                              </Space>
                              {showLogoUrlInput && (
                                <Space.Compact style={{ width: "100%" }}>
                                  <Input
                                    autoFocus
                                    value={logoUrlDraft}
                                    placeholder="https://.../logo.png"
                                    onChange={(event) => setLogoUrlDraft(event.target.value)}
                                    onPressEnter={applyLogoUrl}
                                  />
                                  <Button icon={<CheckOutlined />} onClick={applyLogoUrl}>
                                    {t("admin_store_profile.logo_url_apply_button")}
                                  </Button>
                                </Space.Compact>
                              )}
                            </Space>
                          </div>
                        </Form.Item>
                      </Col>
                      <Col xs={24} sm={12} md={12}><Form.Item name="taxId" label={t("admin_store_profile.tax_id_label")}><Input /></Form.Item></Col>
                      <Col span={24}>
                        <Form.Item name="customerDisplayBackgroundUrl" hidden><Input /></Form.Item>
                        <Form.Item
                          label={t("admin_store_profile.customer_display_background_label")}
                          extra={t("admin_store_profile.customer_display_background_hint")}
                        >
                          <Space direction="vertical" size={10} style={{ width: "100%" }}>
                            <div
                              style={{
                                position: "relative",
                                width: "min(100%, 520px)",
                                aspectRatio: "16 / 9",
                                overflow: "hidden",
                                border: "1px solid var(--border-color, #d9d9d9)",
                                borderRadius: 8,
                                background: "#16191c",
                              }}
                            >
                              {customerDisplayBackgroundUrl ? (
                                <img
                                  src={customerDisplayBackgroundUrl}
                                  alt={t("admin_store_profile.customer_display_background_preview_alt")}
                                  style={{ width: "100%", height: "100%", display: "block", objectFit: "cover" }}
                                />
                              ) : (
                                <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center" }}>
                                  <PictureOutlined style={{ fontSize: 40, color: "#8c8c8c" }} />
                                </div>
                              )}
                              {customerDisplayBackgroundUrl && (
                                <div style={{ position: "absolute", inset: 0, background: "rgba(10, 13, 16, 0.62)" }} />
                              )}
                              <div style={{ position: "absolute", left: 20, bottom: 18, color: "#fff" }}>
                                <Text style={{ color: "#ffc878" }}>{t("admin_store_profile.customer_display_background_welcome")}</Text>
                                <div style={{ fontSize: 24, fontWeight: 700 }}>{shopName || t("admin_store_profile.customer_display_background_store_fallback")}</div>
                              </div>
                            </div>
                            <Space wrap>
                              <Upload
                                accept="image/png,image/jpeg,image/webp"
                                showUploadList={false}
                                beforeUpload={uploadCustomerDisplayBackground}
                              >
                                <Button icon={<UploadOutlined />} loading={uploadingCustomerDisplayBackground}>
                                  {customerDisplayBackgroundUrl
                                    ? t("admin_store_profile.customer_display_background_change")
                                    : t("admin_store_profile.customer_display_background_upload")}
                                </Button>
                              </Upload>
                              {customerDisplayBackgroundUrl && (
                                <Button danger type="text" icon={<DeleteOutlined />} onClick={removeCustomerDisplayBackground}>
                                  {t("admin_store_profile.customer_display_background_remove")}
                                </Button>
                              )}
                            </Space>
                          </Space>
                        </Form.Item>
                      </Col>
                      <Col span={24}>
                        <Form.Item label={t("admin_store_profile.customer_display_promo_label")} extra={t("admin_store_profile.customer_display_promo_hint")}>
                          <Form.List name="customerDisplayPromoSlides">
                            {(fields, { add, remove, move }) => <Space direction="vertical" size={10} style={{ width: "100%" }}>
                              {fields.length > 0 && <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))", gap: 12 }}>
                                {fields.map((field, index) => <div key={field.key} style={{ border: "1px solid var(--border-color, #d9d9d9)", borderRadius: 8, overflow: "hidden", background: "#16191c" }}>
                                  <Form.Item name={field.name} hidden><Input /></Form.Item>
                                  <img src={form.getFieldValue(["customerDisplayPromoSlides", field.name])} alt={`${t("admin_store_profile.customer_display_promo_preview_alt")} ${index + 1}`} style={{ width: "100%", aspectRatio: "16 / 9", objectFit: "cover", display: "block" }} />
                                  <Space size={4} style={{ padding: 8 }}>
                                    <Button size="small" disabled={index === 0} onClick={() => move(index, index - 1)}>↑</Button>
                                    <Button size="small" disabled={index === fields.length - 1} onClick={() => move(index, index + 1)}>↓</Button>
                                    <Button size="small" danger icon={<DeleteOutlined />} onClick={() => remove(index)}>{t("admin_store_profile.customer_display_background_remove")}</Button>
                                  </Space>
                                </div>)}
                              </div>}
                              <Space wrap>
                                <Upload accept="image/png,image/jpeg,image/webp" showUploadList={false}
                                  beforeUpload={(file) => uploadCustomerDisplayPromo(file, add)}>
                                  <Button icon={<PlusOutlined />} loading={uploadingCustomerDisplayPromo} disabled={fields.length >= 8}>
                                    {t("admin_store_profile.customer_display_promo_add")}
                                  </Button>
                                </Upload>
                                <Form.Item name="customerDisplayPromoIntervalSeconds" label={t("admin_store_profile.customer_display_promo_interval")} style={{ marginBottom: 0 }}>
                                  <InputNumber min={4} max={30} precision={0} addonAfter={t("admin_store_profile.seconds")} />
                                </Form.Item>
                              </Space>
                            </Space>}
                          </Form.List>
                        </Form.Item>
                      </Col>
                    </Row>
                    <Row gutter={16}>
                      <Col xs={24} md={12}><Form.Item name="about" label={t("admin_store_profile.about_label")} style={{ marginBottom: 12 }}><Input.TextArea rows={3} /></Form.Item></Col>
                      <Col xs={24} md={12}><Form.Item name="address" label={t("admin_store_profile.address_label")} style={{ marginBottom: 12 }}><Input.TextArea rows={3} /></Form.Item></Col>
                    </Row>
                    <ThaiAddressFields form={form} />
                  </>
                ),
              },
              {
                key: "region",
                forceRender: true,
                label: <SectionHeader>{t("admin_store_profile.section_region")}</SectionHeader>,
                children: (
                  <Row gutter={16}>
                    <Col xs={12} md={6}>
                      <Form.Item name="country" label={t("admin_store_profile.country_label")}>
                        <Select allowClear placeholder={t("admin_store_profile.country_placeholder")} options={[
                          { value: "TH", label: t("admin_store_profile.country_th") },
                          { value: "AU", label: t("admin_store_profile.country_au") },
                          { value: "UK", label: t("admin_store_profile.country_uk") },
                        ]} />
                      </Form.Item>
                    </Col>
                    <Col xs={12} md={6}>
                      <Form.Item name="currency" label={t("admin_store_profile.currency_label")}>
                        <Select allowClear placeholder={t("admin_store_profile.country_placeholder")} options={[
                          { value: "THB", label: t("admin_store_profile.currency_thb") },
                          { value: "AUD", label: "AUD" },
                          { value: "GBP", label: "GBP" },
                        ]} />
                      </Form.Item>
                    </Col>
                    <Col xs={24} md={6}><Form.Item name="timezone" label={t("admin_store_profile.timezone_label")}><Input placeholder="Asia/Bangkok" /></Form.Item></Col>
                    <Col xs={24} md={6}><Form.Item name="businessHours" label={t("admin_store_profile.business_hours_label")}><Input placeholder={t("admin_store_profile.business_hours_placeholder")} /></Form.Item></Col>
                    {selectedArchetype === "restaurant" && <Col span={24}>
                      <Form.Item name="restaurantOrdersPaused" label={t("admin_store_profile.restaurant_pause_label")} valuePropName="checked">
                        <Switch checkedChildren={t("admin_store_profile.restaurant_paused")} unCheckedChildren={t("admin_store_profile.restaurant_accepting")} />
                      </Form.Item>
                      <Form.Item name="restaurantMerchantAbsorbLimit" label={t("admin_store_profile.restaurant_absorb_limit")}>
                        <InputNumber min={0} precision={2} addonAfter="฿" />
                      </Form.Item>
                      <Form.List name="restaurantOrderHours">
                        {(fields, { add, remove }) => <Space direction="vertical" style={{ width: "100%" }}>
                          <Text strong>{t("admin_store_profile.restaurant_hours_label")}</Text>
                          {fields.map((field) => <Space key={field.key} wrap>
                            <Form.Item {...field} name={[field.name, "day"]} rules={[{ required: true }]}>
                              <Select style={{ width: 150 }} placeholder={t("admin_store_profile.restaurant_day_placeholder")}
                                options={[0,1,2,3,4,5,6].map((day) => ({ value: day, label: t(`admin_store_profile.restaurant_day_${day}`) }))} />
                            </Form.Item>
                            <Form.Item {...field} name={[field.name, "open"]} rules={[{ required: true }]}><Input type="time" /></Form.Item>
                            <Form.Item {...field} name={[field.name, "close"]} rules={[{ required: true }]}><Input type="time" /></Form.Item>
                            <Button danger icon={<DeleteOutlined />} onClick={() => remove(field.name)} />
                          </Space>)}
                          <Button icon={<PlusOutlined />} onClick={() => add({ day: 1, open: "09:00", close: "21:00" })}>
                            {t("admin_store_profile.restaurant_add_hours")}
                          </Button>
                        </Space>}
                      </Form.List>
                    </Col>}
                  </Row>
                ),
              },
              {
                key: "policy",
                forceRender: true,
                label: <SectionHeader>{t("admin_store_profile.section_policy")}</SectionHeader>,
                children: (
                  <Row gutter={16}>
                    <Col xs={24} md={12}><Form.Item name="shippingPolicy" label={t("admin_store_profile.shipping_policy_label")} style={{ marginBottom: 12 }}><Input.TextArea rows={2} placeholder={t("admin_store_profile.shipping_policy_placeholder")} /></Form.Item></Col>
                    <Col xs={24} md={12}><Form.Item name="returnPolicy" label={t("admin_store_profile.return_policy_label")} style={{ marginBottom: 12 }}><Input.TextArea rows={2} /></Form.Item></Col>
                  </Row>
                ),
              },
              {
                key: "shipping",
                forceRender: true,
                label: <SectionHeader note={t("admin_store_profile.section_shipping_note")}>{t("admin_store_profile.section_shipping")}</SectionHeader>,
                children: (
                  <>
                    <Row gutter={16}>
                      <Col xs={24} md={8}>
                        <Form.Item
                          name="shippingMode"
                          label={t("admin_store_profile.shipping_mode_label")}
                          tooltip={t("admin_store_profile.shipping_mode_tooltip")}
                        >
                          <Select options={SHIPPING_MODE_OPTIONS} />
                        </Form.Item>
                      </Col>
                      <Col xs={12} md={8}>
                        <Form.Item name="shippingOriginProvince" label={t("admin_store_profile.origin_province_label")}>
                          <Input placeholder={t("admin_store_profile.origin_province_placeholder")} />
                        </Form.Item>
                      </Col>
                      <Col xs={12} md={8}>
                        <Form.Item name="shippingOriginPostcode" label={t("admin_store_profile.origin_postcode_label")}>
                          <Input placeholder="10110" maxLength={5} />
                        </Form.Item>
                      </Col>
                    </Row>
                    <Row gutter={16}>
                      <Col xs={12} md={6}><Form.Item name="shippingFlatRate" label={t("admin_store_profile.flat_rate_label")}><InputNumber min={0} precision={2} style={{ width: "100%" }} /></Form.Item></Col>
                      <Col xs={12} md={6}><Form.Item name="shippingFreeThreshold" label={t("admin_store_profile.free_threshold_label")}><InputNumber min={0} precision={2} style={{ width: "100%" }} /></Form.Item></Col>
                      <Col xs={12} md={6}><Form.Item name="shippingEstDaysMin" label={t("admin_store_profile.est_days_min_label")}><InputNumber min={0} precision={0} style={{ width: "100%" }} /></Form.Item></Col>
                      <Col xs={12} md={6}><Form.Item name="shippingEstDaysMax" label={t("admin_store_profile.est_days_max_label")}><InputNumber min={0} precision={0} style={{ width: "100%" }} /></Form.Item></Col>
                    </Row>
                    <Form.Item
                      label={t("admin_store_profile.zone_rates_label")}
                      tooltip={t("admin_store_profile.zone_rates_tooltip")}
                      style={{ marginBottom: 8 }}
                    >
                      <Form.List name="shippingZoneRates">
                        {(fields, { add, remove }) => (
                          <Space direction="vertical" style={{ width: "100%" }} size={8}>
                            {fields.map((field) => (
                              <Space key={field.key} align="baseline" wrap>
                                <Form.Item name={[field.name, "zone"]} noStyle>
                                  <Select placeholder={t("admin_store_profile.zone_placeholder")} options={ZONE_OPTIONS} style={{ width: 160 }} />
                                </Form.Item>
                                <Form.Item name={[field.name, "fee"]} noStyle>
                                  <InputNumber min={0} placeholder={t("admin_store_profile.zone_fee_placeholder")} style={{ width: 140 }} />
                                </Form.Item>
                                <Button type="text" danger icon={<DeleteOutlined />} onClick={() => remove(field.name)} />
                              </Space>
                            ))}
                            <Button size="small" icon={<PlusOutlined />} onClick={() => add({ zone: undefined, fee: null })}>
                              {t("admin_store_profile.add_zone")}
                            </Button>
                          </Space>
                        )}
                      </Form.List>
                    </Form.Item>

                    <Form.Item
                      label={t("admin_store_profile.weight_tiers_label")}
                      tooltip={t("admin_store_profile.weight_tiers_tooltip")}
                      style={{ marginBottom: 8 }}
                    >
                      <Form.List name="shippingWeightTiers">
                        {(fields, { add, remove }) => (
                          <Space direction="vertical" style={{ width: "100%" }} size={8}>
                            {fields.map((field) => (
                              <Space key={field.key} align="baseline" wrap>
                                <Form.Item name={[field.name, "maxGrams"]} noStyle>
                                  <InputNumber min={1} placeholder={t("admin_store_profile.max_grams_placeholder")} style={{ width: 160 }} />
                                </Form.Item>
                                <Form.Item name={[field.name, "surcharge"]} noStyle>
                                  <InputNumber min={0} placeholder={t("admin_store_profile.surcharge_placeholder")} style={{ width: 140 }} />
                                </Form.Item>
                                <Button type="text" danger icon={<DeleteOutlined />} onClick={() => remove(field.name)} />
                              </Space>
                            ))}
                            <Button size="small" icon={<PlusOutlined />} onClick={() => add({ maxGrams: null, surcharge: null })}>
                              {t("admin_store_profile.add_weight_tier")}
                            </Button>
                          </Space>
                        )}
                      </Form.List>
                    </Form.Item>

                    <Row gutter={16}>
                      <Col xs={24} md={12}>
                        <Form.Item
                          name="enabledCarriers"
                          label={t("admin_store_profile.enabled_carriers_label")}
                          tooltip={t("admin_store_profile.enabled_carriers_tooltip")}
                          extra={t("admin_store_profile.enabled_carriers_extra")}
                        >
                          <Select
                            mode="multiple"
                            allowClear
                            placeholder={t("admin_store_profile.enabled_carriers_placeholder")}
                            options={CARRIER_CODES.map((c) => ({ value: c, label: CARRIER_LABELS[c] }))}
                          />
                        </Form.Item>
                      </Col>
                    </Row>
                  </>
                ),
              },
              {
                key: "order-emails",
                forceRender: true,
                label: <SectionHeader note={t("admin_store_profile.section_order_emails_note")}>{t("admin_store_profile.section_order_emails")}</SectionHeader>,
                children: (
                  <Row gutter={16}>
                    <Col xs={24} md={8}>
                      <Form.Item name="emailThemeColor" label={t("admin_store_profile.email_theme_color_label")} tooltip={t("admin_store_profile.email_theme_color_tooltip")}>
                        <Input type="color" style={{ width: 64, height: 32, padding: 2, cursor: "pointer" }} />
                      </Form.Item>
                    </Col>
                    <Col xs={24} md={16}>
                      <Form.Item name="emailFooterText" label={t("admin_store_profile.email_footer_label")}>
                        <Input placeholder={t("admin_store_profile.email_footer_placeholder")} maxLength={300} />
                      </Form.Item>
                    </Col>
                    <Col xs={24} md={8}>
                      <Form.Item name="storefrontThemeColor" label={t("admin_store_profile.storefront_theme_color_label")} tooltip={t("admin_store_profile.storefront_theme_color_tooltip")}>
                        <Input type="color" style={{ width: 64, height: 32, padding: 2, cursor: "pointer" }} />
                      </Form.Item>
                    </Col>
                  </Row>
                ),
              },
              {
                key: "payment-accounts",
                forceRender: true,
                label: <SectionHeader note={t("admin_store_profile.section_payment_accounts_note")}>{t("admin_store_profile.section_payment_accounts")}</SectionHeader>,
                children: (
                  <Form.List name="paymentAccounts">
                    {(fields, { add, remove }) => (
                      <>
                        {fields.map((field, index) => {
                          const account = paymentAccounts?.[field.name];
                          const accountType = account?.type ?? "BANK";
                          return (
                            <Card
                              key={field.key}
                              size="small"
                              title={t("admin_store_profile.payment_account_title", { number: index + 1 })}
                              extra={(
                                <Button danger type="text" icon={<DeleteOutlined />} onClick={() => remove(field.name)}>
                                  {t("admin_store_profile.remove_account")}
                                </Button>
                              )}
                              style={{ marginBottom: 12, background: "var(--bms-surface-subtle, #fafafa)" }}
                            >
                              <Row gutter={[16, 0]} align="top">
                                <Col xs={24} md={6}>
                                  <Form.Item
                                    name={[field.name, "type"]}
                                    label={t("admin_store_profile.account_type_label")}
                                    initialValue="BANK"
                                    rules={[{ required: true }]}
                                    style={{ marginBottom: 14 }}
                                  >
                                    <Select style={{ width: "100%" }} options={[
                                      { value: "BANK", label: t("admin_store_profile.account_type_bank") },
                                      { value: "PROMPTPAY", label: t("admin_store_profile.account_type_promptpay") },
                                      { value: "OTHER", label: t("admin_store_profile.account_type_other") },
                                    ]} />
                                  </Form.Item>
                                </Col>
                                <Col xs={24} md={9}>
                                  <Form.Item
                                    name={[field.name, "bankCode"]}
                                    label={t("admin_store_profile.bank_name_label")}
                                    style={{ marginBottom: 14 }}
                                  >
                                    <Select
                                      allowClear
                                      showSearch
                                      optionFilterProp="label"
                                      popupMatchSelectWidth={false}
                                      placeholder={form.getFieldValue(["paymentAccounts", field.name, "bankName"]) || t("admin_store_profile.bank_search_placeholder")}
                                      options={masterBanks.map((bank) => ({
                                        value: bank.code,
                                        label: `${lang === "th" ? bank.nameTh : bank.nameEn} (${bank.code})${bank.active ? "" : ` · ${t("admin_store_profile.bank_inactive")}`}`,
                                        disabled: !bank.active,
                                      }))}
                                      onChange={(value) => {
                                        const bank = masterBanks.find((item) => item.code === value);
                                        form.setFieldValue(["paymentAccounts", field.name, "bankName"], bank?.nameTh ?? null);
                                      }}
                                    />
                                  </Form.Item>
                                  <Form.Item name={[field.name, "bankName"]} hidden><Input /></Form.Item>
                                </Col>
                                <Col xs={24} md={9}>
                                  <Form.Item
                                    name={[field.name, "accountName"]}
                                    label={t("admin_store_profile.account_name_label")}
                                    style={{ marginBottom: 14 }}
                                  >
                                    <Input placeholder={t("admin_store_profile.account_name_placeholder")} maxLength={160} />
                                  </Form.Item>
                                </Col>
                                {accountType === "PROMPTPAY" ? (
                                  <Col xs={24} md={12}>
                                    <Form.Item
                                      name={[field.name, "promptpayId"]}
                                      label={t("admin_store_profile.promptpay_id_label")}
                                      extra={t("admin_store_profile.promptpay_id_extra")}
                                      style={{ marginBottom: 18 }}
                                    >
                                      <Input
                                        inputMode="numeric"
                                        autoComplete="off"
                                        maxLength={80}
                                        placeholder={t("admin_store_profile.promptpay_placeholder")}
                                      />
                                    </Form.Item>
                                  </Col>
                                ) : (
                                  <Col xs={24} md={12}>
                                    <Form.Item
                                      name={[field.name, "accountNo"]}
                                      label={t("admin_store_profile.account_no_label")}
                                      style={{ marginBottom: 18 }}
                                    >
                                      <Input inputMode="numeric" autoComplete="off" maxLength={80} placeholder={t("admin_store_profile.account_no_placeholder")} />
                                    </Form.Item>
                                  </Col>
                                )}
                                {accountType === "PROMPTPAY" && <Col span={24}>
                                  <Form.Item name={[field.name, "qrPayload"]} hidden><Input /></Form.Item>
                                  <Divider style={{ margin: "0 0 16px" }} />
                                  <Row gutter={[20, 16]} align="top">
                                    <Col xs={24} lg={account?.qrPayload ? 16 : 24}>
                                      <Text strong style={{ display: "block" }}>{t("admin_store_profile.qr_payload_label")}</Text>
                                      <Text type="secondary" style={{ display: "block", margin: "4px 0 10px", lineHeight: 1.6 }}>
                                        {t("admin_store_profile.qr_payload_extra")}
                                      </Text>
                                      <Alert
                                        closable
                                        type={account?.qrPayload ? "success" : "info"}
                                        showIcon
                                        message={t(account?.qrPayload
                                          ? "admin_store_profile.qr_image_ready"
                                          : "admin_store_profile.qr_image_missing")}
                                        style={{ marginBottom: 12 }}
                                      />
                                      <Space wrap>
                                        <Upload
                                          accept="image/png,image/jpeg,image/webp"
                                          disabled={decodingPaymentQrKey !== null}
                                          maxCount={1}
                                          showUploadList={false}
                                          beforeUpload={(file) => readPaymentQrImage(file, field.name, field.key)}
                                        >
                                          <Button
                                            type={account?.qrPayload ? "default" : "primary"}
                                            icon={<UploadOutlined />}
                                            loading={decodingPaymentQrKey === field.key}
                                          >
                                            {t(account?.qrPayload
                                              ? "admin_store_profile.qr_image_replace"
                                              : "admin_store_profile.qr_image_upload")}
                                          </Button>
                                        </Upload>
                                        {account?.qrPayload && (
                                          <Button
                                            danger
                                            onClick={() => form.setFieldValue(["paymentAccounts", field.name, "qrPayload"], null)}
                                          >
                                            {t("admin_store_profile.qr_image_remove")}
                                          </Button>
                                        )}
                                      </Space>
                                    </Col>
                                    {account?.qrPayload && <Col xs={24} lg={8}>
                                      <PaymentQrPreview
                                        payload={account.qrPayload}
                                        label={t("admin_store_profile.qr_preview_label")}
                                      />
                                    </Col>}
                                  </Row>
                                </Col>}
                              </Row>
                            </Card>
                          );
                        })}
                        <Button type="dashed" onClick={() => add({ type: "BANK" })} icon={<PlusOutlined />} block style={{ marginTop: 4 }}>
                          {t("admin_store_profile.add_account")}
                        </Button>
                      </>
                    )}
                  </Form.List>
                ),
              },
            ]}
          />

          <Divider style={{ margin: "4px 0 16px" }} />
          <Button type="primary" htmlType="submit" icon={<SaveOutlined />} size="large" loading={savingP}>
            {t("admin_store_profile.save_btn")}
          </Button>
        </Form>
      </div>
    </Card>
  );
}
