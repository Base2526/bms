'use client';

import { useCallback, useDeferredValue, useMemo, useState } from "react";
import {
  Alert,
  Anchor,
  Button,
  Card,
  Col,
  Input,
  List,
  Row,
  Space,
  Steps,
  Tag,
  Typography,
} from "antd";
import Link from "next/link";
import {
  ApiOutlined,
  CreditCardOutlined,
  CustomerServiceOutlined,
  DashboardOutlined,
  DatabaseOutlined,
  DownloadOutlined,
  FileSearchOutlined,
  HistoryOutlined,
  InboxOutlined,
  RobotOutlined,
  RocketOutlined,
  ShopOutlined,
  ShoppingCartOutlined,
  TruckOutlined,
  UserOutlined,
} from "@ant-design/icons";
// Imported from the FAQ module directly, not the catalog barrel: the barrel also pulls the
// full guide/capability catalog into this page's client bundle for no benefit here.
import { SYSTEM_FAQ } from "@/lib/bms/assistantKnowledge/faq";
import { SYSTEM_LIMITS } from "@/lib/bms/assistantKnowledge/limits";
import { useI18n } from "@/lib/i18nContext";
import { resolveBilingual, type Bilingual } from "@/lib/static-page-i18n";
import styles from "./manual.module.css";
import GuideLinks from "@/components/learning/GuideLinks";

const { Title, Paragraph, Text } = Typography;

type PersonaKey = "owner" | "staff" | "ops";
type FlowKey = "products" | "orders" | "payment" | "shipping";

const ROUTES = {
  operations: "/admin/operations",
  clinic: "/admin/clinic",
  gettingStarted: "/admin/getting-started",
  dashboard: "/admin/dashboard",
  inbox: "/admin/inbox",
  mentions: "/admin/inbox/mentions",
  products: "/admin/products",
  productSpecs: "/admin/product-specs",
  weightedPrices: "/admin/weighted-prices",
  productPacks: "/admin/product-packs",
  productLabels: "/admin/product-labels",
  purchase: "/admin/purchase",
  fishIntake: "/admin/fish-intake",
  fishOwner: "/admin/fish-owner",
  orders: "/admin/orders",
  returnRequests: "/admin/return-requests",
  quotations: "/admin/quotations",
  payment: "/admin/payment",
  shipment: "/admin/shipment",
  coupons: "/admin/coupons",
  promotions: "/admin/promotions",
  followupRules: "/admin/followup-rules",
  followupQueue: "/admin/followup-queue",
  retentionCampaigns: "/admin/retention-campaigns",
  buffet: "/admin/buffet",
  restaurantPlanning: "/admin/restaurant-planning",
  restaurantTemplates: "/admin/restaurant-templates",
  payroll: "/admin/payroll",
  pharmacyIntakeLab: "/admin/pharmacy-intake-lab",
  pharmacyQueue: "/admin/pharmacy-queue",
  pharmacyProtocols: "/admin/pharmacy-protocols",
  pharmacyGuidance: "/admin/pharmacy-guidance",
  pharmacistLicenses: "/admin/pharmacy-protocols/licenses",
  settings: "/admin/settings",
  reports: "/admin/reports",
  billing: "/admin/billing",
  aiQuality: "/admin/ai-quality",
  aiHistory: "/admin/ai-history",
  assistant: "/admin/assistant",
  customers: "/admin/customers",
  users: "/admin/users",
  permissions: "/admin/permissions",
  audit: "/admin/audit",
  architecture: "/admin/architecture",
  tenants: "/admin/tenants",
  retailLocalLicenses: "/admin/retail-local-licenses",
  localLicense: "/admin/retail-local-license",
  retailLocalReleases: "/admin/retail-local-releases",
  retailLocalRuntimeReleases: "/admin/retail-local-runtime-releases",
  installerReports: "/admin/installer-reports",
  reportSchedule: "/admin/report-schedule",
  roles: "/admin/roles",
  files: "/admin/files",
  logs: "/admin/logs",
  mailLog: "/admin/mail-log",
  supportTickets: "/admin/support-tickets",
  supportDiagnostics: "/admin/support-diagnostics",
  operationsSchedule: "/admin/operations-schedule",
  systemHealth: "/admin/system-health",
  uiJourneys: "/admin/ui-journeys",
  videoGuide: "/admin/video-guide",
  env: "/admin/env",
  devSqlConsole: "/admin/dev/sql-console",
  fakeData: "/admin/dev/fake",
  playground: "/admin/playground",
  locations: "/admin/locations",
  revisions: "/admin/revisions",
  restock: "/admin/restock-subscriptions",
  realtimeDiagnostics: "/admin/inbox/realtime-diagnostics",
  profile: "/admin/profile",
  pos: "/pos",
  posDevices: "/admin/pos-devices",
  posReadiness: "/admin/pos-readiness",
  loyalty: "/admin/loyalty",
  commission: "/admin/commission",
  stockTransfers: "/admin/stock-transfers",
  branchRequisitions: "/admin/branch-requisitions",
  stockCounts: "/admin/stock-counts",
  openingStock: "/admin/opening-stock",
  receivables: "/admin/receivables",
  taxDocuments: "/admin/tax-documents",
  expenses: "/admin/expenses",
  bankReconciliation: "/admin/bank-reconciliation",
  kitchen: "/admin/kitchen",
  restaurantFloor: "/admin/restaurant-floor",
  retailKiosk: "/admin/retail-kiosk",
  deliveryPlatforms: "/admin/delivery-platforms",
  deliveryProviderSettings: "/admin/delivery-provider-settings",
  masterData: "/admin/master-data",
  authSettings: "/admin/auth-settings",
  appDownloads: "/admin/app-downloads",
  boardGame: "/admin/board-game",
  stockModels: "/admin/stock-models",
  wastage: "/admin/wastage",
  posShifts: "/admin/pos-shifts",
  posManual: "/admin/pos-manual",
  pharmacyManual: "/admin/pharmacy-manual",
  manual: "/admin/manual",
  posts: "/admin/posts",
} as const;

const PERSONA_HREF: Record<PersonaKey, string> = {
  owner: ROUTES.products,
  staff: ROUTES.inbox,
  ops: ROUTES.settings,
};

const L = {
  inbox: <Link href={ROUTES.inbox}>Inbox</Link>,
  products: <Link href={ROUTES.products}>Products</Link>,
  purchase: <Link href={ROUTES.purchase}>Purchase</Link>,
  orders: <Link href={ROUTES.orders}>Orders</Link>,
  payment: <Link href={ROUTES.payment}>Payment</Link>,
  shipment: <Link href={ROUTES.shipment}>Shipping</Link>,
  settings: <Link href={ROUTES.settings}>Settings</Link>,
  dashboard: <Link href={ROUTES.dashboard}>Dashboard</Link>,
  reports: <Link href={ROUTES.reports}>Reports</Link>,
  aiQuality: <Link href={ROUTES.aiQuality}>AI Quality</Link>,
  realtimeDiagnostics: <Link href={ROUTES.realtimeDiagnostics}>Realtime Diagnostics</Link>,
};

const COUPON_CONDITION_CODES = [
  "SAVE10",
  "WELCOME50",
  "FLASH100",
  "VIP25",
  "SAVE10",
  "LAST1",
  "SAVE20",
  "SAVE20",
  "OLD10",
  "USED10",
];

const COUPON_WALLET_STATES = ["ASSIGNED", "RESERVED", "REDEEMED", "EXPIRED", "REVOKED"];

const ARCHETYPE_KEYS = [
  "mini_mart",
  "fashion",
  "home_kitchen",
  "beauty_personal_care",
  "food_beverage",
  "gadgets_accessories",
  "b2b_wholesale",
  "gifts_seasonal",
  "building_materials",
  "other",
];

const MENU_META: { key: string; icon: React.ReactNode; href: string }[] = [
  { key: "dashboard", icon: <DashboardOutlined />, href: ROUTES.dashboard },
  { key: "inbox", icon: <InboxOutlined />, href: ROUTES.inbox },
  { key: "products", icon: <DatabaseOutlined />, href: ROUTES.products },
  { key: "purchase", icon: <ShoppingCartOutlined />, href: ROUTES.purchase },
  { key: "ops", icon: <CreditCardOutlined />, href: ROUTES.orders },
  { key: "crm-loyalty", icon: <UserOutlined />, href: ROUTES.customers },
  { key: "coupon-followup", icon: <CustomerServiceOutlined />, href: ROUTES.coupons },
  { key: "pharmacy", icon: <FileSearchOutlined />, href: ROUTES.pharmacyQueue },
  { key: "pos-tools", icon: <ShopOutlined />, href: ROUTES.posDevices },
  { key: "pos-live", icon: <ShopOutlined />, href: ROUTES.pos },
  { key: "branch-inventory", icon: <DatabaseOutlined />, href: ROUTES.locations },
  { key: "reports", icon: <FileSearchOutlined />, href: ROUTES.reports },
  { key: "settings", icon: <ApiOutlined />, href: ROUTES.settings },
  { key: "assistant", icon: <RobotOutlined />, href: ROUTES.assistant },
  { key: "people", icon: <UserOutlined />, href: ROUTES.profile },
  { key: "revisions", icon: <HistoryOutlined />, href: ROUTES.revisions },
  { key: "billing", icon: <CreditCardOutlined />, href: ROUTES.billing },
  { key: "platform", icon: <ApiOutlined />, href: ROUTES.architecture },
  { key: "system", icon: <FileSearchOutlined />, href: ROUTES.systemHealth },
];

type PersonaCard = { title: string; subtitle: string; items: string[]; ctaLabel: string };
type FlowCard = { title: string; path: string; summary: string; checks: string[]; tags: string[] };
type CouponCondition = { condition: string; result: string };
type ArchetypeExample = {
  label: string;
  focus: string;
  customerAsk: string;
  aiReply: string;
  backendFlow: string;
  whyItFits: string;
};
type MenuCard = { title: string; desc: string; bullets: string[] };
type PosGuideCard = { title: string; desc: string; steps: string[]; warning?: string };
type HelpRow = { title: string; answer: string };
type LimitGroup = { title: string; items: string[] };
type StepItem = { title: string; description: string };
type LinkStep = { title: string; description: React.ReactNode };
type ShortcutLink = { label: string; href: string; icon: React.ReactNode };
type OnboardingCard = { title: string; desc: string; steps: string[]; href: string; ctaLabel: string };
type SidebarMapItem = { label: string; href: string; note: string };
type SidebarMapGroup = { title: string; items: SidebarMapItem[] };
type SearchResult = { id: string; title: string; score: number; snippets: string[] };

type ManualContent = {
  heroTag: string;
  heroTitle: string;
  heroLead: string;
  heroAlertMessage: string;
  heroAlertDesc: string;
  heroCtaQuickstart: string;
  heroCtaWorkflow: string;
  heroCtaMenus: string;
  downloadLabel: string;
  heroTags: string[];
  searchPlaceholder: string;
  searchHelp: string;
  searchResultsLabel: string;
  searchNoResults: string;
  searchOpenSection: string;
  anchors: {
    hero: string;
    onboarding: string;
    quickstart: string;
    workflow: string;
    archetypes: string;
    coupons: string;
    pos: string;
    menus: string;
    sidebarMap: string;
    faq: string;
    limits: string;
    links: string;
  };
  onboardingTitle: string;
  onboardingSubtitle: string;
  onboardingCards: OnboardingCard[];
  quickstartTitle: string;
  quickstartSubtitle: string;
  personaButtons: Record<PersonaKey, string>;
  personaCards: Record<PersonaKey, PersonaCard>;
  workflowTitle: string;
  workflowSubtitle: string;
  flowButtons: Record<FlowKey, string>;
  flowCards: Record<FlowKey, FlowCard>;
  archetypesTitle: string;
  archetypesSubtitle: string;
  archetypeAlertMessage: string;
  archetypeAlertDesc: string;
  archetypeCustomerAskLabel: string;
  archetypeAiReplyLabel: string;
  archetypeBackendFlowLabel: string;
  archetypeWhyLabel: string;
  archetypeExamples: ArchetypeExample[];
  couponsTitle: string;
  couponsSubtitle: string;
  couponAlertMessage: string;
  couponAlertDesc: string;
  couponStepsTitle: string;
  couponSteps: StepItem[];
  couponWhereToSeeTitle: string;
  couponWhereToSee: string[];
  couponWalletStatesTitle: string;
  couponWalletMeanings: string[];
  couponConditionsTitle: string;
  couponConditionLabel: string;
  couponConditions: CouponCondition[];
  couponGapsTitle: string;
  couponGaps: string[];
  posTitle: string;
  posSubtitle: string;
  posAlertMessage: string;
  posAlertDesc: string;
  posBeforeOpenTitle: string;
  posBeforeOpenSteps: StepItem[];
  posDailyTitle: string;
  posGuideCards: PosGuideCard[];
  posPermissionsTitle: string;
  posPermissions: string[];
  posBoundariesTitle: string;
  posBoundaries: string[];
  posOpenLabels: string[];
  menusTitle: string;
  menusSubtitle: string;
  menuCards: MenuCard[];
  menuOpenPagePrefix: string;
  menuGroupingAlertMessage: string;
  menuGroupingAlertDesc: string;
  sidebarMapTitle: string;
  sidebarMapSubtitle: string;
  sidebarMapGroups: SidebarMapGroup[];
  faqTitle: string;
  faqSubtitle: string;
  helpRows: HelpRow[];
  limitsTitle: string;
  limitsSubtitle: string;
  limitsGroups: LimitGroup[];
  linksTitle: string;
  linksSubtitle: string;
  linkSteps: LinkStep[];
  linksAlertMessage: string;
  linksAlertDesc: string;
  sidebarTocTitle: string;
  sidebarShortcutsTitle: string;
  sidebarShortcuts: ShortcutLink[];
  sidebarNextTitle: string;
  sidebarNextItems: string[];
  noteTitle: string;
  noteBody: string;
  noteTags: string[];
};

const COUPON_CONDITIONS_TH: CouponCondition[] = [
  { condition: "ลด 10%, active, ยังไม่หมดอายุ, quota เหลือ, ลูกค้ายังไม่เกิน per-customer limit, ยอดถึงขั้นต่ำ", result: "ผ่าน: ระบบเพิ่มเข้ากระเป๋าคูปองและแนบลิงก์ให้ลูกค้าเปิดดูได้ ตอนสร้างออเดอร์ backend จะลดราคาจริงใน transaction เดียวกับการจองสต็อก" },
  { condition: "ลด 50 บาท, ไม่มีขั้นต่ำ, แจกเข้ากระเป๋าลูกค้าแล้ว", result: "ผ่าน: ลูกค้าถามว่ามีคูปองอะไร ระบบดึงจาก wallet แล้วตอบโค้ดนี้ก่อนคูปองทั่วไป" },
  { condition: "ลด 100 บาท, ตั้งวันเริ่มใช้เป็นพรุ่งนี้", result: "ไม่ผ่านก่อนเวลาเริ่ม: AI/ฟอร์มสร้างออเดอร์ต้องบอกว่าโค้ดยังไม่เริ่มใช้ได้ และไม่สร้างออเดอร์ครึ่ง ๆ กลาง ๆ" },
  { condition: "ลด 25%, ขั้นต่ำ 1,000 บาท, ตะกร้าปัจจุบัน 850 บาท", result: "ไม่ผ่าน: ระบบบอกว่ายอดยังไม่ถึงขั้นต่ำ และยังไม่ mark เป็น redeemed" },
  { condition: "per-customer limit = 1 และลูกค้าเคยใช้กับออเดอร์ที่ไม่ถูกยกเลิกแล้ว", result: "ไม่ผ่าน: ระบบบอกว่าใช้ครบจำนวนที่กำหนดแล้ว แม้ quota รวมของร้านยังเหลือ" },
  { condition: "max redemptions เต็มแล้ว หรือ remainingRedemptions = 0", result: "ไม่ผ่าน: ระบบตอบว่าโค้ดถูกใช้ครบจำนวนแล้ว และเสนอคูปองอื่นที่ยังใช้ได้ถ้ามี" },
  { condition: "ลูกค้าได้รับคูปองใน wallet แล้วสร้างออเดอร์ แต่ยังไม่จ่ายเงิน", result: "สถานะเป็น RESERVED และผูก order id ไว้: ถ้า order ถูก cancel หรือหมดเวลาจ่าย ระบบคืน quota และย้อนกลับเป็น ASSIGNED" },
  { condition: "ลูกค้าส่งสลิปผิดแล้ว payment ถูก reject แต่ order ยังเปิดอยู่", result: "ยังไม่คืนคูปองทันที: ลูกค้ายังส่งสลิปใหม่ได้ คูปองจะคืนเมื่อ order ถูก cancel หรือ auto-release เท่านั้น" },
  { condition: "คูปองหมดอายุหลังแจกเข้ากระเป๋าแล้ว", result: "สถานะเป็น EXPIRED เมื่อระบบอ่าน wallet ครั้งถัดไป: ลูกค้ายังเห็นประวัติได้ แต่ใช้ไม่ได้" },
  { condition: "คูปองเคยถูกใช้/ผูกกับออเดอร์แล้ว", result: "ลบหรือ rename ไม่ได้: ให้ปิด active แทน เพื่อเก็บประวัติและยอดในออเดอร์เก่าให้ trace ได้" },
];

const COUPON_WHERE_TO_SEE_TH: string[] = [
  "Inbox > Customer 360: ใช้ดูระหว่างคุยกับลูกค้า เห็นคูปองของลูกค้า, ตะกร้าปัจจุบัน, ออเดอร์ล่าสุด, และปุ่มแจกคูปองให้ลูกค้าคนนี้",
  "Customers (CRM): กดขยายแถวลูกค้าเพื่อดู coupon wallet, สถานะ, วันหมดอายุ, เหตุผลที่ใช้ไม่ได้, และ order id ที่เกี่ยวข้อง",
  "Coupons: ใช้จัดการ master coupon และกดจำนวน 'ใช้ไปแล้ว' เพื่อดูว่าโค้ดนี้ถูกใช้กับ order ไหน/ลูกค้าคนไหน",
  "Dashboard: ใช้ดูภาพรวมเดือนนี้ว่าส่วนลดถูกแจกไปเท่าไร ใช้กี่ครั้ง และ top coupon codes คืออะไร",
];

const COUPON_WALLET_MEANINGS_TH: string[] = [
  "ร้านแจกคูปองเข้ากระเป๋าลูกค้าแล้ว ลูกค้าเปิดลิงก์กระเป๋าคูปองเพื่อดูรายละเอียดได้ทันที",
  "คูปองถูกผูกกับออเดอร์ที่สร้างแล้วและยังรอจ่าย/ดำเนินการอยู่",
  "ออเดอร์เข้าสู่ path ที่จ่ายเงินจริงแล้ว คูปองถือว่าใช้สำเร็จ",
  "คูปองหมดอายุแล้ว ใช้ไม่ได้ แต่ยังเก็บประวัติใน wallet",
  "ร้านยกเลิกสิทธิ์ของลูกค้าคนนี้โดยเฉพาะ ใช้ไม่ได้ แม้ master coupon ยัง active",
];

const COUPON_GAPS_TH: string[] = [
  "ตอนนี้มี lifecycle ต่อคนต่อคูปองแล้ว (assigned / reserved / redeemed / expired / revoked) แต่ยังไม่มีหน้ารวมสำหรับทีมการตลาดที่ดึงกลุ่มลูกค้าตาม state แบบ bulk campaign",
  "ยังไม่มีมุมมอง “คูปองใกล้หมดอายุของลูกค้าคนนี้ทั้งหมด” เป็นหน้าหรือ query แยกสำหรับงาน campaign แม้ AI จะอ่านจาก wallet ได้แล้ว",
  "ยังไม่รองรับ coupon เฉพาะสินค้า, หมวดหมู่, ช่องทาง, หรือ stack หลายใบในออเดอร์เดียว",
  "ถ้าลูกค้ายังไม่มี identity/customer_id ใน CRM ระบบยังเช็กได้แค่ quota รวมและเวลา แต่ยังนับ per-customer history แบบเต็มไม่ได้จนกว่าจะผูกตัวตนลูกค้า",
];

const ARCHETYPE_EXAMPLES_TH: ArchetypeExample[] = [
  {
    label: "Mini Mart / Grocery",
    focus: "ลูกค้าซื้อซ้ำเร็ว ถามของพร้อมส่ง ราคาโปร และของหมดบ่อย",
    customerAsk: "มีมาม่าต้มยำลัง 6 ซองไหม ถ้ามีเอา 3 แพ็ก แล้วโค้ก 1.25 ลิตร 2 ขวด",
    aiReply:
      "ได้ค่ะ เดี๋ยวเช็กสต็อกสินค้าที่พร้อมขายก่อน ถ้าครบจะสรุปยอดและสร้างออเดอร์ให้ทันที ถ้าของบางตัวหมด ระบบควรเสนอสินค้าใกล้เคียงหรือชวนกดแจ้งเมื่อของเข้าแทน",
    backendFlow: "search/browse สินค้า -> เช็กสต็อก -> สร้างออเดอร์ -> รับชำระ -> นัดส่งหรือรับเอง",
    whyItFits: "เหมาะกับ flow สั่งไว ตัดสินใจไว และใช้ restock queue ช่วยเก็บยอดจากสินค้าหมดชั่วคราว",
  },
  {
    label: "Fashion & Apparel",
    focus: "ลูกค้าถามไซซ์ สี แมตช์ลุค และอยากรู้ว่าสินค้าคล้ายกันมีไหม",
    customerAsk: "เดรสสีดำรุ่นนี้มีไซซ์ M ไหม ถ้าไม่มีช่วยแนะนำทรงใกล้เคียงให้หน่อย",
    aiReply:
      "ได้ค่ะ เดี๋ยวเช็กไซซ์ M ของรุ่นนี้ก่อน ถ้าหมดจะเสนอรุ่นทรงใกล้เคียงที่ยังมีสต็อก และถ้าลูกค้าอยากรอรุ่นเดิม ระบบควรขอความยินยอมเพื่อแจ้งเมื่อของเข้า",
    backendFlow: "เช็ก stock ต่อ variant -> หา alternative -> restock opt-in -> สร้างออเดอร์เมื่อเลือกได้",
    whyItFits: "บริบทแฟชั่นต้องตอบเรื่องตัวเลือกแทนสินค้าเดิมและเปลี่ยน stock-out ให้เป็นโอกาสขายกลับมา",
  },
  {
    label: "Home & Kitchen",
    focus: "ลูกค้ามักเทียบขนาด วัสดุ และซื้อเป็นชุดมากกว่าชิ้นเดียว",
    customerAsk: "จานเซรามิก 10 นิ้วมีแบบเข้าไมโครเวฟได้ไหม แล้วถ้าซื้อ 6 ใบมีราคาชุดหรือเปล่า",
    aiReply:
      "ได้ค่ะ เดี๋ยวช่วยดูรุ่นที่เข้าไมโครเวฟได้และเทียบตัวเลือกให้ก่อน จากนั้นค่อยแนะนำ bundle หรือจำนวนที่คุ้มที่สุด ถ้ารุ่นที่ต้องการหมด ระบบควรเก็บคิวแจ้งของเข้าไว้ได้",
    backendFlow: "ค้นหาตามคุณสมบัติ -> แนะนำ bundle/ทางเลือก -> เช็กสต็อก -> สร้างออเดอร์หรือ restock queue",
    whyItFits: "ร้านกลุ่มนี้เด่นเรื่องการเปรียบเทียบสินค้าและการเพิ่มยอดต่อบิลผ่านชุดสินค้า",
  },
  {
    label: "Beauty & Personal Care",
    focus: "เน้นคำแนะนำเชิง consultative เช่น สภาพผิว routine และสินค้าใช้คู่กัน",
    customerAsk: "ผิวแพ้ง่าย เป็นสิวง่าย มีเซ็ตล้างหน้า-บำรุงที่อ่อนโยนไหม",
    aiReply:
      "ได้ค่ะ เดี๋ยวคัดสินค้าที่ตรงบริบทผิวแพ้ง่ายจากรายการที่ร้านมีจริงก่อน แล้วค่อยแนะนำเป็น routine สั้น ๆ พร้อมเช็กว่าสินค้าครบชุดหรือมีตัวไหนควรเปิด restock notification ไว้",
    backendFlow: "recommend/browse สินค้า -> cross-sell เป็น routine -> เช็ก stock -> สร้างออเดอร์หรือเปิด restock",
    whyItFits: "AI ช่วยขายแบบแนะนำเป็นชุดได้ดี และ restock ช่วยรักษาลูกค้าที่กลับมาซื้อซ้ำเป็นประจำ",
  },
  {
    label: "Food & Beverage",
    focus: "ลูกค้าคาดหวังการตอบเร็ว คล้ายสั่งเมนูหน้าร้าน แต่ระบบยังยึด flow สินค้า-ออเดอร์ปกติ",
    customerAsk: "พิซซ่าฮาวายเอียนถาดกลางวันนี้มีไหม เพิ่มชีสได้หรือเปล่า",
    aiReply:
      "ได้ค่ะ เดี๋ยวเช็กเมนูที่เปิดขายอยู่ก่อน ถ้ามีจะสรุปรายการและยอดให้ทันที แต่คำตอบต้องอิงสินค้าที่มีจริงใน catalog และไม่ควรสัญญาความสามารถ POS เฉพาะทางที่ระบบยังไม่รองรับ",
    backendFlow: "Food & Beverage ใช้ออเดอร์สินค้าปกติ; ถ้าต้องใช้โต๊ะ รอบสั่ง QR และ KDS ให้ตั้งร้านเป็น Restaurant ตั้งแต่เริ่ม",
    whyItFits: "Restaurant รองรับ DELIVERY/PICKUP ตามสาขา: รับเองใช้ชื่อและเบอร์โทร ไม่ต้องมีที่อยู่หรือค่าส่ง ชำระแล้วต้องรอพนักงานรับออเดอร์ ก่อนส่งมอบให้ตรวจผู้รับและกดส่งมอบที่ร้าน การชำระเงินไม่แปลว่าอาหารพร้อม",
  },
  {
    label: "Gadgets & Accessories",
    focus: "ลูกค้าถามเรื่องความเข้ากันได้ รุ่นเครื่อง และของเสริมที่เกี่ยวข้อง",
    customerAsk: "เคส iPhone 15 Pro มีไหม แล้วมีกระจกกับสายชาร์จที่ใช้ด้วยกันได้แนะนำไหม",
    aiReply:
      "ได้ค่ะ เดี๋ยวเช็กเคสที่ตรงรุ่นก่อน แล้วค่อยเสนออุปกรณ์เสริมที่เข้ากันได้จริง ถ้ารุ่นที่ต้องการหมด ระบบควรเสนอทางเลือกหรือชวนสมัครแจ้งเมื่อของเข้าแทนการปล่อยบทสนทนาจบ",
    backendFlow: "ค้นหาตาม compatibility -> cross-sell accessories -> เช็ก stock -> restock capture หรือสร้างออเดอร์",
    whyItFits: "สินค้ากลุ่มนี้เหมาะกับ AI ที่ช่วยทั้งตอบเรื่องรุ่นและดันยอดด้วยสินค้าเสริม",
  },
  {
    label: "B2B / Wholesale",
    focus: "ลูกค้าถามจำนวนมาก ราคาเหมาส่ง เอกสาร และการซื้อซ้ำรอบถัดไป",
    customerAsk: "ถ้าสั่งแก้วพลาสติก 1,000 ใบมีราคาส่งไหม ออกใบเสนอราคาให้ก่อนได้หรือเปล่า",
    aiReply:
      "ได้ค่ะ เดี๋ยวเช็กสินค้าที่มีและสรุปจำนวนก่อน จากนั้นระบบควรพาไปสู่การออกใบเสนอราคา/ใบแจ้งหนี้และให้ทีมตามงานต่อในหลังบ้าน มากกว่าปิดด้วยข้อความแนะนำสินค้าสั้น ๆ",
    backendFlow: "เช็ก catalog/stock -> สรุปจำนวน -> quotation/invoice -> order -> payment -> shipping",
    whyItFits: "เหมาะกับ use case ที่ conversation ต้องต่อยอดไปเอกสารและกระบวนการขายหลังบ้านจริง",
  },
  {
    label: "Gifts & Seasonal",
    focus: "ลูกค้าซื้อเป็นโอกาส เช่น ของขวัญปีใหม่ วันเกิด และต้องการเซ็ตพร้อมโปรโมชัน",
    customerAsk: "อยากได้ชุดของขวัญงบไม่เกิน 1,500 บาท ส่งให้เพื่อนวันเกิดได้ไหม",
    aiReply:
      "ได้ค่ะ เดี๋ยวช่วยคัดสินค้าที่เหมาะกับงบและโอกาสให้ก่อน แล้วค่อยแนะนำชุดที่พร้อมขายจริง พร้อมเช็กสต็อก ค่าจัดส่ง และคูปองที่ใช้ได้ ถ้าของชุดฮิตหมด ระบบควรชวนเข้าคิวรอของเข้า",
    backendFlow: "discover ตาม budget/occasion -> bundle + coupon -> เช็ก stock -> order/payment/shipping หรือ restock",
    whyItFits: "ใช้โชว์ความสามารถ AI ในการคัดสินค้าเชิงบริบทและใช้คูปอง/seasonality ช่วยปิดการขาย",
  },
  {
    label: "Building Materials",
    focus: "ลูกค้าถามสเปก หน่วยถุง/พาเลท ราคาโครงการ และค่าส่งหน้างาน",
    customerAsk: "ปูน 50 กก. หนึ่งพาเลทมีเท่าไร ส่งเข้าหน้างานได้ไหม",
    aiReply:
      "ขอเช็กแพ็กที่ร้านเผยแพร่ สต็อก และข้อมูลหน้างานก่อนค่ะ ถ้าค่าส่งยังไม่ทราบ จะให้พนักงานสรุปใบเสนอราคาโดยไม่ยืนยันยอดรวมล่วงหน้า",
    backendFlow: "เช็ก SKU/pack/สต็อกที่เผยแพร่ -> พนักงานทำใบเสนอราคา -> อนุมัติ/รับคำตอบ -> แปลงออร์เดอร์และตรวจสต็อกซ้ำ",
    whyItFits: "ต้องยืนยันหน่วยและสเปกจากข้อมูลจริง งานตัดม้วน/ส่งหลายเที่ยวยังไม่รองรับครบ",
  },
  {
    label: "Other",
    focus: "ใช้เมื่อร้านยังไม่ชัดว่าจะอยู่กลุ่มไหน หรือมีหลายรูปแบบผสมกัน",
    customerAsk: "ร้านนี้ขายอะไรเด่นสุด แล้วสั่งยังไง",
    aiReply:
      "ได้ค่ะ เดี๋ยวแนะนำสินค้าที่พร้อมขายจากข้อมูลจริงของร้านก่อน แล้วค่อยพาลูกค้าไปสู่ขั้นเช็กสต็อก สร้างออเดอร์ หรือเก็บคิวรอของเข้าเมื่อเหมาะสม",
    backendFlow: "เริ่มจาก catalog จริง -> ถามต่อเฉพาะข้อมูลที่ขาด -> order/restock/payment/shipping",
    whyItFits: "เป็นค่าเริ่มต้นปลอดภัยสำหรับร้านที่ยังไม่ได้ตั้ง archetype หรือกำลังทดลองหลายโมเดล",
  },
];

const MENU_CARDS_TH: MenuCard[] = [
  {
    title: "Dashboard",
    desc: "ดูภาพรวมวันนี้, งานค้าง, สต็อกเสี่ยง, action ที่ระบบแนะนำ และสุขภาพช่องทางขาย",
    bullets: [
      "เริ่มวันจากยอดขายวันนี้, จำนวนออเดอร์, ลูกค้า, และ low stock",
      "บัญชีที่จำกัดสาขาจะเห็นยอดเฉพาะสาขาที่มีสิทธิ์; จำนวนลูกค้านับผู้ที่มีออเดอร์ในสาขานั้น การ์ด Action Center รวมทั้งร้าน สุขภาพช่องทางและ AI จะถูกซ่อน แต่คิวงานสลิป/แพ็กที่ผูกสาขาชัดเจนยังดูได้ตามสิทธิ์",
      "กดการ์ดยอดขายเพื่อเปิดรายงานช่วงวันนี้ตามเขตเวลาร้าน กดออเดอร์หรือลูกค้าเพื่อดูรายการ และกดสินค้าใกล้หมดเพื่อเปิดรายการที่ต้องตรวจในหน้าสินค้า (ต้องมีสิทธิ์ของปลายทาง)",
      "หน้า Orders และ Customers แสดงรายการครั้งละไม่เกิน 100 แถว ถ้ามีรายการมากกว่านั้นให้กด รายการชุดถัดไป หรือใช้ช่องค้นหาเพื่อหาข้อมูลเก่า",
      "ดูการ์ดงานด่วน เช่น แชทรอ, สลิปรอตรวจ, ออเดอร์รอแพ็ก และจองสินค้าที่ใกล้หมดเวลา",
      "เลือกสาขาแล้วดูความเสี่ยงหมดสต็อก คำแนะนำซื้อ ความผิดปกติ และความแม่นยำของ forecast จากหลักฐานแยกสาขา",
      "บันทึก lost sale หรือปรับ inventory policy รายสาขาจากหน้าเดียวได้; demand/PO ที่ยังไม่ระบุสาขาจะแสดงแยกและไม่ถูกนับซ้ำ",
      "AI อธิบายเหตุผลและเตรียม PO/ใบโอนร่างได้ แต่ต้องกด Confirm; AI รับสินค้า ส่งของ หรือปรับยอดเองไม่ได้",
      "ดูสถานะช่องทางขายว่า ยังไม่ตั้งค่า / ปิดเอง / มีปัญหาจริง และกดต่อไปหน้า Settings ได้",
    ],
  },
  {
    title: "Inbox",
    desc: "รับแชท, ดู Customer 360, assign staff, ตามงานต่อจากแชท",
    bullets: ["เริ่มงานจากแชทใหม่", "เปิดแชทแล้วลิงก์ยังอยู่เมื่อรีเฟรช หากโหลดรายละเอียดไม่สำเร็จให้กด ลองใหม่ ระบบจะยังไม่ล้างสถานะยังไม่อ่านจนกว่าข้อความจะแสดง", "ระบบบันทึกข้อความก่อนส่งออก หากค้าง รอผลการส่ง ให้ตรวจในช่องทางก่อนตอบใหม่; ส่งได้บางส่วน หมายถึงข้อความหรือรูปสำเร็จเพียงส่วนเดียว ให้ส่งเฉพาะส่วนที่ยังขาด", "คำตอบ AI จาก LINE/Facebook/Instagram จะแสดง รอผลการส่ง แล้วเปลี่ยนเป็น ส่งแล้ว หรือ ส่งไม่สำเร็จ; เมื่อส่งไม่สำเร็จให้กด ส่งใหม่ ที่ข้อความนั้น", "Web/TikTok/Shopee/Lazada บันทึกข้อความจากหน้า Inbox ให้ทีมเห็นเท่านั้น ปุ่มจะแสดง บันทึกใน Inbox และไม่มีการส่งออกถึงลูกค้า; ข้อความเข้าจาก TikTok/Shopee/Lazada ให้พนักงานตอบในแอปของช่องทางนั้น ระบบไม่เรียก AI หรือทำรายการธุรกิจอัตโนมัติ; Shopee/Lazada ยังเป็นโครงทดลองที่ไม่ยืนยัน webhook กับผู้ให้บริการ", "ข้อความ Meta ที่มีรูปหรือไฟล์แนบพร้อมคำบรรยายจะเข้าคิว Inbox ให้พนักงานตรวจและตอบ AI จะไม่เดาเนื้อหาในไฟล์", "ถ้าไฟล์จาก LINE ดาวน์โหลดไม่สำเร็จ Inbox จะแจ้งว่าไฟล์ยังไม่พร้อม ให้ขอลูกค้าส่งใหม่", "คำขอจากผู้สนใจ BMS POS+ ที่ให้ Sales ติดต่อกลับจะติดป้าย Sales ติดต่อกลับ อยู่บนสุดของคิวที่ยังเปิด คงผู้รับผิดชอบเดิมที่มีสิทธิ์ หรือมอบหมาย Sales ก่อน และบันทึกเมนชันให้ผู้รับผิดชอบกับ Administrator แม้ไม่ว่าง; เปิดแชทเพื่อตรวจชื่อบริษัท เรื่องที่สนใจ เบอร์และเวลาสะดวก เมื่อดำเนินการเสร็จให้ปิดบทสนทนา ระบบจะล้างป้ายติดต่อกลับ", "ข้อความลูกค้าใหม่ที่ยังไม่ได้เปิดดูจะแจ้งด้วยเสียง, toast ในระบบ และ browser notification แบบทั่วไปที่ไม่แสดงข้อมูลลูกค้าบนหน้าจอล็อก; ถ้าเบราว์เซอร์บล็อกเสียง ระบบจะแสดงปุ่มให้เปิดเสียง", "Customer 360 สร้างออเดอร์และออกใบแจ้งหนี้ได้ตามสิทธิ์", "ออเดอร์ล่าสุดเปิดดูแบบ preview ใน Inbox ได้ก่อน และมีปุ่มเปิดหน้า Orders เต็มจอเป็นแท็บใหม่", "รูป/ไฟล์จะเข้า draft ก่อนส่งและแนบได้ครั้งละ 1 รายการ", "ข้อความ รูป ไฟล์ สินค้า และคูปองจะแสดงคนละรูปแบบ: bubble ข้อความ, การ์ดรูป, การ์ดไฟล์, การ์ดสินค้า และการ์ดคูปอง", "สินค้าแชร์ public link ให้ลูกค้าดูราคา สต็อก และ gallery ได้; ในแชทแนบเฉพาะรูป cover และกด ดูสินค้า จากการ์ดได้", "คูปองส่งเป็นข้อความ fallback พร้อมลิงก์กระเป๋าคูปอง เฉพาะ LINE/Facebook/Instagram ที่รองรับส่งออก ระบบเพิ่มสิทธิ์เข้า wallet เมื่อพนักงานกดส่งใน transaction เดียวกับข้อความ แม้ช่องทางภายนอกส่งไม่สำเร็จ ให้ตรวจผลก่อนส่งลิงก์ใหม่; ช่องทางที่บันทึกใน Inbox อย่างเดียวไม่เพิ่มสิทธิ์", "AI ตรวจคูปองจาก backend ก่อนตอบลูกค้า ถ้าโค้ดใช้ไม่ได้จะบอกเหตุผลและเสนอคูปองที่ยังใช้ได้แทน แต่จะไม่ใช้คูปองจากข้อความอิสระ", "ลิงก์ Products หลังบ้านเปิดแท็บใหม่สำหรับพนักงานและไม่ถูกส่งให้ลูกค้า", "มือถือใช้ flow รายชื่อ → แชทเต็มจอ พร้อมปุ่มย้อนกลับ", "แชทที่เปิดอยู่จะล้าง badge หลังข้อความล่าสุดแสดงแล้ว หากมีข้อความใหม่เข้าระหว่างนั้นจะยังคงสถานะยังไม่อ่าน", "อยู่ท้ายแชทจะเลื่อนตามอัตโนมัติ; ถ้าอ่านย้อนหลังให้กดปุ่มข้อความใหม่เพื่อลงด้านล่าง", "ดูข้อมูลลูกค้าไม่ต้องสลับหน้า", "เหมาะกับทีมขาย/แอดมินหน้าร้าน"],
  },
  {
    title: "Products",
    desc: "เพิ่มสินค้า, รูปหลายรูป, SKU/บาร์โค้ด, stock, ราคาขาย, ราคาส่ง และสถานะพร้อมขาย",
    bullets: [
      "สินค้าใหม่และรายการจาก Import เริ่มเป็น Draft เสมอ ระบบเรียง template ที่เหมาะกับประเภทร้านก่อน ส่วนรูปแบบเฉพาะทางเปิดดูเพิ่มได้ แล้ว Publish หลังผ่าน readiness",
      "ตัวเลือกสินค้าเป็น catalog แยกจาก stock จึงสร้างไซซ์/ขนาดเสิร์ฟไว้ก่อนได้แม้ทุกสาขามี stock 0; การเพิ่มตัวเลือกไม่ใช่การปรับสต็อก",
      "Sales surface กำหนดรายสินค้าอย่างชัดเจนว่าแสดงใน Retail POS, Restaurant POS, Storefront, Customer AI หรือ Online order; ประเภทร้านเป็นเพียงค่าเริ่มต้น",
      "ร้านอาหารเห็นข้อมูลหลักของเมนูครบเสมอ ส่วน Barcode น้ำหนักส่ง ยี่ห้อ และราคาตามจำนวนจะแสดงตามรูปแบบสินค้า หรือเปิดเพิ่มได้สำหรับสินค้าบรรจุ/เดลิเวอรี/จัดเลี้ยง",
      "ช่องบาร์โค้ด / QR ค้นสินค้าและแพ็กเดิมในร้านก่อน จากนั้นใช้ข้อมูลกลางที่ platform admin อนุมัติ แล้วจึงค้น Barcode Lookup ภายนอก กดเติมข้อมูลในช่องว่าง ตรวจชื่อ ขนาด รูป และตั้งราคาเองก่อนบันทึก การค้นหาไม่บันทึกสินค้าอัตโนมัติ ร้านที่เปิด opt-in ยังต้องกดยืนยันเป็นรายสินค้าก่อนส่ง candidate กลาง และเลขภายใน 20–29 จะไม่ถูกส่ง",
      "รูปแรกเป็น cover และรูปที่เหลือเป็น gallery ของหน้าสินค้าสาธารณะ",
      "ตั้ง SKU, ราคา, Variant, VAT, stock policy และ dependency ให้ครบก่อนเปิดขาย; readiness จะบอก blocker เป็นรายช่อง",
      "Import CSV/XLSX รองรับรูปแบบสินค้า, Stock Policy, ตัวเลือก และช่องทางขาย พร้อม preview ก่อนสร้าง / อัปเดต / ข้าม",
      "เทมเพลต Excel แยกตามประเภทร้าน: ดู Examples แล้วกรอกข้อมูลจริงใน Products; ตั้ง SKU/บาร์โค้ดเป็น Text ก่อนกรอก ดู Guide สำหรับกติกาและวิธีแก้ error ตามแถว/เซลล์",
      "SKU เดิมคืออัปเดต: คอลัมน์ที่ไม่ส่งมาคงค่าเดิม ช่องข้อมูลทั่วไปที่เว้นว่างจะล้างค่า; รูปและน้ำหนักเดิมไม่ถูกล้าง หากมีแถว error การยืนยันจะนำเข้าเฉพาะแถวที่ถูกต้อง",
      "Import ไม่เพิ่มยอดสต็อก สูตร แพ็ก ส่วนประกอบ ล็อต หรือ serial; ต้องตั้งต่อก่อนเปิดขาย และเปลี่ยน Stock Policy/หน่วยฐานของ SKU เดิมที่หน้ารูปแบบสต็อก",
      "ทำสำเนาสินค้าจะคัดลอก config สูตร Modifier แพ็ก และราคาเป็น Draft แต่ไม่คัดลอก stock, lot, serial หรือ barcode",
      "ขยายแถวสินค้าเพื่อดู stock ต่อไซซ์และใช้ quick adjust / manual entry / bulk adjustment",
      "ตัวเลขในคอลัมน์ จอง กดได้ เพื่อดูว่าบิลไหนถือของไซซ์นั้นอยู่ (PENDING / PAID / PACKING) พร้อมจำนวน ลูกค้า ช่องทาง สาขา และป้ายว่าเป็นมัดจำหรือของที่จองผ่านเซ็ต; ต้องมีสิทธิ์ดูออเดอร์ (order.view)",
      "ถ้าหน้านั้นบอกว่ามีของถูกจองแต่ไม่มีบิลเป็นเจ้าของ = มีการจองค้างที่ขายไม่ได้ ให้แจ้งผู้ดูแลระบบ ไม่ใช่ปรับ stock ทับ",
      "สินค้าที่จะใช้หน้าร้านเพิ่มหน่วยขายและบาร์โค้ดเสริมได้ที่ Product packs และพิมพ์สติกเกอร์ได้ที่ Product labels",
    ],
  },
  {
    title: "Purchase",
    desc: "สร้าง PO, เลือกผู้ขาย, รับของเข้าคลัง และอ้างอิงต้นทุนล่าสุดได้จาก workflow เดิม",
    bullets: [
      "ปุ่ม จัดการผู้ขาย ใช้เพิ่มหรือแก้ชื่อ เบอร์ อีเมล ประเภท เลขผู้เสียภาษี รหัสสาขา ที่อยู่ และหมายเหตุ ต้องมีสิทธิ์ purchase.edit; PO เดิมยังผูกผู้ขายคนเดิมแต่แสดงชื่อปัจจุบัน ยอด/การรับของและเอกสารรายจ่ายเดิมไม่เปลี่ยน",
      "เลือก supplier ก่อนสร้าง PO เพื่อค้นได้ทั้ง SKU ร้านและ SKU ผู้ขาย",
      "แยกราคาซื้อออกจากค่าจัดหาเพิ่มต่อหน่วย เช่น ค่าขนส่ง อากร หรือภาษีที่ขอคืนไม่ได้ ระบบแสดงทุนถึงร้านและใช้ผลรวมเป็นมูลค่าสต็อกเมื่อรับของ โดยไม่ย้อนแก้ของที่รับแล้ว",
      "ครั้งแรกให้จับคู่ SKU ผู้ขายกับ SKU ร้าน + ไซซ์ แล้วระบบจะจำ mapping ไปใช้ครั้งถัดไป",
      "ตอนรับของให้ตรวจจำนวน เลขล็อต วันหมดอายุ และสถานะใบสั่งซื้อ สินค้าที่ติดตามล็อตต้องกรอกเลขล็อต และวันหมดอายุเมื่อสินค้าบังคับ หากมีหลายล็อตให้แยกรับบางส่วนทีละล็อต",
      "สถานะรอรับของหมายถึงยังไม่รับสินค้า รับบางส่วนหมายถึงยังมีของค้างรับ และรับครบหมายถึงรับครบใบสั่งซื้อ หากเลขล็อตหรือวันหมดอายุขัดกับสต็อก ระบบจะแจ้งรายการที่ต้องตรวจและยังไม่เพิ่มสต็อก",
      "ถ้าระบบยังยืนยันผลรับสินค้าไม่ได้ ให้กดตรวจรายการเดิมอีกครั้ง ระบบเก็บคำขอเดิมไว้ป้องกันรับซ้ำ ห้ามเริ่มรับรายการเดิมใหม่ในอีกเครื่อง ส่วนข้อความรับแล้วแต่โหลดข้อมูลล่าสุดไม่ได้ ให้โหลด PO ค้างรับก่อนทำรายการต่อ",
      "รับของจากหน้า Purchase ได้ หรือใช้ PO เดิมใน POS Receive เพื่อสแกนเป็นร่างแล้วค่อยยืนยันเข้าสต็อกสาขาของเครื่อง",
      "งานล้งปลาเปิด /admin/fish-intake: ให้ Administrator ตั้งสกุลเงินร้านเป็นบาท (THB) ในข้อมูลร้าน → ภูมิภาค / เวลาทำการก่อน ตั้งสินค้าเป็นชั่งน้ำหนัก หน่วย GRAM มีไซซ์และติดตามล็อตก่อน รับปลาใหม่กรอกน้ำหนักตามบิลเทียบกับรับจริง แพ/เรือ ไซซ์ สภาพและยอดเงิน ปุ่มเพิ่มรายการรับ/ล็อตเพิ่มอีกแถว; ปล่อยเลขล็อตว่างเพื่อให้ระบบสร้างล็อตใหม่แยกตามแถว ตรวจตัวอย่างแล้วยืนยัน ระบบเพิ่มสต็อกตามกรัมที่รับจริง เปิดดูรายละเอียดและเลขล็อตที่บันทึกได้จากรายการล่าสุดหรือข้อความบันทึกสำเร็จ หากลืมลงต้นทุนในใบรับปลา LIVE ที่ยืนยันแล้ว เปิดรายละเอียด → เพิ่มค่าใช้จ่าย เลือกรายการ/ล็อต ประเภท จำนวนเงิน เหตุผลและหลักฐาน แล้วตรวจยอดก่อนยืนยัน ระบบเพิ่มมูลค่าสต็อกโดยไม่เปลี่ยนน้ำหนักหรือยอดเดิม ถ้ามีการขาย คืน รับเพิ่ม หรือปรับสต็อกหลังใบนี้ ระบบปฏิเสธเพื่อไม่ให้ต้นทุนขายย้อนหลังผิด การเพิ่มต้นทุนไม่สร้างการจ่ายเงิน เจ้าหนี้ หรือรายจ่ายบัญชี ประวัติ Excel ต้องเลือกแท็บรายการหลัก แก้วันที่กำกวมและตรวจยอดก่อนนำเข้าโดยไม่เพิ่มสต็อก ยอดตั้งต้นใช้ปลาที่นับจริงเฉพาะ SKU/ไซซ์ที่ยังว่าง ใบรับปลาไม่บันทึกการจ่ายเงินหรือเจ้าหนี้ ต้องลงรายการเงินแยกต่างหาก",
    ],
  },
  {
    title: "Orders / Payment / Shipping",
    desc: "สามหน้านี้ใช้ต่อเนื่องกัน: สร้างและตามออเดอร์ → ตรวจรับชำระ → ส่งของและตาม tracking",
    bullets: [
      "Orders ใช้ติดตามสถานะ PENDING / PAID / PACKING / SHIPPED / COMPLETED / CANCELLED / RETURNED",
      "เมื่อมีออเดอร์ออนไลน์ใหม่หรือชำระแล้ว ระบบแจ้งพนักงานที่มีสิทธิ์และเห็นสาขานั้นด้วย toast, browser notification และเสียง; หน้า Orders รีเฟรชทันทีและยังตรวจซ้ำทุก 15 วินาที",
      "Payment ใช้ตรวจสลิป, ยืนยัน/ปฏิเสธ, และทำ refund ตามสิทธิ์",
      "Shipping ใช้สร้าง shipment, ใส่ tracking, sync carrier และปิดงานเมื่อ DELIVERED",
      "ทุกหน้ามี search เพื่อหา order id, payment id, shipment id, tracking หรือข้อมูลลูกค้าที่เกี่ยวข้อง",
      "ยอดบน Orders แสดง subtotal, ส่วนลดคูปอง, และยอดสุทธิให้เห็นชัดก่อนตามงานต่อ",
      "ใบกำกับเต็มรูปออกได้เฉพาะ COMPLETED ที่ไม่ถูก void และไม่เคยคืนสินค้า เมื่อมีใบย่อหรือใบเต็มที่ยังไม่ยกเลิก ต้องคืนผ่าน POS ไม่ใช่ยกเลิก/คืน/คืนเงินจากหลังบ้าน",
      "หน้า ภาษีขาย มีปุ่มดูใบเต็มและดูใบลดหนี้ เลือกต้นฉบับหรือสำเนาก่อนพิมพ์ วันที่ใช้ พ.ศ./ค.ศ. ตามค่าร้าน และเอกสารที่ยกเลิกพิมพ์เป็นใบใช้งานไม่ได้",
      "การแก้เอกสารและปิดงวด: ตรวจตัวอย่างจากเซิร์ฟเวอร์ก่อนยืนยัน ออกใบแทนพร้อมเลขครั้งที่/วันที่/เหตุผล/ช่องลงนาม หรือแก้ข้อมูลผู้ซื้อโดยรับคืนต้นฉบับและออกเลขใหม่อ้างเดิม ต้องมีสิทธิ์ตามรายการ",
      "ใบลด/เพิ่มหนี้ปรับราคาเป็นเอกสารภาษีเท่านั้น ไม่คืนเงิน ไม่รับสต็อก ไม่ปรับลูกหนี้ บิลที่ปรับราคาต้องให้บัญชีกระทบยอดก่อนคืนผ่าน POS ส่วนร้านที่ใช้ e-Tax ต้องดำเนินการแก้ผ่านผู้ให้บริการ",
      "ปิดงวด: เลือกสาขาและเดือนที่สิ้นสุดแล้ว แก้รายการผิดปกติ ตรวจรายงานภาษีขายและซื้อ แล้วเก็บฉบับปิดงวด หากข้อมูลภายหลังเปลี่ยนระบบเตือนเมื่อเปิดดู และเก็บฉบับใหม่ได้โดยไม่ทับฉบับเดิม ไม่ใช่การยื่นภาษี",
      "สถานะจด VAT ของผู้ซื้อแยกจากบริษัท/บุคคลธรรมดา ผู้ซื้อบุคคลธรรมดาที่จด VAT ต้องมีเลขภาษีและสาขา ส่วนวันที่เกิดภาษีออนไลน์/เงินล่วงหน้ายังรอบัญชียืนยัน",

    ],
  },
  {
    title: "Customers & สมาชิก",
    desc: "ดูข้อมูล CRM, ที่อยู่, ประวัติซื้อ, คูปองของลูกค้า และโปรแกรมสมาชิก/แต้ม",
    bullets: [
      "Customers ใช้ค้นหาลูกค้าและผสานรายการซ้ำตามสิทธิ์ ก่อนรวมต้องตรวจผลกระทบสองฝั่ง ระบุเหตุผล วิธีตรวจสอบ และรหัสหลักฐาน แล้วกดยืนยัน หากข้อมูลเปลี่ยนหรือหมดเวลาให้โหลดผลกระทบใหม่",
      "สมาชิกที่สมัครจาก POS จะแสดงสาขา เครื่อง กะ และพนักงานต้นทางใน Customers พร้อมกรองตามสาขาที่สมัครได้; สมาชิกเก่าแสดงว่าไม่ทราบสาขาแทนการเดาจากบิลแรก",
      "หนึ่งลูกค้ามีหลายที่อยู่ได้ และที่อยู่จัดส่งต้องพร้อมก่อนใช้ Shipping กับช่องทางแชททั่วไป",
      "สิทธิ์ customer.edit ใช้เพิ่ม/แก้ลูกค้าและที่อยู่ ตั้งที่อยู่เริ่มต้น หรือลบแบบเก็บประวัติ; การตั้งที่อยู่เริ่มต้นเปลี่ยนสองแถวในธุรกรรมเดียว และการลบลูกค้าถูกปฏิเสธเมื่อยังมีแต้มที่ใช้ได้",
      "Loyalty ใช้ตั้งคะแนน, tier, ledger แต้ม, และปรับแต้มด้วยมือเมื่อมีสิทธิ์",
      "หากปรับแต้มแล้วเครือข่ายขาดหรือปิดหน้า ให้เปิดสมาชิกคนเดิมและกรอกจำนวนกับเหตุผลเดิมเพื่อส่งซ้ำด้วย key เดิม อย่าเปลี่ยนคำขอจนตรวจประวัติแต้ม; ถ้าบันทึกคำขอในเครื่องใช้ไม่ได้ให้ผู้ดูแลตรวจ ledger ก่อน",
      "Customer 360 ใน Inbox เชื่อมกับ CRM เดิมโดยตรง จึงควรทำความสะอาดข้อมูลลูกค้าที่นี่ด้วย",
    ],
  },
  {
    title: "Coupons / Follow-up Rules / Follow-up Queue",
    desc: "จัดการคูปอง, ดู wallet ลูกค้า, ตั้งกติกาติดตาม และทำงานจากคิว follow-up กับคิวรอของเข้า",
    bullets: [
      "Coupons ใช้สร้าง master coupon, ตั้ง quota/ขั้นต่ำ/วันใช้ได้, จำกัดสาขาที่ใช้โค้ดได้เมื่อเป็นโปรเฉพาะสาขา, และดูว่าแต่ละโค้ดถูกใช้กับใครบ้าง",
      "Follow-up Rules ใช้ตั้งกฎให้ระบบสร้างงานติดตามแบบอัตโนมัติจากพฤติกรรมลูกค้าหรือสถานะงาน",
      "ระบบส่ง follow-up อัตโนมัติได้เฉพาะ LINE, Facebook และ Instagram; ช่องทางอื่นให้พนักงานติดต่อลูกค้าผ่านแอปของช่องทางนั้น",
      "Follow-up Queue ใช้รับงานที่ระบบสร้างแล้ว, review ข้อความ, accept, contact, หรือปิดงานพร้อมเหตุผล",
      "ถ้าข้อความ follow-up แสดง รอผลการส่ง หรือ ส่งได้บางส่วน ให้ตรวจที่ช่องทางจริงก่อนตอบใหม่ ระบบจะหยุดรอบติดตามอัตโนมัติที่เหลือของงานนั้น",
      "Restock subscriptions เป็นคิวเฉพาะสำหรับลูกค้าที่ยินยอมให้แจ้งเมื่อของกลับเข้า",
    ],
  },
  {
    title: "Pharmacy Intake Lab / Queue / Protocols",
    desc: "สำหรับร้านยาหรือทีมที่ใช้ pharmacy workflow: คัดกรองเคส, ตรวจคิว, และตั้ง protocol/สิทธิ์เภสัชกร",
    bullets: [
      "Pharmacy Intake Lab ใช้ทดลองหรือกรอก intake เพื่อดูว่าเคสไหนต้องส่งต่อเภสัชกรและควรเก็บข้อมูลอะไรเพิ่ม",
      "Pharmacy Intake Queue รวมเคสฉุกเฉิน เคสรอยืนยัน และงานที่ต้องให้คนมีใบอนุญาตตัดสินใจต่อ",
      "Pharmacy Protocols ใช้ตั้งกฎ/คำถาม/เงื่อนไขที่ workflow ร้านยาจะอ้างอิงตอนคัดกรอง",
      "หน้า Product Policy แสดงคำแนะนำจากข้อมูลยากลางเมื่อบาร์โค้ดผ่านการตรวจ หรือเลือกข้อมูลเองได้ ปุ่มใช้ค่าแนะนำคัดลอกเป็น Draft พร้อม snapshot เท่านั้น ไม่อนุมัติแทนร้าน และแถวที่ยังไม่มีเภสัชกรตรวจจะติดป้ายชัดเจน",
      "แชทลูกค้าส่งต่อคำถามขนาดยา/ยาตีกันให้เภสัชกร ไม่แนะนำเองแม้ปิด intake; ข้อมูลฉลากกรอกได้ใน Products โดยไม่ถือเป็นการอนุมัติขายยา",
      "การยกข้อบ่งใช้ วิธีใช้ คำเตือน หรือการเก็บรักษาจากฉลากยังไม่เปิดอัตโนมัติ แม้ยาสามัญประจำบ้าน: ต้องมีระบบอนุมัติเผยแพร่ข้อความโดยเภสัชกรก่อน ไม่ใช่อาศัย Product Policy ที่อนุมัติขาย",
      "ลูกค้าตรวจสถานะ/วันหมดอายุเคสของตัวเองได้ แต่ไม่มีเวลารอตอบที่ยืนยันได้; ชื่อเภสัชกรในกะเป็นข้อมูลบันทึก ไม่ยืนยันว่าอยู่ร้านตอนนี้ กรุณาติดต่อร้านก่อนเดินทาง",
      "Pharmacist Licenses ค้นชื่อหรืออีเมลพนักงานจากระบบ แล้วแก้สวิตช์หรือเลขใบอนุญาต กดบันทึก และยืนยันชื่อกับสถานะก่อนใช้จริง — ตัวโมเดลไม่ใช่ผู้ตัดสินใจทางคลินิก",
    ],
  },
  {
    title: "POS Devices / Product packs / Product labels / POS Readiness",
    desc: "เตรียมเครื่องหน้าร้าน, PIN, หน่วยขาย, สติกเกอร์ และเช็กความพร้อมก่อนเปิดขาย",
    bullets: [
      "POS Devices ใช้เพิ่มเครื่องขาย, ออก token จับคู่, ตั้งสาขา, และจัดการ PIN พนักงานหน้าร้าน",
      "สิทธิ์ pos.pin.manage อ่านรายชื่อพนักงานเพื่อตั้ง PIN ได้ ปุ่มล้าง PIN ต้องยืนยันชื่อก่อนและพนักงานจะเข้าเครื่องขายไม่ได้จนกว่าจะตั้งใหม่; การตั้ง PIN ทำได้กับตนเองหรือบทบาทที่ต่ำกว่า ส่วนการเปลี่ยนโหมดบัญชีใช้กฎบทบาทเดียวกันแต่ห้ามปิดทางเข้าหลังบ้านของตนเอง และจัดการบัญชีผู้ดูแลแพลตฟอร์มไม่ได้; การเปลี่ยนโหมดเข้าใช้หลังบ้านต้องมี pos.staff.manage และยืนยันก่อนบันทึก ส่วน support.logs.view ดูเหตุการณ์เครื่องขายได้โดยไม่ต้องมีสิทธิ์แก้เครื่อง",
      "ภาษาใน BMS POS+ ย้ายไปที่ ตั้งค่า → การแสดงผล → ภาษา; หน้าใส่ PIN ของ Desktop มีลิงก์ ตั้งค่าเครื่อง สำหรับเปลี่ยนภาษาก่อนเข้าสู่ระบบ",
      "Android/iOS: เปิดหลังบ้านผ่าน HTTPS ที่มือถือเข้าถึงได้ → POS Devices → ออก token → ในแอปเปิดตั้งค่าเครื่อง → สแกน QR เพื่อจับคู่ แอปตรวจและบันทึกให้อัตโนมัติ ถ้ามี token เดิมจะให้ยืนยันก่อนเปลี่ยน และยังต้องใช้ PIN พนักงาน QR เป็นความลับ แสดงเฉพาะตอนออก token; ปิดหน้าต่างไม่ได้ยกเลิก token และออกใหม่ทำให้ตัวเก่าใช้ไม่ได้ทันที หากกล้องใช้ไม่ได้ให้คัดลอกลิงก์มาวางแทน",
      "อัปเดต Desktop/Mobile ไม่ทำให้ device token หมดอายุ: การออก token ใหม่ให้เครื่องเดิมทำให้ตัวเก่าใช้ไม่ได้ หากอ่านข้อมูลจับคู่ไม่ได้ ให้ใช้บัญชีระบบเดิม ปลดล็อกที่เก็บข้อมูล แล้วกดลองใหม่บน Desktop หรือกลับเข้าแอป Mobile; อย่าลบแอปหรือจับคู่ใหม่เพียงเพราะแถบแดง ตรวจข้อความและ HTTP status ก่อน โดย 403 ให้ผู้ดูแลตรวจสิทธิ์ และหากมีเงินสดออฟไลน์ค้างต้องซิงก์หรือตรวจสอบให้เสร็จก่อนเลิกจับคู่ หาก Desktop เลิกจับคู่ไม่สำเร็จ ระบบจะแจ้งข้อผิดพลาดและเก็บสถานะพนักงานกับตะกร้าเดิมไว้ ให้แก้สิทธิ์เข้าถึงไฟล์ตามข้อความแล้วลองใหม่",
      "POS Readiness ใช้เช็ก blocker ก่อนเปิดขาย เช่น VAT, สต็อก, refund ค้าง, และสินค้าที่ยังไม่พร้อม",
      "ข้อผิดพลาดการเชื่อมต่อ POS แสดงสาเหตุ วิธีดำเนินการต่อ และรหัส POS_* / HTTP สำหรับแจ้งผู้ดูแลพร้อมเวลาที่เกิดปัญหา: โหลดข้อมูลไม่สำเร็จให้รีเฟรช ส่วนบันทึกแล้วขาดคำตอบหรือหมดเวลาต้องตรวจประวัติ/สถานะเดิมก่อน ห้ามรับเงินซ้ำหรือสร้างรายการใหม่แทนรายการที่ยังไม่ทราบผล แม้เครื่องแสดงว่าออฟไลน์ก็ไม่ได้พิสูจน์ว่าหลังบ้านยังไม่ได้บันทึก; PIN หรือสิทธิ์ไม่ผ่านให้แก้ตามข้อความ ไม่ต้องเลิกจับคู่",
      "Product packs ใช้เพิ่มหน่วยขาย + barcode ของ pack หรือหลายหน่วย",
      "Product labels ใช้พิมพ์สติกเกอร์บาร์โค้ดจากข้อมูลสินค้า/pack ที่ตั้งไว้แล้ว",
      "Store Capability เป็นค่าเปิดใช้ระดับร้าน ส่วน Product Stock Policy เป็นตัวกำหนดจริงรายสินค้า; การเปลี่ยนประเภทร้านไม่เปลี่ยน stock หรือสูตรย้อนหลัง",
      "Modifier ร้านอาหารจัดเป็นกลุ่มแบบเลือกหนึ่ง/หลายอย่าง พร้อมขั้นต่ำ สูงสุด และค่าเริ่มต้น; server ตรวจซ้ำตอนสร้างบิล",
      "ใน Recipe/Modifier ใช้ สร้างวัตถุดิบแบบเร็ว ได้ ระบบจะสร้าง Draft ภายในที่ราคา 0 และไม่เปิดช่องทางขาย",
      "สูตรอาหาร: เปลี่ยนวัตถุดิบ ปริมาณ หรือผลผลิตจะสร้างเวอร์ชันใหม่; เปลี่ยนสถานะอย่างเดียวใช้เวอร์ชันเดิม จำนวนต้องเป็นจำนวนเต็มของหน่วยฐาน รายการที่ส่งครัวสำเร็จตรึงวัตถุดิบและต้นทุนเดิมข้ามรอบ แยก/รวมบิล และครัวยกเลิกบางรายการ รายการที่ยังไม่ส่งใช้สูตรตอนส่งจริง ราคาขายยังใช้กติกาเดิม บิลเก่าที่หลักฐานไม่ครบต้องให้ผู้ดูแลตรวจสอบ ไม่ใช้สูตรปัจจุบันเติมย้อนหลัง",
      "สูตรย่อยและ SOP: ที่รูปแบบสต็อก > สูตร เลือกสินค้าและ version สูตรย่อย ระบุจำนวนผลผลิตหน่วยฐานที่ใช้ (ไม่ใช่จำนวน batch) ระบบแตกเป็น BOM วัตถุดิบโดยต้องหารลงตัวและไม่อ้างสูตรวนกลับ การแก้สูตรย่อยหรือ SOP สร้าง version ใหม่ สูตรแม่ยังใช้ version เดิมจนเลือกเปลี่ยนเอง กดขยายแถวสูตรเพื่ออ่าน SOP เป็นคู่มือ ไม่ใช่ checklist ครัวหรือระบบผลิตของเตรียมเข้าสต็อก",
      "ต้นทุนประมาณการสูตร: กรอกค่าแรง (นาที-คนและบาทต่อชั่วโมง-คน) ไฟฟ้า (kWh และบาทต่อ kWh) และแก๊ส (กก. และบาทต่อ กก.) พร้อมแหล่งที่มา ใช้ทั้งรอบสูตรรวมงานเตรียมสูตรย่อย ไม่บวกต้นทุนจากสูตรย่อยซ้ำอัตโนมัติ ไม่กรอกคือยังไม่ทราบ หากไม่ใช้ให้กรอก 0 พร้อมอัตราและเหตุผล การแก้สมมติฐานสร้าง version ใหม่ กดขยายแถวสูตรเพื่อดูวัตถุดิบจากราคาปัจจุบัน เวลาอ่านราคา ยอดเฉพาะส่วนที่ทราบ และยอดรวมเมื่อข้อมูลครบ เป็นประมาณการเท่านั้น ไม่เปลี่ยนต้นทุนในบิล สต็อก หรือรายงานกำไรจริง และไม่รวมค่าเช่า ค่าเสื่อม VAT/GP",
      "Yield, Q-Factor และ Food cost %: จำนวนวัตถุดิบคือของที่ตัดสต็อกก่อนตัดแต่ง หากสูตรบอกน้ำหนักหลังตัดแต่ง ให้กรอก Yield และช่องใช้ได้จริง ระบบจะคำนวณจำนวนที่ตัดสต็อกให้ (ปัดขึ้น) Yield ไม่บวกต้นทุนซ้ำ Q-Factor คือ % ของต้นทุนวัตถุดิบ เผื่อของเล็กน้อยที่ไม่ได้ชั่ง เช่น น้ำมัน เครื่องปรุง ใช้ประมาณต้นทุนเท่านั้น ไม่ตัดสต็อก Food cost % = (วัตถุดิบ + Q-Factor) ÷ รายรับก่อน VAT ไม่รวมค่าแรง พลังงาน บรรจุภัณฑ์ และ GP ดูได้ในต้นทุนประมาณการสูตรและหน้าจำลองราคา ซึ่งกรอกเป้า Food cost % เพื่อดูราคาขั้นต่ำได้",
      "สินค้าชั่งขายต้องตั้งหน่วยฐานเป็น GRAM, รหัสเครื่องชั่ง 5 หลัก และไซซ์ stock ให้ตรง ก่อนใช้ฉลากเครื่องชั่ง prefix 22",
      "กระทบยอดต้นทุนร้านอาหารรายเดือน: รายงาน > เปิดกระทบยอดต้นทุน (ทุกสาขา ไม่ใช่กำไรสุทธิ)",
      "การตรวจครบฟีเจอร์: ยอดตั้งต้นค้นหาและแบ่งหน้าจากเซิร์ฟเวอร์ได้เกิน 1,000 รายการ หน้าต้นทุนสูตร/แผนราคา/เมนูเลือกต้นทุนราคากลางหรือเฉลี่ยซื้อจริงของสาขาได้ ไม่มีหลักฐานแสดงว่ายังไม่ทราบ ไม่ดึงราคากลางมาแทน Menu Engineering รวมสูตรที่ยังไม่ขายเป็น NO_SALES และเลือกกลุ่ม SKU ได้ ราคาจำลองไม่รวม VAT จะแปลงเป็นราคารวม VAT ก่อนตรวจยืนยัน ไม่เปลี่ยนการตั้งค่าภาษีร้านเอง",
      "กำไรสุทธิรายเมนู: ในรายงานต้นทุนจริง เลือกวิธีปันส่วนพร้อมเหตุผล ตรวจแล้วจึงยืนยันค่าใช้จ่ายจริง GP ค่าเสื่อมและส่วนปรับปรุงสต็อก รายเมนูรวมกับรายได้/ปัดเศษนอกเมนูต้องตรงกับกำไรสุทธิรวม ข้อมูลต้นทุนไม่ครบยังไม่สรุปยอด เมื่อข้อมูลเปลี่ยนต้องยืนยันใหม่ ใช้สิทธิ์อ่านกำไรสุทธิและ expense.manage สำหรับยืนยัน พร้อมสิทธิ์ทุกสาขา",
      "ราคาและชุดหลายเมนู: ราคา BASE/PACK เลือกสาขาได้ โดยใช้หน่วยขายเดิม โปรล่วงหน้าไม่แทนราคาวันนี้จนถึงเวลาเริ่ม ระบบป้องกันช่วงเวลาทับซ้อน ชุดหลายเมนูมีปุ่มเผยแพร่แยก ตรวจ SKU ใหม่ ชื่อ ภาษี ช่องทางและ BOM ก่อนยืนยัน สร้างสินค้า/สูตรและเปิดขายในธุรกรรมเดียว ต้องมี product.edit + product.delete + report.view และสิทธิ์ทุกสาขา ไม่สร้างต้นทุนตั้งต้นขึ้นเอง",
      "ราคาสาขาล่วงหน้า: เลือกสาขาและราคา BASE/PACK แล้วใส่วันเริ่มในอนาคต วันสิ้นสุดไม่บังคับ ช่วงราคาที่ทับกันจะถูกปฏิเสธ เมื่อหมดช่วงจะกลับไปใช้ราคาสาขาปัจจุบัน ตรวจรายการที่ตั้งไว้ในหน้าตัวอย่างและกดยืนยันยกเลิกได้ บิลที่ขายไปแล้วไม่เปลี่ยนราคา",
      "รายงานของผู้ใช้ที่จำกัดสาขาจะแสดงสาขาที่ได้รับสิทธิ์โดยอัตโนมัติเมื่อมีเพียงสาขาเดียว หากมีหลายสาขาให้เลือกหนึ่งสาขาก่อนดูรายงาน ยอดขายและยอดคืนจะเปลี่ยนตามสาขาที่เลือก",
      "ต้นทุนจริงและ Menu Engineering: รายงาน > เปิดรายงานและตรวจยอดตั้งต้น เลือกสาขาเพื่อยืนยันมูลค่าสต็อกที่ยังไม่ทราบ พร้อมหลักฐาน ต้องมี inventory.count.apply + report.view จำนวนหรือเวอร์ชันที่เปลี่ยนแล้วต้องตรวจใหม่ ใบรับซื้อปรับเฉลี่ยถ่วงน้ำหนักต่อสินค้า/ไซซ์/สาขา ขายบันทึกต้นทุน คืนใช้ต้นทุนเดิม โอนส่งต่อมูลค่า และตัดสูญเสียเป็นต้นทุน ไม่มีการเติมราคาปัจจุบันให้บิลเก่า กลุ่มเมนูใช้ยอดขาย/คืนจริงและต้นทุนวัตถุดิบ ยังไม่หักค่าแรง GP หรือค่าใช้จ่ายส่วนกลาง",
      "นำราคาไปใช้ขาย: หลังคำนวณ scenario เลือกราคาต่อหน่วย ราคาชุดเมนูเดียวกัน หรือโปร N หน่วย ตรวจราคายอดรวมแล้วกดยืนยัน ต้องมี product.edit + report.view และสิทธิ์ในสาขาที่เปลี่ยน (ราคาทั่วร้านต้องมีสิทธิ์ทุกสาขา) VAT ต้องตรงร้าน ข้อมูลเปลี่ยนต้องพรีวิวใหม่ ราคาปลีก/แพ็กมีผลทันทีทุกสาขา โปร N หน่วยเลือกไซซ์ สาขา ช่องทาง และเวลาได้ (แทนโปรเดิมของสินค้า/สาขาทันที แม้ตั้งเริ่มในอนาคต) โปรไม่ทำให้แพงกว่าราคาปกติ ราคาส่งเดิมอาจยังมีผล ประวัติและ audit บันทึกพร้อมราคา ชุดหลายเมนูใช้ workflow สินค้า bundle เดิมหลังวิเคราะห์ในหน้าวางแผน",
      "กำไรสุทธิจากหลักฐาน: รายงาน > เปิดกำไรสุทธิจากหลักฐาน อ่านผลรายเดือนก่อนภาษีเงินได้ จากต้นทุนเฉลี่ยถ่วงน้ำหนักที่บันทึกตอนขาย หลักฐานคืน/VAT และรายจ่ายที่ตรวจแล้ว การกลับต้นทุนที่ขาด การปันส่วนเก่า หรือหลักฐานที่กระทบยอดไม่ได้ยังเป็นไม่ทราบ ไม่ใช่ศูนย์ เงินจ่ายคืนไม่หักซ้ำ กลุ่มต้นทุนสาขาไม่ใช่ยอดรวมช่องทาง และไม่ใช่งบตามกฎหมาย",
      "ปันส่วนค่าใช้จ่าย: รายงาน > เปิดปันส่วนค่าใช้จ่าย เลือกเดือนและต้นทางที่ตรวจแล้ว เลือกสาขา/ช่องทางและวิธีปันส่วน ดูตัวอย่างก่อนยืนยัน บันทึกเป็นเวอร์ชันใหม่ หลักฐานเปลี่ยนต้องทบทวน ฐานยอดขายรวม VAT ก่อนหักคืน ไม่รวมค่าเสริม/ค่าส่ง/เงินปัดเศษ และไม่บวกต้นทุนประมาณการสูตรซ้ำ",
      "จำลองราคาและจุดคุ้มทุน: ขยายแถวสูตรแล้วกดจำลองราคา ต้องมี product.view และ report.view ระบุราคาปลีก/ส่ง/เดลิเวอรี ฐาน VAT และ GP ต้นทุนเพิ่ม ต้นทุนคงที่ต่อวัน และที่มาสมมติฐาน แต่ละสถานการณ์คิดขายเมนูนี้อย่างเดียว ไม่ใช่ทั้งร้าน ห้ามบวกค่าแรง/พลังงานที่รวมในสูตรซ้ำ ไม่กรอกต้นทุนคงที่คือยังไม่ทราบ ต้นทุนสูตรไม่ครบหรือกำไรส่วนเกินไม่เป็นบวกจะไม่เดาเป้าคุ้มทุน เป้าอัตรากำไรเป็นกำไรส่วนเกินก่อนต้นทุนคงที่ ไม่ใช่ markup ผลเป็นประมาณการ ไม่บันทึกราคาจริง แก้ช่องกรอกแล้วต้องคำนวณใหม่",
      "จำลองโปรโมชันและวิเคราะห์เมนู: เปิดจากการ์ดสูตรด้วย product.view + report.view เลือก 2–12 เวอร์ชัน ระบุราคาและสมมติจำนวนต่อวัน พร้อมที่มา/วันที่/สาขา/ช่องทาง/กลุ่มเมนู ไม่ได้ดึงยอดขายจริง ใช้ต้นทุนสูตรปัจจุบัน เกณฑ์ความนิยม 70% ของส่วนแบ่งเท่ากัน และกำไรส่วนเกินเฉลี่ยถ่วงจำนวน จัด Star/Plowhorse/Puzzle/Dog แบบเปรียบเทียบ ไม่รับรองกำไรบวก ข้อมูลขาดหรือยอดรวมศูนย์ไม่จัดกลุ่ม ชุดโปรโมชันนับจำนวนรวมของแถมและกรอกต้นทุนเพิ่มของชุดแยกครั้งเดียว เทียบกับขายจำนวนเดียวกันแยกเมนู ไม่บวกยอดชุดกับยอดผสม ไม่เปิดโปรโมชันหรือเปลี่ยนบิล/สต็อกจริง",
      "อ่านด้วย report.view + expense.view + delivery.settlement.view และสิทธิ์ทุกสาขา บันทึกด้วย expense.manage พร้อมเหตุผลและยืนยัน",
      "เลือกเดือน ตรวจเอกสาร ค่าใช้จ่าย POS ที่เคลียร์แล้ว และ statement LIVE เป็นค่าใช้จ่าย GP ค่าเสื่อม รายการซ้ำ หรือไม่นับ ตรวจรายการหลักก่อนแล้วคัดลอกรหัสไปอ้างอิงรายการซ้ำได้ข้ามเดือน ห้ามเดาจากยอดเท่ากัน",
      "ค่าเสื่อมต้องมีเดือนเริ่ม อายุเป็นเดือน และมูลค่าคงเหลือ เป็นรายการไม่ใช่เงินสดและไม่ใช่ตารางภาษี ข้อมูลเปลี่ยนหลังตรวจต้องตรวจใหม่ ข้อมูลไม่ครบหรือโหลดเกินขีดจำกัดทำให้ยอดรวมยังไม่ทราบ ตรวจครบหมายถึงเฉพาะรายการที่โหลด ไม่รับรองว่าร้านบันทึกครบ ไม่เปลี่ยนเอกสาร เงิน สต็อก หรือกำไรขั้นต้นเดิม",
    ],
  },
  {
    title: "POS / Loyalty",
    desc: "ขายหน้าร้าน, สมาชิก/แต้ม, พักบิล, เงินลิ้นชัก, void และรายงานกะ",
    bullets: [
      "เปิดกะและยืนยันตัวพนักงานด้วย PIN ก่อนขาย; device token ระบุเครื่องและสาขา ไม่ใช่ตัวบุคคล และบิล POS จะอ้างอิง order/สาขา/เครื่อง/กะนั้นเป็นหลักฐานย้อนหลัง",
      "Bluetooth HID เป็น Keyboard: ตั้ง Scanner ของเครื่องเป็น Prefix Mode (เช่น F9 + ข้อมูล + Enter) ที่หน้าเครื่องขาย เพื่อให้สแกนได้แม้กำลังพิมพ์ค้นสมาชิก/PIN โดยข้อมูลไม่หลุดเข้าช่องนั้น",
      "ฉลากเครื่องชั่ง prefix 22 ส่งน้ำหนักกรัมเข้าตะกร้าและ server ตรวจซ้ำตอนชำระ; ฉลาก prefix 21 ที่ฝังราคาจะถูกปฏิเสธเพื่อไม่ให้ยอด stock คลาดเคลื่อน",
      "เมนูที่ตั้ง Recipe จะจองและตัดวัตถุดิบตามสูตรกับ Modifier ที่เลือก และสร้าง Kitchen ticket หลังขายสำเร็จ; แก้สูตรภายหลังไม่เปลี่ยนบิลเก่า",
      "แท็บรับของให้เลือก PO ก่อน สแกนเป็นรายการร่าง ตรวจจำนวน/lot/วันหมดอายุ แล้วกดยืนยันครั้งเดียว; ต้องมีสิทธิ์ purchase.receive และของเข้าที่สาขาของเครื่องนี้",
      "ค้นหาสมาชิกก่อนชำระเพื่อใช้ส่วนลดตาม tier และแต้ม; ตั้งโปรแกรมและตรวจ ledger ที่ /admin/loyalty",
      "การสมัครสมาชิกจาก POS บันทึกสาขาและเครื่องจาก device token พร้อมกะที่เปิดและพนักงานที่ยืนยัน PIN; ดูต้นทางย้อนหลังได้ที่ Customers",
      "ราคาส่งเลือกได้ 2 แบบที่หน้า Products: ราคาคงที่เลือกไซซ์ M/XL ฯลฯ แยกกันได้ (หรือเลือกทุกไซซ์ให้ราคาเดียวกัน) และตั้งขั้นต่ำเท่ากันแต่ราคาคนละค่าได้; แบบรวมทุกไซซ์จะรวมจำนวนแล้วลดเปอร์เซ็นต์จากราคาปกติของแต่ละไซซ์ เช่น S/M/L รวมครบ 10 ชิ้น ลด 20% แต่ละไซซ์จึงยังมีราคาต่างกัน",
      "การแลกแต้มพิมพ์จำนวนในช่องกลางได้ หรือใช้ปุ่ม +/- ซึ่งขยับครั้งละ 1 หน่วยตามอัตราร้าน; ระบบใช้เฉพาะหน่วยเต็มและเก็บเศษไว้ เช่น มี 3,045 แต้ม อัตรา 100 แต้มต่อหน่วย ระบบใช้ 3,000 และคงเหลือ 45 แต้ม",
      "ก่อนรับเงิน ระบบจะตรวจราคาปกติ ราคาส่ง pack และโปรโมชันล่าสุดอีกครั้ง หากมีการแก้สินค้าหลังยิงเข้าตะกร้า ระบบจะอัปเดตยอดและให้ตรวจรับเงินใหม่แทนการขายด้วยราคาเก่า",
      "หน้าสรุปขาย Desktop แสดงราคาป้าย ส่วนลด และยอดหลังโปรต่อรายการ ของแถมระบุจำนวนที่ได้ฟรี ส่วนลดสมาชิก/คูปอง/แต้มและปัดเศษแยกท้ายบิล ช่องรับเงินมาเริ่มที่ยอดพอดีและตามยอดบิลอัตโนมัติจนกว่าจะกรอกเงินรับจริงหรือเลือกยอดธนบัตร ระบบจะไม่ทับเงินที่กรอกเองแม้ยอดบิลเปลี่ยน กดพอดีเพื่อกลับไปใช้ยอดอัตโนมัติ",
      "พักบิลได้ไม่เกิน 20 บิลต่อกะ แต่ไม่จอง stock และไม่ล็อกราคา; ตอนกลับมาขายระบบใช้ราคาและ stock ปัจจุบัน",
      "แท็บมัดจำใช้รับเงินครั้งแรก/รับเพิ่ม/รับยอดคงเหลือ/ปิดมัดจำของสาขานี้; รับครบต้องใช้ปุ่มรับยอดคงเหลือเพื่อส่งของ ตัด stock และออกเอกสารในขั้นเดียว — ถ้ามีสินค้าบังคับเลขเครื่อง ให้ยิงสินค้ากับ serial จริงใส่ตะกร้าก่อนกดรับยอดคงเหลือ",
      "ยอดขายเงินสดถูกนับเข้าลิ้นชักอัตโนมัติเมื่อขายสำเร็จ ห้ามบันทึกเป็นเงินเข้าซ้ำ; เมนูเงินเข้าใช้เฉพาะเงินจากนอกยอดขาย เช่น เติมเงินทอนจากเจ้าของหรือรับจากลิ้นชักอื่น ทุกเงินเข้า/ออกต้องมีเหตุผล และเงินออกต้องใช้ PIN ผู้อนุมัติคนที่สองเสมอ",
      "ค่าใช้จ่ายหน้าร้านแยกจากการย้ายเงิน: จ่ายค่าน้ำแข็ง/วัตถุดิบแบบจ่ายตรง หรือเบิกไปซื้อแล้วกลับมาลงยอดจริง; เงินทอนจะกลับเข้าลิ้นชักและเงินเกินจะออกเพิ่มอัตโนมัติ โดยต้องปิดยอดเบิกทั้งหมดก่อนปิดกะ",
      "ร้านที่มีเจ้าของคนเดียวเลือก ‘เจ้าของคนเดียว · สำรองจ่ายส่วนตัว’ ได้ บัญชีต้องมีสิทธิ์ pos.expense.personal และต้องใส่เลขที่ใบเสร็จ/หลักฐาน รายการนี้เป็นค่าใช้จ่ายของร้านแต่ไม่หักเงินในลิ้นชัก; การคืนเงินให้เจ้าของภายหลังยังเป็นเงินออกและต้องมีผู้อนุมัติคนที่สอง",
      "ถ้าต้องจ่ายของจุกจิกบ่อย ให้เลือกบัญชี Administrator ที่เครื่อง POS ใส่ PIN แล้วกดตรวจสิทธิ์/ยอดใหม่ จากนั้นเติม ‘กระเป๋าเงินสดย่อยสาขา’ จากเงินเจ้าของหรือบัญชีร้านพร้อมหลักฐาน; พนักงานจึงเลือกวิธีจ่าย ‘เงินสดย่อยร้าน’ ได้ ระบบหักจากยอดกระเป๋าและไม่แตะยอดลิ้นชัก",
      "Void ใช้เมื่อบิลลงผิดและกะยังเปิด ต้องมีเหตุผลกับผู้อนุมัติคนที่สอง; หลังปิดกะให้ทำ Return แทน",
      "ดู X report ระหว่างกะและ Z report หลังปิดกะ เพื่อตรวจยอดคาดหวัง ยอดนับจริง และผลต่าง",
    ],
  },
  {
    title: "Locations / Stock Transfers / Stock Counts",
    desc: "จัดการโครงสร้างสาขาและงานคลังระหว่างสาขา รวมถึงการนับชั้นวางแบบไม่ทับยอดขายระหว่างนับ",
    bullets: [
      "Locations ใช้เพิ่ม/แก้สาขาที่จะรับ stock, ใช้กับ POS, และเป็นปลายทางของงานโอน",
      "ร้านที่ใช้เลขคิวรับของเปิดครั้งเดียวได้ที่ Locations → แก้ไขสาขา → เลขคิวรับของ เพื่อให้เครื่องขายออนไลน์ทุกเครื่องในสาขาออกเลขหลังขาย ตั้งคำนำหน้า เลขเริ่มต้นของวันใหม่ การโชว์คิวกำลังเตรียม ระยะเวลา spotlight กี่นาทีหลังเรียกแล้วจึงซ่อน (0 = รอพนักงานปิดเอง) ข้อความบนจอ และเสียงประกาศ AI Studio/เสียงสำรองได้; เมื่อกด เรียกคิว หรือ เรียกซ้ำ เครื่องขายจะพูดประโยคเต็มหลังเซิร์ฟเวอร์ยืนยันสำเร็จ โดยใช้ AI Studio ก่อน เสียงพูดภาษาไทยของเครื่องเมื่อยังไม่มี voice-pack และกริ่งเป็นทางเลือกสุดท้าย กด เสียงเตือน: ตั้งค่า → พูดคิว 001 เพื่อทดสอบลำโพงและความดังก่อนเปิดร้าน ส่วนจอคิวมีปุ่มเปิดเสียงเฉพาะจอเพิ่มเติม; การเปลี่ยนคำนำหน้าหรือเลขเริ่มต้นไม่เปลี่ยนคิวที่ออกแล้ว และการซ่อนอัตโนมัติไม่ลบประวัติพนักงาน",
      "หน้า Orders แสดงสาขาที่ขาย/จองของ พร้อม POS device และกะเมื่อเป็นบิลหน้าร้าน เพื่อแยกยอดขาย/คืนสินค้า/ตามบิลข้ามสาขาได้โดยไม่ต้องเดาจากเลขใบเสร็จ",
      "หน้า Products แสดงสต็อกเป็นสาขา × ไซซ์ พร้อมยอดรวมทุกสาขา ของระหว่างทาง ของกักกัน และยอดสูญหายจากใบโอนที่ต้องตามต่อ; การปรับยอดและจุดเตือนต้องระบุสาขาเสมอ",
      "ใบโอนทำสองขั้น: ส่งออกจากต้นทาง แล้วรับเข้าปลายทาง; ของระหว่างทางไม่อยู่ใน stock ของสาขาใด หากล็อตต้นทางถูกพักใช้หลังส่ง ต้องแก้สถานะงานคุณภาพก่อนรับเข้าสต็อกพร้อมขาย ใบโอนยังคงอยู่ระหว่างทางเมื่อรับไม่สำเร็จ",
      "ตอนรับให้แยกจำนวนรับสภาพดี เสียหาย/กักกัน และไม่พบ; ถ้ามีส่วนต่างต้องเลือกสาเหตุและกรอกหมายเหตุ สินค้าเสียหายจะไม่เข้ายอดพร้อมขาย และสินค้าไม่พบจะแสดงเป็นยอดสูญหายแยกจากของที่บริษัทยังถือ",
      "ใบนับเก็บ snapshot ตอนกรอกรายการครั้งแรก และตอน Apply จะเพิ่มเฉพาะผลต่าง ไม่เขียนทับยอดปัจจุบัน; การเปิดใบนับใช้คีย์คำขอเดิมเมื่อส่งซ้ำ ผู้มีสิทธิ์ inventory.count.apply อ่านใบนับได้ แต่ต้องมี inventory.count จึงเปิด แก้ หรือยกเลิกได้",
      "POS Mobile → สต็อก → ค้นหา: ใช้ชื่อ SKU หรือบาร์โค้ดเพื่อดูยอดสาขาเครื่องด้วยสิทธิ์ product.view ยอดเป็นหน่วยฐานและค้นหาไซซ์ได้แม้ยังไม่มีสต็อก กดค้นหาเดิมเพื่อดึงยอดล่าสุด สินค้าล็อต/วันหมดอายุโอนได้ตามล็อต FEFO แต่ยังนับแบบยอดรวมไม่ได้ หากยอดล็อตปลายทางไม่ตรงหรือเลขล็อตเดียวกันมีวันหมดอายุต่างกัน ต้องตรวจแก้ก่อนรับโอน สินค้า Serial, ชุด, สูตร และไม่ถือสต็อกยังไม่รองรับการโอน/นับแบบยอดรวม",
      "พนักงานคลังที่มี inventory.count กรอกตัวเลขได้ แต่ต้องมี inventory.count.apply จึงยืนยันผลต่างเข้าสต็อกจริงได้",
      "เริ่มจาก Locations ถ้าร้านยังไม่มีหลายสาขา จากนั้นค่อยใช้ Stock Transfers และ Stock Counts",
      "ข้อมูลพื้นฐานที่จอดรถอยู่ที่ Locations → เพิ่ม/แก้ไขสาขา → ที่จอดรถ ใช้ได้ทุกรูปแบบร้าน: ระบุมี/ไม่มี/ยังไม่ทราบ จำนวนช่องรวม ทางเข้า ค่าจอด เวลา ข้อจำกัด และลิงก์แผนที่ แล้วเปิดเผยให้ลูกค้าเมื่อพร้อม AI จะไม่ถือว่าจำนวนช่องคือจำนวนที่ว่างขณะนี้",
    ],
  },
  {
    title: "Reports & Commission",
    desc: "ดู KPI ย้อนหลัง, ดาวน์โหลดไฟล์รายงาน, และเช็กคอมมิชชันพนักงานขาย",
    bullets: [
      "Reports มี date range, KPI ยอดขาย, top products, inventory summary, และรายงาน POS returns / refunds",
      "AI Report Generator สร้าง Excel / CSV / PDF และเปิดดาวน์โหลดไฟล์ย้อนหลังได้",
      "ถ้าต้นทุนสินค้ายังไม่ครบ รายงานกำไรจะเตือนว่า data ไม่ครบแทนการเดาศูนย์",
      "Commission ใช้ดูอัตราคอม, ผลตามรอบเวลา, และยอดที่โดน claw back จาก return",
    ],
  },
  {
    title: "Settings / Realtime Diagnostics / Billing",
    desc: "ตั้งข้อมูลร้าน, ช่องทางขาย, webhook/token, บัญชีรับเงิน, AI provider, ทดสอบ realtime และดูแพ็กเกจ",
    bullets: [
      "Shop information ใช้กรอกชื่อร้าน, business type, เวลาเปิด, ช่องทางติดต่อ, ประเทศ, สกุลเงิน และค่าจัดส่ง",
      "Payment accounts ใช้กรอก bank / PromptPay ที่ AI และ checkout จะอ้างอิงตามของจริงเท่านั้น",
      "Channels ใช้วาง token, ตรวจสถานะสุขภาพ, และแก้ webhook ตามแต่ละแพลตฟอร์ม",
      "Realtime Diagnostics ใช้ทดสอบสัญญาณ Inbox แบบไม่ต้องรอลูกค้าจริง",
      "ตั้ง AI provider / BYOK ได้ที่นี่ แต่การยืนยันสลิปและงานการเงินยังต้องมีคนกดยืนยันเสมอ",
      "Billing ใช้ดูAI point, usage, ledger และการใกล้หมด quota ของ shared key หรือ BYOK",
      "ประวัติการใช้ AI รายคำขออยู่ที่ Settings → ประวัติการใช้ AI: Administrator ของร้าน หรือผู้ดูแลแพลตฟอร์มที่เข้าดูร้านผ่าน flow ที่อนุญาต ดูคำสั่งและคำตอบที่ปกปิดข้อมูลอ่อนไหว, ผลทูล, point และต้นทุนที่บันทึกได้; ข้อมูลเก่าที่ไม่มีประวัติจะไม่ถูกสร้างย้อนหลัง",
    ],
  },
  {
    title: "AI Assistant / AI Quality",
    desc: "ถามข้อมูลหลังบ้าน, สร้างคำขอให้คนกดยืนยัน, และตรวจคุณภาพคำตอบของ AI",
    bullets: [
      "เปิด AI Work Assistant ได้จากปุ่มลอยทุกหน้าหลังบ้าน เพื่อถามความสามารถของระบบ วิธีใช้เมนู หรือข้อมูลจริงที่สิทธิ์ของคุณอนุญาตให้ดูได้",
      "Assistant ใช้บริบทหน้าปัจจุบันช่วยตอบ เช่น ขั้นตอนหน้า POS, รายงาน, สต็อก, ลูกค้า, แต้มสะสม และคูปอง พร้อมลิงก์ไปหน้าที่ผู้ใช้เข้าถึงได้",
      "งานที่กระทบเงิน/สต็อก/การลบข้อมูลจะเป็น propose-only และต้องกด Confirm เอง",
      "AI Quality ใช้ดู success / handoff / unresolved rates, sampled conversations, และ tool failures",
      "เปิดหลักฐานคำตอบเพื่อดูคู่คำถาม–คำตอบจริงและข้อมูลจากเครื่องมือ หรือค้นรหัสข้อความ AI ที่ไม่ได้สุ่มตรวจ สถานะเก็บครบไม่ใช่การรับรองว่าตอบถูก ข้อมูลส่วนตัวถูกตัดออก และไม่ยืนยันการส่งถึงลูกค้า",
      "Playground เป็นพื้นที่ทดสอบ flow แชทและ stock สำหรับทีมที่มีสิทธิ์ด้าน AI quality",
    ],
  },
  {
    title: "Profile / Users / Permissions / Audit",
    desc: "ตั้งค่าบัญชีตัวเอง, จัดการผู้ใช้ในร้าน, ดูสิทธิ์ และตรวจย้อนหลังว่าใครแก้อะไร",
    bullets: [
      "Profile ใช้ตั้งธีม, ภาษา, คำลงท้าย, รูปโปรไฟล์, และดู permission ของบัญชีตัวเอง",
      "Users ใช้เพิ่ม/แก้พนักงานในร้านตามสิทธิ์ที่มี ผู้จัดการจัดการได้เฉพาะบทบาทที่ต่ำกว่า เช่น Sales, Warehouse และ Cashier; บัญชี Pharmacist ที่ใช้สิทธิ์ทางคลินิกต้องให้ Administrator จัดการ",
      "สร้างบัญชีทีมงานแล้วให้ตั้ง PIN ที่ POS Devices แยกต่างหากหากต้องขายหน้าร้าน การเพิ่มผู้ใช้ยังไม่ส่งคำเชิญหรือรหัสผ่านให้พนักงานอัตโนมัติ; ก่อนลบต้องส่งต่องานที่ยังมอบหมายไว้ และแชทค้างต้องมีผู้ที่พร้อมและมีสิทธิ์ Inbox รับช่วงต่อ บัญชีที่มีประวัติธุรกรรมบางชนิดอาจลบไม่ได้",
      "Permissions ใช้ดู matrix สิทธิ์ต่อ role สำหรับร้านของคุณ ถ้าบัญชีมีสิทธิ์เข้าถึง",
      "Audit log ใช้ตรวจ action สำคัญย้อนหลัง โดยเฉพาะเรื่องเงิน สต็อก และการอนุมัติ",
      "Getting Started เหมาะกับร้านใหม่ที่ยังตั้งร้านไม่ครบและอยากเดิน checklist แบบ onboarding",
    ],
  },
  {
    title: "Revision History",
    desc: "ดู snapshot ก่อนแก้ไข, เปิด detail, และ compare 2 version สำหรับ records สำคัญ",
    bullets: ["รองรับ Products / Orders / Payment / Shipping", "ค้นหาด้วย SKU, ID, status, reference หรือ tracking", "Editor แสดง user login สำหรับ revision ใหม่หลังระบบส่ง editor context แล้ว"],
  },
  {
    title: "Billing & Plan",
    desc: "ดูแพ็กเกจ, AI point, usage breakdown, ledger และสิ่งที่ใช้โควตาไปในเดือนนี้",
    bullets: [
      "ดู point คงเหลือ, ใช้ไปแล้ว, request count, provider calls, และ estimated cost แยกกัน",
      "ข้อมูลกลางแพลตฟอร์มกำหนดโควตา AI point รายเดือนเพียงค่าเดียว ทุกแพ็กเกจมีออเดอร์ไม่จำกัดและตั้งเพดานออเดอร์ไม่ได้ ยอดช่องทางใน Billing นับรวมรายการที่ปิดไว้ตามโควตาด้วย",
      "point คิดหนึ่งครั้งต่อคำขอ แม้ AI จะเรียกหลายรอบหรือเปลี่ยน provider; token เป็นอีกหน่วยหนึ่ง ยอดมุมซ้ายล่างจะอ่านใหม่หลังใช้งาน และตรวจงานเบื้องหลังทุก 30 วินาที",
      "Free 100 point/เดือน, Pro 990 บาท 1,000 point/เดือน, Growth 1,990 บาท 2,500 point/เดือน, Business 4,900 บาท 5,000 point/เดือน และ Enterprise Factory เริ่ม 29,900 บาท 10,000 point/เดือน รีเซ็ตวันที่ 1 เวลา 00:00 น. ไทย ไม่มีเพดานต้นทุน USD ต่อร้าน; BYOK จ่ายกับ provider ของร้านแยกต่างหาก",
      "แพ็กเกจ Cloud: Free 100 SKU/2 ผู้ใช้, Pro 5,000 SKU/5 ผู้ใช้, Growth 15,000 SKU/15 ผู้ใช้, Business 50,000 SKU/40 ผู้ใช้, Enterprise Factory 200,000 SKU/150 ผู้ใช้ ทุกแผนไม่จำกัดบิล ร้านใหม่มีโควตาสาขา/เครื่อง POS/ช่องทาง: Free 1/1/1, Pro 1/3/3, Growth 3/6/5, Business 5/10/10, Enterprise 10/50/20 ราคารายปีคือ 0/9,900/19,900/49,000/เริ่ม 329,000 บาท นับรายการที่ลงทะเบียนรวมที่ปิดไว้ ล็อกเฉพาะการเพิ่ม ของเดิมยังแก้และเปิดกลับได้แม้ลดแพ็กเกจ Enterprise ต้องประเมิน workload และทำสัญญารายปี ร้านเดิมก่อน migration 10.75 และ Retail Local คงสิทธิ์ไม่จำกัดทั้งสามหมวด",
      "Platform admin ดู conversion และต้นทุน AI 30 วันล่าสุดได้ใน Tenants แยกกลุ่มสมัครใหม่กับร้านเดิม การเปลี่ยน Free เป็น Pro/Business ไม่ใช่หลักฐานชำระเงิน แยก shared/BYOK และครั้งที่ไม่ทราบต้นทุน ยังไม่รวมต้นทุนดำเนินงานอื่นหรือ recurring billing",
      "สิทธิ์ฟีเจอร์: ร้านใหม่มีสิทธิ์ตั้งเวลาส่งรายงานตั้งแต่ Pro แต่ระบบจะส่งตามเวลาก็ต่อเมื่อเซิร์ฟเวอร์เปิดงานนี้แล้ว ถ้าหน้าตั้งค่าขึ้นว่ายังไม่เปิดให้ใช้ ให้สร้างรายงานเองที่หน้ารายงาน และสร้างการวิเคราะห์ Retention ใหม่ได้ใน Business ร้านเดิมก่อน rollout คงสิทธิ์ทั้งสองถาวร ไม่ปลดโควตาสินค้า/ผู้ใช้/AI เมื่อลดแพ็กเกจ ตารางรายงานและเคสเดิมยังทำงานต่อได้ ใช้ปุ่มอัปเดตเฉพาะเคสเดิมเพื่อติดตามผล Retention งานหลักและ Retail Local ไม่ถูกล็อก การดูรายงานตั้งเวลาต้องมี report.view การแก้ผู้รับ/ตารางหรือส่งทดสอบต้องมี report.email แม้เป็นร้านเดิม งานส่งตามตารางที่มีอยู่ยังทำงานต่อเหมือนเดิม",
      "ระบบพักคำขอ shared AI ใหม่เมื่อ point หมด ต้นทุน USD และต้นทุนที่ยังตรวจสอบไม่ได้ยังเก็บเพื่อรายงาน แต่ไม่ใช้เป็นเพดานการใช้งาน",
      "แถบเตือนแสดง point ที่ 80%, 90% และเมื่อหมด กระดิ่งเก็บประวัติให้ Administrator/Manager โดยไม่แจ้งซ้ำระดับเดิมในรอบเดือน รีเซ็ตวันที่ 1 เวลา 00:00 น. ไทย; Retail Local ไม่แสดง point หรือแพ็กเกจ AI แต่แสดงสถานะคีย์และการใช้งาน",
      "ถ้าใช้ shared key ระบบจะแจ้งใกล้หมด / หมด quota เพื่อให้ทีมเตรียมรับงานด้วยมือ",
      "เปิดดู ledger เพื่อไล่ว่า AI ถูกใช้กับงานใดของร้านบ้างในรอบบิล",
      "ถ้าใช้ BYOK รายละเอียด quota จะต่างจาก shared key และยังควรกลับไปดู Settings เพื่อเช็ก provider/model",
    ],
  },
  {
    title: "Architecture / Tenants / Report Schedule / Roles",
    desc: "เมนูฝั่ง platform admin สำหรับดูโครงสร้างระบบหลายร้าน, จัดการ tenant, ตารางรายงาน, และ role กลางของทั้งระบบ",
    bullets: [
      "Architecture ใช้ดูภาพรวมองค์ประกอบของระบบและความสัมพันธ์ระดับ platform มากกว่างานปฏิบัติการรายวันของร้าน",
      "Tenants ใช้ดูหรือจัดการข้อมูลร้านทั้งหมดในมุม platform ไม่ใช่เฉพาะร้านปัจจุบัน",
      "การเปิด/ระงับร้านและเปลี่ยนแพ็กเกจใน Tenants ต้องตรวจชื่อร้านและกดยืนยันก่อนบันทึก; การเปลี่ยนแพ็กเกจไม่ใช่หลักฐานว่าร้านชำระเงินแล้ว",
      "Report Schedule ใช้ตั้งหรือทบทวนงานส่งรายงานตามเวลาให้หลายร้านหรือส่วนกลาง",
      "Roles ใช้จัดการ role กลางของระบบ; สำหรับ user ทั่วไปในร้านมักดูที่ Permissions และ Users มากกว่า",
      "กลุ่มนี้เหมาะกับ platform admin หรือทีม implement มากกว่าพนักงานร้านทั่วไป",
    ],
  },
  {
    title: "Files / Logs / Mail log / Support / Batch / Health / ENV / Dev / Playground",
    desc: "เมนูตรวจระบบ แก้ปัญหา และทดสอบภายใน โดยรอบนี้ตั้งใจไม่รวมเมนู Posts ตามที่กำหนด",
    bullets: [
      "Files ใช้ดูไฟล์ที่ระบบเก็บหรือแนบไว้ในงานต่าง ๆ ส่วน Logs และ Mail log ใช้ไล่เหตุการณ์หรือการส่งอีเมลย้อนหลัง",
      "Support Tickets ใช้ตามเรื่องปัญหาที่ถูกรายงานเข้ามา และส่งต่อให้ทีมที่เกี่ยวข้อง",
      "Batch & Cron ใช้ดูงาน background/scheduled jobs, ส่วน System Health ใช้ดูสภาพระบบแบบ read-only",
      "ผู้ดูแลแพลตฟอร์มเปิดเมนู ⋮ ข้างชื่อบัญชี แล้วเลือก เกี่ยวกับ BMS POS+ เพื่อดูและคัดลอกรหัสบิลด์ของเว็บ มือถือให้เปิดแถบด้านข้างก่อน",
      "ENV และ Dev Console เป็นเมนูสำหรับตรวจ config หรือ query/debug ภายใน จึงควรใช้โดยคนที่เข้าใจผลกระทบของข้อมูล",
      "Fake data และ Playground ใช้ทดสอบหรือสาธิตระบบโดยไม่ปะปนกับงานร้านจริง เมื่อบัญชีมีสิทธิ์เข้าถึง",
    ],
  },
];

const ONBOARDING_CARDS_TH: OnboardingCard[] = [
  {
    title: "เริ่มร้านใหม่ใน 30 นาทีแรก",
    desc: "เหมาะกับเจ้าของร้านหรือแอดมินที่กำลังเปิดร้านใหม่และอยากให้ทีมเริ่มใช้งานได้เร็วที่สุด",
    steps: [
      "เปิด Getting Started เพื่อไล่ checklist พื้นฐานก่อนว่าร้านยังขาดอะไรบ้าง",
      "กด ใช้หมวดหมู่ตั้งต้น เพื่อคัดลอกหมวดหมู่ตามประเภทร้าน ร้านแก้ต่อได้ และกดซ้ำจะไม่เพิ่มหรือทับรายการเดิม",
      "เข้า Settings เพื่อกรอกชื่อร้าน, เวลาเปิด, บัญชีรับเงิน, ค่าส่ง, webhook/token และ AI provider",
      "เข้า Products เพื่อเพิ่มสินค้าหลักอย่างน้อยชุดแรก พร้อมราคาและ stock",
      "ถ้าจะขายหน้าร้าน ให้เข้า POS Devices และ POS Readiness ก่อนเปิดขายจริง",
      "ปิดท้ายที่ Dashboard เพื่อดูว่าสัญญาณ low stock, channel health และงานค้างเริ่มสะท้อนแล้วหรือยัง",
    ],
    href: ROUTES.gettingStarted,
    ctaLabel: "เปิด Getting Started",
  },
  {
    title: "วันแรกของพนักงานตอบแชท",
    desc: "สำหรับคนที่ต้องเริ่มรับแชท, แชร์สินค้า, แจกคูปอง, และตามออเดอร์ต่อทั้งวัน",
    steps: [
      "เริ่มที่ Inbox เพื่อดูแชทใหม่, badge, และ Customer 360",
      "เรียนรู้ Mentions และ Restock subscriptions เพื่อไม่พลาดงานที่ทีมโยนต่อหรือรายการรอของเข้า",
      "ฝึกแชร์สินค้า/คูปองจาก draft ก่อนกดส่งจริง และเปิดออเดอร์จากหน้า Inbox",
      "ตามงานต่อที่ Orders, Payment, และ Shipping เป็น flow เดียว",
      "ถ้าหาลูกค้าหรือ order ไม่เจอ ให้ใช้ Customers และ search บนแต่ละหน้าแทนการไล่หาเอง",
    ],
    href: ROUTES.inbox,
    ctaLabel: "เปิด Inbox",
  },
  {
    title: "วันแรกของพนักงาน POS",
    desc: "สำหรับคนขายหน้าร้านที่ต้องเปิดกะ, รับเงิน, จัดการเงินลิ้นชัก และปิดยอดให้ถูกต้อง",
    steps: [
      "เช็ก POS Devices ว่าเครื่องจับคู่แล้ว, PIN ใช้ได้, และผูกสาขาถูกต้อง",
      "เปิด POS Readiness ดู blocker ก่อนขาย เช่น ภาษี, stock, refund ค้าง หรือสิ่งที่ร้านขายยังไม่พร้อม",
      "ลองขายบิลตัวอย่าง 1 ใบให้ครบตั้งแต่สแกน → รับเงิน → พิมพ์/ส่งใบเสร็จ",
      "เข้าใจความต่างระหว่าง Void, Return, Refund settlement, และ Cash movement ก่อนใช้กับลูกค้าจริง",
      "ก่อนจบกะให้ดู X/Z report และเคลียร์รายการค้าง โดยเฉพาะ non-cash refund ที่ยัง pending",
    ],
    href: ROUTES.posDevices,
    ctaLabel: "เปิด POS Devices",
  },
  {
    title: "เวลาไล่ปัญหาหรือเช็กว่าใครทำอะไร",
    desc: "ใช้ตอนระบบดูเหมือนไม่ทำงานตามคาด หรืออยากย้อนดูการแก้ไขและสิทธิ์",
    steps: [
      "เปิด Realtime Diagnostics เมื่อต้องเช็กว่า Inbox รับสัญญาณหรือข้อความทดสอบได้จริงไหม",
      "เปิด Audit log เพื่อตรวจ action สำคัญด้านเงิน, stock, หรือ approval",
      "เปิด Revision History เมื่อต้องดูว่า record ไหนถูกแก้อะไรไปบ้าง",
      "เปิด Permissions หรือ Users ถ้าสงสัยว่าปุ่มหายเพราะสิทธิ์ไม่พอ",
      "เปิด AI Quality เมื่อต้องย้อนดูคุณภาพคำตอบ AI หรือ tool failures",
    ],
    href: ROUTES.realtimeDiagnostics,
    ctaLabel: "เปิด Realtime Diagnostics",
  },
];

const SIDEBAR_MAP_GROUPS_TH: SidebarMapGroup[] = [
  {
    title: "แถวบนสุด (อยู่เหนือทุกหมวด)",
    items: [
      { label: "Dashboard", href: ROUTES.dashboard, note: "ภาพรวมร้านวันนี้, งานค้าง, low stock, channel health และ action ที่ระบบแนะนำ" },
      { label: "Inbox", href: ROUTES.inbox, note: "แชทหลัก, Customer 360, แชร์สินค้า/คูปอง และจุดเริ่มต้นของงานขายรายวัน" },
      { label: "Mentions", href: ROUTES.mentions, note: "ดูข้อความหรือเคสที่ทีม mention หาเรา เพื่อไม่ให้งานตกหล่น" },
      { label: "Pharmacy Intake Queue", href: ROUTES.pharmacyQueue, note: "คิวเคสจริงที่ต้องให้ทีมร้านยาหรือผู้มีใบอนุญาตตามต่อ" },
    ],
  },
  {
    title: "การขาย",
    items: [
      { label: "คลินิกผู้ป่วยนอก (pilot)", href: ROUTES.clinic, note: "ใช้ข้อมูลสังเคราะห์เท่านั้น: ลงทะเบียน นัดหมาย เวชระเบียนที่ลงนาม และค่าบริการแบบจำกัด ต้องมีสิทธิ์คลินิกแยก" },
      { label: "งานปฏิบัติการและคุณภาพ", href: ROUTES.operations, note: "ต้นแบบ Checklist งานตามเวลา หลักฐานการตรวจ และงานแก้ไขแยกสาขา" },
      { label: "Orders", href: ROUTES.orders, note: "ติดตามออเดอร์ตั้งแต่ PENDING จนถึงปิดงาน" },
      { label: "คำขอคืนสินค้า", href: ROUTES.returnRequests, note: "ตรวจคำขอและหลักฐาน ก่อนทำคืนจริงผ่าน POS/OMS" },
      { label: "ใบเสนอราคา", href: ROUTES.quotations, note: "สร้างร่างแบบไม่จองสต็อก ให้ผู้มีสิทธิ์อีกคนอนุมัติ บันทึกว่าส่งและลูกค้ายอมรับ แล้วแปลงเป็นออร์เดอร์โดยตรวจสต็อกซ้ำ; ราคาทุกรายการรวม VAT ค่าส่งต้องทราบ และงานส่งต้องมีที่อยู่หน้างานก่อนอนุมัติ; งานรับที่สาขายืนยันส่งมอบแยกจากร้านอาหาร" },
      { label: "Shipping", href: ROUTES.shipment, note: "สร้าง shipment, ใส่ tracking, sync carrier และปิดงาน" },
      { label: "ภาพรวมกะ POS", href: ROUTES.posShifts, note: "กะที่เปิด/ปิด ยอดขายต่อกะ เงินในลิ้นชัก และส่วนต่างตอนนับ" },
      { label: "กระดานครัว", href: ROUTES.kitchen, note: "ตั๋วครัวรวมตามโต๊ะ/รอบ/สถานี พร้อมเกณฑ์เวลาต่อสถานี" },
      { label: "จัดผังร้าน", href: ROUTES.restaurantFloor, note: "จัดโซน โต๊ะ รูปทรง และตำแหน่งบนผังแยกตามสาขา สำหรับร้านอาหาร" },
      { label: "จอ Kiosk รับที่เคาน์เตอร์ (pilot)", href: ROUTES.retailKiosk, note: "ร้านอาหารและเครื่องดื่มเลือกสาขา ลงทะเบียนเครื่อง ออก URL และเลือกสินค้าเฉพาะจอ; คำขอรอพนักงานตรวจและขายผ่าน POS" },
      { label: "แพลตฟอร์มเดลิเวอรี", href: ROUTES.deliveryPlatforms, note: "ตั้งค่า provider, mapping, ตรวจ incident/timeline และกระทบยอด settlement; สิทธิ์การเงินอย่างเดียวเห็น Analytics/Finance; เปิด dispute เพื่อแนบภาพหลักฐาน; retry และเปลี่ยน dispute ต้องยืนยัน" },
      { label: "โต๊ะบอร์ดเกม", href: ROUTES.boardGame, note: "เปิดโต๊ะ จับเวลา แจ้งเตือน แยกกลุ่มบิล ยืมคืนเกม และส่งยอดไปเก็บเงินที่ POS" },
      { label: "คู่มือแคชเชียร์", href: ROUTES.posManual, note: "ขั้นตอนหน้าเคาน์เตอร์: เปิดกะ ขาย คืนของ พักบิล และปิดกะ" },
    ],
  },
  {
    title: "สินค้าและสต็อก",
    items: [
      { label: "Products", href: ROUTES.products, note: "เพิ่มสินค้า, ราคา, stock, รูป, import, และข้อมูลพร้อมขาย" },
      { label: "สเปกสินค้า", href: ROUTES.productSpecs, note: "บันทึกขนาด น้ำหนัก เกรด มาตรฐานและข้อจำกัดจากเอกสารต้นทาง ให้พนักงานอีกคนอนุมัติก่อนเผยแพร่ให้ AI ลูกค้า" },
      { label: "ราคาสินค้าชั่ง", href: ROUTES.weightedPrices, note: "ตั้งราคารวม VAT ต่อกิโลกรัมบนสินค้าที่นับสต็อกเป็นกรัมและใช้ฉลากเครื่องชั่ง prefix 22 ยอดบิลคำนวณจากกรัมที่ server ตรวจซ้ำ" },
      { label: "รูปแบบสต็อก", href: ROUTES.stockModels, note: "ตั้งว่าสินค้าถูกตัดออกจากชั้นแบบไหน (ตรง/สูตร/ชั่ง/ไม่คุมสต็อก) และความสามารถของร้าน" },
      { label: "คู่มือต้นทุนสูตรและ Food cost", href: "/learn/recipe-food-cost", note: "ใส่ Yield กับ Q-Factor อ่าน Food cost % และหาราคาจากเป้า พร้อมภาพหน้าจอและตัวอย่างคำนวณเต็มหนึ่งจาน" },
      { label: "ต้นทุนบุฟเฟต์", href: ROUTES.buffet, note: "ตั้งแพ็กเกจและราคาต่อหัว วางแผนต้นทุน เปิดรอบบริการ เบิกวัตถุดิบเข้ารอบครั้งเดียว บันทึกเติม/เหลือ/เสีย แล้วเทียบแผนกับผลจริง — ขายต่อหัวไม่ตัดวัตถุดิบซ้ำ และต้นทุนที่ไม่มีหลักฐานจะแสดงว่าไม่ทราบ" },
      { label: "วางแผนร้านอาหาร/คาเฟ่", href: ROUTES.restaurantPlanning, note: "บันทึกแผนเปิดร้านหลายสถานการณ์ จุดคุ้มทุน/คืนทุน/ความจุที่นั่ง และฐานจากยอดขายจริงรายสาขาและประมาณการเงินสดแยกจากบัญชีจริง; ใช้ workbook และผล Price Plan จากเซิร์ฟเวอร์ประกอบการทบทวน" },
      { label: "แบบฟอร์มร้านอาหาร/คาเฟ่", href: ROUTES.restaurantTemplates, note: "65 แบบฟอร์มใน 9 หมวด — งานที่ระบบทำอยู่แล้วเปิดหน้าจริง ที่เหลือดาวน์โหลด Excel (มีสูตร)/PDF; เป็นแบบฟอร์มเปล่า ไม่ใช่หลักฐาน" },
      { label: "Product packs", href: ROUTES.productPacks, note: "เพิ่มหน่วยขาย/บาร์โค้ดเสริม เช่น pack หรือหลายชิ้นต่อหน่วย" },
      { label: "Product labels", href: ROUTES.productLabels, note: "พิมพ์สติกเกอร์บาร์โค้ดจากสินค้าและ pack ที่ตั้งไว้แล้ว" },
      { label: "Purchase (PO)", href: ROUTES.purchase, note: "สร้าง PO, จับคู่ SKU ผู้ขาย, และรับของเข้าคลัง" },
      { label: "ล้งปลา", href: ROUTES.fishIntake, note: "รับปลาตามน้ำหนักจริง นำเข้าประวัติ Excel แยกจากสต็อก โดยตรวจแถวที่มีน้ำหนักหรือยอดเงินแต่ไม่มีชื่อปลา และลงยอดตั้งต้นที่นับจริง; ราคาขาย 43.17 บาท/กก. ยังคิดตามน้ำหนักกรัมไม่ตรง ห้ามเปิดขายในอัตรานี้" },
      { label: "ภาพรวมเจ้าของล้งปลา", href: ROUTES.fishOwner, note: "เลือกวันที่ดูยอดรับปลาจริงและส่วนต่างบิล; นับตำแหน่งพร้อมขาย/ห้องเย็นให้ครบยอดล็อตสินค้าชั่งน้ำหนักหน่วยกรัมและนับใหม่เมื่อล็อตขยับ; สร้างแผนส่งตามลูกค้าแล้วผูกบิลจริงทีละเที่ยว โดยน้ำหนักคืนบางส่วนที่ไม่ใช่ void จะลดยอดส่งคงเหลือ ดูยอดรอชำระและลูกหนี้ ส่วนต่างสินค้า-ต้นทุนเป็นประมาณการจากยอดรายการก่อนส่วนลดรวม/VAT กับมูลค่าสต็อกที่ตัดจริง รายการคืนคิดในวันที่บันทึกแม้ยังคืนเงินไม่ครบ ส่วนกำไรหลังจัดสรรค่าใช้จ่ายเป็นประมาณการตามสัดส่วนยอดขายสินค้าก่อนคืนเมื่อหลักฐานเดือนนั้นครบ รายการคืนยังแสดงยอดติดลบแต่ไม่รับค่าใช้จ่ายร่วมซ้ำ" },
      { label: "Stock Transfers", href: ROUTES.stockTransfers, note: "โอนแบบส่งออก/รับเข้า 2 ขั้น สร้างต้องมีสิทธิ์ทั้งสองสาขา ส่ง/ยกเลิกใช้สิทธิ์ต้นทาง รับใช้สิทธิ์ปลายทาง หากผลไม่ชัดเจนให้กด ตรวจผลคำขอเดิม ระบบเก็บคำขอไว้เมื่อรีโหลดแท็บเดิม ห้ามสร้างซ้ำในแท็บหรือเครื่องอื่น" },
      { label: "Branch Requisitions", href: ROUTES.branchRequisitions, note: "สาขาสร้างร่าง → ส่งคำขอ → คิวรอตรวจ → อนุมัติจำนวนพร้อมเหตุผลรายบรรทัด → สร้างใบโอนร่างหรือผูก PO ใช้ตัวกรองวัน/ความเร่งด่วนและขยายยอดรวมเพื่อดูแต่ละสาขา กดเลขเอกสารเพื่อเปิดใบโอน/PO จริง ประวัติแสดงส่ง-รับ-ส่วนต่าง มีสรุปอัตราเติมสินค้าและเวลารอ การแจ้งเตือนล่าสุดอัปเดตทุกนาทีแบบ best effort หลังบันทึก คำขอไม่ตัดสต็อกและยอดรับ PO ไม่ถือว่าสาขารับแล้ว กดรีเฟรชเพื่อตรวจความคืบหน้า" },
      { label: "Stock Counts", href: ROUTES.stockCounts, note: "นับสต็อกแบบ snapshot + apply ส่วนต่างโดยไม่ทับยอดขายระหว่างนับ หากผลการส่งไม่ชัดเจน ให้ตรวจใบนับก่อนเปลี่ยนคำขอและส่งใหม่" },
      { label: "Opening stock", href: ROUTES.openingStock, note: "ใส่ยอดที่มีอยู่จริงในวันเริ่มใช้ระบบ ได้ครั้งเดียวต่อสาขาและตัวเลือกสินค้า เมนูแสดงตาม \"งานที่ร้านใช้\"; หากต้องการบังคับโมดูลฝั่ง Server ให้ Administrator ยืนยัน Stock Core ในการ์ด \"สิทธิ์การใช้โมดูล\" แยกต่างหาก" },
      { label: "ของเสีย", href: ROUTES.wastage, note: "ตัดของเสีย/หมดอายุออกจากสต็อกพร้อมเหตุผล และตัดล็อตที่หมดอายุก่อน" },
    ],
  },
  {
    title: "ลูกค้าและการตลาด",
    items: [
      { label: "Customers", href: ROUTES.customers, note: "CRM, ที่อยู่, ประวัติซื้อ, merge และข้อมูลลูกค้า" },
      { label: "Restock subscriptions", href: ROUTES.restock, note: "คิวลูกค้าที่ขอให้แจ้งเมื่อของกลับเข้า เหมาะกับร้านที่ของหมดบ่อย" },
      { label: "Members & Points", href: ROUTES.loyalty, note: "โปรแกรมสมาชิก, tier, ledger แต้ม และการปรับแต้ม" },
      { label: "Coupons", href: ROUTES.coupons, note: "สร้างและจัดการ master coupon พร้อมดูการใช้งานจริง" },
      { label: "โปรโมชัน", href: ROUTES.promotions, note: "ตั้งซื้อ X แถม Y / N ชิ้นราคาเดียว หรือซื้อ A แถม B คนละ SKU โดยเลือกไซซ์ A/B และจำนวน เฉพาะสินค้าสต็อกปกติที่ Retail POS ต้องเพิ่ม B ในบิลจริง แพ็กไม่ร่วมโปร โปรข้าม SKU ห้ามทับโปรอื่น และการคืน A ต้องคืนของแถมที่เสียสิทธิ์ด้วย คืนข้ามสาขาในร้านเดียวกันต้องมีผู้อนุมัติอีกคน สต็อกเข้าที่สาขารับคืน" },
      { label: "Follow-up Rules", href: ROUTES.followupRules, note: "ตั้งกติกาให้ระบบสร้างงานติดตามอัตโนมัติ" },
      { label: "Follow-up Queue", href: ROUTES.followupQueue, note: "คิวงานติดตามที่ทีมต้องรับทำ ติดต่อ หรือปิดพร้อมเหตุผล" },
      { label: "แคมเปญลูกค้ากลับมาซื้อซ้ำ", href: ROUTES.retentionCampaigns, note: "กรอง RFM/ชั้นสมาชิกและอ้างอิงคูปอง/โปรเดิมได้; ข้อมูลแผนไม่สร้างหรือแก้สิทธิ์จริง ส่งผ่าน LINE ได้เมื่อวางแผน LINE และตรวจ consent, holdout, ข้อความ ก่อนยืนยัน" },
    ],
  },
  {
    title: "การเงินและรายงาน",
    items: [
      { label: "Payment", href: ROUTES.payment, note: "ตรวจสลิป, confirm/reject และ refund ตามสิทธิ์" },
      { label: "คู่มือภาษีและบัญชี", href: "/learn/tax-accounting", note: "ขั้นตอนตรวจรายการ เลือกงวดและสาขา ส่งออกรายงาน แล้วส่งให้นักบัญชีตรวจต่อ พร้อมขอบเขตของไฟล์และสิทธิ์ที่ใช้" },
      { label: "ลูกหนี้การค้า", href: ROUTES.receivables, note: "ยอดค้างต่อลูกค้า อายุหนี้ ใบแจ้งยอดจาก ledger และการรับชำระที่เคาน์เตอร์; ใบแจ้งยอดเป็นตัวอย่างภายใน ไม่ส่งลูกค้า" },
      { label: "ภาษีขาย", href: ROUTES.taxDocuments, note: "ใบกำกับภาษีรายเดือน รายงานภาษีขายประกอบ ภ.พ.30 และรายการที่ต้องตรวจก่อนส่งนักบัญชี — เลือกทุกสถานประกอบการจะเพิ่มช่องสำนักงานใหญ่/สาขาของร้านเราในฐานะผู้ขายในหน้าพิมพ์และไฟล์ส่งออก แยกจากสาขาลูกค้า โดยยังแยกหน้า/ชีตและยอดรวมรายสาขา; เลือกสาขาเดียวใช้รูปแบบเดิม" },
      { label: "รายจ่ายและภาษีซื้อ", href: ROUTES.expenses, note: "บันทึกหลักฐานรายจ่าย ภาษีซื้อ และหัก ณ ที่จ่าย โดยยกเลิกเป็นประวัติแทนการลบ — เลือกทุกสถานประกอบการจะเพิ่มช่องสำนักงานใหญ่/สาขาของร้านเราในฐานะผู้ซื้อในหน้าพิมพ์และไฟล์ส่งออก แยกจากสาขาซัพพลายเออร์ โดยยังแยกหน้า/ชีตและยอดรวมรายสาขา; เลือกสาขาเดียวใช้รูปแบบเดิม" },
      { label: "กระทบยอดธนาคาร", href: ROUTES.bankReconciliation, note: "นำเข้า CSV/Excel แบบ private ตรวจคำแนะนำ แล้วให้ผู้มีสิทธิ์ยืนยันการจับคู่เอง ระบบไม่แก้ยอดขาย รายจ่าย ภาษี หรือลูกหนี้ และปิดเดือนได้เมื่อไม่มีรายการค้าง" },
      { label: "Commission", href: ROUTES.commission, note: "อัตราคอม, ผลตามรอบ และ clawback หลัง return" },
      { label: "เงินเดือนและ OT", href: ROUTES.payroll, note: "กฎค่าแรงที่อนุมัติ อัตรารายวัน/รายเดือน เวลาทำงานที่ผู้อื่นยืนยัน และรอบค่าจ้างก่อนหัก (ไม่มีภาษี/ประกันสังคม) — ต้องให้สิทธิ์ payroll.* เอง" },
      { label: "Reports", href: ROUTES.reports, note: "KPI ย้อนหลัง, รายงานยอดขาย/สต็อก และ AI Report Generator" },
    ],
  },
  {
    title: "งานเฉพาะร้าน (ตามประเภทร้าน)",
    items: [
      { label: "Pharmacy Intake Lab", href: ROUTES.pharmacyIntakeLab, note: "ซ้อมหรือกรอก intake เพื่อตรวจว่าต้องถามอะไรและต้องส่งต่อไหม" },
      { label: "Pharmacy Protocols", href: ROUTES.pharmacyProtocols, note: "ตั้งคำถาม กฎคัดกรอง และ protocol ของ flow ร้านยา" },
      { label: "Pharmacist Guidance", href: ROUTES.pharmacyGuidance, note: "ข้อความที่ AI ตอบลูกค้าเรื่องที่ต้องให้เภสัชกรตัดสิน ลูกค้าเห็นเฉพาะที่เภสัชกรอนุมัติแล้ว" },
      { label: "Pharmacist Licenses", href: ROUTES.pharmacistLicenses, note: "ข้อมูลผู้มีใบอนุญาตสำหรับร้านที่ใช้ pharmacy workflow" },
      { label: "คู่มือเภสัชกร", href: ROUTES.pharmacyManual, note: "ขั้นตอนคิวเภสัชกรรมและการอนุมัติจ่ายยา" },
    ],
  },
  {
    title: "ตั้งค่าและดูแลร้าน",
    items: [
      { label: "เริ่มต้นใช้งาน", href: ROUTES.gettingStarted, note: "checklist ตั้งค่าร้านครั้งแรก จัดตามประเภทร้านที่เลือกไว้" },
      { label: "Settings", href: ROUTES.settings, note: "ข้อมูลร้าน, payment account, channel token/webhook, AI provider, ค่าส่ง และค่า default ต่าง ๆ" },
      { label: "Locations", href: ROUTES.locations, note: "ตั้งสาขา/คลังที่ใช้กับ POS และงานโอนสต็อก" },
      { label: "POS Devices", href: ROUTES.posDevices, note: "เพิ่มเครื่องขาย, ออก token, ตั้งสาขา และ PIN พนักงานหน้าร้าน" },
      { label: "POS Readiness", href: ROUTES.posReadiness, note: "เช็ก blocker ก่อนเปิดหน้าร้าน เช่น VAT, stock, refund ค้าง และเงื่อนไขเฉพาะบางธุรกิจ" },
      { label: "Users", href: ROUTES.users, note: "เพิ่ม/แก้บัญชีพนักงานตามสิทธิ์ที่มี" },
      { label: "Permissions", href: ROUTES.permissions, note: "ดู matrix สิทธิ์ของ role ใน tenant ปัจจุบัน" },
      { label: "Revision History", href: ROUTES.revisions, note: "เทียบก่อน-หลังการแก้ไขของ record สำคัญ" },
      { label: "Audit log", href: ROUTES.audit, note: "ค้นเหตุการณ์ธุรกิจและการเข้าใช้ย้อนหลังตามผู้ทำ ช่วงเวลา หรือรายการ; ประวัติเก่าอาจระบุ user ID ไม่ได้" },
      { label: "Billing & Plan", href: ROUTES.billing, note: "AI point, usage, ledger และสถานะแพ็กเกจ/โควตา" },
      { label: "ประวัติการใช้ AI", href: ROUTES.aiHistory, note: "Administrator ตรวจคำขอ คำตอบที่ปกปิดข้อมูล ผลทูล point และต้นทุนที่บันทึกได้" },
      { label: "License ของเครื่องนี้", href: ROUTES.localLicense, note: "เฉพาะ Retail Local: ดู Unregistered / Trial / Licensed และกรอก Activation Code หลังติดตั้ง ผู้มีสิทธิ์จัดการต้องกดยืนยันก่อนลงทะเบียน; การติดตั้งไม่เริ่ม Trial อัตโนมัติ; สถานะออฟไลน์แสดงผลยืนยันล่าสุดและไม่ปิดกั้นร้าน มีปุ่มฟังวิธี Activate และ Backup / Restore พร้อมแผนภาพ เลือกฟังต่อหรือดาวน์โหลดเสียงไทยได้ คำเตือน backup เปิดตรงตอนตั้ง USB/NAS" },
      { label: "AI Quality", href: ROUTES.aiQuality, note: "success/handoff/unresolved, sampled conversations และ tool failures" },
      { label: "Playground", href: ROUTES.playground, note: "พื้นที่ทดสอบ flow และ behavior แบบควบคุมได้" },
      { label: "Support Diagnostics", href: ROUTES.supportDiagnostics, note: "Export หรือส่ง activity/error/audit ให้ทีม Support โดยต้องยืนยันก่อนส่ง; เหตุเชื่อมต่อ POS ค้นย้อนหลังที่เครื่องขาย (POS) ตามเวลา/รหัสเหตุ/Correlation ID" },
      { label: "Realtime Diagnostics", href: ROUTES.realtimeDiagnostics, note: "ทดสอบ realtime signal และสร้างข้อความทดสอบเข้า Inbox" },
      { label: "AI Assistant", href: ROUTES.assistant, note: "ถามรายงาน สต็อก ลูกค้า หรือให้ AI เตรียมงานที่ต้องให้คนกดยืนยันต่อ" },
      { label: "คู่มือการใช้งาน", href: ROUTES.manual, note: "คู่มือฉบับนี้ ปักไว้ท้าย sidebar เสมอ" },
    ],
  },
  {
    title: "พื้นที่แพลตฟอร์ม (platform admin เท่านั้น)",
    items: [
      { label: "Tenants", href: ROUTES.tenants, note: "ดูและจัดการร้านทั้งหมดในมุม platform admin" },
      { label: "Master Data", href: ROUTES.masterData, note: "จัดการธนาคาร หน่วยมาตรฐาน โครงสร้างที่อยู่ไทย และตรวจ candidate บาร์โค้ดส่วนกลาง พร้อมแหล่งที่มาและประวัติการแก้ไข" },
      { label: "Retail Local Licenses", href: ROUTES.retailLocalLicenses, note: "ออก Trial แปลงเป็น Paid และใช้แท็บ Lead กรองสถานะ บันทึกโน้ตและวันติดตาม; ย้ายเครื่องที่รอตรวจสอบผ่าน รายละเอียด → ย้ายมายังเครื่องนี้ เลือก Installation ID ต้นทางแล้วกดยืนยัน ตรวจผู้ยืนยันในประวัติการตรวจสอบเครื่อง ขั้นตอนนี้ไม่ย้ายข้อมูล ต้องตรวจ restore แยกต่างหาก; หน้า License ของเครื่องมีวิธีตั้ง backup USB/NAS และป้ายเตือนหลังบ้าน" },
      { label: "Retail Local Downloads", href: ROUTES.retailLocalReleases, note: "อัปโหลด ตรวจ checksum และเผยแพร่ installer แยก OS/แพ็กเกจ; ชื่อไฟล์ต้องมี POS, Server หรือ Server-POS ตรงกับประเภทที่เลือก; รายการ hidden ไม่แสดงตามปกติ เปิดสวิตช์แสดงรายการ hidden เมื่อต้องตรวจสอบหรือลบไฟล์; Server และ Server + POS ติดตั้งได้โดยไม่ถาม Activation Code ลงทะเบียนภายหลังได้; Windows Server only เปิด Admin จากหน้า Finish หรือ shortcut BMS POS+ Retail Local Admin" },
      { label: "Managed Runtime Releases", href: ROUTES.retailLocalRuntimeReleases, note: "เผยแพร่ signed manifest และ component ทั้งชุดหลังตรวจ signature, target, URL, ขนาด และ SHA-256; ลบ version/target พร้อมไฟล์ทั้งหมดได้หลังยืนยัน" },
      { label: "รายงานปัญหาการติดตั้ง", href: ROUTES.installerReports, note: "ดูรายงานที่ผู้ใช้ยินยอมส่ง กรอง OS/รุ่น installer ตรวจรายละเอียดและบันทึกผลการวิเคราะห์ เฉพาะผู้ดูแลแพลตฟอร์ม" },
      { label: "Report Schedule", href: ROUTES.reportSchedule, note: "ตั้งหรือตรวจงานส่งรายงานแบบตามเวลา" },
      { label: "Roles", href: ROUTES.roles, note: "จัดการ role กลางของทั้งระบบ" },
      { label: "Support Tickets", href: ROUTES.supportTickets, note: "คิวเรื่องปัญหาหรือ ticket ที่ทีมต้องติดตาม" },
      { label: "บทความ", href: ROUTES.posts, note: "เนื้อหาระดับแพลตฟอร์ม (เพิ่ม/แก้บทความอยู่ใต้เมนูนี้)" },
      { label: "Files", href: ROUTES.files, note: "ดูไฟล์หรือ asset ที่ระบบเก็บและใช้ในงานต่าง ๆ" },
      { label: "Architecture", href: ROUTES.architecture, note: "ภาพรวมสถาปัตยกรรมและองค์ประกอบระดับ platform" },
      { label: "Logs", href: ROUTES.logs, note: "ไล่ system logs และเหตุการณ์ย้อนหลัง" },
      { label: "Mail log", href: ROUTES.mailLog, note: "ตรวจการส่งอีเมลและการส่งไม่สำเร็จ" },
      { label: "Batch & Cron", href: ROUTES.operationsSchedule, note: "ดูงาน background, batch และ schedule ที่รันตามเวลา" },
      { label: "Delivery Partner API", href: ROUTES.deliveryProviderSettings, note: "ตั้งค่า contract และ credential ส่วนกลางของแพลตฟอร์ม โดยแยกจากการเชื่อมต่อของแต่ละร้าน" },
      { label: "Social Login", href: ROUTES.authSettings, note: "เปิดหรือปิด Google/Facebook แยกตามหน้า โดยระบบจะเปิดจริงเมื่อ credential พร้อมเท่านั้น" },
      { label: "ลิงก์ดาวน์โหลดแอป", href: ROUTES.appDownloads, note: "ตั้งค่าลิงก์ Android และ App Store บนหน้าแรก เว้นว่างเพื่อให้กดแล้วอยู่หน้าเดิม" },
      { label: "System Health", href: ROUTES.systemHealth, note: "หน้าสรุปสุขภาพระบบแบบ read-only สำหรับเช็กสถานะตอนนี้" },
      { label: "สตอรี่บอร์ดวิดีโอ", href: ROUTES.videoGuide, note: "เลือกคลิปแล้วดูงานเตรียมร้านเดโม ภาพร่างแต่ละฉาก และบทพูด; ช่องที่ติ๊กจำไว้เฉพาะเบราว์เซอร์ที่ใช้" },
      { label: "รีวิวเส้นทางใช้งาน", href: ROUTES.uiJourneys, note: "ผู้ดูแลแพลตฟอร์มดูเฉพาะรีวิวที่ตรวจและเผยแพร่แล้ว พร้อมหลักฐานและช่องว่างที่ยังไม่พิสูจน์; หน้าดูผลอ่านอย่างเดียว การเผยแพร่/ถอนอยู่หน้าแยกและต้องตรวจทุกภาพก่อน" },
      { label: "ENV", href: ROUTES.env, note: "ตรวจ environment/config ที่เกี่ยวกับการทำงานของระบบ" },
      { label: "Dev Console", href: ROUTES.devSqlConsole, note: "หน้าสำหรับ debug/query ภายใน ใช้โดยคนที่เข้าใจผลกระทบของข้อมูล" },
      { label: "Fake data", href: ROUTES.fakeData, note: "เลือกร้านใหม่ตามแพ็กเกจ ระบบปรับสินค้า/ผู้ใช้/POS ให้พอดีโควตา ร้านเดิมคงแพ็กเกจและตรวจโควตาก่อนเพิ่มข้อมูล (รวมเจ้าของร้านและวัตถุดิบสูตร)" },
    ],
  },
];

/**
 * The FAQ now lives in the assistant's knowledge catalog (`lib/bms/assistantKnowledge/faq.ts`),
 * not here. Two copies of the same answer drift, and only one of them was ever reachable from
 * chat: staff who asked the assistant "กดจัดส่งไม่ได้" got generic steps while the real answer sat
 * on this page. This renders that catalog; the catalog is what the assistant retrieves.
 */
const HELP_ROWS_TH: HelpRow[] = SYSTEM_FAQ.map((faq) => ({ title: faq.question.th, answer: faq.answer.th }));

/**
 * Limits and traps now live in the assistant's catalog (`lib/bms/assistantKnowledge/limits.ts`)
 * so the assistant can quote them. They were unreachable from chat while they lived here: the
 * assistant could explain how to run a profit report but not that it applies today's cost to last
 * month's revenue. This renders that catalog.
 */
const LIMIT_GROUPS_TH: LimitGroup[] = SYSTEM_LIMITS.map((group) => ({ title: group.title.th, items: [...group.items.th] }));

const LINK_STEPS_TH: LinkStep[] = [
  {
    title: "ตั้งร้านใหม่แบบมี checklist",
    description: <>สมัครที่ /shop-signup และยืนยันอีเมลก่อน ผู้สมัครเป็น Administrator ของร้าน จึงตั้งค่าร้านและจัดการสิทธิ์ทีมได้ จากนั้นเปิด <Link href={ROUTES.gettingStarted}>Getting Started</Link> เพื่อไล่ setup ร้าน, ช่องทางขาย, สินค้า, และ onboarding step ที่ยังไม่ครบ</>,
  },
  {
    title: "ดูภาพรวมและ action ที่ควรทำวันนี้",
    description: <>เปิด <Link href={ROUTES.dashboard}>Dashboard</Link> เพื่อดู KPI วันนี้, งานค้าง, low stock, channel health, และ action ที่ระบบแนะนำ</>,
  },
  {
    title: "เริ่มตอบลูกค้า",
    description: <>เปิด {L.inbox} เพื่อดูแชทใหม่และ Customer 360</>,
  },
  {
    title: "เพิ่มสินค้า / แก้รูปสินค้า",
    description: (
      <>
        เปิด {L.products} แล้วเลือก template เพิ่มข้อมูลหลักเป็น Draft ตั้ง Variant กับช่องทางขาย จากนั้นตั้ง Recipe/Pack ตาม Stock Policy และ Publish เมื่อ readiness ผ่าน · ถ้าจะปรับสต็อกให้กางแถวสินค้าเพื่อใช้ปุ่มลัดต่อ Variant หรือปรับหลายรายการ
      </>
    ),
  },
  {
    title: "นำเข้าสินค้าจำนวนมากด้วย CSV/XLSX",
    description: (
      <>
        ใน {L.products} กด นำเข้า · ดาวน์โหลดเทมเพลตแล้วกรอก SKU / ชื่อสินค้า / ราคาขาย และคอลัมน์เสริม รูปแบบสินค้า / Stock Policy / ตัวเลือก / ช่องทางขาย / ประเภท VAT (V, N หรือ UNKNOWN) · ให้ผู้ทำบัญชีตรวจประเภท VAT; ช่องว่างคงค่าเดิม · ตรวจตัวอย่างและข้อผิดพลาดก่อนยืนยัน · รายการใหม่เป็น Draft, ไฟล์ไม่เพิ่มสต็อกตั้งต้นหรือรูป และจำกัดสูงสุด 500 แถวต่อครั้ง
      </>
    ),
  },
  {
    title: "รับของเข้าคลัง",
    description: <>เปิด {L.purchase} เลือกผู้ขาย แล้วจับคู่ SKU ผู้ขายกับ SKU ร้าน + ไซซ์ในรายการ PO ครั้งแรก ระบบจะจำ mapping และทุนล่าสุดไว้ใช้ครั้งถัดไป โดยตอนรับของและตัดสต็อกยังยึด SKU ร้านเสมอ จากนั้นรับของในหน้า Purchase หรือเลือก PO เดิมในแท็บ รับของ ของหน้า POS เพื่อสแกนเป็นร่างและยืนยันเข้าสต็อกสาขาของเครื่อง</>,
  },
  {
    title: "ตาม order / payment / shipment",
    description: (
      <>
        ใช้ {L.orders}, {L.payment}, {L.shipment} เป็น flow เดียวกัน
      </>
    ),
  },
  {
    title: "จัดการลูกค้า สมาชิก แต้ม และคูปอง",
    description: <>เปิด <Link href={ROUTES.customers}>Customers</Link>, <Link href={ROUTES.loyalty}>Loyalty</Link>, และ <Link href={ROUTES.coupons}>Coupons</Link> เพื่อดู CRM, wallet คูปอง, tier, ledger แต้ม และสิทธิ์ลูกค้า</>,
  },
  {
    title: "ทำงานจากคิวติดตามและคิวรอของเข้า",
    description: <>เปิด <Link href={ROUTES.followupRules}>Follow-up Rules</Link>, <Link href={ROUTES.followupQueue}>Follow-up Queue</Link>, และ <Link href={ROUTES.restock}>Restock subscriptions</Link> เพื่อให้ระบบสร้างงานและให้ทีมปิดงานต่อจากคิว</>,
  },
  {
    title: "ร้านยาหรือเคสที่ต้องคัดกรองโดยเภสัชกร",
    description: <>เปิด <Link href={ROUTES.pharmacyIntakeLab}>Pharmacy Intake Lab</Link> เพื่อซ้อมหรือกรอกเคส, ดู <Link href={ROUTES.pharmacyQueue}>Pharmacy Intake Queue</Link> สำหรับคิวจริง, และใช้ <Link href={ROUTES.pharmacyProtocols}>Pharmacy Protocols</Link> เมื่อต้องปรับกฎคำถามหรือขั้นตอนคัดกรอง</>,
  },
  {
    title: "ตั้งสาขา โอนของ และนับสต็อก",
    description: <>เปิด <Link href={ROUTES.locations}>Locations</Link>, <Link href={ROUTES.stockTransfers}>Stock Transfers</Link>, และ <Link href={ROUTES.stockCounts}>Stock Counts</Link> เมื่อต้องทำงานหลายสาขาหรือเช็กสต็อกจริงบนชั้นวาง</>,
  },
  {
    title: "เชื่อมช่องทางจริง",
    description: (
      <>
        ไปที่ {L.settings} เพื่อวาง token และตั้ง webhook · Facebook Messenger ต้องกรอก Page Access Token,
        App Secret, Page ID และ Verify Token ที่สุ่มแยกจาก App Secret แล้วกดทดสอบให้ Page ID ตรงกัน ·
        ให้สมัคร webhook fields messages, messaging_postbacks, message_echoes, message_deliveries และ message_reads
        และขอ Business Asset User Profile Access สำหรับชื่อ/รูปลูกค้า · หลังเปิดใช้งาน ระบบจะทยอย backfill โปรไฟล์เดิม
        และนำข้อความที่ตอบจาก Business Suite พร้อมสถานะส่งถึง/อ่านแล้วเข้า timeline โดยไม่เรียก AI · ถ้าต้องทดสอบ
        Inbox realtime ให้เปิด {L.realtimeDiagnostics} แล้วกด Create Msg · LINE OA จริงจะ sync ชื่อ/รูปจาก LINE profile cache หลังข้อความทุกชนิดเข้า
        และทยอย backfill โปรไฟล์เดิมรอบละ 20 รายการทุก 15 นาที
        · ตั้งข้อความต้อนรับ/Get Started/คำถามเริ่มต้นระดับเพจได้จากการ์ด Messenger ใน BMS POS+; โฆษณา Send message ยังต้องเลือกเพจเดียวกับที่เชื่อมร้านและตั้งเทมเพลตเฉพาะโฆษณาใน Meta Ads Manager
        · เพจร้านใช้ AI ขายสินค้าของร้าน ส่วนเพจขายระบบ BMS POS+ ต้องให้ผู้ดูแลแพลตฟอร์มระบุเพจและร้านฝ่ายขายก่อน
      </>
    ),
  },
  {
    title: "ตั้ง AI Key ของร้านเอง (BYOK)",
    description: (
      <>
        ใน {L.settings} เลือก Anthropic หรือ DeepSeek แล้วใส่ API Key/Model ของร้านได้ เมื่อเปลี่ยน provider ต้องกรอก key ใหม่
        เสมอ; Slip OCR ยังใช้ provider กลางของแพลตฟอร์ม และการยืนยันเงินยังต้องให้คนกด Confirm
      </>
    ),
  },
  {
    title: "ตั้งชื่อร้าน + กรอกข้อมูลร้าน (ให้ AI ตอบลูกค้าได้)",
    description: (
      <>
        ในการ์ด <b>ข้อมูลร้าน</b> ที่ {L.settings} แก้ <b>ชื่อร้าน</b> ได้เอง
        (Administrator · slug เป็นส่วนหนึ่งของลิงก์หน้าร้าน ระบบกำหนดให้ แก้ไม่ได้) และกรอก <b>ประเภทร้าน</b>,
        เวลาเปิด-ปิด, ที่อยู่, อีเมล/เว็บไซต์, โลโก้ รูปพื้นหลังและสไลด์โปรโมชันตอนจอลูกค้าว่าง, บัญชีรับเงิน (ธนาคาร/พร้อมเพย์), ค่าส่ง
        (จำนวนเงินต้องไม่ติดลบและมีทศนิยมไม่เกิน 2 ตำแหน่ง; วันส่งขั้นต่ำต้องไม่เกินวันสูงสุด)
        โดยถ้ายังไม่กรอกบัญชีรับเงิน AI จะไม่แนะนำช่องทางชำระเงินให้ลูกค้า,
        ประเทศ/สกุลเงิน — AI จะใช้ตอบลูกค้า เช่น “ร้านชื่ออะไร/เปิดกี่โมง” “โอนเข้าบัญชีไหน” “ค่าส่งเท่าไหร่” และจะยกตัวอย่าง/ถามต่อให้เข้ากับประเภทร้านจากข้อมูลจริง ไม่เดา
        · หน้า <b>/shop-signup</b> มีตัวเลือก <b>archetype ร้าน</b> แบบ optional เพื่อเตรียม
        หมวดสินค้า/ข้อมูลตัวอย่าง/คำแนะนำเริ่มต้นให้เหมาะกับร้าน และใช้ชู flow
        <b> restock subscriptions</b> สำหรับร้านที่เสียยอดขายจากของหมดบ่อย · ระบบบันทึกชื่อร้านกับข้อมูลร้านพร้อมกัน
        และจะล็อกรูปแบบร้านเมื่อมีออร์เดอร์จริงครั้งแรก · กด <b>เปิดหน้าร้านของฉัน</b> ที่หัวหน้า Settings
        เพื่อเปิดหน้า /shop/{"{slug}"} ของร้านในแท็บใหม่
      </>
    ),
  },
  {
    title: "ดูภาพรวมร้าน",
    description: (
      <>
        เปิด {L.dashboard} หรือ {L.reports}
        เพื่อดูยอดขาย สต็อก งานค้าง และการ์ด <b>AI health</b> · ถ้าต้องการไฟล์จริงให้ใช้การ์ด
        <b> AI Report Generator</b> ในหน้า Reports เพื่อสร้าง Excel / CSV / PDF ของยอดขาย สต็อก
        หรือกำไรขั้นต้น (ค่าประมาณ) แล้วดาวน์โหลดภายหลังจากประวัติรายงานเดิมได้ · ยอดขายสุทธิแยก
        refund ตามวันที่คืนเงินจริง · ถามผู้ช่วยพนักงานเรื่องยอดขายเทียบช่วงก่อน ช่วงเวลาขายดี ลูกค้าซื้อซ้ำแบบจำนวนรวม และสินค้าขายดีที่สต็อกใกล้หมดได้เมื่อมีสิทธิ์ report.view; คำตอบจะระบุช่วงวัน เขตเวลา สาขา และลิงก์รายงาน โดยสต็อกใกล้หมดไม่ใช่ยอดขายที่เสียไป ·
        ถ้าสินค้าบางตัวไม่มีต้นทุน รายงานกำไรจะแสดงว่า “ข้อมูลไม่ครบ”
        แทนการเดาต้นทุนเป็นศูนย์ · ร้านใหม่ที่ประวัติยังน้อยจะยังไม่แนะนำยอดสั่งซื้อแบบฟันธง · ถ้าต้องการตรวจคำตอบรายเคสให้เปิด{" "}
        {L.aiQuality} เพื่อดู success/handoff/unresolved rate,
        failure cases และบทสนทนาที่สุ่มตรวจ โดยระบบปิดบังข้อมูลส่วนบุคคลในหน้าตรวจให้อัตโนมัติ
      </>
    ),
  },
  {
    title: "ดูคอมมิชชัน รายงาน และAI point",
    description: <>เปิด <Link href={ROUTES.reports}>Reports</Link>, <Link href={ROUTES.commission}>Commission</Link>, และ <Link href={ROUTES.billing}>Billing</Link> เพื่อดูไฟล์รายงาน, อัตราคอม, usage AI และ ledger ของรอบบิล</>,
  },
  {
    title: "จัดการบัญชีตัวเองและผู้ใช้ในร้าน",
    description: <>เปิด <Link href={ROUTES.profile}>Profile</Link> เพื่อตั้งธีม/ภาษา/คำลงท้าย และเปิด <Link href={ROUTES.users}>Users</Link> เมื่อต้องเพิ่มหรือแก้บัญชีพนักงานตามสิทธิ์ที่มี</>,
  },
  {
    title: "ถาม/สั่งงานด้วย AI",
    description: (
      <>
        เปิด <Link href={ROUTES.assistant}>ผู้ช่วย AI</Link> เพื่อถามรายงาน/สต็อก/ออร์เดอร์ด้วยภาษาพูด
        หรือแนบ/วางภาพหน้าจอ BMS POS+ พร้อมคำถามและยืนยันแหล่งภาพก่อนส่ง เพื่อให้ช่วยอธิบายหน้าและข้อความ error
        หรือพิมพ์ขอ export เช่น "export sales to Excel" / "สร้าง PDF รายงานกำไร" ได้เลย
        — งานที่กระทบเงิน/สต็อกจะต้องกดยืนยันเองก่อนเสมอ
      </>
    ),
  },
];

const TH: ManualContent = {
  heroTag: "คู่มือใหม่แบบใช้งานจริง",
  heroTitle: "📘 คู่มือการใช้งาน BMS POS+",
  heroLead:
    "ปรับจากเอกสารยาวแบบเดิม ให้เป็นคู่มือที่เริ่มงานได้เร็ว หาเมนูง่าย และสอนทีมใหม่ได้ง่ายกว่าเดิม",
  heroAlertMessage: "ลูกค้าทัก → Inbox → Orders → Payment → Shipping → Dashboard",
  heroAlertDesc: "อ่านคู่มือตาม flow งานจริง ไม่ต้องไล่อ่านทุกหัวข้อจากบนลงล่างก่อน",
  heroCtaQuickstart: "เริ่มงานใน 3 นาที",
  heroCtaWorkflow: "ดู flow ทั้งระบบ",
  heroCtaMenus: "ดูคู่มือตามเมนู",
  downloadLabel: "ดาวน์โหลดคู่มือ (.md)",
  heroTags: [
    "Inbox",
    "Products",
    "Orders",
    "Purchase",
    "Payment",
    "Shipping",
    "Customers",
    "Reports",
    "ผู้ช่วย AI",
  ],
  searchPlaceholder: "ค้นหาคู่มือ เช่น คืนสินค้า, POS, คูปอง, จัดส่ง",
  searchHelp: "พิมพ์คำที่อยากหา แล้วกดเข้าหัวข้อที่เกี่ยวข้องได้ทันที",
  searchResultsLabel: "ผลลัพธ์ในคู่มือ",
  searchNoResults: "ยังไม่เจอคำนี้ในคู่มือ ลองใช้คำสั้นลงหรือเปลี่ยนคำค้น",
  searchOpenSection: "เปิดหัวข้อนี้",
  anchors: {
    hero: "เริ่มต้นเร็ว",
    onboarding: "Onboarding วันแรก",
    quickstart: "Quick start ตามบทบาท",
    workflow: "Flow งานทั้งระบบ",
    archetypes: "ตัวอย่างตามประเภทร้าน",
    coupons: "คู่มือคูปอง",
    pos: "คู่มือ POS ฉบับเต็ม",
    menus: "คู่มือตามเมนู",
    sidebarMap: "แผนที่เมนูตาม Sidebar",
    faq: "คำถามที่เจอบ่อย",
    limits: "ข้อจำกัดที่ควรรู้",
    links: "ลิงก์ไปหน้าที่ใช้บ่อย",
  },
  onboardingTitle: "🪜 Onboarding วันแรก",
  onboardingSubtitle: "ใช้ส่วนนี้สอนคนใหม่แบบทำตามได้จริง แยกตามงานที่เขาจะรับผิดชอบในวันแรก",
  onboardingCards: ONBOARDING_CARDS_TH,
  quickstartTitle: "⚡ Quick start ตามบทบาท",
  quickstartSubtitle: "เลือกจากสิ่งที่คุณกำลังทำอยู่ เพื่อให้คู่มือพาไปหน้าที่ถูกต้องเร็วที่สุด",
  personaButtons: {
    owner: "เจ้าของร้าน",
    staff: "พนักงานหน้าร้าน",
    ops: "แอดมินระบบ",
  },
  personaCards: {
    owner: {
    title: "เจ้าของร้านควรเริ่มจากอะไร",
    subtitle: "เหมาะกับวันแรกที่เริ่มเปิดระบบหรือเซ็ตร้านใหม่",
    items: [
      "เพิ่มสินค้า + รูปสินค้า + ราคา + stock ต่อไซซ์",
      "ลองจำลองออเดอร์ผ่าน Playground ให้เห็น flow จริง",
      "เชื่อมช่องทางขายจริงที่หน้า Settings",
      "เปิด Dashboard ดูภาพรวมร้าน แจ้งเตือน และกางโค้ดส่วนลดเพื่อดูว่าใครใช้กับออเดอร์ไหน",
    ],
    ctaLabel: "เริ่มที่ Products",
    },
    staff: {
    title: "พนักงานหน้าร้านใช้อะไรบ่อยสุด",
    subtitle: "เหมาะกับคนตอบแชท รับออเดอร์ และตามงานประจำวัน",
    items: [
      "เปิด Inbox ดูแชทใหม่และลูกค้าที่ต้องตอบก่อน",
      "ใช้ Customer 360 เพื่อดูประวัติลูกค้าแบบไม่สลับหน้า",
      "เปิดออเดอร์ล่าสุดแบบ preview ในหน้า Inbox ก่อนได้ และถ้าต้องทำงานลึกค่อยเปิดหน้า Orders เต็มจอเป็นแท็บใหม่",
      "แชร์สินค้าและคูปองจาก composer โดยตรวจข้อความร่างก่อนกดส่ง",
      "ถ้าต้องส่งไฟล์รายงานให้หัวหน้าหรือดาวน์โหลดเก็บ ใช้ AI Report Generator ในหน้า Reports เพื่อสร้าง Excel/CSV/PDF",
      "งาน POS หน้าร้านรองรับ recent sales, ค้นเลขบิล, multi-payment, คืนทั้งบิล/คืนบางรายการ, settlement คืนเงินแบบไม่ใช่เงินสด และทำบิลเปลี่ยนสินค้าโดยดึงรายการเดิมขึ้นมาเป็นบิลใหม่",
      "เปิด แจ้งลูกค้าเมื่อของเข้า เพื่อตามรายการที่ลูกค้ายินยอมไว้ ตรวจข้อความ และ Resend เมื่อส่งไม่สำเร็จ",
      "สร้างออเดอร์และออกใบแจ้งหนี้จาก Quick Actions ตามสิทธิ์ของบัญชี",
      "เช็ก Orders / Payment / Shipping ต่อเนื่องเป็นชุดเดียว",
      "ใช้ช่องค้นหาบนแต่ละหน้าเพื่อหา order / payment / tracking เร็วขึ้น",
    ],
    ctaLabel: "ไปที่ Inbox",
    },
    ops: {
    title: "แอดมินระบบควรดูอะไรบ้าง",
    subtitle: "เหมาะกับคนดูสิทธิ์ผู้ใช้ เชื่อมช่องทาง และดูแล tenant",
    items: [
        "ตั้งค่า Roles / Permissions ให้ตรงหน้าที่",
        "เช็ก Channel Health และ webhook status",
        "ดู Billing, package, usage, AI point summary / ledger และ tenant setting",
        "ดู Tenants, Report Schedule, Logs, System Health, และ ENV เมื่อต้องดูแลหลายร้านหรือไล่ปัญหาระดับระบบ",
        "ใช้ Dev Console, Fake data, หรือ Playground เฉพาะตอนทดสอบ/ดีบักภายใน",
    ],
    ctaLabel: "ไปที่ Settings",
    },
  },
  workflowTitle: "🧭 Flow งานทั้งระบบ",
  workflowSubtitle: "ถ้าคุณยังไม่แน่ใจว่าควรทำอะไรก่อน-หลัง ให้กดดูทีละ step จาก flow นี้",
  flowButtons: {
    products: "เพิ่มสินค้า",
    orders: "รับออเดอร์",
    payment: "ยืนยันเงิน",
    shipping: "จัดส่งและปิดงาน",
  },
  flowCards: {
    products: {
    title: "1) เตรียมสินค้าให้พร้อมขาย",
    path: "Products → เพิ่มสินค้า → รูปหลายรูป → ราคา → stock ต่อไซซ์",
    summary: "เริ่มจากการเพิ่มสินค้าให้ครบก่อน โดยรูปแรกเป็น cover และรูปถัดไปเป็น gallery ของสินค้า",
    checks: [
      "กรอก SKU / Barcode / ราคา ให้ครบ",
      "อัปโหลดรูปสินค้าได้หลายรูป",
      "มีสินค้าเยอะ ใช้ปุ่ม นำเข้า เพื่ออัปโหลด CSV/XLSX — ดาวน์โหลดเทมเพลตก่อน กรอกตามหัวคอลัมน์ แล้วดูตัวอย่าง (สร้างใหม่/อัปเดต/ข้าม) ก่อนกดยืนยัน (ไฟล์ไม่ต้องใส่รูป, สูงสุด 500 แถว/ครั้ง)",
      "กางแถวสินค้าเพื่อดู stock ต่อไซซ์ แล้วใช้ปุ่มปรับสต็อกเร็ว / ระบุเอง / ปรับหลายรายการ",
      "ถ้ามี AI synonym discovery ให้ผูกคำค้นที่ลูกค้าหาไม่พบกับ SKU แล้วอนุมัติ ระบบจึงเพิ่มเป็น keyword ของสินค้า",
      "ตั้งราคา, stock และ reorder point ต่อไซซ์ · เว้นราคาของไซซ์ว่างเพื่อใช้ราคาหลักของสินค้า",
      "ถ้ายังไม่มีของเข้า ใช้ Purchase รับเข้าคลังภายหลังได้",
    ],
    tags: ["Products", "นำเข้า CSV/XLSX", "Gallery", "Stock", "Category", "AI Synonym"],
  },
  orders: {
    title: "2) รับแชทและสร้างออเดอร์",
    path: "Inbox → Customer 360 → Quick Actions → Orders",
    summary: "เมื่อมีแชทเข้า ให้ดูข้อมูลลูกค้า สร้างออเดอร์ หรือพิมพ์ใบแจ้งหนี้จาก Customer 360 แล้วตามสถานะต่อที่ Orders",
    checks: [
      "ดูแชทใหม่จาก Inbox ก่อน",
      "ใช้ Customer 360 ดูประวัติและข้อมูลลูกค้า",
      "กด สินค้า ที่แถบพิมพ์ แล้วเลือก ข้อความ + ลิงก์ หรือ ข้อความ + รูป + ลิงก์ — ระบบจะใส่ไว้ในข้อความร่างก่อน ยังไม่ส่งทันที",
      "กด คูปอง เพื่อเลือกโค้ดที่เปิดใช้งาน ระบบจะใส่ข้อความคูปองใน draft และเมื่อกดส่งจริงจะเพิ่มคูปองเข้า wallet ลูกค้าอัตโนมัติ พร้อมแนบลิงก์กระเป๋าคูปอง",
      "ถ้าลูกค้าถามคูปองหรือพิมพ์โค้ดที่มีจริงใน wallet ระบบจะตรวจสิทธิ์ด้วย backend ก่อน AI ตอบเสมอ แต่จะไม่ mark เป็นใช้แล้วจากข้อความอิสระ",
      "กด เปิดออเดอร์ เพื่อดูแบบเร็วใน Inbox ก่อน และใช้ปุ่ม เปิดหน้า Orders เต็มจอ เมื่อต้องทำงานต่อในแท็บใหม่",
      "กด สร้างออเดอร์ เลือกสินค้า/ไซซ์/จำนวน — ระบบใช้ราคาปัจจุบันและจอง stock ทันที",
      "ถ้าแชทมีคูปองล่าสุด ฟอร์มสร้างออเดอร์อาจใส่โค้ดให้อัตโนมัติเป็น suggestion แล้ว backend ตรวจเงื่อนไขจริงอีกครั้ง",
      "ถ้าออเดอร์ใช้คูปอง หน้า Inbox/Customer 360/Orders จะแสดงยอดสินค้า → ส่วนลดพร้อมรหัสคูปอง → ยอดสุทธิ",
      "หลังสร้างออเดอร์จากแชท ระบบจะใช้ชื่อ เบอร์ และที่อยู่จัดส่งเดิมใน CRM อัตโนมัติ ถ้าข้อมูลครบ; ถ้าขาดจะถามลูกค้าเฉพาะรายการแรกที่ขาด ไม่ให้กรอกของเดิมซ้ำ",
      "เมื่อ AI สร้างออเดอร์สำเร็จ ระบบจะส่งลิงก์ Checkout ของออเดอร์จริงให้ลูกค้าเสมอ เพื่อเช็กข้อมูลเดิม กรอกเฉพาะข้อมูลที่ขาด และแนบสลิป",
      "Lazada / Shopee ใช้ข้อมูลจัดส่งและการชำระเงินจาก Seller Center ระบบจึงไม่ถามข้อมูลเหล่านี้ซ้ำในแชท",
      "ถ้าลูกค้าไม่จ่ายหรือยกเลิกก่อนขายจริง ระบบคืน quota คูปองเมื่อออเดอร์ถูก cancel/auto-release; ถ้า reject สลิปอย่างเดียว order ยังเปิดให้ส่งใหม่",
      "กด ออกใบแจ้งหนี้ เพื่อเลือกออเดอร์เดิมและพิมพ์เอกสาร (เอกสารไม่เปลี่ยนสถานะการชำระเงิน)",
      "เปิด Orders เพื่อตามสถานะ PENDING / PAID / PACKING",
      "หน้า Orders แยกช่องทางของบิลกับที่มาที่พิสูจน์ได้: pos อาจมีรายการ BMS Kiosk/QR; กรองที่มาจาก server ได้ แต่ข้อมูลเก่าที่ไม่มีหลักฐานขึ้นว่า ระบุที่มาไม่ได้",
      "คำขอ Kiosk ที่รอตรวจ/หมดอายุ/ถูกปฏิเสธอยู่ในหน้าติดตามคำขอ ยังไม่ใช่ออเดอร์หรือยอดขาย; บิลผสมไม่ใช่ยอด Kiosk ทั้งใบ และเงินคืน/VAT แยกที่มายังระบุไม่ได้",
      "ค้นหา order / customer / channel ได้จากช่องค้นหาด้านบน",
    ],
    tags: ["Inbox", "Orders", "Customer 360", "Search"],
  },
  payment: {
    title: "3) ยืนยันการชำระเงิน",
    path: "Payment → ตรวจสลิป → Confirm / Reject / Refund",
    summary: "หน้า Payment คือจุดที่ตามสถานะเงินทั้งหมด โดย AI ช่วยตรวจสลิปได้ แต่คนยังต้องกดยืนยันเอง",
    checks: [
      "ถ้าบิลยัง PENDING ให้เปิดจากหน้า Orders ไปหน้า Payment; บันทึกรายการชำระพร้อมวิธีรับเงินจริง แล้วตรวจจำนวนเงินและกด Confirm ด้วยสิทธิ์ payment.confirm — ปุ่มเปลี่ยนบิลเป็น PAID โดยไม่มี payment ใช้ไม่ได้แล้ว",
      "ค้นหา payment id / order id / slip ref ได้",
      "AI จะแสดงเฉพาะบัญชีธนาคาร/พร้อมเพย์ที่กรอกใช้งานได้จริงใน Settings; ถ้ายังไม่ตั้งค่า ระบบจะไม่เสนอช่องทางชำระเงินแทนร้าน",
      "ลูกค้าที่ส่งสลิปจาก Checkout จะได้สถานะ รอตรวจสอบ เท่านั้น; การส่งซ้ำระหว่าง PENDING/CONFIRMED จะไม่สร้าง payment ซ้ำ",
      "ตรวจสลิปด้วย AI เป็นคำแนะนำเท่านั้น; ถ้า OCR ตัวหลักล้ม ระบบอาจลองตัวสำรองก่อนส่งให้คนตรวจ",
      "Confirm แล้วออเดอร์จะเป็น PAID",
      "Refund ใช้เมื่อรายการอยู่ในสถานะที่คืนเงินได้เท่านั้น",
      "ตั้งแต่ 16 สิงหาคม 2026 หน้า POS แยกการรับคืนสินค้าออกจากการคืนเงินจริง: เงินสดเสร็จทันที ส่วนบัตร/QR/โอน/วอลเล็ทต้องให้ผู้มีสิทธิ์บันทึกเลขอ้างอิง settlement ก่อนปิดกะ พร้อมรองรับ full return, partial return และ exchange",
    ],
    tags: ["Payment", "Slip", "Confirm", "Refund"],
  },
  shipping: {
    title: "4) จัดส่งและปิดงาน",
    path: "Shipping → Tracking → DELIVERED → Dashboard",
    summary: "เมื่อแพ็คของแล้ว ให้เช็กที่อยู่ สร้าง shipment ใส่เลขพัสดุ และเดินสถานะจนปิดงานครบ",
    checks: [
      "LINE / Facebook / Instagram / Web / TikTok Chat ต้องมีที่อยู่จัดส่งใน Customers ก่อนส่ง",
      "Lazada / Shopee ใช้ที่อยู่จาก Seller Center จึงไม่ต้องเพิ่มซ้ำในระบบ",
      "สร้าง shipment จาก order ที่พร้อมส่ง",
      "ออร์เดอร์ค้าปลีกที่รับเอง: ตรวจสินค้าและสาขา กดพร้อมรับใน Orders แล้วตรวจรหัสออร์เดอร์กับลูกค้าก่อนกดยืนยันส่งมอบ; ไม่สร้าง shipment หรือเลขพัสดุ",
      "บันทึก carrier และ tracking number",
      "Flash / Kerry: การจองพัสดุและซิงก์สถานะกับผู้ให้บริการยังรอสัญญาและ sandbox; บันทึกเลขพัสดุที่ตรวจจากผู้ให้บริการเองได้",
      "คอลัมน์ Carrier sync บอกว่าซิงก์ล่าสุดเมื่อไร หรือการจองพัสดุติดปัญหาอะไร (เช่น ยังไม่ได้ตั้งค่า API)",
      "ค้นหา shipment / order / tracking ได้จากช่องค้นหา",
      "กล่องเตือนสีเหลืองในหน้า Orders คืออีเมลสถานะที่ส่งไม่สำเร็จ ไม่ทราบผล หรือค้างคิว: ถ้าไม่ทราบผลให้ถามลูกค้าก่อน แล้วค่อยกดส่งอีเมลซ้ำ (ต้องมีสิทธิ์ยกเลิกออร์เดอร์ และส่งซ้ำได้ภายใน 24 ชั่วโมง)",
      "DELIVERED จะช่วยปิด flow งานให้ครบ",
    ],
    tags: ["Shipping", "Tracking", "Carrier", "Dashboard"],
    },
  },
  archetypesTitle: "🛍 ตัวอย่างถาม-ตอบตาม businessArchetype",
  archetypesSubtitle:
    "ใช้ส่วนนี้ตอนอธิบายทีม, demo ระบบ, หรือเช็กว่า AI ของร้านควรตอบและพาลูกค้าไปสู่ flow หลังบ้านแบบไหน",
  archetypeAlertMessage: "หลักคิดสำคัญ",
  archetypeAlertDesc:
    "BMS POS+ ไม่ได้จบที่ตอบแชท แต่ต้องพาลูกค้าไปสู่การทำงานจริงของร้าน: รู้จักลูกค้า -> หา/แนะนำสินค้า -> เช็กสต็อก -> สร้างออเดอร์ -> รับชำระ -> ส่งของ -> ติดตามสถานะ และเมื่อของหมดควรเปลี่ยนบทสนทนาเป็น restock queue เพื่อเก็บโอกาสขายกลับมา ถ้าร้านเริ่มมีออร์เดอร์จริงแล้ว archetype จะถูกล็อกเพื่อกันคำแนะนำในอนาคตแกว่งตามหลังข้อมูลจริง (ออร์เดอร์ demo ที่มี marker FAKE-* ไม่นับ)",
  archetypeCustomerAskLabel: "ตัวอย่างคำถามลูกค้า",
  archetypeAiReplyLabel: "แนวตอบของ AI",
  archetypeBackendFlowLabel: "flow หลังบ้านที่ควรเกิด",
  archetypeWhyLabel: "ทำไม archetype นี้สำคัญกับ BMS POS+:",
  archetypeExamples: ARCHETYPE_EXAMPLES_TH,
  couponsTitle: "🎟 คู่มือคูปองแบบละเอียด",
  couponsSubtitle: "อธิบายว่าระบบรู้อะไรเกี่ยวกับคูปองของลูกค้า, ใช้อย่างไร, และเงื่อนไขไหนผ่านหรือไม่ผ่าน",
  couponAlertMessage: "สิ่งที่ระบบเก็บอยู่ตอนนี้",
  couponAlertDesc:
    "ระบบเก็บ master ของคูปองไว้ที่ bms_coupons, เก็บ scope สาขาไว้ที่ bms_coupon_locations, เก็บว่าลูกค้าคนนี้เคยได้รับคูปองอะไรไว้ที่ bms_customer_coupon_wallet, และเก็บการใช้งานจริงไว้ที่ออเดอร์ (bms_orders.coupon_id / coupon_code / discount_amount) จากนั้นคำนวณสดว่าลูกค้าคนนี้ยังใช้โค้ดใดได้บ้างจากเวลา, quota รวม, per-customer limit, ยอดขั้นต่ำ, สาขาที่ขาย และประวัติออเดอร์ที่ไม่ถูกยกเลิก",
  couponStepsTitle: "ขั้นตอนใช้งานจริง",
  couponSteps: [
    {
      title: "1. สร้างคูปองที่หน้า Coupons",
      description:
        "กำหนด code, ประเภทส่วนลด (เปอร์เซ็นต์/บาท), ยอดขั้นต่ำ, จำนวนครั้งรวม, จำนวนครั้งต่อลูกค้า, วันเริ่ม, วันหมดอายุ, สาขาที่ใช้ได้ถ้าเป็นโปรเฉพาะสาขา, และสถานะเปิดใช้งาน; ถ้าไม่เลือกสาขา โค้ดจะใช้ได้ทุกสาขาเหมือนเดิม",
    },
    {
      title: "2. ส่งคูปองให้ลูกค้าจาก Inbox",
      description:
        "กดปุ่ม คูปอง ที่ composer แล้วเลือกโค้ด ระบบจะแทรกข้อความ fallback ให้ เช่น โค้ด, ส่วนลด, ขั้นต่ำ, วันหมดอายุ, สิทธิ์ที่เหลือ เมื่อกดส่งจริง ระบบจะบันทึกสิทธิ์นี้ไว้ใน customer coupon wallet และแนบลิงก์กระเป๋าคูปองให้ลูกค้าเปิดดูทั้งหมด",
    },
    {
      title: "3. ลูกค้าถามว่ามีคูปองอะไร หรือพิมพ์โค้ดมา",
      description:
        "AI เรียก list_customer_coupons ก่อนถ้าลูกค้าถามคูปองของตัวเองหรือถามว่าอะไรใกล้หมดอายุ และตอบสรุปสั้นพร้อมลิงก์กระเป๋าคูปอง ห้ามเดาเองว่าคูปองใช้ได้ ถ้าลูกค้าพิมพ์โค้ด ระบบจะตอบสถานะ/เงื่อนไขเท่านั้น ไม่ใช้คูปองจากข้อความอิสระ",
    },
    {
      title: "3.5 ทีมงานเปิดดูคูปองของลูกค้าได้ทันที",
      description:
        "ใน Inbox > Customer 360 และหน้า Customers (CRM) ตอนกางแถวลูกค้า จะมี section 'คูปองของลูกค้า' แสดง code, สถานะ (ASSIGNED / RESERVED / REDEEMED / EXPIRED / REVOKED), วันหมดอายุ, เหตุผลที่ยังใช้ไม่ได้, และถ้าผูกกับออเดอร์อยู่จะเห็น order id นั้นได้เลย",
    },
    {
      title: "4. ตอนสร้างออเดอร์ ระบบค่อยใช้คูปองจริง",
      description:
        "create_order จะส่ง couponCode เข้า createOrder() และ backend ตรวจอีกครั้งใน transaction เดียวกับการจอง stock รวมถึงตรวจว่าสาขาของ order/POS ใช้โค้ดนี้ได้หรือไม่ ถ้าไม่ผ่านจะคืนผล COUPON_INVALID และไม่สร้างออเดอร์ครึ่ง ๆ กลาง ๆ ถ้าผ่าน wallet จะขยับเป็น RESERVED พร้อมผูก order ไว้",
    },
    {
      title: "5. ถ้าออเดอร์ไม่จบการขาย ระบบคืน quota เฉพาะบางกรณี",
      description:
        "confirm payment หรือ pay order จะขยับ wallet เป็น REDEEMED; แต่ถ้า cancel order หรือ auto-release unpaid order ระบบจะคืน quota และย้อน wallet จาก RESERVED/REDEEMED (ของออเดอร์นั้น) กลับไปเป็น ASSIGNED ส่วน reject สลิปอย่างเดียวจะยังไม่คืน เพราะ order ยังเปิดให้ลูกค้าส่งสลิปใหม่ได้",
    },
  ],
  couponWhereToSeeTitle: "ดูคูปองของลูกค้าได้จากที่ไหน",
  couponWhereToSee: COUPON_WHERE_TO_SEE_TH,
  couponWalletStatesTitle: "ความหมายสถานะใน wallet",
  couponWalletMeanings: COUPON_WALLET_MEANINGS_TH,
  couponConditionsTitle: "ตัวอย่างเงื่อนไขที่ระบบใช้ตรวจ",
  couponConditionLabel: "เงื่อนไข:",
  couponConditions: COUPON_CONDITIONS_TH,
  couponGapsTitle: "สิ่งที่ระบบยังไม่มีหรือยังไม่ครบ",
  couponGaps: COUPON_GAPS_TH,
  posTitle: "🧾 คู่มือ POS ฉบับใช้งานจริง",
  posSubtitle: "ตั้งเครื่อง เปิดกะ ขายหน้าร้าน จัดการ DINE_IN/TAKEAWAY ที่ /pos/restaurant หรือส่งค่าเล่นบอร์ดเกมเข้า POS แล้วปิดกะตามลำดับงานจริง",
  posAlertMessage: "เครื่องระบุสาขา · PIN ระบุคนทำรายการ · สิทธิ์กำหนดสิ่งที่ทำได้",
  posAlertDesc:
    "การจับคู่เครื่องอย่างเดียวไม่อนุญาตให้ย้ายเงินหรือสต็อก ทุก action สำคัญตรวจ PIN และ permission ที่ server อีกครั้ง และงานที่เงินออกจากการควบคุม เช่น ส่วนลดมือ, void และเงินออกจากลิ้นชัก ต้องใช้ PIN ผู้อนุมัติคนที่สอง",
  posBeforeOpenTitle: "ตั้งค่าก่อนเปิดขายจริง",
  posBeforeOpenSteps: [
    {
      title: "1. ตรวจความพร้อมของร้าน",
      description: "เปิด POS Readiness ตรวจสาขา เครื่อง พนักงาน สินค้าที่ขายได้ สต็อก และ refund ค้าง ร้านจด VAT ต้องตั้งภาษี เลขผู้เสียภาษี และประเภท VAT ของสินค้าทุกตัว; ร้านยาต้องผ่าน pharmacist review และตรวจ lot/วันหมดอายุด้วย",
    },
    {
      title: "2. เพิ่มเครื่องและผูกกับสาขา",
      description: "เปิด POS Devices เพิ่มรหัส/ชื่อเครื่อง เลือกสาขา ใส่ POS # และ prefix ใบเสร็จถ้ามี จากนั้นออก token แล้วเปิดลิงก์จับคู่ที่เครื่องขาย Token แสดงครั้งเดียว; ออกใหม่เมื่อเครื่องหายเท่านั้น เพราะ token เก่าจะใช้ไม่ได้ทันที",
    },
    {
      title: "3. ตั้ง Scanner ให้ตรงกับเครื่องจริง",
      description: "งานจริงแนะนำ PREFIX mode: โปรแกรม scanner ให้ส่ง F9 (หรือ prefix ที่เลือก) ก่อนข้อมูล และ Enter/Tab หลังข้อมูลให้ตรงกับหน้าเครื่องขาย โหมด FOCUS ใช้กับอุปกรณ์เดิมได้ แต่ต้องวาง cursor ในช่องที่ถูกต้องทุกครั้ง",
    },
    {
      title: "4. ตั้งพนักงาน PIN และสิทธิ์",
      description: "ตั้ง PIN ตัวเลข 4–8 หลักและ role ของแต่ละคน พนักงานไม่มี PIN จะเลือกที่จอขายไม่ได้; ใส่ผิด 5 ครั้งล็อก 15 นาที บัญชี “เฉพาะหน้าร้าน” เข้า /admin ไม่ได้จริง จึงควรใช้กับ Cashier ที่ไม่ต้องเห็นข้อมูลหลังบ้าน",
    },
    {
      title: "5. ซ้อมอุปกรณ์และบิลครบวงจร",
      description: "ทดสอบ scanner, พิมพ์ใบเสร็จ, ลิ้นชัก, จอลูกค้า, เงินสด/เงินทอน, QR, บัตร, Wallet, จ่ายผสม, คืนบางรายการ, refund ไม่ใช่เงินสด และปิดกะที่มีผลต่างบนเครื่องจริงทุกเครื่อง",
    },
    {
      title: "6. เตรียมแผนเมื่อระบบหรืออินเทอร์เน็ตล่ม",
      description: "POS นี้ต้องเชื่อม BMS POS+ server และ PostgreSQL จึงขาย ค้น คืน หรือปิดกะได้ ให้ร้านมีแบบฟอร์มจดรายการชั่วคราว วิธีเก็บเงิน และขั้นตอนนำรายการกลับเข้าระบบหลังเชื่อมต่อได้",
    },
  ],
  posDailyTitle: "วิธีใช้งานแต่ละงานใน POS",
  posGuideCards: [
    {
      title: "เริ่มกะและเลือกผู้ขาย",
      desc: "ทำทุกครั้งก่อนรับลูกค้าคนแรก",
      steps: [
        "เลือกชื่อพนักงานที่แถบบนและใส่ PIN; PIN อยู่ในหน่วยความจำเท่านั้น รีเฟรชแล้วต้องใส่ใหม่",
        "เปิดแท็บ กะ ใส่เงินตั้งต้นในลิ้นชัก แล้วกด เปิดกะ",
        "ถ้าหน้าจอบอกว่ายังขายไม่ได้ ให้ทำ checklist ที่แสดงอยู่: ตั้ง PIN, เลือกผู้ขาย หรือเปิดกะ",
        "หนึ่งเครื่องดูและปิดได้เฉพาะกะของเครื่องนั้น อย่าใช้เลขกะจากเครื่องอื่น",
      ],
      warning: "ห้ามแชร์ PIN หรือใช้ชื่อคนอื่นขาย เพราะบิล รายงานกะ audit และ commission ผูกกับคนที่ยืนยัน PIN",
    },
    {
      title: "อาหารและเครื่องดื่ม: จอ Kiosk ขอรับที่เคาน์เตอร์ (assisted pilot)",
      desc: "ใช้ TAKEAWAY ผ่าน /pos ปกติ ไม่ใช่บิลร้านอาหารหรือคิวครัว",
      steps: [
        "ผู้มี retail.kiosk.manage เลือกสาขาที่ หลังบ้าน → จอ Kiosk ลงทะเบียนเครื่อง ตั้ง PIN ดูแลจอ เปิด URL และเลือก SKU ที่อนุญาตเป็นรายสาขา การเปิดขายใน RETAIL_POS อย่างเดียวไม่ทำให้ขึ้นจอ",
        "ติดตั้งจอ Android หรือ Desktop ด้วย URL และรหัสเครื่องของสาขาเดียวกัน หลังจับคู่ เปิดแอปใหม่ จอขัดข้อง รีโหลด หรือย่อแล้วกลับเข้าแอป พนักงานตรวจคำขอรอรับ/ล่าสุดใน POS ของสาขา ติ๊กยืนยันและใส่ PIN ดูแลจอที่ server ตรวจใหม่ก่อนเปิดให้ลูกค้า ปุ่มลองใหม่ข้ามขั้นนี้ไม่ได้; PIN นี้ไม่ใช้ขายหรือรับคำขอ",
        "ลูกค้าเลือกสินค้าและส่งคำขอ จอแสดงรหัสคำขอและยอดประมาณการเท่านั้น ติดตามสถานะต่อหลังพนักงานรับคำขอจน POS ขายหรือปิดคำขอ คำขอยังไม่ใช่บิลหรือใบเสร็จ ไม่มีเงินเข้าลิ้นชักและไม่ส่งครัว",
        "ใน /pos เปิด คำขอจอสั่งรับที่เคาน์เตอร์ ค้นรหัส ตรวจสาขา รายการ ราคาและสต็อก รับหรือปฏิเสธพร้อมเหตุผลด้วย PIN พนักงานและสิทธิ์ pos.sell; ถ้ารายการหรือราคาเปลี่ยนให้แจ้งลูกค้าก่อนยืนยัน หากเปลี่ยนอีกระหว่างยืนยันต้องตรวจ quote ใหม่",
        "รับเงินสดและบันทึกขายผ่าน POS เท่านั้น ถ้ายอดจริงต่างจากประมาณการ ให้แจ้งลูกค้าและปรับยอดก่อนลองใหม่ หลังสถานะ SOLD เปิดบิลที่ผูกจากรายการขายล่าสุดเพื่อพิมพ์ใบเสร็จจาก POS",
      ],
      warning: "ยังเป็น pilot: ไม่มีโต๊ะ DINE_IN, delivery, kitchen/KDS, ชำระเงินหรือพิมพ์ใบเสร็จบนจอ และยังต้องผ่าน restored DB กับจอ/MDM จริงก่อนให้ลูกค้าใช้",
    },
    {
      title: "ร้านอาหาร: เปิดโต๊ะหรือบิลกลับบ้านจนส่งมอบใบเสร็จ",
      desc: "รองรับทั้ง DINE_IN และ TAKEAWAY ใน /pos/restaurant เครื่องเดียว",
      steps: [
        "ที่แท็บ โต๊ะ เลือกโต๊ะเพื่อเปิดบิล DINE_IN หรือกด เปิดบิลกลับบ้าน เพื่อสร้าง TAKEAWAY; บิลกลับบ้านไม่ใช้โต๊ะและไม่สร้าง QR แต่จะแสดงในแถบบิลเปิด",
        "เลือกบิลที่เปิดอยู่ เพิ่มเมนูในแท็บ สั่ง แล้วกด ส่งครัว ทุกครั้งที่มีรอบใหม่; รายการที่ยังไม่ส่งจะคิดเงินไม่ได้ทั้งบิลโต๊ะและบิลกลับบ้าน",
        "เฉพาะ DINE_IN ที่ให้ลูกค้าสั่งเองได้: ผู้มี restaurant.floor.manage ออกและพิมพ์ QR จากหน้าจัดผังร้าน ลูกค้าสแกนได้เมื่อโต๊ะมีบิล OPEN แล้ว; รายการจะเข้าแท็บ QR เป็นคำขอรอรับและไม่เข้าครัวเอง",
        "ที่แท็บ QR ตรวจโต๊ะ จำนวน ตัวเลือก และ Note แล้วกดรับทั้งชุดด้วย PIN; ถ้ามีรายการพนักงานค้างอยู่ให้ส่งหรือลบก่อน หรือกดปฏิเสธพร้อมเหตุผล",
        "ที่แท็บ จอสั่ง ผู้มี restaurant.floor.manage และ PIN เปิดใช้จอสั่งเองของสาขา แล้วคัดลอก URL ที่แสดงครั้งเดียวไปตั้งบนเครื่องลูกค้า; การออก URL ใหม่หรือปิดจอจะทำให้คำขอที่รอตรวจหมดอายุ",
        "Android Kiosk ยังเป็น source pilot และ Desktop Kiosk ยังเป็น assisted pilot: หลังจับคู่ เปิดแอปใหม่ จอขัดข้อง รีโหลด หรือทิ้งหน้าลูกค้า จอหยุดที่หน้าตรวจคำขอ พนักงานต้องตรวจรายการรอรับ/ล่าสุดใน POS ของสาขา ติ๊กยืนยันว่าได้ตรวจ และใส่ PIN ดูแลจอที่ server ตรวจใหม่ก่อนเปิดหน้าลูกค้า; การติ๊กเป็นคำรับรองของคน ไม่ใช่ผลตรวจ POS จาก server และ PIN นี้ไม่ให้สิทธิ์รับคำขอหรือขาย",
        "Android Kiosk: หลังผ่าน PIN ดูแลจอ ไปที่ ดูแลจอ → ตั้งค่าเครื่องพิมพ์ใบเสร็จ ค้นหา LAN printer ที่ประกาศบริการหรือกรอก IPv4/พอร์ตเอง เลือกกระดาษ 58/80 มม. ตรวจสถานะ แล้วพิมพ์ใบทดสอบที่ระบุว่าไม่ใช่ใบเสร็จขาย ปัจจุบันยังไม่มีการพิมพ์ใบเสร็จจากบิลจริงบนจอ เครื่องพิมพ์เสียไม่เปลี่ยนสถานะเงินหรือบิล ให้ตรวจถาดก่อนสั่งพิมพ์ซ้ำ",
        "Android Kiosk: หน้าตรวจรายการเรียกราคาและรายการจาก server ใหม่ก่อนส่งคำขอ หากราคา/ตัวเลือกเปลี่ยนให้กดตรวจยอดอีกครั้ง ยอดนี้ยังไม่รวมการคิดยอดสุดท้ายใน POS ไม่ได้กันสต็อก และยังไม่ใช่ QR ชำระเงิน; พนักงานต้องรับคำขอและชำระผ่าน POS ด้วย PIN ของตน",
        "Android Kiosk: หลัง migration 10.156 รหัสส่งคำขอ assisted เดิมใช้ซ้ำได้กับรายการและ quote เดิมเท่านั้น หากเปลี่ยนตะกร้าหรือราคาให้ตรวจยอดและสร้างคำขอใหม่ ค่า QR รายสาขายังปิดและไม่มีหน้าหรือ API เปิดรับเงิน QR รายบิล",
        "Android Kiosk: คำขอใหม่ส่งรุ่น quote 1 ไปกับ fingerprint; คำขอที่บันทึกก่อนอัปเดตยัง retry ด้วย body เดิมได้ ลูกค้าอ่านสถานะได้ 24 ชั่วโมงหลังส่งและการตอบกลับไม่ถูก cache; หลังจากนั้นให้พนักงานค้นรหัสคำขอใน POS อย่าตีความว่าไม่จ่าย Trace จะระบุ PAID เมื่อรายการอยู่บนบิลที่ขายสำเร็จ ไม่ถูก void และมี payment ยืนยัน; ตรวจใบเสร็จแยกจากหลักฐาน PAID",
        "ซ้อม Android TAKEAWAY: หลังบ้าน → สินค้า เปิด POS ร้านอาหาร ตั้งราคา/ไซซ์/ตัวเลือก/สต็อก/สถานีครัว; หลังบ้าน → สาขา เปิดเลขคิวรับของและตั้งคำนำหน้า/เลขเริ่มต้น; จับคู่ POS เปิดกะ ตั้งเครื่องพิมพ์ POS แล้วเปิดใช้จอสั่งเองในแท็บ จอสั่ง; หลังบ้าน → จัดผังร้าน ลงทะเบียน Android หนึ่ง record ต่อเครื่อง ตั้ง PIN ดูแลเครื่อง และส่ง credential ที่แสดงครั้งเดียวให้ผู้ติดตั้ง; จับคู่ Android ตรวจ POS ผ่าน PIN แล้วตั้ง LAN printer และพิมพ์ใบทดสอบ; ลูกค้าส่งคำขอ พนักงานรับและส่งครัว ตรวจยอด/รับเงินด้วย cashier PIN ของตน พิมพ์ใบเสร็จจาก POS ตรวจคิว และดูหลังบ้าน → รายงาน → BMS Kiosk ตามวัน/สาขา; หากขั้นใดไม่มีหลักฐานให้คง No-Go",
        "จอลูกค้าให้เลือก กินในร้าน หรือ รับกลับ ก่อนเพิ่มเมนู; จอกว้างแสดงภาพแนะนำด้านซ้ายและเมนูจริงด้านขวา จอแคบเรียงเมนูถัดจากคำแนะนำสั้น ๆ; หมวด รูป ราคา ขนาด และตัวเลือกมาจาก catalog ของสาขา หากไม่มีรูปจอใช้ภาพแทน; ยอดตะกร้าเป็นประมาณการจากราคาขายที่รวม VAT แล้วก่อนโปรโมชันและส่วนลด โดย POS ยืนยันยอดชำระและแจกแจงภาษีจริง",
        "ขั้น ตรวจรายการของคุณ: จอกว้างแสดงรายการอาหารซ้ายและสรุปคำขอขวา จอแคบเรียงลงมา; สรุปแสดงวิธีรับ จำนวนรายการ ยอดประมาณการ และปุ่ม ส่งให้พนักงานตรวจ ลูกค้าลบรายการหรือกด เพิ่มเมนู ได้ก่อนส่ง ตะกร้าว่างส่งไม่ได้ และช่วงพักรับคำขอปุ่มส่งจะปิดโดยเก็บตะกร้าไว้ ยอดชำระจริงยึด POS",
        "หัวจอแนะนำให้ลูกค้าเรียกพนักงานเมื่อมีปัญหา ไม่ได้ส่งคำเรียกผ่านระบบ; หลังส่งให้จดรหัสคำขอและให้พนักงานตรวจ ไม่ใช่เลขรับอาหารหรือหลักฐานชำระเงิน จอไม่เลือกโต๊ะ ไม่รับเงิน และไม่ส่งครัวเอง",
        "ผู้มีสิทธิ์จัดผังร้านตั้งภาพประชาสัมพันธ์รายสาขาที่หน้าจัดผังร้านได้สูงสุด 3 ภาพ: อัปโหลดเป็นฉบับร่าง ตรวจตัวอย่าง กำหนดช่วงเวลา แล้วเผยแพร่หรือยกเลิกเผยแพร่ หากหน้าจอแจ้งรหัสสาขาไม่ถูกต้อง ให้โหลดรายการสาขาใหม่ก่อนอัปโหลด ระบบจะไม่เลือกสาขาอื่นแทน จอลูกค้าจะแสดงเฉพาะภาพที่เผยแพร่หลังว่าง 60 วินาทีเมื่อพร้อมสั่งและตะกร้าว่าง แตะครั้งแรกเพื่อกลับหน้าเลือกกินในร้าน/รับกลับ หากภาพเสียหรือสถานะจออ่านไม่ได้จอจะไม่แสดงภาพ วิดีโอยังไม่เปิดใช้งาน หลีกเลี่ยงการฝังราคา/ส่วนลดที่อาจล้าสมัยในภาพ",
        "หลังบ้านหน้าจัดผังร้านแสดงสถานะจอและจำนวนคำขอรอตรวจ; ช่องติดตามค้นด้วยรหัสที่ลูกค้าเห็น แสดงบิลและออเดอร์ตอนรับคำขอ ออเดอร์ปัจจุบัน การชำระ ใบเสร็จ และเลขรับอาหารเฉพาะสาขาที่มีสิทธิ์ คำขอใหม่หลัง migration 10.149 ติดตามแต่ละรายการไปยังบิลปัจจุบันหลังแยก/รวมบิลหรือส่งครัวรอบใหม่ได้; กางรายละเอียดแล้วใช้รหัสออเดอร์ของรายการตรวจการชำระและใบเสร็จใน POS รายการเก่าที่ไม่มีหลักฐานครบต้องตรวจใน POS ห้ามสรุปว่าจ่ายแล้วจากบิลต้นทาง คำขอ PENDING ยังไม่ใช่ยอดขาย และเมื่ออ่านสถานะไม่ได้ให้ตรวจ POS ก่อนคีย์ใหม่ URL เดิมไม่แสดง; การออก หมุน หรือปิด URL ยังต้องทำที่ POS เครื่องจับคู่พร้อมกะเปิด PIN และสิทธิ์จัดผังร้าน",
        "Trace ระบุชื่อเครื่องที่ส่งได้เฉพาะคำขอใหม่จาก Android native ที่ส่ง credential ของเครื่องและ server ตรวจสาขาแล้วหลัง migration 10.155; URL สาธารณะและคำขอเก่าแสดงไม่ทราบเครื่องที่ส่ง ห้ามเดาจาก URL. นี่ไม่ใช่หลักฐานรับเงินหรือสิทธิ์พิมพ์ใบเสร็จ",
        "หน้าออเดอร์แสดงบิลที่พนักงานรับแล้ว ไม่แสดงคำขอ Kiosk ที่ยังรอตรวจ หมดอายุ หรือถูกปฏิเสธ; บิลที่มีรายการผูกกับคำขอ Kiosk จะแสดงป้ายรหัสคำขอและเปิดประวัติในหน้าจัดผังร้านได้เมื่อมีสิทธิ์ ข้อมูลที่ไม่มีหลักฐานผูกรายการจะไม่ถูกเดาว่าเป็นรายการพนักงาน ให้ค้นรหัสคำขอใน ติดตามคำขอ BMS Kiosk เพื่อแยกสถานะก่อนสร้างออเดอร์ใหม่",
        "Desktop Kiosk เป็นแอปแยกจาก Desktop POS: ผู้จัดการเลือกสาขาที่หน้าจัดผังร้าน ลงทะเบียนแต่ละเครื่องพร้อมชื่อของตัวเอง คัดลอกรหัสจับคู่ที่แสดงครั้งเดียวสำหรับเครื่องนั้น และตั้ง PIN ดูแลจอ 6–8 หลักแยกเครื่อง ทุกเครื่องในสาขาใช้ URL จอสั่งจาก POS เดียวกัน การเพิ่มหรือเพิกถอนเครื่องหนึ่งไม่หมุน URL; การหมุนหรือปิด URL กระทบทุกเครื่องและคำขอค้าง จากนั้นกรอก URL กับรหัสจับคู่ของเครื่องนั้นบนจอลูกค้า กดตรวจ URL ตรวจชื่อร้าน/สาขาที่ server ยืนยัน แล้วจึงกดเปิดจอ",
        "หน้า ติดตั้ง BMS Kiosk แสดง Windows x64, macOS Intel/Apple Silicon และ Linux x64 แยกกัน การเปิดแอปทดสอบ การสร้างไฟล์ติดตั้ง และการเผยแพร่เป็นคนละขั้น ตอนนี้ดาวน์โหลดได้เฉพาะ Windows x64 NSIS ที่ตรวจลายเซ็น Authenticode และเผยแพร่ให้สาขาแล้ว macOS ยังต้องลงลายเซ็นและ notarization ส่วน Linux ยังไม่กำหนดแพ็กเกจและวิธีตรวจไฟล์ จึงยังไม่มีปุ่มติดตั้งสำหรับสองระบบนั้น",
        "ผู้ดูแลแพลตฟอร์มเลือก OS ก่อนจัดการ release: Windows x64 เลือกไฟล์ NSIS แล้วหน้าเติมเวอร์ชันจากชื่อไฟล์และคำนวณ SHA-256 ให้ตรวจทานก่อนอัปโหลดเป็น draft จากนั้นกด ตรวจไฟล์ที่เก็บ เพื่อให้ server ตรวจเนื้อไฟล์ ลายเซ็น Authenticode และผู้ลงนามก่อนปุ่ม เผยแพร่ให้สาขา เปิด; ตอนเผยแพร่ server ตรวจซ้ำอีกครั้ง macOS และ Linux แสดงข้อกำหนดที่ยังขาด ไม่มีปุ่มอัปโหลดหรือเผยแพร่",
        "ดาวน์โหลด BMS Kiosk ที่ หลังบ้าน → ผังร้าน → เลือกสาขา → เครื่อง Kiosk / PIN ดูแลจอ → ติดตั้ง BMS Kiosk; ผู้จัดการต้องมีสิทธิ์จัดผังร้านและสิทธิ์เข้าถึงสาขานั้น จะเห็นเฉพาะรุ่นที่ผู้ดูแลแพลตฟอร์มเผยแพร่แล้ว รุ่น draft/ซ่อน/ลายเซ็นไม่ผ่านจะดาวน์โหลดไม่ได้",
        "ก่อนติดตั้ง ให้ IT ตรวจ SHA-256 ของไฟล์ที่ดาวน์โหลดให้ตรงกับหน้าหลังบ้าน และตรวจ Authenticode ว่า Valid พร้อมผู้ลงนามที่อนุมัติ; แพลตฟอร์มต้องตั้งค่าลายนิ้วมือใบรับรองผู้ลงนามที่อนุมัติบน server ก่อนเผยแพร่ หากไม่ตรงหรือดาวน์โหลดล้มเหลวให้หยุดติดตั้งและติดต่อผู้ดูแลแพลตฟอร์ม อัปเกรดหรือย้อนรุ่นด้วยบัญชี OS เดิมเพื่อรักษาค่าที่เข้ารหัส แล้วทดสอบเครื่องก่อนเปิดให้ลูกค้าใช้",
        "ในแอป BMS Kiosk โหมดหน้าต่างพนักงาน เปิดเมนู macOS BMS Kiosk → ตั้งค่าเครื่อง / Staff Settings… โดยไม่มีปุ่มตั้งค่าซ้ำบนแถบหน้าต่าง; โหมดจอลูกค้าล็อกยังใช้ปุ่มมุมขวาบน หากปุ่มไม่ขึ้นบน Mac ให้ใช้เมนูเดียวกัน หรือ Control+Option+K (Windows: Ctrl+Alt+K) เมนูเปิดได้แม้หน้าเว็บขัดข้องหรือเน็ตล่ม แต่ต้องต่อ server ได้เพื่อตรวจ PIN ก่อนเปลี่ยนโหมด ยืนยันว่าตะกร้าบนเครื่องนี้จะถูกล้าง แล้วกรอก PIN ดูแลจอ; PIN นี้ใช้ตั้งค่าเครื่องเท่านั้น ไม่ใช่ PIN พนักงาน POS หลังปลดล็อกเลือก กลับหน้าลูกค้า, ย่อแอปชั่วคราว หรือเปลี่ยนการตั้งค่าเครื่อง การย่อในโหมดล็อกมีคำเตือนอีกครั้ง ล้างตะกร้าบนจอนี้เท่านั้น ไม่ปิด URL สาขา ไม่กระทบจออื่นหรือคำขอที่ส่งแล้ว กดไอคอน BMS Kiosk ใน Dock เพื่อกลับมา แอปตรวจเครื่อง/PIN revision/URL กับ server ก่อนเปิดจอลูกค้าใหม่ หากไม่ผ่านจะแสดงหน้ากู้คืน; ออกจากเมนูหรือครบ 2 นาทีจะล็อก การรับคำขอ/ออก URL/รับเงินยังใช้ POS และ PIN พนักงาน ปุ่มและคีย์ลัดนี้ใช้ไม่ได้ในเบราว์เซอร์ทั่วไป",
        "ถ้า BMS Kiosk รุ่นเก่าบน Mac ค้างเป็นจอดำ ให้กด Command+Tab เพื่อสลับแอป หรือกด Command+Option+Escape เลือก BMS Kiosk แล้วบังคับปิด จากนั้นเปิดแอปรุ่นใหม่ การบังคับปิดไม่หมุน URL หรือรหัสจับคู่ และไม่ลบคำขอที่ส่งถึง POS แล้ว",
        "บน Mac แอป pilot.10 เลือกโหมดหน้าต่างพนักงานเป็นค่าเริ่มต้นตอนจับคู่ และเครื่องเดิมที่ยังไม่มีค่าระบุโหมดจะเปิดเป็นหน้าต่างทั่วไปทันที มีปุ่มแดง–เหลือง–เขียวและเข้าถึง Desktop ได้โดยไม่ต้องกรอก PIN ดูแลจอ เครื่องที่บันทึกโหมดจอลูกค้าล็อกไว้ชัดเจนยังล็อกเหมือนเดิม หากต้องเปลี่ยนโหมดให้ใช้ ตั้งค่าเครื่อง → ยืนยันล้างตะกร้า → PIN ดูแลจอ → เปิดเป็นหน้าต่าง (ปรับขนาดได้) หรือ กลับไปเต็มจอ แอปจำโหมดที่เลือกหลังเปิดใหม่ การสลับโหมดตรวจเครื่องและ URL ใหม่ ไม่หมุน URL หรือรหัสจับคู่ และไม่กระทบคำขอที่ส่งแล้ว",
        "ในโหมดหน้าต่างพนักงาน จอมีปุ่มแดง–เหลือง–เขียวและลากขอบปรับขนาดได้ ปุ่มสีเขียวเปิดเต็มจอแบบ macOS; กดซ้ำหรือ Control+Command+F เพื่อกลับเป็นหน้าต่าง เต็มจอนี้ยังเข้าถึง Desktop ได้ ไม่ใช่โหมดจอลูกค้าล็อก ปุ่มสีเหลืองหรือ Command+M ย่อได้โดยไม่ถาม PIN ซ้ำ (ถ้าอยู่เต็มจอ Command+M จะออกจากเต็มจอก่อน) การย่อทิ้งตะกร้าบนจอนี้ กดไอคอน BMS Kiosk ใน Dock เพื่อกลับมา แอปตรวจเครื่อง, PIN revision, URL และสาขาก่อนสร้างจอลูกค้าใหม่ โหมดนี้เข้าถึง Desktop ของ Mac ได้ จึงใช้เมื่อพนักงานดูแลเครื่อง ไม่ใช่โหมดล็อกจอลูกค้า",
        "หากเครื่องถูกเพิกถอน URL ถูกหมุน หรือระบบตรวจ PIN ไม่ได้ จอแสดงให้ติดต่อพนักงาน อย่าคีย์ออเดอร์ใหม่จนค้นรหัสคำขอใน POS; ถ้า secure storage เสียหรือรหัสเครื่องถูกหมุน ให้ IT กู้ผ่านบัญชีผู้ดูแล OS และติดตั้งรหัสใหม่ ไม่มี PIN สำรองในจอ",
        "Desktop ใช้แผงจอสั่งใน /pos/restaurant เดียวกับ Web POS; มือถือดูที่ งานเข้า → จอสั่งอาหาร ค้นรหัสคำขอ ตรวจ quote และบิลโต๊ะที่แยกแล้ว ยืนยันราคา/โต๊ะ รับหรือปฏิเสธด้วย PIN จากนั้นเปิดบิลที่ผูกไปชำระผ่านหน้าบิลมือถือเดิม มือถือไม่ออกหรือหมุน URL",
        "ให้พนักงานเฝ้า badge จอสั่งและช่วยลูกค้าตลอด pilot; กินในร้านต้องเปิดบิลโต๊ะก่อน ลูกค้าแจ้งรหัสคำขอ พนักงานค้นรหัส เลือกบิลโต๊ะให้ตรงถึงเลขบิลหลังแยกบิล กดตรวจราคาและบิลล่าสุด แล้วยืนยันกับลูกค้าว่าอยู่โต๊ะและบิลนั้นจริง",
        "ถ้าราคาปัจจุบันต่างจากตอนส่ง ให้แจ้งลูกค้าและติ๊กยืนยันก่อนรับ; ยอดบนจอเป็นประมาณการจากราคาขายที่รวม VAT แล้วก่อนโปรโมชันและส่วนลด โดย POS ยืนยันยอดชำระและภาษีจริง กดรับเมื่อพร้อมดำเนินการ เพราะกดรับแล้วจองสต็อกและส่งครัวทันทีแม้ยังไม่ได้รับเงิน",
        "ราคาเริ่มต้นบนการ์ดเมนูนับเฉพาะขนาดที่ขายได้ในสาขา; ขนาดที่หมดจะเลือกไม่ได้ ถ้าจอแจ้งว่า URL ปิดใช้งานแล้วให้ขอ URL ใหม่จากพนักงาน อย่าส่งคำขอซ้ำจากจอเดิม",
        "หลังรับ ใช้ปุ่ม เปิดบิลนี้ใน POS จากรหัสคำขอเพื่อเก็บเงินให้ถูกใบ โดยเฉพาะคำขอรับกลับติดกัน; ตรวจยอดจริงและใบเสร็จจาก POS เลขรับอาหารอาจออกหลังขายเมื่อเปิดตั้งค่าและไม่ใช่รหัสคำขอ",
        "ถ้าบิลมีรายการจากคำขอ Kiosk เดียวทั้งหมด ไม่มีสมาชิก/ส่วนลด/ปัดเศษเงินสด และส่งครัวครบ พนักงานในหน้ารับชำระ POS กดยืนยันยอดให้จอ Kiosk ได้ ยอดแสดงไม่เกิน 5 นาทีและจะหายเมื่อบิลเปลี่ยน การเลือกเงินสดบนจอยังไม่ใช่การรับเงิน ต้องรับและยืนยันใน POS; QR และบัตรบนจอ Kiosk ยังไม่เปิดให้ชำระ บิลผสมให้รับชำระที่เคาน์เตอร์",
        "หลังลูกค้าส่งคำขอ TAKEAWAY ให้ค้นรหัสอย่างน้อย 8 ตัวใน /pos/restaurant?screen=kiosk ตรวจราคาและบิลล่าสุด รับและส่งครัวด้วย PIN พนักงานเมื่อพร้อมรับเงิน แล้วเปิดบิลชำระใน POS; รหัสคำขอยังไม่ใช่เลขคิว Android แสดงชำระแล้วจากหลักฐาน POS เท่านั้น และแสดงเลขรับอาหารเมื่อระบบคิวออกเลขได้จริง ใบเสร็จขายต้องพิมพ์จาก POS ไม่ใช่ใบทดสอบ printer ของ Android",
        "Android: หลังส่งคำขอแล้วปล่อยจอ 2 นาที ระบบซ่อนรหัสคำขอ สถานะชำระและเลขคิว แต่เก็บคำขอเดิมแบบเข้ารหัสไว้ พนักงานตรวจคำขอ/บิลล่าสุดใน POS ใช้ PIN ดูแลจอเข้า ดูแลจอ แล้วกด ตรวจ POS แล้วเริ่มลูกค้าคนถัดไป เพื่อยืนยันล้างคำขอบนเครื่อง; การล้างไม่ยกเลิกคำขอบน server และไม่พิสูจน์ว่าการส่งที่ไม่ชัดเจนล้มเหลว",
        "จอ Web Restaurant และ Food/Beverage: ถ้าส่งคำขอแล้วผลยังไม่แน่ชัด ระบบเก็บข้อมูลส่งและรหัส retry เดิมไว้; เมื่อไม่มีการใช้งาน 2 นาที จอจะซ่อนตะกร้าและให้เรียกพนักงานตรวจใน POS ก่อนเริ่มใหม่ การรีเฟรชจอบนเครื่อง Kiosk ต้องผ่านขั้นตอนตรวจ POS และ PIN ดูแลเครื่องอีกครั้ง",
        "ผู้จัดการเลือกสาขาที่ จัดผังร้าน → ติดตามคำขอ BMS Kiosk แล้วค้นรหัสเพื่อตรวจคำขอ บิล รายการครัว การชำระ เอกสารและคิว; ผู้มี report.view ไปที่ รายงาน → BMS Kiosk เลือกช่วงวัน/สาขาและรีเฟรช คำขอนับตามเวลาส่ง บิลนับตามเวลาชำระใน POS รายงานนี้ยังไม่ให้ยอดขายสุทธิ เงินคืน หรือ VAT แยก Kiosk และบิลผสมต้องตรวจหลักฐานรายรายการ",
        "ก่อนปิดกะดูจำนวนคำขอค้างและตรวจรหัสคำขอ; เมื่อปิดกะสุดท้าย จอสั่งพักรับคำขอใหม่อัตโนมัติ แต่คำขอเดิมยังรอตรวจได้ตามเวลา 30 นาที พนักงานใหม่เปิดกะด้วย PIN ของตนแล้วดำเนินการต่อด้วย URL และเครื่องเดิม ไม่ต้องใช้ PIN ดูแลจอ; ถ้าจอ/เน็ต/POS/ครัว/เครื่องพิมพ์ขัดข้อง ค้นรหัสคำขอและตรวจบิลก่อนคีย์ซ้ำ งานพิมพ์ครัวที่ไม่แน่ใจให้ตรวจถาดและ journal ก่อนสั่งพิมพ์ใหม่เอง",
        "ที่แท็บ คิว ตรวจคำขอจองจากแชทที่รอตรวจ แล้วกดรับด้วย PIN ก่อนเรียกคิวหรือพาไปนั่ง; การรับเข้ากระดานจองยังไม่รับประกันโต๊ะ เมื่อลูกค้ามาถึงให้พาไปนั่งผ่านขั้นตอนเปิดโต๊ะเดิม",
        "ที่หน้า สินค้า ระบุสารก่อภูมิแพ้ สถานะตรวจข้อมูล และป้ายอาหารของเมนู; ถ้ายังไม่ระบุ AI จะแจ้งว่าไม่มีข้อมูล และจะไม่รับรองความปลอดภัยจากการแพ้หรือการปนเปื้อนข้าม",
        "ลูกค้ากดกระดิ่งเรียกพนักงานได้จากทุกแท็บของหน้า QR; ดู badge ที่แท็บ เรียก กด รับทราบ เมื่อกำลังไป และกด เสร็จแล้ว หลังดูแลโต๊ะเรียบร้อย",
        "ก่อนรับเงินค้นและเลือกสมาชิกในกล่องคิดเงินได้; ถ้า server ยืนยันว่าไม่พบ ให้กด สมัครสมาชิกใหม่ กรอกเบอร์และชื่อ ผู้ปฏิบัติงานต้องมี member.manage จากนั้นระบบจะเลือกสมาชิกที่สมัครเข้าบิลให้อัตโนมัติ",
        "ตอนชำระ ระบบเก็บ service mode ไว้กับออเดอร์เพื่อให้ใบเสร็จ ประวัติ และการพิมพ์ซ้ำแยก DINE_IN จาก TAKEAWAY ได้โดยไม่เดาจากโต๊ะภายหลัง",
        "หลังรับเงินตรวจใบเสร็จที่แสดงเหมือนกระดาษจริง (รายการ ส่วนลด VAT เงินทอน แต้ม) แล้วกดพิมพ์; เครื่องพิมพ์ไม่ติดจะตกไปหน้าต่างพิมพ์ของเบราว์เซอร์ให้เอง",
        "แท็บ บิล แสดงบิลของเครื่องนี้สำหรับเปิดดูใบเสร็จเต็มใบและพิมพ์ซ้ำ; แท็บ กะ ใช้เงินเข้า/ออก เปิดลิ้นชักไม่ขาย ดู X report และปิดกะ",
      ],
      warning: "QR โต๊ะใช้กับ DINE_IN เท่านั้น; จอสั่งเองรองรับทั้ง DINE_IN และ TAKEAWAY แต่พนักงานต้องตรวจรับและรับเงินผ่าน POS จอสาธารณะไม่มีสิทธิ์คิดเงินหรือส่งครัวเอง; TAKEAWAY ไม่มีโต๊ะ/QR และรุ่นนี้ย้ายโต๊ะ แยกบิล หรือรวมบิลไม่ได้ เงินออกต้องมี PIN ผู้อนุมัติคนที่สอง และการคืนอาหารหลังจ่ายยังใช้โหมดค้าปลีก",
    },
    {
      title: "ร้านบอร์ดเกม: เปิด session จนส่งยอดไปเก็บเงิน",
      desc: "จัดการเวลา คน เกม และกลุ่มค่าเล่นที่ /admin/board-game แล้วชำระผ่าน POS เดิม โปรเล่น 2 ชั่วโมงแถม 1 ชั่วโมงตั้งที่แพ็กเกจ/โปรโมชันเป็นซื้อเวลาแถมเวลา 120+60 นาที ถ้ากำหนดเวลาเล่นล่วงหน้าให้ใส่รวม 180 นาที ตรวจส่วนลดที่หน้าชำระหลังปิดเวลา บิลที่ปิดแล้วจะไม่เปลี่ยนตามโปรที่แก้ภายหลัง",
      steps: [
        "เลือกรูปแบบร้าน Board Game Cafe ก่อนมีออเดอร์จริง จากนั้นสร้างโซน โต๊ะ และอัตราค่าเวลาที่หน้า โต๊ะบอร์ดเกม; สิทธิ์จัด session, ผัง, เรต และคลังเกมแยกจากกัน",
        "ตั้งเรตทั่วไป นักเรียน เด็ก หรือสมาชิกแยกจาก Products พร้อมราคาต่อชั่วโมง เวลาขั้นต่ำ ช่วงปัดเวลา และ grace period; ขนม เครื่องดื่ม อุปกรณ์ หรือเกมที่ขายขาดยังเป็นสินค้าและสต็อกปกติ",
        "เพิ่มชื่อเกมและกล่องเกมที่มีรหัส copy ในคลังเกมสำหรับเล่นที่ร้าน อย่าทำเป็น SKU สินค้า เพราะการยืมเล่นต้องเปลี่ยนสถานะกล่องโดยไม่ตัดสต็อกขาย",
        "ที่คลังเกม กดรูปภาพเพื่ออัปโหลดรูปเกมสาธารณะ (PNG/JPG/WebP ไม่เกิน 5MB) และกด QR เพื่อเลือกพิมพ์ป้ายรหัสกล่อง เครื่องสแกน QR ต้องเป็นแบบ 2D; ที่ POS สแกนในช่องยืมหรือคืนเพื่อเลือกกล่อง แล้วกดยืนยันอีกครั้ง รูปและป้ายไม่เปลี่ยนสต็อกหรือค่าเวลา",
        "ที่ Desktop POS กดไอคอนข้อมูลบนสินค้า หรือพิมพ์รหัสในช่องสแกนแล้วกดไอคอนข้อมูล เพื่อดูรูป บาร์โค้ด ขนาดและราคาโดยไม่เพิ่มสินค้าเข้าบิล การสแกนขายตามปกติยังเพิ่มสินค้าเหมือนเดิม",
        "แตะโต๊ะว่าง เลือกไม่กำหนดเวลา หรือกำหนดจำนวนนาที ตั้งเวลาแจ้งล่วงหน้า แล้วเพิ่มผู้ร่วมโต๊ะพร้อมเรตและหมายเลขกลุ่มบิล; เรต MEMBER ต้องเลือกสมาชิก CRM ที่มีอยู่จริง",
        "ระหว่างเล่นดูเวลาและแจ้งเตือน เพิ่มคนที่มาทีหลังหรือกดออกเพื่อบันทึกเวลาออก; ผู้ซื้อระยะเวลาล่วงหน้ายังคิดถึงเวลาที่ซื้อแม้ออกก่อน และเกินเวลาแล้วยังคิดต่อ การแจ้งเตือนไม่ปิดบิลเอง บันทึกยืม/คืนเกมให้ตรงของจริง",
        "ก่อนกด หยุดเวลาและคิดราคา เลือกกลุ่มผู้จ่ายให้ถูก; กลุ่มสุดท้ายต้องคืนเกมและบัตรค้ำครบ ระบบหัก grace ปัดเวลาแล้วเทียบขั้นต่ำ ดังนั้น grace ไม่ทำให้ฟรีเสมอ ยอดตรึงตามกลุ่มบิล และกลุ่มอื่นที่ยัง OPEN เล่นต่อได้",
        "กด ไปเก็บเงินที่ POS สำหรับกลุ่มที่ปิดแล้ว แต่ละกลุ่มชำระและมีใบเสร็จของตนเอง ตรวจค่าเวลา สินค้า โปร/แพ็กเกจและมัดจำก่อนรับเงิน รองรับจ่ายผสมและยอดศูนย์จริงโดยไม่สร้างเงินรับปลอม โต๊ะยังไม่ว่างจนทุกกลุ่มจบ",
        "กำหนดกลุ่มให้ผู้เล่นตั้งแต่เพิ่มเข้ารอบ ไม่ใช่ปุ่มย้ายผู้เล่นที่มีอยู่ไปแยกบิลได้ทุกสถานะ รวมบิลได้เฉพาะกลุ่ม OPEN ใน Session เดียวกัน; แยกกลุ่มไปโต๊ะใหม่ต้องเลือกเกม/บัตรที่ตามไปและเหลือกลุ่มที่ยังใช้งานที่ต้นทาง",
        "วันให้บริการคิวตัด 04:00 ตาม Timezone ร้านที่ Settings; ตารางเปิดใน Analytics ใช้คำนวณการใช้โต๊ะ ไม่ปิดรับจองตามเวลาโดยอัตโนมัติ คำขอเว็บต้องให้ร้านจัดโต๊ะและอนุมัติ ส่วน CHAT ยืนยันอัตโนมัติได้เฉพาะสาขาเปิดนโยบายและไม่มีมัดจำ",
        "ขายแพ็กเกจในหลังบ้านออกสิทธิ์และบันทึกราคา แต่ยังไม่มีขั้นรับเงิน/ใบเสร็จ POS ในฟอร์มนั้น ต้องตรวจหลักฐานเงินแยก การต่ออายุอัตโนมัติใช้ Store Credit ลูกค้าคนเดียวกัน; ยกเลิกสิทธิ์ไม่โอนคืนเงินอัตโนมัติ",
        "ที่แท็บ วิเคราะห์ เลือกช่วงไม่เกิน 92 วันและสาขา ตั้งเวลาเปิดแบบมีผลตั้งแต่วันที่ก่อนออกรายงาน แล้วตรวจอัตราใช้โต๊ะ RevPATH รายได้ค่าเล่น/สินค้า คิว แพ็กเกจ และคลังเกม; ช่องต้นทุนเป็น — เมื่อหลักฐานหรือสิทธิ์ไม่ครบ และส่งออกได้เฉพาะ XLSX",
        "ผู้ช่วยพนักงานตอบเกมที่ถูกเล่นมากสุดและยอดขายแยกตามโต๊ะจากรายงานจริงได้เมื่อมี report.view: ระบุช่วงวันและสาขา เกมนับครั้งยืม ส่วนยอดโต๊ะปันตามประวัติใช้โต๊ะ ไม่ใช่เงินสดรับหรือกำไรสุทธิ และต้องอ่านคำเตือนข้อมูลไม่ครบ",
        "ถามสรุปรอบ/ผู้เข้าร่วม ช่วงใช้โต๊ะ คิว/no-show โปร และแพ็กเกจที่ขาย/ใช้ได้ไม่เกิน 92 วัน; กำไรขั้นต้นสินค้าไม่รวม VAT ต้องมี product.view และ tax.document.view เพิ่ม ไม่มีต้นทุนต้องตอบว่าไม่ทราบ ไม่ใช่ศูนย์",
        "สถานะโต๊ะ/คิว/จองปัจจุบันและแพ็กเกจคงเหลือใช้ board_game.session.manage; สถานะกล่อง/รอซ่อม/ไม่พบประวัติยืมและอันดับยืมแบบแบ่งหน้าใช้ board_game.library.view ไม่เปิดเผยข้อมูลลูกค้า และคำขอจองยังไม่ใช่การยืนยัน",
        "แพ็กเกจใกล้หมดอายุแยกยอดนาทีออกจากรายการใบที่หมดอายุใน 30 วัน แพ็กเกจทุกสาขาห้ามรวมซ้ำ; ไม่พบประวัติยืมไม่ได้แปลว่าไม่เคยเล่น และรายการถูกตัดต้องขอหน้าถัดไป",
        "ยังไม่รองรับกำไรสุทธิหลังค่าใช้จ่าย คืนทุนรายกล่อง ผลโปร/เปลี่ยนราคาเชิงสาเหตุ จำนวนลูกค้า/พนักงานในอนาคต จำนวนเกมที่ควรซื้อ ลูกค้าที่เลิกกลับมาเล่น หรือรายงานรายปี ผู้ช่วยต้องแจ้งข้อจำกัด ไม่เดาและไม่ใช้รายงานสินค้าแทน; ส่งออก XLSX ตามสาขา/โซนได้ แต่อีเมลต้องยืนยัน",
        "ถ้าต้องการให้ลูกค้าค้นหาร้านใกล้ฉัน ให้กรอกข้อมูลสาธารณะ พิกัด เวลาเปิด และตัวเลือกเผยแพร่เรต/จำนวนโต๊ะว่าง แล้วกดเผยแพร่; ก่อนเผยแพร่สาขาจะไม่ออกใน /board-game",
        "หากต้องการให้ AI ตอบราคาแพ็กหรือเงื่อนไขโปรใน Inbox ให้เปิด “แสดงแพ็กหรือโปรนี้ในแชทลูกค้า” แยกทีละรายการที่หน้าแพ็กเกจ/โปรโมชัน รายการเดิมปิดไว้ทั้งหมด; AI แสดงเฉพาะข้อมูลที่เผยแพร่และไม่รับรองส่วนลดหรือยอดบิลก่อนปิดบิล",
      ],
      warning: "รายงานวิเคราะห์ใช้วันตามปฏิทินและเวลาเปิดที่ตั้งแบบมีผลตามวันที่; ข้อมูลก่อน migration 10.89 อาจประมาณการย้ายโต๊ะ และสถานะปิด/บล็อกโต๊ะย้อนหลังยังอิงค่าปัจจุบัน รายงานไม่รวมค่าเช่า ค่าแรง ค่าสาธารณูปโภค ค่าเสื่อม หรือการพยากรณ์",
    },
    {
      title: "เปลี่ยนภาษาหลังบ้าน Mobile และ Desktop POS",
      desc: "เลือกภาษาไทยหรืออังกฤษสำหรับหน้าจอพนักงาน โดยไม่ต้องออกจากระบบ",
      steps: [
        "หลังบ้าน: เปิดเมนูบัญชี ⋯ ที่ sidebar แล้วเลือก ภาษา เพื่อสลับไทย–อังกฤษ (มือถือเปิดเมนูด้านข้างก่อน) รวมถึงปุ่ม ฟอร์ม ข้อความแจ้งผล และวันที่บนหน้าจอ",
        "Mobile: เลือกภาษาที่หน้าเข้าสู่ระบบ หรือ ตั้งค่าเครื่อง; Desktop: เลือกที่หน้าจับคู่ เมนู Language หรือช่องเลือกภาษาในจอขาย ระบบจำภาษาหลังเปิดแอปใหม่ จอลูกค้าและจอเรียกคิวที่เปิดอยู่เปลี่ยนภาษาตามจอขาย",
        "สลับภาษาได้โดยไม่ล้าง PIN ตะกร้า หรือรายการค้าง หากบันทึกภาษาไม่สำเร็จ ภาษาที่เลือกยังใช้ได้ในรอบนี้และจะแจ้งให้เลือกใหม่หลังเปิดแอป",
        "ภาษาใบเสร็จและเสียงเรียกคิวตั้งแยกต่างหาก ชื่อสินค้า ลูกค้า ข้อความที่กรอก และข้อความจากเซิร์ฟเวอร์ยังแสดงตามต้นฉบับ",
      ],
    },
    {
      title: "สแกน ค้น และจัดตะกร้า",
      desc: "ขาย base unit, pack, หลายไซซ์ และสินค้ามี serial",
      steps: [
        "ยิงบาร์โค้ด หรือพิมพ์ชื่อ/SKU แล้วกด Enter; ถ้ามีหลายไซซ์ให้เลือกไซซ์ที่มีสต็อก",
        "ปุ่ม เช็คของ แสดงราคาและคงเหลือโดยไม่เพิ่มลงตะกร้า; กล้องมือถือเป็นโหมดทดสอบและใช้เฉพาะเบราว์เซอร์ที่รองรับ",
        "ปรับจำนวนด้วย +/− ระบบใช้ราคา pack, ราคาแยกไซซ์, ราคาส่ง และโปรโมชันที่ตั้งใน Products; pack คงราคาของ pack และโปรโมชันไม่ใช้กับ pack",
        "สินค้าที่ติดตาม serial ต้องใส่หนึ่งเลขต่อ base unit เช่น 2 กล่อง × 10 ชิ้น = 20 serial และห้ามเลขซ้ำทั้งบิล",
        "เพิ่มค่าถุง/ห่อของขวัญ/ค่าบริการที่ส่วนค่าบริการ ไม่ต้องสร้าง SKU ปลอม; รายการนี้ไม่ตัดสต็อก ไม่รับส่วนลด และอยู่ในฐาน VAT",
        "ก่อนรับเงินระบบดึงราคา pack/ขายส่ง/โปรโมชันล่าสุดอีกครั้ง ถ้ายอดเปลี่ยนต้องตรวจและรับเงินใหม่",
        "Mobile และ Desktop ใช้ราคาสาขาล่าสุดเมื่อสแกนรายการซ้ำ; Desktop ตรวจทั้งตะกร้าให้ครบก่อนขอให้ตรวจยอดใหม่ ส่วน Mobile แสดงยอดก่อนและหลังโปรในตะกร้า หน้าชำระ และหน้าต่างยืนยัน โดยส่วนลดท้ายบิลยังแยกต่างหาก",
        "React Native แสดงเมนูสูตร/ชุดเมนูตามสถานะขายจากระบบ แม้ตัวเมนูไม่มีสต็อกของตนเอง; หากหน่วยขายหรือจำนวนชิ้นต่อแพ็กเปลี่ยนระหว่างค้างบิล ให้ลบรายการนั้นและเพิ่มใหม่ก่อนรับชำระ",
        "จ่ายผสม: เมื่อเปลี่ยนช่องทางเป็นเงินสด ยอดรับเงินเริ่มต้นจะตามยอดช่องทางนั้นจนกว่าจะกรอกเอง; ลบช่องทางอื่นจนเหลือเงินสดช่องเดียว ยอดอัตโนมัติจะตามยอดบิล แต่ยอดที่กรอกเองยังคงเดิม ต้องตรวจเงินรับจริงก่อนยืนยัน",
        "POS Mobile ใช้หลักเดียวกัน: แก้เลขอ้างอิง QR ไม่กระทบเงินสด; รีเฟรชส่วนลดหรือยอดร้านอาหาร/บอร์ดเกมไม่ล้างเงินรับจริงและรายการจ่ายผสม หากยอดเปลี่ยนให้ตรวจใหม่ก่อนรับชำระ",
      ],
    },
    {
      title: "สมาชิก คูปอง แต้ม และส่วนลด",
      desc: "ผูกลูกค้าก่อนชำระ เพื่อให้สิทธิ์และ ledger ถูกคน",
      steps: [
        "ค้นด้วยเบอร์โทรหรือเลขสมาชิก; ถ้าไม่พบ กด สมัคร กรอกข้อมูล แล้วเลือกสมาชิกใหม่เข้าบิล",
        "เมื่อลงทะเบียนจาก POS ระบบเก็บสาขา เครื่อง กะที่เปิด และพนักงานจากข้อมูลฝั่ง server; ตรวจย้อนหลังหรือกรองสาขาที่สมัครได้ใน Customers",
        "ระบบใช้ส่วนลดตาม tier อัตโนมัติ จากนั้นคูปอง แต้ม และส่วนลดหน้าร้านตามลำดับ พร้อมบังคับเพดานส่วนลดต่อบิล",
        "กรอกคูปองแล้วรอผลตรวจจาก server; โค้ดหมดอายุ quota เต็ม ยอดไม่ถึง ผิดสาขา หรือเกินสิทธิ์ลูกค้าจะใช้ไม่ได้",
        "แลกแต้มเป็นหน่วยเต็มด้วย +/− พิมพ์จำนวน หรือกด ทั้งหมด เศษแต้มไม่หาย",
        "ส่วนลดหน้าร้านต้องใส่จำนวน เหตุผล ผู้อนุมัติ และ PIN แยกอีกครั้ง ผู้อนุมัติต้องเป็นคนละคนกับผู้ขายและมี pos.discount.approve",
        "หลังขาย แต้มที่ได้/ใช้และยอดคงเหลือแสดงบนใบเสร็จ; คืนสินค้าจะย้อนแต้มตามมูลค่าที่คืน",
      ],
    },
    {
      title: "รับเงินและจ่ายผสม",
      desc: "ยอดจากทุกแถวต้องตรงกับยอดที่ server คำนวณ",
      steps: [
        "บิลปกติเลือก เงินสด, QR, บัตร หรือ Wallet จากปุ่มใต้ยอด; เงินสดใส่ยอดที่รับหรือใช้ปุ่ม พอดี/ธนบัตร แล้วตรวจเงินทอน",
        "เจ้าของร้านตั้ง QR ได้ที่ Settings > บัญชีรับเงิน: เพิ่มบัญชี เลือกประเภท พร้อมเพย์ ค้นหาธนาคาร แล้วกรอกชื่อบัญชีและเลขพร้อมเพย์ หรือเลือกรูป QR รับเงินแบบใช้ซ้ำและไม่มียอดจากธนาคาร/ผู้ให้บริการเพื่อให้ระบบอ่านเลขปลายทางให้อัตโนมัติ (รองรับ QR ที่ธนาคารระบุเป็นแบบ Static หรือ Dynamic หากไม่มีจำนวนเงิน) ระบบตรวจบัญชีปลายทางและเก็บเป็น QR ฐาน เมื่อ POS เลือก QR จอลูกค้าจะสร้าง Dynamic QR ใหม่ที่ฝังยอดของแถว QR ไว้แล้ว (กรณีจ่ายผสมใช้เฉพาะยอดส่วน QR)",
        "QR ไม่บังคับกรอกเลขอ้างอิง เพราะ Dynamic QR ฝังยอดไว้แล้ว แต่พนักงานต้องตรวจชื่อผู้รับ ยอด และรายการเงินเข้าจริงก่อนกดยืนยัน; บัตร/Wallet/โอนยังต้องกรอกเลขอ้างอิงหรือ approval code",
        "กด + จ่ายผสม เพื่อเพิ่มหลายแถว กำหนดยอดแต่ละวิธี และกรอกยอดรับจริงในแถวเงินสด",
        "ปัดเศษเงินสดใช้เฉพาะบิลเงินสดล้วนตามค่าร้าน แสดงเป็นบรรทัดแยกและไม่เปลี่ยนฐาน VAT",
        "ถ้าออกใบกำกับไม่ได้เพราะสินค้ายังไม่ระบุ VAT ให้แก้สินค้าที่ระบบแจ้งเป็น V หรือ N แล้วกลับมากดชำระบิลเดิมซ้ำ ระบบใช้ order และ idempotency key เดิมโดยไม่รับเงินซ้ำ",
        "Desktop และ Mobile จะเก็บรายการและยอดรับเงินเดิมเมื่อบิลยังค้าง ให้แก้สาเหตุแล้วกดลองบันทึกบิลเดิมอีกครั้ง ห้ามรับเงินซ้ำหรือเริ่มบิลใหม่ ข้อผิดพลาดของรายการ เช่น VAT ไม่ครบ ไม่ได้หมายความว่าการเชื่อมต่อขัดข้อง",
        "กดรับเงินครั้งเดียวแล้วรอผล หากเครือข่ายขาด ให้กดซ้ำจากรายการกู้คืนเดิม ระบบใช้ idempotency key เดิมและไม่สร้างบิลซ้ำ",
      ],
      warning: "ปุ่มขายปกติในจอปัจจุบันมี เงินสด/QR/บัตร/Wallet; โอนเงินมีในงานมัดจำ แต่ยังไม่มีปุ่มในบิลขายปกติ",
    },
    {
      title: "ใบเสร็จ เครื่องพิมพ์ และจอภายนอก",
      desc: "ตรวจผลหลังขายและส่งสำเนาโดยไม่ออกเอกสารใหม่",
      steps: [
        "หลังขาย ตรวจเลขเอกสาร ยอดรับ และเงินทอน แล้วกดพิมพ์หรือดูใบเสร็จ; Enter พิมพ์และ Esc ปิดหน้าต่าง",
        "ใบเสร็จแสดงราคาป้ายตามไซซ์และแยกส่วนลดราคาส่ง/โปรโมชันออกมาให้ยอดตรวจสอบได้ พร้อมค่าบริการ ส่วนลดระดับบิล VAT/ยกเว้น VAT ปัดเศษ วิธีจ่าย แคชเชียร์ สมาชิก และบาร์โค้ดเลขบิล; การพิมพ์ซ้ำใช้ snapshot ตอนขาย ไม่อ่านราคาสินค้าปัจจุบัน",
        "ตั้งเครื่องพิมพ์ WebUSB ในแท็บ ตั้งค่า; ถ้าเบราว์เซอร์ไม่รองรับ ระบบใช้ print dialog และเปิดลิ้นชักจาก dialog ไม่ได้",
        "Desktop ตั้งจอลูกค้าและจอเรียกคิวที่ ตั้งค่า > จอภายนอก กด ระบุหมายเลขจอ เพื่อดูจอจริง จอคิวเปิดแยกตามจอภายนอกที่ตรวจพบ เลือกจำนวนในโหมดอัตโนมัติหรือเลือกจอเอง แล้วเลือกจอที่ประกาศเสียงหนึ่งจอและรูปแบบของแต่ละจอ หน้าต่างทดสอบเปิดคู่กับจอลูกค้าได้แต่ปิดเสียงและไม่บันทึกค่าจอ จอลูกค้าแสดง 8 รายการล่าสุด ยอด ส่วนลด และเงินทอนแบบ read-only",
        "ในกล่องจอเรียกคิว เลือกรูปแบบเริ่มต้นได้ 6 แบบ: เรียกเด่น, สามโซน, แถบเตรียม, มินิมอลทีวี, ป้ายรายการ และแบ่งครึ่ง แต่ละจอคิวตั้งรูปแบบของตัวเองเพิ่มได้ หรือเลือก ตามรูปแบบเริ่มต้น เพื่อลบค่ารายจอและให้ตามการเปลี่ยนค่าเริ่มต้นครั้งต่อไป เลือกเสียงพูด AI Studio ได้ 4 เสียงจริง: ผู้หญิงสุภาพ (Kore), ผู้หญิงสดใส (Aoede), ผู้ชายเป็นกันเอง (Puck) และผู้ชายเสียงประกาศ (Charon) รวมทั้งเสียงผู้หญิงสุภาพ + กระดิ่ง, กระดิ่งเคาน์เตอร์, บี๊บสองครั้ง และเสียงนุ่ม พร้อมปุ่มทดลองคิว 001 เสียงเป็นค่าเฉพาะเครื่องที่ใช้ร่วมกันทุกจอคิว แต่มีจอคิวหนึ่งจอออกเสียงจริง; ถ้ายังไม่ได้ติดตั้ง voice-pack ระบบใช้เสียงพูดของเครื่องที่ใกล้เคียงและปรับจังหวะ/ระดับเสียงตามกลุ่มที่เลือก เมื่อคิวมาก ระบบสลับหน้าทุก 8 วินาทีโดยไม่ย่อเลขจนอ่านยาก การปิดเสียงระดับสาขายังมีผลสูงสุด",
        "ถ้ามีจอภายนอกหนึ่งจอ การเปิดจอลูกค้าหรือจอเรียกคิวจะสลับบทบาทของจอนั้น; ถ้ามีหลายจอเปิดจอลูกค้าและจอคิวพร้อมกันได้คนละจอ จอคิวที่ถอดออกจะขึ้นรอเชื่อมต่อและเปิดกลับเมื่อเสียบใหม่ เสียงจะย้ายไปจอคิวที่ยังเปิดอยู่โดยอัตโนมัติ ห้ามคัดลอก URL queue-board ไปเปิดใน Chrome ให้เปิดจากแอป BMS POS+ เท่านั้น",
        "สไลด์โปรโมชันในข้อมูลร้านหมุนเฉพาะตอนจอลูกค้าว่าง; เมื่อมีตะกร้า ชำระเงิน ผลขาย หรือเลขคิว หน้าธุรกรรมจะแทนทันที และรูปที่โหลดไม่สำเร็จจะกลับไปใช้พื้นหลังต้อนรับ",
        "สื่อจอเรียกคิวตั้งแยกใน Locations > สื่อจอคิว ของแต่ละสาขา: ใส่รูปโปรสูงสุด 8 รูป จัดลำดับ เปิด/ปิดรายรูป และตั้งวันเริ่ม-สิ้นสุดได้ เลือกรูปเริ่มต้น เวลาเปลี่ยน 4-30 วินาที และเอฟเฟกต์ ก่อนกดเผยแพร่ หากไม่มีรูปโปรที่ใช้ได้จอแสดงรูปเริ่มต้นหรือพื้นหลังมาตรฐาน เลขคิวและเสียงเรียกยังแสดงตามปกติ วิดีโอยังไม่เปิดใช้ในจอคิว",
        "Desktop ร้านอาหารตั้งค่า > เครื่องพิมพ์แยกตามสถานีครัว เพื่อผูกสถานีกับชื่อเครื่องพิมพ์ของ OS และเลือก 58/80 มม./พิมพ์อัตโนมัติ งานหนึ่ง ticket พิมพ์ครั้งเดียว; ถ้าผลไม่แน่ชัดต้องตรวจถาดก่อนกดยืนยันพิมพ์ซ้ำ",
        "จอลูกค้าซ่อน QR ระหว่างตรวจสอบยอดส่วนลด/แต้มใหม่ หลังขายจะแสดงยอดรับ เงินทอน สมาชิก และเลขคิวรับของที่ออกจริงแยกกัน แม้ชื่อสมาชิกต้องถูกซ่อนก็ยังแสดงแต้มได้ ส่วนบิลที่ไม่ได้ผูกสมาชิกจะแสดง ลูกค้าทั่วไป โดยไม่มีข้อมูลแต้ม",
        "เครื่องขาย Desktop เปิด ตั้งค่า > คิวและการแจ้งเตือน > คิวรับสินค้า แล้วกลับมาหน้า ขาย จะเห็นแถบ คิวรับของ เหนือรายการสินค้า กด จัดการคิว เพื่อดูเลขวันนี้; เมื่อเตรียมของเสร็จ กด เรียกคิว ที่หมายเลขนั้น จอคิวจะแสดงพร้อมรับและประกาศเสียง หลังลูกค้ารับสินค้าแล้วกด รับแล้ว การเปิด จอเรียกคิว ในหัวข้อ จอภายนอก เพียงอย่างเดียวไม่ได้เปิดการออกเลขบนบิล",
        "เมื่อครัวทำออเดอร์เสร็จ เครื่องขายจะดังเสียง คิวพร้อม (ตั้งชนิดเสียงได้ใน การแจ้งเตือน) และแสดงแถบเลขคิวชั่วคราว รอบแรกหลังเปิดจอไม่ดังซ้ำกับคิวเก่า เสียงจอเรียกคิวเปิดเป็นค่าเริ่มต้นและเปิด/ปิดรายเครื่องได้ที่ ตั้งค่า > จอภายนอก; ถ้าระบบปฏิบัติการบล็อก autoplay ให้แตะปุ่มเปิดเสียงบนจอหนึ่งครั้ง",
        "ส่งสำเนาทางอีเมลได้โดยพิมพ์อีเมลเฉพาะครั้ง หรือเว้นว่างให้ใช้ข้อมูลสมาชิก; ส่ง LINE ได้เมื่อลูกค้าผูก LINE กับร้านแล้ว",
        "โหลดบิลล่าสุดจาก server ในแท็บ ตั้งค่าเมื่อต้องพิมพ์ซ้ำหลังรีเฟรช",
        "ปุ่มรีเฟรชข้อมูลบน Desktop แสดง ‘กำลังอัปเดตข้อมูล…’ ที่แถบบนเพียงจุดเดียว โดยคงสถานะการเชื่อมต่อเดิมจนทราบผล ไม่เปลี่ยนเป็น ‘กำลังเชื่อมต่อ’ เพียงเพราะกดรีเฟรช",
      ],
    },
    {
      title: "พักบิลและมัดจำ",
      desc: "แยกงานรอชั่วคราวออกจากการรับเงินแบบจองสินค้า",
      steps: [
        "พักบิลเมื่อคิวยังไม่พร้อมชำระ ตั้งชื่อให้หาเจอ แล้วเรียกกลับหรือทิ้งได้; จำกัด 20 บิลต่อกะ",
        "บิลพักไม่จองสต็อกและไม่ล็อกราคา เมื่อเรียกกลับต้องขายด้วยราคา/สต็อกปัจจุบัน และจะหายเมื่อกะจบ",
        "สินค้าจริงที่ยังไม่มี SKU: ใน POS ขายปลีกบนเว็บ Desktop หรือมือถือ เลือก ขายสินค้าชั่วคราว กรอกชื่อ จำนวน ราคาต่อหน่วย และ VAT; ผู้ขายต้องมีสิทธิ์ pos.open_item.sell และ PIN รับเงินสดเต็มจำนวนเท่านั้น ไม่ตัดสต็อก ใช้ได้กับบิลพักและคืน/void ผ่านบิลเดิม ถ้าจะเปลี่ยนสินค้าให้คืนก่อนแล้วเปิดบิลขายใหม่",
        "ห้ามใช้สินค้าชั่วคราวกับมัดจำ บิลร้านอาหาร/บอร์ดเกม/ร้านยา คูปอง แต้มแลก ส่วนลดมือ หรือโหมดออฟไลน์; ต้นทุนยังไม่ทราบและควรสร้าง SKU จริงก่อนขายครั้งถัดไป",
        "ถ้าสินค้าติดกฎร้านยาและต้องให้เภสัชกรตรวจ ระบบจะมีปุ่มส่งเคสจากหน้า POS เพื่อสร้างเคส, ผูกกับบิลพัก, และเคลียร์หน้าเคาน์เตอร์ทันที; บิลจะเรียกกลับได้ก็ต่อเมื่อเคสอนุมัติแล้ว",
        "ลูกค้าหน้าร้าน: ใส่สินค้าในตะกร้า ไปแท็บมัดจำ ระบุยอด/วิธีรับเงิน แล้วกด สร้างบิล + รับมัดจำ ระบบสร้าง Order ID คำนวณราคาล่าสุด และจองสต็อกให้อัตโนมัติ",
        "ออเดอร์จาก Inbox / Customer 360: เลือกบิล PENDING ของสาขาจากรายการ ไม่ต้องพิมพ์ UUID หรือใช้บาร์โค้ดสินค้า แล้วใช้ รับครั้งแรก หรือ รับเพิ่ม โดยยอดต้องน้อยกว่ายอดคงเหลือ",
        "เมื่อลูกค้าจ่ายครบ ใช้ รับยอดคงเหลือ + ส่งของ เท่านั้น เพื่อให้ตัดสต็อก lot เอกสาร แต้ม และ audit พร้อมกัน",
        "สินค้ามี serial ต้องสแกนสินค้าที่ส่งจริงและกรอก serial ในตะกร้าก่อน settle",
        "ปิดมัดจำเป็น ยกเลิก หรือ ยึด พร้อมเหตุผล ระบบคืน stock ที่จอง แต่การคืนเงินจริงต้องทำใน refund flow แยกต่างหาก",
        "ถ้าคืนมัดจำเป็นเงินสดจากลิ้นชัก ให้บันทึกเงินออกเท่ายอดที่คืนในกะปัจจุบันด้วย จอจะบอกยอดเงินสดที่เคยรับไว้หลังปิดมัดจำ ระบบไม่หักให้เอง ถ้าไม่บันทึก ตอนปิดกะเงินจะขาดเท่ายอดนั้น",
        "เงินมัดจำอยู่ในยอดกะที่รับเงินวันนั้น วันที่มารับของลิ้นชักจะเพิ่มเฉพาะยอดคงเหลือ บิลที่มีมัดจำจากกะอื่นให้ใช้คืนสินค้าแทน Void",
      ],
    },
    {
      title: "คืนสินค้า เปลี่ยนสินค้า Void และคืนไม่มีบิล",
      desc: "เริ่มที่แท็บ คืน และเลือกเส้นทางให้ตรงกับเหตุการณ์",
      steps: [
        "ค้นด้วยเลขใบเสร็จ/order id หรือเปิดบิลล่าสุด เลือกเหตุผลและรายละเอียด แล้วคืนทั้งบิลหรือเลือกจำนวนสะสมรายรายการ",
        "เมื่อพิมพ์คำค้น ระบบค้นบิลสำเร็จจาก POS, web และ social ทุกสาขา; บิล Lazada/Shopee ต้องคืนผ่าน marketplace ต้นทาง",
        "บิล POS ต่างเครื่องแต่สาขาเดียวกันคืนได้ตามปกติ; ถ้าขายจากอีกสาขา ต้องใช้ PIN ผู้อนุมัติคนที่สองที่มี pos.return.cross_branch สินค้าจะเข้าสต็อกสาขาที่รับของจริง ส่วนเงินสดออกจากกะสาขานี้",
        "การคืนข้ามสาขาไม่ใช่การโอน stock: ถ้าจะส่งของคืนกลับสาขาที่ขาย ให้สร้างใบโอนจากสาขารับคืนภายหลัง",
        "ถ้าบิลเดิมจ่ายหลายช่องทาง ต้องเลือกก่อนว่าจะคืนจากเงินสด บัตร QR หรือช่องทางเดิมใด ระบบจะแสดงยอดที่ยังคืนได้ของแต่ละช่องทาง จำกัดไม่ให้เกินยอดที่เคยรับ และกระจายเฉพาะส่วนที่เกินไปช่องทางเดิมอื่น",
        "หลังคืน กด ดูใบรับคืนล่าสุด หรือเปิด ดูประวัติบิล แล้วเลือก ดูใบรับคืนรายการนี้ เพื่อพิมพ์เอกสารของการคืนครั้งนั้น; มูลค่าต่อรายการคือยอดคืนจริงหลังเฉลี่ยส่วนลดจากบิลเดิม ส่วน ดูใบขายเดิม ยังคงจำนวน ราคาป้าย ส่วนลด และยอดเดิม เพราะเอกสารขายจะไม่ถูกแก้ย้อนหลัง",
        "บิลใหม่ที่มีกฎราคาตอนขายครบ: คืนบางรายการจะตรวจจำนวนสินค้าที่เหลืออีกครั้ง ถ้าเหลือไม่ครบขั้นต่ำราคาส่ง/โปร ระบบจะปรับมูลค่าของที่เหลือและลดยอดคืนเงิน พร้อมแสดงส่วนต่างในประวัติบิล ส่วนบิลเก่าจะคืนตามสัดส่วนเดิมเพื่อไม่เดากฎย้อนหลัง",
        "กด ดูประวัติบิล ที่บิลแต่ละใบเพื่อดู Timeline ตั้งแต่ยอดขายเดิม การคืนแต่ละครั้ง รายการที่คืน ผู้ทำรายการ/ผู้อนุมัติ สถานะคืนเงินจริง ใบลดหนี้ และยอดคงเหลือหลังคืน โดยใบขายเดิมจะไม่ถูกแก้ย้อนหลัง",
        "เงินสดคืนเสร็จทันที; QR/บัตร/Wallet อยู่สถานะรอยืนยันจนผู้มี payment.refund บันทึกเลขอ้างอิงการคืนเงินจริง กะจะปิดไม่ได้ถ้ายังค้าง",
        "การ์ดบิลแสดง breakdown คืนเงินจริงทุกช่องทางพร้อมกัน ทั้งรายการที่คืนแล้วและที่รอยืนยัน จึงไม่ควรอ่านแถว QR/บัตรที่ค้างว่าเป็นยอดคืนทั้งหมด",
        "เปลี่ยนสินค้า: เลือกจำนวนของเดิมที่จะเปลี่ยน แล้วกด คืนที่เลือก + ทำบิลเปลี่ยน ระบบจะบันทึกรับคืน/คืนเงินของเดิมก่อน เมื่อสำเร็จจึงพาไปแท็บขายและใส่เฉพาะรายการที่รับคืนเป็นตะกร้าบิลใหม่ ให้เปลี่ยนรุ่น/ไซซ์และรับเงินใหม่ตามปกติ",
        "Void ใช้เฉพาะบิลลงผิดในกะที่ยังเปิด ไม่มีรายการคืนมาก่อน ต้องมีเหตุผลและ PIN ผู้อนุมัติคนที่สอง; หลังปิดกะใช้ Return",
        "คืนไม่มีใบเสร็จ: เปิดฟอร์มคืนไม่มีบิล สแกนของ ใส่เหตุผล และให้ผู้มี pos.return.noreceipt อนุมัติ ระบบคืนเป็นเงินสดไม่เกินราคาขายวันนี้และไม่ออกใบลดหนี้ สินค้าที่ติดตามล็อต/วันหมดอายุหรือยังมีข้อมูลล็อตต้องคืนผ่านบิลต้นทาง หากยอดล็อตสาขารับคืนไม่ตรงหรือวันหมดอายุขัดแย้ง ต้องตรวจแก้ก่อนรับคืน/void โดยรายการที่ถูกปฏิเสธจะไม่เพิ่มสต็อกหรือจ่ายเงินคืน",
        "คืนบางส่วนของสินค้ามี serial ที่สาขาเดิมยังไม่ปล่อย serial กลับมาขาย; ถ้าคืนข้ามสาขาระบบจะปฏิเสธการคืนบางส่วนจนกว่าจะระบุ serial รายชิ้นได้ ส่วนคืนเต็มจะย้าย serial มาสาขารับคืน",
      ],
      warning: "ยอดคืนตั้งแต่ ฿500 เริ่มมี approval flow และตั้งแต่ ฿2,000 เป็น high-value return ตามจอ; อย่าปิดกะก่อนเคลียร์ refund ที่ค้าง",
    },
    {
      title: "รับสินค้าจาก PO ที่เครื่องขาย",
      desc: "รับเข้าสต็อกสาขาของเครื่องโดยไม่สร้างขั้นตอนคลังใหม่",
      steps: [
        "เลือกผู้รับ ใส่ PIN แล้วกดโหลด PO ค้างรับ; ระบบตรวจ purchase.receive ทุกครั้ง",
        "เลือก PO สถานะ OPEN/PARTIAL แล้วสแกนสินค้า รายการยังเป็นร่างและยังไม่ขยับสต็อก",
        "ตรวจจำนวนไม่ให้เกินค้างรับ และกรอก lot/วันหมดอายุเมื่อมี",
        "กด ยืนยันรับเข้า เพียงครั้งเดียวหลังตรวจครบ ของจะเข้าที่สาขาของเครื่องนี้ พร้อม movement, PO status และ audit",
        "ถ้าคำตอบจาก server หาย ให้ตรวจรายการเดิมอีกครั้ง ระบบจะคืนผลเดิมแทนการรับซ้ำ แอปมือถือเก็บรายการไว้หลังปิดเปิดแอป ให้ผู้รับเดิมเข้าใช้งานในสาขาเดิมเพื่อตรวจผล หากแจ้งว่ารับแล้วแต่โหลดข้อมูลไม่ได้ ให้โหลด PO ล่าสุดก่อนรับครั้งต่อไป",
      ],
    },
    {
      title: "ค่าใช้จ่าย เงินสดย่อย และเงินลิ้นชัก",
      desc: "เลือกประเภทให้ถูก เพื่อให้ยอดกะและบัญชีอธิบายได้",
      steps: [
        "จ่ายตรง หรือ เบิกไปซื้อ จากลิ้นชัก ต้องมีรายละเอียดและ PIN ผู้อนุมัติคนที่สอง; เงินเบิกต้องกลับมาปิดยอดจริงก่อนปิดกะ เงินทอน/ขาดจะปรับลิ้นชักอัตโนมัติ",
        "เจ้าของคนเดียวสำรองจ่ายส่วนตัว ใช้ได้เฉพาะ Administrator ที่มี pos.expense.personal และต้องมีหลักฐาน ไม่แตะเงินลิ้นชัก",
        "กระเป๋าเงินสดย่อยสาขาอยู่นอกลิ้นชัก Administrator เติมจากเงินเจ้าของ/บัญชีร้านพร้อมหลักฐาน แล้วพนักงานจ่ายค่าใช้จ่ายจากยอดนั้นได้โดยไม่ใช้ PIN คนที่สอง",
        "เงินเข้า–ออกลิ้นชักใช้กับเงินนอกยอดขาย เช่น เติมเงินทอน นำฝากธนาคาร หรือย้ายลิ้นชัก; เงินสดจากยอดขายเข้ายอดอัตโนมัติ ห้ามบันทึกซ้ำ",
        "เงินออกต้องมีผู้อนุมัติคนที่สองและห้ามเกินยอดที่ระบบคาดว่ามี; เงินเข้าต้องติ๊กยืนยันว่าไม่ใช่ยอดขาย",
        "เปิดลิ้นชักโดยไม่ขาย ใช้ปุ่มในแท็บ กะ ใส่เหตุผล และ PIN ทุกครั้ง จำนวนครั้งจะอยู่ในรายงานกะ",
      ],
    },
    {
      title: "X/Z report ภาษี และ commission",
      desc: "ตรวจเงินและเอกสารให้จบก่อนส่งมอบกะ",
      steps: [
        "กด ดูสรุปกะ ระหว่างกะเป็น X report: ยอดสุทธิ บิล ส่วนลด void คืน แยกวิธีจ่าย/พนักงาน เงินเข้าออก ค่าใช้จ่าย no-sale และ refund ค้าง",
        "ถ้าเปิด blind close ยอดเงินสดที่ควรมีจะถูกซ่อนจนปิดกะ ให้พนักงานนับเงินจริงก่อนกรอก counted cash; ผู้ที่มี tax.setting.manage เปิดหรือปิดได้ที่ /admin/pos-readiness ในการ์ดค่าตั้งภาษี",
        "ปิดกะไม่ได้เมื่อมีสินค้าในตะกร้า เงินเบิกยังไม่ปิดยอด หรือ refund ไม่ใช่เงินสดยังค้าง; หลังปิดรายงานเดียวกันเป็น Z report และแสดง expected/counted/variance",
        "เมื่อยอดมีข้อสงสัย เปิด ประวัติกะของเครื่องนี้ แล้วกด ดาวน์โหลดรายละเอียดกะ เพื่อไล่จากบิล วิธีชำระ เงินเข้าออก คืนเงิน ค่าใช้จ่าย และ no-sale; การคืนบิลเก่าจะอยู่ในกะที่รับคืนจริง",
        "ผู้จัดการที่มี pos.shift.report.all ดูภาพรวมทุกลิ้นชักที่ /admin/pos-shifts ได้ โดยกรองวันที่เปิดกะ สาขา เครื่อง คนเกี่ยวข้อง และสัญญาณผิดปกติ; หน้านี้เป็น read-only ไม่ใช้ปิดกะหรือแก้ยอดแทนหน้า POS และกะเปิดที่ใช้ blind close ต้องปิด/นับเงินก่อนจึงดาวน์โหลด Excel ได้",
        "ค่าภาษีที่ POS Readiness มีผลกับบิลใหม่เท่านั้น เอกสารที่ออกแล้วแก้ย้อนหลังไม่ได้; e-Tax เป็น queue แยกและไม่ได้ส่งอัตโนมัติจากการขาย",
        "รายงาน commission อยู่ /admin/commission ใช้อัตราตามวันที่มีผล สินค้าคืนจะดึง commission คืน และ void ไม่ได้ commission",
      ],
    },
  ],
  posPermissionsTitle: "สิทธิ์ที่ควรตรวจตามหน้าที่",
  posPermissions: [
    "ตั้งเครื่อง/PIN/บัญชีเฉพาะหน้าร้าน: pos.device.manage, pos.pin.manage, pos.staff.manage",
    "ขายและกะ: pos.sell, pos.shift.open, pos.shift.close, pos.shift.report; ภาพรวมทุกเครื่องหลังบ้าน: pos.shift.report.all",
    "สมาชิกและส่วนลด: member.view, member.manage, pos.discount.approve (ผู้อนุมัติต้องเป็นคนละคนกับผู้ขาย)",
    "คืนเงิน: order.return, payment.refund, pos.return.noreceipt, pos.void",
    "เงินและค่าใช้จ่าย: pos.cash.movement, pos.nosale, pos.expense.create, pos.expense.personal, pos.petty_cash.manage",
    "มัดจำ/รับของ/ภาษี/commission: pos.deposit.take, pos.deposit.cancel, purchase.receive, tax.setting.manage, commission.view, commission.manage",
    "ร้านอาหาร: ผู้มี restaurant.floor.manage จัดโซน โต๊ะ รูปทรง และตำแหน่งแยกตามสาขาที่ /admin/restaurant-floor; โต๊ะที่มีบิลเปิดลากตำแหน่งได้แต่แก้ข้อมูล ย้ายโซน ปิด หรือลบไม่ได้ ส่วน /pos/restaurant ใช้ pos.sell สำหรับเปิดโต๊ะ/สั่ง/ส่งครัว/ย้ายโต๊ะ/เก็บเงินและเริ่มยกเลิกทั้งบิล โดยการยกเลิกต้องลง Note เหตุผลทุกครั้ง และหลังส่งครัวต้องมีคนที่สองซึ่งมี pos.void อนุมัติ",
  ],
  posBoundariesTitle: "ขอบเขตที่ต้องรู้ก่อนสอนทีม",
  posBoundaries: [
    "POS เว็บยังต้องออนไลน์; Native POS รองรับออฟไลน์เฉพาะขายปลีกเงินสดของสินค้า DIRECT/PACK ที่สแกนยืนยันสิทธิ์แล้ว ไม่มีสมาชิก/แต้ม/ส่วนลด/serial/สินค้าชั่ง/สูตร/ชุดสินค้า/ร้านอาหาร/Board Game; เซิร์ฟเวอร์ตรวจนโยบายสินค้าอีกครั้งตอนซิงก์ คิวเข้ารหัสใช้ key เดิม และต้องเคลียร์รายการค้างก่อนปิดกะ",
    "กล้องมือถือเป็นโหมดทดสอบ และ ESC/POS/WebUSB ยังต้องทดสอบกับ printer แต่ละรุ่น; ไม่มี driver เครื่อง EDC",
    "Store credit/gift card มี service และ API แล้ว แต่ปุ่มรับด้วยเครดิตร้าน/ออกบัตรยังไม่ถูกต่อเข้าจอ POS ปัจจุบัน จึงอย่าสอนเป็นขั้นตอนหน้าร้านที่ใช้งานได้",
    "e-Tax ไม่ได้ส่งกรมสรรพากรอัตโนมัติ และ provider จริงยังต้องเปิด/ตรวจแยก; เอกสารภาษีในเครื่องยังต้องทวนกับผู้ทำบัญชี",
    "POS retail ยังเป็นค้าปลีกทั่วไป; ร้านอาหารแยกไปที่ /pos/restaurant พร้อมผังโต๊ะ บิลเปิด หลายรอบครัว ย้ายโต๊ะ และปิดบิลผ่าน settlement เดิม โดยไม่ปนตะกร้า retail; การยกเลิกหลังส่งครัวต้องมีผู้อนุมัติคนที่สองซึ่งมี pos.void",
  ],
  posOpenLabels: ["เปิด POS", "ตั้งเครื่องและ PIN", "ตรวจความพร้อม", "ตั้งสมาชิก/แต้ม", "ดู Commission"],
  menusTitle: "🧩 คู่มือตามเมนู",
  menusSubtitle: "แยกเป็นการ์ดสั้น ๆ เพื่อให้คนสแกนแล้วรู้ทันทีว่าเมนูนี้เอาไว้ทำอะไร",
  menuCards: MENU_CARDS_TH,
  menuOpenPagePrefix: "เปิดหน้า",
  menuGroupingAlertMessage: "คำแนะนำการจัดกลุ่ม",
  menuGroupingAlertDesc:
    "Orders / Payment / Shipping ควรอยู่ใกล้กันในคู่มือ เพราะผู้ใช้ทำงานต่อเนื่องเป็น flow เดียวกัน ส่วน Products ควรอยู่คู่กับ Purchase เพราะเกี่ยวกับการมีของพร้อมขาย",
  sidebarMapTitle: "🗺 แผนที่เมนูตาม Sidebar จริง",
  sidebarMapSubtitle: "ถ้าผู้ใช้จำชื่อเมนูจากแถบซ้ายได้อยู่แล้ว ให้ใช้ section นี้เพื่อไปยังหน้าที่ถูกต้องเร็วที่สุด",
  sidebarMapGroups: SIDEBAR_MAP_GROUPS_TH,
  faqTitle: "❓ คำถามที่เจอบ่อย",
  faqSubtitle: "วางแบบถาม-ตอบสั้น ๆ เพื่อช่วยลดเวลาที่ต้องไล่อ่านเอกสารยาว",
  helpRows: HELP_ROWS_TH,
  limitsTitle: "⚠️ ข้อจำกัดและกลไกเบื้องหลังที่ควรรู้",
  limitsSubtitle:
    "สมการและวงจรสถานะที่ระบบยึดถือ, กับดักที่เจอบ่อย, ตัวเลขที่ต้องอ่านเป็นค่าประมาณ, สิทธิ์ตามโมดูล และของที่ยังไม่รองรับ — อ่านก่อนสัญญาอะไรกับลูกค้าหรือทีมงาน",
  limitsGroups: LIMIT_GROUPS_TH,
  linksTitle: "🔗 ลิงก์ไปหน้าที่ใช้บ่อย",
  linksSubtitle: "ให้ผู้ใช้ข้ามไปทำงานจริงได้ทันที ไม่ต้องอ่านจบทั้งหน้า",
  linkSteps: LINK_STEPS_TH,
  linksAlertMessage: "แนวคิดของคู่มือใหม่นี้",
  linksAlertDesc:
    "เปิดมาแล้วควรตอบได้ทันทีว่า “ฉันควรเริ่มจากตรงไหน”, “เมนูนี้ใช้ทำอะไร”, และ “ถ้าติดปัญหาควรดูตรงไหนต่อ”",
  sidebarTocTitle: "สารบัญ",
  sidebarShortcutsTitle: "ทางลัดแนะนำ",
  sidebarShortcuts: [
    { label: "เปิด Dashboard", href: ROUTES.dashboard, icon: <DashboardOutlined /> },
    { label: "เปิด Inbox", href: ROUTES.inbox, icon: <InboxOutlined /> },
    { label: "เปิด Orders", href: ROUTES.orders, icon: <ShoppingCartOutlined /> },
    { label: "เปิด Follow-up Queue", href: ROUTES.followupQueue, icon: <CustomerServiceOutlined /> },
    { label: "เปิด POS Devices", href: ROUTES.posDevices, icon: <ShopOutlined /> },
    { label: "เปิด Pharmacy Intake Queue", href: ROUTES.pharmacyQueue, icon: <FileSearchOutlined /> },
    { label: "เปิด Settings", href: ROUTES.settings, icon: <ApiOutlined /> },
    { label: "เปิด Users", href: ROUTES.users, icon: <UserOutlined /> },
  ],
  sidebarNextTitle: "หลังอ่านหน้านี้ แนะนำให้ทำต่อ",
  sidebarNextItems: [
    "ให้หัวหน้าทีมเลือก onboarding card ที่ตรงกับหน้าที่ของพนักงานใหม่",
    "ให้พนักงานกด shortcut หรือแผนที่เมนูตาม sidebar ไปลองทำงานจริงทันที",
    "ถ้าเป็นร้านใหม่ ให้เริ่มจาก Getting Started → Settings → Products → Dashboard",
    "ถ้าเป็นร้านที่ใช้ POS หรือ Pharmacy ให้ซ้อม flow เฉพาะทางก่อนใช้กับลูกค้าจริง",
  ],
  noteTitle: "หมายเหตุ",
  noteBody:
    "หน้านี้ถูกปรับให้เป็นคู่มือที่ใช้งานได้จริงมากขึ้นแล้ว โดยมีทั้ง quick start, onboarding วันแรก, flow งาน, คู่มือ POS, แผนที่เมนูตาม sidebar และ search ในหน้าเดียว เป้าหมายคือให้คนใหม่เริ่มงานได้ไวและคนเดิมย้อนหาหน้าที่ถูกต้องได้ง่าย",
  noteTags: [
    "เหมาะกับร้านใหม่",
    "เหมาะกับ onboarding ทีม",
    "เหมาะกับงานปฏิบัติการรายวัน",
    "ต่อยอดเป็นคู่มือ API ได้",
  ],
};

const COUPON_CONDITIONS_EN: CouponCondition[] = [
  {
    condition:
      "10% off, active, not expired, quota remaining, customer still under the per-customer limit, order meets the minimum spend",
    result:
      "Valid: the coupon is added to the customer's coupon wallet with a link they can open. When the order is created, the backend applies the real discount in the same transaction that reserves stock.",
  },
  {
    condition: "50 THB off, no minimum spend, already issued to the customer's wallet",
    result:
      "Valid: when the customer asks what coupons they have, the system reads their wallet and offers this code ahead of general coupons.",
  },
  {
    condition: "100 THB off, start date set to tomorrow",
    result:
      "Rejected before the start date: the AI and the order form must say the code is not usable yet, and must not create a half-finished order.",
  },
  {
    condition: "25% off, minimum spend 1,000 THB, current cart 850 THB",
    result:
      "Rejected: the system explains the order has not reached the minimum spend, and the coupon is not marked as redeemed.",
  },
  {
    condition:
      "per-customer limit = 1, and the customer already used it on an order that was not cancelled",
    result:
      "Rejected: the system explains this customer has used their full allowance, even though the shop-wide quota still has room.",
  },
  {
    condition: "max redemptions reached, or remainingRedemptions = 0",
    result:
      "Rejected: the system replies that the code has been fully redeemed, and offers another usable coupon if one exists.",
  },
  {
    condition: "the customer received the coupon in their wallet and created an order, but has not paid yet",
    result:
      "The state becomes RESERVED and is linked to the order id: if the order is cancelled or the payment window expires, the system returns the quota and rolls the coupon back to ASSIGNED.",
  },
  {
    condition: "the customer sent the wrong slip and the payment was rejected, but the order is still open",
    result:
      "The coupon is not released yet: the customer can still send a new slip. It is only released when the order is cancelled or auto-released.",
  },
  {
    condition: "the coupon expired after it was issued to the wallet",
    result:
      "The state becomes EXPIRED the next time the system reads the wallet: the customer can still see it in their history but can no longer use it.",
  },
  {
    condition: "the coupon has already been used or linked to an order",
    result:
      "It cannot be deleted or renamed: deactivate it instead, so the history and the amounts on past orders stay traceable.",
  },
];

const COUPON_WHERE_TO_SEE_EN: string[] = [
  "Inbox > Customer 360: use it while chatting — it shows the customer's coupons, current cart, latest orders, and a button to issue a coupon to this customer.",
  "Customers (CRM): expand a customer row to see their coupon wallet, status, expiry date, why a coupon is unusable, and the related order id.",
  "Coupons: manage master coupons, and click the 'used' count to see which order and which customer each redemption belongs to.",
  "Dashboard: see this month's overview — how much discount was given out, how many times coupons were used, and the top coupon codes.",
];

const COUPON_WALLET_MEANINGS_EN: string[] = [
  "The shop has issued this coupon to the customer's wallet; the customer can open the wallet link and see the details right away.",
  "The coupon is linked to an order that has been created and is still awaiting payment or processing.",
  "The order reached a genuinely paid state, so the coupon counts as successfully redeemed.",
  "The coupon has expired and can no longer be used, but it stays in the wallet history.",
  "The shop revoked this specific customer's entitlement; it cannot be used even though the master coupon is still active.",
];

const COUPON_GAPS_EN: string[] = [
  "There is now a per-customer, per-coupon lifecycle (assigned / reserved / redeemed / expired / revoked), but there is still no consolidated page for the marketing team to pull customer segments by state for bulk campaigns.",
  "There is still no dedicated page or query for “all of this customer's coupons that are about to expire” for campaign work, even though the AI can already read the wallet.",
  "Coupons restricted to a specific product, category, or channel — and stacking several coupons on one order — are not supported yet.",
  "If a customer has no identity/customer_id in CRM yet, the system can only check the overall quota and the validity window; full per-customer history cannot be counted until the customer's identity is linked.",
];

const ARCHETYPE_EXAMPLES_EN: ArchetypeExample[] = [
  {
    label: "Mini Mart / Grocery",
    focus: "Customers reorder quickly, ask what is ready to ship, look for deals, and hit out-of-stock items often",
    customerAsk:
      "Do you have the tom yum instant noodles in a 6-pack? If so I'll take 3 packs, plus two 1.25L bottles of Coke.",
    aiReply:
      "Of course. Let me check stock for the items that are ready to sell first. If everything is available I'll total it up and create the order right away. If something is out of stock, the system should offer a close alternative or invite the customer to be notified when it is back in.",
    backendFlow: "search/browse products -> check stock -> create order -> take payment -> arrange delivery or pickup",
    whyItFits:
      "Suits a fast, low-deliberation ordering flow, and uses the restock queue to recover sales lost to temporary stock-outs.",
  },
  {
    label: "Fashion & Apparel",
    focus: "Customers ask about sizes, colours, styling, and whether you have anything similar",
    customerAsk: "Do you have this black dress in size M? If not, could you suggest a similar cut?",
    aiReply:
      "Of course. Let me check size M for this style first. If it is sold out I'll suggest similar cuts that are still in stock, and if the customer would rather wait for the original, the system should ask for consent before signing them up for a back-in-stock alert.",
    backendFlow: "check stock per variant -> find alternatives -> restock opt-in -> create the order once a choice is made",
    whyItFits:
      "Fashion conversations are about options and substitutes, so this turns a stock-out into a recoverable sale.",
  },
  {
    label: "Home & Kitchen",
    focus: "Customers compare sizes and materials, and usually buy sets rather than single pieces",
    customerAsk: "Are the 10-inch ceramic plates microwave safe? And is there a set price if I buy 6?",
    aiReply:
      "Of course. Let me look up the microwave-safe options and compare them for you first, then recommend the bundle or quantity that gives the best value. If the model you want is sold out, the system can add you to the back-in-stock queue.",
    backendFlow: "search by attribute -> suggest bundles/alternatives -> check stock -> create order or restock queue",
    whyItFits: "These shops live on product comparison and on raising basket size through sets.",
  },
  {
    label: "Beauty & Personal Care",
    focus: "Consultative advice — skin type, routines, and products used together",
    customerAsk: "My skin is sensitive and breaks out easily. Do you have a gentle cleanser-and-moisturiser set?",
    aiReply:
      "Of course. Let me first shortlist products suited to sensitive skin from what the shop actually stocks, then suggest a short routine and check whether the full set is available or whether any item should have a restock notification enabled.",
    backendFlow: "recommend/browse products -> cross-sell into a routine -> check stock -> create order or open a restock alert",
    whyItFits:
      "AI is good at selling a recommended set here, and restock keeps regular repeat customers coming back.",
  },
  {
    label: "Food & Beverage",
    focus:
      "Customers expect fast replies, much like ordering at the counter, while the system still follows the normal product-and-order flow",
    customerAsk: "Do you have the medium Hawaiian pizza today? Can I add extra cheese?",
    aiReply:
      "Of course. Let me check the menu items currently on sale first. If it is available I'll summarise the order and the total right away — but every answer has to come from products that really exist in the catalog, and we should not promise specialised POS features the system does not support.",
    backendFlow: "Food & Beverage uses ordinary product orders; choose Restaurant during setup for tables, rounds, table QR and KDS.",
    whyItFits:
      "Restaurant supports branch-specific DELIVERY/PICKUP. Pickup needs a name and phone, without an address or shipping fee. Staff accept the paid order, then verify the recipient and confirm handover at the shop. Payment does not mean food is ready.",
  },
  {
    label: "Gadgets & Accessories",
    focus: "Customers ask about compatibility, device models, and related add-ons",
    customerAsk:
      "Do you have an iPhone 15 Pro case? And can you recommend a screen protector and a charging cable that work with it?",
    aiReply:
      "Of course. Let me check cases that fit that exact model first, then suggest accessories that genuinely work with it. If the model you want is out of stock, the system should offer an alternative or invite the customer to be notified when it returns, rather than letting the conversation end there.",
    backendFlow: "search by compatibility -> cross-sell accessories -> check stock -> restock capture or create order",
    whyItFits: "This category suits an AI that both answers model questions and lifts the basket with accessories.",
  },
  {
    label: "B2B / Wholesale",
    focus: "Customers ask about large quantities, wholesale pricing, paperwork, and the next repeat order",
    customerAsk: "If I order 1,000 plastic cups, is there a wholesale price? Could you send a quotation first?",
    aiReply:
      "Of course. Let me check availability and confirm the quantity first. From there the system should lead into a quotation or invoice and hand the follow-up to the team in the back office, rather than closing with a short product blurb.",
    backendFlow: "check catalog/stock -> confirm quantity -> quotation/invoice -> order -> payment -> shipping",
    whyItFits:
      "Fits use cases where the conversation has to continue into real documents and back-office sales processes.",
  },
  {
    label: "Gifts & Seasonal",
    focus: "Customers buy for an occasion — new year, birthdays — and want ready-made sets with promotions",
    customerAsk: "I'd like a gift set under 1,500 THB. Can you send it to a friend for their birthday?",
    aiReply:
      "Of course. Let me shortlist products that fit the budget and the occasion first, then recommend sets that are genuinely available, along with stock, shipping cost, and any usable coupons. If a popular set is sold out, the system should invite the customer to join the back-in-stock queue.",
    backendFlow: "discover by budget/occasion -> bundle + coupon -> check stock -> order/payment/shipping or restock",
    whyItFits:
      "Good for showing off contextual product curation, with coupons and seasonality helping to close the sale.",
  },
  {
    label: "Building Materials",
    focus: "Customers ask about specifications, bag and pallet units, project prices and site freight.",
    customerAsk: "How many 50 kg cement bags are in a pallet, and can you deliver to our site?",
    aiReply:
      "Let me check the shop's published pack, stock and site details. If freight is still unknown, staff can prepare a quotation without presenting an unconfirmed total.",
    backendFlow: "check published SKU/pack/stock -> staff quotation -> approval and acceptance -> convert to an order with a fresh stock check",
    whyItFits: "Units and specs need verified facts. Roll cutting and multi-trip delivery remain incomplete.",
  },
  {
    label: "Other",
    focus: "Use this when the shop does not clearly fit one category yet, or mixes several models",
    customerAsk: "What does this shop sell? And how do I order?",
    aiReply:
      "Of course. Let me recommend products that are ready to sell based on the shop's real data first, then guide the customer through checking stock, creating an order, or joining the back-in-stock queue where appropriate.",
    backendFlow: "start from the real catalog -> ask only for the missing details -> order/restock/payment/shipping",
    whyItFits: "A safe default for shops that have not set an archetype yet or are still trying several models.",
  },
];

const MENU_CARDS_EN: MenuCard[] = [
  {
    title: "Dashboard",
    desc: "See today's headline numbers, urgent work, stock risk, suggested actions, and channel health in one place",
    bullets: [
      "Start the day from revenue today, order count, customer count, and low-stock items",
      "Branch-restricted accounts see only assigned branches; customer count includes people with an order there. Shop-wide Action Center, channel and AI health cards are hidden. The separate source work queue shows only branch-attributed payment slips and packing orders the account can read.",
      "Use the urgent-work cards for waiting chats, slips pending review, packing delays, and reservations that are about to expire",
      "Phase 1 action cards can be refreshed so the system proposes what to do next, such as restocking, packing sooner, or fixing stock data",
      "Record lost sales or update inventory policy here so the next recommendation cycle learns from real demand",
      "Channel chips show whether a channel is unset, intentionally disabled, or genuinely unhealthy, with a direct path to Settings",
    ],
  },
  {
    title: "Inbox",
    desc: "Take chats, view Customer 360, assign staff, and carry the work on from the conversation",
    bullets: [
      "Start the day from new chats",
      "Opening a chat keeps its link across refreshes. If the detail fails to load, use Retry; its unread badge remains until the message is shown",
      "AI replies on LINE, Facebook, and Instagram show Delivery pending, then Sent or Send failed; use Resend on a failed message",
      "A reply is saved before the provider call. If it remains Delivery pending, check the provider channel before replying again. Partly sent means one part of a text/image reply was accepted; review the channel and send only what is missing",
      "TikTok, Shopee, and Lazada inbound messages go to staff only. Reply in the provider app; BMS POS+ does not run AI or commit a customer business action for these channels until outbound messaging exists",
      "Meta messages with an image or file and a caption go to staff in Inbox; AI does not guess the media content",
      "If a LINE file cannot be downloaded, Inbox says so; ask the customer to send it again",
      "BMS POS+ prospects who explicitly request a Sales callback are labelled Sales callback, stay above ordinary open work, keep their eligible assignee or are assigned Sales-first, and create durable mentions for the assignee and Administrators even when unavailable; review company, topic, phone, and convenient time, then close the conversation after completing the follow-up to clear callback priority",
      "A new unread customer message triggers sound, an in-app toast, and a generic browser notification without customer details on the lock screen; if the browser blocks audio, the app shows a button to enable it",
      "Customer 360 can create orders and print invoices, subject to your permissions",
      "Recent orders open as a preview inside Inbox first, with a button to open the full Orders page in a new tab",
      "Images and files land in the draft before sending, and one attachment can be sent at a time",
      "Text, images, files, products, and coupons each render differently: text bubbles, image cards, file cards, product cards, and coupon cards",
      "Products are shared as a public link so customers can see price, stock, and gallery; the chat attaches the cover image only, and the card has a View product button",
      "Coupons are shared as fallback text with a wallet link on outbound-capable LINE/Facebook/Instagram. The entitlement enters the wallet when staff submits the reply, in the same transaction as the message, even if external delivery later fails; save-only channels do not assign it. Check delivery before sharing the link again",
      "The AI validates coupons against the backend before replying. If a code is unusable it explains why and offers one that still works, but it never redeems a coupon from free-form text",
      "The internal Products link opens in a new tab for staff and is never sent to the customer",
      "On mobile the flow is conversation list → full-screen chat, with a back button",
      "The chat you have open is marked as read after its latest message appears; a newer message remains unread until it is shown",
      "If you are at the bottom of the thread it scrolls automatically; if you are reading back, use the new-message button to jump down",
      "See customer details without switching pages",
      "Built for sales and front-of-house admin teams",
    ],
  },
  {
    title: "Products",
    desc: "Add products, multiple images, SKUs/barcodes, stock, selling prices, wholesale pricing, and sellable status",
    bullets: [
      "New and imported products always start as Draft. Templates recommended for the shop archetype appear first; specialized templates remain available under additional choices, and products are published only after readiness passes",
      "Variants belong to the catalog, independently of stock, so sizes or serving sizes can be defined even when every branch has zero stock; adding a variant does not adjust inventory",
      "Sales surfaces explicitly control whether each product appears in Retail POS, Restaurant POS, Storefront, Customer AI, or Online order. The shop archetype only supplies the starting defaults",
      "Restaurant shops always see the core menu fields. Barcode, shipping weight, brand, and quantity pricing appear when relevant to the product template, or can be revealed for packaged goods, delivery, and catering",
      "The barcode / QR field checks existing shop products and packs first, then platform-approved master data, then Barcode Lookup. Suggestions only fill empty fields; review name, size and image and set your own price before saving. Lookup never saves automatically. An opted-in shop must still confirm each contribution, and restricted 20–29 codes never leave the shop",
      "The first image is the cover and the rest form the public product gallery",
      "Complete the SKU, price, variants, VAT, stock policy, and dependencies before selling; readiness reports blockers for each sales surface",
      "CSV/XLSX import supports product template, stock policy, variants, and sales surfaces, and previews create / update / skip before you confirm",
      "Excel templates differ by shop archetype: read Examples, enter real data in Products, and format SKU/barcodes as Text before typing. Guide explains field rules and row/cell error fixes",
      "An existing SKU is updated: omitted columns preserve values, blank descriptive cells clear them, and existing images/weight remain unchanged. Confirming with row errors imports only valid rows",
      "Import does not add opening stock, recipes, packs, components, lots or serials. Complete those before publishing; change existing SKU stock policies/base units in Stock models",
      "Duplicating a product copies its configuration, recipe, modifiers, packs, and prices into a Draft, but does not copy stock, lots, serial numbers, or barcode",
      "Expand a row to inspect stock per size and use quick adjust / manual entry / bulk adjustment",
      "The Reserved number is clickable: it lists which bills hold that size (PENDING / PAID / PACKING) with quantity, customer, channel, branch, and whether a deposit or a bundle is the reason. Requires the order.view permission",
      "If that view reports reserved units with no bill behind them, stock is locked and unsellable — report it to an administrator instead of adjusting stock over it",
      "If the item will be used at the counter, configure extra selling units in Product packs and print labels from Product labels",
    ],
  },
  {
    title: "Purchase",
    desc: "Create POs, choose suppliers, receive goods into inventory, and reuse supplier mappings and last costs",
    bullets: [
      "Manage suppliers lets staff with purchase.edit add or update the name, phone, email, type, tax ID, branch code, address, and note. Existing POs keep their supplier ID but display its current name; their amounts/receipts and issued expense documents do not change.",
      "Choose the supplier before creating a PO so search works by either the shop SKU or the supplier SKU",
      "Keep the supplier goods price separate from per-unit freight, duty or other non-recoverable acquisition cost; the displayed landed cost is frozen into inventory value on receipt without rewriting prior receipts",
      "On the first PO, map the supplier SKU to the shop SKU + size, then the system reuses that mapping later",
      "When receiving, review quantities, lot number, expiry date, and PO status carefully. Tracked products require a lot number and an expiry date when enabled. Receive separate lots in separate partial receipts",
      "Awaiting receipt means nothing has been received; partially received means some items remain; fully received means the PO is complete. A lot or expiry conflict identifies the item to review and does not add stock",
      "If a receipt outcome is unknown, retry the same receipt. The retained request prevents duplicate stock; do not recreate it on another register. If receipt succeeded but refresh failed, reload outstanding POs before continuing",
      "You can receive from the Purchase page, or reopen the same PO in POS Receive to scan a draft and confirm it into the register branch",
      "Fish dock: an Administrator first sets store currency to THB in Store settings → Region / hours. Open /admin/fish-intake after configuring weighted GRAM products with variants and lots. A new receipt compares bill and actual kg, captures supplier/vessel, size, grade and reviewed THB, then adds actual grams only after confirmation. Add receipt line / lot for another line; leave its lot ID blank to generate a separate lot. Open the saved lines and lot IDs from Recent records or the success message. Historical Excel import reviews the primary detail sheet, ambiguous dates and totals without adding current stock. Opening stock uses a physical count only for empty SKU/size balances. Fish receipt does not record a cash payment or payable; record money separately.",
    ],
  },
  {
    title: "Orders / Payment / Shipping",
    desc: "These three pages are meant to be used as one flow: order tracking -> payment review -> shipping and tracking",
    bullets: [
      "Orders tracks PENDING / PAID / PACKING / SHIPPED / COMPLETED / CANCELLED / RETURNED",
      "When a new online order arrives or becomes paid, eligible staff for that branch receive a toast, browser notification, and sound; Orders refreshes immediately and still checks every 15 seconds",
      "Payment is where staff review slips, confirm or reject payments, and process refunds when authorized",
      "Shipping creates shipments, records tracking numbers, syncs carriers, and closes work at DELIVERED",
      "Every page has search so staff can find an order id, payment id, shipment id, tracking number, or related customer fast",
      "Orders keeps subtotal, coupon discount, and net total visible before the next team picks up the work",
      "Full invoices require COMPLETED with no void or prior return. An uncancelled abbreviated or full invoice requires POS returns, not back-office cancellation, return or refund.",
      "Document controls require a server preview and explicit confirmation. Substitutes record number, date, reason and signature; buyer corrections require the recovered original and issue a linked new number with unchanged money.",
      "Price credit/debit notes change tax documents only, not cash, stock or receivables. Adjusted bills require accounting reconciliation before POS returns. Electronic corrections must use the e-Tax provider workflow.",
      "Close a completed past month per establishment after resolving exceptions and reviewing sales/input VAT. Archived versions never change; viewing warns about source drift. Save a new version with a reason when necessary. This does not file tax returns.",
      "Buyer VAT registration is independent of company/individual status. VAT-registered individuals need tax ID and branch. Online/advance-payment tax-point changes await accounting confirmation.",

      "Sales tax has full-invoice and credit-note previews. Select original or copy before printing; dates follow the shop's BE/CE setting. Cancelled documents cannot be printed as active documents.",
    ],
  },
  {
    title: "Customers & Members",
    desc: "Keep CRM data clean, manage addresses, see purchase history, and run the membership/points program",
    bullets: [
      "Customers lets authorized staff find and merge duplicates. Review both records and their impacts, enter a reason, verification method and evidence reference, then confirm. Refresh the preview if data changes or the review expires.",
      "POS-enrolled members show their enrollment branch, register, shift, and employee in Customers and can be filtered by enrollment branch; legacy members show unknown instead of guessing from their first bill",
      "One customer can hold multiple addresses, and shipping addresses must be complete before using Shipping for chat channels",
      "customer.edit is required to add or edit customers and addresses, choose a default address, or soft-delete a customer. Default-address changes commit together, and deletion refuses customers with usable points.",
      "Loyalty manages member numbers, tiers, point settings, ledgers, and manual point adjustments",
      "If the network fails or the page closes during a manual point adjustment, reopen the same member and enter the exact points and reason to retry with the same key. Check the ledger before changing the request; ask an administrator to review it if the local retry record is unavailable",
      "Customer 360 inside Inbox reuses the same CRM records, so cleaning data here improves the whole workflow",
    ],
  },
  {
    title: "Coupons / Follow-up Rules / Follow-up Queue",
    desc: "Manage master coupons, inspect wallet usage, define follow-up rules, and work from the follow-up plus restock queues",
    bullets: [
      "Coupons manages master coupon setup, quotas, minimum spend, valid dates, branch-specific scope when a promotion is local to a branch, and each coupon's real redemptions",
      "Follow-up Rules defines when the system should create follow-up work from customer behavior or business state",
      "Automatic follow-ups run only for LINE, Facebook, and Instagram; other channels need staff to contact the customer in the provider app",
      "Follow-up Queue is where staff review, accept, contact, or close those generated tasks with a reason",
      "If a follow-up shows Delivery pending or Partly sent, check the provider channel before replying again. The scheduler stops later automatic attempts for that job",
      "Restock subscriptions remain the dedicated queue for customers who explicitly opted in for back-in-stock updates",
    ],
  },
  {
    title: "Pharmacy Intake Lab / Queue / Protocols",
    desc: "For pharmacy-enabled shops: triage intake cases, process the queue, and maintain pharmacy protocols and licenses",
    bullets: [
      "Pharmacy Intake Lab is the practice/simulation entry point for checking what data a case needs and whether it should escalate",
      "Pharmacy Intake Queue gathers emergency cases, pending confirmations, and anything that requires a licensed human decision",
      "Pharmacy Protocols is where the shop maintains the screening rules and question sets used by the workflow",
      "Product Policy can show a master recommendation from an approved barcode or a manual selection. Using it copies a versioned Draft snapshot only; it never approves the shop policy, and unreviewed master rows are clearly labelled",
      "Customer chat refers medication-advice questions to a pharmacist even when intake is off. Maintain factual label fields in Products; these do not approve a sale or establish clinical suitability",
      "Automatic quotes of label indications, usage, warnings or storage remain unavailable, including household remedies. Approval to sell in Product Policy is not pharmacist approval to publish label instructions",
      "Customers can read their own case status and expiry, not a promised reply time. A pharmacist recorded on an open shift is not confirmed current presence; contact the shop before travelling",
      "Pharmacist Licenses stores the licensed-pharmacist records for this flow — the model never makes the clinical decision",
    ],
  },
  {
    title: "POS Devices / Product packs / Product labels / POS Readiness",
    desc: "Prepare registers, PINs, extra selling units, barcode labels, and readiness checks before the counter goes live",
    bullets: [
      "POS Devices adds registers, issues pairing tokens, assigns branches, and manages cashier PINs",
      "pos.pin.manage can read the staff list to set PINs. Clearing a PIN asks for confirmation and prevents register sign-in until it is set again. PIN changes are limited to self or lower-ranked roles. Account-mode changes follow the same rank rule, but staff cannot disable their own back-office access; neither action can target another platform-admin account. Changing back-office access requires pos.staff.manage and confirmation; support.logs.view can read POS device events without device-management permission.",
      "Android/iOS: open Admin through device-reachable HTTPS, choose POS Devices > Issue token, then Device Settings > Scan QR to pair in the app. The app verifies and saves automatically; replacing an existing token requires confirmation. Cashier PIN is still required. Treat the QR as a secret: it is displayed only on issuance, closing the modal does not revoke it, and issuing again invalidates the previous token. Paste the pairing link if the camera is unavailable.",
      "Updating Desktop/Mobile does not expire the device token; issuing a new token for the same register invalidates the previous one. If saved pairing cannot be read, use the same OS account, unlock secure storage, then retry on Desktop or return to the Mobile app. Do not uninstall or re-pair based only on a red banner: check the message and HTTP status first. Ask an administrator to review permissions for 403. Resolve pending offline cash before unpairing. If Desktop cannot remove pairing, it reports the error and preserves the cashier and draft; resolve the reported file-access issue and retry.",
      "POS Readiness checks blockers such as VAT setup, stock readiness, pending refunds, and pharmacy-only prerequisites",
      "POS connection errors explain the cause, next step, and POS_* / HTTP code to report with the incident time. Refresh failed reads. If a write loses its response or times out, inspect its original history/status before proceeding; do not collect money again or create a replacement transaction. An offline indicator does not prove that the backend did not commit. Resolve PIN/permission errors as instructed without unpairing.",
      "Product packs adds extra units and barcodes for packs or alternate selling units",
      "Product labels prints barcode stickers from the product and pack data you already configured",
      "Recipes: ingredient, quantity or yield edits create a new version; status-only edits keep the version. Quantities must be integer base units. Successfully sent items retain ingredient/cost snapshots across rounds, split/merge and kitchen line cancellation. Unsent items use the recipe at actual send. Selling prices follow existing rules. Legacy checks with missing evidence need operator review, never reconstruction from today's catalog",
      "Subrecipes and SOP: in Stock models > Recipes, select the child product and exact version, then enter child output base units (not batches). The server compiles a leaf BOM, rejecting fractional units and cycles. Changing a pinned child or SOP creates a version; parents keep their selected version until explicitly edited. Expand a recipe row to read SOP. This is reference guidance, not a kitchen checklist or stocked-preparation production",
      "Recipe cost estimates: enter labor (person-minutes and THB/person-hour), electricity (kWh and THB/kWh) and gas (kg and THB/kg), each with a source. Inputs cover the whole batch including subrecipe preparation; child overhead is not added again automatically. Missing means unknown; no usage requires explicit zero with a rate and reason. Editing assumptions creates a version. Expand the recipe row for current catalog ingredient prices, observation time, known subtotal and complete totals when all inputs are known. Planning only: no change to bill costs, stock or actual profit reports; excludes rent, depreciation and VAT/GP",
      "Yield, Q-Factor and food cost %: an ingredient quantity is what leaves stock, before trimming. If the recipe gives the trimmed weight, enter the yield and the usable amount and the stock quantity is filled in, rounded up. Yield never adds cost twice. Q-Factor is a percentage of ingredient cost for small unmeasured items such as oil and seasoning; it is for estimates only and does not deduct stock. Food cost % = (ingredients + Q-Factor) ÷ revenue before VAT, without labor, energy, packaging or GP. See it in the recipe cost estimate and in the price scenarios, where an optional target gives the minimum price",
      "Costing follow-up: opening values support server search and pages beyond 1,000 rows. Recipe/price/menu planners let you select catalog cost or a branch weighted average; unknown balances never fall back to catalog. Actual Menu Engineering includes unsold active recipes as NO_SALES and accepts an explicit SKU population. N-for-price publication supports a variant, branch, sales surface and time window, preserving the current offer until the scheduled start. Base/pack prices can select a branch. VAT-exclusive scenario input converts to inclusive checkout price before review.",
      "Menu net profit: in the actual costs report, select an allocation method and explain its basis. Preview and confirm reviewed operating expense, GP, depreciation and stock adjustments across the full monthly menu population. Menu profit plus the separate non-menu revenue/rounding bucket reconciles to recorded net profit. Unknown costs block completion; changed evidence requires confirmation again. Read uses net-profit permissions; confirmation also requires expense.manage and all-branch access.",
      "Reports automatically use your assigned branch if you have only one. If your account is restricted to several branches, select one before viewing the report. Sales and returns follow that selection.",
      "Actual costs: Reports > Actual costs and menu engineering. Select a branch to review unknown opening stock value with evidence and inventory.count.apply + report.view. Preview and confirm; stale quantity/version is rejected. Purchase receipts update moving weighted average per SKU/variant/branch. Sales freeze consumed value, returns restore original value, transfers carry it and losses are expensed. No catalog backfill for old sales. Menu classes use recorded sales/returns, VAT allocation and actual material cost; labour/GP/overhead remain separate.",
      "Publish a price: from a calculated price scenario choose unit price, same-menu pack or N-for-price promotion, review the total, then confirm. Requires product.edit + report.view and access to the affected branch (unrestricted for global prices). VAT must match the store; changed cost/price invalidates the preview. Base/pack prices apply immediately to the selected branch, or globally when no branch is selected; promotions can select a variant, branch, sales surface and time window; existing tiers/promotions may still affect the final bill. Saved history and audit commit atomically. Use Publish menu bundle to review a new SKU, bundle tax category, surfaces and ingredient BOM, then activate it atomically.",
      "Monthly restaurant cost reconciliation: Reports > Open cost reconciliation (all branches, not net profit)",
      "Recorded net profit: Reports > Open recorded net profit. Read-only monthly pre-income-tax result using moving weighted-average cost frozen at shipment, return/VAT evidence and reviewed expenses. Missing cost reversals, stale allocations or unreconciled sources stay unknown, not zero. Refund payments are not deducted twice. Branch-wide cost buckets are not channel subtotals. This is not a statutory profit statement.",
      "Expense allocation: Reports > Open expense allocation. Choose a month and reviewed source, then branch/channel targets and a method. Preview and confirm a new version; changed evidence needs review. Sales basis includes VAT before returns, excludes extras/shipping/rounding and never adds recipe overhead estimates again.",
      "Price & break-even scenarios: expand a recipe and open the preview with product.view + report.view. Enter retail/wholesale/delivery prices, VAT and GP bases, extra cost, daily fixed cost and assumption source. Each alternative sells only this output unit, not the whole shop. Do not add recipe labor/energy again as fixed cost. Blank fixed cost is unknown. Missing recipe cost or non-positive contribution cannot supply a viable break-even target. Target margin is contribution margin before fixed cost, not markup. Preview never saves real prices; editing inputs requires recalculation",
      "Promotion & menu planning: open from the Recipes card with product.view + report.view. Select 2–12 versions and enter prices and assumed daily demand with source/date/branch/channel/population. No sales are imported; cost uses current recipes. Popularity threshold is 70% of equal share, contribution threshold is demand-weighted. Star/Plowhorse/Puzzle/Dog are relative, not proof of positive profit. Missing data or zero total demand has no groups. Bundles include gift quantities and their own extra costs once, compared with the same quantities sold individually. Never add bundle demand to menu-mix demand. No real promotion, bill or stock changes",
      "Read with report.view + expense.view + delivery.settlement.view and unrestricted all-branch access. Save with expense.manage, a reason and explicit confirmation",
      "Choose month; classify documents, settled POS expenses and LIVE statements as operating expense, GP, non-cash depreciation, duplicate or excluded. Review the canonical source first and copy its typed key into duplicates, even across months; equal amounts do not prove duplication",
      "Depreciation needs start month, life in months and residual; this is not a tax schedule. Changed evidence needs review again. Missing evidence or truncation leaves totals unknown. Fully reviewed means loaded records only, not complete bookkeeping. Source documents, money, stock and existing gross profit stay unchanged",
    ],
  },
  {
    title: "POS / Loyalty",
    desc: "Counter sales, members and points, parked bills, drawer cash, voids, and shift reports",
    bullets: [
      "Open a shift and identify the cashier with a PIN before selling; the device token identifies the register and branch, not the person, and each POS bill keeps its order, branch, register, and shift as traceable evidence",
      "A Bluetooth HID scanner is a keyboard: configure the register for Prefix Mode (for example F9 + payload + Enter) so a scan is captured even while member/PIN input is focused without mutating that field",
      "In Receive, select an existing PO, scan into a draft, review quantities/lot/expiry, then confirm once; purchase.receive is checked and stock enters this register's branch",
      "Find the member before payment to apply tier discounts and points; configure the program and inspect its ledger at /admin/loyalty",
      "POS enrollment records the branch and register from the device token plus the open shift and PIN-verified employee; review that origin later in Customers",
      "Wholesale steps have two modes in Products: a fixed price qualifying separately per size, or a cross-size quantity threshold that discounts each size's own regular price by a percentage",
      "Before taking payment, the register rechecks current shelf prices, wholesale steps, packs, and promotions. If product settings changed after scanning, it updates the total and asks the cashier to review and receive payment again instead of selling at stale pricing",
      "Park up to 20 bills per shift, but parked carts reserve no stock and lock no price; resume uses current stock and pricing",
      "Use the Deposits tab to take, add, settle, or close layaway for this branch; a full balance must use Settle so stock and documents complete atomically. For serial-tracked goods, scan the delivered items and their serials into the cart before settling",
      "A completed cash sale is added to expected drawer cash automatically and must never be entered again as cash-in. Use cash-in only for money from outside sales, such as owner-funded change or a transfer from another register. Every movement needs a reason, and cash out always needs a second approver's PIN",
      "Use Petty cash for ice, ingredients, or packaging: pay directly, or advance cash and later enter the actual cost. Change returns to the drawer and any shortfall leaves it automatically; every advance must be settled before shift close",
      "A one-person shop can choose ‘Sole owner · personal funds’. The account needs pos.expense.personal and must enter a receipt/evidence reference. It records a shop expense without taking cash from the drawer; reimbursing the owner later is still a separate cash-out with a second approver",
      "For recurring small purchases, an Administrator can fund the branch petty-cash wallet from owner cash or a business account with evidence, then choose ‘Shop petty cash’ when paying. The wallet balance and history update without touching the register drawer or requiring a second PIN",
      "Void a mis-rung bill only while its shift is open, with a reason and a second approver; use Return after the shift closes",
      "Use the X report mid-shift and Z report after close to reconcile expected cash, counted cash, and variance",
    ],
  },
  {
    title: "Locations / Stock Transfers / Stock Counts",
    desc: "Manage branch structure and warehouse operations across branches without overwriting sales made during a count",
    bullets: [
      "Locations is where the shop adds or edits branches that can receive stock, run POS, or receive transfers",
      "Orders shows the sale/reservation branch, POS register, and shift for counter bills, so branch sales and cross-branch returns can be traced without guessing from the receipt number",
      "Products shows stock as branch × size plus all-branch, in-transit, quarantined, and transfer-loss follow-up totals; adjustments and reorder points always name a branch",
      "A transfer has two steps: send from the source, then receive at the destination; in-transit goods belong to no branch. A source lot placed on quality hold after sending must have its restriction resolved before sellable receipt. A rejected receipt leaves the transfer in transit.",
      "Receiving separates sellable, damaged/quarantined, and missing units; discrepancies require a reason and note, damaged goods never become sellable stock, and missing goods stay visible outside company-held stock",
      "A count snapshots each line on first entry and Apply adds only the variance instead of replacing current stock. Retry opening a count with the same request key. inventory.count.apply can review counts; inventory.count is needed to open, edit, or cancel them.",
      "POS Mobile → Inventory → Search reads the paired branch by name, SKU or barcode with product.view permission. Quantities use base units; catalog variants remain searchable without branch stock. Repeat a search to refresh. Lot/expiry products transfer with FEFO lots but cannot be counted as totals. Correct destination lot discrepancies or conflicting expiry dates before receiving. Serial, bundle, recipe and non-stock products do not support aggregate transfers or counts.",
      "Warehouse staff with inventory.count can enter figures, while inventory.count.apply is required to accept the variance",
      "Start from Locations if the shop is still setting up branches, then use Stock Transfers and Stock Counts for day-to-day warehouse work",
    ],
  },
  {
    title: "Reports & Commission",
    desc: "Review historical KPIs, generate downloadable files, and inspect salesperson commission results",
    bullets: [
      "Reports includes date-range KPIs, daily sales, top products, inventory summary, and POS return / refund reporting",
      "The AI Report Generator creates Excel / CSV / PDF files and keeps a short download history",
      "If product costs are missing, profit reporting warns that the data is incomplete instead of pretending the cost is zero",
      "Commission shows rates, effective-dated rules, and clawbacks after returns",
    ],
  },
  {
    title: "Settings / Realtime Diagnostics / Billing",
    desc: "Configure shop information, sales channels, webhook/token connections, payment accounts, AI provider, realtime tests, and billing",
    bullets: [
      "Shop information stores the shop name, business type, business hours, contact details, country, currency, and shipping fees",
      "Payment accounts define the real bank / PromptPay destinations that AI and checkout are allowed to mention",
      "Channel settings are where staff paste tokens, inspect connection health, and fix webhook setup per platform",
      "Realtime Diagnostics is the safe place to test Inbox delivery without waiting for a real customer message",
      "BYOK / AI provider settings live here, but financial confirmations still require a human button press elsewhere",
      "Billing is where the shop reviews AI points, usage, the ledger, and shared-key or BYOK quota pressure",
    ],
  },
  {
    title: "AI Assistant / AI Quality",
    desc: "Ask back-office questions, prepare requests that staff confirm, and review how well AI is performing",
    bullets: [
      "Open AI Work Assistant from the floating button on any back-office page to ask about system capabilities, menu instructions, or live data your permissions allow",
      "The assistant uses current-page context for topics such as POS steps, reports, stock, customers, loyalty, and coupons, and only links to pages you can access",
      "Anything affecting money, stock, or deletion remains propose-only until a person presses Confirm",
      "AI Quality shows success / handoff / unresolved rates, sampled conversations, and top failing tools",
      "Open answer evidence for the exact question/reply pair and safe tool snapshots, or look up a non-sampled AI message ID. Complete capture is not proof of correctness. Private fields are omitted and channel delivery is not confirmed.",
      "Playground remains the controlled test space for AI/chat flows when a team has AI quality access",
    ],
  },
  {
    title: "Profile / Users / Permissions / Audit",
    desc: "Manage your own account settings, staff users, permissions visibility, and historical admin actions",
    bullets: [
      "Profile stores theme, language, polite particle, avatar, and the permissions visible to your own account",
      "Users lets a shop add or edit staff accounts when the role has that access. Managers can manage lower roles such as Sales, Warehouse and Cashier; an Administrator manages protected clinical Pharmacist accounts.",
      "Set a separate PIN in POS Devices for counter work. Adding a user does not automatically send an invitation or password. Reassign active work before deletion; open chats need another available staff member with Inbox view and reply access. Historical transactions may prevent deletion.",
      "Permissions gives the role-permission matrix for the current tenant when the account is allowed to see it",
      "Audit log helps investigate important actions such as money movement, stock changes, and approvals",
      "Getting Started is the onboarding checklist for new shops that still need to finish the first setup steps",
    ],
  },
  {
    title: "Revision History",
    desc: "View the snapshot taken before an edit, open the detail, and compare two versions of important records",
    bullets: [
      "Covers Products / Orders / Payment / Shipping",
      "Search by SKU, ID, status, reference, or tracking number",
      "Editor shows the logged-in user for new revisions, now that the system passes editor context",
    ],
  },
  {
    title: "Billing & Plan",
    desc: "Review the current plan, AI points, usage breakdown, and the ledger of what consumed quota this month",
    bullets: [
      "Track remaining points, used points, request count, provider calls, and estimated cost separately",
      "Platform master data uses one monthly AI point allowance. Orders remain unlimited; the catalogue cannot set an order cap. Billing counts disabled channel registrations toward capacity too.",
      "One logical request costs one point even across tool rounds or provider fallback; tokens are separate. The sidebar refreshes after use and checks background usage every 30 seconds.",
      "Free: 100 points/month; Pro: THB 990 for 1,000 points/month; Growth: THB 1,990 for 2,500 points/month; Business: THB 4,900 for 5,000 points/month; Enterprise Factory starts at THB 29,900 for 10,000 points/month. Reset on the first at 00:00 Thailand time, with no per-shop USD cap. BYOK is paid directly to the shop's provider.",
      "Cloud packages: Free 100 SKUs/2 users, Pro 5,000 SKUs/5 users, Growth 15,000 SKUs/15 users, Business 50,000 SKUs/40 users, Enterprise Factory 200,000 SKUs/150 users. All plans have unlimited orders. New-shop branch/POS-device/channel limits: Free 1/1/1, Pro 1/3/3, Growth 3/6/5, Business 5/10/10, Enterprise 10/50/20. Annual catalogue prices are THB 0/9,900/19,900/49,000/from 329,000. Count all registrations, including disabled rows; only additions are gated. Existing rows remain editable/reactivatable after downgrade. Enterprise requires workload assessment and an annual contract. Shops existing before migration 10.75 and Retail Local retain unlimited capacity in these three categories.",
      "Platform admins can review 30-day package conversion and AI attribution in Tenants, separating verified new signups from legacy baselines. Moving Free to Pro/Business is not payment evidence. Shared/BYOK and unpriced calls stay separate. Other operating costs and recurring billing are not included.",
      "Feature access: new shops need Pro for scheduled reports, which are sent only when the server delivers them (if Settings says it is not open yet, create the report yourself on the Reports page), and Business for new Retention analyses. Pre-rollout shops permanently retain both features, not unlimited product/user/AI quotas. Existing schedules and cases remain operational after downgrade; use Update existing cases only to reconcile Retention outcomes. Core operations and Retail Local are not gated. Digest viewing requires report.view; changing recipients/schedules or test sends requires report.email, including legacy shops. Existing cron deliveries continue unchanged.",
      "Point warnings appear at 80%, 90% and exhaustion. The AI bell retains Administrator/Manager history once per level per month. Reset is the 1st at 00:00 Thailand time. Retail Local shows key status and usage without AI points or subscriptions.",
      "New shared AI requests pause when points run out. Known and unknown USD costs remain reporting evidence and do not limit access. Only platform administrators can change plans or adjust points.",
      "When the shop relies on the shared key, Billing is where near-limit and exhausted usage becomes visible to staff",
      "Use the ledger to trace what AI usage the tenant actually spent points on in the current cycle",
      "When BYOK is enabled, compare Billing with Settings so the team knows which provider and model are active",
    ],
  },
  {
    title: "Architecture / Tenants / Report Schedule / Roles",
    desc: "Platform-admin menus for the overall system structure, multi-tenant administration, scheduled reporting, and global role definitions",
    bullets: [
      "Architecture is for viewing the platform-level system shape and dependencies rather than day-to-day shop work",
      "Tenants is where a platform team reviews or manages shops across the fleet instead of just the current shop",
      "Activating or suspending a shop and changing its plan in Tenants require a review and confirmation; a plan change is not payment evidence",
      "Report Schedule is used to define or review recurring report delivery jobs for multiple shops or central teams",
      "Roles manages the global system roles; ordinary shop users usually work with Permissions and Users instead",
      "This group is mainly for platform admins, implementers, or central operations rather than ordinary shop staff",
    ],
  },
  {
    title: "Files / Logs / Mail log / Support / Batch / Health / ENV / Dev / Playground",
    desc: "System-observability, support, and internal testing menus. This manual intentionally excludes Posts, as requested.",
    bullets: [
      "Files is for stored or uploaded assets, while Logs and Mail log help trace system events and email delivery history",
      "Support Tickets tracks reported issues and helps route them to the right team",
      "Batch & Cron is for background and scheduled jobs, while System Health is the read-only operational status page",
      "Platform admins can open the account menu (⋮) and choose About BMS POS+ to view and copy the web build ID. On mobile, open the sidebar first.",
      "ENV and Dev Console are internal debugging/configuration surfaces and should be used by people who understand the operational impact",
      "Fake data and Playground are for safe demos, experiments, and controlled testing when the account has access",
    ],
  },
];

const ONBOARDING_CARDS_EN: OnboardingCard[] = [
  {
    title: "The first 30 minutes for a new shop",
    desc: "For an owner or admin setting up a shop for the first time and trying to get the team usable quickly",
    steps: [
      "Open Getting Started and clear the basic setup checklist first",
      "Use starter categories to copy editable suggestions for the selected shop type; applying again does not duplicate or overwrite them",
      "Go to Settings to fill in the shop name, hours, payment accounts, shipping fees, webhook/token setup, and AI provider",
      "Go to Products and create the first sellable product set with prices and stock",
      "If the shop will sell at the counter, open POS Devices and POS Readiness before the first live sale",
      "Finish at Dashboard to confirm low-stock signals, channel health, and urgent work are already showing up",
    ],
    href: ROUTES.gettingStarted,
    ctaLabel: "Open Getting Started",
  },
  {
    title: "The first day for a chat/order staff member",
    desc: "For a teammate who needs to reply to customers, share products, issue coupons, and follow orders through the day",
    steps: [
      "Start in Inbox to understand new chats, badges, and Customer 360",
      "Learn Mentions and Restock subscriptions so handoffs and back-in-stock work do not get missed",
      "Practice sharing products and coupons through the draft before sending for real",
      "Follow work through Orders, Payment, and Shipping as one continuous flow",
      "If you cannot find a customer or order quickly, use Customers and the page-level search boxes instead of scanning manually",
    ],
    href: ROUTES.inbox,
    ctaLabel: "Open Inbox",
  },
  {
    title: "The first day for a POS staff member",
    desc: "For a cashier or counter team member who needs to open a shift, take payment, manage the drawer, and close properly",
    steps: [
      "Check POS Devices so the register is paired, the PIN works, and the branch assignment is correct",
      "Open POS Readiness to catch blockers such as tax setup, stock readiness, or pending refunds",
      "Run one sample bill end to end: scan/search -> take payment -> print/send receipt",
      "Understand the difference between Void, Return, Refund settlement, and Cash movement before serving real customers",
      "Before the shift ends, review the X/Z report and clear pending items, especially any non-cash refund still waiting for settlement",
    ],
    href: ROUTES.posDevices,
    ctaLabel: "Open POS Devices",
  },
  {
    title: "When you need to investigate or explain what happened",
    desc: "Use this when the system seems off, a page behaves unexpectedly, or you need to trace who changed something",
    steps: [
      "Open Realtime Diagnostics when you need to prove that Inbox realtime or a test message is arriving",
      "Open Audit log for important actions related to money, stock, approvals, or manual actions",
      "Open Revision History when you need a before/after diff of important records",
      "Open Permissions or Users if a button is missing and you suspect an access issue",
      "Open AI Quality when the problem is about AI answers, tool failures, or handoff rates",
    ],
    href: ROUTES.realtimeDiagnostics,
    ctaLabel: "Open Realtime Diagnostics",
  },
];

const SIDEBAR_MAP_GROUPS_EN: SidebarMapGroup[] = [
  {
    title: "Top rows (above every group)",
    items: [
      { label: "Dashboard", href: ROUTES.dashboard, note: "Today's overview, urgent work, low stock, channel health, and suggested next actions" },
      { label: "Inbox", href: ROUTES.inbox, note: "The main chat workspace, Customer 360, and the usual start of day-to-day sales work" },
      { label: "Mentions", href: ROUTES.mentions, note: "Messages or cases another teammate mentioned you on so follow-up does not get lost" },
      { label: "Pharmacy Intake Queue", href: ROUTES.pharmacyQueue, note: "The live queue of pharmacy cases that need follow-up or a licensed human decision" },
    ],
  },
  {
    title: "Sales",
    items: [
      { label: "Outpatient clinic (pilot)", href: ROUTES.clinic, note: "Synthetic data only: registration, appointments, signed records and restricted charges require separate clinic access" },
      { label: "Operations & Quality", href: ROUTES.operations, note: "Branch checklist templates, scheduled work, evidence and corrective actions" },
      { label: "Orders", href: ROUTES.orders, note: "Track orders from PENDING through completion" },
      { label: "Return requests", href: ROUTES.returnRequests, note: "Review the request and evidence before processing the actual POS/OMS return" },
      { label: "Quotations", href: ROUTES.quotations, note: "Draft without reserving stock, get approval from a second staff member, record sending and acceptance, then convert with a fresh stock check; prices include VAT, freight must be known, and delivery needs a site address before approval; branch pickup uses a separate handover" },
      { label: "Shipping", href: ROUTES.shipment, note: "Create shipments, save tracking, sync carriers, and close delivery work" },
      { label: "POS shift overview", href: ROUTES.posShifts, note: "Open and closed shifts, sales per shift, drawer cash and counting variance" },
      { label: "Kitchen Board", href: ROUTES.kitchen, note: "Kitchen tickets grouped by table, round and station with per-station timings" },
      { label: "Floor Plan", href: ROUTES.restaurantFloor, note: "Manage each restaurant branch's areas, tables, shapes and positions" },
      { label: "Counter pickup Kiosk (pilot)", href: ROUTES.retailKiosk, note: "Food and beverage branches register a device, issue a URL and opt products in; staff review requests and sell through POS" },
      { label: "Delivery Platforms", href: ROUTES.deliveryPlatforms, note: "Configure providers and mappings, review incidents/timelines, and reconcile settlements; finance-only roles see Analytics/Finance; open a dispute to attach evidence images; retry and dispute changes require confirmation" },
      { label: "Board Game Tables", href: ROUTES.boardGame, note: "Open tables, track time, manage alerts and game loans, then collect the server-calculated charge in POS" },
      { label: "Cashier Manual", href: ROUTES.posManual, note: "Counter procedures: open a shift, sell, return, park a bill and close out" },
    ],
  },
  {
    title: "Products & stock",
    items: [
      { label: "Products", href: ROUTES.products, note: "Products, price, stock, images, import, and sellable catalog data" },
      { label: "Product specifications", href: ROUTES.productSpecs, note: "Record dimensions, weight, grade, standards and use limits from a source document; a second staff member approves before customer AI can use them" },
      { label: "Weighed prices", href: ROUTES.weightedPrices, note: "Publish a VAT-inclusive price per kilogram for gram-counted products using prefix-22 scale labels. The server rechecks the label at settlement." },
      { label: "Stock Models", href: ROUTES.stockModels, note: "How each product leaves the shelf (direct, recipe, weighed, non-stock) plus shop capabilities" },
      { label: "Recipe & food cost guide", href: "/learn/recipe-food-cost", note: "Enter yield and Q-Factor, read food cost % and price from a target, with screens and one plate worked through in full." },
      { label: "Buffet Costing", href: ROUTES.buffet, note: "Set packages and head prices, plan cost, open service rounds, issue ingredients to the round once, log refill/leftover/waste, then compare plan with actual — selling heads never deducts ingredients again, and cost without evidence is shown as unknown" },
      { label: "Restaurant / café planning", href: ROUTES.restaurantPlanning, note: "Save multiple opening scenarios, server cash projections, break-even/payback/seat capacity and an actual-sales baseline per branch, separately from actual books; review the workbook and server Price Plan output" },
      { label: "Restaurant / café forms", href: ROUTES.restaurantTemplates, note: "65 forms in 9 categories — what BMS already runs opens the live page; the rest download as Excel (with formulas) or PDF. Blank forms, not records" },
      { label: "Product packs", href: ROUTES.productPacks, note: "Extra selling units and alternate barcodes such as packs" },
      { label: "Product labels", href: ROUTES.productLabels, note: "Barcode sticker printing from product and pack data already configured" },
      { label: "Purchase (PO)", href: ROUTES.purchase, note: "Create POs, map supplier SKUs, and receive goods" },
      { label: "Fish dock", href: ROUTES.fishIntake, note: "Receive actual weighed fish, import history without stock, and record a physical opening count" },
      { label: "Fish dock owner view", href: ROUTES.fishOwner, note: "Choose a day to compare live receipt weights, recount ready/cold-room placement after lot changes, create a delivery plan and link each real order. Shipped grams, pending payments and AR are separate. Lot gross profit uses actual inventory COGS; shared-cost profit is a revenue-share estimate available only when monthly evidence is complete." },
      { label: "Stock Transfers", href: ROUTES.stockTransfers, note: "Two-step transfer. Create requires both branches; send/cancel the source; receive the destination. For an unknown result, use Check original request. Recovery survives reloading the same tab; do not create a replacement in another tab or device." },
      { label: "Branch Requisitions", href: ROUTES.branchRequisitions, note: "Draft → submit → review queue → quantity approval with line reasons → transfer draft or linked PO. Filter by need-by date/priority, expand demand by branch and open exact linked documents. History shows sending, receipt and discrepancies; the summary reports fill rates and measured lead times. Recent notifications refresh every minute with best-effort post-commit delivery. Requests do not move stock and PO receipts do not prove branch delivery. Refresh to check progress." },
      { label: "Stock Counts", href: ROUTES.stockCounts, note: "Snapshot-based counting applies only the variance. After an uncertain send, inspect the count before changing and resubmitting the request." },
      { label: "Opening stock", href: ROUTES.openingStock, note: "Enter what the shop really has on its first day, once per branch and variant. The menu follows \"What this shop uses\"; to enforce server-side module access, an Administrator must separately confirm Stock Core in the \"Module access\" card." },
      { label: "Wastage", href: ROUTES.wastage, note: "Write off damaged or expired stock with a reason, consuming expired lots first" },
    ],
  },
  {
    title: "Customers & marketing",
    items: [
      { label: "Customers", href: ROUTES.customers, note: "CRM data, addresses, purchase history, and duplicate cleanup" },
      { label: "Restock subscriptions", href: ROUTES.restock, note: "The queue of customers who opted in for back-in-stock alerts" },
      { label: "Members & Points", href: ROUTES.loyalty, note: "Membership tiers, point rules, ledgers, and manual adjustments" },
      { label: "Coupons", href: ROUTES.coupons, note: "Master coupon setup and real redemption visibility" },
      { label: "Promotions", href: ROUTES.promotions, note: "Buy-X-get-Y, N-for-a-price, or buy A get B with different SKUs: select both variants and quantities. Cross-SKU gifts are for plain stocked Retail POS items, must be added to the basket, exclude named packs and cannot overlap another product promotion. Return gifts losing eligibility with A. Cross-branch returns within the same shop require a distinct approver and restock the receiving branch." },
      { label: "Follow-up Rules", href: ROUTES.followupRules, note: "Define when the system should create automatic follow-up work" },
      { label: "Follow-up Queue", href: ROUTES.followupQueue, note: "The generated follow-up work queue for staff to accept, contact, or close" },
      { label: "Retention campaigns", href: ROUTES.retentionCampaigns, note: "Filter by RFM/tier and reference existing coupons/promotions as plan data; send through LINE only when LINE is planned and consent, holdout and exact message are reviewed" },
    ],
  },
  {
    title: "Finance & reports",
    items: [
      { label: "Payment", href: ROUTES.payment, note: "Review slips, confirm/reject payments, and handle refunds when allowed" },
      { label: "Tax & accounting guide", href: "/learn/tax-accounting", note: "Review exceptions, choose the period and branch, export reports, and hand files to an accountant, with file and permission limits." },
      { label: "Receivables", href: ROUTES.receivables, note: "Customer balances, ageing, an internal ledger-backed statement, and counter collections. The statement sends nothing to the customer." },
      { label: "Sales tax", href: ROUTES.taxDocuments, note: "Monthly tax invoices, the sales tax report for PP.30, and checks before sending to the accountant. All establishments adds our shop's seller head-office/branch columns to print and exports, separately from the customer's branch. Pages/sheets and totals remain per establishment; selecting one branch keeps the compact form." },
      { label: "Expenses & input VAT", href: ROUTES.expenses, note: "Record expense evidence, input VAT and withholding tax; voiding preserves history. All establishments adds our shop's buyer head-office/branch columns to print and exports, separately from the supplier's branch. Pages/sheets and totals remain per establishment; selecting one branch keeps the compact form." },
      { label: "Bank reconciliation", href: ROUTES.bankReconciliation, note: "Import private CSV/Excel statements, review deterministic suggestions, and require an authorized person to confirm every link. It never changes sales, expenses, tax, or receivables; month close requires no unresolved entries." },
      { label: "Commission", href: ROUTES.commission, note: "Commission rules, results, and clawbacks after returns" },
      { label: "Payroll & OT", href: ROUTES.payroll, note: "Approved wage rules, daily/monthly rates, time confirmed by someone else, and gross pay runs (no tax or social-security deductions) — grant payroll.* per role" },
      { label: "Reports", href: ROUTES.reports, note: "Historical KPIs, sales/inventory reporting, and AI Report Generator" },
    ],
  },
  {
    title: "Shop-specific work (by shop type)",
    items: [
      { label: "Pharmacy Intake Lab", href: ROUTES.pharmacyIntakeLab, note: "Practice or enter intake cases and see what data or escalation is needed" },
      { label: "Pharmacy Protocols", href: ROUTES.pharmacyProtocols, note: "The screening rules and question sets behind the pharmacy flow" },
      { label: "Pharmacist Guidance", href: ROUTES.pharmacyGuidance, note: "What the AI tells customers about questions a pharmacist must decide; customers only see approved text" },
      { label: "Pharmacist Licenses", href: ROUTES.pharmacistLicenses, note: "Licensed-pharmacist records for shops using the pharmacy workflow" },
      { label: "Pharmacist Manual", href: ROUTES.pharmacyManual, note: "Pharmacy queue procedure and dispensing approval" },
    ],
  },
  {
    title: "Settings & administration",
    items: [
      { label: "Getting started", href: ROUTES.gettingStarted, note: "First-run setup checklist, ordered by the shop type you picked" },
      { label: "Settings", href: ROUTES.settings, note: "Shop info, payment accounts, channel token/webhook setup, AI provider, shipping defaults, and more" },
      { label: "Locations", href: ROUTES.locations, note: "Branches/warehouses used by POS and inventory operations" },
      { label: "POS Devices", href: ROUTES.posDevices, note: "Registers, pairing tokens, branch assignment, and cashier PINs" },
      { label: "POS Readiness", href: ROUTES.posReadiness, note: "Readiness blockers before the counter opens, including tax, stock, and pending refund issues" },
      { label: "Users", href: ROUTES.users, note: "Add or edit staff accounts within your permission scope" },
      { label: "Permissions", href: ROUTES.permissions, note: "The role-permission matrix for the current tenant" },
      { label: "Revision History", href: ROUTES.revisions, note: "See and compare record revisions over time" },
      { label: "Audit log", href: ROUTES.audit, note: "Search business and security events by actor, date, or target; older entries may lack a verified user ID" },
      { label: "Billing & Plan", href: ROUTES.billing, note: "AI points, usage, ledger, and current plan/quota visibility" },
      { label: "AI request history", href: ROUTES.aiHistory, note: "Administrator review of redacted requests, answers, tool outcomes, points and recorded cost" },
      { label: "This installation’s license", href: ROUTES.localLicense, note: "Retail Local only: see Unregistered / Trial / Licensed and enter an Activation Code after setup. Registration requires management permission and confirmation. Installation does not start a trial. Offline status retains the last confirmed result and never blocks the shop. Listen: activation and Listen: backup / restore open the shared diagram guide with Thai audio and English captions. Pause/resume or download the narration; backup warnings open the USB/NAS chapter directly." },
      { label: "AI Quality", href: ROUTES.aiQuality, note: "Success/handoff/unresolved rates, sampled conversations, and tool failures" },
      { label: "Playground", href: ROUTES.playground, note: "Controlled testing space for flows and behavior" },
      { label: "Support Diagnostics", href: ROUTES.supportDiagnostics, note: "Export or consent to send activity, error, and audit diagnostics to Support; search POS connection history by time, code and correlation ID under POS Devices" },
      { label: "Realtime Diagnostics", href: ROUTES.realtimeDiagnostics, note: "Test Inbox realtime and create safe test messages" },
      { label: "AI Assistant", href: ROUTES.assistant, note: "Ask for reports, stock, customer answers, or AI-prepared actions that still need human confirmation" },
      { label: "User manual", href: ROUTES.manual, note: "This manual, pinned at the bottom of the sidebar" },
    ],
  },
  {
    title: "Platform workspace (platform admin only)",
    items: [
      { label: "Tenants", href: ROUTES.tenants, note: "Review or manage shops across the platform fleet" },
      { label: "Master Data", href: ROUTES.masterData, note: "Manage shared banks, standard units, Thai addresses, and barcode candidates with provenance and revision history" },
      { label: "Retail Local Licenses", href: ROUTES.retailLocalLicenses, note: "Issue trials or convert to Paid. The Leads tab filters status and records notes/follow-up dates. For a replacement awaiting review, open Details → Transfer to this installation, select the active source Installation ID and confirm. Installation reviews show the confirming actor. This does not move data; verify the restore separately. The local License page explains USB/NAS backup setup; warnings appear only in the admin area." },
      { label: "Retail Local Downloads", href: ROUTES.retailLocalReleases, note: "Upload, checksum, and publish installers by OS/package. The filename must contain POS, Server, or Server-POS matching the selected package type. Hidden releases are omitted by default; turn on Show hidden releases to inspect or purge their files. Server and Server + POS setup need no Activation Code; register afterwards. Windows Server-only users can open Admin from Finish or the BMS POS+ Retail Local Admin shortcut" },
      { label: "Managed Runtime Releases", href: ROUTES.retailLocalRuntimeReleases, note: "Publish a complete pre-signed manifest/component set after signature and checksum verification; delete one version/target and all its files after confirmation" },
      { label: "Installer error reports", href: ROUTES.installerReports, note: "Review consented reports, filter OS/installer versions, inspect evidence and record findings; platform administrators only" },
      { label: "Report Schedule", href: ROUTES.reportSchedule, note: "Recurring report delivery configuration and review" },
      { label: "Roles", href: ROUTES.roles, note: "Global role definitions used by the wider system" },
      { label: "Support Tickets", href: ROUTES.supportTickets, note: "Issue and support-ticket tracking" },
      { label: "Posts", href: ROUTES.posts, note: "Platform-level content; create and edit live under this entry" },
      { label: "Files", href: ROUTES.files, note: "Stored assets and uploaded files used around the system" },
      { label: "Architecture", href: ROUTES.architecture, note: "The platform-level architecture and system-shape view" },
      { label: "Logs", href: ROUTES.logs, note: "Operational logs and system event history" },
      { label: "Mail log", href: ROUTES.mailLog, note: "Email delivery history and failure tracing" },
      { label: "Batch & Cron", href: ROUTES.operationsSchedule, note: "Background jobs and scheduled task visibility" },
      { label: "Delivery Partner API", href: ROUTES.deliveryProviderSettings, note: "Configure platform-level provider contracts and credentials separately from each shop's integration" },
      { label: "Social Login", href: ROUTES.authSettings, note: "Enable or disable Google and Facebook per authentication surface; providers become available only when credentials are ready" },
      { label: "App download links", href: ROUTES.appDownloads, note: "Set homepage Android and App Store links; blank links keep visitors on the same page" },
      { label: "System Health", href: ROUTES.systemHealth, note: "Read-only operational health overview" },
      { label: "Video storyboard", href: ROUTES.videoGuide, note: "Pick a clip to see its demo shop prep, scene sketches and Thai script. Ticks stay in the browser that made them." },
      { label: "UI journey reviews", href: ROUTES.uiJourneys, note: "Platform admins inspect published reviews, evidence and unverified gaps. The viewer is read-only; publishing and revocation are separate actions after inspecting every image." },
      { label: "ENV", href: ROUTES.env, note: "Environment and configuration visibility for operators" },
      { label: "Dev Console", href: ROUTES.devSqlConsole, note: "Internal debug/query tooling for qualified operators" },
      { label: "Fake data", href: ROUTES.fakeData, note: "Choose a package for new test shops; product/user/POS counts fit its quota. Existing shops keep their package and additions are quota-checked, including owners and recipe ingredients." },
    ],
  },
];

const HELP_ROWS_EN: HelpRow[] = SYSTEM_FAQ.map((faq) => ({ title: faq.question.en, answer: faq.answer.en }));

const LIMIT_GROUPS_EN: LimitGroup[] = SYSTEM_LIMITS.map((group) => ({ title: group.title.en, items: [...group.items.en] }));

const LINK_STEPS_EN: LinkStep[] = [
  {
    title: "Set up a new shop with a checklist",
    description: <>Sign up at /shop-signup and verify your email first. The signup owner is the shop Administrator and can manage settings and staff access. Then open <Link href={ROUTES.gettingStarted}>Getting Started</Link> to walk through shop setup, channels, products, and any onboarding steps that are still incomplete.</>,
  },
  {
    title: "See today's overview and suggested actions",
    description: <>Open <Link href={ROUTES.dashboard}>Dashboard</Link> to review today's KPIs, urgent work, low stock, channel health, and the actions the system recommends next.</>,
  },
  {
    title: "Start replying to customers",
    description: <>Open {L.inbox} to see new chats and Customer 360</>,
  },
  {
    title: "Add products / edit product images",
    description: (
      <>
        Open {L.products} and add products, multiple images, prices, and stock · to adjust stock, expand the product row
        and use the per-size shortcuts or the bulk adjustment
      </>
    ),
  },
  {
    title: "Import products in bulk with CSV/XLSX",
    description: (
      <>
        In {L.products} press Import · download the template and fill it in following the column headers (SKU / product
        name / price are required). The optional VAT category is V, N or UNKNOWN; have an accountant review it, and leave it blank to preserve an existing value · inspect preview errors before confirming · new items are Draft, and images and opening stock are not imported · each
        import is limited to 500 rows
      </>
    ),
  },
  {
    title: "Receive goods into the warehouse",
    description: <>Open {L.purchase}, choose a supplier, and map its SKU to the shop SKU + size on the first PO. The system reuses that mapping and latest unit cost next time, while receiving and inventory always remain authoritative on the shop SKU. Receive goods there, or select that PO in the POS Receive tab to scan a draft and confirm it into the register's branch</>,
  },
  {
    title: "Follow an order / payment / shipment",
    description: (
      <>
        Use {L.orders}, {L.payment}, and {L.shipment} as one continuous flow
      </>
    ),
  },
  {
    title: "Manage customers, members, points, and coupons",
    description: <>Open <Link href={ROUTES.customers}>Customers</Link>, <Link href={ROUTES.loyalty}>Loyalty</Link>, and <Link href={ROUTES.coupons}>Coupons</Link> to manage CRM data, coupon wallets, member tiers, point ledgers, and customer entitlements.</>,
  },
  {
    title: "Work from follow-up and restock queues",
    description: <>Open <Link href={ROUTES.followupRules}>Follow-up Rules</Link>, <Link href={ROUTES.followupQueue}>Follow-up Queue</Link>, and <Link href={ROUTES.restock}>Restock subscriptions</Link> so the system can create follow-up work and the team can close it from one queue.</>,
  },
  {
    title: "Run the pharmacy screening workflow",
    description: <>Open <Link href={ROUTES.pharmacyIntakeLab}>Pharmacy Intake Lab</Link> to practice or enter a case, use <Link href={ROUTES.pharmacyQueue}>Pharmacy Intake Queue</Link> for live work, and maintain the rules in <Link href={ROUTES.pharmacyProtocols}>Pharmacy Protocols</Link>.</>,
  },
  {
    title: "Set up branches, transfers, and stock counts",
    description: <>Open <Link href={ROUTES.locations}>Locations</Link>, <Link href={ROUTES.stockTransfers}>Stock Transfers</Link>, and <Link href={ROUTES.stockCounts}>Stock Counts</Link> when the shop works across more than one branch or needs a shelf-count workflow. Pickup-queue branches can set a prefix, first number for a new day, preparing visibility, spotlight, auto-hide, board message, and AI Studio/fallback announcement policy; changing these settings never renames an issued queue.</>,
  },
  {
    title: "Connect your real sales channels",
    description: (
      <>
        Go to {L.settings} to paste tokens and set up webhooks · Facebook Messenger requires a Page Access Token,
        App Secret, Page ID, and a random Verify Token distinct from the App Secret; test it to prove the Page ID binding ·
        subscribe to messages, messaging_postbacks, message_echoes, message_deliveries, and message_reads, and request
        Business Asset User Profile Access for customer names/photos · after activation, BMS POS+ gradually backfills existing
        profiles and records Business Suite echoes plus delivered/read status without invoking AI ·
        to test Inbox realtime, open {L.realtimeDiagnostics} and press Create Msg · a live LINE OA syncs the display name and picture from the LINE
        profile cache after any message type and backfills up to 20 stale profiles every 15 minutes
        · Publish the Page greeting/Get Started/ice breakers from the BMS POS+ Messenger card; Send message ads still use the connected shop Page and their ad-specific templates remain in Meta Ads Manager
        · Shop Pages use commerce AI; BMS POS+'s own sales Page requires the platform operator to designate its Page and sales tenant
      </>
    ),
  },
  {
    title: "Use your own AI key (BYOK)",
    description: (
      <>
        In {L.settings} choose Anthropic or DeepSeek and enter your shop's own API key/model. You must re-enter the key
        whenever you change provider; slip OCR still uses the platform's shared provider, and payment confirmation still
        requires a person to press Confirm
      </>
    ),
  },
  {
    title: "Name your shop and fill in the shop details (so the AI can answer customers)",
    description: (
      <>
        In the <b>Shop information</b> card on {L.settings} you can edit the <b>shop name</b> yourself (Administrator ·
        the slug is part of the public shop URL and cannot be changed) and fill in the{" "}
        <b>business type</b>, opening hours, address, email/website, logo, customer-display welcome background, receiving accounts (bank/PromptPay), and shipping
        fees. If no receiving account is filled in, the AI will not suggest payment channels to customers. Country and
        currency matter too — the AI uses all of this to answer questions such as “what is the shop called / what are
        your hours”, “which account do I transfer to”, and “how much is shipping”, and it tailors its examples and
        follow-up questions to your business type using real data rather than guessing · the <b>/shop-signup</b> page
        has an optional <b>shop archetype</b> that prioritizes suitable product templates, stock capabilities, navigation, sample data, and starter tips while keeping existing or manually enabled capabilities visible,
        and highlights the
        <b> restock subscriptions</b> flow for shops that regularly lose sales to stock-outs. The shop name
        and profile save together, and the archetype locks after the first real order. Use <b>Open my shop</b> at the top
        of Settings to open your /shop/{"{slug}"} page in a new tab.
      </>
    ),
  },
  {
    title: "See the shop overview",
    description: (
      <>
        Open {L.dashboard} or {L.reports}
        to see sales, stock, outstanding work, and the <b>AI health</b> card · if you need an actual file, use the
        <b> AI Report Generator</b> card on the Reports page to produce Excel / CSV / PDF exports of sales, inventory,
        or gross profit (estimated), and re-download them later from the report history. Net sales attribute refunds to
        the date money was actually returned; a profit report with missing product costs says the data is incomplete
        instead of assuming zero cost, and a new shop with too little history receives no confident purchase forecast.
        With report.view, ask the staff assistant about equal-length sales comparisons, busy hours, aggregate repeat customers, and top-selling products currently low on stock. Answers include the period, time zone, branch scope, and source report link; low stock does not establish lost sales. Inventory intelligence is branch-scoped, keeps unallocated demand/supply separate, shows integrity signals, and reports accuracy only after snapshots mature · to review individual answers,
        open {L.aiQuality} for success/handoff/unresolved rates, failure cases, and sampled conversations, with personal
        data masked automatically on the review screen
      </>
    ),
  },
  {
    title: "Review commission, reports, and AI points",
    description: <>Open <Link href={ROUTES.reports}>Reports</Link>, <Link href={ROUTES.commission}>Commission</Link>, and <Link href={ROUTES.billing}>Billing</Link> to download reports, inspect commission rules/results, and review AI usage plus the billing ledger.</>,
  },
  {
    title: "Manage your own account and shop users",
    description: <>Open <Link href={ROUTES.profile}>Profile</Link> to set theme, language, and polite particle, then open <Link href={ROUTES.users}>Users</Link> when you need to add or edit staff accounts within your permission scope.</>,
  },
  {
    title: "Ask or instruct the AI",
    description: (
      <>
        Open <Link href={ROUTES.assistant}>AI Assistant</Link> to ask about reports, stock, or orders in plain language,
        or type an export request such as "export sales to Excel" — anything that touches money or stock always requires
        you to press Confirm first
      </>
    ),
  },
];

const EN: ManualContent = {
  heroTag: "A practical, hands-on manual",
  heroTitle: "📘 BMS POS+ user manual",
  heroLead:
    "Reworked from the old long-form document into a manual that gets you working quickly, makes menus easy to find, and is easier to teach a new team with.",
  heroAlertMessage: "Customer messages → Inbox → Orders → Payment → Shipping → Dashboard",
  heroAlertDesc: "Read the manual along the real workflow — you do not have to read every section top to bottom first.",
  heroCtaQuickstart: "Get started in 3 minutes",
  heroCtaWorkflow: "See the whole workflow",
  heroCtaMenus: "Browse the manual by menu",
  downloadLabel: "Download manual (.md)",
  heroTags: [
    "Inbox",
    "Products",
    "Orders",
    "Purchase",
    "Payment",
    "Shipping",
    "Customers",
    "Reports",
    "AI Assistant",
  ],
  searchPlaceholder: "Search the manual: returns, POS, coupon, shipping",
  searchHelp: "Type what you need, then jump straight to the matching section.",
  searchResultsLabel: "Manual search results",
  searchNoResults: "No match yet. Try a shorter phrase or a different keyword.",
  searchOpenSection: "Open this section",
  anchors: {
    hero: "Quick start",
    onboarding: "First-day onboarding",
    quickstart: "Quick start by role",
    workflow: "The whole workflow",
    archetypes: "Examples by shop type",
    coupons: "Coupon guide",
    pos: "Complete POS guide",
    menus: "Guide by menu",
    sidebarMap: "Sidebar menu map",
    faq: "Frequently asked questions",
    limits: "Known limits",
    links: "Links to frequently used pages",
  },
  onboardingTitle: "🪜 First-day onboarding",
  onboardingSubtitle: "Use this section to train a new teammate with real first-day tasks instead of making them read everything first.",
  onboardingCards: ONBOARDING_CARDS_EN,
  quickstartTitle: "⚡ Quick start by role",
  quickstartSubtitle: "Pick what you are doing right now so the manual takes you to the right page as fast as possible.",
  personaButtons: {
    owner: "Shop owner",
    staff: "Front-of-house staff",
    ops: "System admin",
  },
  personaCards: {
    owner: {
      title: "Where should a shop owner start?",
      subtitle: "For your first day on the system, or setting up a new shop",
      items: [
        "Add products with images, prices, and stock per size",
        "Simulate an order in the Playground to see the real flow",
        "Connect your live sales channels on the Settings page",
        "Open Dashboard for the shop overview and alerts, and expand a discount code to see who used it on which order",
      ],
      ctaLabel: "Start with Products",
    },
    staff: {
      title: "What do front-of-house staff use most?",
      subtitle: "For people answering chats, taking orders, and following up on daily work",
      items: [
        "Open Inbox to see new chats and the customers who need a reply first",
        "Use Customer 360 to see customer history without switching pages",
        "Preview recent orders inside Inbox first, and open the full Orders page in a new tab only when you need to dig deeper",
        "Share products and coupons from the composer, reviewing the draft message before you send it",
        "To send a report file to your manager or keep a copy, use the AI Report Generator on the Reports page to produce Excel/CSV/PDF",
        "Open Restock notifications to follow up on items customers opted in for, review the message, and resend when delivery fails",
        "Create orders and issue invoices from Quick Actions, subject to your account's permissions",
        "Work through Orders / Payment / Shipping as one continuous set",
        "Use the search box on each page to find an order, payment, or tracking number faster",
      ],
      ctaLabel: "Go to Inbox",
    },
    ops: {
      title: "What should a system admin keep an eye on?",
      subtitle: "For people managing user permissions, channel connections, and tenants",
    items: [
        "Set Roles / Permissions to match each job",
        "Check Channel Health and webhook status",
        "Review billing, package, usage, the AI point summary / ledger, and tenant settings",
        "Use Tenants, Report Schedule, Logs, System Health, and ENV when operating across multiple shops or investigating system-wide issues",
        "Use Dev Console, Fake data, or Playground only for controlled internal testing and debugging",
      ],
      ctaLabel: "Go to Settings",
    },
  },
  workflowTitle: "🧭 The whole workflow",
  workflowSubtitle: "If you are not sure what comes first, step through this flow one stage at a time.",
  flowButtons: {
    products: "Add products",
    orders: "Take orders",
    payment: "Confirm payment",
    shipping: "Ship and close out",
  },
  flowCards: {
    products: {
      title: "1) Get products ready to sell",
      path: "Products → add product → multiple images → price → stock per size",
      summary:
        "Start by getting your products in place. The first image is the cover, and the rest form the product gallery.",
      checks: [
        "Fill in SKU / barcode / price completely",
        "Upload several product images",
        "With a lot of products, use the Import button to upload a CSV/XLSX — download the template first, fill it in following the column headers, then review the preview (create / update / skip) before confirming (no images in the file, maximum 500 rows per import)",
        "Expand a product row to see stock per size, then use the quick adjust / manual entry / bulk adjust buttons",
        "If AI synonym discovery is available, map search terms customers could not find to a SKU and approve it — the system then adds it as a product keyword",
        "Set stock and a reorder point per size",
        "If the goods have not arrived yet, you can receive them later through Purchase",
      ],
      tags: ["Products", "CSV/XLSX import", "Gallery", "Stock", "Category", "AI Synonym"],
    },
    orders: {
      title: "2) Take chats and create orders",
      path: "Inbox → Customer 360 → Quick Actions → Orders",
      summary:
        "When a chat arrives, review the customer details, create an order or print an invoice from Customer 360, then follow the status in Orders.",
      checks: [
        "Check new chats in Inbox first",
        "Use Customer 360 to see the customer's history and details",
        "Press Product in the composer and choose text + link or text + image + link — the system puts it into the draft message rather than sending immediately",
        "Press Coupon to pick an active code. The system inserts the coupon message into the draft, and when you actually send it the coupon is added to the customer's wallet automatically, together with a wallet link",
        "If a customer asks about coupons or types a code that genuinely exists in their wallet, the backend validates the entitlement before the AI replies — but a coupon is never marked as used from free-form text",
        "Press Open order for a quick look inside Inbox, and use Open full Orders page when you need to continue in a new tab",
        "Press Create order and choose product / size / quantity — the system uses current prices and reserves stock immediately",
        "If the chat contains a recent coupon, the order form may pre-fill the code as a suggestion, and the backend re-checks the real conditions",
        "If an order uses a coupon, Inbox / Customer 360 / Orders show the item subtotal → the discount with its coupon code → the net total",
        "After an order is created from chat, the system reuses the existing name, phone, and shipping address from CRM if they are complete; if something is missing it asks the customer only for the first missing item, so they never re-enter what you already have",
        "When the AI creates an order successfully, the system always sends the customer a Checkout link for that real order, so they can review existing details, fill in only what is missing, and attach a payment slip",
        "Lazada / Shopee take delivery and payment details from Seller Center, so the system does not ask for them again in chat",
        "If the customer does not pay or cancels before the sale completes, the system returns the coupon quota when the order is cancelled or auto-released; rejecting a slip alone leaves the order open for a new one",
        "Press Issue invoice to pick an existing order and print the document (the document does not change payment status)",
        "Open Orders to follow the PENDING / PAID / PACKING status",
        "Search by order, customer, or channel using the search box at the top",
      ],
      tags: ["Inbox", "Orders", "Customer 360", "Search"],
    },
    payment: {
      title: "3) Confirm payment",
      path: "Payment → review the slip → Confirm / Reject / Refund",
      summary:
        "The Payment page is where all money statuses are tracked. AI can help review slips, but a person still has to confirm.",
      checks: [
        "Search by payment id / order id / slip reference",
        "The AI only shows bank/PromptPay accounts that are actually filled in and usable in Settings; if nothing is set up, it will not offer payment channels on the shop's behalf",
        "Customers who send a slip from Checkout only reach the awaiting-review state; sending again while a payment is PENDING/CONFIRMED does not create a duplicate",
        "AI slip review is advisory only; if the primary OCR fails, the system may try the fallback before handing it to a person",
        "Once confirmed, the order becomes PAID",
        "Refund is only available while the record is in a refundable state",
      ],
      tags: ["Payment", "Slip", "Confirm", "Refund"],
    },
    shipping: {
      title: "4) Ship and close out",
      path: "Shipping → Tracking → DELIVERED → Dashboard",
      summary:
        "Once the goods are packed, check the address, create a shipment with a tracking number, and move the status along until the job is closed.",
      checks: [
        "LINE / Facebook / Instagram / Web / TikTok Chat need a shipping address in Customers before you can ship",
        "Lazada / Shopee use the address from Seller Center, so there is no need to add it again",
        "Create a shipment from an order that is ready to ship",
        "For a retail pickup order, check goods and branch, mark ready in Orders, verify the customer's order reference, then confirm handover; no shipment or tracking number is created",
        "Record the carrier and tracking number",
        "Flash / Kerry: live booking and status sync need a verified provider contract and sandbox; record a tracking number verified with the carrier manually",
        "The Carrier sync column shows when it last synced, or what went wrong with the booking (for example, the API is not configured yet)",
        "Search by shipment / order / tracking from the search box",
        "DELIVERED closes out the workflow",
      ],
      tags: ["Shipping", "Tracking", "Carrier", "Dashboard"],
    },
  },
  archetypesTitle: "🛍 Sample conversations by businessArchetype",
  archetypesSubtitle:
    "Use this section when briefing your team, demoing the system, or checking how your shop's AI should reply and route customers into the back-office flow.",
  archetypeAlertMessage: "The key principle",
  archetypeAlertDesc:
    "BMS POS+ does not stop at answering a chat — it has to carry the customer into the shop's real work: know the customer -> find/recommend products -> check stock -> create the order -> take payment -> ship -> track status. And when something is out of stock, the conversation should turn into a restock queue so the sale can be recovered. Once the shop has its first real order, the archetype is locked so future guidance does not drift away from sales history (demo orders marked FAKE-* do not count).",
  archetypeCustomerAskLabel: "Example customer question",
  archetypeAiReplyLabel: "How the AI should answer",
  archetypeBackendFlowLabel: "Back-office flow this should trigger",
  archetypeWhyLabel: "Why this archetype matters to BMS POS+:",
  archetypeExamples: ARCHETYPE_EXAMPLES_EN,
  couponsTitle: "🎟 Detailed coupon guide",
  couponsSubtitle:
    "Explains what the system knows about a customer's coupons, how they are used, and which conditions pass or fail.",
  couponAlertMessage: "What the system stores today",
  couponAlertDesc:
    "The system stores master coupons in bms_coupons, stores branch scope in bms_coupon_locations, records which coupons a customer has received in bms_customer_coupon_wallet, and stores actual usage on the order (bms_orders.coupon_id / coupon_code / discount_amount). It then works out live which codes this customer can still use, based on the validity window, the overall quota, the per-customer limit, the minimum spend, the selling branch, and their history of orders that were not cancelled.",
  couponStepsTitle: "How it works in practice",
  couponSteps: [
    {
      title: "1. Create the coupon on the Coupons page",
      description:
        "Set the code, discount type (percentage/baht), minimum spend, total redemptions, redemptions per customer, start date, expiry date, branch scope for branch-local promotions, and whether it is active. Leaving the branch scope empty keeps the code usable at every branch.",
    },
    {
      title: "2. Send the coupon to the customer from Inbox",
      description:
        "Press the Coupon button in the composer and pick a code. The system inserts a fallback message covering the code, discount, minimum spend, expiry date, and remaining entitlement. When you actually send it, the entitlement is saved to the customer's coupon wallet and a wallet link is attached so they can see everything.",
    },
    {
      title: "3. The customer asks what coupons they have, or types a code",
      description:
        "The AI calls list_customer_coupons first when a customer asks about their own coupons or what is expiring soon, and replies with a short summary plus the wallet link. It must never assume a coupon is valid. If the customer types a code, the system only reports its status and conditions — it never redeems a coupon from free-form text.",
    },
    {
      title: "3.5 Staff can see a customer's coupons instantly",
      description:
        "In Inbox > Customer 360, and on the Customers (CRM) page when you expand a customer row, there is a 'customer coupons' section showing the code, status (ASSIGNED / RESERVED / REDEEMED / EXPIRED / REVOKED), expiry date, why it is not usable yet, and the linked order id if there is one.",
    },
    {
      title: "4. The coupon is only really applied when the order is created",
      description:
        "create_order passes couponCode into createOrder(), and the backend validates it again in the same transaction that reserves stock, including whether the order/POS branch is allowed to use the code. If it fails, the result is COUPON_INVALID and no half-finished order is created. If it passes, the wallet entry moves to RESERVED and is linked to the order.",
    },
    {
      title: "5. Quota is only returned in certain cases",
      description:
        "Confirming payment or paying an order moves the wallet entry to REDEEMED. But cancelling an order, or auto-releasing an unpaid one, returns the quota and rolls that order's wallet entry back from RESERVED/REDEEMED to ASSIGNED. Rejecting a slip alone does not return it, because the order is still open for the customer to send a new slip.",
    },
  ],
  couponWhereToSeeTitle: "Where to see a customer's coupons",
  couponWhereToSee: COUPON_WHERE_TO_SEE_EN,
  couponWalletStatesTitle: "What each wallet status means",
  couponWalletMeanings: COUPON_WALLET_MEANINGS_EN,
  couponConditionsTitle: "Examples of the conditions the system checks",
  couponConditionLabel: "Condition:",
  couponConditions: COUPON_CONDITIONS_EN,
  couponGapsTitle: "What the system does not do yet",
  couponGaps: COUPON_GAPS_EN,
  posTitle: "🧾 Practical POS guide",
  posSubtitle: "Set up a register, open a shift, sell at retail, run DINE_IN/TAKEAWAY in /pos/restaurant, or send board-game time charges to POS, then close the shift in operating order.",
  posAlertMessage: "The device identifies the branch · the PIN identifies the operator · permissions control the action",
  posAlertDesc:
    "Pairing a register does not authorize money or stock movements. Every important action rechecks the operator's PIN and server-side permission. Manual discounts, voids, and cash leaving the drawer also require a separate second approver's PIN.",
  posBeforeOpenTitle: "Set up before going live",
  posBeforeOpenSteps: [
    {
      title: "1. Check shop readiness",
      description: "Open POS Readiness and clear blockers for locations, devices, cashiers, sellable products, stock, and pending refunds. VAT shops must configure tax settings, tax id, and each product's VAT category. Pharmacies must also complete pharmacist review and inspect lots/expiry.",
    },
    {
      title: "2. Add and pair each register",
      description: "In POS Devices, add the code/name, branch, registered POS number, and receipt prefix. Issue a token and open its pairing link on the register. The token is shown once; reissue it only when needed because the old token stops working immediately.",
    },
    {
      title: "3. Configure the physical scanner",
      description: "PREFIX mode is recommended for production: program the scanner to send the selected function key, normally F9, before the payload and Enter/Tab afterward. FOCUS mode supports older hardware but requires the correct input to stay focused.",
    },
    {
      title: "4. Configure staff PINs and permissions",
      description: "Give each operator a 4–8 digit PIN and the appropriate role. Staff without a PIN cannot be selected. Five wrong attempts lock the PIN for 15 minutes. A POS-only Cashier account is genuinely blocked from /admin.",
    },
    {
      title: "5. Rehearse the whole hardware flow",
      description: "On every register, test scanning, receipt printing, the drawer, customer display, cash/change, QR, card, wallet, split tender, a partial return, non-cash refund settlement, and a shift close with a known variance.",
    },
    {
      title: "6. Prepare an outage procedure",
      description: "This POS needs the BMS POS+ server and PostgreSQL for search, sales, returns, settlement, and shifts. Keep a paper fallback, a payment procedure, and a written reconciliation process for entering activity after connectivity returns.",
    },
  ],
  posDailyTitle: "How to use every POS workflow",
  posGuideCards: [
    {
      title: "Start a shift and identify the seller",
      desc: "Do this before serving the first customer.",
      steps: [
        "Choose the operator in the top bar and enter their PIN. The PIN is memory-only and must be re-entered after a refresh.",
        "Open the Shift tab, enter the opening drawer float, and press Open shift.",
        "If the screen says selling is blocked, follow its checklist: configure a PIN, select the operator, or open the shift.",
        "A register can read and close only its own shift; do not reuse another register's shift id.",
      ],
      warning: "Never share a PIN or sell under someone else's name: receipts, audit, shift reports, and commission identify the PIN holder.",
    },
    {
      title: "Food and beverage: counter pickup kiosk requests (assisted pilot)",
      desc: "TAKEAWAY through the normal /pos, with no restaurant check or kitchen queue.",
      steps: [
        "A retail.kiosk.manage operator chooses a branch under Admin → Kiosk screen, registers its device and maintenance PIN, issues the URL, and explicitly opts in each SKU for that branch. RETAIL_POS visibility alone does not publish it to guests.",
        "Pair an Android or Desktop screen using the matching branch URL and device credential. After pairing, a fresh start, crash, reload or discarded guest window, staff review recent/pending branch POS requests, acknowledge the review and pass a fresh server-verified maintenance PIN before guest entry. Retry cannot bypass this gate; the acknowledgement is a human declaration. This PIN cannot review or sell.",
        "The guest submits a request and receives a request code and server estimate. The screen keeps checking after staff acceptance until POS records a terminal result. A request is not a bill or receipt, does not take cash, and creates no kitchen work.",
        "In /pos, search the code in Counter pickup requests. Review branch, lines, price, and stock; accept or reject with a reason using a cashier PIN and pos.sell. Confirm changed items or estimates with the guest; review again if the quote changes before the confirmation reaches POS.",
        "Take cash and record the sale through POS only. If the final amount differs, explain and adjust the tender before retrying. After SOLD, open the linked bill in recent POS sales to print its receipt.",
      ],
      warning: "Pilot only: no table, DINE_IN, delivery, kitchen/KDS, guest payment or guest receipt. Restored DB and physical screen/MDM checks remain required before customer use.",
    },
    {
      title: "Restaurant: from table or take-away opening to receipt hand-off",
      desc: "One /pos/restaurant device handles both DINE_IN and TAKEAWAY.",
      steps: [
        "Under Tables, choose a table to open a DINE_IN check or press Open take-away check to create TAKEAWAY. A take-away check owns no table or QR and appears in the open-check rail.",
        "Select the open check, add dishes under Order, and send every new round to the kitchen. Checkout stays blocked while a line is unsent for either service mode.",
        "Self-ordering is DINE_IN only: a restaurant.floor.manage user issues and prints the table QR from Floor Plan. Guests can submit only while that table has an OPEN check; proposals wait under QR and never reach the kitchen automatically.",
        "Under QR, review the table, quantities, choices, and notes, then accept the whole proposal with the operator PIN. Send or remove any existing staff draft first, or reject the proposal with a reason.",
        "Android Kiosk remains a source pilot and Desktop Kiosk an assisted pilot. After pairing, a fresh app launch, crash, reload or discarded guest window, both hold the guest closed while staff check recent and pending requests in branch POS, acknowledge that review, and pass a fresh server-verified maintenance PIN. The acknowledgement is a human declaration, not server proof of POS review; this PIN cannot accept orders or sell.",
        "Android Kiosk: after the verified maintenance PIN, open Staff Settings → Receipt printer. Discover an advertised LAN printer or enter its private IPv4 address and port, choose 58/80 mm paper, check status, then print a synthetic test page clearly marked as not a sale receipt. The customer screen cannot print a paid receipt yet. A printer fault never changes the bill or payment; inspect the tray before any manual retry.",
        "Android Kiosk: the review screen fetches a fresh server catalog quote before submission. Refresh if an item, option or price changes. This quote excludes final POS settlement, reserves no stock and is not a payment QR; staff still accept and settle in POS with their own PIN.",
        "Android Kiosk: after migration 10.156 an assisted request key can be replayed only for the same items and quote. Review a changed basket or price and start a new request. The branch QR preference remains off, with no bill-bound QR payment screen or enable API.",
        "Android Kiosk: new requests bind quote version 1 to the fingerprint; previously saved bodies still retry exactly. Guest status reads expire 24 hours after submission and are not cached. After that, staff search the request code in POS; expiry does not prove nonpayment. Manager trace shows PAID only for lines on a completed, non-voided bill with confirmed payment; check the receipt separately.",
        "Rehearse Android TAKEAWAY: under Products enable Restaurant POS sales, configure prices, sizes, modifiers, stock and kitchen station; under Locations enable pickup numbers and set prefix/start number; pair the POS, open a shift, configure its receipt printer and issue the kiosk URL under Kiosk; under Floor Plan register one Android device record per unit, set its maintenance PIN and deliver the one-time credential privately; pair Android, review POS and pass the PIN gate, then set its LAN printer and print a test page; submit one guest request, accept and send kitchen work, check the current total and settle with the cashier's own PIN, print the actual receipt from POS, verify the queue, then inspect Reports → BMS Kiosk by date/branch. Keep No-Go if any step lacks evidence.",
        "For a TAKEAWAY kiosk request, search at least eight request-code characters under /pos/restaurant?screen=kiosk, review the latest server price and bill, then accept and send to the kitchen with the cashier's own PIN when ready to take payment. Open the linked check and settle it in POS. The request code is not a pickup number; Android shows PAID only from POS evidence and a pickup number only when one is issued. Print sale receipts in POS, never from the Android printer test page.",
        "Android hides a submitted request code, payment status and queue after two idle minutes while retaining the encrypted attempt. Staff check recent and pending requests in branch POS, enter the device maintenance PIN, then choose Check POS and start next customer under Staff Settings to clear this device's attempt. Clearing the device does not cancel the server request or prove that an uncertain submission failed.",
        "Restaurant and food/beverage Web screens keep an uncertain request's exact retry body and key. After two idle minutes they hide the cart and ask staff to check POS before restarting. Reloading a native Kiosk guest requires another POS review and server-verified maintenance PIN.",
        "A manager selects the branch under Floor Plan → Track BMS Kiosk requests to trace the request, check, kitchen lines, payment, document and pickup number. A report.view user opens Reports → BMS Kiosk, selects dates and branch, then refreshes. Requests count by submission time and bills by POS payment time. Kiosk net sales, refunds and VAT by source are unavailable; inspect proven lines on mixed bills.",
        "A new native Android submission may show a server-verified sending device in the manager trace after migration 10.155. Public URL and legacy requests show an unknown device; never infer a machine from a shared URL. Attribution grants no payment or receipt-printing authority.",
        "Under Queue, review chat table requests marked Awaiting review. Accept with the operator PIN before calling or seating the party; acceptance adds it to the reservation board and does not guarantee a table. Seat the party through the normal table-opening flow.",
        "Maintain the menu's allergen declarations, reviewed flag and dietary labels under Products. The customer assistant reports missing declarations as unknown and never certifies allergy safety or cross-contact prevention.",
        "Guests can use the floating bell from every QR-page tab. Watch the Calls badge, acknowledge when someone is heading over, and mark the request done after helping the table.",
        "Optionally find and select a member in checkout. If the server confirms no match, press Sign up a new member and enter the phone and name; the operator needs member.manage, and the new member is selected on the check automatically.",
        "Settlement snapshots the service mode onto the order so receipts, history, and reprints distinguish DINE_IN from TAKEAWAY without inferring it from mutable floor state.",
        "After payment, check the on-screen receipt — it renders the same payload the printer gets (lines, discounts, VAT, change, points) — then print; if the printer path is unavailable the browser print dialog takes over.",
        "Bills lists this device's receipts as full receipts to review and reprint; Shift owns cash in/out, audited no-sale drawer opens, the X report, and shift close.",
      ],
      warning: "Table QR is DINE_IN-only and identifies the table, not the bill. TAKEAWAY has no table/QR and currently cannot be moved, split, or merged. Cash out still needs a second approver PIN, and paid-food returns remain in retail mode.",
    },
    {
      title: "Board-game cafe: from opening a session to POS settlement",
      desc: "Run time, people, games, and play-charge groups in /admin/board-game, then settle through the existing POS. Configure buy-two-get-one play time under packages/promotions as 120 paid + 60 free minutes. Enter all 180 minutes for a prepaid duration and review the discount at checkout after closing time. Later offer edits do not change closed bills.",
      steps: [
        "Choose the Board Game Cafe archetype before the first real order, then create areas, tables, and time rates under Board Game Tables. Session, floor, rate, and library permissions remain separate.",
        "Configure general, student, child, or member rates outside Products, including hourly price, minimum time, rounding interval, and grace period. Snacks, drinks, accessories, and games sold outright remain normal products and inventory.",
        "Create game titles and physical copies with copy codes in the play library. Do not model play copies as sellable SKUs: checking one out changes asset status without reducing retail stock.",
        "In the library, use the image button for public game artwork (PNG/JPG/WebP, up to 5MB), or QR to select and print copy labels. QR needs a 2D scanner. At POS, scan in the loan or return field to select a copy, then explicitly confirm. Images and labels do not change stock or time charges.",
        "In Desktop POS, use a product's info icon or enter a code and click the scan field's info icon to inspect its image, barcode, size and price without adding it to the bill. Normal sale scans still add items directly.",
        "Tap an available table, choose open-ended or fixed duration, set the advance alert, and add participants with rates and billing-group numbers. A MEMBER rate must link to an existing CRM member.",
        "Watch time and alerts, add late arrivals and record departures. Purchased durations still charge through their planned end even for early departure, and overruns keep accruing. Alerts do not close bills. Record actual game loans/returns.",
        "Before Stop time and calculate, select the paying group; the last group requires all games/documents returned. The server deducts grace, rounds, then applies the minimum, so grace does not always mean free play. Charges freeze per group while other OPEN groups continue.",
        "Press Go to POS for the closed group. Each group settles with its own receipt. Review time, merchandise, offer/pass benefit and deposits before tender. Split tender and genuine zero-due settlement are supported without invented payment. The table remains occupied until all groups finish.",
        "Assign groups when adding participants; there is no general participant reassignment button for every bill state. Merge only OPEN groups within one session. Detaching a group to a new table requires explicit loans/documents and another live source group.",
        "Queue service days roll at 04:00 in the store timezone configured in Settings. Analytics opening hours do not automatically restrict bookings. Website requests need staff allocation/approval; CHAT auto-confirmation requires an enabled no-deposit branch.",
        "The back-office Sell pass form issues entitlement and records price but has no POS tender/receipt step. Verify payment evidence separately. Automatic renewal uses the same customer's store credit; cancelling entitlement does not automatically refund money.",
        "On Analytics, choose at most 92 days and a branch, configure effective-dated opening hours, then review utilization, RevPATH, play/product revenue, queue, pass, and library signals. Cost is — when evidence or access is incomplete; export is XLSX only.",
        "Staff with report.view can ask the assistant for most-played games or revenue by table with dates and branch. Games count recorded loans; table money is attributed over historical occupancy, not cash receipts or net profit. Read incomplete-data warnings.",
        "Ask for sessions/participant entries, hourly utilization, queue/no-shows, offers and pass sales/use for up to 92 days. Product ex-VAT gross profit additionally requires product.view and tax.document.view; missing cost is unknown, never zero.",
        "Current floor/queue/reservations and pass balances require board_game.session.manage. Copy/repair status, titles with no recorded loans and paged loan rankings require board_game.library.view. No customer identities are returned; requested reservations are not confirmed.",
        "Expiring minute balances are separate from the next-30-day contract list. Do not sum shared passes across branches. No recorded loan does not mean never physically played; follow next-page markers when results are truncated.",
        "Net profit after overhead, box payback, causal offer/price effects, future visitors/staffing, recommended game purchases, session churn and annual reports remain unsupported. The assistant must state limits, not guess or substitute product reports. XLSX supports branch/area filters; emailing needs confirmation.",
        "For Nearby board game cafe search, enter the public address, coordinates, opening hours, and rate/availability disclosure choices, then publish. The branch remains absent from /board-game until explicitly published.",
        "To let customer Inbox AI quote pass-plan prices or offer terms, enable Show in customer chat on each plan or offer in Packages/Promotions. Existing rows stay private until opted in. The assistant shows published terms only and cannot guarantee eligibility or the final bill before settlement.",
      ],
      warning: "Analytics uses calendar days and effective opening hours. Pre-10.89 table moves may be approximate, while historical active/blocked table state still uses today's configuration. It excludes rent, payroll, utilities, depreciation, and forecasting.",
    },
    {
      title: "Change back-office, Mobile and Desktop POS language",
      desc: "Choose Thai or English for operator screens without signing out.",
      steps: [
        "Back office: open the sidebar account menu (⋯), then Language, to switch Thai/English labels, forms, feedback and UI dates. On mobile, open the side menu first.",
        "Mobile: choose a language on sign-in or in Device settings. Desktop: use setup, the native Language menu or the register selector. The app remembers it after restarting. Open customer and queue displays follow the register language.",
        "Switching preserves PIN, cart and pending transactions. If saving fails, the selected language still works for this session and a message asks you to select it again after restart.",
        "Receipt language and queue announcement voice are separate settings. Product/customer names, entered text and server messages stay in their original language.",
      ],
    },
    {
      title: "Scan, search, and build the cart",
      desc: "Sell base units, packs, sizes, and serial-tracked products.",
      steps: [
        "Scan a barcode or type a name/SKU and press Enter. If several sizes are available, select the in-stock size.",
        "Check item shows current price and stock without adding to the cart. Camera scanning is a test mode available only in supported browsers.",
        "Change quantities with +/−. The cart applies configured pack prices, size prices, wholesale tiers, and promotions. Packs retain their own price and are excluded from promotions.",
        "Serial-tracked goods need one serial per base unit: two packs of ten require twenty serials, with no duplicate anywhere on the bill.",
        "Add bag, wrapping, or service fees as extra lines instead of fake SKUs. They do not move stock, are not discountable, and remain in the VAT base.",
        "Immediately before payment, the register reloads current pack/wholesale/promotion pricing. Review and retender if the total changes.",
        "Mobile and Desktop adopt the latest branch price when rescanning an existing line. Desktop refreshes the whole cart before requesting another review. Mobile shows shelf and post-promotion line amounts in the cart, checkout, and confirmation; bill-level discounts stay separate.",
        "React Native follows server availability for recipe menus and published sets even when they hold no own stock. If a variant or pack conversion changes while a bill is open, remove and re-add that line before payment.",
      ],
    },
    {
      title: "Members, coupons, points, and discounts",
      desc: "Attach the customer before payment so benefits and ledgers belong to the right person.",
      steps: [
        "Search by phone or member number. If no match exists, press Enrol, enter the details, and attach the new member.",
        "POS enrollment stores the server-verified branch, register, open shift, and employee; review or filter that origin later in Customers.",
        "Discounts stack in order: tier, coupon, points, then manual discount, under the shop's per-bill cap.",
        "Enter a coupon and wait for server validation. Expired, exhausted, below-minimum, wrong-branch, or over-limit codes are rejected.",
        "Redeem whole point units with +/−, a typed amount, or All; remainder points stay on the account.",
        "A manual discount needs amount, reason, approver, and a fresh second PIN. The approver must differ from the seller and hold pos.discount.approve.",
        "The receipt shows points earned/redeemed and the balance; returns reverse points proportionally.",
      ],
    },
    {
      title: "Take payment and split tender",
      desc: "All payment rows must equal the server-computed total.",
      steps: [
        "Desktop checkout shows each item's shelf amount, promotion/wholesale saving, gift quantity, and post-promotion amount. Member/coupon/points discounts and cash rounding remain separate bill-level rows. Cash tender follows the payable until you type an actual amount or select a banknote; repricing preserves that input, even when insufficient. Exact opts back into automatic cash.",
        "For a normal sale choose Cash, QR, Card, or Wallet. For cash, enter tendered money or use Exact/quick-note buttons and verify change.",
        "The owner can configure the payment QR under Settings > Receiving accounts: add an account, select PromptPay, search for the bank, then enter the account name and PromptPay ID—or choose a reusable, amount-free QR image issued by the bank/provider so BMS POS+ can read the recipient automatically. Provider initiation methods 11 and 12 are both accepted when no amount is present. BMS POS+ verifies the recipient and saves the QR as the base. When POS selects QR, the customer display creates a new Dynamic QR containing the QR tender amount (only the QR portion for split payment).",
        "QR does not require a reference because the Dynamic QR already contains the amount, but the cashier must verify the recipient, amount, and actual incoming payment before confirming. Card, wallet, and bank transfer still require a reference or approval code.",
        "Press + Split payment to add rows, allocate each amount, and enter the actual cash tender on cash rows.",
        "Cash rounding applies only to fully-cash bills and prints as its own line without changing the VAT base.",
        "If invoice issuance reports an unclassified VAT item, classify the named product as V or N, then retry the recovered bill. It reuses the original order and idempotency key without taking payment twice.",
        "Desktop and Mobile preserve the original items and tender while a bill is pending. Correct the cause and retry that bill; do not collect payment again or start another bill. A business rejection such as missing VAT classification does not mean the connection is down.",
        "Press Pay once and wait. If the response is lost, retry the recovered sale; it reuses the idempotency key and cannot create a second bill.",
      ],
      warning: "The current normal-sale buttons are Cash/QR/Card/Wallet. Bank transfer is available in the deposit workflow but has no normal-sale button yet.",
    },
    {
      title: "Receipts, printer, and customer display",
      desc: "Verify the result and send a copy without issuing a new document.",
      steps: [
        "After payment, verify document number, tender, and change, then print or preview. Enter prints and Esc closes the dialog.",
        "The receipt shows the snapshotted size/list price and a separate wholesale/promotion adjustment so the arithmetic is auditable, together with charges, order-level discounts, VAT/exempt VAT, rounding, payments, cashier, member, and the receipt barcode. Reprints never read today's product price.",
        "Pair a WebUSB printer in Settings. Unsupported browsers fall back to the print dialog, which cannot kick the drawer.",
        "On Desktop, open Settings > External displays and identify the connected screens. The queue board can use the detected external monitors: request a count in Auto mode or choose the screens, then choose one announcement screen and a layout for each. A disconnected selected screen waits and reopens when reconnected; audio moves to an active queue screen. The customer display can use a different monitor. Customer and muted queue previews can stay open together on the cashier screen without changing saved assignments. The read-only customer view shows the latest eight lines, total, discounts, and change.",
        "Queue-display announcements default to on and can be muted per device under Settings > External displays. The same queue card offers six layouts: the workstation choice is the default and each queue screen may override it. Four distinct AI Studio voices are available: polite female (Kore), bright female (Aoede), friendly male (Puck), and male announcer (Charon), plus female speech + counter bell, counter bell, double beep, or soft ping, with a queue-001 preview. Until a profile pack is installed, the closest OS voice is selected and its rate/pitch adjusted for the chosen group. Audio choices are shared across screens, while only one managed screen announces. Busy lists page every eight seconds. Branch-wide sound Off still wins. If the operating system blocks autoplay, tap the sound recovery button once on the announcement screen.",
        "Store Profile promotion slides rotate only while the customer display is idle. Cart, payment, settlement, and queue hand-off state take over immediately; a failed slide falls back to the welcome background.",
        "On Desktop restaurant registers, Settings > Kitchen station printers maps each server station to an explicit installed OS printer, 58/80 mm paper and optional auto-print. A server ticket is journalled once; an uncertain result requires checking the tray before confirming a retry.",
        "Email a copy to a one-off address or leave it blank to use the member profile. LINE delivery requires the customer to have linked LINE to the shop.",
        "Use Load latest receipt from server to reprint after a page refresh.",
        "Desktop data refresh shows one updating-data message in the header and keeps the last observed connection status until the result is known; refreshing alone does not mean reconnecting.",
      ],
    },
    {
      title: "Park bills and take deposits",
      desc: "Keep a temporary wait separate from a stock-reserving deposit.",
      steps: [
        "Park an unpaid cart with a useful label, then resume or discard it later. The cap is twenty per shift.",
        "Parked bills reserve no stock and lock no price; resume uses current stock/pricing and parked bills end with the shift.",
        "If a pharmacy-controlled item needs pharmacist review, POS can create the pharmacy case from the counter, link it to the parked bill, and clear the register immediately. The bill stays blocked until that case is approved.",
        "For a walk-in deposit, add goods to the POS cart, open Deposits, enter the amount/method, then use Create order + take deposit. The server creates the Order ID, recalculates pricing, and reserves stock.",
        "For an Inbox / Customer 360 order, select its branch-local PENDING bill from the list; do not type a UUID or product barcode. Use Take first deposit or Add, with each amount below the remaining balance.",
        "When fully paid, use Take balance + hand over goods so stock, lots, documents, points, and audit complete together.",
        "For serial-tracked goods, scan the delivered items and enter their serials before settlement.",
        "Close a deposit as cancelled or forfeited with a reason. Reserved stock is released, but any payout uses the separate refund flow.",
      ],
    },
    {
      title: "Returns, exchanges, voids, and no-receipt returns",
      desc: "Start in Returns and choose the path that matches what happened.",
      steps: [
        "Search by receipt/order id or use recent sales. Select a reason and mandatory detail, then return the full bill or cumulative quantities per line.",
        "A search covers completed POS, web, and social bills at every branch. Lazada/Shopee returns stay in the originating marketplace workflow.",
        "A bill from another register in the same branch can be returned normally. Another branch requires a distinct approver PIN with pos.return.cross_branch; stock enters the receiving branch and cash leaves its active shift.",
        "A cross-branch customer return is not a stock transfer. If the item must later go back to the sale branch, create a normal transfer from the receiving branch.",
        "If the original sale used split tender, first choose whether the refund consumes cash, card, QR, or another original method. POS shows the remaining refundable cap for every method, never exceeds what was received there, and spills only the excess into other original methods.",
        "After a return, use View latest return slip, or open Bill history and choose the specific return slip to reprint that event. Line amounts are the actual refund after allocating the original discounts. View original sale keeps the original quantities, shelf prices, discounts, and total because the sale document is never rewritten.",
        "For new bills with an exact sale-time rule snapshot, a partial return rechecks the retained quantity against wholesale/promotion rules. Falling below a threshold reprices the retained goods and reduces the refund; Bill history shows that adjustment. Legacy bills keep proportional refunds rather than guessing old rules.",
        "Use Bill history on each receipt to see the original sale, every return, returned lines, operator/approver, refund settlement, credit note, and remaining net amount. The original sale document is never rewritten.",
        "Cash refunds complete immediately. QR/card/wallet allocations remain pending until someone with payment.refund records the external reference; the shift cannot close while they remain pending.",
        "Open Returns and use the top queue for pending refund settlements. Shift summary links straight to that queue, and the pending filter keeps only receipts that still need confirmation.",
        "The receipt card still shows every refund allocation together, including completed and pending legs. Do not read the one pending QR/card row as the entire refund.",
        "Exchange first returns the old goods, then loads the remaining lines into a new cart for an ordinary new sale.",
        "Void only a mis-rung bill from the still-open shift, with no prior return, a reason, and a second approver PIN. After close, use Return.",
        "For no-receipt returns, explicitly open that form, scan the goods, give a reason, and obtain pos.return.noreceipt approval. Refund is cash, capped at today's shelf price, with no credit note. Lot/expiry products or products with existing lots require the original bill. Resolve receiving-branch lot discrepancies or conflicting expiry before a return/void; a rejected transaction adds no stock and pays no refund.",
        "A same-branch partial return does not release serials because the system cannot know which unit came back. Cross-branch partial serial returns are refused; a full return moves the serial to the receiving branch.",
      ],
      warning: "The screen starts approval flow at ฿500 and marks ฿2,000+ as high value. Clear pending refund settlements before shift close.",
    },
    {
      title: "Receive a PO at the register",
      desc: "Receive into the device branch through the existing purchase workflow.",
      steps: [
        "Choose the receiver, enter their PIN, and load receivable POs. purchase.receive is checked every time.",
        "Choose an OPEN/PARTIAL PO and scan into a draft; stock does not move while scanning.",
        "Review quantities against the remaining amount and enter lot/expiry when applicable.",
        "Confirm once after review. Goods, movement, PO status, and audit commit to the register's branch together.",
        "If the response is lost, check the same request again to avoid receiving twice. Mobile keeps it after an app restart; sign in as the original receiver in the original branch to recover it. If receiving succeeded but refreshing failed, load current POs before the next receipt.",
      ],
    },
    {
      title: "Expenses, petty cash, and drawer movements",
      desc: "Choose the correct flow so shift cash and expense records remain explainable.",
      steps: [
        "Direct drawer spending or an advance needs detail and a distinct second approver. Every advance must return for actual-cost settlement before close; change/shortfall updates the drawer automatically.",
        "Sole-owner personal funding requires an Administrator with pos.expense.personal plus evidence and does not touch drawer cash.",
        "The branch petty-cash wallet is outside the drawer. An Administrator funds it from owner/business money with evidence, then staff can pay evidenced expenses without a second PIN.",
        "Use Drawer cash in/out only for non-sale money such as added change, bank drops, or till transfers. Cash sales are already included and must never be entered again.",
        "Cash out requires a distinct approver and cannot exceed expected cash. Cash in requires confirmation that it is external to sales.",
        "Use No sale in Shift, with a reason and PIN, whenever opening the drawer without a sale. The report counts every event.",
      ],
    },
    {
      title: "X/Z reports, tax, and commission",
      desc: "Finish reconciliation and document checks before handing over the shift.",
      steps: [
        "View Shift summary mid-shift for the X report: sales, bills, discounts, voids, returns, method/cashier splits, drawer movements, expenses, no-sales, and pending refunds.",
        "With blind close enabled, expected cash stays hidden until close. Count the physical drawer before entering counted cash. Staff with tax.setting.manage turn it on or off in the tax settings card at /admin/pos-readiness.",
        "Close is blocked by cart items, open expense advances, or pending non-cash refunds. After close, the same report is the Z report with expected/count/variance.",
        "When a total is disputed, open this register's shift history and download the detailed workbook to trace bills, payment legs, drawer movements, refunds, expenses, and no-sales. An old receipt returned today belongs to today's receiving shift.",
        "Tax settings in POS Readiness affect new bills only. Issued documents are immutable, and e-Tax submission is a separate queue rather than an automatic sale action.",
        "Managers with pos.shift.report.all can review every drawer at /admin/pos-shifts, filtering by shift-open date, location, till, involved person, and exception signal. It is read-only and does not replace POS close-shift/counting; an open blind-close shift must be closed and counted before its Excel export is available.",
        "The /admin/commission report uses effective-dated rules. Returns claw commission back and voids earn none.",
      ],
    },
  ],
  posPermissionsTitle: "Permissions to verify by role",
  posPermissions: [
    "Register/PIN/POS-only setup: pos.device.manage, pos.pin.manage, pos.staff.manage",
    "Sales and shifts: pos.sell, pos.shift.open, pos.shift.close, pos.shift.report; back-office all-till overview: pos.shift.report.all",
    "Members and discounts: member.view, member.manage, pos.discount.approve (approver must differ from seller)",
    "Returns and refunds: order.return, payment.refund, pos.return.noreceipt, pos.void",
    "Cash and expenses: pos.cash.movement, pos.nosale, pos.expense.create, pos.expense.personal, pos.petty_cash.manage",
    "Deposits/receiving/tax/commission: pos.deposit.take, pos.deposit.cancel, purchase.receive, tax.setting.manage, commission.view, commission.manage",
    "Restaurant: restaurant.floor.manage configures each branch's areas, tables, shapes and positions at /admin/restaurant-floor; an occupied table may be repositioned but cannot be edited, moved to another area, blocked or deleted. /pos/restaurant uses pos.sell to open, order, send, move, settle, and initiate whole-check cancellation; every cancellation requires a note, and a sent/reserved check still needs a distinct pos.void approver",
  ],
  posBoundariesTitle: "Boundaries to explain during training",
  posBoundaries: [
    "Web POS still requires a connection. Native POS can queue only plain retail cash sales without members, points, discounts, serials, weighted items, restaurant checks, or board-game bills; its encrypted queue reuses the original key and must be cleared before shift close.",
    "Camera scanning is a test mode, and ESC/POS/WebUSB must be tested per printer model. There is no EDC terminal driver.",
    "Store credit/gift card services and APIs exist, but issue/redeem controls are not connected to the current POS screen; do not train this as an available counter workflow.",
    "e-Tax is not automatically submitted to the Revenue Department and its live provider remains separately gated; verify local tax documents with the accountant.",
    "Retail POS stays general-retail. /pos/restaurant owns floor tables, open checks, kitchen rounds, table moves, and checkout while reusing the normal POS settlement engine; cancelling after a kitchen send requires a second, distinct approver with pos.void.",
  ],
  posOpenLabels: ["Open POS", "Registers and PINs", "Check readiness", "Members and points", "View commission"],
  menusTitle: "🧩 Guide by menu",
  menusSubtitle: "Short cards so you can scan and immediately know what each menu is for.",
  menuCards: MENU_CARDS_EN,
  menuOpenPagePrefix: "Open",
  menuGroupingAlertMessage: "A note on grouping",
  menuGroupingAlertDesc:
    "Orders / Payment / Shipping should sit close together in the manual, because people work through them as one continuous flow. Products belongs next to Purchase, because both are about having goods ready to sell.",
  sidebarMapTitle: "🗺 Sidebar menu map",
  sidebarMapSubtitle: "If someone already remembers the menu name from the left sidebar, use this section to jump to the correct page quickly.",
  sidebarMapGroups: SIDEBAR_MAP_GROUPS_EN,
  faqTitle: "❓ Frequently asked questions",
  faqSubtitle: "Short questions and answers, so you spend less time hunting through long documents.",
  helpRows: HELP_ROWS_EN,
  limitsTitle: "⚠️ Known limits and the mechanics behind them",
  limitsSubtitle:
    "The equations and state machines the system holds to, common traps, numbers to always read as estimates, permissions by module, and what isn't supported yet — read this before promising anything to a customer or teammate.",
  limitsGroups: LIMIT_GROUPS_EN,
  linksTitle: "🔗 Links to frequently used pages",
  linksSubtitle: "Jump straight into the real work without reading the whole page.",
  linkSteps: LINK_STEPS_EN,
  linksAlertMessage: "The idea behind this manual",
  linksAlertDesc:
    "Opening it should immediately answer “where do I start”, “what is this menu for”, and “where do I look if I get stuck”.",
  sidebarTocTitle: "Contents",
  sidebarShortcutsTitle: "Suggested shortcuts",
  sidebarShortcuts: [
    { label: "Open Dashboard", href: ROUTES.dashboard, icon: <DashboardOutlined /> },
    { label: "Open Inbox", href: ROUTES.inbox, icon: <InboxOutlined /> },
    { label: "Open Orders", href: ROUTES.orders, icon: <ShoppingCartOutlined /> },
    { label: "Open Follow-up Queue", href: ROUTES.followupQueue, icon: <CustomerServiceOutlined /> },
    { label: "Open POS Devices", href: ROUTES.posDevices, icon: <ShopOutlined /> },
    { label: "Open Pharmacy Intake Queue", href: ROUTES.pharmacyQueue, icon: <FileSearchOutlined /> },
    { label: "Open Settings", href: ROUTES.settings, icon: <ApiOutlined /> },
    { label: "Open Users", href: ROUTES.users, icon: <UserOutlined /> },
  ],
  sidebarNextTitle: "What to do after reading this page",
  sidebarNextItems: [
    "Pick the onboarding card that matches the new teammate's real job",
    "Use the shortcuts or sidebar menu map to jump straight into the real page",
    "For a new shop, go Getting Started -> Settings -> Products -> Dashboard",
    "For POS or Pharmacy shops, rehearse the specialized flow before using it with real customers",
  ],
  noteTitle: "Note",
  noteBody:
    "This page has now been reworked into a more practical manual: quick start, first-day onboarding, workflow guidance, the POS guide, a sidebar menu map, and page search all live in one place. The goal is to help new staff start faster and help existing staff find the right page without guessing.",
  noteTags: [
    "Good for new shops",
    "Good for team onboarding",
    "Good for day-to-day operations",
    "Can grow into an API guide",
  ],
};

const MANUAL: Bilingual<ManualContent> = {
  th: TH,
  en: EN,
};

function Section({
  id,
  title,
  subtitle,
  children,
}: {
  id: string;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className={styles.section} style={{ scrollMarginTop: 88 }}>
      <Title level={3} className={styles.sectionTitle}>
        {title}
      </Title>
      {subtitle ? (
        <Paragraph type="secondary" className={styles.sectionSubtitle}>
          {subtitle}
        </Paragraph>
      ) : null}
      <div className={styles.sectionBody}>{children}</div>
    </section>
  );
}

function normalizeText(value: string) {
  return value.toLocaleLowerCase().replace(/\s+/g, " ").trim();
}

function extractDescriptionText(description: React.ReactNode): string {
  if (typeof description === "string") return description;
  if (typeof description === "number") return String(description);
  if (Array.isArray(description)) {
    return description.map((item) => extractDescriptionText(item)).join(" ");
  }
  if (description && typeof description === "object" && "props" in description) {
    return extractDescriptionText((description as { props?: { children?: React.ReactNode } }).props?.children ?? "");
  }
  return "";
}

/**
 * Flattens the whole bilingual manual into one Markdown document for the
 * download button. Reuses the same content object the page renders from, so
 * the file can never drift out of sync with what's on screen — there is no
 * second copy of the text to maintain.
 */
function buildManualMarkdown(c: ManualContent): string {
  const lines: string[] = [];
  const h1 = (t: string) => lines.push(`# ${t}`, "");
  const h2 = (t: string) => lines.push(`## ${t}`, "");
  const h3 = (t: string) => lines.push(`### ${t}`, "");
  const p = (t?: string) => t && lines.push(t, "");
  const bullets = (items: string[]) => {
    items.forEach((item) => lines.push(`- ${item}`));
    lines.push("");
  };

  h1(c.heroTitle);
  p(c.heroLead);
  p(`${c.heroAlertMessage} — ${c.heroAlertDesc}`);

  h2(c.onboardingTitle);
  p(c.onboardingSubtitle);
  c.onboardingCards.forEach((card) => {
    h3(card.title);
    p(card.desc);
    bullets(card.steps);
  });

  h2(c.quickstartTitle);
  p(c.quickstartSubtitle);
  (Object.keys(c.personaCards) as PersonaKey[]).forEach((key) => {
    const card = c.personaCards[key];
    h3(`${c.personaButtons[key]} — ${card.title}`);
    p(card.subtitle);
    bullets(card.items);
  });

  h2(c.workflowTitle);
  p(c.workflowSubtitle);
  (Object.keys(c.flowCards) as FlowKey[]).forEach((key) => {
    const card = c.flowCards[key];
    h3(`${c.flowButtons[key]} — ${card.title} (${card.path})`);
    p(card.summary);
    if (card.tags.length) p(card.tags.map((tag) => `\`${tag}\``).join(" "));
    bullets(card.checks);
  });

  h2(c.archetypesTitle);
  p(c.archetypesSubtitle);
  p(`${c.archetypeAlertMessage} — ${c.archetypeAlertDesc}`);
  c.archetypeExamples.forEach((example) => {
    h3(example.label);
    p(example.focus);
    bullets([
      `${c.archetypeCustomerAskLabel}: ${example.customerAsk}`,
      `${c.archetypeAiReplyLabel}: ${example.aiReply}`,
      `${c.archetypeBackendFlowLabel}: ${example.backendFlow}`,
      `${c.archetypeWhyLabel}: ${example.whyItFits}`,
    ]);
  });

  h2(c.couponsTitle);
  p(c.couponsSubtitle);
  p(`${c.couponAlertMessage} — ${c.couponAlertDesc}`);
  h3(c.couponStepsTitle);
  bullets(c.couponSteps.map((step) => `${step.title} — ${step.description}`));
  h3(c.couponWhereToSeeTitle);
  bullets(c.couponWhereToSee);
  h3(c.couponWalletStatesTitle);
  bullets(c.couponWalletMeanings);
  h3(c.couponConditionsTitle);
  c.couponConditions.forEach((row) => lines.push(`- **${row.condition}** — ${row.result}`));
  lines.push("");
  h3(c.couponGapsTitle);
  bullets(c.couponGaps);

  h2(c.posTitle);
  p(c.posSubtitle);
  p(`${c.posAlertMessage} — ${c.posAlertDesc}`);
  h3(c.posBeforeOpenTitle);
  bullets(c.posBeforeOpenSteps.map((step) => `${step.title} — ${step.description}`));
  h3(c.posDailyTitle);
  c.posGuideCards.forEach((card) => {
    lines.push(`- **${card.title}** — ${card.desc}`);
    card.steps.forEach((step) => lines.push(`  - ${step}`));
    if (card.warning) lines.push(`  - ⚠️ ${card.warning}`);
  });
  lines.push("");
  h3(c.posPermissionsTitle);
  bullets(c.posPermissions);
  h3(c.posBoundariesTitle);
  bullets(c.posBoundaries);

  h2(c.menusTitle);
  p(c.menusSubtitle);
  c.menuCards.forEach((card) => {
    h3(card.title);
    p(card.desc);
    bullets(card.bullets);
  });
  p(`${c.menuGroupingAlertMessage} — ${c.menuGroupingAlertDesc}`);

  h2(c.sidebarMapTitle);
  p(c.sidebarMapSubtitle);
  c.sidebarMapGroups.forEach((group) => {
    h3(group.title);
    bullets(group.items.map((item) => `${item.label} (${item.href}) — ${item.note}`));
  });

  h2(c.faqTitle);
  p(c.faqSubtitle);
  c.helpRows.forEach((row) => {
    h3(row.title);
    p(row.answer);
  });

  h2(c.limitsTitle);
  p(c.limitsSubtitle);
  c.limitsGroups.forEach((group) => {
    h3(group.title);
    bullets(group.items);
  });

  h2(c.linksTitle);
  p(c.linksSubtitle);
  bullets(c.linkSteps.map((step) => `${step.title} — ${extractDescriptionText(step.description)}`));
  p(`${c.linksAlertMessage} — ${c.linksAlertDesc}`);

  h2(c.noteTitle);
  p(c.noteBody);

  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
}

export default function Page() {
  const { lang, t } = useI18n();
  const c = resolveBilingual(MANUAL, lang);

  const [persona, setPersona] = useState<PersonaKey>("owner");
  const [flow, setFlow] = useState<FlowKey>("products");
  const [searchQuery, setSearchQuery] = useState("");
  const deferredSearch = useDeferredValue(searchQuery.trim());

  const activePersona = c.personaCards[persona];
  const activeFlow = c.flowCards[flow];

  // Builds the .md fresh from the same content object the page renders, so the
  // file can never go stale relative to what's on screen. No server round trip —
  // this manual has no per-tenant data in it, just static guidance text.
  const handleDownload = useCallback(() => {
    const markdown = buildManualMarkdown(c);
    const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `bms-admin-manual-${lang}.md`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }, [c, lang]);

  const anchorItems = useMemo(
    () => [
      { key: "hero", href: "#hero", title: c.anchors.hero },
      { key: "onboarding", href: "#onboarding", title: c.anchors.onboarding },
      { key: "quickstart", href: "#quickstart", title: c.anchors.quickstart },
      { key: "workflow", href: "#workflow", title: c.anchors.workflow },
      { key: "archetypes", href: "#archetypes", title: c.anchors.archetypes },
      { key: "coupons", href: "#coupons", title: c.anchors.coupons },
      { key: "pos", href: "#pos", title: c.anchors.pos },
      { key: "menus", href: "#menus", title: c.anchors.menus },
      { key: "sidebarMap", href: "#sidebarMap", title: c.anchors.sidebarMap },
      { key: "faq", href: "#faq", title: c.anchors.faq },
      { key: "limits", href: "#limits", title: c.anchors.limits },
      { key: "links", href: "#links", title: c.anchors.links },
    ],
    [c.anchors]
  );

  const searchSections = useMemo(
    () => [
      {
        id: "onboarding",
        title: c.onboardingTitle,
        lines: [
          c.onboardingSubtitle,
          ...c.onboardingCards.flatMap((card) => [card.title, card.desc, card.ctaLabel, ...card.steps]),
        ],
      },
      {
        id: "quickstart",
        title: c.quickstartTitle,
        lines: [
          c.quickstartSubtitle,
          ...Object.values(c.personaButtons),
          ...Object.values(c.personaCards).flatMap((card) => [card.title, card.subtitle, card.ctaLabel, ...card.items]),
        ],
      },
      {
        id: "workflow",
        title: c.workflowTitle,
        lines: [
          c.workflowSubtitle,
          ...Object.values(c.flowButtons),
          ...Object.values(c.flowCards).flatMap((card) => [card.title, card.path, card.summary, ...card.tags, ...card.checks]),
        ],
      },
      {
        id: "archetypes",
        title: c.archetypesTitle,
        lines: [
          c.archetypesSubtitle,
          c.archetypeAlertMessage,
          c.archetypeAlertDesc,
          ...c.archetypeExamples.flatMap((item) => [
            item.label,
            item.focus,
            item.customerAsk,
            item.aiReply,
            item.backendFlow,
            item.whyItFits,
          ]),
        ],
      },
      {
        id: "coupons",
        title: c.couponsTitle,
        lines: [
          c.couponsSubtitle,
          c.couponAlertMessage,
          c.couponAlertDesc,
          c.couponStepsTitle,
          c.couponWhereToSeeTitle,
          c.couponWalletStatesTitle,
          c.couponConditionsTitle,
          c.couponGapsTitle,
          ...c.couponSteps.flatMap((step) => [step.title, step.description]),
          ...c.couponWhereToSee,
          ...c.couponWalletMeanings,
          ...c.couponConditions.flatMap((item) => [item.condition, item.result]),
          ...c.couponGaps,
        ],
      },
      {
        id: "pos",
        title: c.posTitle,
        lines: [
          c.posSubtitle,
          c.posAlertMessage,
          c.posAlertDesc,
          c.posBeforeOpenTitle,
          c.posDailyTitle,
          ...c.posOpenLabels,
          ...c.posBeforeOpenSteps.flatMap((step) => [step.title, step.description]),
          ...c.posGuideCards.flatMap((card) => [card.title, card.desc, ...(card.warning ? [card.warning] : []), ...card.steps]),
          ...c.posPermissions,
          ...c.posBoundaries,
        ],
      },
      {
        id: "menus",
        title: c.menusTitle,
        lines: [
          c.menusSubtitle,
          c.menuGroupingAlertMessage,
          c.menuGroupingAlertDesc,
          ...c.menuCards.flatMap((card) => [card.title, card.desc, ...card.bullets]),
        ],
      },
      {
        id: "sidebarMap",
        title: c.sidebarMapTitle,
        lines: [
          c.sidebarMapSubtitle,
          ...c.sidebarMapGroups.flatMap((group) => [group.title, ...group.items.flatMap((item) => [item.label, item.note])]),
        ],
      },
      {
        id: "faq",
        title: c.faqTitle,
        lines: [c.faqSubtitle, ...c.helpRows.flatMap((row) => [row.title, row.answer])],
      },
      {
        id: "limits",
        title: c.limitsTitle,
        lines: [c.limitsSubtitle, ...c.limitsGroups.flatMap((group) => [group.title, ...group.items])],
      },
      {
        id: "links",
        title: c.linksTitle,
        lines: [
          c.linksSubtitle,
          c.linksAlertMessage,
          c.linksAlertDesc,
          ...c.linkSteps.flatMap((step) => [step.title, extractDescriptionText(step.description)]),
        ],
      },
    ],
    [c]
  );

  const searchResults = useMemo(() => {
    const query = normalizeText(deferredSearch);
    if (!query) return [];

    return searchSections
      .map((section) => {
        const normalizedTitle = normalizeText(section.title);
        const matchedLines = section.lines.filter((line) => normalizeText(line).includes(query));
        const score =
          (normalizedTitle.includes(query) ? 5 : 0) +
          matchedLines.reduce((total, line) => total + (normalizeText(line).startsWith(query) ? 3 : 1), 0);

        return {
          id: section.id,
          title: section.title,
          score,
          snippets: matchedLines.slice(0, 3),
        };
      })
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title))
      .slice(0, 8);
  }, [deferredSearch, searchSections]);

  return (
    <div className={styles.page}>
      <GuideLinks start slugs={["bms-overview", "shop-team-users", "channel-setup-overview", "pos-pin-readiness", "logs-diagnostics-guide"]} />
      <Alert
        type="warning"
        showIcon
        closable
        message={<Link href="/admin/manual/clinic">{lang === "en" ? "Outpatient clinic operator guide (technical pilot)" : "คู่มือคลินิกผู้ป่วยนอกสำหรับพนักงาน (technical pilot)"}</Link>}
        description={lang === "en"
          ? "Synthetic data only. Register a patient, book and check in, sign an encounter, review NON_STOCK charges, then open Payment with the created order ID. Assign a separate clinic role first. Clinical, privacy and tax review are required before real patients."
          : "ใช้ข้อมูลสังเคราะห์เท่านั้น เริ่มจากลงทะเบียน นัดหมาย เช็กอิน ลงนามเวชระเบียน ตรวจค่าบริการ NON_STOCK แล้วเปิดหน้าชำระเงินด้วยเลขคำสั่งซื้อที่สร้าง ต้องกำหนดบทบาทคลินิกแยกก่อน และให้ผู้รับผิดชอบด้านคลินิก ข้อมูลส่วนบุคคล และภาษีตรวจรับก่อนใช้กับผู้ป่วยจริง"}
        style={{ marginBottom: 16 }}
      />
      <Alert
        type="warning"
        showIcon
        closable
        message={<Link href="/admin/manual/building-materials">{lang === "en" ? "Building materials operator guide (pilot)" : "คู่มือร้านวัสดุก่อสร้างสำหรับพนักงาน (pilot)"}</Link>}
        description={lang === "en" ? "Cement packs, sourced specs, project quotations, weighed labels and contractor credit, with current limits." : "แพ็กปูน สเปกที่มีแหล่งอ้างอิง ใบเสนอราคา ฉลากชั่ง และขายเชื่อ พร้อมข้อจำกัดปัจจุบัน"}
        style={{ marginBottom: 16 }}
      />
      <Alert
        type="info"
        showIcon
        closable
        message={<Link href="/learn">{lang === "en" ? "Public learning center — business guides plus inventory & warehouse" : "ศูนย์เรียนรู้สาธารณะ — คู่มือตามประเภทร้านและคู่มือสต็อก/คลังสินค้า"}</Link>}
        description={lang === "en" ? <>Step-by-step lessons, reading checklists and troubleshooting. The <Link href="/learn/kiosk">Kiosk pilot guide</Link> covers device setup, staff-assisted orders and current No-Go gates.</> : <>บทเรียนทีละขั้น Checklist การอ่าน และวิธีแก้ปัญหา อ่าน <Link href="/learn/kiosk">คู่มือ Kiosk (ทดลอง)</Link> สำหรับตั้งเครื่อง รับคำขอผ่านพนักงาน และเกณฑ์ No-Go ก่อนเปิดจริง</>}
      />
      <div id="hero" className={styles.heroWrap}>
        <Card className={styles.hero}>
          <Space direction="vertical" size={14} style={{ width: "100%" }}>
            <Tag color="blue" style={{ width: "fit-content", paddingInline: 12, borderRadius: 999 }}>
              {c.heroTag}
            </Tag>
            <Title className={styles.heroTitle}>{c.heroTitle}</Title>
            <Paragraph type="secondary" className={styles.heroLead}>
              {c.heroLead}
            </Paragraph>

            <Alert
              type="info"
              showIcon
              closable
              message={c.heroAlertMessage}
              description={c.heroAlertDesc}
              style={{ borderRadius: 16 }}
            />

            <Space wrap className={styles.heroCtas}>
              <Button type="primary" size="large" href="#quickstart">
                {c.heroCtaQuickstart}
              </Button>
              <Button size="large" href="#workflow">
                {c.heroCtaWorkflow}
              </Button>
              <Button size="large" href="#menus">
                {c.heroCtaMenus}
              </Button>
              <Button size="large" href="#pos">
                {c.anchors.pos}
              </Button>
              <Button size="large" icon={<DownloadOutlined />} onClick={handleDownload}>
                {c.downloadLabel}
              </Button>
            </Space>

            <Space wrap>
              {c.heroTags.map((tag) => (
                <Tag key={tag}>{tag}</Tag>
              ))}
            </Space>

            <Card className={styles.heroSearch}>
              <Space direction="vertical" size={12} style={{ width: "100%" }}>
                <Input.Search
                  allowClear
                  size="large"
                  placeholder={c.searchPlaceholder}
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                />
                <Text type="secondary">{c.searchHelp}</Text>
                {deferredSearch ? (
                  searchResults.length > 0 ? (
                    <List<SearchResult>
                      size="small"
                      dataSource={searchResults}
                      renderItem={(item) => (
                        <List.Item style={{ paddingInline: 0 }}>
                          <Card size="small" style={{ width: "100%", borderRadius: 14 }}>
                            <Space direction="vertical" size={8} style={{ width: "100%" }}>
                              <Space wrap align="center">
                                <Tag color="blue">{c.searchResultsLabel}</Tag>
                                <Text strong>{item.title}</Text>
                              </Space>
                              <List
                                size="small"
                                dataSource={item.snippets}
                                renderItem={(snippet) => (
                                  <List.Item style={{ paddingInline: 0 }}>
                                    <Text type="secondary">• {snippet}</Text>
                                  </List.Item>
                                )}
                              />
                              <div>
                                <Button type="link" href={`#${item.id}`} style={{ paddingInline: 0 }}>
                                  {c.searchOpenSection}
                                </Button>
                              </div>
                            </Space>
                          </Card>
                        </List.Item>
                      )}
                    />
                  ) : (
                    <Alert key={deferredSearch} type="warning" showIcon closable message={c.searchNoResults} style={{ borderRadius: 14 }} />
                  )
                ) : null}
              </Space>
            </Card>
          </Space>
        </Card>
        <Alert
          type="success"
          showIcon
          closable
          style={{ marginTop: 12, borderRadius: 12 }}
          message={lang === "en" ? "Phase 1: daily actions + smarter purchasing" : "Phase 1: งานวันนี้ + ซื้อของแม่นขึ้น"}
          description={lang === "en"
            ? "On Dashboard, choose a permitted branch and review demand trend, usable stock, branch policy, allocated incoming supply, anomaly evidence and matured forecast accuracy. Unallocated demand/supply stays separate. Record a lost sale to improve later evidence. AI may prepare a PO or draft transfer, but a person must confirm; receiving and stock changes remain in their normal workflows."
            : "ที่ Dashboard ให้เลือกสาขาที่มีสิทธิ์ แล้วตรวจแนวโน้ม Demand, ของพร้อมขาย, policy สาขา, ของเข้าที่ผูกสาขา, หลักฐานความผิดปกติ และความแม่นยำเมื่อ forecast ครบกำหนด Demand/PO ที่ไม่ระบุสาขาจะแสดงแยก บันทึก Lost sale เพื่อเพิ่มหลักฐานรอบถัดไป AI เตรียม PO หรือใบโอนร่างได้แต่คนต้องกด Confirm ส่วนการรับของและแก้ยอดยังทำผ่าน workflow เดิม"}
        />
        <Alert
          type="info" showIcon closable style={{ marginTop: 12, borderRadius: 12 }}
          message={lang === "en" ? "Phase 2: retention engine" : "Phase 2: Retention engine"}
          description={lang === "en"
            ? "Open Follow-up queue > Retention engine, refresh intelligence, review RFM/risk/evidence and the proposed channel, message, offer and product. Accept before contacting. Never contact HOLDOUT rows; they provide the baseline used to measure incremental conversion."
            : "เปิด Follow-up queue > Retention engine แล้วอัปเดตข้อมูล ตรวจ RFM/ความเสี่ยง/หลักฐาน รวมถึง Channel, Message, Offer และสินค้าที่ระบบเสนอ กดรับทำก่อนติดต่อ และห้ามติดต่อแถว HOLDOUT เพราะเป็น Baseline สำหรับวัด Incremental conversion"}
        />
        <Alert
          type="info" showIcon closable style={{ marginTop: 12, borderRadius: 12 }}
          message={lang === "en" ? "Retail growth review workflows" : "ขั้นตอนตรวจงานร้านค้าปลีก"}
          description={lang === "en"
            ? <>Use Getting Started for verified go-live checks and retry only failed product-import rows. Suggested PO drafts in this pilot accept one base unit per supplier unit; receiving remains separate. A return link requires an exact recent request from the customer's linked LINE account, not a staff checkbox. Process the actual POS/OMS return before reconciling the request. For retention, open <Link href="/admin/retention-campaigns">Campaign review</Link>; send the exact opt-in invitation, record the customer's exact reply, review holdout and recipients, then confirm a send. Earlier staff-asserted consent cannot authorize a send. Provider acceptance is not a delivery receipt; real sending is disabled by default.</>
            : <>ใช้หน้าเริ่มต้นเพื่อตรวจความพร้อมจากข้อมูลจริงและ retry เฉพาะแถวนำเข้าที่ผิด ร่าง PO รุ่นทดลองรองรับหนึ่งหน่วยซื้อเท่ากับหนึ่งหน่วยฐาน และการรับของทำแยก ลิงก์คำขอคืนต้องมีข้อความขอจากบัญชี LINE ของลูกค้าที่ผูกกับออร์เดอร์ ไม่ใช้ช่องติ๊กพนักงาน แล้วทำคืนจริงผ่าน POS/OMS ก่อนบันทึกผลคำขอ สำหรับ retention เปิด <Link href="/admin/retention-campaigns">ตรวจแคมเปญ</Link> ส่งคำเชิญ opt-in ตรงตัวและบันทึกคำตอบตรงตัวจากลูกค้า ตรวจกลุ่มพักไว้และผู้รับก่อนยืนยันส่ง consent เดิมที่พนักงานยืนยันเองใช้ส่งไม่ได้ ผู้ให้บริการรับข้อความไม่ใช่หลักฐานว่าลูกค้าได้รับ และค่าเริ่มต้นปิดการส่งจริง</>}
        />
        <Alert
          type="info" showIcon closable style={{ marginTop: 12, borderRadius: 12 }}
          message={lang === "en" ? "Action Center: source-linked payment and packing tasks" : "Action Center: งานสลิปและแพ็กที่ผูกกับรายการจริง"}
          description={lang === "en"
            ? "Use the source work queue to filter by status, owner, branch and due date; restricted staff see only their branches. Open the exact payment or order, resolve it through its normal workflow, then verify the task. An unresolved source cannot be marked complete. A task marked expired after resolution is not payment or shipment proof."
            : "ใช้คิวงานต้นทางกรองสถานะ ผู้รับผิดชอบ สาขาและกำหนดเสร็จ ผู้ใช้จำกัดสาขาเห็นเฉพาะสาขาที่มีสิทธิ์ เปิดสลิปหรือออร์เดอร์ที่ระบุจริงและแก้ผ่านขั้นตอนปกติ แล้วตรวจงานอีกครั้ง ต้นทางที่ยังค้างปิดงานไม่ได้ และงานที่หมดอายุหลังต้นทางคลี่คลายไม่ใช่หลักฐานรับเงินหรือส่งของ"}
        />
      </div>

      <div className={styles.layout}>
        <div className={styles.main}>
            <Section
              id="onboarding"
              title={c.onboardingTitle}
              subtitle={c.onboardingSubtitle}
            >
              <Row gutter={[14, 14]}>
                {c.onboardingCards.map((card) => (
                  <Col xs={24} md={12} key={card.title}>
                    <Card style={{ borderRadius: 16, height: "100%", background: "#fafcff" }}>
                      <Space direction="vertical" size={12} style={{ width: "100%" }}>
                        <div>
                          <Title level={4} style={{ margin: 0 }}>
                            {card.title}
                          </Title>
                          <Paragraph type="secondary" style={{ margin: "6px 0 0" }}>
                            {card.desc}
                          </Paragraph>
                        </div>

                        <List
                          size="small"
                          dataSource={card.steps}
                          renderItem={(step, index) => (
                            <List.Item style={{ paddingInline: 0, alignItems: "flex-start" }}>
                              <Text><Text strong>{index + 1}.</Text> {step}</Text>
                            </List.Item>
                          )}
                        />

                        <div>
                          <Link href={card.href}>
                            <Button type="primary" style={{ whiteSpace: "normal", height: "auto", textAlign: "left" }}>
                              {card.ctaLabel}
                            </Button>
                          </Link>
                        </div>
                      </Space>
                    </Card>
                  </Col>
                ))}
              </Row>
            </Section>

            <Section
              id="quickstart"
              title={c.quickstartTitle}
              subtitle={c.quickstartSubtitle}
            >
              <Space wrap style={{ marginBottom: 16 }}>
                <Button type={persona === "owner" ? "primary" : "default"} onClick={() => setPersona("owner")}>
                  {c.personaButtons.owner}
                </Button>
                <Button type={persona === "staff" ? "primary" : "default"} onClick={() => setPersona("staff")}>
                  {c.personaButtons.staff}
                </Button>
                <Button type={persona === "ops" ? "primary" : "default"} onClick={() => setPersona("ops")}>
                  {c.personaButtons.ops}
                </Button>
              </Space>

              <Card style={{ borderRadius: 16, background: "#fafcff" }}>
                <Space direction="vertical" size={12} style={{ width: "100%" }}>
                  <div>
                    <Title level={4} style={{ margin: 0 }}>
                      {activePersona.title}
                    </Title>
                    <Paragraph type="secondary" style={{ margin: "4px 0 0" }}>
                      {activePersona.subtitle}
                    </Paragraph>
                  </div>

                  <List
                    size="small"
                    dataSource={activePersona.items}
                    renderItem={(item, index) => (
                      <List.Item style={{ paddingInline: 0 }}>
                        <Space align="start">
                          <Tag color="blue" style={{ marginTop: 2 }}>{index + 1}</Tag>
                          <span>{item}</span>
                        </Space>
                      </List.Item>
                    )}
                  />

                  <div>
                    <Link href={PERSONA_HREF[persona]}>
                      <Button type="primary" icon={<RocketOutlined />}>
                        {activePersona.ctaLabel}
                      </Button>
                    </Link>
                  </div>
                </Space>
              </Card>
            </Section>

            <Section
              id="workflow"
              title={c.workflowTitle}
              subtitle={c.workflowSubtitle}
            >
              <Row gutter={[14, 14]}>
                <Col xs={24}>
                  <Space wrap>
                    <Button
                      type={flow === "products" ? "primary" : "default"}
                      icon={<DatabaseOutlined />}
                      onClick={() => setFlow("products")}
                    >
                      {c.flowButtons.products}
                    </Button>
                    <Button
                      type={flow === "orders" ? "primary" : "default"}
                      icon={<ShoppingCartOutlined />}
                      onClick={() => setFlow("orders")}
                    >
                      {c.flowButtons.orders}
                    </Button>
                    <Button
                      type={flow === "payment" ? "primary" : "default"}
                      icon={<CreditCardOutlined />}
                      onClick={() => setFlow("payment")}
                    >
                      {c.flowButtons.payment}
                    </Button>
                    <Button
                      type={flow === "shipping" ? "primary" : "default"}
                      icon={<TruckOutlined />}
                      onClick={() => setFlow("shipping")}
                    >
                      {c.flowButtons.shipping}
                    </Button>
                  </Space>
                </Col>

                <Col xs={24}>
                  <Card style={{ borderRadius: 16 }}>
                    <Space direction="vertical" size={14} style={{ width: "100%" }}>
                      <div>
                        <Title level={4} style={{ margin: 0 }}>
                          {activeFlow.title}
                        </Title>
                        <Paragraph type="secondary" style={{ margin: "6px 0 0" }}>
                          {activeFlow.path}
                        </Paragraph>
                      </div>

                      <Alert key={flow} type="success" showIcon closable message={activeFlow.summary} style={{ borderRadius: 14 }} />

                      <Space wrap>
                        {activeFlow.tags.map((tag) => (
                          <Tag key={tag} color="blue">
                            {tag}
                          </Tag>
                        ))}
                      </Space>

                      <List
                        size="small"
                        bordered
                        style={{ borderRadius: 14 }}
                        dataSource={activeFlow.checks}
                        renderItem={(item) => <List.Item>{item}</List.Item>}
                      />
                    </Space>
                  </Card>
                </Col>
              </Row>
            </Section>

            <Section
              id="archetypes"
              title={c.archetypesTitle}
              subtitle={c.archetypesSubtitle}
            >
              <Space direction="vertical" size={16} style={{ width: "100%" }}>
                <Alert
                  type="info"
                  showIcon
                  closable
                  style={{ borderRadius: 14 }}
                  message={c.archetypeAlertMessage}
                  description={c.archetypeAlertDesc}
                />

                <Row gutter={[14, 14]}>
                  {c.archetypeExamples.map((item, index) => (
                    <Col xs={24} key={ARCHETYPE_KEYS[index]}>
                      <Card style={{ borderRadius: 16 }}>
                        <Space direction="vertical" size={10} style={{ width: "100%" }}>
                          <Space wrap style={{ maxWidth: "100%" }}>
                            <Tag color="blue">{item.label}</Tag>
                            <Tag style={{ whiteSpace: "normal", height: "auto", lineHeight: 1.5, maxWidth: "100%" }}>
                              {item.focus}
                            </Tag>
                          </Space>
                          <div>
                            <Text strong>{c.archetypeCustomerAskLabel}</Text>
                            <Paragraph style={{ margin: "6px 0 0" }}>{item.customerAsk}</Paragraph>
                          </div>
                          <div>
                            <Text strong>{c.archetypeAiReplyLabel}</Text>
                            <Paragraph type="secondary" style={{ margin: "6px 0 0" }}>
                              {item.aiReply}
                            </Paragraph>
                          </div>
                          <div>
                            <Text strong>{c.archetypeBackendFlowLabel}</Text>
                            <Paragraph style={{ margin: "6px 0 0" }}>{item.backendFlow}</Paragraph>
                          </div>
                          <Text type="secondary">
                            {c.archetypeWhyLabel} {item.whyItFits}
                          </Text>
                        </Space>
                      </Card>
                    </Col>
                  ))}
                </Row>
              </Space>
            </Section>

            <Section
              id="coupons"
              title={c.couponsTitle}
              subtitle={c.couponsSubtitle}
            >
              <Space direction="vertical" size={16} style={{ width: "100%" }}>
                <Alert
                  type="info"
                  showIcon
                  closable
                  style={{ borderRadius: 14 }}
                  message={c.couponAlertMessage}
                  description={c.couponAlertDesc}
                />

                <Card style={{ borderRadius: 16, background: "#fafcff" }}>
                  <Space direction="vertical" size={10} style={{ width: "100%" }}>
                    <Title level={4} style={{ margin: 0 }}>{c.couponStepsTitle}</Title>
                    <Steps direction="vertical" current={-1} items={c.couponSteps} />
                  </Space>
                </Card>

                <Row gutter={[14, 14]}>
                  <Col xs={24} lg={12}>
                    <Card style={{ borderRadius: 16, height: "100%" }}>
                      <Space direction="vertical" size={10} style={{ width: "100%" }}>
                        <Title level={4} style={{ margin: 0 }}>{c.couponWhereToSeeTitle}</Title>
                        <List
                          size="small"
                          dataSource={c.couponWhereToSee}
                          renderItem={(item) => (
                            <List.Item style={{ paddingInline: 0 }}>
                              <Text type="secondary">• {item}</Text>
                            </List.Item>
                          )}
                        />
                      </Space>
                    </Card>
                  </Col>
                  <Col xs={24} lg={12}>
                    <Card style={{ borderRadius: 16, height: "100%" }}>
                      <Space direction="vertical" size={10} style={{ width: "100%" }}>
                        <Title level={4} style={{ margin: 0 }}>{c.couponWalletStatesTitle}</Title>
                        <List
                          size="small"
                          dataSource={c.couponWalletMeanings}
                          renderItem={(meaning, index) => {
                            const state = COUPON_WALLET_STATES[index];
                            return (
                              <List.Item style={{ paddingInline: 0 }}>
                                <Space direction="vertical" size={2}>
                                  <Tag color={state === "REDEEMED" ? "green" : state === "RESERVED" ? "purple" : state === "EXPIRED" ? "orange" : state === "REVOKED" ? "red" : "blue"}>
                                    {state}
                                  </Tag>
                                  <Text type="secondary">{meaning}</Text>
                                </Space>
                              </List.Item>
                            );
                          }}
                        />
                      </Space>
                    </Card>
                  </Col>
                </Row>

                <Card style={{ borderRadius: 16 }}>
                  <Space direction="vertical" size={10} style={{ width: "100%" }}>
                    <Title level={4} style={{ margin: 0 }}>{c.couponConditionsTitle}</Title>
                    <List
                      size="small"
                      bordered
                      style={{ borderRadius: 14 }}
                      dataSource={c.couponConditions}
                      renderItem={(item, index) => (
                        <List.Item>
                          <Space direction="vertical" size={2}>
                            <Text strong>{COUPON_CONDITION_CODES[index]}</Text>
                            <Text type="secondary">
                              {c.couponConditionLabel} {item.condition}
                            </Text>
                            <Text>{item.result}</Text>
                          </Space>
                        </List.Item>
                      )}
                    />
                  </Space>
                </Card>

                <Card style={{ borderRadius: 16 }}>
                  <Space direction="vertical" size={10} style={{ width: "100%" }}>
                    <Title level={4} style={{ margin: 0 }}>{c.couponGapsTitle}</Title>
                    <List
                      size="small"
                      dataSource={c.couponGaps}
                      renderItem={(item) => (
                        <List.Item style={{ paddingInline: 0 }}>
                          <Text type="secondary">• {item}</Text>
                        </List.Item>
                      )}
                    />
                  </Space>
                </Card>
              </Space>
            </Section>

            <Section
              id="pos"
              title={c.posTitle}
              subtitle={c.posSubtitle}
            >
              <Space direction="vertical" size={16} style={{ width: "100%" }}>
                <Alert type="info" showIcon closable
                  message={<Link href="/admin/tax-documents">{t("tax_requests.title")}</Link>}
                  description={<>{t("tax_requests.manual")}<p>{t("tax_requests.email_manual")}</p></>}/>
                <Alert
                  type="warning"
                  showIcon
                  closable
                  style={{ borderRadius: 14 }}
                  message={c.posAlertMessage}
                  description={c.posAlertDesc}
                />

                <Card style={{ borderRadius: 16, background: "#fafcff" }}>
                  <Space direction="vertical" size={10} style={{ width: "100%" }}>
                    <Title level={4} style={{ margin: 0 }}>{c.posBeforeOpenTitle}</Title>
                    <Steps direction="vertical" current={-1} items={c.posBeforeOpenSteps} />
                  </Space>
                </Card>

                <div>
                  <Title level={4} style={{ margin: "0 0 12px" }}>{c.posDailyTitle}</Title>
                  <Row gutter={[14, 14]}>
                    {c.posGuideCards.map((item) => (
                      <Col xs={24} xl={12} key={item.title}>
                        <Card style={{ borderRadius: 16, height: "100%" }}>
                          <Space direction="vertical" size={8} style={{ width: "100%" }}>
                            <Title level={5} style={{ margin: 0 }}>{item.title}</Title>
                            <Text type="secondary">{item.desc}</Text>
                            <List
                              size="small"
                              dataSource={item.steps}
                              renderItem={(step, index) => (
                                <List.Item style={{ paddingInline: 0, alignItems: "flex-start" }}>
                                  <Text><Text strong>{index + 1}.</Text> {step}</Text>
                                </List.Item>
                              )}
                            />
                            {item.warning ? (
                              <Alert type="warning" showIcon closable message={item.warning} style={{ borderRadius: 12 }} />
                            ) : null}
                          </Space>
                        </Card>
                      </Col>
                    ))}
                  </Row>
                </div>

                <Row gutter={[14, 14]}>
                  <Col xs={24} lg={12}>
                    <Card title={c.posPermissionsTitle} style={{ borderRadius: 16, height: "100%" }}>
                      <List
                        size="small"
                        dataSource={c.posPermissions}
                        renderItem={(item) => (
                          <List.Item style={{ paddingInline: 0 }}>
                            <Text type="secondary">• {item}</Text>
                          </List.Item>
                        )}
                      />
                    </Card>
                  </Col>
                  <Col xs={24} lg={12}>
                    <Card title={c.posBoundariesTitle} style={{ borderRadius: 16, height: "100%" }}>
                      <List
                        size="small"
                        dataSource={c.posBoundaries}
                        renderItem={(item) => (
                          <List.Item style={{ paddingInline: 0 }}>
                            <Text type="secondary">• {item}</Text>
                          </List.Item>
                        )}
                      />
                    </Card>
                  </Col>
                </Row>

                <Space wrap>
                  <Link href={ROUTES.pos}><Button type="primary">{c.posOpenLabels[0]}</Button></Link>
                  <Link href={ROUTES.posDevices}><Button>{c.posOpenLabels[1]}</Button></Link>
                  <Link href={ROUTES.posReadiness}><Button>{c.posOpenLabels[2]}</Button></Link>
                  <Link href={ROUTES.loyalty}><Button>{c.posOpenLabels[3]}</Button></Link>
                  <Link href={ROUTES.commission}><Button>{c.posOpenLabels[4]}</Button></Link>
                  <Link href="/admin/operations"><Button>{t("operation_checklists.title")}</Button></Link>
                </Space>
                <Alert closable type="info" showIcon message={t('operation_quality.tab')} description={<><p>{t('operation_quality.scope')}</p><p>{t('operation_quality.workflow')}</p><p>{t('operation_quality.edit_hint')}</p><p>{t('operation_quality.trace_limits')}</p></>}/>
                <Alert closable type="info" showIcon message={t("operation_checklists.safety_hint")}
                  description={lang === "en"
                    ? "Operations: create a branch template, publish it, then create or schedule a run. Staff record each item and attach photos, then submit for review. Failed checks create corrective actions; resolve and verify them before approval. Published versions and previous results are preserved. Separate-review templates require a different person. New template versions pause previous schedules. The workspace shows overdue work and refreshes every 30 seconds."
                    : "งานประจำร้าน: สร้างต้นแบบแยกสาขา เปิดใช้ แล้วสร้างงานหรือตั้งตารางเวลา พนักงานบันทึกแต่ละข้อและแนบรูปก่อนส่งตรวจ ข้อที่ไม่ผ่านจะสร้างงานแก้ไข ต้องแก้ไขและตรวจรับก่อนอนุมัติ checklist เก็บเวอร์ชันต้นแบบและผลเดิมไว้เสมอ ต้นแบบที่กำหนดผู้ตรวจคนละคนจะตรวจรับงานตัวเองไม่ได้ การเปิดเวอร์ชันใหม่หยุดตารางเดิม หน้างานแสดงงานเกินกำหนดและรีเฟรชทุก 30 วินาที"} />
                <Alert closable type="info" showIcon message={t("operation_checklists.followup")}
                  description={<><p>{t("operation_checklists.followup_hint")}</p><p>{t("operation_checklists.policy_hint")}</p><p>{t("operation_checklists.escalation_hint")}</p><p>{t("operation_checklists.report_hint")}</p></>} />
                <Alert closable type="info" showIcon message={t("operation_team.tab")}
                  description={<><p>{t("operation_team.hint")}</p><p>{lang==='en'?'Team shifts: create a duty code, person and start/end at a branch, review and publish. Select duty assignment when creating a checklist or schedule; the occurrence time selects exactly one eligible person, otherwise the work stays unassigned. Prepare a handover, refresh stale source items, submit, then let the recipient receive. Transferring an original task is a separate confirmed manager action and retains its due time. Select branch and Bangkok day to compare live manager counts with the last confirmed snapshot; confirm again with a note when needed.': 'กะทีมงาน: เพิ่มรหัสหน้าที่ คนและเวลาเริ่ม/จบแยกสาขา ตรวจแล้วเผยแพร่ เมื่อสร้างงานหรือตาราง Checklist เลือกมอบหมายตามหน้าที่ ระบบเลือกผู้มีสิทธิ์หนึ่งคน ณ เวลารอบงาน หากไม่พบหรือพบหลายคนจะคงงานยังไม่มอบหมาย เตรียมใบส่งมอบ ดึงรายการใหม่เมื่อข้อมูลเปลี่ยน แล้วส่งให้ผู้รับรับทราบ การโอนงานต้นฉบับเป็นคำสั่งผู้จัดการแยกและคงกำหนดส่งเดิม เลือกสาขาและวันกรุงเทพฯ เพื่อเทียบสรุปล่าสุดกับสรุปที่เคยยืนยัน และยืนยันครั้งใหม่พร้อมบันทึกเมื่อต้องการ'}</p><p>{t('operation_team.supervisor_hint')}</p><p>{t('operation_team.review_hint')}</p></>}/>
                <Alert closable type="info" showIcon message={t('operation_material.tab')} description={<><p>{t('operation_material.planning_only')}</p><p>{t('operation_material.expiry_policy')}</p><p>{t('operation_material.review_hint')}</p><p>{t('operation_material.request_hint')}</p><p>{t('operation_material.live_hint')}</p><p>{t('operation_material.live_unavailable')}</p></>}/>
                <Alert closable type="info" showIcon message={t('operation_production.tab')} description={<><p>{t('operation_production.output_hint')}</p><p>{t('operation_production.factory_bom_hint')}</p><p>{t('operation_production.demand_hint')}</p><p>{t('operation_production.qc_policy_hint')}</p><p>{t('operation_production.machine_evidence_hint')}</p><p>{t('operation_production.catalog_search_hint')}</p><p>{t('operation_production.scope')}</p><p>{t('operation_production.duty_hint')}</p><p>{t('operation_production.posting_hint')}</p><p>{t('operation_production.cost_hint')}</p><p>{t('operation_production.waste_hint')}</p><p>{t('operation_production.expiry_hint')}</p></>}/>
                <Alert closable type="info" showIcon message={t('operation_improvement.tab')} description={<><p>{t('operation_improvement.scope_hint')}</p><p>{t('operation_improvement.carry_hint')}</p><p>{t('operation_improvement.readiness_hint')}</p><p>{t('operation_improvement.close_hint')}</p><p>{t('operation_improvement.cohort_hint')}</p><p>{t('operation_improvement.immutable_hint')}</p><p>{t('operation_improvement.review_task_hint')}</p></>}/>
              </Space>
            </Section>

            <Section
              id="menus"
              title={c.menusTitle}
              subtitle={c.menusSubtitle}
            >
              <Row gutter={[14, 14]}>
                {c.menuCards.map((item, index) => (
                  <Col xs={24} md={12} key={MENU_META[index].key}>
                    <Card style={{ borderRadius: 16, height: "100%" }}>
                      <Space direction="vertical" size={10} style={{ width: "100%" }}>
                        <Space>
                          <Tag
                            color="blue"
                            icon={MENU_META[index].icon}
                            style={{ whiteSpace: "normal", height: "auto", lineHeight: 1.4, display: "inline-flex", alignItems: "flex-start" }}
                          >
                            <span style={{ whiteSpace: "normal", wordBreak: "break-word" }}>{item.title}</span>
                          </Tag>
                        </Space>
                        <Paragraph style={{ margin: 0 }}>{item.desc}</Paragraph>
                        <List
                          size="small"
                          dataSource={item.bullets}
                          renderItem={(bullet) => (
                            <List.Item style={{ paddingInline: 0 }}>
                              <Text type="secondary">• {bullet}</Text>
                            </List.Item>
                          )}
                        />
                        <div>
                          <Link href={MENU_META[index].href}>
                            <Button style={{ whiteSpace: "normal", height: "auto", textAlign: "left" }}>
                              {c.menuOpenPagePrefix} {item.title}
                            </Button>
                          </Link>
                        </div>
                      </Space>
                    </Card>
                  </Col>
                ))}
              </Row>

              <Alert
                type="warning"
                showIcon
                closable
                style={{ marginTop: 16, borderRadius: 14 }}
                message={c.menuGroupingAlertMessage}
                description={c.menuGroupingAlertDesc}
              />
            </Section>

            <Section
              id="sidebarMap"
              title={c.sidebarMapTitle}
              subtitle={c.sidebarMapSubtitle}
            >
              <Space direction="vertical" size={16} style={{ width: "100%" }}>
                {c.sidebarMapGroups.map((group) => (
                  <Card key={group.title} style={{ borderRadius: 16 }}>
                    <Space direction="vertical" size={10} style={{ width: "100%" }}>
                      <Title level={4} style={{ margin: 0 }}>
                        {group.title}
                      </Title>
                      <List
                        size="small"
                        dataSource={group.items}
                        renderItem={(item) => (
                          <List.Item style={{ paddingInline: 0 }}>
                            <Space direction="vertical" size={4} style={{ width: "100%" }}>
                              <Link href={item.href}>
                                <Button type="link" style={{ paddingInline: 0, whiteSpace: "normal", height: "auto", textAlign: "left" }}>
                                  {item.label}
                                </Button>
                              </Link>
                              <Text type="secondary">{item.note}</Text>
                            </Space>
                          </List.Item>
                        )}
                      />
                    </Space>
                  </Card>
                ))}
              </Space>
            </Section>

            <Section
              id="faq"
              title={c.faqTitle}
              subtitle={c.faqSubtitle}
            >
              <List
                itemLayout="vertical"
                dataSource={c.helpRows}
                renderItem={(row) => (
                  <List.Item style={{ paddingInline: 0 }}>
                    <Card style={{ borderRadius: 14 }}>
                      <Space direction="vertical" size={6} style={{ width: "100%" }}>
                        <Text strong>{row.title}</Text>
                        <Text type="secondary">{row.answer}</Text>
                      </Space>
                    </Card>
                  </List.Item>
                )}
              />
            </Section>

            <Section
              id="limits"
              title={c.limitsTitle}
              subtitle={c.limitsSubtitle}
            >
              <Row gutter={[14, 14]}>
                {c.limitsGroups.map((group) => (
                  <Col xs={24} lg={12} key={group.title}>
                    <Card title={group.title} style={{ borderRadius: 16, height: "100%" }}>
                      <List
                        size="small"
                        dataSource={group.items}
                        renderItem={(item) => (
                          <List.Item style={{ paddingInline: 0 }}>
                            <Text type="secondary">• {item}</Text>
                          </List.Item>
                        )}
                      />
                    </Card>
                  </Col>
                ))}
              </Row>
            </Section>

            <Section
              id="links"
              title={c.linksTitle}
              subtitle={c.linksSubtitle}
            >
              <Steps direction="vertical" current={-1} items={c.linkSteps} />

              <Alert
                type="info"
                showIcon
                closable
                style={{ marginTop: 12, borderRadius: 14 }}
                message={c.linksAlertMessage}
                description={c.linksAlertDesc}
              />
            </Section>
        </div>

        <div className={styles.side}>
          <div className={styles.toc}>
            <Card title={c.sidebarTocTitle} style={{ borderRadius: 18 }}>
              <div className={styles.tocScroll}>
                <Anchor affix={false} items={anchorItems} />
              </div>
            </Card>
          </div>

          <div className={styles.rail}>
            <Card title={c.sidebarShortcutsTitle} style={{ borderRadius: 18 }}>
              <Space direction="vertical" size={10} style={{ width: "100%" }}>
                {c.sidebarShortcuts.map((shortcut) => (
                  <Link href={shortcut.href} key={shortcut.href}>
                    <Button block icon={shortcut.icon}>
                      {shortcut.label}
                    </Button>
                  </Link>
                ))}
              </Space>
            </Card>

            <Card title={c.sidebarNextTitle} style={{ borderRadius: 18 }}>
              <List
                size="small"
                dataSource={c.sidebarNextItems}
                renderItem={(item) => (
                  <List.Item style={{ paddingInline: 0 }}>
                    <Text type="secondary">• {item}</Text>
                  </List.Item>
                )}
              />
            </Card>
          </div>
        </div>
      </div>

      <div className={styles.footNote}>
        <Space direction="vertical" size={8} style={{ width: "100%" }}>
          <Title level={4} style={{ margin: 0 }}>
            {c.noteTitle}
          </Title>
          <Paragraph type="secondary" style={{ margin: 0 }}>
            {c.noteBody}
          </Paragraph>
          <Space wrap>
            <Tag icon={<ShopOutlined />}>{c.noteTags[0]}</Tag>
            <Tag icon={<DashboardOutlined />}>{c.noteTags[1]}</Tag>
            <Tag icon={<FileSearchOutlined />}>{c.noteTags[2]}</Tag>
            <Tag icon={<ApiOutlined />}>{c.noteTags[3]}</Tag>
          </Space>
        </Space>
      </div>
    </div>
  );
}
