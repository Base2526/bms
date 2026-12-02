"use client";

import React, { useMemo } from "react";
import { Badge, Card, Col, Divider, Row, Space, Tag, Timeline, Typography } from "antd";
import type { TimelineProps } from "antd";
import {
  AlertOutlined,
  BarChartOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  FileProtectOutlined,
  FileTextOutlined,
  MobileOutlined,
  RocketOutlined,
  SafetyCertificateOutlined,
  SearchOutlined,
  ShareAltOutlined,
  ShopOutlined,
  TeamOutlined,
} from "@ant-design/icons";
import { useI18n } from "@/lib/i18nContext";
import { resolveBilingual } from "@/lib/static-page-i18n";

const { Title, Text, Paragraph } = Typography;

type Status = "done" | "in_progress" | "planned";
type CapabilityStatus = "implemented" | "limited";

type CapabilityGroup = {
  id: string;
  title: string;
  status: CapabilityStatus;
  features: string[];
};

type MarketPackage = {
  id: string;
  title: string;
  summary: string;
  bullets: string[];
  tag?: string;
};

type RoadmapItem = {
  id: string;
  quarter: string;
  title: string;
  status: Status;
  goals: string[];
  deliverables: string[];
  tags?: string[];
  icon?: React.ReactNode;
};

type RoadmapPageContent = {
  labels: {
    pageTitle: string;
    subtitle: string;
    done: string;
    inProgress: string;
    planned: string;
    progressLabel: string;
    releaseNote: string;
    keyObjectives: string;
    objectives: string[];
    notes: string;
    recommendTag: string;
    notesText: string;
    tip1: string;
    tip2: string;
    availableNow: string;
    availableNowNote: string;
    available: string;
    limited: string;
    intelligenceLayers: string;
    layers: Array<{ color: string; text: string }>;
    packages: string;
    packagesNote: string;
    packageIncludes: string;
    roadmap: string;
    status: string;
    goals: string;
    deliverables: string;
  };
  capabilities: CapabilityGroup[];
  packages: MarketPackage[];
  items: Array<Omit<RoadmapItem, "icon">>;
};

