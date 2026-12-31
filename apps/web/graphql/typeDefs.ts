export const typeDefs = /* GraphQL */ `
  scalar JSON
  scalar Upload
  enum PostStatus { public unpublic }

  type Role {
    id: ID!
    name: String!
    description: String
    is_active: Boolean!
    created_at: String!
    updated_at: String!
    user_count: Int!
  }

  type User {
    id: ID!
    name: String!
    avatar: String
    phone: String
    email: String
    role: String! # Legacy text field (backward compatibility)
    role_id: ID # New normalized field
    roleDetails: Role # Related role object
    created_at: String!
    username: String
    language: String!
    themePreference: String
    notifications_enabled: Boolean!
    tenantName: String # ชื่อร้านของ user นี้ — ให้ platform admin เห็นว่า user เป็นของร้านไหน (null ถ้าไม่มี tenant_id)
    lastLoginAt: String # ISO string ล่าสุดที่ login สำเร็จ (null = ยังไม่เคย login ตั้งแต่มี column นี้)
    is_platform_admin: Boolean!
  }

  type UserConnection {
    items: [User!]!
    total: Int!
  }

  type Chat {
    id: ID!
    name: String
    is_group: Boolean!
    is_undeletable: Boolean!
    created_by: User
    created_at: String!
    members: [User!]!

    last_message: Message
    last_message_at: String
  }
  
  type MessageReceipt {
    deliveredAt: String!
    readAt: String
    isRead: Boolean!
  }

  type MessageLocation {
    latitude: Float!
    longitude: Float!
    placeName: String
    googleMapsUrl: String!
  }

  input MessageLocationInput {
    latitude: Float!
    longitude: Float!
    placeName: String
    googleMapsUrl: String
  }

  type ChatMemberSettings {
    is_muted: Boolean!
    notifications_enabled: Boolean!
  }

  type Message {
    id: ID!
    chat_id: ID!
    sender: User
    type: String!
    text: String!
    location: MessageLocation
    created_at: String!
    to_user_ids: [ID!]!

    images: [MessageImage!]! 

    audio: MessageAudio

    is_deleted: Boolean!
    deleted_at: String

    myReceipt: MessageReceipt!
    readers: [User!]!
    readersCount: Int!

    reply_to_id: ID
    reply_to: Message
  }

  type MessageAudio {
    file_id: ID!
    url: String!
    mime: String
    duration_sec: Int
  }

  type MessageImage {
    id: ID!
    file_id: ID!    # ← ใช้ bind กับ files.id
    url: String!
    mime: String
    width: Int
    height: Int
  }

  type MessageConnection {
    items: [Message!]!
    nextCursor: String
    hasMore: Boolean!
  }

  input UserInput {
    name: String!
    avatar: String
    phone: String
    email: String
    role: String # Legacy field (optional, backward compatibility)
    role_id: ID # New field - use this for new code
    password: String
  }

  input CreateRoleInput {
    name: String!
    description: String
    is_active: Boolean
  }

  input UpdateRoleInput {
    name: String
    description: String
    is_active: Boolean
  }

  type LoginResult {
    ok: Boolean!
    message: String
    token: String
    user: User
  }

  input SocialLoginInput {
    provider: String!      # "google" | "facebook"
    accessToken: String!   # จาก Google/Facebook
  }

  input LoginInput {
    email: String
    username: String
    password: String!
  }

  type Bookmark {
    user_id: ID!
  }

  type TelNumber {
    id: ID!
    tel: String!
  }

  type SellerAccount {
    id: ID!
    bank_id: String
    bank_name: String
    seller_account: String
  }

  type Post {
    id: ID!
    author: User
    status: PostStatus!
    created_at: String!
    updated_at: String!
    images: [Image!]! 
    bookmarks: [Bookmark!]!
    is_bookmarked: Boolean!
    first_last_name: String
    id_card: String
    title: String
    transfer_amount: Float
    transfer_date: String
    website: String
    province_id: ID
    province_name: String
    detail: String
    tel_numbers: [TelNumber!]!
    seller_accounts: [SellerAccount!]!

    comments_count: Int
    auto_publish: Boolean!

    # ---------------------------
    # ✅ Social (Facebook)
    # ---------------------------

    """
    ลิงก์ไปยังโพสต์บน Facebook Page
    ใช้สำหรับปุ่ม "ดูโพสต์บน Facebook"
    """
    fb_permalink_url: String

    """
    เวลาที่โพสต์ถูก publish จริงบน Facebook (ISO string)
    """
    fb_published_at: String

    """
    สถานะจาก social_posts
    เช่น PENDING | PUBLISHED | FAILED | DELETED
    """
    fb_status: String

    """
    ID ของโพสต์บน Facebook (page_post_id)
    ใช้ลบ/อัปเดตในอนาคต
    """
    fb_social_post_id: String
  }

  type Chat { id: ID!, name: String, is_group: Boolean!, created_at: String! }

  # type Message { 
  #  id: ID!, chat_id: ID!, sender_id: ID!, text: String!, created_at: String! 
  # }

  type Stats {
    users: Int!
    posts: Int!
    files: Int!
    logs: Int!
  }

  type DashboardUser {
    id: ID!
    name: String
    email: String
    role: String
    created_at: String
    avatar: String
  }

  type DashboardPost {
    id: ID!
    title: String
    status: String
    created_at: String
  }

  type PendingSummary {
    posts_awaiting_approval: Int!
    users_pending_invite: Int!
    files_unclassified: Int!
    errors_last24h: Int!
  }

  type StatsSummary {
    users: Int!
    posts: Int!
    files: Int!
    logs: Int!
  }

  type PostConnection {
    items: [Post!]!
    total: Int!
  }

  type File {
    id: ID!
    filename: String!
    original_name: String
    mimetype: String
    size: Int!
    relpath: String!
    created_at: String!
    updated_at: String!
    url: String!        # เสิร์ฟผ่าน /api/files/:id
    thumb: String       # สำหรับรูปภาพ (อาจใช้ url เดิม)
  }

  type FileConnection {
    items: [File!]!
    total: Int!
  }

  type Notification {
    id: ID!
    user_id: ID!
    type: String!
    title: String!
    message: String!
    entity_type: String!
    entity_id: ID!
    data: JSON
    is_read: Boolean!
    created_at: String!
  }

  type Comment {
    id: ID!
    post_id: ID!
    user_id: ID!
    parent_id: ID
    content: String!
    created_at: String!
    updated_at: String!
    user: User!
    replies: [Comment!]!
  }

  # ==== Types แยกตาม entity ====
  type SearchPostResult {
    id: ID!
    entity_id: ID!        # = post id
    title: String!
    snippet: String
    created_at: String
  }

  type SearchUserResult {
    id: ID!
    entity_id: ID!        # = user id
    name: String!
    email: String
    phone: String
    avatar: String
  }

  type SearchPhoneReportResult {
    id: ID!
    entity_id: String!    # = หมายเลขโทรตรง ๆ ไว้ /phone/[number]
    ids: [ID!]! 
    phone: String!
    report_count: Int!
    last_report_at: String
  }

  type SearchBankAccountResult {
    id: ID!
    entity_id: ID!
    ids: [ID!]!

    bank_name: String!
    account_no_masked: String!
    report_count: Int!
    last_report_at: String

    # ✅ client fields
    account: String
    risk_level: Int
    tags: [String!]!
    updated_at: String
    is_deleted: Boolean!
    post_ids: [ID!]!
    post_count: Int!
    latest_post_id: ID
    ctx: JSON
  }


  type GlobalSearchResult {
    posts: [SearchPostResult!]!
    users: [SearchUserResult!]!
    phones: [SearchPhoneReportResult!]!
    bank_accounts: [SearchBankAccountResult!]!
  }

  type ScamPhoneSnapshotPage {
    cursor: String
    items: [ScamPhone!]!
  }

  type ScamPhoneDeltaPage {
    cursor: String
    items: [ScamPhone!]!
  }

  # =========================
  # Types
  # =========================
  type PhoneSafetyStatus {
    phone: String!
    phone_normalized: String!

    # ของฉัน
    my_blocked: Boolean!
    my_blocked_at: String

    # community (ไม่บอกว่าใคร)
    blocked_by_count: Int!
    last_blocked_at: String

    report_count: Int!
    last_report_at: String

    risk_level: Int!
    updated_at: String!
  }

  enum PhoneCenterFilter {
    ALL
    BLOCKED
    REPORTS
    HISTORY
  }

  enum RelatedPostsSort {
    LATEST
    HIGHEST_RISK
    MOST_REPORTED
  }

  type PhoneCenterItem {
    phone: String!
    phone_normalized: String!
    my_blocked: Boolean!
    my_blocked_at: String
    my_reported: Boolean!
    my_reported_at: String
    in_history: Boolean!
    last_history_at: String
    report_count: Int!
    last_report_at: String
    risk_level: Int!
    updated_at: String!
    post_count: Int!
    latest_post_id: ID
    post_ids: [ID!]!
    filters: [String!]!
  }

  type PhoneEntityDetail {
    phone: String!
    phone_normalized: String!
    my_blocked: Boolean!
    my_blocked_at: String
    my_reported: Boolean!
    my_reported_at: String
    in_history: Boolean!
    last_history_at: String
    report_count: Int!
    last_report_at: String
    risk_level: Int!
    updated_at: String!
    post_count: Int!
    latest_post_id: ID
    post_ids: [ID!]!
    filters: [String!]!
  }

  type BankEntityDetail {
    bank_code: String!
    bank_name: String!
    account: String!
    report_count: Int!
    last_report_at: String
    risk_level: Int!
    updated_at: String!
    post_count: Int!
    latest_post_id: ID
    post_ids: [ID!]!
    is_reported: Boolean!
    tags: [String!]!
  }

  type PhoneCenterActionPayload {
    ok: Boolean!
    item: PhoneCenterItem!
  }

  input BlockPhoneInput {
    phone: String!
    note: String
    postId: ID
  }

  input UnblockPhoneInput {
    phone: String!
  }

  type BlockPhonePayload {
    ok: Boolean!
    status: PhoneSafetyStatus!
  }

  type CallHistoryLog {
    id: ID!
    normalized_number: String!
    type: String!
    source: String!
    action: String!
    matched_by: String
    created_at: String!
  }

  input LogCallInput {
    normalized_number: String!
    type: String!
    source: String!
    action: String!
    matched_by: String
    created_at: String
  }

  # =========================
  # Bank account (Search + Report)
  # =========================

  type ScamBankAccount {
    bank_name: String!
    account_no_masked: String!
    account_norm: String!
    report_count: Int!
    last_report_at: String
    risk_level: Int!
    updated_at: String!
  }

  input ReportBankAccountInput {
    bank_name: String!
    account_no: String!
    note: String
    client_id: String!         # UUID v4
    device_model: String
    os_version: String
    app_version: String
  }

  # =========================
  # ✅ Union for client (ใช้ __typename)
  # =========================
  union SearchType =
      SearchPostResult
    | SearchUserResult
    | SearchPhoneReportResult
    | SearchBankAccountResult


  type MyReportedPhone {
    phone: String!
    created_at: String!
    updated_at: String!
    report_count: Int!
    risk_level: Int!
    tags: [String!]!
    category: ScamPhoneReportCategory!
    note: String
    post_id: String
  }

  type MyReportedBankAccount {
    account: String!
    bank_name: String!
    created_at: String!
    updated_at: String!
    report_count: Int!
    risk_level: Int!
    tags: [String!]!
    category: ScamPhoneReportCategory
    note: String
    post_id: String
  }


  # ---- POS / สาขา / lot ----
  enum BmsParkingStatus { UNKNOWN AVAILABLE NONE }
  type BmsLocationParking {
    status: BmsParkingStatus!
    published: Boolean!
    carSpaces: Int
    motorcycleSpaces: Int
    details: String
    mapUrl: String
  }
  input BmsLocationParkingInput {
    status: BmsParkingStatus!
    published: Boolean!
    carSpaces: Int
    motorcycleSpaces: Int
    details: String
    mapUrl: String
  }
  type BmsLocationPickupQueueSettings {
    enabled: Boolean!
    autoHideMinutes: Int!
    showPreparing: Boolean!
    boardMessage: String
    prefix: String!
    startNo: Int!
    spotlightSeconds: Int!
    voiceMode: String!
    voiceLanguage: String!
    voiceRepeat: Int!
    voiceVolume: Int!
  }
  input BmsLocationPickupQueueSettingsInput {
    enabled: Boolean!
    autoHideMinutes: Int!
    showPreparing: Boolean!
    boardMessage: String
    prefix: String!
    startNo: Int!
    spotlightSeconds: Int!
    voiceMode: String!
    voiceLanguage: String!
    voiceRepeat: Int!
    voiceVolume: Int!
  }
  type BmsLocation {
    id: ID!
    code: String!
    name: String!
    branchCode: String!
    isHeadOffice: Boolean!
    vatCode: String
    address: String
    provinceCode: String
    districtCode: String
    subdistrictCode: String
    province: String
    district: String
    subdistrict: String
    postcode: String
    phone: String
    pharmacyLicenseNo: String
    pharmacistName: String
    pharmacistLicenseNo: String
    parking: BmsLocationParking
    pickupQueue: BmsLocationPickupQueueSettings!
    active: Boolean!
  }

  type BmsRestaurantArea {
    id: ID!
    name: String!
    sortOrder: Int!
    tableCount: Int!
  }

  type BmsRestaurantTableAdmin {
    id: ID!
    areaId: ID!
    code: String!
    name: String!
    seats: Int!
    shape: String!
    positionX: Int!
    positionY: Int!
    blocked: Boolean!
    active: Boolean!
    status: String!
  }

  type BmsRestaurantKioskAdminState {
    active: Boolean!
    pendingCount: Int!
  }

  type BmsRestaurantFloorAdmin {
    publishTableDetails: Boolean!
    areas: [BmsRestaurantArea!]!
    tables: [BmsRestaurantTableAdmin!]!
  }

  type BmsRestaurantTableQr {
    token: String!
    tableId: ID!
    tableCode: String!
    tableName: String!
    createdAt: String!
  }

  input BmsRestaurantTablePatchInput {
    name: String
    seats: Int
    shape: String
    blocked: Boolean
    areaId: ID
  }

  input BmsRestaurantTablePositionInput {
    tableId: ID!
    x: Int!
    y: Int!
  }

  input BmsLocationInput {
    id: ID
    code: String!
    name: String!
    branchCode: String!
    address: String
    provinceCode: String
    districtCode: String
    subdistrictCode: String
    postcode: String
    phone: String
    active: Boolean
    parking: BmsLocationParkingInput
    pickupQueue: BmsLocationPickupQueueSettingsInput
  }

  type BmsPosDevice {
    id: ID!
    tenantId: ID!
    locationId: ID!
    code: String!
    name: String
    registeredPosNo: String
    receiptPrefix: String
    scannerMode: String!
    scannerPrefixKey: String!
    scannerSuffixKey: String!
    scannerMaxGapMs: Int!
    active: Boolean!
    lastSeenAt: String
  }

  type BmsPosDeviceDiagnosticEvent {
    id: ID!
    occurredAt: String!
    receivedAt: String!
    correlationId: String
    actorKind: String!
    actorLabel: String
    actorRole: String
    """Set for kiosk events only."""
    deviceLabel: String
    deviceId: ID
    locationId: ID
    actorId: String
    category: String!
    action: String!
    status: String
    message: String
    context: JSON!
  }

  input BmsPosDeviceDiagnosticFilter {
    """pos (default) or kiosk. The two kinds of device are never listed together."""
    deviceType: String
    deviceId: ID
    from: String
    to: String
    status: String
    errorCode: String
    correlationId: String
    cursor: String
    limit: Int = 50
  }

  type BmsPosDeviceDiagnosticPage {
    events: [BmsPosDeviceDiagnosticEvent!]!
    nextCursor: String
  }

  input BmsPosDeviceInput {
    id: ID
    locationId: ID!
    code: String!
    name: String
    registeredPosNo: String
    receiptPrefix: String
    scannerMode: String
    scannerPrefixKey: String
    scannerSuffixKey: String
    scannerMaxGapMs: Int
    active: Boolean
  }

  " token ค่าจริงคืนครั้งเดียวตอนออกเท่านั้น ฐานข้อมูลเก็บแต่ hash "
  type BmsPosDeviceToken {
    token: String!
  }

  " One-time pairing code (10.170): returned once; single use; expires at expiresAt. serverUrl/caPin are the advertised LAN origin and shop CA key pin set in server configuration, or null. "
  type BmsPosPairingCode {
    code: String!
    expiresAt: String!
    serverUrl: String
    caPin: String
  }

  type BmsPosOperationalReadiness {
    ready: Boolean!
    blockers: [String!]!
    warnings: [String!]!
    activeLocations: Int!
    activeDevices: Int!
    pairedDevices: Int!
    cashiersWithPin: Int!
    cashiersReady: Int!
    sellableProducts: Int!
    unknownVatProducts: Int!
    stockedVariants: Int!
    openShifts: Int!
    pendingRefundCount: Int!
    pendingRefundAmount: Float!
  }

  " หน่วยขาย: สิ่งที่ลูกค้าซื้อจริงและมีบาร์โค้ดของตัวเอง (แผง / กล่อง) "
  type BmsProductPack {
    id: ID!
    productSku: String!
    size: String
    packCode: String!
    unitName: String!
    unitCode: String
    baseQty: Int!
    barcode: String
    " null = คิดจากราคาสินค้า × baseQty "
    price: Float
    isBase: Boolean!
    active: Boolean!
  }

  type BmsProductPackList {
    packs: [BmsProductPack!]!
    " ไซซ์ที่มีแถวสต็อกจริง "
    sizes: [String!]!
  }

  input BmsProductPackInput {
    id: ID
    productSku: String!
    size: String
    packCode: String!
    # ไม่ส่งมา = คงชื่อหน่วยเดิมของแพ็กนั้น (แพ็กใหม่จะใช้หน่วยแสดงผลของสินค้า)
    unitName: String
    unitCode: String
    baseQty: Int!
    barcode: String
    price: Float
    isBase: Boolean
    active: Boolean
  }

  type BmsPackAudit {
    sku: String!
    name: String!
    sizes: Int!
    packs: Int!
    sizesWithoutBarcode: [String!]!
  }

  type BmsMasterBank {
    id: ID!
    code: String!
    countryCode: String!
    nameTh: String!
    nameEn: String!
    swift: String
    active: Boolean!
    sortOrder: Int!
    source: String!
    sourceVersion: String!
    updatedAt: String!
  }
  input BmsMasterBankInput {
    id: ID
    code: String!
    countryCode: String
    nameTh: String!
    nameEn: String!
    swift: String
    active: Boolean
    sortOrder: Int
    source: String
    sourceVersion: String
  }
  type BmsMasterUnit {
    id: ID!
    code: String!
    countryCode: String!
    nameTh: String!
    nameEn: String!
    aliases: [String!]!
    kind: String!
    baseFactor: Float!
    active: Boolean!
    source: String!
    sourceVersion: String!
    updatedAt: String!
  }
  input BmsMasterUnitInput {
    id: ID
    code: String!
    countryCode: String
    nameTh: String!
    nameEn: String!
    aliases: [String!]
    kind: String!
    baseFactor: Float
    active: Boolean
    source: String
    sourceVersion: String
  }
  type BmsPlatformCountry { code: String!, nameTh: String!, nameEn: String!, defaultCurrencyCode: String!, defaultTimezoneCode: String!, addressDatasetStatus: String!, active: Boolean! }
  type BmsPlatformCurrency { code: String!, nameTh: String!, nameEn: String!, symbol: String!, minorUnits: Int!, active: Boolean! }
  type BmsPlatformTimezone { code: String!, nameTh: String!, nameEn: String!, active: Boolean! }
  type BmsPlatformReferenceIssue { field: String!, rawValue: String!, shops: Int! }
  type BmsPlatformReferences { source: String!, countries: [BmsPlatformCountry!]!, currencies: [BmsPlatformCurrency!]!, timezones: [BmsPlatformTimezone!]!, unresolved: [BmsPlatformReferenceIssue!]! }
  type BmsPlanCatalog { code: String!, name: String!, priceMonthly: Float!, priceYearly: Float!, maxProducts: Int!, maxChannels: Int!, maxOrdersMonth: Int!, maxUsers: Int!, maxBranches: Int!, maxDevices: Int!, maxAiMessagesMonth: Int!, aiCreditsMonthly: Int!, featureKeys: [String!]!, version: Int!, updatedAt: String }
  input BmsPlanCatalogInput { code: String!, expectedVersion: Int!, name: String!, priceMonthly: Float!, priceYearly: Float!, maxProducts: Int!, maxChannels: Int!, maxOrdersMonth: Int!, maxUsers: Int!, maxBranches: Int!, maxDevices: Int!, maxAiMessagesMonth: Int!, aiCreditsMonthly: Int!, featureKeys: [String!]! }
  type BmsPlanCatalogPreview { code: String!, version: Int!, affectedTenants: Int!, featureGrantedTenants: Int!, featureRevokedTenants: Int!, grantedFeatures: [String!]!, revokedFeatures: [String!]!, previewToken: String! }
  type BmsAiRateCard { id: ID!, provider: String!, model: String!, inputUsdPerMillion: Float!, outputUsdPerMillion: Float!, cacheCreationMultiplier: Float!, cacheReadMultiplier: Float!, effectiveFrom: String!, effectiveTo: String, active: Boolean!, source: String!, sourceVersion: String! }
  input BmsAiRateCardInput { provider: String!, model: String!, inputUsdPerMillion: Float!, outputUsdPerMillion: Float!, cacheCreationMultiplier: Float, cacheReadMultiplier: Float, effectiveFrom: String!, source: String!, sourceVersion: String! }
  type BmsMasterThaiAddress {
    level: String!
    id: ID!
    code: String!
    countryCode: String!
    provinceCode: String
    districtCode: String
    nameTh: String!
    nameEn: String!
    postcode: String
    active: Boolean!
    source: String!
    sourceVersion: String!
    updatedAt: String!
  }
  input BmsMasterThaiAddressInput {
    level: String!
    id: ID
    code: String!
    provinceCode: String
    districtCode: String
    nameTh: String!
    nameEn: String!
    postcode: String
    active: Boolean
    source: String
    sourceVersion: String
  }
  type BmsMasterCarrier {
    id: ID!
    code: BmsCarrier!
    countryCode: String!
    nameTh: String!
    nameEn: String!
    trackingUrlTemplate: String
    trackingNoPattern: String
    integrationStatus: String!
    active: Boolean!
    source: String!
    sourceVersion: String!
    updatedAt: String!
  }
  type BmsMasterTaxDocumentType { id: ID!, code: String!, nameTh: String!, nameEn: String!, bmsDocumentType: String, effectiveFrom: String!, effectiveTo: String, active: Boolean!, source: String!, sourceVersion: String! }
  type BmsMasterVatRate { id: ID!, countryCode: String!, rate: Float!, effectiveFrom: String!, effectiveTo: String, active: Boolean!, source: String!, sourceVersion: String! }
  type BmsMasterTaxBuyerType { id: ID!, code: String!, nameTh: String!, nameEn: String!, taxIdPolicy: String!, branchPolicy: String!, effectiveFrom: String!, effectiveTo: String, active: Boolean!, source: String!, sourceVersion: String! }
  type BmsMasterTaxReferences { documentTypes: [BmsMasterTaxDocumentType!]!, vatRates: [BmsMasterVatRate!]!, buyerTypes: [BmsMasterTaxBuyerType!]! }
  type BmsMasterBarcode {
    id: ID!
    barcode: String!
    name: String!
    brand: String
    sizeText: String
    unitCode: String
    categoryHint: String
    imageFileId: ID
    source: String!
    confirmations: Int!
    status: String!
    updatedAt: String!
  }
  input BmsMasterBarcodeReviewInput {
    id: ID!
    name: String!
    brand: String
    sizeText: String
    unitCode: String
    categoryHint: String
    status: String!
  }
  type BmsMasterDrug {
    id: ID!
    code: String!
    countryCode: String!
    genericName: String!
    dosageForm: String!
    strength: String!
    regulatoryClass: String!
    suggestedSalePolicy: String!
    suggestedQuantityLimit: Int
    barcodes: [String!]!
    source: String!
    sourceVersion: String!
    reviewedByPharmacist: Boolean!
    reviewedByPharmacistName: String
    reviewedByPharmacistLicenseNo: String
    reviewedAt: String
    version: Int!
    effectiveFrom: String!
    effectiveTo: String
    active: Boolean!
    updatedAt: String!
  }
  input BmsMasterDrugInput {
    id: ID
    code: String!
    countryCode: String
    genericName: String!
    dosageForm: String!
    strength: String!
    regulatoryClass: String!
    suggestedSalePolicy: String!
    suggestedQuantityLimit: Int
    barcodes: [String!]
    source: String!
    sourceVersion: String!
    reviewedByPharmacist: Boolean
    reviewedByPharmacistName: String
    reviewedByPharmacistLicenseNo: String
    version: Int
    active: Boolean
  }
  input BmsMasterCarrierInput {
    id: ID
    code: BmsCarrier!
    countryCode: String!
    nameTh: String!
    nameEn: String!
    trackingUrlTemplate: String
    trackingNoPattern: String
    integrationStatus: String!
    active: Boolean
    source: String
    sourceVersion: String
  }

  type BmsEtaxSummary {
    enabled: Boolean!
    pending: Int!
    sent: Int!
    accepted: Int!
    rejected: Int!
    failed: Int!
    " ใบกำกับที่ออกแล้วแต่ยังไม่เคยเข้าคิว "
    notQueued: Int!
  }

  type BmsEtaxSubmission {
    id: ID!
    documentId: ID!
    docNo: String
    status: String!
    provider: String
    providerRef: String
    attempts: Int!
    lastError: String
    nextAttemptAt: String
    sentAt: String
    settledAt: String
  }

  type BmsEtaxRunResult {
    processed: Int!
    accepted: Int!
    failed: Int!
    rejected: Int!
  }

  type BmsPosCashier {
    id: ID!
    name: String
    email: String
    role: String
    isPharmacist: Boolean!
    hasPin: Boolean!
    posOnly: Boolean!
  }

  type BmsPosShift {
    id: ID!
    locationId: ID!
    deviceId: ID!
    status: String!
    openedBy: ID!
    openedAt: String!
    openingFloat: Float!
    pharmacistUserId: ID
    closedAt: String
    expectedCash: Float
    countedCash: Float
    cashVariance: Float
  }

  type BmsOpenShiftResult {
    status: String!
    shift: BmsPosShift
    reason: String
  }

  type BmsCloseShiftResult {
    status: String!
    shift: BmsPosShift
    count: Int
    amount: Float
  }

  type BmsInventoryLot {
    id: ID!
    locationId: ID!
    productSku: String!
    size: String!
    lotNo: String!
    expiryDate: String
    receivedAt: String!
    supplierId: ID
    unitCost: Float
    qty: Int!
    note: String
  }

  type BmsLotRecallHit {
    orderId: ID!
    orderCreatedAt: String!
    channel: String!
    productSku: String!
    qty: Int!
    customerId: ID
    customerName: String
    customerPhone: String
  }

  type BmsLotMismatch {
    locationId: ID!
    productSku: String!
    size: String!
    currentStock: Int!
    lotTotal: Int!
  }

  type BmsTaxDocument {
    id: ID!
    locationId: ID!
    orderId: ID!
    deviceId: ID
    docType: String!
    docNo: String!
    issuedAt: String!
    issueDate: String!
    replacesDocumentId: ID
    cancelledAt: String
    cancelledReason: String
    buyerName: String
    buyerTaxId: String
    buyerBranchCode: String
    buyerAddress: String
    buyerPhone: String
    sellerName: String
    sellerTaxId: String
    sellerBranchCode: String
    sellerAddress: String
    sellerPhone: String
    taxableAmount: Float!
    exemptAmount: Float!
    vatAmount: Float!
    roundingAmount: Float!
    grandTotal: Float!
    vatRate: Float!
  }

  input BmsTaxInvoiceBuyerInput {
    name: String!
    "บังคับเฉพาะผู้ซื้อที่เป็นนิติบุคคล/ผู้ประกอบการจด VAT (buyerType COMPANY หรือไม่ระบุ)"
    taxId: String
    branchCode: String
    "INDIVIDUAL | COMPANY | FOREIGNER — ไม่ระบุ = COMPANY (พฤติกรรมเดิม)"
    buyerType: String
    vatRegistered: Boolean
    address: String
    provinceCode: String
    districtCode: String
    subdistrictCode: String
    postcode: String
    phone: String
  }

  "ค่าตั้งภาษีของร้าน — มีผลกับบิลใหม่เท่านั้น เอกสารเก่าเก็บอัตราของตัวเองไว้แล้ว"
  type BmsTaxSettings {
    vatRegistered: Boolean!
    priceIncludesVat: Boolean!
    vatRate: Float!
    "BASE_FIRST | VAT_FIRST_TRUNCATE | VAT_FIRST_ROUND"
    vatRounding: String!
    "BE | CE — ปีบนเอกสาร"
    calendarEra: String!
    abbreviatedApproved: Boolean!
    "NONE | 0.25 | 0.50 | 1.00 — ปัดเฉพาะบิลที่จ่ายสดล้วน"
    cashRounding: String!
    "นับเงินปิดตา — true = ซ่อนยอดเงินสดที่ควรมีจนกว่าจะปิดกะ"
    blindClose: Boolean!
  }

  input BmsTaxSettingsInput {
    vatRegistered: Boolean!
    priceIncludesVat: Boolean!
    vatRate: Float!
    vatRounding: String!
    calendarEra: String!
    abbreviatedApproved: Boolean!
    cashRounding: String!
    "ไม่ส่งหรือส่ง null = คงค่าเดิมของร้านไว้"
    blindClose: Boolean
  }

  # ---- ขายเชื่อ / ลูกหนี้การค้า (9.30) ----
  type BmsArAccount {
    id: ID!
    customerId: ID!
    customerName: String
    customerPhone: String
    creditLimit: Float!
    termsDays: Int!
    status: String!
    "ยอดหนี้คงค้าง · ติดลบ = ร้านค้างลูกค้า (คืนของหลังจ่ายครบ)"
    balance: Float!
    "วงเงินที่เหลือจากเพดานเครดิต ไม่รวมเครดิตคืนสินค้า"
    creditLineAvailable: Float!
    "เครดิตคงเหลือจากยอดติดลบ เช่น คืนสินค้า/void หลังจ่ายครบ"
    creditBalance: Float!
    "ยอดขายเชื่อที่ยังทำได้หลังรวมเครดิตคงเหลือ"
    availableCredit: Float!
    overdueAmount: Float!
    openInvoiceCount: Int!
    note: String
    createdAt: String!
  }

  type BmsArInvoice {
    id: ID!
    accountId: ID!
    orderId: ID!
    customerId: ID!
    customerName: String
    amount: Float!
    creditedAmount: Float!
    settledAmount: Float!
    outstanding: Float!
    status: String!
    issuedAt: String!
    dueAt: String!
    "เลขใบกำกับของบิลต้นทาง — ลูกค้าอ้างเลขนี้เวลามาจ่าย"
    docNo: String
    overdue: Boolean!
    daysPastDue: Int!
  }

  type BmsArLedgerEntry {
    id: ID!
    invoiceId: ID!
    kind: String!
    amount: Float!
    receiptId: ID
    orderId: ID
    note: String
    actorName: String
    createdAt: String!
  }

  type BmsArStatementInvoice {
    id: ID!
    orderId: ID!
    docNo: String
    issuedAt: String!
    dueAt: String!
    originalAmount: Float!
    payments: Float!
    credits: Float!
    balance: Float!
    overdue: Boolean!
  }

  type BmsArStatementEntry {
    id: ID!
    invoiceId: ID!
    kind: String!
    amount: Float!
    createdAt: String!
    receiptId: ID
    orderId: ID
  }

  type BmsArStatement {
    accountId: ID!
    customerName: String
    asOf: String!
    ledgerBalance: Float!
    cachedBalance: Float!
    grossOutstanding: Float!
    creditBalance: Float!
    overdueAmount: Float!
    balanceMismatch: Boolean!
    hasMoreInvoices: Boolean!
    hasMoreEntries: Boolean!
    invoices: [BmsArStatementInvoice!]!
    entries: [BmsArStatementEntry!]!
  }

  type BmsArAging {
    current: Float!
    d1to30: Float!
    d31to60: Float!
    d61to90: Float!
    d90plus: Float!
    total: Float!
  }

  type BmsArOutstanding {
    outstandingAmount: Float!
    overdueAmount: Float!
    accountsWithBalance: Int!
    openInvoiceCount: Int!
    aging: BmsArAging!
    "ต้องเป็น 0 เสมอ — ไม่ 0 คือมีทางเขียนที่ลืมคำนวณยอดใหม่จาก ledger"
    balanceMismatchCount: Int!
  }

  type BmsArReceiptAllocation {
    invoiceId: ID!
    orderId: ID!
    amount: Float!
  }

  type BmsArReceiptResult {
    status: String!
    receiptId: ID!
    allocations: [BmsArReceiptAllocation!]!
    balanceAfter: Float!
    replayed: Boolean!
  }

  type BmsArWriteOffResult {
    status: String!
    amount: Float!
    balanceAfter: Float!
  }

  type BmsIssueFullTaxInvoiceResult {
    status: String!
    document: BmsTaxDocument
    cancelledAbbreviated: BmsTaxDocument
    "ใบลดหนี้ที่ออกใหม่ให้อ้างใบเต็ม เมื่อบิลมีการคืนสินค้าบางส่วนไปแล้ว"
    reissuedCreditNotes: [BmsTaxDocument!]
    reason: String
    skus: [String!]
  }

  type BmsPharmacyPolicyReadiness {
    pharmacyArchetype: Boolean!
    totalProducts: Int!
    approved: Int!
    pendingReview: Int!
    draft: Int!
    missing: Int!
    ready: Boolean!
    "9.29 — เภสัชกรกด PIN อนุมัติจ่ายยาที่เครื่องขายได้"
    counterAuthorization: Boolean!
    "9.29 — TRUE = เปิดกะไม่ได้ถ้ารีวิว policy ยังไม่ครบ"
    blockShiftOnUnreviewed: Boolean!
  }

  "9.29 — หนึ่งแถวต่อ (บิล, สินค้า, ไซซ์) ที่เภสัชกรกด PIN อนุมัติจ่ายที่เคาน์เตอร์"
  type BmsPharmacistCounterAuthorization {
    id: ID!
    orderId: ID!
    "รหัสสั้นที่พนักงานใช้เรียกบิล (ตรงกับที่หน้า POS โชว์ตอนขายจบ)"
    orderCode: String!
    "เลขใบกำกับ/ใบเสร็จถ้าออกแล้ว — บิลมัดจำที่ยังไม่ส่งของยังไม่มี"
    taxDocNo: String
    productSku: String!
    productName: String
    size: String!
    qty: Int!
    "policy ที่ถูกปลด ณ เวลานั้น (snapshot ไม่ใช่ค่าปัจจุบันของสินค้า)"
    salePolicy: String!
    policyStatus: String!
    pharmacistUserId: ID!
    pharmacistName: String
    cashierName: String
    note: String
    createdAt: String!
  }

  type BmsPharmacistCounterAuthorizationPage {
    items: [BmsPharmacistCounterAuthorization!]!
    total: Int!
    limit: Int!
    offset: Int!
  }

  type BmsUnreviewedProduct {
    sku: String!
    name: String!
    policyStatus: String!
  }

  type Query {

    # ---- POS / สาขา / lot (7.84–7.87) ----
    bmsLocations: [BmsLocation!]!
    bmsManageableLocations: [BmsLocation!]!
    bmsRestaurantFloorAdmin(locationId: ID!): BmsRestaurantFloorAdmin!
    bmsRestaurantKioskAdminState(locationId: ID!): BmsRestaurantKioskAdminState!
    # สาขาที่ผู้ใช้คนนี้จัดผังได้จริง (bms_user_allowed_locations, 9.37) — ไม่ใช่ bmsLocations
    bmsRestaurantFloorLocations: [BmsLocation!]!
    bmsRestaurantTableQr(tableId: ID!): BmsRestaurantTableQr
    bmsPosDevices: [BmsPosDevice!]!
    bmsPosDeviceDiagnostics(deviceId: ID, limit: Int = 50): [BmsPosDeviceDiagnosticEvent!]!
    bmsPosDeviceDiagnosticsPage(filter: BmsPosDeviceDiagnosticFilter): BmsPosDeviceDiagnosticPage!
    # ---- ขายเชื่อ / ลูกหนี้การค้า (9.30) ----
    bmsArAccounts(search: String, status: String, withBalanceOnly: Boolean, limit: Int = 200): [BmsArAccount!]!
    bmsArAccount(id: ID, customerId: ID): BmsArAccount
    bmsArInvoices(accountId: ID, openOnly: Boolean, overdueOnly: Boolean, limit: Int = 200): [BmsArInvoice!]!
    bmsArLedger(invoiceId: ID, accountId: ID, limit: Int = 200): [BmsArLedgerEntry!]!
    bmsArStatement(accountId: ID!): BmsArStatement
    bmsArOutstanding: BmsArOutstanding!

    bmsProductPacks(productSku: String!): BmsProductPackList!
    bmsMasterBanks(search: String, includeInactive: Boolean): [BmsMasterBank!]!
    bmsMasterUnits(search: String, includeInactive: Boolean): [BmsMasterUnit!]!
    bmsMasterThaiAddresses(search: String, level: String, provinceCode: String, districtCode: String, includeInactive: Boolean, limit: Int): [BmsMasterThaiAddress!]!
    bmsMasterCarriers(includeInactive: Boolean): [BmsMasterCarrier!]!
    bmsMasterTaxReferences: BmsMasterTaxReferences!
    bmsMasterBarcodes(search: String, status: String, limit: Int): [BmsMasterBarcode!]!
    bmsMasterDrugs(search: String, includeInactive: Boolean, limit: Int): [BmsMasterDrug!]!
    bmsPlatformReferences: BmsPlatformReferences!
    bmsPlanCatalog: [BmsPlanCatalog!]!
    bmsAiRateCards: [BmsAiRateCard!]!
    bmsPreviewPlanCatalogChange(input: BmsPlanCatalogInput!): BmsPlanCatalogPreview!
    bmsShippingZones: [BmsShippingZone!]!
    bmsProductsNeedingBarcodes(limit: Int = 200): [BmsPackAudit!]!
    bmsEtaxSummary: BmsEtaxSummary!
    bmsEtaxSubmissions(status: String, limit: Int = 100): [BmsEtaxSubmission!]!
    bmsPosCashiers: [BmsPosCashier!]!
    bmsPosStaff: [BmsPosCashier!]!
    bmsPosOpenShift(deviceId: ID!): BmsPosShift
    bmsPosOperationalReadiness: BmsPosOperationalReadiness!
    bmsInventoryLots(productSku: String, size: String, locationId: ID): [BmsInventoryLot!]!
    bmsExpiringLots(withinDays: Int = 90): [BmsInventoryLot!]!
    bmsLotRecall(lotId: ID!): [BmsLotRecallHit!]!
    bmsLotReconcile: [BmsLotMismatch!]!
    bmsTaxDocuments(orderId: ID!): [BmsTaxDocument!]!
    bmsTaxSettings: BmsTaxSettings!
    bmsPharmacyPolicyReadiness: BmsPharmacyPolicyReadiness!
    bmsProductsNeedingPolicyReview(limit: Int = 100, offset: Int = 0): [BmsUnreviewedProduct!]!
    _health: String!
    meRole: String!
    posts(search: String): [Post!]! @deprecated(reason: "Community posts are closed")
    postsPaged(search: String, limit: Int!, offset: Int!): PostConnection! @deprecated(reason: "Community posts are closed")
    post(id: ID!): Post @deprecated(reason: "Community posts are closed")
    myPosts(search: String): [Post!]! @deprecated(reason: "Community posts are closed")

    getOrCreateDm(user_id: ID!): Chat!

    roles: [Role!]!
    role(id: ID!): Role
    users(search: String, limit: Int = 10, offset: Int = 0): UserConnection!
    user(id: ID!): User

    postsByUserId(user_id: ID!): [Post!]! @deprecated(reason: "Community posts are closed")


    myChats: [Chat!]!
    myChatSettings(chat_id: ID!): ChatMemberSettings!
    messages(chat_id: ID!, limit: Int, offset: Int, includeDeleted: Boolean): [Message!]!
    messagesConnection(chat_id: ID!, limit: Int = 30, cursor: String, includeDeleted: Boolean): MessageConnection!

    me: User

    unreadCount(chatId: ID!): Int!
    myUnreadChatCount: Int!
    whoRead(messageId: ID!): [User!]!


    stats: StatsSummary!
    pending: PendingSummary!
    # stats: Stats!
    latestUsers(limit: Int = 5): [DashboardUser!]!
    latestPosts(limit: Int = 5): [Post!]! @deprecated(reason: "Community posts are closed")

    filesPaged(search: String, limit: Int!, offset: Int!): FileConnection!

    myBookmarks(limit: Int, offset: Int): [Post!]! @deprecated(reason: "Community posts are closed")

    myNotifications(limit: Int, offset: Int): [Notification!]!
    myUnreadNotificationCount: Int!

    comments(post_id: ID!): [Comment!]! @deprecated(reason: "Community posts are closed")

    globalSearch(q: String!): GlobalSearchResult!


    # ใช้ initial sync
    scamPhonesSnapshot(cursor: String, limit: Int! = 1000): ScamPhoneSnapshotPage!
    # ใช้ delta sync
    scamPhonesDelta(sinceVersion: String!, cursor: String, limit: Int! = 1000): ScamPhoneDeltaPage! @deprecated(reason: "Community posts are closed")
    # ใช้ manual search (เหมือน globalSearch แต่เฉพาะเบอร์)
    searchScamPhones(q: String!, limit: Int! = 20): [ScamPhone!]!


    phoneSafetyStatus(phone: String!): PhoneSafetyStatus!
    getPhoneInfo(phone: String!): ScamPhone!
    phoneCenterSearch(q: String, filter: PhoneCenterFilter = ALL, limit: Int = 50, offset: Int = 0): [PhoneCenterItem!]!
    phoneDetail(phone: String!): PhoneEntityDetail!
    relatedPostsByPhone(phone: String!, sort: RelatedPostsSort = LATEST): [ID!]! @deprecated(reason: "Community posts are closed")
    myBlockedPhones(limit: Int = 50, offset: Int = 0): [PhoneSafetyStatus!]!

    # compact key sets for client-side status checks (source of truth: backend)
    myBlockedPhoneKeys: [String!]!

    # Spec-required (additive) call-block APIs
    getUserBlockedNumbers: [String!]!
    getSpamNumbers(minRisk: Int = 60, limit: Int = 200): [ScamPhone!]!
    getCallLogs(limit: Int = 100, offset: Int = 0): [CallHistoryLog!]!

    # exact + prefix (ตัวเลขล้วน) + (option) bank_name prefix
    searchBankAccounts(q: String!, limit: Int! = 20): [SearchBankAccountResult!]!
    bankDetail(bankCode: String!, accountNo: String!): BankEntityDetail!
    relatedPostsByBank(bankCode: String!, accountNo: String!, sort: RelatedPostsSort = LATEST): [ID!]! @deprecated(reason: "Community posts are closed")

    searchScamBankAccounts(q: String!, limit: Int! = 20): [SearchBankAccountResult!]!

    # (optional) unified search array (client ใช้ __typename)
    globalSearchUnified(q: String!, limit: Int! = 20): [SearchType!]!

    myReportedPhones(limit: Int!, offset: Int!): [MyReportedPhone!]!

    myReportedPhoneKeys: [String!]!

    myReportedBankAccounts(limit: Int!, offset: Int!): [MyReportedBankAccount!]!

    myReportedBankAccountKeys: [String!]!

    myContactSpamProtectionSettings: ContactSpamProtectionSettings!
    myContactSpamMarkedPhoneKeys: [String!]!

    # ===== BMS orders (admin) =====
    bmsOrders(search: String, status: BmsOrderStatus, originKind: BmsOrderOriginKind, locationId: ID, limit: Int = 50, offset: Int = 0): [BmsOrder!]!
    bmsCustomerReturnRequests(status: String, limit: Int = 50, offset: Int = 0): JSON!
    bmsRestaurantCancellationLossReport: [BmsRestaurantCancellationLoss!]!
    bmsOrderLocations: [BmsLocation!]!
    bmsOrder(id: ID!): BmsOrder
    bmsOrderJourney(orderId: ID!): BmsOrderJourney
    "Order status emails that will not be sent again by themselves (last 7 days, newest message per order)"
    bmsHeldOrderEmails(limit: Int = 20): [BmsHeldOrderEmail!]!
    bmsGenerateInvoice(orderId: ID!): BmsBusinessDoc   # ใบแจ้งหนี้จากออร์เดอร์จริง (คำนวณสด ไม่ persist)

    # ===== BMS products & inventory (admin) =====
    bmsProducts(search: String, category: String, limit: Int, offset: Int): BmsProductConnection!
    bmsProductBySku(sku: String!): BmsProduct
    bmsAiSynonymCandidates(status: String = "PENDING", limit: Int = 50): [BmsAiSynonymCandidate!]!
    bmsProductCategories: [BmsProductCategory!]!
    bmsLowStock: [BmsLowStockItem!]!
    bmsStockMovements(sku: String!, size: String, limit: Int = 50): [BmsStockMovement!]!
    "ใครจองสินค้าไซซ์นี้อยู่ — อธิบายเลข reserved_stock ให้เป็นรายบิล (ต้องมีสิทธิ์ order.view)"
    bmsVariantReservations(sku: String!, size: String): BmsVariantReservations!

    # ===== BMS Purchase (admin) =====
    bmsPurchaseOrders(search: String, limit: Int = 50, offset: Int = 0): [BmsPurchaseOrder!]!
    bmsPurchaseReceivingLocations: [BmsLocation!]!
    bmsPurchaseOrder(id: ID!): BmsPurchaseOrder
    bmsPoSuggestionCandidates(locationId: ID!, supplierId: ID!): JSON!
    bmsPoSuggestionLocations: [BmsLocation!]!
    bmsSuppliers: [BmsSupplier!]!
    bmsSupplierProducts(supplierId: ID!, search: String, limit: Int = 200): [BmsSupplierProduct!]!

    # ===== BMS Payment (admin) =====
    bmsPayments(search: String, orderId: ID, status: BmsPaymentStatus, limit: Int = 50, offset: Int = 0): [BmsPayment!]!
    bmsPayment(id: ID!): BmsPayment

    # ===== BMS Shipping (admin) =====
    bmsShipments(search: String, orderId: ID, status: BmsShipmentStatus, limit: Int = 50, offset: Int = 0): [BmsShipment!]!
    bmsShipment(id: ID!): BmsShipment
    bmsShipmentLabel(id: ID!): BmsShipmentLabel
    bmsShipmentTrackingEvents(shipmentId: ID!, limit: Int = 100): [BmsShipmentTrackingEvent!]!

    # ===== BMS Inbox (admin) =====
    # assignedTo = user id ของ staff — กรอง conversation ที่เป็น staff หลัก "หรือ" คนช่วยตอบของคนนั้น (ใช้ทำ filter "ของฉัน")
    bmsConversations(status: BmsConvStatus, assignedTo: ID, tag: String, search: String, limit: Int = 50, offset: Int = 0): [BmsConversation!]!
    bmsConversation(id: ID!): BmsConversation
    bmsConversationTimeline(id: ID!, limit: Int): [BmsTimelineEntry!]!   # limit = เพดานต่อแหล่งข้อมูล (default/สูงสุด 200)
    bmsAssignableStaff: [BmsStaffRef!]!
    bmsInboxUnreadCount: Int!   # แชท OPEN/PENDING ที่ยังไม่อ่านรวม (Sales เห็นแค่ของตัวเอง) — ใช้ทำ badge บนเมนู sidebar
    bmsInboxDiagnosticLatest: [BmsInboxDiagnosticLatest!]!
    bmsMyMentionsUnreadCount: Int!          # @mention ที่ยังไม่อ่านของฉัน — ใช้ทำ badge บนเมนู sidebar
    bmsMyMentions(unreadOnly: Boolean, limit: Int): [BmsMention!]!
    bmsRestockSubscriptions(status: String, search: String, limit: Int = 50, offset: Int = 0): BmsRestockSubscriptionConnection!
    bmsRestockDeliveries(subscriptionId: ID!): [BmsRestockDelivery!]!
    bmsRestockReadyCount: Int!
    # ยอดรวมจริงต่อสถานะ (ไม่ผูก pagination) — ใช้ทำ tab บนหน้า /admin/restock-subscriptions
    bmsRestockStatusCounts(search: String): BmsRestockStatusCounts!
    # KPI ของ restock queue เพื่อให้ร้านเห็นว่า queue นี้กู้ยอดขายกลับมาได้เท่าไร
    bmsRestockMetrics(search: String): BmsRestockMetrics!

    # ===== BMS Reports (admin) =====
    bmsSalesSummary(from: String, to: String, locationId: ID): BmsSalesSummary!
    bmsInventorySummary(locationId: ID): BmsInventorySummary!
    bmsTopSellingProducts(from: String, to: String, limit: Int = 10, locationId: ID): [BmsTopProduct!]!
    bmsManagementReport(from: String, to: String, locationId: ID): BmsManagementReport!

    # ===== BMS AI Report & Document Generation (MVP core) =====
    bmsGeneratedReports(limit: Int): [BmsGeneratedReport!]!

    # ===== BMS CRM (admin) =====
    bmsCustomers(search: String, limit: Int = 50, offset: Int = 0, enrolledLocationId: ID): [BmsCustomer!]!
    bmsCustomerMergePreview(keepId: ID!, mergeId: ID!): BmsCustomerMergePreview!
    bmsCustomerLocations: [BmsLocation!]!
    bmsCustomer(id: ID!): BmsCustomer
    bmsCustomerOrderDetail(customerId: ID!, orderId: ID!): BmsCustomerOrderDetail

    # ===== BMS Customer 360 (Inbox right panel) =====
    # bmsCustomer360 = eager read (summary/contact/stats/recentOrders/products/draftOrder/notes)
    # bmsCustomerTimeline/bmsCustomerInsights = lazy — fetch only when their panel section is expanded
    bmsCustomer360(customerId: ID, channel: String, customerRef: String, conversationId: ID): BmsCustomer360
    bmsCustomerTimeline(customerId: ID!): [BmsCustomerTimelineEntry!]!
    bmsCustomerInsights(customerId: ID!): BmsCustomerInsights

    # ===== BMS Dashboard (admin) =====
    bmsDashboard: BmsDashboard!
    bmsOperationalAlerts: BmsOperationalAlerts!
    bmsInventoryActionCenter(windowDays: Int = 30, coverageDays: Int = 30, limit: Int = 5, offset: Int = 0, locationId: ID, sku: String, size: String): BmsInventoryActionCenter!
    bmsInventoryAnomalies(locationId: ID, limit: Int = 50): BmsInventoryAnomalyResult!
    bmsInventoryForecastAccuracy(locationId: ID, days: Int = 90): BmsInventoryForecastAccuracy!
    bmsInventoryIntelligenceLocations: [BmsLocation!]!
    bmsActions(limit: Int = 50, group: String = "ALL", offset: Int = 0): [BmsAction!]!
    bmsActionSourceWorkQueue(group: String = "ALL", locationId: ID, ownerId: ID, dueBefore: String, limit: Int = 20, offset: Int = 0): BmsActionSourceWorkQueue!
    bmsActionMetrics(days: Int = 30): BmsActionMetrics!
    bmsRetentionCases(limit: Int = 100): [BmsRetentionCase!]!
    bmsRetentionAnalytics: BmsRetentionAnalytics!
    bmsRetentionCampaignAudience(maxRecipients: Int = 100, targetSegments: [String!], targetMembershipTierIds: [ID!], audienceFilter: JSON): BmsRetentionCampaignAudience!
    "Per-campaign result for recipients the provider accepted (30-day window). Observational, not causal."
    bmsRetentionCampaignAttribution(campaignId: ID!): JSON
    bmsRetentionCampaigns: [BmsRetentionCampaign!]!
    bmsRetentionCampaignRecipients(campaignId: ID!): [BmsRetentionCampaignRecipient!]!
    bmsRetentionCampaignOutcome(campaignId: ID!): BmsRetentionCampaignOutcome

    # ===== BMS settings / channels (admin) =====
    bmsMyTenant: BmsTenantInfo!
    bmsChannels: [BmsChannelConfig!]!
    bmsChannelHealth: [BmsChannelHealth!]!
    bmsMessengerProfile: BmsMessengerProfile!
    bmsChannelHealthCount: Int!   # จำนวนช่องทาง active ที่สถานะไม่ปกติ — badge sidebar (poll เหมือน bmsInboxUnreadCount)
    bmsReportSubscription: BmsReportSubscription!         # ค่าตั้งของร้านตัวเอง (default ถ้ายังไม่เคยตั้ง)
    bmsReportDeliveries(limit: Int): [BmsReportDelivery!]! # ประวัติส่งของร้านตัวเอง

    # ===== BMS Follow-up Automation (MVP core) =====
    bmsFollowupRules: [BmsFollowupRule!]!
    bmsFollowupQueue(limit: Int): [BmsFollowupJob!]!
    bmsFollowupHistory(conversationId: ID, limit: Int): [BmsFollowupHistoryEntry!]!
    bmsFollowupAnalytics(windowDays: Int): BmsFollowupAnalytics!

    # ===== AI Pharmacy Intake Assistant =====
    bmsPharmacyAssessments(status: String, riskLevel: String, assignedPharmacistId: ID, channelId: String, createdAfter: String, limit: Int, offset: Int): [BmsPharmacyAssessment!]!
    bmsPharmacyClinicalEvidence(assessmentId: ID!): [BmsPharmacyClinicalEvidence!]!
    bmsPharmacyAssessment(id: ID!): BmsPharmacyAssessment
    bmsPharmacyAssessmentConversationHistory(assessmentId: ID!, limit: Int): BmsPharmacyConversationHistory
    bmsPharmacyAssessmentEvents(assessmentId: ID!, limit: Int): [BmsPharmacyAssessmentEvent!]!
    "บันทึกการจ่ายยาที่เภสัชกรอนุมัติที่เคาน์เตอร์ (9.29) — สิทธิ์ pharmacy.audit.read"
    bmsPharmacistCounterAuthorizations(from: String, to: String, limit: Int, offset: Int): BmsPharmacistCounterAuthorizationPage!
    bmsPharmacyCatalog(search: String, limit: Int, assessmentId: ID): [BmsPharmacyCatalogItem!]!
    bmsPharmacyProtocols: [BmsPharmacyProtocol!]!
    "Pharmacist-approved guidance for clinical customer questions (10.45) — pharmacy.assessment.read"
    bmsPharmacyGuidanceTemplates: [BmsPharmacyGuidanceTemplate!]!
    "Built-in starting drafts; never shown to a customer until a licensed pharmacist approves a copy"
    bmsPharmacyGuidanceDefaults: [BmsPharmacyGuidanceDefault!]!
    bmsPharmacyGuidanceEditorContext: BmsPharmacyGuidanceEditorContext!
    bmsPharmacyProductPolicies(search: String, limit: Int = 20, offset: Int = 0): BmsPharmacyProductPolicyPage!
    bmsPharmacyProtocol(id: ID!): BmsPharmacyProtocol
    bmsPharmacyLicenseCandidates(search: String): [BmsPharmacyLicenseUser!]!
    bmsAiConfig: BmsAiConfig!     # BYOK key ของร้าน (mask แล้ว)
    bmsAiUsage: BmsAiUsage!       # การใช้งาน AI ผ่าน shared key เดือนนี้ + quota
    bmsAiLimitNotifications: BmsAiLimitInbox!
    bmsAiCreditLedger(limit: Int): [BmsAiCreditLedgerEntry!]!
    bmsAiUsageBreakdown(limit: Int): [BmsAiUsageBreakdown!]!
    bmsAiUsageEvents(limit: Int = 20, evalRef: String, feature: String): [BmsAiUsageEvent!]!
    bmsAiRequestHistory(from: String, to: String, actorUserId: ID, actorSearch: String, feature: String, status: String, limit: Int = 50): [BmsAiRequestHistory!]!
    bmsAiRequestHistoryItem(id: ID!): BmsAiRequestHistory
    bmsAiLegacyUsageEvents(limit: Int = 20): JSON!
    # platform-admin เท่านั้น (ไม่ผูก tenant) — สถานะเชื่อมต่อจริงของ shared AI provider
    bmsAiProviderHealth: [BmsAiProviderHealth!]!
    bmsAiProviderHealthCount: Int!   # จำนวน provider/purpose ที่ configured แต่สถานะไม่ปกติ — badge sidebar
    bmsAiFailureSummary(days: Int = 7): BmsAiFailureSummary!
    bmsAiQualityMetrics(days: Int = 30): BmsAiQualityMetrics!
    bmsAiQualityCases(days: Int = 30, status: String, source: String, outcome: String, limit: Int = 50, offset: Int = 0): [BmsAiQualityCase!]!
    bmsAiQualityCase(id: ID!): BmsAiQualityCaseDetail
    # Safe, versioned provenance only; COMPLETE is not a factual-accuracy verdict.
    bmsAiAnswerEvidence(messageId: ID!): JSON
    bmsAiAnswerEvidenceCoverage(days: Int = 30): JSON!
    bmsSqlConsoleWriteEnabled: Boolean!  # platform admin เท่านั้น — false เสมอเมื่อ NODE_ENV=production
    bmsJsConsoleEnabled: Boolean!        # platform admin เท่านั้น — false เสมอเมื่อ NODE_ENV=production
    bmsEmergencyFacilities(locationId: ID): [BmsEmergencyFacility!]!
    bmsEmergencyFacilityLocations: [BmsLocation!]!
    bmsStoreProfile: BmsStoreProfile!   # ข้อมูลร้าน + ค่าส่ง (สำหรับหน้า Settings)
    bmsOnboardingProgress: BmsOnboardingProgress!
    bmsGoLiveReadiness: [BmsGoLiveReadinessCheck!]!
    """Which modules the shop chose to see. Display only; null when it could not be read."""
    bmsBusinessModules: BmsBusinessModules
    bmsStoreCapabilities: [BmsStoreCapability!]!
    bmsKitchenBoardEnabled: Boolean!
    bmsWastageEnabled: Boolean!
    bmsPackToolsConfigured: Boolean!
    bmsProductStockPolicy(productSku: String!): BmsProductStockPolicy
    bmsProductReadiness(productSku: String!): BmsProductReadiness!
    bmsProductRecipes(productSku: String!, size: String): [BmsProductRecipe!]!
    bmsRecipeCostEstimate(recipeId: ID!, costBasis: String, locationId: ID): BmsRecipeCostEstimate
    bmsOperatingCosts(month: String!): BmsOperatingCostReport!
    bmsCostAllocations(month: String!): BmsCostAllocationReport!
    bmsNetProfit(month: String!): BmsNetProfitReport!
    bmsInventoryValuation(locationId: ID!, search: String, offset: Int, limit: Int): BmsInventoryValuationReport!
    bmsRestaurantMenuActual(input: BmsMenuActualInput!): BmsMenuActualReport!
    bmsMenuNetProfit(month: String!, locationId: ID): BmsPricePublicationResult!
    bmsPreviewMenuNetProfit(input: BmsMenuProfitInput!): BmsPricePublicationResult!
    bmsPreviewMenuBundle(input: BmsMenuBundlePublicationInput!): BmsPricePublicationResult!
    bmsPreviewPricePublication(input: BmsPublishPriceInput!): BmsPricePublicationResult!
    bmsPreviewCostAllocation(input: BmsCostAllocationPreviewInput!): BmsCostAllocationPreview!
    bmsRestaurantPricePlan(input: BmsRestaurantPricePlanInput!): BmsRestaurantPricePlan!
    bmsRestaurantMenuPlan(input: BmsRestaurantMenuPlanInput!): BmsRestaurantMenuPlan!
    bmsRestaurantLaunchPlans(locationId: ID): [BmsRestaurantLaunchPlan!]!
    bmsRestaurantLaunchLocations: [BmsLocation!]!
    bmsRestaurantLaunchScenarioHistory(scenarioId: ID!): [BmsRestaurantLaunchScenarioVersion!]!
    "Read-only past sales per allowed branch plus suggested planner inputs (owner reviews before saving)."
    bmsRestaurantPlanningBaseline(fromDate: String!, toDate: String!): JSON
    bmsPreviewRestaurantLaunchScenario(input: JSON!): BmsRestaurantLaunchPreview!
    "Buffet packages, plans, recipes and current head prices (buffet.view or buffet.record; plan costs need buffet.view)."
    bmsBuffetWorkspace(locationId: ID): BmsBuffetResult!
    "Every saved version of one buffet package (buffet.view)."
    bmsBuffetPackageHistory(packageId: ID!): BmsBuffetResult!
    "Calculate a buffet cost plan without saving anything (buffet.view)."
    bmsBuffetPlanPreview(input: JSON!, locationId: ID): BmsBuffetResult!
    "Show what publishing a head price would change; writes nothing (buffet.manage and product.edit)."
    bmsBuffetPricePreview(input: JSON!): BmsBuffetResult!
    "Service rounds by service date (buffet.view or buffet.record)."
    bmsBuffetRuns(filter: JSON!): BmsBuffetResult!
    "One round. Costs need buffet.view; the result with sales also needs report.view. Hidden figures are null."
    bmsBuffetRun(runId: ID!): BmsBuffetResult!
    "Stock that can be issued to a round, and stock-outs that can be linked (buffet.record)."
    bmsBuffetStockOptions(runId: ID!, search: String): BmsBuffetResult!
    "Buffet dashboard by service date (buffet.view and report.view)."
    bmsBuffetReport(filter: JSON!): BmsBuffetResult!
    "Payroll & OT workspace for one calendar month (payroll.view). Amounts are minor-unit strings."
    bmsPayrollWorkspace(periodMonth: String!, locationId: ID): BmsPayrollResult!
    bmsSalesEvidence(input: BmsSalesEvidenceInput!): BmsSalesEvidence!
    bmsProductModifiers(productSku: String!, size: String): [BmsProductModifier!]!
    bmsProductBundleItems(bundleSku: String!): [BmsBundleItem!]!
    bmsKitchenTickets(status: String, limit: Int = 100): [BmsKitchenTicket!]!
    bmsKitchenStationSlas: [BmsKitchenStationSla!]!
    """สถานีครัวของร้าน · locationId = กรอง "ใช้ได้ที่สาขานี้" (สถานีระดับร้าน + ของสาขานั้น)"""
    bmsKitchenStations(locationId: ID, includeInactive: Boolean = false): [BmsKitchenStation!]!
    """ชื่อสถานีที่ยังถูกใช้อยู่แต่ไม่มีแถวหลัก (ข้อมูลตกค้าง) — ปกติต้องว่าง"""
    bmsUnmappedKitchenStationNames: [String!]!
    bmsInventoryWastage(limit: Int = 100): [BmsInventoryWastage!]!
    bmsCoupons: [BmsCoupon!]!           # โค้ดส่วนลดของร้าน (permission coupon.view)
    bmsCouponLocations: [BmsLocation!]!
    bmsCouponRedemptions(couponId: ID!): [BmsCouponRedemption!]!   # ประวัติการใช้โค้ด (query ตรงจาก bms_orders)

    # ===== BMS โปรโมชันต่อสินค้า (8.7) + ขอบเขตสาขา (9.61) =====
    # locationId = สาขาที่สนใจ → ได้โปรทั้งร้าน + โปรของสาขานั้น (permission product.view)
    bmsProductPromotions(productSku: String, locationId: ID, includeInactive: Boolean = false): [BmsProductPromotion!]!
    bmsPromotionLocations: [BmsLocation!]!
    bmsProductPriceTiers(productSku: String, locationId: ID): [BmsProductPriceTier!]!

    # ===== BMS membership + แต้มสะสม (7.96) =====
    bmsLoyaltySettings: BmsLoyaltySettings!                        # permission member.view
    bmsMembershipTiers(activeOnly: Boolean): [BmsMembershipTier!]!
    bmsMembers(search: String, limit: Int, offset: Int): BmsMemberPage!   # ไม่ส่ง search = รายชื่อสมาชิกล่าสุด
    bmsMember(customerId: ID!): BmsMember
    bmsLoyaltyLedger(customerId: ID!, limit: Int): [BmsLoyaltyLedgerEntry!]!
    bmsLoyaltyOutstanding: BmsLoyaltyOutstanding!                   # แต้มค้าง = หนี้สิน (permission report.view)
    bmsLoyaltyActivity(months: Int): [BmsLoyaltyActivityRow!]!      # แต้มออก/แลก/หมดอายุรายเดือน
    bmsSalesByTier: [BmsSalesByTierRow!]!                           # ยอดขาย 12 เดือนแยกตามชั้น (มีแถวไม่ใช่สมาชิกให้เทียบ)
    bmsMembersExpiringPoints(days: Int, limit: Int): [BmsExpiringPointsRow!]!   # รายชื่อคนที่แต้มใกล้หมด (ยังไม่มีระบบส่งข้อความอัตโนมัติ)
    bmsMemberDiscountPreview(customerId: ID, subtotal: Float!, pointsToRedeem: Int, couponDiscount: Float): BmsMemberDiscountPreview!

    # ===== BMS billing (admin) =====
    bmsBilling: BmsBilling!
    bmsFeatureAccess: [BmsFeatureAccess!]!
    bmsEntitlements: BmsEntitlements!
    bmsPackageMetrics(from: String!, to: String!): BmsPackageMetrics!

    # ===== BMS public plans (หน้าแรก/landing — ไม่ต้อง auth) =====
    bmsPublicPlans: [BmsPlan!]!
    socialAuthAvailability(surface: SocialAuthSurface!): SocialAuthAvailability!

    # ===== BMS profile (admin ที่ล็อกอินอยู่) =====
    bmsMe: BmsMe!

    # ===== BMS platform admin (ข้ามร้าน) =====
    bmsIsPlatformAdmin: Boolean!          # ใช้ gate เมนู/หน้า
    bmsServerRelease: String              # commit ของเว็บที่รันอยู่ (platform admin เท่านั้น; null = build ไม่รู้ commit)
    bmsServerAbout: BmsServerAbout!       # หน้าต่างเกี่ยวกับ BMS POS+ (platform admin เท่านั้น)
    bmsTenants: [BmsTenantRow!]!          # รายการทุกร้าน (platform admin เท่านั้น)
    bmsSocialAuthSettings: [BmsSocialAuthSetting!]!
    bmsActingTenant: BmsActingTenant      # ร้านที่กำลัง drill-down อยู่ (null = ไม่ได้เข้าดู)
    bmsReportSubscriptions: [BmsReportSubscriptionOverview!]!  # ทุกร้าน + ค่าตั้งส่งรายงาน (platform admin เท่านั้น)
    bmsReportDeliveriesForTenant(tenantId: ID!, limit: Int): [BmsReportDelivery!]!  # ประวัติส่งของร้านที่ระบุ (platform admin)
    # log อีเมลทุกฉบับที่ระบบสั่งส่งจริง ทุกร้าน + ระบบ (platform admin เท่านั้น)
    bmsMailLog(q: String, status: String, provider: String, category: String, tenantId: ID, page: Int, pageSize: Int): BmsMailLogPage!
    bmsMailLogEntry(id: ID!): BmsMailLogEntry
    bmsMailLogStats: BmsMailLogStats!   # สรุปย้อนหลัง 24 ชม. — stat tile
    bmsSupportTickets(q: String, status: String, topic: String, page: Int, pageSize: Int): BmsSupportTicketPage!

    # ===== BMS RBAC (admin) =====
    myBmsPermissions: [String!]!          # สิทธิ์ของ admin ปัจจุบัน (UI gating)
    bmsPermissionCatalog: [String!]!      # รายการสิทธิ์ทั้งหมด
    bmsRolePermissions: [BmsRolePermissions!]!
    bmsAuditLog(limit: Int = 100): [BmsAuditEntry!]!
    bmsAuditTimeline(filter: BmsAuditTimelineFilter, platformGlobal: Boolean = false): BmsAuditTimelinePage!
    bmsRevisionHistory(kind: BmsRevisionKind!, entityId: ID!, limit: Int = 50): [BmsRevisionEntry!]!
    bmsRevisionDetail(kind: BmsRevisionKind!, revisionId: ID!): BmsRevisionEntry
    bmsRevisionCompare(kind: BmsRevisionKind!, fromRevisionId: ID!, toRevisionId: ID!): BmsRevisionComparison
  }

  # ===== BMS orders =====
  enum BmsOrderStatus {
    PENDING
    PAID
    PACKING
    SHIPPED
    COMPLETED
    CANCELLED
    RETURNED
  }

  enum BmsOrderOriginKind {
    KIOSK_ONLY
    POS_STAFF_ONLY
    STAFF_BACKOFFICE_ONLY
    ONLINE_ONLY
    MIXED
    MIXED_PARTIAL
    PARTIAL
    UNKNOWN
  }

  type BmsOrderItem {
    product_sku: String!
    product_name: String
    size: String!
    qty: Int!
    unit_price: Float!
    line_amount: Float!
  }

  type BmsRestaurantCancellationLoss {
    sku: String!
    name: String!
    quantity: Int!
    absorbedAmount: Float!
  }

  type BmsOrder {
    id: ID!
    channel: String!
    originKind: BmsOrderOriginKind! # Proven entry/item origin, independent of channel, payment and tax issuer
    customer_ref: String
    status: BmsOrderStatus!
    total_amount: Float!
    discount_amount: Float!
    shipping_fee: Float!
    amount_due: Float!
    deposit_paid: Float!
    deposit_balance_due: Float!
    deposit_status: String
    coupon_code: String
    preferred_carrier: BmsCarrier   # ขนส่งที่ลูกค้าแจ้งไว้ตอนสั่ง — เป็นความต้องการ ไม่ใช่ขนส่งจริงที่ใช้ส่ง (7.46)
    fulfillmentType: String
    retailFulfillmentType: String
    retailPickupReadyAt: String
    retailPickupHandoverAt: String
    quoteSiteAddress: String
    promisedAt: String
    pendingRefundCount: Int!
    pendingRefundAmount: Float!
    pendingRefundSince: String
    locationId: ID
    locationName: String
    branchCode: String
    posDeviceName: String
    registeredPosNo: String
    posShiftId: ID
    kioskRequestCodes: [ID!]! # Proven by current order-item -> immutable Kiosk check-item link only
    created_at: String!
    updated_at: String!
    items: [BmsOrderItem!]!
    hasShippingAddress: Boolean!   # false = ช่องทางที่ร้านต้องเก็บที่อยู่เอง แต่ลูกค้ายังไม่มีที่อยู่จัดส่ง — จัดส่งไม่ได้
    # ส่วนลดแยกที่มา (7.96) — ผลรวมเท่ากับ discount_amount เสมอ
    # discount_amount ยังเป็นตัวเลขที่ฐาน VAT/ใบกำกับใช้ ตารางนี้ตอบว่ามาจากอะไร
    discountLines: [BmsOrderDiscountLine!]!
  }
  type BmsOrderDiscountLine {
    source: String!             # TIER | COUPON | POINTS | MANUAL
    label: String!
    amount: Float!
    pointsUsed: Int!
  }

  # ===== BMS order journey (เส้นทางออเดอร์: ต้นทางแชท + stepper + timeline) =====
  type BmsOrderStep {
    status: String!         # PENDING/PAID/PACKING/SHIPPED/COMPLETED หรือ CANCELLED/RETURNED (branch)
    at: String              # null = ยังไม่ถึงขั้นนี้
    actorName: String       # ใครทำ ("ระบบ" ถ้า auto)
    reached: Boolean!
    branch: Boolean!        # true = กิ่งยกเลิก/คืน (ไม่ใช่เส้นหลัก)
  }
  type BmsOrderEvent {
    kind: String!           # chat_start | order_status | deposit | deposit_close | payment | pos_return | pos_void | shipment | ...
    at: String!
    text: String!
    actorName: String
  }
  type BmsHeldOrderEmail {
    id: ID!
    orderId: ID!
    statusKey: String!      # paid | packing | ready | shipped | completed | cancelled | returned
    status: String!         # FAILED = not accepted, UNKNOWN = may already have been delivered
    errorCode: String
    attempts: Int!
    createdAt: String!
    canResend: Boolean!     # false = too old to be news
  }
  type BmsOrderJourney {
    orderId: ID!
    channel: String!
    status: BmsOrderStatus!
    conversationId: ID       # แชทต้นทาง (null = ไม่มี/สร้างเอง)
    assignedStaff: BmsStaffRef
    helpers: [BmsStaffRef!]!
    steps: [BmsOrderStep!]!
    events: [BmsOrderEvent!]!
    # ยอดคืนสะสม/คงเหลือสุทธิ — 0 เมื่อบิลนี้ไม่เคยมีการคืน/ยกเลิกที่เคาน์เตอร์เลย
    returnedTotal: Float!
    remainingAfterReturn: Float!
    pendingSettlementTotal: Float!
    # ยอดที่ต้องเก็บ vs เก็บได้จริง — ต่างกันเมื่อบิลนี้เป็นมัดจำที่ยังรับไม่ครบ
    amountDue: Float!
    paidTotal: Float!
    isDeposit: Boolean!
    depositStatus: String        # OPEN / COMPLETED / CANCELLED / FORFEITED
    depositBalanceDue: Float!
  }

  type BmsReorderResult {
    status: String!             # CREATED / INSUFFICIENT / NOT_FOUND / EMPTY / SOURCE_NOT_FOUND / COUPON_INVALID
    orderId: ID
    total: Float
    message: String!
  }

  input BmsOrderItemInput {
    sku: String!
    size: String!
    qty: Int!
  }

  input BmsPharmacyLabCartItemInput {
    sku: String!
    qty: Int!
    size: String
  }

  # ===== BMS documents (invoice/quotation) — คำนวณสด ไม่ persist =====
  type BmsDocLine {
    sku: String!
    name: String!
    size: String!
    qty: Int!
    unitPrice: Float!
    amount: Float!
  }
  type BmsStoreSummary {
    name: String
    address: String
    phone: String
    taxId: String
  }
  type BmsBusinessDoc {
    type: String!            # INVOICE / QUOTATION
    number: String!
    date: String!
    store: BmsStoreSummary!
    customerRef: String
    channel: String
    lines: [BmsDocLine!]!
    subtotal: Float!
    discount: Float!
    couponCode: String
    shippingFee: Float
    total: Float
    paymentStatus: String
    note: String!
  }

  # ===== BMS purchase (PO) =====
  enum BmsPurchaseStatus {
    OPEN
    PARTIAL
    RECEIVED
    CANCELLED
  }

  type BmsSupplier {
    id: ID!
    name: String!
    phone: String
    email: String
    note: String
  }
  input BmsSupplierInput {
    id: ID
    name: String
    phone: String
    email: String
    note: String
    taxId: String
    branchCode: String
    address: String
    entityType: String
  }

  type BmsPurchaseItem {
    sku: String!
    size: String!
    supplierSku: String
    supplierProductName: String
    qtyOrdered: Int!
    qtyReceived: Int!
    unitCost: Float!
    additionalUnitCost: Float!
    landedUnitCost: Float!
    additionalCostNote: String
    supplierUnitName: String
    supplierUnitQty: Int
    baseQtyPerSupplierUnit: Int
    conversionEvidence: String
  }

  type BmsPurchaseOrder {
    id: ID!
    status: BmsPurchaseStatus!
    total: Float!
    landedTotal: Float!
    note: String
    supplier: BmsSupplier
    qtyOrdered: Int!
    qtyReceived: Int!
    createdAt: String!
    updatedAt: String!
    items: [BmsPurchaseItem!]!
  }

  input BmsPurchaseItemInput {
    sku: String!
    size: String!
    qty: Int!
    unitCost: Float
    additionalUnitCost: Float
    additionalCostNote: String
    supplierSku: String
    supplierProductName: String
    supplierBarcode: String
    packQty: Int
    minOrderQty: Int
    leadTimeDays: Int
    supplierUnitName: String
    supplierUnitQty: Int
    baseQtyPerSupplierUnit: Int
    conversionEvidence: String
  }
  input BmsPoSuggestionItemInput {
    sku: String!
    size: String!
    qty: Int!
    reason: String
  }

  type BmsSupplierProduct {
    id: ID!
    supplierId: ID!
    supplierName: String!
    sku: String!
    size: String!
    productName: String!
    supplierSku: String!
    supplierProductName: String
    supplierBarcode: String
    lastUnitCost: Float
    packQty: Int!
    minOrderQty: Int!
    leadTimeDays: Int
    active: Boolean!
  }

  input BmsReceiveItemInput {
    sku: String!
    size: String!
    qty: Int!
    supplierQty: Int
    lotNo: String
    expiryDate: String
  }

  # ผลลัพธ์ mutation แบบรวม (status: CREATED/RECEIVED/PARTIAL/NOT_FOUND/…)
  type BmsPurchaseResult {
    status: String!
    poId: ID
    message: String
    replayed: Boolean
    reasonCode: String
    sku: String
    size: String
  }

  # ===== BMS payment =====
  enum BmsPaymentMethod {
    BANK_TRANSFER
    QR
    CARD
    TIKTOK
    CASH
    WALLET
    STORE_CREDIT
    CREDIT
    RESERVATION_DEPOSIT
  }

  enum BmsPaymentStatus {
    PENDING
    CONFIRMED
    REJECTED
    REFUNDED
  }

  type BmsPayment {
    id: ID!
    orderId: ID
    targetType: String!
    reservationId: ID
    memberPassId: ID
    reservationDepositStatus: String
    sourcePaymentId: ID
    method: BmsPaymentMethod!
    amount: Float!
    completedRefundAmount: Float!
    pendingRefundAmount: Float!
    netAmount: Float!
    status: BmsPaymentStatus!
    slipUrl: String
    slipRef: String
    verifyResult: String    # JSON string ของผลตรวจสลิป (OCR/AI)
    note: String
    verifiedBy: String
    confirmedAt: String
    rejectedAt: String
    refundedAt: String
    createdAt: String!
    updatedAt: String!
  }

  # ผลตรวจสลิปด้วย OCR/AI (แนะนำเท่านั้น — ไม่เปลี่ยนสถานะ)
  type BmsSlipVerification {
    method: String!         # ai | heuristic
    provider: String        # anthropic หรือ provider อื่น; null เมื่อ fallback ให้คนตรวจ
    expectedAmount: Float!
    amountMatch: Boolean!
    verified: Boolean!
    reason: String!
    checkedAt: String!
  }

  type BmsPaymentResult {
    status: String!
    paymentId: ID
    message: String
  }

  # ===== BMS shipping =====
  enum BmsCarrier {
    FLASH
    KERRY
    DHL
    AUSPOST
    NZPOST
    OTHER
  }

  enum BmsShipmentStatus {
    PENDING
    SHIPPED
    IN_TRANSIT
    DELIVERED
    RETURNED
    CANCELLED
  }

  type BmsShipment {
    id: ID!
    orderId: ID!
    carrier: BmsCarrier!
    carrierName: String!
    trackingNo: String
    trackingUrl: String
    trackingNoWarning: String
    status: BmsShipmentStatus!
    labelUrl: String
    externalShipmentId: String
    carrierLastSyncedAt: String
    carrierTrackingSource: String
    carrierBookingStatus: String!
    carrierBookingError: String
    carrierBookingAttemptedAt: String
    marketplaceManaged: Boolean!
    note: String
    createdAt: String!
    updatedAt: String!
  }

  type BmsLabelItem { sku: String!  size: String!  qty: Int! }
  type BmsLabelShipTo { name: String  phone: String  address: String }
  type BmsShipmentLabel {
    shipmentId: ID!
    orderId: ID!
    carrier: String!
    carrierName: String!
    trackingNo: String
    trackingUrl: String
    trackingNoWarning: String
    labelUrl: String
    shipTo: BmsLabelShipTo!
    items: [BmsLabelItem!]!
    createdAt: String!
  }

  type BmsShippingZone {
    provinceCode: String!
    nameTh: String!
    nameEn: String!
    defaultZone: String!
    overrideZone: String
    effectiveZone: String!
  }

  type BmsShipmentTrackingEvent {
    id: ID!
    carrierStatus: String!
    description: String!
    occurredAt: String!
    source: String!
  }

  type BmsShipmentResult {
    status: String!
    shipmentId: ID
    message: String
    carrierIntegration: String
    carrierBookingStatus: String
  }

  type BmsSyncShipmentLiveResult {
    status: String!
    shipmentId: ID
    trackingNo: String
    shipmentStatus: BmsShipmentStatus
    source: String
    eventCount: Int
    completedOrder: Boolean
    detail: String
  }

  type BmsCarrierBookingResult {
    status: String!
    shipmentId: ID
    trackingNo: String
    externalShipmentId: String
    labelUrl: String
    source: String
    detail: String
  }

  # ===== BMS inbox =====
  enum BmsConvStatus {
    OPEN
    PENDING
    CLOSED
  }

  type BmsMessageAttachment {
    url: String!
    name: String
    mimeType: String
    isImage: Boolean!
  }
  input BmsAttachmentInput {
    url: String!
    name: String
    mimeType: String
  }

  type BmsMessage {
    id: ID!
    direction: String!      # IN | OUT
    body: String!
    sender: String          # customer | ai | staff:<email>
    createdAt: String!
    attachment: BmsMessageAttachment
    attachments: [BmsMessageAttachment!]!   # ทุกไฟล์ของข้อความ (attachment = ไฟล์แรก)
    status: String          # (OUT only) PENDING | SENT | DELIVERED | READ | FAILED · null = legacy ไม่มีสถานะ
    canReportDelivery: Boolean!   # ช่องนี้ push/รายงานผลได้ไหม (LINE/FB/IG=true · web/tiktok=false)
  }

  type BmsConversationNote {
    id: ID!
    author: String
    body: String!
    createdAt: String!
    mentionedUserIds: [ID!]!
  }

  # แถวใน "เมนชันของฉัน" — โน้ตที่มีคน @mention เรา, สำหรับ badge + หน้ารวมของตัวเอง
  type BmsMention {
    id: ID!
    conversationId: ID!
    channel: String!
    customerName: String
    author: String
    body: String!
    createdAt: String!
    readAt: String
  }

  # staff ที่เลือกได้ใน dropdown มอบหมาย/เพิ่มคนช่วยตอบ (Sales/Manager/Administrator)
  type BmsStaffRef {
    id: ID!
    name: String
    email: String
    avatar: String
    role: String
    isAvailable: Boolean
    openCount: Int
  }

  # system event ที่แทรกในสายแชท (มอบหมาย/ช่วยตอบ/เปลี่ยนสถานะ) — resolve ชื่อคนแล้ว
  type BmsSystemEvent {
    id: ID!
    kind: String!           # assign | helper_add | helper_remove | status
    at: String!
    actorName: String!      # ใครเป็นคนทำ ("ระบบ" ถ้า auto)
    targetName: String      # ผู้ถูกมอบหมาย/ช่วยตอบ
    statusValue: String     # สถานะใหม่ (kind=status)
    auto: Boolean!
  }

  type BmsConversation {
    id: ID!
    channel: String!
    supportsOutboundPush: Boolean!
    customerRef: String
    customerId: ID
    customerName: String
    customerAvatar: String
    sourceDisplayName: String
    sourceHandle: String
    sourceAvatar: String
    status: BmsConvStatus!
    assignedStaff: BmsStaffRef
    helpers: [BmsStaffRef!]!
    tags: [String!]!
    unread: Int!
    lastMessage: String
    lastMessageAt: String
    createdAt: String!
    updatedAt: String!
    messages(limit: Int): [BmsMessage!]!
    systemEvents(limit: Int): [BmsSystemEvent!]!
    notes(limit: Int): [BmsConversationNote!]!
  }

  type BmsRestockSubscription {
    id: ID!
    conversationId: ID
    customerId: ID
    customerName: String
    channel: String!
    customerRef: String!
    productSku: String!
    productName: String!
    size: String!
    requestedQty: Int!
    available: Int!
    status: String!
    source: String!
    consentedAt: String!
    readyAt: String
    lastNotifiedAt: String
    orderedAt: String
    resolvedAt: String
    resolvedOrderId: ID
    recoveredRevenue: Float
    createdAt: String!
    updatedAt: String!
  }

  type BmsRestockSubscriptionConnection {
    items: [BmsRestockSubscription!]!
    total: Int!
  }

  type BmsRestockDelivery {
    id: ID!
    attemptNo: Int!
    channel: String!
    body: String!
    status: String!
    inboxMessageId: ID
    error: String
    triggeredBy: String
    createdAt: String!
    completedAt: String
  }

  type BmsRestockSendResult {
    status: String!
    delivered: Boolean!
    message: String!
    attemptId: ID
  }

  type BmsRestockStatusCounts {
    total: Int!
    active: Int!
    readyToNotify: Int!
    notified: Int!
    ordered: Int!
  }

  type BmsRestockMetrics {
    total: Int!
    active: Int!
    readyToNotify: Int!
    notified: Int!
    ordered: Int!
    purchased: Int!
    cancelled: Int!
    expired: Int!
    sentDeliveries: Int!
    failedDeliveries: Int!
    recoveredSalesCount: Int!
    recoveredCustomersCount: Int!
    recoveredOrdersCount: Int!
    recoveredRevenue: Float!
    notifiedSubscriptions: Int!
    recoveredFromNotified: Int!
    readyRate: Float!
    notifyRate: Float!
    recoveryRateFromNotified: Float!
    recoveryRateOverall: Float!
  }

  type BmsRestockSendAllResult {
    attempted: Int!
    sent: Int!
    failed: Int!
  }

  type BmsTimelineEntry {
    type: String!           # MESSAGE_IN | MESSAGE_OUT | NOTE | ORDER | ASSIGN | STATUS
    at: String!             # เวลาที่เหตุการณ์เกิดจริง (ORDER = เวลาสร้างออร์เดอร์)
    text: String!
    ref: String             # ผู้ส่ง/ผู้เขียนโน้ต/ชื่อ staff · ORDER = order id 8 ตัวแรก
    channel: String         # ORDER: ช่องทางที่สั่ง (อาจต่างจากช่องทางของแชทนี้)
    entityId: ID            # ORDER: order id เต็ม
    status: String          # ORDER: สถานะปัจจุบัน (ไม่ใช่สถานะ ณ เวลา at)
    statusAt: String        # ORDER: เวลาที่สถานะถูกแก้ครั้งล่าสุด
  }

  type BmsSendResult {
    status: String!
    delivered: Boolean!
    needsReview: Boolean!
    message: String
  }
  type BmsInboxDiagnosticMessageResult {
    ok: Boolean!
    message: String!
    channel: String!
    conversationId: ID!
    messageId: ID!
    customerRef: String!
    occurredAt: String!
  }
  type BmsInboxDiagnosticLatest {
    channel: String!
    conversationId: ID!
    customerRef: String!
    lastInboundAt: String!
  }

  # ===== BMS products & inventory =====
  type BmsVariant {
    locationId: ID
    locationName: String
    branchCode: String
    size: String!
    current_stock: Int!
    reserved_stock: Int!
    quarantine_stock: Int!
    inTransitQty: Int!
    transferLostQty: Int!
    available: Int!
    reorder_point: Int!
    low: Boolean!
    "ราคาขายจริงของไซซ์นี้ (fallback เป็นราคาหลักของสินค้า)"
    price: Float
    "null = ไซซ์นี้ใช้ราคาหลักของสินค้า"
    priceOverride: Float
    "BASE pack ของไซซ์นี้ ใช้แก้ราคาโดยไม่สร้างแถวซ้ำ"
    basePackId: ID
  }

  type BmsProduct {
    sku: String!
    name: String!
    active: Boolean!
    price: Float!
    """10.177 — true = the shop has not set a selling price (price is 0 but it is not free)."""
    sellingPriceUnset: Boolean!
    keywords: [String!]!
    barcode: String
    imageUrl: String
    images: [Image!]!
    description: String
    costPrice: Float
    weightGrams: Int   # น้ำหนักต่อชิ้น (กรัม) — ใช้คิดค่าส่งตามน้ำหนัก (7.47)
    category: String
    brand: String
    allergenCodes: [String!]!
    allergenInformationProvided: Boolean!
    dietaryTags: [String!]!
    foodSafetyNote: String
    medicineLabel: JSON!
    # ประเภท VAT (7.88) — 'V' คิด VAT · 'N' ยกเว้น VAT · 'UNKNOWN' ยังไม่ระบุ
    # ร้านที่จด VAT ต้องไม่มี UNKNOWN เหลือ ไม่งั้นติด blocker ที่ /admin/pos-readiness
    vatCategory: String
    # ขั้นราคาส่ง: ราคาคงที่แยกไซซ์ หรือรวมข้ามไซซ์แล้วลด % จากราคาของแต่ละไซซ์
    priceTiers: [BmsPriceTier!]!
    variants: [BmsVariant!]!
    catalogVariants: [BmsProductCatalogVariant!]!
    salesSurfaces: [String!]!
    readiness: BmsProductReadiness!
    stockPolicy: BmsProductStockPolicy
  }

  type BmsProductCatalogVariant {
    code: String!
    displayName: String
    active: Boolean!
    sortOrder: Int!
  }

  type BmsProductReadinessIssue {
    code: String!
    message: String!
    field: String
    # true = แก้ที่ฟอร์มสินค้าไม่ได้ (บล็อกการเปิดขาย แต่ไม่บล็อกการบันทึกข้อมูลอื่น)
    external: Boolean!
    fixPath: String
  }

  type BmsProductReadiness {
    ready: Boolean!
    blockers: [BmsProductReadinessIssue!]!
    warnings: [BmsProductReadinessIssue!]!
    recipeCostEstimate: Float
    recipeCostMaxEstimate: Float
  }

  type BmsProductDuplicateResult {
    sku: String!
    name: String!
  }

  type BmsPriceTier {
    minQty: Int!
    scope: String!
    size: String
    unitPrice: Float
    discountPct: Float
  }

  input BmsPriceTierInput {
    minQty: Int!
    scope: String
    size: String
    unitPrice: Float
    discountPct: Float
  }

  type BmsAiSynonymCandidate {
    id: ID!
    term: String!
    occurrences: Int!
    status: String!
    productSku: String
    firstSeenAt: String!
    lastSeenAt: String!
    reviewedAt: String
  }

  type BmsProductConnection {
    items: [BmsProduct!]!
    total: Int!
  }

  input BmsProductInput {
    sku: String!
    name: String!
    price: Float!
    """true = no selling price yet; price must be 0. An existing price is kept."""
    selling_price_unset: Boolean
    keywords: [String!]
    active: Boolean
    barcode: String
    image_url: String
    image_urls: [String!]
    description: String
    cost_price: Float
    weight_grams: Int
    category: String
    brand: String
    allergen_codes: [String!]
    medicine_label: JSON
    allergen_information_provided: Boolean
    dietary_tags: [String!]
    food_safety_note: String
    # ไม่ส่งมา = คงค่าเดิม (ไม่รีเซ็ตเป็น UNKNOWN)
    vat_category: String
    # ส่งมา = แทนที่ขั้นราคาทั้งชุด · ไม่ส่ง = ไม่แตะของเดิม
    price_tiers: [BmsPriceTierInput!]
    creation_template: String
    sales_surfaces: [String!]
    variant_codes: [String!]
    stock_policy: String
    base_unit: String
    # สถานีครัวของเมนู — ไม่ส่งมา = คงค่าเดิม · "" = ล้างสถานี
    kitchen_station: String
    """9.54 — id ของสถานีจาก bmsKitchenStations · ชนะ kitchen_station เมื่อส่งมาทั้งคู่"""
    kitchen_station_id: ID
    confirm_barcode_master: Boolean
  }

  input BmsProductCatalogVariantInput {
    productSku: String!
    code: String!
    displayName: String
    active: Boolean
    sortOrder: Int
  }

  # ===== BMS product bulk import (CSV/XLSX) =====
  input BmsProductImportRowInput {
    rowNumber: Int!
    sku: String!
    name: String!
    price: Float!
    """true = no selling price yet; price must be 0. An existing price is kept."""
    selling_price_unset: Boolean
    keywords: [String!]
    active: Boolean
    barcode: String
    description: String
    cost_price: Float
    vat_category: String
    category: String
    brand: String
    creation_template: String
    stock_policy: String
    base_unit: String
    variant_codes: [String!]
    sales_surfaces: [String!]
  }
  type BmsProductImportRowResult {
    rowNumber: Int!
    sku: String
    action: String!   # CREATE | UPDATE | ERROR
    error: String
  }
  type BmsProductImportResult {
    rows: [BmsProductImportRowResult!]!
    quotaExceeded: Boolean!
    quotaMessage: String
    createCount: Int!
    updateCount: Int!
    errorCount: Int!
  }

  "One cell of the food cost workbook. The server judges it again; the browser only copies it."
  input BmsRecipeWorkbookCellInput { ref: String!, text: String, number: Float, formula: Boolean, error: Boolean }
  "level: ERROR stops the import, WARNING needs acknowledgeWarnings. code + params build the message in the reader's language."
  type BmsRecipeWorkbookIssue { level: String!, code: String!, cell: String, found: String, params: JSON! }
  type BmsRecipeWorkbookComparison { metric: String!, name: String, cell: String!, file: Float, bms: Float!, matches: Boolean! }
  "action: CREATE | USE_EXISTING | UPDATE_COST | NEW_VERSION"
  type BmsRecipeWorkbookItem { sku: String!, name: String!, role: String!, action: String!, fileCost: Float, shopCost: Float }
  "The figures the recipe screen of this shop will show: its costs, price and VAT."
  type BmsRecipeWorkbookShopFigures {
    price: Float!, vatMode: String!, vatPercent: Float!
    ingredients: Float, qFactor: Float, foodCost: Float, net: Float, percent: Float, target: Float
  }
  "status: INVALID | READY | CHANGED (shop data moved since the preview; nothing written) | IMPORTED | UNCHANGED"
  type BmsRecipeWorkbookResult {
    status: String!
    issues: [BmsRecipeWorkbookIssue!]!
    comparison: [BmsRecipeWorkbookComparison!]!
    items: [BmsRecipeWorkbookItem!]!
    shop: BmsRecipeWorkbookShopFigures
    previewToken: String
    menuSku: String
    recipeId: ID
    recipeVersion: Int
    recipeActive: Boolean
  }

  type BmsProductCategory {
    id: ID!
    name: String!
  }

  type BmsStarterCategoryApplyResult {
    archetype: String!
    appliedCount: Int!
    createdCount: Int!
    categories: [BmsProductCategory!]!
  }

  type BmsLowStockItem {
    sku: String!
    name: String!
    locationId: ID!
    locationName: String!
    branchCode: String!
    size: String!
    available: Int!
    reorder_point: Int!
  }

  type BmsVariantReservationOrder {
    orderId: ID!
    "ไซซ์ที่บิลนี้ถืออยู่ — หนึ่งแถวต่อ (บิล × ไซซ์)"
    size: String!
    status: String!
    channel: String!
    customerRef: String
    customerName: String
    customerPhone: String
    qty: Int!
    "ไม่ว่าง = บิลนี้ถือของผ่านเซ็ต ของถูกจองที่ส่วนประกอบ (8.8) · เป็นลิสต์เพราะบิลเดียวมีได้หลายเซ็ต"
    viaBundleSkus: [String!]!
    locationName: String
    branchCode: String
    "ไม่ null = ของถูกจองไว้เพราะมัดจำที่ยังไม่ปิด (9.0)"
    depositStatus: String
    createdAt: String!
  }

  type BmsVariantReservations {
    sku: String!
    "null = ถามรวมทุกไซซ์ของ SKU นี้"
    size: String
    "ยอดจองจริงในตาราง รวมทุกสาขา"
    reservedTotal: Int!
    "ยอดที่อธิบายได้จากบิลที่ยังถือของอยู่ (PENDING/PAID/PACKING)"
    attributedTotal: Int!
    "reservedTotal - attributedTotal — จองค้างที่ไม่มีบิลเป็นเจ้าของ"
    unattributed: Int!
    "attributedTotal - reservedTotal — บิลถือรวมกันมากกว่ายอดจองในตาราง (ข้อมูลไม่ตรงกัน)"
    overAttributed: Int!
    "จำนวนบิลทั้งหมด (นับหัวบิล)"
    orderCount: Int!
    "จำนวนแถว (บิล × ไซซ์) ทั้งหมด — มากกว่าความยาว orders เมื่อรายการถูกตัดที่เพดาน"
    lineCount: Int!
    orders: [BmsVariantReservationOrder!]!
  }

  type BmsStockMovement {
    id: ID!
    product_sku: String!
    size: String!
    type: String!
    qty: Int!
    location_id: ID!
    location_name: String
    branch_code: String
    ref_order_id: String
    note: String
    actor: String
    created_at: String!
  }

  # ===== BMS CRM =====
  enum BmsCustomerMergeReason { DUPLICATE_CHANNELS DUPLICATE_ENTRY }
  enum BmsCustomerMergeVerification { BOTH_CHANNELS IN_PERSON SUPPORT_CASE }
  input BmsCustomerMergeReviewInput {
    previewToken: String!
    reason: BmsCustomerMergeReason!
    verificationMethod: BmsCustomerMergeVerification!
    evidenceReference: String!
    confirmed: Boolean!
  }
  type BmsCustomerMergeSummary {
    id: ID!
    name: String!
    phoneHint: String
    memberNo: String
    channels: [String!]!
    orders: Int!
    addresses: Int!
    conversations: Int!
    pharmacyCases: Int!
    points: String!
    coupons: Int!
    storeCredit: String!
    openDeposits: Int!
    depositPaid: String!
    passes: Int!
    renewals: Int!
    restaurantRequests: Int!
    gameRequests: Int!
  }
  type BmsCustomerMergePreview {
    keep: BmsCustomerMergeSummary!
    source: BmsCustomerMergeSummary!
    previewToken: String!
    expiresAt: String!
  }
  type BmsCustomerAddress {
    id: ID!
    label: String
    address: String!
    is_default: Boolean!
    province: String
    district: String
    subdistrict: String
    postcode: String
    provinceCode: String
    districtCode: String
    subdistrictCode: String
  }

  type BmsCustomerIdentity {
    channel: String!
    external_ref: String!
  }

  type BmsCustomerOrderDetail {
    id: ID!
    orderAmount: Float!
    discountAmount: Float!
    shippingAmount: Float!
    vatAmount: Float!
    roundingAmount: Float!
    totalAmount: Float!
    lines: [BmsCustomerPurchaseLine!]!
    points: [BmsCustomerOrderPoints!]!
  }

  type BmsCustomerPurchaseLine {
    kind: String!
    label: String!
    sku: String
    size: String
    qty: Float!
    saleQty: Float!
    unitName: String
    unitAmount: Float!
    lineAmount: Float!
  }

  type BmsCustomerOrderPoints {
    kind: String!
    points: Int!
  }

  type BmsCustomer {
    id: ID!
    name: String!
    phone: String
    note: String
    tags: [String!]!
    total_spent: Float!
    order_count: Int!
    created_at: String!
    addresses: [BmsCustomerAddress!]!
    identities: [BmsCustomerIdentity!]!
    orders: [BmsOrder!]!
    coupons: [BmsCustomerCoupon360!]!
    # สมาชิก + แต้ม (7.96) — null = ลูกค้าคนนี้ยังไม่ได้สมัครสมาชิก
    membership: BmsMember
    loyaltyLedger: [BmsLoyaltyLedgerEntry!]!
  }

  input BmsCustomerInput {
    id: ID
    name: String!
    phone: String
    note: String
    tags: [String!]
  }

  # ===== BMS Customer 360 (Inbox right panel — ดู lib/bms/customer360.ts) =====
  type BmsCustomerProfile360 {
    id: ID!
    name: String!
    phone: String
    email: String
    note: String
    tags: [String!]!
    createdAt: String
    preferredLanguage: String
    timezone: String
    orderCount: Int!
    totalSpent: Float!
    isNewCustomer: Boolean!
    isReturningCustomer: Boolean!
  }

  type BmsCustomerIdentity360 {
    channel: String!
    externalRef: String!
  }

  type BmsCustomerAddress360 {
    id: ID!
    label: String
    address: String!
    isDefault: Boolean!
    addressType: String!   # shipping | billing
  }

  type BmsCustomerStats {
    lifetimeValue: Float!
    totalOrders: Int!
    avgOrderValue: Float!
    completedOrders: Int!
    cancelledOrders: Int!
    refundCount: Int!
    lastOrderDate: String
    lastConversationAt: String
    avgResponseTimeSeconds: Int
  }

  type BmsCustomerOrderItem360 {
    sku: String!
    size: String!
    qty: Int!
    unitPrice: Float!
  }

  type BmsCustomerRecentOrder {
    id: ID!
    channel: String!
    status: BmsOrderStatus!
    createdAt: String
    totalAmount: Float!
    discountAmount: Float!
    couponCode: String
    items: [BmsCustomerOrderItem360!]!
    paymentStatus: BmsPaymentStatus
    paymentMethod: String
    shipmentStatus: BmsShipmentStatus
    carrier: String
    trackingNo: String
  }

  type BmsCustomerProductStat {
    sku: String!
    name: String!
    category: String
    qty: Int!
    revenue: Float!
    lastPurchasedAt: String
    orderCount: Int!
  }

  type BmsCustomerFavoriteCategory {
    category: String!
    qty: Int!
  }

  type BmsCustomerProducts {
    topPurchased: [BmsCustomerProductStat!]!
    recentlyPurchased: [BmsCustomerProductStat!]!
    frequentlyPurchased: [BmsCustomerProductStat!]!
    favoriteCategories: [BmsCustomerFavoriteCategory!]!
  }

  type BmsCustomerDraftOrder {
    id: ID!
    channel: String!
    createdAt: String
    totalAmount: Float!
    discountAmount: Float!
    couponCode: String
    items: [BmsCustomerOrderItem360!]!
  }

  type BmsCustomerNote360 {
    id: ID!
    conversationId: ID!
    author: String
    body: String!
    createdAt: String
  }

  type BmsCustomerCoupon360 {
    id: ID!
    walletId: ID
    code: String!
    type: String!
    value: Float!
    minOrderAmount: Float
    maxRedemptions: Int
    redemptionsCount: Int!
    perCustomerLimit: Int
    startsAt: String
    expiresAt: String
    active: Boolean!
    note: String
    available: Boolean!
    reason: String
    discountPreview: Float
    assigned: Boolean!
    assignedAt: String
    source: String
    state: String!
    reservedAt: String
    reservedOrderId: ID
    redeemedAt: String
    redeemedOrderId: ID
    expiredAt: String
    revokedAt: String
    remainingRedemptions: Int
    customerUsedCount: Int!
  }

  type BmsCustomer360 {
    customer: BmsCustomerProfile360
    identities: [BmsCustomerIdentity360!]!
    addresses: [BmsCustomerAddress360!]!
    stats: BmsCustomerStats!
    recentOrders: [BmsCustomerRecentOrder!]!
    products: BmsCustomerProducts!
    draftOrder: BmsCustomerDraftOrder
    notes: [BmsCustomerNote360!]!
    coupons: [BmsCustomerCoupon360!]!
  }

  type BmsCustomerTimelineEntry {
    type: String!   # CUSTOMER_REGISTERED | FIRST_PURCHASE | ORDER | SHIPMENT | REFUND | NOTE | AI_SUMMARY
    at: String!
    text: String!
    ref: String
  }

  type BmsCustomerInsights {
    summary: String!    # AI (หรือ template ถ้าไม่มี ANTHROPIC_API_KEY) — สรุปจากข้อมูลจริงเท่านั้น ห้ามเดา
    generatedAt: String
    cached: Boolean!
  }

  # ===== BMS Dashboard =====
  type BmsStatusCount { status: String!  count: Int! }
  type BmsTopProduct  { sku: String!  name: String!  qty: Int!  revenue: Float! }
  type BmsTopCustomer { id: ID!  name: String!  tags: [String!]!  spent: Float!  orders: Int! }
  type BmsDailySales  { day: String!  revenue: Float!  netRevenue: Float  orders: Int! }

  # ===== BMS reports (แยกส่วนจาก dashboard) =====
  type BmsChannelSales { channel: String!  revenue: Float!  orders: Int! }

  type BmsSalesSummary {
    from: String!
    to: String!
    revenue: Float!
    refundTotal: Float!
    netRevenue: Float!
    orderCount: Int!
    avgOrderValue: Float!
    byDay: [BmsDailySales!]!
    byStatus: [BmsStatusCount!]!
    byChannel: [BmsChannelSales!]!
  }

  type BmsInventorySummary {
    skuCount: Int!
    variantCount: Int!
    totalUnits: Int!
    reservedUnits: Int!
    availableUnits: Int!
    stockValue: Float!
    stockRetailValue: Float!
    stockCostValue: Float
    knownStockCostValue: Float!
    missingCostVariantCount: Int!
    lowStockCount: Int!
    outOfStockCount: Int!
  }

  type BmsReportBucket { key: String! count: Int! amount: Float! }
  type BmsReportBranch {
    locationId: ID!
    code: String!
    name: String!
    orders: Int!
    revenue: Float!
  }
  type BmsReportProductPerformance {
    sku: String!
    name: String!
    category: String
    qty: Int!
    revenue: Float!
    profit: Float
    marginPct: Float
    missingCost: Boolean!
  }
  type BmsReportProducts {
    activeSkuCount: Int!
    soldSkuCount: Int!
    unsoldSkuCount: Int!
    missingCostSkuCount: Int!
    top: [BmsReportProductPerformance!]!
    slow: [BmsReportProductPerformance!]!
  }
  type BmsProfitDay {
    day: String!
    revenue: Float!
    cost: Float
    knownCost: Float!
    profit: Float
    missingCostLineCount: Int!
  }
  type BmsProfitSummary {
    method: String!
    disclaimer: String!
    from: String!
    to: String!
    revenue: Float!
    cost: Float
    knownCost: Float!
    profit: Float
    marginPct: Float
    complete: Boolean!
    authoritative: Boolean!
    legacyCostLineCount: Int!
    missingCostLineCount: Int!
    missingCostSkuCount: Int!
    missingCostRevenue: Float!
    byDay: [BmsProfitDay!]!
  }
  type BmsPaymentReport {
    receivedAmount: Float!
    refundedAmount: Float!
    pendingAmount: Float!
    pendingCount: Int!
    byMethod: [BmsReportBucket!]!
    byStatus: [BmsReportBucket!]!
  }
  type BmsPurchaseReport {
    poCount: Int!
    orderedAmount: Float!
    openAmount: Float!
    openCount: Int!
    byStatus: [BmsReportBucket!]!
    bySupplier: [BmsReportBucket!]!
  }
  type BmsCustomerReport {
    totalCustomers: Int!
    newCustomers: Int!
    purchasingCustomers: Int!
    repeatCustomers: Int!
    repeatRate: Float!
    anonymousOrders: Int!
    identifiedRevenue: Float!
    avgRevenuePerCustomer: Float!
  }
  type BmsFulfillmentReport {
    shipmentCount: Int!
    deliveredCount: Int!
    inProgressCount: Int!
    exceptionCount: Int!
    avgDeliveryHours: Float!
    byStatus: [BmsReportBucket!]!
  }
  type BmsControlReport {
    discountAmount: Float!
    voidCount: Int!
    voidAmount: Float!
    noSaleCount: Int!
    cashIn: Float!
    cashOut: Float!
    absoluteCashVariance: Float!
    closedShiftCount: Int!
    wastageQty: Int!
    stockMovements: [BmsReportBucket!]!
  }
  type BmsLiabilityReport {
    loyaltyPoints: Int!
    loyaltyValue: Float!
    storeCreditAmount: Float!
    arOutstandingAmount: Float!
    arOverdueAmount: Float!
    balanceMismatchCount: Int!
  }
  type BmsPeriodComparison {
    previousFrom: String!
    previousTo: String!
    currentNetRevenue: Float!
    previousNetRevenue: Float!
    revenueChangePct: Float
    currentOrderCount: Int!
    previousOrderCount: Int!
    orderChangePct: Float
    currentProfit: Float
    previousProfit: Float
    profitChangePct: Float
  }
  type BmsReconciliationReport {
    paidOrderCount: Int!
    paidOrderAmount: Float!
    paymentReceivedAmount: Float!
    completedRefundAmount: Float!
    netPaymentAmount: Float!
    netOrderAmount: Float!
    paymentDifference: Float!
    taxDocumentCount: Int!
    taxDocumentAmount: Float!
    expectedCash: Float!
    countedCash: Float!
    cashDifference: Float!
    varianceShiftCount: Int!
    mismatchCount: Int!
  }
  type BmsInventoryAgingReport {
    stockedVariantCount: Int!
    missingCostVariantCount: Int!
    stockUnits: Int!
    knownCostValue: Float!
    age31To60Count: Int!
    age61To90Count: Int!
    age91To180Count: Int!
    age180PlusCount: Int!
    deadStockUnits: Int!
    deadStockValue: Float!
    estimatedDaysCover: Float
    method: String!
  }
  type BmsSupplierPerformance {
    supplier: String!
    poCount: Int!
    orderedAmount: Float!
    receivedAmount: Float!
    orderedQty: Int!
    receivedQty: Int!
    fillRate: Float!
    avgLeadDays: Float!
    openPoCount: Int!
  }
  type BmsDiscountPerformance {
    paidOrderCount: Int!
    discountedOrderCount: Int!
    beforeDiscountRevenue: Float!
    netRevenue: Float!
    discountAmount: Float!
    discountRate: Float!
    promotionLineCount: Int!
  }
  type BmsReportProfile {
    archetype: String
    group: String!
    moduleKeys: [String!]!
  }
  type BmsCatalogControlReport {
    activeVariantCount: Int!
    productsWithVariants: Int!
    multiVariantProductCount: Int!
    activePackCount: Int!
    productsWithPacks: Int!
    alternatePackCount: Int!
    stockedLotCount: Int!
    lotUnits: Int!
    expiredLotCount: Int!
    expiredUnits: Int!
    expiringLotCount: Int!
    expiringUnits: Int!
    lotsMissingExpiry: Int!
    serialTrackedSkuCount: Int!
    serialInStockCount: Int!
    serialSoldCount: Int!
    serialReturnedCount: Int!
  }
  type BmsRestaurantOperationsReport {
    checkCount: Int!
    paidCheckCount: Int!
    cancelledCheckCount: Int!
    guestCount: Int!
    avgTableMinutes: Float!
    kitchenTicketCount: Int!
    servedTicketCount: Int!
    cancelledTicketCount: Int!
    avgKitchenMinutes: Float!
    qrSubmissionCount: Int!
    qrAcceptedCount: Int!
    qrRejectedCount: Int!
  }
  type BmsPharmacyOperationsReport {
    policyCount: Int!
    approvedPolicyCount: Int!
    draftPolicyCount: Int!
    pendingReviewPolicyCount: Int!
    retiredPolicyCount: Int!
    missingPolicySkuCount: Int!
  }
  type BmsBoardGameOperationsReport {
    sessionCount: Int!
    paidSessionCount: Int!
    cancelledSessionCount: Int!
    guestCount: Int!
    avgPlayMinutes: Float!
    paidBillingGroupCount: Int!
    openBillingGroupCount: Int!
    settledAmount: Float!
    titleCount: Int!
    copyCount: Int!
    availableCopyCount: Int!
    attentionCopyCount: Int!
    checkedOutCopyCount: Int!
    activePassCount: Int!
    minutePassCount: Int!
    remainingPassMinutes: Int!
  }
  type BmsArchetypeReport {
    profile: BmsReportProfile!
    catalog: BmsCatalogControlReport!
    restaurant: BmsRestaurantOperationsReport
    pharmacy: BmsPharmacyOperationsReport
    boardGame: BmsBoardGameOperationsReport
  }
  type BmsManagementReport {
    from: String!
    to: String!
    locationId: ID
    archetype: BmsArchetypeReport!
    profit: BmsProfitSummary!
    comparison: BmsPeriodComparison!
    reconciliation: BmsReconciliationReport!
    inventoryAging: BmsInventoryAgingReport!
    supplierPerformance: [BmsSupplierPerformance!]!
    discountPerformance: BmsDiscountPerformance!
    customerSegments: [BmsReportBucket!]!
    branches: [BmsReportBranch!]!
    products: BmsReportProducts!
    payments: BmsPaymentReport!
    purchases: BmsPurchaseReport!
    customers: BmsCustomerReport!
    fulfillment: BmsFulfillmentReport!
    controls: BmsControlReport!
    liabilities: BmsLiabilityReport!
  }

  # ===== BMS AI Report & Document Generation (MVP core) =====
  input BmsGenerateReportInput {
    reportType: String!   # SALES / INVENTORY / PROFIT / PRODUCTS / PAYMENTS / PURCHASES / CUSTOMERS / OPERATIONS / SPECIALIZED / VAT_SALES / VAT_PURCHASE / STOCK_LEDGER
    dateFrom: String       # YYYY-MM-DD, ไม่ใช้กับ INVENTORY
    dateTo: String
    locationId: ID         # optional branch filter; tenant ownership is enforced server-side
    areaId: ID             # BOARD_GAME_ANALYTICS only; validated against the selected branch
    format: String!        # XLSX / CSV / PDF
    includeSummary: Boolean
  }

  type BmsGenerateReportResult {
    fileId: Int!
    fileUrl: String!
    reportType: String!
    format: String!
    summary: String
  }

  type BmsGeneratedReport {
    id: ID!
    reportType: String!
    format: String!
    params: JSON!
    fileId: Int
    fileUrl: String
    summary: String
    generatedBy: String
    createdAt: String!
  }

  type BmsEmailReportResult {
    fileId: Int!
    to: String!
    reportType: String!
    format: String!
  }

  type BmsDashboard {
    restrictedToBranches: Boolean!
    revenueTotal: Float!
    revenueToday: Float!
    orderCount: Int!
    lowStockCount: Int!
    customerCount: Int!
    ordersByStatus: [BmsStatusCount!]!
    topProducts: [BmsTopProduct!]!
    topCustomers: [BmsTopCustomer!]!
    salesDaily: [BmsDailySales!]!
    couponSummary: BmsCouponSummary   # null ถ้า role ไม่มี coupon.view (เช่น Sales) — ดู field resolver
  }

  # ส่วนลดที่แจกไปเดือนนี้ (ตัดที่ต้นเดือนปัจจุบัน) — permission coupon.view เท่านั้น
  # (margin-sensitive เหมือนหน้า /admin/coupons เอง ไม่ใช่ทุกคนที่มี report.view จะเห็นได้)
  type BmsTopCoupon {
    code: String!
    redemptions: Int!
    discount: Float!
    usages: [BmsCouponRedemption!]!
  }
  type BmsCouponSummary {
    discountThisMonth: Float!
    redemptionsThisMonth: Int!
    topCoupons: [BmsTopCoupon!]!
  }

  type BmsOperationalAlerts {
    packingOverdueCount: Int!
    slipPendingCount: Int!
    reservationExpiringCount: Int!
    chatWaitingCount: Int!
  }

  type BmsInventoryActionSummary {
    lowStockCount: Int!
    outOfStockCount: Int!
    stockoutWithin7DaysCount: Int!
    purchaseSuggestionCount: Int!
    totalSuggestedQty: Int!
    slowMovingCount: Int!
    deadStockCount: Int!
    expiringLotCount: Int!
    expiringUnits: Int!
    unallocatedDemandUnits: Int!
    unallocatedIncomingUnits: Int!
    windowDays: Int!
    coverageDays: Int!
    disclaimer: String!
  }

  type BmsInventoryActionLowStockItem {
    locationId: ID!
    locationName: String!
    sku: String!
    name: String!
    size: String!
    available: Int!
    reorderPoint: Int!
  }

  type BmsStockoutRiskItem {
    locationId: ID!
    locationName: String!
    sku: String!
    name: String!
    size: String!
    available: Int!
    avgPerDay: Float!
    daysToStockout: Float
    projectedStockoutDate: String
  }

  type BmsPurchaseSuggestionItem {
    locationId: ID!
    locationName: String!
    sku: String!
    name: String!
    size: String!
    available: Int!
    avgPerDay: Float!
    suggestedQty: Int!
    soldInWindow: Int!
    demandFeedback: Int!
    incomingQty: Int!
    trendPct: Float!
    safetyStock: Int!
    leadTimeDays: Int!
    classification: String!
    recommendedAction: String!
  }

  type BmsSlowMovingItem { locationId: ID! locationName: String! sku: String! name: String! size: String! available: Int! soldInWindow: Int! trendPct: Float! classification: String! recommendedAction: String! }
  type BmsExpiringLotItem { locationId: ID! locationName: String! sku: String! name: String! size: String! lotNo: String! expiryDate: String! qty: Int! daysToExpiry: Int! recommendedAction: String! }
  type BmsInventoryUnallocatedSignal { sku: String! size: String! qty: Int! }

  type BmsInventoryActionCenter {
    method: String!
    methodVersion: String!
    generatedAt: String!
    verifiedAt: String!
    dataQuality: JSON!
    summary: BmsInventoryActionSummary!
    lowStock: [BmsInventoryActionLowStockItem!]!
    stockoutRisk: [BmsStockoutRiskItem!]!
    purchaseSuggestions: [BmsPurchaseSuggestionItem!]!
    slowMoving: [BmsSlowMovingItem!]!
    expiringLots: [BmsExpiringLotItem!]!
    unallocatedDemand: [BmsInventoryUnallocatedSignal!]!
    unallocatedIncoming: [BmsInventoryUnallocatedSignal!]!
    totalCount: Int!
    truncated: Boolean!
    nextOffset: Int
  }

  type BmsInventoryAnomaly { code: String! severity: String! locationId: ID locationName: String sku: String size: String observedValue: Float expectedValue: Float threshold: String! evidence: JSON! detectedAt: String! deepLink: String! recommendedReview: String! }
  type BmsInventoryAnomalyResult { items: [BmsInventoryAnomaly!]! totalCount: Int! truncated: Boolean! verifiedAt: String! }
  type BmsInventoryForecastAccuracy { method: String! methodVersion: String! windowDays: Int! sampleCount: Int! mae: Float! wape: Float bias: Float! firstGeneratedAt: String lastEvaluatedAt: String disclaimer: String! }

  type BmsAction { id: ID! actionKey: String! category: String! priority: String! title: String! titleEn: String! evidence: JSON! expectedImpact: String! expectedImpactEn: String! confidence: Float! ownerId: ID ownerName: String dueAt: String deepLink: String! status: BmsActionStatus! statusReason: String measuredOutcome: JSON firstSeenAt: String! lastSeenAt: String! sourceType: String sourceId: ID sourceLocationId: ID sourceState: String resolutionState: String sourceFirstSeenAt: String sourceVerifiedAt: String }
  type BmsActionSourceOwner { id: ID! name: String }
  type BmsActionSourceWorkQueue { items: [BmsAction!]! totalCount: Int! pendingCount: Int! owners: [BmsActionSourceOwner!]! locations: [BmsLocation!]! }
  type BmsActionMetrics { days: Int! total: Int! accepted: Int! completed: Int! acceptanceRate: Float! completionRate: Float! avgTimeToActionMinutes: Float! measuredOutcomeCount: Int! }
  enum BmsRetentionStatus { NEW ACCEPTED CONTACTED CONVERTED DISMISSED EXPIRED }
  type BmsRetentionCase { id: ID! customerId: ID! customerName: String! cohort: String! status: BmsRetentionStatus! rfmSegment: String! recencyDays: Int! frequency: Int! monetary: Float! expectedReturnAt: String riskScore: Int! recommendedChannel: String recommendedMessageTh: String! recommendedMessageEn: String! recommendedOffer: String! recommendedProductSku: String reasonTh: String! reasonEn: String! contactedAt: String convertedAt: String convertedRevenue: Float }
  type BmsRetentionAnalytics { treatmentTotal: Int! holdoutTotal: Int! treatmentConverted: Int! holdoutConverted: Int! treatmentRate: Float! holdoutRate: Float! incrementalLift: Float! retentionRevenue: Float! }
  type BmsRetentionAudienceDecision { caseId: ID! customerId: ID! segment: String! riskScore: Int! eligible: Boolean! reason: String }
  type BmsRetentionCampaignAudience { periodKey: String! segments: [String!]! selectedSegments: [String!]! invalidTargetSegments: [String!]! selectedMembershipTierIds: [ID!]! invalidTargetMembershipTierIds: [ID!]! audienceFilter: JSON treatmentCount: Int! holdoutCount: Int! eligibleCount: Int! suppressedCount: Int! truncated: Boolean! decisions: [BmsRetentionAudienceDecision!]! }
  type BmsRetentionCampaign { id: ID! title: String! messageBody: String! periodKey: String! channel: String! status: String! version: Int! maxRecipients: Int! plannedBudgetMinor: String scheduledStartAt: String scheduledEndAt: String targetSegments: [String!]! targetMembershipTierIds: [ID!]! linkedCouponId: ID linkedPromotionIds: [ID!]! plannedChannels: [String!]! audienceFilter: JSON issueLinkedCoupon: Boolean createdBy: ID createdAt: String! approvedAt: String recipientCount: Int! queuedCount: Int! sentCount: Int! suppressedCount: Int! uncertainCount: Int! }
  type BmsRetentionCampaignRecipient { id: ID! caseId: ID! customerId: ID! status: String! suppressionReason: String providerMessageId: String attemptedAt: String sentAt: String couponIssueStatus: String }
  type BmsRetentionCampaignResult { status: String! campaignId: ID replayed: Boolean queued: Int providerAccepted: Boolean delivered: Boolean reason: String }
  type BmsRetentionBatchRecipientResult { recipientId: ID! status: String! providerAccepted: Boolean delivered: Boolean reason: String }
  type BmsRetentionBatchResult { status: String! results: [BmsRetentionBatchRecipientResult!]! }
  type BmsRetentionRecoveryResult { status: String! count: Int! }
  type BmsRetentionCampaignCohort { cohort: String! cases: Int! conversions: Int! gross: Float! knownPosRefunds: Float! knownCompletedRefunds: Float! returnedOrders: Int! netAfterKnownPosRefunds: Float! netAfterKnownCompletedRefunds: Float! }
  type BmsRetentionCampaignOutcome { cohorts: [BmsRetentionCampaignCohort!]! caveat: String! }
  enum BmsActionStatus { NEW ACCEPTED COMPLETED DISMISSED EXPIRED }
  enum BmsInventoryDemandKind { LOST_SALE RESTOCK_REQUEST }
  input BmsInventoryDemandInput { locationId: ID sku: String! size: String! kind: BmsInventoryDemandKind! qty: Int! note: String }
  input BmsInventoryPolicyInput { locationId: ID sku: String! size: String! safetyStockDays: Int! leadTimeDays: Int! }

  type BmsAiToolFailureRow {
    tool: String!
    outcome: String!
    count: Int!
  }

  type BmsAiFailureSummary {
    days: Int!
    totalToolCalls: Int!
    errorCalls: Int!
    handoffCount: Int!
    topFailingTools: [BmsAiToolFailureRow!]!
  }

  type BmsAiQualityDaily {
    day: String!
    totalTurns: Int!
    successCount: Int!
    handoffCount: Int!
    unresolvedCount: Int!
  }

  type BmsAiQualityMetrics {
    days: Int!
    totalTurns: Int!
    successCount: Int!
    clarificationCount: Int!
    handoffCount: Int!
    unresolvedCount: Int!
    successRate: Float!
    handoffRate: Float!
    unresolvedRate: Float!
    pendingReviews: Int!
    reviewedCount: Int!
    humanFailCount: Int!
    daily: [BmsAiQualityDaily!]!
  }

  type BmsAiQualityMessage {
    id: ID!
    direction: String!
    sender: String
    body: String!
    createdAt: String!
  }

  type BmsAiQualityCase {
    id: ID!
    conversationId: ID!
    messageId: ID!
    channel: String!
    conversationStatus: String!
    source: String!
    signalOutcome: String!
    reasonCodes: [String!]!
    severity: String!
    status: String!
    verdict: String
    category: String
    customerPreview: String!
    aiPreview: String!
    reviewerNote: String
    reviewerName: String
    reviewedAt: String
    createdAt: String!
    updatedAt: String!
  }

  type BmsAiQualityCaseDetail {
    id: ID!
    conversationId: ID!
    messageId: ID!
    channel: String!
    conversationStatus: String!
    source: String!
    signalOutcome: String!
    reasonCodes: [String!]!
    severity: String!
    status: String!
    verdict: String
    category: String
    customerPreview: String!
    aiPreview: String!
    reviewerNote: String
    reviewerName: String
    reviewedAt: String
    createdAt: String!
    updatedAt: String!
    messages: [BmsAiQualityMessage!]!
  }

  # ===== BMS audit log =====
  type BmsAuditEntry {
    id: ID!
    actor: String
    action: String!
    target: String
    meta: JSON
    created_at: String!
  }

  input BmsAuditTimelineFilter {
    actorUserId: ID
    q: String
    from: String
    to: String
    cursor: String
    limit: Int
  }

  type BmsAuditTimelineEvent {
    id: ID!
    source: String!
    actor: String
    actorUserId: ID
    action: String!
    target: String
    meta: JSON
    outcome: String
    created_at: String!
  }

  type BmsAuditTimelinePage {
    nodes: [BmsAuditTimelineEvent!]!
    nextCursor: String
  }

  enum BmsRevisionKind {
    products
    orders
    payments
    shipments
    purchase
    purchaseItems
    coupons
  }

  type BmsRevisionEntry {
    id: ID!
    tenant_id: ID!
    editor_id: ID
    editorLabel: String
    revision_id: ID
    kind: BmsRevisionKind!
    kindLabel: String!
    entityId: ID!
    snapshot: JSON!
    created_at: String!
  }

  type BmsRevisionDiff {
    path: String!
    before: JSON
    after: JSON
  }

  type BmsRevisionComparison {
    kind: BmsRevisionKind!
    kindLabel: String!
    fromRevisionId: ID!
    toRevisionId: ID!
    fromSnapshot: JSON!
    toSnapshot: JSON!
    diff: [BmsRevisionDiff!]!
  }

  # ===== BMS RBAC =====
  type BmsRolePermissions {
    id: ID!
    name: String!
    is_super: Boolean!
    permissions: [String!]!
  }

  # ===== BMS SaaS: plans / billing / signup =====
  type BmsPlan {
    feature_keys: [String!]!
    "Included in the plan but not delivered by this deployment yet; do not advertise these as working."
    unavailable_feature_keys: [String!]
    code: String!  name: String!  price_monthly: Float! price_yearly: Float!
    max_products: Int!  max_channels: Int!  max_orders_month: Int!  max_users: Int!
    max_branches: Int! max_devices: Int!
    max_ai_messages_month: Int!
    ai_credits_monthly: Int!
    ai_credits_next_monthly: Int
    ai_credits_change_at: String
  }
  type BmsUsage { products: Int!  channels: Int!  orders_month: Int!  users: Int! }
  type BmsFeatureAccess {
    feature: String!
    minimumPlan: String!
    allowed: Boolean!
    source: String!
    "False while this deployment does not deliver the feature yet. The entitlement itself is unchanged."
    available: Boolean!
  }
  type BmsBilling {
    plan: BmsPlan!
    usage: BmsUsage!
    plans: [BmsPlan!]!
  }
  type BmsCapacity { resource: String! used: Int! limit: Int! source: String! canAdd: Boolean! }
  type BmsEntitlements { plan: BmsPlan! capacities: [BmsCapacity!]! features: [BmsFeatureAccess!]! }
  type BmsPackageCohort { kind: String! shops: Int! converted: Int! conversionRate: Float }
  type BmsPackageCost { tenantId: ID! source: String! providerCalls: Int! unpricedProviderCalls: Int! knownCostUsd: Float }
  type BmsPackageMetrics { available: Boolean! from: String! to: String! untrackedTenants: Int cohorts: [BmsPackageCohort!]! costs: [BmsPackageCost!]! }
  type BmsSignupResult { status: String!  tenantId: ID  slug: String  token: String  user: User }
  type BmsVerifyShopSignupResult { status: String!  tenantId: ID  slug: String }

  enum SocialAuthSurface { PUBLIC_LOGIN ADMIN_LOGIN SHOP_SIGNUP }
  type SocialAuthAvailability { google: Boolean! facebook: Boolean! }
  type BmsSocialAuthSetting {
    provider: String!
    configReady: Boolean!
    configIssues: [String!]!
    publicLoginEnabled: Boolean!
    adminLoginEnabled: Boolean!
    shopSignupEnabled: Boolean!
    publicLoginAvailable: Boolean!
    adminLoginAvailable: Boolean!
    shopSignupAvailable: Boolean!
    updatedAt: String!
  }
  input BmsSocialAuthSettingInput {
    provider: String!
    surface: SocialAuthSurface!
    enabled: Boolean!
  }

  # ===== BMS current-user profile (admin ที่ล็อกอินอยู่) =====
  type BmsMeTenant { id: ID!  name: String!  slug: String!  plan: String! }
  enum BmsServerDeployment { CLOUD RETAIL_LOCAL }
  type BmsServerAbout {
    builtAt: String
    deployment: BmsServerDeployment!
    databaseOk: Boolean!
  }

  type BmsMe {
    id: ID!  name: String  username: String  email: String  phone: String  avatar: String
    role: String!  language: String  gender: String   # 'male' | 'female' | null (ไม่ระบุ)
    themePreference: String!
    is_platform_admin: Boolean!
    is_available: Boolean!
    created_at: String
    tenant: BmsMeTenant
    permissions: [String!]!
  }

  # ===== BMS platform admin (เจ้าของแพลตฟอร์ม — ข้ามร้าน) =====
  type BmsTenantRow {
    id: ID!  name: String!  slug: String!  plan: String!  active: Boolean!
    businessArchetype: String
    created_at: String!
    users: Int!  products: Int!  orders: Int!  revenue: Float!
  }
  type BmsActingTenant { id: ID!  name: String!  slug: String! }

  # ===== BMS channels / settings =====
  type BmsTenantInfo { id: ID!  name: String!  slug: String! }

  type BmsChannelConfig {
    channel: String!
    active: Boolean!
    has_token: Boolean!
    has_secret: Boolean!
    access_token_masked: String
    channel_secret_masked: String
    webhook_verify_token_masked: String
    has_verify_token: Boolean!
    external_account_id: String
  }

  type BmsChannelHealth {
    channel: String!
    active: Boolean!
    status: String!            # connected / token_expired / webhook_failed / rate_limited / no_events / send_failed
    status_detail: String
    last_error_at: String
    last_inbound_event_at: String
    last_outbound_success_at: String
    last_checked_at: String
  }
  type BmsMessengerProfile {
    greeting: String!
    starterPayloads: [String!]!
    status: String!
    publishedAt: String
    lastError: String
  }
  input BmsMessengerProfileInput {
    greeting: String!
    starterPayloads: [String!]!
  }

  type BmsTestChannelResult { ok: Boolean!  message: String! }

  # ===== BMS Report Subscriptions (สรุปยอดขายรายวัน/สัปดาห์/เดือน — email/Slack/LINE) =====
  type BmsReportSubscription {
    tenantId: ID!
    frequency: String!        # DAILY / WEEKLY / MONTHLY
    sendHour: Int!            # 0-23 (Asia/Bangkok)
    sendWeekday: Int          # 0-6 (0=อาทิตย์) — ใช้เฉพาะ WEEKLY
    sendDayOfMonth: Int       # 1-28 — ใช้เฉพาะ MONTHLY
    emailEnabled: Boolean!
    recipientEmail: String
    slackEnabled: Boolean!
    hasSlackWebhook: Boolean!
    lineEnabled: Boolean!
    lineUserId: String
    enabled: Boolean!
    platformAllowed: Boolean!
    lastSentAt: String
    lastStatus: String        # SUCCESS / PARTIAL / FAILED
    lastPeriodKey: String
  }

  type BmsReportSubscriptionOverview {
    tenantId: ID!
    tenantName: String!
    tenantSlug: String!
    frequency: String!
    sendHour: Int!
    sendWeekday: Int
    sendDayOfMonth: Int
    emailEnabled: Boolean!
    recipientEmail: String
    slackEnabled: Boolean!
    hasSlackWebhook: Boolean!
    lineEnabled: Boolean!
    lineUserId: String
    enabled: Boolean!
    lastSentAt: String
    lastStatus: String
    lastPeriodKey: String
  }

  type BmsReportDelivery {
    id: ID!
    frequency: String!
    periodKey: String!
    periodStart: String!
    periodEnd: String!
    channel: String!           # EMAIL / SLACK / LINE
    status: String!            # SUCCESS / FAILED
    error: String
    payloadSnapshot: JSON      # snapshot ของสิ่งที่ส่งจริง — EMAIL:{subject,html} SLACK:{payload} LINE:{text}
    createdAt: String!
  }

  type BmsReportChannelResult { channel: String!  ok: Boolean!  error: String }
  type BmsSendReportResult { overallStatus: String!  results: [BmsReportChannelResult!]! }

  # ===== BMS Follow-up Automation (MVP core) =====
  type BmsFollowupRule {
    id: ID!
    tenantId: ID!
    intent: String!         # ASK_PRICE / PRODUCT_INFORMATION / ORDER / BOOKING / SUPPORT /
                             # COMPLAINT / PAYMENT / DELIVERY / GENERAL_QUESTION / OTHER
    enabled: Boolean!
    priority: Int!
    delayMinutes: Int!
    maxRetry: Int!
    stopConditions: [String!]!   # เก็บไว้สำหรับ workflow engine ในอนาคต — scheduler ยังไม่อ่านค่านี้
    messageGoal: String!         # CLOSE_SALE / COLLECT_MISSING_INFO / CONTINUE_CONVERSATION / CONFIRM_BOOKING /
                                  # CUSTOMER_SATISFACTION / PAYMENT_REMINDER / RECOVER_ABANDONED_CART / SUPPORT_FOLLOWUP
    businessHoursOnly: Boolean!
    template: String
    createdAt: String!
    updatedAt: String!
  }

  input BmsFollowupRuleInput {
    id: ID
    intent: String!
    enabled: Boolean
    priority: Int
    delayMinutes: Int!
    maxRetry: Int
    stopConditions: [String!]
    messageGoal: String!
    businessHoursOnly: Boolean
    template: String
  }

  type BmsFollowupJob {
    id: ID!
    status: String!          # PENDING / SENT / STOPPED / FAILED
    nextRunAt: String!
    retryCount: Int!
    lastResult: String
    conversationId: ID!
    ruleId: ID!
    intent: String!
    messageGoal: String!
    priority: Int!
    maxRetry: Int!
    businessHoursOnly: Boolean!
    customerName: String
    lastMessageAt: String
    idleMinutes: Int
    customerLifetimeValue: Float
    totalOrders: Int!
    score: Int!
    scoreLabel: String!      # HOT / WARM / COOL
    scoreReasons: [String!]!
    createdAt: String!
    updatedAt: String!
  }

  type BmsFollowupHistoryEntry {
    id: ID!
    jobId: ID
    conversationId: ID!
    ruleId: ID
    outcome: String!         # SENT / SKIPPED / FAILED
    reason: String
    messageBody: String
    goal: String
    createdAt: String!
  }

  type BmsFollowupAnalyticsBucket {
    key: String!
    sent: Int!
    replied: Int!
    ordered: Int!
    failed: Int!
    skipped: Int!
  }

  type BmsFollowupAnalyticsDaily {
    day: String!
    sent: Int!
    replied: Int!
    ordered: Int!
    failed: Int!
    skipped: Int!
  }

  type BmsFollowupAnalytics {
    windowDays: Int!
    activeJobs: Int!
    pendingJobs: Int!
    sentJobs: Int!
    stoppedJobs: Int!
    failedJobs: Int!
    totalHistory: Int!
    sentHistory: Int!
    skippedHistory: Int!
    failedHistory: Int!
    repliedAfterFollowup: Int!
    orderedAfterFollowup: Int!
    replyRate: Float!
    orderRate: Float!
    avgRetryCount: Float!
    avgIdleMinutesAtSend: Float
    byGoal: [BmsFollowupAnalyticsBucket!]!
    byIntent: [BmsFollowupAnalyticsBucket!]!
    daily: [BmsFollowupAnalyticsDaily!]!
  }

  type BmsFollowupRunResult { scanned: Int!  sent: Int!  skipped: Int!  failed: Int! }

  type BmsSeedPharmacyQueueDemoResult {
    createdCount: Int!
    assessmentId: ID
    assessmentIds: [ID!]!
  }

  # ===== AI Pharmacy Intake Assistant =====
  # AI never writes status — see lib/bms/pharmacy/assessments.ts. Approve/
  # reject/refer additionally require users.is_licensed_pharmacist, checked
  # server-side regardless of role/permission.

  """
  หลักฐานทางคลินิกของเคส (9.25) — ไม่มี fileId โดยตั้งใจ
  รูปใบสั่งยาดูได้ทาง fileUrl เท่านั้น ซึ่งเป็น route ที่ตรวจสิทธิ์
  """
  type BmsPharmacyClinicalEvidence {
    id: ID!
    assessmentId: ID!
    kind: String!
    textValue: String
    fileName: String
    fileMimetype: String
    fileSize: Int
    fileUrl: String
    source: String!
    createdBy: ID
    createdByName: String
    createdAt: String!
  }

  type BmsPharmacyAssessment {
    id: ID!
    tenantId: ID!
    customerId: ID
    channelId: String
    conversationId: ID
    protocolId: ID
    patientRelationship: String!   # SELF / CHILD / PARENT / OTHER
    consentStatus: String!         # PENDING / GRANTED / REVOKED
    consentAt: String
    consentVersion: String
    status: String!                # DRAFT / COLLECTING_INFORMATION / WAITING_FOR_PHARMACIST /
                                    # PHARMACIST_REVIEWING / NEED_MORE_INFORMATION / APPROVED /
                                    # REJECTED / REFER_TO_DOCTOR / EMERGENCY_REFERRAL / CLOSED
    needsManualIntake: Boolean!
    riskLevel: String!             # LOW / MODERATE / HIGH / EMERGENCY / UNKNOWN
    assignedPharmacistId: ID
    approvedBy: ID
    approvedAt: String
    decisionReason: String
    patientDob: String
    patientAgeYears: Int
    biologicalSex: String!         # MALE / FEMALE / UNKNOWN
    weightKg: Float
    heightCm: Float
    pregnancyStatus: String!       # YES / NO / UNKNOWN / NOT_APPLICABLE
    breastfeedingStatus: String!   # YES / NO / UNKNOWN / NOT_APPLICABLE
    complaint: JSON!
    medicalInfo: JSON!
    currentQuestionKey: String
    missingFields: [String!]!
    conflictingFields: [String!]!
    anomalies: JSON!
    completenessStatus: String!
    detectedRedFlags: JSON!
    customerConfirmationStatus: String!   # NOT_REQUESTED / PENDING / CONFIRMED
    customerConfirmationSummary: JSON!
    customerConfirmedAt: String
    outOfScopeReason: String
    escalationReason: String
    rawMessages: JSON!
    structuredAnswers: JSON!
    aiSummary: String
    aiSummaryVersion: Int!
    aiPromptVersion: String
    aiModelVersion: String
    pharmacistEdits: JSON!
    pharmacistDecisionNotes: String
    medicationSuggestions: JSON! # pharmacist-only — never sent to the customer, see README
    checkoutOrderDraft: JSON
    version: Int!
    expiresAt: String
    closedAt: String
    createdAt: String!
    updatedAt: String!
  }

  type BmsPharmacyConversationHistoryMessage {
    id: ID!
    direction: String!
    body: String!
    sender: String
    createdAt: String!
    status: String
  }

  type BmsPharmacyConversationHistory {
    conversationId: ID!
    channel: String!
    customerName: String
    customerRef: String
    status: String!
    messages: [BmsPharmacyConversationHistoryMessage!]!
  }

  type BmsPharmacyAssessmentEvent {
    id: ID!
    assessmentId: ID!
    actor: String!
    action: String!
    previousState: String
    nextState: String
    meta: JSON!
    createdAt: String!
  }

  type BmsPharmacyCatalogVariant {
    size: String!
    available: Int!
  }

  type BmsPharmacyCatalogItem {
    sku: String!
    name: String!
    price: Float!
    category: String
    brand: String
    availableTotal: Int!
    productType: String!
    salePolicy: String!
    policyStatus: String!
    variants: [BmsPharmacyCatalogVariant!]!
  }

  type BmsPharmacyProtocol {
    id: ID!
    tenantId: ID!
    protocolKey: String!
    name: String!
    version: Int!
    supportedSymptomGroup: String!
    displayLabel: String!
    triggerTerms: [String!]!
    requiredFields: JSON!
    conditionalQuestions: JSON!
    redFlagRules: JSON!
    completionRules: JSON!
    escalationRules: JSON!
    status: String!            # DRAFT / PENDING_REVIEW / APPROVED / RETIRED
    clinicallyApproved: Boolean!
    enabled: Boolean!
    platformAllowed: Boolean!  # protocol key is present in the server-side PHARMACY_PROTOCOLS_ENABLED allowlist
    reviewedBy: ID
    reviewedAt: String
    createdAt: String!
    updatedAt: String!
  }

  type BmsPharmacyGuidanceTemplate {
    id: ID!
    code: String!
    locale: String!
    body: String!
    status: String!
    version: Int!
    approvedBy: ID
    approvedByName: String
    approvedAt: String
    approvedLicenseNo: String
    updatedAt: String!
    warnings: [String!]!
  }

  type BmsPharmacyGuidanceDefault {
    code: String!
    locale: String!
    body: String!
    warnings: [String!]!
  }
  type BmsPharmacyGuidanceEditorContext {
    licensedPharmacist: Boolean!
    shopPhone: String
    businessHours: String
    shopAddress: String
  }

  type BmsPharmacyProductPolicy {
    id: ID!
    tenantId: ID!
    productSku: String!
    productName: String!
    productType: String!
    regulatoryFramework: String!
    regulatoryClass: String!
    regulatoryEvidenceSource: String!
    regulatoryEvidenceRef: String
    salePolicy: String!
    registrationNo: String
    maxQuantity: Int
    safetyRuleKey: String
    status: String!
    reviewedBy: ID
    reviewedAt: String
    createdAt: String!
    updatedAt: String!
    masterDrugCode: String
    masterDrugId: ID
    masterDrugVersion: Int
    masterDrugSuggestionSnapshot: JSON
    masterDrugSuggestionAppliedAt: String
    masterDrugSuggestionAppliedBy: ID
    suggestedMasterDrug: BmsPharmacyMasterDrugSuggestion
  }

  type BmsPharmacyMasterDrugSuggestion {
    code: String!
    genericName: String!
    dosageForm: String!
    strength: String!
    regulatoryClass: String!
    suggestedSalePolicy: String!
    suggestedQuantityLimit: Int
    reviewedByPharmacist: Boolean!
    reviewedByPharmacistName: String
    reviewedAt: String
    version: Int!
  }

  type BmsPharmacyProductPolicyPage {
    items: [BmsPharmacyProductPolicy!]!
    total: Int!
    limit: Int!
    offset: Int!
  }

  input BmsPharmacyProductPolicyInput {
    productSku: String!
    productType: String!
    regulatoryFramework: String!
    regulatoryClass: String!
    regulatoryEvidenceSource: String!
    regulatoryEvidenceRef: String
    salePolicy: String!
    registrationNo: String
    maxQuantity: Int
    safetyRuleKey: String
  }

  type BmsPharmacyLicenseUser {
    id: ID!
    name: String!
    email: String
    isLicensedPharmacist: Boolean!
    pharmacistLicenseNo: String
  }

  input BmsPharmacyProtocolInput {
    id: ID
    protocolKey: String!
    name: String!
    version: Int
    supportedSymptomGroup: String!
    displayLabel: String!
    triggerTerms: [String!]!
    requiredFields: JSON!
    conditionalQuestions: JSON!
    redFlagRules: JSON!
    completionRules: JSON!
    escalationRules: JSON!
  }

  type BmsMailLogEntry {
    id: ID!
    tenantId: ID
    tenantName: String    # null = อีเมลระดับระบบ ไม่ผูกร้าน (test/auth ของ user เดิม/support ticket)
    category: String!     # digest / order / auth / support / test / other
    provider: String!     # sendgrid / gmail / smtp
    toEmail: String!
    fromEmail: String
    subject: String
    status: String!       # success / error
    messageId: String
    statusCode: Int
    error: String
    html: String
    textBody: String
    triggeredBy: String
    createdAt: String!
  }

  type BmsMailLogPage {
    items: [BmsMailLogEntry!]!
    total: Int!
  }

  type BmsMailLogStats {
    total: Int!
    success: Int!
    error: Int!
    topErrorProvider: String
  }

  input BmsUpsertReportSubscriptionInput {
    frequency: String
    sendHour: Int
    sendWeekday: Int
    sendDayOfMonth: Int
    emailEnabled: Boolean
    recipientEmail: String
    slackEnabled: Boolean
    slackWebhookUrl: String
    lineEnabled: Boolean
    lineUserId: String
    enabled: Boolean
  }

  # ===== BMS AI config (BYOK ต่อร้าน + shared-key quota) =====
  type BmsAiConfig {
    has_key: Boolean!
    api_key_masked: String
    model: String
    provider: String!
  }
  enum BmsAiBillingMode { PLAN_POINTS LOCAL_OWN_KEY LOCAL_UNCONFIGURED }
  type BmsAiUsage {
    billingMode: BmsAiBillingMode!
    connectionProvider: String
    connectionModel: String
    tenantId: ID!
    yearMonth: String!
    resetsAt: String!
    creditStatus: BmsAiLimitStatus!
    sharedBudgetStatus: BmsAiLimitStatus!
    sharedBudgetRequiredUsd: Float!
    count: Int!  limit: Int!  remaining: Int!  unlimited: Boolean!
    planCode: String!  planName: String!
    requestCount: Int!
    sharedRequests: Int!
    byokRequests: Int!
    blockedRequests: Int!
    grantedCredits: Int!
    bonusCredits: Int!
    adjustedCredits: Int!
    billableCredits: Int!
    providerCalls: Int!
    actualCostUsd: Float!
    unpricedProviderCalls: Int!
    estimatedCost: Float!
    # โทเคนรวมของเดือนนี้ — ไม่ใช่หน่วยของ limit (โควตานับเป็นจำนวนครั้ง 1 credit ต่อ 1 request)
    inputTokens: Float!
    outputTokens: Float!
    sharedBudgetLimitUsd: Float!
    sharedBudgetSpentUsd: Float!
    sharedBudgetReservedUsd: Float!
    sharedBudgetRemainingUsd: Float!
    sharedBudgetUnaccountedCalls: Int!
    sharedBudgetBlocked: Boolean!
  }
  enum BmsAiLimitStatus { NORMAL WARNING_80 WARNING_90 PAUSED_CREDITS PAUSED_BUDGET PAUSED_UNPRICED }
  type BmsAiLimitInbox { unreadCount: Int! items: [BmsAiLimitNotification!]! }
  type BmsAiLimitNotification {
    id: ID!
    dimension: String!
    level: String!
    yearMonth: String!
    isRead: Boolean!
    createdAt: String!
  }
  type BmsAiCreditLedgerEntry {
    id: ID!
    yearMonth: String!
    entryType: String!
    amount: Int!
    balanceAfter: Int!
    referenceType: String
    referenceId: String
    note: String
    createdAt: String!
  }
  type BmsAiUsageBreakdown {
    feature: String!
    requests: Int!
    billableCredits: Int!
    creditsUsed: Int!
    providerCalls: Int!
    unpricedProviderCalls: Int!
    actualCostUsd: Float!
    estimatedCost: Float!
    inputTokens: Float!
    outputTokens: Float!
  }
  type BmsAiUsageEvent {
    id: ID!
    source: String!
    surface: String!
    feature: String!
    channel: String
    provider: String!
    model: String
    status: String!
    billableCredits: Int!
    creditsUsed: Int!
    inputTokens: Int
    outputTokens: Int
    providerCalls: Int!
    unpricedProviderCalls: Int!
    actualCostUsd: Float
    estimatedCost: Float!
    routingReason: String
    configuredProvider: String
    effectiveProvider: String
    fallbackFrom: String
    sensitive: Boolean!
    createdAt: String!
    completedAt: String
  }
  type BmsAiRequestHistory {
    id: ID!
    tenantId: ID!
    actorUserId: ID
    actor: String
    surface: String!
    feature: String!
    channel: String
    requestText: String!
    replyText: String
    requestCapture: String!
    replyCapture: String!
    completeness: String!
    status: String!
    tools: JSON!
    proposalState: String
    generatedFileId: Int
    sourceConversationId: String
    sourceMessageId: String
    createdAt: String!
    completedAt: String
    points: Int!
    providerCalls: Int!
    unpricedCalls: Int!
    inputTokens: Float
    outputTokens: Float
    costUsd: Float
    usageEvents: JSON!
    creditLedger: JSON
    toolAndBusinessAudits: JSON
  }
  type BmsTestAiKeyResult { ok: Boolean!  message: String! }

  # ===== BMS AI Provider Health (platform-wide, ไม่ผูก tenant — ดู docs/local-notes-archive.md § AI Provider Health) =====
  type BmsAiProviderHealth {
    provider: String!          # anthropic / deepseek / qwen
    purpose: String!           # chat / ocr
    status: String!            # connected / stale (derived) / token_expired / rate_limited / send_failed / unconfigured
    status_detail: String
    last_error_at: String
    last_success_at: String
    last_checked_at: String
  }

  # Dev SQL Console (platform admin only) — ดู docs/AI Context Strategy for Multi-Tenant Shops.md
  # และ lib/bms/sqlConsole.ts: read-only ใช้ได้ทุก env, write-mode ปิดใน production เสมอ
  type BmsSqlResult {
    ok: Boolean!
    columns: [String!]!
    rows: JSON!
    rowCount: Int!
    durationMs: Int!
    error: String
  }

  type BmsJsConsoleLog {
    level: String!
    text: String!
  }
  type BmsJsConsoleResult {
    ok: Boolean!
    logs: [BmsJsConsoleLog!]!
    result: String
    durationMs: Int!
    error: String
  }

  type BmsTestEmailResult {
    ok: Boolean!
    message: String!
    sent: Int!
    details: [String!]!
  }

  type BmsInboxDiagnosticEventResult {
    ok: Boolean!
    message: String!
    channel: String!
    conversationId: ID!
    kind: String!
    occurredAt: String!
  }

  input RegisterPushTokenInput {
    platform: String! # 'android'
    fcmToken: String!
    deviceId: String
    appVersion: String
    locale: String
  }

  input TelNumberInput {
    id: ID
    tel: String!
    mode: String # "new" | "edited" | "deleted"
  }
  input SellerAccountInput {
    id: ID
    bank_id: String!
    bank_name: String!
    seller_account: String
    mode: String
  }

  input PostInput {
    # new fields
    first_last_name: String
    id_card: String
    title: String
    transfer_amount: Float
    transfer_date: String   # ISO string
    website: String
    province_id: ID
    detail: String

    # arrays
    tel_numbers: [TelNumberInput!]
    seller_accounts: [SellerAccountInput!]
    status: PostStatus!

    auto_publish: Boolean
  }

  input MyProfileInput {
    name: String
    avatar: String
    phone: String
  }

  input RegisterInput {
    username: String!
    email: String!
    phone: String
    password: String!
    agree: Boolean
  }

  type Image {
    id: ID!
    url: String!
  }

  type ToggleBookmarkResult {
    status: Boolean!
    isBookmarked: Boolean!
    executionTime: String
  }

  input MeInput {
    name: String
    email: String
    phone: String
    username: String
    language: String
    gender: String
    themePreference: String
    notifications_enabled: Boolean
  }

  enum ContactSpamProtectionMode {
    OFF
    PROMPT
    AUTO
  }

  enum ContactSpamMarkSource {
    MANUAL
    SUGGESTED
    AUTO
  }

  type ContactSpamProtectionSettings {
    user_id: ID!
    mode: ContactSpamProtectionMode!
    risk_threshold: Int!
    sync_enabled: Boolean!
    auto_mark_enabled: Boolean!
    updated_at: String!
  }

  type ContactSpamMark {
    user_id: ID!
    action: String!
    phone_normalized: String!
    contact_name: String
    source: ContactSpamMarkSource
    active: Boolean!
    updated_at: String!
  }

  input ContactSpamProtectionSettingsInput {
    mode: ContactSpamProtectionMode!
    risk_threshold: Int!
    sync_enabled: Boolean!
    auto_mark_enabled: Boolean!
  }

  
  enum ScamPhoneReportCategory {
    SPAM
    SCAM
    SALES
    HARASS
    OTHER
  }

  type ScamPhone {
    phone: String!
    report_count: Int!
    last_report_at: String
    risk_level: Int!
    tags: [String!]!
    updated_at: String!
    is_deleted: Boolean!
    post_ids: [String!]!
    ctx: JSON
  }

  input ReportScamPhoneInput {
    phone: String!
    note: String
    local_blocked: Boolean!
    client_id: String!
    device_model: String
    os_version: String
    app_version: String
    category: ScamPhoneReportCategory
  }






  type BasicResponse {
    ok: Boolean!
    message: String!
  }

  input SupportTicketInput {
    name: String!
    email: String!
    phone: String
    topic: String!
    subject: String!
    message: String!
    ref: String
    pageUrl: String
    userAgent: String
  }

  type SupportTicketPayload {
    ok: Boolean!
    message: String
    ticketId: String
  }

  type BmsSupportTicket {
    id: ID!
    ticketId: String!
    name: String
    email: String!
    phone: String
    topic: String!
    subject: String!
    message: String!
    ref: String
    pageUrl: String
    userAgent: String
    ip: String
    status: String!
    createdAt: String!
    updatedAt: String
    closedAt: String
    diagnosticBundleId: ID
    comments: [BmsSupportTicketComment!]!
  }

  type BmsSupportTicketPage {
    items: [BmsSupportTicket!]!
    total: Int!
  }

  type BmsSupportTicketComment {
    id: ID!
    authorId: ID
    authorEmail: String
    fromStatus: String
    toStatus: String
    body: String!
    createdAt: String!
  }

  input BmsUpdateSupportTicketInput {
    id: ID!
    status: String
    comment: String
  }

  input UploadDiagnosticsInput {
    userId: ID
    platform: String!
    appVersion: String
    buildNumber: String
    packageName: String
    deviceModel: String
    osVersion: String
    exportedAt: String!
    diagnosticsJson: String!
    callCheckLogsJson: String
  }

  type UploadDiagnosticsPayload {
    success: Boolean!
    message: String
    uploadId: ID
  }

  input ReportScamBankAccountInput {
    bank_name: String!
    account: String!
    note: String
    client_id: String!
    device_model: String
    os_version: String
    app_version: String
  }

  type ScamBankAccount {
    account: String!
    bank_name: String!
    report_count: Int!
    last_report_at: String
    risk_level: Int!
    tags: [String!]
    updated_at: String!
    is_deleted: Boolean!
    post_ids: [ID!]
    ctx: JSON
  }

   input UnblockScamPhoneInput {
    phone: String!
    client_id: String!
    device_model: String
    os_version: String
    app_version: String
  }


   input UnreportScamBankAccountInput {
    bank_name: String!
    account: String!
    client_id: String!
    device_model: String
    os_version: String
    app_version: String
    reason: String
  }

  # ===== BMS store profile (ข้อมูลร้าน + ค่าส่ง) =====
  type BmsPaymentAccount {
    type: String!
    bankCode: String
    bankName: String
    accountName: String
    accountNo: String
    promptpayId: String
    qrPayload: String
    note: String
  }
  input BmsPaymentAccountInput {
    type: String!
    bankCode: String
    bankName: String
    accountName: String
    accountNo: String
    promptpayId: String
    qrPayload: String
    note: String
  }
  type BmsEmergencyFacility {
    id: ID!
    locationId: ID
    name: String!
    emergencyPhone: String!
    address: String
    mapUrl: String
    has24hEmergency: Boolean!
    distanceKm: Float
    sortOrder: Int!
    active: Boolean!
  }
  input BmsEmergencyFacilityInput {
    id: ID
    locationId: ID
    name: String!
    emergencyPhone: String!
    address: String
    mapUrl: String
    has24hEmergency: Boolean!
    distanceKm: Float
    sortOrder: Int!
  }
  type BmsStoreProfile {
    businessArchetype: String
    businessArchetypeLocked: Boolean!
    vatRegistered: Boolean!
    businessType: String
    aiLanguage: String!
    aiOrderingStyle: String!
    aiRequiredFields: [String!]!
    aiInterpretShortReplies: Boolean!
    aiHandoffAfterFailedTurns: Int!
    receiptLanguageMode: String!
    about: String
    address: String
    provinceCode: String
    districtCode: String
    subdistrictCode: String
    province: String
    district: String
    subdistrict: String
    postcode: String
    phone: String
    contactEmail: String
    website: String
    logoUrl: String
    customerDisplayBackgroundUrl: String
    customerDisplayPromoSlides: [String!]!
    customerDisplayPromoIntervalSeconds: Int!
    taxId: String
    timezone: String
    country: String
    currency: String
    businessHours: String
    restaurantOrderHours: JSON!
    restaurantOrdersPaused: Boolean!
    restaurantMerchantAbsorbLimit: Float!
    shippingPolicy: String
    returnPolicy: String
    paymentAccounts: [BmsPaymentAccount!]!
    shippingFlatRate: Float
    shippingFreeThreshold: Float
    shippingEstDaysMin: Int
    shippingEstDaysMax: Int
    enabledCarriers: [BmsCarrier!]!   # ขนส่งที่ร้านใช้จริง (ว่าง = ไม่ให้ลูกค้าเลือก) (7.46)
    shippingMode: String!             # flat | zone | carrier (7.47)
    shippingOriginProvince: String
    shippingOriginPostcode: String
    shippingZoneRates: [BmsShippingZoneRate!]!
    shippingWeightTiers: [BmsShippingWeightTier!]!
    emailThemeColor: String   # #RRGGBB — สีแบรนด์ในอีเมลแจ้งสถานะออร์เดอร์ (7.20)
    storefrontThemeColor: String # #RRGGBB — สีแบรนด์บนหน้าร้านสาธารณะ (10.173)
    emailFooterText: String   # ข้อความท้ายอีเมลแจ้งสถานะออร์เดอร์ (ไม่บังคับ)
    barcodeMasterContributionEnabled: Boolean!
  }
  type BmsOnboardingProgress {
    completed: [String!]!
    skipped: [String!]!
    dismissedAt: String
    lastSeenAt: String
  }
  type BmsBusinessModules {
    """false = the shop never chose, so nothing is hidden."""
    configured: Boolean!
    selected: [String!]!
    """Modules that already hold data. They stay visible whatever is selected."""
    inUse: [String!]!
    """null while not configured."""
    effective: [String!]
    """10.179 is available when its migration is installed."""
    accessAvailable: Boolean!
    """true only after an Administrator explicitly enrolls this tenant."""
    accessEnforced: Boolean!
    """Enabled optional modules for the server-side gate; Stock Core is always available."""
    accessModules: [String!]!
    deploymentMode: String!
    branchPolicy: String!
    branchPolicyEnforced: Boolean!
  }
  type BmsGoLiveReadinessCheck {
    code: String!
    status: String!
    source: String!
    checkedAt: String!
    detail: String!
    href: String!
  }
  type BmsStoreCapability {
    capability: String!
    enabled: Boolean!
    configured: Boolean!
    status: String!
    config: JSON!
    source: String!
    # false = เป็นสถานะที่ระบบอ่านจากข้อมูลของร้าน ไม่ใช่สวิตช์ที่แก้ได้
    gating: Boolean!
  }
  type BmsProductStockPolicy {
    productSku: String!
    stockPolicy: String!
    baseUnit: String!
    displayUnit: String
    displayPrecision: Int!
    lotTracking: Boolean!
    expiryTracking: Boolean!
    fefo: Boolean!
    """ชื่อสถานี — ค่าที่ derive จาก kitchenStationId ตั้งแต่ 9.54 (fallback ของผู้อ่านรุ่นเก่า)"""
    kitchenStation: String
    kitchenStationId: ID
    scaleItemCode: String
    scaleSize: String
  }
  input BmsProductStockPolicyInput {
    productSku: String!
    stockPolicy: String
    baseUnit: String
    displayUnit: String
    displayPrecision: Int
    lotTracking: Boolean
    expiryTracking: Boolean
    fefo: Boolean
    """ทางเก่า (ชื่อล้วน) — ชื่อที่ยังไม่มีแถวหลักจะถูกยกขึ้นเป็นสถานีระดับร้านให้อัตโนมัติ"""
    kitchenStation: String
    """ทางใหม่ (9.54) เลือกจาก bmsKitchenStations — ส่งมาคู่กับ kitchenStation ได้ แต่ id ชนะ"""
    kitchenStationId: ID
    scaleItemCode: String
    scaleSize: String
    deactivateDerived: Boolean
  }
  # ส่วนประกอบของสินค้าชุด (8.8) — ตารางมีมาตั้งแต่ 8.8 แต่เพิ่งมีทางเขียนจากแอป
  type BmsBundleItem {
    componentSku: String!
    componentName: String!
    componentSize: String!
    qty: Int!
  }
  input BmsBundleItemInput {
    componentSku: String!
    componentSize: String!
    qty: Int!
  }

  "qty is what leaves stock, before trimming. yieldPercent (directItems only) is the usable share after trimming; it does not change stock or cost."
  type BmsRecipeComponent { sku: String!, size: String!, qty: Int!, yieldPercent: Float }
  type BmsOperatingCostReview {
    version: Int!
    sourceFingerprint: String!
    disposition: String!
    reason: String!
    duplicateKey: String
    startMonth: String
    lifeMonths: Int
    residual: Float
  }
  type BmsOperatingCostSource {
    key: String!
    kind: String!
    id: ID!
    month: String!
    amount: String
    currency: String!
    category: String!
    reference: String!
    eligible: Boolean!
    fingerprint: String!
    review: BmsOperatingCostReview
    state: String!
    recognizedAmount: Float
  }
  type BmsOperatingCostReport {
    month: String!
    currency: String!
    scope: String!
    complete: Boolean!
    truncated: Boolean!
    unresolvedCount: Int!
    duplicateCount: Int!
    operatingAmount: Float!
    gpAmount: Float!
    depreciationAmount: Float!
    knownTotal: Float!
    reviewedTotal: Float
    rows: [BmsOperatingCostSource!]!
  }
  input BmsOperatingCostReviewInput {
    sourceKey: String!
    sourceFingerprint: String!
    expectedVersion: Int!
    disposition: String!
    reason: String!
    duplicateKey: String
    startMonth: String
    lifeMonths: Int
    residual: Float
    confirmed: Boolean!
  }
  type BmsOperatingCostReviewResult { version: Int! }
  input BmsCostAllocationTargetInput { locationId: ID!, channel: String, weight: String }
  type BmsCostingActionResult { status: String!, errorCode: String }
  type BmsInventoryValue { sku: String!, size: String!, qty: String!, value: String, unitCost: String, version: String! }
  type BmsInventoryValuationReport { status: String!, errorCode: String, rows: [BmsInventoryValue!], truncated: Boolean, total: Int, offset: Int, limit: Int }
  input BmsInventoryOpeningInput {
    locationId: ID!, sku: String!, size: String!, qty: String!, value: String!, version: String!, evidence: String!, requestId: ID!, confirmed: Boolean!
  }
  type BmsMenuActualRow { sku: String!, name: String, size: String!, units: String!, revenue: String, cost: String, contribution: String, classification: String!, popularityPercent: Float }
  type BmsMenuActualReport {
    status: String!, errorCode: String, complete: Boolean, truncated: Boolean, observedAt: String,
    totalUnits: String, totalContribution: String, rows: [BmsMenuActualRow!], issues: [String!], basis: String, costBasis: String,
    costGaps: [BmsMenuCostGap!]
  }
  "A sold line without a known cost. reason: NO_STOCK_MOVEMENT (nothing was deducted) or VALUE_NOT_CONFIRMED."
  type BmsMenuCostGap { sku: String!, name: String, size: String!, reason: String!, orderCount: Int!, firstDay: String!, firstOrderId: ID! }
  input BmsMenuProfitWeight {sku: String!, size: String!, weight: Int!}
  input BmsMenuProfitInput {month: String!, locationId: ID, method: String!, reason: String!, weights: [BmsMenuProfitWeight!]}
  input BmsMenuBundlePublicationInput {plan: BmsRestaurantMenuPlanInput!, sku: String!, name: String!, vatCategory: String!, surfaces: [String!]!, kitchenStation: String}
  input BmsPublishPriceInput { plan: BmsRestaurantPricePlanInput!, scenarioIndex: Int!, mode: String!, quantity: Int!, packCode: String, locationId: ID, salesSurface: String, startsAt: String, endsAt: String }
  input BmsPricePublicationReview { fingerprint: String!, requestId: ID!, confirmed: Boolean! }
  type BmsPricePublicationResult { status: String!, errorCode: String, fingerprint: String, snapshot: JSON }
  type BmsNetProfitAmounts {
    complete: Boolean!, revenueComplete: Boolean!, costComplete: Boolean!, expensesComplete: Boolean!
    knownSalesRevenue: String!, knownReturnRevenue: String!, knownSalesCost: String!, returnQuantityCostBasis: String!
    refundCompleted: String!, creditReductionCompleted: String!, netRevenue: String, netCost: String, grossProfit: String
    knownOperatingExpense: String!, knownGpExpense: String!, knownDepreciationExpense: String!, knownExpenseTotal: String!
    expenseTotal: String, netProfit: String
  }
  type BmsNetProfitGroup {
    locationId: ID, locationName: String, channel: String, bucketOnly: Boolean!, sharedBranchCost: Boolean!
    complete: Boolean!, revenueComplete: Boolean!, costComplete: Boolean!, expensesComplete: Boolean!
    knownSalesRevenue: String!, knownReturnRevenue: String!, knownSalesCost: String!, returnQuantityCostBasis: String!
    refundCompleted: String!, creditReductionCompleted: String!, netRevenue: String, netCost: String, grossProfit: String
    knownOperatingExpense: String!, knownGpExpense: String!, knownDepreciationExpense: String!, knownExpenseTotal: String!
    expenseTotal: String, netProfit: String
  }
  type BmsNetProfitIssue { code: String!, count: Int! }
  type BmsNetProfitSample { key: String!, code: String! }
  type BmsNetProfitReport {
    status: String!, errorCode: String, month: String, currency: String, observedAt: String
    complete: Boolean, truncated: Boolean, eventCount: Int, totals: BmsNetProfitAmounts
    branches: [BmsNetProfitGroup!], channels: [BmsNetProfitGroup!], issues: [BmsNetProfitIssue!], samples: [BmsNetProfitSample!]
    basis: String, costBasis: String, returnBasis: String, expenseBasis: String
  }
  input BmsCostAllocationRuleInput { method: String!, reason: String!, targets: [BmsCostAllocationTargetInput!]! }
  input BmsCostAllocationPreviewInput { month: String!, sourceKey: String!, rule: BmsCostAllocationRuleInput! }
  input BmsCostAllocationSaveInput {
    month: String!, sourceKey: String!, rule: BmsCostAllocationRuleInput!
    expectedVersion: Int!, previewFingerprint: String!, confirmed: Boolean!
  }
  type BmsCostAllocationTarget { locationId: ID!, channel: String, weight: String }
  type BmsCostAllocationRule { method: String!, reason: String!, targets: [BmsCostAllocationTarget!]! }
  type BmsCostAllocationPart { locationId: ID!, channel: String, basisWeight: String!, amount: String! }
  type BmsCostAllocationSnapshot {
    version: Int!, month: String!, sourceKey: String!, amount: String!, fingerprint: String!
    rule: BmsCostAllocationRule!, allocations: [BmsCostAllocationPart!]!, salesBasis: String!, currency: String!
  }
  type BmsCostAllocationRow {
    sourceKey: String!, reference: String!, classification: String!, amount: String
    state: String!, issue: String, version: Int!, snapshot: BmsCostAllocationSnapshot
  }
  type BmsCostAllocationLocation { id: ID!, name: String! }
  type BmsCostAllocationGroup { locationId: ID!, channel: String, amount: String! }
  type BmsCostAllocationReport {
    status: String!, errorCode: String, month: String, currency: String, complete: Boolean, truncated: Boolean
    unresolvedCount: Int, knownAllocated: String, allocatedTotal: String, reviewedTotal: String, salesBasis: String
    locations: [BmsCostAllocationLocation!], rows: [BmsCostAllocationRow!], groups: [BmsCostAllocationGroup!]
  }
  type BmsCostAllocationPreview { status: String!, errorCode: String, expectedVersion: Int, snapshot: BmsCostAllocationSnapshot }
  type BmsCostAllocationSaveResult { status: String!, errorCode: String, version: Int, replayed: Boolean }
  "Omitting yieldPercent keeps the saved value; null clears it."
  input BmsRecipeComponentInput { sku: String!, size: String!, qty: Int!, yieldPercent: Float }
  type BmsRecipeReference { recipeId: ID!, qty: Int!, productSku: String!, size: String!, version: Int!, outputQty: Int! }
  input BmsRecipeReferenceInput { recipeId: ID!, qty: Int! }
  input BmsRestaurantPriceScenarioInput {
    label: String!, price: Float!, vatMode: String!, vatPercent: Float!, gpPercent: Float!, gpBasis: String!
    extraUnitCost: Float!, expectedDailyUnits: Int, targetMarginPercent: Float, targetFoodCostPercent: Float
  }
  input BmsRestaurantMenuItemInput { recipeId: ID!, scenario: BmsRestaurantPriceScenarioInput! }
  input BmsRestaurantBundlePartInput { recipeId: ID!, qty: Int! }
  input BmsRestaurantBundlePlanInput { scenario: BmsRestaurantPriceScenarioInput!, parts: [BmsRestaurantBundlePartInput!]! }
  input BmsMenuActualInput { from: String!, to: String!, locationId: ID, channel: String, menuSkus: [String!] }
  input BmsSalesEvidenceInput {
    from: String!
    to: String!
    locationId: ID
    channel: String
  }
  type BmsSalesEvidenceAmounts {
    saleGross: String!
    orderDiscount: String!
    saleNet: String!
    extras: String!
    shipping: String!
    rounding: String!
    saleKnownVat: String!
    saleKnownExVat: String!
    saleKnownCost: String!
    returnClaim: String!
    returnKnownCostBasis: String!
    returnKnownMerchandiseGross: String!
    returnKnownExtrasGross: String!
    returnKnownShippingGross: String!
    returnKnownRounding: String!
    returnAllocatedVat: String!
    returnAllocatedExVat: String!
    refundCompleted: String!
    creditReductionCompleted: String!
    paymentRefundUnallocated: String!
    backofficeReturnValue: String!
    taxAdjustmentGross: String!
  }
  type BmsSalesEvidenceGroup {
    day: String!
    locationId: ID
    channel: String!
    eventCount: Int!
    totals: BmsSalesEvidenceAmounts!
  }
  type BmsSalesEvidenceIssue { code: String!, count: Int! }
  type BmsSalesEvidenceSample { eventKey: String!, orderId: ID!, codes: [String!]! }
  type BmsSalesEvidence {
    status: String!
    errorCode: String
    from: String
    to: String
    locationId: ID
    channel: String
    observedAt: String
    basis: String
    costBasis: String
    allocationBasis: String
    refundBasis: String
    returnVatBasis: String
    currency: String
    currencyBasis: String
    eventCount: Int
    truncated: Boolean
    missingCostLines: Int
    legacyCostLines: Int
    diagnosticSampleLimit: Int
    totals: BmsSalesEvidenceAmounts
    groups: [BmsSalesEvidenceGroup!]!
    issues: [BmsSalesEvidenceIssue!]!
    samples: [BmsSalesEvidenceSample!]!
    netRevenue: String
    netCost: String
    netProfit: String
  }
  input BmsRestaurantMenuPlanInput {
    costBasis: String, locationId: ID
    assumptionSource: String!, dailyFixedCost: Float, dailyTargetProfit: Float!
    items: [BmsRestaurantMenuItemInput!]!, bundle: BmsRestaurantBundlePlanInput
  }
  type BmsRestaurantMenuPlan {
    status: String!, errorCode: String, estimates: [BmsRecipeCostEstimate!]!, analysis: BmsRestaurantMenuAnalysis
  }
  type BmsRestaurantMenuAnalysis {
    status: String!, rows: [BmsRestaurantMenuAnalysisRow!]!, totalUnits: Int, popularityThresholdPercent: Float!
    contributionThreshold: Float, totalContribution: Float, projectedProfit: Float, bundle: BmsRestaurantBundleAnalysis
  }
  type BmsRestaurantMenuAnalysisRow {
    recipeId: ID!, label: String!, units: Int, price: BmsRestaurantPriceScenario!, classification: String!, popularityPercent: Float
  }
  type BmsRestaurantBundleAnalysis {
    price: BmsRestaurantPriceScenario!, recipeCost: Float, baselineCustomerTotal: Float!, baselineContribution: Float
    customerSavings: Float!, contributionDelta: Float
  }
  input BmsRestaurantPricePlanInput {
    costBasis: String, locationId: ID
    recipeId: ID!, assumptionSource: String!, dailyFixedCost: Float, dailyTargetProfit: Float!
    scenarios: [BmsRestaurantPriceScenarioInput!]!
  }
  type BmsRestaurantPriceScenario {
    label: String!, status: String!, customerTotal: Float!, netRevenue: Float!, outputVat: Float!, gpAmount: Float!
    variableUnitCost: Float, contribution: Float, contributionMarginPercent: Float, breakEvenUnits: Float
    breakEvenCustomerSales: Float, targetDailyUnits: Float, projectedDailyProfit: Float
    targetPrice: Float, targetPriceStatus: String!
    "Food cost = ingredients + Q-Factor, over revenue before VAT. Calculated in the price plan only; null in menu plans."
    foodUnitCost: Float, foodCostPercent: Float, targetFoodCostPrice: Float, targetFoodCostStatus: String
  }
  type BmsRestaurantPricePlan {
    status: String!, errorCode: String, estimate: BmsRecipeCostEstimate, scenarios: [BmsRestaurantPriceScenario!]!
  }
  "Buffet result. status is OK or a business rejection code; field names the rejected input; data is set only on OK."
  type BmsBuffetResult {
    status: String!
    field: String
    data: JSON
  }

  "Payroll & OT result. status is OK or a business rejection code; data is set only on OK."
  type BmsPayrollResult {
    status: String!
    data: JSON
  }
  type BmsRestaurantLaunchPlan {
    id: ID!, locationId: ID, title: String!, createdAt: String!, updatedAt: String!
    scenarios: [BmsRestaurantLaunchScenario!]!
  }
  type BmsRestaurantLaunchScenario {
    id: ID!, title: String!, currentVersion: Int!, currency: String!, input: JSON!, projection: JSON!, updatedAt: String!
  }
  type BmsRestaurantLaunchScenarioVersion {
    id: ID!, scenarioId: ID!, version: Int!, currency: String!, input: JSON!, projection: JSON!, createdBy: ID!, createdAt: String!
  }
  type BmsRestaurantLaunchPreview { status: String!, input: JSON, projection: JSON }
  input BmsRestaurantLaunchSaveInput {
    planId: ID, scenarioId: ID, locationId: ID, planTitle: String!, scenarioTitle: String!, expectedVersion: Int!
    requestId: ID!, input: JSON!, confirmed: Boolean!
  }
  type BmsRestaurantLaunchSaveResult { status: String!, errorCode: String, planId: ID, scenarioId: ID, version: Int, replayed: Boolean! }
  type BmsRecipeCostRate { quantity: Float!, rate: Float!, source: String! }
  input BmsRecipeCostRateInput { quantity: Float!, rate: Float!, source: String! }
  "Allowance for small items nobody weighs, as a percentage of ingredient cost."
  type BmsRecipeQFactor { percent: Float!, source: String! }
  input BmsRecipeQFactorInput { percent: Float!, source: String! }
  type BmsRecipeCostAssumptions { labor: BmsRecipeCostRate, electricity: BmsRecipeCostRate, gas: BmsRecipeCostRate, qFactor: BmsRecipeQFactor }
  "Omitting qFactor keeps the saved value; null clears it."
  input BmsRecipeCostAssumptionsInput { labor: BmsRecipeCostRateInput, electricity: BmsRecipeCostRateInput, gas: BmsRecipeCostRateInput, qFactor: BmsRecipeQFactorInput }
  type BmsRecipeIngredientCost {
    sku: String!, name: String, size: String!, qty: Int!, unitCost: Float, batchCost: Float, source: String!
    yieldPercent: Float, usableQty: Float, usableUnitCost: Float
  }
  type BmsRecipeQFactorCost { percent: Float!, source: String!, batchCost: Float }
  "Food cost at today's normal selling price. status: COMPLETE, COST_UNKNOWN, PRICE_UNKNOWN or VAT_UNKNOWN."
  type BmsRecipeFoodCost { status: String!, sellingPrice: Float, netRevenue: Float, foodCostPercent: Float }
  type BmsRecipeOverheadCost { category: String!, quantity: Float, rate: Float, source: String, batchCost: Float }
  type BmsRecipeCostEstimate {
    costBasis: String, locationId: ID
    recipeId: ID!
    recipeVersion: Int!
    calculatedAt: String!
    status: String!
    currency: String!
    scope: String!
    outputQty: Int!
    missingIngredientCount: Int!
    ingredients: [BmsRecipeIngredientCost!]!
    overhead: [BmsRecipeOverheadCost!]!
    ingredientBatchCost: Float
    knownBatchCost: Float!
    totalBatchCost: Float
    totalUnitCost: Float
    qFactor: BmsRecipeQFactorCost
    foodBatchCost: Float
    foodUnitCost: Float
    foodCost: BmsRecipeFoodCost
  }
  type BmsProductRecipe {
    id: ID!
    productSku: String!
    size: String!
    version: Int!
    outputQty: Int!
    active: Boolean!
    items: [BmsRecipeComponent!]!
    directItems: [BmsRecipeComponent!]!
    subrecipes: [BmsRecipeReference!]!
    sopSteps: [String!]!
    costAssumptions: BmsRecipeCostAssumptions!
  }
  input BmsProductRecipeInput {
    id: ID
    productSku: String!
    size: String!
    outputQty: Int
    active: Boolean
    items: [BmsRecipeComponentInput!]
    directItems: [BmsRecipeComponentInput!]
    subrecipes: [BmsRecipeReferenceInput!]
    sopSteps: [String!]
    costAssumptions: BmsRecipeCostAssumptionsInput
  }
  type BmsModifierComponent { sku: String!, size: String!, qtyDelta: Int! }
  input BmsModifierComponentInput { sku: String!, size: String!, qtyDelta: Int! }
  type BmsProductModifier {
    id: ID!
    productSku: String!
    size: String!
    code: String!
    name: String!
    priceDelta: Float!
    active: Boolean!
    groupId: ID!
    groupCode: String!
    groupName: String!
    selectionType: String!
    minSelect: Int!
    maxSelect: Int
    defaultSelected: Boolean!
    sortOrder: Int!
    items: [BmsModifierComponent!]!
  }
  input BmsProductModifierInput {
    id: ID
    productSku: String!
    size: String!
    code: String!
    name: String!
    priceDelta: Float
    active: Boolean
    groupCode: String
    groupName: String
    selectionType: String
    minSelect: Int
    maxSelect: Int
    defaultSelected: Boolean
    sortOrder: Int
    items: [BmsModifierComponentInput!]!
  }
  """สถานีครัว (9.54) — พื้นที่ทำงานในสาขา ไม่ใช่สาขา และไม่แยกสต็อก"""
  type BmsKitchenStation {
    id: ID!
    code: String!
    name: String!
    description: String
    """null = ใช้ได้ทุกสาขา · มีค่า = ของสาขานั้นสาขาเดียว"""
    locationId: ID
    locationName: String
    active: Boolean!
    sortOrder: Int!
    productCount: Int!
    activeProductCount: Int!
    warnMinutes: Int!
    lateMinutes: Int!
    slaConfigured: Boolean!
    createdAt: String!
    updatedAt: String!
  }
  input BmsKitchenStationInput {
    """ไม่ส่ง = derive จากชื่อ (ร้านส่วนใหญ่ไม่เคยอยากตั้งรหัสเอง)"""
    code: String
    name: String
    description: String
    locationId: ID
    active: Boolean
    sortOrder: Int
  }
  """เกณฑ์เวลาของจอครัวต่อสถานี (9.53) — สถานีที่ยังไม่ตั้งค่าคืนค่าปริยายพร้อม configured=false"""
  type BmsKitchenStationSla {
    station: String!
    """null = ชื่อที่ยังไม่มีแถวหลักในตารางสถานี"""
    stationId: ID
    warnMinutes: Int!
    lateMinutes: Int!
    configured: Boolean!
  }
  type BmsKitchenTicket {
    id: ID!
    """ORDER = ตั๋วจากบิลที่ปิดการขายแล้ว · RESTAURANT_CHECK = ตั๋วจากบิลโต๊ะก่อนชำระเงิน"""
    source: String!
    """null สำหรับตั๋วของบิลโต๊ะ (ยังไม่มีออร์เดอร์ที่ปิดการขาย)"""
    orderId: ID
    checkId: ID
    tableCode: String
    tableName: String
    roundNo: Int
    kitchenNote: String
    orderItemId: ID!
    """id ของสถานี (9.54) — null สำหรับตั๋วเก่าหรือสถานีที่ยังไม่ถูกยกระดับ"""
    stationId: ID
    """ชื่อสถานี ณ เวลาที่ตั๋วถูกสร้าง (snapshot) — เปลี่ยนชื่อสถานีแล้วใบเก่าต้องไม่เปลี่ยนตาม"""
    station: String
    status: String!
    modifierCodes: [String!]!
    productSku: String!
    productName: String!
    size: String!
    packQty: Int
    qty: Int!
    createdAt: String!
    updatedAt: String!
    "Pickup queue number of a counter/take-away sale (10.111), e.g. 042; null when none was issued."
    pickupQueueLabel: String
  }
  input BmsInventoryWastageInput {
    locationId: ID!
    productSku: String!
    size: String!
    qty: Int!
    reason: String!
    orderId: ID
  }
  type BmsInventoryWastage {
    id: ID!
    locationId: ID!
    locationName: String
    productSku: String!
    productName: String!
    size: String!
    qty: Int!
    reason: String!
    orderId: ID
    actorName: String
    createdAt: String!
  }
  type BmsInventoryWastageResult { id: ID! }
  input BmsStoreProfileInput {
    tenantName: String
    businessArchetype: String
    businessType: String
    aiLanguage: String
    aiOrderingStyle: String
    aiRequiredFields: [String!]
    aiInterpretShortReplies: Boolean
    aiHandoffAfterFailedTurns: Int
    receiptLanguageMode: String
    about: String
    address: String
    provinceCode: String
    districtCode: String
    subdistrictCode: String
    postcode: String
    phone: String
    contactEmail: String
    website: String
    logoUrl: String
    customerDisplayBackgroundUrl: String
    customerDisplayPromoSlides: [String!]
    customerDisplayPromoIntervalSeconds: Int
    taxId: String
    timezone: String
    country: String
    currency: String
    businessHours: String
    restaurantOrderHours: JSON
    restaurantOrdersPaused: Boolean
    restaurantMerchantAbsorbLimit: Float
    shippingPolicy: String
    returnPolicy: String
    paymentAccounts: [BmsPaymentAccountInput!]
    shippingFlatRate: Float
    shippingFreeThreshold: Float
    shippingEstDaysMin: Int
    shippingEstDaysMax: Int
    enabledCarriers: [BmsCarrier!]
    shippingMode: String
    shippingOriginProvince: String
    shippingOriginPostcode: String
    shippingZoneRates: [BmsShippingZoneRateInput!]
    shippingWeightTiers: [BmsShippingWeightTierInput!]
    emailThemeColor: String
    storefrontThemeColor: String
    emailFooterText: String
    barcodeMasterContributionEnabled: Boolean
  }

  # ค่าส่งตามโซนปลายทาง / ขั้นน้ำหนัก (7.47)
  type BmsShippingZoneRate { zone: String!, fee: Float! }
  input BmsShippingZoneRateInput { zone: String!, fee: Float! }
  type BmsShippingWeightTier { maxGrams: Int!, surcharge: Float! }
  input BmsShippingWeightTierInput { maxGrams: Int!, surcharge: Float! }

  # ===== BMS Coupons (โค้ดส่วนลด) =====
  type BmsCoupon {
    id: ID!
    code: String!
    type: String!               # PERCENT | FIXED
    value: Float!
    minOrderAmount: Float
    maxRedemptions: Int
    redemptionsCount: Int!
    perCustomerLimit: Int
    startsAt: String
    expiresAt: String
    active: Boolean!
    note: String
    locationIds: [ID!]!
    createdAt: String!
    updatedAt: String!
  }
  # ===== BMS membership + แต้มสะสม (7.96) =====
  type BmsLoyaltySettings {
    enabled: Boolean!
    earnMode: String!             # SPEND | VISIT
    earnPointsPerBaht: Float!
    visitPoints: Int!
    earnMinSpend: Float!
    earnBase: String!             # AFTER_DISCOUNT | BEFORE_DISCOUNT
    redeemPointsPerUnit: Int!     # แต้มต่อ 1 หน่วยแลก
    redeemBahtPerUnit: Float!     # มูลค่าบาทต่อ 1 หน่วยแลก
    redeemMinPoints: Int!
    maxDiscountPct: Float!        # เพดานส่วนลดรวมทุกชั้นต่อบิล
    pointsExpireMonths: Int!      # 0 = ไม่หมดอายุ
  }
  input BmsLoyaltySettingsInput {
    enabled: Boolean
    earnMode: String
    earnPointsPerBaht: Float
    visitPoints: Int
    earnMinSpend: Float
    earnBase: String
    redeemPointsPerUnit: Int
    redeemBahtPerUnit: Float
    redeemMinPoints: Int
    maxDiscountPct: Float
    pointsExpireMonths: Int
  }
  type BmsMembershipTier {
    id: ID!
    code: String!
    name: String!
    discountType: String!         # NONE | PERCENT | FIXED
    discountValue: Float!
    qualifySpend12m: Float!       # ยอดซื้อ 12 เดือนที่เข้าเกณฑ์
    qualifyPoints: Int!           # หรือแต้มสะสมตลอดชีพ
    sortOrder: Int!               # มากกว่า = ชั้นสูงกว่า
    active: Boolean!
  }
  input BmsMembershipTierInput {
    id: ID
    code: String!
    name: String!
    discountType: String!
    discountValue: Float!
    qualifySpend12m: Float!
    qualifyPoints: Int!
    sortOrder: Int!
    active: Boolean!
  }
  type BmsTierDeleteResult {
    deleted: Boolean!
    deactivated: Boolean!         # true = ยังมีสมาชิกอยู่ จึงปิดใช้งานแทนการลบ
  }
  type BmsMember {
    customerId: ID!
    name: String!
    phone: String
    memberNo: String
    memberSince: String
    enrollmentChannel: String
    enrolledLocationId: ID
    enrolledLocationName: String
    enrolledBranchCode: String
    enrolledPosDeviceId: ID
    enrolledPosDeviceName: String
    enrolledRegisteredPosNo: String
    enrolledShiftId: ID
    enrolledByUserId: ID
    enrolledByName: String
    tier: BmsMembershipTier
    pointsBalance: Int!           # SUM ทั้ง ledger — ติดลบได้เมื่อคืนของหลังใช้แต้ม
    pointsUsable: Int!            # แลกได้จริงตอนนี้ (ตัดก้อนหมดอายุออกแล้ว)
  }
  type BmsMemberPage {
    members: [BmsMember!]!
    total: Int!                   # จำนวนที่ตรงคำค้น (ไม่ใช่แค่หน้านี้)
  }
  type BmsEnrollMemberResult {
    status: String!               # ENROLLED | ALREADY_MEMBER | INVALID
    reason: String
    member: BmsMember
  }
  type BmsLoyaltyLedgerEntry {
    id: ID!
    kind: String!                 # EARN | REDEEM | REVERSE | EXPIRE | ADJUST
    points: Int!
    orderId: ID
    posReturnId: ID
    expiresAt: String
    note: String
    createdAt: String!
  }
  type BmsLoyaltyBalance {
    balance: Int!
  }
  type BmsTierReviewResult {
    reviewed: Int!
    changed: Int!
  }
  type BmsLoyaltyExpireResult {
    customers: Int!
    points: Int!
  }
  type BmsLoyaltyOutstanding {
    members: Int!
    outstandingPoints: Int!       # ภาระผูกพัน (IFRS 15 deferred revenue)
    outstandingValue: Float!      # มูลค่าบาทตามอัตราแลกปัจจุบัน
    expiringIn30Days: Int!
    balanceMismatchCount: Int!    # cache ไม่ตรง ledger — ต้องเป็น 0 เสมอ
  }
  type BmsLoyaltyActivityRow {
    month: String!
    earned: Int!
    redeemed: Int!
    expired: Int!
    reversedNet: Int!            # บวก = คืนแต้มให้ลูกค้าสุทธิ
    adjustedNet: Int!
  }
  type BmsExpiringPointsRow {
    customerId: ID!
    name: String!
    phone: String
    memberNo: String
    expiringPoints: Int!
    firstExpiresAt: String!
  }
  type BmsSalesByTierRow {
    tierCode: String!            # NON_MEMBER = ลูกค้าที่ไม่ได้สมัคร
    tierName: String!
    members: Int!
    orders: Int!
    revenue: Float!
    averageBasket: Float!
  }
  type BmsMemberDiscountPreview {
    subtotal: Float!
    tierDiscount: Float!
    tierLabel: String
    couponDiscount: Float!
    pointsDiscount: Float!
    pointsUsed: Int!
    manualDiscount: Float!
    totalDiscount: Float!
    netTotal: Float!
    capped: Boolean!              # true = ส่วนลดถูกตัดเพราะชนเพดาน
    cappedAt: Float!
    member: BmsMember
  }

  # แถวประวัติการใช้โค้ด — ไม่มีตาราง redemption แยก, derive จาก bms_orders.coupon_code ตรงๆ
  type BmsCouponRedemption {
    orderId: ID!
    customerId: ID
    customerName: String
    channel: String!
    status: String!
    discountAmount: Float!
    totalAmount: Float!
    createdAt: String!
  }
  type BmsProductPriceTier {
    productSku: String!
    productName: String
    locationId: ID
    locationName: String
    minQty: Int!
    scope: String!
    size: String
    unitPrice: Float
    discountPct: Float
    note: String
    updatedAt: String!
  }

  input BmsPriceTierRowInput {
    minQty: Int!
    scope: String!
    size: String
    unitPrice: Float
    discountPct: Float
    note: String
  }

  input BmsReplacePriceTiersInput {
    productSku: String!
    locationId: ID
    tiers: [BmsPriceTierRowInput!]!
  }

  type BmsProductPromotion {
    id: ID!
    productSku: String!
    productName: String
    """null = โปรทั้งร้าน · มีค่า = โปรของสาขานั้น และทับโปรทั้งร้านของ SKU เดียวกัน"""
    locationId: ID
    locationName: String
    kind: String!          # BUY_X_GET_Y | N_FOR_PRICE | BUY_A_GET_B
    salesSurface: String
    buySize: String
    giftSku: String
    giftSize: String
    buyQty: Int!
    getQty: Int
    bundlePrice: Float
    active: Boolean!
    startsAt: String
    endsAt: String
    note: String
    updatedAt: String!
  }
  input BmsProductPromotionInput {
    productSku: String!
    locationId: ID
    kind: String!
    buyQty: Int!
    getQty: Int
    bundlePrice: Float
    salesSurface: String
    buySize: String
    giftSku: String
    giftSize: String
    startsAt: String
    endsAt: String
    note: String
  }
  input BmsCouponInput {
    id: ID
    code: String!
    type: String!
    value: Float!
    minOrderAmount: Float
    maxRedemptions: Int
    perCustomerLimit: Int
    startsAt: String
    expiresAt: String
    active: Boolean
    note: String
    locationIds: [ID!]
  }

  # ===== BMS AI Assistant (staff) =====
  input BmsAssistantTurn {
    role: String!
    text: String!
  }
  input BmsWorkAssistantInput {
    message: String!
    image: Upload
    # Staff declaration, required with image; file bytes cannot prove which app was captured.
    imageBmsConfirmed: Boolean
    history: [BmsAssistantTurn!]
    currentPath: String
    pageId: String
    # UI language for retrieved guides/capabilities ("th" | "en"). Presentation only — it never
    # affects authorization. users.language is not in the session JWT, so the client sends it.
    locale: String
  }
  input BmsPharmacyAssistantSessionInput {
    protocolKey: String
    phase: String
    protocolId: String
    answers: JSON
    currentQuestionKey: String
    currentFieldKey: String
  }
  type BmsAssistantProposal {
    tool: String!
    mutation: String!
    args: JSON!
    summary: String!
  }
  type BmsAssistantTrace {
    tool: String!
    ok: Boolean!
    summary: String!
  }
  type BmsAssistantResult {
    requestId: ID
    reply: String!
    proposals: [BmsAssistantProposal!]!
    trace: [BmsAssistantTrace!]!
  }
  type BmsAssistantCitation {
    kind: String!
    id: String!
    title: String!
    summary: String!
    path: String
    status: String
    accessible: Boolean!
    missingPermissions: [String!]!
    accessRequirement: String!
    accessNote: String
  }
  type BmsAssistantLink {
    label: String!
    path: String!
  }
  type BmsWorkAssistantResult {
    requestId: ID
    reply: String!
    answerType: String!
    citations: [BmsAssistantCitation!]!
    links: [BmsAssistantLink!]!
    proposals: [BmsAssistantProposal!]!
    trace: [BmsAssistantTrace!]!
  }
  type BmsPharmacyAssistantResult {
    reply: String!
    session: JSON!
  }

  type Mutation {
    bmsConfirmInventoryValue(input: BmsInventoryOpeningInput!): BmsCostingActionResult!
    bmsConfirmMenuNetProfit(input: BmsMenuProfitInput!, review: BmsPricePublicationReview!): BmsCostingActionResult!
    bmsPublishMenuBundle(input: BmsMenuBundlePublicationInput!, review: BmsPricePublicationReview!): BmsPricePublicationResult!
    bmsPublishPricePlan(input: BmsPublishPriceInput!, review: BmsPricePublicationReview!): BmsCostingActionResult!
    bmsCancelBranchPriceWindow(id: ID!, confirmed: Boolean!): BmsCostingActionResult!

    bmsRefreshActions: Int!
    bmsTransitionAction(id: ID!, status: BmsActionStatus!, reason: String, ownerId: ID, measuredOutcome: JSON): BmsAction!
    bmsTransitionActionSource(id: ID!, status: BmsActionStatus!): BmsAction!
    bmsRecordInventoryDemand(input: BmsInventoryDemandInput!): ID!
    bmsUpsertInventoryPolicy(input: BmsInventoryPolicyInput!): Boolean!
    bmsRefreshRetention(existingOnly: Boolean = false): Int!
    bmsTransitionRetentionCase(id: ID!, status: BmsRetentionStatus!, reason: String): BmsRetentionCase!
    bmsRecordRetentionMarketingConsent(customerId: ID!, conversationId: ID!, evidenceMessageId: ID!, consentVersion: String!, confirmed: Boolean!): BmsRetentionCampaignResult!
    bmsRevokeRetentionMarketingConsent(customerId: ID!, reason: String!, confirmed: Boolean!): BmsRetentionCampaignResult!
    bmsCreateRetentionCampaignDraft(title: String!, messageBody: String!, maxRecipients: Int!, requestKey: ID!, plannedBudget: String, scheduledStartAt: String, scheduledEndAt: String, targetSegments: [String!], targetMembershipTierIds: [ID!], linkedCouponId: ID, linkedPromotionIds: [ID!], plannedChannels: [String!], audienceFilter: JSON, issueLinkedCoupon: Boolean): BmsRetentionCampaignResult!
    bmsApproveRetentionCampaign(campaignId: ID!, expectedVersion: Int!, confirmed: Boolean!): BmsRetentionCampaignResult!
    """Cancels a draft nobody approved and frees its customers for another campaign this month."""
    bmsCancelRetentionCampaignDraft(campaignId: ID!, confirmed: Boolean!): BmsRetentionCampaignResult!
    bmsPauseRetentionCampaign(campaignId: ID!, confirmed: Boolean!): BmsRetentionCampaignResult!
    bmsDispatchRetentionCampaignRecipient(recipientId: ID!, confirmed: Boolean!): BmsRetentionCampaignResult!
    bmsDispatchRetentionCampaignBatch(campaignId: ID!, limit: Int!, confirmed: Boolean!): BmsRetentionBatchResult!
    bmsReconcileUncertainRetentionSends(confirmed: Boolean!): BmsRetentionRecoveryResult!

    # ---- สาขา (9.1) ----
    bmsUpsertLocation(input: BmsLocationInput!): BmsLocation!
    bmsCreateRestaurantArea(locationId: ID!, name: String!): BmsRestaurantArea!
    bmsRenameRestaurantArea(areaId: ID!, name: String!): BmsRestaurantArea!
    bmsReorderRestaurantAreas(locationId: ID!, orderedAreaIds: [ID!]!): [BmsRestaurantArea!]!
    bmsDeleteRestaurantArea(areaId: ID!): Boolean!
    bmsCreateRestaurantTable(locationId: ID!, areaId: ID!, name: String!, seats: Int!, shape: String!): BmsRestaurantTableAdmin!
    bmsUpdateRestaurantTable(tableId: ID!, patch: BmsRestaurantTablePatchInput!): BmsRestaurantTableAdmin!
    bmsDeleteRestaurantTable(tableId: ID!): Boolean!
    bmsSaveRestaurantFloorLayout(locationId: ID!, positions: [BmsRestaurantTablePositionInput!]!): Boolean!
    bmsSetRestaurantCustomerTableDetails(locationId: ID!, publish: Boolean!): Boolean!
    bmsIssueRestaurantTableQr(tableId: ID!, rotate: Boolean): BmsRestaurantTableQr!

    # ---- POS (7.87) ----
    bmsUpsertPosDevice(input: BmsPosDeviceInput!): BmsPosDevice!
    bmsIssuePosDeviceToken(deviceId: ID!): BmsPosDeviceToken!
    bmsIssuePosPairingCode(deviceId: ID!): BmsPosPairingCode!
    bmsIssueFullTaxInvoice(orderId: ID!, buyer: BmsTaxInvoiceBuyerInput!): BmsIssueFullTaxInvoiceResult!

    # ---- ขายเชื่อ / ลูกหนี้การค้า (9.30) ----
    bmsUpsertArAccount(
      customerId: ID!
      creditLimit: Float!
      termsDays: Int!
      status: String
      note: String
    ): BmsArAccount!
    "รับชำระที่ไม่ใช่เงินสด · เงินสดต้องทำที่เครื่องขายเพื่อให้เข้าลิ้นชักของกะ"
    bmsRecordArReceipt(
      accountId: ID!
      amount: Float!
      method: String!
      reference: String
      note: String
      idempotencyKey: String!
    ): BmsArReceiptResult!
    bmsWriteOffArInvoice(invoiceId: ID!, reason: String!): BmsArWriteOffResult!
    bmsUpdateTaxSettings(input: BmsTaxSettingsInput!): BmsTaxSettings!
    # ตั้งประเภท VAT ให้สินค้าที่ยังเป็น UNKNOWN ทั้งหมด — คืนจำนวนแถวที่เปลี่ยน
    # แตะเฉพาะ UNKNOWN: สินค้าที่ตั้งค่าไว้แล้วต้องไม่ถูกเขียนทับด้วยการกดครั้งเดียว
    bmsSetVatCategoryForUnknown(vatCategory: String!, activeOnly: Boolean): Int!
    # ออกบาร์โค้ด EAN-13 ช่วงร้านใช้ภายใน (20xx) ให้สินค้าที่ไม่มีบาร์โค้ดจากโรงงาน
    # ไม่ได้บันทึกลงสินค้าให้ — คืนเลขให้จอเอาไปใส่ในฟอร์มแล้วผู้ใช้กดบันทึกเอง
    bmsGenerateInStoreBarcode: String!
    "pin ว่าง/null = ล้าง PIN ทำให้ขายหน้าร้านไม่ได้"
    bmsUpsertProductPack(input: BmsProductPackInput!): BmsProductPack!
    bmsUpsertMasterBank(input: BmsMasterBankInput!): BmsMasterBank!
    bmsUpsertMasterUnit(input: BmsMasterUnitInput!): BmsMasterUnit!
    bmsUpsertMasterThaiAddress(input: BmsMasterThaiAddressInput!): BmsMasterThaiAddress!
    bmsUpsertMasterCarrier(input: BmsMasterCarrierInput!): BmsMasterCarrier!
    bmsReviewMasterBarcode(input: BmsMasterBarcodeReviewInput!): BmsMasterBarcode!
    bmsUpsertMasterDrug(input: BmsMasterDrugInput!): BmsMasterDrug!
    bmsUpdatePlanCatalog(input: BmsPlanCatalogInput!, previewToken: String!, confirmed: Boolean!): BmsPlanCatalog!
    bmsAddAiRateCard(input: BmsAiRateCardInput!): BmsAiRateCard!
    bmsSetShippingZoneOverride(provinceCode: String!, zone: String): Boolean!
    bmsDeleteProductPack(id: ID!): Boolean!
    bmsRunEtaxQueue(limit: Int = 20): BmsEtaxRunResult!
    bmsBackfillEtaxQueue(limit: Int = 500): Int!
    bmsSetCashierPin(userId: ID!, pin: String): Boolean!
    "posOnly=true → บัญชีนี้ login เข้าหลังบ้านไม่ได้อีก ใช้ได้เฉพาะ PIN ที่เครื่องขาย"
    bmsSetCashierAccountMode(userId: ID!, posOnly: Boolean!): Boolean!
    bmsOpenPosShift(deviceId: ID!, openingFloat: Float = 0, pharmacistUserId: ID): BmsOpenShiftResult!
    "ตั้งค่าการอนุมัติของเภสัชกรที่เคาน์เตอร์ (9.29) — ไม่ส่งฟิลด์ไหน = ไม่แตะฟิลด์นั้น"
    bmsSetPharmacyCounterSettings(counterAuthorization: Boolean, blockShiftOnUnreviewed: Boolean): BmsPharmacyPolicyReadiness!
    bmsClosePosShift(shiftId: ID!, countedCash: Float!, note: String): BmsCloseShiftResult!
    # login
    login(input: LoginInput!): LoginResult!
    loginUser(input: LoginInput!): LoginResult!
    loginWithSocial(input: SocialLoginInput!): LoginResult!
    loginAdmin(input: LoginInput!): LoginResult!
    loginAdminWithSocial(input: SocialLoginInput!): LoginResult!
    loginMobile(email:String!, password:String!): LoginResult!

    registerUser(input: RegisterInput!): Boolean!
    verifyEmail(token: String!): BasicResponse!

    upsertPost(id: ID, data: PostInput!, images: [Upload!], image_ids_delete: [ID!]): Post! @deprecated(reason: "Community posts are closed")
    deletePost(id: ID!): Boolean! @deprecated(reason: "Community posts are closed")
    deletePosts(ids: [ID!]!): Boolean! @deprecated(reason: "Community posts are closed")
    clonePost(id: ID!): String! @deprecated(reason: "Community posts are closed")

    upsertUser(id: ID, data: UserInput!): User!
    uploadAvatar(user_id: ID!, file: Upload!): String! 
    deleteUser(id: ID!): Boolean!
    deleteUsers(ids: [ID!]!): Boolean!

    createChat(name: String, isGroup: Boolean!, memberIds: [ID!]!): Chat!
    addMember(chat_id: ID!, user_id: ID!): Boolean!
    sendMessage(
      chat_id: ID!
      text: String!
      to_user_ids: [ID!]!
      images: [Upload!]
      audio: Upload
      audio_duration_sec: Int
      location: MessageLocationInput
      reply_to_id: ID
      client_message_id: String
    ): Message!

    updateMyProfile(data: MyProfileInput!): User!

    renameChat(chat_id: ID!, name: String): Boolean!
    deleteChat(chat_id: ID!): Boolean!
    updateMyChatSettings(
      chat_id: ID!
      is_muted: Boolean
      notifications_enabled: Boolean
    ): ChatMemberSettings!

    markMessageRead(message_id: ID!): Boolean!
    markChatReadUpTo(chat_id: ID!, cursor: String!): Boolean!

    registerPushToken(input: RegisterPushTokenInput!): Boolean!
    unregisterPushToken(fcmToken: String!): Boolean!

    deleteMessage(message_id: ID!): Boolean!

    requestPasswordReset(email: String!): Boolean
    resetPassword(token: String!, newPassword: String!): Boolean

    deleteFile(id: ID!): Boolean!
    deleteFiles(ids: [ID!]!): Boolean!    
    renameFile(id: ID!, name: String!): Boolean!

    toggleBookmark(postId: ID!): ToggleBookmarkResult! @deprecated(reason: "Community posts are closed")

    # Explicit operations (avoids ambiguous "toggle" semantics)
    bookmark(postId: ID!): ToggleBookmarkResult! @deprecated(reason: "Community posts are closed")
    unbookmark(postId: ID!): ToggleBookmarkResult! @deprecated(reason: "Community posts are closed")

    updateMe(data: MeInput!): User!

    markNotificationRead(id: ID!): Boolean!
    setNotificationRead(id: ID!, isRead: Boolean!): Boolean!
    markAllNotificationsRead: Boolean!
    deleteNotification(id: ID!): Boolean!

    addComment(post_id: ID!, content: String!): Comment! @deprecated(reason: "Community posts are closed")
    replyComment(comment_id: ID!, content: String!): Comment! @deprecated(reason: "Community posts are closed")
    updateComment(id: ID!, content: String!): Comment! @deprecated(reason: "Community posts are closed")
    deleteComment(id: ID!): Boolean! @deprecated(reason: "Community posts are closed")

    reportScamPhone(input: ReportScamPhoneInput!): ScamPhone!
    unblockScamPhone(input: UnblockScamPhoneInput!): ScamPhone!

    createSupportTicket(input: SupportTicketInput!): SupportTicketPayload!
    bmsUpdateSupportTicket(input: BmsUpdateSupportTicketInput!): BmsSupportTicket!


    blockPhone(input: BlockPhoneInput!): BlockPhonePayload!
    unblockPhone(input: UnblockPhoneInput!): BlockPhonePayload!
    reportPhone(phone: String!, category: ScamPhoneReportCategory, note: String): PhoneCenterActionPayload!

    # Spec-required (additive) call-block APIs
    blockNumber(phoneNumber: String!): PhoneCenterActionPayload!
    unblockNumber(phoneNumber: String!): PhoneCenterActionPayload!
    reportNumber(phoneNumber: String!, category: ScamPhoneReportCategory, note: String): PhoneCenterActionPayload!
    reportSpam(phoneNumber: String!): Boolean!
    ingestCallLogs(logs: [LogCallInput!]!): Boolean!

    uploadDiagnostics(input: UploadDiagnosticsInput!): UploadDiagnosticsPayload!

    reportBankAccount(input: ReportBankAccountInput!): ScamBankAccount!

    reportScamBankAccount(input: ReportScamBankAccountInput!): ScamBankAccount!
    unreportScamBankAccount(input: UnreportScamBankAccountInput!): ScamBankAccount!

    updateMyContactSpamProtectionSettings(input: ContactSpamProtectionSettingsInput!): ContactSpamProtectionSettings!
    markContactSpamPhone(phone: String!, contact_name: String, source: ContactSpamMarkSource): ContactSpamMark!
    unmarkContactSpamPhone(phone: String!): ContactSpamMark!

    # Role Management
    createRole(input: CreateRoleInput!): Role!
    updateRole(id: ID!, input: UpdateRoleInput!): Role!
    deleteRole(id: ID!): Boolean!
    setRoleActive(id: ID!, is_active: Boolean!): Role!

    # ===== BMS orders (admin) — OMS state machine =====
    bmsPayOrder(id: ID!): Boolean!        # Legacy adapter returns false; use bmsSubmitPayment + bmsConfirmPayment
    bmsPackOrder(id: ID!): Boolean!       # PAID → PACKING
    bmsShipOrder(id: ID!): Boolean!       # PACKING → SHIPPED (ตัดสต็อก)
    bmsMarkRetailPickupReady(id: ID!, confirmed: Boolean!): Boolean! # PACKING retail pickup → ready after stock check
    bmsHandoverRetailPickup(id: ID!, confirmed: Boolean!, proofMethod: String!): Boolean! # verified order reference at handover
    bmsCompleteOrder(id: ID!): Boolean!   # SHIPPED → COMPLETED
    bmsCancelOrder(id: ID!, confirmed: Boolean!): Boolean!     # (PENDING/PAID/PACKING) → CANCELLED (คืน reserved)
    "Sends a held status email again; the customer may get it twice. Returns QUEUED, NOT_HELD, EXPIRED or SUPERSEDED"
    bmsResendOrderStatusEmail(orderId: ID!, emailId: ID!, expectedAttempts: Int!, confirmed: Boolean!): String!
    bmsReturnOrder(id: ID!, confirmed: Boolean!): Boolean!     # (SHIPPED/COMPLETED) → RETURNED (คืนสต็อก)
    bmsIssueCustomerReturnToken(orderId: ID!, conversationId: ID!, evidenceMessageId: ID!): JSON!
    bmsRevokeCustomerReturnTokens(orderId: ID!, confirmed: Boolean!): JSON!
    bmsReviewCustomerReturnRequest(id: ID!, status: String!, note: String!, expectedVersion: Int!, confirmed: Boolean!): JSON!
    bmsReconcileCustomerReturnRequest(id: ID!, confirmed: Boolean!): JSON!
    bmsReorderFromOrder(id: ID!): BmsReorderResult!   # "ซื้อซ้ำ" — สร้างออร์เดอร์ใหม่จากรายการเดิม
    bmsCreateOrder(channel: String, customerRef: String, items: [BmsOrderItemInput!]!, couponCode: String, preferredCarrier: BmsCarrier, locationId: ID): BmsReorderResult!  # แอดมิน/staff สร้างออร์เดอร์เอง (จองสต็อก atomic เหมือน AI create_order)

    # ===== BMS products & inventory (admin) =====
    bmsUpsertProduct(input: BmsProductInput!): BmsProduct!
    bmsReviewAiSynonymCandidate(id: ID!, decision: String!, productSku: String): BmsAiSynonymCandidate!
    bmsImportProducts(items: [BmsProductImportRowInput!]!, commit: Boolean = false): BmsProductImportResult!
    bmsSetProductActive(sku: String!, active: Boolean!): Boolean!
    bmsPublishProduct(sku: String!): BmsProductReadiness!
    bmsUpsertProductCatalogVariant(input: BmsProductCatalogVariantInput!): BmsProductCatalogVariant!
    bmsSetProductSalesSurfaces(productSku: String!, surfaces: [String!]!): [String!]!
    bmsDuplicateProduct(sourceSku: String!, targetSku: String!, targetName: String!): BmsProductDuplicateResult!
    bmsCreateProductCategory(name: String!): BmsProductCategory!
    bmsApplyStarterCategories: BmsStarterCategoryApplyResult!
    bmsRenameProductCategory(id: ID!, name: String!): BmsProductCategory!
    bmsDeleteProductCategory(id: ID!): Boolean!
    bmsAdjustStock(sku: String!, size: String!, locationId: ID!, delta: Int!, note: String, idempotencyKey: String): BmsVariant!
    bmsSetReorderPoint(sku: String!, size: String!, locationId: ID!, reorderPoint: Int!): BmsVariant!

    # ===== BMS purchase (admin) — PO lifecycle =====
    bmsCreatePurchaseOrder(requestId: String, supplierId: ID, supplierName: String, note: String, items: [BmsPurchaseItemInput!]!): BmsPurchaseResult!
    bmsPreviewPoSuggestion(locationId: ID!, supplierId: ID!, items: [BmsPoSuggestionItemInput!]!): JSON!
    bmsConfirmPoSuggestion(previewId: ID!, confirmed: Boolean!): JSON!
    bmsUpsertSupplier(input: BmsSupplierInput!): BmsSupplier!
    bmsReceivePurchaseOrder(id: ID!, items: [BmsReceiveItemInput!]!, idempotencyKey: String, locationId: ID): BmsPurchaseResult!  # OPEN/PARTIAL → PARTIAL/RECEIVED (STOCK_IN)
    bmsCancelPurchaseOrder(id: ID!): Boolean!                                            # OPEN/PARTIAL → CANCELLED

    # ===== BMS payment (admin) =====
    bmsSubmitPayment(orderId: ID!, method: BmsPaymentMethod!, amount: Float, slipUrl: String, slipRef: String, note: String): BmsPaymentResult!
    bmsConfirmPayment(id: ID!, confirmed: Boolean!): BmsPaymentResult!   # PENDING → CONFIRMED + order → PAID
    bmsRejectPayment(id: ID!, note: String): Boolean!
    bmsRefundPayment(id: ID!): Boolean!             # CONFIRMED → REFUNDED (manager)
    bmsVerifyPaymentSlip(id: ID!): BmsSlipVerification   # OCR/AI แนะนำ (ไม่เปลี่ยนสถานะ)

    # ===== BMS shipping (admin) =====
    bmsCreateShipment(orderId: ID!, carrier: BmsCarrier!, trackingNo: String, note: String): BmsShipmentResult!  # PACKING → SHIPPED (ตัดสต็อก)
    bmsUpdateTracking(id: ID!, trackingNo: String, carrier: BmsCarrier): Boolean!
    bmsSetShipmentStatus(id: ID!, status: BmsShipmentStatus!): Boolean!   # DELIVERED → order COMPLETED
    bmsCancelShipment(id: ID!): Boolean!
    bmsBookShipmentLive(id: ID!): BmsCarrierBookingResult!
    bmsSyncShipmentLive(id: ID!): BmsSyncShipmentLiveResult!

    # ===== BMS inbox (admin) =====
    bmsSendMessage(id: ID!, body: String, attachment: BmsAttachmentInput, idempotencyKey: String): BmsSendResult!   # ตอบเอง (persist + ยิงกลับช่องทาง) · body หรือ attachment อย่างน้อยหนึ่ง
    bmsRetryMessage(id: ID!): BmsSendResult!                                                # ส่งข้อความเดิมซ้ำ (จากสถานะ FAILED)
    bmsAssignConversation(id: ID!, userId: ID!): Boolean!            # เปลี่ยน staff หลัก (โอนแชท) — ต้องมี user เสมอ
    bmsAddConversationHelper(id: ID!, userId: ID!): Boolean!         # เพิ่มคนช่วยตอบ (ไม่กระทบ staff หลัก)
    bmsRemoveConversationHelper(id: ID!, userId: ID!): Boolean!
    bmsSetMyAvailability(available: Boolean!): Boolean!              # ปิด/เปิดรับแชทใหม่ (ไม่กระทบแชทที่ถืออยู่แล้ว)
    bmsSetConversationStatus(id: ID!, status: BmsConvStatus!): Boolean!
    bmsSetConversationTags(id: ID!, tags: [String!]!): Boolean!
    bmsMarkConversationRead(id: ID!, observedLatestMessageId: ID): Boolean!
    bmsAddConversationNote(id: ID!, body: String!, mentionedUserIds: [ID!]): BmsConversationNote
    bmsMarkMentionRead(id: ID!): Boolean!
    bmsMarkAllMentionsRead: Boolean!
    bmsCreateInboxDiagnosticMessage(channel: String!, body: String): BmsInboxDiagnosticMessageResult!
    bmsSendRestockNotification(id: ID!, body: String!): BmsRestockSendResult!
    bmsCancelRestockSubscription(id: ID!): Boolean!
    # แจ้งลูกค้าที่ READY_TO_NOTIFY ทั้งหมดในครั้งเดียว ด้วยข้อความ template (ปุ่ม "แจ้งทั้งหมด")
    bmsSendAllReadyRestockNotifications: BmsRestockSendAllResult!
    bmsReviewAiQualityCase(id: ID!, verdict: String!, category: String!, note: String): BmsAiQualityCaseDetail!
    bmsDismissAiQualityCase(id: ID!): BmsAiQualityCaseDetail!

    # ===== BMS CRM (admin) =====
    bmsUpsertCustomer(input: BmsCustomerInput!): BmsCustomer!
    bmsSetCustomerTags(id: ID!, tags: [String!]!): Boolean!
    bmsAddCustomerAddress(id: ID!, label: String, address: String!, isDefault: Boolean, provinceCode: String, districtCode: String, subdistrictCode: String, postcode: String): BmsCustomerAddress!
    bmsUpdateCustomerAddress(addressId: ID!, label: String, address: String!, provinceCode: String, districtCode: String, subdistrictCode: String, postcode: String): BmsCustomerAddress!
    bmsSetDefaultCustomerAddress(addressId: ID!): BmsCustomerAddress!
    bmsDeleteCustomerAddress(addressId: ID!): Boolean!
    bmsDeleteCustomer(id: ID!): Boolean!
    bmsMergeCustomers(keepId: ID!, mergeId: ID!, review: BmsCustomerMergeReviewInput): Boolean!

    # ===== BMS AI Assistant (staff) — ตอบด้วย tool-calling; A3 คืน proposal ให้กดยืนยันเอง =====
    bmsAssistant(message: String!, history: [BmsAssistantTurn!]): BmsAssistantResult!
    bmsWorkAssistant(input: BmsWorkAssistantInput!): BmsWorkAssistantResult!
    bmsPharmacyAssistantTest(message: String!, session: BmsPharmacyAssistantSessionInput): BmsPharmacyAssistantResult!
    bmsCreatePharmacyLabOrder(items: [BmsPharmacyLabCartItemInput!]!): BmsReorderResult!
    bmsSeedPharmacyQueueDemo(protocolKey: String, answers: JSON, transcript: JSON): BmsSeedPharmacyQueueDemoResult!
    bmsUpsertEmergencyFacility(input: BmsEmergencyFacilityInput!): BmsEmergencyFacility!
    bmsDeactivateEmergencyFacility(id: ID!, confirmed: Boolean!): Boolean!
    bmsUpsertStoreProfile(input: BmsStoreProfileInput!): BmsStoreProfile!   # ตั้งค่าข้อมูลร้าน/ค่าส่ง
    bmsUpdateOnboardingProgress(completed: [String!], skipped: [String!], dismissed: Boolean): BmsOnboardingProgress!
    """Display only: never changes permissions, stock or data. null = show the full menu again."""
    bmsSetBusinessModules(modules: [String!]): BmsBusinessModules!
    """Explicit opt-in server-side module access; requires confirmed=true and never removes enabled modules."""
    bmsSetBusinessModuleAccess(modules: [String!]!, confirmed: Boolean!): BmsBusinessModules!
    bmsUpsertStoreCapability(capability: String!, enabled: Boolean!, config: JSON): BmsStoreCapability!
    bmsResetStoreCapability(capability: String!): BmsStoreCapability!
    bmsUpsertProductStockPolicy(input: BmsProductStockPolicyInput!): BmsProductStockPolicy!
    bmsUpsertProductRecipe(input: BmsProductRecipeInput!): BmsProductRecipe!
    "commit: false only previews. A commit needs the previewToken of the preview the person confirmed, and writes everything or nothing."
    bmsImportRecipeWorkbook(cells: [BmsRecipeWorkbookCellInput!]!, commit: Boolean = false, previewToken: String, updateCostSkus: [String!], acknowledgeWarnings: Boolean): BmsRecipeWorkbookResult!
    bmsReviewOperatingCost(input: BmsOperatingCostReviewInput!): BmsOperatingCostReviewResult!
    bmsSaveRestaurantLaunchScenario(input: BmsRestaurantLaunchSaveInput!): BmsRestaurantLaunchSaveResult!
    bmsSaveBuffetPackage(input: JSON!): BmsBuffetResult!
    bmsSetBuffetPackageStatus(input: JSON!): BmsBuffetResult!
    bmsCreateBuffetHeadProduct(input: JSON!): BmsBuffetResult!
    bmsSaveBuffetPlan(input: JSON!): BmsBuffetResult!
    bmsPublishBuffetPrice(input: JSON!): BmsBuffetResult!
    bmsOpenBuffetRun(input: JSON!): BmsBuffetResult!
    bmsMoveBuffetRun(input: JSON!): BmsBuffetResult!
    bmsIssueBuffetStock(input: JSON!): BmsBuffetResult!
    bmsReturnBuffetStock(input: JSON!): BmsBuffetResult!
    bmsWasteBuffetStock(input: JSON!): BmsBuffetResult!
    bmsLinkBuffetMovement(input: JSON!): BmsBuffetResult!
    bmsRecordBuffetEntry(input: JSON!): BmsBuffetResult!
    bmsVoidBuffetEntry(input: JSON!): BmsBuffetResult!
    bmsCreatePayrollRuleSet(input: JSON!): BmsPayrollResult!
    bmsApprovePayrollRuleSet(input: JSON!): BmsPayrollResult!
    bmsAddPayrollRate(input: JSON!): BmsPayrollResult!
    "Takes back a pay rate entered by mistake while its months are still open."
    bmsVoidPayrollRate(input: JSON!): BmsPayrollResult!
    bmsAddPayrollHoliday(input: JSON!): BmsPayrollResult!
    bmsRemovePayrollHoliday(input: JSON!): BmsPayrollResult!
    bmsRecordPayrollTimeEntry(input: JSON!): BmsPayrollResult!
    bmsImportRosterTimeEntries(input: JSON!): BmsPayrollResult!
    bmsConfirmPayrollTimeEntry(input: JSON!): BmsPayrollResult!
    bmsVoidPayrollTimeEntry(input: JSON!): BmsPayrollResult!
    bmsComputePayrollRun(input: JSON!): BmsPayrollResult!
    bmsApprovePayrollRun(input: JSON!): BmsPayrollResult!
    bmsVoidPayrollRun(input: JSON!): BmsPayrollResult!
    bmsSaveCostAllocation(input: BmsCostAllocationSaveInput!): BmsCostAllocationSaveResult!
    bmsUpsertProductModifier(input: BmsProductModifierInput!): BmsProductModifier!
    # ส่งรายการว่าง = เลิกเป็นสินค้าชุด (is_bundle ถูก derive จากรายการนี้เสมอ)
    bmsSetProductBundleItems(bundleSku: String!, items: [BmsBundleItemInput!]!): [BmsBundleItem!]!
    bmsUpdateKitchenTicketStatus(id: ID!, status: String!): BmsKitchenTicket!
    bmsUpdateKitchenTicketsStatus(ids: [ID!]!, status: String!): [BmsKitchenTicket!]!
    bmsUpsertKitchenStationSla(station: String!, warnMinutes: Int!, lateMinutes: Int!): BmsKitchenStationSla!
    bmsClearKitchenStationSla(station: String!): Boolean!
    bmsCreateKitchenStation(input: BmsKitchenStationInput!): BmsKitchenStation!
    bmsUpdateKitchenStation(id: ID!, input: BmsKitchenStationInput!): BmsKitchenStation!
    """ปิดใช้งาน ไม่ใช่ลบ — force = ปิดทั้งที่ยังมีสินค้าเปิดขายผูกอยู่"""
    bmsArchiveKitchenStation(id: ID!, force: Boolean = false): BmsKitchenStation!
    bmsRecordInventoryWastage(input: BmsInventoryWastageInput!): BmsInventoryWastageResult!
    bmsUpdateMyTenant(name: String, slug: String): BmsTenantInfo!          # แก้ชื่อร้าน/slug (Administrator ของร้าน)
    bmsGenerateReport(input: BmsGenerateReportInput!): BmsGenerateReportResult!   # permission report.view
    bmsEmailReport(fileId: Int!, to: String!, subject: String, historyRequestId: ID): BmsEmailReportResult!   # permission report.email — ปุ่ม Confirm ของ proposal email_report (A3) เท่านั้น
    bmsUpsertCoupon(input: BmsCouponInput!): BmsCoupon!    # สร้าง/แก้โค้ดส่วนลด (permission coupon.manage)
    bmsDeleteCoupon(id: ID!): Boolean!
    # โปรโมชันต่อสินค้า: หนึ่งขอบเขต (สินค้า × สาขา/ทั้งร้าน) มีโปร active ได้ทีละหนึ่ง
    # บันทึกซ้ำ = แก้ของเดิมในขอบเขตนั้น ไม่ใช่เพิ่มตัวที่สอง (permission product.edit)
    bmsUpsertProductPromotion(input: BmsProductPromotionInput!): BmsProductPromotion!
    bmsReplaceProductPriceTiers(input: BmsReplacePriceTiersInput!): [BmsProductPriceTier!]!
    bmsDeactivateProductPromotion(id: ID!): Boolean!
    bmsAssignCouponToCustomer(customerId: ID, channel: String, customerRef: String, conversationId: ID, code: String!, note: String): Boolean!   # แจกคูปองเข้ากระเป๋าลูกค้าโดยตรง (permission coupon.manage)

    # ===== BMS membership + แต้มสะสม (7.96) =====
    bmsUpdateLoyaltySettings(input: BmsLoyaltySettingsInput!): BmsLoyaltySettings!   # permission loyalty.settings
    bmsUpsertMembershipTier(input: BmsMembershipTierInput!): BmsMembershipTier!
    bmsDeleteMembershipTier(id: ID!): BmsTierDeleteResult!          # ยังมีสมาชิกอยู่ = ปิดใช้งานแทนลบ
    bmsEnrollMember(phone: String!, name: String): BmsEnrollMemberResult!   # permission member.manage
    bmsAdjustLoyaltyPoints(customerId: ID!, points: Int!, note: String!, idempotencyKey: String!): BmsLoyaltyBalance!   # permission loyalty.adjust — ต้องมีเหตุผล
    bmsReviewMemberTier(customerId: ID): BmsTierReviewResult!       # ไม่ส่ง customerId = ทบทวนทุกคน
    bmsExpireLoyaltyPoints: BmsLoyaltyExpireResult!                 # ยังไม่มี cron จริง ต้องกดเอง

    # ===== BMS RBAC (admin) =====
    bmsSetRolePermissions(roleId: ID!, permissions: [String!]!, confirmed: Boolean!): Boolean!

    # ===== BMS settings / channels (admin) =====
    bmsUpsertChannel(channel: String!, accessToken: String, channelSecret: String, webhookVerifyToken: String, externalAccountId: String, active: Boolean): Boolean!
    bmsTestChannel(channel: String!): BmsTestChannelResult!
    bmsPublishMessengerProfile(input: BmsMessengerProfileInput!): BmsMessengerProfile!
    bmsUpsertReportSubscription(input: BmsUpsertReportSubscriptionInput!): BmsReportSubscription!
    bmsSendTestReportNow: BmsSendReportResult!

    # ===== BMS Follow-up Automation (MVP core) =====
    bmsUpsertFollowupRule(input: BmsFollowupRuleInput!): BmsFollowupRule!
    bmsDeleteFollowupRule(id: ID!): Boolean!
    bmsRunFollowupsNow: BmsFollowupRunResult!

    # ===== AI Pharmacy Intake Assistant =====
    bmsAssignPharmacist(assessmentId: ID!, pharmacistUserId: ID!): BmsPharmacyAssessment!
    bmsStartPharmacistReview(assessmentId: ID!): BmsPharmacyAssessment!
    bmsRequestMoreInformation(assessmentId: ID!, expectedVersion: Int!, fields: [String!]!, note: String): BmsPharmacyAssessment!
    bmsApproveAssessment(assessmentId: ID!, expectedVersion: Int!, pharmacistResponse: String!, orderDraft: JSON): BmsPharmacyAssessment!
    """แนบหลักฐานทางคลินิกจากหน้าคิว (เภสัชกร) — รูปอัปโหลดผ่าน REST ไม่ผ่าน GraphQL"""
    bmsPharmacyAddClinicalEvidence(assessmentId: ID!, kind: String!, textValue: String!): BmsPharmacyClinicalEvidence!
    """ลบหลักฐาน (soft delete — ยังตรวจย้อนได้ว่าใครลบ)"""
    bmsPharmacyDeleteClinicalEvidence(id: ID!): Boolean!
    bmsRejectAssessment(assessmentId: ID!, expectedVersion: Int!, reason: String!): BmsPharmacyAssessment!
    bmsReferAssessmentToDoctor(assessmentId: ID!, expectedVersion: Int!, reason: String!): BmsPharmacyAssessment!
    bmsEscalateAssessmentToEmergency(assessmentId: ID!, reason: String!): BmsPharmacyAssessment!
    bmsEditAssessmentSummary(assessmentId: ID!, summaryText: String!): BmsPharmacyAssessment!
    bmsEditPharmacistDecisionNotes(assessmentId: ID!, expectedVersion: Int!, decisionNotes: String!): BmsPharmacyAssessment!
    bmsManualFillAssessmentFields(assessmentId: ID!, fields: JSON!): BmsPharmacyAssessment!
    bmsGenerateMedicationSuggestions(assessmentId: ID!): BmsPharmacyAssessment!
    bmsSoftDeleteAssessment(assessmentId: ID!): Boolean!
    bmsSetPharmacistLicense(userId: ID!, isLicensedPharmacist: Boolean!, licenseNo: String, confirmed: Boolean!): Boolean!
    bmsRecordPharmacyConsent(assessmentId: ID!, status: String!, consentVersion: String!): BmsPharmacyAssessment!
    bmsUpsertPharmacyProtocol(input: BmsPharmacyProtocolInput!): BmsPharmacyProtocol!
    bmsSubmitPharmacyProtocolForReview(id: ID!): BmsPharmacyProtocol!
    bmsReviewPharmacyProtocol(id: ID!, decision: String!): BmsPharmacyProtocol!
    bmsSetPharmacyProtocolEnabled(id: ID!, enabled: Boolean!): BmsPharmacyProtocol!
    bmsSavePharmacyGuidanceDraft(code: String!, locale: String!, body: String!): BmsPharmacyGuidanceTemplate!
    bmsSeedPharmacyGuidanceDrafts: Int!
    "Licensed pharmacist only (users.is_licensed_pharmacist); version pins the text that was read"
    bmsApprovePharmacyGuidance(id: ID!, version: Int!): BmsPharmacyGuidanceTemplate!
    bmsRetirePharmacyGuidance(id: ID!): BmsPharmacyGuidanceTemplate!
    bmsUpsertPharmacyProductPolicy(input: BmsPharmacyProductPolicyInput!): BmsPharmacyProductPolicy!
    bmsSubmitPharmacyProductPolicyForReview(productSku: String!): BmsPharmacyProductPolicy!
    bmsReviewPharmacyProductPolicy(productSku: String!, decision: String!): BmsPharmacyProductPolicy!
    bmsApplyMasterDrugSuggestion(productSku: String!, masterDrugCode: String!): BmsPharmacyProductPolicy!
    bmsSetAiKey(apiKey: String, model: String, provider: String): Boolean!
    bmsRemoveAiKey: Boolean!
    bmsTestAiKey: BmsTestAiKeyResult!
    bmsAdjustAiCredits(amount: Int!, note: String): Boolean!
    bmsReadAiLimitNotification(id: ID!): Boolean!
    bmsTestPlatformAiKey(provider: String): BmsTestAiKeyResult!
    # ยิงทดสอบ anthropic/deepseek/qwen พร้อมกันแล้วคืนสถานะล่าสุดทั้งหมด — ใช้กับปุ่ม
    # "ตรวจสอบทั้งหมดตอนนี้" ในหน้า /admin/env (ไม่ต้องรอ cron ที่ยังไม่ได้ตั้ง schedule)
    bmsCheckAllAiProviderHealth: [BmsAiProviderHealth!]!
    bmsEmitInboxDiagnosticEvent(channel: String!, probeId: ID!): BmsInboxDiagnosticEventResult!

    # ===== Dev SQL Console (platform admin only) =====
    bmsRunReadOnlySql(sql: String!): BmsSqlResult!   # SELECT/WITH เท่านั้น, ใช้ได้ทุก env
    bmsRunSql(sql: String!): BmsSqlResult!           # เขียนได้ — ปิดใช้งานเมื่อ NODE_ENV=production เสมอ
    bmsRunSandboxedJs(code: String!): BmsJsConsoleResult! # JS sync sandbox + console.log — non-production only
    bmsSendTestEmail(to: String!, html: String): BmsTestEmailResult!

    # ===== BMS SaaS: signup (public) + billing (admin) =====
    bmsSignup(shopName: String!, name: String, email: String!, password: String!, businessArchetype: String): BmsSignupResult!
    bmsSignupWithSocial(shopName: String!, businessArchetype: String, provider: String!, accessToken: String!): BmsSignupResult!
    bmsVerifyShopSignup(token: String!): BmsVerifyShopSignupResult!
    bmsChangePlan(planCode: String!): Boolean!

    # ===== BMS platform admin (ข้ามร้าน) =====
    bmsSetTenantActive(tenantId: ID!, active: Boolean!, confirm: Boolean!): Boolean!
    bmsSetTenantPlan(tenantId: ID!, planCode: String!, confirm: Boolean!): Boolean!
    bmsUpdateSocialAuthSetting(input: BmsSocialAuthSettingInput!, confirm: Boolean!): BmsSocialAuthSetting!
    bmsEnterTenant(tenantId: ID!): Boolean!   # drill-down เข้ามุมร้าน
    bmsExitTenant: Boolean!                   # ออกจากมุมร้าน
    bmsDeleteTenant(tenantId: ID!): Boolean!  # ลบร้านถาวร — เฉพาะร้านทดสอบ (slug ขึ้นต้น "test-")
  }
`;