const ROADMAP_CONTENT: { en: RoadmapPageContent; th: RoadmapPageContent } = {
  en: {
    labels: {
      pageTitle: "BMS POS+ Product Roadmap",
      subtitle:
        "A delivery roadmap connecting POS, online commerce, inventory, and CRM into a digital business advisor that tells each store what to do next.",
      done: "Built in source",
      inProgress: "Building / verifying",
      planned: "Planned only",
      progressLabel: "Before a shop can use it",
      releaseNote: "A source milestone needs an exact release commit, target schema and configuration, boundary tests, a tenant pilot, and operator approval. Each gate is recorded separately.",
      keyObjectives: "Product principles",
      objectives: [
        "Data -> Insight -> Recommended action -> Verified business outcome",
        "Prioritize the few actions that protect cash, stock, customers, and margin",
        "Explain every recommendation with evidence, expected impact, and confidence",
        "Keep sensitive actions human-confirmed and measure whether each action worked",
      ],
      notes: "Delivery model",
      recommendTag: "Important",
      notesText:
        "Reviewed against the repository on December 2, 2026. Q1–Q9 are workstreams, not calendar quarters or delivery dates. Built in source does not mean enabled for every shop. Target migrations, permissions, database and browser checks, provider or hardware pilots, and release approval are separate gates.",
      tip1:
        "Start with deterministic rules and verified data; add model-generated explanations only after the recommendation can be reproduced.",
      tip2:
        "Measure action acceptance, completion, and business impact so recommendations improve instead of becoming another alert feed.",
      availableNow: "Implemented in the BMS POS+ repository",
      availableNowNote:
        "Source implementation does not promise availability for a particular shop. Check its plan, configuration, permissions, target schema and pilot evidence before use.",
      available: "Built in source",
      limited: "Limited / verification pending",
      intelligenceLayers: "Built and planned intelligence layers",
      layers: [
        { color: "red", text: "Today's Action Center" },
        { color: "orange", text: "Smart reorder and stock-out risk" },
        { color: "gold", text: "Slow-moving, dead-stock, and expiry actions" },
        { color: "cyan", text: "At-risk customer and comeback actions" },
        { color: "blue", text: "RFM and next-best-offer" },
        { color: "green", text: "Planned: profit and margin diagnosis" },
        { color: "geekblue", text: "Planned: basket and cross-sell opportunities" },
        { color: "magenta", text: "Planned: promotion, pricing, and scenario simulation" },
      ],
      packages: "Pilot themes",
      packagesNote:
        "Use these as pilot conversation themes. Confirm each shop's data, plan and rollout evidence before making a delivery or savings claim.",
      packageIncludes: "Includes",
      roadmap: "Delivery roadmap",
      status: "Status",
      goals: "Goals",
      deliverables: "Definition of done",
    },
    capabilities: [
      {
        id: "channels-ai",
        title: "Omnichannel inbox and AI",
        status: "implemented",
        features: [
          "LINE, Facebook, Instagram, TikTok, and Web inbound channels with a unified inbox",
          "Customer 360, identities across channels, assignments, notes, tags, attachments, and search",
          "Customer AI workflow and staff assistant using permission-aware approved tools",
          "Work assistant on every back-office page: how-to guidance for every menu, what the system supports, and live data or actions your permissions already allow",
          "Answers are grounded in a verified bilingual capability and guide catalog, so the assistant states what is implemented rather than guessing; the register gets the same guidance offline",
          "AI quality review, usage/cost accounting, provider health, channel health, and failure alerts",
        ],
      },
      {
        id: "commerce-crm",
        title: "Commerce, CRM, and repeat sales",
        status: "implemented",
        features: [
          "Products, variants, categories, brands, galleries, and CSV/XLSX bulk import",
          "CRM merge, orders, staff reorder, coupons, and consent-based restock notifications",
          "Signed customer checkout, payment workflow, and advisory AI slip verification",
          "Shipping records, packing, labels, tracking events, follow-up automation, membership, and loyalty",
        ],
      },
      {
        id: "inventory-purchase",
        title: "Inventory and purchasing",
        status: "implemented",
        features: [
          "Current, reserved, and available stock with an append-only movement history",
          "Supplier purchase orders and retry-safe receiving at admin and POS surfaces",
          "Two-step branch transfers and snapshot-difference stock counts",
          "Locations, FEFO lots, product packs, barcode scanning, and serial-number controls",
        ],
      },
      {
        id: "pos-tax",
        title: "POS and Thai tax",
        status: "implemented",
        features: [
          "Counter sales, returns, refunds, voids, parked bills, discounts, and split payments",
          "Cashier PIN permissions, shifts, drawer movements, and X/Z reports",
          "Member lookup, loyalty, PO receiving, barcode scanning, product packs, FEFO lots, and serial controls",
          "VAT invoices, credit notes, cash rounding, whole-bill serial checks, and idempotent settlement",
          "One BMS POS+ product: Cloud is authoritative, with mobile Emergency Offline Mode for plain retail cash sales",
        ],
      },
      {
        id: "vertical-operations",
        title: "Restaurant and board-game operations",
        status: "implemented",
        features: [
          "Restaurant floor, dine-in and takeaway checks, kitchen rounds, QR proposals, service calls, waitlist, and POS settlement",
          "Board-game zones and tables, open-ended or fixed-duration sessions, time alerts, participant rates, and split billing groups",
          "Playable game titles and physical copies with checkout, return, condition, and missing-parts workflows",
          "Board-game POS settlement and receipts plus opt-in nearby-cafe discovery with aggregate availability only",
        ],
      },
      {
        id: "reports-automation",
        title: "Reports and automation",
        status: "implemented",
        features: [
          "Sales, inventory, customer, and profit-estimate dashboards",
          "Generated XLSX, CSV, and PDF reports plus an AI report generator",
          "Email, Slack, and LINE sales-digest workflow and a heuristic follow-up queue",
          "Heuristic demand forecast, stock-out prediction, and purchase-order suggestions",
        ],
      },
      {
        id: "platform-control",
        title: "SaaS administration and control",
        status: "implemented",
        features: [
          "Self-serve signup, shop archetypes, sample data, plans, and tenant isolation",
          "Staff management, RBAC, RLS, audit log, revision history, and tenant drill-down",
          "User language/theme profiles, support tickets, and platform administration",
          "Operations schedule, job-run history, system health, and daily AI log triage",
        ],
      },
      {
        id: "limited",
        title: "Built foundation with external verification pending",
        status: "limited",
        features: [
          "Shopee/Lazada inbound webhooks are beta; real Open Platform signature verification is pending",
          "Flash/Kerry booking, tracking, and label safety layer is built; live merchant adapters are pending",
          "Pharmacy intake and e-Tax submission queue are flag-gated; licensed/provider verification is required",
          "ESC/POS/WebUSB and mobile printer, scanner, drawer, and push integrations still need real hardware verification; on the public live dashboard only the live-stream viewer, conversion, and comment tiles are still sample numbers",
          "Retail Local is a self-hosted technical pilot, not a commercial or GA release; Desktop Emergency Offline Mode, signed installers and outage evidence remain rollout work",
          "Advanced POS features including blind close, price tiers, blind returns, commission, promotions, bundles, store credit, and deposits passed development verification but await production migrations",
          "Restaurant and food/beverage customer kiosks are No-Go assisted pilots: guests propose, staff accept and take payment at POS; restored-DB, physical device and release acceptance remain open. Restaurant QR self-checkout has no live payment provider",
          "Outpatient clinic is a flag-disabled single-branch technical pilot on synthetic data; clinical, privacy, tax and end-to-end acceptance remain open",
        ],
      },
    ],
    packages: [
      {
        id: "phase1",
        title: "Phase 1 - Daily Action + Inventory Cashflow",
        summary: "Know what to do today and buy the right stock with confidence.",
        tag: "Pilot theme",
        bullets: [
          "Pilot Q1 Today's Action Center with Q2 Inventory Intelligence where shop data and permissions are ready",
          "Start with owner-facing daily priorities; measure stock-outs and tied-up inventory during a pilot",
          "Record a baseline and compare outcomes before offering this to more shops",
        ],
      },
      {
        id: "phase2",
        title: "Phase 2 - Customer Retention Engine",
        summary: "Bring valuable customers back with targeted next-best actions.",
        bullets: [
          "Use Q3 once customer identity coverage and purchase history are reliable enough",
          "Position as growth on top of a stable operations and inventory base",
        ],
      },
      {
        id: "phase3",
        title: "Phase 3 - Profit Diagnosis and Growth Simulation",
        summary: "Explain margin shifts and test pricing or promotion decisions before committing.",
        bullets: [
          "Q4 is a planned capability; existing profit estimates and isolated price planning do not complete it",
          "Review data quality and contribution-margin assumptions before promising a scenario result",
        ],
      },
    ],
    items: [
      {
        id: "q1",
        quarter: "Q1 - First release",
        title: "Today's Action Center",
        status: "done",
        tags: ["killer-feature", "phase-1", "action-center", "measurement"],
        goals: [
          "Give the owner one prioritized list of what the store should do today",
          "Turn existing alerts and operational signals into traceable, measurable actions",
        ],
        deliverables: [
          "Unified action feed for POS exceptions, stock, margin, retention, sales opportunity, and operational risk",
          "Priority, evidence, expected impact, confidence, owner, due date, and deep link on every action",
          "Action lifecycle: new, accepted, completed, dismissed, and expired, with reason and audit trail",
          "Baseline metrics: acceptance, completion, time-to-action, and measured outcome",
        ],
      },
      {
        id: "q2",
        quarter: "Q2 - Inventory intelligence",
        title: "Buy the right stock and release trapped cash",
        status: "done",
        tags: ["phase-1", "inventory", "cash-flow", "reorder"],
        goals: [
          "Reduce stock-outs without creating excess stock",
          "Identify slow-moving, dead, and expiring inventory early enough to act",
        ],
        deliverables: [
          "Stock-out date, reorder quantity, safety stock, lead-time, and demand-trend recommendations using POS and online sales",
          "Slow-moving and dead-stock classification with markdown, bundle, transfer, or discontinue actions",
          "Expiry-aware actions using FEFO lots where lot data is available",
          "Lost-sales and restock-demand feedback loop to improve purchase suggestions",
        ],
      },
      {
        id: "q3",
        quarter: "Q3 - Customer retention",
        title: "Bring valuable customers back",
        status: "done",
        tags: ["crm", "rfm", "retention"],
        goals: [
          "Detect customers whose buying rhythm has changed before they are lost",
          "Give staff a specific next-best action instead of a generic customer list",
        ],
        deliverables: [
          "RFM segments, customer value, expected return window, and at-risk scoring across identified POS and online purchases",
          "Comeback queue with recommended channel, message, offer, and reason",
          "Next-best-product suggestions based on verified purchase history and basket patterns",
          "Campaign holdout and conversion tracking to measure incremental retention impact",
        ],
      },
      {
        id: "q4",
        quarter: "Q4 - Profit and growth",
        title: "Diagnose profit and simulate growth decisions",
        status: "planned",
        tags: ["profit", "growth", "simulation"],
        goals: [
          "Explain why sales or profit changed and which controllable factor matters most",
          "Help owners test pricing and promotion decisions before committing",
        ],
        deliverables: [
          "Revenue and margin variance diagnosis by product, category, branch, sales channel, and time window",
          "Frequently-bought-together, cross-sell, and missed-opportunity insights",
          "Promotion ROI and contribution-margin measurement",
          "Human-confirmed price recommendations and what-if scenarios with assumptions shown",
        ],
      },
      {
        id: "q5",
        quarter: "Q5 - Board game cafe",
        title: "Timed table play and game-library operations",
        status: "done",
        tags: ["board-game", "pos", "membership", "discovery"],
        goals: [
          "Operate tables, time, participants, member rates, and playable game copies without mixing those concerns into product inventory",
          "Settle frozen time charges through the existing POS and publish nearby-cafe discovery only when each branch opts in",
        ],
        deliverables: [
          "Tenant/branch-scoped zones, tables, hourly rates, sessions, participant billing groups, alerts, overrides, and cancellation",
          "Game title/copy library with checkout, return, issue, condition, and availability states",
          "Atomic POS settlement with receipt/reprint service lines and retry-safe session linkage",
          "Bilingual admin operations, dev fixtures, and a rate-limited public nearby-cafe directory exposing only published aggregate data",
        ],
      },
      {
        id: "q6",
        quarter: "Q6 - POS mobile",
        title: "POS mobile app (iOS/Android)",
        status: "in_progress",
        tags: ["pos", "mobile", "cashier", "realtime"],
        goals: [
          "Run retail, restaurant, board-game, shift, and branch workflows on phones and tablets through the existing device-token + cashier PIN model",
          "Finish native hardware and release verification without duplicating pricing, tax, stock, or authorization logic",
        ],
        deliverables: [
          "Done: bare React Native app with generated Apollo operations, device pairing, PIN/RBAC, retail and restaurant workflows, returns, shifts, and named realtime invalidation",
          "Done: stable idempotency keys survive unknown network outcomes for money and stock actions",
          "Done: encrypted Emergency Offline Mode for plain retail cash sales, with server revalidation before a real receipt exists",
          "Done: Q6B feature parity for Board Game tables/time/members/game loans/POS checkout plus branch Stock Transfer and snapshot-delta Stock Count",
          "Remaining: real-device printer, scanner, cash-drawer, push, and pharmacy-evidence integration verification",
          "Remaining: internal TestFlight / Play distribution and production recovery/load evidence",
        ],
      },
      {
        id: "q7",
        quarter: "Q7 - Insurance discovery",
        title: "Explore whether an insurance workflow belongs in BMS",
        status: "planned",
        tags: ["insurance", "discovery", "regulatory-review"],
        goals: [
          "Validate the business need, licensed roles and regulatory scope with qualified reviewers",
          "Decide whether existing Inbox and CRM boundaries are suitable before designing a new module",
        ],
        deliverables: [
          "Write a reviewed scope, source-of-truth map, privacy and compliance assessment before any schema or customer-facing promise",
          "Require explicit human authorization for any future sensitive action; AI must not bind coverage or claim a verified policy",
          "Build and test only after the product and regulatory decision is recorded",
        ],
      },
      {
        id: "q8",
        quarter: "Q8 - Assisted customer kiosks",
        title: "Prove the staff-assisted proposal and POS sale on real devices",
        status: "in_progress",
        goals: [
          "Keep restaurant and food/beverage guest requests separate from payment authority",
          "Qualify the Web, Desktop and Android shells for a staffed branch pilot",
        ],
        deliverables: [
          "Built: guest proposal, staff acceptance and POS payment boundaries; source and fixture checks exist",
          "Remaining: restored-database isolation and replay, physical touch/KDS/printer/POS receipt, signed release and branch approval",
          "Restaurant QR self-checkout remains No-Go until a payment provider and settlement proof exist",
        ],
      },
      {
        id: "q9",
        quarter: "Q9 - Release qualification",
        title: "Prove each workflow before enabling it for a shop",
        status: "in_progress",
        goals: [
          "Tie the feature inventory to exact release evidence and tenant scope",
          "Complete transaction, security, provider and device checks for each pilot",
        ],
        deliverables: [
          "Record a clean commit, artifact digest, target migrations, flags and permissions",
          "Run isolated database, browser and native checks; rehearse backup and restore",
          "Record operator approval and provider or hardware acceptance before tenant rollout",
        ],
      },
    ],
  },
  th: {
    labels: {
      pageTitle: "Roadmap การพัฒนาระบบ BMS POS+",
      subtitle:
        "แผนส่งมอบที่เชื่อม POS, Online commerce, Inventory และ CRM ให้เป็น Digital Business Advisor ที่บอกเจ้าของร้านได้ว่าวันนี้ควรทำอะไร",
      done: "มีโค้ดแล้ว",
      inProgress: "กำลังทำ/ตรวจรับ",
      planned: "ยังเป็นแผน",
      progressLabel: "ก่อนเปิดใช้ให้ร้าน",
      releaseNote: "งานที่มีโค้ดต้องมี commit สำหรับ release, schema และค่าตั้งต้นของระบบเป้าหมาย, เทสขอบเขต, ร้านนำร่อง และผู้อนุมัติ โดยบันทึกหลักฐานของแต่ละด่านแยกกัน",
      keyObjectives: "หลักการของ Product",
      objectives: [
        "Data -> Insight -> Action ที่แนะนำ -> ผลลัพธ์ธุรกิจที่ตรวจสอบได้",
        "จัดลำดับเฉพาะเรื่องสำคัญที่ช่วยรักษาเงิน สต็อก ลูกค้า และกำไร",
        "ทุกคำแนะนำต้องมีหลักฐาน ผลกระทบที่คาด และระดับความมั่นใจ",
        "Action สำคัญยังต้องให้คนยืนยัน และต้องวัดได้ว่าทำแล้วเกิดผลจริงหรือไม่",
      ],
      notes: "รูปแบบการส่งมอบ",
      recommendTag: "สำคัญ",
      notesText:
        "ทบทวนตามหลักฐานในรีโปวันที่ 2 ธันวาคม 2026 Q1–Q9 เป็นกลุ่มงาน ไม่ใช่ไตรมาสหรือกำหนดส่ง การมีโค้ดไม่ได้แปลว่าทุกร้านเปิดใช้แล้ว การลง migration และตรวจสิทธิ์บนระบบเป้าหมาย การทดสอบฐานข้อมูล/เบราว์เซอร์ ผู้ให้บริการ/อุปกรณ์จริง และอนุมัติปล่อยใช้งานเป็นคนละด่าน",
      tip1:
        "เริ่มจากกฎที่ตรวจสอบซ้ำได้และข้อมูลจริงก่อน แล้วค่อยใช้ AI ช่วยอธิบายเมื่อระบบพิสูจน์ที่มาของคำแนะนำได้",
      tip2:
        "วัดการยอมรับ การทำสำเร็จ และผลลัพธ์ของ Action เพื่อให้ระบบเรียนรู้ ไม่กลายเป็นแค่กล่องแจ้งเตือนอีกใบ",
      availableNow: "ความสามารถที่มีโค้ดในรีโป BMS POS+",
      availableNowNote:
        "การมีโค้ดไม่รับประกันว่าร้านใดเปิดใช้ได้ ต้องตรวจแพ็กเกจ การตั้งค่า สิทธิ์ schema ของระบบเป้าหมาย และหลักฐานนำร่องก่อน",
      available: "มีโค้ดแล้ว",
      limited: "มีข้อจำกัด / รอตรวจสอบ",
      intelligenceLayers: "ชั้น Intelligence ที่มีโค้ดและที่วางแผน",
      layers: [
        { color: "red", text: "ศูนย์รวม วันนี้ร้านควรทำอะไร" },
        { color: "orange", text: "Smart reorder และความเสี่ยงของหมด" },
        { color: "gold", text: "Slow-moving, Dead stock และสินค้าใกล้หมดอายุ" },
        { color: "cyan", text: "ลูกค้าเสี่ยงหายและ Action เรียกกลับ" },
        { color: "blue", text: "RFM และ Next-best-offer" },
        { color: "green", text: "วางแผน: วิเคราะห์ต้นเหตุกำไรและ Margin" },
        { color: "geekblue", text: "วางแผน: Basket analysis และโอกาส Cross-sell" },
        { color: "magenta", text: "วางแผน: Promotion, Pricing และ Scenario simulation" },
      ],
      packages: "หัวข้อสำหรับนำร่อง",
      packagesNote:
        "ใช้หัวข้อเหล่านี้คุยกับร้านนำร่อง ตรวจข้อมูล แพ็กเกจ และหลักฐานเปิดใช้ของแต่ละร้านก่อนสัญญาวันส่งมอบหรือผลประหยัด",
      packageIncludes: "ประกอบด้วย",
      roadmap: "แผนส่งมอบ",
      status: "สถานะ",
      goals: "เป้าหมาย",
      deliverables: "เกณฑ์ส่งมอบ",
    },
    capabilities: [
      {
        id: "channels-ai",
        title: "Omnichannel Inbox และ AI",
        status: "implemented",
        features: [
          "รับข้อความจาก LINE, Facebook, Instagram, TikTok และ Web เข้าสู่ Inbox กลาง",
          "Customer 360, ตัวตนข้ามช่องทาง, มอบหมายงาน, Note, Tag, Attachment และ Search",
          "AI workflow ฝั่งลูกค้าและ Staff assistant ผ่าน Approved tools ที่ตรวจสิทธิ์",
          "ผู้ช่วยการทำงานอยู่ทุกหน้าหลังบ้าน: ถามวิธีใช้แต่ละเมนู ระบบทำอะไรได้ และดูข้อมูลจริงหรือสั่งงานได้เท่าที่สิทธิ์ของคุณอนุญาต",
          "คำตอบอ้างอิงคลังความสามารถและคู่มือสองภาษาที่ตรวจสอบแล้ว จึงบอกตามที่ระบบทำได้จริงไม่ใช่เดา และเครื่องขายหน้าร้านใช้คู่มือชุดเดียวกันแบบไม่ต้องต่อ AI",
          "AI quality, Usage/Cost, Provider health, Channel health และ Failure alert",
        ],
      },
      {
        id: "commerce-crm",
        title: "Commerce, CRM และการขายซ้ำ",
        status: "implemented",
        features: [
          "สินค้า Variant หมวด Brand รูปภาพ และ Bulk import CSV/XLSX",
          "CRM merge, Order, Reorder, Coupon และแจ้งของเข้าเมื่อได้รับ Consent",
          "Signed checkout, Payment workflow และ AI ตรวจสลิปแบบช่วยตัดสินใจ",
          "Shipment, Packing, Label, Tracking event, Follow-up, Membership และ Loyalty",
        ],
      },
      {
        id: "inventory-purchase",
        title: "Inventory และ Purchase",
        status: "implemented",
        features: [
          "Current, Reserved และ Available stock พร้อมประวัติ Movement แบบ Append-only",
          "Purchase order และการรับสินค้าแบบ Retry-safe ทั้งหน้า Admin และ POS",
          "โอนสินค้าข้ามสาขา 2 ขั้นตอน และ Stock count แบบเทียบ Snapshot",
          "Location, FEFO lot, Product pack, Barcode scan และควบคุม Serial number",
        ],
      },
      {
        id: "pos-tax",
        title: "POS และภาษีไทย",
        status: "implemented",
        features: [
          "ขาย คืน Refund Void พักบิล ส่วนลด และรับชำระหลายช่องทางในบิลเดียว",
          "Cashier PIN, กะ, เงินเข้าออกลิ้นชัก และรายงาน X/Z",
          "ค้นสมาชิก, Loyalty, รับ PO, Scan barcode, Product pack, FEFO lot และ Serial number",
          "ใบกำกับภาษี VAT, Credit note, Cash rounding และ Settlement แบบ Atomic/Idempotent",
          "ผลิตภัณฑ์ BMS POS+ เดียว: Cloud เป็นระบบหลัก พร้อม Emergency Offline Mode บน Mobile สำหรับการขายปลีกธรรมดาที่รับเงินสด",
        ],
      },
      {
        id: "vertical-operations",
        title: "งานปฏิบัติการร้านอาหารและร้านบอร์ดเกม",
        status: "implemented",
        features: [
          "ผังร้านอาหาร บิลนั่งทาน/ซื้อกลับบ้าน รอบครัว QR proposal, เรียกพนักงาน คิวรอ และชำระผ่าน POS",
          "โซน/โต๊ะบอร์ดเกม session ไม่จำกัดเวลาหรือกำหนดเวลา แจ้งเตือน เรทผู้เล่น และกลุ่มแยกบิล",
          "คลังเกมที่แยกชื่อเกมและกล่องจริง พร้อมยืม คืน ตรวจสภาพ และสถานะชิ้นส่วนไม่ครบ",
          "ชำระค่าเวลาผ่าน POS/ใบเสร็จ และค้นหาร้านใกล้ฉันแบบ opt-in ที่เผยเฉพาะจำนวนว่างรวม",
        ],
      },
      {
        id: "reports-automation",
        title: "Reports และ Automation",
        status: "implemented",
        features: [
          "Dashboard ยอดขาย สต็อก ลูกค้า และประมาณการกำไร",
          "รายงาน XLSX, CSV และ PDF พร้อม AI Report Generator",
          "Sales digest ทาง Email, Slack และ LINE พร้อม Follow-up queue แบบ heuristic",
          "Forecast demand, คาดวันของหมด และแนะนำ Purchase order แบบ heuristic",
        ],
      },
      {
        id: "platform-control",
        title: "SaaS Administration และ Control",
        status: "implemented",
        features: [
          "Self-serve signup, Shop archetype, Sample data, Plan และ Tenant isolation",
          "Staff management, RBAC, RLS, Audit log, Revision history และ Tenant drill-down",
          "ภาษา/Theme รายบุคคล, Support ticket และ Platform administration",
          "Operations schedule, Job-run history, System health และ Daily AI log triage",
        ],
      },
      {
        id: "limited",
        title: "มีโครงระบบแล้ว แต่ยังรอ External/Production Verification",
        status: "limited",
        features: [
          "Shopee/Lazada inbound เป็น beta และยังรอยืนยัน Signature กับ Open Platform จริง",
          "Safety layer ของ Flash/Kerry booking, tracking และ label พร้อม แต่ยังรอ Live merchant adapter",
          "Pharmacy intake และ e-Tax queue ปิดด้วย Feature flag และยังต้องมีผู้เชี่ยวชาญ/Provider ยืนยัน",
          "ESC/POS/WebUSB และ printer, scanner, drawer, push บนมือถือยังต้องทดสอบ Hardware จริง ส่วนหน้า Public live dashboard เหลือเฉพาะการ์ดผู้ชม/Conversion/คอมเมนต์ของไลฟ์ที่ยังเป็นตัวอย่าง",
          "Retail Local มี self-hosted technical pilot แต่ยังไม่ผ่านเกณฑ์ Commercial/GA; Desktop Emergency Offline Mode, installer ที่ลงนาม และหลักฐาน outage ยังเป็นงาน rollout",
          "Advanced POS ชุด Blind close, Price tier, Blind return, Commission, Promotion, Bundle, Store credit และ Deposit ผ่าน Dev verification แต่ยังรอ Migration Production",
          "Kiosk ร้านอาหารและเครื่องดื่มเป็น assisted pilot สถานะ No-Go: ลูกค้าเสนอรายการ พนักงานรับและชำระที่ POS; ยังรอ DB ที่ restore, อุปกรณ์จริง และเกณฑ์ปล่อยใช้ ส่วน QR self-checkout ร้านอาหารยังไม่มีผู้ให้บริการชำระเงินจริง",
          "คลินิกผู้ป่วยนอกเป็น technical pilot สาขาเดียว ปิด flag โดยค่าเริ่มต้นและทดสอบด้วยข้อมูลสังเคราะห์; ยังรอตรวจรับทางคลินิก ความเป็นส่วนตัว ภาษี และ end-to-end",
        ],
      },
    ],
    packages: [
      {
        id: "phase1",
        title: "Phase 1 - วันนี้ต้องทำอะไร + ซื้อของแม่นขึ้น",
        summary: "รู้ว่าวันนี้ต้องทำอะไร และซื้อของให้พอดีอย่างมั่นใจ",
        tag: "หัวข้อนำร่อง",
        bullets: [
          "นำร่อง Q1 ศูนย์รวม Action รายวัน กับ Q2 Inventory Intelligence ในร้านที่ข้อมูลและสิทธิ์พร้อม",
          "เริ่มจากรายการสำคัญที่เจ้าของร้านเห็นแล้วลงมือทำได้ และวัดของขาดกับเงินจมสต็อกระหว่างนำร่อง",
          "เก็บค่าตั้งต้นและเทียบผลลัพธ์ก่อนขยายไปยังร้านอื่น",
        ],
      },
      {
        id: "phase2",
        title: "Phase 2 - เครื่องยนต์ดึงลูกค้ากลับมา",
        summary: "พาลูกค้าที่มีคุณค่ากลับมาซื้อด้วย next-best action ที่เฉพาะเจาะจง",
        bullets: [
          "ใช้ Q3 เมื่อความครอบคลุมข้อมูลตัวตนลูกค้าและประวัติซื้อมีความน่าเชื่อถือพอ",
          "วางตำแหน่งเป็นชั้นการเติบโตบนฐานงานปฏิบัติการและสต็อกที่นิ่งแล้ว",
        ],
      },
      {
        id: "phase3",
        title: "Phase 3 - วินิจฉัยกำไรและจำลองการเติบโต",
        summary: "อธิบายการเปลี่ยนแปลงของ Margin และลองแผนราคา/โปรโมชั่นก่อนตัดสินใจจริง",
        bullets: [
          "Q4 ยังเป็นแผน; ตัวเลขประมาณการกำไรและเครื่องมือวางแผนราคาเฉพาะส่วนยังไม่ทำให้ Q4 เสร็จ",
          "ตรวจคุณภาพข้อมูลและสมมติฐาน contribution margin ก่อนสัญญาผลลัพธ์ของ scenario",
        ],
      },
    ],
    items: [
      {
        id: "q1",
        quarter: "Q1 - รุ่นแรก",
        title: "ศูนย์รวม วันนี้ร้านควรทำอะไร",
        status: "done",
        tags: ["killer-feature", "phase-1", "action-center", "measurement"],
        goals: [
          "เปิดระบบมาแล้วเห็นรายการสำคัญที่ร้านควรจัดการวันนี้ เรียงตามผลกระทบ",
          "เปลี่ยน Alert และสัญญาณที่ระบบมีอยู่ให้เป็น Action ที่ติดตามและวัดผลได้",
        ],
        deliverables: [
          "Action feed รวมข้อผิดปกติจาก POS, สต็อก, Margin, ลูกค้า, โอกาสขาย และความเสี่ยงงานปฏิบัติการ",
          "ทุก Action มี Priority, หลักฐาน, ผลกระทบ, Confidence, ผู้รับผิดชอบ, กำหนดเวลา และ Deep link",
          "วงจร Action: ใหม่, รับทำ, เสร็จ, ไม่ทำ, หมดอายุ พร้อมเหตุผลและ Audit trail",
          "ตัวชี้วัดเริ่มต้น: Acceptance, Completion, Time-to-action และผลลัพธ์หลังทำ",
        ],
      },
      {
        id: "q2",
        quarter: "Q2 - Inventory Intelligence",
        title: "ซื้อของให้พอดีและปลดเงินที่จมในสต็อก",
        status: "done",
        tags: ["phase-1", "inventory", "cash-flow", "reorder"],
        goals: [
          "ลดโอกาสของหมดโดยไม่ทำให้ร้านแบกสต็อกเกินจำเป็น",
          "พบสินค้าขายช้า ค้างสต็อก และใกล้หมดอายุก่อนที่จะสายเกินแก้",
        ],
        deliverables: [
          "คาดวันของหมด จำนวนสั่งซื้อ Safety stock Lead time และแนวโน้ม Demand จากยอด POS และ Online",
          "แยก Slow-moving/Dead stock พร้อม Action ลดราคา จัดชุด โอนสาขา หรือเลิกขาย",
          "Action ตามวันหมดอายุจาก FEFO lot เมื่อร้านมีข้อมูล lot",
          "นำ Lost sales และ Restock demand กลับมาปรับคำแนะนำการซื้อ",
        ],
      },
      {
        id: "q3",
        quarter: "Q3 - Customer Retention",
        title: "พาลูกค้าที่มีคุณค่ากลับมาซื้อ",
        status: "done",
        tags: ["crm", "rfm", "retention"],
        goals: [
          "ตรวจจับว่าจังหวะการซื้อของลูกค้าเปลี่ยนไปก่อนที่จะเสียลูกค้า",
          "ให้ทีมงานเห็น Next-best-action ที่เฉพาะเจาะจงแทนรายชื่อลูกค้าทั่วไป",
        ],
        deliverables: [
          "RFM Segment, มูลค่าลูกค้า, ช่วงที่คาดว่าจะกลับมา และคะแนนเสี่ยงหายจากรายการซื้อ POS และ Online ที่ระบุตัวลูกค้าได้",
          "Comeback queue พร้อม Channel, ข้อความ, Offer และเหตุผลที่แนะนำ",
          "Next-best-product จากประวัติซื้อจริงและ Basket pattern ที่ตรวจสอบได้",
          "Holdout และ Conversion tracking เพื่อวัดผล Retention ที่เพิ่มขึ้นจริง",
        ],
      },
      {
        id: "q4",
        quarter: "Q4 - Profit & Growth",
        title: "วิเคราะห์ต้นเหตุกำไรและจำลองการเติบโต",
        status: "planned",
        tags: ["profit", "growth", "simulation"],
        goals: [
          "อธิบายว่ายอดขายหรือกำไรเปลี่ยนเพราะอะไร และปัจจัยใดแก้ได้ก่อน",
          "ช่วยเจ้าของร้านทดสอบการตั้งราคาและ Promotion ก่อนตัดสินใจจริง",
        ],
        deliverables: [
          "วิเคราะห์ Revenue และ Margin variance ตามสินค้า หมวด สาขา ช่องทางขาย และช่วงเวลา",
          "Frequently-bought-together, Cross-sell และโอกาสขายที่พลาด",
          "วัด Promotion ROI และ Contribution margin",
          "คำแนะนำราคาแบบให้คนยืนยัน และ What-if scenario ที่แสดงสมมติฐานชัดเจน",
        ],
      },
      {
        id: "q5",
        quarter: "Q5 - ร้านบอร์ดเกมคาเฟ่",
        title: "จัดการเวลาโต๊ะและคลังเกมสำหรับเล่นในร้าน",
        status: "done",
        tags: ["board-game", "pos", "membership", "discovery"],
        goals: [
          "จัดการโต๊ะ เวลา ผู้เล่น เรทสมาชิก และกล่องเกม โดยไม่ปนกับ Product/Inventory ที่มีไว้ขาย",
          "ชำระค่าเวลาที่ freeze แล้วผ่าน POS เดิม และเผยร้านใกล้ฉันเมื่อแต่ละสาขากดยินยอมเท่านั้น",
        ],
        deliverables: [
          "โซน โต๊ะ เรทรายชั่วโมง session, billing group, alert, override และ cancel ที่ scope ตาม tenant/สาขา",
          "Game Library แยกชื่อเกม/กล่องจริง พร้อมยืม คืน พบปัญหา สภาพ และสถานะพร้อมเล่น",
          "POS settlement แบบ atomic พร้อม service line บนใบเสร็จ/พิมพ์ซ้ำ และ session linkage ที่ retry-safe",
          "หน้าปฏิบัติการสองภาษา fake fixture และหน้าค้นหาร้านใกล้ฉันที่ rate-limit และไม่เปิดเผยข้อมูลโต๊ะ/ลูกค้า",
        ],
      },
      {
        id: "q6",
        quarter: "Q6 - POS มือถือ",
        title: "แอป POS บนมือถือ (iOS/Android)",
        status: "in_progress",
        tags: ["pos", "mobile", "cashier", "realtime"],
        goals: [
          "ให้มือถือ/แท็บเล็ตทำ workflow Retail, Restaurant, Board Game, Shift และ Branch ผ่าน Device token + Cashier PIN เดิม",
          "ปิดงาน Native hardware และการปล่อยใช้งาน โดยไม่ทำ Logic ราคา ภาษี สต็อก หรือสิทธิ์ซ้ำในแอป",
        ],
        deliverables: [
          "เสร็จแล้ว: Bare React Native + generated Apollo, device pairing, PIN/RBAC, ขาย/คืน/กะ, restaurant workflow และ named realtime invalidation",
          "เสร็จแล้ว: idempotency key เดิมถูกเก็บไว้เมื่อผลลัพธ์ network ไม่แน่นอนใน action เงิน/สต็อก",
          "เสร็จแล้ว: Emergency Offline Mode แบบเข้ารหัสสำหรับการขายปลีกธรรมดาที่รับเงินสด โดย Server ตรวจซ้ำก่อนออกบิลจริง",
          "เสร็จแล้ว: Q6B Feature parity สำหรับโต๊ะ/เวลา/สมาชิก/ยืมคืนเกม/ชำระเงิน Board Game รวมถึง Stock Transfer และ Stock Count แบบ snapshot-delta",
          "คงเหลือ: ตรวจ printer, scanner, cash drawer, push และ pharmacy evidence บนอุปกรณ์จริง",
          "คงเหลือ: Internal TestFlight / Play distribution และหลักฐาน production recovery/load",
        ],
      },
      {
        id: "q7",
        quarter: "Q7 - ศึกษางานประกันภัย",
        title: "ศึกษาความเหมาะสมของงานประกันภัยใน BMS",
        status: "planned",
        tags: ["insurance", "discovery", "regulatory-review"],
        goals: [
          "ตรวจความต้องการธุรกิจ บทบาทผู้มีใบอนุญาต และขอบเขตกำกับกับผู้เชี่ยวชาญ",
          "พิจารณาว่า Inbox และ CRM เดิมรองรับงานนี้ได้หรือไม่ก่อนออกแบบโมดูล",
        ],
        deliverables: [
          "ทำขอบเขตที่ผ่านการทบทวน แผนแหล่งข้อมูลจริง และประเมินความเป็นส่วนตัว/ข้อกำกับก่อนสร้าง schema หรือสัญญากับลูกค้า",
          "งานอ่อนไหวในอนาคตต้องให้คนมีอำนาจยืนยัน; AI ห้ามผูกความคุ้มครองหรืออ้างว่ากรมธรรม์ผ่านตรวจแล้ว",
          "เริ่มสร้างและทดสอบหลังบันทึกมติด้านผลิตภัณฑ์และข้อกำกับแล้วเท่านั้น",
        ],
      },
      {
        id: "q8",
        quarter: "Q8 - Kiosk แบบมีพนักงานช่วย",
        title: "พิสูจน์การเสนอรายการและขายผ่าน POS บนอุปกรณ์จริง",
        status: "in_progress",
        goals: [
          "แยกคำขอของลูกค้าร้านอาหารและเครื่องดื่มออกจากอำนาจรับเงิน",
          "ตรวจ Web, Desktop และ Android shell สำหรับนำร่องหนึ่งสาขาที่มีพนักงานดูแล",
        ],
        deliverables: [
          "มีโค้ด: ลูกค้าเสนอรายการ พนักงานรับ และชำระผ่าน POS; มีเทส source และ fixture",
          "คงเหลือ: DB ที่ restore พร้อมตรวจ isolation/replay, จอสัมผัส/KDS/เครื่องพิมพ์/ใบเสร็จจริง, release ที่ลงนาม และผู้อนุมัติสาขา",
          "QR self-checkout ร้านอาหารยัง No-Go จนกว่าจะมีผู้ให้บริการชำระเงินจริงและหลักฐาน settlement",
        ],
      },
      {
        id: "q9",
        quarter: "Q9 - ตรวจรับก่อนเปิดใช้",
        title: "พิสูจน์แต่ละ workflow ก่อนเปิดให้ร้านใช้",
        status: "in_progress",
        goals: [
          "ผูกทะเบียนฟีเจอร์กับหลักฐาน release และขอบเขตร้านที่ใช้จริง",
          "ตรวจธุรกรรม ความปลอดภัย ผู้ให้บริการ และอุปกรณ์ของงานนำร่องแต่ละชุด",
        ],
        deliverables: [
          "บันทึก commit ที่สะอาด, artifact digest, migration, flag และสิทธิ์บนระบบเป้าหมาย",
          "รันเทสฐานข้อมูลแยก เบราว์เซอร์ และ native พร้อมซ้อม backup/restore",
          "บันทึกผู้อนุมัติและหลักฐาน provider หรือ hardware ก่อนเปิดใช้ให้ tenant",
        ],
      },
    ],
  },
};

function statusColor(status: Status) {
  if (status === "done") return "green";
  if (status === "in_progress") return "blue";
  return "default";
}

function statusIcon(status: Status) {
  if (status === "done") return <CheckCircleOutlined />;
  if (status === "in_progress") return <ClockCircleOutlined />;
  return <RocketOutlined />;
}

export default function RoadmapPage() {
  const { lang } = useI18n();
  const content = resolveBilingual(ROADMAP_CONTENT, lang);

  const iconsById: Record<string, React.ReactNode> = {
    q1: <SafetyCertificateOutlined />,
    q2: <TeamOutlined />,
    q3: <ShareAltOutlined />,
    q4: <BarChartOutlined />,
    q5: <ShopOutlined />,
    q6: <MobileOutlined />,
    q7: <FileProtectOutlined />,
    q8: <SafetyCertificateOutlined />,
    q9: <SafetyCertificateOutlined />,
  };
  const capabilityIconsById: Record<string, React.ReactNode> = {
    "channels-ai": <ShareAltOutlined />,
    "commerce-crm": <TeamOutlined />,
    "inventory-purchase": <SearchOutlined />,
    "pos-tax": <ShopOutlined />,
    "vertical-operations": <ClockCircleOutlined />,
    "reports-automation": <BarChartOutlined />,
    "platform-control": <SafetyCertificateOutlined />,
    limited: <AlertOutlined />,
  };

  const items: RoadmapItem[] = useMemo(
    () =>
      content.items.map((item) => ({
        ...item,
        icon: iconsById[item.id],
      })),
    [content]
  );

  const doneCount = items.filter((item) => item.status === "done").length;
  const inProgressCount = items.filter((item) => item.status === "in_progress").length;
  const plannedCount = items.filter((item) => item.status === "planned").length;

  const timelineItems: TimelineProps["items"] = items.map((item) => ({
    dot: item.icon ?? statusIcon(item.status),
    color: statusColor(item.status),
    children: (
      <div style={{ paddingBottom: 6 }}>
        <Row gutter={[12, 6]} align="middle" justify="space-between">
          <Col>
            <Space direction="vertical" size={0}>
              <Text type="secondary">{item.quarter}</Text>
              <Text strong style={{ fontSize: 15 }}>
                {item.title}
              </Text>
            </Space>
          </Col>
          <Col>
            <Tag color={statusColor(item.status)} icon={statusIcon(item.status)}>
              {content.labels.status}:{" "}
              {item.status === "done"
                ? content.labels.done
                : item.status === "in_progress"
                  ? content.labels.inProgress
                  : content.labels.planned}
            </Tag>
          </Col>
        </Row>

        <Row gutter={[12, 12]} style={{ marginTop: 10 }}>
          <Col xs={24} md={12}>
            <Text strong>{content.labels.goals}</Text>
            <ul style={{ margin: "8px 0 0", paddingLeft: 18 }}>
              {item.goals.map((goal) => (
                <li key={goal}>
                  <Text>{goal}</Text>
                </li>
              ))}
            </ul>
          </Col>
          <Col xs={24} md={12}>
            <Text strong>{content.labels.deliverables}</Text>
            <ul style={{ margin: "8px 0 0", paddingLeft: 18 }}>
              {item.deliverables.map((deliverable) => (
                <li key={deliverable}>
                  <Text>{deliverable}</Text>
                </li>
              ))}
            </ul>
          </Col>
        </Row>

        {item.tags?.length ? (
          <Space wrap style={{ marginTop: 6 }}>
            {item.tags.map((tag) => (
              <Tag key={tag}>{tag}</Tag>
            ))}
          </Space>
        ) : null}

        <Divider style={{ margin: "12px 0 0" }} />
      </div>
    ),
  }));

  return (
    <div style={{ width: "100%", minHeight: 520, padding: 16 }}>
      <Card
        variant="borderless"
        style={{
          borderRadius: 14,
          boxShadow: "0 1px 10px rgba(var(--app-shadow-rgb),0.12)",
          overflow: "hidden",
          height: "100%",
        }}
        styles={{ body: { padding: 16 } }}
      >
        <Row align="middle" justify="space-between" gutter={[12, 8]} style={{ marginBottom: 8 }}>
          <Col flex="auto">
            <Space direction="vertical" size={0}>
              <Title level={1} style={{ margin: 0, fontSize: 20 }}>
                {content.labels.pageTitle}
              </Title>
              <Text type="secondary">{content.labels.subtitle}</Text>
            </Space>
          </Col>
          <Col>
            <Space wrap>
              {doneCount > 0 ? (
                <Tag color="green">
                  {content.labels.done}: {doneCount}
                </Tag>
              ) : null}
              <Tag color="blue">
                {content.labels.inProgress}: {inProgressCount}
              </Tag>
              <Tag>
                {content.labels.planned}: {plannedCount}
              </Tag>
            </Space>
          </Col>
        </Row>

        <Divider style={{ margin: "12px 0" }} />

        <Row gutter={[12, 12]}>
          <Col xs={24} md={12}>
            <Card size="small" title={content.labels.progressLabel} variant="outlined">
              <Paragraph style={{ marginBottom: 0 }}>{content.labels.releaseNote}</Paragraph>
            </Card>
            <Card size="small" title={content.labels.keyObjectives} variant="outlined" style={{ marginTop: 12 }}>
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {content.labels.objectives.map((objective) => (
                  <li key={objective}>
                    <Text>{objective}</Text>
                  </li>
                ))}
              </ul>
            </Card>
          </Col>

          <Col xs={24} md={12}>
            <Card
              size="small"
              title={content.labels.notes}
              variant="outlined"
              extra={<Tag icon={<AlertOutlined />}>{content.labels.recommendTag}</Tag>}
            >
              <Paragraph style={{ marginBottom: 0 }}>{content.labels.notesText}</Paragraph>
              <Divider style={{ margin: "12px 0" }} />
              <Space direction="vertical" size={8} style={{ width: "100%" }}>
                <Space align="start">
                  <FileTextOutlined />
                  <Text>{content.labels.tip1}</Text>
                </Space>
                <Space align="start">
                  <SearchOutlined />
                  <Text>{content.labels.tip2}</Text>
                </Space>
              </Space>
            </Card>
          </Col>
        </Row>

        <Divider style={{ margin: "12px 0" }} />

        <Card
          size="small"
          title={content.labels.availableNow}
          variant="outlined"
          style={{ marginBottom: 12 }}
          extra={
            <Space wrap>
              <Tag color="blue" icon={<CheckCircleOutlined />}>
                {content.labels.available}
              </Tag>
              <Tag color="gold" icon={<AlertOutlined />}>
                {content.labels.limited}
              </Tag>
            </Space>
          }
        >
          <Paragraph type="secondary" style={{ marginBottom: 12 }}>
            {content.labels.availableNowNote}
          </Paragraph>
          <Row gutter={[12, 12]}>
            {content.capabilities.map((capability) => (
              <Col key={capability.id} xs={24} md={12} xl={8}>
                <Card
                  size="small"
                  variant="outlined"
                  style={{ height: "100%" }}
                  title={
                    <Space>
                      {capabilityIconsById[capability.id]}
                      <Text strong>{capability.title}</Text>
                    </Space>
                  }
                  extra={
                    <Tag
                      color={capability.status === "implemented" ? "blue" : "gold"}
                      icon={capability.status === "implemented" ? <CheckCircleOutlined /> : <AlertOutlined />}
                    >
                      {capability.status === "implemented" ? content.labels.available : content.labels.limited}
                    </Tag>
                  }
                >
                  <ul style={{ margin: 0, paddingLeft: 18 }}>
                    {capability.features.map((feature) => (
                      <li key={feature}>
                        <Text>{feature}</Text>
                      </li>
                    ))}
                  </ul>
                </Card>
              </Col>
            ))}
          </Row>
        </Card>

        <Card size="small" title={content.labels.intelligenceLayers} variant="outlined" style={{ marginBottom: 12 }}>
          <Row gutter={[12, 12]}>
            <Col xs={24} md={12}>
              <Space direction="vertical" size={6}>
                {content.labels.layers.slice(0, 4).map((layer) => (
                  <Badge key={layer.text} color={layer.color} text={layer.text} />
                ))}
              </Space>
            </Col>
            <Col xs={24} md={12}>
              <Space direction="vertical" size={6}>
                {content.labels.layers.slice(4).map((layer) => (
                  <Badge key={layer.text} color={layer.color} text={layer.text} />
                ))}
              </Space>
            </Col>
          </Row>
        </Card>

        <Card size="small" title={content.labels.packages} variant="outlined" style={{ marginBottom: 12 }}>
          <Paragraph type="secondary" style={{ marginBottom: 12 }}>
            {content.labels.packagesNote}
          </Paragraph>
          <Row gutter={[12, 12]}>
            {content.packages.map((pkg) => (
              <Col key={pkg.id} xs={24} md={8}>
                <Card
                  size="small"
                  variant="outlined"
                  style={{ height: "100%" }}
                  extra={pkg.tag ? <Tag color={pkg.id === "phase1" ? "blue" : "default"}>{pkg.tag}</Tag> : null}
                >
                  <Space direction="vertical" size={6} style={{ width: "100%" }}>
                    <Text strong>{pkg.title}</Text>
                    <Text type="secondary">{pkg.summary}</Text>
                    <Text strong>{content.labels.packageIncludes}</Text>
                    <ul style={{ margin: 0, paddingLeft: 18 }}>
                      {pkg.bullets.map((bullet) => (
                        <li key={bullet}>
                          <Text>{bullet}</Text>
                        </li>
                      ))}
                    </ul>
                  </Space>
                </Card>
              </Col>
            ))}
          </Row>
        </Card>

        <Card size="small" title={content.labels.roadmap} variant="outlined">
          <Timeline items={timelineItems} />
        </Card>
      </Card>
    </div>
  );
}
